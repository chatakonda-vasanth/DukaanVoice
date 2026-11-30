/**
 * Optional Cloudflare Worker: POST /api/parse
 *
 * The app's rule parser runs first (here, on the server, using the very same
 * module the browser uses). The free OpenRouter model is only asked when those
 * rules genuinely cannot read the sentence. The model never writes to the
 * ledger — it only returns a reading, which the app still has to read back and
 * get a spoken "haan" for.
 *
 * Secrets (set with `wrangler secret put`, never in the repo):
 *   OPENROUTER_API_KEY  — server-side only, never reaches the browser
 * Vars:
 *   ALLOWED_ORIGINS     — comma-separated exact origins
 *   OPENROUTER_MODEL    — must be a `:free` model id
 */

import { CUSTOMER_ALIASES, parseTranscript } from '../../src/lib/parser'
import {
  LlmResultSchema,
  ParseRequestSchema,
  buildMessages,
  corsHeaders,
  createRateLimiter,
  extractJson,
  maskPrompt,
  modelFor,
  resolveLabel,
} from './parse'

/** Below this the rule parser is treated as "did not understand". */
const CONFIDENCE_FLOOR = 0.6
const MAX_BODY_BYTES = 8 * 1024
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const MODEL_TIMEOUT_MS = 8000

const defaultLimiter = createRateLimiter({ limit: 20, windowMs: 60_000 })

const jsonResponse = (body, status, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  })

function clientIp(request) {
  const cf = request.headers.get('CF-Connecting-IP')
  if (cf) return cf.trim()
  const forwarded = request.headers.get('X-Forwarded-For')
  if (forwarded) return forwarded.split(',')[0].trim()
  return 'unknown'
}

/** The browser's own rule parser, run server-side so a client cannot skip it. */
function ruleResult(transcript, customers) {
  const parsed = parseTranscript(transcript, customers)
  const understood = parsed.intent !== 'unknown' && parsed.confidence >= CONFIDENCE_FLOOR
  if (!understood) return null
  return {
    source: 'rules',
    intent: parsed.intent,
    customerId: parsed.customerId || null,
    amount: Number.isInteger(parsed.amount) ? parsed.amount : null,
    type: parsed.type || null,
    items: Array.isArray(parsed.items) ? parsed.items : [],
    confidence: parsed.confidence,
  }
}

async function askModel({ masked, labels, env, fetchImpl }) {
  const response = await fetchImpl(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'X-Title': 'Dukaan Voice',
    },
    body: JSON.stringify({
      model: modelFor(env),
      temperature: 0,
      max_tokens: 300,
      messages: buildMessages({ masked, labels }),
    }),
    signal:
      typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(MODEL_TIMEOUT_MS)
        : undefined,
  })

  if (!response.ok) return null
  const payload = await response.json()
  const text = payload?.choices?.[0]?.message?.content
  const raw = extractJson(text)
  if (!raw) return null

  const checked = LlmResultSchema.safeParse(raw)
  if (!checked.success) return null
  const result = checked.data

  return {
    source: 'llm',
    intent: result.intent,
    customerId: resolveLabel(result.customerLabel, labels),
    amount: result.amount,
    type: result.type,
    items: result.items,
    confidence: result.confidence,
  }
}

/**
 * Testable core. `deps` lets tests inject a clock, a limiter and a fetch.
 */
export async function handleRequest(request, env = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const limiter = deps.limiter || defaultLimiter
  const now = deps.now ? deps.now() : Date.now()

  const url = new URL(request.url)
  const origin = request.headers.get('Origin') || ''
  const cors = corsHeaders(origin, env)

  // Strict CORS: an unknown browser origin is refused outright, not merely
  // denied the response headers.
  if (origin && !cors) return jsonResponse({ error: 'origin_not_allowed' }, 403)

  if (url.pathname !== '/api/parse') return jsonResponse({ error: 'not_found' }, 404, cors || {})

  if (request.method === 'OPTIONS') {
    if (!cors) return jsonResponse({ error: 'origin_not_allowed' }, 403)
    return new Response(null, { status: 204, headers: cors })
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, { ...(cors || {}), Allow: 'POST' })
  }

  const contentType = request.headers.get('Content-Type') || ''
  if (!contentType.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ error: 'unsupported_media_type' }, 415, cors || {})
  }

  const declaredLength = Number(request.headers.get('Content-Length') || 0)
  if (declaredLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'payload_too_large' }, 413, cors || {})
  }

  let body
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'payload_too_large' }, 413, cors || {})
    }
    body = JSON.parse(text)
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400, cors || {})
  }

  const parsedBody = ParseRequestSchema.safeParse(body)
  if (!parsedBody.success) {
    // Field paths only: never echo the sentence back.
    const fields = parsedBody.error.issues.map((issue) => issue.path.join('.'))
    return jsonResponse({ error: 'invalid_input', fields }, 400, cors || {})
  }

  const { transcript, customers } = parsedBody.data

  // 1. Rules first. When they understand the sentence, no model is ever called
  //    and no rate-limit budget is spent.
  const ruled = ruleResult(transcript, customers)
  if (ruled) return jsonResponse(ruled, 200, cors || {})

  // 2. Only the model path is rate limited, per IP.
  const limit = limiter.check(clientIp(request), now)
  if (!limit.ok) {
    return jsonResponse({ error: 'rate_limited', retryAfter: limit.retryAfter }, 429, {
      ...(cors || {}),
      'Retry-After': String(limit.retryAfter),
    })
  }

  if (!env.OPENROUTER_API_KEY) {
    return jsonResponse({ error: 'llm_not_configured' }, 503, cors || {})
  }

  // 3. Names and phone numbers are masked before the sentence leaves.
  const { masked, labels } = maskPrompt(
    transcript,
    customers,
    (name) => CUSTOMER_ALIASES[name] || [],
  )

  let result = null
  try {
    result = await askModel({ masked, labels, env, fetchImpl })
  } catch {
    result = null
  }

  if (!result) return jsonResponse({ error: 'llm_failed' }, 502, cors || {})

  // The app still reads this back and asks for a spoken confirmation before
  // anything is written to the ledger.
  return jsonResponse(result, 200, cors || {})
}

export default {
  fetch: (request, env) => handleRequest(request, env),
}

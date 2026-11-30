/**
 * Pure helpers for the optional /api/parse Worker.
 *
 * Nothing here touches the network or Cloudflare globals, so every rule the
 * endpoint promises — masking, validation, rate limiting, CORS — can be unit
 * tested in Vitest (see parse.test.js).
 */

import { z } from 'zod'

// ---------------------------------------------------------------------------
// Request / response shapes
// ---------------------------------------------------------------------------

/**
 * What the app may send. `.strict()` matters: an extra field (a phone number,
 * an address, a full customer record) is a 400, never something we quietly
 * forward to a third-party model.
 */
export const ParseRequestSchema = z
  .object({
    transcript: z.string().trim().min(1).max(400),
    // Names are needed to match "Ramesh" to the right ledger row, and they are
    // masked before anything leaves this Worker.
    customers: z
      .array(
        z
          .object({
            id: z.string().min(1).max(64),
            name: z.string().trim().min(1).max(60),
          })
          .strict(),
      )
      .max(50)
      .default([]),
  })
  .strict()

/** What the model is allowed to answer. Anything else is discarded. */
export const LlmResultSchema = z
  .object({
    intent: z.enum([
      'sale',
      'payment',
      'check_balance',
      'top_dues',
      'today_total',
      'reminder',
      'delete_last',
      'unknown',
    ]),
    customerLabel: z
      .string()
      .regex(/^\[NAME_\d{1,2}\]$/)
      .nullable()
      .default(null),
    amount: z.number().int().min(0).max(1_000_000).nullable().default(null),
    type: z.enum(['credit', 'cash', 'upi']).nullable().default(null),
    items: z.array(z.string().trim().min(1).max(60)).max(3).default([]),
    confidence: z.number().min(0).max(1).default(0),
  })
  .strict()

/** The JSON body sent back to the app. Deliberately no names or phones. */
export const ParseResponseSchema = z
  .object({
    source: z.enum(['rules', 'llm']),
    intent: z.string(),
    customerId: z.string().nullable(),
    amount: z.number().int().nullable(),
    type: z.enum(['credit', 'cash', 'upi']).nullable(),
    items: z.array(z.string()),
    confidence: z.number(),
  })
  .strict()

// ---------------------------------------------------------------------------
// Masking
// ---------------------------------------------------------------------------

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 10-digit Indian mobiles, with or without +91, spaces or dashes. */
const PHONE_RE = /(?<!\d)(?:\+?91[\s-]?)?(?:\d[\s-]?){9}\d(?!\d)/g

/**
 * Replace customer names with `[NAME_1]`, `[NAME_2]` … and every phone-like
 * number with `[PHONE]` before the sentence is put in a prompt.
 *
 * `aliasesFor(name)` lets the caller pass the other spellings of a name the
 * parser already knows (“Ramesh” is also “రమేష్”, “रमेश”), so a Telugu sentence
 * does not leak a name the ledger stores in Latin script.
 *
 * The label → customer id mapping never leaves this Worker: the model only
 * ever sees the tokens, and the response is translated back here.
 *
 * @param {string} transcript
 * @param {Array<{id: string, name: string}>} customers
 * @param {(name: string) => string[]} [aliasesFor]
 * @returns {{masked: string, labels: Array<{label: string, id: string}>}}
 */
export function maskPrompt(transcript, customers = [], aliasesFor) {
  let masked = String(transcript ?? '')
  const labels = []

  customers.slice(0, 50).forEach((customer, index) => {
    const name = String(customer && customer.name ? customer.name : '').trim()
    if (!name) return
    const label = `[NAME_${index + 1}]`
    const extra = typeof aliasesFor === 'function' ? aliasesFor(name) : []
    const terms = [name, ...(Array.isArray(extra) ? extra : [])]
      .map((term) => String(term || '').trim())
      .filter(Boolean)
      // Longest first, so "Ramesh Ji" is replaced before "Ramesh".
      .sort((a, b) => b.length - a.length)

    let next = masked
    for (const term of terms) {
      // Whole-word, case-insensitive; works for Devanagari/Telugu too.
      const pattern = new RegExp(
        `(^|[^\\p{L}\\p{N}])(${escapeRegExp(term)})(?=$|[^\\p{L}\\p{N}])`,
        'giu',
      )
      next = next.replace(pattern, (match, before) => `${before}${label}`)
    }

    if (next !== masked) labels.push({ label, id: String(customer.id) })
    masked = next
  })

  masked = masked.replace(PHONE_RE, '[PHONE]')
  return { masked, labels }
}

/** Turn the model's `[NAME_2]` back into the app's customer id. */
export function resolveLabel(label, labels) {
  if (!label) return null
  const found = labels.find((entry) => entry.label === label)
  return found ? found.id : null
}

// ---------------------------------------------------------------------------
// Rate limiting (per IP, in memory)
// ---------------------------------------------------------------------------

/**
 * Sliding-window limiter keyed by IP. It lives in the isolate, so it resets on
 * redeploy and is per-colo rather than global — good enough to stop a runaway
 * client from spending the free-model quota, and it never blocks a request that
 * the rule parser can answer without the model.
 */
export function createRateLimiter({ limit = 20, windowMs = 60_000, maxKeys = 5000 } = {}) {
  const hits = new Map()

  return {
    check(key, now = Date.now()) {
      const cutoff = now - windowMs
      const list = (hits.get(key) || []).filter((stamp) => stamp > cutoff)

      if (list.length >= limit) {
        hits.set(key, list)
        const retryAfter = Math.ceil((list[0] + windowMs - now) / 1000)
        return { ok: false, retryAfter: Math.max(1, retryAfter), remaining: 0 }
      }

      list.push(now)
      hits.set(key, list)

      // Keep the map from growing without bound behind a rotating IP.
      if (hits.size > maxKeys) {
        for (const [existing, stamps] of hits) {
          if (!stamps.some((stamp) => stamp > cutoff)) hits.delete(existing)
        }
      }

      return { ok: true, retryAfter: 0, remaining: limit - list.length }
    },

    reset() {
      hits.clear()
    },
  }
}

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

/** `ALLOWED_ORIGINS="https://shop.example,https://dukaan.example"` */
export function allowedOrigins(env) {
  return String((env && env.ALLOWED_ORIGINS) || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

/**
 * Headers for an allowed origin, or null when the origin is not on the list.
 * An empty allowlist denies every browser origin (fail closed).
 */
export function corsHeaders(origin, env) {
  if (!origin) return null
  const cleaned = String(origin).replace(/\/+$/, '')
  if (!allowedOrigins(env).includes(cleaned)) return null
  return {
    'Access-Control-Allow-Origin': cleaned,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

// ---------------------------------------------------------------------------
// OpenRouter prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You convert one spoken sentence from an Indian shopkeeper into JSON.
The sentence may be Telugu, Hindi, English, or a mix.
Reply with a single JSON object and nothing else:
{"intent":"sale|payment|check_balance|top_dues|today_total|reminder|delete_last|unknown",
 "customerLabel":"[NAME_1]" or null, "amount": integer rupees or null,
 "type":"credit|cash|upi" or null, "items": [up to 3 short item names], "confidence": 0..1}
Rules:
- customerLabel must be one of the tokens listed by the user, or null. Never invent a name.
- A sale where the shopkeeper says the money is owed/udhar is "credit"; cash and UPI are their own types.
- "payment" means the customer is repaying an old due.
- amount is whole rupees, no currency symbols, no decimals.
- If the sentence is unclear, use intent "unknown" and confidence 0.`

export function buildMessages({ masked, labels }) {
  const customerList = labels.length
    ? labels.map((entry) => entry.label).join(', ')
    : '(none matched)'
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Customers mentioned: ${customerList}\nSentence: ${masked}`,
    },
  ]
}

/**
 * Pull the first JSON object out of a model reply (some free models still wrap
 * it in a ```json fence or add a sentence around it).
 * @returns {unknown|null}
 */
export function extractJson(text) {
  const body = String(text ?? '')
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : body
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
}

/** Free models only, so a mis-set env var cannot quietly cost money. */
export function modelFor(env) {
  const configured = String((env && env.OPENROUTER_MODEL) || '').trim()
  if (configured.endsWith(':free')) return configured
  return 'meta-llama/llama-3.2-3b-instruct:free'
}

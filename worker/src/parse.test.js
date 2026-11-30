import { describe, expect, it, vi } from 'vitest'
import { handleRequest } from './index'
import {
  LlmResultSchema,
  ParseRequestSchema,
  allowedOrigins,
  corsHeaders,
  createRateLimiter,
  extractJson,
  maskPrompt,
  modelFor,
  resolveLabel,
} from './parse'

const ENV = {
  OPENROUTER_API_KEY: 'test-key',
  ALLOWED_ORIGINS: 'https://shop.example',
  OPENROUTER_MODEL: 'meta-llama/llama-3.2-3b-instruct:free',
}

const post = (body, headers = {}) =>
  new Request('https://worker.test/api/parse', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://shop.example',
      'CF-Connecting-IP': '1.2.3.4',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const modelReply = (payload) => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
})

const customers = [
  { id: 'c1', name: 'Ramesh' },
  { id: 'c2', name: 'Lakshmi' },
]

describe('masking', () => {
  it('replaces names with tokens and keeps a label mapping', () => {
    const { masked, labels } = maskPrompt('Ramesh 340 udhar', customers)
    expect(masked).toBe('[NAME_1] 340 udhar')
    expect(labels).toEqual([{ label: '[NAME_1]', id: 'c1' }])
  })

  it('masks Telugu spellings of a Latin-script name and phone numbers', () => {
    const { masked, labels } = maskPrompt('రమేష్ కి 9876543210 కాల్ చేయి', customers, (name) =>
      name === 'Ramesh' ? ['రమేష్', 'रमेश'] : [],
    )
    expect(masked).not.toContain('రమేష్')
    expect(masked).not.toContain('9876543210')
    expect(masked).toContain('[NAME_1]')
    expect(masked).toContain('[PHONE]')
    expect(labels).toEqual([{ label: '[NAME_1]', id: 'c1' }])
  })

  it('masks a phone written with +91 and spaces', () => {
    const { masked } = maskPrompt('call +91 98765 43210 now', [])
    expect(masked).not.toMatch(/98765/)
    expect(masked).toContain('[PHONE]')
  })

  it('never treats part of a longer word as a name', () => {
    const { masked } = maskPrompt('Rameshwari came', customers)
    expect(masked).toContain('Rameshwari')
  })

  it('resolves a label back to a customer id, or null when unknown', () => {
    expect(resolveLabel('[NAME_2]', [{ label: '[NAME_2]', id: 'c2' }])).toBe('c2')
    expect(resolveLabel('[NAME_9]', [{ label: '[NAME_2]', id: 'c2' }])).toBeNull()
    expect(resolveLabel(null, [])).toBeNull()
  })
})

describe('zod schemas', () => {
  it('rejects unknown request fields such as a phone number', () => {
    const result = ParseRequestSchema.safeParse({
      transcript: 'Ramesh 300 udhar',
      customers: [{ id: 'c1', name: 'Ramesh', phone: '9000000001' }],
    })
    expect(result.success).toBe(false)
  })

  it('rejects an empty or oversized transcript', () => {
    expect(ParseRequestSchema.safeParse({ transcript: '   ' }).success).toBe(false)
    expect(ParseRequestSchema.safeParse({ transcript: 'a'.repeat(401) }).success).toBe(false)
  })

  it('rejects model output with a bad amount, type or confidence', () => {
    const base = {
      intent: 'sale',
      customerLabel: null,
      amount: 100,
      type: 'credit',
      items: [],
      confidence: 0.8,
    }
    expect(LlmResultSchema.safeParse(base).success).toBe(true)
    expect(LlmResultSchema.safeParse({ ...base, amount: -5 }).success).toBe(false)
    expect(LlmResultSchema.safeParse({ ...base, amount: 1.5 }).success).toBe(false)
    expect(LlmResultSchema.safeParse({ ...base, amount: 2_000_000 }).success).toBe(false)
    expect(LlmResultSchema.safeParse({ ...base, type: 'bitcoin' }).success).toBe(false)
    expect(LlmResultSchema.safeParse({ ...base, confidence: 4 }).success).toBe(false)
    expect(LlmResultSchema.safeParse({ ...base, intent: 'delete_everything' }).success).toBe(false)
    expect(LlmResultSchema.safeParse({ ...base, customerLabel: 'Ramesh' }).success).toBe(false)
  })
})

describe('rate limiting', () => {
  it('allows the limit then reports retryAfter', () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 })
    expect(limiter.check('ip', 1000).ok).toBe(true)
    expect(limiter.check('ip', 1000).ok).toBe(true)
    const blocked = limiter.check('ip', 1000)
    expect(blocked.ok).toBe(false)
    expect(blocked.retryAfter).toBe(60)
  })

  it('keeps IPs independent and refills after the window', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 10_000 })
    expect(limiter.check('a', 0).ok).toBe(true)
    expect(limiter.check('b', 0).ok).toBe(true)
    expect(limiter.check('a', 5000).ok).toBe(false)
    expect(limiter.check('a', 10_001).ok).toBe(true)
  })
})

describe('CORS', () => {
  it('only echoes an exact allowed origin', () => {
    expect(corsHeaders('https://shop.example', ENV)['Access-Control-Allow-Origin']).toBe(
      'https://shop.example',
    )
    expect(corsHeaders('https://shop.example.evil.test', ENV)).toBeNull()
    expect(corsHeaders('https://other.example', ENV)).toBeNull()
  })

  it('fails closed when no origin is configured', () => {
    expect(allowedOrigins({})).toEqual([])
    expect(corsHeaders('https://shop.example', {})).toBeNull()
  })
})

describe('model helpers', () => {
  it('reads JSON out of a fenced or chatty reply', () => {
    expect(extractJson('```json\n{"intent":"sale"}\n```')).toEqual({ intent: 'sale' })
    expect(extractJson('Sure! {"intent":"sale","amount":10} hope that helps')).toEqual({
      intent: 'sale',
      amount: 10,
    })
    expect(extractJson('no json here')).toBeNull()
    expect(extractJson('{broken')).toBeNull()
  })

  it('refuses a paid model id', () => {
    expect(modelFor({ OPENROUTER_MODEL: 'openai/gpt-4o' })).toMatch(/:free$/)
    expect(modelFor({ OPENROUTER_MODEL: 'x/y:free' })).toBe('x/y:free')
  })
})

describe('POST /api/parse', () => {
  it('answers from the rules and never calls the model when they understand', async () => {
    const fetchImpl = vi.fn()
    const response = await handleRequest(post({ transcript: 'Ramesh 340 udhar', customers }), ENV, {
      fetchImpl,
      limiter: createRateLimiter(),
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.source).toBe('rules')
    expect(body.amount).toBe(340)
    expect(body.customerId).toBe('c1')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('calls the model only when the rules fail, with masked names and no phones', async () => {
    const fetchImpl = vi.fn(async () =>
      modelReply({
        intent: 'sale',
        customerLabel: '[NAME_1]',
        amount: 250,
        type: 'credit',
        items: ['rice'],
        confidence: 0.72,
      }),
    )

    const response = await handleRequest(post({ transcript: 'Ramesh ko zzz', customers }), ENV, {
      fetchImpl,
      limiter: createRateLimiter(),
    })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toEqual({
      source: 'llm',
      intent: 'sale',
      customerId: 'c1', // [NAME_1] resolved back to the ledger id
      amount: 250,
      type: 'credit',
      items: ['rice'],
      confidence: 0.72,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    const sent = JSON.parse(fetchImpl.mock.calls[0][1].body)
    const prompt = sent.messages.map((message) => message.content).join('\n')
    expect(prompt).not.toContain('9000000001')
    expect(sent.model).toMatch(/:free$/)
  })

  it('masks a spoken name before the prompt leaves the Worker', async () => {
    const fetchImpl = vi.fn(async () =>
      modelReply({
        intent: 'unknown',
        customerLabel: null,
        amount: null,
        type: null,
        items: [],
        confidence: 0.2,
      }),
    )

    await handleRequest(post({ transcript: 'Lakshmi zzz', customers }), ENV, {
      fetchImpl,
      limiter: createRateLimiter(),
    })

    const prompt = JSON.parse(fetchImpl.mock.calls[0][1].body)
      .messages.map((message) => message.content)
      .join('\n')
    expect(prompt).not.toContain('Lakshmi')
    expect(prompt).not.toContain('Ramesh')
    expect(prompt).toContain('[NAME_2]')
  })

  it('returns 502 when the model answer does not validate', async () => {
    const fetchImpl = vi.fn(async () => modelReply({ intent: 'sale', amount: 'lots' }))
    const response = await handleRequest(post({ transcript: 'zzz qqq', customers }), ENV, {
      fetchImpl,
      limiter: createRateLimiter(),
    })
    expect(response.status).toBe(502)
  })

  it('returns 503 without a server key', async () => {
    const fetchImpl = vi.fn()
    const response = await handleRequest(
      post({ transcript: 'zzz qqq', customers }),
      { ALLOWED_ORIGINS: 'https://shop.example' },
      { fetchImpl, limiter: createRateLimiter() },
    )
    expect(response.status).toBe(503)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rate limits per IP after the limit is reached', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 })
    const fetchImpl = vi.fn(async () =>
      modelReply({
        intent: 'unknown',
        customerLabel: null,
        amount: null,
        type: null,
        items: [],
        confidence: 0,
      }),
    )

    const first = await handleRequest(post({ transcript: 'zzz qqq', customers }), ENV, {
      fetchImpl,
      limiter,
    })
    const second = await handleRequest(post({ transcript: 'zzz qqq', customers }), ENV, {
      fetchImpl,
      limiter,
    })

    expect(first.status).toBe(200)
    expect(second.status).toBe(429)
    expect(second.headers.get('Retry-After')).toBeTruthy()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects a foreign browser origin with 403 and no CORS headers', async () => {
    const response = await handleRequest(
      post({ transcript: 'Ramesh 100 udhar', customers }, { Origin: 'https://evil.test' }),
      ENV,
      { fetchImpl: vi.fn(), limiter: createRateLimiter() },
    )
    expect(response.status).toBe(403)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('answers preflight for an allowed origin only', async () => {
    const allowed = await handleRequest(
      new Request('https://worker.test/api/parse', {
        method: 'OPTIONS',
        headers: { Origin: 'https://shop.example' },
      }),
      ENV,
    )
    expect(allowed.status).toBe(204)
    expect(allowed.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS')

    const denied = await handleRequest(
      new Request('https://worker.test/api/parse', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.test' },
      }),
      ENV,
    )
    expect(denied.status).toBe(403)
  })

  it('rejects bad input with field paths and no echo of the sentence', async () => {
    const response = await handleRequest(
      post({
        transcript: 'Ramesh 100 udhar',
        customers: [{ id: 'c1', name: 'Ramesh', phone: '9' }],
      }),
      ENV,
    )
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.error).toBe('invalid_input')
    expect(JSON.stringify(body)).not.toContain('udhar')
  })

  it('rejects wrong methods, paths and content types', async () => {
    const wrongPath = await handleRequest(
      new Request('https://worker.test/api/other', { method: 'POST' }),
      ENV,
    )
    expect(wrongPath.status).toBe(404)

    const wrongMethod = await handleRequest(
      new Request('https://worker.test/api/parse', {
        method: 'GET',
        headers: { Origin: 'https://shop.example' },
      }),
      ENV,
    )
    expect(wrongMethod.status).toBe(405)

    const wrongType = await handleRequest(
      post('transcript=hi', { 'Content-Type': 'text/plain' }),
      ENV,
    )
    expect(wrongType.status).toBe(415)
  })
})

/**
 * Optional AI fallback client.
 *
 * Nothing here is required: when `VITE_PARSE_API` is not set (or the Worker is
 * down, slow, or refuses the request) the app behaves exactly as it does with
 * rules alone. `parseWithLlm` never throws — it answers null and the caller
 * keeps the rule result.
 *
 * `VITE_PARSE_API` is a URL, never a key: the OpenRouter key lives only in the
 * Worker's environment.
 */

const ENDPOINT = import.meta.env.VITE_PARSE_API
const TIMEOUT_MS = 6000

const INTENTS = new Set([
  'sale',
  'payment',
  'check_balance',
  'top_dues',
  'today_total',
  'reminder',
  'delete_last',
  'unknown',
])
const TYPES = new Set(['credit', 'cash', 'upi'])

export function llmConfigured() {
  return typeof ENDPOINT === 'string' && /^https?:\/\//.test(ENDPOINT)
}

/**
 * Validate the Worker's answer locally too: the browser should never feed the
 * state machine something the server did not promise.
 * @returns {null | {intent: string, customerId: string|null, amount: number|null,
 *   type: 'credit'|'cash'|'upi'|null, items: string[], confidence: number}}
 */
export function validLlmResult(value) {
  if (!value || typeof value !== 'object') return null
  const { intent, customerId, amount, type, items, confidence } = value

  if (!INTENTS.has(intent)) return null
  if (customerId !== null && !(typeof customerId === 'string' && customerId.length <= 64))
    return null
  if (amount !== null && !(Number.isInteger(amount) && amount >= 0 && amount <= 1_000_000))
    return null
  if (type !== null && !TYPES.has(type)) return null
  if (!Array.isArray(items) || items.length > 3) return null
  if (items.some((item) => typeof item !== 'string' || item.length === 0 || item.length > 60))
    return null
  if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) return null

  return { intent, customerId, amount, type, items, confidence }
}

/**
 * Ask the Worker for a reading. Only the customer id and name are sent — never
 * phones, never the ledger, never balances.
 *
 * @param {string} text
 * @param {Array<{id: string, name: string}>} customers
 * @returns {Promise<null | ReturnType<typeof validLlmResult>>}
 */
export async function parseWithLlm(text, customers = [], options = {}) {
  const endpoint = options.endpoint || ENDPOINT
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null)
  const timeoutMs = options.timeoutMs || TIMEOUT_MS

  if (!endpoint || !fetchImpl) return null
  const transcript = String(text || '').trim()
  if (!transcript) return null

  const payload = {
    transcript: transcript.slice(0, 400),
    customers: (customers || [])
      .slice(0, 50)
      .map((customer) => ({ id: String(customer.id), name: String(customer.name || '') }))
      .filter((customer) => customer.id && customer.name),
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined,
    })
    if (!response || !response.ok) return null
    return validLlmResult(await response.json())
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * The seven tools the AI may ask for, and the only place their arguments are
 * trusted.
 *
 * Gemini's function calls are untrusted input. Every call is validated here
 * before the browser hears about it: whole rupees only, a known transaction
 * type, and short names/items. A rejected call never becomes a proposal and
 * never reaches IndexedDB.
 *
 * This module is plain data + pure functions (no SDK, no network) so the root
 * Vitest run can test it without a Gemini key.
 */

export const MAX_AMOUNT = 1_000_000
export const MAX_NAME = 60
export const MAX_ITEMS = 3
export const MAX_ITEM = 60
export const TRANSACTION_TYPES = ['credit', 'cash', 'upi']

/** Tools that only read: the phone runs these and returns the result. */
export const READ_ONLY_TOOLS = new Set(['get_balance', 'daily_summary', 'top_dues'])

/** Tools that would change the ledger (or message a customer): proposals. */
export const PROPOSAL_TOOLS = new Set([
  'add_sale',
  'record_payment',
  'send_reminder',
  'delete_last',
])

const CUSTOMER_NAME = {
  type: 'STRING',
  description: 'Customer name exactly as the shopkeeper said it, 2-60 characters.',
}

const AMOUNT = {
  type: 'INTEGER',
  description: 'Whole rupees, 1 to 1000000. Never paise, never a decimal.',
}

/**
 * Declarations handed to `live.connect({config:{tools}})`.
 * Kept as plain JSON so the same list can be inspected in tests.
 */
export const TOOL_DECLARATIONS = [
  {
    name: 'add_sale',
    description:
      'Propose a sale (udhar or paid) for an existing customer. This only shows a read-back to the shopkeeper; it never saves.',
    parameters: {
      type: 'OBJECT',
      properties: {
        customer_name: CUSTOMER_NAME,
        amount: AMOUNT,
        type: {
          type: 'STRING',
          enum: TRANSACTION_TYPES,
          description: 'credit = udhar, cash or upi = paid now.',
        },
        items: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Up to 3 short item names, optional.',
        },
      },
      required: ['customer_name', 'amount'],
    },
  },
  {
    name: 'record_payment',
    description:
      'Propose a repayment received from a customer. This only shows a read-back; it never saves.',
    parameters: {
      type: 'OBJECT',
      properties: { customer_name: CUSTOMER_NAME, amount: AMOUNT },
      required: ['customer_name', 'amount'],
    },
  },
  {
    name: 'get_balance',
    description: 'Read how much one customer owes right now.',
    parameters: {
      type: 'OBJECT',
      properties: { customer_name: CUSTOMER_NAME },
      required: ['customer_name'],
    },
  },
  {
    name: 'daily_summary',
    description: "Read today's cash, UPI, credit and total sales.",
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'top_dues',
    description: 'Read the three customers who owe the most.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'send_reminder',
    description:
      'Prepare a polite WhatsApp reminder for a customer with a pending balance. The shopkeeper still taps send.',
    parameters: {
      type: 'OBJECT',
      properties: { customer_name: CUSTOMER_NAME },
      required: ['customer_name'],
    },
  },
  {
    name: 'delete_last',
    description:
      'Propose deleting the most recent entry. This only asks for confirmation; it never deletes.',
    parameters: { type: 'OBJECT', properties: {} },
  },
]

const TOOL_NAMES = new Set(TOOL_DECLARATIONS.map((tool) => tool.name))

const NAME_PATTERN = /^[\p{L}\p{M} .'-]+$/u

/** Trim and bound a spoken customer name; reject punctuation-only input. */
export function cleanCustomerName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim().replace(/\s+/g, ' ')
  if (name.length < 2 || name.length > MAX_NAME) return null
  if (!NAME_PATTERN.test(name)) return null
  return name
}

/** Whole rupees only. "340.5", "340" and -5 are all refused. */
export function cleanAmount(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  if (value < 1 || value > MAX_AMOUNT) return null
  return value
}

function cleanType(value) {
  if (value === undefined || value === null || value === '') return 'credit'
  if (typeof value !== 'string') return null
  return TRANSACTION_TYPES.includes(value) ? value : null
}

function cleanItems(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null
  const items = []
  for (const item of value) {
    if (typeof item !== 'string') return null
    const text = item.trim()
    if (!text || text.length > MAX_ITEM) return null
    items.push(text)
  }
  return items
}

const FIELDS = {
  add_sale: ['customer_name', 'amount', 'type', 'items'],
  record_payment: ['customer_name', 'amount'],
  get_balance: ['customer_name'],
  daily_summary: [],
  top_dues: [],
  send_reminder: ['customer_name'],
  delete_last: [],
}

/**
 * Validate one function call from the model.
 *
 * @param {string} name
 * @param {unknown} rawArgs
 * @returns {{ok: true, call: {name: string, args: object}}
 *   | {ok: false, error: string}}
 */
export function validateToolCall(name, rawArgs) {
  if (typeof name !== 'string' || !TOOL_NAMES.has(name)) {
    return { ok: false, error: 'unknown_tool' }
  }
  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs
  if (typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, error: 'bad_arguments' }
  }

  const allowed = FIELDS[name]
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return { ok: false, error: `unexpected_argument:${key}` }
  }

  if (name === 'daily_summary' || name === 'top_dues' || name === 'delete_last') {
    return { ok: true, call: { name, args: {} } }
  }

  const customerName = cleanCustomerName(args.customer_name)
  if (!customerName) return { ok: false, error: 'bad_customer_name' }

  if (name === 'get_balance' || name === 'send_reminder') {
    return { ok: true, call: { name, args: { customer_name: customerName } } }
  }

  const amount = cleanAmount(args.amount)
  if (amount === null) return { ok: false, error: 'bad_amount' }

  if (name === 'record_payment') {
    return { ok: true, call: { name, args: { customer_name: customerName, amount } } }
  }

  const type = cleanType(args.type)
  if (!type) return { ok: false, error: 'bad_type' }
  const items = cleanItems(args.items)
  if (!items) return { ok: false, error: 'bad_items' }

  return {
    ok: true,
    call: { name, args: { customer_name: customerName, amount, type, items } },
  }
}

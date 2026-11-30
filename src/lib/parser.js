/**
 * Dukaan Voice transcript parser.
 *
 * This module is PURE: no DOM, no IndexedDB, no speech APIs. Everything is a
 * plain function of (transcript, customers), which is why it can be unit
 * tested with Vitest (see parser.test.js). The conversation state machine in
 * conversation.js drives it; the UI only speaks the messages it returns.
 *
 * What it understands, in Telugu, Hindi and English (mixed freely):
 *
 *   "Ramesh 340 rupees udhar"             -> sale, credit, 340
 *   "రమేష్ మూడు వందల నలభై రూపాయలు అప్పు"   -> sale, credit, 340 (Telugu words)
 *   "रमेश को तीन सौ चालीस रुपये उधार"       -> sale, credit, 340 (Hindi words)
 *   "Fatima three hundred forty credit"   -> sale, credit, 340 (English words)
 *   "Ramesh ne 200 diye"                  -> payment, 200 (udhaar being repaid)
 *   "Ramesh balance" / "రమేష్ బాకీ ఎంత"     -> check_balance
 *   "Ramesh ka account dikhao"             -> open_account
 *   "रमेश का खाता दिखाओ"                    -> open_account
 *   "top dues" / "sabse zyada baki"       -> top_dues
 *   "today report" / "आज का हिसाब"         -> today_total (today's report)
 *   "Ramesh ko reminder bhejo"            -> reminder
 *   "delete last entry"                   -> delete_last
 *   "haan" / "అవును" / "हाँ"                -> yes
 *
 * Money is always an integer number of rupees.
 */

import { findNumberRuns, isNumberWord, NUMBER_WORDS, MULTIPLIER_WORDS } from './numbers'
import { findCustomerMentions } from './fuzzy'
import { canonicalItemWord, MERGED } from './lexicon'

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * All vocabulary comes from `src/lexicon/<lang>.json` (see lib/lexicon.js).
 * CUSTOMER_ALIASES is public because the fuzzy matcher and the conversation
 * machine share it, and the keys are the seeded customer names.
 */
export const CUSTOMER_ALIASES = MERGED.customers

/** Words that mark how the money came in. */
export const TYPE_WORDS = {
  credit: MERGED.keywords.credit,
  cash: MERGED.keywords.cash,
  upi: MERGED.keywords.upi,
}

const TYPE_WORD_SET = new Set(Object.values(TYPE_WORDS).flat())

export const CURRENCY_WORDS = new Set(MERGED.keywords.currency)

/** Words that mark a repayment: the customer is giving us money. */
const PAYMENT_WORDS = MERGED.keywords.payment

/** Filler words removed before we keep the rest as the "items" text. */
const FILLER_WORDS = new Set(MERGED.keywords.filler)

const TODAY_WORDS = MERGED.keywords.today
const TOTAL_WORDS = MERGED.keywords.total
const REPORT_WORDS = MERGED.keywords.report
const BALANCE_WORDS = MERGED.keywords.balance
const HOW_MUCH_WORDS = MERGED.keywords.howMuch
const TOP_DUES_WORDS = MERGED.keywords.topDues
const REMINDER_WORDS = MERGED.keywords.reminder
const DELETE_WORDS = MERGED.keywords.delete

/**
 * "Delete everything" and friends. There is deliberately no bulk delete in
 * the app, so these are only used to say so out loud instead of silently
 * deleting the last entry and looking like it worked.
 */
const BULK_DELETE_WORDS = MERGED.keywords.bulkDelete

/** "account", "khata"…: open the customer's detail screen. */
const ACCOUNT_WORDS = [
  'account',
  'khata',
  'khatha',
  'khaata',
  'ledger',
  'ఖాతా',
  'ఖాతాలు',
  'खाता',
  'खाते',
]

/** "show"/"open": with an account word this is a navigation request. */
const SHOW_WORDS = [
  'show',
  'open',
  'dikhao',
  'dikha',
  'dikhaao',
  'kholo',
  'khol',
  'చూపించు',
  'చూపించండి',
  'చూపించవా',
  'दिखाओ',
  'दिखाएं',
  'खोलो',
  'खोल',
]

const YES_WORDS = MERGED.keywords.yes

const NO_WORDS = MERGED.keywords.no

/** Words that can never be a new customer name. */
const DICTIONARY_WORDS = new Set([
  ...TYPE_WORD_SET,
  ...CURRENCY_WORDS,
  ...FILLER_WORDS,
  ...PAYMENT_WORDS,
  ...TODAY_WORDS,
  ...TOTAL_WORDS,
  ...REPORT_WORDS,
  ...BALANCE_WORDS,
  ...HOW_MUCH_WORDS,
  ...ACCOUNT_WORDS,
  ...REMINDER_WORDS,
  ...TOP_DUES_WORDS.flatMap((term) => term.split(' ')),
  ...DELETE_WORDS.flatMap((term) => term.split(' ')),
  ...BULK_DELETE_WORDS.flatMap((term) => term.split(' ')),
  ...YES_WORDS,
  ...NO_WORDS,
  ...MERGED.keywords.amountField,
  ...MERGED.keywords.typeField,
  ...MERGED.keywords.customerField,
  ...MERGED.keywords.itemField,
  'inr',
  'new',
  'customer',
  'name',
  'amount',
  'type',
  'rs',
])

// ---------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------

const DIGIT_MAP = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
  '౦': '0',
  '౧': '1',
  '౨': '2',
  '౩': '3',
  '౪': '4',
  '౫': '5',
  '౬': '6',
  '౭': '7',
  '౮': '8',
  '౯': '9',
}

/** Lowercase, strip punctuation, make "₹1,240" readable as "rupees 1240". */
export function normaliseTranscript(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[०-९౦-౯]/g, (digit) => DIGIT_MAP[digit] || digit)
    .replace(/(\d)[,](\d)/g, '$1$2') // 1,240 -> 1240
    .replace(/₹/g, ' rupees ')
    .replace(/[.!?;:"“”‘’()।]/g, ' ') // keep apostrophes ("today's")
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const isAsciiWord = (term) => /^[a-z0-9' ]+$/i.test(term)

/**
 * Whole-word match for Latin text ("aaj" must not match inside "aajkal")
 * and plain substring match for Telugu/Devanagari, because word boundaries
 * around those scripts are unreliable in JavaScript regexes.
 */
function hasWord(norm, term) {
  if (!term) return false
  if (isAsciiWord(term)) return ` ${norm} `.includes(` ${term} `)
  return norm.includes(term)
}

function hasAny(norm, terms) {
  return terms.some((term) => hasWord(norm, term))
}

// ---------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------

function isCurrencyNear(tokens, index) {
  for (const offset of [-2, -1, 1, 2]) {
    const token = tokens[index + offset]
    if (token && CURRENCY_WORDS.has(token)) return true
  }
  return false
}

/**
 * Find the rupee amount.
 *
 * 1. Digits directly next to a currency word win ("2 kg rice 340 rupees").
 * 2. Otherwise the largest number wins ("Ramesh 340 for 2 kg rice").
 * 3. With no digits at all, number words are read ("teen sau chalis").
 */
export function extractAmount(norm) {
  const tokens = norm ? norm.split(' ') : []
  const numeric = []

  tokens.forEach((token, index) => {
    if (/^\d+$/.test(token)) numeric.push({ amount: Number(token), index })
    else if (/^\d+rs$/.test(token)) numeric.push({ amount: Number(token.replace('rs', '')), index })
  })

  if (numeric.length) {
    const withCurrency = numeric.filter((entry) => isCurrencyNear(tokens, entry.index))
    if (withCurrency.length) {
      const chosen = withCurrency[withCurrency.length - 1]
      return { amount: chosen.amount, startIndex: chosen.index, endIndex: chosen.index }
    }
    const largest = numeric.reduce((a, b) => (b.amount >= a.amount ? b : a))
    return { amount: largest.amount, startIndex: largest.index, endIndex: largest.index }
  }

  const runs = findNumberRuns(tokens)
  if (!runs.length) return null
  const withCurrency = runs.filter(
    (run) => isCurrencyNear(tokens, run.startIndex) || isCurrencyNear(tokens, run.endIndex),
  )
  const pool = withCurrency.length ? withCurrency : runs
  return pool.reduce((a, b) => (b.amount >= a.amount ? b : a))
}

// ---------------------------------------------------------------------------
// Type, items, new customer names
// ---------------------------------------------------------------------------

/** @returns {'credit'|'cash'|'upi'|null} null when the type was not spoken. */
export function detectType(norm) {
  for (const type of ['credit', 'cash', 'upi']) {
    if (hasAny(norm, TYPE_WORDS[type])) return type
  }
  return null
}

/** Everything left after removing customer, amount, type and filler words. */
function extractItems(tokens, { aliasWords, numberRange, nameWords }) {
  const kept = tokens.filter((token, index) => {
    if (numberRange && index >= numberRange.startIndex && index <= numberRange.endIndex)
      return false
    if (/^\d+(rs)?$/.test(token)) return false
    if (CURRENCY_WORDS.has(token)) return false
    if (TYPE_WORD_SET.has(token)) return false
    if (FILLER_WORDS.has(token)) return false
    if (NUMBER_WORDS[token] !== undefined) return false
    if (MULTIPLIER_WORDS[token] !== undefined) return false
    if (aliasWords.has(token)) return false
    if (nameWords.has(token)) return false
    return true
  })
  const text = kept
    .map((token) => canonicalItemWord(token))
    .join(' ')
    .trim()
  return text ? [text] : []
}

/**
 * First unknown Latin word before the amount, read as a possible new customer:
 * "Anil 200 udhar" -> "Anil". Nothing is proposed when the name comes after the
 * amount ("340 udhar rice"), so a stray item word never becomes a customer.
 */
function findNewCustomerName(tokens, raw) {
  const cutoff = tokens.findIndex((token) => isNumberWord(token))
  const limit = cutoff === -1 ? tokens.length : cutoff
  const rawWords = String(raw).split(/\s+/)

  for (let i = 0; i < limit; i += 1) {
    const token = tokens[i]
    if (!/^[a-z]{2,}$/.test(token)) continue
    if (DICTIONARY_WORDS.has(token)) continue
    const rawWord = rawWords.find((word) => word.replace(/[^A-Za-z]/g, '').toLowerCase() === token)
    const clean = (rawWord || token).replace(/[^A-Za-z]/g, '')
    if (!clean) return null
    return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase()
  }
  return null
}

const EMPTY_RESULT = (raw) => ({
  intent: 'unknown',
  customerId: null,
  customerName: null,
  customerCandidates: [],
  newCustomerName: null,
  amount: null,
  type: null,
  typeExplicit: false,
  items: [],
  rawTranscript: raw,
  confidence: 0,
})

/**
 * Parse one utterance.
 *
 * @param {string} text raw transcript (spoken or typed)
 * @param {Array<{id: string, name: string, phone?: string, balance?: number}>} customers
 * @param {{aliases?: Record<string, string[]>}} [options] learned per-customer aliases
 * @returns {{
 *   intent: 'sale'|'payment'|'check_balance'|'open_account'|'top_dues'|'today_total'|'reminder'|'delete_last'|'bulk_delete'|'unknown',
 *   customerId: string|null,
 *   customerName: string|null,
 *   customerCandidates: Array<{id: string, name: string}>,
 *   newCustomerName: string|null,
 *   amount: number|null,
 *   type: 'credit'|'cash'|'upi'|null,
 *   typeExplicit: boolean,
 *   items: string[],
 *   rawTranscript: string,
 *   confidence: number
 * }}
 */
export function parseTranscript(text, customers = [], options = {}) {
  const raw = String(text ?? '')
  const norm = normaliseTranscript(raw)
  if (!norm) return EMPTY_RESULT(raw)

  const learnedAliases = options.aliases || {}
  const tokens = norm.split(' ')
  const mention = findCustomerMentions(norm, customers, CUSTOMER_ALIASES, learnedAliases)
  const customer = mention.customer
  const candidates = mention.candidates || []
  const numberRange = extractAmount(norm)
  const amount = numberRange ? numberRange.amount : null
  const type = detectType(norm)
  const newCustomerName = customer || candidates.length ? null : findNewCustomerName(tokens, raw)

  const base = {
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : null,
    customerCandidates: candidates.map((entry) => ({ id: entry.id, name: entry.name })),
    newCustomerName,
    amount,
    rawTranscript: raw,
    items: [],
    typeExplicit: Boolean(type),
  }

  // --- Question / command intents (checked before sale) --------------------
  // Bulk deletion does not exist. Say so rather than half-doing it.
  if (hasAny(norm, BULK_DELETE_WORDS)) {
    return { ...base, intent: 'bulk_delete', type: null, confidence: 0.95 }
  }

  if (hasAny(norm, DELETE_WORDS)) {
    return { ...base, intent: 'delete_last', type: null, confidence: 0.95 }
  }

  if (hasAny(norm, TOP_DUES_WORDS)) {
    return { ...base, intent: 'top_dues', type: null, confidence: 0.95 }
  }

  const mentionsToday = hasAny(norm, TODAY_WORDS)
  const mentionsTotal = hasAny(norm, TOTAL_WORDS) || hasAny(norm, REPORT_WORDS)
  if (mentionsToday && mentionsTotal) {
    return { ...base, intent: 'today_total', type: null, confidence: 0.9 }
  }

  // "Ramesh ka account dikhao" opens his detail screen. A balance question
  // ("Ramesh account balance") still belongs to check_balance below.
  // "khata" alone also means balance, so only a show/open verb makes this
  // navigation; "Ramesh account balance" stays a balance question.
  const asksToOpen = hasAny(norm, SHOW_WORDS)
  if (hasAny(norm, ACCOUNT_WORDS) && (asksToOpen || !hasAny(norm, BALANCE_WORDS))) {
    return { ...base, intent: 'open_account', type: null, confidence: customer ? 0.95 : 0.6 }
  }

  if (hasAny(norm, REMINDER_WORDS)) {
    return { ...base, intent: 'reminder', type: null, confidence: 0.9 }
  }

  if (hasAny(norm, BALANCE_WORDS) && amount === null) {
    return { ...base, intent: 'check_balance', type: null, confidence: customer ? 0.9 : 0.6 }
  }

  if (hasAny(norm, PAYMENT_WORDS)) {
    return {
      ...base,
      intent: 'payment',
      type: type || 'cash',
      confidence: amount ? 0.9 : 0.5,
    }
  }

  if (amount === null || amount <= 0) {
    // Balance questions phrased as "how much" have no amount either.
    if (hasAny(norm, HOW_MUCH_WORDS) && customer) {
      return { ...base, intent: 'check_balance', type: null, confidence: 0.7 }
    }
    // "Ramesh udhar" — a sale missing only the money. The conversation asks
    // "How much?" instead of throwing the sentence away.
    if (customer && (type || hasAny(norm, [...CURRENCY_WORDS]))) {
      return { ...base, intent: 'sale', type: type || 'credit', confidence: 0.5 }
    }
    return {
      ...base,
      intent: 'unknown',
      type: null,
      confidence: customer ? 0.3 : 0,
    }
  }

  // --- A sale -------------------------------------------------------------
  const aliasWords = new Set()
  const matchedIds = [customer && customer.id, ...candidates.map((entry) => entry.id)].filter(
    Boolean,
  )
  for (const id of matchedIds) {
    for (const learned of learnedAliases[id] || []) {
      for (const word of String(learned).toLowerCase().split(' ')) aliasWords.add(word)
    }
  }
  for (const name of [customer && customer.name, ...candidates.map((entry) => entry.name)]) {
    if (!name) continue
    for (const alias of [name.toLowerCase(), ...(CUSTOMER_ALIASES[name] || [])]) {
      for (const word of alias.split(' ')) aliasWords.add(word)
    }
  }
  const nameWords = new Set(newCustomerName ? [newCustomerName.toLowerCase()] : [])

  return {
    ...base,
    intent: 'sale',
    type: type || 'credit', // an udhar shop's default when unspoken
    items: extractItems(tokens, { aliasWords, numberRange, nameWords }),
    confidence: Math.min(1, 0.8 + (type ? 0.2 : 0)),
  }
}

/**
 * Read a yes/no answer.
 * @returns {boolean|null} null when the answer was neither yes nor no.
 */
export function parseYesNo(text) {
  const norm = normaliseTranscript(text)
  if (!norm) return null
  if (hasAny(norm, NO_WORDS)) return false
  if (hasAny(norm, YES_WORDS)) return true
  return null
}

const AMOUNT_FIELD_WORDS = MERGED.keywords.amountField
const TYPE_FIELD_WORDS = MERGED.keywords.typeField
const CUSTOMER_FIELD_WORDS = MERGED.keywords.customerField
const ITEM_FIELD_WORDS = MERGED.keywords.itemField

/**
 * A single-field correction to the read-back card:
 *   "amount 360"    -> { field: 'amount', amount: 360 }
 *   "type cash"     -> { field: 'type', type: 'cash' }
 *   "customer Ramesh" -> { field: 'customer', customerId, customerName }
 *   "360"           -> { field: 'amount', amount: 360 }  (bare, in edit mode)
 *
 * @returns {null | {field: 'amount', amount: number}
 *   | {field: 'type', type: 'credit'|'cash'|'upi'}
 *   | {field: 'customer', customerId?: string, customerName?: string, newCustomerName?: string}
 *   | {field: 'items', items: string[]}}
 */
export function parseCorrection(text, customers = [], options = {}) {
  const norm = normaliseTranscript(text)
  if (!norm) return null
  const tokens = norm.split(' ')

  if (hasAny(norm, AMOUNT_FIELD_WORDS)) {
    const range = extractAmount(norm)
    if (range && range.amount > 0) return { field: 'amount', amount: range.amount }
  }

  if (hasAny(norm, TYPE_FIELD_WORDS)) {
    const type = detectType(norm)
    if (type) return { field: 'type', type }
  }

  if (hasAny(norm, CUSTOMER_FIELD_WORDS)) {
    const parsed = parseTranscript(norm, customers, options)
    if (parsed.customerId) {
      return { field: 'customer', customerId: parsed.customerId, customerName: parsed.customerName }
    }
    if (parsed.newCustomerName)
      return { field: 'customer', newCustomerName: parsed.newCustomerName }
  }

  if (hasAny(norm, ITEM_FIELD_WORDS)) {
    const items = tokens.filter((token) => !ITEM_FIELD_WORDS.includes(token))
    if (items.length) return { field: 'items', items: [items.join(' ')] }
  }

  // A bare value is only accepted on its own ("360", "cash").
  if (tokens.length === 1) {
    const range = extractAmount(norm)
    if (range && range.amount > 0) return { field: 'amount', amount: range.amount }
    const type = detectType(norm)
    if (type) return { field: 'type', type }
  }

  return null
}

export const __test__ = {
  normaliseTranscript,
  extractAmount,
  CUSTOMER_ALIASES,
  TYPE_WORDS,
}

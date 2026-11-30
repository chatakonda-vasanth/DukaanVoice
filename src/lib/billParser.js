/**
 * Spoken phrases that build a live bill.
 *
 * This is the first rule parser the shopkeeper's words meet when a bill is
 * open (or when the sentence names a unit, like "2 kilos sugar"). Gemini is
 * only asked when nothing here matches.
 *
 *   "1 kilo sugar 40 rupees"  -> add sugar, 1 kg, ₹40/kg (saves the price)
 *   "2 kilos sugar"           -> add sugar, 2 kg, using the saved price
 *   "half kilo sugar"         -> add sugar, ½ kg
 *   "250 grams sugar"         -> add sugar, 250 g
 *   "sugar 42 rupees"         -> add at a new price; the caller asks first
 *   "remove sugar"            -> drop sugar's lines
 *   "change sugar to 3 kilos" -> change the quantity
 *   "undo last item"          -> drop the last line
 *   "10 rupees discount"      -> ₹10 off
 *   "5 percent discount"      -> 5% off, rounded to whole rupees
 *   "bill done" / "total"     -> finish and read the total back
 *   "Ramesh ka bill"          -> open a bill for Ramesh
 *
 * Pure: no DOM, no storage. The money rules live in bill.js.
 */

import { MERGED, canonicalItemWord } from './lexicon'
import { findNumberRuns, MULTIPLIER_WORDS, NUMBER_WORDS } from './numbers'
import { normaliseTranscript } from './parser'

/** Spoken unit words, in English, Telugu and Hindi (and common dialects). */
export const UNIT_WORDS = {
  kg: [
    'kg',
    'kgs',
    'kilo',
    'kilos',
    'kilogram',
    'kilograms',
    'కిలో',
    'కిలోలు',
    'కేజీ',
    'किलो',
    'किलोग्राम',
    'केजी',
  ],
  g: ['g', 'gm', 'gms', 'gram', 'grams', 'గ్రాము', 'గ్రాములు', 'గ్రా', 'ग्राम', 'ग्राम्स'],
  litre: ['l', 'lt', 'litre', 'litres', 'liter', 'liters', 'లీటర్', 'లీటర్లు', 'लीटर'],
  ml: [
    'ml',
    'millilitre',
    'milliliter',
    'millilitres',
    'milliliters',
    'మిల్లీలీటర్',
    'मिलीलीटर',
    'मिली',
  ],
  piece: ['piece', 'pieces', 'pcs', 'pc', 'నగ', 'ముక్క', 'पीस', 'नग'],
  packet: ['packet', 'packets', 'pack', 'packs', 'ప్యాకెట్', 'ప్యాకెట్లు', 'पैकेट'],
}

const UNIT_BY_WORD = {}
for (const [unit, words] of Object.entries(UNIT_WORDS)) {
  for (const word of words) UNIT_BY_WORD[word] = unit
}

/** Half and quarter are how people buy, so they are real quantities. */
const FRACTIONS = {
  half: 0.5,
  aadha: 0.5,
  adha: 0.5,
  ardha: 0.5,
  halfa: 0.5,
  అర: 0.5,
  आधा: 0.5,
  quarter: 0.25,
  paav: 0.25,
  పావు: 0.25,
  पाव: 0.25,
}

const CURRENCY = new Set(MERGED.keywords.currency)
const TYPE_WORDS = new Set([
  ...MERGED.keywords.credit,
  ...MERGED.keywords.cash,
  ...MERGED.keywords.upi,
])
const FILLER = new Set(MERGED.keywords.filler)

const BILL_WORDS = new Set(['bill', 'billing', 'బిల్లు', 'బిల్', 'बिल'])
const DONE_WORDS = new Set([
  'done',
  'finish',
  'finished',
  'complete',
  'completed',
  'ready',
  'khatam',
  'పూర్తి',
  'పూర్తయింది',
  'खत्म',
  'पूरा',
])
const DISCOUNT_WORDS = new Set(['discount', 'discounts', 'రాయితీ', 'తగ్గింపు', 'छूट', 'छुट'])
const PERCENT_WORDS = new Set(['percent', 'percentage', 'శాతం', 'ప్రతిశతం', 'प्रतिशत', 'शत'])
const REMOVE_WORDS = new Set(['remove', 'delete', 'తీసేయి', 'తీసి', 'हटाओ', 'हटा', 'निकालो'])
const CHANGE_WORDS = new Set(['change', 'మార్చు', 'मार్చు', 'बदलो', 'बदल', 'badal'])
const UNDO_WORDS = new Set(['undo', 'వెనక్కి', 'पूर्ववत'])
const ITEM_WORDS = new Set(['item', 'items', 'సరుకు', 'सामान'])

const isDigit = (token) => /^\d+(\.\d+)?$/.test(token)

function isNumberToken(token) {
  return (
    isDigit(token) ||
    NUMBER_WORDS[token] !== undefined ||
    MULTIPLIER_WORDS[token] !== undefined ||
    FRACTIONS[token] !== undefined
  )
}

function unitAt(tokens, index) {
  return UNIT_BY_WORD[tokens[index]] || null
}

/** The number spoken right before a unit ("2" in "2 kilos"). */
function quantityBefore(tokens, unitIndex) {
  for (let i = unitIndex - 1; i >= Math.max(0, unitIndex - 3); i -= 1) {
    const token = tokens[i]
    if (isDigit(token)) return { qty: Number(token), start: i, end: i }
    if (FRACTIONS[token] !== undefined) return { qty: FRACTIONS[token], start: i, end: i }
  }
  const runs = findNumberRuns(tokens)
  const adjacent = runs.filter((run) => run.endIndex === unitIndex - 1)
  const run = adjacent[adjacent.length - 1]
  return run ? { qty: run.amount, start: run.startIndex, end: run.endIndex } : null
}

/**
 * The rupee price in a sentence: the number next to a currency word, so
 * "2 kilos sugar 80 rupees" prices the line at 80, not at 2.
 */
function findPrice(tokens) {
  for (let i = 1; i < tokens.length; i += 1) {
    if (!CURRENCY.has(tokens[i])) continue
    // A number spoken right before the currency word owns the price.
    for (let j = i - 1; j >= Math.max(0, i - 4); j -= 1) {
      const token = tokens[j]
      if (isDigit(token)) return { amount: Number(token), start: j, end: j }
      if (FRACTIONS[token] !== undefined) {
        return { amount: FRACTIONS[token], start: j, end: j }
      }
    }
    // "teen sau chalis rupees": the whole number phrase, not its last word.
    const runs = findNumberRuns(tokens.slice(0, i)).filter((run) => run.endIndex === i - 1)
    if (runs.length) {
      const run = runs[runs.length - 1]
      return { amount: run.amount, start: run.startIndex, end: run.endIndex }
    }
    const anyRun = findNumberRuns(tokens.slice(0, i))
    if (anyRun.length) {
      const run = anyRun[anyRun.length - 1]
      return { amount: run.amount, start: run.startIndex, end: run.endIndex }
    }
  }
  return null
}

/**
 * Everything that is not a number, unit, currency word, verb, bill word or
 * filler becomes the item name. Two words ("tooth paste") stay together.
 */
function itemFromTokens(tokens, consumed) {
  const kept = tokens.filter((token, index) => {
    if (consumed.has(index)) return false
    if (CURRENCY.has(token)) return false
    if (TYPE_WORDS.has(token)) return false
    if (FILLER.has(token)) return false
    if (BILL_WORDS.has(token) || DONE_WORDS.has(token)) return false
    if (DISCOUNT_WORDS.has(token) || PERCENT_WORDS.has(token)) return false
    if (REMOVE_WORDS.has(token) || CHANGE_WORDS.has(token) || UNDO_WORDS.has(token)) return false
    if (ITEM_WORDS.has(token) || token === 'to' || token === 'the') return false
    if (isNumberToken(token)) return false
    return true
  })
  if (!kept.length) return null
  return {
    label: kept.join(' '),
    name: kept.map((token) => canonicalItemWord(token)).join(' '),
    indices: kept.map((token) => tokens.indexOf(token)).filter((index) => index >= 0),
  }
}

function detectBillType(tokens) {
  for (const type of ['credit', 'cash', 'upi']) {
    if (tokens.some((token) => MERGED.keywords[type].includes(token))) return type
  }
  return null
}

/**
 * Read one bill phrase.
 *
 * @returns {null | {kind: 'bill_start'}
 *   | {kind: 'bill_add', name: string, label: string, qty: number|null, unit: string|null, price: number|null}
 *   | {kind: 'bill_remove', name: string, label: string}
 *   | {kind: 'bill_change', name: string, label: string, qty: number, unit: string|null}
 *   | {kind: 'bill_undo'}
 *   | {kind: 'bill_discount', discountKind: 'rupees'|'percent', value: number}
 *   | {kind: 'bill_finish', type: 'credit'|'cash'|'upi'|null}}
 */
export function parseBillUtterance(text) {
  const norm = normaliseTranscript(text)
  if (!norm) return null
  const tokens = norm.split(' ')
  const has = (set) => tokens.some((token) => set.has(token))

  // "undo last item" — an undo of a ledger entry never says "item".
  if (has(UNDO_WORDS) && has(ITEM_WORDS)) return { kind: 'bill_undo' }

  // "bill done", "total", "bill complete"
  const billFinish =
    !has(DISCOUNT_WORDS) &&
    ((has(BILL_WORDS) && has(DONE_WORDS)) ||
      (tokens.length <= 2 && (tokens.includes('total') || tokens.includes('మొత్తం'))))
  if (billFinish) {
    if (tokens.includes('today') || tokens.includes('aaj')) return null
    return { kind: 'bill_finish', type: detectBillType(tokens) }
  }

  // "10 rupees discount" / "5 percent discount"
  if (has(DISCOUNT_WORDS)) {
    const runs = findNumberRuns(tokens)
    const digits = tokens.filter(isDigit).map(Number)
    const value = digits.length ? digits[0] : runs.length ? runs[0].amount : null
    if (value === null || value <= 0) return null
    return {
      kind: 'bill_discount',
      discountKind: has(PERCENT_WORDS) ? 'percent' : 'rupees',
      value,
    }
  }

  if (has(REMOVE_WORDS)) {
    const consumed = new Set()
    tokens.forEach((token, index) => {
      if (REMOVE_WORDS.has(token)) consumed.add(index)
    })
    const item = itemFromTokens(tokens, consumed)
    return item ? { kind: 'bill_remove', name: item.name, label: item.label } : null
  }

  if (has(CHANGE_WORDS)) {
    const toIndex = tokens.indexOf('to')
    if (toIndex === -1) return null
    const head = tokens.slice(0, toIndex)
    const consumed = new Set()
    tokens.forEach((token, index) => {
      if (CHANGE_WORDS.has(token) || token === 'to') consumed.add(index)
    })
    const item = itemFromTokens(head, new Set(['__none__']))
    if (!item) return null
    let qty = null
    let unit = null
    for (let i = toIndex + 1; i < tokens.length; i += 1) {
      const candidate = unitAt(tokens, i)
      if (candidate) {
        unit = candidate
        consumed.add(i)
        const quantity = quantityBefore(tokens, i)
        if (quantity) qty = quantity.qty
        break
      }
    }
    if (qty === null) {
      const quantity = findNumberRuns(tokens.slice(toIndex + 1))[0]
      if (quantity) qty = quantity.amount
    }
    if (qty === null || qty <= 0) return null
    return { kind: 'bill_change', name: item.name, label: item.label, qty, unit }
  }

  // "Ramesh ka bill": open a bill; the conversation binds the customer.
  if (has(BILL_WORDS)) return { kind: 'bill_start' }

  // An ordinary ledger sale ("Ramesh 340 rupees udhar") is not a bill line.
  if (has(TYPE_WORDS)) return null

  let price = findPrice(tokens)
  const consumed = new Set()
  if (price) {
    for (let i = price.start; i <= price.end; i += 1) consumed.add(i)
    tokens.forEach((token, index) => {
      if (CURRENCY.has(token)) consumed.add(index)
    })
  }

  let qty = null
  let unit = null
  for (let i = 0; i < tokens.length; i += 1) {
    const candidate = unitAt(tokens, i)
    if (!candidate) continue
    unit = candidate
    consumed.add(i)
    const quantity = quantityBefore(tokens, i)
    if (quantity) {
      qty = quantity.qty
      for (let j = quantity.start; j <= quantity.end; j += 1) consumed.add(j)
    }
    break
  }

  // "oil 1 litre 120": a number after the unit and no currency word is still
  // the price. Without a unit, a bare number is the price only when the
  // quantity was not already read ("sugar 42").
  if (!price) {
    const spare = tokens
      .map((token, index) => ({ token, index }))
      .filter(({ token, index }) => !consumed.has(index) && isDigit(token))
    const last = spare[spare.length - 1]
    if (last && (unit || qty === null)) {
      price = { amount: Number(last.token), start: last.index, end: last.index }
      consumed.add(last.index)
    }
  }

  const item = itemFromTokens(tokens, consumed)
  if (!item) return null
  // A bill line needs a unit, a quantity or a price; a bare word is chit-chat.
  if (!unit && qty === null && !price) return null
  return {
    kind: 'bill_add',
    name: item.name,
    label: item.label,
    qty: qty && qty > 0 ? qty : null,
    unit,
    price: price ? price.amount : null,
  }
}

/** A bare number answer to "Price for sugar per kilo?" */
export function parseBillPrice(text) {
  const norm = normaliseTranscript(text)
  if (!norm) return null
  const tokens = norm.split(' ')
  const digits = tokens.filter(isDigit).map(Number)
  if (digits.length === 1 && digits[0] > 0) return digits[0]
  const runs = findNumberRuns(tokens)
  if (runs.length) return runs[runs.length - 1].amount > 0 ? runs[runs.length - 1].amount : null
  return null
}

/** True when the sentence names a unit, so it can start a bill by itself. */
export function mentionsBillUnit(text) {
  const norm = normaliseTranscript(text)
  if (!norm) return false
  return norm.split(' ').some((token) => Boolean(UNIT_BY_WORD[token]))
}

export const __test__ = { UNIT_BY_WORD, FRACTIONS }

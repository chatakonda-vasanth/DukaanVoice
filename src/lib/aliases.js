/**
 * Per-customer alias learning.
 *
 * Speech recognition keeps mishearing the same name: a shopkeeper who says
 * "Rakesh" for Ramesh will see that mistake every day. Instead of making them
 * fight the recogniser, the app learns: when a sale is saved, the name tokens
 * in the original transcript that are close to (or sound like) the customer
 * who was finally confirmed become aliases for that customer.
 *
 * The learned aliases are per customer, stored in IndexedDB, and consulted
 * before the built-in spellings by the fuzzy matcher (see fuzzy.js). This file
 * is pure — the database lives in db.js — so the learning rule can be tested
 * on its own.
 */

import { editDistance, phoneticKey } from './fuzzy'
import { MERGED } from './lexicon'

/** Every word that is never a name: keywords, number words, item words. */
const STOP_WORDS = new Set([
  ...Object.values(MERGED.keywords).flat(),
  ...Object.keys(MERGED.numbers),
  ...Object.keys(MERGED.multipliers),
  ...Object.keys(MERGED.itemWords),
])

/** Lowercase, drop punctuation, keep letters in any script. */
function normalise(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[.!?;:"“”‘’()।,-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Tokens that could be a spoken name: at least two letters, no digits. */
function nameTokens(transcript) {
  return normalise(transcript)
    .split(' ')
    .filter((token) => token.length >= 2 && /\p{L}/u.test(token) && !/^\d+$/.test(token))
}

/** All spellings that already belong to a known customer. */
function knownNameWords(customers = []) {
  const known = new Set()
  for (const [name, aliases] of Object.entries(MERGED.customers)) {
    known.add(name.toLowerCase())
    for (const alias of aliases) known.add(String(alias).toLowerCase())
  }
  for (const customer of customers || []) {
    if (customer && customer.name) known.add(String(customer.name).toLowerCase())
  }
  return known
}

/**
 * Pick the one token worth remembering as an alias for `customer`.
 *
 * Only tokens that plausibly *are* this customer's name qualify: within two
 * edits of it, or sharing its phonetic key. Exact matches, known vocabulary
 * and other customers' names are ignored — learning "raju" for Ramesh when
 * Raju is a different customer would be worse than learning nothing.
 *
 * @param {{transcript: string, customer: {id?: string, name: string}, customers?: Array<any>}} input
 * @returns {string|null} the alias to store, or null when nothing is learnable
 */
export function learnAlias({ transcript, customer, customers = [] }) {
  if (!customer || !customer.name) return null
  const name = String(customer.name).toLowerCase()
  const known = knownNameWords(customers)
  let best = null

  for (const token of nameTokens(transcript)) {
    if (token === name) continue
    if (STOP_WORDS.has(token)) continue
    if (known.has(token)) continue

    const distance = editDistance(token, name)
    const phonetic = phoneticKey(token) !== '' && phoneticKey(token) === phoneticKey(name)
    if (distance > 2 && !phonetic) continue

    // A close spelling beats a merely similar sound.
    const score = distance <= 2 ? distance : 2.5
    if (!best || score < best.score) best = { token, score }
  }

  return best ? best.token : null
}

/**
 * Group `aliases` rows from IndexedDB by customer id, in the shape the parser
 * takes (`{ [customerId]: string[] }`). Duplicates are collapsed.
 *
 * @param {Array<{customerId: string, alias: string}>} rows
 */
export function groupAliasesByCustomer(rows = []) {
  const grouped = {}
  for (const row of rows || []) {
    if (!row || !row.customerId || !row.alias) continue
    const alias = String(row.alias).toLowerCase()
    const list = grouped[row.customerId] || (grouped[row.customerId] = [])
    if (!list.includes(alias)) list.push(alias)
  }
  return grouped
}

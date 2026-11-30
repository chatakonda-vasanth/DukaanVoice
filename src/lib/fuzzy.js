/**
 * Fuzzy customer matching.
 *
 * Speech recognition spells Indian names inconsistently: "Rakesh" for Ramesh,
 * "Laxmi" for Lakshmi, "Suresh" for Ramesh. We match on two signals:
 *
 *   1. edit distance  <= 2   (Levenshtein, on single Latin tokens)
 *   2. phonetic key   equal  (a small Soundex tuned for Indian names)
 *
 * When two customers are equally close we refuse to guess and hand both back,
 * so the UI can ask "Ramesh or Rajesh?" and let the shopkeeper tap one.
 */

/** Levenshtein distance between two short strings. */
export function editDistance(a, b) {
  const left = String(a || '')
  const right = String(b || '')
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length

  let previous = new Array(right.length + 1)
  let current = new Array(right.length + 1)
  for (let j = 0; j <= right.length; j += 1) previous[j] = j

  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost)
    }
    const swap = previous
    previous = current
    current = swap
  }
  return previous[right.length]
}

const PHONETIC_CODES = {
  b: '1',
  f: '1',
  p: '1',
  v: '1',
  w: '1',
  c: '2',
  g: '2',
  j: '2',
  k: '2',
  q: '2',
  s: '2',
  x: '2',
  z: '2',
  d: '3',
  t: '3',
  l: '4',
  m: '5',
  n: '5',
  r: '6',
}

/**
 * Soundex-like key: first letter + consonant classes, max 4 characters.
 * Lakshmi and Laxmi both give "L25", so a phonetic match survives spelling drift.
 */
export function phoneticKey(name) {
  const letters = String(name || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  if (!letters) return ''
  const first = letters[0].toUpperCase()
  let out = ''
  let lastCode = PHONETIC_CODES[letters[0]] || ''
  for (let i = 1; i < letters.length; i += 1) {
    const code = PHONETIC_CODES[letters[i]]
    if (!code) continue // vowels, h, y
    if (code !== lastCode) out += code
    lastCode = code
  }
  return `${first}${out}000`.slice(0, 4)
}

const isLatinWord = (term) => /^[a-z][a-z' ]*$/i.test(term) && !/\s/.test(term)

/**
 * Find every customer mentioned in a normalised transcript.
 *
 * Lookup order is deliberate:
 *
 *   1. learned aliases (this shop's own corrections) — an exact hit wins even
 *      over a plain name, because the shopkeeper has already taught us that
 *      this is how they say it;
 *   2. the built-in name and lexicon aliases;
 *   3. fuzzy scoring: edit distance, or a phonetic key, with a small bonus for
 *      learned spellings.
 *
 * A tie at the best score returns `candidates` instead of a customer.
 *
 * @param {string} norm normalised (lowercase) transcript
 * @param {Array<{id: string, name: string}>} customers
 * @param {Record<string, string[]>} aliases extra spellings per customer name
 * @param {Record<string, string[]>} [learned] learned aliases keyed by customer id
 */
export function findCustomerMentions(norm, customers = [], aliases = {}, learned = {}) {
  const list = (customers || []).filter((customer) => customer && customer.name)
  if (!list.length || !norm) return { customer: null, candidates: [], exact: false }

  const padded = ` ${norm} `
  const exactHits = []

  for (const customer of list) {
    const names = [
      { text: customer.name.toLowerCase(), learned: false },
      ...(aliases[customer.name] || []).map((text) => ({ text, learned: false })),
      ...(learned[customer.id] || []).map((text) => ({ text, learned: true })),
    ]
    let best = null
    for (const entry of names) {
      const term = String(entry.text || '').toLowerCase()
      if (!term) continue
      const hit = isLatinWord(term) ? padded.includes(` ${term} `) : norm.includes(term)
      if (!hit) continue
      // Learned spellings outrank built-ins; longer always beats shorter.
      const score = term.length + (entry.learned ? 100 : 0)
      if (!best || score > best.score) best = { score, length: term.length }
    }
    if (best) exactHits.push({ customer, score: best.score })
  }

  if (exactHits.length) {
    const highest = Math.max(...exactHits.map((hit) => hit.score))
    const winners = exactHits.filter((hit) => hit.score === highest).map((hit) => hit.customer)
    const unique = winners.filter(
      (customer, index) => winners.findIndex((c) => c.id === customer.id) === index,
    )
    if (unique.length === 1) return { customer: unique[0], candidates: [], exact: true }
    return { customer: null, candidates: unique, exact: true }
  }

  const tokens = norm.split(' ').filter((token) => /^[a-z]{4,}$/.test(token))
  if (!tokens.length) return { customer: null, candidates: [], exact: false }

  const scored = []
  for (const customer of list) {
    const latinNames = [
      { text: customer.name.toLowerCase(), learned: false },
      ...(aliases[customer.name] || []).map((text) => ({ text, learned: false })),
      ...(learned[customer.id] || []).map((text) => ({ text, learned: true })),
    ].filter((entry) => isLatinWord(entry.text) && entry.text.length >= 4)
    if (!latinNames.length) continue

    let best = Infinity
    for (const token of tokens) {
      for (const entry of latinNames) {
        const name = entry.text.toLowerCase()
        const distance = editDistance(token, name)
        // A phonetic key only rescues a longer name ("Laxmi" -> "Lakshmi");
        // short words like "rice" must not collide with "Rajesh".
        const phonetic =
          distance > 2 && token.length >= 5 && phoneticKey(token) === phoneticKey(name)
        // A close spelling is stronger evidence than a phonetic hit, so
        // "Rakesh" (1 from both Ramesh and Rajesh) stays ambiguous instead of
        // being pushed towards whichever name happens to share a sound code.
        const score = distance <= 2 ? distance : phonetic ? 2.5 : Infinity
        // Learned spellings break ties and win close calls.
        const adjusted = entry.learned ? score - 0.25 : score
        if (adjusted < best) best = adjusted
      }
    }
    if (best <= 2.5) scored.push({ customer, score: best })
  }

  if (!scored.length) return { customer: null, candidates: [], exact: false }

  const bestScore = Math.min(...scored.map((entry) => entry.score))
  const winners = scored.filter((entry) => entry.score === bestScore).map((entry) => entry.customer)
  if (winners.length === 1) return { customer: winners[0], candidates: [], exact: false }
  return { customer: null, candidates: winners, exact: false }
}

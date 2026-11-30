/**
 * Lexicon loader.
 *
 * All speech vocabulary lives in `src/lexicon/<lang>.json`, not in the parser:
 * keyword groups, number words, scale words, item synonyms, dialect variants
 * and customer-name spellings. This module merges those files into the single
 * vocabulary the parser and the fuzzy matcher use, so a shopkeeper can mix
 * Telugu, Hindi and English in one sentence (which is how people actually
 * speak) without the parser caring which language a word came from.
 *
 * Two things are worth knowing about the merge:
 *
 *  1. Keywords are concatenated and de-duplicated, so a word can appear in
 *     more than one file without having to be kept in sync.
 *  2. A `dialects` entry is an *expansion*, not a rewrite of the transcript:
 *     { "of": "balance", "variants": ["baki"] } adds "baki" to every keyword
 *     group that already contains "balance". That way a regional spelling
 *     behaves exactly like the word it stands for, and nothing mutates user
 *     speech before it is parsed.
 */

import en from '../lexicon/en.json'
import te from '../lexicon/te.json'
import hi from '../lexicon/hi.json'

/** Keyword groups the parser reads. Keep in sync with the JSON files. */
export const KEYWORD_GROUPS = [
  'credit',
  'cash',
  'upi',
  'currency',
  'payment',
  'filler',
  'today',
  'total',
  'report',
  'balance',
  'howMuch',
  'topDues',
  'reminder',
  'delete',
  'bulkDelete',
  'yes',
  'no',
  'amountField',
  'typeField',
  'customerField',
  'itemField',
]

export const LEXICON_FILES = { en, te, hi }
export const LEXICON_LANGS = Object.keys(LEXICON_FILES)

const unique = (values) => [...new Set(values)]

function emptyKeywords() {
  return Object.fromEntries(KEYWORD_GROUPS.map((group) => [group, []]))
}

/**
 * Merge any number of lexicon files into one vocabulary.
 *
 * Exported (not just used once) so the merge itself can be tested without
 * touching the real files, e.g. with a two-word fixture.
 *
 * @param {Record<string, any>} files language code -> parsed JSON
 */
export function buildLexicon(files) {
  const keywords = emptyKeywords()
  const numbers = {}
  const multipliers = {}
  const items = {}
  const customers = {}
  const dialectEntries = []

  for (const [lang, file] of Object.entries(files || {})) {
    if (!file || typeof file !== 'object') throw new Error(`Bad lexicon file: ${lang}`)

    for (const group of KEYWORD_GROUPS) {
      const words = (file.keywords && file.keywords[group]) || []
      keywords[group] = unique([...keywords[group], ...words])
    }
    for (const [word, value] of Object.entries(file.numbers || {})) {
      if (numbers[word] === undefined) numbers[word] = value
    }
    for (const [word, value] of Object.entries(file.multipliers || {})) {
      if (multipliers[word] === undefined) multipliers[word] = value
    }
    for (const [canonical, synonyms] of Object.entries(file.items || {})) {
      items[canonical] = unique([...(items[canonical] || []), ...synonyms])
    }
    for (const [name, aliases] of Object.entries(file.customers || {})) {
      customers[name] = unique([...(customers[name] || []), ...aliases])
    }
    for (const entry of file.dialects || []) {
      if (entry && entry.of) dialectEntries.push(entry)
    }
  }

  // Dialect expansion: a variant joins every group that already holds the word
  // it is a dialect of. Unknown targets are ignored on purpose, so a typo in a
  // translation file cannot break parsing.
  for (const entry of dialectEntries) {
    const canonical = String(entry.of).toLowerCase()
    const variants = (entry.variants || []).map((variant) => String(variant).toLowerCase())
    if (!canonical || !variants.length) continue
    for (const group of KEYWORD_GROUPS) {
      if (!keywords[group].some((word) => String(word).toLowerCase() === canonical)) continue
      keywords[group] = unique([...keywords[group], ...variants])
    }
  }

  for (const group of KEYWORD_GROUPS) keywords[group] = unique(keywords[group])

  // "biyyam" / "chawal" / "चावल" all resolve to the canonical item "rice".
  const itemWords = {}
  for (const [canonical, synonyms] of Object.entries(items)) {
    for (const synonym of [canonical, ...synonyms])
      itemWords[String(synonym).toLowerCase()] = canonical
  }

  return { keywords, numbers, multipliers, items, itemWords, customers }
}

/** Every language at once: what the parser uses for mixed-language speech. */
export const MERGED = buildLexicon(LEXICON_FILES)

/**
 * One language on its own, e.g. for a future per-language parser or tests.
 * @param {'en'|'te'|'hi'} lang
 */
export function loadLexicon(lang) {
  const file = LEXICON_FILES[lang]
  if (!file) throw new Error(`No lexicon for language: ${lang}`)
  return buildLexicon({ [lang]: file })
}

/** Canonical English item name for a spoken word, or the word unchanged. */
export function canonicalItemWord(word) {
  return MERGED.itemWords[String(word).toLowerCase()] || word
}

/** All known spellings of an item, canonical name first. */
export function itemSynonyms(name) {
  const canonical = canonicalItemWord(name)
  return [canonical, ...(MERGED.items[canonical] || [])]
}

/** Every word the parser understands, useful for diagnostics and tests. */
export function allKnownWords() {
  return new Set([
    ...KEYWORD_GROUPS.flatMap((group) => MERGED.keywords[group]),
    ...Object.keys(MERGED.numbers),
    ...Object.keys(MERGED.multipliers),
    ...Object.keys(MERGED.itemWords),
  ])
}

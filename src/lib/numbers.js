/**
 * Number words for Dukaan Voice.
 *
 * Shopkeepers say amounts in words as often as in digits, and they mix the
 * three languages freely: "moodu vandalu" (Telugu), "teen sau" (Hindi),
 * "three hundred" (English). The word lists themselves live in
 * `src/lexicon/<lang>.json` so the vocabulary has one home; this module only
 * reads them and knows the grammar:
 *
 *   small numbers ADD        ("teen sau chalis" -> 3, then x100, then +40)
 *   scale words MULTIPLY     ("sau" = 100, "hazaar" = 1000, "vandalu" = 100)
 *   a scale of 1000+ FLUSHES ("do hazaar paanch sau" -> 2000 + 500)
 */

import { MERGED } from './lexicon'

/** Number words, 0-99, in every spelling we expect to hear. */
export const NUMBER_WORDS = MERGED.numbers

/** Scale words. 100-scale keeps accumulating; 1000+ flushes into the total. */
export const MULTIPLIER_WORDS = MERGED.multipliers

/**
 * Read a number starting at `start`.
 * @returns {{amount: number, startIndex: number, endIndex: number}|null}
 */
export function wordsToNumber(tokens, start = 0) {
  let total = 0
  let current = 0
  let end = start - 1
  let used = false

  for (let i = start; i < tokens.length; i += 1) {
    const token = tokens[i]
    const multiplier = MULTIPLIER_WORDS[token]
    if (multiplier) {
      const base = current || 1
      if (multiplier >= 1000) {
        total += base * multiplier
        current = 0
      } else {
        current = base * multiplier
      }
      used = true
      end = i
      continue
    }
    const value = NUMBER_WORDS[token]
    if (value !== undefined) {
      current += value
      used = true
      end = i
      continue
    }
    break
  }

  if (!used) return null
  return { amount: total + current, startIndex: start, endIndex: end }
}

/**
 * Every number run in a token list, left to right. Runs never overlap.
 * @param {string[]} tokens
 */
export function findNumberRuns(tokens) {
  const runs = []
  for (let i = 0; i < tokens.length; i += 1) {
    const run = wordsToNumber(tokens, i)
    if (!run) continue
    runs.push(run)
    i = run.endIndex
  }
  return runs
}

/** True when the token is a digit or a number word. */
export function isNumberWord(token) {
  return (
    /^\d+$/.test(token) ||
    NUMBER_WORDS[token] !== undefined ||
    MULTIPLIER_WORDS[token] !== undefined
  )
}

/** Spoken form of an amount, used by read-backs when a word helps clarity. */
export function numberToWords(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n) || n < 0 || n > 99999) return String(amount)
  const small = [
    'zero',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
  ]
  const tens = [
    '',
    '',
    'twenty',
    'thirty',
    'forty',
    'fifty',
    'sixty',
    'seventy',
    'eighty',
    'ninety',
  ]
  const under100 = (x) =>
    x < 20 ? small[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ` ${small[x % 10]}` : ''}`
  if (n < 100) return under100(n)
  if (n < 1000) {
    const rest = n % 100
    return `${small[Math.floor(n / 100)]} hundred${rest ? ` ${under100(rest)}` : ''}`
  }
  const rest = n % 1000
  return `${small[Math.floor(n / 1000)]} thousand${rest ? ` ${numberToWords(rest)}` : ''}`
}

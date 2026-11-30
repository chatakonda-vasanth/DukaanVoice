import { describe, expect, it } from 'vitest'
import { findNumberRuns, isNumberWord, numberToWords, wordsToNumber } from './numbers'

const read = (text) => {
  const tokens = text.split(' ')
  return findNumberRuns(tokens).map((run) => run.amount)
}

describe('number words', () => {
  it('reads English hundreds', () => {
    expect(wordsToNumber('three hundred forty'.split(' ')).amount).toBe(340)
    expect(wordsToNumber('three hundred'.split(' ')).amount).toBe(300)
    expect(wordsToNumber('one thousand two hundred fifty'.split(' ')).amount).toBe(1250)
  })

  it('reads Hindi hundreds spoken in roman and Devanagari', () => {
    expect(wordsToNumber('teen sau chalis'.split(' ')).amount).toBe(340)
    expect(wordsToNumber('do hazaar paanch sau'.split(' ')).amount).toBe(2500)
    expect(wordsToNumber('तीन सौ चालीस'.split(' ')).amount).toBe(340)
  })

  it('reads Telugu hundreds spoken in roman and script', () => {
    expect(wordsToNumber('moodu vandalu'.split(' ')).amount).toBe(300)
    expect(wordsToNumber('moodu vandalu nalabhai'.split(' ')).amount).toBe(340)
    expect(wordsToNumber('రెండు వందల ఐదు'.split(' ')).amount).toBe(205)
  })

  it('stops at the first word that is not a number', () => {
    const run = wordsToNumber('teen sau chalis rupees udhar'.split(' '))
    expect(run.amount).toBe(340)
    expect(run.startIndex).toBe(0)
    expect(run.endIndex).toBe(2)
  })

  it('finds several number runs and never overlaps them', () => {
    expect(read('do kilo rice teen sau')).toEqual([2, 300])
  })

  it('recognises number words for the amount cut-off', () => {
    expect(isNumberWord('moodu')).toBe(true)
    expect(isNumberWord('vandalu')).toBe(true)
    expect(isNumberWord('ramesh')).toBe(false)
  })

  it('can speak a number back in words', () => {
    expect(numberToWords(340)).toBe('three hundred forty')
    expect(numberToWords(1200)).toBe('one thousand two hundred')
  })
})

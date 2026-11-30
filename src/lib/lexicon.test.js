import { describe, expect, it } from 'vitest'
import {
  KEYWORD_GROUPS,
  LEXICON_LANGS,
  MERGED,
  buildLexicon,
  canonicalItemWord,
  itemSynonyms,
  loadLexicon,
} from './lexicon'
import { NUMBER_WORDS } from './numbers'
import { parseTranscript } from './parser'

describe('lexicon files', () => {
  it('ships all three languages', () => {
    expect(LEXICON_LANGS.sort()).toEqual(['en', 'hi', 'te'])
  })

  it.each(LEXICON_LANGS)('%s has every keyword group, with words in it', (lang) => {
    const lexicon = loadLexicon(lang)
    for (const group of KEYWORD_GROUPS) {
      expect(Array.isArray(lexicon.keywords[group]), `${lang}.${group}`).toBe(true)
    }
    // The groups the parser actually routes on can never be empty.
    for (const required of ['credit', 'cash', 'currency', 'payment', 'yes', 'no', 'delete']) {
      expect(lexicon.keywords[required].length, `${lang}.${required}`).toBeGreaterThan(0)
    }
  })

  it.each(LEXICON_LANGS)('%s carries number words and scale words', (lang) => {
    const lexicon = loadLexicon(lang)
    expect(Object.keys(lexicon.numbers).length).toBeGreaterThan(5)
    expect(Object.keys(lexicon.multipliers).length).toBeGreaterThan(0)
  })

  it('knows an unknown language is an error, not an empty lexicon', () => {
    expect(() => loadLexicon('fr')).toThrow(/No lexicon/)
  })
})

describe('merged lexicon', () => {
  it('pools number words from every language', () => {
    expect(NUMBER_WORDS.three).toBe(3)
    expect(NUMBER_WORDS.teen).toBe(3) // Hindi
    expect(NUMBER_WORDS.moodu).toBe(3) // Telugu
    expect(NUMBER_WORDS['మూడు']).toBe(3) // Telugu script
    expect(NUMBER_WORDS['तीन']).toBe(3) // Devanagari
    expect(NUMBER_WORDS['तीन']).toBe(MERGED.numbers['तीन'])
  })

  it('resolves item synonyms to one canonical item', () => {
    expect(canonicalItemWord('chawal')).toBe('rice')
    expect(canonicalItemWord('biyyam')).toBe('rice')
    expect(canonicalItemWord('बिय्यम')).toBe('बिय्यम') // unknown stays as spoken
    expect(itemSynonyms('rice')).toEqual(expect.arrayContaining(['rice', 'chawal', 'బియ్యం']))
  })

  it('expands dialect variants into the group they belong to', () => {
    // "rokda" is only listed as a dialect of cash in hi.json.
    expect(MERGED.keywords.cash).toContain('rokda')
    // "dabbu" is a Telugu dialect variant of cash.
    expect(MERGED.keywords.cash).toContain('dabbu')
    expect(MERGED.keywords.balance).toContain('baki')
  })

  it('buildLexicon expands dialects without touching the source lists', () => {
    const fixture = {
      xx: {
        lang: 'xx',
        keywords: { cash: ['cash'] },
        numbers: { one: 1 },
        multipliers: {},
        items: { rice: ['chawal'] },
        dialects: [{ of: 'cash', variants: ['rokda'] }],
      },
    }
    const built = buildLexicon(fixture)
    expect(built.keywords.cash).toEqual(['cash', 'rokda'])
    expect(fixture.xx.keywords.cash).toEqual(['cash'])
  })
})

describe('parser reads the lexicon', () => {
  const customers = [{ id: 'c1', name: 'Ramesh', balance: 900 }]

  it('parses an English sale', () => {
    const parsed = parseTranscript('Ramesh three hundred forty rupees udhar', customers)
    expect(parsed.intent).toBe('sale')
    expect(parsed.amount).toBe(340)
    expect(parsed.type).toBe('credit')
  })

  it('parses a Telugu sale from number words', () => {
    const parsed = parseTranscript('రమేష్ మూడు వందల నలభై రూపాయలు అప్పు', customers)
    expect(parsed.customerId).toBe('c1')
    expect(parsed.amount).toBe(340)
    expect(parsed.type).toBe('credit')
  })

  it('parses a Hindi dialect word for cash', () => {
    const parsed = parseTranscript('Ramesh 200 rokda', customers)
    expect(parsed.intent).toBe('sale')
    expect(parsed.amount).toBe(200)
    expect(parsed.type).toBe('cash')
  })

  it('normalises item synonyms to the canonical item', () => {
    const parsed = parseTranscript('Ramesh chawal 100 rupees udhar', customers)
    expect(parsed.items).toContain('rice')
  })
})

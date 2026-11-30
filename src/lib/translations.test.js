import { describe, expect, it } from 'vitest'
import { t, translations } from './translations'

const LANGS = Object.keys(translations)
const KEYS = Object.keys(translations.en)
const placeholders = (value) => [...String(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('translations', () => {
  it('defines the same keys in every language', () => {
    for (const lang of LANGS) {
      expect(Object.keys(translations[lang]).sort(), `${lang} keys`).toEqual([...KEYS].sort())
    }
  })

  it('keeps the same {placeholders} in every language', () => {
    for (const key of KEYS) {
      const expected = placeholders(translations.en[key])
      for (const lang of LANGS) {
        expect(placeholders(translations[lang][key]), `${lang}.${key}`).toEqual(expected)
      }
    }
  })

  it('translates the interface labels that used to be hard-coded English', () => {
    for (const key of ['close', 'pinClear', 'pinBackspace', 'pinDigits']) {
      expect(translations.te[key], `te.${key}`).toBeTruthy()
      expect(translations.hi[key], `hi.${key}`).toBeTruthy()
      expect(translations.te[key]).not.toBe(translations.en[key])
      expect(translations.hi[key]).not.toBe(translations.en[key])
    }
  })

  it('fills placeholders and never leaves a key as visible text', () => {
    expect(t('en', 'pinDigits', { count: 2 })).toBe('2 of 4 digits entered')
    expect(t('te', 'pinDigits', { count: 2 })).toContain('2')
    expect(t('hi', 'pinDigits', { count: 3 })).toContain('3')
    expect(t('en', 'missingKey')).toBe('missingKey')
  })
})

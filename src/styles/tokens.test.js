import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fieldClass } from '../components/ui/Field'

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')
const token = (name) => css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`))[1]

const luminance = (hex) => {
  const [r, g, b] = hex
    .match(/\w\w/g)
    .map((part) => parseInt(part, 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('form-control contrast', () => {
  it('keeps the decorative line subtle', () => {
    expect(contrast(token('line'), token('cream'))).toBeLessThan(3)
  })

  it('meets WCAG 1.4.11 for the control boundary on both backgrounds', () => {
    expect(contrast(token('line-strong'), token('cream'))).toBeGreaterThanOrEqual(3)
    expect(contrast(token('line-strong'), token('surface'))).toBeGreaterThanOrEqual(3)
  })

  it('uses that boundary in the shared field style', () => {
    expect(fieldClass).toContain('border-line-strong')
  })
})

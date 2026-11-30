import { describe, expect, it } from 'vitest'
import { createInitialState, step } from './conversation'
import { buildCsv } from './csv'
import { buildReminderMessage, buildWhatsAppUrl, normalisePhone } from './reminder'
import { confidenceOf, isLowConfidence, LOW_CONFIDENCE } from './speech'
import { isTooNoisy, rmsFromSamples, NOISE_THRESHOLD } from './volume'

const CUSTOMERS = [
  { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 900 },
  { id: 'c2', name: 'Rajesh', phone: '9000000002', balance: 250 },
]

describe('volume meter', () => {
  it('measures silence as zero and loud samples as high', () => {
    expect(rmsFromSamples([0, 0, 0, 0])).toBe(0)
    expect(rmsFromSamples([0.5, 0.5, 0.5, 0.5])).toBeCloseTo(0.5, 5)
    expect(rmsFromSamples([])).toBe(0)
  })

  it('does not call one loud frame noisy', () => {
    expect(isTooNoisy([0.01, 0.01, 0.01, 0.9])).toBe(false)
  })

  it('calls sustained loud frames noisy', () => {
    expect(isTooNoisy([0.2, 0.21, 0.25, 0.3, 0.2, 0.4])).toBe(true)
  })

  it('treats a quiet shop as not noisy', () => {
    expect(isTooNoisy(new Array(10).fill(NOISE_THRESHOLD - 0.02))).toBe(false)
  })
})

describe('speech confidence', () => {
  it('reads a real confidence from a recognition result', () => {
    expect(
      confidenceOf({ 0: { transcript: 'ramesh', confidence: 0.82 }, length: 1, isFinal: true }),
    ).toBe(0.82)
  })

  it('treats the browser placeholder 0 as unknown, not as low', () => {
    expect(
      confidenceOf({ 0: { transcript: 'ramesh', confidence: 0 }, length: 1, isFinal: true }),
    ).toBeNull()
    expect(isLowConfidence(null)).toBe(false)
  })

  it('flags anything under 0.6', () => {
    expect(isLowConfidence(0.59)).toBe(true)
    expect(isLowConfidence(LOW_CONFIDENCE)).toBe(false)
    expect(isLowConfidence(0.95)).toBe(false)
  })
})

describe('escalation after two unclear turns', () => {
  it('asks once, then opens the text box', () => {
    const first = step(createInitialState(), { type: 'unclear' })
    expect(first.effects).toEqual([])
    expect(first.messages[0].key).toBe('heardWrong')

    const second = step(first.state, { type: 'unclear' })
    expect(second.effects).toEqual([{ type: 'open_typing' }])
    expect(second.messages[0].key).toBe('typeEscalated')
    expect(second.state.name).toBe('idle')
  })

  it('a clear turn resets the failure count', () => {
    const first = step(createInitialState(), { type: 'unclear' })
    const clear = step(
      first.state,
      { type: 'utterance', text: 'today total' },
      { totals: { total: 10, cash: 0, upi: 0, credit: 10, count: 1 } },
    )
    expect(clear.state.failures).toBe(0)
    const again = step(clear.state, { type: 'unclear' })
    expect(again.effects).toEqual([])
  })
})

describe('WhatsApp reminder', () => {
  it('builds a polite message in the customer language', () => {
    const en = buildReminderMessage({
      lang: 'en',
      customerName: 'Ramesh',
      amount: 1240,
      shopName: 'Dukaan Voice',
    })
    expect(en).toContain('Ramesh')
    expect(en).toContain('₹1240')
    expect(en).toContain('gentle reminder')
    expect(en).not.toContain('{')

    const te = buildReminderMessage({ lang: 'te', customerName: 'రమేష్', amount: 900 })
    expect(te).toContain('రమేష్')
    expect(te).toContain('₹900')
    expect(te).toContain('ధన్యవాదాలు')

    const hi = buildReminderMessage({ lang: 'hi', customerName: 'रमेश', amount: 250 })
    expect(hi).toContain('रमेश')
    expect(hi).toContain('धन्यवाद')
  })

  it('falls back to English for an unknown language', () => {
    expect(buildReminderMessage({ lang: 'fr', customerName: 'Anil', amount: 5 })).toContain(
      'gentle reminder',
    )
  })
})

describe('WhatsApp link', () => {
  it('normalises Indian numbers', () => {
    expect(normalisePhone('9876543210')).toBe('919876543210')
    expect(normalisePhone('+91 98765 43210')).toBe('919876543210')
    expect(normalisePhone('098765 43210')).toBe('919876543210')
    expect(normalisePhone('')).toBe('')
  })

  it('encodes the message into a wa.me link', () => {
    const message = buildReminderMessage({ lang: 'en', customerName: 'Ramesh', amount: 900 })
    const url = buildWhatsAppUrl({ phone: '9000000001', message })
    expect(url.startsWith('https://wa.me/919000000001?text=')).toBe(true)
    expect(decodeURIComponent(url.split('text=')[1])).toBe(message)
  })

  it('returns null without a phone number', () => {
    expect(buildWhatsAppUrl({ phone: '', message: 'hi' })).toBeNull()
  })

  it('the reminder intent hands the phone number to the UI', () => {
    const result = step(
      createInitialState(),
      { type: 'utterance', text: 'ramesh reminder' },
      { customers: CUSTOMERS },
    )
    expect(result.effects).toHaveLength(1)
    expect(result.effects[0].type).toBe('remind')
    expect(result.effects[0].draft).toMatchObject({
      customerName: 'Ramesh',
      phone: '9000000001',
      amount: 900,
    })
  })
})

describe('CSV export safety', () => {
  const row = (overrides) => ({
    timestamp: Date.UTC(2026, 10, 27, 10, 30),
    customerName: 'Ramesh',
    phone: '9000000001',
    items: ['rice'],
    amount: 340,
    type: 'credit',
    rawTranscript: 'ramesh 340 udhar',
    ...overrides,
  })

  it('writes a plain row without quotes', () => {
    const csv = buildCsv([row()])
    expect(csv.split('\r\n')[1]).toBe(
      '2026-11-27,10:30,Ramesh,9000000001,rice,340,credit,ramesh 340 udhar',
    )
  })

  it('neutralises formula injection in every text cell', () => {
    const csv = buildCsv([
      row({
        customerName: '=HYPERLINK("http://evil","x")',
        items: ['@cmd', '+SUM(A1:A9)', 'plain'],
        rawTranscript: '\tTabbed',
      }),
    ])
    const cells = csv.split('\r\n')[1]
    expect(cells).toContain("'=HYPERLINK")
    expect(cells).toContain("'@cmd | +SUM(A1:A9) | plain")
    expect(cells).toContain("'\tTabbed")
    // No cell may start a formula after the CSV is parsed.
    expect(cells.startsWith('2026-11-27')).toBe(true)
  })

  it('still quotes cells that contain commas or quotes', () => {
    const csv = buildCsv([row({ customerName: 'Ramesh, "the big" shop' })])
    expect(csv).toContain('"Ramesh, ""the big"" shop"')
  })

  it('leaves numeric amounts untouched', () => {
    const csv = buildCsv([row({ amount: 340 })])
    expect(csv.split('\r\n')[1]).toContain(',340,')
  })
})

import { describe, expect, it } from 'vitest'
import {
  extractAmount,
  normaliseTranscript,
  parseCorrection,
  parseTranscript,
  parseYesNo,
} from './parser'

/** Mirrors the seeded customers so id mapping is exercised too. */
const customers = [
  { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 900 },
  { id: 'c2', name: 'Rajesh', phone: '9000000002', balance: 250 },
  { id: 'c3', name: 'Lakshmi', phone: '9000000003', balance: 0 },
  { id: 'c4', name: 'Suresh', phone: '9000000004', balance: 1500 },
  { id: 'c5', name: 'Fatima', phone: '9000000005', balance: 400 },
]

describe('parseTranscript — sales', () => {
  it('parses an English credit sale', () => {
    const result = parseTranscript('Ramesh 340 rupees udhar', customers)
    expect(result.intent).toBe('sale')
    expect(result.customerId).toBe('c1')
    expect(result.customerName).toBe('Ramesh')
    expect(result.amount).toBe(340)
    expect(result.type).toBe('credit')
    expect(result.typeExplicit).toBe(true)
  })

  it('parses a Hindi credit sale spoken in words', () => {
    const result = parseTranscript('रमेश को तीन सौ चालीस रुपये उधार', customers)
    expect(result.intent).toBe('sale')
    expect(result.customerName).toBe('Ramesh')
    expect(result.amount).toBe(340)
    expect(result.type).toBe('credit')
  })

  it('parses a Telugu credit sale', () => {
    const result = parseTranscript('రమేష్ 340 రూపాయలు అప్పు', customers)
    expect(result.intent).toBe('sale')
    expect(result.customerId).toBe('c1')
    expect(result.amount).toBe(340)
    expect(result.type).toBe('credit')
  })

  it('parses a cash sale', () => {
    const result = parseTranscript('Rajesh 250 rupees cash', customers)
    expect(result.intent).toBe('sale')
    expect(result.customerName).toBe('Rajesh')
    expect(result.amount).toBe(250)
    expect(result.type).toBe('cash')
  })

  it('parses a UPI sale written with a rupee symbol', () => {
    const result = parseTranscript('Lakshmi ₹400 UPI', customers)
    expect(result.intent).toBe('sale')
    expect(result.customerId).toBe('c3')
    expect(result.amount).toBe(400)
    expect(result.type).toBe('upi')
  })

  it('prefers the amount next to the currency word and keeps items', () => {
    const result = parseTranscript('Suresh 1500 rupees udhar for 2 kg rice', customers)
    expect(result.amount).toBe(1500)
    expect(result.customerName).toBe('Suresh')
    expect(result.items.join(' ')).toContain('rice')
  })

  it('reads Devanagari digits', () => {
    const result = parseTranscript('रमेश ३४० रुपये उधार', customers)
    expect(result.amount).toBe(340)
  })

  it('defaults an unspoken type to credit', () => {
    const result = parseTranscript('Ramesh 340', customers)
    expect(result.intent).toBe('sale')
    expect(result.type).toBe('credit')
    expect(result.typeExplicit).toBe(false)
  })

  it('keeps a sale that is only missing the amount', () => {
    const result = parseTranscript('Ramesh udhar', customers)
    expect(result.intent).toBe('sale')
    expect(result.amount).toBeNull()
    expect(result.type).toBe('credit')
  })
})

describe('parseTranscript — number words', () => {
  it('reads a Telugu amount in words', () => {
    const result = parseTranscript('Ramesh moodu vandalu nalabhai rupees udhar', customers)
    expect(result.intent).toBe('sale')
    expect(result.amount).toBe(340)
  })

  it('reads a Hindi amount in words', () => {
    expect(parseTranscript('Ramesh teen sau chalis rupees udhar', customers).amount).toBe(340)
  })

  it('reads an English amount in words', () => {
    expect(parseTranscript('Fatima three hundred forty rupees credit', customers).amount).toBe(340)
  })
})

describe('parseTranscript — intents', () => {
  it('detects a balance question without treating it as a sale', () => {
    const result = parseTranscript('Ramesh balance', customers)
    expect(result.intent).toBe('check_balance')
    expect(result.customerId).toBe('c1')
    expect(result.amount).toBeNull()
  })

  it("detects today's report in all three languages", () => {
    expect(parseTranscript('నేటి మొత్తం', customers).intent).toBe('today_total')
    expect(parseTranscript('आज का कुल', customers).intent).toBe('today_total')
    expect(parseTranscript('today total', customers).intent).toBe('today_total')
    expect(parseTranscript('aaj ka hisaab', customers).intent).toBe('today_total')
  })

  it('detects top dues in all three languages', () => {
    expect(parseTranscript('top dues', customers).intent).toBe('top_dues')
    expect(parseTranscript('sabse zyada baki', customers).intent).toBe('top_dues')
    expect(parseTranscript('ఎక్కువ బాకీ', customers).intent).toBe('top_dues')
  })

  it('detects a repayment spoken as "ne ... diye"', () => {
    const result = parseTranscript('Ramesh ne 200 diye', customers)
    expect(result.intent).toBe('payment')
    expect(result.customerId).toBe('c1')
    expect(result.amount).toBe(200)
    expect(result.type).toBe('cash')
  })

  it('detects a Telugu repayment', () => {
    const result = parseTranscript('రమేష్ 200 ఇచ్చాడు', customers)
    expect(result.intent).toBe('payment')
    expect(result.amount).toBe(200)
  })

  it('detects a reminder request', () => {
    const result = parseTranscript('Ramesh ko reminder bhejo', customers)
    expect(result.intent).toBe('reminder')
    expect(result.customerId).toBe('c1')
  })

  it('detects delete last', () => {
    expect(parseTranscript('delete last entry', customers).intent).toBe('delete_last')
    expect(parseTranscript('पिछली एंट्री हटाओ', customers).intent).toBe('delete_last')
  })

  it('returns unknown for chatter that has no customer and no amount', () => {
    const result = parseTranscript('hello how are you', customers)
    expect(result.intent).toBe('unknown')
    expect(result.amount).toBeNull()
  })
})

describe('parseTranscript — customer matching', () => {
  it('accepts a phonetic spelling of a known customer', () => {
    const result = parseTranscript('Laxmi 100 udhar', customers)
    expect(result.intent).toBe('sale')
    expect(result.customerId).toBe('c3')
  })

  it('returns both customers when two are equally close', () => {
    const result = parseTranscript('Rakesh 300 udhar', customers)
    expect(result.customerId).toBeNull()
    expect(result.customerCandidates.map((entry) => entry.name)).toEqual(['Ramesh', 'Rajesh'])
    expect(result.amount).toBe(300)
  })

  it('offers an unknown name as a new customer', () => {
    const result = parseTranscript('Anil 200 udhar', customers)
    expect(result.customerId).toBeNull()
    expect(result.newCustomerName).toBe('Anil')
    expect(result.amount).toBe(200)
  })

  it('does not invent a customer from an item word after the amount', () => {
    const result = parseTranscript('340 udhar rice', customers)
    expect(result.customerId).toBeNull()
    expect(result.newCustomerName).toBeNull()
  })
})

describe('parseCorrection', () => {
  it('changes only the amount', () => {
    expect(parseCorrection('amount 360', customers)).toEqual({ field: 'amount', amount: 360 })
  })

  it('changes only the type', () => {
    expect(parseCorrection('type cash', customers)).toEqual({ field: 'type', type: 'cash' })
  })

  it('changes only the customer', () => {
    const result = parseCorrection('customer Rajesh', customers)
    expect(result.field).toBe('customer')
    expect(result.customerId).toBe('c2')
  })

  it('accepts a bare value as an amount', () => {
    expect(parseCorrection('360', customers)).toEqual({ field: 'amount', amount: 360 })
  })

  it('leaves a full sentence to the normal parser', () => {
    expect(parseCorrection('Ramesh 340 udhar', customers)).toBeNull()
  })
})

describe('parser helpers', () => {
  it('normalises rupee symbols and thousand separators', () => {
    expect(normaliseTranscript('₹1,240 udhar')).toBe('rupees 1240 udhar')
  })

  it('extracts the largest number when no currency word is nearby', () => {
    expect(extractAmount('ramesh 340 for 2 kg rice').amount).toBe(340)
  })

  it('reads yes and no in all three languages', () => {
    expect(parseYesNo('haan')).toBe(true)
    expect(parseYesNo('అవును')).toBe(true)
    expect(parseYesNo('हाँ')).toBe(true)
    expect(parseYesNo('nahi')).toBe(false)
    expect(parseYesNo('కాదు')).toBe(false)
    expect(parseYesNo('maybe later')).toBeNull()
  })
})

describe('parseTranscript — open a customer account', () => {
  it('opens the customer named before "account"', () => {
    const result = parseTranscript('Ramesh ka account dikhao', customers)
    expect(result.intent).toBe('open_account')
    expect(result.customerId).toBe('c1')
    expect(result.customerName).toBe('Ramesh')
  })

  it('understands Hindi and mixed speech', () => {
    expect(parseTranscript('रमेश का खाता दिखाओ', customers).intent).toBe('open_account')
    expect(parseTranscript('Suresh khata open karo', customers).customerId).toBe('c4')
  })

  it('leaves a balance question as check_balance', () => {
    expect(parseTranscript('Ramesh account balance', customers).intent).toBe('check_balance')
  })

  it('asks which customer when no name was spoken', () => {
    const result = parseTranscript('account dikhao', customers)
    expect(result.intent).toBe('open_account')
    expect(result.customerId).toBeNull()
  })
})

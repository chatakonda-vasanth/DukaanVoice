import { describe, expect, it } from 'vitest'
import { groupAliasesByCustomer, learnAlias } from './aliases'
import { findCustomerMentions } from './fuzzy'
import { CUSTOMER_ALIASES, parseTranscript } from './parser'

const customers = [
  { id: 'c1', name: 'Ramesh', balance: 900 },
  { id: 'c2', name: 'Rajesh', balance: 250 },
  { id: 'c3', name: 'Lakshmi', balance: 0 },
]

describe('learnAlias', () => {
  it('learns the misheard spelling the shopkeeper actually confirmed', () => {
    expect(
      learnAlias({
        transcript: 'Rakesh 300 rupees udhar',
        customer: { id: 'c1', name: 'Ramesh' },
        customers,
      }),
    ).toBe('rakesh')
  })

  it('learns a new spelling of a longer name', () => {
    expect(
      learnAlias({
        transcript: 'Lakshmy 120 udhar',
        customer: { id: 'c3', name: 'Lakshmi' },
        customers,
      }),
    ).toBe('lakshmy')
  })

  it('never learns the correct name back as an alias', () => {
    expect(
      learnAlias({
        transcript: 'Ramesh 300 rupees udhar',
        customer: { id: 'c1', name: 'Ramesh' },
        customers,
      }),
    ).toBeNull()
  })

  it('never learns vocabulary, numbers or another customer name', () => {
    expect(
      learnAlias({
        transcript: 'Ramesh 300 rupees udhar',
        customer: { id: 'c1', name: 'Ramesh' },
        customers,
      }),
    ).toBeNull()
    expect(
      learnAlias({
        transcript: 'Rajesh 300 rupees udhar',
        customer: { id: 'c1', name: 'Ramesh' },
        customers,
      }),
    ).toBeNull()
    expect(
      learnAlias({
        transcript: 'Ramesh three hundred',
        customer: { id: 'c1', name: 'Ramesh' },
        customers,
      }),
    ).toBeNull()
  })

  it('returns null for an unrelated sentence', () => {
    expect(
      learnAlias({
        transcript: 'today total',
        customer: { id: 'c1', name: 'Ramesh' },
        customers,
      }),
    ).toBeNull()
  })
})

describe('groupAliasesByCustomer', () => {
  it('groups rows by customer and removes duplicates', () => {
    const grouped = groupAliasesByCustomer([
      { customerId: 'c1', alias: 'rakesh' },
      { customerId: 'c1', alias: 'rakesh' },
      { customerId: 'c1', alias: 'Rakesh' },
      { customerId: 'c2', alias: 'raj' },
      { customerId: null, alias: 'skip' },
    ])
    expect(grouped).toEqual({ c1: ['rakesh'], c2: ['raj'] })
  })
})

describe('learned aliases are used first by the matcher', () => {
  const learned = { c1: ['rakesh'] }

  it('without learning, "rakesh" is ambiguous between Ramesh and Rajesh', () => {
    const mention = findCustomerMentions('rakesh 300 udhar', customers, CUSTOMER_ALIASES)
    expect(mention.customer).toBeNull()
    expect(mention.candidates.map((entry) => entry.name).sort()).toEqual(['Rajesh', 'Ramesh'])
  })

  it('a learned alias resolves the same sentence to the corrected customer', () => {
    const mention = findCustomerMentions('rakesh 300 udhar', customers, CUSTOMER_ALIASES, learned)
    expect(mention.customer && mention.customer.id).toBe('c1')
    expect(mention.candidates).toEqual([])
  })

  it('the parser takes the learned map straight through', () => {
    const parsed = parseTranscript('rakesh 300 udhar', customers, { aliases: learned })
    expect(parsed.customerId).toBe('c1')
    expect(parsed.amount).toBe(300)
  })
})

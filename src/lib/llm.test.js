import { describe, expect, it, vi } from 'vitest'
import { createInitialState, step } from './conversation'
import { parseWithLlm, validLlmResult } from './llm'

const customers = [
  { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 900 },
  { id: 'c2', name: 'Lakshmi', phone: '9000000003', balance: 0 },
]

const reply = (payload, ok = true) => ({
  ok,
  json: async () => payload,
})

describe('parseWithLlm', () => {
  it('sends only ids and names, never phones or balances', async () => {
    const fetchImpl = vi.fn(async () =>
      reply({
        intent: 'sale',
        customerId: 'c1',
        amount: 120,
        type: 'credit',
        items: [],
        confidence: 0.7,
      }),
    )

    await parseWithLlm('Ramesh 120 udhar', customers, {
      endpoint: 'https://worker.test/api/parse',
      fetchImpl,
    })

    const body = JSON.parse(fetchImpl.mock.calls[0][1].body)
    expect(body.customers).toEqual([
      { id: 'c1', name: 'Ramesh' },
      { id: 'c2', name: 'Lakshmi' },
    ])
    expect(JSON.stringify(body)).not.toContain('9000000001')
    expect(JSON.stringify(body)).not.toContain('balance')
    expect(fetchImpl.mock.calls[0][1].credentials).toBe('omit')
  })

  it('returns null without an endpoint and never fetches', async () => {
    const fetchImpl = vi.fn()
    expect(
      await parseWithLlm('Ramesh 100', customers, { endpoint: undefined, fetchImpl }),
    ).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns null on a network error, a bad status or bad JSON', async () => {
    const options = { endpoint: 'https://worker.test/api/parse' }

    expect(
      await parseWithLlm('x', customers, {
        ...options,
        fetchImpl: async () => {
          throw new Error('offline')
        },
      }),
    ).toBeNull()

    expect(
      await parseWithLlm('x', customers, { ...options, fetchImpl: async () => reply({}, false) }),
    ).toBeNull()

    expect(
      await parseWithLlm('x', customers, {
        ...options,
        fetchImpl: async () => ({
          ok: true,
          json: async () => {
            throw new Error('not json')
          },
        }),
      }),
    ).toBeNull()
  })

  it('drops an answer that does not match the promised shape', async () => {
    const options = { endpoint: 'https://worker.test/api/parse' }

    expect(
      await parseWithLlm('x', customers, {
        ...options,
        fetchImpl: async () =>
          reply({
            intent: 'sale',
            amount: -20,
            type: 'credit',
            items: [],
            confidence: 1,
            customerId: null,
          }),
      }),
    ).toBeNull()

    expect(
      await parseWithLlm('x', customers, {
        ...options,
        fetchImpl: async () =>
          reply({
            intent: 'unknown',
            amount: null,
            type: null,
            items: ['a', 'b', 'c', 'd'],
            confidence: 0.1,
            customerId: null,
          }),
      }),
    ).toBeNull()
  })
})

describe('validLlmResult', () => {
  it('accepts the documented shape', () => {
    expect(
      validLlmResult({
        intent: 'payment',
        customerId: 'c1',
        amount: 200,
        type: 'cash',
        items: [],
        confidence: 0.8,
      }),
    ).toEqual({
      intent: 'payment',
      customerId: 'c1',
      amount: 200,
      type: 'cash',
      items: [],
      confidence: 0.8,
    })
  })
})

describe('an AI reading can never save without the spoken confirm', () => {
  const reading = {
    intent: 'sale',
    customerId: 'c1',
    amount: 340,
    type: 'credit',
    items: ['rice'],
    confidence: 0.9,
  }

  it('lands on the confirmation card with no effects', () => {
    const result = step(
      createInitialState(),
      { type: 'utterance', text: 'ramesh teen sau chalis', parsed: reading },
      { customers },
    )
    expect(result.state.name).toBe('confirm_sale')
    expect(result.state.draft.customerId).toBe('c1')
    expect(result.state.draft.amount).toBe(340)
    expect(result.state.draft.source).toBe('llm')
    expect(result.effects).toEqual([])
  })

  it('saves only after a spoken yes', () => {
    const waiting = step(
      createInitialState(),
      { type: 'utterance', text: 'ramesh 340', parsed: reading },
      { customers },
    )
    const saved = step(waiting.state, { type: 'yes' }, { customers })
    expect(saved.effects.map((effect) => effect.type)).toEqual(['save_sale'])
  })

  it('asks instead of guessing when the reading names an unknown customer', () => {
    const result = step(
      createInitialState(),
      {
        type: 'utterance',
        text: 'someone 100 udhar',
        parsed: { ...reading, customerId: 'not-in-this-ledger' },
      },
      { customers },
    )
    expect(result.state.draft.customerId).toBeNull()
    expect(result.state.draft.newCustomerName).toBeNull()
    expect(result.state.name).toBe('ask_customer')
  })

  it('ignores an out-of-range amount instead of trusting it', () => {
    const result = step(
      createInitialState(),
      {
        type: 'utterance',
        text: 'ramesh udhar',
        parsed: { ...reading, amount: 9_999_999 },
      },
      { customers },
    )
    expect(result.state.draft.amount).toBeNull()
    expect(result.state.name).toBe('ask_amount')
  })

  it('doubles the confirmation for a big AI-read amount', () => {
    const result = step(
      createInitialState(),
      {
        type: 'utterance',
        text: 'ramesh 9000 udhar',
        parsed: { ...reading, amount: 9000 },
      },
      { customers },
    )
    expect(result.state.name).toBe('confirm_sale')
    expect(result.state.gate).toBe(true)
    const gated = step(result.state, { type: 'yes' }, { customers })
    expect(gated.state.name).toBe('double_confirm')
    expect(gated.effects).toEqual([])
  })
})

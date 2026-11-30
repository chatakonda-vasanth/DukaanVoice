import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { createInitialState, step } from './conversation'
import { db } from './db'
import { applyProposal, findCustomer, proposalToEvent, runReadTool } from './proposal'

const customers = [
  { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 900 },
  { id: 'c2', name: 'Rajesh', phone: '9000000002', balance: 250 },
  { id: 'c4', name: 'Suresh', phone: '9000000004', balance: 1500 },
]
const totals = { total: 1780, cash: 500, upi: 200, credit: 1080, count: 4 }
const ctx = { customers, totals }

const sale = (overrides = {}) => ({
  type: 'proposal',
  id: 'call-1',
  name: 'add_sale',
  args: { customer_name: 'Ramesh', amount: 340, type: 'credit', items: ['rice'], ...overrides },
})

beforeEach(async () => {
  await db.customers.clear()
  await db.transactions.clear()
})

describe('proposalToEvent', () => {
  it('resolves a spoken name to an existing customer', () => {
    const event = proposalToEvent(sale({ customer_name: 'ramesh' }), customers)
    expect(event.parsed.intent).toBe('sale')
    expect(event.parsed.customerId).toBe('c1')
    expect(event.parsed.customerName).toBe('Ramesh')
    expect(event.parsed.amount).toBe(340)
    expect(event.parsed.type).toBe('credit')
    expect(event.parsed.items).toEqual(['rice'])
  })

  it('never invents a customer from a name it does not know', () => {
    const event = proposalToEvent(sale({ customer_name: 'Anil' }), customers)
    expect(event.parsed.customerId).toBeNull()
    expect(event.parsed.newCustomerName).toBeNull()
  })

  it('maps a repayment and a delete to the existing intents', () => {
    expect(
      proposalToEvent(
        { name: 'record_payment', args: { customer_name: 'Ramesh', amount: 200 } },
        customers,
      ).parsed.intent,
    ).toBe('payment')
    expect(proposalToEvent({ name: 'delete_last', args: {} }, customers).parsed.intent).toBe(
      'delete_last',
    )
  })

  it('rejects an invalid proposal instead of passing it on', () => {
    expect(proposalToEvent(sale({ amount: 340.5 }), customers)).toBeNull()
    expect(proposalToEvent({ name: 'add_sale', args: {} }, customers)).toBeNull()
  })
})

describe('a proposal never writes on its own', () => {
  it('opens the normal read-back with no effects and an empty ledger', async () => {
    const result = applyProposal(createInitialState(), sale(), ctx)
    expect(result.state.name).toBe('confirm_sale')
    expect(result.effects).toEqual([])
    expect(result.messages.some((message) => message.key === 'confirmQuestion')).toBe(true)
    expect(await db.transactions.count()).toBe(0)
    expect(await db.customers.count()).toBe(0)
  })

  it('needs the spoken yes, and over ₹5,000 a second yes, before any effect exists', async () => {
    const proposed = applyProposal(createInitialState(), sale({ amount: 5001 }), ctx)
    expect(proposed.state.gate).toBe(true)

    const firstYes = step(proposed.state, { type: 'yes' }, ctx)
    expect(firstYes.state.name).toBe('double_confirm')
    expect(firstYes.effects).toEqual([])
    expect(await db.transactions.count()).toBe(0)

    const secondYes = step(firstYes.state, { type: 'yes' }, ctx)
    expect(secondYes.state.name).toBe('saving')
    expect(secondYes.effects.map((effect) => effect.type)).toEqual(['save_sale'])
    // The effect is applied by the UI after the confirmation; nothing here
    // touched IndexedDB.
    expect(await db.transactions.count()).toBe(0)
  })

  it('does not write when the shopkeeper says no', async () => {
    const proposed = applyProposal(createInitialState(), sale(), ctx)
    const no = step(proposed.state, { type: 'no' }, ctx)
    expect(no.effects).toEqual([])
    expect(await db.transactions.count()).toBe(0)
  })

  it('routes delete_last to its own confirmation', () => {
    const result = applyProposal(createInitialState(), { name: 'delete_last', args: {} }, ctx)
    expect(result.state.name).toBe('confirm_delete_last')
    expect(result.effects).toEqual([])
  })

  it('prepares a reminder card without saving anything', () => {
    const result = applyProposal(
      createInitialState(),
      { name: 'send_reminder', args: { customer_name: 'Ramesh' } },
      ctx,
    )
    expect(result.state.name).toBe('idle')
    expect(result.effects.map((effect) => effect.type)).toEqual(['remind'])
    expect(result.effects[0].draft.phone).toBe('9000000001')
  })
})

describe('read-only tools run on the phone', () => {
  const loaders = {
    loadCustomers: async () => customers,
    loadTotals: async () => totals,
    loadTopDues: async () => [...customers].sort((a, b) => b.balance - a.balance),
  }

  it('answers a balance lookup from the ledger', async () => {
    expect(await runReadTool('get_balance', { customer_name: 'ramesh' }, loaders)).toEqual({
      found: true,
      name: 'Ramesh',
      balance: 900,
    })
    expect(await runReadTool('get_balance', { customer_name: 'Anil' }, loaders)).toEqual({
      found: false,
      name: 'Anil',
    })
  })

  it("answers today's totals and the top dues", async () => {
    expect(await runReadTool('daily_summary', {}, loaders)).toEqual(totals)
    expect((await runReadTool('top_dues', {}, loaders)).customers[0]).toEqual({
      name: 'Suresh',
      balance: 1500,
    })
  })

  it('refuses to run a write tool as a read', async () => {
    expect(await runReadTool('add_sale', { customer_name: 'Ramesh', amount: 10 }, loaders)).toEqual(
      {
        error: 'invalid_tool',
      },
    )
  })
})

describe('findCustomer', () => {
  it('matches case-insensitively and only when unambiguous', () => {
    expect(findCustomer(customers, '  ramesh ')?.id).toBe('c1')
    expect(findCustomer(customers, 'Ram')).toBeNull()
    expect(
      findCustomer(
        [
          { id: 'a', name: 'Ram' },
          { id: 'b', name: 'ram' },
        ],
        'Ram',
      ),
    ).toBeNull()
  })
})

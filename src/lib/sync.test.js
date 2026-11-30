import { describe, expect, it } from 'vitest'
import {
  fromCustomerRow,
  fromTransactionRow,
  missingRows,
  syncConfigured,
  toCustomerRow,
  toTransactionRow,
} from './sync'

describe('sync gating', () => {
  it('is off when the env vars are absent', () => {
    expect(syncConfigured()).toBe(false)
  })
})

describe('row mapping', () => {
  it('maps a customer to a row with integer rupees', () => {
    expect(
      toCustomerRow({ id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 1240.9 }),
    ).toEqual({
      id: 'c1',
      name: 'Ramesh',
      phone: '9000000001',
      balance: 1240,
      updated_at: expect.any(String),
    })
  })

  it('never uploads a negative balance or a junk type', () => {
    expect(toCustomerRow({ id: 'c1', name: 'X', balance: -50 }).balance).toBe(0)
    expect(
      toTransactionRow({ id: 't1', customerId: 'c1', type: 'delete', amount: 30, timestamp: 5 })
        .type,
    ).toBe('credit')
  })

  it('round-trips a transaction', () => {
    const row = toTransactionRow({
      id: 't1',
      customerId: 'c1',
      items: ['rice', 'dal'],
      amount: 340,
      type: 'credit',
      timestamp: 1_700_000_000_000,
    })
    expect(row.customer_id).toBe('c1')
    expect(row.occurred_at).toBe(1_700_000_000_000)
    expect(fromTransactionRow(row)).toMatchObject({
      id: 't1',
      customerId: 'c1',
      items: ['rice', 'dal'],
      amount: 340,
      type: 'credit',
      timestamp: 1_700_000_000_000,
      synced: true,
    })
  })

  it('round-trips a customer', () => {
    expect(fromCustomerRow({ id: 'c1', name: 'Ramesh', phone: null, balance: 12.7 })).toEqual({
      id: 'c1',
      name: 'Ramesh',
      phone: '',
      balance: 12,
    })
  })
})

describe('merge', () => {
  it('keeps local rows untouched and returns only remote rows we have never seen', () => {
    const local = [{ id: 'a' }, { id: 'b' }]
    const remote = [
      { id: 'b', name: 'newer' },
      { id: 'c', name: 'remote only' },
    ]
    expect(missingRows(local, remote)).toEqual([{ id: 'c', name: 'remote only' }])
    expect(missingRows([], null)).toEqual([])
  })
})

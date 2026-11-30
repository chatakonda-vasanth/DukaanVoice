import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, getTotalsForDay, getTransactionsForDay } from './db'

const day = (d, h = 12) => new Date(2026, 10, d, h, 30).getTime()

const entry = (id, timestamp, type, amount, customerId = 'c1') => ({
  id,
  customerId,
  items: [],
  amount,
  type,
  timestamp,
  rawTranscript: '',
  synced: false,
})

/** Day queries must be local-midnight to next-midnight, never UTC. */
describe('day totals', () => {
  beforeEach(async () => {
    await db.transaction('rw', db.customers, db.transactions, async () => {
      await db.customers.clear()
      await db.transactions.clear()
      await db.customers.add({ id: 'c1', name: 'Ramesh', phone: '', balance: 0 })
      await db.transactions.bulkAdd([
        entry('t1', day(28, 23), 'cash', 100), // yesterday, late
        entry('t2', day(29, 0), 'credit', 340), // today, just after midnight
        entry('t3', day(29, 14), 'upi', 50),
        entry('t4', day(29, 18), 'payment', 30), // repayment: not a sale
      ])
    })
  })

  it('counts only the chosen calendar day', async () => {
    const totals = await getTotalsForDay(day(29, 0))
    expect(totals).toEqual({ cash: 0, upi: 50, credit: 340, total: 390, count: 2 })

    const rows = await getTransactionsForDay(day(29, 0))
    expect(rows.map((row) => row.id).sort()).toEqual(['t2', 't3', 't4'])
  })

  it('returns nothing for a day with no sales', async () => {
    const totals = await getTotalsForDay(day(27, 0))
    expect(totals).toEqual({ cash: 0, upi: 0, credit: 0, total: 0, count: 0 })
    expect(await getTransactionsForDay(day(27, 0))).toEqual([])
  })
})

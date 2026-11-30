import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, deleteLastTransaction, restoreTransaction, savePayment, saveSale } from './db'

/**
 * The ledger invariant: a customer's stored balance is always the sum of
 * their credit sales minus their repayments. Cash and UPI sales take money on
 * the spot and never move the due.
 */
const SHOP = 'shop-test'

async function makeCustomer(id = 'cust-1', name = 'Ramesh') {
  await db.customers.add({ id, shopId: SHOP, name, phone: '9000000001', balance: 0 })
  return id
}

async function balanceOf(id) {
  return (await db.customers.get(id)).balance
}

async function sumOfTransactions(id) {
  const rows = await db.transactions.where('customerId').equals(id).toArray()
  return rows.reduce((sum, row) => {
    if (row.type === 'credit') return sum + row.amount
    if (row.type === 'payment') return sum - row.amount
    return sum
  }, 0)
}

async function expectInVariance(id, expectedBalance) {
  expect(await balanceOf(id)).toBe(expectedBalance)
  expect(await sumOfTransactions(id)).toBe(expectedBalance)
}

beforeEach(async () => {
  await db.customers.clear()
  await db.transactions.clear()
})

describe('money is whole rupees and balances add up', () => {
  it('keeps balance equal to the transactions after sale, payment, delete and undo', async () => {
    const id = await makeCustomer()

    await saveSale({ customerId: id, amount: 340, type: 'credit', items: ['rice'] })
    await expectInVariance(id, 340)

    // Cash and UPI are taken on the spot, so the due stays the same.
    await saveSale({ customerId: id, amount: 100, type: 'cash' })
    await saveSale({ customerId: id, amount: 60, type: 'upi' })
    await expectInVariance(id, 340)

    await savePayment({ customerId: id, amount: 200 })
    await expectInVariance(id, 140)

    const removed = await deleteLastTransaction()
    expect(removed.row.type).toBe('payment')
    await expectInVariance(id, 340)

    await restoreTransaction(removed)
    await expectInVariance(id, 140)

    const rows = await db.transactions.where('customerId').equals(id).toArray()
    for (const row of rows) expect(Number.isInteger(row.amount)).toBe(true)
  })

  it('writes a rounded whole number even when a float reaches the store', async () => {
    const id = await makeCustomer()

    await saveSale({ customerId: id, amount: 340.4, type: 'credit' })
    await expectInVariance(id, 340)

    await savePayment({ customerId: id, amount: 99.6 })
    await expectInVariance(id, 240)

    const rows = await db.transactions.where('customerId').equals(id).toArray()
    expect(rows.map((row) => row.amount).sort((a, b) => a - b)).toEqual([100, 340])
  })

  it('keeps the balance correct when a newer entry is recorded before undo', async () => {
    const id = await makeCustomer()
    await saveSale({ customerId: id, amount: 340, type: 'credit' })
    await savePayment({ customerId: id, amount: 100 })

    // Delete the payment, then record a new sale during the 10-second window.
    const removed = await deleteLastTransaction()
    await saveSale({ customerId: id, amount: 50, type: 'credit' })
    await expectInVariance(id, 390)

    // Undo must apply the payment to the current balance, not restore the
    // pre-delete snapshot (which would erase the newer 50-rupee sale).
    await restoreTransaction(removed)
    await expectInVariance(id, 290)
  })

  it('leaves no half-written row when a save fails', async () => {
    await expect(saveSale({ customerId: 'missing', amount: 340 })).rejects.toThrow(
      'Customer not found',
    )
    expect(await db.transactions.count()).toBe(0)

    const id = await makeCustomer()
    await expect(savePayment({ customerId: id, amount: 0 })).rejects.toThrow(
      'positive number of rupees',
    )
    expect(await db.transactions.count()).toBe(0)
    await expectInVariance(id, 0)
  })
})

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { addLine, createBill, setDiscount, totalsOf } from './bill'
import { db, saveSale } from './db'

/**
 * A confirmed bill is one transaction row (items, subtotal, discount, amount)
 * and one balance change, written together. The draft disappears in the same
 * transaction, so nothing can resurrect an already-saved bill.
 */
beforeEach(async () => {
  await db.customers.clear()
  await db.transactions.clear()
  await db.bills.clear()
})

describe('confirming a bill', () => {
  it('writes one sale and adds the final total to the udhar balance', async () => {
    await db.customers.add({
      id: 'c1',
      shopId: 'shop-test',
      name: 'Ramesh',
      phone: '9000000001',
      balance: 900,
    })

    let bill = createBill({ customerId: 'c1', customerName: 'Ramesh', type: 'credit' })
    bill = addLine(bill, { name: 'sugar', qty: 2, unit: 'kg', unitPrice: 40 }).bill
    bill = addLine(bill, { name: 'oil', qty: 1, unit: 'litre', unitPrice: 120 }).bill
    bill = setDiscount(bill, 'rupees', 10)
    await db.bills.put({ ...bill, shopId: 'shop-test' })

    const totals = totalsOf(bill)
    expect(totals).toEqual({ subtotal: 200, discount: 10, total: 190 })

    await saveSale({
      customerId: 'c1',
      items: bill.items,
      amount: totals.total,
      subtotal: totals.subtotal,
      discount: totals.discount,
      type: 'credit',
      billId: bill.id,
    })

    const rows = await db.transactions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      amount: 190,
      subtotal: 200,
      discount: 10,
      type: 'credit',
    })
    expect(rows[0].items).toHaveLength(2)
    expect(rows[0].items.map((item) => item.name)).toEqual(['sugar', 'oil'])
    expect(rows[0].items.every((item) => Number.isInteger(item.lineTotal))).toBe(true)

    expect((await db.customers.get('c1')).balance).toBe(1090)
    expect(await db.bills.get(bill.id)).toBeUndefined()
  })

  it('does not move the balance for a cash bill', async () => {
    await db.customers.add({
      id: 'c2',
      shopId: 'shop-test',
      name: 'Lakshmi',
      phone: '9000000003',
      balance: 0,
    })
    const bill = addLine(createBill({ customerId: 'c2', customerName: 'Lakshmi' }), {
      name: 'rice',
      qty: 1,
      unit: 'kg',
      unitPrice: 60,
    }).bill

    await saveSale({
      customerId: 'c2',
      items: bill.items,
      amount: 60,
      subtotal: 60,
      discount: 0,
      type: 'cash',
      billId: bill.id,
    })

    expect((await db.customers.get('c2')).balance).toBe(0)
    expect(await db.transactions.count()).toBe(1)
  })
})

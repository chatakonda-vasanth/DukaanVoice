import { describe, expect, it } from 'vitest'
import {
  addLine,
  convertQty,
  createBill,
  discountOf,
  formatQty,
  lineTotal,
  setDiscount,
  subtotalOf,
  totalsOf,
} from './bill'

const billWithSugarAndOil = () => {
  let bill = createBill({ customerId: 'c1', customerName: 'Ramesh' })
  bill = addLine(bill, { name: 'sugar', qty: 2, unit: 'kg', unitPrice: 40 }).bill
  bill = addLine(bill, { name: 'oil', qty: 1, unit: 'litre', unitPrice: 120 }).bill
  return bill
}

describe('units', () => {
  it('converts within a family and refuses across families', () => {
    expect(convertQty(2, 'kg', 'kg')).toBe(2)
    expect(convertQty(2500, 'g', 'kg')).toBe(2.5)
    expect(convertQty(0.5, 'kg', 'g')).toBe(500)
    expect(convertQty(1, 'litre', 'ml')).toBe(1000)
    expect(convertQty(2, 'kg', 'litre')).toBeNull()
    expect(convertQty(2, 'piece', 'kg')).toBeNull()
    expect(convertQty(0, 'kg', 'kg')).toBeNull()
  })

  it('prices grams and halves from a per-kilo price, in whole rupees', () => {
    expect(lineTotal({ qty: 2, unit: 'kg', unitPrice: 40 })).toBe(80)
    expect(lineTotal({ qty: 0.5, unit: 'kg', unitPrice: 40 })).toBe(20)
    expect(lineTotal({ qty: 250, unit: 'g', unitPrice: 40, priceUnit: 'kg' })).toBe(10)
    expect(lineTotal({ qty: 1, unit: 'litre', unitPrice: 120 })).toBe(120)
    expect(lineTotal({ qty: 1, unit: 'kg', unitPrice: 40, priceUnit: 'litre' })).toBeNull()
  })

  it('formats the spoken fractions without long decimals', () => {
    expect(formatQty(2)).toBe('2')
    expect(formatQty(0.5)).toBe('½')
    expect(formatQty(0.25)).toBe('¼')
    expect(formatQty(0.75)).toBe('¾')
  })
})

describe('discount', () => {
  it('sums whole-rupee line totals', () => {
    expect(subtotalOf(billWithSugarAndOil())).toBe(200)
  })

  it('applies a rupee discount as a negative line', () => {
    const bill = setDiscount(billWithSugarAndOil(), 'rupees', 10)
    expect(discountOf(bill)).toBe(10)
    expect(totalsOf(bill)).toEqual({ subtotal: 200, discount: 10, total: 190 })
  })

  it('rounds a percent discount to whole rupees', () => {
    const bill = setDiscount(billWithSugarAndOil(), 'percent', 5)
    expect(totalsOf(bill)).toEqual({ subtotal: 200, discount: 10, total: 190 })
  })

  it('never discounts more than the subtotal', () => {
    const bill = setDiscount(billWithSugarAndOil(), 'rupees', 500)
    expect(totalsOf(bill)).toEqual({ subtotal: 200, discount: 200, total: 0 })
    expect(totalsOf(setDiscount(billWithSugarAndOil(), 'percent', 100))).toEqual({
      subtotal: 200,
      discount: 200,
      total: 0,
    })
  })
})

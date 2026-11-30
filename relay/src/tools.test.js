import { describe, expect, it } from 'vitest'
import { MAX_ITEMS, TOOL_DECLARATIONS, validateToolCall } from './tools.js'

const sale = (overrides = {}) => ({
  customer_name: 'Ramesh',
  amount: 340,
  type: 'credit',
  items: ['rice'],
  ...overrides,
})

describe('validateToolCall', () => {
  it('declares the twelve tools the app supports', () => {
    expect(TOOL_DECLARATIONS.map((tool) => tool.name).sort()).toEqual(
      [
        'add_sale',
        'daily_summary',
        'delete_last',
        'get_balance',
        'record_payment',
        'send_reminder',
        'top_dues',
        'add_bill_item',
        'set_price',
        'apply_discount',
        'remove_item',
        'finish_bill',
      ].sort(),
    )
  })

  it('accepts a whole-rupee sale and trims the name', () => {
    const result = validateToolCall('add_sale', sale({ customer_name: '  Ramesh  ' }))
    expect(result.ok).toBe(true)
    expect(result.call).toEqual({
      name: 'add_sale',
      args: { customer_name: 'Ramesh', amount: 340, type: 'credit', items: ['rice'] },
    })
  })

  it('defaults an unspoken sale type to credit', () => {
    const result = validateToolCall('add_sale', sale({ type: undefined }))
    expect(result.ok).toBe(true)
    expect(result.call.args.type).toBe('credit')
  })

  it('rejects paise, numeric strings, zero and out-of-range amounts', () => {
    for (const amount of [340.5, '340', 0, -10, 1_000_001, Number.NaN]) {
      expect(validateToolCall('add_sale', sale({ amount })).ok).toBe(false)
    }
  })

  it('rejects an unknown transaction type', () => {
    expect(validateToolCall('add_sale', sale({ type: 'cheque' })).ok).toBe(false)
  })

  it('rejects unknown tools and malformed argument objects', () => {
    expect(validateToolCall('drop_table', {}).ok).toBe(false)
    expect(validateToolCall('add_sale', null).ok).toBe(false)
    expect(validateToolCall('add_sale', ['Ramesh', 340]).ok).toBe(false)
  })

  it('rejects extra fields instead of forwarding them to the app', () => {
    const result = validateToolCall('add_sale', sale({ phone: '9000000001' }))
    expect(result).toEqual({ ok: false, error: 'unexpected_argument:phone' })
  })

  it('bounds customer names and item lists', () => {
    expect(validateToolCall('add_sale', sale({ customer_name: 'R' })).ok).toBe(false)
    expect(validateToolCall('add_sale', sale({ customer_name: 'x'.repeat(61) })).ok).toBe(false)
    expect(validateToolCall('add_sale', sale({ customer_name: '₹₹₹' })).ok).toBe(false)
    expect(
      validateToolCall(
        'add_sale',
        sale({ items: Array.from({ length: MAX_ITEMS + 1 }, () => 'rice') }),
      ).ok,
    ).toBe(false)
    expect(validateToolCall('add_sale', sale({ items: ['x'.repeat(61)] })).ok).toBe(false)
  })

  it('validates a repayment without a type field', () => {
    expect(
      validateToolCall('record_payment', { customer_name: 'Ramesh', amount: 200 }).call,
    ).toEqual({ name: 'record_payment', args: { customer_name: 'Ramesh', amount: 200 } })
    expect(
      validateToolCall('record_payment', { customer_name: 'Ramesh', amount: 200, type: 'upi' }).ok,
    ).toBe(false)
  })

  it('accepts the read-only and destructive tools with no arguments', () => {
    for (const name of ['daily_summary', 'top_dues', 'delete_last']) {
      expect(validateToolCall(name, {}).call).toEqual({ name, args: {} })
    }
    expect(validateToolCall('get_balance', { customer_name: 'Lakshmi' }).ok).toBe(true)
    expect(validateToolCall('send_reminder', { customer_name: 'Lakshmi' }).ok).toBe(true)
  })

  it('validates a bill item and its optional quantity, unit and price', () => {
    expect(
      validateToolCall('add_bill_item', {
        item_name: 'sugar',
        qty: 2,
        unit: 'kg',
        price: 40,
      }).call,
    ).toEqual({
      name: 'add_bill_item',
      args: { item_name: 'sugar', qty: 2, unit: 'kg', price: 40 },
    })

    expect(validateToolCall('add_bill_item', { item_name: 'sugar' }).call.args).toEqual({
      item_name: 'sugar',
      qty: null,
      unit: null,
      price: null,
    })

    for (const qty of [0, -1, 100_001, Number.NaN]) {
      expect(validateToolCall('add_bill_item', { item_name: 'sugar', qty }).ok).toBe(false)
    }
    expect(validateToolCall('add_bill_item', { item_name: '.', qty: 1 }).ok).toBe(false)
    expect(validateToolCall('add_bill_item', { item_name: 'sugar', unit: 'crate' }).ok).toBe(false)
    expect(validateToolCall('add_bill_item', { item_name: 'sugar', price: 40.5 }).ok).toBe(false)
    expect(validateToolCall('add_bill_item', { item_name: 'sugar', price: 0 }).ok).toBe(false)
  })

  it('validates a price update and rejects extra fields', () => {
    expect(validateToolCall('set_price', { item_name: 'sugar', price: 42 }).call).toEqual({
      name: 'set_price',
      args: { item_name: 'sugar', price: 42, unit: null },
    })
    expect(
      validateToolCall('set_price', { item_name: 'sugar', price: 42, unit: 'kg' }).call.args.unit,
    ).toBe('kg')
    expect(validateToolCall('set_price', { item_name: 'sugar' }).ok).toBe(false)
    expect(
      validateToolCall('set_price', { item_name: 'sugar', price: 42, customer_name: 'Ramesh' }),
    ).toEqual({ ok: false, error: 'unexpected_argument:customer_name' })
  })

  it('caps discounts: rupees to the amount limit, percent to 100', () => {
    expect(validateToolCall('apply_discount', { kind: 'rupees', value: 10 }).call).toEqual({
      name: 'apply_discount',
      args: { kind: 'rupees', value: 10 },
    })
    expect(validateToolCall('apply_discount', { kind: 'percent', value: 100 }).ok).toBe(true)
    expect(validateToolCall('apply_discount', { kind: 'percent', value: 101 }).ok).toBe(false)
    expect(validateToolCall('apply_discount', { kind: 'percent', value: 0 }).ok).toBe(false)
    expect(validateToolCall('apply_discount', { kind: 'half', value: 10 }).ok).toBe(false)
    expect(validateToolCall('apply_discount', { kind: 'rupees', value: 10.5 }).ok).toBe(false)
  })

  it('validates remove and finish, with a spoken payment type optional', () => {
    expect(validateToolCall('remove_item', { item_name: 'sugar' }).call).toEqual({
      name: 'remove_item',
      args: { item_name: 'sugar' },
    })
    expect(validateToolCall('remove_item', {}).ok).toBe(false)
    expect(validateToolCall('finish_bill', {}).call).toEqual({ name: 'finish_bill', args: {} })
    expect(validateToolCall('finish_bill', { type: 'credit' }).call.args).toEqual({
      type: 'credit',
    })
    expect(validateToolCall('finish_bill', { type: 'cheque' }).ok).toBe(false)
  })
})

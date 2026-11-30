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
  it('declares the seven tools the app supports', () => {
    expect(TOOL_DECLARATIONS.map((tool) => tool.name).sort()).toEqual(
      [
        'add_sale',
        'daily_summary',
        'delete_last',
        'get_balance',
        'record_payment',
        'send_reminder',
        'top_dues',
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
})

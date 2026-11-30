import { describe, expect, it } from 'vitest'
import { billItemKey, totalsOf } from './bill'
import { createInitialState, step } from './conversation'

/**
 * A tiny shop with the price list the conversation reads through `priceOf`.
 * Effects are applied here the way Home applies them: a first price becomes
 * the product default; the draft is whatever the machine returned.
 */
function shop({ products = [], balance = 900 } = {}) {
  const customer = { id: 'c1', name: 'Ramesh', phone: '9000000001', balance }
  let state = createInitialState()
  let bill = null
  let prices = products.map((row) => ({ ...row }))

  const ctx = () => ({
    customers: [customer],
    totals: { total: 0, cash: 0, upi: 0, credit: 0, count: 0 },
    aliases: {},
    bill,
    priceOf: (name) => prices.find((row) => row.name === billItemKey(name)) || null,
  })

  const apply = (result) => {
    state = result.state
    bill = result.bill || result.state.bill || bill
    for (const effect of result.effects) {
      // Home persists the draft from this effect; mirror that here.
      if (effect.type === 'bill_save') bill = effect.bill
      if (effect.type === 'price_save') {
        prices = prices.filter((row) => row.name !== billItemKey(effect.name))
        prices.push({
          name: billItemKey(effect.name),
          unit: effect.unit,
          unitPrice: effect.unitPrice,
        })
      }
    }
    return result
  }

  return {
    say: (text) => apply(step(state, { type: 'utterance', text }, ctx())),
    answer: (type) => apply(step(state, { type }, ctx())),
    get state() {
      return state
    },
    get bill() {
      return bill
    },
    get prices() {
      return prices
    },
  }
}

describe('starting a bill', () => {
  it('starts from "Ramesh ka bill" and binds the customer', () => {
    const s = shop()
    const result = s.say('Ramesh ka bill')
    expect(result.messages[0]).toMatchObject({ key: 'billStarted', vars: { name: 'Ramesh' } })
    expect(s.bill.customerName).toBe('Ramesh')
    expect(result.effects).toContainEqual({ type: 'bill_save', bill: s.bill })
  })

  it('keeps a plain one-sentence sale on the ledger parser with no bill open', () => {
    const s = shop()
    const result = s.say('2 kilo sugar 40 rupees')
    expect(result.bill).toBeUndefined()
    expect(s.bill).toBeNull()
    // No customer was named, so it is a sale asking whose account it is.
    expect(result.state.name).toBe('ask_customer')
  })

  it('asks for the price of an unknown item, then saves it as the default', () => {
    const s = shop()
    s.say('Ramesh ka bill')
    const asked = s.say('2 kilos salt')
    expect(asked.state.name).toBe('bill_ask_price')
    expect(asked.messages[0]).toMatchObject({
      key: 'askPrice',
      vars: { item: 'salt', unit: 'kg' },
    })

    s.say('30')
    expect(s.bill.items[0]).toMatchObject({ name: 'salt', qty: 2, unit: 'kg', lineTotal: 60 })
    expect(s.prices).toContainEqual({ name: 'salt', unit: 'kg', unitPrice: 30 })
  })
})

describe('pricing a repeat item', () => {
  it('prices half a kilo and 250 g from the saved 40 per kg without asking', () => {
    const half = shop({ products: [{ name: 'sugar', unit: 'kg', unitPrice: 40 }] })
    half.say('Ramesh ka bill')
    const added = half.say('half kilo sugar')
    expect(added.state.name).toBe('idle')
    expect(added.messages[0].key).toBe('billAdded')
    expect(half.bill.items[0]).toMatchObject({ qty: 0.5, unit: 'kg', lineTotal: 20 })

    const grams = shop({ products: [{ name: 'sugar', unit: 'kg', unitPrice: 40 }] })
    grams.say('Ramesh ka bill')
    grams.say('250 grams sugar')
    expect(grams.bill.items[0]).toMatchObject({ qty: 250, unit: 'g', lineTotal: 10 })
  })

  it('asks before changing a saved price and only then reprices', () => {
    const s = shop({ products: [{ name: 'sugar', unit: 'kg', unitPrice: 40 }] })
    s.say('Ramesh ka bill')

    const asked = s.say('sugar 42 rupees')
    expect(asked.state.name).toBe('bill_price_confirm')
    expect(asked.messages[0]).toMatchObject({
      key: 'confirmPriceUpdate',
      vars: { item: 'sugar', price: 42, unit: 'kg' },
    })
    expect(s.bill.items).toHaveLength(0)

    s.answer('no')
    expect(s.bill.items).toHaveLength(0)
    expect(s.prices).toContainEqual({ name: 'sugar', unit: 'kg', unitPrice: 40 })

    const askedAgain = s.say('sugar 42 rupees')
    expect(askedAgain.state.name).toBe('bill_price_confirm')
    s.answer('yes')
    expect(s.bill.items[0]).toMatchObject({ qty: 1, unitPrice: 42, lineTotal: 42 })
    expect(s.prices).toContainEqual({ name: 'sugar', unit: 'kg', unitPrice: 42 })
  })
})

describe('editing the bill', () => {
  it('removes an item, changes a quantity and undoes the last line', () => {
    const s = shop({ products: [{ name: 'sugar', unit: 'kg', unitPrice: 40 }] })
    s.say('Ramesh ka bill')
    s.say('2 kilos sugar')
    expect(s.bill.items).toHaveLength(1)

    const changed = s.say('change sugar to 3 kilos')
    expect(changed.state.name).toBe('idle')
    expect(s.bill.items[0]).toMatchObject({ qty: 3, lineTotal: 120 })

    s.say('remove sugar')
    expect(s.bill.items).toHaveLength(0)

    s.say('oil 1 litre 120')
    expect(s.bill.items).toHaveLength(1)
    s.say('undo last item')
    expect(s.bill.items).toHaveLength(0)
  })

  it('applies percent discounts and never goes below zero', () => {
    const s = shop()
    s.say('Ramesh ka bill')
    s.say('oil 1 litre 120')
    s.say('5 percent discount')
    expect(totalsOf(s.bill)).toEqual({ subtotal: 120, discount: 6, total: 114 })

    s.say('500 rupees discount')
    expect(totalsOf(s.bill)).toEqual({ subtotal: 120, discount: 120, total: 0 })
  })
})

describe('the full sequence', () => {
  it('builds sugar, repeats it, adds oil, discounts, finishes and confirms', () => {
    const s = shop()

    s.say('Ramesh ka bill')

    // 1 kg sugar at ₹40 saves the default and adds the line.
    s.say('sugar 1 kg 40 rupees')
    expect(s.bill.items).toHaveLength(1)
    expect(s.bill.items[0]).toMatchObject({
      name: 'sugar',
      qty: 1,
      unit: 'kg',
      unitPrice: 40,
      lineTotal: 40,
    })
    expect(s.prices).toContainEqual({ name: 'sugar', unit: 'kg', unitPrice: 40 })

    // The repeat prices itself from the saved default and sets the quantity.
    const repeated = s.say('2 kilos sugar')
    expect(repeated.state.name).toBe('idle')
    expect(s.bill.items).toHaveLength(1)
    expect(s.bill.items[0]).toMatchObject({ qty: 2, unitPrice: 40, lineTotal: 80 })

    s.say('oil 1 litre 120')
    expect(s.bill.items[1]).toMatchObject({ name: 'oil', lineTotal: 120 })
    expect(totalsOf(s.bill)).toEqual({ subtotal: 200, discount: 0, total: 200 })

    s.say('10 rupees discount')
    expect(totalsOf(s.bill)).toEqual({ subtotal: 200, discount: 10, total: 190 })

    // "bill done" alone has no payment type yet, so it asks for one; the
    // read-back then names the total and the type.
    const done = s.say('bill done')
    expect(done.state.name).toBe('ask_type')
    const typed = s.say('udhar')
    expect(typed.state.name).toBe('confirm_sale')
    expect(typed.messages.some((entry) => entry.key === 'confirmQuestion')).toBe(true)
    expect(typed.state.draft).toMatchObject({
      customerName: 'Ramesh',
      amount: 190,
      subtotal: 200,
      discount: 10,
      type: 'credit',
      billId: s.bill.id,
    })
    expect(typed.state.draft.items).toHaveLength(2)

    const yes = s.answer('yes')
    expect(yes.state.name).toBe('saving')
    const save = yes.effects.find((effect) => effect.type === 'save_sale')
    expect(save.draft).toMatchObject({ amount: 190, subtotal: 200, discount: 10 })
  })
})

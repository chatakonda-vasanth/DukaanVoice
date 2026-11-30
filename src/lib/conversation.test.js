import { describe, expect, it } from 'vitest'
import { BIG_AMOUNT, createInitialState, expectsAnswer, step } from './conversation'

const customers = [
  { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 900 },
  { id: 'c2', name: 'Rajesh', phone: '9000000002', balance: 250 },
  { id: 'c3', name: 'Lakshmi', phone: '9000000003', balance: 0 },
  { id: 'c4', name: 'Suresh', phone: '9000000004', balance: 1500 },
  { id: 'c5', name: 'Fatima', phone: '9000000005', balance: 400 },
]
const totals = { total: 1780, cash: 500, upi: 200, credit: 1080, count: 4 }
const ctx = { customers, totals }

const say = (text) => ({ type: 'utterance', text })
const yes = { type: 'yes' }
const no = { type: 'no' }

/** Run a whole conversation and collect every message and effect. */
function play(events, context = ctx) {
  let state = createInitialState()
  const messages = []
  const effects = []
  for (const event of events) {
    const result = step(state, event, context)
    state = result.state
    messages.push(...result.messages)
    effects.push(...result.effects)
  }
  return { state, messages, effects }
}

const keys = (messages) => messages.map((entry) => entry.key)
const find = (messages, key) => messages.find((entry) => entry.key === key)

/**
 * The case table. Each row is a conversation with the outcome it must reach;
 * `check` receives the settled { state, messages, effects }.
 */
const TABLE = [
  {
    name: 'word number: Telugu "moodu vandalu"',
    events: [say('Ramesh moodu vandalu udhar')],
    check: ({ state }) => {
      expect(state.name).toBe('confirm_sale')
      expect(state.draft.amount).toBe(300)
      expect(state.draft.customerName).toBe('Ramesh')
    },
  },
  {
    name: 'word number: Hindi "teen sau"',
    events: [say('Ramesh teen sau chalis udhar')],
    check: ({ state }) => {
      expect(state.name).toBe('confirm_sale')
      expect(state.draft.amount).toBe(340)
    },
  },
  {
    name: 'word number: English "three hundred"',
    events: [say('Ramesh three hundred forty udhar')],
    check: ({ state }) => {
      expect(state.name).toBe('confirm_sale')
      expect(state.draft.amount).toBe(340)
    },
  },
  {
    name: 'intent: balance',
    events: [say('Ramesh balance')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('idle')
      expect(find(messages, 'balanceIs').vars).toEqual({ name: 'Ramesh', amount: 900 })
    },
  },
  {
    name: 'intent: top dues',
    events: [say('top dues')],
    check: ({ messages }) => {
      const spoken = find(messages, 'topDuesSpoken')
      expect(spoken.vars.list.startsWith('Suresh 1500')).toBe(true)
      expect(spoken.vars.list).toContain('Ramesh 900')
      expect(spoken.vars.list).toContain('Fatima 400')
      expect(spoken.vars.list).not.toContain('Lakshmi')
    },
  },
  {
    name: "intent: today's report",
    events: [say('today report')],
    check: ({ messages }) => {
      expect(find(messages, 'todayTotalSpoken').vars).toEqual({
        amount: 1780,
        cash: 500,
        upi: 200,
        credit: 1080,
      })
    },
  },
  {
    name: 'intent: payment "ne ... diye"',
    events: [say('Ramesh ne 200 diye'), yes],
    check: ({ state, effects }) => {
      expect(state.name).toBe('saving')
      expect(effects).toHaveLength(1)
      expect(effects[0].type).toBe('save_payment')
      expect(effects[0].draft.amount).toBe(200)
      expect(effects[0].draft.customerId).toBe('c1')
    },
  },
  {
    name: 'intent: reminder',
    events: [say('Ramesh ko reminder bhejo')],
    check: ({ messages }) => {
      expect(find(messages, 'reminderSet').vars).toEqual({ name: 'Ramesh', amount: 900 })
    },
  },
  {
    name: 'intent: delete last',
    events: [say('delete last entry'), yes],
    check: ({ state, effects }) => {
      expect(state.name).toBe('saving')
      expect(effects).toEqual([{ type: 'delete_last' }])
    },
  },
  {
    name: 'fuzzy name asks "Ramesh or Rajesh?"',
    events: [say('Rakesh 300 udhar')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('choose_customer')
      expect(state.candidates.map((entry) => entry.name)).toEqual(['Ramesh', 'Rajesh'])
      expect(find(messages, 'whichCustomer').vars.names).toBe('Ramesh or Rajesh')
    },
  },
  {
    name: 'choosing a fuzzy name confirms that customer',
    events: [say('Rakesh 300 udhar'), { type: 'pick_customer', id: 'c2' }],
    check: ({ state }) => {
      expect(state.name).toBe('confirm_sale')
      expect(state.draft.customerId).toBe('c2')
      expect(state.draft.customerName).toBe('Rajesh')
      expect(state.draft.amount).toBe(300)
    },
  },
  {
    name: 'new customer asks "New customer Anil?"',
    events: [say('Anil 200 udhar')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('new_customer')
      expect(find(messages, 'newCustomerQuestion').vars.name).toBe('Anil')
    },
  },
  {
    name: 'new customer is confirmed and then saved',
    events: [say('Anil 200 udhar'), yes, yes],
    check: ({ state, effects }) => {
      expect(state.name).toBe('saving')
      expect(effects[0].type).toBe('save_sale')
      expect(effects[0].draft.newCustomer).toBe(true)
      expect(effects[0].draft.customerName).toBe('Anil')
    },
  },
  {
    name: 'missing detail: whose account?',
    events: [say('340')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('ask_customer')
      expect(keys(messages)).toContain('whoseAccount')
    },
  },
  {
    name: 'missing detail: how much?',
    events: [say('Ramesh udhar')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('ask_amount')
      expect(keys(messages)).toContain('howMuch')
    },
  },
  {
    name: 'missing detail: cash, UPI or udhar?',
    events: [say('340'), say('Ramesh')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('ask_type')
      expect(keys(messages)).toContain('whichType')
    },
  },
  {
    name: 'missing type is answered and the sale confirms',
    events: [say('340'), say('Ramesh'), say('udhar')],
    check: ({ state }) => {
      expect(state.name).toBe('confirm_sale')
      expect(state.draft.type).toBe('credit')
      expect(state.draft.amount).toBe(340)
      expect(state.draft.customerId).toBe('c1')
    },
  },
  {
    name: 'single-field correction "Amount 360"',
    events: [say('Ramesh 340 udhar'), say('Amount 360')],
    check: ({ state, messages }) => {
      expect(state.name).toBe('confirm_sale')
      expect(state.draft.amount).toBe(360)
      expect(state.draft.customerName).toBe('Ramesh')
      const readBacks = messages.filter((entry) => entry.key === 'confirmQuestion')
      expect(readBacks[readBacks.length - 1].vars.amount).toBe(360)
    },
  },
  {
    name: 'two consecutive no opens the editable card',
    events: [say('Ramesh 340 udhar'), no, no],
    check: ({ state, messages }) => {
      expect(state.name).toBe('edit_sale')
      expect(state.draft.amount).toBe(340)
      expect(keys(messages)).toContain('editHint')
    },
  },
  {
    name: 'the edited card saves the corrected amount',
    events: [
      say('Ramesh 340 udhar'),
      no,
      no,
      { type: 'edit_draft', patch: { amount: 400, type: 'cash' } },
      yes,
    ],
    check: ({ state, effects }) => {
      expect(state.name).toBe('saving')
      expect(effects[0].draft.amount).toBe(400)
      expect(effects[0].draft.type).toBe('cash')
    },
  },
  {
    name: 'over 5000 needs haan twice',
    events: [say('Ramesh 6000 udhar'), yes],
    check: ({ state, messages, effects }) => {
      expect(state.name).toBe('double_confirm')
      expect(effects).toHaveLength(0)
      expect(keys(messages)).toContain('bigAmountConfirm')
    },
  },
  {
    name: 'the second haan saves the big amount',
    events: [say('Ramesh 6000 udhar'), yes, yes],
    check: ({ state, effects }) => {
      expect(state.name).toBe('saving')
      expect(effects[0].type).toBe('save_sale')
      expect(effects[0].draft.amount).toBe(6000)
    },
  },
  {
    name: 'no at the big-amount gate cancels',
    events: [say('Ramesh 6000 udhar'), yes, no],
    check: ({ state, messages }) => {
      expect(state.name).toBe('idle')
      expect(keys(messages)).toContain('cancelled')
    },
  },
]

describe('conversation state machine — case table', () => {
  for (const row of TABLE) {
    it(row.name, () => row.check(play(row.events)))
  }
})

describe('conversation state machine — behaviour', () => {
  it('threshold is 5,000 rupees', () => {
    expect(BIG_AMOUNT).toBe(5000)
    const small = play([say('Ramesh 5000 udhar'), yes])
    expect(small.state.name).toBe('saving')
    const big = play([say('Ramesh 5001 udhar'), yes])
    expect(big.state.name).toBe('double_confirm')
  })

  it('needs two haan for a repayment over 5,000 too', () => {
    const first = play([say('Ramesh ne 6000 diye'), yes])
    expect(first.state.name).toBe('double_confirm')
    expect(first.effects).toHaveLength(0)
    expect(keys(first.messages)).toContain('bigAmountConfirm')

    const second = play([say('Ramesh ne 6000 diye'), yes, yes])
    expect(second.state.name).toBe('saving')
    expect(second.effects).toEqual([
      expect.objectContaining({
        type: 'save_payment',
        draft: expect.objectContaining({ amount: 6000 }),
      }),
    ])
  })

  it('knows which states wait for an answer', () => {
    expect(expectsAnswer('confirm_sale')).toBe(true)
    expect(expectsAnswer('ask_amount')).toBe(true)
    expect(expectsAnswer('idle')).toBe(false)
    expect(expectsAnswer('saving')).toBe(false)
  })

  it('ignores input while saving, so a sale cannot be saved twice', () => {
    const first = play([say('Ramesh 340 udhar'), yes])
    expect(first.effects).toHaveLength(1)
    const again = step(first.state, yes, ctx)
    expect(again.effects).toHaveLength(0)
    expect(again.state.name).toBe('saving')
  })

  it('resets to idle after the UI reports the effect finished', () => {
    const saving = play([say('Ramesh 340 udhar'), yes])
    const done = step(saving.state, { type: 'saved' }, ctx)
    expect(done.state.name).toBe('idle')
  })

  it('asks for the customer before answering a balance question', () => {
    const asked = play([say('balance')])
    expect(asked.state.name).toBe('ask_customer')
    const answered = play([say('balance'), say('Fatima')])
    expect(find(answered.messages, 'balanceIs').vars).toEqual({ name: 'Fatima', amount: 400 })
  })

  it('cancels a delete when the answer is no', () => {
    const result = play([say('delete last'), no])
    expect(result.state.name).toBe('idle')
    expect(result.effects).toHaveLength(0)
  })

  it('says it did not understand chatter', () => {
    const result = play([say('hello how are you')])
    expect(result.state.name).toBe('idle')
    expect(keys(result.messages)).toContain('notUnderstood')
  })

  it('lets the shopkeeper correct the customer by voice', () => {
    const result = play([say('Ramesh 340 udhar'), say('customer Rajesh')])
    expect(result.state.draft.customerId).toBe('c2')
  })
})

describe('opening a customer account by voice', () => {
  it('goes straight to the detail screen when the name is known', () => {
    const result = play([say('Ramesh ka account dikhao')])
    expect(find(result.messages, 'accountOpening').vars).toEqual({ name: 'Ramesh' })
    expect(result.effects).toEqual([
      { type: 'open_customer', draft: { customerId: 'c1', customerName: 'Ramesh' } },
    ])
    expect(result.state.name).toBe('idle')
  })

  it('asks whose account, then opens it', () => {
    const asked = play([say('account dikhao')])
    expect(asked.state.name).toBe('ask_customer')
    expect(asked.state.draft.query).toBe('open_account')

    const answered = play([say('account dikhao'), say('Fatima')])
    expect(answered.effects).toEqual([
      { type: 'open_customer', draft: { customerId: 'c5', customerName: 'Fatima' } },
    ])
  })
})

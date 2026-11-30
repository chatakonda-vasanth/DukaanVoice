/**
 * The conversation as an explicit, typed state machine.
 *
 * Every listening turn, button tap and correction enters through `step()`,
 * which returns the next state, the messages to speak (translation keys, so
 * the machine stays language-agnostic) and the effects the UI must perform in
 * IndexedDB. Nothing here touches the DOM, speech or the database, so the
 * whole dialogue can be tested turn by turn in Vitest.
 *
 *   idle ──utterance──▶ route ──▶ ask_customer / new_customer / choose_customer
 *                              ──▶ ask_amount / ask_type
 *                              ──▶ confirm_sale / confirm_payment
 *   confirm_* ──yes──▶ (gate: double_confirm ──yes──▶) saving ──saved──▶ idle
 *   confirm_* ──no──▶ confirm_* (noCount 1) ──no──▶ edit_sale ──yes──▶ saving
 *   confirm_* ──"amount 360"──▶ correction applied ──▶ confirm_*
 */

import {
  detectType,
  extractAmount,
  normaliseTranscript,
  parseCorrection,
  parseTranscript,
  parseYesNo,
} from './parser'
import {
  addLine,
  billIsEmpty,
  canConvert,
  changeLine,
  createBill,
  formatQty,
  removeLine,
  repriceLines,
  setDiscount,
  totalsOf,
  undoLine,
} from './bill'
import { describeItem } from './bill'
import { parseBillPrice, parseBillUtterance } from './billParser'

/** Above this, a sale needs two "haan"s. */
export const BIG_AMOUNT = 5000

/**
 * @typedef {'sale'|'payment'} DraftKind
 * @typedef {'amount'|'type'|'customer'|'items'} CorrectionField
 *
 * @typedef {Object} Draft
 * @property {DraftKind} kind
 * @property {string|null} customerId
 * @property {string|null} customerName
 * @property {boolean} newCustomer
 * @property {string|null} newCustomerName
 * @property {number|null} amount
 * @property {'credit'|'cash'|'upi'} type
 * @property {boolean} typeExplicit
 * @property {string[]} items
 * @property {string} rawTranscript
 * @property {Array<{id: string, name: string}>} candidates
 * @property {boolean} assembled  built over several turns
 *
 * @typedef {Object} QueryDraft
 * @property {'query'} kind
 * @property {'check_balance'|'open_account'|'reminder'} query
 * @property {string|null} customerId
 * @property {string|null} customerName
 * @property {string|null} newCustomerName
 * @property {Array<{id: string, name: string}>} candidates
 *
 * @typedef {'idle'|'ask_customer'|'ask_amount'|'ask_type'|'choose_customer'
 *   |'new_customer'|'confirm_sale'|'confirm_payment'|'double_confirm'
 *   |'edit_sale'|'confirm_delete_last'|'bill_ask_price'|'bill_price_confirm'
 *   |'saving'} StateName
 *
 * @typedef {Object} State
 * @property {StateName} name
 * @property {Draft|QueryDraft|null} [draft]
 * @property {number} [noCount]
 * @property {number} [failures]  consecutive unclear listening turns
 * @property {boolean} [gate]
 * @property {Array<{id: string, name: string}>} [candidates]
 *
 * @typedef {{key: string, vars?: Record<string, string|number>}} Message
 * @typedef {{type: 'save_sale'|'save_payment'|'delete_last'|'remind'|'open_customer'|'open_typing', draft?: Draft|QueryDraft|object}} Effect
 * @typedef {{customers?: Array<any>, totals?: {total: number, cash: number, upi: number, credit: number, count: number}}} Context
 * @typedef {{state: State, messages: Message[], effects: Effect[]}} StepResult
 */

/** @returns {State} */
export function createInitialState() {
  return { name: 'idle' }
}

/** States in which the shopkeeper's next words are expected. */
const ANSWER_STATES = new Set([
  'confirm_sale',
  'confirm_payment',
  'double_confirm',
  'choose_customer',
  'new_customer',
  'confirm_delete_last',
  'ask_customer',
  'ask_amount',
  'ask_type',
  'edit_sale',
  'bill_ask_price',
  'bill_price_confirm',
])

export const expectsAnswer = (name) => ANSWER_STATES.has(name)

const msg = (key, vars) => (vars ? { key, vars } : { key })
const EMPTY_TOTALS = { total: 0, cash: 0, upi: 0, credit: 0, count: 0 }

/** Intents an optional AI reading is allowed to claim. */
const LLM_INTENTS = new Set([
  'sale',
  'payment',
  'check_balance',
  'open_account',
  'top_dues',
  'today_total',
  'reminder',
  'delete_last',
  'unknown',
])

/**
 * Turn an optional AI reading into the same shape `parseTranscript` returns.
 *
 * The reading is untrusted input: it can only pick a customer that already
 * exists in this ledger (it can never invent one), the amount and type are
 * clamped to what the app supports, and `source: 'llm'` travels with the draft
 * so the confirmation card always stands between it and IndexedDB.
 *
 * @param {string} text
 * @param {any} llm
 * @param {Array<any>} [customers]
 */
export function adoptLlmParse(text, llm, customers = []) {
  const raw = llm && typeof llm === 'object' ? llm : {}
  const customer = raw.customerId
    ? (customers || []).find((entry) => entry && entry.id === raw.customerId)
    : null
  const amount =
    Number.isInteger(raw.amount) && raw.amount > 0 && raw.amount <= 1_000_000 ? raw.amount : null
  const type = ['credit', 'cash', 'upi'].includes(raw.type) ? raw.type : null
  const confidence = Number(raw.confidence)

  return {
    intent: LLM_INTENTS.has(raw.intent) ? raw.intent : 'unknown',
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : null,
    customerCandidates: [],
    // An AI guess is never allowed to create a customer by itself.
    newCustomerName: null,
    amount,
    type,
    typeExplicit: Boolean(type),
    items: Array.isArray(raw.items)
      ? raw.items.filter((item) => typeof item === 'string' && item.trim()).slice(0, 3)
      : [],
    rawTranscript: String(text ?? ''),
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0,
    source: 'llm',
  }
}

/** @returns {Draft} */
function saleDraft(parsed, assembled = false) {
  return {
    kind: 'sale',
    customerId: parsed.customerId,
    customerName: parsed.customerName,
    newCustomer: false,
    newCustomerName: parsed.newCustomerName,
    amount: parsed.amount,
    type: parsed.type || 'credit',
    typeExplicit: Boolean(parsed.typeExplicit),
    items: parsed.items || [],
    rawTranscript: parsed.rawTranscript || '',
    candidates: parsed.customerCandidates || [],
    assembled,
    source: parsed.source === 'llm' ? 'llm' : 'rules',
  }
}

/** @returns {Draft} */
function paymentDraft(parsed) {
  return {
    kind: 'payment',
    customerId: parsed.customerId,
    customerName: parsed.customerName,
    newCustomer: false,
    newCustomerName: parsed.newCustomerName,
    amount: parsed.amount,
    type: parsed.type || 'cash',
    // A repayment is money received; there is no udhar/cash choice to make.
    typeExplicit: true,
    items: [],
    rawTranscript: parsed.rawTranscript || '',
    candidates: parsed.customerCandidates || [],
    assembled: false,
    source: parsed.source === 'llm' ? 'llm' : 'rules',
  }
}

/** @returns {StepResult} */
function cancelled() {
  return { state: createInitialState(), messages: [msg('cancelled')], effects: [] }
}

/** @param {Draft} draft @returns {StepResult} */
function confirm(draft, messages = []) {
  const isPayment = draft.kind === 'payment'
  const question = isPayment
    ? msg('paymentQuestion', { name: draft.customerName || '', amount: draft.amount || 0 })
    : msg('confirmQuestion', {
        name: draft.customerName || '',
        amount: draft.amount || 0,
        type: draft.type,
      })
  return {
    state: {
      name: isPayment ? 'confirm_payment' : 'confirm_sale',
      draft,
      noCount: 0,
      // Any saved amount over 5,000 needs a second haan, repayment included.
      gate: (draft.amount || 0) > BIG_AMOUNT,
    },
    messages: [...messages, question],
    effects: [],
  }
}

/**
 * Walk a draft towards the next missing detail, then confirm.
 * @param {Draft} draft
 * @returns {StepResult}
 */
function route(draft, messages = []) {
  const candidates = draft.candidates || []

  if (!draft.customerId && !draft.newCustomer) {
    if (candidates.length > 1) {
      return {
        state: { name: 'choose_customer', draft, candidates },
        messages: [
          ...messages,
          msg('whichCustomer', {
            names: candidates
              .slice(0, 2)
              .map((entry) => entry.name)
              .join(' or '),
          }),
        ],
        effects: [],
      }
    }
    if (draft.newCustomerName) {
      return {
        state: { name: 'new_customer', draft },
        messages: [...messages, msg('newCustomerQuestion', { name: draft.newCustomerName })],
        effects: [],
      }
    }
    return {
      state: { name: 'ask_customer', draft },
      messages: [...messages, msg('whoseAccount')],
      effects: [],
    }
  }

  if (!draft.amount || draft.amount <= 0) {
    return {
      state: { name: 'ask_amount', draft },
      messages: [...messages, msg('howMuch')],
      effects: [],
    }
  }

  // A type spoken in the first sentence is trusted. A draft assembled from
  // short answers has no type yet, so we ask instead of assuming udhar.
  if (!draft.typeExplicit && draft.assembled) {
    return {
      state: { name: 'ask_type', draft },
      messages: [...messages, msg('whichType')],
      effects: [],
    }
  }

  return confirm(draft, messages)
}

/** @param {Draft} draft @param {any} customer @returns {Draft} */
function bindCustomer(draft, customer) {
  return {
    ...draft,
    customerId: customer.id,
    customerName: customer.name,
    candidates: [],
    newCustomerName: null,
    newCustomer: false,
    assembled: draft.assembled || true,
  }
}

/** @param {Draft} draft @param {CorrectionField} field @param {any} value */
function applyCorrection(draft, correction) {
  if (!correction) return draft
  if (correction.field === 'amount') {
    return { ...draft, amount: correction.amount, assembled: true }
  }
  if (correction.field === 'type') {
    return { ...draft, type: correction.type, typeExplicit: true, assembled: true }
  }
  if (correction.field === 'items') {
    return { ...draft, items: correction.items }
  }
  if (correction.field === 'customer') {
    if (correction.customerId) {
      return {
        ...draft,
        customerId: correction.customerId,
        customerName: correction.customerName,
        candidates: [],
        newCustomerName: null,
        newCustomer: false,
        assembled: true,
      }
    }
    if (correction.newCustomerName) {
      return {
        ...draft,
        customerId: null,
        customerName: null,
        newCustomerName: correction.newCustomerName,
        candidates: [],
        newCustomer: false,
        assembled: true,
      }
    }
  }
  return draft
}

/** @returns {StepResult} */
function queryAnswer(draft, customer, _ctx) {
  if (draft.kind !== 'query') return route(draft)
  if (draft.query === 'open_account') {
    return {
      state: createInitialState(),
      messages: [msg('accountOpening', { name: customer.name })],
      effects: [
        {
          type: 'open_customer',
          draft: { customerId: customer.id, customerName: customer.name },
        },
      ],
    }
  }
  if (draft.query === 'reminder') {
    return {
      state: createInitialState(),
      messages: [msg('reminderSet', { name: customer.name, amount: customer.balance })],
      // The UI turns this into a polite wa.me message in the customer's language.
      effects: [
        {
          type: 'remind',
          draft: {
            customerId: customer.id,
            customerName: customer.name,
            phone: customer.phone || '',
            amount: customer.balance,
          },
        },
      ],
    }
  }
  return {
    state: createInitialState(),
    messages: [msg('balanceIs', { name: customer.name, amount: customer.balance })],
    effects: [],
  }
}

/** @returns {StepResult} */
function withCustomer(draft, customer, _ctx) {
  if (draft.kind === 'query') return queryAnswer(draft, customer, _ctx)
  return route(bindCustomer(draft, customer), [])
}

/** @returns {StepResult} */
function topDues(customers) {
  const top = (customers || [])
    .filter((customer) => customer && customer.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 3)

  if (!top.length) {
    return { state: createInitialState(), messages: [msg('topDuesEmpty')], effects: [] }
  }
  const list = top.map((customer) => `${customer.name} ${customer.balance}`).join('; ')
  return { state: createInitialState(), messages: [msg('topDuesSpoken', { list })], effects: [] }
}

/** @returns {StepResult} */
function todayReport(totals) {
  const summary = totals || EMPTY_TOTALS
  return {
    state: createInitialState(),
    messages: [
      msg('todayTotalSpoken', {
        amount: summary.total,
        cash: summary.cash,
        upi: summary.upi,
        credit: summary.credit,
      }),
    ],
    effects: [],
  }
}

/**
 * Interpret a transcript in the idle state: a new sale, a question or a command.
 * @returns {StepResult}
 */
function handleUtterance(text, ctx, llmReading) {
  const customers = ctx.customers || []
  const parsed = llmReading
    ? adoptLlmParse(text, llmReading, customers)
    : parseTranscript(text, customers, { aliases: ctx.aliases })

  switch (parsed.intent) {
    case 'sale':
      return route(saleDraft(parsed), [])

    case 'payment':
      return route(paymentDraft(parsed), [])

    case 'check_balance': {
      if (parsed.customerId) {
        const customer = customers.find((entry) => entry.id === parsed.customerId)
        if (customer) {
          return {
            state: createInitialState(),
            messages: [msg('balanceIs', { name: customer.name, amount: customer.balance })],
            effects: [],
          }
        }
      }
      if (parsed.customerCandidates.length > 1) {
        return {
          state: {
            name: 'choose_customer',
            draft: { kind: 'query', query: 'check_balance', candidates: parsed.customerCandidates },
            candidates: parsed.customerCandidates,
          },
          messages: [
            msg('whichCustomer', {
              names: parsed.customerCandidates
                .slice(0, 2)
                .map((entry) => entry.name)
                .join(' or '),
            }),
          ],
          effects: [],
        }
      }
      return {
        state: {
          name: 'ask_customer',
          draft: {
            kind: 'query',
            query: 'check_balance',
            customerId: null,
            customerName: null,
            newCustomerName: null,
            candidates: [],
          },
        },
        messages: [msg('whoseAccount')],
        effects: [],
      }
    }

    case 'top_dues':
      return topDues(customers)

    case 'today_total':
      return todayReport(ctx.totals)

    case 'open_account': {
      const customer = customers.find((entry) => entry.id === parsed.customerId)
      if (customer) {
        return {
          state: createInitialState(),
          messages: [msg('accountOpening', { name: customer.name })],
          effects: [
            {
              type: 'open_customer',
              draft: { customerId: customer.id, customerName: customer.name },
            },
          ],
        }
      }
      if (parsed.customerCandidates.length > 1) {
        return {
          state: {
            name: 'choose_customer',
            draft: { kind: 'query', query: 'open_account', candidates: parsed.customerCandidates },
            candidates: parsed.customerCandidates,
          },
          messages: [
            msg('whichCustomer', {
              names: parsed.customerCandidates
                .slice(0, 2)
                .map((entry) => entry.name)
                .join(' or '),
            }),
          ],
          effects: [],
        }
      }
      return {
        state: {
          name: 'ask_customer',
          draft: {
            kind: 'query',
            query: 'open_account',
            customerId: null,
            customerName: null,
            newCustomerName: null,
            candidates: [],
          },
        },
        messages: [msg('whoseAccount')],
        effects: [],
      }
    }

    case 'reminder': {
      const customer = customers.find((entry) => entry.id === parsed.customerId)
      if (customer) {
        return {
          state: createInitialState(),
          messages: [msg('reminderSet', { name: customer.name, amount: customer.balance })],
          effects: [
            {
              type: 'remind',
              draft: {
                customerId: customer.id,
                customerName: customer.name,
                phone: customer.phone || '',
                amount: customer.balance,
              },
            },
          ],
        }
      }
      return {
        state: {
          name: 'ask_customer',
          draft: {
            kind: 'query',
            query: 'reminder',
            customerId: null,
            customerName: null,
            newCustomerName: null,
            candidates: [],
          },
        },
        messages: [msg('whoseAccount')],
        effects: [],
      }
    }

    case 'delete_last':
      return {
        state: { name: 'confirm_delete_last' },
        messages: [msg('confirmDeleteLast')],
        effects: [],
      }

    case 'bulk_delete':
      // There is no bulk delete anywhere in the app; never silently fall back
      // to deleting the last entry, which would look like it had worked.
      return {
        state: createInitialState(),
        messages: [msg('noBulkDelete')],
        effects: [],
      }

    default:
      return { state: createInitialState(), messages: [msg('notUnderstood')], effects: [] }
  }
}

/** Yes on a confirmation: gate big amounts behind a second haan. */
function confirmYes(state) {
  const draft = state.draft
  if (!draft || draft.kind === 'query') return cancelled()

  if (state.gate) {
    return {
      state: { ...state, name: 'double_confirm', gate: false, noCount: 0 },
      messages: [msg('bigAmountConfirm', { amount: draft.amount || 0 })],
      effects: [],
    }
  }

  return {
    state: { name: 'saving', draft },
    messages: [],
    effects: [
      draft.kind === 'payment' ? { type: 'save_payment', draft } : { type: 'save_sale', draft },
    ],
  }
}

/** No on a confirmation: ask once, then open the editable card. */
function confirmNo(state) {
  const draft = state.draft
  if (!draft || draft.kind === 'query') return cancelled()
  const noCount = (state.noCount || 0) + 1

  if (noCount >= 2) {
    return {
      state: { name: 'edit_sale', draft, noCount },
      messages: [msg('editHint')],
      effects: [],
    }
  }

  return {
    state: {
      ...state,
      name: draft.kind === 'payment' ? 'confirm_payment' : 'confirm_sale',
      noCount,
    },
    messages: [msg('askCorrection')],
    effects: [],
  }
}

/**
 * Advance the conversation one step.
 *
 * @param {State} state
 * @param {{type: string, text?: string, id?: string, patch?: object, field?: string, value?: any}} event
 * @param {Context} [ctx]
 * @returns {StepResult}
 */
export function step(state, event, ctx = {}) {
  const text = typeof event.text === 'string' ? event.text : ''
  const norm = normaliseTranscript(text)

  if (event.type === 'cancel') return cancelled()
  if (event.type === 'saved') return { state: createInitialState(), messages: [], effects: [] }
  if (event.type === 'failed') {
    return { state: createInitialState(), messages: [msg('notUnderstood')], effects: [] }
  }

  // Nothing was heard, or the recogniser was not sure enough to act on it.
  // Two unclear turns in a row and the dialogue stops asking for the mic and
  // opens the text box instead: voice must never be a dead end.
  if (event.type === 'unclear') {
    const failures = (state.failures || 0) + 1
    if (failures >= 2) {
      return {
        state: createInitialState(),
        messages: [msg('typeEscalated')],
        effects: [{ type: 'open_typing' }],
      }
    }
    return { state: { ...state, failures }, messages: [msg('heardWrong')], effects: [] }
  }

  // A clear turn wipes the streak so two unrelated stumbles do not escalate.
  if (event.type === 'utterance') state = { ...state, failures: 0 }

  if (state.name === 'saving') return { state, messages: [], effects: [] }

  const result = advance(state, event, ctx, norm, text)
  // A clear turn always reports a clean streak, whatever branch answered.
  return event.type === 'utterance'
    ? { ...result, state: { ...result.state, failures: 0 } }
    : result
}

/* ------------------------------------------------------------------ */
/* The live bill                                                       */
/*                                                                     */
/* A bill is a draft. These turns change the draft (and the price list) */
/* and read the change back; nothing here writes a sale or a balance.   */
/* "Bill done" becomes an ordinary sale draft, so the existing          */
/* read-back, spoken yes and the over-₹5,000 double confirm still gate  */
/* the one Dexie transaction.                                          */
/* ------------------------------------------------------------------ */

/** The saved price for an item, from the phone's price list. */
function lookupProduct(ctx, name) {
  if (typeof ctx.priceOf !== 'function' || !name) return null
  const row = ctx.priceOf(name)
  if (!row || !row.unit || !Number.isFinite(Number(row.unitPrice))) return null
  return row
}

/**
 * A price said for grams is really a per-kilo price: "250 grams for 40" is
 * ₹160 a kilo.
 */
function normalisePrice(unit, qty, price) {
  const amount = Math.round(Number(price))
  if ((unit === 'g' || unit === 'ml') && Number(qty) > 0) {
    const bigUnit = unit === 'g' ? 'kg' : 'litre'
    return { priceUnit: bigUnit, unitPrice: Math.round(amount / (Number(qty) / 1000)) }
  }
  return { priceUnit: unit, unitPrice: amount }
}

function addedMessage(item) {
  return msg('billAdded', {
    item: item.label,
    qty: formatQty(item.qty),
    unit: item.unit,
    amount: item.lineTotal,
  })
}

function billResult(bill, messages, effects = []) {
  return { state: { name: 'idle' }, bill, messages, effects }
}

/** "Ramesh ka bill": open the draft, naming the customer if he was said. */
function startBillFlow(text, ctx) {
  const customers = ctx.customers || []
  const parsed = parseTranscript(text, customers, { aliases: ctx.aliases })
  const customer = customers.find((entry) => entry.id === parsed.customerId) || null
  const base = ctx.bill ? { ...ctx.bill } : createBill()
  const bill = {
    ...base,
    customerId: customer ? customer.id : base.customerId,
    customerName: customer ? customer.name : base.customerName,
    updatedAt: Date.now(),
  }
  const messages = customer
    ? [msg('billStarted', { name: customer.name })]
    : [msg('billStartedNoName')]
  return billResult(bill, messages, [{ type: 'bill_save', bill }])
}

/** Add a spoken line, saving a first price and asking before changing one. */
function applyBillAdd(parsed, ctx) {
  const bill = ctx.bill || createBill()
  const product = lookupProduct(ctx, parsed.name)
  const qty = parsed.qty && parsed.qty > 0 ? parsed.qty : 1
  let unit = parsed.unit || (product ? product.unit : 'kg')
  if (product && !canConvert(unit, product.unit)) unit = product.unit

  if (parsed.price === null || parsed.price === undefined) {
    if (!product) {
      return {
        state: {
          name: 'bill_ask_price',
          bill,
          pending: { name: parsed.name, label: parsed.label, qty, unit },
        },
        messages: [msg('askPrice', { item: parsed.label, unit })],
        effects: ctx.bill ? [] : [{ type: 'bill_save', bill }],
      }
    }
    // A repeat of an item already on the bill (no new price spoken) sets
    // that line's quantity: "1 kg sugar 40" then "2 kilos sugar" is one
    // ₹80 sugar line, not a second one. The saved price still does all the
    // pricing, so no confirmation is needed.
    const onBill = (bill.items || []).some((item) => item.name === parsed.name)
    if (onBill) {
      const changed = changeLine(bill, parsed.name, { qty, unit })
      if (changed.item) {
        return billResult(
          changed.bill,
          [addedMessage(changed.item)],
          [{ type: 'bill_save', bill: changed.bill }],
        )
      }
    }
    // A saved price is used straight away, with no confirmation.
    const added = addLine(bill, {
      name: parsed.name,
      label: parsed.label,
      qty,
      unit,
      unitPrice: product.unitPrice,
      priceUnit: product.unit,
    })
    if (!added) return billResult(bill, [msg('askPrice', { item: parsed.label, unit })])
    return billResult(
      added.bill,
      [addedMessage(added.item)],
      [{ type: 'bill_save', bill: added.bill }],
    )
  }

  const spoken = normalisePrice(unit, qty, parsed.price)
  const sameTotal =
    product &&
    canConvert(unit, product.unit) &&
    addLine(bill, {
      name: parsed.name,
      label: parsed.label,
      qty,
      unit,
      unitPrice: product.unitPrice,
      priceUnit: product.unit,
    })?.item.lineTotal ===
      addLine(bill, {
        name: parsed.name,
        label: parsed.label,
        qty,
        unit,
        unitPrice: spoken.unitPrice,
        priceUnit: spoken.priceUnit,
      })?.item.lineTotal

  if (product && !sameTotal) {
    // Ask once before touching the price list.
    return {
      state: {
        name: 'bill_price_confirm',
        bill,
        pending: {
          name: parsed.name,
          label: parsed.label,
          qty,
          unit,
          newPrice: spoken.unitPrice,
          priceUnit: spoken.priceUnit,
        },
      },
      messages: [
        msg('confirmPriceUpdate', {
          item: parsed.label,
          price: spoken.unitPrice,
          unit: spoken.priceUnit,
        }),
      ],
      effects: [],
    }
  }

  const added = addLine(bill, {
    name: parsed.name,
    label: parsed.label,
    qty,
    unit,
    unitPrice: sameTotal ? product.unitPrice : spoken.unitPrice,
    priceUnit: sameTotal ? product.unit : spoken.priceUnit,
  })
  if (!added) return billResult(bill, [msg('askPrice', { item: parsed.label, unit })])
  const effects = [{ type: 'bill_save', bill: added.bill }]
  if (!product) {
    effects.push({
      type: 'price_save',
      name: parsed.name,
      unit: spoken.priceUnit,
      unitPrice: spoken.unitPrice,
    })
  }
  return billResult(added.bill, [addedMessage(added.item)], effects)
}

/** "Bill done": the draft becomes a sale draft, so the normal confirm runs. */
function finishBillFlow(bill, ctx, spokenType) {
  if (billIsEmpty(bill)) return billResult(bill, [msg('billEmptyMsg')])
  const totals = totalsOf(bill)
  const type = spokenType || bill.type || null
  const draft = {
    kind: 'sale',
    customerId: bill.customerId || null,
    customerName: bill.customerName || null,
    newCustomer: false,
    newCustomerName: null,
    amount: totals.total,
    type: type || 'credit',
    typeExplicit: Boolean(type),
    items: bill.items,
    rawTranscript: bill.items.map(describeItem).join(', '),
    candidates: [],
    assembled: true,
    source: 'rules',
    billItems: bill.items,
    subtotal: totals.subtotal,
    discount: totals.discount,
    billId: bill.id,
  }
  return route(draft)
}

/**
 * Read one utterance as a bill phrase, when a bill is open (or the words
 * themselves name a unit). Returns null when this is not a bill turn.
 */
function handleBillTurn(text, ctx) {
  const parsed = parseBillUtterance(text)
  if (!parsed) return null
  return handleBillParsed(parsed, ctx, text)
}

/**
 * Apply one parsed bill phrase. A bill owns the shopkeeper's words only while
 * it is open; the one exception is "Ramesh ka bill", which is how a bill
 * starts. Without an open bill a plain one-sentence sale ("2 kilo sugar 40
 * rupees") keeps the normal ledger parser.
 */
function handleBillParsed(parsed, ctx, text = '') {
  const bill = ctx.bill || null
  if (!bill && parsed.kind !== 'bill_start') return null

  switch (parsed.kind) {
    case 'bill_start':
      return startBillFlow(text, ctx)

    case 'bill_add':
      return applyBillAdd(parsed, ctx)

    case 'bill_remove': {
      const result = removeLine(bill, parsed.name)
      if (!result.removed) return billResult(bill, [msg('noSuchItem', { item: parsed.label })])
      return billResult(
        result.bill,
        [msg('billRemoved', { item: parsed.label })],
        [{ type: 'bill_save', bill: result.bill }],
      )
    }

    case 'bill_change': {
      const result = changeLine(bill, parsed.name, { qty: parsed.qty, unit: parsed.unit })
      if (!result.item) return billResult(bill, [msg('noSuchItem', { item: parsed.label })])
      return billResult(
        result.bill,
        [
          msg('billChanged', {
            item: result.item.label,
            qty: formatQty(result.item.qty),
            unit: result.item.unit,
            amount: result.item.lineTotal,
          }),
        ],
        [{ type: 'bill_save', bill: result.bill }],
      )
    }

    case 'bill_undo': {
      const result = undoLine(bill)
      if (!result.removed) return billResult(bill, [msg('billEmptyMsg')])
      return billResult(
        result.bill,
        [msg('billUndone')],
        [{ type: 'bill_save', bill: result.bill }],
      )
    }

    case 'bill_discount': {
      const next = setDiscount(bill, parsed.discountKind, parsed.value)
      const totals = totalsOf(next)
      return billResult(
        next,
        [msg('billDiscount', { amount: totals.discount, total: totals.total })],
        [{ type: 'bill_save', bill: next }],
      )
    }

    case 'bill_finish':
      return finishBillFlow(bill, ctx, parsed.type)

    default:
      return null
  }
}

/** The state-specific half of `step`, after the shared event handling. */
function advance(state, event, ctx, norm, text) {
  const customers = ctx.customers || []

  switch (state.name) {
    case 'idle': {
      // A validated AI bill proposal already arrives parsed (relay/src/tools.js
      // checked every field); it goes through the same bill rules.
      if (event.type === 'bill' && event.parsed) {
        return (
          handleBillParsed(event.parsed, ctx, event.text || '') || {
            state,
            messages: [],
            effects: [],
          }
        )
      }
      if (event.type !== 'utterance' || !norm) return { state, messages: [], effects: [] }
      // The bill's own phrases come first, so a unit or a price is never
      // mistaken for a sale amount. Ordinary sales keep their parser.
      const billTurn = handleBillTurn(text, ctx)
      if (billTurn) return billTurn
      // `parsed` is only ever supplied by the optional AI fallback, and even
      // then it has to pass through read-back and a spoken confirmation.
      return handleUtterance(text, ctx, event.parsed)
    }

    case 'bill_ask_price': {
      const pending = state.pending
      if (!pending) return { state: createInitialState(), messages: [], effects: [] }
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }
      const price = parseBillPrice(norm)
      if (price === null) {
        return {
          state,
          messages: [msg('askPrice', { item: pending.label, unit: pending.unit })],
          effects: [],
        }
      }
      const spoken = normalisePrice(pending.unit, pending.qty, price)
      const added = addLine(state.bill, {
        name: pending.name,
        label: pending.label,
        qty: pending.qty,
        unit: pending.unit,
        unitPrice: spoken.unitPrice,
        priceUnit: spoken.priceUnit,
      })
      if (!added)
        return {
          state,
          messages: [msg('askPrice', { item: pending.label, unit: pending.unit })],
          effects: [],
        }
      return {
        state: createInitialState(),
        messages: [addedMessage(added.item)],
        effects: [
          { type: 'bill_save', bill: added.bill },
          {
            type: 'price_save',
            name: pending.name,
            unit: spoken.priceUnit,
            unitPrice: spoken.unitPrice,
          },
        ],
      }
    }

    case 'bill_price_confirm': {
      const pending = state.pending
      if (!pending) return { state: createInitialState(), messages: [], effects: [] }
      const yes = event.type === 'yes' || (event.type === 'utterance' && parseYesNo(norm) === true)
      const no = event.type === 'no' || (event.type === 'utterance' && parseYesNo(norm) === false)
      if (!yes && !no) {
        return {
          state,
          messages: [
            msg('confirmPriceUpdate', {
              item: pending.label,
              price: pending.newPrice,
              unit: pending.priceUnit,
            }),
            msg('sayYesNo'),
          ],
          effects: [],
        }
      }
      if (no)
        return { state: createInitialState(), messages: [msg('priceNotChanged')], effects: [] }

      const added = addLine(state.bill, {
        name: pending.name,
        label: pending.label,
        qty: pending.qty,
        unit: pending.unit,
        unitPrice: pending.newPrice,
        priceUnit: pending.priceUnit,
      })
      if (!added)
        return { state: createInitialState(), messages: [msg('priceNotChanged')], effects: [] }
      const repriced = repriceLines(added.bill, pending.name, {
        unitPrice: pending.newPrice,
        priceUnit: pending.priceUnit,
      })
      return {
        state: createInitialState(),
        messages: [addedMessage(added.item)],
        effects: [
          { type: 'bill_save', bill: repriced },
          {
            type: 'price_save',
            name: pending.name,
            unit: pending.priceUnit,
            unitPrice: pending.newPrice,
          },
        ],
      }
    }

    case 'confirm_sale':
    case 'confirm_payment': {
      if (event.type === 'yes') return confirmYes(state)
      if (event.type === 'no') return confirmNo(state)
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }

      const answer = parseYesNo(norm)
      if (answer === true) return confirmYes(state)
      if (answer === false) return confirmNo(state)

      const correction = parseCorrection(norm, customers, { aliases: ctx.aliases })
      if (correction) {
        return confirm(applyCorrection(state.draft, correction), [])
      }

      const parsed = parseTranscript(norm, customers, { aliases: ctx.aliases })
      if (parsed.intent === 'sale' && parsed.amount) {
        return route(saleDraft(parsed, true), [])
      }
      if (parsed.intent === 'payment' && parsed.amount) {
        return route(paymentDraft(parsed), [])
      }
      return { state, messages: [msg('sayYesNo')], effects: [] }
    }

    case 'double_confirm': {
      if (event.type === 'yes') return confirmYes({ ...state, gate: false })
      if (event.type === 'no') return cancelled()
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }
      const answer = parseYesNo(norm)
      if (answer === true) return confirmYes({ ...state, gate: false })
      if (answer === false) return cancelled()
      return { state, messages: [msg('sayYesNo')], effects: [] }
    }

    case 'confirm_delete_last': {
      if (event.type === 'yes') {
        return { state: { name: 'saving' }, messages: [], effects: [{ type: 'delete_last' }] }
      }
      if (event.type === 'no') return cancelled()
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }
      const answer = parseYesNo(norm)
      if (answer === true) {
        return { state: { name: 'saving' }, messages: [], effects: [{ type: 'delete_last' }] }
      }
      if (answer === false) return cancelled()
      return { state, messages: [msg('sayYesNo')], effects: [] }
    }

    case 'choose_customer': {
      const candidates = state.candidates || []
      if (event.type === 'pick_customer') {
        const customer = candidates.find((entry) => entry.id === event.id)
        return customer
          ? withCustomer(state.draft, customer, ctx)
          : { state, messages: [], effects: [] }
      }
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }

      const parsed = parseTranscript(norm, customers, { aliases: ctx.aliases })
      if (parsed.customerId) {
        const customer = customers.find((entry) => entry.id === parsed.customerId)
        if (customer) return withCustomer(state.draft, customer, ctx)
      }
      const ordinal = /^(1|first|pehla|pehli|modati|మొదటి|पहला)/.test(norm)
        ? 0
        : /^(2|second|dusra|dusri|rendava|రెండవ|दूसरा)/.test(norm)
          ? 1
          : -1
      if (ordinal >= 0 && candidates[ordinal]) {
        return withCustomer(state.draft, candidates[ordinal], ctx)
      }
      return {
        state,
        messages: [
          msg('whichCustomer', {
            names: candidates
              .slice(0, 2)
              .map((entry) => entry.name)
              .join(' or '),
          }),
        ],
        effects: [],
      }
    }

    case 'new_customer': {
      const draft = state.draft
      if (draft.kind === 'query') return cancelled()
      if (event.type === 'yes') {
        const accepted = {
          ...draft,
          newCustomer: true,
          customerName: draft.newCustomerName,
          newCustomerName: null,
          customerId: null,
          assembled: true,
        }
        return route(accepted, [])
      }
      if (event.type === 'no') {
        return {
          state: { name: 'ask_customer', draft: { ...draft, newCustomerName: null } },
          messages: [msg('notNewCustomer')],
          effects: [],
        }
      }
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }
      const answer = parseYesNo(norm)
      if (answer === true) return step(state, { type: 'yes' }, ctx)
      if (answer === false) return step(state, { type: 'no' }, ctx)
      return { state, messages: [msg('sayYesNo')], effects: [] }
    }

    case 'ask_customer': {
      const draft = state.draft
      if (event.type === 'pick_customer') {
        const customer = customers.find((entry) => entry.id === event.id)
        return customer ? withCustomer(draft, customer, ctx) : { state, messages: [], effects: [] }
      }
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }

      const parsed = parseTranscript(norm, customers, { aliases: ctx.aliases })
      if (parsed.customerId) {
        const customer = customers.find((entry) => entry.id === parsed.customerId)
        if (customer) return withCustomer(draft, customer, ctx)
      }
      if (parsed.customerCandidates.length > 1) {
        return {
          state: { name: 'choose_customer', draft, candidates: parsed.customerCandidates },
          messages: [
            msg('whichCustomer', {
              names: parsed.customerCandidates
                .slice(0, 2)
                .map((entry) => entry.name)
                .join(' or '),
            }),
          ],
          effects: [],
        }
      }
      if (parsed.newCustomerName) {
        const named = { ...draft, newCustomerName: parsed.newCustomerName }
        return {
          state: { name: 'new_customer', draft: named },
          messages: [msg('newCustomerQuestion', { name: parsed.newCustomerName })],
          effects: [],
        }
      }
      return { state, messages: [msg('whoseAccount')], effects: [] }
    }

    case 'ask_amount': {
      const draft = state.draft
      if (draft.kind === 'query') return cancelled()
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }

      const range = extractAmount(norm)
      const type = detectType(norm)
      if (range && range.amount > 0) {
        return route(
          {
            ...draft,
            amount: range.amount,
            type: type || draft.type,
            typeExplicit: draft.typeExplicit || Boolean(type),
            assembled: true,
          },
          [],
        )
      }
      if (type) {
        return {
          state: { ...state, draft: { ...draft, type, typeExplicit: true } },
          messages: [msg('howMuch')],
          effects: [],
        }
      }
      return { state, messages: [msg('howMuch')], effects: [] }
    }

    case 'ask_type': {
      const draft = state.draft
      if (draft.kind === 'query') return cancelled()
      if (event.type === 'utterance') {
        const type = detectType(norm)
        if (type) {
          return confirm({ ...draft, type, typeExplicit: true, assembled: true }, [])
        }
      }
      return { state, messages: [msg('whichType')], effects: [] }
    }

    case 'edit_sale': {
      const draft = state.draft
      if (draft.kind === 'query') return cancelled()

      if (event.type === 'edit_draft' && event.patch) {
        return {
          state: { ...state, draft: { ...draft, ...event.patch } },
          messages: [],
          effects: [],
        }
      }
      if (event.type === 'edit_field') {
        const patch =
          event.field === 'customer'
            ? { customerId: event.value.id, customerName: event.value.name, candidates: [] }
            : { [String(event.field)]: event.value }
        return { state: { ...state, draft: { ...draft, ...patch } }, messages: [], effects: [] }
      }
      if (event.type === 'yes') {
        return {
          state: { name: 'saving', draft },
          messages: [],
          effects: [
            draft.kind === 'payment'
              ? { type: 'save_payment', draft }
              : { type: 'save_sale', draft },
          ],
        }
      }
      if (event.type === 'no') return cancelled()
      if (event.type !== 'utterance') return { state, messages: [], effects: [] }

      if (/^(save|సేవ్|सेव)/.test(norm)) return step(state, { type: 'yes' }, ctx)
      const answer = parseYesNo(norm)
      if (answer === true) return step(state, { type: 'yes' }, ctx)
      if (answer === false) return cancelled()

      const correction = parseCorrection(norm, customers, { aliases: ctx.aliases })
      if (correction) return confirm(applyCorrection(draft, correction), [])
      return { state, messages: [msg('editHint')], effects: [] }
    }

    default:
      return { state, messages: [], effects: [] }
  }
}

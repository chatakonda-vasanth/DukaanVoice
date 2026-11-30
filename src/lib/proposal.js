/**
 * AI proposals → the existing conversation machine.
 *
 * A relay proposal never becomes a database write here. It is turned into the
 * same `{type:'utterance', parsed}` event the optional text AI already uses, so
 * the shopkeeper sees the normal read-back and must say yes (twice above
 * ₹5,000) before `step()` emits a save effect.
 */

import { READ_ONLY_TOOLS, validateToolCall } from '../../relay/src/tools.js'
import { billItemKey } from './bill'
import { step } from './conversation'

/** The bill tools the AI may propose; each becomes one parsed bill phrase. */
export const BILL_TOOLS = new Set([
  'add_bill_item',
  'set_price',
  'apply_discount',
  'remove_item',
  'finish_bill',
])

/**
 * A validated bill tool call → the same shape `parseBillUtterance` returns.
 * The conversation's bill rules then price, ask and re-read exactly as they
 * do for speech; nothing here writes a sale.
 */
export function billParsedFromProposal(name, args) {
  if (!BILL_TOOLS.has(name)) return null
  if (name === 'add_bill_item' || name === 'set_price') {
    return {
      kind: 'bill_add',
      name: billItemKey(args.item_name),
      label: args.item_name,
      qty: name === 'add_bill_item' ? args.qty : null,
      unit: args.unit || null,
      price: args.price ?? null,
    }
  }
  if (name === 'apply_discount') {
    return { kind: 'bill_discount', discountKind: args.kind, value: args.value }
  }
  if (name === 'remove_item') {
    return {
      kind: 'bill_remove',
      name: billItemKey(args.item_name),
      label: args.item_name,
    }
  }
  return { kind: 'bill_finish', type: args.type || null }
}

/** Exact, case-insensitive name match; ambiguous names stay unresolved. */
export function findCustomer(customers, name) {
  const wanted = String(name || '')
    .trim()
    .toLowerCase()
  if (!wanted) return null
  const matches = (customers || []).filter(
    (customer) =>
      customer &&
      String(customer.name || '')
        .trim()
        .toLowerCase() === wanted,
  )
  return matches.length === 1 ? matches[0] : null
}

/**
 * Build the conversation event for one validated write proposal.
 *
 * @returns {null | {type: 'utterance', text: string, parsed: object}}
 */
export function proposalToEvent(proposal, customers = []) {
  const checked = validateToolCall(proposal && proposal.name, proposal && proposal.args)
  if (!checked.ok) return null
  const { name, args } = checked.call

  if (BILL_TOOLS.has(name)) {
    const parsed = billParsedFromProposal(name, args)
    return parsed ? { type: 'bill', text: `[ai] ${name}`, parsed } : null
  }

  const customer = findCustomer(customers, args.customer_name)
  const text = `[ai] ${args.customer_name || ''} ${args.amount || ''}`.trim()

  const base = {
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : null,
    customerCandidates: [],
    newCustomerName: null,
    amount: args.amount || null,
    items: args.items || [],
    rawTranscript: text,
    confidence: 1,
    source: 'llm',
  }

  switch (name) {
    case 'add_sale':
      return {
        type: 'utterance',
        text,
        parsed: { ...base, intent: 'sale', type: args.type, typeExplicit: true },
      }
    case 'record_payment':
      return {
        type: 'utterance',
        text,
        parsed: { ...base, intent: 'payment', type: 'cash', typeExplicit: true },
      }
    case 'send_reminder':
      return {
        type: 'utterance',
        text,
        parsed: { ...base, intent: 'reminder' },
      }
    case 'delete_last':
      return {
        type: 'utterance',
        text: '[ai] delete last',
        parsed: { ...base, intent: 'delete_last' },
      }
    default:
      return null
  }
}

/** Apply a proposal to the machine state. Pure: no effects are executed here. */
export function applyProposal(state, proposal, ctx = {}) {
  const event = proposalToEvent(proposal, ctx.customers || [])
  if (!event) return null
  return step(state, event, ctx)
}

/**
 * Run a read-only tool against the phone's ledger.
 *
 * @param {string} name
 * @param {object} args
 * @param {{loadCustomers: Function, loadTotals: Function, loadTopDues: Function}} loaders
 */
export async function runReadTool(name, args, loaders = {}) {
  const checked = validateToolCall(name, args)
  if (!checked.ok || !READ_ONLY_TOOLS.has(name)) return { error: 'invalid_tool' }

  if (name === 'get_balance') {
    const customers = await loaders.loadCustomers()
    const customer = findCustomer(customers, checked.call.args.customer_name)
    if (!customer) return { found: false, name: checked.call.args.customer_name }
    return { found: true, name: customer.name, balance: customer.balance }
  }

  if (name === 'daily_summary') {
    const totals = await loaders.loadTotals()
    return {
      total: totals.total,
      cash: totals.cash,
      upi: totals.upi,
      credit: totals.credit,
      count: totals.count,
    }
  }

  if (name === 'top_dues') {
    const rows = await loaders.loadTopDues()
    return {
      customers: (rows || []).map((row) => ({ name: row.name, balance: row.balance })),
    }
  }

  return { error: 'unsupported_tool' }
}

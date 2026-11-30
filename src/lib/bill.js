/**
 * The live bill: a draft the shopkeeper builds by speaking.
 *
 * Everything here is pure and integer-first. Money is whole rupees; a line
 * total is `unitPrice × qty`, where the quantity is converted to the unit the
 * price is quoted in (a saved price is "₹40 per kilo", so 250 g costs ₹10).
 * The only division happens once, rounded by `rupees()`, so no fractional
 * rupee ever reaches a bill, a total or IndexedDB.
 *
 * A bill does nothing to balances until it is confirmed: `saveSale()` writes
 * the finished bill and the agreed balance change in one Dexie transaction.
 */

/** Units the shop sells in. `g`/`ml` are the small units of `kg`/`litre`. */
export const UNITS = ['kg', 'g', 'litre', 'ml', 'piece', 'packet']

/** How many of the family's smallest unit one of these is. */
export const UNIT_SCALE = { kg: 1000, g: 1, litre: 1000, ml: 1, piece: 1, packet: 1 }

export const UNIT_FAMILY = {
  kg: 'mass',
  g: 'mass',
  litre: 'volume',
  ml: 'volume',
  piece: 'count',
  packet: 'count',
}

/** The unit a price is assumed to be quoted in when nothing was said. */
export const DEFAULT_UNIT = 'kg'

export function unitFamily(unit) {
  return UNIT_FAMILY[unit] || null
}

/** Can a quantity in `from` be priced by a price quoted per `to`? */
export function canConvert(from, to) {
  const family = unitFamily(from)
  return Boolean(family) && family === unitFamily(to)
}

/** Convert a quantity between units of the same family; null when impossible. */
export function convertQty(qty, from, to) {
  const value = Number(qty)
  if (!Number.isFinite(value) || value <= 0) return null
  if (!canConvert(from, to)) return null
  if (from === to) return value
  return (value * UNIT_SCALE[from]) / UNIT_SCALE[to]
}

/**
 * The same gate db.js uses for money: a finite, non-negative number of rupees,
 * rounded once to a whole rupee. Line totals must pass through here.
 */
export function rupees(value) {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) return null
  return Math.round(amount)
}

/**
 * One line's total in whole rupees.
 *
 * @param {{qty: number, unit: string, unitPrice: number, priceUnit?: string}} line
 * @returns {number|null} null when the quantity or units make no sense
 */
export function lineTotal({ qty, unit, unitPrice, priceUnit = unit }) {
  const price = Number(unitPrice)
  if (!Number.isFinite(price) || price < 0) return null
  const qtyMilli = Math.round(Number(qty) * 1000)
  if (!Number.isFinite(qtyMilli) || qtyMilli <= 0) return null
  if (!canConvert(unit, priceUnit)) return null
  const numerator = price * qtyMilli * UNIT_SCALE[unit]
  const denominator = 1000 * UNIT_SCALE[priceUnit]
  return rupees(numerator / denominator)
}

/** "½", "¼", "2" … for the quantity column; never a long decimal. */
export function formatQty(qty) {
  const value = Number(qty)
  if (!Number.isFinite(value) || value <= 0) return ''
  if (Number.isInteger(value)) return String(value)
  const fractions = { 0.25: '¼', 0.5: '½', 0.75: '¾' }
  const key = Math.round(value * 100) / 100
  if (fractions[key]) return fractions[key]
  return String(Math.round(value * 1000) / 1000)
}

export function newBillId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `bill-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** A new, empty bill — optionally for a customer already named. */
export function createBill({ customerId = null, customerName = null, type = null } = {}) {
  return {
    id: newBillId(),
    customerId,
    customerName,
    items: [],
    discount: { kind: 'rupees', value: 0 },
    type: type || null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
}

/** Canonical item key: the lexicon's English word, lowercase. */
export function billItemKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
}

function touch(bill) {
  return { ...bill, updatedAt: Date.now() }
}

/**
 * Append one line. Two lines of the same item stay separate, so "remove" and
 * "undo" always act on exactly what was said.
 *
 * @returns {{bill: object, item: object}|null}
 */
export function addLine(bill, { name, label, qty, unit, unitPrice, priceUnit = unit }) {
  const total = lineTotal({ qty, unit, unitPrice, priceUnit })
  if (total === null) return null
  const item = {
    id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: billItemKey(name),
    label: String(label || name || '').trim() || billItemKey(name),
    qty: Number(qty),
    unit,
    unitPrice: Math.round(Number(unitPrice)),
    priceUnit,
    lineTotal: total,
  }
  return { bill: touch({ ...bill, items: [...bill.items, item] }), item }
}

/** Remove every line of one item; the removed count is what was read back. */
export function removeLine(bill, name) {
  const key = billItemKey(name)
  const kept = bill.items.filter((item) => item.name !== key)
  return { bill: touch({ ...bill, items: kept }), removed: bill.items.length - kept.length }
}

/** Change the quantity/unit of the most recent line of one item. */
export function changeLine(bill, name, { qty, unit }) {
  const key = billItemKey(name)
  let index = -1
  bill.items.forEach((item, i) => {
    if (item.name === key) index = i
  })
  if (index === -1) return { bill, item: null }
  const current = bill.items[index]
  const nextUnit = unit || current.unit
  const total = lineTotal({
    qty,
    unit: nextUnit,
    unitPrice: current.unitPrice,
    priceUnit: current.priceUnit,
  })
  if (total === null) return { bill, item: null }
  const item = { ...current, qty: Number(qty), unit: nextUnit, lineTotal: total }
  const items = [...bill.items]
  items[index] = item
  return { bill: touch({ ...bill, items }), item }
}

/** Drop the last line. */
export function undoLine(bill) {
  if (!bill.items.length) return { bill, removed: null }
  const removed = bill.items[bill.items.length - 1]
  return { bill: touch({ ...bill, items: bill.items.slice(0, -1) }), removed }
}

/** Re-price every line of an item after its saved price changed. */
export function repriceLines(bill, name, { unitPrice, priceUnit }) {
  const key = billItemKey(name)
  const items = bill.items.map((item) => {
    if (item.name !== key) return item
    const total = lineTotal({
      qty: item.qty,
      unit: item.unit,
      unitPrice,
      priceUnit: priceUnit || item.priceUnit,
    })
    if (total === null) return item
    return {
      ...item,
      unitPrice: Math.round(Number(unitPrice)),
      priceUnit: priceUnit || item.priceUnit,
      lineTotal: total,
    }
  })
  return touch({ ...bill, items })
}

export function setDiscount(bill, kind, value) {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) {
    return touch({ ...bill, discount: { kind: 'rupees', value: 0 } })
  }
  return touch({
    ...bill,
    discount: { kind: kind === 'percent' ? 'percent' : 'rupees', value: Math.round(amount) },
  })
}

export function setBillType(bill, type) {
  return touch({ ...bill, type: type || null })
}

/** Subtotal is the sum of whole-rupee line totals. */
export function subtotalOf(bill) {
  return (bill?.items || []).reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0)
}

/**
 * Discount in rupees. A percent discount is rounded to whole rupees, and no
 * discount may exceed the subtotal (a bill never goes negative).
 */
export function discountOf(bill) {
  const subtotal = subtotalOf(bill)
  const discount = bill?.discount
  if (!discount || !discount.value) return 0
  const raw =
    discount.kind === 'percent'
      ? rupees((subtotal * Number(discount.value)) / 100)
      : rupees(discount.value)
  if (raw === null) return 0
  return Math.min(subtotal, Math.max(0, raw))
}

/** The three numbers the panel shows, all whole rupees. */
export function totalsOf(bill) {
  const subtotal = subtotalOf(bill)
  const discount = discountOf(bill)
  return { subtotal, discount, total: subtotal - discount }
}

export function billIsEmpty(bill) {
  return !bill || !bill.items || bill.items.length === 0
}

/** "2 kg sugar" for read-backs, lists and CSV cells. */
export function describeItem(item) {
  if (!item) return ''
  if (typeof item === 'string') return item
  const qty = formatQty(item.qty)
  const label = item.label || item.name || ''
  return [qty, item.unit, label].filter(Boolean).join(' ')
}

export function itemsSummary(items) {
  return (items || []).map(describeItem).join(' | ')
}

/**
 * The sale the bill becomes when it is confirmed. `items` here is the rich
 * line list stored on the transaction; the amount is the final total.
 */
export function billToDraft(bill) {
  const totals = totalsOf(bill)
  return {
    customerId: bill.customerId || null,
    customerName: bill.customerName || null,
    amount: totals.total,
    items: bill.items,
    subtotal: totals.subtotal,
    discount: totals.discount,
    discountSpec: bill.discount,
    rawTranscript: (bill.items || []).map(describeItem).join(', '),
  }
}

/* ------------------------------------------------------------------ */
/* Share text                                                          */
/* ------------------------------------------------------------------ */

const SHARE_TEXT = {
  en: {
    header: 'Bill from {shop}',
    subtotal: 'Subtotal',
    discount: 'Discount',
    total: 'Total',
    thanks: 'Thank you!',
  },
  te: {
    header: '{shop} నుంచి బిల్లు',
    subtotal: 'సబ్‌టోటల్',
    discount: 'రాయితీ',
    total: 'మొత్తం',
    thanks: 'ధన్యవాదాలు!',
  },
  hi: {
    header: '{shop} से बिल',
    subtotal: 'सबटोटल',
    discount: 'छूट',
    total: 'कुल',
    thanks: 'धन्यवाद!',
  },
}

/**
 * Plain-text bill for WhatsApp: one line per item, then the discount (shown
 * as a negative amount) and the final total. The caller URL-encodes it.
 */
export function buildBillText({ bill, shopName = 'Dukaan', lang = 'en' } = {}) {
  const words = SHARE_TEXT[lang] || SHARE_TEXT.en
  const totals = totalsOf(bill)
  const lines = [words.header.replace(/\{shop\}/g, String(shopName || 'Dukaan'))]
  if (bill?.customerName) lines.push(bill.customerName)
  lines.push('')
  for (const item of bill?.items || []) {
    lines.push(`• ${describeItem(item)} — ₹${item.lineTotal}`)
  }
  lines.push('')
  lines.push(`${words.subtotal}: ₹${totals.subtotal}`)
  if (totals.discount > 0) lines.push(`${words.discount}: -₹${totals.discount}`)
  lines.push(`${words.total}: ₹${totals.total}`)
  lines.push('')
  lines.push(words.thanks)
  return lines.join('\n')
}

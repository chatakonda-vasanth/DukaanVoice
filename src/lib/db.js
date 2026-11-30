import Dexie from 'dexie'
import { canonicalItemWord } from './lexicon'
import { UNITS } from './bill'

/**
 * Offline-first store. Five tables:
 *  - customers:    id, name, phone, balance (integer rupees, positive = owes us)
 *  - transactions: id, customerId, items[], amount, type, timestamp, rawTranscript, synced
 *  - aliases:      id, customerId, alias  (this shop's learned name spellings)
 *  - products:     id, name, unit, unitPrice  (the spoken price list)
 *  - bills:        id, the one open draft bill (survives a reload, saves nothing)
 *
 * Transactions are append-only. `synced` is false until a future backend exists.
 */
export const DB_NAME = 'dukaan-voice'

/** Rows written before shops existed are moved to the new shop on setup. */
export const LEGACY_SHOP_ID = 'legacy'

// Schemas are exported so the migration test can replay a real v2 → v3
// upgrade against in-memory IndexedDB.
export const SCHEMA_V1 = {
  customers: 'id, name, phone, balance',
  transactions: 'id, customerId, timestamp, type, synced',
}

export const SCHEMA_V2 = {
  ...SCHEMA_V1,
  aliases: 'id, customerId, alias, updatedAt',
}

// Version 3 gives every row a shopId so a shop's ledger can be backed up or
// restored as one unit. Existing rows keep all their data and are stamped
// with the legacy id; the shop created at onboarding adopts them.
export const SCHEMA_V3 = {
  customers: 'id, shopId, name, phone, balance',
  transactions: 'id, shopId, customerId, timestamp, type, synced',
  aliases: 'id, shopId, customerId, alias, updatedAt',
}

// Version 4 adds the spoken price list and the one open bill. Existing rows
// are untouched: both tables start empty, so no upgrade function is needed.
export const SCHEMA_V4 = {
  ...SCHEMA_V3,
  products: 'id, shopId, name, updatedAt',
  bills: 'id, shopId, updatedAt',
}

export function upgradeToV3(tx) {
  const stamp = (table) =>
    tx
      .table(table)
      .toCollection()
      .modify((row) => {
        if (!row.shopId) row.shopId = LEGACY_SHOP_ID
      })
  return Promise.all([stamp('customers'), stamp('transactions'), stamp('aliases')])
}

export const db = new Dexie(DB_NAME)

db.version(1).stores(SCHEMA_V1)

// Version 2 adds the per-customer alias table. Existing ledgers keep their
// customers and transactions; the alias table simply starts empty.
db.version(2).stores(SCHEMA_V2)

db.version(3).stores(SCHEMA_V3).upgrade(upgradeToV3)

db.version(4).stores(SCHEMA_V4)

/* ------------------------------------------------------------------ */
/* Shop profile (localStorage; the ledger itself never leaves Dexie)   */
/* ------------------------------------------------------------------ */

const SHOP_KEY = 'dukaan.shop'

/** The shop created at onboarding, or null on a fresh install. */
export function getShop() {
  try {
    const raw = localStorage.getItem(SHOP_KEY)
    if (!raw) return null
    const shop = JSON.parse(raw)
    if (!shop || typeof shop.id !== 'string' || typeof shop.name !== 'string') return null
    return shop
  } catch {
    return null
  }
}

export function saveShop(shop) {
  try {
    localStorage.setItem(SHOP_KEY, JSON.stringify(shop))
  } catch {
    // Private mode: the shop exists for this session only.
  }
  return shop
}

export function clearShop() {
  try {
    localStorage.removeItem(SHOP_KEY)
  } catch {
    // ignore
  }
}

/** The id every new row belongs to. */
export function currentShopId() {
  return getShop()?.id || LEGACY_SHOP_ID
}

/**
 * Give rows that predate shops (or were stamped `legacy`) to this shop.
 * Runs once, right after onboarding, so an existing ledger stays visible.
 */
export async function adoptLegacyRows(shopId) {
  if (!shopId || shopId === LEGACY_SHOP_ID) return 0
  return db.transaction(
    'rw',
    db.customers,
    db.transactions,
    db.aliases,
    db.products,
    db.bills,
    async () => {
      let changed = 0
      for (const table of [db.customers, db.transactions, db.aliases, db.products, db.bills]) {
        changed += await table.toCollection().modify((row) => {
          if (!row.shopId || row.shopId === LEGACY_SHOP_ID) row.shopId = shopId
        })
      }
      return changed
    },
  )
}

export const SEED_CUSTOMERS = [
  { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 900 },
  { id: 'c2', name: 'Rajesh', phone: '9000000002', balance: 250 },
  { id: 'c3', name: 'Lakshmi', phone: '9000000003', balance: 0 },
  { id: 'c4', name: 'Suresh', phone: '9000000004', balance: 1500 },
  { id: 'c5', name: 'Fatima', phone: '9000000005', balance: 400 },
]

/** Seed the five regulars once, when the ledger is empty. */
export async function seedIfEmpty(shopId = currentShopId()) {
  const count = await db.customers.count()
  if (count > 0) return
  try {
    await db.customers.bulkAdd(SEED_CUSTOMERS.map((row) => ({ ...row, shopId })))
  } catch {
    // A concurrent seed (React StrictMode double effect) already won the race.
  }
}

export function getCustomers() {
  return db.customers.toArray()
}

const LANGUAGE_KEY = 'dukaan.lang'

const CONSENT_KEY = 'dukaan.consent'

/** Has the shopkeeper seen and accepted the consent screen? */
export function hasConsent() {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'accepted'
  } catch {
    return false
  }
}

export function setConsent() {
  try {
    localStorage.setItem(CONSENT_KEY, 'accepted')
  } catch {
    // Private mode: consent simply is not remembered.
  }
}

export function getStoredLanguage() {
  try {
    const value = localStorage.getItem(LANGUAGE_KEY)
    return value === 'te' || value === 'hi' || value === 'en' ? value : null
  } catch {
    return null
  }
}

export function setStoredLanguage(lang) {
  try {
    localStorage.setItem(LANGUAGE_KEY, lang)
  } catch {
    // Private mode: language simply is not remembered.
  }
}

export function startOfDay(day = new Date()) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime()
}

export function startOfToday() {
  return startOfDay(new Date())
}

function nextDay(dayStart) {
  const day = new Date(dayStart)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
}

/** Last N entries, newest first, with the customer name attached. */
export async function getRecentTransactions(limit = 3) {
  const rows = await db.transactions.orderBy('timestamp').reverse().limit(limit).toArray()
  const ids = [...new Set(rows.map((row) => row.customerId))]
  const customers = await db.customers.bulkGet(ids)
  return rows.map((row) => ({
    ...row,
    customerName: customers.find((c) => c && c.id === row.customerId)?.name || '—',
  }))
}

/** Every entry for one calendar day (local time), newest first. */
export async function getTransactionsForDay(dayStart = startOfToday()) {
  const rows = await db.transactions
    .where('timestamp')
    .between(dayStart, nextDay(dayStart), true, false)
    .reverse()
    .sortBy('timestamp')
  const ids = [...new Set(rows.map((row) => row.customerId))]
  const customers = await db.customers.bulkGet(ids)
  return rows
    .map((row) => ({
      ...row,
      customerName: customers.find((c) => c && c.id === row.customerId)?.name || '—',
      phone: customers.find((c) => c && c.id === row.customerId)?.phone || '',
    }))
    .reverse()
}

export async function getTodayTransactions() {
  return getTransactionsForDay()
}

/** Full history for one customer, newest first. */
export async function getCustomerHistory(customerId) {
  if (!customerId) return []
  const rows = await db.transactions
    .where('customerId')
    .equals(customerId)
    .reverse()
    .sortBy('timestamp')
  return rows
}

export function getCustomer(id) {
  return db.customers.get(id)
}

/** Rename a customer or change their phone number. */
export async function updateCustomer(id, { name, phone }) {
  return db.transaction('rw', db.customers, async () => {
    const current = await db.customers.get(id)
    if (!current) throw new Error('Customer not found')
    const next = {
      ...current,
      name: typeof name === 'string' && name.trim() ? name.trim() : current.name,
      phone: typeof phone === 'string' ? phone.trim() : current.phone || '',
    }
    await db.customers.put(next)
    return next
  })
}

/** The customers who owe the most, biggest first. */
export async function getTopDues(limit = 3) {
  const customers = await db.customers.toArray()
  return customers
    .filter((customer) => customer && customer.balance > 0)
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name))
    .slice(0, limit)
}

/**
 * Cash / UPI / credit totals for one day, in integer rupees.
 * Repayments are not sales, so they are left out of the money-taken totals.
 */
export async function getTotalsForDay(dayStart = startOfToday()) {
  const rows = await db.transactions
    .where('timestamp')
    .between(dayStart, nextDay(dayStart), true, false)
    .toArray()
  const totals = { cash: 0, upi: 0, credit: 0, total: 0, count: 0 }
  for (const row of rows) {
    if (row.type === 'payment') continue
    if (row.type === 'cash') totals.cash += row.amount
    else if (row.type === 'upi') totals.upi += row.amount
    else totals.credit += row.amount
    totals.total += row.amount
    totals.count += 1
  }
  return totals
}

export function getTodayTotals() {
  return getTotalsForDay()
}

function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `t${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Money is always a whole number of rupees. Callers normally pass integers,
 * but the editable card's number input can produce a float; round once here,
 * at the only place that writes money, so no fractional value reaches Dexie.
 */
function rupees(value) {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Amount must be a positive number of rupees')
  }
  return Math.round(amount)
}

/**
 * Add a customer discovered in conversation ("New customer Anil?").
 * @returns {Promise<{id: string, name: string, phone: string, balance: number}>}
 */
export async function addCustomer({ name, phone = '', balance = 0 }) {
  const customer = {
    id: newId(),
    shopId: currentShopId(),
    name: String(name).trim(),
    phone,
    balance,
  }
  await db.customers.add(customer)
  return customer
}

/**
 * Record a repayment and reduce the customer's due in ONE Dexie transaction.
 * The balance never goes below zero: an overpayment is simply a zero due.
 */
export async function savePayment({ customerId, amount, rawTranscript = '' }) {
  return db.transaction('rw', db.customers, db.transactions, async () => {
    const customer = await db.customers.get(customerId)
    if (!customer) throw new Error('Customer not found')
    const paid = rupees(amount)

    const nextBalance = Math.max(0, customer.balance - paid)
    await db.customers.put({ ...customer, balance: nextBalance })

    await db.transactions.add({
      id: newId(),
      shopId: customer.shopId || currentShopId(),
      customerId: customer.id,
      items: [],
      amount: paid,
      type: 'payment',
      timestamp: Date.now(),
      rawTranscript,
      synced: false,
    })

    return { customer: { ...customer, balance: nextBalance }, balance: nextBalance }
  })
}

/**
 * Undo the newest transaction and reverse its effect on the balance.
 *
 * The customer row *before* the change is returned with the removed row, so
 * `restoreTransaction` can put the ledger back exactly as it was during the
 * 10-second undo window.
 *
 * @returns {Promise<{row: object, customer: object|null}|null>} null when empty
 */
export async function deleteLastTransaction() {
  return db.transaction('rw', db.customers, db.transactions, async () => {
    const last = await db.transactions.orderBy('timestamp').last()
    if (!last) return null

    const customer = (await db.customers.get(last.customerId)) || null
    if (customer) {
      let balance = customer.balance
      if (last.type === 'credit') balance = Math.max(0, balance - last.amount)
      else if (last.type === 'payment') balance += last.amount
      await db.customers.put({ ...customer, balance })
    }

    await db.transactions.delete(last.id)
    return { row: last, customer }
  })
}

/**
 * Put back what `deleteLastTransaction` removed (the 10-second Undo).
 *
 * The balance is adjusted from its *current* value rather than restored from
 * the pre-delete snapshot: the shopkeeper can record another sale or payment
 * during the undo window, and writing the old balance back would erase that
 * newer change and leave the balance disagreeing with the transactions.
 */
export async function restoreTransaction({ row }) {
  if (!row) return null
  return db.transaction('rw', db.customers, db.transactions, async () => {
    const current = await db.customers.get(row.customerId)
    if (current) {
      const balance =
        row.type === 'credit'
          ? current.balance + row.amount
          : row.type === 'payment'
            ? Math.max(0, current.balance - row.amount)
            : current.balance
      await db.customers.put({ ...current, balance })
    }
    await db.transactions.put(row)
    return row
  })
}

/** Every learned alias in the ledger. */
export function getAliases() {
  return db.aliases.toArray()
}

/**
 * Remember one spelling for a customer. Repeats bump `count` instead of
 * adding a second row, so a name heard fifty times stays one alias.
 */
export async function saveLearnedAlias({ customerId, alias }) {
  const clean = String(alias || '')
    .trim()
    .toLowerCase()
  if (!customerId || !clean) return null
  const existing = await db.aliases.where('customerId').equals(customerId).toArray()
  const hit = existing.find((row) => row.alias === clean)
  const row = hit
    ? { ...hit, count: (hit.count || 1) + 1, updatedAt: Date.now() }
    : {
        id: newId(),
        shopId: currentShopId(),
        customerId,
        alias: clean,
        count: 1,
        updatedAt: Date.now(),
      }
  await db.aliases.put(row)
  return row
}

/** Wipe the learned aliases (used by "Delete all my data"). */
export function clearAliases() {
  return db.aliases.clear()
}

/**
 * Save a sale and update the customer balance in ONE Dexie transaction.
 *
 * Credit sales add to what the customer owes. Cash/UPI sales are money
 * received on the spot, so the due does not change.
 *
 * @returns {Promise<{customer: object, balance: number}>} customer with the new balance
 */
export async function saveSale({
  customerId,
  items = [],
  amount,
  type = 'credit',
  rawTranscript = '',
  subtotal = null,
  discount = 0,
  billId = null,
}) {
  return db.transaction('rw', db.customers, db.transactions, db.bills, async () => {
    const customer = await db.customers.get(customerId)
    if (!customer) throw new Error('Customer not found')
    const charged = rupees(amount)
    const before = Number(subtotal) > 0 ? rupees(subtotal) : charged
    const off = Number(discount) > 0 ? rupees(discount) : 0

    const nextBalance = type === 'credit' ? customer.balance + charged : customer.balance

    if (type === 'credit') {
      await db.customers.put({ ...customer, balance: nextBalance })
    }

    await db.transactions.add({
      id: newId(),
      shopId: customer.shopId || currentShopId(),
      customerId: customer.id,
      items,
      subtotal: before,
      discount: off || 0,
      amount: charged,
      type,
      timestamp: Date.now(),
      rawTranscript,
      synced: false,
    })

    // A confirmed bill stops being a draft in the same transaction that
    // writes the sale: a reload can never resurrect an already-saved bill.
    if (billId) await db.bills.delete(billId)

    return { customer: { ...customer, balance: nextBalance }, balance: nextBalance }
  })
}

/* ------------------------------------------------------------------ */
/* Spoken price list (per shop, integer rupees per one selling unit)   */
/* ------------------------------------------------------------------ */

/** One canonical key for every language's spelling of an item. */
export function productKey(name) {
  return canonicalItemWord(
    String(name || '')
      .trim()
      .toLowerCase(),
  ).trim()
}

export function getProducts(shopId = currentShopId()) {
  return db.products.where('shopId').equals(shopId).toArray()
}

/**
 * Remember an item's price. Repeats update the one row instead of adding a
 * second, so "sugar is 42 now" is one price, not a history of prices.
 */
export async function saveProduct({ name, unit, unitPrice, shopId = currentShopId() }) {
  const key = productKey(name)
  if (!key) throw new Error('Item name is required')
  if (!UNITS.includes(unit)) throw new Error('Unknown unit')
  const price = rupees(unitPrice)

  const rows = await db.products.where('shopId').equals(shopId).toArray()
  const existing = rows.find((row) => row.name === key)
  const row = {
    id: existing ? existing.id : newId(),
    shopId,
    name: key,
    unit,
    unitPrice: price,
    updatedAt: Date.now(),
  }
  await db.products.put(row)
  return row
}

export function getProduct(name, products = []) {
  const key = productKey(name)
  return (products || []).find((row) => row && row.name === key) || null
}

/** Wipe the price list (part of "Delete all my data"). */
export function clearProducts() {
  return db.products.clear()
}

/* ------------------------------------------------------------------ */
/* The open bill                                                       */
/* ------------------------------------------------------------------ */

/** The most recently touched open bill for this shop, or null. */
export async function getOpenBill(shopId = currentShopId()) {
  const rows = await db.bills.where('shopId').equals(shopId).toArray()
  if (!rows.length) return null
  return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]
}

/** Persist the draft so a reload (or a locked screen) keeps the bill. */
export async function saveOpenBill(bill) {
  if (!bill) return null
  const row = { ...bill, shopId: currentShopId(), updatedAt: Date.now() }
  await db.bills.put(row)
  return row
}

/** A confirmed bill is no longer a draft; without an id, all drafts go. */
export async function clearOpenBill(id) {
  if (id) {
    await db.bills.delete(id)
    return
  }
  await db.bills.where('shopId').equals(currentShopId()).delete()
}

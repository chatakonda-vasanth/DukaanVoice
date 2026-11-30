/**
 * Full-ledger JSON backup and restore.
 *
 * The file contains the shop profile, customers, transactions and learned
 * aliases. It deliberately does NOT contain the PIN, the recovery code or any
 * session state: those stay on the phone, so a backup file can be copied to a
 * new phone without carrying a way to unlock it.
 *
 * Restore validates every row and rebuilds it from known fields only, so a
 * hand-edited or hostile JSON file can never inject extra properties, restore
 * a foreign shop id, or put a non-integer amount in the ledger.
 */
import { db, getShop } from './db'

export const BACKUP_APP = 'dukaan-voice'
export const BACKUP_VERSION = 1
const MAX_CUSTOMERS = 10_000
const MAX_TRANSACTIONS = 200_000
const MAX_ALIASES = 50_000

const TYPES = new Set(['credit', 'cash', 'upi', 'payment'])

const text = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '')

const money = (value, max = 1_000_000_000) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.min(max, Math.round(number)) : 0
}

const stamp = (value) => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

/** Everything in the ledger, ready to serialise. */
export async function buildBackup() {
  const [customers, transactions, aliases] = await Promise.all([
    db.customers.toArray(),
    db.transactions.toArray(),
    db.aliases.toArray(),
  ])
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    shop: getShop(),
    customers,
    transactions,
    aliases,
  }
}

export async function backupJson() {
  return JSON.stringify(await buildBackup(), null, 2)
}

/** Trigger a download of a backup file. */
export function downloadBackup(filename, json) {
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function backupFileName(day = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `dukaan-backup-${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}.json`
}

/**
 * Validate and rebuild a backup from untrusted JSON text.
 * Throws a readable error instead of half-restoring something.
 */
export function parseBackup(json) {
  let raw
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('This file is not a Dukaan Voice backup.')
  }
  if (raw.app !== BACKUP_APP || raw.version !== BACKUP_VERSION) {
    throw new Error('This backup was made by a different app version.')
  }
  if (!Array.isArray(raw.customers) || !Array.isArray(raw.transactions)) {
    throw new Error('This backup is missing its ledger.')
  }
  if (raw.customers.length > MAX_CUSTOMERS || raw.transactions.length > MAX_TRANSACTIONS) {
    throw new Error('This backup is too large.')
  }

  const customers = raw.customers.map((row) => ({
    id: text(row && row.id, 100),
    name: text(row && row.name, 120).trim(),
    phone: text(row && row.phone, 20),
    balance: money(row && row.balance),
  }))
  if (customers.some((row) => !row.id || !row.name)) {
    throw new Error('A customer in this backup is invalid.')
  }

  const customerIds = new Set(customers.map((row) => row.id))
  const transactions = raw.transactions.map((row) => ({
    id: text(row && row.id, 100),
    customerId: text(row && row.customerId, 100),
    items: Array.isArray(row && row.items)
      ? row.items
          .filter((item) => typeof item === 'string' && item.trim())
          .slice(0, 20)
          .map((item) => item.slice(0, 80))
      : [],
    amount: money(row && row.amount),
    type: TYPES.has(row && row.type) ? row.type : 'credit',
    timestamp: stamp(row && row.timestamp),
    rawTranscript: text(row && row.rawTranscript, 2000),
    synced: false,
  }))
  if (transactions.some((row) => !row.id || !row.timestamp || !customerIds.has(row.customerId))) {
    throw new Error('An entry in this backup is invalid.')
  }

  const aliases = (Array.isArray(raw.aliases) ? raw.aliases : [])
    .slice(0, MAX_ALIASES)
    .map((row) => ({
      id: text(row && row.id, 100),
      customerId: text(row && row.customerId, 100),
      alias: text(row && row.alias, 80)
        .toLowerCase()
        .trim(),
      count: Math.max(1, Math.round(Number(row && row.count) || 1)),
      updatedAt: stamp(row && row.updatedAt),
    }))
    .filter((row) => row.id && customerIds.has(row.customerId) && row.alias)

  const shopRow = raw.shop && typeof raw.shop === 'object' ? raw.shop : null
  const shop = shopRow
    ? {
        name: text(shopRow.name, 120).trim(),
        owner: text(shopRow.owner, 120).trim(),
        type: text(shopRow.type, 40),
        phone: text(shopRow.phone, 20),
      }
    : null

  return { shop, customers, transactions, aliases }
}

/**
 * Replace the ledger with a validated backup, stamped to the current shop.
 * @returns {Promise<{customers: number, transactions: number, aliases: number}>}
 */
export async function restoreBackup(backup, shopId) {
  if (!shopId) throw new Error('No shop to restore into.')
  const data = backup && backup.app ? parseBackup(JSON.stringify(backup)) : backup
  if (!data || !Array.isArray(data.customers) || !Array.isArray(data.transactions)) {
    throw new Error('This backup is missing its ledger.')
  }

  const customers = data.customers.map((row) => ({ ...row, shopId }))
  const ids = new Set(customers.map((row) => row.id))
  const transactions = data.transactions
    .filter((row) => ids.has(row.customerId))
    .map((row) => ({ ...row, shopId }))
  const aliases = (data.aliases || [])
    .filter((row) => ids.has(row.customerId))
    .map((row) => ({ ...row, shopId }))

  await db.transaction('rw', db.customers, db.transactions, db.aliases, async () => {
    await db.customers.clear()
    await db.transactions.clear()
    await db.aliases.clear()
    if (customers.length) await db.customers.bulkAdd(customers)
    if (transactions.length) await db.transactions.bulkAdd(transactions)
    if (aliases.length) await db.aliases.bulkAdd(aliases)
  })

  return {
    customers: customers.length,
    transactions: transactions.length,
    aliases: aliases.length,
  }
}

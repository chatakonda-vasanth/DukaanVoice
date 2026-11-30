import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { LEGACY_SHOP_ID, SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, upgradeToV3 } from './db'

/**
 * Replays a real v2 database (customers, transactions, aliases; no shopId) and
 * upgrades it with the exact function the app registers on version 3.
 */
const databases = []

function uniqueName() {
  const name = `dukaan-migration-${Date.now()}-${Math.random().toString(36).slice(2)}`
  databases.push(name)
  return name
}

async function seedV2(name) {
  const db = new Dexie(name)
  db.version(1).stores(SCHEMA_V1)
  db.version(2).stores(SCHEMA_V2)
  await db.open()
  await db.customers.bulkAdd([
    { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 1240 },
    { id: 'c2', name: 'Lakshmi', phone: '', balance: 0 },
  ])
  await db.transactions.add({
    id: 't1',
    customerId: 'c1',
    items: ['rice'],
    amount: 340,
    type: 'credit',
    timestamp: 1_700_000_000_000,
    rawTranscript: 'ramesh 340 udhar',
    synced: false,
  })
  await db.aliases.add({ id: 'a1', customerId: 'c1', alias: 'ramesh', count: 2, updatedAt: 1 })
  db.close()
}

async function upgrade(name) {
  const db = new Dexie(name)
  db.version(1).stores(SCHEMA_V1)
  db.version(2).stores(SCHEMA_V2)
  db.version(3).stores(SCHEMA_V3).upgrade(upgradeToV3)
  await db.open()
  return db
}

describe('database migration to shopId', () => {
  afterEach(async () => {
    for (const name of databases.splice(0)) {
      await new Promise((resolve) => {
        const request = indexedDB.deleteDatabase(name)
        request.onsuccess = resolve
        request.onerror = resolve
        request.onblocked = resolve
      })
    }
  })

  it('stamps existing rows with the legacy shop and keeps every value', async () => {
    const name = uniqueName()
    await seedV2(name)
    const db = await upgrade(name)

    const customers = await db.customers.toArray()
    expect(customers).toHaveLength(2)
    expect(customers.every((row) => row.shopId === LEGACY_SHOP_ID)).toBe(true)
    expect(customers.find((row) => row.id === 'c1')).toMatchObject({
      name: 'Ramesh',
      phone: '9000000001',
      balance: 1240,
    })

    const [transaction] = await db.transactions.toArray()
    expect(transaction).toMatchObject({
      id: 't1',
      customerId: 'c1',
      amount: 340,
      type: 'credit',
      shopId: LEGACY_SHOP_ID,
    })
    expect(transaction.items).toEqual(['rice'])

    const [alias] = await db.aliases.toArray()
    expect(alias).toMatchObject({ id: 'a1', customerId: 'c1', shopId: LEGACY_SHOP_ID })
    expect(alias.count).toBe(2)

    db.close()
  })

  it('is idempotent and can index rows by shopId afterwards', async () => {
    const name = uniqueName()
    await seedV2(name)
    const db = await upgrade(name)

    const rows = await db.customers.where('shopId').equals(LEGACY_SHOP_ID).toArray()
    expect(rows.map((row) => row.id).sort()).toEqual(['c1', 'c2'])

    // A second upgrade run must not overwrite a real shop id.
    await db.customers.put({ ...rows[0], shopId: 'shop-real' })
    await upgradeToV3({
      table: (table) => ({
        toCollection: () => ({
          modify: (fn) => db.table(table).toCollection().modify(fn),
        }),
      }),
    })
    const kept = await db.customers.get('c1')
    expect(kept.shopId).toBe('shop-real')

    db.close()
  })
})

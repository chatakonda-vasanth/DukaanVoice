import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BACKUP_APP, BACKUP_VERSION, parseBackup, restoreBackup } from './backup'
import { db } from './db'

const backup = {
  app: BACKUP_APP,
  version: BACKUP_VERSION,
  exportedAt: '2026-11-29T10:00:00.000Z',
  shop: { name: 'Sharma Kirana', owner: 'Ravi', type: 'kirana', phone: '9000000000' },
  customers: [
    { id: 'c1', name: 'Ramesh', phone: '9000000001', balance: 1240 },
    { id: 'c2', name: 'Lakshmi', phone: '', balance: 0 },
  ],
  transactions: [
    {
      id: 't1',
      customerId: 'c1',
      items: ['rice'],
      amount: 340,
      type: 'credit',
      timestamp: 1_700_000_000_000,
      rawTranscript: 'ramesh 340 udhar',
      synced: false,
    },
  ],
  aliases: [{ id: 'a1', customerId: 'c1', alias: 'ramesh', count: 2, updatedAt: 1 }],
}

async function emptyLedger() {
  await db.transaction('rw', db.customers, db.transactions, db.aliases, async () => {
    await db.customers.clear()
    await db.transactions.clear()
    await db.aliases.clear()
  })
}

describe('backup and restore', () => {
  beforeEach(emptyLedger)

  it('parses a good backup into clean rows', () => {
    const parsed = parseBackup(JSON.stringify(backup))
    expect(parsed.customers).toHaveLength(2)
    expect(parsed.transactions[0]).toMatchObject({ id: 't1', amount: 340, type: 'credit' })
    expect(parsed.shop).toEqual(backup.shop)
  })

  it('replaces the ledger and stamps every row with the current shop', async () => {
    await db.customers.add({ id: 'old', name: 'Old customer', phone: '', balance: 50 })
    const counts = await restoreBackup(parseBackup(JSON.stringify(backup)), 'shop-new')

    expect(counts).toEqual({ customers: 2, transactions: 1, aliases: 1 })
    const customers = await db.customers.toArray()
    expect(customers.map((row) => row.name).sort()).toEqual(['Lakshmi', 'Ramesh'])
    expect(customers.every((row) => row.shopId === 'shop-new')).toBe(true)
    expect(await db.customers.get('old')).toBeUndefined()

    const [entry] = await db.transactions.toArray()
    expect(entry).toMatchObject({ customerId: 'c1', amount: 340, shopId: 'shop-new' })
    const [alias] = await db.aliases.toArray()
    expect(alias).toMatchObject({ alias: 'ramesh', shopId: 'shop-new' })
  })

  it('drops unknown fields and invalid rows instead of trusting the file', async () => {
    const hostile = {
      ...backup,
      customers: [{ ...backup.customers[0], isAdmin: true, shopId: 'other-shop' }],
      transactions: [{ ...backup.transactions[0], injected: '<script>' }],
      aliases: [
        { id: 'a1', customerId: 'c1', alias: ' Ramesh ', count: '9' },
        { id: 'a2', customerId: 'ghost', alias: 'ghost', count: 1 },
      ],
    }
    const parsed = parseBackup(JSON.stringify(hostile))
    expect(parsed.customers[0]).toEqual({
      id: 'c1',
      name: 'Ramesh',
      phone: '9000000001',
      balance: 1240,
    })
    expect(parsed.customers[0].isAdmin).toBeUndefined()

    // An entry pointing at no customer is refused outright.
    expect(() =>
      parseBackup(
        JSON.stringify({
          ...backup,
          transactions: [
            { id: 'orphan', customerId: 'nobody', amount: 5, type: 'credit', timestamp: 1 },
          ],
        }),
      ),
    ).toThrow()

    await restoreBackup(parsed, 'shop-new')
    const rows = await db.transactions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].injected).toBeUndefined()
    const aliases = await db.aliases.toArray()
    expect(aliases).toHaveLength(1)
    expect(aliases[0]).toMatchObject({ alias: 'ramesh', count: 9 })
  })

  it('refuses files that are not this app, are broken, or are too large', async () => {
    expect(() => parseBackup('not json')).toThrow()
    expect(() => parseBackup(JSON.stringify({ ...backup, app: 'other' }))).toThrow()
    expect(() => parseBackup(JSON.stringify({ ...backup, version: 99 }))).toThrow()
    expect(() => parseBackup(JSON.stringify({ ...backup, transactions: 'no' }))).toThrow()
    expect(() =>
      parseBackup(JSON.stringify({ ...backup, customers: [{ id: '', name: '', balance: 1 }] })),
    ).toThrow()

    await expect(restoreBackup(parseBackup(JSON.stringify(backup)))).rejects.toThrow()
  })
})

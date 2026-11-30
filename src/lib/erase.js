/**
 * "Delete all my data".
 *
 * This is the only way to erase the ledger, and it is reachable only by tapping
 * the button on the home screen and then typing DELETE. There is deliberately
 * no voice intent for it: the conversation can remove one entry at a time and
 * nothing else (see parser.js / conversation.js).
 */

import { db } from './db'
import { removePin } from './pin'

/** Everything the app writes outside IndexedDB. */
const STORAGE_KEYS = [
  'dukaan.lang',
  'dukaan.consent',
  'dukaan.shop',
  'dukaan.pin',
  'dukaan.recovery',
  'dukaan.lockout',
  'dukaan.unlocked',
]

/**
 * Erase the ledger, the learned aliases and every stored preference.
 * @returns {Promise<boolean>} true when the database was cleared
 */
export async function eraseAllData() {
  await db.transaction('rw', db.customers, db.transactions, db.aliases, async () => {
    await db.customers.clear()
    await db.transactions.clear()
    await db.aliases.clear()
  })

  removePin()

  try {
    for (const key of STORAGE_KEYS) localStorage.removeItem(key)
  } catch {
    // Private mode: the database is still cleared.
  }
  try {
    sessionStorage.removeItem('dukaan.unlocked')
  } catch {
    // ignore
  }

  return true
}

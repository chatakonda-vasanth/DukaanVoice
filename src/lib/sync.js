/**
 * Optional Supabase sync.
 *
 * Off unless both `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set.
 * The anon key is public by design; Row Level Security in supabase/schema.sql
 * is what actually protects the rows (`user_id = auth.uid()`).
 *
 * Each device signs in anonymously once, which gives it a stable `auth.uid()`
 * without asking the shopkeeper for an email or password. If sign-in or the
 * network fails, sync quietly does nothing: the ledger in IndexedDB is still
 * the source of truth and every feature keeps working.
 */

import { db } from './db'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

const SYNC_DEBOUNCE_MS = 1500

export function syncConfigured() {
  return (
    typeof SUPABASE_URL === 'string' &&
    /^https?:\/\//.test(SUPABASE_URL) &&
    typeof SUPABASE_KEY === 'string' &&
    SUPABASE_KEY.length > 20
  )
}

// ---------------------------------------------------------------------------
// Row mapping (pure, tested)
// ---------------------------------------------------------------------------

export function toCustomerRow(customer) {
  return {
    id: String(customer.id),
    name: String(customer.name || '').slice(0, 60),
    phone: String(customer.phone || '').slice(0, 20),
    balance: Math.max(0, Math.trunc(Number(customer.balance) || 0)),
    updated_at: new Date().toISOString(),
  }
}

export function toTransactionRow(transaction) {
  return {
    id: String(transaction.id),
    customer_id: String(transaction.customerId),
    items: Array.isArray(transaction.items) ? transaction.items.slice(0, 5).map(String) : [],
    amount: Math.max(0, Math.trunc(Number(transaction.amount) || 0)),
    type: ['credit', 'cash', 'upi', 'payment'].includes(transaction.type)
      ? transaction.type
      : 'credit',
    occurred_at: Math.trunc(Number(transaction.timestamp) || Date.now()),
  }
}

export function fromCustomerRow(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone || '',
    balance: Math.max(0, Math.trunc(Number(row.balance) || 0)),
  }
}

export function fromTransactionRow(row) {
  return {
    id: row.id,
    customerId: row.customer_id,
    items: Array.isArray(row.items) ? row.items : [],
    amount: Math.trunc(Number(row.amount) || 0),
    type: row.type,
    timestamp: Number(row.occurred_at) || Date.now(),
    rawTranscript: '',
    synced: true,
  }
}

/** Rows that exist remotely but not locally — the only merge we ever do. */
export function missingRows(localRows, remoteRows) {
  const known = new Set((localRows || []).map((row) => row.id))
  return (remoteRows || []).filter((row) => row && row.id && !known.has(row.id))
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

let clientPromise = null

/** Kept as its own function so the bundler emits a separate chunk: the SDK is
 * downloaded only on devices where sync is actually configured. */
function loadSupabase() {
  return import('@supabase/supabase-js')
}

async function getClient(loader) {
  if (!syncConfigured()) return null
  if (clientPromise) return clientPromise

  const load = loader || loadSupabase
  clientPromise = (async () => {
    try {
      const { createClient } = await load()
      const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true },
      })
      const session = await client.auth.getSession()
      if (!session?.data?.session) {
        const signedIn = await client.auth.signInAnonymously()
        if (signedIn?.error) return null
      }
      return client
    } catch {
      // Package missing, anonymous sign-in disabled, offline: no sync, no crash.
      return null
    }
  })()

  return clientPromise
}

/**
 * Pull rows this device has never seen, then push the whole (small) ledger.
 * Never throws; returns a small summary so tests and callers can see what ran.
 */
export async function syncNow(loader) {
  if (!syncConfigured()) return { skipped: true, pushed: 0, pulled: 0 }

  const client = await getClient(loader)
  if (!client) return { skipped: true, pushed: 0, pulled: 0 }

  try {
    const [remoteCustomers, remoteTransactions] = await Promise.all([
      client.from('customers').select('id,name,phone,balance'),
      client.from('transactions').select('id,customer_id,items,amount,type,occurred_at'),
    ])
    if (remoteCustomers.error || remoteTransactions.error) {
      return { skipped: false, pushed: 0, pulled: 0, error: 'read_failed' }
    }

    const localCustomers = await db.customers.toArray()
    const localTransactions = await db.transactions.toArray()

    const newCustomers = missingRows(localCustomers, remoteCustomers.data).map(fromCustomerRow)
    const newTransactions = missingRows(localTransactions, remoteTransactions.data).map(
      fromTransactionRow,
    )

    if (newCustomers.length) {
      try {
        await db.customers.bulkAdd(newCustomers)
      } catch {
        // A row arrived twice; the ledger is still consistent.
      }
    }
    if (newTransactions.length) {
      try {
        await db.transactions.bulkAdd(newTransactions)
      } catch {
        // Same.
      }
    }

    const customers = await db.customers.toArray()
    const transactions = await db.transactions.toArray()

    const pushedCustomers = await client
      .from('customers')
      .upsert(customers.map(toCustomerRow), { onConflict: 'user_id,id' })
    const pushedTransactions = await client
      .from('transactions')
      .upsert(transactions.map(toTransactionRow), { onConflict: 'user_id,id' })

    if (pushedCustomers.error || pushedTransactions.error) {
      return {
        skipped: false,
        pushed: 0,
        pulled: newCustomers.length + newTransactions.length,
        error: 'write_failed',
      }
    }

    return {
      skipped: false,
      pushed: customers.length + transactions.length,
      pulled: newCustomers.length + newTransactions.length,
      error: null,
    }
  } catch {
    return { skipped: false, pushed: 0, pulled: 0, error: 'network' }
  }
}

let timer = null

/** Debounce: a burst of saves pushes once. */
export function scheduleSync(loader) {
  if (!syncConfigured()) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    syncNow(loader)
  }, SYNC_DEBOUNCE_MS)
}

/**
 * Wrong-PIN lockout.
 *
 * Four wrong tries are free. Every group of five adds a penalty: 30 seconds,
 * then 60, then 120, doubling up to a 15-minute cap. The penalty is stored in
 * localStorage so closing the tab does not reset it.
 */
export const MAX_ATTEMPTS = 5
export const BASE_LOCK_MS = 30_000
export const MAX_LOCK_MS = 15 * 60_000

const LOCKOUT_KEY = 'dukaan.lockout'

function storeOf(storage) {
  if (storage) return storage
  const scope =
    typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : null
  if (!scope) return null
  try {
    return scope.localStorage
  } catch {
    return null
  }
}

function parse(raw) {
  try {
    const value = JSON.parse(raw)
    const fails = Number(value?.fails)
    const lockUntil = Number(value?.lockUntil)
    return {
      fails: Number.isFinite(fails) && fails > 0 ? Math.floor(fails) : 0,
      lockUntil: Number.isFinite(lockUntil) && lockUntil > 0 ? lockUntil : 0,
    }
  } catch {
    return { fails: 0, lockUntil: 0 }
  }
}

/** How long the lock lasts after the Nth wrong try (multiples of five only). */
export function penaltyMs(fails) {
  if (fails < MAX_ATTEMPTS || fails % MAX_ATTEMPTS !== 0) return 0
  const stage = Math.floor(fails / MAX_ATTEMPTS)
  return Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (stage - 1))
}

export function readLockout(now = Date.now(), storage) {
  const store = storeOf(storage)
  let state = { fails: 0, lockUntil: 0 }
  if (store) {
    try {
      state = parse(store.getItem(LOCKOUT_KEY))
    } catch {
      state = { fails: 0, lockUntil: 0 }
    }
  }
  const remainingMs = Math.max(0, state.lockUntil - now)
  return { ...state, remainingMs, locked: remainingMs > 0 }
}

/** One wrong PIN. Returns the new state, including any fresh penalty. */
export function recordFailure(now = Date.now(), storage) {
  const current = readLockout(now, storage)
  // Already locked: do not extend the sentence while the keypad is disabled.
  if (current.locked) return current

  const fails = current.fails + 1
  const penalty = penaltyMs(fails)
  const next = { fails, lockUntil: penalty ? now + penalty : 0 }
  const store = storeOf(storage)
  if (store) {
    try {
      store.setItem(LOCKOUT_KEY, JSON.stringify(next))
    } catch {
      // Private mode: the lockout lasts until this tab closes.
    }
  }
  return { ...next, remainingMs: Math.max(0, next.lockUntil - now), locked: penalty > 0 }
}

/** Back to zero after a correct PIN or a correct recovery code. */
export function clearLockout(storage) {
  const store = storeOf(storage)
  if (!store) return
  try {
    store.removeItem(LOCKOUT_KEY)
  } catch {
    // ignore
  }
}

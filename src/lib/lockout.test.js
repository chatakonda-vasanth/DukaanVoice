import { beforeEach, describe, expect, it } from 'vitest'
import {
  BASE_LOCK_MS,
  MAX_ATTEMPTS,
  MAX_LOCK_MS,
  clearLockout,
  penaltyMs,
  readLockout,
  recordFailure,
} from './lockout'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

describe('lockout', () => {
  let storage
  const T0 = 1_700_000_000_000

  beforeEach(() => {
    storage = memoryStorage()
  })

  it('lets four wrong tries through, then locks for 30 seconds', () => {
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      const state = recordFailure(T0, storage)
      expect(state.fails).toBe(attempt)
      expect(state.locked).toBe(false)
      expect(readLockout(T0, storage).locked).toBe(false)
    }

    const fifth = recordFailure(T0, storage)
    expect(fifth.fails).toBe(5)
    expect(fifth.locked).toBe(true)
    expect(fifth.remainingMs).toBe(BASE_LOCK_MS)
    expect(readLockout(T0 + 10_000, storage).locked).toBe(true)
    expect(readLockout(T0 + 10_000, storage).remainingMs).toBe(20_000)
  })

  it('unlocks by itself when the penalty has passed', () => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) recordFailure(T0, storage)
    expect(readLockout(T0 + BASE_LOCK_MS - 1, storage).locked).toBe(true)
    expect(readLockout(T0 + BASE_LOCK_MS + 1, storage).locked).toBe(false)
    // The failure count is kept, so the next group doubles the penalty.
    expect(readLockout(T0 + BASE_LOCK_MS + 1, storage).fails).toBe(5)
  })

  it('grows the delay for each further group of five', () => {
    let now = T0
    let state = null
    for (let attempt = 0; attempt < 10; attempt += 1) {
      state = recordFailure(now, storage)
      if (state.locked) now += state.remainingMs + 1
    }
    // The tenth wrong try is the second group: 60 seconds, not 30.
    expect(state.fails).toBe(10)
    expect(state.remainingMs).toBe(BASE_LOCK_MS * 2)
    expect(readLockout(now, storage).fails).toBe(10)

    for (let attempt = 10; attempt < 15; attempt += 1) {
      state = recordFailure(now, storage)
    }
    expect(state.fails).toBe(15)
    expect(state.remainingMs).toBe(BASE_LOCK_MS * 4)
  })

  it('caps the lock at 15 minutes', () => {
    expect(penaltyMs(5)).toBe(30_000)
    expect(penaltyMs(10)).toBe(60_000)
    expect(penaltyMs(15)).toBe(120_000)
    expect(penaltyMs(60)).toBe(MAX_LOCK_MS)
    expect(penaltyMs(4)).toBe(0)
  })

  it('does not extend the sentence while already locked', () => {
    for (let attempt = 0; attempt < 5; attempt += 1) recordFailure(T0, storage)
    const locked = recordFailure(T0 + 5_000, storage)
    // Same deadline, so only 25 seconds remain.
    expect(locked.remainingMs).toBe(BASE_LOCK_MS - 5_000)
    expect(locked.fails).toBe(5)
  })

  it('clears after a correct PIN or recovery code', () => {
    for (let attempt = 0; attempt < 6; attempt += 1) recordFailure(T0, storage)
    clearLockout(storage)
    const state = readLockout(T0, storage)
    expect(state.fails).toBe(0)
    expect(state.locked).toBe(false)
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createPinRecord,
  createRecoveryRecord,
  generateRecoveryCode,
  getPinRecord,
  getRecoveryRecord,
  hasPin,
  hasRecoveryCode,
  isPinRecord,
  isSessionUnlocked,
  isValidPin,
  isValidRecoveryCode,
  lockNow,
  markUnlocked,
  removePin,
  savePin,
  saveRecoveryCode,
  verifyPin,
  verifyPinRecord,
  verifyRecoveryCode,
} from './pin'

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
    clear: () => {
      map.clear()
    },
  }
}

describe('pin', () => {
  beforeEach(() => {
    globalThis.localStorage = memoryStorage()
    globalThis.sessionStorage = memoryStorage()
  })

  afterEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  it('accepts exactly four digits', () => {
    expect(isValidPin('1234')).toBe(true)
    expect(isValidPin('0000')).toBe(true)
    expect(isValidPin('123')).toBe(false)
    expect(isValidPin('12345')).toBe(false)
    expect(isValidPin('12ab')).toBe(false)
    expect(isValidPin(null)).toBe(false)
  })

  it('round-trips a pin through createPinRecord + verifyPinRecord', async () => {
    const record = await createPinRecord('4321')
    expect(isPinRecord(record)).toBe(true)
    expect(record.length).toBe(4)
    expect(await verifyPinRecord(record, '4321')).toBe(true)
    expect(await verifyPinRecord(record, '0000')).toBe(false)
  })

  it('never stores the pin in plain text', async () => {
    const record = await createPinRecord('4321')
    const serialized = JSON.stringify(record)
    expect(serialized).not.toContain('4321')
    expect(serialized).not.toContain('"pin"')
    expect(record.algorithm).toBe('PBKDF2-SHA256')
    expect(record.iterations).toBeGreaterThanOrEqual(100_000)
  })

  it('salts every record, so equal pins hash differently', async () => {
    const a = await createPinRecord('4321')
    const b = await createPinRecord('4321')
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })

  it('rejects a tampered hash and a foreign salt', async () => {
    const record = await createPinRecord('4321')
    expect(await verifyPinRecord({ ...record, hash: 'AAAA' }, '4321')).toBe(false)
    expect(await verifyPinRecord({ ...record, salt: 'AAAA' }, '4321')).toBe(false)
  })

  it('savePin + getPinRecord + hasPin round trip', async () => {
    expect(hasPin()).toBe(false)
    await savePin('9876')
    expect(hasPin()).toBe(true)
    expect(getPinRecord()?.length).toBe(4)
    expect(await verifyPin('9876')).toBe(true)
    expect(await verifyPin('0000')).toBe(false)
  })

  it('savePin rejects an invalid pin', async () => {
    await expect(savePin('12')).rejects.toThrow()
  })

  it('verifyPin is false when no pin is set', async () => {
    expect(await verifyPin('1234')).toBe(false)
  })

  it('removePin clears both the pin and the recovery code', async () => {
    await savePin('9876')
    await saveRecoveryCode('12345678')
    expect(hasRecoveryCode()).toBe(true)
    removePin()
    expect(hasPin()).toBe(false)
    expect(getPinRecord()).toBeNull()
    expect(getRecoveryRecord()).toBeNull()
  })

  it('generates eight-digit recovery codes and verifies them by hash', async () => {
    const code = generateRecoveryCode()
    expect(isValidRecoveryCode(code)).toBe(true)
    expect(code).toHaveLength(8)

    await saveRecoveryCode(code)
    expect(hasRecoveryCode()).toBe(true)
    expect(localStorage.getItem('dukaan.recovery')).not.toContain(code)
    expect(await verifyRecoveryCode(code)).toBe(true)
    expect(await verifyRecoveryCode(code === '00000000' ? '11111111' : '00000000')).toBe(false)
  })

  it('recovery records use PBKDF2 with a random salt', async () => {
    const a = await createRecoveryRecord('12345678')
    const b = await createRecoveryRecord('12345678')
    expect(a.algorithm).toBe('PBKDF2-SHA256')
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })

  it('session unlock persists within a tab and clears on lock', () => {
    markUnlocked()
    expect(isSessionUnlocked()).toBe(true)
    lockNow()
    expect(isSessionUnlocked()).toBe(false)
  })
})

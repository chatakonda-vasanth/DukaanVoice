/**
 * Shop PIN and one-time recovery code.
 *
 * Both are hashed with PBKDF2-SHA-256 (see crypto.js) and a random salt; the
 * plain PIN/code never touches storage. The PIN is four digits, the recovery
 * code eight. The recovery code is shown once, at shop creation, so a
 * forgotten PIN can be reset without wiping the ledger.
 *
 * The lock is a deterrent, not encryption: the ledger lives in IndexedDB on
 * the same device. What it stops is a customer or a child opening the app in
 * the two seconds the shopkeeper is not looking at the phone.
 *
 * The unlocked flag lives in sessionStorage, so closing the tab locks again.
 */
import { hashSecret, isSecretRecord, randomBytes, verifySecret } from './crypto'

const PIN_KEY = 'dukaan.pin'
const RECOVERY_KEY = 'dukaan.recovery'
const UNLOCK_KEY = 'dukaan.unlocked'

export const PIN_LENGTH = 4
export const RECOVERY_LENGTH = 8

function safeStorage(kind) {
  const scope =
    typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : null
  if (!scope) return null
  try {
    return kind === 'session' ? scope.sessionStorage : scope.localStorage
  } catch {
    return null
  }
}

function readRecord(key) {
  const store = safeStorage('local')
  if (!store) return null
  try {
    const raw = store.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return isSecretRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeRecord(key, record) {
  const store = safeStorage('local')
  if (store) store.setItem(key, JSON.stringify(record))
  return record
}

/** A shop PIN is exactly four ASCII digits. */
export function isValidPin(pin) {
  return typeof pin === 'string' && new RegExp(`^[0-9]{${PIN_LENGTH}}$`).test(pin)
}

export function isValidRecoveryCode(code) {
  return typeof code === 'string' && new RegExp(`^[0-9]{${RECOVERY_LENGTH}}$`).test(code)
}

/** Build a storable PIN record. The salt is random; only the hash matters. */
export async function createPinRecord(pin) {
  if (!isValidPin(pin)) throw new Error('invalid pin')
  return { ...(await hashSecret(pin)), length: PIN_LENGTH }
}

export function isPinRecord(value) {
  return isSecretRecord(value) && value.length === PIN_LENGTH
}

export async function verifyPinRecord(record, pin) {
  if (!isPinRecord(record) || !isValidPin(pin)) return false
  return verifySecret(record, pin)
}

export function getPinRecord() {
  const record = readRecord(PIN_KEY)
  return record && record.length === PIN_LENGTH ? record : null
}

export function hasPin() {
  return getPinRecord() !== null
}

export async function savePin(pin) {
  return savePinRecord(await createPinRecord(pin))
}

/** Store a record that was hashed earlier (onboarding hashes before the
 * recovery screen, so the plain PIN is never kept around). */
export function savePinRecord(record) {
  if (!isPinRecord(record)) throw new Error('invalid pin record')
  return writeRecord(PIN_KEY, record)
}

export function removePin() {
  const store = safeStorage('local')
  if (store) {
    store.removeItem(PIN_KEY)
    store.removeItem(RECOVERY_KEY)
  }
  const session = safeStorage('session')
  if (session) session.removeItem(UNLOCK_KEY)
}

/** True only when the entered PIN matches the saved hash. */
export async function verifyPin(pin) {
  const record = getPinRecord()
  if (!record) return false
  return verifyPinRecord(record, pin)
}

/* ------------------------------------------------------------------ */
/* Recovery code                                                       */
/* ------------------------------------------------------------------ */

/** Eight random digits, unbiased. */
export function generateRecoveryCode() {
  let code = ''
  while (code.length < RECOVERY_LENGTH) {
    for (const byte of randomBytes(32)) {
      // Reject the biased top of the byte range before taking a digit.
      if (byte < 250) code += String(byte % 10)
      if (code.length === RECOVERY_LENGTH) break
    }
  }
  return code
}

export async function createRecoveryRecord(code) {
  if (!isValidRecoveryCode(code)) throw new Error('invalid recovery code')
  return { ...(await hashSecret(code)), length: RECOVERY_LENGTH }
}

export function getRecoveryRecord() {
  const record = readRecord(RECOVERY_KEY)
  return record && record.length === RECOVERY_LENGTH ? record : null
}

export function hasRecoveryCode() {
  return getRecoveryRecord() !== null
}

export async function saveRecoveryCode(code) {
  return writeRecord(RECOVERY_KEY, await createRecoveryRecord(code))
}

export async function verifyRecoveryCode(code) {
  const record = getRecoveryRecord()
  if (!record || !isValidRecoveryCode(code)) return false
  return verifySecret(record, code)
}

/* ------------------------------------------------------------------ */
/* Session                                                             */
/* ------------------------------------------------------------------ */

export function isSessionUnlocked() {
  const store = safeStorage('session')
  if (!store) return false
  try {
    return store.getItem(UNLOCK_KEY) === '1'
  } catch {
    return false
  }
}

export function markUnlocked() {
  const store = safeStorage('session')
  if (store) store.setItem(UNLOCK_KEY, '1')
}

export function lockNow() {
  const store = safeStorage('session')
  if (store) store.removeItem(UNLOCK_KEY)
}

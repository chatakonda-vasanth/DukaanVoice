/**
 * Password hashing for the shop PIN and the recovery code.
 *
 * PBKDF2-HMAC-SHA-256 through the Web Crypto API, with a fresh random salt per
 * secret and 210,000 iterations (the OWASP 2023 floor for PBKDF2-SHA-256).
 * Only the salt, iteration count and derived hash are stored — never the
 * secret itself.
 *
 * The hash is 256 bits, base64 encoded, and compared in constant time.
 */

export const PBKDF2_ITERATIONS = 210_000
const KEY_BITS = 256
const SALT_BYTES = 16

const encoder = new TextEncoder()

function subtle() {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto is not available on this browser')
  }
  return crypto.subtle
}

function bytesToBase64(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  if (typeof btoa === 'function') return btoa(binary)
  const buffer = globalThis.Buffer
  if (buffer) return buffer.from(bytes).toString('base64')
  throw new Error('No base64 encoder available')
}

function base64ToBytes(value) {
  const binary =
    typeof atob === 'function'
      ? atob(value)
      : globalThis.Buffer?.from(value, 'base64').toString('binary')
  if (typeof binary !== 'string') throw new Error('No base64 decoder available')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** Cryptographically random bytes, for salts and recovery codes. */
export function randomBytes(length) {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
    return bytes
  }
  // Extremely old environment: still better than a constant salt.
  for (let index = 0; index < length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  return bytes
}

/** Derive PBKDF2-SHA-256(secret, salt) and return it as base64. */
export async function deriveHash(secret, saltBase64, iterations = PBKDF2_ITERATIONS) {
  const key = await subtle().importKey('raw', encoder.encode(String(secret)), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await subtle().deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: base64ToBytes(saltBase64),
      iterations,
    },
    key,
    KEY_BITS,
  )
  return bytesToBase64(new Uint8Array(bits))
}

/**
 * Hash a secret with a new random salt.
 * @returns {Promise<{algorithm: string, iterations: number, salt: string, hash: string}>}
 */
export async function hashSecret(secret, iterations = PBKDF2_ITERATIONS) {
  const salt = bytesToBase64(randomBytes(SALT_BYTES))
  return {
    algorithm: 'PBKDF2-SHA256',
    iterations,
    salt,
    hash: await deriveHash(secret, salt, iterations),
  }
}

export function isSecretRecord(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    value.algorithm === 'PBKDF2-SHA256' &&
    typeof value.salt === 'string' &&
    value.salt.length > 0 &&
    typeof value.hash === 'string' &&
    value.hash.length > 0 &&
    Number.isInteger(value.iterations) &&
    value.iterations >= 10_000
  )
}

/** Compare without leaking where the first difference is. */
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return diff === 0
}

export async function verifySecret(record, secret) {
  if (!isSecretRecord(record) || typeof secret !== 'string' || secret.length === 0) return false
  try {
    const hash = await deriveHash(secret, record.salt, record.iterations)
    return timingSafeEqual(hash, record.hash)
  } catch {
    return false
  }
}

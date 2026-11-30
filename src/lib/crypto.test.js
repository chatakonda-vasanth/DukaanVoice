import { describe, expect, it } from 'vitest'
import {
  PBKDF2_ITERATIONS,
  deriveHash,
  hashSecret,
  isSecretRecord,
  randomBytes,
  verifySecret,
} from './crypto'

describe('crypto', () => {
  it('derives a stable PBKDF2-SHA-256 hash from a secret and salt', async () => {
    const record = await hashSecret('1234', 10_000)
    expect(record.salt).toBeTruthy()
    expect(record.hash).toBeTruthy()
    expect(record.iterations).toBe(10_000)
    expect(await deriveHash('1234', record.salt, 10_000)).toBe(record.hash)
  })

  it('uses the OWASP iteration floor by default', async () => {
    const record = await hashSecret('1234')
    expect(record.iterations).toBe(PBKDF2_ITERATIONS)
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(200_000)
  })

  it('produces a different hash for every salt', async () => {
    const a = await hashSecret('1234', 10_000)
    const b = await hashSecret('1234', 10_000)
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })

  it('verifies the right secret and rejects the wrong one', async () => {
    const record = await hashSecret('recovery-code', 10_000)
    expect(await verifySecret(record, 'recovery-code')).toBe(true)
    expect(await verifySecret(record, 'recovery-codf')).toBe(false)
    expect(await verifySecret(record, '')).toBe(false)
  })

  it('rejects malformed records instead of throwing', async () => {
    expect(await verifySecret(null, '1234')).toBe(false)
    expect(await verifySecret({ hash: 'x' }, '1234')).toBe(false)
    expect(isSecretRecord({ algorithm: 'SHA-256', salt: 'a', hash: 'b', iterations: 1 })).toBe(
      false,
    )
  })

  it('randomBytes returns the requested length and varies', () => {
    const a = randomBytes(16)
    const b = randomBytes(16)
    expect(a).toHaveLength(16)
    expect(Array.from(a)).not.toEqual(Array.from(b))
  })
})

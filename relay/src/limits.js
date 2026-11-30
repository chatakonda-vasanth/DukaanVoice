/**
 * Connection limits: allowed origins, a per-connection rate limit and the
 * session/idle caps. Pure functions and one tiny token bucket, so the rules
 * are testable without opening a socket.
 */

export const DEFAULT_LIMITS = {
  /** One audio chunk is ~640 bytes; 64 KiB leaves room for a text turn. */
  maxMessageBytes: 64 * 1024,
  /** A voice session is hard-capped at five minutes. */
  sessionMaxMs: 5 * 60 * 1000,
  /** No browser message for this long and the relay hangs up. */
  idleMs: 60 * 1000,
  /** Sustained messages per second, and how many may burst. */
  perSecond: 40,
  burst: 80,
  /** A read-only tool must come back from the phone within this window. */
  toolTimeoutMs: 5000,
}

const originList = (value) =>
  String(value || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

/**
 * `ALLOWED_ORIGINS` is an exact-match allow list. An empty list allows no
 * browser origin at all: a relay with no configured origin is not a relay
 * that accepts everyone.
 */
export function originsFrom(value) {
  return originList(value)
}

export function originAllowed(origin, allowed) {
  if (typeof origin !== 'string' || !origin) return false
  return originList(allowed).includes(origin)
}

/**
 * Token bucket. `now` is injectable so a test can advance the clock instead
 * of sleeping.
 */
export function createRateLimiter({ perSecond, burst, now = () => Date.now() }) {
  const capacity = Math.max(1, burst || DEFAULT_LIMITS.burst)
  const rate = Math.max(1, perSecond || DEFAULT_LIMITS.perSecond)
  let tokens = capacity
  let last = now()

  return {
    allow(at = now()) {
      const elapsed = Math.max(0, at - last)
      tokens = Math.min(capacity, tokens + (elapsed / 1000) * rate)
      last = at
      if (tokens < 1) return false
      tokens -= 1
      return true
    },
    get tokens() {
      return tokens
    },
  }
}

/** Byte length of one WebSocket frame, tolerant of Buffer/ArrayBuffer. */
export function messageSize(data) {
  if (typeof data === 'string') return Buffer.byteLength(data, 'utf8')
  if (data && typeof data.byteLength === 'number') return data.byteLength
  if (data && typeof data.length === 'number') return data.length
  return 0
}

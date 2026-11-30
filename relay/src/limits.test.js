import { describe, expect, it } from 'vitest'
import { createRateLimiter, messageSize, originAllowed, originsFrom } from './limits.js'

describe('allowed origins', () => {
  it('matches exactly, never by prefix', () => {
    const allowed = originsFrom('http://localhost:3000, https://shop.example')
    expect(originAllowed('http://localhost:3000', allowed)).toBe(true)
    expect(originAllowed('https://shop.example', allowed)).toBe(true)
    expect(originAllowed('http://localhost:3001', allowed)).toBe(false)
    expect(originAllowed('https://shop.example.evil.com', allowed)).toBe(false)
  })

  it('allows no browser origin when the list is empty', () => {
    expect(originAllowed('http://localhost:3000', [])).toBe(false)
    expect(originAllowed(undefined, ['http://localhost:3000'])).toBe(false)
    expect(originAllowed('', ['http://localhost:3000'])).toBe(false)
  })
})

describe('rate limit per connection', () => {
  it('allows a burst, then refuses until tokens refill', () => {
    let clock = 0
    const limiter = createRateLimiter({ perSecond: 10, burst: 3, now: () => clock })
    expect(limiter.allow()).toBe(true)
    expect(limiter.allow()).toBe(true)
    expect(limiter.allow()).toBe(true)
    expect(limiter.allow()).toBe(false)

    clock = 100
    expect(limiter.allow()).toBe(true)
    clock = 1000
    expect(limiter.allow()).toBe(true)
  })
})

describe('message size', () => {
  it('measures strings and binary frames', () => {
    expect(messageSize('abc')).toBe(3)
    expect(messageSize(new Uint8Array(10))).toBe(10)
    expect(messageSize(Buffer.alloc(64))).toBe(64)
    expect(messageSize(null)).toBe(0)
  })
})

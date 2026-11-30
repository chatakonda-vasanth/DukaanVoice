import { describe, expect, it } from 'vitest'
import {
  FALLBACK_AFTER_FAILURES,
  aiVoiceAvailable,
  createAiFallback,
  latencyMs,
  relayUrl,
  validProposal,
  validToolRequest,
} from './aiVoice'
import { VoiceSession } from './voiceSession'

class FakeSocket {
  static instances = []

  constructor(url) {
    this.url = url
    this.sent = []
    this.readyState = 0
    FakeSocket.instances.push(this)
  }

  open() {
    this.readyState = 1
    if (this.onopen) this.onopen()
  }

  send(data) {
    this.sent.push(JSON.parse(data))
  }

  close() {
    this.readyState = 3
    if (this.onclose) this.onclose()
  }

  receive(payload) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(payload) })
  }
}

describe('relay configuration', () => {
  it('turns http(s) URLs into WebSocket URLs and rejects junk', () => {
    expect(relayUrl('ws://localhost:8080')).toBe('ws://localhost:8080')
    expect(relayUrl('ws://localhost:8080/')).toBe('ws://localhost:8080')
    expect(relayUrl('https://relay.example')).toBe('wss://relay.example')
    expect(relayUrl('http://localhost:8080/socket')).toBe('ws://localhost:8080/socket')
    expect(relayUrl('not a url')).toBe('')
    expect(relayUrl('ftp://relay.example')).toBe('')
    expect(relayUrl('')).toBe('')
  })

  it('needs a URL, the toggle and the network', () => {
    // The URL is ambient build config, so state it: the rule holds only when
    // all three are true, whatever .env the developer running it has.
    expect(aiVoiceAvailable({ online: true, enabled: true, configured: false })).toBe(false)
    expect(aiVoiceAvailable({ online: false, enabled: true, configured: true })).toBe(false)
    expect(aiVoiceAvailable({ online: true, enabled: false, configured: true })).toBe(false)
    expect(aiVoiceAvailable({ online: true, enabled: true, configured: true })).toBe(true)
  })
})

describe('latency is measured, not hardcoded', () => {
  it('reports the gap between speech end and the first audio chunk', () => {
    expect(latencyMs(1000, 1120)).toBe(120)
    expect(latencyMs(1000, 1940)).toBe(940)
    expect(latencyMs(5000, 5000)).toBe(0)
  })

  it('returns null instead of a fake number for impossible timestamps', () => {
    expect(latencyMs(2000, 1000)).toBeNull()
    expect(latencyMs(0, 120_000)).toBeNull()
    expect(latencyMs(undefined, 1000)).toBeNull()
    expect(latencyMs('1000', 1200)).toBeNull()
  })

  it('times the first audio of a VoiceSession turn, once', async () => {
    FakeSocket.instances = []
    let clock = 1000
    const latencies = []
    const audio = []
    const session = new VoiceSession({
      url: 'ws://relay.test',
      WebSocketImpl: FakeSocket,
      now: () => clock,
      onLatency: (ms) => latencies.push(ms),
      onAudio: (data) => audio.push(data),
    })

    const connecting = session.connect()
    const socket = FakeSocket.instances[0]
    socket.open()
    await connecting

    expect(socket.sent[0]).toEqual({ type: 'start', lang: 'en' })
    expect(session.ready).toBe(true)

    session.markSpeechEnd(1000)
    clock = 1135
    socket.receive({ type: 'audio', data: 'AAAA' })
    clock = 1500
    socket.receive({ type: 'audio', data: 'BBBB' })

    expect(latencies).toEqual([135])
    expect(audio).toEqual(['AAAA', 'BBBB'])
    session.close()
  })
})

describe('fallback to Web Speech + rules', () => {
  it('drops to the rule parser after two consecutive failures', () => {
    const fallback = createAiFallback()
    expect(fallback.disabled).toBe(false)
    expect(fallback.failure()).toBe(false)
    expect(fallback.disabled).toBe(false)
    expect(fallback.failure()).toBe(true)
    expect(fallback.disabled).toBe(true)
    expect(fallback.failures).toBe(FALLBACK_AFTER_FAILURES)
  })

  it('a success resets the streak', () => {
    const fallback = createAiFallback()
    fallback.failure()
    fallback.success()
    expect(fallback.failure()).toBe(false)
    expect(fallback.disabled).toBe(false)
  })
})

describe('proposals arriving from the relay are validated again', () => {
  it('accepts a whole-rupee proposal and strips unknown fields', () => {
    const proposal = validProposal({
      type: 'proposal',
      id: 't1',
      name: 'add_sale',
      args: { customer_name: 'Ramesh', amount: 340, type: 'credit', items: [] },
    })
    expect(proposal).toEqual({
      id: 't1',
      name: 'add_sale',
      args: { customer_name: 'Ramesh', amount: 340, type: 'credit', items: [] },
    })
  })

  it('rejects floats, unknown tools and read-only tools posing as proposals', () => {
    expect(
      validProposal({
        type: 'proposal',
        name: 'add_sale',
        args: { customer_name: 'Ramesh', amount: 12.5 },
      }),
    ).toBeNull()
    expect(validProposal({ type: 'proposal', name: 'drop_table', args: {} })).toBeNull()
    expect(
      validProposal({ type: 'proposal', name: 'get_balance', args: { customer_name: 'Ramesh' } }),
    ).toBeNull()
  })

  it('only accepts the three read-only tools as tool requests', () => {
    expect(
      validToolRequest({
        type: 'tool_request',
        id: 'r1',
        name: 'get_balance',
        args: { customer_name: 'Ramesh' },
      }),
    ).toEqual({ id: 'r1', name: 'get_balance', args: { customer_name: 'Ramesh' } })
    expect(
      validToolRequest({
        type: 'tool_request',
        name: 'record_payment',
        args: { customer_name: 'Ramesh', amount: 200 },
      }),
    ).toBeNull()
  })
})

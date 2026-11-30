/**
 * The browser's side of the relay protocol.
 *
 * One WebSocket per voice session. Audio in (base64 16 kHz PCM), audio out
 * (base64 24 kHz PCM), proposals, and read-only tool requests. Nothing here
 * touches Dexie or the conversation state machine; the caller decides what a
 * proposal means and the existing confirm flow still gates every write.
 *
 * `WebSocketImpl` and `now` are injectable so the protocol can be tested with
 * a fake socket and a fake clock (see aiVoice.test.js).
 */

import { latencyMs } from './aiVoice'

const CONNECT_TIMEOUT_MS = 8000

export class VoiceSession {
  constructor({
    url,
    lang = 'en',
    WebSocketImpl = typeof WebSocket === 'function' ? WebSocket : null,
    now = () => Date.now(),
    onAudio,
    onProposal,
    onToolRequest,
    onTranscript,
    onInterrupt,
    onLatency,
    onError,
    onClose,
    onReady,
  } = {}) {
    this.url = url
    this.lang = lang
    this.Socket = WebSocketImpl
    this.now = now
    this.handlers = {
      onAudio,
      onProposal,
      onToolRequest,
      onTranscript,
      onInterrupt,
      onLatency,
      onError,
      onClose,
      onReady,
    }
    this.socket = null
    this.ready = false
    this.closed = false
    this.pendingLatency = null
  }

  /** Open the socket and ask the relay to start the Gemini session. */
  connect() {
    if (!this.Socket || !this.url) return Promise.reject(new Error('relay_unavailable'))
    if (this.ready) return Promise.resolve(this)

    return new Promise((resolve, reject) => {
      let settled = false
      let socket
      try {
        socket = new this.Socket(this.url)
      } catch {
        reject(new Error('relay_unavailable'))
        return
      }
      this.socket = socket

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try {
          socket.close()
        } catch {
          // ignore
        }
        reject(new Error('relay_timeout'))
      }, CONNECT_TIMEOUT_MS)

      const settle = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolve(this)
      }

      socket.onopen = () => {
        this.ready = true
        this.sendRaw({ type: 'start', lang: this.lang })
        settle(null)
        if (typeof this.handlers.onReady === 'function') this.handlers.onReady()
      }

      socket.onmessage = (event) => {
        this.handle(event && event.data)
      }

      socket.onerror = () => {
        settle(new Error('relay_unavailable'))
        this.emitError('relay_unavailable')
      }

      socket.onclose = () => {
        this.ready = false
        this.closed = true
        settle(new Error('relay_closed'))
        if (typeof this.handlers.onClose === 'function') this.handlers.onClose()
      }
    })
  }

  handle(raw) {
    let message
    try {
      message = JSON.parse(String(raw))
    } catch {
      return
    }
    if (!message || typeof message !== 'object') return

    switch (message.type) {
      case 'audio': {
        if (this.pendingLatency) {
          const measured = latencyMs(this.pendingLatency, this.now())
          this.pendingLatency = null
          if (measured !== null && typeof this.handlers.onLatency === 'function') {
            this.handlers.onLatency(measured)
          }
        }
        if (typeof message.data === 'string' && typeof this.handlers.onAudio === 'function') {
          this.handlers.onAudio(message.data)
        }
        break
      }
      case 'proposal':
        if (typeof this.handlers.onProposal === 'function') this.handlers.onProposal(message)
        break
      case 'tool_request':
        if (typeof this.handlers.onToolRequest === 'function') this.handlers.onToolRequest(message)
        break
      case 'transcript':
        if (typeof this.handlers.onTranscript === 'function') this.handlers.onTranscript(message)
        break
      case 'interrupted':
        if (typeof this.handlers.onInterrupt === 'function') this.handlers.onInterrupt()
        break
      case 'error':
        this.emitError(message.code || 'relay_error')
        break
      default:
        break
    }
  }

  emitError(code) {
    if (typeof this.handlers.onError === 'function') this.handlers.onError(code)
  }

  sendRaw(payload) {
    if (!this.socket || !this.ready || this.socket.readyState !== 1) return false
    try {
      this.socket.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  /** Start the latency clock: the moment the shopkeeper stopped speaking. */
  markSpeechEnd(at = this.now()) {
    this.pendingLatency = at
  }

  sendAudio(base64) {
    if (!base64) return false
    return this.sendRaw({ type: 'audio', data: base64 })
  }

  sendText(text) {
    if (!text) return false
    return this.sendRaw({ type: 'text', text })
  }

  sendToolResult(id, ok, result) {
    return this.sendRaw({ type: 'tool_result', id, ok, result })
  }

  close() {
    if (this.closed) return
    this.sendRaw({ type: 'stop' })
    this.closed = true
    this.ready = false
    try {
      if (this.socket) this.socket.close()
    } catch {
      // ignore
    }
    this.socket = null
  }
}

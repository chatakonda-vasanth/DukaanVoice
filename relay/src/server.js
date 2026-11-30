/**
 * Dukaan Voice relay.
 *
 * The browser talks to this process over one WebSocket; this process talks to
 * Gemini Live with the official SDK. The Gemini key exists only here.
 *
 *   browser  ──ws──▶  relay  ──wss──▶  Gemini Live
 *      ▲                 │
 *      └── proposals ────┘   (the browser confirms; the AI never commits)
 *
 * Everything the model asks for is validated before it is forwarded, and
 * read-only tools are answered from the phone's Dexie ledger.
 */

import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { envInt, envList, loadEnvFile } from './env.js'
import { DEFAULT_LIMITS, createRateLimiter, messageSize, originAllowed } from './limits.js'
import { READ_ONLY_TOOLS, validateToolCall } from './tools.js'
import { DEFAULT_MODEL, openGeminiSession } from './gemini.js'

loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)))

const PORT = envInt(process.env.PORT, 8080)
const HOST = process.env.HOST || '0.0.0.0'
const MODEL = process.env.GEMINI_LIVE_MODEL || DEFAULT_MODEL
const VOICE = process.env.GEMINI_VOICE || ''
const API_KEY = process.env.GEMINI_API_KEY || ''
const ALLOWED_ORIGINS = envList(process.env.ALLOWED_ORIGINS)
const LIMITS = {
  ...DEFAULT_LIMITS,
  maxMessageBytes: envInt(process.env.MAX_MESSAGE_BYTES, DEFAULT_LIMITS.maxMessageBytes),
  sessionMaxMs: envInt(process.env.SESSION_MAX_MS, DEFAULT_LIMITS.sessionMaxMs),
  idleMs: envInt(process.env.IDLE_MS, DEFAULT_LIMITS.idleMs),
  perSecond: envInt(process.env.RATE_PER_SECOND, DEFAULT_LIMITS.perSecond),
}

/**
 * The model is told, in as many words, that it cannot save. It may only
 * propose; the shopkeeper's spoken "haan" is what writes.
 */
const SYSTEM_INSTRUCTION = [
  'You are the voice of Dukaan Voice, a kirana shop ledger in India.',
  "Speak short, simple sentences in the shopkeeper's language (Telugu, Hindi or English).",
  'Money is always whole rupees. Never say paise or decimals.',
  'Use the tools for every ledger action. add_sale, record_payment, send_reminder, delete_last, ',
  'add_bill_item, set_price, apply_discount, remove_item and finish_bill are PROPOSALS: ',
  'they only show a read-back on the phone and the shopkeeper must confirm out loud. ',
  'Use the bill tools only while a bill is open; finish_bill only when the shopkeeper says the bill is done or asks for the total. ',
  'Never say an entry is saved, deleted or sent. Say what you are about to do and wait.',
  'get_balance, daily_summary and top_dues are read-only; use them to answer questions.',
  'Never invent a customer or an amount. If something is missing, ask one short question.',
].join(' ')

const send = (socket, payload) => {
  if (socket.readyState !== socket.OPEN) return
  try {
    socket.send(JSON.stringify(payload))
  } catch {
    // The socket closed between the check and the send; nothing to do.
  }
}

function respondToTool(client, call, response) {
  if (!client.session) return
  try {
    client.session.sendToolResponse({
      functionResponses: [{ id: call.id, name: call.name, response }],
    })
  } catch {
    send(client.socket, { type: 'error', code: 'tool_response_failed' })
  }
}

/** One validated function call from Gemini. */
function handleToolCall(client, call) {
  const validation = validateToolCall(call && call.name, call && call.args)
  if (!validation.ok) {
    send(client.socket, {
      type: 'tool_rejected',
      id: call && call.id,
      name: call && call.name,
      error: validation.error,
    })
    respondToTool(client, call, { error: validation.error })
    return
  }

  const { name, args } = validation.call

  if (READ_ONLY_TOOLS.has(name)) {
    // The ledger is on the phone. Ask it, then hand the answer back to Gemini.
    const timer = setTimeout(() => {
      client.pending.delete(call.id)
      respondToTool(client, call, { error: 'tool_timeout' })
    }, LIMITS.toolTimeoutMs)
    client.pending.set(call.id, { call, timer })
    send(client.socket, { type: 'tool_request', id: call.id, name, args })
    return
  }

  // A proposal can never write. The browser shows the read-back and asks.
  send(client.socket, { type: 'proposal', id: call.id, name, args })
  respondToTool(client, call, {
    status: 'awaiting_user_confirmation',
    note: 'Shown to the shopkeeper for spoken confirmation. Do not say it is saved.',
  })
}

function geminiCallbacks(client) {
  return {
    onopen: () => {
      send(client.socket, { type: 'ready', model: MODEL })
    },
    onmessage: (message) => {
      if (!message) return

      const content = message.serverContent
      if (content) {
        if (content.interrupted) send(client.socket, { type: 'interrupted' })

        const parts = content.modelTurn && content.modelTurn.parts
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (part && part.inlineData && part.inlineData.data) {
              send(client.socket, {
                type: 'audio',
                data: part.inlineData.data,
                mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
              })
            } else if (part && typeof part.text === 'string' && part.text) {
              send(client.socket, { type: 'text', text: part.text, role: 'model' })
            }
          }
        }

        if (content.inputTranscription && content.inputTranscription.text) {
          send(client.socket, {
            type: 'transcript',
            role: 'user',
            text: content.inputTranscription.text,
          })
        }
        if (content.outputTranscription && content.outputTranscription.text) {
          send(client.socket, {
            type: 'transcript',
            role: 'model',
            text: content.outputTranscription.text,
          })
        }
        if (content.turnComplete) send(client.socket, { type: 'turn_complete' })
      }

      const calls = (message.toolCall && message.toolCall.functionCalls) || []
      for (const call of calls) handleToolCall(client, call)
    },
    onerror: (error) => {
      send(client.socket, {
        type: 'error',
        code: 'gemini_error',
        message: error && error.message ? error.message : 'Gemini session error',
      })
    },
    onclose: (event) => {
      send(client.socket, {
        type: 'error',
        code: 'gemini_closed',
        message: event && event.reason ? event.reason : 'Gemini session closed',
      })
      try {
        client.socket.close(1011, 'gemini_closed')
      } catch {
        // already closed
      }
    },
  }
}

async function startSession(client, lang) {
  if (client.session || client.starting) return
  if (!API_KEY) {
    send(client.socket, { type: 'error', code: 'relay_not_configured' })
    return
  }

  client.starting = true
  try {
    client.session = await openGeminiSession({
      apiKey: API_KEY,
      model: MODEL,
      voiceName: VOICE,
      systemInstruction: `${SYSTEM_INSTRUCTION} The shopkeeper's app language code is ${String(
        lang || 'en',
      ).slice(0, 8)}.`,
      callbacks: geminiCallbacks(client),
    })
  } catch (error) {
    const missing = error && /Cannot find package|ERR_MODULE_NOT_FOUND/.test(String(error.message))
    send(client.socket, {
      type: 'error',
      code: missing ? 'relay_missing_sdk' : 'relay_unavailable',
      message: 'AI voice is not available',
    })
  } finally {
    client.starting = false
  }
}

function handleClientMessage(client, raw) {
  if (messageSize(raw) > LIMITS.maxMessageBytes) {
    client.socket.close(1009, 'message_too_large')
    return
  }
  if (!client.limiter.allow()) {
    client.socket.close(1008, 'rate_limited')
    return
  }

  client.lastMessageAt = Date.now()

  let message
  try {
    message = JSON.parse(String(raw))
  } catch {
    send(client.socket, { type: 'error', code: 'bad_json' })
    return
  }
  if (!message || typeof message !== 'object') return

  switch (message.type) {
    case 'start':
      startSession(client, message.lang)
      break
    case 'audio':
      if (typeof message.data === 'string' && message.data.length <= 40000 && client.session) {
        client.session.sendRealtimeInput({
          audio: { data: message.data, mimeType: 'audio/pcm;rate=16000' },
        })
      }
      break
    case 'text':
      if (typeof message.text === 'string' && message.text.trim() && client.session) {
        client.session.sendRealtimeInput({ text: message.text.slice(0, 500) })
      }
      break
    case 'tool_result': {
      const pending = client.pending.get(message.id)
      if (!pending) break
      client.pending.delete(message.id)
      clearTimeout(pending.timer)
      respondToTool(client, pending.call, {
        ok: message.ok !== false,
        result: message.result || { error: 'no_result' },
      })
      break
    }
    case 'stop':
      client.socket.close(1000, 'client_stop')
      break
    default:
      send(client.socket, { type: 'error', code: 'unknown_message' })
  }
}

function attach(socket) {
  const client = {
    socket,
    session: null,
    starting: false,
    lastMessageAt: Date.now(),
    limiter: createRateLimiter({ perSecond: LIMITS.perSecond, burst: LIMITS.burst }),
    pending: new Map(),
  }

  // Five minutes, then the relay hangs up. A live session left open is a bill.
  const sessionTimer = setTimeout(() => socket.close(1000, 'session_limit'), LIMITS.sessionMaxMs)
  // Idle: no browser message for a minute means nobody is talking. Poll at a
  // fraction of the limit so a short override still hangs up promptly.
  const idleTimer = setInterval(
    () => {
      if (Date.now() - client.lastMessageAt >= LIMITS.idleMs) socket.close(1000, 'idle')
    },
    Math.min(5000, Math.max(100, Math.floor(LIMITS.idleMs / 4))),
  )

  socket.on('message', (data) => handleClientMessage(client, data))
  socket.on('close', () => {
    clearTimeout(sessionTimer)
    clearInterval(idleTimer)
    for (const pending of client.pending.values()) clearTimeout(pending.timer)
    client.pending.clear()
    try {
      if (client.session) client.session.close()
    } catch {
      // already closed
    }
    client.session = null
  })
  socket.on('error', () => {
    try {
      socket.close(1011, 'socket_error')
    } catch {
      // ignore
    }
  })

  send(socket, { type: 'hello', model: MODEL, limits: { sessionMaxMs: LIMITS.sessionMaxMs } })
}

const server = http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    response.end(
      JSON.stringify({
        ok: true,
        model: MODEL,
        aiConfigured: Boolean(API_KEY),
        sessionMaxMs: LIMITS.sessionMaxMs,
      }),
    )
    return
  }
  response.writeHead(404, { 'Content-Type': 'text/plain' })
  response.end('Not found')
})

const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxMessageBytes })

server.on('upgrade', (request, socket, head) => {
  // Header only, never a key. Helpful when the relay sits behind a proxy:
  // it shows the Origin the allow list actually sees.
  console.log(`[relay] upgrade path=${request.url} origin=${request.headers.origin || '(none)'}`)
  if (!originAllowed(request.headers.origin, ALLOWED_ORIGINS)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    socket.destroy()
    return
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request)
  })
})

wss.on('connection', attach)

server.listen(PORT, HOST, () => {
  // Deliberately no key in this line (or anywhere else in the logs).
  console.log(
    `[relay] listening on http://${HOST}:${PORT} model=${MODEL} origins=${
      ALLOWED_ORIGINS.join(',') || '(none)'
    } key=${API_KEY ? 'set' : 'not set'}`,
  )
  if (!API_KEY) {
    console.log(
      '[relay] GEMINI_API_KEY is not set; AI voice sessions will report relay_not_configured.',
    )
  }
})

const shutdown = () => {
  for (const socket of wss.clients) socket.close(1001, 'shutting_down')
  server.close(() => process.exit(0))
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

/**
 * Configuration and small pure rules for the optional AI voice layer.
 *
 * The app is fully usable with none of this: AI voice needs a relay URL, the
 * relay needs a Gemini key, and the Settings toggle is off by default.
 */

import { getAiVoice } from './prefs'
import { PROPOSAL_TOOLS, READ_ONLY_TOOLS, validateToolCall } from '../../relay/src/tools.js'

/** Build-time relay URL, e.g. ws://localhost:8080 or https://relay.example. */
export const AI_VOICE_URL = String(import.meta.env.VITE_AI_VOICE_URL || '').trim()

/** After this many connection/session failures we stay on the rule parser. */
export const FALLBACK_AFTER_FAILURES = 2

/**
 * Turn whatever was configured into a WebSocket URL. http(s) is accepted so a
 * Cloud Run URL can be pasted as-is; anything else yields ''.
 */
export function relayUrl(raw = AI_VOICE_URL) {
  const value = String(raw || '').trim()
  if (!value) return ''
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') url.protocol = 'wss:'
    else if (url.protocol === 'http:') url.protocol = 'ws:'
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return ''
  }
}

/** Is a relay configured at all? (The toggle may still be off.) */
export function aiVoiceConfigured() {
  return Boolean(relayUrl())
}

/**
 * On = relay configured, online, and the shopkeeper turned it on.
 * `configured` is injectable so the rule can be tested without depending on
 * whatever VITE_AI_VOICE_URL the running environment happens to have.
 */
export function aiVoiceAvailable({
  online = true,
  enabled = getAiVoice(),
  configured = aiVoiceConfigured(),
} = {}) {
  return Boolean(enabled) && online && configured
}

/**
 * Speech-end → first audio chunk. Returns null for missing or impossible
 * timestamps instead of inventing a number; the chip is only shown for a real
 * measurement.
 */
export function latencyMs(speechEndedAt, firstAudioAt) {
  if (!Number.isFinite(speechEndedAt) || !Number.isFinite(firstAudioAt)) return null
  const value = firstAudioAt - speechEndedAt
  if (value < 0 || value > 60_000) return null
  return Math.round(value)
}

/** Counts failures so the app can drop to Web Speech after two in a row. */
export function createAiFallback(limit = FALLBACK_AFTER_FAILURES) {
  let failures = 0
  let disabled = false
  return {
    failure() {
      failures += 1
      if (failures >= limit) disabled = true
      return disabled
    },
    success() {
      failures = 0
    },
    reset() {
      failures = 0
      disabled = false
    },
    get failures() {
      return failures
    },
    get disabled() {
      return disabled
    },
  }
}

/**
 * A proposal from the relay is untrusted too. The relay already validated it;
 * this repeats the same check so a compromised or stale relay cannot push a
 * float, an unknown type or an over-long name into the confirmation card.
 *
 * @returns {null | {id: string, name: string, args: object}}
 */
export function validProposal(message) {
  if (!message || message.type !== 'proposal') return null
  const checked = validateToolCall(message.name, message.args)
  if (!checked.ok) return null
  if (!PROPOSAL_TOOLS.has(checked.call.name)) return null
  return { id: String(message.id || ''), name: checked.call.name, args: checked.call.args }
}

/** Same for a read-only lookup request. */
export function validToolRequest(message) {
  if (!message || message.type !== 'tool_request') return null
  const checked = validateToolCall(message.name, message.args)
  if (!checked.ok) return null
  if (!READ_ONLY_TOOLS.has(checked.call.name)) return null
  return { id: String(message.id || ''), name: checked.call.name, args: checked.call.args }
}

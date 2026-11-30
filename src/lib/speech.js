/**
 * Speech helpers: one-shot recognition with silence detection, speech output
 * and a short confirmation beep. Every function fails soft so the typed
 * fallback in the UI always stays usable.
 */

import { localeFor } from './translations'
import { DEFAULT_VOICE_RATE, getVoiceRate } from './prefs'

export function getRecognitionCtor() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

export function speechSupported() {
  return Boolean(getRecognitionCtor())
}

export function synthSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/** Pick an installed voice for the language, preferring local voices. */
function pickVoice(lang) {
  if (!synthSupported()) return null
  const code = localeFor(lang).slice(0, 2)
  const voices = window.speechSynthesis.getVoices()
  const matching = voices.filter((voice) => voice.lang && voice.lang.toLowerCase().startsWith(code))
  if (!matching.length) return null
  return matching.find((voice) => voice.localService) || matching[0]
}

/**
 * The voice we would speak this language with, or null when the phone has
 * none installed (common for Telugu on budget Android phones).
 *
 * @param {string} lang
 * @returns {SpeechSynthesisVoice | null}
 */
export function voiceFor(lang) {
  return pickVoice(lang)
}

/** True when speech output exists but this language has no voice. */
export function voiceMissingFor(lang) {
  return synthSupported() && !pickVoice(lang)
}

/** Below this confidence we ask the shopkeeper to repeat instead of guessing. */
export const LOW_CONFIDENCE = 0.6

/**
 * Read a confidence score from one SpeechRecognition result.
 *
 * Chrome reports 0 for results it is sure about on some Android builds, so 0
 * is treated as "unknown" rather than "terrible" and never triggers a retry.
 *
 * @returns {number | null}
 */
export function confidenceOf(result) {
  const alternative = result && result[0]
  const value = alternative && alternative.confidence
  return typeof value === 'number' && value > 0 ? value : null
}

/** True only for a real, low score. Unknown confidence passes through. */
export function isLowConfidence(confidence) {
  return typeof confidence === 'number' && confidence < LOW_CONFIDENCE
}

/**
 * Speak text aloud and resolve when the utterance ends.
 * Cancels anything already being spoken (we never talk over ourselves).
 */
export function speak(text, lang = 'en') {
  return new Promise((resolve) => {
    if (!text || !synthSupported()) return resolve()
    try {
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = localeFor(lang)
      utterance.rate = getVoiceRate() || DEFAULT_VOICE_RATE
      utterance.pitch = 1
      const voice = pickVoice(lang)
      if (voice) utterance.voice = voice

      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(guard)
        resolve()
      }
      // Some Android WebViews never fire onend; never hang the flow.
      const guard = setTimeout(finish, Math.max(3000, text.length * 110))
      utterance.onend = finish
      utterance.onerror = finish
      window.speechSynthesis.speak(utterance)
    } catch {
      resolve()
    }
  })
}

export function stopSpeaking() {
  try {
    if (synthSupported()) window.speechSynthesis.cancel()
  } catch {
    // ignore
  }
}

/** Short 880 Hz blip so the shopkeeper knows the mic is live. */
export function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.18)
    osc.onended = () => {
      try {
        ctx.close()
      } catch {
        // ignore
      }
    }
  } catch {
    // No audio context: continue silently.
  }
}

/**
 * Listen once and resolve with what was heard.
 *
 * Stops after `silenceMs` (default 8 s) without any new speech, or after
 * `maxMs` overall, whichever comes first.
 *
 * @returns {Promise<{text: string, reason: string, confidence: number | null}>}
 */
export function listenOnce({ lang = 'en', silenceMs = 8000, maxMs = 30000, onPartial } = {}) {
  return new Promise((resolve, reject) => {
    const Recognition = getRecognitionCtor()
    if (!Recognition) {
      reject(new Error('unsupported'))
      return
    }

    let recognition
    try {
      recognition = new Recognition()
    } catch {
      reject(new Error('unsupported'))
      return
    }

    recognition.lang = localeFor(lang)
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1

    let finalText = ''
    let interimText = ''
    let confidence = null
    let lastActivity = Date.now()
    let settled = false
    let ticker = null

    const cleanup = () => {
      if (ticker) clearInterval(ticker)
      ticker = null
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      try {
        recognition.stop()
      } catch {
        // already stopped
      }
    }

    const finish = (reason) => {
      if (settled) return
      settled = true
      const text = `${finalText} ${interimText}`.trim()
      cleanup()
      resolve({ text, reason, confidence })
    }

    recognition.onresult = (event) => {
      lastActivity = Date.now()
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]
        const chunk = result[0] ? result[0].transcript : ''
        if (result.isFinal) {
          finalText += ` ${chunk}`
          // Keep the worst final score: one doubtful word is enough to re-ask.
          const score = confidenceOf(result)
          if (score !== null) confidence = confidence === null ? score : Math.min(confidence, score)
        } else interim += ` ${chunk}`
      }
      interimText = interim
      const combined = `${finalText} ${interimText}`.trim()
      if (combined && typeof onPartial === 'function') onPartial(combined)
    }

    recognition.onerror = (event) => {
      const code = event.error || 'unknown'
      if (code === 'no-speech' || code === 'aborted') {
        finish('no-speech')
        return
      }
      settled = true
      cleanup()
      reject(new Error(code))
    }

    recognition.onend = () => finish('ended')

    ticker = setInterval(() => {
      const idle = Date.now() - lastActivity
      if (idle >= silenceMs) finish('silence')
      else if (idle >= maxMs) finish('timeout')
    }, 250)

    try {
      recognition.start()
    } catch {
      settled = true
      cleanup()
      reject(new Error('start-failed'))
    }
  })
}

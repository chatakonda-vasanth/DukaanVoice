/**
 * Microphone capture as 16 kHz PCM, and 24 kHz PCM playback.
 *
 * Browser-only: every function fails soft (no mic, no AudioContext, refused
 * permission) so the rule-parser path keeps working. The audio itself is only
 * ever held in memory and dropped when the turn ends.
 */

import {
  INPUT_RATE,
  OUTPUT_RATE,
  base64ToBytes,
  bytesToBase64,
  downsampleTo16k,
  floatToPcm16,
  pcm16ToFloat,
} from './pcm'

/** ~60 s of 16 kHz mono, so a stuck stream cannot grow without a bound. */
const MAX_SAMPLES = INPUT_RATE * 60

const AudioCtx = () =>
  typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext

/**
 * Start buffering the microphone as raw PCM.
 *
 * Nothing is sent until the caller decides the rules failed; `stop()` returns
 * the whole utterance as one base64 string.
 *
 * @returns {Promise<null | {stop: () => Promise<string>}>}
 */
export async function startPcmCapture() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return null
  if (typeof navigator.mediaDevices.getUserMedia !== 'function') return null
  const Ctx = AudioCtx()
  if (!Ctx) return null

  let stream = null
  let ctx = null
  let processor = null
  let source = null
  let sink = null
  const chunks = []
  let samples = 0
  let stopped = false

  const release = async () => {
    try {
      if (processor) processor.disconnect()
      if (source) source.disconnect()
      if (sink) sink.disconnect()
    } catch {
      // already disconnected
    }
    processor = null
    source = null
    sink = null
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop()
        } catch {
          // already stopped
        }
      }
    }
    stream = null
    if (ctx) {
      try {
        await ctx.close()
      } catch {
        // already closed
      }
    }
    ctx = null
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    })
    ctx = new Ctx()
    source = ctx.createMediaStreamSource(stream)
    processor = ctx.createScriptProcessor(4096, 1, 1)
    // A zero-gain sink keeps the processor alive without echoing the mic.
    sink = ctx.createGain()
    sink.gain.value = 0

    processor.onaudioprocess = (event) => {
      if (stopped || samples >= MAX_SAMPLES) return
      const input = event.inputBuffer.getChannelData(0)
      const down = downsampleTo16k(input, ctx ? ctx.sampleRate : INPUT_RATE)
      if (!down.length) return
      const pcm = floatToPcm16(down)
      chunks.push(pcm)
      samples += pcm.length
    }

    source.connect(processor)
    processor.connect(sink)
    sink.connect(ctx.destination)

    return {
      async stop() {
        if (stopped) return ''
        stopped = true
        await release()
        if (!chunks.length) return ''
        const joined = new Int16Array(samples)
        let offset = 0
        for (const chunk of chunks) {
          joined.set(chunk, offset)
          offset += chunk.length
        }
        chunks.length = 0
        return bytesToBase64(new Uint8Array(joined.buffer))
      },
    }
  } catch {
    await release()
    return null
  }
}

/**
 * Queue Gemini's 24 kHz PCM and play it back to back.
 *
 * `stop()` is the barge-in path: it silences the reply immediately when the
 * shopkeeper starts speaking (Gemini VAD or a mic tap).
 *
 * @returns {{ready: () => Promise<boolean>, push: (base64: string) => void,
 *   stop: () => void, get playing: () => boolean}}
 */
export function createPcmPlayer({ onFirstAudio, onIdle } = {}) {
  const player = {
    onIdle: onIdle || null,
    onFirstAudio: onFirstAudio || null,
    /** @type {AudioContext | null} */
    ctx: null,
    /** @type {AudioBufferSourceNode[]} */
    sources: [],
    nextTime: 0,
    pending: 0,
    first: false,
  }

  const ensure = async () => {
    const Ctx = AudioCtx()
    if (!Ctx) return false
    if (!player.ctx) {
      player.ctx = new Ctx()
      try {
        await player.ctx.resume()
      } catch {
        // A suspended context still plays once the gesture unlocks it.
      }
    }
    return true
  }

  const finish = () => {
    player.pending = Math.max(0, player.pending - 1)
    if (player.pending === 0) {
      player.first = false
      player.nextTime = 0
      if (typeof player.onIdle === 'function') player.onIdle()
    }
  }

  return {
    ready: ensure,
    push(base64) {
      if (!player.ctx) return
      const bytes = base64ToBytes(base64)
      if (bytes.length < 2) return
      const samples = pcm16ToFloat(bytes)
      const buffer = player.ctx.createBuffer(1, samples.length, OUTPUT_RATE)
      buffer.copyToChannel(samples, 0)

      const source = player.ctx.createBufferSource()
      source.buffer = buffer
      source.connect(player.ctx.destination)
      const startAt = Math.max(player.ctx.currentTime, player.nextTime)
      player.nextTime = startAt + buffer.duration
      player.pending += 1
      source.onended = () => {
        player.sources = player.sources.filter((entry) => entry !== source)
        finish()
      }
      player.sources.push(source)
      source.start(startAt)

      if (!player.first) {
        player.first = true
        if (typeof player.onFirstAudio === 'function') player.onFirstAudio()
      }
    },
    stop() {
      for (const source of player.sources) {
        try {
          source.onended = null
          source.stop()
        } catch {
          // already stopped
        }
      }
      player.sources = []
      player.pending = 0
      player.first = false
      player.nextTime = 0
      if (player.ctx) {
        try {
          player.ctx.close()
        } catch {
          // ignore
        }
        player.ctx = null
      }
    },
    get playing() {
      return player.pending > 0
    },
  }
}

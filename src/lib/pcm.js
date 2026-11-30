/**
 * Raw audio helpers for the optional AI voice path.
 *
 * Gemini Live takes raw 16-bit little-endian PCM at 16 kHz and answers with
 * the same format at 24 kHz. Browsers give us Float32 at the device rate, so
 * these pure functions do the conversion; they are used by the browser-only
 * `audioPcm.js` wiring and can be tested in Node.
 */

export const INPUT_RATE = 16000
export const OUTPUT_RATE = 24000

/** Float32 (-1..1) → Int16 little-endian PCM, clipped, not wrapped. */
export function floatToPcm16(samples) {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, Number(samples[i]) || 0))
    out[i] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff)
  }
  return out
}

/** Int16 PCM bytes (or an Int16Array) → Float32 (-1..1). */
export function pcm16ToFloat(bytes) {
  const view =
    bytes instanceof Int16Array
      ? bytes
      : new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  const out = new Float32Array(view.length)
  for (let i = 0; i < view.length; i += 1) out[i] = view[i] / 0x8000
  return out
}

/**
 * Average sample windows down to 16 kHz. Naive decimation aliases badly on
 * speech, so each output sample is the mean of its input window.
 */
export function downsampleTo16k(samples, sampleRate) {
  const rate = Number(sampleRate) || INPUT_RATE
  if (rate <= INPUT_RATE) return Float32Array.from(samples)
  const ratio = rate / INPUT_RATE
  const length = Math.floor(samples.length / ratio)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    const start = Math.floor(i * ratio)
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = start; j < end; j += 1) {
      sum += samples[j]
      count += 1
    }
    out[i] = count ? sum / count : 0
  }
  return out
}

/** Base64 for a Uint8Array, in the browser and in Node. */
export function bytesToBase64(bytes) {
  const view = new Uint8Array(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength)
  if (typeof Buffer !== 'undefined') return Buffer.from(view).toString('base64')
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode.apply(null, view.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Base64 → Uint8Array, in the browser and in Node. */
export function base64ToBytes(text) {
  if (typeof text !== 'string' || !text) return new Uint8Array(0)
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'))
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

/** Concatenate buffered PCM chunks into one base64 string. */
export function joinPcm(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const joined = new Int16Array(total)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.length
  }
  return bytesToBase64(new Uint8Array(joined.buffer))
}

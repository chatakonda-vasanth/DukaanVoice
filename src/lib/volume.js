/**
 * Live microphone level meter and the "too noisy" rule.
 *
 * The meter is separate from speech recognition: recognition hears words,
 * this hears *loudness*. A shop near a road or a fan can be loud enough that
 * recognition half-hears the bill, so we warn before that happens.
 *
 * `rmsFromSamples` and `isTooNoisy` are pure and unit-tested; the browser
 * wiring in `startVolumeMeter` fails soft (no mic, no AudioContext, or a
 * refused permission all just mean "no meter").
 */

/** RMS level (0..1 after scaling) above which a frame counts as noisy. */
export const NOISE_THRESHOLD = 0.14

/** Scale raw RMS (usually 0.01–0.2 for speech) into a 0..1 bar. */
export const LEVEL_GAIN = 6

/** Root-mean-square of a Float32 sample window. */
export function rmsFromSamples(samples) {
  if (!samples || samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i += 1) {
    const value = Number(samples[i]) || 0
    sum += value * value
  }
  return Math.sqrt(sum / samples.length)
}

/**
 * "Too noisy" needs sustained noise, not one cough: at least half of the
 * last ten frames must be above the threshold.
 *
 * @param {number[]} levels recent 0..1 levels, oldest first
 * @param {number} [threshold]
 */
export function isTooNoisy(levels, threshold = NOISE_THRESHOLD) {
  if (!Array.isArray(levels) || levels.length < 4) return false
  const window = levels.slice(-10)
  const hot = window.filter((level) => Number(level) >= threshold).length
  return hot >= Math.ceil(window.length / 2)
}

/**
 * Start sampling the microphone for a level meter.
 *
 * @param {{onLevel?: (level: number) => void, threshold?: number}} options
 * @returns {Promise<{stop: () => void} | null>} null when metering is impossible
 */
export async function startVolumeMeter({ onLevel, threshold = NOISE_THRESHOLD } = {}) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return null
  if (typeof navigator.mediaDevices.getUserMedia !== 'function') return null
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null

  let stream = null
  let ctx = null
  let rafId = null

  const stop = () => {
    if (rafId !== null) cancelAnimationFrame(rafId)
    rafId = null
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
        ctx.close()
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
    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    const buffer = new Float32Array(analyser.fftSize)

    const tick = () => {
      analyser.getFloatTimeDomainData(buffer)
      const level = Math.min(1, rmsFromSamples(buffer) * LEVEL_GAIN)
      if (typeof onLevel === 'function') onLevel(level)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return { stop, threshold }
  } catch {
    stop()
    return null
  }
}

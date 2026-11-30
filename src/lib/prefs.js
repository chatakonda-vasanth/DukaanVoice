const LARGE_TEXT_KEY = 'dukaan.largeText'
const VOICE_RATE_KEY = 'dukaan.voiceRate'
const TOUR_KEY = 'dukaan.tourDone'
const AI_VOICE_KEY = 'dukaan.aiVoice'

/** The three speaking speeds Settings offers. */
export const VOICE_RATES = [0.8, 0.95, 1.15]
export const DEFAULT_VOICE_RATE = 0.95

/** Is the optional 20%-larger text mode on? */
export function getLargeText() {
  try {
    return localStorage.getItem(LARGE_TEXT_KEY) === 'true'
  } catch {
    return false
  }
}

export function setLargeText(on) {
  try {
    localStorage.setItem(LARGE_TEXT_KEY, on ? 'true' : 'false')
  } catch {
    // Private mode: the choice simply does not survive a reload.
  }
}

/** Apply the flag to <html>; every rem-based size follows it. */
export function applyLargeText(on) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.largeText = on ? 'true' : 'false'
}

/** Speaking speed, one of VOICE_RATES. */
export function getVoiceRate() {
  try {
    const value = Number(localStorage.getItem(VOICE_RATE_KEY))
    return VOICE_RATES.includes(value) ? value : DEFAULT_VOICE_RATE
  } catch {
    return DEFAULT_VOICE_RATE
  }
}

export function setVoiceRate(rate) {
  if (!VOICE_RATES.includes(rate)) return
  try {
    localStorage.setItem(VOICE_RATE_KEY, String(rate))
  } catch {
    // Private mode: the speed applies until the tab closes.
  }
}

/**
 * Optional Gemini Live voice. Off unless the shopkeeper turns it on, and only
 * meaningful when VITE_AI_VOICE_URL is set at build time.
 */
export function getAiVoice() {
  try {
    return localStorage.getItem(AI_VOICE_KEY) === 'true'
  } catch {
    return false
  }
}

export function setAiVoice(on) {
  try {
    localStorage.setItem(AI_VOICE_KEY, on ? 'true' : 'false')
  } catch {
    // Private mode: the choice lasts this session only.
  }
}

/** Has the three-step first-use tour been completed or skipped? */
export function hasSeenTour() {
  try {
    return localStorage.getItem(TOUR_KEY) === 'true'
  } catch {
    return false
  }
}

export function setTourSeen() {
  try {
    localStorage.setItem(TOUR_KEY, 'true')
  } catch {
    // ignore
  }
}

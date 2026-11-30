import { expect } from '@playwright/test'

/**
 * Deterministic browser fakes for the voice flow.
 *
 * Everything the app talks to for audio is replaced *inside the page* before
 * React mounts:
 *
 *  - SpeechRecognition: the test queues one phrase with
 *    `window.__speakNext('Ramesh 340 rupees udhar')`, then the next mic tap
 *    returns exactly that phrase as a final result with high confidence.
 *  - speechSynthesis: "speaking" resolves on the next tick, and one English
 *    voice exists, so the read-back is spoken instead of the large-text
 *    fallback.
 *  - AudioContext: a stub, so the confirmation beep and the live volume meter
 *    never depend on real hardware.
 *
 * IndexedDB is NOT mocked: the tests exercise the real Dexie store in a fresh
 * browser context per test.
 */
export async function installVoiceMocks(page) {
  await page.addInitScript(async () => {
    // Skip onboarding: this context already has a shop, a PIN and an accepted
    // consent screen, and the session is unlocked. The PIN is hashed here with
    // the same PBKDF2 parameters the app uses, so nothing is stored in plain
    // text even in tests.
    localStorage.setItem('dukaan.consent', 'accepted')
    localStorage.setItem('dukaan.tourDone', 'true')
    localStorage.setItem('dukaan.lang', 'en')
    localStorage.setItem(
      'dukaan.shop',
      JSON.stringify({
        id: 'shop-e2e',
        name: 'Test Kirana',
        owner: 'Ramesh',
        type: 'kirana',
        phone: '',
        createdAt: 0,
      }),
    )

    const bytesFromBase64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
    const toBase64 = (bytes) => {
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary)
    }
    const salt = toBase64(Uint8Array.from({ length: 16 }, (_, i) => (i * 37 + 11) % 256))
    const hash = async (secret) => {
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        'PBKDF2',
        false,
        ['deriveBits'],
      )
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: bytesFromBase64(salt), iterations: 210000 },
        key,
        256,
      )
      return toBase64(new Uint8Array(bits))
    }
    localStorage.setItem(
      'dukaan.pin',
      JSON.stringify({
        algorithm: 'PBKDF2-SHA256',
        iterations: 210000,
        salt,
        hash: await hash('1234'),
        length: 4,
      }),
    )
    localStorage.setItem(
      'dukaan.recovery',
      JSON.stringify({
        algorithm: 'PBKDF2-SHA256',
        iterations: 210000,
        salt,
        hash: await hash('12345678'),
        length: 8,
      }),
    )
    sessionStorage.setItem('dukaan.unlocked', '1')

    // A queue, not a single phrase: the app can open the mic by itself after a
    // read-back ("haan"), and the test queues that answer in advance. `delay`
    // keeps the read-back on screen long enough to assert it.
    const utterances = []
    window.__speakNext = (text, confidence = 0.95, delay = 20) => {
      utterances.push({ text, confidence, delay })
    }

    class MockRecognition {
      start() {
        const said = utterances.shift() || null
        if (!said) {
          setTimeout(() => this.onerror && this.onerror({ error: 'no-speech' }), 5)
          return
        }
        setTimeout(() => {
          const alternative = { transcript: said.text, confidence: said.confidence }
          const result = { 0: alternative, length: 1, isFinal: true }
          if (this.onresult) this.onresult({ resultIndex: 0, results: [result] })
          if (this.onend) this.onend()
        }, said.delay ?? 20)
      }
      stop() {}
      abort() {}
    }
    window.SpeechRecognition = MockRecognition
    window.webkitSpeechRecognition = MockRecognition

    const voice = { lang: 'en-IN', localService: true, name: 'Mock English', default: true }
    // A plain utterance: the native class rejects an assignment of our fake
    // voice, which would silently stop every read-back before speak().
    class MockUtterance {
      constructor(text) {
        this.text = text
        this.lang = ''
        this.rate = 1
        this.pitch = 1
        this.voice = null
        this.onend = null
        this.onerror = null
      }
    }
    window.SpeechSynthesisUtterance = MockUtterance
    // Everything the app said, in order, so a test can assert a read-back even
    // while the status area has moved on to "Listening…".
    window.__spoken = []
    const fakeSynth = {
      speak(utterance) {
        window.__spoken.push(String(utterance.text || ''))
        setTimeout(() => utterance.onend && utterance.onend(), 1)
      },
      cancel() {},
      getVoices: () => [voice],
      addEventListener() {},
      removeEventListener() {},
    }
    // speechSynthesis is a read-only accessor on window: assign a getter.
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fakeSynth })

    // Just enough AudioContext for beep() and the unused volume meter.
    const node = () => ({ connect: () => node() })
    window.AudioContext = class {
      constructor() {
        this.currentTime = 0
        this.destination = node()
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { value: 0 },
          connect: () => node(),
          start() {},
          stop() {},
          onended: null,
        }
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect: () => node(),
        }
      }
      createMediaStreamSource() {
        return node()
      }
      createAnalyser() {
        return {
          fftSize: 1024,
          connect() {},
          getFloatTimeDomainData() {},
        }
      }
      close() {}
    }
  })
}

/** Open the app on the home screen with the mocks installed (unlocking if needed). */
export async function openApp(page) {
  await installVoiceMocks(page)
  await page.goto('/')
  const mic = page.getByRole('button', { name: 'Tap the mic and speak' })
  if (!(await mic.isVisible().catch(() => false))) {
    for (const digit of '1234') {
      await page.getByRole('button', { name: digit, exact: true }).click()
    }
  }
  await expect(mic).toBeVisible()
}

/** Queue one phrase and tap the mic. */
export async function speak(page, text) {
  await page.evaluate((phrase) => window.__speakNext(phrase), text)
  await page.getByRole('button', { name: 'Tap the mic and speak' }).click()
}

/** Open the typed fallback and save one sentence through it. */
export async function typeSentence(page, text) {
  const toggle = page.getByRole('button', { name: 'Type instead' })
  if (await toggle.isVisible()) await toggle.click()
  await page.locator('#typed-sale').fill(text)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
}

/** Answer the current yes/no question by tapping the big button. */
export async function answer(page, label) {
  await page.getByRole('button', { name: label, exact: true }).click()
}

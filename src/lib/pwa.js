/**
 * "Add to home screen" plumbing.
 *
 * Chrome fires `beforeinstallprompt` when the app is installable; we hold on
 * to the event so our own big button can trigger the real prompt later. iOS
 * Safari never fires it, so `isStandalone` plus the install hint text covers
 * that case.
 */

/** True when the app is already running from the home screen. */
export function isStandalone() {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true
    return Boolean(window.navigator && window.navigator.standalone)
  } catch {
    return false
  }
}

/**
 * Watch for the install prompt.
 *
 * @param {(event: any | null) => void} onAvailable called with the prompt
 *   event when installable, and with null once installed or unavailable
 * @returns {() => void} unsubscribe
 */
export function watchInstallPrompt(onAvailable) {
  if (typeof window === 'undefined') return () => {}

  const onPrompt = (event) => {
    // Keep the browser's mini-infobar away; the app has its own button.
    event.preventDefault()
    onAvailable(event)
  }
  const onInstalled = () => onAvailable(null)

  window.addEventListener('beforeinstallprompt', onPrompt)
  window.addEventListener('appinstalled', onInstalled)
  return () => {
    window.removeEventListener('beforeinstallprompt', onPrompt)
    window.removeEventListener('appinstalled', onInstalled)
  }
}

/** Show the saved install prompt. Resolves to 'accepted' or 'dismissed'. */
export async function promptInstall(event) {
  if (!event || typeof event.prompt !== 'function') return 'dismissed'
  try {
    await event.prompt()
    const choice = await event.userChoice
    return choice && choice.outcome ? choice.outcome : 'dismissed'
  } catch {
    return 'dismissed'
  }
}

/**
 * Optional cloud backup with Firebase Auth (Google sign-in).
 *
 * Everything here is lazy: the Firebase SDK is only downloaded when the build
 * has VITE_FIREBASE_* values and the shopkeeper taps "Sign in with Google".
 * With no configuration the app runs exactly as before, fully local.
 */
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

export function cloudConfigured() {
  return Boolean(config.apiKey && config.authDomain && config.projectId && config.appId)
}

let loaded = null

async function load() {
  if (!cloudConfigured()) return null
  if (!loaded) {
    loaded = Promise.all([import('firebase/app'), import('firebase/auth')]).then(
      ([appModule, authModule]) => {
        const app = appModule.getApps().length
          ? appModule.getApp()
          : appModule.initializeApp(config)
        return { auth: authModule, instance: authModule.getAuth(app) }
      },
    )
  }
  return loaded
}

/** The signed-in user, or null. Resolves immediately when not configured. */
export async function currentCloudUser() {
  const firebase = await load()
  if (!firebase) return null
  return firebase.instance.currentUser
    ? { uid: firebase.instance.currentUser.uid, email: firebase.instance.currentUser.email }
    : null
}

/** Subscribe to sign-in state. Returns an unsubscribe function. */
export function watchCloudUser(onChange) {
  let stopped = false
  let unsubscribe = () => {}
  if (!cloudConfigured()) {
    onChange(null)
    return () => {}
  }
  load()
    .then((firebase) => {
      if (!firebase || stopped) return
      unsubscribe = firebase.auth.onAuthStateChanged(firebase.instance, (user) => {
        onChange(user ? { uid: user.uid, email: user.email } : null)
      })
    })
    .catch(() => onChange(null))
  return () => {
    stopped = true
    unsubscribe()
  }
}

/** Opens the Google popup. Returns the user, or null when unavailable. */
export async function signInWithGoogle() {
  const firebase = await load()
  if (!firebase) return null
  const provider = new firebase.auth.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const result = await firebase.auth.signInWithPopup(firebase.instance, provider)
  return result.user ? { uid: result.user.uid, email: result.user.email } : null
}

export async function signOutCloud() {
  const firebase = await load()
  if (!firebase) return
  await firebase.auth.signOut(firebase.instance)
}

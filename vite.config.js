import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev server binds to 0.0.0.0 so a cloud preview panel can reach it.
// Extra preview hostnames are supplied per process, never hard-coded:
//   DUKAAN_ALLOWED_HOSTS=host-a,host-b npm run dev
const extraAllowedHosts = (process.env.DUKAAN_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean)

/**
 * Build-time Content-Security-Policy. The runtime CSP lives in `public/_headers`
 * for static hosts; this meta tag keeps it working on hosts that ignore that
 * file. Origins for the optional Worker and Supabase are taken from env so a
 * build without them stays locked down.
 */
function cspPlugin(env) {
  const origins = new Set(["'self'"])
  for (const key of ['VITE_PARSE_API', 'VITE_SUPABASE_URL', 'VITE_AI_VOICE_URL']) {
    const value = env[key]
    if (value) {
      try {
        const url = new URL(value)
        origins.add(url.origin)
        if (url.protocol === 'https:') origins.add(url.origin.replace('https:', 'wss:'))
        if (url.protocol === 'http:') origins.add(url.origin.replace('http:', 'ws:'))
      } catch {
        // Ignore malformed env values; CSP stays strict.
      }
    }
  }
  // Optional Firebase Auth (Google sign-in) needs its endpoints; without the
  // env values the policy stays as tight as before.
  const firebase = Boolean(env.VITE_FIREBASE_API_KEY)
  const firebaseOrigins = firebase
    ? [
        'https://identitytoolkit.googleapis.com',
        'https://securetoken.googleapis.com',
        'https://www.googleapis.com',
        'https://firebaseinstallations.googleapis.com',
      ]
    : []
  const connect = [
    ...origins,
    ...firebaseOrigins,
    'https://*.supabase.co',
    'wss://*.supabase.co',
  ].join(' ')
  const policy = [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com data:',
    "img-src 'self' data: blob:",
    `connect-src ${connect}`,
    firebase ? "frame-src 'self' https://*.firebaseapp.com" : "frame-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ')

  return {
    name: 'dukaan-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`
      return html.replace('</title>', `</title>\n    ${meta}`)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), tailwindcss(), cspPlugin(env)],
    server: {
      host: '0.0.0.0',
      port: 3000,
      ...(extraAllowedHosts.length ? { allowedHosts: extraAllowedHosts } : {}),
      // The preview panel exposes exactly one port, so the AI voice relay
      // rides the same origin: `/relay` is stripped before it reaches the
      // relay, which only ever sees its own paths. `ws: true` carries the
      // WebSocket upgrade. The browser's own Origin header is forwarded
      // untouched (no changeOrigin), so the relay's exact-match allow list
      // still applies to real browser traffic.
      proxy: {
        '/relay': {
          target: 'ws://127.0.0.1:8080',
          ws: true,
          changeOrigin: false,
          rewrite: (path) => path.replace(/^\/relay/, '') || '/',
          // The app imports relay/src/tools.js directly (source path
          // /relay/src/tools.js). Those module requests must be served by
          // Vite, not forwarded to the relay, or the app cannot boot. Real
          // relay paths and the WebSocket upgrade still pass through.
          bypass(req) {
            if (req.url && req.url.startsWith('/relay/src/')) return req.url
            return undefined
          },
        },
      },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.{js,jsx}', 'worker/**/*.test.js', 'relay/src/**/*.test.js'],
    },
  }
})

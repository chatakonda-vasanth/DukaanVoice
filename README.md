# Dukaan Voice

Voice-first sales and udhar ledger for small Indian shops. A shopkeeper speaks
("Ramesh, 340 rupees, udhar") and the app writes the entry, updates the
customer's due, and reads it back for confirmation. Everything works offline on
the phone: there is no backend, no account, and no internet requirement.

Languages: Telugu, Hindi, English (mixed freely in one sentence).

## Quick start (one command)

Requires Docker Engine with Compose v2.

```bash
docker compose up
```

Then open **http://localhost:3000**. No `.env` file and no secret keys are
needed. The default command starts only the `app` service; the first run builds
the production image, and the service has a healthcheck. Add `--build` after
changing the code. AI voice is optional; see [AI voice relay with
Docker](#ai-voice-relay-with-docker).

## Features

- **Voice entry** with a live volume meter and a "too noisy" warning.
- **Low confidence retry**: utterances below 0.6 confidence are re-asked; two
  unclear turns escalate to a typed text box so voice is never a dead end.
- **Read-back confirmation** before anything is saved; amounts over 5,000 need
  a second "haan".
- **Two-no editable card**: saying no twice opens a form to fix amount,
  customer and type.
- **Delete last entry + 10 s Undo**.
- **Balance check, today's total, top dues, WhatsApp reminder** (a `wa.me`
  link the shopkeeper taps; nothing is sent by the app).
- **Customers** tab: search by name or phone, tap a customer for their whole
  account — balance, full history, call, WhatsApp reminder, record a payment,
  edit or add. Voice can open it too: "Ramesh ka account dikhao".
- **Daily summary** for any past day (date picker): cash / UPI / credit
  totals, an inline SVG bar chart, top three dues, and a CSV export guarded
  against formula injection.
- **Settings** covers language, large text, voice speed, PIN, JSON backup and
  restore (the file never contains the PIN or recovery code), a privacy
  notice, and a typed-DELETE erase.
- **Offline banner**, microphone-denied help, missing-Telugu-voice fallback
  (large text + ✓ / ✗).
- **First-launch onboarding** (spoken language, shop profile, 4-digit PIN,
  one-time recovery code) and a **PIN lock screen** on every launch.
- **Optional Google sign-in via Firebase Auth** for cloud backup, plus
  **optional AI fallback** (Cloudflare Worker) and **optional Supabase sync**
  with Row Level Security. The app is complete without any of them.
- **PWA**: installable, offline shell and font caching.

## Architecture

```mermaid
flowchart TD
  UI[React components<br/>Home, DailySummary, TextEntry] --> SM[Conversation state machine<br/>conversation.js]
  SM --> P[Rule parser<br/>parser.js, numbers.js, fuzzy.js]
  SM --> DB[(IndexedDB via Dexie)]
  UI --> SP[Speech<br/>speech.js, volume.js]
  UI --> REM[Reminder<br/>reminder.js -> wa.me]
  UI --> CSV[CSV export<br/>csv.js]
  UI -. optional .-> LLM[LLM client<br/>llm.js]
  LLM -. POST /api/parse .-> W[Cloudflare Worker<br/>worker/src]
  W --> P
  W -. optional .-> OR[OpenRouter free model]
  UI -. optional .-> SYNC[Sync client<br/>sync.js]
  SYNC -. anon auth .-> SB[(Supabase<br/>RLS per user)]
  DB <-. pull/push .-> SYNC
  SW[Service worker<br/>public/sw.js] --> UI
```

## Tech stack

- **App:** React 18, Vite 6, Tailwind CSS 4, plain JavaScript
- **Local data:** Dexie on IndexedDB, Web Crypto (PBKDF2) for the PIN
- **Voice:** browser Web Speech API with an on-device rule parser; optional
  Gemini Live relay (Node WebSocket + `@google/genai`)
- **PWA:** service worker, manifest, offline shell and font cache
- **Optional cloud:** Supabase sync, Firebase Auth/Cloud backup, Cloudflare
  Worker AI fallback
- **Container:** multi-stage Docker build (Node build → nginx static server on
  port 3000), Docker Compose
- **Tests:** Vitest, Playwright and axe-core

## Run without Docker

```bash
npm install
npm run dev          # http://localhost:3000
```

The app is fully usable with no environment variables set. `npm ci` also works
and uses the lockfile exactly.

### Scripts

| Script | What it does |
| --- | --- |
| `docker compose up` | Build and serve the production app at `http://localhost:3000` |
| `npm run dev` | Vite dev server on `0.0.0.0:3000` |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Preview the production build |
| `npm test` | Vitest unit tests (app + worker) |
| `npm run test:e2e` | Playwright end-to-end + axe-core accessibility |
| `npm run lint` | ESLint |
| `npm run format` / `npm run format:check` | Prettier |
| `npm run typecheck` | `tsc` (strict config, JS not yet checked) |

### Environment variables

All optional. Copy `.env.example` to `.env` and fill in what you need.

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_PARSE_API` | app `.env` | URL of the optional Cloudflare Worker (`https://.../api/parse`) |
| `VITE_AI_VOICE_URL` | app `.env` / Docker build arg | WebSocket URL of the optional Gemini relay; unset means Settings shows AI voice as not set up |
| `VITE_SUPABASE_URL` | app `.env` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | app `.env` | Supabase anon (public) key |
| `GEMINI_API_KEY` | relay environment | Gemini key; never reaches the browser, never committed |
| `ALLOWED_ORIGINS` | relay / Worker var | Exact browser origins allowed (the compose relay defaults to `http://localhost:3000`) |
| `OPENROUTER_API_KEY` | Worker secret | OpenRouter key; never reaches the browser |
| `OPENROUTER_MODEL` | Worker var | Must end in `:free` |

## Optional services

### AI voice relay with Docker

The app is complete without this. To add the Gemini Live relay:

1. Set `GEMINI_API_KEY` in your shell (or an untracked `.env`); never commit
   it.
2. Set `VITE_AI_VOICE_URL=ws://localhost:8080` so the browser knows where the
   relay is.
3. Start both services with the `ai` profile:

```bash
docker compose --profile ai up --build
```

Without a key the relay still starts and logs `key=not set`; the app simply
keeps using on-phone voice. With the relay configured, open **Settings** and
turn on **Use AI voice**. The relay's `GET /health` reports whether a key is
configured and never returns the key.

### AI fallback (Cloudflare Worker)

See `worker/README.md`. Rules run first on the server; the model is only
called when rules give up. Names and phones are masked before the prompt, and
the model can never save anything without the spoken confirmation.

```bash
cd worker
npx wrangler secret put OPENROUTER_API_KEY
# edit wrangler.toml: ALLOWED_ORIGINS
npx wrangler deploy
```

### Supabase sync

Apply `supabase/schema.sql` to a Supabase project with anonymous sign-ins
enabled. Each device gets its own `auth.uid()`; RLS isolates rows per user.

## Security

- **CSP** is shipped both as a build-time meta tag and as `public/_headers`.
  `connect-src` is limited to `'self'`, Supabase and the configured Worker.
- **PIN and recovery code** are hashed with PBKDF2-SHA-256 (WebCrypto, random
  16-byte salt, 210,000 iterations) and compared in constant time. Nothing is
  stored in plain text. Five wrong tries lock the keypad for 30 seconds, then
  60, then 120, capped at 15 minutes; the app locks itself after two minutes
  in the background. The lock is still a deterrent, not disk encryption.
- **Cloud backup** is optional and off by default. Firebase config is read from
  `VITE_FIREBASE_*` env values; the SDK is loaded lazily only when the
  shopkeeper taps Google sign-in. Without those values the feature is hidden
  and nothing leaves the phone.
- **RLS** is enabled and forced on both tables; every row is scoped to
  `auth.uid()`.
- **CSV export** guards against formula injection.
- **Worker** validates input and output with zod, rate-limits per IP, and masks
  names/phones before sending them to a model.
- **Containers** are multi-stage: the app image builds with `npm ci` and ships
  only `dist/` on nginx (no source, no `node_modules`, no dev server), and the
  relay image installs production dependencies and runs as the unprivileged
  `node` user. Build contexts exclude `.git`, `.env`, logs and test output, and
  no secret is ever build-arg or layer.

## Testing

```bash
npm test                 # 296 unit tests (Vitest: app, Worker, relay)
npm run test:e2e:install # once per machine: browser + system libraries
npm run test:e2e         # Playwright: sale, payment, balance, delete+undo,
                         # two-no editable card, offline, plus axe-core a11y
```

The e2e tests mock `SpeechRecognition`, `speechSynthesis` and `AudioContext`
so no real microphone or audio hardware is needed. Chromium is launched with
fake media devices. On Linux, `npm run test:e2e:install` needs `sudo` (it
installs the GTK/NSS/font packages Chromium links against); CI does this in
`.github/workflows/ci.yml`.

### Docker and CI verification

`.github/workflows/ci.yml` has two jobs:

- **Test and build** — installs from the lockfile, then lint, format check,
  type check, unit tests, production build, and the Playwright + axe-core
  end-to-end suite.
- **Docker build and Compose smoke test** — `docker compose config --quiet`,
  `docker compose build`, `docker compose up -d --wait` with no `.env` and no
  keys, then asserts the real app: HTML title and `#root` on `/`, the
  `X-Frame-Options: DENY` header, `manifest.webmanifest` served as
  `application/manifest+json`, `sw.js` present, a deep route (`/settings`)
  returning the SPA shell, and a hashed `/assets/*.js` bundle. It then starts
  the relay under the `ai` profile **without** a key and asserts `/health`
  reports `aiConfigured:false` and the log says `key=not set`, and finally
  tears the stack down.

That is the same checks the hackathon asks for, so a green run on `main` is
the evidence for the Docker requirements.

## Deploy

### Static app

Any static host (Cloudflare Pages, Netlify, Vercel) works:

1. `npm run build`
2. Upload `dist/`.
3. Make sure the host reads `public/_headers` (Cloudflare Pages and Netlify
   do) for the CSP and security headers. On other hosts, copy those headers
   into the host's configuration.
4. Set `VITE_PARSE_API`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` as
   build-time environment variables if you use the optional services, then
   rebuild.

### Worker

See `worker/README.md`.

### Service worker

`public/sw.js` is registered only in production builds and caches the shell
plus web fonts for offline use.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `docker compose up` says the port is already allocated | Something else owns 3000 (often `npm run dev`). Stop it, or change the host side of `ports:` in `docker-compose.yml`. |
| The page loads but shows stale content after a change | The image is built at start only. Re-run `docker compose up --build`. |
| `docker compose` is not recognised | Install Docker Engine with the Compose v2 plugin; this file uses the `services:` schema with no `version:` key. |
| Settings says "AI voice is not set up" | Expected. Set `GEMINI_API_KEY` and `VITE_AI_VOICE_URL`, then rebuild: the value is baked in at build time. On-phone voice keeps working without it. |
| The relay logs `key=not set` | It started without `GEMINI_API_KEY`. That is not an error; live sessions answer `relay_not_configured`. |
| The relay closes with 403 on the WebSocket | `ALLOWED_ORIGINS` must contain the exact browser origin, e.g. `http://localhost:3000`. |
| Microphone does nothing | Voice needs a secure context (`localhost` or HTTPS) and Chrome/Android works best; use the text box otherwise. |
| `npm test` cannot find `fake-indexeddb` | Run `npm ci` first; tests use the lockfile's exact versions. |
| Playwright fails on missing system libraries | `npm run test:e2e:install` once per machine (needs `sudo` on Linux). |

## 2-minute demo script

1. Open the app, pick a language (say Telugu), create the shop, then set a
   4-digit PIN and save the recovery code. The three-step tour speaks "say a
   sale, hear it back, say haan". Notice the large text.
2. Tap the big mic, say "Ramesh 340 rupees udhar". The app reads it back.
3. Tap ✓ (or say "haan"). "Saved. Ramesh's total due is 1240 rupees."
4. Tap the mic again, say "Ramesh balance" -> "Ramesh owes 900 rupees."
5. Type "Ramesh ne 200 diye" in the text box, tap Save, tap Yes ->
   "Saved. Ramesh paid 200 rupees. 700 rupees still due."
6. Type "delete last entry", tap Yes -> "Last entry deleted." Tap Undo ->
   "Entry is back."
7. Type "Ramesh 10000 rupees udhar", tap Yes -> "10000 rupees is over 5,000.
   Say haan again to save." Tap Yes to confirm.
8. Tap "Daily summary" -> today's totals, the bar chart, top dues and the CSV
   export button; pick an earlier date to review that day.
9. Tap "Customers" -> search, open Ramesh, send a reminder, record a payment.
   Type "Ramesh ka account dikhao" on Home to open him by voice as well.
   Settings -> "Show the tour again", voice speed, and a JSON backup.
10. Turn on airplane mode -> the offline banner appears; typing still saves.
11. Reload: the lock screen appears. Enter the PIN; the ledger is still there.
    "Forgot PIN?" accepts the recovery code and asks for a new PIN.

## Known limitations

- The rule parser covers the seed customers (Ramesh, Rajesh, Lakshmi, Suresh,
  Fatima) and any new name spoken before the amount; other pronunciations may
  need the typed fallback.
- Speech recognition depends on the browser's engine (Chrome on Android works
  best); iOS Safari support varies.
- The AI fallback uses free models, which are slower and less accurate than
  the rules; the Worker gives them a 6 s budget and silently keeps the rule
  result on failure.
- The rate limiter is in-memory per isolate: a deterrent, not a billing
  guarantee. Add Cloudflare rate-limiting rules in front for that.
- The PIN lock is a deterrent, not encryption. The Firebase cloud backup
  stores nothing yet beyond the sign-in state (the same Supabase table is the
  sync target); the ledger is never uploaded by the PIN flow.
- Supabase sync is pull-missing-then-push with a 1.5 s debounce; conflicts
  are last-write-wins by `updated_at` and are not merged field by field.
- The TypeScript migration is staged (see `docs/typescript-migration.md`); the
  codebase is still plain JavaScript.
- Mic, TTS, install prompt and notifications-less reminder flow cannot be
  exercised by the cloud preview; test on a real phone.
- `npm install` reports 3 known vulnerabilities in transitive dependencies;
  `npm audit fix --force` is not applied to avoid breaking changes.

# Optional AI voice relay

A small Node WebSocket server that gives Dukaan Voice an optional Gemini Live
voice layer. **The app does not need it.** With no relay, no key and no
network, the app still runs on Web Speech + the on-device rule parser.

```
browser ──ws──▶ relay ──wss──▶ Gemini Live
   ▲               │
   └── proposals ──┘   browser confirms out loud; the AI never commits
```

## What it guarantees

- **The key stays here.** `GEMINI_API_KEY` is read from `relay/.env` or the
  environment. It is never sent to the browser, never logged, never bundled.
- **Every function call is validated** (`src/tools.js`): known tool, whole
  rupees only (1–1,000,000), known type (`credit`/`cash`/`upi`), customer name
  2–60 letters, at most 3 items of 60 characters. A rejected call is answered
  to Gemini with an error and never becomes a proposal.
- **The AI cannot save.** `add_sale`, `record_payment`, `send_reminder` and
  `delete_last` go to the browser as a `proposal`; the relay answers Gemini
  `awaiting_user_confirmation`. The browser shows the existing read-back and
  needs the existing spoken `haan` (two for amounts over ₹5,000).
- **Read-only tools run on the phone.** `get_balance`, `daily_summary` and
  `top_dues` come back as a `tool_request`; the browser answers from Dexie and
  the relay hands that result to Gemini to speak.
- **Limits:** exact-match `ALLOWED_ORIGINS` (empty = no browser allowed),
  64 KiB max message, token-bucket rate limit per connection, a five-minute
  session cap and a 60-second idle hang-up. Audio is held in memory only.

## Run locally

```bash
cd relay
npm install
cp .env.example .env          # then put your Gemini key in .env
npm start
```

Then point the app at it (`.env` in the project root, then restart `npm run dev`):

```bash
VITE_AI_VOICE_URL="ws://localhost:8080"
```

The app's Settings toggle stays off until that URL is set. Open Settings and
turn on **Use AI voice**.

`GET /health` returns the model, whether a key is configured, and the session
cap — never the key.

## Protocol (browser ⇄ relay)

Browser → relay:

| message | purpose |
| --- | --- |
| `{type:"start", lang}` | open the Gemini Live session (idempotent) |
| `{type:"audio", data}` | base64 raw PCM, 16-bit LE, 16 kHz |
| `{type:"text", text}` | text turn (used when the mic buffer is empty) |
| `{type:"tool_result", id, ok, result}` | answer to a `tool_request` |
| `{type:"stop"}` | close the session |

Relay → browser:

| message | purpose |
| --- | --- |
| `{type:"hello"}` / `{type:"ready"}` | connected / Gemini session open |
| `{type:"audio", data}` | base64 raw PCM, 24 kHz |
| `{type:"proposal", id, name, args}` | validated write proposal |
| `{type:"tool_request", id, name, args}` | read-only tool to run on the phone |
| `{type:"interrupted"}` | Gemini VAD heard the shopkeeper speak |
| `{type:"error", code}` | `relay_not_configured`, `relay_unavailable`, … |
| `{type:"transcript", role, text}` | input/output transcript (display only) |

## Cloud Run later

The server listens on `PORT`/`0.0.0.0` and needs no filesystem, so it deploys
as-is once a container exists:

```bash
gcloud run deploy dukaan-relay \
  --source relay \
  --set-env-vars GEMINI_LIVE_MODEL=gemini-3.8-live,ALLOWED_ORIGINS=https://your-app.example \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest
```

Cloud Run terminates TLS, so the browser uses `wss://…` for
`VITE_AI_VOICE_URL`. Add that origin to the app's CSP (the Vite config does it
from the same env value).

# Optional: AI fallback for Dukaan Voice

`POST /api/parse` turns one spoken sentence into the same shape the app's rule
parser returns. It is **not** required — with no Worker deployed, the app is a
pure offline ledger with rules only.

## What the Worker guarantees

- **The rule parser runs first, on the server.** The Worker imports the app's
  own `src/lib/parser.js`. If rules understand the sentence (any intent other
  than `unknown` at ≥ 0.6 confidence) the model is never called and no rate
  limit is spent.
- **The key never leaves the server.** `OPENROUTER_API_KEY` is a Worker secret;
  the browser only knows the endpoint URL.
- **Input and output are validated with zod** (`worker/src/parse.js`). The
  request is `.strict()`, so extra fields — a phone, an address, a balance —
  are rejected with 400 instead of being forwarded to a model.
- **Names and phones are masked before the prompt.** Customer names become
  `[NAME_1]`, `[NAME_2]` … and any 10-digit number becomes `[PHONE]`. The label
  → customer id mapping stays in the Worker and is restored in the response, so
  the model only ever sees tokens.
- **Rate limit per IP**: 20 model calls a minute (`CF-Connecting-IP`), answered
  with 429 + `Retry-After`. Rule-parser answers are never limited.
- **Strict CORS**: `ALLOWED_ORIGINS` is an exact-match list. An unknown origin
  gets 403, and preflight only allows `POST` with `Content-Type`. Empty list
  means no browser origin is allowed.
- **The model cannot save anything.** Its answer is only a reading: the app
  still reads it back and needs a spoken "haan" before IndexedDB is touched.
  The model also cannot invent a customer — an unknown `customerLabel` maps to
  no customer id at all.
- **Free models only**: `OPENROUTER_MODEL` must end in `:free`, otherwise the
  Worker falls back to `meta-llama/llama-3.2-3b-instruct:free`.

## Deploy

```bash
cd worker
npx wrangler secret put OPENROUTER_API_KEY   # paste the key in the prompt
# edit wrangler.toml: set ALLOWED_ORIGINS to your app's origin
npx wrangler deploy
```

Then set the endpoint in the app's `.env` and rebuild:

```
VITE_PARSE_API="https://dukaan-parse.<you>.workers.dev/api/parse"
```

## Test it

```bash
npx vitest run worker
```

The tests stub `fetch`, so no key and no network are needed.

## Limits worth knowing

- The limiter is in-memory per isolate: good enough to stop a runaway device,
  not a billing guarantee. Add Cloudflare's rate-limiting rules in front for
  that.
- Free models are slower and less accurate than the rules; the app gives them a
  6 s budget and silently keeps the rule result if the call fails.

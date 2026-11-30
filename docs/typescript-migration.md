# Strict TypeScript migration plan

Dukaan Voice is plain JavaScript/JSX today. The build and tests pass, but the
type system cannot catch the shape mistakes that bit us during development
(mis-named customer ids, `source: 'llm'` leaking into the wrong draft, a
`balance` that was a string instead of an integer). This document is the
agreed plan for moving to `strict` TypeScript without a risky single-shot
rewrite.

## Where we are

- `tsconfig.json` sets `"strict": true`, `"allowJs": true`, `"checkJs": false`
  and includes the whole `src`, `e2e` and `worker/src`. `npm run typecheck`
  therefore parses every file and reports syntax/resolution errors, but does
  not yet type-check JS bodies.
- Only `src/lib/conversation.js` carries a `// @ts-check` pragma (added when
  the state machine was written). `src/lib/parser.js` has full JSDoc on its
  public functions.
- A probe (`tsc --checkJs` over the pure core) reports **73 errors across
  `parser.js`, `numbers.js`, `fuzzy.js`, `csv.js` and `reminder.js`**, and
  **217 errors across 10 modules** including `conversation.js`. Almost all
  are implicit `any` and missing index signatures, not real logic bugs.

## Goal

Every module under `src/lib` and `worker/src` is either `.ts` or covered by
`checkJs` with zero errors, and `npm run typecheck` is a real gate in CI. The
UI components (`src/components`, `src/App.jsx`) follow once the libraries are
typed, because their prop shapes are derived from the libraries.

## Phases

### Phase 0 — Baseline (done)

- `tsconfig.json` strict, `checkJs: false`, included in CI.
- `npm run typecheck` exists. It will not fail on implicit `any` today.
- `src/lib/conversation.js` previously carried a `// @ts-check` pragma; it was
  removed in this phase so the baseline is green. The pragma (and the JSDoc
  fixes it needs) return in Phase 2.

### Phase 1 — Pure core, JSDoc first (2–3 days)

Modules with no React, no IndexedDB, no DOM: `numbers.js`, `fuzzy.js`,
`csv.js`, `reminder.js`, `volume.js` (pure helpers), `parser.js`.

Work per module:

1. Add `// @ts-check` and `@param`/`@returns`/`@typedef` JSDoc for every
   exported function. Reuse the existing typedefs in `conversation.js` as a
   model.
2. Add a sibling entry to `tsconfig.typed.json` (`extends` the base config,
   overrides `checkJs: true`, `include` just that module) so the module can be
   type-checked in isolation before the rest of the codebase is ready.
3. Fix the errors the compiler reports. Most are one-line annotations.
4. Add the module to the `include` of the strict config only when it is clean.

**Exit criterion:** `src/lib/numbers.js`, `fuzzy.js`, `csv.js`, `reminder.js`,
`volume.js`, `parser.js` are all in the `checkJs` allow-list with zero errors.
Estimated effort: 2–3 days, mostly JSDoc.

### Phase 2 — State machine and data layer (1 week)

`conversation.js` (state machine) and `db.js` (Dexie).

- `conversation.js` already has `@typedef`s for `Draft`, `QueryDraft`,
  `State`, `Effect`, `StepResult`. Finish the annotations: type every helper
  parameter (`parsed`, `customer`, `ctx`, `draft`, `messages`) and the
  `applyCorrection`/`route`/`confirm` signatures. Add `source?: 'rules'|'llm'`
  to the `Draft` typedef (it is currently missing, which is the one real type
  bug the probe found).
- `db.js`: wrap Dexie with a typed schema (`Dexie` generic tables) and type
  the returned rows. Seed data and `addCustomer`/`saveSale`/`savePayment`/
  `deleteLastTransaction`/`restoreTransaction` get explicit return types.
- Add `llm.js`, `sync.js`, `speech.js`, `pwa.js`, `volume.js` (browser
  wiring) with JSDoc.

**Exit criterion:** the whole `src/lib` directory passes `checkJs: true`.
Estimated effort: 1 week.

### Phase 3 — Convert to `.ts` (1–2 weeks)

Once JSDoc is complete, conversion is mechanical:

1. Rename each library module from `.js` to `.ts` in the order above.
2. Convert JSDoc typedefs into real `interface`/`type` declarations and
   remove the `@ts-check` pragma.
3. Replace `import` of `.js` with the new extension; update `vite.config.js`
   test include globs and the Worker import path
   (`../../src/lib/parser.js` in `worker/src/index.js`).
4. Turn on `noUnusedLocals` and `noUnusedParameters` in `tsconfig.json`.

The UI components (`src/App.jsx`, `src/components/*.jsx`) convert in the same
pass, deriving prop types from the now-typed libraries. `src/main.jsx` becomes
`src/main.tsx`.

### Phase 4 — Worker and e2e (3 days)

- `worker/src/parse.js` and `index.js`: convert to TypeScript, keep the zod
  schemas as the single source of truth for runtime validation. The Worker
  already validates both directions with zod, so the TS types should be
  `z.infer<typeof ...>`.
- `e2e/*.js`: convert to `.ts` using Playwright's own types. Low priority;
  keep as JS if the cost outweighs the benefit.

### Phase 5 — Hard gates

- `checkJs: true` (or `.ts` everywhere) is required to pass CI.
- Add `tsc --noEmit` as a required step before `npm run build` in
  `package.json` (`"build": "tsc -b && vite build"`).
- Remove the `allowJs` escape hatch once no `.js` files remain under `src`
  and `worker/src`.

## Risks and notes

- **Dexie generics**: Dexie's typed table API has changed across versions;
  pin the version (`dexie@^4.0.11`) before typing the schema and avoid
  `as any` casts in the data layer.
- **Vite + TS**: Vite handles `.ts`/`.tsx` natively; no plugin changes are
  needed beyond `@vitejs/plugin-react`, which already supports JSX in TS.
- **Worker bundling**: wrangler compiles TypeScript itself; the
  `compatibility_date` and `main` field in `worker/wrangler.toml` must point
  at the new extension.
- **Do not** convert `src/lib/parser.js` in isolation from its test file:
  `parser.test.js` imports from it and the import path must move together.
- **No behaviour changes** are permitted in any phase. Each phase must keep
  `npm test`, `npm run build` and `npm run test:e2e` green.

## Estimated total

Roughly three weeks of one developer's time, mostly JSDoc and annotations
rather than logic. Phases 1 and 2 are the bulk of it; phases 3–5 are
mechanical and can be done file by file.

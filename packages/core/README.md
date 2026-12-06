# @cleanfin/core

UI-free client logic: Jellyfin API client, auth / Quick Connect, profile store,
device-profile builder, playback decisions, progress reporting, settings model.

## Rules

- **No DOM.** Core must run unchanged in a browser, a Web Worker, Node (tests)
  and must stay portable in concept to a future native client.
- **No dependency on `@cleanfin/platform` or `@cleanfin/ui`.** Platform-specific
  services come in through the interfaces defined here (`KeyValueStorage`,
  `DeviceInfo`, …). The platform adapters satisfy them structurally; the
  compile-time check lives in `apps/tv/src/platform-contract.ts`.

## How "no DOM" is enforced

`tsconfig.json` uses `"lib": ["ES2020", "WebWorker"]` instead of `DOM`.
The WebWorker lib contains exactly the web APIs core needs – `fetch`,
`Request`/`Response`/`Headers`, `AbortController`, `URL`/`URLSearchParams`,
`TextEncoder`, timers, `console` – but no `document`, `window`, `HTMLElement`
or `localStorage`, so DOM usage is a type error. `"types": []` keeps
`@types/node` out as well.

The WebWorker lib also declares a few worker-only globals (`self`,
`postMessage`, `importScripts`, `navigator`, `location`, `indexedDB`,
`caches`); ESLint forbids those in `packages/core` via `no-restricted-globals`.

Note: when `apps/tv` type-checks, core's sources are compiled with the app's
DOM lib. That is fine – the check above runs on `pnpm --filter @cleanfin/core typecheck`
(part of `pnpm typecheck`).

Tests run in Vitest's `node` environment (Node 22 has `fetch`).

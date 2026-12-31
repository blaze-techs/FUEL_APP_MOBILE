# FuelPro: notes for AI agents

Read this first, then [`AGENTS.md`](../../AGENTS.md), which has the detailed and
most recent rules. Checked against the code on 2026-12-31.

## What it runs on

| Part           | Now                                                                 |
| -------------- | ------------------------------------------------------------------- |
| App            | React 19, TypeScript, Vite                                          |
| Data and login | Supabase (`app_kv` rows, Postgres tables, private storage)          |
| Hosts          | Cloudflare Pages (`functions/`) and Vercel (`api/`), both from main |
| Android        | Capacitor                                                           |
| Desktop        | Electron                                                            |
| Photo reading  | Google Gemini through `api/gemini-ocr.ts` (`GEMINI_API_KEY`)        |

Clerk and the Railway backend are gone. Firebase is no longer the database; it
is only an optional backup target in `lib/cloudStorage.ts`.

## Rules

1. Never commit secrets, `release/` or `android/fuelpro.keystore`.
2. Never push to `main`. A push to `main` goes live on both hosts.
3. Before a pull request: `npm run check`, `npx eslint .`,
   `npx prettier --check "src/**/*.{ts,tsx}"`, `npx vitest run`,
   `npm audit --omit=dev --audit-level=high` and `npm run build:static`.
4. Add a dated note to `AGENTS.md` for anything the next session must know.

## Faults listed here in July 2026

| Listed fault                 | State on 2026-12-31                                                                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 61 TypeScript errors         | None left                                                                                                                                                                             |
| 46 npm vulnerabilities       | 18 left, none critical, all in build tools except two moderate ones in the desktop updater                                                                                            |
| "Rotate exposed API keys"    | A Railway token was published in the git history in June 2026 and must be deleted in Railway. No other known key was found there. Keys shared in chats or files must also be replaced |
| Vercel environment variables | Set by the owner in Vercel. The photo reader needs `GEMINI_API_KEY`                                                                                                                   |
| CI/CD pipeline               | In place: checks on every pull request, deploy and exact-version check after a merge                                                                                                  |
| Automated tests              | In place: Vitest and Playwright                                                                                                                                                       |

## ⚠ Wrapper Freshness / Update Guarantee (non-negotiable)

## Why this exists

The .exe (Electron desktop) and .apk (Capacitor Android) wrappers load the
live site, so content updates reach users instantly — BUT app-shell updates
sometimes were buried because the wrappers were only rebuilt manually. This
section is mandatory reading for any session that touches packaging.

### The freshness rules (enforced in CI)

1. `.github/workflows/wrappers.yml` rebuilds BOTH wrappers on EVERY push to
   main AND daily on a cron, publishing to the continuously-updated
   `wrappers-latest` GitHub Release. Never rely on a manual local build —
   the CI keeps wrappers fresh automatically.
2. The desktop .exe reads its updates via `electron-updater` from the
   GitHub Releases feed. It downloads the new installer in the background
   and installs on next quit, so users never have to re-download. The
   publish config lives in `package.json` (`build.win.publish`).
3. The Android .apk loads the live site via Capacitor `server.url =
https://fuel-app-mobile.pages.dev/` (in `capacitor.config.ts`), so its
   content is always current. Only app-shell changes require a new build,
   which the CI now publishes on every push.
4. If you must build manually, ALWAYS `npm run build` (Vite) before
   `electron-builder` / `gradlew`, and `npm ci --legacy-peer-deps` first —
   stale build caches are the #1 cause of a 'stale wrapper' report.
5. NEVER commit the `release/` output or `android/fuelpro.keystore` — they
   are gitignored (build artifacts + a self-signed sideload key). The CI
   generates its own keystore on the runner.

### Docs / user guidance to keep current

- Release page `.github/workflows/wrappers.yml` publishes
  `wrappers-latest` — point users to THAT (not the one-off v1.0.0 release).
- Play Protect block on Android: expected for a first-time self-signed cert;
  tell users 'Install anyway' is safe; a real Play listing removes it.

Remember: if you didn't rebuild the wrapper when you changed the site, the
wrapper is stale — and the CI will rebuild it on the next push anyway.

# AGENTS.md — Better Rail monorepo

Instructions for AI coding agents working in this repository. Read `README.md` and the README of the app you touch
first; they explain how each part runs and deploys.

## Layout (Bun workspaces)

| Path                | What                                                                                    | Runtime                                                        |
| ------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `apps/mobile`       | Expo / React Native app + Swift (`targets/`) and Kotlin (`android-native/`) native code | iOS, Android, watchOS                                          |
| `apps/api`          | Backend: timetable, rides, devices, fares, SIRI realtime, punctuality                   | Cloudflare Worker (Elysia, D1, KV, Durable Objects, Container) |
| `apps/web`          | better-rail.co.il + web timetable                                                       | Cloudflare Worker (TanStack Start)                             |
| `apps/conductor`    | Discord bot + email feedback bridge                                                     | Cloudflare Worker                                              |
| `apps/egress-proxy` | Fixed-IP relay for the MOT SIRI API                                                     | Bun on a fixed-IP host                                         |
| `packages/stations` | Shared station list, search, photos                                                     | library                                                        |

More specific instructions live next to the code: `apps/mobile/targets/CLAUDE.md` (iOS/watch targets) and
`apps/mobile/tools/apple-preview/CLAUDE.md`. The `israel-gtfs` skill in `.claude/skills/` documents the MOT GTFS and
SIRI feeds.

## Commands (from the repository root)

```bash
bun install                 # installs every workspace
bun run lint                # oxlint + oxfmt --check
bun run lint:fix
bun run test                # all workspaces
bun run mobile:test | api:test | web:test | conductor:test | egress-proxy:test
bun run api:compile         # tsc for the Worker and the Bun entrypoints
bun run web:compile
bun run api:dev             # wrangler dev on :8787
bun run web:dev             # :3000
```

Use **Bun** as the package manager and test runner; don't introduce npm, yarn or pnpm lockfiles. Before calling a
change done, run that workspace's tests and type check, plus `bun run lint`.

On a machine with little memory, a full `bun install` can be killed; install one workspace at a time instead, e.g.
`bun install --filter @better-rail/api --frozen-lockfile --network-concurrency=8 --concurrent-scripts=1`.

## Rules that are easy to break

- **The API contract doesn't change.** The mobile app, iOS/watch widgets, the Android widget and the web app all call
  `https://api.better-rail.co.il/api/v1` and expect the legacy payload shapes, which are byte-for-byte compatible with
  the old Israel Railways API. Shipped app versions can't be updated, so don't rename fields or change status codes;
  only add.
- **Station IDs** are the Israel Railways `3700`-style numbers everywhere a client sees them. GTFS `stop_id` mapping
  stays inside the API (`data/station-mapping.json`, `rail-stations-geo.json`).
- **Time zones:** Workers run in UTC. Timetable strings are Israel wall-clock time; convert them with
  `apps/api/src/utils/israel-time.ts`, never with the system time zone.
- **Configuration in the API** is read through getters (`src/config.ts`, `variable()` in `src/runtime.ts`), because
  `env` only exists inside a handler. Don't read `env` at module top level.
- **Elysia runs with `aot: false`.** Workers forbid `new Function`.
- **D1 limits:** a statement binds at most 100 parameters, so batch writes are chunked (see
  `siri/platform-store.ts`). Schema changes go in `apps/api/src/db/schema.sql`, must stay idempotent
  (`IF NOT EXISTS`), and comments there must not contain `;` (the file is split on it).
- **Privacy:** never log push tokens, device ids, device secrets or SIRI keys. Device routes answer 404 for every auth
  failure on purpose.
- **Rides push real notifications.** Keep `RIDES_ENABLED=false` locally unless you're testing against your own device.
- **Localization:** user-facing strings go in all four locales (`he`, `en`, `ru`, `ar`), in the mobile app
  (`src/i18n/*.json`), the API (`src/locales`) and the native targets (`*.lproj`, Android `res`). Layouts must work
  right-to-left. `apps/mobile/test/i18n.test.ts` fails when a key used in code is missing.
- **Native changes:** after changing config, plugins or native dependencies, the native projects have to be
  regenerated (`bun prebuild` in `apps/mobile`). To preview widget or watch UI, follow `apps/mobile/targets/CLAUDE.md`
  instead of rebuilding the whole app.
- **Patched dependencies** are listed in `package.json` → `patchedDependencies`. Upgrading one of those packages means
  re-checking its patch in `patches/`.
- **Don't deploy or push.** Deploys run through Cloudflare Workers Builds and EAS on push to `main`. Don't run
  `wrangler deploy`, `eas update` or `git push` unless the user asks.

## Style

- TypeScript throughout; follow the existing oxfmt formatting.
- Each file opens with a short comment explaining _why_ it exists; keep that pattern for new modules.
- Put tests next to the code they cover: `apps/api/test/unit` (bun test), `apps/api/test/workers` (vitest in workerd),
  and `*.test.ts` files beside the source in the other workspaces.
- Commit messages follow Conventional Commits with a scope, e.g. `fix(mobile): …`, `feat(api): …`.

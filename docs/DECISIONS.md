# Decisions

Date, decision, why. Keep it short.

- **2026-12-13: The zip copy of BRIEF.md is the source of truth.** A second copy in Downloads differed in two lines.
  The zip copy has "Routing runs in a Web Worker" (phase 3) and points phase 6 at the section 7 budgets, which matches
  the rest of the brief.
- **2026-12-13: TypeScript 6.0, not 7.** typescript-eslint 8.75 supports TypeScript below 6.1 only.
- **2026-12-13: Pipeline scripts run on Node's built-in TypeScript type stripping** (`node file.ts`). That means no
  tsx or ts-node dependency. Code uses erasable syntax only (`erasableSyntaxOnly`) and imports with `.ts` extensions.
- **2026-12-13: `shared/` holds code used by the pipeline, web and worker**, starting with `coords.ts`. It is imported
  by relative path rather than published as a workspace package.
- **2026-12-13: `pnpm run deploy`, not `pnpm deploy`.** `pnpm deploy` is a built-in pnpm command, so the script must be
  run with `run`.
- **2026-12-13: Size budgets live in `pipeline/check-size.ts`** and run in CI after the build. A budget whose output
  file doesn't exist yet is reported as "not built yet" rather than passing silently.
- **2026-12-13: D1 `database_id` is a placeholder** until phase 4 creates the real database. `wrangler dev` uses a
  local copy, so phases 0 to 3 don't need a Cloudflare account.
- **Open: metres per game unit.** Assumed 1 m (so 1 map unit = 32 m). Confirm in game before trusting distances.

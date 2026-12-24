# Build log

One entry per step: what, why, what can go wrong, where to look.

## 1. Repository setup

- **What:** public repo, README, `.gitignore`.
- **Why:** every later step is one small commit, so the history shows how the system grew.
- **Can go wrong:** secrets or customer data get committed. Git history keeps them even after deletion.
- **Fix:** `.gitignore` blocks `.env` (secrets) and `pack/` (customer names and phone numbers) from the first commit.
- **Look at:** `.gitignore`

## 2. Project skeleton and health check

- **What:** a small Express server in TypeScript with one route, `/healthz`, and one test.
- **Why Express:** simple and widely known. **Why TypeScript:** mistakes show up before running.
- **No build step:** Node 24 runs `.ts` files directly. `npm run typecheck` checks the types separately.
- **`app.ts` vs `server.ts`:** `app.ts` builds the app, `server.ts` starts it. Tests can then start their own copy on a free port.
- **Can go wrong:** the host picks the port, so a hard-coded port fails once deployed.
- **Fix:** read `PORT` from the environment, with 3000 for local runs.
- **Look at:** `src/app.ts`, `src/server.ts`, `test/health.test.ts`

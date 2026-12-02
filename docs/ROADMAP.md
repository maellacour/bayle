# Stack roadmap

Where the stack is going, in what order, and why. Drawn from a review of every
layer against the state of the ecosystem in November 2026. Tick an item in the
commit that completes it.

## Principles

- **Replace what holds us back, upgrade what is still the right tool.** The
  foundations (Next.js pages router, Express, Mongoose/MongoDB, Redis,
  Puppeteer/Chromium, EJS, nodemailer) stay; unmaintained or risky libraries
  go.
- **Verification is the real cost, not the rewrite.** The unit tests are broad
  (≥80% statements per workspace) but 46 of 71 test files mock
  `@bayle/common`, so nothing runs against a real MongoDB, and the Cypress
  suite has 4 specs. Each risky step below lists the safety net it needs
  first.
- One concern per commit, with its tests, and a changelog entry for
  user-visible changes.

## Deadlines

| Date | What ends |
|---|---|
| 2027-01-31 | Next.js 15 security releases (Maintenance LTS) |
| 2027-02-01 | Mongoose 6 end of life (no more security fixes) |

Done before this roadmap: Node.js 24 (Node 20 was end of life), Next.js
15.5.29, React 19 in the tenant app.

## 1. Quick security and hygiene fixes

Small, independent changes; unit tests plus the Cypress suite as a final
check.

- [x] `jsonwebtoken` 9.0.3: moves to `jws` 4, which removes the
      `buffer-equal-constant-time` load-time crash on Node 26 and the
      CVE-2025-65945 flag on `jws` 3.
- [x] `http-proxy-middleware` 2.0.12 in the gateway (CVE-2025-32996,
      CVE-2025-32997).
- [x] Transitive pins: `basic-ftp` (critical), `postcss`, `brace-expansion`.
- [x] Remove unused dependencies (landlord, commonui, services).
- [x] PDF viewer: serve the pdf.js worker from the app instead of
      `unpkg.com` (third-party code in every landlord's browser; breaks
      offline installs).
- [x] Landlord data fetchers throw on errors, so react-query stops treating
      failed fetches as successes.
- [x] `aws-sdk` v2 (end of support 2025-09-08) to `@aws-sdk/client-s3` v3,
      with Backblaze-compatible checksum settings. **Still to do:** a smoke
      test against a real B2 bucket (upload, download, delete).
- [x] `nodemailer-mailgun-transport` (unmaintained since 2022) to the official
      `mailgun.js`. **Still to do:** a smoke test against a real Mailgun account.

## 2. Tooling and safety net

Gates everything after it.

- [x] CI runs every workspace's unit tests on Node 24 (it ran only common,
      api and cli, on the runner's default Node), and fails a service below
      80% statement coverage.
- [x] Jest to Vitest (Jest ESM mocking is still experimental). Check: same
      test count and coverage before and after.
      Same test counts everywhere. Coverage reads 1 to 5 points lower with
      the same code uncovered: Jest's v8 mode counted every physical line,
      Vitest counts executable statements.
- [x] ESLint 8 (end of life) to ESLint 10 flat config, typescript-eslint 8,
      `eslint-plugin-import-x` (`eslint-plugin-import` stops at ESLint 9):
      services, types, cli, e2e and commonui, on a shared `eslint.base.mjs`.
      The two Next.js apps follow with Next 16 (see step 3): Next 15's
      `eslint-config-next` and `eslint-plugin-react` stop at ESLint 9, which
      is itself out of support, so there was no point stopping there.
- [x] Yarn 3 to Yarn 4.
- [x] TypeScript 6 (drop the root `typescript` pin). TypeScript 7 (the native
      compiler) waits for typescript-eslint, which stops below 6.1.
- [x] Integration tests of the api against a real MongoDB: each manager's
      CRUD, the rent computation, and cross-organization isolation
      (`yarn workspace @bayle/api run test:integration`). They found a
      service crash, a cross-organization read and data loss, all fixed.
      Not covered: the accounting reports and the email route (needs the
      emailer).
- [x] Integration tests of the authenticator against a real Redis: sign-in,
      refresh tokens, tenant one-time codes, rate limits.
- [x] Gateway tests: routing, CORS, health.
- [ ] Cypress: stub the geocoder; add rent payment, documents/PDF, tenant
      portal sign-in and settings flows.

## 3. Deadline work (before end of January 2027)

- [x] Mongoose 6 to 9 (step by step through 7 and 8). Known breaks:
      `ObjectId()` without `new`, `.count()`, pre-hook `next()`, `{ new: true }`.
      Rewritten first in a form Mongoose 6 accepts, behind new integration
      tests of the models' middleware; then one commit per major.
- [x] Next.js 16 for both apps, pages router kept: `next-translate` 3,
      `middleware` to `proxy` in the tenant app, replace `next-runtime-env`
      with the landlord's runtime env mechanism. Their lint moves to ESLint
      10 flat config on `eslint.base.mjs` with `eslint-config-next` 16
      (`next lint` is removed). Both build and run on Turbopack: the pdf.js
      alias became a `turbopack.resolveAlias`, so replacing the archived
      `@react-pdf-viewer` was not needed for it (see step 5). Next 16
      deprecates React 18, which Next 17 drops: the landlord's React 19 move
      (step 5) is the next deadline.

## 4. Runtime upgrades

- [ ] Express 5, replacing `express-mongo-sanitize` and `express-winston`
      (both stale); `http-proxy-middleware` 4 in the gateway.
- [ ] MongoDB server 7 to 8 (after Mongoose), with a
      featureCompatibilityVersion step for self-hosters.
- [ ] Redis client 5/6; Redis server to Valkey or Redis 8 (licence).
- [ ] `puppeteer-core` with a Chromium pinned to it.
- [ ] Geocoding moves server side (property save), off client-side
      Nominatim (usage policy).

## 5. Rewrites, area by area

- [ ] Landlord app on React 19 (vaul, react-day-picker, next-themes,
      lightbox, mobx-react-lite). Required before Next.js 17.
- [ ] Replace the archived `@react-pdf-viewer` (and the pdf.js alias it
      needs), before or with React 19.
- [ ] Landlord lint: turn on the React Compiler rules of
      `eslint-plugin-react-hooks` 7 (`set-state-in-effect`,
      `preserve-manual-memoization`, `refs`, `immutability`), off in
      `webapps/landlord/eslint.config.mjs`: 36 findings in 24 components, to
      fix area by area with the rewrite below.
- [ ] Landlord, per area (dashboard, properties, leases, tenants, rents,
      accounting, organization last): TypeScript, react-query as the only
      data layer (MobX removed), react-hook-form + zod (formik and yup
      removed), date-fns instead of moment.
- [ ] Backend JS to TypeScript: authenticator (with `jose`), emailer,
      pdfgenerator, api last.

## 6. Later

- [ ] next-intl in both apps.
- [ ] Tailwind 4 (after screenshot baselines).
- [ ] TipTap 3 (after a template-HTML regression test: its output feeds the
      pdfgenerator).
- [ ] TypeScript 7 and Yarn 6 once the ecosystem supports them; Temporal
      after a move to Node 26.

## Not changing

Fastify/Hono instead of Express, Prisma instead of Mongoose, the app router
for the landlord app, Gotenberg instead of Puppeteer: each is a rewrite with
no benefit this app would use. `moment` stays in the services (woven through
the rent computation) until Temporal is usable.

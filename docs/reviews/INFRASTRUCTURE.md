# Infrastructure Claude reviews

## Actual review 1

# Stage A review: remote foundation and CI

**Verdict: HOLD.** Four blockers, all small config changes. I couldn't confirm that the pinned package versions and action SHAs resolve. The bootstrap run will settle the versions. For the SHAs, check the tag mapping once.

## Blockers

**A1. Repo-level owner secrets are reachable from any branch.**
- `migrate.yml` and `cleanup.yml` read `secrets.MIGRATION_DATABASE_URL` as repository secrets.
- `workflow_dispatch` runs whichever branch is selected. So an agent branch's `scripts/migrate.ts` or `purge.ts` would run with production owner credentials.
- Worse, any branch that adds a workflow file can echo or exfiltrate those secrets.
- Fix:
  - Move both secrets into a GitHub Environment `production` whose deployment-branch policy is `main` only.
  - Add `environment: production` to both jobs.
  - Optionally require a reviewer.
  - Make agent tokens lack the `workflow` scope, so agents can't edit `.github/workflows/**`.

**A2. Vercel Git integration will deploy unverified commits.**
- `vercel.json` has no `git.deploymentEnabled` or `ignoreCommand`, so every push to `main` deploys, whatever CI says.
- Every agent branch also gets a Preview deployment.
- If `APP_DATABASE_URL` is scoped to Preview, those unreviewed branches run against the production database.
- Fix:
  - Set `"git": {"deploymentEnabled": false}` and deploy from a post-green Actions job using the exact SHA. That job is also where the B4 env-name check belongs.
  - Scope `APP_DATABASE_URL` and `IP_HASH_SALT` to Production only.

**A3. CI does not guarantee a green check on every `main` commit.**
- The `paths` filter skips `index.html`, `public/**`, `.github/workflows/*` (other than `ci.yml`), and `docs/**`. Those commits never get a check, so "exact green commit" can't be enforced.
- `cancel-in-progress: true` on `main` cancels verification of older commits.
- Fix:
  - Drop `paths` for `push` to `main`.
  - Use `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`.

**A4. CI's migration owner is a superuser; Neon's is not.**
- `postgres:postgres` is a superuser. Neon's owner is a `neon_superuser` member without `SUPERUSER`.
- Role-isolation tests (B3: `pg_has_role`, NOINHERIT, `session_user` purge trigger, REVOKE coverage) can pass in CI and behave differently in production.
- Fix: before migrating, create a `civicbid_owner LOGIN CREATEROLE NOSUPERUSER` role in CI that owns the database, and point `MIGRATION_DATABASE_URL` at it.

## Should fix in stage A

- **Bootstrap push gaps.**
  - Pushes made with `GITHUB_TOKEN` don't trigger `ci.yml`, so the lockfile commit is never verified. Dispatch CI afterwards, or add `workflow_run`.
  - `bootstrap.yml` pushes straight to whichever ref was dispatched. Restrict it to non-main branches or open a PR.
- **Runtime password exposure.** `CREATE/ALTER ROLE ... PASSWORD '<plaintext>'` can land in `pg_stat_statements` or server logs. Have the migration send a client-computed SCRAM-SHA-256 verifier instead of plaintext.
- **Migration rerun safety.** Run `npm run migrate` twice in CI to prove it is idempotent and forward-only. Add a tripwire test asserting the runtime probe executed, not just that it didn't throw.
- **`shared/` Node-type leak.** `tsconfig.json` applies `types: ["node", ...]` to `shared/` and `src/`. That silently permits `Buffer` and `node:crypto` in shared code, which defeats B1's cross-runtime guarantee. Fix:
  - Add a separate `tsconfig.shared.json` with `types: []` and `lib` without Node.
  - Typecheck it in CI.
- **TypeScript 7 risk.** 7.x is the native-port line. Confirm `tsc --noEmit` exists and honors `allowImportingTsExtensions` and `moduleResolution: Bundler`. If not, pin 5.9.x for this release.
- **Missing secret scan.** The plan lists secret scanning as a gate, but CI has none. Add a pinned gitleaks (or equivalent) step over the full history.
- **Missing CSP.** Feed text is untrusted and bearer keys may live in `localStorage`, so add a strict policy:
  - `default-src 'self'`
  - `script-src 'self'`
  - `connect-src 'self'`
  - `object-src 'none'`
  - `base-uri 'none'`
  - `frame-ancestors 'none'`
  - `form-action 'self'`
- **API caching and HSTS.** Add `Cache-Control: no-store` on `/api/(.*)`. Add HSTS if a custom domain is used.
- **Playwright artifacts.** Traces record request headers, including `Authorization`. Make sure E2E only ever uses CI-minted keys against the service container, and never point it at production.
- **Missing-secret checks.** `migrate.ts` and `purge.ts` should fail closed on empty env vars and print only the target host. Without that, a missing environment secret produces a confusing connection error.

## Fine as is

- Workflow-level `permissions: contents: read`.
- SHA-pinned actions.
- The shared concurrency group across migrate and cleanup, with no cancellation.
- `npm ci --ignore-scripts` for secret-bearing jobs.
- `fileParallelism: false` for the shared database.
- Vitest and Playwright both fail on zero collected tests by default; keep `passWithNoTests` unset.
- Exact dependency pins, including the Temporal polyfill.
- Header-only auth with `Referrer-Policy: no-referrer`.

## Minor

- Match `regions: ["iad1"]` to the Neon database region to avoid cross-region latency on every transaction.
- `npm audit --omit=dev` ignores the build toolchain. That's acceptable, but it is a reasoned choice.
- No deploy or live-smoke workflow exists yet. That's expected for stage F, but A2 must land before Vercel is connected to the repo.

Re-review after A1–A4 only needs the four workflow files plus `vercel.json`.

## Actual review 2

# Stage A re-review: changed configs

**Verdict: GO, with one condition.** A1 through A4 are fixed as written. One repository setting decides whether A1 actually holds, and I can't see it in these files.

## Condition: main must be protected (A1 depends on it)

- The `production` environment only accepts runs from `main`. That keeps branch code away from the owner secrets only if agents can't put code on `main`.
- If an agent token can push directly to `main`, a changed `scripts/purge.ts` would run with owner credentials at the next 10:43 UTC cron. No human would be involved.
- Confirm a ruleset on `main` that:
  - requires a PR,
  - requires the `verify` check,
  - blocks force-pushes,
  - gives agent tokens no bypass.
- This ruleset also enforces A3's exact-green-commit guarantee.
- If agents can push to `main` today, the verdict is **HOLD**.

## Should fix (not blockers)

- **CI owner parity.**
  - Drop `NOINHERIT`. Neon owner roles are `INHERIT`, so B3's role-membership assertions should run against the same attribute.
  - Pin `postgres:` to Neon's actual major version. New Neon projects default to 17, but CI runs 16.
- **`tsconfig.shared.json` still allows DOM.**
  - `lib: ["DOM", ...]` lets `window`, `document` and `localStorage` into shared code. That's the mirror image of the Node leak.
  - If shared code needs `crypto.subtle`, `TextEncoder` or `URL`, keep DOM. Then add a `no-restricted-globals` lint rule for `window`, `document`, `localStorage` and `sessionStorage` on `shared/**`.
- **`checkout` in `ci.yml`.** Add `persist-credentials: false`. `npm ci` runs lifecycle scripts while the token sits in `.git/config`. The token is read-only, but it doesn't need to be there.
- **`tsx` in `cleanup.yml`.** Confirm `tsx` is in the lockfile. If it isn't, `npx` fetches whatever version is latest and runs it with owner secrets.
- **TypeScript 7.** This wasn't addressed. The first green run settles it only if `tsc -p tsconfig.shared.json` actually typechecks something. Add a deliberate failing fixture once, for example `Buffer` in a shared test file, to prove the check fires.
- **CSP coverage.** E2E almost certainly runs against `vite preview`, so Vercel's headers are never exercised. The Stage F live smoke should assert the CSP header and check for zero console CSP violations. `style-src 'unsafe-inline'` is acceptable for now.
- **Deploy job (Stage F).** The Vercel token belongs in the `production` environment, and the job should deploy `github.sha` only after `verify` passes.

## Confirmed fine

- `environment: production` plus the `refs/heads/main` guard on both maintenance jobs, sharing one non-cancelling concurrency group.
- `paths` removed, and `main` runs are not cancelled.
- Migrations run twice against a non-superuser owner.
- Gitleaks over full history (`fetch-depth: 0`, redacted output).
- `git.deploymentEnabled: false`, with runtime env vars scoped to Production.
- The CSP directives requested in the last review are all present.
- API responses are `no-store`.
- Removing bootstrap instead of keeping a workflow with contents-write access.

The SCRAM verifier and the probe tripwire belong to the API agent's stage, not Stage A.

## Actual review 3

## Verdict: conditional GO. Two concrete flaws remain.

Removing the persistent owner secret does address the original blocker in principle. It holds only if the two items below are fixed. Documenting the absence of branch protection as an evaluation limit is acceptable.

### Flaw 1: the "main-only production environment" probably isn't enforced either

GitHub's plan gating for private repos on Free covers more than branch protection. It also covers environments, environment secrets, and deployment branch policies; those require Pro, Team or Enterprise, just like protection. If the plan returned 403 for protection, it likely gives no enforceable environment either. In that case the owner secret is effectively a repo secret, and any workflow on any branch, including an agent's isolated branch, can read it.

Verify before relying on it:
- `GET /repos/{o}/{r}/environments/production` should exist.
- `deployment_branch_policy` should be non-null and restricted to `main`.

If either fails, the "main-only" premise is gone. Then the controls are only these:
- **Time-boxing:** the secret exists only during the migration window.
- **Rotation:** see flaw 2.

### Flaw 2: deleting the secret doesn't revoke the credential

Removing a GitHub secret doesn't invalidate a value that was already exfiltrated, for example by a branch workflow that ran during the window or a log leak. The fix is to **rotate the Neon owner password, or drop and recreate the owner role, right after the migration finishes.** Treat "secret removed" as hygiene and "credential rotated" as the real control. The same rule applies to any later re-acquisition.

### Smaller hardening items

- **Agent freeze:** while the owner secret exists, no agent sessions run and no branch pushes happen. "Never merge main" is an instruction, not a control. With main unprotected, an agent can push to it directly.
- **SHA pinning:** the migration job should fail closed unless `github.sha` equals the reviewed SHA passed as a dispatch input. That way a push to main during the window can't hijack the run.
- **Cleanup function:** confirm that the tombstone table is also immutable to `app`. Confirm that `ALTER DEFAULT PRIVILEGES` for owner-created functions doesn't re-grant EXECUTE to PUBLIC. Confirm that the definer function is owned by the migration owner, not a superuser-equivalent. The API reviewer should check these three against the actual SQL.

### Accepted as documented limitation

- No branch protection.
- Main is unprotected between migrations. Accepted because no owner capability is reachable from it once the owner is rotated.
- Runtime DSN exposure is bounded by the role design you described: NOINHERIT, no SET ROLE, no CREATE, plus the immutable trigger.

**Net:** GO once you confirm the environment state (or accept that it isn't enforced) and add rotation after each owner action.

## Final disposition

GitHub rejected branch protection for this private account with403 and upgrade-required response. The repository stays private. GitHub production environment GET and deployment branch policies both returned successfully and show main-only policy; this is verified state, not an assumption. The owner credential is transient for one exact reviewed-green-commit manual migration and rotated to a discarded random SCRAM password on success, then removed from GitHub. No agents push during this window. No owner-capable credential remains in automatic jobs. Future owner work requires reset through the dedicated Neon dashboard, short-lived injection and another rotation. Cleanup uses a no-argument, fixed-SQL SECURITY DEFINER function with a non-super owner and only runtime EXECUTE, independently reviewed and tested. Runtime cannot SET ROLE owner, mutate audit/snapshots/history, or create schema objects. Tombstones are not runtime mutable. The maintenance exception is deliberately bounded to expired workspaces and buckets. No guarantee of unavailable branch protection is made.

Other dispositions: Git deployments disabled; runtime credentials production-only. All commits get cloud validation; tests fail on zero cases. Pin dependencies/actions, full-history Gitleaks, no Node types in shared-only check, production CSP+no-store verification. Production rotation will be recorded in release evidence when completed. Local device contains no project source/dependencies/builds.

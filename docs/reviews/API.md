# Claude API/database/source review

Actual Claude Code invocation, session 66ac9075-fde5-4d8d-b995-42f8d74a3394, tools disabled, no session persistence; complete backend/schema/test source plus shared domain supplied from branch b9d80622eb5392d59e6ccb01df47091ac526e1fc. Review occurred before migration-string fix8e279241.

## Actual review

# CivicBid API/DB/source adapter review

**Verdict: not ready to release.** Two blockers stop the release outright. Three high-severity issues need fixing first or explicit acceptance. The core authorization and immutability design is sound:

- Workspace `FOR UPDATE` serializes all writes.
- The capability is rechecked after the lock.
- Composite FKs enforce tenancy.
- Audit rows are written inside the same transaction as the change.
- The app has no DELETE or TRUNCATE on immutable tables.
- The definer function runs cascades as the owner.

The problems are in migration mechanics, what CI actually proves, and source correctness.

---

## Blockers

**B1. `scripts/migrate.ts` does not parse as supplied.**
- The verifier line is `const verifier='SCRAM-SHA-256` followed by a raw newline. That is an unterminated string literal.
- After it come three duplicated, interleaved copies of the try/finally tail. This looks like something ate the `$` separators in a heredoc or `$'…'` write.
- Intended: `'SCRAM-SHA-256$'+iterations+':'+salt.toString('base64')+'$'+storedKey+':'+serverKey`.
- The verifier math is correct once reassembled: PBKDF2-SHA256 → `ClientKey`/`ServerKey` HMACs → `StoredKey = SHA256(ClientKey)`, base64 encoded.
- **Fix:** rewrite the file by hand. Add a CI step that runs `tsc --noEmit` on `scripts/`. Then log in as `civicbid_app` with the plaintext to prove the verifier works.
- The bare `catch {}` also hides the failure reason. Print `e.code` (SQLSTATE) only, which keeps database details out of the log.

**B2. CI almost certainly doesn't test the owner model you deploy with.**
- The integration suite hardcodes `SET ROLE civicbid_owner` (`tests/api.integration.test.ts`, "denies UPDATE…"). If the role doesn't exist, Postgres returns `42704`, not `42501`. So either CI happens to name the owner that, or the test fails.
- If `MIGRATION_DATABASE_URL` in CI is the `postgres` superuser of a service container, none of the non-superuser CREATEROLE paths run. That includes:
  - PG16 ADMIN-option rules
  - `createrole_self_grant`
  - public-schema ownership, where `REVOKE/GRANT … ON SCHEMA public` only warns on failure
  - the ALTER in H1 below
- **Fix:** in CI, as superuser, create `civicbid_owner LOGIN CREATEROLE NOSUPERUSER NOCREATEDB`. Make it the database owner. Run `migrate.ts` as that role, then run the suite with `APP_DATABASE_URL` built from `RUNTIME_DATABASE_PASSWORD`. That also proves SCRAM end to end.
- Derive the owner name in the test from `pg_get_userbyid(relowner)` instead of hardcoding it.

---

## High

**H1. `001_initial.sql`: `ALTER ROLE civicbid_app NOINHERIT NOCREATEDB NOCREATEROLE` may fail under a non-superuser owner.**
- On PG16+, AlterRole rejects *any* CREATEDB clause, including `NOCREATEDB`, from a role without CREATEDB. It does the same for REPLICATION and BYPASSRLS.
- `CREATE ROLE … NOCREATEDB` is checked by value, so the CREATE is fine. The ALTER is redundant on a fresh role.
- The DO-block assertion already rejects unsafe attributes.
- **Fix:** drop the ALTER and keep the assertion. If the role already exists with bad attributes, fail loudly; don't try to repair it.

**H2. `server/sources.ts` `mapLA`/`utcDate` treats LA `closedate` as UTC and sets `deadlineTimezoneVerified:true`.**
- Socrata floating timestamps carry no zone by definition. If RAMP's values are Pacific local time, every LA lead shows a deadline 7–8 hours off and labeled "verified."
- That is the worst failure mode for a deadline tool. The test `resolves documented LA UTC` locks the assumption in.
- **Fix:** unless the column metadata (`/api/views/hf3r-utnq.json` → column `description` or `dataTypeName`) explicitly documents UTC, treat LA the same as SF: keep `deadlineOriginalText`, set `deadlineAtUtc:''` and `verified:false`.
- If it is documented, assert that metadata at fetch time so a schema change flips `verified` to false.

**H3. `CONFIG.la/sf` fetches `$order=rampid` / `event_id` ascending with `$limit=500`.**
- On a historical dataset larger than 500 rows, this returns the *oldest* 500, which are mostly closed. Users see a "truncated" feed that's missing every current opportunity.
- **Fix:** filter to open records (`$where=stagename='…'` or `closedate > now`) and order by `closedate DESC` or `bidpost DESC`. Add a test asserting the URL contains the filter and order.

---

## Medium

**M1. `ApiService.act('extract')` makes a 25-second Anthropic call inside `authorized()`, holding a pooled connection and an open transaction.**
- With pool `max:3`, three concurrent extracts stall every other request on that instance. Extraction also has no rate limit, so any editor key can run up model spend.
- **Fix:** authorize and load the snapshot in the transaction, release the connection, then call the model. Add a per-workspace `request_buckets` throttle.

**M2. U+0000 in any text field surfaces as 503.**
- `text()` and `normalizeSource` allow NUL. `JSON.stringify` then produces `\u0000`, which jsonb rejects with `22P05`. `handle()` maps that to 503 "temporarily unavailable."
- **Fix:** reject `\u0000` in `text()` (400).
- Also map `23514` (CHECK) and `22P05` to 413/400. Today a jsonb `::text` size overrun or bad input reports as an outage.

**M3. Deletion is soft until something calls `purge_expired_workspaces()`.**
- The `delete` response promises that the maintenance job "permanently removes" the data. But `scripts/purge.ts` isn't wired to any scheduler in the supplied code, and there's no cron route.
- **Fix:** confirm a scheduled GitHub Action or Vercel cron runs it with `APP_DATABASE_URL`. If none exists, add one or change the copy.

**M4. `envelope()` is the de facto quota, and its error is misleading.**
- Every write ends by building the full envelope, which includes the text of every snapshot across up to 50 bids. Once a workspace nears 3MB, *unrelated* writes fail with "Workspace response exceeds…" and roll back. That includes key-create, renames, and narrative edits.
- **Fix:** enforce an explicit workspace byte quota at snapshot insert, using `sum(octet_length(data::text))` under the lock, with a clear message. Better still, drop snapshot `text` from the envelope and serve it per bid.

**M5. `health()` runs a full active probe on every unauthenticated request.**
- Each call does BEGIN, a DDL attempt, and ROLLBACK. Anyone can use it to keep the 3-connection pool busy.
- **Fix:** cache the result per instance for about 60 seconds.

---

## Low

- **`body()` on Vercel:** the `req.body` getter throws on malformed JSON, and a string body runs through `JSON.parse` without a catch. Both reach 503. Wrap both and return 400 `INVALID_JSON`.
- **`domainError` regex fallback:** a bug-induced `TypeError` mentioning "role" becomes a 403 that echoes the internal message. Map untagged errors to a generic 500.
- **Grants:** `GRANT UPDATE ON workspaces,bids,capabilities` is table-wide. Use column grants instead:
  - `capabilities(revoked_at)`
  - `bids(data, revision, updated_at)`
  - `workspaces(data, revision, updated_at, expires_at)`

  This keeps a confused code path from rewriting `role`, `key_hash`, or `workspace_id`.
- **Residual risk to document:** because the runtime can write `expires_at`, "cannot touch active data" really means "active as defined by a column the runtime can write." That's acceptable because the app is the only tenant-wide principal, but it should be stated.
- **`purge_expired_workspaces`:**
  - `SET search_path=pg_catalog,public` leaves `pg_temp` implicitly first for relation lookup. All relations are schema-qualified, so this isn't exploitable today. Use `pg_catalog, public, pg_temp` as defense in depth.
  - `removed` increments even when the guarded DELETE affects 0 rows.
- **`packet` with `approvalId`** returns `mode:'approved'` for expired or stale historic approvals. Return `mode:'historical'` so a client can't mistake it for current approval.
- **`extract` parsing:** the model's JSON is parsed raw, so fenced output always falls back to deterministic suggestions. Strip code fences first; the fallback labeling is correct either way.

---

## Test gaps

1. **Owner model:** covered by B2. Running as a non-superuser owner with real SCRAM login is the single most important missing test.
2. **The immutable trigger guard itself is never exercised.** All 15 "denies UPDATE/DELETE/TRUNCATE" cases hit ACL `42501` first. Add two cases:
   - In the owner session, grant a throwaway role UPDATE on `snapshots` and `SET ROLE` to it. Confirm the guard behaves as designed.
   - Assert the triggers exist via `pg_trigger` for all 5 tables × 2 triggers.
3. **Narrow purge exception:**
   - Assert the app's `DELETE FROM workspaces` and `DELETE FROM bids` fail with `42501`.
   - Assert a tombstone row is written.
   - Assert the purge function has no other overloads (`pg_proc` where `proname='purge_expired_workspaces'` returns exactly 1 row).
   - Assert `EXECUTE` is revoked from PUBLIC, using `has_function_privilege('public', …)`.
4. **No concurrent bid CAS race.** Fire two `bid` commands at the same `expectedRevision` and expect exactly one 200 and one 409. Do the same for two `recordReceipt` with an identical `supersedesId`.
5. **Probe negative path:** nothing shows `health` returns 503 when restricted is false. Inject a fake `Db` whose `CREATE TABLE` succeeds.
6. **Throttle flakiness:**
   - The suite runs about 9 creates against the shared `'shared'` bucket before the override.
   - On a persistent remote DB, a second CI run in the same hour hits the 10/hour limit.
   - An hour rollover mid-suite desynchronizes the injected bucket.
   - Use an ephemeral database, or inject `now` into the service.
7. **Sources:**
   - No test covers a body that exceeds 2MB while streaming without a Content-Length header (only the advertised case is tested).
   - No test covers invalid UTF-8.
   - No test checks that a redirect is rejected.
   - No test checks that a persistent-cache hit skips the fetch.
   - No test asserts the filter and order in the request URL (H3).
8. **Sample copy:** sticky-synthetic is covered. Also assert that `recordReceipt` and `recordOutcome` on a copied sample return 403.

---

## Fix order

1. B1: fix the syntax and verify a real SCRAM login.
2. B2 and H1: run CI as a non-superuser CREATEROLE owner and drop the ALTER.
3. H2 and H3: LA timezone handling and source query ordering.
4. M1 and M2: move extraction out of the transaction and reject NUL.
5. M3–M5 and the test gaps.

Re-review once B1/B2 CI is green. The rest of the authorization, CAS, and atomic-audit logic needs no structural change.

## Disposition after review

- B1 fixed: full migration rewritten with literal SCRAM separators. Runtime password sent only to local Node PBKDF2/HMAC; PostgreSQL receives SCRAM verifier. Migration failure emits only SQLSTATE. Optional production-only owner rotation flag generates and discards a new credential after all checks, so the one-time owner DSN becomes invalid.
- B2 adopted: parent CI prepares a non-superuser CREATEROLE database owner and runs migration twice; tests derive owner name rather than assume it. Runtime login proves SCRAM.
- H1 adopted: redundant ALTER attributes removed; an existing unsafe role fails assertions rather than being repaired.
- H2 adopted with evidence correction: official LA metadata describes both closedate and bidpost as UTC. Adapter now asserts this metadata on every fresh upstream fetch; absent/changed descriptions leave parsed timestamps blank and timezone unverified. Human deadline verification is always a separate gate. SF remains unverified.
- H3 adopted: fixed queries filter current open/amended statuses and order newest publication first with stable ID tie-breaks; explicit500-row coverage.
- M1 adopted: load/authorize/throttle extraction in a short transaction, release DB connection before model call;10 model requests per workspace/hour. No-key deterministic suggestions remain labelled.
- M2 adopted: domain rejects NUL; adapter maps storage encoding errors400 and database size checks413.
- M3 parent cloud workflow schedules scripts/purge.ts with runtime DSN only. Endpoint immediately revokes all keys and marks expired; narrow no-argument owner definer deletes expired rows. No owner credential remains in recurring workflow.
- M4 explicit2.7MB working-data/source-history storage quota under workspace lock,20 snapshots/bid,50 bids/workspace,10 approvals/bid. Read envelope remains below3MB; frozen artifact bytes retained in database and fetched on demand, not repeated on each read.
- M5 health caches safe result60seconds, failed result5seconds and coalesces concurrent probes. Direct tests still execute the two active probes.
- Untagged implementation errors now generic500; domain typed errors preserved; malformed body getter/string returns400. UPDATE grants narrowed to specific mutable columns. Purge uses schema-qualified names and search_path pg_catalog,public,pg_temp; count increments only after actual DELETE.
- Historical packet retains mode approved plus historical:true and prominent historical disclaimer so current UI packet type remains stable. It never claims current readiness; UI labels it historical. Expired current packet returns draft.
- Test additions: negative active-probe HTTP503/cache, catalog trigger count plus temporary ACL grant proving actual runtime trigger rejection, denied owner/session authorization and parent row deletes, tombstone/public EXECUTE/overload checks, concurrent bid CAS and receipt correction races, streaming cap/UTF8/redirect/cache/source-query fixtures, deterministic injected test clock and isolated throttle resets.

## Verification status

Remote integrated CI and focused Claude re-review pending at this commit. No local project source/dependency/build files were created.


## Actual focused Claude re-review

Session 97958fbd-b24c-425d-88c9-db787a72fca7; exact fixed backend c726c8345a3228ccfaed779127e72b9ae399fbd0 reviewed with tool-disabled no-persistence Claude. Actual response:

# CivicBid API re-review at c726c834

**Verdict: conditional GO.** B1–M5 hold up against this code. The SCRAM verifier format and derivation are correct, grants match every statement the service issues, the guard and cascade logic is sound, and the throttles still work when a rejected request rolls back its own counter increment. Release depends on full CI passing, on the two must-fixes below, and on the two release preconditions.

## Must-fix (small, before release)

**1. `history()` reads snapshots without `ORDER BY`** (`server/service.ts`, `history`)

- The other three history queries are ordered; the snapshots query is not.
- Snapshots have a `UNIQUE(workspace_id,bid_id,id)` index, so the planner can return them in random-UUID order. After `ANALYZE` it can switch between a heap scan and an index scan, which changes the order.
- The same array feeds `applyBidCommand` (at approve time), `buildArtifacts`/`digestArtifacts`, `evaluateReadiness` and `currentApproval`. If anything downstream depends on array order, a plan flip produces a false "Packet content changed after approval" or a different manifest.
- Fix: add `ORDER BY created_at,id`. It costs nothing and removes the dependency.

**2. Packet `approvalId` comes from `a`, but approval is decided by `validApproval`** (`act('packet')`)

- `approved` is gated on `currentApproval(...)`, but the response returns `a!.id`, where `a` is looked up by `b.approvalId`.
- If `currentApproval` ever selects a record other than `b.approvalId`, the response either carries the wrong ID or `a!` throws and returns a 503.
- Fix: return `validApproval.id`.

## Release preconditions (verify, no code change needed if they hold)

**3. The edited `001_initial.sql` only takes effect on a fresh database**

- `migrate.ts` skips files by name. Every fix that lives in 001 (narrowed column grants, triggers, purge function, H1) will silently not apply to any database that already has a `001_initial.sql` row.
- Confirm that production and any persistent staging database have no row in `civicbid_schema_migrations`. Otherwise, ship the changes as `002_*.sql`.
- Recommended: store `sha256(file)` alongside `version` and fail on mismatch, so an edit after apply fails loudly.

**4. Storage is not bounded by the per-workspace quota**

The 2.7MB quota excludes `audit` and `capabilities`. Separately, anyone can create 100 workspaces per hour globally, which allows roughly 270MB/hour of quota-compliant data. Specific paths:

- `extract` with no model configured inserts an audit row on every call with no throttle. Any reviewer key can loop it. Ordinary writes also add one audit row each, with no per-workspace rate limit.
- On a capped tier (for example 0.5GB), one anonymous actor can fill the database in hours.

Minimum fix, sized to your plan:

- Add a per-workspace write bucket in `authorized(write=true)`, reusing the `request_buckets` pattern (about 300/hour). Run the extract bucket whether or not a model is configured.
- Add a global active-workspace cap in `create`.

If the database plan has large headroom, record this as an accepted risk instead.

## Should-fix (soon after release)

**5. Runtime isolation assertion: order and coverage** (`migrate.ts`, `probeRuntime`)

- The check runs *after* `ALTER ROLE civicbid_app LOGIN PASSWORD`, in autocommit. If it fails, the role is already loginable.
- It only checks membership in `current_user`. If `civicbid_app` were ever granted any other role (`pg_write_all_data`, another app role), `SET ROLE` would bypass the privilege model. The trigger guard would also pass, because it keys on `current_user`.
- Fix:
  - Wrap the check and the `ALTER` in one `BEGIN … COMMIT`, with the check first.
  - Assert `NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member='civicbid_app'::regrole)`.
  - Add the same assertion to `probeRuntime`.

**6. Revoked keys are unbounded, which can brick owner access**

- `KEY_LIMIT` counts only active keys, but the owner envelope lists every capability row.
- Repeated create/revoke cycles (a few hundred when a workspace is near quota) push the owner envelope past 3MB.
- Every owner read and envelope-returning write then returns 413 and rolls back, including `key-revoke`. Only `delete` still works.
- Fix: cap total capability rows (for example 200), or list active keys plus the last N revoked.

**7. Approval dedupe misattributes approvals**

- When an unexpired approval with the same hash exists, the new `approve` command reuses the old record. The bid then points at an earlier approver and timestamp than the command that actually approved it.
- The audit row records the new hash but no new approval record exists.
- This matters for a product whose value is internal sign-off. Options:
  - Reuse only when the approver matches.
  - Otherwise insert a new record, letting `APPROVAL_LIMIT` apply.

## Low

- **`mapLA` verified flag:** when `utcDocumented` is true but `utcDate` fails, the lead has `deadlineTimezoneVerified:true` with `deadlineAtUtc:''`. Set verified only when an instant was actually parsed.
- **Metadata fetch failure:** `Promise.all([rows,meta])` makes any metadata failure fail the whole provider (or fall back to stale data). The stated behavior is "otherwise timezone unverified". Use `allSettled` for metadata so LA degrades to unverified and SF is unaffected.
- **`purge.ts` connect:** `client.connect()` runs outside the `try`, so a connection failure prints a raw pg error and stack. That contradicts "database details withheld". Move it inside the `try`.
- **Pool release:** on failure paths, `release()` returns the client to the pool even if `ROLLBACK` itself failed. Pass the error to `release(err)` so a broken client is destroyed.

## Owner-rotation flag

The design is sound: SCRAM verifier only, `%I`/`%L` quoting, no plaintext, rotation runs only after every other step succeeds. Two operational checks for the single production run:

- **Old owner DSN must fail.** Some managed providers (Neon in particular) store role passwords in their control plane and may reconcile or re-issue them. Afterwards, confirm that the old `MIGRATION_DATABASE_URL` is rejected.
- **Purge must still work.** Confirm the scheduled purge still runs under the runtime role, since it depends on the owner-owned `SECURITY DEFINER` function, not the owner credential.

Then delete the dead secret so nobody later mistakes it for a working credential.

## Verified OK

- SCRAM format and keys.
- PG16 CREATEROLE `ADMIN` path for `ALTER ROLE civicbid_app`.
- Self password change during rotation.
- `FOR UPDATE` working with column-level `UPDATE` grants.
- Statement triggers fire on zero-row and cascaded deletes, and the definer context lets the purge cascade through.
- EvalPlanQual re-check in purge.
- CAS/receipt-correction races serialized by the workspace lock.
- UTC metadata gating.
- Bounded, UTF-8-fatal, no-redirect fetch.
- Health probe caching and request coalescing.
- Body/key redaction.
- Historic packet disclaimer.

**Net:** fix 1 and 2 (two lines total) and confirm 3 and 4. Then release if remote CI passes.

## Final fixes after focused review and parent integration review

- Added deterministic ORDER BY to snapshot history; packet responds with validApproval.id.
- Production database has not been migrated; editing001 remains safe. Migration now stores SHA256 checksum per file and refuses changed applied files. Runtime membership checks cover every pg_auth_members membership; checks and runtime login/password enable occur in one transaction with check first.
- Evaluation resource limits:20 total stored workspaces (expired rows cleaned via narrow definer before count);2.7MB working data/source history and8MB frozen artifacts per workspace;50 bids/workspace;20 source snapshots/bid;10 immutable approvals/bid;30 active/200 total capability records;10 optional extraction calls/hour even in deterministic mode;300 ordinary writes/hour;10000 activity records. Revocation/deletion bypass write/activity caps. All buckets/limits are checked inside the mutation transaction, so rejected changes roll back counters and content.
- Metadata fetch failures retain official notices with timezone unverified; invalid parsed LA deadline never receives a verified flag. Purge connect errors are redacted within try/finally.
- Approval dedupe only reuses a still-valid same-actor/same-hash record. Parent integration review added client expectedManifestHash to strict approve command; domain recomputes under locked workspace and returns409 when profile/evidence changed after preview. API integration test verifies this despite unchanged bid revision. Initial creator remains authoritative.
- Corrected fixed-clock history test to locate the explicit receiptHeadId rather than random UUID timestamp ties. Sequentialized repository queries on the same pg client. Current receipt/outcome state follows explicit chain heads in UI.
- Resource regression cases cover write-cap rollback and security-action escape, frozen-storage quota rollback, and global workspace cap. Full remote CI and production verification remain parent release gates.

Current production expansion limits: internal preparation/approval only; user-reported unverified receipt/outcome; no portal submission adapter; metadata/text evidence rather than binary vault; optional model unavailable without configured server credentials. No local source/dependency/build files created.


## Actual final delta debate

Claude session 674177db-6458-437d-9326-2d55087002f6, actual delta c726c834→59c4bcc4, tools disabled and no persistence:

# CivicBid delta review (c726c834 → 59c4bcc4)

**Verdict:** One concrete blocker, one contract gap to confirm, and two small fixes. Everything else in the delta checks out.

## Blocker

**1. The workspace cap can be raced past 20.** `server/service.ts` create does `BEGIN → throttle → purge → count(*) → insert` under READ COMMITTED. Your summary says this runs "under global create advisory lock," but no `pg_advisory_xact_lock` appears in the diff. Two concurrent creates at count 19 can both see 19 and both commit, giving 21. This is only serialized if `throttle()` upserts one deployment-wide bucket row and holds that row lock until COMMIT. If the bucket is per-IP or per-HMAC-input, add this right after `BEGIN`:
```sql
SELECT pg_advisory_xact_lock(hashtext('civicbid-create'))
```
Also add a concurrent-create test. The current cap test is sequential, so it can't catch this.

## Confirm before freeze

**2. The client must send `expectedManifestHash`.** `BidCommandSchema` `approve` is strict and requires the hash, but no client or UI file is in this diff. If the frontend still sends `{type:'approve'}`, every real approval returns 400. Confirm it sends `packet(...).hash` from the preview the reviewer actually saw, not a freshly refetched one. Otherwise the 409 guarantee is empty.

**3. The audit-cap bypass depends on exact action strings.** `appendAudit` exempts only `key.revoked` and `workspace.deletionRequested`. The key-revoke and delete branches aren't in the diff.
- If either one writes a different action string, a workspace at 10,000 audit rows can no longer revoke keys or be deleted. That breaks the stated invariant.
- `authenticate()` or other helpers could also call `appendAudit` before these branches. If so, the bypass would be defeated.
- The new write-limit test covers only the 300/hour bypass, not the audit cap.

Add one test: seed 10,000 audit rows via `owner`, then assert that an ordinary write returns 413 `AUDIT_LIMIT` while revoke and delete return 200.

**4. `deriveStage` callers that omit `approvalCurrent` will mislabel bids.** `handoffAt` now requires `approvalCurrent`, which defaults to `false`. Any caller outside the diff that calls `deriveStage(bid)` without passing it will show handed-off bids as `preparing`. Examples would be list views, dashboards, or envelope stage fields. This fails in the safe direction but is a visible correctness regression. Grep for these calls before freeze.

## Non-blocking, worth a line each

**5. Checksum backfill.** `civicbid_schema_migrations.checksum` is nullable. Any database that already applied migrations before this change will have `NULL` there, so `NULL !== hex` throws "Applied migration changed." That fails closed and is fine for the never-migrated production database. It will break any persistent preview or dev database, though. Either recreate those databases or document that.

Separately, CRLF checkouts (`core.autocrlf`) change the SHA-256. Pin `*.sql text eol=lf` in `.gitattributes`.

**6. The integration file is now coupled to the 20-workspace cap.** Every `create()` in `tests/api.integration.test.ts` counts toward 20 until `afterAll`. Workspaces deleted by tests only disappear at the next create's purge. As the file grows past about 20 live fixtures, later tests will get `WORKSPACE_CAP` and fail CI.
- Either clean up per test, or give the test service an injectable cap.
- The cap test also depends on `createdIds` cleanup ordering. It's fine today, but it's fragile.

**7. Degraded source metadata isn't surfaced.** The degrade path in `server/sources.ts` correctly fails closed: deadlines are unverified and `deadlineAtUtc` is empty. However, `p.error` is undefined and the result is cached for 15 minutes plus the persistent cache. Consider a `metadataUnavailable` warning so the UI can explain why deadlines are missing. This isn't a security issue.

## Checked, no issues found

- Migration role checks now run inside the same transaction as the `LOGIN PASSWORD` grant.
- The `pg_auth_members` zero-membership check is present in both the migration and the probe.
- `purge.ts` handles connect failures.
- The snapshot `ORDER BY` fix is in both `history()` and `envelope`.
- `validApproval!.id` is correct in the packet response.
- Actor-specific dedupe is consistent between the domain and the service.
- The frozen and working storage checks run after mutation and roll back.
- The write counter rolls back on 429, and revoke/delete bypass it.
- The key cap now covers both active and total keys.
- `parseScaledDecimal` rounds half-up without double rounding, and its bounds are correct.
- Sequential queries replace the old `Promise.all` on a single client.

### Rebuttal with full existing context

The omitted throttle body already holds pg_advisory_xact_lock(hashtext('civicbid-create-throttle')) on the same transaction/connection through count and insert. Both audit exemption action strings match their callers exactly, and authentication writes no audit event before them. UI source inspection confirms stageOf passes the current-approval boolean and the approval modal submits the displayed packet.hash without refetching inside confirmation. Added regressions for concurrent final workspace slot and audit-cap escape actions; final remote CI executes them. Migration now logs existingMigrationLedgerRows before schema creation so first production migration can evidence zero ledger rows without weakening checksum refusal.

### Actual Claude response to rebuttal

Session 675e3903-f9af-4b3a-9269-252f4c95d6cd:

**Retraction: confirmed.** `pg_advisory_xact_lock(hashtext('civicbid-create-throttle'))` runs after `BEGIN` on the same connection and is held until `COMMIT` or `ROLLBACK`. That lock covers the purge, the `count(*)`, and the insert, so two concurrent creates at 19 cannot both pass the cap. Your exactly-one-201 and one-429 regression tests that directly. I withdraw the create-cap race finding.

**Also confirmed, no longer blockers:**
- **Audit exemptions:** the strings `key.revoked` and `workspace.deletionRequested` match the callers exactly. Revoke and delete with 10,000 seeded rows return 200, and ordinary writes return 413.
- **Approval binding:** the modal submits `expectedManifestHash: packet.hash` from the packet it displays, with no refetch inside the confirmation. Refresh is a separate explicit action, so the stale-approval concern is resolved.
- **Migration:** the ledger-row logging and fail-closed checksum check are sound.

**Remaining blockers: none.**

**Non-blocking notes:**
1. **Audit cap overshoot.** `appendAudit` counts rows and then inserts. If ordinary writes don't already serialize per workspace (for example a `FOR UPDATE` on the workspace row or a revision CAS before the audit write), concurrent writers can push past 10,000 by the number of concurrent writers. That is harmless for a soft cap.
2. **Exempt-path growth.** Revokes are bounded because key creation is capped. Check that `workspace.deletionRequested` is idempotent or terminal, so repeated delete calls can't grow the audit table without limit.
3. **Throttle rollback.** A request rejected with 429 or `WORKSPACE_CAP` rolls back its own bucket increment. Rejected attempts therefore don't consume quota. That seems intended, but it should be a conscious choice.
4. **Header fallback.** An array-valued IP header falls back to the `'shared'` bucket, which caps those users at 10 per hour. This fails closed, which is acceptable.

### Final disposition

No remaining Claude backend blockers. The cap-race finding was explicitly withdrawn after full-context inspection. Ordinary writes already serialize via workspace FOR UPDATE, so audit caps are checked under the same lock. Deletion immediately expires the workspace and revokes every key, making that escape action terminal. Rejected transactions deliberately roll back quota counters. Missing/array-valued trusted IP headers deliberately share the fail-closed bucket. Final remote tests remain required before release; reviewer comments are code review, not execution evidence.


## Neon provider compatibility correction

Actual production migration [40741647922](https://github.com/anchitjaincfa/civicbid/actions/runs/40741647922) verified an empty ledger, applied001 and recorded its checksum, then failed at runtime password provisioning with SQLSTATE XX000. The password transaction rolled back. The temporary owner secret was immediately removed. No deployment was made at this point.

Primary provider documentation: [Neon role management](https://neon.com/docs/manage/roles#manage-roles-with-sql), [official documentation source](https://github.com/neondatabase/website/blob/main/content/docs/manage/roles.md). It explicitly says, “Hashed passwords are not supported.” The earlier generic SCRAM-only policy was therefore incompatible with Neon. This documented provider exception uses raw password values only over certificate-verified TLS; ordinary PostgreSQL retains client-side SCRAM verifiers. SQL is safely formatted with bound values, and application logs contain neither statement nor password. Raw ALTER ROLE text can be visible to privileged database/server telemetry; that provider-required residual is accepted and documented in operations. Runtime roles are still created through SQL, preserving minimal privileges rather than inheriting provider-console administrator memberships.

### First actual focused Claude review

Session f6a9a131-71cc-4f08-aa13-ba7005c93e89, exact first provider patch b5fe5fdf5d28c34ccbd2668710f789376c6549d6:

# Verdict: **APPROVE WITH MANDATORY CORRECTIONS**

The provider correction is right. Neon officially rejects hashed passwords, so sending the raw value over verified TLS is the only compliant path. The rest holds up:

- `format('%I'/'%L')` quoting is correct for the printable-ASCII domain.
- The runtime password sits inside BEGIN/ROLLBACK.
- Owner rotation runs only after commit.
- Error output withholds everything except SQLSTATE.
- The live test's "old password rejected" assertion also catches a CI `trust` pg_hba false-pass.

There is one real TLS/host-binding bug and one test-safety bug.

## Mandatory corrections

**M1. The classified hostname is not bound to the actual TLS peer.**

There are two separate pg behaviours here:

- **The explicit `ssl` object is dead config.** `pg` builds its parameters as `Object.assign({}, config, parse(connectionString))`, so parsed URL values win. `sslmode=verify-full` makes `pg-connection-string` emit `ssl: {}`, which replaces your `{rejectUnauthorized:true, servername}`.
  - Verification still happens by default: Node's default is `rejectUnauthorized: true`, and pg sets `servername` to the host it actually connects to.
  - But your `servername` pin never applies, and the unit test asserts on `plan.config`, not on what pg will use.
- **Query parameters override the hostname.** `pg-connection-string` copies every query parameter into the config and only uses the URL hostname `if (!config.host)`.
  - So `postgresql://u:p@ep-x.us-east-1.aws.neon.tech/db?host=attacker.example` is classified as `neon`.
  - The client then connects to `attacker.example`. A valid public certificate for that name yields `authorized=true`, and the raw owner-chosen password is sent there.
  - `?port=`, `?user=`, `?password=` and a percent-encoded hostname (pg calls `decodeURIComponent`, your check does not) also diverge.
  - The threat requires DSN tampering, but the stated design claim is "hostname spoofing rejected," and it isn't.

Fix (do all three; the third alone closes the hole):

1. For Neon, stop passing `connectionString`. Build `{host, port, user, password, database, ssl:{rejectUnauthorized:true, servername:host}}` from the parsed URL.
2. Reject (don't silently drop) any query parameter outside a tiny allowlist. `ssl*` and `uselibpqcompat` can still be stripped. Reject `host`, `hostaddr`, `port`, `user`, `password`, `dbname`, and `options` unless you truly need it. Also reject any `%` in the hostname.
3. In `assertProviderTransport`, also require `tls.checkServerIdentity(expectedHostname, stream.getPeerCertificate()) === undefined`, passing the classified hostname. This makes the certificate prove the name you classified on, regardless of how pg resolved its host.

Add these tests:
- `?host=evil.example`, `?port=`, and a `%2e`/`%00` hostname must throw.
- Assert on `new pg.Client(plan.config).connectionParameters` (or the effective `ssl`), not on the plan object.
- Feed `assertProviderTransport` a fake stream whose certificate is for a different name; it must throw.

**M2. The live test reads the production secret's name.**

`describe.skipIf(!ownerDsn && !process.env.CI)` runs, and then creates and drops roles, whenever `MIGRATION_DATABASE_URL` is set. That is exactly the variable present during a production migration session or in a root shell.

Fix:
- Use a dedicated `TEST_OWNER_DATABASE_URL`.
- Hard-fail if its host classifies as `neon` or isn't an expected CI host such as `localhost` or the service-container name.

## Should-fix / verify in the gated Neon retry

1. **Runtime password generation.** The same Neon docs page states a password-strength requirement (I recall roughly ≥60 bits of entropy; confirm the wording). Your `16–200 printable` regex accepts values like `aaaaaaaaaaaaaaaa`, which Neon would reject. That fails closed and rolls back, but it's a second avoidable XX000. Generate the value as `randomBytes(…).toString('base64url')`, like the owner rotation does.
2. **Pooler endpoints.** Reject `-pooler` hostnames for migrations. A session `pg_advisory_lock` is meaningless under PgBouncer transaction pooling, and the unlock may land on a different backend.
3. **Server-side exposure of the raw value.** "Never application-logged" is true, but the plaintext appears in the SQL text of the `ALTER ROLE` you execute. It can be captured server-side:
   - in `pg_stat_statements` (`track_utility` is on by default), and
   - in the server log's `STATEMENT:` line if the ALTER errors (`log_min_error_statement=error`).

   You can't suppress either without superuser-only GUCs, and this is inherent to Neon's documented path. Record it as accepted residual risk. After the retry, check whether `pg_stat_statements` holds the statement and whether your role can reset it. The alternative that avoids SQL text entirely is Neon's API `reset_password`; mention it only if that residual risk is unacceptable.
4. **Owner rotation on a console-created role.** Confirm in the retry that SQL `ALTER ROLE current_user PASSWORD` succeeds for the Neon owner role. Also confirm that console or API password reset remains available as the recovery path, since the console-displayed password becomes stale. The root's "old DSN rejected" check covers the success side.
5. **Private API dependency.** `client.connection.stream` is a pg internal. It fails closed if its shape changes, which is acceptable. Pin the `pg` major version so a silent shape change is caught in CI rather than in production.

## Not bugs (checked)

- The `.neon.tech` suffix logic, bare `neon.tech`, the trailing dot and lower-casing are correct. Non-special-scheme URLs aren't auto-lowercased, and you handle that.
- `%L` output is consistent with the session's `standard_conforming_strings`.
- The isolation query fails closed if `civicbid_app` is missing (the `regrole` cast errors).
- The 001 checksum path is unchanged and fail-closed.
- If rotation fails after the runtime commit, the script exits 1 and leaves the old DSN valid, which the root's verification detects.

Release remains gated on M1 and M2 landing, new remote CI passing, and the actual Neon retry.

### Applied corrections

Neon no longer passes a connectionString to pg. Explicit host/port/user/password/database and certificate-checking SSL options bind the classified endpoint to the effective connection. A tiny parameter allowlist rejects host/user/port/database/options overrides, encoded hostnames and pooler endpoints. The actual TLS peer must pass encrypted/authorized checks plus checkServerIdentity for the classified hostname before SQL. Provider tests use only TEST_OWNER_DATABASE_URL, require local disposable hosts and reject query rerouting; they never read the production owner variable. Both payload paths are tested using throwaway local roles and real fresh-connection authentication before/after self-rotation. No environment flag selects a production provider override.

The original001 migration remains byte-for-byte unchanged (Git blob6497d2324be7af5a5ddc99eb0c2bfb65d273ffba). Its existing checksum must verify on retry; no ledger backfill or trust-on-first-use exception is introduced.

### Actual focused Claude re-review

Session 0c2b3a9e-d67c-4bdb-8bb2-f016706ab5ac, exact hardened patch2818f347e92df07b6f817fec4e172cd39a5ce2dc:

**Verdict: APPROVE for the actual Neon retry, once the 2818f347 CI is green. There are no mandatory fixes.**

**M1 (peer binding): resolved.**
- Neon no longer takes a `connectionString`, so URI query keys cannot reach pg's parser.
- The allowlist plus the `%` and pooler rejections close the override paths I raised.
- `ssl:{rejectUnauthorized:true,servername}` makes Node verify the certificate during the handshake, before SCRAM.
- `checkServerIdentity` after `connect()` is a correct second check on the same `connection.stream`.
- The tests assert the effective `connectionParameters`. `sslmode=disable` is overridden, and the wrong-SAN case throws even with `authorized:true`.
- Ignoring `sslmode` and `uselibpqcompat` is safe because neither can weaken the pinned config.

**M2 (test variables): resolved.**
- The integration tests read only `TEST_OWNER_DATABASE_URL`.
- `localTestOwner` rejects remote hosts and any query string, which blocks the `?host=` reroute.
- `skipIf(!ownerDsn&&!CI)` plus the explicit throw means CI cannot silently skip.
- The literal `provider` argument is test-only. The production provider is still derived only from the hostname.

**Provider behaviour:** this is consistent with the Neon roles doc and with what you observed. Neon rejected the SCRAM verifier with XX000, so sending the raw password through SQL is required. Server-side visibility of that statement is a documented residual. On the client side:
- Errors are reduced to SQLSTATE.
- `format(%L)` handles quoting, including `'` and `\` in the 16–200 printable-ASCII range.
- Neither secret is logged or returned.

**Retry path:**
- 001 has a stored checksum from the first attempt, so it will be skipped after strict verification.
- The runtime password is set in its own transaction after the isolation assertion.
- Owner rotation fails closed: no `migrationComplete` line and exit code 1.

**Non-blocking (fix whenever convenient):**
1. Gate `pg_advisory_unlock` in `finally` on a `locked` flag set after the lock query succeeds. At the moment, an `assertProviderTransport` failure still sends one secret-free unlock statement. That contradicts the "no SQL before verification" wording in OPS, although it exposes nothing.
2. Add `expect(parsed.connectionParameters.enableChannelBinding)` (or the equivalent) to the effective-parameters test, so the `channel_binding=disable` mapping is pinned.
3. Optionally set `options: ''` explicitly so `PGOPTIONS` from the environment cannot add session settings. This is not a peer or secret risk, just hygiene.

**Retry preconditions (operational, not code):**
- 2818f347 CI is green, including both real-PostgreSQL provider branches.
- The root has a fresh owner DSN, because the old one was removed.
- After the run, root confirms that runtime health passes, that the old owner DSN fails authentication, and that the owner secret is deleted.

If any of these fail, stop. Do not change code during the retry window.

### Final disposition and evidence

No mandatory reviewer fixes remain. Adopted the small lock-held flag suggestion so a transport-verification failure cannot issue even the secret-free cleanup unlock statement. Other optional hygiene suggestions do not weaken the bound hostname/certificate policy. Existing pg8.23.1 is exactly pinned. Root-generated runtime password and ephemeral owner rotation values use32random bytes. Owner rotation and old-DSN rejection remain actual production retry gates, followed by terminal owner-secret removal.

First provider patch [remote verification40742673742](https://github.com/anchitjaincfa/civicbid/actions/runs/40742673742) passed67tests plus8desktop/mobile browser cases, strict checks, both non-superuser migrations, build and secret scan. Hardened final code still requires the parent's fresh exact-source CI and actual Neon retry. Code review alone is not provider execution evidence.

# Claude full integration review

## Actual response

# CivicBid integration and release review

**Verdict: NO-GO.** Run 40737426193 will likely fail, and production smoke cannot pass as written. The architecture boundaries (synthetic sticky, manual handoff, user-reported receipts, runtime role separation, definer-only purge) are implemented coherently. The blockers are specific defects.

## Confirmed blockers

**1. Fixture cleanup never works.** This affects `scripts/production-smoke.ts` (the `finally` block) and `e2e/workflows.spec.ts` (the cloud test's `finally`).
- Both send `delete` with `{}`, but `DeleteRequest` requires `{confirm:'DELETE'}`.
- The server returns 400. Smoke's `call()` asserts 200, so smoke always exits 1.
- Each smoke run leaves two non-synthetic production workspaces live for 90 days, with an immutable approval, receipt and outcome. E2E fails the same way silently.
- **Fix:** send `{confirm:'DELETE'}`, assert 200, then assert `read` returns 401 for each key.

**2. The E2E cloud test cannot reach "Approve enabled."** This is in `e2e/workflows.spec.ts`, the `commands` array.
- The order is `reviewItems` then `estimate`. In `applyBidCommand` case `'estimate'`, changed lines reset `itemsReviewed=false`.
- The IFB blocker "Review agency bid items…" stays, so `toBeEnabled()` fails in both projects.
- Smoke orders these correctly.
- **Fix:** move `reviewItems` after `estimate`.

**3. "Approve this exact packet" does not bind to what the reviewer saw.** This is in `shared/domain.ts` (`applyBidCommand` case `'approve'`), `BidCommandSchema` (`approve` has no fields), and the approve modal in `App.tsx`.
- The server rebuilds artifacts from current state and freezes them.
- Bid CAS covers bid edits, but workspace profile and evidence also feed `packet.json`. They can change between preview and approval without causing a conflict.
- The UI also allows approval with no preview at all.
- **Fix:**
  - Add `expectedManifestHash` (and optionally `expectedWorkspaceRevision`) to `approve`.
  - Compare it to `digest.hash` and return 409 on mismatch.
  - In the UI, require a current preview and send `packet.hash`.

**4. Frozen artifacts bypass the storage quota.** This is in `server/service.ts`, `assertStorageBudget`.
- `(data-'artifacts')` excludes artifacts. Each approval can hold about 1 MB (domain cap), with 10 per bid and 50 bids.
- That allows roughly 500 MB per workspace of immutable, unpurgeable-until-expiry data. One workspace can exhaust free Neon storage.
- **Fix:** do one of the following:
  - Count artifact bytes against a separate per-workspace immutable cap.
  - Stop copying `sources/*.txt` into approvals. Snapshots are already immutable and hash-referenced, so the source files can be rebuilt from `snapshotIds`.

**5. Stage is wrong after approval is invalidated.** This is in `deriveStage` and `applyBidCommand`.
- `handoffAt` is never cleared or tied to an approval.
- After any packet edit, `approvalId` clears, but the bid still shows "Handed off," ahead of the approval check.
- **Fix:** store `handoffApprovalId`. Treat the handoff as stale, or clear it, when `changesPacket` is true, and show that state explicitly.

**6. Receipt-time rejection from clock skew and DST.** This involves `ReceiptForm` (default `instantToLocalPrecise(now())`), `resolveReportedTime` (`disambiguation:'reject'`), and `recordReceipt` (`received>now` / `<approvedAt`).
- **Clock skew:** a browser clock even slightly ahead of the server makes the default value fail as "future." A clock behind the server can land before `approvedAt` shortly after approval.
- **DST:** any receipt in the 01:00–02:00 fall-back hour cannot be entered at all. The next one is Nov 1, four days away.
- **Fix:**
  - Allow a bounded skew tolerance on the server.
  - Have the server stamp the default time, or have the client pre-fill from server time.
  - Add an explicit earlier/later offset choice for the ambiguous hour.

## Hypotheses to verify (not confirmed)

- **Sample snapshot hash.** `exampleWorkspace` hardcodes `sha256:'b7436c…'`, and `insertSnapshot` rejects mismatches. If the constant is wrong, `copyExample:true` creation returns 400. No cloud test covers this path. Compute the hash at runtime.
- **Migration ledger has no checksum.** Combined with `CREATE TABLE IF NOT EXISTS`, any previously committed version of `001` means the altered SQL silently never runs. The final workflow should assert catalog state, not just ledger rows:
  - grants per table
  - `immutable_rows` triggers
  - `purge_expired_workspaces` `prosecdef` and owner
  - constraints
- **Pooled migration URL.** If `MIGRATION_DATABASE_URL` is a Neon `-pooler` host, the session `pg_advisory_lock` is meaningless. Assert a direct host.
- **Pre-existing runtime role.** If `civicbid_app` was created by another role (for example, the Neon console), the CI owner may lack ADMIN, and `ALTER ROLE … LOGIN PASSWORD` fails.
- **LA/SF dataset assumptions.** The `$where` field names and the UTC-from-column-description heuristic in `loadProvider` are unverified beyond smoke's "≥1 record from one provider."
- **CI create throttle.** `IP_HASH_SALT` must be present in the CI `test:serve` env, or creation returns 503.

## Minor confirmed issues

- **Burden ignored for non-labor lines.** `burdenBps` only applies to labor in `calculateEstimate`, but the UI and CSV accept and export it for every category.
- **Float-to-cents rounding.** `Math.round(Number(v)*100)` turns 1.005 into 100 instead of 101. Parse decimal strings instead.
- **Edited source URL is dropped.** The edit-details form shows "Source URL," but the `details` command drops it silently.
- **Outcome correction defaults to a superseded receipt.** `OutcomeForm` defaults to `initial.submissionEventId` and lists superseded receipts. After a receipt correction, the server always rejects these.
- **Activity order differs.** The cloud audit arrives DESC and is reversed, so it shows oldest-first. The sample shows newest-first.
- **Withdrawn shows as "Lost."** `deriveStage` maps `withdrawn` to `lost`.
- **Reused approval keeps the original approver.** Re-approving a reused prior approval keeps the original `actorId`. Only the audit row shows the new approver.

## Tests don't yet prove

- **Separation of duties:** rejection when the approver edited; acceptance by a distinct reviewer.
- **CAS paths:** 409s for bid revision, workspace revision, and receipt/outcome head.
- **Correction uniqueness:** the `submission_one_correction` unique index under concurrent corrections.
- **Approver role:** a viewer or editor cannot approve.
- **Purge as runtime:**
  - `civicbid_app` calling `purge_expired_workspaces()` actually cascades the immutable tables.
  - A direct `DELETE` or `UPDATE` by runtime fails with 42501.
- **Deadline DST rejection** and **approval reuse.**
- **Production browser check:** smoke reports `productionVisualsVerified:false`. Playwright is hardwired to `127.0.0.1` with a webServer. Add a production project that runs the read-only and sample flows against the deployed URL.

## Final workflow

The final workflow file was not included, so I can't review it. It should, in order:

1. Pin the reviewed green SHA.
2. Run migration with rotation.
3. Assert catalog state.
4. Delete the owner secret.
5. Deploy the exact SHA via the CLI.
6. Run smoke with the fixed cleanup, and fail on any leftover workspace.
7. Run the production browser pass.

## Disposition

Confirmed root test issues fixed: cleanup sends confirm DELETE and proves access revoked; reviewItems follows estimate. Approvals now require the manifest hash actually previewed, with409 if workspace evidence/profile changes concurrently. UI requires preview hash before confirm. Frozen approval bytes bounded by separate8MB/workspace quota. Packet-changing edits clear working handoff. For receipt clocks, do not silently rewrite or tolerate future claimed times: new reports start blank and allow an explicit ISO timestamp with offset to disambiguate DST, while the local-time path still rejects ambiguities as planned. Exact-decimal UI parsing uses BigInt half-up rather than binary float. Source URL editing is snapshot-versioned. Actual CI already proved sample snapshot hashes, runtime immutable-record denial, definer cleanup, DST rejection, roles/CAS and histories; those reviewer hypotheses are not new failures. Additional tests cover the approval preview race. Production read-only/sample browser verification will run remotely against the actual returned URL after deployment. Final exact checks and unresolved limits are recorded in RELEASE.md.


## Actual focused re-review

**Verdict: NO-GO. Two confirmed blockers.** Everything else in the six-item list checks out against this diff.

## Blocker 1: both Playwright specs are syntactically broken

**Files:** `e2e/workflows.spec.ts` in `nav()`, and `e2e-production/live.spec.ts` in `nav()`.

```ts
const navName=new RegExp('^'+name+'(?:\\s+\\d+)?
```

The string literal is never closed. Right after it, the entire remainder of each file is inserted again:

- `live.spec.ts` contains both tests twice, followed by an orphan `);await expect(...`.
- `workflows.spec.ts` contains all four tests twice, followed by the old `const visible=…` and `nav` tail.

This is what a JS `String.prototype.replace()` does when the replacement text contains `$'`. That pattern means "insert the text after the match." The intended `…)?$')` was expanded.

Effects:
- Playwright fails to load both files with a parse error. It would also reject the duplicate test titles.
- `tsconfig.json` excludes `e2e` and `e2e-production`, so `npm run typecheck` cannot catch it.
- Run 40739370356 should fail at `npm run test:e2e`, and the `browser` job in `production-smoke.yml` will fail too.

The earlier browser pass doesn't carry over, because these selector fixes are exactly what changed.

**Fix:**
- Write `new RegExp('^'+name+String.raw\`(?:\s+\d+)?$\`)`.
- If the edits are scripted, use a function replacer or escape it as `$$'`.
- Check that each test title appears once.
- Add a cheap CI guard before `npm ci` finishes the long path: `npx playwright test --list` and the same with `--config playwright.production.config.ts`. Alternatively, add a tsconfig that covers the e2e folders.

If this is only an artifact of how the patch was pasted, prove it with `gh api …/contents/e2e/workflows.spec.ts` and count `test('sample desk`. It should be exactly 1.

## Blocker 2: production migrations fail on the pre-checksum ledger

**File:** `scripts/migrate.ts`, in the per-migration loop.

`ALTER TABLE … ADD COLUMN IF NOT EXISTS checksum text` leaves every existing row's checksum as `NULL`. The loop then compares `applied.rows[0].checksum!==checksum`, which means `null !== <hex>`. So every already-applied migration throws "Applied migration changed".

Production is already migrated, since the smoke workflow creates workspaces there. That means the first `migrate.yml` run fails before the role and password step. CI never sees this because it starts from an empty database: the first run inserts checksums and the second run matches them.

**Fix:** treat a `NULL` checksum as trust-on-first-use. Run `UPDATE … SET checksum=$2 WHERE version=$1 AND checksum IS NULL`, log it, and only treat a non-null mismatch as fatal. Add a regression test that seeds a ledger row with a `NULL` checksum before `npm run migrate`.

If you'd rather confirm before patching, run this read-only check on production: `SELECT count(*) FROM civicbid_schema_migrations WHERE checksum IS NULL`, or check whether the column exists at all.

The failure isn't destructive: the advisory lock is released and nothing is half-applied. It does block the release path, and owner rotation won't run, so the root operator must delete the secret by hand.

## Confirmed correct (no action)

- **Approval binding:**
  - `expectedManifestHash` is checked in `applyBidCommand` under the workspace and bid lock, with a 409 on mismatch.
  - The integration test covers an evidence change on a stale preview with no persisted record.
  - Same-actor-only dedupe is applied on both the domain side and the server side.
- **Handoff:**
  - `handoffAt` is cleared on packet change and on any approval-id change.
  - `deriveStage` gates `handed_off` on `approvalCurrent`.
  - The workspace-edit then re-approve then restore regression covers this.
- **Delete:** both `production-smoke.ts` and the e2e test use `confirm:'DELETE'` followed by a read that returns 401.
- **Quotas:**
  - The 8MB frozen check rolls back atomically, and there's a test.
  - The write limit doesn't increment on a 429, because the transaction rolls back, and there's a test.
  - Revoke and delete are exempt from the rate limit.
- **Receipts:** new receipts start blank. The explicit-offset ISO path goes through `InstantSchema`, and the server still rejects future or pre-approval times. The local-DST rejection is acceptable as designed.
- **`parseScaledDecimal`:** rounds half-up exactly, has a `MAX_SAFE_INTEGER` bound, rejects exponents, and is used in CSV import, form inputs and tabulation.
- **Sources:** a metadata failure now degrades to unverified deadlines with blank UTC.
- **Workflows:**
  - `migrate.yml` requires main, an exact SHA, and a green `verify` check run.
  - `ci.yml` and the manual bootstrap are split.
  - gitleaks is pinned by sha256 and fails closed if the hash is wrong.

## Non-blocking (fix when convenient)

1. `migrate.yml` and `cleanup.yml` use `actions/checkout` without `persist-credentials: false`. The token scope is read-only, but the job then runs `npm` with DB secrets present. Match the other workflows.
2. The workspace cap in `service.ts` `create` is a count-then-insert without a lock, so concurrent creates can slightly overshoot 20. It's also a global lockout lever for anyone who can stay within the creation throttle. That's acceptable for an evaluation deployment, but say so in the docs.
3. In `extract`, the 10/hr bucket now applies even when no model is configured, so deterministic suggestions get rate-limited. Confirm this is intended.
4. The e2e receipt step uses `receivedAt == approvedAt`. That passes only if the bound check is inclusive (`>=`). It's worth one domain test pinning the equality case.

## GO condition

GO once both of these hold:
- **Blocker 1** is fixed and a fresh `ci.yml` run is fully green, including `test:e2e` on both projects.
- **Blocker 2** is either fixed with a `NULL`-backfill test, or proven not to apply because production has zero `NULL` checksum rows.

## Final correction and factual rebuttal

The parent test harness replacement incorrectly expanded JavaScript $' and duplicated suffix text. It was rewritten using literal regexes and function replacements; each of the4local-runner and2production test titles now appears exactly once. The actual tsconfig includes e2e and e2e-production, and the remote typecheck DID catch this error (contrary to the reviewer assertion). Run40739779918 then passed typecheck, both migrations, all unit/API tests, build and6/8browser cases. The two remaining browser failures were a required historical-approval selection in the test; the app correctly refused to infer which previously approved packet had been externally submitted. The test now selects it explicitly. The production database is NOT already migrated: no production workflow or deployment had occurred at this review. We keep fail-closed migration checksums rather than trust-on-first-use. migrate logs existing ledger row count so first production execution can prove this condition. API reviewer independently retracted the count-race claim after seeing the transaction-held global creation lock. All model/code changes remain subject to final fresh cloud checks and production evidence.

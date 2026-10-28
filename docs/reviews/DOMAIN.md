# Claude domain implementation reviews

Actual signed-in Claude Code invocations, tool-disabled and no-session-persistence; code passed through stdin in memory. All source/tests remain in GitHub; no local checkout, dependency install or build.

## Review 1 — actual response

# CivicBid DOMAIN review: blockers and fixes

## Blockers

**1. Two different instant parsers can let a receipt skip its time-window check.**
`InstantSchema` validates with `Temporal.Instant.from`, but every comparison uses `Date.parse`. Temporal accepts forms that `Date.parse` turns into `NaN`, such as `2026-11-01T10:00:00,5Z` (comma fraction). The consequences:

- In `recordReceipt`, `if(received>now||received<Date.parse(approval.approvedAt))` is false for `NaN`, so the window check passes. `reportedLate` is also false.
- `icsDate(e.due)` throws `RangeError` inside `buildArtifacts`.
- `nowNumber` returns `NaN`, so every freshness check silently fails or passes.

Fix this once, in the model. Canonicalize on input, and use one numeric helper:
```ts
export const InstantSchema = text(40).refine(...).transform(v=>Temporal.Instant.from(v).toString());
// domain
const ms=(v:string)=>Temporal.Instant.from(v).epochMilliseconds;
const nowNumber=(v:string)=>ms(InstantSchema.parse(v));
```
Then replace every `Date.parse` (readiness `fresh`, addenda, tasks, approve, receipt) with `ms`. The output type is still `string`, so there is no consumer change.

**2. Handoff is unguarded, and approvals go stale silently.**
`case 'handoff':changesPacket=false;bid.handoffAt=ctx.now;` runs with no approval, an expired approval, or a synthetic bid. Separately, workspace edits (profile or evidence) change `packet.json` but never clear `bid.approvalId`. As a result, `deriveStage` reports `approved` for a packet that no longer matches.

Add and export:
```ts
export async function currentApproval(ws,bid,snapshots,approvals,now){
  const a=approvals.find(x=>x.id===bid.approvalId&&x.bidId===bid.id);
  if(!a||ms(a.expiresAt)<=now)return null;
  const d=await digestArtifacts(buildArtifacts(ws,bid,snapshots));
  return d.hash===a.manifestHash?a:null;
}
```
In `handoff`, require `owner`/`reviewer` and a non-null `currentApproval`, and fail on synthetic data. The UI and API should use `currentApproval` rather than `bid.approvalId` to decide what to display.

**3. `deadlineVerified` carries over when the deadline changes.**
`Object.assign(bid,command.details,...)` keeps `deadlineVerified:true` whenever the UI resends it with a new `dueLocal`. Change it to:
```ts
const due=resolveDeadline(command.details.dueLocal,command.details.dueTimezone);
const changed=due!==bid.dueAtUtc||command.details.deadlineOriginalText!==bid.deadlineOriginalText;
Object.assign(bid,command.details,{dueAtUtc:due,deadlineVerified:changed?false:command.details.deadlineVerified});
```
With this change, verification takes a second, explicit save. Approval still freezes `dueAtUtc` and `deadlineVerified`, which is correct.

**4. Separation of duties can be bypassed.**
- *Settings:* `applyWorkspaceCommand` only calls `ensureEdit`, so an editor can set `separationOfDuties:false` (or change `approvalTtlHours`) and then approve. Add `if(command.type==='settings'&&ctx.role!=='owner')fail(...,'FORBIDDEN',403)`.
- *Laundering:* `bid.lastEditorId` records only the most recent editor. Owner A makes the substantive edits, B fixes a typo, and A can then approve. A pure fix needs the history of editors since the last approval. Add `editorIdsSinceApproval?:string[]` to `CommandContext`; this is ctx only, not a schema change, and the server derives it from audit. Reject the approval if `ctx.actorId` is in that list.
- *Creator:* `createBid` sets `lastEditorId:''`, so the person who imported the source and set the deadline is never recorded. Change the signature to `createBid(raw,ctx)`, set `lastEditorId:ctx.actorId`, and use `newId(ctx)` for the snapshot ID. That also makes tests deterministic.

**5. Outcomes can point at a superseded receipt.**
`submissions.some(s=>s.id===command.submissionEventId)` accepts any receipt in the chain. Require `command.submissionEventId===bid.receiptHeadId`. Also reject a tabulation with more than one `ours:true`, and reject `won` with `awardCents===0`. Correcting a receipt after an outcome exists leaves the outcome pointing at an old receipt. Either fail with a `CONFLICT` asking for the outcome to be corrected, or document that this is allowed.

**6. `exampleWorkspace` crashes near the November DST change.**
`const due=instantToLocal(future(7+i*5))` keeps the current wall-clock time. If `now+7d` lands between 01:00 and 01:59 on 2026-11-01, `resolveDeadline` (with `disambiguation:'reject'`) throws, so seeding the sample fails one hour a year per offset. Use a fixed time instead: `instantToLocal(future(7+i*5)).slice(0,10)+'T14:00'`.

The hardcoded `sha256:'b743…'` is unverified and will drift whenever `text` changes. Make the function async and compute the hash, or add a test that asserts it.

## Correctness (should fix)

- **Evidence kind is never checked.** In readiness, a `license` requirement can be satisfied by the insurance document. Add `if(doc.kind!==r.kind&&doc.kind!=='other'&&r.kind!=='other')blockers.push('Evidence kind does not match: '+r.label)`.
- **Registration and insurance on the profile are ignored.** `dirNumber`, `dirExpiresOn`, and `insuranceExpiresOn` are never checked. When `workType!=='unknown'` or `wage.required==='yes'`, block if `!dirNumber` or `!dateValidThrough(dirExpiresOn,at)`. Treat insurance the same way. This stays an internal evidence check.
- **The wage determination isn't tied to the bid.** Add a warning when `wage.county` differs from `bid.county` (case-insensitive), and when `wage.verifiedOn` is older than `sourceFreshHours`.
- **Receipts against stale approvals go unflagged.** `recordReceipt` accepts receipts after `approval.expiresAt`, and for approvals that are not `bid.approvalId`. These are historical facts, so keep recording them. But this justifies one schema addition, `approvalExpiredAtReceipt:boolean` (`received>ms(approval.expiresAt)`), in the same spirit as `reportedLate`.
- **Approvals can bind to revision 0.** In `approve`, `workspaceRevision:ctx.workspaceRevision??0` should fail when the revision is undefined.
- **License class match is case-sensitive.** `licenseClass.split(...)` should normalize to `toUpperCase()` on both sides.
- **Artifact paths come from IDs.** `'sources/'+s.id+'.txt'` uses `IdSchema`, which permits `/` and `..`. Snapshot IDs are server-generated, but add `/^[A-Za-z0-9_-]+$/` to `SnapshotSchema.id` (or assert it in `buildArtifacts`) before zip export.
- **Node version.** Global `crypto.subtle` and `crypto.randomUUID` require Node ≥19 (ideally 20). Pin `engines`. Otherwise, browser/Node parity looks fine: Temporal polyfill, TextEncoder, structuredClone.

## Verified as sound

- BigInt estimate rounding and the cap.
- Canonical JSON uses code-unit key sort and integers only.
- Manifest ordering.
- ICS folding counts octets.
- CSV formula prefixing.
- `reject` disambiguation for deadlines (fail-closed in both the gap and the overlap).
- Citation exact-slice check with `bidId` binding.
- Synthetic stickiness via `bid.synthetic=workspace.synthetic||input.synthetic`.
- The CAS-style `receiptHeadId`/`outcomeHeadId` chain checks.

## Pure domain tests for the next CI run

1. **Instants:** a comma-fraction and a `+05:30` instant both canonicalize; `recordReceipt` with `receivedAt` after `now` fails.
2. **DST:** `resolveDeadline('2026-03-08T02:30')` and `('2026-11-01T01:30')` throw; `('2026-11-01T00:59')` gives `07:59Z`; `exampleWorkspace` seeded with `now` = `2026-10-25T08:30:00Z` does not throw.
3. **Determinism:** the same inputs produce an identical `digestArtifacts` hash across two calls and with reordered `snapshots` and `documents`; one changed byte in evidence content changes the hash.
4. **Stale approvals:** after a workspace document edit, `currentApproval` returns null and `handoff` fails.
5. **Deadline verification:** changing `dueLocal` with `deadlineVerified:true` stores false.
6. **Separation of duties:** an editor changing settings gets 403; the laundering case gets 403 when `editorIdsSinceApproval` includes the approver.
7. **Outcomes:** an outcome against a superseded receipt fails; a correction with the wrong `supersedesId` returns 409.
8. **Estimates:** golden values for rounding, including a 9000 bps margin and the cap boundary at `1e12`.
9. **Citations:** UTF-16 offsets on a source containing emoji; `proposeRequirements` output passes `validateCitation`.
10. **Sample hash:** the `exampleWorkspace` hash equals `sha256(text)`.

## Disposition

Adopted: canonical Temporal instants and epoch comparisons; currentApproval helper rechecks readiness/hash/TTL; tracked package handoff is restricted to current owner/reviewer approval; deadline changes reset verification; settings owner-only; independent-review ctx derived from authoritative audit; initial creator set by API; current receipt head required for new outcomes; at most one own tabulation row; 14:00 sample deadlines; sample SHA regression; evidence-kind matching; wage county/date warnings; historical approval-expiry flag; authoritative revision guard; class case normalization; safe snapshot filenames. Fixed TS7 control-flow narrowing with a function declaration for fail(). Source/addendum/item edits also reset item attestation. Precise receipt helpers preserve milliseconds while rejecting DST ambiguity.

Rejected with evidence: mandatory DIR/insurance solely from work type or wage applicability would contradict verified California registration exceptions and distinct obligations; readiness therefore gates explicit source requirements and evidence, not a universal legal claim. Rejecting won outcomes with unknown/zero entered amount would suppress honest on-call or unresolved award reporting. Historical outcomes remain immutable when a receipt is later corrected; the UI must show that their referenced receipt is superseded, as specified in the four-round planning contract. Re-approval dedupes only unexpired identical manifests so an expired approval does not permanently prevent renewal; immutable approval events capped at 10.

## Verification

Tests are committed in tests/domain.test.ts and executed only in GitHub Actions. Parent owns cloud evidence and final integrated release verification. A focused second Claude review checks the applied fixes and preserves disagreements above.


## Focused review 2 — actual response

# CivicBid DOMAIN re-review

**Verdict:** The six original blockers are resolved. Two remaining issues are still material (1 and 2). Two more are fail-open or crash paths worth fixing in the same pass (3 and 4). The rejections are accepted: no DIR or insurance gating by `workType`, and zero-amount `won` stays allowed.

## Remaining material issues

**1. `ctx.now` is stored without canonicalization in records that never pass through a schema.**
`nowNumber(ctx.now)` validates the value but discards the canonical form. The raw string is then written to several places:

- `approvedAt` and `actorId` on `ApprovalRecord`
- `loggedAt` on `SubmissionEvent` and `OutcomeEvent`
- `observedAt` in `createBid`

Bid fields are rescued by `validateBid` because the schema transforms them. `out.approvalRecord`, `out.submissionEvent` and `out.outcomeEvent` are never parsed. A comma-fraction or `+05:30` `now` therefore persists in non-canonical form. Comparisons still work through `instantMs`, but DB or `timestamptz` storage and audit equality may not.

`exampleWorkspace(now)` has the same gap: it never parses `now`, and its bids skip `BidSchema`.

Fix:
```ts
const nowIso=InstantSchema.parse(ctx.now), now=instantMs(nowIso);
```
- Use `nowIso` everywhere `ctx.now` is currently stored.
- Parse the three `out.*` records through their schemas before returning.
- Do the same at the top of `createBid` and `exampleWorkspace`.

**2. Packet scope and readiness scope can diverge.**
- `buildArtifacts` hashes evidence only for requirements where `applicability==='required'`.
- `evaluateReadiness` checks evidence for every requirement that is not `unknown` or `not_applicable`.

If `Requirement.applicability` has any other value (such as conditional or optional), that evidence gates readiness but is not hashed. An edit to it would then leave `currentApproval` valid.

Fix: use one shared predicate in both places, e.g. `requiresEvidence(r)`, so they cannot drift. If the enum is exactly those three values, add a test that pins it.

## Fail-open and crash paths

**3. `approve` fails open when `ctx.approvals` is missing.**
`approvals=(ctx.approvals??[])` skips both the duplicate-hash reuse and the 10-record cap. `handoff`, receipts and outcomes all fail closed in the same situation. Require `ctx.approvals` in `approve`, the same way revisions are required.

**4. Wage-date parsing can throw inside readiness.**
`instantMs(wage.verifiedOn+'T00:00:00Z')` throws `RangeError` if `DateSchema` is regex-only and accepts `2026-02-30`. That error propagates:

- `evaluateReadiness` throws instead of returning a blocker.
- `currentApproval` throws, so `handoff` returns 500.

Fix one of two ways:
- Validate dates with `Temporal.PlainDate.from(v,{overflow:'reject'})` in the model.
- Wrap the freshness computation and push a blocker on failure.

## Should fix (not blockers)

- **`deriveStage` still trusts `bid.approvalId`.** After a profile or document edit it reports `approved` for a stale packet, and the UI is expected to call `currentApproval` to compensate. Move this into the domain: `deriveStage(bid, approvalCurrent:boolean)`, and return `preparing` when the approval ID is set but not current.
- **`workspace.lastEditorId` is broader than any one packet.** Editing an evidence document that this bid does not map still blocks the approver on every bid. In a two-person shop where A maintains documents and B prepares bids, SoD can deadlock. This is defensible as fail-closed, but either:
  - document it as intended, or
  - rely only on `editorIdsSinceApproval` once the server scopes it to packet-relevant edits (profile, plus documents mapped by this bid).
- **Contract for `editorIdsSinceApproval`.** The domain no longer records the creator (`createBid` still sets `lastEditorId:''`). For a bid that has never been approved, the server must derive editors since **creation**, including the importer. Write that rule down and test it on the server.
- **Reused prior approval.** When `approve` reuses a prior approval, the existing record keeps the old `actorId`. Make sure the audit log records the actor who re-attached it.
- **Receipts against a superseded approval.** These are recorded but not flagged; only expiry is flagged. Optional: add `approvalCurrentAtReceipt`, set as `approval.id===bid.approvalId`, in the same spirit as `reportedLate`. Note that this cannot be reconstructed later.
- **Dead code.** `workspaceRevision:ctx.workspaceRevision??0` is now unreachable after the guard. Drop the `??0` so it doesn't suggest a default exists.

## Verified sound in this revision

- Instant comparisons all go through `instantMs`; there is no `Date.parse` left.
- `currentApproval` checks TTL, readiness and the hash, and `handoff` is gated by it and by role.
- Synthetic records fail through readiness.
- Changing the deadline clears verification.
- Settings changes are owner-only.
- SoD fails closed with 503 when history is missing.
- Outcomes must reference the receipt head, and a tabulation can have at most one `ours` row.
- Evidence kind is checked.
- License-class comparison is case-insensitive.
- Snapshot IDs are path-safe.
- The fixed 14:00 sample deadlines avoid the DST hour.
- `resolveReportedTime` keeps sub-minute precision.

## Tests to add

1. `applyBidCommand` with `ctx.now='2026-11-01T10:00:00,5Z'`: `approvalRecord.approvedAt` and `submissionEvent.loggedAt` are canonical (`…10:00:00.5Z`).
2. `approve` without `ctx.approvals` fails.
3. `wage.verifiedOn='2026-02-30'` with `required:'yes'` either is rejected by the schema or produces a blocker, and does not throw.
4. After a mapped-evidence edit, both `deriveStage(bid,false)` and `currentApproval` show the bid as not approved.
5. Every applicability value that readiness gates also appears in `packet.json` evidence.

## Final disposition of focused review

Adopted canonical ctx.now before any immutable event persistence and canonical example/create timestamps. Approval requires explicit authoritative approval history; all server/test callers supply it. deriveStage now accepts approvalCurrent=false and only says approved when the consumer supplies a positive currentApproval result. Kept the exact three-value applicability enum; pinned it in a schema test, so the speculative conditional-applicability drift does not apply. DateSchema already rejected impossible dates safely, verified in tests; additional wage-date rejection test added. Owner settings and independent-review history remain fail-closed; creator actor is assigned by the server before first persistence. API review additionally identified PostgreSQL NUL input handling; shared text and source normalization now reject NUL before persistence. No blanket registration rules or invented legal-compliance claims were introduced.


## Final-integration focused review 3 — actual response

# CivicBid final-integration domain review

**Verdict: one material bug remains. Hold until it's fixed.** The other three fixes check out.

## Fixes confirmed

- **Preview-hash binding.** `approve` rebuilds the artifacts from the server's `workspace`, `bid` and `snapshots`, digests them, and compares against `expectedManifestHash`. A mismatch returns 409 `CONFLICT`. Profile and evidence are in `packet.json`, so the first test covers the reported gap. Readiness runs before the hash check, so a stale preview of a bid that is no longer ready gets 403 `NOT_READY` instead of 409. That is acceptable.
- **Same-hash reuse.** `prior` is now matched on hash, actor and unexpired status. A second reviewer gets a fresh record with their own `actorId`, and that path correctly counts toward the 10-record limit. The separation-of-duties check runs before reuse, so reuse cannot bypass it.
- **Decimal parser.** The regex is ASCII-only (no `u` flag), rejects sign, exponent, `.` alone and >80 characters, and rounds half-up via the next digit. I checked `0.0005`@3 → 1, `+1.`, `.5`, scale 0, and that the `MAX_SAFE_INTEGER` boundary is exact.
- **Bid-side handoff.** Packet-changing bid commands clear `handoffAt` together with `approvalId`.

## Remaining bug: `handoffAt` survives into a later approval of a different packet

Workspace commands (`profile`, `document`, `deleteDocument`) change the packet hash but never touch the bid, so `bid.handoffAt` stays set. `approve` also never clears it. Sequence:

1. Reviewer approves packet A (hash H1), then records the handoff.
2. An editor changes evidence content. A is no longer current, and `deriveStage(bid, false)` correctly shows `preparing`.
3. A reviewer previews and approves packet B (hash H2). `bid.approvalId` = B, and `handoffAt` still holds the time from step 1.
4. `deriveStage(bid, true)` returns `handed_off` for B, a packet that was never handed off.

This is the same stale-handoff problem the root reviewer raised, reached through the workspace instead of a bid edit. The new test only covers the bid-side `narrative` path.

**Minimal fix:** in `approve`, after choosing the resulting id (prior or new), clear the handoff whenever the id changes:

```ts
const resultId = prior ? prior.id : record.id;
if (resultId !== bid.approvalId) bid.handoffAt = '';
bid.approvalId = resultId;
```

This also clears the handoff in two benign cases: a second reviewer approving the same hash, and re-approval after expiry. Both are conservative, and the user can simply re-track the handoff. If you would rather keep the handoff when the hash is unchanged, store a `handoffApprovalId` and require it to equal `approvalId` in `deriveStage`. That adds a field, so it is a larger change.

**Test to add:** approve → handoff → `applyWorkspaceCommand` document edit → approve with the new preview hash → expect `handoffAt === ''` and `deriveStage(bid, true) === 'approved'`.

## Not issues (within stated scope)

- `recordReceipt` accepts any approval from this bid, including expired ones. This is deliberate: it is recorded in `approvalExpiredAtReceipt` and `reportedLate*`.
- The parser can return values up to `MAX_SAFE_INTEGER` that are larger than the schema bounds (e.g. `unitCents` ≤ 1e10). You said downstream schemas enforce those bounds, and they do.
- The reuse path doesn't refresh `expiresAt`. That matches the same-actor, unexpired dedupe you specified.
- `fixture`, `ctx` and `approvalCommand` aren't shown. I assumed `ctx()` supplies `approvals: []` and revisions. Otherwise the first test would fail with 503 or 400 rather than test anything.

## Mechanical followup review 4 — actual response, formatting simplified

**Yes, the patch resolves the stale-handoff defect on both paths.**

- **New-approval path:** record.id comes from newId(ctx), so it always differs from the existing bid.approvalId. handoffAt is therefore always cleared. This is the approveA → handoffA → evidence edit → approveB case, and the regression test covers it.
- **Dedupe path:** handoffAt is cleared only when prior.id differs from bid.approvalId. A → B → revert to A’s hash selects prior=A while bid.approvalId=B and clears the handoff. Same id retains handoff because the manifest hash is byte-identical.

**Gap:** no test for the dedupe-with-different-id branch. Add approve A, handoff, edit, approve B, revert, approve; assert handoffAt is empty and approvalId equals A.id.

**No new defects introduced.** The guard runs before the approvalId assignment on both paths, so ordering is correct.


## Final-integration disposition

Adopted expectedManifestHash in the strict approve command, recomputed and compared inside the authoritative server transaction; changed company/evidence state returns 409 instead of approving an unseen packet. Same-hash reuse requires the same actor as well as an active TTL. Every packet edit clears current handoff, and selecting any different approval ID clears it too. Added both workspace-edit/new-approval and revert-to-earlier-deduped-approval handoff regressions. deriveStage requires a positive currentApproval check for approved/handoff states. Added parseScaledDecimal with BigInt half-up scaling, 80-character input bound, no negative/exponent, safe integer cap; UI uses this for dollars/quantities/percentages. Regression vectors include 1.005→101 cents, 2.675→268 cents, 0.0005→1 thousandth, and exact MAX_SAFE_INTEGER boundary. Existing domain tests compute actual preview hashes before every approval. API/UI consumers coordinate the new required hash and preserve precise receipt timestamps.

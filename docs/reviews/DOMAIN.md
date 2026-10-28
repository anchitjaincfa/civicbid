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

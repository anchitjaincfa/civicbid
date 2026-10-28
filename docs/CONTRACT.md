# Frozen implementation contract

PLANNING DEBATE ROUND 4 (final required round). You are independent Claude. Rounds1-3 completed genuinely; you accepted broad features and current architecture subject to amendments. We adopt A1 ICS fixed DTSTAMP=source observedAt, deterministic UID, escaping, UTF8 octet folding; A2 UTF16 quote offsets; A3 LF normalization before source hash, lone surrogate reject, no Unicode normalization; A4 hash canonical raw feed record or normalized source text; A5 BigInt and caps. Adopt fixed workspace->bid lock order, approval workspace/bid revisions+manifest hash, last-owner under same lock rechecking actor, scoped snapshot FK, runtime no UPDATE/DELETE/TRUNCATE of audit/snapshots and trigger guards. Owner purge explicitly permitted via role-aware trigger (unconditional trigger would break retention): runtime immutable, migration/maintenance owner can delete under scheduled documented purge, tombstones without content. Aggregate byte-size check rejects combined oversize even when each field within individual cap; rejecting a max-filled document is intentional, UI must show meaningful error. No guarantee every field can simultaneously reach per-field max.

Adopt HTTPS URL validation text-only rendering; fixed Socrata full URLs with order+500 limit, redirect:error/8sec/2MB/content type and server15min cache; explicit cap/coverage. Research verified LA metadata explicitly UTC; preserve parsed deadline as UTC suggestion with deadlineVerified=false until user confirms (do not throw away established timezone information). SF timezone unknown stays unconfirmed. Reject ambiguous/nonexistent user local times using pinned Temporal. API present foreign Origin403, absent allowed bearer clients. Create throttle HMAC IP + global hourly rows no raw IP; expired buckets48h. Approval stays valid after signer key revoke until TTL/data changes (audit identity retained). Synthetic sticky on sample copy, no real approvals. Backup restore optional later if full validation cannot fit; provide JSON data export+one-time key backup now, no false restore UI. CSV neutralization+hash coverage. Vercel Hobby evaluation use only, paid/commercial launch requires suitable plan.

FREEZE IMPLEMENTATION INTERFACES (agents can refine within these names before consumers merge):
shared/model.ts exports TypeScript types and Zod strict schemas for WorkspaceData, Bid, Snapshot, DocumentEvidence, Requirement, Task, Addendum, Estimate, BidCommand, WorkspaceCommand, Role ('owner','editor','reviewer','viewer'). shared/domain.ts exports emptyWorkspace(), exampleWorkspace(), createBid(input,now), proposeRequirements(snapshot), validateCitation(requirement,snapshots), evaluateReadiness(workspace,bid,snapshots,now)->{ready,blockers,warnings}, calculateEstimate(estimate)->{directCents,overheadCents,contingencyCents,totalCostCents,bidCents,profitCents}, deriveStage(bid), matchLead(profile,lead), applyWorkspaceCommand(...), applyBidCommand(...), buildArtifacts(workspace,bid,snapshots)->Array<{path,content,mime}>, canonicalJson(value), digestArtifacts(artifacts)->Promise<{hash,manifest}>. Command ctx authoritative actorId/role/now/workspace; client cannot supply approval/hash fields. applyBidCommand approve needs backend-provided current artifact hash after readiness, roles guard server, no approvals in client patches.

API single /api/index?action=health|sources|create|read|workspace|bid-create|bid|packet|keys|key-create|key-revoke|delete. Authorization: Bearer <workspace-key>. create POST {name,copyExample:false}; returns {workspaceId,key,role,workspace,revision,bids,snapshots}. read GET returns same envelope except key + audit + key metadata owner only. workspace POST {expectedRevision,command} returns authoritative full envelope; bid-create POST {expectedWorkspaceRevision,input} returns envelope with added bid; bid POST {bidId,expectedRevision,command} returns envelope. packet GET ?bidId=..&mode=draft|approved recomputes now and server manifest; approved denied/falls draft with explicit reasons if unready/stale. keys returns labels/roles/ids no hashes/secrets; create key role/label owner-only one-time raw key; revoke owner only cannot last owner or active actor last-owner concurrency. API errors {error,code,field?} proper status 400/401/403/404/409/413/429/503, no secrets. Health only ok/database/runtimeRestricted/extractorConfigured.
API internal DB workspaces, bids, immutable snapshots, append-only audit, capabilities, request_buckets, source_cache, purge_tombstones; all tenant queries repository layer mandatory wsId. Source immutable text absent in bid JSON, sourceSnapshotId references snapshot table. Runtime no DDL/grant and owner injected DSNs removed from Vercel postprovision. Migrations owner secret only GitHub Actions. Text/source cap100k, row400KB, workspace300KB, body1MB, JSON schemas bounded and safe no NaN/infinity. Public sources have zero write access, providers allowlist two IDs.

UI ReactTS/Vite polished navy+warm white+teal contractor desk, desktop sidebar/mobile nav, Today, Discover, Pipeline, BidWorkspace tabs(Source/Requirements/Estimate/Tasks/Package/Outcome), Company+Evidence, InformalLists, Activity, Settings. Session SAMPLE demo fully functional locally in browser memory; explicit cloud creation blank or sticky sample copy; bearer key optional browser storage with explicit save-on-device and remove. Cloud write authoritative server commands CAS no background full overwrite; conflict reload/discard explicit. Download exact server packet in cloud, computed same artifacts demo DRAFT. Include all declared features coherent vertical journey. No binary vault or PDF OCR claims. Manual import structured form+pasted text+.txt; estimate CSV bounds and error diagnostics. Agent proposals deterministic source-cited candidates confirm step. Optional LLM adapter with server-only configured key, bounded source and strict slice validation no tools; unconfigured label no fake AI. Real read-only feed opportunity capture and source directory links.

TEST gates remote only: pinned npm lockfile and actions; typecheck; pure state+arithmetic+time+exports+UTF16 tests; disposable PG integration access/role/CAS/citation/immutability/atomic audit/expiry; browser Chromium desktop+WebKit390px for demo & cloud full workflow with local runner API adapter (same service as Vercel) + axe serious/critical. Live source smoke exact endpoints; actual Vercel health/API lifecycle after green deployment; independent Claude review every implementation stage, repo records review plus dispositions. Source writes GitHub tree/commit APIs, isolated branches 3 parallel agents (domain/types, API/DB/sources, full UI), parent tests/CI/reviews/merges/deploy. No local project writes/checkouts/npm/build. Private repo civicbid.

Please give final verdict and concrete remaining blockers only. Explicitly challenge unsafe simplifications, but distinguish production expansion from necessary working evaluation release. Also evaluate whether receipt tracking after approval/deadline changes needs frozen submission snapshot to preserve past decisions and prevent mutable history. We intend recordReceipt require current reviewed artifact hash + user-reported receipt details before deadline? external submission can be recorded after deadline retrospectively, original receivedAt must <=deadline but user can log later; label unverified user-reported. Store immutable submission event/manifestHash/artifacts even as working bid evolves; no claim external verified. Outcomes allowed after receipt history, no rewriting receipt. Upsert/correct creates additional event superseding with reason; never delete. max900words.

## Adopted final corrections

# Round 4 Verdict: GO for the evaluation release, conditional on five blockers

The architecture and frozen interfaces are sound for a working evaluation release. These are correctly deferred as production expansion: restore UI, external submission verification, PDF/OCR, binary vault, and a paid Vercel plan. Do not add them. Only the items below block the release.

## Blockers

**B1. Artifact determinism versus "packet recomputes now."**
`buildArtifacts` and `digestArtifacts` must be pure functions of (workspace, bid, snapshots). They must contain no `now`, generated-at stamp, random ID, or locale formatting. `now` may only feed `evaluateReadiness`.

- If any timestamp lands in artifact content, the approved hash never matches a later recompute, and every approval looks stale.
- Put `generatedAt` in the response envelope, outside the manifest.
- Add a test that builds twice with different `now` values and gets an identical hash.
- Add a cross-runtime test: the browser demo (WebCrypto) and Node must produce the same `canonicalJson` and hash on a fixture. Keep `shared/` free of Node imports.

**B2. Workspace revision in the approval key causes spurious staleness.**
Binding approval to the workspace revision means unrelated edits revoke every approval in the workspace. Examples: an informal-list entry, a key label, a lead dismissal.

- Staleness should be decided by manifest hash only. The manifest already covers the company/evidence fields the packet uses.
- Record both revisions for audit, but not as validity conditions.
- If the team keeps the revision binding, say in the UI why approval dropped.

**B3. The purge trigger's role check must be escape-proof.**
"Role-aware" fails if the runtime role can `SET ROLE` to owner or inherits it.

- Migration asserts the runtime role is not a member of the owner role (`pg_has_role` false), is NOINHERIT, and has no BYPASSRLS or superuser.
- The trigger checks `session_user`, not `current_user` (SECURITY DEFINER functions change `current_user`).
- Health `runtimeRestricted` must actively probe. Attempt a DELETE on audit inside a rolled-back transaction and expect a privilege error. Static config inspection is not enough.
- The CI integration test needs a tripwire: assert the probe actually executed, so a resolves-nothing check can't pass green.

**B4. Prove at deploy time that the owner DSN is gone.**
"Removed from Vercel postprovision" needs evidence, not intent. The post-deploy smoke should list env var names via the Vercel API (names only) and fail if any owner-capable connection variable exists in Production or Preview.

**B5. The receipt design needs to change as specified (see below).**
As written, "require current reviewed artifact hash" contradicts retrospective logging.

## Receipt tracking: yes, you need a frozen submission record, attached at approval

The intent is right: immutable events, supersede-with-reason, no deletes, user-reported labelling. The mechanics have three defects.

**1. "Current" hash breaks the stated use case.**
A user submits on Monday, an addendum or estimate edit lands Tuesday, and they log the receipt Thursday. The current hash no longer matches what was submitted, so the receipt can't be recorded, or the user re-approves new content they never sent.

Fix: freeze at approval, not at receipt.
- Each approve command writes an immutable `approval_records` row: manifestHash, manifest, artifact bytes, bid revision, snapshot IDs, deadline-in-effect, and actor.
- `recordReceipt` references an `approvalId` from that bid. That approval must have existed at or before the claimed `receivedAt`, and must not be the product of a later approval.
- The record then preserves exactly what was sent no matter how the working bid evolves.

**2. Store frozen artifacts outside the 300KB workspace budget.**
Put them in their own table with a per-bid cap (for example, 10 approvals) and a per-row byte cap. They get the same runtime-immutable trigger as audit/snapshots and are covered by the owner purge with content-free tombstones.

- Dedupe by manifestHash: a re-approve of identical content references the existing row.

**3. `receivedAt ≤ deadline` as a hard reject is an unsafe simplification.**
Late submissions happen. Some agencies accept them, and some deadlines were extended by an addendum the user didn't import. A hard reject pushes users to enter a false time, which corrupts the history you're trying to protect.

- Accept the record and compute flags against both the deadline in the frozen approval and the current deadline: `reportedLate`, `deadlineUnverified` when `deadlineVerified=false`.
- Hard-reject only these:
  - `receivedAt` in the future;
  - `receivedAt` before the referenced approval's creation;
  - ambiguous or nonexistent local times (same pinned-Temporal path as deadlines).
- Store `loggedAt` (server now) separately from `receivedAt` (user-claimed). Display "user-reported, unverified" everywhere, including CSV and ICS exports.

## Supersede chain integrity

- A correction event references `supersedesId` and requires a reason.
- Under the bid lock, the supersedes target must be the current head of the same bid's chain. This rejects forks and two concurrent corrections, with 409 and reload.
- A correction may change `receivedAt`, method, confirmation details, or approvalId. Each change is an explicit field diff in the event.
- Outcomes reference a specific receipt event ID. If that receipt is later superseded, keep the outcome and show "outcome recorded against superseded receipt."
- Outcomes are themselves append-only with supersede.
- `deriveStage` reads chain heads only. Test it with a fixture of approval → edit → re-approval → receipt against the first approval → correction → outcome.

## Non-blocking amendments (fold in, don't re-debate)

- **Vercel IP for the throttle.** Use Vercel's `x-real-ip` / `x-vercel-forwarded-for`, never a client-spoofable first hop of `x-forwarded-for`. Missing IP should map to a single shared bucket, not bypass the throttle.
- **Seam risk across 3 parallel agents.** Failures will be value-level, not type-level: cents versus dollars, UTF-16 offsets computed on CRLF versus LF text, UTC versus local deadline. Budget a parent integration pass that runs the browser E2E against the merged tree before review. Do not rely on per-branch green builds.
- **Freeze the hashing algorithm, not just the interface.** The approval and receipt records must name the canonicalization version and algorithm (`v1`, SHA-256) so a future canonicalJson change doesn't orphan stored hashes.
- **Demo mode** must not expose `recordReceipt` against sample data in a way that resembles a real approval. Keep the existing synthetic sticky watermark on every frozen artifact.

## Final verdict

GO once B1–B5 are in the frozen interfaces:

- add `ApprovalRecord` and `SubmissionEvent` to `shared/model.ts`;
- `recordReceipt` takes `approvalId`;
- define the lateness flags;
- add the determinism tests;
- add the role and DSN probes.

Everything else is either adopted or correctly deferred.

Concrete types will be published by the domain agent in shared/model.ts and docs/MODEL.md before consumers finalize implementations. Those types are authoritative, subject to the invariants above. Tests and reviews must verify actual behavior rather than claim implementation from this plan.

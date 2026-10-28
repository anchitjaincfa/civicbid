# Shared domain model v1

The authoritative types/schemas are in shared/model.ts. These signatures are frozen for parallel consumers.

## API envelope

WorkspaceEnvelope = {workspaceId, role, actorId, workspace:WorkspaceData, revision, bids:Array<{id,revision,data:Bid}>, snapshots, approvalRecords, submissionEvents, outcomeEvents, audit, keys?}. All arrays are scoped to that workspace. Raw key appears only in create/key-create return. Bid.id matches envelope id. Revision is outside Bid.

## Functions

- emptyWorkspace(name='My company'): WorkspaceData
- exampleWorkspace(now?: string): {workspace:WorkspaceData,bids:Bid[],snapshots:Snapshot[]}
- createBid(input:BidInput, now:string, id?:string): Promise<{bid:Bid,snapshot:Snapshot}>. Server forces input.synthetic = workspace.synthetic OR input.synthetic. createBid has sourceText/sourceUrl/sourceKind input; source text normalized LF and SHA256.
- applyWorkspaceCommand(workspace, command:WorkspaceCommand, ctx:CommandContext): WorkspaceData (synchronous).
- applyBidCommand(workspace:WorkspaceData,bid:Bid,snapshots:Snapshot[],command:BidCommand,ctx:CommandContext): Promise<BidMutation>. Supply authoritative role, actorId, now, current revisions and workspace-scoped immutable approvals/submissions/outcomes. Returns updated bid and optional immutable snapshot/approval/submission/outcome to persist atomically. Domain validates citations and roles. Approval computes manifest internally. Server checks CAS, locks workspace then bid, enforces max10 distinct approval hashes, and inserts event record plus bid update plus audit in same transaction. Source command inserts immutable snapshot and invalidates review.
- evaluateReadiness(workspace,bid,snapshots,now): {ready:boolean,blockers:string[],warnings:string[]}. Clock is explicit ISO instant.
- calculateEstimate(estimate): {directCents,overheadCents,contingencyCents,totalCostCents,bidCents,profitCents,lineTotals:number[]}. All input/output amounts cents, qty thousandths, rates integer basis points. BigInt intermediates, per-line half-up; burden only labor; overhead+contingency calculated on direct; bid price ceil(cost/(1-margin)); 1e12-cent output cap.
- resolveDeadline(local:string, zone='America/Los_Angeles'): string UTC ISO; empty => ''. Reject DST ambiguity/nonexistent. DeadlineVerified separate human attestation.
- proposeRequirements(snapshot): Requirement[]; exact source sentences/line quotes, applicability unknown, confirmed false.
- validateCitation(requirement,snapshots,bidId?): boolean; UTF16 offsets, exact slice, same bid when supplied.
- deriveStage(bid): 'saved'|'preparing'|'approved'|'handed_off'|'submitted'|'won'|'lost'|'no_bid'. Working approval may be stale: additionally evaluateReadiness and approval manifest on export.
- matchLead(profile,lead): {score:number,reasons:string[],warnings:string[]}; score is discovery fit only.
- buildArtifacts(workspace,bid,snapshots): Artifact[] {path,content,mime}; excludes approvals/events/updatedAt, unrelated lists/settings and dynamic clocks. Sample artifacts are explicitly SAMPLE/DRAFT. Non-sample bytes say INTERNAL PREPARATION PACKET; approval state belongs to the external review manifest, so approving never changes artifact bytes or invalidates its own hash.
- digestArtifacts(artifacts): Promise<{hash,manifest:ManifestEntry[]}>; version v1, SHA256, path-sorted manifest encoded using canonicalJson. WebCrypto (global crypto) supported in browser and Node24. Shared modules use no Node imports.
- canonicalJson(value): string; sorted object keys, no Unicode normalization, finite safe integers only; project format, not RFC8785.
- normalizeSource(text), sha256(text): source helper functions.

## Commands

Discriminant **type**. Workspace: profile {profile}; document {document}; deleteDocument {id}; bidderList {list}; deleteBidderList {id}; settings {settings}; rename {name}. Owner/editor/reviewer can edit; viewer cannot.

Bid: details {details} (complete BidDetails object); source {text,url,kind}; requirement {requirement}; deleteRequirement {id}; reviewRequirements; reviewItems {reviewed}; estimate {estimate}; narrative {text}; task {task}; deleteTask {id}; addendum {addendum excluding acknowledgedAt}; ackAddendum {id}; checkSource; decision {decision,reason}; approve (owner/reviewer only); handoff; recordReceipt {approvalId,receivedAt,method,confirmation,receiptUrl,notes,supersedesId?,correctionReason?}; recordOutcome {submissionEventId,status,awardCents,tabulation,notes,supersedesId?,correctionReason?}.

Profiles, documents, task, addendum, estimate and all other object fields are required per schema. Use empty string for absent text/date/reference. All URLs HTTPS or blank. Instants must include timezone, date-only YYYY-MM-DD or blank. Read source model rather than inventing field names. Requirement documentId maps evidence; applicability unknown/required/not_applicable, non-applicable needs reason. requirement fields {snapshotId,start,end,quote}, no auto confirmation.

## Immutable history

ApprovalRecord contains frozen artifact bytes, SHA256 manifest and historical deadline. It is deduped by manifestHash. Receipt references past approval; a late receipt is accepted and flagged; future time or receivedAt before approval rejected. Corrections must supersede current head with reason; outcomes similarly append. Domain returns new event; server makes tables immutable and scoped. No history supplied by client patches. Revoked approver key does not retroactively erase approval.


## Implementation review amendments

Instants canonicalize through Temporal; instantMs() is the shared numeric comparison helper. currentApproval(workspace,bid,snapshots,approvals,now) returns an active matching approval or null after current readiness, hash and TTL checks. Tracked package handoff requires this check; the ordinary official-portal link is independent. Settings owner-only. Optional independent review requires ctx.editorIdsSinceApproval from authoritative server audit, in addition to last editor guards. createBid signature is unchanged; server must set the initial lastEditorId to its authenticated actor. SubmissionEvent.approvalExpiredAtReceipt flags retrospective use after approval TTL without suppressing the historical report. New outcomes must reference current receipt head; existing outcomes remain preserved if that receipt is later corrected, and UI must flag the superseded reference. Changed deadlines reset deadlineVerified and require a second explicit confirmation. Source/addendum or estimate-item changes reset item attestation.


Final helpers: resolveReportedTime(local,zone) accepts seconds/fractions for receipt timestamps, instantToLocalPrecise(instant,zone) supplies datetime-local millisecond precision. `deriveStage(bid,approvalCurrent=false)` requires an explicit true from currentApproval for approved status, so a bare persisted approvalId cannot label stale content as approved. Approve requires ctx.approvals explicitly, plus authoritative revisions. Shared text rejects NUL as unsupported PostgreSQL text. Instants canonicalize before persistence. The optional independent-review actor set includes the creator/importer and relevant workspace/bid content edits since last approval; API derives it from authoritative audit, never clients.


## Final integration review contract

approve is now **{type:'approve', expectedManifestHash:string}**, a strict 64-character lowercase hex SHA-256 hash. Clients preview buildArtifacts→digestArtifacts and submit that exact preview hash. The server recomputes it under authoritative workspace→bid locks, rejects a mismatch with 409, and only then records/reuses approval. Active identical approvals dedupe only for the same actor. Choosing a different approval ID always clears current handoff status; historic audit remains intact. deriveStage only reports approved/handed_off when approvalCurrent=true.

parseScaledDecimal(value:string,scaleDigits:number):number is the exact human input parser for money (scale2), quantity (scale3), and percentage-to-basis-points (scale2). It trims surrounding spaces, permits a leading plus and decimal forms .5/1., rounds half-up using BigInt, rejects negative/exponent/empty/malformed/over80-character input and unsafe results. scaleDigits must be an integer0..9. Downstream schemas still apply business limits; no parseFloat or binary floating multiplication is needed in money forms.

# Claude UI implementation review

Actual tool-disabled Claude Code invocation, no session persistence, session adda00c4-0896-450f-beed-f2c69997a0c4. Reviewer model claude-opus-5-5. Code supplied through stdin; no local app files, dependencies or builds. Initial reviewed source commit eeb4057f167e4932deca381e768e3783d38ba4b4.

## Actual response

# CivicBid UI review: implementation stage

## Release blockers

**1. The Google Fonts import breaks the CSP.** `style.css` line 1 is `@import url('https://fonts.googleapis.com/…')`.
- The CSP is same-origin, so this request is blocked. That causes console violations and a render-blocking request attempt.
- It also contradicts the "all fonts system" decision.
- Fix: delete the line. Nothing references DM Sans or Manrope anyway.

**2. Historical approval download is metadata, not the packet (known).**
- The "Download frozen approval" button serializes the `ApprovalRecord`.
- Fix: call `api<Packet>('packet', undefined, accessKey, {bidId: bid.id, approvalId: a.id})` and download the returned packet with its manifest and artifacts. Disable it when `!cloud`.
- `downloadPacket` has a related gap. It requests `mode=approved` whenever `bid.approvalId` exists. If that approval has expired or been invalidated, the server will error or downgrade it. Show the `requestedMode` and `mode` mismatch and its `reasons` explicitly, rather than only a toast on failure.

**3. Opening another workspace from Settings leaves stale settings that can overwrite the new workspace.**
- The "Review preferences" form uses uncontrolled `defaultValue` with no `key`.
- "Open with access key" and "Create cloud workspace" keep you on Settings. The form therefore still shows the previous workspace's `sourceFreshHours`, TTL and separation values. Clicking Save writes them into the new workspace.
- The same staleness affects the "Remember access key" `defaultChecked`. It also affects the Source-tab decision form after a conflict reload.
- Fix: `key={env.workspaceId+'-'+env.revision}` on the settings form and the remember checkbox. Use `key={bid.id+'-'+bidRecord.revision}` on the decision form.

**4. Unsaved estimate drafts are wiped by any other bid mutation.**
- The `EstimateEditor` key is `bid.id+'-'+bidRecord.revision`.
- The "I checked item numbers…" checkbox sits directly below the editor and bumps the revision. So do toggling a task or acknowledging an addendum. Each of these silently discards the unsaved draft.
- Fix:
  - Key on `bid.id` plus a hash of `bid.estimate` (for example `canonicalJson(bid.estimate)`).
  - Or keep the draft and show a "saved version changed" notice.
  - Add a dirty indicator, and warn on tab or bid switch when the draft differs from `bid.estimate`.

**5. Tasks without a due date probably can't be saved.**
- `TaskForm` calls `resolveDeadline(val(d,'dueLocal'))` unconditionally. Meanwhile, post-award tasks are created with `dueAt:''`.
- If `resolveDeadline('')` throws, as it should for a strict resolver, users cannot save or edit undated tasks, including those post-award tasks.
- Fix: `dueAt: v ? resolveDeadline(v) : ''`.

**6. Superseded requirements can't be re-cited.**
- When editing a requirement from an older snapshot, `RequirementForm` receives the *old* snapshot and saves `snapshotId: snapshot.id`, which is the old one.
- After "Replace source text", users therefore cannot move a requirement onto the current snapshot. The "Superseded source" state is permanent unless they delete and re-add it.
- Fix: always pass the current `snapshot` for saving. Optionally show the old quote as reference.

**7. File imports are keyboard-inaccessible.**
- Both "Import .txt" and "Import estimate CSV" put the `<input type=file>` inside a `<label>` with `.hidden{display:none}`. `display:none` removes the input from the tab order and the accessibility tree. The `<label>` itself isn't focusable.
- The same class is used for the "Remove" and "Open" column headers, so screen readers get empty headers.
- Fix: add a `.sr-only` class (clip pattern) and use it for these inputs and labels.
- Also reset `e.target.value=''` after import, so re-selecting the same file fires `onChange`.

**8. Stale packet display.**
- `ws()` mutations (profile, documents, settings) don't call `setPacket(null)`, even though the artifacts include profile and evidence data. The UI keeps showing an outdated hash and artifact bytes.
- `getPacket` also has no bid guard. If the user navigates while it's loading, bid A's packet renders on bid B.
- Fix: clear the packet in `ws`. In `getPacket`, capture `const id=bid.id` and only call `setPacket` if `id` is still the active bid. Also, the packet request should not go through `perform`, so a 409 there won't set `conflict`; that is acceptable, but be deliberate about it.

## Likely TypeScript errors

- **`App.tsx` Estimate tab:** `bidRecord.revision` fails under `strict` with "'bidRecord' is possibly 'undefined'". `bid` is narrowed but `bidRecord` is not. Use `bidRecord!.revision`, or narrow on `bidRecord` instead of `bid`.
- **Unused imports under `noUnusedLocals`:**
  - `App.tsx`: `useEffect`'s neighbours are fine, but `Lead`, `Snapshot`, `Artifact`, `ApprovalRecord`, `ExternalLink`, `MapPin`, `safeUrl` and `ErrorText` are unused.
  - `forms.tsx`: `BidDetails`, `WorkspaceData` and `Snapshot` (type-only) are unused.
- **BigInt contract:** the domain uses BigInt internally. If `calculateEstimate` returns `bigint` (or strings) for `lineTotals` or `*Cents`, then `money(n:number)`, the `||0` fallbacks and `pipelineValue`'s `a+…` will fail type-checking and throw `TypeError: Cannot mix BigInt` at runtime. Confirm the return type is `number`, or convert with `Number()` at the boundary.
- **`replaceAll`:** requires `lib: ES2021+`.

## Correctness / stale state

- **Saved-key auto-open race:** the startup `read` can resolve after the user has started editing the sample, silently replacing it.
  - Show a loading state, or skip `setEnv` if the sample's revision has advanced.
  - On a 401, offer to clear the stored key.
- **Revoking your own key:** the UI stays in "cloud" mode, and every later call fails with 401. On 401 or 403 from any `api` call, the UI should drop to a "key no longer valid" state.
- **Reused state for revoke:** `revoke` reuses `issuedLabel` to hold the key id. This works, but it's fragile. Use a dedicated `revokeId` state.
- **Conflict flag:** it isn't reset when opening or creating a workspace or forgetting the key, so the banner can persist against a different workspace.
- **Number inputs produce `NaN`:** the controlled inputs in `EstimateEditor` use `value={x/100}` with `Math.round(Number(v)*100)`.
  - An empty or partial entry becomes `0` and fights the user while typing.
  - Invalid entries store `NaN`. `totals` then becomes `null`, and every total silently shows **$0.00**.
  - Fix: show an inline "Estimate invalid" notice when `totals===null`, rather than zeros.
- **Unbounded tabulation amounts:** negative and non-finite tabulation amounts pass client parsing, because `Number.isFinite` accepts negatives. Validate `>=0`.
- **Outcome receipt select:** it lists superseded receipts, and its default is `receipts.at(-1)` rather than `bid.receiptHeadId`. Default to the head receipt and label superseded options.
- **Requirement start position:** the auto-derived start uses `indexOf`, so a duplicate quote always resolves to the first occurrence. That's acceptable, but say so in the hint ("first match; adjust start if needed").
- **Expired-evidence check:** `'T23:59:59-08:00'` ignores PDT. Use the same Pacific resolver as elsewhere.
- **Viewer gating is inconsistent:** the server rejects these actions, but the UI should disable them.
  - Not gated by `writable`: "Save company profile", "Save estimate", "Approve" (check `canApprove`), and the addendum "Save" button.
  - Not gated by `busy`: the Requirements, Tasks and Lists buttons.
- **Misleading empty state:** the Pipeline list shows "Your bid desk is ready" for a search with no matches. Use a "no matches" message instead.

## Accessibility

- **Mobile sidebar focus:** when closed, the sidebar is only `translateX(-100%)`, so its buttons stay tabbable off-screen. Add `inert` or `visibility:hidden` when closed on mobile. Close it on Escape.
- **Tabs:** they need `aria-controls` and a matching `role="tabpanel"`, plus arrow-key roving tabindex. Otherwise, drop the ARIA tab roles and use plain buttons with `aria-current`.
- **View toggle:** the List/Board buttons need `aria-pressed`. `aria-label` on a plain `<div>` isn't announced. Use `role="group"`.
- **Toast:** it re-announces on each text change, which is fine. However, a 6.5s timeout can be too short for long error messages. Don't auto-dismiss errors.
- **Readiness icons:** add `aria-hidden` to icons whose color conveys state (blocker vs warning), and prefix with text such as "Blocker:" or "Warning:".
- **Requirements review:** the checkbox and the "Confirm requirements reviewed" button both fire the same command. Keep one control to avoid a duplicate announced action.

## Security

- **What's sound:**
  - URL handling is https-only via `safeUrl`, with `noopener`.
  - The bearer key goes in a header, never the URL.
  - Storing the key in localStorage is opt-in.
  - The export strips `key`.
- **Export review:** `env.keys` (metadata) is still exported. Confirm it contains no hashes you'd rather not distribute.
- **Raw owner key in memory:** after creation, `next.key` stays in `env` for the whole session. Strip it before `setEnv`, because it's already held in `issuedKey` and `accessKey`.

## Core journeys present

The following journeys are all present and coherent within the declared limits, pending fixes #2–#6:

- discover
- save
- cite
- evidence
- estimate
- tasks
- package preview
- approve
- handoff
- receipt (with correction)
- outcome (with correction)

## Disposition

1. Removed the entire Google Fonts import line; earlier removal regex failed on semicolons inside the URL. All font stacks now system/local fallbacks, same-origin CSP preserved.
2. Historical approval downloads now request server packet with approvalId and exact frozen bytes; current packet displays explicit requested/exported mode mismatch and reasons. Draft downloads carry real computed manifest and canonicalization version.
3. Review preference form keys include workspace ID/revision; remembered key is controlled state; decision form resets after authoritative revision reload. Opening/creating/forgetting a workspace clears conflict state and strips raw key from the envelope.
4. Estimate editor is keyed on exact stored estimate content, not the whole bid revision. Independent item-review or task changes do not erase drafts. Unsaved state is visible; tab/bid/page switch prompts to discard or keep editing; beforeunload protects refresh. Invalid totals show an error and em dashes instead of false zeroes.
5. Conditional undated-task concern was not a bug: shared resolveDeadline('') intentionally returns ''. UI now explicitly guards empty task dates anyway.
6. Superseded requirements offer Re-cite current source, preserving old quote for user review while attaching new citation to the current snapshot.
7. File inputs and table labels use a clipped sr-only class rather than display:none. File input values reset after selection so re-importing the same file works. Focus-within exposes keyboard focus.
8. Workspace changes clear current packet preview; async packet results are attached only to the captured active bid. Historical download is separate from current preview.
9. Saved-key startup blocks editing until the first read resolves. Unauthorized responses disable cloud edits and offer valid-key reopening without replacing visible user data. Current key cannot be revoked through this UI; another owner key can be used to revoke it.
10. Source URL rendering remains HTTPS-only and text-only. Role metadata export contains no hashes or raw keys; access backup is a separate explicit sensitive download.
11. Mobile sidebar is visibility:hidden when closed, supports Escape and an accessible close button; nav buttons use plain aria-current (no incomplete ARIA tabs). View toggle uses aria-pressed and group semantics. Errors do not auto-dismiss. Removed duplicate requirement coverage control.
12. Profile/estimate forms disable for viewer; settings save owner-only. Handoff checks shared currentApproval and owner/reviewer role. Expiry uses Pacific date, not fixed PST offset. Tabulation negatives and out-of-range amounts rejected client-side.
13. Cross-agent integration correction: receipt inputs preserve seconds/milliseconds with instantToLocalPrecise/resolveReportedTime; this prevents an immediate post-approval receipt default from rounding before its referenced approval. DST gaps/ambiguities still reject. Expired-at-receipt flag is displayed.
14. BigInt return concern was verified against actual domain code: all public estimate outputs are bounded numbers. TS ES2023 libs support replaceAll. noUnusedLocals is not enabled; imports may be retained without errors. Any actual strict type/build errors are gated by remote integration CI.

## Verification boundary

No local build or test was run. Parent owns merged-tree cloud TypeScript/build, browser desktop/mobile and production verification. This review is evidence of review and fixes, not a claim those checks passed.

Additional accessibility/integration refinements: text contrast on white and muted panels raised; mobile navigation has hidden/offscreen semantics, Escape/close controls; current approval is recomputed for each bid using the shared validator every 30 seconds and after envelope changes, so stage labels do not trust stale approval IDs. New precision helpers and historic packet endpoint match final domain/API contracts.

## Final integration review

Actual tool-disabled Claude Code session d2baa83a-a92a-4782-a446-be183e4ba1f8.

# CivicBid UI integration review: final fixes

## Verdict: no confirmed release blockers in the code shown

I found nothing in this code that breaks correctness or precision. Two items are blockers only if the code you didn't include behaves badly. Verify both before release.

### Conditional blockers (verify outside this excerpt)

1. **A: the auto-load trigger isn't in this excerpt.** The approve modal renders whatever is in `packet` state. Nothing shown calls `getPacket('draft')` when `modal==='approve'` opens, or clears `packet` first. If the opener sets the modal before calling `getPacket`, the first render can show a stale packet with an enabled approve button. That packet could be from another bid, or an earlier `'approved'`-mode fetch from `downloadPacket` or post-approve. The server's hash comparison under lock will reject it, so this can't corrupt data. It does break the requirement that the user "submits the exact displayed hash" of the current preview. The opener should do `setPacket(null); setPacketLoading(true)` synchronously, then call `getPacket('draft')`.
   - Also note that `packetLoading` is a single boolean. With overlapping `getPacket` calls (auto-load plus Refresh), the first call's `finally` re-enables the button while the second call is still in flight. The server still protects against a wrong hash.

2. **C: empty receipt time.** Neither `receivedLocal` nor `receivedIso` is `required`. If both are blank, the code calls `resolveReportedTime('')`. That must throw. If it falls back to `now()` or returns `''` and the server defaults the time, you've fabricated a timestamp. Confirm it throws, or add a client check such as "Enter local time or an ISO instant." Also confirm that `resolveReportedTime` accepts all three `datetime-local` formats browsers emit with `step="0.001"`: `HH:mm`, `HH:mm:ss`, and `HH:mm:ss.SSS`.

### Verified correct

- **C:** New receipts default to a blank local time. The ISO label matches exactly and takes precedence. The caption makes no tolerance claim.
- **D:** Money, bps, and quantity values all go through `parseScaledDecimal`, including CSV rows and outcome tabulation. Switching category zeroes burden for non-labor lines, and the burden input is disabled for them. The CSV import validates every row before replacing the draft. Display uses `cents/100`, which is exact for safe-range integers.
- **E:** When editing, `sourceUrl` comes from `initial`, the input is hidden, and the caption points to Replace source text. `sourceText` is preserved.
- **F:** Activity order is correct for both cloud and sample data. The outcome default is `initial?.submissionEventId || headId`, so corrections keep the historical reference.
- **Suggestions:** The UI shows the mode and the server's warning, and nothing is auto-confirmed in the code shown.

### Non-blocking issues (fix later if convenient)

- **Correcting a receipt in the repeated DST hour.** The local field is prefilled from `instantToLocalPrecise(initial.receivedAt)`. If the original instant falls in the repeated 01:xx hour on 2026-11-01, `resolveReportedTime` rejects the prefill. Any correction, even a notes-only one, then fails until the user types the ISO instant. One fix is to prefill `receivedIso` instead of local time when the instant is ambiguous.
- **Controlled number inputs snap to 0 when cleared.** Clearing a cost or quantity field gives `''`, then `'0'`, then the field shows `0`. Some browsers also report `''` for a partial entry like `1.`, so the same snap happens mid-typing. This is annoying to use but loses no precision.
- **Generic CSV errors.** `parseScaledDecimal` throws while the candidate row is built, before the per-row `try`. A bad number shows the generic domain error, not "CSV row N". Category and burden cells aren't trimmed, though headers are.
- **"Superseded" mislabel.** If `headId` is undefined, every receipt option is labeled "superseded".
- **Stale suggestions after a snapshot change.** A suggestion response for an old snapshot can land after the snapshot changes. The quote/position check in `RequirementForm` catches it, so nothing wrong is saved.
- **Raw validation errors.** A `ZodError` from `InstantSchema.parse` shows its raw JSON message in the error banner.

### Final integration disposition

Both conditional blockers are addressed: approval opener clears packet and synchronously starts a fresh current preview before any confirm can enable; request sequence IDs prevent overlapping preview completions from re-enabling stale state. The exact displayed hash is sent as expectedManifestHash and the domain compares it under the server lock. Receipt fields explicitly reject a missing timestamp; no current-time default or server tolerance is fabricated. New local input is blank; ISO-with-offset is an alternative with exact accessible label. Corrections in an ambiguous DST hour prefill the original explicit instant rather than an unresolvable local hour. All numeric string inputs and CSV values use the domain BigInt decimal parser; nonlabor burden is disabled and zeroed when changing category. Edit-details no longer offers a dropped source URL field. Cloud activity preserves server newest-first order; sample append order reverses. CSV validation catches numeric errors with row context and trims import cells. Stale suggestion responses are scoped to the requested active bid and snapshot. The optional configured extractor is reachable in cloud mode and displays actual deterministic/model mode plus warnings; no item is auto-confirmed.

Observed parent browser integration verified sample workflow and discovery fixtures on desktop Chromium/mobile WebKit. Parent found a Today muted-text contrast of 4.41; --muted was darkened to #5f6c6b. Cloud retention copy now states 90 days without a saved change, matching write-based expiry. Parent owns final reruns; this record does not claim those reruns passed.

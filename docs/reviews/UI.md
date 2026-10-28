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

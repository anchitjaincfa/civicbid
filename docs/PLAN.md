# CivicBid delivery plan

CivicBid — detailed delivery plan, inspired by IdeaBrowser October 27, 2026.

Objective: make municipal contracting manageable for a small California plumbing business: discover appropriate leads, understand requirements, prepare a reviewed bid package, hand off to the official portal, retain a user-reported receipt, learn from outcomes. Build real usable workflow; never promise contract wins, exhaustive source coverage, inferred legal compliance, or unimplemented portal submission.



Product surfaces: 1 Today dashboard with derived pipeline totals, imminent tasks/deadlines, expiring records, exact next action. 2 Discover live LA/SF public feeds; keyword/agency/city/category/status filters, conservative fit explanations, source/fetch timestamps and coverage caps; save idempotently into isolated workspace. 3 Bid board and list; bid/no-bid with reason and estimates, individual readiness. 4 Bid workspace with source snapshots and original-text citation highlights, requirement proposals/manual editing, applicability reasons, mapped evidence and completeness attestation. 5 Estimator with itemized labor/material/equipment/subcontract, user-entered wage determination, burden/overhead/contingency and true margin; safe arithmetic, editable unit schedule, IFB internal worksheet labels. 6 Proposal workspace for RFP narrative and agency-form transfer checklist for IFB; source version and missing facts explicit. 7 Known-addenda ledger + check time + acknowledgment; edit invalidates approval. 8 Tasks/site visits/questions/bonds/insurance waits; calendar download, mandatory checks. 9 Exact package internal approval, draft/approved exports, immutable hash/manifest and reasons for invalidation. 10 Official portal handoff distinct from user-reported submission; receipt number/link/time, outcome/bid tabulation and post-award checklist. 11 Company/evidence register, document text/metadata and expiration tracking. 12 Informal bidder lists and renewal dates. 13 Access keys roles/revocation/backups/recovery explanation, audit log, explicit cloud status and conflicts. 14 Analytics based on actual saved records; no fabricated success rates.



Planning debates: four genuine independent Claude rounds. Preserve reviewer arguments, our rebuttals, decisions, and unresolved limits. Round 1 exposed missing procurement journeys; round 2 accepted broad scope and specified immutable citations, clocks, aggregate concurrency, CSV protection, deterministic exports; round 3 freezes security/state contracts; round 4 challenges final acceptance conditions. Independent official-source research corrects reviewer overgeneralizations.



Architecture: private repository anchitjaincfa/civicbid; React/TypeScript/Vite; a single Vercel Node handler with strict action schemas; pooled PostgreSQL on a dedicated free Neon database; workspace and per-bid CAS revisions; immutable source snapshots; append-only audit in same write transaction; hashed 256-bit role capabilities, header-only. No email-based identity or signature claims. Separate migration owner and DML runtime credentials. All source writes through GitHub APIs, all package installation/lockfile/test/build/browser artifacts in GitHub Actions; Vercel builds exact green commit. No local checkout or app dependencies.



State integrity: unknown requirements stay unresolved. Discovery score not eligibility. Source citations point to immutable text snapshots and verify exact offsets/quote. Manual applicability overrides require reasons. New source or known addendum invalidates prior approval and coverage attestation. Readiness evaluates injected time, verified deadline, source freshness, evidence validity, mandatory tasks, decision, estimates/wage evidence, completeness and known addenda. Synthetic records cannot receive real approval. Approved exports must match exact artifact manifest and pass current readiness. Authority is internal reviewer capability; user must establish business signing authority separately. No downloaded packet counts as submitted.



Input and output: accept bounded plain text, structured opportunity form and CSV estimates; propose requirements without auto-confirmation. Optional LLM behind a secret, schema-checked cited candidates only, no external tools; explicit unavailable state without key. Build native JSON, markdown, CSV and ICS exports with correct escaping and stable byte generation; PDF/binary/OCR and agency PDF autofill are separate backlog unless verified implementation completes. Avoid pretending a text evidence register is a binary document vault.



Data sourcing: LA RAMP official Socrata resource hf3r-utnq + metadata (UTC documented); SF official eshn-8t3a + metadata (timezone uncertain). Fixed upstream requests, bounded bytes/time, schema validation, status checks, duplicate IDs, no arbitrary URL fetch. Source freshness separate from fetchedAt; truncated/failed/empty datasets explicit. No feed claims attachments/addenda/requirements coverage. Allow manual official-source checks. Directory provides verified portal links for additional cities.



Validation gates: schema/type safety; pure domain cases including thresholds unknown vs exempt, time/DST ambiguity, quote mismatch, expired evidence, missed mandatory visits, changed sources/addenda, unsafe margin/numeric overflow, formula injection and stable package hashes. Real PostgreSQL auth, role, cross-tenant, CAS, append-only audit, transactions, owner/runtime separation; remote desktop/mobile workflow and accessibility checks; live source smoke; production API create/edit/approve/export/receipt/key lifecycle with cleanup. Tests must collect nonzero cases. Claude reviews each implementation increment; fix blockers, retest only affected gates then full release checks.



Delivery increments: A contracts/foundation and remote CI; B domain/estimation/snapshot/readiness/export tests; C database/API/access controls/ingestion tests; D full responsive UI and browser journey; E integrate and resolve Claude findings; F exact-green-commit Vercel deployment, actual live smoke, documented release and limits. Domain, API and UI agents work in parallel on isolated remote branches under frozen interfaces; only reviewed commits integrated, parent owns merges/deployment. No local builds even for QA.



Operations: health checks expose booleans only; request IDs and redacted errors; locked dependency versions; migrations advisory lock and numbered forward-only changes; invalid key no existence disclosure; role rotation/revocation; age-limited data and cleanup; browser key backups required, no unsupported lost-key recovery. No analytics trackers or unsolicited outbound email. Notification feature is task/in-app/calendar until delivery provider exists.



Future expansion backlog: additional trades/states and configurable rule snapshots; verified portal APIs and automated submission only after authorized accounts, supported integration and reconciled receipts; direct binary uploads with scanning and OCR; grounded LLM extraction evaluations; agency PDF form mappings; account identity/SSO/MFA; durable job queue/email/SMS; surety/insurance broker workflows; e-signature provider; payments/subscriptions; live wage-data connector and formal legal review; bid-tab public-data ingestion and post-award certified-payroll/accounting integrations. These are distinguished from delivered features.



Success: user can try deployed UI, discover real municipal leads, save an isolated cloud workspace, build and review a packet with evidence and exact costs, see blockers rather than false readiness, download a package, record an external receipt/outcome, recover with retained key. Repo remains private and source/tests/builds remain remote.

## Acceptance and implementation traceability

Each feature ships through a schema/domain contract, server authorization and persistence where applicable, an accessible UI path, appropriate tests, and a genuine Claude review. A dashboard count is derived from records rather than seeded marketing claims. A feed capture retains source identity and status without inferring scope or eligibility. A packet export is distinct from submission. A receipt is user-reported until a future verified portal connector exists.

### Final planning amendments

Frozen approvals store exact artifact bytes, versioned canonicalization/SHA-256 manifest, historical deadline and authoritative actor in immutable rows. Receipts reference these historic approvals, accept retrospective logging and late submissions with flags, and support append-only corrections under a bid lock. Outcomes reference a specific receipt. Working edits cannot rewrite prior submissions. Runtime probes actively attempt forbidden operations in rolled-back transactions. Deployment checks inspect Vercel environment names and refuse owner-capable database variables.

### Remote work ownership

Domain agent owns shared models, deterministic rules, schemas, packet generation and tests. API agent owns migrations, transactions, role capabilities, official sources and integration tests. UI agent owns the responsive React app, accessible interaction design, cloud client and all product journeys. Parent owns cloud CI, browser integration, review integration, credentials, deployment, release evidence and documentation. Agent branches are isolated; no local files are used.

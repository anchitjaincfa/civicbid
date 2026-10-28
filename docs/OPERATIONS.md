# Operations

## Cloud-only development

Canonical source is private anchitjaincfa/civicbid. Source changes use GitHub tree/commit APIs; agents work on isolated remote branches, then a merged integration branch is tested. No checkout, package installation, browser installation or build runs on the Mac. Node24, PostgreSQL and Chromium/WebKit are provisioned only on GitHub runners; Vercel builds production from the exact checked commit.

## Runtime and authority

Vercel project: prj_ot4e02wSIJXy6Z5tRZS5syBMX2V8. Dedicated Neon free resource: store_CCRLQdoOt2sVDOq5. Runtime reads APP_DATABASE_URL only; there is no owner-DSN fallback. Vercel has only the restricted runtime connection and IP_HASH_SALT, scoped to production. The marketplace integration was disconnected after provisioning to avoid reinjecting owner connection variables. Audit env **names only** before every deployment; fail if DATABASE_URL, POSTGRES_URL, PGPASSWORD or other injected owner variables reappear.

civicbid_app is NOINHERIT, lacks superuser/BYPASSRLS/CREATEROLE/CREATEDB/schema CREATE and owner membership. It cannot UPDATE/DELETE/TRUNCATE source snapshots, audit, frozen approvals, submission events or outcome events. Active health probes attempt forbidden operations in rolled-back transactions; static role names alone do not prove restriction. API queries scope every tenant aggregate and enforce expected revisions. Workspace then bid lock order serializes cross-aggregate review safely. Read envelopes omit frozen artifact bytes; exact historical packet downloads retrieve them by approval ID.

The sole owner-backed runtime exception is public.purge_expired_workspaces(): a no-argument SECURITY DEFINER with fixed schema-qualified SQL and fixed search_path. PUBLIC execution is revoked. It deletes only expired workspaces and expired request buckets and records content-free tombstones. Direct runtime mutation remains denied, and runtime cannot SET ROLE owner. This exception is tested with active and expired workspaces.

## Owner migrations and private GitHub plan limitation

GitHub rejected private branch protection with403/upgrade-required. No branch-protection claim is made. Environment production GET and main-only deployment branch policy are present and verified. CI and explicit root review govern release, rather than unavailable branch protection.

No owner credential remains in scheduled jobs. Before a production migration: freeze agent/branch writes, select an exact reviewed green main SHA, reacquire/reset the dedicated Neon owner credential, inject it transiently into the production environment secret, and dispatch Production migration with that SHA. The workflow verifies the exact SHA and a successful verify check. On success, migrate rotates the owner password to a discarded random value using the provider-supported provisioning method; then delete MIGRATION_DATABASE_URL from GitHub. A subsequent owner migration requires a password reset through the dedicated Neon dashboard. Never reset another project’s owner. Never print a DSN or password. If migration fails before rotation, remove the temporary secret and explicitly rotate/reset the dedicated owner before resuming development. Production evidence records the actual result.

## Workflows

Cloud verification: full-history pinned Gitleaks → npm ci → full/shared typecheck → non-super CREATEROLE owner setup → migration twice → domain/real-PG/source tests → runtime dependency audit → Vite build → desktop Chromium and390px mobile WebKit journeys with accessibility and independent exported-hash verification. Browser evidence stays in private Actions artifacts for7days and uses disposable CI-only keys, never production credentials.

Production migration: manual, main-only environment, exact reviewed green SHA, transient owner secret and password rotation. Scheduled cleanup: restricted runtime connection only, narrow expiry function. Production API smoke: exact HTTPS Vercel URL, public health+CSP+real official sources, disposable isolated workspaces, tenant/role checks, approval/hash/history/receipt/outcome lifecycle, then workspace expiry. It has no production access-key secret or browser trace.

## Access and recovery

Keys contain256 random bits. Only hashes are stored server-side. Send keys in Authorization headers, never URLs. Owners issue/revoke roles; the server prevents deleting the last owner. Revoking an approver key prevents future use and does not erase the historical approval. Browser persistence is opt-in; Forget key removes saved access from that device. Keep an offline access-key backup. Losing every owner key has no email recovery. Workspace data exports are archives; no restore UI is implemented.

Workspaces expire90days after the last cloud write; logical access expires before owner-scoped cleanup removes content. Working data/source history is bounded to2.7MB; up to50 bids and20 source snapshots per bid. Immutable approvals are bounded to10 per bid and1MB each; read envelopes omit bytes. Quota errors reject a write atomically. Export important records before long inactivity. Stale CAS writes409; reload cloud or preserve local text before retrying, never silently overwrite.

## Sources and accuracy

LA official dataset hf3r-utnq and SF eshn-8t3a; metadata checked alongside records. LA source UTC is used only when metadata still establishes it. SF floating deadlines stay unverified. All captured deadlines need human confirmation. Fixed upstream URLs, content-type/byte/time/redirect bounds and15minute caching limit ingestion. Feed data does not include a complete solicitation or guarantee every addendum. Check the official agency portal before approval. External failures are shown explicitly, with source timestamp separate from fetch time.

No global DIR/prevailing-wage/insurance rule is inferred from work type. Review cited solicitation requirements and applicable official rules. Determination and evidence entries are user supplied. All external receipt/outcome information is user-reported and unverified. Internal approval is not a legal signature.

## Deploy and rollback

Disable automatic Git deployment. Deploy only the exact green source SHA through the authenticated Vercel deployment API, then wait for READY and run actual production API smoke. Record literal returned deployment URLs, never invent them. Roll back by promoting a prior READY deployment; use forward corrective migrations rather than dropping data. Inspect returned deployment state and actual HTTP/API behavior. A successful build alone does not prove live database access or visuals.

## Evaluation resource bounds

The deployment has a20-workspace global cap,300writes/hour/workspace,10extraction requests/hour/workspace (including deterministic cloud suggestions),30active/200total keys,10000audit records, and8MB frozen-artifact storage/workspace. Deletion/revocation remain available when write quota is exhausted. New workspace creation purges expired rows before checking the cap under the global creation lock. These are evaluation limits rather than a commercial service SLA.

## Managed Neon password provisioning

Neon’s [official role documentation](https://neon.com/docs/manage/roles) requires a raw password value during SQL provisioning and does not support pre-hashed password payloads. The migrator selects this path only for parsed Neon hostnames and forces full TLS certificate/hostname verification. Passwords/SQL/DSNs are never printed. Ordinary PostgreSQL uses a client-computed SCRAM verifier. Both provisioning paths are tested against disposable non-superuser PostgreSQL. The first production attempt applied001with a valid checksum and reported0existing ledger rows, then rejected the unsupported pre-hash; the owner secret was immediately removed. The retry preserves001and its checksum and completes login provisioning plus owner rotation. This provider-specific correction supersedes the earlier generic SCRAM-only review recommendation.

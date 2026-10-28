CREATE TABLE IF NOT EXISTS civicbid_schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'civicbid_app') THEN CREATE ROLE civicbid_app NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO civicbid_app;

CREATE TABLE IF NOT EXISTS workspaces (
 id uuid PRIMARY KEY, data jsonb NOT NULL, revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 CHECK (octet_length(data::text) <= 310000)
);
CREATE TABLE IF NOT EXISTS bids (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 data jsonb NOT NULL, revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 UNIQUE (workspace_id,id), CHECK (octet_length(data::text) <= 420000)
);
CREATE TABLE IF NOT EXISTS snapshots (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, bid_id uuid NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL,
 FOREIGN KEY (workspace_id,bid_id) REFERENCES bids(workspace_id,id) ON DELETE CASCADE,
 UNIQUE (workspace_id,bid_id,id), CHECK (octet_length(data::text) <= 640000)
);
CREATE TABLE IF NOT EXISTS capabilities (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 key_hash text UNIQUE NOT NULL CHECK (length(key_hash)=64), role text NOT NULL CHECK (role IN ('owner','editor','reviewer','viewer')),
 label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100), created_at timestamptz NOT NULL, revoked_at timestamptz,
 UNIQUE (workspace_id,id)
);
CREATE INDEX IF NOT EXISTS capabilities_workspace ON capabilities(workspace_id);
CREATE TABLE IF NOT EXISTS approval_records (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, bid_id uuid NOT NULL, manifest_hash text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL,
 FOREIGN KEY (workspace_id,bid_id) REFERENCES bids(workspace_id,id) ON DELETE CASCADE,
 UNIQUE (workspace_id,bid_id,id),
 CHECK (octet_length(data::text) <= 2000000)
);
CREATE TABLE IF NOT EXISTS submission_events (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, bid_id uuid NOT NULL, approval_id uuid NOT NULL, supersedes_id uuid,
 data jsonb NOT NULL, created_at timestamptz NOT NULL,
 FOREIGN KEY (workspace_id,bid_id) REFERENCES bids(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY (workspace_id,bid_id,approval_id) REFERENCES approval_records(workspace_id,bid_id,id) ON DELETE CASCADE,
 UNIQUE (workspace_id,bid_id,id),
 FOREIGN KEY (workspace_id,bid_id,supersedes_id) REFERENCES submission_events(workspace_id,bid_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS submission_one_correction ON submission_events(workspace_id,bid_id,supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS outcome_events (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, bid_id uuid NOT NULL, submission_id uuid NOT NULL, supersedes_id uuid,
 data jsonb NOT NULL, created_at timestamptz NOT NULL,
 FOREIGN KEY (workspace_id,bid_id) REFERENCES bids(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY (workspace_id,bid_id,submission_id) REFERENCES submission_events(workspace_id,bid_id,id) ON DELETE CASCADE,
 UNIQUE (workspace_id,bid_id,id),
 FOREIGN KEY (workspace_id,bid_id,supersedes_id) REFERENCES outcome_events(workspace_id,bid_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS outcome_one_correction ON outcome_events(workspace_id,bid_id,supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS audit (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 bid_id uuid, actor_id uuid NOT NULL, action text NOT NULL, details jsonb NOT NULL, at timestamptz NOT NULL,
 FOREIGN KEY (workspace_id,bid_id) REFERENCES bids(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS audit_workspace_at ON audit(workspace_id,at);
CREATE TABLE IF NOT EXISTS request_buckets (bucket text NOT NULL, window_start timestamptz NOT NULL, count integer NOT NULL, PRIMARY KEY(bucket,window_start));
CREATE TABLE IF NOT EXISTS source_cache (provider text PRIMARY KEY, data jsonb NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS purge_tombstones (workspace_hash text PRIMARY KEY, purged_at timestamptz NOT NULL);

CREATE OR REPLACE FUNCTION civicbid_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF session_user = 'civicbid_app' AND current_user = 'civicbid_app' THEN RAISE EXCEPTION 'immutable record' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['snapshots','audit','approval_records','submission_events','outcome_events'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS immutable_rows ON %I',t);
  EXECUTE format('CREATE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION civicbid_immutable_guard()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS immutable_truncate ON %I',t);
  EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION civicbid_immutable_guard()',t);
 END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM civicbid_app;
GRANT SELECT,INSERT ON workspaces,bids,capabilities TO civicbid_app;
GRANT UPDATE(data,revision,updated_at,expires_at) ON workspaces TO civicbid_app;
GRANT UPDATE(data,revision,updated_at) ON bids TO civicbid_app;
GRANT UPDATE(revoked_at) ON capabilities TO civicbid_app;
GRANT SELECT,INSERT ON snapshots,audit,approval_records,submission_events,outcome_events TO civicbid_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON request_buckets,source_cache TO civicbid_app;
REVOKE ALL ON FUNCTION civicbid_immutable_guard() FROM PUBLIC;
DO $$ BEGIN
 IF pg_has_role('civicbid_app',current_user,'MEMBER') THEN RAISE EXCEPTION 'runtime must not be a member of migration owner'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='civicbid_app' AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolinherit)) THEN RAISE EXCEPTION 'runtime role attributes unsafe'; END IF;
END $$;

-- The sole runtime maintenance exception: fixed no-argument owner function.
-- Guard is SECURITY INVOKER, so only this controlled owner context can cascade immutable rows.
CREATE OR REPLACE FUNCTION public.purge_expired_workspaces() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w record; removed integer:=0;
BEGIN
 FOR w IN SELECT id FROM public.workspaces WHERE expires_at<=pg_catalog.now() FOR UPDATE LOOP
  INSERT INTO public.purge_tombstones(workspace_hash,purged_at)
   VALUES(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(w.id::text,'UTF8')),'hex'),pg_catalog.now())
   ON CONFLICT DO NOTHING;
  DELETE FROM public.workspaces WHERE id=w.id AND expires_at<=pg_catalog.now();
  IF FOUND THEN removed:=removed+1; END IF;
 END LOOP;
 DELETE FROM public.request_buckets WHERE window_start<pg_catalog.now()-interval '48 hours';
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION public.purge_expired_workspaces() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_expired_workspaces() TO civicbid_app;

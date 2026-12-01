-- Least-privilege access + Row Level Security.
--
--   sfe_worker      VPS worker: reads/writes archive tables; cannot rewrite audit history.
--   sfe_admin_web   Admin dashboard (server-side only): reads everything, may record corrections,
--                   change visibility, resolve warnings, request jobs and change settings.
--                   It can never delete, and never touches originals.
--   sfe_public_web  Public website: SELECT on public_api views only.
--
-- RLS is enabled on every base table (not FORCEd: the migration owner, which owns the public
-- views, must read through them). Roles without a policy see nothing — this protects the
-- archive even if Supabase's PostgREST exposed the schema by mistake.

revoke all on schema archive from public;
revoke all on schema public_api from public;
revoke all on all tables in schema archive from public;
revoke all on all functions in schema archive from public;

grant usage on schema archive to sfe_worker, sfe_admin_web;
grant usage on schema public_api to sfe_worker, sfe_admin_web, sfe_public_web;
grant execute on all functions in schema archive to sfe_worker, sfe_admin_web, sfe_public_web;

-- Worker
grant select, insert, update on all tables in schema archive to sfe_worker;
grant delete on archive.processing_jobs, archive.worker_heartbeats to sfe_worker;
revoke update on archive.audit_logs from sfe_worker;

-- Admin web
grant select on all tables in schema archive to sfe_admin_web;
revoke select on archive.admin_users from sfe_admin_web;
grant select (id, email, last_login_at, failed_logins, locked_until, password_hash) on archive.admin_users to sfe_admin_web;
grant update (last_login_at, failed_logins, locked_until) on archive.admin_users to sfe_admin_web;
grant insert on archive.date_overrides, archive.processing_jobs, archive.audit_logs to sfe_admin_web;
grant update (superseded_at, superseded_by) on archive.date_overrides to sfe_admin_web;
grant update (visibility, visibility_reason, updated_at) on archive.photos to sfe_admin_web;
grant update (status, resolved_at, resolved_by, resolution, updated_at) on archive.chronology_warnings to sfe_admin_web;
grant update (value, updated_at, updated_by) on archive.project_settings to sfe_admin_web;
grant update (status, run_after) on archive.processing_jobs to sfe_admin_web;
grant update (status, note) on archive.collector_files to sfe_admin_web;

-- Public web: views only
grant select on all tables in schema public_api to sfe_public_web, sfe_admin_web, sfe_worker;

-- Supabase compatibility: the built-in anon/authenticated roles may read the public views
-- and nothing else.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant usage on schema public_api to anon, authenticated';
    execute 'grant select on all tables in schema public_api to anon, authenticated';
  end if;
end $$;

-- ── Row Level Security ───────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'project_settings', 'imports', 'photos', 'source_records', 'photo_metadata', 'date_overrides',
    'chronology_warnings', 'photo_assets', 'face_analyses', 'artifacts', 'processing_jobs',
    'collector_files', 'worker_heartbeats', 'backups', 'audit_logs', 'admin_users']
  loop
    execute format('alter table archive.%I enable row level security', t);
    execute format('create policy worker_all on archive.%I for all to sfe_worker using (true) with check (true)', t);
    execute format('create policy admin_read on archive.%I for select to sfe_admin_web using (true)', t);
  end loop;
end $$;

-- Admin write policies (column grants above limit *what* can change; policies limit *which rows*).
create policy admin_insert on archive.date_overrides for insert to sfe_admin_web with check (true);
create policy admin_supersede on archive.date_overrides for update to sfe_admin_web
  using (superseded_at is null) with check (true);
create policy admin_visibility on archive.photos for update to sfe_admin_web using (true) with check (true);
create policy admin_resolve on archive.chronology_warnings for update to sfe_admin_web using (true) with check (true);
create policy admin_settings on archive.project_settings for update to sfe_admin_web using (true) with check (true);
create policy admin_jobs_insert on archive.processing_jobs for insert to sfe_admin_web
  with check (status = 'queued' and attempts = 0);
create policy admin_jobs_update on archive.processing_jobs for update to sfe_admin_web
  using (status in ('failed', 'dead', 'queued')) with check (status = 'queued');
create policy admin_collector_update on archive.collector_files for update to sfe_admin_web using (true) with check (true);
create policy admin_audit_insert on archive.audit_logs for insert to sfe_admin_web with check (true);
create policy admin_login_update on archive.admin_users for update to sfe_admin_web using (true) with check (true);

-- Public views run with the view owner's rights (deliberately): they expose only approved,
-- verified rows and safe columns. The base tables stay closed to sfe_public_web/anon.

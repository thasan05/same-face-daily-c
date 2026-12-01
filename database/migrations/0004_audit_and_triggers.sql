-- Audit trail, immutability guards and job notifications.

-- Who is acting? The admin site sets `sfe.actor` per transaction (set_config(..., true)).
create or replace function archive.current_actor() returns text
language sql stable as $$
  select coalesce(nullif(current_setting('sfe.actor', true), ''), current_user::text)
$$;

create or replace function archive.audit_row() returns trigger
language plpgsql as $$
begin
  insert into archive.audit_logs (actor, action, table_name, row_id, before, after)
  values (archive.current_actor(), lower(tg_op), tg_table_name,
          coalesce(case when tg_op = 'DELETE' then null else to_jsonb(new) ->> 'id' end,
                   case when tg_op = 'DELETE' then to_jsonb(old) ->> 'id' end,
                   case when tg_op = 'DELETE' then null else to_jsonb(new) ->> 'key' end),
          case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create trigger audit_date_overrides after insert or update on archive.date_overrides
  for each row execute function archive.audit_row();
create trigger audit_photo_visibility after update of visibility on archive.photos
  for each row when (old.visibility is distinct from new.visibility) execute function archive.audit_row();
create trigger audit_settings after insert or update on archive.project_settings
  for each row execute function archive.audit_row();
create trigger audit_warning_status after update of status on archive.chronology_warnings
  for each row when (old.status is distinct from new.status) execute function archive.audit_row();
create trigger audit_imports_status after update of status on archive.imports
  for each row when (old.status is distinct from new.status and new.status in ('completed', 'failed', 'needs_attention'))
  execute function archive.audit_row();

-- Audit log is append-only for everyone, including the worker and table owner via triggers.
create or replace function archive.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception '% on %.% is not allowed (append-only)', tg_op, tg_table_schema, tg_table_name;
end $$;
create trigger audit_logs_append_only before update or delete on archive.audit_logs
  for each row execute function archive.forbid_change();

-- Originals are immutable: these identity columns never change once written.
create or replace function archive.protect_original() returns trigger
language plpgsql as $$
begin
  if new.original_sha256 is distinct from old.original_sha256
     or new.original_storage_key is distinct from old.original_storage_key
     or new.media_key is distinct from old.media_key then
    raise exception 'original photograph fields are immutable (photo %)', old.id;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger photos_protect_original before update on archive.photos
  for each row execute function archive.protect_original();
create trigger photos_no_delete before delete on archive.photos
  for each row execute function archive.forbid_change();
create trigger source_records_no_change before update or delete on archive.source_records
  for each row execute function archive.forbid_change();
create trigger date_overrides_no_delete before delete on archive.date_overrides
  for each row execute function archive.forbid_change();

-- Overrides can only be superseded, not edited.
create or replace function archive.overrides_supersede_only() returns trigger
language plpgsql as $$
begin
  if new.value is distinct from old.value or new.field is distinct from old.field
     or new.photo_id is distinct from old.photo_id or new.reason is distinct from old.reason
     or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
    raise exception 'corrections are immutable; add a new correction instead';
  end if;
  return new;
end $$;
create trigger date_overrides_supersede_only before update on archive.date_overrides
  for each row execute function archive.overrides_supersede_only();

-- Wake the worker immediately when a job is queued.
create or replace function archive.notify_job() returns trigger
language plpgsql as $$
begin
  perform pg_notify('sfe_jobs', new.kind);
  return new;
end $$;
create trigger processing_jobs_notify after insert on archive.processing_jobs
  for each row execute function archive.notify_job();

-- Keep updated_at fresh
create or replace function archive.touch() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger chronology_warnings_touch before update on archive.chronology_warnings
  for each row execute function archive.touch();
create trigger settings_touch before update on archive.project_settings
  for each row execute function archive.touch();

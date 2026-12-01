-- Structured collector state (replaces packing kind/path/version into `note`).
alter table archive.collector_files
  add column kind        text not null default 'zip' check (kind in ('zip', 'folder')),
  add column path        text,
  add column version     text,
  add column attempts    int not null default 0,
  add column last_error  text;

grant update (status, note, attempts) on archive.collector_files to sfe_admin_web;

insert into archive.project_settings (key, value, description) values
  ('last_collect_at', 'null', 'When Google Drive was last checked (set by the worker).'),
  ('last_collect_result', 'null', 'Summary of the last Drive check (set by the worker).')
on conflict (key) do nothing;

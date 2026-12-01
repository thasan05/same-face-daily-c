-- The worker performs backups (pg_dump --enable-row-security as sfe_worker).
-- It must be able to read sequence state and the migration history.
grant select on all sequences in schema archive to sfe_worker;
grant select on archive.schema_migrations to sfe_worker;

-- Objects created by future migrations get the same baseline privileges automatically.
alter default privileges in schema archive grant select, insert, update on tables to sfe_worker;
alter default privileges in schema archive grant select on tables to sfe_admin_web;
alter default privileges in schema archive grant select on sequences to sfe_worker;
alter default privileges in schema public_api grant select on tables to sfe_public_web, sfe_admin_web, sfe_worker;

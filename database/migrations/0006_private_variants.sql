-- Display variants are now created in the PRIVATE bucket. The publish step mirrors only the
-- variants of public photographs into the public bucket (same key) and removes the copies of
-- anything that is hidden or pending. The public view therefore no longer filters on bucket.

create or replace view public_api.photo_assets as
select a.photo_id, a.kind, a.variant, a.width, a.height, a.format, a.bytes, a.storage_key
from archive.photo_assets a
join public_api.photos p on p.id = a.photo_id
where a.kind = 'display'
  and a.pipeline_version = (select max(pipeline_version) from archive.photo_assets b
                            where b.photo_id = a.photo_id and b.kind = a.kind);

grant select on public_api.photo_assets to sfe_public_web, sfe_admin_web, sfe_worker;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant select on public_api.photo_assets to anon, authenticated';
  end if;
end $$;

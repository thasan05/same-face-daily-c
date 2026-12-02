-- Aligned face crops (kind 'face_crop') are published alongside display variants for public photos.
create or replace view public_api.photo_assets as
select a.photo_id, a.kind, a.variant, a.width, a.height, a.format, a.bytes, a.storage_key
from archive.photo_assets a
join public_api.photos p on p.id = a.photo_id
where a.kind in ('display', 'face_crop')
  and a.pipeline_version = (select max(pipeline_version) from archive.photo_assets b
                            where b.photo_id = a.photo_id and b.kind = a.kind);

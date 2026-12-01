-- Effective chronology and public views.

create or replace function archive.setting_text(k text) returns text
language sql stable security definer set search_path = archive, pg_temp as $$ select value #>> '{}' from archive.project_settings where key = k $$;

create or replace function archive.start_date() returns date
language sql stable security definer set search_path = archive, pg_temp as $$ select archive.setting_text('start_date')::date $$;

create or replace function archive.project_tz() returns text
language sql stable security definer set search_path = archive, pg_temp as $$ select coalesce(archive.setting_text('timezone'), 'UTC') $$;

-- Today's project day number in the project timezone.
create or replace function archive.current_day_number() returns int
language sql stable security definer set search_path = archive, pg_temp as $$
  select ((now() at time zone archive.project_tz())::date - archive.start_date()) + 1
$$;

-- Latest observation of each photo (by export generation time, then observation time).
create or replace view archive.photo_current_source as
select distinct on (sr.photo_id) sr.*
from archive.source_records sr
join archive.imports i on i.id = sr.import_id
order by sr.photo_id, i.generated_at desc nulls last, sr.observed_at desc, sr.id desc;

-- Active manual corrections, one column per field.
create or replace view archive.photo_active_overrides as
select photo_id,
       max(case when field = 'day_number' then (value #>> '{}')::int end)        as day_number,
       max(case when field = 'capture_date' then (value #>> '{}')::date end)    as capture_date,
       max(case when field = 'caption_display' then value #>> '{}' end)         as caption_display,
       bool_or(field = 'approval')                                              as approved,
       bool_or(field in ('day_number', 'capture_date', 'approval'))             as owner_verified
from archive.date_overrides
where superseded_at is null
group by photo_id;

-- The single source of truth for "where does this photo sit in the project".
create or replace view archive.photo_chronology as
select p.id,
       p.media_key,
       p.visibility,
       p.verification,
       p.verification_reasons,
       p.published_at,
       p.published_text,
       p.actual_capture_at,
       p.width, p.height, p.lqip,
       p.carousel_index, p.carousel_size,
       s.original_caption,
       s.day_number                                    as parsed_day_number,
       s.capture_date                                  as parsed_capture_date,
       s.caption_year,
       s.parsing_status, s.parsing_rule, s.parsing_confidence, s.parser_version,
       o.day_number                                    as override_day_number,
       o.capture_date                                  as override_capture_date,
       coalesce(o.day_number, s.day_number)            as day_number,
       coalesce(o.capture_date, s.capture_date,
                case when coalesce(o.day_number, s.day_number) is not null
                     then archive.start_date() + coalesce(o.day_number, s.day_number) - 1 end)
                                                        as capture_date,
       coalesce(o.caption_display, s.original_caption) as caption_display,
       coalesce(o.owner_verified, false)               as owner_verified,
       (o.day_number is not null or o.capture_date is not null or o.caption_display is not null)
                                                        as has_corrections,
       p.created_at, p.updated_at
from archive.photos p
left join archive.photo_current_source s on s.photo_id = p.id
left join archive.photo_active_overrides o on o.photo_id = p.id;

-- ── Public API (only what the public site may see) ───────────────────────────────
create or replace view public_api.photos as
select c.id,
       c.day_number,
       c.capture_date,
       c.caption_display                                        as caption,
       c.published_at,
       c.width, c.height, c.lqip,
       c.carousel_index,
       row_number() over (partition by c.day_number order by c.published_at nulls last, c.carousel_index, c.id)
                                                                 as day_sequence,
       count(*) over (partition by c.day_number)                as day_count
from archive.photo_chronology c
where c.visibility = 'public'
  and c.verification in ('verified', 'owner_verified')
  and c.day_number is not null;

create or replace view public_api.photo_assets as
select a.photo_id, a.kind, a.variant, a.width, a.height, a.format, a.bytes, a.storage_key
from archive.photo_assets a
join public_api.photos p on p.id = a.photo_id
where a.bucket = 'public'
  and a.pipeline_version = (select max(pipeline_version) from archive.photo_assets b
                            where b.photo_id = a.photo_id and b.kind = a.kind and b.bucket = 'public');

create or replace view public_api.artifacts as
select distinct on (kind, period_key)
       id, kind, period_key, params, cardinality(input_photo_ids) as input_count,
       width, height, duration_seconds, bytes, storage_key, created_at
from archive.artifacts
where is_public and status = 'ready'
order by kind, period_key, created_at desc;

create or replace view public_api.stats as
select archive.start_date()                                      as start_date,
       archive.project_tz()                                      as timezone,
       archive.current_day_number()                              as current_day_number,
       (select count(*) from public_api.photos)                  as total_photographs,
       (select max(day_number) from public_api.photos)           as latest_day_number,
       (select count(distinct day_number) from public_api.photos) as days_documented,
       archive.setting_text('site_title')                        as site_title,
       archive.setting_text('instagram_username')                as instagram_username;

-- Nouveau statut « pris en charge » (progress), entre « ouvert » et « réparé ».
-- Seul un administrateur peut le mettre (règle déjà en place dans private.reports_before_update).
-- Peut être relancé sans risque.
alter table public.reports drop constraint if exists reports_status_check;
alter table public.reports add constraint reports_status_check check (status in ('open', 'progress', 'resolved'));

-- Un problème déjà pris en charge doit toujours être proposé comme doublon.
create or replace function public.nearby_reports(p_lat double precision, p_lng double precision, p_radius integer default 35)
returns table (id uuid, title text, category text, severity smallint, place text,
               up_count integer, down_count integer, distance_m integer)
language sql stable security invoker set search_path = ''
as $$
  select r.id, r.title, r.category, r.severity, r.place, r.up_count, r.down_count, d.m::integer
  from public.reports r
  cross join lateral (
    select 2 * 6371000 * asin(sqrt(
      sin(radians(r.lat - p_lat) / 2) ^ 2
      + cos(radians(p_lat)) * cos(radians(r.lat)) * sin(radians(r.lng - p_lng) / 2) ^ 2)) as m
  ) d
  where r.status in ('open', 'progress') and d.m <= least(greatest(p_radius, 5), 200)
  order by d.m
  limit 5
$$;

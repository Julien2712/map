-- =====================================================================
--  Plusieurs parcelles cadastrales sur une même fiche.
--  Peut être relancé sans risque.
-- =====================================================================
-- Ligne ou zone : {"type":"line"|"area","pts":[[lat,lng],…]}, 100 points maximum.
-- Parcelles     : {"type":"parcels","items":[{"ref":"AN 135","m2":3052,"pts":[[lat,lng],…]},…]}, 40 parcelles et 1500 points maximum.
create or replace function private.valid_geom(g jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare p jsonb; i jsonb; pts jsonb; n int; total int := 0;
begin
  if g is null then return true; end if;
  if jsonb_typeof(g) <> 'object' then return false; end if;

  if g ->> 'type' = 'parcels' then
    if (g - 'type' - 'items') <> '{}'::jsonb or jsonb_typeof(g -> 'items') is distinct from 'array' then return false; end if;
    n := jsonb_array_length(g -> 'items');
    if n < 1 or n > 40 then return false; end if;
    pts := '[]'::jsonb;
    for i in select * from jsonb_array_elements(g -> 'items') loop
      if jsonb_typeof(i) <> 'object' or (i - 'ref' - 'm2' - 'pts') <> '{}'::jsonb then return false; end if;
      if jsonb_typeof(i -> 'ref') is distinct from 'string' or (i ->> 'ref') !~ '^[0-9A-Z]{1,3} [0-9]{1,5}$' then return false; end if;
      if jsonb_typeof(i -> 'm2') is distinct from 'number' then return false; end if;
      if (i ->> 'm2')::numeric not between 0 and 100000000 then return false; end if;
      if jsonb_typeof(i -> 'pts') is distinct from 'array' then return false; end if;
      n := jsonb_array_length(i -> 'pts'); total := total + n;
      if n < 3 or total > 1500 then return false; end if;
      pts := pts || (i -> 'pts');
    end loop;
  else
    if (g - 'type' - 'pts') <> '{}'::jsonb then return false; end if;
    if coalesce(g ->> 'type', '') not in ('line', 'area') or jsonb_typeof(g -> 'pts') is distinct from 'array' then return false; end if;
    pts := g -> 'pts'; n := jsonb_array_length(pts);
    if n > 100 or n < (case when g ->> 'type' = 'area' then 3 else 2 end) then return false; end if;
  end if;

  for p in select * from jsonb_array_elements(pts) loop
    if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2 then return false; end if;
    if jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number' then return false; end if;
    if (p ->> 0)::float8 not between 48.10 and 48.25 or (p ->> 1)::float8 not between 2.13 and 2.38 then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function private.valid_geom(jsonb) from public, anon;
grant execute on function private.valid_geom(jsonb) to authenticated;

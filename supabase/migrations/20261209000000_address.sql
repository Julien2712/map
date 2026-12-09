-- Adresse exacte du point (rue + numéro), récupérée une fois à la création via l'API Adresse (Etalab).
alter table public.reports add column address text
  check (address is null or (
    char_length(address) between 1 and 160
    and address !~ '[<>]'
    and address !~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]'));

grant insert (address) on public.reports to authenticated;
grant update (address) on public.reports to authenticated;

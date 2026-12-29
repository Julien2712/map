-- =====================================================================
--  À COPIER EN ENTIER dans Supabase > SQL Editor, puis Run. Une seule fois suffit.
--  Regroupe les 3 dernières mises à jour. Si tu en as déjà lancé une, ce n'est pas grave : tout peut être relancé.
--  Résultat attendu : « Success. No rows returned ».
-- =====================================================================

-- ########## 20261227000000_photo_moderation_hardening ##########
-- =====================================================================
--  Photos : on ferme deux contournements de la modération et on nettoie les fichiers orphelins.
--  1) Une photo déjà validée ne peut plus être échangée : l'auteur pouvait supprimer le fichier puis
--     en renvoyer un AUTRE sous le même nom, qui restait « validé » sans nouveau contrôle.
--  2) Masquer un signalement cache aussi ses photos (avant, elles restaient lisibles par l'API).
--  3) Les photos envoyées mais jamais rattachées à un signalement sont supprimées après 24 h.
--  Peut être relancé sans risque.
-- =====================================================================

-- ---------- 1) Un fichier rattaché à un signalement est figé ----------
create or replace function private.photo_in_use(p text) returns boolean
  language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.report_photos where path = p) $$;
revoke all on function private.photo_in_use(text) from public, anon;
grant execute on function private.photo_in_use(text) to authenticated;

drop policy if exists photos_insert on storage.objects;
create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    and not private.photo_in_use(name)
    and (select private.photo_quota_ok()));

-- L'auteur retire d'abord la photo de son signalement, ensuite seulement son fichier (c'est ce que fait le site).
drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'report-photos' and (
        (select private.is_admin())
     or ((storage.foldername(name))[1] = (select auth.uid())::text and not private.photo_in_use(name))));

-- ---------- 2) Signalement masqué = photos masquées ----------
-- La sous-requête sur « reports » est elle-même filtrée par ses règles d'accès (un signalement masqué n'y apparaît pas).
drop policy if exists photos_row_select_public on public.report_photos;
create policy photos_row_select_public on public.report_photos for select to anon
  using (approved and exists (select 1 from public.reports r where r.id = report_id));

drop policy if exists photos_row_select_auth on public.report_photos;
create policy photos_row_select_auth on public.report_photos for select to authenticated
  using ((approved and exists (select 1 from public.reports r where r.id = report_id))
         or (select private.owns_report(report_id)) or (select private.is_admin()));

-- ---------- 3) Fichiers orphelins ----------
create or replace function private.purge_resolved_reports() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  with gone as (
    delete from public.reports where status = 'resolved' and resolved_at < now() - interval '24 hours' returning id
  ) select count(*) into n from gone;

  insert into public.photo_trash (path)
  select o.name from storage.objects o
  where o.bucket_id = 'report-photos' and o.created_at < now() - interval '24 hours'
    and o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    and not exists (select 1 from public.report_photos p where p.path = o.name)
  on conflict do nothing;
  return n;
end $$;
revoke all on function private.purge_resolved_reports() from public, anon, authenticated;

-- ########## 20261227000001_status_progress ##########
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

-- ########## 20261229000000_logic_fixes ##########
-- Corrections de logique. Peut être relancé sans risque.

-- 1) Quand un administrateur rouvre un signalement réparé, on repart de zéro sur les « Réparé ou faux ».
--    Avant, ces avis restaient : le vote suivant refermait aussitôt le signalement que l'admin venait de rouvrir.
create or replace function private.reports_after_reopen() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;     -- réouverture due aux votes eux-mêmes : rien à effacer
  delete from public.report_votes where report_id = new.id and value = -1;
  return null;
end $$;
revoke all on function private.reports_after_reopen() from public, anon, authenticated;
drop trigger if exists reports_after_reopen on public.reports;
create trigger reports_after_reopen after update of status on public.reports
  for each row when (old.status = 'resolved' and new.status <> 'resolved')
  execute function private.reports_after_reopen();

-- 2) « Inactif depuis 30 jours » se mesure à la dernière visite, pas à la première.
--    Avant, un habitant qui revenait souvent perdait quand même « Mes signalements » 30 jours après sa 1re action.
do $$ begin perform 1 from auth.sessions s where s.refreshed_at is not null limit 1; end $$;   -- vérifie que la colonne existe
create or replace function private.purge_inactive_accounts() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  with seen as (
    select u.id, u.is_anonymous,
      greatest(coalesce(u.last_sign_in_at, u.created_at),
               (select max(s.refreshed_at at time zone 'utc') from auth.sessions s where s.user_id = u.id)) as last_seen
    from auth.users u
  ), gone as (
    delete from auth.users u using seen
    where seen.id = u.id
      and ((seen.is_anonymous and seen.last_seen < now() - interval '30 days')
        or (not seen.is_anonymous and seen.last_seen < now() - interval '24 months'
            and not exists (select 1 from public.profiles p where p.id = u.id and p.role = 'admin')))
    returning u.id
  )
  select count(*) into n from gone;
  return n;
end $$;
revoke all on function private.purge_inactive_accounts() from public, anon, authenticated;


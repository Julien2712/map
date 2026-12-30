-- =====================================================================
--  À COPIER EN ENTIER dans Supabase > SQL Editor, puis Run. Une seule fois suffit.
--  Regroupe les 5 dernières mises à jour. Si tu en as déjà lancé une, ce n'est pas grave : tout peut être relancé.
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

-- ########## 20261230000000_batiments_projets ##########
-- =====================================================================
--  Onglets : Voirie / Bâtiments municipaux / Bâtiments privés / Projets (sur invitation)
--  + critères des bâtiments, documents joints, lignes et zones dessinées.
--  Peut être relancé sans risque.
-- =====================================================================

-- ---------- 1) Personnes invitées dans « Projets » ----------
create table if not exists public.project_access (
  email      text primary key check (email = lower(btrim(email)) and char_length(email) <= 254 and email ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$'),
  can_edit   boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.project_access enable row level security;
revoke all on public.project_access from public, anon, authenticated;
grant select, delete on public.project_access to authenticated;
grant insert (email, can_edit), update (can_edit) on public.project_access to authenticated;
drop policy if exists access_admin on public.project_access;
create policy access_admin on public.project_access for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- 0 = public, 1 = invité (lecture), 2 = invité qui peut modifier, ou administrateur.
-- L'invitation est liée à l'adresse e-mail, et ne marche que si cette adresse a été CONFIRMÉE.
create or replace function private.team_level() returns integer
  language sql stable security definer set search_path = ''
as $$
  select case
    when (select auth.uid()) is null or private.is_anonymous() then 0
    when private.is_admin() then 2
    else coalesce((select case when a.can_edit then 2 else 1 end
                   from public.project_access a join auth.users u on lower(u.email) = a.email
                   where u.id = (select auth.uid()) and u.email_confirmed_at is not null), 0) end
$$;
revoke all on function private.team_level() from public, anon;
grant execute on function private.team_level() to authenticated;

create or replace function public.my_access() returns integer
  language sql stable security definer set search_path = ''
as $$ select private.team_level() $$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- ---------- 2) Onglet et tracé d'une fiche ----------
alter table public.reports add column if not exists domain text not null default 'voirie';
alter table public.reports add column if not exists geom jsonb;

-- Une ligne ou une zone : {"type":"line"|"area","pts":[[lat,lng],…]}, 100 points maximum, tous dans la commune.
create or replace function private.valid_geom(g jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare p jsonb; n int;
begin
  if g is null then return true; end if;
  if jsonb_typeof(g) <> 'object' or (g - 'type' - 'pts') <> '{}'::jsonb then return false; end if;
  if coalesce(g ->> 'type', '') not in ('line', 'area') or jsonb_typeof(g -> 'pts') is distinct from 'array' then return false; end if;
  n := jsonb_array_length(g -> 'pts');
  if n > 100 or n < (case when g ->> 'type' = 'area' then 3 else 2 end) then return false; end if;
  for p in select * from jsonb_array_elements(g -> 'pts') loop
    if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2
       or jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number' then return false; end if;
    if (p ->> 0)::float8 not between 48.10 and 48.25 or (p ->> 1)::float8 not between 2.13 and 2.38 then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function private.valid_geom(jsonb) from public, anon;
grant execute on function private.valid_geom(jsonb) to authenticated;

alter table public.reports drop constraint if exists reports_geom_check;
alter table public.reports add constraint reports_geom_check check (private.valid_geom(geom));
alter table public.reports drop constraint if exists reports_category_check;
alter table public.reports add constraint reports_category_check check (
     (domain = 'voirie' and category in ('voirie', 'eclairage', 'proprete', 'mobilier', 'nature', 'autre'))
  or (domain = 'muni'   and category in ('scolaire', 'sport', 'culture', 'administratif', 'social', 'autre'))
  or (domain = 'prive'  and category in ('logement', 'commerce', 'bureaux', 'industrie', 'vacant', 'autre'))
  or (domain in ('projet_muni', 'projet_prive') and category in ('amenagement', 'construction', 'renovation', 'reseaux', 'etude', 'autre')));
create index if not exists reports_domain_idx on public.reports (domain, created_at desc);

grant insert (domain, geom) on public.reports to authenticated;
grant update (geom) on public.reports to authenticated;            -- « domain » ne change jamais après la création

-- ---------- 3) Qui voit et modifie quoi ----------
drop policy if exists reports_select_public on public.reports;
create policy reports_select_public on public.reports for select to anon
  using (not hidden and domain in ('voirie', 'muni', 'prive'));

drop policy if exists reports_select_auth on public.reports;
create policy reports_select_auth on public.reports for select to authenticated
  using (case when domain in ('voirie', 'muni', 'prive')
    then (not hidden or (select private.owns_report(id)) or (select private.is_admin()))
    else (select private.team_level()) >= 1 end);

drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check ((select auth.uid()) is not null
    and (domain in ('voirie', 'muni', 'prive') or (select private.team_level()) = 2));

drop policy if exists reports_update on public.reports;
create policy reports_update on public.reports for update to authenticated
  using (case when domain in ('voirie', 'muni', 'prive')
    then ((select private.owns_report(id)) or (select private.is_admin())) else (select private.team_level()) = 2 end)
  with check (case when domain in ('voirie', 'muni', 'prive')
    then ((select private.owns_report(id)) or (select private.is_admin())) else (select private.team_level()) = 2 end);

drop policy if exists reports_delete on public.reports;
create policy reports_delete on public.reports for delete to authenticated
  using (case when domain in ('voirie', 'muni', 'prive')
    then ((select private.owns_report(id)) or (select private.is_admin())) else (select private.team_level()) = 2 end);

create or replace function private.is_project(rid uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.reports r where r.id = rid and r.domain in ('projet_muni', 'projet_prive')) $$;
revoke all on function private.is_project(uuid) from public, anon;
grant execute on function private.is_project(uuid) to authenticated;

-- Photos : il faut d'abord avoir le droit de voir la fiche.
drop policy if exists photos_row_select_auth on public.report_photos;
create policy photos_row_select_auth on public.report_photos for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id)
    and (approved or (select private.owns_report(report_id)) or (select private.is_admin())));
drop policy if exists photos_row_insert on public.report_photos;
create policy photos_row_insert on public.report_photos for insert to authenticated
  with check (case when (select private.is_project(report_id)) then (select private.team_level()) = 2 else (select private.owns_report(report_id)) end);
drop policy if exists photos_row_delete on public.report_photos;
create policy photos_row_delete on public.report_photos for delete to authenticated
  using (case when (select private.is_project(report_id)) then (select private.team_level()) = 2
         else ((select private.owns_report(report_id)) or (select private.is_admin())) end);

create or replace function private.report_photos_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then return new; end if;
  if not (private.owns_report(new.report_id) or private.is_admin() or private.team_level() = 2) then
    raise exception 'Action non autorisée' using errcode = '42501';     -- avant de compter : le nombre de photos d'un autre ne regarde personne
  end if;
  if (select count(*) from public.report_photos where report_id = new.report_id) >= 4 then
    raise exception 'Quatre photos maximum par signalement' using errcode = 'P0001';
  end if;
  new.created_at := now();
  if private.is_admin() then new.approved := true; return new; end if;
  if split_part(new.path, '/', 1) <> uid::text then
    raise exception 'Photo invalide' using errcode = 'P0001';
  end if;
  new.approved := private.is_project(new.report_id);              -- projets : seules les personnes invitées les voient, pas d'attente
  return new;
end $$;
revoke all on function private.report_photos_before_insert() from public, anon, authenticated;

-- ---------- 4) Règles à la création et à la modification ----------
create or replace function private.reports_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  anon boolean;
  n    int;
begin
  if uid is null then return new; end if;              -- accès direct (tableau de bord / service)
  anon := private.is_anonymous();
  new.id := gen_random_uuid();
  new.up_count := 0; new.down_count := 0; new.flag_count := 0;
  new.status := 'open'; new.resolved_by := null; new.hidden := false;
  new.created_at := now(); new.updated_at := now();

  if private.team_level() < 2 then                     -- anti-spam
    select count(*) into n from public.report_owners o where o.user_id = uid and o.created_at > now() - interval '1 hour';
    if n >= (case when anon then 3 else 10 end) then
      raise exception 'Trop de signalements en peu de temps, réessaie dans un moment' using errcode = 'P0001';
    end if;
    select count(*) into n from public.report_owners o where o.user_id = uid and o.created_at > now() - interval '1 day';
    if n >= (case when anon then 8 else 30 end) then
      raise exception 'Limite quotidienne atteinte' using errcode = 'P0001';
    end if;
    if anon then
      select count(*) into n from public.report_owners o where o.is_anonymous and o.created_at > now() - interval '10 minutes';
      if n >= 40 then
        raise exception 'Service momentanément saturé, réessaie dans quelques minutes' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.reports_before_insert() from public, anon, authenticated;

create or replace function private.reports_after_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then return new; end if;
  insert into public.report_owners (report_id, user_id, is_anonymous) values (new.id, uid, private.is_anonymous());
  if new.domain not in ('projet_muni', 'projet_prive') then
    insert into public.report_votes (report_id, voter, value) values (new.id, uid, 1);   -- l'auteur confirme son signalement
  end if;
  -- Bâtiment privé : la fiche concerne le bien d'une personne, elle attend l'accord d'un administrateur avant d'être publique.
  if new.domain = 'prive' and private.team_level() < 2 then
    update public.reports set hidden = true where id = new.id;
  end if;
  return new;
end $$;
revoke all on function private.reports_after_insert() from public, anon, authenticated;

create or replace function private.reports_before_update() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;   -- mise à jour interne (votes, signalements d'abus)
  new.updated_at := now();
  new.id := old.id; new.created_at := old.created_at;
  new.up_count := old.up_count; new.down_count := old.down_count; new.flag_count := old.flag_count;
  new.resolved_by := old.resolved_by;
  if (select auth.uid()) is null then return new; end if;
  new.domain := old.domain;

  if private.is_admin() or (old.domain in ('projet_muni', 'projet_prive') and private.team_level() = 2) then
    if new.status is distinct from old.status then
      new.resolved_by := case when new.status = 'resolved' then 'admin' else null end;
    end if;
  else
    new.status := old.status;                           -- l'auteur ne touche pas au statut
  end if;
  if private.is_admin() then
    if old.hidden and not new.hidden then new.flag_count := 0; end if;   -- réaffichage : on repart de zéro
  else
    new.hidden := old.hidden;                           -- ni au masquage
  end if;
  return new;
end $$;
revoke all on function private.reports_before_update() from public, anon, authenticated;

-- Les votes ne ferment tout seuls que la voirie : une fiche de bâtiment ou de projet reste.
create or replace function private.refresh_votes(rid uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare u int; d int; r public.reports; auto boolean;
begin
  select count(*) filter (where value = 1), count(*) filter (where value = -1) into u, d from public.report_votes where report_id = rid;
  select * into r from public.reports where id = rid;
  if not found then return; end if;
  auto := r.domain = 'voirie' and d >= 3 and d - u >= 3;
  update public.reports set
    up_count = u, down_count = d,
    status = case when r.resolved_by = 'admin' then r.status when auto then 'resolved' when r.resolved_by = 'votes' then 'open' else r.status end,
    resolved_by = case when r.resolved_by = 'admin' then 'admin' when auto then 'votes' else null end
  where id = rid;
end $$;
revoke all on function private.refresh_votes(uuid) from public, anon, authenticated;

-- La suppression 24 h après réparation ne concerne que la voirie.
create or replace function private.purge_resolved_reports() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  with gone as (
    delete from public.reports where domain = 'voirie' and status = 'resolved' and resolved_at < now() - interval '24 hours' returning id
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

-- Doublons : on ne compare qu'avec les fiches du même onglet.
create or replace function public.nearby_in(p_lat double precision, p_lng double precision, p_radius integer, p_domain text)
returns table (id uuid, title text, category text, severity smallint, place text, up_count integer, down_count integer, distance_m integer)
language sql stable security invoker set search_path = ''
as $$
  select r.id, r.title, r.category, r.severity, r.place, r.up_count, r.down_count, d.m::integer
  from public.reports r
  cross join lateral (
    select 2 * 6371000 * asin(sqrt(
      sin(radians(r.lat - p_lat) / 2) ^ 2
      + cos(radians(p_lat)) * cos(radians(r.lat)) * sin(radians(r.lng - p_lng) / 2) ^ 2)) as m
  ) d
  where r.domain = p_domain and r.status in ('open', 'progress') and d.m <= least(greatest(p_radius, 5), 200)
  order by d.m limit 5
$$;
revoke all on function public.nearby_in(double precision, double precision, integer, text) from public;
grant execute on function public.nearby_in(double precision, double precision, integer, text) to anon, authenticated;

-- Une personne invitée qui supprime son compte n'emporte pas les projets de la commune.
create or replace function public.delete_my_account(delete_reports boolean default false) returns void
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  if private.is_admin() and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'Tu es le dernier administrateur : nomme-en un autre avant de supprimer ton compte' using errcode = '42501';
  end if;
  if delete_reports then
    delete from public.reports where domain not in ('projet_muni', 'projet_prive')
      and id in (select report_id from public.report_owners where user_id = uid);
  end if;
  delete from public.project_access where email = (select lower(u.email) from auth.users u where u.id = uid);
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account(boolean) from public, anon;
grant execute on function public.delete_my_account(boolean) to authenticated;

-- ---------- 5) Critères administratifs et techniques ----------
create table if not exists public.report_details (
  report_id  uuid primary key references public.reports (id) on delete cascade,
  data       jsonb not null check (jsonb_typeof(data) = 'object' and char_length(data::text) <= 8000 and data::text !~ '[<>]'),
  updated_at timestamptz not null default now()
);
alter table public.report_details enable row level security;
revoke all on public.report_details from public, anon, authenticated;
grant select on public.report_details to anon, authenticated;
grant insert (report_id, data), update (report_id, data), delete on public.report_details to authenticated;

-- Bâtiments municipaux : visibles de tous. Bâtiments privés et projets : équipe seulement.
drop policy if exists details_select_public on public.report_details;
create policy details_select_public on public.report_details for select to anon
  using (exists (select 1 from public.reports r where r.id = report_id and r.domain = 'muni'));
drop policy if exists details_select_auth on public.report_details;
create policy details_select_auth on public.report_details for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id and (r.domain = 'muni' or (select private.team_level()) >= 1)));
drop policy if exists details_insert on public.report_details;
create policy details_insert on public.report_details for insert to authenticated
  with check ((select private.team_level()) = 2 and exists (select 1 from public.reports r where r.id = report_id and r.domain <> 'voirie'));
drop policy if exists details_update on public.report_details;
create policy details_update on public.report_details for update to authenticated
  using ((select private.team_level()) = 2)
  with check ((select private.team_level()) = 2 and exists (select 1 from public.reports r where r.id = report_id and r.domain <> 'voirie'));
drop policy if exists details_delete on public.report_details;
create policy details_delete on public.report_details for delete to authenticated using ((select private.team_level()) = 2);

-- ---------- 6) Documents (PDF, Word, Excel, PowerPoint) ----------
create table if not exists public.report_documents (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references public.reports (id) on delete cascade,
  path       text not null unique check (path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|docx|xlsx|pptx|doc|xls|ppt)$'),
  name       text not null check (char_length(name) between 1 and 120 and name !~ '[<>/\\]'
               and name !~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]'),
  size       integer not null default 0 check (size between 0 and 20971520),
  is_public  boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists report_documents_report_idx on public.report_documents (report_id);
alter table public.report_documents enable row level security;
revoke all on public.report_documents from public, anon, authenticated;
grant select on public.report_documents to anon, authenticated;
grant insert (report_id, path, name, size, is_public), update (is_public), delete on public.report_documents to authenticated;

drop policy if exists docs_select_public on public.report_documents;
create policy docs_select_public on public.report_documents for select to anon
  using (is_public and exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists docs_select_auth on public.report_documents;
create policy docs_select_auth on public.report_documents for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id) and (is_public or (select private.team_level()) >= 1));
drop policy if exists docs_insert on public.report_documents;
create policy docs_insert on public.report_documents for insert to authenticated
  with check ((select private.team_level()) = 2 and split_part(path, '/', 1) = (select auth.uid())::text
    and exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists docs_update on public.report_documents;
create policy docs_update on public.report_documents for update to authenticated
  using ((select private.team_level()) = 2) with check ((select private.team_level()) = 2);
drop policy if exists docs_delete on public.report_documents;
create policy docs_delete on public.report_documents for delete to authenticated using ((select private.team_level()) = 2);

create or replace function private.documents_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.report_documents where report_id = new.report_id) >= 20 then
    raise exception 'Vingt documents maximum par fiche' using errcode = 'P0001';
  end if;
  new.created_at := now();
  return new;
end $$;
revoke all on function private.documents_before_insert() from public, anon, authenticated;
drop trigger if exists documents_before_insert on public.report_documents;
create trigger documents_before_insert before insert on public.report_documents
  for each row execute function private.documents_before_insert();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-docs', 'report-docs', false, 20971520, array[
  'application/pdf', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.doc_in_use(p text) returns boolean
  language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.report_documents where path = p) $$;
revoke all on function private.doc_in_use(text) from public, anon;
grant execute on function private.doc_in_use(text) to authenticated;

drop policy if exists docs_file_insert on storage.objects;
create policy docs_file_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-docs' and (select private.team_level()) = 2
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|xlsx|pptx|doc|xls|ppt)$'
    and not private.doc_in_use(name));
-- Lire le fichier = avoir le droit de voir le document (la sous-requête suit les règles de report_documents).
drop policy if exists docs_file_select_auth on storage.objects;
create policy docs_file_select_auth on storage.objects for select to authenticated
  using (bucket_id = 'report-docs' and ((select private.team_level()) = 2 or exists (select 1 from public.report_documents d where d.path = objects.name)));
drop policy if exists docs_file_select_anon on storage.objects;
create policy docs_file_select_anon on storage.objects for select to anon
  using (bucket_id = 'report-docs' and exists (select 1 from public.report_documents d where d.path = objects.name));
drop policy if exists docs_file_delete on storage.objects;
create policy docs_file_delete on storage.objects for delete to authenticated
  using (bucket_id = 'report-docs' and (select private.team_level()) = 2 and not private.doc_in_use(name));

-- Fichiers qui n'appartiennent plus à aucune fiche : le site les efface quand un administrateur l'ouvre.
create or replace function public.doc_orphans() returns setof text
  language sql stable security definer set search_path = ''
as $$
  select o.name from storage.objects o
  where private.is_admin() and o.bucket_id = 'report-docs' and o.created_at < now() - interval '1 hour' and not private.doc_in_use(o.name)
  limit 200
$$;
revoke all on function public.doc_orphans() from public, anon;
grant execute on function public.doc_orphans() to authenticated;

-- ########## 20261231000000_parcelles ##########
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

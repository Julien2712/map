-- =====================================================================
--  À COPIER EN ENTIER dans Supabase > SQL Editor, puis Run. Une seule fois suffit (le relancer ne casse rien).
--  Résultat attendu : « Success. No rows returned ».
-- =====================================================================

-- =====================================================================
--  Pithiviers d'un coup d'œil
--  · Accès réservé aux personnes invitées, avec des droits par onglet (rien / lecture / modification)
--  · Infos sensibles (propriétaires, loyers, estimations, procédures) rangées à part
--  · Nouveaux onglets, nouveaux types de projets, plusieurs repères, esquisses, commentaires, lien voirie → projet
--  Peut être relancé sans risque.
-- =====================================================================
do $$ begin
  if to_regclass('public.report_documents') is null then
    raise exception 'La mise à jour précédente n''a pas été lancée : préviens Claude avant de continuer.';
  end if;
end $$;

-- ---------- 1) Personnes invitées et droits ----------
-- rights : {"voirie":2,"muni":1,…}  0 = rien, 1 = lecture, 2 = lecture et modification
create or replace function private.valid_rights(r jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare k text; v jsonb;
begin
  if r is null or jsonb_typeof(r) <> 'object' then return false; end if;
  for k, v in select * from jsonb_each(r) loop
    if k not in ('voirie', 'muni', 'prive', 'verrue', 'local', 'projet', 'orient') then return false; end if;
    if v not in ('0'::jsonb, '1'::jsonb, '2'::jsonb) then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function private.valid_rights(jsonb) from public, anon;
grant execute on function private.valid_rights(jsonb) to authenticated;

create table if not exists public.members (
  email      text primary key check (email = lower(btrim(email)) and char_length(email) <= 254 and email ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$'),
  rights     jsonb not null default '{}'::jsonb check (private.valid_rights(rights)),
  sensitive  boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.members enable row level security;
revoke all on public.members from public, anon, authenticated;
grant select, delete on public.members to authenticated;
grant insert (email, rights, sensitive), update (rights, sensitive) on public.members to authenticated;
drop policy if exists members_admin on public.members;
create policy members_admin on public.members for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- Les personnes déjà invitées dans « Projets » gardent leur accès aux projets, et la lecture des onglets qui étaient publics.
do $$ begin
  if to_regclass('public.project_access') is not null then
    insert into public.members (email, rights)
    select a.email, jsonb_build_object('voirie', 1, 'muni', 1, 'prive', 1, 'projet', case when a.can_edit then 2 else 1 end)
    from public.project_access a on conflict (email) do nothing;
    drop table public.project_access;
  end if;
end $$;

-- Droits de la personne connectée. L'invitation est liée à l'adresse e-mail et ne marche que si cette adresse a été CONFIRMÉE.
create or replace function private.my_member() returns public.members
  language sql stable security definer set search_path = ''
as $$
  select m from public.members m join auth.users u on lower(u.email) = m.email
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null and not private.is_anonymous()
$$;
revoke all on function private.my_member() from public, anon, authenticated;

create or replace function private.lvl(d text) returns integer
  language sql stable security definer set search_path = ''
as $$
  select case
    when (select auth.uid()) is null or private.is_anonymous() then 0
    when private.is_admin() then 2
    else coalesce(((private.my_member()).rights ->> (case when d like 'projet\_%' then 'projet' else d end))::integer, 0) end
$$;
revoke all on function private.lvl(text) from public, anon;
grant execute on function private.lvl(text) to authenticated;

-- Liste des rubriques où la personne a au moins ce niveau (calculée une seule fois par requête).
create or replace function private.domains_at(min_level integer) returns text[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(d), '{}'::text[])
  from unnest(array['voirie', 'muni', 'prive', 'verrue', 'local', 'orient',
                    'projet_muni', 'projet_ccdp', 'projet_cdg45', 'projet_region', 'projet_etat', 'projet_prive']) d
  where private.lvl(d) >= greatest(min_level, 1)
$$;
revoke all on function private.domains_at(integer) from public, anon;
grant execute on function private.domains_at(integer) to authenticated;

create or replace function private.sees_sensitive() returns boolean
  language sql stable security definer set search_path = ''
as $$ select private.is_admin() or coalesce((private.my_member()).sensitive, false) $$;
revoke all on function private.sees_sensitive() from public, anon;
grant execute on function private.sees_sensitive() to authenticated;

create or replace function public.my_rights() returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'admin', private.is_admin(), 'sensitive', private.sees_sensitive(),
    'member', private.is_admin() or (private.my_member()).email is not null,
    'tabs', (select jsonb_object_agg(t, private.lvl(case when t = 'projet' then 'projet_muni' else t end))
             from unnest(array['voirie', 'muni', 'prive', 'verrue', 'local', 'projet', 'orient']) t))
$$;
revoke all on function public.my_rights() from public, anon;
grant execute on function public.my_rights() to authenticated;

-- ---------- 2) Nouvelles rubriques et nouvelles informations d'une fiche ----------
-- Plusieurs repères : [{"p":[lat,lng],"i":"pelle"},…], 30 au maximum en plus du repère principal.
create or replace function private.valid_points(g jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare e jsonb; p jsonb;
begin
  if g is null then return true; end if;
  if jsonb_typeof(g) <> 'array' then return false; end if;
  if jsonb_array_length(g) not between 1 and 30 then return false; end if;
  for e in select * from jsonb_array_elements(g) loop
    if jsonb_typeof(e) <> 'object' then return false; end if;
    if (e - 'p' - 'i') <> '{}'::jsonb then return false; end if;
    if e ? 'i' and (jsonb_typeof(e -> 'i') <> 'string' or (e ->> 'i') !~ '^[a-z]{2,14}$') then return false; end if;
    p := e -> 'p';
    if jsonb_typeof(p) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p) <> 2 then return false; end if;
    if jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number' then return false; end if;
    if (p ->> 0)::float8 not between 48.10 and 48.25 or (p ->> 1)::float8 not between 2.13 and 2.38 then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function private.valid_points(jsonb) from public, anon;
grant execute on function private.valid_points(jsonb) to authenticated;

-- Esquisse : [{"t":"pen|line|arrow|area|text","c":"#rrggbb","w":4,"d":true,"s":"texte","pts":[[lat,lng],…]},…], 80 dessins et 4000 points au maximum.
create or replace function private.valid_sketch(g jsonb) returns boolean
  language plpgsql immutable set search_path = ''
as $$
declare e jsonb; p jsonb; n int; total int := 0; k text;
begin
  if g is null then return true; end if;
  if jsonb_typeof(g) <> 'array' then return false; end if;
  if jsonb_array_length(g) not between 1 and 80 then return false; end if;
  for e in select * from jsonb_array_elements(g) loop
    if jsonb_typeof(e) <> 'object' then return false; end if;
    if (e - 't' - 'c' - 'w' - 'd' - 's' - 'pts') <> '{}'::jsonb then return false; end if;
    k := coalesce(e ->> 't', '');
    if k not in ('pen', 'line', 'arrow', 'area', 'text') then return false; end if;
    if jsonb_typeof(e -> 'c') is distinct from 'string' or (e ->> 'c') !~ '^#[0-9a-f]{6}$' then return false; end if;
    if jsonb_typeof(e -> 'w') is distinct from 'number' then return false; end if;
    if (e ->> 'w')::numeric not between 1 and 20 then return false; end if;
    if e ? 'd' and jsonb_typeof(e -> 'd') <> 'boolean' then return false; end if;
    if (k = 'text') <> (e ? 's') then return false; end if;
    if k = 'text' and (jsonb_typeof(e -> 's') <> 'string' or char_length(e ->> 's') not between 1 and 80 or (e ->> 's') ~ '[<>]'
       or (e ->> 's') ~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]') then return false; end if;
    if jsonb_typeof(e -> 'pts') is distinct from 'array' then return false; end if;
    n := jsonb_array_length(e -> 'pts'); total := total + n;
    if total > 4000 or n > 500 or n < (case k when 'text' then 1 when 'area' then 3 else 2 end) or (k = 'text' and n <> 1) then return false; end if;
    for p in select * from jsonb_array_elements(e -> 'pts') loop
      if jsonb_typeof(p) <> 'array' then return false; end if;
      if jsonb_array_length(p) <> 2 then return false; end if;
      if jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number' then return false; end if;
      if (p ->> 0)::float8 not between 48.10 and 48.25 or (p ->> 1)::float8 not between 2.13 and 2.38 then return false; end if;
    end loop;
  end loop;
  return true;
end $$;
revoke all on function private.valid_sketch(jsonb) from public, anon;
grant execute on function private.valid_sketch(jsonb) to authenticated;

alter table public.reports add column if not exists icon       text;
alter table public.reports add column if not exists points     jsonb;
alter table public.reports add column if not exists sketch     jsonb;
alter table public.reports add column if not exists project_id uuid references public.reports (id) on delete set null;
alter table public.reports drop constraint if exists reports_icon_check;
alter table public.reports add constraint reports_icon_check check (icon is null or icon ~ '^[a-z]{2,14}$');
alter table public.reports drop constraint if exists reports_points_check;
alter table public.reports add constraint reports_points_check check (private.valid_points(points));
alter table public.reports drop constraint if exists reports_sketch_check;
alter table public.reports add constraint reports_sketch_check check (private.valid_sketch(sketch));
create index if not exists reports_project_idx on public.reports (project_id) where project_id is not null;
grant insert (icon, points, sketch, project_id), update (icon, points, sketch, project_id) on public.reports to authenticated;

-- « Bâtiments privés » classe désormais le PROBLÈME (urbanisme, péril…). L'ancien type (logement, commerce…) devient un critère de la fiche.
alter table public.reports drop constraint if exists reports_category_check;
insert into public.report_details (report_id, data)
select r.id, jsonb_build_object('type_bat', case r.category when 'logement' then 'Logement' when 'commerce' then 'Commerce' when 'bureaux' then 'Bureaux' else 'Industrie, artisan' end)
from public.reports r where r.domain = 'prive' and r.category in ('logement', 'commerce', 'bureaux', 'industrie')
on conflict (report_id) do update set data = excluded.data || public.report_details.data;
update public.reports set category = case when category = 'vacant' then 'abandon' else 'autre' end
where domain = 'prive' and category in ('logement', 'commerce', 'bureaux', 'industrie', 'vacant');
alter table public.reports add constraint reports_category_check check (
     (domain = 'voirie' and category in ('voirie', 'eclairage', 'proprete', 'mobilier', 'nature', 'autre'))
  or (domain = 'muni'   and category in ('scolaire', 'sport', 'culture', 'administratif', 'social', 'autre'))
  or (domain = 'prive'  and category in ('urbanisme', 'peril', 'salubrite', 'environnement', 'abandon', 'autre'))
  or (domain = 'verrue' and category in ('urbaine', 'industrielle'))
  or (domain = 'local'  and category in ('occupe', 'vacant', 'depart', 'travaux', 'inconnu'))
  or (domain = 'orient' and category in ('douces', 'coulee', 'chaleur', 'telecom', 'reseaux', 'autre'))
  or (domain in ('projet_muni', 'projet_ccdp', 'projet_cdg45', 'projet_region', 'projet_etat', 'projet_prive')
      and category in ('amenagement', 'construction', 'renovation', 'reseaux', 'etude', 'autre')));

-- ---------- 3) Plus rien n'est public ----------
drop policy if exists reports_select_public    on public.reports;
drop policy if exists photos_row_select_public on public.report_photos;
drop policy if exists details_select_public    on public.report_details;
drop policy if exists docs_select_public       on public.report_documents;
drop policy if exists photos_select_anon       on storage.objects;
drop policy if exists docs_file_select_anon    on storage.objects;
revoke all on public.reports, public.report_photos, public.report_details, public.report_documents from anon;
drop function if exists public.nearby_reports(double precision, double precision, integer);
revoke all on function public.nearby_in(double precision, double precision, integer, text) from public, anon;
grant execute on function public.nearby_in(double precision, double precision, integer, text) to authenticated;

-- ---------- 4) Qui voit et modifie quoi ----------
drop policy if exists reports_select_auth on public.reports;
create policy reports_select_auth on public.reports for select to authenticated
  using (domain = any ((select private.domains_at(1))::text[])
    and (not hidden or (select private.is_admin()) or (select private.owns_report(id))));
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (domain = any ((select private.domains_at(2))::text[]));
drop policy if exists reports_update on public.reports;
create policy reports_update on public.reports for update to authenticated
  using (domain = any ((select private.domains_at(2))::text[])) with check (domain = any ((select private.domains_at(2))::text[]));
-- Supprimer : ses propres fiches, ou administrateur.
drop policy if exists reports_delete on public.reports;
create policy reports_delete on public.reports for delete to authenticated
  using ((select private.is_admin()) or (domain = any ((select private.domains_at(2))::text[]) and (select private.owns_report(id))));

-- La fiche existe, je la vois, et j'ai le droit de la modifier (la lecture de « reports » suit ses propres règles).
create or replace function private.can_edit(rid uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.reports r where r.id = rid and private.lvl(r.domain) = 2
    and (not r.hidden or private.is_admin() or private.owns_report(r.id)))
$$;
revoke all on function private.can_edit(uuid) from public, anon;
grant execute on function private.can_edit(uuid) to authenticated;

drop policy if exists photos_row_select_auth on public.report_photos;
create policy photos_row_select_auth on public.report_photos for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists photos_row_insert on public.report_photos;
create policy photos_row_insert on public.report_photos for insert to authenticated with check ((select private.can_edit(report_id)));
drop policy if exists photos_row_delete on public.report_photos;
create policy photos_row_delete on public.report_photos for delete to authenticated using ((select private.can_edit(report_id)));
drop policy if exists photos_insert on storage.objects;
create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-photos'
    and cardinality((select private.domains_at(2))::text[]) > 0
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    and not private.photo_in_use(name)
    and (select private.photo_quota_ok()));

-- Plus de contrôle préalable : une photo est visible tout de suite par les personnes qui ont accès à l'onglet.
create or replace function private.report_photos_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then return new; end if;
  if not private.can_edit(new.report_id) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if (select count(*) from public.report_photos where report_id = new.report_id) >= 4 then
    raise exception 'Quatre photos maximum par fiche' using errcode = 'P0001';
  end if;
  new.created_at := now(); new.approved := true;
  if not private.is_admin() and split_part(new.path, '/', 1) <> uid::text then
    raise exception 'Photo invalide' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.report_photos_before_insert() from public, anon, authenticated;
update public.report_photos set approved = true where not approved;

-- ---------- 5) Règles à la création et à la modification ----------
create or replace function private.check_project_link(pid uuid, dom text) returns void
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if pid is null then return; end if;
  if dom like 'projet\_%' or private.lvl('projet_muni') < 1
     or not exists (select 1 from public.reports p where p.id = pid and p.domain like 'projet\_%') then
    raise exception 'Ce projet ne peut pas être lié' using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.check_project_link(uuid, text) from public, anon, authenticated;

create or replace function private.reports_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid()); n int;
begin
  if uid is null then return new; end if;              -- accès direct (tableau de bord / service)
  new.id := gen_random_uuid();
  new.up_count := 0; new.down_count := 0; new.flag_count := 0;
  new.status := 'open'; new.resolved_by := null; new.hidden := false;
  new.created_at := now(); new.updated_at := now();
  perform private.check_project_link(new.project_id, new.domain);
  if not private.is_admin() then                       -- garde-fou si un compte est volé
    select count(*) into n from public.report_owners o where o.user_id = uid and o.created_at > now() - interval '1 hour';
    if n >= 60 then raise exception 'Trop de fiches en peu de temps, réessaie dans un moment' using errcode = 'P0001'; end if;
    select count(*) into n from public.report_owners o where o.user_id = uid and o.created_at > now() - interval '1 day';
    if n >= 300 then raise exception 'Limite quotidienne atteinte' using errcode = 'P0001'; end if;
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
  if new.domain in ('voirie', 'muni', 'prive') then
    insert into public.report_votes (report_id, voter, value) values (new.id, uid, 1);   -- l'auteur confirme sa fiche
  end if;
  return new;
end $$;
revoke all on function private.reports_after_insert() from public, anon, authenticated;

create or replace function private.reports_before_update() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;   -- mise à jour interne (votes, alertes, projet supprimé)
  new.updated_at := now();
  new.id := old.id; new.created_at := old.created_at;
  new.up_count := old.up_count; new.down_count := old.down_count; new.flag_count := old.flag_count;
  new.resolved_by := old.resolved_by;
  if (select auth.uid()) is null then return new; end if;
  new.domain := old.domain;
  if new.project_id is distinct from old.project_id then perform private.check_project_link(new.project_id, new.domain); end if;
  if new.status is distinct from old.status then
    new.resolved_by := case when new.status = 'resolved' then 'admin' else null end;
  end if;
  if private.is_admin() then
    if old.hidden and not new.hidden then new.flag_count := 0; end if;   -- réaffichage : on repart de zéro
  else
    new.hidden := old.hidden;                           -- masquer : administrateur seulement
  end if;
  return new;
end $$;
revoke all on function private.reports_before_update() from public, anon, authenticated;

-- Les avis ne concernent que la voirie et les bâtiments.
drop policy if exists votes_insert on public.report_votes;
create policy votes_insert on public.report_votes for insert to authenticated
  with check (voter = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id and r.domain in ('voirie', 'muni', 'prive')));
drop policy if exists votes_update on public.report_votes;
create policy votes_update on public.report_votes for update to authenticated
  using (voter = (select auth.uid()))
  with check (voter = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists votes_delete on public.report_votes;
create policy votes_delete on public.report_votes for delete to authenticated
  using (voter = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id));

-- ---------- 6) Critères : les infos sensibles (clés en « p_ ») sont dans une table à part ----------
create or replace function private.keys_ok(d jsonb, secret boolean) returns boolean
  language sql immutable set search_path = ''
as $$ select not exists (select 1 from jsonb_object_keys(d) k where (left(k, 2) = 'p_') <> secret) $$;
revoke all on function private.keys_ok(jsonb, boolean) from public, anon;
grant execute on function private.keys_ok(jsonb, boolean) to authenticated;

create table if not exists public.report_private (
  report_id  uuid primary key references public.reports (id) on delete cascade,
  data       jsonb not null check (jsonb_typeof(data) = 'object' and char_length(data::text) <= 8000 and data::text !~ '[<>]'),
  updated_at timestamptz not null default now()
);
alter table public.report_private drop constraint if exists report_private_keys_check;
alter table public.report_private add constraint report_private_keys_check check (private.keys_ok(data, true));
alter table public.report_private enable row level security;
revoke all on public.report_private from public, anon, authenticated;
grant select, delete on public.report_private to authenticated;
grant insert (report_id, data), update (report_id, data) on public.report_private to authenticated;
drop policy if exists private_select on public.report_private;
create policy private_select on public.report_private for select to authenticated
  using ((select private.sees_sensitive()) and exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists private_insert on public.report_private;
create policy private_insert on public.report_private for insert to authenticated
  with check ((select private.sees_sensitive()) and (select private.can_edit(report_id)));
drop policy if exists private_update on public.report_private;
create policy private_update on public.report_private for update to authenticated
  using ((select private.sees_sensitive()) and (select private.can_edit(report_id)))
  with check ((select private.sees_sensitive()) and (select private.can_edit(report_id)));
drop policy if exists private_delete on public.report_private;
create policy private_delete on public.report_private for delete to authenticated
  using ((select private.sees_sensitive()) and (select private.can_edit(report_id)));

-- « Suites données » d'un bâtiment privé (courriers, procédures) devient une info sensible.
insert into public.report_private (report_id, data)
select d.report_id, jsonb_build_object('p_proc_detail', d.data -> 'suites')
from public.report_details d join public.reports r on r.id = d.report_id
where r.domain = 'prive' and d.data ? 'suites'
on conflict (report_id) do update set data = excluded.data || public.report_private.data;
update public.report_details set data = data - 'suites' where data ? 'suites';
alter table public.report_details drop constraint if exists report_details_keys_check;
alter table public.report_details add constraint report_details_keys_check check (private.keys_ok(data, false));

drop policy if exists details_select_auth on public.report_details;
create policy details_select_auth on public.report_details for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists details_insert on public.report_details;
create policy details_insert on public.report_details for insert to authenticated with check ((select private.can_edit(report_id)));
drop policy if exists details_update on public.report_details;
create policy details_update on public.report_details for update to authenticated
  using ((select private.can_edit(report_id))) with check ((select private.can_edit(report_id)));
drop policy if exists details_delete on public.report_details;
create policy details_delete on public.report_details for delete to authenticated using ((select private.can_edit(report_id)));

-- ---------- 7) Documents : « is_public » veut dire « visible par tous ceux qui ont accès à l'onglet » ; sinon, document sensible ----------
update public.report_documents d set is_public = true
from public.reports r where r.id = d.report_id and r.domain like 'projet\_%' and not d.is_public
  and to_regprocedure('private.team_level()') is not null;            -- une seule fois : les projets étaient déjà lisibles par tous les invités
drop policy if exists docs_select_auth on public.report_documents;
create policy docs_select_auth on public.report_documents for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id) and (is_public or (select private.sees_sensitive())));
drop policy if exists docs_insert on public.report_documents;
create policy docs_insert on public.report_documents for insert to authenticated
  with check ((select private.can_edit(report_id)) and split_part(path, '/', 1) = (select auth.uid())::text
    and (is_public or (select private.sees_sensitive())));
drop policy if exists docs_update on public.report_documents;
create policy docs_update on public.report_documents for update to authenticated
  using ((select private.can_edit(report_id)) and (select private.sees_sensitive()))
  with check ((select private.can_edit(report_id)) and (select private.sees_sensitive()));
drop policy if exists docs_delete on public.report_documents;
create policy docs_delete on public.report_documents for delete to authenticated
  using ((select private.can_edit(report_id)) and (is_public or (select private.sees_sensitive())));
drop policy if exists docs_file_insert on storage.objects;
create policy docs_file_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-docs' and cardinality((select private.domains_at(2))::text[]) > 0
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|xlsx|pptx|doc|xls|ppt)$'
    and not private.doc_in_use(name));
drop policy if exists docs_file_select_auth on storage.objects;
create policy docs_file_select_auth on storage.objects for select to authenticated
  using (bucket_id = 'report-docs' and ((select private.is_admin())
    or exists (select 1 from public.report_documents d where d.path = objects.name)
    or ((storage.foldername(name))[1] = (select auth.uid())::text and not private.doc_in_use(name))));
drop policy if exists docs_file_delete on storage.objects;
create policy docs_file_delete on storage.objects for delete to authenticated
  using (bucket_id = 'report-docs' and not private.doc_in_use(name)
    and ((select private.is_admin()) or (storage.foldername(name))[1] = (select auth.uid())::text));

-- ---------- 8) Commentaires ----------
create table if not exists public.report_comments (
  id          uuid primary key default gen_random_uuid(),
  report_id   uuid not null references public.reports (id) on delete cascade,
  author      uuid references auth.users (id) on delete set null,
  author_name text not null default '' check (char_length(author_name) <= 80),
  body        text not null check (char_length(btrim(body)) between 1 and 1000 and body !~ '[<>]'
                and body !~ E'[\\u0001-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]'),
  created_at  timestamptz not null default now()
);
create index if not exists report_comments_idx on public.report_comments (report_id, created_at);
create index if not exists report_comments_author_idx on public.report_comments (author, created_at);
alter table public.report_comments enable row level security;
revoke all on public.report_comments from public, anon, authenticated;
grant select, delete on public.report_comments to authenticated;
grant insert (report_id, body) on public.report_comments to authenticated;
drop policy if exists comments_select on public.report_comments;
create policy comments_select on public.report_comments for select to authenticated
  using (exists (select 1 from public.reports r where r.id = report_id));
drop policy if exists comments_insert on public.report_comments;
create policy comments_insert on public.report_comments for insert to authenticated with check ((select private.can_edit(report_id)));
drop policy if exists comments_delete on public.report_comments;
create policy comments_delete on public.report_comments for delete to authenticated
  using (((select private.is_admin()) or author = (select auth.uid())) and exists (select 1 from public.reports r where r.id = report_id));

create or replace function private.comments_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  new.id := gen_random_uuid(); new.created_at := now(); new.body := btrim(new.body);
  if uid is null then return new; end if;
  new.author := uid;                                                  -- l'auteur et la date viennent de la base, jamais du navigateur
  new.author_name := left(coalesce((select p.display_name from public.profiles p where p.id = uid),
                                   (select split_part(u.email, '@', 1) from auth.users u where u.id = uid), ''), 80);
  if (select count(*) from public.report_comments c where c.author = uid and c.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de commentaires en peu de temps' using errcode = 'P0001';
  end if;
  if (select count(*) from public.report_comments c where c.report_id = new.report_id) >= 500 then
    raise exception 'Cette fiche a déjà 500 commentaires' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.comments_before_insert() from public, anon, authenticated;
drop trigger if exists comments_before_insert on public.report_comments;
create trigger comments_before_insert before insert on public.report_comments for each row execute function private.comments_before_insert();

-- Compte supprimé : ses commentaires restent, sans son nom.
create or replace function private.comments_author_gone() returns trigger
  language plpgsql security definer set search_path = ''
as $$ begin new.author_name := 'Ancien membre'; return new; end $$;
revoke all on function private.comments_author_gone() from public, anon, authenticated;
drop trigger if exists comments_author_gone on public.report_comments;
create trigger comments_author_gone before update of author on public.report_comments
  for each row when (old.author is not null and new.author is null) execute function private.comments_author_gone();

-- ---------- 9) Comptes ----------
-- Un départ n'emporte jamais le travail commun : seuls les signalements de voirie de la personne peuvent être supprimés avec son compte.
create or replace function public.delete_my_account(delete_reports boolean default false) returns void
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if private.is_admin() and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'Tu es le dernier administrateur : nomme-en un autre avant de supprimer ton compte' using errcode = '42501';
  end if;
  if delete_reports then
    delete from public.reports where domain = 'voirie' and id in (select report_id from public.report_owners where user_id = uid);
  end if;
  delete from public.members where email = (select lower(u.email) from auth.users u where u.id = uid);
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account(boolean) from public, anon;
grant execute on function public.delete_my_account(boolean) to authenticated;

create or replace function public.admin_delete_user(target uuid, delete_reports boolean default true) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if target = (select auth.uid()) then
    raise exception 'Utilise « Supprimer mon compte » pour ton propre compte' using errcode = '42501';
  end if;
  if delete_reports then
    delete from public.reports where domain = 'voirie' and id in (select report_id from public.report_owners where user_id = target);
  end if;
  delete from public.members where email = (select lower(u.email) from auth.users u where u.id = target);
  delete from auth.users where id = target;
end $$;
revoke all on function public.admin_delete_user(uuid, boolean) from public, anon;
grant execute on function public.admin_delete_user(uuid, boolean) to authenticated;

create or replace function public.export_my_data() returns jsonb
  language plpgsql stable security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exported_at', now(),
    'account', (select jsonb_build_object('id', u.id, 'email', u.email, 'anonymous', u.is_anonymous, 'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at) from auth.users u where u.id = uid),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = uid),
    'access', (select to_jsonb(m) from public.members m join auth.users u on lower(u.email) = m.email where u.id = uid),
    'reports', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from public.reports r join public.report_owners o on o.report_id = r.id where o.user_id = uid), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('report_id', c.report_id, 'body', c.body, 'date', c.created_at) order by c.created_at) from public.report_comments c where c.author = uid), '[]'::jsonb),
    'votes', coalesce((select jsonb_agg(jsonb_build_object('report_id', v.report_id, 'value', v.value, 'date', v.updated_at)) from public.report_votes v where v.voter = uid), '[]'::jsonb),
    'abuse_flags', coalesce((select jsonb_agg(jsonb_build_object('report_id', f.report_id, 'date', f.created_at)) from public.report_flags f where f.user_id = uid), '[]'::jsonb)
  );
end $$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- ---------- 10) Anciennes règles devenues inutiles ----------
drop function if exists public.my_access();
drop function if exists private.is_project(uuid);
drop function if exists private.team_level();
notify pgrst, 'reload schema';

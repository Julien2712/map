-- Pithiviers Signalements : installation complète (à coller dans Supabase > SQL Editor > Run)
-- =====================================================================
--  Signalements de Pithiviers : schéma, rôles et sécurité (RLS)
--
--  Qui peut quoi :
--    Visiteur (session anonyme, sans compte) : voir les signalements, en créer,
--       voter 👍/👎, signaler un abus, modifier / supprimer SES signalements.
--    Compte (e-mail + mot de passe, facultatif) : pareil, et retrouve ses
--       signalements sur tous ses appareils.
--    Admin : tout voir, modifier, supprimer, masquer / réafficher, gérer les rôles.
--  Aucune validation avant publication : l'anti-abus est automatique
--  (limites de débit, votes, masquage après signalements, contrôle des textes).
--
--  Tout est imposé ICI, en base. Le navigateur n'est jamais cru sur parole.
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- ---------- Tables ----------
-- Profils : uniquement pour les comptes permanents (pas pour les sessions anonymes).
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  display_name      text check (display_name is null or (char_length(display_name) between 2 and 40
                      and display_name !~ '[<>]'
                      and display_name !~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]')),
  role              text not null default 'user' check (role in ('user', 'admin')),
  terms_version     text not null,
  terms_accepted_at timestamptz not null default now(),
  created_at        timestamptz not null default now()
);

create table public.reports (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (
                char_length(title) between 3 and 80
                and title !~ '[<>]'
                and title !~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]'),
  category    text not null check (category in ('voirie', 'eclairage', 'proprete', 'mobilier', 'nature', 'autre')),
  severity    smallint not null check (severity between 1 and 3),
  place       text not null check (
                char_length(place) between 1 and 80
                and place !~ '[<>]'
                and place !~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]'),
  description text check (description is null or (
                char_length(description) <= 500
                and description !~ '[<>]'
                and description !~ E'[\\u0001-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]')),
  lat         double precision not null check (lat between 48.10 and 48.25),
  lng         double precision not null check (lng between 2.13 and 2.38),
  up_count    integer not null default 0,
  down_count  integer not null default 0,
  flag_count  integer not null default 0,
  status      text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by text check (resolved_by is null or resolved_by in ('votes', 'admin')),
  hidden      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index reports_visible_idx on public.reports (hidden, status, created_at desc);
create index reports_geo_idx on public.reports (lat, lng);

-- L'auteur d'un signalement est stocké À PART : jamais exposé publiquement.
create table public.report_owners (
  report_id    uuid primary key references public.reports (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  is_anonymous boolean not null,
  created_at   timestamptz not null default now()
);
create index report_owners_user_idx on public.report_owners (user_id, created_at desc);

create table public.report_votes (
  report_id  uuid not null references public.reports (id) on delete cascade,
  voter      uuid not null references auth.users (id) on delete cascade,
  value      smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (report_id, voter)
);
create index report_votes_voter_idx on public.report_votes (voter, updated_at desc);

create table public.report_flags (
  report_id  uuid not null references public.reports (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (report_id, user_id)
);
create index report_flags_user_idx on public.report_flags (user_id, created_at desc);

alter table public.profiles      enable row level security;
alter table public.reports       enable row level security;
alter table public.report_owners enable row level security;
alter table public.report_votes  enable row level security;
alter table public.report_flags  enable row level security;

-- ---------- Fonctions d'aide (privées) ----------
create function private.is_anonymous() returns boolean
  language sql stable set search_path = ''
as $$ select coalesce((select auth.jwt()) ->> 'is_anonymous', 'false')::boolean $$;

create function private.is_admin() returns boolean
  language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' from public.profiles p where p.id = (select auth.uid())), false)
  and not private.is_anonymous()
$$;

create function private.owns_report(rid uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.report_owners o where o.report_id = rid and o.user_id = (select auth.uid())) $$;

revoke all on function private.is_anonymous(), private.is_admin(), private.owns_report(uuid) from public, anon;
grant execute on function private.is_anonymous(), private.is_admin(), private.owns_report(uuid) to authenticated;

-- ---------- Droits (moindre privilège) ----------
revoke all on public.profiles, public.reports, public.report_owners, public.report_votes, public.report_flags
  from anon, authenticated;

grant select on public.reports to anon, authenticated;
grant insert (title, category, severity, place, description, lat, lng) on public.reports to authenticated;
grant update (title, category, severity, place, description, lat, lng, status, hidden) on public.reports to authenticated;
grant delete on public.reports to authenticated;

grant select on public.report_owners to authenticated;
grant select, insert, update, delete on public.report_votes to authenticated;
grant select, insert, delete on public.report_flags to authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;       -- jamais « role »

-- ---------- Politiques RLS ----------
create policy reports_select_public on public.reports for select to anon
  using (not hidden);

create policy reports_select_auth on public.reports for select to authenticated
  using (not hidden or (select private.owns_report(id)) or (select private.is_admin()));

create policy reports_insert on public.reports for insert to authenticated
  with check ((select auth.uid()) is not null);

create policy reports_update on public.reports for update to authenticated
  using ((select private.owns_report(id)) or (select private.is_admin()))
  with check ((select private.owns_report(id)) or (select private.is_admin()));

create policy reports_delete on public.reports for delete to authenticated
  using ((select private.owns_report(id)) or (select private.is_admin()));

create policy owners_select on public.report_owners for select to authenticated
  using (user_id = (select auth.uid()));

create policy votes_select on public.report_votes for select to authenticated
  using (voter = (select auth.uid()));
create policy votes_insert on public.report_votes for insert to authenticated
  with check (voter = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id));
create policy votes_update on public.report_votes for update to authenticated
  using (voter = (select auth.uid())) with check (voter = (select auth.uid()));
create policy votes_delete on public.report_votes for delete to authenticated
  using (voter = (select auth.uid()));

create policy flags_select on public.report_flags for select to authenticated
  using (user_id = (select auth.uid()));
create policy flags_insert on public.report_flags for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id));
create policy flags_delete on public.report_flags for delete to authenticated
  using (user_id = (select auth.uid()));

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- ---------- Triggers : signalements ----------
create function private.reports_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  anon boolean;
  n    int;
begin
  if uid is null then return new; end if;              -- accès direct (tableau de bord / service)
  anon := private.is_anonymous();

  -- Le serveur décide de tout ce qui n'est pas le contenu.
  new.id := gen_random_uuid();
  new.up_count := 0; new.down_count := 0; new.flag_count := 0;
  new.status := 'open'; new.resolved_by := null; new.hidden := false;
  new.created_at := now(); new.updated_at := now();

  if not private.is_admin() then                       -- anti-spam
    select count(*) into n from public.report_owners o
      where o.user_id = uid and o.created_at > now() - interval '1 hour';
    if n >= (case when anon then 3 else 10 end) then
      raise exception 'Trop de signalements en peu de temps, réessaie dans un moment' using errcode = 'P0001';
    end if;
    select count(*) into n from public.report_owners o
      where o.user_id = uid and o.created_at > now() - interval '1 day';
    if n >= (case when anon then 8 else 30 end) then
      raise exception 'Limite quotidienne atteinte' using errcode = 'P0001';
    end if;
    if anon then                                        -- garde-fou global contre une attaque de masse
      select count(*) into n from public.report_owners o
        where o.is_anonymous and o.created_at > now() - interval '10 minutes';
      if n >= 40 then
        raise exception 'Service momentanément saturé, réessaie dans quelques minutes' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $$;

create trigger reports_before_insert before insert on public.reports
  for each row execute function private.reports_before_insert();

create function private.reports_after_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then return new; end if;
  insert into public.report_owners (report_id, user_id, is_anonymous) values (new.id, uid, private.is_anonymous());
  insert into public.report_votes (report_id, voter, value) values (new.id, uid, 1);   -- l'auteur confirme son signalement
  return new;
end $$;

create trigger reports_after_insert after insert on public.reports
  for each row execute function private.reports_after_insert();

create function private.reports_before_update() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;   -- mise à jour interne (votes, signalements d'abus)
  new.updated_at := now();
  new.id := old.id; new.created_at := old.created_at;
  new.up_count := old.up_count; new.down_count := old.down_count; new.flag_count := old.flag_count;
  new.resolved_by := old.resolved_by;
  if (select auth.uid()) is null then return new; end if;

  if private.is_admin() then
    if new.status is distinct from old.status then
      new.resolved_by := case when new.status = 'resolved' then 'admin' else null end;
    end if;
    if old.hidden and not new.hidden then               -- réaffichage : on repart de zéro
      new.flag_count := 0;                              -- (les signalements d'abus sont effacés après coup)
    end if;
  else
    new.status := old.status;                           -- l'auteur ne touche ni au statut ni au masquage
    new.hidden := old.hidden;
  end if;
  return new;
end $$;

create trigger reports_before_update before update on public.reports
  for each row execute function private.reports_before_update();

create function private.reports_after_unhide() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.report_flags where report_id = new.id;
  return null;
end $$;

create trigger reports_after_unhide after update of hidden on public.reports
  for each row when (old.hidden and not new.hidden)
  execute function private.reports_after_unhide();

-- ---------- Votes : indice de confiance ----------
create function private.refresh_votes(rid uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare u int; d int; r public.reports;
begin
  select count(*) filter (where value = 1), count(*) filter (where value = -1)
    into u, d from public.report_votes where report_id = rid;
  select * into r from public.reports where id = rid;
  if not found then return; end if;

  update public.reports set
    up_count = u, down_count = d,
    status = case
      when r.resolved_by = 'admin' then r.status
      when d >= 3 and d - u >= 3 then 'resolved'          -- la communauté dit que c'est réparé
      when r.resolved_by = 'votes' then 'open'
      else r.status end,
    resolved_by = case
      when r.resolved_by = 'admin' then 'admin'
      when d >= 3 and d - u >= 3 then 'votes'
      else null end
  where id = rid;
end $$;

create function private.votes_after_change() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform private.refresh_votes(coalesce(new.report_id, old.report_id));
  return null;
end $$;

create trigger votes_after_change after insert or update or delete on public.report_votes
  for each row execute function private.votes_after_change();

create function private.votes_before_write() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if (select auth.uid()) is null then return new; end if;
  new.voter := (select auth.uid());
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_at := now();
    select count(*) into n from public.report_votes where voter = new.voter and updated_at > now() - interval '1 hour';
    if n >= 60 then raise exception 'Trop de votes en peu de temps' using errcode = 'P0001'; end if;
  end if;
  return new;
end $$;

create trigger votes_before_write before insert or update on public.report_votes
  for each row execute function private.votes_before_write();

-- ---------- Signalements d'abus : masquage automatique ----------
create function private.flags_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if (select auth.uid()) is null then return new; end if;
  new.user_id := (select auth.uid());
  new.created_at := now();
  select count(*) into n from public.report_flags where user_id = new.user_id and created_at > now() - interval '1 hour';
  if n >= 10 then raise exception 'Trop de signalements d''abus en peu de temps' using errcode = 'P0001'; end if;
  return new;
end $$;

create trigger flags_before_insert before insert on public.report_flags
  for each row execute function private.flags_before_insert();

create function private.flags_after_change() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare rid uuid := coalesce(new.report_id, old.report_id); n int;
begin
  select count(*) into n from public.report_flags where report_id = rid;
  update public.reports set flag_count = n, hidden = (hidden or n >= 3) where id = rid;
  return null;
end $$;

create trigger flags_after_change after insert or delete on public.report_flags
  for each row execute function private.flags_after_change();

-- ---------- Fonctions appelables depuis le site (RPC) ----------
-- Doublons : signalements ouverts à moins de X mètres (RLS respectée : security invoker).
create function public.nearby_reports(p_lat double precision, p_lng double precision, p_radius integer default 35)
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
  where r.status = 'open' and d.m <= least(greatest(p_radius, 5), 200)
  order by d.m
  limit 5
$$;

-- Création de profil pour un compte permanent (e-mail confirmé). Le rôle est TOUJOURS « user ».
create function public.complete_signup() returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  meta jsonb;
  nm   text;
begin
  if uid is null or private.is_anonymous() then
    raise exception 'Compte requis' using errcode = '42501';
  end if;
  select coalesce(raw_user_meta_data, '{}'::jsonb) into meta from auth.users where id = uid;
  if coalesce(meta ->> 'accepted_terms', '') <> 'true' then
    raise exception 'Les conditions d''utilisation et la politique de confidentialité doivent être acceptées' using errcode = '22023';
  end if;
  nm := left(btrim(coalesce(meta ->> 'display_name', '')), 40);
  if char_length(nm) < 2 or nm ~ '[<>]'
     or nm ~ E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]' then
    nm := null;
  end if;
  insert into public.profiles (id, display_name, role, terms_version)
  values (uid, nm, 'user', left(coalesce(nullif(meta ->> 'terms_version', ''), '1'), 20))
  on conflict (id) do nothing;
end $$;

create function public.admin_list_users()
returns table (id uuid, email text, display_name text, role text, created_at timestamptz,
               last_sign_in_at timestamptz, reports_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
    select p.id, u.email::text, p.display_name, p.role, p.created_at, u.last_sign_in_at,
           (select count(*) from public.report_owners o where o.user_id = p.id)
    from public.profiles p join auth.users u on u.id = p.id
    order by p.created_at desc;
end $$;

create function public.admin_set_role(target uuid, new_role text) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if new_role not in ('user', 'admin') then
    raise exception 'Rôle invalide' using errcode = '22023';
  end if;
  if target = (select auth.uid()) and new_role <> 'admin' then
    raise exception 'Tu ne peux pas retirer ton propre rôle administrateur' using errcode = '42501';
  end if;
  update public.profiles set role = new_role where id = target;
  if not found then
    raise exception 'Utilisateur introuvable' using errcode = 'P0002';
  end if;
end $$;

create function public.admin_delete_user(target uuid, delete_reports boolean default true) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if target = (select auth.uid()) then
    raise exception 'Utilise « Supprimer mon compte » pour ton propre compte' using errcode = '42501';
  end if;
  if delete_reports then
    delete from public.reports where id in (select report_id from public.report_owners where user_id = target);
  end if;
  delete from auth.users where id = target;
end $$;

-- Droit d'accès et de portabilité (RGPD art. 15 et 20)
create function public.export_my_data() returns jsonb
  language plpgsql stable security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'exported_at', now(),
    'account', (select jsonb_build_object('id', u.id, 'email', u.email, 'anonymous', u.is_anonymous,
                                          'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at)
                from auth.users u where u.id = uid),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = uid),
    'reports', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at)
                         from public.reports r join public.report_owners o on o.report_id = r.id
                         where o.user_id = uid), '[]'::jsonb),
    'votes', coalesce((select jsonb_agg(jsonb_build_object('report_id', v.report_id, 'value', v.value, 'date', v.updated_at))
                       from public.report_votes v where v.voter = uid), '[]'::jsonb),
    'abuse_flags', coalesce((select jsonb_agg(jsonb_build_object('report_id', f.report_id, 'date', f.created_at))
                             from public.report_flags f where f.user_id = uid), '[]'::jsonb)
  );
end $$;

-- Droit à l'effacement (RGPD art. 17) : marche aussi pour une session anonyme.
create function public.delete_my_account(delete_reports boolean default false) returns void
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  if private.is_admin() and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'Tu es le dernier administrateur : nomme-en un autre avant de supprimer ton compte'
      using errcode = '42501';
  end if;
  if delete_reports then
    delete from public.reports where id in (select report_id from public.report_owners where user_id = uid);
  end if;
  delete from auth.users where id = uid;     -- profil, votes, abus, lien d'auteur : en cascade.
end $$;                                       -- Les signalements restants sont anonymisés (plus d'auteur).

revoke all on function public.nearby_reports(double precision, double precision, integer),
  public.complete_signup(), public.admin_list_users(), public.admin_set_role(uuid, text),
  public.admin_delete_user(uuid, boolean), public.export_my_data(), public.delete_my_account(boolean)
  from public, anon;
grant execute on function public.nearby_reports(double precision, double precision, integer) to anon, authenticated;
grant execute on function public.complete_signup(), public.admin_list_users(), public.admin_set_role(uuid, text),
  public.admin_delete_user(uuid, boolean), public.export_my_data(), public.delete_my_account(boolean)
  to authenticated;

-- =====================================================================
--  Conservation limitée (RGPD art. 5)
--   - sessions anonymes inactives depuis 30 jours : supprimées
--   - comptes « user » sans connexion depuis 24 mois : supprimés
--   (les administrateurs ne sont jamais purgés automatiquement)
--  Les signalements restent publiés : sans auteur, ils sont anonymes.
-- =====================================================================
create extension if not exists pg_cron;

create function private.purge_inactive_accounts() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  with gone as (
    delete from auth.users u
    where (u.is_anonymous and coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days')
       or (not u.is_anonymous
           and coalesce(u.last_sign_in_at, u.created_at) < now() - interval '24 months'
           and not exists (select 1 from public.profiles p where p.id = u.id and p.role = 'admin'))
    returning u.id
  )
  select count(*) into n from gone;
  return n;
end $$;
revoke all on function private.purge_inactive_accounts() from public, anon, authenticated;

select cron.schedule('purge-inactive-accounts', '0 3 * * *', $$select private.purge_inactive_accounts()$$);

-- Photos des signalements : stockées dans le bucket « report-photos », avec validation par un admin avant affichage public.
-- Sécurité : un seul format (JPEG, recompressé par le navigateur, sans EXIF), 400 Ko max,
-- dépôt uniquement dans son propre dossier <uid>/<uuid>.jpg, quota horaire, pas de listing public.

-- Table séparée : une photo n'est visible du public qu'après validation par un administrateur.
-- L'auteur et les admins voient les photos en attente ; personne d'autre n'en connaît même le chemin.
create table public.report_photos (
  report_id  uuid primary key references public.reports (id) on delete cascade,
  path       text not null check (path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'),
  approved   boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.report_photos enable row level security;
revoke all on public.report_photos from public, anon, authenticated;
grant select on public.report_photos to anon, authenticated;
grant insert (report_id, path) on public.report_photos to authenticated;   -- jamais « approved »
grant update (approved) on public.report_photos to authenticated;          -- réservé aux admins par la politique
grant delete on public.report_photos to authenticated;

create policy photos_row_select_public on public.report_photos for select to anon using (approved);
create policy photos_row_select_auth on public.report_photos for select to authenticated
  using (approved or (select private.owns_report(report_id)) or (select private.is_admin()));
create policy photos_row_insert on public.report_photos for insert to authenticated
  with check ((select private.owns_report(report_id)));
create policy photos_row_update on public.report_photos for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy photos_row_delete on public.report_photos for delete to authenticated
  using ((select private.owns_report(report_id)) or (select private.is_admin()));

-- Le fichier doit être dans le dossier de son auteur ; une photo d'admin est validée d'office, les autres jamais.
create function private.report_photos_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then return new; end if;
  new.created_at := now();
  if private.is_admin() then new.approved := true; return new; end if;
  new.approved := false;
  if split_part(new.path, '/', 1) <> uid::text then
    raise exception 'Photo invalide' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger report_photos_before_insert before insert on public.report_photos
  for each row execute function private.report_photos_before_insert();

-- Quota : 6 photos par heure et par session (anti-remplissage du stockage).
create function private.photo_quota_ok() returns boolean
  language sql security definer stable set search_path = ''
as $$
  select (select count(*) from storage.objects o
          where o.bucket_id = 'report-photos' and o.owner_id = (select auth.uid())::text
            and o.created_at > now() - interval '1 hour') < 6;
$$;
revoke all on function private.photo_quota_ok() from public, anon;
grant execute on function private.photo_quota_ok() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-photos', 'report-photos', true, 400000, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 400000, allowed_mime_types = array['image/jpeg'];

create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    and (select private.photo_quota_ok()));

-- Lecture/suppression : propriétaire du dossier ou admin (les images restent lisibles par leur URL publique).
create policy photos_select on storage.objects for select to authenticated
  using (bucket_id = 'report-photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())));
create policy photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'report-photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())));


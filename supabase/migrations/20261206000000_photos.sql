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

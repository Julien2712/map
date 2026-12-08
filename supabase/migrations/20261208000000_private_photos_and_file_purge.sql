-- =====================================================================
--  1) Les photos deviennent PRIVÉES : le bucket n'est plus public, les images ne
--     s'affichent que par des liens temporaires (signés) que seul le serveur accorde,
--     et uniquement pour les photos que la personne a le droit de voir
--     (validées, ou les siennes, ou tout si admin).
--  2) Suppression réelle des fichiers : chaque photo supprimée (par un utilisateur, un admin,
--     la purge des signalements réparés, la suppression d'un compte…) est mise dans une file
--     d'attente, vidée toutes les 15 min par la fonction « purge-photos » (API Storage).
--     Supprimer une ligne de storage.objects en SQL ne supprime PAS le fichier (il resterait orphelin).
-- =====================================================================

-- ---------- 1) Bucket privé + lecture signée ----------
update storage.buckets set public = false where id = 'report-photos';

drop policy if exists photos_select on storage.objects;
create policy photos_select_auth on storage.objects for select to authenticated
  using (bucket_id = 'report-photos' and (
        (storage.foldername(name))[1] = (select auth.uid())::text
     or (select private.is_admin())
     or exists (select 1 from public.report_photos p where p.path = name)));   -- la table filtre déjà selon l'appelant (RLS)
create policy photos_select_anon on storage.objects for select to anon
  using (bucket_id = 'report-photos' and exists (select 1 from public.report_photos p where p.path = name));  -- photos validées seulement

-- ---------- 2) File d'attente des fichiers à supprimer ----------
create table public.photo_trash (
  path      text primary key check (path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'),
  queued_at timestamptz not null default now()
);
alter table public.photo_trash enable row level security;      -- aucune politique : invisible depuis l'API publique
revoke all on public.photo_trash from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, delete on public.photo_trash to service_role;   -- utilisé uniquement par la fonction serveur
  end if;
end $$;

create function private.queue_photo_file() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.photo_trash (path) values (old.path) on conflict do nothing;
  return old;
end $$;
revoke all on function private.queue_photo_file() from public, anon, authenticated;
create trigger report_photos_queue_file after delete on public.report_photos
  for each row execute function private.queue_photo_file();

-- La purge ne touche plus à storage.objects : les lignes report_photos supprimées (en cascade) alimentent la file.
create or replace function private.purge_resolved_reports() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  with gone as (
    delete from public.reports where status = 'resolved' and resolved_at < now() - interval '24 hours' returning id
  ) select count(*) into n from gone;
  return n;
end $$;
revoke all on function private.purge_resolved_reports() from public, anon, authenticated;

-- Photos déjà supprimées avant cette migration mais dont le fichier traîne encore : mises en file aussi.
insert into public.photo_trash (path)
select o.name from storage.objects o
where o.bucket_id = 'report-photos'
  and o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
  and not exists (select 1 from public.report_photos p where p.path = o.name)
on conflict do nothing;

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

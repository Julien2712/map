-- Le contrôle « 4 photos maximum » ne doit pas révéler combien de photos a le signalement d'un autre :
-- on ne compte que pour l'auteur du signalement (ou un admin) ; les autres sont refusés par la politique d'accès.
create or replace function private.report_photos_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then return new; end if;
  if not (private.owns_report(new.report_id) or private.is_admin()) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if (select count(*) from public.report_photos where report_id = new.report_id) >= 4 then
    raise exception 'Quatre photos maximum par signalement' using errcode = 'P0001';
  end if;
  new.created_at := now();
  if private.is_admin() then new.approved := true; return new; end if;
  new.approved := false;
  if split_part(new.path, '/', 1) <> uid::text then
    raise exception 'Photo invalide' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.report_photos_before_insert() from public, anon, authenticated;

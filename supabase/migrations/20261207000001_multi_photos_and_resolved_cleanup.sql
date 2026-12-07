-- =====================================================================
--  1) Jusqu'à 4 photos par signalement (chacune validée séparément par un admin)
--  2) Un signalement « réparé » est supprimé automatiquement 24 h plus tard
--     (il reste restaurable par un admin pendant ce délai : « Rouvrir » annule la suppression)
-- =====================================================================

-- ---------- Photos multiples ----------
alter table public.report_photos add column id uuid not null default gen_random_uuid();
alter table public.report_photos drop constraint report_photos_pkey;
alter table public.report_photos add primary key (id);
create index report_photos_report_idx on public.report_photos (report_id);
create unique index report_photos_path_uq on public.report_photos (path);

create or replace function private.report_photos_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if (select count(*) from public.report_photos where report_id = new.report_id) >= 4 then
    raise exception 'Quatre photos maximum par signalement' using errcode = 'P0001';
  end if;
  if uid is null then return new; end if;
  new.created_at := now();
  if private.is_admin() then new.approved := true; return new; end if;
  new.approved := false;
  if split_part(new.path, '/', 1) <> uid::text then
    raise exception 'Photo invalide' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.report_photos_before_insert() from public, anon, authenticated;

-- ---------- Date de réparation + purge à 24 h ----------
alter table public.reports add column resolved_at timestamptz;
update public.reports set resolved_at = coalesce(updated_at, now()) where status = 'resolved';
grant select (resolved_at) on public.reports to anon, authenticated;

create function private.reports_resolved_at() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'resolved' and old.status <> 'resolved' then new.resolved_at := now();
  elsif new.status <> 'resolved' then new.resolved_at := null;
  else new.resolved_at := old.resolved_at; end if;
  return new;
end $$;
revoke all on function private.reports_resolved_at() from public, anon, authenticated;
create trigger reports_resolved_at before update of status on public.reports
  for each row execute function private.reports_resolved_at();

create function private.purge_resolved_reports() returns integer
  language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  delete from storage.objects o
    using public.report_photos p, public.reports r
    where o.bucket_id = 'report-photos' and o.name = p.path and r.id = p.report_id
      and r.status = 'resolved' and r.resolved_at < now() - interval '24 hours';
  with gone as (
    delete from public.reports where status = 'resolved' and resolved_at < now() - interval '24 hours' returning id
  ) select count(*) into n from gone;
  return n;
end $$;
revoke all on function private.purge_resolved_reports() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('purge-resolved-reports', '*/15 * * * *', 'select private.purge_resolved_reports()');
  end if;
end $$;

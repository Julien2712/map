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

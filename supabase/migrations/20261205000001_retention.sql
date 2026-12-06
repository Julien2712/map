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

-- Contrôle de sécurité en lecture seule : à coller dans Supabase > SQL Editor (ne modifie rien).
-- 1) Toutes les tables publiques doivent avoir rls = true
select c.relname as table, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind='r' order by 1;
-- 2) Droits d'anon : attendu = SELECT sur reports et report_photos uniquement
select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as droits
from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','public') group by 1,2 order by 2;
-- 3) Fonctions exécutables par anon : attendu = nearby_reports uniquement
select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','private') and has_function_privilege('anon', p.oid, 'execute') order by 1;
-- 4) Fonctions SECURITY DEFINER sans search_path figé : attendu = aucune ligne
select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','private') and p.prosecdef and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'));
-- 5) Bucket photos : attendu = public FALSE (photos privées), 400000 octets, image/jpeg
-- 5b) Table photo_trash : attendu = rls true et aucun droit pour anon/authenticated (voir requête 2 : elle ne doit pas apparaître)
select id, public, file_size_limit, allowed_mime_types from storage.buckets;
-- 6) Comptes administrateurs : attendu = toi et ton père uniquement
select u.email, p.role from public.profiles p join auth.users u on u.id = p.id where p.role = 'admin';

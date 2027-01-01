-- CONTRÔLE DE SÉCURITÉ. Lecture seule : ce fichier ne change rien et ne supprime rien.
-- À copier en entier dans Supabase > SQL Editor, puis Run. Chaque ligne du résultat doit être « OK ».
with c(n, controle, souci) as (
  select 1, 'Toutes les tables sont protégées',
    (select string_agg(c.relname, ', ') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity)
  union all select 2, 'Sans compte, aucune table n''est accessible',
    (select string_agg(distinct c.relname, ', ') from pg_class c cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p(x)
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege('anon', c.oid, p.x))
  union all select 3, 'Sans compte, aucune fonction n''est utilisable',
    (select string_agg(p.proname, ', ') from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'))
  union all select 4, 'Aucune règle n''est ouverte aux visiteurs',
    (select string_agg(tablename || ' / ' || policyname, ', ') from pg_policies where schemaname in ('public', 'storage') and ('anon' = any (roles) or 'public' = any (roles)))
  union all select 5, 'Un compte ne peut pas vider une table',
    (select string_agg(c.relname, ', ') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and has_table_privilege('authenticated', c.oid, 'truncate'))
  union all select 6, 'Les fonctions sensibles sont verrouillées',
    (select string_agg(p.proname, ', ') from pg_proc p where p.pronamespace::regnamespace::text in ('public', 'private') and p.prosecdef
      and coalesce(array_to_string(p.proconfig, ','), '') not like '%search_path=%'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'))
  union all select 7, 'Les photos et les documents sont privés et limités en taille',
    (select string_agg(id, ', ') from storage.buckets where public or file_size_limit is null or allowed_mime_types is null)
  union all select 8, 'Les deux espaces de fichiers existent',
    (select case when count(*) = 2 then null else 'manquant' end from storage.buckets where id in ('report-photos', 'report-docs'))
  union all select 9, 'Le type « Sécurité » est activé',
    (select case when count(*) = 1 then null else 'lance SQL-type-securite.txt' end from pg_constraint where conname = 'reports_category_check' and pg_get_constraintdef(oid) like '%securite%')
  union all select 10, 'Il y a au moins un administrateur, avec une adresse confirmée',
    (select case when count(*) >= 1 then null else 'aucun' end from public.profiles p join auth.users u on u.id = p.id where p.role = 'admin' and u.email_confirmed_at is not null)
)
select n as "n°", controle as "contrôle", case when souci is null then 'OK' else 'À CORRIGER : ' || souci end as "résultat" from c
union all
select 11, 'À vérifier toi-même : les administrateurs', coalesce((select string_agg(coalesce(u.email, 'sans adresse'), ', ') from public.profiles p join auth.users u on u.id = p.id where p.role = 'admin'), 'aucun')
union all
select 12, 'À vérifier toi-même : les invités qui voient les infos sensibles', coalesce((select string_agg(email, ', ') from public.members where sensitive), 'aucun')
order by 1;

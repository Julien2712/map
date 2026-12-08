-- Durcissement (défense en profondeur) : les fonctions internes du schéma « private » (déclencheurs et
-- recalcul des votes) n'ont à être appelables par personne : elles ne sont lancées que par les déclencheurs.
-- (Elles n'étaient déjà pas joignables : le schéma « private » n'est pas exposé par l'API et « anon » n'y a pas accès.)
-- On garde EXECUTE pour les fonctions utilisées par les règles d'accès (is_admin, owns_report, …).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and (p.prorettype = 'trigger'::regtype or p.proname = 'refresh_votes')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

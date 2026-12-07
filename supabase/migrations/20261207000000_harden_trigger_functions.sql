-- Durcissement : les fonctions de déclencheur (triggers) n'ont pas à être appelables par les clients.
-- Postgres donne EXECUTE à tout le monde par défaut ; on le retire. Les triggers continuent de fonctionner
-- (le droit EXECUTE n'est vérifié qu'à la création du trigger, pas à son déclenchement).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

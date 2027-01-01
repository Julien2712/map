-- À COPIER EN ENTIER dans Supabase > SQL Editor, puis Run. Résultat attendu : « Success. No rows returned ».
-- Nouveau type « Sécurité » dans l'onglet voirie et propreté. Peut être relancé sans risque.
alter table public.reports drop constraint if exists reports_category_check;
alter table public.reports add constraint reports_category_check check (
     (domain = 'voirie' and category in ('voirie', 'eclairage', 'proprete', 'mobilier', 'nature', 'securite', 'autre'))
  or (domain = 'muni'   and category in ('scolaire', 'sport', 'culture', 'administratif', 'social', 'autre'))
  or (domain = 'prive'  and category in ('urbanisme', 'peril', 'salubrite', 'environnement', 'abandon', 'autre'))
  or (domain = 'verrue' and category in ('urbaine', 'industrielle'))
  or (domain = 'local'  and category in ('occupe', 'vacant', 'depart', 'travaux', 'inconnu'))
  or (domain = 'orient' and category in ('douces', 'coulee', 'chaleur', 'telecom', 'reseaux', 'autre'))
  or (domain in ('projet_muni', 'projet_ccdp', 'projet_cdg45', 'projet_region', 'projet_etat', 'projet_prive')
      and category in ('amenagement', 'construction', 'renovation', 'reseaux', 'etude', 'autre')));

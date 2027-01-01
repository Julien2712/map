# Pithiviers d'un coup d'œil

La carte partagée de Pithiviers (OpenStreetMap) : voirie et propreté, bâtiments municipaux et privés, verrues, locaux commerciaux, projets, grandes orientations. Site statique (JavaScript simple, Leaflet) et base Supabase.

- Accès réservé aux personnes invitées, avec des droits par onglet (rien, lecture, modification). Les infos sensibles (propriétaires, loyers, estimations, procédures) sont dans une table à part et demandent une autorisation de plus.
- Tous les droits sont vérifiés par la base (RLS Postgres). Sans compte invité, elle ne renvoie rien.
- Autres protections : rejet de `<` `>` et des caractères invisibles, échappement systématique, CSP stricte, photos et documents privés (liens temporaires).

## Lancer en local
`python -m http.server 8000` puis http://localhost:8000. Sans Supabase configuré, le site utilise un mode local (données dans le navigateur). Administrateur de test : `admin@local.test`, n'importe quel mot de passe.

## Brancher Supabase
1. Créer un projet (région UE) et appliquer `supabase/migrations/*.sql` dans l'ordre. `supabase/A-LANCER.sql` contient la dernière mise à jour, à coller dans SQL Editor.
2. Authentication : confirmation par e-mail, mot de passe de 10 caractères minimum, Site URL et Redirect URLs. Les sessions anonymes ne servent plus : les désactiver.
3. Mettre `SUPABASE_URL` et la clé *publishable* dans `assets/js/config.js` (jamais la clé secrète).
4. Premier administrateur : créer son compte, puis en SQL `update public.profiles set role='admin' where id = '<uuid>';`.

## Tests
`supabase/tests/security.test.js` (règles d'origine) et `supabase/tests/access.test.js` (accès sur invitation), avec un Postgres embarqué.

## Avant mise en ligne
Compléter les champs surlignés dans `legal/*.html` et les faire relire.

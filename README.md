# Pithiviers · Signalements

Carte citoyenne (OpenStreetMap) pour signaler les dégradations de l'espace public à Pithiviers : trottoirs, éclairage, propreté, mobilier, espaces verts.

- Tout le monde peut signaler et voter (👍 toujours dégradé / 👎 réparé ou faux), sans compte. Compte facultatif. Les admins gèrent tout.
- Pas de validation préalable ; indice de confiance façon Waze ; détection de doublons (35 m) ; auto-masquage après 3 signalements d'abus ; auto-réparé par les votes.
- Sécurité : RLS Postgres, limites anti-spam, rejet de `<` `>` et caractères invisibles, échappement systématique côté page, CSP stricte, aucune ressource tierce hormis les tuiles OSM.

## Lancer en local
`python -m http.server 8000` puis http://localhost:8000. Sans Supabase configuré, le site utilise un mode local (données dans le navigateur). Connexion admin de test : `admin@local.test` (n'importe quel mot de passe).

## Brancher Supabase
1. Créer un projet (région UE). Appliquer `supabase/migrations/*.sql` dans l'ordre, puis éventuellement `supabase/seed.sql`.
2. Dashboard → Authentication : activer **Anonymous sign-ins**, confirmation e-mail, mot de passe min. 10 + protection mots de passe compromis, renseigner Site URL et Redirect URLs (idéalement CAPTCHA Turnstile).
3. Renseigner `SUPABASE_URL` et la clé *publishable* dans `assets/js/config.js` (jamais la clé service_role) et resserrer `connect-src` du CSP sur l'URL exacte.
4. Premier admin : s'inscrire sur le site, puis en SQL : `update public.profiles set role='admin' where id = '<uuid>';`.

## Tests
`supabase/tests/security.test.js` (Postgres embarqué, 70 vérifications des règles de sécurité).

## Avant mise en ligne
Compléter les champs surlignés dans `legal/*.html` (éditeur, contact, hébergeur) et faire relire par un juriste. `_headers` convient à Cloudflare Pages / Netlify.

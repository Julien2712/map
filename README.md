# Pithiviers · Signalements

Carte citoyenne (OpenStreetMap) pour signaler les dégradations de l'espace public à Pithiviers : trottoirs, éclairage, propreté, mobilier, espaces verts.

- Tout le monde peut signaler et voter (👍 toujours dégradé / 👎 réparé ou faux), sans compte. Compte facultatif. Les admins gèrent tout.
- Pas de validation préalable ; indice de confiance façon Waze ; détection de doublons (35 m) ; auto-masquage après 3 signalements d'abus ; auto-réparé par les votes.
- Photos facultatives (réduites et nettoyées de leurs métadonnées dans le navigateur), visibles du public seulement après validation par un admin (panneau admin, « Photos à valider »).
- Regroupement des pastilles au dézoom, aide en 3 écrans au premier lancement, installable sur l'écran d'accueil (PWA), statistiques et export CSV pour l'admin.
- Sécurité : RLS Postgres, limites anti-spam, rejet de `<` `>` et caractères invisibles, échappement systématique côté page, CSP stricte, aucune ressource tierce hormis les tuiles OSM.

## Lancer en local
`python -m http.server 8000` puis http://localhost:8000. Sans Supabase configuré, le site utilise un mode local (données dans le navigateur). Connexion admin de test : `admin@local.test` (n'importe quel mot de passe).

## Brancher Supabase
1. Créer un projet (région UE). Appliquer `supabase/migrations/*.sql` dans l'ordre, puis éventuellement `supabase/seed.sql`.
2. Dashboard → Authentication : activer **Anonymous sign-ins**, confirmation e-mail, mot de passe min. 10 + protection mots de passe compromis, renseigner Site URL et Redirect URLs (idéalement CAPTCHA Turnstile).
3. Anti-robot (recommandé) : créer un widget sur dash.cloudflare.com > Turnstile, puis Supabase > Authentication > Attack Protection > activer CAPTCHA (fournisseur Turnstile, clé secrète) et mettre la clé de **site** dans `TURNSTILE_SITEKEY` (config.js). La session anonyme n'est créée qu'à la première action, avec un jeton Turnstile.
4. Renseigner `SUPABASE_URL` et la clé *publishable* dans `assets/js/config.js` (jamais la clé service_role) et resserrer `connect-src` du CSP sur l'URL exacte.
5. Premier admin : s'inscrire sur le site, puis en SQL : `update public.profiles set role='admin' where id = '<uuid>';`.

## Tests
`supabase/tests/security.test.js` (Postgres embarqué, 96 vérifications des règles de sécurité).

## Avant mise en ligne
Compléter les champs surlignés dans `legal/*.html` (éditeur, contact, hébergeur) et faire relire par un juriste. `_headers` convient à Cloudflare Pages / Netlify.

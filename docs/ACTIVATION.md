# Mise en route : e-mails à codes, anti-robot Turnstile

## A. Réglages Supabase pour les codes par e-mail (changer de mot de passe / d'e-mail)
Dans le tableau de bord Supabase :
1. **Authentication > Emails > Templates > Magic link** : objet `Ton code de vérification · Pithiviers d'un coup d'œil`, corps = contenu de `supabase/emails/code.html`.
2. **Change email address** : recolle `supabase/emails/change-email.html`, et **Confirm sign up** : `supabase/emails/confirm-signup.html`. Ces deux-là contiennent seulement un code, sans lien : c'est voulu, pour la sécurité.
3. **Authentication > Sign In / Providers > Email** : « Confirm email » activé, **« Secure email change » désactivé**.
4. Réglage du code : dans Sign In / Providers > Email, mets **Email OTP expiration = 1800** (30 minutes) et **Email OTP length = 6**.
5. Test : se connecter, Mon compte > Changer mon mot de passe, vérifier que l'e-mail arrive avec un code à 6 chiffres.

## B. Cloudflare Turnstile (anti-robot gratuit)
1. Crée un compte sur <https://dash.cloudflare.com>, puis menu **Turnstile > Add widget**.
2. Nom : « Pithiviers d'un coup d'œil ». Domaines : `julien2712.github.io` (adresse actuelle), `localhost` pour tester, et plus tard ton vrai domaine. Mode : **Managed**.
3. Cloudflare te donne deux clés :
   - la **clé de site** (Site key) : publique, elle va dans `assets/js/config.js` à la ligne `TURNSTILE_SITEKEY: '…'` ;
   - la **clé secrète** (Secret key) : **à ne jamais mettre dans le code ni dans un message**, elle va seulement dans Supabase (étape 4).
4. Dans Supabase : **Authentication > Attack Protection** (ou « Bot and Abuse Protection ») > active **Enable CAPTCHA protection**, fournisseur **Cloudflare Turnstile**, colle la clé secrète, enregistre.
5. Mets la clé de site dans `config.js`, enregistre, puis `git commit` et `git push`.
6. Test : fais un signalement en navigation privée. Si ça fonctionne, c'est bon. Si tu vois « captcha verification process failed », vérifie que le domaine est bien dans la liste du widget.

Important : active le côté Supabase **et** la clé de site en même temps. Si l'un des deux manque, plus personne ne peut se connecter.

## D. Photos privées + suppression réelle des fichiers (à faire dans cet ordre)

Les photos ne sont plus publiques : elles s'affichent par des liens temporaires (2 h) accordés par Supabase seulement si tu as le droit de les voir. Et quand une photo disparaît (réparé purgé, refus, suppression, compte effacé), son fichier est vraiment supprimé.

1. **SQL Editor** : colle et lance `supabase/migrations/20261208000000_private_photos_and_file_purge.sql`.
2. **Edge Functions → Deploy a new function → Via Editor** : nom `purge-photos`, colle le contenu de `supabase/functions/purge-photos/index.ts`.
   Dans les réglages de la fonction, **désactive « Verify JWT »** (elle n'accepte aucune donnée : elle vide seulement la file des photos déjà supprimées). Clique sur Deploy.
3. **SQL Editor** : lance `supabase/schedule-photo-purge.sql` (active `pg_net` et planifie l'appel toutes les 15 min).
4. Vérifie : `select count(*) from public.photo_trash;` puis, après 15 min, la valeur doit retomber à 0. Test immédiat possible : Edge Functions → purge-photos → Test.

À savoir : aucune clé secrète n'est à copier. Supabase donne lui-même sa clé de service à la fonction.

## C. Rappels de sécurité
- La clé `sb_secret_…` partagée plus tôt en discussion doit être **régénérée** (Supabase > Project Settings > API Keys) : elle ne doit jamais apparaître dans le dépôt.
- Premier administrateur : après création et confirmation du compte, exécute la requête SQL d'admin déjà fournie dans le SQL Editor.

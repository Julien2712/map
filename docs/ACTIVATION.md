# Mise en route : e-mails à codes, anti-robot Turnstile

## A. Réglages Supabase pour les codes par e-mail (changer de mot de passe / d'e-mail)
Dans le tableau de bord Supabase :
1. **Authentication > Emails > Templates > Magic link** : objet `Ton code de vérification · Pithiviers Signalements`, corps = contenu de `supabase/emails/code.html`.
2. **Change email address** : recolle `supabase/emails/change-email.html` (il affiche maintenant le code en plus du bouton).
3. **Authentication > Sign In / Providers > Email** : « Confirm email » activé, **« Secure email change » désactivé**.
4. Réglage du code : dans Sign In / Providers > Email, mets **Email OTP expiration = 1800** (30 minutes) et **Email OTP length = 6**.
5. Test : se connecter, Mon compte > Changer mon mot de passe, vérifier que l'e-mail arrive avec un code à 6 chiffres.

## B. Cloudflare Turnstile (anti-robot gratuit)
1. Crée un compte sur <https://dash.cloudflare.com>, puis menu **Turnstile > Add widget**.
2. Nom : « Pithiviers Signalements ». Domaines : ton futur domaine, plus `localhost` pour tester. Mode : **Managed**.
3. Cloudflare te donne deux clés :
   - la **clé de site** (Site key) : publique, elle va dans `assets/js/config.js` à la ligne `TURNSTILE_SITEKEY: '…'` ;
   - la **clé secrète** (Secret key) : **à ne jamais mettre dans le code ni dans un message**, elle va seulement dans Supabase (étape 4).
4. Dans Supabase : **Authentication > Attack Protection** (ou « Bot and Abuse Protection ») > active **Enable CAPTCHA protection**, fournisseur **Cloudflare Turnstile**, colle la clé secrète, enregistre.
5. Mets la clé de site dans `config.js`, enregistre, puis `git commit` et `git push`.
6. Test : fais un signalement en navigation privée. Si ça fonctionne, c'est bon. Si tu vois « captcha verification process failed », vérifie que le domaine est bien dans la liste du widget.

Important : active le côté Supabase **et** la clé de site en même temps. Si l'un des deux manque, les signalements anonymes échouent.

## C. Rappels de sécurité
- La clé `sb_secret_…` partagée plus tôt en discussion doit être **régénérée** (Supabase > Project Settings > API Keys) : elle ne doit jamais apparaître dans le dépôt.
- Premier administrateur : après création et confirmation du compte, exécute la requête SQL d'admin déjà fournie dans le SQL Editor.

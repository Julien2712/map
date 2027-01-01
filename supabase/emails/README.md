# Modèles d'e-mails (Supabase Auth)

Dans Supabase : **Authentication > Emails > Templates**. Pour chaque modèle, colle le **sujet** puis le contenu du fichier HTML dans « Message body » et enregistre.

| Modèle Supabase | Fichier | Sujet |
|---|---|---|
| Confirm sign up | `confirm-signup.html` | Confirme ton adresse e-mail · Pithiviers d'un coup d'œil |
| Change email address | `change-email.html` | Confirme ton adresse e-mail · Pithiviers d'un coup d'œil |
| Magic link | `code.html` | Ton code de vérification · Pithiviers d'un coup d'œil |
| Reset password | `reset-password.html` | Nouveau mot de passe · Pithiviers d'un coup d'œil |

**Important pour la sécurité** : « Confirm sign up » et « Change email address » contiennent seulement un code, pas de lien. Avec un lien, quelqu'un pourrait commencer une inscription avec l'adresse d'un invité et attendre qu'il clique pour activer le compte. Remplace donc bien les modèles d'origine de Supabase.
Les e-mails partent de `noreply@mail.app.supabase.io` (limité à quelques e-mails par heure) : pour un envoi fiable en production, configurer un SMTP dédié dans Authentication > Emails > SMTP Settings.

## Codes de confirmation (changer d'e-mail / de mot de passe)
Le site envoie un **code à 6 chiffres** (modèle « Magic link », fichier `code.html`) puis, pour un changement d'adresse, un second code sur la nouvelle adresse (modèle « Change email address », qui affiche aussi le code).
Réglages à vérifier dans Supabase : **Authentication > Sign In / Providers > Email** : « Confirm email » activé, **« Secure email change » désactivé** (sinon un 2ᵉ code est exigé sur l'ancienne adresse), longueur du code (OTP) 6.

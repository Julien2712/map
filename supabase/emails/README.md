# Modèles d'e-mails (Supabase Auth)

Dans Supabase : **Authentication > Emails > Templates**. Pour chaque modèle, colle le **sujet** puis le contenu du fichier HTML dans « Message body » et enregistre.

| Modèle Supabase | Fichier | Sujet |
|---|---|---|
| Confirm sign up | `confirm-signup.html` | Confirme ton adresse e-mail · Pithiviers Signalements |
| Change email address | `change-email.html` | Confirme ton adresse e-mail · Pithiviers Signalements |
| Reset password | `reset-password.html` | Nouveau mot de passe · Pithiviers Signalements |

Le modèle « Change email address » est celui qui part quand un visiteur anonyme crée son compte (c'est le cas le plus courant sur ce site).
Les e-mails partent de `noreply@mail.app.supabase.io` (limité à quelques e-mails par heure) : pour un envoi fiable en production, configurer un SMTP dédié dans Authentication > Emails > SMTP Settings.

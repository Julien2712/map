# Feuille de route

## 1. Base de données (Supabase suggéré)
Table `events` : `id uuid`, `title`, `category`, `date`, `time`, `place`, `description`,
`lat`, `lng`, `status` (`pending` / `approved`), `created_at`.

- Remplacer `load()` / `save()` dans `assets/js/store.js` par des appels à l'API.
- Lecture publique limitée aux événements `approved` (Row Level Security).
- Insertion publique uniquement avec `status = 'pending'`.

## 2. Vraie authentification
- Supprimer `ADMIN_HASH` de `config.js` et la logique de `auth.js`.
- Connexion modérateur via Supabase Auth ; seuls les comptes modérateurs peuvent valider / supprimer (RLS).

## 3. Anti-spam côté serveur
- CAPTCHA (hCaptcha / Turnstile) et limite de débit sur l'insertion.

## 4. Idées
- Modification / annulation d'un événement, export iCal, lien direct vers un événement,
  vue « ce week-end », photos, organisateurs / associations.

-- À lancer UNE FOIS, après avoir déployé la fonction « purge-photos » (voir docs/ACTIVATION.md).
-- Appelle la fonction toutes les 15 minutes pour supprimer réellement les fichiers photo en file d'attente.
create extension if not exists pg_net;

select cron.schedule(
  'purge-photo-files',
  '*/15 * * * *',
  $$select net.http_post(
      url := 'https://ipimmvqrzcrenptanoks.supabase.co/functions/v1/purge-photos',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := '{}'::jsonb
  )$$
);

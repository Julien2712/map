// Supprime réellement les fichiers photo mis en file d'attente (table public.photo_trash).
// Appelée toutes les 15 min par pg_cron. Elle ne prend AUCUNE donnée en entrée : elle ne fait
// que vider la file des photos déjà supprimées en base, donc l'appeler est sans danger.
// La clé de service est fournie par Supabase à la fonction (jamais dans le code ni dans le navigateur).
import { createClient } from 'npm:@supabase/supabase-js@2';

const PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  // Nouvelles clés Supabase (SUPABASE_SECRET_KEYS) si elles existent, sinon l'ancienne : Supabase retire les anciennes clés courant 2027.
  let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try { const all = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}'); key = all.default ?? (Object.values(all)[0] as string) ?? key; } catch { /* on garde l'ancienne */ }
  if (!key) return json({ error: 'cle' }, 500);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, key, { auth: { persistSession: false } });

  const q = await sb.from('photo_trash').select('path').order('queued_at').limit(200);
  if (q.error) return json({ error: 'lecture' }, 500);
  const paths = (q.data ?? []).map((x: { path: string }) => x.path).filter((p: string) => PATH.test(p));
  if (!paths.length) return json({ removed: 0 });

  const rm = await sb.storage.from('report-photos').remove(paths);     // supprime fichier ET ligne storage.objects
  if (rm.error) return json({ error: 'suppression' }, 500);
  const del = await sb.from('photo_trash').delete().in('path', paths);
  if (del.error) return json({ error: 'file' }, 500);
  return json({ removed: paths.length });
});

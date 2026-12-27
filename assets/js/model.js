'use strict';
/* Modèle de données et validation (côté navigateur).
   Ces contrôles reflètent ceux de la base de données ; ceux de la base font foi.
   On ne fait jamais confiance non plus aux données reçues : tout passe par fromRow(). */
Pith.model = (() => {
  const { config, cats, severities, utils } = Pith;

  // Caractères de contrôle, espaces invisibles et inversions de sens de lecture (bidi) : refusés.
  const BAD = /[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤⁦-⁩﻿]/;
  const LIMITS = { title: [3, 80], place: [1, 80], description: [0, 500], address: [0, 160] };

  /* Nettoie un texte saisi. Renvoie { ok, value } ou { ok:false, error }. */
  function text(raw, field, multiline) {
    const v = String(raw == null ? '' : raw).normalize('NFC').replace(/\r\n?/g, '\n').trim();
    const [min, max] = LIMITS[field];
    if (/[<>]/.test(v)) return { ok: false, error: 'Les caractères < et > ne sont pas autorisés.' };
    if (BAD.test(v)) return { ok: false, error: 'Le texte contient des caractères non autorisés.' };
    if (!multiline && /[\n\t]/.test(v)) return { ok: false, error: 'Pas de retour à la ligne ici.' };
    if (v.length < min) return { ok: false, error: field === 'title' ? 'Donne un titre d’au moins 3 caractères.' : 'Indique le lieu.' };
    if (v.length > max) return { ok: false, error: `Maximum ${max} caractères.` };
    return { ok: true, value: v };
  }

  /* Valide le formulaire. Renvoie { error } ou { data }. */
  const own = (o, k) => (typeof k === 'string' || typeof k === 'number') && Object.prototype.hasOwnProperty.call(o, k);   // pas de « constructor », « __proto__ »…
  function validate(input) {
    const t = text(input.title, 'title');            if (!t.ok) return { error: t.error };
    const p = text(input.place, 'place');            if (!p.ok) return { error: p.error };
    const d = text(input.description, 'description', true); if (!d.ok) return { error: d.error };
    const a = text(input.address, 'address'); if (!a.ok) return { error: a.error };
    if (!own(cats, input.category)) return { error: 'Choisis un type de problème.' };
    const sev = Number(input.severity);
    if (!own(severities, sev)) return { error: 'Indique la gravité.' };
    const lat = Number(input.lat), lng = Number(input.lng);
    if (!isFinite(lat) || !isFinite(lng) || input.lat === '' || input.lat == null) return { error: 'Place le problème sur la carte (ou utilise « Ma position »).' };
    if (!config.BOUNDS.contains([lat, lng])) return { error: 'Cet endroit est en dehors de Pithiviers.' };
    return { data: { title: t.value, category: input.category, severity: sev, place: p.value, address: a.value || null, description: d.value || null, lat, lng } };
  }

  /* Adresse d'une photo, uniquement si elle respecte un format strict (jamais d'URL libre venant du serveur). */
  const PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;
  /* En ligne, les photos sont privées : l'adresse est un lien temporaire signé délivré par Supabase
     (…/object/sign/report-photos/<chemin>?token=…). On ne l'accepte que s'il vise bien ce chemin, sur notre projet. */
  function photoUrl(path, local, signed) {
    if (typeof path === 'string' && PATH.test(path) && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.SUPABASE_URL)
        && typeof signed === 'string' && signed.length < 2000 && signed.startsWith(`${config.SUPABASE_URL}/storage/v1/object/sign/report-photos/${path}?token=`)
        && /^[A-Za-z0-9._~%=&-]+$/.test(signed.slice(signed.indexOf('?') + 1)))
      return signed;
    if (typeof local === 'string' && local.length < 700000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(local)) return local;
    return '';
  }
  /* Jusqu'à 4 photos, chacune avec sa propre adresse validée et son état (validée ou non). */
  function photoList(v) {
    if (!Array.isArray(v)) return [];
    return v.slice(0, 4).map(x => x && typeof x === 'object' ? { id: utils.isUuid(x.id) ? x.id : '', url: photoUrl(x.path, x.photo, x.signed), approved: x.approved === true } : null)
      .filter(x => x && x.id && x.url);
  }

  /* Reçoit une ligne (snake_case ou camelCase) et renvoie un signalement sûr, ou null. */
  function fromRow(r) {
    if (!r || typeof r !== 'object') return null;
    const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
    const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
    const o = {
      id: r.id, title: str(r.title, 80), category: r.category, severity: Number(r.severity),
      place: str(r.place, 80), address: str(r.address, 160), description: r.description ? str(r.description, 500) : '',
      lat: Number(r.lat), lng: Number(r.lng),
      up: Math.max(0, num(r.up_count ?? r.up)), down: Math.max(0, num(r.down_count ?? r.down)),
      flags: Math.max(0, num(r.flag_count ?? r.flags)),
      status: r.status === 'resolved' || r.status === 'progress' ? r.status : 'open',
      resolvedBy: r.resolved_by === 'votes' || r.resolved_by === 'admin' ? r.resolved_by : (r.resolvedBy === 'votes' || r.resolvedBy === 'admin' ? r.resolvedBy : null),
      hidden: r.hidden === true, photos: photoList(r.photos),
      resolvedAt: r.resolved_at || r.resolvedAt ? str(r.resolved_at ?? r.resolvedAt, 40) : '',
      createdAt: str(r.created_at ?? r.createdAt, 40), updatedAt: str(r.updated_at ?? r.updatedAt, 40)
    };
    if (!utils.isUuid(o.id) || !o.title || !own(cats, o.category) || !own(severities, o.severity)) return null;
    if (!isFinite(o.lat) || !isFinite(o.lng) || !config.BOUNDS.contains([o.lat, o.lng])) return null;
    if (isNaN(new Date(o.createdAt).getTime())) o.createdAt = new Date().toISOString();
    return o;
  }

  /* Indice de confiance façon Waze : 1 = à confirmer, 2 = confirmé, 3 = très fiable. */
  function confidence(r) {
    const net = r.up - r.down;
    const level = net >= 4 && r.up >= 5 ? 3 : net >= 2 ? 2 : 1;
    return { level, label: ['', 'À confirmer', 'Confirmé', 'Très fiable'][level] };
  }

  return { validate, fromRow, confidence, text, PATH };
})();

'use strict';
/* Modèle de données et validation (côté navigateur).
   Ces contrôles reflètent ceux de la base de données ; ceux de la base font foi.
   On ne fait jamais confiance non plus aux données reçues : tout passe par fromRow(). */
Pith.model = (() => {
  const { config, domains, severities, criteria, utils } = Pith;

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
    if (!own(domains, input.domain)) return { error: 'Onglet inconnu.' };
    if (!own(domains[input.domain].cats, input.category)) return { error: 'Choisis un type.' };
    const sev = Number(input.severity);
    if (!own(severities, sev)) return { error: `Choisis : ${domains[input.domain].sevLabel.toLowerCase()}.` };
    const lat = Number(input.lat), lng = Number(input.lng);
    if (!isFinite(lat) || !isFinite(lng) || input.lat === '' || input.lat == null) return { error: 'Choisis un endroit sur la carte (ou utilise « Ma position »).' };
    if (!config.BOUNDS.contains([lat, lng])) return { error: 'Cet endroit est en dehors de Pithiviers.' };
    const g = input.geom ? geom(input.geom) : null; if (input.geom && !g) return { error: 'Le tracé sort de Pithiviers ou a trop de points : recommence-le.' };
    const pts = input.points && input.points.length ? points(input.points) : null; if (input.points && input.points.length && !pts) return { error: 'Un des repères est en dehors de Pithiviers, ou il y en a plus de 30.' };
    const sk = input.sketch && input.sketch.length ? sketch(input.sketch) : null; if (input.sketch && input.sketch.length && !sk) return { error: 'L’esquisse sort de Pithiviers ou contient trop de dessins.' };
    return { data: { domain: input.domain, icon: own(Pith.icons, input.icon) ? input.icon : null, points: pts, sketch: sk, project_id: utils.isUuid(input.project) ? input.project : null, geom: g, title: t.value, category: input.category, severity: sev, place: p.value, address: a.value || null, description: d.value || null, lat, lng } };
  }

  /* Ligne ou zone dessinée : { type: 'line' | 'area', pts: [[lat, lng], …] }, 100 points maximum. Renvoie une copie propre, ou null. */
  const okPt = p => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && config.BOUNDS.contains(p);
  const trim = p => [+p[0].toFixed(7), +p[1].toFixed(7)];
  /* Parcelles choisies : { type: 'parcels', items: [{ ref: 'AN 135', m2: 3052, pts }] }, 40 parcelles et 1500 points maximum. */
  function parcels(g) {
    if (!Array.isArray(g.items) || !g.items.length || g.items.length > 40) return null;
    let n = 0; const items = [];
    for (const i of g.items) {
      if (!i || typeof i.ref !== 'string' || !/^[0-9A-Z]{1,3} \d{1,5}$/.test(i.ref) || typeof i.m2 !== 'number' || !(i.m2 >= 0 && i.m2 <= 1e8) || !Array.isArray(i.pts) || i.pts.length < 3 || (n += i.pts.length) > 1500 || !i.pts.every(okPt)) return null;
      items.push({ ref: i.ref, m2: i.m2, pts: i.pts.map(trim) });
    }
    return { type: 'parcels', items };
  }
  function geom(g) {
    if (g && typeof g === 'object' && g.type === 'parcels') return parcels(g);
    if (!g || typeof g !== 'object' || (g.type !== 'line' && g.type !== 'area') || !Array.isArray(g.pts)) return null;
    if (g.pts.length > 100 || g.pts.length < (g.type === 'area' ? 3 : 2)) return null;
    return g.pts.every(okPt) ? { type: g.type, pts: g.pts.map(trim) } : null;
  }

  /* Repères en plus du principal : [{ p: [lat, lng], i: 'pelle' }], 30 maximum */
  function points(a) {
    if (!Array.isArray(a) || !a.length || a.length > 30) return null;
    const out = []; for (const x of a) { if (!x || !okPt(x.p)) return null; out.push({ p: trim(x.p), ...(own(Pith.icons, x.i) ? { i: x.i } : {}) }); }
    return out;
  }
  /* Esquisse : crayon, lignes, flèches, zones et textes. 80 dessins et 4000 points au maximum. */
  const SK = { pen: 2, line: 2, arrow: 2, area: 3, text: 1 };
  function sketch(a) {
    if (!Array.isArray(a) || !a.length || a.length > 80) return null; let n = 0; const out = [];
    for (const x of a) {
      if (!x || !own(SK, x.t) || typeof x.c !== 'string' || !/^#[0-9a-f]{6}$/.test(x.c) || !(x.w >= 1 && x.w <= 20) || !Array.isArray(x.pts) || x.pts.length < SK[x.t] || x.pts.length > (x.t === 'text' ? 1 : 500) || (n += x.pts.length) > 4000 || !x.pts.every(okPt)) return null;
      const o = { t: x.t, c: x.c, w: x.w, pts: x.pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]) };
      if (x.t === 'text') { const s = String(x.s || '').trim(); if (!s || s.length > 80 || /[<>\n\t]/.test(s) || BAD.test(s)) return null; o.s = s; } else if (x.d === true) o.d = true;
      out.push(o);
    }
    return out;
  }

  /* Critères d'une fiche : seules les cases prévues dans config.js sont gardées, chacune avec son format. */
  const fieldsOf = domain => (criteria[domain] || []).flatMap(g => g.fields);
  function details(domain, raw, strict) {
    const out = {}; if (!raw || typeof raw !== 'object') return strict ? { data: out } : out;
    for (const f of fieldsOf(domain)) {
      if (f.type === 'multi') { const l = own(raw, f.k) && Array.isArray(raw[f.k]) ? f.options.filter(o => raw[f.k].includes(o)) : []; if (l.length) out[f.k] = l; continue; }
      const v = own(raw, f.k) ? String(raw[f.k] ?? '').normalize('NFC').replace(/\r\n?/g, '\n').trim() : ''; if (!v) continue;
      const max = f.max || (f.type === 'area' ? 900 : 140);
      let err = '';
      if (/[<>]/.test(v) || BAD.test(v)) err = 'caractères non autorisés (< et >).';
      else if (v.length > max) err = `${max} caractères maximum.`;
      else if (f.type === 'select' && !f.options.includes(v)) err = 'choix inconnu.';
      else if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) err = 'date invalide.';
      else if (f.type === 'm2' || f.type === 'eur') {
        const n = Number((/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v) ? v.replace(/\./g, '') : v).replace(/[\s\u00a0\u202f€]|m²|m2/gi, '').replace(',', '.'));
        if (!isFinite(n) || n < 0 || n > 1e10) err = 'écris un nombre.'; else { out[f.k] = Math.round(n * 100) / 100; continue; }
      }
      if (err) { if (strict) return { error: `${f.label} : ${err}` }; continue; }
      out[f.k] = v;
    }
    return strict ? { data: out } : out;
  }
  const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  /* Valeur telle qu'on la lit : « 1 250 m² », « 12/03/2027 »… */
  function show(f, v) {
    if (f.type === 'multi') return v.join(', ');
    if (f.type === 'm2') return nf.format(v) + ' m²';
    if (f.type === 'eur') return nf.format(v) + ' €';
    if (f.type === 'date') return v.split('-').reverse().join('/');
    return String(v);
  }

  /* Documents joints */
  const DOC_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|docx|xlsx|pptx|doc|xls|ppt)$/;
  const docRow = d => d && utils.isUuid(d.id) && typeof d.path === 'string' && DOC_PATH.test(d.path)
    ? { id: d.id, path: d.path, ext: d.path.split('.').pop(), name: String(d.name || 'Document').slice(0, 120), size: Math.max(0, Number(d.size) || 0), isPublic: d.is_public === true } : null;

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
      id: r.id, domain: own(domains, r.domain) ? r.domain : 'voirie', geom: geom(r.geom), icon: own(Pith.icons, r.icon) ? r.icon : null, points: points(r.points) || [], sketch: sketch(r.sketch) || [], project: utils.isUuid(r.project_id) ? r.project_id : null, title: str(r.title, 80), category: r.category, severity: Number(r.severity),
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
    if (!utils.isUuid(o.id) || !o.title || !own(domains[o.domain].cats, o.category) || !own(severities, o.severity)) return null;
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

  /* Commentaire : texte simple, 1000 caractères maximum */
  const commentRow = c => c && utils.isUuid(c.id) && typeof c.body === 'string' ? { id: c.id, author: utils.isUuid(c.author) ? c.author : '', name: String(c.author_name || '').slice(0, 80) || 'Membre', body: c.body.slice(0, 1000), at: String(c.created_at || '') } : null;
  function comment(raw) {
    const v = String(raw || '').normalize('NFC').replace(/\r\n?/g, '\n').trim();
    if (!v) return { error: 'Écris d’abord ton commentaire.' }; if (v.length > 1000) return { error: '1000 caractères au maximum.' };
    return /[<>]/.test(v) || BAD.test(v) ? { error: 'Les caractères < et > ne sont pas autorisés.' } : { value: v };
  }

  return { points, sketch, comment, commentRow, validate, fromRow, confidence, text, PATH, geom, details, fieldsOf, show, docRow, DOC_PATH };
})();

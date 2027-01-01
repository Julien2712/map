'use strict';
/* Outils de la carte : fonds (plan, photo aérienne), cadastre, zoom, mesures, dessin d'une ligne ou d'une zone. */
Pith.geo = (() => {
  const rad = Math.PI / 180, R = 6371008.8;
  const seg = (a, b) => Pith.utils.distance(a, b);
  const length = pts => pts.reduce((s, p, i) => i ? s + seg(pts[i - 1], p) : 0, 0);
  /* Surface au sol, en m² (formule sphérique) */
  function area(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += (b[1] - a[1]) * rad * (2 + Math.sin(a[0] * rad) + Math.sin(b[0] * rad)); }
    return Math.abs(s * R * R / 2);
  }
  const n = (v, d) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });
  const fmtLen = m => m >= 1000 ? n(m / 1000, 2) + '\u00a0km' : n(m, m < 100 ? 1 : 0) + '\u00a0m';
  const fmtArea = m => m >= 10000 ? `${n(m / 10000, 2)}\u00a0ha (${n(m, 0)}\u00a0m²)` : n(m, m < 100 ? 1 : 0) + '\u00a0m²';
  /* Morceaux d'un tracé : une ligne ou une zone en a un, des parcelles en ont un chacune */
  const parts = g => g.type === 'parcels' ? g.items.map(i => i.pts) : [g.pts];
  const points = g => parts(g).flat();
  const latlngs = g => g.type === 'parcels' ? g.items.map(i => [i.pts]) : g.pts;                        // forme attendue par Leaflet
  function inside(pt, ring) {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [y, x] = ring[i], [y2, x2] = ring[j]; if ((y > pt[0]) !== (y2 > pt[0]) && pt[1] < (x2 - x) * (pt[0] - y) / (y2 - y) + x) c = !c; }
    return c;
  }
  const info = g => ({ refs: g.items.map(i => i.ref).join(', '), m2: Math.round(g.items.reduce((s, i) => s + i.m2, 0)) });
  /* Point qui représente le tracé : milieu de la ligne, ou centre de la zone */
  function center(g) {
    if (g.type === 'parcels') {
      const c = g.items.map(i => [center({ type: 'area', pts: i.pts }), area(i.pts) || 1]), t = c.reduce((s, x) => s + x[1], 0);
      return [c.reduce((s, x) => s + x[0][0] * x[1], 0) / t, c.reduce((s, x) => s + x[0][1] * x[1], 0) / t];
    }
    const p = g.pts;
    if (g.type === 'line') {
      let left = length(p) / 2;
      for (let i = 1; i < p.length; i++) { const d = seg(p[i - 1], p[i]); if (d >= left && d > 0) { const k = left / d; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k]; } left -= d; }
      return p[0];
    }
    let a = 0, y = 0, x = 0; const o = p[0];
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length], y1 = p[i][0] - o[0], x1 = p[i][1] - o[1], y2 = q[0] - o[0], x2 = q[1] - o[1], c = x1 * y2 - x2 * y1; a += c; x += (x1 + x2) * c; y += (y1 + y2) * c; }
    if (Math.abs(a) < 1e-14) return p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
    return [o[0] + y / (3 * a), o[1] + x / (3 * a)];
  }
  const refsText = g => { const r = g.items.map(i => i.ref); return r.length > 6 ? `${r.slice(0, 5).join(', ')} et ${r.length - 5} autres` : r.join(', '); };
  const describe = g => g.type === 'parcels' ? `${g.items.length > 1 ? g.items.length + ' parcelles' : 'Parcelle'} : ${refsText(g)} · ${fmtArea(info(g).m2)}` : g.type === 'line' ? `Longueur : ${fmtLen(length(g.pts))}` : `Surface : ${fmtArea(area(g.pts))} · contour : ${fmtLen(length([...g.pts, g.pts[0]]))}`;

  /* Parcelle cadastrale à un endroit (IGN, service public) : { ref: 'AN 135', surface: 3052, rings } ou null. */
  async function parcel(lat, lng) {
    const q = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=CADASTRALPARCELS.PARCELLAIRE_EXPRESS:parcelle&OUTPUTFORMAT=application/json&COUNT=1&CQL_FILTER=${encodeURIComponent(`INTERSECTS(geom,POINT(${lat.toFixed(7)} ${lng.toFixed(7)}))`)}`;
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try {
      const r = await fetch(q, { signal: c.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); if (!r.ok) throw new Error('http');
      const f = ((await r.json()).features || [])[0]; if (!f) return null;
      const p = f.properties || {}, sec = String(p.section || ''), num = String(p.numero || '');
      if (!/^[0-9A-Z]{1,3}$/.test(sec) || !/^\d{1,5}$/.test(num)) return null;
      const rings = (f.geometry && f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []).map(poly => (poly[0] || []).slice(0, 3000).map(c2 => [Number(c2[1]), Number(c2[0])]).filter(c2 => c2.every(isFinite)));
      return { ref: `${sec} ${Number(num)}`, surface: Math.max(0, Number(p.contenance) || 0), rings };
    } catch { throw new Error('Le cadastre ne répond pas, réessaie dans un instant.'); } finally { clearTimeout(t); }
  }
  /* Une parcelle prête à être enregistrée : son plus grand contour, simplifié s'il a énormément de points */
  function asItem(p) {
    let ring = [...p.rings].sort((a, b) => area(b) - area(a))[0] || [];
    const f = ring[0], l = ring[ring.length - 1]; if (ring.length > 3 && f[0] === l[0] && f[1] === l[1]) ring = ring.slice(0, -1);
    for (let tol = .15; ring.length > 120 && tol < 5; tol *= 1.6) { const k = 111320, q = Math.cos(48.17 * rad); ring = L.LineUtil.simplify(ring.map(c => L.point(c[1] * k * q, c[0] * k)), tol).map(c => [c.y / k, c.x / k / q]); }
    return ring.length >= 3 ? { ref: p.ref, m2: p.surface, pts: ring.map(c => [+c[0].toFixed(7), +c[1].toFixed(7)]) } : null;
  }

  /* ----- Plan local d'urbanisme (Géoportail de l'urbanisme, service public) ----- */
  const KIND = {                                                         // zones : couleurs habituelles des PLU
    U: ['Zone urbaine', '#d8493c'], AUC: ['Zone à urbaniser', '#e9824f'], AUS: ['Zone à urbaniser plus tard', '#efb08a'], A: ['Zone agricole', '#d9b91c'], N: ['Zone naturelle', '#4f9a38']
  };
  const RULE = {                                                         // protections et réserves, selon le code national
    '01': ['Espace boisé classé', '#1f6b2e'], '05': ['Emplacement réservé', '#2b62c4'], '18': ['Orientation d’aménagement (OAP)', '#8a3ec2'], '99': ['Trame jardin', '#5da05a'],
    '07-01': ['Patrimoine bâti à protéger', '#c22f86'], '07-02': ['Espace paysager à protéger', '#2f9270']
  };
  /* Première page de chaque zone dans le règlement écrit en vigueur. Si le règlement change de fichier, on l'ouvre simplement au début. */
  const PAGES = { file: '45252_reglement_20260305.pdf', p: { UA: 16, UC: 30, UD: 49, UE: 69, UF: 82, UI: 102, UV: 121, '1AU': 137, '1AUI': 156, '2AU': 173, A: 178, N: 197 } };
  /* Les accents manquent dans les données d'origine : on répare les noms connus. */
  const FIX = [[/^El[ée]?ment d'architecture remarquable\s*-\s*/i, ''], [/\bbti\b/g, 'bâti'], [/\bbton\b/g, 'béton'], [/Chteau/g, 'Château'], [/Collgiale/g, 'Collégiale'], [/Prieur\b/g, 'Prieuré'], [/Faades/g, 'Façades'], [/Rpublique/g, 'République'], [/\bHtel/g, 'Hôtel'], [/Marchal\b/g, 'Maréchal'], [/\bMuse\b/g, 'Musée'], [/Grgoire/g, 'Grégoire'], [/Crales/g, 'Céréales'], [/staionnement/g, 'stationnement'], [/\bN(?=\d)/g, 'n° '], [/^Espaces? Paysagers?\s+(?:à )?Prot[ée]ger\s*-\s*/i, ''], [/^ER\s*:\s*/, ''], [/^ER(?=\d)/, 'n° ']];
  const tidy = s => { let t = String(s || '').replace(/[<>]/g, '').slice(0, 160); for (const [a, b] of FIX) t = t.replace(a, b); t = t.trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
  const zoneName = s => { const t = String(s || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 8), m = /^(\d?)(au|u[a-z]?)(.*)$/i.exec(t); return m ? m[1] + m[2].toUpperCase() + m[3].toLowerCase() : t.charAt(0).toUpperCase() + t.slice(1); };
  const wfs = async (type, cql, extra = '') => {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 30000);
    try {
      const r = await fetch(`https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=wfs_du:${type}&OUTPUTFORMAT=application/json${extra}&CQL_FILTER=${encodeURIComponent(cql)}`, { signal: c.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error('http'); return (await r.json()).features || [];
    } finally { clearTimeout(t); }
  };
  const polysOf = f => { const g = f.geometry || {}, l = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : []; return l.map(p => p.map(r => r.map(c => [Number(c[1]), Number(c[0])]).filter(c => c.every(isFinite))).filter(r => r.length > 3)).filter(p => p.length); };
  let pluJob = null;
  /* Tout le PLU, chargé une seule fois quand on en a besoin : { zones, rules, docs } */
  function plu() {
    return pluJob || (pluJob = (async () => {
      const c = Pith.config.CENTER || [48.1736, 2.2513], at0 = (await wfs('zone_urba', `INTERSECTS(the_geom,POINT(${c[0]} ${c[1]}))`, '&COUNT=1'))[0], part = at0 && at0.properties.partition;
      if (!/^[A-Z0-9_]{3,40}$/.test(part || '')) throw new Error('plu');
      const [z, r] = await Promise.all([wfs('zone_urba', `partition='${part}'`, '&COUNT=3000'), wfs('prescription_surf', `partition='${part}'`, '&COUNT=3000').catch(() => [])]);
      const zones = z.map(f => { const p = f.properties, k = KIND[String(p.typezone || '').toUpperCase()] || KIND[String(p.typezone || '').charAt(0).toUpperCase()] || ['Zone', '#8a8a8a']; return { name: zoneName(p.libelle), kind: k[0], color: k[1], polys: polysOf(f) }; }).filter(x => x.polys.length);
      const rules = r.map(f => { const p = f.properties, k = RULE[p.typepsc + '-' + p.stypepsc] || RULE[p.typepsc] || ['Prescription', '#7a6a55'], l = tidy(p.libelle); return { kind: k[0], color: k[1], label: l && !k[0].toLowerCase().startsWith(l.toLowerCase()) && !/^(OAP|Trame jardin|Espace boisé|Element bâti|Espace paysager à protéger$)/i.test(l) ? l : '', polys: polysOf(f) }; }).filter(x => x.polys.length);
      const p = at0.properties, ok = /^[0-9a-f]{32}$/.test(p.gpu_doc_id || '') && /^[0-9A-Za-z_]{5,80}_reglement_\d{8}\.pdf$/.test(p.nomfic || ''), base = ok ? `https://data.geopf.fr/annexes/gpu/documents/${part}/${p.gpu_doc_id}/` : '';
      const docs = ok ? { file: p.nomfic, rules: base + p.nomfic, plan: base + p.nomfic.replace('_reglement_', '_reglement_graphique_'), oap: base + p.nomfic.replace('_reglement_', '_orientations_amenagement_') } : null;
      if (!zones.length) throw new Error('plu'); return { zones, rules, docs };
    })().catch(() => { pluJob = null; throw new Error('Le PLU ne répond pas, réessaie dans un instant.'); }));
  }
  const inPolys = (pt, polys) => polys.some(p => inside(pt, p[0]) && !p.slice(1).some(h => inside(pt, h)));
  const pluAt = (d, lat, lng) => ({ zone: d.zones.find(z => inPolys([lat, lng], z.polys)) || null, rules: d.rules.filter(r => inPolys([lat, lng], r.polys)) });
  /* Lien vers le règlement, à la page de la zone quand on la connaît */
  function ruleLink(d, name) {
    if (!d.docs) return null; const u = name.toUpperCase(), k = d.docs.file === PAGES.file ? Object.keys(PAGES.p).sort((a, b) => b.length - a.length).find(x => u.startsWith(x)) : null;
    return { url: d.docs.rules + (k ? '#page=' + PAGES.p[k] : ''), page: k ? PAGES.p[k] : 0, chapter: k === '1AUI' ? '1AUi' : k || '' };
  }
  return { length, area, fmtLen, fmtArea, center, describe, parcel, parts, points, latlngs, inside, info, asItem, plu, pluAt, ruleLink, KIND, RULE };
})();

Pith.mapTools = map => {
  const { utils, config, geo } = Pith, { $, toast } = utils;
  const MAXZ = map.getMaxZoom(), KEY = 'pith_map';
  const ign = (layer, style, fmt) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${style}&FORMAT=${fmt}&TILEMATRIXSET=PM_0_19&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
  const IGN = '© <a href="https://www.ign.fr/" target="_blank" rel="noopener noreferrer">IGN</a>';
  const SRC = {
    plan: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', opt: { className: 'base-plan', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>' } },
    photo: { url: ign('ORTHOIMAGERY.ORTHOPHOTOS', 'normal', 'image/jpeg'), opt: { className: 'base-photo', attribution: IGN } },
    cadastre: { url: ign('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'PCI%20vecteur', 'image/png'), opt: { className: 'over-cadastre', attribution: 'Cadastre DGFiP', minZoom: 15, zIndex: 5 } }
  };
  /* Au-delà de 19, il n'existe pas d'image plus précise : celles de 19 sont agrandies (aucune requête en plus). */
  const lay = {}; for (const k in SRC) lay[k] = L.tileLayer(SRC[k].url, { maxNativeZoom: 19, maxZoom: MAXZ, ...SRC[k].opt });
  let st; try { st = JSON.parse(utils.safeGet(localStorage, KEY) || '{}') || {}; } catch { st = {}; }
  st = { base: st.base === 'photo' ? 'photo' : 'plan', cadastre: st.cadastre === true, plu: st.plu === true, shapes: st.shapes === true };

  /* ----- Barre d'outils ----- */
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const BTN = [
    ['in', 'Zoomer', '<path d="M12 5v14M5 12h14"/>'], ['out', 'Dézoomer', '<path d="M5 12h14"/>'],
    ['layers', 'Fond de carte, cadastre et PLU', '<path d="M12 3.500l8.500 4.500-8.500 4.500L3.500 8z"/><path d="M3.500 12l8.500 4.500 8.500-4.500M3.500 16l8.500 4.500 8.500-4.500"/>'],
    ['line', 'Mesurer une distance', '<path d="M3.500 15.500l12-12 5 5-12 12z"/><path d="M7 12l2 2M10 9l2.500 2.500M13 6l2 2"/>'],
    ['area', 'Mesurer une surface', '<path d="M5 7l9-2.500 5.500 6L16 19H6.500z"/><circle cx="5" cy="7" r="1.400"/><circle cx="14" cy="4.500" r="1.400"/><circle cx="19.500" cy="10.500" r="1.400"/><circle cx="16" cy="19" r="1.400"/><circle cx="6.500" cy="19" r="1.400"/>']
  ];
  const box = document.createElement('div'); box.className = 'maptools';
  box.innerHTML = `<div class="mt-pop" id="layerPop" role="group" aria-label="Fond de carte" hidden>
      <b>Fond de carte</b>
      <div class="mt-seg"><button type="button" data-base="plan">Plan</button><button type="button" data-base="photo">Photo aérienne</button></div>
      <label class="mt-check"><input type="checkbox" id="shapeToggle"> <span>Tous les tracés<small>Sinon, une zone ou un dessin s’affiche quand on touche son repère</small></span></label>
      <label class="mt-check"><input type="checkbox" id="cadToggle"> <span>Cadastre<small>Limites et numéros des parcelles</small></span></label>
      <p class="hint" id="cadHint" hidden>Zoome encore un peu pour voir les parcelles.</p>
      <p class="hint" id="cadTip" hidden>Touche une parcelle pour voir son numéro et sa surface.</p>
      <label class="mt-check"><input type="checkbox" id="pluToggle"> <span>Plan local d’urbanisme (PLU)<small>Zones, protections et emplacements réservés</small></span></label>
      <div id="pluBox" hidden><p class="hint" id="pluTip"></p><div class="plu-key" id="pluKey"></div><div class="plu-docs" id="pluDocs"></div></div></div>
    <div class="mt-bar">${BTN.map(([k, l, d]) => `<button type="button" data-tool="${k}" title="${l}" aria-label="${l}">${svg(d)}</button>`).join('')}</div>`;
  const ctl = L.control({ position: 'bottomright' }); ctl.onAdd = () => { L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box); return box; }; ctl.addTo(map);
  const q = s => box.querySelector(s), tool = k => q(`[data-tool="${k}"]`);
  function paintLayers() {
    for (const k of ['plan', 'photo']) st.base === k ? map.addLayer(lay[k]) : map.removeLayer(lay[k]);
    lay[st.base].bringToBack && lay[st.base].bringToBack();
    st.cadastre ? map.addLayer(lay.cadastre) : map.removeLayer(lay.cadastre);
    map.getContainer().classList.toggle('on-photo', st.base === 'photo');
    box.querySelectorAll('[data-base]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.base === st.base)));
    q('#shapeToggle').checked = st.shapes; q('#cadToggle').checked = st.cadastre; tool('layers').classList.toggle('on', st.cadastre || st.plu || st.shapes || st.base !== 'plan'); hints(); paintPlu();
  }
  function hints() { const z = map.getZoom(); q('#cadHint').hidden = !st.cadastre || z >= 15; q('#cadTip').hidden = !st.cadastre || z < 15; tool('in').disabled = z >= MAXZ; tool('out').disabled = z <= map.getMinZoom(); }
  const keep = () => { utils.safeSet(localStorage, KEY, JSON.stringify(st)); paintLayers(); };
  /* Calque du PLU, dessiné sous les fiches et jamais cliquable lui-même : on touche la carte pour savoir */
  map.createPane('plu').classList.add('plu-pane'); map.createPane('pluNames').classList.add('plu-names');
  const zonesL = L.layerGroup(), namesL = L.layerGroup(), pluSvg = L.svg({ pane: 'plu', padding: .3 }); let pluData = null;
  const link = (url, txt) => { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = txt; return a; };
  async function paintPlu() {
    q('#pluToggle').checked = st.plu; q('#pluBox').hidden = !st.plu;
    if (!st.plu) { map.removeLayer(zonesL); map.removeLayer(namesL); map.attributionControl.removeAttribution('PLU : Géoportail de l’urbanisme'); return; }
    if (!pluData) {
      q('#pluTip').textContent = 'Chargement du PLU…';
      let d; try { d = await geo.plu(); } catch (e) { q('#pluTip').textContent = e.message; st.plu = false; q('#pluToggle').checked = false; return toast(e.message, 'error'); }
      if (!pluData) {
        pluData = d; const opt = { pane: 'plu', renderer: pluSvg, interactive: false };
        d.zones.forEach(z => L.polygon(z.polys, { ...opt, color: z.color, weight: 1.6, fillColor: z.color, fillOpacity: .2 }).addTo(zonesL));
        d.rules.forEach(r => L.polygon(r.polys, { ...opt, color: r.color, weight: 2, dashArray: '5 4', fillColor: r.color, fillOpacity: .16 }).addTo(zonesL));
        const key = q('#pluKey'), seen = new Set(), add = (c, t, dash) => { if (seen.has(t)) return; seen.add(t); const s = document.createElement('span'), i = document.createElement('i'); i.style.borderColor = c; i.style.backgroundColor = c + '38'; if (dash) i.style.borderStyle = 'dashed'; s.append(i, t); key.append(s); };
        Object.values(geo.KIND).filter(k => d.zones.some(z => z.kind === k[0])).forEach(k => add(k[1], k[0])); Object.values(geo.RULE).filter(k => d.rules.some(r => r.kind === k[0])).forEach(k => add(k[1], k[0], true));
        if (d.docs) q('#pluDocs').append(link(d.docs.rules, 'Règlement écrit (PDF)'), link(d.docs.plan, 'Règlement graphique (PDF)'), link(d.docs.oap, 'Orientations d’aménagement (PDF)'));
      }
      q('#pluTip').textContent = 'Touche la carte pour voir la zone et ouvrir son règlement.'; fitPop();
      if (!st.plu) return;
    }
    map.addLayer(zonesL); map.addLayer(namesL); map.attributionControl.addAttribution('PLU : Géoportail de l’urbanisme'); paintNames();
  }
  /* Nom de chaque zone, seulement quand elle est assez grande à l'écran */
  function paintNames() {
    namesL.clearLayers(); if (!st.plu || !pluData || map.getZoom() < 14) return; const view = map.getBounds();
    for (const z of pluData.zones) for (const p of z.polys) {
      const b = L.latLngBounds(p[0]); if (!view.intersects(b)) continue;
      const a = map.latLngToContainerPoint(b.getNorthWest()), c = map.latLngToContainerPoint(b.getSouthEast()); if (c.x - a.x < 46 || c.y - a.y < 26) continue;
      let m = geo.center({ type: 'area', pts: p[0].slice(0, -1) }); if (!geo.inside(m, p[0]) || p.slice(1).some(h => geo.inside(m, h))) { const k = b.getCenter(); m = null; for (let i = 1; i < 8 && !m; i++) for (let j = 1; j < 8 && !m; j++) { const t = [b.getSouth() + (b.getNorth() - b.getSouth()) * ((i * 3) % 8) / 8, b.getWest() + (b.getEast() - b.getWest()) * j / 8]; if (geo.inside(t, p[0]) && !p.slice(1).some(h => geo.inside(t, h))) m = t; } m = m || [k.lat, k.lng]; }
      const s = document.createElement('span'); s.textContent = z.name; s.style.color = z.color; L.marker(m, { pane: 'pluNames', interactive: false, keyboard: false, icon: L.divIcon({ className: 'plu-name', html: s, iconSize: [60, 20] }) }).addTo(namesL);
    }
  }
  map.on('moveend', paintNames);
  /* Le panneau ne passe jamais sous les onglets : il défile s'il manque de place */
  function fitPop() { const p = q('#layerPop'); if (p.hidden) return; p.style.maxHeight = ''; const t = document.querySelector('#tabs'), top = (getComputedStyle(t).position === 'absolute' ? t : document.querySelector('.topbar')).getBoundingClientRect().bottom + 8, r = p.getBoundingClientRect(); p.style.maxHeight = Math.max(150, r.bottom - top) + 'px'; }
  const pop = on => { if (q('#layerPop').hidden === !on) return; q('#layerPop').hidden = !on; document.dispatchEvent(new CustomEvent('pith:pop', { detail: on })); if (on) { fitPop(); setTimeout(fitPop, 320); } tool('layers').setAttribute('aria-expanded', String(on)); };
  box.addEventListener('click', ev => {
    const b = ev.target.closest('[data-tool]'), s = ev.target.closest('[data-base]');
    if (s) { st.base = s.dataset.base === 'photo' ? 'photo' : 'plan'; return keep(); }
    if (!b) return;
    const k = b.dataset.tool;
    if (k === 'in') return map.zoomIn(); if (k === 'out') return map.zoomOut();
    if (k === 'layers') return pop(q('#layerPop').hidden);
    pop(false); if (job && job.measure && job.type === k) return stop(); if (job && !job.measure) return;
    start(k, { measure: true });
  });
  q('#cadToggle').addEventListener('change', ev => { st.cadastre = ev.target.checked; keep(); if (st.cadastre && map.getZoom() < 15) toast('Zoome encore un peu pour voir les parcelles.', 'info'); });
  q('#shapeToggle').addEventListener('change', ev => { st.shapes = ev.target.checked; keep(); document.dispatchEvent(new CustomEvent('pith:shapes')); });
  q('#pluToggle').addEventListener('change', ev => { st.plu = ev.target.checked; keep(); });
  map.on('zoomend', hints); map.on('mousedown', () => pop(false));

  /* ----- Dessin et mesures : on touche la carte, chaque point s'ajoute ; on peut ensuite les faire glisser -----
     opt : measure (simple mesure), pts / items (tracé existant à modifier), edit (on ne fait que bouger), done(tracé), cancel() */
  map.createPane('edit').classList.add('edit-pane');
  const draw = L.layerGroup().addTo(map), bar = $('#drawBar');
  let job = null, ghost = null, shape = null, seq = 0;
  const icon = (cls, size) => L.divIcon({ className: cls, iconSize: [size, size], html: cls === 'vx-move' ? svg('<path d="M12 3v18M3 12h18M12 3L9.500 5.500M12 3l2.500 2.500M12 21l-2.500-2.500M12 21l2.500-2.500M3 12l2.500-2.500M3 12l2.500 2.500M21 12l-2.500-2.500M21 12l-2.500 2.500"/>') : '' });
  const copy = p => p.map(x => [x[0], x[1]]);
  function start(type, opt = {}) {
    stop(); parcelOff(); seq++;
    job = { type, sel: -1, hist: [], ...opt, pts: copy(opt.pts || []), items: [...(opt.items || [])] };
    document.body.classList.add('drawing'); document.body.classList.toggle('measuring', !!opt.measure); map.doubleClickZoom.disable(); bar.hidden = false;
    if (type === 'parcels') { map.addLayer(lay.cadastre); if (map.getZoom() < 17 && !job.items.length) map.setZoom(17); } else tool(type).classList.toggle('on', !!opt.measure);
    const all = type === 'parcels' ? job.items.flatMap(i => i.pts) : job.pts;
    if (all.length) { const b = L.latLngBounds(all), z = map.getBoundsZoom(b.pad(.35)), a2 = map.latLngToContainerPoint(b.getNorthWest()), c = map.latLngToContainerPoint(b.getSouthEast()), sz = map.getSize(); if (a2.x < 40 || a2.y < 150 || c.x > sz.x - 70 || c.y > sz.y - 40 || Math.max(c.x - a2.x, c.y - a2.y) < 110) map.setView(b.getCenter(), Math.min(19, z), { animate: false }); }
    paint();
  }
  function stop() {
    if (!job) return; const wasP = job.type === 'parcels'; job = null; seq++; ghost = shape = null; draw.clearLayers(); bar.hidden = true;
    document.body.classList.remove('drawing', 'measuring'); map.doubleClickZoom.enable(); ['line', 'area'].forEach(k => tool(k).classList.remove('on')); if (wasP && !st.cadastre) map.removeLayer(lay.cadastre);
  }
  const min = () => job.type === 'area' ? 3 : 2;
  const remember = () => { job.hist.push(job.type === 'parcels' ? [...job.items] : copy(job.pts)); if (job.hist.length > 60) job.hist.shift(); };
  const geomNow = () => job.type === 'parcels' ? { type: 'parcels', items: job.items } : { type: job.type, pts: job.pts };
  const ready = () => job.type === 'parcels' ? job.items.length > 0 : job.pts.length >= min();
  function texts() {
    const p = job.pts, n = job.items.length, line = job.type === 'line';
    $('#drawTxt').textContent = job.type === 'parcels' ? (job.wait ? 'Recherche de la parcelle…' : n ? `${n > 1 ? n + ' parcelles' : '1 parcelle'} · ${geo.fmtArea(geo.info(geomNow()).m2)}` : 'Touche les parcelles à choisir')
      : !p.length ? (job.measure ? `Touche la carte pour mesurer une ${line ? 'distance' : 'surface'}` : `Touche la carte pour dessiner ${line ? 'la ligne' : 'la zone'}`)
      : p.length < min() ? `Ajoute encore ${min() - p.length > 1 ? min() - p.length + ' points' : 'un point'}` : geo.describe({ type: job.type, pts: p });
    $('#drawTip').textContent = job.type === 'parcels' ? (n ? 'Touche une autre parcelle pour l’ajouter, ou une parcelle choisie pour la retirer.' : 'Zoome si besoin pour bien voir les limites.')
      : job.sel >= 0 ? 'Point choisi : fais-le glisser, ou supprime-le.' : p.length >= min() ? 'Fais glisser un point pour le déplacer, un petit rond pour en ajouter un.' : '';
    $('#drawTip').hidden = !$('#drawTip').textContent;
    const u = $('#drawUndo'); u.textContent = job.sel >= 0 ? 'Supprimer ce point' : 'Revenir en arrière'; u.disabled = job.sel >= 0 ? !!job.edit && p.length <= min() : !job.hist.length;
    $('#drawOk').hidden = !!job.measure; $('#drawOk').disabled = !ready() || !!job.wait; $('#drawNo').textContent = job.measure ? 'Fermer' : 'Annuler';
  }
  function paint() {
    draw.clearLayers(); ghost = shape = null; const p = job.pts, cls = 'draw-shape';
    if (job.type === 'parcels') { if (job.items.length) shape = L.polygon(geo.latlngs(geomNow()), { className: cls, weight: 3, interactive: false }).addTo(draw); return texts(); }
    const closed = job.type === 'area' && p.length > 2;
    if (p.length > 1) shape = (closed ? L.polygon : L.polyline)(p, { className: cls, weight: 3, interactive: false }).addTo(draw);
    const redraw = () => { if (shape) shape.setLatLngs(p); texts(); }, okAll = () => job.measure || p.every(x => config.BOUNDS.contains(x));
    const grab = (m, before, move) => {                                   // point que l'on fait glisser
      let old = null;
      m.on('dragstart', () => { old = copy(p); if (before) before(); if (ghost) { draw.removeLayer(ghost); ghost = null; } });
      m.on('drag', () => { const l = m.getLatLng(); move(l, old); redraw(); });
      m.on('dragend', () => { if (!job) return; if (!okAll()) { job.pts = old; toast('Cet endroit est en dehors de Pithiviers.', 'info'); } else { job.hist.push(old); if (job.hist.length > 60) job.hist.shift(); } paint(); });
      return m;
    };
    /* Petits ronds au milieu de chaque côté : les faire glisser ajoute un point */
    if (p.length < 100) for (let i = 0; i < (closed ? p.length : p.length - 1); i++) {
      const a = p[i], b = p[(i + 1) % p.length]; if (map.latLngToContainerPoint(a).distanceTo(map.latLngToContainerPoint(b)) < 56) continue;
      const m = L.marker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], { pane: 'edit', icon: icon('vx-mid', 30), draggable: true, keyboard: false });
      grab(m, () => { p.splice(i + 1, 0, [0, 0]); job.sel = -1; }, l => { p[i + 1] = [l.lat, l.lng]; }).addTo(draw);
    }
    p.forEach((x, i) => {
      const m = L.marker(x, { pane: 'edit', icon: icon('vx' + (i === job.sel ? ' on' : ''), 34), draggable: true, keyboard: false, zIndexOffset: 500 });
      m.on('click', () => { job.sel = job.sel === i ? -1 : i; paint(); }); grab(m, null, l => { p[i] = [l.lat, l.lng]; }).addTo(draw);
    });
    /* Poignée au centre : déplace toute la zone d'un coup */
    if (closed) { const c = geo.center({ type: 'area', pts: p }), b = L.latLngBounds(p), d = map.latLngToContainerPoint(b.getNorthWest()).distanceTo(map.latLngToContainerPoint(b.getSouthEast()));
      if (d > 120) grab(L.marker(c, { pane: 'edit', icon: icon('vx-move', 34), draggable: true, keyboard: false, title: 'Déplacer toute la zone' }), null, (l, old) => { old.forEach((o, i) => { p[i] = [o[0] + l.lat - c[0], o[1] + l.lng - c[1]]; }); }).addTo(draw); }
    texts();
  }
  map.on('zoomend', () => { if (job && job.type !== 'parcels') paint(); });
  async function pickParcel(ll) {
    const at = [ll.lat, ll.lng], i = job.items.findIndex(x => geo.inside(at, x.pts));
    if (i >= 0) { remember(); job.items.splice(i, 1); return paint(); }
    if (job.wait) return; if (!config.BOUNDS.contains(ll)) return toast('Cet endroit est en dehors de Pithiviers.', 'info'); if (job.items.length >= 40) return toast('40 parcelles au maximum.', 'info');
    const mine = seq; job.wait = true; texts(); let p = null, err = '';
    try { p = await geo.parcel(ll.lat, ll.lng); if (!p) err = 'Pas de parcelle ici (rue ou domaine public).'; } catch (e) { err = e.message; }
    if (mine !== seq || !job) return; job.wait = false;
    const it = p && geo.asItem(p);
    if (it && it.pts.every(x => config.BOUNDS.contains(x)) && job.items.reduce((s, x) => s + x.pts.length, it.pts.length) <= 1500) { if (!job.items.some(x => x.ref === it.ref && Math.abs(x.pts[0][0] - it.pts[0][0]) < 1e-6)) { remember(); job.items.push(it); } }
    else toast(err || 'Cette parcelle ne peut pas être ajoutée.', 'info');
    paint();
  }
  map.on('click', e => {
    if (!job) return; if (job.type === 'parcels') return void pickParcel(e.latlng);
    if (job.sel >= 0) { job.sel = -1; return paint(); }                                                   // un point était choisi : on le relâche
    if (job.edit) return;
    const p = job.pts, last = p[p.length - 1];
    if (last && map.latLngToContainerPoint(last).distanceTo(e.containerPoint) < 4) return;              // double-clic : pas deux fois le même point
    if (p.length >= 100) return toast('100 points au maximum.', 'info');
    if (!job.measure && !config.BOUNDS.contains(e.latlng)) return toast('Cet endroit est en dehors de Pithiviers.', 'info');
    remember(); p.push([e.latlng.lat, e.latlng.lng]); paint();
  });
  map.on('dblclick', () => { if (job && !job.measure && !job.edit && job.type !== 'parcels' && ready()) finish(); });
  map.on('mousemove', e => {                                                                             // à la souris : aperçu du trait suivant
    if (!job || job.edit || job.sel >= 0 || !job.pts.length || matchMedia('(pointer:coarse)').matches) return;
    if (e.originalEvent && e.originalEvent.target.closest && e.originalEvent.target.closest('.edit-pane')) { if (ghost) { draw.removeLayer(ghost); ghost = null; } return; }
    const p = [job.pts[job.pts.length - 1], [e.latlng.lat, e.latlng.lng]]; if (job.type === 'area' && job.pts.length > 1) p.push(job.pts[0]);
    ghost ? ghost.setLatLngs(p) : ghost = L.polyline(p, { className: 'draw-ghost', weight: 2, dashArray: '5 6', interactive: false }).addTo(draw);
  });
  function finish() { if (!job || !ready() || job.wait) return; const j = job, g = geomNow(); stop(); if (j.done) j.done(g.type === 'parcels' ? g : { type: g.type, pts: g.pts.map(p => [+p[0].toFixed(7), +p[1].toFixed(7)]) }); }
  function cancel() { const j = job; if (!j) return; stop(); if (j.cancel) j.cancel(); }
  function undo() {
    if (!job) return;
    if (job.sel >= 0) { if (job.edit && job.pts.length <= min()) return; remember(); job.pts.splice(job.sel, 1); job.sel = -1; return paint(); }
    const h = job.hist.pop(); if (!h) return; if (job.type === 'parcels') job.items = h; else job.pts = h; paint();
  }
  $('#drawUndo').addEventListener('click', undo);
  $('#drawOk').addEventListener('click', finish); $('#drawNo').addEventListener('click', cancel);
  document.addEventListener('keydown', e => {
    if (!job || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { e.preventDefault(); setTimeout(cancel, 0); } else if (e.key === 'Enter' && !job.measure && !e.target.closest('button')) finish();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && job.sel >= 0) { e.preventDefault(); undo(); } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); job.sel = -1; undo(); }
  });

  /* ----- Endroit touché : parcelle (si le cadastre est affiché) et zone du PLU (s'il est affiché) ----- */
  const plot = L.layerGroup().addTo(map); let ask = 0;
  const parcelOff = () => { ask++; plot.clearLayers(); map.closePopup(); };
  const cadOn = () => st.cadastre && map.getZoom() >= 15;
  async function showPlace(ll) {
    parcelOff(); const mine = ask, d = document.createElement('div'), add = (t, txt, c) => { const e = document.createElement(t); e.textContent = txt; if (c) e.className = c; d.append(e); return e; }; d.className = 'plot-pop'; let p = null, err = '';
    if (cadOn()) { try { p = await geo.parcel(ll.lat, ll.lng); } catch (e) { err = e.message; } if (mine !== ask) return; }
    if (p) { add('b', 'Parcelle ' + p.ref); add('span', p.surface.toLocaleString('fr-FR') + ' m²'); p.rings.forEach(r => L.polygon(r, { className: 'plot', weight: 3, interactive: false }).addTo(plot)); }
    if (st.plu && pluData) {
      const { zone, rules } = geo.pluAt(pluData, ll.lat, ll.lng);
      if (zone) {
        const b = add('b', 'Zone ' + zone.name, 'plu-z'), i = document.createElement('i'); i.style.backgroundColor = zone.color; b.prepend(i); add('span', zone.kind);
        [...new Set(rules.map(r => r.kind + (r.label ? ' : ' + r.label : '')))].slice(0, 6).forEach(t => add('span', t, 'plu-r'));
        const l = geo.ruleLink(pluData, zone.name); if (l) { d.append(link(l.url, l.page ? `Règlement de la zone ${l.chapter} (page ${l.page})` : 'Lire le règlement')); d.append(link(pluData.docs.plan, 'Règlement graphique')); }
      }
    }
    if (!d.childNodes.length) return toast(err || (cadOn() ? 'Pas de parcelle ici (rue ou domaine public).' : 'Aucune zone du PLU à cet endroit.'), err ? 'error' : 'info');
    L.popup({ closeButton: true, autoPan: true, autoPanPaddingTopLeft: [16, 130], autoPanPaddingBottomRight: [70, 40], className: 'plot-popup', maxWidth: 260 }).setLatLng(ll).setContent(d).openOn(map);
  }
  map.on('popupclose', () => plot.clearLayers());

  /* ----- Image de la carte pour les PDF : mêmes fonds qu'à l'écran, avec le tracé ou le repère. null si les images ne viennent pas. ----- */
  async function snapshot(r, color, W = 1000, H = 520) {
    const g = r.geom, extra = r.points.map(p => p.p), pins = [[r.lat, r.lng], ...extra], many = !!g || extra.length > 0 || r.sketch.length > 0, pts = [...(g ? geo.points(g) : []), ...pins, ...Pith.sketch.points(r.sketch)];
    let z = 18; const px = (p, zz) => map.project(p, zz);
    if (many) for (z = 19; z > 12; z--) { const a = pts.map(p => px(p, z)), w = Math.max(...a.map(p => p.x)) - Math.min(...a.map(p => p.x)), h = Math.max(...a.map(p => p.y)) - Math.min(...a.map(p => p.y)); if (w < W * .7 && h < H * .7) break; }
    const all = pts.map(p => px(p, z)), cx = many ? (Math.max(...all.map(p => p.x)) + Math.min(...all.map(p => p.x))) / 2 : all[0].x, cy = many ? (Math.max(...all.map(p => p.y)) + Math.min(...all.map(p => p.y))) / 2 : all[0].y;
    const ox = cx - W / 2, oy = cy - H / 2, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#e4e8d8'; x.fillRect(0, 0, W, H);
    let got = 0;
    for (const k of st.cadastre ? [st.base, 'cadastre'] : [st.base]) {
      const jobs = [];
      for (let i = Math.floor(ox / 256); i * 256 < ox + W; i++) for (let j = Math.floor(oy / 256); j * 256 < oy + H; j++) jobs.push(new Promise(ok => {
        const im = new Image(); let t = setTimeout(() => ok(null), 9000); im.crossOrigin = 'anonymous'; im.referrerPolicy = 'strict-origin-when-cross-origin';
        im.onload = () => { clearTimeout(t); ok([im, i * 256 - ox, j * 256 - oy]); }; im.onerror = () => { clearTimeout(t); ok(null); };
        im.src = L.Util.template(SRC[k].url, { z, x: i, y: j });
      }));
      for (const t of await Promise.all(jobs)) if (t) { x.drawImage(t[0], Math.round(t[1]), Math.round(t[2])); got++; }
    }
    if (!got) return null;
    x.lineJoin = x.lineCap = 'round'; const P2 = pins.map(p => px(p, z)).map(p => [p.x - ox, p.y - oy]), path = l => { l.forEach((p, i) => { const q2 = px(p, z); i ? x.lineTo(q2.x - ox, q2.y - oy) : x.moveTo(q2.x - ox, q2.y - oy); }); };
    if (st.plu && pluData) {                                              // zones du PLU, si elles sont affichées à l'écran
      const face = f => { for (const p of f.polys) { x.beginPath(); p.forEach(h => { path(h); x.closePath(); }); x.globalAlpha = .18; x.fillStyle = f.color; x.fill('evenodd'); x.globalAlpha = 1; x.strokeStyle = f.color; x.lineWidth = 2; x.stroke(); } };
      pluData.zones.forEach(face); x.setLineDash([7, 5]); pluData.rules.forEach(face); x.setLineDash([]);
      x.font = '700 20px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      pluData.zones.forEach(f => f.polys.forEach(p => { const c2 = px(geo.center({ type: 'area', pts: p[0].slice(0, -1) }), z), b1 = p[0].map(k => px(k, z)), w2 = Math.max(...b1.map(k => k.x)) - Math.min(...b1.map(k => k.x)); if (w2 < 60) return; x.strokeStyle = '#fff'; x.lineWidth = 5; x.strokeText(f.name, c2.x - ox, c2.y - oy); x.fillStyle = f.color; x.fillText(f.name, c2.x - ox, c2.y - oy); }));
    }
    if (g) { x.beginPath(); geo.parts(g).forEach(l => { path(l); if (g.type !== 'line') x.closePath(); }); if (g.type !== 'line') { x.globalAlpha = .25; x.fillStyle = color; x.fill(); x.globalAlpha = 1; } x.strokeStyle = '#fff'; x.lineWidth = 9; x.stroke(); x.strokeStyle = color; x.lineWidth = 5; x.stroke(); }
    for (const k of r.sketch) {                                            // esquisse
      const q2 = k.pts.map(p => { const a = px(p, z); return [a.x - ox, a.y - oy]; }); x.strokeStyle = x.fillStyle = k.c; x.lineWidth = k.w;
      if (k.t === 'text') { x.font = `700 ${Pith.sketch.px(k.w)}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.strokeStyle = k.c === '#ffffff' ? '#20262b' : '#fff'; x.lineWidth = 4; x.strokeText(k.s, ...q2[0]); x.fillText(k.s, ...q2[0]); continue; }
      x.setLineDash(k.d ? [k.w * 2.2, k.w * 2] : []); x.beginPath(); q2.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); if (k.t === 'area') { x.closePath(); x.globalAlpha = .18; x.fill(); x.globalAlpha = 1; } x.stroke(); x.setLineDash([]);
      if (k.t === 'arrow') { const b = q2[q2.length - 1], a = [...q2].reverse().find(p => Math.hypot(p[0] - b[0], p[1] - b[1]) > 3); if (a) { const t = Math.atan2(b[1] - a[1], b[0] - a[0]), l = 9 + k.w * 2.2; x.beginPath(); [t + 2.62, t - 2.62].forEach((v, i) => { const e = [b[0] + l * Math.cos(v), b[1] + l * Math.sin(v)]; i ? (x.lineTo(...b), x.lineTo(...e)) : x.moveTo(...e); }); x.stroke(); } }
    }
    (g && !extra.length ? [] : P2).forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 13, 0, 7); x.fillStyle = '#fff'; x.fill(); x.beginPath(); x.arc(a, b, 9, 0, 7); x.fillStyle = color; x.fill(); });
    try { return { data: c.toDataURL('image/jpeg', .85), w: W, h: H, credit: (st.base === 'plan' ? '© OpenStreetMap' : '© IGN') + (st.cadastre ? ', cadastre DGFiP' : '') + (st.plu && pluData ? ', PLU Géoportail de l’urbanisme' : '') }; } catch { return null; }
  }
  paintLayers();
  return { busy: () => !!job || document.body.classList.contains('sketching'), allShapes: () => st.shapes, start, stop, cancel, info: () => cadOn() || (st.plu && !!pluData), showPlace, parcelOff, snapshot };
};

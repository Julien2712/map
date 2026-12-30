'use strict';
/* Interface : carte, liste, fiche, votes, doublons, comptes et administration.
   Règle d'or : tout texte venant d'un utilisateur passe par esc() avant d'entrer dans le HTML. */
(() => {
  const { config, cats, severities, utils, model, api } = Pith;
  const { $, esc, toast, isUuid, ago } = utils;

  let reports = [], myIds = new Set(), myVotes = new Map(), myFlags = new Set(), user = { id: '', anonymous: true, email: null, role: null };
  let selectedId = null, picking = false, pickedLatLng = null, pickMarker = null, pickedAddress = null, geoKey = '', autoPlace = '', openedAt = 0, editingId = null, pending = null, busy = false;
  const MAX_PHOTOS = 4;
  let newPhotos = [], keptPhotos = [], photoBusy = false;          // photos à envoyer / déjà en ligne (modification)
  const filter = { cats: new Set(), sev: null, mine: false, q: '', sort: 'prio' };
  const isAdmin = () => user.role === 'admin';

  /* ========= Icônes (SVG simples) ========= */
  const svg = (d, extra = '') => `<svg class="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;
  const thumb = '<path d="M6.500 9v8H4a1 1 0 01-1-1v-6a1 1 0 011-1zm0 0l3-6a1.800 1.800 0 012 2.300L10.800 8H16a1.500 1.500 0 011.500 1.800l-1 5.500A2 2 0 0114.500 17H6.500"/>';
  const ico = {
    cal: svg('<rect x="3" y="4.500" width="14" height="12" rx="2"/><path d="M3 8.500h14M7 3v3M13 3v3"/>'),
    pin: svg('<path d="M10 17.500s-5.500-5-5.500-9a5.500 5.500 0 0111 0c0 4-5.500 9-5.500 9z"/><circle cx="10" cy="8.500" r="2"/>'),
    up: svg(thumb),
    down: svg(`<g transform="rotate(180 10 10)">${thumb}</g>`)
  };

  /* ========= Carte ========= */
  const map = L.map('map', {
    center: config.CENTER, zoom: 15, minZoom: 12, maxZoom: 21,
    maxBounds: config.BOUNDS.pad(0.2), maxBoundsViscosity: 0.9, zoomControl: false, attributionControl: false
  });
  L.control.attribution({ prefix: false, position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 19, maxZoom: 21,                                       // OpenStreetMap s'arrête à 19 : au-delà, les images de 19 sont agrandies (aucune requête en plus)
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>'
  }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  const meLayer = L.layerGroup().addTo(map);

  const pinIcon = (r, active) => L.divIcon({
    className: `pin cat-${r.category}` + (active ? ' active' : '') + (r.status === 'resolved' ? ' resolved' : ''),
    html: `<span class="cat-${r.category}"></span>` + (r.severity === 3 && r.status === 'open' ? '<i class="pulse"></i>' : ''),
    iconSize: [30, 30], iconAnchor: [15, 28]
  });

  /* ========= Données affichées ========= */
  const byPriority = (a, b) => (b.severity - a.severity) || ((b.up - b.down) - (a.up - a.down)) || b.createdAt.localeCompare(a.createdAt);

  /* Tris disponibles (liste et administration). Chaque tri départage les égalités par priorité puis par date. */
  const net = r => r.up - r.down;
  const newest = (a, b) => b.createdAt.localeCompare(a.createdAt);
  const SORT_LABELS = {
    prio: 'Priorité', recent: 'Plus récents', oldest: 'Plus anciens',
    confirmed: 'Plus confirmés', unconfirmed: 'Moins confirmés', votes: 'Plus d’avis',
    sev: 'Plus dangereux', sevlow: 'Moins graves', photo: 'Avec photo', place: 'Lieu (A → Z)'
  };
  const SORTS = {
    prio: byPriority,
    recent: newest,
    oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
    confirmed: (a, b) => (model.confidence(b).level - model.confidence(a).level) || (net(b) - net(a)) || byPriority(a, b),
    unconfirmed: (a, b) => (model.confidence(a).level - model.confidence(b).level) || (net(a) - net(b)) || byPriority(a, b),
    votes: (a, b) => ((b.up + b.down) - (a.up + a.down)) || byPriority(a, b),
    sev: (a, b) => (b.severity - a.severity) || newest(a, b),
    sevlow: (a, b) => (a.severity - b.severity) || newest(a, b),
    photo: (a, b) => (b.photos.some(p => p.approved) - a.photos.some(p => p.approved)) || byPriority(a, b),
    place: (a, b) => a.place.localeCompare(b.place, 'fr', { sensitivity: 'base' }) || newest(a, b)
  };
  const sortOptions = sel => Object.entries(SORT_LABELS).map(([k, l]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');

  const canSee = r => !r.hidden || isAdmin() || myIds.has(r.id);           // masqué : seulement son auteur et les admins
  function visible(ignoreSeverity = false) {
    const q = filter.q.toLowerCase();
    return reports
      .filter(r => (filter.mine && myIds.has(r.id)) || (!r.hidden && r.status !== 'resolved'))   // « Mes signalements » montre aussi les miens réparés ou masqués
      .filter(r => !filter.cats.size || filter.cats.has(r.category))
      .filter(r => !filter.mine || myIds.has(r.id))
      .filter(r => !q || (r.title + ' ' + r.place + ' ' + (r.address || '') + ' ' + cats[r.category].label + ' ' + r.description).toLowerCase().includes(q))
      .filter(r => ignoreSeverity || !filter.sev || r.severity === filter.sev)
      .sort(SORTS[filter.sort] || byPriority);
  }

  /* ========= Rendu ========= */
  function renderChips() {
    $('#chips').innerHTML = Object.entries(cats).map(([k, c]) =>
      `<button type="button" class="chip cat-${k}" data-cat="${k}" aria-pressed="${filter.cats.has(k)}"><i></i>${esc(c.label)}</button>`).join('')
;
    $('#mineSlot').innerHTML = `<button type="button" class="chip tog" data-tog="mine" aria-pressed="${filter.mine}">Mes signalements</button>`;
    $('#btnReset').hidden = !(filter.cats.size || filter.sev || filter.mine || filter.q);
  }
  /* Listes du formulaire : fixes, remplies une seule fois. */
  $('#fCat').innerHTML = '<option value="" disabled selected>Choisir…</option>' + Object.entries(cats).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('');
  $('#fSev').innerHTML = '<option value="" disabled selected>Choisir…</option>'
    + Object.entries(severities).map(([k, s]) => `<option value="${k}">${esc(s.label)} · ${esc(s.hint)}</option>`).join('');

  function renderStrip() {
    const base = visible(true);
    $('#strip').innerHTML = Object.entries(severities).map(([k, s]) => {
      const n = base.filter(r => r.severity === Number(k)).length;
      return `<button type="button" class="day" data-sev="${k}" aria-pressed="${filter.sev === Number(k)}" aria-label="${esc(s.label)} : ${n} signalement${n > 1 ? 's' : ''}">
        <span>${esc(s.label)}</span><b>${n}</b><i class="dots">${'<u class="sev"></u>'.repeat(Number(k))}</i></button>`;
    }).join('');
  }

  const purgeIn = r => { const t = r.resolvedAt ? new Date(r.resolvedAt).getTime() : NaN; return isNaN(t) ? 24 : Math.max(1, Math.ceil((t + 864e5 - Date.now()) / 36e5)); };
  const sevTag = r => r.hidden ? '<span class="state-tag">Masqué</span>' : r.status === 'resolved'
    ? '<span class="state-tag">Réparé</span>'
    : `<span class="sev-tag sev-${r.severity}">${esc(severities[r.severity].label)}</span>`;

  function renderList() {
    const list = visible(), n = list.length;
    $('#count').textContent = `${n} signalement${n > 1 ? 's' : ''}${filter.mine ? '' : ' ouvert' + (n > 1 ? 's' : '')}`;
    $('#list').innerHTML = n ? list.map(r =>
      `<button type="button" class="evt cat-${r.category}${r.status === 'resolved' ? ' resolved' : ''}" data-id="${esc(r.id)}" aria-current="${r.id === selectedId}">
        <div class="date-badge"><b>${r.up}</b><span>avis</span></div>
        <div class="evt-body"><h3>${esc(r.title)}${sevTag(r)}</h3><p>${r.status === 'progress' ? '<b class="prog">Pris en charge</b> · ' : ''}${esc(r.place)} · ${esc(ago(r.createdAt))}</p></div></button>`).join('')
      : `<div class="empty">${filter.mine && !myIds.size ? 'Tu n’as pas encore de signalement sur cet appareil.' : 'Aucun signalement ne correspond.'}<br>Un problème près de chez toi ? Signale-le !</div>`;
  }

  /* Regroupement des pastilles proches quand on est dézoomé (grille de 46 px) ; la fiche ouverte reste toujours visible. */
  const clusterIcon = (n, sev) => L.divIcon({ className: `cluster sev-${sev}`, html: `<span>${n}</span>`, iconSize: [40, 40], iconAnchor: [20, 20] });
  function renderMarkers() {
    layer.clearLayers();
    const list = visible(), z = map.getZoom(), cells = new Map(), single = [];
    const open = reports.find(r => r.id === selectedId && canSee(r)); if (open && !list.includes(open)) list.push(open);   // fiche ouverte : son point est toujours sur la carte
    list.forEach(r => {
      if (z >= 17 || r.id === selectedId) return single.push(r);
      const p = map.project([r.lat, r.lng], z), k = Math.floor(p.x / 46) + ':' + Math.floor(p.y / 46);
      (cells.get(k) || cells.set(k, []).get(k)).push(r);
    });
    cells.forEach(g => g.length === 1 ? single.push(g[0]) : addCluster(g));
    single.forEach(r => L.marker([r.lat, r.lng], { icon: pinIcon(r, r.id === selectedId), title: r.title, keyboard: true })
      .on('click', e => { if (picking) { pickedLatLng = e.latlng; endPick(); } else select(r.id, false); }).addTo(layer));
  }
  function addCluster(g) {
    const lat = g.reduce((a, r) => a + r.lat, 0) / g.length, lng = g.reduce((a, r) => a + r.lng, 0) / g.length;
    const sev = Math.max(...g.map(r => r.status !== 'resolved' ? r.severity : 1));
    L.marker([lat, lng], { icon: clusterIcon(g.length, sev), title: `${g.length} signalements`, keyboard: true })
      .on('click', () => {
        if (picking) { pickedLatLng = L.latLng(lat, lng); return endPick(); }
        const b = L.latLngBounds(g.map(r => [r.lat, r.lng]));
        b.getNorthEast().equals(b.getSouthWest()) ? map.flyTo([lat, lng], Math.min(21, map.getZoom() + 2)) : map.flyToBounds(b, { maxZoom: 18, padding: [70, 70], duration: .5 });
      }).addTo(layer);
  }
  map.on('zoomend', renderMarkers);

  /* Galerie : jusqu'à 4 photos, chacune cliquable pour l'agrandir. */
  const gallery = r => {
    if (!r.photos.length) return '';
    const pending = r.photos.filter(p => !p.approved).length;
    return `<div class="gallery n${r.photos.length}">${r.photos.map((p, i) => `<div class="photo-wrap"><img class="photo" src="${esc(p.url)}" alt="Photo ${i + 1} sur ${r.photos.length} du problème signalé" loading="lazy" referrerpolicy="no-referrer">${p.approved ? '' : '<span class="photo-pending">En attente</span>'}</div>`).join('')}</div>`
      + (pending ? `<p class="hint">${pending > 1 ? pending + ' photos en attente' : '1 photo en attente'} de validation (pas encore visible${pending > 1 ? 's' : ''} par le public).</p>` : '');
  };
  /* Statuts : ouvert → pris en charge → réparé (administrateur seulement, vérifié par la base). */
  const STATUS_OF = { resolve: 'resolved', progress: 'progress', reopen: 'open' };
  const statusBtn = (r, attr, extra = '') => r.status === 'progress'
    ? `<button class="btn small" type="button" ${attr}="reopen"${extra}>Remettre ouvert</button>`
    : `<button class="btn small" type="button" ${attr}="progress"${extra}>Prendre en charge</button>`;
  function renderCard() {
    const r = reports.find(x => x.id === selectedId && canSee(x));
    const card = $('#card');
    document.body.classList.toggle('has-card', !!r);
    if (!r) { card.innerHTML = ''; if ($('#dlgBig').open) $('#dlgBig').close(); return; }
    const big = $('#dlgBig').open;
    const c = cats[r.category], conf = model.confidence(r), mine = myIds.has(r.id), v = myVotes.get(r.id) || 0;
    card.className = `float card cat-${r.category}${r.photos.some(p => p.url) ? ' has-ph' : ''}`;
    const state = r.hidden ? `<p class="banner-state"><b>Masqué.</b> ${isAdmin() ? 'Seuls son auteur et les administrateurs le voient.' : 'Il est en cours d’examen par un administrateur ; les autres ne le voient plus.'}</p>`
      : r.status === 'resolved'
      ? `<p class="banner-state">${r.resolvedBy === 'admin' ? 'Marqué comme réparé par l’administration.' : 'Probablement réparé : plusieurs personnes disent que ce n’est plus le cas.'} Il sera supprimé automatiquement dans ${purgeIn(r)} h.</p>`
      : r.status === 'progress' ? '<p class="banner-state prog"><b>Pris en charge.</b> L’administration du site s’en occupe ; il reste affiché jusqu’à la réparation.</p>' : '';
    card.innerHTML = `<div class="card-band"></div><div class="card-inner">
      <button class="btn small icon grow${big ? ' on' : ''}" type="button" data-act="big" aria-label="${big ? 'Réduire la fiche' : 'Voir en grand'}" title="${big ? 'Réduire la fiche' : 'Voir en grand'}"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${big ? 'M16 4l-5 5M11 5v4h4M4 16l5-5M9 15v-4H5' : 'M11 4h5v5M16 4l-5.500 5.500M9 16H4v-5M4 16l5.500-5.500'}"/></svg></button>
      <button class="btn small icon close" type="button" data-act="close" aria-label="${big ? 'Fermer la grande fiche' : 'Fermer la fiche'}">✕</button>
      <div class="tag-row"><span class="tag"><i></i>${esc(c.label)}</span>${sevTag(r)}</div>
      <h2>${esc(r.title)}</h2>
      <div class="meta">
        <span>${ico.pin}<span>${esc(r.place)}${r.address ? `<small class="addr">${esc(r.address)}</small>` : ''}</span></span>
        <span>${ico.cal}<span>Signalé ${esc(ago(r.createdAt))}</span></span>
      </div>
      ${state}
      ${gallery(r)}
      <div class="trust">
        <div class="trust-head"><span>Indice de confiance</span><b>${esc(r.status === 'resolved' ? (r.resolvedBy === 'admin' ? 'Réparé' : 'Réparé ?') : conf.label)}</b></div>
        <div class="meter l${conf.level}${r.status === 'resolved' ? ' resolved' : ''}"><i class="on"></i><i${conf.level >= 2 ? ' class="on"' : ''}></i><i${conf.level >= 3 ? ' class="on"' : ''}></i></div>
      </div>
      ${r.hidden ? '' : `<div class="votes">
        <button class="vote up" type="button" data-act="up" aria-pressed="${v === 1}">${ico.up}<span>Toujours dégradé</span><b>${r.up}</b></button>
        <button class="vote down" type="button" data-act="down" aria-pressed="${v === -1}">${ico.down}<span>Réparé ou faux</span><b>${r.down}</b></button>
      </div>`}
      ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
      <div class="card-actions">
        <div class="act-group">
          <a class="btn small primary" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/directions?to=${r.lat.toFixed(5)}%2C${r.lng.toFixed(5)}">Itinéraire</a>
          ${r.hidden ? '' : '<button class="btn small" type="button" data-act="share">Partager</button>'}
        </div>
        ${mine || isAdmin() ? `<div class="act-label">${isAdmin() ? 'Administration' : 'Mon signalement'}</div>
        <div class="act-group">
          <button class="btn small" type="button" data-act="edit">Modifier</button>
          ${isAdmin() && r.hidden ? '<button class="btn small" type="button" data-act="unhide">Réafficher</button>' : isAdmin() ? `${r.status === 'resolved' ? '' : statusBtn(r, 'data-act')}<button class="btn small" type="button" data-act="${r.status === 'resolved' ? 'reopen' : 'resolve'}">${r.status === 'resolved' ? 'Rouvrir' : 'Marquer réparé'}</button><button class="btn small" type="button" data-act="hide">Masquer</button>` : ''}
          <button class="btn small danger" type="button" data-act="delete">Supprimer</button>
        </div>` : ''}
        ${!mine && !r.hidden ? `<button class="act-flag" type="button" data-act="flag"${myFlags.has(r.id) ? ' disabled' : ''}>${myFlags.has(r.id) ? '⚑ Abus signalé' : '⚑ Signaler un abus'}</button>` : ''}
      </div></div>`;
  }

  const render = () => { renderMarkers(); renderStrip(); renderList(); renderCard(); };

  function setHash(id) {
    try { history.replaceState(null, '', id ? '#r=' + encodeURIComponent(id) : location.pathname + location.search); } catch { /* file:// */ }
  }
  /* Centre un point dans la partie de la carte réellement visible : entre la liste et la fiche sur PC, au-dessus de la fiche (ou de la liste) sur téléphone. */
  function clearArea() {
    const box = map.getContainer().getBoundingClientRect(), rect = s => { const e = $(s), r = e && e.getBoundingClientRect(); return r && r.width && r.height ? r : null; };
    const card = rect('#card'), panel = rect('.panel'), bar = rect('.topbar');
    let left = box.left, right = box.right, bottom = box.bottom;
    if (matchMedia('(max-width:760px)').matches) bottom = (card || panel || box).top || box.bottom;
    else { if (panel) left = panel.right; if (card) right = card.left; }
    return { box, left, right, bottom, top: bar ? bar.bottom : box.top };
  }
  function flyToVisible(ll, zoom) {
    const { box, left, right, top, bottom } = clearArea();
    if (right - left < 80 || bottom - top < 80) return map.flyTo(ll, zoom, { duration: .6 });
    const shift = L.point((box.left + box.right - left - right) / 2, (box.top + box.bottom - top - bottom) / 2 - 16);   // 16 px : la pointe du repère est sous son dessin
    map.flyTo(map.unproject(map.project(ll, zoom).add(shift), zoom), zoom, { duration: .6 });
  }
  function select(id, fly = true) {
    selectedId = id; setHash(id);
    const r = reports.find(x => x.id === id);
    render();
    if (!r) return;
    if (fly) return flyToVisible([r.lat, r.lng], Math.max(map.getZoom(), 17));
    const a = clearArea(), p = map.latLngToContainerPoint([r.lat, r.lng]), x = p.x + a.box.left, y = p.y + a.box.top;   // point touché mais caché par sa fiche : on le dégage, sans changer le zoom
    if (x < a.left + 20 || x > a.right - 20 || y < a.top + 50 || y > a.bottom - 6) flyToVisible([r.lat, r.lng], map.getZoom());
  }
  const deselect = () => { selectedId = null; setHash(null); render(); };
  const replace = r => { if (!r) return; const i = reports.findIndex(x => x.id === r.id); i >= 0 ? reports[i] = r : reports.unshift(r); };

  async function guarded(fn, fallback) {
    if (busy) return; busy = true;
    try { return await fn(); } catch (e) { toast(e && e.message ? e.message : fallback || 'Une erreur est survenue.', 'error'); } finally { busy = false; }
  }

  /* Prévient l'auteur quand un de ses signalements a été pris en charge ou réparé depuis sa dernière visite */
  function notifyStatus(status, key, one, many) {
    let seen; try { seen = new Set(JSON.parse(utils.safeGet(localStorage, key) || '[]').filter(isUuid)); } catch { seen = new Set(); }
    const first = !utils.safeGet(localStorage, key);
    const now = reports.filter(r => r.status === status && myIds.has(r.id)), fresh = now.filter(r => !seen.has(r.id));
    if (fresh.length || first) utils.safeSet(localStorage, key, JSON.stringify(now.map(r => r.id).slice(0, 200)));
    if (!fresh.length || first) return false;
    toast(fresh.length === 1 ? `Bonne nouvelle : « ${fresh[0].title} » ${one}.` : `Bonne nouvelle : ${fresh.length} de tes signalements ${many}.`);
    return true;
  }
  function notifyRepaired() {
    const shown = notifyStatus('progress', 'pith_seen_progress', 'est pris en charge', 'sont pris en charge');
    const done = () => notifyStatus('resolved', 'pith_seen_resolved', 'est marqué comme réparé', 'sont marqués comme réparés');
    shown ? setTimeout(done, 5000) : done();                               // l'une après l'autre, pour que les deux soient lues
  }

  /* Si plusieurs chargements se chevauchent, seul le dernier lancé compte (un ancien résultat n'écrase jamais un plus récent). */
  let loading = null, starting = true, lastWho = {}, lastStart = 0;
  function loadAll() {
    lastWho = api.user(); lastStart = Date.now();
    const p = fetchAll(() => loading === p, () => loading); loading = p;
    p.catch(() => { if (loading === p) lastStart = 0; });
    return p;
  }
  async function fetchAll(isLast, last) {
    const who = api.user();
    const [rs, ids, vs, fs] = await Promise.all([api.listReports(), api.myReportIds(), api.myVotes(), api.myFlags()]);
    if (!isLast()) return last();
    user = who; reports = rs; myIds = ids; myVotes = vs; myFlags = fs;
    $('#btnAdminOpen').hidden = !isAdmin();
    if (selectedId && !reports.some(r => r.id === selectedId)) selectedId = null;
    render();
    notifyRepaired(); lastLoad = Date.now();
  }
  /* Les liens de photos sont temporaires (2 h) : on recharge au retour sur l'onglet s'ils vieillissent. */
  let lastLoad = Date.now();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastLoad > 3600e3 && !busy) loadAll().catch(() => {}); });

  /* ========= Filtres, liste, fiche ========= */
  const onFilterClick = ev => {
    const c = ev.target.closest('[data-cat]'), t = ev.target.closest('[data-tog]');
    if (c) filter.cats.has(c.dataset.cat) ? filter.cats.delete(c.dataset.cat) : filter.cats.add(c.dataset.cat);
    else if (t) filter[t.dataset.tog] = !filter[t.dataset.tog];
    else return;
    renderChips(); render();
  };
  $('#chips').addEventListener('click', onFilterClick);
  $('#mineSlot').addEventListener('click', onFilterClick);
  $('#btnReset').addEventListener('click', () => { filter.cats.clear(); filter.sev = null; filter.mine = false; filter.q = ''; $('#search').value = ''; renderChips(); render(); });
  $('#strip').addEventListener('click', ev => {
    const b = ev.target.closest('[data-sev]'); if (!b) return;
    const s = Number(b.dataset.sev); filter.sev = filter.sev === s ? null : s; renderChips(); render();
  });
  $('#sort').innerHTML = sortOptions('prio');
  $('#sort').addEventListener('change', ev => { filter.sort = SORTS[ev.target.value] ? ev.target.value : 'prio'; render(); });
  $('#search').addEventListener('input', ev => { filter.q = ev.target.value.trim().slice(0, 60); renderChips(); render(); });
  $('#list').addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b && isUuid(b.dataset.id)) select(b.dataset.id); });

  /* Fiche en grand (PC) : la même fiche est déplacée dans une fenêtre, avec les images à gauche et les infos à droite. */
  function openBig() { $('#dlgBig').appendChild($('#card')); $('#dlgBig').showModal(); renderCard(); $('#card [data-act=big]').focus(); }
  $('#dlgBig').addEventListener('close', () => { $('#panel').after($('#card')); renderCard(); });
  $('#card').addEventListener('click', ev => {
    const a = ev.target.closest('[data-act]'); if (!a) return;
    const r = reports.find(x => x.id === selectedId); if (!r) return;
    const act = a.dataset.act;
    if (act === 'big') return $('#dlgBig').open ? $('#dlgBig').close() : openBig();
    if (act === 'close') return $('#dlgBig').open ? $('#dlgBig').close() : deselect();
    if (act === 'share') {
      const url = location.origin + location.pathname + '#r=' + encodeURIComponent(r.id);
      if (navigator.share && matchMedia('(pointer:coarse)').matches) return navigator.share({ title: r.title, text: `${r.title} — ${r.place}`, url }).catch(() => {});
      return (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Lien copié.')).catch(() => toast(url, 'info'));
    }
    if (act === 'edit') { if ($('#dlgBig').open) $('#dlgBig').close(); return openForm(r); }
    guarded(async () => {
      if (act === 'up' || act === 'down') {
        const want = act === 'up' ? 1 : -1, cur = myVotes.get(r.id) || 0, next = cur === want ? 0 : want;
        replace(await api.vote(r.id, next)); next ? myVotes.set(r.id, next) : myVotes.delete(r.id);
        if (next) toast(next === 1 ? 'Merci, ton avis renforce ce signalement.' : 'Merci, ton avis « Réparé ou faux » est pris en compte.');
      } else if (act === 'flag') {
        if (!await ask({ title: 'Signaler ce contenu ?', text: 'Hors sujet, insultes, données personnelles… Un administrateur l’examinera.', tone: 'warn', ok: 'Signaler' })) return;
        const after = await api.flag(r.id); myFlags.add(r.id);
        if (after) replace(after); else reports = reports.filter(x => x.id !== r.id);     // masqué automatiquement : il quitte la carte tout de suite
        toast('Merci, le contenu sera examiné.');
        if (r.hidden || (reports.find(x => x.id === r.id) || {}).hidden) selectedId = null;
      } else if (act === 'delete') {
        if (!await ask({ title: 'Supprimer ce signalement ?', text: 'Il disparaîtra définitivement de la carte, avec ses photos. Cette action est irréversible.', tone: 'danger', ok: 'Supprimer' })) return;
        await api.deleteReport(r.id); reports = reports.filter(x => x.id !== r.id); selectedId = null; setHash(null); toast('Signalement supprimé.');
      } else if (['resolve', 'progress', 'reopen'].includes(act)) {
        replace(await api.updateReport(r.id, { status: STATUS_OF[act] }));
        toast({ progress: 'Marqué « pris en charge » : tout le monde le voit.', resolve: 'Marqué réparé. Il sera supprimé dans 24 h, tu peux le rouvrir d’ici là.', reopen: 'Signalement remis ouvert.' }[act]);
      } else if (act === 'hide') {
        replace(await api.updateReport(r.id, { hidden: true })); selectedId = null; setHash(null); toast('Signalement masqué. Tu le retrouves dans Administration, « À examiner ».');
      } else if (act === 'unhide') {
        replace(await api.updateReport(r.id, { hidden: false })); toast('Signalement de nouveau visible par tous.');
      }
      render();
    });
  });

  /* ========= Géolocalisation (uniquement sur clic, jamais envoyée au serveur) ========= */
  function locate(done, end = () => {}) {
    if (!navigator.geolocation) return end(toast('La localisation n’est pas disponible sur cet appareil.', 'error'));
    navigator.geolocation.getCurrentPosition(p => {
      end(); const ll = L.latLng(p.coords.latitude, p.coords.longitude);
      if (!config.BOUNDS.contains(ll)) return toast('Tu n’es pas à Pithiviers : place le point à la main sur la carte.', 'info');
      done(ll);
    }, () => { end(); toast('Localisation refusée ou indisponible.', 'error'); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
  $('#btnLocate').addEventListener('click', () => locate(ll => {
    meLayer.clearLayers();
    L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#3e6f8e', fillOpacity: 1, interactive: false }).addTo(meLayer);
    flyToVisible(ll, 17);
  }));

  /* ========= Tiroir mobile : 3 positions (réduit / moitié / plein) ========= */
  const mq = matchMedia('(max-width:760px)');
  const panel = $('#panel'), sheetTop = $('#sheetTop'), root = document.documentElement;
  let snaps = [0, 0, 0], snapIdx = 1, drag = null;
  function computeSnaps() {
    const min = sheetTop.offsetHeight + 2, max = Math.round(innerHeight - 86);
    return [min, Math.round(Math.min(Math.max(innerHeight * 0.46, min + 120), max - 60)), max];
  }
  function setHeight(h) { panel.style.height = h + 'px'; root.style.setProperty('--sheet-h', h + 'px'); }
  function snapTo(i) { snaps = computeSnaps(); snapIdx = i; panel.classList.remove('dragging'); setHeight(snaps[i]); }
  function layoutSheet() {
    if (mq.matches) snapTo(snapIdx); else { panel.style.height = ''; root.style.removeProperty('--sheet-h'); }
  }
  const nearest = h => snaps.reduce((b, v, i) => Math.abs(v - h) < Math.abs(snaps[b] - h) ? i : b, 0);
  sheetTop.addEventListener('pointerdown', ev => {
    if (!mq.matches || ev.target.closest('button')) return;
    snaps = computeSnaps(); drag = { y: ev.clientY, h: panel.offsetHeight, t: performance.now(), moved: false };
    sheetTop.setPointerCapture(ev.pointerId); panel.classList.add('dragging');
  });
  sheetTop.addEventListener('pointermove', ev => {
    if (!drag) return; const dy = drag.y - ev.clientY; if (Math.abs(dy) > 4) drag.moved = true;
    setHeight(Math.min(snaps[2], Math.max(snaps[0], drag.h + dy)));
  });
  function endDrag(ev) {
    if (!drag) return; const d = drag; drag = null;
    if (!d.moved) return snapTo(snapIdx === 2 ? 1 : 2);
    const v = (d.y - ev.clientY) / Math.max(1, performance.now() - d.t), start = nearest(d.h);
    snapTo(Math.abs(v) > 0.5 ? Math.min(2, Math.max(0, start + (v > 0 ? 1 : -1))) : nearest(panel.offsetHeight));
  }
  sheetTop.addEventListener('pointerup', endDrag); sheetTop.addEventListener('pointercancel', endDrag);
  addEventListener('resize', layoutSheet); mq.addEventListener('change', layoutSheet);

  /* ========= Choix d'un point sur la carte ========= */
  map.on('click', e => {
    if (picking) { pickedLatLng = e.latlng; endPick(); return; }
    if (selectedId) deselect();
  });
  function showPicked() {
    if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; }
    if (pickedLatLng) {
      pickMarker = L.circleMarker(pickedLatLng, { radius: 9, color: '#fff', weight: 3, fillColor: '#c0623a', fillOpacity: 1, className: 'picked', interactive: false }).addTo(map);
      const key = pickedLatLng.lat.toFixed(6) + ',' + pickedLatLng.lng.toFixed(6);
      if (key !== geoKey) { geoKey = key; pickedAddress = null; addrJob = resolveAddress(pickedLatLng, key); }
      $('#pickInfo').textContent = pickedAddress ? 'Position choisie ✓ · ' + pickedAddress : 'Position choisie ✓';
    } else { $('#pickInfo').textContent = 'Aucune position choisie'; pickedAddress = null; geoKey = ''; }
  }
  /* Retrouve « 5 Rue Jean Jaurès, 45300 Pithiviers » à partir du point (API Adresse, service public). Un échec ne bloque rien. */
  let addrJob = null;                                                    // recherche d'adresse en cours (4 s maximum)
  async function resolveAddress(ll, key) {
    const a = await utils.reverseAddress(ll.lat, ll.lng);
    if (key !== geoKey || !a) return;
    pickedAddress = a;
    $('#pickInfo').textContent = 'Position choisie ✓ · ' + a;
    const pl = $('#fPlace'), street = a.split(',')[0];
    if (!pl.value.trim() || pl.value === autoPlace) { pl.value = street.slice(0, 80); autoPlace = pl.value; }
  }
  function startPick() { picking = true; document.body.classList.add('picking'); $('#dlgForm').close(); }
  function endPick() { picking = false; document.body.classList.remove('picking'); showPicked(); $('#dlgForm').showModal(); }
  $('#pickBtn').addEventListener('click', startPick);
  $('#dlgForm').addEventListener('close', () => { if (!picking) { pickedLatLng = null; showPicked(); } });   // fermé sans envoyer : on retire le repère
  $('#cancelPick').addEventListener('click', endPick);
  $('#gpsBtn').addEventListener('click', () => {
    const b = $('#gpsBtn'); b.disabled = true; b.textContent = 'Recherche…';     // le GPS peut prendre quelques secondes
    locate(ll => { if (!$('#dlgForm').open) return; pickedLatLng = ll; showPicked(); map.setView(ll, 18); }, () => { b.disabled = false; b.textContent = 'Ma position'; });
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && picking) endPick(); });

  /* ========= Formulaire : signaler / modifier ========= */
  function openForm(r) {
    editingId = r ? r.id : null; pending = null;
    $('#form').reset(); $('#formErr').textContent = '';
    $('#formTitle').textContent = r ? 'Modifier le signalement' : 'Signaler un problème';
    $('#formLead').textContent = r ? 'Les modifications sont visibles tout de suite.' : 'Pas besoin de compte. Ton signalement est visible tout de suite par tout le monde.';
    $('#formSubmit').textContent = r ? 'Enregistrer' : 'Envoyer';
    if (r) {
      $('#fTitle').value = r.title; $('#fCat').value = r.category; $('#fSev').value = String(r.severity);
      $('#fPlace').value = r.place; $('#fDesc').value = r.description; pickedLatLng = L.latLng(r.lat, r.lng);
      pickedAddress = r.address || null; geoKey = pickedLatLng.lat.toFixed(6) + ',' + pickedLatLng.lng.toFixed(6);
    } else { pickedLatLng = null; pickedAddress = null; geoKey = ''; }
    autoPlace = '';
    clearPhoto(); keptPhotos = r ? r.photos.map(p => ({ ...p })) : []; drawPhotos();
    showPicked(); openedAt = Date.now(); $('#dlgForm').showModal(); $('#formTitle').focus();       // le titre, pas un champ : le clavier du téléphone ne cache pas la photo et la position
  }
  $('#btnAdd').addEventListener('click', () => openForm(null));

  let photoJob = 0;
  function clearPhoto() {
    photoJob++; photoBusy = false;
    newPhotos.forEach(p => URL.revokeObjectURL(p.url)); newPhotos = []; keptPhotos = []; $('#fPhoto').value = ''; drawPhotos();
  }
  function drawPhotos() {
    const all = [...keptPhotos.map(p => ({ url: p.url, k: 'old', id: p.id })), ...newPhotos.map((p, i) => ({ url: p.url, k: 'new', id: String(i) }))];
    $('#photoGrid').innerHTML = all.map((p, i) => `<div class="pg-item"><img src="${esc(p.url)}" class="pg-img" alt="Aperçu de l’image ${i + 1}"><button type="button" class="pg-x" data-rm="${p.k}" data-pid="${esc(p.id)}" aria-label="Retirer l’image ${i + 1}">×</button></div>`).join('')
      + (photoBusy ? '<span class="hint pg-count">Préparation…</span>' : all.length ? `<span class="hint pg-count">${all.length} / ${MAX_PHOTOS}</span>` : '');
    $('#fPhoto').disabled = photoBusy || all.length >= MAX_PHOTOS;
  }
  $('#photoGrid').addEventListener('click', ev => {
    const b = ev.target.closest('[data-rm]'); if (!b) return;
    if (b.dataset.rm === 'old') keptPhotos = keptPhotos.filter(p => p.id !== b.dataset.pid);
    else { const i = Number(b.dataset.pid); if (newPhotos[i]) { URL.revokeObjectURL(newPhotos[i].url); newPhotos.splice(i, 1); } }
    drawPhotos();
  });
  $('#fPhoto').addEventListener('change', async ev => {
    const files = [...(ev.target.files || [])]; ev.target.value = ''; if (!files.length || photoBusy) return;
    const job = ++photoJob, room = () => MAX_PHOTOS - keptPhotos.length - newPhotos.length, notes = [];
    const add = blob => newPhotos.push({ blob, url: URL.createObjectURL(blob) });
    photoBusy = true; $('#formErr').textContent = ''; drawPhotos();
    try {
      for (const f of files) {
        if (room() <= 0) { notes.push(`${MAX_PHOTOS} images au maximum : les suivantes n’ont pas été ajoutées.`); break; }
        if (utils.isPdf(f)) {
          const r = await utils.pdfToImages(f, room()); if (job !== photoJob) return;    // formulaire fermé entre-temps
          r.blobs.slice(0, room()).forEach(add);
          if (r.total > r.blobs.length) notes.push(`Ce PDF a ${r.total} pages : ${r.blobs.length > 1 ? `seules les ${r.blobs.length} premières ont été gardées` : 'seule la première a été gardée'}.`);
        } else { const blob = await utils.compressImage(f); if (job !== photoJob) return; add(blob); }
        drawPhotos();
      }
    } catch (e) { if (job === photoJob) notes.push(e.message); }
    finally { if (job === photoJob) { photoBusy = false; $('#formErr').textContent = notes.join(' '); drawPhotos(); } }
  });

  async function persist(data) {
    const blobs = newPhotos.map(p => p.blob), wasEdit = !!editingId;
    const removed = wasEdit ? (reports.find(x => x.id === editingId)?.photos || []).filter(p => !keptPhotos.some(k => k.id === p.id)).map(p => p.id) : [];
    let r = wasEdit ? await api.updateReport(editingId, data) : await api.createReport(data);
    replace(r); if (!wasEdit) { myIds.add(r.id); myVotes.set(r.id, 1); }
    if (!wasEdit && !visible().some(x => x.id === r.id)) { filter.cats.clear(); filter.sev = null; filter.q = ''; $('#search').value = ''; renderChips(); }   // un filtre cacherait le nouveau signalement
    closeAll();
    let msg = wasEdit ? 'Modifications enregistrées.' : 'Merci ! Ton signalement est en ligne.', failed = 0;
    for (const id of removed) { try { r = await api.removePhoto(r.id, id); replace(r); } catch { failed++; } }   // les photos sont traitées après : un échec ne perd pas le signalement
    for (const blob of blobs) { try { r = await api.addPhoto(r.id, await api.uploadPhoto(blob)); replace(r); } catch (e) { failed++; } }
    if (blobs.length && failed < blobs.length && !isAdmin()) msg += blobs.length > 1 ? ' Les images seront visibles après validation.' : ' L’image sera visible après validation.';
    if (failed) msg += ` ${failed} image${failed > 1 ? 's n’ont' : ' n’a'} pas pu être envoyée${failed > 1 ? 's' : ''} ou retirée${failed > 1 ? 's' : ''}.`;
    toast(msg); select(r.id);
  }
  const closeAll = () => { $('#dlgDup').close(); $('#dlgForm').close(); clearPhoto(); pickedLatLng = null; showPicked(); };

  $('#form').addEventListener('submit', ev => {
    ev.preventDefault();
    const fd = new FormData(ev.target), err = $('#formErr'); err.textContent = '';
    if (fd.get('website')) return;                                                // piège anti-robots
    if (photoBusy) { err.textContent = 'Tes fichiers sont en cours de préparation…'; return; }
    if (!editingId && Date.now() - openedAt < 3000) { err.textContent = 'Un instant… réessaie dans quelques secondes.'; return; }
    const v = model.validate({
      title: fd.get('title'), category: fd.get('category'), severity: fd.get('severity'), place: fd.get('place'),
      description: fd.get('description'), lat: pickedLatLng && pickedLatLng.lat, lng: pickedLatLng && pickedLatLng.lng
    });
    if (v.error) { err.textContent = v.error; return; }
    guarded(async () => {
      const [dups] = await Promise.all([editingId ? [] : api.nearby(v.data.lat, v.data.lng, config.DUP_RADIUS_M), addrJob]);   // on laisse l'adresse finir d'arriver
      const ad = model.text(pickedAddress, 'address'); v.data.address = ad.ok ? ad.value || null : null;
      if (!editingId) {                                                            // doublon ? on prévient d'abord
        if (dups.length) { pending = v.data; return showDup(dups); }
      }
      await persist(v.data);
    }, 'Envoi impossible.').then(() => {});
  });

  /* ========= Doublons ========= */
  function showDup(dups) {
    $('#dupList').innerHTML = dups.map(d =>
      `<div class="dup-item cat-${esc(d.category)}"><div><b>${esc(d.title)}</b><span>${esc(cats[d.category].label)} · ${esc(d.place)} · à ${Number(d.distance) || 0} m · ${Number(d.up) || 0} avis</span></div>
       <button class="btn small primary" type="button" data-same="${esc(d.id)}">C'est le même</button></div>`).join('');
    $('#dlgDup').showModal();
  }
  $('#dupList').addEventListener('click', ev => {
    const b = ev.target.closest('[data-same]'); if (!b || !isUuid(b.dataset.same)) return;
    guarded(async () => {
      replace(await api.vote(b.dataset.same, 1)); myVotes.set(b.dataset.same, 1); closeAll();
      toast('Merci ! Ton avis a été ajouté au signalement existant.'); render(); select(b.dataset.same);
    }, 'Impossible de confirmer.');
  });
  $('#dupNew').addEventListener('click', () => guarded(async () => { if (pending) await persist(pending); }, 'Envoi impossible.'));
  $('#dupCancel').addEventListener('click', () => $('#dlgDup').close());

  /* ========= Œil : afficher / masquer le mot de passe ========= */
  document.querySelectorAll('input[type=password]').forEach(inp => {
    const box = document.createElement('div'), b = document.createElement('button');
    box.className = 'pw'; b.type = 'button'; b.className = 'pw-eye'; b.setAttribute('aria-controls', inp.id);
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/><path class="bar-off" d="M4 4l16 16"/></svg>';
    const show = on => { inp.type = on ? 'text' : 'password'; b.classList.toggle('on', on); b.title = on ? 'Masquer le mot de passe' : 'Afficher le mot de passe'; b.setAttribute('aria-label', b.title); };
    inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('autocorrect', 'off'); inp.spellcheck = false;
    inp.replaceWith(box); box.append(inp, b); show(false);
    b.addEventListener('mousedown', ev => ev.preventDefault());            // le champ garde le curseur (et le clavier du téléphone reste ouvert)
    b.addEventListener('click', () => show(inp.type === 'password'));
    inp.form.addEventListener('submit', () => show(false));                // toujours remasqué à l'envoi…
    inp.closest('dialog').addEventListener('close', () => show(false));    // …et à la fermeture de la fenêtre
  });

  /* ========= Compte (facultatif) ========= */
  const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
  function paintAccount() {
    user = api.user();
    $('#accGuest').hidden = !user.anonymous; $('#accUser').hidden = user.anonymous;
    if (!user.anonymous) {
      $('#accInfo').textContent = `Connecté : ${user.email || ''}${user.role === 'admin' ? ' · administrateur' : ''}`;
      $('#btnAdminFromAcc').hidden = !isAdmin();
    }
    $('#accData').hidden = !user.id;                                       // rien à exporter ni effacer tant qu'aucune session n'existe
    $('#btnDeleteMe').textContent = user.anonymous ? 'Effacer mes données de visiteur' : 'Supprimer mon compte';
  }
  function setTab(login) {
    $('#signupForm').hidden = login; $('#signupCodeForm').hidden = true; $('#loginForm').hidden = !login;
    $('#tabSignup').setAttribute('aria-pressed', String(!login)); $('#tabLogin').setAttribute('aria-pressed', String(login));
  }
  $('#btnAccount').addEventListener('click', () => { paintAccount(); setTab(false); $('#accErr').textContent = ''; $('#signupErr').textContent = ''; $('#loginErr').textContent = ''; $('#dlgAccount').showModal(); });
  $('#tabSignup').addEventListener('click', () => setTab(false));
  $('#tabLogin').addEventListener('click', () => setTab(true));

  $('#signupForm').addEventListener('submit', ev => {
    ev.preventDefault(); const err = $('#signupErr'); err.textContent = '';
    const email = $('#sEmail').value.trim(), pw = $('#sPass').value, nm = model.text($('#sName').value, 'place');
    if (!EMAIL.test(email)) return void (err.textContent = 'Adresse e-mail invalide.');
    if (pw.length < 10) return void (err.textContent = 'Mot de passe : 10 caractères minimum.');
    if (pw.toLowerCase() === email.toLowerCase()) return void (err.textContent = 'Le mot de passe ne doit pas être ton e-mail.');
    if ($('#sName').value.trim() && (!nm.ok || nm.value.length < 2)) return void (err.textContent = 'Pseudo invalide (2 à 40 caractères, sans < ni >).');
    if (!$('#sTerms').checked) return void (err.textContent = 'Coche la case pour accepter les conditions et la politique de confidentialité.');
    guarded(async () => {
      const r = await api.signUp({ email, password: pw, displayName: nm.ok ? nm.value.slice(0, 40) : '' });
      $('#sPass').value = '';
      if (r.needsConfirmation) {                       // on reste dans la fenêtre : saisie du code reçu par e-mail
        $('#scTxt').textContent = `Presque fini ! Un code vient d’être envoyé à ${r.email} (regarde aussi tes spams). Saisis-le pour activer ton compte.`;
        $('#scCode').value = ''; $('#scErr').textContent = '';
        $('#signupForm').hidden = true; $('#signupCodeForm').hidden = false; $('#scCode').focus();
        return;
      }
      $('#dlgAccount').close(); await loadAll(); toast('Compte créé.');
    }, 'Création impossible.').then(() => { if (busy === false) { /* erreurs déjà affichées par toast */ } });
  });

  $('#signupCodeForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api.confirmSignup($('#scCode').value.trim()); $('#dlgAccount').close(); await loadAll(); toast('Compte activé, bienvenue !'); }
    catch (e) { $('#scErr').textContent = (e && e.message) || 'Code incorrect ou expiré.'; }
  });
  $('#scLater').addEventListener('click', async () => { $('#dlgAccount').close(); await loadAll(); toast('Tu pourras aussi activer ton compte avec le bouton du mail.', 'info'); });

  $('#loginForm').addEventListener('submit', ev => {
    ev.preventDefault(); const err = $('#loginErr'); err.textContent = '';
    const email = $('#lEmail').value.trim(), pw = $('#lPass').value;
    if (!EMAIL.test(email) || !pw) return void (err.textContent = 'Renseigne ton e-mail et ton mot de passe.');
    guarded(async () => { await api.signIn({ email, password: pw }); $('#lPass').value = ''; $('#dlgAccount').close(); await loadAll(); toast('Connecté.'); });
  });
  $('#btnForgot').addEventListener('click', () => {
    const email = $('#lEmail').value.trim(); if (!EMAIL.test(email)) return void ($('#loginErr').textContent = 'Écris ton e-mail ci-dessus d’abord.');
    guarded(async () => { await api.resetPassword(email); toast('Si un compte existe, un e-mail vient d’être envoyé.'); });
  });
  $('#btnLogout').addEventListener('click', () => guarded(async () => { await api.signOut(); $('#dlgAccount').close(); filter.mine = false; renderChips(); await loadAll(); toast('Déconnecté.'); }));
  $('#btnMine').addEventListener('click', () => { filter.mine = true; renderChips(); render(); $('#dlgAccount').close(); });

  $('#newPassForm').addEventListener('submit', ev => {
    ev.preventDefault(); const pw = $('#npPass').value;
    if (pw.length < 10) return void ($('#npErr').textContent = 'Mot de passe : 10 caractères minimum.');
    guarded(async () => { await api.updatePassword(pw); $('#npPass').value = ''; $('#dlgNewPass').close(); toast('Mot de passe changé.'); });
  });
  api.onAuthChange(ev => { if (ev === 'PASSWORD_RECOVERY') { $('#npErr').textContent = ''; $('#dlgNewPass').showModal(); return; }
    if (starting) return;                                                  // le premier chargement est déjà en route
    const u = api.user(), same = u.id && ['id', 'anonymous', 'email', 'role'].every(k => u[k] === lastWho[k]);
    if (ev === 'SIGNED_IN' && same && Date.now() - lastStart < 60e3) return;   // simple retour sur l'onglet, données fraîches : inutile de tout recharger
    loadAll().catch(() => {});
  });

  /* Changer d'e-mail ou de mot de passe : confirmé par un code reçu par e-mail, saisi sur le site */
  const sec = { mode: '', newMail: '' };
  const secStep = n => { document.querySelectorAll('#dlgSecure [data-step]').forEach(e => { e.hidden = e.dataset.step !== n; }); document.querySelectorAll('#dlgSecure .err').forEach(e => { e.textContent = ''; }); };
  const secErr = (n, e) => { $('#secErr' + n).textContent = (e && e.message) || 'Une erreur est survenue.'; };
  const maskMail = m => String(m || '').replace(/^(.{2}).*(@.*)$/, '$1•••$2');
  function openSecure(mode) {
    sec.mode = mode; sec.newMail = '';
    $('#secTitle').textContent = mode === 'pass' ? 'Changer mon mot de passe' : 'Changer mon e-mail';
    $('#secSendTxt').textContent = `Pour vérifier que c’est bien toi, nous envoyons un code à 6 chiffres à ${maskMail(user.email)}.`;
    ['#secCode', '#secPass', '#secMail', '#secMailCode'].forEach(i => { $(i).value = ''; });
    secStep('send'); $('#dlgSecure').showModal();
  }
  $('#btnChangeEmail').addEventListener('click', () => openSecure('email'));
  $('#btnChangePass').addEventListener('click', () => openSecure('pass'));
  const sendCode = async (errN, after) => { try { await api.sendCode(); after(); } catch (e) { secErr(errN, e); } };
  $('#secSend').addEventListener('click', () => sendCode(1, () => {
    $('#secCodeTxt').textContent = `Code envoyé à ${maskMail(user.email)} (regarde aussi tes spams). Il est valable quelques minutes.`; secStep('code'); $('#secCode').focus();
  }));
  $('#secResend').addEventListener('click', () => sendCode(2, () => { $('#secErr2').textContent = 'Nouveau code envoyé.'; }));
  $('#secCodeForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api.verifyCode($('#secCode').value.trim()); secStep(sec.mode === 'pass' ? 'newpass' : 'newmail'); $(sec.mode === 'pass' ? '#secPass' : '#secMail').focus(); }
    catch (e) { secErr(2, e); }
  });
  $('#secPassForm').addEventListener('submit', async ev => {
    ev.preventDefault(); const pw = $('#secPass').value;
    if (pw.length < 10) return void secErr(3, { message: 'Mot de passe : 10 caractères minimum.' });
    try { await api.updatePassword(pw); $('#secPass').value = ''; $('#dlgSecure').close(); toast('Mot de passe changé.'); } catch (e) { secErr(3, e); }
  });
  $('#secMailForm').addEventListener('submit', async ev => {
    ev.preventDefault(); const email = $('#secMail').value.trim();
    if (!EMAIL.test(email)) return void secErr(4, { message: 'Adresse e-mail invalide.' });
    if (email.toLowerCase() === String(user.email || '').toLowerCase()) return void secErr(4, { message: 'C’est déjà ton adresse actuelle.' });
    try {
      await api.changeEmail(email); sec.newMail = email;
      $('#secMailCodeTxt').textContent = `Un code vient d’être envoyé à ${email}. Saisis-le pour terminer (regarde aussi tes spams).`; secStep('mailcode'); $('#secMailCode').focus();
    } catch (e) { secErr(4, e); }
  });
  $('#secMailCodeForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api.confirmNewEmail(sec.newMail, $('#secMailCode').value.trim()); $('#dlgSecure').close(); await loadAll(); paintAccount(); toast('Adresse e-mail modifiée.'); }
    catch (e) { secErr(5, e); }
  });

  /* Apparence : automatique (réglage du système), clair ou sombre */
  const THEME = 'pith_theme';
  function applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode); else root.removeAttribute('data-theme');
    document.querySelectorAll('#themeSeg [data-theme-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeSet === (mode === 'light' || mode === 'dark' ? mode : 'auto'))));
    const dark = mode === 'dark' || (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    ['#metaTheme', '#metaThemeDark'].forEach(id => { const m = $(id); if (m) { m.content = dark ? '#121815' : '#2f4a3a'; m.media = mode === 'light' || mode === 'dark' ? 'all' : (id === '#metaTheme' ? '(prefers-color-scheme: light)' : '(prefers-color-scheme: dark)'); } });
  }
  $('#themeSeg').addEventListener('click', ev => {
    const b = ev.target.closest('[data-theme-set]'); if (!b) return;
    const mode = b.dataset.themeSet; mode === 'auto' ? utils.safeDel(localStorage, THEME) : utils.safeSet(localStorage, THEME, mode); applyTheme(mode);
  });
  applyTheme(utils.safeGet(localStorage, THEME));

  /* Droits RGPD : export et effacement */
  $('#btnExport').addEventListener('click', () => guarded(async () => {
    const data = await api.exportData();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'mes-donnees-pithiviers.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Fichier téléchargé.');
  }));
  $('#btnDeleteMe').addEventListener('click', () => guarded(async () => {
    const r = await ask({ title: user.anonymous ? 'Effacer les données de ce navigateur ?' : 'Supprimer ton compte ?', text: (user.anonymous ? 'Ta session et tes votes seront effacés.' : 'Ton compte et toutes tes données personnelles seront effacés.') + ' Que faire de tes signalements publiés ?', tone: 'danger', ok: 'Tout supprimer, signalements compris', extra: 'Garder mes signalements (anonymes)', cancel: 'Annuler' });
    if (!r) return; const withReports = r === true;
    await api.deleteAccount(withReports); $('#dlgAccount').close(); filter.mine = false; renderChips(); await loadAll(); toast('Tes données ont été effacées.');
  }));


  /* ========= Boîte de confirmation (remplace confirm() du navigateur) ========= */
  const ASK_ICON = { danger: '🗑', warn: '⚠', info: 'ℹ' };
  function ask({ title, text, tone = 'info', ok = 'Confirmer', cancel = 'Annuler', extra = null }) {
    return new Promise(resolve => {
      const d = $('#dlgConfirm'); let done = false;
      $('#cfIcon').textContent = ASK_ICON[tone] || ASK_ICON.info; $('#cfIcon').dataset.tone = tone;
      $('#cfTitle').textContent = title; $('#cfText').textContent = text || '';
      const okb = $('#cfOk'), exb = $('#cfExtra'), cab = $('#cfCancel');
      okb.textContent = ok; okb.className = 'btn ' + (tone === 'danger' ? 'danger-solid' : 'primary');
      cab.textContent = cancel; exb.hidden = !extra; if (extra) exb.textContent = extra;
      const end = v => { if (done) return; done = true; d.removeEventListener('close', onClose); d.close(); resolve(v); };
      const onClose = () => end(false);
      okb.onclick = () => end(true); cab.onclick = () => end(false); exb.onclick = () => end('extra');
      d.addEventListener('close', onClose); d.showModal(); cab.focus();
    });
  }

  /* ========= Administration ========= */
  let admSort = 'recent';
  $('#btnAddr').addEventListener('click', () => guarded(async () => {
    const todo = reports.filter(r => !r.address); let ok = 0;
    if (!todo.length) return toast('Tous les signalements ont déjà une adresse.', 'info');
    const btn = $('#btnAddr'); btn.disabled = true;
    try {
      for (const [i, r] of todo.entries()) {
        btn.textContent = `Adresses… ${i + 1} / ${todo.length}`;
        const a = await utils.reverseAddress(r.lat, r.lng);
        if (a) { replace(await api.updateReport(r.id, { address: a })); ok++; }
        await new Promise(res => setTimeout(res, 250));            // l'API publique limite le rythme
      }
    } finally { btn.disabled = false; btn.textContent = 'Récupérer les adresses manquantes'; }
    render(); await renderAdmin(); toast(`${ok} adresse${ok > 1 ? 's' : ''} ajoutée${ok > 1 ? 's' : ''} sur ${todo.length}.`);
  }));
  $('#admSort').innerHTML = sortOptions('recent');
  $('#admSort').addEventListener('change', ev => { admSort = SORTS[ev.target.value] ? ev.target.value : 'recent'; renderAdmin(); });
  const repRow = r => {
    const c = cats[r.category];
    const thumbs = r.photos.map(ph => ph.url ? `<span class="athumb${ph.approved ? '' : ' pend'}" title="${ph.approved ? 'Photo validée' : 'Photo en attente de validation'}"><img class="photo" src="${esc(ph.url)}" alt="Photo de « ${esc(r.title)} »" referrerpolicy="no-referrer" loading="lazy">${ph.approved ? '' : '<i>en attente</i>'}</span>` : '').join('');
    const state = [r.status === 'progress' ? '<span class="state-tag prog">Pris en charge</span>' : '', r.hidden ? '<span class="state-tag">Masqué</span>' : '', r.status === 'resolved' && r.resolvedBy === 'votes' ? '<span class="state-tag warn">Réparé d’après les votes : à vérifier</span>' : '', r.flags ? `<span class="state-tag warn">⚠ ${Number(r.flags)} alerte${r.flags > 1 ? 's' : ''} d’abus</span>` : ''].join('');
    return `<div class="admin-item cat-${esc(r.category)}"><div class="ai-top"><div class="ai-main">
        <div class="tag-row"><span class="tag"><i></i>${esc(c.label)}</span>${sevTag({ ...r, hidden: false })}${state}</div>
        <b class="ai-title">${esc(r.title)}</b>
        <span class="meta2">📍 ${esc(r.place)}${r.address && r.address.toLowerCase() !== r.place.toLowerCase() ? ' — ' + esc(r.address) : ''} · ${esc(ago(r.createdAt))} · ${Number(r.up)} 👍 ${Number(r.down)} 👎${r.status === 'resolved' ? ` · suppression auto dans ${purgeIn(r)} h` : ''}</span>
        ${r.description ? `<p class="ai-desc">${esc(r.description)}</p>` : '<p class="ai-desc none">Pas de description.</p>'}
      </div>${thumbs ? `<div class="ai-thumbs${r.photos.length > 1 ? ' multi' : ''}">${thumbs}${r.photos.length > 1 ? `<b class="acount" aria-hidden="true">${r.photos.length} photos</b>` : ''}</div>` : ''}</div>
      <div class="btns"><button class="btn small" type="button" data-show data-id="${esc(r.id)}">Afficher</button>${r.hidden ? `<button class="btn small primary" type="button" data-adm="unhide" data-id="${esc(r.id)}">Réafficher</button>`
      : `${r.status === 'resolved' ? '' : statusBtn(r, 'data-adm', ` data-id="${esc(r.id)}"`)}<button class="btn small" type="button" data-adm="${r.status === 'resolved' ? 'reopen' : 'resolve'}" data-id="${esc(r.id)}">${r.status === 'resolved' ? 'Rouvrir' : 'Réparé'}</button><button class="btn small" type="button" data-adm="hide" data-id="${esc(r.id)}">Masquer</button>${r.flags ? `<button class="btn small" type="button" data-adm="clear" data-id="${esc(r.id)}">Rien d’abusif</button>` : ''}`}
      <button class="btn small danger" type="button" data-adm="delete" data-id="${esc(r.id)}">Supprimer</button></div></div>`;
  };

  /* Statistiques : calculées dans le navigateur de l'admin à partir des signalements qu'il peut voir. */
  function renderStats() {
    const all = reports, open = all.filter(r => r.status !== 'resolved' && !r.hidden), prog = open.filter(r => r.status === 'progress').length, done = all.filter(r => r.status === 'resolved');
    const since = d => all.filter(r => Date.now() - new Date(r.createdAt).getTime() < d * 864e5).length;
    const lags = done.map(r => (new Date(r.resolvedAt || r.updatedAt) - new Date(r.createdAt)) / 864e5).filter(x => x >= 0 && isFinite(x));
    const avg = lags.length ? (lags.reduce((a, b) => a + b, 0) / lags.length) : null;
    const kpi = (n, l) => `<div class="kpi"><b>${esc(n)}</b><span>${esc(l)}</span></div>`;
    const bars = (rows, max, cls) => rows.map(([l, n, c]) => `<div class="bar-row"><span>${esc(l)}</span><progress class="bar ${esc(c || cls || '')}" max="${Math.max(1, max)}" value="${n}"></progress><b>${n}</b></div>`).join('');
    const byCat = Object.entries(cats).map(([k, c]) => [c.label, open.filter(r => r.category === k).length, 'cat-' + k]);
    const bySev = Object.entries(severities).map(([k, v]) => [v.label, open.filter(r => r.severity === Number(k)).length, 'sevbar-' + Number(k)]);
    const streets = new Map(); open.forEach(r => { const k = r.place.toLowerCase(); streets.set(k, (streets.get(k) || 0) + 1); });
    const top = [...streets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l, n]) => [l, n, 'cat-autre']);
    const best = open.slice().sort((a, b) => (b.up - b.down) - (a.up - a.down)).slice(0, 3);
    $('#adminStats').innerHTML = `<div class="kpis">${kpi(open.length, prog ? `ouverts, dont ${prog} pris en charge` : 'ouverts')}${kpi(done.length, 'réparés (dernières 24 h)')}${kpi(all.filter(r => r.hidden).length, 'masqués')}${kpi(since(7), 'nouveaux (7 j)')}${kpi(since(30), 'nouveaux (30 j)')}${kpi(avg == null ? '–' : (avg < 1 ? '< 1' : Math.round(avg)) + ' j', 'délai moyen avant réparé')}</div>
      <h4>Ouverts par type</h4>${bars(byCat, Math.max(...byCat.map(x => x[1])))}
      <h4>Ouverts par gravité</h4>${bars(bySev, Math.max(...bySev.map(x => x[1])))}
      <h4>Rues / lieux les plus touchés</h4>${top.length ? bars(top, top[0][1]) : '<span class="hint">Pas encore de données.</span>'}
      <h4>Les plus confirmés</h4>${best.length ? best.map(r => `<div class="bar-row"><span>${esc(r.title)}</span><span class="hint">${esc(r.place)}</span><b>${r.up - r.down}</b></div>`).join('') : '<span class="hint">Pas encore de données.</span>'}`;
  }
  /* CSV : toutes les cellules sont entre guillemets et celles qui commencent par = + - @ sont neutralisées (injection de formules Excel). */
  const csvCell = v => { let t = String(v ?? '').replace(/\r?\n/g, ' '); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
  $('#btnPrint').addEventListener('click', () => {
    const open = reports.filter(r => !r.hidden && r.status !== 'resolved').sort(byPriority);
    const g = n => (severities[n] || {}).label || '';
    $('#printSheet').innerHTML = `<h1>Pithiviers · Signalements ouverts</h1><p>Liste du ${esc(new Date().toLocaleDateString('fr-FR'))} — ${open.length} signalement${open.length > 1 ? 's' : ''}</p>
      <table><thead><tr><th>Gravité</th><th>Type</th><th>Problème</th><th>Lieu</th><th>Avis</th><th>Signalé</th></tr></thead><tbody>${open.map(r =>
      `<tr><td>${esc(g(r.severity))}</td><td>${esc(cats[r.category].label)}</td><td><b>${esc(r.title)}</b>${r.status === 'progress' ? ' (pris en charge)' : ''}${r.description ? '<br>' + esc(r.description) : ''}</td><td>${esc(r.place)}${r.address ? '<br>' + esc(r.address) : ''}<br><small>${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}</small></td><td>+${r.up} / −${r.down}</td><td>${esc(ago(r.createdAt))}</td></tr>`).join('')}</tbody></table>`;
    document.body.classList.add('printing'); $('#dlgAdmin').close();
    setTimeout(() => { window.print(); }, 50);
  });
  addEventListener('afterprint', () => { document.body.classList.remove('printing'); $('#printSheet').innerHTML = ''; });
  $('#btnCsv').addEventListener('click', () => {
    const head = ['id', 'titre', 'type', 'gravite', 'lieu', 'adresse', 'description', 'latitude', 'longitude', 'avis_confirmes', 'avis_infirmes', 'abus', 'statut', 'masque', 'photo', 'cree_le'];
    const rows = reports.map(r => [r.id, r.title, cats[r.category].label, severities[r.severity].label, r.place, r.address, r.description, r.lat, r.lng, r.up, r.down, r.flags, r.status === 'resolved' ? 'réparé' : r.status === 'progress' ? 'pris en charge' : 'ouvert', r.hidden ? 'oui' : 'non', r.photos.length ? `${r.photos.filter(p => p.approved).length} validée(s), ${r.photos.filter(p => !p.approved).length} en attente` : 'non', r.createdAt]);
    const csv = '\ufeff' + [head, ...rows].map(l => l.map(csvCell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'signalements-pithiviers.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  async function renderAdmin() {
    renderStats();
    const pend = reports.flatMap(r => r.photos.filter(p => !p.approved).map(p => ({ r, p })));
    $('#admPhotoCount').textContent = pend.length ? `(${pend.length})` : '';
    $('#adminPhotos').innerHTML = pend.length ? pend.map(({ r, p }) => `<div class="admin-item photo-item"><img class="photo" src="${esc(p.url)}" alt="Photo à valider" loading="lazy" referrerpolicy="no-referrer">
      <div><b>${esc(r.title)}</b><span class="meta2">${esc(r.place)} · ${r.photos.length} photo${r.photos.length > 1 ? 's' : ''}</span></div>
      <div class="btns"><button class="btn small" type="button" data-show data-id="${esc(r.id)}">Afficher</button><button class="btn small primary" type="button" data-ph="ok" data-id="${esc(r.id)}" data-pid="${esc(p.id)}">Valider</button><button class="btn small danger" type="button" data-ph="no" data-id="${esc(r.id)}" data-pid="${esc(p.id)}">Refuser</button></div></div>`).join('')
      : '<span class="hint">Aucune photo en attente.</span>';
    const flagged = reports.filter(r => r.hidden || r.flags > 0 || (r.status === 'resolved' && r.resolvedBy === 'votes'));
    $('#admFlagCount').textContent = flagged.length ? `(${flagged.length})` : '';
    $('#adminFlagged').innerHTML = flagged.length ? flagged.map(repRow).join('') : '<span class="hint">Rien à examiner pour le moment.</span>';
    const all = reports.filter(r => !flagged.includes(r)).sort(SORTS[admSort] || newest).slice(0, 100);
    $('#adminAll').innerHTML = all.length ? all.map(repRow).join('') : `<span class="hint">${flagged.length ? 'Aucun autre signalement : tous sont déjà dans « À examiner » ci-dessus.' : 'Aucun signalement.'}</span>`;
    try {
      const users = await api.adminListUsers();
      $('#adminUsers').innerHTML = users.length ? users.map(u => {
        const id = isUuid(u.id) ? u.id : '', self = id === user.id;
        return `<div class="admin-item"><div><b>${esc(u.display_name || 'Sans pseudo')}</b><span class="meta2">${esc(u.email || '')} · ${Number(u.reports_count) || 0} signalement(s)</span></div>
          <div class="btns"><select data-role="${esc(id)}" aria-label="Rôle"${self ? ' disabled' : ''}><option value="user"${u.role === 'user' ? ' selected' : ''}>Utilisateur</option><option value="admin"${u.role === 'admin' ? ' selected' : ''}>Administrateur</option></select>
          ${self ? '' : `<button class="btn small danger" type="button" data-deluser="${esc(id)}">Supprimer</button>`}</div></div>`;
      }).join('') : '<span class="hint">Aucun compte.</span>';
    } catch (e) { $('#adminUsers').innerHTML = `<span class="hint">${esc(e.message || 'Liste indisponible.')}</span>`; }
  }
  const openAdmin = () => { renderAdmin(); if (!$('#dlgAdmin').open) $('#dlgAdmin').showModal(); };
  $('#btnAdminOpen').addEventListener('click', openAdmin);
  $('#btnAdminFromAcc').addEventListener('click', () => { $('#dlgAccount').close(); openAdmin(); });

  $('#dlgAdmin').addEventListener('click', ev => {
    const sh = ev.target.closest('[data-show]');                       // « Afficher » : on va sur le point et on ouvre sa fiche
    if (sh) { const id = sh.dataset.id; if (!isUuid(id)) return; $('#dlgAdmin').close(); select(id); return; }
    const ph = ev.target.closest('[data-ph]');
    if (ph) {
      const id = ph.dataset.id, pid = ph.dataset.pid; if (!isUuid(id) || !isUuid(pid)) return;
      return void guarded(async () => { replace(await api.adminPhotoDecision(id, pid, ph.dataset.ph === 'ok')); render(); await renderAdmin(); toast(ph.dataset.ph === 'ok' ? 'Photo validée.' : 'Photo refusée et supprimée.'); });
    }
    const a = ev.target.closest('[data-adm]'), du = ev.target.closest('[data-deluser]');
    if (!a && !du) return;
    guarded(async () => {
      if (du) {
        if (!isUuid(du.dataset.deluser)) return;
        const r = await ask({ title: 'Supprimer ce compte ?', text: 'Le compte et ses données personnelles seront effacés. Que faire de ses signalements ?', tone: 'danger', ok: 'Tout supprimer, signalements compris', extra: 'Garder ses signalements (anonymes)' });
        if (!r) return;
        await api.adminDeleteUser(du.dataset.deluser, r === true);
        await loadAll();
      } else {
        const id = a.dataset.id, act = a.dataset.adm; if (!isUuid(id)) return;
        if (act === 'delete') { if (!await ask({ title: 'Supprimer ce signalement ?', text: 'Il sera supprimé définitivement, avec ses photos. Pour seulement le cacher, utilise « Masquer ».', tone: 'danger', ok: 'Supprimer' })) return; await api.deleteReport(id); }
        else if (act === 'clear') {                                      // alerte sans fondement : la base remet le compteur à zéro au réaffichage
          await api.updateReport(id, { hidden: true }); replace(await api.updateReport(id, { hidden: false })); toast('Alertes effacées, le signalement reste en ligne.');
        }
        else replace(await api.updateReport(id, act === 'hide' ? { hidden: true } : act === 'unhide' ? { hidden: false } : { status: STATUS_OF[act] || 'open' }));
        await loadAll();
      }
      await renderAdmin();
    });
  });
  $('#dlgAdmin').addEventListener('change', ev => {
    const s = ev.target.closest('[data-role]'); if (!s || !isUuid(s.dataset.role)) return;
    guarded(async () => {
      const up = s.value === 'admin';
      try {
        if (await ask({ title: up ? 'Donner tous les droits à ce compte ?' : 'Retirer les droits d’administrateur ?', text: up ? 'Il pourra tout voir, modifier et supprimer, et gérer les autres comptes.' : 'Il redeviendra un utilisateur normal.', tone: 'warn', ok: up ? 'Nommer administrateur' : 'Retirer les droits' })) {
          await api.adminSetRole(s.dataset.role, up ? 'admin' : 'user'); toast('Rôle mis à jour.');
        }
      } finally { await renderAdmin(); }                                  // annulé ou refusé : la liste réaffiche le vrai rôle
    });
  });

  /* ========= Divers ========= */
  document.querySelectorAll('dialog').forEach(d => {
    // Clic à côté = fermer, sauf dans les fenêtres où on écrit (un doigt qui glisse ferait tout perdre).
    const typing = ['dlgForm', 'dlgAccount'].includes(d.id);
    d.addEventListener('click', ev => { if ((ev.target === d && !typing) || ev.target.closest('[data-close]')) d.close(); });
  });

  /* ========= Photo en grand au clic (avec flèches s'il y a plusieurs photos) ========= */
  let lbList = [], lbIdx = 0;
  const okSrc = src => /^(https:|blob:|data:image\/)/.test(src || '');
  function lbShow(i) {
    const im = lbList[i]; if (!im || !okSrc(im.src)) return;
    lbZoom(false); lbIdx = i; $('#bigPhoto').src = im.src; $('#bigPhoto').alt = im.alt || 'Photo';
    $('#lbPrev').hidden = i <= 0; $('#lbNext').hidden = i >= lbList.length - 1;     // flèche gauche : s'il y a des photos à gauche ; droite : à droite
    $('#lbCount').hidden = lbList.length < 2; $('#lbCount').textContent = `${i + 1} / ${lbList.length}`;
  }
  /* Agrandir : un clic sur l'image (ou le bouton +) la grossit 2,5 fois à l'endroit touché ; on la fait ensuite glisser. */
  function lbZoom(on, cx, cy) {
    const d = $('#dlgPhoto'), v = $('#lbView'), im = $('#bigPhoto'), b = $('#lbZoom'), was = d.classList.contains('zoomed');
    const label = on ? 'Réduire' : 'Agrandir'; b.classList.toggle('on', on); b.title = label; b.setAttribute('aria-label', label);
    if (on === was) return;
    if (!on) { d.classList.remove('zoomed'); im.style.width = ''; return; }
    const r = im.getBoundingClientRect(); if (!r.width) return;
    const fx = cx == null ? .5 : (cx - r.left) / r.width, fy = cy == null ? .5 : (cy - r.top) / r.height, w = r.width * 2.5, h = r.height * 2.5;
    d.classList.add('zoomed'); im.style.width = Math.round(w) + 'px';
    v.scrollLeft = fx * w - v.clientWidth / 2; v.scrollTop = fy * h - v.clientHeight / 2;
  }
  const lbZoomed = () => $('#dlgPhoto').classList.contains('zoomed');
  $('#lbZoom').addEventListener('click', () => lbZoom(!lbZoomed()));
  let lbDrag = null, lbMoved = false;                                       // à la souris : glisser pour se déplacer (au doigt, le défilement du téléphone suffit)
  $('#lbView').addEventListener('pointerdown', ev => { lbMoved = false; if (ev.pointerType !== 'mouse' || ev.button || !lbZoomed()) return; const v = $('#lbView'); lbDrag = { x: ev.clientX, y: ev.clientY, l: v.scrollLeft, t: v.scrollTop }; ev.preventDefault(); });
  addEventListener('pointermove', ev => { if (!lbDrag) return; const dx = ev.clientX - lbDrag.x, dy = ev.clientY - lbDrag.y; if (Math.abs(dx) + Math.abs(dy) > 5) lbMoved = true; $('#lbView').scrollLeft = lbDrag.l - dx; $('#lbView').scrollTop = lbDrag.t - dy; });
  addEventListener('pointerup', () => { lbDrag = null; });
  $('#bigPhoto').addEventListener('click', ev => { if (lbMoved) { lbMoved = false; return; } lbZoom(!lbZoomed(), ev.clientX, ev.clientY); });
  const lbMove = d => { if ($('#dlgPhoto').open && lbList[lbIdx + d]) lbShow(lbIdx + d); };
  document.addEventListener('click', ev => {
    const im = ev.target.closest && ev.target.closest('img.photo, .photo-item img, img.pg-img');
    if (!im || !okSrc(im.src)) return;
    const box = im.closest('.gallery, .ai-thumbs, .photo-grid');
    lbList = box ? [...box.querySelectorAll('img.photo, img.pg-img')].filter(x => okSrc(x.src)) : [im];
    lbShow(Math.max(0, lbList.indexOf(im)));
    $('#dlgPhoto').showModal();
  });
  $('#lbPrev').addEventListener('click', () => lbMove(-1));
  $('#lbNext').addEventListener('click', () => lbMove(1));
  $('#dlgPhoto').addEventListener('keydown', ev => { if (ev.key === 'ArrowLeft') { lbMove(-1); ev.preventDefault(); } else if (ev.key === 'ArrowRight') { lbMove(1); ev.preventDefault(); } });
  let lbX = null;   // balayage au doigt
  $('#dlgPhoto').addEventListener('touchstart', ev => { lbX = lbZoomed() || ev.touches.length > 1 ? null : ev.touches[0].clientX; }, { passive: true });
  $('#dlgPhoto').addEventListener('touchend', ev => { if (lbX == null) return; const dx = ev.changedTouches[0].clientX - lbX; lbX = null; if (Math.abs(dx) > 50) lbMove(dx < 0 ? 1 : -1); }, { passive: true });
  $('#dlgPhoto').addEventListener('close', () => { lbZoom(false); $('#bigPhoto').removeAttribute('src'); lbList = []; });

  /* ========= Pages légales en fenêtre par-dessus le site ========= */
  const LEGAL_OK = /^legal\/(mentions-legales|confidentialite|cgu|cookies)\.html$/;
  const legalCache = {};
  document.addEventListener('click', async ev => {
    const a = ev.target.closest && ev.target.closest('a[href^="legal/"]');
    if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
    const href = a.getAttribute('href');
    if (!LEGAL_OK.test(href)) return;
    ev.preventDefault();
    try {
      if (!legalCache[href]) {
        const r = await fetch(href, { credentials: 'omit' });
        if (!r.ok) throw new Error('http');
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        const main = doc.querySelector('main.legal'); if (!main) throw new Error('nomain');
        main.querySelectorAll('.back').forEach(n => n.remove());
        legalCache[href] = main;
      }
      const body = $('#legalBody');
      body.replaceChildren(document.importNode(legalCache[href], true));
      const dlg = $('#dlgLegal');
      if (!dlg.open) dlg.showModal();
      body.scrollTop = 0;
    } catch (e) { console.warn('legal', e); location.href = href; }
  });

  /* ========= Aide en 3 écrans (au premier lancement, puis via le bouton « ? ») ========= */
  const meter = l => `<div class="meter l${l}"><i class="on"></i><i${l >= 2 ? ' class="on"' : ''}></i><i${l >= 3 ? ' class="on"' : ''}></i></div>`;
  const HELP = [
    { t: 'Signale en 20 secondes', html: `<div class="help-art steps3"><div><b>1</b><span>Ajoute une photo et le lieu</span></div><div><b>2</b><span>Dis ce qui est dégradé</span></div><div><b>3</b><span>Envoie, c’est en ligne</span></div></div>
      <p>Pas besoin de compte, pas d’attente : ton signalement est visible tout de suite par tout le monde. Tu peux ajouter jusqu’à 4 photos, ou un PDF : les images apparaissent après un contrôle rapide par un administrateur.</p>` },
    { t: 'Deux pouces pour confirmer', html: `<div class="help-art"><div class="votes demo"><span class="vote up" aria-hidden="true">${ico.up}<span>Toujours dégradé</span></span><span class="vote down" aria-hidden="true">${ico.down}<span>Réparé ou faux</span></span></div></div>
      <p><b>Toujours dégradé</b> : tu as vu le problème, il est encore là.<br><b>Réparé ou faux</b> : c’est réglé, ou le signalement est une erreur.</p><p>Un seul avis par personne, que tu peux changer à tout moment. Si quelqu’un a déjà signalé le même problème, confirme-le au lieu d’en créer un deuxième.</p>` },
    { t: 'L’indice de confiance', html: `<div class="help-art trusts"><div>${meter(1)}<span>À confirmer</span></div><div>${meter(2)}<span>Confirmé</span></div><div>${meter(3)}<span>Très fiable</span></div></div>
      <p>La jauge se remplit quand les 👍 dépassent les 👎. Quand les 👎 l’emportent nettement, le signalement passe automatiquement en « réparé », puis il est supprimé 24 h plus tard.</p><p>Un contenu abusif signalé par plusieurs personnes est masqué.</p>` }
  ];
  let helpIdx = 0;
  function paintHelp() {
    const h = HELP[helpIdx];
    $('#helpBody').innerHTML = `<h2 id="helpTitle">${esc(h.t)}</h2>${h.html}`;
    $('#helpDots').innerHTML = HELP.map((_, i) => `<i${i === helpIdx ? ' class="on"' : ''}></i>`).join('');
    $('#helpNext').textContent = helpIdx === HELP.length - 1 ? 'C’est parti' : 'Suivant';
    $('#helpSkip').hidden = helpIdx === HELP.length - 1;
  }
  function openHelp() { helpIdx = 0; paintHelp(); if (!$('#dlgHelp').open) $('#dlgHelp').showModal(); }
  $('#helpNext').addEventListener('click', () => { if (helpIdx < HELP.length - 1) { helpIdx++; paintHelp(); } else $('#dlgHelp').close(); });
  $('#helpSkip').addEventListener('click', () => $('#dlgHelp').close());
  $('#btnHelp').addEventListener('click', openHelp);

  const NOTICE = 'pith_notice_v1', HELP_SEEN = 'pith_help_v1';
  const showNotice = () => { if (!utils.safeGet(localStorage, NOTICE)) $('#notice').hidden = false; };
  $('#noticeOk').addEventListener('click', () => { utils.safeSet(localStorage, NOTICE, '1'); $('#notice').hidden = true; });
  $('#dlgHelp').addEventListener('close', () => { utils.safeSet(localStorage, HELP_SEEN, '1'); showNotice(); if (verifyLater) { verifyLater = false; showVerify(); } });
  let verifyLater = false;                                               // résultat d'un lien reçu par e-mail, à montrer après l'aide
  if (!utils.safeGet(localStorage, HELP_SEEN)) openHelp(); else showNotice();

  /* Installation sur l'écran d'accueil (PWA) */
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});

  function openFromHash() {
    const m = /^#r=(.+)$/.exec(location.hash); if (!m) return;
    let id; try { id = decodeURIComponent(m[1]); } catch { return; }
    if (isUuid(id) && reports.some(r => r.id === id && canSee(r))) return select(id);
    setHash(null); toast('Ce signalement n’est plus en ligne : il a été réparé ou supprimé.', 'info');
  }
  addEventListener('hashchange', openFromHash);

  /* ========= Retour du lien reçu par e-mail : on dit clairement si c'est confirmé ========= */
  const back = (() => {
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    return { confirmed: q.get('confirmed') || '', recovery: q.get('type') === 'recovery', error: q.get('error_code') || h.get('error_code') || q.get('error') || h.get('error') || '' };
  })();
  function showVerify() {
    const lost = back.recovery && !back.error && (!user.id || user.anonymous);   // lien « mot de passe oublié » ouvert dans un autre navigateur que la demande
    if (!back.error && !back.confirmed && !lost) return;
    if ($('#dlgHelp').open) { verifyLater = true; return; }
    const ok = !back.error && !lost;
    $('#verIco').className = 'verify-ico ' + (ok ? 'ok' : 'ko'); $('#verIco').textContent = ok ? '✓' : '!';
    const change = back.confirmed === 'change';
    $('#verTitle').textContent = lost ? 'Ouvre ce lien dans le bon navigateur' : !ok ? 'Lien invalide ou expiré' : (change ? 'Confirmation enregistrée' : 'Adresse e-mail confirmée');
    $('#verText').textContent = lost ? 'Pour ta sécurité, le lien ne marche que dans le navigateur où tu as demandé le nouveau mot de passe. Copie le lien de l’e-mail et colle-le dans ce navigateur, ou refais la demande ici.'
      : ok && change
      ? 'Merci ! Si tu as aussi reçu un e-mail sur ton ancienne adresse, clique sur son lien pour finaliser le changement.'
      : ok
      ? (user.id && !user.anonymous ? `Merci ! Ton compte (${user.email || ''}) est actif et tu es connecté. Tes signalements et tes avis sont conservés.` : 'Merci ! Ton compte est actif. Connecte-toi avec ton e-mail et ton mot de passe.')
      : 'Ce lien a expiré ou a déjà été utilisé. Si ton compte existe déjà, connecte-toi ; sinon, recrée-le depuis le bouton compte.';
    $('#dlgVerify').showModal();
  }
  const cleanUrl = () => { if (back.confirmed || back.recovery || back.error || /[?&]code=/.test(location.search)) { try { history.replaceState(null, '', location.pathname); } catch { /* file:// */ } } };

  /* ========= Démarrage ========= */
  renderChips(); render(); layoutSheet();
  api.init().finally(() => { starting = false; }).then(loadAll).then(() => { showVerify(); cleanUrl(); }).then(openFromHash).catch(e => toast(e && e.message ? e.message : 'Connexion au serveur impossible.', 'error'));
})();

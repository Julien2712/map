'use strict';
/* Interface : carte, liste, fiche, formulaire et modération. */
(() => {
  const { config, cats, utils, store, auth } = Pith;
  const { $, esc, fmtDate, todayISO, addDays, toast } = utils;

  let events = store.load();
  const persist = () => store.save(events);

  /* ========= Carte ========= */
  const map = L.map('map', {
    center: config.CENTER, zoom: 15, minZoom: 12, maxZoom: 19,
    maxBounds: config.BOUNDS.pad(0.2), maxBoundsViscosity: 0.9, zoomControl: false
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>'
  }).addTo(map);

  const layer = L.layerGroup().addTo(map);
  let selectedId = null, picking = false, pickedLatLng = null, pickMarker = null, openedAt = 0;
  const filter = { cats: new Set(), q: '' };

  const pinIcon = (cat, active) => L.divIcon({
    className: 'pin' + (active ? ' active' : ''), html: `<span class="cat-${cat}"></span>`,
    iconSize: [30, 30], iconAnchor: [15, 28]
  });

  /* ========= Rendu ========= */
  const byDate = (a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99'));

  function visible() {
    const q = filter.q.toLowerCase(), t = todayISO();
    return events
      .filter(e => e.status === 'approved' && e.date >= t)
      .filter(e => !filter.cats.size || filter.cats.has(e.cat))
      .filter(e => !q || (e.title + ' ' + e.place + ' ' + e.desc).toLowerCase().includes(q))
      .sort(byDate);
  }

  function renderChips() {
    $('#chips').innerHTML = Object.entries(cats).map(([k, c]) =>
      `<button type="button" class="chip cat-${k}" data-cat="${k}" aria-pressed="${filter.cats.has(k)}"><i></i>${esc(c.label)}</button>`).join('');
    $('#fCat').innerHTML = Object.entries(cats).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('');
  }

  function renderList() {
    const list = visible();
    $('#list').innerHTML = list.length ? list.map(e =>
      `<button type="button" class="evt cat-${e.cat}" data-id="${esc(e.id)}" aria-current="${e.id === selectedId}">
        <div class="date-badge"><b>${esc(fmtDate(e.date, { day: 'numeric' }))}</b><span>${esc(fmtDate(e.date, { month: 'short' }))}</span></div>
        <div><h3>${esc(e.title)}</h3><p>${e.time ? esc(e.time) + ' · ' : ''}${esc(e.place)}</p></div></button>`).join('')
      : '<div class="empty">Aucun événement ne correspond.<br>Pourquoi pas en proposer un ?</div>';
  }

  function renderMarkers() {
    layer.clearLayers();
    visible().forEach(e => {
      L.marker([e.lat, e.lng], { icon: pinIcon(e.cat, e.id === selectedId), title: e.title, keyboard: true })
        .on('click', () => select(e.id, false)).addTo(layer);
    });
  }

  function renderCard() {
    const e = events.find(x => x.id === selectedId && x.status === 'approved');
    const card = $('#card');
    document.body.classList.toggle('has-card', !!e);
    if (!e) { card.innerHTML = ''; return; }
    const c = cats[e.cat];
    card.className = `float card cat-${e.cat}`;
    card.innerHTML = `<div class="card-band"></div><div class="card-inner">
      <button class="btn small icon close" type="button" data-act="close" aria-label="Fermer la fiche">✕</button>
      <span class="tag"><i></i>${esc(c.label)}</span>
      <h2>${esc(e.title)}</h2>
      <div class="meta"><span>📅 ${esc(fmtDate(e.date, { weekday: 'long', day: 'numeric', month: 'long' }))}${e.time ? ' · ' + esc(e.time) : ''}</span><span>📍 ${esc(e.place)}</span></div>
      ${e.desc ? `<p class="desc">${esc(e.desc)}</p>` : ''}
      <div class="card-actions"><a class="btn small primary" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/directions?to=${e.lat.toFixed(5)}%2C${e.lng.toFixed(5)}">Itinéraire</a></div></div>`;
  }

  const render = () => { renderMarkers(); renderList(); renderCard(); };

  function select(id, fly = true) {
    selectedId = id;
    const e = events.find(x => x.id === id);
    render();
    if (e && fly) map.flyTo([e.lat, e.lng], Math.max(map.getZoom(), 16), { duration: .6 });
  }
  const deselect = () => { selectedId = null; render(); };

  /* ========= Filtres et liste ========= */
  $('#chips').addEventListener('click', ev => {
    const b = ev.target.closest('[data-cat]'); if (!b) return;
    const k = b.dataset.cat; filter.cats.has(k) ? filter.cats.delete(k) : filter.cats.add(k);
    renderChips(); render();
  });
  $('#search').addEventListener('input', ev => { filter.q = ev.target.value.trim().slice(0, 60); render(); });
  $('#list').addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b) select(b.dataset.id); });
  $('#card').addEventListener('click', ev => { if (ev.target.closest('[data-act="close"]')) deselect(); });
  $('#sheetToggle').addEventListener('click', () => {
    const collapsed = $('#panel').classList.toggle('collapsed');
    $('#sheetToggle').setAttribute('aria-expanded', String(!collapsed));
  });
  if (matchMedia('(max-width:760px)').matches) $('#panel').classList.add('collapsed');

  /* ========= Choix d'un point sur la carte ========= */
  map.on('click', e => {
    if (picking) { pickedLatLng = e.latlng; endPick(); return; }
    if (selectedId) deselect();
  });

  function showPicked() {
    if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; }
    if (pickedLatLng) {
      pickMarker = L.circleMarker(pickedLatLng, { radius: 9, color: '#fff', weight: 3, fillColor: '#c0623a', fillOpacity: 1, className: 'picked' }).addTo(map);
      $('#pickInfo').textContent = 'Point choisi ✓';
    } else $('#pickInfo').textContent = 'Par défaut : centre-ville';
  }
  function startPick() { picking = true; document.body.classList.add('picking'); $('#dlgForm').close(); }
  function endPick() { picking = false; document.body.classList.remove('picking'); showPicked(); $('#dlgForm').showModal(); }
  $('#pickBtn').addEventListener('click', startPick);
  $('#cancelPick').addEventListener('click', endPick);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && picking) endPick(); });

  /* ========= Proposer un événement ========= */
  $('#btnAdd').addEventListener('click', () => {
    $('#form').reset(); pickedLatLng = null; showPicked(); $('#formErr').textContent = '';
    $('#fDate').min = todayISO(); $('#fDate').value = addDays(7);
    $('#formLead').textContent = auth.isAdmin() ? 'Connecté en modération : publication immédiate.' : 'Il sera publié après validation par la modération.';
    openedAt = Date.now(); $('#dlgForm').showModal(); $('#fTitle').focus();
  });

  $('#form').addEventListener('submit', ev => {
    ev.preventDefault();
    const fd = new FormData(ev.target), err = $('#formErr');
    err.textContent = '';
    if (fd.get('website')) return;                                          // piège anti-robots
    if (Date.now() - openedAt < 3000) { err.textContent = 'Un instant… réessaie dans quelques secondes.'; return; }
    const last = Number(utils.safeGet(localStorage, 'pith_last_post') || 0);
    if (!auth.isAdmin() && Date.now() - last < config.POST_GAP_MS) { err.textContent = 'Merci de patienter un peu avant un nouvel envoi.'; return; }

    const ll = pickedLatLng || { lat: config.CENTER[0], lng: config.CENTER[1] };
    const e = store.clean({
      id: utils.uid(), title: fd.get('title'), cat: fd.get('cat'), date: fd.get('date'), time: fd.get('time') || '',
      place: fd.get('place'), desc: fd.get('desc'), lat: ll.lat, lng: ll.lng, status: auth.isAdmin() ? 'approved' : 'pending'
    });
    if (!e || e.title.length < 3) { err.textContent = 'Renseigne au moins un titre (3 caractères) et une date.'; return; }
    if (!e.place) { err.textContent = 'Indique le lieu.'; return; }
    if (e.date < todayISO()) { err.textContent = 'La date doit être aujourd’hui ou plus tard.'; return; }

    events.push(e); persist(); utils.safeSet(localStorage, 'pith_last_post', String(Date.now()));
    $('#dlgForm').close(); render();
    toast(e.status === 'approved' ? 'Événement publié.' : 'Merci ! Ton événement sera visible après validation.');
    if (e.status === 'approved') select(e.id);
  });

  /* ========= Modération ========= */
  $('#btnAdmin').addEventListener('click', () => {
    if (auth.isAdmin()) return openAdmin();
    $('#loginErr').textContent = ''; $('#lPass').value = ''; $('#dlgLogin').showModal(); $('#lPass').focus();
  });

  $('#loginForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const res = await auth.login($('#lPass').value);
    $('#lPass').value = '';
    if (res.ok) { $('#dlgLogin').close(); openAdmin(); } else $('#loginErr').textContent = res.message;
  });

  function adminRow(e, pending) {
    return `<div class="admin-item"><div><b>${esc(e.title)}</b><span>${esc(fmtDate(e.date, { day: 'numeric', month: 'short', year: 'numeric' }))} · ${esc(e.place)}</span></div>
      <div class="btns">${pending ? `<button class="btn small primary" type="button" data-ok="${esc(e.id)}">Valider</button>` : ''}
      <button class="btn small danger" type="button" data-del="${esc(e.id)}">${pending ? 'Refuser' : 'Supprimer'}</button></div></div>`;
  }
  function renderAdmin() {
    const p = events.filter(e => e.status === 'pending').sort(byDate), l = events.filter(e => e.status === 'approved').sort(byDate);
    $('#adminPending').innerHTML = p.length ? p.map(e => adminRow(e, true)).join('') : '<span class="hint">Rien à valider.</span>';
    $('#adminLive').innerHTML = l.length ? l.map(e => adminRow(e, false)).join('') : '<span class="hint">Aucun événement publié.</span>';
  }
  function openAdmin() { renderAdmin(); if (!$('#dlgAdmin').open) $('#dlgAdmin').showModal(); }

  $('#dlgAdmin').addEventListener('click', ev => {
    const ok = ev.target.closest('[data-ok]'), del = ev.target.closest('[data-del]');
    if (!ok && !del) return;
    if (!auth.isAdmin()) { $('#dlgAdmin').close(); return toast('Session expirée.'); }
    if (ok) { const e = events.find(x => x.id === ok.dataset.ok); if (e) e.status = 'approved'; }
    else { events = events.filter(x => x.id !== del.dataset.del); if (selectedId === del.dataset.del) selectedId = null; }
    persist(); renderAdmin(); render();
  });
  $('#btnLogout').addEventListener('click', () => { auth.logout(); $('#dlgAdmin').close(); toast('Déconnecté.'); });

  /* ========= Divers ========= */
  document.querySelectorAll('dialog').forEach(d => {
    d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('[data-close]')) d.close(); });
  });
  addEventListener('storage', ev => { if (ev.key === config.STORE_KEY) { events = store.load(); render(); } });

  renderChips(); render();
})();

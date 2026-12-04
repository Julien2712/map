'use strict';
/* Couche de données. Aujourd'hui : localStorage.
   Demain : remplacer le contenu de load/save par des appels à l'API / base de données. */
Pith.store = (() => {
  const { config, cats, utils } = Pith;

  /* Valide et nettoie un événement venant de n'importe quelle source (stockage, formulaire, API). */
  function clean(o) {
    if (!o || typeof o !== 'object') return null;
    const str = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
    const e = {
      id: str(o.id, 40) || utils.uid(),
      title: str(o.title, 80),
      cat: cats[o.cat] ? o.cat : 'fete',
      date: /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : '',
      time: /^\d{2}:\d{2}$/.test(o.time) ? o.time : '',
      place: str(o.place, 80),
      org: str(o.org, 60),
      free: o.free === true,
      recur: o.recur === 'weekly' ? 'weekly' : '',
      desc: str(o.desc, 500),
      lat: Number(o.lat),
      lng: Number(o.lng),
      status: o.status === 'pending' ? 'pending' : 'approved'
    };
    if (!e.title || !e.date || !isFinite(e.lat) || !isFinite(e.lng)) return null;
    if (!config.BOUNDS.contains([e.lat, e.lng])) return null;
    return e;
  }

  function load() {
    try {
      const raw = JSON.parse(utils.safeGet(localStorage, config.STORE_KEY) || 'null');
      if (Array.isArray(raw)) return raw.map(clean).filter(Boolean);
    } catch { /* données corrompues : on repart des exemples */ }
    return Pith.seed().map(clean).filter(Boolean);
  }

  function save(events) {
    utils.safeSet(localStorage, config.STORE_KEY, JSON.stringify(events));
  }

  /* Date effective : pour un événement hebdomadaire, la prochaine occurrence à partir d'aujourd'hui. */
  function when(e) {
    const t = utils.todayISO();
    if (e.recur !== 'weekly' || e.date >= t) return e.date;
    const base = new Date(e.date + 'T12:00:00'), now = new Date(t + 'T12:00:00');
    base.setDate(base.getDate() + Math.ceil(Math.round((now - base) / 864e5) / 7) * 7);
    return utils.iso(base);
  }

  /* Favoris : propres à chaque visiteur, gardés dans son navigateur. */
  const FAV_KEY = 'pith_favs_v1';
  function loadFavs() {
    try {
      const a = JSON.parse(utils.safeGet(localStorage, FAV_KEY) || '[]');
      return new Set(Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.length <= 40) : []);
    } catch { return new Set(); }
  }
  const saveFavs = set => utils.safeSet(localStorage, FAV_KEY, JSON.stringify([...set]));

  return { clean, load, save, when, loadFavs, saveFavs };
})();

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

  return { clean, load, save };
})();

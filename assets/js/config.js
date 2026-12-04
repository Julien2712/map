'use strict';
/* Configuration générale du site. Namespace global unique : window.Pith */
window.Pith = {
  config: {
    CENTER: [48.1736, 2.2513],                                   // Place du Martroi, Pithiviers
    BOUNDS: L.latLngBounds([48.10, 2.13], [48.25, 2.38]),
    STORE_KEY: 'pith_events_v1',
    /* FAÇADE : SHA-256 du mot de passe « pithiviers2026 », visible dans le code source.
       À remplacer par une vraie authentification côté serveur (voir docs/ROADMAP.md). */
    ADMIN_HASH: 'c769cf141a4bdb02c94ca75b3ffc4d8fbcd2516cd3a057bfd4a442e80a45e513',
    MAX_FAILS: 5,
    LOCK_MS: 5 * 60 * 1000,
    SESSION_MS: 30 * 60 * 1000,
    POST_GAP_MS: 30 * 1000,
    WALK_M_PER_MIN: 80                                           // ~ 4,8 km/h
  },
  cats: {
    culture: { label: 'Culture' },
    fete:    { label: 'Fête & animation' },
    sport:   { label: 'Sport' },
    marche:  { label: 'Marché' },
    nature:  { label: 'Nature' }
  }
};

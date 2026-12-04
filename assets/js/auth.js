'use strict';
/* Authentification de modération — FAÇADE côté navigateur uniquement.
   Ne protège rien en vrai : à remplacer par une connexion serveur. */
Pith.auth = (() => {
  const { config, utils } = Pith;
  const SESSION = 'pith_admin', LOCK = 'pith_lock';

  const isAdmin = () => Number(utils.safeGet(sessionStorage, SESSION) || 0) > Date.now();
  const logout = () => utils.safeDel(sessionStorage, SESSION);

  /* Renvoie { ok:true } ou { ok:false, message } */
  async function login(password) {
    let lock = {};
    try { lock = JSON.parse(utils.safeGet(localStorage, LOCK) || '{}'); } catch { /* ignore */ }
    if (lock.until && lock.until > Date.now()) {
      return { ok: false, message: `Trop d'essais. Réessaie dans ${Math.ceil((lock.until - Date.now()) / 60000)} min.` };
    }
    let hash;
    try { hash = await utils.sha256(password); }
    catch { return { ok: false, message: 'Connexion indisponible sur cette page (HTTPS requis).' }; }

    if (hash === config.ADMIN_HASH) {
      utils.safeSet(localStorage, LOCK, '{}');
      utils.safeSet(sessionStorage, SESSION, String(Date.now() + config.SESSION_MS));
      return { ok: true };
    }
    const fails = (lock.fails || 0) + 1;
    const blocked = fails >= config.MAX_FAILS;
    utils.safeSet(localStorage, LOCK, JSON.stringify(blocked ? { fails: 0, until: Date.now() + config.LOCK_MS } : { fails }));
    return { ok: false, message: blocked ? 'Trop d’essais : accès bloqué 5 minutes.' : 'Mot de passe incorrect.' };
  }

  return { isAdmin, login, logout };
})();

'use strict';
/* Vérification anti-robot Cloudflare Turnstile (gratuite, sans cookie, sans pistage publicitaire).
   Désactivée tant que TURNSTILE_SITEKEY est vide. Le jeton est vérifié par Supabase Auth
   (Authentication > Attack Protection > CAPTCHA), pas par ce code : il ne protège donc pas « pour du beurre ». */
Pith.captcha = (() => {
  const { config } = Pith;
  const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  let loading;

  function load() {
    if (window.turnstile) return Promise.resolve();
    if (!loading) loading = new Promise((ok, ko) => {
      const s = document.createElement('script'); s.src = SRC; s.async = true; s.referrerPolicy = 'strict-origin';
      s.onload = () => ok(); s.onerror = () => { loading = null; ko(new Error('Vérification anti-robot indisponible. Réessaie.')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  /* Renvoie un jeton neuf (un jeton ne sert qu'une fois) ou undefined si le captcha n'est pas activé. */
  async function token() {
    if (!config.TURNSTILE_SITEKEY) return undefined;
    await load();
    // Une fenêtre modale rend tout le reste de la page intouchable : la case à cocher doit donc être DANS la fenêtre ouverte au premier plan.
    const box = document.getElementById('captcha'), home = document.body;
    const front = document.elementFromPoint(innerWidth / 2, innerHeight / 2), open = document.querySelectorAll('dialog[open]');
    ((front && front.closest('dialog[open]')) || open[open.length - 1] || home).appendChild(box);
    return new Promise((resolve, reject) => {
      let id, done = false;
      const end = (fn, v) => { if (done) return; done = true; clearTimeout(t); try { window.turnstile.remove(id); } catch { /* déjà retiré */ } home.appendChild(box); fn(v); };
      const t = setTimeout(() => end(reject, new Error('La vérification anti-robot a expiré. Réessaie.')), 45000);
      id = window.turnstile.render(box, {
        sitekey: config.TURNSTILE_SITEKEY, appearance: 'interaction-only', language: 'fr', theme: 'light',
        callback: tk => end(resolve, tk),
        'error-callback': () => end(reject, new Error('Vérification anti-robot impossible. Réessaie.')),
        'timeout-callback': () => end(reject, new Error('La vérification anti-robot a expiré. Réessaie.'))
      });
    });
  }
  return { token, enabled: () => !!config.TURNSTILE_SITEKEY };
})();

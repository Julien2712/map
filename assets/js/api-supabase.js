'use strict';
/* Backend Supabase. Chaque visiteur reçoit en silence une session ANONYME (pas de compte, pas d'e-mail) :
   elle sert à retrouver ses signalements, à ne voter qu'une fois et à limiter les abus.
   Un compte (e-mail + mot de passe) est facultatif et se « branche » sur cette session. */
Pith.backends = Pith.backends || {};
Pith.backends.supabase = (() => {
  const { config, model, utils } = Pith;
  const COLS = 'id,title,category,severity,place,address,description,lat,lng,up_count,down_count,flag_count,status,resolved_by,resolved_at,hidden,created_at,updated_at';
  const listeners = [];
  // Avant init() (ou si la bibliothèque n'a pas pu se charger), toute action renvoie un message clair.
  let sb = new Proxy({}, { get() { throw new Error('Connexion au serveur impossible. Recharge la page.'); } });
  let pendingSignup = null, cur = { id: null, anonymous: true, email: null, role: null, name: null };

  // Traduit les erreurs techniques en messages clairs (les messages de la base sont déjà en français).
  function fail(error, fallback) {
    if (!error) return null;
    const m = String(error.message || '');
    if (error.code === '42501' || /permission denied|row-level security/i.test(m)) return new Error('Action non autorisée.');
    if (error.code === 'P0001' || error.code === '22023' || error.code === '23514') {
      if (/reports_status_check/.test(m)) return new Error('Lance d’abord dans Supabase le SQL « status_progress » pour activer ce statut.');
      if (error.code === '23514') return new Error('Certaines valeurs ne sont pas acceptées.');
      return new Error(m);
    }
    if (/Failed to fetch|NetworkError|network/i.test(m)) return new Error('Connexion impossible. Vérifie ta connexion internet.');
    if (/Invalid login credentials/i.test(m)) return new Error('E-mail ou mot de passe incorrect.');
    if (/already registered|already been registered/i.test(m)) return new Error('Un compte existe déjà avec cet e-mail.');
    if (/password/i.test(m) && /(weak|short|least|characters|pwned|compromised)/i.test(m)) return new Error('Mot de passe trop faible : 10 caractères minimum, évite les mots de passe courants.');
    if (/rate limit|too many/i.test(m) || error.status === 429) return new Error('Trop de tentatives. Réessaie dans quelques minutes.');
    return new Error(fallback || 'Une erreur est survenue. Réessaie.');
  }
  const check = (r, fb) => { if (r.error) throw fail(r.error, fb); return r.data; };

  async function refreshUser() {
    const { data } = await sb.auth.getSession();
    const u = data && data.session && data.session.user;
    if (!u) { cur = { id: null, anonymous: true, email: null, role: null, name: null }; return; }
    cur = { id: u.id, anonymous: !!u.is_anonymous, email: u.email || null, role: null, name: null };
    if (!cur.anonymous) {
      const read = () => sb.from('profiles').select('role,display_name').eq('id', u.id).maybeSingle();
      let p = await read();
      if (!p.data) { await sb.rpc('complete_signup'); p = await read(); }  // crée le profil la 1re fois seulement
      if (p.data) { cur.role = p.data.role === 'admin' ? 'admin' : 'user'; cur.name = p.data.display_name || null; }
    }
  }
  /* La session anonyme n'est créée qu'à la 1re action (signaler, voter…), pas à la simple visite :
     moins de données, et le captcha n'est demandé qu'à ceux qui agissent. */
  async function ensureSession() {
    const { data } = await sb.auth.getSession();
    if (data.session && data.session.user.id === cur.id) return;          // session déjà connue : rien à recharger
    if (!data.session) {
      const captchaToken = await Pith.captcha.token();
      check(await sb.auth.signInAnonymously(captchaToken ? { options: { captchaToken } } : undefined), 'Impossible d’ouvrir une session.');
    }
    await refreshUser();
  }
  const ghost = () => !cur.id;                                           // pas encore de session : rien à lire côté « mes données »

  const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
  /* Liens de photos déjà obtenus, réutilisés pendant 50 min : la même image n'est pas retéléchargée à chaque vote. Vidé quand on change de session. */
  const signed = new Map();

  /* Ajoute à chaque signalement sa photo (si on a le droit de la voir : validée, ou la nôtre, ou on est admin). */
  async function withPhotos(raw) {
    const list = raw || [], ids = list.map(r => r.id).filter(utils.isUuid);
    if (!ids.length) return [];
    // Par paquets de 100 : au-delà, l'adresse de la requête serait trop longue et les photos ne s'afficheraient plus.
    const ph = (await Promise.all(chunks(ids, 100).map(part => sb.from('report_photos').select('id,report_id,path,approved').in('report_id', part).order('created_at')))).flatMap(r => r.data || []);
    /* Photos privées : un lien temporaire (2 h) par photo, que le serveur n'accorde que si on a le droit de la voir. */
    const now = Date.now(), paths = ph.map(x => x.path).filter(x => typeof x === 'string' && model.PATH.test(x) && !(signed.has(x) && signed.get(x).until > now));
    await Promise.all(chunks(paths, 500).map(async part => {
      const sg = await sb.storage.from('report-photos').createSignedUrls(part, 7200);
      for (const x of (sg.data || [])) if (x && !x.error && x.path && x.signedUrl) signed.set(x.path, { url: x.signedUrl, until: now + 3000e3 });
    }));
    const by = new Map();
    for (const x of ph) { if (!by.has(x.report_id)) by.set(x.report_id, []); by.get(x.report_id).push({ id: x.id, path: x.path, approved: x.approved === true, signed: (signed.get(x.path) || {}).url }); }
    return list.map(r => model.fromRow({ ...r, photos: by.get(r.id) || [] })).filter(Boolean);
  }
  const one = async id => (await withPhotos([check(await sb.from('reports').select(COLS).eq('id', id).single())]))[0];

  return {
    name: 'supabase',
    async init() {
      if (!window.supabase) throw new Error('Connexion au serveur impossible. Recharge la page.');
      sb = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
      });
      // setTimeout : on n'appelle jamais Supabase depuis son propre rappel (risque de blocage connu).
      sb.auth.onAuthStateChange(event => { if (event === 'INITIAL_SESSION') return; if (event === 'SIGNED_OUT') signed.clear(); setTimeout(async () => { if (event !== 'TOKEN_REFRESHED') await refreshUser().catch(() => {}); listeners.forEach(f => f(event)); }, 0); });
      await refreshUser();
    },
    user() { return { ...cur }; },
    onAuthChange(f) { listeners.push(f); },

    async listReports() {
      const r = await sb.from('reports').select(COLS).order('created_at', { ascending: false }).limit(1000);
      return withPhotos(check(r, 'Impossible de charger les signalements.'));
    },
    async myReportIds() { if (ghost()) return new Set(); const r = check(await sb.from('report_owners').select('report_id')); return new Set(r.map(x => x.report_id).filter(utils.isUuid)); },
    async myVotes() { if (ghost()) return new Map(); const r = check(await sb.from('report_votes').select('report_id,value')); return new Map(r.filter(x => utils.isUuid(x.report_id)).map(x => [x.report_id, x.value === -1 ? -1 : 1])); },
    async myFlags() { if (ghost()) return new Set(); const r = check(await sb.from('report_flags').select('report_id')); return new Set(r.map(x => x.report_id).filter(utils.isUuid)); },

    /* Envoie une photo déjà réduite (JPEG) dans son dossier personnel et renvoie son chemin. */
    async uploadPhoto(blob) {
      await ensureSession();
      const path = `${cur.id}/${utils.uid()}.jpg`;
      const r = await sb.storage.from('report-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' });
      if (r.error) throw new Error(/exceeded|too large|size/i.test(r.error.message || '') ? 'Photo trop lourde.' : (/policy|row-level|security/i.test(r.error.message || '') ? 'Trop de photos envoyées, réessaie plus tard.' : 'Envoi de la photo impossible.'));
      return path;
    },
    /* Rattache une photo à un signalement (4 maximum). Elle reste invisible du public jusqu'à validation par un admin. */
    async addPhoto(id, path) {
      check(await sb.from('report_photos').insert({ report_id: id, path }), 'Impossible d’ajouter la photo (4 maximum par signalement).');
      return one(id);
    },
    async removePhoto(reportId, photoId) {
      if (!utils.isUuid(photoId)) throw new Error('Photo invalide.');
      const old = (await sb.from('report_photos').select('path').eq('id', photoId).maybeSingle()).data;
      check(await sb.from('report_photos').delete().eq('id', photoId), 'Impossible de retirer la photo.');
      if (old && old.path) this.removePhotos([old.path]);
      return one(reportId);
    },
    async adminPhotoDecision(reportId, photoId, approve) {
      if (!utils.isUuid(photoId)) throw new Error('Photo invalide.');
      if (approve) { check(await sb.from('report_photos').update({ approved: true }).eq('id', photoId), 'Validation impossible.'); return one(reportId); }
      return this.removePhoto(reportId, photoId);
    },
    async removePhotos(paths) {
      const ok = (paths || []).filter(p => typeof p === 'string' && model.PATH.test(p));
      if (ok.length) await sb.storage.from('report-photos').remove(ok).catch(() => {});   // au mieux : l'échec n'empêche rien
    },
    async createReport(d) {
      await ensureSession();
      const r = await sb.from('reports').insert({ title: d.title, category: d.category, severity: d.severity, place: d.place, address: d.address ?? null, description: d.description, lat: d.lat, lng: d.lng }).select(COLS).single();
      return model.fromRow(check(r, 'Impossible d’enregistrer le signalement.'));
    },
    async updateReport(id, patch) {
      const allowed = ['title', 'category', 'severity', 'place', 'address', 'description', 'lat', 'lng', 'status', 'hidden'];
      const p = {}; for (const k of allowed) if (k in patch) p[k] = patch[k];
      const r = check(await sb.from('reports').update(p).eq('id', id).select(COLS), 'Impossible de modifier.');
      if (!r.length) throw new Error('Action non autorisée.');
      return (await withPhotos([r[0]]))[0];
    },
    async deleteReport(id) {
      const olds = ((await sb.from('report_photos').select('path').eq('report_id', id)).data || []).map(x => x.path);
      const r = check(await sb.from('reports').delete().eq('id', id).select('id'), 'Impossible de supprimer.');
      if (!r.length) throw new Error('Action non autorisée.');
      this.removePhotos(olds);
    },
    async vote(id, value) {
      await ensureSession();
      if (value === 0) check(await sb.from('report_votes').delete().eq('report_id', id).eq('voter', cur.id));
      else check(await sb.from('report_votes').upsert({ report_id: id, voter: cur.id, value: value > 0 ? 1 : -1 }, { onConflict: 'report_id,voter' }), 'Impossible d’enregistrer ton avis.');
      return one(id);
    },
    async flag(id) {
      await ensureSession();
      const r = await sb.from('report_flags').insert({ report_id: id, user_id: cur.id });
      if (r.error && r.error.code !== '23505') throw fail(r.error, 'Impossible de signaler.');
      const g = await sb.from('reports').select(COLS).eq('id', id).maybeSingle();
      return g.data ? (await withPhotos([g.data]))[0] : null;
    },
    async nearby(lat, lng, radius) {
      const r = check(await sb.rpc('nearby_reports', { p_lat: lat, p_lng: lng, p_radius: radius }));
      return r.map(x => ({ id: x.id, title: String(x.title).slice(0, 80), category: x.category, severity: Number(x.severity), place: String(x.place).slice(0, 80), up: Number(x.up_count) || 0, down: Number(x.down_count) || 0, distance: Number(x.distance_m) || 0 }))
        .filter(x => utils.isUuid(x.id) && Pith.cats[x.category] && Pith.severities[x.severity]);
    },

    async signUp({ email, password, displayName }) {
      pendingSignup = { email, type: cur.anonymous && cur.id ? 'email_change' : 'signup' };
      const meta = { display_name: displayName || '', accepted_terms: 'true', terms_version: config.TERMS_VERSION };
      if (cur.anonymous && cur.id) {                                      // on garde la session : ses signalements suivent
        check(await sb.auth.updateUser({ email, password, data: meta }, { emailRedirectTo: location.origin + location.pathname + '?confirmed=1' }), 'Création du compte impossible.');
      } else {
        const captchaToken = await Pith.captcha.token();
        check(await sb.auth.signUp({ email, password, options: { data: meta, emailRedirectTo: location.origin + location.pathname + '?confirmed=1', ...(captchaToken ? { captchaToken } : {}) } }), 'Création du compte impossible.');
      }
      return { needsConfirmation: true, email };
    },
    async confirmSignup(code) {
      if (!pendingSignup) throw new Error('Recommence l’inscription.');
      if (!/^\d{6,10}$/.test(code)) throw new Error('Le code est composé de chiffres uniquement.');
      check(await sb.auth.verifyOtp({ email: pendingSignup.email, token: code, type: pendingSignup.type }), 'Code incorrect ou expiré.');
      pendingSignup = null; await refreshUser();
    },
    async signIn({ email, password }) { const captchaToken = await Pith.captcha.token(); check(await sb.auth.signInWithPassword({ email, password, ...(captchaToken ? { options: { captchaToken } } : {}) })); await refreshUser(); },
    async signOut() { await sb.auth.signOut(); await refreshUser(); },
    async resetPassword(email) { const captchaToken = await Pith.captcha.token(); check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '?type=recovery', ...(captchaToken ? { captchaToken } : {}) }), 'Envoi impossible.'); },
    /* Changement de mot de passe / d'e-mail : code à 6 chiffres envoyé à l'adresse actuelle, saisi sur le site. */
    async sendCode() {
      if (ghost() || cur.anonymous || !cur.email) throw new Error('Connecte-toi d’abord.');
      const captchaToken = await Pith.captcha.token();
      check(await sb.auth.signInWithOtp({ email: cur.email, options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) } }), 'Envoi impossible, réessaie dans une minute.');
    },
    async verifyCode(code) {
      if (!/^\d{6,10}$/.test(code)) throw new Error('Le code est composé de chiffres uniquement.');
      check(await sb.auth.verifyOtp({ email: cur.email, token: code, type: 'email' }), 'Code incorrect ou expiré.');
      await refreshUser();
    },
    async changeEmail(email) {
      if (ghost() || cur.anonymous) throw new Error('Connecte-toi d’abord.');
      check(await sb.auth.updateUser({ email }), 'Changement impossible.');
      return { pending: true };
    },
    async confirmNewEmail(email, code) {
      if (!/^\d{6,10}$/.test(code)) throw new Error('Le code est composé de chiffres uniquement.');
      check(await sb.auth.verifyOtp({ email, token: code, type: 'email_change' }), 'Code incorrect ou expiré.');
      await refreshUser();
    },
    async updatePassword(pw) { check(await sb.auth.updateUser({ password: pw }), 'Changement impossible.'); },
    async exportData() { if (ghost()) return { info: 'Aucune donnée : ce navigateur n’a encore ni session, ni signalement, ni avis.' }; return check(await sb.rpc('export_my_data'), 'Export impossible.'); },
    async deleteAccount(withReports) {
      let paths = [];
      if (withReports && !ghost()) {                                      // on récupère les photos avant que le lien auteur disparaisse
        const ids = [...await this.myReportIds()];
        paths = (await Promise.all(chunks(ids, 100).map(part => sb.from('report_photos').select('path').in('report_id', part)))).flatMap(r => r.data || []).map(x => x.path).filter(Boolean);
      }
      if (ghost()) { await sb.auth.signOut({ scope: 'local' }); return; }  // aucune session : rien n'est stocké côté serveur
      check(await sb.rpc('delete_my_account', { delete_reports: !!withReports }), 'Suppression impossible.');
      await this.removePhotos(paths);
      await sb.auth.signOut({ scope: 'local' }); await refreshUser();
    },
    async adminListUsers() { return check(await sb.rpc('admin_list_users'), 'Liste indisponible.'); },
    async adminSetRole(id, role) { check(await sb.rpc('admin_set_role', { target: id, new_role: role }), 'Changement impossible.'); },
    async adminDeleteUser(id, withReports) { check(await sb.rpc('admin_delete_user', { target: id, delete_reports: !!withReports }), 'Suppression impossible.'); }
  };
})();

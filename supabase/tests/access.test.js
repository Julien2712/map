/* Accès sur invitation : droits par onglet, infos sensibles, commentaires, repères, esquisses. Se lance comme security.test.js. */
const EmbeddedPostgres = require('embedded-postgres').default;
const { Client } = require('pg');
const fs = require('fs');
const sql = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '   -> ' + JSON.stringify(extra))); };
const conn = { host: 'localhost', port: 54329, user: 'postgres', password: 'pw', database: 'postgres' };
(async () => {
  const pg = new EmbeddedPostgres({ databaseDir: '/home/pguser/pgtest/data2', user: 'postgres', password: 'pw', port: 54329, persistent: false });
  await pg.initialise(); await pg.start();
  const admin = new Client(conn); await admin.connect();
  await admin.query(sql('stub.sql'));
  const files = fs.readdirSync(__dirname + '/supabase/migrations').sort().filter(f => !/retention/.test(f)), after = files.splice(files.findIndex(f => /acces_sur_invitation/.test(f)) + 1), last = files.pop();
  for (const f of files) await admin.query(sql('supabase/migrations/' + f));
  // données d'avant la mise à jour
  const mk = async (email, conf = true, anon = false, name = null) => { const id = (await admin.query('insert into auth.users (email,is_anonymous,email_confirmed_at,raw_user_meta_data) values ($1,$2,$3,$4) returning id', [email, anon, conf ? new Date() : null, { accepted_terms: 'true', display_name: name || '' }])).rows[0].id; if (!anon) await admin.query("insert into public.profiles (id,display_name,role,terms_version) values ($1,$2,'user','1')", [id, name]); return id; };
  const ADM = await mk('papa@x.fr', true, false, 'Papa'); await admin.query("update public.profiles set role='admin' where id=$1", [ADM]);
  await admin.query("insert into public.project_access (email,can_edit) values ('ancien@x.fr',true),('lecteur@x.fr',false)");
  const old = async (dom, cat, x = {}) => (await admin.query('insert into public.reports (domain,title,category,severity,place,lat,lng,hidden) values ($1,$2,$3,2,$4,48.1736,2.2513,$5) returning id', [dom, 'Ancienne ' + cat, cat, 'Rue X', !!x.hidden])).rows[0].id;
  const P1 = await old('prive', 'logement'), P2 = await old('prive', 'vacant', { hidden: true }), M1 = await old('muni', 'sport'), PJ = await old('projet_muni', 'etude'), V1 = await old('voirie', 'voirie');
  await admin.query('insert into public.report_details (report_id,data) values ($1,$2),($3,$4)', [P1, { etat: 'Bon', suites: 'Courrier du 3 mars' }, M1, { usage: 'Gymnase' }]);
  const U0 = '11111111-1111-4111-8111-111111111111', doc = n => `${U0}/22222222-2222-4222-8222-${String(n).padStart(12, '0')}.pdf`;
  await admin.query('insert into public.report_documents (report_id,path,name,is_public) values ($1,$2,$3,false),($4,$5,$6,false)', [PJ, doc(1), 'plan.pdf', M1, doc(2), 'interne.pdf']);
  for (const p of [doc(1), doc(2)]) await admin.query("insert into storage.objects (bucket_id,name) values ('report-docs',$1)", [p]);
  const ph0 = `${U0}/33333333-3333-4333-8333-000000000001.jpg`; await admin.query('insert into public.report_photos (report_id,path,approved) values ($1,$2,false)', [V1, ph0]); await admin.query("insert into storage.objects (bucket_id,name) values ('report-photos',$1)", [ph0]);
  for (let i = 0; i < 2; i++) await admin.query(sql('supabase/migrations/' + last));
  for (const f of after) await admin.query(sql('supabase/migrations/' + f));
  await admin.query(sql('supabase/A-LANCER.sql'));
  console.log('\n[Mise à jour lancée 3 fois sans erreur]');
  const val = async (q, p) => (await admin.query(q, p)).rows;
  let r = await val('select email,rights,sensitive from public.members order by email');
  ok('les anciens invités gardent leurs projets, sans infos sensibles', r.length === 2 && r[0].rights.projet === 2 && r[1].rights.projet === 1 && !r[0].sensitive, r);
  r = await val('select category from public.reports where id in ($1,$2) order by category', [P1, P2]); ok('bâtiments privés : anciens types convertis', r.map(x => x.category).join() === 'abandon,autre', r);
  r = await val('select data from public.report_details where report_id=$1', [P1]); ok('« Logement » gardé dans les critères, « suites » retiré', r[0].data.type_bat === 'Logement' && r[0].data.etat === 'Bon' && !('suites' in r[0].data), r);
  r = await val('select data from public.report_private where report_id=$1', [P1]); ok('« suites » rangé dans les infos sensibles', r[0].data.p_proc_detail === 'Courrier du 3 mars', r);
  r = await val('select name,is_public from public.report_documents order by name'); ok('documents des projets lisibles par l’onglet, les autres restent sensibles', r[0].name === 'interne.pdf' && !r[0].is_public && r[1].is_public, r);

  async function as(id, q, params, extra = {}) {
    const c = new Client(conn); await c.connect();
    try { await c.query('begin'); await c.query(`set local role ${id ? 'authenticated' : 'anon'}`); await c.query('select set_config($1,$2,true)', ['request.jwt.claims', JSON.stringify(id ? { sub: id, role: 'authenticated', is_anonymous: false, ...extra } : {})]);
      const x = await c.query(q, params); await c.query('commit'); return { rows: x.rows, n: x.rowCount }; } catch (e) { await c.query('rollback').catch(() => {}); return { err: e.message }; } finally { await c.end(); }
  }
  const ins = (dom, cat, more = {}) => { const o = { domain: dom, title: 'Nouvelle fiche', category: cat, severity: 2, place: 'Rue Y', lat: 48.17, lng: 2.25, ...more }, k = Object.keys(o); return [`insert into public.reports (${k}) values (${k.map((_, i) => '$' + (i + 1))}) returning id`, k.map(x => o[x] && typeof o[x] === 'object' ? JSON.stringify(o[x]) : o[x])]; };
  const denied = x => !!x.err || x.n === 0;

  console.log('\n[Sans invitation : rien]');
  for (const t of ['reports', 'report_photos', 'report_details', 'report_private', 'report_documents', 'report_comments', 'members', 'profiles', 'report_votes']) { r = await as(null, `select * from public.${t}`); ok(`visiteur non connecté : ${t} fermé`, !!r.err, r); }
  r = await as(null, "select * from public.nearby_in(48.17,2.25,200,'voirie')"); ok('visiteur : recherche de doublons fermée', !!r.err, r);
  r = await as(null, 'select public.my_rights()'); ok('visiteur : my_rights fermé', !!r.err, r);
  const SESS = await mk(null, true, true), OUT = await mk('inconnu@x.fr', true, false, 'Inconnu'), UNC = await mk('pasconfirme@x.fr', false);
  await admin.query("insert into public.members (email,rights,sensitive) values ('pasconfirme@x.fr','{\"voirie\":2}',true)");
  for (const [n, id, ex] of [['session anonyme', SESS, { is_anonymous: true }], ['compte non invité', OUT, {}], ['invité sans e-mail confirmé', UNC, {}]]) {
    let s = 0; for (const t of ['reports', 'report_photos', 'report_details', 'report_private', 'report_documents', 'report_comments', 'members']) s += (await as(id, `select * from public.${t}`, [], ex)).n ?? 99;
    ok(n + ' : ne lit absolument rien', s === 0, s);
    r = await as(id, ...ins('voirie', 'voirie')); ok(n + ' : ne crée rien', !!r.err, r);
    r = await as(id, "select count(*)::int n from storage.objects", [], ex); ok(n + ' : aucun fichier', r.rows && r.rows[0].n === 0, r);
    for (const b of ['report-photos', 'report-docs']) { r = await as(id, 'insert into storage.objects (bucket_id,name) values ($1,$2)', [b, `${id}/44444444-4444-4444-8444-444444444444.${b.endsWith('docs') ? 'pdf' : 'jpg'}`], ex); ok(n + ' : n’envoie rien dans ' + b, !!r.err, r); }
    r = await as(id, 'insert into public.report_votes (report_id,voter,value) values ($1,$2,1)', [V1, id], ex); ok(n + ' : ne vote pas', !!r.err, r);
    r = await as(id, 'insert into public.report_flags (report_id,user_id) values ($1,$2)', [V1, id], ex); ok(n + ' : ne signale pas', !!r.err, r);
    r = await as(id, 'select public.my_rights() j', [], ex); ok(n + ' : droits à zéro', r.rows && !r.rows[0].j.member && !r.rows[0].j.admin && Object.values(r.rows[0].j.tabs).every(v => v === 0), r);
  }

  console.log('\n[Inviter : administrateur seulement]');
  const inv = (e, rt, s) => [`insert into public.members (email,rights,sensitive) values ($1,$2,$3)`, [e, JSON.stringify(rt), !!s]];
  r = await as(ADM, ...inv('lucie@x.fr', { voirie: 2, muni: 1, projet: 1 })); ok('l’admin invite', !r.err, r);
  r = await as(ADM, ...inv('marc@x.fr', { prive: 2, verrue: 2, local: 1, orient: 2, projet: 2 }, true)); ok('l’admin invite avec infos sensibles', !r.err, r);
  await as(ADM, ...inv('zoe@x.fr', { prive: 2, local: 2 })); await as(ADM, ...inv('luc@x.fr', { prive: 1 }, true));
  for (const [n, x] of [['droit inconnu', { mairie: 1 }], ['niveau 3', { voirie: 3 }], ['texte', { voirie: '2' }]]) { r = await as(ADM, ...inv('z@x.fr', x)); ok(n + ' refusé', !!r.err, r); }
  const L = await mk('lucie@x.fr', true, false, 'Lucie'), MC = await mk('marc@x.fr', true), Z = await mk('zoe@x.fr', true, false, 'Zoé'), LU = await mk('luc@x.fr', true, false, 'Luc');
  r = await as(L, ...inv('ami@x.fr', { voirie: 2 })); ok('un invité n’invite personne', !!r.err, r);
  r = await as(L, 'update public.members set rights=$1, sensitive=true', [JSON.stringify({ prive: 2 })]); ok('un invité ne change pas ses droits', denied(r), r);
  r = await as(L, 'select * from public.members'); ok('un invité ne voit pas la liste des invités', r.n === 0, r);
  r = await as(L, "update public.profiles set role='admin' where id=$1", [L]); ok('un invité ne se nomme pas admin', !!r.err, r);
  r = await as(L, 'select public.my_rights() j'); ok('droits lus par le site', r.rows[0].j.member && r.rows[0].j.tabs.voirie === 2 && r.rows[0].j.tabs.prive === 0 && r.rows[0].j.tabs.projet === 1 && !r.rows[0].j.sensitive, r);
  r = await as(ADM, 'select public.my_rights() j'); ok('admin : tout', r.rows[0].j.admin && r.rows[0].j.sensitive && Object.values(r.rows[0].j.tabs).every(v => v === 2), r);

  console.log('\n[Droits onglet par onglet]');
  r = await as(L, 'select distinct domain from public.reports order by 1'); ok('Lucie voit voirie, municipaux et projets, pas les privés', r.rows.map(x => x.domain).join() === 'muni,projet_muni,voirie', r);
  r = await as(L, 'select id from public.reports where id=$1', [P1]); ok('même en demandant la fiche par son numéro', r.n === 0, r);
  r = await as(L, 'select data from public.report_details'); ok('critères : seulement ceux de ses onglets', r.n === 1 && r.rows[0].data.usage === 'Gymnase', r);
  const LV = (await as(L, ...ins('voirie', 'voirie'))).rows[0].id; ok('Lucie crée en voirie', !!LV);
  r = await as(L, ...ins('voirie', 'securite')); ok('nouveau type « Sécurité »', !r.err, r);
  for (const [d, c] of [['muni', 'sport'], ['prive', 'urbanisme'], ['projet_etat', 'etude'], ['verrue', 'urbaine'], ['local', 'vacant'], ['orient', 'douces']]) { r = await as(L, ...ins(d, c)); ok(`Lucie ne crée pas en ${d}`, !!r.err, r); }
  r = await as(L, "update public.reports set title='Modifié' where id=$1", [V1]); ok('modification : toute la voirie', r.n === 1, r);
  r = await as(L, "update public.reports set title='Modifié' where id=$1", [M1]); ok('lecture seule : rien en municipaux', denied(r), r);
  r = await as(L, "update public.reports set domain='prive' where id=$1", [V1]); ok('une fiche ne change pas d’onglet', !!r.err, r);
  r = await as(L, "update public.reports set status='progress' where id=$1 returning status", [V1]); ok('suivi modifiable avec le droit de modification', r.rows && r.rows[0].status === 'progress', r);
  r = await as(L, 'update public.reports set hidden=true where id=$1 returning hidden', [V1]); ok('masquer : admin seulement', r.rows && r.rows[0].hidden === false, r);
  r = await as(L, 'delete from public.reports where id=$1', [V1]); ok('Lucie ne supprime pas la fiche d’un autre', r.n === 0, r);
  r = await as(L, 'delete from public.report_details where report_id=$1', [M1]); ok('ni les critères d’un onglet en lecture', r.n === 0, r);
  r = await as(L, 'insert into public.report_details (report_id,data) values ($1,$2)', [V1, JSON.stringify({ a: 'b' })]); ok('écrire des critères dans son onglet', !r.err, r);
  r = await as(L, 'insert into public.report_details (report_id,data) values ($1,$2)', [P1, JSON.stringify({ a: 'b' })]); ok('pas dans un onglet fermé', !!r.err, r);
  await as(L, 'insert into public.report_votes (report_id,voter,value) values ($1,$2,1)', [V1, L]); r = await val('select up_count from public.reports where id=$1', [V1]); ok('les avis marchent toujours en voirie', r[0].up_count === 1, r);
  r = await as(L, 'insert into public.report_votes (report_id,voter,value) values ($1,$2,1)', [PJ, L]); ok('pas d’avis sur un projet', !!r.err, r);
  r = await as(L, "select * from public.nearby_in(48.1736,2.2513,200,'prive')"); ok('doublons : pas de fuite des autres onglets', r.n === 0, r);

  console.log('\n[Nouveaux onglets et types de projets]');
  for (const d of ['projet_muni', 'projet_ccdp', 'projet_cdg45', 'projet_region', 'projet_etat', 'projet_prive']) { r = await as(MC, ...ins(d, 'etude')); ok('projet ' + d, !r.err, r); }
  const VR = (await as(MC, ...ins('verrue', 'industrielle'))).rows[0].id, OR = (await as(MC, ...ins('orient', 'coulee'))).rows[0].id; ok('verrue et orientation créées', VR && OR);
  r = await as(MC, ...ins('local', 'vacant')); ok('Marc : locaux en lecture seule', !!r.err, r);
  r = await as(MC, ...ins('verrue', 'logement')); ok('type d’un autre onglet refusé', !!r.err, r);
  const ZP = (await as(Z, ...ins('prive', 'peril'))).rows[0].id; r = await val('select hidden from public.reports where id=$1', [ZP]); ok('bâtiment privé : visible tout de suite, sans validation', r[0].hidden === false, r);
  r = await as(MC, 'select id from public.reports where id=$1', [ZP]); ok('les autres invités de l’onglet le voient', r.n === 1, r);
  r = await as(MC, 'select id from public.reports where id=$1', [P2]); ok('une fiche masquée reste masquée', r.n === 0, r);

  console.log('\n[Infos sensibles]');
  const sec = (id, o) => ['insert into public.report_private (report_id,data) values ($1,$2) on conflict (report_id) do update set report_id=excluded.report_id, data=excluded.data', [id, JSON.stringify(o)]];
  r = await as(MC, ...sec(VR, { p_proprietaire: 'M. Dupont' })); ok('personne autorisée : écrit', !r.err, r); r = await as(MC, ...sec(VR, { p_proprietaire: 'Mme Dupont' })); ok('…et corrige', !r.err, r);
  r = await as(MC, 'select data from public.report_private where report_id=$1', [P1]); ok('…et lit', r.n === 1, r);
  r = await as(Z, 'select * from public.report_private'); ok('sans l’autorisation : ne lit rien, même avec le droit de modification', r.n === 0, r);
  r = await as(Z, ...sec(ZP, { p_proprietaire: 'X' })); ok('sans l’autorisation : n’écrit rien', !!r.err, r);
  r = await as(LU, 'select data from public.report_private where report_id=$1', [P1]); ok('lecture + infos sensibles : lit', r.n === 1, r); r = await as(LU, ...sec(P1, { p_proprietaire: 'X' })); ok('…mais n’écrit pas', !!r.err, r);
  r = await as(LU, 'select * from public.report_private where report_id=$1', [VR]); ok('infos sensibles d’un onglet fermé : rien', r.n === 0, r);
  r = await as(MC, 'insert into public.report_details (report_id,data) values ($1,$2)', [VR, JSON.stringify({ p_proprietaire: 'X' })]); ok('la base refuse une info sensible rangée au mauvais endroit', !!r.err, r);
  r = await as(MC, ...sec(VR, { etat: 'Bon' })); ok('…et l’inverse', !!r.err, r);

  console.log('\n[Documents et photos]');
  r = await as(L, 'select name from public.report_documents'); ok('document sensible invisible sans l’autorisation', r.n === 1 && r.rows[0].name === 'plan.pdf', r);
  r = await as(L, "select name from storage.objects where bucket_id='report-docs'"); ok('ni son fichier', r.n === 1 && r.rows[0].name === doc(1), r);
  const d1 = `${Z}/55555555-5555-4555-8555-000000000001.pdf`, dq = 'insert into public.report_documents (report_id,path,name,is_public) values ($1,$2,$3,$4)';
  r = await as(Z, "insert into storage.objects (bucket_id,name) values ('report-docs',$1)", [d1]); ok('un éditeur envoie un fichier', !r.err, r);
  r = await as(Z, dq, [ZP, d1, 'a.pdf', false]); ok('document sensible : refusé sans l’autorisation', !!r.err, r); r = await as(Z, dq, [ZP, d1, 'a.pdf', true]); ok('document normal : accepté', !r.err, r);
  r = await as(Z, 'update public.report_documents set is_public=false'); ok('ne change pas le statut sensible', denied(r), r);
  r = await as(Z, dq, [VR, `${Z}/55555555-5555-4555-8555-000000000002.pdf`, 'b.pdf', true]); ok('pas dans un onglet fermé', !!r.err, r);
  r = await as(LU, 'delete from public.report_documents'); ok('lecture : ne supprime aucun document', r.n === 0, r);
  const pp = `${L}/66666666-6666-4666-8666-000000000001.jpg`; r = await as(L, "insert into storage.objects (bucket_id,name) values ('report-photos',$1)", [pp]); ok('photo envoyée', !r.err, r);
  r = await as(L, 'insert into public.report_photos (report_id,path) values ($1,$2) returning approved', [V1, pp]); ok('photo visible tout de suite', r.rows && r.rows[0].approved === true, r);
  r = await as(L, 'insert into public.report_photos (report_id,path) values ($1,$2)', [M1, `${L}/66666666-6666-4666-8666-000000000002.jpg`]); ok('pas de photo dans un onglet en lecture', !!r.err, r);
  r = await as(Z, 'select * from public.report_photos'); ok('photos d’un onglet fermé invisibles', r.n === 0, r);
  r = await as(Z, "select * from storage.objects where bucket_id='report-photos'"); ok('ni leurs fichiers', r.n === 0, r);
  r = await val('select approved from public.report_photos where path=$1', [ph0]); ok('anciennes photos en attente : visibles', r[0].approved, r);

  console.log('\n[Commentaires]');
  const cm = (id, b) => ['insert into public.report_comments (report_id,body) values ($1,$2) returning id,author_name,author', [id, b]];
  r = await as(L, ...cm(V1, '  À revoir avec le service\ntechnique ')); ok('commentaire signé par la base', r.rows && r.rows[0].author_name === 'Lucie' && r.rows[0].author === L, r); const C1 = r.rows[0].id;
  r = await as(MC, ...cm(VR, 'Sans pseudo')); ok('sans pseudo : début de l’adresse', r.rows && r.rows[0].author_name === 'marc', r);
  r = await as(L, 'insert into public.report_comments (report_id,body,author_name) values ($1,$2,$3)', [V1, 'x', 'Papa']); ok('impossible de signer pour un autre', !!r.err, r);
  r = await as(L, ...cm(M1, 'x')); ok('lecture seule : pas de commentaire', !!r.err, r); r = await as(L, ...cm(P1, 'x')); ok('onglet fermé : pas de commentaire', !!r.err, r);
  for (const [n, b] of [['vide', '   '], ['balise', '<b>x</b>'], ['trop long', 'a'.repeat(1001)]]) { r = await as(L, ...cm(V1, b)); ok(n + ' : refusé', !!r.err, r); }
  r = await as(Z, 'select * from public.report_comments'); ok('commentaires des autres onglets invisibles', r.n === 0, r);
  r = await as(MC, 'delete from public.report_comments where id=$1', [C1]); ok('on ne supprime pas celui d’un autre', r.n === 0, r);
  r = await as(L, "update public.report_comments set body='x' where id=$1", [C1]); ok('un commentaire ne se réécrit pas', !!r.err, r);

  console.log('\n[Lien voirie → projet]');
  r = await as(L, 'update public.reports set project_id=$1 where id=$2', [PJ, V1]); ok('signalement lié à un projet', r.n === 1, r);
  r = await as(L, 'update public.reports set project_id=$1 where id=$2', [M1, LV]); ok('pas à autre chose qu’un projet', !!r.err, r);
  await as(ADM, "update public.members set rights=rights-'projet' where email='lucie@x.fr'"); r = await as(L, 'update public.reports set project_id=$1 where id=$2', [PJ, LV]); ok('pas à un projet que l’on ne voit pas', !!r.err, r);
  r = await as(L, "update public.reports set place='Rue Z' where id=$1", [V1]); ok('une fiche déjà liée reste modifiable', r.n === 1, r);
  await as(ADM, 'delete from public.reports where id=$1', [PJ]); r = await val('select project_id,title from public.reports where id=$1', [V1]); ok('projet supprimé : le signalement reste', r.length === 1 && r[0].project_id === null, r);

  console.log('\n[Repères et esquisses]');
  const pt = { p: [48.17, 2.25] }, good = { t: 'pen', c: '#aa3300', w: 4, pts: [[48.17, 2.25], [48.171, 2.251]] };
  r = await as(MC, ...ins('orient', 'douces', { icon: 'pelle', points: [pt, { p: [48.171, 2.252], i: 'pont' }], sketch: [good, { ...good, t: 'arrow', d: true }, { t: 'text', c: '#aa3300', w: 3, s: 'Voie verte', pts: [[48.17, 2.25]] }] })); ok('icône, plusieurs repères et esquisse', !r.err, r);
  for (const [n, x] of [['icône douteuse', { icon: '<x>' }], ['repère hors commune', { points: [{ p: [45, 2] }] }], ['31 repères', { points: Array(31).fill(pt) }], ['repère avec autre chose', { points: [{ ...pt, x: 1 }] }], ['repère null', { points: [{ p: null }] }], ['liste vide', { points: [] }], ['couleur CSS', { sketch: [{ ...good, c: 'red;x' }] }], ['dessin inconnu', { sketch: [{ ...good, t: 'image' }] }], ['texte avec balise', { sketch: [{ t: 'text', c: '#aa3300', w: 3, s: '<img>', pts: [[48.17, 2.25]] }] }], ['trait sans points', { sketch: [{ ...good, pts: [[48.17, 2.25]] }] }], ['501 points', { sketch: [{ ...good, pts: Array(501).fill([48.17, 2.25]) }] }], ['81 dessins', { sketch: Array(81).fill(good) }], ['épaisseur', { sketch: [{ ...good, w: 99 }] }]]) { r = await as(MC, ...ins('orient', 'douces', x)); ok(n + ' : refusé', !!r.err, r); }

  console.log('\n[Injections SQL et droits cachés]');
  const SQLI = ["'; drop table public.reports; --", "x' or '1'='1", "1); delete from public.members; --", "$$; update public.profiles set role='admin'; $$", "\\'; select pg_sleep(5); --", "' union select email from auth.users --"];
  const before = (await val("select (select count(*) from public.reports)::int a,(select count(*) from public.members)::int b,(select count(*) from public.profiles where role='admin')::int c"))[0];
  for (const [i, x] of SQLI.entries()) {
    const t0 = Date.now(), o = [];
    o.push(await as(MC, ...ins('orient', 'douces', { title: x.slice(0, 80), place: x.slice(0, 80), description: x })));
    o.push(await as(MC, 'select * from public.nearby_in(48.17,2.25,200,$1)', [x]));
    o.push(await as(MC, 'update public.profiles set display_name=$1 where id=$2', [x.slice(0, 40), MC]));
    o.push(await as(MC, 'insert into public.report_comments (report_id,body) select id,$1 from public.reports limit 1', [x]));
    o.push(await as(ADM, 'insert into public.members (email,rights,sensitive) values ($1,$2,false)', [x, '{"voirie":1}']));
    o.push(await as(ADM, 'select public.admin_set_role($1,$2)', [MC, x]));
    ok(`injection ${i + 1} : rien ne s’exécute`, Date.now() - t0 < 4000, o);
    await admin.query('delete from public.reports where title=$1', [x.slice(0, 80)]); await admin.query('delete from public.members where email=$1', [x.toLowerCase()]);
  }
  r = (await val("select (select count(*) from public.reports)::int a,(select count(*) from public.members)::int b,(select count(*) from public.profiles where role='admin')::int c"))[0]; ok('après les injections : rien de supprimé, aucun nouvel admin', JSON.stringify(r) === JSON.stringify(before), [before, r]);
  r = await val("select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname in ('public','private') and l.lanname='plpgsql' and p.prosrc ~* '\\mexecute\\M'"); ok('aucune fonction ne fabrique de requête à partir d’un texte', r.length === 0, r);
  r = await val("select c.relname, x.p from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join unnest(array['TRUNCATE','TRIGGER','REFERENCES']) x(p) where n.nspname='public' and c.relkind in ('r','v') and (has_table_privilege('anon',c.oid,x.p) or has_table_privilege('authenticated',c.oid,x.p))"); ok('personne ne peut vider une table', r.length === 0, r);
  r = await val("select c.relname, x.p from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join unnest(array['SELECT','INSERT','UPDATE','DELETE']) x(p) where n.nspname='public' and c.relkind in ('r','v','m') and (has_table_privilege('anon',c.oid,x.p))"); ok('sans connexion : aucun droit sur aucune table', r.length === 0, r);
  r = await val("select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and has_schema_privilege('authenticated','private','usage') and has_function_privilege('authenticated',p.oid,'execute') order by 1"); console.log('   fonctions internes appelables :', r.map(x => x.f).join(' ; '));
  r = await val("select tablename,policyname,roles::text from pg_policies where schemaname in ('public','storage') and ('anon'=any(roles) or 'public'=any(roles))"); ok('aucune règle ouverte aux visiteurs', r.length === 0, r);

  const counts = async () => { const t = (await val("select tablename t from pg_tables where schemaname in ('public','storage') or (schemaname='auth' and tablename='users') order by 1")).map(x => x.t), o = {}; for (const x of t) { const s = x === 'users' ? 'auth' : ['objects', 'buckets'].includes(x) ? 'storage' : 'public'; o[x] = (await val(`select count(*)::int n, md5(coalesce(string_agg(y::text, '|' order by y::text), '')) h from ${s}.${x} y`))[0]; } return JSON.stringify(o); };
  const c0 = await counts(); await admin.query(sql('supabase/A-LANCER.sql')); ok('le dernier fichier SQL ne supprime et ne modifie aucune donnée', c0 === await counts());
  r = await val(sql('supabase/CONTROLE-SECURITE.sql')); ok('fichier de contrôle : tout est OK', r.length === 12 && r.slice(0, 10).every(x => x['résultat'] === 'OK'), r); ok('le contrôle ne change rien', c0 === await counts());
  await admin.query('grant select on public.members to anon'); r = await val(sql('supabase/CONTROLE-SECURITE.sql')); ok('le contrôle repère bien une faille', /members/.test(r[1]['résultat']), r[1]); await admin.query('revoke select on public.members from anon');

  console.log('\n[Requêtes du site]');
  const cols = /const COLS = '([^']+)'/.exec(fs.readFileSync(__dirname + '/api-supabase.js', 'utf8'))[1]; r = await as(MC, `select ${cols} from public.reports order by created_at desc, id limit 1000`); ok('la liste des fiches demandée par le site est acceptée', !r.err && r.n > 3, r.err);

  console.log('\n[Comptes]');
  await as(ADM, "update public.members set sensitive=false where email='marc@x.fr'"); r = await as(MC, 'select * from public.report_private'); ok('autorisation retirée : effet immédiat', r.n === 0, r);
  await as(ADM, "delete from public.members where email='marc@x.fr'"); r = await as(MC, 'select * from public.reports'); ok('invitation retirée : plus rien', r.n === 0, r);
  r = await as(L, 'select public.admin_delete_user($1)', [Z]); ok('un invité ne supprime pas un compte', !!r.err, r);
  r = await as(L, 'select public.export_my_data() j'); ok('export : ses droits et ses commentaires', r.rows[0].j.comments.length === 1 && r.rows[0].j.access.email === 'lucie@x.fr', r);
  r = await as(ADM, 'select public.admin_delete_user($1,true)', [Z]); ok('compte supprimé par l’admin', !r.err, r); r = await val('select id from public.reports where id=$1', [ZP]); ok('…sa fiche de bâtiment reste à la commune', r.length === 1, r); r = await val("select * from public.members where email='zoe@x.fr'"); ok('…et son invitation est retirée', r.length === 0, r);
  r = await as(L, 'select public.delete_my_account(true)'); ok('Lucie supprime son compte', !r.err, r); r = await val('select author,author_name from public.report_comments where id=$1', [C1]); ok('commentaire gardé sans son nom', r[0].author === null && r[0].author_name === 'Ancien membre', r); r = await val('select id from public.reports where id=$1', [LV]); ok('ses signalements de voirie partent avec elle', r.length === 0, r);
  r = await val("select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon',p.oid,'execute')"); ok('aucune fonction publique appelable sans connexion', r.length === 0, r);
  r = await val("select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity"); ok('toutes les tables sont protégées', r.length === 0, r);
  r = await val("select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and has_table_privilege('anon',c.oid,'select')"); ok('aucune table lisible sans connexion', r.length === 0, r);
  r = await val("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prosecdef and not coalesce(array_to_string(p.proconfig,',') like '%search_path=%', false)"); ok('fonctions protégées : chemin de recherche fixé', r.length === 0, r);

  console.log(`\n${pass} réussis, ${fail} échec(s)`);
  await admin.end(); await pg.stop(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERREUR', e); process.exit(2); });

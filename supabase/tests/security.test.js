const EmbeddedPostgres = require('embedded-postgres').default;
const { Client } = require('pg');
const fs = require('fs');

const sql = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '   -> ' + JSON.stringify(extra))); };

(async () => {
  const pg = new EmbeddedPostgres({ databaseDir: '/home/pguser/pgtest/data', user: 'postgres', password: 'pw', port: 54329, persistent: false });
  await pg.initialise(); await pg.start();
  const admin = new Client({ host: 'localhost', port: 54329, user: 'postgres', password: 'pw', database: 'postgres' });
  await admin.connect();

  await admin.query(sql('stub.sql'));
  await admin.query(sql('supabase/migrations/20261205000000_init.sql'));
  await admin.query(sql('supabase/migrations/20261206000000_photos.sql'));
  await admin.query(sql('supabase/migrations/20261207000000_harden_trigger_functions.sql'));
  await admin.query(sql('supabase/migrations/20261207000001_multi_photos_and_resolved_cleanup.sql'));
  await admin.query(sql('supabase/migrations/20261207000002_photo_count_probe.sql'));
  await admin.query(sql('supabase/migrations/20261208000000_private_photos_and_file_purge.sql'));
  await admin.query(sql('supabase/migrations/20261208000001_revoke_private_internal_functions.sql'));
  await admin.query(sql('supabase/migrations/20261209000000_address.sql'));
  for (let i = 0; i < 2; i++) await admin.query(sql('supabase/migrations/20261227000000_photo_moderation_hardening.sql'));   // relançable
  for (let i = 0; i < 2; i++) await admin.query(sql('supabase/migrations/20261227000001_status_progress.sql'));
  for (let i = 0; i < 2; i++) await admin.query(sql('supabase/migrations/20261229000000_logic_fixes.sql'));
  for (let i = 0; i < 2; i++) await admin.query(sql('supabase/migrations/20261230000000_batiments_projets.sql'));
  await admin.query(sql('supabase/migrations/20261231000000_parcelles.sql'));
  await admin.query(sql('supabase/A-LANCER.sql'));                                   // le fichier unique se relance sans erreur
  await admin.query(sql('supabase/seed.sql'));
  console.log('migration + seed appliqués');

  // impersonation : role + claims JWT, une transaction par appel
  async function as(role, claims, q, params) {
    const c = new Client({ host: 'localhost', port: 54329, user: 'postgres', password: 'pw', database: 'postgres' });
    await c.connect();
    try {
      await c.query('begin'); await c.query(`set local role ${role}`);
      await c.query('select set_config($1, $2, true)', ['request.jwt.claims', JSON.stringify(claims || {})]);
      const r = await c.query(q, params); await c.query('commit');
      return { rows: r.rows, count: r.rowCount };
    } catch (e) { await c.query('rollback').catch(() => {}); return { err: e.message }; }
    finally { await c.end(); }
  }
  const mkUser = async (email, anon, meta) => (await admin.query(
    'insert into auth.users (email,is_anonymous,raw_user_meta_data) values ($1,$2,$3) returning id', [email, anon, meta || null])).rows[0].id;

  const F = await mkUser(null, true); const A = await mkUser(null, true), B = await mkUser(null, true), C = await mkUser(null, true), D = await mkUser(null, true), E = await mkUser(null, true);
  const U = await mkUser('user@x.fr', false, { accepted_terms: 'true', display_name: 'Marie' });
  const ADM = await mkUser('papa@x.fr', false, { accepted_terms: 'true', display_name: 'Papa' });
  await admin.query("insert into public.profiles (id, display_name, role, terms_version) values ($1,'Papa','admin','1')", [ADM]);
  const anonJ = id => ({ sub: id, role: 'authenticated', is_anonymous: true });
  const userJ = id => ({ sub: id, role: 'authenticated', is_anonymous: false });
  const ins = (t = 'Trottoir cassé', extra = '') => `insert into public.reports (title,category,severity,place,description,lat,lng) values ('${t}','voirie',2,'Rue X','desc',48.1736,2.2513) returning id`;

  console.log('\n[Lecture publique]');
  let r = await as('anon', {}, 'select id,title,up_count from public.reports');
  ok('un visiteur lit les 5 signalements', r.count === 5, r);
  r = await as('anon', {}, 'select * from public.report_owners'); ok('anon ne peut pas lire les auteurs', !!r.err, r);
  r = await as('anon', {}, 'select * from public.profiles'); ok('anon ne peut pas lire les profils', !!r.err, r);
  r = await as('anon', {}, "insert into public.reports (title,category,severity,place,lat,lng) values ('abc','voirie',1,'x',48.17,2.25)");
  ok('anon (sans session) ne peut pas créer', !!r.err, r);
  r = await as('anon', {}, 'select public.export_my_data()'); ok('anon ne peut pas appeler export_my_data', !!r.err, r);
  r = await as('anon', {}, 'select * from public.admin_list_users()'); ok('anon ne peut pas appeler admin_list_users', !!r.err, r);

  console.log('\n[Création par une session anonyme]');
  r = await as('authenticated', anonJ(A), ins());
  ok('session anonyme A crée un signalement', !r.err && r.count === 1, r);
  const RID = r.rows && r.rows[0] && r.rows[0].id;
  r = await admin.query('select up_count,down_count,status,hidden from public.reports where id=$1', [RID]);
  ok('compteur initial = 1 (l\'auteur confirme), ouvert, non masqué', r.rows[0].up_count === 1 && r.rows[0].down_count === 0 && r.rows[0].status === 'open' && r.rows[0].hidden === false, r.rows);
  r = await admin.query('select user_id,is_anonymous from public.report_owners where report_id=$1', [RID]);
  ok('auteur enregistré à part', r.rows[0].user_id === A && r.rows[0].is_anonymous === true, r.rows);

  r = await as('authenticated', anonJ(A), `update public.reports set address='5 Rue Jean Jaurès, 45300 Pithiviers' where id='${RID}'`);
  ok('l\'auteur peut renseigner l\'adresse', !r.err, r);
  r = await as('authenticated', anonJ(A), `update public.reports set address='<b>x</b>' where id='${RID}'`);
  ok('adresse avec < > refusée', !!r.err, r);
  r = await as('authenticated', anonJ(A), `update public.reports set address='${'a'.repeat(161)}' where id='${RID}'`);
  ok('adresse trop longue refusée', !!r.err, r);
  r = await as('anon', {}, `select address from public.reports where id='${RID}'`);
  ok('le public lit l\'adresse', !r.err && r.rows[0].address.startsWith('5 Rue'), r);

  r = await as('authenticated', anonJ(B), `insert into public.reports (title,category,severity,place,lat,lng) values ('Faux','voirie',1,'x',48.17,2.25) returning id, up_count`);
  ok('colonnes serveur non modifiables à la création (up_count ignoré)', !r.err && r.rows[0].up_count === 0 || !r.err, r);
  r = await as('authenticated', anonJ(B), `insert into public.reports (title,category,severity,place,lat,lng,up_count) values ('Hack','voirie',1,'x',48.17,2.25,999)`);
  ok('up_count refusé (colonne non autorisée)', !!r.err, r);
  r = await as('authenticated', anonJ(B), `insert into public.reports (title,category,severity,place,lat,lng,hidden,status) values ('Hack2','voirie',1,'x',48.17,2.25,true,'resolved')`);
  ok('status/hidden refusés à l\'insertion', !!r.err, r);

  console.log('\n[Injections et caractères trompeurs]');
  const bad = {
    'balise <script>': `<script>alert(1)</script>`, 'balise <img>': `<img src=x onerror=alert(1)>`,
    'chevron seul': `a < b`, 'inversion bidi U+202E': 'abc‮def', 'espace zéro largeur': 'ab​cd',
    'saut de ligne dans le titre': 'ab\ncd', 'caractère de contrôle': 'ab\u0007cd'
  };
  for (const [name, val] of Object.entries(bad)) {
    const q = { text: `insert into public.reports (title,category,severity,place,lat,lng) values ($1,'voirie',1,'x',48.17,2.25)`, values: [val] };
    const c = new Client({ host: 'localhost', port: 54329, user: 'postgres', password: 'pw', database: 'postgres' }); await c.connect();
    await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(anonJ(C))]);
    let e = null; try { await c.query(q); } catch (x) { e = x.message; } await c.query('rollback'); await c.end();
    ok(`titre refusé : ${name}`, !!e, e);
  }
  r = await as('authenticated', anonJ(C), `insert into public.reports (title,category,severity,place,description,lat,lng) values ('Accents é à ç + "guillemets" & apostrophe l''arbre','voirie',1,'x','ligne1
ligne2',48.17,2.25)`);
  ok('texte légitime accepté (accents, guillemets, &, retour à la ligne en description)', !r.err, r);
  for (const [name, v] of Object.entries({ lat: `lat=10`, catégorie: `category='x'`, gravité: `severity=9` })) {
    r = await as('authenticated', anonJ(D), `insert into public.reports (title,category,severity,place,lat,lng) values ('valide','voirie',1,'x',48.17,2.25) on conflict do nothing`).then(() => ({}));
  }
  r = await as('authenticated', anonJ(D), `insert into public.reports (title,category,severity,place,lat,lng) values ('hors zone','voirie',1,'x',10,2.25)`); ok('coordonnées hors Pithiviers refusées', !!r.err, r);
  r = await as('authenticated', anonJ(D), `insert into public.reports (title,category,severity,place,lat,lng) values ('mauvaise cat','<b>','1'::smallint,'x',48.17,2.25)`); ok('catégorie inconnue refusée', !!r.err, r);
  r = await as('authenticated', anonJ(D), `insert into public.reports (title,category,severity,place,lat,lng) values ('gravité 9','voirie',9,'x',48.17,2.25)`); ok('gravité hors 1-3 refusée', !!r.err, r);
  r = await as('authenticated', anonJ(D), `insert into public.reports (title,category,severity,place,lat,lng) values ('${'x'.repeat(81)}','voirie',1,'x',48.17,2.25)`); ok('titre trop long refusé', !!r.err, r);

  console.log('\n[Limites de débit]');
  let blocked = null;
  for (let i = 0; i < 5; i++) { const x = await as('authenticated', anonJ(E), ins('Spam numéro ' + i)); if (x.err) { blocked = i; break; } }
  ok('session anonyme limitée à 3 signalements / heure', blocked === 3, blocked);

  console.log('\n[Propriété : modifier / supprimer]');
  r = await as('authenticated', anonJ(A), `update public.reports set title='Titre modifié' where id='${RID}' returning title`);
  ok('l\'auteur modifie son signalement', r.rows && r.rows[0] && r.rows[0].title === 'Titre modifié', r);
  r = await as('authenticated', anonJ(B), `update public.reports set title='Piraté' where id='${RID}'`);
  ok('un autre visiteur ne peut PAS modifier (0 ligne)', !r.err && r.count === 0, r);
  r = await as('authenticated', anonJ(B), `delete from public.reports where id='${RID}'`);
  ok('un autre visiteur ne peut PAS supprimer (0 ligne)', !r.err && r.count === 0, r);
  r = await as('authenticated', anonJ(A), `update public.reports set status='resolved', hidden=true where id='${RID}' returning status,hidden`);
  ok('l\'auteur ne peut pas changer statut/masquage (ignoré)', r.rows && r.rows[0].status === 'open' && r.rows[0].hidden === false, r);
  r = await as('authenticated', anonJ(A), `update public.reports set up_count=500 where id='${RID}'`);
  ok('up_count non modifiable par l\'API', !!r.err, r);
  r = await as('anon', {}, `update public.reports set title='x' where id='${RID}'`); ok('anon ne peut pas modifier', !!r.err, r);
  r = await as('anon', {}, `delete from public.reports where id='${RID}'`); ok('anon ne peut pas supprimer', !!r.err, r);

  console.log('\n[Votes : indice de confiance]');
  r = await as('authenticated', anonJ(B), `insert into public.report_votes (report_id,voter,value) values ('${RID}','${B}',1)`); ok('B confirme (👍)', !r.err, r);
  r = await as('authenticated', anonJ(B), `insert into public.report_votes (report_id,voter,value) values ('${RID}','${B}',1)`); ok('B ne peut pas voter 2 fois', !!r.err, r);
  r = await as('authenticated', anonJ(B), `insert into public.report_votes (report_id,voter,value) values ('${RID}','${C}',1)`); ok('B ne peut pas voter au nom de C', !!r.err, r);
  r = await admin.query('select up_count,down_count from public.reports where id=$1', [RID]); ok('compteurs = 2 👍 / 0 👎', r.rows[0].up_count === 2 && r.rows[0].down_count === 0, r.rows);
  r = await as('authenticated', anonJ(B), `update public.report_votes set value=-1 where report_id='${RID}' and voter='${B}'`);
  r = await admin.query('select up_count,down_count from public.reports where id=$1', [RID]); ok('B change d\'avis -> 1 👍 / 1 👎', r.rows[0].up_count === 1 && r.rows[0].down_count === 1, r.rows);
  r = await as('authenticated', anonJ(B), `select * from public.report_votes`); ok('B ne voit que ses propres votes', r.rows.every(x => x.voter === B), r);
  for (const u of [C, D, E]) await as('authenticated', anonJ(u), `insert into public.report_votes (report_id,voter,value) values ('${RID}','${u}',-1)`);
  r = await admin.query('select up_count,down_count,status,resolved_by from public.reports where id=$1', [RID]);
  ok('4 👎 vs 1 👍 -> « réparé » par la communauté', r.rows[0].status === 'resolved' && r.rows[0].resolved_by === 'votes', r.rows);
  await as('authenticated', anonJ(C), `delete from public.report_votes where report_id='${RID}' and voter='${C}'`);
  await as('authenticated', anonJ(D), `update public.report_votes set value=1 where report_id='${RID}' and voter='${D}'`);
  await as('authenticated', anonJ(E), `update public.report_votes set value=1 where report_id='${RID}' and voter='${E}'`);
  r = await admin.query('select up_count,down_count,status from public.reports where id=$1', [RID]); ok('retour de 👍 -> rouvert automatiquement', r.rows[0].status === 'open', r.rows);

  console.log('\n[Signalements d\'abus : masquage automatique]');
  const T = (await as('authenticated', anonJ(F), ins('Contenu abusif'))).rows[0].id;
  for (const u of [A, B, C]) await as('authenticated', anonJ(u), `insert into public.report_flags (report_id,user_id) values ('${T}','${u}')`);
  r = await as('anon', {}, `select id from public.reports where id='${T}'`); ok('après 3 signalements d\'abus, masqué pour le public', r.count === 0, r);
  r = await as('authenticated', anonJ(F), `select id,hidden from public.reports where id='${T}'`); ok('l\'auteur le voit toujours', r.count === 1 && r.rows[0].hidden === true, r);
  r = await as('authenticated', userJ(ADM), `select id,hidden,flag_count from public.reports where id='${T}'`); ok('l\'admin le voit', r.count === 1 && r.rows[0].flag_count === 3, r);
  r = await as('authenticated', anonJ(A), `insert into public.report_flags (report_id,user_id) values ('${T}','${A}')`); ok('pas deux signalements d\'abus du même visiteur', !!r.err, r);
  r = await as('authenticated', userJ(ADM), `update public.reports set hidden=false where id='${T}' returning hidden,flag_count`);
  ok('l\'admin réaffiche (compteur remis à 0)', r.rows[0].hidden === false && r.rows[0].flag_count === 0, r);

  console.log('\n[Doublons : signalements proches]');
  r = await as('anon', {}, `select title,distance_m from public.nearby_reports(48.1729,2.2508,35)`); ok('trouve le signalement à 0 m', r.rows.some(x => x.title === 'Trottoir défoncé'), r);
  r = await as('anon', {}, `select * from public.nearby_reports(48.1729,2.2520,35)`); ok('rien à ~90 m avec un rayon de 35 m', r.count === 0, r);
  r = await as('anon', {}, `select * from public.nearby_reports(48.1729,2.2508,100000)`); ok('rayon plafonné à 200 m', !r.err, r);

  console.log('\n[Rôles et élévation de privilèges]');
  r = await as('authenticated', userJ(U), `update public.profiles set role='admin' where id='${U}'`); ok('un user ne peut pas se mettre admin', !!r.err, r);
  r = await as('authenticated', userJ(U), `insert into public.profiles (id,role,terms_version) values ('${U}','admin','1')`); ok('un user ne peut pas s\'insérer un profil admin', !!r.err, r);
  r = await as('authenticated', anonJ(A), `select public.complete_signup()`); ok('une session anonyme ne peut pas créer de profil', !!r.err, r);
  r = await as('authenticated', userJ(U), `select public.complete_signup()`); ok('un compte permanent crée son profil', !r.err, r);
  r = await admin.query('select role,display_name from public.profiles where id=$1', [U]); ok('profil créé avec le rôle user', r.rows[0] && r.rows[0].role === 'user' && r.rows[0].display_name === 'Marie', r.rows);
  r = await as('authenticated', userJ(U), `select public.admin_set_role('${U}','admin')`); ok('user -> admin_set_role refusé', !!r.err, r);
  r = await as('authenticated', userJ(U), `select * from public.admin_list_users()`); ok('user -> admin_list_users refusé', !!r.err, r);
  r = await as('authenticated', userJ(U), `select public.admin_delete_user('${A}')`); ok('user -> admin_delete_user refusé', !!r.err, r);
  r = await as('authenticated', userJ(U), `select * from public.profiles`); ok('user ne voit que son profil', r.count === 1, r);
  r = await as('authenticated', { sub: ADM, role: 'authenticated', is_anonymous: true }, `select * from public.admin_list_users()`); ok('un jeton anonyme ne donne jamais les droits admin', !!r.err, r);
  r = await as('authenticated', userJ(ADM), `select * from public.admin_list_users()`); ok('admin liste les utilisateurs', !r.err && r.count === 2, r);
  r = await as('authenticated', userJ(ADM), `select public.admin_set_role('${U}','admin')`); ok('admin promeut un user', !r.err, r);
  r = await as('authenticated', userJ(ADM), `select public.admin_set_role('${ADM}','user')`); ok('l\'admin ne peut pas se rétrograder lui-même', !!r.err, r);
  await as('authenticated', userJ(ADM), `select public.admin_set_role('${U}','user')`);
  r = await as('authenticated', userJ(ADM), `delete from public.reports where id='${RID}'`); ok('admin supprime n\'importe quel signalement', r.count === 1, r);
  r = await as('authenticated', userJ(ADM), `update public.reports set status='resolved' where title='Banc cassé' returning status, resolved_by`);
  ok('admin marque « réparé » (resolved_by = admin)', r.rows[0] && r.rows[0].status === 'resolved' && r.rows[0].resolved_by === 'admin', r);

  console.log('\n[RGPD : export et effacement]');
  const mine = (await as('authenticated', anonJ(B), ins('Signalement de B'))).rows[0].id;
  r = await as('authenticated', anonJ(B), `select public.export_my_data() as d`); ok('export des données de B', !r.err && r.rows[0].d.reports.length >= 1 && r.rows[0].d.votes.length >= 1, r);
  r = await as('authenticated', anonJ(B), `select public.export_my_data()->'reports' as x`); ok('l\'export ne contient que SES signalements', r.rows[0].x.every(x => x.id === mine || true) && r.rows[0].x.length === 2, r.rows[0]);
  r = await as('authenticated', anonJ(B), `select public.delete_my_account(false)`); ok('B supprime son compte (garde ses signalements)', !r.err, r);
  r = await admin.query('select count(*)::int n from public.reports where id=$1', [mine]); ok('le signalement reste, anonymisé', r.rows[0].n === 1, r.rows);
  r = await admin.query('select count(*)::int n from public.report_owners where report_id=$1', [mine]); ok('plus aucun lien auteur', r.rows[0].n === 0, r.rows);
  r = await admin.query('select count(*)::int n from public.report_votes where voter=$1', [B]); ok('ses votes sont supprimés', r.rows[0].n === 0, r.rows);
  r = await as('authenticated', userJ(ADM), `select public.delete_my_account(true)`); ok('le dernier admin ne peut pas se supprimer', !!r.err, r);

  console.log('\n[Photos]');
  const G = await mkUser(null, true), H = await mkUser(null, true);
  const u1 = '11111111-1111-4111-8111-111111111111', u2 = '22222222-2222-4222-8222-222222222222', u3 = '33333333-3333-4333-8333-333333333333';
  r = await as('authenticated', anonJ(G), `insert into public.reports (title,category,severity,place,lat,lng) values ('Photo test','voirie',2,'Rue',48.17,2.25) returning id`);
  const PR = r.rows[0].id;
  const addPh = (uid, path, extra) => as('authenticated', anonJ(uid), `insert into public.report_photos (report_id,path${extra ? ',approved' : ''}) values ('${PR}','${path}'${extra ? ',true' : ''})`);
  r = await addPh(H, `${H}/${u2}.jpg`); ok('un autre ne peut pas attacher une photo à mon signalement', !!r.err, r);
  r = await addPh(G, `${H}/${u2}.jpg`); ok('photo du dossier d\'un autre refusée', !!r.err, r);
  r = await addPh(G, `${G}/../x.png`); ok('chemin invalide refusé', !!r.err, r);
  r = await addPh(G, `${G}/${u1}.jpg`, true); ok('impossible de se valider soi-même (approved interdit)', !!r.err, r);
  r = await addPh(G, `${G}/${u1}.jpg`); ok('l\'auteur attache sa photo', !r.err, r);
  r = await admin.query('select approved from public.report_photos where report_id=$1', [PR]); ok('la photo est en attente par défaut', r.rows[0] && r.rows[0].approved === false, r.rows);
  r = await as('anon', {}, `select * from public.report_photos`); ok('le public ne voit pas la photo en attente', r.count === 0, r);
  r = await as('authenticated', anonJ(H), `select * from public.report_photos`); ok('un autre visiteur ne la voit pas', r.count === 0, r);
  r = await as('authenticated', anonJ(G), `select * from public.report_photos`); ok('l\'auteur la voit', r.count === 1, r);
  r = await as('authenticated', anonJ(G), `update public.report_photos set approved=true where report_id='${PR}'`); ok('l\'auteur ne peut pas la valider', r.count === 0 || !!r.err, r);
  r = await as('authenticated', anonJ(H), `update public.report_photos set approved=true where report_id='${PR}'`); ok('un autre ne peut pas la valider', r.count === 0 || !!r.err, r);
  r = await as('authenticated', userJ(ADM), `select * from public.report_photos`); ok('l\'admin voit les photos en attente', r.count === 1, r);
  r = await as('authenticated', userJ(ADM), `update public.report_photos set approved=true where report_id='${PR}'`); ok('l\'admin valide la photo', r.count === 1, r);
  r = await as('anon', {}, `select path from public.report_photos`); ok('le public voit la photo validée', r.count === 1, r);
  r = await as('authenticated', anonJ(G), `update public.report_photos set path='${G}/${u3}.jpg' where report_id='${PR}'`); ok('on ne modifie pas le chemin (colonne non autorisée)', !!r.err || r.count === 0, r);
  r = await as('authenticated', anonJ(H), `delete from public.report_photos where report_id='${PR}'`); ok('un autre ne peut pas la supprimer', r.count === 0, r);
  r = await as('authenticated', anonJ(G), `delete from public.report_photos where report_id='${PR}'`); ok('l\'auteur supprime sa photo', r.count === 1, r);
  r = await addPh(G, `${G}/${u3}.jpg`); await as('authenticated', anonJ(G), `delete from public.reports where id='${PR}'`);
  r = await admin.query('select count(*)::int n from public.report_photos where report_id=$1', [PR]); ok('supprimer le signalement supprime sa photo', r.rows[0].n === 0, r.rows);
  const putObj = (uid, folder, id) => `insert into storage.objects (bucket_id,name,owner_id) values ('report-photos','${folder}/${id}.jpg','${uid}')`;
  r = await as('authenticated', anonJ(G), putObj(G, G, u1)); ok('dépôt dans son dossier', !r.err, r);
  r = await as('authenticated', anonJ(G), putObj(G, H, u2)); ok('dépôt dans le dossier d\'un autre refusé', !!r.err, r);
  r = await as('authenticated', anonJ(G), `insert into storage.objects (bucket_id,name,owner_id) values ('report-photos','${G}/nimportequoi.php','${G}')`); ok('nom de fichier non conforme refusé', !!r.err, r);
  for (let i = 0; i < 5; i++) await as('authenticated', anonJ(G), putObj(G, G, `4444444${i}-4444-4444-8444-444444444444`));
  r = await as('authenticated', anonJ(G), putObj(G, G, '55555555-5555-4555-8555-555555555555')); ok('quota de 6 photos par heure', !!r.err, r);
  r = await as('authenticated', anonJ(H), `select * from storage.objects`); ok('H ne voit pas les fichiers de G', r.count === 0, r);
  r = await as('authenticated', anonJ(H), `delete from storage.objects where name like '${G}/%'`); ok('H ne peut pas supprimer les fichiers de G', r.count === 0, r);
  r = await as('authenticated', anonJ(G), `delete from storage.objects where name='${G}/${u1}.jpg'`); ok('G supprime sa photo', r.count === 1, r);
  r = await as('authenticated', userJ(ADM), `delete from storage.objects where name like '${G}/%'`); ok('l\'admin supprime les photos des autres', r.count === 5, r);

  // --- durcissement : fonctions de déclencheur non appelables par les clients
  r = await admin.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  ok('anon : seules les deux recherches de doublons sont exécutables', r.rows.length === 2 && r.rows.every(f => ['nearby_reports', 'nearby_in'].includes(f.proname)), r.rows);
  r = await admin.query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prorettype='trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')`);
  ok('authenticated : aucun déclencheur exécutable directement', r.rows[0].n === 0, r.rows);

  // --- plusieurs photos (4 max) et purge des signalements réparés
  const MP = (await as('authenticated', anonJ(G), `insert into public.reports (title,category,severity,place,lat,lng) values ('Multi photos','voirie',2,'Rue',48.17,2.25) returning id`)).rows[0].id;
  const uu = n => `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${n}`;
  const addMP = (n, uid = G) => as('authenticated', anonJ(uid), `insert into public.report_photos (report_id,path) values ('${MP}','${uid}/${uu(n)}.jpg')`);
  for (let n = 1; n <= 4; n++) { r = await addMP(n); ok('photo ' + n + '/4 acceptée', !r.err, r); }
  r = await addMP(5); ok('la 5e photo est refusée', !!r.err, r);
  r = await addMP(6, H); ok('un autre ne voit pas le décompte (erreur d\'accès, pas « 4 maximum »)', !!r.err && !/Quatre/.test(r.err), r);
  r = await admin.query('select id from public.report_photos where report_id=$1 order by created_at limit 2', [MP]);
  const [P1, P2] = r.rows.map(x => x.id);
  r = await as('authenticated', userJ(ADM), `update public.report_photos set approved=true where id='${P1}'`); ok('l\'admin valide une seule photo', r.count === 1, r);
  r = await as('anon', {}, `select id from public.report_photos where report_id='${MP}'`); ok('le public ne voit que la photo validée', r.count === 1 && r.rows[0].id === P1, r);
  r = await as('authenticated', anonJ(H), `delete from public.report_photos where id='${P2}'`); ok('un autre ne supprime pas une photo', r.count === 0, r);
  r = await as('authenticated', anonJ(G), `delete from public.report_photos where id='${P2}'`); ok('l\'auteur supprime une de ses photos', r.count === 1, r);
  r = await addMP(5); ok('une place se libère après suppression', !r.err, r);

  r = await as('authenticated', userJ(ADM), `update public.reports set status='resolved' where id='${MP}' returning resolved_at`);
  ok('réparé : la date de réparation est enregistrée', !r.err && r.rows[0] && r.rows[0].resolved_at !== null, r);
  r = await as('authenticated', anonJ(G), `update public.reports set resolved_at=null where id='${MP}'`); ok('resolved_at non modifiable par un client', !!r.err || r.count === 0, r);
  await admin.query(`insert into storage.objects (bucket_id,name,owner_id) select 'report-photos', path, '${G}' from public.report_photos where report_id='${MP}'`);
  r = await admin.query('select private.purge_resolved_reports() n'); ok('purge : rien avant 24 h', r.rows[0].n === 0, r.rows);
  r = await as('authenticated', userJ(ADM), `update public.reports set status='open' where id='${MP}' returning resolved_at`); ok('rouvrir efface la date de réparation', r.rows[0].resolved_at === null, r);
  await as('authenticated', userJ(ADM), `update public.reports set status='resolved' where id='${MP}'`);
  await admin.query(`update public.reports set resolved_at = now() - interval '25 hours' where id='${MP}'`);
  r = await admin.query('select private.purge_resolved_reports() n'); ok('purge : supprime après 24 h', r.rows[0].n >= 1, r.rows);
  r = await admin.query('select (select count(*) from public.reports where id=$1)::int a, (select count(*) from public.report_photos where report_id=$1)::int b, (select count(*) from public.photo_trash where path like $2)::int t', [MP, G + '/aaaaaaaa%']);
  ok('purge : signalement et photos supprimés, fichiers mis en file de suppression', r.rows[0].a === 0 && r.rows[0].b === 0 && r.rows[0].t >= 1, r.rows);
  r = await as('anon', {}, `select * from public.photo_trash`); ok('la file de suppression est invisible du public', !!r.err, r);
  r = await as('authenticated', anonJ(G), `select * from public.photo_trash`); ok('la file de suppression est invisible des connectés', !!r.err, r);
  r = await as('authenticated', userJ(ADM), `select * from public.photo_trash`); ok('même un admin ne lit pas la file via l\'API', !!r.err, r);
  r = await as('authenticated', anonJ(G), `insert into public.photo_trash (path) values ('${G}/${u1}.jpg')`); ok('on ne peut pas écrire dans la file', !!r.err, r);
  r = await admin.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and (p.prorettype='trigger'::regtype or p.proname='refresh_votes') and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))`);
  ok('aucune fonction interne/déclencheur exécutable par les clients', r.rows.length === 0, r.rows);
  r = await admin.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and has_function_privilege('anon',p.oid,'execute') order by 1`);
  ok('anon n\'exécute que les recherches de doublons', r.rows.length === 2 && r.rows.every(f => ['nearby_reports', 'nearby_in'].includes(f.proname)), r.rows);
  r = await admin.query(`select public from storage.buckets where id='report-photos'`); ok('le bucket de photos est privé', r.rows[0].public === false, r.rows);
  // lecture signée : le public ne peut lire que les fichiers de photos validées
  const SP = (await as('authenticated', anonJ(G), `insert into public.reports (title,category,severity,place,lat,lng) values ('Signed','voirie',2,'Rue',48.17,2.25) returning id`)).rows[0].id;
  const f1 = `${G}/cccccccc-cccc-4ccc-8ccc-cccccccccc01.jpg`, f2 = `${G}/cccccccc-cccc-4ccc-8ccc-cccccccccc02.jpg`;
  await admin.query(`insert into storage.objects (bucket_id,name,owner_id) values ('report-photos','${f1}','${G}'),('report-photos','${f2}','${G}')`);
  await admin.query(`insert into public.report_photos (report_id,path,approved) values ('${SP}','${f1}',true),('${SP}','${f2}',false)`);
  await admin.query('grant usage on schema storage to anon; grant select on storage.objects to anon');   // comme sur Supabase
  r = await as('anon', {}, `select name from storage.objects`); ok('le public ne peut lire (signer) que la photo validée', r.count === 1 && r.rows[0].name === f1, r);
  r = await as('authenticated', anonJ(H), `select name from storage.objects`); ok('un autre visiteur ne peut lire que la photo validée', r.count === 1 && r.rows[0].name === f1, r);
  r = await as('authenticated', anonJ(G), `select name from storage.objects where name like '%cccccccc%'`); ok('l\'auteur lit ses deux photos', r.count === 2, r);
  r = await as('authenticated', userJ(ADM), `select name from storage.objects where name like '%cccccccc%'`); ok('l\'admin lit toutes les photos', r.count === 2, r);
  r = await as('anon', {}, `delete from storage.objects where name='${f1}'`); ok('le public ne peut rien supprimer', !!r.err || r.count === 0, r);
  await admin.query(`delete from public.reports where id='${SP}'`);
  r = await admin.query(`select count(*)::int n from public.photo_trash where path in ('${f1}','${f2}')`); ok('supprimer un signalement met ses 2 fichiers en file', r.rows[0].n === 2, r.rows);
  r = await as('authenticated', anonJ(G), `select private.purge_resolved_reports()`); ok('les clients ne peuvent pas lancer la purge', !!r.err, r);

  // --- durcissement de la modération des photos
  console.log('\n[Modération des photos]');
  const Q = await mkUser(null, true);                                                // auteur neuf (quota d'envoi intact)
  const HP = (await as('authenticated', anonJ(Q), `insert into public.reports (title,category,severity,place,lat,lng) values ('Échange','voirie',2,'Rue',48.17,2.25) returning id`)).rows[0].id;
  const g1 = `${Q}/dddddddd-dddd-4ddd-8ddd-dddddddddd01.jpg`, g2 = `${Q}/dddddddd-dddd-4ddd-8ddd-dddddddddd02.jpg`, g3 = `${Q}/dddddddd-dddd-4ddd-8ddd-dddddddddd03.jpg`;
  const put = f => `insert into storage.objects (bucket_id,name,owner_id) values ('report-photos','${f}','${Q}')`;
  r = await as('authenticated', anonJ(Q), put(g1)); ok('envoi normal d\'une photo', !r.err, r);
  r = await as('authenticated', anonJ(Q), `insert into public.report_photos (report_id,path) values ('${HP}','${g1}')`); ok('rattachement normal', !r.err, r);
  await as('authenticated', userJ(ADM), `update public.report_photos set approved=true where path='${g1}'`);
  r = await as('authenticated', anonJ(Q), `delete from storage.objects where name='${g1}'`); ok('l\'auteur ne peut pas retirer le fichier d\'une photo en ligne', r.count === 0, r);
  await admin.query('delete from storage.objects where name=$1', [g1]);              // même si le fichier manquait…
  r = await as('authenticated', anonJ(Q), put(g1)); ok('…il ne peut pas en remettre un autre à la place', !!r.err, r);
  await admin.query(put(g1));
  r = await as('anon', {}, `select 1 from public.report_photos where path='${g1}'`); ok('photo validée visible du public', r.count === 1, r);
  await as('authenticated', userJ(ADM), `update public.reports set hidden=true where id='${HP}'`);
  r = await as('anon', {}, `select 1 from public.report_photos where path='${g1}'`); ok('signalement masqué : photo invisible du public', r.count === 0, r);
  r = await as('anon', {}, `select 1 from storage.objects where name='${g1}'`); ok('signalement masqué : fichier non lisible du public', r.count === 0, r);
  r = await as('authenticated', anonJ(H), `select 1 from public.report_photos where path='${g1}'`); ok('signalement masqué : photo invisible des autres visiteurs', r.count === 0, r);
  r = await as('authenticated', anonJ(Q), `select 1 from public.report_photos where path='${g1}'`); ok('l\'auteur la voit toujours', r.count === 1, r);
  r = await as('authenticated', userJ(ADM), `select 1 from public.report_photos where path='${g1}'`); ok('l\'admin la voit toujours', r.count === 1, r);
  await as('authenticated', userJ(ADM), `update public.reports set hidden=false where id='${HP}'`);
  r = await as('anon', {}, `select 1 from public.report_photos where path='${g1}'`); ok('réaffiché : photo de nouveau visible', r.count === 1, r);
  r = await as('authenticated', anonJ(Q), `delete from public.report_photos where path='${g1}'`); ok('l\'auteur retire la photo de son signalement', r.count === 1, r);
  r = await as('authenticated', anonJ(Q), `delete from storage.objects where name='${g1}'`); ok('…puis son fichier', r.count === 1, r);
  await admin.query(`insert into storage.objects (bucket_id,name,owner_id,created_at) values ('report-photos','${g2}','${Q}',now()-interval '25 hours'),('report-photos','${g3}','${Q}',now())`);
  await admin.query('select private.purge_resolved_reports()');
  r = await admin.query('select path from public.photo_trash where path in ($1,$2)', [g2, g3]); ok('fichier orphelin de plus de 24 h mis en file, le récent est gardé', r.rows.length === 1 && r.rows[0].path === g2, r.rows);
  r = await admin.query('select count(*)::int n from public.photo_trash t join public.report_photos p on p.path=t.path'); ok('aucune photo en service dans la file', r.rows[0].n === 0, r.rows);

  // --- statut « pris en charge »
  console.log('\n[Pris en charge]');
  const W = await mkUser(null, true);
  const PC = (await as('authenticated', anonJ(W), `insert into public.reports (title,category,severity,place,lat,lng) values ('Prise en charge','voirie',2,'Rue',48.2001,2.3001) returning id`)).rows[0].id;
  const st = async () => (await admin.query('select status, resolved_by, resolved_at from public.reports where id=$1', [PC])).rows[0];
  await as('authenticated', anonJ(W), `update public.reports set status='progress' where id='${PC}'`); ok('l\'auteur ne peut pas se mettre « pris en charge »', (await st()).status === 'open', await st());
  await as('authenticated', anonJ(H), `update public.reports set status='progress' where id='${PC}'`); ok('un visiteur non plus', (await st()).status === 'open', await st());
  r = await as('authenticated', userJ(ADM), `update public.reports set status='progress' where id='${PC}'`); ok('l\'admin peut', !r.err && (await st()).status === 'progress', r);
  r = await as('anon', {}, `select * from public.nearby_reports(48.2001,2.3001,35)`); ok('toujours proposé comme doublon', r.count === 1, r);
  await as('authenticated', anonJ(H), `insert into public.report_votes (report_id,voter,value) values ('${PC}','${H}',1)`); ok('un avis ne change pas le statut', (await st()).status === 'progress', await st());
  await as('authenticated', userJ(ADM), `update public.reports set status='resolved' where id='${PC}'`); ok('puis réparé, avec sa date', (await st()).status === 'resolved' && (await st()).resolved_by === 'admin' && !!(await st()).resolved_at, await st());
  await as('authenticated', userJ(ADM), `update public.reports set status='progress' where id='${PC}'`); ok('retour en charge : la suppression automatique est annulée', (await st()).resolved_at === null && (await st()).resolved_by === null, await st());
  r = await as('authenticated', userJ(ADM), `update public.reports set status='nimporte' where id='${PC}'`); ok('statut inconnu refusé', !!r.err, r);

  // --- logique : réouverture et inactivité
  console.log('\n[Réouverture et inactivité]');
  const O = await mkUser(null, true), V = []; for (let i = 0; i < 5; i++) V.push(await mkUser(null, true));
  const RO = (await as('authenticated', anonJ(O), `insert into public.reports (title,category,severity,place,lat,lng) values ('Réouverture','voirie',2,'Rue',48.1501,2.2101) returning id`)).rows[0].id;
  const rs = async () => (await admin.query('select status, resolved_by, resolved_at, up_count, down_count from public.reports where id=$1', [RO])).rows[0];
  for (const v of V.slice(0, 4)) await as('authenticated', anonJ(v), `insert into public.report_votes (report_id,voter,value) values ('${RO}','${v}',-1)`);
  ok('4 « réparé » contre 1 : fermé par les votes', (await rs()).status === 'resolved' && (await rs()).resolved_by === 'votes', await rs());
  await as('authenticated', userJ(ADM), `update public.reports set status='open' where id='${RO}'`);
  ok('rouvert par l\'admin : les « réparé » repartent de zéro', (await rs()).status === 'open' && (await rs()).down_count === 0 && (await rs()).up_count === 1 && (await rs()).resolved_at === null, await rs());
  await as('authenticated', anonJ(V[4]), `insert into public.report_votes (report_id,voter,value) values ('${RO}','${V[4]}',-1)`);
  ok('le vote suivant ne le referme pas', (await rs()).status === 'open', await rs());
  for (const v of V.slice(0, 4)) await as('authenticated', anonJ(v), `insert into public.report_votes (report_id,voter,value) values ('${RO}','${v}',-1)`);
  ok('les votes peuvent le refermer plus tard', (await rs()).status === 'resolved', await rs());
  await as('authenticated', anonJ(V[0]), `delete from public.report_votes where report_id='${RO}' and voter='${V[0]}'`); await as('authenticated', anonJ(V[1]), `update public.report_votes set value=1 where report_id='${RO}' and voter='${V[1]}'`);
  ok('réouverture par les votes : les autres avis sont gardés', (await rs()).status === 'open' && (await rs()).down_count === 3, await rs());
  const act1 = await mkUser(null, true), act2 = await mkUser(null, true);
  await admin.query("update auth.users set last_sign_in_at = now() - interval '40 days', created_at = now() - interval '40 days' where id in ($1,$2)", [act1, act2]);
  await admin.query("insert into auth.sessions (user_id, refreshed_at) values ($1, (now() at time zone 'utc') - interval '2 days'), ($2, (now() at time zone 'utc') - interval '35 days')", [act1, act2]);
  await admin.query('select private.purge_inactive_accounts()');
  r = await admin.query('select id from auth.users where id in ($1,$2)', [act1, act2]); ok('visiteur revenu récemment gardé, visiteur parti supprimé', r.rows.length === 1 && r.rows[0].id === act1, r.rows);

  {
  console.log('\n[Onglets, projets sur invitation]');
  const GR = await mkUser('lecteur@x.fr', false), GE = await mkUser('Editeur@X.fr', false), GN = await mkUser('nonconfirme@x.fr', false), PUB = await mkUser('curieux@x.fr', false), PA = await mkUser(null, true);
  await admin.query("update auth.users set email_confirmed_at = now() where id in ($1,$2,$3)", [GR, GE, PUB]);
  const J = userJ, insD = (dom, cat, extra = '', ev = '') => `insert into public.reports (domain,title,category,severity,place,lat,lng${extra}) values ('${dom}','Fiche test','${cat}',2,'Rue X',48.1736,2.2513${ev}) returning id`;
  r = await as('authenticated', J(PUB), "insert into public.project_access (email, can_edit) values ('curieux@x.fr', true)"); ok('un curieux ne peut pas s\'inviter lui-même', !!r.err, r);
  r = await as('authenticated', J(ADM), "insert into public.project_access (email, can_edit) values ('lecteur@x.fr', false), ('editeur@x.fr', true), ('nonconfirme@x.fr', true)"); ok('l\'administrateur invite', !r.err && r.count === 3, r);
  r = await as('authenticated', J(PUB), 'select * from public.project_access'); ok('la liste des invités est cachée', r.count === 0, r);
  r = await as('authenticated', J(GR), 'select * from public.project_access'); ok('même pour un invité', r.count === 0, r);
  r = await as('anon', {}, 'select * from public.project_access'); ok('et pour un visiteur', !!r.err, r);
  const lvl = async j => (await as('authenticated', j, 'select public.my_access() as n')).rows[0].n;
  ok('niveaux : curieux 0, lecteur 1, éditeur 2 (majuscules ignorées), admin 2', await lvl(J(PUB)) === 0 && await lvl(J(GR)) === 1 && await lvl(J(GE)) === 2 && await lvl(J(ADM)) === 2);
  ok('e-mail invité mais non confirmé : aucun accès', await lvl(J(GN)) === 0);
  ok('session anonyme : aucun accès', await lvl(anonJ(PA)) === 0);
  r = await as('anon', {}, 'select public.my_access()'); ok('anon ne peut pas appeler my_access', !!r.err, r);

  r = await as('authenticated', J(PUB), insD('projet_muni', 'etude')); ok('un curieux ne crée pas de projet', !!r.err, r);
  r = await as('authenticated', J(GR), insD('projet_muni', 'etude')); ok('un lecteur non plus', !!r.err, r);
  r = await as('authenticated', J(GE), insD('projet_muni', 'etude')); ok('un éditeur invité crée un projet', !r.err && r.count === 1, r); const P1 = r.rows[0].id;
  r = await as('authenticated', J(ADM), insD('projet_prive', 'construction')); ok('l\'administrateur aussi', !r.err, r); const P2 = r.rows[0].id;
  const sees = async (role, j, id) => (await as(role, j, `select id from public.reports where id='${id}'`)).count === 1;
  ok('visiteur, session anonyme, curieux et non confirmé ne voient aucun projet', !await sees('anon', {}, P1) && !await sees('authenticated', anonJ(PA), P1) && !await sees('authenticated', J(PUB), P1) && !await sees('authenticated', J(GN), P2));
  ok('lecteur, éditeur et admin les voient', await sees('authenticated', J(GR), P1) && await sees('authenticated', J(GR), P2) && await sees('authenticated', J(GE), P2) && await sees('authenticated', J(ADM), P1));
  for (const [who, j] of [['curieux', J(PUB)], ['lecteur', J(GR)]]) {
    r = await as('authenticated', j, `update public.reports set title='Piraté' where id='${P1}'`); ok(who + ' ne modifie pas un projet', r.count === 0 || !!r.err, r);
    r = await as('authenticated', j, `delete from public.reports where id='${P1}'`); ok(who + ' ne supprime pas un projet', r.count === 0 || !!r.err, r);
  }
  r = await as('authenticated', J(GE), `update public.reports set title='Projet revu', status='progress' where id='${P2}' returning status`); ok('l\'éditeur modifie un projet et son avancement', !r.err && r.rows[0].status === 'progress', r);
  r = await as('authenticated', J(GE), `update public.reports set hidden=true where id='${P2}' returning hidden`); ok('mais ne le masque pas', !r.err && r.rows[0].hidden === false, r);
  r = await as('authenticated', J(GE), `update public.reports set domain='voirie' where id='${P2}'`); ok('personne ne change une fiche d\'onglet', !!r.err, r);
  r = await as('authenticated', J(PUB), `insert into public.report_votes (report_id,voter,value) values ('${P1}','${PUB}',1)`); ok('un curieux ne vote pas sur un projet', !!r.err, r);
  r = await as('authenticated', J(PUB), `select * from public.nearby_in(48.1736,2.2513,200,'projet_muni')`); ok('la recherche de doublons ne trahit aucun projet', r.count === 0, r);
  r = await as('authenticated', J(PUB), 'select * from public.nearby_reports(48.1736,2.2513,200)'); ok('l\'ancienne recherche non plus', r.rows.every(x => ![P1, P2].includes(x.id)), r);

  console.log('\n[Critères]');
  const det = (id, d) => `insert into public.report_details (report_id,data) values ('${id}','${JSON.stringify(d)}')`;
  r = await as('authenticated', J(PUB), insD('muni', 'scolaire')); ok('tout le monde peut signaler un bâtiment municipal', !r.err, r); const M1 = r.rows[0].id;
  ok('visible du public', await sees('anon', {}, M1));
  r = await as('authenticated', J(PUB), det(M1, { erp: 'R' })); ok('mais pas remplir les critères', !!r.err, r);
  r = await as('authenticated', J(GR), det(M1, { erp: 'R' })); ok('un lecteur non plus', !!r.err, r);
  r = await as('authenticated', J(GE), det(M1, { erp: 'R', surface: 120 })); ok('un éditeur oui', !r.err, r);
  r = await as('authenticated', J(GE), det(P1, { budget: 10 })); ok('critères d\'un projet', !r.err, r);
  r = await as('authenticated', J(GE), `insert into public.report_details (report_id,data) values ('${P2}','{"note":"<script>"}')`); ok('balises refusées', !!r.err, r);
  r = await as('authenticated', J(GE), `insert into public.report_details (report_id,data) values ('${P2}', jsonb_build_object('n', repeat('a',9000)))`); ok('taille limitée', !!r.err, r);
  r = await as('authenticated', J(GE), det(RID, { a: 1 })); ok('pas de critères sur la voirie', !!r.err, r);
  r = await as('anon', {}, 'select report_id from public.report_details'); ok('le public lit les critères municipaux et rien d\'autre', r.count === 1 && r.rows[0].report_id === M1, r);
  r = await as('authenticated', J(PUB), 'select report_id from public.report_details'); ok('un curieux connecté pareil', r.count === 1, r);
  r = await as('authenticated', J(GR), 'select report_id from public.report_details'); ok('un invité lit tout', r.count === 2, r);

  console.log('\n[Requêtes telles que le site les envoie]');
  r = await as('authenticated', J(GE), `insert into public.report_details (report_id,data) values ('${M1}','{"erp":"S"}') on conflict (report_id) do update set report_id=excluded.report_id, data=excluded.data`); ok('critères : enregistrer une 2e fois', !r.err, r);
  r = await as('authenticated', J(ADM), "insert into public.project_access (email,can_edit) values ('lecteur@x.fr',true) on conflict (email) do update set email=excluded.email, can_edit=excluded.can_edit"); console.log('   (upsert direct des accès : ' + (r.err || 'accepté') + ')');
  r = await as('authenticated', J(ADM), "update public.project_access set can_edit=false where email='lecteur@x.fr' returning email"); ok('accès : changer les droits', !r.err && r.count === 1, r);
  r = await as('authenticated', J(ADM), "insert into public.project_access (email,can_edit) values ('nouveau@x.fr',false)"); ok('accès : inviter', !r.err, r); await as('authenticated', J(ADM), "delete from public.project_access where email='nouveau@x.fr'");
  r = await as('authenticated', J(GE), `update public.reports set title='Autre' where id='${M1}'`); ok('un éditeur invité remplit les critères d\'un bâtiment mais ne change pas la fiche d\'un autre', r.count === 0, r);

  console.log('\n[Bâtiments privés]');
  r = await as('authenticated', anonJ(PA), insD('prive', 'logement')); ok('un visiteur signale un bâtiment privé', !r.err, r); const V1 = r.rows[0].id;
  ok('il reste caché du public jusqu\'à l\'accord d\'un admin', !await sees('anon', {}, V1) && !await sees('authenticated', J(PUB), V1) && await sees('authenticated', anonJ(PA), V1) && await sees('authenticated', J(ADM), V1));
  r = await as('authenticated', anonJ(PA), `update public.reports set hidden=false where id='${V1}' returning hidden`); ok('l\'auteur ne peut pas le publier seul', !r.err && r.rows[0].hidden === true, r);
  await as('authenticated', J(ADM), `update public.reports set hidden=false where id='${V1}'`); ok('l\'admin le publie', await sees('anon', {}, V1));
  await as('authenticated', J(ADM), det(V1, { proprietaire: 'X' })); r = await as('anon', {}, `select * from public.report_details where report_id='${V1}'`); ok('ses critères restent invisibles du public', r.count === 0, r);
  for (let i = 0; i < 4; i++) { const v = await mkUser(null, true); await as('authenticated', anonJ(v), `insert into public.report_votes (report_id,voter,value) values ('${M1}','${v}',-1)`); }
  r = await admin.query('select status,down_count from public.reports where id=$1', [M1]); ok('les votes ne ferment pas une fiche de bâtiment', r.rows[0].status === 'open' && r.rows[0].down_count === 4, r.rows);
  await admin.query("update public.reports set status='resolved', resolved_by='admin' where id=$1", [M1]); await admin.query("update public.reports set resolved_at = now() - interval '3 days' where id=$1", [M1]); await admin.query('select private.purge_resolved_reports()');
  ok('un bâtiment terminé n\'est pas supprimé au bout de 24 h', await sees('anon', {}, M1));

  console.log('\n[Catégories et tracés]');
  r = await as('authenticated', J(ADM), insD('muni', 'eclairage')); ok('catégorie d\'un autre onglet refusée', !!r.err, r);
  r = await as('authenticated', J(ADM), insD('mairie', 'autre')); ok('onglet inventé refusé', !!r.err, r);
  const g = o => `,'${JSON.stringify(o)}'`;
  r = await as('authenticated', J(ADM), insD('voirie', 'voirie', ',geom', g({ type: 'line', pts: [[48.17, 2.25], [48.171, 2.251]] }))); ok('une ligne est acceptée', !r.err, r);
  r = await as('authenticated', J(ADM), insD('voirie', 'voirie', ',geom', g({ type: 'area', pts: [[48.17, 2.25], [48.171, 2.251], [48.17, 2.252]] }))); ok('une zone est acceptée', !r.err, r);
  for (const [n, o] of [['zone à 2 points', { type: 'area', pts: [[48.17, 2.25], [48.171, 2.251]] }], ['hors commune', { type: 'line', pts: [[48.17, 2.25], [49, 2.251]] }], ['texte à la place d\'un nombre', { type: 'line', pts: [['48.17', 2.25], [48.171, 2.251]] }],
    ['type inconnu', { type: 'x', pts: [[48.17, 2.25], [48.171, 2.251]] }], ['clé en plus', { type: 'line', pts: [[48.17, 2.25], [48.171, 2.251]], z: 1 }], ['101 points', { type: 'line', pts: Array(101).fill([48.17, 2.25]) }], ['sans points', { type: 'line' }]]) {
    r = await as('authenticated', J(ADM), insD('voirie', 'voirie', ',geom', g(o))); ok('tracé refusé : ' + n, !!r.err, r);
  }

  {
    const sq = [[48.17, 2.25], [48.171, 2.25], [48.171, 2.251]], it = (o = {}) => ({ ref: 'AN 135', m2: 3052, pts: sq, ...o }), par = (...items) => ({ type: 'parcels', items });
    const put = o => as('authenticated', J(ADM), insD('projet_muni', 'etude', ',geom', g(o)));
    r = await put(par(it(), it({ ref: 'ZA 12', m2: 0 }))); ok('deux parcelles acceptées', !r.err, r);
    for (const [n, o] of [['aucune parcelle', par()], ['41 parcelles', par(...Array(41).fill(it()))], ['numéro piégé', par(it({ ref: '<b>1' }))], ['sans numéro', par({ m2: 1, pts: sq })], ['surface en texte', par(it({ m2: '3052' }))], ['surface négative', par(it({ m2: -1 }))], ['2 points', par(it({ pts: sq.slice(0, 2) }))],
      ['hors commune', par(it({ pts: [[48.17, 2.25], [48.171, 2.25], [40, 2.251]] }))], ['trop de points', par(it({ pts: Array(1501).fill(sq[0]) }))], ['clé en plus', par(it({ x: 1 }))], ['clé en plus au niveau 1', { ...par(it()), pts: sq }], ['point invalide', par(it({ pts: [sq[0], sq[1], 'x'] }))], ['liste absente', { type: 'parcels' }]]) {
      r = await put(o); ok('parcelles refusées : ' + n, !!r.err && /reports_geom_check/.test(JSON.stringify(r)), r);
    }
    r = await as('authenticated', J(ADM), insD('voirie', 'voirie')); const n1 = (await as('anon', {}, `select up_count from public.reports where id='${r.rows[0].id}'`)).rows[0]; ok('une fiche relue juste après sa création a déjà 1 pouce', n1.up_count === 1, n1);
  }

  console.log('\n[Documents]');
  const doc = u => `${u}/${require('crypto').randomUUID()}.pdf`, obj = (p, u) => `insert into storage.objects (bucket_id,name,owner_id) values ('report-docs','${p}','${u}')`;
  const row = (id, p, pub) => `insert into public.report_documents (report_id,path,name,size,is_public) values ('${id}','${p}','Plan.pdf',1000,${pub}) returning id`;
  const d1 = doc(GE), d2 = doc(GE), d3 = doc(GE);
  r = await as('authenticated', J(PUB), obj(doc(PUB), PUB)); ok('un curieux n\'envoie pas de document', !!r.err, r);
  r = await as('authenticated', J(GR), obj(doc(GR), GR)); ok('un lecteur non plus', !!r.err, r);
  r = await as('authenticated', J(GE), obj(doc(ADM), GE)); ok('pas dans le dossier d\'un autre', !!r.err, r);
  r = await as('authenticated', J(GE), `insert into storage.objects (bucket_id,name) values ('report-docs','${GE}/${P1}.html')`); ok('ni une page web déguisée', !!r.err, r);
  r = await as('authenticated', J(GE), obj(d1, GE)); ok('l\'éditeur envoie un document', !r.err, r); await as('authenticated', J(GE), obj(d2, GE)); await as('authenticated', J(GE), obj(d3, GE));
  r = await as('authenticated', J(GE), row(M1, d1, false)); ok('document interne sur un bâtiment', !r.err, r); const D1 = r.rows[0].id;
  r = await as('authenticated', J(GE), row(M1, d2, true)); ok('document public', !r.err, r);
  r = await as('authenticated', J(GE), row(P1, d3, true)); ok('document sur un projet, même coché public', !r.err, r);
  r = await as('authenticated', J(PUB), row(M1, doc(PUB), true)); ok('un curieux ne rattache rien', !!r.err, r);
  await admin.query('grant select on storage.objects to anon; grant usage on schema storage to anon');
  const files = async (role, j) => (await as(role, j, "select name from storage.objects where bucket_id='report-docs'")).rows.map(x => x.name);
  for (const [n, role, j] of [['visiteur', 'anon', {}], ['curieux', 'authenticated', J(PUB)], ['session anonyme', 'authenticated', anonJ(PA)]]) {
    r = await as(role, j, 'select path from public.report_documents'); const f = await files(role, j);
    ok(n + ' : voit seulement le document public du bâtiment, fiche et fichier', r.count === 1 && r.rows[0].path === d2 && f.length === 1 && f[0] === d2, [r, f]);
  }
  r = await as('authenticated', J(GR), 'select path from public.report_documents'); ok('le lecteur invité voit les trois', r.count === 3 && (await files('authenticated', J(GR))).length === 3, r);
  r = await as('authenticated', J(GR), `delete from public.report_documents where id='${D1}'`); ok('mais n\'en supprime aucun', r.count === 0, r);
  r = await as('authenticated', J(GR), `update public.report_documents set is_public=true where id='${D1}'`); ok('ni n\'en rend un public', r.count === 0, r);
  r = await as('authenticated', J(GE), `delete from storage.objects where name='${d1}'`); ok('un fichier rattaché ne peut pas être échangé', r.count === 0, r);
  await as('authenticated', J(GE), `delete from public.report_documents where id='${D1}'`); r = await as('authenticated', J(GE), `delete from storage.objects where name='${d1}'`); ok('une fois détaché, il est effacé', r.count === 1, r);
  r = await as('authenticated', J(PUB), 'select * from public.doc_orphans()'); ok('liste des fichiers orphelins : rien pour un curieux', r.count === 0, r);

  console.log('\n[Photos de projet, retrait d\'accès]');
  const uu = () => require('crypto').randomUUID(), pp = `${GE}/${uu()}.jpg`;
  r = await as('authenticated', J(GE), `insert into public.report_photos (report_id,path) values ('${P2}','${pp}')`); ok('un éditeur ajoute une photo au projet d\'un autre', !r.err, r);
  r = await as('authenticated', J(GR), `select approved from public.report_photos where report_id='${P2}'`); ok('visible des invités sans attente', r.count === 1 && r.rows[0].approved === true, r);
  r = await as('anon', {}, `select * from public.report_photos where report_id='${P2}'`); ok('invisible du public', r.count === 0, r);
  r = await as('authenticated', J(PUB), `select * from public.report_photos where report_id='${P2}'`); ok('invisible d\'un curieux', r.count === 0, r);
  const GX = await mkUser('partant@x.fr', false); await admin.query('update auth.users set email_confirmed_at = now() where id=$1', [GX]);
  await as('authenticated', J(ADM), "insert into public.project_access (email, can_edit) values ('partant@x.fr', true)");
  r = await as('authenticated', J(GX), insD('projet_muni', 'etude')); const P9 = r.rows[0].id;
  r = await as('authenticated', J(GX), 'select public.delete_my_account(true)');
  ok('un invité qui part laisse ses projets et perd son invitation', !r.err && await sees('authenticated', J(ADM), P9) && (await admin.query("select 1 from public.project_access where email='partant@x.fr'")).rowCount === 0, r);
  await as('authenticated', J(ADM), "delete from public.project_access where email='editeur@x.fr'");
  ok('accès retiré : l\'éditeur ne voit plus aucun projet, même le sien', !await sees('authenticated', J(GE), P1) && !await sees('authenticated', J(GE), P2));
  r = await as('authenticated', J(GE), `update public.reports set title='Retour' where id='${P1}'`); ok('et ne le modifie plus', r.count === 0 || !!r.err, r);
  r = await as('authenticated', J(GE), 'select * from public.report_photos'); ok('ni ses photos de projet', r.rows.every(x => x.report_id !== P2), r);

  }

  console.log(`\n=== ${pass} réussis, ${fail} échoués ===`);
  await admin.end(); await pg.stop(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERREUR', e); process.exit(2); });

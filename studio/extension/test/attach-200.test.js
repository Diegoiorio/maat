'use strict';
require('./lang-it');
// 0.20.0: allegati nelle specifiche (screenshot e file per Claude) e «Chiedi una modifica» dopo la prova a mano.
// Git vero, Claude finto (terminali che registrano quello che ricevono).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const M = require('../lib/model');
const A = require('../lib/actions');
const ATC = require('../lib/attach');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
// un PNG vero di 1×1
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function tmp(prefix) { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); }

// ---------- lib/attach.js ----------
test('A200-1 nomi sicuri: niente percorsi, caratteri vietati, nomi riservati di Windows, file nascosti', () => {
  assert.strictEqual(ATC.safeName('../../etc/passwd'), 'passwd');
  assert.strictEqual(ATC.safeName('..\\..\\x.png'), 'x.png');
  assert.strictEqual(ATC.safeName('a<b>c:d"e|f?g*.png'), 'a_b_c_d_e_f_g_.png');
  assert.strictEqual(ATC.safeName('con.txt'), '_con.txt');
  assert.strictEqual(ATC.safeName('.bashrc'), 'bashrc');
  assert.strictEqual(ATC.safeName('..'), 'allegato');
  assert.strictEqual(ATC.safeName(''), 'allegato');
  assert.strictEqual(ATC.safeName('riga\nnuova.png'), 'riga_nuova.png');
  const long = ATC.safeName('x'.repeat(300) + '.png');
  assert.ok(long.length <= 100 && long.endsWith('.png'), 'tagliato, estensione tenuta');
});

test('A200-2 aggiungi, elenca, nomi doppi, togli, limiti di dimensione e di numero, copia', () => {
  const root = tmp('a200-lib-');
  const dir = path.join(root, '.maat', 'studio', 'drafts', 'd1', 'attachments');
  assert.deepStrictEqual(ATC.list(dir), [], 'cartella assente: nessuno');
  assert.strictEqual(ATC.add(dir, 'foto.png', Buffer.from(PNG, 'base64')), 'foto.png');
  assert.strictEqual(ATC.add(dir, 'FOTO.png', Buffer.from('x')), 'FOTO (2).png', 'stesso nome (anche maiuscole): un altro');
  assert.strictEqual(ATC.add(dir, '../nota.txt', Buffer.from('ciao')), 'nota.txt');
  const l = ATC.list(dir);
  assert.deepStrictEqual(l.map(x => x.name).sort(), ['FOTO (2).png', 'foto.png', 'nota.txt']);
  assert.ok(l.find(x => x.name === 'foto.png').image && !l.find(x => x.name === 'nota.txt').image);
  const th = ATC.listWithThumbs(dir).find(x => x.name === 'foto.png');
  assert.match(th.thumb, /^data:image\/png;base64,/, 'anteprima per il pannello');
  assert.ok(!fs.existsSync(path.join(root, '.maat', 'studio', 'drafts', 'd1', 'nota.txt')), 'mai fuori dalla cartella');
  assert.strictEqual(ATC.remove(dir, '../foto.png'), false, 'togliere: solo i nomi scritti da noi');
  assert.strictEqual(ATC.remove(dir, 'nota.txt'), true);
  assert.throws(() => ATC.add(dir, 'grande.bin', Buffer.alloc(ATC.MAX_FILE + 1)), e => e.code === 'EATTACH' && /troppo grande/.test(e.message));
  for (let i = ATC.list(dir).length; i < ATC.MAX_COUNT; i++) ATC.add(dir, `f${i}.txt`, Buffer.from('x'));
  assert.throws(() => ATC.add(dir, 'uno-di-troppo.txt', Buffer.from('x')), e => e.code === 'EATTACH' && /Al massimo/.test(e.message));
  const dst = path.join(root, 'wt', '.maat', 'studio', 'attachments');
  assert.strictEqual(ATC.copyAll(dir, dst).length, ATC.MAX_COUNT);
  assert.strictEqual(fs.readFileSync(path.join(dst, 'foto.png')).toString('base64'), PNG, 'copia identica');
});

test('A200-3 mai attraverso un collegamento: .maat che porta fuori dal progetto ⇒ errore, niente scritto fuori', { skip: process.platform === 'win32' }, () => {
  const root = tmp('a200-link-'), fuori = path.join(root, 'fuori'), prog = path.join(root, 'prog');
  fs.mkdirSync(fuori); fs.mkdirSync(prog);
  fs.symlinkSync(fuori, path.join(prog, '.maat'));
  assert.throws(() => ATC.add(path.join(prog, '.maat', 'studio', 'attachments'), 'x.png', Buffer.from('x')), e => e.code === 'EUNSAFEMETA');
  assert.deepStrictEqual(fs.readdirSync(fuori), [], 'niente fuori');
});

test('A200-4 sezione per Claude con i percorsi; stripSection toglie quella ricopiata', () => {
  assert.strictEqual(ATC.section('.maat/studio/attachments', []), '');
  const s = ATC.section('.maat/studio/attachments/', ['a.png', 'b c.pdf']);
  assert.match(s, /^## Allegati\n/);
  assert.match(s, /- `\.maat\/studio\/attachments\/a\.png`/);
  assert.match(s, /- `\.maat\/studio\/attachments\/b c\.pdf`/);
  assert.match(s, /strumento di lettura/);
  const md = '# Titolo\n\nTesto\n\n## Allegati\n\n- `vecchio/a.png`\n\n## Criteri\n\n- [ ] uno\n';
  const out = ATC.stripSection(md);
  assert.doesNotMatch(out, /vecchio/);
  assert.match(out, /## Criteri\n\n- \[ \] uno/, 'il resto resta');
});

// ---------- lib/actions.js ----------
function gitRepo(prefix) {
  const root = tmp(prefix), repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}

test('A200-5 task da specifica con allegati: copiati nel worktree, elencati nella specifica, fuori da git; anche per la task in attesa e per un\'altra proposta', async () => {
  const { root, repo } = gitRepo('a200-act-');
  const src = path.join(root, 'src-att');
  ATC.add(src, 'schermata.png', Buffer.from(PNG, 'base64'));
  const t = await A.createTask(repo, { request: '# Coupon\n\nTesto\n\n## Allegati\n\n- `.maat/studio/drafts/x/attachments/schermata.png`\n', title: 'Coupon', spec: true, mode: 'free', attachDir: src });
  const got = path.join(t.worktree, '.maat', 'studio', 'attachments', 'schermata.png');
  assert.ok(fs.existsSync(got), 'copiato nel worktree');
  const spec = fs.readFileSync(path.join(t.worktree, ...A.SPEC_REL.split('/')), 'utf8');
  assert.match(spec, /- `\.maat\/studio\/attachments\/schermata\.png`/, 'percorso della task');
  assert.doesNotMatch(spec, /drafts\/x/, 'la sezione ricopiata con i percorsi della bozza è sostituita');
  assert.strictEqual((spec.match(/## Allegati/g) || []).length, 1);
  assert.strictEqual(sh(t.worktree, 'status', '--porcelain'), '', 'gli allegati non sono file del progetto per git');
  // in attesa: la copia avviene quando parte
  const w = await A.createTask(repo, { request: '# Dopo\n', title: 'Dopo', spec: true, mode: 'free', attachDir: src, waitForId: t.id });
  assert.strictEqual(w.worktree, null);
  const reg = await M.loadRegistry(repo); reg.tasks.find(x => x.id === t.id).merged = true; await M.saveRegistry(repo, reg);
  const started = await A.startReady(repo);
  const w2 = started.find(x => x.id === w.id);
  assert.ok(w2 && fs.existsSync(path.join(w2.worktree, '.maat', 'studio', 'attachments', 'schermata.png')), 'copiato alla partenza');
  // un'altra proposta: dagli allegati già nel worktree, anche se la cartella d'origine non c'è più
  fs.rmSync(src, { recursive: true, force: true });
  const o = await A.createTask(repo, { request: '# Terza\n', title: 'Terza', spec: true, mode: 'free', attachDir: null });
  assert.ok(!fs.existsSync(path.join(o.worktree, '.maat', 'studio', 'attachments')), 'senza allegati: nessuna cartella');
  const alt = await A.createAlternative(repo, w2.id);
  assert.ok(fs.existsSync(path.join(alt.worktree, '.maat', 'studio', 'attachments', 'schermata.png')), 'la seconda proposta li ha');
  // senza specifica: niente cartella d'allegati ricordata
  const nf = await A.createTask(repo, { request: 'semplice', title: 'Semplice', spec: false, mode: 'free', attachDir: path.join(w2.worktree, '.maat', 'studio', 'attachments') });
  assert.strictEqual(nf.attachDir, undefined);
});

// ---------- extension.js: messaggi del pannello e «Chiedi una modifica» ----------
function setup(t) {
  const { root, repo } = gitRepo('a200-ext-');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: false, autoMerge: false });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const said = re => f.terminals.flatMap(x => x.sent).filter(x => re.test(x));
  const lastOf = type => f.posted.filter(m => m.type === type).pop();
  return { root, repo, f, answers, refresh, status, task, said, lastOf };
}
async function start(E) {
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.refresh();
}
const DRAFT = { kind: 'guided', fields: { title: 'Coupon', goal: 'Un coupon si usa una volta', criteria: ['Il secondo uso dice «già usato»'] }, free: '', depth: 'medium' };

test('A200-6 allegati della specifica: la bozza nasce con il primo, niente bozze doppie, scegli e togli; la task li riceve', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  await E.f.send({ type: 'attach', project: E.repo, scope: { kind: 'draft', tmp: 'n1', draft: DRAFT }, files: [{ name: '../schermata.png', data: PNG }], ref: 'crit:0' });
  const saved = E.lastOf('draftSaved');
  assert.ok(saved && saved.tmp === 'n1' && saved.id, 'la specifica nuova diventa bozza');
  let at = E.lastOf('attachments');
  assert.deepStrictEqual(at.list.map(x => x.name), ['schermata.png']);
  assert.deepStrictEqual(at.added, ['schermata.png']);
  assert.strictEqual(at.ref, 'crit:0', 'il campo su cui è caduto: il pannello ci scrive il riferimento');
  assert.match(at.list[0].thumb, /^data:image\/png/);
  // secondo allegato e salvataggio automatico con lo stesso id provvisorio: sempre la stessa bozza
  await E.f.send({ type: 'attach', project: E.repo, scope: { kind: 'draft', tmp: 'n1', draft: DRAFT }, files: [{ name: 'nota.txt', data: Buffer.from('ciao').toString('base64') }] });
  await E.f.send({ type: 'saveDraft', project: E.repo, tmp: 'n1', draft: { ...DRAFT } });
  assert.strictEqual((await S.listDrafts(E.repo)).length, 1, 'una bozza sola');
  assert.strictEqual(E.lastOf('draftSaved').id, saved.id);
  const id = saved.id, scope = { kind: 'draft', id, tmp: 'n1' };
  // «Scegli file…»
  const fuori = path.join(E.root, 'documento.pdf'); fs.writeFileSync(fuori, '%PDF-1.4');
  E.f.vscode.window.showOpenDialog = async () => [E.f.vscode.Uri.file(fuori)];
  await E.f.send({ type: 'attachPick', project: E.repo, scope });
  assert.deepStrictEqual(E.lastOf('attachments').list.map(x => x.name).sort(), ['documento.pdf', 'nota.txt', 'schermata.png']);
  // trascinato da Esplora risorse (uri file:), un uri non file si ignora
  const da = path.join(E.root, 'log.txt'); fs.writeFileSync(da, 'riga');
  const P = E.f.vscode.Uri.parse;
  E.f.vscode.Uri.parse = s => (String(s).startsWith('file://') ? E.f.vscode.Uri.file(String(s).slice(7)) : { scheme: 'https', toString: () => s });
  await E.f.send({ type: 'attachUris', project: E.repo, scope, uris: ['file://' + da, 'https://example.com/x.png'] });
  E.f.vscode.Uri.parse = P;
  assert.deepStrictEqual(E.lastOf('attachments').added, ['log.txt']);
  await E.f.send({ type: 'attachRemove', project: E.repo, scope, name: 'log.txt' });
  await E.f.send({ type: 'attachRemove', project: E.repo, scope, name: 'nota.txt' });
  at = E.lastOf('attachments');
  assert.deepStrictEqual(at.list.map(x => x.name).sort(), ['documento.pdf', 'schermata.png']);
  // elenco a richiesta; senza bozza: vuoto e nessuna bozza creata
  await E.f.send({ type: 'attachList', project: E.repo, scope: { kind: 'draft', tmp: 'altra' } });
  assert.deepStrictEqual(E.lastOf('attachments').list, []);
  assert.strictEqual((await S.listDrafts(E.repo)).length, 1);
  // domande: la richiesta per Claude elenca gli allegati con i percorsi della cartella principale
  await E.f.send({ type: 'action', action: 'specStart', project: E.repo, arg: { draft: { id, ...DRAFT }, how: 'questions', depth: 'minimal' } });
  const brief = fs.readFileSync(path.join(S.draftWorkDir(E.repo, id), 'brief.md'), 'utf8');
  assert.match(brief, new RegExp(`- \`\\.maat/studio/drafts/${id}/attachments/schermata\\.png\``));
  assert.match(brief, /cita gli allegati per nome/);
  // avvio diretto della task: copiati nel worktree, nella specifica con i percorsi della task
  await E.f.send({ type: 'action', action: 'specStart', project: E.repo, arg: { draft: { id, ...DRAFT }, how: 'task', depth: 'minimal', mode: 'free', start: 'go' } });
  await E.refresh();
  const T = last(E.f).projects[0].tasks.find(x => x.title === 'Coupon');
  assert.ok(T && T.worktree, 'task creata');
  assert.ok(fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'attachments', 'schermata.png')));
  assert.ok(fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'attachments', 'documento.pdf')));
  const spec = fs.readFileSync(path.join(T.worktree, ...A.SPEC_REL.split('/')), 'utf8');
  assert.match(spec, /- `\.maat\/studio\/attachments\/schermata\.png`/);
  assert.strictEqual(sh(T.worktree, 'status', '--porcelain'), '');
});

async function doneTask(E, title) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'free', start: 'go' } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  fs.writeFileSync(path.join(t.worktree, 'fatto.txt'), 'x\n');
  E.status(t.worktree, { step: 'done', state: 'done', native: true }); await E.refresh();
  assert.strictEqual(E.task(t.id).st, 'done');
  return t;
}

test('A200-7 «Chiedi una modifica» su una task fatta: richiesta e allegati nella task, a Claude una riga, la task torna al lavoro; vuota ⇒ niente', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await doneTask(E, 'Pulsante coupon');
  const scope = { kind: 'change', task: T.id };
  await E.f.send({ type: 'attach', project: E.repo, scope, files: [{ name: 'prima.png', data: PNG }], ref: 'change' });
  assert.deepStrictEqual(E.lastOf('attachments').scope, scope);
  const stage = path.join(E.repo, '.maat', 'studio', 'change-staging', T.id);
  assert.ok(fs.existsSync(path.join(stage, 'prima.png')), 'in attesa finché la richiesta non parte');
  // vuota: errore, niente a Claude
  const errs = [];
  const se = E.f.vscode.window.showErrorMessage; E.f.vscode.window.showErrorMessage = (msg, ...r) => { errs.push(msg); return se ? se(msg, ...r) : Promise.resolve(); };
  await E.f.send({ type: 'action', action: 'askChange', project: E.repo, id: T.id, arg: { text: '   ' } }).catch(() => {});
  assert.strictEqual(E.said(/changes\//).length, 0, 'vuota: non parte');
  assert.ok(!fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'changes')), 'niente scritto');
  await E.f.send({ type: 'action', action: 'askChange', project: E.repo, id: T.id, arg: { text: 'Il pulsante va sopra la tabella.\nE più grande.' } });
  const sent = E.said(/\.maat\/studio\/changes\/1\.md/);
  assert.strictEqual(sent.length, 1, 'una riga a Claude con il file della modifica');
  assert.doesNotMatch(sent[0].replace(/\r?\n$/, ''), /\n/, 'una riga sola');
  assert.match(sent[0], /allegati che elenca/);
  const doc = fs.readFileSync(path.join(T.worktree, '.maat', 'studio', 'changes', '1.md'), 'utf8');
  assert.match(doc, /Il pulsante va sopra la tabella\.\nE più grande\./, 'testo intero, a capo compresi');
  assert.match(doc, /- `\.maat\/studio\/changes\/1\/prima\.png`/);
  assert.ok(fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'changes', '1', 'prima.png')));
  assert.ok(!fs.existsSync(stage), 'la cartella d\'attesa si svuota quando parte');
  assert.ok(E.f.posted.some(m => m.type === 'changeSent' && m.task === T.id), 'il pannello svuota il modulo');
  await E.refresh();
  assert.notStrictEqual(E.task(T.id).st, 'done', 'non più «fatta»: Claude lavora alla modifica');
  assert.strictEqual(sh(T.worktree, 'status', '--porcelain').split('\n').filter(x => /\.maat/.test(x)).length, 0, 'fuori da git');
  // la seconda prende il numero dopo
  E.status(T.worktree, { step: 'done', state: 'done', native: true }); await E.refresh();
  await E.f.send({ type: 'action', action: 'askChange', project: E.repo, id: T.id, arg: { text: 'Anche il colore.' } });
  assert.strictEqual(E.said(/\.maat\/studio\/changes\/2\.md/).length, 1);
  assert.doesNotMatch(fs.readFileSync(path.join(T.worktree, '.maat', 'studio', 'changes', '2.md'), 'utf8'), /## Allegati/, 'senza allegati: nessuna sezione');
});

test('A200-8 terminale chiuso: la sessione si riapre con la modifica; sessione introvabile: non parte, testo e allegati restano, niente file a metà', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await doneTask(E, 'Sessione persa');
  const scope = { kind: 'change', task: T.id };
  for (const x of E.f.terminals) x.dispose(); // il terminale di Claude è chiuso
  await E.refresh();
  const n0 = E.f.terminals.length;
  await E.f.send({ type: 'attach', project: E.repo, scope, files: [{ name: 'x.png', data: PNG }] });
  await E.f.send({ type: 'action', action: 'askChange', project: E.repo, id: T.id, arg: { text: 'Cambia il titolo.' } });
  assert.ok(E.f.terminals.length > n0, 'riaperta la sessione della task');
  assert.ok(fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'changes', '1.md')));
  assert.ok(E.f.posted.some(m => m.type === 'changeSent' && m.task === T.id));
  // ora la sessione non si trova più (trascritto sparito) e «Nuova sessione» non la si sceglie
  for (const x of E.f.terminals) x.dispose();
  E.status(T.worktree, { step: 'done', state: 'done', native: true }); await E.refresh();
  const SE = require('../lib/sessions');
  const sid = (await M.loadRegistry(E.repo)).tasks.find(x => x.id === T.id).sessionId;
  assert.ok(sid, 'la task ha la sua sessione');
  for (const d of [path.join(SE.projectsRoot(), SE.encodeCwd(T.worktree)), SE.sessionDir(T.worktree)].filter(Boolean)) fs.rmSync(path.join(d, `${sid}.jsonl`), { force: true });
  const sentBefore = E.f.posted.filter(m => m.type === 'changeSent').length;
  await E.f.send({ type: 'attach', project: E.repo, scope, files: [{ name: 'y.png', data: PNG }] });
  await E.f.send({ type: 'action', action: 'askChange', project: E.repo, id: T.id, arg: { text: 'Cambia anche il sottotitolo.' } });
  assert.ok(!fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'changes', '2.md')), 'niente file a metà');
  assert.ok(!fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'changes', '2')), 'niente allegati a metà');
  assert.ok(fs.existsSync(path.join(E.repo, '.maat', 'studio', 'change-staging', T.id, 'y.png')), 'allegati ancora nel modulo');
  assert.strictEqual(E.f.posted.filter(m => m.type === 'changeSent').length, sentBefore, 'il modulo non si svuota');
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /non è partita/.test(m.text)), 'detto');
});

test('A200-9 «Chiedi una modifica» su una task già unita: task nuova dal suo ramo, con la richiesta di allora come contesto e gli allegati', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await doneTask(E, 'Banner estivo');
  const reg = await M.loadRegistry(E.repo); Object.assign(reg.tasks.find(x => x.id === T.id), { merged: true, mergedAt: Date.now() }); await M.saveRegistry(E.repo, reg);
  await E.refresh();
  assert.strictEqual(E.task(T.id).st, 'merged');
  await E.f.send({ type: 'attach', project: E.repo, scope: { kind: 'change', task: T.id }, files: [{ name: 'banner.png', data: PNG }] });
  await E.f.send({ type: 'action', action: 'askChange', project: E.repo, id: T.id, arg: { text: 'Il banner deve chiudersi con la X.' } });
  await E.refresh();
  const N = last(E.f).projects[0].tasks.find(x => x.title === 'Modifica: Banner estivo');
  assert.ok(N && N.worktree, 'task nuova');
  assert.strictEqual(N.base, 'main', 'dal ramo in cui era stata unita');
  const spec = fs.readFileSync(path.join(N.worktree, ...A.SPEC_REL.split('/')), 'utf8');
  assert.match(spec, /^# Modifica: Banner estivo/);
  assert.match(spec, /Il banner deve chiudersi con la X\./);
  assert.match(spec, /## Contesto[\s\S]*«Banner estivo», già unita in `main`[\s\S]*> Banner estivo/);
  assert.match(spec, /- `\.maat\/studio\/attachments\/banner\.png`/);
  assert.ok(fs.existsSync(path.join(N.worktree, '.maat', 'studio', 'attachments', 'banner.png')));
  assert.ok(!fs.existsSync(path.join(E.repo, '.maat', 'studio', 'change-staging', T.id)), 'cartella d\'attesa svuotata');
  assert.ok(E.f.posted.some(m => m.type === 'changeSent' && m.task === T.id));
});

// ---------- pannello ----------
function panel() {
  const vm = require('vm');
  const ROOT = path.join(__dirname, '..');
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const scripts = [...src.matchAll(/<script ([^>]*)src="\$\{u\('([^']+)'\)\}"><\/script>/g)].map(m => m[2]);
  assert.ok(scripts.includes('panel/attach.js'), 'attach.js è nella pagina');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const listeners = {};
  const ctx = vm.createContext({ document: any(), addEventListener: (k, fn) => { (listeners[k] = listeners[k] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const s of scripts) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', s), 'utf8'), ctx, { filename: s });
  vm.runInContext("I18N.setLang('it')", ctx);
  return { ctx, listeners, run: c => vm.runInContext(c, ctx), msg: d => { for (const fn of listeners.message || []) fn({ data: d }); } };
}

test('A200-10 pannello: «Chiedi una modifica» su fatta e unita (non da scegliere né mentre si unisce); modulo con allegati; Studio con la zona allegati', () => {
  const P = panel();
  const now = Date.now();
  const base = { title: 'Coupon', worktree: '/w', branch: 'maat/coupon', base: 'main', phase: [], todo: [], files: [], questions: [], events: [], alts: [], testRuns: [], suites: [] };
  P.ctx.__tasks = [{ ...base, id: 'td', st: 'done' }, { ...base, id: 'tm', st: 'merged', mergedAt: now }, { ...base, id: 'tc', st: 'done', altState: 'choose', alts: [{ id: 'x' }] }];
  P.run("data = { projects: [{ repo: '/r', name: 'r', tasks: __tasks, drafts: [], testSuites: [], sim: {}, running: [] }] }; selProject = '/r';");
  const sum = id => P.run(`summaryTab(projOfTask('${id}'), task('${id}'))`);
  assert.match(sum('td'), /data-change-open="td"/, 'fatta: il pulsante');
  assert.match(sum('tm'), /data-change-open="tm"/, 'unita: il pulsante');
  assert.doesNotMatch(sum('tc'), /data-change-open/, 'da scegliere fra proposte: no');
  assert.doesNotMatch(sum('td'), /data-change="td"/, 'il modulo solo dopo il clic');
  P.run("changeForms.td = { open: true, text: 'Più <grande>' }; changeForms.tm = { open: true, text: '' };");
  const f = sum('td');
  assert.match(f, /<textarea data-change-text="td"[^>]*>Più &lt;grande&gt;<\/textarea>/, 'testo protetto');
  assert.match(f, /data-attz="change:td"/, 'con la zona allegati');
  assert.match(f, /data-act="askChange" data-id="td"/);
  assert.match(f, /Invia a Claude/);
  assert.ok((P.ctx.window.__sent || []).some(m => m.type === 'attachList' && m.scope.kind === 'change' && m.scope.task === 'td'), 'chiede gli allegati già in attesa');
  assert.match(sum('tm'), /Crea la task della modifica/);
  assert.match(sum('tm'), /Nasce una task nuova da «main»/);
  // la risposta dell'estensione ridisegna la zona e mette il riferimento nel testo del modulo
  P.msg({ type: 'attachments', scope: { kind: 'change', task: 'td' }, list: [{ name: 'a.png', size: 2048, image: true, thumb: 'data:image/png;base64,AAAA' }], added: ['a.png'], ref: 'change' });
  assert.match(P.run('changeForms.td.text'), /\(allegato: a\.png\)$/);
  assert.match(sum('td'), /<img src="data:image\/png;base64,AAAA"[\s\S]*a\.png[\s\S]*data-att-del="a\.png"/);
  P.run('var renders = 0; render = function () { renders++; };'); // il ridisegno intero vuole un modello completo: qui conta lo stato
  P.msg({ type: 'changeSent', task: 'td' });
  assert.strictEqual(P.run('renders'), 1, 'ridisegna');
  assert.strictEqual(P.run('changeForms.td'), undefined, 'inviata: modulo svuotato');
  // Studio
  P.run("studio = { id: null, tmp: 'n9', kind: 'guided', fields: { criteria: ['uno'], delicate: [] }, free: '', depth: 'medium', depthTouched: false, mode: 'free', start: 'go', how: null }; view = 'studio';");
  const sv = P.run('studioView(proj())');
  assert.match(sv, /data-attz="draft:n9"/, 'zona allegati nello Studio');
  assert.match(sv, /data-att-pick/);
  assert.match(sv, /Maiusc/, 'dice come trascinare in un pannello di VS Code');
  P.msg({ type: 'attachments', scope: { kind: 'draft', id: 'd7', tmp: 'n9' }, list: [{ name: 's.png', size: 10, image: true }], added: ['s.png'], ref: 'crit:0' });
  assert.strictEqual(P.run('studio.id'), 'd7', 'la bozza nata con l\'allegato');
  assert.strictEqual(P.run('studio.fields.criteria[0]'), 'uno (allegato: s.png)', 'riferimento nel criterio su cui è caduto');
  P.run('studio.preview = true');
  assert.match(P.run('studioView(proj())'), /Allegati[\s\S]*s\.png/, 'anche nell\'anteprima');
});

// I gestori del documento (incolla, trascina) con eventi finti: quali eventi prendono e che cosa mandano all'estensione.
test('A200-11 pannello: incolla solo uno screenshot (non il testo), trascina file o uri di Esplora risorse, solo nello Studio o nel modulo della modifica', async () => {
  const vm = require('vm');
  const ROOT = path.join(__dirname, '..');
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const scripts = [...src.matchAll(/<script ([^>]*)src="\$\{u\('([^']+)'\)\}"><\/script>/g)].map(m => m[2]);
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const docL = {};
  const doc = new Proxy({}, { get: (t, k) => (k === 'addEventListener' ? (ev, fn) => { (docL[ev] = docL[ev] || []).push(fn); } : k === 'querySelectorAll' ? () => [] : k === 'querySelector' || k === 'getElementById' ? () => null : any()) });
  class FakeReader { readAsDataURL(f) { this.result = `data:${f.type};base64,${Buffer.from(f.body).toString('base64')}`; setTimeout(() => this.onload(), 0); } }
  const ctx = vm.createContext({ document: doc, addEventListener: () => {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console, FileReader: FakeReader });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const s of scripts) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', s), 'utf8'), ctx, { filename: s });
  vm.runInContext("I18N.setLang('it')", ctx);
  vm.runInContext("data = { projects: [{ repo: '/r', name: 'r', tasks: [{ id: 'td', st: 'done', title: 'X' }], drafts: [], sim: {}, running: [] }] }; selProject = '/r'; studio = { id: 'd1', tmp: 'n1', kind: 'guided', fields: { criteria: [''] }, free: '', depth: 'medium' }; view = 'studio';", ctx);
  const sent = () => (ctx.window.__sent || []);
  const fire = (ev, e) => { for (const fn of docL[ev] || []) fn(e); };
  // un elemento finto: closest(selettore) risponde secondo la mappa
  const el = (map, ds = {}) => ({ dataset: ds, closest: sel => (Object.keys(map).find(k => sel.split(',').map(x => x.trim()).includes(k)) ? map[Object.keys(map).find(k => sel.split(',').map(x => x.trim()).includes(k))] : null), classList: { add() {}, remove() {} }, contains: () => false });
  const inStudio = el({ '.seditor': { classList: { add() {}, remove() {} } } });
  const file = (name, type, body) => ({ name, type, size: body.length, body });
  const ev = o => { const e = { prevented: false, preventDefault() { this.prevented = true; }, ...o }; return e; };
  // 1. incolla con testo negli appunti: resta l'incolla normale
  let e = ev({ target: inStudio, clipboardData: { types: ['text/plain', 'Files'], files: [file('a.png', 'image/png', 'x')] } });
  fire('paste', e);
  assert.strictEqual(e.prevented, false, 'testo: incolla di sempre');
  // 2. solo un'immagine: allegato della bozza
  e = ev({ target: inStudio, clipboardData: { types: ['Files'], files: [file('', 'image/png', 'PNG')] } });
  fire('paste', e);
  assert.strictEqual(e.prevented, true);
  await new Promise(r => setTimeout(r, 10));
  const a = sent().filter(m => m.type === 'attach').pop();
  assert.ok(a && a.scope.kind === 'draft' && a.scope.id === 'd1', 'alla bozza aperta');
  assert.match(a.files[0].name, /^screenshot-.*\.png$/, 'uno screenshot senza nome prende un nome');
  assert.strictEqual(Buffer.from(a.files[0].data, 'base64').toString(), 'PNG');
  // 3. fuori dallo Studio e dal modulo: niente
  const n0 = sent().length;
  e = ev({ target: el({}), clipboardData: { types: ['Files'], files: [file('b.png', 'image/png', 'x')] } });
  fire('paste', e);
  assert.strictEqual(e.prevented, false); assert.strictEqual(sent().length, n0, 'fuori: niente');
  // 4. trascinare una scheda della bacheca (niente file) nello Studio: non lo prende
  e = ev({ target: inStudio, dataTransfer: { types: ['text/plain'] } });
  fire('dragover', e);
  assert.strictEqual(e.prevented, false, 'non sono file: lascia fare agli altri');
  // 4b. testo trascinato da un editor di VS Code (porta anche l'uri del file): resta testo
  e = ev({ target: inStudio, dataTransfer: { types: ['text/plain', 'vscode-editor-data', 'application/vnd.code.uri-list'] } });
  fire('dragover', e);
  assert.strictEqual(e.prevented, false, 'testo dall\'editor: non è un allegato');
  // 5. file lasciato su un criterio: allegato con il riferimento al criterio
  const crit = el({ '.seditor': { classList: { add() {}, remove() {} } }, '[data-crit]': { dataset: { crit: '0' } } });
  e = ev({ target: crit, dataTransfer: { types: ['Files'], files: [file('c.png', 'image/png', 'C')], getData: () => '' } });
  fire('drop', e);
  assert.strictEqual(e.prevented, true);
  await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(sent().filter(m => m.type === 'attach').pop().ref, 'crit:0');
  // 6. da Esplora risorse di VS Code: uri, al modulo della modifica
  const inForm = el({ '[data-change]': { dataset: { change: 'td' } }, '[data-change-text]': {} });
  e = ev({ target: inForm, dataTransfer: { types: ['text/uri-list'], files: [], getData: k => (k === 'text/uri-list' ? '# commento\r\nfile:///w/a.txt\r\n' : '') } });
  fire('drop', e);
  const u = sent().filter(m => m.type === 'attachUris').pop();
  assert.strictEqual(JSON.stringify(u.uris), JSON.stringify(['file:///w/a.txt']));
  assert.strictEqual(JSON.stringify(u.scope), JSON.stringify({ kind: 'change', task: 'td' }));
  assert.strictEqual(u.ref, 'change');
  // 7. troppo grande: detto qui, non mandato
  vm.runInContext('var toasts = []; toast = function (t) { toasts.push(t); };', ctx);
  const n1 = sent().length;
  e = ev({ target: inStudio, clipboardData: { types: ['Files'], files: [{ name: 'g.bin', type: 'application/octet-stream', size: 21 * 1024 * 1024, body: '' }] } });
  fire('paste', e);
  await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(sent().filter(m => m.type === 'attach').length, sent().slice(0, n1).filter(m => m.type === 'attach').length, 'non mandato');
  assert.match(vm.runInContext('toasts.join()', ctx), /troppo grande/, 'detto');
});

// ---------- correzioni della revisione ----------
test('A200-12 un doppione di un nome lungo resta entro 100 caratteri e si può togliere', () => {
  const dir = path.join(tmp('a200-long-'), '.maat', 'studio', 'attachments');
  const long = 'x'.repeat(96) + '.png';
  assert.strictEqual(ATC.add(dir, long, Buffer.from('a')), long);
  const second = ATC.add(dir, long, Buffer.from('b'));
  assert.ok(second.length <= 100 && /\(2\)\.png$/.test(second), second);
  assert.strictEqual(ATC.remove(dir, second), true, 'il × lo toglie');
  assert.deepStrictEqual(ATC.list(dir).map(x => x.name), [long]);
  assert.strictEqual(ATC.remove(dir, 'non-c-e.png'), false);
  assert.strictEqual(ATC.remove(dir, '../' + long), false, 'mai un percorso');
});

test('A200-13 task in attesa: gli allegati si fissano subito, anche se la bozza si cancella prima che parta', async () => {
  const { root, repo } = gitRepo('a200-wait-');
  const first = await A.createTask(repo, { request: '# Prima\n', title: 'Prima', spec: true, mode: 'free' });
  const src = path.join(repo, '.maat', 'studio', 'drafts', 'd1', 'attachments');
  ATC.add(src, 'schermata.png', Buffer.from(PNG, 'base64'));
  const w = await A.createTask(repo, { request: '# Dopo\n', title: 'Dopo', spec: true, mode: 'free', attachDir: src, waitForId: first.id });
  fs.rmSync(path.join(repo, '.maat', 'studio', 'drafts', 'd1'), { recursive: true, force: true }); // bozza cancellata
  const reg = await M.loadRegistry(repo); reg.tasks.find(x => x.id === first.id).merged = true; await M.saveRegistry(repo, reg);
  const w2 = (await A.startReady(repo)).find(x => x.id === w.id);
  assert.ok(fs.existsSync(path.join(w2.worktree, '.maat', 'studio', 'attachments', 'schermata.png')), 'copiati lo stesso');
  assert.match(fs.readFileSync(path.join(w2.worktree, ...A.SPEC_REL.split('/')), 'utf8'), /attachments\/schermata\.png/);
  assert.ok(!fs.existsSync(path.join(repo, '.maat', 'studio', 'task-attachments', w.id)), 'partita: la copia d\'attesa si toglie');
  const reg2 = await M.loadRegistry(repo);
  assert.strictEqual(path.resolve(reg2.tasks.find(x => x.id === w.id).attachDir), path.resolve(w2.worktree, '.maat', 'studio', 'attachments'), 'le altre proposte li prendono dal worktree');
  // una creazione che si ferma (ramo inesistente) non lascia copie
  ATC.add(src, 'altra.png', Buffer.from(PNG, 'base64'));
  const before = fs.existsSync(path.join(repo, '.maat', 'studio', 'task-attachments')) ? fs.readdirSync(path.join(repo, '.maat', 'studio', 'task-attachments')).length : 0;
  await assert.rejects(A.createTask(repo, { request: '# No\n', title: 'No', spec: true, mode: 'free', attachDir: src, waitForId: w.id, base: 'non-esiste' }));
  const after = fs.existsSync(path.join(repo, '.maat', 'studio', 'task-attachments')) ? fs.readdirSync(path.join(repo, '.maat', 'studio', 'task-attachments')).length : 0;
  assert.strictEqual(after, before, 'nessuna copia orfana');
  void root;
});

test('A200-14 avvio della specifica subito dopo il primo allegato (senza id): stessa bozza, la task ha gli allegati; «Scegli file…» annullato non crea bozze', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  E.f.vscode.window.showOpenDialog = async () => undefined; // annullato
  await E.f.send({ type: 'attachPick', project: E.repo, scope: { kind: 'draft', tmp: 'n0', draft: { kind: 'guided', fields: { criteria: [''] }, free: '', depth: 'medium' } } });
  assert.strictEqual((await S.listDrafts(E.repo)).length, 0, 'nessuna bozza vuota');
  assert.deepStrictEqual(E.lastOf('attachments').list, []);
  await E.f.send({ type: 'attach', project: E.repo, scope: { kind: 'draft', tmp: 'n2', draft: DRAFT }, files: [{ name: 's.png', data: PNG }] });
  // il pannello avvia con l'id provvisorio (la risposta con l'id non era ancora arrivata)
  await E.f.send({ type: 'action', action: 'specStart', project: E.repo, arg: { draft: { ...DRAFT }, tmp: 'n2', how: 'task', depth: 'minimal', mode: 'free', start: 'go' } });
  await E.refresh();
  assert.strictEqual((await S.listDrafts(E.repo)).length, 1, 'una bozza sola');
  const T = last(E.f).projects[0].tasks.find(x => x.title === 'Coupon');
  assert.ok(fs.existsSync(path.join(T.worktree, '.maat', 'studio', 'attachments', 's.png')), 'la task ha l\'allegato');
});

test('A200-15 pannello: con un allegato in salvataggio l\'avvio della specifica aspetta; l\'avvio porta l\'id provvisorio', () => {
  const P = panel();
  P.run("data = { projects: [{ repo: '/r', name: 'r', tasks: [], drafts: [], sim: {}, running: [], testSuites: [] }] }; selProject = '/r'; studio = { id: null, tmp: 'n5', kind: 'guided', fields: { title: 'X', goal: 'fare una cosa', criteria: ['uno'], delicate: [] }, free: '', depth: 'medium', mode: 'free', start: 'go', how: 'task' }; view = 'studio'; var toasts = []; toast = function (x) { toasts.push(x); }; render = function () {};");
  P.run('studio.attaching = Date.now(); studioGo();');
  assert.ok(!(P.ctx.window.__sent || []).some(m => m.type === 'action' && m.action === 'specStart'), 'non parte');
  assert.match(P.run('toasts.join()'), /sto salvando l'allegato/);
  P.run('studio.attaching = 0; studioGo();');
  const go = (P.ctx.window.__sent || []).filter(m => m.type === 'action' && m.action === 'specStart').pop();
  assert.ok(go && go.arg.tmp === 'n5', 'con l\'id provvisorio');
});

test('A200-16 pannello: anche «Racconta a voce» aspetta l\'allegato e porta l\'id provvisorio; «Scegli file…» non ferma il salvataggio automatico', () => {
  const P = panel();
  P.run("data = { projects: [{ repo: '/r', name: 'r', tasks: [], drafts: [], sim: {}, running: [], testSuites: [] }] }; selProject = '/r'; studio = { id: null, tmp: 'n6', kind: 'free', fields: { criteria: [''], delicate: [] }, free: 'idea', depth: 'medium', mode: 'free', start: 'go' }; view = 'studio'; var toasts = []; toast = function (x) { toasts.push(x); }; render = function () {};");
  // «Scegli file…» su una specifica nuova: nessuna attesa
  P.run("sendAttach('attachPick', studioScope(), {})");
  assert.ok(!P.run('studio.attaching'), 'la scelta non blocca il salvataggio');
  assert.ok((P.ctx.window.__sent || []).some(m => m.type === 'attachPick' && m.scope.tmp === 'n6'));
  // un allegato in arrivo: «Racconta a voce» aspetta
  P.run("sendAttach('attach', studioScope(), { files: [] })");
  assert.ok(P.run('studio.attaching') > 0);
  const evs = require('fs').readFileSync(require('path').join(__dirname, '..', 'media', 'panel', 'events.js'), 'utf8');
  assert.match(evs, /data-voice-spec[^\n]*st\.attaching[^\n]*tmp: st\.tmp/, 'il pulsante della voce controlla l\'attesa e manda l\'id provvisorio');
});

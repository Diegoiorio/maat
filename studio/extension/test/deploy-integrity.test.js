'use strict';
require('./lang-it');
// Integrità della pubblicazione (0.18.4): si pubblica e si registra solo il codice confermato. Dopo la conferma un
// lucchetto fra le finestre e di nuovo tutti i controlli (commit, ramo, file modificati, comando, stato di DEV); una
// cartella che cambia mentre il comando gira rende l'esito «incerto»; un'esecuzione interrotta resta «interrotta»; la
// produzione parte solo da un commit pulito, già pubblicato su DEV pulito e con esito riuscito. Git vero, comando finto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync, spawn } = require('child_process');
const S = require('../lib/studio');
const G = require('../lib/git');
const { fakeVscode, panelVm } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const slash = p => p.replace(/\\/g, '/');

async function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-deploy-int-')));
  const repo = path.join(root, 'negozio'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const claudeHome = path.join(root, 'claude-home'); fs.mkdirSync(claudeHome);
  process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;
  // il comando scrive l'ambiente, il commit che dice Maat Studio e quello che c'è davvero nella cartella mentre gira
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "const c=require('child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + ' ' + process.env.MAAT_COMMIT + ' ' + c + '\\n')" "${slash(log)}"`;
  const s = await S.loadSettings(repo); s.deploy = { dev: cmd, prod: cmd }; await S.saveSettings(repo, s);
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  const dj = async () => S.readJson(path.join(await S.home(repo), 'deploy.json'), {}) || {};
  const runs = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
  const commit = (name, text = name + '\n') => { fs.writeFileSync(path.join(repo, name), text); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', name); };
  const deploy = async env => { await f.send({ type: 'action', action: 'deploy', project: repo, arg: env }); };
  const proj = () => last(f).projects.find(p => p.repo === repo);
  const close = () => {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
  };
  return { root, repo, cmd, log, f, answers, dj, runs, commit, deploy, proj, close };
}
const GO_DEV = 'Pubblica su DEV', GO_PROD = 'Pubblica in produzione';

test('un commit arrivato mentre confermi DEV: non pubblica e non registra niente', async () => {
  const x = await setup();
  try {
    const a = sh(x.repo, 'rev-parse', 'HEAD');
    x.answers.push({ match: /Pubblicare su DEV il commit/, reply: () => { x.commit('b.txt'); return GO_DEV; } });
    await x.deploy('dev');
    assert.deepStrictEqual(x.runs(), [], 'il comando non deve partire su un codice diverso da quello confermato');
    assert.ok(!(await x.dj()).dev, 'niente registrato come pubblicato');
    assert.ok(x.f.shown.some(m => /è cambiata/.test(m)), x.f.shown.join('\n'));
    assert.notStrictEqual(sh(x.repo, 'rev-parse', 'HEAD'), a);
    // riprovando, con la conferma del commit nuovo, parte e registra quello
    x.answers.push(GO_DEV);
    await x.deploy('dev');
    const b = sh(x.repo, 'rev-parse', 'HEAD');
    assert.deepStrictEqual(x.runs(), [`dev ${b} ${b}`]);
    const d = (await x.dj()).dev;
    assert.strictEqual(d.commit, b); assert.strictEqual(d.state, 'ok'); assert.strictEqual(d.ok, true);
    assert.ok(x.f.shown.concat(x.f.posted.filter(m => m.type === 'toast').map(m => m.text)).some(m => /terminato senza errori/.test(m)), 'il codice 0 non è detto «pubblicato e verificato»');
  } finally { x.close(); }
});

test('produzione: ramo cambiato mentre confermi, comando cambiato, DEV cambiato su disco: si ferma', async () => {
  const x = await setup();
  try {
    x.answers.push(GO_DEV); await x.deploy('dev');
    const a = sh(x.repo, 'rev-parse', 'HEAD');
    assert.strictEqual((await x.dj()).dev.state, 'ok');
    // ramo cambiato (stesso commit su un ramo nuovo) durante la conferma
    x.answers.push({ match: /PRODUZIONE/, reply: () => { sh(x.repo, 'checkout', '-q', '-b', 'altro'); return GO_PROD; } });
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')), x.runs().join('\n'));
    assert.ok(!(await x.dj()).prod);
    sh(x.repo, 'checkout', '-q', 'main');
    // comando cambiato durante la conferma
    x.answers.push({ match: /PRODUZIONE/, reply: async () => { const s = await S.loadSettings(x.repo); s.deploy.prod = 'node -e "1"'; await S.saveSettings(x.repo, s); return GO_PROD; } });
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')));
    assert.ok(x.f.shown.some(m => /comando di pubblicazione è cambiato/.test(m)), x.f.shown.join('\n'));
    const s = await S.loadSettings(x.repo); s.deploy.prod = x.cmd; await S.saveSettings(x.repo, s);
    await x.f.send({ type: 'ready' });
    // DEV cambiato su disco (un'altra finestra ha pubblicato un altro commit) durante la conferma
    x.answers.push({ match: /PRODUZIONE/, reply: async () => { const f = path.join(await S.home(x.repo), 'deploy.json'); const j = S.readJson(f, {}); j.dev = { ...j.dev, commit: '0'.repeat(40) }; S.writeJson(f, j); return GO_PROD; } });
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')));
    assert.ok(x.f.shown.some(m => /In DEV c'è il commit 00000000/.test(m)), x.f.shown.join('\n'));
    // tutto a posto: parte, con il commit giusto
    const f = path.join(await S.home(x.repo), 'deploy.json'); const j = S.readJson(f, {}); j.dev.commit = a; S.writeJson(f, j);
    x.answers.push(GO_PROD); await x.deploy('prod');
    assert.ok(x.runs().includes(`prod ${a} ${a}`), x.runs().join('\n'));
    assert.strictEqual((await x.dj()).prod.state, 'ok');
  } finally { x.close(); }
});

test('file tracciati modificati: DEV li segna, la produzione rifiuta', async () => {
  const x = await setup();
  try {
    fs.writeFileSync(path.join(x.repo, 'a.txt'), 'modificato\n');
    x.answers.push(GO_DEV); await x.deploy('dev');
    const d = (await x.dj()).dev;
    assert.strictEqual(d.state, 'ok'); assert.strictEqual(d.dirty, 1, 'DEV registra che c\'erano file non in un commit');
    // la produzione da una cartella sporca: rifiutata prima ancora della conferma
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')));
    assert.ok(x.f.shown.some(m => /commit pulito/.test(m)), x.f.shown.join('\n'));
    // ripulita la cartella, la produzione rifiuta ancora: su DEV c'era codice non in un commit
    sh(x.repo, 'checkout', '--', 'a.txt');
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')));
    assert.ok(x.f.shown.some(m => /file modificati non in un commit/.test(m)), x.f.shown.join('\n'));
    // un file modificato mentre confermi DEV: si ferma
    x.answers.push({ match: /Pubblicare su DEV/, reply: () => { fs.writeFileSync(path.join(x.repo, 'a.txt'), 'altro\n'); return GO_DEV; } });
    const n = x.runs().length;
    await x.deploy('dev');
    assert.strictEqual(x.runs().length, n);
    // un file non tracciato non conta (per esempio .env)
    sh(x.repo, 'checkout', '--', 'a.txt'); fs.writeFileSync(path.join(x.repo, '.env'), 'SEGRETO=1\n');
    x.answers.push(GO_DEV); await x.deploy('dev');
    assert.strictEqual((await x.dj()).dev.dirty || 0, 0);
    x.answers.push(GO_PROD); await x.deploy('prod');
    assert.ok(x.runs().some(r => r.startsWith('prod')), x.runs().join('\n'));
  } finally { x.close(); }
});

test('la cartella cambia mentre il comando gira: esito incerto, non vale per la produzione', async () => {
  const x = await setup();
  try {
    // il comando stesso fa un commit (come un pull o un altro programma durante la pubblicazione)
    const moving = `node -e "const fs=require('fs');fs.writeFileSync('m.txt','m');const g=a=>require('child_process').execFileSync('git',a);g(['add','-A']);g(['commit','-q','-m','durante'])"`;
    const s = await S.loadSettings(x.repo); s.deploy.dev = moving; await S.saveSettings(x.repo, s);
    await x.f.send({ type: 'ready' });
    const a = sh(x.repo, 'rev-parse', 'HEAD');
    x.answers.push(GO_DEV); await x.deploy('dev');
    const d = (await x.dj()).dev;
    assert.strictEqual(d.commit, a); assert.strictEqual(d.state, 'uncertain'); assert.strictEqual(d.ok, false);
    assert.ok(x.f.shown.some(m => /incert/.test(m)), x.f.shown.join('\n'));
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')));
    await x.f.send({ type: 'ready' });
    assert.strictEqual(x.proj().deployed.dev.state, 'uncertain');
  } finally { x.close(); }
});

test('pubblicazione interrotta (finestra chiusa a metà) e lucchetto di un\'altra finestra', async () => {
  const x = await setup();
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    x.answers.push(GO_DEV); await x.deploy('dev');
    const a = sh(x.repo, 'rev-parse', 'HEAD');
    // una DEV rimasta «in corso» di un processo che non c'è più: interrotta, esito sconosciuto
    const dead = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' }); await new Promise(r => dead.on('exit', r));
    const f = path.join(await S.home(x.repo), 'deploy.json'); const j = S.readJson(f, {});
    j.dev = { commit: a, branch: 'main', at: Date.now(), state: 'running', pid: dead.pid, command: x.cmd };
    S.writeJson(f, j);
    await x.f.send({ type: 'ready' });
    assert.strictEqual(x.proj().deployed.dev.state, 'interrupted');
    assert.strictEqual(x.proj().deployed.dev.ok, false);
    await x.deploy('prod');
    assert.ok(!x.runs().some(r => r.startsWith('prod')));
    // la stessa voce di un processo vivo (un'altra finestra): in corso, e non ne parte un'altra
    j.dev.pid = other.pid; S.writeJson(f, j);
    await x.f.send({ type: 'ready' });
    assert.strictEqual(x.proj().deployed.dev.state, 'running');
    const n = x.runs().length;
    await x.deploy('dev');
    assert.strictEqual(x.runs().length, n);
    assert.ok(x.f.shown.some(m => /già una pubblicazione su DEV in corso/.test(m)), x.f.shown.join('\n'));
    // il lucchetto del ramo principale tenuto da un'altra finestra: confermi, ma non parte
    j.dev.state = 'ok'; j.dev.ok = true; delete j.dev.pid; S.writeJson(f, j);
    const busy = path.join(await G.commonDir(x.repo), 'maat-studio', 'busy'); fs.mkdirSync(busy, { recursive: true });
    fs.writeFileSync(path.join(busy, 'merge.json'), JSON.stringify({ pid: other.pid, at: Date.now(), what: 'deploy prod', token: 'x' }));
    x.answers.push(GO_DEV); await x.deploy('dev');
    assert.strictEqual(x.runs().length, n);
    assert.ok(x.f.shown.some(m => /pubblicazione/i.test(m) && /altra finestra/.test(m)), x.f.shown.join('\n') + JSON.stringify(x.f.posted.filter(m => m.type !== 'model').slice(-4)));
    fs.unlinkSync(path.join(busy, 'merge.json'));
    // una voce «in corso» con il pid di questa finestra ma nessun comando che gira qui (esito non scritto): non blocca
    j.dev = { commit: a, branch: 'main', at: Date.now(), state: 'running', pid: process.pid, command: x.cmd }; S.writeJson(f, j);
    x.answers.push(GO_DEV); await x.deploy('dev');
    assert.strictEqual(x.runs().length, n + 1, x.f.shown.join('\n'));
    assert.strictEqual((await x.dj()).dev.state, 'ok');
  } finally { other.kill(); x.close(); }
});

test('mentre una pubblicazione gira, unione e ricezione nella cartella principale si rifiutano', async () => {
  const x = await setup();
  try {
    const A = require('../lib/actions');
    const t = await A.createTask(x.repo, { request: 'Coupon', mode: 'free' });
    fs.writeFileSync(path.join(t.worktree, 'c.txt'), 'c\n');
    const remote = path.join(x.root, 'remoto.git');
    sh(x.root, 'init', '--bare', '-q', remote); sh(x.repo, 'remote', 'add', 'origin', remote); sh(x.repo, 'push', '-q', '-u', 'origin', 'main');
    // il comando aspetta un file: mentre aspetta, si prova a unire
    const go = path.join(x.root, 'vai');
    const waiting = `node -e "const fs=require('fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1])){clearInterval(t)}},50)" "${slash(go)}"`;
    const s = await S.loadSettings(x.repo); s.deploy.dev = waiting; await S.saveSettings(x.repo, s);
    await x.f.send({ type: 'ready' });
    x.answers.push(GO_DEV);
    const run = x.deploy('dev');
    for (let i = 0; i < 100 && !(S.readJson(path.join(await S.home(x.repo), 'deploy.json'), {}) || {}).dev; i++) await new Promise(r => setTimeout(r, 50));
    assert.strictEqual((await x.dj()).dev.state, 'running');
    await assert.rejects(A.mergeTask(x.repo, t.id), /pubblicazione/);
    await x.f.send({ type: 'ready' });
    const before = x.f.shown.length;
    await x.f.send({ type: 'action', action: 'gitPull', project: x.repo });
    assert.ok(x.f.shown.slice(before).some(m => /pubblicazione/.test(m)), x.f.shown.slice(before).join('\n'));
    fs.writeFileSync(go, '1');
    await run;
    assert.strictEqual((await x.dj()).dev.state, 'ok');
    await A.mergeTask(x.repo, t.id); // finita la pubblicazione, l'unione va
  } finally { x.close(); }
});

// Registri delle versioni precedenti (0.18.5): fino alla 0.18.4 deploy.json non diceva con quali controlli era stato
// scritto (prima della 0.18.3 nemmeno i file modificati). Un DEV «riuscito» di allora resta nella storia, ma non
// autorizza la produzione: niente informazione non vuol dire controllo superato. Lo stesso per un registro incompleto.
test('registri DEV vecchi o incompleti: restano visibili, ma la produzione chiede un DEV nuovo', async () => {
  const x = await setup();
  try {
    const a = sh(x.repo, 'rev-parse', 'HEAD');
    const f = path.join(await S.home(x.repo), 'deploy.json');
    const prodRuns = () => x.runs().filter(r => r.startsWith('prod')).length;
    // com'erano i registri prima della 0.18.3: commit, ora, ok
    S.writeJson(f, { dev: { commit: a, branch: 'main', at: Date.now() - 86400000, ok: true, code: 0, ms: 1200, command: x.cmd } });
    await x.f.send({ type: 'ready' });
    const old = x.proj().deployed.dev;
    assert.strictEqual(old.commit, a, 'lo storico resta consultabile');
    assert.strictEqual(old.ok, true); assert.strictEqual(old.checked, false);
    x.answers.push(GO_PROD); await x.deploy('prod');
    assert.strictEqual(prodRuns(), 0, 'un DEV vecchio non autorizza la produzione');
    assert.ok(x.f.shown.some(m => /versione precedente di Maat Studio/.test(m)), x.f.shown.join('\n'));
    // come li scriveva la 0.18.4 (state, ma senza versione dei controlli): stessa cosa
    S.writeJson(f, { dev: { commit: a, branch: 'main', at: Date.now(), started: Date.now() - 1000, state: 'ok', ok: true, code: 0, command: x.cmd } });
    x.answers.push(GO_PROD); await x.deploy('prod');
    assert.strictEqual(prodRuns(), 0);
    // versione giusta ma incompleto o danneggiato: non vale
    for (const bad of [
      { v: 2, commit: a, branch: 'main', at: Date.now(), state: 'ok', ok: true, command: x.cmd }, // manca dirty
      { v: 2, commit: a, branch: 'main', at: Date.now(), state: 'ok', ok: true, dirty: 'zero', command: x.cmd },
      { v: 2, commit: a, at: Date.now(), state: 'ok', ok: true, dirty: 0, command: x.cmd }, // manca il ramo
      { v: 2, commit: a, branch: 'main', at: Date.now(), state: 'boh', ok: true, dirty: 0, command: x.cmd },
      { v: 2, commit: a, branch: 'main', state: 'ok', ok: true, dirty: 0, command: x.cmd }, // manca l'ora
    ]) {
      S.writeJson(f, { dev: bad });
      x.answers.push(GO_PROD); await x.deploy('prod');
      assert.strictEqual(prodRuns(), 0, JSON.stringify(bad));
    }
    fs.writeFileSync(f, '{"dev": {"commit": '); // file troncato
    x.answers.push(GO_PROD); await x.deploy('prod');
    assert.strictEqual(prodRuns(), 0);
    // un DEV nuovo dello stesso commit: la produzione parte
    x.answers.push(GO_DEV); await x.deploy('dev');
    const d = (await x.dj()).dev;
    assert.strictEqual(d.v, 2); assert.strictEqual(d.dirty, 0);
    await x.f.send({ type: 'ready' });
    assert.strictEqual(x.proj().deployed.dev.checked, true);
    x.answers.push(GO_PROD); await x.deploy('prod');
    assert.strictEqual(prodRuns(), 1, x.f.shown.join('\n'));
    assert.strictEqual((await x.dj()).prod.v, 2);
  } finally { x.close(); }
});

// Protocollo di risoluzione (audit esterno, sezione 8): pannello e comando con lo stesso criterio. Prima il pannello
// contava «in DEV» anche un registro vecchio, un DEV di un altro commit o con file modificati, e offriva «Pubblica in
// produzione…» che il comando poi rifiutava, senza un pulsante per ripubblicare su DEV. Dati veri del modello, pannello
// vero in una vm, comando vero: in ogni stato il pannello offre la produzione se e solo se il comando parte.
test('pannello e comando: la produzione si offre solo quando parte; altrimenti «Ripubblica su DEV…» o il motivo', async () => {
  const x = await setup();
  try {
    const A = require('../lib/actions');
    const t = await A.createTask(x.repo, { request: 'Coupon', mode: 'free' });
    fs.writeFileSync(path.join(t.worktree, 'c.txt'), 'c\n');
    await A.mergeTask(x.repo, t.id); await A.removeTask(x.repo, t.id);
    const f = path.join(await S.home(x.repo), 'deploy.json');
    const P = panelVm();
    const view = async () => {
      await x.f.send({ type: 'ready' });
      P.ctx.__p = x.proj(); P.ctx.__t = P.ctx.__p.tasks.find(k => k.title === 'Coupon');
      return { lane: P.run('mergedLane(__p, __t)'), track: P.run('flowTrack(__p, __t, 5)'), bar: P.run('deployBar(__p)'), t: P.ctx.__t };
    };
    const prodRuns = () => x.runs().filter(r => r.startsWith('prod')).length;
    const offersProd = v => /data-act="deploy" data-arg="prod"/.test(v.lane);
    const offersDev = v => /data-act="deploy" data-arg="dev"/.test(v.lane);
    // il pannello offre la produzione ⇔ il comando parte
    const agree = async label => {
      const v = await view();
      const n = prodRuns();
      x.answers.length = 0; x.answers.push(GO_PROD); await x.deploy('prod'); x.answers.length = 0;
      assert.strictEqual(prodRuns() > n, offersProd(v), `${label}: il pannello ${offersProd(v) ? 'offre' : 'non offre'} la produzione\n${v.lane}\n${x.f.shown.slice(-1)}`);
      return v;
    };
    const devNow = async () => { x.answers.length = 0; x.answers.push(GO_DEV); await x.deploy('dev'); x.answers.length = 0; };
    const head = () => sh(x.repo, 'rev-parse', 'HEAD');

    // 1. un DEV registrato da una versione precedente: storia, non «in DEV»; si ripubblica su DEV dal pannello
    S.writeJson(f, { dev: { commit: head(), branch: 'main', at: Date.now() - 3600000, ok: true, code: 0, command: x.cmd } });
    let v = await agree('DEV vecchio');
    assert.strictEqual(v.t.inDev, false); assert.strictEqual(v.t.inDevOld, true);
    assert.ok(offersDev(v) && /Ripubblica su DEV…/.test(v.lane), v.lane);
    assert.match(v.track, /registrazione precedente/);
    assert.match(v.bar, /registrata senza i controlli di adesso/, 'lo storico resta visibile e distinto');
    // 2. DEV di adesso, stesso commit: la produzione si offre e parte
    await devNow();
    v = await agree('DEV valido');
    assert.ok(offersProd(v));
    // (la voce della produzione tolta dal registro: i passi dopo guardano una task non ancora in produzione)
    { const dj = S.readJson(f, {}); assert.strictEqual(dj.prod.state, 'ok'); delete dj.prod; S.writeJson(f, dj); }
    // 3. un commit nuovo nel ramo: in DEV c'è un altro commit
    x.commit('b.txt');
    v = await agree('DEV di un altro commit');
    assert.strictEqual(v.t.inDev, true, 'la task è davvero su DEV');
    assert.ok(/Ripubblica su DEV…/.test(v.lane), v.lane);
    assert.match(v.lane, /In DEV c&#39;è il commit|In DEV c'è il commit/);
    assert.match(v.track, /prima di nuovo DEV/);
    // 4. DEV ripubblicato, poi un file tracciato modificato nella cartella principale: né produzione né DEV, il motivo
    await devNow();
    fs.writeFileSync(path.join(x.repo, 'a.txt'), 'a modificato\n');
    v = await agree('cartella principale sporca');
    assert.ok(!offersDev(v), 'serve un commit, non un DEV');
    assert.match(v.lane, /file tracciati modificati/);
    // 5. DEV pubblicato con quel file modificato, poi la cartella pulita: su DEV c'è un codice diverso dal commit
    await devNow();
    sh(x.repo, 'checkout', '--', 'a.txt');
    v = await agree('DEV con file modificati');
    assert.ok(/Ripubblica su DEV…/.test(v.lane), v.lane);
    assert.match(v.track, /DEV<br><span class="sl">con file non in un commit/, 'non la semplice spunta «pubblicata»');
    // 5b. registrazione di questa versione ma danneggiata (manca il conto dei file): non «in DEV», detta incompleta
    S.writeJson(f, { dev: { v: S.DEPLOY_V, commit: head(), branch: 'main', at: Date.now(), state: 'ok', ok: true, command: x.cmd } });
    v = await agree('DEV danneggiato');
    assert.strictEqual(v.t.inDev, false); assert.strictEqual(v.t.inDevOld, true);
    assert.match(v.track, /registrazione incompleta/);
    assert.ok(/Ripubblica su DEV…/.test(v.lane), v.lane);
    // 6. esiti non riusciti, interrotti o incerti: mai «pubblicata», mai la spunta verde
    for (const state of ['failed', 'interrupted', 'uncertain']) {
      S.writeJson(f, { dev: { v: S.DEPLOY_V, commit: head(), branch: 'main', at: Date.now(), started: Date.now() - 1000, state, ok: false, code: state === 'failed' ? 2 : null, dirty: 0, command: x.cmd } });
      v = await agree(`DEV ${state}`);
      assert.strictEqual(v.t.inDev, false, state);
      assert.doesNotMatch(v.track, /DEV<br><span class="sl">pubblicata/, state);
      assert.doesNotMatch(v.bar, /c-green/, state);
      assert.ok(offersDev(v), state);
    }
    // 7. di nuovo un DEV valido: la produzione parte
    await devNow();
    v = await agree('di nuovo valido');
    assert.ok(offersProd(v));
    // 8. una produzione registrata da una versione precedente: si vede, ma distinta da una di adesso
    { const dj = S.readJson(f, {}); dj.prod = { commit: head(), branch: 'main', at: Date.now(), ok: true, code: 0, command: x.cmd }; S.writeJson(f, dj); }
    v = await view();
    assert.match(v.track, /Produzione<br><span class="sl">pubblicata, registrazione precedente/);
  } finally { x.close(); }
});

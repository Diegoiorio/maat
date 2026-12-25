'use strict';
require('./lang-it');
// «Invia» e «Ricevi» (git push e pull): li esegue Maat Studio, senza terminale nudo e senza domande nascoste, con un
// limite di tempo. L'esito si dice davvero; se non riesce, il motivo e il terminale come uscita (prima: il comando
// scritto in un terminale, un aggiornamento alla cieca dopo 4 secondi e «Invio» nel registro anche se falliva).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const G = require('../lib/git');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
function boot(repo, answers) {
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const close = () => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; };
  return { f, refresh, close };
}

test('Invia: git push eseguito da Maat Studio, esito detto; Ricevi rifiutato: il motivo e il terminale come uscita', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-sync-')));
  const bare = path.join(root, 'remoto.git'), repo = path.join(root, 'negozio'), other = path.join(root, 'collega');
  sh(root, 'init', '-q', '--bare', '-b', 'main', bare);
  sh(root, 'init', '-q', '-b', 'main', repo);
  for (const r of [repo]) { sh(r, 'config', 'user.email', 't@example.com'); sh(r, 'config', 'user.name', 'T'); }
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  sh(repo, 'remote', 'add', 'origin', bare);
  sh(repo, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'secondo');
  const answers = ['Invia'];
  const { f, refresh, close } = boot(repo, answers);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const nTerm = f.terminals.length;
    await f.send({ type: 'action', action: 'gitPush', project: repo });
    assert.strictEqual(f.terminals.length, nTerm, 'nessun terminale: lo esegue Maat Studio');
    assert.strictEqual(sh(root, '--git-dir', bare, 'log', '-1', '--format=%s', 'main'), 'secondo', 'il commit è arrivato al remote');
    assert.ok(f.posted.some(m => m.type === 'toast' && /Inviato a origin/.test(m.text)), 'l\'esito si dice');
    assert.ok(f.vscode._progress && /Invio a origin/.test(f.vscode._progress.o.title), 'con l\'avanzamento mentre lavora');

    // un collega invia un commit; qui ce n'è un altro: i rami sono andati avanti tutti e due
    sh(root, 'clone', '-q', bare, other);
    sh(other, 'config', 'user.email', 'c@example.com'); sh(other, 'config', 'user.name', 'C');
    fs.writeFileSync(path.join(other, 'c.txt'), 'c\n');
    sh(other, 'add', '-A'); sh(other, 'commit', '-q', '-m', 'del collega'); sh(other, 'push', '-q');
    fs.writeFileSync(path.join(repo, 'd.txt'), 'd\n');
    sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'mio');
    await refresh();
    answers.push('Fallo nel terminale');
    const before = f.shown.length;
    await f.send({ type: 'action', action: 'gitPull', project: repo });
    const said = f.shown.slice(before).join('\n');
    assert.match(said, /Ricezione da origin non riuscita/);
    assert.match(said, /andati avanti tutti e due/, 'il motivo, in parole');
    const term = f.terminals[f.terminals.length - 1];
    assert.strictEqual(f.terminals.length, nTerm + 1, 'il terminale solo come uscita, se lo chiedi');
    assert.deepStrictEqual(term.sent, ['git pull --ff-only']);
    assert.strictEqual(sh(repo, 'log', '-1', '--format=%s'), 'mio', 'niente cambiato nel ramo');

    // accesso a GitHub (pull request): il comando parte con le scelte già fatte, e si dice cosa fare dopo
    const sh0 = f.shown.length;
    await f.send({ type: 'action', action: 'fix', project: repo, arg: { id: 'ghLogin' } }); // il pulsante «Accedi a GitHub con gh» (lib/errors.js)
    const gh = f.terminals[f.terminals.length - 1];
    assert.deepStrictEqual(gh.keys, [['gh auth login --hostname github.com --git-protocol https --web', true]], 'eseguito, non solo scritto');
    assert.match(f.shown.slice(sh0).join('\n'), /copia il codice che compare/);
  } finally { close(); }
});

test('git con un limite di tempo: un comando che aspetta per sempre si ferma e lo dice', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-gto-')));
  sh(dir, 'init', '-q');
  const t0 = Date.now();
  const r = await G.git(dir, ['hash-object', '--stdin'], { allowFail: true, timeout: 400 }); // aspetta stdin, che non arriva
  assert.strictEqual(r.timedOut, true);
  assert.ok(Date.now() - t0 < 10000);
});

test('git senza limite esplicito: vale quello predefinito; fermato, lo dice con il motivo probabile e l\'uscita', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-gto-')));
  sh(dir, 'init', '-q');
  const old = process.env.MAAT_STUDIO_GIT_MS;
  process.env.MAAT_STUDIO_GIT_MS = '400';
  delete require.cache[require.resolve('../lib/git')];
  const G2 = require('../lib/git');
  try {
    const t0 = Date.now();
    await assert.rejects(G2.git(dir, ['hash-object', '--stdin']), e => e.timedOut === true && /git hash-object non ha risposto in 1 minuti.*firma del commit \(GPG\).*nel terminale/.test(e.message));
    assert.ok(Date.now() - t0 < 10000);
    // nessun prompt su un terminale che non c'è (limite esplicito: con la macchina carica 400 ms non bastano a un alias)
    assert.strictEqual(await G2.out(dir, ['-c', 'alias.tp=!printenv GIT_TERMINAL_PROMPT', 'tp'], { timeout: 30000 }), '0');
  } finally {
    if (old === undefined) delete process.env.MAAT_STUDIO_GIT_MS; else process.env.MAAT_STUDIO_GIT_MS = old;
    delete require.cache[require.resolve('../lib/git')];
  }
});

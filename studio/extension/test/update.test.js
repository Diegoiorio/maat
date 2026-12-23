'use strict';
require('./lang-it');
// Aggiornamenti senza Marketplace: le Releases di GitHub sono finte (file:// locali), il resto è il codice vero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const U = require('../lib/update');
const { fakeVscode } = require('./helpers');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-update-')));
const vsix = path.join(dir, 'maat-studio-99.0.0.vsix');
fs.writeFileSync(vsix, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('pacchetto finto')]));
const notZip = path.join(dir, 'rotto.vsix'); // si chiama .vsix ma è una pagina d'errore
fs.writeFileSync(notZip, '<html>non trovato</html>');
const url = p => pathToFileURL(p).toString();
const rel = (tag, asset, extra = {}) => ({ tag_name: tag, html_url: `https://example.test/${tag}`, draft: false, assets: asset ? [{ name: path.basename(asset), browser_download_url: url(asset) }] : [], ...extra });
const feed = (name, list) => { const p = path.join(dir, name); fs.writeFileSync(p, JSON.stringify(list)); return url(p); };
const MINE = require('../package.json').version;

test('pickUpdate: solo i tag studio-v con un .vsix, niente bozze, solo se più nuova; i numeri si confrontano come numeri', () => {
  assert.ok(U.cmpVer('0.10.0', '0.9.0') > 0 && U.cmpVer('1.0.0', '1.0.0') === 0 && U.cmpVer('0.9.9', '0.10.0') < 0);
  const list = [
    rel('v9.0.0', vsix),                          // un rilascio di Maat, non di Maat Studio
    rel('studio-v50.0.0', vsix, { draft: true }), // bozza
    rel('studio-v40.0.0', null),                  // senza pacchetto
    rel('studio-v0.0.1', vsix),                   // più vecchia
    rel('studio-v3.2.0', vsix), rel('studio-v3.10.0', vsix),
  ];
  assert.deepStrictEqual(U.pickUpdate(list, '0.10.0'), { version: '3.10.0', url: url(vsix), page: 'https://example.test/studio-v3.10.0' });
  assert.strictEqual(U.pickUpdate(list, '3.10.0'), null);
  assert.strictEqual(U.pickUpdate({ message: 'API rate limit exceeded' }, '0.1.0'), null);
});

test('download: accetta solo un pacchetto .vsix vero (zip), non una pagina d\'errore', async () => {
  const dest = path.join(dir, 'scaricato.vsix');
  await U.download(url(vsix), dest);
  assert.deepStrictEqual(fs.readFileSync(dest), fs.readFileSync(vsix));
  await assert.rejects(U.download(url(notZip), path.join(dir, 'no.vsix')), /non è un pacchetto/);
  assert.ok(!fs.existsSync(path.join(dir, 'no.vsix')));
});

function boot() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-update-repo-')));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [], store = new Map();
  const api = ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => store.has(k) ? store.get(k) : d, update: async (k, v) => { store.set(k, v); } } });
  return { f, answers, store, check: api._test.checkUpdate, done: () => { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; } };
}

test('Aggiorna: scarica il .vsix, lo installa in VS Code e propone di ricaricare; una volta al giorno, «Non ora» non insiste', async () => {
  process.env.MAAT_STUDIO_RELEASES_URL = feed('nuova.json', [rel('studio-v99.0.0', vsix), rel(`studio-v${MINE}`, vsix)]);
  const { f, answers, store, check, done } = boot();
  try {
    await check();
    assert.deepStrictEqual(f.shown, [], 'con maatStudio.updates spento non chiede niente');
    f.vscode._config.updates = true;
    answers.push('Aggiorna', 'Ricarica');
    await check();
    assert.strictEqual(f.shown[0], `È uscita Maat Studio 99.0.0 (tu hai la ${MINE}).`);
    const inst = f.executed.find(a => a[0] === 'workbench.extensions.installExtension');
    assert.ok(inst, JSON.stringify(f.executed));
    assert.deepStrictEqual(fs.readFileSync(inst[1].fsPath), fs.readFileSync(vsix), 'installa proprio il pacchetto scaricato');
    assert.ok(f.executed.some(a => a[0] === 'workbench.action.reloadWindow'));
    assert.match(f.shown[1], /99\.0\.0 è installata/);
    const n = f.shown.length;
    await check();
    assert.strictEqual(f.shown.length, n, 'il controllo automatico non si ripete nello stesso giorno');
    store.set('maatStudio.updateChecked', 0);
    answers.push('Non ora');
    await check();
    assert.strictEqual(store.get('maatStudio.updateSkip'), '99.0.0');
    store.set('maatStudio.updateChecked', 0);
    const m = f.shown.length;
    await check();
    assert.strictEqual(f.shown.length, m, 'dopo «Non ora» la stessa versione non si ripropone da sola');
    answers.push(undefined);
    await check(true);
    assert.strictEqual(f.shown.length, m + 1, '«Cerca aggiornamenti» la mostra comunque');
  } finally { done(); }
});

test('Cerca aggiornamenti: dice quando sei aggiornato e quando GitHub non risponde; un pacchetto rotto non si installa', async () => {
  const { f, answers, check, done } = boot();
  try {
    process.env.MAAT_STUDIO_RELEASES_URL = feed('vecchie.json', [rel('studio-v0.0.1', vsix)]);
    await check(true);
    assert.strictEqual(f.shown.pop(), `Maat Studio è aggiornato (${MINE}).`);
    process.env.MAAT_STUDIO_RELEASES_URL = url(path.join(dir, 'non-esiste.json'));
    await check(true);
    assert.match(f.shown.pop(), /^Non riesco a controllare gli aggiornamenti/);
    process.env.MAAT_STUDIO_RELEASES_URL = feed('rotta.json', [rel('studio-v99.0.0', notZip)]);
    answers.push('Aggiorna');
    await check(true);
    assert.match(f.shown.pop(), /^ERRORE Aggiornamento non riuscito: il file scaricato non è un pacchetto/);
    assert.ok(!f.executed.some(a => a[0] === 'workbench.extensions.installExtension'));
  } finally { done(); delete process.env.MAAT_STUDIO_RELEASES_URL; }
});

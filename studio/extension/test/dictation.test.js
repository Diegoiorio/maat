'use strict';
require('./lang-it');
// Il microfono dei campi: quale fornitore si usa (segue il motore, con la riserva), e il percorso di OpenAI per intero
// con un registratore finto e un server finto in locale: nessuna chiamata vera, nessun microfono vero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const V = require('../lib/voice');

test('pickDictation: in automatico segue il motore; se non si può, la riserva del sistema', () => {
  const p = o => V.pickDictation(o).id;
  assert.strictEqual(p({ engine: 'claude' }), 'claude', 'Claude, accesso non ancora noto: si prova');
  assert.strictEqual(p({ engine: 'claude', claudeOk: false, platform: 'win32' }), 'windows', 'Claude non pronto su Windows');
  assert.strictEqual(p({ engine: 'claude', claudeOk: false, platform: 'linux' }), 'vscode', 'altrove la riserva è VS Code');
  assert.strictEqual(p({ engine: 'codex', openaiKey: true }), 'openai', 'Codex → OpenAI');
  assert.strictEqual(p({ engine: 'codex', openaiKey: false, platform: 'win32' }), 'windows', 'Codex senza chiave: riserva');
  assert.strictEqual(p({ setting: 'openai', engine: 'claude', openaiKey: false }), 'openai', 'scelto a mano: si chiede la chiave');
  assert.strictEqual(p({ setting: 'claude', engine: 'codex', claudeOk: true }), 'claude');
  assert.strictEqual(p({ setting: 'claude', claudeOk: false, platform: 'win32' }), 'windows', 'scelto ma non pronto: riserva');
  assert.strictEqual(p({ setting: 'windows', platform: 'darwin' }), 'vscode', 'Windows c\'è solo su Windows');
  assert.strictEqual(p({ setting: 'vscode', engine: 'codex', openaiKey: true }), 'vscode');
  assert.match(V.pickDictation({ engine: 'codex', platform: 'win32' }).why, /manca la chiave/);
});

// Un registratore finto: scrive un WAV di un secondo e aspetta SIGINT, come sox.
function fakeRecorder(dir) {
  const f = path.join(dir, 'rec.sh');
  fs.writeFileSync(f, '#!/bin/sh\nhead -c 32044 /dev/zero > "$1"\ntrap \'exit 0\' INT\nwhile :; do sleep 0.05; done\n', { mode: 0o755 });
  return f;
}
// Un server finto al posto di api.openai.com: guarda la richiesta e risponde come vuole il test.
function fakeOpenAI(reply) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1');
      seen.push({ auth: req.headers.authorization, body, type: req.headers['content-type'] || '' });
      const r = reply(seen.length, body);
      res.writeHead(r.status || 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json));
    });
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res({ srv, seen, url: `http://127.0.0.1:${srv.address().port}/v1/audio/transcriptions` })));
}

function boot(tag) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maat-studio-${tag}-`)));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); g('add', '-A'); g('commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [], secrets = {};
  ext.activate({
    subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')),
    globalState: { get: (k, d) => d, update: async () => {} },
    secrets: { get: async k => secrets[k], store: async (k, v) => { secrets[k] = v; }, delete: async k => { delete secrets[k]; } },
  });
  const done = () => { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; };
  return { root, repo, answers, f, done, secrets };
}
async function until(fn, ms = 5000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('OpenAI: clic → registra → clic → gpt-transcribe con la chiave del portachiavi → testo nel campo', async () => {
  const api = await fakeOpenAI((n, body) => /languages/.test(body) && n === 1 ? { status: 400, json: { error: { message: 'unknown parameter languages' } } } : { json: { text: '  Il coupon vale una volta sola.  ' } });
  const { root, repo, answers, f, done, secrets } = boot('oai');
  process.env.MAAT_STUDIO_VOICE_DIR = path.join(root, 'voce');
  process.env.MAAT_STUDIO_REC_CMD = fakeRecorder(root);
  process.env.MAAT_STUDIO_OPENAI_URL = api.url;
  delete process.env.OPENAI_API_KEY;
  const dictated = () => f.posted.filter(m => m.type === 'dictated');
  const states = () => f.posted.filter(m => m.type === 'micState');
  const click = () => f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-f="goal"]', label: 'Obiettivo', text: '', project: repo } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    // si sceglie OpenAI: manca la chiave, la chiede (e la tiene nel portachiavi, non nelle impostazioni)
    answers.push('sk-prova');
    await f.send({ type: 'action', action: 'setDictation', project: '', arg: { id: 'openai' } });
    assert.strictEqual(secrets['maatStudio.openaiKey'], 'sk-prova');
    assert.strictEqual(f.vscode._config.dictation, 'openai');
    assert.ok(!JSON.stringify(f.vscode._config).includes('sk-prova'), 'la chiave non finisce nelle impostazioni');
    await f.vscode._cmds['maatStudio.refresh']();
    const d = last(f).setup.dictation;
    assert.strictEqual(d.id, 'openai'); assert.strictEqual(d.hasKey, true);

    await click();
    assert.strictEqual(states().pop().state, 'listening', 'il campo ascolta');
    assert.strictEqual(f.terminals.length, 0, 'nessun terminale');
    await new Promise(r => setTimeout(r, 120));
    await click(); // secondo clic sullo stesso campo: finisce
    await until(() => dictated().length === 1);
    assert.deepStrictEqual(dictated()[0], { type: 'dictated', sel: '[data-f="goal"]', text: 'Il coupon vale una volta sola.', append: true });
    assert.strictEqual(states().pop().state, null);
    const req = api.seen.pop();
    assert.strictEqual(req.auth, 'Bearer sk-prova');
    assert.match(req.type, /multipart\/form-data/);
    assert.match(req.body, /name="model"\r\n\r\ngpt-transcribe/);
    assert.match(req.body, /name="file"; filename="voce.wav"/);
    assert.match(req.body, /Progetto negozio/, 'il nome del progetto come suggerimento');
    assert.ok(!/languages/.test(req.body), 'rifiutato il campo delle lingue: riprova senza');
    assert.deepStrictEqual(fs.readdirSync(process.env.MAAT_STUDIO_VOICE_DIR).filter(x => x.endsWith('.wav')), [], 'la registrazione si cancella');

    // Esc mentre ascolta: niente al server, niente al campo
    const n = api.seen.length;
    await click();
    await f.send({ type: 'action', action: 'dictateCancel', project: '', arg: null });
    await new Promise(r => setTimeout(r, 150));
    assert.strictEqual(api.seen.length, n); assert.strictEqual(dictated().length, 1);

    // chiave rifiutata: lo dice e offre di cambiarla o la riserva
    api.srv.removeAllListeners('request');
    api.srv.on('request', (q, s) => { q.resume(); q.on('end', () => { s.writeHead(401, { 'content-type': 'application/json' }); s.end(JSON.stringify({ error: { message: 'Incorrect API key' } })); }); });
    answers.push(undefined);
    await click(); await new Promise(r => setTimeout(r, 120)); await click();
    await until(() => f.shown.some(m => /OpenAI non riuscita: la chiave API di OpenAI non è valida/.test(m)));
    assert.strictEqual(states().pop().state, null);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally {
    done(); api.srv.close();
    for (const k of ['MAAT_STUDIO_VOICE_DIR', 'MAAT_STUDIO_REC_CMD', 'MAAT_STUDIO_OPENAI_URL']) delete process.env[k];
  }
});

test('Automatico con Codex: OpenAI se c\'è la chiave, altrimenti la riserva; registratore che non parte ⇒ si dice', async () => {
  const { root, repo, answers, f, done } = boot('auto');
  process.env.MAAT_STUDIO_VOICE_DIR = path.join(root, 'voce');
  process.env.MAAT_STUDIO_REC_CMD = path.join(root, 'manca.sh');
  try {
    f.vscode._config.engine = 'codex';
    delete process.env.OPENAI_API_KEY;
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    // Codex non è configurato nei test: il motore in uso resta Claude, ma la scelta di Codex senza chiave va in riserva
    process.env.OPENAI_API_KEY = 'sk-amb';
    answers.push(undefined);
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '#pm', label: 'Testo', text: '', project: repo, engine: 'openai' } });
    await until(() => f.shown.some(m => /Dettatura con OpenAI non riuscita/.test(m)));
    assert.ok(f.shown.some(m => /registratore|si è fermato subito|non c'è/.test(m)), f.shown.join('\n'));
    assert.strictEqual(f.posted.filter(m => m.type === 'micState').pop().state, null, 'nessun campo resta «in ascolto»');
  } finally { done(); delete process.env.OPENAI_API_KEY; delete process.env.MAAT_STUDIO_VOICE_DIR; delete process.env.MAAT_STUDIO_REC_CMD; }
});

// Una pagina finta al posto della finestrella: legge i comandi (SSE) e manda il testo come farebbe il browser.
function fakePage(url) {
  const u = new URL(url), k = u.searchParams.get('k'), cmds = [];
  const req = http.get(`http://127.0.0.1:${u.port}/events?k=${k}`, res => { let b = ''; res.on('data', d => { b += d; let i; while ((i = b.indexOf('\n\n')) >= 0) { const ev = b.slice(0, i); b = b.slice(i + 2); const m = ev.match(/^data: (.*)$/m); if (m) cmds.push(JSON.parse(m[1])); } }); });
  const post = o => new Promise(res => { const r = http.request(`http://127.0.0.1:${u.port}/t?k=${k}`, { method: 'POST', headers: { 'content-type': 'application/json' } }, x => { x.resume(); x.on('end', res); }); r.end(JSON.stringify(o)); });
  return { cmds, post, close: () => req.destroy(), port: u.port, k };
}

test('Dal vivo: la finestrella si apre una volta, il testo compare nel campo mentre parli, Fine lo conferma, Esc lo toglie', async () => {
  const { root, repo, f, done } = boot('live');
  const argsFile = path.join(root, 'browser-args.txt');
  const br = path.join(root, 'browser.sh');
  fs.writeFileSync(br, `#!/bin/sh\nprintf '%s\\n' "$@" >> "${argsFile}"\n`, { mode: 0o755 });
  process.env.MAAT_STUDIO_BROWSER = br;
  process.env.MAAT_STUDIO_VOICE_DIR = path.join(root, 'voce');
  process.env.MAAT_STUDIO_LIVE_WAIT_MS = '3000';
  process.env.MAAT_STUDIO_LIVE_GONE_MS = '200';
  const live = () => f.posted.filter(m => m.type === 'dictLive');
  const states = () => f.posted.filter(m => m.type === 'micState');
  const click = sel => f.send({ type: 'action', action: 'dictate', project: '', arg: { sel, label: 'Titolo', text: '', project: repo } });
  let page = null;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.dictation.id, 'browser', 'in automatico, con un browser: dal vivo');

    const p1 = click('[data-f="title"]');
    await until(() => fs.existsSync(argsFile) && /--app=/.test(fs.readFileSync(argsFile, 'utf8')));
    const args = fs.readFileSync(argsFile, 'utf8').trim().split('\n');
    const url = args.find(a => a.startsWith('--app=')).slice(6);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?k=[0-9a-f]{32}$/, 'solo in locale, con una chiave');
    assert.ok(args.some(a => a.startsWith('--user-data-dir=')), 'profilo suo: il permesso del microfono resta lì');
    // senza chiave il server non risponde
    const status = await new Promise(res => http.get(url.replace(/k=.*/, 'k=sbagliata'), r => { r.resume(); res(r.statusCode); }));
    assert.strictEqual(status, 403);
    const html = await new Promise(res => http.get(url, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res(b)); }));
    assert.match(html, /webkitSpeechRecognition/); assert.match(html, /interimResults = true/);
    // riconoscimento sul PC quando il browser lo ha (Chrome 139+), lingua scelta nella finestrella, rete che salta
    assert.match(html, /R\.available\(\{ langs: \[lang\], processLocally: true \}\)/); assert.match(html, /rec\.processLocally = local/);
    assert.match(html, /R\.install\(/); assert.match(html, /maat-lang/); assert.match(html, /e\.error === 'network' && on && netFails < 5/);
    page = fakePage(url);
    await p1;
    await until(() => page.cmds.some(c => c.cmd === 'start'));
    assert.strictEqual(page.cmds[0].label, 'Titolo');
    // la lingua proposta è quella del pannello di Maat Studio, non dell'interfaccia di VS Code
    assert.strictEqual(page.cmds[0].lang, require('../media/i18n').getLang() === 'en' ? 'en-US' : 'it-IT');
    assert.strictEqual(states().pop().state, 'starting');
    await page.post({ state: 'listening' });
    await until(() => states().pop().state === 'listening');

    // parole provvisorie, poi definitive: arrivano al campo mentre si parla
    await page.post({ text: 'il coupon', interim: true });
    await page.post({ text: 'il coupon vale una', interim: true });
    await until(() => live().length === 2);
    assert.deepStrictEqual(live()[1], { type: 'dictLive', sel: '[data-f="title"]', text: 'il coupon vale una', interim: true, done: false });
    // secondo clic: Fine → la pagina chiude e manda il testo definitivo
    await click('[data-f="title"]');
    await until(() => page.cmds.some(c => c.cmd === 'stop'));
    assert.strictEqual(states().pop().state, 'working');
    await page.post({ text: 'Il coupon vale una volta sola', done: true });
    await until(() => live().some(m => m.done));
    assert.deepStrictEqual(live().pop(), { type: 'dictLive', sel: '[data-f="title"]', text: 'Il coupon vale una volta sola', interim: false, done: true });
    assert.strictEqual(states().pop().state, null);

    // seconda volta: la finestrella è già aperta, non se ne apre un'altra
    await click('[data-f="goal"]');
    await new Promise(r => setTimeout(r, 400)); // un secondo browser avrebbe avuto il tempo di scrivere
    assert.strictEqual(fs.readFileSync(argsFile, 'utf8').split('--app=').length - 1, 1, 'una sola finestrella');
    await until(() => page.cmds.filter(c => c.cmd === 'start').length === 2);
    await page.post({ state: 'listening' });
    await page.post({ text: 'da togliere', interim: true });
    await f.send({ type: 'action', action: 'dictateCancel', project: '', arg: null });
    await until(() => page.cmds.some(c => c.cmd === 'cancel'));
    assert.deepStrictEqual(live().pop(), { type: 'dictLive', sel: '[data-f="goal"]', cancel: true }, 'il campo torna com\'era');
    assert.strictEqual(states().pop().state, null);

    // il browser non può ascoltare (permesso): lo dice e offre la riserva
    await click('[data-f="goal"]');
    await until(() => page.cmds.filter(c => c.cmd === 'start').length === 3);
    await page.post({ error: 'il browser non ha il permesso del microfono' });
    await until(() => f.shown.some(m => /Dal vivo non riuscita: il browser non ha il permesso del microfono/.test(m)));
    assert.strictEqual(states().pop().state, null);

    // la finestrella chiusa a metà: il campo tiene il testo definitivo arrivato fin lì, la dettatura finisce
    await click('[data-f="goal"]');
    await until(() => page.cmds.filter(c => c.cmd === 'start').length === 4);
    await page.post({ state: 'listening' });
    await page.post({ text: 'tengo questo', interim: false });
    await page.post({ text: 'tengo questo e quest', interim: true });
    page.close(); page = null;
    await until(() => live().some(m => m.done && m.text === 'tengo questo'));
    assert.deepStrictEqual(live().pop(), { type: 'dictLive', sel: '[data-f="goal"]', text: 'tengo questo', interim: false, done: true });
    await until(() => states().pop().state === null);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally {
    if (page) page.close();
    done();
    for (const k of ['MAAT_STUDIO_VOICE_DIR', 'MAAT_STUDIO_LIVE_WAIT_MS', 'MAAT_STUDIO_LIVE_GONE_MS']) delete process.env[k];
    process.env.MAAT_STUDIO_BROWSER = '';
  }
});

test('Dal vivo senza browser: in automatico non si sceglie; scelto a mano va in riserva', () => {
  assert.strictEqual(V.pickDictation({ browserOk: false, engine: 'claude' }).id, 'claude');
  assert.strictEqual(V.pickDictation({ setting: 'browser', browserOk: false, platform: 'win32' }).id, 'windows');
  assert.strictEqual(V.pickDictation({ setting: 'auto', browserOk: true, engine: 'codex', openaiKey: true }).id, 'browser', 'dal vivo prima di tutto');
});

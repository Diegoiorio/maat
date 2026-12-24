'use strict';
require('./lang-it');
// Ricerca nelle conversazioni (lib/search.js), su trascritti finti di Claude Code e di Codex in una cartella finta:
// senza accenti né maiuscole, ordine per parole trovate e poi per data, indice in memoria riletto solo se il file cambia
// (e solo la parte nuova), niente uscita degli strumenti, risultati limitati, specifiche, task unite; e l'estensione che
// risponde al pannello.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const ROOT0 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-sr-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT0, 'projects'); // mai i trascritti veri
process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(ROOT0, 'codex'); // né le sessioni vere di Codex
const SR = require('../lib/search');
const SS = require('../lib/sessions');
const TL = require('../lib/timeline');
const { fakeVscode } = require('./helpers');

const iso = (d, s = 0) => new Date(Date.UTC(2026, 11, d, 10, 0, s)).toISOString();
const jsonl = rows => rows.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n') + '\n';
const user = (ts, text) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: text } });
const said = (ts, text, extra = []) => ({ type: 'assistant', timestamp: ts, message: { id: 'm' + ts, content: [{ type: 'text', text }, ...extra] } });
const edit = f => ({ type: 'tool_use', name: 'Edit', input: { file_path: f } });
// una cartella di sessioni di Claude Code per il worktree finto wt
function claudeSessions(wt, files) {
  const dir = path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(wt));
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, rows] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), jsonl(rows));
  SS._reset();
  return dir;
}
const proj = (repo, tasks, drafts = []) => ({ repo, name: path.basename(repo), tasks, drafts });
const text = h => h.snippet.map(x => x.t).join('');
const marked = h => h.snippet.filter(x => x.hl).map(x => x.t);

test('parole: senza maiuscole né accenti, parole vuote tolte, varianti comuni', () => {
  assert.deepStrictEqual(SR.queryTerms('Dove abbiamo deciso il FORMATO delle date?'), ['deciso', 'formato', 'date']);
  assert.deepStrictEqual(SR.queryTerms('perché'), ['perche'], 'solo parole vuote: si cercano quelle');
  assert.strictEqual(SR.fold('Città è PERCHÉ Ñandú'), 'citta e perche nandu');
  const s = SR.snippet('Abbiamo scelto i Formati delle DATE: è così perché è più chiaro.', ['formato', 'data', 'perche']);
  assert.deepStrictEqual(s.filter(x => x.hl).map(x => x.t), ['Formati', 'DATE', 'perché'], 'evidenziate nel testo originale, parola intera');
});

test('ricerca: trova senza accenti, solo testo dell\'utente e dell\'agente, con i file toccati nel turno; ordine per parole e poi data', async () => {
  SR._reset();
  const wt = '/r/negozio-wt/date';
  claudeSessions(wt, { 's1.jsonl': [
    user(iso(1), 'Che formato usiamo per le date nelle fatture?'),
    said(iso(1, 5), 'Propongo il formato ISO 8601, è più sicuro.', [edit(`${wt}/src/date.js`)]),
    { type: 'user', timestamp: iso(1, 6), message: { role: 'user', content: [{ type: 'tool_result', content: 'tooloutput segreto formato date' }] } },
    { type: 'assistant', timestamp: iso(1, 7), message: { id: 'x', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'echo comandoformato date' } }] } },
    { type: 'assistant', timestamp: iso(1, 8), isSidechain: true, message: { id: 'y', content: [{ type: 'text', text: 'delegato formato date' }] } },
    user(iso(2), 'Perché il totale è sbagliato?'),
    said(iso(2, 3), 'Il totale arrotonda male: lo correggo.', [edit(`${wt}/src/totale.js`)]),
    user(iso(3), 'Ricorda: formato delle date deciso, gg/mm/aaaa per l\'utente'),
    user(iso(4), 'Il formato del PDF va bene così'),
  ] });
  const ps = [proj('/r/negozio', [{ id: 't1', title: 'Fatture', worktree: wt, st: 'run' }])];
  const r = await SR.search(ps, 'dove abbiamo deciso il formato delle date?');
  assert.deepStrictEqual(r.terms, ['deciso', 'formato', 'date']);
  assert.strictEqual(r.hits[0].turn, 3, 'tre parole su tre, prima di tutto');
  assert.strictEqual(r.hits[0].matched, 3);
  assert.strictEqual(r.hits[0].role, 'user');
  assert.strictEqual(r.hits[0].at, Date.parse(iso(3)));
  assert.strictEqual(r.hits[1].turn, 1, 'poi il turno con due parole');
  assert.deepStrictEqual(r.hits[1].files, ['src/date.js'], 'i file toccati in quel turno, relativi alla cartella');
  assert.strictEqual(r.hits[1].task, 't1');
  assert.strictEqual(r.hits[1].title, 'Fatture');
  assert.strictEqual(r.hits[1].project, '/r/negozio');
  assert.ok(r.hits.every(h => !/tooloutput|comandoformato|delegato/.test(text(h))), 'mai l\'uscita degli strumenti, i comandi o gli agenti delegati');
  assert.strictEqual((await SR.search(ps, 'tooloutput')).hits.length, 0);
  assert.strictEqual((await SR.search(ps, 'comandoformato')).hits.length, 0);
  // senza accenti e senza maiuscole, in tutti e due i versi
  const a = await SR.search(ps, 'PERCHE');
  assert.strictEqual(a.hits[0].turn, 2);
  assert.ok(marked(a.hits[0]).includes('Perché'));
  assert.strictEqual((await SR.search(ps, 'sbagliatò')).hits[0].turn, 2);
  // a parità di parole, il più recente prima
  const b = await SR.search(ps, 'formato');
  assert.deepStrictEqual(b.hits.map(h => h.turn), [4, 3, 1]);
  // prima le parole trovate, anche se il turno è più vecchio
  assert.deepStrictEqual((await SR.search(ps, 'formato date')).hits.map(h => h.turn), [3, 1, 4]);
  // meno di 3 lettere: niente
  assert.strictEqual((await SR.search(ps, 'fo')).hits.length, 0);
  // i turni hanno le ore della cronologia: un clic porta allo stesso turno
  const tl = TL.fromFile(path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(wt), 's1.jsonl'), 'claude', wt);
  assert.ok(tl.turns.some(x => x.at === r.hits[1].at) && tl.turns.some(x => x.at === r.hits[0].at));
});

test('indice: un file non cambiato non si rilegge; uno cresciuto si legge solo nella parte nuova; uno riscritto da capo sì', async () => {
  SR._reset();
  const wt = '/r/negozio-wt/cache';
  const dir = claudeSessions(wt, { 'c.jsonl': [user(iso(4), 'Parliamo del carrello'), said(iso(4, 2), 'Va bene, il carrello.')] });
  const f = path.join(dir, 'c.jsonl');
  const ps = [proj('/r/negozio', [{ id: 't2', title: 'Carrello', worktree: wt, st: 'run' }])];
  assert.strictEqual((await SR.search(ps, 'carrello')).hits.length, 1);
  const s1 = SR.stats();
  assert.strictEqual(s1.reads, 1);
  await SR.search(ps, 'carrello');
  await SR.search(ps, 'altro testo');
  assert.strictEqual(SR.stats().reads, 1, 'file uguale: dalla memoria');
  // in coda, una riga nuova: si legge solo quella
  const add = jsonl([user(iso(5), 'Ora lo sconto sul carrello')]);
  fs.appendFileSync(f, add);
  const r = await SR.search(ps, 'sconto');
  assert.strictEqual(r.hits.length, 1);
  assert.strictEqual(r.hits[0].turn, 2);
  const s2 = SR.stats();
  assert.strictEqual(s2.reads, 2);
  assert.strictEqual(s2.bytes - s1.bytes, Buffer.byteLength(add), 'solo i byte nuovi');
  // una riga a metà non si perde: si finisce al giro dopo
  fs.appendFileSync(f, JSON.stringify(user(iso(6), 'Mezza riga coupon')).slice(0, 20));
  assert.strictEqual((await SR.search(ps, 'coupon')).hits.length, 0);
  fs.appendFileSync(f, JSON.stringify(user(iso(6), 'Mezza riga coupon')).slice(20) + '\n');
  assert.strictEqual((await SR.search(ps, 'coupon')).hits.length, 1);
  // riscritto più corto: si rifà da capo
  fs.writeFileSync(f, jsonl([user(iso(7), 'Tutt\'altro: il magazzino')]));
  assert.strictEqual((await SR.search(ps, 'carrello')).hits.length, 0);
  assert.strictEqual((await SR.search(ps, 'magazzino')).hits.length, 1);
});

test('limiti: risultati al più quelli chiesti (e mai oltre il tetto), messaggi lunghi tagliati', async () => {
  SR._reset();
  const wt = '/r/negozio-wt/tanti';
  const rows = [];
  for (let i = 0; i < 150; i++) rows.push(user(iso(8, i), `richiesta ${i} sul listino`));
  rows.push(user(iso(9), 'lunghissimo ' + 'parola '.repeat(2000) + 'nascosto'));
  claudeSessions(wt, { 't.jsonl': rows });
  const ps = [proj('/r/negozio', [{ id: 't3', title: 'Listino', worktree: wt, st: 'run' }])];
  const r = await SR.search(ps, 'listino', { limit: 5 });
  assert.strictEqual(r.hits.length, 5);
  assert.strictEqual(r.total, 150);
  assert.ok(r.truncated);
  assert.match(text(r.hits[0]), /richiesta 149 /, 'i più recenti');
  assert.strictEqual((await SR.search(ps, 'listino', { limit: 10000 })).hits.length, SR.MAX_LIMIT);
  assert.strictEqual((await SR.search(ps, 'listino')).hits.length, SR.LIMIT);
  assert.strictEqual((await SR.search(ps, 'nascosto')).hits.length, 0, `oltre ${SR.MAX_DOC} caratteri un messaggio non si tiene`);
  assert.ok(text(r.hits[0]).length <= 200, 'estratto corto');
});

test('Codex, task unite senza cartella e specifiche', async () => {
  SR._reset();
  // Codex: la sessione annotata dalla task; solo i messaggi, non l'uscita dei comandi
  const cwd = path.join(ROOT0, 'wt-codex');
  fs.mkdirSync(path.join(cwd, '.maat', 'studio'), { recursive: true });
  const cf = path.join(process.env.MAAT_STUDIO_CODEX_SESSIONS, '2026', '12', '10', 'rollout-2026-12-10T10-00-00-abc.jsonl');
  fs.mkdirSync(path.dirname(cf), { recursive: true });
  fs.writeFileSync(cf, jsonl([
    { type: 'session_meta', timestamp: iso(10), payload: { id: 'abc', cwd } },
    { type: 'event_msg', timestamp: iso(10, 1), payload: { type: 'user_message', message: 'Esporta il magazzino in CSV' } },
    { type: 'response_item', timestamp: iso(10, 2), payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Add File: src/csv.js\n+x\n*** End Patch' } },
    { type: 'response_item', timestamp: iso(10, 3), payload: { type: 'function_call_output', output: 'uscitasegreta magazzino' } },
    { type: 'response_item', timestamp: iso(10, 4), payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Esportazione del magazzino pronta.' }] } },
  ]));
  fs.writeFileSync(path.join(cwd, '.maat', 'studio', 'codex-session.json'), JSON.stringify({ id: 'abc', file: cf }));
  // una task unita: la cartella non c'è più, i trascritti sì
  const gone = '/r/negozio-wt/unita';
  claudeSessions(gone, { 'u.jsonl': [user(iso(11), 'Il magazzino conta le scorte')] });
  // una specifica in bozza e la specifica di una task
  const specWt = path.join(ROOT0, 'wt-spec');
  fs.mkdirSync(path.join(specWt, '.maat', 'studio'), { recursive: true });
  fs.writeFileSync(path.join(specWt, '.maat', 'studio', 'spec.md'), '# Resi\n\nI resi del magazzino si registrano entro 14 giorni.\n');
  const ps = [proj('/r/negozio', [
    { id: 'c1', title: 'Export', worktree: cwd, st: 'run', engine: 'codex' },
    { id: 'u1', title: 'Scorte', worktree: gone, st: 'merged' },
    { id: 's1', title: 'Resi', worktree: specWt, st: 'run', hasSpec: true },
  ], [{ id: 'd1', st: 'ready', spec: '# Inventario\n\nOgni sera si conta il magazzino.', updated: Date.parse(iso(12)) }])];
  const r = await SR.search(ps, 'magazzino');
  const by = k => r.hits.find(h => (h.task || h.draft) === k);
  assert.ok(by('c1'), 'Codex');
  assert.deepStrictEqual(by('c1').files, ['src/csv.js']);
  assert.ok(!r.hits.some(h => /uscitasegreta/.test(text(h))));
  assert.ok(by('u1') && by('u1').merged, 'task unita, dal trascritto');
  assert.strictEqual(by('s1').kind, 'spec');
  assert.match(text(by('s1')), /resi del magazzino/);
  assert.strictEqual(by('d1').kind, 'spec');
  assert.strictEqual(by('d1').title, 'Inventario');
  assert.strictEqual((await SR.search(ps, 'uscitasegreta')).hits.length, 0);
});

test('estensione: il pannello chiede «search» e riceve i risultati del progetto', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-srx-')));
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'free' } });
    const t = f.posted.filter(m => m.type === 'model').pop().data.projects[0].tasks.find(x => x.title === 'Coupon');
    claudeSessions(t.worktree, { 'k.jsonl': [user(iso(13), 'Il coupon vale il 10 per cento')] });
    f.posted.length = 0;
    await f.send({ type: 'search', q: 'coupon', project: repo, seq: 7, scope: 'pal' });
    const m = f.posted.find(x => x.type === 'searchResults');
    assert.ok(m, 'la risposta');
    assert.strictEqual(m.seq, 7);
    assert.strictEqual(m.scope, 'pal');
    assert.strictEqual(m.hits[0].task, t.id);
    assert.strictEqual(m.hits[0].at, Date.parse(iso(13)));
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
  }
});

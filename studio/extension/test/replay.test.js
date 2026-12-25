'use strict';
require('./lang-it');
// Moviola della task (lib/replay.js): i passi dai turni e dai punti di ripristino (con e senza punto, e perché), i
// confronti punto ↔ punto e punto ↔ adesso, il file com'era in sola lettura dal commit del punto, i file del turno con
// +/−; e la cronologia che manda i passi al pannello.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT0 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rp-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT0, 'projects'); // mai i trascritti veri
process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(ROOT0, 'codex');
const RP = require('../lib/replay');
const CP = require('../lib/checkpoints');
const TH = require('../lib/timeline-host');
const SS = require('../lib/sessions');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
const at = s => T0 + s * 1000;
const turn = (s, o = {}) => ({ at: at(s), prompt: `richiesta ${s}`, files: [], cmds: [], errors: 0, ...o });
const cp = (n, s, o = {}) => ({ n, at: at(s), commit: `c${n}`, tree: `t${n}`, reason: 'say', label: '', ...o });
const EDIT = [{ file: 'a.js', kind: 'edit' }];

test('passi: ogni turno con il punto salvato prima; dopo = punto del turno dopo, o adesso per l\'ultimo', () => {
  const turns = [turn(0, { files: EDIT }), turn(100, { files: EDIT }), turn(200)];
  // il punto del primo nasce prima del turno (messaggio dal pannello), quello del secondo dopo (aggancio del prompt)
  const s = RP.steps(turns, [cp(1, -2, { reason: 'start' }), cp(2, 104, { reason: 'prompt' }), cp(3, 199)], { engine: 'claude' });
  assert.deepStrictEqual(s.map(x => x.point && x.point.n), [1, 2, 3]);
  assert.deepStrictEqual(s.map(x => x.after === 'now' ? 'now' : x.after && x.after.n), [2, 3, 'now']);
  assert.ok(s.every(x => !x.shared && x.why === null && x.note === ''));
  assert.strictEqual(s[0].point.commit, 'c1');
  assert.strictEqual(s[0].edits, 1);
});

test('passi: senza punto il turno resta, spento, con il motivo; un punto vecchio vale solo se nel mezzo non è cambiato niente', () => {
  // turno 2 senza cambi di file: il turno 3 senza un punto suo usa quello del turno 2 (uguale per costruzione)
  const a = RP.steps([turn(0, { files: EDIT }), turn(100), turn(200)], [cp(1, 0), cp(2, 100)], { engine: 'claude' });
  assert.strictEqual(a[2].point.n, 2);
  assert.strictEqual(a[2].shared, true);
  assert.strictEqual(a[1].after.n, 2, 'il turno 2 non ha cambiato niente: dopo = lo stesso punto');
  // il turno 2 ha modificato file e il 3 non ha un punto: niente (il punto vecchio mentirebbe)
  const b = RP.steps([turn(0), turn(100, { files: EDIT }), turn(200)], [cp(1, 0), cp(2, 100)], { engine: 'claude' });
  assert.strictEqual(b[2].point, null);
  assert.strictEqual(b[2].why, 'none');
  assert.match(b[2].note, /Nessun punto di ripristino salvato prima di questo turno/);
  assert.strictEqual(b[1].after, null, 'il turno dopo non ha un punto: niente «prima ↔ dopo»');
  // Codex: anche un comando può cambiare file; il motivo dice del terminale di Codex
  const c = RP.steps([turn(0, { cmds: [{ cmd: 'sed -i x' }] }), turn(100)], [cp(1, 0)], { engine: 'codex' });
  assert.strictEqual(c[1].point, null);
  assert.strictEqual(c[1].why, 'codex');
  assert.match(c[1].note, /terminale di Codex/);
  // con Claude Code un comando da solo non sporca il punto (i punti uguali non si duplicano)
  assert.strictEqual(RP.steps([turn(0, { cmds: [{ cmd: 'npm test' }] }), turn(100)], [cp(1, 0)], { engine: 'claude' })[1].point.n, 1);
  // punti più vecchi tolti (se ne tengono MAX): «non c'è più»
  const d = RP.steps([turn(0), turn(100, { files: EDIT }), turn(200)], [cp(9, 150), cp(10, 200)], { engine: 'claude', max: 2 });
  assert.strictEqual(d[0].why, 'old');
  assert.match(d[0].note, /al massimo 2/);
  // task unita o senza cartella: tutti spenti
  const e = RP.steps([turn(0)], [cp(1, 0)], { live: false });
  assert.strictEqual(e[0].point, null);
  assert.strictEqual(e[0].why, 'gone');
  assert.strictEqual(e[0].after, null);
  // il punto «prima del ritorno» non è l'inizio di un turno
  assert.strictEqual(RP.steps([turn(0), turn(100)], [cp(1, -1), cp(2, 99, { reason: 'before-restore' })])[1].point.n, 1);
  // turno senza ora (inizio della sessione non letto)
  assert.strictEqual(RP.steps([{ at: null, files: [] }], [cp(1, 0)])[0].why, 'partial');
});

test('passi: l\'esito dei test del turno colora la tacca', () => {
  const ev = [{ type: 'tests', at: at(10), ok: false }, { type: 'tests', at: at(20), ok: true }, { type: 'tests', at: at(110), ok: false }, { type: 'merged', at: at(120) }];
  const s = RP.steps([turn(0), turn(100), turn(200)], [cp(1, 0)], { events: ev });
  assert.deepStrictEqual(s.map(x => x.tests), ['ok', 'fail', null], 'l\'ultimo esito dentro il turno');
});

test('confronti: punto ↔ punto con due commit, punto ↔ adesso con il file sul disco, aggiunti e tolti da un lato', () => {
  const from = { n: 2, commit: 'aaa' }, to = { n: 3, commit: 'bbb' };
  const d = RP.diffTarget({ wt: '/r/negozio', scheme: 'maat-base', file: 'src/a.js', from, to, status: 'M', step: 1 });
  assert.deepStrictEqual(JSON.parse(d.left.query), { wt: '/r/negozio', base: 'aaa' });
  assert.deepStrictEqual(JSON.parse(d.right.query), { wt: '/r/negozio', base: 'bbb' });
  assert.strictEqual(d.left.scheme, 'maat-base');
  assert.strictEqual(d.left.path, '/src/a.js');
  assert.strictEqual(d.title, 'src/a.js · prima ↔ dopo il turno 2');
  const n = RP.diffTarget({ wt: '/r/negozio', scheme: 'maat-base', file: 'src/a.js', from, to: 'now', status: 'M', step: 0 });
  assert.strictEqual(n.right.file, path.join('/r/negozio', 'src/a.js'));
  assert.strictEqual(n.title, 'src/a.js · prima del turno 1 ↔ adesso');
  assert.deepStrictEqual(RP.diffTarget({ wt: '/w', scheme: 's', file: 'n.js', from, to, status: 'A', step: 0 }).single, { scheme: 's', path: '/n.js', query: JSON.stringify({ wt: '/w', base: 'bbb' }) });
  assert.strictEqual(JSON.parse(RP.diffTarget({ wt: '/w', scheme: 's', file: 'n.js', from, to, status: 'D', step: 0 }).single.query).base, 'aaa');
});

async function repoWithPoints() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rpg-')));
  const wt = path.join(root, 'negozio');
  fs.mkdirSync(wt);
  sh(root, 'init', '-q', '-b', 'main', wt);
  sh(wt, 'config', 'user.email', 't@example.com'); sh(wt, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'uno\ndue\n');
  fs.writeFileSync(path.join(wt, 'via.txt'), 'via\n');
  sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'inizio');
  const id = 't-coupon';
  // il primo punto un minuto prima: due turni veri sono lontani più di qualche secondo
  const now = Date.now;
  Date.now = () => now() - 60000;
  let p1;
  try { p1 = (await CP.create(wt, id, { reason: 'start' })).checkpoint; } finally { Date.now = now; }
  // turno 1: modifica a.txt, aggiunge n.txt, toglie via.txt
  fs.writeFileSync(path.join(wt, 'a.txt'), 'uno\nDUE\ntre\n');
  fs.writeFileSync(path.join(wt, 'n.txt'), 'nuovo\n');
  fs.unlinkSync(path.join(wt, 'via.txt'));
  const p2 = (await CP.create(wt, id, { reason: 'say' })).checkpoint;
  // turno 2: ancora a.txt
  fs.writeFileSync(path.join(wt, 'a.txt'), 'adesso\n');
  return { wt, id, p1, p2, t: { id, title: 'Coupon', worktree: wt, st: 'run' } };
}

test('moviola nell\'estensione: file del turno con +/−, vista confronto fra punti e con adesso, file com\'era in sola lettura', async () => {
  const { wt, p1, p2, t } = await repoWithPoints();
  const f = fakeVscode(wt, []);
  const posted = [];
  class UserError extends Error {}
  const H = RP.host({ vscode: f.vscode, post: m => posted.push(m), baseScheme: 'maat-base', UserError });
  // i file del turno 1: dal suo punto a quello del turno 2
  await H.changes(t, { from: p1.n, to: p2.n, step: 0 });
  const m = posted.pop();
  assert.strictEqual(m.type, 'replay');
  assert.strictEqual(m.key, `${p1.n}>${p2.n}`);
  assert.deepStrictEqual(m.files, [{ file: 'a.txt', status: 'M', add: 2, del: 1 }, { file: 'n.txt', status: 'A', add: 1, del: 0 }, { file: 'via.txt', status: 'D', add: 0, del: 1 }]);
  // l'ultimo turno: dal suo punto ad adesso
  await H.changes(t, { from: p2.n, to: 'now', step: 1 });
  assert.deepStrictEqual(posted.pop().files.map(x => [x.file, x.add, x.del]), [['a.txt', 1, 3]]);
  // un punto che non c'è: l'errore arriva al pannello, niente eccezioni
  await H.changes(t, { from: 99, to: 'now', step: 1 });
  assert.match(posted.pop().error, /non esiste più/);

  // confronto di un file: due lati dai commit dei due punti
  await H.diff(t, { from: p1.n, to: p2.n, step: 0, file: 'a.txt' });
  const d = f.executed.pop();
  assert.strictEqual(d[0], 'vscode.diff');
  assert.strictEqual(JSON.parse(d[1].query).base, p1.commit);
  assert.strictEqual(JSON.parse(d[2].query).base, p2.commit);
  assert.strictEqual(d[3], 'a.txt · prima ↔ dopo il turno 1');
  // con adesso: il lato destro è il file sul disco
  await H.diff(t, { from: p2.n, to: 'now', step: 1, file: 'a.txt' });
  const n = f.executed.pop();
  assert.strictEqual(n[2].fsPath, path.join(wt, 'a.txt'));
  // senza file e con più file: si sceglie; il file aggiunto si apre da un lato solo
  f.vscode.window.showQuickPick = async items => items.find(x => x.label === 'n.txt');
  await H.diff(t, { from: p1.n, to: p2.n, step: 0 });
  const one = f.executed.pop();
  assert.strictEqual(one[0], 'vscode.open');
  assert.strictEqual(JSON.parse(one[1].query).base, p2.commit);

  // il file com'era prima del turno 2: fornitore di sola lettura sul commit del punto, con il contenuto di allora
  await H.old(t, { n: p2.n, file: 'a.txt', step: 1 });
  const o = f.executed.pop();
  assert.strictEqual(o[0], 'vscode.open');
  assert.strictEqual(o[1].scheme, 'maat-base', 'documento virtuale: VS Code lo apre in sola lettura');
  assert.strictEqual(JSON.parse(o[1].query).base, p2.commit);
  assert.strictEqual(o[3], 'a.txt · com\'era prima del turno 2 (sola lettura)');
  assert.strictEqual(sh(wt, 'show', `${JSON.parse(o[1].query).base}:a.txt`), 'uno\nDUE\ntre', 'il contenuto che il fornitore mostra');
  assert.strictEqual(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8'), 'adesso\n', 'il file vero non cambia');
  // un file che prima del turno non c'era: lo dice, niente documento
  const before = f.executed.length;
  await H.old(t, { n: p1.n, file: 'n.txt', step: 0 });
  assert.strictEqual(f.executed.length, before);
  assert.match(posted.pop().text, /n\.txt prima di questo turno non c'era/);
  // percorsi fuori dal punto: niente
  await H.old(t, { n: p1.n, file: '../fuori.txt', step: 0 });
  assert.strictEqual(f.executed.length, before);
  // task unita: rifiutato
  await assert.rejects(H.diff({ ...t, st: 'merged' }, { from: p1.n, to: 'now' }), UserError);
});

test('cronologia: i passi della moviola arrivano al pannello con i turni e i punti', async () => {
  const { wt, p1, p2, t } = await repoWithPoints();
  const dir = path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(wt));
  fs.mkdirSync(dir, { recursive: true });
  const iso = ms => new Date(ms).toISOString();
  fs.writeFileSync(path.join(dir, 's1.jsonl'), [
    { type: 'user', timestamp: iso(p1.at + 1000), message: { role: 'user', content: 'Coupon' } },
    { type: 'assistant', timestamp: iso(p1.at + 2000), message: { id: 'm1', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(wt, 'a.txt') } }] } },
    { type: 'user', timestamp: iso(p2.at + 1000), message: { role: 'user', content: 'Ancora' } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
  SS._reset();
  const posted = [];
  const H = TH.create({ vscode: fakeVscode(wt, []).vscode, post: m => posted.push(m), busy: async (x, fn) => fn(), alive: () => null, out: { appendLine() {} }, findTask: () => ({}), baseScheme: 'maat-base', UserError: Error });
  await H.postTimeline({ repo: wt }, { ...t, events: [{ type: 'tests', at: p1.at + 3000, ok: false }] });
  const m = posted.find(x => x.type === 'timeline');
  assert.deepStrictEqual(m.data.rp.map(s => [s.point && s.point.n, s.after === 'now' ? 'now' : s.after && s.after.n, s.tests]), [[p1.n, p2.n, 'fail'], [p2.n, 'now', null]]);
  // task unita senza cartella: la cronologia c'è ancora (dal trascritto), la moviola spenta
  posted.length = 0;
  await H.postTimeline({ repo: wt }, { ...t, st: 'merged', events: [] });
  const g = posted.find(x => x.type === 'timeline');
  assert.strictEqual(g.data.rp.length, 2);
  assert.ok(g.data.rp.every(s => !s.point && s.why === 'gone'));
});

// Turni ravvicinati: prima la finestra fissa di 10 s (PRE) toglieva al primo turno il suo punto (caso della specifica:
// turno a 100 000 ms con il punto a 99 000, turno a 106 000 con il punto a 105 000).
test('abbinamento in sequenza: turni a 6 s di distanza tengono ognuno il proprio punto', () => {
  const tA = [{ at: 100000, files: EDIT, cmds: [] }, { at: 106000, files: EDIT, cmds: [] }];
  const s = RP.steps(tA, [{ n: 1, at: 99000, reason: 'say', commit: 'c1', tree: 't1' }, { n: 2, at: 105000, reason: 'say', commit: 'c2', tree: 't2' }]);
  assert.deepStrictEqual(s.map(x => x.point && x.point.n), [1, 2]);
  assert.ok(s.every(x => !x.shared));
  // l'aggancio del prompt: il punto nasce subito dopo l'ora del turno, e resta di quel turno anche con il turno dopo vicino
  const h = RP.steps(tA, [{ n: 1, at: 100400, reason: 'prompt', commit: 'c1', tree: 't1' }, { n: 2, at: 106300, reason: 'prompt', commit: 'c2', tree: 't2' }]);
  assert.deepStrictEqual(h.map(x => x.point && x.point.n), [1, 2]);
});

test('abbinamento: un punto preso a turno iniziato non è mai il «prima» di quel turno; dopo, vale con il dubbio dichiarato', () => {
  const tA = [{ at: at(0), end: at(50), files: EDIT, cmds: [] }, { at: at(100), files: EDIT, cmds: [] }];
  const late = { n: 5, at: at(20), reason: 'late', commit: 'c5', tree: 't5' };
  const s = RP.steps(tA, [late]);
  assert.strictEqual(s[0].point, null, 'il punto tardivo ha già le modifiche del turno 1');
  assert.strictEqual(s[1].point.n, 5, 'per il turno 2 è il punto più vicino');
  assert.strictEqual(s[1].uncertain, true, 'ma salvato prima che il turno 1 finisse: incerto');
  assert.match(s[1].note, /non è sicuro/);
  // salvato a mano a turno 1 finito: sicuro
  const m = RP.steps(tA, [{ n: 6, at: at(70), reason: 'manual', commit: 'c6', tree: 't6' }]);
  assert.strictEqual(m[1].point.n, 6);
  assert.strictEqual(m[1].uncertain, false);
  assert.strictEqual(m[1].note, '');
});

test('abbinamento: tanti turni rapidi e messaggi uguali, ognuno al suo posto; un punto del turno dopo non torna indietro', () => {
  const ts = [0, 3, 6, 9].map(s => ({ at: at(s), files: EDIT, cmds: [], prompt: 'continua' }));
  const cps = [0, 3, 6, 9].map((s, k) => ({ n: k + 1, at: at(s) - 300, reason: 'say', commit: `c${k}`, tree: `t${k}` }));
  assert.deepStrictEqual(RP.steps(ts, cps).map(x => x.point && x.point.n), [1, 2, 3, 4]);
  // manca il punto del terzo: il terzo resta senza (il secondo ha cambiato file), non prende quello del quarto
  const s = RP.steps(ts, cps.filter(c => c.n !== 3));
  assert.deepStrictEqual(s.map(x => x.point && x.point.n), [1, 2, null, 4]);
});

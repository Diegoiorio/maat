'use strict';
require('./lang-it');
// Avanzamento: quanto del numero è osservato (piano, valore scritto da Maat, unita/fatta) e quanto è stimato (dalla fase).
// In modalità nativa senza piano non si inventa una percentuale.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-prog-')); // mai i trascritti veri
const M = require('../lib/model');

const T = o => { const t = { st: 'run', at: 1, todo: [], status: {}, ...o }; t.percent = M.percent(t); t.progress = M.progressOf(t); return t; };

test('Maat: piano nella fase del codice → osservato, con voci fatte e totali', () => {
  const t = T({ mode: 'change', todo: [{ text: 'a', done: true }, { text: 'b', done: true }, { text: 'c', done: false }, { text: 'd', done: false }, { text: 'e', done: false }] });
  assert.deepStrictEqual([t.progress.basis, t.progress.estimated, t.progress.done, t.progress.total], ['plan', false, 2, 5]);
  assert.strictEqual(t.progress.pct, t.percent);
  assert.strictEqual(t.percent, 33, '15 + 45 × 2/5');
  assert.strictEqual(t.progress.label, '2 di 5 passi del piano');
});

test('Maat: piano dal trascritto (t.todo) conta anche senza todo nello stato', () => {
  const t = T({ mode: 'change', todo: [{ text: 'a', done: true }, { text: 'b', done: false }] });
  assert.strictEqual(t.percent, 38);
});

test('Maat: solo la fase → stimato; valore scritto da Maat → osservato', () => {
  const a = T({ mode: 'change', at: 2 });
  assert.deepStrictEqual([a.progress.basis, a.progress.estimated, a.progress.pct], ['phase', true, 65]);
  assert.strictEqual(a.progress.label, 'Stima dalla fase Revisione');
  const b = T({ mode: 'change', at: 2, status: { progress: 70 } });
  assert.deepStrictEqual([b.progress.basis, b.progress.estimated, b.progress.pct], ['declared', false, 70]);
});

test('fatta, unita, bloccata: osservate', () => {
  assert.deepStrictEqual([T({ st: 'done', at: 4 }).progress.pct, T({ st: 'done', at: 4 }).progress.estimated], [100, false]);
  assert.strictEqual(T({ st: 'merged', at: 4, mode: 'free' }).progress.basis, 'final');
  assert.deepStrictEqual([T({ st: 'block', at: 0 }).progress.basis, T({ st: 'block', at: 0 }).progress.pct], ['blocked', 0]);
});

test('nativa: col piano di TodoWrite → percentuale dal piano; senza piano → nessuna percentuale', () => {
  const a = T({ mode: 'free', status: { step: 'code', state: 'running', native: true }, todo: [{ text: 'a', done: true }, { text: 'b', done: false }, { text: 'c', done: false }, { text: 'd', done: false }] });
  assert.deepStrictEqual([a.progress.basis, a.progress.estimated, a.progress.pct, a.percent], ['plan', false, 25, 25]);
  const all = T({ mode: 'free', todo: [{ text: 'a', done: true }] });
  assert.strictEqual(all.percent, 99, 'mai 100 finché non è fatta');
  const b = T({ mode: 'free', status: { step: 'code', state: 'running', native: true } });
  assert.strictEqual(b.progress.pct, null);
  assert.strictEqual(b.progress.basis, 'activity');
  assert.strictEqual(b.progress.label, 'Nessun piano: nessuna percentuale');
  // la media del progetto ignora le task senza percentuale
  const c = T({ mode: 'change', at: 2 });
  assert.strictEqual(M.projectPercent([b, c]), 65);
  assert.strictEqual(M.projectPercent([b]), null);
});

// Il pannello: i suoi aiutanti dell'avanzamento, presi dal sorgente e provati con funzioni finte attorno.
test('pannello: barra tratteggiata e «≈» per lo stimato, piena per l\'osservato, niente % senza piano', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'live.js'), 'utf8');
  const pick = name => { const m = new RegExp(`^  const ${name} = .*$`, 'm').exec(src); assert.ok(m, `manca ${name} in media/panel/live.js`); return m[0]; };
  const code = ['bar', 'prog', 'progTip', 'pctT', 'pbarT'].map(pick).join('\n');
  const H = new Function('L', 'tipAttr', 'agoS', `${code}\nreturn { prog, progTip, pctT, pbarT };`)(
    (s, ...a) => s.replace(/\{(\d+)\}/g, (m, i) => String(a[i])), (t, b) => ` data-tip="${t}|${b}"`, () => '2 min fa');
  const est = T({ mode: 'change', at: 2 }), obs = T({ mode: 'change', todo: [{ text: 'a', done: true }, { text: 'b', done: false }] });
  const none = T({ mode: 'free', lastAt: Date.now() - 120000 });
  assert.strictEqual(H.pctT(est), '≈65%');
  assert.match(H.pbarT(est, 'sm'), /class="pbar sm est"/);
  assert.match(H.pbarT(est), /data-tip="Avanzamento stimato\|Stima dalla fase Revisione"/);
  assert.strictEqual(H.pctT(obs), '38%');
  assert.match(H.pbarT(obs, 'sm'), /class="pbar sm"/);
  assert.match(H.pbarT(obs), /Avanzamento osservato\|1 di 2 passi del piano/);
  assert.strictEqual(H.pctT(none), '2 min fa', 'nessuna percentuale: l\'ultima attività');
  assert.match(H.pbarT(none), /class="pbar  none"/);
  assert.match(H.pbarT(none), /ultimo passo 2 min fa/);
  assert.ok(!/%/.test(H.pctT(none)));
});

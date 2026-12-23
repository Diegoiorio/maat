'use strict';
require('./lang-it');
// Lettura dei trascritti di Claude Code: su file finti in una cartella temporanea, mai su quelli veri.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ss-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'projects');
const SS = require('../lib/sessions');

const cwd = path.join(root, 'Negozio Online-coupon');
const dir = path.join(root, 'projects', SS.encodeCwd(cwd).replace(/^./, c => c.toUpperCase()));
fs.mkdirSync(dir, { recursive: true });
const T0 = Date.parse('2026-12-23T10:00:00Z');
const at = s => new Date(T0 + s * 1000).toISOString();
const asst = (s, id, content, usage, extra = {}) => ({ type: 'assistant', timestamp: at(s), message: { id, model: 'claude-opus-5-5', content, usage, stop_reason: 'tool_use' }, ...extra });
const U = (inp, read, write, out) => ({ input_tokens: inp, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: out });
const file = path.join(dir, 'aaaa.jsonl');
const w = lines => fs.appendFileSync(file, lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');

test('diario, token contati una volta per messaggio, contesto, piano, lettura incrementale', () => {
  SS._reset();
  assert.strictEqual(SS.read(cwd), null, 'nessuna sessione: niente');
  w([
    { type: 'user', timestamp: at(0), message: { role: 'user', content: '/maat:change Coupon' } },
    // un messaggio con due blocchi arriva su due righe con lo stesso usage: si conta una volta
    asst(5, 'm1', [{ type: 'text', text: 'Leggo il carrello.' }], U(10, 1000, 500, 50)),
    asst(6, 'm1', [{ type: 'tool_use', name: 'Read', input: { file_path: path.join(cwd, 'src', 'cart.ts') } }], U(10, 1000, 500, 50)),
    'riga rotta {',
    asst(9, 'm2', [{ type: 'tool_use', name: 'TodoWrite', input: { todos: [{ content: 'Validazione', status: 'completed' }, { content: 'Uso unico', status: 'in_progress' }] } }], U(5, 2000, 100, 20)),
    asst(12, 'm3', [{ type: 'tool_use', name: 'Agent', input: { description: 'Revisione' } }], U(1, 1, 1, 1), { isSidechain: true }),
  ]);
  let L = SS.read(cwd);
  assert.ok(L, 'trovata anche con la lettera del disco in un altro maiuscolo');
  assert.strictEqual(L.id, 'aaaa');
  assert.deepStrictEqual(L.tokens, { input: 16, output: 71, cacheRead: 3001, cacheWrite: 601, total: 3689 });
  assert.strictEqual(L.context, 5 + 2000 + 100, 'il contesto è quello dell\'ultima risposta principale, non degli agenti');
  assert.strictEqual(L.contextPct, 1);
  assert.deepStrictEqual(L.feed.map(x => x.kind), ['you', 'say', 'read', 'plan'], 'gli agenti delegati non entrano nel diario');
  assert.strictEqual(L.feed[2].text, 'src/cart.ts', 'percorsi relativi alla cartella, con /');
  assert.strictEqual(L.feed[3].text, '1/2 fatti');
  assert.deepStrictEqual(L.todos, [{ text: 'Validazione', done: true, now: false }, { text: 'Uso unico', done: false, now: true }]);
  assert.strictEqual(L.lastAt, T0 + 12000);
  assert.strictEqual(L.model, 'claude-opus-5-5');

  // si aggiungono righe, una delle quali a metà: si legge solo il nuovo, e la riga a metà al giro dopo
  const edit = JSON.stringify(asst(30, 'm4', [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(cwd, 'src', 'coupon.ts') } }], U(1, 3000, 10, 5)));
  fs.appendFileSync(file, JSON.stringify(asst(20, 'm5', [{ type: 'tool_use', name: 'Bash', input: { command: 'npx vitest run', description: 'Test' } }], U(1, 2500, 10, 5))) + '\n' + edit.slice(0, 40));
  L = SS.read(cwd);
  assert.strictEqual(L.feed.slice(-1)[0].kind, 'run');
  assert.strictEqual(L.feed.slice(-1)[0].text, 'Test');
  fs.appendFileSync(file, edit.slice(40) + '\n');
  L = SS.read(cwd);
  assert.strictEqual(L.feed.slice(-1)[0].kind, 'edit');
  assert.deepStrictEqual(L.edited, ['src/coupon.ts']);
  assert.strictEqual(L.tools, 4, 'le azioni degli agenti delegati non contano');
});

test('sessione indicata per id; la più recente se non è indicata', () => {
  SS._reset();
  const other = path.join(dir, 'bbbb.jsonl');
  fs.writeFileSync(other, JSON.stringify(asst(100, 'x1', [{ type: 'text', text: 'Altra sessione' }], U(1, 1, 1, 1))) + '\n');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(other, later, later);
  assert.strictEqual(SS.read(cwd).id, 'bbbb');
  assert.strictEqual(SS.read(cwd, { sessionId: 'aaaa' }).id, 'aaaa');
  assert.strictEqual(SS.read(cwd, { sessionId: 'cccc' }), null, 'id sconosciuto: niente, non un\'altra sessione');
});

test('file troncato o riscritto: si riparte da capo', () => {
  SS._reset();
  const f = path.join(dir, 'dddd.jsonl');
  fs.writeFileSync(f, JSON.stringify(asst(1, 'd1', [{ type: 'text', text: 'uno' }], U(1, 1, 1, 1))) + '\n' + JSON.stringify(asst(2, 'd2', [{ type: 'text', text: 'due' }], U(1, 1, 1, 1))) + '\n');
  assert.strictEqual(SS.read(cwd, { sessionId: 'dddd' }).feed.length, 2);
  fs.writeFileSync(f, JSON.stringify(asst(3, 'd3', [{ type: 'text', text: 'tre' }], U(1, 1, 1, 1))) + '\n');
  const L = SS.read(cwd, { sessionId: 'dddd' });
  assert.deepStrictEqual(L.feed.map(x => x.text), ['tre']);
});
test('trascritto indicato dall\'aggancio (anche fuori dalla cartella di Claude Code); formato che non si capisce: segnalato, senza errori', () => {
  SS._reset();
  const cwd2 = path.join(root, 'altro-progetto');
  const elsewhere = path.join(root, 'altrove', 'sess.jsonl');
  fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
  fs.writeFileSync(elsewhere, JSON.stringify(asst(1, 'x1', [{ type: 'tool_use', name: 'Grep', input: { pattern: 'coupon' } }], U(1, 2, 3, 4))) + '\n');
  assert.strictEqual(SS.read(cwd2), null, 'nella cartella dei trascritti non c\'è');
  let L = SS.read(cwd2, { file: elsewhere });
  assert.ok(L, 'letto dal percorso dato dall\'aggancio');
  assert.strictEqual(L.format, 'ok');
  assert.ok(L.feed.some(x => x.kind === 'search' && x.text === 'coupon'));
  assert.strictEqual(SS.read(cwd2, { file: path.join(root, 'non-esiste.jsonl') }), null, 'percorso sparito: si cerca come prima, senza errori');
  // un formato nuovo che non si capisce: niente eccezioni, e lo dice
  fs.appendFileSync(elsewhere, Array.from({ length: 100 }, () => JSON.stringify(asst(2, 'x2', [{ type: 'text', text: 'ok' }], U(0, 0, 0, 0)))).join('\n') + '\n');
  assert.strictEqual(SS.read(cwd2, { file: elsewhere }).format, 'ok', 'cento righe buone');
  // dopo tante righe buone, un formato nuovo si nota dalle ultime righe, non dopo altrettante
  fs.appendFileSync(elsewhere, Array.from({ length: 30 }, (_, i) => (i % 2 ? '{"tipo":' : 'non json ' + i)).join('\n') + '\n');
  L = SS.read(cwd2, { file: elsewhere });
  assert.ok(L);
  assert.strictEqual(L.format, 'unknown');
});

test('in inglese i verbi del diario sono verbi, non i pulsanti con lo stesso testo italiano', () => {
  const I = require('../media/i18n');
  SS._reset();
  I.setLang('en');
  try {
    const f = path.join(root, 'altrove', 'verbi.jsonl');
    fs.writeFileSync(f, [asst(1, 'v1', [{ type: 'tool_use', name: 'Grep', input: { pattern: 'x' } }], U(1, 1, 1, 1)), asst(2, 'v2', [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(cwd, 'a.ts') } }], U(1, 1, 1, 1))].map(x => JSON.stringify(x)).join('\n') + '\n');
    const L = SS.read(path.join(root, 'verbi'), { file: f });
    assert.deepStrictEqual(L.feed.filter(x => x.verb).map(x => x.verb), ['Searches', 'Edits']);
  } finally { I.setLang('it'); }
});

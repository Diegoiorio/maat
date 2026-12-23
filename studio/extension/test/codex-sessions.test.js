'use strict';
require('./lang-it');
// Le sessioni di Codex dai loro file (rollout-*.jsonl): quale è della task, ripresa con l'id giusto, token, modello,
// diario, righe rotte, cruscotto per modello e motore. File finti in una cartella temporanea, mai ~/.codex.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cx-')));
process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(root, 'sessions');
const CX = require('../lib/codex');
const N = require('../lib/engine');
const US = require('../lib/usage');

const ts = (min = 0) => new Date(Date.UTC(2026, 11, 23, 9, min)).toISOString();
const line = (min, type, payload) => JSON.stringify({ timestamp: ts(min), type, payload });
// Un rollout nel formato dei file di Codex: session_meta in testa, poi turn_context, response_item, event_msg.
function rollout(day, id, cwd, rest = [], mtime = null) {
  const dir = path.join(root, 'sessions', '2026', '12', day);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `rollout-2026-12-${day}T09-00-00-${id}.jsonl`);
  fs.writeFileSync(f, [line(0, 'session_meta', { id, timestamp: ts(0), cwd, originator: 'codex_cli_rs', cli_version: '0.50.0', instructions: 'x'.repeat(5000) }), ...rest].join('\n') + '\n');
  if (mtime) fs.utimesSync(f, mtime / 1000, mtime / 1000);
  return f;
}
const ID = n => `0199a${n}00-1111-7222-8333-${String(n).padStart(12, '0')}`;

test('trova la sessione della task per cartella di lavoro, fra sessioni di altre cartelle; la annota e la riprende con l\'id', () => {
  CX._reset();
  const wt = path.join(root, 'negozio-coupon'), other = path.join(root, 'altro-progetto');
  const T0 = Date.now() - 3600000;
  rollout('20', ID(1), wt, [], T0);           // vecchia, stessa cartella
  rollout('22', ID(2), wt, [], T0 + 60000);   // la più recente della cartella
  rollout('23', ID(3), other, [], T0 + 120000); // più recente di tutte, ma di un altro progetto (--last prenderebbe questa)
  rollout('23', ID(4), wt + '-bis', [], T0 + 180000); // cartella con lo stesso inizio
  const store = CX.taskStore(wt);
  const s = CX.findSession(wt, { store });
  assert.deepStrictEqual(s && s.id, ID(2));
  assert.strictEqual(JSON.parse(fs.readFileSync(store, 'utf8')).id, ID(2), 'annotata nella cartella della task');
  // stessa cartella scritta con barre diverse e barra finale (come la scrive Codex su Windows)
  assert.strictEqual(CX.findSession(wt.split('/').join('\\') + '\\').id, ID(2));
  assert.deepStrictEqual(N.resumeArgs('codex', 'ciao', s.id), ['resume', ID(2), 'ciao']);
  // il file esce dai giorni scanditi (qui: tolto dall'elenco con un altro radice): resta quella annotata
  process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(root, 'vuota');
  CX._reset();
  assert.strictEqual(CX.findSession(wt, { store }).id, ID(2));
  assert.strictEqual(CX.findSession(wt), null, 'senza annotazione e senza file: nessuna');
  process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(root, 'sessions');
  CX._reset();
});

test('bozze: nella cartella principale vale la sessione che nomina il brief della bozza', () => {
  CX._reset();
  const repo = path.join(root, 'principale');
  const T0 = Date.now() - 1800000;
  rollout('21', ID(11), repo, [line(1, 'event_msg', { type: 'user_message', message: 'Usa la skill «spec» del plugin Maat ($spec) con questa richiesta: .maat/studio/drafts/b1/brief.md' })], T0);
  rollout('22', ID(12), repo, [line(1, 'event_msg', { type: 'user_message', message: 'una domanda mia' })], T0 + 60000);
  assert.strictEqual(CX.findSession(repo).id, ID(12));
  assert.strictEqual(CX.findSession(repo, { contains: '.maat/studio/drafts/b1/brief.md' }).id, ID(11));
  assert.deepStrictEqual(N.draftArgs('codex', { rel: 'x', resume: true, say: 'x', codexId: ID(11) }), ['resume', ID(11), 'x']);
});

test('token, modello, diario e piano dal rollout; righe rotte saltate senza errori', () => {
  CX._reset();
  const wt = path.join(root, 'export-csv');
  rollout('23', ID(21), wt, [
    line(1, 'turn_context', { cwd: wt, model: 'gpt-5-codex', approval_policy: 'on-request' }),
    line(1, 'event_msg', { type: 'user_message', message: 'Esporta gli ordini in CSV' }),
    '{ questa riga è rotta',
    line(2, 'response_item', { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'npm test'] }), call_id: 'c1' }),
    line(2, 'response_item', { type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: 'fail', metadata: { exit_code: 1 } }) }),
    line(3, 'response_item', { type: 'custom_tool_call', name: 'apply_patch', input: `*** Begin Patch\n*** Update File: ${path.join(wt, 'src', 'export.js')}\n@@\n-a\n+b\n*** Add File: test/export.test.js\n+x\n*** End Patch` }),
    line(4, 'response_item', { type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ step: 'Scrivere export', status: 'completed' }, { step: 'Test', status: 'in_progress' }] }) }),
    line(5, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Ho aggiunto l\'esportazione.' }] }),
    line(5, 'event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 600, output_tokens: 200, reasoning_output_tokens: 50, total_tokens: 1200 }, last_token_usage: { input_tokens: 800, output_tokens: 100 }, model_context_window: 8000 } }),
    line(6, 'event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 3000, cached_input_tokens: 2000, output_tokens: 500, reasoning_output_tokens: 100, total_tokens: 3500 }, last_token_usage: { input_tokens: 2000, output_tokens: 300 }, model_context_window: 8000 } }),
    line(6, 'event_msg', { type: 'token_count', info: null }),
    JSON.stringify({ timestamp: ts(6), type: 'event_msg', payload: 'strano' }),
    line(7, 'event_msg', { type: 'task_complete', last_agent_message: 'fatto' }),
  ]);
  const lv = CX.read(wt);
  assert.ok(lv, 'sessione letta');
  assert.strictEqual(lv.id, ID(21));
  assert.strictEqual(lv.engine, 'codex');
  assert.strictEqual(lv.model, 'gpt-5-codex');
  assert.deepStrictEqual(lv.tokens, { input: 1000, output: 500, cacheRead: 2000, cacheWrite: 0, reasoning: 100, total: 3500 }, 'cumulativi: vale l\'ultimo, non la somma');
  assert.strictEqual(lv.contextPct, 25);
  assert.deepStrictEqual(lv.feed.map(x => [x.kind, x.text]), [
    ['you', 'Esporta gli ordini in CSV'], ['run', 'npm test'], ['edit', 'src/export.js'], ['edit', 'test/export.test.js'], ['plan', '1/2'], ['say', 'Ho aggiunto l\'esportazione.'],
  ]);
  assert.deepStrictEqual(lv.edited, ['src/export.js', 'test/export.test.js']);
  assert.deepStrictEqual(lv.todos.map(x => [x.text, x.done, x.now]), [['Scrivere export', true, false], ['Test', false, true]]);
  assert.strictEqual(lv.errors, 1);
  assert.strictEqual(lv.tools, 3);
  assert.strictEqual(lv.endTurn, true);
  assert.strictEqual(lv.format, 'ok');
  assert.strictEqual(lv.lastAt, Date.parse(ts(7)));
  // il file cresce: si leggono solo le righe nuove, e un messaggio nuovo toglie il «tocca a te»
  fs.appendFileSync(lv && path.join(root, 'sessions', '2026', '12', '23', `rollout-2026-12-23T09-00-00-${ID(21)}.jsonl`), line(8, 'event_msg', { type: 'user_message', message: 'aggiungi i test' }) + '\n' + line(9, 'response_item', { type: 'local_shell_call', action: { type: 'exec', command: ['powershell.exe', '-Command', 'dir'] } }) + '\n');
  const lv2 = CX.read(wt);
  assert.strictEqual(lv2.endTurn, false);
  assert.deepStrictEqual(lv2.feed.slice(-2).map(x => [x.kind, x.text]), [['you', 'aggiungi i test'], ['run', 'dir']]);
  assert.strictEqual(lv2.tokens.total, 3500);
});

test('file illeggibili o di un altro formato: nessuna eccezione, nessuna sessione', () => {
  CX._reset();
  const wt = path.join(root, 'rotta');
  const dir = path.join(root, 'sessions', '2026', '12', '23');
  fs.writeFileSync(path.join(dir, 'rollout-2026-12-23T10-00-00-rotto.jsonl'), 'non è json\n\u0000\u0001');
  fs.writeFileSync(path.join(dir, 'rollout-2026-12-23T10-00-01-vuoto.jsonl'), '');
  assert.strictEqual(CX.read(wt), null);
  rollout('23', ID(31), wt, ['{', '[]', 'null', '42']);
  CX._reset(); // l'elenco dei file si rilegge al massimo ogni mezzo secondo
  const lv = CX.read(wt);
  assert.strictEqual(lv.id, ID(31), 'la prima riga basta per una sessione');
  assert.strictEqual(lv.tokens.total, 0);
  assert.strictEqual(lv.model, null);
});

test('cruscotto: motore e modello per sessione, suddivisione per modello e per motore', () => {
  const D = (d, h = 12) => new Date(2026, 11, d, h, 0).getTime();
  const data = { sessions: {} };
  const p = {
    tasks: [
      { id: 'a', title: 'Coupon', live: { id: 's1', lastAt: D(23), model: 'claude-opus-5-5', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 1000 } } },
      { id: 'b', title: 'Export', live: { id: 's2', engine: 'codex', lastAt: D(23), model: 'gpt-5-codex', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 300 } } },
      { id: 'c', title: 'Report', live: { id: 's3', engine: 'codex', lastAt: D(20), model: 'gpt-5', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 50 } } },
    ],
    drafts: [],
  };
  US.absorb(data, US.sessionsOf(p), D(23, 13));
  assert.deepStrictEqual([data.sessions.s1.engine, data.sessions.s1.model, data.sessions.s2.engine, data.sessions.s2.model], ['claude', 'claude-opus-5-5', 'codex', 'gpt-5-codex']);
  data.sessions.old = { key: 't:z', title: 'Vecchia', total: 7, lastAt: D(22), days: { '2026-12-22': 7 } }; // salvata prima: senza motore né modello
  const s = US.summarize(data, { now: D(23, 18) });
  assert.deepStrictEqual(s.engines.map(r => [r.key, r.today, r.week, r.total]), [['claude', 1000, 1007, 1007], ['codex', 300, 350, 350]]);
  assert.deepStrictEqual(s.models.map(r => [r.key, r.total]), [['claude-opus-5-5', 1000], ['gpt-5-codex', 300], ['gpt-5', 50], ['', 7]]);
  assert.strictEqual(s.total, 1357);
});

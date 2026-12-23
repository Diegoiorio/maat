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
// start: l'ora di avvio scritta da Codex nella prima riga (predefinita: il 23/12 alle 9 UTC).
function rollout(day, id, cwd, rest = [], mtime = null, start = null) {
  const dir = path.join(root, 'sessions', '2026', '12', day);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `rollout-2026-12-${day}T09-00-00-${id}.jsonl`);
  const at = start ? new Date(start).toISOString() : ts(0);
  fs.writeFileSync(f, [JSON.stringify({ timestamp: at, type: 'session_meta', payload: { id, timestamp: at, cwd, originator: 'codex_cli_rs', cli_version: '0.50.0', instructions: 'x'.repeat(5000) } }), ...rest].join('\n') + '\n');
  if (mtime) fs.utimesSync(f, mtime / 1000, mtime / 1000);
  return f;
}
const ID = n => `0199a${n}00-1111-7222-8333-${String(n).padStart(12, '0')}`;

test('la sessione della task è la prima nata nel worktree dopo l\'avvio; una nata dopo non la sostituisce', () => {
  CX._reset();
  const wt = path.join(root, 'negozio-coupon'), other = path.join(root, 'altro-progetto');
  const T0 = Date.now() - 3600000;
  rollout('20', ID(1), wt, [], T0, T0 - 86400000);   // vecchia, stessa cartella, nata prima dell'avvio
  rollout('22', ID(2), wt, [], T0 + 60000, T0 + 2000); // la sua: nata 2 s dopo l'avvio
  rollout('23', ID(3), other, [], T0 + 120000, T0 + 3000); // più recente di tutte, ma di un altro progetto (--last prenderebbe questa)
  rollout('23', ID(4), wt + '-bis', [], T0 + 180000, T0 + 4000); // cartella con lo stesso inizio
  const store = CX.taskStore(wt);
  CX.markStart(store, T0);
  const s = CX.findSession(wt, { store });
  assert.deepStrictEqual(s && s.id, ID(2));
  assert.strictEqual(JSON.parse(fs.readFileSync(store, 'utf8')).id, ID(2), 'annotata nella cartella della task');
  // una sessione aperta dopo nella stessa cartella (file più recente): resta l'originale, anche nel file
  rollout('23', ID(5), wt, [], Date.now(), T0 + 600000);
  CX._reset();
  assert.strictEqual(CX.findSession(wt, { store }).id, ID(2), 'non sostituita');
  assert.strictEqual(JSON.parse(fs.readFileSync(store, 'utf8')).id, ID(2));
  assert.strictEqual(CX.read(wt, { store }).id, ID(2), 'anche la vista dal vivo e i token restano dell\'originale');
  // stessa cartella scritta con barre diverse e barra finale (come la scrive Codex su Windows)
  assert.deepStrictEqual(CX.candidates(wt.split('/').join('\\') + '\\').map(c => c.id), [ID(1), ID(2), ID(5)], 'dalla più vecchia');
  assert.deepStrictEqual(N.resumeArgs('codex', 'ciao', s.id), ['resume', ID(2), 'ciao']);
  // senza annotazione e con più sessioni nella cartella: nessuna certezza, nessuna sessione (nemmeno la più recente)
  assert.strictEqual(CX.findSession(wt), null);
  // task di prima (nessun avvio annotato) con una sola sessione nella sua cartella: quella, e la si annota
  const bis = CX.taskStore(wt + '-bis');
  assert.strictEqual(CX.findSession(wt + '-bis', { store: bis }).id, ID(4));
  assert.strictEqual(JSON.parse(fs.readFileSync(bis, 'utf8')).id, ID(4));
  // il file esce dai giorni scanditi (qui: tolto dall'elenco con un altro radice): resta quella annotata
  process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(root, 'vuota');
  CX._reset();
  assert.strictEqual(CX.findSession(wt, { store }).id, ID(2));
  assert.strictEqual(CX.findSession(wt), null, 'senza annotazione e senza file: nessuna');
  process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(root, 'sessions');
  CX._reset();
});

test('nessuna sessione certa: avvio annotato ma Codex non ha ancora scritto, oppure due sessioni nate insieme', () => {
  CX._reset();
  const wt = path.join(root, 'negozio-ambiguo');
  const T0 = Date.now() - 1200000;
  rollout('21', ID(41), wt, [], T0 - 30 * 60000, T0 - 30 * 60000); // di prima dell'avvio
  const store = CX.taskStore(wt);
  CX.markStart(store, T0);
  assert.strictEqual(CX.findSession(wt, { store }), null, 'quella di prima dell\'avvio non è la sua');
  assert.strictEqual(CX.read(wt, { store }), null);
  assert.deepStrictEqual(CX.readStore(store), { since: T0 }, 'nessuna annotazione inventata');
  // fuori dalla finestra (nata un'ora dopo l'avvio): non è certo che sia la sua
  rollout('22', ID(44), wt, [], T0 + 3600000, T0 + 3600000);
  CX._reset();
  assert.strictEqual(CX.findSession(wt, { store }), null);
  rollout('23', ID(42), wt, [], T0 + 5000, T0 + 5000);
  rollout('23', ID(43), wt, [], T0 + 6000, T0 + 6000); // un secondo dopo: non si sa quale sia
  CX._reset();
  assert.strictEqual(CX.findSession(wt, { store }), null);
  // la scelta dell'utente si annota e vale da lì in poi
  CX.annotate(store, CX.candidates(wt).find(c => c.id === ID(43)), T0);
  assert.strictEqual(CX.findSession(wt, { store }).id, ID(43));
  // avvio nuovo (non ripresa): l'annotazione di prima non vale più
  CX.markStart(store, Date.now());
  assert.strictEqual(CX.findSession(wt, { store }), null);
  assert.strictEqual(CX.firstAsk(rollout('23', ID(45), wt, [line(1, 'event_msg', { type: 'user_message', message: 'Esporta gli ordini' })], null, Date.now() - 999999999)), 'Esporta gli ordini');
});

test('bozze: nella cartella principale vale la sessione che nomina il brief della bozza', () => {
  CX._reset();
  const repo = path.join(root, 'principale');
  const T0 = Date.now() - 1800000;
  rollout('21', ID(11), repo, [line(1, 'event_msg', { type: 'user_message', message: 'Usa la skill «spec» del plugin Maat ($spec) con questa richiesta: .maat/studio/drafts/b1/brief.md' })], T0);
  rollout('22', ID(12), repo, [line(1, 'event_msg', { type: 'user_message', message: 'una domanda mia' })], T0 + 60000);
  assert.strictEqual(CX.findSession(repo), null, 'due sessioni nella cartella principale: nessuna certa');
  assert.strictEqual(CX.findSession(repo, { contains: '.maat/studio/drafts/b1/brief.md' }).id, ID(11));
  // bozza riavviata: vale la prima sessione dopo l'avvio che nomina il brief, non quella di prima né una successiva
  const ask = [line(1, 'event_msg', { type: 'user_message', message: 'Usa la skill «spec» del plugin Maat ($spec) con questa richiesta: .maat/studio/drafts/b2/brief.md' })];
  const T1 = Date.now() - 600000;
  rollout('20', ID(13), repo, ask, T1 - 86400000, T1 - 86400000);
  rollout('23', ID(14), repo, ask, T1 + 9000, T1 + 9000);
  rollout('23', ID(15), repo, ask, T1 + 300000, T1 + 300000);
  CX._reset();
  const store = path.join(root, 'bozza-b2', 'codex-session.json');
  CX.markStart(store, T1);
  assert.strictEqual(CX.findSession(repo, { contains: '.maat/studio/drafts/b2/brief.md', store }).id, ID(14));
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
  assert.deepStrictEqual(lv.split, { '2026-12-23|gpt-5-codex': 3500 }, 'per giorno e modello, la somma fa il totale');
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

test('token per giorno e modello: la crescita fra un conteggio e l\'altro va nel giorno e nel modello di quel momento', () => {
  CX._reset();
  const wt = path.join(root, 'due-giorni');
  const at = (d, h) => new Date(2026, 11, d, h, 0).toISOString();
  const ev = (when, type, payload) => JSON.stringify({ timestamp: when, type, payload });
  const tc = (when, i, o) => ev(when, 'event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: i, output_tokens: o } } });
  rollout('21', ID(51), wt, [
    ev(at(21, 10), 'turn_context', { model: 'gpt-5-codex' }), tc(at(21, 10), 900, 100),
    ev(at(22, 9), 'turn_context', { model: 'gpt-5' }), tc(at(22, 9), 1500, 200), tc(at(22, 9), 1500, 200), // ripetuto: niente in più
  ]);
  const lv = CX.read(wt);
  assert.deepStrictEqual(lv.split, { '2026-12-21|gpt-5-codex': 1000, '2026-12-22|gpt-5': 700 });
  assert.strictEqual(lv.tokens.total, 1700);
  // nel cruscotto: esatto, per giorno e per modello
  const data = { sessions: {} };
  US.absorb(data, US.sessionsOf({ tasks: [{ id: 'x', title: 'X', live: lv }], drafts: [] }), new Date(2026, 11, 23, 12).getTime());
  assert.deepStrictEqual(data.sessions[ID(51)].days, { '2026-12-21': 1000, '2026-12-22': 700 });
  const s = US.summarize(data, { now: new Date(2026, 11, 23, 12).getTime() });
  assert.deepStrictEqual(s.models.map(r => [r.key, r.total]), [['gpt-5-codex', 1000], ['gpt-5', 700]]);
  assert.strictEqual(s.approx.total, false);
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

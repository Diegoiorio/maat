'use strict';
require('./lang-it');
// Verifica indipendente prima della beta (MAAT-07, MAAT-08, MAAT-09): i casi che i test della 0.19.4 non coprivano.
// - MAAT-07: esiti di uno stop fuori ordine (l'esito scritto prima della richiesta), due stop per lo stesso comando,
//   parametri incrociati (TaskStop con shell_id), avviso di fine arrivato prima dell'esito dell'avvio;
// - MAAT-08: domande vere (AskUserQuestion, ExitPlanMode, permesso) con comandi in background vecchi o vivi, anche
//   dopo un avviso di fine arrivato come allegato (Claude riprende da solo); nessun processo né rete avviati;
// - MAAT-09: avvisi senza stato che sono eventi intermedi (Monitor event), stati arrivati fuori ordine, eventi diversi
//   dello stesso compito, la forma reale dell'avviso vista nel binario di Claude Code 2.1.358.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// nessun processo e nessuna connessione durante la lettura delle sessioni e il calcolo dello stato (nessuna chiamata a
// Claude, nessun token): si contano le chiamate solo mentre «watch» è acceso
const cp = require('child_process'), http = require('http'), https = require('https'), net = require('net');
const calls = []; let watch = false;
for (const [mod, names] of [[cp, ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']], [http, ['request', 'get']], [https, ['request', 'get']], [net, ['connect', 'createConnection']]]) {
  for (const n of names) { const orig = mod[n]; mod[n] = function (...a) { if (watch) calls.push(n); return orig.apply(this, a); }; }
}

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-betac-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'projects');
const SS = require('../lib/sessions');
const M = require('../lib/model');

let n = 0;
function session(lines) {
  const cwd = path.join(root, 'wt' + (++n));
  const dir = path.join(root, 'projects', SS.encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 's' + n + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  SS._reset();
  return SS.read(cwd);
}
const ago = s => new Date(Date.now() - s * 1000).toISOString();
const asst = (s, content, stop = 'tool_use') => ({ type: 'assistant', timestamp: ago(s), message: { id: 'm' + Math.random(), model: 'claude-opus-5-5', content, stop_reason: stop } });
const user = (s, content) => ({ type: 'user', timestamp: ago(s), message: { role: 'user', content } });
const task = (live, o = {}) => ({ st: 'run', alive: true, todo: [], status: {}, live, activity: null, ...o });
const launchUse = (s, k) => asst(s, [{ type: 'tool_use', id: 'tu' + k, name: 'Bash', input: { command: 'npx vitest run', description: 'Suite ' + k, run_in_background: true } }]);
const launchRes = (s, k, out = '/tmp/x') => user(s, [{ type: 'tool_result', tool_use_id: 'tu' + k, content: `Command running in background with ID: ${k}. Output is being written to: ${out}` }]);
const bgLine = (s, k, out) => [launchUse(s, k), launchRes(s - 1, k, out)];
const stopUse = (s, sid, tool, input) => asst(s, [{ type: 'tool_use', id: sid, name: tool, input }]);
const stopRes = (s, sid, content, isError) => user(s, [{ type: 'tool_result', tool_use_id: sid, content, ...(isError ? { is_error: true } : {}) }]);
// la forma dell'avviso che Claude Code 2.1.358 riconosce nei propri trascritti (espressioni nel suo binario):
// <task-id>, <tool-use-id>?, <task-type>?, <output-file>?, <status>, <summary>
const notice = (id, status, summary = `Background command "Suite ${id}" completed (exit code 0)`) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>tu${id}</tool-use-id>\n<task-type>local_bash</task-type>\n<output-file>/tmp/${id}.output</output-file>\n${status === null ? '' : `<status>${status}</status>\n`}<summary>${summary}</summary>\n</task-notification>`;
const attach = (s, txt) => ({ type: 'attachment', timestamp: ago(s), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: txt } });
const ids = L => L.bg.map(x => x.text).sort();

// ---------- MAAT-07 ----------

test('BC7-1 (criterio 6): l\'esito dello stop scritto PRIMA della richiesta: riuscito → tolto, fallito → resta', () => {
  let L = session([...bgLine(300, 'a1'), ...bgLine(295, 'a2'),
    stopRes(200, 'st1', 'Successfully stopped task: a1 (npx vitest run)'),
    stopUse(199, 'st1', 'TaskStop', { task_id: 'a1' }),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite a2'], 'riuscito, anche se l\'esito precede la richiesta nel file: tolto solo quello');
  L = session([...bgLine(300, 'a3'),
    stopRes(200, 'st3', 'Error: failed to stop task a3: permission denied', true),
    stopUse(199, 'st3', 'KillShell', { shell_id: 'a3' }),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite a3'], 'fallito, fuori ordine: resta');
  L = session([...bgLine(300, 'a4'),
    stopRes(200, 'st4', '<tool_use_error>No shell found with ID: a4</tool_use_error>', true),
    stopUse(199, 'st4', 'KillBash', { bash_id: 'a4' }),
  ]);
  assert.strictEqual(L.bg.length, 0, 'fallito perché non c\'è più, fuori ordine: tolto');
});

test('BC7-2 (criterio 6): avvio in background con l\'esito prima della chiamata, e avviso di fine prima dell\'esito dell\'avvio', () => {
  let L = session([launchRes(300, 'b1'), launchUse(299, 'b1')]);
  assert.deepStrictEqual(ids(L), ['Suite b1'], 'l\'esito dell\'avvio scritto prima della chiamata: il comando è in corso');
  L = session([launchUse(300, 'b2'), attach(299, notice('b2', 'completed')), launchRes(298, 'b2')]);
  assert.strictEqual(L.bg.length, 0, 'già finito (avviso letto prima dell\'esito dell\'avvio): non torna in corso');
  L = session([launchUse(300, 'b3'), attach(299, notice('b3', 'running')), launchRes(298, 'b3')]);
  assert.deepStrictEqual(ids(L), ['Suite b3'], 'un avviso intermedio prima dell\'avvio non lo nasconde');
});

test('BC7-3 (criteri 4, 5): due stop per lo stesso comando, stop fallito e avviso intermedio, esito riuscito e poi avviso intermedio', () => {
  let L = session([...bgLine(300, 'c1'),
    stopUse(200, 'st1', 'TaskStop', { task_id: 'c1' }), stopRes(199, 'st1', 'Error: timeout', true),
    stopUse(190, 'st2', 'TaskStop', { task_id: 'c1' }), stopRes(189, 'st2', 'Successfully stopped task: c1'),
  ]);
  assert.strictEqual(L.bg.length, 0, 'il secondo stop riesce: tolto');
  L = session([...bgLine(300, 'c2'),
    stopUse(200, 'st3', 'TaskStop', { task_id: 'c2' }), stopRes(199, 'st3', 'Error: timeout', true),
    attach(150, notice('c2', 'running', 'Background command "Suite c2" running')),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite c2'], 'stop fallito e avviso intermedio: resta');
  L = session([...bgLine(300, 'c3'),
    stopUse(200, 'st4', 'TaskStop', { task_id: 'c3' }), stopRes(199, 'st4', 'Successfully stopped task: c3'),
    attach(150, notice('c3', 'running', 'Background command "Suite c3" running')),
    stopRes(140, 'st4', 'Error: no such task', true),
  ]);
  assert.strictEqual(L.bg.length, 0, 'fermato: un avviso intermedio tardivo o un esito ripetuto non lo rimettono in corso');
  L = session([...bgLine(300, 'c4'), ...bgLine(290, 'c5'),
    stopUse(200, 'st5', 'TaskStop', { task_id: 'c4' }),
    stopRes(199, 'st5', 'Error: timeout', true), stopRes(198, 'st5', 'Error: timeout', true),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite c4', 'Suite c5'], 'esiti falliti ripetuti: nessuno tolto');
});

test('BC7-4 (criterio 7): parametri incrociati (TaskStop con shell_id, KillShell con task_id), stop in corso nel pannello', () => {
  let L = session([...bgLine(300, 'd1'), stopUse(200, 'st1', 'TaskStop', { shell_id: 'd1' }), stopRes(199, 'st1', 'Successfully stopped task: d1')]);
  assert.strictEqual(L.bg.length, 0, 'TaskStop con shell_id (nome vecchio del parametro)');
  L = session([...bgLine(300, 'd2'), stopUse(200, 'st2', 'KillShell', { task_id: 'd2' }), stopRes(199, 'st2', 'ok')]);
  assert.strictEqual(L.bg.length, 0, 'KillShell con task_id');
  // richiesta senza esito: il comando resta, e la task lavora (nessun «tocca a te», nessun «non verificabile»)
  L = session([...bgLine(40 * 60, 'd3'), stopUse(30, 'st3', 'TaskStop', { task_id: 'd3' })]);
  assert.deepStrictEqual(ids(L), ['Suite d3']);
  const t = task(L); M._liveExtras(t);
  assert.strictEqual(M.viewOf(t), 'run');
  assert.strictEqual(t.waitsYou, null);
  assert.strictEqual(t.bgUnknown, null);
});

// ---------- MAAT-08 ----------

const old = 60 * 60; // comandi partiti da un'ora, senza prova di vita
const endTurnOld = () => [...bgLine(old, 'q1'), asst(old - 5, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn')];

test('BC8-1 (criterio 4): AskUserQuestion e ExitPlanMode annotati dall\'aggancio arrivano al pannello con comandi vecchi in background', () => {
  // Claude ha ripreso (avviso di un altro comando) e chiede: nel formato 2.1.35x la chiamata non è ancora nel trascritto
  const L = session([...bgLine(old, 'q1'), ...bgLine(old - 10, 'q2'), asst(old - 20, [{ type: 'text', text: 'Aspetto.' }], 'end_turn'),
    attach(120, notice('q2', 'completed'))]);
  assert.deepStrictEqual(ids(L), ['Suite q1']);
  const q = { at: Date.now() - 100000, id: 'toolu_Q', tool: 'AskUserQuestion', verb: 'Ti chiede', text: 'Quale?', questions: [{ question: 'Quale strada?', header: 'Strada', multi: false, options: [{ label: 'A' }, { label: 'B' }] }] };
  let t = task(L, { preHook: [q] }); M._liveExtras(t);
  assert.ok(t.ask && t.ask.kind === 'question', 'la domanda c\'è: ' + JSON.stringify(t.ask));
  assert.strictEqual(M.viewOf(t), 'wait');
  t = task(L, { preHook: [{ at: Date.now() - 100000, id: 'toolu_P', tool: 'ExitPlanMode', plan: 'Il piano' }] }); M._liveExtras(t);
  assert.ok(t.ask && t.ask.kind === 'plan');
  assert.strictEqual(M.viewOf(t), 'wait');
  // ...e con il comando ancora vivo (partito da poco)
  const L2 = session([...bgLine(200, 'q3'), ...bgLine(190, 'q4'), asst(180, [{ type: 'text', text: 'Aspetto.' }], 'end_turn'), attach(60, notice('q4', 'completed'))]);
  t = task(L2, { preHook: [q] }); M._liveExtras(t);
  assert.ok(t.ask && t.ask.kind === 'question');
  assert.strictEqual(M.viewOf(t), 'wait');
});

test('BC8-2 (criterio 4): permesso chiesto dopo che un avviso di fine ha fatto riprendere Claude, con un altro comando in background', () => {
  // formato 2.1.35x: turno finito ad aspettare due comandi; il primo finisce (avviso come allegato), Claude riprende e
  // chiede il permesso per un comando: la chiamata non è nel trascritto, il pannello la conosce dall'aggancio PreToolUse
  for (const age of [200, old]) {
    const L = session([{ type: 'call-started', timestamp: ago(age + 5), toolUseId: 'tuP' + age }, ...bgLine(age, 'p1'), ...bgLine(age - 2, 'p2'),
      asst(age - 5, [{ type: 'text', text: 'Aspetto le due suite.' }], 'end_turn'),
      attach(90, notice('p2', 'completed'))]);
    assert.deepStrictEqual(ids(L), ['Suite p1']);
    const t = task(L, {
      preHook: [{ at: Date.now() - 80000, id: 'toolu_W', tool: 'Bash', verb: 'Esegue', text: 'Pubblica su DEV', cmd: 'bash deploy.sh dev', file: '' }],
      askHook: { at: Date.now() - 79000, type: 'permission_prompt', message: 'Claude needs your permission to use Bash' },
    });
    M._liveExtras(t);
    assert.ok(t.ask && t.ask.kind === 'perm', `comando partito da ${age} s: il permesso arriva al pannello: ` + JSON.stringify({ ask: t.ask, view: M.viewOf(t), now: t.now }));
    assert.strictEqual(t.ask.cmd, 'bash deploy.sh dev');
    assert.strictEqual(M.viewOf(t), 'wait');
  }
});

test('BC8-3 (criterio 4): permesso per uno strumento aperto (formato di prima) con comandi vecchi in background', () => {
  const L = session([...bgLine(old, 'r1'), asst(old - 5, [{ type: 'text', text: 'Aspetto.' }], 'end_turn'),
    user(100, 'continua'),
    asst(90, [{ type: 'tool_use', id: 'tuR', name: 'Bash', input: { command: 'rm -rf dist', description: 'Pulisce' } }])]);
  const t = task(L, { askHook: { at: Date.now() - 60000, type: 'permission_prompt', message: 'Claude needs your permission to use Bash' } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.kind === 'perm', JSON.stringify(t.ask));
  assert.strictEqual(M.viewOf(t), 'wait');
});

test('BC8-4 (criteri 1, 5): comando vivo da 30, 60, 120 min (uscita che cresce): si aspetta lui, nessun falso «tocca a te» né «ferma»', () => {
  const out = path.join(root, 'out-live.txt');
  for (const min of [30, 60, 120]) {
    fs.writeFileSync(out, 'riga ' + min + '\n');
    const L = session([...bgLine(min * 60, 'v' + min, out), asst(min * 60 - 5, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn')]);
    // lo stato scritto dal fine turno dice «tocca a te»: la task torna «al lavoro» (nessuna notifica «aspetta te»)
    const t = task(L, { st: 'you', mode: 'free', phase: ['you'], status: { mtime: Date.now() - min * 60000 } }); M._liveExtras(t);
    assert.strictEqual(t.st, 'run', `${min} min: non «tocca a te» (lo stato per le notifiche)`);
    assert.ok(t.bgWait, `${min} min: aspetta il comando`);
    assert.strictEqual(t.waitsYou, null);
    assert.strictEqual(t.idleMin, 0, 'nessun avviso «ferma da troppo»');
    assert.strictEqual(M.viewOf(t), 'bg');
  }
});

test('BC8-5 (criterio 3): stato non verificabile senza false notifiche: la task resta «al lavoro» (st) con idleMin 0', () => {
  for (const min of [30, 60, 120]) {
    const L = session([...bgLine(min * 60, 'u' + min), asst(min * 60 - 5, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn')]);
    const t = task(L, { st: 'you', mode: 'free', phase: ['you'], status: { mtime: Date.now() - min * 60000 } }); M._liveExtras(t);
    assert.strictEqual(M.viewOf(t), 'unsure', `${min} min`);
    assert.strictEqual(t.st, 'run', 'nessuna notifica «aspetta una tua risposta» (scatta su st «you»)');
    assert.strictEqual(t.idleMin, 0, 'nessuna notifica «ferma da N minuti» (scatta su idleMin)');
    assert.strictEqual(t.ask, null);
  }
});

test('BC8-6 (criterio 6): lettura del trascritto e stato della task non avviano processi né connessioni (nessuna chiamata a Claude)', () => {
  calls.length = 0; watch = true;
  try {
    const out = path.join(root, 'out-w.txt'); fs.writeFileSync(out, 'x');
    for (const lines of [endTurnOld(), [...bgLine(100, 'w1', out), asst(90, [{ type: 'text', text: 'Aspetto.' }], 'end_turn')], [...bgLine(4000, 'w2'), attach(100, notice('w2', 'completed')), asst(90, [{ type: 'text', text: 'Fatto.' }], 'end_turn')]]) {
      const L = session(lines);
      const t = task(L); M._liveExtras(t); M.viewOf(t);
      const d = { id: 'd', st: 'run', alive: true, engine: 'claude', status: {}, live: L };
      const dir = path.join(root, 'draft-w'); fs.mkdirSync(dir, { recursive: true });
      M._draftExtras(d, dir);
    }
  } finally { watch = false; }
  assert.deepStrictEqual(calls, []);
});

// ---------- MAAT-09 ----------

test('BC9-1 (criteri 2, 3): eventi di Monitor senza stato non chiudono il compito, anche se il testo dice «failed» o «exit code»', () => {
  const ev = (id, text) => `<task-notification>\n<task-id>${id}</task-id>\n<summary>Monitor event: "${text}"</summary>\n<event>[${text}]</event>\n</task-notification>`;
  const L = session([...bgLine(300, 'e1'),
    attach(200, ev('e1', 'build failed on step 2')),
    attach(190, ev('e1', 'process exited with exit code 1 (watcher restarts it)')),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite e1'], 'un evento del monitor è intermedio');
  const notes = L.feed.filter(x => x.kind === 'note');
  assert.strictEqual(notes.length, 2, 'due eventi diversi dello stesso compito: due righe nel diario');
  // lo stesso evento arrivato due volte (allegato e messaggio): una riga
  const L2 = session([...bgLine(300, 'e2'), attach(200, ev('e2', 'tick')), user(199, ev('e2', 'tick'))]);
  assert.strictEqual(L2.feed.filter(x => x.kind === 'note').length, 1);
  // conservazione: un avviso vecchio senza stato che dice che è finito chiude ancora
  const L3 = session([...bgLine(300, 'e3'), user(100, '<bash-notification> <shell-id>e3</shell-id> <summary>Background command "x" completed (exit code 0)</summary></bash-notification>')]);
  assert.strictEqual(L3.bg.length, 0);
});

test('BC9-2 (criteri 1, 4, 5): forma reale dell\'avviso; fine e poi stato intermedio fuori ordine; stato e testo in contrasto', () => {
  for (const status of ['completed', 'failed', 'killed', 'stopped']) {
    const L = session([...bgLine(300, 'f1'), ...bgLine(290, 'f2'), attach(100, notice('f1', status))]);
    assert.deepStrictEqual(ids(L), ['Suite f2'], status);
  }
  let L = session([...bgLine(300, 'f3'), attach(200, notice('f3', 'completed')), attach(150, notice('f3', 'running', 'Background command "Suite f3" running'))]);
  assert.strictEqual(L.bg.length, 0, 'un intermedio arrivato dopo la fine non lo rimette in corso');
  // stato sintetico (non verificato che Claude Code lo scriva): lo stato dichiarato vale più delle parole del riassunto
  L = session([...bgLine(300, 'f4'), attach(200, notice('f4', 'running', 'Background command "Suite f4": 3 tests failed so far'))]);
  assert.deepStrictEqual(ids(L), ['Suite f4']);
  L = session([...bgLine(300, 'f5'), attach(200, notice('f5', '', 'Background command "Suite f5" completed'))]);
  assert.deepStrictEqual(ids(L), ['Suite f5'], 'stato vuoto: sconosciuto, nessuna conclusione');
});

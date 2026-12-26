'use strict';
require('./lang-it');
// Permesso chiesto nel terminale per uno strumento che il pannello conosce dall'aggancio PreToolUse (pre.json).
// Caso reale (Claude Code 2.1.358, guardia di Maat): due comandi in parallelo; il primo finisce, il secondo aspetta il
// permesso. L'aggancio di attività del primo (PostToolUse, in PowerShell) scrive DOPO la notifica del permesso: prima la
// richiesta spariva come «già risposta» e la task restava ferma, con il comando visibile solo nel terminale.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../lib/model');
const SS = require('../lib/sessions');

const base = (o = {}) => ({ st: 'run', alive: true, todo: [], status: {}, live: null, activity: null, ...o });
const T0 = Date.now() - 5 * 60000; // l'attesa dura da 5 minuti
const scene = (o = {}) => base({
  // trascritto: esito del primo comando a T0; il secondo comando non ha ancora righe (aspetta il permesso)
  live: { lastAt: T0, feed: [], format: 'ok', callStarted: true, began: ['toolu_F'], running: null, ...(o.live || {}) },
  activity: { at: T0 + 2500, tool: 'Bash' }, // PostToolUse del primo, finito di scrivere dopo la notifica
  preHook: [{ at: T0 + 1500, id: 'toolu_W', tool: 'Bash', verb: 'Esegue', text: 'Simula il sync verso DEV', cmd: 'rsync -n -raz ./ host:/srv/', file: '' }],
  askHook: { at: T0 + 2000, type: 'permission_prompt', message: 'Claude needs your permission' },
  ...o.t,
});

test('permesso per lo strumento dell\'aggancio PreToolUse: si vede con il comando anche se un altro aggancio scrive dopo', () => {
  const t = scene();
  M._liveExtras(t);
  assert.ok(t.ask, 'la richiesta c\'è');
  assert.strictEqual(t.ask.kind, 'perm');
  assert.ok(!t.ask.blind, 'il comando si conosce: «Sì» ammesso');
  assert.strictEqual(t.ask.cmd, 'rsync -n -raz ./ host:/srv/');
  assert.strictEqual(t.ask.text, 'Simula il sync verso DEV');
  assert.strictEqual(t.idleMin, 0);
  assert.strictEqual(M.viewOf(t), 'wait');
});

test('la richiesta sparisce appena il trascritto ha una riga di quello strumento (risposta data anche nel terminale)', () => {
  // permesso dato: Claude Code scrive «call-started» (ora di adesso) e l'esito degli agganci (ora di prima)
  const t = scene({ live: { began: ['toolu_F', 'toolu_W'], lastAt: T0 + 5000 } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'nessuna richiesta falsa mentre il comando approvato gira');
  const t2 = scene({ live: { endTurn: true } });
  M._liveExtras(t2);
  assert.strictEqual(t2.ask, null, 'turno finito: nessun permesso in attesa');
});

test('aggancio PreToolUse che non corrisponde alla notifica: valgono le regole di prima', () => {
  // la notifica è di un altro strumento (non passato dall'aggancio): più vecchia dello strumento annotato
  let t = scene({ t: { askHook: { at: T0 + 1500 - 5000, type: 'permission_prompt', message: 'x' } } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'notifica più vecchia dell\'ultima attività: regola di prima, nessuna richiesta');
  // strumento annotato oltre un minuto prima della notifica: non si attribuisce
  t = scene({ t: { preHook: [{ at: T0 - 120000, id: 'toolu_X', tool: 'Bash', verb: 'Esegue', text: 'vecchio', cmd: 'ls', file: '' }], activity: null } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'regola di prima: richiesta senza comando');
  // una notifica che non è un permesso
  t = scene({ t: { askHook: { at: T0 + 2000, type: 'idle_prompt', message: 'waiting' } } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null);
  // Codex: niente aggancio di Claude
  t = scene({ t: { engine: 'codex' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null);
});

test('agente in background: i suoi strumenti annotati dopo la richiesta non la cambiano; un agente aperto toglie il «Sì»', () => {
  const later = { at: T0 + 30000, id: 'toolu_A', tool: 'Bash', verb: 'Esegue', text: 'lavoro dell\'agente', cmd: 'npm test', file: '' };
  let t = scene({ t: { preHook: [later, scene().preHook[0]], activity: { at: T0 + 31000, tool: 'Bash' } } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.id === 'toolu_W', 'resta la richiesta del comando che aspetta');
  t = scene({ live: { openAgents: 1 } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'con un agente aperto lo strumento può essere suo: senza «Sì»');
  assert.strictEqual(t.ask.cmd, 'rsync -n -raz ./ host:/srv/', 'il comando si mostra comunque');
});

test('«Sì» solo con il comando certo: due strumenti in attesa, strumento di un agente o agente in background → senza «Sì»', () => {
  const W = scene().preHook[0];
  const B = { ...W, at: T0 + 1200, id: 'toolu_B', cmd: 'curl x', text: 'altro' };
  let t = scene({ t: { preHook: [W, B] } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'due strumenti paralleli in attesa: non si sa per quale chiede');
  t = scene({ t: { preHook: [{ ...W, agent: true }] } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'lo strumento è di un agente delegato');
  t = scene({ live: { bg: [{ kind: 'agent', text: 'Seconda revisione' }] } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'un agente in background lavora: i suoi strumenti non stanno in questo trascritto');
  t = scene({ live: { bg: [{ kind: 'run', text: 'npm test' }] } });
  M._liveExtras(t);
  assert.ok(t.ask && !t.ask.blind, 'un comando in background non chiede permessi: «Sì» resta');
});

test('file rimasto di uno strumento finito (fallito, rifiutato): non decide di una richiesta per un altro strumento', () => {
  const F = { ...scene().preHook[0], id: 'toolu_F2', cmd: 'false', text: 'fallito' };
  // F2 è finito con un errore (esito nel trascritto) e il suo file è rimasto; la richiesta è per uno strumento non annotato
  const t = scene({ t: { preHook: [F] }, live: { began: ['toolu_F', 'toolu_F2'], ended: ['toolu_F', 'toolu_F2'] } });
  M._liveExtras(t);
  assert.ok(t.ask, 'la richiesta si vede (con le regole di prima), non resta nascosta');
  assert.strictEqual(t.ask.blind, true);
  // approvato e ancora in corso (righe nel trascritto, «call-started» dopo la notifica, nessun esito): nessuna richiesta
  const t2 = scene({ live: { began: ['toolu_F', 'toolu_W'], ended: ['toolu_F'], lastAt: T0 + 5000 } });
  M._liveExtras(t2);
  assert.strictEqual(t2.ask, null);
});

test('strumenti in parallelo: il più recente è già partito, il più vecchio aspetta il permesso → la richiesta si vede', () => {
  const W = scene().preHook[0];
  const B = { ...W, at: T0 + 1800, id: 'toolu_B', cmd: 'ls', text: 'già consentito' };
  const t = scene({ t: { preHook: [W, B] }, live: { began: ['toolu_F', 'toolu_B'] } });
  M._liveExtras(t);
  assert.ok(t.ask, 'non resta nascosta mentre B gira');
  assert.strictEqual(t.ask.id, 'toolu_W');
  assert.strictEqual(t.ask.cmd, 'rsync -n -raz ./ host:/srv/');
});

test('agganci vecchi (senza PreToolUse) nel formato nuovo: un\'attività arrivata dopo non nasconde la richiesta', () => {
  const t = scene({ t: { preHook: [] } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'richiesta senza comando, ma visibile');
});

test('risposta dal pannello: «Sì» ammesso a un permesso con il comando; la richiesta sparisce subito dopo', () => {
  const t = scene({ t: { askDone: Date.now() - 1000 } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'appena risposto dal pannello');
});

test('sessions: gli strumenti già passati dal permesso (call-started, esito degli agganci, risultato)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-pending-'));
  const f = path.join(dir, 's.jsonl');
  const ts = s => new Date(T0 + s * 1000).toISOString(), v = '2.1.358';
  const lines = [
    { type: 'assistant', timestamp: ts(-20), version: v, message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_F', name: 'Bash', input: { command: 'npm test', run_in_background: true } }, { type: 'tool_use', id: 'toolu_W', name: 'Bash', input: { command: 'rsync -n x y', description: 'Simula il sync' } }] } },
    { type: 'call-started', timestamp: ts(-10), version: v, toolUseId: 'toolu_F', name: 'Bash' },
    { type: 'attachment', timestamp: ts(-11), version: v, attachment: { type: 'hook_success', toolUseID: 'toolu_F', hookEvent: 'PreToolUse' } },
    { type: 'user', timestamp: ts(0), version: v, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_F', content: 'ok' }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  let L = SS.read(dir, { file: f });
  assert.deepStrictEqual(L.began, ['toolu_F'], 'il secondo comando non ha righe: aspetta il permesso');
  fs.appendFileSync(f, JSON.stringify({ type: 'attachment', timestamp: ts(1), version: v, attachment: { type: 'hook_success', toolUseID: 'toolu_W', hookEvent: 'PreToolUse' } }) + '\n');
  L = SS.read(dir, { file: f });
  assert.ok(L.began.includes('toolu_W'), 'esito dell\'aggancio scritto dopo la risposta');
  assert.deepStrictEqual(L.ended, ['toolu_F'], 'finito solo chi ha un esito');
});

test('hookInfo: pre/<id>.json dà id, strumento e comando; file malformati, nomi diversi dall\'id o vecchi → esclusi', () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-pre-'));
  const d = path.join(wt, '.maat', 'studio', 'pre');
  assert.deepStrictEqual(M._hookInfo(wt).pre, []);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'toolu_W.json'), JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_W', tool_input: { command: 'rsync -n x y', description: 'Simula il sync' } }));
  fs.writeFileSync(path.join(d, 'toolu_R.json'), '{rotto');
  fs.writeFileSync(path.join(d, 'toolu_N.json'), JSON.stringify({ tool_name: 'Bash', tool_use_id: 'toolu_ALTRO', tool_input: {} }));
  const old = path.join(d, 'toolu_O.json');
  fs.writeFileSync(old, JSON.stringify({ tool_name: 'Bash', tool_use_id: 'toolu_O', tool_input: {} }));
  const ago = (Date.now() - 2 * 3600000) / 1000; fs.utimesSync(old, ago, ago);
  const p = M._hookInfo(wt).pre;
  assert.strictEqual(p.length, 1);
  assert.strictEqual(p[0].id, 'toolu_W');
  assert.strictEqual(p[0].tool, 'Bash');
  assert.strictEqual(p[0].cmd, 'rsync -n x y');
  assert.strictEqual(p[0].text, 'Simula il sync');
  assert.strictEqual(p[0].agent, false);
  fs.writeFileSync(path.join(d, 'toolu_G.json'), JSON.stringify({ tool_name: 'Bash', tool_use_id: 'toolu_G', agent_id: 'a1', tool_input: { command: 'ls' } }));
  assert.strictEqual(M._hookInfo(wt).pre.find(x => x.id === 'toolu_G').agent, true, 'agent_id: strumento di un agente');
  assert.ok(!fs.existsSync(old), 'quelli vecchi di oltre un\'ora si tolgono');
  // sessione avviata (o ripresa) dopo il file: non conta
  const sess = path.join(wt, '.maat', 'studio', 'session.json');
  fs.writeFileSync(sess, '{}');
  const back = (Date.now() - 60000) / 1000;
  for (const n of fs.readdirSync(d)) fs.utimesSync(path.join(d, n), back, back);
  assert.deepStrictEqual(M._hookInfo(wt).pre, [], 'file di prima dell\'avvio della sessione: esclusi');
});

test('domande a scelta e piano dall\'aggancio PreToolUse: si vedono prima che il trascritto abbia la chiamata', () => {
  const Q = { at: T0 + 1000, id: 'toolu_Q', tool: 'AskUserQuestion', verb: 'Ti chiede', text: 'Quale database?', cmd: '', file: '', agent: false,
    questions: [{ question: 'Quale database?', header: 'DB', multi: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }] };
  let t = scene({ t: { preHook: [Q], askHook: null, activity: null } });
  M._liveExtras(t);
  assert.ok(t.ask, 'la domanda si vede');
  assert.strictEqual(t.ask.kind, 'question');
  assert.strictEqual(t.ask.questions[0].options[1].label, 'SQLite');
  assert.strictEqual(M.viewOf(t), 'wait');
  // risposta data (anche nel terminale): il trascritto ha la chiamata e il suo esito
  t = scene({ t: { preHook: [Q], askHook: null, activity: null }, live: { began: ['toolu_F', 'toolu_Q'], ended: ['toolu_F', 'toolu_Q'] } });
  M._liveExtras(t);
  assert.ok(!t.ask || t.ask.kind !== 'question', 'risposta data: niente domanda');
  // risposto dal pannello: sparisce subito
  t = scene({ t: { preHook: [Q], askHook: null, activity: null, askDone: Date.now() - 1000 } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null);
  const PL = { at: T0 + 1000, id: 'toolu_P', tool: 'ExitPlanMode', verb: '', text: '', cmd: '', file: '', agent: false, plan: '1. Tabella\n2. Test' };
  t = scene({ t: { preHook: [PL], askHook: null, activity: null } });
  M._liveExtras(t);
  assert.strictEqual(t.ask.kind, 'plan');
  assert.match(t.ask.plan, /Tabella/);
  t = scene({ t: { preHook: [Q], askHook: null, activity: null, engine: 'codex' } });
  M._liveExtras(t);
  assert.ok(!t.ask || t.ask.kind !== 'question', 'Codex: non usa questi agganci');
});

test('hookInfo: AskUserQuestion e ExitPlanMode annotati danno domande e piano', () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-pre-q-'));
  const d = path.join(wt, '.maat', 'studio', 'pre');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'toolu_Q.json'), JSON.stringify({ tool_name: 'AskUserQuestion', tool_use_id: 'toolu_Q', tool_input: { questions: [{ question: 'Quale?', header: 'H', multiSelect: false, options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }] }] } }));
  fs.writeFileSync(path.join(d, 'toolu_P.json'), JSON.stringify({ tool_name: 'ExitPlanMode', tool_use_id: 'toolu_P', tool_input: { plan: 'Il piano' } }));
  const p = M._hookInfo(wt).pre;
  const q = p.find(x => x.id === 'toolu_Q'), pl = p.find(x => x.id === 'toolu_P');
  assert.strictEqual(q.questions[0].question, 'Quale?');
  assert.strictEqual(q.questions[0].options.length, 2);
  assert.strictEqual(pl.plan, 'Il piano');
});


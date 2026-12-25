'use strict';
require('./lang-it');
// Correlazione fra i messaggi e l'esito dell'aggancio del punto di ripristino (lib/cp-hook.js → .maat/studio/
// cp-hook.jsonl, lib/timeline-host.js promptCheckpoints). Prima un messaggio scritto nel terminale entro 30 s da uno
// del pannello era preso per lo stesso turno: se il suo aggancio falliva, nessun avviso e nessun punto. E l'unico file
// cp-hook.json, sovrascritto, perdeva gli esiti quando due messaggi arrivavano fra due controlli.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const A = require('../lib/actions');
const CP = require('../lib/checkpoints');
const CPH = require('../lib/cp-hook');
const TLH = require('../lib/timeline-host');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const put = (wt, f, s) => { fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.writeFileSync(path.join(wt, f), s); };

async function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cpl-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  put(repo, 'a.js', 'const a = 1;\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t0 = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  const t = { ...t0, st: 'run', engine: 'claude' };
  return { repo, wt: t.worktree, t, p: { repo, tasks: [t] } };
}
function host() {
  const posted = [], lines = [];
  const h = TLH.create({ vscode: { window: {} }, post: m => posted.push(m), busy: x => x, alive: () => null, out: { appendLine: l => lines.push(l) }, findTask: () => ({}), baseScheme: 'x', UserError: A.UserError });
  const warned = () => posted.filter(m => m.type === 'toast' && /non si è salvato/.test(m.text));
  return { h, posted, lines, warned };
}
const pf = wt => path.join(wt, '.maat', 'studio', 'prompt.json');
// quello che fa l'aggancio UserPromptSubmit per un messaggio: prompt.json, poi l'esito (una o più righe con lo stesso id)
let seq = 0;
function message(wt, text, ...states) {
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: text }));
  const m = Date.now() + (++seq); fs.utimesSync(pf(wt), m / 1000, m / 1000);
  const prompt = fs.statSync(pf(wt)).mtimeMs, id = `r${seq}`;
  for (const s of states) CPH.record(wt, { id, prompt, label: text, ...(typeof s === 'string' ? { state: s } : s) });
  return { id, prompt };
}
const lates = async (wt, t) => (await CP.list(wt, t.id)).filter(c => c.reason === 'late');

test('il caso riprodotto: messaggio dal pannello, poi entro 30 s uno nel terminale con l\'aggancio fallito → avviso e punto «late»', async () => {
  const { wt, t, p, repo } = await setup();
  const H = host();
  // il pannello: il punto prima del turno, l'invio, l'aggancio di quel messaggio che riesce
  await H.h.checkpointBefore(t, 'say', 'Aggiungi il coupon');
  H.h.noteSent(t);
  message(wt, 'Aggiungi il coupon', 'trying', { state: 'same', n: 1 });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0);
  // subito dopo, a mano nel terminale: l'aggancio fallisce
  put(wt, 'a.js', 'già cambiato\n');
  message(wt, 'Ora lo sconto', 'trying', { state: 'failed', error: 'lucchetto occupato' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, JSON.stringify(H.posted));
  assert.match(H.warned()[0].text, /lucchetto occupato/);
  const l = await lates(wt, t);
  assert.strictEqual(l.length, 1, 'un punto «late», mai presentato come punto di prima');
  assert.ok(!(await CP.list(wt, t.id)).some(c => c.reason === 'say' && c.label === 'Ora lo sconto'));
  const ev = await require('../lib/studio').readEvents(repo);
  assert.ok(ev.some(e => e.type === 'checkpoint' && /Nessun punto prima del messaggio/.test(e.text || e.it || JSON.stringify(e))), JSON.stringify(ev));
  // il giro dopo non lo ripete
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

test('messaggio del pannello con l\'aggancio fallito: il suo punto c\'è, niente avviso (solo una riga nel registro)', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.checkpointBefore(t, 'say', 'Aggiungi il coupon');
  H.h.noteSent(t);
  message(wt, 'Aggiungi il coupon', 'trying', { state: 'failed', error: 'tempo' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0);
  assert.strictEqual((await lates(wt, t)).length, 0);
  assert.ok(H.lines.some(l => /veniva dal pannello/.test(l)));
});

test('due messaggi uguali di fila, e più messaggi fra due controlli: ognuno ha il suo esito, nessuno si perde', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  message(wt, 'continua', 'trying', { state: 'failed', error: 'primo' });
  put(wt, 'a.js', 'x\n');
  message(wt, 'continua', 'trying', { state: 'failed', error: 'secondo' });
  message(wt, 'continua', 'trying', { state: 'created', n: 3 });
  await H.h.promptCheckpoints(p);
  const w = H.warned().map(m => m.text);
  assert.strictEqual(w.length, 2, JSON.stringify(w));
  assert.ok(/primo/.test(w[0]) && /secondo/.test(w[1]));
  // cp-hook.json (l'ultimo esito soltanto) dice «created»: con il solo file sovrascritto i due fallimenti sparivano
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'cp-hook.json'), 'utf8')).state, 'created');
});

test('un invio del pannello copre un solo esito: il messaggio a mano che segue si valuta per conto suo', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.checkpointBefore(t, 'say', 'uno');
  H.h.noteSent(t);
  message(wt, 'uno', 'trying', { state: 'failed', error: 'a' }); // coperto dal pannello
  message(wt, 'due', 'trying', { state: 'failed', error: 'b' }); // a mano: non coperto
  await H.h.promptCheckpoints(p);
  assert.deepStrictEqual(H.warned().map(m => /\(b\)/.test(m.text)), [true]);
});

test('aggancio fermato («trying» senza seguito) ed esito in ritardo', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // l'esito arriva al giro dopo: nessun avviso nel frattempo
  const m1 = message(wt, 'piano', 'trying');
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0);
  CPH.record(wt, { id: m1.id, prompt: m1.prompt, state: 'created', n: 2 });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0);
  // un «trying» di 30 s fa senza seguito: l'aggancio è stato fermato
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'fermato' }));
  const m = fs.statSync(pf(wt)).mtimeMs;
  CPH.append(wt, { id: 'stop1', prompt: m, label: 'fermato', state: 'trying', at: Date.now() - 30000 });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
  assert.match(H.warned()[0].text, /tempo scaduto/);
});

test('aggancio che non risponde (prompt.json senza esito) ', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  message(wt, 'prima', 'trying', { state: 'created', n: 1 }); // il registro c'è: aggancio di questa versione
  await H.h.promptCheckpoints(p);
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'senza risposta' }));
  const old = (Date.now() - 25000) / 1000; fs.utimesSync(pf(wt), old, old);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
  assert.match(H.warned()[0].text, /non ha risposto/);
});

test('due finestre sullo stesso progetto: l\'avviso e il punto «late» una volta sola', async () => {
  const { wt, t, p } = await setup();
  const W1 = host(), W2 = host();
  await W1.h.promptCheckpoints(p); await W2.h.promptCheckpoints(p);
  message(wt, 'sconto', 'trying', { state: 'failed', error: 'x' });
  await W1.h.promptCheckpoints(p); await W2.h.promptCheckpoints(p);
  assert.strictEqual(W1.warned().length + W2.warned().length, 1);
  assert.strictEqual((await lates(wt, t)).length, 1);
});

test('VS Code riaperto: le cose vecchie e quelle già dette non si ripetono, una nuova sì', async () => {
  const { wt, t, p } = await setup();
  const W1 = host();
  await W1.h.promptCheckpoints(p);
  message(wt, 'detto', 'trying', { state: 'failed', error: 'x' });
  await W1.h.promptCheckpoints(p);
  assert.strictEqual(W1.warned().length, 1);
  CPH.append(wt, { id: 'vecchio', prompt: 1, label: 'vecchio', state: 'failed', error: 'y', at: Date.now() - 120000 });
  const W2 = host(); // una finestra nuova legge tutto il registro
  await W2.h.promptCheckpoints(p);
  assert.strictEqual(W2.warned().length, 0, JSON.stringify(W2.posted));
  message(wt, 'nuovo', 'trying', { state: 'failed', error: 'z' });
  await W2.h.promptCheckpoints(p);
  assert.strictEqual(W2.warned().length, 1);
});

test('Codex: nessun invio annotato (non ha l\'aggancio del messaggio)', async () => {
  const { wt, t } = await setup();
  const H = host();
  H.h.noteSent({ ...t, engine: 'codex' });
  assert.ok(!fs.existsSync(CPH.logFile(wt)));
  H.h.noteSent(t);
  assert.match(fs.readFileSync(CPH.logFile(wt), 'utf8'), /"said":true/);
});

// Rotazione del registro (0.18.3): oltre LOG_MAX cp-hook.jsonl passa a cp-hook.jsonl.old e ricomincia. Prima il lettore
// ripartiva da 0 nel file nuovo e perdeva le righe del vecchio non ancora lette (un fallimento non detto).
const pad = (wt, bytes) => { const f = CPH.logFile(wt), line = JSON.stringify({ pad: 'x'.repeat(200) }) + '\n'; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, line.repeat(Math.ceil(bytes / line.length))); };
const logSize = wt => { try { return fs.statSync(CPH.logFile(wt)).size; } catch { return 0; } };
test('rotazione del registro: le righe del file vecchio non ancora lette non si perdono', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p); // prima lettura
  pad(wt, CPH.LOG_MAX - 1200);
  await H.h.promptCheckpoints(p); // letto fin qui
  // un messaggio scritto a mano, aggancio fallito: righe ancora nel file vecchio
  message(wt, 'Primo', 'trying', { state: 'failed', error: 'primo guasto' });
  assert.ok(logSize(wt) < CPH.LOG_MAX);
  pad(wt, 1500); // il file vecchio supera il limite
  // un secondo messaggio: la sua prima riga fa ruotare il registro
  message(wt, 'Secondo', 'trying', { state: 'failed', error: 'secondo guasto' });
  assert.ok(fs.existsSync(CPH.logFile(wt) + '.old'), 'ruotato');
  assert.ok(logSize(wt) < 2000);
  await H.h.promptCheckpoints(p);
  const w = H.warned().map(m => m.text);
  assert.ok(w.some(x => /primo guasto/.test(x)), 'il fallimento rimasto nel file vecchio si dice: ' + JSON.stringify(w));
  assert.ok(w.some(x => /secondo guasto/.test(x)));
  assert.strictEqual(w.length, 2, 'una volta sola ciascuno');
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'il giro dopo non li ripete');
});

test('rotazione con due finestre: un fallimento già detto da una non si ripete nell\'altra', async () => {
  const { wt, t, p } = await setup();
  const H1 = host(), H2 = host();
  await H1.h.promptCheckpoints(p); await H2.h.promptCheckpoints(p);
  pad(wt, CPH.LOG_MAX - 1200);
  await H1.h.promptCheckpoints(p); await H2.h.promptCheckpoints(p);
  message(wt, 'Uno', 'trying', { state: 'failed', error: 'guasto' });
  await H1.h.promptCheckpoints(p); // la prima finestra lo dice e lo segna { handled }
  assert.strictEqual(H1.warned().length, 1);
  pad(wt, 1500);
  CPH.append(wt, { said: false, at: Date.now() }); // una riga qualunque: il registro ruota
  assert.ok(fs.existsSync(CPH.logFile(wt) + '.old'));
  await H2.h.promptCheckpoints(p);
  assert.strictEqual(H2.warned().length, 0, 'l\'altra finestra trova il segno anche nel file vecchio');
});

test('esito arrivato dopo il «tempo scaduto»: non si prende la copertura del messaggio del pannello che segue', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // un messaggio a mano il cui aggancio è fermo da più del suo tempo
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'Lento' }));
  const prompt = fs.statSync(pf(wt)).mtimeMs;
  CPH.append(wt, { id: 'lento', prompt, label: 'Lento', state: 'trying', at: Date.now() - 25000 });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'tempo scaduto: detto');
  // poi un messaggio dal pannello (il suo punto c'è) e, in ritardo, l'esito del messaggio lento
  await H.h.checkpointBefore(t, 'say', 'Dal pannello');
  H.h.noteSent(t);
  CPH.append(wt, { id: 'lento', prompt, label: 'Lento', state: 'created', n: 9, at: Date.now() });
  message(wt, 'Dal pannello', 'trying', { state: 'failed', error: 'lucchetto' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'il messaggio del pannello resta coperto: nessun falso avviso ' + JSON.stringify(H.warned()));
});

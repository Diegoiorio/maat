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

const SID = 'sessione-test-0000';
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
  // la sessione: l'aggancio di Claude Code riceve sempre session_id, e il pannello la conosce dall'avvio
  const t = { ...t0, st: 'run', engine: 'claude', sessionId: SID };
  return { repo, wt: t.worktree, t, p: { repo, tasks: [t] } };
}
function host() {
  const posted = [], lines = [];
  const h = TLH.create({ vscode: { window: {} }, post: m => posted.push(m), busy: x => x, alive: () => null, out: { appendLine: l => lines.push(l) }, findTask: () => ({}), baseScheme: 'x', UserError: A.UserError });
  const warned = () => posted.filter(m => m.type === 'toast' && /non si è salvato/.test(m.text));
  return { h, posted, lines, warned };
}
const pf = wt => path.join(wt, '.maat', 'studio', 'prompt.json');
// quello che fa l'aggancio UserPromptSubmit per un messaggio: prompt.json, poi l'esito (una o più righe con lo stesso id).
// Come lib/cp-hook.js main: la riga «trying» porta l'impronta del testo ricevuto (h) e la sessione (sid), se c'è.
let seq = 0;
// la sessione è quella della task; { sid: 'altra' } in fondo la cambia, { sid: '' } la toglie
function message(wt, text, ...states) {
  const sid = states.length && typeof states[states.length - 1] === 'object' && states[states.length - 1].sid !== undefined ? states.pop().sid : SID;
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: text, ...(sid ? { session_id: sid } : {}) }));
  const m = Date.now() + (++seq); fs.utimesSync(pf(wt), m / 1000, m / 1000);
  const prompt = fs.statSync(pf(wt)).mtimeMs, id = `r${seq}`;
  for (const s of states) CPH.record(wt, { id, prompt, label: text, ...(typeof s === 'string' ? { state: s } : s), ...(s === 'trying' ? { h: CPH.promptHash(text), ...(sid ? { sid } : {}) } : {}) });
  return { id, prompt };
}
// l'invio del pannello come in extension.js: il punto prima del turno, poi la riga nel terminale
const say = async (H, t, text) => { await H.h.checkpointBefore(t, 'say', text); H.h.noteSent(t, text); };
const treeNow = wt => require('../lib/git').contentTree(wt);
const lates = async (wt, t) => (await CP.list(wt, t.id)).filter(c => c.reason === 'late');

test('il caso riprodotto: messaggio dal pannello, poi entro 30 s uno nel terminale con l\'aggancio fallito → avviso e punto «late»', async () => {
  const { wt, t, p, repo } = await setup();
  const H = host();
  // il pannello: il punto prima del turno, l'invio, l'aggancio di quel messaggio che riesce
  await H.h.checkpointBefore(t, 'say', 'Aggiungi il coupon');
  await say(H, t, 'Aggiungi il coupon');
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
  await say(H, t, 'Aggiungi il coupon');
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
  await say(H, t, 'uno');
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
  await say(H, { ...t, engine: 'codex' }, 'ciao');
  assert.ok(!fs.existsSync(CPH.logFile(wt)));
  await say(H, t, 'Un testo riservato');
  const log = fs.readFileSync(CPH.logFile(wt), 'utf8');
  assert.match(log, /"said":true/);
  assert.ok(!/riservato/.test(log), 'del messaggio solo l\'impronta, mai il testo');
});

// Rotazione del registro (0.18.4): oltre LOG_MAX cp-hook.jsonl passa a cp-hook.jsonl.old e ricomincia. Prima il lettore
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
  await say(H, t, 'Dal pannello');
  CPH.append(wt, { id: 'lento', prompt, label: 'Lento', state: 'created', n: 9, at: Date.now() });
  message(wt, 'Dal pannello', 'trying', { state: 'failed', error: 'lucchetto' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'il messaggio del pannello resta coperto: nessun falso avviso ' + JSON.stringify(H.warned()));
});

// Invii del pannello mai arrivati (0.18.5). Prima un invio copriva il primo esito dell'aggancio che lo seguiva, qualunque
// fosse il messaggio: una riga rimasta nel campo (o cancellata, o il terminale chiuso prima dell'Invio) copriva il
// messaggio diverso scritto poi a mano, e il suo punto fallito spariva — nessun avviso, nessuna riga nella cronologia,
// nessun punto tardivo. Ora l'invio copre solo il messaggio con la stessa impronta del testo e la stessa sessione.
test('invio del pannello rimasto nel campo o annullato, poi un messaggio a mano con il punto fallito: avviso e punto tardivo', async () => {
  const { wt, t, p, repo } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // il pannello salva il punto e scrive la riga, ma Claude non la riceve (resta nel campo, o l'utente la cancella)
  await H.h.checkpointBefore(t, 'say', 'Aggiungi il coupon');
  await say(H, t, 'Aggiungi il coupon');
  // l'utente scrive a mano un'altra cosa; l'aggancio del suo punto fallisce
  put(wt, 'a.js', 'cambiato a mano\n');
  message(wt, 'Lascia stare, correggi il totale', 'trying', { state: 'failed', error: 'disco pieno' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'il fallimento non è coperto dall\'invio che non è arrivato');
  assert.match(H.warned()[0].text, /disco pieno/);
  assert.strictEqual((await lates(wt, t)).length, 1, 'il punto tardivo');
  const ev = await require('../lib/studio').readEvents(repo);
  assert.ok(ev.some(e => e.type === 'checkpoint'), 'nella cronologia');
  // il terminale chiuso prima dell'Invio: l'invio è annotato, nessun aggancio arriva; il messaggio a mano dopo si valuta da sé
  await say(H, t, 'Poi aggiorna i test');
  message(wt, 'aggiorna i test', 'trying', { state: 'failed', error: 'secondo' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2);
});

test('messaggi uguali di fila dal pannello: uno per esito; un terzo uguale scritto a mano si valuta da sé', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'continua'); await say(H, t, '  continua \n'); // gli spazi non contano
  message(wt, 'continua', 'trying', { state: 'failed', error: 'a' });
  message(wt, 'continua', 'trying', { state: 'failed', error: 'b' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0, 'ricevuti davvero, i loro punti c\'erano: nessun avviso');
  assert.strictEqual(H.lines.filter(l => /veniva dal pannello/.test(l)).length, 2);
  message(wt, 'continua', 'trying', { state: 'failed', error: 'c' });
  await H.h.promptCheckpoints(p);
  assert.deepStrictEqual(H.warned().map(m => /\(c\)/.test(m.text)), [true], 'un solo avviso, per il terzo');
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'niente doppioni ai giri dopo');
});

test('correlazione: sessione diversa, invio senza impronta (versione di prima), aggancio che non risponde', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // stesso testo, ma l'invio era per un'altra sessione: non è lo stesso messaggio
  await say(H, { ...t, sessionId: 'sessione-aaaa-1111' }, 'rifai la build');
  message(wt, 'rifai la build', 'trying', { state: 'failed', error: 'x1' }, { sid: 'sessione-bbbb-2222' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
  // stessa sessione: coperto
  await say(H, { ...t, sessionId: 'sessione-bbbb-2222' }, 'rifai la build');
  message(wt, 'rifai la build', 'trying', { state: 'failed', error: 'x2' }, { sid: 'sessione-bbbb-2222' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
  // un invio annotato da una versione di prima (senza impronta) non copre niente: meglio un avviso in più
  CPH.append(wt, { said: true, at: Date.now(), pid: process.pid });
  message(wt, 'qualcosa', 'trying', { state: 'failed', error: 'x3' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2);
  // l'aggancio non risponde (prompt.json senza esito): coperto solo se è il messaggio inviato dal pannello
  // (l'invio annotato come lo scrive noteSent, ma 26 s fa: prima del messaggio, come nella realtà)
  CPH.append(wt, { said: true, at: Date.now() - 21000, pid: process.pid, h: CPH.promptHash('messaggio senza esito'), sid: SID, tree: await treeNow(wt) });
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'messaggio senza esito', session_id: SID }));
  let old = (Date.now() - 20500) / 1000; fs.utimesSync(pf(wt), old, old);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'il messaggio del pannello: coperto');
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'un altro, a mano', session_id: SID }));
  old = (Date.now() - 20200) / 1000; fs.utimesSync(pf(wt), old, old);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 3, 'uno diverso: avviso');
  assert.match(H.warned()[2].text, /non ha risposto/);
});

test('aggancio vero (lib/cp-hook.js): impronta del testo ricevuto e sessione nella riga «trying»', async () => {
  const { wt, t } = await setup();
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'Un segreto: 1234', session_id: 'sessione-cccc-3333' }));
  execFileSync(process.execPath, [path.join(__dirname, '..', 'lib', 'cp-hook.js')], { env: { ...process.env, MAAT_STUDIO_WT: wt, MAAT_STUDIO_TASK: t.id } });
  const rows = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse);
  const tr = rows.find(r => r.state === 'trying');
  assert.strictEqual(tr.h, CPH.promptHash('Un segreto: 1234'));
  assert.strictEqual(tr.sid, 'sessione-cccc-3333');
  assert.ok(rows.some(r => r.state === 'created' || r.state === 'same'), JSON.stringify(rows));
});

// Protocollo di risoluzione (audit esterno, sezione 8): i criteri del punto prima del messaggio, uno per test.
// Ognuno fallisce sul codice di 0.18.5 (ba02cf5).

test('impronta: messaggi diversi solo negli spazi interni o nel rientro non sono lo stesso messaggio', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'porta il limite a  10');
  message(wt, 'porta il limite a 10', 'trying', { state: 'failed', error: 's1' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'due spazi e uno: testi diversi, il fallimento non è coperto');
  await say(H, t, 'if x:\n    y = 1');
  message(wt, 'if x:\ny = 1', 'trying', { state: 'failed', error: 's2' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'rientro diverso: testi diversi');
  // varianti che restano lo stesso messaggio: a capo di Windows e spazi ai bordi
  await say(H, t, ' riga uno\r\nriga due \n');
  message(wt, 'riga uno\nriga due', 'trying', { state: 'failed', error: 's3' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'stesso testo: coperto');
  assert.notStrictEqual(CPH.promptHash('a  b'), CPH.promptHash('a b'));
  assert.strictEqual(CPH.promptHash('a\r\nb'), CPH.promptHash('a\nb'));
});

test('sessione mancante da una parte: non è la prova che sia lo stesso messaggio', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, { ...t, sessionId: null }, 'rifai la build');
  message(wt, 'rifai la build', 'trying', { state: 'failed', error: 'm1' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'invio senza sessione');
  await say(H, t, 'rifai la build');
  message(wt, 'rifai la build', 'trying', { state: 'failed', error: 'm2' }, { sid: '' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'aggancio senza sessione');
  await say(H, t, 'rifai la build');
  message(wt, 'rifai la build', 'trying', { state: 'failed', error: 'm3' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'tutte e due note e uguali: coperto');
});

test('invio annullato, poi un altro turno, poi lo stesso testo scritto a mano: l\'invio vecchio non lo copre', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'ok'); // scritto nel terminale, ma l'utente lo cancella prima dell'Invio
  message(wt, 'controlla i log', 'trying', { state: 'same', n: 1 }); // un altro turno, riuscito
  await H.h.promptCheckpoints(p);
  message(wt, 'ok', 'trying', { state: 'failed', error: 'dopo un altro turno' }); // «ok» scritto a mano
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'il turno nel mezzo ha chiuso l\'invio vecchio');
  // variante: tutto nello stesso giro di lettura
  await say(H, t, 'va bene');
  message(wt, 'altro', 'trying', { state: 'created', n: 2 });
  message(wt, 'va bene', 'trying', { state: 'failed', error: 'stesso giro' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2);
  // e un invio arrivato davvero, seguito dal suo esito, resta coperto
  await say(H, t, 'procedi');
  message(wt, 'procedi', 'trying', { state: 'failed', error: 'coperto' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2);
});

test('messaggio in coda da tempo: il punto del pannello è vecchio e non copre le modifiche nel mezzo', async () => {
  const { wt, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // l'invio di 30 s fa, rimasto in coda mentre l'agente lavorava; il suo aggancio arriva ora e fallisce
  CPH.append(wt, { said: true, at: Date.now() - 30000, pid: process.pid, h: CPH.promptHash('poi i test'), sid: SID, tree: await treeNow(wt) });
  message(wt, 'poi i test', 'trying', { state: 'failed', error: 'in coda' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'il punto di 30 s fa non è il punto prima di questo turno');
  // un invio di pochi secondi fa, invece, è il punto giusto
  CPH.append(wt, { said: true, at: Date.now() - 3000, pid: process.pid, h: CPH.promptHash('subito'), sid: SID, tree: await treeNow(wt) });
  message(wt, 'subito', 'trying', { state: 'failed', error: 'appena' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

// aggancio di una versione di prima (nessun cp-hook.jsonl): un punto creato dopo il messaggio, per altro motivo o
// a turno già avviato, contiene già le modifiche dell'agente e non prova lo stato di prima
async function legacy(reason, afterMs) {
  const { wt, t, p } = await setup();
  const H = host();
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'vecchio aggancio', session_id: SID }));
  const m = Date.now() - 30000; fs.utimesSync(pf(wt), m / 1000, m / 1000);
  const mt = fs.statSync(pf(wt)).mtimeMs;
  put(wt, 'a.js', 'già cambiato dall\'agente\n');
  const r = await CP.create(wt, t.id, { reason, label: 'x' });
  // l'ora scritta nel punto: mtime + afterMs
  const ref = r.checkpoint.ref;
  const body = execFileSync('git', ['cat-file', 'commit', ref], { cwd: wt, encoding: 'utf8' }).replace(/Maat-At: \d+/, `Maat-At: ${Math.round(mt + afterMs)}`);
  const c = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: wt, input: body, encoding: 'utf8' }).trim();
  sh(wt, 'update-ref', ref, c);
  assert.strictEqual((await CP.list(wt, t.id))[0].at, Math.round(mt + afterMs));
  await H.h.promptCheckpoints(p);
  return H.warned().length;
}
test('aggancio di prima: un punto nato dopo il messaggio non prova lo stato di prima', async () => {
  assert.strictEqual(await legacy('manual', 1000), 1, 'motivo diverso da «prompt»');
  assert.strictEqual(await legacy('prompt', 25000), 1, 'motivo giusto ma 25 s dopo: il turno era già avviato');
  assert.strictEqual(await legacy('prompt', 1000), 0, 'l\'aggancio di prima, nato con il messaggio: c\'è');
});

test('messaggio del pannello in coda mentre l\'agente lavora: se la cartella è cambiata dopo il punto del pannello, il punto non copre', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // l'agente è a metà turno: il pannello salva il suo punto e scrive la riga, che resta in coda
  await say(H, t, 'poi aggiorna il README');
  // l'agente modifica un file (con uno strumento riuscito o fallito, o un processo in background) e finisce il turno;
  // poi il messaggio in coda parte e l'aggancio fallisce
  put(wt, 'a.js', 'cambiato dall\'agente dopo l\'invio\n');
  message(wt, 'poi aggiorna il README', 'trying', { state: 'failed', error: 'in coda' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'il punto del pannello è di prima della modifica: avviso e punto tardivo');
  // nessuna modifica fra il punto e l'aggancio: il punto del pannello è lo stato di prima, coperto
  await say(H, t, 'ora i test');
  message(wt, 'ora i test', 'trying', { state: 'failed', error: 'subito' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
  // anche un file non tracciato (creato da un processo dell'agente) conta
  await say(H, t, 'e la build');
  put(wt, 'dist/out.js', 'generato\n');
  message(wt, 'e la build', 'trying', { state: 'failed', error: 'build' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2);
  // l'aggancio non risponde: coperto solo se la cartella è ancora quella del punto del pannello
  const noHook = async (text, worked, ago) => { // ago: ore diverse, due prompt.json nello stesso millisecondo sembrerebbero uno
    CPH.append(wt, { said: true, at: Date.now() - 21000, pid: process.pid, h: CPH.promptHash(text), sid: SID, tree: await treeNow(wt) });
    if (worked) put(wt, 'a.js', `cambiato: ${text}\n`);
    put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: text, session_id: SID }));
    const old = (Date.now() - ago) / 1000; fs.utimesSync(pf(wt), old, old);
    await H.h.promptCheckpoints(p);
  };
  await noHook('senza esito, fermo', false, 20800);
  assert.strictEqual(H.warned().length, 2, 'cartella invariata: coperto');
  await noHook('senza esito, al lavoro', true, 20300);
  assert.strictEqual(H.warned().length, 3);
  assert.match(H.warned()[2].text, /non ha risposto/);
  // un invio senza il suo punto (scelto «Procedi senza punto»): non copre
  H.h.noteSent(t, 'senza punto');
  message(wt, 'senza punto', 'trying', { state: 'failed', error: 'nessun punto' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 4);
});

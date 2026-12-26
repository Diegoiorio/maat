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
// Il contenuto della cartella come lib/git.js contentTree, ma sincrono: l'aggancio simulato lo registra nel momento
// del messaggio, prima del turno, come lib/cp-hook.js (un test più sotto controlla che i due coincidano).
function treeSync(wt) {
  const tmp = path.join(os.tmpdir(), `maat-studio-test-indice-${process.pid}-${++seq}`);
  try {
    try { const idx = path.resolve(wt, sh(wt, 'rev-parse', '--git-path', 'index')); fs.copyFileSync(idx, tmp); const s = fs.statSync(idx); fs.utimesSync(tmp, s.atime, s.mtime); } catch { /* senza indice */ }
    const env = { ...process.env, GIT_INDEX_FILE: tmp };
    execFileSync('git', ['add', '-A', '--ignore-errors', '--', '.', ':(exclude).maat'], { cwd: wt, env, stdio: 'ignore' });
    execFileSync('git', ['rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', '.maat'], { cwd: wt, env, stdio: 'ignore' });
    return execFileSync('git', ['write-tree'], { cwd: wt, env, encoding: 'utf8' }).trim();
  } finally { try { fs.unlinkSync(tmp); } catch { /* già tolto */ } }
}
// la sessione è quella della task; { sid: 'altra' } in fondo la cambia, { sid: '' } la toglie. Gli esiti (non
// «trying») portano il contenuto visto adesso, come l'aggancio vero; { tree: '' } in un esito lo toglie (versione di
// prima, o aggancio che non è riuscito a calcolarlo).
function message(wt, text, ...states) {
  const sid = states.length && typeof states[states.length - 1] === 'object' && states[states.length - 1].sid !== undefined ? states.pop().sid : SID;
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: text, ...(sid ? { session_id: sid } : {}) }));
  const m = Date.now() + (++seq); fs.utimesSync(pf(wt), m / 1000, m / 1000);
  const prompt = fs.statSync(pf(wt)).mtimeMs, id = `r${seq}`;
  const tree = states.some(s => typeof s === 'object') ? treeSync(wt) : '';
  for (const s of states) {
    // come l'aggancio di 0.18.8: il contenuto preso al fallimento, con proof: 'fail'
    const o = typeof s === 'string' ? { state: s } : { ...(s.tree === undefined ? { tree, proof: 'fail' } : {}), ...s };
    if (o.tree === '') { delete o.tree; delete o.proof; }
    CPH.record(wt, { id, prompt, label: text, ...o, ...(s === 'trying' ? { h: CPH.promptHash(text), ...(sid ? { sid } : {}) } : {}) });
  }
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
  // l'aggancio non risponde (prompt.json senza esito): anche il messaggio inviato dal pannello avvisa (0.18.7). Senza
  // l'esito non c'è il contenuto visto prima del turno, e la cartella di adesso non lo prova (STUDIO-01)
  // (l'invio annotato come lo scrive noteSent, ma 21 s fa: prima del messaggio, come nella realtà)
  CPH.append(wt, { said: true, at: Date.now() - 21000, pid: process.pid, h: CPH.promptHash('messaggio senza esito'), sid: SID, tree: await treeNow(wt) });
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'messaggio senza esito', session_id: SID }));
  let old = (Date.now() - 20500) / 1000; fs.utimesSync(pf(wt), old, old);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 3, 'il messaggio del pannello, senza prova: avviso');
  assert.match(H.warned()[2].text, /non ha risposto/);
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'un altro, a mano', session_id: SID }));
  old = (Date.now() - 20200) / 1000; fs.utimesSync(pf(wt), old, old);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 4, 'uno diverso: avviso');
  assert.match(H.warned()[3].text, /non ha risposto/);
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
  // l'aggancio non risponde: avviso anche con la cartella uguale al punto del pannello (0.18.7, STUDIO-01: lo stato di
  // adesso non prova quello prima del turno)
  const noHook = async (text, worked, ago) => { // ago: ore diverse, due prompt.json nello stesso millisecondo sembrerebbero uno
    CPH.append(wt, { said: true, at: Date.now() - 21000, pid: process.pid, h: CPH.promptHash(text), sid: SID, tree: await treeNow(wt) });
    if (worked) put(wt, 'a.js', `cambiato: ${text}\n`);
    put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: text, session_id: SID }));
    const old = (Date.now() - ago) / 1000; fs.utimesSync(pf(wt), old, old);
    await H.h.promptCheckpoints(p);
  };
  await noHook('senza esito, fermo', false, 20800);
  assert.strictEqual(H.warned().length, 3, 'cartella invariata, ma nessuna prova dello stato prima del turno: avviso');
  await noHook('senza esito, al lavoro', true, 20300);
  assert.strictEqual(H.warned().length, 4);
  assert.match(H.warned()[3].text, /non ha risposto/);
  // un invio senza il suo punto (scelto «Procedi senza punto»): non copre
  H.h.noteSent(t, 'senza punto');
  message(wt, 'senza punto', 'trying', { state: 'failed', error: 'nessun punto' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 5);
});

// Consolidamento per la beta (audit indipendente su 0.18.6). STUDIO-01: lo stato visto dopo l'inizio del turno non
// prova lo stato di prima. STUDIO-02: un fallimento non si perde se il registro è bloccato.
test('checkpoint: lo stato successivo non prova lo stato precedente', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  const old = fs.readFileSync(path.join(wt, 'a.js'), 'utf8');
  await say(H, t, 'continua');
  put(wt, 'a.js', 'lavoro manuale non salvato\n');
  message(wt, 'continua', 'trying', { state: 'failed', error: 'checkpoint failed' });
  // L'agente ha già sovrascritto le modifiche.
  put(wt, 'a.js', old);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

test('checkpoint: avviso dopo il rilascio del lucchetto', async () => {
  const { wt, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  message(wt, 'manuale', 'trying', { state: 'failed', error: 'checkpoint failed' });
  const lock = CPH.logFile(wt) + '.lock';
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'audit-held', at: Date.now() }));
  try {
    await H.h.promptCheckpoints(p);
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

// Varianti di STUDIO-01 e STUDIO-02 (0.18.7).
test('aiuto dei test: il contenuto sincrono coincide con lib/git.js contentTree (anche file nuovi e .maat)', async () => {
  const { wt } = await setup();
  assert.strictEqual(treeSync(wt), await treeNow(wt));
  put(wt, 'nuovo/b.js', 'b\n'); put(wt, 'a.js', 'cambiato\n'); put(wt, '.maat/studio/x.json', '{}');
  assert.strictEqual(treeSync(wt), await treeNow(wt));
});

test('STUDIO-01: la copertura si decide sul contenuto visto dall\'aggancio prima del turno, non dopo', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  // l'agente rilavora i file dopo l'aggancio: il punto del pannello resta lo stato di prima, coperto
  await say(H, t, 'uno');
  message(wt, 'uno', 'trying', { state: 'failed', error: 'e1' });
  put(wt, 'a.js', 'riscritto dall\'agente nel turno\n');
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0, 'aggancio con prova uguale al punto del pannello: coperto');
  // modifica a mano fra il punto del pannello e il messaggio: avviso anche se l'agente rimette il contenuto
  const before = fs.readFileSync(path.join(wt, 'a.js'), 'utf8');
  await say(H, t, 'due');
  put(wt, 'a.js', 'a mano nel mezzo\n');
  message(wt, 'due', 'trying', { state: 'failed', error: 'e2' });
  put(wt, 'a.js', before);
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'A → B → A');
  // esito senza prova (aggancio di prima, o contenuto non calcolato): avviso anche con la cartella invariata
  await say(H, t, 'tre');
  message(wt, 'tre', 'trying', { state: 'failed', error: 'e3', tree: '' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 2, 'nessuna prova: avviso');
  // invio annullato (riga mai arrivata), poi lo stesso testo scritto a mano con lo stesso contenuto: coperto solo
  // per il primo esito; il secondo uguale a mano si valuta da sé
  await say(H, t, 'quattro');
  message(wt, 'quattro', 'trying', { state: 'failed', error: 'e4' });
  message(wt, 'quattro', 'trying', { state: 'failed', error: 'e5' });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 3, 'un invio, un esito coperto; il doppione a mano avvisa');
});

// 0.18.8: un aggancio fermato non ha un esito, quindi nessuna prova conclusiva: avviso anche se una riga «trying» di
// 0.18.7 porta un contenuto (fra quel calcolo e la fine dell'aggancio i file possono essere cambiati)
test('STUDIO-01: aggancio fermato dopo aver registrato il contenuto, o prima', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  const stop = async (text, tree) => {
    const { id, prompt } = message(wt, text, 'trying');
    if (tree !== undefined) CPH.append(wt, { id, prompt, state: 'trying', tree, at: Date.now() });
    // tutto 25 s fa (invio e «trying», nello stesso ordine): «trying» più vecchio del tempo dell'aggancio. Le ore hanno
    // sempre 13 cifre: le righe già lette restano dove sono
    const rows = fs.readFileSync(CPH.logFile(wt), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
    fs.writeFileSync(CPH.logFile(wt), rows.map(r => JSON.stringify(r.at ? { ...r, at: r.at - 25000 } : r) + '\n').join(''));
    await H.h.promptCheckpoints(p);
  };
  await say(H, t, 'fermo con prova');
  await stop('fermo con prova', await treeNow(wt));
  assert.strictEqual(H.warned().length, 1, 'contenuto di una riga «trying», senza esito: avviso');
  await say(H, t, 'fermo senza prova');
  await stop('fermo senza prova');
  assert.strictEqual(H.warned().length, 2, 'fermato prima di calcolare il contenuto: avviso');
  await say(H, t, 'fermo, cartella cambiata');
  put(wt, 'a.js', 'a mano\n');
  await stop('fermo, cartella cambiata', await treeNow(wt));
  assert.strictEqual(H.warned().length, 3, 'prova diversa dal punto del pannello: avviso');
});

test('STUDIO-01, aggancio vero: il contenuto visto prima del turno è nel registro, anche quando il punto fallisce', async () => {
  const M = require('../lib/model');
  const { wt, t } = await setup();
  put(wt, 'a.js', 'prima del turno\n');
  const want = await treeNow(wt);
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'vai', session_id: SID }));
  const run = extra => execFileSync(process.execPath, [path.join(__dirname, '..', 'lib', 'cp-hook.js')], { env: { ...process.env, MAAT_STUDIO_WT: wt, MAAT_STUDIO_TASK: t.id, ...extra } });
  // il lucchetto dei punti tenuto da un'altra finestra: il punto non si salva
  const c = await M.claimBusy(wt, `cp-${t.id}`, 'test');
  assert.ok(c.ok);
  try { run({ MAAT_STUDIO_CP_LOCK_MS: '300' }); } finally { c.release(); }
  let rows = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse);
  const failed = rows.find(r => r.state === 'failed');
  assert.ok(failed, JSON.stringify(rows));
  assert.strictEqual(failed.tree, want, 'lucchetto scaduto: il contenuto preso al momento del fallimento');
  // riuscito: il punto salvato ha proprio quel contenuto (0.18.8: le righe di successo non portano il contenuto, la prova
  // serve solo per un fallimento)
  run({});
  rows = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(rows.some(r => r.state === 'created'), JSON.stringify(rows));
  assert.strictEqual((await CP.list(wt, t.id))[0].tree, want);
});

test('STUDIO-02: registro bloccato o non scrivibile: avviso e punto subito, segno nel registro ai giri dopo', async () => {
  const S = require('../lib/studio');
  const { wt, t, p } = await setup();
  const A1 = host(), A2 = host();
  await A1.h.promptCheckpoints(p); await A2.h.promptCheckpoints(p);
  // lucchetto occupato in due finestre: tutte e due avvisano (un doppione, nessuna perdita) e salvano il punto tardivo
  message(wt, 'bloccato', 'trying', { state: 'failed', error: 'x' });
  const lock = CPH.logFile(wt) + '.lock';
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'test', at: Date.now() }));
  const t0 = Date.now();
  try { await A1.h.promptCheckpoints(p); await A2.h.promptCheckpoints(p); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
  assert.ok(Date.now() - t0 < 6000, 'attesa breve del lucchetto');
  assert.strictEqual(A1.warned().length, 1); assert.strictEqual(A2.warned().length, 1);
  assert.ok((await lates(wt, t)).length >= 1);
  // lucchetto libero: il segno si scrive al giro dopo, e una terza finestra non riavvisa
  await A1.h.promptCheckpoints(p);
  assert.match(fs.readFileSync(CPH.logFile(wt), 'utf8'), /"handled":"r\d+"/);
  const A3 = host(); await A3.h.promptCheckpoints(p);
  assert.strictEqual(A3.warned().length, 0);
  // errore di scrittura (non il lucchetto): avviso lo stesso
  const orig = CPH.append;
  CPH.append = (w, o, x) => { if (o && o.handled) throw new Error('disco pieno'); return orig(w, o, x); };
  try {
    message(wt, 'disco', 'trying', { state: 'failed', error: 'y' });
    await A1.h.promptCheckpoints(p);
    assert.strictEqual(A1.warned().length, 2);
    assert.ok(A1.lines.some(l => /disco pieno/.test(l)));
    // i ritentativi sono limitati: dopo 5 giri si smette, con una riga
    for (let i = 0; i < 6; i++) await A1.h.promptCheckpoints(p);
    assert.strictEqual(A1.warned().length, 2, 'nessun avviso ripetuto');
  } finally { CPH.append = orig; }
  assert.ok(S); // il modulo dei lucchetti resta quello vero
});

test('STUDIO-02: punto tardivo che non si salva: riprovato ai giri dopo, entro un limite', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  const orig = CP.create;
  let fail = true;
  CP.create = (w, id, o) => (fail && o && o.reason === 'late') ? Promise.reject(new Error('lucchetto dei punti')) : orig(w, id, o);
  try {
    message(wt, 'tardivo', 'trying', { state: 'failed', error: 'z' });
    await H.h.promptCheckpoints(p);
    assert.strictEqual(H.warned().length, 1);
    assert.strictEqual((await lates(wt, t)).length, 0);
    fail = false;
    await H.h.promptCheckpoints(p);
    assert.strictEqual((await lates(wt, t)).length, 1, 'riprovato e salvato');
    // sempre in errore: al più 5 tentativi, poi una riga
    fail = true;
    message(wt, 'tardivo 2', 'trying', { state: 'failed', error: 'z2' });
    for (let i = 0; i < 8; i++) await H.h.promptCheckpoints(p);
    assert.ok(H.lines.some(l => /dopo 5 tentativi/.test(l)), H.lines.join('\n'));
  } finally { CP.create = orig; }
});

test('STUDIO-02: VS Code riavviato prima di segnare l\'evento nel registro: si riavvisa, non si perde', async () => {
  const { wt, p } = await setup();
  const A = host();
  await A.h.promptCheckpoints(p);
  message(wt, 'riavvio', 'trying', { state: 'failed', error: 'r' });
  const lock = CPH.logFile(wt) + '.lock';
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'test', at: Date.now() }));
  try { await A.h.promptCheckpoints(p); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
  assert.strictEqual(A.warned().length, 1);
  const B = host(); await B.h.promptCheckpoints(p); // la finestra riaperta, entro un minuto
  assert.strictEqual(B.warned().length, 1, 'un doppione invece di una perdita');
});

// Revisione indipendente di 0.18.7 (D1): il contenuto si prende sotto il lucchetto dei punti, non prima dell'attesa.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hookChild = (wt, t, lockMs) => {
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'lib', 'cp-hook.js')], { env: { ...process.env, MAAT_STUDIO_WT: wt, MAAT_STUDIO_TASK: t.id, MAAT_STUDIO_CP_LOCK_MS: String(lockMs) }, stdio: 'ignore' });
  return new Promise(r => child.on('exit', r));
};
test('STUDIO-01, aggancio vero: il punto «prompt» ha il contenuto di quando il lucchetto si libera', async () => {
  const M = require('../lib/model');
  const { wt, t } = await setup();
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'vai', session_id: SID }));
  const c = await M.claimBusy(wt, `cp-${t.id}`, 'altra finestra'); // per esempio sta tornando a un punto
  assert.ok(c.ok);
  const done = hookChild(wt, t, 8000);
  await sleep(1500);
  put(wt, 'a.js', 'contenuto ripristinato dall\'altra finestra\n');
  const atTurnStart = await treeNow(wt);
  c.release();
  await done;
  const rows = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse);
  const outcome = rows.find(r => r.state === 'created' || r.state === 'same');
  assert.ok(outcome, JSON.stringify(rows));
  assert.strictEqual((await CP.list(wt, t.id)).find(x => x.n === outcome.n).tree, atTurnStart);
});

test('STUDIO-01, aggancio vero: lucchetto scaduto e file salvati durante l\'attesa: avviso', async () => {
  const M = require('../lib/model');
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai'); // punto del pannello A
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'vai', session_id: SID }));
  const c = await M.claimBusy(wt, `cp-${t.id}`, 'altra finestra');
  const done = hookChild(wt, t, 2500);
  await sleep(1200);
  put(wt, 'a.js', 'B salvato dall\'editor mentre l\'aggancio aspetta\n'); // prima che Claude legga il messaggio
  await done; c.release();
  put(wt, 'a.js', 'lavoro dell\'agente\n');
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'lo stato di inizio turno (B) non è nel punto del pannello');
});

test('STUDIO-02: i ritentativi del segno nel registro sono contati e finiscono con una riga', async () => {
  const { wt, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  const orig = CPH.append;
  let tries = 0;
  CPH.append = (w, o, x) => { if (o && o.handled) { tries++; throw new Error('disco pieno'); } return orig(w, o, x); };
  try {
    message(wt, 'disco', 'trying', { state: 'failed', error: 'y' });
    for (let i = 0; i < 10; i++) await H.h.promptCheckpoints(p);
  } finally { CPH.append = orig; }
  assert.strictEqual(H.warned().length, 1);
  assert.strictEqual(tries, 6, 'un tentativo e 5 ritentativi');
  assert.strictEqual(H.lines.filter(l => /registro non scritto/.test(l)).length, 2, 'la riga del primo errore e quella della resa');
});

// 0.18.8 (audit dopo 0.18.7). STUDIO-01: la prova vale solo se presa al momento del fallimento. STUDIO-02: il segno
// definitivo si scrive solo a lavoro finito; un evento interrotto si riprende alla riapertura.
// L'aggancio vero (lib/cp-hook.js main) nel processo del test, con git che fallisce dove serve.
async function hookHere(wt, t, text, { onUpdateRef, treeFailsAfter, promptAgeMs } = {}) {
  const G = require('../lib/git');
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: text, session_id: SID }));
  if (promptAgeMs) { const at = new Date(Date.now() - promptAgeMs); fs.utimesSync(path.join(wt, '.maat/studio/prompt.json'), at, at); }
  const env = { WT: process.env.MAAT_STUDIO_WT, TASK: process.env.MAAT_STUDIO_TASK, LOCK: process.env.MAAT_STUDIO_CP_LOCK_MS };
  const origGit = G.git, origTree = G.contentTree;
  let trees = 0;
  process.env.MAAT_STUDIO_WT = wt; process.env.MAAT_STUDIO_TASK = t.id; process.env.MAAT_STUDIO_CP_LOCK_MS = '2000';
  // l'elenco dei punti non si legge (allowFail: vuoto, quindi niente «same») e update-ref fallisce: il punto si tenta
  // davvero, dopo aver calcolato il contenuto, e non si salva
  if (onUpdateRef) G.git = async (cwd, args, o) => (args[0] === 'update-ref' ? (onUpdateRef(), { code: 1, stdout: '', stderr: 'errore simulato' }) : args[0] === 'for-each-ref' ? { code: 1, stdout: '', stderr: 'simulato' } : origGit(cwd, args, o));
  if (treeFailsAfter !== undefined) G.contentTree = async w => { if (++trees > treeFailsAfter) throw new Error('git non risponde'); return origTree(w); };
  try { await CPH.main(); } catch { /* l'esito è nel registro */ } finally {
    G.git = origGit; G.contentTree = origTree;
    for (const [k, v] of [['MAAT_STUDIO_WT', env.WT], ['MAAT_STUDIO_TASK', env.TASK], ['MAAT_STUDIO_CP_LOCK_MS', env.LOCK]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('STUDIO-01: punto A, contenuto A, file passati a B, punto fallito in update-ref: avviso', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai'); // punto del pannello A
  await hookHere(wt, t, 'vai', { onUpdateRef: () => put(wt, 'a.js', 'B: cambiato da un altro processo\n') });
  const rows = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(rows.some(r => r.state === 'failed'), JSON.stringify(rows));
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1, 'B non è nel punto del pannello');
});

test('STUDIO-01: punto fallito senza modifiche, prova presa al fallimento uguale al punto del pannello: nessun avviso', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai');
  await hookHere(wt, t, 'vai', { onUpdateRef: () => {} });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 0);
});

test('STUDIO-01: il contenuto non si ricalcola al fallimento: avviso (nessun valore di prima riusato)', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai');
  await hookHere(wt, t, 'vai', { onUpdateRef: () => {}, treeFailsAfter: 1 });
  const failed = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse).find(r => r.state === 'failed');
  assert.ok(failed && !failed.tree, JSON.stringify(failed));
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

// riapertura dopo più di un minuto: tutte le righe del registro spostate indietro
const ageLog = (wt, ms) => {
  const rows = fs.readFileSync(CPH.logFile(wt), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  fs.writeFileSync(CPH.logFile(wt), rows.map(r => JSON.stringify(r.at ? { ...r, at: r.at - ms } : r) + '\n').join(''));
};
test('STUDIO-02: interrotto dopo il segno e prima dell\'avviso: alla riapertura avviso e punto tardivo', async () => {
  const { wt, t, p } = await setup();
  const A = host();
  await A.h.promptCheckpoints(p);
  message(wt, 'crash', 'trying', { state: 'failed', error: 'x' });
  const crashing = TLH.create({ vscode: { window: {} }, post: () => { throw new Error('estensione interrotta'); }, busy: x => x, alive: () => null, out: { appendLine: () => {} }, findTask: () => ({}), baseScheme: 'x', UserError: A.UserError });
  await crashing.promptCheckpoints(p).catch(() => {});
  ageLog(wt, 120000);
  const B = host(); await B.h.promptCheckpoints(p);
  assert.strictEqual(B.warned().length, 1, 'l\'evento non è perso');
  assert.strictEqual((await lates(wt, t)).length, 1);
  const C = host(); await C.h.promptCheckpoints(p);
  assert.strictEqual(C.warned().length, 0, 'completato: non si rielabora');
});

test('STUDIO-02: interrotto dopo l\'avviso e prima del punto tardivo: alla riapertura il punto si fa', async () => {
  const { wt, t, p } = await setup();
  const A = host();
  await A.h.promptCheckpoints(p);
  const orig = CP.create;
  CP.create = (w, id, o) => (o && o.reason === 'late') ? Promise.reject(new Error('estensione interrotta')) : orig(w, id, o);
  try {
    message(wt, 'crash', 'trying', { state: 'failed', error: 'x' });
    await A.h.promptCheckpoints(p); // avviso; il punto tardivo non c'è e A si chiude prima di riprovare
  } finally { CP.create = orig; }
  assert.strictEqual(A.warned().length, 1);
  assert.strictEqual((await lates(wt, t)).length, 0);
  ageLog(wt, 120000);
  const B = host(); await B.h.promptCheckpoints(p);
  assert.strictEqual((await lates(wt, t)).length, 1, 'ripreso alla riapertura');
  const C = host(); await C.h.promptCheckpoints(p);
  assert.strictEqual(C.warned().length, 0);
});

test('STUDIO-02: punto tardivo fallito per sempre: detto esplicitamente, poi l\'evento è chiuso', async () => {
  const { wt, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  const orig = CP.create;
  CP.create = (w, id, o) => (o && o.reason === 'late') ? Promise.reject(new Error('lucchetto dei punti')) : orig(w, id, o);
  try {
    message(wt, 'mai', 'trying', { state: 'failed', error: 'x' });
    for (let i = 0; i < 8; i++) await H.h.promptCheckpoints(p);
  } finally { CP.create = orig; }
  assert.ok(H.posted.some(m => m.type === 'toast' && /tardivo non salvato/.test(m.text)), 'il fallimento del punto tardivo si vede');
  assert.match(fs.readFileSync(CPH.logFile(wt), 'utf8'), /"handled":"r\d+"/, 'evento chiuso');
  ageLog(wt, 120000);
  const B = host(); await B.h.promptCheckpoints(p);
  assert.strictEqual(B.warned().length, 0);
});

test('STUDIO-02: lucchetto dei punti occupato: il pannello non resta fermo a lungo', async () => {
  const M = require('../lib/model');
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  message(wt, 'lucchetto', 'trying', { state: 'failed', error: 'x' });
  const c = await M.claimBusy(wt, `cp-${t.id}`, 'altra finestra');
  const t0 = Date.now();
  try { await H.h.promptCheckpoints(p); await H.h.promptCheckpoints(p); } finally { c.release(); }
  assert.ok(Date.now() - t0 < 10000, `${Date.now() - t0} ms`);
  assert.strictEqual(H.warned().length, 1);
  await H.h.promptCheckpoints(p);
  assert.strictEqual((await lates(wt, t)).length, 1, 'salvato quando il lucchetto si libera');
});

// Revisione indipendente di 0.18.8.
test('STUDIO-01: una riga «failed» di un aggancio 0.18.7 (contenuto senza proof) non è una prova', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai'); // punto A
  const A = await treeNow(wt);
  const { id, prompt } = message(wt, 'vai', 'trying');
  CPH.append(wt, { id, prompt, state: 'trying', tree: A, at: Date.now() }); // 0.18.7: preso prima di update-ref
  put(wt, 'a.js', 'B\n');
  CPH.append(wt, { id, prompt, state: 'failed', error: 'update-ref', tree: A, at: Date.now() });
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

test('STUDIO-01, aggancio vero: oltre il tempo della prova il contenuto non si registra', async () => {
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai');
  process.env.MAAT_STUDIO_CP_PROOF_MS = '1';
  try { await hookHere(wt, t, 'vai', { onUpdateRef: () => {} }); } finally { delete process.env.MAAT_STUDIO_CP_PROOF_MS; }
  const failed = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse).find(r => r.state === 'failed');
  assert.ok(failed && !failed.tree && !failed.proof, JSON.stringify(failed));
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

test('STUDIO-01, aggancio vero: il tempo della prova si conta da quando lo script ha scritto il messaggio, non dall\'avvio di node', async () => {
  // su una macchina lenta node parte secondi dopo lo script: 14 s dopo la scrittura di prompt.json Claude Code può già
  // aver lasciato partire il turno, anche se node è al lavoro da poco
  const { wt, t, p } = await setup();
  const H = host();
  await H.h.promptCheckpoints(p);
  await say(H, t, 'vai');
  await hookHere(wt, t, 'vai', { onUpdateRef: () => {}, promptAgeMs: 14000 });
  const failed = fs.readFileSync(CPH.logFile(wt), 'utf8').trim().split('\n').map(JSON.parse).find(r => r.state === 'failed');
  assert.ok(failed && !failed.tree && !failed.proof, JSON.stringify(failed));
  await H.h.promptCheckpoints(p);
  assert.strictEqual(H.warned().length, 1);
});

test('STUDIO-02: due finestre che leggono insieme: un avviso solo, la seconda aspetta la prima', async () => {
  const { wt, t, p } = await setup();
  const A = host(), B = host();
  await A.h.promptCheckpoints(p); await B.h.promptCheckpoints(p);
  const orig = CP.create;
  let busy = true;
  CP.create = (w, id, o) => (busy && o && o.reason === 'late') ? Promise.reject(new Error('lucchetto dei punti')) : orig(w, id, o);
  try {
    message(wt, 'insieme', 'trying', { state: 'failed', error: 'x' });
    await A.h.promptCheckpoints(p); // A avvisa, il punto tardivo aspetta
    await B.h.promptCheckpoints(p); // B vede A al lavoro: aspetta
    await B.h.promptCheckpoints(p);
    busy = false;
    await A.h.promptCheckpoints(p); // A salva il punto e chiude
    await B.h.promptCheckpoints(p);
  } finally { CP.create = orig; }
  assert.strictEqual(A.warned().length + B.warned().length, 1);
  assert.strictEqual((await lates(wt, t)).length, 1);
});

test('STUDIO-02: la finestra che gestiva l\'evento è morta: l\'altra lo riprende', async () => {
  const { wt, t, p } = await setup();
  const B = host();
  await B.h.promptCheckpoints(p);
  const { id } = message(wt, 'orfano', 'trying', { state: 'failed', error: 'x' });
  CPH.append(wt, { started: id, at: Date.now(), pid: 2147483646, w: 'altra' }); // processo che non c'è
  await B.h.promptCheckpoints(p);
  assert.strictEqual(B.warned().length, 1);
  assert.strictEqual((await lates(wt, t)).length, 1);
});

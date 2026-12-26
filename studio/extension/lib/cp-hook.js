'use strict';
// Il punto di ripristino di un messaggio scritto a mano nel terminale di Claude Code, salvato dall'aggancio
// UserPromptSubmit PRIMA che Claude legga il messaggio (Claude Code aspetta che l'aggancio finisca). Lo lancia lo script
// degli agganci (extension.js, nativeHooks) con il programma di VS Code in modalità node (ELECTRON_RUN_AS_NODE=1):
// niente node da installare. Solo git, nessun modello. Ambiente: MAAT_STUDIO_WT (worktree), MAAT_STUDIO_TASK (task);
// il testo del messaggio è in .maat/studio/prompt.json, già scritto dallo script. Non blocca mai il messaggio.
// L'esito va in .maat/studio/cp-hook.json (l'ultimo) e, una riga per evento, in .maat/studio/cp-hook.jsonl, che si
// allunga soltanto: due messaggi fra due controlli del pannello non si coprono a vicenda. Ogni esecuzione ha un id:
// { id, prompt (mtime di prompt.json), label, state: trying | created | same | failed, at, n?, error?, tree? } (tree: il
// contenuto della cartella al momento del fallimento, solo nella riga «failed»). Nello stesso
// registro il pannello scrive { said } quando consegna lui un messaggio al terminale e { handled: id } quando ha già
// avvisato di un punto mancante (lib/timeline-host.js). «trying» si scrive prima di cominciare: se Claude Code ferma l'aggancio allo scadere dei 15 s, resta
// quello, e il pannello sa che il turno non ha un punto di prima (lib/timeline-host.js) invece di crederlo salvato.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOG_MAX = 256 * 1024; // oltre, il registro passa a cp-hook.jsonl.old e ricomincia
const logFile = wt => path.join(wt, '.maat', 'studio', 'cp-hook.jsonl');
// Una riga in fondo al registro. Mai attraverso un collegamento (lib/studio.js, guardMeta). Righe brevi: con O_APPEND
// la scrittura di una riga non si mescola con quella di un altro processo.
// La rotazione (cp-hook.jsonl → .old) sotto lo stesso lucchetto di report (lib/timeline-host.js): l'aggancio e il
// pannello che scrivono insieme non ruotano due volte (la seconda coprirebbe il .old non ancora letto). rotate: false
// per chi tiene già il lucchetto; occupato: si ruota alla riga dopo, il file supera di poco il limite.
function append(wt, obj, { rotate = true } = {}) {
  const S = require('./studio');
  const f = logFile(wt);
  S.guardMeta(f);
  let size = 0; try { size = fs.lstatSync(f).size; } catch { /* non c'è ancora */ }
  if (rotate && size > LOG_MAX) {
    try { S.withFileLock(`${f}.lock`, () => { try { if (fs.lstatSync(f).size > LOG_MAX) { S.guardMeta(`${f}.old`); fs.renameSync(f, `${f}.old`); } } catch { /* sparito */ } }, { waitMs: 1500 }); } catch { /* occupato */ }
  }
  S.appendMeta(f, JSON.stringify(obj) + '\n'); // niente collegamenti né hardlink (lib/studio.js)
}
// L'impronta di un messaggio (0.18.5): 16 caratteri di sha256 del testo con gli spazi normalizzati. Serve solo ad
// accoppiare un invio del pannello con il messaggio che Claude Code ha davvero ricevuto; il testo non va nel registro.
// L'impronta del testo: solo gli a capo di Windows e gli spazi ai bordi non contano. Gli spazi interni e i rientri sì:
// «a  10» e «a 10» sono due messaggi (prima diventavano uno, e un invio copriva il messaggio diverso).
const promptHash = text => crypto.createHash('sha256').update(String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim()).digest('hex').slice(0, 16);
const sessionOf = s => /^[\w-]{8,80}$/.test(String(s || '')) ? String(s) : '';
function record(wt, rec) {
  const full = { ...rec, at: Date.now() };
  try { require('./studio').writeMeta(path.join(wt, '.maat', 'studio', 'cp-hook.json'), JSON.stringify(full)); } catch { /* niente (anche .maat collegato fuori): il pannello lo vedrà come mancante */ }
  try { append(wt, full); } catch { /* idem */ }
}

async function main() {
  const wt = process.env.MAAT_STUDIO_WT, id = process.env.MAAT_STUDIO_TASK;
  if (!wt || !/^[\w-]{1,80}$/.test(String(id || '')) || !fs.existsSync(wt)) return; // bozze («d:…») e altro: niente punto
  const pf = path.join(wt, '.maat', 'studio', 'prompt.json');
  let label = '', prompt = 0, sid = '';
  try { prompt = fs.statSync(pf).mtimeMs; const j = JSON.parse(fs.readFileSync(pf, 'utf8')); label = String(j.prompt || ''); sid = sessionOf(j.session_id); } catch { /* senza etichetta */ }
  // il tempo si conta da quando lo script ha scritto prompt.json (subito prima di avviare node, che può partire secondi dopo)
  const run = crypto.randomBytes(6).toString('hex'), t0 = Math.min(Date.now(), prompt || Date.now());
  const short = label.replace(/\s+/g, ' ').trim().slice(0, 120);
  // h e sid: quale messaggio è arrivato, e a quale sessione (lib/timeline-host.js, cover)
  record(wt, { id: run, prompt, label: short, state: 'trying', h: promptHash(label), ...(sid ? { sid } : {}) });
  // l'aggancio ha 15 secondi: un ritorno a un punto in un'altra finestra si aspetta al più 10
  if (!process.env.MAAT_STUDIO_CP_LOCK_MS) process.env.MAAT_STUDIO_CP_LOCK_MS = '10000';
  try {
    const r = await require('./checkpoints').create(wt, id, { reason: 'prompt', label: label.replace(/\s+/g, ' ').trim() });
    record(wt, { id: run, prompt, state: r.created ? 'created' : 'same', n: r.checkpoint && r.checkpoint.n });
  } catch (e) {
    // Il punto non c'è. La sola prova dello stato prima del turno è il contenuto della cartella ADESSO, al fallimento:
    // l'aggancio è ancora in corso e Claude non ha letto il messaggio (Claude Code aspetta l'aggancio). Il pannello lo
    // confronta con il punto che ha salvato lui (lib/timeline-host.js): uguali, il turno è protetto. Si ricalcola sempre:
    // un contenuto preso prima (in attesa del lucchetto, prima di update-ref) non sa cosa è cambiato dopo (0.18.7); se
    // non si riesce, niente prova e il pannello avvisa. Solo entro PROOF_MS dall'inizio: Claude Code ferma l'aggancio a
    // 15 s, e un processo rimasto vivo oltre scriverebbe uno stato visto a turno già cominciato. proof: 'fail' dice che
    // il contenuto è stato preso al fallimento (le righe «failed» di 0.18.7, di un terminale ancora aperto con quella
    // versione, avevano un contenuto preso prima: il pannello non le accetta come prova).
    let tree = '';
    const PROOF_MS = Number(process.env.MAAT_STUDIO_CP_PROOF_MS || 13000);
    if (Date.now() - t0 < PROOF_MS) { try { tree = await require('./git').contentTree(wt); } catch { /* senza prova: il pannello avvisa */ } }
    if (Date.now() - t0 >= PROOF_MS) tree = '';
    record(wt, { id: run, prompt, state: 'failed', error: String((e && e.message) || e).slice(0, 300), ...(tree ? { tree, proof: 'fail' } : {}) });
    throw e;
  }
}

if (require.main === module) {
  main().catch(e => { try { process.stderr.write(`Maat Studio: punto di ripristino non salvato: ${e.message}\n`); } catch { /* niente */ } })
    .finally(() => process.exit(0));
}

module.exports = { main, record, append, logFile, LOG_MAX, promptHash, sessionOf };

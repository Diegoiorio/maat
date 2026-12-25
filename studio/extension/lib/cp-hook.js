'use strict';
// Il punto di ripristino di un messaggio scritto a mano nel terminale di Claude Code, salvato dall'aggancio
// UserPromptSubmit PRIMA che Claude legga il messaggio (Claude Code aspetta che l'aggancio finisca). Lo lancia lo script
// degli agganci (extension.js, nativeHooks) con il programma di VS Code in modalità node (ELECTRON_RUN_AS_NODE=1):
// niente node da installare. Solo git, nessun modello. Ambiente: MAAT_STUDIO_WT (worktree), MAAT_STUDIO_TASK (task);
// il testo del messaggio è in .maat/studio/prompt.json, già scritto dallo script. Non blocca mai il messaggio.
// L'esito va in .maat/studio/cp-hook.json: { prompt (mtime di prompt.json), state: trying | created | same | failed,
// at, n?, error? }. «trying» si scrive prima di cominciare: se Claude Code ferma l'aggancio allo scadere dei 15 s, resta
// quello, e il pannello sa che il turno non ha un punto di prima (lib/timeline-host.js) invece di crederlo salvato.
const fs = require('fs');
const path = require('path');

function record(wt, rec) {
  const f = path.join(wt, '.maat', 'studio', 'cp-hook.json');
  try { const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ ...rec, at: Date.now() })); fs.renameSync(tmp, f); } catch { /* niente: il pannello lo vedrà come mancante */ }
}

async function main() {
  const wt = process.env.MAAT_STUDIO_WT, id = process.env.MAAT_STUDIO_TASK;
  if (!wt || !/^[\w-]{1,80}$/.test(String(id || '')) || !fs.existsSync(wt)) return; // bozze («d:…») e altro: niente punto
  const pf = path.join(wt, '.maat', 'studio', 'prompt.json');
  let label = '', prompt = 0;
  try { prompt = fs.statSync(pf).mtimeMs; label = String(JSON.parse(fs.readFileSync(pf, 'utf8')).prompt || ''); } catch { /* senza etichetta */ }
  record(wt, { prompt, state: 'trying' });
  // l'aggancio ha 15 secondi: un ritorno a un punto in un'altra finestra si aspetta al più 10
  if (!process.env.MAAT_STUDIO_CP_LOCK_MS) process.env.MAAT_STUDIO_CP_LOCK_MS = '10000';
  try {
    const r = await require('./checkpoints').create(wt, id, { reason: 'prompt', label: label.replace(/\s+/g, ' ').trim() });
    record(wt, { prompt, state: r.created ? 'created' : 'same', n: r.checkpoint && r.checkpoint.n });
  } catch (e) {
    record(wt, { prompt, state: 'failed', error: String((e && e.message) || e).slice(0, 300) });
    throw e;
  }
}

if (require.main === module) {
  main().catch(e => { try { process.stderr.write(`Maat Studio: punto di ripristino non salvato: ${e.message}\n`); } catch { /* niente */ } })
    .finally(() => process.exit(0));
}

module.exports = { main, record };

'use strict';
// Il punto di ripristino di un messaggio scritto a mano nel terminale di Claude Code, salvato dall'aggancio
// UserPromptSubmit PRIMA che Claude legga il messaggio (Claude Code aspetta che l'aggancio finisca). Lo lancia lo script
// degli agganci (extension.js, nativeHooks) con il programma di VS Code in modalità node (ELECTRON_RUN_AS_NODE=1):
// niente node da installare. Solo git, nessun modello. Ambiente: MAAT_STUDIO_WT (worktree), MAAT_STUDIO_TASK (task);
// il testo del messaggio è in .maat/studio/prompt.json, già scritto dallo script. Non blocca mai il messaggio: se il
// punto non si salva esce lo stesso (il pannello ci riprova al giro dopo, come prima).
const fs = require('fs');
const path = require('path');

async function main() {
  const wt = process.env.MAAT_STUDIO_WT, id = process.env.MAAT_STUDIO_TASK;
  if (!wt || !/^[\w-]{1,80}$/.test(String(id || '')) || !fs.existsSync(wt)) return; // bozze («d:…») e altro: niente punto
  let label = '';
  try { label = String(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'prompt.json'), 'utf8')).prompt || ''); } catch { /* senza etichetta */ }
  // l'aggancio ha 15 secondi: un ritorno a un punto in un'altra finestra si aspetta al più 10
  if (!process.env.MAAT_STUDIO_CP_LOCK_MS) process.env.MAAT_STUDIO_CP_LOCK_MS = '10000';
  await require('./checkpoints').create(wt, id, { reason: 'prompt', label: label.replace(/\s+/g, ' ').trim() });
}

if (require.main === module) {
  main().catch(e => { try { process.stderr.write(`Maat Studio: punto di ripristino non salvato: ${e.message}\n`); } catch { /* niente */ } })
    .finally(() => process.exit(0));
}

module.exports = { main };

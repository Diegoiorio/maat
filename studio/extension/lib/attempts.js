'use strict';
// Due tentativi a confronto: i file in cui due proposte della stessa richiesta differiscono fra loro, letti dalle due
// cartelle di lavoro così come sono adesso (anche le modifiche non ancora in un commit). Solo letture, per i test.
const fs = require('fs');
const path = require('path');

const read = (wt, file) => { try { return fs.readFileSync(path.join(wt, ...file.split('/'))); } catch { return null; } };

// a, b: { worktree, files: [{ file, planned? }] } (le task del modello). Si guardano i file cambiati da almeno una delle
// due rispetto al ramo principale: altrove sono uguali per costruzione. Ritorna [{ file, inA, inB }], in ordine di nome,
// solo per i file con contenuto diverso (o presenti da una parte sola).
function filesBetween(a, b) {
  const names = new Set();
  for (const t of [a, b]) for (const f of (t && t.files) || []) if (f && f.file && !f.planned && !String(f.file).startsWith('.maat/')) names.add(f.file);
  const out = [];
  for (const file of [...names].sort((x, y) => x.localeCompare(y))) {
    const ca = read(a.worktree, file), cb = read(b.worktree, file);
    if (ca === null && cb === null) continue;
    if (ca !== null && cb !== null && ca.equals(cb)) continue;
    out.push({ file, inA: ca !== null, inB: cb !== null });
  }
  return out;
}

// Il numero della proposta (1, 2, …) nell'ordine di creazione, fra le task con la stessa radice.
function attemptNumber(tasks, t) {
  const root = t.altOf || t.id;
  return (tasks || []).filter(x => (x.altOf || x.id) === root).sort((x, y) => x.created - y.created).findIndex(x => x.id === t.id) + 1;
}

module.exports = { filesBetween, attemptNumber };

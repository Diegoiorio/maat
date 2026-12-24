'use strict';
// Dove stanno le cartelle: il progetto (la cartella principale) e la task (il suo worktree), da mostrare nel gestore di
// file del sistema (revealFileInOS di VS Code) o da copiare. Qui le parti senza vscode: l'etichetta che segue il
// sistema, la cartella giusta e l'errore quando non c'è più (lo riconosce lib/errors.js e propone come sistemarlo).
const fs = require('fs');
const { L } = require('../media/i18n');

// «Esplora file» su Windows, «Finder» su macOS; su Linux il gestore cambia da desktop a desktop: «la cartella».
function revealLabel(platform = process.platform) {
  if (platform === 'win32') return L('Mostra in Esplora file');
  if (platform === 'darwin') return L('Mostra nel Finder');
  return L('Mostra nella cartella');
}

// Il percorso: il worktree della task, se c'è una task; altrimenti la cartella del progetto. Niente controlli.
function pathOf(p, t) { return t ? (t.worktree || '') : ((p && p.repo) || ''); }

// La cartella da mostrare, che deve esistere: altrimenti un errore che dice quale manca.
function folderOf(p, t, exists = fs.existsSync) {
  const dir = pathOf(p, t);
  if (t && !t.worktree) throw new Error(L('La task non ha ancora un worktree.'));
  if (!dir || !exists(dir)) throw new Error(t ? L('La cartella della task non c\'è più.') : L('La cartella del progetto non c\'è più: {0}', dir));
  return dir;
}

// L'argomento dei comandi: un elemento dell'albero (repo, taskId), il contesto del menu del pannello (repo, task)
// o un oggetto { project, id }.
function argOf(arg) {
  if (!arg || typeof arg !== 'object') return null;
  const repo = arg.repo || arg.project || '';
  const task = arg.taskId || arg.task || arg.id || '';
  return repo ? { repo, task: task || null } : null;
}

module.exports = { revealLabel, pathOf, folderOf, argOf };

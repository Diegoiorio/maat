'use strict';
// Pubblicazione su DEV e in produzione: lo stato della cartella principale e le regole che decidono se si può partire.
// Le stesse per il comando (extension.js deployRun, prima e dopo la conferma) e per il pannello (lib/model.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const G = require('./git');
const S = require('./studio');
const { L } = require('../media/i18n');

// Lo stato della cartella principale che decide che cosa si pubblica: commit, ramo, file tracciati modificati o in stage
// (i non tracciati, come .env, no: il comando li usa ma non sono codice del commit) e un'impronta del loro contenuto,
// per accorgersi anche di una modifica a un file già modificato (mark: false, senza: al pannello basta il resto).
// dirty null = git non risponde.
async function deployTree(dir, { mark = true } = {}) {
  const head = (await G.out(dir, ['rev-parse', 'HEAD']).catch(() => '')).trim();
  const branch = await G.currentBranch(dir).catch(() => null);
  // --no-optional-locks: lo stato senza aggiornare l'indice, così non si contende index.lock con un'unione in corso
  const st = await G.git(dir, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=no'], { allowFail: true }).catch(() => null);
  const dirty = st && st.code === 0 ? st.stdout.split('\0').filter(Boolean) : null;
  const h = crypto.createHash('sha1');
  for (const line of mark ? dirty || [] : []) {
    h.update(line + '\0');
    try { h.update(fs.readFileSync(path.join(dir, line.slice(3)))); } catch { h.update('-'); }
  }
  return { head, branch, dirty, mark: h.digest('hex') };
}
const sameTree = (a, b) => !!(a.head && a.head === b.head && a.branch === b.branch && a.dirty && b.dirty && a.mark === b.mark);
function treeChange(a, b) {
  if (a.head !== b.head) return L('il commit è passato da {0} a {1}', a.head.slice(0, 8), (b.head || '?').slice(0, 8));
  if (a.branch !== b.branch) return L('il ramo è passato da «{0}» a «{1}»', a.branch, b.branch || '?');
  return L('sono cambiati i file modificati non in un commit');
}
// Perché questa pubblicazione non può partire, o '' se può: le stesse regole prima della conferma e dopo, sul disco.
function deployBlock(env, tree, dj, liveHere = false) {
  const short = tree.head.slice(0, 8);
  const cur = S.deployRecord(dj[env]);
  // «in corso» di questa stessa finestra ma senza un comando che gira qui: un resto (esito non scritto), non blocca
  if (cur && cur.state === 'running' && (!cur.mine || liveHere)) return L('C\'è già una pubblicazione {0} in corso (commit {1}, {2}): aspetta che finisca.', env === 'prod' ? L('in produzione') : L('su DEV'), cur.commit.slice(0, 8), cur.mine ? L('in questa finestra') : L('in un\'altra finestra'));
  if (env !== 'prod') return '';
  return prodCheck(tree, dj).why;
}
// Perché la produzione non può partire adesso (why, '' se può) e che cosa la sblocca (fix): 'commit' (file tracciati da
// salvare in un commit), 'wait' (DEV in corso), 'dev' (una pubblicazione su DEV nuova di questo commit, da una cartella
// pulita), '' (niente da qui). Le usano il comando, prima e dopo la conferma, e il pannello (lib/model.js), che così
// offre «Pubblica in produzione…» solo quando il comando partirebbe, e altrimenti «Ripubblica su DEV…» o il motivo.
function prodCheck(tree, dj) {
  const no = (why, fix) => ({ why, fix });
  const short = tree.head.slice(0, 8);
  if (tree.dirty.length) return no(L('Nella cartella principale ci sono {0} file tracciati modificati o in stage, non in un commit: la produzione parte solo da un commit pulito, perché il comando pubblicherebbe anche quelli. Fai il commit (o annulla le modifiche), pubblicalo su DEV, poi in produzione.', tree.dirty.length), 'commit');
  const dev = S.deployRecord(dj.dev);
  if (!dev) return no(L('Prima pubblica su DEV e controlla che vada: la produzione parte solo dopo un DEV riuscito sullo stesso commit.'), 'dev');
  if (dev.state === 'running') return no(L('Su DEV c\'è una pubblicazione in corso: aspetta che finisca e controllala, poi la produzione.'), 'wait');
  if (dev.commit !== tree.head) return no(L('In DEV c\'è il commit {0}, non {1} (quello di adesso): prima pubblica questo su DEV e controllalo, poi in produzione.', dev.commit.slice(0, 8), short), 'dev');
  if (dev.state !== 'ok') return no(L('L\'ultima pubblicazione su DEV di questo commit {0}: non so che cosa c\'è su DEV. Ripubblicalo su DEV e controllalo, poi la produzione.', deployStateText(dev)), 'dev');
  // un DEV registrato senza i controlli di adesso (versione precedente) o con la voce incompleta non prova niente
  if (!dev.checked) return no(dev.legacy
    ? L('Questo commit è andato su DEV con una versione precedente di Maat Studio, che non registrava se la cartella era pulita né se è rimasta ferma mentre il comando girava: non so che cosa c\'è su DEV. Ripubblicalo su DEV, poi la produzione.')
    : L('La registrazione della pubblicazione su DEV è incompleta o danneggiata: non so che cosa c\'è su DEV. Ripubblicalo su DEV, poi la produzione.'), 'dev');
  if (dev.dirty) return no(L('Questo commit è andato su DEV con {0} file modificati non in un commit: su DEV c\'è un codice diverso dal commit. Ripubblicalo su DEV da una cartella pulita, poi la produzione.', dev.dirty), 'dev');
  return no('', '');
}
// La cartella principale da cui non si può pubblicare niente: HEAD staccato o git che non risponde ('' se va).
function treeProblem(tree) {
  if (!tree.head || !tree.branch) return L('La cartella principale non è su un ramo (HEAD staccato): apri il ramo da pubblicare e riprova.');
  if (!tree.dirty) return L('Git non risponde nella cartella principale: non so che cosa pubblicherei, quindi non parto.');
  return '';
}
function deployStateText(r) {
  return r.state === 'interrupted' ? L('si è interrotta a metà (finestra chiusa o VS Code fermato): esito sconosciuto')
    : r.state === 'uncertain' ? (r.timedOut ? L('è stata fermata dopo un\'ora: esito incerto') : L('ha un esito incerto: la cartella principale è cambiata mentre il comando girava'))
    : r.state === 'failed' ? L('non è riuscita (codice {0})', r.code) : r.state === 'running' ? L('è in corso') : L('è riuscita');
}

module.exports = { deployTree, sameTree, treeChange, deployBlock, prodCheck, treeProblem, deployStateText };

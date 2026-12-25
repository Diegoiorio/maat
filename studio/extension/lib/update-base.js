'use strict';
// «Aggiorna dal main»: porta nel ramo di una task gli ultimi commit del ramo principale, con un'unione del ramo principale
// nel ramo della task, fatta nel worktree della task. La cartella principale non si tocca mai.
//
// Perché un'unione e non un rebase: il rebase riscrive i commit della task (hash nuovi). Romperebbe i commit già
// registrati (la cima unita, i punti di ripristino, le task nate dal ramo di questa) e il riconoscimento dell'unione di
// lib/actions.js, che cerca la cima esatta della task; e si ferma a ogni commit in conflitto, con tanti stati a metà.
// Un'unione aggiunge un commit solo, ha un solo punto in cui fermarsi e annullare, e la storia resta com'era.
//
// Prima di toccare qualcosa: l'unione si prova con git merge-tree sul contenuto della cartella (commit e modifiche non
// ancora in un commit). Se va in conflitto non si cambia niente: né file, né indice, né ramo.
// Le modifiche non ancora in un commit: non si mescolano all'unione. Si rifiuta con un messaggio chiaro, oppure (se chi
// chiama lo chiede: commitDirty) si salvano prima in un commit della task, come fa l'unione nel ramo principale.
const G = require('./git');
const M = require('./model');
const S = require('./studio');
const CP = require('./checkpoints');
const { L, LE } = require('../media/i18n');

const A = () => require('./actions'); // letto tardi: actions richiede checkpoints, che richiede actions
const userError = (msg, extra = {}) => Object.assign(new (A().UserError)(msg), extra);

async function mainWorktree(repo) { return (await G.worktrees(repo))[0].path; }

// I file in conflitto, una volta sola ciascuno.
const uniq = list => [...new Set((list || []).filter(Boolean))];

function busyText(key, c, title) {
  if (c.error) return L('Non riesco a segnare l\'operazione come in corso ({0}): non procedo.', c.error.message);
  if (key === 'merge' && A().deployBusyText(c)) return A().deployBusyText(c);
  if (key === 'merge') return L('È in corso un\'unione o un annullamento nel ramo principale: aspetta che finisca, poi riprova.');
  if (c.conflict && c.conflict.startsWith('test-')) return L('Sono in corso i test di «{0}»: aspetta che finiscano, poi riprova.', title);
  return L('«{0}» è occupata (unione, rimozione, aggiornamento o ritorno a un punto): aspetta che finisca, poi riprova.', title);
}

// Tiene il ramo principale («merge»: niente unioni né annullamenti intanto, il ramo principale non si muove) e la task
// («task-<id>»: niente test, unione o rimozione della task intanto) per tutto fn.
async function withLocks(repo, id, title, fn) {
  const main = await M.claimBusy(repo, 'merge', `aggiorna ${id}`);
  if (!main.ok) throw userError(busyText('merge', main, title));
  try {
    const own = await M.claimBusy(repo, `task-${id}`, 'aggiornamento');
    if (!own.ok) throw userError(busyText('task', own, title));
    try { return await fn(); } finally { own.release(); }
  } finally { main.release(); }
}

async function loadTask(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  if (!r) throw userError(L('La task non esiste più'));
  if (r.merged) throw userError(L('«{0}» è già unita: non c\'è niente da aggiornare.', r.title));
  if (!r.worktree || !require('fs').existsSync(r.worktree)) throw userError(L('La cartella della task non c\'è più.'));
  return { repo, reg, r };
}

// Il messaggio per l'agente quando l'aggiornamento va in conflitto: fa lui l'unione e risolve i conflitti. Una riga sola
// (nel terminale un a capo invierebbe il messaggio a metà).
function handoffMessage({ base, behind, files, conflicts }) {
  const list = uniq(files || conflicts);
  return `Aggiorna questo ramo con gli ultimi commit di ${base} (è avanti di ${behind} commit): prima salva in un commit le modifiche in corso, poi esegui git merge ${base} (un'unione, non un rebase). ` +
    (list.length ? `Ci saranno conflitti in: ${list.join(', ')}. ` : '') +
    'Risolvili tenendo il comportamento di entrambe le parti, completa l\'unione con un commit, poi rifai i test e dimmi com\'è andata.';
}

// Aggiorna la task dal ramo principale. working: il motivo per cui l'agente sta lavorando adesso (null se è fermo):
// con un motivo si rifiuta. commitDirty: con modifiche non ancora in un commit, le salva prima in un commit.
// Restituisce { upToDate } oppure { conflicts, behind, base } (niente è cambiato) oppure
// { commit, before, behind, base, checkpoint, committedDirty, fastForward }.
async function updateFromBase(repoIn, id, { working = null, commitDirty = false } = {}) {
  const { repo, r } = await loadTask(repoIn, id);
  if (working) throw userError(working);
  return withLocks(repo, id, r.title, async () => {
    const wt = r.worktree;
    const base = await A().baseFor(repo, r); // il ramo da cui la task è partita (e in cui si unirà)
    const cur = await G.currentBranch(wt);
    if (cur !== r.branch) throw userError(L('La cartella di «{0}» è sul ramo «{1}», non sul suo ramo «{2}»: non aggiorno niente.', r.title, cur || L('nessuno'), r.branch));
    const mid = await CP.midway(wt);
    if (mid) throw userError(L('Nel worktree c\'è un\'operazione di git a metà ({0}): finiscila o annullala, poi riprova.', mid));
    const behind = await G.behindCount(wt, base);
    if (!behind) return { upToDate: true, base, behind: 0 };
    const dirty = await A().isDirty(wt);
    if (dirty && !commitDirty) throw userError(L('«{0}» ha modifiche non ancora in un commit: non aggiorno, per non mescolarle con l\'unione. Salvale in un commit (posso farlo io), poi riprova.', r.title), { dirty: true });
    // la prova, senza toccare niente: il contenuto attuale della cartella unito con il ramo principale
    const snap = await M.snapshotCommit({ worktree: wt });
    const sim = await G.simulateMerge(wt, snap, `refs/heads/${base}`);
    if (!sim.clean) return { conflicts: uniq(sim.conflicts), behind, base };

    const before = await G.revParse(wt, 'HEAD');
    const tree0 = await G.contentTree(wt);
    const records0 = new Set(M.recordNames(wt));
    const cp = (await CP.create(wt, id, { reason: 'before-update', force: true, label: L('Prima dell\'aggiornamento da {0}', base) })).checkpoint;
    // rimette tutto com'era: unione annullata, commit delle modifiche tolto (le modifiche restano nella cartella)
    const undo = async () => {
      await G.git(wt, ['merge', '--abort'], { allowFail: true });
      if ((await G.revParse(wt, 'HEAD')) !== before) await G.git(wt, ['reset', '-q', '--mixed', before], { allowFail: true });
      return (await G.contentTree(wt).catch(() => null)) === tree0;
    };
    if (dirty) {
      await G.addAll(wt);
      const c = await G.git(wt, ['commit', '-q', '-m', L('Lavoro in corso di «{0}», salvato prima dell\'aggiornamento da {1}', r.title, base)], { allowFail: true });
      if (c.code !== 0) {
        const same = await undo();
        throw userError(L('Non riesco a salvare in un commit le modifiche di «{0}»: {1}. {2}', r.title, (c.stderr || c.stdout).trim().split('\n').pop(), same ? L('Non ho cambiato niente.') : L('Il punto di ripristino {0} ha i file di prima.', cp.n)));
      }
    }
    const run = await G.git(wt, ['merge', '--no-edit', '-m', L('Maat: aggiorna «{0}» da {1}', r.title, base), `refs/heads/${base}`], { allowFail: true, env: { GIT_MERGE_AUTOEDIT: 'no' } });
    if (run.code !== 0) {
      const u = await G.git(wt, ['diff', '--name-only', '--diff-filter=U', '-z'], { allowFail: true }); // -z: nomi così come sono
      const files = uniq(u.stdout.split('\0'));
      const same = await undo();
      if (files.length && same) return { conflicts: files, behind, base };
      throw userError(L('git non è riuscito ad aggiornare «{0}»: {1}. {2}', r.title, (run.stderr || run.stdout).trim().split('\n').pop(), same ? L('Ho rimesso tutto com\'era.') : L('Il punto di ripristino {0} ha i file di prima.', cp.n)));
    }
    const commit = await G.revParse(wt, 'HEAD');
    const parents = (await G.git(wt, ['rev-list', '--parents', '-n', '1', commit])).stdout.trim().split(/\s+/).slice(1);
    // i registri di Maat arrivati con il ramo principale sono di altre task: non vanno presi per quello di questa
    const arrived = M.recordNames(wt).filter(f => !records0.has(f));
    const reg = await M.loadRegistry(repo);
    const x = reg.tasks.find(y => y.id === id);
    if (x) {
      // (le task senza elenco, della 0.1, saltano già i registri del ramo principale: vedi collectProject)
      if (arrived.length && Array.isArray(x.preRecords)) x.preRecords = uniq([...x.preRecords, ...arrived]);
      x.lastUpdate = { at: Date.now(), base, behind, before, commit, checkpoint: cp.n, committedDirty: dirty };
      await saveAfter(repo, reg, r.title, commit);
    }
    await S.logEvent(repo, { type: 'updated', task: id, title: r.title, ...LE('Aggiornata da {0}: {1} commit portati dentro', base, behind) });
    return { commit, before, behind, base, checkpoint: cp.n, committedDirty: dirty, fastForward: parents.length < 2 };
  });
}

async function saveAfter(repo, reg, title, commit) {
  try { await M.saveRegistry(repo, reg); } catch (e) {
    if (e.code !== 'EMAATLOCK') throw e;
    throw userError(L('{0}: fatto in git (commit {1}), ma il registro di Maat Studio è bloccato da un\'altra finestra e non l\'ho annotato. Il pannello può mostrarla come prima: chiudi le altre finestre di VS Code su questo progetto e riprova l\'operazione, che lo annota.', L('Aggiornamento di «{0}»', title), String(commit).slice(0, 8)));
  }
}

// Annulla l'ultimo aggiornamento: il ramo torna alla cima di prima e i file al punto di ripristino preso prima
// dell'aggiornamento (con le modifiche che allora non erano in un commit). Solo se dopo non è cambiato niente.
async function undoUpdate(repoIn, id, { working = null } = {}) {
  const { repo, r } = await loadTask(repoIn, id);
  if (working) throw userError(working);
  const u = r.lastUpdate;
  if (!u || !u.commit || !u.before) throw userError(L('«{0}» non ha un aggiornamento da annullare.', r.title));
  await withLocks(repo, id, r.title, async () => {
    const wt = r.worktree;
    if ((await G.revParse(wt, 'HEAD')) !== u.commit) throw userError(L('Dopo l\'aggiornamento il ramo di «{0}» è andato avanti: non lo annullo. I file di prima sono nel punto di ripristino {1} (scheda Cronologia).', r.title, u.checkpoint));
    if (await A().isDirty(wt)) throw userError(L('Dopo l\'aggiornamento ci sono modifiche nuove in «{0}»: non lo annullo. I file di prima sono nel punto di ripristino {1} (scheda Cronologia).', r.title, u.checkpoint));
    const mid = await CP.midway(wt);
    if (mid) throw userError(L('Nel worktree c\'è un\'operazione di git a metà ({0}): finiscila o annullala, poi riprova.', mid));
    if (!(await CP.list(wt, id)).some(c => c.n === Number(u.checkpoint))) throw userError(L('Il punto di ripristino di prima dell\'aggiornamento di «{0}» non c\'è più: non lo annullo.', r.title));
    await G.git(wt, ['reset', '-q', '--mixed', u.before]);
  });
  // i file di prima: il ritorno al punto (prende da sé il lucchetto della task e salva un punto dello stato attuale).
  // Se non riesce (tutto o niente: i file restano quelli dell'aggiornamento), il ramo torna all'aggiornamento: mai la
  // cima di prima con i file dell'unione, che sembrerebbero modifiche nuove e non si potrebbe più annullare.
  let res;
  try { res = await CP.restore(repo, id, u.checkpoint); } catch (e) {
    if ((await G.revParse(r.worktree, 'HEAD').catch(() => null)) === u.before) await G.git(r.worktree, ['reset', '-q', '--mixed', u.commit], { allowFail: true });
    throw e;
  }
  const reg = await M.loadRegistry(repo);
  const x = reg.tasks.find(y => y.id === id);
  if (x) { delete x.lastUpdate; await M.saveRegistry(repo, reg); }
  await S.logEvent(repo, { type: 'updated', task: id, title: r.title, ...LE('Aggiornamento da {0} annullato', u.base) });
  return { exact: res.exact, before: u.before };
}

module.exports = { updateFromBase, undoUpdate, handoffMessage };

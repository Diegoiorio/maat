'use strict';
// «Prova insieme»: le task pronte unite in sequenza su commit temporanei (come farebbe l'unione vera, nello stesso
// ordine), il risultato in una cartella temporanea, i test lì. Il ramo principale e le cartelle delle task non si toccano.
// Trova le regressioni che nascono solo dall'unione, anche quando git non vede conflitti.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const G = require('./git');
const M = require('./model');
const S = require('./studio');

// Cartelle di dipendenze che i test si aspettano e che git non porta: si collegano da quella principale.
const DEP_DIRS = ['node_modules', '.venv', 'venv', 'vendor', '.tox'];

const combinedKey = S.combinedKey;

async function currentKey(repo, base, tasks) {
  const baseSha = await G.revParse(repo, base);
  const parts = [];
  for (const t of tasks) parts.push({ id: t.id, tree: await G.contentTree(t.worktree) });
  // il nome del ramo di destinazione fa parte dell'impronta: due rami sullo stesso commit non si scambiano la prova
  return { key: combinedKey(baseSha, parts, base), baseSha, parts };
}

// Le task unite in sequenza su commit temporanei, a partire da baseSha (un commit): { commit } o, al primo conflitto,
// { stoppedAt: { id, title }, conflicts }. Le cartelle delle task non si toccano: di ognuna un'istantanea
// (model.snapshotCommit, anche le modifiche non in un commit) o, con committed, solo il suo ultimo commit.
async function mergeSnapshots(repo, baseSha, tasks, { committed = false } = {}) {
  let cur = baseSha;
  for (const t of tasks) {
    const snap = committed ? await G.revParse(t.worktree, 'HEAD') : await M.snapshotCommit(t);
    const sim = await G.simulateMerge(repo, cur, snap);
    if (!sim.clean) return { stoppedAt: { id: t.id, title: t.title }, conflicts: sim.conflicts };
    cur = await G.tempCommit(repo, sim.tree, [cur, snap]);
  }
  return { commit: cur };
}

async function combineFile(repo) { return path.join(await S.home(repo), 'tests', 'insieme.json'); }
async function lastCombined(repo) { return S.readJson(await combineFile(repo), null); }

// tasks: nell'ordine di unione, con worktree. command: un comando, o le suite [{ name, command }] da eseguire tutte sul
// codice unito. Restituisce { ok, stoppedAt?, conflicts?, suites: [{ name, ok, code, ms, passed, failed, tail }], ...esito }.
// file: dove salvare l'esito (di solito tests/insieme.json; false = da nessuna parte): le prove di riferimento e
// d'integrazione dell'unione automatica (lib/attribution.js) non prendono il posto della prova insieme.
async function combineAndTest(repo, base, tasks, command, { onData, keep = false, file = null } = {}) {
  const dest = file === false ? null : file || await combineFile(repo);
  const suites = Array.isArray(command) ? command : [{ name: S.DEFAULT_SUITE, command }];
  command = suites.map(s => s.command).join(' ; ');
  const config = S.suitesKey(suites); // l'esito vale solo per queste suite, con questi comandi
  const { key, baseSha, parts } = await currentKey(repo, base, tasks);
  const m = await mergeSnapshots(repo, baseSha, tasks);
  if (m.stoppedAt) {
    const res = { ok: false, key, config, baseSha, at: Date.now(), tasks: tasks.map(x => ({ id: x.id, title: x.title })), stoppedAt: m.stoppedAt, conflicts: m.conflicts, command, tail: '', ms: 0 };
    if (dest) S.writeJson(dest, res);
    return res;
  }
  const cur = m.commit;
  const dir = path.join(os.tmpdir(), `maat-studio-insieme-${crypto.randomBytes(5).toString('hex')}`);
  await G.git(repo, ['worktree', 'add', '--detach', '-q', dir, cur]);
  let r;
  try {
    for (const d of DEP_DIRS) {
      const src = path.join(repo, d), dst = path.join(dir, d);
      if (fs.existsSync(src) && !fs.existsSync(dst)) { try { fs.symlinkSync(src, dst, process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* senza: i test diranno */ } }
    }
    const done = [];
    for (const s of suites) {
      if (suites.length > 1 && onData) onData(`\n── ${s.name}: ${s.command}\n`);
      const x = await S.runCommand(dir, s.command, { onData });
      done.push({ ...x, ...S.summarizeTests(x.tail), name: s.name });
    }
    if (done.length === 1) r = done[0];
    else {
      const sum = k => done.every(x => x[k] != null) ? done.reduce((n, x) => n + x[k], 0) : null;
      const bad = done.find(x => !x.ok);
      r = { ok: !bad, code: bad ? bad.code : 0, ms: done.reduce((n, x) => n + x.ms, 0), at: Date.now(), command, passed: sum('passed'), failed: sum('failed'), tail: done.map(x => `── ${x.name}\n${x.tail.slice(-3000)}`).join('\n') };
    }
    // i nomi dei falliti dalla stessa uscita da cui viene il loro numero, prima di tagliarla: la coda salvata da sola
    // potrebbe averne persi, e il confronto (lib/attribution.js) diventerebbe «incerto»
    const FX = require('./fix');
    r.suites = done.map(x => ({ name: x.name, ok: x.ok, code: x.code, ms: x.ms, passed: x.passed, failed: x.failed, names: x.ok ? [] : FX.failedTestNames(String(x.tail || ''), Infinity), tail: String(x.tail || '').slice(-6000) }));
  } finally {
    // il collegamento alle dipendenze si toglie prima, così la rimozione non tocca le cartelle vere
    for (const d of DEP_DIRS) { const dst = path.join(dir, d); try { if (fs.lstatSync(dst).isSymbolicLink()) fs.unlinkSync(dst); } catch { /* non c'era */ } }
    if (!keep) await G.git(repo, ['worktree', 'remove', '--force', dir], { allowFail: true });
  }
  const mergedTree = await G.out(repo, ['rev-parse', `${cur}^{tree}`]).catch(() => null);
  const res = { ...r, ...(suites.length === 1 ? S.summarizeTests(r.tail) : {}), tail: r.tail.slice(-6000), key, config, baseSha, merged: cur, mergedTree, tasks: tasks.map((x, i) => ({ id: x.id, title: x.title, tree: parts[i].tree })), dir: keep ? dir : undefined };
  if (dest) S.writeJson(dest, res);
  return res;
}

// Vale ancora la prova insieme per queste task? Solo se ramo principale (nome e commit), contenuto di ognuna e ordine
// sono gli stessi e, se si danno le suite (un comando o [{ name, command }], come per combineAndTest), anche quelle.
// Le prove salvate prima che si registrasse la configurazione non valgono più.
async function combinedState(repo, base, tasks, suites = null) {
  const last = await lastCombined(repo);
  if (!last) return { state: 'none', last: null };
  if (tasks.length < 2) return { state: 'none', last };
  const cfgOk = suites == null || last.config === S.suitesKey(Array.isArray(suites) ? suites : [{ name: S.DEFAULT_SUITE, command: suites }]);
  try { const { key } = await currentKey(repo, base, tasks); return { state: key === last.key && cfgOk ? 'fresh' : 'stale', why: key !== last.key ? 'code' : cfgOk ? null : 'config', last }; }
  catch { return { state: 'stale', why: 'code', last }; }
}

module.exports = { mergeSnapshots, combineAndTest, combinedState, lastCombined, combinedKey, DEP_DIRS };

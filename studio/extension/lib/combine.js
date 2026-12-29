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
// MAAT-03: le stesse dell'impronta dell'ambiente delle prove (lib/proofenv.js).
const PE = require('./proofenv');
const DEP_DIRS = PE.DEP_DIRS;
// La prova insieme vale al più quanto le altre prove salvate (lib/attribution.js).
const COMBINED_MAX_MS = 7 * 24 * 3600 * 1000;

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
  // MAAT-03: la prova insieme (tests/insieme.json) porta l'impronta dell'ambiente (dipendenze collegate dal repository,
  // strumenti), presa prima e dopo le suite; le prove di riferimento e d'integrazione la prendono in lib/attribution.js
  const ownEnv = !!dest && file == null;
  const env0 = ownEnv ? await PE.fingerprint(repo, { commands: suites.map(s => s.command) }) : null;
  // il pid nel nome: se la finestra si chiude a metà, la pulizia (cleanStale) sa che nessuno la usa più
  const dir = path.join(os.tmpdir(), `maat-studio-insieme-${process.pid}-${crypto.randomBytes(5).toString('hex')}`);
  active.add(path.normalize(dir));
  let r;
  try {
    await G.git(repo, ['worktree', 'add', '--detach', '-q', dir, cur]);
    for (const d of DEP_DIRS) {
      const src = path.join(repo, d), dst = path.join(dir, d);
      if (fs.existsSync(src) && !fs.existsSync(dst)) { try { fs.symlinkSync(src, dst, process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* senza: i test diranno */ } }
    }
    const done = [];
    for (const s of suites) {
      if (suites.length > 1 && onData) onData(`\n── ${s.name}: ${s.command}\n`);
      const x = await S.runCommand(dir, s.command, { onData });
      done.push({ ...x, ...S.countsOf(x), name: s.name });
    }
    if (done.length === 1) r = done[0];
    else {
      const sum = k => done.every(x => x[k] != null) ? done.reduce((n, x) => n + x[k], 0) : null;
      const bad = done.find(x => !x.ok);
      r = { ok: !bad, code: bad ? bad.code : 0, ms: done.reduce((n, x) => n + x.ms, 0), at: Date.now(), command, passed: sum('passed'), failed: sum('failed'), ...(done.some(x => x.errors != null) ? { errors: done.reduce((n, x) => n + (x.errors || 0), 0) } : {}), tail: done.map(x => `── ${x.name}\n${x.tail.slice(-3000)}`).join('\n') };
    }
    // i nomi dei falliti dalla stessa uscita da cui viene il loro numero, prima di tagliarla: la coda salvata da sola
    // potrebbe averne persi, e il confronto (lib/attribution.js) diventerebbe «incerto»
    const FX = require('./fix');
    r.suites = done.map(x => ({ name: x.name, ok: x.ok, code: x.code, ms: x.ms, passed: x.passed, failed: x.failed, ...(x.errors != null ? { errors: x.errors } : {}), ...(x.unnamed ? { unnamed: x.unnamed } : {}), ...(x.timedOut ? { timedOut: true } : {}), ...(x.truncated ? { truncated: true } : {}), ...(Array.isArray(x.names) && x.namesFull ? { names: x.ok ? [] : x.names, namesFull: true } : { names: x.ok ? [] : FX.failedTestNames(String(x.tail || ''), Infinity) }), ...(x.sigs && typeof x.sigs === 'object' ? { sigs: x.ok ? {} : x.sigs, sigsFull: !!x.sigsFull } : {}), tail: String(x.tail || '').slice(-6000) }));
  } finally {
    // il collegamento alle dipendenze si toglie prima, così la rimozione non tocca le cartelle vere
    for (const d of DEP_DIRS) { const dst = path.join(dir, d); try { if (fs.lstatSync(dst).isSymbolicLink()) fs.unlinkSync(dst); } catch { /* non c'era */ } }
    if (!keep) await G.git(repo, ['worktree', 'remove', '--force', dir], { allowFail: true });
    active.delete(path.normalize(dir));
  }
  const mergedTree = await G.out(repo, ['rev-parse', `${cur}^{tree}`]).catch(() => null);
  // counts: v5 = numeri contati su tutta l'uscita, errori di pytest fra i falliti; v9 = con le firme dei fallimenti
  // (MAAT-01). Le prove salvate prima non si riusano (attribution.js integrate)
  let env;
  // MAAT-03 (revisione 3, cicli 2 e 3): volatili solo le voci confermate (lib/proofenv.js settle)
  if (ownEnv) env = PE.settle(path.join(await S.home(repo), 'tests', 'volatili.json'), `prova\n${config}`, suites.map(S.suiteKey), env0, await PE.fingerprint(repo, { commands: suites.map(s => s.command) })).env;
  const res = { ...r, ...(suites.length === 1 ? S.countsOf(r) : {}), counts: 'v9', tail: r.tail.slice(-6000), key, config, baseSha, merged: cur, mergedTree, tasks: tasks.map((x, i) => ({ id: x.id, title: x.title, tree: parts[i].tree })), dir: keep ? dir : undefined, ...(ownEnv ? { env, at: Date.now() } : {}) };
  if (dest) S.writeJson(dest, res);
  return res;
}

// Vale ancora la prova insieme per queste task? Solo se ramo principale (nome e commit), contenuto di ognuna e ordine
// sono gli stessi e, se si danno le suite (un comando o [{ name, command }], come per combineAndTest), anche quelle.
// Le prove salvate prima che si registrasse la configurazione non valgono più.
// MAAT-03: una prova riuscita (ok) vale anche solo per lo stesso ambiente (why 'env': dipendenze o strumenti cambiati,
// o non verificabili; le prove di prima della 0.19.5 non hanno l'impronta) e al più COMBINED_MAX_MS (why 'expired').
// L'impronta si calcola qui, solo per chi decide (Unisci tutte), mai per il pannello (model.js combinedOf).
// envNow: l'impronta del repository già letta da chi chiama (Unisci tutte la legge prima di prendere il ramo principale).
async function combinedState(repo, base, tasks, suites = null, { envNow } = {}) {
  const last = await lastCombined(repo);
  if (!last) return { state: 'none', last: null };
  if (tasks.length < 2) return { state: 'none', last };
  const list = suites == null ? null : Array.isArray(suites) ? suites : [{ name: S.DEFAULT_SUITE, command: suites }];
  const cfgOk = list == null || last.config === S.suitesKey(list);
  let key;
  try { ({ key } = await currentKey(repo, base, tasks)); } catch { return { state: 'stale', why: 'code', last }; }
  if (key !== last.key) return { state: 'stale', why: 'code', last };
  if (!cfgOk) return { state: 'stale', why: 'config', last };
  if (last.ok && !last.stoppedAt) {
    const age = Date.now() - Number(last.at);
    if (!(age >= 0 && age <= COMBINED_MAX_MS)) return { state: 'stale', why: 'expired', last };
    // senza suite date: i comandi della prova (gli strumenti guardati dipendono dai comandi, lib/proofenv.js toolsFor)
    const now = envNow || await PE.fingerprint(repo, { commands: list ? list.map(s => s.command) : [last.command].filter(Boolean) });
    if (!PE.compare(last.env, now).ok) return { state: 'stale', why: 'env', last };
  }
  return { state: 'fresh', why: null, last };
}

// ---------- cartelle temporanee rimaste (MAAT-02) ----------
// Le prove (qui) e le unioni su un ramo non aperto (actions.mergeTaskNow) lavorano in cartelle temporanee registrate
// come worktree; se VS Code si chiude o va in crash a metà, restano: la cartella, con i collegamenti alle dipendenze, e
// la voce in .git/worktrees. Si tolgono all'avvio (e a ogni nuovo progetto aperto): solo quelle di Maat Studio, nella
// cartella temporanea del sistema, il cui processo non c'è più (il pid nel nome; un'altra finestra viva tiene le sue).
// Quelle senza pid (prima della 0.19.4) dopo un giorno. Prima si staccano i collegamenti alle dipendenze, così la
// rimozione non tocca mai le cartelle vere; poi git worktree prune. → le cartelle tolte.
const active = new Set();
const TEMP_RE = /^maat-(?:studio-insieme|unione)-(?:(\d+)-)?[\w]+$/;
const OLD_MS = 24 * 3600 * 1000;
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function unlinkDeps(dir) {
  for (const d of DEP_DIRS) { const dst = path.join(dir, d); try { if (fs.lstatSync(dst).isSymbolicLink()) fs.unlinkSync(dst); } catch { /* non c'era */ } }
}
function isOrphan(dir) {
  const m = TEMP_RE.exec(path.basename(dir));
  if (!m || active.has(path.normalize(dir))) return false;
  const tmp = [os.tmpdir()]; try { tmp.push(fs.realpathSync(os.tmpdir())); } catch { /* come è */ }
  const parent = path.normalize(path.dirname(dir)).toLowerCase();
  if (!tmp.some(x => path.normalize(x).toLowerCase() === parent)) return false;
  // di questo processo: in uso (le prove e le unioni la tolgono sempre alla fine, anche con un errore)
  if (m[1]) return Number(m[1]) !== process.pid && !pidAlive(Number(m[1]));
  try { return Date.now() - fs.statSync(dir).mtimeMs > OLD_MS; } catch { return true; } // sparita: la voce si pota
}
// La voce git (.git/worktrees/<id>) di UNA cartella temporanea già tolta: solo quella il cui gitdir punta a lei.
async function dropAdmin(repo, dir) {
  try {
    const common = path.resolve(repo, await G.out(repo, ['rev-parse', '--git-common-dir']));
    const base = path.join(common, 'worktrees');
    const norm = x => { const r = path.resolve(String(x || '').trim()); return process.platform === 'win32' ? r.toLowerCase() : r; };
    for (const id of fs.existsSync(base) ? fs.readdirSync(base) : []) {
      let gd = '';
      try { gd = fs.readFileSync(path.join(base, id, 'gitdir'), 'utf8'); } catch { continue; }
      if (norm(path.dirname(gd.trim())) === norm(dir) && !fs.existsSync(dir)) fs.rmSync(path.join(base, id), { recursive: true, force: true });
    }
  } catch { /* resta: la prossima volta */ }
}
async function cleanStale(repo) {
  const gone = [];
  const wts = await G.worktrees(repo).catch(() => []);
  for (const w of wts.slice(1)) {
    if (!isOrphan(w.path)) continue;
    unlinkDeps(w.path);
    await G.git(repo, ['worktree', 'remove', '--force', w.path], { allowFail: true });
    if (fs.existsSync(w.path)) { unlinkDeps(w.path); try { fs.rmSync(w.path, { recursive: true, force: true }); } catch { /* resta: la prossima volta */ } }
    gone.push(w.path);
    await dropAdmin(repo, w.path);
  }
  // mai «git worktree prune» su tutto il repository: toglierebbe anche la voce di una task la cui cartella in questo
  // momento non si vede (disco non montato, percorso dell'altro sistema), che poi git non riconoscerebbe più
  return gone;
}

module.exports = { mergeSnapshots, combineAndTest, combinedState, lastCombined, combinedKey, DEP_DIRS, cleanStale };

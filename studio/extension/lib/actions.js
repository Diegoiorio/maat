'use strict';
// Azioni che cambiano git: creare, avviare, unire, rimuovere una task. Ognuna controlla prima e si ferma con un messaggio chiaro.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const M = require('./model');
const S = require('./studio');

class UserError extends Error {}

function writeStatus(worktree, obj) {
  const dir = path.join(worktree, '.maat');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ ...obj, updated: new Date().toISOString() }, null, 2));
}

async function mainWorktree(repo) { return (await G.worktrees(repo))[0].path; }

// taken: rami già promessi ad altre task del registro (quelle in attesa non hanno ancora il ramo in git).
async function uniqueBranch(repo, s, taken = new Set()) {
  for (let i = 1; i < 100; i++) {
    const b = i === 1 ? `maat/${s}` : `maat/${s}-${i}`;
    if (taken.has(b)) continue;
    const r = await G.git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], { allowFail: true });
    if (r.code !== 0) return b;
  }
  throw new UserError('Troppi rami con lo stesso nome');
}

function uniqueDir(repo, s) {
  const parent = path.dirname(repo), name = path.basename(repo);
  for (let i = 1; i < 100; i++) {
    const p = path.join(parent, i === 1 ? `${name}-${s}` : `${name}-${s}-${i}`);
    if (!fs.existsSync(p)) return p;
  }
  throw new UserError('Troppe cartelle con lo stesso nome');
}

const DEPTHS = ['minimal', 'medium', 'deep'];

function initialStatus(mode, depth) {
  const st = mode === 'free'
    ? { step: 'code', state: 'running', note: 'Claude lavora senza piano Maat' }
    : { step: 'plan', state: 'running', note: 'Claude legge il codice e prepara il piano' };
  if (mode !== 'free' && DEPTHS.includes(depth)) st.depth = depth;
  return st;
}

// La specifica della task, dentro il suo worktree e fuori da git (.maat/studio/ è escluso).
const SPEC_REL = '.maat/studio/spec.md';
function writeSpec(wt, spec) {
  const p = path.join(wt, ...SPEC_REL.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, spec.endsWith('\n') ? spec : spec + '\n');
}

async function addWorktree(repo, task, startPoint) {
  const wt = uniqueDir(repo, task.branch.replace(/^maat\//, ''));
  await G.git(repo, ['worktree', 'add', '-b', task.branch, wt, startPoint]);
  // I registri già presenti al checkout sono di altre task (entrati in git con le loro unioni).
  task.preRecords = M.recordNames(wt);
  writeStatus(wt, initialStatus(task.mode, task.depth));
  if (task.hasSpec) writeSpec(wt, task.altOf ? `${task.request.trimEnd()}\n\n## Nota di Maat Studio\n\n${ALT_NOTE}\n` : task.request);
  return wt;
}

// Seconda proposta: Claude sa che un'altra sessione lavora sulla stessa richiesta.
const ALT_NOTE = 'Questa è una proposta indipendente: un\'altra sessione lavora sulla stessa richiesta, e alla fine se ne terrà una sola. Scegli liberamente l\'approccio, anche diverso da quello più ovvio, e scrivi nel riassunto quale hai scelto e perché.';

// Gli argomenti con cui avviare Claude per la task.
function claudeArgs(t) {
  const req = t.altOf && !t.hasSpec ? `${t.request} — ${ALT_NOTE}` : t.request;
  if (t.mode === 'free') return [t.hasSpec ? `Leggi la specifica in ${SPEC_REL} e realizzala.` : req];
  return [`/maat:change ${t.hasSpec ? SPEC_REL : req}`];
}

// Crea la task. fromTaskId: parte dal ramo di quella task. waitForId: non parte finché quella non è unita.
// spec: true se request è una specifica in markdown (va in .maat/studio/spec.md); depth: minimal|medium|deep.
async function createTask(repoIn, { request, mode = 'change', title, fromTaskId = null, waitForId = null, spec = false, depth = null, draftId = null, altOf = null }) {
  if (!request || !request.trim()) throw new UserError('Scrivi cosa deve cambiare');
  const repo = await mainWorktree(repoIn);
  await M.ensureExcluded(repo);
  const reg = await M.loadRegistry(repo);
  const s = M.slug(title || request);
  const task = {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: (title || M.titleFrom(request)).trim(), request: request.trim(), mode,
    branch: await uniqueBranch(repo, s, new Set(reg.tasks.filter(t => !t.merged).map(t => t.branch))), worktree: null, created: Date.now(), waitingFor: waitForId || null, merged: false,
    hasSpec: !!spec, depth: DEPTHS.includes(depth) ? depth : null, draftId: draftId || null,
  };
  if (altOf) task.altOf = altOf;
  if (!waitForId) {
    let start = await G.mainBranch(repo);
    if (fromTaskId) {
      const from = reg.tasks.find(t => t.id === fromTaskId);
      if (!from) throw new UserError('La task di partenza non esiste più');
      start = from.branch; task.startedFrom = fromTaskId;
    }
    task.worktree = await addWorktree(repo, task, start);
  }
  reg.tasks.push(task);
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'created', task: task.id, title: task.title, text: task.waitingFor ? 'Creata, in attesa di un\'altra task' : 'Creata: worktree e ramo pronti' });
  return task;
}

// Un'altra proposta per la stessa richiesta: worktree e ramo suoi, stessa modalità, specifica e profondità.
// Le proposte di una richiesta condividono la radice (altOf = id della prima).
async function createAlternative(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const o = reg.tasks.find(t => t.id === id);
  if (!o) throw new UserError('La task non esiste più');
  if (o.merged) throw new UserError('La task è già unita: non serve un\'altra proposta');
  const root = o.altOf || o.id;
  const n = reg.tasks.filter(t => t.id === root || t.altOf === root).length + 1;
  const base = o.title.replace(/ · proposta \d+$/, '');
  return createTask(repo, { request: o.request, mode: o.mode, title: `${base} · proposta ${n}`, spec: o.hasSpec, depth: o.depth, altOf: root });
}

// Avvia le task in attesa la cui dipendenza è stata unita. Restituisce le task avviate.
async function startReady(repoIn) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const started = [];
  for (const t of reg.tasks) {
    if (!t.waitingFor || t.worktree) continue;
    const dep = reg.tasks.find(x => x.id === t.waitingFor);
    if (dep && !dep.merged) continue;
    try {
      // Il ramo si sceglie ora: nel frattempo un'altra task può aver preso lo stesso nome.
      const ex = await G.git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${t.branch}`], { allowFail: true });
      if (ex.code === 0) t.branch = await uniqueBranch(repo, M.slug(t.title), new Set(reg.tasks.filter(x => x !== t && !x.merged).map(x => x.branch)));
      t.worktree = await addWorktree(repo, t, await G.mainBranch(repo));
    } catch (e) {
      t.startError = e.message; // la task resta in attesa con il motivo; le altre partono lo stesso
      continue;
    }
    t.waitingFor = null; delete t.startError;
    t.created = Date.now();
    started.push(t);
    await M.saveRegistry(repo, reg); // subito: un errore dopo non lascia worktree orfani
    await S.logEvent(repo, { type: 'started', task: t.id, title: t.title, text: 'Partita: la task che aspettava è stata unita' });
  }
  if (reg.tasks.some(t => t.startError)) await M.saveRegistry(repo, reg);
  return started;
}

async function isDirty(dir, { untracked = true } = {}) {
  const r = await G.out(dir, ['status', '--porcelain', untracked ? '--untracked-files=all' : '--untracked-files=no']);
  return r.split(/\r?\n/).filter(l => l && !l.endsWith('.maat/status.json')).length > 0;
}

// Controlli prima dell'unione, senza cambiare nulla. Restituisce un elenco di problemi (vuoto = si può unire).
async function mergeCheck(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) return { problems: ['La task non esiste più'] };
  const base = await G.mainBranch(repo);
  const problems = [];
  const cur = await G.currentBranch(repo);
  if (cur !== base) problems.push(`La cartella principale è sul ramo «${cur || 'nessuno'}», non su «${base}».`);
  if (await isDirty(repo, { untracked: false })) problems.push('La cartella principale ha modifiche non salvate in un commit.');
  if (t.waitingFor && reg.tasks.some(x => x.id === t.waitingFor && !x.merged)) problems.push('Prima va unita la task che questa aspetta.');
  let conflicts = [];
  if (!problems.length && t.worktree) {
    const snap = await M.snapshotCommit({ worktree: t.worktree });
    const sim = await G.simulateMerge(repo, base, snap);
    if (!sim.clean) { conflicts = sim.conflicts; problems.push(`Conflitto in ${sim.conflicts.join(', ')}.`); }
  }
  const dirty = t.worktree ? await isDirty(t.worktree) : false;
  return { problems, conflicts, dirty, base, task: t, repo };
}

// Unisce la task nel ramo principale. Salva prima in un commit le modifiche della task, se ce ne sono.
async function mergeTask(repoIn, id) {
  const c = await mergeCheck(repoIn, id);
  if (c.problems.length) throw new UserError(c.problems.join(' '));
  const { task: t, repo, base } = c;
  if (c.dirty) {
    await G.git(t.worktree, ['add', '-A']);
    await G.git(t.worktree, ['commit', '-m', t.title, '-m', `Richiesta: ${t.request}`]);
  }
  await G.git(repo, ['merge', '--no-ff', '-m', `Maat: ${t.title}`, t.branch]);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  const commit = await G.revParse(repo, 'HEAD');
  r.merged = true; r.mergedAt = Date.now(); r.mergeCommit = commit;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'merged', task: id, title: t.title, text: `Unita in ${base}` });
  return { base, commit };
}

// Annulla l'unione di una task unita dal pannello: un commit nuovo che toglie le sue modifiche (git revert del
// commit d'unione), la storia resta. Con conflitti torna com'era (--abort) e lo dice. Mai su una cartella sporca.
async function revertTask(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  if (!r || !r.merged) throw new UserError('La task non risulta unita.');
  if (r.reverted) throw new UserError('L\'unione è già stata annullata.');
  if (!r.mergeCommit) throw new UserError('Questa task non è stata unita dal pannello: non so quale commit annullare.');
  if (await isDirty(repo)) throw new UserError('La cartella principale ha modifiche non salvate in un commit: salvale o mettile da parte, poi riprova.');
  const run = await G.git(repo, ['revert', '--no-edit', '-m', '1', r.mergeCommit], { allowFail: true });
  if (run.code !== 0) {
    await G.git(repo, ['revert', '--abort'], { allowFail: true });
    const why = /conflict/i.test(run.stdout + run.stderr) ? 'le sue modifiche si intrecciano con lavori arrivati dopo (conflitti)' : (run.stderr || run.stdout).trim().split('\n').pop();
    throw new UserError(`Non posso annullare «${r.title}»: ${why}. Non ho cambiato niente.`);
  }
  const commit = await G.revParse(repo, 'HEAD');
  r.reverted = true; r.revertedAt = Date.now(); r.revertCommit = commit;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'reverted', task: id, title: r.title, text: 'Unione annullata (git revert)' });
  return { commit };
}

// Toglie worktree e ramo di una task. Si rifiuta se ci sono modifiche non unite, a meno di force.
async function removeTask(repoIn, id, { force = false } = {}) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) throw new UserError('La task non esiste più');
  if (t.worktree && fs.existsSync(t.worktree)) {
    if (!force && await isDirty(t.worktree)) throw new UserError('Il worktree ha modifiche non unite. Uniscile o conferma l\'eliminazione forzata.');
    try { fs.unlinkSync(path.join(t.worktree, '.maat', 'status.json')); } catch { /* assente */ }
    await G.git(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), t.worktree]);
  }
  const del = await G.git(repo, ['branch', force ? '-D' : '-d', t.branch], { allowFail: true });
  if (del.code !== 0 && !force && !/not found/.test(del.stderr)) {
    throw new UserError(`Il ramo ${t.branch} non è unito: non lo cancello. Usa l'eliminazione forzata se sei sicuro.`);
  }
  // una task unita dal pannello resta nell'elenco (senza worktree e ramo): così l'unione si può ancora annullare
  if (t.merged && t.mergeCommit) t.worktree = null;
  else reg.tasks = reg.tasks.filter(x => x.id !== id);
  for (const x of reg.tasks) if (x.waitingFor === id) x.waitingFor = null;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'removed', task: id, title: t.title, text: t.merged ? 'Worktree e ramo tolti' : 'Eliminata' });
}

// Il motore (claude/codex) con cui una task è partita: si riprende sempre con quello.
async function setEngine(repoIn, id, engine) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  if (!r || r.engine) return;
  r.engine = engine;
  await M.saveRegistry(repo, reg);
}

async function setWaiting(repoIn, id, waitForId) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) throw new UserError('La task non esiste più');
  if (waitForId === id) throw new UserError('Una task non può aspettare se stessa');
  // niente cicli
  let cur = waitForId;
  while (cur) { if (cur === id) throw new UserError('Così le task si aspetterebbero a vicenda'); cur = (reg.tasks.find(x => x.id === cur) || {}).waitingFor; }
  t.waitingFor = waitForId || null;
  await M.saveRegistry(repo, reg);
}

module.exports = { UserError, writeStatus, claudeArgs, SPEC_REL, DEPTHS, ALT_NOTE, createTask, createAlternative, startReady, mergeCheck, mergeTask, revertTask, removeTask, setEngine, setWaiting, mainWorktree, isDirty };

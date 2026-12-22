'use strict';
// Azioni che cambiano git: creare, avviare, unire, rimuovere una task. Ognuna controlla prima e si ferma con un messaggio chiaro.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const M = require('./model');

class UserError extends Error {}

function writeStatus(worktree, obj) {
  const dir = path.join(worktree, '.maat');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ ...obj, updated: new Date().toISOString() }, null, 2));
}

async function mainWorktree(repo) { return (await G.worktrees(repo))[0].path; }

async function uniqueBranch(repo, s) {
  for (let i = 1; i < 100; i++) {
    const b = i === 1 ? `maat/${s}` : `maat/${s}-${i}`;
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

function initialStatus(mode) {
  return mode === 'free'
    ? { step: 'code', state: 'running', note: 'Claude lavora senza piano Maat' }
    : { step: 'plan', state: 'running', note: 'Claude legge il codice e prepara il piano' };
}

async function addWorktree(repo, task, startPoint) {
  const wt = uniqueDir(repo, task.branch.replace(/^maat\//, ''));
  await G.git(repo, ['worktree', 'add', '-b', task.branch, wt, startPoint]);
  writeStatus(wt, initialStatus(task.mode));
  return wt;
}

// Crea la task. fromTaskId: parte dal ramo di quella task. waitForId: non parte finché quella non è unita.
async function createTask(repoIn, { request, mode = 'change', title, fromTaskId = null, waitForId = null }) {
  if (!request || !request.trim()) throw new UserError('Scrivi cosa deve cambiare');
  const repo = await mainWorktree(repoIn);
  await M.ensureExcluded(repo);
  const reg = await M.loadRegistry(repo);
  const s = M.slug(title || request);
  const task = {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: (title || M.titleFrom(request)).trim(), request: request.trim(), mode,
    branch: await uniqueBranch(repo, s), worktree: null, created: Date.now(), waitingFor: waitForId || null, merged: false,
  };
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
  return task;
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
    t.waitingFor = null;
    t.worktree = await addWorktree(repo, t, await G.mainBranch(repo));
    t.created = Date.now();
    started.push(t);
  }
  if (started.length) await M.saveRegistry(repo, reg);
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
  r.merged = true; r.mergedAt = Date.now();
  await M.saveRegistry(repo, reg);
  return { base, commit: await G.revParse(repo, 'HEAD') };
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
  reg.tasks = reg.tasks.filter(x => x.id !== id);
  for (const x of reg.tasks) if (x.waitingFor === id) x.waitingFor = null;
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

module.exports = { UserError, writeStatus, createTask, startReady, mergeCheck, mergeTask, removeTask, setWaiting, mainWorktree, isDirty };

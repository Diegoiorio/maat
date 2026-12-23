'use strict';
// Azioni che cambiano git: creare, avviare, unire, rimuovere una task. Ognuna controlla prima e si ferma con un messaggio chiaro.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const M = require('./model');
const S = require('./studio');
const { L } = require('../media/i18n');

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
  throw new UserError(L('Troppi rami con lo stesso nome'));
}

function uniqueDir(repo, s) {
  const parent = path.dirname(repo), name = path.basename(repo);
  for (let i = 1; i < 100; i++) {
    const p = path.join(parent, i === 1 ? `${name}-${s}` : `${name}-${s}-${i}`);
    if (!fs.existsSync(p)) return p;
  }
  throw new UserError(L('Troppe cartelle con lo stesso nome'));
}

const DEPTHS = ['minimal', 'medium', 'deep'];

function initialStatus(mode, depth) {
  const st = mode === 'free'
    ? { step: 'code', state: 'running', note: L('Claude lavora senza piano Maat') }
    : { step: 'plan', state: 'running', note: L('Claude legge il codice e prepara il piano') };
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
async function createTask(repoIn, { request, mode = 'change', title, fromTaskId = null, waitForId = null, spec = false, depth = null, draftId = null, altOf = null, issue = null }) {
  if (!request || !request.trim()) throw new UserError(L('Scrivi cosa deve cambiare'));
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
  if (issue && Number.isInteger(issue.number)) task.issue = { number: issue.number, url: String(issue.url || '') }; // Issue di GitHub d'origine
  if (!waitForId) {
    let start = await G.mainBranch(repo);
    if (fromTaskId) {
      const from = reg.tasks.find(t => t.id === fromTaskId);
      if (!from) throw new UserError(L('La task di partenza non esiste più'));
      start = from.branch; task.startedFrom = fromTaskId;
    }
    task.worktree = await addWorktree(repo, task, start);
  }
  reg.tasks.push(task);
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'created', task: task.id, title: task.title, text: task.waitingFor ? L('Creata, in attesa di un\'altra task') : L('Creata: worktree e ramo pronti') });
  return task;
}

// Un'altra proposta per la stessa richiesta: worktree e ramo suoi, stessa modalità, specifica e profondità.
// Le proposte di una richiesta condividono la radice (altOf = id della prima).
async function createAlternative(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const o = reg.tasks.find(t => t.id === id);
  if (!o) throw new UserError(L('La task non esiste più'));
  if (o.merged) throw new UserError(L('La task è già unita: non serve un\'altra proposta'));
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
    await S.logEvent(repo, { type: 'started', task: t.id, title: t.title, text: L('Partita: la task che aspettava è stata unita') });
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
  if (!t) return { problems: [L('La task non esiste più')] };
  const base = await G.mainBranch(repo);
  const problems = [];
  const cur = await G.currentBranch(repo);
  if (cur !== base) problems.push(L('La cartella principale è sul ramo «{0}», non su «{1}».', cur || L('nessuno'), base));
  if (await isDirty(repo, { untracked: false })) problems.push(L('La cartella principale ha modifiche non salvate in un commit.'));
  if (t.waitingFor && reg.tasks.some(x => x.id === t.waitingFor && !x.merged)) problems.push(L('Prima va unita la task che questa aspetta.'));
  let conflicts = [];
  if (!problems.length && t.worktree) {
    const snap = await M.snapshotCommit({ worktree: t.worktree });
    const sim = await G.simulateMerge(repo, base, snap);
    if (!sim.clean) { conflicts = sim.conflicts; problems.push(L('Conflitto in {0}.', sim.conflicts.join(', '))); }
  }
  const dirty = t.worktree ? await isDirty(t.worktree) : false;
  return { problems, conflicts, dirty, base, task: t, repo };
}

// Unisce la task nel ramo principale. Salva prima in un commit le modifiche della task, se ce ne sono.
async function mergeTask(repoIn, id) {
  // un'unione per volta nel progetto, anche fra finestre diverse di VS Code
  const claim = await M.claimBusy(await mainWorktree(repoIn), 'merge', id);
  if (!claim.ok) throw new UserError(L('Un\'altra finestra di VS Code sta unendo una task in questo progetto: riprova tra poco.'));
  try { return await mergeTaskNow(repoIn, id); } finally { claim.release(); }
}
async function mergeTaskNow(repoIn, id) {
  const c = await mergeCheck(repoIn, id);
  if (c.problems.length) throw new UserError(c.problems.join(' '));
  const { task: t, repo, base } = c;
  const refs = t.issue ? ['-m', `Refs #${t.issue.number}`] : []; // collega l'Issue di GitHub senza chiuderla
  if (c.dirty) {
    await G.git(t.worktree, ['add', '-A']);
    await G.git(t.worktree, ['commit', '-m', t.title, '-m', `Richiesta: ${t.request}`, ...refs]);
  }
  await G.git(repo, ['merge', '--no-ff', '-m', `Maat: ${t.title}`, ...refs, t.branch]);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  const commit = await G.revParse(repo, 'HEAD');
  r.merged = true; r.mergedAt = Date.now(); r.mergeCommit = commit; r.mergedInto = base;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'merged', task: id, title: t.title, text: L('Unita in {0}', base) });
  return { base, commit };
}

// Annulla l'unione di una task unita dal pannello: un commit nuovo che toglie le sue modifiche (git revert del
// commit d'unione), la storia resta. Con conflitti torna com'era (--abort) e lo dice. Mai su una cartella sporca.
async function revertTask(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  if (!r || !r.merged) throw new UserError(L('La task non risulta unita.'));
  if (r.reverted) throw new UserError(L('L\'unione è già stata annullata.'));
  if (!r.mergeCommit) throw new UserError(L('Questa task non è stata unita dal pannello: non so quale commit annullare.'));
  if (await isDirty(repo)) throw new UserError(L('La cartella principale ha modifiche non salvate in un commit: salvale o mettile da parte, poi riprova.'));
  // Prima di toccare la storia: operazione git a metà, ramo giusto, commit d'unione che esiste ed è nella storia.
  for (const f of ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'rebase-merge', 'rebase-apply']) {
    const gp = (await G.git(repo, ['rev-parse', '--git-path', f], { allowFail: true })).stdout.trim();
    if (gp && fs.existsSync(path.resolve(repo, gp))) throw new UserError(L('Nella cartella principale c\'è un\'operazione di git a metà ({0}): finiscila o annullala, poi riprova.', f));
  }
  const target = r.mergedInto || await G.mainBranch(repo);
  const cur = await G.currentBranch(repo);
  if (cur !== target) throw new UserError(L('La cartella principale è sul ramo «{0}», ma «{1}» è stata unita in «{2}»: passa a «{2}» e riprova.', cur || L('nessuno'), r.title, target));
  if ((await G.git(repo, ['cat-file', '-e', `${r.mergeCommit}^{commit}`], { allowFail: true })).code !== 0) throw new UserError(L('Il commit d\'unione di «{0}» non esiste più in questo repository: non annullo niente.', r.title));
  if ((await G.git(repo, ['merge-base', '--is-ancestor', r.mergeCommit, 'HEAD'], { allowFail: true })).code !== 0) throw new UserError(L('Il commit d\'unione di «{0}» non è nella storia di «{1}» (storia riscritta?): non annullo niente.', r.title, target));
  const parents = (await G.git(repo, ['rev-list', '--parents', '-n', '1', r.mergeCommit])).stdout.trim().split(/\s+/).length - 1;
  const before = await G.revParse(repo, 'HEAD');
  const run = await G.git(repo, ['revert', '--no-edit', ...(parents > 1 ? ['-m', '1'] : []), r.mergeCommit], { allowFail: true });
  if (run.code !== 0) {
    await G.git(repo, ['revert', '--abort'], { allowFail: true });
    const why = /conflict/i.test(run.stdout + run.stderr) ? L('le sue modifiche si intrecciano con lavori arrivati dopo (conflitti)') : (run.stderr || run.stdout).trim().split('\n').pop();
    throw new UserError(L('Non posso annullare «{0}»: {1}. Non ho cambiato niente.', r.title, why));
  }
  const commit = await G.revParse(repo, 'HEAD');
  if (commit === before) throw new UserError(L('git non ha creato il commit di annullamento per «{0}»: non ho cambiato niente.', r.title));
  r.reverted = true; r.revertedAt = Date.now(); r.revertCommit = commit;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'reverted', task: id, title: r.title, text: L('Unione annullata (git revert)') });
  return { commit };
}

// Toglie worktree e ramo di una task. Si rifiuta se ci sono modifiche non unite, a meno di force.
async function removeTask(repoIn, id, { force = false } = {}) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) throw new UserError(L('La task non esiste più'));
  if (t.worktree && fs.existsSync(t.worktree)) {
    if (!force && await isDirty(t.worktree)) throw new UserError(L('Il worktree ha modifiche non unite. Uniscile o conferma l\'eliminazione forzata.'));
    try { fs.unlinkSync(path.join(t.worktree, '.maat', 'status.json')); } catch { /* assente */ }
    await G.git(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), t.worktree]);
  }
  const del = await G.git(repo, ['branch', force ? '-D' : '-d', t.branch], { allowFail: true });
  if (del.code !== 0 && !force && !/not found/.test(del.stderr)) {
    throw new UserError(L('Il ramo {0} non è unito: non lo cancello. Usa l\'eliminazione forzata se sei sicuro.', t.branch));
  }
  // una task unita dal pannello resta nell'elenco (senza worktree e ramo): così l'unione si può ancora annullare
  if (t.merged && t.mergeCommit) t.worktree = null;
  else reg.tasks = reg.tasks.filter(x => x.id !== id);
  for (const x of reg.tasks) if (x.waitingFor === id) x.waitingFor = null;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'removed', task: id, title: t.title, text: t.merged ? L('Worktree e ramo tolti') : L('Eliminata') });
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

// La sessione di Claude Code della task, scelta all'avvio (--session-id): la ripresa riapre sempre quella.
async function setSession(repoIn, id, sessionId) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  if (!r || r.sessionId === sessionId) return;
  r.sessionId = sessionId;
  await M.saveRegistry(repo, reg);
}

async function setWaiting(repoIn, id, waitForId) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) throw new UserError(L('La task non esiste più'));
  if (waitForId === id) throw new UserError(L('Una task non può aspettare se stessa'));
  // niente cicli
  let cur = waitForId;
  while (cur) { if (cur === id) throw new UserError(L('Così le task si aspetterebbero a vicenda')); cur = (reg.tasks.find(x => x.id === cur) || {}).waitingFor; }
  t.waitingFor = waitForId || null;
  await M.saveRegistry(repo, reg);
}

module.exports = { UserError, writeStatus, claudeArgs, SPEC_REL, DEPTHS, ALT_NOTE, createTask, createAlternative, startReady, mergeCheck, mergeTask, revertTask, removeTask, setEngine, setSession, setWaiting, mainWorktree, isDirty };

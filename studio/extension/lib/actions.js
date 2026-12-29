'use strict';
// Azioni che cambiano git: creare, avviare, unire, rimuovere una task. Ognuna controlla prima e si ferma con un messaggio chiaro.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const M = require('./model');
const S = require('./studio');
const QN = require('./questions');
const AT = require('./attach');
const { L, LE } = require('../media/i18n');

class UserError extends Error {}

function writeStatus(worktree, obj) {
  const dir = path.join(worktree, '.maat');
  // file temporaneo e rename: il pannello (anche di un'altra finestra) e gli agganci lo leggono mentre si scrive
  S.writeJson(path.join(dir, 'status.json'), { ...obj, updated: new Date().toISOString() });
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
const ATTACH_REL = '.maat/studio/attachments'; // gli allegati della specifica, nel worktree
function writeSpec(wt, spec) {
  const p = path.join(wt, ...SPEC_REL.split('/'));
  S.writeMeta(p, spec.endsWith('\n') ? spec : spec + '\n');
}

// Senza specifica (/maat:change <richiesta>) la nota sulle domande non sta nella riga di comando: la legge l'aggancio
// SessionStart della task (extension.js, nativeHooks) e Claude Code la aggiunge al contesto all'avvio.
const QUESTIONS_NOTE_REL = '.maat/studio/questions-note.md';
function writeQuestionsNote(wt) {
  const p = path.join(wt, ...QUESTIONS_NOTE_REL.split('/'));
  S.writeMeta(p, QN.NOTE);
}

async function addWorktree(repo, task, startPoint) {
  const wt = uniqueDir(repo, task.branch.replace(/^maat\//, ''));
  await G.git(repo, ['worktree', 'add', '-b', task.branch, wt, startPoint]);
  G.relativeGitFile(wt); // leggibile anche dal git di WSL
  // I registri già presenti al checkout sono di altre task (entrati in git con le loro unioni).
  task.preRecords = M.recordNames(wt);
  writeStatus(wt, initialStatus(task.mode, task.depth));
  // Gli allegati della specifica (screenshot, file): copiati nel worktree, fuori da git, e elencati in fondo alla
  // specifica con i percorsi di questa cartella. Un file sparito nel frattempo si salta.
  const att = task.hasSpec && task.attachDir ? AT.copyAll(task.attachDir, path.join(wt, ...ATTACH_REL.split('/'))) : [];
  if (task.hasSpec) {
    let spec = task.altOf || task.pair ? `${task.request.trimEnd()}\n\n## Nota di Maat Studio\n\n${ALT_NOTE}\n` : task.request;
    if (att.length) spec = `${AT.stripSection(spec).trimEnd()}\n\n${AT.section(ATTACH_REL, att)}`;
    // con Maat le domande del piano compaiono nel pannello: l'istruzione su come scriverle spiegate (lib/questions.js)
    writeSpec(wt, task.mode === 'free' ? spec : QN.withNote(spec));
  } else if (task.mode !== 'free') writeQuestionsNote(wt);
  return wt;
}

// Seconda proposta: Claude sa che un'altra sessione lavora sulla stessa richiesta.
const ALT_NOTE = 'Questa è una proposta indipendente: un\'altra sessione lavora sulla stessa richiesta, e alla fine se ne terrà una sola. Scegli liberamente l\'approccio, anche diverso da quello più ovvio, e scrivi nel riassunto quale hai scelto e perché.';

// Gli argomenti con cui avviare Claude per la task.
function claudeArgs(t) {
  const req = (t.altOf || t.pair) && !t.hasSpec ? `${t.request} — ${ALT_NOTE}` : t.request;
  if (t.mode === 'free') return [t.hasSpec ? `Leggi la specifica in ${SPEC_REL} e realizzala.` : req];
  return [`/maat:change ${t.hasSpec ? SPEC_REL : req}`];
}

// Crea la task. fromTaskId: parte dal ramo di quella task. waitForId: non parte finché quella non è unita.
// spec: true se request è una specifica in markdown (va in .maat/studio/spec.md); depth: minimal|medium|deep.
// engine: il motore della task (claude|codex), scelto ora; senza, lo sceglie l'avvio. pair: la prima di due tentativi
// creati insieme (anche lei riceve la nota della proposta indipendente).
const ENGINE_IDS = ['claude', 'codex'];
// dove si ferma una task fatta: prima dell'unione, dopo l'unione, dopo DEV (la produzione chiede sempre)
const STOPS = ['done', 'merge', 'dev', 'prod'];
// Correzioni (lib/fix.js): fromCommit parte da quel commit (il codice unito della prova insieme); mergeAfter:
// [{ id, title }] le task di cui la correzione contiene il codice: si unisce solo dopo di loro (mergeCheck), così non
// porta in main il loro codice prima del tempo.
async function createTask(repoIn, { request, mode = 'change', title, fromTaskId = null, waitForId = null, spec = false, depth = null, draftId = null, altOf = null, issue = null, engine = null, pair = false, fromCommit = null, mergeAfter = null, base = null, stopAt = null, attachDir = null }) {
  if (!request || !request.trim()) throw new UserError(L('Scrivi cosa deve cambiare'));
  const repo = await mainWorktree(repoIn);
  await M.ensureExcluded(repo);
  const reg = await M.loadRegistry(repo);
  const s = M.slug(title || request);
  const task = {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: (title || M.titleFrom(request)).trim(), request: request.trim(), mode,
    branch: await uniqueBranch(repo, s, new Set(reg.tasks.filter(t => !t.merged).map(t => t.branch))), worktree: null, created: Date.now(), waitingFor: waitForId || null, merged: false, sessionTracked: true,
    hasSpec: !!spec, depth: DEPTHS.includes(depth) ? depth : null, draftId: draftId || null,
  };
  if (altOf) task.altOf = altOf;
  // la cartella da cui copiare gli allegati quando nasce il worktree (subito, o quando la task in attesa parte)
  if (spec && attachDir && AT.list(attachDir).length) {
    task.attachDir = String(attachDir);
  }
  // dopo l'unione: fermarsi lì, pubblicare da sola su DEV (predefinito) o arrivare fino alla produzione (con la conferma)
  if (STOPS.includes(stopAt)) task.stopAt = stopAt;
  if (pair && !altOf) task.pair = true;
  if (ENGINE_IDS.includes(engine)) task.engine = engine;
  if (issue && Number.isInteger(issue.number)) task.issue = { number: issue.number, url: String(issue.url || '') }; // Issue di GitHub d'origine
  const after = (Array.isArray(mergeAfter) ? mergeAfter : []).filter(x => x && x.id).map(x => ({ id: String(x.id), title: String(x.title || '') }));
  if (after.length) task.mergeAfter = after;
  // il ramo da cui parte, ed è quello in cui si unirà (salvo un'altra scelta all'unione): scelto dall'utente, altrimenti
  // il ramo principale del progetto
  if (base != null) {
    if (!(await branchExists(repo, base))) throw new UserError(L('Il ramo «{0}» non esiste in questo repository.', String(base)));
    task.base = String(base);
  }
  if (!waitForId) {
    let start = task.base || await G.mainBranch(repo);
    if (!task.base && !fromTaskId && !fromCommit) task.base = start;
    if (fromTaskId) {
      const from = reg.tasks.find(t => t.id === fromTaskId);
      if (!from) throw new UserError(L('La task di partenza non esiste più'));
      start = from.branch; task.startedFrom = fromTaskId;
      if (!task.base) task.base = await taskBase(repo, reg, from);
    } else if (fromCommit) {
      const ok = await G.git(repo, ['cat-file', '-e', `${fromCommit}^{commit}`], { allowFail: true });
      if (ok.code !== 0) throw new UserError(L('Il commit di partenza {0} non c\'è più.', String(fromCommit).slice(0, 10)));
      start = fromCommit; task.startedAt = fromCommit;
    }
    task.worktree = await addWorktree(repo, task, start);
  }
  // in attesa il worktree nasce più tardi: intanto la bozza (o il modulo della modifica) può sparire. Una copia sua,
  // fatta qui, dopo i controlli che possono fermare la creazione; si toglie quando la task parte (startReady).
  if (task.attachDir && !task.worktree) { const own = ownAttachDir(repo, task.id); AT.copyAll(task.attachDir, own); task.attachDir = own; }
  reg.tasks.push(task);
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'created', task: task.id, title: task.title, ...(task.waitingFor ? LE('Creata, in attesa di un\'altra task') : LE('Creata: worktree e ramo pronti')) });
  return task;
}

// Un'altra proposta per la stessa richiesta: worktree e ramo suoi, stessa modalità, specifica e profondità.
// Le proposte di una richiesta condividono la radice (altOf = id della prima).
// engine: il motore della nuova proposta (claude|codex); senza, quello dell'avvio.
async function createAlternative(repoIn, id, { engine = null } = {}) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const o = reg.tasks.find(t => t.id === id);
  if (!o) throw new UserError(L('La task non esiste più'));
  if (o.merged) throw new UserError(L('La task è già unita: non serve un\'altra proposta'));
  const root = o.altOf || o.id;
  const n = reg.tasks.filter(t => t.id === root || t.altOf === root).length + 1;
  const base = o.title.replace(/ · proposta \d+$/, '');
  const rootTask = reg.tasks.find(t => t.id === root) || o;
  return createTask(repo, { request: o.request, mode: o.mode, title: `${base} · proposta ${n}`, spec: o.hasSpec, depth: o.depth, altOf: root, engine, attachDir: attachSource(o), base: rootTask.base && await branchExists(repo, rootTask.base) ? rootTask.base : null });
}

function ownAttachDir(repo, id) { return path.join(repo, '.maat', 'studio', 'task-attachments', String(id)); }
// Gli allegati di una task per un'altra proposta: quelli già copiati nel suo worktree, altrimenti la cartella d'origine.
function attachSource(o) {
  const own = o.worktree ? path.join(o.worktree, ...ATTACH_REL.split('/')) : null;
  return own && AT.list(own).length ? own : o.attachDir || null;
}

// Due tentativi a confronto: la stessa richiesta in due task create insieme, ognuna con il suo motore (engines[0] e
// engines[1], anche uguali). Stessa partenza (attesa o ramo di partenza) per entrambe; la bozza e l'Issue d'origine
// restano della prima. Restituisce [prima, seconda].
async function createAttempts(repoIn, opts, engines = []) {
  const e = [0, 1].map(i => (ENGINE_IDS.includes(engines[i]) ? engines[i] : null));
  const first = await createTask(repoIn, { ...opts, engine: e[0], pair: true });
  const second = await createTask(repoIn, { ...opts, title: `${first.title} · proposta 2`, draftId: null, issue: null, altOf: first.id, engine: e[1], pair: false });
  return [first, second];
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
      t.worktree = await addWorktree(repo, t, t.base && await branchExists(repo, t.base) ? t.base : await G.mainBranch(repo));
      if (t.attachDir && path.resolve(t.attachDir) === path.resolve(ownAttachDir(repo, t.id))) { try { AT.clear(t.attachDir); } catch { /* resta */ } t.attachDir = path.join(t.worktree, ...ATTACH_REL.split('/')); }
    } catch (e) {
      t.startError = e.message; // la task resta in attesa con il motivo; le altre partono lo stesso
      continue;
    }
    t.waitingFor = null; delete t.startError;
    t.created = Date.now();
    started.push(t);
    await M.saveRegistry(repo, reg); // subito: un errore dopo non lascia worktree orfani
    await S.logEvent(repo, { type: 'started', task: t.id, title: t.title, ...LE('Partita: la task che aspettava è stata unita') });
  }
  if (reg.tasks.some(t => t.startError)) await M.saveRegistry(repo, reg);
  return started;
}

// Salva in un commit sul ramo della task le modifiche non ancora in un commit (come fa l'unione), sotto il lucchetto
// della task: non mentre girano i suoi test o la si unisce. Per le correzioni (lib/fix.js): partono dal ramo della
// task, e il codice da correggere deve esserci; stando nella storia del ramo, all'unione non si duplica.
// true se ha fatto il commit.
async function commitPending(repoIn, id, note) {
  const repo = await mainWorktree(repoIn);
  const c = await holdBusy(repo, `task-${id}`, id);
  try {
    const t = (await M.loadRegistry(repo)).tasks.find(x => x.id === id);
    if (!t || !t.worktree) throw new UserError(L('La task non esiste più'));
    if (!await isDirty(t.worktree)) return false;
    await G.addAll(t.worktree);
    await G.git(t.worktree, ['commit', '-m', t.title, '-m', note]);
    return true;
  } finally { c.release(); }
}

async function isDirty(dir, { untracked = true } = {}) {
  const r = await G.out(dir, ['status', '--porcelain', untracked ? '--untracked-files=all' : '--untracked-files=no']);
  return r.split(/\r?\n/).filter(l => l && !l.endsWith('.maat/status.json')).length > 0;
}

// Controlli prima dell'unione, senza cambiare nulla. Restituisce un elenco di problemi (vuoto = si può unire).
// Dove si unisce: into (scelto all'unione) o il ramo da cui la task è partita. Tre casi (where):
// - 'here': il ramo è quello aperto nella cartella principale → si unisce lì; le tue modifiche non salvate restano, purché
//   non tocchino gli stessi file della task e nulla sia nell'area di stage (git lo garantisce; lo si controlla prima);
// - 'aside': il ramo non è aperto in nessuna cartella → si unisce in una cartella temporanea e si sposta il ramo solo se
//   nel frattempo nessuno l'ha mosso: la cartella principale non si tocca;
// - aperto in un'altra cartella (un altro worktree) → non si unisce da qui, lo si dice.
async function mergeCheck(repoIn, id, { into = null } = {}) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) return { problems: [L('La task non esiste più')] };
  const base = into || await taskBase(repo, reg, t);
  const problems = [];
  let where = 'here', mainDirty = [], scm = 0; // scm: un problema della cartella principale, che si risolve dal Controllo del codice sorgente
  if (!(await branchExists(repo, base))) problems.push(L('Il ramo «{0}» non esiste in questo repository.', base));
  else {
    const wts = await G.worktrees(repo);
    const open = wts.find(w => w.branch === base);
    if (!open) where = 'aside';
    else if (path.normalize(open.path).toLowerCase() !== path.normalize(repo).toLowerCase()) problems.push(L('Il ramo «{0}» è aperto in un\'altra cartella ({1}): unisci da lì, oppure scegli un altro ramo.', base, open.path));
    else {
      if ((await G.git(repo, ['diff', '--cached', '--quiet'], { allowFail: true })).code !== 0) scm = problems.push(L('Nella cartella principale ci sono modifiche nell\'area di stage (git add): salvale in un commit o toglile dallo stage, poi riprova.'));
      // -z: nomi così come sono (accenti, spazi), e l'uscita grezza (le righe iniziano con uno spazio, da non perdere)
      const parts = (await G.git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).stdout.split('\0');
      for (let i = 0; i < parts.length; i++) { const e = parts[i]; if (!e || e.length < 4) continue; mainDirty.push(e.slice(3)); if (e[0] === 'R' || e[0] === 'C') i++; }
    }
  }
  if (t.waitingFor && reg.tasks.some(x => x.id === t.waitingFor && !x.merged)) problems.push(L('Prima va unita la task che questa aspetta.'));
  // una correzione che contiene il codice di altre task (lib/fix.js) si unisce dopo di loro: prima porterebbe in main
  // anche il loro codice
  for (const a of t.mergeAfter || []) {
    const s = reg.tasks.find(x => x.id === a.id);
    if (!s) problems.push(L('Questa correzione contiene il codice di «{0}», che è stata eliminata senza essere unita: unendola porterei anche quel codice. Scartala, o uniscila a mano con git.', a.title || a.id));
    else if (!s.merged) problems.push(L('Prima va unita «{0}»: questa correzione parte dal suo codice.', s.title));
    // annullata dopo l'unione: in main il codice da correggere non c'è più, la correzione entrerebbe da sola
    else if (s.reverted) problems.push(L('«{0}» è stata unita e poi annullata: questa correzione corregge il suo codice, che in main non c\'è più. Scartala, o uniscila a mano con git.', s.title));
  }
  let conflicts = [];
  if (!problems.length && t.worktree) {
    const snap = await M.snapshotCommit({ worktree: t.worktree });
    const sim = await G.simulateMerge(repo, base, snap);
    if (!sim.clean) { conflicts = sim.conflicts; problems.push(L('Conflitto in {0}.', sim.conflicts.join(', '))); }
    // le tue modifiche non salvate nella cartella principale non devono toccare i file che l'unione cambia
    if (!problems.length && mainDirty.length) {
      const touched = new Set((await G.git(repo, ['diff', '--name-only', '-z', `${base}...${snap}`])).stdout.split('\0').filter(Boolean));
      const clash = mainDirty.filter(f => touched.has(f));
      if (clash.length) scm = problems.push(L('Nella cartella principale hai modifiche non salvate negli stessi file che la task cambia: {0}. Salvale in un commit o mettile da parte, poi riprova.', clash.slice(0, 6).join(', ') + (clash.length > 6 ? '…' : '')));
    }
  }
  const dirty = t.worktree ? await isDirty(t.worktree) : false;
  return { problems, conflicts, dirty, base, where, mainDirty: mainDirty.length, scm: !!scm, task: t, repo };
}
async function baseFor(repoIn, t) { const repo = await mainWorktree(repoIn); return taskBase(repo, await M.loadRegistry(repo), t); }
// I rami locali (senza quelli delle task, maat/*), con quello aperto nella cartella principale e quello del progetto in testa
async function localBranches(repoIn) {
  const repo = await mainWorktree(repoIn);
  const all = (await G.out(repo, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads'])).split(/\r?\n/).filter(b => b && !b.startsWith('maat/'));
  return { all, current: await G.currentBranch(repo), project: await G.mainBranch(repo) };
}
async function branchExists(repo, b) {
  if (!b || typeof b !== 'string' || b.startsWith('-') || !/^[\w./-]+$/.test(b)) return false;
  return (await G.git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], { allowFail: true })).code === 0;
}
// Il ramo in cui una task si unisce, se non si sceglie altro: quello da cui è partita (base, dalla 0.18.2); per le task
// nate dal ramo di un'altra, quello della task d'origine; altrimenti il ramo principale del progetto.
async function taskBase(repo, reg, t, seen = new Set()) {
  if (t.base && await branchExists(repo, t.base)) return t.base;
  if (t.startedFrom && !seen.has(t.id)) { seen.add(t.id); const f = reg.tasks.find(x => x.id === t.startedFrom); if (f) return taskBase(repo, reg, f, seen); }
  return G.mainBranch(repo);
}

// Unisce la task nel ramo principale. Salva prima in un commit le modifiche della task, se ce ne sono.
// check (facoltativo): riverifica finale chiamata sotto i lucchetti, subito prima di unire; se restituisce un testo non si
// unisce niente e si lancia un UserError con stale = true. opts.gate (facoltativo, MAAT-02 0.19.5): vedi mergeIn.
async function mergeTask(repoIn, id, check = null, opts = {}) {
  return withMainLock(repoIn, id, ({ merge }) => merge(id, check, opts));
}

// Esclusioni (tabella in model.js, claimBusy): niente parte senza il suo segnale scritto, e nessuna è rientrante.
// Il ramo principale tenuto da una pubblicazione (deployRun: chiave «merge», what «deploy …»): lo si dice per quello che è.
function deployBusyText(c) {
  if (!(c && c.by && /^deploy\b/.test(String(c.by.what || '')))) return '';
  return c.here ? L('È in corso una pubblicazione di questo progetto in questa finestra: unione, annullamento e ricezione aspettano che finisca.') : L('È in corso una pubblicazione di questo progetto in un\'altra finestra di VS Code: unione, annullamento e ricezione aspettano che finisca.');
}
function busyText(key, c) {
  if (c.error) return L('Non riesco a segnare l\'operazione come in corso ({0}): non procedo.', c.error.message);
  if (key === 'merge' && deployBusyText(c)) return deployBusyText(c);
  if (c.conflict && c.conflict.startsWith('test-')) return L('Sono in corso i test di «{0}»: aspetta che finiscano, poi riprova.', (c.by && c.by.what) || c.conflict.slice(5));
  if (key === 'merge') return c.here ? L('Un\'unione o un annullamento è già in corso in questa finestra: aspetta che finisca, poi riprova.') : L('Un\'altra finestra di VS Code sta unendo una task o annullando un\'unione in questo progetto: riprova tra poco.');
  return c.here ? L('Questa task è già in fase di unione o rimozione in questa finestra: aspetta che finisca.') : L('Un\'altra finestra di VS Code sta unendo o togliendo questa task: riprova tra poco.');
}
async function holdBusy(repo, key, what) {
  const c = await M.claimBusy(repo, key, what);
  if (!c.ok) { const e = new UserError(busyText(key, c)); e.busy = true; throw e; }
  return c;
}
// Tiene il ramo principale (chiave «merge») per tutto fn: unione, unioni in sequenza, annullamento. fn riceve merge(id),
// che unisce una task sotto questo stesso lucchetto (con anche quello della task: non mentre girano i suoi test).
async function withMainLock(repoIn, what, fn) {
  const repo = await mainWorktree(repoIn);
  const main = await holdBusy(repo, 'merge', what);
  const merge = async (id, check = null, opts = {}) => {
    const t = await holdBusy(repo, `task-${id}`, id);
    try {
      const why = check ? await check() : null;
      if (why) { const e = new UserError(why); e.stale = true; throw e; }
      return await mergeTaskNow(repoIn, id, opts);
    } finally { t.release(); }
  };
  try { return await fn({ merge }); } finally { main.release(); }
}
// Identità della task nel commit d'unione: la riga «Maat-Task: <id>» in fondo al messaggio (unioni dalla 0.14.4).
const TASK_TRAILER = 'Maat-Task';
async function mergeIdentity(repo, commit) {
  const msg = (await G.git(repo, ['log', '-1', '--format=%B', commit])).stdout;
  const m = new RegExp(`^${TASK_TRAILER}: (\\S+)\\s*$`, 'm').exec(msg);
  return { subject: msg.split('\n')[0].trim(), taskId: m ? m[1] : null };
}
// expectTree, expectBase (facoltativi, MAAT-02/05): l'unione automatica unisce solo il codice che ha provato. Dopo il
// commit delle modifiche della task, il contenuto della sua cima (senza .maat/) deve essere expectTree e il ramo di
// destinazione essere ancora a expectBase; altrimenti non si unisce niente (UserError con stale, e moving se è cambiata la
// task). Si unisce la cima letta e controllata (il suo sha), non il nome del ramo, che potrebbe spostarsi nel frattempo.
async function mergeTaskNow(repoIn, id, { into = null, expectTree = null, expectBase = null, gate = null } = {}) {
  const c = await mergeCheck(repoIn, id, { into });
  if (c.problems.length) throw new UserError(c.problems.join(' '));
  const { task: t, repo: mainRepo, base } = c;
  // ramo non aperto in nessuna cartella: si unisce in una cartella temporanea staccata, poi il ramo si sposta solo se è
  // ancora dov'era (update-ref con il valore atteso). La cartella principale non si tocca.
  let repo = mainRepo, tmp = null;
  if (c.where === 'aside') {
    // il pid nel nome: rimasta per un crash a metà, la toglie combine.cleanStale all'avvio successivo
    tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), `maat-unione-${process.pid}-`));
    fs.rmdirSync(tmp); // git worktree add vuole creare la cartella lui
    await G.git(mainRepo, ['worktree', 'add', '--detach', '-q', tmp, `refs/heads/${base}`]);
    repo = tmp;
  }
  try {
    return await mergeIn(c, repo, mainRepo, base, t, id, tmp, { expectTree, expectBase, gate });
  } finally {
    if (tmp) { await G.git(mainRepo, ['worktree', 'remove', '--force', tmp], { allowFail: true }); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* resta in .git, non disturba */ } await G.git(mainRepo, ['worktree', 'prune'], { allowFail: true }); }
  }
}
// gate (facoltativo, MAAT-02 0.19.5): funzione SINCRONA che dice se l'operazione è ancora autorizzata (null) o perché non
// lo è più (un testo). Si chiama prima del commit delle modifiche della task e subito prima di «git merge», senza nessuna
// attesa fra la sua risposta e l'avvio di git (G.git avvia il processo nella stessa chiamata): è il punto di non ritorno.
// Un rifiuto: UserError con stale e revoked, niente è stato unito.
async function mergeIn(c, repo, mainRepo, base, t, id, tmp, { expectTree = null, expectBase = null, gate = null } = {}) {
  const pass = () => { const why = gate ? gate() : null; if (why) { const e = new UserError(why); e.stale = true; e.revoked = true; throw e; } };
  const refs = t.issue ? ['-m', `Refs #${t.issue.number}`] : []; // collega l'Issue di GitHub senza chiuderla
  // il motivo detto da git o dall'aggancio (stderr prima), senza le righe di servizio di git
  const lastLine = r => {
    const pick = s => String(s || '').split('\n').map(x => x.trim()).filter(x => x && !/^(hint:|Not committing merge|Automatic merge failed)/i.test(x));
    const l = pick(r.stderr).length ? pick(r.stderr) : pick(r.stdout);
    return l.slice(-2).join(' — ').replace(/[.\s]+$/, '');
  };
  if (c.dirty) {
    pass();
    await G.addAll(t.worktree);
    // un aggancio del repository (pre-commit, commit-msg) può rifiutare il commit: lo si dice, i file restano com'erano
    const cr = await G.git(t.worktree, ['commit', '-m', t.title, '-m', `Richiesta: ${t.request}`, ...refs], { allowFail: true });
    if (cr.code !== 0) throw new UserError(L('Git non ha salvato le modifiche di «{0}» nel suo ramo: {1}. Niente è stato unito; sistema e riprova.', t.title, lastLine(cr)));
  }
  // Il commit d'unione è solo quello creato da questa unione: genitori = cima di prima + cima della task. Se la task
  // non porta niente (già contenuta), git non crea commit e non si registra niente da annullare.
  const before = await G.revParse(repo, 'HEAD');
  const tip = await G.revParse(repo, t.branch);
  const stale = (msg, why) => { const e = new UserError(msg); e.stale = true; e[why] = true; return e; };
  if (expectBase && before !== expectBase) throw stale(L('Il ramo «{0}» si è spostato dopo la prova di «{1}»: non unisco un codice che non ho provato.', base, t.title), 'baseMoved');
  if (expectTree && (await G.contentOf(repo, tip).catch(() => null)) !== expectTree) throw stale(L('Il codice di «{0}» è cambiato dopo la prova: non unisco un codice che non ho provato.', t.title), 'moving');
  // Un'unione rifiutata (aggancio commit-msg del repository, conflitto non previsto) lascerebbe il ramo principale a metà
  // unione, con MERGE_HEAD e i file della task nell'indice: ogni operazione dopo verrebbe rifiutata. Se HEAD non si è
  // mosso, si torna a com'era con «merge --abort» (solo l'unione appena iniziata da qui) e lo si dice.
  pass(); // PUNTO DI NON RITORNO: da qui in poi niente attese prima che git parta
  const mr = await G.git(repo, ['merge', '--no-ff', '-m', `Maat: ${t.title}`, ...refs, '-m', `${TASK_TRAILER}: ${id}`, tip], { allowFail: true });
  if (mr.code !== 0) {
    const now = await G.revParse(repo, 'HEAD').catch(() => null);
    const mh = await G.git(repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true });
    let undone = false;
    if (now === before && mh.code === 0) undone = (await G.git(repo, ['merge', '--abort'], { allowFail: true })).code === 0;
    throw new UserError(undone || (now === before && mh.code !== 0)
      ? L('Git non ha completato l\'unione di «{0}» in {1}: {2}. Il ramo principale è rimasto com\'era.', t.title, base, lastLine(mr))
      : L('Git non ha completato l\'unione di «{0}» in {1}: {2}. Controlla lo stato del ramo principale (git status) prima di continuare.', t.title, base, lastLine(mr)));
  }
  const commit = await G.revParse(repo, 'HEAD');
  if (tmp && commit !== before) {
    // il ramo si sposta sul risultato solo se nessuno l'ha mosso nel frattempo
    const ur = await G.git(mainRepo, ['update-ref', '-m', `Maat: ${t.title}`, `refs/heads/${base}`, commit, before], { allowFail: true });
    if (ur.code !== 0) throw new UserError(L('Il ramo «{0}» è cambiato mentre univo «{1}»: non ho spostato niente. Riprova.', base, t.title));
  }
  repo = mainRepo;
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  const parents = commit === before ? [] : (await G.git(repo, ['rev-list', '--parents', '-n', '1', commit])).stdout.trim().split(/\s+/).slice(1);
  let own = parents.length === 2 && parents[0] === before && parents[1] === tip;
  let mc = own ? commit : null, mb = before;
  if (!own && commit === before) {
    // nessun commit nuovo: la task è già contenuta. Se è perché un'unione precedente di questa stessa cima non era stata
    // annotata (registro bloccato), la si ritrova nella storia: secondo genitore = cima esatta della task.
    const lines = (await G.git(repo, ['rev-list', '--merges', '--parents', '-n', '200', `refs/heads/${base}`])).stdout.trim().split('\n');
    // Solo se è davvero sua (una task nata dal ramo di un'altra, senza modifiche proprie, ha la stessa cima ma l'unione
    // non è sua): la riga «Maat-Task: id» del messaggio con l'id di questa task. Le unioni scritte prima di quella riga
    // si riconoscono dal titolo solo se nessun'altra task ha lo stesso titolo e nessuna le registra già.
    const claimed = new Set(reg.tasks.filter(x => x.id !== id && x.mergeCommit).map(x => x.mergeCommit));
    const sameTitle = reg.tasks.some(x => x.id !== id && x.title === t.title);
    for (const x of lines.map(l => l.trim().split(/\s+/)).filter(x => x.length === 3 && x[2] === tip)) {
      if (claimed.has(x[0])) continue;
      const { subject: subj, taskId } = await mergeIdentity(repo, x[0]);
      if (taskId ? taskId === id : !sameTitle && subj === `Maat: ${t.title}`) { own = true; mc = x[0]; mb = x[1]; break; }
    }
  }
  r.merged = true; r.mergedAt = Date.now(); r.mergeCommit = mc; r.mergedInto = base;
  r.mergeBase = mb; r.mergedTip = tip; r.emptyMerge = !own;
  await saveAfterGit(repo, reg, L('Unione di «{0}»', t.title), commit);
  await S.logEvent(repo, { type: 'merged', task: id, title: t.title, ...LE('Unita in {0}', base) });
  return { base, commit, before };
}

// Dopo un'operazione git riuscita il registro va salvato: se un'altra finestra lo tiene bloccato si riprova (di solito
// dura millisecondi); se non si riesce, lo si dice chiaramente: git l'ha fatta, il pannello non l'ha annotata.
async function saveAfterGit(repo, reg, what, commit) {
  const tries = Number(process.env.MAAT_STUDIO_SAVE_RETRIES || 2);
  for (let i = 0; ; i++) {
    try { return await M.saveRegistry(repo, reg); } catch (e) {
      if (e.code !== 'EMAATLOCK') throw e;
      if (i >= tries) throw new UserError(L('{0}: fatto in git (commit {1}), ma il registro di Maat Studio è bloccato da un\'altra finestra e non l\'ho annotato. Il pannello può mostrarla come prima: chiudi le altre finestre di VS Code su questo progetto e riprova l\'operazione, che lo annota.', what, String(commit).slice(0, 8)));
      await new Promise(res => setTimeout(res, 1000));
    }
  }
}

// Annulla l'unione di una task unita dal pannello: un commit nuovo che toglie le sue modifiche (git revert del
// commit d'unione), la storia resta. Con conflitti torna com'era (--abort) e lo dice. Mai su una cartella sporca.
async function revertTask(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const r = reg.tasks.find(x => x.id === id);
  if (!r || !r.merged) throw new UserError(L('La task non risulta unita.'));
  if (r.reverted) throw new UserError(L('L\'unione è già stata annullata.'));
  if (!r.mergeCommit && r.emptyMerge) throw new UserError(L('«{0}» è stata unita senza portare nessuna modifica: niente da annullare.', r.title));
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
  // Deve essere proprio l'unione di questa task: due genitori, il secondo la cima della task (registri nuovi) oppure,
  // nei registri vecchi senza la cima, il messaggio «Maat: titolo» che Maat Studio scrive unendo.
  const parents = (await G.git(repo, ['rev-list', '--parents', '-n', '1', r.mergeCommit])).stdout.trim().split(/\s+/).slice(1);
  const { subject, taskId } = await mergeIdentity(repo, r.mergeCommit);
  const own = parents.length === 2 && (r.mergedTip ? parents[1] === r.mergedTip && (!r.mergeBase || parents[0] === r.mergeBase) : subject === `Maat: ${r.title}`);
  if (!own) throw new UserError(L('Il commit registrato ({0}) non è l\'unione di «{1}»: non annullo niente, per non togliere lavoro che con la task non c\'entra.', r.mergeCommit.slice(0, 8), r.title));
  // Registri scritti dalle versioni precedenti: lo stesso commit d'unione può risultare di due task (una nata dal ramo
  // dell'altra). È di quella il cui titolo è nel messaggio; se non si capisce, non si annulla niente.
  const others = reg.tasks.filter(x => x.id !== id && x.mergeCommit === r.mergeCommit && !x.reverted);
  if (others.length && (subject !== `Maat: ${r.title}` || others.some(x => subject === `Maat: ${x.title}`))) throw new UserError(L('Il commit d\'unione registrato per «{0}» è l\'unione di «{1}»: annullarlo toglierebbe il suo lavoro. Non annullo niente.', r.title, others[0].title));
  // dalla 0.14.4 il commit dice di quale task è: se è di un'altra, non si tocca
  if (taskId && taskId !== r.id) throw new UserError(L('Il commit registrato ({0}) è l\'unione di un\'altra task: non annullo niente, per non togliere lavoro che con «{1}» non c\'entra.', r.mergeCommit.slice(0, 8), r.title));
  // commit scritto prima: se più task unite hanno lo stesso titolo, non si può dire di quale sia
  if (!taskId && reg.tasks.some(x => x.id !== r.id && x.title === r.title && x.merged)) throw new UserError(L('Ci sono più task unite con il titolo «{0}» e il commit d\'unione ({1}) non dice di quale sia: non annullo niente.', r.title, r.mergeCommit.slice(0, 8)));
  const before = await G.revParse(repo, 'HEAD');
  const run = await G.git(repo, ['revert', '--no-edit', '-m', '1', r.mergeCommit], { allowFail: true });
  if (run.code !== 0) {
    await G.git(repo, ['revert', '--abort'], { allowFail: true });
    const why = /conflict/i.test(run.stdout + run.stderr) ? L('le sue modifiche si intrecciano con lavori arrivati dopo (conflitti)') : (run.stderr || run.stdout).trim().split('\n').pop();
    throw new UserError(L('Non posso annullare «{0}»: {1}. Non ho cambiato niente.', r.title, why));
  }
  const commit = await G.revParse(repo, 'HEAD');
  if (commit === before) throw new UserError(L('git non ha creato il commit di annullamento per «{0}»: non ho cambiato niente.', r.title));
  r.reverted = true; r.revertedAt = Date.now(); r.revertCommit = commit;
  await saveAfterGit(repo, reg, L('Annullamento di «{0}»', r.title), commit);
  await S.logEvent(repo, { type: 'reverted', task: id, title: r.title, ...LE('Unione annullata (git revert)') });
  return { commit };
}
// L'annullamento tiene il ramo principale come l'unione: mai insieme a un'unione o a un altro annullamento.
async function revertTaskLocked(repoIn, id) {
  return withMainLock(repoIn, id, () => revertTask(repoIn, id));
}

// Toglie worktree e ramo di una task. Si rifiuta se ci sono modifiche non unite, a meno di force.
// Mai mentre la stessa task si unisce o girano i suoi test (chiave task-<id>).
// Toglie una cartella che non è più un worktree (resti di una rimozione). null se non c'è più; il percorso se resta
// (un programma la tiene aperta: di solito il terminale, che si chiude un attimo dopo).
function purgeDir(dir) {
  try { if (fs.existsSync(path.join(dir, '.git'))) return dir; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); } catch { /* occupata */ }
  return fs.existsSync(dir) ? dir : null;
}
async function removeTask(repoIn, id, opts) {
  const c = await holdBusy(await mainWorktree(repoIn), `task-${id}`, id);
  try { return await removeTaskNow(repoIn, id, opts); } finally { c.release(); }
}
async function removeTaskNow(repoIn, id, { force = false } = {}) {
  const repo = await mainWorktree(repoIn);
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === id);
  if (!t) throw new UserError(L('La task non esiste più'));
  // la cartella è ancora un worktree di questo repository? Una rimozione a metà (su Windows, un programma con la cartella
  // aperta: git toglie .git e una parte dei file, poi si ferma) lascia una cartella che non è più un repository: git
  // status lì girerebbe sul repository che la contiene, o fallirebbe, e la task non si toglierebbe più.
  const registered = async () => { try { return (await G.worktrees(repo)).some(w => path.normalize(w.path).toLowerCase() === path.normalize(t.worktree).toLowerCase()); } catch { return true; } };
  let leftover = null, backup = null;
  // prima di cancellare il lavoro non unito: una copia in git (commit + modifiche non salvate, file nuovi compresi) in
  // refs/maat-backup/<id>, fuori dai rami. Si recupera con «git branch <nome> refs/maat-backup/<id>». Mai sopra una copia
  // che c'è già (nome con un suffisso), e riletta prima di cancellare qualcosa. Con la cartella sparita (o non più un
  // worktree) si salva il ramo: prima -D lo cancellava senza copia. I file ignorati da git (.env…) non entrano nella copia.
  const keep = async sha => {
    let ref = `refs/maat-backup/${id}`;
    if ((await G.git(repo, ['rev-parse', '-q', '--verify', ref], { allowFail: true })).code === 0) ref += `-${Date.now().toString(36)}`;
    await G.git(repo, ['update-ref', '-m', `Maat Studio: copia di «${t.title}» prima dell'eliminazione`, ref, sha, '']);
    const back = (await G.git(repo, ['rev-parse', '-q', '--verify', `${ref}^{commit}`], { allowFail: true })).stdout.trim();
    if (back !== sha) throw new Error(L('la copia {0} non si rilegge', ref));
    return ref;
  };
  if (force && !t.merged) {
    try {
      if (t.worktree && fs.existsSync(t.worktree) && (await registered())) backup = await keep(await M.snapshotCommit({ worktree: t.worktree }));
      else {
        const tip = (await G.git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${t.branch}^{commit}`], { allowFail: true })).stdout.trim();
        if (tip) backup = await keep(tip);
      }
    } catch (e) { throw new UserError(L('Non riesco a salvare una copia del lavoro di «{0}» prima di cancellarlo ({1}): non cancello niente.', t.title, String(e.message).split('\n')[0])); }
  }
  if (t.worktree && fs.existsSync(t.worktree) && !(await registered())) {
    await G.git(repo, ['worktree', 'prune'], { allowFail: true });
    leftover = t.worktree; // non si cancella da qui: dentro può esserci lavoro; lo si dice
  } else if (t.worktree && fs.existsSync(t.worktree)) {
    if (!force && await isDirty(t.worktree)) throw new UserError(L('Il worktree ha modifiche non unite. Uniscile o conferma l\'eliminazione forzata.'));
    try { S.removeMeta(path.join(t.worktree, '.maat', 'status.json')); } catch { /* assente, o .maat è un collegamento: non si segue */ }
    const rm = await G.git(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), t.worktree], { allowFail: true });
    if (rm.code !== 0) {
      if (await registered()) throw new UserError(L('Non riesco a togliere la cartella della task: {0}. Un programma la sta usando (un terminale, un server, l\'editor)? Chiudilo e riprova.', String(rm.stderr || '').trim().split('\n').pop()));
      await G.git(repo, ['worktree', 'prune'], { allowFail: true });
      if (fs.existsSync(t.worktree)) leftover = t.worktree;
    }
    // con la copia salvata, i resti della cartella (git a volte non riesce a cancellare tutto su Windows) si tolgono qui
    if (leftover && backup) leftover = purgeDir(leftover);
  } else if (t.worktree) {
    // cartella già sparita (tolta a mano, rimozione a metà): git la ricorda ancora e il ramo risulterebbe «in uso»
    await G.git(repo, ['worktree', 'prune'], { allowFail: true });
  }
  const del = await G.git(repo, ['branch', force ? '-D' : '-d', t.branch], { allowFail: true });
  if (del.code !== 0 && !force && !/not found/.test(del.stderr)) {
    throw new UserError(L('Il ramo {0} non è unito: non lo cancello. Usa l\'eliminazione forzata se sei sicuro.', t.branch));
  }
  // i suoi punti di ripristino (lib/checkpoints.js) servono solo finché c'è la cartella
  await require('./checkpoints').removeAll(repo, id).catch(() => {});
  // una task unita dal pannello resta nell'elenco (senza worktree e ramo): così l'unione si può ancora annullare
  if (t.merged && t.mergeCommit) t.worktree = null;
  else {
    reg.tasks = reg.tasks.filter(x => x.id !== id);
    // le istantanee delle sue revisioni indipendenti (lib/second-review.js); copia e stato li toglie il pannello (sweep),
    // che prima chiude un revisore ancora aperto
    await require('./second-review').dropRefs(repo, id).catch(() => {});
  }
  for (const x of reg.tasks) if (x.waitingFor === id) x.waitingFor = null;
  await M.saveRegistry(repo, reg);
  await S.logEvent(repo, { type: 'removed', task: id, title: t.title, ...(t.merged ? LE('Worktree e ramo tolti') : backup ? LE('Annullata e cancellata: copia del lavoro in {0}', backup) : LE('Eliminata')) });
  return { leftover, backup };
}

// Task la cui cartella è stata cancellata a mano (lib/model.js, lost). Prima sparivano in silenzio o restavano con un
// «Riprendi» che falliva. Due uscite: ricreare la cartella dal ramo (i commit ci sono; le modifiche non salvate in un
// commit erano nella cartella), oppure toglierla dalla lista lasciando il ramo in git.
async function restoreTask(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const c = await holdBusy(repo, `task-${id}`, id);
  try {
    const reg = await M.loadRegistry(repo);
    const t = reg.tasks.find(x => x.id === id);
    if (!t || !t.worktree) throw new UserError(L('La task non esiste più'));
    if (fs.existsSync(t.worktree) && fs.readdirSync(t.worktree).length) throw new UserError(L('La cartella {0} c\'è già e non è vuota: non la sovrascrivo.', t.worktree));
    if (!(await branchExists(repo, t.branch))) throw new UserError(L('Il ramo {0} non c\'è più: la cartella non si può ricreare. Togli la task dalla lista.', t.branch));
    await G.git(repo, ['worktree', 'prune'], { allowFail: true });
    await G.git(repo, ['worktree', 'add', t.worktree, t.branch]);
    G.relativeGitFile(t.worktree);
    await S.logEvent(repo, { type: 'restored', task: id, title: t.title, ...LE('Cartella ricreata dal ramo {0}', t.branch) });
    return { worktree: t.worktree, branch: t.branch };
  } finally { c.release(); }
}
// La cartella è una copia di lavoro registrata in git? (git worktree list, percorsi confrontati senza maiuscole su Windows)
async function isWorktree(repo, dir) {
  const norm = p => { const x = path.resolve(p); return process.platform === 'win32' ? x.toLowerCase() : x; };
  try { return (await G.worktrees(repo)).some(w => norm(w.path) === norm(dir)); } catch { return true; } // nel dubbio: non è persa
}
async function forgetTask(repoIn, id) {
  const repo = await mainWorktree(repoIn);
  const c = await holdBusy(repo, `task-${id}`, id);
  try {
    const reg = await M.loadRegistry(repo);
    const t = reg.tasks.find(x => x.id === id);
    if (!t) throw new UserError(L('La task non esiste più'));
    try { AT.clear(ownAttachDir(repo, id)); } catch { /* resta */ }
    // una cartella rimasta vuota (git ha tolto la copia di lavoro, ma un terminale aperto lì la tiene su Windows) vale
    // come assente: la si toglie se si può (rmdir cancella solo una cartella vuota), altrimenti resta e basta
    if (t.worktree && fs.existsSync(t.worktree)) {
      let empty = false; try { empty = fs.readdirSync(t.worktree).length === 0; } catch { /* non leggibile: non è vuota */ }
      if (!empty) {
        const live = await isWorktree(repo, t.worktree);
        throw new UserError(live ? L('La cartella della task c\'è ancora: per toglierla usa «Annulla e cancella».') : L('La cartella {0} non è più una copia di lavoro di git ma contiene ancora dei file: guardali e cancellala tu, poi togli la task dall\'elenco.', t.worktree));
      }
      try { fs.rmdirSync(t.worktree); } catch { /* occupata (un terminale aperto lì): resta, vuota */ }
    }
    await G.git(repo, ['worktree', 'prune'], { allowFail: true });
    await require('./checkpoints').removeAll(repo, id).catch(() => {});
    await require('./second-review').dropRefs(repo, id).catch(() => {});
    reg.tasks = reg.tasks.filter(x => x.id !== id);
    for (const x of reg.tasks) if (x.waitingFor === id) x.waitingFor = null;
    await M.saveRegistry(repo, reg);
    const kept = t.branch && (await branchExists(repo, t.branch));
    await S.logEvent(repo, { type: 'removed', task: id, title: t.title, ...(kept ? LE('Tolta dalla lista: il ramo {0} resta in git', t.branch) : LE('Tolta dalla lista')) });
    return { branch: kept ? t.branch : null };
  } finally { c.release(); }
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

module.exports = { STOPS, busyText, deployBusyText, restoreTask, forgetTask, UserError, writeStatus, claudeArgs, SPEC_REL, ATTACH_REL, QUESTIONS_NOTE_REL, DEPTHS, ALT_NOTE, ENGINE_IDS, createTask, createAlternative, createAttempts, startReady, mergeCheck, mergeTask, revertTask, commitPending, removeTask, setEngine, setSession, setWaiting, mainWorktree, isDirty, taskBase, baseFor, branchExists, localBranches, purgeDir };
// sotto lucchetto (vedi withMainLock): fuori si vede solo la versione protetta
Object.assign(module.exports, { revertTask: revertTaskLocked, withMainLock });

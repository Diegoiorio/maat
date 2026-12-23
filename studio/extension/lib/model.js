'use strict';
// Il modello che il pannello disegna: progetti → task → fasi, file in comune, ordine di unione.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const S = require('./studio');
const SS = require('./sessions');

const STEPS = ['plan', 'code', 'review', 'try', 'done'];
const STATE_MAP = { running: 'run', waiting: 'you', stopped: 'stop', done: 'done' };

// ---------- registro delle task (nella cartella git comune, quindi uguale per tutti i worktree) ----------
async function registryPath(repo) { return path.join(await G.commonDir(repo), 'maat-studio', 'tasks.json'); }

async function loadRegistry(repo) {
  try { const j = JSON.parse(fs.readFileSync(await registryPath(repo), 'utf8')); return Array.isArray(j.tasks) ? j : { tasks: [] }; }
  catch { return { tasks: [] }; }
}

async function saveRegistry(repo, reg) {
  const p = await registryPath(repo);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2));
  fs.renameSync(tmp, p);
}

// Esclude i file di lavoro di Maat Studio da git, per tutti i worktree, senza toccare .gitignore.
const EXCLUDE = ['.maat/status.json', '.maat/studio/'];
async function ensureExcluded(repo) {
  const p = path.join(await G.commonDir(repo), 'info', 'exclude');
  let t = ''; try { t = fs.readFileSync(p, 'utf8'); } catch { /* nuovo */ }
  const have = new Set(t.split(/\r?\n/).map(l => l.trim()));
  const missing = EXCLUDE.filter(x => !have.has(x));
  if (!missing.length) return;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const head = have.has('# Maat Studio') ? '' : '# Maat Studio\n';
  fs.writeFileSync(p, t + (t && !t.endsWith('\n') ? '\n' : '') + head + missing.join('\n') + '\n');
}

// ---------- stato scritto da /maat:change ----------
function readStatus(worktree) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(worktree, '.maat', 'status.json'), 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
}

function recordNames(worktree) {
  try { return fs.readdirSync(path.join(worktree, '.maat')).filter(f => f.endsWith('.md')); } catch { return []; }
}

// Il registro scritto da /maat:change per QUESTA task: si saltano quelli già presenti al checkout (skip).
function findRecord(worktree, since, skip = []) {
  try {
    const dir = path.join(worktree, '.maat');
    const hits = fs.readdirSync(dir).filter(f => f.endsWith('.md') && !skip.includes(f))
      .map(f => ({ f: path.join(dir, f), t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .filter(x => x.t >= since).sort((a, b) => b.t - a.t);
    return hits.length ? hits[0].f : null;
  } catch { return null; }
}

// Fasi della task: un array di 5 stati (done|run|you|stop|block|todo) e lo stato complessivo.
function derivePhases({ status, record, alive, waitingFor, merged }) {
  if (merged) return { phase: STEPS.map(() => 'done'), st: 'merged', at: 4 };
  if (waitingFor) return { phase: ['block', 'todo', 'todo', 'todo', 'todo'], st: 'block', at: 0 };
  const stepIdx = status && STEPS.includes(status.step) ? STEPS.indexOf(status.step) : 0;
  // Il registro basta se lo stato manca o Claude è almeno alla revisione (la skill 2.0 non scrive «done»).
  if ((status && (status.step === 'done' || status.state === 'done')) || (record && (!status || STEPS.indexOf(status.step) >= 2))) {
    return { phase: STEPS.map(() => 'done'), st: 'done', at: 4 };
  }
  let cur = status ? (STATE_MAP[status.state] || 'run') : 'run';
  if (!alive && cur === 'run') cur = 'stop';
  const phase = STEPS.map((_, i) => i < stepIdx ? 'done' : i === stepIdx ? cur : 'todo');
  return { phase, st: cur, at: stepIdx };
}

function stateText(t) {
  const s = t.status || {};
  if (t.st === 'merged') return 'Unita in ' + t.base;
  if (t.st === 'block' && t.startError) return `Non è partita: ${t.startError}`;
  if (t.st === 'block') return `Aspetta che sia unita «${t.waitingForTitle}»`;
  if (t.st === 'done') return 'Fatta · pronta da unire';
  if (t.st === 'stop' && !t.alive && !(s.state === 'stopped')) return 'Sessione di Claude chiusa';
  if (s.note) return s.note;
  return { run: 'Claude sta lavorando', you: 'Aspetta la tua risposta', stop: 'Ferma' }[t.st] || '';
}

// ---------- la sessione di Claude dal suo trascritto ----------
function safeLive(cwd, sessionId) { try { return SS.read(cwd, { sessionId }); } catch { return null; } }

const IDLE_MS = 6 * 60 * 1000;
// Cosa sta facendo adesso (se Claude non l'ha scritto nello stato) e se la sessione sembra ferma.
function liveExtras(t) {
  const L = t.live;
  t.idleMin = 0;
  if (!L) return;
  const lastAct = [...L.feed].reverse().find(x => x.kind !== 'say' && x.kind !== 'you');
  if (!t.now && t.st === 'run' && lastAct) t.now = `${lastAct.verb}${lastAct.text ? ' ' + lastAct.text : ''}`;
  if (!t.todo.length && L.todos && L.todos.length) t.todo = L.todos.map(x => ({ text: x.text, done: x.done }));
  if (t.st === 'run' && t.alive && L.lastAt && Date.now() - L.lastAt > IDLE_MS) t.idleMin = Math.round((Date.now() - L.lastAt) / 60000);
}

// ---------- file in comune ----------
function overlaps(tasks) {
  const act = tasks.filter(t => t.st !== 'merged');
  const res = [];
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j];
    const fa = new Map(a.files.map(f => [f.file, f])), common = [];
    if ((a.altOf || a.id) === (b.altOf || b.id)) continue; // proposte della stessa richiesta: è normale
    for (const f of b.files) if (fa.has(f.file)) common.push({ file: f.file, planned: fa.get(f.file).planned || f.planned });
    if (common.length) res.push({ kind: 'overlap', a: a.id, b: b.id, files: common.map(c => c.file), real: common.filter(c => !c.planned).map(c => c.file), planned: common.every(c => c.planned) });
  }
  for (const t of tasks) if (t.waitingFor && tasks.some(x => x.id === t.waitingFor)) res.push({ kind: 'dep', a: t.waitingFor, b: t.id });
  return res;
}

// ---------- ordine di unione e simulazione ----------
function mergeOrder(tasks) {
  const rank = { done: 0, try: 1, review: 2, code: 3, plan: 4 };
  const act = tasks.filter(t => t.st !== 'merged' && !t.altState); // le proposte si scelgono a mano
  const score = t => (t.st === 'done' ? 0 : 1 + (4 - t.at)) * 10 + (t.st === 'block' ? 50 : 0);
  const sorted = [...act].sort((a, b) => score(a) - score(b) || a.created - b.created);
  // le dipendenze prima di chi le aspetta
  const out = [], seen = new Set();
  const visit = t => { if (seen.has(t.id)) return; seen.add(t.id); const d = t.waitingFor && act.find(x => x.id === t.waitingFor); if (d) visit(d); out.push(t); };
  sorted.forEach(visit);
  void rank;
  return out;
}

// Snapshot del worktree (commit + modifiche non committate) in un commit temporaneo, senza toccare l'indice vero.
async function snapshotCommit(t) {
  const os = require('os');
  const idx = path.join(os.tmpdir(), `maat-studio-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const env = { ...process.env, GIT_INDEX_FILE: idx };
  const run = (args) => new Promise((res, rej) => require('child_process').execFile('git', args, { cwd: t.worktree, env, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(se || e.message)) : res(so.trim())));
  try {
    await run(['read-tree', 'HEAD']);
    await run(['add', '-A']);
    const tree = await run(['write-tree']);
    const headTree = await run(['rev-parse', 'HEAD^{tree}']);
    if (tree === headTree) return run(['rev-parse', 'HEAD']);
    return await run(['commit-tree', tree, '-p', 'HEAD', '-m', 'maat-studio: istantanea']);
  } finally { try { fs.unlinkSync(idx); } catch { /* già tolto */ } }
}

async function simulate(repo, base, ordered) {
  let cur = await G.revParse(repo, base);
  const results = {};
  for (const t of ordered) {
    if (t.st === 'block') { results[t.id] = { kind: 'wait', text: `Partirà dopo «${t.waitingForTitle}»` }; continue; }
    if (!t.files.some(f => !f.planned)) { results[t.id] = { kind: 'none', text: 'Ancora nessuna modifica' }; continue; }
    try {
      const snap = await snapshotCommit(t);
      const sim = await G.simulateMerge(repo, cur, snap);
      if (sim.clean) {
        cur = await G.tempCommit(repo, sim.tree, [cur, snap]);
        results[t.id] = { kind: 'ok', text: t.st === 'done' ? 'Unione pulita' : 'Per ora unione pulita' };
      } else {
        results[t.id] = { kind: 'ko', text: 'Conflitto', files: sim.conflicts };
      }
    } catch (e) { results[t.id] = { kind: 'err', text: 'Simulazione non riuscita: ' + e.message.split('\n')[0] }; }
  }
  return results;
}

// ---------- percentuale di completamento ----------
// Peso delle fasi: piano 15, codice e test 45, revisione 20, prova reale 15, registro 5.
const PHASE_START = [0, 15, 60, 80, 95], PHASE_WEIGHT = [15, 45, 20, 15, 5];
// File cambiati che il piano non prevedeva. Una voce del piano che finisce con «/» vale per tutta la cartella.
// Senza piano (nessun elenco di file nello stato) non si dice niente.
function outOfPlan(files, planned) {
  const plan = (Array.isArray(planned) ? planned : []).filter(p => typeof p === 'string' && p.trim()).map(p => p.trim().replace(/\\/g, '/').replace(/^\.\//, ''));
  if (!plan.length) return [];
  const inPlan = f => plan.some(p => p === f || (p.endsWith('/') && f.startsWith(p)));
  return files.filter(f => !f.planned && !f.file.startsWith('.maat/') && !inPlan(f.file.replace(/\\/g, '/'))).map(f => f.file);
}

function percent(t) {
  if (t.st === 'merged' || t.st === 'done') return 100;
  if (t.st === 'block') return 0;
  const at = Math.max(0, Math.min(4, t.at || 0)), s = t.status || {};
  let inner = t.st === 'run' ? 0.25 : 0.5;
  const todo = Array.isArray(s.todo) ? s.todo.filter(x => x && typeof x === 'object') : [];
  if (at === 1 && todo.length) inner = todo.filter(x => x.done).length / todo.length;
  let v = PHASE_START[at] + PHASE_WEIGHT[at] * inner;
  if (typeof s.progress === 'number' && isFinite(s.progress)) v = Math.max(PHASE_START[at], Math.min(PHASE_START[at] + PHASE_WEIGHT[at], s.progress));
  return Math.round(Math.max(0, Math.min(99, v)));
}

function projectPercent(tasks) {
  if (!tasks.length) return null;
  return Math.round(tasks.reduce((n, t) => n + t.percent, 0) / tasks.length);
}

// Tempo passato in ogni fase, dalla cronologia degli stati.
function phaseTimes(events, now = Date.now()) {
  const out = [0, 0, 0, 0, 0];
  const st = events.filter(e => e.type === 'status' && STEPS.includes(e.step));
  for (let i = 0; i < st.length; i++) {
    const end = i + 1 < st.length ? st[i + 1].at : now;
    if (st[i].state === 'running' || st[i].state === 'waiting') out[STEPS.indexOf(st[i].step)] += Math.max(0, end - st[i].at);
  }
  return out;
}

const list = (x, f) => Array.isArray(x) ? x.filter(f) : [];

// ---------- raccolta completa di un progetto ----------
// deep: ricalcola anche righe cambiate e commit (più lenti); altrimenti li riprende da prev.
async function collectProject(repo, { alive = new Set(), simulateMerges = true, deep = simulateMerges, prev = null } = {}) {
  const base = await G.mainBranch(repo);
  const reg = await loadRegistry(repo);
  const wts = await G.worktrees(repo);
  const mainWt = wts[0] ? wts[0].path : repo;
  const byPath = new Map(wts.map(w => [path.normalize(w.path).toLowerCase(), w]));
  const events = await S.readEvents(repo);
  const settings = await S.loadSettings(repo);
  const prevTask = id => prev && prev.tasks ? prev.tasks.find(x => x.id === id) : null;
  const tasks = [];
  for (const r of reg.tasks) {
    const wt = r.worktree && byPath.get(path.normalize(r.worktree).toLowerCase());
    const status = wt ? readStatus(r.worktree) : null;
    // Task della 0.1 senza elenco: valgono come già presenti i registri tracciati da git nel ramo principale.
    const skip = wt ? (r.preRecords || (await G.out(r.worktree, ['ls-tree', '--name-only', base, '.maat/']).catch(() => '')).split(/\r?\n/).map(x => x.replace(/^\.maat\//, '')).filter(Boolean)) : [];
    const record = wt && r.created ? findRecord(r.worktree, r.created, skip) : null;
    const waitingFor = r.waitingFor && (r.startError || reg.tasks.find(x => x.id === r.waitingFor && !x.merged)) ? r.waitingFor : null;
    if (!wt && !r.merged && !waitingFor) continue; // worktree rimosso a mano: la task sparisce
    const d = derivePhases({ status, record, alive: alive.has(r.id), waitingFor, merged: r.merged });
    let files = [];
    if (wt) {
      try { files = (await G.changedFiles(r.worktree, base)).map(f => ({ ...f, planned: false })); } catch { files = []; }
    }
    const pt = prevTask(r.id);
    let stats = null, commits = [];
    if (wt && (deep || !pt || pt.filesKey !== files.map(f => f.status + f.file).join('|'))) {
      try { stats = await G.lineStats(r.worktree, base, files.filter(f => f.uncommitted && f.status === 'A').map(f => f.file)); } catch { stats = null; }
      try { commits = await G.commits(r.worktree, base); } catch { commits = []; }
    } else if (pt) {
      stats = new Map(pt.files.filter(f => !f.planned).map(f => [f.file, { add: f.add, del: f.del }]));
      commits = pt.commits || [];
    }
    const filesKey = files.map(f => f.status + f.file).join('|');
    if (stats) for (const f of files) { const x = stats.get(f.file); if (x) { f.add = x.add; f.del = x.del; } }
    for (const p of (status && Array.isArray(status.files) ? status.files : [])) {
      if (typeof p === 'string' && !files.some(f => f.file === p)) files.push({ status: 'P', file: p, planned: true });
    }
    let spec = null;
    if (wt) { try { spec = fs.readFileSync(path.join(r.worktree, '.maat', 'studio', 'spec.md'), 'utf8'); } catch { /* richiesta breve */ } }
    const s = status || {};
    const t = {
      id: r.id, title: r.title, request: r.request, branch: r.branch, worktree: r.worktree, created: r.created, mode: r.mode, depth: r.depth || null,
      hasSpec: !!r.hasSpec, altOf: r.altOf || null, draftId: r.draftId || null, startedFrom: r.startedFrom || null, mergedAt: r.mergedAt || null, mergeCommit: r.mergeCommit || null, engine: r.engine || null, reverted: !!r.reverted, revertedAt: r.revertedAt || null,
      base, status, record, alive: alive.has(r.id), waitingFor, files, filesKey, commits, spec,
      preview: s.preview || r.preview || null, delicate: s.delicate || null,
      now: typeof s.now === 'string' ? s.now : null,
      todo: list(s.todo, x => x && typeof x === 'object' && x.text).map(x => ({ text: String(x.text), done: !!x.done })),
      tests: s.tests && typeof s.tests === 'object' ? { passed: Number.isFinite(s.tests.passed) ? s.tests.passed : null, failed: Number.isFinite(s.tests.failed) ? s.tests.failed : null, note: s.tests.note ? String(s.tests.note) : '' } : null,
      summary: typeof s.summary === 'string' ? s.summary : null,
      questions: S.questionsOf(status),
      testRuns: await S.testRuns(repo, r.id),
      live: wt && !r.merged ? safeLive(r.worktree) : null,
      ...d,
    };
    liveExtras(t);
    t.recordText = null;
    if (record) { try { t.recordText = fs.readFileSync(record, 'utf8').slice(0, 30000); } catch { /* sparito */ } }
    t.waitingForTitle = waitingFor ? (reg.tasks.find(x => x.id === waitingFor) || {}).title : null;
    t.startError = r.startError || null;
    t.state = stateText(t);
    t.percent = percent(t);
    t.events = events.filter(e => e.task === r.id).slice(-60);
    t.phaseTimes = phaseTimes(t.events);
    t.outOfPlan = outOfPlan(files, s.files);
    t.adds = files.reduce((n, f) => n + (f.add || 0), 0);
    t.dels = files.reduce((n, f) => n + (f.del || 0), 0);
    tasks.push(t);
  }
  const drafts = [];
  for (const dr of await S.listDrafts(repo)) {
    const key = 'd:' + dr.id;
    const ds = S.draftState(mainWt, dr, alive.has(key));
    if (ds.st === 'task' && !tasks.some(t => t.id === dr.taskId)) continue; // la task nata dalla bozza è stata tolta
    const s = ds.status || {};
    drafts.push({
      ...dr, st: ds.st, status: ds.status, spec: ds.spec, dir: ds.dir, alive: alive.has(key),
      questions: S.questionsOf(ds.status),
      ideas: list(s.ideas, x => x && typeof x === 'object' && x.title).map(x => ({ title: String(x.title), detail: String(x.detail || ''), pros: String(x.pros || ''), cons: String(x.cons || ''), recommended: !!x.recommended })),
      suggestions: list(s.suggestions, x => x && (typeof x === 'string' || x.text)).map(x => typeof x === 'string' ? { kind: 'idea', text: x } : { kind: String(x.kind || 'idea'), text: String(x.text) }),
      note: typeof s.note === 'string' ? s.note : null,
      events: events.filter(e => e.draft === dr.id).slice(-40),
      // Solo con l'id: nella cartella principale ci sono anche le sessioni dell'utente.
      live: dr.sessionId && ds.st !== 'task' ? safeLive(mainWt, dr.sessionId) : null,
    });
  }
  // Proposte della stessa richiesta: ognuna conosce le altre (anche quelle unite).
  const compares = new Map();
  for (const t of tasks) {
    const root = t.altOf || t.id;
    if (!compares.has(root)) compares.set(root, tasks.some(x => x !== t && (x.altOf || x.id) === root) ? S.readCompare(mainWt, root) : null);
    t.compare = compares.get(root);
    t.comparing = alive.has('c:' + root);
    const sib = tasks.filter(x => x !== t && (x.altOf || x.id) === root);
    t.alts = sib.map(x => x.id);
    const won = sib.find(x => x.st === 'merged');
    // da scegliere: fuori dall'ordine di unione finché non ne tieni una; superata: un'altra è stata unita
    t.altState = t.st === 'merged' || !sib.length ? null : won ? 'superseded' : 'choose';
    t.supersededBy = won ? won.title.replace(/ · proposta \d+$/, '') + (won.altOf ? (won.title.match(/ · proposta \d+$/) || [''])[0] : ' · proposta 1') : null;
    // la prima, accanto alle altre, si chiama anche lei «proposta 1»: nomi coerenti in tutte le viste
    if (sib.length && !t.altOf && !/ · proposta \d+$/.test(t.title)) t.title += ' · proposta 1';
    if (t.altState === 'choose' && t.st === 'done') t.state = `Fatta · una di ${sib.length + 1} proposte, da scegliere`;
    if (t.altState === 'superseded') t.state = `Superata: è stata unita «${t.supersededBy}»`;
  }
  const links = overlaps(tasks);
  const ordered = mergeOrder(tasks);
  const sim = simulateMerges ? await simulate(repo, base, ordered) : {};
  const testCommand = settings.testCommand || S.detectTestCommand(mainWt);
  const sync = await G.syncState(mainWt).catch(() => null);
  return {
    repo, name: path.basename(repo), base, tasks, drafts, links, order: ordered.map(t => t.id), sim,
    percent: projectPercent(tasks), events: events.slice(-120), testCommand, testCommandAuto: !settings.testCommand,
    rules: typeof settings.rules === 'string' ? settings.rules : '', sync,
  };
}

// ---------- utilità per creare task ----------
function slug(s) {
  const t = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (t.split('-').filter(Boolean).slice(0, 5).join('-') || 'task').slice(0, 40);
}

function titleFrom(request) {
  const one = request.split(/\r?\n/)[0].trim();
  return one.length > 60 ? one.slice(0, 57).replace(/\s+\S*$/, '') + '…' : one;
}

// Previsione grossolana dei file che una richiesta toccherà: parole della richiesta nei percorsi già cambiati da altre task.
function predictOverlap(request, tasks) {
  const STOP = new Set(['della', 'delle', 'degli', 'dello', 'nella', 'nelle', 'deve', 'devono', 'essere', 'solo', 'una', 'uno', 'per', 'con', 'che', 'non', 'the', 'and', 'with', 'from', 'pagina', 'volta', 'cliente', 'utente']);
  const words = new Set(request.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !STOP.has(w)));
  const stem = w => w.replace(/(i|e|o|a|s)$/, '');
  const stems = new Set([...words].map(stem));
  const hits = [];
  for (const t of tasks) {
    if (t.st === 'merged') continue;
    for (const f of t.files) {
      const toks = f.file.toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length >= 4);
      if (toks.some(x => stems.has(stem(x)))) hits.push({ task: t.id, title: t.title, file: f.file, state: t.state });
    }
  }
  return hits;
}

module.exports = {
  STEPS, loadRegistry, saveRegistry, ensureExcluded, readStatus, findRecord, recordNames, derivePhases, stateText, overlaps, mergeOrder,
  simulate, snapshotCommit, collectProject, slug, titleFrom, predictOverlap, percent, projectPercent, phaseTimes, outOfPlan,
};

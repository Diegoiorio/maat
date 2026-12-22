'use strict';
// Il modello che il pannello disegna: progetti → task → fasi, file in comune, ordine di unione.
const fs = require('fs');
const path = require('path');
const G = require('./git');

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
async function ensureExcluded(repo) {
  const p = path.join(await G.commonDir(repo), 'info', 'exclude');
  let t = ''; try { t = fs.readFileSync(p, 'utf8'); } catch { /* nuovo */ }
  if (!t.includes('.maat/status.json')) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, t + (t && !t.endsWith('\n') ? '\n' : '') + '# Maat Studio\n.maat/status.json\n');
  }
}

// ---------- stato scritto da /maat:change ----------
function readStatus(worktree) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(worktree, '.maat', 'status.json'), 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
}

function findRecord(worktree, since) {
  try {
    const dir = path.join(worktree, '.maat');
    const hits = fs.readdirSync(dir).filter(f => f.endsWith('.md'))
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
  if (record || (status && (status.step === 'done' || status.state === 'done'))) {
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
  if (t.st === 'block') return `Aspetta che sia unita «${t.waitingForTitle}»`;
  if (t.st === 'done') return 'Fatta · pronta da unire';
  if (t.st === 'stop' && !t.alive && !(s.state === 'stopped')) return 'Sessione di Claude chiusa';
  if (s.note) return s.note;
  return { run: 'Claude sta lavorando', you: 'Aspetta la tua risposta', stop: 'Ferma' }[t.st] || '';
}

// ---------- file in comune ----------
function overlaps(tasks) {
  const act = tasks.filter(t => t.st !== 'merged');
  const res = [];
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j];
    const fa = new Map(a.files.map(f => [f.file, f])), common = [];
    for (const f of b.files) if (fa.has(f.file)) common.push({ file: f.file, planned: fa.get(f.file).planned || f.planned });
    if (common.length) res.push({ kind: 'overlap', a: a.id, b: b.id, files: common.map(c => c.file), planned: common.every(c => c.planned) });
  }
  for (const t of tasks) if (t.waitingFor && tasks.some(x => x.id === t.waitingFor)) res.push({ kind: 'dep', a: t.waitingFor, b: t.id });
  return res;
}

// ---------- ordine di unione e simulazione ----------
function mergeOrder(tasks) {
  const rank = { done: 0, try: 1, review: 2, code: 3, plan: 4 };
  const act = tasks.filter(t => t.st !== 'merged');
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

// ---------- raccolta completa di un progetto ----------
async function collectProject(repo, { alive = new Set(), simulateMerges = true } = {}) {
  const base = await G.mainBranch(repo);
  const reg = await loadRegistry(repo);
  const wts = await G.worktrees(repo);
  const byPath = new Map(wts.map(w => [path.normalize(w.path).toLowerCase(), w]));
  const tasks = [];
  for (const r of reg.tasks) {
    const wt = r.worktree && byPath.get(path.normalize(r.worktree).toLowerCase());
    const status = wt ? readStatus(r.worktree) : null;
    const record = wt && r.created ? findRecord(r.worktree, r.created) : null;
    const waitingFor = r.waitingFor && reg.tasks.find(x => x.id === r.waitingFor && !x.merged) ? r.waitingFor : null;
    if (!wt && !r.merged && !waitingFor) continue; // worktree rimosso a mano: la task sparisce
    const d = derivePhases({ status, record, alive: alive.has(r.id), waitingFor, merged: r.merged });
    let files = [];
    if (wt) {
      try { files = (await G.changedFiles(r.worktree, base)).map(f => ({ ...f, planned: false })); } catch { files = []; }
    }
    for (const p of (status && Array.isArray(status.files) ? status.files : [])) {
      if (typeof p === 'string' && !files.some(f => f.file === p)) files.push({ status: 'P', file: p, planned: true });
    }
    const t = {
      id: r.id, title: r.title, request: r.request, branch: r.branch, worktree: r.worktree, created: r.created, mode: r.mode,
      base, status, record, alive: alive.has(r.id), waitingFor, files, preview: (status && status.preview) || r.preview || null,
      delicate: status && status.delicate ? status.delicate : null, ...d,
    };
    t.waitingForTitle = waitingFor ? (reg.tasks.find(x => x.id === waitingFor) || {}).title : null;
    t.state = stateText(t);
    tasks.push(t);
  }
  const links = overlaps(tasks);
  const ordered = mergeOrder(tasks);
  const sim = simulateMerges ? await simulate(repo, base, ordered) : {};
  return { repo, name: path.basename(repo), base, tasks, links, order: ordered.map(t => t.id), sim };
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
  STEPS, loadRegistry, saveRegistry, ensureExcluded, readStatus, findRecord, derivePhases, stateText, overlaps, mergeOrder,
  simulate, snapshotCommit, collectProject, slug, titleFrom, predictOverlap,
};

'use strict';
// Accesso a git: solo execFile con argomenti separati, mai una shell.
const { execFile, execFileSync } = require('child_process');
const path = require('path');

// timeout (ms, facoltativo): oltre, git si ferma e l'esito ha timedOut (per i comandi di rete, che possono aspettare
// una risposta che non arriverà mai). Senza timeout vale GIT_MS: prima un commit con la firma GPG (pinentry) o una
// credenziale chiesta senza terminale lasciava «Unisco…» acceso per sempre.
const GIT_MS = Number(process.env.MAAT_STUDIO_GIT_MS) || 10 * 60 * 1000;
function git(cwd, args, { allowFail = false, input, env, timeout } = {}) {
  const ms = timeout || GIT_MS;
  return new Promise((resolve, reject) => {
    // GIT_TERMINAL_PROMPT=0: git non chiede mai nome e password su un terminale che qui non c'è (resta il gestore
    // delle credenziali del sistema, con la sua finestra)
    const child = execFile('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: ms, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(env || {}) } }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      if (err && err.killed) {
        if (allowFail) return resolve({ code: code || 1, stdout, stderr, timedOut: true });
        const { L } = require('../media/i18n');
        const e = new Error(L('git {0} non ha risposto in {1} minuti e l\'ho fermato. Forse aspettava una password, una passphrase SSH o la firma del commit (GPG): fai l\'operazione una volta nel terminale, poi riprova.', args[0], Math.max(1, Math.round(ms / 60000))));
        e.code = code; e.stdout = stdout; e.stderr = stderr; e.timedOut = true;
        return reject(e);
      }
      if (err && !allowFail) {
        const e = new Error(`git ${args.join(' ')}: ${(stderr || err.message).trim()}`);
        e.code = code; e.stdout = stdout; e.stderr = stderr;
        return reject(e);
      }
      resolve({ code, stdout, stderr });
    });
    if (input !== undefined) { child.stdin.end(input); }
  });
}

async function out(cwd, args, o) { return (await git(cwd, args, o)).stdout.trim(); }

async function isRepo(dir) {
  const r = await git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
  return r.code === 0 ? r.stdout.trim() : null;
}

// La cartella git comune non cambia per una cartella di lavoro: la si chiede a git una volta ogni 30 s per cartella
// (prima: un processo git a ogni lettura di stato, cioè decine per task a ogni aggiornamento del pannello).
// Gli errori non si ricordano: una cartella che diventa un repository si vede subito.
const commonMemo = new Map();
const COMMON_TTL = 30000;
async function commonDir(repo) {
  const k = path.resolve(repo), hit = commonMemo.get(k);
  if (hit && Date.now() - hit.at < COMMON_TTL) return hit.v;
  const v = path.resolve(repo, await out(repo, ['rev-parse', '--git-common-dir']));
  if (commonMemo.size > 500) commonMemo.clear();
  commonMemo.set(k, { v, at: Date.now() });
  return v;
}

async function currentBranch(repo) {
  const r = await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true });
  return r.code === 0 ? r.stdout.trim() : null;
}

// Il ramo principale: main, master, o quello corrente della cartella principale. Le regole stanno in mainSteps, una
// volta sola: mainBranch le esegue con git asincrono (pannello), mainBranchSync con git sincrono (la verifica
// dell'unione automatica, MAAT-02): le due risposte non possono divergere.
const chosenName = settings => { const b = String((settings || {}).baseBranch || '').trim(); return b && /^[\w./-]+$/.test(b) && !b.startsWith('-') ? b : null; };
function* mainSteps(chosen) {
  // scelto per il progetto (scheda Git della Panoramica): per chi lavora su un ramo diverso da main, per esempio develop
  if (chosen && (yield ['rev-parse', '--verify', '--quiet', `refs/heads/${chosen}`]).code === 0) return chosen;
  for (const b of ['main', 'master']) if ((yield ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]).code === 0) return b;
  // senza main né master: il ramo predefinito del remoto (origin/HEAD, per esempio develop o trunk), se c'è anche in locale
  const o = yield ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'];
  const def = o.code === 0 ? o.stdout.trim().replace(/^origin\//, '') : '';
  if (def && def !== 'HEAD' && (yield ['rev-parse', '--verify', '--quiet', `refs/heads/${def}`]).code === 0) return def;
  const c = yield ['symbolic-ref', '--quiet', '--short', 'HEAD'];
  return (c.code === 0 && c.stdout.trim()) || 'HEAD';
}
async function mainBranch(repo) {
  let settings = null;
  try { settings = await require('./studio').loadSettings(repo); } catch { /* come senza scelta */ }
  const steps = mainSteps(chosenName(settings));
  for (let r = steps.next(); ; ) { if (r.done) return r.value; r = steps.next(await git(repo, r.value, { allowFail: true })); }
}
// git sincrono, per le letture che devono descrivere un solo istante (MAAT-02): risposta breve o niente. Un errore di git
// (codice d'uscita) torna come risultato; git che non parte o non risponde in tempo lancia un'eccezione.
function gitSync(cwd, args, { timeout = 3000 } = {}) {
  try {
    const stdout = execFileSync('git', args, { cwd, encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return { code: 0, stdout };
  } catch (e) {
    if (typeof e.status === 'number' && !e.signal) return { code: e.status, stdout: String(e.stdout || '') };
    throw e;
  }
}
// Come mainBranch, in modo sincrono, con le impostazioni già lette.
function mainBranchSync(repo, settings) {
  const steps = mainSteps(chosenName(settings));
  for (let r = steps.next(); ; ) { if (r.done) return r.value; r = steps.next(gitSync(repo, r.value)); }
}

// Il ramo principale scelto per il progetto (settings.json di Maat Studio, baseBranch), se esiste ancora in locale.
async function chosenBase(repo) {
  let b = '';
  try { b = chosenName(await require('./studio').loadSettings(repo)); } catch { return null; }
  if (!b) return null;
  return (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], { allowFail: true })).code === 0 ? b : null;
}
// Quanti commit ha il ramo della cartella principale che il ramo principale non ha (0 se è lo stesso ramo o è indietro).
async function aheadOfBase(repo, base) {
  const cur = await currentBranch(repo).catch(() => null);
  if (!cur || cur === base) return { branch: cur, ahead: 0 };
  const r = await git(repo, ['rev-list', '--count', `refs/heads/${base}..HEAD`], { allowFail: true });
  return { branch: cur, ahead: r.code === 0 ? Number(r.stdout.trim()) || 0 : 0 };
}
// I commit che una task porterebbe nel ramo principale senza averli fatti lei: quelli del suo ramo che stanno anche su un
// altro ramo locale (per esempio un merge di develop fatto dall'agente nella cartella della task).
// → un numero (0 = nessuno), oppure null se git non ha risposto: una verifica non riuscita non vale mai «nessuno».
async function foreignCommits(repo, base, branch) {
  const all = await git(repo, ['rev-list', '--count', `refs/heads/${base}..refs/heads/${branch}`], { allowFail: true });
  const own = await git(repo, ['rev-list', '--count', `refs/heads/${branch}`, '--not', `refs/heads/${base}`, `--exclude=${branch}`, '--exclude=maat/*', '--branches'], { allowFail: true });
  if (all.code !== 0 || own.code !== 0) return null;
  const a = Number(all.stdout.trim()), o = Number(own.stdout.trim());
  if (!Number.isFinite(a) || !Number.isFinite(o) || !/^\d+$/.test(all.stdout.trim()) || !/^\d+$/.test(own.stdout.trim())) return null;
  return Math.max(0, a - o);
}
function parseWorktrees(text) {
  const list = []; let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { cur = { path: path.normalize(line.slice(9)), branch: null, head: null }; list.push(cur); }
    else if (!cur) continue;
    else if (line.startsWith('HEAD ')) cur.head = line.slice(5);
    else if (line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === 'bare') cur.bare = true;
    else if (line === 'detached') cur.detached = true;
    else if (line.startsWith('prunable')) cur.prunable = true;
  }
  return list;
}

async function worktrees(repo) { return parseWorktrees(await out(repo, ['worktree', 'list', '--porcelain'])); }

function parseStatus(text) {
  // git status --porcelain=v1 -z
  const files = []; const parts = text.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]; if (!p) continue;
    const xy = p.slice(0, 2), name = p.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // il nome di origine segue
    files.push({ status: xy === '??' ? 'A' : (xy.includes('D') ? 'D' : (xy.includes('A') ? 'A' : 'M')), file: name, uncommitted: true });
  }
  return files;
}

// File cambiati dalla task: commit dal punto di partenza + modifiche non committate.
async function changedFiles(worktree, base) {
  const map = new Map();
  const mb = await git(worktree, ['merge-base', 'HEAD', base], { allowFail: true });
  if (mb.code === 0) {
    // -z: i nomi così come sono (senza, git cita quelli con accenti). Campi: <stato> NUL <nome> NUL; le rinomine e le
    // copie (R/C, qui escluse da --no-renames) hanno due nomi: vale il nuovo.
    const d = (await git(worktree, ['diff', '--name-status', '--no-renames', '-z', mb.stdout.trim(), 'HEAD'])).stdout.split('\0');
    for (let i = 0; i + 1 < d.length;) {
      const st = d[i];
      if (!st) { i++; continue; }
      const two = st[0] === 'R' || st[0] === 'C';
      const file = d[i + (two ? 2 : 1)];
      i += two ? 3 : 2;
      if (file) map.set(file, { status: st[0] === 'D' ? 'D' : st[0] === 'A' || two ? 'A' : 'M', file, uncommitted: false });
    }
  }
  const s = await git(worktree, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  for (const f of parseStatus(s.stdout)) {
    if (f.file.startsWith('.maat/')) continue;
    const prev = map.get(f.file);
    map.set(f.file, { ...f, status: prev ? prev.status : f.status });
  }
  return [...map.values()].filter(f => !f.file.startsWith('.maat/')).sort((a, b) => a.file.localeCompare(b.file));
}

// Simula l'unione di `branch` su `onto` senza toccare rami né cartelle (git >= 2.38).
// Restituisce { clean, tree, conflicts }. -z: i nomi dei file così come sono (senza, git cita fra virgolette e con
// sequenze ottali quelli con accenti, virgolette o tab).
async function simulateMerge(repo, onto, branch) {
  const r = await git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', onto, branch], { allowFail: true });
  const parts = r.stdout.split('\0');
  const end = parts.indexOf('', 1);
  const lines = (end < 0 ? parts : parts.slice(0, end)).filter(Boolean);
  if (r.code === 0) return { clean: true, tree: lines[0], conflicts: [] };
  if (r.code === 1) return { clean: false, tree: lines[0], conflicts: lines.slice(1) };
  throw new Error(`git merge-tree: ${r.stderr.trim()}`);
}

// Commit temporaneo senza riferimenti: serve solo a concatenare le simulazioni.
async function tempCommit(repo, tree, parents) {
  const args = ['commit-tree', tree];
  for (const p of parents) args.push('-p', p);
  args.push('-m', 'maat-studio: unione simulata');
  return out(repo, args);
}

// L'impronta del contenuto della cartella di lavoro: l'albero git di tutti i file come sono ora, compresi quelli nuovi
// non ancora in git (rispettando .gitignore) e senza .maat/ (lo stato che Maat scrive mentre lavora). Due cartelle con
// gli stessi file danno la stessa impronta; un file cambiato la cambia. Usa una copia dell'indice: quello vero non si tocca.
// «git add -A» che non si ferma per una cartella che git non può indicizzare: un repository annidato senza commit
// (git init in una sottocartella, uno scaffolder) fa uscire git add con «fatal: adding files failed» e niente aggiunto,
// e così ogni punto di ripristino, istantanea o commit della task falliva. Con --ignore-errors git aggiunge tutto il
// resto ed esce con 1: si accetta solo se gli errori sono quelli di file non indicizzabili. Restituisce le cartelle
// rimaste fuori (per dirlo), [] se nessuna.
const UNINDEXABLE = /^error: (?:'(.+)' does not have a commit checked out|unable to index file '(.+)')$/;
// righe che git per Windows aggiunge per lo stesso file non leggibile (un «nul», nome riservato di Windows, creato da
// una redirezione «> nul» in bash): accompagnano «unable to index file», non sono un errore a sé
// (solo per i nomi riservati: per un file vero, letto mentre cambia, le stesse righe sono un errore e fermano tutto)
const UNINDEXABLE_COMPANION = /^error: (?:short read while indexing (?:.*\/)?(?:nul|con|prn|aux|com\d|lpt\d)(?:\.[^/]*)?|(?:.*\/)?(?:nul|con|prn|aux|com\d|lpt\d)(?:\.[^/]*)?: failed to insert into database)$/i;
async function addAll(wt, pathspec = [], env) {
  const r = await git(wt, ['add', '-A', '--ignore-errors', ...(pathspec.length ? ['--', ...pathspec] : [])], { env, allowFail: true });
  if (r.code === 0) return [];
  const lines = String(r.stderr || '').split('\n').map(s => s.trim()).filter(s => s && !/^warning:/i.test(s) && !/^hint:/i.test(s));
  const skipped = new Set();
  for (const l of lines) { if (UNINDEXABLE_COMPANION.test(l)) continue; const m = UNINDEXABLE.exec(l); if (!m) { const e = new Error(`git add: ${String(r.stderr || '').trim()}`); e.code = r.code; throw e; } skipped.add((m[1] || m[2]).replace(/\/$/, '')); }
  if (r.code !== 1) { const e = new Error(`git add: ${String(r.stderr || '').trim()}`); e.code = r.code; throw e; }
  return [...skipped];
}

async function contentTree(wt) {
  const fs = require('fs'), os = require('os'), crypto = require('crypto');
  const idx = path.resolve(wt, await out(wt, ['rev-parse', '--git-path', 'index']));
  const tmp = path.join(os.tmpdir(), `maat-studio-indice-${crypto.randomBytes(6).toString('hex')}`);
  try {
    try {
      fs.copyFileSync(idx, tmp);
      // stesso orario dell'indice vero: git ricontrolla il contenuto dei file cambiati nello stesso istante in cui
      // l'indice è stato scritto («racy git»). Con l'orario della copia li darebbe per invariati.
      const st = fs.statSync(idx); fs.utimesSync(tmp, st.atime, st.mtime);
    } catch { /* repository senza indice: si parte da vuoto */ }
    const env = { GIT_INDEX_FILE: tmp };
    await addAll(wt, ['.', ':(exclude).maat'], env);
    await git(wt, ['rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', '.maat'], { env });
    return await out(wt, ['write-tree'], { env });
  } finally { try { fs.unlinkSync(tmp); } catch { /* già tolto */ } }
}

// Il contenuto di un commit con la stessa misura di contentTree: il suo albero senza .maat/ (lo stato che Maat scrive, che
// un commit della task può aver preso). Serve a confrontare un commit unito con il codice provato (MAAT-02, MAAT-05).
async function contentOf(repo, commit) {
  const ls = (await git(repo, ['ls-tree', '-z', commit])).stdout.split('\0').filter(Boolean);
  const keep = ls.filter(e => e.slice(e.indexOf('\t') + 1) !== '.maat');
  if (keep.length === ls.length) return out(repo, ['rev-parse', `${commit}^{tree}`]);
  return out(repo, ['mktree', '-z'], { input: keep.map(e => e + '\0').join('') });
}

// Cosa è cambiato fra due impronte: [{ status, file }] (A aggiunto, M modificato, D tolto…).
async function treeChanges(repo, a, b) {
  if (!a || !b || a === b) return [];
  // -z: i nomi così come sono (senza -z git cita fra virgolette quelli con accenti, a capo, tab o virgolette)
  const r = await git(repo, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', a, b], { allowFail: true });
  const parts = r.stdout.split('\0'), outl = [];
  for (let i = 0; i + 1 < parts.length; i += 2) { if (parts[i]) outl.push({ status: parts[i], file: parts[i + 1] }); }
  return outl;
}

async function revParse(repo, ref) { return out(repo, ['rev-parse', ref]); }

// Righe aggiunte e tolte per file, dal punto di partenza alla cartella di lavoro (commit + modifiche non committate).
// I file nuovi non ancora in git contano tutte le loro righe come aggiunte.
async function lineStats(worktree, base, untracked = []) {
  const fs = require('fs');
  const stats = new Map();
  const mb = await git(worktree, ['merge-base', 'HEAD', base], { allowFail: true });
  if (mb.code === 0) {
    // -z: i nomi così come sono, come in changedFiles (con --no-renames un nome per riga)
    const r = await git(worktree, ['diff', '--numstat', '--no-renames', '-z', mb.stdout.trim()], { allowFail: true });
    for (const line of r.stdout.split('\0')) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t([\s\S]+)$/);
      if (m) stats.set(m[3], { add: m[1] === '-' ? null : Number(m[1]), del: m[2] === '-' ? null : Number(m[2]) });
    }
  }
  for (const f of untracked) {
    if (stats.has(f)) continue;
    try {
      const p = path.join(worktree, f), st = fs.statSync(p);
      if (st.size > 2 * 1024 * 1024) { stats.set(f, { add: null, del: 0 }); continue; }
      const b = fs.readFileSync(p);
      stats.set(f, b.includes(0) ? { add: null, del: 0 } : { add: b.toString('utf8').split('\n').filter((l, i, a) => i < a.length - 1 || l).length, del: 0 });
    } catch { /* cancellato nel frattempo */ }
  }
  return stats;
}

// Commit della task dal punto di partenza, il più recente prima.
async function commits(worktree, base, max = 30) {
  const mb = await git(worktree, ['merge-base', 'HEAD', base], { allowFail: true });
  if (mb.code !== 0) return [];
  const r = await git(worktree, ['log', `--max-count=${max}`, '--format=%h%x09%ct%x09%s', `${mb.stdout.trim()}..HEAD`], { allowFail: true });
  return r.stdout.split(/\r?\n/).filter(Boolean).map(l => { const [hash, ct, ...s] = l.split('\t'); return { hash, at: Number(ct) * 1000, subject: s.join('\t') }; });
}

// File tracciati del repository, per i suggerimenti nel campo «Dove».
async function trackedFiles(repo, max = 4000) {
  const r = await git(repo, ['ls-files', '-z'], { allowFail: true }); // -z: i nomi così come sono (senza, accenti citati)
  return r.stdout.split('\0').filter(Boolean).slice(0, max);
}

// Il ramo corrente rispetto al suo remoto, senza rete (i conteggi valgono all'ultimo fetch).
// { branch, upstream, remote, ahead, behind, remotes }; upstream null se il ramo non ne ha uno.
async function syncState(repo) {
  const branch = await currentBranch(repo).catch(() => null);
  const remotes = (await out(repo, ['remote']).catch(() => '')).split(/\r?\n/).filter(Boolean);
  const up = await git(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { allowFail: true });
  const upstream = up.code === 0 ? up.stdout.trim() : null;
  let ahead = 0, behind = 0;
  if (upstream) {
    const c = await git(repo, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'], { allowFail: true });
    const m = c.stdout.trim().match(/^(\d+)\s+(\d+)$/); if (m) { ahead = +m[1]; behind = +m[2]; }
  }
  const remote = upstream ? upstream.split('/')[0] : remotes[0] || null;
  let url = null;
  if (remote) { const u = await git(repo, ['remote', 'get-url', remote], { allowFail: true }); if (u.code === 0 && u.stdout.trim()) url = cleanRemoteUrl(u.stdout.trim()); }
  return { branch, upstream, remote, ahead, behind, remotes, url, web: url ? remoteWebUrl(url) : null };
}
// L'indirizzo del remoto da mostrare: senza utente e password (https://utente:token@host/… → https://host/…).
function cleanRemoteUrl(u) { return String(u).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@\/\s]*@/i, '$1'); }
// La pagina web del repository, se l'indirizzo ha una forma nota (ssh «git@host:proprietario/nome.git», ssh://, https://).
// Solo http(s): un remoto locale (una cartella) o un protocollo diverso non ha pagina.
function remoteWebUrl(u) {
  let m = /^[\w.-]+@([\w.-]+):(?!\/)([^\s]+?)(?:\.git)?\/?$/.exec(u) || /^ssh:\/\/(?:[^@\/]+@)?([\w.-]+)(?::\d+)?\/([^\s]+?)(?:\.git)?\/?$/.exec(u);
  if (m) return `https://${m[1]}/${m[2]}`;
  m = /^(https?:\/\/[\w.-]+(?::\d+)?\/[^\s]+?)(?:\.git)?\/?$/i.exec(u);
  return m ? m[1] : null;
}

// Di quanti commit il ramo principale è avanti rispetto alla cartella (commit di base che il suo HEAD non contiene).
// 0 se non si capisce (ramo assente, base «HEAD»).
async function behindCount(worktree, base) {
  if (!base || base === 'HEAD') return 0;
  const r = await git(worktree, ['rev-list', '--count', `HEAD..refs/heads/${base}`], { allowFail: true });
  return r.code === 0 ? Number(r.stdout.trim()) || 0 : 0;
}

// Il file .git di un worktree creato da git per Windows dice «gitdir: C:/…/.git/worktrees/x»: il git di WSL, dove girano
// spesso i test (anche quelli lanciati dall'agente), non trova quel percorso e ogni comando git nella cartella fallisce
// («not a git repository»; uno script che chiede a git se un file è tracciato dà rosso senza colpa della task). Con un
// percorso relativo («gitdir: ../repo/.git/worktrees/x») vale per tutti e due. Solo su Windows (o con always, per i
// test), solo se la cartella di git esiste ed è sullo stesso disco; le altre informazioni di git non si toccano.
function relativeGitFile(wt, { always = false } = {}) {
  if (process.platform !== 'win32' && !always) return false;
  const fs = require('fs');
  try {
    const f = path.join(wt, '.git');
    if (!fs.lstatSync(f).isFile()) return false;
    const m = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(fs.readFileSync(f, 'utf8'));
    if (!m || !(path.isAbsolute(m[1]) || /^[A-Za-z]:[\\/]/.test(m[1]))) return false;
    const abs = path.resolve(m[1]), here = path.resolve(wt);
    if (path.parse(abs).root.toLowerCase() !== path.parse(here).root.toLowerCase() || !fs.existsSync(abs)) return false;
    // git per Windows crea il file nascosto: aprirlo «da zero» (w) dà EPERM, in modifica (r+) no. Prima si scrive, poi si
    // taglia: il file non è mai vuoto (un git che lo legge in quell'istante, o un arresto, non trova un .git vuoto)
    const fd = fs.openSync(f, 'r+');
    try { const b = Buffer.from(`gitdir: ${path.relative(here, abs).split(path.sep).join('/')}\n`); fs.writeSync(fd, b, 0, b.length, 0); fs.ftruncateSync(fd, b.length); } finally { fs.closeSync(fd); }
    return true;
  } catch { return false; }
}
module.exports = { relativeGitFile, cleanRemoteUrl, remoteWebUrl, chosenBase, aheadOfBase, foreignCommits, git, out, isRepo, commonDir, currentBranch, mainBranch, mainBranchSync, gitSync, worktrees, parseWorktrees, parseStatus, changedFiles, simulateMerge, tempCommit, contentTree, addAll, treeChanges, revParse, lineStats, commits, trackedFiles, syncState, behindCount, contentOf };

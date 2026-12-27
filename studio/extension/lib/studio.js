'use strict';
// Bozze di specifica, risposte a Claude, cronologia, impostazioni e test di un progetto.
// Ogni cosa ha un file suo nella cartella git comune: le scritture non si sovrappongono a quelle del registro delle task.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const G = require('./git');
const SQ = require('./shq');
const QN = require('./questions');
const I = require('../media/i18n');
const { L } = I;

const homes = new Set(); // cartelle già create da questa finestra: niente mkdir a ogni lettura
async function home(repo) {
  const d = path.join(await G.commonDir(repo), 'maat-studio');
  if (!homes.has(d) || !fs.existsSync(d)) { fs.mkdirSync(d, { recursive: true }); homes.add(d); }
  return d;
}

// ---------- metadati di Maat al riparo dai collegamenti ----------
// .maat/ (in ogni worktree) e maat-studio/ (nella cartella git comune) sono di Maat Studio. Non si scrive né si cancella
// mai attraverso un collegamento simbolico o una junction: un repository può contenerne (anche committati) e porterebbe
// la scrittura, o la cancellazione, fuori dal progetto. Dal segno .maat (o maat-studio) in giù ogni cartella che esiste
// deve essere una cartella vera e il file, se c'è, un file vero (lstat: su Windows anche le junction risultano
// collegamenti). Il percorso del progetto sopra il segno può contenere collegamenti: è una scelta dell'utente.
// Limite: fra il controllo e l'uso resta una finestra minima (TOCTOU); per chiuderla servirebbe aprire le cartelle senza
// seguire i collegamenti (openat/O_NOFOLLOW), che Node non offre. Per questo il controllo si ripete dopo mkdir e prima
// del rename, e il file temporaneo nasce con «wx» (mai attraverso un collegamento già presente).
class UnsafeMetaPath extends Error {
  constructor(rel) { super(L('Maat Studio non scrive in {0}: è un collegamento simbolico (o una junction) che potrebbe portare fuori dal progetto. Toglilo e riprova.', rel)); this.code = 'EUNSAFEMETA'; this.rel = rel; }
}
function metaBase(r) {
  const s = path.sep;
  const i = r.indexOf(`${s}.maat${s}`);
  if (i >= 0) return r.slice(0, i);
  if (r.endsWith(`${s}.maat`)) return r.slice(0, -6);
  const j = r.lastIndexOf(`${s}maat-studio${s}`);
  if (j >= 0) return r.slice(0, j);
  if (r.endsWith(`${s}maat-studio`)) return r.slice(0, -12);
  return null;
}
// Lancia UnsafeMetaPath se fra il segno e p c'è un collegamento; restituisce il percorso assoluto.
function guardMeta(p) {
  const r = path.resolve(p), base = metaBase(r);
  if (base === null) return r;
  let cur = base;
  for (const part of path.relative(base, r).split(path.sep)) {
    cur = path.join(cur, part);
    let st; try { st = fs.lstatSync(cur); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') break; throw e; }
    if (st.isSymbolicLink()) throw new UnsafeMetaPath(path.relative(base, cur).split(path.sep).join('/'));
  }
  return r;
}
// Scrittura atomica di un file dei metadati: temporaneo nuovo («wx») nella stessa cartella, poi rename.
function writeMeta(p, data) {
  guardMeta(p);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  guardMeta(p);
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, data, { flag: 'wx' });
  try { guardMeta(p); fs.renameSync(tmp, p); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* già tolto */ } throw e; }
}
// Una riga in fondo a un registro dei metadati: mai attraverso un collegamento, né su un file che ha altri nomi
// (hardlink: la riga finirebbe anche nell'altro file, che può stare fuori dal progetto). O_APPEND: righe brevi di
// processi diversi non si mescolano.
function appendMeta(p, line) {
  guardMeta(p);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  guardMeta(p);
  let st = null; try { st = fs.lstatSync(p); } catch { /* nuovo */ }
  if (st && (!st.isFile() || st.nlink > 1)) throw new UnsafeMetaPath(path.basename(p));
  fs.appendFileSync(p, line);
}
// Cancella un file o una cartella dei metadati; rmSync non segue i collegamenti che trova dentro.
function removeMeta(p, { recursive = false } = {}) {
  guardMeta(p);
  fs.rmSync(p, { recursive, force: true });
}
// Prima di avviare un agente nel worktree: gli agganci (prompt.json, cp-hook.json, status.json) scrivono in .maat/.
function checkMetaDirs(wt) {
  for (const rel of ['.maat/status.json', '.maat/studio/prompt.json', '.maat/studio/cp-hook.json', '.maat/studio/answers.md']) guardMeta(path.join(wt, ...rel.split('/')));
}

function writeJson(p, obj) { writeMeta(p, JSON.stringify(obj, null, 2)); }
function readJson(p, dflt) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return dflt; } }

// ---------- lucchetti fra finestre di VS Code ----------
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
const lockOwner = lock => readJson(path.join(lock, 'owner.json'), null);
function lockError(lock) {
  const e = new Error(L('Non riesco a scrivere {0}: un\'altra finestra di VS Code lo sta scrivendo da troppo tempo. Non ho salvato niente: riprova tra poco.', path.basename(lock, '.lock')));
  e.code = 'EMAATLOCK';
  return e;
}
// Un lucchetto abbandonato (processo morto, o più vecchio di staleMs) si toglie spostandolo via in un colpo solo; se
// nel frattempo era diventato di un altro, si rimette com'era. true = si può riprovare subito a prenderlo.
function takeStale(lock, staleMs) {
  const o = lockOwner(lock);
  let st; try { st = fs.statSync(lock); } catch { return true; } // già tolto
  if (!(o && o.pid && !pidAlive(o.pid)) && Date.now() - st.mtimeMs <= staleMs) return false;
  const tomb = `${lock}.${process.pid}.${Math.random().toString(36).slice(2)}.stale`;
  try { fs.renameSync(lock, tomb); } catch { return true; } // tolto o preso da altri nel frattempo
  const o2 = lockOwner(tomb);
  if ((o2 && o2.token) !== (o && o.token)) { try { fs.renameSync(tomb, lock); return false; } catch { /* ne è nato un altro */ } }
  try { fs.rmSync(tomb, { recursive: true, force: true }); } catch { /* resta un avanzo innocuo */ }
  return true;
}
// Lucchetto con una cartella (mkdir è atomico anche su Windows) con dentro chi lo tiene. Se non si ottiene entro waitMs
// lancia un errore (code EMAATLOCK) e fn non gira: meglio non salvare che sovrascrivere alla cieca un'altra finestra.
// fn è sincrona; il lucchetto non è rientrante.
function withFileLock(lock, fn, { waitMs = 4000, staleMs = 15000 } = {}) {
  const until = Date.now() + waitMs;
  const token = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  let parent = false;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code === 'ENOENT' && !parent) { fs.mkdirSync(path.dirname(lock), { recursive: true }); parent = true; continue; }
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; // su Windows EPERM se la sta togliendo un altro
      if (e.code === 'EEXIST' && takeStale(lock, staleMs)) continue;
      if (Date.now() > until) throw lockError(lock);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, token, at: Date.now() })); } catch { /* senza: scade per età */ }
  try { return fn(); } finally {
    const o = lockOwner(lock);
    if (!o || o.token === token) { try { fs.rmSync(lock, { recursive: true, force: true }); } catch { /* già tolto */ } }
  }
}
// Legge, cambia e riscrive un file JSON condiviso fra finestre, sotto lucchetto: nessun aggiornamento perso.
// fn(data) cambia data e restituisce true se c'è da salvare. Restituisce data.
function updateJson(p, dflt, fn) {
  return withFileLock(p + '.lock', () => { const data = readJson(p, dflt); if (fn(data)) writeJson(p, data); return data; });
}

const newId = p => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- cronologia (un file per progetto, solo in aggiunta) ----------
async function logEvent(repo, ev) {
  const line = JSON.stringify({ at: Date.now(), ...ev }) + '\n';
  appendMeta(path.join(await home(repo), 'activity.jsonl'), line);
}
// Solo la coda del file: il registro cresce per sempre (solo in aggiunta) e si legge a ogni aggiornamento del pannello.
// 400 voci stanno larghe in 1 MB; la prima riga della coda, tagliata a metà, si scarta.
const EVENTS_TAIL = 1024 * 1024;
async function readEvents(repo, limit = 400) {
  let t = '', cut = false;
  try {
    const f = path.join(await home(repo), 'activity.jsonl');
    const size = fs.statSync(f).size;
    if (size <= EVENTS_TAIL) t = fs.readFileSync(f, 'utf8');
    else {
      const fd = fs.openSync(f, 'r');
      try { const b = Buffer.alloc(EVENTS_TAIL); const n = fs.readSync(fd, b, 0, EVENTS_TAIL, size - EVENTS_TAIL); t = b.subarray(0, n).toString('utf8'); cut = true; } finally { fs.closeSync(fd); }
    }
  } catch { return []; }
  const lines = t.split('\n').filter(Boolean);
  if (cut) lines.shift();
  const out = [];
  // una voce con msg (chiave + argomenti) si legge nella lingua di adesso; le voci vecchie hanno solo text e restano com'erano
  for (const l of lines.slice(-limit)) { try { const e = JSON.parse(l); if (e && I.isMsg(e.msg)) { const t = I.renderMsg(e.msg); if (t) e.text = t; } out.push(e); } catch { /* riga rotta: ignorata */ } }
  return out;
}

// ---------- impostazioni del progetto ----------
async function loadSettings(repo) { return readJson(path.join(await home(repo), 'settings.json'), {}); }
async function saveSettings(repo, s) { writeJson(path.join(await home(repo), 'settings.json'), s); }

// I comandi di test che una cartella suggerisce, ognuno con il motivo, dal più probabile. Pura e veloce: legge
// solo i file della cartella. `rel` è la sottocartella rispetto al progetto ('' = la radice).
// platform: la shell che eseguirà i comandi; la cartella è protetta per quella (lib/shq.js).
function testCandidatesIn(dir, rel, build = false, platform = process.platform) {
  const has = f => fs.existsSync(path.join(dir, f));
  const where = rel ? L(' in {0}', rel) : '';
  const inDir = c => SQ.inDir(rel, c, platform);
  const out = [];
  if (has('package.json')) {
    const pkg = readJson(path.join(dir, 'package.json'), {});
    const sc = pkg.scripts || {};
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm';
    const run = k => k === 'test' ? `${pm} test` : `${pm} run ${k}`;
    const npmIn = k => rel ? (pm === 'npm' ? `npm --prefix ${SQ.quote(SQ.dirArg(rel, platform), platform)} ${k === 'test' ? 'test' : 'run ' + k}` : inDir(run(k))) : run(k);
    if (sc.test && !/no test specified/.test(sc.test)) out.push({ cmd: npmIn('test'), why: L('package.json{0} ha lo script «test» ({1})', where, sc.test.slice(0, 60)) });
    for (const k of Object.keys(sc)) if (k !== 'test' && /^test[:\-]/.test(k)) out.push({ cmd: npmIn(k), why: L('script «{0}» di package.json{1}', k, where) });
    if (build && sc.build) out.push({ cmd: npmIn('build'), why: L('script «{0}» di package.json{1}', 'build', where) });
  }
  if (has('run_tests.sh')) out.push({ cmd: inDir('bash run_tests.sh'), why: L('c\'è lo script run_tests.sh{0}', where) });
  const py = has('pytest.ini') || has('conftest.py') || has('pyproject.toml') || has('setup.cfg') || has('tox.ini') || (has('tests') && (() => { try { return fs.readdirSync(path.join(dir, 'tests')).some(f => /^test_.*\.py$/.test(f)); } catch { return false; } })());
  if (py) out.push({ cmd: inDir('python -m pytest -q'), why: L('progetto Python{0} (pytest.ini, pyproject.toml o tests/test_*.py)', where) });
  if (has('go.mod')) out.push({ cmd: inDir('go test ./...'), why: L('go.mod{0}: progetto Go', where) });
  if (has('Cargo.toml')) out.push({ cmd: inDir('cargo test'), why: L('Cargo.toml{0}: progetto Rust', where) });
  if (has('platformio.ini')) out.push({ cmd: inDir('pio test -e native'), why: L('platformio.ini{0}: Arduino/PlatformIO, test sul PC (ambiente native)', where) });
  if (has('pom.xml')) out.push({ cmd: inDir('mvn -q test'), why: `pom.xml${where}: Maven` });
  if (has('build.gradle') || has('build.gradle.kts')) out.push({ cmd: inDir(platform === 'win32' ? 'gradlew.bat test' : './gradlew test'), why: `build.gradle${where}: Gradle` });
  try { if (fs.readdirSync(dir).some(f => /\.(sln|csproj)$/.test(f))) out.push({ cmd: inDir('dotnet test'), why: L('progetto .NET{0}', where) }); } catch {}
  if (has('composer.json')) out.push({ cmd: inDir('composer test'), why: `composer.json${where}: PHP` });
  if (has('Gemfile')) out.push({ cmd: inDir('bundle exec rake test'), why: `Gemfile${where}: Ruby` });
  if (has('Makefile')) { try { if (/^test\s*:/m.test(fs.readFileSync(path.join(dir, 'Makefile'), 'utf8'))) out.push({ cmd: inDir('make test'), why: L('il Makefile{0} ha la regola «test»', where) }); } catch {} }
  return out;
}

// Il comando di test più probabile per una cartella (solo la radice, perché si ricalcola spesso). null se non si capisce.
function detectTestCommand(dir) {
  const c = testCandidatesIn(dir, '');
  return c.length ? c[0].cmd : null;
}

// Tutti i candidati: la radice e le sottocartelle fino a 3 livelli (monorepo), senza dipendenze e cartelle di build.
// Si usa solo quando l'utente sceglie il comando, quindi può guardare più a fondo.
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.output', 'coverage', '.maat']);
function testCandidates(root, maxDepth = 3, budget = 600, build = false) {
  const out = [], seen = new Set();
  const walk = (dir, rel, depth) => {
    if (budget-- <= 0) return;
    for (const c of testCandidatesIn(dir, rel, build)) if (!seen.has(c.cmd)) { seen.add(c.cmd); out.push(c); }
    if (depth >= maxDepth) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name < y.name ? -1 : x.name > y.name ? 1 : 0); } catch { return; }
    for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name) && !/[\x00-\x1f]/.test(e.name)) walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1);
  };
  walk(root, '', 0);
  return out;
}

// Con shell: true, kill() ferma solo la shell: i test continuerebbero (e, tenendo aperta l'uscita, la corsa non
// finirebbe). Si ferma tutto l'albero: su Windows con taskkill /T, altrove il gruppo di processi della shell (che parte
// staccata, detached, proprio per averne uno suo), prima con SIGTERM e dopo 2 s con SIGKILL.
function stopTree(child) {
  try {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else if (child.pid) {
      const group = sig => { try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* già finito */ } } };
      group('SIGTERM');
      const t = setTimeout(() => group('SIGKILL'), 2000); if (t.unref) t.unref();
      child.once('close', () => clearTimeout(t)); // finito prima: nessun segnale a un gruppo che non c'è più
    } else child.kill();
  } catch { /* già finito */ }
}

// Esegue il comando di test (scritto dall'utente o riconosciuto) nella cartella. Tiene la coda dell'uscita.
function runCommand(dir, command, { timeoutMs = 20 * 60 * 1000, onData, env: extra = {} } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    let tail = '', size = 0; // size: quanto è uscito in tutto; oltre la coda tenuta l'uscita è tagliata (truncated)
    // i riepiloghi si contano su tutta l'uscita, riga per riga, non sulla coda: in un monorepo con molti log quelli dei
    // primi pacchetti escono dalla coda, e le somme parziali sembrerebbero uguali con e senza un fallito nuovo
    // D10: anche i nomi dei test rossi si raccolgono su tutta l'uscita (la coda può averne persi); namesFull dice che
    // l'elenco è completo (nessuna riga saltata, nessun limite superato)
    const acc = { passed: null, failed: null }; let pend = '';
    const FXN = require('./fix'); const names = new Set(); let namesFull = true;
    // MAAT-01: anche le firme dei fallimenti (tipo e messaggio dell'errore, atteso e ricevuto) su tutta l'uscita, con la
    // cartella di lavoro normalizzata: la stessa uscita in un'altra cartella ha la stessa firma
    const sig = FXN.sigParser({ dir });
    // una riga lunghissima non è un nome di test: non si esamina (D11), ma se comincia come un nome l'elenco non è completo
    const line = l => { addSummary(acc, l); sig.line(l); if (l.length > 1000) { if (/^\s*(?:not ok|FAIL|FAILED|ERROR|---|●|✖|×|✗|✕)/.test(l)) namesFull = false; return; } if (names.size < 5000) { for (const n of FXN.failedTestNames(l, Infinity)) names.add(n); } else namesFull = false; };
    const lines = s => { pend += s; const parts = pend.split(/\r?\n/); pend = parts.pop(); if (pend.length > 4096) { pend = ''; namesFull = false; sig.lost(); } for (const l of parts) line(l); };
    const keep = s => { size += s.length; tail = (tail + s).slice(-12000); lines(s); if (onData) { try { onData(s); } catch { /* chi ascolta non ferma i test */ } } };
    let child;
    try { child = spawn(command, { cwd: dir, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], // niente tastiera: un comando che chiede qualcosa riceve «fine input» invece di aspettare 20 minuti
       detached: process.platform !== 'win32', env: { ...process.env, CI: '1', FORCE_COLOR: '0', ...extra } }); }
    catch (e) { resolve({ code: -1, ok: false, ms: 0, tail: e.message, command }); return; }
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; keep('\n[Maat Studio] ' + L('tempo scaduto: test fermati') + '\n'); stopTree(child); }, timeoutMs);
    child.stdout.on('data', b => keep(b.toString()));
    child.stderr.on('data', b => keep(b.toString()));
    child.on('error', e => keep(`\n${e.message}\n`));
    child.on('close', code => { clearTimeout(timer); line(pend); const sg = sig.done(); const nl = [...names]; resolve({ code, ok: code === 0 && !timedOut, ...withErrors(acc), names: nl, namesFull, sigs: code === 0 ? {} : FXN.resolveSigs(nl, sg), sigsFull: sg.full, ms: Date.now() - started, tail: tail.replace(/\x1b\[[0-9;]*m/g, ''), command, at: Date.now(), ...(timedOut ? { timedOut: true } : {}), ...(size > 12000 ? { truncated: true } : {}) }); });
  });
}

// Riassunto dell'uscita: numeri di test passati e falliti, se si riconoscono. Conta solo le righe che hanno la forma di
// un riepilogo del runner, per intero: jest e vitest («Tests: 3 failed, 10 passed, 13 total», «Tests  1 failed | 3
// passed (4)»), pytest («==== 12 passed, 1 failed in 3.2s ====», anche senza «=»), mocha («40 passing (2s)»), node
// --test («# pass 14», «ℹ pass 14»), cargo («test result: ok. 3 passed; 0 failed; …»), anche dietro il prefisso del
// pacchetto (pnpm -r, turbo: «packages/a: », «@r/a:test: »). Un log o un messaggio dei test («GET /x 200 OK», «login
// attempt 1 failed») non è un riepilogo e non conta. Con più riepiloghi (monorepo, cargo con più crate) i numeri si
// sommano: le somme non dipendono dall'ordine in cui i pacchetti finiscono, e un pacchetto che non arriva al riepilogo
// abbassa i passati invece di sparire. Le righe per file, istantanee e pacchetti di jest e vitest non sono test.
const SUM_WORD = '(?:passed|passing|pass|passati|failed|failing|fail|falliti|pending|skipped|todo|total|ignored|errors?|warnings?|deselected|xfailed|xpassed|rerun|flaky|measured|filtered out|tests completed)';
const SUM_ITEM = `\\d+ ${SUM_WORD}`;
// prefissi dei pacchetti: «packages/a: », «@r/a:test: », «packages/a test: » (pnpm -r), «[@s/a]: » (yarn workspaces)
// (E15) solo forme di pacchetto: un percorso o uno scope («packages/a», «@r/a», anche con « test» di pnpm), «nome:compito»
// di turbo, «[…]» di yarn; una parola qualunque («Sync: 2 failed», un log) non è un prefisso
const SUM_PREFIX = '(?:(?:\\[[^\\]\\s]+\\]|[\\w.-]*[/@][\\w@./-]*(?::[\\w-]+)?(?: [\\w-]+)?|[\\w.-]+:[\\w-]+): ?)*';
const SUM_LINE = [
  // conteggi soli, con «Tests» davanti (jest, vitest) o niente (pytest -q, mocha, pnpm), durata facoltativa in coda
  // (D10) niente spazi facoltativi uno accanto all'altro: ogni gruppo in coda comincia con almeno uno spazio e un testo
  new RegExp(`^${SUM_PREFIX}(?:Tests:? |(?:ok|FAILED) \\| )?${SUM_ITEM}(?: ?[,|;] ?${SUM_ITEM})*(?: (?:\\([^()]*\\)|in [\\d.]+m?s))*$`, 'i'),
  // pytest: la stessa riga tra «=»
  new RegExp(`^${SUM_PREFIX}=+ ${SUM_ITEM}(?:,? ${SUM_ITEM})*(?: in [\\d.]+m?s(?: \\([^()]*\\))?)? =+$`, 'i'),
  // node --test
  new RegExp(`^${SUM_PREFIX}(?:#|ℹ) (?:pass|fail) \\d+$`, 'i'),
  // cargo
  new RegExp(`^${SUM_PREFIX}test result: \\w+\\. ${SUM_ITEM}(?:; ${SUM_ITEM})*(?:; finished in [\\d.]+m?s)?$`, 'i'),
];
const EXCLUDED = new RegExp(`^${SUM_PREFIX}(?:Test Suites:|Test Files\\b|Snapshots:)`, 'i');
const UNNAMED = new RegExp(`^${SUM_PREFIX}(?:test result:|ok \\||FAILED \\||\\d+ tests completed)`, 'i');
const LONE_FAILED = new RegExp(`^${SUM_PREFIX}\\d+ failed(?: \\([^()]*\\))?$`, 'i');
function addSummary(acc, raw) {
  // spazi compressi: le espressioni qui sotto lavorano su uno spazio solo tra le parole (tempo lineare)
  const l = String(raw || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/[ \t]+/g, ' ').trim();
  // il riepilogo di pytest-sugar («Results (0.23s):», poi «4 passed», «1 failed» uno per riga) finisce alla prima riga vuota
  if (!l) { acc.sugar = false; return; }
  if (/(?:^|: ?)Results \(\d+(?:\.\d+)? ?m?s\):$/.test(l)) { acc.sugar = true; return; }
  // (E14) anche dietro un prefisso di pacchetto: «@r/a:test: Test Suites: 1 failed» non conta
  if (l.length > 300 || EXCLUDED.test(l)) return;
  // D14: vitest, errori non gestiti («Errors  1 error»): la corsa fallisce senza un test rosso col suo nome
  const ve = new RegExp(`^${SUM_PREFIX}Errors (\\d+) errors?(?: \\([^()]*\\))?$`, 'i').exec(l);
  if (ve) { if (Number(ve[1])) acc.unnamed = (acc.unnamed || 0) + Number(ve[1]); return; }
  if (!SUM_LINE.some(re => re.test(l))) return;
  // D13: falliti di un runner di cui non si leggono i nomi (mocha «N failing», bun «N fail», cargo, deno, gradle, una riga
  // «N failed» da sola come quella di playwright): l'elenco dei nomi non li copre mai, qualunque altro nome ci sia
  // (D14) dopo qualunque prefisso di pacchetto, anche quello con lo spazio di pnpm -r («packages/e2e test: »)
  const unnamedLine = UNNAMED.test(l) || (!acc.sugar && LONE_FAILED.test(l));
  // pytest «1 error» (setup o teardown di una fixture, raccolta) è un test rosso come «1 failed» (D9)
  for (const m of l.matchAll(/(\d+) (passed|passing|pass(?:ati)?|failed|failing|fail(?:iti)?|errors?)\b|\b(pass|fail) (\d+)$/gi)) {
    const n = Number(m[1] || m[4]), w = (m[2] || m[3]).toLowerCase();
    // gli errori di pytest a parte (E10): lo stesso test può fallire e avere anche il teardown in errore (due righe, un nome)
    if (w.startsWith('pass')) acc.passed = (acc.passed || 0) + n; else if (w.startsWith('error')) acc.errors = (acc.errors || 0) + n; else {
      acc.failed = (acc.failed || 0) + n;
      if (n && (unnamedLine || w === 'failing' || (w === 'fail' && !m[3]))) acc.unnamed = (acc.unnamed || 0) + n;
    }
  }
}
function summarizeTests(tail) {
  const acc = { passed: null, failed: null };
  for (const l of String(tail || '').split(/\r?\n/)) addSummary(acc, l);
  return withErrors(acc);
}
// I numeri di una corsa: quelli contati da runCommand su tutta l'uscita se ci sono, altrimenti dalla coda (esiti salvati
// da versioni precedenti, o costruiti senza runCommand).
const withErrors = a => ({ passed: a.passed, failed: a.failed, ...(a.errors != null ? { errors: a.errors } : {}), ...(a.unnamed ? { unnamed: a.unnamed } : {}) });
const countsOf = r => r && 'passed' in r && 'failed' in r ? withErrors(r) : summarizeTests((r || {}).tail);

// Vale ancora l'esito dei test? Sì solo se la cartella della task ha esattamente il contenuto che è stato provato
// (impronta di prima, o quella di dopo se i test hanno solo aggiunto file). Le corse senza impronta non valgono più.
// equiv: impronte di corse che differiscono da quella attuale solo per artefatti dei test (le calcola il modello).
// Una corsa durante la quale è cambiato il sorgente (sourceChanged) non vale mai: va rifatta.
function testState(run, current, equiv = null) {
  if (!run) return 'none';
  if (Array.isArray(run.sourceChanged) && run.sourceChanged.length) return 'stale';
  if (wrongArtifacts(run)) return 'stale';
  if (!run.tree || !current) return 'stale';
  return current === run.tree || (run.treeAfter && current === run.treeAfter) || (equiv && equiv.has(run.tree)) ? 'fresh' : 'stale';
}
// L'impronta della configurazione di una suite (nome e comando): un esito vale solo per la suite com'era.
const sha1 = s => require('crypto').createHash('sha1').update(s).digest('hex');
function suiteKey(s) { return sha1(JSON.stringify([String((s && s.name) || DEFAULT_SUITE), String((s && s.command) || '')])).slice(0, 16); }
// Quella di un elenco di suite, nell'ordine: per la prova insieme.
function suitesKey(list) { return sha1(JSON.stringify((list || []).map(suiteKey))).slice(0, 16); }
// L'esito vale per la configurazione attuale della suite? Le corse di prima, senza impronta, si confrontano col comando.
function configOk(run, s) {
  if (!s || !s.command) return true;
  if (run.config) return run.config === suiteKey(s);
  return !run.command || run.command === s.command;
}
// L'impronta di una prova insieme: ramo principale (nome, se dato, e commit) + contenuto di ogni task, nell'ordine di unione.
function combinedKey(baseSha, parts, baseName = null) { return sha1([...(baseName ? [`ref:${baseName}`] : []), baseSha, ...parts.map(p => `${p.id}:${p.tree}`)].join('\n')); }
async function testRuns(repo, taskId) { return readJson(path.join(await home(repo), 'tests', `${taskId}.json`), []); }
// Tiene le ultime 8 corse di ogni suite (le corse di prima, senza suite, sono della suite «Test»).
async function saveTestRun(repo, taskId, run) {
  const p = path.join(await home(repo), 'tests', `${taskId}.json`);
  const list = readJson(p, []);
  list.push(run);
  const name = runSuite(run);
  let extra = list.filter(r => runSuite(r) === name).length - 8;
  writeJson(p, list.filter(r => !(runSuite(r) === name && extra-- > 0)).slice(-40));
}

// ---------- suite di verifica ----------
// Più comandi di verifica per progetto (frontend, backend, integrazione, end-to-end, build…), in `testSuites` delle
// impostazioni: [{ name, command, kind?, onDemand?, enabled? }]. Senza, vale il solo comando dei test (scelto o
// riconosciuto) come suite unica «Test»: i progetti di prima non cambiano.
const SUITE_KINDS = ['frontend', 'backend', 'integration', 'e2e', 'build', 'other'];
const DEFAULT_SUITE = 'Test';
const runSuite = r => (r && r.suite) || DEFAULT_SUITE;
function testSuites(settings, detected) {
  const s = settings || {};
  if (Array.isArray(s.testSuites) && s.testSuites.length) {
    const seen = new Set();
    return s.testSuites.map((x, i) => {
      if (!x || typeof x !== 'object' || !String(x.command || '').trim()) return null;
      const name = String(x.name || '').trim() || `Suite ${i + 1}`;
      return { name, command: String(x.command).trim(), kind: SUITE_KINDS.includes(x.kind) ? x.kind : null, onDemand: !!x.onDemand, enabled: x.enabled !== false };
    }).filter(x => x && !seen.has(x.name) && seen.add(x.name));
  }
  const command = s.testCommand || detected;
  return command ? [{ name: DEFAULT_SUITE, command, kind: null, onDemand: false, enabled: true }] : [];
}
// Le suite che decidono se una task è verde: attive e non «solo a richiesta».
function requiredSuites(suites) { return (suites || []).filter(s => s.enabled && !s.onDemand); }

// Esito per suite e complessivo. runs: le corse della task; current: l'impronta attuale della cartella (null =
// illeggibile); frozen: task unita o senza cartella, vale l'esito salvato se aveva l'impronta.
// Complessivo: «fresh» solo se tutte le suite richieste hanno un esito di questo codice; «stale» se almeno una ha un
// esito scaduto; altrimenti «none». last: la corsa (una suite) o il riassunto delle suite richieste già eseguite.
// equiv: vedi testState. why (per le scadute): 'config' (suite cambiata), 'source' (i test hanno cambiato il
// sorgente), 'code' (il codice è cambiato dopo).
function suitesState(suites, runs, current, frozen = false, equiv = null) {
  const all = suites && suites.length ? suites : [{ name: DEFAULT_SUITE, enabled: true, onDemand: false }];
  const list = all.map(s => {
    // una corsa mirata verde (lib/targeted.js) non vale mai come esito della suite: vale solo quella di tutti i test
    const last = (runs || []).filter(r => runSuite(r) === s.name && !(r.targeted && r.ok)).slice(-1)[0] || null;
    const cfg = !last || frozen || configOk(last, s);
    const state = !last ? 'none' : frozen ? (last.tree ? 'fresh' : 'stale') : !cfg ? 'stale' : testState(last, current, equiv);
    const why = state !== 'stale' ? null : !cfg ? 'config' : !frozen && ((last.sourceChanged || []).length || wrongArtifacts(last)) ? 'source' : 'code';
    return { name: s.name, command: s.command || null, kind: s.kind || null, onDemand: !!s.onDemand, enabled: s.enabled !== false, state, why, last };
  });
  const req = requiredSuites(list), done = req.filter(x => x.last);
  // una suite richiesta rossa su questo codice basta: la task è rossa adesso, anche se un'altra suite non è stata
  // eseguita o è scaduta (prima: «mai eseguiti» nel pannello e «Test rossi» nella posta)
  const red = req.some(x => x.state === 'fresh' && x.last && !x.last.ok);
  const state = !done.length ? 'none' : red || req.every(x => x.state === 'fresh') ? 'fresh' : req.some(x => x.state === 'stale') ? 'stale' : 'none';
  let last = null;
  if (req.length === 1 && done.length) last = done[0].last;
  else if (done.length) {
    const sum = k => done.every(x => x.last[k] != null) ? done.reduce((n, x) => n + x.last[k], 0) : null;
    last = {
      ok: done.every(x => x.last.ok), at: Math.max(...done.map(x => x.last.at || 0)), ms: done.reduce((n, x) => n + (x.last.ms || 0), 0),
      passed: sum('passed'), failed: sum('failed'), command: done.map(x => x.name).join(' + '), suites: done.map(x => x.name),
      tail: done.map(x => `── ${x.name}\n${String(x.last.tail || '').split('\n').slice(-15).join('\n')}`).join('\n'),
    };
  }
  return { suites: suites && suites.length ? list : [], state, last };
}

// Le suite che una cartella suggerisce, dai comandi riconosciuti: nome e tipo dedotti dal comando.
function suiteFromCandidate(c) {
  const cmd = c.cmd;
  const script = (cmd.match(/(?:run|test)\s+([\w:.-]+)\s*$/) || [])[1] || '';
  const kind = /e2e|playwright|cypress/i.test(cmd) ? 'e2e' : /integra/i.test(cmd) ? 'integration' : /\bbuild\b/.test(cmd) ? 'build'
    : /pytest|go test|cargo test|mvn|gradle|dotnet|composer|rake|run_tests/.test(cmd) ? 'backend' : null;
  const where = (cmd.match(/^cd (\S+) &&/) || cmd.match(/--prefix (\S+)/) || [])[1];
  const base = /:/.test(script) ? script.replace(/^test[:\-]/, '') : kind || DEFAULT_SUITE;
  const name = `${base.charAt(0).toUpperCase()}${base.slice(1)}${where ? ` (${where})` : ''}`;
  return { name, command: cmd, kind, onDemand: kind === 'e2e', why: c.why };
}

// ---------- bozze di specifica ----------
// Metadati e testo in <comune>/maat-studio/drafts/<id>.json; la cartella di lavoro di Claude in <principale>/.maat/studio/drafts/<id>/.
async function draftsDir(repo) { const d = path.join(await home(repo), 'drafts'); fs.mkdirSync(d, { recursive: true }); return d; }
// L'id di una bozza finisce nei percorsi (e in una cancellazione ricorsiva): solo lettere, cifre, _ e -. Un id come
// «../..» porterebbe fuori dalla cartella delle bozze.
const DRAFT_ID = /^[\w-]{1,80}$/;
function draftId(id) { if (!DRAFT_ID.test(String(id || ''))) throw new Error(`invalid draft id: ${String(id).slice(0, 40)}`); return String(id); }
function draftWorkDir(mainWt, id) { return path.join(mainWt, '.maat', 'studio', 'drafts', draftId(id)); }

async function listDrafts(repo) {
  const dir = await draftsDir(repo);
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => readJson(path.join(dir, f), null)).filter(Boolean).sort((a, b) => b.updated - a.updated);
}
async function getDraft(repo, id) { if (!DRAFT_ID.test(String(id || ''))) return null; return readJson(path.join(await draftsDir(repo), `${id}.json`), null); }
async function saveDraft(repo, d) {
  const now = Date.now();
  const draft = { kind: 'guided', fields: {}, free: '', depth: 'medium', ...d, id: d.id ? draftId(d.id) : newId('d'), updated: now };
  if (!draft.created) draft.created = now;
  writeJson(path.join(await draftsDir(repo), `${draft.id}.json`), draft);
  return draft;
}
async function deleteDraft(repo, id, mainWt) {
  draftId(id);
  try { fs.unlinkSync(path.join(await draftsDir(repo), `${id}.json`)); } catch { /* già tolta */ }
  if (mainWt) removeMeta(draftWorkDir(mainWt, id), { recursive: true });
}

// Lo stato di una bozza vista dal pannello.
function draftState(mainWt, d, alive) {
  const dir = draftWorkDir(mainWt, d.id);
  const status = readJson(path.join(dir, 'status.json'), null);
  let spec = null;
  try { spec = fs.readFileSync(path.join(dir, 'spec.md'), 'utf8'); } catch { /* non ancora */ }
  let st = 'draft';
  if (d.taskId) st = 'task';
  // Specifica scritta e sessione finita (anche senza lo stato «done»: crash, terminale chiuso): si può farne una task.
  else if (spec && (!status || status.state === 'done' || status.step === 'done' || !alive)) st = 'ready';
  else if (d.session) {
    const s = status && status.state;
    st = s === 'waiting' ? 'you' : s === 'stopped' ? 'stop' : s === 'done' ? (spec ? 'ready' : 'stop') : 'run';
    if (st === 'run' && !alive) st = 'stop';
  }
  return { status, spec, st, dir };
}

// ---------- domande e risposte ----------
// Domande dallo stato di Claude, in una forma sola: elenco di { id, text, doubt, why, options[], multi, recommendWhy,
// structured } (lib/questions.js; le domande di prima, solo testo o senza spiegazioni, restano valide).
function questionsOf(status) { return QN.parse(status); }

// answers: { [id]: { choice: [label…], text, decide } }; extra: { ideas: [titoli], suggestions: [testi], note }
function answersMarkdown(questions, answers, extra = {}) {
  const out = ['# Risposte', ''];
  questions.forEach((q, i) => {
    const a = answers[q.id] || {};
    out.push(`## ${i + 1}. ${q.text}`, '');
    if (a.decide) out.push('Decidi tu, con la scelta che consigli.');
    else if (a.prudent) out.push('Non so: scegli l\'opzione più prudente (reversibile, che cambia meno) e scrivi quale hai scelto.' + (a.text && a.text.trim() ? `\nNote: ${a.text.trim()}` : ''));
    else {
      if (a.choice && a.choice.length) out.push(`Scelta: ${a.choice.join('; ')}`);
      if (a.text && a.text.trim()) out.push(`${a.choice && a.choice.length ? 'Note' : 'Risposta'}: ${a.text.trim()}`);
      if (!(a.choice && a.choice.length) && !(a.text && a.text.trim())) out.push('Nessuna risposta: decidi tu.');
    }
    out.push('');
  });
  if (extra.ideas && extra.ideas.length) out.push('## Idee scelte', '', ...extra.ideas.map(x => `- ${x}`), '');
  if (extra.suggestions && extra.suggestions.length) out.push('## Suggerimenti accettati', '', ...extra.suggestions.map(x => `- ${x}`), '');
  if (extra.note && extra.note.trim()) out.push('## Altro', '', extra.note.trim(), '');
  return out.join('\n');
}

// Scrive le risposte, segna lo stato «running» (Claude riprende) e restituisce il percorso relativo a cwd, con le barre /.
// mark: false scrive solo il file delle risposte; lo stato (domande tolte, «Claude legge le tue risposte») lo cambia
// markAnswered, quando la riga è davvero arrivata all'agente. Un invio annullato lascia le domande dov'erano.
// Sotto lucchetto (answersLock, accanto ad answers.md e fuori da git): due finestre che rispondono insieme non mescolano
// le risposte, e il confronto con lo stato letto prima (markAnswered) non si mischia con la scrittura dell'altra.
// guardMeta: il lucchetto (una cartella) non nasce attraverso un collegamento, come i metadati che protegge
const answersLock = answersPath => guardMeta(answersPath + '.lock');
// Un file per invio (id): answers-<id>.md accanto ad answers.md, scritto una volta e mai riscritto. La riga all'agente
// nomina quel file: un secondo invio (un'altra finestra, un doppio clic) non cambia le risposte che l'agente sta per
// leggere, e un invio che non arriva all'agente non tocca niente di ciò che legge. answers.md resta l'ultimo invio
// ARRIVATO (answersDelivered), per chi lo cerca lì. Si tengono gli ultimi ANSWERS_KEEP file.
const ANSWERS_KEEP = 20;
const answersFile = (answersPath, id) => path.join(path.dirname(answersPath), `answers-${String(id).replace(/[^\w-]/g, '')}.md`);
const ANSWERS_RE = /^answers-[\w-]+\.md$/;
function pruneAnswers(answersPath) {
  const dir = path.dirname(answersPath);
  let list; try { list = fs.readdirSync(dir).filter(n => ANSWERS_RE.test(n)); } catch { return; }
  const at = n => { try { return fs.lstatSync(path.join(dir, n)).mtimeMs; } catch { return 0; } };
  for (const n of list.sort((a, b) => at(b) - at(a) || (a < b ? 1 : -1)).slice(ANSWERS_KEEP)) { try { removeMeta(path.join(dir, n)); } catch { /* resta */ } }
}
function clearAnswers(answersPath) {
  removeMeta(answersPath);
  const dir = path.dirname(answersPath);
  let list; try { list = fs.readdirSync(dir).filter(n => ANSWERS_RE.test(n)); } catch { return; }
  for (const n of list) removeMeta(path.join(dir, n));
}
function writeAnswers({ answersPath, statusPath, cwd, md, mark = true, id = null }) {
  const target = id ? answersFile(answersPath, id) : answersPath;
  withFileLock(answersLock(answersPath), () => {
    if (id && fs.existsSync(target)) throw new Error(`answers-${id}.md esiste già`);
    writeMeta(target, md); // mai attraverso un collegamento: un file di risposte verso un file fuori dal progetto non si tocca
    if (id) pruneAnswers(answersPath);
    if (mark) markAnsweredNow(statusPath);
  });
  return path.relative(cwd, target).split(path.sep).join('/');
}
// La riga con le risposte id è arrivata all'agente: answers.md diventa quelle (copia, sotto lo stesso lucchetto).
function answersDelivered(answersPath, id) {
  withFileLock(answersLock(answersPath), () => {
    let md; try { md = fs.readFileSync(answersFile(answersPath, id), 'utf8'); } catch { return; }
    writeMeta(answersPath, md);
  });
}
// expect (facoltativo): il testo di status.json letto prima dell'invio. Se nel frattempo l'agente lo ha riscritto
// (nuove domande, fine del turno), il suo stato vale più del nostro: non si tocca. Restituisce true se ha scritto.
// answersPath (facoltativo): per il lucchetto, lo stesso di writeAnswers.
function markAnswered(statusPath, expect, answersPath) {
  if (!answersPath) return markAnsweredNow(statusPath, expect);
  return withFileLock(answersLock(answersPath), () => markAnsweredNow(statusPath, expect));
}
function markAnsweredNow(statusPath, expect) {
  let raw; try { raw = fs.readFileSync(statusPath, 'utf8'); } catch { return false; }
  if (expect !== undefined && raw !== expect) return false;
  let st; try { st = JSON.parse(raw); } catch { return false; }
  if (!st || typeof st !== 'object') return false;
  const { questions, question, options, ...rest } = st; void questions; void question; void options;
  writeJson(statusPath, { ...rest, state: 'running', note: L('Claude legge le tue risposte'), answered: Date.now() });
  return true;
}

// ---------- confronto fra proposte ----------
// Il verdetto di Claude sta nella cartella principale, fuori da git (.maat/studio/ è escluso).
function compareRel(root) { return `.maat/studio/compare/${root}.md`; }
function compareFile(mainWt, root) { return path.join(mainWt, ...compareRel(root).split('/')); }
// Dove scrivono gli agganci della sessione di confronto (richieste nel terminale, attività, la sessione con il percorso
// del trascritto): una cartella sua, perché la sessione gira nella cartella principale insieme alle tue.
function compareHooksDir(mainWt, root) { return path.join(mainWt, '.maat', 'studio', 'compare', `${draftId(root)}.agganci`); }
// Il comando per la sessione di confronto: sola lettura, verdetto in un file, prima riga «Consiglio: Pn».
function comparePrompt({ title, base, items, rel }) {
  const list = items.map(x => `P${x.n} = ramo ${x.branch} (worktree ${x.worktree})`).join('; ');
  return `Confronta ${items.length} proposte indipendenti per la stessa richiesta, «${title}». ${list}. Ramo principale: ${base}. ` +
    `Per ognuna leggi git diff ${base}...<ramo>, il file .maat/status.json del suo worktree (riassunto, test) e la richiesta. ` +
    'Non modificare file, rami né worktree: è solo un confronto. ' +
    'Valuta: aderenza alla richiesta, correttezza, semplicità, rischi, dipendenze nuove, test (sono test diversi: non confrontare solo i numeri). ' +
    `Scrivi il verdetto in markdown nel file ${rel}: la prima riga esattamente «Consiglio: P<numero>», poi una riga di motivo, ` +
    'poi per ogni proposta un titolo «## P<numero>» con punti brevi (pregi, difetti, rischi). Poi fermati.';
}
// Il verdetto letto dal file: { pick (numero o null), text, at }.
function readCompare(mainWt, root) {
  const f = compareFile(mainWt, root);
  let text, at;
  try { text = fs.readFileSync(f, 'utf8'); at = fs.statSync(f).mtimeMs; } catch { return null; }
  const m = text.match(/^\s*\**Consiglio:?\**\s*:?\s*P\s*(\d+)/im);
  return { pick: m ? Number(m[1]) : null, text: text.slice(0, 20000), at };
}

// Artefatto dei test: un file che i test producono (report, coverage, log, cache), riconosciuto da cartella o nome.
// Un file nuovo che non ha questa forma conta come sorgente: se compare durante i test, l'esito non vale. I file che git
// ignora (.gitignore) non entrano mai nell'impronta: è il modo per dichiarare altri artefatti.
// Cache e cartelle di report dal nome inequivocabile: valgono ovunque si trovino.
const CACHE_DIRS = new Set(['.pytest_cache', '__pycache__', '.mypy_cache', '.ruff_cache', '.tox', '.jest-cache', '.nyc_output', 'surefire-reports', 'failsafe-reports']);
// Cartelle di output dei test: solo alla radice del progetto (src/reports/… è codice). Quelle di report HTML possono
// contenere anche .js; nelle altre un file di codice resta sorgente.
const OUTPUT_DIRS = new Set(['coverage', 'htmlcov', 'test-results', 'test-reports', 'playwright-report', 'allure-results', 'allure-report', 'test-output', 'reports', 'report', 'junit']);
const HTML_REPORT_DIRS = new Set(['coverage', 'htmlcov', 'playwright-report', 'allure-report']);
const SOURCE_EXT = /\.(m?[jt]sx?|c[jt]s|py|go|rs|java|kts?|scala|rb|php|cs|fs|c|cc|cpp|h|hpp|swift|vue|svelte|dart|exs?|sql|sh|ps1)$/i;
// Nomi tipici dei report: quelli specifici ovunque, quelli generici (report.json, results.xml…) solo alla radice.
const ARTIFACT_FILE = /(\.(log|lcov|trx|pyc|tap)$)|(^lcov\.info$)|(^\.coverage(\..*)?$)|(^junit([._-][^/]*)?\.xml$)|(^TEST-.*\.xml$)|(\.junit\.xml$)/i;
const ARTIFACT_ROOT_FILE = /^(coverage|junit|test-?results?|test-?report|report|results?)([._-][^/]*)?\.(xml|json|html|txt)$/i;
function isTestArtifact(file) {
  const parts = String(file || '').replace(/\\/g, '/').split('/');
  const name = parts[parts.length - 1], dirs = parts.slice(0, -1);
  if (dirs.some(d => CACHE_DIRS.has(d))) return true;
  if (dirs.length && OUTPUT_DIRS.has(dirs[0])) return !SOURCE_EXT.test(name) || HTML_REPORT_DIRS.has(dirs[0]);
  return ARTIFACT_FILE.test(name) || (!dirs.length && ARTIFACT_ROOT_FILE.test(name));
}
// Una corsa che aveva registrato come artefatti file che non lo sono (versioni precedenti): il sorgente era cambiato.
const wrongArtifacts = run => Array.isArray(run.artifacts) && run.artifacts.some(f => !isTestArtifact(f));

// Una voce di deploy.json (l'ultima pubblicazione di un ambiente), letta sempre allo stesso modo. state:
//   running      il comando sta girando (il processo che lo segue è vivo: questa finestra o un'altra)
//   interrupted  era in corso, ma quel processo non c'è più (finestra chiusa, VS Code caduto): esito sconosciuto
//   ok           il comando è terminato con codice 0 sul commit registrato, con la cartella rimasta com'era. Non prova
//                che il server giri quella versione: Maat Studio non lo può controllare
//   failed       il comando è terminato con un errore
//   uncertain    terminato, ma non si sa che cosa è arrivato: fermato per tempo, o la cartella è cambiata mentre girava
// Le voci delle versioni precedenti (senza state): ok o failed come prima, quelle fermate per tempo incerte.
// v (DEPLOY_V): con quali controlli è stata scritta. 2 = dalla 0.18.5: commit confermato e ricontrollato sotto il
// lucchetto, cartella ferma mentre il comando girava, dirty sempre scritto (anche 0). checked dice se la voce ha tutto
// questo, completo e ben formato: solo allora un DEV «ok» autorizza la produzione. Le voci di prima (senza v, o con v
// più basso) e quelle incomplete restano nella storia, ma checked è falso: informazione mancante non è un controllo
// superato. Non si guarda la data.
const DEPLOY_V = 2;
const DEPLOY_STATES = ['running', 'interrupted', 'ok', 'failed', 'uncertain'];
const DEPLOY_RUN_MAX_MS = 2 * 60 * 60 * 1000; // il comando si ferma dopo un'ora: oltre due, «in corso» è un resto
function deployRecord(d) {
  if (!d || typeof d !== 'object' || typeof d.commit !== 'string') return null;
  let state = DEPLOY_STATES.includes(d.state) ? d.state : d.ok ? 'ok' : d.timedOut ? 'uncertain' : 'failed';
  if (state === 'running' && !(Number(d.pid) > 0 && pidAlive(Number(d.pid)) && Date.now() - (Number(d.at) || 0) < DEPLOY_RUN_MAX_MS)) state = 'interrupted';
  return {
    commit: d.commit, branch: typeof d.branch === 'string' ? d.branch : '', at: Number(d.at) || 0, state, ok: state === 'ok',
    code: d.code == null ? null : d.code, ms: Number(d.ms) || 0, command: String(d.command || ''), tail: String(d.tail || ''),
    timedOut: !!d.timedOut, dirty: Number(d.dirty) || 0, why: typeof d.why === 'string' ? d.why : '', mine: state === 'running' && Number(d.pid) === process.pid,
    legacy: !(Number(d.v) >= DEPLOY_V),
    checked: Number(d.v) >= DEPLOY_V && /^[0-9a-f]{40}$/.test(d.commit) && typeof d.branch === 'string' && d.branch !== ''
      && DEPLOY_STATES.includes(d.state) && Number.isInteger(d.dirty) && d.dirty >= 0 && Number(d.at) > 0,
  };
}

module.exports = {
  isTestArtifact, deployRecord, DEPLOY_V,
  withFileLock, updateJson, pidAlive,
  compareRel, compareFile, compareHooksDir, comparePrompt, readCompare,
  home, logEvent, readEvents, loadSettings, saveSettings, detectTestCommand, testCandidates, runCommand, summarizeTests, countsOf, testState, combinedKey, suiteKey, suitesKey, configOk, testRuns, saveTestRun,
  SUITE_KINDS, DEFAULT_SUITE, testSuites, requiredSuites, suitesState, suiteFromCandidate,
  suiteCandidates: root => testCandidates(root, 3, 600, true).map(suiteFromCandidate),
  listDrafts, getDraft, saveDraft, deleteDraft, draftWorkDir, draftState, questionsOf, answersMarkdown, writeAnswers, answersDelivered, clearAnswers, markAnswered, writeJson, readJson, newId,
  guardMeta, writeMeta, appendMeta, removeMeta, checkMetaDirs, UnsafeMetaPath,
};

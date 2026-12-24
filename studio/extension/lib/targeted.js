'use strict';
// Test mirati: prima solo i test collegati ai file cambiati dalla task, poi (se sono verdi) tutti. Una prima risposta in
// pochi secondi; l'esito che vale per l'unione resta sempre quello di tutti i test.
//
// Quali test, con regole semplici e dichiarate (niente intelligenza artificiale):
//   1. i file di test cambiati dalla task;
//   2. i test con il nome del file cambiato (foo.js → foo.test.js, foo.spec.ts, test_foo.py, foo_test.go, FooTest.java…);
//   3. i test che importano il modulo cambiato (require/import/from), cercati leggendo i file di test, con dei limiti;
//      per Go, i test dello stesso pacchetto (la stessa cartella).
// Come eseguirli, per i comandi che si sanno indirizzare a dei file: node --test, vitest, jest, pytest, go test, e gli
// script di package.json che sono uno di questi. Gli altri: tutti i test subito, e lo si dice.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const SQ = require('./shq');
const { L } = require('../media/i18n');

// ---------- quali file sono test ----------
const TEST_RULES = [
  /\.(test|spec)\.[cm]?[jt]sx?$/i,      // foo.test.js, foo.spec.ts
  /(^|\/)__tests__\/.+\.[cm]?[jt]sx?$/i, // __tests__/foo.js
  /(^|\/)test_[^/]+\.py$/,               // test_foo.py
  /(^|\/)[^/]+_test\.py$/,               // foo_test.py
  /_test\.go$/,                          // foo_test.go
  /(^|\/)[^/]+(Test|Tests|IT)\.(java|kt)$/, // FooTest.java
  /(^|\/)[^/]+_(spec|test)\.rb$/,        // foo_spec.rb
];
const norm = f => String(f || '').replace(/\\/g, '/');
function isTestFile(file) { const f = norm(file); return TEST_RULES.some(re => re.test(f)); }

// Di cosa parla un test, dal nome: foo.test.js, test_foo.py, foo_test.go, FooTest.java → «foo».
function subjectOf(file) {
  let n = path.posix.basename(norm(file));
  if (/(^|\/)__tests__\//.test(norm(file)) && !/\.(test|spec)\./i.test(n)) n = n.replace(/\.[^.]+$/, '');
  n = n.replace(/\.[cm]?[jt]sx?$|\.py$|\.go$|\.java$|\.kt$|\.rb$/i, '').replace(/\.(test|spec)$/i, '').replace(/^test_/, '').replace(/_(test|spec)$/, '').replace(/(Test|Tests|IT)$/, '');
  return n.toLowerCase();
}
// Il nome del modulo di un file di codice: foo.js → «foo»; lib/foo/index.js e pkg/foo/__init__.py → «foo».
const CODE_EXT = /\.(m?[jt]sx?|c[jt]s|vue|svelte|py|go|java|kt|rb)$/i;
function moduleOf(file) {
  const f = norm(file);
  let n = path.posix.basename(f).replace(/\.[^.]+$/, '');
  if (n === 'index' || n === '__init__') n = path.posix.basename(path.posix.dirname(f));
  return n && n !== '.' ? n : '';
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Un test importa il modulo? Le forme comuni di JavaScript/TypeScript, Python e Java/Kotlin. Volutamente semplici.
function importsModule(text, mod) {
  if (!mod || mod.length < 2) return false;
  const m = esc(mod);
  const js = new RegExp(`(?:\\brequire\\s*\\(\\s*|\\bimport\\s*\\(\\s*|\\bfrom\\s+|\\bimport\\s+)(['"\`])(?:[^'"\`\\n]*/)?${m}(?:\\.[cm]?[jt]sx?|\\.vue|\\.svelte|/index(?:\\.[cm]?[jt]sx?)?)?\\1`, 'i');
  const py = new RegExp(`(?:^|\\n)\\s*(?:from\\s+[\\w.]*\\b${m}\\b[\\w.]*\\s+import\\b|import\\s+[\\w.]*\\b${m}\\b|from\\s+[\\w.]+\\s+import\\s+[^\\n]*\\b${m}\\b)`);
  const jv = new RegExp(`(?:^|\\n)\\s*import\\s+(?:static\\s+)?[\\w.]*\\.${m}\\b`, 'i');
  return js.test(text) || py.test(text) || jv.test(text);
}

// Limiti della ricerca degli import: quanti file di test si leggono, quanto di ognuno, quanto in tutto.
const LIMITS = { files: 3000, fileBytes: 256 * 1024, totalBytes: 24 * 1024 * 1024 };

// I test collegati ai file cambiati. changed: [{ file, status }] (come G.changedFiles); tests: tutti i file di test;
// read(file): il testo del file o null. Restituisce [{ file, why: 'changed'|'name'|'import'|'package', from }], in
// ordine di nome, e scanned (quanti file di test letti per gli import), truncated (limiti raggiunti).
function relatedTests(changed, tests, read, limits = LIMITS) {
  const out = new Map();
  const add = (file, why, from) => { if (!out.has(file)) out.set(file, { file, why, from }); };
  const all = [...new Set((tests || []).map(norm))];
  const ch = (changed || []).map(c => typeof c === 'string' ? { file: norm(c), status: 'M' } : { ...c, file: norm(c.file) });
  // 1. test cambiati (non quelli tolti: non si possono eseguire)
  for (const c of ch) if (isTestFile(c.file) && c.status !== 'D' && all.includes(c.file)) add(c.file, 'changed', c.file);
  const sources = ch.filter(c => !isTestFile(c.file) && CODE_EXT.test(c.file));
  // 2. per nome
  for (const s of sources) {
    const mod = moduleOf(s.file).toLowerCase();
    if (!mod) continue;
    for (const t of all) if (subjectOf(t) === mod) add(t, 'name', s.file);
  }
  // 2b. Go: un file di un pacchetto vale per i test del pacchetto (la stessa cartella)
  for (const s of sources.filter(x => /\.go$/.test(x.file))) {
    const dir = path.posix.dirname(s.file);
    for (const t of all) if (/_test\.go$/.test(t) && path.posix.dirname(t) === dir) add(t, 'package', s.file);
  }
  // 3. per import: si leggono i file di test (con dei limiti) e si cerca il nome del modulo
  let scanned = 0, bytes = 0, truncated = false;
  const mods = [...new Map(sources.filter(s => !/\.go$/.test(s.file)).map(s => [moduleOf(s.file), s.file])).entries()].filter(([m]) => m.length >= 2);
  if (mods.length) {
    for (const t of all) {
      if (out.has(t)) continue;
      if (scanned >= limits.files || bytes >= limits.totalBytes) { truncated = true; break; }
      const text = read(t, limits.fileBytes);
      scanned++;
      if (typeof text !== 'string') continue;
      bytes += text.length;
      const hit = mods.find(([m]) => importsModule(text, m));
      if (hit) add(t, 'import', hit[1]);
    }
  }
  return { tests: [...out.values()].sort((a, b) => a.file.localeCompare(b.file)), scanned, truncated };
}

// I file di test della cartella: tracciati e nuovi non ignorati (git ls-files), senza .maat/.
async function listTests(worktree, max = 20000) {
  // -z: i nomi come sono (senza, git mette fra virgolette quelli con lettere accentate o simboli)
  const r = await G.git(worktree, ['ls-files', '-z', '-co', '--exclude-standard'], { allowFail: true });
  return r.stdout.split('\0').filter(f => f && !f.startsWith('.maat/') && isTestFile(f)).slice(0, max);
}
function reader(worktree) {
  return (file, maxBytes) => {
    try {
      const p = path.join(worktree, file);
      const st = fs.statSync(p);
      if (!st.isFile()) return null;
      if (st.size <= maxBytes) return fs.readFileSync(p, 'utf8');
      const fd = fs.openSync(p, 'r');
      try { const b = Buffer.alloc(maxBytes); const n = fs.readSync(fd, b, 0, maxBytes, 0); return b.slice(0, n).toString('utf8'); } finally { fs.closeSync(fd); }
    } catch { return null; }
  };
}

// ---------- il comando che esegue solo quei file ----------
const JS = /\.([cm]?[jt]sx?|vue|svelte)$/i;
const isPathArg = a => /[/*]/.test(a) || /\.[cm]?[jt]sx?$/i.test(a);

// core: il comando senza «cd cartella &&»; files: relativi alla cartella del comando. Restituisce { runner, command, files }
// oppure { fallback: motivo }. pkg(dir): gli script di package.json di quella cartella (per npm/pnpm/yarn).
// quote: come proteggere un percorso per la shell che eseguirà il comando (cmd.exe su Windows, sh altrove: lib/shq.js).
function buildCore(core, files, scripts, depth = 0, quote = f => SQ.quote(f)) {
  const c = core.trim();
  const pick = re => files.filter(f => re.test(f));
  // pytest
  if (/^(?:python3?|py(?:\s+-3)?)\s+-m\s+pytest\b|^pytest\b/.test(c)) {
    const fs_ = pick(/\.py$/);
    return fs_.length ? { runner: 'pytest', command: `${c} ${fs_.map(quote).join(' ')}`, files: fs_ } : { none: true };
  }
  // go test: i pacchetti (le cartelle) dei test scelti, al posto di ./... o dei pacchetti del comando
  if (/^go\s+test\b/.test(c)) {
    const fs_ = pick(/_test\.go$/);
    if (!fs_.length) return { none: true };
    const pkgs = [...new Set(fs_.map(f => { const d = path.posix.dirname(f); return d === '.' ? '.' : `./${d}`; }))];
    const flags = c.split(/\s+/).slice(2).filter(a => !(a.startsWith('./') || a === '.' || a.endsWith('...')));
    return { runner: 'go', command: ['go', 'test', ...flags, ...pkgs].join(' '), files: fs_ };
  }
  // vitest e jest: i file in coda
  const vj = /^(?:(npx|pnpm(?:\s+exec)?|yarn)\s+)?(vitest|jest)\b/.exec(c);
  if (vj) {
    const fs_ = pick(JS);
    return fs_.length ? { runner: vj[2], command: `${c} ${fs_.map(quote).join(' ')}`, files: fs_ } : { none: true };
  }
  // node --test: le opzioni restano, i percorsi del comando lasciano il posto ai file scelti
  if (/^node\b/.test(c) && /(^|\s)--test(\s|=|$)/.test(c)) {
    const fs_ = pick(JS);
    if (!fs_.length) return { none: true };
    const args = c.split(/\s+/).slice(1).filter(a => !isPathArg(a));
    return { runner: 'node', command: ['node', ...args, ...fs_.map(quote)].join(' '), files: fs_ };
  }
  // npm/pnpm/yarn: lo script di package.json, se è uno dei comandi qui sopra (con npx per vitest e jest)
  const pm = /^(npm|pnpm|yarn)\s+(?:run\s+)?([\w:.-]+)\s*$/.exec(c);
  if (pm && depth === 0) {
    const name = pm[2] === 'run' ? null : pm[2];
    const script = name && scripts ? scripts[name] : null;
    if (!script) return { fallback: L('non trovo lo script «{0}» in package.json', name || c) };
    if (/&&|\|\||;|\|/.test(script)) return { fallback: L('lo script «{0}» esegue più comandi', name) };
    const inner = /^(vitest|jest)\b/.test(script.trim()) ? `npx ${script.trim()}` : script.trim();
    const r = buildCore(inner, files, null, depth + 1, quote);
    if (r.fallback) return { fallback: L('lo script «{0}» ({1}) non permette di scegliere i file di test', name, script.trim().slice(0, 60)) };
    return r;
  }
  return { fallback: L('il comando «{0}» non permette di scegliere i file di test', c.slice(0, 80)) };
}

// Il comando mirato per una suite. command: quello della suite; tests: i test scelti (relativi alla radice);
// root: la cartella della task (per package.json). Restituisce { runner, command, files } (files relativi alla radice),
// { none: true } se nessuno dei test scelti è di questa suite, o { fallback: motivo }.
// platform: la shell che eseguirà il comando (per i test; di solito quella di questo computer).
function targetedCommand(command, tests, root, platform = process.platform) {
  try { return targetedIn(command, tests, root, platform); } catch (e) { return { fallback: L('un percorso non si può scrivere nel comando: {0}', e.message) }; }
}
function targetedIn(command, tests, root, platform) {
  const c = String(command || '').trim();
  const q = f => SQ.quote(f, platform);
  let rel = '', core = c, prefix = '';
  const cd = SQ.parseCd(c, platform);
  const npre = cd ? null : /^npm\s+--prefix\s+("[^"]+"|'[^']+'|\S+)\s+(.+)$/.exec(c);
  if (cd) { rel = cd.rel.trim().replace(/\\/g, '/').replace(/^\.\/|\/$/g, ''); core = cd.rest; prefix = `cd ${SQ.quote(SQ.dirArg(rel, platform), platform)} && `; }
  else if (npre) { rel = (SQ.readWord(npre[1], 0, platform) || { value: npre[1] }).value.replace(/\\/g, '/').replace(/^\.\/|\/$/g, ''); core = `npm ${npre[2]}`; prefix = `cd ${SQ.quote(SQ.dirArg(rel, platform), platform)} && `; }
  if (/&&|\|\||;|\|/.test(core)) return { fallback: L('il comando «{0}» esegue più comandi', c.slice(0, 80)) };
  const inDir = rel ? tests.filter(f => f.startsWith(rel + '/')).map(f => f.slice(rel.length + 1)) : tests.slice();
  let scripts = null;
  if (root && /^(npm|pnpm|yarn)\b/.test(core)) {
    try { scripts = (JSON.parse(fs.readFileSync(path.join(root, rel, 'package.json'), 'utf8')) || {}).scripts || {}; } catch { scripts = {}; }
  }
  if (!inDir.length) {
    // nessun test scelto in questa cartella: se il comando sa scegliere i file, non c'è niente di mirato da eseguire
    const probe = buildCore(core, ['x.test.js', 'test_x.py', 'x_test.go'], scripts, 0, q);
    return probe.fallback ? probe : { none: true };
  }
  const r = buildCore(core, inDir, scripts, 0, q);
  if (!r.command) return r;
  // il comando di npm vuole l'argomento «--» prima dei file: qui si eseguono direttamente, non serve
  return { runner: r.runner, command: prefix + r.command, files: r.files.map(f => rel ? `${rel}/${f}` : f) };
}

// Il piano di una corsa: per ogni suite, il comando mirato o il motivo per cui si eseguono subito tutti i test.
// changed: i file cambiati dalla task; tests: tutti i file di test; read: come in relatedTests.
// Restituisce { related, suites: [{ suite, targeted: { runner, command, files } | null, why }] }.
// why: 'none' (nessun test collegato in questa suite), 'all' (i test collegati sono tutti i test: tanto vale tutti),
// oppure il testo del ripiego (il comando non sa scegliere i file).
function planSuites(suites, changed, tests, read, root) {
  const rel = relatedTests(changed, tests, read);
  const files = rel.tests.map(x => x.file);
  return {
    related: rel,
    suites: (suites || []).map(s => {
      if (!files.length) return { suite: s, targeted: null, why: 'none' };
      const r = targetedCommand(s.command, files, root);
      if (r.fallback) return { suite: s, targeted: null, why: r.fallback };
      if (r.none) return { suite: s, targeted: null, why: 'none' };
      // tutti i test di questa suite sono già fra quelli scelti: due corse uguali non servono
      const mine = targetedCommand(s.command, tests, root).files || [];
      if (mine.length && r.files.length >= mine.length) return { suite: s, targeted: null, why: 'all' };
      return { suite: s, targeted: r, why: null };
    }),
  };
}

// Il piano per la cartella di una task (legge git e i file). base: il ramo principale.
async function plan(worktree, base, suites) {
  const changed = await G.changedFiles(worktree, base).catch(() => []);
  const tests = await listTests(worktree);
  return planSuites(suites, changed, tests, reader(worktree), worktree);
}

// Un esito mirato verde non vale mai come «test verdi»: vale solo la corsa di tutti i test. Uno rosso sì (un test rosso
// fra quelli mirati è rosso anche fra tutti).
const countsForValidity = run => !(run && run.targeted && run.ok);

module.exports = { isTestFile, subjectOf, moduleOf, importsModule, relatedTests, listTests, reader, targetedCommand, planSuites, plan, countsForValidity, LIMITS };

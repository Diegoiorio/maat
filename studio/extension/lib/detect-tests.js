'use strict';
// Riconosce i comandi dei test di un progetto, anche quando non stanno nella radice: monorepo (workspace di npm,
// pnpm, yarn, turbo, nx, lerna) e cartelle di linguaggi diversi (per esempio il frontend con vitest e il backend con
// pytest). Ogni candidato ha una fiducia (0-1), il motivo e, dove il programma lo permette, un comando che elenca i
// test senza eseguirli: serve a verificarlo prima di salvarlo. Legge soltanto file; non esegue niente (la verifica è
// in verify, con un esecutore passato da chi chiama).
const fs = require('fs');
const path = require('path');
const SQ = require('./shq');
const { L } = require('../media/i18n');

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv', 'env', '__pycache__', '.next', '.nuxt', '.output', 'coverage', '.maat', 'bin', 'obj', '.gradle', '.idea', '.vscode', 'site-packages', 'Pods', 'DerivedData', '.turbo', '.cache', 'tmp', 'temp', 'logs']);
const HIGH = 0.8; // da qui in su si imposta da solo

const readText = (f, max = 256 * 1024) => { try { const st = fs.statSync(f); if (!st.isFile() || st.size > max) return ''; return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const readJson = f => { const t = readText(f); if (!t) return null; try { return JSON.parse(t); } catch { return null; } };
const listDir = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };

// Il programma che uno script di package.json lancia (il primo riconosciuto).
const RUNNERS = [
  ['turbo', /\bturbo\s+(run\s+)?test\b/], ['nx', /\bnx\s+(run-many|affected|run)\b/], ['lerna', /\blerna\s+run\b/],
  ['vitest', /\bvitest\b/], ['jest', /\bjest\b|react-scripts\s+test|craco\s+test/], ['mocha', /\bmocha\b/], ['node', /\bnode\s+(?:[^|&;]*\s)?--test\b/],
  ['ava', /\bava\b/], ['tap', /\btap\b/], ['karma', /\bkarma\b|\bng\s+test\b/], ['playwright', /\bplaywright\s+test\b/], ['cypress', /\bcypress\s+run\b/],
  ['jasmine', /\bjasmine\b/], ['uvu', /\buvu\b/], ['bun', /\bbun\s+test\b/], ['deno', /\bdeno\s+test\b/],
];
const runnerOf = s => (RUNNERS.find(([, re]) => re.test(String(s || ''))) || [null])[0];
const E2E = new Set(['playwright', 'cypress']);
const UI = /^(vue|react|react-dom|svelte|@angular\/core|nuxt|next|solid-js|preact|@sveltejs\/kit|astro|lit)$/;

// Il gestore di pacchetti: il campo packageManager, poi i file di blocco della cartella o di una cartella sopra (monorepo).
function packageManager(dir, root, pkg) {
  const field = String((pkg && pkg.packageManager) || '');
  const m = /^(npm|pnpm|yarn|bun)@/.exec(field);
  if (m) return m[1];
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'pnpm-lock.yaml'))) return 'pnpm';
    if (fs.existsSync(path.join(d, 'yarn.lock'))) return 'yarn';
    if (fs.existsSync(path.join(d, 'bun.lockb')) || fs.existsSync(path.join(d, 'bun.lock'))) return 'bun';
    if (fs.existsSync(path.join(d, 'package-lock.json'))) return 'npm';
    if (path.relative(root, d) === '' || path.dirname(d) === d) break;
  }
  return 'npm';
}
const runScript = (pm, k) => k === 'test' ? `${pm} test` : `${pm} run ${k}`;
const npx = (pm, bin) => pm === 'pnpm' ? `pnpm exec ${bin}` : pm === 'yarn' ? `yarn ${bin}` : pm === 'bun' ? `bunx ${bin}` : `npx --no-install ${bin}`;
// Come elencare i test senza eseguirli, per programma.
function nodeList(runner, pm) {
  if (runner === 'vitest') return `${npx(pm, 'vitest')} list`;
  if (runner === 'jest') return `${npx(pm, 'jest')} --listTests`;
  if (runner === 'mocha') return `${npx(pm, 'mocha')} --dry-run`;
  if (runner === 'playwright') return `${npx(pm, 'playwright')} test --list`;
  return null;
}

// Le cartelle dei pacchetti di un monorepo (solo i modelli semplici: «packages/*», «apps/**», «tools/cli»).
function workspaceGlobs(root) {
  const pkg = readJson(path.join(root, 'package.json')) || {};
  const out = [];
  const ws = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : [];
  out.push(...ws);
  const pnpm = readText(path.join(root, 'pnpm-workspace.yaml'));
  if (pnpm) { let inPk = false; for (const line of pnpm.split(/\r?\n/)) { if (/^packages\s*:/.test(line)) { inPk = true; continue; } if (inPk) { const m = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(line); if (m) out.push(m[1]); else if (/^\S/.test(line)) inPk = false; } } }
  const lerna = readJson(path.join(root, 'lerna.json'));
  if (lerna && Array.isArray(lerna.packages)) out.push(...lerna.packages);
  return [...new Set(out.filter(x => typeof x === 'string' && !x.startsWith('!')))];
}
function monorepoKind(root) {
  const k = [];
  if (fs.existsSync(path.join(root, 'turbo.json'))) k.push('turbo');
  if (fs.existsSync(path.join(root, 'nx.json'))) k.push('nx');
  if (fs.existsSync(path.join(root, 'lerna.json'))) k.push('lerna');
  if (fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) k.push('pnpm');
  const pkg = readJson(path.join(root, 'package.json'));
  if (pkg && pkg.workspaces) k.push('workspaces');
  return k;
}
// turbo.json ha un compito «test»? (turbo 1: pipeline, turbo 2: tasks)
function turboHasTest(root) {
  const j = readJson(path.join(root, 'turbo.json')) || {};
  const t = j.tasks || j.pipeline || {};
  return Object.keys(t).some(k => k === 'test' || /(^|#)test$/.test(k));
}

const has = (dir, f) => fs.existsSync(path.join(dir, f));
const anyFile = (dir, re, depth = 0) => {
  for (const e of listDir(dir)) {
    if (e.isFile() && re.test(e.name)) return true;
    if (depth > 0 && e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.') && anyFile(path.join(dir, e.name), re, depth - 1)) return true;
  }
  return false;
};

// I candidati di una cartella. rel: la sottocartella rispetto al progetto ('' = la radice), con le barre «/».
// Ognuno: { command, list, dir, eco, runner, kind, confidence, why, onDemand?, aggregate? }
// platform: la shell che eseguirà i comandi (cmd.exe su Windows, sh altrove); la cartella nel «cd» è protetta per
// quella (spazi, apostrofi, &, (, #, $, %, lettere accentate: lib/shq.js).
function candidatesIn(dir, rel, root, platform = process.platform) {
  const out = [];
  const where = rel ? L(' in {0}', rel) : '';
  const inDir = c => SQ.inDir(rel, c, platform);
  const add = o => out.push({ dir: rel, kind: null, ...o, command: inDir(o.command), list: inDir(o.list || null) });
  const names = new Set(listDir(dir).map(e => e.name));

  // JavaScript / TypeScript
  if (names.has('package.json')) {
    const pkg = readJson(path.join(dir, 'package.json')) || {};
    const sc = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const pm = packageManager(dir, root, pkg);
    const ui = Object.keys(deps).some(d => UI.test(d));
    const real = s => s && !/no test specified|exit 1\s*$/.test(s) && !/^\s*echo\b[^&|;]*$/.test(s);
    const mono = monorepoKind(dir);
    if (real(sc.test)) {
      const r = runnerOf(sc.test);
      const agg = ['turbo', 'nx', 'lerna'].includes(r) || /--workspaces|\s-r\s|--recursive|workspaces\s+(foreach|run)/.test(sc.test);
      add({ command: runScript(pm, 'test'), list: agg ? null : nodeList(r, pm), eco: 'node', runner: r || 'script', kind: E2E.has(r) ? 'e2e' : ui ? 'frontend' : null, onDemand: E2E.has(r), aggregate: agg || undefined,
        confidence: r && !E2E.has(r) ? 0.95 : E2E.has(r) ? 0.6 : 0.85, why: L('package.json{0} ha lo script «test» ({1})', where, String(sc.test).slice(0, 60)) });
    }
    for (const k of Object.keys(sc)) {
      if (k === 'test' || !/^test[:\-_]/.test(k) || !real(sc[k])) continue;
      const r = runnerOf(sc[k]), e2e = E2E.has(r) || /e2e|integration|cypress|playwright/i.test(k);
      const unit = /unit/i.test(k) && !real(sc.test);
      add({ command: runScript(pm, k), list: nodeList(r, pm), eco: 'node', runner: r || 'script', kind: e2e ? 'e2e' : ui ? 'frontend' : null, onDemand: e2e || undefined,
        confidence: unit ? 0.85 : e2e ? 0.5 : 0.6, why: L('script «{0}» di package.json{1}', k, where) });
    }
    if (!real(sc.test) && mono.length) {
      // monorepo senza «test» nella radice: il comando che li lancia tutti
      if (mono.includes('turbo') && turboHasTest(dir)) add({ command: npx(pm, 'turbo') + ' run test', eco: 'node', runner: 'turbo', aggregate: true, confidence: 0.9, why: L('turbo.json ha il compito «test»: lo lancia in tutti i pacchetti') });
      else if (mono.includes('nx')) add({ command: npx(pm, 'nx') + ' run-many -t test', eco: 'node', runner: 'nx', aggregate: true, confidence: 0.8, why: L('nx.json: monorepo Nx, lancia «test» in tutti i progetti') });
      else if (mono.includes('pnpm')) add({ command: 'pnpm -r --if-present test', eco: 'node', runner: 'pnpm', aggregate: true, confidence: 0.85, why: L('pnpm-workspace.yaml: lancia «test» in ogni pacchetto che ce l\'ha') });
      else if (mono.includes('lerna')) add({ command: npx(pm, 'lerna') + ' run test', eco: 'node', runner: 'lerna', aggregate: true, confidence: 0.8, why: L('lerna.json: lancia «test» in tutti i pacchetti') });
      else if (mono.includes('workspaces') && pm === 'npm') add({ command: 'npm test --workspaces --if-present', eco: 'node', runner: 'npm', aggregate: true, confidence: 0.85, why: L('workspaces di package.json: lancia «test» in ogni pacchetto che ce l\'ha') });
    }
    if (!real(sc.test) && !out.some(c => c.eco === 'node' && c.confidence >= 0.85)) {
      // nessuno script, ma il programma dei test c'è
      const cfg = n => [...names].some(f => new RegExp(`^${n}\\.config\\.(m|c)?(j|t)s$`).test(f));
      const r = deps.vitest || cfg('vitest') ? 'vitest' : deps.jest || cfg('jest') ? 'jest' : deps.mocha || names.has('.mocharc.json') || names.has('.mocharc.yml') || names.has('.mocharc.js') ? 'mocha' : null;
      if (r) add({ command: r === 'vitest' ? `${npx(pm, 'vitest')} run` : npx(pm, r), list: nodeList(r, pm), eco: 'node', runner: r, kind: ui ? 'frontend' : null, confidence: cfg(r) ? 0.8 : 0.75, why: L('{0}{1} è fra le dipendenze o ha la sua configurazione, senza uno script «test»', r, where) });
    }
  }
  if (names.has('deno.json') || names.has('deno.jsonc')) add({ command: 'deno test', eco: 'deno', runner: 'deno', confidence: 0.85, why: L('deno.json{0}: progetto Deno', where) });

  // script del progetto
  for (const s of ['run_tests.sh', 'run-tests.sh', 'test.sh']) if (names.has(s)) { add({ command: `bash ${s}`, eco: 'script', runner: 'script', kind: 'backend', confidence: 0.85, why: L('c\'è lo script {0}{1}', s, where) }); break; }

  // Python
  const pyproject = names.has('pyproject.toml') ? readText(path.join(dir, 'pyproject.toml')) : '';
  const setupCfg = names.has('setup.cfg') ? readText(path.join(dir, 'setup.cfg')) : '';
  const tox = names.has('tox.ini') ? readText(path.join(dir, 'tox.ini')) : '';
  const pyConf = names.has('pytest.ini') ? 'pytest.ini' : /\[tool\.pytest/.test(pyproject) ? 'pyproject.toml' : /\[tool:pytest\]/.test(setupCfg) ? 'setup.cfg' : /\[pytest\]/.test(tox) ? 'tox.ini' : names.has('conftest.py') ? 'conftest.py' : '';
  const pyTests = !pyConf && ((names.has('tests') && anyFile(path.join(dir, 'tests'), /^test_.*\.py$|_test\.py$/, 2)) || [...names].some(n => /^test_.*\.py$/.test(n)));
  const pyDeps = /pytest/.test(pyproject + setupCfg + readText(path.join(dir, 'requirements-dev.txt')) + readText(path.join(dir, 'requirements.txt')));
  if (pyConf || pyTests) add({ command: 'python -m pytest -q', list: 'python -m pytest --collect-only -q', eco: 'python', runner: 'pytest', kind: 'backend', confidence: pyConf ? 0.9 : pyDeps ? 0.85 : 0.75, why: pyConf ? L('{0}{1} configura pytest', pyConf, where) : L('test Python (test_*.py){0}', where) });
  else if (pyproject && pyDeps) add({ command: 'python -m pytest -q', list: 'python -m pytest --collect-only -q', eco: 'python', runner: 'pytest', kind: 'backend', confidence: 0.6, why: L('pyproject.toml{0} usa pytest, ma non ho trovato file di test', where) });
  if (tox && !/\[pytest\]/.test(tox)) add({ command: 'tox', eco: 'python', runner: 'tox', kind: 'backend', confidence: 0.55, why: L('tox.ini{0}', where) });
  if (names.has('manage.py') && !pyConf) add({ command: 'python manage.py test', eco: 'python', runner: 'django', kind: 'backend', confidence: 0.8, why: L('manage.py{0}: progetto Django', where) });

  // altri linguaggi
  if (names.has('go.mod')) add({ command: 'go test ./...', list: 'go test -list . ./...', eco: 'go', runner: 'go', kind: 'backend', confidence: anyFile(dir, /_test\.go$/, 3) ? 0.95 : 0.85, why: L('go.mod{0}: progetto Go', where) });
  if (names.has('Cargo.toml')) { const ws = /^\s*\[workspace\]/m.test(readText(path.join(dir, 'Cargo.toml'))); add({ command: ws ? 'cargo test --workspace' : 'cargo test', list: ws ? 'cargo test --workspace -- --list' : 'cargo test -- --list', eco: 'rust', runner: 'cargo', kind: 'backend', confidence: 0.9, why: L('Cargo.toml{0}: progetto Rust', where) }); }
  if (names.has('pom.xml')) add({ command: names.has('mvnw') || names.has('mvnw.cmd') ? (platform === 'win32' ? 'mvnw.cmd -q test' : './mvnw -q test') : 'mvn -q test', eco: 'java', runner: 'maven', kind: 'backend', confidence: 0.85, why: L('pom.xml{0}: Maven', where) });
  if (names.has('build.gradle') || names.has('build.gradle.kts')) { const w = names.has('gradlew') || names.has('gradlew.bat'); add({ command: w ? (platform === 'win32' ? 'gradlew.bat test' : './gradlew test') : 'gradle test', eco: 'java', runner: 'gradle', kind: 'backend', confidence: w ? 0.85 : 0.8, why: L('build.gradle{0}: Gradle', where) }); }
  const dotnet = [...names].filter(n => /\.(sln|csproj|fsproj)$/.test(n));
  if (dotnet.length) { const testProj = dotnet.some(n => /\.(cs|fs)proj$/.test(n) && /Microsoft\.NET\.Test\.Sdk|xunit|nunit|MSTest/i.test(readText(path.join(dir, n)))) || /test/i.test(dotnet.join(' ')); add({ command: 'dotnet test', list: 'dotnet test --list-tests', eco: 'dotnet', runner: 'dotnet', kind: 'backend', confidence: testProj ? 0.85 : 0.6, why: L('progetto .NET{0}', where) }); }
  if (names.has('.rspec') || has(dir, path.join('spec', 'spec_helper.rb'))) add({ command: 'bundle exec rspec', list: 'bundle exec rspec --dry-run', eco: 'ruby', runner: 'rspec', kind: 'backend', confidence: 0.9, why: L('RSpec{0} (.rspec o spec/spec_helper.rb)', where) });
  else if (names.has('Gemfile') && (names.has('Rakefile') || names.has('test'))) add({ command: 'bundle exec rake test', eco: 'ruby', runner: 'rake', kind: 'backend', confidence: 0.7, why: L('Gemfile{0}: Ruby', where) });
  if (names.has('phpunit.xml') || names.has('phpunit.xml.dist')) add({ command: 'php vendor/bin/phpunit', list: 'php vendor/bin/phpunit --list-tests', eco: 'php', runner: 'phpunit', kind: 'backend', confidence: 0.9, why: L('phpunit.xml{0}: PHPUnit', where) });
  else if (names.has('composer.json')) { const c = readJson(path.join(dir, 'composer.json')) || {}; if (c.scripts && c.scripts.test) add({ command: 'composer test', eco: 'php', runner: 'composer', kind: 'backend', confidence: 0.85, why: L('composer.json{0} ha lo script «test»', where) }); }
  if (names.has('mix.exs')) add({ command: 'mix test', eco: 'elixir', runner: 'mix', kind: 'backend', confidence: 0.9, why: L('mix.exs{0}: progetto Elixir', where) });
  if (names.has('platformio.ini')) add({ command: 'pio test -e native', eco: 'platformio', runner: 'pio', confidence: 0.6, why: L('platformio.ini{0}: Arduino/PlatformIO, test sul PC (ambiente native)', where) });
  const mk = names.has('Makefile') ? 'Makefile' : names.has('makefile') ? 'makefile' : names.has('GNUmakefile') ? 'GNUmakefile' : '';
  if (mk && /^test\s*:/m.test(readText(path.join(dir, mk)))) add({ command: 'make test', list: 'make -n test', eco: 'make', runner: 'make', confidence: 0.75, why: L('il Makefile{0} ha la regola «test»', where) });
  return out;
}

// Tutti i candidati del progetto: la radice e le sottocartelle (fino a maxDepth livelli, al più budget cartelle).
function scan(root, { maxDepth = 4, budget = 800, platform = process.platform } = {}) {
  const out = [];
  let left = budget;
  const walk = (dir, rel, depth) => {
    if (left-- <= 0) return;
    for (const c of candidatesIn(dir, rel, root, platform)) out.push({ ...c, depth });
    if (depth >= maxDepth) return;
    // un nome con un a capo (o un altro carattere di controllo) non si può scrivere in una riga di comando
    const ents = listDir(dir).filter(e => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && !/[\x00-\x1f]/.test(e.name) && !(platform === 'win32' && e.name.includes('"'))).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1);
  };
  walk(root, '', 0);
  // più si scende, meno si è sicuri; a parità, prima i più in alto e poi in ordine di nome
  for (const c of out) c.confidence = Math.max(0.05, Math.round((c.confidence - 0.03 * c.depth) * 100) / 100);
  const seen = new Set();
  return out.filter(c => !seen.has(c.command) && seen.add(c.command)).sort((a, b) => b.confidence - a.confidence || a.depth - b.depth || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
}

const under = (child, parent) => parent === '' || child === parent || child.startsWith(parent + '/');
const LABEL = { node: 'JavaScript', python: 'Python', go: 'Go', rust: 'Rust', java: 'Java', dotnet: '.NET', ruby: 'Ruby', php: 'PHP', elixir: 'Elixir', deno: 'Deno', script: 'Script', make: 'Make', platformio: 'PlatformIO' };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
// Il nome della suite: il programma e la cartella, per esempio «Vitest (modules/app)».
function suiteName(c) {
  const r = c.runner && !['script', 'npm', 'pnpm'].includes(c.runner) ? cap(c.runner) : LABEL[c.eco] || 'Test';
  return c.dir ? `${r} (${c.dir})` : r;
}

// Cosa fare con i candidati. Ritorna { mode, picks, alternatives }:
// · 'single'    un comando sicuro (picks: 1)
// · 'suites'    più suite sicure, una per parte del progetto (frontend e backend in cartelle diverse…)
// · 'ambiguous' c'è qualcosa ma non abbastanza sicuro, o troppe parti: si sceglie (picks: il preselezionato)
// · 'none'      niente
function decide(cands, { maxSuites = 4 } = {}) {
  const list = (cands || []).filter(c => !c.onDemand);
  if (!list.length) return { mode: cands && cands.length ? 'ambiguous' : 'none', picks: cands && cands.length ? [cands[0]] : [], alternatives: cands || [] };
  // un'«unità» per cartella e linguaggio: il candidato migliore
  const units = [];
  for (const c of list) if (!units.some(u => u.dir === c.dir && u.eco === c.eco)) units.push(c);
  // uno script del progetto (run_tests.sh) assorbe i test Python della stessa cartella; un Makefile vale solo se è da solo
  let keep = units.filter(u => !(u.eco === 'python' && units.some(s => s.eco === 'script' && s.dir === u.dir)));
  const makeAlone = !keep.some(u => u.eco !== 'make');
  if (!makeAlone) keep = keep.filter(u => u.eco !== 'make' || !keep.some(o => o !== u && o.eco !== 'make' && (under(o.dir, u.dir) || under(u.dir, o.dir))));
  const conf = u => (makeAlone && u.eco === 'make' ? Math.min(0.9, u.confidence + 0.1) : u.confidence);
  // una cartella con un comando dello stesso linguaggio sopra di sé è già coperta (pytest e go test scendono nelle
  // sottocartelle; un comando di monorepo lancia i pacchetti)
  keep = keep.filter(u => !keep.some(o => o !== u && o.eco === u.eco && o.dir !== u.dir && under(u.dir, o.dir)));
  const sure = keep.filter(u => conf(u) >= HIGH);
  const alternatives = (cands || []).filter(c => !sure.includes(c));
  if (sure.length === 1 && !keep.some(u => u !== sure[0] && conf(u) >= HIGH - 0.15 && u.dir === sure[0].dir)) return { mode: 'single', picks: sure, alternatives };
  if (sure.length > 1 && sure.length <= maxSuites) return { mode: 'suites', picks: sure, alternatives };
  const best = (sure[0] || keep[0] || list[0]);
  return { mode: 'ambiguous', picks: [best], alternatives: (cands || []).filter(c => c !== best) };
}

// Le suite da salvare per i candidati scelti (il formato di testSuites delle impostazioni).
function toSuites(picks) {
  const used = new Set();
  return picks.map(c => {
    let name = suiteName(c), i = 2;
    while (used.has(name)) name = `${suiteName(c)} ${i++}`;
    used.add(name);
    return { name, command: c.command, ...(c.kind ? { kind: c.kind } : {}), ...(c.onDemand ? { onDemand: true } : {}) };
  });
}

// ---------- verifica ----------
// Segni che il comando non esiste o non trova il programma: allora è sbagliato, non «test rossi».
const MISSING = /command not found|is not recognized as an internal or external command|non è riconosciuto come comando|No module named pytest|No module named ['"]?\w+|Missing script|missing script|could not determine executable to run|npm ERR! code E404|ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL|ERR_PNPM_NO_SCRIPT|Command ".*" not found|No such file or directory|cannot find the path|Impossibile trovare il percorso|ENOENT|No rule to make target|Could not find a version|Unknown command|is not a valid command|not installed|not found in PATH|can't open file|Cannot find module/i;
// node --test senza file di test: la riga del riepilogo «# tests 0» (TAP) o «ℹ tests 0» (spec)
const NO_TESTS = /no tests ran|collected 0 items|No test files found|No tests found|0 tests? collected|^[ \t]*(?:#|ℹ)[ \t]*tests[ \t]+0[ \t\r]*$/im;

// Prova il comando nella cartella principale, senza cambiare il progetto: prima il comando che elenca i test (se il
// programma ne ha uno), altrimenti una corsa vera breve. run(dir, command, { timeoutMs }) → { code, ok, tail, ms, timedOut? }
// (lo stesso di S.runCommand). Ritorna { ok, how: 'list'|'run'|'started', red?, reason, tail, ms }.
async function verify(dir, cand, run, { listTimeoutMs = 90000, runTimeoutMs = 60000 } = {}) {
  const tryOne = async (command, timeoutMs, how) => {
    const t0 = Date.now();
    const r = await run(dir, command, { timeoutMs });
    const tail = String(r.tail || '').slice(-1500);
    const timedOut = !!r.timedOut;
    return { r, tail, timedOut, how, ms: r.ms != null ? r.ms : Date.now() - t0 };
  };
  if (cand.list) {
    const x = await tryOne(cand.list, listTimeoutMs, 'list');
    if (x.r.ok && !NO_TESTS.test(x.tail)) return { ok: true, how: 'list', reason: L('il comando che elenca i test ha risposto'), tail: x.tail, ms: x.ms };
    if (x.r.ok || NO_TESTS.test(x.tail)) return { ok: false, how: 'list', reason: L('nessun test trovato'), tail: x.tail, ms: x.ms };
    if (MISSING.test(x.tail)) return { ok: false, how: 'list', reason: missingWhy(x.tail), tail: x.tail, ms: x.ms };
    // l'elenco non è riuscito per altri motivi (versione del programma senza «list»): si prova la corsa vera
  }
  const y = await tryOne(cand.command, runTimeoutMs, 'run');
  // fermato al tempo massimo senza aver scritto niente: aspetta una risposta o resta in ascolto, non «parte e lavora»
  if (y.timedOut && !y.tail.replace(/\[Maat Studio\][^\n]*/g, '').trim()) return { ok: false, how: 'run', reason: L('fermo per {0} s senza scrivere niente: forse aspetta una risposta o resta in ascolto (modalità «watch»)', Math.round(runTimeoutMs / 1000)), tail: y.tail, ms: y.ms };
  if (y.timedOut) return { ok: true, how: 'started', reason: L('parte e lavora (fermato dopo {0} s: i test completi sono lunghi)', Math.round(runTimeoutMs / 1000)), tail: y.tail, ms: y.ms };
  if (y.r.ok) return NO_TESTS.test(y.tail) ? { ok: false, how: 'run', reason: L('nessun test trovato'), tail: y.tail, ms: y.ms } : { ok: true, how: 'run', reason: L('i test passano'), tail: y.tail, ms: y.ms };
  if (MISSING.test(y.tail) || y.r.code === 127 || y.r.code === 9009) return { ok: false, how: 'run', reason: missingWhy(y.tail), tail: y.tail, ms: y.ms };
  if (NO_TESTS.test(y.tail)) return { ok: false, how: 'run', reason: L('nessun test trovato'), tail: y.tail, ms: y.ms };
  // esce con un errore ma ha eseguito dei test: il comando è giusto, i test sono rossi
  if (/\b\d+\s+(passed|failed|passing|failing|tests?)\b|Tests:\s+\d+|\bFAIL\b|\bfail\s+\d+/i.test(y.tail)) return { ok: true, how: 'run', red: true, reason: L('il comando funziona; alcuni test sono rossi adesso'), tail: y.tail, ms: y.ms };
  return { ok: false, how: 'run', reason: L('esce con il codice {0}: {1}', y.r.code, lastLine(y.tail) || L('nessun messaggio')), tail: y.tail, ms: y.ms };
}
const lastLine = t => String(t || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(-1)[0] || '';
function missingWhy(t) {
  const line = String(t || '').split(/\r?\n/).find(l => MISSING.test(l)) || lastLine(t);
  return L('il programma o lo script non si trova: {0}', line.trim().slice(0, 160));
}

// Riconosce, verifica e sceglie: per ogni parte prova i candidati nell'ordine finché uno risponde.
// Ritorna { mode, suites: [{ name, command, kind? }], verified: [{ cand, res }], failed: [{ cand, res }], decision }.
async function autoConfigure(root, run, opts = {}) {
  const cands = opts.cands || scan(root);
  const decision = decide(cands);
  const verified = [], failed = [];
  if (decision.mode === 'none' || decision.mode === 'ambiguous') return { mode: decision.mode, suites: [], verified, failed, decision, cands };
  const chosen = [];
  for (const pick of decision.picks) {
    // il candidato e, se non risponde, gli altri della stessa cartella e dello stesso linguaggio
    const tries = [pick, ...cands.filter(c => c !== pick && !c.onDemand && c.dir === pick.dir && (c.eco === pick.eco || pick.eco === 'script' || pick.eco === 'make'))].slice(0, 3);
    let got = null;
    for (const c of tries) {
      const res = await verify(root, c, run, opts);
      if (res.ok) { got = c; verified.push({ cand: c, res }); break; }
      failed.push({ cand: c, res });
    }
    if (got) chosen.push(got);
  }
  return { mode: chosen.length ? (chosen.length > 1 ? 'suites' : 'single') : 'failed', suites: toSuites(chosen), verified, failed, decision, cands };
}

// Per la gestione delle suite: i candidati di sempre (S.suiteCandidates: { name, command, kind, onDemand, why }) e quelli
// di qui, senza doppioni, dal più probabile; ognuno con la fiducia nel motivo.
function mergeSuggestions(old, cands) {
  const out = [];
  for (const c of cands || []) {
    if (out.some(x => x.command === c.command)) continue;
    out.push({ name: suiteName(c), command: c.command, kind: c.kind || null, onDemand: !!c.onDemand, why: L('{0} · fiducia {1}%', c.why, Math.round(c.confidence * 100)), confidence: c.confidence });
  }
  for (const o of old || []) if (!out.some(x => x.command === o.command)) out.push({ ...o, confidence: 0 });
  return out.sort((a, b) => b.confidence - a.confidence);
}

// La riga di riepilogo per l'interfaccia: comando, fiducia e motivo.
const describe = c => L('{0} · fiducia {1}% · {2}', c.command, Math.round(c.confidence * 100), c.why);

// Una cache per progetto: il pannello si aggiorna spesso, la scansione delle cartelle no (al più ogni ttlMs, o quando
// cambia la data della radice). force: rifà subito.
const cache = new Map();
function scanCached(root, { ttlMs = 120000, force = false } = {}) {
  let mt = 0; try { mt = fs.statSync(root).mtimeMs; } catch { /* sparita */ }
  const c = cache.get(root);
  if (!force && c && c.mt === mt && Date.now() - c.at < ttlMs) return c.cands;
  const cands = scan(root);
  cache.set(root, { at: Date.now(), mt, cands });
  return cands;
}

module.exports = { mergeSuggestions, scan, scanCached, candidatesIn, decide, toSuites, suiteName, verify, autoConfigure, workspaceGlobs, monorepoKind, packageManager, runnerOf, describe, HIGH, MISSING, NO_TESTS, _reset() { cache.clear(); } };

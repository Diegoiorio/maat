'use strict';
// Rischio delle modifiche di una task: regole semplici e dichiarate, niente intelligenza artificiale. Ogni file cambiato
// riceve dei motivi (codice senza test, file delicati, modifiche molto grandi, file tolti, generati o binari) e un punteggio:
// la somma dei pesi dei motivi. I file si ordinano dal più rischioso; quelli con punteggio almeno FIRST_LOOK_SCORE sono
// «da guardare per primi». Funzione pura: riceve i file della task e, se c'è, l'elenco dei file del repository.
const { L } = require('../media/i18n');

// ---------- soglie ----------
const LARGE_CHANGE_LINES = 300; // righe aggiunte + tolte oltre le quali una modifica è «molto grande»
const FIRST_LOOK_SCORE = 3;     // da questo punteggio un file è da guardare per primo
const MAX_LISTED = 5;           // quanti file nomina la riga di riepilogo della conferma di unione

// pesi dei motivi: più alto, più in alto nella lista
const WEIGHT = { migration: 5, security: 5, ci: 4, deps: 3, config: 3, deleted: 3, large: 2, tests: 2, binary: 2, generated: 1 };

// ---------- riconoscere i file ----------
const CODE_EXT = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|py|go|rb|java|kt|kts|scala|cs|fs|php|rs|swift|m|mm|c|cc|cpp|cxx|h|hh|hpp|ex|exs|erl|dart|lua|pl|sh|ps1|groovy|clj|elm|hs|ml|r|jl|zig|nim|sql)$/i;
const TEST_FILE = [
  /(^|\/)(tests?|__tests__|specs?|e2e|integration[-_]?tests?|testing)\//i,
  /\.(test|spec|e2e)\.[a-z0-9]+$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /_(test|spec)\.[a-z0-9]+$/i,
  /(Tests?|Spec|IT)\.(java|kt|kts|scala|cs|swift|groovy|php)$/,
];
const MIGRATION = [/(^|\/)(migrations?|migrate|alembic|flyway|liquibase|db\/schema)\//i, /\.sql$/i, /(^|\/)schema\.(prisma|rb|sql)$/i];
const SECURITY = /(^|[/._-])(auth|authn|authz|authentication|authorization|authorize|oauth2?|login|logout|signin|signup|passwords?|passwd|secrets?|tokens?|jwt|sessions?|permissions?|acl|rbac|roles?|security|crypto|encryption|sso|saml|credentials?|csrf|cors|sanitize|middleware)([/._-]|$)/i;
const CI = [/(^|\/)\.github\/(workflows|actions)\//i, /(^|\/)\.gitlab-ci\.ya?ml$/i, /(^|\/)\.circleci\//i, /(^|\/)azure-pipelines\.ya?ml$/i, /(^|\/)Jenkinsfile$/, /(^|\/)\.travis\.ya?ml$/i, /(^|\/)bitbucket-pipelines\.ya?ml$/i, /(^|\/)\.buildkite\//i, /(^|\/)\.drone\.ya?ml$/i];
const DEPS = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml|bun\.lockb?|requirements[^/]*\.(txt|in)|Pipfile(\.lock)?|pyproject\.toml|poetry\.lock|uv\.lock|setup\.py|setup\.cfg|go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|Gemfile(\.lock)?|[^/]+\.gemspec|composer\.(json|lock)|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|gradle\.lockfile|[^/]+\.csproj|packages\.config|Directory\.Packages\.props|mix\.(exs|lock)|pubspec\.(yaml|lock)|Package\.swift|Package\.resolved|Podfile(\.lock)?|deno\.lock)$/i;
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Pipfile\.lock|poetry\.lock|uv\.lock|go\.sum|Cargo\.lock|Gemfile\.lock|composer\.lock|gradle\.lockfile|mix\.lock|pubspec\.lock|Package\.resolved|Podfile\.lock|deno\.lock)$/i;
const CONFIG = [/(^|\/)\.env($|\.)/i, /(^|\/)(config|configs|conf|settings)\//i, /(^|\/)(Dockerfile|Containerfile)([.-][^/]*)?$/i, /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i, /(^|\/)[^/]+\.config\.[cm]?[jt]s$/i, /(^|\/)(settings|config|appsettings)[^/]*\.(py|json|ya?ml|toml|ini)$/i, /\.(ini|toml|conf|cfg|properties)$/i, /(^|\/)(nginx|httpd|\.htaccess)[^/]*$/i, /(^|\/)(tsconfig|jsconfig)[^/]*\.json$/i, /(^|\/)(terraform|k8s|kubernetes|helm|charts)\//i, /\.tf(vars)?$/i];
const GENERATED = [/(^|\/)(dist|build|out|target|coverage|vendor|node_modules|__generated__|generated|gen)\//i, /\.min\.(js|css)$/i, /\.map$/i, /\.(pb|pb\.gw)\.go$/i, /_pb2(_grpc)?\.py$/i, /\.g\.(dart|cs)$/i, /\.generated\.[a-z]+$/i, /\.snap$/i];
const BINARY_EXT = /\.(png|jpe?g|gif|bmp|ico|webp|avif|tiff?|psd|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|ear|exe|dll|so|dylib|a|o|class|pyc|wasm|bin|dat|db|sqlite3?|woff2?|ttf|otf|eot|mp3|mp4|mov|avi|wav|ogg|webm|mkv|docx?|xlsx?|pptx?)$/i;

const any = (res, f) => res.some(r => r.test(f));
const norm = f => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '');
function isTestFile(f) { return any(TEST_FILE, norm(f)); }
function isCode(f) { const n = norm(f); return CODE_EXT.test(n) && !isTestFile(n) && !any(MIGRATION, n) && !any(GENERATED, n); }

// Il nome «di base» di un file per cercarne il test: «src/cart/price.ts» → «price»; «test_price.py», «price.test.ts»,
// «PriceTest.java», «price_spec.rb» → «price».
function stem(f) {
  let b = norm(f).split('/').pop().toLowerCase();
  b = b.replace(/\.[^.]+$/, '').replace(/\.(test|spec|e2e)$/, '').replace(/^test_/, '').replace(/_(test|spec)$/, '').replace(/(tests?|spec|it)$/, '');
  return b.replace(/[-_.]+$/, '');
}
function hasMatchingTest(f, testStems) { const s = stem(f); return !!s && testStems.has(s); }

// ---------- la valutazione ----------
// files: [{ file, status: 'A'|'M'|'D'|'P', add, del, planned }] come in t.files (add null = binario per git).
// opts.allFiles: i file tracciati del repository (per «nessun test corrispondente»); senza, quella regola tace.
// Restituisce { files: [{ file, status, add, del, score, reasons: [{ code, label, why, weight }] }] dal più rischioso,
// first: quanti sono da guardare per primi, testsTouched: se la task ha cambiato dei test }.
function assess(files, opts = {}) {
  const real = (files || []).filter(f => f && f.file && !f.planned);
  const testsTouched = real.some(f => isTestFile(f.file));
  const all = Array.isArray(opts.allFiles) ? opts.allFiles : null;
  const testStems = new Set([...(all || []), ...real.filter(f => f.status !== 'D').map(f => f.file)].filter(isTestFile).map(stem).filter(Boolean));
  const out = real.map(f => {
    const n = norm(f.file), reasons = [];
    const add = (code, label, why) => reasons.push({ code, label, why, weight: WEIGHT[code] });
    if (any(MIGRATION, n)) add('migration', L('migrazione'), L('Cambia lo schema o i dati del database: difficile da annullare.'));
    if (SECURITY.test(n)) add('security', L('sicurezza'), L('Tocca accessi, permessi o segreti.'));
    if (any(CI, n)) add('ci', L('CI'), L('Cambia come si verifica o si rilascia il progetto.'));
    if (DEPS.test(n)) add('deps', L('dipendenze'), LOCKFILE.test(n) ? L('File di blocco delle dipendenze: cambia le versioni installate.') : L('Aggiunge, toglie o cambia delle dipendenze.'));
    else if (any(CONFIG, n)) add('config', L('configurazione'), L('Configurazione o variabili d\'ambiente: cambia il comportamento senza cambiare il codice.'));
    if (f.status === 'D') add('deleted', L('cancellato'), L('Il file viene tolto: controlla che nessuno lo usi più.'));
    const lines = (f.add || 0) + (f.del || 0);
    if (lines >= LARGE_CHANGE_LINES) add('large', L('molto grande'), L('{0} righe cambiate: difficile da rileggere tutto.', lines));
    if (f.status !== 'D' && isCode(n)) {
      const match = all ? hasMatchingTest(n, testStems) : true;
      if (!testsTouched && !match) add('tests', L('senza test'), L('Codice cambiato senza test: nessun test corrispondente e la task non ne ha cambiati.'));
      else if (!testsTouched) add('tests', L('senza test'), L('Codice cambiato, ma la task non ha cambiato nessun test.'));
      else if (!match) add('tests', L('senza test'), L('Nessun test corrispondente a questo file.'));
    }
    const binary = BINARY_EXT.test(n) || (f.status !== 'D' && f.add === null);
    if (binary) add('binary', L('binario'), L('File binario: il confronto non lo mostra.'));
    else if (any(GENERATED, n) && !LOCKFILE.test(n)) add('generated', L('generato'), L('File generato: di solito si rigenera, non si modifica a mano.'));
    reasons.sort((a, b) => b.weight - a.weight);
    return { file: f.file, status: f.status, add: f.add, del: f.del, score: reasons.reduce((s, r) => s + r.weight, 0), reasons };
  });
  out.sort((a, b) => b.score - a.score || ((b.add || 0) + (b.del || 0)) - ((a.add || 0) + (a.del || 0)) || a.file.localeCompare(b.file));
  return { files: out, first: out.filter(x => x.score >= FIRST_LOOK_SCORE).length, testsTouched };
}

// La riga per la conferma di unione: i file da guardare per primi, con il motivo principale. '' se nessuno.
function summaryLine(r) {
  const top = (r && r.files || []).filter(x => x.score >= FIRST_LOOK_SCORE);
  if (!top.length) return '';
  const names = top.slice(0, MAX_LISTED).map(x => `${x.file} (${x.reasons.map(y => y.label).join(', ')})`).join('; ');
  return L('Da guardare per primi: {0} file. {1}', top.length, names) + (top.length > MAX_LISTED ? ' ' + L('e altri {0}.', top.length - MAX_LISTED) : '.');
}

// Aggiunge t.risk a ogni task aperta del progetto. I file del repository una volta sola per progetto (git ls-files).
// L'elenco si tiene per TRACKED_TTL_MS: il pannello si aggiorna ogni pochi secondi e i test non nascono così spesso.
const TRACKED_TTL_MS = 30000;
const trackedCache = new Map();
async function attach(p, { G = require('./git'), now = Date.now() } = {}) {
  const open = (p.tasks || []).filter(t => t.st !== 'merged' && (t.files || []).some(f => !f.planned));
  if (!open.length) return p;
  let c = trackedCache.get(p.repo);
  if (!c || now - c.at > TRACKED_TTL_MS) { c = { at: now, files: await G.trackedFiles(p.repo, 50000).catch(() => null) }; trackedCache.set(p.repo, c); }
  const all = c.files;
  for (const t of open) t.risk = assess(t.files, { allFiles: all });
  return p;
}

module.exports = { assess, summaryLine, attach, isTestFile, isCode, stem, LARGE_CHANGE_LINES, FIRST_LOOK_SCORE, MAX_LISTED, WEIGHT };

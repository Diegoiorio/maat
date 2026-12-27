'use strict';
// Pubblicazione su DEV e in produzione: i comandi che si riconoscono dai file del progetto, da proporre quando non sono
// impostati (il dialogo «Pubblicazione» nel pannello). Solo proposte: nessuno parte senza che tu lo salvi.
// Si leggono pochi file della cartella principale (package.json, Makefile, le cartelle degli script, i file di
// configurazione di Vercel, Netlify, Fly, Firebase); nessun comando viene eseguito.
const fs = require('fs');
const path = require('path');
const { L } = require('../media/i18n');

const DEV_RE = /^(dev|develop|development|staging|stage|test|testing|preview|qa|beta)$/i;
const PROD_RE = /^(prod|production|live|release|main)$/i;
const MAX = 5;
const BODY_MAX = 64 * 1024; // di uno script si leggono al più i primi 64 KB

// l'ambiente dal nome: «deploy:staging» → dev, «deploy-prod» → prod, «deploy» → tutti e due (meno probabile)
function envOf(suffix) {
  if (!suffix) return 'both';
  if (DEV_RE.test(suffix)) return 'dev';
  if (PROD_RE.test(suffix)) return 'prod';
  return null;
}
// MAAT-06: l'ambiente da quello che il comando FA (il corpo dello script, la ricetta del Makefile, il testo del file):
// parole intere come «--prod», «production», «prod», «live» dicono produzione; «staging», «preview», «dev»… dicono
// DEV. 'prod' | 'dev' | 'both' (indicazioni di tutti e due) | null (nessuna). Una parola dentro un'altra
// («products», «develop-tools») non conta: i separatori sono spazi, trattini, due punti, uguale, virgolette, barre.
// Anche «utente@prod.example.com», «prod-eu» e il profilo Maven «-Pproduction».
const W = '(?:^|[\\s=:\'"`/,;()[\\]{}@]|--?|-P)';
const E = '(?=$|[\\s=:\'"`/,;()[\\]{}.@*-])';
const PROD_BODY = new RegExp(`${W}(prod|production|live)${E}`, 'i');
const DEV_BODY = new RegExp(`${W}(dev|develop|development|staging|stage|preview|qa|testing)${E}`, 'i');
// I passi che compilano o installano (npm run build:prod, ng build --prod, NODE_ENV=production vite build, npm ci
// --production…) non dicono dove si pubblica: una pubblicazione su DEV compila quasi sempre «per la produzione». Si
// tolgono interi prima di cercare le parole, ma solo se non pubblicano anche loro («make build deploy ENV=production»,
// «npm run build:deploy:prod», «mvn package deploy -Pproduction» restano). Si tolgono anche i commenti, i messaggi
// (echo, printf) e le variabili che dicono solo come compilare (NODE_ENV, RAILS_ENV…): non dicono dove si pubblica.
const DEPLOY_WORD = /(?<![\w-])(?:deploy|publish|release|ship|push|upload|rsync|scp|sftp|ssh|kubectl|helm|terraform|cap|vercel|netlify|firebase|fly|heroku|surge|gh-pages)(?!\w)/i;
const BUILD_VAR = /(?:\bexport\s+|\bset\s+|\$env:)?\b(?:NODE_ENV|RAILS_ENV|RACK_ENV|MIX_ENV|BABEL_ENV|FLASK_ENV|BUILD_ENV|BUILD_MODE|ASPNETCORE_ENVIRONMENT|DOTNET_ENVIRONMENT)\s*=\s*(?:"[^"]*"|'[^']*'|\S*)/gi;
// un echo che esegue qualcosa dentro ($(…), `…`) non è solo un messaggio (D10)
const ECHO_RE = /^\s*@?(?:echo|printf|write-host|write-output)\b/i;
// (in tempo lineare: nessuna espressione che possa ripartire da ogni spazio di una riga lunga)
const cutComment = l => { const i = l.search(/\s#/); return i >= 0 && !/['"`]/.test(l.slice(i)) ? l.slice(0, i) : l; };
const noComments = t => String(t || '').split(/\r?\n/).filter(l => !/^\s*(?:#|\/\/|rem\s|::)/i.test(l)).map(cutComment).join('\n');
const STEP_SPLIT = /&&|\|\||;|\r?\n|\|/;
// i passi di un testo senza i messaggi (echo, printf…): un echo seguito da una pipe non è un messaggio ma l'input del
// comando dopo («echo production | ./push.sh», D11), e resta
// D17: nemmeno un echo che scrive in un file («echo "DEPLOY_HOST=prod.example.com" > .deploy.env», >>, tee): scrive la
// configurazione che il passo dopo legge, e conta (nel testo e nell'impronta) come un export. Non contano le
// redirezioni verso lo schermo o il nulla (>&2, 2>&1, > /dev/null) né un «>» dentro le virgolette del messaggio.
const REDIRECT = /(?<![0-9&>])>>?\s*(?!&)(?!\/dev\/(?:null|stderr|stdout)\b)(?![$]null\b)[^\s>&|;]/i;
const writesFile = x => REDIRECT.test(String(x).replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""'));
function keptSteps(t) {
  const parts = String(t || '').split(/(&&|\|\||;|\r?\n|\|)/), out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const x = parts[i].trim();
    if (!x) continue;
    if (!ECHO_RE.test(x) || parts[i + 1] === '|' || writesFile(x)) { out.push(x); continue; }
    // un messaggio: restano solo i comandi che esegue dentro $(…) o `…` (E11: il testo del messaggio non conta)
    for (const m of x.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) { const c = (m[1] || m[2] || '').trim(); if (c) out.push(c); }
  }
  return out;
}
const BUILD_STEP = /^\s*(?:\w+=\S*\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build\S*|ci|install|i|add|prune)\b|(?:npx\s+)?(?:vite|ng|next|nuxt|gatsby|astro|turbo|remix|svelte-kit)\s+build\b|(?:npx\s+)?(?:webpack|tsc|rollup|esbuild|parcel)\b|(?:pip|pip3|composer|bundle|poetry)\s+install\b|bundle\s+config\b|mvn\s+(?:\S+\s+)*(?:package|install|verify)\b|(?:\.\/)?gradlew?\s+(?:\S+\s+)*(?:build|assemble\S*)\b|docker\s+build\b|make\s+build\b)/i;
function bodyEnv(text, { loose = false } = {}) {
  // variabili di compilazione non dicono dove si pubblica; solo per un nome generico («deploy»), e se il resto non dice
  // niente, contano (loose: «NODE_ENV=production node pub.js» non si propone per DEV)
  const t = noComments(String(text || '').slice(0, BODY_MAX));
  const env = s => {
    s = keptSteps(s).filter(x => !(BUILD_STEP.test(x) && !DEPLOY_WORD.test(x))).join(' ; ');
    const p = PROD_BODY.test(s), d = DEV_BODY.test(s);
    return p && d ? 'both' : p ? 'prod' : d ? 'dev' : null;
  };
  return env(t.replace(BUILD_VAR, ' ')) || (loose ? env(t) : null);
}
// Nome e corpo insieme. Il corpo che dice solo produzione vince su un nome generico: un comando così non si propone
// MAI per DEV. Nome DEV e corpo di produzione: proposto per DEV ma segnato (prodHint), mai come comando sicuro;
// nome di produzione e corpo di prova: segnato anche lui.
// → { envs: [...], ambiguous, prodHint }
function resolve(nameEnv, body) {
  const b = bodyEnv(body, { loose: nameEnv === 'both' });
  if (nameEnv === 'both') {
    if (b === 'prod') return { envs: ['prod'] };
    if (b === 'dev') return { envs: ['dev'] };
    return { envs: ['dev', 'prod'], ambiguous: true, ...(b === 'both' ? { prodHint: true } : {}) };
  }
  if (nameEnv === 'dev' && (b === 'prod' || b === 'both')) return { envs: ['dev'], ambiguous: true, prodHint: true };
  // nome di produzione ma corpo che indica un ambiente di prova (staging, preview…): proposto per la produzione solo segnato
  if (nameEnv === 'prod' && (b === 'dev' || b === 'both')) return { envs: ['prod'], ambiguous: true };
  return { envs: [nameEnv] };
}
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
// Quello che un comando fa eseguire, fino a tre livelli: gli script di npm / pnpm / yarn / bun che richiama («npm run X»),
// gli obiettivi del Makefile («make X», i prerequisiti) e i file di script («bash script/x.sh»). Gli script che solo
// compilano o controllano (build, test, lint…) non si seguono, salvo che il nome dica che pubblicano. Mai eseguito.
// D17: nella cartella in cui girano davvero. «cd apps/web && …» (anche pushd/popd e, dentro uno script, «cd "$(dirname
// "$0")/.."»), «npm run X -w apps/web» (--workspace, --prefix), «pnpm --filter X run Y» (-F, -C, --dir), «yarn workspace
// X run Y» (--cwd), «bun --cwd X run Y», «make -C X Y» (e -f): si seguono il package.json, il Makefile e gli script di
// quella cartella, se è dentro il progetto (un «..» che resta dentro va bene; uscirne, un percorso assoluto, una
// variabile, un filtro con caratteri jolly no). Quando la cartella non si può sapere senza eseguire niente il comando è
// segnato come non seguito (info.unresolved: devRiskInfo lo dice ambiguo, e il salvataggio chiede conferma) e si segue la
// radice come prima, così l'impronta resta quella di prima per quello che non cambia.
const RUNNER_AT = /(?:^|[\s;&|(])(npm|pnpm|yarn|bun)(?=\s)/g;
const MAKE_AT = /(?:^|[\s;&|(])(?:make|\$\(MAKE\)|\$\{MAKE\})(?=\s|$)/g;
// revisione del ciclo 6: strumenti che eseguono compiti definiti altrove, che il riconoscimento non legge (turbo, nx,
// deno task, pulumi…): quello che pubblicano è codice non letto
// Solo in posizione di comando (inizio del passo, dopo VAR=x, npx, bundle exec…) e solo nei testi di shell: «for task in»
// o «const task =» non sono comandi (revisione del ciclo 7). «deno run x.ts» è uno script, «deno task» no
// revisione del ciclo 8: anche dietro i prefissi di make («@», «-», «+»), le parole di shell (then, do, exec, env, sudo…),
// un ramo di case («dev) turbo …»), pnpm/yarn/bun (anche senza exec), npm exec, poetry/pipenv/uv run, un binstub bin/;
// RUNNER_INNER: dentro «$( … )», i backtick o dopo « -- » (dotenv -e .env -- turbo …)
const RUNNER_NAMES = 'turbo|nx|lerna|deno\\s+task|pulumi|cdk|sst|rake|gradlew?|cap|fab|invoke|just|task|serverless|sls|kamal';
// revisione del ciclo 9: opzioni prima dello strumento («pnpm --filter web exec turbo», «pnpm -w turbo», «sudo -E kamal»,
// «uv run --env-file .env.dev invoke») e la versione dopo il nome («npx turbo@2», «nx@latest»)
// revisione del ciclo 10: solo le opzioni note che vogliono un valore lo prendono («pnpm --filter cdk run x»: cdk è un
// pacchetto, non lo strumento); le altre sono interruttori. Un'opzione si legge in un modo solo (niente tentativi a catena)
// revisione del ciclo 12: le opzioni con valore sono quelle di ciascun prefisso («-s» è --silent per pnpm e yarn, un
// interruttore per sudo; «-w» vuole il pacchetto per npm, non per pnpm); brevi unite («sudo -iu deploy»): vale l'ultima
const vo = (short, long) => `(?:--(?:${long})${short ? `|-[A-Za-z]*[${short}]` : ''})(?=[=\\s])`;
const ropt = v => `(?:${v}(?:=\\S*|\\s+(?!-)\\S+)\\s+|(?!${v})-[^\\s=)]+(?:=\\S*)?\\s+)*`; // ciclo 14: niente «)»
const PM_OPT = ropt(vo('FC', 'filter|filter-prod|dir|cwd|workspace-concurrency|reporter|package|config|test-pattern'));
const NPX_OPT = ropt(vo('pc', 'package|call|prefix|userconfig|cache'));
const NPM_OPT = ropt(vo('w', 'workspace|prefix|package|call|userconfig|cache'));
const SUDO_OPT = ropt(vo('ugCDhprtTU', 'user|group|close-from|chdir|host|prompt|role|type|command-timeout|other-user'));
const ENV_OPT = ropt(vo('uCS', 'unset|chdir|split-string'));
const XARGS_OPT = ropt(vo('ILnPdEsa', 'max-args|max-procs|delimiter|arg-file|replace|max-chars|max-lines|eof|process-slot-var'));
const TIMEOUT_OPT = ropt(vo('ks', 'kill-after|signal'));
const BUNDLE_OPT = ropt(vo('', 'gemfile'));
const PY_OPT = ropt(vo('Cp', 'directory|project|python|with|with-requirements|env-file|group|extra|package|index|only-group'));
const TIME_OPT = '(?:(?:-[of]|--(?:format|output))\\s+(?:\'[^\']*\'|"[^"]*"|(?![-\'"])\\S+)\\s+|(?!-[of]\\s|--(?:format|output)\\s)-[^\\s=)]+(?:=\\S*)?\\s+)*'; // revisione del ciclo 13: GNU time -f; ciclo 15: un valore che non comincia con un apice (prima «-f '%e'» ripetuto era esponenziale) e «--format X»
const RUNNER_VER = '(?:@[\\w.^~-]+)?(?=\\s|$)';
const OTHER_RUNNER = new RegExp(`^\\s*(?:[@+-]+\\s*)?(?:(?:then|do|else|exec|command(?:\\s+-p)?|nohup)\\s+|sudo\\s+${SUDO_OPT}|(?:\\/usr\\/bin\\/)?env\\s+${ENV_OPT}|xargs\\s+${XARGS_OPT}|(?:\\/usr\\/bin\\/)?time\\s+${TIME_OPT}|nice\\s+(?:-n\\s*-?\\d+\\s+|--adjustment(?:=|\\s+)-?\\d+\\s+|-\\d+\\s+)?|(?:npx\\s+${NPX_OPT})?cross-env\\s+|timeout\\s+${TIMEOUT_OPT}\\d\\S*\\s+|[{(!]\\s*|case\\s+\\S+\\s+in\\s+|[A-Za-z_]\\w*=\\S*\\s+|[\\w*-]+\\)\\s*)*(?:npx\\s+${NPX_OPT}|bunx\\s+${NPX_OPT}|(?:pnpm|yarn|bun)\\s+${PM_OPT}(?:workspace\\s+\\S+\\s+)?(?:(?:exec|dlx|run)\\s+${PM_OPT})?|npm\\s+${NPM_OPT}(?:exec|x)\\s+${NPM_OPT}|bundle\\s+${BUNDLE_OPT}exec\\s+${BUNDLE_OPT}|(?:poetry|pipenv|uv)\\s+${PY_OPT}run\\s+${PY_OPT})?(?:cross-env\\s+(?:[A-Za-z_]\\w*=\\S*\\s+)*)?(?:\\.\\/)?(?:node_modules\\/\\.bin\\/|bin\\/)?(${RUNNER_NAMES})${RUNNER_VER}`);
const RUNNER_INNER = new RegExp(`(?:\\s--\\s+|\\$\\(\\s*|\`\\s*)(?:npx\\s+)?(${RUNNER_NAMES})${RUNNER_VER}`);
// il file e gli argomenti che seguono sulla stessa riga (anche con le barre di Windows: .\scripts\deploy-dev.ps1)
const SCRIPT_REF = /(?:^|[\s;&|(])((?:\.[\/\\])?[\w.\/\\-]+\.(?:sh|bash|ps1|py|[cm]?js|[cm]?ts|rb))(?=$|[\s;&|)])([^\r\n;&|)]*)/g;
// Revisione D (0.19.4): uno script indicato con «~» o con una variabile («bash ~/deploy.sh», «"$HOME/deploy.sh"»,
// «${HOME}/x.sh», «$DIR/x.sh») è fuori dal progetto o in un posto che non si sa senza eseguire niente: non si legge mai, e
// il comando è segnato come non seguito (ambiguo). Fa eccezione la cartella dello script stesso («"$(dirname "$0")/x.sh"»,
// «$PSScriptRoot\x.ps1»), che si segue come «cd "$(dirname "$0")"»; e i caricatori dei gestori di versione
// («. ~/.nvm/nvm.sh», «source "$NVM_DIR/nvm.sh"»), che preparano solo il PATH.
const SCRIPT_EXT = /\.(?:sh|bash|ps1|py|[cm]?js|[cm]?ts|rb)$/i;
const SELF_DIR = /\$\(\s*dirname\s+"?\$(?:0|\{0\}|\{?BASH_SOURCE(?:\[0\])?\}?)"?\s*\)|\$PSScriptRoot/gi;
const SELF_TOKEN = '\u0000SELF\u0000';
// caricatori dell'ambiente (gestori di versioni, ambienti Python): non pubblicano niente (ciclo 2: anche conda, sdkman,
// rvm, pyenv e l'activate di un virtualenv)
const LOADER = /(?:^|[\/\\])(?:nvm\.sh|asdf\.sh|conda\.sh|sdkman-init\.sh|rvm|pyenv|activate(?:\.sh)?)$/i;
// Revisione E (0.19.4): «cd "$(git rev-parse --show-toplevel)"» (anche senza virgolette o con i backtick) è la radice del
// progetto, la cartella in cui Maat Studio fa girare il comando
const TOPLEVEL = /^(?:\$\(\s*git\s+rev-parse\s+--show-toplevel\s*(?:\)|$)|`\s*git\s+rev-parse\s+--show-toplevel\s*`)(.*)$/i;
// Versione delle regole di riconoscimento: cambia quando le stesse impostazioni possono dare un'impronta o un rischio
// diversi (extension.js devDrift la confronta con quella salvata, per non scambiare un cambio di regole per uno script
// cambiato). 1 = fino alla 0.19.4 prima delle revisioni D ed E (nessun numero salvato).
// 3 = ciclo 4: script pre/post di npm, file inclusi e regole a pattern di make, import relativi degli script node e Python.
// 4 = ciclo 5: i prerequisiti di make senza regola sono file (non codice non letto), i moduli importati contano a parte
// (una mappa di destinazioni con DEV e produzione non rende «produzione» un comando che dice DEV), import .js → .ts.
// 5 = ciclo 6: include con wildcard, script senza estensione, strumenti che eseguono compiti definiti altrove, moduli mai
// «produzione» da soli.
// 6 = ciclo 8: strumenti dietro prefissi (pnpm, yarn, npm exec, poetry run, bin/, @ e - di make), file letti con source
// solo segnati (non nell'impronta), include con variabile solo se assegnata una volta e non dalla riga di comando.
// 7 = cicli 9 e 10: opzioni e versione degli strumenti, variabili della riga di comando di make (anche ai make annidati).
// 8 = ciclo 12: un obiettivo make su più righe (variabili di obiettivo), strumenti dietro env, time, nice, xargs, yarn run.
// 9 = ciclo 13: variabili di obiettivo nel testo letto, ricette dopo «;», ultima ricetta con «:», tutte con «::».
// 10 = ciclo 14: tutte le ricette di un obiettivo definito più volte.
const RULES = 10;
const BUILD_NAME = /^(?:pre)?(?:build|compile|bundle|install|prepare|lint|test|typecheck|check|format|clean|assets)/i;
const SEEN_MAX = 200; // riferimenti seguiti al più, in tutto
const followable = n => !BUILD_NAME.test(n) || DEPLOY_WORD.test(n);
const SCRIPT_NAME = /^[\w:.@\/+-]+$/;
// le parole di un passo, senza virgolette e senza la parentesi o il punto e virgola che chiudono
const words = s => (String(s || '').match(/"[^"]*"|'[^']*'|\S+/g) || []).map(x => x.replace(/^(["'])(.*)\1$/, '$2').replace(/[);]+$/, ''));
// una cartella relativa a base, dentro il progetto ('' = la radice), o null (fuori, assoluta, variabile, caratteri jolly)
function relIn(base, x) {
  const v = String(x == null ? '' : x).trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\\/g, '/');
  if (!v || /[$`*?[\]{}~]/.test(v) || /^[a-z]:/i.test(v) || v.startsWith('/')) return null;
  const n = path.posix.normalize(path.posix.join(base || '.', v)).replace(/\/+$/, '');
  if (n === '..' || n.startsWith('../')) return null;
  return n === '.' || n === '' ? '' : n;
}
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
// le cartelle dei pacchetti del progetto (workspaces di package.json, pnpm-workspace.yaml): «apps/*», «packages/**», «web»
function workspaceDirs(dir) {
  const pats = [];
  try { const j = JSON.parse(read(path.join(dir, 'package.json')) || '{}'); const w = j && j.workspaces; const a = Array.isArray(w) ? w : w && Array.isArray(w.packages) ? w.packages : []; pats.push(...a.filter(x => typeof x === 'string')); } catch { /* non leggibile */ }
  const y = read(path.join(dir, 'pnpm-workspace.yaml'));
  if (y) for (const m of y.matchAll(/^\s*-\s*['"]?([^'"#\r\n]+?)['"]?\s*$/gm)) pats.push(m[1]);
  const out = [];
  const kids = sub => { try { return fs.readdirSync(path.join(dir, sub), { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')).map(e => (sub ? `${sub}/` : '') + e.name); } catch { return []; } };
  for (const p0 of pats.slice(0, 50)) {
    if (p0.startsWith('!')) continue;
    const p = p0.replace(/\\/g, '/').replace(/\/+$/, '');
    const m = /^(.*?)\/?(\*\*?)$/.exec(p);
    if (!m) { const r = relIn('', p); if (r != null) out.push(r); continue; }
    const b = m[1] ? relIn('', m[1]) : '';
    if (b == null) continue;
    const one = kids(b); out.push(...one);
    if (m[2] === '**') for (const k of one) out.push(...kids(k));
    if (out.length > 300) break;
  }
  return out.slice(0, 300);
}
// la cartella di un pacchetto indicato per percorso (relativo a cwd) o, se byName, per nome (il «name» del suo package.json)
function pkgDir(dir, cwd, v, byName) {
  const x = String(v == null ? '' : v).replace(/^\{(.*)\}$/, '$1');
  if (!x || /\.\.\.|[*!^[\]]/.test(x)) return null; // filtri di pnpm con dipendenze, esclusioni, caratteri jolly
  const asPath = relIn(cwd || '', x);
  if (asPath != null && exists(path.join(dir, asPath, 'package.json'))) return asPath;
  if (!byName) return null;
  for (const d of workspaceDirs(dir)) { try { const j = JSON.parse(read(path.join(dir, d, 'package.json')) || '{}'); if (j && j.name === x) return d; } catch { /* non leggibile */ } }
  return null;
}
// le opzioni dei gestori di pacchetti che scelgono la cartella (con il valore dopo, o dopo «=»)
const PM_DIR = { npm: ['-w', '--workspace', '--prefix'], bun: ['--cwd', '--filter'], pnpm: ['--filter', '-F', '-C', '--dir'], yarn: ['--cwd'] };
const PM_BYNAME = /^(?:-w|--workspace|--filter|-F)$/;
const PM_ALL = /^(?:--workspaces|-ws|-r|--recursive|--include-workspace-root)(?:=.*)?$/;
// «npm run X -w Y» → { name: X, dirs: [{ v: Y, byName }], all }: all = in tutti i pacchetti (non si sa quale)
// revisione del ciclo 12: un make annidato non riceve le variabili della riga di comando se MAKEFLAGS è svuotata o
// sostituita («MAKEFLAGS= $(MAKE)», «MAKEFLAGS=-j2», «env -u MAKEFLAGS»); le riceve se MAKEFLAGS la contiene ancora
// («MAKEFLAGS="$(MAKEFLAGS) -j2"») e con «MAKEOVERRIDES=» nella shell (make le ha già messe in MAKEFLAGS)
// revisione del ciclo 13: make esporta anche nell'ambiente le variabili della riga di comando: senza MAKEFLAGS il make
// annidato le riceve come ambiente (valgono dove il Makefile non le assegna, o le assegna con «?=») → 'env'; con
// «env -i» non le riceve affatto → 'all'
function makeReset(s) {
  if (/\benv\s+(?:-\S+\s+)*(?:-i|--ignore-environment|-)(?=\s|$)/.test(s)) return 'all'; // ciclo 14: anche «env -i $(MAKE)»
  if (/\benv\s+(?:-\S+\s+)*-u\s*MAKEFLAGS\b/.test(s)) return 'env';
  const m = /(?:^|\s)MAKEFLAGS=("[^"]*"|'[^']*'|\S*)/.exec(s);
  return m && !/MAKEFLAGS/.test(m[1]) ? 'env' : false;
}
function pmCall(pm, rest) {
  const t = words(rest), dirs = [];
  let run = false, name = null, all = false;
  for (let i = 0; i < t.length; i++) {
    const k = t[i];
    if (k === '--') break;
    if (pm === 'yarn' && !run && !name && k === 'workspace') { dirs.push({ v: t[++i], byName: true }); continue; }
    if (pm === 'yarn' && !run && !name && k === 'workspaces') { all = true; break; }
    if (PM_ALL.test(k)) { all = true; continue; }
    const eq = /^(--?[\w-]+)=(.*)$/.exec(k), opt = eq ? eq[1] : k;
    if (PM_DIR[pm].includes(opt)) { dirs.push({ v: eq ? eq[2] : t[++i], byName: PM_BYNAME.test(opt) }); continue; }
    if (k.startsWith('-')) continue;
    if (!run && !name && (k === 'run' || k === 'run-script')) { run = true; continue; }
    if (!name) name = k;
  }
  if ((pm === 'npm' || pm === 'bun') && !run) name = null; // npm e bun: solo «run»
  return { name: name && SCRIPT_NAME.test(name) ? name : null, dirs, all };
}
function expandText(dir, text, info = null) {
  if (!dir) return '';
  // kind: 'out' = fuori dal progetto o in un posto che non si sa (assoluto, «~», variabile, «..» che esce): codice che non
  // si legge; 'in' = dentro il progetto, ma non si sa quale cartella o pacchetto (revisione E: per un comando che dice DEV
  // da solo non basta a renderlo ambiguo, devRiskInfo)
  const miss = (why, kind = 'out') => { if (!info) return; if (kind === 'out') info.outside = true; if (Array.isArray(info.unresolved) && info.unresolved.length < 20 && !info.unresolved.includes(why)) info.unresolved.push(why); };
  // ciclo 5: i file del progetto letti (relativi alla radice): se un'unione ne cambia uno, DEV non parte da solo
  // (extension.js deployTouched). mods: il testo dei moduli importati, che conta a parte (devRiskInfo)
  if (info) { if (!Array.isArray(info.files)) info.files = []; if (!Array.isArray(info.mods)) info.mods = []; }
  const note = r => { if (info && r != null && info.files.length < 300 && !info.files.includes(r)) info.files.push(r); };
  // revisione del ciclo 8: le variabili assegnate sulla riga di comando di make («make deploy CONFIG=x»; revisione del
  // ciclo 9: non l'ambiente, che non vince su «=» e «:=»), per la chiamata di make che si sta leggendo
  const cliVars = new Map();
  // revisione del ciclo 13: le stesse, arrivate come ambiente a un make annidato dopo «MAKEFLAGS=» (vedi makeReset)
  const envVars = new Map();
  const vval = n => cliVars.has(n) ? cliVars.get(n) : envVars.has(n) ? `\u0000${envVars.get(n)}` : undefined;
  // il valore che make usa: riga di comando, poi ambiente se il Makefile non la assegna (o solo con «?=»)
  const mval = (n, as) => cliVars.has(n) ? cliVars.get(n) : envVars.has(n) && as.every(a => a.op === '?') ? envVars.get(n) : undefined;
  // revisione del ciclo 11: un Makefile letto si conserva con i valori delle sole variabili che i suoi include hanno
  // usato (curUsed): «$(MAKE) x V=1», «V=2»… non lo rileggono se nessun include usa V; al più VARIANTS_MAX varianti
  let curUsed = null;
  const VARIANTS_MAX = 20;
  // revisione del ciclo 11: i file inclusi si leggono una volta sola (incText) e il tetto conta i file distinti
  let incReads = 0;
  const INC_MAX = 200;
  const incText = new Map();
  const readInc = r => { if (incText.has(r)) return incText.get(r); if (++incReads > INC_MAX) { miss('include: più di 200 file'); incText.set(r, null); return null; } const h = readHead(path.join(dir, r)); incText.set(r, h); return h; };
  // gli obiettivi di un Makefile, indicizzati una volta sola (nome → riga dei prerequisiti e posizione)
  const indexMk = mk => {
    const targets = new Map(), patterns = [], idx = recipeIndex(mk); // ciclo 14: l'indice una volta per testo
    // ciclo 5: anche le regole con due punti doppi («deploy::»); «:=» e «::=» sono assegnazioni
    // revisione del ciclo 12: un obiettivo scritto su più righe («deploy-dev: ENV=dev» e poi «deploy-dev: deploy») ha i
    // prerequisiti di tutte le righe e la ricetta della riga che ne ha una, come in make. Revisione del ciclo 13: le righe
    // si raccolgono in liste (prima una concatenazione per riga: lenta con migliaia di righe dello stesso obiettivo), le
    // variabili di obiettivo restano nel testo letto (contano per l'ambiente e per l'impronta), con «::» contano tutte le
    // ricette e con «:» l'ultima (make esegue quella)
    // revisione del ciclo 15: una riga con più obiettivi («upload sync: ...») vale per ciascuno, come in make
    for (const m of mk.matchAll(/^([\w.\/-]+(?:[ \t]+[\w.\/-]+)*)[ \t]*::?(?!=)([^\r\n]*)/gm)) {
      const tv = /^:?[ \t]*(?:(?:export|override|private|unexport)[ \t]+)*[\w.-]+[ \t]*(?::{1,2}|[+?!])?=/.test(m[2]);
      const rest = m[2].replace(/^:/, ''), rec = recipe(mk, m.index, idx);
      let names = m[1].split(/[ \t]+/);
      if (names.length > 50) { miss(`make ${names[0]}: troppi obiettivi su una riga`); names = names.slice(0, 50); }
      for (const n of names) {
        let t = targets.get(n);
        if (!t) { t = { pres: [], vars: [], ats: [], at: m.index }; targets.set(n, t); }
        if (tv) { if (t.vars.length >= 50) { if (!t.over) { t.over = true; miss(`make ${n}: troppe righe`); } } else t.vars.push(rest.trim().replace(/^(?:(?:export|override|private|unexport)[ \t]+)*/, '').replace(/^([\w.-]+)[ \t]*(?::{1,2}|[+?!])?=[ \t]*(.*)$/, (s, a, b) => `${a}='${b.replace(/'/g, '')}'`)); }
        else if (t.pres.length < 200) t.pres.push(rest.replace(/[;#].*$/, ''));
        else if (!t.over) { t.over = true; miss(`make ${n}: troppe righe`); }
        if (rec) { t.last = m.index; if (t.ats.length < 50) t.ats.push(m.index); else if (!t.over) { t.over = true; miss(`make ${n}: troppe righe`); } }
      }
    }
    // revisione del ciclo 14: make esegue l'ultima ricetta di un obiettivo definito due volte con «:», ma il testo letto mette
    // i file inclusi in fondo: l'ultima nel testo non è sempre quella di make. Contano tutte (più prudente)
    for (const t of targets.values()) { t.pre = t.pres.join(' '); if (t.ats.length) t.at = t.ats[0]; }
    // ciclo 4: le regole a pattern («deploy-%:»), che make usa per un nome senza regola propria
    for (const m of mk.matchAll(/^([\w.\/-]*%[\w.\/-]*)[ \t]*::?(?!=)([^\r\n]*)/gm)) patterns.push({ pat: m[1], pre: m[2], at: m.index });
    return { text: mk, targets, patterns, idx };
  };
  // ciclo 4: i file inclusi («include x.mk», «-include», «sinclude»), relativi alla cartella in cui gira make: dentro il
  // progetto si leggono e contano come il Makefile; un nome con variabili o caratteri jolly, o fuori, è codice non letto
  const withIncludes = (text, rel, depth = 0, done = new Set()) => {
    let all = text;
    // revisione del ciclo 9: le assegnazioni del Makefile e dei file già inclusi, lette una volta sola (prima: una ricerca
    // su tutto il testo per ogni include, lenta con migliaia di include)
    // pos: dove vale l'assegnazione nel testo di questo file (per quelle dei file inclusi, la riga dell'include)
    const asg = new Map(), scanAsg = (t, pos = null) => { for (const m of String(t).matchAll(/^[ \t]*((?:(?:override|export)[ \t]+)*)([A-Za-z_]\w*)[ \t]*(\?|::?|\+|!)?=[ \t]*([^\r\n#]*)/gm)) { const a = asg.get(m[2]) || []; if (a.length < 3) a.push({ ov: m[1].includes('override'), op: m[3], v: m[4].trim(), pos: pos == null ? m.index : pos }); asg.set(m[2], a); } };
    scanAsg(text);
    for (const m of String(text).matchAll(/^[ \t]*-?s?include[ \t]+([^\r\n#]+)/gm)) {
      for (let f of m[1].trim().match(/\$\([^)]*\)\S*|\$\{[^}]*\}\S*|\S+/g) || []) { // «$(wildcard *.mk)» è un nome solo
        // ciclo 5: un nome con variabili o caratteri jolly («-include $(DEPS)», «include $(wildcard *.mk)») non si sa dove
        // sia, ma è dentro il progetto di solito: segnato senza rendere ambiguo un comando che dice DEV (una modifica ai
        // *.mk ferma comunque DEV dopo l'unione, deployTouched)
        // revisione del ciclo 6: «$(wildcard dir/*.ext)» si espande (i file trovati contano e si leggono); una variabile
        // in un include facoltativo («-include $(DEPS)»: le dipendenze generate) è dentro il progetto; il resto è codice
        // non letto
        // revisione del ciclo 7: una variabile assegnata nello stesso Makefile («CONFIG ?= config/dev.mk») vale il suo valore
        // revisione del ciclo 8: solo se assegnata una volta sola (non «+=»), e non dalla riga di comando; con «?=» anche
        // l'ambiente può cambiarla: il valore scritto si legge, ma resta codice non letto (conferma al salvataggio)
        // revisione del ciclo 9: un valore dato a make sulla riga di comando («$(MAKE) deploy CONFIG=config/stage.mk», anche
        // annidato o da uno script npm) vince sul Makefile (salvo «override»): se è un percorso si legge quello
        // revisione del ciclo 11: un override conta solo se scritto prima dell'include (make espande il nome lì)
        { const vm = /^\$[({](\w+)[)}]$/.exec(f); if (vm) { const as = asg.get(vm[1]) || [], cv = mval(vm[1], as); if (curUsed) curUsed.set(vm[1], vval(vm[1])); const ovb = as.filter(a => a.ov && a.pos < m.index); if (cv != null) { if (!ovb.length) { if (/^[^\s$]+$/.test(cv)) f = cv; } else if (ovb.length === 1 && /^[^\s$]+$/.test(ovb[0].v) && [undefined, ':', '::'].includes(ovb[0].op)) f = ovb[0].v; } else if (as.length === 1 && /^[^\s$]+$/.test(as[0].v) && [undefined, ':', '::', '?'].includes(as[0].op)) { if (as[0].op === '?') miss(`include ${f}`); f = as[0].v; } } }
        // revisione del ciclo 12: una variabile della riga di comando dentro un percorso («config/$(ENV).mk», make ENV=stage)
        // si sostituisce come make; le altre restano codice non letto
        // revisione del ciclo 13: o assegnata una sola volta nel Makefile con un valore fisso («ENV := dev»; con «?=»
        // l'ambiente può cambiarla: il file si legge e il comando resta ambiguo)
        if (!/^\$\(wildcard\s/.test(f) && /\$[({]\w+[)}]/.test(f)) {
          const f0 = f; let q = false;
          f = f.replace(/\$[({](\w+)[)}]/g, (s, v) => {
            const as = asg.get(v) || [], ovb = as.filter(a => a.ov && a.pos < m.index);
            let x = mval(v, as); if (curUsed) curUsed.set(v, vval(v));
            if (ovb.length) x = ovb.length === 1 && [undefined, ':', '::'].includes(ovb[0].op) ? ovb[0].v : null; // override vince
            else if (x == null && as.length === 1 && as[0].pos < m.index && [undefined, ':', '::', '?'].includes(as[0].op)) { x = as[0].v; if (as[0].op === '?') q = true; }
            return x != null && /^[^\s$()`]+$/.test(x) ? x : s;
          });
          if (q && !/\$/.test(f)) miss(`include ${f0}`);
        }
        const wm = /^\$\(wildcard\s+([^)]+)\)$/.exec(f);
        if (wm) {
          for (const pat of wm[1].trim().split(/\s+/)) {
            const pm = /^((?:[\w.-]+\/)*)\*(\.[\w-]+)$/.exec(pat), pd = pm ? relIn(rel, pm[1] || '.') : null;
            if (pd == null) { miss(`include ${f}`); continue; }
            let names = []; try { names = fs.readdirSync(path.join(dir, pd)).filter(n => n.endsWith(pm[2])).sort(); } catch { /* cartella assente: niente da includere */ }
            if (names.length > 50) { miss(`include ${f}: più di 50 file`); names = names.slice(0, 50); } // revisione del ciclo 12: non in silenzio
            for (const n of names) { const fr = pd ? `${pd}/${n}` : n; if (done.has(fr)) continue; const h = depth < 3 ? readInc(fr) : null; if (h == null) { if (depth >= 3) miss(`include ${fr}`); continue; } done.add(fr); note(fr); const inc = withIncludes(h, rel, depth + 1, done); scanAsg(inc, m.index); all += '\n' + inc; }
          }
          continue;
        }
        const r = /[$*?%`]/.test(f) ? null : relIn(rel, f);
        if (r == null) { miss(`include ${f}`, /^[ \t]*(?:-|s)include/.test(m[0]) && /^\$[({][\w]+[)}]$/.test(f) ? 'in' : 'out'); continue; }
        if (done.has(r)) continue;
        const h = depth < 3 ? readInc(r) : null;
        if (h == null) { if (depth >= 3) miss(`include ${f}`); continue; } // un file che non c'è: make si ferma (o lo salta con -include)
        done.add(r); // revisione del ciclo 11: solo dopo una lettura riuscita (non quando era troppo in profondità)
        note(r);
        { const inc = withIncludes(h, rel, depth + 1, done); scanAsg(inc, m.index); all += '\n' + inc; }
      }
    }
    return all;
  };
  // la regola a pattern per un nome: la ricetta con $* al posto della parte variabile
  const patternFor = (mk, n) => {
    for (const q of mk.patterns || []) {
      const [a, z] = q.pat.split('%');
      if (n.length > a.length + z.length - 1 && n.startsWith(a) && n.endsWith(z)) return { ...q, stem: n.slice(a.length, n.length - z.length) };
    }
    return null;
  };
  const ctx = new Map();
  const indexed = (key, build) => {
    const list = ctx.get(key) || [];
    for (const e of list) if ([...e.used].every(([n, v]) => vval(n) === v)) return e.c;
    if (list.length >= VARIANTS_MAX) { miss('make: troppe varianti delle variabili'); return list[0].c; }
    const prev = curUsed; curUsed = new Map();
    let c, used;
    try { c = build(); } finally { used = curUsed; curUsed = prev; }
    c.id = `${key}#${list.length}`;
    list.push({ used, c }); ctx.set(key, list);
    return c;
  };
  // package.json e Makefile di una cartella del progetto ('' = la radice)
  const at = rel => {
    return indexed(rel, () => {
    let scripts = {};
    try { const pj = read(path.join(dir, rel, 'package.json')); if (pj != null) note(path.posix.join(rel || '.', 'package.json').replace(/^\.\//, '')); const j = JSON.parse(pj || '{}'); if (j && j.scripts && typeof j.scripts === 'object') scripts = j.scripts; } catch { /* non leggibile */ }
    let mkText = null;
    for (const n of ['Makefile', 'makefile']) { mkText = readHead(path.join(dir, rel, n)); if (mkText != null) { note(path.posix.join(rel || '.', n).replace(/^\.\//, '')); break; } }
    const c = { scripts, mk: indexMk(withIncludes(mkText || '', rel)) }; // gli stessi 64 KB
    return c;
    });
  };
  const seen = new Set(), out = [];
  // top: un nome dato sulla riga di comando (non un prerequisito)
  const target = (mk, key, n, depth, rel, top = true) => {
    // ciclo 11: lo stesso nome con altre variabili della riga di comando si segue di nuovo (un make annidato puo' leggere
    // un altro file); oltre il tetto, con variabili in gioco, il comando diventa ambiguo invece di fermarsi in silenzio
    const sk = `m:${key}:${n}` + (cliVars.size || envVars.size ? '|' + [...cliVars].map(([a, b]) => `${a}=${b}`).concat([...envVars].map(([a, b]) => `\u0000${a}=${b}`)).sort().join('\n') : '');
    if (depth > 3 || seen.has(sk)) return;
    if (seen.size > SEEN_MAX) { miss(cliVars.size ? 'make: troppi riferimenti con variabili' : 'troppi riferimenti'); return; }
    seen.add(sk);
    let m = mk.targets.get(n);
    if (!m && followable(n)) {
      // ciclo 4: nessuna regola con quel nome: quella a pattern che corrisponde si segue (la sua ricetta conta), altrimenti
      // quello che fa make non si legge (regole implicite, file generati). Ciclo 5: solo per un nome chiesto sulla riga di
      // comando che non è un file; un prerequisito senza regola è un file («requirements.txt», «dist/app.js», «main.c»)
      const q = patternFor(mk, n);
      if (!q) { if (top && !exists(path.join(dir, rel || '', n))) miss(`make ${n}`); return; }
      m = { pre: q.pre.split('%').join(q.stem), at: q.at, stem: q.stem };
    }
    if (!m || !followable(n)) return;
    // ciclo 5: «|» (prerequisiti solo d'ordine) non è un nome; una variabile («$(OBJS)») non si espande: segnata, senza
    // rendere ambiguo un comando che dice DEV
    const toks = m.pre.replace(/[;#].*$/, '').replace(/^:/, '').trim().split(/\s+/).filter(x => x && x !== '|');
    if (toks.some(x => /[$`]/.test(x))) miss(`make ${n}: variabili`, 'in');
    const pre = toks.filter(x => !/[$`(){}]/.test(x) && followable(x));
    const rec = (m.ats && m.ats.length ? m.ats : [m.at]).map(a => recipe(mk.text, a, mk.idx)).join('\n');
    const body = (m.vars && m.vars.length ? `${m.vars.join('\n')}\n` : '') + (m.stem == null ? rec : rec.split('$*').join(m.stem));
    out.push(`${n} ${pre.join(' ')} ; ${body}`);
    for (const x of pre) target(mk, key, x, depth + 1, rel, false);
    visit(body, depth + 1, rel, null);
  };
  // la cartella dopo «cd X»: relativa a quella di adesso, o a quella dello script («$(dirname "$0")», $PSScriptRoot)
  const cdTo = (arg, cwd, self) => {
    let a = String(arg || '').trim().replace(/^\/d\s+/i, '').replace(/^-(?:Literal)?Path\s+/i, '').replace(/[);]+$/, '').trim();
    if (!a || a === '-' || a === '~') { miss('cd'); return null; }
    a = a.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
    const sm = /^(?:\$\(\s*dirname\s+"?\$(?:0|\{0\}|\{?BASH_SOURCE(?:\[0\])?\}?)"?\s*\)|\$PSScriptRoot)(.*)$/i.exec(a);
    if (sm) {
      const rest = sm[1].replace(/["']/g, '').replace(/^[\/\\]+/, '');
      const r = self == null ? null : rest ? relIn(self, rest) : self;
      if (r == null) miss(`cd ${a}`);
      return r;
    }
    // la radice del progetto (revisione E): «cd "$(git rev-parse --show-toplevel)"», anche seguita da una sottocartella
    const top = TOPLEVEL.exec(a);
    if (top) {
      const rest = top[1].replace(/["']/g, '').replace(/^[\/\\]+/, '');
      const r = rest ? relIn('', rest) : '';
      if (r == null) { miss(`cd ${a}`); return null; }
      if (r && !isDir(path.join(dir, r))) { miss(`cd ${a}`, 'in'); return null; }
      return r;
    }
    // dopo una cartella già non seguita: il motivo (e se è fuori dal progetto) è già segnato
    if (cwd == null) { miss(`cd ${a}`, 'in'); return null; }
    const r = relIn(cwd, a);
    if (r == null) { miss(`cd ${a}`); return null; }
    if (!isDir(path.join(dir, r))) { miss(`cd ${a}`, 'in'); return null; }
    return r;
  };
  const npmCall = (c, cwd, depth) => {
    if (!c.name || !followable(c.name)) return;
    let base = cwd;
    if (base == null) { miss('cd', 'in'); base = ''; } // la cartella non seguita è già segnata, con il suo motivo
    const where = [];
    // in tutti i pacchetti (-r, --workspaces): si leggono gli script di quel nome di ogni pacchetto trovato, ma resta segnato
    // come codice non letto ('out', revisione del ciclo 2): i motivi dei workspace non si espandono tutti (packages/*/*, **)
    // e un pacchetto non visto può pubblicare in produzione anche se il nome del comando dice DEV
    if (c.all) { miss(`${c.name}: tutti i pacchetti`, 'out'); for (const w of workspaceDirs(dir)) if (typeof at(w).scripts[c.name] === 'string') where.push(w); }
    if (!c.dirs.length) where.push(base);
    // revisione del ciclo 12: ogni pacchetto una volta sola, al più 20 (una riga con «--filter» ripetuto migliaia di volte)
    let ds = [...new Map(c.dirs.map(d => [`${d.byName}:${d.v}`, d])).values()];
    if (ds.length > 20) { miss('troppi pacchetti'); ds = ds.slice(0, 20); }
    for (const d of ds) { const r = pkgDir(dir, base, d.v, d.byName); if (r == null) { miss(`${d.v}`, 'out'); where.push(''); } else where.push(r); } // pacchetto non trovato: codice non letto
    for (const w0 of new Set(where)) {
      let w = w0, sc = at(w).scripts;
      if (typeof sc[c.name] !== 'string' && w !== '') { miss(`${w}: ${c.name}`, 'out'); w = ''; /* J3: quello che esegue davvero non si sa (lo script della radice non è quello) */ sc = at('').scripts; }
      if (seen.has(`n:${w}:${c.name}`) || typeof sc[c.name] !== 'string') continue;
      seen.add(`n:${w}:${c.name}`);
      out.push(sc[c.name]); visit(sc[c.name], depth + 1, w, null);
      // ciclo 4: «npm run X» esegue anche preX e postX (anche yarn e pnpm, se abilitati): contano come X
      for (const pp of ['pre', 'post']) {
        const nn = pp + c.name;
        if (typeof sc[nn] !== 'string' || seen.has(`n:${w}:${nn}`)) continue;
        seen.add(`n:${w}:${nn}`); out.push(sc[nn]); visit(sc[nn], depth + 1, w, null);
      }
    }
  };
  const makeCall = (rest, cwd, depth, reset = false) => {
    const t = words(rest), names = [];
    let mdir = cwd, file = null, bad = cwd == null, badKind = 'in';
    const over = new Map();
    const toDir = v => { const r = mdir == null || v == null ? null : relIn(mdir, v); if (r == null || !isDir(path.join(dir, r))) { if (mdir != null && r == null) badKind = 'out'; bad = true; mdir = null; } else mdir = r; };
    for (let i = 0; i < t.length; i++) {
      const k = t[i];
      let m;
      if (k === '-C' || k === '--directory') { toDir(t[++i]); continue; }
      if ((m = /^(?:-C|--directory=)(.+)$/.exec(k))) { toDir(m[1]); continue; }
      if (k === '-f' || k === '--file' || k === '--makefile') { file = t[++i] == null ? '' : t[i]; continue; }
      if ((m = /^(?:-f|--file=|--makefile=)(.+)$/.exec(k))) { file = m[1]; continue; }
      if ((m = /^([A-Za-z_]\w*)=(.*)$/.exec(k))) { over.set(m[1], m[2]); continue; }
      if (k.startsWith('-') || k.includes('=')) continue;
      if (/^[\w.\/-]+$/.test(k)) names.push(k);
    }
    if (!names.some(followable)) return;
    if (bad || mdir == null) { miss('make -C', badKind); mdir = ''; }
    // le variabili di questa chiamata; il Makefile già letto senza si rilegge (dopo resta letto così: più prudente)
    const prevVars = new Map(cliVars), prevEnv = new Map(envVars);
    if (reset === 'all') { cliVars.clear(); envVars.clear(); } else if (reset) { for (const [a, b] of cliVars) envVars.set(a, b); cliVars.clear(); }
    for (const [a, b] of over) cliVars.set(a, b);
    const mc = at(mdir);
    let mk = mc.mk, key = mc.id;
    if (file != null) {
      const fr = relIn(mdir, file), h = fr == null ? null : readHead(path.join(dir, fr));
      if (h == null) miss(`make -f ${file}`, fr == null ? 'out' : 'in');
      else { note(fr); const fc = indexed(`f:${fr}`, () => ({ mk: indexMk(withIncludes(h, mdir)) })); mk = fc.mk; key = fc.id; }
    }
    for (const n of names) {
      if (file == null && mdir !== '' && followable(n) && !mk.targets.has(n)) { miss(`${mdir}: make ${n}`, 'out'); /* J3: come sopra, regole implicite o file inclusi */ target(at('').mk, '', n, depth, ''); continue; }
      target(mk, key, n, depth, mdir);
    }
    cliVars.clear(); for (const [a, b] of prevVars) cliVars.set(a, b);
    envVars.clear(); for (const [a, b] of prevEnv) envVars.set(a, b);
  };
  // self: la cartella dello script che si sta leggendo (per «cd "$(dirname "$0")"»), null fuori da uno script
  // code: il testo di un modulo o di uno script node/Python (non di shell): niente strumenti né script senza estensione
  const visit = (t, depth, rel, self, code = false) => {
    if (depth > 3) return;
    if (seen.size > SEEN_MAX) { miss('troppi riferimenti'); return; } // revisione del ciclo 12: non in silenzio
    const s = String(t || '').slice(0, BODY_MAX);
    let cwd = rel;
    const stack = [];
    for (const step of s.split(STEP_SPLIT)) {
      const cd = /^\s*(?:(?:then|do|else|\{|\()\s*)*(cd|pushd|popd|Set-Location)(?=\s|$|[);])(.*)$/i.exec(step);
      if (cd) {
        const verb = cd[1].toLowerCase();
        if (verb === 'popd') { cwd = stack.length ? stack.pop() : rel; continue; }
        if (verb === 'pushd') stack.push(cwd);
        cwd = cdTo(cd[2], cwd, self);
        continue;
      }
      // revisione del ciclo 8: turbo, nx e lerna a parte (info.ws), non nei motivi troncati a 5
      if (!code && !ECHO_RE.test(step)) { const om = OTHER_RUNNER.exec(step) || RUNNER_INNER.exec(step); if (om) { const nm = om[1].replace(/\s+/g, ' '); miss(nm); if (info && /^(?:turbo|nx|lerna)$/.test(nm)) { if (!Array.isArray(info.ws)) info.ws = []; if (!info.ws.includes(nm)) info.ws.push(nm); } } }
      // revisione del ciclo 7: «source config/dev.env», «. ./envs/.env.dev»: un file del progetto con nome fisso si legge e
      // conta (le variabili che definisce scelgono dove si pubblica)
      // revisione del ciclo 8: solo segnato (la guardia dopo l'unione lo vede), non letto come script: un .env con DEV e
      // produzione non rende «produzione» un comando che dice DEV, e i suoi segreti non entrano nell'impronta
      if (!code) { const sm = /^\s*(?:(?:then|do|else|builtin|command)\s+|[{(!]\s*)*(?:source|\.)\s+["']?([\w.\/-]+)["']?(?=\s|$)/.exec(step); if (sm && !/\.(?:sh|bash)$/i.test(sm[1])) { const base = cwd == null ? '' : cwd, rf = relIn(base, sm[1].replace(/^\.\//, '')); if (rf != null && !LOADER.test(rf) && !isDir(path.join(dir, rf)) && readHead(path.join(dir, rf)) != null) note(rf); } }
      // revisione del ciclo 6: uno script senza estensione del progetto («./publish dev», «bash bin/ship»); non i programmi
      // installati (node_modules) né i binari (byte NUL in testa: revisione del ciclo 7)
      // revisione del ciclo 8: prefissi ripetibili («env FOO=1 tools/ship», «nohup sudo tools/ship», «@./publish»); un
      // binario del progetto non si legge ma conta fra i file (se un'unione lo cambia, DEV non parte da solo)
      if (!code) { const xm = /^\s*(?:[@+-]+\s*)?(?:(?:exec|env|command|nohup|time|sudo)\s+|[A-Za-z_]\w*=\S*\s+)*(?:(?:bash|sh|zsh)\s+)?(\.\/[\w.\/-]+|(?:[\w-]+\/)+[\w-]+)(?=\s|$)/.exec(step); if (xm && !/\.\w+$/.test(xm[1]) && !/(?:^|\/)node_modules\//.test(xm[1])) { const f = xm[1].replace(/^\.\//, ''), base = cwd == null ? '' : cwd, rf = base ? `${base}/${f}` : f; if (relIn('', rf) != null && !isDir(path.join(dir, rf))) { const h = readHead(path.join(dir, rf)); if (h != null && !h.slice(0, 4096).includes('\0')) follow(rf, h, cwd, depth); else if (h != null) note(rf); } } }
      // revisione del ciclo 12: al più 20 chiamate di npm/pnpm/yarn/bun e 20 di make per passo (ognuna rilegge il resto della
      // riga: con migliaia, secondi di attesa); oltre, codice non letto
      let nc = 0, mc = 0;
      for (const m of step.matchAll(RUNNER_AT)) { if (++nc > 20) { miss('troppe chiamate in un passo'); break; } npmCall(pmCall(m[1], step.slice(m.index + m[0].length)), cwd, depth); }
      for (const m of step.matchAll(MAKE_AT)) { if (++mc > 20) { miss('troppe chiamate in un passo'); break; } makeCall(step.slice(m.index + m[0].length), cwd, depth, makeReset(step.slice(0, m.index))); }
      for (const m of step.matchAll(SCRIPT_REF)) {
        const f = m[1].replace(/\\/g, '/').replace(/^\.\//, '');
        // fuori dal progetto o assoluto: non si legge, e non si sa che cosa fa
        if (f.includes('..') || path.isAbsolute(f) || f.startsWith('/') || /^[a-z]:/i.test(f)) { miss(f); continue; }
        let base = cwd;
        if (base == null) { miss('cd', 'in'); base = ''; }
        let rf = base ? `${base}/${f}` : f, h = readHead(path.join(dir, rf));
        if (h == null && base) { miss(rf, 'in'); rf = f; h = readHead(path.join(dir, f)); }
        follow(rf, h, cwd, depth);
      }
      // revisione D: gli script indicati con «~» o con una variabile (SCRIPT_EXT, SELF_DIR); un messaggio non conta
      if (!ECHO_RE.test(step) || writesFile(step)) {
        for (const w0 of step.replace(SELF_DIR, SELF_TOKEN).replace(/["']/g, '').split(/\s+/)) {
          const w = w0.replace(/[);,]+$/, '');
          if (!SCRIPT_EXT.test(w)) continue;
          if (w.startsWith(SELF_TOKEN)) {
            // la cartella dello script che si sta leggendo: si segue dentro il progetto, come «cd "$(dirname "$0")"»
            const rest = w.slice(SELF_TOKEN.length).replace(/\\/g, '/').replace(/^\/+/, '');
            const rf = self == null || !rest || /[$`~]/.test(rest) ? null : relIn(self, rest);
            const shown = w.replace(SELF_TOKEN, '$(dirname "$0")');
            if (rf == null) { miss(shown); continue; }
            const h = readHead(path.join(dir, rf));
            if (h == null) { miss(shown, 'in'); continue; }
            follow(rf, h, cwd, depth);
            continue;
          }
          // (un percorso remoto, «$HOST:/srv/app.js» o «~utente@host:x.sh», è dove si copia, non uno script da eseguire)
          if (!/^~|[$`]/.test(w) || LOADER.test(w) || w.includes(':')) continue;
          miss(w); // mai letto: fuori dal progetto, o dove si sa solo eseguendo
        }
      }
    }
  };
  // uno script del progetto (rf, relativo alla radice) da leggere: quello che contiene conta, nella sua cartella
  // mod: un modulo importato da uno script (ciclo 5): il suo testo conta a parte, in info.mods (devRiskInfo), e non nei
  // suggerimenti del dialogo; i comandi che fa eseguire si seguono come quelli dello script
  const follow = (rf, h, cwd, depth, mod = false) => {
    if (h == null || seen.has('f:' + rf)) return;
    seen.add('f:' + rf);
    note(rf);
    // anche se riceve un argomento «dev» lo script conta tutto: l'argomento può scegliere solo come compilare, e un
    // passo di produzione senza condizioni resterebbe nascosto (una conferma al salvataggio, mai alle pubblicazioni)
    const sd = path.posix.dirname(rf);
    if (!mod) out.push(h); else if (info) info.mods.push(h);
    visit(noComments(h), depth + 1, cwd, sd === '.' ? '' : sd, mod || /\.(?:[cm]?[jt]sx?|py|rb)$/i.test(rf));
    imports(rf, h, sd === '.' ? '' : sd, cwd, depth);
  };
  // ciclo 4: i moduli del progetto che uno script node o Python importa contano come lo script («require("./target")»,
  // «from .config import X», «import settings» accanto allo script); un import calcolato (una variabile) è codice non letto
  const imports = (rf, h, sd, cwd, depth) => {
    const isJs = /\.[cm]?[jt]s$/i.test(rf), isPy = /\.py$/i.test(rf);
    if (!isJs && !isPy) return;
    const src = String(h), found = [];
    const isFile = c => { if (c == null || isDir(path.join(dir, c))) return null; return readHead(path.join(dir, c)); };
    // il primo candidato che esiste; nessuno (ciclo 5): segnato, non saltato in silenzio
    const take = (cands, shown) => {
      if (depth >= 3) { miss(shown); return; }
      for (const c of cands) { const h2 = isFile(c); if (h2 != null) { found.push([c, h2]); return; } }
      miss(`${rf}: ${shown}`, 'in');
    };
    // i file che un import relativo di node può indicare: estensioni, «./x.js» scritto per «x.ts» (TypeScript ESM),
    // la cartella con il suo package.json («main») o index
    const jsCands = r => {
      const ext = ['.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx', '.mts', '.cts'];
      const c = [r, ...ext.map(x => r + x)];
      const jm = /\.([mc]?)jsx?$/.exec(r);
      if (jm) { const stem = r.slice(0, -jm[0].length); c.push(...(jm[1] ? [`${stem}.${jm[1]}ts`] : [`${stem}.ts`, `${stem}.tsx`])); }
      try { const j = JSON.parse(read(path.join(dir, r, 'package.json')) || 'null'); const mm = j && typeof j.main === 'string' ? relIn(r, j.main) : null; if (mm != null) c.push(mm, ...ext.map(x => mm + x)); } catch { /* non leggibile */ }
      c.push(...['index.js', 'index.ts', 'index.mjs', 'index.cjs', 'index.tsx'].map(x => `${r}/${x}`));
      return c;
    };
    if (isJs) {
      for (const m of src.matchAll(/\b(?:require|import)\s*\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)|\bfrom\s+(['"])(\.{1,2}\/[^'"]+)\3|^\s*import\s+(['"])(\.{1,2}\/[^'"]+)\5/gm)) {
        const spec = m[2] || m[4] || m[6], r = relIn(sd, spec);
        if (r == null) { miss(spec); continue; }
        take(jsCands(r), spec);
      }
      // un argomento che non è una sola stringa intera («require(x)», «require("./t/" + env)», un template). Ciclo 5: senza
      // i commenti e non i metodi con quel nome («db.import(rows)»)
      const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\r\n]*/g, '$1');
      if (/(?<![.\w$])(?:require|import)\s*\(\s*(?!(['"])[^'"\r\n]*\1\s*\))(?=\S)(?!\))/.test(code)) miss(`${rf}: import calcolato`);
    } else {
      const local = md => { const r = relIn(sd, md.replace(/\./g, '/')); if (r == null) return; if (isFile(r + '.py') != null || isFile(r + '/__init__.py') != null) take([r + '.py', r + '/__init__.py'], md); };
      // revisione del ciclo 8: l'a capo solo dentro le parentesi (due «from … import» di seguito si leggono tutti e due)
      const names = m => String(m || '').replace(/#[^\r\n]*/g, '').split(',').map(x => x.trim().split(/\s+/)[0]).filter(Boolean);
      for (const m of src.matchAll(/^[ \t]*from[ \t]+(\.+)([\w.]*)[ \t]+import[ \t]+(?:\(([^)]{0,4096})\)|([\w, \t]+))/gm)) {
        let base = sd; for (let i = 1; i < m[1].length; i++) base = base ? path.posix.dirname(base).replace(/^\.$/, '') : null;
        if (base == null) { miss(`${m[1]}${m[2]}`); continue; }
        const mods = m[2] ? [m[2]] : names(m[3] != null ? m[3] : m[4]);
        for (const md of mods) { const r = relIn(base, md.replace(/\./g, '/')); if (r == null) { miss(md); continue; } take([r + '.py', r + '/__init__.py'], md); }
      }
      // ciclo 5: «import os, target» importa tutti e due («as x» a parte)
      for (const m of src.matchAll(/^[ \t]*import[ \t]+([\w.][\w., \t]*)/gm)) for (const part of m[1].split(',')) { const md = part.trim().split(/\s+/)[0]; if (md) local(md); }
      // «from pkg import targets»: il pacchetto e, se c'è, il modulo pkg/targets.py (revisione del ciclo 6)
      // revisione del ciclo 7: anche su più righe («from settings import (\n HOST,\n)») e i sottopacchetti (pkg/targets/__init__.py)
      for (const m of src.matchAll(/^[ \t]*from[ \t]+(\w[\w.]*)[ \t]+import[ \t]+(?:\(([^)]{0,4096})\)|([\w, \t]*))/gm)) { local(m[1]); for (const n of names(m[2] != null ? m[2] : m[3])) { { const r = relIn(sd, `${m[1].replace(/\./g, '/')}/${n}`); if (r != null && (isFile(r + '.py') != null || isFile(r + '/__init__.py') != null)) take([r + '.py', r + '/__init__.py'], `${m[1]}.${n}`); } } }
      if (/\b(?:__import__|importlib\.import_module|runpy\.run_path)\s*\(/.test(src)) miss(`${rf}: import calcolato`);
    }
    for (const [c, h2] of found) follow(c, h2, cwd, depth + 1, true);
  };
  visit(text, 0, '', null);
  return out.join(' ; ');
}
const readHead = f => { try { const fd = fs.openSync(f, 'r'); try { const b = Buffer.alloc(BODY_MAX); const n = fs.readSync(fd, b, 0, BODY_MAX, 0); return b.slice(0, n).toString('utf8'); } finally { fs.closeSync(fd); } } catch { return null; } };
const exists = f => { try { return fs.existsSync(f); } catch { return false; } };
// un nome sicuro da mettere in una riga di comando senza virgolette
const SAFE = /^[\w.:@/+-]+$/;
// la ricetta di un obiettivo del Makefile: le righe che seguono, rientrate con il tab
// revisione del ciclo 12: le righe di un testo e, per ciascuna, la prossima che conta (ricetta o altro, non vuota né
// commento), calcolate una volta per testo: prima ogni obiettivo divideva tutto il resto del testo (lento con molti obiettivi)
const recIdx = new Map();
function recipeIndex(mk) {
  let x = recIdx.get(mk);
  if (x) return x;
  if (recIdx.size > 32) recIdx.clear();
  const lines = mk.split(/\r?\n/), starts = new Array(lines.length), next = new Int32Array(lines.length + 1);
  for (let i = 0, p = 0; i < lines.length; i++) { starts[i] = p; p += lines[i].length; p += mk[p] === '\r' ? 2 : 1; }
  next[lines.length] = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) { const l = lines[i], s = l.trim(); next[i] = /^\t/.test(l) || (s && !s.startsWith('#')) ? i : next[i + 1]; }
  x = { lines, starts, next };
  recIdx.set(mk, x);
  return x;
}
// idx: l'indice già calcolato (revisione del ciclo 14: cercarlo per testo, con chiavi di centinaia di KB, costava più di
// tutto il resto con migliaia di righe-obiettivo)
function recipe(mk, at, idx = recipeIndex(mk)) {
  const { lines, starts, next } = idx;
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
  const out = [];
  // revisione del ciclo 13: la ricetta scritta sulla riga dell'obiettivo («deploy-dev: ; ./ship.sh dev»)
  const head = lines[lo] || '', c = head.indexOf(':'), sc = c < 0 ? -1 : head.indexOf(';', c);
  if (sc >= 0 && !head.slice(0, sc).includes('#') && head.slice(sc + 1).trim() && !/^:?[ \t]*(?:(?:export|override|private|unexport)[ \t]+)*[\w.-]+[ \t]*(?::{1,2}|[+?!])?=/.test(head.slice(c + 1, sc))) out.push(`\t${head.slice(sc + 1).trim()}`);
  // revisione del ciclo 15: una riga che finisce con «\» continua nella successiva, anche se questa non comincia con un tab
  for (let i = next[lo + 1]; i < lines.length && /^\t/.test(lines[i]); i = next[i + 1]) {
    out.push(lines[i]);
    while (/\\$/.test(lines[i]) && i + 1 < lines.length) out.push(lines[++i]);
  }
  return out.join('\n');
}

function detect(dir) {
  const out = { dev: [], prod: [] };
  // r: { envs, ambiguous, prodHint } (resolve). Un nome generico («deploy», «release»…) che il corpo non chiarisce è
  // proposto per tutti e due, ma segnato (STUDIO-05).
  const add = (r, cmd, why, rank) => {
    for (const e of r.envs) if (!out[e].some(x => x.cmd === cmd)) out[e].push({ cmd, why, rank: r.ambiguous ? rank + 1 : rank, ...(r.ambiguous ? { ambiguous: true } : {}), ...(r.prodHint && e === 'dev' ? { prodHint: true } : {}) });
  };
  if (!dir) return out;
  // script di npm / pnpm / yarn
  const pj = read(path.join(dir, 'package.json'));
  if (pj) {
    let scripts = null;
    try { const j = JSON.parse(pj); scripts = j && typeof j.scripts === 'object' ? j.scripts : null; } catch { /* non leggibile */ }
    const runner = exists(path.join(dir, 'pnpm-lock.yaml')) ? 'pnpm run' : exists(path.join(dir, 'yarn.lock')) ? 'yarn' : 'npm run';
    for (const name of Object.keys(scripts || {})) {
      const m = /^(deploy|release|publish|ship)(?:[:_-](.+))?$/i.exec(name);
      if (!m || !SAFE.test(name)) continue;
      const env = envOf(m[2]);
      if (env) add(resolve(env, expandText(dir, `${runner} ${name}`)), `${runner} ${name}`, L('script «{0}» in package.json', name), m[1].toLowerCase() === 'deploy' ? 0 : 2);
    }
  }
  // Makefile
  const mk = readHead(path.join(dir, 'Makefile')) || readHead(path.join(dir, 'makefile')); // gli stessi 64 KB di expandText
  if (mk) {
    const names = new Set(); // revisione del ciclo 13: ogni nome una volta, al più 20 (migliaia di righe «deploy-dev:»)
    for (const m of mk.matchAll(/^(deploy|release)(?:[_-]([\w]+))?\s*:(?!=)/gim)) {
      const name = m[0].replace(/\s*:$/, '');
      if (names.has(name) || names.size >= 20) continue;
      names.add(name);
      const env = envOf(m[2]);
      if (env && SAFE.test(name)) add(resolve(env, expandText(dir, `make ${name}`)), `make ${name}`, L('obiettivo «{0}» nel Makefile', name), 1);
    }
  }
  // script di rilascio nelle cartelle solite
  for (const d of ['', 'script', 'scripts', 'bin', 'deploy', 'tools']) {
    let names = [];
    try { names = fs.readdirSync(path.join(dir, d)); } catch { continue; }
    for (const n of names) {
      const m = /^(deploy|release)(?:[_-]([\w]+))?\.(sh|ps1|py|js)$/i.exec(n);
      if (!m) continue;
      const rel = d ? `${d}/${n}` : n;
      if (!SAFE.test(rel)) continue;
      const env = envOf(m[2]);
      if (!env) continue;
      const ext = m[3].toLowerCase();
      const cmd = ext === 'sh' ? `bash ${rel}` : ext === 'ps1' ? `powershell -NoProfile -ExecutionPolicy Bypass -File ${rel}` : ext === 'py' ? `python ${rel}` : `node ${rel}`;
      add(resolve(env, env === 'both' || env === 'dev' ? expandText(dir, rel) : ''), cmd, L('script {0}', rel), 1);
    }
  }
  // piattaforme note
  if (exists(path.join(dir, 'vercel.json')) || exists(path.join(dir, '.vercel'))) {
    add({ envs: ['dev'] }, 'npx vercel deploy --yes', L('progetto Vercel: anteprima'), 3);
    add({ envs: ['prod'] }, 'npx vercel deploy --prod --yes', L('progetto Vercel: produzione'), 3);
  }
  if (exists(path.join(dir, 'netlify.toml'))) {
    add({ envs: ['dev'] }, 'npx netlify deploy', L('progetto Netlify: anteprima'), 3);
    add({ envs: ['prod'] }, 'npx netlify deploy --prod', L('progetto Netlify: produzione'), 3);
  }
  if (exists(path.join(dir, 'fly.toml'))) add({ envs: ['prod'] }, 'fly deploy', L('progetto Fly.io'), 3);
  if (exists(path.join(dir, 'firebase.json'))) add({ envs: ['prod'] }, 'npx firebase deploy', L('progetto Firebase'), 3);
  for (const e of ['dev', 'prod']) out[e] = out[e].sort((a, b) => a.rank - b.rank).slice(0, MAX).map(({ cmd, why, ambiguous, prodHint }) => ({ cmd, why, ...(ambiguous ? { ambiguous: true } : {}), ...(prodHint ? { prodHint: true } : {}) }));
  return out;
}

// MAAT-06: un comando salvato per DEV (dove parte da solo dopo ogni unione) che sembra di produzione. Si guarda il testo
// del comando e, se è uno script riconosciuto del progetto («npm run deploy», «make deploy», «bash script/x.sh»), anche
// quello che fa. Mai eseguito. → 'prod' (indica solo la produzione: si chiede conferma al salvataggio, una volta),
// 'ambiguous' (non dice l'ambiente, o dice tutti e due, o entra in una cartella che non si può seguire: conferma al
// salvataggio, una volta), null (dice DEV, o niente da dire). unresolved: che cosa non si è potuto seguire.
// devRiskInfo dà anche l'impronta (key) del comando con tutto quello che fa eseguire: se cambia dopo il salvataggio e
// adesso indica la produzione, DEV non parte da solo (extension.js afterMergeDeploy).
function devRiskInfo(dir, cmd) {
  const c = String(cmd || '').trim();
  if (!c) return { risk: null, key: '' };
  const info = { unresolved: [] };
  const exp = expandText(dir, c, info);
  // l'impronta di quello che conta: senza commenti, messaggi (echo) e spazi in più, così una nota nello script non la cambia
  // (si tolgono i passi echo, non le righe: «echo x && rsync … prod» resta)
  const norm = keptSteps(noComments(exp)).join(' ; ').replace(/\s+/g, ' ');
  // ciclo 5: anche i moduli importati entrano nell'impronta
  const modText = info.mods.join(' ; ');
  const key = require('crypto').createHash('sha1').update(c + '\n' + norm + (modText ? '\n' + noComments(modText).replace(/\s+/g, ' ') : '')).digest('hex');
  const own = bodyEnv(c), e = bodyEnv(exp), em = modText ? bodyEnv(modText) : null;
  const r = risk => ({ risk, key, files: info.files.slice(0, 300), ...(info.unresolved.length ? { unresolved: info.unresolved.slice(0, 5) } : {}), ...(Array.isArray(info.ws) && info.ws.length ? { ws: info.ws.slice() } : {}) });
  if (own === 'prod' || e === 'prod') return r('prod');
  // ciclo 5: un modulo importato (una mappa di destinazioni, una configurazione, «NODE_ENV === 'production'») parla spesso
  // degli ambienti senza pubblicare: non rende mai «produzione» da solo, al più ambiguo (conferma al salvataggio; dopo,
  // l'impronta e la guardia dopo l'unione)
  const g = detect(dir);
  const hit = g.dev.find(x => x.cmd === c);
  if (!hit && g.prod.some(x => x.cmd === c)) return r('prod'); // riconosciuto, e quello che fa è solo produzione
  if (hit && hit.prodHint) return r('prod');
  // D17: una cartella o un pacchetto che non si può seguire senza eseguire niente: non si sa che cosa pubblica.
  // Revisione E: un comando che dice DEV da solo (own: il nome dello script, «deploy:staging»…), senza segni di produzione,
  // non diventa ambiguo per una cartella o un pacchetto non seguito DENTRO il progetto; resta ambiguo se fa eseguire
  // codice che non si legge, fuori dal progetto o in un posto che non si sa (info.outside: «bash ~/deploy-dev.sh»,
  // «cd $APP_DIR && npm run deploy:staging»): il nome non basta per farlo partire da solo senza la tua conferma.
  if (info.unresolved.length && (own !== 'dev' || info.outside)) return r('ambiguous');
  if (own === 'both' || e === 'both') return r('ambiguous');
  if (hit && hit.ambiguous && own !== 'dev') return r('ambiguous');
  if (em === 'prod' || (em === 'both' && own !== 'dev')) return r('ambiguous');
  return r(null);
}
// ciclo 5: i file da cui la pubblicazione dipende anche se il riconoscimento non li legge (configurazioni delle piattaforme,
// script e cartelle di rilascio, CI, ambiente): se un'unione ne cambia uno, DEV non parte da solo (extension.js deployTouched).
// Solo in cima al progetto o di un pacchetto (packages/x/, apps/x/, services/x/): «src/components/charts/» e
// «src/deploy.test.ts» sono codice dell'applicazione (revisione del ciclo 6)
const SURFACE_FILE = /^(?:(?:GNU)?makefile|[\w.-]+\.mk|dockerfile(?:\.[\w.-]+)?|[\w.-]+\.dockerfile|(?:docker-)?compose(?:\.[\w-]+)*\.ya?ml|\.env(?:\.(?!(?:example|sample|template|test|dist)$)[\w.-]+)?|fly(?:\.[\w-]+)?\.toml|vercel\.json|netlify\.toml|\.firebaserc|firebase\.json|app(?:engine)?\.ya?ml|procfile|serverless\.ya?ml|wrangler\.toml|render\.ya?ml|\.gitlab-ci\.ya?ml|justfile|taskfile\.ya?ml|\.npmrc|\.yarnrc(?:\.ya?ml)?|bunfig\.toml|pnpm-workspace\.ya?ml|turbo\.json|nx\.json|project\.json|deno\.jsonc?|pulumi(?:\.[\w-]+)?\.ya?ml|cdk\.json|sst\.config\.[cm]?[jt]s|kustomization\.ya?ml|skaffold\.ya?ml|capfile|deploy[\w.-]*\.(?:sh|bash|ps1|py|[cm]?[jt]s|mk|ya?ml|toml|json|rb))$/i;
const SURFACE_DIR = /^(?:scripts?|bin|deploy(?:ment)?s?|infra|ops|charts|k8s|kubernetes|helm|terraform|ansible|\.circleci|\.buildkite|\.vercel|\.netlify|\.kamal)$/i;
const WS_DIR = /^(?:packages|apps|services)$/i;
function deploySurface(f) {
  const parts = String(f || '').replace(/\\/g, '/').split('/').filter(Boolean);
  const name = parts[parts.length - 1] || '', dirs = parts.slice(0, -1);
  if (dirs[0] === '.github') return /^(?:workflows|actions)$/i.test(dirs[1] || '');
  const top = dirs.slice(dirs.length >= 2 && WS_DIR.test(dirs[0]) ? 2 : 0);
  // Capistrano e Kamal: config/deploy.rb, config/deploy*.yml, config/deploy/*
  if (top[0] === 'config' && (/^deploy(?:\.[\w-]+)*\.(?:rb|ya?ml)$/i.test(top.length === 1 ? name : '') || top[1] === 'deploy')) return true;
  if (top.length) return SURFACE_DIR.test(top[0]);
  return SURFACE_FILE.test(name);
}
const devRisk = (dir, cmd) => devRiskInfo(dir, cmd).risk;
// La richiesta per «Fallo preparare a Claude»: una task che studia come si pubblica il progetto, chiede quello che non
// può sapere e scrive uno script che poi il dialogo riconosce (script/deploy-dev.sh, script/deploy-prod.sh).
function claudeRequest(env) {
  const name = env === 'prod' ? 'prod' : 'dev';
  return L('Prepara la pubblicazione {0} di questo progetto. Guarda come si pubblica oggi (documentazione, file di configurazione, script, CI) e scrivi uno script script/deploy-{1}.sh che la faccia da solo, senza tastiera, dalla cartella principale del progetto: riceve MAAT_DEPLOY_ENV e MAAT_COMMIT, esce con un codice diverso da 0 se qualcosa non va, e non contiene segreti (li legge da variabili d\'ambiente o file non tracciati, che indichi tu). Quello che non puoi sapere dai file (server, credenziali, indirizzo dell\'ambiente) chiedimelo prima di scrivere. Non eseguire lo script: la pubblicazione la lancio io da Maat Studio.', env === 'prod' ? L('in produzione') : L('su DEV'), name);
}

module.exports = { detect, claudeRequest, envOf, bodyEnv, devRisk, devRiskInfo, expandText, deploySurface, RULES };

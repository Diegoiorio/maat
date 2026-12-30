'use strict';
// Maat Studio: progetti → specifiche e task → fasi, con un worktree e un terminale di Claude per task.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const G = require('./lib/git');
const M = require('./lib/model');
const A = require('./lib/actions');
const S = require('./lib/studio');
const R = require('./lib/report');
const E = require('./lib/env');
const U = require('./lib/update');
const N = require('./lib/engine');
const V = require('./lib/voice');
const LM = require('./lib/livemic');
const C = require('./lib/combine');
const GI = require('./lib/issues');
const CX = require('./lib/codex');
const RV = require('./lib/review');
const SE = require('./lib/sessions');
const FX = require('./lib/fix');
const TH = require('./lib/timeline-host'); // cronologia e punti di ripristino delle task
const CP = require('./lib/checkpoints');
const MK = require('./lib/marks'); // «chi ha toccato questa riga» nell'editor
const TC = require('./media/taskcolor'); // colore e sigla di ogni task
const AT = require('./lib/attempts'); // due tentativi a confronto
const ATR = require('./lib/attribution'); // di chi sono i test rossi, prove di riferimento e d'integrazione
const PE = require('./lib/proofenv'); // MAAT-03: l'impronta dell'ambiente (dipendenze installate, strumenti) delle prove
const CF = require('./lib/conflicts'); // conflitti visti in anticipo: coppie di task unite per prova, in sottofondo
const RK = require('./lib/risk'); // rischio delle modifiche: file da guardare per primi
const RP = require('./lib/replay'); // moviola della task
const SR = require('./lib/search'); // ricerca nelle conversazioni
const ATN = require('./lib/attention'); // numero sull'icona e notifiche per tipo, senza doppioni
const SRV = require('./lib/second-review'); // revisione da un secondo agente
const PRL = require('./lib/pr'); // pull request su GitHub con un clic
const PM = require('./lib/panelmode'); // pannello essenziale o completo
const ERR = require('./lib/errors'); // errori che dicono cosa fare, con il pulsante che lo fa
const TG = require('./lib/targeted'); // test mirati: prima quelli collegati ai file cambiati, poi tutti
const UBH = require('./lib/update-base-host'); // «Aggiorna dal main»: porta nel ramo della task gli ultimi commit del ramo principale
const REV = require('./lib/reveal'); // le cartelle del progetto e delle task nel gestore di file del sistema
const DT = require('./lib/detect-tests'); // comandi dei test riconosciuti anche nelle sottocartelle, con la fiducia
const AFH = require('./lib/autofix-host'); // «Sistema tutto automaticamente» e il «Sistema» di ogni voce da sistemare
const PV = require('./lib/preview-detect'); // indirizzo dell'anteprima riconosciuto dal progetto
const Q = require('./media/specq');
const QN = require('./lib/questions');
const SHQ = require('./lib/shq'); // percorsi fra apostrofi negli script degli agganci
const PR = require('./lib/proc'); // programmi .cmd di Windows senza cmd.exe in mezzo
const ATC = require('./lib/attach'); // allegati di specifiche e modifiche, sotto .maat/ (fuori da git)
const I = require('./media/i18n');
const L = I.L, LE = I.LE, LK = I.LK;
// Lingua dell'interfaccia: inglese (predefinita) o italiano, dall'impostazione maatStudio.language.
// Senza una scelta esplicita (impostazione non scritta da nessuna parte) vale la lingua di VS Code, se è l'italiano.
function uiLang() {
  const c = vscode.workspace.getConfiguration('maatStudio');
  const ins = typeof c.inspect === 'function' ? c.inspect('language') : null;
  const chosen = ins && [ins.globalValue, ins.workspaceValue, ins.workspaceFolderValue].some(v => v !== undefined);
  if (ins && !chosen) return /^it\b/i.test(String((vscode.env && vscode.env.language) || '')) ? 'it' : 'en';
  return c.get('language', 'en') === 'it' ? 'it' : 'en';
}
async function setLanguage(id) {
  const v = id === 'it' ? 'it' : 'en';
  await vscode.workspace.getConfiguration('maatStudio').update('language', v, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
  I.setLang(v);
  post({ type: 'toast', text: v === 'it' ? 'Lingua: italiano.' : 'Language: English.', ms: 4000 });
  return refresh();
}

const PROJECTS_KEY = 'maatStudio.projects';
const BASE_SCHEME = 'maat-base';

let ctx, panel = null, treeProvider, statusItem, marks = null, tasksTree = null;
let model = { projects: [], busy: null };
const terminals = new Map(); // id task (o «d:<id bozza>») -> Terminal
const lastKey = new Map();   // ultimo stato registrato nella cronologia, per task e bozze
const lastSt = new Map();    // ultimo stato visto, per le notifiche
const seenOverlaps = new Map(); // per progetto: sovrapposizioni vere già segnalate
const idleWarned = new Set(); // task già segnalate come ferme
const runningTests = new Set();
const gitFileFixed = new Set(), fixRerun = new Set(), doneTestsQueued = new Set();
// I test in corso visti dal pannello (repo|task → ora d'inizio, suite che gira, ultime righe dell'uscita): così la scheda
// della task e il Flusso dicono che girano, cosa e da quanto, invece di non mostrare niente.
const testLive = new Map();
const deployLive = new Map(); // progetto → { env, at, tail }: la pubblicazione in corso (una per progetto)
function testTail(s) {
  return String(s || '').replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').split(/\r?\n|\r/).map(x => x.trim()).filter(Boolean).slice(-4).map(x => x.length > 160 ? x.slice(0, 159) + '…' : x);
}
let lastSim = 0, pollTimer = null, firstRefresh = true;
const out = vscode.window.createOutputChannel('Maat Studio');
const foresight = CF.createForesight({ log: s => out.appendLine(s) });
const filesCache = new Map();
// Solo per i test end-to-end in un VS Code vero (test-e2e/, MAAT_STUDIO_E2E=1): i messaggi da e verso il pannello.
// Senza la variabile è null e non cambia niente.
const E2E = process.env.MAAT_STUDIO_E2E === '1' ? { posted: [], received: [] } : null;

// ---------------- progetti ----------------
async function projectList() {
  const saved = ctx.globalState.get(PROJECTS_KEY, []);
  const fromWs = [];
  for (const f of vscode.workspace.workspaceFolders || []) {
    const top = await G.isRepo(f.uri.fsPath);
    if (top) fromWs.push(top);
  }
  const all = [], seen = new Set();
  for (const p of [...saved, ...fromWs]) {
    let main = p;
    try { main = await A.mainWorktree(p); } catch { continue; }
    const k = path.normalize(main).toLowerCase();
    if (!seen.has(k)) { seen.add(k); all.push(path.normalize(main)); }
  }
  return all;
}

async function addProject() {
  const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: L('Aggiungi a Maat Studio'), title: L('Cartella di un repository git') });
  if (!pick || !pick.length) return;
  const top = await G.isRepo(pick[0].fsPath);
  if (!top) { vscode.window.showErrorMessage(L('Questa cartella non è un repository git.')); return; }
  const main = await A.mainWorktree(top);
  const list = ctx.globalState.get(PROJECTS_KEY, []);
  if (!list.some(p => path.normalize(p).toLowerCase() === path.normalize(main).toLowerCase())) list.push(main);
  await ctx.globalState.update(PROJECTS_KEY, list);
  await refresh({ simulate: true, select: { project: path.normalize(main) } });
}

async function removeProject(repo) {
  const list = ctx.globalState.get(PROJECTS_KEY, []).filter(p => path.normalize(p).toLowerCase() !== path.normalize(repo).toLowerCase());
  await ctx.globalState.update(PROJECTS_KEY, list);
  await refresh({ simulate: true });
}

// Due task cominciano a modificare lo stesso file: si avvisa subito, non quando si arriva alle unioni.
// Le sovrapposizioni solo «previste» dal piano non contano; ognuna si segnala una volta.
async function warnOverlaps(p) {
  const real = (p.links || []).filter(l => l.kind === 'overlap' && !l.planned);
  const key = l => [l.a, l.b].sort().join('|') + ':' + [...(l.real || l.files)].sort().join(',');
  const seen = seenOverlaps.get(p.repo);
  seenOverlaps.set(p.repo, new Set(real.map(key)));
  if (!seen || firstRefresh) return; // al primo giro si prende nota di quelle che ci sono già
  if (!vscode.workspace.getConfiguration('maatStudio').get('notifications', true)) return;
  for (const l of real.filter(x => !seen.has(key(x)))) {
    const a = p.tasks.find(t => t.id === l.a), b = p.tasks.find(t => t.id === l.b);
    if (!a || !b) continue;
    const [older, newer] = (a.created || 0) <= (b.created || 0) ? [a, b] : [b, a];
    const fl = l.real || l.files;
    // files va anche nel messaggio per Claude (in italiano); filesUi è la versione per l'avviso
    const files = fl.length > 3 ? `${fl.slice(0, 3).join(', ')} e altri ${fl.length - 3}` : fl.join(', ');
    const filesUi = fl.length > 3 ? L('{0} e altri {1}', fl.slice(0, 3).join(', '), fl.length - 3) : fl.join(', ');
    const B_QUEUE = L('Metti in fila'), B_TELL = byEng(null, L('Avvisa Claude')), B_MERGES = L('Vedi le unioni');
    vscode.window.showWarningMessage(L('«{0}» e «{1}» modificano lo stesso file: {2}.', older.title, newer.title, filesUi), B_QUEUE, B_TELL, B_MERGES).then(async b2 => {
      try {
        if (b2 === B_QUEUE) {
          await A.setWaiting(p.repo, newer.id, older.id);
          post({ type: 'toast', text: L('«{0}» si unirà dopo «{1}»', newer.title, older.title) });
          await refresh({ simulate: true });
        } else if (b2 === B_TELL) {
          const term = alive(newer.id);
          if (!term) { vscode.window.showInformationMessage(byEng(newer, L('La sessione di «{0}» è chiusa: riprendila per avvisare Claude.', newer.title))); return; }
          const note = `Nota da Maat Studio: anche la task «${older.title}» (ramo ${older.branch}) sta modificando ${files}. Tieni le modifiche a questi file piccole e mirate, così l'unione resta semplice.`;
          const cp0 = await TLH.checkpointBefore(newer, 'say', note); // il punto del turno, prima dell'invio
          if (cp0 === false || (cp0 && cp0.outcome === 'failed')) return; // MAAT-03: un esito «failed» non vale come punto
          sayLine(term, note); TLH.noteSent(newer, note); watchDelivery(newer.id, newer.worktree, newer.title, newer.engine || currentEngine()); // inviato dal pannello: il punto c'è già
          await S.logEvent(p.repo, { type: 'answer', task: newer.id, title: newer.title, ...LE('Avvisato: file in comune con «{0}»', older.title) });
        } else if (b2 === B_MERGES) await refresh({ select: { project: p.repo, view: 'merge' } });
      } catch (e) { vscode.window.showErrorMessage(e.message); }
    });
  }
}

// Controllo dell'ambiente: Maat, git, claude, comando dei test. Solo letture.
async function envChecks(p) {
  const id = currentEngine(), en = N.engine(id);
  const maat = maatFor(p.repo);
  const committed = maat.scope === 'project' ? await E.maatCommitted(p.repo, p.base, G.git) : undefined;
  const cp = agentExe();
  if (!AU[id].c && E.claudeFound(cp) !== false && Date.now() - AU[id].unk > 5 * 60000) refreshAuth(id);
  const engine = { id, label: en.label, maatMin: en.maatMin, install: N.installCopy(id, E.MAAT_SOURCE, !!maatConflict(id)) };
  return E.checks({ maat, maatCommitted: committed, git: await E.gitVersion(), claude: { path: cp, found: E.claudeFound(cp) }, auth: AU[id].c, testCommand: p.testCommand, testsDetected: p.testCommand ? null : testsDetected(p.repo), engine });
}
// Cosa il riconoscimento dei test trova nel progetto (anche nelle sottocartelle), per la voce «Nessun comando per i test».
function testsDetected(repo) {
  const cands = DT.scanCached(repo), dec = DT.decide(cands);
  return { mode: dec.mode, count: cands.length, picks: dec.picks.map(c => ({ command: c.command, why: c.why, dir: c.dir, confidence: c.confidence })) };
}
// «Sistema tutto automaticamente» (lib/autofix-host.js): le funzioni che usa sono quelle di questo file.
const AFX = AFH.create({ vscode, post, refresh, findProject, setupAll, runClaude, agentExe, currentEngine, claudeWorks, setTestCommand, maatConflict, log: s => out.appendLine(s), showOutput: () => out.show(true) });

// Il motore delle sessioni: Claude Code (predefinito) o Codex, dall'impostazione maatStudio.engine.
// Il motore scelto (impostazione) e quello effettivo: se lo scelto non è pronto e l'altro sì, si usa l'altro.
// READY: true pronto · false sicuramente no (programma assente o senza accesso) · null non ancora saputo.
const READY = { claude: null, codex: null };
function chosenEngine() { return vscode.workspace.getConfiguration('maatStudio').get('engine', 'claude') === 'codex' ? 'codex' : 'claude'; }
function currentEngine() {
  const set = chosenEngine(), other = set === 'claude' ? 'codex' : 'claude';
  return READY[set] === false && READY[other] === true ? other : set;
}
const engLabel = id => N.engine(id).label;
// I testi scritti per Claude, per una task o una bozza di Codex (x: la task o la bozza; null: il motore delle task nuove).
// Il testo fra «…» resta com'è: lì ci sono i titoli e le parole scritte da te (anche «Integra le API di Claude»).
const swapClaude = s => String(s).split(/(«[^»]*»)/).map((p, i) => (i % 2 ? p : p.replace(/\bClaude\b(?! Code)/g, 'Codex'))).join('');
const byEng = (x, s) => (((x && x.engine) || currentEngine()) === 'codex' ? swapClaude(s) : s);
// Una task o una bozza si riprende solo con il suo motore: se ora non è pronto lo dice e offre di configurarlo.
async function engineGate(id, what, repo) {
  if (READY[id] !== false) return true;
  const go = await vscode.window.showWarningMessage(L('{0} è nata con {1}, che ora non è pronto (manca il programma o l\'accesso).', what, engLabel(id)), { modal: true, detail: L('Una sessione di {0} non si riprende con un altro motore. Configuralo di nuovo e riprova.', engLabel(id)) }, L('Configura {0}', engLabel(id)));
  if (go) await setupAll(repo, id);
  return false;
}
function agentExe(id = currentEngine()) { return id === 'codex' ? codexExecutable() : claudeExecutable(); }
function onPath(names) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) for (const n of names) { if (dir && fs.existsSync(path.join(dir, n))) return path.join(dir, n); }
  return null;
}
// Installati a mano dal terminale: il PATH di VS Code è quello di quando è partito, quindi si guardano anche le cartelle
// dove li mettono gli installatori più comuni (installer nativo, npm, Homebrew, bun, volta).
function knownCliDirs() {
  if (process.env.MAAT_STUDIO_NO_PATH_PROBE) return [];
  const h = require('os').homedir();
  if (process.platform === 'win32') return [path.join(h, '.local', 'bin'), path.join(process.env.APPDATA || path.join(h, 'AppData', 'Roaming'), 'npm'), path.join(h, '.bun', 'bin'), path.join(h, 'AppData', 'Local', 'Volta', 'bin')];
  return [path.join(h, '.local', 'bin'), path.join(h, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', path.join(h, '.npm-global', 'bin'), path.join(h, '.bun', 'bin'), path.join(h, '.volta', 'bin')];
}
function findCli(names) {
  const p = onPath(names);
  if (p) return p;
  for (const d of knownCliDirs()) for (const n of names) { const f = path.join(d, n); if (fs.existsSync(f)) return f; }
  return null;
}
function codexExecutable() {
  const cfg = vscode.workspace.getConfiguration('maatStudio').get('codexPath');
  if (cfg) return cfg;
  const ext = vscode.extensions.getExtension('openai.chatgpt');
  const extDir = process.env.MAAT_STUDIO_VSCODE_EXT_DIR || path.join(require('os').homedir(), '.vscode', 'extensions');
  const own = (ext && N.bundledBinary('codex', path.dirname(ext.extensionPath))) || N.bundledBinary('codex', extDir);
  if (own) return own;
  if (process.platform === 'win32') return findCli(['codex.exe', 'codex.cmd']) || 'codex.exe';
  return findCli(['codex']) || 'codex';
}
// Maat per un progetto: per Claude Code dal suo elenco dei plugin; per Codex da «codex plugin list», letto in background.
let codexMaat = null, codexMaatAsking = false;
// Un marketplace «maat» di Claude Code che punta altrove (copia locale, altro repository): '' se non c'è o è quello giusto.
function maatConflict(id) { if (id !== 'claude') return ''; const m = E.maatMarketplace(); return m && !m.ours ? (m.where || m.kind || '?') : ''; }
function maatFor(repo, id = currentEngine()) {
  if (id !== 'codex') return E.maatFor(repo);
  if (!codexMaat) refreshCodexMaat();
  return codexMaat || {};
}
function refreshCodexMaat() {
  if (codexMaatAsking) return Promise.resolve();
  codexMaatAsking = true;
  return runClaude(codexExecutable(), N.listArgs(), 30000).then(r => {
    codexMaatAsking = false;
    const was = JSON.stringify(codexMaat);
    codexMaat = r.ok ? N.parseMaatList(r.out) : {};
    if (JSON.stringify(codexMaat) !== was) refresh();
  }, () => { codexMaatAsking = false; });
}

// ---------------- Claude nei terminali ----------------
function claudeExecutable() {
  const cfg = vscode.workspace.getConfiguration('maatStudio').get('claudePath');
  if (cfg) return cfg;
  const ext = vscode.extensions.getExtension('anthropic.claude-code');
  if (ext) {
    for (const name of ['claude.exe', 'claude']) {
      const p = path.join(ext.extensionPath, 'resources', 'native-binary', name);
      if (fs.existsSync(p)) return p;
    }
  }
  // Appena installata, l'estensione Claude Code non risulta finché la finestra non si ricarica: la cerco sul disco.
  const own = installedClaudeBinary();
  if (own) return own;
  return findCli(process.platform === 'win32' ? ['claude.exe'] : ['claude']) || (process.platform === 'win32' ? 'claude.exe' : 'claude');
}
function installedClaudeBinary() {
  const dir = process.env.MAAT_STUDIO_VSCODE_EXT_DIR || path.join(require('os').homedir(), '.vscode', 'extensions');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.startsWith('anthropic.claude-code-')).sort().reverse(); } catch { return null; }
  for (const n of names) for (const b of ['claude.exe', 'claude']) { const p = path.join(dir, n, 'resources', 'native-binary', b); if (fs.existsSync(p)) return p; }
  return null;
}

// Comandi non interattivi di claude (accesso, plugin): mai una sessione.
function runClaude(exe, args, timeout = 180000) {
  return new Promise(resolve => {
    // proc.execFile: un .cmd/.bat (codex.cmd di npm) passa da cmd.exe con gli argomenti protetti, il resto come prima
    require('./lib/proc').execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
    });
  });
}
async function authStatus(exe, id = currentEngine()) {
  return N.parseAuth(id, await runClaude(exe, N.authArgs(id), 30000));
}
// L'accesso di ciascun motore: c = ultima risposta capita, unk = quando l'ultima non si capiva (non si riprova a ogni giro).
const AU = { claude: { c: null, asking: false, unk: 0 }, codex: { c: null, asking: false, unk: 0 } };
const resetAuth = () => { for (const k of Object.keys(AU)) AU[k] = { c: null, asking: false, unk: 0 }; };
function refreshAuth(id = currentEngine()) {
  const A0 = AU[id];
  if (A0.asking) return;
  A0.asking = true;
  const unknown = () => { A0.asking = false; const first = !A0.unk; A0.unk = Date.now(); if (first) refresh(); };
  authStatus(agentExe(id), id).then(a => {
    if (!a.known) return unknown();
    A0.asking = false; A0.unk = 0;
    const was = JSON.stringify(A0.c); A0.c = a; if (JSON.stringify(A0.c) !== was) refresh();
  }, unknown);
}

function openTerminal(key, name, cwd, args, env = {}, exe = agentExe(), o = {}) {
  // gli agganci dell'agente scrivono in .maat/ del worktree: se lì c'è un collegamento verso fuori, l'agente non parte
  if (cwd) { try { S.checkMetaDirs(cwd); } catch (e) { if (e.code === 'EUNSAFEMETA') throw new A.UserError(e.message); throw e; } }
  // un .cmd (codex.cmd di npm) partirebbe da cmd.exe: un testo libero negli argomenti potrebbe aggiungere comandi
  // (lib/proc.js, terminalPlan). Si avvia node con lo script del .cmd; se non si può, i testi pericolosi non passano.
  if (PR.isBatch(exe)) {
    const direct = PR.terminalPlan(exe, args, { findNode: () => onPath(['node.exe']) });
    if (direct) { exe = direct.exe; args = direct.args; }
    else if (args.some(PR.unsafeForCmd) && !args.some(a => /[\r\n\0]/.test(String(a)))) {
      // un .cmd scritto a mano o di un altro installatore: cmd.exe con la riga costruita da lib/proc.js (ogni argomento
      // fra virgolette e i caratteri speciali con ^, come per execFile); una stringa come shellArgs passa così com'è
      const line = PR.cmdArgs(exe, args);
      exe = process.env.ComSpec || 'cmd.exe'; args = line.join(' ');
    } else if (args.some(PR.unsafeForCmd)) throw new A.UserError(L('{0} è un file .cmd: il testo del messaggio contiene caratteri (" % ! ^ & | < >) che cmd.exe eseguirebbe. Imposta maatStudio.claudePath o maatStudio.codexPath sul programma .exe (o sul .cmd di npm), oppure togli quei caratteri.', path.basename(exe)));
  }
  const term = vscode.window.createTerminal({
    name, cwd, shellPath: exe, shellArgs: args,
    env: { MAAT_STUDIO_TASK: key, ...env }, iconPath: new vscode.ThemeIcon('hubot', o.color ? new vscode.ThemeColor(o.color) : undefined), isTransient: !!o.hide, hideFromUser: !!o.hide,
    ...(o.color ? { color: new vscode.ThemeColor(o.color) } : {}), // il colore della task, come nel pannello e nell'editor
  });
  terminals.set(key, term);
  if (!o.hide) term.show(!!o.keepFocus); // keepFocus: un avvio che arriva da solo o dopo secondi non prende la tastiera
  // gli argomenti accorciati: la richiesta o il messaggio interi (che possono contenere dati incollati) non vanno nel registro
  const brief = a => { const s = String(a).replace(/\s+/g, ' '); return s.length > 60 ? `${s.slice(0, 57)}… (${s.length})` : s; };
  out.appendLine(`[${new Date().toLocaleTimeString()}] ${name}: ${path.basename(exe)} ${(Array.isArray(args) ? args : [args]).map(brief).join(' ')} in ${cwd}`);
  return term;
}

function alive(key) { const t = terminals.get(key); return t && t.exitStatus === undefined ? t : null; }
// Una riga per l'agente: il testo, poi Invio a parte. Con sendText(testo, true) testo e Invio arrivano insieme e Claude
// Code li prende per un incolla: la riga resta ferma nel campo («[Pasted text #1 +1 line]») e nessuno la invia.
const enterMs = () => { const v = Number(process.env.MAAT_STUDIO_ENTER_MS); return Number.isFinite(v) && v >= 0 ? v : 400; };
// I tasti per rispondere a una richiesta del terminale di Claude Code (media/panel/task.js askBox). Solo forme note:
// nient'altro arriva al terminale.
// engine: Codex approva con «y» (Yes, proceed) e rifiuta con Esc; Claude Code con «1» e Esc
// gli strumenti che possono chiedere qualcosa nel terminale: un permesso, oppure le domande a scelta e il piano da
// approvare (AskUserQuestion, ExitPlanMode: l'aggancio scatta prima del dialogo). Gli altri non passano dall'aggancio:
// costa un avvio di PowerShell o di sh a ogni chiamata
const PRE_MATCH = 'Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|Skill|AskUserQuestion|ExitPlanMode|mcp__.*';
function askKeys(arg, engine = 'claude') {
  if (arg === 'yes') return [engine === 'codex' ? 'y' : '1'];
  if (arg === 'no') return ['\x1b'];
  const q = /^q:(\d(?:,\d){0,3})$/.exec(arg);
  if (!q) return null;
  const k = q[1].split(',').map(n => String(Number(n) + 1));
  return k.length > 1 ? [...k, '\r'] : k;
}
// Una risposta a una richiesta del terminale (permesso, domande a scelta, piano) parte solo dopo averla verificata su
// quello che c'è ADESSO: prima si aggiorna lo stato dal disco (il pannello può avere qualche secondo, e intanto Claude può
// aver fatto un'altra richiesta, a cui i tasti arriverebbero), poi si controlla che la richiesta sia la stessa che
// vedevi (stessa ora), che il terminale sia lo stesso e che i tasti siano adatti a lei: scelte dentro le opzioni, nessuna
// scelta multipla (si fa nel terminale), «Sì» solo a un permesso o a un piano. Mai un'approvazione più larga di quella
// mostrata: «Sì» è il tasto 1 («Yes», solo questa volta), mai «non chiedere più». Se non torna: nessun tasto, lo si dice
// e si mostra il terminale. Limite: fra la verifica e i tasti resta una finestra di millisecondi.
function askCheck(ask, what, seen) {
  if (!ask || String(ask.at) !== String(seen || '')) return 'changed';
  if (what === 'yes' && (!['perm', 'plan'].includes(ask.kind) || ask.blind)) return 'bad';
  const q = /^q:(.+)$/.exec(what);
  if (q) {
    const qs = Array.isArray(ask.questions) ? ask.questions : [], idx = q[1].split(',').map(Number);
    if (ask.kind !== 'question' || idx.length !== qs.length || qs.some((x, i) => x.multi || !Array.isArray(x.options) || !(idx[i] < x.options.length))) return 'bad';
  }
  return '';
}
// L'identità di una richiesta: tipo, ora, e che cosa chiede (domande e opzioni, o il comando). Fra un tasto e l'altro di
// una risposta a più domande non cambia (Claude Code non chiama agganci finché lo strumento non finisce): se cambia, i
// tasti che restano andrebbero a un'altra richiesta.
const askSig = a => a ? JSON.stringify([a.kind, String(a.at), a.questions || null, a.cmd || '', a.text || '']) : '';
// session (facoltativo): l'id della sessione dell'agente, che deve restare lo stesso per tutta la risposta
async function answerAsk({ what, seen, engine, termKey, term, current, who, session = () => null }) {
  const keys = askKeys(what, engine);
  if (!keys) return false;
  await refresh();
  const now = alive(termKey);
  const ask0 = current();
  const why = now !== term ? 'closed' : askCheck(ask0, what, seen);
  if (why) {
    post({ type: 'toast', text: byEng(who, why === 'changed' ? L('La richiesta di Claude è cambiata o ha già avuto risposta: guarda quella nuova prima di rispondere.') : why === 'closed' ? L('Il terminale di questa richiesta non c\'è più: non ho premuto niente.') : L('Questa risposta non corrisponde alla richiesta che c\'è adesso nel terminale: non ho premuto niente. Rispondi nel terminale.')), ms: 7000 });
    if (now && why === 'bad') now.show();
    return false;
  }
  const sig = askSig(ask0), sid = session();
  for (let i = 0; i < keys.length; i++) {
    if (i) {
      // prima di ogni tasto dopo il primo: di nuovo dal disco, stesso terminale, stessa richiesta, stessa sessione.
      // Altrimenti ci si ferma: nessun tasto (né la conferma finale) a una richiesta che non hai visto.
      await new Promise(r => setTimeout(r, enterMs()));
      await refresh();
      const t2 = alive(termKey);
      const stop = t2 !== term || term.exitStatus !== undefined ? 'closed' : askSig(current()) !== sig || session() !== sid ? 'changed' : '';
      if (stop) {
        post({ type: 'toast', text: byEng(who, stop === 'closed' ? L('Il terminale si è chiuso mentre rispondevo: ho premuto {0} tasti su {1}. La risposta non è completa.', i, keys.length) : L('La richiesta è cambiata mentre rispondevo: ho premuto {0} tasti su {1} e mi sono fermato. Completa la risposta nel terminale, guardando che cosa chiede adesso.', i, keys.length)), ms: 12000 });
        if (t2) t2.show();
        return false;
      }
    }
    if (term.exitStatus !== undefined) return false;
    term.sendText(keys[i], false);
  }
  return true;
}
function sayLine(term, text) {
  term.sendText(text, false);
  setTimeout(() => { if (term.exitStatus === undefined) term.sendText('\r', false); }, enterMs());
}
// Dopo un invio a Claude Code: è partito? Appena Claude prende il messaggio scrive nel trascritto della sessione (la riga
// dell'utente, poi il lavoro). Se entro deliverMs non si muove niente, il messaggio è fermo nel terminale: lo si dice,
// con il motivo e le due uscite (Invia ora, Mostra il terminale), invece di lasciare il pannello «al lavoro». Codex e
// le configurazioni in cui il trascritto non si trova: nessun giudizio (meglio nessun avviso che uno falso).
const deliverMs = () => { const v = Number(process.env.MAAT_STUDIO_DELIVER_MS); return Number.isFinite(v) && v > 0 ? v : 15000; };
// Il trascritto della sessione di una task o di una bozza, come l'ha annotato il suo aggancio SessionStart (null se no):
// solo quello, non le altre sessioni della cartella (nella cartella principale ci sono anche le tue).
function sessionTranscript(key, cwd) {
  try {
    const k = String(key), base = k.startsWith('d:') ? S.draftWorkDir(cwd, k.slice(2)) : cwd;
    const s = JSON.parse(fs.readFileSync(path.join(base, '.maat', 'studio', 'session.json'), 'utf8'));
    const f = s && typeof s.transcript_path === 'string' ? s.transcript_path : null;
    return f && fs.existsSync(f) ? f : null;
  } catch { return null; }
}
function watchDelivery(key, cwd, title, engine = 'claude') {
  if (!cwd) return;
  const who = engLabel(engine);
  // Claude Code: la cartella dei trascritti; Codex: il file della sessione della task o della bozza (scrive appena
  // accetta il messaggio). Senza la sessione certa non si giudica: meglio nessun avviso che uno falso.
  let dir = null;
  if (engine === 'claude') { try { dir = SE.sessionDir(cwd); } catch { /* nessuna cartella */ } if (!dir || !fs.existsSync(dir)) return; }
  else if (engine !== 'codex') return;
  const codexFile = () => { try { const store = String(key).startsWith('d:') ? path.join(S.draftWorkDir(cwd, String(key).slice(2)), 'codex-session.json') : CX.taskStore(cwd); const s = CX.findSession(cwd, { store }); return s && s.file; } catch { return null; } };
  const since = Date.now();
  setTimeout(() => {
    const term = alive(key); if (!term) return; // chiuso: lo dice già il pannello
    let moved = false;
    if (engine === 'codex') { const f = codexFile(); if (!f) return; try { moved = fs.statSync(f).mtimeMs >= since - 1000; } catch { return; } }
    else {
      // Claude Code: il trascritto che si muove non basta (2.1.35x lo riscrive anche per le notifiche automatiche e le
      // righe di servizio). Se il trascritto della sessione si legge, conta solo un tuo messaggio preso dopo l'invio
      // (sessions.js userAt, come il pannello); se non si legge, vale ancora il file che si muove (non verificabile:
      // meglio nessun avviso che uno falso).
      let files;
      const known = sessionTranscript(key, cwd);
      try { files = known ? [known] : fs.readdirSync(dir).filter(n => n.endsWith('.jsonl')).map(n => path.join(dir, n)).filter(f => fs.statSync(f).mtimeMs >= since - 1000); } catch { return; }
      let anyMoved = false, verdict = null;
      for (const f of files) {
        try { if (fs.statSync(f).mtimeMs >= since - 1000) anyMoved = true; } catch { continue; }
        let L = null; try { L = SE.read(cwd, { file: f }); } catch { /* illeggibile */ }
        if (!L || L.format === 'unknown') continue;
        if ((L.userAt || 0) >= since - 1000) { verdict = true; break; }
        verdict = false;
      }
      moved = verdict === true || (verdict === null && anyMoved);
    }
    if (moved) return;
    out.appendLine(L('Messaggio non partito per «{0}»: dopo {1} s {2} non ha cominciato (nessuna scrittura nella sessione).', title, Math.round(deliverMs() / 1000), who));
    const B_SEND = L('Invia ora'), B_SHOW = L('Mostra il terminale');
    post({ type: 'toast', text: L('«{0}»: il messaggio è fermo nel terminale, {1} non l\'ha ricevuto.', title, who), ms: 9000 });
    Promise.resolve(vscode.window.showWarningMessage(L('«{0}»: il messaggio non è partito. {1} non ha cominciato a lavorare: la riga è rimasta nel terminale in attesa di Invio (oppure aspetta una conferma lì).', title, who), B_SEND, B_SHOW)).then(b => {
      const t2 = alive(key); if (!t2) return;
      if (b === B_SEND) { t2.sendText('\r', false); watchDelivery(key, cwd, title, engine); }
      else if (b === B_SHOW) t2.show();
    }, () => {});
  }, deliverMs());
}

// say: un primo messaggio per la sessione ripresa (per esempio le risposte scritte mentre era chiusa).
// settle (facoltativo): chiamata con il terminale a cui è arrivato say, o null se say non è arrivato (motore non pronto,
// scelta della sessione di Codex annullata o «Nuova sessione», un terminale aperto nel frattempo). Vedi deliverToAgent.
// Restituisce (una promessa di) il terminale, o null. Il punto di ripristino del turno si salva PRIMA di aprire il
// terminale: l'agente non tocca i file finché il punto non c'è. Due avvii ravvicinati della stessa task: uno solo.
const launching = new Map();
function launchClaude(t, o = {}) {
  const old = alive(t.id);
  if (old) { old.show(); if (o.settle) o.settle(null); return Promise.resolve(old); }
  if (launching.has(t.id)) { if (o.settle) o.settle(null); return launching.get(t.id); }
  const p = launchClaudeNow(t, o).finally(() => { if (launching.get(t.id) === p) launching.delete(t.id); });
  launching.set(t.id, p);
  return p;
}
// focus: il terminale l'ha chiesto l'utente e prende la tastiera; gli altri avvii (da soli o secondi dopo un clic) no
// auto: ripresa partita da sola (dopo un riavvio): nessuna finestra che aspetta una risposta; un ostacolo la salta
// cpAuto: la riga è una richiesta automatica (deliverToAgent auto): il punto si ritenta senza finestre e, se non c'è,
// nessuna ripresa con la riga (cpHeld dice perché). noCp: «Continua senza punto», la scelta esplicita: nessun punto.
async function launchClaudeNow(t, { resume = false, say = null, settle = null, focus = false, auto = false, cpAuto = false, noCp = false } = {}) {
  if (t.engine && READY[t.engine] === false && auto) { out.appendLine(L('Ripresa di «{0}» non riuscita: {1}', t.title, L('il motore non è pronto'))); if (settle) settle(null); return null; }
  if (t.engine && READY[t.engine] === false) { engineGate(t.engine, `«${t.title}»`, t.worktree || ''); if (settle) settle(null); return null; }
  // ogni task resta con il motore con cui è nata: una sessione di Claude non si riprende con Codex, né il contrario
  const id = t.engine || (resume ? 'claude' : currentEngine());
  // una task di Claude mai partita (primo avvio annullato, o fallito prima del terminale): non c'è una conversazione da
  // riprendere («--continue» uscirebbe con «No conversation found»): parte da capo, con la sua richiesta
  if (resume && id === 'claude' && claudeNeverStarted(t)) { resume = false; say = null; if (settle) { settle(null); settle = null; } }
  // la conversazione registrata non c'è (il primo avvio si è chiuso prima di partire, o il trascritto è stato
  // cancellato): «--resume» uscirebbe con «No conversation found» e la task tornerebbe «chiusa · Riprendi», all'infinito.
  // Lo si dice e si propone una sessione nuova (con un messaggio da consegnare lo fa già deliverToAgent).
  if (resume && auto && id === 'claude' && claudeSessionGone(t)) { out.appendLine(L('Ripresa di «{0}» non riuscita: {1}', t.title, L('la conversazione non si trova più'))); if (settle) settle(null); return null; }
  if (resume && !say && id === 'claude' && claudeSessionGone(t)) {
    const B_NEW = L('Nuova sessione');
    const b = await vscode.window.showWarningMessage(L('La conversazione di Claude Code di «{0}» non si trova più: forse il primo avvio si è chiuso prima di partire. Non si può riprendere. Avvio una sessione nuova con la richiesta della task? Il lavoro nel worktree resta.', t.title), { modal: true }, B_NEW);
    if (b !== B_NEW) { if (settle) settle(null); return null; }
    resume = false;
  }
  // l'agente è già aperto in un'altra finestra di VS Code: una seconda sessione sulla stessa cartella e la stessa
  // conversazione si pesterebbero i piedi. Si dice dove lavora, non si apre niente.
  if (t.worktree && !alive(t.id) && await CP.agentElsewhere(t.worktree, t.id)) {
    if (auto) { if (settle) settle(null); return null; }
    vscode.window.showWarningMessage(L('«{0}» è già aperta in un\'altra finestra di VS Code: continua da lì. Se quella finestra è chiusa da poco, riprova fra qualche secondo.', t.title), { modal: true });
    if (settle) settle(null); return null;
  }
  if (!t.engine) A.setEngine(t.worktree || t.repo || '', t.id, id).catch(() => {});
  // Claude Code: la sessione della task la sceglie Maat Studio all'avvio e la ricorda, così «Riprendi» riapre quella
  // giusta anche se nella cartella ce ne sono altre (task vecchie senza: l'aggancio SessionStart, poi l'ultima).
  let sid = null;
  if (id === 'claude') {
    if (resume) sid = t.sessionId || null;
    else sid = crypto.randomUUID(); // registrata solo quando il terminale parte: un avvio annullato non lascia una sessione che non c'è
  }
  // Codex: la sessione della task è la prima che nasce nel worktree dopo l'avvio (lib/codex.js); se non è certa, si
  // chiede quale riprendere invece di aprirne una a caso
  let cxId = null;
  if (id === 'codex' && resume) {
    const store = t.worktree ? CX.taskStore(t.worktree) : null;
    cxId = store ? codexResumeId(t.worktree, { store }) : null;
    if (!cxId) {
      chooseCodexSession(`«${t.title}»`, t.worktree, { store }, { resume: s => launchClaude(t, { resume: true, say, settle, focus, cpAuto, noCp }), fresh: () => { if (settle) settle(null); return launchClaude(t, { focus }); }, cancel: () => { if (settle) settle(null); } });
      return null;
    }
  }
  // un turno che parte (avvio, o ripresa con un messaggio): il segno prima del punto, così un ritorno a un punto (anche
  // da un'altra finestra) non riscrive i file finché lo stato non dice che il turno è finito (lib/checkpoints.js)
  let turn = !!t.worktree && (!resume || !!say);
  if (turn) await CP.markAgent(t.worktree, t.id, true, { turn });
  const unmark = () => { if (turn && !alive(t.id)) CP.markAgent(t.worktree, t.id, false); };
  // punto di ripristino del turno; non riuscito e «Annulla»: nessun turno (né terminale né ripresa)
  // MAAT-03: un avvio partito da solo (auto, cpAuto) non apre finestre e ritenta; un esito «failed» non vale come punto.
  // Ripresa dopo il riavvio: la sessione si riapre SENZA la riga «continua» (riaperta e basta l'agente non cambia
  // niente) e un avviso non modale offre «Riprova» / «Continua senza punto». Una richiesta automatica: non parte.
  let held = null;
  if (t.worktree && !noCp) {
    const cp = await TLH.checkpointBefore(t, resume ? 'resume' : 'start', say || (resume ? '' : t.title), auto || cpAuto ? { auto: true } : {});
    if (cp === false) { unmark(); if (settle) settle(null); return null; }
    if (cp && cp.outcome === 'failed' && turn) {
      if (auto && resume && say) { held = { line: say, error: cp.error }; say = null; unmark(); turn = false; }
      else { unmark(); cpHeld.set(t.id, { line: say || '', error: cp.error, at: Date.now() }); if (settle) settle(null); return null; }
    }
  } else if (t.worktree && turn) out.appendLine(L('«{0}»: turno senza punto di ripristino, per tua scelta.', t.title));
  const again = alive(t.id); // aperto nel frattempo (per esempio dall'elenco dei terminali)
  if (again) { if (turn) CP.markAgent(t.worktree, t.id, true); again.show(!focus); if (settle) settle(null); return again; }
  if (id === 'codex' && !resume && t.worktree) CX.markStart(CX.taskStore(t.worktree));
  const args = resume ? N.resumeArgs(id, say, id === 'codex' ? cxId : sid) : [...(sid ? ['--session-id', sid] : []), ...N.taskArgs(id, A.claudeArgs(t))];
  // Agganci (interfaccia pubblica di Claude Code, invece dei dettagli interni): per ogni task con Claude, all'avvio
  // il percorso esatto del trascritto e, dopo ogni strumento, l'ora e lo strumento. In modalità nativa anche lo stato:
  // fine turno e messaggio nuovo. Codex, solo in modalità nativa: «notify» a fine turno.
  const native = t.mode === 'free';
  let nat = null;
  if (t.worktree && (id === 'claude' || native)) { try { nat = nativeHooks({ native }); } catch (e) { out.appendLine(L('Agganci per lo stato non scritti: {0}', e.message)); } }
  const pre = !nat ? [] : id === 'codex' ? ['-c', `notify=${JSON.stringify(nat.notify)}`] : ['--settings', nat.settings];
  let term;
  try { term = openTerminal(t.id, `${t.mode === 'free' ? N.engine(id).short : 'Maat'} · ${t.title}${id !== currentEngine() ? ` (${N.engine(id).label})` : ''}`, t.worktree, [...pre, ...args], nat ? { MAAT_STUDIO_WT: t.worktree } : {}, agentExe(id), { color: TC.taskColor(t.id).ansi, keepFocus: !focus }); }
  catch (e) { unmark(); throw e; } // nessun terminale: nessun turno; l'errore arriva a chi ha chiamato (anche a deliverToAgent)
  // il messaggio d'avvio (titolo, o la riga di una ripresa) parte con il terminale: il suo punto è già salvato
  if (id === 'claude' && t.worktree && (!resume || say)) TLH.noteSent({ ...t, engine: 'claude', sessionId: sid || t.sessionId }, resume ? say : A.claudeArgs(t)[0]);
  agentExits.delete(t.id);
  if (!resume || say) launchedAt.set(t.id, Date.now()); // per accorgersi di una sessione che non parte (startWatch)
  if (id === 'claude' && !resume && sid) await A.setSession(t.worktree || t.repo || '', t.id, sid).catch(e => out.appendLine(e.message));
  // il segno «agente aperto» per le altre finestre: un ritorno a un punto non parte mentre lavora (lib/checkpoints.js)
  if (t.worktree) { agentMarks.set(t.id, t.worktree); CP.markAgent(t.worktree, t.id, true, { turn }); }
  if (held) holdForCheckpoint(t, held.line, held.error, { resumed: true });
  if (settle) settle(say && resume ? term : null);
  return term;
}
// MAAT-03: una richiesta automatica che farebbe cambiare il codice all'agente, ferma perché il punto di ripristino del
// turno non si è salvato (dopo i ritentativi). Mai una finestra modale: un avviso con «Riprova» (di nuovo il punto,
// poi la riga) e «Continua senza punto» (la scelta esplicita di sempre). cpHeld: il motivo, per chi chiama
// deliverToAgent (non «sessione chiusa»). after: che cosa fare quando la riga arriva da uno dei due pulsanti.
const cpHeld = new Map(); // task → { line, error, at, resumed }
function holdForCheckpoint(t, line, error, { resumed = false, after = null } = {}) {
  const why = (error && error.message) || String(error || '');
  cpHeld.set(t.id, { line, error, at: Date.now(), resumed });
  const B_RETRY = L('Riprova'), B_GO = L('Continua senza punto');
  const msg = resumed
    ? L('«{0}»: sessione riaperta dopo il riavvio, ma senza «continua»: il punto di ripristino non si è salvato ({1}). L\'agente aspetta: senza il punto, quello che cambierebbe non si potrebbe annullare.', t.title, why)
    : L('«{0}»: richiesta automatica non inviata all\'agente, perché il punto di ripristino non si è salvato ({1}). Senza il punto, quello che cambierebbe non si potrebbe annullare.', t.title, why);
  out.appendLine(msg);
  post({ type: 'toast', text: resumed ? L('«{0}»: riaperta senza «continua» (punto di ripristino non salvato)', t.title) : L('«{0}»: richiesta non inviata, punto di ripristino non salvato', t.title), ms: 9000 });
  const pr = findTask(t.repo, t.id).p;
  if (pr) S.logEvent(pr.repo, { type: 'checkpoint', task: t.id, title: t.title, ...LE('Punto di ripristino non salvato: richiesta automatica ferma ({0})', why) }).catch(() => {});
  Promise.resolve(vscode.window.showWarningMessage(msg, B_RETRY, B_GO)).then(async b => {
    if (b !== B_RETRY && b !== B_GO) return;
    const how = await deliverToAgent(t, line, b === B_RETRY ? { auto: true, after } : { noCp: true });
    if (how && after) await after(how);
    else if (how) await refresh();
  }).catch(showError);
}
const agentMarks = new Map(); // task → worktree dei terminali di agenti aperti da questa finestra
// Una sessione avviata con un messaggio (nuova, o ripresa con una riga) che dopo NOTSTART_MS non ha scritto niente nel
// trascritto: di solito il terminale chiede qualcosa prima ancora che parta — «Do you trust the files in this folder?»
// alla prima apertura di una cartella nuova (ogni task ha la sua), l'approvazione dei server MCP del progetto, il login.
// Nessun aggancio arriva prima di quella risposta: lo si capisce dal silenzio, e il pannello lo dice con i pulsanti
// (core.js startBox) invece di mostrare «al lavoro».
const launchedAt = new Map(); // task o 'd:'+bozza → ora dell'avvio con un messaggio
const agentExits = new Map(); // task o 'd:'+bozza → { code, at, neverStarted }: l'ultimo terminale chiuso male
const NOTSTART_MS = Number(process.env.MAAT_STUDIO_NOTSTART_MS) || 25000;
// Un messaggio consegnato all'agente rimette la task al lavoro. Nativa: lo stato degli agganci; Maat Assurance: lo stato
// della skill. Se era «Fatta», torna a «Codice» con reopened: il registro di prima non basta più a dirla fatta (lib/model.js
// collectProject cerca un registro scritto dopo), così il Flusso mostra la rotella, i permessi e spegne «Unisci».
function backToWork(t, note) {
  if (!t || !t.worktree) return;
  const s = t.status || {};
  if (s.native) return A.writeStatus(t.worktree, { step: 'code', state: 'running', note, native: true });
  if (t.mode === 'free' && t.st !== 'done') return;
  const reopen = t.st === 'done' || s.step === 'done' || s.state === 'done' ? { step: 'code', reopened: Date.now() } : {};
  A.writeStatus(t.worktree, { ...s, state: 'running', note, questions: undefined, question: undefined, options: undefined, ...reopen });
}
function startWatch(x, key) {
  x.notStarted = 0;
  const at = launchedAt.get(key);
  if (!at) return;
  if (!x.alive) { launchedAt.delete(key); return; }
  const seen = Math.max((x.live && x.live.lastAt) || 0, (x.activity && x.activity.at) || 0);
  if (seen >= at - 2000) { launchedAt.delete(key); return; }
  const ms = Date.now() - at;
  if (ms < NOTSTART_MS) return;
  x.notStarted = Math.round(ms / 1000);
  x.doing = 'wait';
  x.now = L('Non è ancora partito: nel terminale chiede qualcosa');
  if (x.view) x.view = M.viewOf(x); // albero e barra di stato: «aspetta te», come il pannello
}

// Modalità delle nuove task: Claude Code nativo (predefinito) o Maat Assurance (piano, revisione, prova, registro).
function taskMode() { return vscode.workspace.getConfiguration('maatStudio').get('taskMode', 'native') === 'maat' ? 'change' : 'free'; }

// Agganci per le task native: a fine turno lo stato diventa «tocca a te», quando scrivi torna «al lavoro».
// Lo stato «fatta» (Segna fatta) non lo cancella la fine di un turno, solo un messaggio nuovo.
// Claude Code passa l'evento su stdin (secondo argomento «hook»: si legge); Codex aggiunge un argomento JSON e stdin
// non va letto, altrimenti lo script resterebbe ad aspettare.
const NATIVE_WAIT = 'Ha finito il turno: rivedi, chiedi altro o segna la task come fatta';
const CP_HOOK = path.join(__dirname, 'lib', 'cp-hook.js');
const psq = s => `'${String(s).replace(/'/g, "''")}'`; // fra apostrofi di PowerShell: niente si espande
// Gli script degli agganci li esegue Claude Code a ogni turno: stanno nella cartella privata dell'estensione (per utente),
// non in una cartella fissa della cartella temporanea condivisa (su Linux un altro utente avrebbe potuto crearla prima e
// cambiare gli script). Il nome porta la versione: due versioni aperte insieme (Stable e Insiders, o una finestra
// rimasta aperta dopo un aggiornamento) non si riscrivono gli script a vicenda. Scritti con un file temporaneo e un
// rename: un aggancio che parte mentre un'altra finestra li riscrive legge quello vecchio o quello nuovo, mai metà.
function hooksDir() {
  if (process.env.MAAT_STUDIO_NATIVE_DIR) return process.env.MAAT_STUDIO_NATIVE_DIR;
  if (ctx && ctx.globalStorageUri && ctx.globalStorageUri.fsPath) return path.join(ctx.globalStorageUri.fsPath, 'agganci');
  const os = require('os');
  let who = ''; try { who = os.userInfo().username; } catch { /* senza nome */ }
  return path.join(os.tmpdir(), `maat-studio-agganci-${String(who).replace(/[^\w.-]/g, '_') || 'utente'}`);
}
function writeAtomic(p, text, o = {}) {
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, text, o);
  fs.renameSync(tmp, p);
}
function nativeHooks({ native = true } = {}) {
  const dir = hooksDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ver = myVersion().replace(/[^\w.-]/g, '');
  let shell, cmd, notify;
  if (process.platform === 'win32') {
    const ps1 = path.join(dir, `stato-${ver}.ps1`);
    // Al riparo dai collegamenti (come lib/studio.js, guardMeta): .maat e .maat/studio devono essere cartelle vere
    // (niente junction né collegamenti, anche rotti), il file finale né collegamento né cartella; il temporaneo ha un
    // nome casuale e nasce nuovo (CreateNew: mai attraverso qualcosa che c'è già), poi rename. Un percorso non sicuro:
    // niente scritto, una riga su stderr, l'agente prosegue (exit 0). Limite: fra controllo e uso resta una finestra
    // minima (TOCTOU), per questo il controllo si ripete dopo New-Item e prima del rename.
    writeAtomic(ps1, [
      'param([string]$state, [string]$how)',
      '$wt = $env:MAAT_STUDIO_WT; if (-not $wt) { exit 0 }',
      'function Test-MaatLink($p) { try { return [bool]([System.IO.File]::GetAttributes($p) -band [System.IO.FileAttributes]::ReparsePoint) } catch { return $false } }',
      'function Stop-MaatUnsafe($p) { [Console]::Error.WriteLine("Maat Studio: non scrivo in " + $p + " (collegamento, junction o percorso non sicuro)"); exit 0 }',
      'function Assert-MaatDir($p) { if ((Test-MaatLink $p) -or [System.IO.File]::Exists($p)) { Stop-MaatUnsafe $p } }',
      'function Write-MaatFile($g, $text) {',
      '  if ((Test-MaatLink $g) -or [System.IO.Directory]::Exists($g)) { Stop-MaatUnsafe $g }',
      '  $t = $g + "." + [System.IO.Path]::GetRandomFileName() + ".tmp"; $b = (New-Object System.Text.UTF8Encoding($false)).GetBytes($text)',
      '  $fs = New-Object System.IO.FileStream($t, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write); try { $fs.Write($b, 0, $b.Length) } finally { $fs.Close() }',
      '  if ((Test-MaatLink $g) -or [System.IO.Directory]::Exists($g)) { Remove-Item -LiteralPath $t -Force; Stop-MaatUnsafe $g }',
      '  Move-Item -LiteralPath $t -Destination $g -Force',
      '}',
      '$m = Join-Path $wt ".maat"; Assert-MaatDir $m',
      'if ($state -eq "session" -or $state -eq "activity" -or $state -eq "prompt" -or $state -eq "ask" -or $state -eq "pre") {',
      // l'evento arriva in UTF-8: si leggono i byte (Console.In userebbe la codifica della console, 850 o 1252)
      '  $ms = New-Object System.IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($ms); $raw = (New-Object System.Text.UTF8Encoding($false)).GetString($ms.ToArray())',
      '  $s = Join-Path $m "studio"; Assert-MaatDir $s; New-Item -ItemType Directory -Force -Path $s | Out-Null; Assert-MaatDir $m; Assert-MaatDir $s',
      // pre: un file per strumento (pre/<id>.json), così un agente in background non sovrascrive quello che aspetta il
      // permesso; activity (PostToolUse) toglie il file dello strumento finito
      '  $id = ""; if ($raw -match \'"tool_use_id"\\s*:\\s*"([A-Za-z0-9_-]{1,100})"\') { $id = $Matches[1] }',
      '  if ($state -eq "pre") { if (-not $id) { exit 0 }; $p = Join-Path $s "pre"; Assert-MaatDir $p; New-Item -ItemType Directory -Force -Path $p | Out-Null; Assert-MaatDir $p; Write-MaatFile (Join-Path $p ($id + ".json")) $raw; exit 0 }',
      '  if ($state -eq "activity" -and $id) { $q0 = Join-Path (Join-Path $s "pre") ($id + ".json"); if ([System.IO.File]::Exists($q0) -and -not (Test-MaatLink $q0) -and -not (Test-MaatLink (Join-Path $s "pre"))) { Remove-Item -LiteralPath $q0 -Force -ErrorAction SilentlyContinue } }',
      '  if ($state -eq "session" -or $state -eq "prompt" -or $state -eq "ask") { $o = $raw; $g = Join-Path $s ($state + ".json") }',
      '  else { $tool = ""; try { $tool = [string](($raw | ConvertFrom-Json).tool_name) } catch {}; $o = \'{"at":\' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + \',"tool":"\' + ($tool -replace "[^\\w.:-]", "") + \'"}\'; $g = Join-Path $s "activity.json" }',
      '  Write-MaatFile $g $o',
      // il punto di ripristino del messaggio, prima che Claude lo legga (lib/cp-hook.js, con il programma di VS Code come node).
      // Sempre come file di script: con ELECTRON_RUN_AS_NODE=1 Code.exe esegue un file, ma «-e codice» esce con 1.
      `  if ($state -eq "prompt") { $env:ELECTRON_RUN_AS_NODE = "1"; try { & ${psq(process.execPath)} ${psq(CP_HOOK)} *> $null } catch {} }`,
      // all'avvio (non alla ripresa) la nota sulle domande, se la task la ha: Claude Code aggiunge l'uscita al contesto.
      // Mai attraverso un collegamento: porterebbe nel contesto dell'agente un file qualunque (una chiave, un segreto).
      '  $q = Join-Path $s "questions-note.md"; if ($state -eq "session" -and $raw -notmatch \'"source"\\s*:\\s*"resume"\' -and [System.IO.File]::Exists($q) -and -not (Test-MaatLink $q)) { $b = [System.IO.File]::ReadAllBytes($q); $w = [Console]::OpenStandardOutput(); $w.Write($b, 0, $b.Length); $w.Flush() }',
      '  exit 0',
      '}',
      'if ($how -eq "hook") { $null = [Console]::In.ReadToEnd() }',
      '$f = Join-Path $m "status.json"',
      'if ($state -eq "waiting" -and [System.IO.File]::Exists($f) -and -not (Test-MaatLink $f) -and ((Get-Content -Raw -LiteralPath $f) -match \'"state":\\s*"done"\')) { exit 0 }',
      'New-Item -ItemType Directory -Force -Path $m | Out-Null; Assert-MaatDir $m',
      `$note = if ($state -eq "waiting") { "${NATIVE_WAIT}" } else { "Al lavoro" }`,
      '$j = \'{"step":"code","state":"\' + $state + \'","note":"\' + $note + \'","native":true,"updated":"\' + (Get-Date).ToUniversalTime().ToString("o") + \'"}\'',
      'Write-MaatFile $f $j',
      '',
    ].join('\r\n'));
    shell = 'powershell';
    cmd = st => `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${psq(ps1)} ${st} hook`;
    notify = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, 'waiting'];
  } else {
    const sh = path.join(dir, `stato-${ver}.sh`);
    // Al riparo dai collegamenti, come la versione PowerShell: .maat e .maat/studio cartelle vere (né collegamenti, anche
    // rotti), il file finale né collegamento né cartella (mv vi metterebbe dentro il file); il temporaneo nasce con mktemp
    // (nome casuale, O_EXCL: mai attraverso qualcosa che c'è già), poi mv. Un hardlink sul file finale non tocca l'altro
    // file: mv sostituisce la voce, non riscrive il contenuto. Percorso non sicuro: niente scritto, stderr, exit 0.
    writeAtomic(sh, [
      '#!/bin/sh',
      '[ -n "$MAAT_STUDIO_WT" ] || exit 0',
      'no() { echo "Maat Studio: non scrivo in $1 (collegamento o percorso non sicuro)" >&2; exit 0; }',
      'dirok() { if [ -L "$1" ] || { [ -e "$1" ] && [ ! -d "$1" ]; }; then no "$1"; fi; }',
      'put() { if [ -L "$1" ] || [ -d "$1" ]; then no "$1"; fi; tf=$(mktemp "$1.XXXXXX") || exit 0',
      '  if cat > "$tf" && [ ! -L "$1" ] && [ ! -d "$1" ]; then mv -f "$tf" "$1"; else rm -f "$tf"; no "$1"; fi; }',
      'm="$MAAT_STUDIO_WT/.maat"; dirok "$m"',
      'if [ "$1" = session ] || [ "$1" = activity ] || [ "$1" = prompt ] || [ "$1" = ask ] || [ "$1" = pre ]; then',
      '  s="$m/studio"; dirok "$s"; mkdir -p "$s" || exit 0; dirok "$m"; dirok "$s"',
      // pre: un file per strumento (pre/<id>.json); activity (PostToolUse) toglie quello dello strumento finito
      '  if [ "$1" = pre ] || [ "$1" = activity ]; then raw=$(cat); id=$(printf %s "$raw" | grep -o \'"tool_use_id" *: *"[A-Za-z0-9_-]*"\' | sed -n \'1s/.*"\\([^"]*\\)"$/\\1/p\' | cut -c1-100); fi',
      '  if [ "$1" = pre ]; then [ -n "$id" ] || exit 0; p="$s/pre"; dirok "$p"; mkdir -p "$p" || exit 0; dirok "$p"; printf %s "$raw" | put "$p/$id.json"; exit 0; fi',
      '  if [ "$1" = activity ] && [ -n "$id" ] && [ -f "$s/pre/$id.json" ] && [ ! -L "$s/pre/$id.json" ] && [ ! -L "$s/pre" ]; then rm -f "$s/pre/$id.json"; fi',
      '  if [ "$1" = session ] || [ "$1" = prompt ] || [ "$1" = ask ]; then put "$s/$1.json"',
      // la nota mai attraverso un collegamento: porterebbe nel contesto dell'agente un file qualunque
      '    if [ "$1" = session ] && [ -f "$s/questions-note.md" ] && [ ! -L "$s/questions-note.md" ] && ! grep -q \'"source" *: *"resume"\' "$s/session.json"; then cat "$s/questions-note.md"; fi',
      // il punto di ripristino del messaggio, prima che Claude lo legga (lib/cp-hook.js, con il programma di VS Code come node).
      // Sempre come file di script, mai con -e: con ELECTRON_RUN_AS_NODE=1 l'eseguibile di VS Code esegue un file, «-e» no.
      `    if [ "$1" = prompt ]; then ELECTRON_RUN_AS_NODE=1 ${SHQ.quote(process.execPath, 'linux')} ${SHQ.quote(CP_HOOK, 'linux')} </dev/null >/dev/null 2>&1; fi`,
      '  else t=$(printf %s "$raw" | grep -o \'"tool_name" *: *"[A-Za-z0-9_.:-]*"\' | sed -n \'1s/.*"\\([^"]*\\)"$/\\1/p\'); printf \'{"at":%s000,"tool":"%s"}\\n\' "$(date +%s)" "$t" | put "$s/activity.json"; fi',
      '  exit 0',
      'fi',
      'if [ "$2" = hook ]; then cat > /dev/null; fi',
      'f="$m/status.json"',
      'if [ "$1" = waiting ] && [ ! -L "$f" ] && grep -q \'"state": *"done"\' "$f" 2>/dev/null; then exit 0; fi',
      'mkdir -p "$m" || exit 0; dirok "$m"',
      `if [ "$1" = waiting ]; then n='${NATIVE_WAIT}'; else n='Al lavoro'; fi`,
      'printf \'{"step":"code","state":"%s","note":"%s","native":true,"updated":"%s"}\\n\' "$1" "$n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" | put "$f"',
      '',
    ].join('\n'), { mode: 0o755 });
    shell = 'bash';
    cmd = st => `sh ${SHQ.quote(sh, 'linux')} ${st} hook`;
    notify = ['sh', sh, 'waiting'];
  }
  const settings = path.join(dir, native ? `impostazioni-${ver}.json` : `impostazioni-maat-${ver}.json`);
  const one = st => ({ type: 'command', shell, command: cmd(st), timeout: 15 });
  const hook = st => [{ hooks: [one(st)] }];
  S.writeJson(settings, {
    hooks: {
      SessionStart: hook('session'),
      // prima di ogni strumento che può chiedere un permesso: l'evento (strumento, id, comando) va in .maat/studio/pre.json.
      // Claude Code passa i permessi uno strumento alla volta: alla richiesta, l'ultimo scritto è quello che aspetta, e il
      // pannello lo mostra con «Sì» e «No» (lib/model.js, pendingAsk)
      PreToolUse: [{ matcher: PRE_MATCH, hooks: [one('pre')] }],
      PostToolUse: hook('activity'),
      // a ogni messaggio il testo va in .maat/studio/prompt.json: Maat Studio salva un punto di ripristino del turno
      UserPromptSubmit: [{ hooks: [...(native ? [one('running')] : []), one('prompt')] }],
      ...(native ? { Stop: hook('waiting') } : {}),
      // Claude Code chiede qualcosa nel terminale (un permesso, una domanda a scelta, il via al piano): l'evento va in
      // .maat/studio/ask.json e il pannello mostra la richiesta con i pulsanti per rispondere (lib/model.js, «ask»).
      Notification: hook('ask'),
    },
  });
  return { settings, notify };
}

// Le bozze girano tutte nella cartella principale, dove l'utente usa anche Claude per conto suo:
// ognuna ha la sua sessione (--session-id), e si riprende quella (--resume), non «l'ultima della cartella».
function draftArgs(p, d, { resume = false, say = null } = {}) {
  const rel = path.relative(p.repo, path.join(S.draftWorkDir(p.repo, d.id), 'brief.md')).split(path.sep).join('/');
  const id = draftEngine(d);
  const codexId = id === 'codex' && resume ? codexResumeId(p.repo, codexDraftOpts(p, d)) : null;
  return N.draftArgs(id, { rel, sessionId: d.sessionId, resume, say, codexId });
}
// Dove si cerca e si annota la sessione di Codex di una bozza: nella cartella principale, quella che nomina il brief.
function codexDraftOpts(p, d) {
  const rel = path.relative(p.repo, path.join(S.draftWorkDir(p.repo, d.id), 'brief.md')).split(path.sep).join('/');
  return { contains: rel, store: path.join(S.draftWorkDir(p.repo, d.id), 'codex-session.json') };
}

// La sessione di Codex da riprendere, solo se certa (lib/codex.js); altrimenti null, e lo si scrive nel registro.
function codexResumeId(cwd, opts) {
  const s = CX.findSession(cwd, opts);
  if (!s) out.appendLine(L('Codex: nessuna sessione certa per {0}: chiedo quale riprendere (mai --last).', cwd));
  return s ? s.id : null;
}

// Una sessione di Codex non identificabile con certezza: nessuna ripresa automatica. Si mostrano le sessioni della
// cartella (dalla più recente) e «Nuova sessione»; la scelta si annota e vale da lì in poi. Una domanda per volta.
let choosing = Promise.resolve();
function chooseCodexSession(what, cwd, { store = null, contains = null } = {}, { resume, fresh, cancel = null }) {
  choosing = choosing.then(async () => {
    const list = cwd ? CX.candidates(cwd, { contains }).reverse().slice(0, 15) : [];
    const when = ms => new Date(ms).toLocaleString();
    const items = [
      ...list.map(c => ({ label: `$(history) ${when(c.start)}`, description: L('ultima attività {0}', when(c.t)), detail: CX.firstAsk(c.file) || c.id, c })),
      { label: `$(add) ${L('Nuova sessione di Codex')}`, description: L('riparte dalla richiesta, senza la conversazione di prima'), fresh: true },
    ];
    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: list.length ? L('{0}: non so con certezza quale sessione di Codex sia la sua. Quale riprendo?', what) : L('{0}: nessuna sessione di Codex trovata per la sua cartella.', what),
      ignoreFocusOut: true,
    });
    if (!pick) { if (cancel) cancel(); return; }
    if (pick.fresh) { await fresh(); return refresh(); }
    if (store) CX.annotate(store, pick.c);
    await resume(pick.c);
    return refresh();
  }).catch(e => { out.appendLine(L('Codex: scelta della sessione non riuscita: {0}', e.message)); if (cancel) cancel(); });
  return choosing;
}

// la bozza resta con il motore con cui è partita la sessione (le bozze di prima erano tutte di Claude)
function draftEngine(d) { return d.engine || (d.sessionId ? 'claude' : currentEngine()); }

// opts.settle (facoltativo), come per le task (launchClaude): chiamata una volta sola con il terminale a cui è arrivata
// opts.say, o null se non è arrivata. Serve quando l'esito si sa solo dopo una scelta (sessione di Codex non certa):
// prima le risposte risultavano «non inviate» e poi partivano lo stesso, e reinviarle le mandava due volte.
function launchDraft(p, d, opts = {}) {
  const key = 'd:' + d.id;
  const settle = x => { const s = opts.settle; if (s) { opts = { ...opts, settle: null }; s(x); } return x; };
  const old = alive(key);
  if (old) { old.show(); settle(null); return old; }
  if (opts.resume && READY[draftEngine(d)] === false) { engineGate(draftEngine(d), L('La specifica «{0}»', Q.titleOf(d) || L('bozza')), p.repo); return settle(null); }
  // la conversazione della bozza non c'è più: riprenderla fallirebbe nel terminale; si propone di ripartire
  if (opts.resume && draftEngine(d) === 'claude' && d.sessionId && transcriptMissing(p.repo, d.sessionId)) {
    const B_NEW = L('Nuova sessione');
    Promise.resolve(vscode.window.showWarningMessage(L('La conversazione di Claude Code della specifica «{0}» non si trova più: non si può riprendere. Avvio una sessione nuova? La bozza e il file della specifica restano.', Q.titleOf(d) || L('bozza')), B_NEW))
      .then(b => { if (b === B_NEW) { launchDraft(p, d, { ...opts, resume: false, say: null, settle: null }); return refresh(); } }).catch(e => out.appendLine(e.message));
    return settle(null);
  }
  const args = draftArgs(p, d, opts);
  if (!args) { // Codex, sessione non certa: l'esito arriva con la scelta
    const later = opts; opts = { ...opts, settle: null };
    chooseCodexSession(L('La specifica «{0}»', Q.titleOf(d) || L('bozza')), p.repo, codexDraftOpts(p, d), {
      resume: () => launchDraft(p, d, later),
      fresh: () => { if (later.settle) later.settle(null); return launchDraft(p, d, { focus: later.focus }); },
      cancel: () => { if (later.settle) later.settle(null); },
    });
    return null;
  }
  if (draftEngine(d) === 'codex' && !opts.resume) CX.markStart(codexDraftOpts(p, d).store);
  agentExits.delete(key);
  if (!opts.resume || opts.say) launchedAt.set(key, Date.now());
  // gli agganci di Claude Code anche per le bozze (attività, sessione, richieste nel terminale), nella cartella di
  // lavoro della bozza: il pannello vede i permessi e i comandi in corso come per le task (lib/model.js draftExtras).
  // Solo quelli che non toccano lo stato: lo stato della bozza lo scrive la skill.
  let nat = null;
  if (draftEngine(d) === 'claude') { try { nat = nativeHooks({ native: false }); } catch (e) { out.appendLine(L('Agganci per lo stato non scritti: {0}', e.message)); } }
  const term = openTerminal(key, L('Maat · specifica · {0}', Q.titleOf(d) || L('bozza')), p.repo, [...(nat ? ['--settings', nat.settings] : []), ...args], nat ? { MAAT_STUDIO_WT: S.draftWorkDir(p.repo, d.id) } : {}, agentExe(draftEngine(d)), { keepFocus: !opts.focus });
  settle(term && opts.say ? term : null);
  return term;
}

// Parla invece di scrivere: il microfono è quello di Claude Code (/voice), che vive nella sua sessione.
// Il pannello porta il cursore nel terminale giusto e dice quale tasto tenere premuto; se il microfono è spento,
// offre di accenderlo con /voice hold (lo accende Claude Code, nelle sue impostazioni).
function voiceHint(v) {
  const how = v.mode === 'tap' ? L('premi Spazio per iniziare a parlare e di nuovo per inviare') : L('tieni premuto Spazio mentre parli, rilascia e premi Invio');
  const lang = v.language ? '' : L(' (Claude detta in inglese finché non imposti la lingua: /config → language)');
  return L('Parla con Claude: nel terminale {0}.{1}', how, lang);
}

async function voice(project, a) {
  const p = findProject(project);
  if (!p) return;
  // una dettatura nei campi ancora in ascolto si chiude: si passa al microfono del terminale. Quella che sta già
  // trascrivendo finisce da sola e porta il testo nel suo campo (annullarla lo perderebbe).
  if (voiceSess && voiceSess.state !== 'working') await dictateCancel(true);
  let term, cwd, eng = currentEngine();
  if (a.kind === 'draft') {
    const d = p.drafts.find(x => x.id === a.id);
    if (!d) throw new A.UserError(L('La bozza non esiste più'));
    eng = d.engine || eng;
    term = alive('d:' + d.id) || launchDraft(p, d, { resume: true });
    cwd = p.repo;
  } else {
    const t = p.tasks.find(x => x.id === a.id);
    if (!t) throw new A.UserError(L('La task non esiste più'));
    if (t.merged || !t.worktree) throw new A.UserError(L('La task è chiusa: non c\'è una sessione di Claude con cui parlare.'));
    term = alive(t.id) || await launchClaude(t, { resume: true });
    cwd = t.worktree; eng = t.engine || eng;
  }
  if (!term) return; // motore non pronto: lo ha già detto engineGate
  term.show(false);
  // il motore della sessione, non quello scelto adesso: in una task di Codex «/voice hold» di Claude non va scritto
  if (eng === 'codex') {
    post({ type: 'toast', text: L('In Codex il microfono è /voice (o F8), se la tua versione lo ha. Altrimenti detta nei campi del pannello con 🎙.'), ms: 9000 });
    return refresh();
  }
  const v = E.voiceSettings(cwd);
  if (v.enabled) { post({ type: 'toast', text: voiceHint(v), ms: 9000 }); return refresh(); }
  await refresh();
  const B_ON = L('Accendi il microfono');
  const b = await vscode.window.showInformationMessage(L('Il microfono di Claude è spento. Accenderlo? Claude Code lo ricorderà anche per le prossime sessioni (serve l\'accesso con l\'account claude.ai).'), B_ON, L('Più tardi'));
  if (b !== B_ON) return;
  term.show(false);
  term.sendText('/voice hold', true);
  post({ type: 'toast', text: voiceHint({ ...v, enabled: true, mode: 'hold' }), ms: 9000 });
}

// Dettatura in un campo del pannello: la dettatura di VS Code funziona negli editor, non nei campi delle webview.
// Si apre un editor accanto con il testo del campo, si avvia la dettatura; «Inserisci» rimanda il testo al campo.
let dictation = null, dictItem = null;
// Il 🎙 nei campi: clic, parla, clic di nuovo (o Invio nel campo) e il testo arriva. Il fornitore si sceglie in Configurazione:
// in automatico segue il motore (Claude → microfono di Claude, Codex → OpenAI), con la riserva di Windows o VS Code.
let voiceSess = null, voiceItem = null, keyCache = false;
const OPENAI_SECRET = 'maatStudio.openaiKey';
async function openaiKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  try { return (ctx && ctx.secrets && await ctx.secrets.get(OPENAI_SECRET)) || ''; } catch { return ''; }
}
async function refreshKey() { const k = !!(await openaiKey()); if (k !== keyCache) { keyCache = k; refresh(); } return k; }
// Il microfono di Claude vuole Claude Code con l'account claude.ai: false se si sa che non c'è, null se non si sa ancora.
function claudeMicOk() {
  const exe = claudeExecutable();
  if (path.isAbsolute(exe) && !fs.existsSync(exe)) return false;
  const c = AU.claude.c;
  if (c && (!c.loggedIn || (c.method && c.method !== 'claude.ai'))) return false;
  return c ? true : null;
}
function dictSetting() { return vscode.workspace.getConfiguration('maatStudio').get('dictation', 'auto'); }
let browserPath = null;
function browserExe() { if (browserPath === null) browserPath = LM.findBrowser(); return browserPath; }
function dictChoice() { return V.pickDictation({ setting: dictSetting(), engine: currentEngine(), claudeOk: claudeMicOk(), openaiKey: keyCache, browserOk: !!browserExe() }); }
function voiceState(state, msg) {
  const v = voiceSess;
  post({ type: 'micState', sel: v && state ? v.sel : null, state: state || null, provider: v ? v.id : null });
  if (!voiceItem) { voiceItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100); voiceItem.command = 'maatStudio.dictateStop'; }
  if (state === 'listening') { voiceItem.text = L('$(record) Ascolto ({0}) · clic per finire', V.DICTATION[v.id].label); voiceItem.tooltip = L('Detti in «{0}». Clic qui, sul 🎙 o Invio nel campo: finisci.', v.label); voiceItem.show(); }
  else if (state) { voiceItem.text = `$(sync~spin) ${state === 'starting' ? L('Accendo il microfono…') : L('Trascrivo…')}`; voiceItem.tooltip = ''; voiceItem.show(); }
  else voiceItem.hide();
  if (msg) post({ type: 'toast', text: msg, ms: 7000 });
}
function voiceEnd(msg) { const v = voiceSess; voiceSess = null; if (v && v.timer) clearTimeout(v.timer); if (v && v.id === 'browser') liveTop(false); voiceState(null, msg); }

async function dictate(a) {
  if (voiceSess) {
    // un secondo clic sullo stesso campo finisce; su un altro campo, quello di prima si annulla
    if (voiceSess.sel === a.sel) return voiceSess.state === 'listening' ? dictateStop() : undefined;
    await dictateCancel(true);
  }
  await refreshKey();
  const id = a.engine || dictChoice().id;
  if (id === 'vscode') return vscodeDictate(a);
  if (id === 'browser') return browserDictate(a);
  if (id === 'windows') return windowsDictate(a);
  if (id === 'openai') return openaiDictate(a);
  return claudeDictate(a);
}
async function dictateStop() {
  const v = voiceSess;
  if (!v || v.state !== 'listening') return;
  if (v.id === 'claude') return claudeStop(v);
  if (v.id === 'browser') { v.state = 'working'; voiceState('working'); live && live.send({ cmd: 'stop' }); v.timer = setTimeout(() => { if (voiceSess === v) voiceEnd(); }, 8000); return; }
  if (v.id === 'openai') return openaiStop(v);
}
async function dictateCancel(quiet) {
  const v = voiceSess;
  if (!v) return;
  if (v.id === 'claude') { const term = alive(VOICE_KEY); if (term) term.sendText('\x1b', false); micTarget = null; }
  if (v.rec) v.rec.cancel();
  if (v.id === 'browser') { if (live) live.send({ cmd: 'cancel' }); post({ type: 'dictLive', sel: v.sel, cancel: true }); }
  voiceEnd(quiet ? null : L('Dettatura annullata'));
}
// Quando un fornitore non va: si dice perché e si offre la riserva.
async function voiceFailed(a, id, why) {
  voiceEnd();
  const spare = dictChoice().spare;
  out.appendLine(`[voce] ${V.DICTATION[id].label}: ${why}`);
  const B_KEY = L('Imposta la chiave'), B_USE = L('Usa {0}', V.DICTATION[spare].label), B_RETRY = L('Riprova'), B_PICK = L('Scegli il microfono');
  // il motivo viene da lib/voice.js: in italiano «chiave», in inglese «API key»
  const opts = id === 'openai' && /chiave|API key/i.test(why) ? [B_KEY, B_USE] : [B_RETRY, B_USE, B_PICK];
  const pick = await vscode.window.showWarningMessage(L('Dettatura con {0} non riuscita: {1}.', V.DICTATION[id].label, why), ...opts);
  if (pick === B_RETRY) return dictate({ ...a, engine: id });
  if (pick === B_KEY) { if (await setOpenAIKey()) return dictate({ ...a, engine: 'openai' }); return; }
  if (pick === B_PICK) return openPanel({ project: '*', view: 'welcome' });
  if (pick === B_USE) return dictate({ ...a, engine: spare });
}

async function setOpenAIKey() {
  if (!ctx || !ctx.secrets) { vscode.window.showWarningMessage(L('Questa versione di VS Code non conserva segreti: imposta la variabile d\'ambiente OPENAI_API_KEY.')); return false; }
  const k = await vscode.window.showInputBox({ title: L('Chiave API di OpenAI'), prompt: L('Serve per la trascrizione (gpt-transcribe). La crei su platform.openai.com/api-keys. Resta nel portachiavi di VS Code, non nei file. Vuoto: la tolgo.'), password: true, ignoreFocusOut: true, placeHolder: 'sk-…' });
  if (k === undefined) return false;
  if (!k.trim()) { await ctx.secrets.delete(OPENAI_SECRET); await refreshKey(); post({ type: 'toast', text: L('Chiave di OpenAI tolta') }); return false; }
  await ctx.secrets.store(OPENAI_SECRET, k.trim());
  await refreshKey();
  post({ type: 'toast', text: L('Chiave di OpenAI salvata nel portachiavi di VS Code') });
  return true;
}
// «Ricontrolla»: dopo un'installazione fatta a mano dal terminale. Rilegge programma, accesso e plugin dei motori e dice
// cosa risulta, passo per passo.
async function recheck(ids = ['claude', 'codex']) {
  E._reset(); codexMaat = null;
  await Promise.all(ids.map(async id => {
    AU[id] = { c: null, asking: true, unk: 0 };
    const r = await authStatus(agentExe(id), id).catch(() => ({ known: false }));
    AU[id] = r.known ? { c: r, asking: false, unk: 0 } : { c: null, asking: false, unk: Date.now() };
  }));
  if (ids.includes('codex')) await refreshCodexMaat().catch(() => {});
  const projects = (model && model.projects) || [];
  const mark = v => (v === true ? '✓' : v === false ? '✗' : '?');
  const lines = ids.map(id => {
    const e = engineState(id, projects);
    return `${e.label}: ${L('programma')} ${mark(e.claude)} · ${L('accesso')} ${mark(e.login)} · Maat${e.maatVersion ? ` ${e.maatVersion}` : ''} ${mark(e.maat)}${e.ready ? ` — ${L('pronto')}` : ''}${e.maatConflict ? ` — ${L('il marketplace «maat» di Claude Code punta a {0}, non a GitHub: va sostituito (vedi Configurazione)', e.maatConflict)}` : ''}`;
  });
  out.appendLine(`─── ${L('Ricontrolla')}: ${lines.join(' | ')}`);
  await refresh();
  post({ type: 'toast', text: lines.join('\n'), ms: 9000 });
  return lines;
}
async function setTaskMode(id) {
  const v = id === 'maat' ? 'maat' : 'native';
  await vscode.workspace.getConfiguration('maatStudio').update('taskMode', v, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
  post({ type: 'toast', text: v === 'maat' ? L('Le nuove task partono con Maat Assurance.') : L('Le nuove task partono con Claude Code nativo.'), ms: 5000 });
  return refresh();
}
async function setDictation(id) {
  const ok = ['auto', 'browser', 'claude', 'openai', 'windows', 'vscode'].includes(id) ? id : 'auto';
  if (ok === 'openai' && !(await refreshKey()) && !(await setOpenAIKey())) return;
  await vscode.workspace.getConfiguration('maatStudio').update('dictation', ok, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
  const c = dictChoice();
  post({ type: 'toast', text: L('Microfono: {0} ({1}).', c.label, c.why), ms: 6000 });
  return refresh();
}

// la lingua della voce: quella del pannello di Maat Studio, non dell'interfaccia di VS Code (spesso inglese anche per chi
// parla italiano: il riconoscimento sbaglierebbe tutto)
function voiceLang() { return I.getLang() === 'en' ? 'en' : 'it'; }

// OpenAI: si registra sul PC, poi si manda il file a gpt-transcribe.
async function openaiDictate(a) {
  const key = await openaiKey();
  if (!key) { if (!(await setOpenAIKey())) return; return openaiDictate(a); }
  const label = String(a.label || L('Testo')).slice(0, 60);
  voiceSess = { id: 'openai', sel: a.sel, label, state: 'starting', a };
  voiceState('starting');
  const file = path.join(voiceDir(), `voce-${Date.now()}.wav`);
  try { fs.mkdirSync(voiceDir(), { recursive: true }); voiceSess.rec = await V.record(file, { dir: voiceDir() }); }
  catch (e) { return voiceFailed(a, 'openai', e.message); }
  voiceSess.file = file; voiceSess.state = 'listening';
  // al massimo cinque minuti per volta
  voiceSess.timer = setTimeout(() => dictateStop().catch(showError), 5 * 60000);
  voiceState('listening', L('Parla: scrivo in «{0}». Clic di nuovo sul 🎙 (o Invio) per finire.', label));
}
async function openaiStop(v) {
  v.state = 'working'; clearTimeout(v.timer); voiceState('working');
  try {
    const file = await v.rec.stop();
    const p = findProject(v.a.project);
    const text = await V.transcribeOpenAI(file, await openaiKey(), { languages: [voiceLang()], prompt: p ? `Progetto ${p.name}.` : '' });
    try { fs.unlinkSync(file); } catch { /* già tolto */ }
    if (voiceSess !== v) return; // annullata nel frattempo
    voiceEnd();
    if (!text) { post({ type: 'toast', text: L('Non ho sentito parole: riprova un po\' più vicino al microfono'), ms: 6000 }); return; }
    if (panel) panel.reveal(undefined, true);
    post({ type: 'dictated', sel: v.sel, text, append: true });
  } catch (e) { try { fs.unlinkSync(v.file); } catch { /* non c'era */ } if (voiceSess === v) return voiceFailed(v.a, 'openai', e.message); }
}

// Windows: Win+H apre la dettatura di sistema, che scrive nel campo che ha il cursore. Un clic apre, un altro chiude.
async function windowsDictate(a) {
  if (process.platform !== 'win32') return vscodeDictate(a);
  try {
    const h = await V.winHelper(voiceDir());
    const r = await h.ask('winh', 5000);
    if (r !== 'OK winh') throw new Error(r);
  } catch (e) { return voiceFailed(a, 'windows', e.message); }
  post({ type: 'toast', text: L('Dettatura di Windows: parla, scrive in «{0}». Per chiuderla: di nuovo 🎙 o Win+H.', String(a.label || L('Testo')).slice(0, 40)), ms: 7000 });
}

// Dal vivo: la finestrella del browser ascolta e manda il testo mentre parli; il campo lo mostra subito.
let live = null;
function liveMsg(m) {
  const v = voiceSess && voiceSess.id === 'browser' ? voiceSess : null;
  if (!v) return;
  if (m.state === 'listening') { if (v.state === 'starting') { v.state = 'listening'; voiceState('listening', L('Parla: il testo compare in «{0}». 🎙 di nuovo, Invio o «Fine» per finire.', v.label)); } return; }
  if (m.error) { post({ type: 'dictLive', sel: v.sel, cancel: true }); return voiceFailed(v.a, 'browser', m.error); }
  if (m.cancelled) { post({ type: 'dictLive', sel: v.sel, cancel: true }); return voiceEnd(L('Dettatura annullata')); }
  // la finestrella chiusa a metà: resta quello che è già arrivato nel campo
  if (m.gone) {
    if (v.state === 'starting') { post({ type: 'dictLive', sel: v.sel, cancel: true }); return voiceFailed(v.a, 'browser', L('la finestrella è stata chiusa')); }
    post({ type: 'dictLive', sel: v.sel, text: v.last || '', interim: false, done: true });
    return voiceEnd(v.last ? L('Finestrella chiusa: tengo il testo detto finora') : L('Finestrella chiusa: nessuna parola'));
  }
  if (typeof m.text === 'string') {
    if (!m.interim) v.last = m.text;
    post({ type: 'dictLive', sel: v.sel, text: m.text, interim: !!m.interim, done: !!m.done });
    if (m.done) { voiceEnd(m.text ? null : L('Non ho sentito parole: riprova')); if (panel) panel.reveal(undefined, true); }
  }
}
// La lingua proposta alla finestrella: quella del pannello di Maat Studio (non dell'interfaccia di VS Code, che spesso è
// in inglese anche per chi parla italiano). Nella finestrella si cambia, e la scelta resta lì.
function liveLang() { return voiceLang() === 'en' ? 'en-US' : 'it-IT'; }
// Windows: la finestrella in primo piano mentre ascolta (coperta da VS Code il browser può fermare il riconoscimento),
// la prima volta in basso a destra; a dettatura finita torna una finestra normale.
function liveTop(on, place = false) {
  if (process.platform !== 'win32' || process.env.MAAT_STUDIO_BROWSER !== undefined) return;
  V.winHelper(voiceDir()).then(h => h.ask(`${on ? (place ? 'topmove' : 'top') : 'untop'} ${L('Microfono di Maat')}`, 9000))
    .then(r => { if (!/^OK/.test(String(r))) out.appendLine(`[voce] finestrella in primo piano: ${r}`); })
    .catch(e => out.appendLine(`[voce] finestrella in primo piano: ${e.message}`));
}
async function browserDictate(a) {
  const exe = browserExe();
  if (!exe) return voiceFailed(a, 'browser', L('non trovo Chrome né Edge'));
  const label = String(a.label || L('Testo')).slice(0, 60);
  voiceSess = { id: 'browser', sel: a.sel, label, state: 'starting', a };
  const mine = voiceSess;
  voiceState('starting');
  try {
    if (!live) live = LM.createLiveMic({ lang: liveLang(), onMsg: liveMsg, log: l => out.appendLine(l) });
    await live.listen();
    if (!live.connected()) {
      mine.opened = true;
      live.open(exe, path.join(voiceDir(), 'finestrella'));
      if (!(await live.waitConnected(Number(process.env.MAAT_STUDIO_LIVE_WAIT_MS) || 20000))) {
        if (voiceSess === mine) return voiceFailed(a, 'browser', L('la finestrella non si è aperta'));
        return;
      }
    }
  } catch (e) { return voiceFailed(a, 'browser', e.message); }
  if (voiceSess !== mine) return;
  live.send({ cmd: 'start', label, lang: liveLang() });
  liveTop(true, !!mine.opened);
  // se il browser non dice «ascolto» entro poco, qualcosa non va (permesso, rete)
  mine.timer = setTimeout(() => { if (voiceSess === mine && mine.state === 'starting') voiceFailed(a, 'browser', L('la finestrella non riesce ad ascoltare')); }, Number(process.env.MAAT_STUDIO_LIVE_WAIT_MS) || 15000);
}

async function vscodeDictate(a) {
  if (dictation) await finishDictation(false);
  const label = String(a.label || L('Testo')).slice(0, 60);
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: String(a.text || '') });
  const ed = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
  const last = doc.lineAt(Math.max(0, doc.lineCount - 1)).range.end;
  ed.selection = new vscode.Selection(last, last);
  dictation = { doc, sel: a.sel, label };
  if (!dictItem) { dictItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100); dictItem.command = 'maatStudio.dictationDone'; }
  dictItem.text = L('$(check) Inserisci in «{0}»', label); dictItem.tooltip = L('Rimanda il testo dettato al campo di Maat Studio'); dictItem.show();
  let started = true;
  try { await vscode.commands.executeCommand('workbench.action.editorDictation.start'); } catch { started = false; }
  const msg = started
    ? L('Detta «{0}»: parla (anche tenendo premuto Ctrl+Alt+V), correggi se serve, poi «Inserisci».', label)
    : L('La dettatura di VS Code non è partita (servono le funzioni AI di VS Code accese). Puoi scrivere qui o usare Win+H, poi «Inserisci».');
  const mine = dictation;
  const B_INS = L('Inserisci');
  vscode.window.showInformationMessage(msg, B_INS, L('Annulla')).then(b => { if (dictation === mine && b) return finishDictation(b === B_INS); });
}

async function finishDictation(insert) {
  const d = dictation;
  if (!d) return;
  dictation = null;
  if (dictItem) dictItem.hide();
  try { await vscode.commands.executeCommand('workbench.action.editorDictation.stop'); } catch { /* già ferma */ }
  const text = d.doc.getText().replace(/\s+$/, '');
  // Chiude l'editor senza chiedere di salvare: è un documento senza nome, il testo vive nel campo.
  const ed = vscode.window.visibleTextEditors.find(e => e.document === d.doc);
  if (ed) {
    await vscode.window.showTextDocument(d.doc, { viewColumn: ed.viewColumn, preserveFocus: false });
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }
  if (!insert) return;
  if (panel) panel.reveal(undefined, false);
  post({ type: 'dictated', sel: d.sel, text });
}

// Microfono di Claude nei campi: una sessione di Claude dedicata, «Microfono di Claude», con il microfono acceso e un
// aggancio (hook UserPromptSubmit) che intercetta ogni messaggio dettato: lo scrive in un file e lo blocca, così il
// modello non lo riceve (niente token, nessuna risposta). Maat Studio legge il file e mette il testo nel campo scelto.
const VOICE_KEY = 'voice-mic';
let micTarget = null, micItem = null, micWatching = '';
function voiceDir() { return process.env.MAAT_STUDIO_VOICE_DIR || path.join(require('os').tmpdir(), 'maat-studio-voce'); }
const HOOK_REASON = 'Testo inviato a Maat Studio';
function hookOutput() { return JSON.stringify({ decision: 'block', reason: HOOK_REASON, hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true } }); }
function writeVoiceFiles() {
  const dir = voiceDir();
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'detto.json'), ready = path.join(dir, 'pronto');
  let command, shell, readyCmd;
  if (process.platform === 'win32') {
    // I byte di stdin così come arrivano (UTF-8): niente conversioni della console, gli accenti restano.
    const ps1 = path.join(dir, 'aggancio.ps1');
    fs.writeFileSync(ps1, [
      '$in = [Console]::OpenStandardInput()',
      '$ms = New-Object System.IO.MemoryStream',
      '$in.CopyTo($ms)',
      '$out = $env:MAAT_STUDIO_VOICE_OUT',
      'if ($out) { [System.IO.File]::WriteAllBytes($out + ".tmp", $ms.ToArray()); Move-Item -LiteralPath ($out + ".tmp") -Destination $out -Force }',
      `[Console]::Out.Write('${hookOutput().replace(/'/g, "''")}')`,
      '',
    ].join('\r\n'));
    command = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ps1}"`;
    const rp = path.join(dir, 'pronto.ps1');
    fs.writeFileSync(rp, 'if ($env:MAAT_STUDIO_VOICE_READY) { [System.IO.File]::WriteAllText($env:MAAT_STUDIO_VOICE_READY, "1") }\r\n');
    readyCmd = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${rp}"`;
    shell = 'powershell';
  } else {
    const sh = path.join(dir, 'aggancio.sh');
    fs.writeFileSync(sh, `#!/bin/sh\ncat > "$MAAT_STUDIO_VOICE_OUT.tmp" && mv -f "$MAAT_STUDIO_VOICE_OUT.tmp" "$MAAT_STUDIO_VOICE_OUT"\nprintf '%s' '${hookOutput()}'\n`, { mode: 0o755 });
    command = `sh "${sh}"`;
    readyCmd = `sh -c ': > "$MAAT_STUDIO_VOICE_READY"'`;
    shell = 'bash';
  }
  const settings = path.join(dir, 'impostazioni.json');
  S.writeJson(settings, {
    // «tap»: uno Spazio accende, un altro spegne e invia. Lo Spazio lo manda Maat Studio: il terminale resta nascosto.
    voice: { enabled: true, mode: 'tap', autoSubmit: false },
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: 'command', shell, command, timeout: 15 }] }],
      SessionStart: [{ hooks: [{ type: 'command', shell, command: readyCmd, timeout: 15 }] }],
    },
  });
  return { dir, out, ready, settings };
}
// Niente --no-session-persistence: dalla 2.1.3xx vale solo con --print e una sessione normale esce con codice 1.
function micArgs(settings) { return ['--settings', settings, '--setting-sources', 'user', '--strict-mcp-config']; }
// Se il terminale del microfono si chiude con un errore appena aperto, si capisce perché e si offre la via d'uscita.
let micStartedAt = 0, micLast = null;
async function micFailed(code) {
  if (micItem) micItem.hide();
  stopWatchSaid();
  if (voiceSess && voiceSess.id === 'claude') voiceEnd();
  const exe = claudeExecutable();
  const spare = V.DICTATION[dictChoice().spare].label;
  const a = await authStatus(exe, 'claude').catch(() => ({ known: false }));
  if (a.known) AU.claude = { c: a, asking: false, unk: 0 };
  const noLogin = a.known && !a.loggedIn;
  const B_LOGIN = L('Accedi a Claude'), B_USE = L('Usa {0}', spare), B_RETRY = L('Riprova'), B_LOG = L('Apri il registro');
  const opts = noLogin ? [B_LOGIN, B_USE] : [B_RETRY, B_USE, B_LOG];
  const why = noLogin ? L('manca l\'accesso a Claude (account claude.ai).') : !path.isAbsolute(exe) || fs.existsSync(exe) ? L('Claude Code è uscito con il codice {0}.', code) : L('non trovo il programma di Claude Code.');
  out.appendLine(L('[microfono] il terminale si è chiuso con il codice {0}; {1} ({2})', code, why, exe));
  const pick = await vscode.window.showWarningMessage(L('Il microfono di Claude non è partito: {0}', why), { modal: false }, ...opts);
  if (pick === B_LOGIN) { openTerminal('login', L('Maat · Accesso a Claude'), require('os').homedir(), N.loginArgs('claude'), {}, exe); post({ type: 'toast', text: L('Accedi nel browser che si apre, poi premi di nuovo 🎙.'), ms: 9000 }); }
  else if (pick === B_RETRY && micLast) return claudeDictate(micLast);
  else if (pick === B_USE && micLast) return dictate({ ...micLast, engine: dictChoice().spare });
  else if (pick === B_LOG) out.show(true);
}

function readSaid(out) {
  let raw; try { raw = fs.readFileSync(out, 'utf8'); } catch { return null; }
  try { fs.unlinkSync(out); } catch { /* già tolto */ }
  try { const j = JSON.parse(raw.replace(/^\uFEFF/, '')); return typeof j.prompt === 'string' ? j.prompt.trim() : null; } catch { return null; }
}
function onSaid(out) {
  const text = readSaid(out);
  if (!text) return;
  if (voiceSess && voiceSess.id === 'claude') voiceEnd();
  if (micTarget) {
    if (panel) panel.reveal(undefined, true);
    post({ type: 'dictated', sel: micTarget.sel, text, append: true });
  } else {
    vscode.env.clipboard.writeText(text);
    post({ type: 'toast', text: L('Detto: «{0}» (copiato negli appunti: scegli un campo con 🎙)', text.slice(0, 60)), ms: 6000 });
  }
}
function watchSaid(out) {
  if (micWatching === out) return;
  if (micWatching) fs.unwatchFile(micWatching);
  micWatching = out;
  fs.watchFile(out, { interval: 150 }, cur => { if (cur.size > 0) onSaid(out); });
}
function stopWatchSaid() { if (micWatching) { fs.unwatchFile(micWatching); micWatching = ''; } }

function waitFile(f, ms) {
  return new Promise(res => {
    const t0 = Date.now();
    const tick = () => { if (fs.existsSync(f)) return res(true); if (Date.now() - t0 > ms) return res(false); setTimeout(tick, 150); };
    tick();
  });
}
const micReadyMs = () => Number(process.env.MAAT_STUDIO_MIC_READY_MS) || 25000;
const micSettleMs = () => process.env.MAAT_STUDIO_MIC_READY_MS ? 0 : 1200;
async function claudeDictate(a) {
  micLast = a;
  const label = String(a.label || L('Testo')).slice(0, 60);
  const files = writeVoiceFiles();
  watchSaid(files.out);
  micTarget = { sel: a.sel, label };
  voiceSess = { id: 'claude', sel: a.sel, label, state: 'starting', a };
  const mine = voiceSess;
  let term = alive(VOICE_KEY);
  if (!term) {
    voiceState('starting', L('Accendo il microfono di Claude…'));
    try { fs.unlinkSync(files.ready); } catch { /* non c'era */ }
    const p = findProject(a.project) || model.projects[0];
    const cwd = p ? p.repo : (vscode.workspace.workspaceFolders || [])[0] ? vscode.workspace.workspaceFolders[0].uri.fsPath : require('os').homedir();
    term = openTerminal(VOICE_KEY, L('Maat · Microfono di Claude'), cwd, micArgs(files.settings), { MAAT_STUDIO_VOICE_OUT: files.out, MAAT_STUDIO_VOICE_READY: files.ready }, claudeExecutable(), { hide: true });
    micStartedAt = Date.now();
    const ok = await waitFile(files.ready, micReadyMs());
    if (voiceSess !== mine) return;
    if (!ok) {
      // qualcosa la ferma (un avviso, una domanda): si mostra la sua finestra invece di aspettare a vuoto
      voiceEnd();
      if (alive(VOICE_KEY)) { term.show(false); post({ type: 'toast', text: L('Il microfono di Claude non risponde: ti mostro la sua finestra per vedere cosa chiede.'), ms: 9000 }); }
      return;
    }
    if (micSettleMs()) await new Promise(r => setTimeout(r, micSettleMs()));
    if (voiceSess !== mine) return;
  }
  term.sendText(' ', false);
  mine.state = 'listening';
  mine.timer = setTimeout(() => { if (voiceSess === mine) voiceEnd(L('Il microfono di Claude si è fermato da solo (un minuto senza parole).')); }, 10 * 60000);
  voiceState('listening', L('Parla: scrivo in «{0}». Clic di nuovo sul 🎙 (o Invio) per finire.', label));
}
// Fine: lo Spazio spegne e invia (con almeno tre parole); con meno, Invio. Il testo arriva dall'aggancio.
const micEnterMs = () => Number(process.env.MAAT_STUDIO_MIC_ENTER_MS) || 3500;
async function claudeStop(v) {
  const term = alive(VOICE_KEY);
  if (!term) return voiceEnd();
  v.state = 'working'; clearTimeout(v.timer); voiceState('working');
  term.sendText(' ', false);
  v.timer = setTimeout(() => {
    if (voiceSess !== v) return;
    term.sendText('\r', false);
    v.timer = setTimeout(async () => {
      if (voiceSess !== v) return;
      voiceEnd();
      const B_RETRY = L('Riprova');
      const pick = await vscode.window.showWarningMessage(L('Il microfono di Claude non mi ha passato niente: forse non ha sentito parole.'), B_RETRY, L('Mostra il microfono di Claude'));
      if (pick === B_RETRY) return dictate(v.a);
      if (pick) { const t = alive(VOICE_KEY); if (t) t.show(false); }
    }, 3 * micEnterMs());
  }, micEnterMs());
}
function micStop() { micTarget = null; if (micItem) micItem.hide(); post({ type: 'micTarget', sel: null }); if (voiceSess && voiceSess.id === 'claude') dictateCancel(true); }

// I tre passi per cominciare: true fatto, false da fare, null non ancora noto (l'accesso si legge in background).
// Lo stato di un motore per la pagina Configurazione: installato, accesso, Maat. Si guarda anche quello non in uso,
// ma solo se il suo programma c'è (niente processi per un motore assente).
function engineState(id, projects) {
  const en = N.engine(id), exe = agentExe(id), A0 = AU[id];
  // prima il programma: se è sparito, l'ultimo accesso riuscito non conta più
  const found = path.isAbsolute(exe) ? fs.existsSync(exe) : A0.c ? true : id === 'codex' ? false : null;
  if (found === false && A0.c) AU[id] = { c: null, asking: false, unk: 0 };
  if (found !== false && !A0.c && !A0.asking && Date.now() - A0.unk > 5 * 60000) refreshAuth(id);
  const login = found === false ? false : A0.c ? !!A0.c.loggedIn : null;
  const m = found === false ? {} : maatFor(projects[0] ? projects[0].repo : '', id);
  const maat = !!m.version && E.cmpVer(m.version, en.maatMin) >= 0;
  const loginCheck = A0.c || found === false ? 'done' : A0.unk && !A0.asking ? 'unknown' : 'checking';
  const ready = found === true && login === true && maat;
  READY[id] = ready ? true : found === false || login === false || (login === true && m.version !== undefined && !maat && found === true && E.cmpVer(m.version || '0', en.maatMin) < 0 && !!m.version) ? false : null;
  const conflict = maat ? '' : maatConflict(id);
  return { id, label: en.label, account: en.account, loginTitle: en.loginTitle, install: N.installCopy(id, E.MAAT_SOURCE, !!conflict), maatConflict: conflict, maatLatest: id === 'codex' ? en.maatMin : E.MAAT_LATEST, claude: found, login, loginCheck, maat, maatVersion: m.version || '', maatMin: en.maatMin, method: A0.c ? A0.c.method : '', ready };
}
let lastEngine = null;
function setupState(projects) {
  const engines = { claude: engineState('claude', projects), codex: engineState('codex', projects) };
  const id = currentEngine();
  // il motore in uso è cambiato da solo (lo scelto non è più pronto): si dice, una volta
  const pair = `${chosenEngine()}>${id}`;
  if (id !== chosenEngine() && lastEngine !== pair) post({ type: 'toast', text: L('{0} non è pronto: uso {1}. Lo cambi da Configurazione.', engLabel(chosenEngine()), engLabel(id)), ms: 9000 });
  lastEngine = pair;
  const s0 = engines[id], project = projects.length > 0;
  const needChoice = engines.claude.ready && engines.codex.ready && !(ctx && ctx.globalState.get('maatStudio.engineChosen', false));
  const dc = dictChoice();
  const dictationInfo = { setting: dictSetting(), id: dc.id, label: dc.label, why: dc.why, spare: dc.spare, hasKey: keyCache, windows: process.platform === 'win32' };
  return { lang: uiLang(), taskMode: taskMode(), dictation: dictationInfo, loginCheck: s0.loginCheck, engine: id, engineLabel: s0.label, account: s0.account, loginTitle: s0.loginTitle, install: s0.install, claude: s0.claude, login: s0.login, maat: s0.maat, maatVersion: s0.maatVersion, maatMin: s0.maatMin, project, method: s0.method, ready: s0.ready && project, engines, needChoice };
}
// Al primo avvio, se manca qualcosa, la pagina «Benvenuto» si apre da sola: una volta per sessione, mai dopo «Più tardi».
let welcomeDone = false;
function maybeWelcome(st) {
  if (welcomeDone || !ctx) return;
  const E2 = st.engines || {};
  const missing = !(E2.claude && E2.claude.ready) && !(E2.codex && E2.codex.ready);
  const known = ['claude', 'codex'].every(k => READY[k] !== null) || READY.claude === true || READY.codex === true;
  if (!missing && !known) return; // aspetta di sapere dell'accesso
  welcomeDone = true;
  if (!missing || ctx.globalState.get('maatStudio.welcomeLater', false)) return;
  openPanel({ project: '*', view: 'welcome' });
}

// Aggiornamenti senza Marketplace: una volta al giorno guarda le Releases del repo di Maat; con «Aggiorna» scarica il
// .vsix e lo installa. «Cerca aggiornamenti» lo fa subito e dice anche quando non c'è niente di nuovo.
function myVersion() { try { return require('./package.json').version; } catch { return '0.0.0'; } }
async function checkUpdate(manual = false) {
  if (!ctx) return;
  const cfg = vscode.workspace.getConfiguration('maatStudio');
  const now = Date.now();
  if (!manual) {
    if (cfg.get('updates', true) === false) return;
    if (now - ctx.globalState.get('maatStudio.updateChecked', 0) < 20 * 3600000) return;
  }
  await ctx.globalState.update('maatStudio.updateChecked', now);
  const mine = myVersion();
  let up;
  try { up = await U.latest(mine); } catch (e) {
    out.appendLine(L('Aggiornamenti: {0}', e.message));
    if (manual) vscode.window.showWarningMessage(L('Non riesco a controllare gli aggiornamenti: {0}.', e.message));
    return;
  }
  if (!up) { if (manual) vscode.window.showInformationMessage(L('Maat Studio è aggiornato ({0}).', mine)); return; }
  if (!manual && ctx.globalState.get('maatStudio.updateSkip', '') === up.version) return;
  const B_UPDATE = L('Aggiorna'), B_NEWS = L('Novità'), B_NOTNOW = L('Non ora');
  const pick = await vscode.window.showInformationMessage(L('È uscita Maat Studio {0} (tu hai la {1}).', up.version, mine), B_UPDATE, B_NEWS, B_NOTNOW);
  if (pick === B_NEWS) { if (up.page) vscode.env.openExternal(vscode.Uri.parse(up.page)); return; }
  if (pick !== B_UPDATE) { if (pick === B_NOTNOW) await ctx.globalState.update('maatStudio.updateSkip', up.version); return; }
  try {
    // una cartella nuova, solo nostra: un file già presente con quel nome (o un collegamento) non si sovrascrive
    const file = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'maat-studio-up-')), `maat-studio-${String(up.version).replace(/[^\w.-]/g, '')}.vsix`);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: L('Scarico Maat Studio {0}…', up.version) }, () => U.download(up.url, file));
    await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
    const B_RELOAD = L('Ricarica');
    const r = await vscode.window.showInformationMessage(L('Maat Studio {0} è installata: ricarica la finestra per usarla.', up.version), B_RELOAD);
    if (r === B_RELOAD) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  } catch (e) { vscode.window.showErrorMessage(L('Aggiornamento non riuscito: {0}. Puoi rilanciare il comando di installazione dal README.', e.message)); }
}

// «Configura automaticamente»: Claude Code, l'accesso e Maat, nell'ordine, saltando quello che c'è già. L'unica cosa che fa l'utente
// è l'accesso nel browser. Maat va installato «per te» (--scope user): nessun file del progetto cambia.
async function claudeWorks(exe) {
  if (path.isAbsolute(exe)) return fs.existsSync(exe);
  if (process.env.MAAT_STUDIO_NO_PATH_PROBE) return false;
  return (await runClaude(exe, ['--version'], 20000)).ok;
}
function waitLogin(exe, token, id, ms = 10 * 60000) {
  const every = Number(process.env.MAAT_STUDIO_POLL_MS) || 2000;
  return new Promise(resolve => {
    const t0 = Date.now();
    const tick = async () => {
      if (token && token.isCancellationRequested) return resolve(null);
      const a = await authStatus(exe, id);
      if (a.known && a.loggedIn) return resolve(a);
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(tick, every);
    };
    tick();
  });
}
async function setupAll(repo, engineIn) {
  const p = findProject(repo) || model.projects[0];
  const done = [];
  const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: L('Maat Studio · Configura automaticamente'), cancellable: true }, async (prog, token) => {
    // 1. Il motore: Claude Code o Codex, con la sua estensione di VS Code
    const id = engineIn === 'codex' || engineIn === 'claude' ? engineIn : currentEngine(), en = N.engine(id);
    const step = (k, state, text) => post({ type: 'setupStep', step: k, engine: id, state, text: text || '' });
    let exe = agentExe(id);
    step('claude', 'run');
    if (!await claudeWorks(exe)) {
      prog.report({ message: L('installo {0}…', en.label) });
      try { await vscode.commands.executeCommand('workbench.extensions.installExtension', en.ext); } catch (e) { return { error: L('Non sono riuscito a installare {0} ({1}). Installalo dalle estensioni di VS Code, poi premi di nuovo «Configura automaticamente».', en.label, e.message) }; }
      exe = agentExe(id);
      if (!await claudeWorks(exe)) return { error: id === 'codex' ? L('L\'estensione Codex è installata, ma non trovo il programma codex: installa la CLI di Codex (vedi la sua documentazione) o indica il percorso in maatStudio.codexPath, poi premi di nuovo «Configura automaticamente».') : L('Claude Code è installato, ma non trovo ancora claude: ricarica la finestra di VS Code e premi di nuovo «Configura automaticamente».') };
      done.push(L('{0} installato', en.label));
    }
    step('claude', 'ok');
    // 2. Accesso
    step('login', 'run');
    let au = await authStatus(exe, id);
    if (!au.known || !au.loggedIn) {
      // se il browser non si apre, la CLI mostra un link e chiede un codice nel terminale: lo si dice (prima no)
      step('login', 'run', `${L('Accedi nel browser che si è aperto, poi torna qui')}. ${L('Se il browser non si apre, nel terminale «{0}» c\'è un link da aprire e il codice da incollare.', `Maat · ${en.loginTitle}`)}`);
      prog.report({ message: L('accedi con l\'account {0} nel browser che si apre, poi torna qui…', en.account) });
      openTerminal('login', `Maat · ${en.loginTitle}`, p ? p.repo : require('os').homedir(), N.loginArgs(id), {}, exe);
      au = await waitLogin(exe, token, id);
      if (!au) return { error: token.isCancellationRequested ? L('Interrotto: l\'accesso non è stato fatto.') : L('L\'accesso non è arrivato entro 10 minuti: premi di nuovo «Configura automaticamente».') };
      const t = alive('login'); if (t) t.dispose();
      done.push(L('accesso fatto'));
    }
    AU[id] = { c: au, asking: false, unk: 0 };
    step('login', 'ok');
    step('maat', 'run');
    // 3. Maat
    const need = r => { const m = maatFor(r, id); return !m.version || E.cmpVer(m.version, en.maatMin) < 0; };
    const repoOf = p ? p.repo : '';
    if (id === 'codex') { codexMaat = null; await refreshCodexMaat(); }
    if (need(p ? p.repo : '')) {
      prog.report({ message: L('installo Maat {0}…', id === 'codex' ? en.maatMin : E.MAAT_LATEST) });
      const conflict = maatConflict(id);
      if (conflict) {
        // il nome «maat» è già preso da un'altra fonte: si sostituisce solo se lo dici tu (altri progetti possono usarla)
        const ok = await vscode.window.showWarningMessage(L('Claude Code ha già un marketplace «maat» che punta a {0}. Lo sostituisco con Maat da GitHub?', conflict), { modal: true, detail: L('Il nome è unico: finché resta quello, Maat da GitHub non si installa. Togliendolo, Claude Code può disinstallare anche i plugin presi da quella fonte, per esempio nei progetti che la usano: reinstallali dopo, se ti servono.') }, L('Sostituisci'));
        if (!ok) return { error: L('Maat non installato: il marketplace «maat» punta a {0}. Puoi sostituirlo da qui o con i comandi in «Preferisco farlo a mano».', conflict) };
        await runClaude(exe, N.REMOVE_MAAT);
      }
      const [mkArgs, insArgs] = N.installMaat(id, E.MAAT_SOURCE);
      const mk = await runClaude(exe, mkArgs);
      const ins = await runClaude(exe, insArgs);
      E._reset();
      if (id === 'codex') { codexMaat = null; await refreshCodexMaat(); }
      if (need(repoOf)) {
        const why = (ins.err || ins.out || mk.err || mk.out).trim().split('\n').slice(-2).join(' ');
        return { error: L('Maat non risulta installato ({0}). Prova i comandi a mano dall\'avviso «Prima di cominciare».', why || L('nessun messaggio')) };
      }
      done.push(L('Maat {0} installato', maatFor(repoOf, id).version));
    }
    step('maat', 'ok');
    return { ok: true, id };
  });
  E._reset();
  await refresh();
  if (result.error) { post({ type: 'setupStep', step: 'error', state: 'err', text: result.error }); vscode.window.showWarningMessage(result.error); return result; }
  const mic = result.id === 'claude' && AU.claude.c && AU.claude.c.method && AU.claude.c.method !== 'claude.ai' ? L(' Il microfono di Claude chiede l\'account claude.ai.') : '';
  const other = result.id !== currentEngine() ? L(' {0} è pronto; il motore in uso resta {1}.', N.engine(result.id).label, N.engine(currentEngine()).label) : '';
  post({ type: 'toast', text: (done.length ? L('Pronto: {0}.', done.join(' · ')) : L('Era già tutto pronto.')) + mic + other, ms: 7000 });
  return result;
}

// «Racconta a voce»: la specifica nasce da un racconto al microfono di Claude, nella sessione della bozza.
const VOICE_BRIEF = 'La richiesta te la racconto a voce, nel terminale. Prima di leggere il codice aspetta il mio racconto: rispondi solo «Ti ascolto: raccontami cosa vuoi.» e fermati. Quando ho parlato, procedi come sempre: domande, poi la specifica. Il racconto è dettato: ignora ripetizioni ed esitazioni e chiedimi conferma dei termini tecnici che sembrano trascritti male.';

function adoptTerminals() {
  for (const term of vscode.window.terminals) {
    const id = term.creationOptions && term.creationOptions.env && term.creationOptions.env.MAAT_STUDIO_TASK;
    if (id && term.exitStatus === undefined) {
      terminals.set(id, term);
      const wt = term.creationOptions.env.MAAT_STUDIO_WT; // terminale di un agente: il segno per le altre finestre
      if (wt && !agentMarks.has(id) && /^[\w-]{1,80}$/.test(id)) { agentMarks.set(id, wt); CP.markAgent(wt, id, true); }
    }
  }
}

function aliveSet() {
  const s = new Set();
  for (const [id, term] of terminals) if (term.exitStatus === undefined) s.add(id);
  return s;
}

// ---------------- aggiornamento ----------------
// Chi chiede un aggiornamento aspetta che ne finisca uno partito DOPO la sua richiesta.
// Le richieste che arrivano mentre uno è in corso si uniscono in un solo aggiornamento successivo.
let current = null, queued = null;
// Un aggiornamento chiesto da un evento (watcher, terminale chiuso, timer): un errore va nel registro dell'estensione,
// non diventa una promessa rifiutata senza nessuno che la gestisca.
function safeRefresh(o) { return refresh(o).catch(e => out.appendLine(L('Aggiornamento del pannello: {0}', (e && (e.stack || e.message)) || e))); }
function refresh(opts = {}) {
  if (!current) {
    current = doRefresh(opts).finally(() => {
      current = null;
      if (queued) { const q = queued; queued = null; refresh(q.opts).then(q.resolve, q.reject); }
    });
    return current;
  }
  if (!queued) {
    let resolve, reject;
    const p = new Promise((a, b) => { resolve = a; reject = b; });
    queued = { opts: { ...opts }, p, resolve, reject };
  } else {
    queued.opts.simulate = queued.opts.simulate || opts.simulate;
    // vale l'ultima scelta, ma una di fine operazione (soft) non prende il posto di quella di un gesto
    const had = queued.opts.select;
    if (opts.select && !(opts.select.soft && had && !had.soft)) queued.opts.select = opts.select;
  }
  return queued.p;
}

async function doRefresh({ simulate = false, select = null } = {}) {
  const readAt = Date.now(); // le bozze si leggono dopo: il pannello sa se un salvataggio è già dentro questo modello
  const live = aliveSet();
  const doSim = simulate || Date.now() - lastSim > 15000;
  const projects = [];
  const repos = await projectList();
  // un registro delle task rovinato: copiato accanto prima che un salvataggio lo riscriva (lib/model.js)
  for (const copy of M.takeDamaged()) vscode.window.showWarningMessage(L('Il registro delle task di Maat Studio era illeggibile: ne ho salvato una copia in {0}. Le task di prima sono lì; i loro worktree e rami non sono stati toccati.', copy));
  for (const repo of repos) {
    try {
      const started = await A.startReady(repo);
      const prev = model.projects.find(x => x.repo === path.normalize(repo));
      const p = await M.collectProject(repo, { alive: live, simulateMerges: doSim, prev });
      for (const s of started) {
        const t = p.tasks.find(x => x.id === s.id);
        if (t) launchClaude(t, { cpAuto: true }).then(term => { if (term) vscode.window.showInformationMessage(L('«{0}» è partita: la task che aspettava è stata unita.', t.title)); else vscode.window.showWarningMessage(cpHeld.has(t.id) ? L('«{0}» è pronta (la task che aspettava è stata unita), ma non è partita: il punto di ripristino non si è salvato. Avviala con «Riprendi».', t.title) : L('«{0}» è pronta (la task che aspettava è stata unita), ma l\'agente non è partito: avvialo con «Riprendi».', t.title)); }).catch(e => out.appendLine(e.message));
      }
      if (!doSim && prev) p.sim = prev.sim;
      for (const t of p.tasks) { startWatch(t, t.id); if (!t.alive && agentExits.has(t.id)) t.exit = agentExits.get(t.id); }
      for (const d of p.drafts || []) { startWatch(d, 'd:' + d.id); if (!d.alive && agentExits.has('d:' + d.id)) d.exit = agentExits.get('d:' + d.id); }
      await RK.attach(p).catch(e => out.appendLine(L('Rischio delle modifiche: {0}', e.message)));
      // quello che si sa adesso; il giro in sottofondo non si aspetta e, se cambia qualcosa, chiede un aggiornamento
      p.conflicts = foresight.view(p);
      foresight.schedule(p, () => { refresh().catch(e => out.appendLine(e.message)); });
      await track(p);
      await SRH.poll(p).catch(e => out.appendLine(e.message)); // rilievi arrivati dal secondo agente, prima dei commenti
      await PRL.attach(p).catch(() => {});
      await RV.attach(p);
      // cruscotto dei token: riepilogo per task salvato, resta anche dopo l'unione
      p.usage = await require('./lib/usage').track(repo, p).catch(e => { out.appendLine(L('Token: {0}', e.message)); return null; });
      await warnOverlaps(p);
      await TLH.promptCheckpoints(p);
      const elsewhere = await M.busyElsewhere(p.repo);
      p.running = [...new Set([...[...runningTests].filter(k => k.startsWith(p.repo + '|')).map(k => k.split('|')[1]), ...elsewhere.filter(k => k.startsWith('test-')).map(k => k.slice(5)), ...elsewhere.filter(k => k === 'insieme')])];
      p.mergingElsewhere = elsewhere.includes('merge');
      p.autoMerge = autoMergeView(p);
      // i worktree creati dalle versioni di prima: il file .git diventa relativo una volta per sessione (git.js)
      for (const t of p.tasks || []) if (t.worktree && !t.merged && !gitFileFixed.has(t.worktree)) { gitFileFixed.add(t.worktree); G.relativeGitFile(t.worktree); }
      // giro di correzione dei test chiuso da Claude (task di nuovo fatta) senza che i test siano ripartiti (per esempio
      // segnata fatta dopo una risposta, senza il passaggio «al lavoro → fatta» visto qui): si rifanno, una volta per giro.
      // Il giro decide poi da lì (codice non cambiato ⇒ fermo con il motivo, non «Claude corregge» per sempre).
      for (const t of p.tasks || []) {
        const tf = t.testFix, k = `${p.repo}|${t.id}`;
        if (t.st !== 'done' || !t.worktree || t.merged || !tf || tf.ok || tf.stopped || !tf.at || (t.lastTest && t.lastTest.at > tf.at)) continue;
        // ciclo 3: chiuso da Claude vuol dire stato riscritto dopo l'apertura del giro. Appena aperto, la task è ancora «fatta»
        // (Claude non ha ancora cominciato): i test si rifacevano sullo stesso codice e la corsa vera, a fine correzione,
        // trovava «I test sono già in corso». Senza l'ora dello stato non si rifanno da soli (il pannello offre il pulsante)
        { const st = t.status || {}; const stAt = Date.parse(st.updated) || Number(st.mtime) || 0; if (!(stAt > tf.at)) continue; }
        if (!hasTests(p) || t.testSkip || runningTests.has(k) || fixRerun.has(`${k}|${tf.at}`) || (p.running || []).includes(t.id)) continue;
        // revisione E (ciclo 2: track gira prima e lastSt è già aggiornato): i test appena avviati dal passaggio «al
        // lavoro → fatta» (track) non si avviano una seconda volta, che dava «I test sono già in corso»
        if (doneTestsQueued.delete(k)) { fixRerun.add(`${k}|${tf.at}`); continue; } // e non più per questo giro
        const cfg = vscode.workspace.getConfiguration('maatStudio');
        if (!cfg.get('autoTests', true) || !cfg.get('autoFixTests', true)) continue;
        fixRerun.add(`${k}|${tf.at}`);
        setTimeout(() => runTests(p, t, null, { auto: true }).catch(e => out.appendLine(L('Test automatici: {0}', e.message))), 0);
      }
      for (const q of [...doneTestsQueued]) if (q.startsWith(`${p.repo}|`)) doneTestsQueued.delete(q); // valgono solo per questo giro
      p.deploying = deployLive.has(p.repo) ? (({ env, at, tail }) => ({ env, at, tail: testTail(tail) }))(deployLive.get(p.repo)) : null;
      p.testLive = Object.fromEntries([...testLive].filter(([k]) => k.startsWith(p.repo + '|')).map(([k, v]) => [k.slice(p.repo.length + 1), { at: v.at, suiteAt: v.suiteAt, label: v.label, targeted: v.targeted, partial: !!v.partial, n: v.n, of: v.of, tail: testTail(v.tail) }]));
      p.env = await envChecks(p).catch(e => { out.appendLine(L('Controllo dell\'ambiente: {0}', e.message)); return []; });
      projects.push(p);
    } catch (e) {
      out.appendLine(L('Errore leggendo {0}: {1}', repo, e.message));
      projects.push({ repo, name: path.basename(repo), base: '?', tasks: [], drafts: [], links: [], order: [], sim: {}, events: [], error: e.message });
    }
  }
  if (doSim) lastSim = Date.now();
  for (const p of projects) for (const it of [...(p.tasks || []), ...(p.drafts || [])]) { const g = ghLinks.get(`${p.repo}|${it.id}`); if (g) it.gh = g; }
  const setup = setupState(projects);
  // l'avanzamento medio di tutti i progetti: lo stesso calcolo per la pagina dei progetti e la barra di stato
  // inflight: le operazioni lunghe ancora in corso. Senza, il primo aggiornamento a metà operazione (dopo la scelta di
  // un ramo, alla creazione della cartella) riaccendeva il pulsante che l'aveva lanciata, con il caricamento ancora su.
  model = { readAt, inflight: [...inflight.keys()], projects, busy: null, claude: claudeExecutable(), setup, percent: M.projectPercent(projects.flatMap(p => p.tasks || [])), tourDone: !!ctx.globalState.get('maatStudio.tourDone', false), revealLabel: REV.revealLabel(), ...panelModeModel(), ...projectFixes(projects) };
  vscode.commands.executeCommand('setContext', 'maatStudio.ready', !!setup.ready);
  post({ type: 'model', data: model, select });
  maybeWelcome(setup);
  treeProvider.changed();
  updateStatusBar();
  reviewContext();
  if (marks) marks.update();
  const first = firstRefresh;
  firstRefresh = false;
  // MAAT-02: le cartelle temporanee di prove e unioni rimaste da una finestra chiusa a metà, una volta per progetto
  for (const p of projects) if (p.repo && !tempCleaned.has(p.repo)) { tempCleaned.add(p.repo); C.cleanStale(p.repo).then(g => { if (g.length) out.appendLine(L('Tolte {0} cartelle temporanee rimaste da una prova o un\'unione interrotta.', g.length)); }).catch(e => out.appendLine(e.message)); }
  await sweepAuto().catch(e => out.appendLine(e.message));
  flushAutoMerge();
  if (first) setTimeout(() => autoResume().catch(showError), 0);
}

// Dopo un riavvio di VS Code («Reload Window» chiude i terminali): riprendono da sole solo le task che avevano la
// sessione aperta quando VS Code si è chiuso (deactivate scrive .maat/studio/resume.json). Quelle che hai fermato tu
// («Ferma», /exit, il cestino del terminale) a quel momento non avevano il terminale: non hanno il segno. Una volta
// per segno, entro un giorno; nessuna finestra che aspetta una risposta (launchClaude auto).
const RESUME_MAX_MS = 24 * 3600 * 1000;
function resumeFile(t) { return path.join(t.worktree, '.maat', 'studio', 'resume.json'); }
function noteResumable() {
  for (const p of model.projects || []) for (const t of p.tasks || []) {
    if (!t.worktree || !t.sessionId || (t.engine || 'claude') !== 'claude' || !alive(t.id)) continue;
    // al lavoro adesso, letto dal trascritto (il modello del pannello può avere qualche secondo): un turno già finito
    // (una domanda per te) non riceve «continua», che Claude potrebbe prendere per un sì
    let ended = false; try { const lv = SE.read(t.worktree, { sessionId: t.sessionId }); ended = !!(lv && lv.endTurn); } catch { ended = true; }
    try { S.writeMeta(resumeFile(t), JSON.stringify({ at: Date.now(), sid: t.sessionId, working: t.st === 'run' && t.doing !== 'wait' && !t.ask && !ended })); } catch { /* al prossimo avvio si riprende a mano */ }
  }
}
async function autoResume() {
  await new Promise(r => setTimeout(r, RESUME_DELAY_MS)); // i terminali che VS Code ricollega da solo arrivano prima
  adoptTerminals();
  const on = vscode.workspace.getConfiguration('maatStudio').get('autoResume', true);
  const done = [];
  for (const p of model.projects || []) for (const t of p.tasks || []) {
    if (!t.worktree) continue;
    const mark = S.readJson(resumeFile(t), null);
    if (!mark) continue;
    try { S.removeMeta(resumeFile(t)); } catch { /* una volta sola comunque: si toglie prima di riprendere */ }
    if (!on || !(Date.now() - Number(mark.at) < RESUME_MAX_MS) || mark.sid !== t.sessionId) continue;
    if (t.st !== 'stop' || t.alive || alive(t.id) || (t.engine || 'claude') !== 'claude' || (t.status && ['stopped', 'done'].includes(t.status.state))) continue;
    // la conversazione scrive ancora (un terminale che VS Code ha tenuto vivo senza ridarcelo): una seconda sessione
    // sulla stessa conversazione si pesterebbe i piedi con la prima
    try { const lv = SE.read(t.worktree, { sessionId: t.sessionId }); if (lv && lv.lastAt && Date.now() - lv.lastAt < RESUME_LIVE_MS) { out.appendLine(L('Ripresa di «{0}» non riuscita: {1}', t.title, L('la conversazione è ancora attiva'))); continue; } } catch { /* trascritto illeggibile: si riprende */ }
    try {
      // al lavoro quando VS Code si è chiuso: un messaggio perché continui (riaperta e basta, resterebbe ferma al prompt)
      cpHeld.delete(t.id);
      const term = await launchClaude(t, { resume: true, auto: true, say: mark.working ? L('VS Code si è riavviato mentre lavoravi: continua da dove eri rimasto.') : null });
      if (!term) continue;
      // MAAT-03: riaperta, ma il «continua» è fermo perché il punto di ripristino non si è salvato (lo dice l'avviso)
      const h = cpHeld.get(t.id);
      if (h && h.resumed) { await S.logEvent(p.repo, { type: 'resumed', task: t.id, title: t.title, ...LE('Sessione riaperta dopo il riavvio di VS Code, senza «continua»: punto di ripristino non salvato') }); continue; }
      done.push(t);
      await S.logEvent(p.repo, { type: 'resumed', task: t.id, title: t.title, ...LE('Sessione ripresa da sola dopo il riavvio di VS Code') });
    } catch (e) { out.appendLine(L('Ripresa di «{0}» non riuscita: {1}', t.title, e.message)); }
  }
  if (!done.length) return;
  post({ type: 'toast', text: done.length === 1 ? L('«{0}»: sessione ripresa da sola dopo il riavvio', done[0].title) : L('{0} sessioni riprese da sole dopo il riavvio', done.length), ms: 6000 });
  await refresh();
}

// Cronologia degli stati e notifiche quando qualcosa ha bisogno di te.
async function track(p) {
  const items = [
    ...p.tasks.map(t => ({ key: t.id, ev: { task: t.id }, title: t.title, s: t.status, st: t.st, events: t.events, kind: 'task' })),
    ...p.drafts.map(d => ({ key: 'd:' + d.id, ev: { draft: d.id }, title: draftTitle(d), s: d.status, st: d.st, events: d.events, kind: 'draft' })),
  ];
  for (const it of items) {
    if (it.s) {
      const k = `${it.s.step}|${it.s.state}|${it.s.note || ''}`;
      if (!lastKey.has(it.key)) { const le = [...it.events].reverse().find(e => e.type === 'status'); if (le) lastKey.set(it.key, `${le.step}|${le.state}|${le.note || ''}`); }
      if (lastKey.get(it.key) !== k) {
        lastKey.set(it.key, k);
        const e = { type: 'status', ...it.ev, title: it.title, step: it.s.step, state: it.s.state, note: it.s.note || '' };
        await S.logEvent(p.repo, e);
        it.events.push({ at: Date.now(), ...e });
      }
    }
    const before = lastSt.get(it.key);
    lastSt.set(it.key, it.st);
    if (firstRefresh || before === undefined || before === it.st) continue;
    const sel = it.kind === 'task' ? { project: p.repo, task: it.key } : { project: p.repo, draft: it.key.slice(2), view: 'specs' };
    let msg = null, btn = L('Apri'), kind = 'ready', nkey = `ready|${it.key}`;
    if (it.st === 'you') { kind = 'answer'; nkey = `answer|${it.key}|${(it.s && (it.s.question || it.s.note)) || ''}`; msg = it.kind === 'task' ? L('«{0}» aspetta una tua risposta.', it.title) : byEng(null, L('Claude ha delle domande sulla specifica «{0}».', it.title)); btn = L('Rispondi'); }
    else if (it.st === 'stop' && it.kind === 'task' && it.s && it.s.state === 'stopped') { kind = 'stopped'; nkey = `stopped|${it.key}|${it.s.note || ''}`; msg = it.s.note ? L('«{0}» si è fermata: {1}', it.title, it.s.note) : L('«{0}» si è fermata.', it.title); }
    else if (it.st === 'done') {
      const t = it.kind === 'task' && p.tasks.find(x => x.id === it.key);
      if (t && t.altState === 'choose') {
        const ready = p.tasks.filter(x => x.id === t.id || (t.alts || []).includes(x.id)).filter(x => x.st === 'done').length;
        msg = ready > 1 ? L('«{0}» è fatta: {1} proposte pronte da confrontare.', it.title, ready) : (t.alts || []).length > 1 ? L('«{0}» è fatta. Le altre proposte lavorano ancora: puoi aspettare o tenere questa.', it.title) : L('«{0}» è fatta. L\'altra proposta lavora ancora: puoi aspettare o tenere questa.', it.title);
        btn = L('Confronta');
      } else msg = L('«{0}» è fatta: pronta da unire.', it.title);
    }
    else if (it.st === 'ready') msg = L('La specifica «{0}» è pronta.', it.title);
    if (msg) notify(kind, nkey, 'info', msg, [btn], b => { if (b) openPanel(sel); });
    // Task appena fatta: i test partono da soli; verdi, l'unione parte da sola (autoMerge). Già verdi su questo codice, o
    // rossi non per la task, senza test o con i test saltati: diretta all'unione. Rossi su questo codice: si rifanno (il
    // giro di correzione decide da lì: codice non cambiato ⇒ «non per la task»).
    if (it.kind === 'task' && it.st === 'done') {
      const t = p.tasks.find(x => x.id === it.key);
      const fresh = t && ((t.testState === 'fresh' && t.lastTest && t.lastTest.ok) || testsNotTask(t));
      if (t && t.worktree) markPending(t);
      if (t && t.worktree && hasTests(p) && !t.testSkip && !fresh && vscode.workspace.getConfiguration('maatStudio').get('autoTests', true) && doneTestsQueued.add(`${p.repo}|${t.id}`)) setTimeout(() => runTests(p, t, null, { auto: true }).catch(e => out.appendLine(L('Test automatici: {0}', e.message))), 0);
      else if (t && t.worktree) autoQueue.add(`${p.repo}\n${t.id}`);
    }
    // Conflitto passato a Claude dall'unione automatica: alla fine del suo turno la task torna fatta, e con lei i test e
    // l'unione (una volta: poi la task torna a essere solo tua)
    if (it.kind === 'task' && it.st === 'you' && before === 'run' && resolvePending.has(it.key)) {
      const t = p.tasks.find(x => x.id === it.key);
      if (t && t.worktree && !t.merged && !t.ask) { resolvePending.delete(it.key); A.writeStatus(t.worktree, { ...(t.status || {}), step: 'done', state: 'done', note: 'Conflitto risolto' }); setTimeout(() => refresh().catch(showError), 0); }
    }
    // Task nativa con un giro di correzione dei test in corso: alla fine del turno di Claude (da «al lavoro» a «tocca a
    // te», senza domande né permessi aperti) i test ripartono da soli. Le task native non tornano «fatte» da sole.
    if (it.kind === 'task' && it.st === 'you' && before === 'run' && hasTests(p) && vscode.workspace.getConfiguration('maatStudio').get('autoFixTests', true)) {
      const t = p.tasks.find(x => x.id === it.key);
      const tf = t && t.testFix;
      if (t && t.worktree && !t.merged && t.status && t.status.native && !t.ask && tf && !tf.ok && !tf.stopped) setTimeout(() => runTests(p, t, null, { auto: true }).catch(e => out.appendLine(L('Test automatici: {0}', e.message))), 0);
    }
  }
  // Sessione ferma senza motivo apparente (spesso un permesso da dare nel terminale): un avviso per volta.
  for (const t of p.tasks) {
    if (!t.idleMin) { idleWarned.delete(t.id); continue; }
    if (idleWarned.has(t.id) || firstRefresh) { idleWarned.add(t.id); continue; }
    idleWarned.add(t.id);
    const B_TERM = L('Apri il terminale');
    notify('stopped', `idle|${t.id}`, 'warn', L('«{0}»: nessuna attività di {1} da {2} minuti. Forse aspetta un permesso nel terminale.', t.title, engLabel(t.engine || currentEngine()), t.idleMin), [B_TERM, L('Apri')], b => {
      if (b === B_TERM) { const term = alive(t.id); if (term) term.show(); } else if (b) openPanel({ project: p.repo, task: t.id });
    });
  }
}

// Una notifica di un tipo (answer, testsRed, ready, stopped): solo se quel tipo è acceso e se non è già comparsa (stessa
// chiave aperta o vista da poco). Con maatStudio.notify.sound, il pannello aperto suona un breve segnale.
const notifier = ATN.createNotifier();
function notify(kind, key, level, msg, buttons, onPick) {
  const cfg = vscode.workspace.getConfiguration('maatStudio');
  if (!ATN.wants((k, d) => cfg.get(k, d), kind) || !notifier.take(key)) return false;
  if (cfg.get('notify.sound', false)) post({ type: 'chime', kind });
  const shown = (level === 'warn' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(msg, ...buttons);
  notifier.hold(key, Promise.resolve(shown).then(onPick)).catch(e => out.appendLine(e.message));
  return true;
}

// Le suite che decidono se una task è verde (attive, non «solo a richiesta») e come si descrivono: il comando, se è
// uno solo; altrimenti i nomi.
function hasTests(p) { return S.requiredSuites(p.testSuites || []).length > 0; }
function testsText(p) { const r = S.requiredSuites(p.testSuites || []); return r.length === 1 ? r[0].command : r.map(s => s.name).join(' + '); }
// Vale ancora, adesso, l'esito dei test di questa task? Ricalcolato dal disco: impronta della cartella, corse salvate
// e suite come sono ora nelle impostazioni (non quelle dell'ultimo aggiornamento del pannello).
// L'esito dei test di adesso, riletto dal disco: fresh (vale per questo codice) e ok (verdi).
async function testsNow(p, t) {
  try {
    const st = await M.taskTestState(t.worktree, await M.suitesNow(p.repo), await S.testRuns(p.repo, t.id));
    return { fresh: st.state === 'fresh', ok: st.state === 'fresh' && !!(st.last && st.last.ok) };
  } catch { return { fresh: false, ok: false }; }
}
async function testsStillFresh(p, t) {
  try { return (await M.taskTestState(t.worktree, await M.suitesNow(p.repo), await S.testRuns(p.repo, t.id))).state === 'fresh'; }
  catch { return false; }
}

// Unisce in ordine tutte le task fatte con la simulazione pulita. Si ferma al primo problema.
// «Prova insieme»: le task pronte unite in ordine in una cartella temporanea e i test lì. Restituisce true se verdi.
async function combineTest(repo, only = null) {
  const p = findProject(repo);
  if (!p) return false;
  if (!hasTests(p)) { await setTestCommand(repo); return false; }
  const ready = (only || p.order.map(id => p.tasks.find(t => t.id === id))).filter(t => t && t.st === 'done' && t.worktree);
  if (ready.length < 2) { vscode.window.showInformationMessage(L('Per provarle insieme servono almeno due task pronte.')); return false; }
  const k = `${p.repo}|insieme`;
  if (runningTests.has(k)) { post({ type: 'toast', text: L('La prova insieme è già in corso') }); return false; }
  const claim = await M.claimBusy(p.repo, 'insieme');
  if (!claim.ok) { post({ type: 'toast', text: claim.error ? L('Non riesco a segnare l\'operazione come in corso ({0}): non procedo.', claim.error.message) : claim.here ? L('La prova insieme è già in corso') : L('La prova insieme è già in corso in un\'altra finestra di VS Code'), ms: 6000 }); return false; }
  runningTests.add(k);
  post({ type: 'toast', text: L('Provo insieme {0} task: {1}', ready.length, testsText(p)) });
  out.appendLine('\n' + L('─── Prova insieme: {0} su {1} · {2}', ready.map(t => `«${t.title}»`).join(' + '), p.base, testsText(p)));
  let r;
  try { r = await C.combineAndTest(p.repo, p.base, ready, S.requiredSuites(p.testSuites), { onData: s => out.append(s) }); }
  catch (e) { showError(e); return false; }
  finally { runningTests.delete(k); claim.release(); }
  const conflict = r.stoppedAt && r.conflicts && r.conflicts.length;
  await S.logEvent(p.repo, { type: 'tests', title: 'Prova insieme', ok: !!r.ok, ...(conflict ? LE('Prova insieme: conflitto unendo «{0}»', r.stoppedAt.title) : LE('Prova insieme di {0} task: test {1}{2}{3}', ready.length, r.ok ? LK('verdi') : LK('rossi'), r.passed != null ? LK(' · {0} passati', r.passed) : '', r.failed ? LK(' · {0} falliti', r.failed) : '')) });
  out.appendLine(L('─── Prova insieme: {0}', conflict ? L('conflitto unendo «{0}» ({1})', r.stoppedAt.title, r.conflicts.join(', ')) : r.ok ? L('verdi') : r.code == null ? L('rossi') : L('rossi (uscita {0})', r.code)));
  if (conflict) vscode.window.showWarningMessage(L('Prova insieme: unendo «{0}» dopo le altre c\'è un conflitto in {1}.', r.stoppedAt.title, r.conflicts.join(', ')));
  else if (!r.ok) vscode.window.showWarningMessage(L('Insieme i test sono rossi, anche se git non vede conflitti: {0} si pestano i piedi.', ready.map(t => `«${t.title}»`).join(', ')), L('Mostra l\'uscita')).then(b => { if (b) out.show(true); });
  else post({ type: 'toast', text: L('Insieme: test verdi ({0} task)', ready.length) });
  await refresh();
  return !!r.ok && !conflict;
}

async function mergeAll(repo, { tested = false, together = false } = {}) {
  const p = findProject(repo);
  if (!p) return;
  const ready = p.order.map(id => p.tasks.find(t => t.id === id)).filter(t => t && t.st === 'done');
  const lastOf = t => t.lastTest;
  const fresh = t => t.testState === 'fresh';
  // rosse solo se l'esito è di questo codice; quelle con test scaduti o mai eseguiti si possono verificare adesso
  const red = ready.filter(t => { const r = lastOf(t); return r && !r.ok && fresh(t) && !testsNotTask(t); });
  // correttive che aspettano una task d'origine non ancora unita (e non unita prima in questa sequenza): si saltano
  const { go, waits } = M.skipWaiting(ready.filter(t => !red.includes(t)));
  const unver = hasTests(p) ? go.filter(t => !fresh(t) && t.worktree) : [];
  const waitLine = waits.length ? '\n\n' + L('Saltate perché aspettano un\'altra task: {0}.', waits.map(w => L('{0} (aspetta {1})', w.t.title, w.on.map(x => `«${x}»`).join(', '))).join(', ')) : '';
  if (!go.length) { vscode.window.showInformationMessage((red.length ? L('Le task pronte hanno i test rossi: nessuna da unire.') : L('Nessuna task pronta da unire.')) + waitLine.replace(/^\n\n/, ' ')); return; }
  const lines = go.map((t, i) => { const r = lastOf(t); return `${i + 1}. ${t.title} · +${t.adds || 0} −${t.dels || 0}${testsNotTask(t) ? L(' · test rossi, non per la task') : r && fresh(t) ? L(' · test verdi') : r ? L(' · test da rifare (il codice è cambiato)') : L(' · test non eseguiti')}`; });
  // insieme: con più task da unire (e dei test), la prova insieme verde su questo codice (task, contenuto, ordine, ramo e
  // suite) è la condizione predefinita. Senza, i pulsanti sono solo «Prova insieme, poi unisci» e la deroga esplicita
  // «Unisci senza prova insieme…», che riapre la conferma con l'avviso e si registra nella cronologia all'unione.
  const cb = go.length >= 2 && go.every(t => t.worktree) ? await C.combinedState(p.repo, p.base, go, S.requiredSuites(p.testSuites)).catch(() => ({})) : {};
  const togetherOk = cb.state === 'fresh' && cb.last && cb.last.ok;
  const needTogether = hasTests(p) && go.length >= 2 && !togetherOk;
  const waived = together === 'waived';
  const B_TOGETHER = L('Prova insieme, poi unisci'), B_WAIVE = L('Unisci senza prova insieme…'), B_RUN = L('Esegui i test e unisci'), B_NORUN = L('Unisci senza rifare i test'), B_ALL = L('Unisci tutte');
  // dopo «Esegui i test e unisci», quelle ancora da verificare (es. i test hanno cambiato il sorgente) si uniscono solo
  // con «Unisci senza rifare i test», che dice cosa fa
  const btns = needTogether && !waived ? [B_TOGETHER, B_WAIVE] : unver.length && !tested ? [B_RUN, B_NORUN] : unver.length ? [B_NORUN] : [B_ALL];
  const togetherLine = go.length < 2 ? '' : togetherOk ? '\n\n' + L('Provate insieme: test verdi su questo codice.') : cb.state === 'fresh' && cb.last ? '\n\n' + L('ATTENZIONE: provate insieme, i test erano rossi.') : cb.last && cb.why === 'config' ? '\n\n' + L('Le suite di verifica sono cambiate dopo la prova insieme: va rifatta.') : cb.last && cb.why === 'env' ? '\n\n' + L('Dopo la prova insieme sono cambiati le dipendenze installate o gli strumenti (o non sono verificabili): va rifatta.') : cb.last && cb.why === 'expired' ? '\n\n' + L('La prova insieme è di più di 7 giorni fa: va rifatta.') : cb.last ? '\n\n' + L('La prova insieme è di un codice diverso: va rifatta.') : '';
  const needLine = !needTogether ? '' : waived ? '\n\n' + L('DEROGA: unisci senza una prova insieme verde. Le regressioni che nascono solo dall\'unione non sono state cercate; la scelta resta nella cronologia.') : '\n\n' + L('Prima di unire più task serve la prova insieme verde: «{0}» la esegue (prima i test di ognuna da verificare). «{1}» unisce lo stesso, come deroga.', B_TOGETHER, B_WAIVE);
  const redLine = red.length ? '\n\n' + L('Saltate perché con i test rossi: {0}.', red.map(t => t.title).join(', ')) : '';
  const runLine = btns.includes(B_RUN) ? '\n\n' + L('«{0}»: prima i test di {1}; le rosse si saltano.', B_RUN, unver.length === 1 ? L('quella da verificare') : L('quelle {0} da verificare', unver.length)) : '';
  const pick = await vscode.window.showWarningMessage(L('Unire {0} task in {1}, in quest\'ordine?', go.length, p.base), { modal: true, detail: `${lines.join('\n')}${togetherLine}${needLine}${redLine}${waitLine}${runLine}\n\n${L('Ogni unione è controllata e simulata subito prima; al primo problema mi fermo.')}` }, ...btns);
  if (!pick) return;
  if (pick === B_WAIVE) return mergeAll(repo, { tested, together: 'waived' });
  if (pick === B_RUN) {
    for (const t of unver) await runTests(p, t);
    return mergeAll(repo, { tested: true, together });
  }
  if (pick === B_TOGETHER) {
    // prima i test di ognuna (le rosse restano fuori), poi tutte insieme
    if (!tested) for (const t of unver) await runTests(p, t);
    const p2 = findProject(repo);
    const keep = go.map(t => p2.tasks.find(x => x.id === t.id)).filter(t => t && t.worktree && !(t.testState === 'fresh' && t.lastTest && !t.lastTest.ok));
    if (keep.length >= 2 && !(await combineTest(repo, keep))) return;
    return mergeAll(repo, { tested: true, together: true });
  }
  if (needTogether && !waived) return; // senza prova insieme verde si unisce solo dopo la deroga esplicita
  const done = [];
  let stale = false, lastMerged = null, lastBase = null;
  const befores = new Map(); // ramo → la sua cima prima della prima unione di questa sequenza (MAAT-02)
  // il ramo principale resta preso per tutta la sequenza: nessun'altra unione o annullamento si infila in mezzo.
  // Le riverifiche finali (prova insieme, esito di ogni task) si fanno qui dentro, sotto i lucchetti dell'unione.
  // MAAT-03: l'impronta per la prova insieme si legge prima di prendere il ramo principale (su una cartella grande costa
  // secondi), subito prima
  const allReq = togetherOk ? S.requiredSuites(await M.suitesNow(p.repo)) : null;
  const allEnv = togetherOk ? (await envAll([p.repo], allReq))[0] : null;
  await A.withMainLock(p.repo, 'all', async ({ merge }) => {
    if (togetherOk) {
      const now = await C.combinedState(p.repo, p.base, go, allReq, { envNow: allEnv || { ok: false } }).catch(() => ({}));
      if (!(now.state === 'fresh' && now.last && now.last.ok)) {
        vscode.window.showWarningMessage(L('Non unisco: dopo la prova insieme sono cambiati il codice, il ramo o le suite. Rifai la prova insieme.'));
        stale = true;
        return;
      }
    }
    if (needTogether && waived) await S.logEvent(p.repo, { type: 'tests', title: 'Prova insieme', ok: false, waiver: true, ...LE('Deroga: unione di {0} task senza prova insieme verde ({1})', go.length, go.map(t => `«${t.title}»`).join(', ')) });
    for (const t of go) {
      const c = await A.mergeCheck(p.repo, t.id);
      if (c.problems.length) {
        vscode.window.showWarningMessage(L('Mi sono fermato a «{0}»: {1}', t.title, c.problems.join(' ')) + (done.length ? L(' Unite: {0}.', done.map(x => x.title).join(', ')) : ''));
        break;
      }
      // riverifica dell'esito dentro anche il lucchetto della task: i suoi test non possono ripartire nel frattempo
      // MAAT-05: anche i commit estranei (come «Unisci» e l'unione automatica): una verifica non riuscita non vale «nessuno»
      const check = async () => {
        if (hasTests(p) && t.worktree && fresh(t) && !(await testsStillFresh(p, t))) return L('Mi sono fermato a «{0}»: dopo gli ultimi test il codice o le suite sono cambiati, quell\'esito non vale più.', t.title);
        if (!t.branch) return null;
        const fc = await G.foreignCommits(p.repo, c.base, t.branch).catch(() => null);
        if (fc == null) return L('Mi sono fermato a «{0}»: non sono riuscito a verificare se porterebbe in «{1}» commit che non ha fatto lei (git non ha risposto). Riprova, o uniscila da sola con «Unisci».', t.title, c.base);
        if (fc > 0) return L('Mi sono fermato a «{0}»: porterebbe in «{1}» anche {2} commit che non ha fatto lei. Uniscila da sola con «Unisci», che li mostra.', t.title, c.base, fc);
        return null;
      };
      try { const rr = await busy(L('Unisco «{0}»…', t.title), () => merge(t.id, check)); if (rr && rr.commit) { lastMerged = rr.commit; lastBase = rr.base; if (!befores.has(rr.base)) befores.set(rr.base, rr.before); } } catch (e) {
        if (!e.stale) throw e;
        vscode.window.showWarningMessage(e.message + (done.length ? L(' Unite: {0}.', done.map(x => x.title).join(', ')) : ''));
        break;
      }
      done.push(t);
    }
  });
  if (stale) { await refresh(); return; }
  await refresh({ simulate: true });
  if (!done.length) return;
  if (done.every(t => fresh(t) && lastOf(t) && lastOf(t).ok)) celebrate(done);
  // unioni confermate da te: l'ultimo commit unito va su DEV da solo solo se i test coprono ogni task unita (verdi,
  // rossi già presenti sul ramo, o saltati) e la prova insieme non è stata saltata in deroga (come per «Unisci»)
  const covered = !hasTests(p) || (!(needTogether && waived) && done.every(t => t.testSkip || (fresh(t) && lastOf(t) && (lastOf(t).ok || testsNotTask(t)))));
  // MAAT-02: con i test, l'ultimo commit unito deve avere il contenuto provato (dalla prova insieme, o dai test della sola
  // task unita); altrimenti le suite si rifanno sul commit unito prima di DEV. Test saltati per scelta: come prima.
  if (covered && hasTests(p) && !done.some(t => t.testSkip)) {
    const before = befores.get(lastBase) || null;
    const known = done.length === 1 ? await testedTrees(p, done[0], before) : togetherOk && cb.last && cb.last.merged ? [await G.contentOf(p.repo, cb.last.merged).catch(() => null)].filter(Boolean) : [];
    deployAfterManual(p, done, lastMerged, before, known).catch(showError);
  } else {
    if (covered) validateHead(p.repo, lastMerged);
    afterMergeDeploy(p.repo, done).catch(showError);
  }
  const B_CLEAN = L('Togli worktree e rami');
  // l'avviso non si aspetta: il pulsante «Unisci tutte» si libera subito, anche se l'avviso finisce fra le notifiche
  Promise.resolve(vscode.window.showInformationMessage(L('Unite: {0}.', done.map(t => `«${t.title}» → ${t.base}`).join(', ')), B_CLEAN, L('Più tardi'))).then(async next => {
    if (next !== B_CLEAN) return;
    for (const t of done) { const term = terminals.get(t.id); if (term) { term.dispose(); terminals.delete(t.id); } await busy(L('Tolgo i worktree…'), () => removeTaskUI(p.repo, t.id)); }
    await refresh({ simulate: true });
  }).catch(showError);
}

// Il resoconto in un documento markdown nuovo, non salvato: si copia dove serve.
async function openReport(repo) {
  await refresh();
  const ps = model.projects.filter(p => !repo || p.repo === repo);
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: R.report(ps) });
  await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });
}

// Toglie una task; se la cartella è rimasta a metà (non è più un worktree: rimozione interrotta), la si lascia e lo si
// dice con il percorso: dentro può esserci lavoro, e cancellarla è una scelta dell'utente.
async function removeTaskUI(repo, id, opts) {
  const r = await A.removeTask(repo, id, opts);
  // la task non c'è più: anche gli allegati di una modifica che non è mai partita (quelle unite restano nel registro)
  try { const mw = await A.mainWorktree(repo); if (!(await M.loadRegistry(mw)).tasks.some(x => x.id === id)) { ATC.clear(changeStagingDir(mw, id)); ATC.clear(path.join(mw, '.maat', 'studio', 'task-attachments', id)); } } catch (e) { out.appendLine(e.message); }
  if (r && r.leftover && r.backup) {
    // resti tenuti aperti da un programma (di solito il terminale appena chiuso): si riprova per qualche secondo
    let left = r.leftover;
    for (let i = 0; i < 10 && left; i++) { await new Promise(res => setTimeout(res, 1500)); left = A.purgeDir(left); }
    if (left) {
      const B_RETRY = L('Riprova a toglierla');
      const again = () => vscode.window.showWarningMessage(L('La task è cancellata, ma la cartella {0} è rimasta: un programma la tiene aperta (un terminale, un server, l\'esplora file). Chiudilo e premi «Riprova». Il lavoro è salvato in {1}.', left, r.backup), B_RETRY).then(b => { if (b === B_RETRY && A.purgeDir(left)) again(); });
      again();
    }
  } else if (r && r.leftover) vscode.window.showWarningMessage(L('La cartella {0} è rimasta: non è più un worktree di git (rimozione interrotta). Controlla che non ci sia niente da tenere e toglila a mano.', r.leftover));
  return r;
}
// Riprende tutte le sessioni chiuse: dopo un riavvio di VS Code, un clic invece di uno per task.
async function resumeAll(repo) {
  let n = 0, tried = 0;
  const failed = [];
  for (const p of model.projects) {
    if (repo && p.repo !== repo) continue;
    // anche quelle che aspettano una risposta con il terminale chiuso (dopo un riavvio): la domanda è nella loro sessione
    // una alla volta (le richieste di conferma non si sovrappongono), ma l'errore di una non ferma le altre: prima la
    // prima che falliva interrompeva il giro, senza riprendere le successive né dire niente
    const one = async (what, fn) => { tried++; try { if (await fn()) n++; } catch (e) { failed.push(what); out.appendLine(L('Ripresa di «{0}» non riuscita: {1}', what, (e && e.message) || e)); } };
    for (const t of p.tasks) if ((t.st === 'stop' || t.st === 'you') && !t.alive && t.worktree && !t.merged) await one(t.title, () => launchClaude(t, { resume: true }));
    for (const d of p.drafts || []) if (d.st === 'stop' && !d.alive) await one(draftTitle(d), () => launchDraft(p, d, { resume: true }));
  }
  // contate solo quelle ripartite davvero: una ripresa annullata (punto non salvato) o in attesa di una scelta non vale
  post({ type: 'toast', text: !tried ? L('Nessuna sessione da riprendere') : n === tried ? L('Riprese {0} sessioni', n) : L('Riprese {0} sessioni su {1}: le altre non sono ripartite.', n, tried) + (failed.length ? ' ' + L('Con un errore: {0} (dettagli in Output › Maat Studio).', failed.map(x => `«${x}»`).join(', ')) : ''), ms: failed.length ? 9000 : undefined });
  return refresh();
}

function post(msg) { if (E2E) E2E.posted.push(msg); if (panel) panel.webview.postMessage(msg); }
// La festa per un'unione con i test verdi: coriandoli discreti nel pannello, se maatStudio.celebrate è acceso
// (il pannello la riduce a un segno di spunta con «riduci animazioni» del sistema).
function celebrate(tasks) {
  if (!vscode.workspace.getConfiguration('maatStudio').get('celebrate', true)) return false;
  post({ type: 'celebrate', titles: tasks.map(t => t.title) });
  return true;
}

function updateStatusBar() {
  const all = model.projects.flatMap(p => p.tasks);
  const drafts = model.projects.flatMap(p => p.drafts || []);
  // lo stesso stato del pannello (model.js viewOf): una task «al lavoro» che aspetta te conta fra quelle che aspettano te
  const V = t => t.view || t.st;
  const you = all.filter(t => V(t) === 'you' || V(t) === 'wait').length + drafts.filter(d => d.st === 'you' || d.view === 'wait').length;
  const idle = all.filter(t => V(t) === 'idle' || V(t) === 'unsure').length + drafts.filter(d => d.st === 'run' && (d.view === 'idle' || d.view === 'unsure')).length; // ferme, o stato non verificabile: da guardare
  const run = all.filter(t => ['run', 'bg', 'think', 'elsewhere'].includes(V(t))).length + drafts.filter(d => d.st === 'run' && !['wait', 'idle', 'unsure'].includes(d.view)).length;
  const active = all.filter(t => t.st !== 'merged');
  const pct = M.projectPercent(all); // la stessa media del pannello (senza le task non misurabili)
  statusItem.text = `$(layers) Maat${pct !== null ? ` ${pct}%` : ''}${run ? ` $(sync~spin) ${run}` : ''}${you ? ` $(bell-dot) ${you}` : ''}${idle ? ` $(warning) ${idle}` : ''}`;
  statusItem.tooltip = new vscode.MarkdownString(`**Maat Studio**\n\n${L('{0} task attive', active.length)}${pct !== null ? L(', completamento medio {0}%', pct) : ''}\n\n${L('{0} al lavoro · {1} aspettano te', run, you)}\n\n${L('Clic per aprire.')}`);
  statusItem.backgroundColor = you || idle ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  // il numero sull'icona di Maat Studio nella barra delle attività: le cose che aspettano te
  const n = ATN.badgeCount(model.projects);
  if (tasksTree) tasksTree.badge = n ? { value: n, tooltip: n === 1 ? L('1 cosa aspetta te') : L('{0} cose aspettano te', n) } : undefined;
  statusItem.show();
}

// Il giro di aggiornamento: 3 s DOPO la fine del precedente (prima ogni 3 s fissi: un aggiornamento più lungo di 3 s
// ne faceva partire subito un altro, senza pause), 10 s con la finestra di VS Code non in primo piano. Tornando alla
// finestra, uno subito. Le notifiche «tocca a te» arrivano lo stesso, al massimo 10 s dopo.
function pollDelay() { return vscode.window.state && vscode.window.state.focused === false ? 10000 : 3000; }
function startPolling() {
  if (pollTimer) return;
  let stopped = false, timer = null;
  const tick = () => { timer = null; refresh().catch(e => out.appendLine(e.message)).finally(() => { if (!stopped) timer = setTimeout(tick, pollDelay()); }); };
  timer = setTimeout(tick, pollDelay());
  const focus = vscode.window.onDidChangeWindowState ? vscode.window.onDidChangeWindowState(s => { if (s.focused && timer && !stopped) { clearTimeout(timer); tick(); } }) : null;
  pollTimer = { dispose() { stopped = true; if (timer) clearTimeout(timer); if (focus) focus.dispose(); } };
}

// ---------------- pannello ----------------
function openPanel(select) {
  if (panel) { panel.reveal(); if (select) post({ type: 'model', data: model, select }); return; }
  panel = vscode.window.createWebviewPanel('maatStudio', 'Maat Studio', vscode.ViewColumn.One, {
    enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')],
  });
  panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'icon.svg');
  panel.webview.html = html(panel.webview);
  panel.onDidDispose(() => { panel = null; });
  panel.webview.onDidReceiveMessage(m => { if (E2E) E2E.received.push(m); return onMessage(m).catch(e => showError(e, { project: m.project, id: m.id, retry: m.type === 'action' ? () => onMessage(m) : null })); });
  panel._select = select;
}

function html(webview) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const u = f => webview.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', f));
  return `<!DOCTYPE html><html lang="${uiLang()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; frame-src http://localhost:* http://127.0.0.1:* https://localhost:*;">
<link rel="stylesheet" href="${u('panel.css')}"><link rel="stylesheet" href="${u('panel-ux.css')}"><link rel="stylesheet" href="${u('panel-narrow.css')}"><link rel="stylesheet" href="${u('panel-help.css')}"></head><body>
<div id="app"><div class="boot"><span class="spin"></span> ${L('Leggo i progetti…')}</div></div><div id="tip" role="tooltip"></div><div id="modal"></div><div id="toast" role="status" aria-live="polite"></div>
<script nonce="${nonce}" src="${u('i18n/en-panel.js')}"></script>
<script nonce="${nonce}" src="${u('i18n/en-ext.js')}"></script>
<script nonce="${nonce}" src="${u('i18n/en-lib.js')}"></script>
<script nonce="${nonce}" src="${u('i18n.js')}"></script>
<script nonce="${nonce}" src="${u('md.js')}"></script>
<script nonce="${nonce}" src="${u('specq.js')}"></script>
<script nonce="${nonce}" src="${u('day.js')}"></script>
<script nonce="${nonce}" src="${u('away.js')}"></script>
<script nonce="${nonce}" src="${u('taskcolor.js')}"></script>
<script nonce="${nonce}" src="${u('attn.js')}"></script>
<script nonce="${nonce}" src="${u('panel/core.js')}"></script>
<script nonce="${nonce}" src="${u('panel/live.js')}"></script>
<script nonce="${nonce}" src="${u('panel/inbox.js')}"></script>
<script nonce="${nonce}" src="${u('panel/chrome.js')}"></script>
<script nonce="${nonce}" src="${u('panel/mode.js')}"></script>
<script nonce="${nonce}" src="${u('panel/narrow.js')}"></script>
<script nonce="${nonce}" src="${u('panel/fixes.js')}"></script>
<script nonce="${nonce}" src="${u('panel/autofix.js')}"></script>
<script nonce="${nonce}" src="${u('panel/home.js')}"></script>
<script nonce="${nonce}" src="${u('panel/project.js')}"></script>
<script nonce="${nonce}" src="${u('panel/viz.js')}"></script>
<script nonce="${nonce}" src="${u('panel/foresight.js')}"></script>
<script nonce="${nonce}" src="${u('panel/flow.js')}"></script>
<script nonce="${nonce}" src="${u('panel/specs.js')}"></script>
<script nonce="${nonce}" src="${u('panel/attach.js')}"></script>
<script nonce="${nonce}" src="${u('panel/questions.js')}"></script>
<script nonce="${nonce}" src="${u('panel/task.js')}"></script>
<script nonce="${nonce}" src="${u('panel/compare.js')}"></script>
<script nonce="${nonce}" src="${u('panel/review.js')}"></script>
<script nonce="${nonce}" src="${u('panel/timeline.js')}"></script>
<script nonce="${nonce}" src="${u('panel/replay.js')}"></script>
<script nonce="${nonce}" src="${u('panel/convsearch.js')}"></script>
<script nonce="${nonce}" src="${u('panel/attention.js')}"></script>
<script nonce="${nonce}" src="${u('panel/board.js')}"></script>
<script nonce="${nonce}" src="${u('panel/tour.js')}"></script>
<script nonce="${nonce}" src="${u('panel/celebrate.js')}"></script>
<script nonce="${nonce}" src="${u('panel/help.js')}"></script>
<script nonce="${nonce}" src="${u('panel/advice.js')}"></script>
<script nonce="${nonce}" src="${u('panel/render.js')}"></script>
<script nonce="${nonce}" src="${u('panel/studio-save.js')}"></script>
<script nonce="${nonce}" src="${u('panel/deploy-setup.js')}"></script>
<script nonce="${nonce}" src="${u('panel/setup.js')}"></script>
<script nonce="${nonce}" src="${u('panel/dictation.js')}"></script>
<script nonce="${nonce}" src="${u('panel/events.js')}"></script>
<script nonce="${nonce}" src="${u('panel/messages.js')}"></script>
<script nonce="${nonce}" src="${u('panel/palette.js')}"></script>
<script nonce="${nonce}" src="${u('panel/main.js')}"></script></body></html>`;
}

// ---------------- azioni dal pannello ----------------
function findTask(projectRepo, id) {
  const p = model.projects.find(x => x.repo === projectRepo) || model.projects.find(x => x.tasks.some(t => t.id === id));
  return p ? { p, t: p.tasks.find(t => t.id === id) } : { p: null, t: null };
}
function findProject(repo) { return model.projects.find(x => x.repo === repo) || null; }
const TLH = TH.create({ vscode, post, busy, alive, starting: id => launching.has(id), out, findTask, baseScheme: BASE_SCHEME, UserError: A.UserError });
const RPH = RP.host({ vscode, post, baseScheme: BASE_SCHEME, UserError: A.UserError });
const SRH = SRV.host({ vscode, post, refresh: o => refresh(o), openTerminal, alive, agentExe, hooks: () => nativeHooks({ native: false }).settings, ready: () => READY, maatFor, currentEngine, engLabel, findTask, CX, log: s => out.appendLine(s), UserError: A.UserError });
const PRH = PRL.host({ vscode, post, busy, refresh: () => refresh(), out, UserError: A.UserError, isDirty: wt => A.isDirty(wt), description: (p, t) => RV.prDescription(t, p), setLinks: (repo, id, prs) => ghLinks.set(`${repo}|${id}`, { at: Date.now(), prs, published: true }) });
// Comandi sulla task dalla tavolozza: quella del file aperto, altrimenti si sceglie fra le task con un worktree.
async function taskFor(arg) {
  if (arg && arg.project && arg.id) { const f = findTask(arg.project, arg.id); if (f.t) return f; }
  const ed = vscode.window.activeTextEditor, hit = ed && taskOfUri(ed.document.uri);
  if (hit) return findTask(hit.p.repo, hit.t.id);
  const items = model.projects.flatMap(p => p.tasks.filter(t => t.worktree && t.st !== 'merged').map(t => ({ label: t.title, description: p.name, detail: t.branch, p, t })));
  if (!items.length) { vscode.window.showInformationMessage(L('Nessuna task aperta con un worktree.')); return null; }
  const pick = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { placeHolder: L('Quale task?') });
  return pick ? { p: pick.p, t: pick.t } : null;
}
// «Aggiorna dal main»: i conflitti si affidano all'agente con lo stesso messaggio del pannello («say»), riaprendo la sessione se serve
const UBX = UBH.create({ vscode, post, busy, alive, findTask, showError: e => showError(e), say: async (p, t, text) => {
  // nel terminale aperto, o riprendendo la sessione con il messaggio come primo prompt (null: non è arrivato)
  if (!await deliverToAgent(t, text)) throw new A.UserError(byEng(t, L('Il terminale di Claude è chiuso: riprendi la task, poi riprova.')));
  backToWork(t, 'Al lavoro sul tuo messaggio');
  await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, ...LE('Messaggio a Claude: {0}', text) });
  return refresh();
} });

// Errori: il messaggio di sempre, con i pulsanti che sistemano le cause comuni (lib/errors.js); per gli errori non
// previsti anche la causa, in una riga. at (facoltativo): { project, id, retry } dell'azione che è fallita.
function showError(e, at = {}) {
  // un percorso dei metadati non sicuro (lib/studio.js, guardMeta) non è un difetto di Maat Studio: si dice com'è
  const user = e instanceof A.UserError || (e && e.code === 'EUNSAFEMETA');
  if (!user) out.appendLine(e.stack || e.message);
  const info = fixInfo(e, at);
  const text = user ? e.message : `Maat Studio: ${info ? ERR.describe(e, info) : String(e.message).split('\n')[0]}`;
  const labels = info ? info.actions.map(x => x.label) : [];
  const shown = (user ? vscode.window.showWarningMessage : vscode.window.showErrorMessage)(text, ...labels);
  // anche nel pannello, in cima alla vista, con gli stessi pulsanti (media/panel/fixes.js)
  if (info && info.actions.length) post({ type: 'fixable', text: String(e.message).split('\n')[0], cause: info.cause, actions: info.actions, project: at.project || '', id: at.id || null });
  if (labels.length && shown && shown.then) shown.then(pick => { const a = pick && info.actions.find(x => x.label === pick); if (a) return runFix(a.id, { ...at, setting: info.setting }); }).catch(x => out.appendLine(x.message));
  return info;
}
// La classificazione di un errore, con le sole azioni che hanno senso qui (una task, un «riprova»).
function fixInfo(e, at = {}) {
  const has = !!(at.id && findTask(at.project, at.id).t);
  return ERR.classify(e, { task: has, retry: !!at.retry });
}
// Esegue un'azione di correzione: dai pulsanti delle notifiche e da quelli del pannello (azione «fix»).
async function runFix(id, at = {}) {
  const p = at.project ? findProject(at.project) : model.projects[0];
  const f = at.id ? findTask(at.project, at.id) : {};
  switch (id) {
    case 'setup': return setupAll(p && p.repo);
    case 'recheck': await recheck(); return refresh();
    case 'installGit': return vscode.env.openExternal(vscode.Uri.parse('https://git-scm.com/downloads'));
    case 'openSettings': return vscode.commands.executeCommand('workbench.action.openSettings', at.setting || 'maatStudio');
    case 'openFolder': { const dir = (f.t && f.t.worktree && fs.existsSync(f.t.worktree)) ? f.t.worktree : p && p.repo; if (dir) return vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(dir)); return; }
    case 'addProject': return addProject();
    case 'projectTerminal': { if (!p) return; const term = vscode.window.createTerminal({ name: `git · ${p.name}`, cwd: p.repo }); term.show(); return; }
    case 'showTerminal': if (f.t) return onMessage({ type: 'action', action: 'terminal', project: f.p.repo, id: f.t.id }); return;
    case 'showOutput': out.show(true); return;
    case 'rerunTests': if (f.t) return runTests(f.p, f.t); return;
    case 'retry': if (typeof at.retry === 'function') return at.retry(); return refresh();
    case 'refresh': return refresh({ simulate: true });
    case 'openScm': return vscode.commands.executeCommand('workbench.view.scm');
    case 'askResolve': if (f.t) return onMessage({ type: 'action', action: 'askResolve', project: f.p.repo, id: f.t.id }); return;
    case 'setTestCommand': if (p) return setTestCommand(p.repo); return;
    case 'detectTests': if (p) return AFX.detectTests(p.repo); return;
    case 'autofix': if (p) return AFX.fixAll(p.repo); return;
    // gh auth login con le scelte già fatte (github.com, https, browser): resta solo il codice da copiare, che gh mostra
    // nel terminale. Prima: il comando scritto senza Invio, con tre domande dopo.
    case 'ghLogin': {
      const term = vscode.window.createTerminal({ name: 'GitHub', cwd: p ? p.repo : undefined }); term.show();
      term.sendText('gh auth login --hostname github.com --git-protocol https --web', true);
      Promise.resolve(vscode.window.showInformationMessage(L('Accesso a GitHub nel terminale «GitHub»: copia il codice che compare, premi Invio per aprire il browser e incollalo lì. Poi riprova.'))).catch(() => {});
      return;
    }
  }
}
// Progetti che non si leggono (p.error): la causa e le azioni, per il riquadro del pannello.
function projectFixes(projects) {
  for (const p of projects) if (p.error) p.errorFix = ERR.classify({ message: p.error }, { task: false, retry: true }) || { code: '', cause: '', actions: [{ id: 'retry', label: ERR.ACTION_LABEL.retry() }, { id: 'showOutput', label: ERR.ACTION_LABEL.showOutput() }] };
  return {};
}
// Pannello essenziale o completo (lib/panelmode.js) e «Mostra di più» della panoramica, ricordato per utente.
function panelModeModel() {
  const mode = PM.resolve(vscode.workspace.getConfiguration('maatStudio').get('panelMode', 'auto'), ctx.globalState, PROJECTS_KEY);
  return { panelMode: mode, overviewMore: !!ctx.globalState.get(PM.KEY_MORE, false) };
}

async function busy(text, fn) {
  post({ type: 'model', data: { ...model, busy: text } });
  try { return await fn(); } finally { await refresh({ simulate: true }); }
}

// Prima di avviare Claude: se Maat manca, /maat:change e /maat:spec non esisterebbero. Si chiede, non si blocca.
async function maatGate(repo, mode = 'change') {
  if (mode === 'free') return true; // Claude Code nativo: Maat non serve
  const p = findProject(repo);
  const e = p && (p.env || []).find(x => (x.key === 'maat' || x.key === 'maat-old') && x.level === 'error');
  if (!e) return true;
  const B_HOW = L('Mostrami come installarlo'), B_ANYWAY = L('Avvia lo stesso');
  const b = await vscode.window.showWarningMessage(`${e.title} (${p.name})`, { modal: true, detail: `${e.text}\n\n${L('Claude partirà lo stesso, ma senza Maat non scriverà lo stato e il pannello non vedrà le fasi.')}` }, B_HOW, B_ANYWAY);
  if (b === B_ANYWAY) return true;
  if (b === B_HOW) await refresh({ select: { project: p.repo, view: 'overview' } });
  return false;
}

// Da quale ramo parte una task. Le task partono dal ramo principale (main, o quello scelto per il progetto) e lì si
// uniscono. Se la cartella del progetto è su un altro ramo con lavoro che il principale non ha (develop, un ramo di
// funzione), Claude non lo vedrebbe e potrebbe fonderlo da sé nella task: lo si chiede prima, una volta per coppia di rami.
async function baseGate(repo, opts = {}) {
  if (opts.fromTaskId || opts.fromCommit || opts.waitForId) return true;
  const base = await G.mainBranch(repo);
  const { branch, ahead } = await G.aheadOfBase(repo, base);
  if (!branch || !ahead) return true;
  const st = await S.loadSettings(repo);
  if (st.baseAck === `${branch}>${base}`) return true;
  const B_USE = L('Usa «{0}» come ramo principale', branch), B_KEEP = L('Parti da «{0}»', base);
  const b = await vscode.window.showWarningMessage(L('La cartella del progetto è sul ramo «{0}», {1} commit avanti a «{2}».', branch, ahead, base), { modal: true, detail: L('Le task partono da «{0}» e si uniscono in «{0}»: Claude non vedrebbe il lavoro di «{1}», e unendo una task che lo contiene finirebbe tutto in «{0}». Se lavori su «{1}», sceglilo come ramo principale del progetto (si cambia dalla scheda Git della Panoramica).', base, branch) }, B_USE, B_KEEP);
  if (b === B_USE) { await S.saveSettings(repo, { ...st, baseBranch: branch }); return true; }
  if (b === B_KEEP) { await S.saveSettings(repo, { ...st, baseAck: `${branch}>${base}` }); return true; }
  return false;
}

// Scelta di un ramo (partenza o unione): i rami locali, con in testa quello proposto. Un ramo solo: nessuna domanda.
// null = annullato. hints: { [ramo]: descrizione } per dire perché un ramo è proposto.
// create: in fondo «+ Nuovo ramo…» (nasce dal ramo principale del progetto; sempre la scelta, anche con un ramo solo).
async function pickBranch(repo, { title, placeHolder, first, hints = {}, create = false }) {
  const { all, current, project } = await A.localBranches(repo);
  const order = [...new Set([first, current, project, ...all].filter(b => b && all.includes(b)))];
  if (order.length <= 1 && !create) return order[0] || first || project;
  const desc = b => [hints[b], b === current ? L('aperto nella cartella principale') : '', b === project ? L('ramo principale del progetto') : ''].filter(Boolean).join(' · ');
  const NEW = { label: `$(add) ${L('Nuovo ramo…')}`, description: L('creato da {0}', project), b: null, create: true };
  const pick = await vscode.window.showQuickPick([...order.map((b, i) => ({ label: `$(git-branch) ${b}`, description: desc(b), detail: i === 0 ? L('Proposto') : undefined, b })), ...(create ? [NEW] : [])], { title, placeHolder, ignoreFocusOut: true });
  if (!pick) return null;
  return pick.create ? newBranch(repo, project) : pick.b;
}
// Un ramo nuovo, creato da «from» (git branch: la cartella principale resta sul suo ramo). Il nome lo controlla git
// (check-ref-format); un nome che c'è già, o non valido, si dice e non si crea niente. null = annullato.
async function newBranch(repo, from) {
  const { all } = await A.localBranches(repo);
  const name = await vscode.window.showInputBox({ title: L('Nuovo ramo (da {0})', from), prompt: L('Il nome del ramo, per esempio feature/coupon'), ignoreFocusOut: true,
    validateInput: v => { const n = String(v || '').trim(); return !n ? L('Scrivi un nome') : all.includes(n) ? L('Il ramo {0} c\'è già: sceglilo dall\'elenco', n) : /^-|\s|\.\.|[~^:?*[\\]|@\{|\.lock$|\/$|^\/|\.$/.test(n) ? L('Nome non valido per git') : null; } });
  const n = String(name || '').trim();
  if (!n) return null;
  const ok = await G.git(repo, ['check-ref-format', '--branch', n], { allowFail: true });
  if (ok.code !== 0) { post({ type: 'toast', text: L('«{0}» non è un nome valido per un ramo di git.', n), ms: 7000 }); return null; }
  const r = await G.git(repo, ['branch', '--', n, from], { allowFail: true });
  if (r.code !== 0) { post({ type: 'toast', text: L('Non ho creato il ramo {0}: {1}', n, String(r.stderr || '').trim().slice(0, 200)), ms: 9000 }); return null; }
  post({ type: 'toast', text: L('Creato il ramo {0} da {1}.', n, from) });
  return n;
}
// Da quale ramo parte una task nuova: il ramo principale del progetto (quello in testata, «Cambia» lì o nella scheda
// Git), o quello scelto nella specifica (draftBase). Senza domande: «Avvia» avvia (0.18.10). Le modifiche si uniranno
// nello stesso ramo (all'unione si può scegliere un altro).
async function pickStart(repo, opts) {
  if (opts.fromTaskId || opts.fromCommit || opts.waitForId || opts.base) return true;
  const { current, project } = await A.localBranches(repo);
  const b = project || current;
  if (b) opts.base = b;
  return true;
}
async function startTask(repo, opts, select = true) {
  if (!(await pickStart(repo, opts))) return null;
  // modalità mancante: quella predefinita (nativa), mai il valore interno della libreria
  const mode = opts.mode === 'free' || opts.mode === 'change' ? opts.mode : taskMode();
  if (opts.attempts === 2) return startAttempts(repo, { ...opts, mode }, select);
  const created = await busy(L('Creo il worktree…'), () => A.createTask(repo, { ...opts, mode }));
  if (created.worktree) {
    const nt = findTask(repo, created.id).t || { ...created };
    // la task c'è anche se l'agente non parte (punto annullato, motore non pronto): lo si dice, non «Avviata»
    if (await launchClaude(nt)) post({ type: 'toast', text: opts.base ? L('Avviata «{0}», dal ramo «{1}»', created.title, opts.base) : L('Avviata «{0}»', created.title) });
    else post({ type: 'toast', text: L('«{0}» è creata ma l\'agente non è partito: avvialo con «Riprendi» quando vuoi.', created.title), ms: 8000 });
  } else post({ type: 'toast', text: L('«{0}» parte quando l\'altra task è unita', created.title) });
  if (select) await refresh({ select: { project: repo, task: created.id, view: 'flow', soft: true } });
  return created;
}

function startOpts(a) {
  const o = {};
  if (a.other && a.start === 'wait') o.waitForId = a.other;
  if (a.other && a.start === 'from') o.fromTaskId = a.other;
  if (A.STOPS.includes(a.stopAt)) o.stopAt = a.stopAt;
  if (a.attempts === 2 || a.attempts === '2') { o.attempts = 2; o.engines = pairEngines(a.engines); }
  return o;
}

// Due tentativi a confronto: i motori scelti nel pannello, solo se pronti tutti e due; altrimenti il motore in uso per
// entrambi (una task con un motore che non è pronto non partirebbe).
function pairEngines(list) {
  const cur = currentEngine();
  const both = READY.claude === true && READY.codex === true;
  const e = Array.isArray(list) ? list : [];
  return [0, 1].map(i => (both && A.ENGINE_IDS.includes(e[i]) ? e[i] : cur));
}
async function startAttempts(repo, opts, select) {
  const { attempts, engines, ...rest } = opts;
  const [a, b] = await busy(L('Creo i due worktree…'), () => A.createAttempts(repo, rest, engines || pairEngines()));
  if (a.worktree) {
    // allSettled: l'errore di un avvio non nasconde l'esito dell'altro (si dice quanti sono partiti)
    const terms = (await Promise.allSettled([a, b].map(x => launchClaude(findTask(repo, x.id).t || { ...x }))))
      .map((r, i) => { if (r.status === 'fulfilled') return r.value; out.appendLine(L('Avvio di «{0}» non riuscito: {1}', [a, b][i].title, (r.reason && r.reason.message) || r.reason)); return null; });
    const ok = terms.filter(Boolean).length;
    if (ok < 2) post({ type: 'toast', text: ok ? L('Due tentativi di «{0}» creati, uno solo è partito: avvia l\'altro con «Riprendi».', a.title) : L('Due tentativi di «{0}» creati, nessuno è partito: avviali con «Riprendi».', a.title), ms: 8000 });
    else post({ type: 'toast', text: a.engine && b.engine && a.engine !== b.engine ? L('Avviati due tentativi di «{0}»: {1} contro {2}. Alla fine li confronti fianco a fianco.', a.title, engLabel(a.engine), engLabel(b.engine)) : L('Avviati due tentativi di «{0}». Alla fine li confronti fianco a fianco.', a.title), ms: 7000 });
  } else post({ type: 'toast', text: L('I due tentativi di «{0}» partono quando l\'altra task è unita', a.title) });
  if (select) await refresh({ select: { project: repo, task: a.id, view: 'flow', soft: true } });
  return a;
}

// Le cartelle nel gestore di file del sistema (lib/reveal.js). Una cartella sparita è un errore con le sue correzioni (lib/errors.js).
function folderParts(repo, taskId) {
  const p = findProject(repo);
  if (!p) throw new A.UserError(L('Progetto non trovato'));
  const t = taskId ? findTask(p.repo, taskId).t : null;
  if (taskId && !t) throw new A.UserError(L('La task non esiste più'));
  return { p, t };
}
function revealFolder(repo, taskId) {
  const { p, t } = folderParts(repo, taskId);
  return vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(REV.folderOf(p, t)));
}
async function copyFolderPath(repo, taskId) {
  const { p, t } = folderParts(repo, taskId);
  const dir = REV.pathOf(p, t);
  if (!dir) throw new A.UserError(L('La task non ha ancora un worktree.'));
  await vscode.env.clipboard.writeText(dir);
  post({ type: 'toast', text: L('Percorso copiato: {0}', dir) });
}
// Dall'albero, dal menu del pannello o dalla tavolozza dei comandi (senza argomento: si sceglie progetto o task).
async function folderTarget(arg) {
  const x = REV.argOf(arg);
  if (x) return x;
  const items = model.projects.flatMap(p => [{ label: p.name, description: p.repo, repo: p.repo, task: null }, ...p.tasks.filter(t => t.worktree && t.st !== 'merged').map(t => ({ label: `$(git-branch) ${t.title}`, description: p.name, detail: t.worktree, repo: p.repo, task: t.id }))]);
  if (!items.length) { vscode.window.showInformationMessage(L('Nessun progetto: aggiungine uno dal pannello.')); return null; }
  return items.length === 1 ? items[0] : (await vscode.window.showQuickPick(items, { placeHolder: L('Quale cartella?') })) || null;
}
async function onMessage(m) {
  if (m.type === 'ready') {
    post({ type: 'model', data: model, select: panel && panel._select });
    if (panel && panel._newSpec) { panel._newSpec = false; post({ type: 'newSpec' }); } return refresh({ simulate: true }); }
  if (m.type === 'predict') {
    const p = findProject(m.project);
    post({ type: 'predict', hits: p ? M.predictOverlap(m.request || '', p.tasks) : [] });
    return;
  }
  if (m.type === 'files') {
    const p = findProject(m.project);
    if (!p) return;
    let c = filesCache.get(p.repo);
    if (!c || Date.now() - c.at > 60000) { c = { at: Date.now(), files: await G.trackedFiles(p.repo) }; filesCache.set(p.repo, c); }
    post({ type: 'files', project: p.repo, files: c.files });
    return;
  }
  if (ATTACH_MSGS.has(m.type)) return onAttach(m);
  if (m.type === 'saveDraft') {
    const p = findProject(m.project);
    if (!p) return;
    // Si fonde con quella salvata: il pannello non conosce i campi della sessione (sessionId, taskId…).
    if (m.draft && !m.draft.id && m.tmp && tmpDrafts.has(m.tmp)) m.draft.id = tmpDrafts.get(m.tmp); // già nata con un allegato
    const prevD = m.draft && m.draft.id ? await S.getDraft(p.repo, m.draft.id) : null;
    const d = await S.saveDraft(p.repo, { ...(prevD || {}), ...m.draft });
    const at = Date.now(); // dopo la scrittura: un modello letto dopo quest'ora contiene la bozza
    post({ type: 'draftSaved', id: d.id, tmp: m.tmp, at });
    rememberTmp(m.tmp, d.id);
    if (m.refresh) await refresh();
    return;
  }
  if (m.type === 'search') { // ricerca nelle conversazioni (lib/search.js): un progetto, o tutti
    const ps = m.project && m.project !== '*' ? [findProject(m.project)].filter(Boolean) : model.projects;
    post({ type: 'searchResults', seq: m.seq, scope: m.scope || '', ...await SR.search(ps, String(m.q || ''), { limit: m.limit }) });
    return;
  }
  if (m.type !== 'action') return;
  return guardedAction(m);
}
// Le operazioni lunghe o da non ripetere: finché una gira, lo stesso pulsante (stessa azione, stessa task o bozza) è spento
// nel pannello (media/panel/core.js markBusy) e un secondo clic arrivato comunque non la rilancia.
const LONG_ACTIONS = new Set(['askChange', 'createTask', 'draftToTask', 'alt', 'merge', 'mergeAll', 'revert', 'remove', 'keepAlt', 'review', 'secondReview', 'openPr', 'gitPush', 'gitPull', 'askAnswer', 'draftAskAnswer', 'reviewAskAnswer', 'compareAskAnswer', 'taskEnter', 'draftEnter', 'resume', 'resumeAll', 'compare', 'answer', 'draftReply', 'draftSay', 'answers', 'askResolve', 'fixTests', 'runSuite', 'combineTest', 'updateBase', 'deploy', 'deploySetup', 'lostRestore', 'lostForget']);
const inflight = new Map();
const inflightKey = m => `${m.action}|${(m.id || (m.arg && typeof m.arg === 'object' && m.arg.id) || '').toString().slice(0, 200)}`;
function postInflight() { model.inflight = [...inflight.keys()]; post({ type: 'inflight', keys: model.inflight }); }
async function guardedAction(m) {
  if (!LONG_ACTIONS.has(m.action)) return doAction(m);
  const k = inflightKey(m);
  if (inflight.has(k)) { postInflight(); return; }
  inflight.set(k, Date.now()); postInflight();
  try { return await doAction(m); } finally { inflight.delete(k); postInflight(); }
}
async function doAction(m) {
  const a = m.arg || {};
  switch (m.action) {
    // la cartella del progetto, o il worktree della task, nel gestore di file del sistema; oppure il percorso negli appunti
    case 'reveal': return revealFolder(m.project, m.id);
    case 'copyPath': return copyFolderPath(m.project, m.id);
    case 'addProject': return addProject();
    case 'simulate': return busy(L('Simulo le unioni…'), async () => {});
    case 'createTask': { const mode = a.mode === 'free' || a.mode === 'change' ? a.mode : taskMode(); if (!await maatGate(m.project, mode)) return; return startTask(m.project, { request: a.request, mode, depth: a.depth, ...startOpts(a) }); }
    case 'specStart': if (!await maatGate(m.project)) return; return specStart(m.project, a);
    case 'resumeAll': return resumeAll(m.project || null);
    case 'report': return openReport(m.project || null);
    case 'mergeAll': return mergeAll(m.project);
    case 'combineTest': return combineTest(m.project);
    case 'deploy': return deployRun(m.project, m.arg === 'prod' ? 'prod' : 'dev');
    case 'deploySetup': return deploySetup(m.project, m.arg === 'prod' ? 'prod' : 'dev');
    case 'deploySave': return deploySave(m.project, a.env === 'prod' ? 'prod' : 'dev', a.cmd, a.url);
    case 'deployAsk': return deployAsk(m.project, a.env === 'prod' ? 'prod' : 'dev');
    case 'openDeployUrl': { const p = findProject(m.project), u = p && (p.deployUrl || {})[m.arg === 'prod' ? 'prod' : 'dev']; if (u && /^https?:\/\/\S+$/.test(u)) await vscode.env.openExternal(vscode.Uri.parse(u)); return; }
    case 'deployHide': return deployHide(m.project, String(m.id || ''));
    // task con la cartella cancellata a mano (pannello: lostBox)
    case 'lostRestore': {
      const r = await busy(L('Ricreo la cartella…'), () => A.restoreTask(m.project, String(m.id || '')));
      post({ type: 'toast', text: L('Cartella ricreata dal ramo {0}: la task è di nuovo al suo posto.', r.branch) });
      return refresh();
    }
    case 'lostForget': {
      const r = await A.forgetTask(m.project, String(m.id || ''));
      post({ type: 'toast', text: r.branch ? L('Tolta dalla lista. Il ramo {0} resta in git.', r.branch) : L('Tolta dalla lista.') });
      return refresh();
    }
    case 'fixCombined': return fixCombined(m.project);
    case 'setRules': {
      const p = findProject(m.project); if (!p) return;
      const s = await S.loadSettings(p.repo);
      if (String(a.text || '').trim()) s.rules = String(a.text).trim(); else delete s.rules;
      await S.saveSettings(p.repo, s);
      post({ type: 'toast', text: s.rules ? L('Regole salvate: valgono per le prossime specifiche') : L('Regole tolte') });
      return refresh();
    }
    case 'draftToTask': if (!await maatGate(m.project, a.mode === 'free' || a.mode === 'change' ? a.mode : taskMode())) return; return draftToTask(m.project, a);
    case 'draftResume': { const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id); if (d) launchDraft(p, d, { resume: !alive('d:' + d.id) }); return refresh(); }
    case 'draftTerminal': { const t = alive('d:' + a.id); if (t) t.show(); else { const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id); if (d) launchDraft(p, d, { resume: true, focus: true }); } return; }
    // Claude è fermo (pannello: draftStuck in specs.js): l'Invio che mancava, o una risposta a quello che ha scritto nel terminale
    case 'draftAskAnswer': {
      // come askAnswer, per la sessione di una bozza: gli stessi tasti, solo se la richiesta è ancora quella che vedevi
      const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id), term = alive('d:' + a.id);
      if (!d || !term) { post({ type: 'toast', text: byEng(d, L('La sessione di Claude è chiusa: riprendila dalla specifica.')) }); return refresh(); }
      const [what, seen] = String(a.arg || '').split('@');
      const cur = () => { const p2 = findProject(m.project), d2 = p2 && p2.drafts.find(x => x.id === a.id); return d2 && d2.ask; };
      const sess = () => { const p2 = findProject(m.project), d2 = p2 && p2.drafts.find(x => x.id === a.id); return (d2 && d2.sessionId) || null; };
      if (!await answerAsk({ what, seen, engine: draftEngine(d), termKey: 'd:' + a.id, term, current: cur, who: d, session: sess })) return refresh();
      try { S.writeMeta(path.join(S.draftWorkDir(p.repo, d.id), '.maat', 'studio', 'ask-done.json'), JSON.stringify({ at: Date.now() })); } catch { /* il riquadro sparisce quando Claude va avanti */ }
      await S.logEvent(p.repo, { type: 'answer', draft: d.id, ...LE('Risposta nel terminale dal pannello: {0}', String(a.arg || '').slice(0, 40)) });
      return refresh();
    }
    case 'draftEnter': { const t = alive('d:' + a.id), p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id); if (!t || !d) { post({ type: 'toast', text: byEng(d, L('La sessione di Claude è chiusa: riprendila dalla specifica.')) }); return refresh(); } t.sendText('\r', false); watchDelivery('d:' + d.id, p.repo, draftTitle(d), draftEngine(d)); return refresh(); }
    case 'draftReply': {
      const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id), text = oneLine(String(a.text || ''));
      if (!d || !text) return;
      const t = alive('d:' + d.id);
      if (t) { sayLine(t, text); watchDelivery('d:' + d.id, p.repo, draftTitle(d), draftEngine(d)); } else launchDraft(p, d, { resume: true, say: text });
      return refresh();
    }
    case 'draftSay': {
      const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id);
      if (!d) return;
      // Claude rivede la specifica: la bozza torna «al lavoro» finché non riscrive lo stato. Solo se la richiesta parte
      // davvero (terminale aperto, o sessione ripresa): con il motore non pronto o la scelta della sessione annullata la
      // bozza restava «al lavoro» senza nessuna sessione.
      const working = () => S.writeJson(path.join(S.draftWorkDir(p.repo, d.id), 'status.json'), { ...(d.status || {}), step: 'write', state: 'running', note: 'Claude rivede la specifica', questions: undefined });
      const t = alive('d:' + d.id);
      if (t) { working(); t.show(); sayLine(t, oneLine(a.text)); watchDelivery('d:' + d.id, p.repo, draftTitle(d), draftEngine(d)); }
      else launchDraft(p, d, { resume: true, say: oneLine(a.text), settle: x => { if (x) { working(); refresh(); } } }); // se non parte, launchDraft ha già detto perché
      return refresh();
    }
    // da quale ramo partirà la task di questa specifica: si sceglie fra i rami locali e si ricorda nella bozza
    case 'draftBase': {
      const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id);
      if (!d) return;
      const b = await pickBranch(p.repo, { title: L('Da quale ramo parte «{0}»?', Q.titleOf(d) || L('la specifica')), placeHolder: L('La task lavora su una copia di questo ramo e alla fine si unisce di nuovo qui'), first: d.startBase || p.base, hints: {}, create: true });
      if (!b) return;
      await S.saveDraft(p.repo, { ...(await S.getDraft(p.repo, d.id)), startBase: b === p.base ? null : b });
      return refresh();
    }
    case 'draftOpenSpec': { const p = findProject(m.project); if (p) await vscode.window.showTextDocument(vscode.Uri.file(path.join(S.draftWorkDir(p.repo, a.id), 'spec.md')), { preview: false }); return; }
    case 'draftDelete': return draftDelete(m.project, a.id);
    case 'answers': return sendAnswers(m.project, a);
    case 'voice': return voice(m.project, a);
    case 'dictate': return dictate(a);
    case 'dictateStop': return dictateStop();
    case 'dictateCancel': return dictateCancel();
    case 'setDictation': return setDictation(a && a.id);
    case 'setTaskMode': return setTaskMode(a && a.id);
    case 'setLanguage': return setLanguage(a && a.id);
    case 'setOpenAIKey': return setOpenAIKey();
    case 'setTestCommand': return setTestCommand(m.project);
    case 'autofixAll': return AFX.fixAll(m.project);
    case 'autofix': return AFX.fixAll(m.project, typeof m.arg === 'string' ? m.arg : a.id || null);
    case 'gitPush': return gitSync(m.project, 'push');
    case 'gitPull': return gitSync(m.project, 'pull');
    case 'ghIssues': return issueToTask(m.project);
    case 'ghLinks': return loadGhLinks(m.project, a);
    // il ramo principale del progetto: da qui partono le task e qui si uniscono (scheda Git della Panoramica)
    case 'setBaseBranch': {
      const p = findProject(m.project); if (!p) return;
      const r = await G.git(p.repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], { allowFail: true });
      const names = r.stdout.split(/\r?\n/).filter(x => x && !x.startsWith('maat/'));
      const st = await S.loadSettings(p.repo);
      const AUTO = L('Automatico (main o master)');
      const NEWB = L('+ Nuovo ramo…');
      let pick = await vscode.window.showQuickPick([AUTO, ...names, NEWB].map(n => ({ label: n, description: n === p.base ? L('attuale') : n === NEWB ? L('creato da {0}', p.base) : '' })), { placeHolder: L('Ramo principale di «{0}»: le task nuove partono da qui e qui si uniscono', p.name) });
      if (!pick) return;
      if (pick.label === NEWB) { const n = await newBranch(p.repo, p.base); if (!n) return refresh(); pick = { label: n }; }
      const next = { ...st }; if (pick.label === AUTO) delete next.baseBranch; else next.baseBranch = pick.label;
      await S.saveSettings(p.repo, next);
      const open = (p.tasks || []).filter(x => x.st !== 'merged').length;
      post({ type: 'toast', text: open ? L('Ramo principale: {0}. Vale anche per le task già aperte (confronto e unione).', pick.label === AUTO ? L('automatico') : pick.label) : L('Ramo principale: {0}.', pick.label === AUTO ? L('automatico') : pick.label), ms: 7000 });
      return refresh();
    }
    // la pagina web del remoto (scheda Git della Panoramica): l'indirizzo lo ricalcola l'estensione, non arriva dal pannello
    case 'openRemote': { const p = findProject(m.project), w = p && p.sync && p.sync.web; if (w && /^https?:\/\/[^\s]+$/.test(w)) await vscode.env.openExternal(vscode.Uri.parse(w)); return; }
    case 'openGh': { const u = String(a.url || ''); if (/^https:\/\/github\.com\/[^\s]+$/.test(u)) await vscode.env.openExternal(vscode.Uri.parse(u)); return; }
    case 'copy': await vscode.env.clipboard.writeText(String(a.text || '')); post({ type: 'toast', text: L('Copiato: incollalo in un terminale') }); return;
    case 'envRecheck': return recheck(a && (a.engine === 'codex' || a.engine === 'claude') ? [a.engine] : ['claude', 'codex']);
    case 'setup': return setupAll(m.project, a && a.engine);
    case 'setEngine': {
      const id = (a && a.engine) === 'codex' ? 'codex' : 'claude';
      if (READY[id] !== true) {
        const go = await vscode.window.showWarningMessage(L('{0} non è ancora configurato: non posso usarlo.', engLabel(id)), { modal: true, detail: L('Configuralo prima (estensione, accesso e Maat): poi lo imposto come motore in uso.') }, L('Configura {0}', engLabel(id)));
        if (!go) return;
        const r = await setupAll(m.project, id);
        if (!r || !r.ok) return;
      }
      await vscode.workspace.getConfiguration('maatStudio').update('engine', id, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
      if (ctx) await ctx.globalState.update('maatStudio.engineChosen', true);
      E._reset();
      post({ type: 'toast', text: L('Motore in uso: {0}. Le task nuove partono con questo; quelle aperte restano con il loro.', engLabel(id)) });
      return refresh();
    }
    case 'welcomeLater': await ctx.globalState.update('maatStudio.welcomeLater', true); return;
    // dalla Guida: le impostazioni di Maat Studio in VS Code
    case 'openSettings': return vscode.commands.executeCommand('workbench.action.openSettings', '@ext:diegoiorio.maat-studio');
    // il giro guidato del primo avvio: visto (o saltato) una volta, non ricompare da solo
    case 'tourDone': await ctx.globalState.update('maatStudio.tourDone', true); model.tourDone = true; return;
    // pannello essenziale o completo: l'interruttore dell'intestazione scrive l'impostazione per l'utente
    case 'setPanelMode': {
      const id = PM.normalize(a && a.id); if (!id) return;
      await vscode.workspace.getConfiguration('maatStudio').update('panelMode', id, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
      Object.assign(model, { panelMode: id }); post({ type: 'model', data: model }); return;
    }
    case 'setOverviewMore': await ctx.globalState.update(PM.KEY_MORE, !!(a && a.on)); model.overviewMore = !!(a && a.on); return;
    // un pulsante di correzione di un errore (lib/errors.js), dal pannello
    case 'fix': return runFix(String((a && a.id) || ''), { project: m.project, id: a && a.task, retry: () => refresh({ simulate: true }) });
  }
  const { p, t } = findTask(m.project, m.id);
  if (!t) throw new A.UserError(L('La task non esiste più'));
  switch (m.action) {
    case 'terminal': {
      const term = alive(t.id);
      if (term) term.show();
      else {
        const go = await vscode.window.showInformationMessage(byEng(t, L('Il terminale di «{0}» è chiuso. Riaprire Claude e continuare la conversazione di prima?', t.title)), L('Riprendi'));
        if (go) { await launchClaude(t, { resume: true, focus: true }); await refresh(); }
      }
      return;
    }
    case 'resume': await launchClaude(t, { resume: true }); return refresh();
    case 'openChat': {
      // La stessa sessione nella chat di Claude Code (microfono e testo modificabile): link pubblico dell'estensione.
      // Due programmi sulla stessa sessione si pestano i piedi: prima si chiude il terminale della task.
      if (!t.sessionId || (t.engine && t.engine !== 'claude')) { post({ type: 'toast', text: L('Nessuna sessione di Claude Code da aprire per «{0}».', t.title) }); return; }
      if (!vscode.extensions.getExtension('anthropic.claude-code')) { vscode.window.showWarningMessage(L('Serve l\'estensione Claude Code per VS Code.')); return; }
      const term = alive(t.id);
      if (term) {
        const ok = await vscode.window.showWarningMessage(L('Chiudo il terminale di «{0}» e continuo la stessa conversazione nella chat di Claude Code?', t.title), { modal: true, detail: L('Nella chat puoi dettare con il microfono di Claude Code e correggere il testo prima di inviarlo.') }, L('Apri nella chat'));
        if (!ok) return;
        term.dispose();
        await new Promise(r => setTimeout(r, Number(process.env.MAAT_STUDIO_CHAT_WAIT || 1500)));
      }
      await vscode.env.openExternal(vscode.Uri.parse(`vscode://anthropic.claude-code/open?session=${encodeURIComponent(t.sessionId)}`));
      return;
    }
    // il messaggio è fermo nel terminale (pannello: t.notSent): l'Invio che mancava
    case 'taskEnter': { const term = alive(t.id); if (!term) { post({ type: 'toast', text: byEng(t, L('La sessione di «{0}» è chiusa: riprendila per avvisare Claude.', t.title)) }); return refresh(); } term.sendText('\r', false); watchDelivery(t.id, t.worktree, t.title, t.engine || currentEngine()); return refresh(); }
    case 'askAnswer': {
      // La richiesta che Claude Code fa nel terminale (permesso, domande a scelta, piano), risposta dal pannello: gli stessi
      // tasti che premeresti tu. «yes» = 1 (la prima scelta, «Yes»), «no» = Esc (annulla: Claude non esegue e chiede
      // cosa fare), «q:0,2» = la scelta di ogni domanda (il numero), e alla fine Invio per confermare più domande.
      const term = alive(t.id);
      if (!term) { post({ type: 'toast', text: byEng(t, L('La sessione di «{0}» è chiusa: riprendila per avvisare Claude.', t.title)) }); return refresh(); }
      // la risposta vale per la richiesta che vedevi (arg «yes@<ora della richiesta>»): se intanto è cambiata o è sparita,
      // niente tasti al buio — si aggiorna il pannello e lo si dice
      const [what, seen] = String(m.arg || '').split('@');
      const cur = () => (findTask(m.project, t.id).t || {}).ask;
      const sess = () => (findTask(m.project, t.id).t || {}).sessionId || null;
      if (!await answerAsk({ what, seen, engine: t.engine || currentEngine(), termKey: t.id, term, current: cur, who: t, session: sess })) return refresh();
      try { S.writeMeta(path.join(t.worktree, '.maat', 'studio', 'ask-done.json'), JSON.stringify({ at: Date.now() })); } catch { /* il riquadro sparisce comunque quando Claude va avanti */ }
      await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, ...LE('Risposta nel terminale dal pannello: {0}', String(m.arg || '').slice(0, 40)) });
      return refresh();
    }
    case 'answer': {
      // terminale aperto o chiuso (si riprende la sessione con la risposta): come il modulo delle risposte. Lo stato
      // cambia solo se la riga è arrivata, e solo se intanto l'agente non lo ha riscritto lui.
      const sp = path.join(t.worktree, '.maat', 'status.json');
      let raw; try { raw = fs.readFileSync(sp, 'utf8'); } catch { raw = undefined; }
      if (!await deliverToAgent(t, oneLine(m.arg), { answers: true })) { post({ type: 'toast', text: L('Risposta non inviata: la sessione non è ripartita.'), ms: 7000 }); return refresh(); }
      // La risposta è partita: la task torna al lavoro subito, senza aspettare che Claude riscriva lo stato.
      let now; try { now = fs.readFileSync(sp, 'utf8'); } catch { now = undefined; }
      if (now === raw || t.st === 'done') backToWork(t, 'Claude legge la tua risposta');
      await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, ...LE('Risposta: {0}', oneLine(m.arg)) });
      post({ type: 'toast', text: byEng(t, L('Risposta inviata a Claude')) });
      return refresh();
    }
    case 'askChange': return askChange(p, t, a);
    case 'say': {
      if (!await deliverToAgent(t, oneLine(a.text))) { post({ type: 'toast', text: L('Messaggio non inviato: la sessione non è ripartita.'), ms: 7000 }); return refresh(); }
      backToWork(t, 'Al lavoro sul tuo messaggio');
      await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, ...LE('Messaggio a Claude: {0}', oneLine(a.text)) });
      post({ type: 'toast', text: byEng(t, L('Messaggio inviato a Claude')) });
      return;
    }
    case 'stop': {
      const ok = await vscode.window.showWarningMessage(byEng(t, L('Fermare Claude per «{0}»? Il worktree e le modifiche restano.', t.title)), { modal: true }, L('azione\u0004Ferma'));
      if (ok) { const term = terminals.get(t.id); if (term) term.dispose(); terminals.delete(t.id); await refresh(); }
      return;
    }
    case 'diff': return pickDiff(t);
    case 'openFile': return openDiff(t, m.arg);
    // cronologia e punti di ripristino (lib/timeline-host.js)
    case 'timeline': return TLH.postTimeline(p, t);
    case 'tlOpen': return TLH.openFile(t, m.arg);
    case 'cpSave': return TLH.save(p, t);
    case 'cpCompare': return TLH.compare(t, Number(m.arg));
    case 'cpRestore': return TLH.restore(p, t, Number(m.arg));
    // moviola (lib/replay.js): i file di un turno, il confronto fra due punti, un file com'era
    case 'rpChanges': return RPH.changes(t, m.arg);
    case 'rpDiff': return RPH.diff(t, m.arg);
    case 'rpOld': return RPH.old(t, m.arg);
    case 'openSpec': if (t.hasSpec) await vscode.window.showTextDocument(vscode.Uri.file(path.join(t.worktree, ...A.SPEC_REL.split('/'))), { preview: false }); return;
    case 'record': if (t.record) await vscode.window.showTextDocument(vscode.Uri.file(t.record), { preview: false }); return;
    case 'openFolder': return vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(t.worktree), { forceNewWindow: true });
    case 'merge': return doMerge(p, t);
    case 'revert': {
      const ok = await vscode.window.showWarningMessage(L('Annullare l\'unione di «{0}»?', t.title), { modal: true, detail: L('Aggiungo in {0} un commit che toglie le sue modifiche (git revert). La storia resta: si può rifare. Se le modifiche si intrecciano con lavori arrivati dopo, mi fermo senza cambiare niente.', p.base) }, L('Annulla l\'unione'));
      if (!ok) return;
      const r = await busy(L('Annullo l\'unione…'), () => A.revertTask(p.repo, t.id));
      post({ type: 'toast', text: L('Unione di «{0}» annullata ({1}). Non è ancora inviata: usa «Invia».', t.title, r.commit.slice(0, 8)), ms: 7000 });
      return;
    }
    case 'alt': {
      if (!await maatGate(p.repo, t.mode)) return;
      const engine = await altEngine(t, m.arg);
      if (engine === undefined) return; // scelta annullata
      const created = await busy(L('Preparo un\'altra proposta…'), () => A.createAlternative(p.repo, t.id, { engine }));
      if (await launchClaude(findTask(p.repo, created.id).t || { ...created })) post({ type: 'toast', text: L('Avviata «{0}»: lavora in parallelo, poi le confronti', created.title) });
      else post({ type: 'toast', text: L('«{0}» è creata ma l\'agente non è partito: avvialo con «Riprendi» quando vuoi.', created.title), ms: 8000 });
      return refresh({ select: { project: p.repo, task: created.id, view: 'flow', soft: true } });
    }
    case 'keepAlt': return keepAlt(p, t);
    case 'cmpBoth': return compareBoth(p, t, m.arg);
    case 'compare': return compareAlts(p, t);
    case 'askResolve': return askResolve(t);
    case 'remove': return doRemove(p, t);
    case 'waitFor': {
      const others = p.tasks.filter(x => x.id !== t.id && x.st !== 'merged');
      const items = [{ label: L('$(close) Nessuna'), id: null }, ...others.map(x => ({ label: x.title, description: x.state, id: x.id }))];
      const pick = await vscode.window.showQuickPick(items, { title: L('«{0}» deve aspettare…', t.title), placeHolder: L('La task scelta va unita prima di questa') });
      if (pick) { await A.setWaiting(p.repo, t.id, pick.id); await refresh({ simulate: true }); }
      return;
    }
    case 'unwait': await A.setWaiting(p.repo, t.id, null); return refresh({ simulate: true });
    case 'review': {
      // lo stato «revisione in corso» solo quando la richiesta parte davvero: con il terminale chiuso la si consegna
      // con la ripresa (anche dopo la scelta della sessione di Codex, se non è certa), non si apre una sessione muta
      const eng = t.engine || currentEngine(), ask = N.prompt(eng, '/maat:review');
      const mark = () => A.writeStatus(t.worktree, { ...(t.status || {}), step: 'review', state: 'running', note: 'Revisione indipendente in corso' });
      // settle: chiamata con il terminale a cui la riga è arrivata, anche dopo la scelta della sessione di Codex
      if (!alive(t.id)) { await launchClaude(t, { resume: true, say: ask, settle: x => { if (x) { mark(); watchDelivery(t.id, t.worktree, t.title, eng); safeRefresh(); } } }); return refresh(); }
      const term = alive(t.id);
      const cp0 = await TLH.checkpointBefore(t, 'say', '/maat:review');
      if (cp0 === false || (cp0 && cp0.outcome === 'failed')) return refresh(); // MAAT-03: «failed» non vale come punto
      mark(); sayLine(term, ask); TLH.noteSent(t, ask); watchDelivery(t.id, t.worktree, t.title, eng);
      return refresh();
    }
    case 'markDone': A.writeStatus(t.worktree, { step: 'done', state: 'done', note: 'Segnata fatta a mano' }); return refresh({ simulate: true });
    case 'runTests': S.removeMeta(path.join(t.worktree, '.maat', 'studio', 'skip-tests.json')); markPending(t); return runTests(p, t);
    // test finali saltati per scelta: il Flusso prende la via diretta verso l'unione (lo si può ripensare con «Fai i test»)
    case 'skipTests': S.writeMeta(path.join(t.worktree, '.maat', 'studio', 'skip-tests.json'), JSON.stringify({ at: Date.now() })); markPending(t); await S.logEvent(p.repo, { type: 'tests', task: t.id, title: t.title, ...LE('Test finali saltati per scelta') }); return refresh();
    case 'setStop': {
      const k = A.STOPS.includes(m.arg) ? m.arg : null; if (!k) return;
      const reg = await M.loadRegistry(p.repo), r = reg.tasks.find(x => x.id === t.id); if (!r) return;
      r.stopAt = k; await M.saveRegistry(p.repo, reg);
      post({ type: 'toast', text: k === 'done' ? L('«{0}»: quando è fatta si ferma prima dell\'unione; la unisci tu.', t.title) : k === 'merge' ? L('«{0}»: dopo l\'unione si ferma lì.', t.title) : k === 'dev' ? L('«{0}»: dopo l\'unione la pubblico su DEV da sola.', t.title) : L('«{0}»: dopo l\'unione la pubblico su DEV, poi ti propongo la produzione.', t.title) });
      await refresh();
      // già fatta e pronta: scegliere di andare avanti la fa proseguire subito (dopo l'aggiornamento, con la scelta nuova)
      if (k !== 'done') { markPending(t); autoMerge(p.repo, t.id).catch(showError); }
      return;
    }
    case 'updateBase': return UBX.run(p, t);
    case 'undoUpdate': return UBX.undo(p, t);
    case 'runSuite': return runTests(p, t, typeof m.arg === 'string' ? m.arg : null);
    case 'fixTests': return fixTests(p, t, typeof m.arg === 'string' && m.arg ? m.arg : null);
    case 'preview': if (!t.preview) return setPreview(p, t); return vscode.commands.executeCommand('simpleBrowser.show', t.preview);
    case 'previewInside': return vscode.commands.executeCommand('simpleBrowser.show', t.preview);
    case 'previewOutside': return vscode.env.openExternal(vscode.Uri.parse(t.preview));
    case 'setPreview': return setPreview(p, t);
    case 'reviewRemove': if (await RV.removeComment(p.repo, t.id, String(m.arg || ''))) await refresh(); return;
    case 'reviewSend': return reviewSend(p, t);
    case 'prDescription': return prDescription(p, t);
    case 'secondReview': return SRH.start(p, t, m.arg);
    case 'compareAskAnswer': {
      // la richiesta della sessione di confronto, come askAnswer: gli stessi tasti, solo se è ancora quella che vedevi
      const root = t.altOf || t.id, term = alive('c:' + root), lv = t.compareLive;
      if (!term) { post({ type: 'toast', text: L('Il confronto non ha più il suo terminale.') }); return refresh(); }
      const [what, seen] = String(m.arg || '').split('@');
      void lv;
      const cur = () => { const t2 = findTask(m.project, t.id).t; return t2 && t2.compareLive && t2.compareLive.ask; };
      if (!await answerAsk({ what, seen, engine: 'claude', termKey: 'c:' + root, term, current: cur, who: null })) return refresh();
      try { S.writeMeta(path.join(S.compareHooksDir(p.repo, root), '.maat', 'studio', 'ask-done.json'), JSON.stringify({ at: Date.now() })); } catch { /* il riquadro sparisce quando Claude va avanti */ }
      return refresh();
    }
    case 'reviewTerminal': { const term = alive('r:' + t.id); if (term) term.show(); else post({ type: 'toast', text: L('La revisione di «{0}» non ha più il suo terminale.', t.title) }); return refresh(); }
    case 'reviewAskAnswer': {
      // la richiesta del revisore nel suo terminale, come askAnswer: gli stessi tasti, solo se è ancora quella che vedevi
      const term = alive('r:' + t.id), lv = t.secondReview && t.secondReview.live;
      if (!term) { post({ type: 'toast', text: L('La revisione di «{0}» non ha più il suo terminale.', t.title) }); return refresh(); }
      const [what, seen] = String(m.arg || '').split('@');
      void lv;
      const cur = () => { const t2 = findTask(m.project, t.id).t; return t2 && t2.secondReview && t2.secondReview.live && t2.secondReview.live.ask; };
      if (!await answerAsk({ what, seen, engine: (t.secondReview && t.secondReview.engine) || 'claude', termKey: 'r:' + t.id, term, current: cur, who: null })) return refresh();
      const copy = (await SRV.getState(p.repo, t.id).catch(() => null) || {}).copy;
      if (copy) { try { S.writeMeta(path.join(copy, '.maat', 'studio', 'ask-done.json'), JSON.stringify({ at: Date.now() })); } catch { /* il riquadro sparisce quando il revisore va avanti */ } }
      return refresh();
    }
    case 'openPr': return PRH.open(p, t);
  }
}

// Titolo di una bozza: quello della specifica scritta da Claude, se c'è.
function draftTitle(d) { const m = d.spec && d.spec.match(/^#\s+(.+)$/m); return (m && m[1].trim()) || Q.titleOf(d) || L('Bozza senza titolo'); }

// Una riga sola: nel terminale di Claude un a capo invierebbe il messaggio a metà.
function oneLine(s) { return String(s || '').replace(/\s*\r?\n\s*/g, ' ').trim(); }

// ---------------- specifiche ----------------
async function specStart(repo, a) {
  const p = findProject(repo);
  if (!p) throw new A.UserError(L('Progetto non trovato'));
  const depth = A.DEPTHS.includes(a.depth) ? a.depth : 'medium';
  let draftIn = { ...a.draft, depth };
  if (!draftIn.id && a.tmp && tmpDrafts.has(String(a.tmp))) draftIn.id = tmpDrafts.get(String(a.tmp)); // nata con un allegato
  // l'Issue di GitHub d'origine resta della bozza anche se il pannello non la rimanda
  const prevD = draftIn.id ? await S.getDraft(p.repo, draftIn.id) : null;
  const issue = draftIn.issue || (prevD && prevD.issue) || null;
  if (a.voice) {
    const had = Q.fullText(draftIn).trim();
    draftIn = { id: draftIn.id, depth, kind: 'free', fields: { title: (draftIn.fields && draftIn.fields.title) || 'Racconto a voce' }, free: `${VOICE_BRIEF}${had ? `\n\n## Quello che ho già scritto\n\n${had}` : ''}` };
    a = { ...a, how: 'questions' };
  }
  if (!Q.fullText(draftIn).trim()) throw new A.UserError(L('Scrivi almeno l\'idea, anche in una riga.'));
  if (issue) draftIn.issue = issue;
  const rules = p.rules || '';
  if (a.how === 'task') {
    const md = Q.compose(draftIn, { rules });
    const d = await S.saveDraft(p.repo, { ...draftIn, how: 'task' });
    rememberTmp(a.tmp, d.id);
    const created = await startTask(p.repo, { request: md, title: Q.titleOf(draftIn), spec: true, mode: a.mode === 'free' || a.mode === 'change' ? a.mode : taskMode(), depth, draftId: d.id, issue, attachDir: draftAttachDir(p.repo, d.id), ...startOpts(a) }, false);
    if (!created) return refresh(); // annullata (ramo di partenza)
    await S.saveDraft(p.repo, { ...d, taskId: created.id });
    await S.logEvent(p.repo, { type: 'spec', draft: d.id, task: created.id, title: created.title, ...LE('Specifica scritta da te: task avviata') });
    return refresh({ select: { project: p.repo, task: created.id, view: 'flow', soft: true } });
  }
  const mode = a.how === 'brainstorm' ? 'brainstorm' : 'questions';
  await M.ensureExcluded(p.repo);
  const d = await S.saveDraft(p.repo, { ...draftIn, session: true, how: mode, started: Date.now(), sessionId: crypto.randomUUID(), engine: currentEngine() });
  rememberTmp(a.tmp, d.id);
  const dir = S.draftWorkDir(p.repo, d.id);
  // con l'istruzione su come scrivere le domande (lib/questions.js): dubbio, scelte e cosa comportano, la consigliata
  S.writeMeta(path.join(dir, 'brief.md'), QN.withNote(draftBriefAttachments(Q.compose(d, { depth, mode, rules }), p.repo, d.id)));
  S.removeMeta(path.join(dir, 'spec.md')); S.clearAnswers(path.join(dir, 'answers.md'));
  S.writeJson(path.join(dir, 'status.json'), a.voice
    ? { step: 'read', state: 'you', note: 'Racconta a voce a Claude cosa vuoi, nel terminale', depth, mode }
    : { step: mode === 'brainstorm' ? 'ideas' : 'read', state: 'running', note: mode === 'brainstorm' ? 'Claude legge il codice e prepara delle idee' : 'Claude legge l\'idea e il codice coinvolto', depth, mode });
  if (!a.voice) await S.logEvent(p.repo, { type: 'spec', draft: d.id, title: Q.titleOf(d), ...(mode === 'brainstorm' ? LE('Brainstorming avviato') : LE('Domande avviate (profondità {0})', ({ minimal: LK('minima'), medium: LK('media'), deep: LK('massima') })[depth] || depth)) });
  launchDraft(p, d);
  if (a.voice) {
    await S.logEvent(p.repo, { type: 'spec', draft: d.id, title: Q.titleOf(d), ...LE('Racconto a voce avviato') });
    await refresh({ select: { project: p.repo, draft: d.id, view: 'draft', soft: true } });
    return voice(p.repo, { kind: 'draft', id: d.id });
  }
  post({ type: 'toast', text: mode === 'brainstorm' ? L('Brainstorming avviato: le idee arrivano qui') : byEng(d, L('Claude legge e prepara le domande')) });
  return refresh({ select: { project: p.repo, draft: d.id, view: 'specs', soft: true } });
}

async function draftToTask(repo, a) {
  const p = findProject(repo);
  const d = p && p.drafts.find(x => x.id === a.id);
  if (!d) throw new A.UserError(L('La bozza non esiste più'));
  // La specifica si rilegge dal disco ora: l'utente può averla ritoccata nell'editor dopo l'ultimo aggiornamento.
  const specPath = path.join(S.draftWorkDir(p.repo, d.id), 'spec.md');
  const open = vscode.workspace.textDocuments.find(x => x.isDirty && path.normalize(x.uri.fsPath).toLowerCase() === path.normalize(specPath).toLowerCase());
  if (open) {
    const ok = await vscode.window.showWarningMessage(L('La specifica ha modifiche non salvate nell\'editor.'), { modal: true }, L('Salva e continua'));
    if (!ok) return;
    await open.save();
  }
  try { d.spec = fs.readFileSync(specPath, 'utf8'); } catch { /* resta quella letta */ }
  if (!d.spec) throw new A.UserError(L('La specifica non è ancora pronta.'));
  const title = (d.spec.match(/^#\s+(.+)$/m) || [])[1] || Q.titleOf(d) || 'Task';
  // il ramo scelto per questa specifica («Parte da … Cambia»), se c'è ancora; altrimenti il ramo principale
  let base = null;
  if (d.startBase) {
    if ((await A.localBranches(p.repo)).all.includes(d.startBase)) base = d.startBase;
    else post({ type: 'toast', text: L('Il ramo «{0}» scelto per questa specifica non c\'è più: parto dal ramo principale del progetto.', d.startBase), ms: 8000 });
  }
  const created = await startTask(p.repo, { request: d.spec, title: title.trim().slice(0, 80), spec: true, mode: a.mode === 'free' || a.mode === 'change' ? a.mode : taskMode(), depth: A.DEPTHS.includes(a.depth) ? a.depth : 'minimal', draftId: d.id, issue: d.issue || null, attachDir: draftAttachDir(p.repo, d.id), ...startOpts(a), ...(base ? { base } : {}) }, false);
  if (!created) return refresh(); // annullata (ramo di partenza)
  await S.saveDraft(p.repo, { ...(await S.getDraft(p.repo, d.id)), taskId: created.id });
  const t = alive('d:' + d.id); if (t) { t.dispose(); terminals.delete('d:' + d.id); }
  await S.logEvent(p.repo, { type: 'spec', draft: d.id, task: created.id, title: created.title, ...LE('La specifica è diventata una task') });
  return refresh({ select: { project: p.repo, task: created.id, view: 'flow', soft: true } });
}

// ---------------- allegati (lib/attach.js) ----------------
// Screenshot e file per Claude: incollati, trascinati o scelti nel pannello. Due ambiti: la bozza di specifica (la sua
// cartella di lavoro) e la modifica chiesta dopo la prova (una cartella d'attesa per task, finché la richiesta non parte).
const ATTACH_MSGS = new Set(['attach', 'attachUris', 'attachPick', 'attachRemove', 'attachList']);
const SAFE_ID = /^[\w-]{1,80}$/;
// Una specifica nuova ha solo un id provvisorio del pannello (tmp): il primo salvataggio, automatico o con un allegato,
// crea la bozza; gli altri usano quella (senza, salvataggio e allegato arrivati insieme facevano due bozze).
const tmpDrafts = new Map();
function rememberTmp(tmp, id) { if (!tmp || !id) return; tmpDrafts.set(String(tmp), id); if (tmpDrafts.size > 50) tmpDrafts.delete(tmpDrafts.keys().next().value); }
function draftAttachDir(repo, id) { return path.join(S.draftWorkDir(repo, id), 'attachments'); }
function changeStagingDir(repo, taskId) {
  if (!SAFE_ID.test(String(taskId || ''))) throw new A.UserError(L('La task non esiste più'));
  return path.join(repo, '.maat', 'studio', 'change-staging', String(taskId));
}
// create: una specifica nuova (senza id) diventa bozza adesso, per avere la sua cartella; senza, nessun ambito.
async function attachScope(m, create) {
  const p = findProject(m.project);
  if (!p) throw new A.UserError(L('Progetto non trovato'));
  const sc = m.scope && typeof m.scope === 'object' ? m.scope : {};
  if (sc.kind === 'draft') {
    const id0 = SAFE_ID.test(String(sc.id || '')) ? sc.id : sc.tmp && tmpDrafts.get(String(sc.tmp));
    let d = id0 ? await S.getDraft(p.repo, id0) : null;
    if (!d) {
      if (!create) return { p, scope: { kind: 'draft', id: null, tmp: sc.tmp || null }, dir: null };
      await M.ensureExcluded(p.repo);
      const dr = sc.draft && typeof sc.draft === 'object' ? sc.draft : {};
      d = await S.saveDraft(p.repo, { kind: dr.kind, fields: dr.fields, free: dr.free, depth: dr.depth });
      rememberTmp(sc.tmp, d.id);
      post({ type: 'draftSaved', id: d.id, tmp: sc.tmp, at: Date.now() });
      refresh().catch(e => out.appendLine(e.message));
    }
    return { p, scope: { kind: 'draft', id: d.id, tmp: sc.tmp || null }, dir: draftAttachDir(p.repo, d.id) };
  }
  if (sc.kind === 'change') {
    const { t } = findTask(p.repo, sc.task);
    if (!t) throw new A.UserError(L('La task non esiste più'));
    await M.ensureExcluded(p.repo);
    return { p, t, scope: { kind: 'change', task: t.id }, dir: changeStagingDir(p.repo, t.id) };
  }
  throw new A.UserError(L('Allegato non riconosciuto.'));
}
async function onAttach(m) {
  // «Scegli file…»: prima la scelta; una specifica nuova diventa bozza solo se un file è stato scelto
  const picked = m.type === 'attachPick' ? (await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFiles: true, canSelectFolders: false, openLabel: L('Allega') })) || [] : null;
  const x = await attachScope(m, m.type === 'attach' || m.type === 'attachUris' || (picked && picked.length > 0));
  const added = [], errs = [];
  const put = fn => { try { added.push(fn()); } catch (e) { errs.push(e.code === 'EATTACH' || e.code === 'EUNSAFEMETA' ? e.message : L('Allegato non salvato: {0}', e.message)); } };
  if (x.dir) {
    if (m.type === 'attach') {
      for (const f of (Array.isArray(m.files) ? m.files : []).slice(0, ATC.MAX_COUNT)) put(() => ATC.add(x.dir, f && f.name, Buffer.from(String((f && f.data) || ''), 'base64')));
    } else if (m.type === 'attachUris') {
      for (const u of (Array.isArray(m.uris) ? m.uris : []).slice(0, ATC.MAX_COUNT)) {
        let uri; try { uri = vscode.Uri.parse(String(u), true); } catch { continue; }
        if (uri.scheme === 'file') put(() => ATC.addFile(x.dir, uri.fsPath));
      }
    } else if (m.type === 'attachPick') {
      for (const uri of picked) put(() => ATC.addFile(x.dir, uri.fsPath));
    } else if (m.type === 'attachRemove') ATC.remove(x.dir, String(m.name || ''));
  }
  if (errs.length) post({ type: 'toast', text: errs.join(' '), ms: 8000 });
  post({ type: 'attachments', project: x.p.repo, scope: x.scope, list: x.dir ? ATC.listWithThumbs(x.dir) : [], added, ref: m.ref || null });
}
// Nella richiesta delle domande o del brainstorming: gli allegati con i percorsi della cartella di lavoro di Claude (la
// cartella principale del progetto). La task li riceve poi copiati nel suo worktree (lib/actions.js addWorktree).
function draftBriefAttachments(md, repo, id) {
  const names = ATC.list(draftAttachDir(repo, id)).map(x => x.name);
  if (!names.length) return md;
  return `${md.trimEnd()}\n\n${ATC.section(`.maat/studio/drafts/${id}/attachments`, names)}\nNella specifica che scrivi cita gli allegati per nome, senza ricopiare questo elenco: Maat Studio li copia nella task con i percorsi giusti.\n`;
}

// ---------------- «Chiedi una modifica», dopo la prova a mano ----------------
// Task non ancora unita: la richiesta (testo e allegati in .maat/studio/changes/<n>.md e <n>/) va all'agente della stessa
// task, nel suo terminale o riaprendo la sua sessione, e la task torna al lavoro; i test tornano da rifare da soli
// quando il codice cambia, poi test e unione come sempre. Task già unita (o senza worktree): nasce una task nuova dal
// ramo in cui è stata unita, con la richiesta di allora come contesto. Se la richiesta non parte, testo e allegati
// restano nel modulo del pannello (il pannello lo svuota solo con «changeSent»).
const clipText = (s, n) => { s = String(s || ''); return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…'; };
function nextChangeNo(dir) {
  let n = 0;
  try { for (const f of fs.readdirSync(dir)) { const k = /^(\d+)\.md$/.exec(f); if (k) n = Math.max(n, Number(k[1])); } } catch { /* nessuna ancora */ }
  return n + 1;
}
async function askChange(p, t, a) {
  const text = String(a.text || '').replace(/\r\n/g, '\n').trim();
  if (!text) throw new A.UserError(L('Scrivi che cosa va cambiato.'));
  const stage = changeStagingDir(p.repo, t.id);
  const atts = ATC.list(stage).map(x => x.name);
  if (t.st === 'merged' || t.merged || !t.worktree || !fs.existsSync(t.worktree)) return changeAsTask(p, t, text, stage, atts);
  const dir = path.join(t.worktree, '.maat', 'studio', 'changes'), n = nextChangeNo(dir), rel = `.maat/studio/changes/${n}`;
  const names = atts.length ? ATC.copyAll(stage, path.join(dir, String(n))) : [];
  const doc = [`# Modifica ${n} dopo la prova a mano`, '', `Task: «${t.title}». Chi ha provato il lavoro chiede questa modifica:`, '', text, '', ATC.section(rel, names)].join('\n').trimEnd() + '\n';
  S.writeMeta(path.join(dir, `${n}.md`), doc);
  const line = `Ho provato a mano quello che hai fatto e serve una modifica: leggi ${rel}.md${names.length ? ' (e gli allegati che elenca)' : ''}, applicala in questa task e rifai i test.${t.mode !== 'free' ? ' Alla fine aggiorna il registro di Maat della task, come a fine percorso.' : ''}`;
  let sent = null;
  try { sent = await deliverToAgent(t, line); } finally {
    if (!sent) { try { S.removeMeta(path.join(dir, `${n}.md`)); S.removeMeta(path.join(dir, String(n)), { recursive: true }); } catch { /* resta: la prossima prende il numero dopo */ } }
  }
  if (!sent) { post({ type: 'toast', text: L('La modifica non è partita: la sessione non è ripartita. Testo e allegati restano nel modulo.'), ms: 8000 }); return refresh(); }
  backToWork(t, 'Al lavoro sulla modifica chiesta dopo la prova');
  try { ATC.clear(stage); } catch (e) { out.appendLine(e.message); }
  await S.logEvent(p.repo, { type: 'change', task: t.id, title: t.title, ...LE('Modifica chiesta dopo la prova: {0}', clipText(oneLine(text), 160)) });
  post({ type: 'changeSent', project: p.repo, task: t.id });
  post({ type: 'toast', text: byEng(t, L('Modifica inviata a Claude: la task torna al lavoro, poi test e unione come sempre.')), ms: 6000 });
  return refresh();
}
async function changeAsTask(p, t, text, stage, atts) {
  const base = t.base && (await A.localBranches(p.repo)).all.includes(t.base) ? t.base : null;
  const title = clipText(L('Modifica: {0}', t.title), 80);
  const was = clipText(String(t.request || '').trim(), 3000).split('\n').map(x => `> ${x}`).join('\n');
  const md = [`# ${title}`, '', text, '', '## Contesto', '',
    `Questa richiesta cambia il lavoro della task «${t.title}», già unita${t.base ? ` in \`${t.base}\`` : ''}${t.mergeCommit ? ` (commit ${String(t.mergeCommit).slice(0, 10)})` : ''}: chi l'ha provata a mano chiede la modifica qui sopra. La richiesta di allora era:`, '', was, ''].join('\n');
  const created = await startTask(p.repo, { request: md, title, spec: true, mode: t.mode === 'free' || t.mode === 'change' ? t.mode : taskMode(), depth: 'minimal', attachDir: atts.length ? stage : null, ...(base ? { base } : {}) }, false);
  if (!created) return refresh(); // annullata
  try { ATC.clear(stage); } catch (e) { out.appendLine(e.message); }
  await S.logEvent(p.repo, { type: 'change', task: created.id, title: created.title, ...LE('Modifica chiesta dopo la prova di «{0}», già unita: task nuova', t.title) });
  post({ type: 'changeSent', project: p.repo, task: t.id });
  return refresh({ select: { project: p.repo, task: created.id, view: 'flow', soft: true } });
}

async function draftDelete(repo, id) {
  const p = findProject(repo);
  const d = p && p.drafts.find(x => x.id === id);
  if (!d) return;
  const ok = await vscode.window.showWarningMessage(L('Eliminare la bozza «{0}»?', Q.titleOf(d) || L('senza titolo')), { modal: true, detail: d.taskId ? L('La task creata da questa specifica resta.') : L('Il testo, le domande e le risposte vanno persi.') }, L('Elimina'));
  if (!ok) return;
  const t = alive('d:' + id); if (t) { t.dispose(); terminals.delete('d:' + id); }
  await S.deleteDraft(p.repo, id, p.repo);
  await refresh({ select: { project: p.repo, draft: null } });
}

// Risposte dal modulo del pannello: un file di risposte e una riga nel terminale di Claude.
async function sendAnswers(repo, a) {
  const p = findProject(repo);
  if (!p) throw new A.UserError(L('Progetto non trovato'));
  let item, key, cwd, answersPath, statusPath;
  if (a.target === 'draft') {
    item = p.drafts.find(x => x.id === a.id);
    if (!item) throw new A.UserError(L('La bozza non esiste più'));
    key = 'd:' + item.id; cwd = p.repo;
    const dir = S.draftWorkDir(p.repo, item.id);
    answersPath = path.join(dir, 'answers.md'); statusPath = path.join(dir, 'status.json');
  } else {
    item = p.tasks.find(x => x.id === a.id);
    if (!item) throw new A.UserError(L('La task non esiste più'));
    key = item.id; cwd = item.worktree;
    answersPath = path.join(item.worktree, '.maat', 'studio', 'answers.md'); statusPath = path.join(item.worktree, '.maat', 'status.json');
  }
  const md = S.answersMarkdown(item.questions || [], a.answers || {}, a.extra || {});
  // Le risposte vanno nel file subito (Claude lo legge dopo la riga); lo stato cambia solo quando la riga è arrivata.
  // Prima: domande tolte e «running» anche con l'invio annullato (punto non salvato → «Annulla») o la sessione non
  // ripresa, con «Risposte inviate» nel registro.
  // Ogni invio ha il suo file (answers-<id>.md, lib/studio.js): un altro invio, anche da un'altra finestra, non cambia
  // quello che l'agente legge; answers.md si aggiorna solo quando la riga è arrivata.
  let raw; try { raw = fs.readFileSync(statusPath, 'utf8'); } catch { raw = undefined; }
  const sendId = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const rel = S.writeAnswers({ answersPath, statusPath, cwd, md, mark: false, id: sendId });
  const line = `Ho risposto nel pannello di Maat Studio: leggi ${rel} e continua.`;
  let sent;
  if (a.target === 'draft') {
    const term = alive(key);
    if (term) { term.show(true); sayLine(term, line); sent = true; watchDelivery(key, p.repo, draftTitle(item), draftEngine(item)); }
    // Sessione chiusa (VS Code riaperto, terminale chiuso): Claude riparte con la riga e legge le risposte.
    else sent = !!(await new Promise(res => launchDraft(p, item, { resume: true, say: line, settle: res })));
  } else sent = !!(await deliverToAgent(item, line, { answers: true }));
  if (!sent) {
    post({ type: 'answersNotSent', key: `${a.target}:${a.id}` });
    post({ type: 'toast', text: L('Risposte non inviate: restano nel modulo. Riprova quando la sessione è aperta.'), ms: 7000 });
    return refresh();
  }
  try { S.answersDelivered(answersPath, sendId); } catch (e) { out.appendLine(e.message); }
  if (raw !== undefined) S.markAnswered(statusPath, raw, answersPath);
  post({ type: 'answersSent', key: `${a.target}:${a.id}` });
  const n = (item.questions || []).length;
  await S.logEvent(p.repo, { type: 'answer', ...(a.target === 'draft' ? { draft: item.id } : { task: item.id }), title: item.title || draftTitle(item), ...(!n ? LE('Risposte inviate') : n > 1 ? LE('Risposte inviate a {0} domande', n) : LE('Risposte inviate a 1 domanda')) });
  post({ type: 'toast', text: byEng(item, L('Risposte inviate a Claude')) });
  return refresh();
}

// ---------------- test ----------------
// Invia/Ricevi: git nel terminale, così Git mostra da sé credenziali, errori e conflitti. Il pull è solo
// --ff-only (mai fusioni o riscritture); il push chiede conferma e dice dove va.
async function gitSync(repo, what) {
  const p = findProject(repo);
  if (!p) return;
  const sy = p.sync || {};
  if (!sy.remote) {
    const go = await vscode.window.showInformationMessage(L('{0} non è collegato a un repository remoto (GitHub, GitLab…).', p.name), { modal: true, detail: L('VS Code lo collega e lo pubblica per te: «Pubblica ramo» nel Controllo del codice sorgente.') }, L('Pubblica con VS Code'));
    if (go) await vscode.commands.executeCommand('git.publish').then(undefined, () => vscode.commands.executeCommand('workbench.view.scm'));
    return;
  }
  let cmd;
  if (what === 'push') {
    const target = sy.upstream || `${sy.remote}/${sy.branch}`;
    const n = sy.upstream ? (sy.ahead === 1 ? L('1 commit') : L('{0} commit', sy.ahead)) : L('il ramo {0}', sy.branch);
    const ok = await vscode.window.showWarningMessage(L('Inviare {0} a {1}?', n, target), { modal: true, detail: L('Esce da questo computer: chi ha accesso a {0} lo vedrà.', sy.remote) + (sy.behind ? L(' Attenzione: ci sono {0} commit da ricevere, Git potrebbe rifiutare l\'invio finché non li ricevi.', sy.behind) : '') }, L('Invia'));
    if (!ok) return;
    // il comando va nella shell del terminale (PowerShell, cmd, bash: non si sa quale): un nome di ramo o di remoto con
    // $ ( ) ; & | ` (git li permette) eseguirebbe comandi. Solo nomi con caratteri che nessuna shell interpreta.
    const safe = s => /^[A-Za-z0-9._\/-]+$/.test(String(s || '')) && !String(s).startsWith('-');
    if (!sy.upstream && !(safe(sy.remote) && safe(sy.branch))) throw new A.UserError(L('Il nome del ramo o del remoto contiene caratteri che la shell interpreterebbe: invialo tu dal terminale o dal Controllo del codice sorgente di VS Code.'));
    cmd = sy.upstream ? 'git push' : `git push -u ${sy.remote} ${sy.branch}`;
  } else cmd = 'git pull --ff-only';
  // git lo esegue Maat Studio, senza terminale e senza domande nascoste: nessuna richiesta di password nel terminale
  // (GIT_TERMINAL_PROMPT=0; il gestore delle credenziali di sistema, se c'è, chiede nella sua finestra), SSH senza
  // domande se non hai scelto tu un comando SSH, un limite di tempo. L'esito si dice; se serve una risposta che solo tu
  // puoi dare (la passphrase della chiave, un host nuovo), si offre lo stesso comando nel terminale.
  const args = what === 'push' ? (sy.upstream ? ['push'] : ['push', '-u', sy.remote, sy.branch]) : ['pull', '--ff-only'];
  const env = { GIT_TERMINAL_PROMPT: '0' };
  if (!process.env.GIT_SSH_COMMAND && !(await G.out(p.repo, ['config', '--get', 'core.sshCommand']).catch(() => ''))) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  const label = what === 'push' ? L('Invio a {0}…', sy.remote) : L('Ricevo da {0}…', sy.remote);
  // la ricezione muove il ramo della cartella principale: non mentre lì si unisce, si annulla o si pubblica (chiave «merge»)
  const lock = what === 'pull' ? await M.claimBusy(p.repo, 'merge', 'pull') : null;
  if (lock && !lock.ok) throw new A.UserError(A.busyText('merge', lock));
  let r;
  try { r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: label }, () => G.git(p.repo, args, { allowFail: true, env, timeout: GIT_NET_MS })); } finally { if (lock) lock.release(); }
  const tail = `${r.stdout || ''}\n${r.stderr || ''}`.trim().split('\n').map(x => x.trim()).filter(Boolean).slice(-4).join('\n');
  if (r.code === 0) {
    await S.logEvent(p.repo, { type: what, ...(what === 'push' ? LE('Inviato: {0}', cmd) : LE('Ricevuto: {0}', cmd)) });
    post({ type: 'toast', text: what === 'push' ? L('Inviato a {0}', sy.remote) : (/Already up to date|Già aggiornato/i.test(tail) ? L('Niente da ricevere: è già aggiornato') : L('Ricevuto da {0}', sy.remote)) });
    return refresh();
  }
  await S.logEvent(p.repo, { type: what, ...(what === 'push' ? LE('Invio non riuscito: {0}', cmd) : LE('Ricezione non riuscita: {0}', cmd)) });
  const why = r.timedOut ? L('Nessuna risposta dal remote dopo {0} minuti.', Math.round(GIT_NET_MS / 60000))
    : /Authentication failed|could not read Username|terminal prompts disabled|Permission denied|passphrase|Host key verification failed|publickey/i.test(tail) ? L('Serve il tuo accesso al remote (password, token o la passphrase della chiave SSH), che qui non si può chiedere.')
    : /Not possible to fast-forward|diverged|non-fast-forward|rejected|fetch first/i.test(tail) ? (what === 'push' ? L('Il remote ha commit che qui non ci sono: prima «Ricevi», poi invia di nuovo.') : L('Il tuo ramo e quello del remote sono andati avanti tutti e due: non si possono unire da soli. Uniscili dal Controllo del codice sorgente o dal terminale.'))
    : '';
  const B_TERM = L('Fallo nel terminale'), B_SCM = L('Controllo del codice sorgente');
  const b = await vscode.window.showWarningMessage(what === 'push' ? L('Invio a {0} non riuscito.', sy.remote) : L('Ricezione da {0} non riuscita.', sy.remote), { modal: true, detail: `${why ? why + '\n\n' : ''}${tail}` }, B_TERM, B_SCM);
  if (b === B_TERM) {
    const term = vscode.window.createTerminal({ name: `Maat · ${what === 'push' ? L('Invia') : L('Ricevi')} · ${p.name}`, cwd: p.repo, iconPath: new vscode.ThemeIcon(what === 'push' ? 'cloud-upload' : 'cloud-download') });
    term.show();
    term.sendText(cmd); // in una shell, non a un agente: il comando è già stato controllato (safe) e lo vedi prima dell'esito
    setTimeout(() => safeRefresh(), 4000);
  } else if (b === B_SCM) await vscode.commands.executeCommand('workbench.view.scm').then(undefined, () => {});
  return refresh();
}
const GIT_NET_MS = Number(process.env.MAAT_STUDIO_GIT_NET_MS) || 3 * 60 * 1000; // push e pull: oltre, si ferma e lo dice

// Issue di GitHub → task: si sceglie una Issue aperta e diventa la richiesta (titolo + corpo), con la modalità
// predefinita. Il riferimento #N resta nel titolo e nei messaggi di commit (Refs #N); l'Issue non si chiude.
async function issueToTask(repo) {
  const p = findProject(repo);
  if (!p) return;
  let res;
  try {
    res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: L('Leggo le Issue di GitHub…') }, () => GI.listIssues(p.repo, { remote: (p.sync || {}).remote || undefined }));
  } catch (e) { vscode.window.showWarningMessage(L('Issue di GitHub non disponibili per {0}: {1}', p.name, e.message)); return; }
  if (!res.issues.length) { vscode.window.showInformationMessage(L('Nessuna Issue aperta in {0}/{1}.', res.owner, res.repo)); return; }
  const items = res.issues.map(i => ({ label: `#${i.number} ${i.title}`, description: i.labels.join(', '), detail: i.body.replace(/\s+/g, ' ').slice(0, 140), issue: i }));
  const pick = await vscode.window.showQuickPick(items, { title: L('Issue aperte di {0}/{1}', res.owner, res.repo), placeHolder: L('Scegli una Issue: diventa una task o una specifica'), matchOnDescription: true, matchOnDetail: true });
  if (!pick || !pick.issue) return;
  const i = pick.issue, issue = { number: i.number, url: i.url }, title = `#${i.number} ${i.title}`;
  const how = await vscode.window.showQuickPick([
    { label: L('Task subito'), description: L('consigliato'), detail: L('Titolo e testo della Issue vanno diretti alla task, con la modalità predefinita.'), how: 'task' },
    { label: L('Specifica prima'), detail: L('Una bozza di specifica con il testo della Issue: la completi, o la fai completare a Claude, poi diventa una task.'), how: 'spec' },
  ], { title: L('Issue #{0}: come procedere', i.number), placeHolder: L('Task subito o specifica prima?') });
  if (!how) return;
  if (how.how === 'spec') {
    // Come una bozza scritta a mano, non ancora data a Claude: porta con sé l'Issue, che passa alla task.
    const d = await S.saveDraft(p.repo, { kind: 'free', fields: { title }, free: GI.issueRequest(i), issue });
    await S.logEvent(p.repo, { type: 'spec', draft: d.id, title, ...LE('Bozza dalla Issue #{0}', i.number) });
    return refresh({ select: { project: p.repo, draft: d.id, soft: true } });
  }
  const mode = taskMode();
  if (!await maatGate(p.repo, mode)) return;
  return startTask(p.repo, { request: GI.issueRequest(i), title, mode, issue });
}

// «Correggi con una task»: dalla selezione dell'editor, dalle diagnostiche (Problemi, lampadina) o dai test rossi del
// pannello nasce una task con il contesto già dentro (lib/fix.js). Prima una conferma breve: la prima riga della
// richiesta, modificabile. Il progetto è quello che contiene il file (anche dentro il worktree di una task).
const sameDir = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
function projectOfFile(file) {
  let best = null;
  const f = path.resolve(file);
  for (const p of model.projects) {
    for (const [root, t] of [[p.repo, null], ...p.tasks.filter(t => t.worktree && !t.merged).map(t => [t.worktree, t])]) {
      const r = path.resolve(root), rel = path.relative(r, f);
      const inside = sameDir(r, f) || (rel && !rel.startsWith('..') && !path.isAbsolute(rel));
      if (inside && (!best || r.length > best.root.length)) best = { p, t, root: r, rel: rel.split(path.sep).join('/') };
    }
  }
  return best;
}
async function pickProject() {
  if (model.projects.length < 2) return model.projects[0] || null;
  const pick = await vscode.window.showQuickPick(model.projects.map(p => ({ label: p.name, description: p.repo, p })), { title: L('Correggi con una task'), placeHolder: L('In quale progetto?') });
  return pick ? pick.p : null;
}
// Una diagnostica di VS Code → { message, source, code, line (1-based), severity }
const diagOf = d => ({ message: d.message, source: d.source || '', code: d.code, line: d.range.start.line + 1, severity: typeof d.severity === 'number' ? d.severity : 0 });
async function fixWithTask(uri, range, diags) {
  if (!model.projects.length) await refresh();
  const ed = vscode.window.activeTextEditor;
  const file = (uri && uri.fsPath) || (ed && ed.document.uri.fsPath);
  if (!file) { vscode.window.showInformationMessage(L('Apri un file e seleziona il codice da correggere, oppure mettiti su un problema segnalato.')); return; }
  const doc = ed && ed.document.uri.fsPath === file ? ed.document : (vscode.workspace.textDocuments || []).find(d => d.uri && d.uri.fsPath === file) || null;
  const found = projectOfFile(file);
  const p = found ? found.p : await pickProject();
  if (!p) { if (!model.projects.length) vscode.window.showInformationMessage(L('Nessun progetto in Maat Studio: aggiungine uno prima.')); return; }
  const rel = found ? found.rel : path.basename(file);
  const lines = () => (doc ? doc.getText().split(/\r?\n/) : []);
  const all = (vscode.languages && vscode.languages.getDiagnostics ? vscode.languages.getDiagnostics(vscode.Uri.file(file)) || [] : []).filter(d => (d.severity || 0) <= 1);
  const sel = ed && doc === ed.document && ed.selection && !ed.selection.isEmpty ? ed.selection : null;
  let fix;
  if (Array.isArray(diags) && diags.length) {
    const l0 = diags[0].range.start.line, from = Math.max(0, l0 - 3);
    fix = FX.fromDiagnostics({ file: rel, diagnostics: diags.map(diagOf), snippet: doc ? { start: from + 1, code: lines().slice(from, l0 + 4).join('\n') } : null, language: doc ? doc.languageId : '' });
  } else if (sel) {
    const s = sel.start.line, e = sel.end.character === 0 && sel.end.line > s ? sel.end.line - 1 : sel.end.line;
    fix = FX.fromSelection({ file: rel, start: s + 1, end: e + 1, code: doc.getText(sel), language: doc.languageId, diagnostics: all.filter(d => d.range.start.line <= e && d.range.end.line >= s).map(diagOf) });
  } else {
    const line = ed && doc === ed.document && ed.selection ? ed.selection.active.line : -1;
    const here = all.filter(d => d.range.start.line <= line && d.range.end.line >= line), list = here.length ? here : all;
    if (!list.length) { vscode.window.showInformationMessage(L('Nessun problema segnalato in {0}: seleziona il codice da correggere.', rel)); return; }
    const l0 = list[0].range.start.line, from = Math.max(0, l0 - 3);
    fix = FX.fromDiagnostics({ file: rel, diagnostics: list.map(diagOf), snippet: doc ? { start: from + 1, code: lines().slice(from, l0 + 4).join('\n') } : null, language: doc ? doc.languageId : '' });
  }
  // il file non salvato nell'editor: la correzione legge il disco, non l'editor
  if (doc && doc.isDirty) {
    const B_SAVE = L('Salva e continua'), B_ON = L('Continua senza');
    const b = await vscode.window.showWarningMessage(L('{0} ha modifiche non salvate nell\'editor: la correzione non le vedrebbe.', rel), { modal: true }, B_SAVE, B_ON);
    if (!b) return null;
    if (b === B_SAVE && doc.save) await doc.save();
  }
  // il file è nella cartella di una task non ancora unita: la correzione parte dal suo codice (non da main, dove non c'è)
  const src = found && found.t;
  if (src) return fixFromTask(p, src, fix);
  // nella cartella principale: le modifiche non ancora in un commit restano fuori, e lo si dice prima
  if (found) {
    const st = await G.out(p.repo, ['status', '--porcelain', '--untracked-files=all', '--', rel]).catch(() => '');
    if (st.trim()) {
      const B_GO = L('Parti dall\'ultimo commit');
      const b = await vscode.window.showWarningMessage(L('{0} ha modifiche non ancora in un commit nella cartella principale: la correzione parte dall\'ultimo commit di {1} e non le vedrà. Per includerle, fai prima un commit.', rel, p.base || 'main'), { modal: true }, B_GO);
      if (b !== B_GO) return null;
    }
  }
  return confirmFix(p, fix);
}
// Le correzioni del codice di task non ancora unite partono dal ramo di quelle task, e si uniscono dopo di loro
// (mergeAfter, A.mergeCheck): prima porterebbero in main anche il loro codice. Le modifiche non ancora in un commit di
// quelle task non si ignorano in silenzio: si chiede se salvarle prima in un commit sul loro ramo (come fa l'unione),
// così la correzione le vede e, stando nella storia del ramo, all'unione non si duplicano; oppure si parte senza.
// null: annullato. Altrimenti { skipped: task le cui modifiche restano fuori }.
async function pendingChoice(p, tasks) {
  const dirty = [];
  for (const t of tasks) if (t.worktree && fs.existsSync(t.worktree) && await A.isDirty(t.worktree)) dirty.push(t);
  if (!dirty.length) return { skipped: [] };
  const B_SAVE = L('Salva in un commit'), B_SKIP = L('Parti senza');
  const b = await vscode.window.showWarningMessage(L('{0}: ci sono modifiche non ancora in un commit. La correzione parte dal ramo della task: le salvo prima in un commit sul suo ramo, così le vede?', dirty.map(t => `«${t.title}»`).join(', ')), { modal: true, detail: L('«Parti senza»: la correzione non vedrà quelle modifiche, che restano dove sono.') }, B_SAVE, B_SKIP);
  if (!b) return null;
  if (b === B_SKIP) return { skipped: dirty };
  for (const t of dirty) await A.commitPending(p.repo, t.id, 'Salvate da Maat Studio prima di una task correttiva.');
  return { skipped: [] };
}
const taskRefs = list => list.map(t => ({ id: t.id, title: t.title }));
function fixFromTask(p, t, fix) {
  return confirmFix(p, fix, {}, L('Parte dal ramo di «{0}» e si unisce dopo di lei.', t.title), async () => {
    const pc = await pendingChoice(p, [t]);
    if (!pc) return null;
    const origin = pc.skipped.length
      ? L('Il codice da correggere è quello della task «{0}» (ramo {1}): questa cartella parte dal suo ultimo commit, senza le sue modifiche non ancora in un commit. Le modifiche di quella task ci sono già: correggi solo il problema indicato.', t.title, t.branch)
      : L('Il codice da correggere è quello della task «{0}» (ramo {1}): questa cartella parte dal suo ultimo commit. Le modifiche di quella task ci sono già: correggi solo il problema indicato.', t.title, t.branch);
    return { origin, extra: { fromTaskId: t.id, mergeAfter: taskRefs([t]) } };
  });
}
// La conferma: la prima riga della richiesta, modificabile; Esc annulla. extra: per esempio { fromTaskId }.
// prepare (facoltativo): dopo la conferma, prima di creare la task; restituisce { origin, extra } o null (annulla).
async function confirmFix(p, fix, extra = {}, note = '', prepare = null) {
  const v = await vscode.window.showInputBox({ title: L('Correggi con una task · {0}', p.name), prompt: [fix.summary, note, L('Invio crea la task, Esc annulla.')].filter(Boolean).join(' '), value: fix.instruction, validateInput: x => (String(x || '').trim() ? null : L('Scrivi cosa correggere')) });
  if (v === undefined || !String(v).trim()) return null;
  const mode = taskMode();
  if (!await maatGate(p.repo, mode)) return null;
  if (prepare) {
    const r = await prepare();
    if (!r) return null;
    fix = FX.withOrigin(fix, r.origin);
    extra = { ...extra, ...r.extra };
  }
  const created = await startTask(p.repo, { request: FX.request(fix, v), mode, ...extra });
  if (created && !panel) openPanel({ project: p.repo, task: created.id, view: 'flow' });
  return created;
}
// Test rossi di una task (l'ultima corsa rossa, o quella della suite scelta): la task nuova parte dal suo ramo.
async function fixTests(p, t, suite) {
  const runs = (t.testRuns || []).filter(r => !r.ok && (!suite || r.suite === suite));
  const r = t.lastTest && !t.lastTest.ok && (!suite || t.lastTest.suite === suite) ? t.lastTest : runs[runs.length - 1];
  if (!r) { post({ type: 'toast', text: L('Nessun test rosso da correggere') }); return; }
  const multi = (p.testSuites || []).length > 1;
  const fix = FX.fromTests({ taskTitle: t.title, suite: multi ? r.suite : null, command: r.command, tail: r.tail, passed: r.passed, failed: r.failed });
  // la correzione fa parte della stessa task: la richiesta va alla sua sessione (ripresa se chiusa), nel suo worktree.
  // Una task correttiva a parte solo se la task è già unita o non ha più la cartella.
  return t.worktree && !t.merged ? fixInTask(p, t, r) : confirmFix(p, fix);
}
// «Chiedi a Claude di correggere» dalla notifica dei test rossi: come il pulsante del pannello (stessa task se ha il
// suo worktree, con la sessione ripresa se il terminale è chiuso), con gli stessi esiti detti.
function fixFromNotice(p, t, r) {
  const f = findTask(p && p.repo, t.id);
  const tt = (f && f.t) || t, pp = (f && f.p) || p;
  return (tt.worktree && tt.st !== 'merged' ? fixInTask(pp, tt, r || {}) : Promise.resolve(post({ type: 'toast', text: byEng(t, L('Questa task non ha più il suo worktree: usa «Fai correggere a Claude» nel pannello.')), ms: 7000 }))).catch(showError);
}
async function fixInTask(p, t, r, { auto = 0, verdict = null } = {}) {
  const names = verdict && verdict.kind === 'new' && verdict.fresh.length ? verdict.fresh : FX.failedTestNames(r.tail);
  const tot = typeof r.passed === 'number' && typeof r.failed === 'number' ? r.passed + r.failed : null;
  const count = r.failed != null && tot ? L('{0} falliti su {1}', r.failed, tot) : L('rossi');
  const tail = oneLine(FX.usefulTail(r.tail, 14)).slice(-900);
  const line = oneLine(L('I test di questa task sono rossi ({0}), comando «{1}».', count, r.command || '')
    + (names.length ? ' ' + L('Falliti: {0}.', names.slice(0, 8).join(', ')) : '')
    + (verdict && verdict.kind === 'new' ? ' ' + (verdict.worse ? L('Su {0}, senza questa task, gli stessi test falliscono ma la suite sta meglio (più test passati, meno falliti): il peggioramento nasce dalle sue modifiche.', verdict.into) : L('Su {0}, senza questa task, questi test passano: il guasto nasce dalle sue modifiche.', verdict.into)) : '')
    + (tail ? ' ' + L('Ultime righe dell\'uscita: {0}', tail) : '')
    + ' ' + L('Trova la causa e correggila qui, con la modifica più piccola possibile. Se sei certo che il guasto non dipende da questa task, non cambiare codice: spiegalo e fermati (allora la task non si unisce da sola). Poi rifai i test.')
    + ' ' + L('Il comando dei test lo decide Maat Studio, non i file del progetto: se un test va escluso, dillo, e lo cambia chi usa il pannello.')).slice(0, 2400);
  const sent = async () => {
    backToWork(t, byEng(t, L('Claude corregge i test rossi ({0})', count)));
    await S.logEvent(p.repo, { type: 'fix', task: t.id, title: t.title, ...LE('Correzione dei test chiesta nella stessa task: {0}', count) });
    post({ type: 'toast', text: auto ? byEng(t, L('Test rossi: Claude li corregge nella stessa task «{0}» (giro {1} di {2}). Quando ha finito i test ripartono da soli.', t.title, auto, FX.TEST_FIX_MAX)) : byEng(t, L('Chiesto a Claude, nella stessa task «{0}», di correggere i test rossi. Lo vedi al lavoro nella scheda; poi rifai i test.', t.title)), ms: 8000 });
    await refresh();
  };
  // il giro automatico: senza il punto di ripristino la richiesta non parte e lo dice l'avviso (MAAT-03), con il motivo
  const how = await deliverToAgent(t, line, auto ? { auto: true, after: sent } : {});
  if (!how) { if (!cpHeld.has(t.id)) post({ type: 'toast', text: L('Richiesta di correzione non inviata: la sessione non è ripartita.'), ms: 7000 }); await refresh(); return false; }
  await sent();
  return true;
}
// Test rossi della prova insieme: l'esito salvato, con la coda intera. La correzione parte dall'unione delle task
// della prova ancora da unire, rifatta dai loro ultimi commit (dopo aver chiesto per le modifiche non in un commit):
// così discende dai loro rami e, unita dopo di loro, porta in main solo la correzione. Se è lo stesso codice della
// prova lo si dice, altrimenti si avverte che può essere diverso.
async function fixCombined(repo) {
  const p = findProject(repo);
  if (!p) return;
  const last = S.readJson(path.join(await S.home(p.repo), 'tests', 'insieme.json'), null);
  if (!last || last.ok || last.stoppedAt) { post({ type: 'toast', text: L('Nessun test rosso da correggere') }); return; }
  const involved = (last.tasks || []).map(x => ({ id: x.id, title: x.title }));
  const fix = FX.fromTests({ together: involved.map(x => x.title), command: last.command, tail: last.tail, passed: last.passed, failed: last.failed });
  const base = p.base || 'main', names = list => list.map(x => `«${x.title}»`).join(', ');
  const live = involved.map(x => p.tasks.find(t => t.id === x.id) || null);
  const open = live.filter(t => t && t.worktree && !t.merged);
  const gone = involved.filter((x, i) => !live[i] || (!live[i].merged && !live[i].worktree));
  return confirmFix(p, fix, {}, L('Parte dall\'unione delle task della prova insieme e si unisce dopo di loro.'), async () => {
    const lost = gone.length ? `\n${L('Non ci sono più, e non sono in questa cartella: {0}.', names(gone))}` : '';
    if (!open.length) return { origin: L('Le task della prova insieme sono già unite o non ci sono più: questa cartella parte da {0}.', base) + lost, extra: {} };
    const pc = await pendingChoice(p, open);
    if (!pc) return null;
    const m = await C.mergeSnapshots(p.repo, await G.revParse(p.repo, base), open, { committed: true });
    if (m.stoppedAt) throw new A.UserError(L('Unendo «{0}» c\'è un conflitto in {1}: rifai la prova insieme.', m.stoppedAt.title, (m.conflicts || []).join(', ')));
    const tree = sha => G.out(p.repo, ['rev-parse', `${sha}^{tree}`]).catch(() => null);
    const same = !!last.merged && (await tree(last.merged)) === (await tree(m.commit));
    const short = m.commit.slice(0, 10);
    const origin = (same
      ? L('Il codice da correggere è l\'unione di {0} su {1} (commit {2}), lo stesso codice della prova insieme: questa cartella parte da lì. Le modifiche di quelle task ci sono già: correggi solo ciò che si rompe unendole.', names(open), base, short)
      : L('Il codice da correggere è l\'unione di {0} su {1} (commit {2}), rifatta ora dagli ultimi commit delle task: può essere diverso da quello della prova insieme. Questa cartella parte da lì. Le modifiche di quelle task ci sono già: correggi solo ciò che si rompe unendole.', names(open), base, short)) + lost;
    return { origin, extra: { fromCommit: m.commit, mergeAfter: taskRefs(open) } };
  });
}
// La lampadina sulle diagnostiche, solo nei file dei progetti di Maat Studio.
const fixCodeActions = {
  provideCodeActions(doc, range, context) {
    const ds = (context && context.diagnostics) || [];
    if (!ds.length || !doc || !doc.uri || !projectOfFile(doc.uri.fsPath)) return [];
    const a = new vscode.CodeAction(L('Correggi con una task di Maat Studio'), vscode.CodeActionKind.QuickFix);
    a.diagnostics = ds;
    a.command = { command: 'maatStudio.fixWithTask', title: L('Correggi con una task di Maat Studio'), arguments: [doc.uri, range, ds] };
    return [a];
  },
};

// PR collegate all'Issue di una task o di una bozza (e al ramo pubblicato della task): solo a richiesta, con una
// cache breve per non chiedere a GitHub a ogni clic. Il risultato resta nel modello del pannello (item.gh).
const ghLinks = new Map();
const GH_TTL = 60000;
async function loadGhLinks(repo, a) {
  const p = findProject(repo);
  if (!p) return;
  const item = a.kind === 'draft' ? p.drafts.find(x => x.id === a.id) : p.tasks.find(x => x.id === a.id);
  if (!item) return;
  const key = `${p.repo}|${item.id}`;
  const old = ghLinks.get(key);
  if (old && old.prs && Date.now() - old.at < GH_TTL) return refresh();
  ghLinks.set(key, { at: Date.now(), loading: true });
  await refresh();
  try {
    const r = await GI.linkedPulls(p.repo, { issue: item.issue && item.issue.number, branch: a.kind === 'draft' ? null : item.branch, remote: (p.sync || {}).remote || undefined });
    ghLinks.set(key, { at: Date.now(), prs: r.prs, published: r.published });
  } catch (e) {
    ghLinks.set(key, { at: Date.now(), error: e.message });
  }
  return refresh();
}

// Comando «Sistema tutto automaticamente»: il progetto con qualcosa da sistemare (se sono più d'uno, si sceglie).
async function fixAllCommand() {
  await refresh();
  const todo = model.projects.filter(p => (p.env || []).length);
  if (!todo.length) { vscode.window.showInformationMessage(L('Niente da sistemare: l\'ambiente è a posto.')); return; }
  const it = todo.length === 1 ? { p: todo[0] } : await vscode.window.showQuickPick(todo.map(p => ({ label: p.name, description: L('{0} da sistemare', p.env.length), detail: p.env.map(e => e.title).join(' · '), p })), { title: L('Sistema tutto automaticamente') });
  if (it) return AFX.fixAll(it.p.repo);
}

// Le suite di verifica del progetto (frontend, backend, integrazione, end-to-end, build…). Con una suite sola, o
// nessuna, si sceglie il comando dei test come prima; si può aggiungere un'altra suite. Clic su una suite: rinomina,
// cambia il comando, attiva o disattiva, «solo a richiesta», togli.
async function setTestCommand(repo) {
  const p = findProject(repo);
  if (!p) return;
  const cur = p.testSuites || [], auto = p.testCommandAuto;
  const s0 = await S.loadSettings(p.repo);
  const explicit = Array.isArray(s0.testSuites) && s0.testSuites.length > 0;
  // i comandi riconosciuti: quelli di sempre e quelli del riconoscimento con la fiducia (monorepo, altri linguaggi), dal più probabile
  const found = DT.mergeSuggestions(S.suiteCandidates(p.repo), DT.scanCached(p.repo, { force: true }));
  const EXAMPLES = [['npm test', L('JavaScript/TypeScript con npm')], ['python -m pytest -q', L('Python con pytest')], ['go test ./...', 'Go'], ['cargo test', 'Rust'], ['dotnet test', '.NET'], ['pio test -e native', L('Arduino/PlatformIO, test sul PC')], ['make test', L('progetti con un Makefile')], ['npm run build', L('la build come verifica')]];
  const KIND = { frontend: 'frontend', backend: 'backend', integration: L('integrazione'), e2e: 'end-to-end', build: 'build', other: L('altro') };
  const descr = x => [x.kind ? KIND[x.kind] : '', x.onDemand ? L('solo a richiesta') : '', x.enabled === false ? L('disattivata') : ''].filter(Boolean).join(' · ');
  const items = [];
  if (cur.length) {
    items.push({ label: L('Suite di verifica'), kind: vscode.QuickPickItemKind.Separator });
    for (const x of cur) items.push({ label: `$(beaker) ${x.name}`, description: [descr(x), auto ? L('riconosciuto') : ''].filter(Boolean).join(' · '), detail: x.command, suite: x.name });
  }
  const news = found.filter(c => !cur.some(x => x.command === c.command));
  if (news.length) {
    items.push({ label: L('Trovati in questo progetto'), kind: vscode.QuickPickItemKind.Separator });
    news.forEach((c, i) => items.push({ label: `${i === 0 && !cur.length ? '$(sparkle) ' : '$(add) '}${c.command}`, description: [i === 0 && !cur.length ? L('consigliato') : '', c.kind ? KIND[c.kind] : '', c.onDemand ? L('solo a richiesta') : ''].filter(Boolean).join(' · '), detail: L('Perché: {0}', c.why), add: c }));
  }
  items.push({ label: news.length ? L('Altro') : L('Non ho riconosciuto altri comandi di verifica in questo progetto'), kind: vscode.QuickPickItemKind.Separator });
  if (found.length) items.push({ label: L('$(wand) Riconosci e verifica automaticamente'), detail: L('Sceglie il comando più probabile (o una suite per parte del progetto), lo prova con una corsa veloce e lo salva solo se risponde.'), detect: true });
  items.push({ label: L('$(edit) Scrivi un altro comando…'), detail: L('Qualunque comando da terminale; si esegue nella cartella della task e il risultato (verde/rosso) dipende dal codice di uscita.'), custom: true });
  if (!auto) items.push({ label: L('$(wand) Riconoscilo da solo'), detail: L('Toglie le tue scelte: Maat Studio usa il comando che riconosce nella radice del progetto, se c\'è.'), clear: true });
  items.push({ label: L('Esempi'), kind: vscode.QuickPickItemKind.Separator });
  for (const [c, w] of EXAMPLES) if (!found.some(f => f.command === c) && !cur.some(x => x.command === c)) items.push({ label: `$(lightbulb) ${c}`, description: w, cmd: c, example: true });
  const pick = await vscode.window.showQuickPick(items, { title: L('Suite di verifica di {0}', p.name), placeHolder: cur.length ? L('Clic su una suite per cambiarla, oppure aggiungine una') : L('Scegli il comando che esegue i test del progetto'), matchOnDetail: true });
  if (!pick) return;
  if (pick.detect) return AFX.detectTests(p.repo);

  // le suite scritte nelle impostazioni (anche quella riconosciuta, così resta com'è)
  let list = explicit ? s0.testSuites.filter(x => x && x.command).map(x => ({ ...x })) : cur.map(x => ({ name: x.name, command: x.command }));
  const uniq = n => { let x = n, i = 2; while (list.some(s => s.name === x)) x = `${n} ${i++}`; return x; };
  const save = async (text, legacy) => {
    const s = await S.loadSettings(p.repo);
    if (legacy !== undefined) { delete s.testSuites; if (legacy) s.testCommand = legacy; else delete s.testCommand; }
    else { delete s.testCommand; if (list.length) s.testSuites = list; else delete s.testSuites; }
    await S.saveSettings(p.repo, s);
    post({ type: 'toast', text });
    return refresh();
  };
  if (pick.clear) return save(L('Test di {0}: li riconosce Maat Studio', p.name), '');

  if (pick.suite) {
    const x = list.find(s => s.name === pick.suite);
    if (!x) return;
    const ops = [
      { label: L('$(edit) Rinomina'), op: 'rename' },
      { label: L('$(terminal) Cambia il comando'), description: x.command, op: 'command' },
      { label: x.onDemand ? L('$(debug-start) Togli «solo a richiesta»') : L('$(clock) Solo a richiesta'), detail: x.onDemand ? L('Torna a decidere se la task è verde e parte con gli altri test.') : L('Per le suite lunghe (end-to-end): non parte da sola e non blocca l\'unione, ma si vede che non è stata eseguita.'), op: 'onDemand' },
      { label: x.enabled === false ? L('$(check) Attiva') : L('$(circle-slash) Disattiva'), op: 'enabled' },
      { label: L('$(trash) Togli'), op: 'remove' },
    ];
    const o = await vscode.window.showQuickPick(ops, { title: L('Suite «{0}» di {1}', x.name, p.name), placeHolder: x.command });
    if (!o) return;
    if (o.op === 'rename') {
      const v = await vscode.window.showInputBox({ title: L('Nome della suite'), value: x.name, validateInput: v => !v.trim() ? L('Scrivi un nome') : v.trim() !== x.name && list.some(s => s.name === v.trim()) ? L('C\'è già una suite con questo nome') : null });
      if (v === undefined || !v.trim() || list.some(s => s !== x && s.name === v.trim())) return;
      x.name = v.trim();
    } else if (o.op === 'command') {
      const v = await vscode.window.showInputBox({ title: L('Comando della suite «{0}»', x.name), prompt: L('Si esegue nella cartella della task: esce con 0 = verdi, altrimenti rossi.'), value: x.command });
      if (v === undefined || !v.trim()) return;
      x.command = v.trim();
    } else if (o.op === 'onDemand') { if (x.onDemand) delete x.onDemand; else x.onDemand = true; }
    else if (o.op === 'enabled') { if (x.enabled === false) delete x.enabled; else x.enabled = false; }
    else if (o.op === 'remove') list = list.filter(s => s !== x);
    return save(L('Suite di verifica di {0} aggiornate', p.name));
  }

  // un comando nuovo: riconosciuto, scritto a mano o da un esempio
  let c = pick.add;
  if (!c) {
    const v = await vscode.window.showInputBox({ title: L('Comando di verifica di {0}', p.name), prompt: L('Si esegue nella cartella della task: esce con 0 = verdi, altrimenti rossi.'), value: pick.cmd || '', placeHolder: L('per esempio npm test') });
    if (v === undefined || !v.trim()) return;
    c = S.suiteFromCandidate({ cmd: v.trim(), why: '' });
  }
  // senza suite scelte e con al più un comando: si sostituisce, come prima, oppure si aggiunge una seconda suite
  if (!explicit && list.length <= 1) {
    let how = 'replace';
    if (list.length) {
      const B_REPL = L('Usalo come comando dei test'), B_ADD = L('Aggiungilo come altra suite');
      const h = await vscode.window.showQuickPick([{ label: B_REPL, detail: L('Al posto di {0}', list[0].command), how: 'replace' }, { label: B_ADD, detail: L('Insieme a {0}: la task è verde solo se lo sono tutte', list[0].command), how: 'add' }], { title: c.command });
      if (!h) return;
      how = h.how;
    }
    if (how === 'replace') return save(L('Test di {0}: {1}', p.name, c.command), c.command);
  }
  const name = await vscode.window.showInputBox({ title: L('Nome della suite'), prompt: c.command, value: uniq(c.name), validateInput: v => !v.trim() ? L('Scrivi un nome') : list.some(s => s.name === v.trim()) ? L('C\'è già una suite con questo nome') : null });
  if (name === undefined || !name.trim() || list.some(s => s.name === name.trim())) return;
  list.push({ name: name.trim(), command: c.command, ...(c.kind ? { kind: c.kind } : {}), ...(c.onDemand ? { onDemand: true } : {}) });
  return save(L('Suite «{0}» aggiunta a {1}', name.trim(), p.name));
}

// Le suite da eseguire su una task: quella scelta, oppure quelle che decidono (attive, non «solo a richiesta»); se sono
// tutte a richiesta, il pulsante le esegue tutte. Ogni esito porta l'impronta del codice provato. true se tutte verdi.
// ---------- Pubblicazione: DEV, poi produzione ----------
// Dopo l'unione il codice del ramo principale si pubblica con i comandi scelti per il progetto (Configura): prima DEV,
// poi — solo dopo un DEV riuscito sullo stesso commit e con una conferma esplicita — la produzione. Il comando gira nella
// cartella principale, senza tastiera (stdin chiuso), con MAAT_DEPLOY_ENV e MAAT_COMMIT; l'uscita si vede nel Flusso
// mentre gira e l'esito resta in deploy.json con il commit pubblicato.
// Il dialogo «Pubblicazione» è nel pannello (media/panel/deploy-setup.js): da qui (comando «Pubblica» senza comando) si
// apre il pannello con il dialogo sopra il Flusso.
async function deploySetup(repo, env) {
  const p = findProject(repo); if (!p) return;
  openPanel({ project: p.repo, view: 'flow', deploy: env });
}
// Il salvataggio dal dialogo: il comando su una riga, l'indirizzo http(s) o niente; vuoto = tolto.
async function deploySave(repo, env, cmd, url) {
  const p = findProject(repo); if (!p) return;
  const c = typeof cmd === 'string' ? cmd.trim() : '', u = typeof url === 'string' ? url.trim() : '';
  if (/[\r\n]/.test(c) || c.length > 2000) throw new A.UserError(L('Il comando va su una riga: per più passi usa uno script.'));
  if (u && (!/^https?:\/\/\S+$/.test(u) || u.length > 500)) throw new A.UserError(L('L\'indirizzo deve iniziare con http:// o https://, oppure lascialo vuoto.'));
  const s = await S.loadSettings(p.repo);
  // STUDIO-05 / MAAT-06: che cosa dice il comando di DEV (testo e, se è uno script del progetto, quello che fa; mai
  // eseguito). DEV parte da solo dopo ogni unione: un comando che indica solo la produzione si salva per DEV soltanto
  // con una conferma specifica, qui, una volta (ricordata per quel comando: nessuna domanda alle pubblicazioni né a un
  // nuovo salvataggio uguale). Le impostazioni scritte da versioni di prima (senza questo segno) non si toccano e
  // continuano a pubblicare come prima, salvo un comando che indica la produzione (devCheck, J1).
  // MAAT-06 (0.19.4): anche un comando di cui non si capisce l'ambiente («ambiguous»: un nome generico, indicazioni di
  // tutti e due, una cartella che non si può seguire) chiede una conferma PRIMA di essere salvato, non un avviso dopo:
  // annullata, niente si salva (resta la configurazione di prima); confermata, DEV parte da solo come per ogni comando.
  // La conferma vale per quel comando e per quello che fa eseguire adesso (deployAck.devAmbiguous: testo e impronta):
  // nessuna domanda alle pubblicazioni né a un nuovo salvataggio uguale; un comando diverso, o uno script che nel
  // frattempo è cambiato, si rivaluta. Il comando già salvato, con la stessa impronta (o da una versione senza
  // impronta), si risalva senza domande: continua come prima.
  let risk = null, info = null;
  if (c && env === 'dev') {
    try { const wt = (await G.worktrees(p.repo).catch(() => []))[0]; info = require('./lib/deploy-detect').devRiskInfo(wt ? wt.path : p.repo, c); risk = info.risk; } catch { /* niente da dire */ }
    if (risk === 'prod' && (s.deployAck || {}).dev !== c) {
      const B_SAVE = L('Salva per DEV');
      const b = await vscode.window.showWarningMessage(L('«{0}» sembra pubblicare in PRODUZIONE, non su DEV.', c), { modal: true, detail: L('Il comando (o lo script che esegue) contiene un\'indicazione di produzione, per esempio --prod o production. Salvato per DEV, partirebbe da solo dopo ogni unione automatica. Salvalo per DEV solo se sei sicuro che pubblica nell\'ambiente di prova. Lo chiedo solo ora, non alle pubblicazioni.') }, B_SAVE);
      if (b !== B_SAVE) { post({ type: 'toast', text: L('Pubblicazione su DEV: comando non salvato'), ms: 6000 }); return refresh(); }
      s.deployAck = { ...(s.deployAck || {}), dev: c };
      await S.logEvent(p.repo, { type: 'deploy', env: 'dev', ...LE('Comando di DEV con indicazioni di produzione salvato con la tua conferma: {0}', c) }).catch(() => {});
    }
    if (risk === 'ambiguous' && !ambiguousKnown(s, c, info)) {
      const B_SAVE = L('Salva per DEV');
      const why = info && Array.isArray(info.unresolved) && info.unresolved.length ? L('Non riesco a seguire, senza eseguirlo, dove lavora: {0}.', info.unresolved.slice(0, 3).join(' · ')) + ' ' : '';
      const b = await vscode.window.showWarningMessage(L('«{0}»: il nome non dice se pubblica su DEV o in produzione (ambiente non determinabile).', c), { modal: true, detail: why + L('Salvato per DEV, partirebbe da solo dopo ogni unione automatica. Salvalo solo se sei sicuro che pubblica nell\'ambiente di prova: lo chiedo solo ora, non alle pubblicazioni; se il comando o quello che esegue cambia, lo richiedo. Non lo eseguo per capirlo.') }, B_SAVE);
      if (b !== B_SAVE) { post({ type: 'toast', text: L('Pubblicazione su DEV: comando non salvato'), ms: 6000 }); return refresh(); }
      s.deployAck = { ...(s.deployAck || {}), devAmbiguous: { cmd: c, key: (info && info.key) || null } };
      await S.logEvent(p.repo, { type: 'deploy', env: 'dev', ...LE('Comando di DEV dall\'ambiente non determinabile salvato con la tua conferma: {0}', c) }).catch(() => {});
    }
  }
  s.deploy = { ...(s.deploy || {}), [env]: c };
  s.deployUrl = { ...(s.deployUrl || {}), [env]: c ? u : '' };
  // l'impronta di quello che il comando di DEV fa eseguire, com'era quando l'hai salvato (afterMergeDeploy)
  // (revisione E: con la versione delle regole di riconoscimento che l'hanno calcolata, devCheck)
  if (env === 'dev') { const dc = { ...(s.deployCheck || {}) }; if (c && info && info.key) dc.dev = { cmd: c, key: info.key, risk: info.risk || null, rules: require('./lib/deploy-detect').RULES }; else if (c) dc.dev = { cmd: c, key: null, risk: null }; /* D9: riconoscimento non riuscito: impronta vuota, così devDrift ricontrolla ogni volta */ else delete dc.dev; s.deployCheck = dc; }
  await S.saveSettings(p.repo, s);
  post({ type: 'toast', text: c ? L('Pubblicazione {0}: comando salvato', env === 'prod' ? L('in produzione') : L('su DEV')) : L('Pubblicazione {0}: comando tolto', env === 'prod' ? L('in produzione') : L('su DEV')) });
  return refresh();
}
// MAAT-06: un comando di DEV ambiguo già accettato così com'è: confermato con questa impronta, oppure è il comando già
// salvato e quello che esegue non è cambiato (o è stato salvato da una versione senza impronta: continua come prima).
// Un riconoscimento non riuscito (impronta null) non vale come «uguale».
function ambiguousKnown(s, c, info) {
  const key = info && info.key, ack = ((s || {}).deployAck || {}).devAmbiguous, chk = ((s || {}).deployCheck || {}).dev;
  if (ack && ack.cmd === c && key && ack.key === key) return true;
  if (((s || {}).deploy || {}).dev !== c) return false;
  // impostazioni di una versione di prima (nessuna impronta): un ambiguo che pubblicava già si risalva senza domande (MAAT-06)
  if (!chk) return true;
  // revisione E: un'impronta salvata con le regole di prima come «niente da dire» non vale come accettato: con le regole
  // nuove è ambiguo (per esempio «bash ~/deploy.sh»), e risalvarlo chiede la conferma
  const known = Number(chk.rules) >= require('./lib/deploy-detect').RULES || chk.risk === 'ambiguous' || chk.risk === 'prod';
  return chk.cmd === c && !!key && chk.key === key && known;
}
// «Fallo preparare a Claude»: una task con la richiesta di lib/deploy-detect.js; lo script che scrive, una volta unito,
// si riconosce nel dialogo.
async function deployAsk(repo, env) {
  const p = findProject(repo); if (!p) return;
  const mode = taskMode();
  if (!await maatGate(p.repo, mode)) return;
  return startTask(p.repo, { request: require('./lib/deploy-detect').claudeRequest(env), mode });
}
async function deployHide(repo, id) {
  const p = findProject(repo); if (!p || !id) return;
  const f = path.join(await S.home(p.repo), 'deploy.json');
  S.updateJson(f, {}, dj => { dj.hidden = [...new Set([...(Array.isArray(dj.hidden) ? dj.hidden : []), id])].slice(-200); return true; });
  return refresh();
}
// Dopo un'unione (una o «Unisci tutte»): se almeno una task non si ferma all'unione (stopAt, predefinito «dev») e c'è il
// comando di DEV, la pubblicazione su DEV parte da sola, senza conferma: le stesse regole del pulsante, e se qualcosa non
// torna (cartella su un altro ramo, file non in un commit, un'altra in corso) non parte e lo dice. La produzione mai da
// sola: per le task «fino alla produzione», dopo un DEV riuscito, un avviso con il pulsante (che chiede conferma).
// Il comando di DEV salvato con la sua impronta (deploySave) che adesso, per quello che fa eseguire, indica la produzione
// con un'impronta diversa da quella salvata: non parte da solo. Si guarda prima di partire (afterMergeDeploy) e di nuovo
// sotto il lucchetto (deployRun automatico: un nuovo tentativo dopo un'attesa vede lo script com'è in quel momento).
// → false (parte), 'changed' (quello che esegue è cambiato e potrebbe pubblicare in produzione), 'rules' (impronta salvata
// con regole di riconoscimento di prima: non si sa se è cambiato lo script o solo le regole, e adesso potrebbe pubblicare in
// produzione). Le stringhe sono vere come prima: chi controlla solo «c'è deriva» non cambia.
function devDrift(s, dir) { return devCheck(s, dir).drift; }
// Revisione E (0.19.4): l'impronta salvata porta la versione delle regole (deployCheck.dev.rules, lib/deploy-detect
// RULES). Salvata da una versione di prima (senza numero, o con uno più vecchio), la sola impronta diversa non conta come
// deriva: si ricalcola e, se adesso non c'è rischio (o è lo stesso di allora con la stessa impronta), l'impronta si
// aggiorna in silenzio (upgrade: afterMergeDeploy la scrive); se adesso potrebbe pubblicare in produzione, DEV non parte
// da solo, con il motivo vero (drift 'rules'): le regole sono cambiate, va salvato di nuovo per confermarlo.
const RISK_RANK = { prod: 2, ambiguous: 1 };
function devCheck(s, dir) {
  const chk = ((s || {}).deployCheck || {}).dev;
  const cmd = ((s || {}).deploy || {}).dev;
  const dd = require('./lib/deploy-detect');
  // J1 (cicli 3 e 4): nessuna impronta (salvato con la 0.19.3 o prima, o scritto a mano nelle impostazioni): il comando non
  // è mai stato controllato. Se indica la produzione non parte da solo. Altrimenti (anche ambiguo: un nome generico) pubblica
  // come prima, come chiedono le impostazioni di una versione di prima (MAAT-06), e l'impronta di quello che esegue adesso
  // si scrive in silenzio, con il suo rischio: da lì un passo di produzione aggiunto dopo (da una task) cambia l'impronta e
  // DEV non parte da solo (D8)
  if (!chk) {
    if (typeof cmd !== 'string' || !cmd.trim()) return { drift: false };
    let info; try { info = dd.devRiskInfo(dir, cmd); } catch { return { drift: 'unchecked' }; }
    if (info.risk === 'prod') return { drift: 'unchecked' };
    return { drift: false, upgrade: { cmd, key: info.key, risk: info.risk || null, rules: dd.RULES, was: null } };
  }
  // comando cambiato a mano nelle impostazioni (senza passare da «Pubblicazione»): mai controllato, parte da solo solo se
  // non indica la produzione
  if (chk.cmd !== cmd) { try { const r = dd.devRiskInfo(dir, cmd).risk; return { drift: r === 'prod' || r === 'ambiguous' ? 'changed' : false }; } catch { return { drift: 'changed' }; } }
  let info;
  try { info = dd.devRiskInfo(dir, chk.cmd); } catch { return { drift: 'changed' }; }
  const risky = info.risk === 'prod' || info.risk === 'ambiguous';
  if (!(Number(chk.rules) >= dd.RULES) && chk.key) {
    const same = info.key === chk.key;
    // con le regole nuove il rischio è peggiorato (per esempio uno script fuori dal progetto, che prima non si vedeva)
    const worse = (RISK_RANK[info.risk] || 0) > (RISK_RANK[chk.risk] || 0);
    if (risky && (!same || worse)) return { drift: 'rules' };
    return { drift: false, upgrade: { cmd: chk.cmd, key: info.key, risk: info.risk || null, rules: dd.RULES, was: chk.key } };
  }
  // l'impronta non cambia per commenti, echo e spazi; cambia per tutto il resto. Un comando che indica la produzione e fa
  // eseguire qualcosa di diverso da quello che hai salvato (o confermato) si risalva prima di ripartire da solo
  // D6: anche quando il rischio peggiora rispetto al salvataggio (niente → ambiguo: è comparso un passo di produzione in
  // uno script che parlava solo di DEV)
  // D8: e quando era già ambiguo e cambia restando ambiguo (uno script con rami per DEV e per la produzione)
  return { drift: info.key !== chk.key && risky ? 'changed' : false };
}
// l'impronta di una versione di prima aggiornata in silenzio (devCheck): solo se nel frattempo nessuno l'ha cambiata
async function devCheckUpgrade(repo, up) {
  if (!up) return;
  const s = await S.loadSettings(repo).catch(() => null);
  const chk = s && (s.deployCheck || {}).dev;
  // J1: was null = non c'era nessuna impronta, e non deve esserci comparsa nel frattempo
  if (!s || (up.was === null ? chk : (!chk || chk.cmd !== up.cmd || chk.key !== up.was)) || (s.deploy || {}).dev !== up.cmd) return;
  s.deployCheck = { ...(s.deployCheck || {}), dev: { cmd: up.cmd, key: up.key, risk: up.risk, rules: up.rules } };
  await S.saveSettings(repo, s);
}
// MAAT-10: il punto di arrivo di adesso, dal registro sul disco (cambiato durante la prova o l'unione, anche da un'altra
// finestra); se non si legge, quello che si sapeva
async function stopNow(repo, t) {
  const reg = await M.loadRegistry(repo).catch(() => null);
  const r = reg && reg.tasks.find(x => x.id === t.id);
  return (r ? r.stopAt : t.stopAt) || 'dev';
}
// fromAuto (MAAT-02, 0.19.5): DEV dopo un'unione AUTOMATICA. Allora anche DEV dipende da maatStudio.autoMerge, riletta
// a ogni tentativo e subito prima che il comando parta (deployRun); DEV dopo un'unione fatta da te non cambia.
async function afterMergeDeploy(repo, merged, { fromAuto = false } = {}) {
  const p = findProject(repo); if (!p) return;
  // MAAT-10: il punto di arrivo e il comando di DEV di adesso, non quelli di quando l'unione è partita: «fermati
  // all'unione» scelto nel frattempo non pubblica; «fino a DEV» scelto nel frattempo sì; un comando tolto non parte
  const now = [];
  for (const t of merged || []) now.push({ ...t, stopAt: await stopNow(repo, t) });
  const want = now.filter(t => ['dev', 'prod'].includes(t.stopAt || 'dev'));
  const s0 = await S.loadSettings(p.repo).catch(() => null);
  const devCmd = s0 ? ((s0.deploy || {}).dev || '') : ((p.deploy || {}).dev || '');
  if (!want.length || !devCmd) return;
  // MAAT-06: il comando di DEV salvato con la sua impronta (da questa versione) che adesso indica la produzione con uno
  // script cambiato dopo il salvataggio (o dopo la tua conferma): non parte da solo. Lo si dice, con la pubblicazione a
  // mano (che chiede conferma). Le impostazioni di prima, senza impronta, pubblicano come prima se il comando non indica la
  // produzione; l'impronta si registra al primo uso (devCheck, J1).
  try {
    const s = await S.loadSettings(p.repo), chk = (s.deployCheck || {}).dev;
    const wt = (await G.worktrees(p.repo).catch(() => []))[0];
    const dc = devCheck(s, wt ? wt.path : p.repo);
    if (dc.drift) {
      const B_DEV = L('Pubblica su DEV…');
      if (dc.drift === 'unchecked') {
        await S.logEvent(p.repo, { type: 'deploy', env: 'dev', ...LE('DEV non partito da solo: il comando non è mai stato controllato e potrebbe indicare la produzione ({0}); va salvato di nuovo', devCmd) }).catch(() => {});
        vscode.window.showWarningMessage(L('DEV non parte da solo: «{0}» non è mai stato controllato (salvato con una versione di Maat Studio di prima, o scritto a mano nelle impostazioni) e potrebbe pubblicare in PRODUZIONE. Controllalo: se è giusto, salvalo di nuovo in «Pubblicazione», oppure pubblica a mano.', devCmd.length > 200 ? devCmd.slice(0, 200) + '…' : devCmd), B_DEV).then(b => { if (b === B_DEV) deployRun(p.repo, 'dev').catch(showError); });
        return;
      }
      if (dc.drift === 'rules') {
        // revisione E: salvato con le regole di riconoscimento di una versione di prima; non si sa se è cambiato lo script
        await S.logEvent(p.repo, { type: 'deploy', env: 'dev', ...LE('DEV non partito da solo: con le regole di riconoscimento nuove il comando potrebbe indicare la produzione ({0}); va salvato di nuovo', chk.cmd) }).catch(() => {});
        vscode.window.showWarningMessage(L('DEV non parte da solo: Maat Studio riconosce i comandi con regole cambiate, e con quelle nuove «{0}» potrebbe pubblicare in PRODUZIONE. L\'avevi salvato con le regole di prima: controllalo e, se è giusto, salvalo di nuovo in «Pubblicazione» per confermarlo, oppure pubblica a mano.', chk.cmd), B_DEV).then(b => { if (b === B_DEV) deployRun(p.repo, 'dev').catch(showError); });
        return;
      }
      await S.logEvent(p.repo, { type: 'deploy', env: 'dev', ...LE('DEV non partito da solo: lo script del comando è cambiato e potrebbe indicare la produzione ({0})', chk.cmd) }).catch(() => {});
      vscode.window.showWarningMessage(L('DEV non parte da solo: «{0}» potrebbe pubblicare in PRODUZIONE (quello che esegue è cambiato dopo che l\'hai salvato). Controllalo: se è giusto, salvalo di nuovo in «Pubblicazione», oppure pubblica a mano.', chk.cmd), B_DEV).then(b => { if (b === B_DEV) deployRun(p.repo, 'dev').catch(showError); });
      return;
    }
    if (dc.upgrade) await devCheckUpgrade(p.repo, dc.upgrade).catch(() => {});
  } catch { /* impostazioni non leggibili: come prima */ }
  // revisione D: le task (id e punto di arrivo) vanno a deployRun, che le rilegge dal registro a ogni nuovo tentativo
  return deployRun(repo, 'dev', { auto: true, fromAuto, bases: [...new Set(want.map(t => t.base).filter(Boolean))], toProd: want.filter(t => t.stopAt === 'prod').map(t => t.title), tasks: want.map(t => ({ id: t.id, title: t.title, base: t.base, stopAt: t.stopAt })) });
}
// I contenuti che i test di una task hanno provato (impronte dell'ultima corsa completa di ogni suite, prima e dopo gli
// artefatti): verdi, o rossi già presenti sul ramo com'era prima dell'unione (before). Vuoto = nessuna prova da riusare.
async function testedTrees(p, t, before) {
  if (!t || t.testState !== 'fresh' || !t.lastTest) return [];
  // rossi «già presenti» in un commit che DEV ha rifiutato: non valgono (refusedHeads)
  if (!t.lastTest.ok && !(testsNotTask(t) && t.testVerdict && t.testVerdict.baseSha && t.testVerdict.baseSha === before && !isRefused(p.repo, before))) return [];
  const runs = await S.testRuns(p.repo, t.id).catch(() => []);
  const last = S.requiredSuites(p.testSuites || []).map(s => runs.filter(x => (x.suite || S.DEFAULT_SUITE) === s.name && !x.targeted).slice(-1)[0]);
  // l'esito letto prima della conferma era verde: valgono solo corse ancora verdi (una rifatta nel frattempo e rossa no)
  if (t.lastTest.ok && last.some(r => r && !r.ok)) return [];
  // MAAT-03: e solo se valgono ancora per l'ambiente (dipendenze, strumenti); altrimenti le suite si rifanno sul commit
  if (await proofEnvProblem(p, t, !t.lastTest.ok).catch(() => 'errore')) return [];
  return last.flatMap(r => r ? [r.tree, r.treeAfter].filter(Boolean) : []);
}
// MAAT-02: dopo un'unione confermata da te («Unisci», «Unisci tutte») DEV parte da solo solo se il commit unito ha un
// contenuto provato: lo stesso dei test (o della prova insieme) che l'hanno coperto (known), oppure le suite rifatte qui
// sul commit unito, in una cartella temporanea, verdi o rosse solo dei rossi già presenti prima dell'unione e non
// aggravati. Nessuna conferma in più: se la prova non regge, un avviso con «Pubblica su DEV…» (a mano, con la sua conferma).
// Commit uniti che DEV ha rifiutato (rossi non provati): mai riferimento dei «rossi già presenti» per l'unione dopo,
// che altrimenti porterebbe su DEV proprio il guasto appena rifiutato. Solo verdi, sopra di loro.
// Ricordati anche dopo un riavvio di VS Code (stato globale dell'estensione, gli ultimi 100 per progetto).
const REFUSED_KEY = 'maatStudio.refusedHeads';
const refusedHeads = new Map(); // repo → Set di commit
const refusedSaved = repo => { try { const all = (ctx && ctx.globalState.get(REFUSED_KEY, {})) || {}; return Array.isArray(all[repo]) ? all[repo] : []; } catch { return []; } };
const isRefused = (repo, c) => !!c && (!!(refusedHeads.get(repo) || new Set()).has(c) || refusedSaved(repo).includes(c));
function refuseHead(repo, c) {
  if (!c) return;
  const s = refusedHeads.get(repo) || new Set(); s.add(c); refusedHeads.set(repo, s);
  try { if (ctx) { const all = { ...(ctx.globalState.get(REFUSED_KEY, {}) || {}) }; all[repo] = [...new Set([...(Array.isArray(all[repo]) ? all[repo] : []), c])].slice(-100); Promise.resolve(ctx.globalState.update(REFUSED_KEY, all)).catch(() => {}); } } catch { /* resta in memoria */ }
}
async function deployAfterManual(p, merged, commit, before, known) {
  const want = (merged || []).filter(t => ['dev', 'prod'].includes(t.stopAt || 'dev'));
  if (!commit || !want.length || !(p.deploy || {}).dev) return;
  const short = commit.slice(0, 8);
  let ok = false;
  try {
    const content = await G.contentOf(p.repo, commit);
    if ((known || []).includes(content)) ok = true;
    else {
      out.appendLine('\n' + L('─── Prova del commit unito ({0}) prima di DEV: non è il codice provato dai test, rifaccio le suite lì', short));
      const v = await ATR.verifyCommit(p.repo, commit, before, S.requiredSuites(await M.suitesNow(p.repo)), { onData: s => out.append(s) });
      ok = v.ok && (v.kind === 'green' || !isRefused(p.repo, before));
      if (v.ok && !ok) out.appendLine(L('─── I rossi del commit unito c\'erano già nel commit di prima, che però DEV aveva rifiutato: non valgono come già presenti.'));
      await S.logEvent(p.repo, { type: 'tests', ok, ...LE('Prova del commit unito {0} prima di DEV: {1}', short, v.kind === 'green' ? LK('verde') : v.ok ? LK('rossa solo dei rossi già presenti') : v.kind === 'new' ? LK('{0} falliscono solo dopo l\'unione', (v.fresh || []).length) : LK('non confrontabile')) });
      if (!ok) out.appendLine(L('─── Prova del commit unito: {0}', v.kind === 'new' ? L('falliscono solo dopo l\'unione: {0}', (v.fresh || []).slice(0, 8).join(', ')) : L('non confrontabile') + (v.why && v.why.length ? ` (${v.why.join(' · ')})` : '')));
    }
  } catch (e) { out.appendLine(L('Prova del commit unito non riuscita: {0}', e.message)); ok = false; }
  if (ok) { validateHead(p.repo, commit); return afterMergeDeploy(p.repo, merged); }
  refuseHead(p.repo, commit);
  const B_DEV = L('Pubblica su DEV…'), B_OUT = L('Mostra l\'uscita');
  vscode.window.showWarningMessage(L('Unione fatta, ma il commit unito ({0}) non ha superato i test: DEV non parte da solo.', short), B_DEV, B_OUT).then(b => { if (b === B_DEV) return deployRun(p.repo, 'dev'); if (b === B_OUT) out.show(true); }).then(undefined, showError);
}
// Test rossi «non per la task» (STUDIO-01): solo se gli stessi test, nelle stesse suite, falliscono anche sul ramo di
// destinazione senza la task (prova di riferimento, lib/attribution.js), per il codice, le suite e il ramo di adesso
// (model.js, testVerdict). Che Claude non abbia cambiato il codice non lo prova: quello è uno stop motivato.
function testsNotTask(t) { return !!(t && t.testVerdict && t.testVerdict.kind === 'preexisting' && t.testState === 'fresh' && t.lastTest && !t.lastTest.ok); }
const verdictFile = t => path.join(t.worktree, '.maat', 'studio', 'test-verdict.json');
// Di chi sono i test rossi di una task: le stesse suite sul suo ramo di unione, senza di lei (cache per contenuto del
// ramo e suite), poi il confronto dei nomi dei test falliti. entries: [{ name, ok, tail }], una per suite richiesta.
// Il verdetto si salva legato al codice provato (tree): preexisting · new (con i test nuovi) · uncertain.
async function attributeRed(p, t, entries, tree) {
  const req = S.requiredSuites(p.testSuites || []);
  const into = t.base || p.base;
  // runs: quale corsa di ogni suite è stata confrontata. Una corsa dopo (anche di una suite sola, «Esegui questa suite»)
  // porta un esito che il confronto non ha visto: il verdetto non vale più (verdictStillValid, model.js)
  // v: 'v9' = confronto anche delle firme dei fallimenti (MAAT-01)
  const rec = { v: 'v9', sig: FX.SIG_VERSION, kind: 'uncertain', fresh: [], tree, config: S.suitesKey(req), into, baseSha: null, baseTree: null, at: Date.now(), runs: entries.filter(e => e.at).map(e => ({ name: e.name, at: e.at })) };
  if (tree && into && req.length && req.every(s => entries.some(e => e.name === s.name))) {
    out.appendLine('\n' + L('─── Di chi sono i test rossi di «{0}»: le stesse suite su {1}, senza la task', t.title, into));
    try {
      const b = await ATR.baseline(p.repo, into, req, { onData: s => out.append(s) });
      if (b.cached) out.appendLine(L('(prova di riferimento già fatta su questo contenuto di {0})', into));
      // il numero dei test passati si confronta solo se la task contiene il commit di riferimento (altrimenti il ramo può
      // averne di nuovi, arrivati con altre task)
      let sameBase = false;
      try { sameBase = !!(t.worktree && b.sha) && (await G.git(t.worktree, ['merge-base', '--is-ancestor', b.sha, 'HEAD'], { allowFail: true })).code === 0; } catch { /* non si sa: non si confronta */ }
      // MAAT-03: l'ambiente della prova di riferimento (null se è cambiato durante la prova): il verdetto vale per
      // l'unione e DEV solo finché l'ambiente del repository resta quello (verdictEnvOk)
      Object.assign(rec, { baseSha: b.sha, baseTree: b.tree, baseEnv: b.env || null }, ATR.classify(entries.map(e => 'passed' in e && 'failed' in e ? e : { ...S.summarizeTests(e.tail || ''), ...e, ...(e.truncated ? { partialCounts: true } : {}) }), b.suites, { sameBase }));
    } catch (e) { out.appendLine(L('Prova di riferimento non riuscita: {0}', e.message)); }
  }
  try { S.writeMeta(verdictFile(t), JSON.stringify(rec)); } catch (e) { out.appendLine(e.message); }
  const what = rec.kind === 'preexisting' ? LK('falliscono anche su {0} senza la task', into) : rec.kind === 'new' ? LK('{0} falliscono solo con la task', rec.fresh.length) : LK('non confrontabili con {0}', into);
  await S.logEvent(p.repo, { type: 'tests', task: t.id, title: t.title, ...LE('Test rossi: {0}', what) });
  out.appendLine(L('─── Esito del confronto: {0}', rec.kind === 'preexisting' ? L('gli stessi test falliscono anche su {0}: non sono della task', into) : rec.kind === 'new' ? L('falliscono solo con la task: {0}', rec.fresh.slice(0, 8).join(', ')) : L('non confrontabili (manca la prova su {0}, o i nomi dei test falliti)', into)));
  if (Array.isArray(rec.why) && rec.why.length) out.appendLine(L('─── Motivo: {0}', rec.why.join(' · ')));
  return rec;
}
// Il verdetto salvato vale ancora, adesso, sul disco? Stesso codice dell'ultima corsa di ogni suite richiesta, suite e
// ramo di unione come ora, e le corse confrontate ancora le ultime di ogni suite (MAAT-01: una corsa dopo, anche di una
// suite sola, ha un esito che il confronto non ha visto). Per la riverifica sotto i lucchetti, subito prima di unire.
async function verdictStillValid(p, t, repoNow) {
  try {
    const v = S.readJson(verdictFile(t), null);
    if (!v || v.kind !== 'preexisting') return false;
    const req = S.requiredSuites(await M.suitesNow(p.repo));
    if (v.config !== S.suitesKey(req) || v.into !== t.base) return false;
    const runs = await S.testRuns(p.repo, t.id);
    const last = req.map(s => runs.filter(x => (x.suite || S.DEFAULT_SUITE) === s.name && !x.targeted).slice(-1)[0]);
    if (!(last.every(Boolean) && last.some(r => r.tree === v.tree) && M.verdictRunsMatch(v, req, last))) return false;
    return await verdictEnvOk(p, v, req, repoNow);
  } catch { return false; }
}
// MAAT-03: le prove salvate di una task valgono per l'unione e DEV solo nello stesso ambiente in cui sono state fatte.
// La prova di riferimento di un verdetto «rossi già presenti» (v.baseEnv) contro il repository di adesso: dipendenze o
// strumenti cambiati (il ramo poteva tornare verde, o diventare rosso per altro) ⇒ il verdetto non autorizza più.
// Le impronte di più cartelle nella stessa decisione (lib/proofenv.js fingerprintAll): null per una non leggibile.
const envAll = (dirs, req) => PE.fingerprintAll(dirs, { commands: (req || []).map(s => s.command) }).catch(() => dirs.map(() => null));
async function verdictEnvOk(p, v, req = S.requiredSuites(p.testSuites || []), repoNow) {
  if (!v || !v.baseEnv) return false;
  return PE.compare(v.baseEnv, repoNow !== undefined ? repoNow : await ATR.envNow(p.repo, req).catch(() => null)).ok;
}
// Le ultime corse complete di ogni suite richiesta contro l'ambiente di adesso della cartella della task, e (rossi già
// presenti) il verdetto contro quello del repository. → null (valgono) o il motivo (testo da L). now / repoNow: le impronte
// della cartella della task e del repository già lette adesso da chi chiama (per non rileggerle).
async function proofEnvProblem(p, t, notTask, { now: taskNow, repoNow } = {}) {
  const req = S.requiredSuites(p.testSuites || []);
  if (!req.length || !t.worktree) return null;
  const runs = await S.testRuns(p.repo, t.id).catch(() => []);
  const last = req.map(s => runs.filter(x => (x.suite || S.DEFAULT_SUITE) === s.name && !x.targeted).slice(-1)[0]);
  if (!last.every(Boolean)) return L('le dipendenze installate o gli strumenti non sono verificabili per l\'esito dei test.');
  const now = taskNow !== undefined ? taskNow : await ATR.envNow(t.worktree, req).catch(() => null);
  for (const r of last) {
    const c = PE.compare(r.env, now);
    if (!c.ok) return c.reason === 'changed' ? L('dopo i test sono cambiati le dipendenze installate o gli strumenti ({0}).', c.changed.map(x => x === 'tools' ? L('strumenti nel PATH') : x === 'runtime' ? L('sistema operativo') : x).join(', ')) : c.reason === 'missing' ? L('l\'esito dei test non registra l\'ambiente in cui è stato ottenuto (versione di prima, o ambiente cambiato durante la corsa).') : L('le dipendenze installate o gli strumenti non sono verificabili per l\'esito dei test.');
  }
  if (notTask) {
    let v = null; try { v = JSON.parse(fs.readFileSync(verdictFile(t), 'utf8')); } catch { /* nessun verdetto */ }
    if (!(await verdictEnvOk(p, v, req, repoNow))) return L('dopo il confronto con {0} sono cambiati le dipendenze installate o gli strumenti del repository.', t.base);
  }
  return null;
}
// Una task nativa non torna «fatta» da sola: la si segna fatta (poi l'unione), dallo stato di adesso sul disco, mai
// mentre Claude lavora o aspetta te.
function markNativeDone(p, t, note) {
  if (!(t.status && t.status.native)) return;
  const cur = S.readJson(path.join(t.worktree, '.maat', 'status.json'), null), now = findTask(p.repo, t.id).t;
  if (!cur || !cur.native || cur.state === 'running' || cur.state === 'done' || (now && now.ask)) return;
  A.writeStatus(t.worktree, { ...cur, step: 'done', state: 'done', note });
}
// Avanzamento in autonomia: una task fatta, con i test a posto (verdi su questo codice, saltati per scelta, assenti, o
// rossi già sul ramo di unione), si unisce da sola nel ramo da cui è partita; poi DEV, se la task non si ferma prima
// (stopAt). Che cosa entra davvero nel ramo (STUDIO-02):
// A) il ramo di unione non è andato avanti (è un antenato della task): il codice unito è quello provato, si unisce;
// B) il ramo è andato avanti: si prova l'unione in una cartella temporanea, con le stesse suite; verde (o rossa solo dei
//    rossi già sul ramo) ⇒ si unisce;
// C) rossa per colpa dell'unione: il ramo non si tocca, l'incompatibilità va a Claude nella task (al più 2 volte).
// Sotto i lucchetti, subito prima di unire, si riverifica tutto (ramo, codice della task, suite, commit estranei); DEV
// pubblica solo un commit unito così (validatedHeads). Ogni ostacolo è un avviso con il pulsante per farlo a mano, mai
// una finestra che blocca, e lo stesso motivo non si ripete. Un conflitto lo risolve Claude nella task.
// Code: le task appena fatte viste da track() si uniscono a fine aggiornamento, con il modello nuovo (flushAutoMerge).
// Ramo principale occupato (una pubblicazione, un'altra unione): si riprova da soli, per un po', senza avvisi.
const autoMerging = new Set(), autoQueue = new Set(), autoRetry = new Map(), resolveTries = new Map(), resolvePending = new Set();
const integTries = new Map(), autoWarned = new Map(), autoSeen = new Map(), validatedHeads = new Map(), retryWait = new Set();
const AUTO_RETRY_MS = Number(process.env.MAAT_STUDIO_AUTO_RETRY_MS) || 15000, AUTO_RETRY_MAX = 80; // fino a 20 minuti
const treeRetry = new Map(), TREE_RETRY_MAX = 5; // codice cambiato durante la prova d'integrazione
// MAAT-03: prove rifatte perché l'ambiente (dipendenze, strumenti) è cambiato: al più ENV_RETRY_MAX per task, poi ci si
// ferma col motivo (mai un ciclo di test); il conto si azzera a ogni nuova richiesta (markPending) e a unione fatta
const envRetry = new Map(), ENV_RETRY_MAX = 2;
// MAAT-03: per task, i testi dei rifiuti dei test già detti (in questa serie di ritentativi o da un clic): la catena di
// envStale non ripete un messaggio già detto; uno nuovo (un'altra causa) si dice una volta (revisione 2, cicli 10-11)
const envNoted = new Map();
// aggiunge il testo ai rifiuti già detti per la task; vero se è nuovo (revisione 2, ciclo 11: due cause che si alternano
// a ogni giro non ripetono più i loro messaggi)
const noteRefusal = (id, text) => { const s = envNoted.get(id) || new Set(); if (s.has(text)) return false; s.add(text); envNoted.set(id, s); return true; };
const VERIFY_RETRY_MS = Number(process.env.MAAT_STUDIO_VERIFY_RETRY_MS) || 5000, VERIFY_MAX = 3;
function validateHead(repo, commit) { if (!commit) return; const s = validatedHeads.get(repo) || new Set(); s.add(commit); validatedHeads.set(repo, s); }
function isValidated(repo, commit) { return !!(validatedHeads.get(repo) || new Set()).has(commit); }
// La richiesta di avanzare, scritta quando la task diventa fatta o quando tu cambi qualcosa che la riguarda (punto di
// arrivo, test saltati, test rifatti): la rivalutazione periodica (sweepAuto) guarda solo le task che ce l'hanno.
const pendFile = t => path.join(t.worktree, '.maat', 'studio', 'auto-pending.json');
// una richiesta nuova (fatta, test, salto, punto di arrivo) chiude anche l'attesa di Claude: la task si rivaluta da capo
function markPending(t) { if (t && t.worktree) { try { S.writeMeta(pendFile(t), JSON.stringify({ at: Date.now() })); } catch (e) { out.appendLine(e.message); } autoSeen.delete(t.id); gitMuted.delete(t.id); resolvePending.delete(t.id); envRetry.delete(t.id); envNoted.delete(t.id); } }
function flushAutoMerge() {
  const q = [...autoQueue]; autoQueue.clear();
  for (const k of q) { const i = k.indexOf('\n'); autoMerge(k.slice(0, i), k.slice(i + 1)).catch(showError); }
}
// STUDIO-03: a fine aggiornamento, le task fatte con una richiesta di avanzare si rivalutano quando cambia qualcosa
// che conta (test, punto di arrivo, test saltati, codice, ramo di unione). Mai mentre l'agente lavora (solo «fatte»),
// mai due volte per lo stesso stato; dopo un ostacolo passeggero (ramo occupato, git che non risponde) al più ogni
// 5 minuti.
const SWEEP_TRANSIENT_MS = Number(process.env.MAAT_STUDIO_SWEEP_TRANSIENT_MS) || 5 * 60000, SWEEP_TRANSIENT_MAX = 6; // ogni 5 minuti, per mezz'ora al massimo
async function sweepAuto() {
  if (!vscode.workspace.getConfiguration('maatStudio').get('autoMerge', true)) return;
  for (const p of model.projects || []) {
    const heads = new Map();
    for (const t of p.tasks || []) {
      if (t.st !== 'done' || !t.worktree || t.merged || autoMerging.has(t.id) || retryWait.has(t.id) || runningTests.has(`${p.repo}|${t.id}`)) continue;
      if (!fs.existsSync(pendFile(t))) continue;
      if (!heads.has(t.base)) heads.set(t.base, await G.revParse(p.repo, `refs/heads/${t.base}`).catch(() => ''));
      // anche il nome del ramo di destinazione, non solo il suo commit: cambiato su un ramo con lo stesso commit, la task
      // si rivaluta (MAAT-02, ciclo 16)
      const key = [t.stopAt, t.testSkip ? 1 : 0, t.testState, t.lastTest && t.lastTest.at, t.lastTest && t.lastTest.ok ? 1 : 0, t.testVerdict && t.testVerdict.kind, t.filesKey, (t.commits || []).length, t.base, heads.get(t.base)].join('|');
      const seen = autoSeen.get(t.id);
      const same = seen && seen.key === key;
      // in attesa che Claude adatti la task: si aspetta, finché qualcosa cambia (allora si rivaluta da capo)
      if (resolvePending.has(t.id)) {
        if (!seen) { autoSeen.set(t.id, { key, at: Date.now(), transient: false, n: 0 }); continue; }
        if (same) continue;
      }
      // dopo uno stop temporaneo si riprova ogni tanto, al massimo SWEEP_TRANSIENT_MAX volte per lo stesso stato
      if (same && (!seen.transient || Date.now() - seen.at < SWEEP_TRANSIENT_MS || (seen.n || 0) >= SWEEP_TRANSIENT_MAX)) continue;
      resolvePending.delete(t.id);
      autoSeen.set(t.id, { key, at: Date.now(), transient: false, n: same ? (seen.n || 0) + 1 : 0 });
      autoQueue.add(`${p.repo}\n${t.id}`);
    }
  }
}
// D8: un verdetto scritto da una versione di prima (senza runs) non vale più, ma le corse salvate sì: il confronto con il
// ramo si rifà da solo con le regole di adesso (deterministico, senza l'agente), una volta per verdetto. I numeri delle
// corse salvate prima (senza counts v4) non si usano: si ricontano dalla coda salvata, e una coda piena (tagliata) rende
// il confronto incerto.
const legacyRedone = new Set();
async function redoLegacyVerdict(p, t) {
  if (!hasTests(p) || t.testSkip || t.testState !== 'fresh' || !t.lastTest || t.lastTest.ok || !t.worktree) return null;
  let v; try { v = JSON.parse(fs.readFileSync(verdictFile(t), 'utf8')); } catch { return null; }
  // MAAT-01: anche un verdetto con le corse ma di prima della v9 (confronto dei soli nomi, senza l'errore) si rifà
  // (0.19.5) e un verdetto calcolato con le firme di un'altra versione (date, orari, esadecimali confusi nei valori)
  if (!v || (Array.isArray(v.runs) && v.v === 'v9' && v.sig === FX.SIG_VERSION)) return null;
  const k = `${t.id}\n${v.at}`; if (legacyRedone.has(k)) return null; legacyRedone.add(k);
  const req = S.requiredSuites(p.testSuites || []);
  const last = req.map(s => (t.testRuns || []).filter(x => (x.suite || S.DEFAULT_SUITE) === s.name && !x.targeted).slice(-1)[0]);
  if (!req.length || !last.every(Boolean)) return null;
  let cut = false;
  const entries = last.map((r, i) => {
    const tail = String(r.tail || '');
    if (r.counts !== 'v9' && !r.ok && (r.truncated || tail.length >= 5900)) cut = true;
    // (0.19.5) firme della corsa salvata di un'altra versione: non si confrontano (incerto), e i test si rifanno da soli
    // come per una corsa tagliata (E9), così il confronto riparte con le firme di adesso
    if (r.counts === 'v9' && !r.ok && r.sigs && typeof r.sigs === 'object' && Object.values(r.sigs).some(x => !x || x.v !== FX.SIG_VERSION)) cut = true;
    const e = { name: req[i].name, ok: !!r.ok, tail, code: r.code, at: r.at, ...(r.timedOut ? { timedOut: true } : {}), ...(r.truncated || tail.length >= 5900 ? { truncated: true } : {}) };
    // v8 e v9: i conteggi e i nomi completi (senza, un fallito senza nome sparisce dal confronto e il rosso sembra
    // «già presente»); v9 anche le firme dei fallimenti (MAAT-01). Le firme delle corse v8 si rileggono dalla coda.
    return r.counts === 'v8' || r.counts === 'v9' ? { ...e, passed: r.passed ?? null, failed: r.failed ?? null, ...(typeof r.errors === 'number' ? { errors: r.errors } : {}), ...(r.unnamed ? { unnamed: r.unnamed } : {}), ...(Array.isArray(r.names) && r.namesFull ? { names: r.ok ? [] : r.names, namesFull: true } : {}), ...(r.counts === 'v9' && r.sigs && typeof r.sigs === 'object' ? { sigs: r.sigs, sigsFull: !!r.sigsFull } : {}) } : e;
  });
  const rec = await attributeRed(p, t, entries, last.map(r => r.tree).find(Boolean) || null);
  return rec ? { ...rec, legacyCut: cut } : rec;
}
// Per il pannello: l'unione automatica è accesa? sta provando o riprovando una task? perché si è fermata l'ultima volta?
// Il pallino «Unione» ne ricava «si unirà da sola» o «tocca a te», con il motivo (flow.js, mergeState).
function autoMergeView(p) {
  const cfg = vscode.workspace.getConfiguration('maatStudio'), mine = new Set((p.tasks || []).map(t => t.id));
  // pending (ciclo 2): le task in coda per l'unione automatica (auto-pending.json); le altre fatte non partono da sole
  const pending = (p.tasks || []).filter(t => t.st === 'done' && t.worktree && !t.merged && fs.existsSync(pendFile(t))).map(t => t.id);
  return { on: cfg.get('autoMerge', true) !== false, tests: cfg.get('autoTests', true) !== false, pending, merging: [...autoMerging].filter(id => mine.has(id)), retry: [...retryWait].filter(id => mine.has(id)), later: [...autoSeen].filter(([id, s]) => mine.has(id) && s.transient && (s.n || 0) < SWEEP_TRANSIENT_MAX).map(([id]) => id), warned: Object.fromEntries([...autoWarned].filter(([id]) => mine.has(id))) };
}
// MAAT-10: le condizioni che autorizzano l'unione automatica, rilette dalla fonte vera e non dalla copia del pannello
// (che può essere di qualche secondo prima, o di un'altra finestra): la configurazione di adesso, il registro sul disco
// (unita, tolta, «fermati a» = «fatta», in attesa di un'altra task, proposta alternativa), il file dei test saltati, lo
// stato della task (tornata al lavoro, l'agente in avvio o al lavoro da qualunque finestra). Annullare l'unione da sola
// non ha un comando a parte: si fa proprio così (punto di arrivo «fatta», unione automatica spenta, «Fai i test»,
// «Riprendi»). Restituisce null (autorizzata) o il motivo (LK). withTests: com'era quando la prova è partita.
// i rifiuti di autoMergeRevoked che passano da soli (l'agente finisce il turno, il registro torna leggibile)
const AUTO_TRANSIENT = new Set(['il registro delle task non si legge', 'l\'agente della task sta ripartendo', 'l\'agente della task è al lavoro', 'la task è tornata al lavoro', 'la task non è più fatta']);
// MAAT-02 (0.19.5): la verifica è in due parti. autoMergeSources trova (chiedendo a git) dove stanno il registro e i segni
// degli agenti; autoMergeRevokedNow legge tutto il resto in modo SINCRONO, senza attese fra una lettura e l'altra: la
// risposta descrive un unico istante, e vale finché il codice che la usa non fa a sua volta un'attesa. Per questo l'unione
// automatica la richiama come ultima cosa, subito prima di avviare «git merge» (gate di A.mergeTask, lib/actions.js
// mergeIn). Chi può revocare: questa finestra (impostazione, punto di arrivo, «Fai i test», task tolta, agente riavviato),
// un'altra finestra o un programma esterno (registro, stato della task, test saltati sul disco), l'agente (stato, segni).
async function autoMergeSources(p, t) {
  const [regPath, agents] = await Promise.all([M.registryPath(p.repo), CP.agentDir(t.worktree)]);
  return { regPath, agents };
}
// MAAT-02 (0.19.5, revisione 2; ciclo 20): il ramo in cui la task si unirebbe adesso, calcolato in modo SINCRONO con le
// stesse regole e le stesse domande a git del pannello (lib/model.js destinationOf, lib/git.js mainSteps), sul registro
// già riletto e le impostazioni lette adesso. null se git non risponde: (0.19.6) allora niente unione da sola (gitMute).
const DEST_CHANGED = 'il ramo di destinazione è cambiato: adesso è «{0}»';
// (0.19.6) git non risponde alla lettura del ramo di destinazione (all'inizio della valutazione o durante la verifica):
// nel dubbio la verifica si ferma. Il motivo nel pannello e nel registro degli eventi una volta sola («riprova da sola fra
// qualche minuto»); si riprova come dopo gli altri stop temporanei (sweepAuto: ogni SWEEP_TRANSIENT_MS, al più
// SWEEP_TRANSIENT_MAX volte, poi tocca a te), mai a ogni aggiornamento (letture git sincrone).
const GIT_MUTE = 'git non risponde: il ramo di destinazione non si può verificare';
// le task per cui il motivo è già nell'output e nel registro degli eventi, in questa serie di tentativi (revisione 2: git
// che risponde all'inizio e non durante la verifica lo ripeteva a ogni tentativo). Si dimentica all'unione e a ogni
// altro esito della valutazione (quiet, stop)
const gitMuted = new Set();
async function gitMute(p, t) {
  const msg = L('git non risponde: il ramo di destinazione non si può verificare');
  let seen = autoSeen.get(t.id); if (!seen) { seen = { key: null, n: 0 }; autoSeen.set(t.id, seen); }
  seen.transient = true; seen.at = Date.now();
  autoWarned.set(t.id, msg);
  if (gitMuted.has(t.id)) return false;
  gitMuted.add(t.id);
  out.appendLine(L('─── «{0}» non unita da sola: {1}', t.title, msg));
  await S.logEvent(p.repo, { type: 'autostop', task: t.id, title: t.title, ...LE('Unione automatica non fatta: {0}', LK('git non risponde: il ramo di destinazione non si può verificare')) }).catch(() => {});
  return false;
}
function destinationNow(repo, reg, r, src) {
  if (!src || !src.regPath) return null;
  return M.destinationNowSync(repo, reg, r, S.readJson(path.join(path.dirname(src.regPath), 'settings.json'), {}));
}
// Il ramo di destinazione letto all'inizio di ogni valutazione (MAAT-02, ciclo 17): durante la valutazione si confronta
// con questo (la lettura sincrona con la lettura sincrona) e il modello con il modello (cur.base con t.base). Le due
// letture che non concordano (per esempio il modello non ancora aggiornato) non sono da sole un cambio di ramo: dopo un
// aggiornamento decide il modello.
const evalDest = new Map();
async function autoMergeRevoked(p, t, withTests) {
  return autoMergeRevokedNow(p, t, withTests, await autoMergeSources(p, t).catch(() => null));
}
function autoMergeRevokedNow(p, t, withTests, src) {
  if (!vscode.workspace.getConfiguration('maatStudio').get('autoMerge', true)) return LK('l\'unione automatica è stata spenta');
  // un registro che c'è ma non si legge (rovinato, a metà da un programma esterno) non autorizza niente: si riprova dopo
  const reg = src ? M.readRegistryNow(src.regPath) : null;
  if (!reg) return LK('il registro delle task non si legge');
  const r = reg.tasks.find(x => x.id === t.id);
  if (!r) return LK('la task è stata tolta');
  if (r.merged) return LK('la task è già stata unita');
  if ((r.stopAt || 'dev') === 'done') return LK('il punto di arrivo adesso è «fatta»: la unisci tu');
  if (r.waitingFor && reg.tasks.some(x => x.id === r.waitingFor && !x.merged)) return LK('adesso aspetta che sia unita un\'altra task');
  const root = r.altOf || r.id;
  if (reg.tasks.some(x => x.id !== r.id && (x.altOf || x.id) === root && (x.merged || (x.worktree && fs.existsSync(x.worktree))))) return LK('è una proposta alternativa: si sceglie a mano');
  if (!withTests && hasTests(p) && !fs.existsSync(path.join(t.worktree, '.maat', 'studio', 'skip-tests.json'))) return LK('i test non sono più saltati');
  if (launching.has(t.id)) return LK('l\'agente della task sta ripartendo');
  const st = M.readStatus(t.worktree);
  let rec = null;
  try { if (t.record && fs.statSync(t.record).mtimeMs >= (Number((st || {}).reopened) || 0)) rec = t.record; } catch { /* registro sparito */ }
  if (M.derivePhases({ status: st, record: rec, alive: true, waitingFor: null, merged: false }).st !== 'done') return LK('la task è tornata al lavoro');
  let working = false; try { working = CP.sessionWorkingIn(t.worktree, t.id, src.agents); } catch { /* come prima: non si sa, non al lavoro */ }
  if (working) return LK('l\'agente della task è al lavoro');
  const cur = findTask(p.repo, t.id).t;
  if (cur && (cur.st !== 'done' || cur.altState)) return LK('la task non è più fatta');
  // MAAT-02 (0.19.5, revisione 2): il ramo di destinazione di adesso. Una task senza un ramo proprio (per esempio partita
  // dopo l'attesa di un'altra) segue il ramo principale del progetto: cambiato durante la verifica, niente unione nel ramo
  // di prima (la valutazione riparte da capo con quello nuovo: quiet in autoMergeNow)
  if (cur && cur.base && t.base && cur.base !== t.base) return LK('il ramo di destinazione è cambiato: adesso è «{0}»', cur.base); // la chiave è DEST_CHANGED
  const d0 = evalDest.get(t.id), dn = d0 ? destinationNow(p.repo, reg, r, src) : null;
  if (d0 && dn && dn !== d0) return LK('il ramo di destinazione è cambiato: adesso è «{0}»', dn);
  // (0.19.6) letto all'inizio, adesso git non risponde: il ramo non si può ricontrollare, niente unione (la chiave è GIT_MUTE: gitMute)
  if (d0 && !dn) return LK('git non risponde: il ramo di destinazione non si può verificare');
  return null;
}
// MAAT-02 (0.19.5, revisione 2): una sola valutazione alla volta per task, presa prima di ogni attesa (prima autoMerging
// arrivava dopo le prime verifiche, e due richieste nello stesso istante, per esempio la fine dei test e il punto di
// arrivo scelto, proseguivano insieme). Una richiesta arrivata durante la valutazione non si perde: si rifà una volta
// alla fine, da capo, con lo stato di allora, e con il conto dei ritentativi della verifica dei commit estranei
// (verifyTry: il più alto fra quelli arrivati, mai azzerato). Una sola catena di ritentativi: con un nuovo tentativo già
// in programma (retryWait: ramo occupato, codice in movimento, verifica non riuscita) è lui a rivalutare la task, con il
// suo conto; un'altra richiesta nel frattempo non ne apre una seconda (prima: AUTO_RETRY_MAX consumato due volte, e la
// verifica ripartita da zero a ogni richiesta, senza mai arrivare all'avviso).
const autoEntering = new Set(), autoAgain = new Map();
async function autoMerge(repo, id, opts = {}) {
  if (retryWait.has(id)) return false;
  if (autoEntering.has(id)) { autoAgain.set(id, Math.max(autoAgain.get(id) || 0, opts.verifyTry || 0)); return false; }
  autoEntering.add(id);
  try { return await autoMergeNow(repo, id, opts); } finally {
    evalDest.delete(id);
    autoEntering.delete(id);
    if (autoAgain.has(id)) {
      const verifyTry = autoAgain.get(id); autoAgain.delete(id);
      if (!retryWait.has(id)) setTimeout(() => autoMerge(repo, id, { verifyTry }).catch(showError), 0);
    }
  }
}
// Ramo di destinazione cambiato (MAAT-02, revisione 2): una valutazione da capo con il ramo nuovo, appena il pannello lo
// conosce, e solo se il modello ha davvero un ramo diverso (mai con lo stesso ramo di prima: nessun giro a vuoto). Per un
// cambio visto a metà valutazione (quiet); quello visto all'inizio lo tratta autoMergeNow (ciclo 17).
function destAgain(repo, id, into) {
  refresh().then(() => {
    const { t: t2 } = findTask(repo, id);
    if (t2 && t2.worktree && !t2.merged && t2.base && t2.base !== into) { autoSeen.delete(id); return autoMerge(repo, id); }
  }).catch(showError);
}
async function autoMergeNow(repo, id, { verifyTry = 0 } = {}) {
  if (!vscode.workspace.getConfiguration('maatStudio').get('autoMerge', true)) return false;
  const { p, t } = findTask(repo, id);
  if (!p || !t || !t.worktree || t.merged || t.st !== 'done' || autoMerging.has(t.id)) return false;
  // le proposte alternative (da scegliere, o superate da quella unita) non si uniscono mai da sole
  if ((t.stopAt || 'dev') === 'done' || t.altState) return false;
  const withTests = hasTests(p) && !t.testSkip;
  // MAAT-10: già qui dalla fonte vera (un'altra finestra può aver cambiato il punto di arrivo): niente prova per niente
  // revisione E: un rifiuto di adesso (l'agente al lavoro, il registro che non si legge, la task in avvio) è spesso
  // temporaneo: si dimentica il tentativo, così il giro successivo (sweepAuto) riprova invece di saltarla per sempre
  // (ciclo 2: solo per i motivi che passano da soli; gli altri cambiano la chiave di sweepAuto quando cambiano: punto di
  // arrivo, test saltati, ramo principale; ritentarli a ogni aggiornamento era solo lavoro inutile)
  // MAAT-02 (ciclo 17): il ramo di destinazione sul disco, adesso. Diverso da quello del modello: o è cambiato e il modello
  // non lo sa ancora (si aggiorna: cambiato davvero ⇒ una valutazione da capo con il ramo nuovo), o i due non concordano
  // (decide il modello; nessuna rivalutazione, nessun giro)
  { const src0 = await autoMergeSources(p, t).catch(() => null), reg0 = src0 ? M.readRegistryNow(src0.regPath) : null;
    const r0 = reg0 && reg0.tasks.find(x => x.id === t.id), d0 = r0 ? destinationNow(repo, reg0, r0, src0) : null;
    if (d0 && t.base && d0 !== t.base) {
      await refresh();
      const t2 = findTask(repo, id).t;
      if (t2 && t2.base && t2.base !== t.base) { autoSeen.delete(t.id); setTimeout(() => autoMerge(repo, id).catch(showError), 0); return false; }
    }
    // (0.19.6) nessun ramo letto: senza il ramo di adesso non si valuta (la verifica non potrebbe vedere un cambio). Registro
    // che non si legge: temporaneo, come prima; task tolta: niente; altrimenti git non risponde (anche alle domande per
    // trovare il registro)
    if (!d0) {
      if (src0 && !reg0) { autoSeen.delete(t.id); return false; }
      if (reg0 && !r0) return false;
      return gitMute(p, t);
    }
    if (autoWarned.get(t.id) === L('git non risponde: il ramo di destinazione non si può verificare')) autoWarned.delete(t.id);
    if (d0) evalDest.set(t.id, d0); }
  { const w = await autoMergeRevoked(p, t, withTests); if (w) { if (w.k === GIT_MUTE) return gitMute(p, t); if (AUTO_TRANSIENT.has(w.k)) autoSeen.delete(t.id); return false; } }
  if (withTests && !testsNotTask(t)) {
    const rec = await redoLegacyVerdict(p, t).catch(() => null);
    if (rec) t.testVerdict = rec;
    // E9: incerto solo perché la corsa salvata dalla versione di prima era tagliata: con i test automatici si rifanno
    // (una volta: il verdetto nuovo ha le sue corse), poi si riprova l'unione. E12: lo stesso se il confronto rifatto dà
    // la colpa alla task: la corsa nuova passa da finishTests, che avvia i giri di correzione come per ogni rosso nuovo.
    if (rec && (rec.kind === 'new' || (rec.kind === 'uncertain' && rec.legacyCut)) && vscode.workspace.getConfiguration('maatStudio').get('autoTests', true)) {
      runTests(p, t, null, { auto: true }).then(() => autoMerge(p.repo, t.id)).catch(showError);
      return false;
    }
  }
  const notTask = withTests && testsNotTask(t);
  const green = withTests && t.testState === 'fresh' && t.lastTest && t.lastTest.ok;
  if (withTests && !green && !notTask) return false;
  autoMerging.add(t.id);
  const B_MERGE = L('Unisci…');
  const into = t.base;
  // MAAT-10: non più autorizzata (una tua scelta durante la prova): niente unione, nessun avviso d'errore, una riga nel
  // registro degli eventi; nessun blocco: i conti dei ritentativi si azzerano e la prossima richiesta (setStop, «Fai i
  // test», l'unione automatica riaccesa, la task di nuovo fatta) rivaluta tutto da capo
  const quiet = async why => {
    if (why && why.k === GIT_MUTE) return gitMute(p, t); // (0.19.6) uno stop temporaneo con il suo motivo, non una revoca
    autoRetry.delete(t.id); treeRetry.delete(t.id); resolvePending.delete(t.id); autoSeen.delete(t.id); autoWarned.delete(t.id); gitMuted.delete(t.id);
    out.appendLine(L('─── «{0}» non unita da sola: {1}', t.title, I.renderMsg(why)));
    await S.logEvent(p.repo, { type: 'autostop', task: t.id, title: t.title, ...LE('Unione automatica non fatta: {0}', why) }).catch(() => {});
    // ramo di destinazione cambiato (MAAT-02, revisione 2): una valutazione da capo con il ramo nuovo, appena il pannello
    // lo conosce (mai con lo stesso ramo di prima: nessun giro a vuoto)
    if (why && why.k === DEST_CHANGED) destAgain(p.repo, t.id, into);
    return false;
  };
  const stop = async (msg, { transient = false } = {}) => {
    resolvePending.delete(t.id); autoRetry.delete(t.id); gitMuted.delete(t.id);
    const seen = autoSeen.get(t.id); if (seen) { seen.transient = transient; seen.at = Date.now(); }
    // unita nel frattempo (un'altra finestra): niente da dire
    const reg = await M.loadRegistry(p.repo).catch(() => null);
    if (reg && (reg.tasks.find(x => x.id === t.id) || {}).merged) return false;
    // MAAT-10: non più autorizzata nel frattempo (una tua scelta): l'ostacolo non conta, nessun avviso
    const w = await autoMergeRevoked(p, t, withTests).catch(() => null);
    if (w) return quiet(w);
    // lo stesso motivo una volta sola: la rivalutazione non ripete l'avviso
    if (autoWarned.get(t.id) === msg) return false;
    autoWarned.set(t.id, msg);
    vscode.window.showWarningMessage(L('«{0}» non unita da sola: {1}', t.title, msg), B_MERGE).then(b => { if (b === B_MERGE) return onMessage({ type: 'action', action: 'merge', project: p.repo, id: t.id }); }).then(undefined, showError);
    return false;
  };
  const later = (why = null) => {
    const n = (autoRetry.get(t.id) || 0) + 1;
    if (n > AUTO_RETRY_MAX) { autoRetry.delete(t.id); return stop(why || L('il ramo principale è rimasto occupato (una pubblicazione o un\'altra unione) troppo a lungo.'), { transient: true }); }
    autoRetry.set(t.id, n); retryWait.add(t.id);
    setTimeout(() => { retryWait.delete(t.id); autoMerge(p.repo, t.id).catch(showError); }, AUTO_RETRY_MS);
    return false;
  };
  // il codice della task è cambiato durante la prova: si rifà, con un conto suo (non quello del ramo occupato)
  const moving = () => {
    const n = (treeRetry.get(t.id) || 0) + 1;
    if (n > TREE_RETRY_MAX) { treeRetry.delete(t.id); return stop(L('il codice della task ha continuato a cambiare durante la prova d\'integrazione: qualcosa scrive nella sua cartella?'), { transient: true }); }
    treeRetry.set(t.id, n); retryWait.add(t.id);
    // con i test: il codice nuovo va provato prima (i test di prima non valgono più), poi si riprova l'unione; con i test
    // automatici spenti lo si dice invece di restare fermi in silenzio
    const auto = withTests && vscode.workspace.getConfiguration('maatStudio').get('autoTests', true);
    if (withTests && !auto) { treeRetry.delete(t.id); retryWait.delete(t.id); return stop(L('il codice della task è cambiato dopo i test: rifai i test per unirla.')); }
    setTimeout(() => {
      retryWait.delete(t.id);
      const cur = findTask(p.repo, t.id).t;
      (auto && cur && cur.worktree && !cur.merged ? runTests(p, cur, null, { auto: true }).then(() => autoMerge(p.repo, t.id)) : autoMerge(p.repo, t.id)).catch(showError);
    }, AUTO_RETRY_MS);
    return false;
  };
  // C) unita al ramo di adesso i test falliscono per colpa dell'unione: il ramo non si tocca, Claude adatta la task
  const incompatible = async fresh => {
    const n = integTries.get(t.id) || 0;
    const list = fresh.slice(0, 8).join(', ');
    if (n >= 2) return stop(L('unita a {0} così com\'è adesso i test falliscono ({1}), anche dopo {2} tentativi di Claude di adattarla.', into, list || L('rossi'), n));
    // MAAT-10: nessuna richiesta all'agente per un'unione che nel frattempo non è più autorizzata
    const w = await autoMergeRevoked(p, t, withTests).catch(() => null);
    if (w) return quiet(w);
    const text = oneLine(L('Unendo questa task a {0} così com\'è adesso i test falliscono{1}, mentre la task da sola è a posto. Porta dentro questo ramo le modifiche di {0} (git merge {0}), correggi l\'incompatibilità tenendo il comportamento di entrambe le parti, poi rifai i test.', into, list ? `: ${list}` : ''));
    integTries.set(t.id, n + 1); resolvePending.add(t.id);
    if (!await deliverToAgent(t, text, { auto: true })) { integTries.set(t.id, n); return stop(cpHeld.has(t.id) ? L('unita a {0} i test falliscono, e la richiesta di adattarla non è partita: il punto di ripristino non si è salvato.', into) : byEng(t, L('unita a {0} i test falliscono, e non sono riuscito a passarlo a Claude (sessione chiusa).', into))); }
    backToWork(t, byEng(t, L('Claude adatta la task a {0}', into)));
    await S.logEvent(p.repo, { type: 'testfix', task: t.id, title: t.title, ...LE('Unita a {0} i test falliscono: chiesto a Claude di adattarla (tentativo {1} di 2)', into, n + 1) });
    post({ type: 'toast', text: byEng(t, L('«{0}»: unita a {1} i test falliscono; la adatta Claude, poi i test e l\'unione ripartono da soli', t.title, into)), ms: 7000 });
    return false;
  };
  // MAAT-03: l'esito dei test (o il confronto con il ramo) non vale più per l'ambiente di adesso: con i test automatici si
  // rifanno (al più ENV_RETRY_MAX volte, poi un avviso col motivo); senza, si dice di rifarli. Mai un'unione su una prova
  // di un altro ambiente.
  const envStale = why => {
    // Un tentativo conta solo per una corsa avviata davvero da qui (onStart). Se la corsa non parte, per qualunque motivo
    // (test già in corso qui o in un'altra finestra, che può anche chiudersi senza scrivere un esito; la task che si unisce
    // o si toglie altrove; un errore del segnale; una contesa persa), nessun tentativo consumato: si rivaluta più tardi
    // (later, con il suo limite AUTO_RETRY_MAX e alla fine un avviso col motivo), finché la corsa parte o non serve più.
    const n = (envRetry.get(t.id) || 0) + 1;
    if (!vscode.workspace.getConfiguration('maatStudio').get('autoTests', true)) return stop(L('{0} Rifai i test per unirla.', why));
    if (n > ENV_RETRY_MAX) return stop(L('{0} Ho già rifatto i test {1} volte e l\'ambiente cambia ancora: rifai i test quando le dipendenze sono a posto.', why, ENV_RETRY_MAX), { transient: true });
    // Test in corso (qui o in un'altra finestra viva): si aspetta senza rivalutare (nessuna impronta riletta), guardando
    // solo il segnale; libero, si rivaluta da capo. Ogni altro motivo: later. Il messaggio di un rifiuto (errore del
    // segnale, unione altrove) una volta per serie di ritentativi.
    const tooLong = L('{0} Non sono riuscito a rifare i test per troppo tempo: rifalli tu.', why);
    const heldLong = L('{0} I test della task sono in corso da troppo tempo (qui o in un\'altra finestra): quando finiscono, rifai i test per unirla.', why);
    const k = `${p.repo}|${t.id}`, bkey = `test-${t.id}`.replace(/[^\w.-]/g, '_');
    const held = async () => runningTests.has(k) || (await M.busyElsewhere(p.repo).catch(() => [])).includes(bkey);
    const waitFree = () => {
      const m = (autoRetry.get(t.id) || 0) + 1;
      if (m > AUTO_RETRY_MAX) { autoRetry.delete(t.id); envNoted.delete(t.id); retryWait.delete(t.id); return stop(heldLong, { transient: true }); }
      autoRetry.set(t.id, m); retryWait.add(t.id);
      setTimeout(() => { held().then(h => { if (h) return waitFree(); retryWait.delete(t.id); return autoMerge(p.repo, t.id); }).catch(showError); }, AUTO_RETRY_MS);
      return false;
    };
    // revisione 2 (ciclo 7): l'attesa si segna subito, prima di lanciare i test, e si scioglie alla fine: una valutazione
    // arrivata nel frattempo (punto di arrivo, fine dei test, giro di sweepAuto) non apre una seconda catena di ritentativi
    let started = false, gone = false, refused = null;
    retryWait.add(t.id);
    (async () => {
      const cur = findTask(p.repo, t.id).t;
      if (!cur || !cur.worktree || cur.merged) { gone = true; return; }
      await runTests(p, cur, null, { auto: true, onRefused: r => { refused = r; }, onStart: () => { started = true; envNoted.delete(t.id); autoRetry.delete(t.id); envRetry.set(t.id, n); out.appendLine(L('─── «{0}»: {1} Rifaccio i test prima di unirla.', t.title, why)); } });
    })().then(() => {
      if (refused && refused.busy && !started && !gone) return waitFree();
      retryWait.delete(t.id);
      if (started) return autoMerge(p.repo, t.id);
      if (gone) { envNoted.delete(t.id); return null; }
      if (refused && refused.text && noteRefusal(t.id, refused.text)) post({ type: 'toast', text: refused.text, ms: 6000 });
      return later(tooLong);
    }).catch(e => { retryWait.delete(t.id); showError(e); });
    return false;
  };
  // l'ambiente della prova d'integrazione (o di riferimento) non verificabile, o cambiato dopo la prova: si riprova più
  // tardi, poche volte (voci volatili confermate: lib/proofenv.js settle)
  const envUnsteady = () => {
    const n = (envRetry.get(t.id) || 0) + 1;
    if (n > ENV_RETRY_MAX) return stop(L('le dipendenze installate o gli strumenti della prova d\'integrazione non sono verificabili o cambiano ancora, più volte: rifai i test quando sono a posto.'), { transient: true });
    envRetry.set(t.id, n); retryWait.add(t.id);
    setTimeout(() => { retryWait.delete(t.id); autoMerge(p.repo, t.id).catch(showError); }, AUTO_RETRY_MS);
    return false;
  };
  try {
    if (deployLive.has(p.repo)) return later();
    // MAAT-03: l'ambiente (dipendenze installate, strumenti) si legge una volta sola, subito prima dei lucchetti (envNow
    // qui sotto): una lettura prima, qui, non toglierebbe quella (l'ambiente può cambiare nel frattempo) e su una cartella
    // grande costa secondi a ogni ritentativo (revisione 3)
    const c = await A.mergeCheck(p.repo, t.id, { into });
    if (c.problems.length) {
      // conflitto: lo risolve Claude nella task, una volta per codice; alla fine del suo lavoro i test ripartono
      if (c.conflicts && c.conflicts.length && (resolveTries.get(t.id) || 0) < 2) {
        const w = await autoMergeRevoked(p, t, withTests).catch(() => null); // MAAT-10
        if (w) return quiet(w);
        resolveTries.set(t.id, (resolveTries.get(t.id) || 0) + 1); resolvePending.add(t.id);
        try { await askResolve(t, { auto: true }); } catch (e) { return stop(c.problems.join(' ')); }
        await S.logEvent(p.repo, { type: 'testfix', task: t.id, title: t.title, ...LE('Conflitto con {0}: chiesto a Claude di risolverlo, poi i test e l\'unione ripartono da soli', into) });
        post({ type: 'toast', text: byEng(t, L('«{0}»: conflitto con {1}, lo risolve Claude; poi i test e l\'unione ripartono da soli', t.title, into)), ms: 6000 });
        return false;
      }
      return stop(c.problems.join(' '));
    }
    // STUDIO-04: una verifica non riuscita non vale «nessun commit estraneo»; si riprova, poi ci si ferma col motivo
    const foreign = t.branch ? await G.foreignCommits(p.repo, into, t.branch).catch(() => null) : 0;
    if (foreign == null) {
      if (verifyTry < VERIFY_MAX) { retryWait.add(t.id); setTimeout(() => { retryWait.delete(t.id); autoMerge(p.repo, t.id, { verifyTry: verifyTry + 1 }).catch(showError); }, VERIFY_RETRY_MS); return false; }
      return stop(L('non sono riuscito a verificare se porterebbe in «{0}» commit che non ha fatto lei (git non ha risposto).', into), { transient: true });
    }
    if (foreign > 0) return stop(L('porterebbe in «{0}» anche {1} commit che non ha fatto lei.', into, foreign));
    // STUDIO-02: che cosa entrerà davvero nel ramo, e la prova che lo copre
    let proof = null;
    if (withTests) {
      const req = S.requiredSuites(p.testSuites || []);
      // il codice della task si legge PRIMA della prova: sotto i lucchetti si confronta con questo, non con quello di dopo
      const tree0 = await G.contentTree(t.worktree);
      const targetSha = await G.revParse(p.repo, `refs/heads/${into}`);
      const snap = await M.snapshotCommit(t);
      const ahead = (await G.git(p.repo, ['merge-base', '--is-ancestor', targetSha, snap], { allowFail: true })).code !== 0;
      const v = t.testVerdict;
      if (!ahead && (green || (v && v.baseSha === targetSha))) proof = { kind: 'A', targetSha };
      else {
        // un'altra valutazione della stessa task, partita insieme a questa, può averla appena unita (il ramo è avanti per
        // questo): niente prova d'integrazione inutile (MAAT-03: il controllo dell'ambiente qui sopra allunga quel momento)
        { const w = await autoMergeRevoked(p, t, withTests).catch(() => null); if (w) return quiet(w); }
        out.appendLine('\n' + L('─── Prova d\'integrazione di «{0}»: {1} di adesso più la task, con le stesse suite', t.title, into));
        const res = await ATR.integrate(p.repo, into, t, req, { onData: s => out.append(s) });
        if (res.cached) out.appendLine(L('(prova d\'integrazione già fatta su questo codice)'));
        if (res.stoppedAt) return stop(L('unendola a {0} c\'è un conflitto in {1}.', into, (res.conflicts || []).join(', ')));
        if (res.baseSha !== targetSha) return later(); // il ramo si è spostato durante la prova: si rifà
        if (res.envMoved) return envUnsteady(); // MAAT-03: l'ambiente della prova non è verificabile
        if (!res.tasks || !res.tasks[0] || res.tasks[0].tree !== tree0) return moving(); // provato un altro codice: si rifà
        if (!res.ok) {
          const b = await ATR.baseline(p.repo, into, req, { onData: s => out.append(s) });
          if (b.sha !== targetSha) return later();
          if (b.envMoved) return envUnsteady();
          const cl = ATR.classify(ATR.suitesOf(res), b.suites);
          if (cl.kind !== 'preexisting') return incompatible(cl.fresh);
        }
        proof = { kind: 'B', targetSha, mergedTree: res.mergedTree, mergedContent: res.merged ? await G.contentOf(p.repo, res.merged).catch(() => null) : null, env: res.env || null };
        await S.logEvent(p.repo, { type: 'tests', task: t.id, title: t.title, ...LE('Prova d\'integrazione con {0}: {1}', into, res.ok ? LK('verde') : LK('rossa solo dei rossi già presenti in {0}', into)) });
      }
      // cambiato durante la prova (o mentre si prendeva l'istantanea): la prova non copre il codice di adesso, si rifà
      if ((await G.contentTree(t.worktree).catch(() => null)) !== tree0) return moving();
      proof.taskTree = tree0;
      proof.config = S.suitesKey(req);
    }
    // sotto i lucchetti, subito prima di unire: niente è cambiato da quando si è provato, e l'unione è ancora autorizzata
    // (MAAT-10: rilette dalla fonte vera, la prova può essere durata minuti). check fa molte attese (git, file): una
    // revoca arrivata durante o dopo di esse la coglie gate (MAAT-02, 0.19.5), che mergeIn chiama in modo sincrono subito
    // prima di avviare «git merge». PUNTO DI NON RITORNO: l'avvio di «git merge». Una revoca registrata prima (in questa
    // finestra, o scritta sul disco da un'altra) ferma l'unione; una arrivata dopo non la ferma: l'unione va fino in fondo
    // e si dice (evento, avviso), ma DEV, che non è ancora partito, segue la scelta di adesso: il punto di arrivo
    // e l'unione automatica (spenta: DEV non parte da solo). deployRun rilegge l'impostazione a ogni tentativo, e sia lei
    // sia il punto di arrivo delle task (registro, lettura sincrona) subito prima di avviare il comando, che è il punto di
    // non ritorno di DEV.
    // Limite: un'altra finestra o un programma esterno può scrivere fra l'ultima lettura sincrona e l'avvio di git (un
    // istante, senza un lucchetto comune con quelle scritture); quella revoca vale dal giro successivo, non per questa unione.
    let moved = false, revoked = null;
    const check = async () => {
      revoked = await autoMergeRevoked(p, t, withTests);
      if (revoked) return I.renderMsg(revoked);
      if (withTests) {
        { const w = suitesChange(S.requiredSuites(await M.suitesNow(p.repo))); if (w) return w; }
        const ts = await testsNow(p, t);
        if (!ts.fresh) return L('dopo gli ultimi test il codice o le suite sono cambiati.');
        if (green && !ts.ok) return L('i test sono stati rifatti durante la prova e ora sono rossi.');
        if ((await G.revParse(p.repo, `refs/heads/${into}`).catch(() => null)) !== proof.targetSha) { moved = true; return L('il ramo «{0}» si è spostato dopo la prova.', into); }
        if ((await G.contentTree(t.worktree).catch(() => null)) !== proof.taskTree) return L('il codice della task è cambiato dopo la prova.');
        if (!green && !(await verdictStillValid(p, t, envNow ? envNow.repo : undefined))) return L('il confronto con {0} non vale più per questo codice.', into);
        // MAAT-03: l'ambiente si è letto subito prima dei lucchetti (envNow), senza tenere occupato il ramo principale
      }
      const f2 = t.branch ? await G.foreignCommits(p.repo, into, t.branch).catch(() => null) : 0;
      if (f2 == null) return L('non sono riuscito a riverificare i commit estranei (git non ha risposto).');
      if (f2 > 0) return L('porterebbe in «{0}» anche {1} commit che non ha fatto lei.', into, f2);
      return null;
    };
    let r;
    // MAAT-05: si unisce esattamente il codice provato, sul ramo com'era alla prova (controllato dopo il commit delle
    // modifiche della task, sotto gli stessi lucchetti): se qualcosa è cambiato fra la riverifica e l'unione, niente
    if (await autoMergeRevoked(p, t, withTests).then(w => (revoked = w))) return quiet(revoked); // prima di prendere i lucchetti
    // MAAT-02 (0.19.5): i percorsi (git) si cercano adesso, così gate non ha nessuna attesa
    const src = await autoMergeSources(p, t).catch(() => null);
    // senza test all'inizio (non saltati: nessuna suite) si rilegge lo stesso: un comando di test salvato nel frattempo,
    // anche da fuori, ferma l'unione senza prove (MAAT-02, 0.19.5)
    const noTests = !hasTests(p);
    const readSuites = withTests || noTests ? await M.suitesReader(p.repo).catch(() => null) : null;
    // Le suite richieste cambiate durante la verifica (anche da fuori), in check e in gate. Revisione 2: chi allarga
    // l'avanzamento non deve fermarlo per sempre. Tolte tutte ⇒ niente unione con la prova vecchia, poi si rivaluta da
    // capo ('again'); aggiunte o cambiate (anche in un progetto che non ne aveva) ⇒ niente unione, poi con i test
    // automatici si fanno subito e la valutazione riparte da sola ('run'). Test automatici spenti, suite cambiate: l'avviso
    // di sempre. req: le suite richieste adesso (null: non lette, vale come cambiate).
    let suitesNext = null;
    const suitesChange = req => {
      const autoTests = vscode.workspace.getConfiguration('maatStudio').get('autoTests', true);
      if (withTests) {
        if (req && S.suitesKey(req) === proof.config) return null;
        if (req && !req.length) { revoked = LK('nel frattempo i test sono stati tolti'); suitesNext = 'again'; return I.renderMsg(revoked); }
        if (req && autoTests) { revoked = LK('le suite dei test sono cambiate dopo la prova'); suitesNext = 'run'; return I.renderMsg(revoked); }
        return L('le suite dei test sono cambiate dopo la prova.');
      }
      if (noTests && (!req || req.length)) { revoked = LK('nel frattempo sono stati configurati dei test: prima vanno fatti'); suitesNext = 'run'; return I.renderMsg(revoked); }
      return null;
    };
    // MAAT-03: l'ambiente di adesso (dipendenze installate, strumenti), letto per ultimo prima dei lucchetti: le corse dei
    // test della task contro la sua cartella, il verdetto «rossi già presenti» e la prova d'integrazione contro il
    // repository. Cambiato dopo i test ⇒ si rifanno (envStale, al più ENV_RETRY_MAX volte, poi l'avviso); cambiato dopo
    // la prova d'integrazione ⇒ si rifà più tardi (envUnsteady). Quello che cambia dopo questa lettura lo vede il
    // ricontrollo dopo l'unione (envMovedMsg, sotto): DEV non parte da solo.
    let envNow = null;
    if (withTests) {
      const req = S.requiredSuites(p.testSuites || []);
      envNow = await (async () => {
        // la task e (prova d'integrazione, rossi già presenti) il repository: le dipendenze in comune si leggono una volta
        const [task, repo = null] = await envAll(proof.kind === 'B' || !green ? [t.worktree, p.repo] : [t.worktree], req);
        return { task, repo, problem: await proofEnvProblem(p, t, !green, { now: task, repoNow: repo }) };
      })().catch(e => ({ problem: e.message || String(e) }));
      if (envNow.problem) return envStale(envNow.problem);
      if (proof.kind === 'B' && !PE.compare(proof.env, envNow.repo).ok) return envUnsteady();
    }
    const gate = () => {
      try {
        revoked = autoMergeRevokedNow(p, t, withTests, src);
        if (revoked) return I.renderMsg(revoked);
        return suitesChange(readSuites ? S.requiredSuites(readSuites()) : null);
      } catch { return L('non sono riuscito a riverificare che l\'unione sia ancora autorizzata.'); }
    };
    try { r = await A.mergeTask(p.repo, t.id, check, withTests ? { into, expectTree: proof.taskTree, expectBase: proof.targetSha, gate } : { into, gate }); } catch (e) {
      // suite cambiate durante la verifica (suitesChange): niente unione con le prove di prima; poi, con il pannello
      // aggiornato alle suite nuove, i test (con i test automatici) e una nuova valutazione da capo
      if (suitesNext) {
        await quiet(revoked);
        const next = suitesNext, autoTests = vscode.workspace.getConfiguration('maatStudio').get('autoTests', true);
        refresh().then(() => {
          const { p: p2, t: t2 } = findTask(p.repo, t.id);
          if (!p2 || !t2 || !t2.worktree || t2.merged) return;
          if (next === 'run' && autoTests && hasTests(p2)) return runTests(p2, t2, null, { auto: true }).then(() => autoMerge(p.repo, t.id));
          if (next === 'again') return autoMerge(p.repo, t.id);
        }).catch(showError);
        return false;
      }
      return revoked ? quiet(revoked) : e.moving ? moving() : e.busy || moved || e.baseMoved ? later() : stop(e.message); }
    resolveTries.delete(t.id); resolvePending.delete(t.id); autoRetry.delete(t.id); integTries.delete(t.id); autoWarned.delete(t.id); gitMuted.delete(t.id); treeRetry.delete(t.id); envRetry.delete(t.id);
    // DEV pubblica solo il codice provato: il commit unito deve avere il contenuto della prova
    let devOk = !withTests;
    if (withTests && r.commit) {
      // il contenuto (senza .maat/) del commit unito contro quello provato: il codice della task (A) o l'unione provata (B)
      const tree = await G.contentOf(p.repo, r.commit).catch(() => null);
      const want = proof.kind === 'B' ? proof.mergedContent : proof.taskTree;
      devOk = !!tree && tree === want;
      if (!devOk) out.appendLine(L('─── Il commit unito ({0}) non ha il contenuto provato: DEV non parte da solo.', r.commit.slice(0, 8)));
      // rossi «già presenti» in un commit che DEV aveva rifiutato: non bastano per pubblicare questo
      if (devOk && !green && isRefused(p.repo, proof.targetSha)) { devOk = false; out.appendLine(L('─── I rossi del commit unito c\'erano già nel commit di prima, che però DEV aveva rifiutato: non valgono come già presenti.')); }
      if (!devOk) refuseHead(p.repo, r.commit);
    }
    const how = proof && proof.kind === 'B' ? LK(' · provata insieme a {0}', r.base) : '';
    await S.logEvent(p.repo, { type: 'automerge', task: t.id, title: t.title, ...(notTask && !green ? LE('Unita da sola in {0} ({1}): test rossi, già presenti in {0}{2}', r.base, r.commit.slice(0, 8), how) : LE('Unita da sola in {0} ({1}){2}', r.base, r.commit.slice(0, 8), how)) });
    if (green) celebrate([t]);
    post({ type: 'toast', text: L('«{0}» unita da sola in {1}', t.title, r.base), ms: 6000 });
    // MAAT-03 (revisione 2, R2-C): l'ambiente cambiato fra l'ultima lettura (envNow, prima dei lucchetti) e l'unione: la
    // prova non copre più il commit unito, DEV non parte da solo (l'unione, già fatta, resta)
    let envMovedMsg = null;
    if (devOk && envNow && r.commit) {
      const req = S.requiredSuites(p.testSuites || []);
      const same = (a, b) => !!(a && b && a.ok && b.ok && a.digest === b.digest);
      const [task2, repo2] = await envAll(envNow.repo ? [t.worktree, p.repo] : [t.worktree], req);
      if (!same(envNow.task, task2) || (!!envNow.repo && !same(envNow.repo, repo2))) {
        devOk = false; refuseHead(p.repo, r.commit);
        envMovedMsg = L('Le dipendenze installate o gli strumenti sono cambiati mentre «{0}» si univa: DEV non parte da solo.', t.title);
        out.appendLine('─── ' + envMovedMsg);
      }
    }
    if (devOk) validateHead(p.repo, r.commit);
    // MAAT-02 (0.19.5): l'unione automatica spenta mentre l'unione era già partita (oltre il punto di non ritorno): la task
    // resta unita (detto sopra, nell'evento e nell'avviso), ma DEV non parte da solo; lo si dice, con la pubblicazione a mano
    const offNow = !vscode.workspace.getConfiguration('maatStudio').get('autoMerge', true);
    if (devOk && offNow) {
      if (['dev', 'prod'].includes(await stopNow(p.repo, t)) && (p.deploy || {}).dev) {
        out.appendLine(L('─── «{0}» unita in {1} mentre spegnevi l\'unione automatica (l\'unione era già partita): DEV non parte da solo.', t.title, r.base));
        await S.logEvent(p.repo, { type: 'deploy', env: 'dev', task: t.id, title: t.title, ...LE('DEV non partito da solo: l\'unione automatica è stata spenta mentre l\'unione era già in corso') }).catch(() => {});
        vscode.window.showWarningMessage(L('«{0}» era già in fase di unione quando hai spento l\'unione automatica: è unita in {1}, ma DEV non parte da solo.', t.title, r.base), L('Pubblica su DEV…')).then(b => { if (b) deployRun(p.repo, 'dev').catch(showError); });
      }
    } else if (devOk) afterMergeDeploy(p.repo, [{ ...t, base: r.base }], { fromAuto: true }).catch(showError);
    else if (['dev', 'prod'].includes(await stopNow(p.repo, t)) && (p.deploy || {}).dev) vscode.window.showWarningMessage(envMovedMsg || L('«{0}» unita in {1}, ma il commit unito non ha esattamente il codice provato: DEV non parte da solo.', t.title, r.base), L('Pubblica su DEV…')).then(b => { if (b) deployRun(p.repo, 'dev').catch(showError); });
    await refresh();
    return true;
  } catch (e) { return stop(e.message, { transient: true }); } finally { autoMerging.delete(t.id); }
}
// Le regole della pubblicazione: lib/deploy.js (le stesse del pannello).
const { deployTree, sameTree, treeChange, deployBlock, treeProblem } = require('./lib/deploy');
// Ciclo 5: i file cambiati dall'ultima pubblicazione su DEV riuscita (o, senza, dall'unione: Maat unisce con --no-ff) che
// la pubblicazione usa: quelli letti dal riconoscimento (deploy-detect devRiskInfo: script, Makefile, moduli importati;
// package.json solo se cambiano gli script) e i file e le cartelle di rilascio (deploySurface). { err } = non si sa.
// revisione del ciclo 6: da dove confrontare. Un blocco della guardia resta finché DEV non riesce (devGuard.since:
// l'unione dopo non lo riapre), poi l'ultima DEV riuscita (anche se dopo ne è fallita una: devOk); senza, prima di tutte
// le unioni di Maat consecutive che portano a head («Unisci tutte» ne fa più d'una prima di DEV), al più 200; head non
// unito da Maat: il commit prima. null = non si sa
async function deployBase(dir, djPath, head) {
  const dj = S.readJson(djPath, {}) || {};
  const d = S.deployRecord(dj.dev);
  for (const c of [dj.devGuard && dj.devGuard.since, d && d.ok ? d.commit : null, dj.devOk]) {
    if (typeof c !== 'string' || !/^[0-9a-f]{7,40}$/i.test(c)) continue;
    const a = await G.git(dir, ['merge-base', '--is-ancestor', c, head], { allowFail: true });
    if (a.code === 0) return c;
  }
  const lg = await G.git(dir, ['log', '--first-parent', '-n', '200', '--format=%H %P%x1f%B%x1e', head], { allowFail: true });
  if (lg.code !== 0) return null;
  let base = null;
  const recs = String(lg.stdout || '').split('\x1e').map(s => s.replace(/^\s+/, '')).filter(Boolean);
  for (let i = 0; i < recs.length; i++) {
    const [hdr, body = ''] = recs[i].split('\x1f'); const [h, p1, p2] = hdr.trim().split(/\s+/);
    const maat = !!p2 && /^Maat-Task: \S+\s*$/m.test(body);
    if (!maat) { base = i === 0 ? p1 : h; break; }
    base = p1;
  }
  return base || null;
}
// revisione del ciclo 7: un DEV automatico fermato per un altro motivo (ramo, commit non convalidato, cartella sporca)
// ricorda da dove confrontare, come la guardia: l'unione dopo vede anche le modifiche di questa
async function rememberGuard(dir, djPath, head) {
  try {
    const dj = S.readJson(djPath, {}) || {};
    if (dj.devGuard && dj.devGuard.since) return;
    const base = await deployBase(dir, djPath, head);
    if (base) S.updateJson(djPath, {}, x => { if (!x.devGuard) x.devGuard = { since: base, at: Date.now() }; return x; });
  } catch { /* il prossimo confronto riparte dall'ultima DEV riuscita */ }
}
async function deployTouched(dir, cmd, djPath, head) {
  const DD = require('./lib/deploy-detect');
  const base = await deployBase(dir, djPath, head);
  if (!base) return { err: true, files: [] };
  const r = await G.git(dir, ['diff', '--name-only', '--no-renames', '-z', base, head, '--'], { allowFail: true });
  if (r.code !== 0) return { err: true, files: [] };
  const changed = String(r.stdout || '').split('\0').filter(Boolean);
  if (!changed.length) return { files: [], base };
  let info = null; try { info = DD.devRiskInfo(dir, cmd); } catch { /* riconoscimento non riuscito: restano i file di rilascio */ }
  // Windows e macOS: maiuscole indifferenti (lo script «Publish-Dev.sh» è il file publish-dev.sh)
  const fold = process.platform === 'linux' ? x => x : x => x.toLowerCase();
  const read = new Set(((info && info.files) || []).map(fold));
  // revisione del ciclo 7: turbo, nx e lerna eseguono gli script dei pacchetti, che il riconoscimento non legge: ogni
  // package.json (e project.json di nx) cambiato oltre le dipendenze conta
  // revisione del ciclo 8: dal campo dedicato (info.ws), non dai motivi troncati a 5; per questi package.json contano solo
  // gli script (e la configurazione di nx e dei workspace), non exports o type; project.json solo con nx e non nel codice
  const ws = info && Array.isArray(info.ws) ? info.ws : [];
  const hit = [];
  for (const f of changed) {
    const k = fold(f);
    // un sottomodulo cambiato: il diff dà la sua cartella, non i file
    const under = [...read].some(r => r.startsWith(k + '/')) || DD.deploySurface(f + '/x');
    // revisione del ciclo 9: i package.json di prova (fixtures) non sono pacchetti che il runner esegue; revisione del
    // ciclo 10: tests/e2e o src/x possono essere pacchetti veri del workspace, contano
    const inCode = /(^|\/)(?:fixtures|__fixtures__|node_modules)\//.test(f);
    if (/(^|\/)package\.json$/.test(f)) { const own = read.has(k) || DD.deploySurface(f); if ((own || (ws.length && !inCode)) && await pkgScriptsChanged(dir, base, head, f, own ? null : WS_KEYS)) hit.push(f); continue; }
    // revisione del ciclo 9: le librerie nx si chiamano anche libs/data, libs/assets: fuori solo il codice e le prove
    const nxProject = ws.includes('nx') && /(^|\/)project\.json$/.test(f) && !inCode; // revisione del ciclo 11: come i package.json
    if (read.has(k) || DD.deploySurface(f) || under || nxProject) hit.push(f);
  }
  return { files: hit, base };
}
// un package.json cambiato fra due commit in qualcosa che non sia solo dipendenze, versione o descrizione (script,
// publishConfig, config, workspaces…: revisione del ciclo 6); assente da una parte o illeggibile: cambiato
const PKG_INERT = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'peerDependenciesMeta', 'overrides', 'resolutions', 'pnpm', 'engines', 'jest', 'eslintConfig', 'prettier', 'browserslist', 'lint-staged', 'version', 'description', 'keywords', 'author', 'contributors', 'license', 'homepage', 'bugs', 'repository', 'funding'];
// revisione del ciclo 9: anche config (arriva agli script come $npm_package_config_*), main e bin («node .»)
// revisione del ciclo 10: anche name (sceglie il bersaglio di --filter) e packageManager
const WS_KEYS = ['scripts', 'nx', 'workspaces', 'config', 'main', 'bin', 'name', 'packageManager'];
async function pkgScriptsChanged(dir, a, b, f, only = null) {
  // revisione del ciclo 9: con only, un package.json assente da una parte vale {} (uno nuovo senza script non conta)
  // revisione del ciclo 10: name e packageManager contano solo se il file c'è da tutte e due le parti (un pacchetto
  // rinominato cambia il bersaglio di --filter; uno nuovo che ha solo il nome no)
  const raw = async rev => { const r = await G.git(dir, ['show', `${rev}:${f}`], { allowFail: true }); if (r.code !== 0) return null; try { const j = JSON.parse(r.stdout); return j && typeof j === 'object' ? j : `?${rev}`; } catch { return `?${rev}`; } };
  const ja = await raw(a), jb = await raw(b);
  if (!only && (ja == null || jb == null)) return true;
  const keys = only && (ja == null || jb == null) ? only.filter(k => k !== 'name' && k !== 'packageManager') : only;
  const pick = j => { if (j == null) return '{}'; if (typeof j === 'string') return j; const o = {}; for (const k of Object.keys(j).sort()) if (keys ? keys.includes(k) : !PKG_INERT.includes(k)) o[k] = j[k]; return JSON.stringify(o); };
  return pick(ja) !== pick(jb);
}
async function deployRun(repo, env, { auto = false, fromAuto = false, bases = [], toProd = [], tries = 0, tasks = null } = {}) {
  const p = findProject(repo); if (!p) return;
  // MAAT-02 (0.19.5): DEV dopo un'unione automatica (fromAuto) parte solo se l'unione automatica è ancora accesa. Lettura
  // sincrona, a ogni tentativo (anche dopo l'attesa del ramo occupato) e subito prima del comando: PUNTO DI NON RITORNO
  // di DEV = l'avvio del comando (S.runCommand), senza attese fra l'ultima verifica e l'avvio. Spenta prima: DEV non
  // parte, e lo si dice con «Pubblica su DEV…»; spenta dopo: il comando va fino in fondo.
  const autoRevoked = () => fromAuto && auto && env === 'dev' && !vscode.workspace.getConfiguration('maatStudio').get('autoMerge', true);
  const revokedStop = () => {
    S.logEvent(p.repo, { type: 'deploy', env, ...LE('DEV non partito da solo: l\'unione automatica è stata spenta') }).catch(() => {});
    vscode.window.showWarningMessage(L('DEV non pubblicato in automatico dopo l\'unione: {0}', L('l\'unione automatica è stata spenta.')), L('Pubblica su DEV…')).then(b => { if (b) deployRun(repo, 'dev', { toProd }).catch(showError); });
  };
  if (autoRevoked()) return revokedStop();
  // MAAT-02 (0.19.5, revisione 2): anche il punto di arrivo delle task unite si rilegge in modo sincrono subito prima del
  // comando (dal primo tentativo: afterMergeDeploy l'ha letto prima di molte attese). Nessuna arriva più a DEV
  // («unione», «fatta», scelti qui o scritti da un'altra finestra): DEV non parte, e lo si dice. Registro illeggibile:
  // vale il punto di arrivo letto prima (come stopNow).
  const regPath = auto && Array.isArray(tasks) && tasks.length ? await M.registryPath(p.repo).catch(() => null) : null;
  const stopsNow = () => {
    const reg = regPath ? M.readRegistryNow(regPath) : null;
    if (!reg) return null;
    return tasks.map(t => { const r = reg.tasks.find(x => x.id === t.id); return { ...t, stopAt: (r ? r.stopAt : t.stopAt) || 'dev' }; }).filter(t => ['dev', 'prod'].includes(t.stopAt));
  };
  const stopChanged = () => {
    S.logEvent(p.repo, { type: 'deploy', env, ...LE('DEV non partito da solo: il punto di arrivo delle task unite è cambiato, nessuna arriva più a DEV') }).catch(() => {});
    vscode.window.showWarningMessage(L('DEV non pubblicato in automatico dopo l\'unione: {0}', L('il punto di arrivo delle task unite è cambiato: nessuna arriva più a DEV.')), L('Pubblica su DEV…')).then(b => { if (b) deployRun(repo, 'dev').catch(showError); });
  };
  // Revisione D (0.19.4): un nuovo tentativo automatico (il ramo era occupato) rilegge dal registro il punto di arrivo delle
  // task unite, come afterMergeDeploy: «fermati all'unione» o «fatta» scelti durante l'attesa non pubblicano; «fino alla
  // produzione» tolto non propone più la produzione. Il comando si rilegge comunque qui sotto (sNow).
  if (auto && tries > 0 && Array.isArray(tasks) && tasks.length) {
    const now = [];
    for (const t of tasks) now.push({ ...t, stopAt: await stopNow(repo, t) });
    const want = now.filter(t => ['dev', 'prod'].includes(t.stopAt));
    if (!want.length) return stopChanged(); // revisione 2: lo stesso avviso di subito prima del comando
    tasks = want;
    bases = [...new Set(want.map(t => t.base).filter(Boolean))];
    toProd = want.filter(t => t.stopAt === 'prod').map(t => t.title);
  }
  // MAAT-10: quella automatica usa il comando salvato adesso (anche da un'altra finestra), non la copia del pannello
  const sNow = auto ? await S.loadSettings(p.repo).catch(() => null) : null;
  const cmd = sNow ? (typeof (sNow.deploy || {})[env] === 'string' ? sNow.deploy[env].trim() : '') : (p.deploy || {})[env];
  if (!cmd) return auto ? undefined : deploySetup(repo, env);
  const B_MANUAL = L('Pubblica su DEV…');
  // automatica (dopo un'unione): ogni ostacolo è un avviso con il pulsante per farla a mano, mai una finestra che blocca
  const why0 = msg => L('DEV non pubblicato in automatico dopo l\'unione: {0}', msg);
  // revisione del ciclo 6: la pubblicazione a mano porta con sé le task «fino alla produzione» (la proposta dopo DEV)
  const stop = msg => { if (auto) vscode.window.showWarningMessage(why0(msg), B_MANUAL).then(b => { if (b === B_MANUAL) deployRun(repo, 'dev', { toProd }).catch(showError); }); else vscode.window.showWarningMessage(msg, { modal: true }); };
  // automatica e il ramo occupato (un'altra pubblicazione, un'unione): si riprova da soli, poi l'avviso
  const retry = () => { if (!auto || tries >= AUTO_RETRY_MAX) return false; setTimeout(() => deployRun(repo, env, { auto, fromAuto, bases, toProd, tries: tries + 1, tasks }).catch(showError), AUTO_RETRY_MS); return true; };
  if (deployLive.has(p.repo)) { if (retry()) return; if (auto) stop(L('c\'è già una pubblicazione in corso.')); else post({ type: 'toast', text: L('Una pubblicazione di questo progetto è già in corso') }); return; }
  const ENV = env === 'prod' ? L('in produzione') : L('su DEV');
  const wt = (await G.worktrees(p.repo).catch(() => []))[0];
  const dir = wt ? wt.path : p.repo;
  const djPath = path.join(await S.home(p.repo), 'deploy.json');
  // si pubblica il ramo aperto nella cartella principale (lì si uniscono le task), con il suo ultimo commit
  const shown = await deployTree(dir);
  if (treeProblem(shown)) return stop(treeProblem(shown));
  const head = shown.head, branch = shown.branch, short = head.slice(0, 8);
  const stopG = async msg => { if (auto && env === 'dev') await rememberGuard(dir, djPath, head); return stop(msg); };
  const block = deployBlock(env, shown, S.readJson(djPath, {}) || {}, deployLive.has(p.repo));
  if (block) return stopG(block);
  if (auto && bases.length && !bases.includes(branch)) return stopG(L('le task sono unite in «{0}», ma la cartella principale è sul ramo «{1}»: pubblicherei un altro codice.', bases.join('», «'), branch));
  if (auto && !isValidated(p.repo, head)) return stopG(L('il ramo principale è al commit {0}, che non è quello unito e provato da Maat Studio: non lo pubblico da solo.', short));
  if (auto && shown.dirty.length) return stopG(L('nella cartella principale ci sono {0} file tracciati modificati non in un commit, che il comando pubblicherebbe.', shown.dirty.length));
  // ciclo 5 (chiusa per difetto): le modifiche unite toccano un file da cui la pubblicazione dipende (letto dal
  // riconoscimento, o un file o una cartella di rilascio): il riconoscimento non basta, DEV non parte da solo
  if (auto && env === 'dev') {
    const tc = await deployTouched(dir, cmd, djPath, head);
    if (tc.err || tc.files.length) {
      if (tc.base) { try { S.updateJson(djPath, {}, dj => { dj.devGuard = { since: tc.base, at: Date.now() }; return dj; }); } catch { /* il prossimo confronto riparte dall'ultima DEV riuscita */ } }
      const list = tc.err ? '' : tc.files.slice(0, 4).map(f => f.length > 80 ? '…' + f.slice(-79) : f).join(', ') + (tc.files.length > 4 ? L(' e altri {0}', tc.files.length - 4) : '');
      await S.logEvent(p.repo, { type: 'deploy', env, ...(tc.err ? LE('DEV non partito da solo: non riesco a vedere quali file ha cambiato l\'unione') : LE('DEV non partito da solo: le modifiche unite toccano file da cui dipende la pubblicazione ({0})', list)) }).catch(() => {});
      return stop(tc.err ? L('non riesco a vedere quali file ha cambiato l\'unione: controlla e pubblica a mano.') : L('le modifiche unite toccano file da cui dipende la pubblicazione ({0}): controllale e pubblica a mano. Finché una pubblicazione su DEV da Maat Studio non riesce, dopo le prossime unioni DEV non partirà da solo.', list));
    }
  }
  const dirtyNote = shown.dirty.length ? '\n' + L('Attenzione: nella cartella principale ci sono {0} file modificati e non salvati in un commit. Se il comando copia i file, pubblica anche quelli; lo segno, e questa versione non potrà andare in produzione.', shown.dirty.length) : '';
  const check = '\n' + L('Dopo la conferma ricontrollo commit, ramo, file e comando: se qualcosa è cambiato non parto.');
  if (env === 'prod') {
    const dev = S.deployRecord((S.readJson(djPath, {}) || {}).dev);
    const GO = L('Pubblica in produzione');
    const b = await vscode.window.showWarningMessage(L('Pubblicare in PRODUZIONE il commit {0} di «{1}»?', short, branch), { modal: true, detail: L('Comando: {0}\nIn DEV dal {1}, riuscito. Gli utenti vedranno subito questa versione. Non si annulla da qui: se serve tornare indietro, usa la procedura di ripristino del progetto.', cmd, new Date(dev.at).toLocaleString()) + (dev.branch && dev.branch !== branch ? '\n' + L('Su DEV era stato pubblicato dal ramo «{0}» (stesso commit).', dev.branch) : '') + check }, GO);
    if (b !== GO) return;
  } else if (!auto) {
    const GO = L('Pubblica su DEV');
    const b = await vscode.window.showInformationMessage(L('Pubblicare su DEV il commit {0} di «{1}»?', short, branch), { modal: true, detail: L('Comando: {0}\nGira nella cartella principale senza tastiera; l\'uscita la vedi nel Flusso.', cmd) + dirtyNote + check }, GO);
    if (b !== GO) return;
  }
  // Dopo la conferma: il ramo principale bloccato per tutte le finestre (niente unioni, annullamenti, aggiornamenti né
  // ricezioni da Maat Studio finché il comando gira), poi di nuovo ogni controllo, su quello che c'è adesso sul disco.
  if (deployLive.has(p.repo)) { post({ type: 'toast', text: L('Una pubblicazione di questo progetto è già in corso') }); return; }
  const lock = await M.claimBusy(p.repo, 'merge', `deploy ${env} ${short}`);
  if (!lock.ok && retry()) return;
  if (!lock.ok) return stop(lock.by && /^deploy\b/.test(String(lock.by.what || '')) ? L('C\'è già una pubblicazione di questo progetto in corso, {0}: non ne parto un\'altra.', lock.here ? L('in questa finestra') : L('in un\'altra finestra')) : A.busyText('merge', lock));
  let r, rec;
  try {
    const now = await deployTree(dir);
    const s2 = await S.loadSettings(p.repo).catch(() => null);
    const cmd2 = s2 && s2.deploy && typeof s2.deploy[env] === 'string' ? s2.deploy[env].trim() : '';
    const drift = auto && env === 'dev' ? devDrift(s2, dir) : false;
    const why = treeProblem(now) ? treeProblem(now)
      : !sameTree(shown, now) ? L('Da quando hai chiesto la pubblicazione la cartella principale è cambiata ({0}): non parto. Riprova per vedere che cosa pubblicherei adesso.', treeChange(shown, now))
      : cmd2 !== cmd ? L('Il comando di pubblicazione è cambiato mentre confermavi: non parto. Riprova per vedere quello nuovo.')
      : drift === 'unchecked' ? L('il comando di DEV non è mai stato controllato (salvato con una versione di prima, o scritto a mano) e potrebbe pubblicare in PRODUZIONE: non parto da solo. Se è giusto, salvalo di nuovo in «Pubblicazione», oppure pubblica a mano.')
      : drift === 'rules' ? L('con le regole di riconoscimento nuove il comando di DEV potrebbe pubblicare in PRODUZIONE (l\'avevi salvato con quelle di prima): non parto da solo. Se è giusto, salvalo di nuovo in «Pubblicazione» per confermarlo, oppure pubblica a mano.')
      : drift ? L('quello che esegue il comando di DEV è cambiato e potrebbe pubblicare in PRODUZIONE: non parto da solo. Se è giusto, salvalo di nuovo in «Pubblicazione», oppure pubblica a mano.')
      : deployBlock(env, now, S.readJson(djPath, {}) || {}, deployLive.has(p.repo));
    if (why) return stop(why);
    if (autoRevoked()) return revokedStop(); // MAAT-02: da qui all'avvio del comando nessuna attesa
    { const want = stopsNow(); if (want && !want.length) return stopChanged(); if (want) toProd = want.filter(x => x.stopAt === 'prod').map(x => x.title); }
    // la voce «in corso» va scritta prima di partire: se la finestra si chiude a metà, resta «interrotta», mai l'esito
    // di prima (per DEV, una produzione autorizzata da un DEV che intanto è stato sovrascritto a metà)
    const started = Date.now();
    try { S.updateJson(djPath, {}, dj => { dj[env] = { v: S.DEPLOY_V, commit: head, branch, at: started, state: 'running', pid: process.pid, command: cmd, dirty: now.dirty.length }; return dj; }); } catch (e) {
      return stop(L('Non riesco a registrare la pubblicazione ({0}): non parto, perché poi non saprei dire che cosa è stato pubblicato.', e.message));
    }
    deployLive.set(p.repo, { env, at: started, tail: '' });
    out.appendLine(`\n[Maat Studio] ${env === 'prod' ? 'PRODUZIONE' : 'DEV'} · ${short} · ${cmd}`);
    refresh().catch(() => {}); // MAAT-02: senza attenderlo, così fra l'ultima verifica e l'avvio non c'è nessuna attesa
    try {
      r = await S.runCommand(dir, cmd, { timeoutMs: 60 * 60 * 1000, env: { MAAT_DEPLOY_ENV: env, MAAT_COMMIT: head }, onData: x => { out.append(x); const v = deployLive.get(p.repo); if (v) { v.tail = (v.tail + x).slice(-3000); throttledRefresh(); } } });
    } catch (e) { r = { ok: false, code: null, ms: Date.now() - started, tail: String(e && e.message || e) }; }
    finally { deployLive.delete(p.repo); }
    // che cosa c'era alla fine: se la cartella è cambiata mentre girava (un pull, un checkout, un altro programma), non
    // si sa quale codice il comando ha preso, e l'esito non vale come pubblicazione di quel commit
    const after = await deployTree(dir);
    const moved = !sameTree(now, after);
    const state = r.timedOut ? 'uncertain' : !r.ok ? 'failed' : moved ? 'uncertain' : 'ok';
    rec = { v: S.DEPLOY_V, commit: head, branch, at: Date.now(), started, state, ok: state === 'ok', code: r.code, ms: r.ms, command: cmd, tail: String(r.tail || '').slice(-4000), ...(r.timedOut ? { timedOut: true } : {}), dirty: now.dirty.length, ...(moved && !r.timedOut ? { why: treeChange(now, after) } : {}) };
    // l'esito si scrive comunque: una voce rimasta «in corso» con il pid di questa finestra bloccherebbe le prossime
    // ciclo 6: una DEV riuscita (anche a mano) chiude il blocco della guardia e resta il punto da cui confrontare
    const put = dj => { dj[env] = rec; if (env === 'dev' && rec.state === 'ok') { dj.devOk = head; delete dj.devGuard; } return dj; };
    try { S.updateJson(djPath, {}, put); } catch (e) {
      try { S.writeJson(djPath, put(S.readJson(djPath, {}) || {})); } catch (e2) { out.appendLine(L('Esito della pubblicazione non registrato: {0}', e2.message)); }
    }
  } finally { lock.release(); }
  if (auto) await S.logEvent(p.repo, { type: 'deploy', env, commit: head, ...LE('DEV partito da solo dopo l\'unione (commit {0})', short) });
  await S.logEvent(p.repo, { type: 'deploy', env, commit: head, ok: rec.ok, state: rec.state, ...(rec.state === 'ok' ? (env === 'prod' ? LE('Produzione: comando terminato senza errori sul commit {0}', short) : LE('DEV: comando terminato senza errori sul commit {0}', short)) : rec.state === 'uncertain' ? (env === 'prod' ? LE('Produzione: esito incerto per il commit {0}', short) : LE('DEV: esito incerto per il commit {0}', short)) : (env === 'prod' ? LE('Pubblicazione in produzione non riuscita (commit {0})', short) : LE('Pubblicazione su DEV non riuscita (commit {0})', short))) });
  const B_OUT = L('Mostra l\'uscita');
  const url = (p.deployUrl || {})[env];
  if (rec.state === 'ok' && url) {
    // con l'indirizzo dell'ambiente: l'avviso offre di aprirlo, per controllare subito
    const B_OPEN = L('Apri {0}', env === 'prod' ? L('Produzione') : 'DEV');
    vscode.window.showInformationMessage(env === 'prod' ? L('Produzione: comando terminato senza errori sul commit {0}. Controlla il sito: Maat Studio non può verificare che giri questa versione.', short) : L('DEV: comando terminato senza errori sul commit {0}. Controlla che DEV vada (Maat Studio non lo può verificare), poi puoi pubblicarlo in produzione.', short), B_OPEN).then(b => { if (b === B_OPEN && /^https?:\/\/\S+$/.test(url)) vscode.env.openExternal(vscode.Uri.parse(url)); });
  } else if (rec.state === 'ok') post({ type: 'toast', text: env === 'prod' ? L('Produzione: comando terminato senza errori sul commit {0}. Controlla il sito: Maat Studio non può verificare che giri questa versione.', short) : L('DEV: comando terminato senza errori sul commit {0}. Controlla che DEV vada (Maat Studio non lo può verificare), poi puoi pubblicarlo in produzione.', short), ms: 12000 });
  else vscode.window.showWarningMessage(rec.state === 'uncertain' ? L('Pubblicazione {0} con esito incerto: {1}. Non la conto come pubblicazione del commit {2}: controlla che cosa c\'è adesso e ripeti da una cartella ferma.', ENV, rec.timedOut ? L('fermata dopo un\'ora, il comando non finiva') : rec.why, short) : L('Pubblicazione {0} non riuscita (codice {1}): {2}', ENV, r.code, String(r.tail || '').trim().split(/\r?\n/).slice(-1)[0] || L('nessun messaggio')), B_OUT).then(b => { if (b === B_OUT) out.show(true); });
  // «fino alla produzione»: DEV riuscito → l'avviso con il pulsante; la produzione chiede comunque la conferma
  if (rec.state === 'ok' && env === 'dev' && toProd.length) {
    const prodCmd = ((findProject(repo) || p).deploy || {}).prod;
    const B_PROD = prodCmd ? L('Pubblica in produzione…') : L('Imposta produzione…');
    vscode.window.showInformationMessage(L('{0} su DEV: quando l\'hai controllata, la produzione parte con il tuo clic.', toProd.map(x => `«${x}»`).join(', ')), B_PROD).then(b => { if (b === B_PROD) (prodCmd ? deployRun(repo, 'prod') : deploySetup(repo, 'prod')).catch(showError); });
  }
  return refresh();
}
const tempCleaned = new Set();
let refreshSoon = null;
function throttledRefresh() { if (refreshSoon) return; refreshSoon = setTimeout(() => { refreshSoon = null; refresh().catch(() => {}); }, 1500); }

async function runTests(p, t, only = null, { auto = false, force = false, onStart = null, onRefused = null } = {}) {
  if (!t.worktree) throw new A.UserError(L('La task non ha ancora un worktree.'));
  const all = (p.testSuites || []).filter(s => s.enabled);
  const req = S.requiredSuites(all);
  const list = only ? all.filter(s => s.name === only) : req.length ? req : all;
  if (!list.length) { await setTestCommand(p.repo); return; }
  const multi = (p.testSuites || []).length > 1 || list[0].name !== S.DEFAULT_SUITE;
  const label = s => multi ? `${s.name}: ${s.command}` : s.command;
  const k = `${p.repo}|${t.id}`;
  if (runningTests.has(k)) { if (onRefused) onRefused({ busy: true }); else post({ type: 'toast', text: L('I test sono già in corso') }); return; }
  const claim = await M.claimBusy(p.repo, `test-${t.id}`, t.title);
  if (!claim.ok) {
    const text = claim.error ? L('Non riesco a segnare l\'operazione come in corso ({0}): non procedo.', claim.error.message)
      : claim.conflict ? (claim.here ? L('Non lancio i test di «{0}»: la task si sta unendo o togliendo in questa finestra. Aspetta che finisca.', t.title) : L('Non lancio i test di «{0}»: un\'altra finestra di VS Code sta unendo o togliendo questa task. Riprova tra poco.', t.title))
      : claim.here ? L('I test sono già in corso') : L('I test di «{0}» sono già in corso in un\'altra finestra di VS Code', t.title);
    // busy: i test di questa task davvero in corso (segnale tenuto qui o da un'altra finestra viva); non un errore,
    // un'unione in corso o una contesa persa. onRefused (una rivalutazione automatica, envStale): il messaggio lo decide
    // chi chiama (nessuno con i test in corso; gli altri una volta per serie di ritentativi)
    const busy = !claim.error && !claim.conflict && !!claim.by;
    // revisione 2 (ciclo 9): un rifiuto mostrato qui (per esempio «Fai i test») vale per la serie di ritentativi in corso:
    // la catena di envStale non lo ripete subito dopo
    if (onRefused) onRefused({ busy, text }); else { if (!busy) noteRefusal(t.id, text); post({ type: 'toast', text, ms: 6000 }); } return;
  }
  runningTests.add(k);
  if (onStart) onStart(); // la corsa parte davvero (non «già in corso», qui o in un'altra finestra)
  // partial (ciclo 4): una sola suite lanciata a parte (only) non porta all'unione né rifà il confronto con main (MAAT-01,
  // merge-proof), anche se è l'unica: la stessa regola qui (il pannello) e in finishTests (revisione del ciclo 7). La fase
  // mirata di una corsa completa no
  const partial = !!only;
  testLive.set(k, { at: Date.now(), suiteAt: Date.now(), label: L('Preparo i test…'), targeted: false, partial, n: 0, of: list.length, tail: '' });
  await refresh(); // subito: i pulsanti «Esegui i test» del pannello si spengono prima del calcolo dei test mirati
  // test mirati (lib/targeted.js): prima solo quelli collegati ai file cambiati, poi tutti. L'esito che vale è quello di tutti.
  const tplan = !force && vscode.workspace.getConfiguration('maatStudio').get('targetedTests', true) !== false
    ? await TG.plan(t.worktree, t.base || p.base, list).catch(e => { out.appendLine(L('Test mirati non calcolati: {0}', e.message)); return null; }) : null;
  const tphase = tplan ? tplan.suites.filter(x => x.targeted) : [];
  if (tplan) for (const x of tplan.suites.filter(y => !y.targeted && y.why && y.why !== 'none' && y.why !== 'all')) out.appendLine(L('─── Test mirati non possibili per {0}: {1}. Eseguo subito tutti i test.', label(x.suite), x.why));
  post({ type: 'toast', text: tphase.length ? L('Test mirati in corso: {0} file di test collegati alle modifiche, poi tutti', new Set(tphase.flatMap(x => x.targeted.files)).size) : L('Test in corso: {0}', list.map(label).join(' · ')) });
  await refresh();
  const results = [];
  const giroSeen = []; // MAAT-03: le voci cambiate durante le suite di questo giro (widenGiro, sotto)
  let targetedRed = null;
  try {
    // fase 1: i test mirati di ogni suite che li sa eseguire. Al primo rosso ci si ferma.
    const tstart = Date.now();
    for (const x of tphase) {
      const { r, tree } = await runOne(x.suite, x.targeted);
      if (!r.ok) { targetedRed = { s: x.suite, r, targeted: x.targeted, tree }; break; }
    }
    if (tphase.length && !targetedRed) post({ type: 'toast', text: L('Mirati: {0} file di test · verdi in {1} s. Ora tutti i test…', new Set(tphase.flatMap(x => x.targeted.files)).size, Math.round((Date.now() - tstart) / 1000)), ms: 5000 });
    // fase 2: tutti i test, l'esito che conta
    if (!targetedRed) for (const s of list) results.push(await runOne(s, null));
    if (!targetedRed) await widenGiro(results);
  } finally { runningTests.delete(k); testLive.delete(k); claim.release(); }
  if (targetedRed) {
    const B_ALL = L('Esegui tutti i test lo stesso'), B_OUT = L('Mostra l\'uscita'), B_FIX = byEng(t, L('Chiedi a Claude di correggere'));
    const n = targetedRed.targeted.files.length;
    const msg = L('Test mirati rossi per «{0}» ({1} file di test collegati alle modifiche): mi fermo, gli altri test non li eseguo.', t.title, n);
    const onPick = async b => {
      if (b === B_ALL) return runTests(p, t, only, { auto, force: true }).catch(showError);
      if (b === B_OUT) out.show(true);
      if (b === B_FIX) return fixFromNotice(p, t, targetedRed.r);
    };
    // correzione automatica accesa e task ferma: prima si eseguono tutti i test, perché il confronto con il ramo di
    // unione (di chi sono i rossi) si fa solo sulla corsa completa; senza, una task con rossi già presenti si fermerebbe
    if (!only && vscode.workspace.getConfiguration('maatStudio').get('autoFixTests', true) && t.st !== 'run' && !t.ask) {
      out.appendLine(L('─── Test mirati rossi: eseguo tutti i test, per sapere se i rossi sono della task.'));
      return runTests(p, t, only, { auto, force: true });
    }
    if (!only && ['fix', 'stop'].includes(await autoFixTests(p, t, [{ s: targetedRed.s, r: targetedRed.r, tree: targetedRed.tree }], onPick, B_OUT, B_FIX))) return false;
    if (auto) notify('testsRed', `tests|${t.id}|${targetedRed.r.tree || ''}|mirati`, 'warn', msg, [B_ALL, B_OUT, B_FIX], onPick);
    else vscode.window.showWarningMessage(msg, B_ALL, B_OUT, B_FIX).then(onPick);
    await refresh();
    return false;
  }
  if (tphase.length) {
    const okAll = results.every(x => x.r.ok);
    post({ type: 'toast', text: L('Tutti: {0} in {1} s', okAll ? L('verdi') : L('rossi'), Math.round(results.reduce((n, x) => n + (x.r.ms || 0), 0) / 1000)), ms: 5000 });
  }
  return finishTests(p, t, results, { auto, multi, quiet: tphase.length > 0, partial });

  // Una corsa: tutta la suite (targeted null) o solo i test mirati. Ogni esito porta l'impronta del codice provato.
  // l'ultima impronta letta alla fine di una suite completa (var: dichiarata dopo il return, usata da runOne)
  var envChain; // eslint-disable-line no-var
  // MAAT-03 (revisione 3, ciclo 4): alla fine del giro, le voci cambiate durante una suite valgono come volatili anche per
  // le altre suite di questo giro, in qualunque ordine (una suite che gira prima di quella che reinstalla un pacchetto non
  // deve vederlo cambiato alla decisione); solo in questo giro: oltre valgono solo le voci confermate (lib/proofenv.js)
  async function widenGiro(done) {
    if (!giroSeen.length) return;
    const fix = done.map(x => ({ x, env: PE.widen(x.env, x.env1, giroSeen) })).filter(y => y.env && y.env !== y.x.env);
    if (!fix.length) return;
    const f = path.join(await S.home(p.repo), 'tests', `${t.id}.json`);
    const runs = S.readJson(f, []);
    if (!Array.isArray(runs)) return;
    for (const { x, env } of fix) {
      for (let i = runs.length - 1; i >= 0; i--) if (runs[i] && runs[i].suite === x.s.name && runs[i].at === x.r.at && runs[i].env) { runs[i].env = env; break; }
    }
    S.writeJson(f, runs);
  }
  async function runOne(s, targeted) {
    const command = targeted ? targeted.command : s.command;
    {
      out.appendLine('\n' + (targeted ? L('─── Test mirati di «{0}»: {1} ({2} file di test collegati alle modifiche)', t.title, command, targeted.files.length) : L('─── Test di «{0}»: {1} ({2})', t.title, label(s), t.worktree)));
      let treeAfter = null, artifacts = [], sourceChanged = [];
      // l'impronta del codice provato, presa PRIMA della corsa: l'esito vale solo finché la cartella resta così
      const tree = await G.contentTree(t.worktree).catch(() => null);
      // MAAT-03: e l'impronta dell'ambiente della cartella (dipendenze installate, strumenti), prima e dopo: l'esito vale
      // per l'unione e DEV solo finché resta quella (proofEnvProblem); cambiata durante la corsa = nessuna impronta
      // (revisione 3: prima della suite successiva vale quella letta alla fine della precedente: un cambiamento fra le due
      // si vede comunque nell'impronta letta alla fine di questa)
      const env0 = targeted ? null : envChain || await ATR.envNow(t.worktree, req).catch(() => null);
      const live = testLive.get(k);
      if (live) Object.assign(live, { label: targeted ? L('Test mirati: {0}', command) : label(s), targeted: !!targeted, suiteAt: Date.now(), n: targeted ? 0 : list.indexOf(s) + 1, tail: '' });
      const r = await S.runCommand(t.worktree, command, { onData: x => { out.append(x); if (live) live.tail = (live.tail + x).slice(-3000); } });
      const after = await G.contentTree(t.worktree).catch(() => null);
      const env1 = env0 && env0.ok ? await ATR.envNow(t.worktree, req).catch(() => null) : null;
      if (!targeted) envChain = env1 && env1.ok ? env1 : null;
      // revisione 3, cicli 2 e 3: quello che la suite stessa cambia a ogni corsa (tox che reinstalla il pacchetto del
      // progetto, pip install -e ., generatori) appartiene alla corsa: voci volatili, una volta confermate da due corse
      // (lib/proofenv.js settle), anche per le altre suite del giro; la prima volta la corsa non vale e si rifà
      // (lib/proofenv.js settle); le voci in attesa non escono dal giro (widenGiro); la prima volta la corsa non vale e si rifà
      const st = targeted ? null : PE.settle(path.join(await S.home(p.repo), 'tests', 'volatili.json'), S.suiteKey(s), req.map(S.suiteKey), env0, env1);
      const env = st ? st.env : null;
      // solo le voci di una corsa VALIDA (cambiate e confermate, o già confermate): una corsa non valida (cambio forse da
      // fuori, non confermato) non rende mai più permissiva la prova delle altre suite, che resta confrontata con adesso
      if (st && st.env) giroSeen.push(...st.seen);
      // artefatti già noti, di qualunque suite di questa task: i test possono riscriverli o toglierli
      const known = new Set((await S.testRuns(p.repo, t.id)).flatMap(x => Array.isArray(x.artifacts) ? x.artifacts : []).filter(S.isTestArtifact));
      if (tree && after && after !== tree) {
        const ch = await G.treeChanges(t.worktree, tree, after);
        // artefatto: un file con la forma di un report dei test (S.isTestArtifact: coverage/, *.log, junit*.xml…), che git
        // non traccia e che prima della corsa non c'era o era già noto come artefatto. Tutto il resto (un file tracciato, un
        // file nuovo della task che c'era già, un sorgente nuovo) è sorgente: la corsa ha cambiato il codice che provava,
        // quindi l'esito non vale e va rifatto.
        const tracked = new Set(await G.trackedFiles(t.worktree, Infinity).catch(() => []));
        const isArtifact = c => S.isTestArtifact(c.file) && !tracked.has(c.file) && (c.status === 'A' || known.has(c.file));
        sourceChanged = ch.filter(c => !isArtifact(c)).map(c => c.file).slice(0, 20);
        artifacts = [...new Set([...known, ...ch.filter(isArtifact).map(c => c.file)])].slice(0, 500);
        if (!sourceChanged.length) treeAfter = after;
        else out.appendLine(L('─── Attenzione: durante i test sono cambiati dei file del sorgente ({0}): l\'esito non vale, i test vanno rifatti.', sourceChanged.slice(0, 5).join(', ')) + ' ' + L('Se sono file prodotti dai test, aggiungili al .gitignore del progetto.'));
      } else artifacts = [...known].slice(0, 500);
      const sum = S.countsOf(r);
      // una corsa mirata porta targeted: non vale mai come esito della suite se è verde (S.suitesState)
      const tg = targeted ? { targeted: true, targetedFiles: targeted.files.slice(0, 200), runner: targeted.runner } : {};
      await S.saveTestRun(p.repo, t.id, { ...r, ...sum, counts: 'v9', tail: r.tail.slice(-6000), tree, treeAfter, artifacts, sourceChanged, config: S.suiteKey(s), suite: s.name, ...(targeted ? {} : { env }), ...tg });
      await S.logEvent(p.repo, { type: 'tests', task: t.id, title: t.title, ok: r.ok, ...LE('Test {0}{1}{2}{3}{4} · {5} s', targeted ? LK('mirati ({0} file) ', targeted.files.length) : '', multi ? `«${s.name}» ` : '', r.ok ? LK('verdi') : LK('rossi'), sum.passed != null ? LK(' · {0} passati', sum.passed) : '', sum.failed ? LK(' · {0} falliti', sum.failed) : '', Math.round(r.ms / 1000)) });
      out.appendLine(L('─── Esito: {0} in {1} s', r.ok ? L('verdi') : r.code == null ? (r.timedOut ? L('rossi (tempo scaduto)') : L('rossi')) : L('rossi (uscita {0})', r.code), Math.round(r.ms / 1000)));
      return { s, r, tree, ...(targeted ? {} : { env, env1 }) };
    }
  }
}

// Il ciclo test → correzione → test (impostazione autoFixTests): rossi → gli errori vanno a Claude nella stessa task,
// da soli; quando la task torna fatta i test ripartono da soli (autoTests). Fino a FX.TEST_FIX_MAX giri; ci si ferma
// prima se Claude non ha cambiato il codice dall'ultimo giro. I giri e i test falliti si vedono sulla scheda.
// → 'fix' (correzione chiesta) o 'stop' (ciclo fermato, con il suo avviso): niente altro avviso; 'green' (verdi dopo
// dei giri, già detto); null: l'avviso di sempre.
async function autoFixTests(p, t, results, onRed, B_OUT, B_FIX, verdict = null) {
  if (!t.worktree || t.merged) return null;
  const f = path.join(t.worktree, '.maat', 'studio', 'test-fix.json');
  const save = st => { try { if (st) S.writeMeta(f, JSON.stringify(st)); else S.removeMeta(f); } catch (e) { out.appendLine(e.message); } };
  // spento: nessun conto rimasto a metà sulla scheda, e alla riaccensione si parte da 1
  if (!vscode.workspace.getConfiguration('maatStudio').get('autoFixTests', true)) { if (fs.existsSync(f)) save(null); return null; }
  // la task è al lavoro (corsa lanciata a mano mentre Claude corregge), o aspetta una tua risposta (domande, un
  // permesso): nessun giro, il solito avviso. In Maat Assurance i test ripartono solo da soli (autoTests): spenti, il
  // ciclo non potrebbe continuare.
  const native = !!(t.status && t.status.native);
  if (t.st === 'run' || t.ask || (t.st === 'you' && !native)) return null;
  if (!native && (t.testSkip || !vscode.workspace.getConfiguration('maatStudio').get('autoTests', true))) return null;
  const bad = results.filter(x => !x.r.ok);
  const first = bad[0] || results[0];
  // incerto perché con la task passano meno test (forse ne ha tolti o saltati): chiedere a Claude di correggere i rossi
  // non serve (sono gli stessi del ramo). Stop col motivo, senza giri.
  if (bad.length && verdict && verdict.kind === 'uncertain' && verdict.removed) {
    const into = verdict.into || t.base;
    await S.logEvent(p.repo, { type: 'testfix', task: t.id, title: t.title, ...LE('Correzione automatica dei test non avviata: {0}', LK('con la task passano meno test che su {0}', into)) });
    vscode.window.showWarningMessage(L('«{0}»: gli stessi test rossi ci sono anche su {1}, ma con la task ne passano meno ({2}): forse ne ha tolti o saltati. Non la unisco da sola e non chiedo correzioni a Claude: guarda tu.', t.title, into, (verdict.why || []).join(' · ')), B_OUT, B_FIX).then(onRed);
    return 'stop';
  }
  // stesso worktree per tutte le suite: l'impronta del codice è una sola, qualunque sia il numero di suite
  const tree = results.map(x => x.tree).find(Boolean) || '';
  const prev = S.readJson(f, null);
  const nx = FX.nextTestFix(prev, { ok: !bad.length, tree, names: bad.length ? FX.failedTestNames(first.r.tail) : [] });
  save(nx.state);
  if (nx.action === 'fix') {
    // tipo proprio: il conto ↺ del flusso (eventi «fix») resta uno per correzione chiesta
    await S.logEvent(p.repo, { type: 'testfix', task: t.id, title: t.title, ...LE('Test rossi: correzione automatica, giro {0} di {1}', nx.state.n, FX.TEST_FIX_MAX) });
    // consegna non riuscita (sessione non ripartita, scelta annullata): il giro non conta e torna l'avviso di sempre
    let sent = false;
    try { sent = await fixInTask(p, t, first.r, { auto: nx.state.n, verdict }); } finally { if (!sent) save(prev); }
    if (!sent) return null;
    return 'fix';
  }
  // una task nativa non torna «fatta» da sola: verdi dopo i giri, la si segna fatta (poi l'unione)
  if (nx.action === 'green') { markNativeDone(p, t, 'Test verdi dopo la correzione automatica'); post({ type: 'toast', text: L('Test verdi dopo {0} giri di correzione', nx.state.n) }); return 'green'; }
  // Claude non ha cambiato il codice (STUDIO-01): non prova che il guasto venga da fuori. I rossi già presenti sul ramo
  // di unione non arrivano qui (finishTests li riconosce prima, con la prova di riferimento): questi falliscono solo
  // con la task, o non si sono potuti confrontare. Stop motivato, niente unione da sola.
  if (nx.action === 'stopSame') {
    const into = (verdict && verdict.into) || t.base;
    // worse c'è solo senza nomi nuovi (attribution.js): nessun controllo sul testo, che è nella lingua del momento (E12)
    const why = verdict && verdict.kind === 'new' && verdict.worse
      ? byEng(t, L('«{0}»: Claude non ha cambiato il codice, e con la task la suite va peggio che su {1}: {2}. Non la unisco da sola: guarda tu.', t.title, into, verdict.fresh.slice(0, 5).join(', ')))
      : verdict && verdict.kind === 'new'
      ? byEng(t, L('«{0}»: Claude non ha cambiato il codice, ma questi test falliscono solo con la task (su {1} passano): {2}. Non la unisco da sola: guarda tu.', t.title, into, verdict.fresh.slice(0, 5).join(', ')))
      : byEng(t, L('«{0}»: Claude non ha cambiato il codice e non ho potuto confrontare i test rossi con {1}. Non la unisco da sola: guarda tu.', t.title, into));
    await S.logEvent(p.repo, { type: 'testfix', task: t.id, title: t.title, ...LE('Correzione automatica dei test fermata: {0}', LK('Claude non ha cambiato il codice, test rossi non presenti su {0}', into)) });
    vscode.window.showWarningMessage(why, B_OUT, B_FIX).then(onRed);
    await refresh();
    return 'stop';
  }
  if (nx.action === 'stopMax') {
    const why = L('Test ancora rossi dopo {0} giri di correzione automatica per «{1}»: guarda tu.', FX.TEST_FIX_MAX, t.title);
    await S.logEvent(p.repo, { type: 'testfix', task: t.id, title: t.title, ...LE('Correzione automatica dei test fermata: {0}', LK('troppi giri')) });
    vscode.window.showWarningMessage(why, B_OUT, B_FIX).then(onRed);
    await refresh();
    return 'stop';
  }
  return null;
}

// Dopo la corsa di tutti i test: l'avviso se sono rossi, «Test verdi» altrimenti (quiet: già detto dai test mirati).
async function finishTests(p, t, results, { auto = false, multi = false, quiet = false, partial = false } = {}) {
  const bad = results.filter(x => !x.r.ok);
  const B_OUT = L('Mostra l\'uscita'), B_FIX = byEng(t, L('Chiedi a Claude di correggere'));
  const onRed = async b => {
    if (b === B_OUT) out.show(true);
    if (b === B_FIX) return fixFromNotice(p, t, bad[0].r);
  };
  const redMsg = multi ? L('Test rossi per «{0}»: {1}.', t.title, bad.map(x => x.s.name).join(', ')) : L('Test rossi per «{0}».', t.title);
  // i test partiti da soli avvisano come notifica (tipo «test rossi», una volta per codice provato); quelli chiesti da te
  // rispondono sempre
  // di chi sono i rossi (STUDIO-01), sulla corsa di tutte le suite e a task ferma (fatta, o nativa che aspetta te):
  // gli stessi test rossi anche sul ramo di unione, senza la task ⇒ non sono suoi, nessun giro e si prosegue
  let verdict = null;
  if (!partial && t.worktree && !t.merged) {
    if (!bad.length) { try { S.removeMeta(verdictFile(t)); } catch { /* non c'era */ } }
    else if (hasTests(p) && t.st !== 'run' && !t.ask) verdict = await attributeRed(p, t, results.map(x => ({ name: x.s.name, ok: !!x.r.ok, tail: String(x.r.tail || ''), code: x.r.code, at: x.r.at, ...S.countsOf(x.r), ...(Array.isArray(x.r.names) && x.r.namesFull ? { names: x.r.ok ? [] : x.r.names, namesFull: true } : {}), // D7, D10: numeri e nomi di tutta l'uscita, come per il riferimento
       ...(x.r.sigs && typeof x.r.sigs === 'object' ? { sigs: x.r.sigs, sigsFull: !!x.r.sigsFull } : {}), // MAAT-01: e le firme dei fallimenti
       ...(x.r.timedOut ? { timedOut: true } : {}), ...(x.r.truncated ? { truncated: true } : {}) })), results.map(x => x.tree).find(Boolean) || null);
  }
  if (verdict && verdict.kind === 'preexisting') {
    try { S.removeMeta(path.join(t.worktree, '.maat', 'studio', 'test-fix.json')); } catch { /* non c'era */ }
    markNativeDone(p, t, `Test rossi già presenti in ${verdict.into}`);
    post({ type: 'toast', text: L('«{0}»: gli stessi test falliscono anche su {1} senza la task. Non sono suoi: si prosegue.', t.title, verdict.into), ms: 7000 });
    await refresh();
    setTimeout(() => autoMerge(p.repo, t.id).catch(showError), 0);
    return false;
  }
  const looped = partial ? null : await autoFixTests(p, t, results, onRed, B_OUT, B_FIX, verdict);
  if (looped === 'fix' || looped === 'stop') return false;
  if (looped === 'green') quiet = true; // «verdi dopo N giri» già detto: un secondo avviso lo coprirebbe
  if (bad.length && auto) notify('testsRed', `tests|${t.id}|${results.map(x => x.tree || '').join(',')}`, 'warn', redMsg, [B_OUT, B_FIX], onRed);
  else if (bad.length) vscode.window.showWarningMessage(redMsg, B_OUT, B_FIX).then(onRed);
  else if (!quiet) post({ type: 'toast', text: L('Test verdi') });
  await refresh();
  // verdi, partiti da soli (task appena fatta, giro di correzione): si prosegue verso l'unione senza aspettarti
  if (!bad.length && auto && !partial) setTimeout(() => autoMerge(p.repo, t.id).catch(showError), 0);
  return !bad.length;
}

async function setPreview(p, t) {
  // proposto: quello della task, l'ultimo usato nel progetto, oppure quello riconosciuto dai file (lib/preview-detect.js)
  const s0 = await S.loadSettings(p.repo);
  const guess = (t.preview || s0.previewUrl) ? null : PV.guess(t.worktree && fs.existsSync(t.worktree) ? t.worktree : p.repo);
  const url = await vscode.window.showInputBox({ title: L('Anteprima di «{0}»', t.title), prompt: guess ? L('Indirizzo dell\'app avviata nel worktree della task · riconosciuto: {0}', guess.why) : L('Indirizzo dell\'app avviata nel worktree della task'), value: t.preview || s0.previewUrl || (guess && guess.url) || 'http://localhost:5173', validateInput: v => /^https?:\/\/\S+$/.test(v) ? null : L('Un indirizzo che inizia con http:// o https://') });
  if (url === undefined) return;
  if (s0.previewUrl !== url) { const s = await S.loadSettings(p.repo); s.previewUrl = url; await S.saveSettings(p.repo, s); }
  const reg = await M.loadRegistry(p.repo);
  const r = reg.tasks.find(x => x.id === t.id); if (r) { r.preview = url; await M.saveRegistry(p.repo, reg); }
  await refresh();
}

async function pickDiff(t) {
  const files = t.files.filter(f => !f.planned);
  if (!files.length) { vscode.window.showInformationMessage(L('Ancora nessun file cambiato.')); return; }
  if (files.length === 1) return openDiff(t, files[0].file);
  const pick = await vscode.window.showQuickPick(files.map(f => ({ label: f.file, description: `${{ M: L('modificato'), A: L('aggiunto'), D: L('cancellato') }[f.status] || ''}${f.add != null ? `  +${f.add} −${f.del || 0}` : ''}` })), { title: L('Differenze di «{0}» rispetto a {1}', t.title, t.base) });
  if (pick) return openDiff(t, pick.label);
}

async function openDiff(t, file) {
  const left = vscode.Uri.from({ scheme: BASE_SCHEME, path: '/' + file, query: JSON.stringify({ wt: t.worktree, base: t.base }) });
  const right = vscode.Uri.file(path.join(t.worktree, file));
  return vscode.commands.executeCommand('vscode.diff', left, right, `${file} · ${t.base} ↔ «${t.title}»`);
}

class BaseContent {
  async provideTextDocumentContent(uri) {
    let q; try { q = JSON.parse(uri.query); } catch { return ''; }
    if (!q || q.empty) return ''; // il lato di un confronto dove il file non c'è
    const file = uri.path.replace(/^\//, '');
    // un indirizzo maat-base: può arrivare anche da fuori (un link, un'altra estensione): solo le cartelle delle task e
    // dei progetti di Maat Studio, e nessun valore che git leggerebbe come un'opzione (--output=… scriverebbe file)
    const known = model.projects.some(p => path.normalize(p.repo) === path.normalize(String(q.wt || '')) || p.tasks.some(t => t.worktree && path.normalize(t.worktree) === path.normalize(String(q.wt || ''))));
    if (!known || typeof q.base !== 'string' || !q.base || q.base.startsWith('-') || file.startsWith('-')) return '';
    const mb = await G.git(q.wt, ['merge-base', 'HEAD', q.base], { allowFail: true });
    const rev = mb.code === 0 ? mb.stdout.trim() : q.base;
    const r = await G.git(q.wt, ['show', `${rev}:${file}`], { allowFail: true });
    return r.code === 0 ? r.stdout : '';
  }
}

// ---------- revisione: commenti per l'agente e descrizione della PR ----------
// La task a cui appartiene un file aperto: nel suo worktree, o il lato «partenza» di un confronto. { p, t, file, side } o null.
function taskOfUri(uri) {
  if (!uri) return null;
  const tasks = model.projects.flatMap(p => (p.tasks || []).filter(t => t.worktree && t.st !== 'merged').map(t => ({ p, t })));
  if (uri.scheme === BASE_SCHEME) {
    let q = {}; try { q = JSON.parse(uri.query); } catch { return null; }
    const hit = tasks.find(x => path.normalize(x.t.worktree) === path.normalize(String(q.wt || '')));
    return hit ? { ...hit, file: uri.path.replace(/^\//, ''), side: 'base' } : null;
  }
  if (uri.scheme !== 'file' || !uri.fsPath) return null;
  let best = null;
  for (const x of tasks) {
    const rel = path.relative(x.t.worktree, uri.fsPath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const file = rel.split(path.sep).join('/');
    if (file.startsWith('.maat/')) continue;
    if (!best || x.t.worktree.length > best.t.worktree.length) best = { ...x, file, side: 'work' };
  }
  return best;
}
// «Commenta per l'agente» compare nel menu dell'editor solo sui file delle task.
function reviewContext() {
  const ed = vscode.window.activeTextEditor;
  vscode.commands.executeCommand('setContext', 'maatStudio.taskFile', !!(ed && taskOfUri(ed.document.uri)));
}
async function reviewComment() {
  const ed = vscode.window.activeTextEditor;
  const hit = ed && taskOfUri(ed.document.uri);
  if (!hit) { vscode.window.showInformationMessage(L('Apri un file di una task (o il suo confronto) e seleziona le righe da commentare.')); return; }
  const sel = ed.selection || { start: { line: 0 }, end: { line: 0, character: 0 } };
  const start = sel.start.line, end = Math.max(start, sel.end.line - (sel.end.line > start && sel.end.character === 0 ? 1 : 0));
  const code = ed.document.getText().split(/\r?\n/).slice(start, end + 1).join('\n');
  const at = `${hit.file}:${start + 1}${end > start ? `-${end + 1}` : ''}`;
  const text = await vscode.window.showInputBox({ title: L('Commento per l\'agente di «{0}»', hit.t.title), prompt: L('{0}: cosa va cambiato e perché. Si accumula con gli altri: li invii tutti insieme dal pannello.', at), placeHolder: L('Per esempio: qui manca il controllo del valore vuoto') });
  if (!text || !text.trim()) return;
  await RV.addComment(hit.p.repo, hit.t.id, { file: hit.file, line: start + 1, endLine: end + 1, side: hit.side, text, code });
  await refresh();
  const n = (await RV.comments(hit.p.repo, hit.t.id)).filter(c => !c.sent).length;
  const b = await vscode.window.showInformationMessage(n === 1 ? L('Commento aggiunto a «{0}». Invialo all\'agente dal pannello, scheda File.', hit.t.title) : L('Commento aggiunto a «{0}»: {1} da inviare. Inviali all\'agente dal pannello, scheda File.', hit.t.title, n), L('Apri'));
  if (b) openPanel({ project: hit.p.repo, task: hit.t.id, view: 'flow', tab: 'files' });
}
// Nessuna conversazione di Claude Code per la task. I segni, dal più certo: l'id della sessione (registrato quando il
// terminale si apre: un avvio annullato non lo lascia), session.json (lo scrive l'aggancio d'avvio con il percorso vero
// del trascritto, anche se Claude Code usa un'altra cartella di configurazione), un trascritto nella cartella delle
// sessioni del worktree. Se quella cartella non c'è (installazione pulita: Claude Code non è mai partito su questo
// computer con questa configurazione) non c'è nessun trascritto da cercare: prima si rinunciava a giudicare e la
// ripresa provava una conversazione inesistente. Limite: una conversazione aperta a mano, senza gli agganci, con una
// CLAUDE_CONFIG_DIR che VS Code non vede: la task riparte dalla sua richiesta (il lavoro nel worktree resta).
const startedHook = wt => fs.existsSync(path.join(wt, '.maat', 'studio', 'session.json'));
function claudeNeverStarted(t) {
  // solo task nate da 0.18.0 (l'id della sessione si scrive al primo avvio riuscito): una task più vecchia senza id
  // non è «mai partita», e ripartire da capo rieseguirebbe la richiesta sul lavoro già fatto
  if (t.sessionId || !t.worktree || !t.sessionTracked) return false;
  if (startedHook(t.worktree)) return false;
  const root = SE.projectsRoot();
  if (!fs.existsSync(root)) return true;
  const dirs = [path.join(root, SE.encodeCwd(t.worktree)), SE.sessionDir(t.worktree)].filter(Boolean);
  return !dirs.some(d => { try { return fs.readdirSync(d).some(f => f.endsWith('.jsonl')); } catch { return false; } });
}
// La sessione di Claude Code non c'è più (trascritto cancellato, sessione mai partita): riprenderla fallirebbe nel
// terminale, dopo. Senza la cartella delle sessioni nessun trascritto è lì; per le task conta anche il trascritto
// indicato dall'aggancio d'avvio (claudeSessionGone), per le bozze si chiede prima di ripartire.
function transcriptMissing(cwd, sid) {
  if (!sid || !cwd) return false;
  const root = SE.projectsRoot();
  if (!fs.existsSync(root)) return true;
  const dirs = [path.join(root, SE.encodeCwd(cwd)), SE.sessionDir(cwd)].filter(Boolean);
  return !dirs.some(d => fs.existsSync(path.join(d, `${sid}.jsonl`)));
}
function claudeSessionGone(t) {
  if (!t.sessionId || !t.worktree) return false;
  if (!transcriptMissing(t.worktree, t.sessionId)) return false;
  try {
    const h = JSON.parse(fs.readFileSync(path.join(t.worktree, '.maat', 'studio', 'session.json'), 'utf8'));
    if (h && typeof h.transcript_path === 'string' && path.basename(h.transcript_path, '.jsonl') === t.sessionId && fs.existsSync(h.transcript_path)) return false;
  } catch { /* nessun aggancio */ }
  return true;
}
// Consegna una riga all'agente della task: nel suo terminale se è aperto, altrimenti riaprendo la sua sessione (Claude
// Code con il suo id, Codex con la sua sessione certa o quella scelta) con la riga come primo messaggio.
// Risolve con 'terminal' | 'resume' quando la riga è arrivata al terminale; null se non è partita: scelta annullata,
// «Nuova sessione» (che la riga non la riceve), motore non pronto, sessione non trovata. Errori: rifiuta.
// auto (MAAT-03): una richiesta partita da sola (giro di correzione dei test; anche ogni richiesta fatta mentre l'unione
// automatica valuta la task: conflitti, incompatibilità). Il punto del turno si ritenta senza finestre modali; se non
// c'è, la riga non parte: avviso non modale con «Riprova» / «Continua senza punto» (holdForCheckpoint), null, e
// cpHeld dice il motivo a chi chiama. after: che cosa fare se la riga arriva più tardi da quei pulsanti.
// noCp: «Continua senza punto», la scelta esplicita: nessun punto.
// MAAT-03: auto lo dice solo chi chiama (il giro di correzione, le richieste dell'unione automatica): un messaggio tuo
// (risposta, «say», commenti, conflitto chiesto a mano) mentre l'unione automatica valuta la stessa task resta tuo, con
// la sua domanda se il punto non si salva (prima ogni consegna durante l'unione automatica valeva come automatica).
function deliverToAgent(t, line, { answers = false, auto = false, noCp = false, after = null } = {}) {
  auto = !noCp && auto;
  cpHeld.delete(t.id);
  return new Promise((resolve, reject) => {
    let over = false;
    const end = (v, e) => { if (over) return; over = true; if (e) reject(e); else resolve(v); };
    (async () => {
      if (alive(t.id)) {
        if (noCp) out.appendLine(L('«{0}»: turno senza punto di ripristino, per tua scelta.', t.title));
        else {
          const cp = await TLH.checkpointBefore(t, 'say', line, auto ? { auto: true } : {});
          if (cp === false) { end(null); return; } // il punto del turno, prima dell'invio; «Annulla»: non parte
          if (cp && cp.outcome === 'failed') { holdForCheckpoint(t, line, cp.error, { after }); end(null); return; }
        }
        const term = alive(t.id);
        if (!term) { end(null); return; } // chiuso nel frattempo
        // si vede, ma la tastiera resta dov'è (l'invio arriva secondi dopo il clic, dopo il punto di ripristino)
        term.show(true); sayLine(term, line); TLH.noteSent(t, line); watchDelivery(t.id, t.worktree, t.title, t.engine || currentEngine()); end('terminal');
        return;
      }
      if ((t.engine || 'claude') === 'claude' && claudeSessionGone(t)) {
        const B_NEW = L('Nuova sessione');
        Promise.resolve(vscode.window.showWarningMessage(answers ? L('La sessione di Claude Code di «{0}» non si trova più: le risposte restano nel modulo. Avvia una nuova sessione, poi inviale di nuovo.', t.title) : L('La sessione di Claude Code di «{0}» non si trova più: i commenti restano da inviare. Avvia una nuova sessione, poi inviali di nuovo.', t.title), B_NEW))
          .then(b => (b === B_NEW ? launchClaude(t) : null)).catch(e => out.appendLine(e.message));
        end(null);
        return;
      }
      if (t.engine === 'codex' && t.worktree && CX.sessionGone(CX.taskStore(t.worktree))) {
        const B_NEW = L('Nuova sessione'), B_PICK = L('Scegli la sessione');
        Promise.resolve(vscode.window.showWarningMessage(answers ? L('La sessione di Codex di «{0}» non si trova più: le risposte restano nel modulo. Avvia una nuova sessione o scegline una, poi inviale di nuovo.', t.title) : L('La sessione di Codex di «{0}» non si trova più: i commenti restano da inviare. Avvia una nuova sessione o scegline una, poi inviali di nuovo.', t.title), B_NEW, B_PICK))
          .then(b => (b === B_NEW ? launchClaude(t) : b === B_PICK ? chooseCodexSession(`«${t.title}»`, t.worktree, { store: CX.taskStore(t.worktree) }, { resume: () => launchClaude(t, { resume: true }), fresh: () => launchClaude(t) }) : null))
          .catch(e => out.appendLine(e.message));
        end(null);
        return;
      }
      await launchClaude(t, { resume: true, say: line, cpAuto: auto, noCp, settle: x => {
        // ripresa non fatta perché il punto non c'è (launchClaudeNow l'ha segnato in cpHeld): l'avviso con i pulsanti
        if (!x && auto && cpHeld.has(t.id)) holdForCheckpoint(t, line, cpHeld.get(t.id).error, { after });
        end(x ? 'resume' : null);
      } });
    })().catch(e => end(null, e));
  });
}
// «Chiedi a Claude di risolvere» i conflitti con il ramo: nel terminale aperto o riprendendo la sessione; non arrivato
// (sessione sparita, scelta annullata, punto non salvato) lo si dice. auto: la chiede l'unione automatica (MAAT-03).
async function askResolve(t, { auto = false } = {}) {
  const text = `Porta dentro questo ramo le modifiche di ${t.base} (git merge ${t.base}), risolvi i conflitti tenendo il comportamento di entrambe le parti, poi rifai i test.`;
  if (!await deliverToAgent(t, text, auto ? { auto: true } : {})) throw new A.UserError(cpHeld.has(t.id) ? L('richiesta non inviata all\'agente: il punto di ripristino non si è salvato.') : byEng(t, L('Il terminale di Claude è chiuso: riprendi la task, poi riprova.')));
}
// Tutti i commenti da inviare in un messaggio solo: il testo completo va in un file del worktree, nel terminale una riga
// che lo indica (come per le risposte alle domande). Presi «in consegna» in un colpo (un secondo clic o un'altra
// finestra non li rimanda), segnati consegnati solo quando la riga è arrivata al terminale; altrimenti tornano da inviare.
async function reviewSend(p, t) {
  if (!t.worktree) throw new A.UserError(L('La task non ha più il suo worktree: non c\'è un agente a cui mandare i commenti.'));
  await SRH.realign(p, t).catch(e => out.appendLine(e.message)); // i rilievi del revisore sulle righe di adesso
  const { token, list } = await RV.claim(p.repo, t.id);
  if (!list.length) { post({ type: 'toast', text: L('Nessun commento da inviare') }); return refresh(); }
  let rel = null, how = null;
  const stop = RV.hold(p.repo, t.id, token); // «in consegna» finché l'invio è aperto (anche una scelta lunga)
  try {
    rel = RV.writeMessage(t.worktree, RV.compose(list, { title: t.title, base: t.base }));
    how = await deliverToAgent(t, RV.sendLine(list.length, rel));
  } catch (e) { how = null; await RV.release(p.repo, t.id, token); dropMessage(t, rel); throw e; } finally { stop(); }
  if (!how) {
    await RV.release(p.repo, t.id, token);
    dropMessage(t, rel);
    post({ type: 'toast', text: L('Commenti non inviati: restano da inviare.') });
    return refresh();
  }
  if (!(await RV.confirm(p.repo, t.id, token, { how }))) {
    // la riga è arrivata, ma i commenti li aveva già presi un altro invio: non si dice «consegnati» da qui
    post({ type: 'toast', text: L('La riga è arrivata all\'agente, ma i commenti li aveva già presi un altro invio: controlla che non li riceva due volte.'), ms: 9000 });
    return refresh();
  }
  backToWork(t, 'Al lavoro sui commenti di revisione');
  await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, ...LE('Commenti di revisione consegnati al terminale dell\'agente: {0}', list.length) });
  post({ type: 'toast', text: list.length === 1 ? L('Commento consegnato al terminale dell\'agente') : L('{0} commenti consegnati al terminale dell\'agente', list.length) });
  return refresh();
}
// Il file di un messaggio che non è partito: non serve, e non deve sembrare consegnato.
function dropMessage(t, rel) { if (rel) { try { S.removeMeta(path.join(t.worktree, ...rel.split('/'))); } catch { /* già tolto, o non sicuro: non si segue */ } } }
// La descrizione della PR in un documento markdown senza nome, con «Copia» per gli appunti. Niente invii a GitHub.
async function prDescription(p, t) {
  const md = RV.prDescription(t, p);
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: md });
  await vscode.window.showTextDocument(doc, { preview: false });
  const b = await vscode.window.showInformationMessage(L('Descrizione della PR di «{0}» pronta.', t.title), L('Copia'));
  if (b) { await vscode.env.clipboard.writeText(md); post({ type: 'toast', text: L('Descrizione copiata negli appunti') }); }
}

async function doMerge(p, t, extra = '', into = null) {
  // in quale ramo: proposto quello da cui la task è partita
  if (!into) {
    into = await pickBranch(p.repo, { title: L('In quale ramo unisco «{0}»?', t.title), placeHolder: L('Proposto: il ramo da cui la task è partita ({0})', t.base), first: t.base, hints: { [t.base]: L('la task è partita da qui') } });
    if (!into) return;
  }
  const c = await A.mergeCheck(p.repo, t.id, { into });
  if (c.problems.length) {
    const choice = c.conflicts.length
      ? await vscode.window.showWarningMessage(L('Non posso unire «{0}»: {1}', t.title, c.problems.join(' ')), { modal: true }, byEng(t, L('Chiedi a Claude di risolvere')))
      : await vscode.window.showWarningMessage(L('Non posso unire «{0}»: {1}', t.title, c.problems.join(' ')), { modal: true }, ...(c.scm ? [L('Controllo del codice sorgente')] : []));
    // modifiche da salvare nella cartella principale: un'uscita, il Controllo del codice sorgente
    if (choice && c.conflicts.length) await onMessage({ type: 'action', action: 'askResolve', project: p.repo, id: t.id });
    else if (choice) await vscode.commands.executeCommand('workbench.view.scm').then(undefined, () => {});
    return;
  }
  // commit che la task non ha fatto (un merge di un altro ramo dentro la sua cartella): unendo finirebbero nel ramo principale
  const foreign = t.branch && into ? await G.foreignCommits(p.repo, into, t.branch).catch(() => null) : 0;
  // la punta del ramo vista quando hai confermato: con commit estranei accettati, la conferma vale solo per quelli
  const tip0 = t.branch && foreign ? await G.revParse(p.repo, `refs/heads/${t.branch}`).catch(() => null) : null;
  // verifica non riuscita (git non ha risposto): non vale «nessun commit estraneo», lo si dice e decidi tu
  if (foreign == null) {
    const B_GO = L('Unisci comunque');
    const b = await vscode.window.showWarningMessage(L('Non sono riuscito a verificare se «{0}» porterebbe in «{1}» commit che non ha fatto lei.', t.title, into), { modal: true, detail: L('Git non ha risposto alla verifica. Puoi riprovare tra poco, oppure unire lo stesso se sai che il ramo della task contiene solo i suoi commit.') }, B_GO);
    if (b !== B_GO) return;
  }
  if (foreign > 0) {
    const B_GO = L('Unisci comunque');
    const b = await vscode.window.showWarningMessage(L('«{0}» porterebbe in «{1}» anche {2} commit che non ha fatto lei.', t.title, into, foreign), { modal: true, detail: L('Sono commit di altri rami, per esempio un merge fatto dall\'agente nella cartella della task. Se lavori su un altro ramo, sceglilo come ramo principale (scheda Git della Panoramica): la task si unirà lì e conterà solo i suoi cambi.') }, B_GO);
    if (b !== B_GO) return;
  }
  const n = t.files.filter(f => !f.planned).length;
  const last = t.lastTest;
  // l'esito dei test vale solo per il codice provato: scaduto o mai avuto ⇒ si propone di rifarli prima di unire
  if (hasTests(p) && t.worktree && t.testState !== 'fresh') {
    const todo = (t.suites || []).filter(x => x.enabled && !x.onDemand && x.state !== 'fresh').map(x => x.name);
    const cause = ((t.suites || []).find(x => x.enabled && !x.onDemand && x.state === 'stale') || {}).why;
    const why = S.requiredSuites(p.testSuites).length > 1 ? L('suite da eseguire o da rifare su questo codice: {0}.', todo.join(', ')) + (cause === 'config' ? ' ' + L('(il comando di una suite è cambiato dopo gli ultimi test)') : cause === 'source' ? ' ' + L('(durante i test sono cambiati dei file del sorgente)') : '')
      : t.testState === 'stale' && last && cause === 'config' ? L('il comando dei test è cambiato dopo gli ultimi test: quell\'esito non vale più.')
      : t.testState === 'stale' && last && cause === 'source' ? L('durante gli ultimi test sono cambiati dei file del sorgente: quell\'esito non vale, vanno rifatti.')
      : t.testState === 'stale' && last ? L('il codice è cambiato dopo gli ultimi test ({0}, {1}): quell\'esito non vale più.', last.ok ? L('verdi') : L('rossi'), new Date(last.at).toLocaleTimeString()) : L('i test non sono mai stati eseguiti su questo codice.');
    const B_RUN = L('Esegui i test');
    const pick = await vscode.window.showWarningMessage(L('Prima di unire «{0}»: {1}', t.title, why), { modal: true, detail: L('Li eseguo adesso nella cartella della task ({0}); se sono verdi, proseguo con l\'unione.', testsText(p)) }, B_RUN, L('Unisci senza test'));
    if (!pick) return;
    if (pick === B_RUN) {
      if (!(await runTests(p, t))) return;
      const f = findTask(p.repo, t.id);
      if (!f.t || f.t.testState !== 'fresh') { vscode.window.showWarningMessage(L('Durante i test il codice di «{0}» è cambiato: rieseguili prima di unire.', t.title)); return; }
      return doMerge(f.p, f.t, extra, into);
    }
  }
  const tests = last && t.testState === 'fresh' ? (last.ok ? L('Test verdi su questo codice ({0}). ', new Date(last.at).toLocaleTimeString()) : testsNotTask(t) ? L('Test rossi, ma non per questa task: gli stessi falliscono anche su {0} senza di lei. ', into || t.base) : L('ATTENZIONE: i test di questo codice sono rossi. ')) : last ? L('Test non rifatti dopo le ultime modifiche. ') : '';
  // rischio delle modifiche (lib/risk.js) e chi litigherà con questa task dopo l'unione (lib/conflicts.js)
  const riskLine = RK.summaryLine(t.risk || RK.assess(t.files));
  const rivals = ((p.conflicts && p.conflicts.pairs) || []).filter(x => x.state === 'conflict' && (x.a === t.id || x.b === t.id)).map(x => (p.tasks.find(o => o.id === (x.a === t.id ? x.b : x.a)) || {}).title).filter(Boolean);
  const foreLine = [riskLine, rivals.length ? L('Dopo questa unione dovranno sistemare dei conflitti: {0}.', rivals.map(s => `«${s}»`).join(', ')) : ''].filter(Boolean).join('\n');
  const ok = await vscode.window.showWarningMessage(
    L('Unire «{0}» in {1}?', t.title, c.base),
    { modal: true, detail: L('{0} file, +{1} −{2} righe. ', n, t.adds || 0, t.dels || 0) + ((t.outOfPlan || []).length ? L('Fuori dal piano: {0}. ', t.outOfPlan.join(', ')) : '') + tests + (c.dirty ? L('Le modifiche della task vengono prima salvate in un commit sul suo ramo. ') : '') + (c.where === 'aside' ? L('Poi: unione di {0} in «{1}» in una cartella temporanea — «{1}» non è aperto nella cartella principale, che non tocco. La simulazione dice che è pulita.', t.branch, c.base) : L('Poi: git merge --no-ff {0} nella cartella principale (ramo «{1}»). La simulazione dice che è pulita.', t.branch, c.base) + (c.mainDirty ? ' ' + L('Le tue modifiche non salvate nella cartella principale restano dove sono: non toccano i file della task.') : '')) + (foreLine ? `\n\n${foreLine}` : '') + (extra ? `\n\n${extra}` : '') },
    L('Unisci'));
  if (!ok) return;
  // l'unione si fida di un esito «di questo codice»: lo si riverifica sotto i lucchetti dell'unione, subito prima di
  // unire (codice e suite possono essere cambiati, anche mentre la conferma era aperta)
  // MAAT-05: anche i commit estranei si riverificano lì: quello che hai accettato vale per i commit di allora, non per
  // altri arrivati mentre la conferma era aperta (né per una verifica che adesso non riesce)
  const check = async () => {
    if (hasTests(p) && t.worktree && t.testState === 'fresh' && !(await testsStillFresh(p, t))) return L('Non unisco «{0}»: dopo gli ultimi test il codice o le suite sono cambiati, quell\'esito non vale più. Rifai i test.', t.title);
    if (!t.branch) return null;
    const f2 = await G.foreignCommits(p.repo, into, t.branch).catch(() => null);
    if (f2 == null && foreign != null) return L('Non unisco «{0}»: non sono riuscito a riverificare i commit che non ha fatto lei (git non ha risposto). Riprova tra poco.', t.title);
    if (foreign && f2 && tip0 && (await G.revParse(p.repo, `refs/heads/${t.branch}`).catch(() => null)) !== tip0) return L('Non unisco «{0}»: mentre confermavi il suo ramo è cambiato, e i commit che non ha fatto lei potrebbero non essere quelli che hai visto. Riprova per vederli.', t.title);
    if (f2 != null && f2 > (foreign || 0)) return L('Non unisco «{0}»: mentre confermavi sono arrivati nel suo ramo commit che non ha fatto lei ({1}). Riprova per vederli.', t.title, f2);
    return null;
  };
  let r;
  try { r = await busy(L('Unisco…'), () => A.mergeTask(p.repo, t.id, check, { into })); } catch (e) {
    if (!e.stale) throw e;
    vscode.window.showWarningMessage(e.message);
    await refresh();
    return;
  }
  // unita con i test verdi su questo codice: una piccola festa nel pannello (maatStudio.celebrate)
  if (last && last.ok && t.testState === 'fresh') celebrate([t]);
  // unione confermata da te: il commit unito va su DEV da solo solo se i test lo coprono (verdi, rossi già presenti sul
  // ramo, o test non configurati/saltati); dopo l'avviso «test rossi» DEV non parte da solo
  const covered = !hasTests(p) || t.testSkip || (t.testState === 'fresh' && t.lastTest && (t.lastTest.ok || testsNotTask(t)));
  // MAAT-02: con i test, il commit unito deve avere il contenuto provato (il ramo può essere andato avanti dopo i test
  // della task): altrimenti le suite si rifanno sul commit unito prima di DEV (deployAfterManual)
  if (covered && hasTests(p) && !t.testSkip) deployAfterManual(p, [{ ...t, base: r.base }], r.commit, r.before, await testedTrees(p, t, r.before)).catch(showError);
  else {
    if (covered) validateHead(p.repo, r.commit);
    afterMergeDeploy(p.repo, [{ ...t, base: r.base }]).catch(showError);
  }
  const term = terminals.get(t.id);
  const B_CLEAN = L('Togli worktree e ramo');
  // non si aspetta l'avviso (il pulsante «Unisci» resterebbe «in corso» finché non rispondi)
  Promise.resolve(vscode.window.showInformationMessage(L('«{0}» è unita in {1} ({2}).', t.title, r.base, r.commit.slice(0, 8)), B_CLEAN, L('Più tardi'))).then(async next => {
    if (next !== B_CLEAN) return;
    const tm = terminals.get(t.id) || term;
    if (tm) { tm.dispose(); terminals.delete(t.id); } // prima: su Windows un terminale aperto nella cartella ne impedisce la rimozione
    await busy(L('Tolgo il worktree…'), () => removeTaskUI(p.repo, t.id));
    await refresh();
  }).catch(showError);
}

// «Fatti consigliare»: una sessione di Claude, nella cartella principale, confronta le proposte in sola lettura
// e scrive il verdetto in .maat/studio/compare/<radice>.md, che il pannello mostra accanto alle schede.
async function compareAlts(p, t) {
  const root = t.altOf || t.id;
  const key = 'c:' + root;
  const old = alive(key);
  if (old) { old.show(); return; }
  if (!await maatGate(p.repo)) return;
  const group = p.tasks.filter(x => (x.altOf || x.id) === root && x.st !== 'merged' && x.worktree).sort((a, b) => a.created - b.created);
  if (group.length < 2) { vscode.window.showInformationMessage(L('Servono almeno due proposte ancora aperte da confrontare.')); return; }
  const f = S.compareFile(p.repo, root);
  S.removeMeta(f);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const all = p.tasks.filter(x => (x.altOf || x.id) === root).sort((a, b) => a.created - b.created);
  const items = group.map(x => ({ n: all.indexOf(x) + 1, branch: x.branch, worktree: x.worktree }));
  const title = t.title.replace(/ · proposta \d+$/, '');
  // Claude: gli agganci (sessione, attività, richieste nel terminale) in una cartella del confronto: il pannello mostra
  // il permesso di scrivere il verdetto come un riquadro con i pulsanti (lib/model.js compareLiveOf). Quelli di prima via.
  const hdir = S.compareHooksDir(p.repo, root);
  for (const n of ['session.json', 'activity.json', 'ask.json', 'ask-done.json', 'prompt.json']) { try { S.removeMeta(path.join(hdir, '.maat', 'studio', n)); } catch { /* non c'era */ } }
  let set = null;
  if (currentEngine() === 'claude') { try { set = nativeHooks({ native: false }).settings; } catch (e) { out.appendLine(L('Agganci per lo stato non scritti: {0}', e.message)); } }
  openTerminal(key, L('Maat · confronto · {0}', title), p.repo, [...(set ? ['--settings', set] : []), S.comparePrompt({ title, base: p.base, items, rel: S.compareRel(root) })], set ? { MAAT_STUDIO_WT: hdir } : {});
  await S.logEvent(p.repo, { type: 'compare', task: root, title, ...LE('Confronto di {0} proposte chiesto a Claude', items.length) });
  post({ type: 'toast', text: L('Claude confronta le proposte: il verdetto compare qui quando ha finito') });
  return refresh();
}

// Il motore della nuova proposta: con tutti e due pronti si sceglie (arg.engine dal pannello, o una lista); altrimenti
// quello in uso. undefined: scelta annullata.
async function altEngine(t, arg) {
  const want = arg && typeof arg === 'object' ? arg.engine : arg;
  const both = READY.claude === true && READY.codex === true;
  if (!both) return currentEngine();
  if (A.ENGINE_IDS.includes(want)) return want;
  const first = t.engine || currentEngine();
  const items = [first, first === 'claude' ? 'codex' : 'claude'].map(id => ({ label: engLabel(id), description: id === first ? L('come la prima proposta') : L('motore diverso: confronti anche i due motori'), id }));
  const pick = await vscode.window.showQuickPick(items, { title: L('Con quale motore la nuova proposta di «{0}»?', t.title.replace(/ · proposta \d+$/, '')), placeHolder: L('Le due proposte lavorano in parallelo; alla fine le confronti fianco a fianco') });
  return pick ? pick.id : undefined;
}

// «Confronta le due»: i file in cui due proposte differiscono fra loro, nella vista a più file di VS Code (o, dove non
// c'è, uno alla volta). Le cartelle si leggono come sono adesso, anche con le modifiche non ancora in un commit.
async function compareBoth(p, t, otherId) {
  const o = (p.tasks || []).find(x => x.id === otherId) || (p.tasks || []).find(x => (t.alts || []).includes(x.id) && x.worktree && x.st !== 'merged');
  if (!o || !(t.alts || []).includes(o.id)) throw new A.UserError(L('Non trovo l\'altra proposta da confrontare.'));
  if (!t.worktree || !o.worktree || !fs.existsSync(t.worktree) || !fs.existsSync(o.worktree)) throw new A.UserError(L('Una delle due proposte non ha più la sua cartella: non si possono confrontare.'));
  const [a, b] = AT.attemptNumber(p.tasks, t) <= AT.attemptNumber(p.tasks, o) ? [t, o] : [o, t];
  const na = AT.attemptNumber(p.tasks, a), nb = AT.attemptNumber(p.tasks, b);
  const files = AT.filesBetween(a, b);
  if (!files.length) { post({ type: 'toast', text: L('Nessuna differenza: le proposte {0} e {1} hanno gli stessi file', na, nb) }); return; }
  const side = (x, f, has) => has ? vscode.Uri.file(path.join(x.worktree, ...f.split('/'))) : vscode.Uri.from({ scheme: BASE_SCHEME, path: '/' + f, query: JSON.stringify({ empty: true }) });
  const title = L('Proposta {0} ↔ proposta {1} · {2}', na, nb, a.title.replace(/ · proposta \d+$/, ''));
  try {
    await vscode.commands.executeCommand('vscode.changes', title, files.map(f => [side(b, f.file, f.inB), side(a, f.file, f.inA), side(b, f.file, f.inB)]));
    return;
  } catch (e) { out.appendLine(L('Vista a più file non disponibile ({0}): un file alla volta.', e.message)); }
  const what = f => (!f.inA ? L('solo nella proposta {0}', nb) : !f.inB ? L('solo nella proposta {0}', na) : L('diverso'));
  const pick = files.length === 1 ? { f: files[0] } : await vscode.window.showQuickPick(files.map(f => ({ label: f.file, description: what(f), f })), { title });
  if (!pick) return;
  const f = pick.f;
  return vscode.commands.executeCommand('vscode.diff', side(a, f.file, f.inA), side(b, f.file, f.inB), `${f.file} · ${L('proposta {0} ↔ proposta {1}', na, nb)}`);
}

// Tieni una proposta: la unisce (con i soliti controlli), poi offre di scartare le altre della stessa richiesta.
async function keepAlt(p, t) {
  const rest = ((findProject(p.repo) || {}).tasks || []).filter(o => (t.alts || []).includes(o.id) && o.st !== 'merged');
  await doMerge(p, t, rest.length ? L('Proposta scelta. Le altre ({0}) per ora restano: dopo l\'unione ti chiedo se scartarle.', rest.map(o => `«${o.title}»`).join(', ')) : '');
  const x = (await M.loadRegistry(p.repo)).tasks.find(r => r.id === t.id);
  if (x && !x.merged) return refresh(); // annullata o non unibile
  await refresh();
  const others = ((findProject(p.repo) || {}).tasks || []).filter(o => (t.alts || []).includes(o.id) && o.st !== 'merged');
  if (!others.length) return;
  const ok = await vscode.window.showWarningMessage(others.length === 1 ? L('Scartare l\'altra proposta, «{0}»?', others[0].title) : L('Scartare le altre {0} proposte?', others.length),
    { modal: true, detail: `${others.map(o => L('· {0} (ramo {1})', o.title, o.branch)).join('\n')}\n\n${L('Worktree e rami vengono eliminati, con le loro modifiche.')}` }, L('Scarta'));
  if (!ok) return;
  for (const o of others) {
    const term = terminals.get(o.id);
    if (term) { term.dispose(); terminals.delete(o.id); }
    await busy(L('Scarto «{0}»…', o.title), () => removeTaskUI(p.repo, o.id, { force: true }));
  }
  return refresh({ simulate: true });
}

async function doRemove(p, t) {
  const merged = t.st === 'merged';
  // Una task non unita: «Annulla e cancella» in un passo solo, con l'elenco di cosa sparisce e la copia di sicurezza
  if (!merged && t.worktree) {
    const n = t.files.filter(f => !f.planned).length, unsaved = t.files.filter(f => f.uncommitted).length;
    const GO = L('Annulla e cancella');
    const ok = await vscode.window.showWarningMessage(L('Annullare la task «{0}» e cancellarla?', t.title), { modal: true, detail: [
      n ? L('Le sue modifiche ({0} file, +{1} −{2}) non entrano in nessun ramo: «{3}» resta com\'era.', n, t.adds || 0, t.dels || 0, t.base) : L('Non ha ancora modifiche: «{0}» resta com\'era.', t.base),
      L('Cancello la cartella {0} e il ramo {1}, e chiudo il suo terminale.', t.worktree, t.branch),
      unsaved || n ? L('Prima ne salvo una copia in git (refs/maat-backup/{0}), anche delle modifiche non salvate: si può recuperare.', t.id) : '',
    ].filter(Boolean).join('\n') }, GO);
    if (ok !== GO) return;
    const term = terminals.get(t.id);
    if (term) { term.dispose(); terminals.delete(t.id); await new Promise(res => setTimeout(res, 800)); }
    await busy(L('Annullo e cancello «{0}»…', t.title), () => removeTaskUI(p.repo, t.id, { force: true }));
    post({ type: 'toast', text: L('«{0}» annullata e cancellata. «{1}» non è cambiato.', t.title, t.base), ms: 7000 });
    return refresh({ simulate: true });
  }
  const ok = await vscode.window.showWarningMessage(merged ? L('Togliere «{0}»?', t.title) : L('Eliminare «{0}»?', t.title), { modal: true, detail: L('Rimuove il worktree {0} e il ramo {1}.', t.worktree || '', t.branch) + (merged ? '' : L(' Se ci sono modifiche non unite ti chiedo una seconda conferma.')) }, merged ? L('Togli') : L('Elimina'));
  if (!ok) return;
  const term = terminals.get(t.id);
  if (term) { term.dispose(); terminals.delete(t.id); }
  try { await busy(L('Rimuovo…'), () => removeTaskUI(p.repo, t.id)); }
  catch (e) {
    if (!(e instanceof A.UserError)) throw e;
    const force = await vscode.window.showWarningMessage(e.message, { modal: true, detail: L('Le modifiche non unite andranno perse e non si possono recuperare.') }, L('Elimina comunque'));
    if (force) await busy(L('Rimuovo…'), () => removeTaskUI(p.repo, t.id, { force: true }));
  }
}

// ---------------- albero nella barra laterale ----------------
class TreeProvider {
  constructor() { this.ev = new vscode.EventEmitter(); this.onDidChangeTreeData = this.ev.event; }
  changed() { this.ev.fire(); }
  getTreeItem(e) { return e; }
  getChildren(el) {
    const COLOR = { run: 'charts.blue', you: 'charts.yellow', wait: 'charts.yellow', idle: 'charts.red', bg: 'charts.blue', unsure: 'charts.orange', think: 'charts.yellow', elsewhere: 'charts.blue', done: 'charts.green', block: 'charts.purple', stop: 'charts.red', merged: 'charts.green', draft: 'descriptionForeground', ready: 'charts.green', task: 'charts.green' };
    const ICON = { run: 'sync~spin', you: 'bell-dot', wait: 'bell-dot', idle: 'warning', bg: 'clock', unsure: 'question', think: 'sync~spin', elsewhere: 'multiple-windows', done: 'pass-filled', block: 'debug-pause', stop: 'error', merged: 'git-merge', draft: 'edit', ready: 'checklist', task: 'arrow-right' };
    const LABEL = { run: L('al lavoro'), you: L('Aspetta te'), wait: L('Aspetta te'), idle: L('ferma da troppo?'), bg: L('aspetta un comando in background'), unsure: L('stato dei comandi in background non verificabile'), think: L('ragiona a lungo'), elsewhere: L('in un\'altra finestra'), done: L('Fatta'), block: L('In attesa'), stop: L('Ferma'), merged: L('Unita') };
    const DLABEL = { draft: L('bozza'), run: byEng(null, L('Claude ci lavora')), you: L('domande per te'), stop: L('ferma'), ready: L('specifica pronta'), task: L('diventata task') };
    const PH = [L('Piano'), L('Codice e test'), L('Revisione'), L('Prova reale'), L('Fatta')];
    if (!el) {
      return model.projects.map(p => {
        const it = new vscode.TreeItem(p.name, vscode.TreeItemCollapsibleState.Expanded);
        const act = p.tasks.filter(t => t.st !== 'merged').length;
        it.description = p.error ? L('errore') : `${act} task${p.percent != null ? ` · ${p.percent}%` : ''}`;
        it.tooltip = p.repo; it.iconPath = new vscode.ThemeIcon('repo'); it.contextValue = 'project'; it.repo = p.repo;
        it.command = { command: 'maatStudio.open', title: L('Apri'), arguments: [{ project: p.repo, view: 'overview' }] };
        return it;
      });
    }
    const p = model.projects.find(x => x.repo === el.repo);
    if (!p) return [];
    const open = p.tasks.filter(t => t.st !== 'merged');
    const rootOf = t => t.altOf || t.id;
    const taskItem = (t, inGroup) => {
      const n = inGroup ? AT.attemptNumber(p.tasks, t) : 0;
      const it = new vscode.TreeItem(inGroup ? L('Proposta {0}', n) + (t.engine ? ` · ${engLabel(t.engine)}` : '') : t.title, vscode.TreeItemCollapsibleState.None);
      const v = t.view || t.st, pc = t.progress && typeof t.progress.pct === 'number' ? `${t.progress.estimated ? '≈' : ''}${t.progress.pct}% · ` : '';
      it.description = `${pc}${PH[t.at]} · ${t.altState === 'superseded' ? L('superata, da scartare') : t.altState === 'choose' && t.st === 'done' ? L('proposta da scegliere') : LABEL[v] || LABEL[t.st]}`;
      it.tooltip = new vscode.MarkdownString(`**${t.title}**\n\n${t.state}\n\n${t.now ? L('Adesso: {0}', t.now) + '\n\n' : ''}\`${t.branch}\``);
      it.iconPath = new vscode.ThemeIcon(ICON[v] || ICON[t.st], new vscode.ThemeColor(COLOR[v] || COLOR[t.st]));
      it.contextValue = 'task'; it.repo = p.repo; it.taskId = t.id;
      it.command = { command: 'maatStudio.open', title: L('Apri'), arguments: [{ project: p.repo, task: t.id, view: 'flow' }] };
      return it;
    };
    // le proposte della stessa richiesta: un nodo solo, con dentro le proposte, che apre il confronto
    if (el.group) return open.filter(t => rootOf(t) === el.group).sort((a, b) => a.created - b.created).map(t => taskItem(t, true));
    const seen = new Set(), tasks = [];
    for (const t of open) {
      const r = rootOf(t), group = open.filter(x => rootOf(x) === r);
      if (group.length < 2) { tasks.push(taskItem(t, false)); continue; }
      if (seen.has(r)) continue;
      seen.add(r);
      const first = group.slice().sort((a, b) => a.created - b.created)[0];
      const it = new vscode.TreeItem(first.title.replace(/ · proposta \d+$/, ''), vscode.TreeItemCollapsibleState.Expanded);
      const ready = group.filter(x => x.st === 'done').length;
      const engs = [...new Set(group.map(x => x.engine).filter(Boolean))];
      it.description = `${L('{0} tentativi a confronto', group.length)}${engs.length > 1 ? ` · ${engs.map(engLabel).join(' / ')}` : ''}${ready ? ` · ${L('{0} pronti', ready)}` : ''}`;
      it.tooltip = new vscode.MarkdownString(L('La stessa richiesta in {0} proposte parallele. Clic per vederle fianco a fianco e scegliere quale tenere.', group.length));
      it.iconPath = new vscode.ThemeIcon('git-compare', new vscode.ThemeColor(ready === group.length ? 'charts.green' : 'charts.blue'));
      it.contextValue = 'attempts'; it.repo = p.repo; it.group = r;
      it.command = { command: 'maatStudio.open', title: L('Apri'), arguments: [{ project: p.repo, task: first.id, view: 'flow', tab: 'compare' }] };
      tasks.push(it);
    }
    const drafts = (p.drafts || []).filter(d => d.st !== 'task').map(d => {
      const it = new vscode.TreeItem(draftTitle(d), vscode.TreeItemCollapsibleState.None);
      // al lavoro solo in apparenza (permesso nel terminale, fermo) o ferma da troppo: come le task (lib/model.js draftExtras)
      const dv = d.st === 'run' && ['wait', 'idle', 'unsure'].includes(d.view) ? d.view : d.st;
      it.description = L('specifica · {0}', (dv === d.st ? DLABEL[d.st] : LABEL[dv]) || '');
      it.iconPath = new vscode.ThemeIcon(ICON[dv] || 'edit', new vscode.ThemeColor(COLOR[dv] || 'descriptionForeground'));
      it.command = { command: 'maatStudio.open', title: L('Apri'), arguments: [{ project: p.repo, draft: d.id, view: 'specs' }] };
      return it;
    });
    return [...tasks, ...drafts];
  }
}

// ---------------- attivazione ----------------
function activate(context) {
  ctx = context;
  I.setLang(uiLang());
  treeProvider = new TreeProvider();
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusItem.command = 'maatStudio.open';
  adoptTerminals();
  marks = MK.createMarks(vscode, { getModel: () => model, openDiff, log: m => out.appendLine(L('Segni nell\'editor: {0}', m)) });
  context.subscriptions.push(marks);
  context.subscriptions.push(
    out, statusItem,
    // createTreeView (non solo il provider): serve la vista per il numero sull'icona (badge)
    vscode.window.createTreeView ? (tasksTree = vscode.window.createTreeView('maatStudio.tasks', { treeDataProvider: treeProvider })) : vscode.window.registerTreeDataProvider('maatStudio.tasks', treeProvider),
    vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, new BaseContent()),
    vscode.commands.registerCommand('maatStudio.open', sel => openPanel(sel)),
    // Pannello nuovo: lo script non è ancora pronto, l'editor si apre al suo «ready». Pannello già aperto: subito.
    vscode.commands.registerCommand('maatStudio.newTask', () => { const had = !!panel; openPanel(); if (had) post({ type: 'newSpec' }); else panel._newSpec = true; }),
    vscode.commands.registerCommand('maatStudio.report', () => openReport()),
    vscode.commands.registerCommand('maatStudio.inbox', () => openPanel({ project: '*', view: 'inbox' })),
    vscode.commands.registerCommand('maatStudio.addProject', () => addProject().catch(showError)),
    vscode.commands.registerCommand('maatStudio.removeProject', it => it && it.repo && removeProject(it.repo)),
    vscode.commands.registerCommand('maatStudio.revealFolder', arg => folderTarget(arg).then(x => x && revealFolder(x.repo, x.task)).catch(showError)),
    vscode.commands.registerCommand('maatStudio.copyFolderPath', arg => folderTarget(arg).then(x => x && copyFolderPath(x.repo, x.task)).catch(showError)),
    vscode.commands.registerCommand('maatStudio.dictationDone', () => finishDictation(true)),
    vscode.commands.registerCommand('maatStudio.micStop', () => micStop()),
    vscode.commands.registerCommand('maatStudio.dictateStop', () => dictateStop().catch(showError)),
    vscode.commands.registerCommand('maatStudio.setOpenAIKey', () => setOpenAIKey().catch(showError)),
    { dispose: () => V.stopHelper() },
    { dispose: () => { if (live) live.close(); } },
    vscode.commands.registerCommand('maatStudio.welcome', () => openPanel({ project: '*', view: 'welcome' })),
    // la Guida del pannello (media/panel/help.js), anche dal percorso guidato di VS Code
    vscode.commands.registerCommand('maatStudio.help', topic => { const id = typeof topic === 'string' && /^[a-z]+$/.test(topic) ? topic : 'start'; if (panel) { openPanel(); post({ type: 'help', topic: id }); } else openPanel({ help: id }); }),
    vscode.commands.registerCommand('maatStudio.checkUpdate', () => checkUpdate(true).catch(showError)),
    vscode.commands.registerCommand('maatStudio.setup', () => setupAll((model.projects[0] || {}).repo).catch(showError)),
    vscode.commands.registerCommand('maatStudio.fixAll', () => fixAllCommand().catch(showError)),
    { dispose: stopWatchSaid },
    vscode.commands.registerCommand('maatStudio.refresh', () => refresh({ simulate: true })),
    vscode.commands.registerCommand('maatStudio.updateFromBase', () => UBX.pick(model.projects).catch(showError)),
    vscode.commands.registerCommand('maatStudio.recheck', () => recheck()),
    vscode.commands.registerCommand('maatStudio.reviewComment', () => reviewComment().catch(showError)),
    vscode.commands.registerCommand('maatStudio.secondReview', arg => taskFor(arg).then(f => f && SRH.start(f.p, f.t)).catch(showError)),
    vscode.commands.registerCommand('maatStudio.openPullRequest', arg => taskFor(arg).then(f => f && PRH.open(f.p, f.t)).catch(showError)),
    ...(vscode.window.onDidChangeActiveTextEditor ? [vscode.window.onDidChangeActiveTextEditor(() => reviewContext())] : []),
    vscode.commands.registerCommand('maatStudio.fixWithTask', (uri, range, diags) => fixWithTask(uri, range, diags).catch(showError)),
    ...(vscode.languages && vscode.languages.registerCodeActionsProvider && vscode.CodeActionKind ? [vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, fixCodeActions, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] })] : []),
    vscode.window.onDidCloseTerminal(term => {
      for (const [id, t] of terminals) if (t === term) {
        terminals.delete(id);
        const neverStarted = launchedAt.has(id); // avviato con un messaggio e mai visto al lavoro (startWatch)
        launchedAt.delete(id);
        if (agentMarks.has(id) && !alive(id)) { CP.markAgent(agentMarks.get(id), id, false); agentMarks.delete(id); }
        const code = term.exitStatus && term.exitStatus.code;
        // l'agente di una task o di una specifica uscito con un errore, o chiuso prima di partire: lo si dice (il
        // pannello lo ripete nel riquadro «Ferma»), invece di un punto rosso muto
        if (id !== VOICE_KEY && !String(id).startsWith('r:') && ((typeof code === 'number' && code !== 0) || neverStarted)) {
          agentExits.set(id, { code: typeof code === 'number' ? code : null, at: Date.now(), neverStarted });
          const what = String(id).startsWith('d:') ? L('la specifica') : L('la task');
          if (typeof code === 'number' && code !== 0) vscode.window.showWarningMessage(L('Il terminale dell\'agente per {0} è uscito con il codice {1}: guarda il messaggio nel terminale (accesso scaduto, impostazioni, versione). «Riprendi» riparte da dove era.', what, code));
        } else agentExits.delete(id);
        if (id === VOICE_KEY && code && Date.now() - micStartedAt < 20000) micFailed(code).catch(e => out.appendLine(e.message));
        if (String(id).startsWith('r:')) SRH.closed(id).catch(e => out.appendLine(e.message)).then(() => refresh()); // il revisore ha finito
        else safeRefresh();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => refresh({ simulate: true })),
    ...(vscode.workspace.onDidChangeConfiguration ? [vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('maatStudio.language')) { I.setLang(uiLang()); refresh(); } else if (e.affectsConfiguration('maatStudio.panelMode')) refresh(); else if (e.affectsConfiguration('maatStudio.autoMerge') && vscode.workspace.getConfiguration('maatStudio').get('autoMerge', true)) { autoSeen.clear(); autoWarned.clear(); gitMuted.clear(); refresh(); } else if (e.affectsConfiguration('maatStudio.autoFixTests') && !vscode.workspace.getConfiguration('maatStudio').get('autoFixTests', true)) { for (const pp of model.projects || []) for (const tt of pp.tasks || []) if (tt.testFix && tt.worktree) { try { S.removeMeta(path.join(tt.worktree, '.maat', 'studio', 'test-fix.json')); } catch (err) { out.appendLine(err.message); } } refresh(); } })] : []),
    { dispose: () => { if (pollTimer) pollTimer.dispose(); pollTimer = null; } },
  );
  const watcher = vscode.workspace.createFileSystemWatcher('**/.maat/**/status.json');
  watcher.onDidChange(() => safeRefresh()); watcher.onDidCreate(() => safeRefresh());
  context.subscriptions.push(watcher);
  const prompts = vscode.workspace.createFileSystemWatcher('**/.maat/studio/prompt.json'); // un turno scritto nel terminale
  prompts.onDidChange(() => safeRefresh()); prompts.onDidCreate(() => safeRefresh());
  context.subscriptions.push(prompts);
  const reviews = vscode.workspace.createFileSystemWatcher('**/.maat/studio/review-*.json'); // il risultato del secondo agente
  reviews.onDidChange(() => safeRefresh()); reviews.onDidCreate(() => safeRefresh());
  context.subscriptions.push(reviews);
  refreshKey().catch(() => {});
  refresh({ simulate: true }).catch(e => out.appendLine(e.stack || e.message));
  startPolling();
  const upTimer = setTimeout(() => checkUpdate().catch(e => out.appendLine(e.message)), Number(process.env.MAAT_STUDIO_UPDATE_DELAY_MS) || 15000);
  if (upTimer.unref) upTimer.unref();
  context.subscriptions.push({ dispose: () => clearTimeout(upTimer) });
  // per i test d'integrazione in un VS Code vero
  return { _test: { onMessage, refresh, model: () => model, terminals, treeProvider, checkUpdate, marks: () => marks, panel: () => panel, tree: () => tasksTree, e2e: E2E, foresight } };
}

const RESUME_DELAY_MS = Number(process.env.MAAT_STUDIO_RESUME_DELAY_MS) || 4000, RESUME_LIVE_MS = 20000;
// chiusura di VS Code (anche «Reload Window»): il segno per riprendere da sole le sessioni ancora aperte
function deactivate() { try { noteResumable(); } catch { /* niente segno: si riprende a mano */ } }

module.exports = { activate, deactivate, _voice: { writeVoiceFiles, micArgs, hookOutput }, _hooks: { nativeHooks }, _askKeys: askKeys, _askCheck: askCheck, _swapClaude: s => swapClaude(s), _deployTouched: (...a) => deployTouched(...a), _rememberGuard: (...a) => rememberGuard(...a) };

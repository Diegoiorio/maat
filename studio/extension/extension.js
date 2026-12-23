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
const Q = require('./media/specq');

const PROJECTS_KEY = 'maatStudio.projects';
const BASE_SCHEME = 'maat-base';

let ctx, panel = null, treeProvider, statusItem;
let model = { projects: [], busy: null };
const terminals = new Map(); // id task (o «d:<id bozza>») -> Terminal
const lastKey = new Map();   // ultimo stato registrato nella cronologia, per task e bozze
const lastSt = new Map();    // ultimo stato visto, per le notifiche
const seenOverlaps = new Map(); // per progetto: sovrapposizioni vere già segnalate
const idleWarned = new Set(); // task già segnalate come ferme
const runningTests = new Set();
let lastSim = 0, pollTimer = null, firstRefresh = true;
const out = vscode.window.createOutputChannel('Maat Studio');
const filesCache = new Map();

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
  const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Aggiungi a Maat Studio', title: 'Cartella di un repository git' });
  if (!pick || !pick.length) return;
  const top = await G.isRepo(pick[0].fsPath);
  if (!top) { vscode.window.showErrorMessage('Questa cartella non è un repository git.'); return; }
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
    const files = fl.length > 3 ? `${fl.slice(0, 3).join(', ')} e altri ${fl.length - 3}` : fl.join(', ');
    vscode.window.showWarningMessage(`«${older.title}» e «${newer.title}» modificano lo stesso file: ${files}.`, 'Metti in fila', 'Avvisa Claude', 'Vedi le unioni').then(async b2 => {
      try {
        if (b2 === 'Metti in fila') {
          await A.setWaiting(p.repo, newer.id, older.id);
          post({ type: 'toast', text: `«${newer.title}» si unirà dopo «${older.title}»` });
          await refresh({ simulate: true });
        } else if (b2 === 'Avvisa Claude') {
          const term = alive(newer.id);
          if (!term) { vscode.window.showInformationMessage(`La sessione di «${newer.title}» è chiusa: riprendila per avvisare Claude.`); return; }
          term.sendText(`Nota da Maat Studio: anche la task «${older.title}» (ramo ${older.branch}) sta modificando ${files}. Tieni le modifiche a questi file piccole e mirate, così l'unione resta semplice.`, true);
          await S.logEvent(p.repo, { type: 'answer', task: newer.id, title: newer.title, text: `Avvisato: file in comune con «${older.title}»` });
        } else if (b2 === 'Vedi le unioni') await refresh({ select: { project: p.repo, view: 'merge' } });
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
  const engine = { id, label: en.label, maatMin: en.maatMin, install: N.installCopy(id, E.MAAT_SOURCE) };
  return E.checks({ maat, maatCommitted: committed, git: await E.gitVersion(), claude: { path: cp, found: E.claudeFound(cp) }, auth: AU[id].c, testCommand: p.testCommand, engine });
}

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
// Una task o una bozza si riprende solo con il suo motore: se ora non è pronto lo dice e offre di configurarlo.
async function engineGate(id, what, repo) {
  if (READY[id] !== false) return true;
  const go = await vscode.window.showWarningMessage(`${what} è nata con ${engLabel(id)}, che ora non è pronto (manca il programma o l'accesso).`, { modal: true, detail: `Una sessione di ${engLabel(id)} non si riprende con un altro motore. Configuralo di nuovo e riprova.` }, `Configura ${engLabel(id)}`);
  if (go) await setupAll(repo, id);
  return false;
}
function agentExe(id = currentEngine()) { return id === 'codex' ? codexExecutable() : claudeExecutable(); }
function onPath(names) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) for (const n of names) { if (dir && fs.existsSync(path.join(dir, n))) return path.join(dir, n); }
  return null;
}
function codexExecutable() {
  const cfg = vscode.workspace.getConfiguration('maatStudio').get('codexPath');
  if (cfg) return cfg;
  const ext = vscode.extensions.getExtension('openai.chatgpt');
  const extDir = process.env.MAAT_STUDIO_VSCODE_EXT_DIR || path.join(require('os').homedir(), '.vscode', 'extensions');
  const own = (ext && N.bundledBinary('codex', path.dirname(ext.extensionPath))) || N.bundledBinary('codex', extDir);
  if (own) return own;
  if (process.platform === 'win32') return onPath(['codex.exe', 'codex.cmd']) || 'codex.exe';
  return 'codex';
}
// Maat per un progetto: per Claude Code dal suo elenco dei plugin; per Codex da «codex plugin list», letto in background.
let codexMaat = null, codexMaatAsking = false;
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
  return process.platform === 'win32' ? 'claude.exe' : 'claude';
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
    require('child_process').execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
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
  const term = vscode.window.createTerminal({
    name, cwd, shellPath: exe, shellArgs: args,
    env: { MAAT_STUDIO_TASK: key, ...env }, iconPath: new vscode.ThemeIcon('hubot'), isTransient: !!o.hide, hideFromUser: !!o.hide,
  });
  terminals.set(key, term);
  if (!o.hide) term.show();
  out.appendLine(`[${new Date().toLocaleTimeString()}] ${name}: ${path.basename(exe)} ${args.join(' ')} in ${cwd}`);
  return term;
}

function alive(key) { const t = terminals.get(key); return t && t.exitStatus === undefined ? t : null; }

// say: un primo messaggio per la sessione ripresa (per esempio le risposte scritte mentre era chiusa).
function launchClaude(t, { resume = false, say = null } = {}) {
  const old = alive(t.id);
  if (old) { old.show(); return old; }
  if (t.engine && READY[t.engine] === false) { engineGate(t.engine, `«${t.title}»`, t.worktree || ''); return null; }
  // ogni task resta con il motore con cui è nata: una sessione di Claude non si riprende con Codex, né il contrario
  const id = t.engine || (resume ? 'claude' : currentEngine());
  if (!t.engine) A.setEngine(t.worktree || t.repo || '', t.id, id).catch(() => {});
  return openTerminal(t.id, `Maat · ${t.title}${id !== currentEngine() ? ` (${N.engine(id).label})` : ''}`, t.worktree, resume ? N.resumeArgs(id, say) : N.taskArgs(id, A.claudeArgs(t)), {}, agentExe(id));
}

// Le bozze girano tutte nella cartella principale, dove l'utente usa anche Claude per conto suo:
// ognuna ha la sua sessione (--session-id), e si riprende quella (--resume), non «l'ultima della cartella».
function draftArgs(p, d, { resume = false, say = null } = {}) {
  const rel = path.relative(p.repo, path.join(S.draftWorkDir(p.repo, d.id), 'brief.md')).split(path.sep).join('/');
  return N.draftArgs(draftEngine(d), { rel, sessionId: d.sessionId, resume, say });
}

// la bozza resta con il motore con cui è partita la sessione (le bozze di prima erano tutte di Claude)
function draftEngine(d) { return d.engine || (d.sessionId ? 'claude' : currentEngine()); }

function launchDraft(p, d, opts = {}) {
  const key = 'd:' + d.id;
  const old = alive(key);
  if (old) { old.show(); return old; }
  if (opts.resume && READY[draftEngine(d)] === false) { engineGate(draftEngine(d), `La specifica «${Q.titleOf(d) || 'bozza'}»`, p.repo); return null; }
  return openTerminal(key, `Maat · specifica · ${Q.titleOf(d) || 'bozza'}`, p.repo, draftArgs(p, d, opts), {}, agentExe(draftEngine(d)));
}

// Parla invece di scrivere: il microfono è quello di Claude Code (/voice), che vive nella sua sessione.
// Il pannello porta il cursore nel terminale giusto e dice quale tasto tenere premuto; se il microfono è spento,
// offre di accenderlo con /voice hold (lo accende Claude Code, nelle sue impostazioni).
function voiceHint(v) {
  const how = v.mode === 'tap' ? 'premi Spazio per iniziare a parlare e di nuovo per inviare' : 'tieni premuto Spazio mentre parli, rilascia e premi Invio';
  const lang = v.language ? '' : ' (Claude detta in inglese finché non imposti la lingua: /config → language)';
  return `Parla con Claude: nel terminale ${how}.${lang}`;
}

async function voice(project, a) {
  const p = findProject(project);
  if (!p) return;
  let term, cwd;
  if (a.kind === 'draft') {
    const d = p.drafts.find(x => x.id === a.id);
    if (!d) throw new A.UserError('La bozza non esiste più');
    term = alive('d:' + d.id) || launchDraft(p, d, { resume: true });
    cwd = p.repo;
  } else {
    const t = p.tasks.find(x => x.id === a.id);
    if (!t) throw new A.UserError('La task non esiste più');
    if (t.merged || !t.worktree) throw new A.UserError('La task è chiusa: non c\'è una sessione di Claude con cui parlare.');
    term = alive(t.id) || launchClaude(t, { resume: true });
    cwd = t.worktree;
  }
  if (!term) return; // motore non pronto: lo ha già detto engineGate
  term.show(false);
  if (currentEngine() === 'codex') {
    post({ type: 'toast', text: 'In Codex il microfono è /voice (o F8), se la tua versione lo ha. Altrimenti detta nei campi del pannello con 🎙.', ms: 9000 });
    return refresh();
  }
  const v = E.voiceSettings(cwd);
  if (v.enabled) { post({ type: 'toast', text: voiceHint(v), ms: 9000 }); return refresh(); }
  await refresh();
  const b = await vscode.window.showInformationMessage('Il microfono di Claude è spento. Accenderlo? Claude Code lo ricorderà anche per le prossime sessioni (serve l\'accesso con l\'account claude.ai).', 'Accendi il microfono', 'Più tardi');
  if (b !== 'Accendi il microfono') return;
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
function dictChoice() { return V.pickDictation({ setting: dictSetting(), engine: currentEngine(), claudeOk: claudeMicOk(), openaiKey: keyCache }); }
function voiceState(state, msg) {
  const v = voiceSess;
  post({ type: 'micState', sel: v && state ? v.sel : null, state: state || null, provider: v ? v.id : null });
  if (!voiceItem) { voiceItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100); voiceItem.command = 'maatStudio.dictateStop'; }
  if (state === 'listening') { voiceItem.text = `$(record) Ascolto (${V.DICTATION[v.id].label}) · clic per finire`; voiceItem.tooltip = `Detti in «${v.label}». Clic qui, sul 🎙 o Invio nel campo: finisci.`; voiceItem.show(); }
  else if (state) { voiceItem.text = `$(sync~spin) ${state === 'starting' ? 'Accendo il microfono…' : 'Trascrivo…'}`; voiceItem.tooltip = ''; voiceItem.show(); }
  else voiceItem.hide();
  if (msg) post({ type: 'toast', text: msg, ms: 7000 });
}
function voiceEnd(msg) { const v = voiceSess; voiceSess = null; if (v && v.timer) clearTimeout(v.timer); voiceState(null, msg); }

async function dictate(a) {
  if (voiceSess) {
    // un secondo clic sullo stesso campo finisce; su un altro campo, quello di prima si annulla
    if (voiceSess.sel === a.sel) return voiceSess.state === 'listening' ? dictateStop() : undefined;
    await dictateCancel(true);
  }
  await refreshKey();
  const id = a.engine || dictChoice().id;
  if (id === 'vscode') return vscodeDictate(a);
  if (id === 'windows') return windowsDictate(a);
  if (id === 'openai') return openaiDictate(a);
  return claudeDictate(a);
}
async function dictateStop() {
  const v = voiceSess;
  if (!v || v.state !== 'listening') return;
  if (v.id === 'claude') return claudeStop(v);
  if (v.id === 'openai') return openaiStop(v);
}
async function dictateCancel(quiet) {
  const v = voiceSess;
  if (!v) return;
  if (v.id === 'claude') { const term = alive(VOICE_KEY); if (term) term.sendText('\x1b', false); micTarget = null; }
  if (v.rec) v.rec.cancel();
  voiceEnd(quiet ? null : 'Dettatura annullata');
}
// Quando un fornitore non va: si dice perché e si offre la riserva.
async function voiceFailed(a, id, why) {
  voiceEnd();
  const spare = dictChoice().spare;
  out.appendLine(`[voce] ${V.DICTATION[id].label}: ${why}`);
  const opts = id === 'openai' && /chiave/.test(why) ? ['Imposta la chiave', `Usa ${V.DICTATION[spare].label}`] : ['Riprova', `Usa ${V.DICTATION[spare].label}`, 'Scegli il microfono'];
  const pick = await vscode.window.showWarningMessage(`Dettatura con ${V.DICTATION[id].label} non riuscita: ${why}.`, ...opts);
  if (pick === 'Riprova') return dictate({ ...a, engine: id });
  if (pick === 'Imposta la chiave') { if (await setOpenAIKey()) return dictate({ ...a, engine: 'openai' }); return; }
  if (pick === 'Scegli il microfono') return openPanel({ project: '*', view: 'welcome' });
  if (pick && pick.startsWith('Usa ')) return dictate({ ...a, engine: spare });
}

async function setOpenAIKey() {
  if (!ctx || !ctx.secrets) { vscode.window.showWarningMessage('Questa versione di VS Code non conserva segreti: imposta la variabile d\'ambiente OPENAI_API_KEY.'); return false; }
  const k = await vscode.window.showInputBox({ title: 'Chiave API di OpenAI', prompt: 'Serve per la trascrizione (gpt-transcribe). La crei su platform.openai.com/api-keys. Resta nel portachiavi di VS Code, non nei file. Vuoto: la tolgo.', password: true, ignoreFocusOut: true, placeHolder: 'sk-…' });
  if (k === undefined) return false;
  if (!k.trim()) { await ctx.secrets.delete(OPENAI_SECRET); await refreshKey(); post({ type: 'toast', text: 'Chiave di OpenAI tolta' }); return false; }
  await ctx.secrets.store(OPENAI_SECRET, k.trim());
  await refreshKey();
  post({ type: 'toast', text: 'Chiave di OpenAI salvata nel portachiavi di VS Code' });
  return true;
}
async function setDictation(id) {
  const ok = ['auto', 'claude', 'openai', 'windows', 'vscode'].includes(id) ? id : 'auto';
  if (ok === 'openai' && !(await refreshKey()) && !(await setOpenAIKey())) return;
  await vscode.workspace.getConfiguration('maatStudio').update('dictation', ok, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
  const c = dictChoice();
  post({ type: 'toast', text: `Microfono: ${c.label} (${c.why}).`, ms: 6000 });
  return refresh();
}

function voiceLang() { return String((vscode.env && vscode.env.language) || 'it').slice(0, 2).toLowerCase(); }

// OpenAI: si registra sul PC, poi si manda il file a gpt-transcribe.
async function openaiDictate(a) {
  const key = await openaiKey();
  if (!key) { if (!(await setOpenAIKey())) return; return openaiDictate(a); }
  const label = String(a.label || 'Testo').slice(0, 60);
  voiceSess = { id: 'openai', sel: a.sel, label, state: 'starting', a };
  voiceState('starting');
  const file = path.join(voiceDir(), `voce-${Date.now()}.wav`);
  try { fs.mkdirSync(voiceDir(), { recursive: true }); voiceSess.rec = await V.record(file, { dir: voiceDir() }); }
  catch (e) { return voiceFailed(a, 'openai', e.message); }
  voiceSess.file = file; voiceSess.state = 'listening';
  // al massimo cinque minuti per volta
  voiceSess.timer = setTimeout(() => dictateStop().catch(showError), 5 * 60000);
  voiceState('listening', `Parla: scrivo in «${label}». Clic di nuovo sul 🎙 (o Invio) per finire.`);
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
    if (!text) { post({ type: 'toast', text: 'Non ho sentito parole: riprova un po\' più vicino al microfono', ms: 6000 }); return; }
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
  post({ type: 'toast', text: `Dettatura di Windows: parla, scrive in «${String(a.label || 'Testo').slice(0, 40)}». Per chiuderla: di nuovo 🎙 o Win+H.`, ms: 7000 });
}

async function vscodeDictate(a) {
  if (dictation) await finishDictation(false);
  const label = String(a.label || 'Testo').slice(0, 60);
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: String(a.text || '') });
  const ed = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
  const last = doc.lineAt(Math.max(0, doc.lineCount - 1)).range.end;
  ed.selection = new vscode.Selection(last, last);
  dictation = { doc, sel: a.sel, label };
  if (!dictItem) { dictItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100); dictItem.command = 'maatStudio.dictationDone'; }
  dictItem.text = `$(check) Inserisci in «${label}»`; dictItem.tooltip = 'Rimanda il testo dettato al campo di Maat Studio'; dictItem.show();
  let started = true;
  try { await vscode.commands.executeCommand('workbench.action.editorDictation.start'); } catch { started = false; }
  const msg = started
    ? `Detta «${label}»: parla (anche tenendo premuto Ctrl+Alt+V), correggi se serve, poi «Inserisci».`
    : `La dettatura di VS Code non è partita (servono le funzioni AI di VS Code accese). Puoi scrivere qui o usare Win+H, poi «Inserisci».`;
  const mine = dictation;
  vscode.window.showInformationMessage(msg, 'Inserisci', 'Annulla').then(b => { if (dictation === mine && b) return finishDictation(b === 'Inserisci'); });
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
    voice: { enabled: true, mode: 'tap', autoSubmit: true },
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
  const opts = noLogin ? ['Accedi a Claude', `Usa ${spare}`] : ['Riprova', `Usa ${spare}`, 'Apri il registro'];
  const why = noLogin ? 'manca l\'accesso a Claude (account claude.ai).' : !path.isAbsolute(exe) || fs.existsSync(exe) ? `Claude Code è uscito con il codice ${code}.` : 'non trovo il programma di Claude Code.';
  out.appendLine(`[microfono] il terminale si è chiuso con il codice ${code}; ${why} (${exe})`);
  const pick = await vscode.window.showWarningMessage(`Il microfono di Claude non è partito: ${why}`, { modal: false }, ...opts);
  if (pick === 'Accedi a Claude') { openTerminal('login', 'Maat · Accesso a Claude', require('os').homedir(), N.loginArgs('claude'), {}, exe); post({ type: 'toast', text: 'Accedi nel browser che si apre, poi premi di nuovo 🎙.', ms: 9000 }); }
  else if (pick === 'Riprova' && micLast) return claudeDictate(micLast);
  else if (pick === `Usa ${spare}` && micLast) return dictate({ ...micLast, engine: dictChoice().spare });
  else if (pick === 'Apri il registro') out.show(true);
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
    post({ type: 'toast', text: `Detto: «${text.slice(0, 60)}» (copiato negli appunti: scegli un campo con 🎙)`, ms: 6000 });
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
  const label = String(a.label || 'Testo').slice(0, 60);
  const files = writeVoiceFiles();
  watchSaid(files.out);
  micTarget = { sel: a.sel, label };
  voiceSess = { id: 'claude', sel: a.sel, label, state: 'starting', a };
  const mine = voiceSess;
  let term = alive(VOICE_KEY);
  if (!term) {
    voiceState('starting', 'Accendo il microfono di Claude…');
    try { fs.unlinkSync(files.ready); } catch { /* non c'era */ }
    const p = findProject(a.project) || model.projects[0];
    const cwd = p ? p.repo : (vscode.workspace.workspaceFolders || [])[0] ? vscode.workspace.workspaceFolders[0].uri.fsPath : require('os').homedir();
    term = openTerminal(VOICE_KEY, 'Maat · Microfono di Claude', cwd, micArgs(files.settings), { MAAT_STUDIO_VOICE_OUT: files.out, MAAT_STUDIO_VOICE_READY: files.ready }, claudeExecutable(), { hide: true });
    micStartedAt = Date.now();
    const ok = await waitFile(files.ready, micReadyMs());
    if (voiceSess !== mine) return;
    if (!ok) {
      // qualcosa la ferma (un avviso, una domanda): si mostra la sua finestra invece di aspettare a vuoto
      voiceEnd();
      if (alive(VOICE_KEY)) { term.show(false); post({ type: 'toast', text: 'Il microfono di Claude non risponde: ti mostro la sua finestra per vedere cosa chiede.', ms: 9000 }); }
      return;
    }
    if (micSettleMs()) await new Promise(r => setTimeout(r, micSettleMs()));
    if (voiceSess !== mine) return;
  }
  term.sendText(' ', false);
  mine.state = 'listening';
  mine.timer = setTimeout(() => { if (voiceSess === mine) voiceEnd('Il microfono di Claude si è fermato da solo (un minuto senza parole).'); }, 10 * 60000);
  voiceState('listening', `Parla: scrivo in «${label}». Clic di nuovo sul 🎙 (o Invio) per finire.`);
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
      const pick = await vscode.window.showWarningMessage('Il microfono di Claude non mi ha passato niente: forse non ha sentito parole.', 'Riprova', 'Mostra il microfono di Claude');
      if (pick === 'Riprova') return dictate(v.a);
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
  return { id, label: en.label, account: en.account, loginTitle: en.loginTitle, install: N.installCopy(id, E.MAAT_SOURCE), claude: found, login, loginCheck, maat, maatVersion: m.version || '', maatMin: en.maatMin, method: A0.c ? A0.c.method : '', ready };
}
let lastEngine = null;
function setupState(projects) {
  const engines = { claude: engineState('claude', projects), codex: engineState('codex', projects) };
  const id = currentEngine();
  // il motore in uso è cambiato da solo (lo scelto non è più pronto): si dice, una volta
  const pair = `${chosenEngine()}>${id}`;
  if (id !== chosenEngine() && lastEngine !== pair) post({ type: 'toast', text: `${engLabel(chosenEngine())} non è pronto: uso ${engLabel(id)}. Lo cambi da Configurazione.`, ms: 9000 });
  lastEngine = pair;
  const s0 = engines[id], project = projects.length > 0;
  const needChoice = engines.claude.ready && engines.codex.ready && !(ctx && ctx.globalState.get('maatStudio.engineChosen', false));
  const dc = dictChoice();
  const dictationInfo = { setting: dictSetting(), id: dc.id, label: dc.label, why: dc.why, spare: dc.spare, hasKey: keyCache, windows: process.platform === 'win32' };
  return { dictation: dictationInfo, loginCheck: s0.loginCheck, engine: id, engineLabel: s0.label, account: s0.account, loginTitle: s0.loginTitle, install: s0.install, claude: s0.claude, login: s0.login, maat: s0.maat, maatVersion: s0.maatVersion, maatMin: s0.maatMin, project, method: s0.method, ready: s0.ready && project, engines, needChoice };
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
    out.appendLine('Aggiornamenti: ' + e.message);
    if (manual) vscode.window.showWarningMessage(`Non riesco a controllare gli aggiornamenti: ${e.message}.`);
    return;
  }
  if (!up) { if (manual) vscode.window.showInformationMessage(`Maat Studio è aggiornato (${mine}).`); return; }
  if (!manual && ctx.globalState.get('maatStudio.updateSkip', '') === up.version) return;
  const pick = await vscode.window.showInformationMessage(`È uscita Maat Studio ${up.version} (tu hai la ${mine}).`, 'Aggiorna', 'Novità', 'Non ora');
  if (pick === 'Novità') { if (up.page) vscode.env.openExternal(vscode.Uri.parse(up.page)); return; }
  if (pick !== 'Aggiorna') { if (pick === 'Non ora') await ctx.globalState.update('maatStudio.updateSkip', up.version); return; }
  try {
    const file = path.join(require('os').tmpdir(), `maat-studio-${up.version}.vsix`);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Scarico Maat Studio ${up.version}…` }, () => U.download(up.url, file));
    await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
    const r = await vscode.window.showInformationMessage(`Maat Studio ${up.version} è installata: ricarica la finestra per usarla.`, 'Ricarica');
    if (r === 'Ricarica') await vscode.commands.executeCommand('workbench.action.reloadWindow');
  } catch (e) { vscode.window.showErrorMessage(`Aggiornamento non riuscito: ${e.message}. Puoi rilanciare il comando di installazione dal README.`); }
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
  const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Maat Studio · Configura automaticamente', cancellable: true }, async (prog, token) => {
    // 1. Il motore: Claude Code o Codex, con la sua estensione di VS Code
    const id = engineIn === 'codex' || engineIn === 'claude' ? engineIn : currentEngine(), en = N.engine(id);
    const step = (k, state, text) => post({ type: 'setupStep', step: k, engine: id, state, text: text || '' });
    let exe = agentExe(id);
    step('claude', 'run');
    if (!await claudeWorks(exe)) {
      prog.report({ message: `installo ${en.label}…` });
      try { await vscode.commands.executeCommand('workbench.extensions.installExtension', en.ext); } catch (e) { return { error: `Non sono riuscito a installare ${en.label} (${e.message}). Installalo dalle estensioni di VS Code, poi premi di nuovo «Configura automaticamente».` }; }
      exe = agentExe(id);
      if (!await claudeWorks(exe)) return { error: id === 'codex' ? 'L\'estensione Codex è installata, ma non trovo il programma codex: installa la CLI di Codex (vedi la sua documentazione) o indica il percorso in maatStudio.codexPath, poi premi di nuovo «Configura automaticamente».' : 'Claude Code è installato, ma non trovo ancora claude: ricarica la finestra di VS Code e premi di nuovo «Configura automaticamente».' };
      done.push(`${en.label} installato`);
    }
    step('claude', 'ok');
    // 2. Accesso
    step('login', 'run');
    let au = await authStatus(exe, id);
    if (!au.known || !au.loggedIn) {
      step('login', 'run', 'Accedi nel browser che si è aperto, poi torna qui');
      prog.report({ message: `accedi con l'account ${en.account} nel browser che si apre, poi torna qui…` });
      openTerminal('login', `Maat · ${en.loginTitle}`, p ? p.repo : require('os').homedir(), N.loginArgs(id), {}, exe);
      au = await waitLogin(exe, token, id);
      if (!au) return { error: token.isCancellationRequested ? 'Interrotto: l\'accesso non è stato fatto.' : 'L\'accesso non è arrivato entro 10 minuti: premi di nuovo «Configura automaticamente».' };
      const t = alive('login'); if (t) t.dispose();
      done.push('accesso fatto');
    }
    AU[id] = { c: au, asking: false, unk: 0 };
    step('login', 'ok');
    step('maat', 'run');
    // 3. Maat
    const need = r => { const m = maatFor(r, id); return !m.version || E.cmpVer(m.version, en.maatMin) < 0; };
    const repoOf = p ? p.repo : '';
    if (id === 'codex') { codexMaat = null; await refreshCodexMaat(); }
    if (need(p ? p.repo : '')) {
      prog.report({ message: `installo Maat ${en.maatMin}…` });
      const [mkArgs, insArgs] = N.installMaat(id, E.MAAT_SOURCE);
      const mk = await runClaude(exe, mkArgs);
      const ins = await runClaude(exe, insArgs);
      E._reset();
      if (id === 'codex') { codexMaat = null; await refreshCodexMaat(); }
      if (need(repoOf)) {
        const why = (ins.err || ins.out || mk.err || mk.out).trim().split('\n').slice(-2).join(' ');
        return { error: `Maat non risulta installato (${why || 'nessun messaggio'}). Prova i comandi a mano dall'avviso «Prima di cominciare».` };
      }
      done.push(`Maat ${maatFor(repoOf, id).version} installato`);
    }
    step('maat', 'ok');
    return { ok: true, id };
  });
  E._reset();
  await refresh();
  if (result.error) { post({ type: 'setupStep', step: 'error', state: 'err', text: result.error }); vscode.window.showWarningMessage(result.error); return result; }
  const mic = result.id === 'claude' && AU.claude.c && AU.claude.c.method && AU.claude.c.method !== 'claude.ai' ? ' Il microfono di Claude chiede l\'account claude.ai.' : '';
  const other = result.id !== currentEngine() ? ` ${N.engine(result.id).label} è pronto; il motore in uso resta ${N.engine(currentEngine()).label}.` : '';
  post({ type: 'toast', text: (done.length ? `Pronto: ${done.join(' · ')}.` : 'Era già tutto pronto.') + mic + other, ms: 7000 });
  return result;
}

// «Racconta a voce»: la specifica nasce da un racconto al microfono di Claude, nella sessione della bozza.
const VOICE_BRIEF = 'La richiesta te la racconto a voce, nel terminale. Prima di leggere il codice aspetta il mio racconto: rispondi solo «Ti ascolto: raccontami cosa vuoi.» e fermati. Quando ho parlato, procedi come sempre: domande, poi la specifica. Il racconto è dettato: ignora ripetizioni ed esitazioni e chiedimi conferma dei termini tecnici che sembrano trascritti male.';

function adoptTerminals() {
  for (const term of vscode.window.terminals) {
    const id = term.creationOptions && term.creationOptions.env && term.creationOptions.env.MAAT_STUDIO_TASK;
    if (id && term.exitStatus === undefined) terminals.set(id, term);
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
    queued.opts.select = opts.select || queued.opts.select;
  }
  return queued.p;
}

async function doRefresh({ simulate = false, select = null } = {}) {
  const live = aliveSet();
  const doSim = simulate || Date.now() - lastSim > 15000;
  const projects = [];
  for (const repo of await projectList()) {
    try {
      const started = await A.startReady(repo);
      const prev = model.projects.find(x => x.repo === path.normalize(repo));
      const p = await M.collectProject(repo, { alive: live, simulateMerges: doSim, prev });
      for (const s of started) {
        const t = p.tasks.find(x => x.id === s.id);
        if (t) { launchClaude(t); vscode.window.showInformationMessage(`«${t.title}» è partita: la task che aspettava è stata unita.`); }
      }
      if (!doSim && prev) p.sim = prev.sim;
      await track(p);
      await warnOverlaps(p);
      p.running = [...runningTests].filter(k => k.startsWith(p.repo + '|')).map(k => k.split('|')[1]);
      p.env = await envChecks(p).catch(e => { out.appendLine(`Controllo dell'ambiente: ${e.message}`); return []; });
      projects.push(p);
    } catch (e) {
      out.appendLine(`Errore leggendo ${repo}: ${e.message}`);
      projects.push({ repo, name: path.basename(repo), base: '?', tasks: [], drafts: [], links: [], order: [], sim: {}, events: [], error: e.message });
    }
  }
  if (doSim) lastSim = Date.now();
  const setup = setupState(projects);
  model = { projects, busy: null, claude: claudeExecutable(), setup };
  vscode.commands.executeCommand('setContext', 'maatStudio.ready', !!setup.ready);
  post({ type: 'model', data: model, select });
  maybeWelcome(setup);
  treeProvider.changed();
  updateStatusBar();
  firstRefresh = false;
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
    if (!vscode.workspace.getConfiguration('maatStudio').get('notifications', true)) continue;
    const sel = it.kind === 'task' ? { project: p.repo, task: it.key } : { project: p.repo, draft: it.key.slice(2), view: 'specs' };
    let msg = null, btn = 'Apri';
    if (it.st === 'you') { msg = it.kind === 'task' ? `«${it.title}» aspetta una tua risposta.` : `Claude ha delle domande sulla specifica «${it.title}».`; btn = 'Rispondi'; }
    else if (it.st === 'done') {
      const t = it.kind === 'task' && p.tasks.find(x => x.id === it.key);
      if (t && t.altState === 'choose') {
        const ready = p.tasks.filter(x => x.id === t.id || (t.alts || []).includes(x.id)).filter(x => x.st === 'done').length;
        msg = ready > 1 ? `«${it.title}» è fatta: ${ready} proposte pronte da confrontare.` : `«${it.title}» è fatta. ${(t.alts || []).length > 1 ? 'Le altre proposte lavorano' : 'L\'altra proposta lavora'} ancora: puoi aspettare o tenere questa.`;
        btn = 'Confronta';
      } else msg = `«${it.title}» è fatta: pronta da unire.`;
    }
    else if (it.st === 'ready') msg = `La specifica «${it.title}» è pronta.`;
    if (msg) vscode.window.showInformationMessage(msg, btn).then(b => { if (b) openPanel(sel); });
    // Task appena fatta: i test partono da soli, così prima di unirla sai già se sono verdi.
    if (it.kind === 'task' && it.st === 'done' && p.testCommand && vscode.workspace.getConfiguration('maatStudio').get('autoTests', true)) {
      const t = p.tasks.find(x => x.id === it.key);
      if (t && t.worktree) setTimeout(() => runTests(p, t).catch(e => out.appendLine(`Test automatici: ${e.message}`)), 0);
    }
  }
  // Sessione ferma senza motivo apparente (spesso un permesso da dare nel terminale): un avviso per volta.
  for (const t of p.tasks) {
    if (!t.idleMin) { idleWarned.delete(t.id); continue; }
    if (idleWarned.has(t.id) || firstRefresh) { idleWarned.add(t.id); continue; }
    idleWarned.add(t.id);
    if (!vscode.workspace.getConfiguration('maatStudio').get('notifications', true)) continue;
    vscode.window.showWarningMessage(`«${t.title}»: nessuna attività di Claude da ${t.idleMin} minuti. Forse aspetta un permesso nel terminale.`, 'Apri il terminale').then(b => { if (b) { const term = alive(t.id); if (term) term.show(); } });
  }
}

// Unisce in ordine tutte le task fatte con la simulazione pulita. Si ferma al primo problema.
async function mergeAll(repo) {
  const p = findProject(repo);
  if (!p) return;
  const ready = p.order.map(id => p.tasks.find(t => t.id === id)).filter(t => t && t.st === 'done');
  const red = ready.filter(t => { const r = (t.testRuns || []).slice(-1)[0]; return r && !r.ok; });
  const go = ready.filter(t => !red.includes(t));
  if (!go.length) { vscode.window.showInformationMessage(red.length ? 'Le task pronte hanno i test rossi: nessuna da unire.' : 'Nessuna task pronta da unire.'); return; }
  const lines = go.map((t, i) => { const r = (t.testRuns || []).slice(-1)[0]; return `${i + 1}. ${t.title} · +${t.adds || 0} −${t.dels || 0}${r ? ' · test verdi' : ' · test non eseguiti'}`; });
  const ok = await vscode.window.showWarningMessage(`Unire ${go.length} task in ${p.base}, in quest'ordine?`, { modal: true, detail: `${lines.join('\n')}${red.length ? `\n\nSaltate perché con i test rossi: ${red.map(t => t.title).join(', ')}.` : ''}\n\nOgni unione è controllata e simulata subito prima; al primo problema mi fermo.` }, 'Unisci tutte');
  if (!ok) return;
  const done = [];
  for (const t of go) {
    const c = await A.mergeCheck(p.repo, t.id);
    if (c.problems.length) {
      vscode.window.showWarningMessage(`Mi sono fermato a «${t.title}»: ${c.problems.join(' ')}${done.length ? ` Unite: ${done.map(x => x.title).join(', ')}.` : ''}`);
      break;
    }
    await busy(`Unisco «${t.title}»…`, () => A.mergeTask(p.repo, t.id));
    done.push(t);
  }
  await refresh({ simulate: true });
  if (!done.length) return;
  const next = await vscode.window.showInformationMessage(`Unite in ${p.base}: ${done.map(t => `«${t.title}»`).join(', ')}.`, 'Togli worktree e rami', 'Più tardi');
  if (next === 'Togli worktree e rami') {
    for (const t of done) { const term = terminals.get(t.id); if (term) { term.dispose(); terminals.delete(t.id); } await busy('Tolgo i worktree…', () => A.removeTask(p.repo, t.id)); }
    await refresh({ simulate: true });
  }
}

// Il resoconto in un documento markdown nuovo, non salvato: si copia dove serve.
async function openReport(repo) {
  await refresh();
  const ps = model.projects.filter(p => !repo || p.repo === repo);
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: R.report(ps) });
  await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });
}

// Riprende tutte le sessioni chiuse: dopo un riavvio di VS Code, un clic invece di uno per task.
async function resumeAll(repo) {
  let n = 0;
  for (const p of model.projects) {
    if (repo && p.repo !== repo) continue;
    for (const t of p.tasks) if (t.st === 'stop' && !t.alive && t.worktree && !t.merged) { launchClaude(t, { resume: true }); n++; }
    for (const d of p.drafts || []) if (d.st === 'stop' && !d.alive) { launchDraft(p, d, { resume: true }); n++; }
  }
  post({ type: 'toast', text: n ? `Riprese ${n} sessioni di Claude` : 'Nessuna sessione da riprendere' });
  return refresh();
}

function post(msg) { if (panel) panel.webview.postMessage(msg); }

function updateStatusBar() {
  const all = model.projects.flatMap(p => p.tasks);
  const drafts = model.projects.flatMap(p => p.drafts || []);
  const you = all.filter(t => t.st === 'you').length + drafts.filter(d => d.st === 'you').length;
  const run = all.filter(t => t.st === 'run').length + drafts.filter(d => d.st === 'run').length;
  const active = all.filter(t => t.st !== 'merged');
  const pct = active.length ? Math.round(active.reduce((n, t) => n + t.percent, 0) / active.length) : null;
  statusItem.text = `$(layers) Maat${pct !== null ? ` ${pct}%` : ''}${run ? ` $(sync~spin) ${run}` : ''}${you ? ` $(bell-dot) ${you}` : ''}`;
  statusItem.tooltip = new vscode.MarkdownString(`**Maat Studio**\n\n${active.length} task attive${pct !== null ? `, completamento medio ${pct}%` : ''}\n\n${run} al lavoro · ${you} aspettano te\n\nClic per aprire.`);
  statusItem.backgroundColor = you ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  statusItem.show();
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => refresh().catch(e => out.appendLine(e.message)), 3000);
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
  panel.webview.onDidReceiveMessage(m => onMessage(m).catch(e => showError(e)));
  panel._select = select;
}

function html(webview) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const u = f => webview.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', f));
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; frame-src http://localhost:* http://127.0.0.1:* https://localhost:*;">
<link rel="stylesheet" href="${u('panel.css')}"></head><body>
<div id="app"></div><div id="tip"></div><div id="modal"></div><div id="toast"></div>
<script nonce="${nonce}" src="${u('md.js')}"></script>
<script nonce="${nonce}" src="${u('specq.js')}"></script>
<script nonce="${nonce}" src="${u('day.js')}"></script>
<script nonce="${nonce}" src="${u('away.js')}"></script>
<script nonce="${nonce}" src="${u('panel.js')}"></script></body></html>`;
}

// ---------------- azioni dal pannello ----------------
function findTask(projectRepo, id) {
  const p = model.projects.find(x => x.repo === projectRepo) || model.projects.find(x => x.tasks.some(t => t.id === id));
  return p ? { p, t: p.tasks.find(t => t.id === id) } : { p: null, t: null };
}
function findProject(repo) { return model.projects.find(x => x.repo === repo) || null; }

function showError(e) {
  if (e instanceof A.UserError) vscode.window.showWarningMessage(e.message);
  else { out.appendLine(e.stack || e.message); vscode.window.showErrorMessage(`Maat Studio: ${e.message.split('\n')[0]}`); }
}

async function busy(text, fn) {
  post({ type: 'model', data: { ...model, busy: text } });
  try { return await fn(); } finally { await refresh({ simulate: true }); }
}

// Prima di avviare Claude: se Maat manca, /maat:change e /maat:spec non esisterebbero. Si chiede, non si blocca.
async function maatGate(repo) {
  const p = findProject(repo);
  const e = p && (p.env || []).find(x => (x.key === 'maat' || x.key === 'maat-old') && x.level === 'error');
  if (!e) return true;
  const b = await vscode.window.showWarningMessage(`${e.title} (${p.name})`, { modal: true, detail: `${e.text}\n\nClaude partirà lo stesso, ma senza Maat non scriverà lo stato e il pannello non vedrà le fasi.` }, 'Mostrami come installarlo', 'Avvia lo stesso');
  if (b === 'Avvia lo stesso') return true;
  if (b === 'Mostrami come installarlo') await refresh({ select: { project: p.repo, view: 'overview' } });
  return false;
}

async function startTask(repo, opts, select = true) {
  const created = await busy('Creo il worktree…', () => A.createTask(repo, opts));
  if (created.worktree) {
    const nt = findTask(repo, created.id).t || { ...created };
    launchClaude(nt);
    post({ type: 'toast', text: `Avviata «${created.title}»` });
  } else post({ type: 'toast', text: `«${created.title}» parte quando l'altra task è unita` });
  if (select) await refresh({ select: { project: repo, task: created.id, view: 'flow' } });
  return created;
}

function startOpts(a) {
  const o = {};
  if (a.other && a.start === 'wait') o.waitForId = a.other;
  if (a.other && a.start === 'from') o.fromTaskId = a.other;
  return o;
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
  if (m.type === 'saveDraft') {
    const p = findProject(m.project);
    if (!p) return;
    // Si fonde con quella salvata: il pannello non conosce i campi della sessione (sessionId, taskId…).
    const prevD = m.draft && m.draft.id ? await S.getDraft(p.repo, m.draft.id) : null;
    const d = await S.saveDraft(p.repo, { ...(prevD || {}), ...m.draft });
    post({ type: 'draftSaved', id: d.id, tmp: m.tmp });
    if (m.refresh) await refresh();
    return;
  }
  if (m.type !== 'action') return;
  const a = m.arg || {};
  switch (m.action) {
    case 'addProject': return addProject();
    case 'simulate': return busy('Simulo le unioni…', async () => {});
    case 'createTask': if (!await maatGate(m.project)) return; return startTask(m.project, { request: a.request, mode: a.mode, depth: a.depth, ...startOpts(a) });
    case 'specStart': if (!await maatGate(m.project)) return; return specStart(m.project, a);
    case 'resumeAll': return resumeAll(m.project || null);
    case 'report': return openReport(m.project || null);
    case 'mergeAll': return mergeAll(m.project);
    case 'setRules': {
      const p = findProject(m.project); if (!p) return;
      const s = await S.loadSettings(p.repo);
      if (String(a.text || '').trim()) s.rules = String(a.text).trim(); else delete s.rules;
      await S.saveSettings(p.repo, s);
      post({ type: 'toast', text: s.rules ? 'Regole salvate: valgono per le prossime specifiche' : 'Regole tolte' });
      return refresh();
    }
    case 'draftToTask': if (!await maatGate(m.project)) return; return draftToTask(m.project, a);
    case 'draftResume': { const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id); if (d) launchDraft(p, d, { resume: !alive('d:' + d.id) }); return refresh(); }
    case 'draftTerminal': { const t = alive('d:' + a.id); if (t) t.show(); else { const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id); if (d) launchDraft(p, d, { resume: true }); } return; }
    case 'draftSay': {
      const p = findProject(m.project), d = p && p.drafts.find(x => x.id === a.id);
      if (!d) return;
      // Claude rivede la specifica: la bozza torna «al lavoro» finché non riscrive lo stato.
      S.writeJson(path.join(S.draftWorkDir(p.repo, d.id), 'status.json'), { ...(d.status || {}), step: 'write', state: 'running', note: 'Claude rivede la specifica', questions: undefined });
      const t = alive('d:' + d.id);
      if (t) { t.show(); t.sendText(oneLine(a.text), true); } else launchDraft(p, d, { resume: true, say: oneLine(a.text) });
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
    case 'setOpenAIKey': return setOpenAIKey();
    case 'setTestCommand': return setTestCommand(m.project);
    case 'gitPush': return gitSync(m.project, 'push');
    case 'gitPull': return gitSync(m.project, 'pull');
    case 'copy': await vscode.env.clipboard.writeText(String(a.text || '')); post({ type: 'toast', text: 'Copiato: incollalo in un terminale' }); return;
    case 'envRecheck': {
      E._reset(); codexMaat = null;
      const id = a && (a.engine === 'codex' || a.engine === 'claude') ? a.engine : currentEngine();
      AU[id] = { c: null, asking: true, unk: 0 };
      const r = await authStatus(agentExe(id), id).catch(() => ({ known: false }));
      AU[id] = r.known ? { c: r, asking: false, unk: 0 } : { c: null, asking: false, unk: Date.now() };
      post({ type: 'toast', text: !r.known ? `Non riesco ancora a leggere l'accesso da ${engLabel(id)}: lo verifico quando configuri.` : r.loggedIn ? `Accesso a ${engLabel(id)} verificato${r.method ? ` (${r.method})` : ''}.` : `${engLabel(id)}: nessun accesso. Usa «Configura».`, ms: 6000 });
      return refresh();
    }
    case 'setup': return setupAll(m.project, a && a.engine);
    case 'setEngine': {
      const id = (a && a.engine) === 'codex' ? 'codex' : 'claude';
      if (READY[id] !== true) {
        const go = await vscode.window.showWarningMessage(`${engLabel(id)} non è ancora configurato: non posso usarlo.`, { modal: true, detail: 'Configuralo prima (estensione, accesso e Maat): poi lo imposto come motore in uso.' }, `Configura ${engLabel(id)}`);
        if (!go) return;
        const r = await setupAll(m.project, id);
        if (!r || !r.ok) return;
      }
      await vscode.workspace.getConfiguration('maatStudio').update('engine', id, vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true);
      if (ctx) await ctx.globalState.update('maatStudio.engineChosen', true);
      E._reset();
      post({ type: 'toast', text: `Motore in uso: ${engLabel(id)}. Le task nuove partono con questo; quelle aperte restano con il loro.` });
      return refresh();
    }
    case 'welcomeLater': await ctx.globalState.update('maatStudio.welcomeLater', true); return;
  }
  const { p, t } = findTask(m.project, m.id);
  if (!t) throw new A.UserError('La task non esiste più');
  switch (m.action) {
    case 'terminal': {
      const term = alive(t.id);
      if (term) term.show();
      else {
        const go = await vscode.window.showInformationMessage(`Il terminale di «${t.title}» è chiuso. Riaprire Claude e continuare la conversazione di prima?`, 'Riprendi');
        if (go) { launchClaude(t, { resume: true }); await refresh(); }
      }
      return;
    }
    case 'resume': launchClaude(t, { resume: true }); return refresh();
    case 'answer': {
      const term = alive(t.id);
      if (!term) throw new A.UserError('Il terminale di Claude è chiuso: riprendi la task, poi rispondi.');
      term.show(); term.sendText(oneLine(m.arg), true);
      // La risposta è partita: la task torna al lavoro subito, senza aspettare che Claude riscriva lo stato.
      A.writeStatus(t.worktree, { ...(t.status || {}), state: 'running', note: 'Claude legge la tua risposta', questions: undefined, question: undefined, options: undefined });
      await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, text: `Risposta: ${oneLine(m.arg)}` });
      post({ type: 'toast', text: 'Risposta inviata a Claude' });
      return;
    }
    case 'say': {
      const term = alive(t.id);
      if (!term) throw new A.UserError('Il terminale di Claude è chiuso: riprendi la task, poi riprova.');
      term.show(); term.sendText(oneLine(a.text), true);
      await S.logEvent(p.repo, { type: 'answer', task: t.id, title: t.title, text: `Messaggio a Claude: ${oneLine(a.text)}` });
      post({ type: 'toast', text: 'Messaggio inviato a Claude' });
      return;
    }
    case 'stop': {
      const ok = await vscode.window.showWarningMessage(`Fermare Claude per «${t.title}»? Il worktree e le modifiche restano.`, { modal: true }, 'Ferma');
      if (ok) { const term = terminals.get(t.id); if (term) term.dispose(); terminals.delete(t.id); await refresh(); }
      return;
    }
    case 'diff': return pickDiff(t);
    case 'openFile': return openDiff(t, m.arg);
    case 'openSpec': if (t.hasSpec) await vscode.window.showTextDocument(vscode.Uri.file(path.join(t.worktree, ...A.SPEC_REL.split('/'))), { preview: false }); return;
    case 'record': if (t.record) await vscode.window.showTextDocument(vscode.Uri.file(t.record), { preview: false }); return;
    case 'openFolder': return vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(t.worktree), { forceNewWindow: true });
    case 'merge': return doMerge(p, t);
    case 'revert': {
      const ok = await vscode.window.showWarningMessage(`Annullare l'unione di «${t.title}»?`, { modal: true, detail: `Aggiungo in ${p.base} un commit che toglie le sue modifiche (git revert). La storia resta: si può rifare. Se le modifiche si intrecciano con lavori arrivati dopo, mi fermo senza cambiare niente.` }, 'Annulla l\'unione');
      if (!ok) return;
      const r = await busy('Annullo l\'unione…', () => A.revertTask(p.repo, t.id));
      post({ type: 'toast', text: `Unione di «${t.title}» annullata (${r.commit.slice(0, 8)}). Non è ancora inviata: usa «Invia».`, ms: 7000 });
      return;
    }
    case 'alt': {
      if (!await maatGate(p.repo)) return;
      const created = await busy('Preparo un\'altra proposta…', () => A.createAlternative(p.repo, t.id));
      launchClaude(findTask(p.repo, created.id).t || { ...created });
      post({ type: 'toast', text: `Avviata «${created.title}»: lavora in parallelo, poi le confronti` });
      return refresh({ select: { project: p.repo, task: created.id, view: 'flow' } });
    }
    case 'keepAlt': return keepAlt(p, t);
    case 'compare': return compareAlts(p, t);
    case 'askResolve': {
      const term = alive(t.id);
      const text = `Porta dentro questo ramo le modifiche di ${t.base} (git merge ${t.base}), risolvi i conflitti tenendo il comportamento di entrambe le parti, poi rifai i test.`;
      if (!term) throw new A.UserError('Il terminale di Claude è chiuso: riprendi la task, poi riprova.');
      term.show(); term.sendText(text, true);
      return;
    }
    case 'remove': return doRemove(p, t);
    case 'waitFor': {
      const others = p.tasks.filter(x => x.id !== t.id && x.st !== 'merged');
      const items = [{ label: '$(close) Nessuna', id: null }, ...others.map(x => ({ label: x.title, description: x.state, id: x.id }))];
      const pick = await vscode.window.showQuickPick(items, { title: `«${t.title}» deve aspettare…`, placeHolder: 'La task scelta va unita prima di questa' });
      if (pick) { await A.setWaiting(p.repo, t.id, pick.id); await refresh({ simulate: true }); }
      return;
    }
    case 'unwait': await A.setWaiting(p.repo, t.id, null); return refresh({ simulate: true });
    case 'review': {
      A.writeStatus(t.worktree, { ...(t.status || {}), step: 'review', state: 'running', note: 'Revisione indipendente in corso' });
      const term = launchClaude(t, { resume: !terminals.get(t.id) });
      if (!term) return refresh();
      term.sendText(N.prompt(t.engine || currentEngine(), '/maat:review'), true);
      return refresh();
    }
    case 'markDone': A.writeStatus(t.worktree, { step: 'done', state: 'done', note: 'Segnata fatta a mano' }); return refresh({ simulate: true });
    case 'runTests': return runTests(p, t);
    case 'preview': if (!t.preview) return setPreview(p, t); return vscode.commands.executeCommand('simpleBrowser.show', t.preview);
    case 'previewInside': return vscode.commands.executeCommand('simpleBrowser.show', t.preview);
    case 'previewOutside': return vscode.env.openExternal(vscode.Uri.parse(t.preview));
    case 'setPreview': return setPreview(p, t);
  }
}

// Titolo di una bozza: quello della specifica scritta da Claude, se c'è.
function draftTitle(d) { const m = d.spec && d.spec.match(/^#\s+(.+)$/m); return (m && m[1].trim()) || Q.titleOf(d) || 'Bozza senza titolo'; }

// Una riga sola: nel terminale di Claude un a capo invierebbe il messaggio a metà.
function oneLine(s) { return String(s || '').replace(/\s*\r?\n\s*/g, ' ').trim(); }

// ---------------- specifiche ----------------
async function specStart(repo, a) {
  const p = findProject(repo);
  if (!p) throw new A.UserError('Progetto non trovato');
  const depth = A.DEPTHS.includes(a.depth) ? a.depth : 'medium';
  let draftIn = { ...a.draft, depth };
  if (a.voice) {
    const had = Q.fullText(draftIn).trim();
    draftIn = { id: draftIn.id, depth, kind: 'free', fields: { title: (draftIn.fields && draftIn.fields.title) || 'Racconto a voce' }, free: `${VOICE_BRIEF}${had ? `\n\n## Quello che ho già scritto\n\n${had}` : ''}` };
    a = { ...a, how: 'questions' };
  }
  if (!Q.fullText(draftIn).trim()) throw new A.UserError('Scrivi almeno l\'idea, anche in una riga.');
  const rules = p.rules || '';
  if (a.how === 'task') {
    const md = Q.compose(draftIn, { rules });
    const d = await S.saveDraft(p.repo, { ...draftIn, how: 'task' });
    const created = await startTask(p.repo, { request: md, title: Q.titleOf(draftIn), spec: true, mode: a.mode === 'free' ? 'free' : 'change', depth, draftId: d.id, ...startOpts(a) }, false);
    await S.saveDraft(p.repo, { ...d, taskId: created.id });
    await S.logEvent(p.repo, { type: 'spec', draft: d.id, task: created.id, title: created.title, text: 'Specifica scritta da te: task avviata' });
    return refresh({ select: { project: p.repo, task: created.id, view: 'flow' } });
  }
  const mode = a.how === 'brainstorm' ? 'brainstorm' : 'questions';
  await M.ensureExcluded(p.repo);
  const d = await S.saveDraft(p.repo, { ...draftIn, session: true, how: mode, started: Date.now(), sessionId: crypto.randomUUID(), engine: currentEngine() });
  const dir = S.draftWorkDir(p.repo, d.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'brief.md'), Q.compose(d, { depth, mode, rules }));
  for (const f of ['spec.md', 'answers.md']) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* assente */ } }
  S.writeJson(path.join(dir, 'status.json'), a.voice
    ? { step: 'read', state: 'you', note: 'Racconta a voce a Claude cosa vuoi, nel terminale', depth, mode }
    : { step: mode === 'brainstorm' ? 'ideas' : 'read', state: 'running', note: mode === 'brainstorm' ? 'Claude legge il codice e prepara delle idee' : 'Claude legge l\'idea e il codice coinvolto', depth, mode });
  if (!a.voice) await S.logEvent(p.repo, { type: 'spec', draft: d.id, title: Q.titleOf(d), text: mode === 'brainstorm' ? 'Brainstorming avviato' : `Domande avviate (profondità ${({ minimal: 'minima', medium: 'media', deep: 'massima' })[depth]})` });
  launchDraft(p, d);
  if (a.voice) {
    await S.logEvent(p.repo, { type: 'spec', draft: d.id, title: Q.titleOf(d), text: 'Racconto a voce avviato' });
    await refresh({ select: { project: p.repo, draft: d.id, view: 'draft' } });
    return voice(p.repo, { kind: 'draft', id: d.id });
  }
  post({ type: 'toast', text: mode === 'brainstorm' ? 'Brainstorming avviato: le idee arrivano qui' : 'Claude legge e prepara le domande' });
  return refresh({ select: { project: p.repo, draft: d.id, view: 'specs' } });
}

async function draftToTask(repo, a) {
  const p = findProject(repo);
  const d = p && p.drafts.find(x => x.id === a.id);
  if (!d) throw new A.UserError('La bozza non esiste più');
  // La specifica si rilegge dal disco ora: l'utente può averla ritoccata nell'editor dopo l'ultimo aggiornamento.
  const specPath = path.join(S.draftWorkDir(p.repo, d.id), 'spec.md');
  const open = vscode.workspace.textDocuments.find(x => x.isDirty && path.normalize(x.uri.fsPath).toLowerCase() === path.normalize(specPath).toLowerCase());
  if (open) {
    const ok = await vscode.window.showWarningMessage('La specifica ha modifiche non salvate nell\'editor.', { modal: true }, 'Salva e continua');
    if (!ok) return;
    await open.save();
  }
  try { d.spec = fs.readFileSync(specPath, 'utf8'); } catch { /* resta quella letta */ }
  if (!d.spec) throw new A.UserError('La specifica non è ancora pronta.');
  const title = (d.spec.match(/^#\s+(.+)$/m) || [])[1] || Q.titleOf(d) || 'Task';
  const created = await startTask(p.repo, { request: d.spec, title: title.trim().slice(0, 80), spec: true, mode: a.mode === 'free' ? 'free' : 'change', depth: A.DEPTHS.includes(a.depth) ? a.depth : 'minimal', draftId: d.id, ...startOpts(a) }, false);
  await S.saveDraft(p.repo, { ...(await S.getDraft(p.repo, d.id)), taskId: created.id });
  const t = alive('d:' + d.id); if (t) { t.dispose(); terminals.delete('d:' + d.id); }
  await S.logEvent(p.repo, { type: 'spec', draft: d.id, task: created.id, title: created.title, text: 'La specifica è diventata una task' });
  return refresh({ select: { project: p.repo, task: created.id, view: 'flow' } });
}

async function draftDelete(repo, id) {
  const p = findProject(repo);
  const d = p && p.drafts.find(x => x.id === id);
  if (!d) return;
  const ok = await vscode.window.showWarningMessage(`Eliminare la bozza «${Q.titleOf(d) || 'senza titolo'}»?`, { modal: true, detail: d.taskId ? 'La task creata da questa specifica resta.' : 'Il testo, le domande e le risposte vanno persi.' }, 'Elimina');
  if (!ok) return;
  const t = alive('d:' + id); if (t) { t.dispose(); terminals.delete('d:' + id); }
  await S.deleteDraft(p.repo, id, p.repo);
  await refresh({ select: { project: p.repo, draft: null } });
}

// Risposte dal modulo del pannello: un file di risposte e una riga nel terminale di Claude.
async function sendAnswers(repo, a) {
  const p = findProject(repo);
  if (!p) throw new A.UserError('Progetto non trovato');
  let item, key, cwd, answersPath, statusPath;
  if (a.target === 'draft') {
    item = p.drafts.find(x => x.id === a.id);
    if (!item) throw new A.UserError('La bozza non esiste più');
    key = 'd:' + item.id; cwd = p.repo;
    const dir = S.draftWorkDir(p.repo, item.id);
    answersPath = path.join(dir, 'answers.md'); statusPath = path.join(dir, 'status.json');
  } else {
    item = p.tasks.find(x => x.id === a.id);
    if (!item) throw new A.UserError('La task non esiste più');
    key = item.id; cwd = item.worktree;
    answersPath = path.join(item.worktree, '.maat', 'studio', 'answers.md'); statusPath = path.join(item.worktree, '.maat', 'status.json');
  }
  const md = S.answersMarkdown(item.questions || [], a.answers || {}, a.extra || {});
  const rel = S.writeAnswers({ answersPath, statusPath, cwd, md });
  const line = `Ho risposto nel pannello di Maat Studio: leggi ${rel} e continua.`;
  const term = alive(key);
  if (term) { term.show(); term.sendText(line, true); }
  // Sessione chiusa (VS Code riaperto, terminale chiuso): le risposte sono già nel file; Claude riparte e le legge.
  else if (a.target === 'draft') launchDraft(p, item, { resume: true, say: line });
  else launchClaude(item, { resume: true, say: line });
  post({ type: 'answersSent', key: `${a.target}:${a.id}` });
  const n = (item.questions || []).length;
  await S.logEvent(p.repo, { type: 'answer', ...(a.target === 'draft' ? { draft: item.id } : { task: item.id }), title: item.title || draftTitle(item), text: `Risposte inviate${n ? ` a ${n} domand${n > 1 ? 'e' : 'a'}` : ''}` });
  post({ type: 'toast', text: 'Risposte inviate a Claude' });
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
    const go = await vscode.window.showInformationMessage(`${p.name} non è collegato a un repository remoto (GitHub, GitLab…).`, { modal: true, detail: 'VS Code lo collega e lo pubblica per te: «Pubblica ramo» nel Controllo del codice sorgente.' }, 'Pubblica con VS Code');
    if (go) await vscode.commands.executeCommand('git.publish').then(undefined, () => vscode.commands.executeCommand('workbench.view.scm'));
    return;
  }
  let cmd;
  if (what === 'push') {
    const target = sy.upstream || `${sy.remote}/${sy.branch}`;
    const n = sy.upstream ? (sy.ahead === 1 ? '1 commit' : `${sy.ahead} commit`) : `il ramo ${sy.branch}`;
    const ok = await vscode.window.showWarningMessage(`Inviare ${n} a ${target}?`, { modal: true, detail: `Esce da questo computer: chi ha accesso a ${sy.remote} lo vedrà.${sy.behind ? ` Attenzione: ci sono ${sy.behind} commit da ricevere, Git potrebbe rifiutare l'invio finché non li ricevi.` : ''}` }, 'Invia');
    if (!ok) return;
    cmd = sy.upstream ? 'git push' : `git push -u ${sy.remote} ${sy.branch}`;
  } else cmd = 'git pull --ff-only';
  const term = vscode.window.createTerminal({ name: `Maat · ${what === 'push' ? 'Invia' : 'Ricevi'} · ${p.name}`, cwd: p.repo, iconPath: new vscode.ThemeIcon(what === 'push' ? 'cloud-upload' : 'cloud-download') });
  term.show();
  term.sendText(cmd);
  await S.logEvent(p.repo, { type: what, text: what === 'push' ? `Invio: ${cmd}` : `Ricezione: ${cmd}` });
  setTimeout(() => refresh(), 4000);
}

async function setTestCommand(repo) {
  const p = findProject(repo);
  if (!p) return;
  const cur = p.testCommand, auto = p.testCommandAuto;
  const found = S.testCandidates(p.repo);
  const EXAMPLES = [['npm test', 'JavaScript/TypeScript con npm'], ['python -m pytest -q', 'Python con pytest'], ['go test ./...', 'Go'], ['cargo test', 'Rust'], ['dotnet test', '.NET'], ['pio test -e native', 'Arduino/PlatformIO, test sul PC'], ['make test', 'progetti con un Makefile']];
  const items = [];
  const mark = c => c === cur ? (auto ? ' ✓ in uso (riconosciuto)' : ' ✓ in uso') : '';
  if (found.length) {
    items.push({ label: 'Trovati in questo progetto', kind: vscode.QuickPickItemKind.Separator });
    found.forEach((c, i) => items.push({ label: `${i === 0 ? '$(sparkle) ' : '$(beaker) '}${c.cmd}`, description: (i === 0 ? 'consigliato' : '') + mark(c.cmd), detail: `Perché: ${c.why}`, cmd: c.cmd }));
  }
  items.push({ label: found.length ? 'Altro' : 'Non ho riconosciuto comandi di test in questo progetto', kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: '$(edit) Scrivi un altro comando…', detail: 'Qualunque comando da terminale; si esegue nella cartella della task e il risultato (verde/rosso) dipende dal codice di uscita.', custom: true });
  if (!auto) items.push({ label: '$(wand) Riconoscilo da solo', detail: 'Toglie la tua scelta: Maat Studio usa il comando che riconosce nella radice del progetto, se c\'è.', clear: true });
  items.push({ label: 'Esempi', kind: vscode.QuickPickItemKind.Separator });
  for (const [c, w] of EXAMPLES) if (!found.some(f => f.cmd === c)) items.push({ label: `$(lightbulb) ${c}`, description: w + mark(c), cmd: c, example: true });
  const pick = await vscode.window.showQuickPick(items, { title: `Comando dei test di ${p.name}`, placeHolder: cur ? `Ora: ${cur}${auto ? ' (riconosciuto)' : ''}. Scegline uno o scrivine un altro` : 'Scegli il comando che esegue i test del progetto', matchOnDetail: true });
  if (!pick) return;
  let v;
  if (pick.clear) v = '';
  else if (pick.custom || pick.example) {
    v = await vscode.window.showInputBox({ title: `Comando dei test di ${p.name}`, prompt: 'Si esegue nella cartella della task: esce con 0 = verdi, altrimenti rossi.', value: pick.cmd || (auto ? '' : cur || ''), placeHolder: 'per esempio npm test' });
    if (v === undefined || !v.trim()) return;
  } else v = pick.cmd;
  const s = await S.loadSettings(p.repo);
  if (v.trim()) s.testCommand = v.trim(); else delete s.testCommand;
  await S.saveSettings(p.repo, s);
  post({ type: 'toast', text: v.trim() ? `Test di ${p.name}: ${v.trim()}` : `Test di ${p.name}: li riconosce Maat Studio` });
  return refresh();
}

async function runTests(p, t) {
  if (!t.worktree) throw new A.UserError('La task non ha ancora un worktree.');
  const cmd = p.testCommand;
  if (!cmd) { await setTestCommand(p.repo); return; }
  const k = `${p.repo}|${t.id}`;
  if (runningTests.has(k)) { post({ type: 'toast', text: 'I test sono già in corso' }); return; }
  runningTests.add(k);
  post({ type: 'toast', text: `Test in corso: ${cmd}` });
  await refresh();
  out.appendLine(`\n─── Test di «${t.title}»: ${cmd} (${t.worktree})`);
  let r;
  try { r = await S.runCommand(t.worktree, cmd, { onData: s => out.append(s) }); }
  finally { runningTests.delete(k); }
  const sum = S.summarizeTests(r.tail);
  await S.saveTestRun(p.repo, t.id, { ...r, ...sum, tail: r.tail.slice(-6000) });
  await S.logEvent(p.repo, { type: 'tests', task: t.id, title: t.title, ok: r.ok, text: `Test ${r.ok ? 'verdi' : 'rossi'}${sum.passed != null ? ` · ${sum.passed} passati` : ''}${sum.failed ? ` · ${sum.failed} falliti` : ''} · ${Math.round(r.ms / 1000)} s` });
  out.appendLine(`─── Esito: ${r.ok ? 'verdi' : `rossi (uscita ${r.code})`} in ${Math.round(r.ms / 1000)} s`);
  if (!r.ok) vscode.window.showWarningMessage(`Test rossi per «${t.title}».`, 'Mostra l\'uscita', 'Chiedi a Claude di correggere').then(b => {
    if (b === 'Mostra l\'uscita') out.show(true);
    if (b === 'Chiedi a Claude di correggere') { const term = alive(t.id); if (term) { term.show(); term.sendText(`I test (${cmd}) sono rossi: trova la causa, correggila e rifai i test.`, true); } }
  });
  else post({ type: 'toast', text: 'Test verdi' });
  return refresh();
}

async function setPreview(p, t) {
  const url = await vscode.window.showInputBox({ title: `Anteprima di «${t.title}»`, prompt: 'Indirizzo dell\'app avviata nel worktree della task', value: t.preview || 'http://localhost:5173', validateInput: v => /^https?:\/\/\S+$/.test(v) ? null : 'Un indirizzo che inizia con http:// o https://' });
  if (url === undefined) return;
  const reg = await M.loadRegistry(p.repo);
  const r = reg.tasks.find(x => x.id === t.id); if (r) { r.preview = url; await M.saveRegistry(p.repo, reg); }
  await refresh();
}

async function pickDiff(t) {
  const files = t.files.filter(f => !f.planned);
  if (!files.length) { vscode.window.showInformationMessage('Ancora nessun file cambiato.'); return; }
  if (files.length === 1) return openDiff(t, files[0].file);
  const pick = await vscode.window.showQuickPick(files.map(f => ({ label: f.file, description: `${{ M: 'modificato', A: 'aggiunto', D: 'cancellato' }[f.status] || ''}${f.add != null ? `  +${f.add} −${f.del || 0}` : ''}` })), { title: `Differenze di «${t.title}» rispetto a ${t.base}` });
  if (pick) return openDiff(t, pick.label);
}

async function openDiff(t, file) {
  const left = vscode.Uri.from({ scheme: BASE_SCHEME, path: '/' + file, query: JSON.stringify({ wt: t.worktree, base: t.base }) });
  const right = vscode.Uri.file(path.join(t.worktree, file));
  return vscode.commands.executeCommand('vscode.diff', left, right, `${file} · ${t.base} ↔ «${t.title}»`);
}

class BaseContent {
  async provideTextDocumentContent(uri) {
    const q = JSON.parse(uri.query);
    const file = uri.path.replace(/^\//, '');
    const mb = await G.git(q.wt, ['merge-base', 'HEAD', q.base], { allowFail: true });
    const rev = mb.code === 0 ? mb.stdout.trim() : q.base;
    const r = await G.git(q.wt, ['show', `${rev}:${file}`], { allowFail: true });
    return r.code === 0 ? r.stdout : '';
  }
}

async function doMerge(p, t, extra = '') {
  const c = await A.mergeCheck(p.repo, t.id);
  if (c.problems.length) {
    const choice = c.conflicts.length
      ? await vscode.window.showWarningMessage(`Non posso unire «${t.title}»: ${c.problems.join(' ')}`, { modal: true }, 'Chiedi a Claude di risolvere')
      : await vscode.window.showWarningMessage(`Non posso unire «${t.title}»: ${c.problems.join(' ')}`, { modal: true });
    if (choice) await onMessage({ type: 'action', action: 'askResolve', project: p.repo, id: t.id });
    return;
  }
  const n = t.files.filter(f => !f.planned).length;
  const last = (t.testRuns || []).slice(-1)[0];
  const tests = last ? (last.ok ? `Ultimi test: verdi (${new Date(last.at).toLocaleTimeString()}). ` : 'ATTENZIONE: gli ultimi test eseguiti erano rossi. ') : '';
  const ok = await vscode.window.showWarningMessage(
    `Unire «${t.title}» in ${c.base}?`,
    { modal: true, detail: `${n} file, +${t.adds || 0} −${t.dels || 0} righe. ${(t.outOfPlan || []).length ? `Fuori dal piano: ${t.outOfPlan.join(', ')}. ` : ''}${tests}${c.dirty ? 'Le modifiche della task vengono prima salvate in un commit sul suo ramo. ' : ''}Poi: git merge --no-ff ${t.branch} nella cartella principale. La simulazione dice che è pulita.${extra ? `\n\n${extra}` : ''}` },
    'Unisci');
  if (!ok) return;
  const r = await busy('Unisco…', () => A.mergeTask(p.repo, t.id));
  const term = terminals.get(t.id);
  const next = await vscode.window.showInformationMessage(`«${t.title}» è unita in ${r.base} (${r.commit.slice(0, 8)}).`, 'Togli worktree e ramo', 'Più tardi');
  if (next === 'Togli worktree e ramo') { if (term) { term.dispose(); terminals.delete(t.id); } await busy('Tolgo il worktree…', () => A.removeTask(p.repo, t.id)); }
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
  if (group.length < 2) { vscode.window.showInformationMessage('Servono almeno due proposte ancora aperte da confrontare.'); return; }
  const f = S.compareFile(p.repo, root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  try { fs.unlinkSync(f); } catch { /* nessun verdetto precedente */ }
  const all = p.tasks.filter(x => (x.altOf || x.id) === root).sort((a, b) => a.created - b.created);
  const items = group.map(x => ({ n: all.indexOf(x) + 1, branch: x.branch, worktree: x.worktree }));
  const title = t.title.replace(/ · proposta \d+$/, '');
  openTerminal(key, `Maat · confronto · ${title}`, p.repo, [S.comparePrompt({ title, base: p.base, items, rel: S.compareRel(root) })]);
  await S.logEvent(p.repo, { type: 'compare', task: root, title, text: `Confronto di ${items.length} proposte chiesto a Claude` });
  post({ type: 'toast', text: 'Claude confronta le proposte: il verdetto compare qui quando ha finito' });
  return refresh();
}

// Tieni una proposta: la unisce (con i soliti controlli), poi offre di scartare le altre della stessa richiesta.
async function keepAlt(p, t) {
  const rest = ((findProject(p.repo) || {}).tasks || []).filter(o => (t.alts || []).includes(o.id) && o.st !== 'merged');
  await doMerge(p, t, rest.length ? `Proposta scelta. Le altre (${rest.map(o => `«${o.title}»`).join(', ')}) per ora restano: dopo l'unione ti chiedo se scartarle.` : '');
  const x = (await M.loadRegistry(p.repo)).tasks.find(r => r.id === t.id);
  if (x && !x.merged) return refresh(); // annullata o non unibile
  await refresh();
  const others = ((findProject(p.repo) || {}).tasks || []).filter(o => (t.alts || []).includes(o.id) && o.st !== 'merged');
  if (!others.length) return;
  const ok = await vscode.window.showWarningMessage(others.length === 1 ? `Scartare l'altra proposta, «${others[0].title}»?` : `Scartare le altre ${others.length} proposte?`,
    { modal: true, detail: `${others.map(o => `· ${o.title} (ramo ${o.branch})`).join('\n')}\n\nWorktree e rami vengono eliminati, con le loro modifiche.` }, 'Scarta');
  if (!ok) return;
  for (const o of others) {
    const term = terminals.get(o.id);
    if (term) { term.dispose(); terminals.delete(o.id); }
    await busy(`Scarto «${o.title}»…`, () => A.removeTask(p.repo, o.id, { force: true }));
  }
  return refresh({ simulate: true });
}

async function doRemove(p, t) {
  const merged = t.st === 'merged';
  const ok = await vscode.window.showWarningMessage(`${merged ? 'Togliere' : 'Eliminare'} «${t.title}»?`, { modal: true, detail: `Rimuove il worktree ${t.worktree || ''} e il ramo ${t.branch}.${merged ? '' : ' Se ci sono modifiche non unite ti chiedo una seconda conferma.'}` }, merged ? 'Togli' : 'Elimina');
  if (!ok) return;
  const term = terminals.get(t.id);
  if (term) { term.dispose(); terminals.delete(t.id); }
  try { await busy('Rimuovo…', () => A.removeTask(p.repo, t.id)); }
  catch (e) {
    if (!(e instanceof A.UserError)) throw e;
    const force = await vscode.window.showWarningMessage(e.message, { modal: true, detail: 'Le modifiche non unite andranno perse e non si possono recuperare.' }, 'Elimina comunque');
    if (force) await busy('Rimuovo…', () => A.removeTask(p.repo, t.id, { force: true }));
  }
}

// ---------------- albero nella barra laterale ----------------
class TreeProvider {
  constructor() { this.ev = new vscode.EventEmitter(); this.onDidChangeTreeData = this.ev.event; }
  changed() { this.ev.fire(); }
  getTreeItem(e) { return e; }
  getChildren(el) {
    const COLOR = { run: 'charts.blue', you: 'charts.yellow', done: 'charts.green', block: 'charts.purple', stop: 'charts.red', merged: 'charts.green', draft: 'descriptionForeground', ready: 'charts.green', task: 'charts.green' };
    const ICON = { run: 'sync~spin', you: 'bell-dot', done: 'pass-filled', block: 'debug-pause', stop: 'error', merged: 'git-merge', draft: 'edit', ready: 'checklist', task: 'arrow-right' };
    const LABEL = { run: 'Claude sta lavorando', you: 'Aspetta te', done: 'Fatta', block: 'In attesa', stop: 'Ferma', merged: 'Unita' };
    const DLABEL = { draft: 'bozza', run: 'Claude ci lavora', you: 'domande per te', stop: 'ferma', ready: 'specifica pronta', task: 'diventata task' };
    const PH = ['Piano', 'Codice e test', 'Revisione', 'Prova reale', 'Fatta'];
    if (!el) {
      return model.projects.map(p => {
        const it = new vscode.TreeItem(p.name, vscode.TreeItemCollapsibleState.Expanded);
        const act = p.tasks.filter(t => t.st !== 'merged').length;
        it.description = p.error ? 'errore' : `${act} task${p.percent != null ? ` · ${p.percent}%` : ''}`;
        it.tooltip = p.repo; it.iconPath = new vscode.ThemeIcon('repo'); it.contextValue = 'project'; it.repo = p.repo;
        it.command = { command: 'maatStudio.open', title: 'Apri', arguments: [{ project: p.repo, view: 'overview' }] };
        return it;
      });
    }
    const p = model.projects.find(x => x.repo === el.repo);
    if (!p) return [];
    const tasks = p.tasks.filter(t => t.st !== 'merged').map(t => {
      const it = new vscode.TreeItem(t.title, vscode.TreeItemCollapsibleState.None);
      it.description = `${t.percent}% · ${PH[t.at]} · ${t.altState === 'superseded' ? 'superata, da scartare' : t.altState === 'choose' && t.st === 'done' ? 'proposta da scegliere' : LABEL[t.st]}`;
      it.tooltip = new vscode.MarkdownString(`**${t.title}**\n\n${t.state}\n\n${t.now ? `Adesso: ${t.now}\n\n` : ''}\`${t.branch}\``);
      it.iconPath = new vscode.ThemeIcon(ICON[t.st], new vscode.ThemeColor(COLOR[t.st]));
      it.command = { command: 'maatStudio.open', title: 'Apri', arguments: [{ project: p.repo, task: t.id, view: 'flow' }] };
      return it;
    });
    const drafts = (p.drafts || []).filter(d => d.st !== 'task').map(d => {
      const it = new vscode.TreeItem(draftTitle(d), vscode.TreeItemCollapsibleState.None);
      it.description = `specifica · ${DLABEL[d.st] || ''}`;
      it.iconPath = new vscode.ThemeIcon(ICON[d.st] || 'edit', new vscode.ThemeColor(COLOR[d.st] || 'descriptionForeground'));
      it.command = { command: 'maatStudio.open', title: 'Apri', arguments: [{ project: p.repo, draft: d.id, view: 'specs' }] };
      return it;
    });
    return [...tasks, ...drafts];
  }
}

// ---------------- attivazione ----------------
function activate(context) {
  ctx = context;
  treeProvider = new TreeProvider();
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusItem.command = 'maatStudio.open';
  adoptTerminals();
  context.subscriptions.push(
    out, statusItem,
    vscode.window.registerTreeDataProvider('maatStudio.tasks', treeProvider),
    vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, new BaseContent()),
    vscode.commands.registerCommand('maatStudio.open', sel => openPanel(sel)),
    // Pannello nuovo: lo script non è ancora pronto, l'editor si apre al suo «ready». Pannello già aperto: subito.
    vscode.commands.registerCommand('maatStudio.newTask', () => { const had = !!panel; openPanel(); if (had) post({ type: 'newSpec' }); else panel._newSpec = true; }),
    vscode.commands.registerCommand('maatStudio.report', () => openReport()),
    vscode.commands.registerCommand('maatStudio.inbox', () => openPanel({ project: '*', view: 'inbox' })),
    vscode.commands.registerCommand('maatStudio.addProject', () => addProject().catch(showError)),
    vscode.commands.registerCommand('maatStudio.removeProject', it => it && it.repo && removeProject(it.repo)),
    vscode.commands.registerCommand('maatStudio.dictationDone', () => finishDictation(true)),
    vscode.commands.registerCommand('maatStudio.micStop', () => micStop()),
    vscode.commands.registerCommand('maatStudio.dictateStop', () => dictateStop().catch(showError)),
    vscode.commands.registerCommand('maatStudio.setOpenAIKey', () => setOpenAIKey().catch(showError)),
    { dispose: () => V.stopHelper() },
    vscode.commands.registerCommand('maatStudio.welcome', () => openPanel({ project: '*', view: 'welcome' })),
    vscode.commands.registerCommand('maatStudio.checkUpdate', () => checkUpdate(true).catch(showError)),
    vscode.commands.registerCommand('maatStudio.setup', () => setupAll((model.projects[0] || {}).repo).catch(showError)),
    { dispose: stopWatchSaid },
    vscode.commands.registerCommand('maatStudio.refresh', () => refresh({ simulate: true })),
    vscode.window.onDidCloseTerminal(term => {
      for (const [id, t] of terminals) if (t === term) {
        terminals.delete(id);
        const code = term.exitStatus && term.exitStatus.code;
        if (id === VOICE_KEY && code && Date.now() - micStartedAt < 20000) micFailed(code).catch(e => out.appendLine(e.message));
        refresh();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => refresh({ simulate: true })),
    { dispose: () => pollTimer && clearInterval(pollTimer) },
  );
  const watcher = vscode.workspace.createFileSystemWatcher('**/.maat/**/status.json');
  watcher.onDidChange(() => refresh()); watcher.onDidCreate(() => refresh());
  context.subscriptions.push(watcher);
  refreshKey().catch(() => {});
  refresh({ simulate: true }).catch(e => out.appendLine(e.stack || e.message));
  startPolling();
  const upTimer = setTimeout(() => checkUpdate().catch(e => out.appendLine(e.message)), Number(process.env.MAAT_STUDIO_UPDATE_DELAY_MS) || 15000);
  if (upTimer.unref) upTimer.unref();
  context.subscriptions.push({ dispose: () => clearTimeout(upTimer) });
  // per i test d'integrazione in un VS Code vero
  return { _test: { onMessage, refresh, model: () => model, terminals, treeProvider, checkUpdate } };
}

function deactivate() {}

module.exports = { activate, deactivate, _voice: { writeVoiceFiles, micArgs, hookOutput } };

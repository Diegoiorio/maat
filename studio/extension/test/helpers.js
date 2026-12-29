'use strict';
// Un VS Code finto, quanto basta per caricare extension.js e guardare cosa fa.
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');

function fakeVscode(repo, answers) {
  // Una cartella di Claude Code finta, con Maat installato per l'utente: i test non leggono quella vera.
  // Chi vuole provare l'assenza di Maat imposta MAAT_STUDIO_CLAUDE_HOME prima di chiamare fakeVscode.
  // Claude Code vero, partito con «--session-id X», scrive il trascritto X.jsonl: il finto fa lo stesso (vuoto), così
  // «Riprendi» trova la conversazione come nella realtà (extension.js claudeSessionGone).
  const startedSession = o => {
    try {
      const a = (o && o.shellArgs) || [], i = a.indexOf('--session-id');
      if (i < 0 || !o.cwd) return;
      const SE = require('../lib/sessions'), root = SE.projectsRoot();
      if (!root || !require('fs').existsSync(root)) return;
      const d = require('path').join(root, SE.encodeCwd(String(o.cwd.fsPath || o.cwd)));
      require('fs').mkdirSync(d, { recursive: true });
      const f = require('path').join(d, `${a[i + 1]}.jsonl`);
      if (!require('fs').existsSync(f)) require('fs').writeFileSync(f, '');
    } catch { /* solo per i test */ }
  };
  if (!process.env.MAAT_STUDIO_CLAUDE_HOME) {
    const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-claude-')));
    fs.mkdirSync(path.join(h, 'plugins'));
    fs.writeFileSync(path.join(h, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.1.0' }] } }));
    process.env.MAAT_STUDIO_CLAUDE_HOME = h;
  }
  // anche la cartella delle sessioni è finta (e c'è, come dopo il primo avvio di Claude Code): senza, i test leggerebbero
  // ~/.claude/projects della macchina, che sul runner della CI non esiste. Chi prova l'installazione pulita la imposta.
  if (!process.env.MAAT_STUDIO_CLAUDE_PROJECTS) {
    process.env.MAAT_STUDIO_CLAUDE_PROJECTS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-sessioni-')));
    try { require('../lib/sessions')._reset(); } catch { /* non ancora caricato */ }
  }
  // la finestrella del microfono non apre il Chrome vero: chi la prova imposta il suo browser finto
  if (process.env.MAAT_STUDIO_BROWSER === undefined) process.env.MAAT_STUDIO_BROWSER = '';
  if (process.env.MAAT_STUDIO_ENTER_MS === undefined) process.env.MAAT_STUDIO_ENTER_MS = '5'; // l'Invio separato dal testo, senza aspettare
  const posted = [], terminals = [], executed = [], shown = [], buttons = [];
  let onMsg = null;
  const ev = () => { const fns = []; const f = fn => { fns.push(fn); return { dispose() {} }; }; f.fire = x => fns.forEach(g => g(x)); return f; };
  const closeEv = ev();
  const Uri = {
    file: p => ({ fsPath: p, path: p, scheme: 'file', toString: () => 'file://' + p }),
    joinPath: (u, ...s) => Uri.file(path.join(u.fsPath, ...s)),
    parse: s => ({ toString: () => s }),
    from: o => o,
  };
  // Una risposta può essere { match, reply }: vale solo per la domanda che corrisponde, e le altre (per esempio una notifica
  // arrivata prima su una macchina lenta) non la consumano. reply può essere una funzione: gira mentre la domanda è aperta
  // (per simulare che cosa cambia mentre l'utente decide) e ne restituisce la risposta.
  const ask = async (msg, o, ...rest) => {
    shown.push(msg);
    buttons.push({ msg, items: [o, ...rest].filter(x => typeof x === 'string') });
    if (o && typeof o === 'object' && o.detail) shown.push('DETTAGLIO ' + o.detail);
    const a = answers[0];
    if (a && typeof a === 'object' && a.match instanceof RegExp) { if (!a.match.test(msg)) return undefined; answers.shift(); const r = a.reply; return typeof r === 'function' ? r(msg, o) : r; }
    return answers.shift();
  };
  // Documenti ed editor di testo, quanto basta: un documento senza nome con il suo testo, gli editor visibili.
  const editors = [];
  const mkDoc = text => ({ text, isDirty: false, getText() { return this.text; }, get lineCount() { return this.text.split('\n').length; }, lineAt(i) { const l = this.text.split('\n')[i] || ''; return { range: { end: { line: i, character: l.length } } }; } });
  const vscode = {
    Uri, ViewColumn: { One: 1, Beside: -2 }, ProgressLocation: { Notification: 15 }, QuickPickItemKind: { Separator: -1, Default: 0 }, Selection: class { constructor(a, b) { this.anchor = a; this.active = b; } }, StatusBarAlignment: { Left: 1 }, TreeItemCollapsibleState: { None: 0, Expanded: 2 },
    ThemeIcon: class { constructor(id, c) { this.id = id; this.color = c; } }, ThemeColor: class { constructor(id) { this.id = id; } },
    MarkdownString: class { constructor(s) { this.value = s; } },
    // segni nell'editor (lib/marks.js): decorazioni, riquadri e CodeLens, registrati per guardarli
    Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
    Hover: class { constructor(c) { this.contents = c; } }, CodeLens: class { constructor(r, c) { this.range = r; this.command = c; } },
    OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
    languages: { registerHoverProvider: (s, p) => { vscode._hover = p; return { dispose() {} }; }, registerCodeLensProvider: (s, p) => { vscode._lenses = p; return { dispose() {} }; } },
    TreeItem: class { constructor(label, st) { this.label = label; this.collapsibleState = st; } },
    EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
    window: {
      terminals: [],
      createOutputChannel: () => ({ appendLine: l => process.env.DEBUG && console.log(l), append: l => process.env.DEBUG && process.stdout.write(l), show() {}, dispose() {} }),
      createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }),
      createTextEditorDecorationType: o => ({ options: o, dispose() {} }),
      registerTreeDataProvider: () => ({ dispose() {} }),
      createTerminal: o => { startedSession(o); const t = { creationOptions: o, exitStatus: undefined, sent: [], keys: [], shows: [], show(keep) { this.shows.push(keep === true); }, sendText(x, run) { const prev = this.keys[this.keys.length - 1]; this.keys.push([x, run]); if (x !== '\r' || !prev || prev[0] === ' ') this.sent.push(x); }, /* l'Invio di sayLine (dopo un testo) non conta: sent resta l'elenco delle righe; quello del microfono (dopo lo Spazio) sì */ dispose() { this.exitStatus = { code: 0 }; closeEv.fire(this); } }; terminals.push(t); return t; },
      createWebviewPanel: () => ({
        webview: { cspSource: 'vscode-resource:', asWebviewUri: u => u.fsPath, postMessage: m => { posted.push(m); return Promise.resolve(true); }, onDidReceiveMessage: fn => { onMsg = fn; return { dispose() {} }; }, html: '' },
        onDidDispose: () => ({ dispose() {} }), reveal() {},
      }),
      showInformationMessage: ask, showWarningMessage: ask, showErrorMessage: async m => { shown.push('ERRORE ' + m); },
      showQuickPick: async () => answers.shift(), showInputBox: async () => answers.shift(), showOpenDialog: async () => answers.shift(),
      onDidCloseTerminal: closeEv,
      visibleTextEditors: editors,
      withProgress: async (o, fn) => { const tok = { isCancellationRequested: false }; vscode._progress = { o, tok, msgs: [] }; return fn({ report: x => vscode._progress.msgs.push(x.message) }, tok); },
      showTextDocument: async (doc, o = {}) => { let e = editors.find(x => x.document === doc); if (!e) { e = { document: doc, viewColumn: o.viewColumn, selection: null }; editors.push(e); } vscode._active = e; return e; },
    },
    workspace: {
      workspaceFolders: [{ uri: Uri.file(repo) }],
      textDocuments: [],
      openTextDocument: async o => mkDoc(String((o && o.content) || '')),
      getConfiguration: () => ({ update: async (k, v) => { vscode._config[k] = v; }, get: (k, d) => k === 'claudePath' ? (vscode._config.claudePath !== undefined ? vscode._config.claudePath : 'claude-finto') : k in vscode._config ? vscode._config[k] : d }),
      registerTextDocumentContentProvider: () => ({ dispose() {} }),
      createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, dispose() {} }),
      onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
    },
    commands: { registerCommand: (id, fn) => { vscode._cmds[id] = fn; return { dispose() {} }; }, executeCommand: async (...a) => {
      executed.push(a);
      if (a[0] === 'workbench.action.revertAndCloseActiveEditor' && vscode._active) { editors.splice(editors.indexOf(vscode._active), 1); vscode._active = null; }
      if (vscode._onCommand) return vscode._onCommand(...a);
    } },
    extensions: { getExtension: () => undefined },
    env: { openExternal: async u => executed.push(['openExternal', u.toString()]), clipboard: { writeText: async t => executed.push(['clipboard', t]) } },
    // il controllo degli aggiornamenti andrebbe su GitHub: spento, tranne nei test che lo provano
    _cmds: {}, _config: { updates: false, language: 'it', autoFixTests: false, autoMerge: false, autoResume: false }, // i test esistenti leggono i testi in italiano; il ciclo test → correzione e l'unione automatica li accendono i loro test
  };
  return { vscode, posted, terminals, executed, shown, buttons, send: m => onMsg(m) };
}

// Gli argomenti di avvio di una task senza gli agganci (--settings <file>), che ci sono per ogni task con Claude.
const taskArgs = a => { let x = a[0] === '--settings' ? a.slice(2) : a; if (x[0] === '--session-id') x = x.slice(2); return x; };
const PANEL_ROOT = path.join(__dirname, '..');
// Il pannello in una vm, con gli script che carica extension.js (in italiano): run(espressione) dentro il pannello.
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
function panelVm() {
  const listeners = [], posted = [];
  const ctx = vm.createContext({ document: any(), addEventListener: (k, f) => { if (k === 'message') listeners.push(f); }, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1280, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  ctx.acquireVsCodeApi = () => ({ postMessage: m => posted.push(m), getState: () => null, setState() {} });
  const src = fs.readFileSync(path.join(PANEL_ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(PANEL_ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("if (window.MaatI18n) window.MaatI18n.setLang('it')", ctx); // i testi del pannello in italiano, come nel codice
  return { run: expr => vm.runInContext(expr, ctx), ctx, listeners, posted };
}
// Diagnostica delle attese dei test (solo test): un'attesa che dura più di 30 s stampa ogni 30 s, su stderr, cosa
// aspetta e lo stato rilevante (state: funzione, chiamata solo allora). Non cambia tempi, asserzioni né esiti.
function waitWatch(what, state) {
  const t0 = Date.now();
  const iv = setInterval(() => {
    let s; try { s = state(); } catch (e) { s = { errore: e.message }; }
    console.error(`# attesa da ${Math.round((Date.now() - t0) / 1000)} s: ${String(what).slice(0, 200)} · ${JSON.stringify(s)}`);
  }, 30000);
  if (iv.unref) iv.unref();
  return () => clearInterval(iv);
}
// Lo stato del pannello finto per waitWatch: le task, l'unione automatica (in coda, in unione, ritentativi), gli ultimi
// messaggi e avvisi.
function panelState(f) {
  const m = f.posted.filter(x => x.type === 'model').pop();
  const p = m && m.data && m.data.projects && m.data.projects[0];
  return {
    tasks: p ? (p.tasks || []).map(x => ({ title: x.title, st: x.st, tests: x.testState, ok: x.lastTest ? x.lastTest.ok : null, skip: !!x.testSkip })) : null,
    auto: p ? p.autoMerge : null,
    toasts: f.posted.filter(x => x.type === 'toast').slice(-4).map(x => String(x.text).slice(0, 140)),
    shown: (f.shown || []).slice(-4).map(x => String(x).slice(0, 160)),
  };
}
module.exports = { taskArgs, fakeVscode, panelVm, waitWatch, panelState };

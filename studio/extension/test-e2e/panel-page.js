'use strict';
// Level 2: static pages of the REAL panel, for a real browser (Chrome DevTools) — see test-e2e/README.md.
//   node test-e2e/panel-page.js --work <dir> [--port 8737] [--serve]
// 1. builds model fixtures with the real lib/model.js from temporary repos (0, 3 and 30 tasks) and takes the level-1
//    model (model-flow.json in <dir>) if it is there;
// 2. gets the panel HTML from the real html() of extension.js (loaded with the fake VS Code of test/helpers.js), with
//    its Content-Security-Policy and nonce, and adds the VS Code host: theme variables, default webview styles and a
//    mocked acquireVsCodeApi (test-e2e/panel/vscode-mock.js);
// 3. writes <dir>/panel/*.html; with --serve, serves them on http://127.0.0.1:<port>/ (media/ straight from the extension).
// Every repository and the fake HOME live under <dir>; nothing is read from or written to the real ~/.claude or ~/.codex.
const fs = require('fs');
const path = require('path');
const http = require('http');
const Module = require('module');

const EXT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const WORK = path.resolve(opt('--work', ''));
if (!opt('--work')) { console.error('usage: node test-e2e/panel-page.js --work <dir> [--port 8737] [--serve | --file | --wsl-paths]'); process.exit(2); }
const PORT = Number(opt('--port', 8737));
const ORIGIN = `http://127.0.0.1:${PORT}`;
const OUT = path.join(WORK, 'panel');
// --file: pages that work from file:// (no server); --wsl-paths: with drive paths written as WSL sees them (a Chrome inside WSL)
const FILE = args.includes('--file') || args.includes('--wsl-paths');
const fileUrl = p => {
  let x = path.resolve(p);
  if (args.includes('--wsl-paths') && /^[A-Za-z]:/.test(x)) x = `/mnt/${x[0].toLowerCase()}${x.slice(2).replace(/\\/g, '/')}`;
  return 'file://' + encodeURI(x.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/'));
};
const CSP_SOURCE = FILE ? 'file:' : ORIGIN;
const mediaUrl = rel => (FILE ? fileUrl(path.join(EXT, 'media', rel)) : `${ORIGIN}/media/${rel}`);
const e2eUrl = f => (FILE ? fileUrl(path.join(OUT, 'e2e', f)) : `${ORIGIN}/e2e/${f}`);
const FXDIR = path.join(WORK, 'fixtures');

// fake HOME for everything below (fixture transcripts, git identity)
const FHOME = path.join(WORK, 'fixtures-home');
process.env.CLAUDE_CONFIG_DIR = path.join(FHOME, '.claude');
process.env.CODEX_HOME = path.join(FHOME, '.codex');
process.env.MAAT_STUDIO_CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR;
process.env.GIT_CONFIG_GLOBAL = path.join(FHOME, '.gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.MAAT_STUDIO_NO_PATH_PROBE = '1';
process.env.MAAT_STUDIO_BROWSER = '';
delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS; delete process.env.MAAT_STUDIO_CODEX_SESSIONS;

const SC = require('./lib/scenario');

// the VS Code webview default stylesheet (what the host adds before the extension's own CSS)
// Copied from VS Code 1.145 (out/vs/workbench/contrib/webview/browser/pre/index.html, «defaultStyles»): note the
// cascade layer, which makes any unlayered rule of the extension win, and the 20px side padding of <body>.
const WEBVIEW_DEFAULT_CSS = `@layer vscode-default {
html { scrollbar-color: var(--vscode-scrollbarSlider-background) var(--vscode-editor-background); }
body { overscroll-behavior-x: none; background-color: transparent; color: var(--vscode-editor-foreground); font-family: var(--vscode-font-family); font-weight: var(--vscode-font-weight); font-size: var(--vscode-font-size); margin: 0; padding: 0 20px; }
img, video { max-width: 100%; max-height: 100%; }
a { color: var(--vscode-textLink-foreground); }
a code { color: var(--vscode-textPreformat-foreground); text-decoration: underline; }
a:focus, input:focus, select:focus, textarea:focus { outline: 1px solid -webkit-focus-ring-color; outline-offset: -1px; }
code { font-family: var(--monaco-monospace-font); color: var(--vscode-textPreformat-foreground); background-color: var(--vscode-textPreformat-background); padding: 1px 3px; border-radius: 4px; }
pre code { background-color: transparent; padding: 0; }
kbd { border-style: solid; border-width: 1px; border-radius: 3px; vertical-align: middle; padding: 1px 3px; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-thumb { background-color: var(--vscode-scrollbarSlider-background); }
}`;

// the real html() of extension.js, through the fake VS Code of the unit tests
async function realHtml(repo) {
  const { fakeVscode } = require('../test/helpers');
  const f = fakeVscode(repo, []);
  let webview = null;
  f.vscode.window.createWebviewPanel = () => {
    webview = { cspSource: CSP_SOURCE, asWebviewUri: u => ({ toString: () => mediaUrl(path.relative(path.join(EXT, 'media'), u.fsPath).split(path.sep).join('/')) }), postMessage: async () => true, onDidReceiveMessage: () => ({ dispose() {} }), html: '' };
    return { webview, onDidDispose: () => ({ dispose() {} }), reveal() {} };
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  try {
    const ext = require('../extension.js');
    const subs = [];
    ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(EXT), globalState: { get: (k, d) => d, update: async () => {} } });
    await f.vscode._cmds['maatStudio.open']();
    for (const s of subs) { try { s.dispose(); } catch { /* già chiuso */ } } // polling and timers off
  } finally { Module._load = orig; }
  if (!webview || !webview.html) throw new Error('html() produced nothing');
  return webview.html;
}

function page(html, fxName, title) {
  const nonce = (/nonce="([^"]+)"/.exec(html) || [])[1];
  if (!nonce) throw new Error('no nonce in the panel HTML');
  const host = `<title>${title}</title><style id="e2e-webview-defaults">${WEBVIEW_DEFAULT_CSS}</style>`
    + `<script nonce="${nonce}" src="${e2eUrl('themes.js')}"></script><script nonce="${nonce}" src="${e2eUrl(`fx-${fxName}.js`)}"></script><script nonce="${nonce}" src="${e2eUrl('vscode-mock.js')}"></script><script nonce="${nonce}" src="${e2eUrl('audit.js')}"></script>`;
  const i = html.indexOf('<link rel="stylesheet"');
  if (i < 0) throw new Error('no stylesheet link in the panel HTML');
  return html.slice(0, i) + host + html.slice(i);
}

async function fixtures() {
  fs.mkdirSync(FXDIR, { recursive: true });
  SC.fakeHome(FHOME);
  const FX = require('./lib/fixtures');
  // tests in the fixture repos: this same Node (Code.exe as Node on Windows needs ELECTRON_RUN_AS_NODE, already set)
  const nodeCmd = `"${process.execPath}" --test`;
  const out = {};
  for (const n of [0, 3, 30]) {
    const file = path.join(FXDIR, `fx-${n}.json`);
    if (fs.existsSync(file)) { out[n] = JSON.parse(fs.readFileSync(file, 'utf8')); continue; }
    const t0 = Date.now();
    const r = await FX.build(path.join(FXDIR, `repos-${n}`), n, { nodeCmd });
    out[n] = { project: r.project, extra: r.extra };
    fs.writeFileSync(file, JSON.stringify(out[n]));
    console.log(`fixture ${n} tasks: ${r.project.tasks.map(t => t.st).join(',') || '-'} (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  return out;
}

function setupFrom(flow) {
  if (flow && flow.setup) return flow.setup;
  const eng = id => ({ id, label: id === 'codex' ? 'Codex' : 'Claude Code', account: id === 'codex' ? 'ChatGPT' : 'claude.ai', claude: true, login: true, loginCheck: 'done', maat: true, maatVersion: '2.2.0', maatMin: '2.1.0', method: '', ready: true, install: [], maatConflict: '' });
  return { lang: 'it', taskMode: 'maat', dictation: { setting: 'auto', id: 'browser', label: 'Browser', why: '', spare: [], hasKey: false, windows: true }, loginCheck: 'done', engine: 'claude', engineLabel: 'Claude Code', account: 'claude.ai', claude: true, login: true, maat: true, maatVersion: '2.2.0', maatMin: '2.1.0', project: true, ready: true, engines: { claude: eng('claude'), codex: eng('codex') }, needChoice: false };
}

function serve() {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/markdown' };
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
    const [root, rel] = u.startsWith('/media/') ? [path.join(EXT, 'media'), u.slice(7)] : [OUT, u.slice(1) || 'index.html'];
    const f = path.resolve(root, rel);
    if (!f.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  });
  srv.listen(PORT, '127.0.0.1', () => console.log(`serving ${OUT} on ${ORIGIN}/  (media/ from ${path.join(EXT, 'media')}) — Ctrl+C to stop`));
}

(async () => {
  if (args.includes('--serve-only')) return serve();
  const fx = await fixtures();
  const flowFile = path.join(WORK, 'model-flow.json');
  const flow = fs.existsSync(flowFile) ? JSON.parse(fs.readFileSync(flowFile, 'utf8')) : null;
  const html = await realHtml(path.join(FXDIR, 'repos-0', 'fx0', 'shop'));
  fs.mkdirSync(path.join(OUT, 'e2e'), { recursive: true });
  for (const f of ['vscode-mock.js', 'themes.js', 'audit.js']) fs.copyFileSync(path.join(__dirname, 'panel', f), path.join(OUT, 'e2e', f));
  const setup = setupFrom(flow);
  const pages = [];
  const emit = (name, projects, extra, title) => {
    const model = { projects, busy: null, claude: 'claude', setup, percent: null, tourDone: true };
    const all = projects.flatMap(p => p.tasks || []);
    const done = all.filter(t => typeof t.percent === 'number');
    model.percent = done.length ? Math.round(done.reduce((n, t) => n + t.percent, 0) / done.length) : null;
    const data = { model, files: extra.files || {}, timeline: extra.timeline || {}, search: extra.search || {} };
    fs.writeFileSync(path.join(OUT, 'e2e', `fx-${name}.js`), `window.__FX = ${JSON.stringify(data).replace(/</g, '\\u003c')};\n`);
    fs.writeFileSync(path.join(OUT, `fx-${name}.html`), page(html, name, title));
    pages.push({ name, title, tasks: all.length });
  };
  emit('0', [fx[0].project], fx[0].extra, 'Maat Studio e2e — 0 task');
  emit('3', [fx[3].project], fx[3].extra, 'Maat Studio e2e — 3 task');
  emit('30', [fx[30].project], fx[30].extra, 'Maat Studio e2e — 30 task');
  emit('multi', [fx[3].project, fx[30].project], { files: { ...fx[3].extra.files, ...fx[30].extra.files }, timeline: { ...fx[3].extra.timeline, ...fx[30].extra.timeline }, search: fx[30].extra.search }, 'Maat Studio e2e — due progetti');
  if (flow) emit('flow', flow.projects, { files: {}, timeline: {}, search: {} }, 'Maat Studio e2e — modello del livello 1');
  fs.writeFileSync(path.join(OUT, 'index.html'), `<!DOCTYPE html><meta charset="utf-8"><title>Maat Studio e2e</title><h1>Maat Studio — panel pages</h1><ul>${pages.map(p => `<li><a href="fx-${p.name}.html?theme=dark">${p.title}</a> (${p.tasks} tasks) · <a href="fx-${p.name}.html?theme=light">light</a></li>`).join('')}</ul>`);
  console.log(`pages in ${OUT}: ${pages.map(p => `fx-${p.name}.html`).join(', ')}${FILE ? ` — open ${fileUrl(path.join(OUT, 'index.html'))}` : ''}`);
  if (args.includes('--serve')) serve(); else process.exit(0);
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });

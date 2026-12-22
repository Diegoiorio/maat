'use strict';
// Maat Studio: progetti → task → fasi, con un worktree e un terminale di Claude per task.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const G = require('./lib/git');
const M = require('./lib/model');
const A = require('./lib/actions');

const PROJECTS_KEY = 'maatStudio.projects';
const BASE_SCHEME = 'maat-base';

let ctx, panel = null, treeProvider, statusItem;
let model = { projects: [], busy: null };
const terminals = new Map(); // id task -> Terminal
let lastSim = 0, pollTimer = null;
const out = vscode.window.createOutputChannel('Maat Studio');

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
  return process.platform === 'win32' ? 'claude.exe' : 'claude';
}

function launchClaude(t, { resume = false } = {}) {
  const old = terminals.get(t.id);
  if (old && old.exitStatus === undefined) { old.show(); return old; }
  const args = resume ? ['--continue'] : [t.mode === 'free' ? t.request : `/maat:change ${t.request}`];
  const term = vscode.window.createTerminal({
    name: `Maat · ${t.title}`, cwd: t.worktree, shellPath: claudeExecutable(), shellArgs: args,
    env: { MAAT_STUDIO_TASK: t.id }, iconPath: new vscode.ThemeIcon('hubot'), isTransient: false,
  });
  terminals.set(t.id, term);
  term.show();
  out.appendLine(`[${new Date().toLocaleTimeString()}] Claude ${resume ? 'ripreso' : 'avviato'} per «${t.title}» in ${t.worktree}`);
  return term;
}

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
  {
    const alive = aliveSet();
    const doSim = simulate || Date.now() - lastSim > 15000;
    const projects = [];
    for (const repo of await projectList()) {
      try {
        const started = await A.startReady(repo);
        const p = await M.collectProject(repo, { alive, simulateMerges: doSim });
        for (const s of started) {
          const t = p.tasks.find(x => x.id === s.id);
          if (t) { launchClaude(t); vscode.window.showInformationMessage(`«${t.title}» è partita: la task che aspettava è stata unita.`); }
        }
        if (!doSim) { const prev = model.projects.find(x => x.repo === p.repo); if (prev) p.sim = prev.sim; }
        projects.push(p);
      } catch (e) {
        out.appendLine(`Errore leggendo ${repo}: ${e.message}`);
        projects.push({ repo, name: path.basename(repo), base: '?', tasks: [], links: [], order: [], sim: {}, error: e.message });
      }
    }
    if (doSim) lastSim = Date.now();
    model = { projects, busy: null };
    post({ type: 'model', data: model, select });
    treeProvider.changed();
    updateStatusBar();
  }
}

function post(msg) { if (panel) panel.webview.postMessage(msg); }

function updateStatusBar() {
  const all = model.projects.flatMap(p => p.tasks);
  const you = all.filter(t => t.st === 'you').length, run = all.filter(t => t.st === 'run').length;
  statusItem.text = `$(layers) Maat${run ? ` $(sync~spin) ${run}` : ''}${you ? ` $(bell-dot) ${you}` : ''}`;
  statusItem.tooltip = `${run} task in lavorazione, ${you} aspettano te. Clic per aprire Maat Studio.`;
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
${SKELETON}
<script nonce="${nonce}" src="${u('panel.js')}"></script></body></html>`;
}

const SKELETON = `<div class="app">
  <aside class="side"><h2>MAAT · PROGETTI</h2><div id="tree"></div></aside>
  <main>
    <div class="top">
      <h1 id="ptitle">Maat Studio</h1><span class="sub mono" id="ppath"></span>
      <div class="tabs" id="tabs">
        <button data-v="flow" class="on" data-tip="&lt;b&gt;Flusso&lt;/b&gt;Ogni riga è una task, da sinistra a destra le sue fasi.">Flusso</button>
        <button data-v="merge" data-tip="&lt;b&gt;Unioni&lt;/b&gt;In che ordine unire le task e cosa succederebbe, simulato prima di farlo.">Unioni</button>
        <button data-v="prev" data-tip="&lt;b&gt;Anteprime&lt;/b&gt;Le app avviate dalle task, da vedere qui o nel browser.">Anteprime</button>
      </div>
      <span id="busy"></span><div class="spacer"></div>
      <button class="btn primary" id="newtask" data-act="newTask" data-tip="&lt;b&gt;Nuova task&lt;/b&gt;Crea un worktree, avvia Claude con /maat:change e la aggiunge al flusso.">+ Nuova task</button>
    </div>
    <div class="summary" id="summary"></div>
    <section class="view" id="v-flow">
      <div class="phases-head" id="phases-head">
        <div></div><div style="text-align:left;padding-left:4px">Task</div>
        <div data-tip="&lt;b&gt;Piano&lt;/b&gt;Mezza pagina: cosa cambia, cosa può rompersi, come sapremo che funziona. Si ferma solo se c'è una scelta da fare o se la modifica è delicata.">Piano <span class="qi">?</span></div>
        <div data-tip="&lt;b&gt;Codice e test&lt;/b&gt;Claude scrive il codice e i test che dimostrano il piano.">Codice e test <span class="qi">?</span></div>
        <div data-tip="&lt;b&gt;Revisione&lt;/b&gt;Un agente che non ha scritto il codice lo rilegge senza sapere cosa pensa l'autore.">Revisione <span class="qi">?</span></div>
        <div data-tip="&lt;b&gt;Prova reale&lt;/b&gt;La modifica viene usata come la userebbe una persona: i test verdi possono avere lo stesso errore del codice.">Prova reale <span class="qi">?</span></div>
        <div data-tip="&lt;b&gt;Fatta&lt;/b&gt;Registro di una pagina in .maat/. Pronta da unire.">Fatta <span class="qi">?</span></div>
        <div></div>
      </div>
      <div class="lanes" id="lanes"></div>
      <div class="legend" id="legend">
        <span><span class="dot s-run"></span> Claude sta lavorando</span><span><span class="dot s-you"></span> Aspetta te</span>
        <span><span class="dot s-block"></span> In attesa di un'altra task</span><span><span class="dot s-done"></span> Fatta</span>
        <span><span class="dot s-stop"></span> Ferma</span><span><i></i> File in comune</span><span><i class="dep"></i> Deve aspettare</span>
      </div>
    </section>
    <section class="view hidden" id="v-merge">
      <div class="merge-wrap">
        <div class="panel"><h4>Rami delle task e ramo principale</h4><svg id="mgraph" style="width:100%;height:auto"></svg></div>
        <div>
          <div class="panel"><h4>Ordine di unione consigliato</h4><ol class="order" id="morder"></ol>
            <div class="btnrow" style="margin-top:6px"><button class="btn small" data-act="simulate" data-tip="Rifà la simulazione sul ramo principale com'è adesso. Non cambia nulla.">↻ Simula di nuovo</button></div></div>
          <div class="info" style="margin-top:14px;color:var(--muted)">La simulazione usa <span class="mono">git merge-tree</span> sulle modifiche di ogni task, anche quelle non ancora in un commit: calcola il risultato senza toccare né i rami né le cartelle. L'unione vera avviene solo quando premi <b style="color:var(--text)">Unisci</b> e confermi.</div>
        </div>
      </div>
    </section>
    <section class="view hidden" id="v-prev"><div class="prev-grid" id="pgrid"></div></section>
  </main>
  <aside class="detail" id="detail"></aside>
</div>
<div id="tip"></div><div id="modal"></div><div id="toast"></div>`;

// ---------------- azioni dal pannello ----------------
function findTask(projectRepo, id) {
  const p = model.projects.find(x => x.repo === projectRepo) || model.projects.find(x => x.tasks.some(t => t.id === id));
  return p ? { p, t: p.tasks.find(t => t.id === id) } : { p: null, t: null };
}

function showError(e) {
  if (e instanceof A.UserError) vscode.window.showWarningMessage(e.message);
  else { out.appendLine(e.stack || e.message); vscode.window.showErrorMessage(`Maat Studio: ${e.message.split('\n')[0]}`); }
}

async function busy(text, fn) {
  post({ type: 'model', data: { ...model, busy: text } });
  try { return await fn(); } finally { await refresh({ simulate: true }); }
}

async function onMessage(m) {
  if (m.type === 'ready') { post({ type: 'model', data: model, select: panel && panel._select }); return refresh({ simulate: true }); }
  if (m.type === 'predict') {
    const p = model.projects.find(x => x.repo === m.project);
    post({ type: 'predict', hits: p ? M.predictOverlap(m.request || '', p.tasks) : [] });
    return;
  }
  if (m.type !== 'action') return;
  const { p, t } = findTask(m.project, m.id);
  switch (m.action) {
    case 'addProject': return addProject();
    case 'newTask': return post({ type: 'newTask' });
    case 'simulate': return busy('Simulo le unioni…', async () => {});
    case 'createTask': {
      const a = m.arg || {};
      const opts = { request: a.request, mode: a.mode };
      if (a.other && a.start === 'wait') opts.waitForId = a.other;
      if (a.other && a.start === 'from') opts.fromTaskId = a.other;
      const created = await busy('Creo il worktree…', () => A.createTask(m.project, opts));
      if (created.worktree) {
        const nt = findTask(m.project, created.id).t || { ...created };
        launchClaude(nt);
        post({ type: 'toast', text: `Avviata «${created.title}»` });
      } else post({ type: 'toast', text: `«${created.title}» parte quando l'altra task è unita` });
      await refresh({ select: { project: m.project, task: created.id } });
      return;
    }
  }
  if (!t) throw new A.UserError('La task non esiste più');
  switch (m.action) {
    case 'terminal': {
      const term = terminals.get(t.id);
      if (term && term.exitStatus === undefined) term.show();
      else {
        const go = await vscode.window.showInformationMessage(`Il terminale di «${t.title}» è chiuso. Riaprire Claude e continuare la conversazione di prima?`, 'Riprendi');
        if (go) { launchClaude(t, { resume: true }); await refresh(); }
      }
      return;
    }
    case 'resume': launchClaude(t, { resume: true }); return refresh();
    case 'answer': {
      const term = terminals.get(t.id);
      if (!term || term.exitStatus !== undefined) throw new A.UserError('Il terminale di Claude è chiuso: riprendi la task, poi rispondi.');
      term.show(); term.sendText(m.arg, true);
      post({ type: 'toast', text: 'Risposta inviata a Claude' });
      return;
    }
    case 'stop': {
      const ok = await vscode.window.showWarningMessage(`Fermare Claude per «${t.title}»? Il worktree e le modifiche restano.`, { modal: true }, 'Ferma');
      if (ok) { const term = terminals.get(t.id); if (term) term.dispose(); terminals.delete(t.id); await refresh(); }
      return;
    }
    case 'diff': return pickDiff(t);
    case 'openFile': return openDiff(t, m.arg);
    case 'record': if (t.record) await vscode.window.showTextDocument(vscode.Uri.file(t.record), { preview: false }); return;
    case 'openFolder': return vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(t.worktree), { forceNewWindow: true });
    case 'merge': return doMerge(p, t);
    case 'askResolve': {
      const term = terminals.get(t.id);
      const text = `Porta dentro questo ramo le modifiche di ${t.base} (git merge ${t.base}), risolvi i conflitti tenendo il comportamento di entrambe le parti, poi rifai i test.`;
      if (!term || term.exitStatus !== undefined) throw new A.UserError('Il terminale di Claude è chiuso: riprendi la task, poi riprova.');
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
      term.sendText('/maat:review', true);
      return refresh();
    }
    case 'markDone': A.writeStatus(t.worktree, { step: 'done', state: 'done', note: 'Segnata fatta a mano' }); return refresh({ simulate: true });
    case 'preview': if (!t.preview) return setPreview(p, t); return vscode.commands.executeCommand('simpleBrowser.show', t.preview);
    case 'previewInside': return vscode.commands.executeCommand('simpleBrowser.show', t.preview);
    case 'previewOutside': return vscode.env.openExternal(vscode.Uri.parse(t.preview));
    case 'setPreview': return setPreview(p, t);
  }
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
  const pick = await vscode.window.showQuickPick(files.map(f => ({ label: f.file, description: { M: 'modificato', A: 'aggiunto', D: 'cancellato' }[f.status] })), { title: `Differenze di «${t.title}» rispetto a ${t.base}` });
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

async function doMerge(p, t) {
  const c = await A.mergeCheck(p.repo, t.id);
  if (c.problems.length) {
    const choice = c.conflicts.length
      ? await vscode.window.showWarningMessage(`Non posso unire «${t.title}»: ${c.problems.join(' ')}`, { modal: true }, 'Chiedi a Claude di risolvere')
      : await vscode.window.showWarningMessage(`Non posso unire «${t.title}»: ${c.problems.join(' ')}`, { modal: true });
    if (choice) await onMessage({ type: 'action', action: 'askResolve', project: p.repo, id: t.id });
    return;
  }
  const n = t.files.filter(f => !f.planned).length;
  const ok = await vscode.window.showWarningMessage(
    `Unire «${t.title}» in ${c.base}?`,
    { modal: true, detail: `${n} file. ${c.dirty ? 'Le modifiche della task vengono prima salvate in un commit sul suo ramo. ' : ''}Poi: git merge --no-ff ${t.branch} nella cartella principale. La simulazione dice che è pulita.` },
    'Unisci');
  if (!ok) return;
  const r = await busy('Unisco…', () => A.mergeTask(p.repo, t.id));
  const term = terminals.get(t.id);
  const next = await vscode.window.showInformationMessage(`«${t.title}» è unita in ${r.base} (${r.commit.slice(0, 8)}).`, 'Togli worktree e ramo', 'Più tardi');
  if (next === 'Togli worktree e ramo') { if (term) { term.dispose(); terminals.delete(t.id); } await busy('Tolgo il worktree…', () => A.removeTask(p.repo, t.id)); }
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
    const COLOR = { run: 'charts.blue', you: 'charts.yellow', done: 'charts.green', block: 'charts.purple', stop: 'charts.red', merged: 'charts.green' };
    const ICON = { run: 'sync~spin', you: 'bell-dot', done: 'pass-filled', block: 'debug-pause', stop: 'error', merged: 'git-merge' };
    const LABEL = { run: 'Claude sta lavorando', you: 'Aspetta te', done: 'Fatta', block: 'In attesa', stop: 'Ferma', merged: 'Unita' };
    const PH = ['Piano', 'Codice e test', 'Revisione', 'Prova reale', 'Fatta'];
    if (!el) {
      return model.projects.map(p => {
        const it = new vscode.TreeItem(p.name, vscode.TreeItemCollapsibleState.Expanded);
        it.description = p.error ? 'errore' : `${p.tasks.filter(t => t.st !== 'merged').length} task`;
        it.tooltip = p.repo; it.iconPath = new vscode.ThemeIcon('repo'); it.contextValue = 'project'; it.repo = p.repo;
        it.command = { command: 'maatStudio.open', title: 'Apri', arguments: [{ project: p.repo }] };
        return it;
      });
    }
    const p = model.projects.find(x => x.repo === el.repo);
    if (!p) return [];
    return p.tasks.filter(t => t.st !== 'merged').map(t => {
      const it = new vscode.TreeItem(t.title, vscode.TreeItemCollapsibleState.None);
      it.description = `${PH[t.at]} · ${LABEL[t.st]}`;
      it.tooltip = new vscode.MarkdownString(`**${t.title}**\n\n${t.state}\n\n\`${t.branch}\``);
      it.iconPath = new vscode.ThemeIcon(ICON[t.st], new vscode.ThemeColor(COLOR[t.st]));
      it.command = { command: 'maatStudio.open', title: 'Apri', arguments: [{ project: p.repo, task: t.id }] };
      return it;
    });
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
    vscode.commands.registerCommand('maatStudio.newTask', () => { openPanel(); setTimeout(() => post({ type: 'newTask' }), 400); }),
    vscode.commands.registerCommand('maatStudio.addProject', () => addProject().catch(showError)),
    vscode.commands.registerCommand('maatStudio.removeProject', it => it && it.repo && removeProject(it.repo)),
    vscode.commands.registerCommand('maatStudio.refresh', () => refresh({ simulate: true })),
    vscode.window.onDidCloseTerminal(term => { for (const [id, t] of terminals) if (t === term) { terminals.delete(id); refresh(); } }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => refresh({ simulate: true })),
    { dispose: () => pollTimer && clearInterval(pollTimer) },
  );
  const watcher = vscode.workspace.createFileSystemWatcher('**/.maat/status.json');
  watcher.onDidChange(() => refresh()); watcher.onDidCreate(() => refresh());
  context.subscriptions.push(watcher);
  refresh({ simulate: true }).catch(e => out.appendLine(e.stack || e.message));
  startPolling();
  // per i test d'integrazione in un VS Code vero
  return { _test: { onMessage, refresh, model: () => model, terminals, treeProvider } };
}

function deactivate() {}

module.exports = { activate, deactivate };

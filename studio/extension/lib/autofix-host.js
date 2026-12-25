'use strict';
// «Sistema tutto automaticamente» e i pulsanti «Sistema» di ogni voce di «Da sistemare», dal lato di VS Code.
// L'ordine e il riepilogo sono in lib/autofix.js; il riconoscimento dei test in lib/detect-tests.js. Le dipendenze
// arrivano da extension.js (create), così si prova con un VS Code finto.
// Regole: si chiede conferma solo per quello che cambia la storia di git (un commit) o esce dal computer (installare
// un programma di sistema); niente push; delle credenziali solo l'accesso ufficiale già usato da «Configura
// automaticamente»; il cambio di account resta a te (il comando pronto nel terminale, lo lanci tu).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const AF = require('./autofix');
const DT = require('./detect-tests');
const LC = require('./locate');
const S = require('./studio');
const G = require('./git');
const E = require('./env');
const N = require('./engine');
const { L } = require('../media/i18n');

const quiet = (cmd, args, timeout = 10000) => new Promise(resolve => execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout || '').trim())));

function create(d) {
  const { vscode, post, refresh, findProject, setupAll, runClaude, agentExe, currentEngine, claudeWorks, setTestCommand, log = () => {} } = d;
  const run = d.runCommand || ((dir, cmd, o) => S.runCommand(dir, cmd, o));
  const which = d.which || quiet; // per i test: che programmi ci sono (winget, brew, npm)
  const target = vscode.ConfigurationTarget ? vscode.ConfigurationTarget.Global : true;
  const cfg = () => vscode.workspace.getConfiguration('maatStudio');

  // ---------- test ----------
  async function saveSuites(repo, suites) {
    const s = await S.loadSettings(repo);
    if (suites.length === 1) { delete s.testSuites; s.testCommand = suites[0].command; } else { delete s.testCommand; s.testSuites = suites; }
    await S.saveSettings(repo, s);
  }
  const fmtOk = (c, res) => L('{0}: verificato ({1})', c.command, res.reason);
  async function verifyOne(repo, c, prog) {
    if (prog) prog.report({ message: L('provo {0}…', c.command) });
    return DT.verify(repo, c, run, d.verifyOpts || {});
  }
  // Una lista con il più probabile in cima (e già evidenziato): un clic. failed: i candidati già provati e perché.
  async function pickAndVerify(p, cands, failed = new Map(), prog = null) {
    for (let round = 0; round < 4; round++) {
      const items = cands.filter(c => !failed.has(c.command)).slice(0, 12).map((c, i) => ({
        label: `${i === 0 ? '$(sparkle) ' : ''}${c.command}`, description: [L('fiducia {0}%', Math.round(c.confidence * 100)), c.dir || L('radice')].join(' · '), detail: L('Perché: {0}', c.why), cand: c,
      }));
      for (const [cmd, why] of failed) items.push({ label: `$(error) ${cmd}`, description: L('non ha risposto'), detail: why, failedCmd: true });
      items.push({ label: L('$(edit) Scelgo io…'), detail: L('Apre la gestione delle suite: un comando scritto a mano, gli esempi, più suite.'), manual: true });
      const pick = await vscode.window.showQuickPick(items, { title: L('Comando dei test di {0}', p.name), placeHolder: L('Il più probabile è il primo: Invio per sceglierlo; lo provo prima di salvarlo'), matchOnDetail: true });
      if (!pick) return { status: 'needs', reason: L('nessun comando scelto') };
      if (pick.manual) { await setTestCommand(p.repo); return { status: 'needs', reason: L('scelto a mano') }; }
      if (pick.failedCmd) continue;
      const res = await verifyOne(p.repo, pick.cand, prog);
      if (res.ok) { await saveSuites(p.repo, DT.toSuites([pick.cand])); return { status: 'fixed', reason: fmtOk(pick.cand, res) + (res.red ? ' ' + L('(alcuni test sono rossi adesso)') : '') }; }
      failed.set(pick.cand.command, res.reason);
      vscode.window.showWarningMessage(L('{0} non risponde: {1}. Scegli un altro comando.', pick.cand.command, res.reason));
    }
    return { status: 'failed', reason: L('nessun comando ha risposto') };
  }
  async function tests(step) {
    const p = findProject(step.repo);
    if (!p) return { status: 'failed', reason: L('Progetto non trovato') };
    const cands = DT.scanCached(p.repo, { force: true });
    if (!cands.length) { await setTestCommand(p.repo); const s = await S.loadSettings(p.repo); return s.testCommand || (s.testSuites || []).length ? { status: 'fixed' } : { status: 'needs', reason: L('non ho trovato comandi di test nel progetto') }; }
    const dec = DT.decide(cands);
    if (dec.mode === 'single' || dec.mode === 'suites') {
      const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: L('Maat Studio · comando dei test') }, prog => {
        prog.report({ message: L('provo {0}…', dec.picks.map(c => c.command).join(' · ')) });
        return DT.autoConfigure(p.repo, run, { ...(d.verifyOpts || {}), cands });
      });
      for (const f of r.failed) log(L('Test: {0} non risponde — {1}', f.cand.command, f.res.reason));
      if (r.suites.length) {
        await saveSuites(p.repo, r.suites);
        const lost = dec.picks.length - r.suites.length;
        const red = r.verified.some(v => v.res.red);
        return { status: 'fixed', reason: r.verified.map(v => fmtOk(v.cand, v.res)).join(' · ') + (lost ? ' ' + L('({0} parte senza un comando che risponde: aggiungila dalla gestione delle suite)', lost) : '') + (red ? ' ' + L('(alcuni test sono rossi adesso)') : '') };
      }
      // nessuno ha risposto: si sceglie fra gli altri, con il perché di quelli provati
      return pickAndVerify(p, cands, new Map(r.failed.map(f => [f.cand.command, f.res.reason])));
    }
    return pickAndVerify(p, [...dec.picks, ...dec.alternatives.filter(c => !dec.picks.includes(c))]);
  }

  // ---------- motore: programma, accesso, Maat ----------
  async function locateEngine(id) {
    const npmPrefix = d.npmPrefix !== undefined ? d.npmPrefix : (await which(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['prefix', '-g'])) || '';
    const found = (d.locate || LC.locate)(id, { npmPrefix });
    if (!found || !(await claudeWorks(found))) return null;
    await cfg().update(N.engine(id).setting, found, target);
    E._reset();
    return found;
  }
  async function setup(step) {
    const id = currentEngine();
    const notes = [];
    if (step.items.some(it => it.key === 'claude')) {
      const was = agentExe(id);
      const got = await locateEngine(id);
      if (got) notes.push(L('trovato {0}: impostato maatStudio.{1}', got, N.engine(id).setting));
      else log(L('{0} non trovato nelle cartelle solite (prima: {1})', N.engine(id).label, was));
    }
    if (step.items.some(it => it.key === 'maat-old')) {
      // aggiornare: prima i comandi di aggiornamento del motore (se non ci sono, nessun danno), poi l'installazione
      const exe = agentExe(id);
      const cmds = id === 'codex' ? [['plugin', 'marketplace', 'upgrade', 'maat']] : [['plugin', 'marketplace', 'update', 'maat'], ['plugin', 'update', 'maat@maat']];
      for (const a of cmds) { const r = await runClaude(exe, a, 120000); log(`${N.engine(id).bin()[0]} ${a.join(' ')} → ${r.ok ? 'ok' : (r.err || r.out).trim().split('\n').pop()}`); }
      E._reset();
    }
    const r = await setupAll(step.repo, id);
    if (r && r.ok) return { status: 'fixed', reason: notes.join(' · ') };
    const why = (r && r.error) || L('nessun messaggio');
    return { status: /accesso|login|interrott|browser/i.test(why) ? 'needs' : 'failed', reason: [...notes, why].join(' · ') };
  }
  // Maat solo in locale: si installa anche per te (non tocca il progetto).
  async function maatUser(step) {
    const id = currentEngine(), exe = agentExe(id);
    if (d.maatConflict && d.maatConflict(id)) return { status: 'needs', reason: L('il marketplace «maat» punta a un\'altra fonte: usa «Configura automaticamente» per sostituirlo') };
    let last = null;
    for (const a of N.installMaat(id, E.MAAT_SOURCE)) last = await runClaude(exe, a);
    E._reset();
    const m = E.maatFor(step.repo);
    if (m.version && m.scope === 'user') return { status: 'fixed', reason: L('Maat {0} installato per te', m.version) };
    return { status: 'failed', reason: ((last && (last.err || last.out)) || '').trim().split('\n').pop() || L('nessun messaggio') };
  }

  // ---------- .claude/settings.json nel ramo principale ----------
  async function commitSettings(step) {
    const p = findProject(step.repo);
    if (!p) return { status: 'failed', reason: L('Progetto non trovato') };
    const rel = '.claude/settings.json';
    const file = path.join(p.repo, '.claude', 'settings.json');
    if (!fs.existsSync(file)) return { status: 'failed', reason: L('{0} non c\'è nella cartella principale', rel) };
    const head = (await G.git(p.repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true })).stdout.trim();
    if (head !== p.base) return { status: 'needs', reason: L('la cartella principale è sul ramo «{0}», non su «{1}»: passa a «{1}» e riprova', head || 'HEAD', p.base) };
    for (const f of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD']) {
      const gp = (await G.git(p.repo, ['rev-parse', '--git-path', f], { allowFail: true })).stdout.trim();
      if (gp && fs.existsSync(path.resolve(p.repo, gp))) return { status: 'needs', reason: L('c\'è un\'operazione di git a metà: finiscila, poi riprova') };
    }
    const msg = 'Maat: attiva il plugin Maat per il progetto (.claude/settings.json)';
    const B = L('Committa');
    const ok = await vscode.window.showWarningMessage(L('Committo {0} nel ramo «{1}»?', rel, p.base), { modal: true, detail: L('Solo questo file, con il messaggio «{0}». Non faccio push: il commit resta sul tuo computer finché non lo pubblichi tu.', msg) }, B);
    if (ok !== B) return { status: 'needs', reason: L('commit non confermato') };
    await G.git(p.repo, ['add', '--', rel]);
    const r = await G.git(p.repo, ['commit', '-m', msg, '--only', '--', rel], { allowFail: true });
    if (r.code !== 0) return { status: 'failed', reason: (r.stderr || r.stdout).trim().split('\n').pop() };
    E._reset();
    return { status: 'fixed', reason: L('commit in «{0}», senza push', p.base) };
  }

  // ---------- git ----------
  async function git(step) {
    const it = step.items[0];
    const upgrade = !it.missing; // la voce «git non risponde» ha missing: true (lib/env.js)
    const os = d.platform || process.platform; // per i test: il sistema da simulare
    const win = os === 'win32', mac = os === 'darwin';
    const pm = win ? ((await which('winget', ['--version'])) ? 'winget' : null) : mac ? ((await which('brew', ['--version'])) ? 'brew' : null) : null;
    // i termini di winget si accettano nel comando: la conferma l'hai appena data qui (prima winget chiedeva «Y/N» nel
    // terminale e il pannello diceva solo «installazione avviata»)
    const cmd = pm === 'winget' ? (upgrade ? 'winget upgrade --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements' : 'winget install --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements')
      : pm === 'brew' ? (upgrade ? 'brew upgrade git' : 'brew install git') : null;
    const B_PM = cmd ? L('Installa con {0}', pm) : null, B_WEB = L('Apri la pagina di download');
    const pick = await vscode.window.showWarningMessage(upgrade ? L('Aggiorno git?') : L('Installo git?'), { modal: true, detail: cmd ? L('«{0}» lancia in un terminale: {1}. Scarica da Internet e installa sul computer (può chiedere il permesso di amministratore). Quando ha finito, riapri VS Code.', B_PM, cmd) : L('Apro la pagina ufficiale di download di git: installalo, poi riapri VS Code.') }, ...[B_PM, B_WEB].filter(Boolean));
    if (pick === B_PM) {
      const term = vscode.window.createTerminal({ name: upgrade ? L('Aggiorna git') : L('Installa git') });
      term.show(); term.sendText(cmd, true);
      return { status: 'needs', reason: pm === 'winget' ? L('installazione avviata nel terminale: Windows può chiedere il permesso di amministratore; quando finisce, riapri VS Code') : L('installazione avviata nel terminale: quando finisce, riapri VS Code') };
    }
    if (pick === B_WEB) { await vscode.env.openExternal(vscode.Uri.parse('https://git-scm.com/downloads')); return { status: 'needs', reason: L('installalo dalla pagina aperta, poi riapri VS Code') }; }
    return { status: 'needs', reason: L('installazione non confermata') };
  }

  // ---------- accesso con l'account claude.ai (per il microfono): resta a te ----------
  // Cambia l'accesso di Claude Code: lo decidi tu con la conferma, poi il comando parte (prima restava scritto nel
  // terminale con «premi Invio»).
  async function loginMethod() {
    const exe = agentExe('claude');
    const q = path.isAbsolute(exe) ? (process.platform === 'win32' ? `& "${exe}"` : `"${exe}"`) : 'claude';
    const GO = L('Accedi con claude.ai');
    const ok = await vscode.window.showWarningMessage(L('Cambio l\'accesso di Claude Code all\'account claude.ai?'), { modal: true, detail: L('Serve al microfono di Claude. Parte nel terminale «claude auth login --claudeai» e si apre il browser: accedi lì. Se il browser non si apre, il terminale mostra un link da aprire e poi chiede di incollare il codice che ti dà la pagina. Le sessioni in corso non si chiudono.') }, GO);
    if (ok !== GO) return { status: 'needs', reason: L('cambio dell\'accesso non confermato') };
    const term = vscode.window.createTerminal({ name: L('Accesso a Claude') });
    term.show(); term.sendText(`${q} auth login --claudeai`, true);
    return { status: 'needs', reason: L('accesso avviato nel terminale: completa nel browser, poi «Ricontrolla»') };
  }

  const handlers = { tests, setup, maatUser, commitSettings, git, loginMethod };

  // Tutte le voci, o solo quelle di una correzione (only). Avanzamento nella notifica e nel pannello; alla fine il
  // riepilogo: sistemate, da fare da te, non riuscite con il motivo.
  async function fixAll(repo, only = null) {
    const p = findProject(repo);
    if (!p) return null;
    const items = (p.env || []).filter(it => !only || it.auto === only || it.guide === only);
    if (!items.length) { post({ type: 'toast', text: L('Niente da sistemare') }); return { results: [], summary: AF.summarize([]) }; }
    const res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: L('Maat Studio · Sistema tutto automaticamente'), cancellable: true }, (prog, token) => AF.runAll(items, {
      handlers: Object.fromEntries(Object.entries(handlers).map(([k, h]) => [k, s => h({ ...s, repo: p.repo })])),
      cancelled: () => !!(token && token.isCancellationRequested),
      onStep: s => {
        if (s.state === 'run') prog.report({ message: `${s.index + 1}/${s.total} · ${s.title}` });
        post({ type: 'autofixStep', project: p.repo, ...s });
      },
      recheck: async () => { E._reset(); await refresh(); const q = findProject(repo); return q ? q.env || [] : null; },
    }));
    const t = AF.summaryText(res.summary);
    log(`${t.head}\n${t.detail}`);
    post({ type: 'autofixDone', project: p.repo, summary: res.summary });
    const B = L('Dettagli');
    const level = res.summary.failed.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    Promise.resolve(level(t.head, ...(t.detail ? [B] : []))).then(b => { if (b === B && d.showOutput) d.showOutput(); }, () => {});
    return res;
  }

  // Riconosce e verifica il comando dei test anche quando ce n'è già uno (sbagliato, o da rivedere): dagli errori
  // «script test mancante» e dalla gestione delle suite.
  async function detectTests(repo) {
    const r = await tests({ repo });
    if (r.status === 'fixed') { post({ type: 'toast', text: L('Test configurati: {0}', r.reason), ms: 8000 }); await refresh(); }
    else if (r.status === 'failed') vscode.window.showWarningMessage(L('Comando dei test non configurato: {0}', r.reason));
    return r;
  }

  return { fixAll, detectTests, handlers, saveSuites, pickAndVerify };
}

module.exports = { create };

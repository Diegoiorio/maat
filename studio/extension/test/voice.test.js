'use strict';
require('./lang-it');
// Parla con Claude: il pannello porta nel terminale della sessione, dove funziona il microfono di Claude Code (/voice).
// Microfono spento ⇒ offre di accenderlo con /voice hold; acceso ⇒ dice quale tasto usare, secondo il modo e la lingua.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

// Una cartella di Claude Code finta, tutta nostra: le impostazioni del microfono le scrive il test.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-voice-')));
fs.mkdirSync(path.join(home, 'plugins'));
fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.1.0' }] } }));
process.env.MAAT_STUDIO_CLAUDE_HOME = home;
const setUser = o => fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(o));

const { fakeVscode, taskArgs } = require('./helpers');
const E = require('../lib/env');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);

test('voiceSettings: impostazioni utente, poi quelle del progetto; spento se non c\'è niente', () => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-voice-cwd-')));
  setUser({});
  assert.deepStrictEqual(E.voiceSettings(cwd), { enabled: false, mode: 'hold', language: '' });
  setUser({ language: 'it', voice: { enabled: true, mode: 'tap' } });
  assert.deepStrictEqual(E.voiceSettings(cwd), { enabled: true, mode: 'tap', language: 'it' });
  fs.mkdirSync(path.join(cwd, '.claude'));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ voice: { enabled: false } }));
  assert.strictEqual(E.voiceSettings(cwd).enabled, false, 'il progetto vince sull\'utente');
  assert.strictEqual(E.voiceSettings(cwd).mode, 'tap', 'quello che il progetto non dice resta dell\'utente');
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), '{ rotto');
  assert.strictEqual(E.voiceSettings(cwd).enabled, true, 'un file illeggibile non conta');
});

test('Parla con Claude: terminale della task, accensione con /voice hold, istruzioni secondo modo e lingua', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-voice-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  setUser({});
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const t = last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    const term = f.terminals.find(x => x.creationOptions.name === 'Maat · Coupon');
    assert.ok(term, 'sessione avviata');
    let shownFocus = null;
    term.show = p => { shownFocus = p; };

    // spento: chiede, e su «Accendi» manda /voice hold nella sessione giusta
    answers.push('Accendi il microfono');
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.strictEqual(shownFocus, false, 'il terminale prende il cursore');
    assert.ok(f.shown.some(m => /microfono di Claude è spento/.test(m)), f.shown.join('\n'));
    assert.deepStrictEqual(term.sent, ['/voice hold']);
    assert.ok(/tieni premuto Spazio/.test(toasts(f).pop()));

    // spento e «Più tardi»: niente comandi nel terminale
    answers.push('Più tardi');
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.deepStrictEqual(term.sent, ['/voice hold'], 'nessun /voice se non lo chiedi');

    // acceso, modo tap, lingua impostata: nessuna domanda, solo come si fa
    setUser({ language: 'it', voice: { enabled: true, mode: 'tap' } });
    const n = f.shown.length;
    shownFocus = null;
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.strictEqual(f.shown.length, n, 'acceso: nessuna domanda');
    assert.strictEqual(shownFocus, false, 'acceso: il terminale prende il cursore');
    const tip = toasts(f).pop();
    assert.ok(/premi Spazio per iniziare/.test(tip) && !/inglese/.test(tip), tip);
    // acceso senza lingua: avvisa che detta in inglese
    setUser({ voice: { enabled: true } });
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.ok(/tieni premuto Spazio/.test(toasts(f).pop()) && /inglese/.test(toasts(f).pop()));

    // terminale chiuso: riapre la conversazione di prima
    term.dispose();
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    const again = f.terminals.filter(x => x.creationOptions.name === 'Maat · Coupon').pop();
    assert.notStrictEqual(again, term);
    assert.deepStrictEqual(taskArgs(again.creationOptions.shellArgs), ['--resume', (a => a[a.indexOf('--session-id') + 1])(term.creationOptions.shellArgs)]);

    // task o bozza che non esistono: avviso, nessun terminale nuovo
    const nt = f.terminals.length;
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: 'nessuna' } });
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'draft', id: 'nessuna' } });
    assert.ok(f.shown.some(m => /La task non esiste più/.test(m)) && f.shown.some(m => /La bozza non esiste più/.test(m)));
    assert.strictEqual(f.terminals.length, nt);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally {
    for (const s of subs) try { s.dispose(); } catch {}
    Module._load = orig;
  }
});

async function until(fn, ms = 5000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }

function boot(tag) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maat-studio-${tag}-`)));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const done = () => { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; };
  return { repo, answers, f, done };
}

test('Detta in un campo: editor accanto con la dettatura di VS Code, «Inserisci» rimanda il testo al campo', async () => {
  const { repo, answers, f, done } = boot('dict');
  const dictated = () => f.posted.filter(m => m.type === 'dictated');
  const ran = c => f.executed.filter(a => a[0] === c).length;
  try {
    f.vscode._config.dictation = 'vscode';
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    // la «voce»: quando parte la dettatura, il testo arriva nell'editor aperto
    f.vscode._onCommand = c => { if (c === 'workbench.action.editorDictation.start') f.vscode.window.visibleTextEditors[0].document.text += ' e il coupon vale una volta\n\n'; };
    answers.push('Inserisci');
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-f="goal"]', label: 'Obiettivo', text: 'Sconto' } });
    await until(() => dictated().length === 1);
    assert.deepStrictEqual(dictated()[0], { type: 'dictated', sel: '[data-f="goal"]', text: 'Sconto e il coupon vale una volta' }, 'testo di partenza + dettato, senza spazi in coda');
    assert.strictEqual(ran('workbench.action.editorDictation.start'), 1);
    assert.strictEqual(ran('workbench.action.editorDictation.stop'), 1, 'la dettatura si ferma');
    assert.strictEqual(f.vscode.window.visibleTextEditors.length, 0, 'l\'editor si chiude senza salvare');
    assert.ok(f.shown.some(m => /Detta «Obiettivo»/.test(m)), f.shown.join('\n'));

    // Annulla: niente torna al campo
    answers.push('Annulla');
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '#pm', label: 'Testo', text: '' } });
    await until(() => ran('workbench.action.editorDictation.stop') === 2);
    assert.strictEqual(dictated().length, 1);
    assert.strictEqual(f.vscode.window.visibleTextEditors.length, 0);

    // dettatura che non parte (funzioni AI spente): lo dice, e si può comunque scrivere e inserire
    f.vscode._onCommand = c => { if (c === 'workbench.action.editorDictation.start') throw new Error('comando assente'); };
    answers.push(undefined); // la notifica si chiude da sola: resta il pulsante nella barra di stato
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-say="t1"]', label: 'Scrivi a Claude', text: 'scritto a mano' } });
    assert.ok(f.shown.some(m => /non è partita/.test(m)));
    await f.vscode._cmds['maatStudio.dictationDone']();
    assert.deepStrictEqual(dictated()[1], { type: 'dictated', sel: '[data-say="t1"]', text: 'scritto a mano' }, 'dalla barra di stato');

    // una seconda dettatura chiude la prima senza inserirla
    f.vscode._onCommand = null;
    answers.push(undefined, 'Inserisci');
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-crit="0"]', label: 'Criterio', text: 'primo' } });
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-crit="1"]', label: 'Criterio', text: 'secondo' } });
    await until(() => dictated().length === 3);
    assert.strictEqual(dictated()[2].sel, '[data-crit="1"]', 'solo la seconda torna al campo');
    assert.strictEqual(f.vscode.window.visibleTextEditors.length, 0);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally { done(); }
});

test('Racconta a voce: bozza con sessione di Claude che aspetta il racconto, poi il microfono', async () => {
  setUser({});
  const { repo, answers, f, done } = boot('racconto');
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    answers.push('Più tardi'); // il microfono di Claude è spento: per ora no
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { kind: 'guided', fields: { title: 'Coupon', goal: 'Sconto una volta sola' }, depth: 'medium' }, how: 'brainstorm', depth: 'medium', voice: true } });
    const d = last(f).projects[0].drafts.find(x => x.title === 'Coupon' || (x.fields && x.fields.title === 'Coupon'));
    assert.ok(d, `bozza creata: ${JSON.stringify(last(f).projects[0].drafts.map(x => x.title))}`);
    const brief = fs.readFileSync(path.join(S.draftWorkDir(repo, d.id), 'brief.md'), 'utf8');
    assert.ok(brief.includes('aspetta il mio racconto') && brief.includes('Quello che ho già scritto') && brief.includes('Sconto una volta sola'), brief);
    const st = JSON.parse(fs.readFileSync(path.join(S.draftWorkDir(repo, d.id), 'status.json'), 'utf8'));
    assert.strictEqual(st.state, 'you', 'aspetta te, non Claude');
    assert.strictEqual(st.mode, 'questions', 'a voce: domande, non brainstorming');
    const term = f.terminals.find(t => /^Maat · specifica · /.test(t.creationOptions.name));
    assert.ok(term && term.creationOptions.shellArgs.some(x => /^\/maat:spec /.test(x)), 'sessione della bozza avviata');
    assert.ok(f.shown.some(m => /microfono di Claude è spento/.test(m)), 'poi porta al microfono');
    assert.deepStrictEqual(term.sent, [], '«Più tardi»: nessun /voice');
    // senza niente di scritto va bene lo stesso
    answers.push('Più tardi');
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { kind: 'guided', fields: {}, depth: 'minimal' }, how: 'questions', depth: 'minimal', voice: true } });
    assert.ok(last(f).projects[0].drafts.length === 2, 'seconda bozza a voce');
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')) && !f.shown.some(m => /Scrivi almeno/.test(m)), f.shown.join('\n'));
  } finally { done(); }
});

test('Microfono di Claude nei campi: sessione nascosta in modo «tap», clic → parla → clic, il testo va al campo e il modello non lo legge', async () => {
  const vdir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-voce-')));
  process.env.MAAT_STUDIO_VOICE_DIR = vdir;
  process.env.MAAT_STUDIO_MIC_READY_MS = '3000';
  process.env.MAAT_STUDIO_MIC_ENTER_MS = '200';
  const { repo, f, done } = boot('mic');
  const dictated = () => f.posted.filter(m => m.type === 'dictated');
  const states = () => f.posted.filter(m => m.type === 'micState');
  const micTerm = () => f.terminals.filter(t => t.creationOptions.name === 'Maat · Microfono di Claude').pop();
  const cfgOf = term => JSON.parse(fs.readFileSync(term.creationOptions.shellArgs[1], 'utf8'));
  const hook = (term, ev, input) => {
    const h = cfgOf(term).hooks[ev][0].hooks[0];
    return execFileSync('sh', ['-c', h.command], { input: JSON.stringify(input), env: { ...process.env, ...term.creationOptions.env }, encoding: 'utf8', timeout: 30000 });
  };
  // Quello che farebbe Claude Code: all'avvio l'aggancio SessionStart, all'invio UserPromptSubmit con il testo detto.
  const start = term => hook(term, 'SessionStart', { hook_event_name: 'SessionStart' });
  const say = (term, prompt) => hook(term, 'UserPromptSubmit', { hook_event_name: 'UserPromptSubmit', prompt });
  const click = (sel, label = 'Obiettivo') => f.send({ type: 'action', action: 'dictate', project: '', arg: { sel, label, text: '', project: repo } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.dictation.id, 'claude', 'in automatico, con Claude come motore: il microfono di Claude');

    // primo clic: la sessione parte nascosta; lo Spazio arriva solo quando la sessione è pronta
    const p1 = click('[data-f="goal"]');
    await until(() => micTerm());
    const term = micTerm();
    assert.strictEqual(term.creationOptions.hideFromUser, true, 'nessun terminale in vista');
    assert.strictEqual(path.resolve(term.creationOptions.cwd), path.resolve(repo), 'nella cartella del progetto, già fidata');
    const args = term.creationOptions.shellArgs;
    assert.deepStrictEqual(args.slice(2), ['--setting-sources', 'user', '--strict-mcp-config']);
    assert.ok(!args.includes('--no-session-persistence') && !args.includes('--bare'));
    assert.deepStrictEqual(cfgOf(term).voice, { enabled: true, mode: 'tap', autoSubmit: false }, 'con autoSubmit Claude Code invia appena ci sono tre parole: l\'aggancio svuota la riga e la dettatura si ferma');
    assert.ok(states().some(s => s.state === 'starting' && s.sel === '[data-f="goal"]'), 'il campo mostra che si accende');
    await new Promise(r => setTimeout(r, 150));
    assert.deepStrictEqual(term.sent, [], 'niente Spazio prima che la sessione sia pronta');
    start(term);
    await p1;
    assert.deepStrictEqual(term.sent, [' '], 'uno Spazio: comincia ad ascoltare');
    assert.strictEqual(states().pop().state, 'listening');

    // secondo clic sullo stesso campo: lo Spazio ferma e invia; l'aggancio blocca il messaggio e il testo va al campo
    await click('[data-f="goal"]');
    assert.deepStrictEqual(term.sent, [' ', ' ']);
    assert.strictEqual(states().pop().state, 'working');
    const outp = JSON.parse(say(term, '  Perché il coupon vale una volta sola  '));
    assert.strictEqual(outp.decision, 'block');
    assert.strictEqual(outp.hookSpecificOutput.suppressOriginalPrompt, true, 'il modello non lo riceve');
    await until(() => dictated().length === 1);
    assert.deepStrictEqual(dictated()[0], { type: 'dictated', sel: '[data-f="goal"]', text: 'Perché il coupon vale una volta sola', append: true });
    await until(() => states().pop().state === null);
    await new Promise(r => setTimeout(r, 300));
    assert.deepStrictEqual(term.sent, [' ', ' '], 'arrivato il testo, nessun Invio in più');

    // un altro campo, sessione già pronta: subito in ascolto; poche parole ⇒ niente invio automatico, allora Invio
    await click('[data-crit="0"]', 'Criterio');
    assert.strictEqual(f.terminals.filter(t => t.creationOptions.name === 'Maat · Microfono di Claude').length, 1, 'la sessione si riusa');
    assert.deepStrictEqual(term.sent.slice(2), [' ']);
    await f.send({ type: 'action', action: 'dictateStop', project: '', arg: null });
    await until(() => term.sent.length === 5);
    assert.deepStrictEqual(term.sent.slice(3), [' ', '\r'], 'dopo un attimo senza testo: Invio');
    say(term, 'una volta');
    await until(() => dictated().length === 2);
    assert.strictEqual(dictated()[1].sel, '[data-crit="0"]');

    // Esc annulla: Esc alla sessione, niente al campo
    await click('[data-f="goal"]');
    await f.send({ type: 'action', action: 'dictateCancel', project: '', arg: null });
    assert.strictEqual(term.sent.pop(), '\x1b');
    assert.strictEqual(states().pop().state, null);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));

    // la sessione non dà segni di vita: si mostra la sua finestra invece di aspettare a vuoto
    term.exitStatus = { code: 0 }; f.vscode.window.onDidCloseTerminal.fire(term);
    process.env.MAAT_STUDIO_MIC_READY_MS = '300';
    await click('[data-f="goal"]');
    assert.ok(toasts(f).some(t => /non risponde: ti mostro la sua finestra/.test(t)), toasts(f).join('\n'));
    assert.strictEqual(states().pop().state, null);

    // il microfono si chiude con un errore appena aperto: si dice perché e si offre la riserva
    const n0 = f.shown.length;
    const t2 = micTerm();
    t2.exitStatus = { code: 1 }; f.vscode.window.onDidCloseTerminal.fire(t2);
    await until(() => f.shown.slice(n0).some(x => /Il microfono di Claude non è partito/.test(x)));
  } finally { done(); delete process.env.MAAT_STUDIO_VOICE_DIR; delete process.env.MAAT_STUDIO_MIC_READY_MS; delete process.env.MAAT_STUDIO_MIC_ENTER_MS; }
});

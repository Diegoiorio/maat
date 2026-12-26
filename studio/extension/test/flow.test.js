'use strict';
require('./lang-it');
// Il giro delle specifiche con un VS Code finto: idea → domande di Claude → risposte → specifica → task → test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode, taskArgs } = require('./helpers');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('specifiche: domande, risposte dal pannello, task dalla specifica, test, messaggi a Claude', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-flow-')));
  const claudeHome = path.join(root, 'claude-home'); fs.mkdirSync(claudeHome);
  process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');

  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();

    // 0. ambiente: Maat manca (cartella di Claude finta e vuota), poi c'è; il comando si copia
    let env = last(f).projects[0].env.map(e => `${e.level}:${e.key}`);
    assert.deepStrictEqual(env, ['error:maat', 'warn:tests']);
    answers.push('Mostrami come installarlo');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Prova senza Maat', mode: 'change' } });
    assert.strictEqual(f.terminals.length, 0, 'senza Maat non parte, se non lo chiedi');
    assert.strictEqual(f.posted.filter(m => m.type === 'model').pop().select.view, 'overview', 'porta alla scheda con i comandi');
    fs.mkdirSync(path.join(claudeHome, 'plugins'));
    fs.writeFileSync(path.join(claudeHome, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.1.0' }] } }));
    await f.send({ type: 'action', action: 'envRecheck', project: repo });
    assert.deepStrictEqual(last(f).projects[0].env.map(e => e.key), ['tests'], 'ricontrollato: Maat c\'è');
    await f.send({ type: 'action', action: 'copy', project: repo, arg: { text: 'claude plugin install maat@maat' } });
    assert.deepStrictEqual(f.executed.pop(), ['clipboard', 'claude plugin install maat@maat']);

    // 1. bozza salvata dal pannello
    await f.send({ type: 'saveDraft', project: repo, tmp: 'n1', draft: { kind: 'guided', fields: { title: 'Coupon una volta sola' } } });
    const saved = f.posted.find(m => m.type === 'draftSaved' && m.tmp === 'n1');
    assert.ok(saved && saved.id, 'il pannello riceve l\'id della bozza');

    // 1b. regole del progetto: finiscono in fondo a ogni specifica
    await f.send({ type: 'action', action: 'setRules', project: repo, arg: { text: '- I test si scrivono con vitest' } });
    assert.strictEqual(last(f).projects[0].rules, '- I test si scrivono con vitest');

    // 2. «Fammi le domande», profondità massima
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { id: saved.id, kind: 'guided', fields: { title: 'Coupon una volta sola', goal: 'Ogni coupon vale una volta per cliente.' } }, how: 'questions', depth: 'deep' } });
    assert.strictEqual(f.terminals.length, 1);
    const dt = f.terminals[0];
    const briefRel = `.maat/studio/drafts/${saved.id}/brief.md`;
    // gli agganci di Claude Code anche per la bozza (attività e richieste nel terminale), nella sua cartella di lavoro
    const [s0, s1, o1, sid, a1] = dt.creationOptions.shellArgs;
    assert.strictEqual(s0, '--settings');
    assert.ok(fs.existsSync(s1) && JSON.parse(fs.readFileSync(s1, 'utf8')).hooks.Notification, 'con l\'aggancio delle richieste');
    assert.ok(!JSON.parse(fs.readFileSync(s1, 'utf8')).hooks.Stop, 'senza quello che riscrive lo stato: lo stato della bozza è della skill');
    assert.strictEqual(dt.creationOptions.env.MAAT_STUDIO_WT, path.join(repo, '.maat', 'studio', 'drafts', saved.id));
    assert.strictEqual(o1, '--session-id', 'ogni bozza ha la sua sessione di Claude');
    assert.match(sid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.strictEqual(a1, `/maat:spec ${briefRel}`);
    assert.strictEqual(dt.creationOptions.cwd, repo, 'la specifica si prepara nella cartella principale');
    assert.strictEqual(dt.creationOptions.env.MAAT_STUDIO_TASK, `d:${saved.id}`);
    const brief = fs.readFileSync(path.join(repo, ...briefRel.split('/')), 'utf8');
    assert.match(brief, /^---\ndepth: deep\nmode: questions\n---/);
    assert.match(brief, /# Coupon una volta sola/);
    assert.match(brief, /## Regole del progetto\n\n- I test si scrivono con vitest\n$/);
    assert.strictEqual(sh(repo, 'status', '--porcelain'), '', 'la cartella delle bozze è fuori da git');
    let d = last(f).projects[0].drafts[0];
    assert.strictEqual(d.st, 'run');
    assert.strictEqual(d.view, 'run', 'lo stato di vista della bozza (lib/model.js draftExtras), lo stesso delle task');
    assert.strictEqual(last(f).projects[0].drafts.length, 1, 'stessa bozza, non una seconda');

    // 3. Claude chiede; arriva la notifica; si risponde dal pannello
    const dir = path.join(repo, '.maat', 'studio', 'drafts', saved.id);
    S.writeJson(path.join(dir, 'status.json'), { step: 'questions', state: 'waiting', note: 'Due cose da decidere', questions: [{ id: 'chi', text: 'Vale anche per gli ospiti?', why: 'cambia dove si salva l\'uso', options: [{ label: 'Sì, per email', recommended: true }, { label: 'No' }] }, { id: 'msg', text: 'Testo del messaggio?' }], suggestions: [{ kind: 'missing', text: 'Manca cosa succede ai coupon aziendali' }] });
    await refresh();
    d = last(f).projects[0].drafts[0];
    assert.strictEqual(d.st, 'you');
    assert.strictEqual(d.questions.length, 2);
    assert.strictEqual(d.suggestions[0].text, 'Manca cosa succede ai coupon aziendali');
    assert.ok(f.shown.some(s => /domande sulla specifica/.test(s)), 'notifica quando Claude aspetta');
    // il controllo dopo l'invio: la cartella dei trascritti di questa sessione c'è, e nessuno ci scrive
    const SE = require('../lib/sessions'); const projOld = process.env.MAAT_STUDIO_CLAUDE_PROJECTS; process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(claudeHome, 'projects'); const sdir = path.join(claudeHome, 'projects', SE.encodeCwd(repo)); fs.mkdirSync(sdir, { recursive: true }); SE._reset();
    process.env.MAAT_STUDIO_DELIVER_MS = '60';
    const shown0 = f.shown.length;
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'draft', id: saved.id, answers: { chi: { choice: ['Sì, per email'] }, msg: { text: 'Hai già usato questo coupon' } }, extra: { suggestions: ['Manca cosa succede ai coupon aziendali'], note: '' } } });
    const ans = fs.readFileSync(path.join(dir, 'answers.md'), 'utf8');
    assert.match(ans, /Scelta: Sì, per email/);
    assert.match(ans, /Risposta: Hai già usato questo coupon/);
    assert.match(ans, /## Suggerimenti accettati/);
    // la riga nomina il file di questo invio (answers-<id>.md), con le stesse risposte; answers.md è l'ultimo arrivato
    assert.strictEqual(dt.sent.length, 1);
    const m1 = new RegExp(`^Ho risposto nel pannello di Maat Studio: leggi \\.maat/studio/drafts/${saved.id}/(answers-[\\w-]+\\.md) e continua\\.$`).exec(dt.sent[0]);
    assert.ok(m1, dt.sent[0]);
    assert.strictEqual(fs.readFileSync(path.join(dir, m1[1]), 'utf8'), ans);
    // il testo senza Invio, poi Invio da solo: insieme, Claude Code li prende per un incolla e la riga resta nel campo
    await new Promise(r => setTimeout(r, 30));
    assert.deepStrictEqual(dt.keys.slice(-2), [[dt.sent[0], false], ['\r', false]]);
    // Claude non ha scritto niente nel trascritto dopo l'invio: il messaggio è fermo, lo si dice (con le uscite)
    await new Promise(r => setTimeout(r, 150));
    assert.ok(f.shown.slice(shown0).some(x => /il messaggio non è partito/.test(x)), JSON.stringify(f.shown.slice(shown0)));
    // partito davvero (il trascritto si muove): nessun avviso
    const shown1 = f.shown.length;
    fs.writeFileSync(path.join(sdir, 'sessione.jsonl'), '{}\n'); // Claude scrive nel trascritto (entro un secondo dall'invio)
    await f.send({ type: 'action', action: 'draftReply', project: repo, arg: { id: saved.id, text: 'Va bene la A' } });
    await new Promise(r => setTimeout(r, 150));
    assert.strictEqual(dt.sent[dt.sent.length - 1], 'Va bene la A');
    assert.ok(!f.shown.slice(shown1).some(x => /non è partito/.test(x)), JSON.stringify(f.shown.slice(shown1)));
    // 2.1.358: il trascritto si muove solo per una notifica automatica (un comando in background finito): non è la
    // prova che il messaggio è arrivato, l'avviso resta (0.18.10)
    const shown2 = f.shown.length;
    fs.writeFileSync(path.join(sdir, 'sessione2.jsonl'), [{ type: 'assistant', timestamp: new Date(Date.now() - 60000).toISOString(), message: { id: 'sessione2', content: [{ type: 'text', text: 'Quale delle due?' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' } }, { type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), content: '<task-notification><task-id>b1</task-id></task-notification>' }].map(x => JSON.stringify(x)).join('\n') + '\n');
    await f.send({ type: 'action', action: 'draftReply', project: repo, arg: { id: saved.id, text: 'Va bene la B' } });
    await new Promise(r => setTimeout(r, 150));
    assert.ok(f.shown.slice(shown2).some(x => /il messaggio non è partito/.test(x)), JSON.stringify(f.shown.slice(shown2)));
    // il tuo messaggio messo in coda (Claude occupato): arrivato, nessun avviso
    const shown3 = f.shown.length;
    fs.writeFileSync(path.join(sdir, 'sessione3.jsonl'), [{ type: 'assistant', timestamp: new Date(Date.now() - 60000).toISOString(), message: { id: 'sessione3', content: [{ type: 'text', text: 'Quale delle due?' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' } }, { type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), content: 'Va bene la C' }].map(x => JSON.stringify(x)).join('\n') + '\n');
    await f.send({ type: 'action', action: 'draftReply', project: repo, arg: { id: saved.id, text: 'Va bene la C' } });
    await new Promise(r => setTimeout(r, 150));
    assert.ok(!f.shown.slice(shown3).some(x => /non è partito/.test(x)), JSON.stringify(f.shown.slice(shown3)));
    delete process.env.MAAT_STUDIO_DELIVER_MS;
    if (projOld === undefined) delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS; else process.env.MAAT_STUDIO_CLAUDE_PROJECTS = projOld; SE._reset();
    assert.strictEqual(last(f).projects[0].drafts[0].st, 'run', 'dopo le risposte Claude riprende');
    assert.ok(f.posted.some(m => m.type === 'answersSent' && m.key === `draft:${saved.id}`), 'il pannello svuota il modulo solo dopo la conferma');

    // 3b. sessione chiusa (VS Code riaperto): le risposte non si perdono, Claude riprende LA SUA sessione e le legge
    dt.dispose();
    S.writeJson(path.join(dir, 'status.json'), { step: 'questions', state: 'waiting', questions: [{ id: 'q3', text: 'E i coupon scaduti?' }] });
    await refresh();
    assert.strictEqual(last(f).projects[0].drafts[0].st, 'you');
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'draft', id: saved.id, answers: { q3: { text: 'Rifiutati' } } } });
    assert.strictEqual(f.terminals.length, 2, 'una sessione ripresa');
    const dt2 = f.terminals[1];
    assert.deepStrictEqual(dt2.creationOptions.shellArgs.slice(2, 4), ['--resume', sid]);
    const m2 = /leggi \.maat\/studio\/drafts\/[^/]+\/(answers-[\w-]+\.md) e continua\.$/.exec(dt2.creationOptions.shellArgs[4]);
    assert.ok(m2 && m2[1] !== m1[1], 'un file nuovo per il secondo invio: ' + dt2.creationOptions.shellArgs[4]);
    assert.match(fs.readFileSync(path.join(dir, m2[1]), 'utf8'), /Risposta: Rifiutati/);
    assert.strictEqual(fs.readFileSync(path.join(dir, m1[1]), 'utf8'), ans, 'il primo invio non cambia');
    assert.match(fs.readFileSync(path.join(dir, 'answers.md'), 'utf8'), /Risposta: Rifiutati/);

    // 3c. «Chiedi una modifica» (draftSay): la bozza torna al lavoro solo se la richiesta parte davvero
    S.writeJson(path.join(dir, 'status.json'), { step: 'write', state: 'waiting', note: 'Prima stesura' });
    await f.send({ type: 'action', action: 'draftSay', project: repo, arg: { id: saved.id, text: 'Aggiungi i coupon aziendali' } });
    assert.strictEqual(dt2.sent[dt2.sent.length - 1], 'Aggiungi i coupon aziendali');
    assert.strictEqual(S.readJson(path.join(dir, 'status.json')).state, 'running', 'richiesta consegnata: al lavoro');
    // sessione chiusa e conversazione sparita: la ripresa non parte, la bozza resta com'era e si chiede cosa fare
    dt2.dispose();
    S.writeJson(path.join(dir, 'status.json'), { step: 'write', state: 'waiting', note: 'Prima stesura' });
    { const projOld2 = process.env.MAAT_STUDIO_CLAUDE_PROJECTS; const empty = path.join(claudeHome, 'vuoti'); fs.mkdirSync(empty, { recursive: true }); process.env.MAAT_STUDIO_CLAUDE_PROJECTS = empty; SE._reset();
      const n0 = f.terminals.length, w0 = f.shown.length;
      await f.send({ type: 'action', action: 'draftSay', project: repo, arg: { id: saved.id, text: 'Aggiungi i coupon scaduti' } });
      assert.strictEqual(f.terminals.length, n0, 'nessuna sessione aperta');
      assert.strictEqual(S.readJson(path.join(dir, 'status.json')).state, 'waiting', 'la bozza non finge di lavorare');
      assert.ok(f.shown.slice(w0).some(x => /non si trova più/.test(x)), JSON.stringify(f.shown.slice(w0)));
      if (projOld2 === undefined) delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS; else process.env.MAAT_STUDIO_CLAUDE_PROJECTS = projOld2; SE._reset(); }

    // 4. specifica pronta → task
    fs.writeFileSync(path.join(dir, 'spec.md'), '# Coupon una volta sola\n\n## Criteri di accettazione\n\n- [ ] il secondo uso mostra un errore\n');
    S.writeJson(path.join(dir, 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    assert.strictEqual(last(f).projects[0].drafts[0].st, 'ready');
    assert.ok(f.shown.some(s => /specifica «Coupon una volta sola» è pronta/.test(s)));
    await f.send({ type: 'action', action: 'draftToTask', project: repo, arg: { id: saved.id, depth: 'minimal', mode: 'change' } });
    assert.strictEqual(f.terminals.length, 3);
    const tt = f.terminals[2];
    assert.deepStrictEqual(taskArgs(tt.creationOptions.shellArgs), ['/maat:change .maat/studio/spec.md']);
    const wt = tt.creationOptions.cwd;
    { const wspec = fs.readFileSync(path.join(wt, '.maat', 'studio', 'spec.md'), 'utf8'), QN = require('../lib/questions');
      assert.ok(wspec.includes(QN.NOTE), 'la task riceve la nota su come fare le domande');
      assert.strictEqual(QN.stripNote(wspec), fs.readFileSync(path.join(dir, 'spec.md'), 'utf8'), 'per il resto è la specifica'); }
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'status.json'), 'utf8')).depth, 'minimal');
    assert.strictEqual(sh(wt, 'status', '--porcelain'), '');
    assert.strictEqual(dt2.exitStatus && dt2.exitStatus.code, 0, 'la sessione della specifica si chiude');
    let p = last(f).projects[0];
    const t = p.tasks[0];
    assert.strictEqual(t.title, 'Coupon una volta sola');
    assert.strictEqual(t.hasSpec, true);
    assert.strictEqual(p.drafts[0].st, 'task');
    assert.strictEqual(p.drafts[0].taskId, t.id);

    // 5. domande del piano con il modulo, e un messaggio libero su una riga sola
    S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'plan', state: 'waiting', questions: [{ id: 'q1', text: 'Tabella nuova o colonna?', options: ['Tabella', 'Colonna'] }] });
    await refresh();
    assert.strictEqual(last(f).projects[0].tasks[0].st, 'you');
    // con il terminale aperto la consegna finisce (risolve): un invio che resta appeso lascia il pannello «in corso»
    const within = (pr, what) => Promise.race([pr, new Promise((_, no) => setTimeout(() => no(new Error(what + ': la consegna al terminale aperto non è finita')), 15000).unref())]);
    await within(f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'task', id: t.id, answers: { q1: { choice: ['Tabella'] } } } }), 'risposte');
    assert.match(fs.readFileSync(path.join(wt, '.maat', 'studio', 'answers.md'), 'utf8'), /Scelta: Tabella/);
    assert.match(tt.sent.pop(), /^Ho risposto nel pannello di Maat Studio: leggi \.maat\/studio\/answers-[\w-]+\.md e continua\.$/);
    // e il terminale si vede senza prendere la tastiera
    const shown = tt.shows.length;
    await within(f.send({ type: 'action', action: 'say', project: repo, id: t.id, arg: { text: 'riga uno\nriga due' } }), 'messaggio');
    assert.strictEqual(tt.sent.pop(), 'riga uno riga due', 'un a capo invierebbe il messaggio a metà');
    assert.ok(tt.shows.length > shown && tt.shows.slice(shown).every(Boolean), 'il terminale si mostra senza la tastiera: ' + JSON.stringify(tt.shows));
    // un clic su un'opzione rimette subito la task al lavoro
    S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'plan', state: 'waiting', note: 'Approvi il piano?', todo: [{ text: 'tabella', done: false }] });
    await refresh();
    await f.send({ type: 'action', action: 'answer', project: repo, id: t.id, arg: 'Approvo il piano: procedi.' });
    assert.strictEqual(tt.sent.pop(), 'Approvo il piano: procedi.');
    const st1 = JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'status.json'), 'utf8'));
    assert.strictEqual(st1.state, 'running');
    assert.deepStrictEqual(st1.todo, [{ text: 'tabella', done: false }], 'il resto dello stato resta');

    // 6. test della task con il comando del progetto
    await S.saveSettings(repo, { ...(await S.loadSettings(repo)), testCommand: 'node -e "console.log(\'2 passed\')"' });
    await refresh();
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    p = last(f).projects[0];
    const run = p.tasks[0].testRuns.pop();
    assert.strictEqual(run.ok, true);
    assert.strictEqual(run.passed, 2);
    assert.ok(p.events.some(e => e.type === 'tests' && e.task === t.id && e.ok));

    // 7. «Avvia subito la task» da testo libero
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { kind: 'free', fields: {}, free: '# Esporta CSV\n\nObiettivo: dare gli ordini al commercialista.' }, how: 'task', depth: 'medium', mode: 'change' } });
    assert.strictEqual(f.terminals.length, 4);
    assert.deepStrictEqual(taskArgs(f.terminals[3].creationOptions.shellArgs), ['/maat:change .maat/studio/spec.md']);
    p = last(f).projects[0];
    const t2 = p.tasks.find(x => x.title === 'Esporta CSV');
    assert.ok(t2, 'task con il titolo della specifica');
    assert.match(fs.readFileSync(path.join(t2.worktree, '.maat', 'studio', 'spec.md'), 'utf8'), /Obiettivo: dare gli ordini[\s\S]*## Regole del progetto/);
    await f.send({ type: 'action', action: 'setRules', project: repo, arg: { text: '  ' } });
    assert.strictEqual(last(f).projects[0].rules, '', 'vuoto: regole tolte');
    assert.strictEqual(p.drafts.find(x => x.taskId === t2.id).st, 'task');

    // 8. cronologia: ogni passo ha lasciato una traccia leggibile
    const types = p.events.map(e => e.type);
    for (const ty of ['spec', 'status', 'answer', 'created', 'tests']) assert.ok(types.includes(ty), `evento ${ty}`);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));

    // 8b. «Riprendi tutte»: VS Code riaperto, la sessione della task è chiusa
    tt.dispose();
    S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'code', state: 'running' });
    await refresh();
    assert.strictEqual(last(f).projects[0].tasks.find(x => x.id === t.id).st, 'stop');
    const n0 = f.terminals.length;
    await f.send({ type: 'action', action: 'resumeAll', project: '' });
    assert.strictEqual(f.terminals.length, n0 + 1, 'una sola sessione da riprendere');
    assert.deepStrictEqual(taskArgs(f.terminals[n0].creationOptions.shellArgs), ['--resume', (a => a[a.indexOf('--session-id') + 1])(tt.creationOptions.shellArgs)], 'la sessione della task, non l\'ultima della cartella');
    assert.strictEqual(f.terminals[n0].creationOptions.cwd, wt);
    await f.send({ type: 'action', action: 'resumeAll', project: '' });
    assert.strictEqual(f.terminals.length, n0 + 1, 'una sessione già aperta non si riapre');

    // 9. una bozza vuota non parte
    const before = f.terminals.length;
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { kind: 'free', free: '   ' }, how: 'questions' } }).catch(() => {});
    assert.strictEqual(f.terminals.length, before);
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});

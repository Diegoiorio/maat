'use strict';
require('./lang-it');
// Codex come motore: un codex finto (script sh) risponde come quello vero secondo la sua documentazione
// (login status, plugin list --json, plugin marketplace add, plugin add) e registra i comandi.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const fake = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-codex-')));
process.env.MAAT_STUDIO_POLL_MS = '30';
process.env.MAAT_STUDIO_NO_PATH_PROBE = '1';
process.env.FAKE_DIR = fake;
fs.mkdirSync(path.join(fake, 'vscode-ext'));
process.env.MAAT_STUDIO_VSCODE_EXT_DIR = path.join(fake, 'vscode-ext');
process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(fake, 'codex-sessions'); // mai ~/.codex

const CODEX = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/log"
case "$1 $2" in
  "login status") if [ -f "$FAKE_DIR/logged" ]; then echo "Logged in using ChatGPT"; else echo "Not logged in" >&2; exit 1; fi ;;
  "plugin list") if [ -f "$FAKE_DIR/maat.json" ]; then cat "$FAKE_DIR/maat.json"; else echo '{"plugins":[]}'; fi ;;
  "plugin marketplace") echo '{"ok":true}' ;;
  "plugin add") printf '%s' '{"plugins":[{"name":"maat@maat","version":"2.2.0","enabled":true}]}' > "$FAKE_DIR/maat.json" ;;
esac
`;
const codexBin = path.join(fake, 'codex');
fs.writeFileSync(codexBin, CODEX, { mode: 0o755 });
const log = () => { try { return fs.readFileSync(path.join(fake, 'log'), 'utf8').trim().split('\n'); } catch { return []; } };
const { fakeVscode } = require('./helpers');
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);
async function until(fn, ms = 20000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }

test('Codex: Benvenuto e Prepara tutto con i comandi di Codex, task e revisione con le skill di Maat, ritorno a Claude', { timeout: 120000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-codex-')));
  const repo = path.join(root, 'negozio');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const git = (...a) => execFileSync('git', a, { cwd: repo });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); git('add', '-A'); git('commit', '-q', '-m', 'inizio');
  fs.writeFileSync(path.join(fake, 'maat.json'), '{"plugins":[{"name":"maat@maat","version":"2.1.0"}]}'); // Maat senza Codex
  const f = fakeVscode(repo, []);
  Object.assign(f.vscode._config, { engine: 'codex', codexPath: codexBin, claudePath: path.join(fake, 'nessun-claude') });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await until(() => last(f).setup && last(f).setup.login === false && last(f).setup.maatVersion === '2.1.0');
    await f.vscode._cmds['maatStudio.refresh']();
    const st = last(f).setup;
    assert.deepStrictEqual([st.engine, st.engineLabel, st.loginTitle, st.maatMin, st.claude, st.maat, st.ready], ['codex', 'Codex', 'Accesso a ChatGPT', '2.2.0', true, false, false], JSON.stringify(st));
    assert.deepStrictEqual(st.install, ['codex plugin marketplace add Diegoiorio/maat --ref v2.2.0', 'codex plugin add maat@maat']);
    const env = last(f).projects[0].env;
    const old = env.find(e => e.key === 'maat-old');
    assert.ok(old && old.level === 'error' && old.setup && /Codex/.test(old.title), JSON.stringify(env));
    assert.ok(env.some(e => e.key === 'login' && e.title === 'Codex non ha un accesso'), JSON.stringify(env));

    const run = f.send({ type: 'action', action: 'setup', project: repo });
    await until(() => f.terminals.some(t => t.creationOptions.name === 'Maat · Accesso a ChatGPT'));
    const lt = f.terminals.find(t => t.creationOptions.name === 'Maat · Accesso a ChatGPT');
    assert.deepStrictEqual([lt.creationOptions.shellPath, lt.creationOptions.shellArgs], [codexBin, ['login']]);
    assert.ok(!log().some(l => l.startsWith('plugin marketplace')), 'Maat aspetta l\'accesso');
    fs.writeFileSync(path.join(fake, 'logged'), '');
    await run;
    const L = log();
    assert.ok(L.includes('plugin marketplace add Diegoiorio/maat --ref v2.2.0 --json'), L.join('\n'));
    assert.ok(L.includes('plugin add maat@maat --json'), L.join('\n'));
    assert.ok(!L.some(l => /^auth|--claudeai|plugin install/.test(l)), 'nessun comando di Claude dato a codex');
    assert.strictEqual(toasts(f).pop(), 'Pronto: accesso fatto · Maat 2.2.0 installato.');
    assert.strictEqual(last(f).setup.ready, true, JSON.stringify(last(f).setup));

    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Esporta gli ordini in CSV', mode: 'change', start: 'go' } });
    const term = f.terminals.find(t => t.creationOptions.name === 'Maat · Esporta gli ordini in CSV');
    assert.ok(term, f.terminals.map(t => t.creationOptions.name).join(', '));
    assert.deepStrictEqual([term.creationOptions.shellPath, term.creationOptions.shellArgs], [codexBin, ['Usa la skill «change» del plugin Maat ($change) con questa richiesta: Esporta gli ordini in CSV']]);
    const t = last(f).projects[0].tasks[0];
    await f.send({ type: 'action', action: 'review', project: repo, id: t.id });
    assert.strictEqual(term.sent.pop(), 'Usa la skill «review» del plugin Maat ($review) sulle modifiche di questa cartella.');

    // modalità nativa con Codex: niente skill di Maat; «notify» di Codex a fine turno scrive «tocca a te»
    process.env.MAAT_STUDIO_NATIVE_DIR = path.join(fake, 'agganci');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon nativo', start: 'go' } });
    const nt = f.terminals.find(x => x.creationOptions.name === 'Codex · Coupon nativo');
    assert.ok(nt, f.terminals.map(x => x.creationOptions.name).join(', '));
    const na = nt.creationOptions.shellArgs;
    assert.strictEqual(na[0], '-c');
    assert.ok(na[1].startsWith('notify=['), na[1]);
    assert.deepStrictEqual(na.slice(2), ['Coupon nativo'], 'la richiesta così com\'è');
    const notify = JSON.parse(na[1].slice('notify='.length));
    // come lo chiama Codex: l'evento come ultimo argomento, stdin lasciato aperto (lo script non deve leggerlo)
    await new Promise((res, rej) => {
      const ch = require('child_process').spawn(notify[0], [...notify.slice(1), '{"type":"agent-turn-complete"}'], { cwd: nt.creationOptions.cwd, env: { ...process.env, ...nt.creationOptions.env }, stdio: ['pipe', 'ignore', 'ignore'] });
      const timer = setTimeout(() => { ch.kill(); rej(new Error('notify resta appeso a stdin')); }, 5000);
      ch.on('exit', c => { clearTimeout(timer); c === 0 ? res() : rej(new Error('uscita ' + c)); });
    });
    await f.vscode._cmds['maatStudio.refresh']();
    const ntask = () => last(f).projects[0].tasks.find(x => x.title === 'Coupon nativo');
    assert.strictEqual(ntask().st, 'you', 'fine turno di Codex: tocca a te');
    await f.send({ type: 'action', action: 'say', project: repo, id: ntask().id, arg: { text: 'aggiungi i test' } });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(ntask().st, 'run', 'scritto dal pannello: torna al lavoro');
    delete process.env.MAAT_STUDIO_NATIVE_DIR;

    // non si passa a un motore non configurato (qui Claude manca): si dice e si offre di configurarlo
    const nShown = f.shown.length;
    await f.send({ type: 'action', action: 'setEngine', project: repo, arg: { engine: 'claude' } });
    assert.strictEqual(f.vscode._config.engine, 'codex', 'resta Codex');
    assert.ok(f.shown.slice(nShown).some(x => /Claude Code non è ancora configurato/.test(x)), f.shown.slice(nShown).join('\n'));
    // scelto Claude dalle impostazioni ma non pronto, Codex pronto: si usa Codex e lo si dice
    f.vscode._config.engine = 'claude';
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.engine, 'codex', 'ripiego sul motore pronto');
    assert.ok(toasts(f).some(x => /Claude Code non è pronto: uso Codex/.test(x)), toasts(f).join('\n'));
    // la task nata con Codex si riprende con Codex
    term.dispose();
    await until(() => last(f).projects[0].tasks[0].engine === 'codex');
    // nessuna sessione certa: niente «--last», si chiede quale riprendere (qui: nessuna risposta, nessun terminale)
    const picks = [];
    let answer = () => undefined;
    f.vscode.window.showQuickPick = async (items, o) => { picks.push({ items, o }); return answer(items); };
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(t.worktree, '.maat', 'studio', 'codex-session.json'), 'utf8')).since > 0, true, 'avvio annotato');
    const nTerm = f.terminals.length;
    await f.send({ type: 'action', action: 'resume', project: repo, id: t.id });
    await until(() => picks.length === 1);
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(f.terminals.length, nTerm, 'nessuna ripresa automatica');
    assert.match(picks[0].o.placeHolder, /nessuna sessione di Codex trovata/);
    assert.deepStrictEqual(picks[0].items.map(i => !!i.fresh), [true], 'solo «Nuova sessione»');
    assert.ok(!log().some(l => /--last/.test(l)) && !f.terminals.some(x => (x.creationOptions.shellArgs || []).includes('--last')));
    // con il file della sessione di Codex della sua cartella: si riprende quella, non l'ultima di Codex in assoluto
    const sdir = path.join(fake, 'codex-sessions', '2026', '12', '23');
    fs.mkdirSync(sdir, { recursive: true });
    const sid = '0199aaaa-1111-7222-8333-444455556666', meta = (id, cwd) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'session_meta', payload: { id, cwd } }) + '\n';
    fs.writeFileSync(path.join(sdir, `rollout-2026-12-23T09-00-00-${sid}.jsonl`), meta(sid, t.worktree));
    fs.writeFileSync(path.join(sdir, 'rollout-2026-12-23T09-30-00-0199bbbb-1111-7222-8333-444455556666.jsonl'), meta('0199bbbb-1111-7222-8333-444455556666', path.join(root, 'altro')));
    await new Promise(r => setTimeout(r, 600)); // l'elenco dei file si rilegge al massimo ogni mezzo secondo
    await f.send({ type: 'action', action: 'resume', project: repo, id: t.id });
    const third = f.terminals.filter(x => x.creationOptions.name.startsWith('Maat · Esporta gli ordini in CSV')).pop();
    assert.deepStrictEqual(third.creationOptions.shellArgs.slice(0, 2), ['resume', sid]);
    assert.strictEqual(picks.length, 1, 'sessione certa: nessuna domanda');
    // approvazione dal pannello con Codex (0.18.5): una richiesta di permesso elevato vera nel file della sessione. La
    // risposta è un tasto solo («y»), verificato sulla richiesta di adesso; una scelta a più tasti o una richiesta
    // vecchia non arrivano al terminale.
    {
      const ts = s => new Date(Date.now() - s * 1000).toISOString();
      fs.appendFileSync(path.join(sdir, `rollout-2026-12-23T09-00-00-${sid}.jsonl`), [
        JSON.stringify({ timestamp: ts(800), type: 'turn_context', payload: { model: 'gpt-5.5-codex', approval_policy: 'on-request' } }),
        JSON.stringify({ timestamp: ts(60), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'e1', input: 'await tools.exec_command({command: "git push origin main", sandbox_permissions: "require_escalated", justification: "Posso pubblicare il ramo?"})' } }),
      ].join('\n') + '\n');
      await new Promise(r => setTimeout(r, 600));
      await f.vscode._cmds['maatStudio.refresh']();
      const ct = () => last(f).projects[0].tasks.find(x => x.id === t.id);
      assert.strictEqual((ct().ask || {}).kind, 'perm', JSON.stringify(ct().ask));
      const at = ct().ask.at, k = third.keys.length;
      for (const bad of [`q:0,1@${at}`, `q:0@${at}`, `yes@${at - 5000}`]) {
        await f.send({ type: 'action', action: 'askAnswer', project: repo, id: t.id, arg: bad });
        assert.strictEqual(third.keys.length, k, `${bad}: nessun tasto a Codex`);
      }
      await f.send({ type: 'action', action: 'askAnswer', project: repo, id: t.id, arg: `yes@${at}` });
      assert.deepStrictEqual(third.keys.slice(k), [['y', false]], 'Codex: «y», solo questa volta');
    }
    // due sessioni nate insieme nel worktree della task nativa: si sceglie dall'elenco, e la scelta resta annotata
    nt.dispose();
    const ntWt = ntask().worktree, now = Date.now(), cx = n => `0199cccc-1111-7222-8333-00000000000${n}`;
    const at = (id, ms) => JSON.stringify({ timestamp: new Date(ms).toISOString(), type: 'session_meta', payload: { id, cwd: ntWt } }) + '\n' + JSON.stringify({ timestamp: new Date(ms).toISOString(), type: 'event_msg', payload: { type: 'user_message', message: 'Coupon nativo ' + id.slice(-1) } }) + '\n';
    fs.writeFileSync(path.join(sdir, `rollout-2026-12-23T10-00-00-${cx(1)}.jsonl`), at(cx(1), now));
    fs.writeFileSync(path.join(sdir, `rollout-2026-12-23T10-00-01-${cx(2)}.jsonl`), at(cx(2), now + 1000));
    await new Promise(r => setTimeout(r, 600));
    answer = items => items.find(i => i.c && i.c.id === cx(1));
    await f.send({ type: 'action', action: 'resume', project: repo, id: ntask().id });
    await until(() => f.terminals.some(x => (x.creationOptions.shellArgs || []).includes(cx(1))));
    assert.strictEqual(picks.length, 2);
    assert.match(picks[1].o.placeHolder, /non so con certezza/);
    assert.deepStrictEqual(picks[1].items.filter(i => i.c).map(i => [i.c.id, i.detail]), [[cx(2), 'Coupon nativo 2'], [cx(1), 'Coupon nativo 1']], 'dalla più recente, col primo messaggio');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ntWt, '.maat', 'studio', 'codex-session.json'), 'utf8')).id, cx(1));
    // «Revisione» con la sessione chiusa e non certa: lo stato «in corso» arriva con la riga, dopo la scelta (prima:
    // la riga partiva e lo stato restava quello di prima)
    for (const x of f.terminals.filter(x => (x.creationOptions.shellArgs || []).includes(cx(1)))) x.dispose();
    fs.rmSync(path.join(ntWt, '.maat', 'studio', 'codex-session.json'));
    fs.writeFileSync(path.join(ntWt, '.maat', 'status.json'), JSON.stringify({ step: 'done', state: 'done' }));
    await f.vscode._cmds['maatStudio.refresh']();
    const nRev = f.terminals.length, pRev = picks.length;
    await f.send({ type: 'action', action: 'review', project: repo, id: ntask().id });
    await until(() => f.terminals.length > nRev);
    assert.strictEqual(picks.length, pRev + 1, 'passata dalla scelta');
    assert.ok(f.terminals[nRev].creationOptions.shellArgs.some(x => /\$review/.test(x)), JSON.stringify(f.terminals[nRev].creationOptions.shellArgs));
    await until(() => JSON.parse(fs.readFileSync(path.join(ntWt, '.maat', 'status.json'), 'utf8')).step === 'review');
    assert.deepStrictEqual((({ step, state }) => [step, state])(JSON.parse(fs.readFileSync(path.join(ntWt, '.maat', 'status.json'), 'utf8'))), ['review', 'running']);
    f.terminals[nRev].dispose();
    // bozza di Codex con la sessione chiusa e non certa: le risposte risultano inviate solo se la riga parte davvero
    // (prima: «non inviate» subito, e poi la scelta le mandava lo stesso; reinviate, arrivavano due volte)
    await f.send({ type: 'saveDraft', project: repo, tmp: 'cx1', draft: { kind: 'guided', fields: { title: 'Bozza Codex' } } });
    const did = f.posted.find(m => m.type === 'draftSaved' && m.tmp === 'cx1').id;
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { id: did, kind: 'guided', fields: { title: 'Bozza Codex', goal: 'Una prova.' } }, how: 'questions', depth: 'minimal' } });
    const dterm = f.terminals.filter(x => x.creationOptions.name.startsWith('Maat · specifica · Bozza Codex')).pop();
    assert.ok(dterm, 'la bozza parte con Codex');
    dterm.dispose();
    const ddir = path.join(repo, '.maat', 'studio', 'drafts', did);
    fs.writeFileSync(path.join(ddir, 'status.json'), JSON.stringify({ step: 'questions', state: 'waiting', questions: [{ id: 'q1', text: 'Va bene?' }] }));
    await f.vscode._cmds['maatStudio.refresh']();
    const sends = () => f.posted.filter(m => /^answers(Not)?Sent$/.test(m.type) && m.key === `draft:${did}`).map(m => m.type);
    const dTerms = () => f.terminals.filter(x => x.creationOptions.name.startsWith('Maat · specifica · Bozza Codex')).length;
    // scelta annullata: non inviate, nessuna sessione aperta
    answer = () => undefined;
    const n1 = dTerms();
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'draft', id: did, answers: { q1: { text: 'Sì' } } } });
    assert.deepStrictEqual(sends(), ['answersNotSent']);
    assert.strictEqual(dTerms(), n1);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ddir, 'status.json'), 'utf8')).state, 'waiting', 'le domande restano');
    // sessione scelta: la riga parte una volta, il modulo si svuota
    const dsid = '0199dddd-1111-7222-8333-444455556666', dsid2 = '0199dddd-1111-7222-8333-444455556667';
    const drol = (id, ms) => JSON.stringify({ timestamp: new Date(ms).toISOString(), type: 'session_meta', payload: { id, cwd: repo } }) + '\n' + JSON.stringify({ timestamp: new Date(ms).toISOString(), type: 'event_msg', payload: { type: 'user_message', message: `Usa la skill «spec»: .maat/studio/drafts/${did}/brief.md` } }) + '\n';
    fs.writeFileSync(path.join(sdir, `rollout-2026-12-23T11-00-00-${dsid}.jsonl`), drol(dsid, Date.now()));
    fs.writeFileSync(path.join(sdir, `rollout-2026-12-23T11-00-01-${dsid2}.jsonl`), drol(dsid2, Date.now() + 1000)); // due nate insieme: non è certa
    await new Promise(r => setTimeout(r, 600));
    answer = items => items.find(i => i.c && i.c.id === dsid) || items.find(i => i.c);
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'draft', id: did, answers: { q1: { text: 'Sì' } } } });
    assert.deepStrictEqual(sends(), ['answersNotSent', 'answersSent'], JSON.stringify({ picks: picks.slice(2).map(p => [p.o.placeHolder, p.items.map(i => i.c ? i.c.id : 'fresh')]), terms: dTerms(), n1, toasts: toasts(f).slice(-3) }));
    assert.strictEqual(dTerms(), n1 + 1, 'una sessione ripresa');
    assert.match(picks[picks.length - 1].o.placeHolder, /Bozza Codex.*non so con certezza/, 'passata dalla scelta');
    const rterm = f.terminals.filter(x => x.creationOptions.name.startsWith('Maat · specifica · Bozza Codex')).pop();
    assert.ok(rterm.creationOptions.shellArgs.some(x => /Ho risposto nel pannello di Maat Studio/.test(x)), JSON.stringify(rterm.creationOptions.shellArgs));
    assert.ok(toasts(f).some(x => /Risposte inviate a Codex/.test(x)), toasts(f).join('\n'));
    rterm.dispose();
    // Codex sparisce: la task non si riprende con un altro motore, si offre di riconfigurarlo
    third.dispose();
    f.vscode._config.codexPath = path.join(fake, 'codex-tolto');
    await f.vscode._cmds['maatStudio.refresh']();
    const nT = f.terminals.length, nS = f.shown.length;
    await f.send({ type: 'action', action: 'resume', project: repo, id: t.id });
    assert.ok(!f.terminals.slice(nT).some(x => x.creationOptions.name.startsWith('Maat · Esporta')), 'la task non riparte con un altro motore');
    assert.ok(f.shown.slice(nS).some(x => /è nata con Codex, che ora non è pronto/.test(x)), f.shown.slice(nS).join('\n'));
  } finally { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; }
});

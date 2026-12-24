'use strict';
// A FAKE coding agent (Claude Code or Codex) for the end-to-end tests. It never talks to any model.
// Started by Maat Studio in a task terminal (through claude.cmd / codex.cmd, see tools/e2e.ps1) it behaves like an agent
// running Maat: reads the request or the spec, writes .maat/status.json through the phases, writes and commits files,
// and emits a session transcript in the FAKE home. Non-interactive calls (auth status, plugin list, --version) answer
// like the real CLIs so that Maat Studio sees the engine as installed, logged in and with Maat.
//
// The scenario is chosen by a tag in the request or the spec text:
//   [e2e:ok]         (default) plan → code → review → try → done, green tests
//   [e2e:question]   stops in the plan phase with a question; continues after an answer typed in the terminal
//   [e2e:red]        like ok, but the test it writes fails
//   [e2e:error]      stops in the code phase with an error (status «stopped») and exits with code 1
//   [e2e:shared=X]   also rewrites line 3 of shared.js with X (two tasks with different X conflict)
//   [e2e:hold]       waits in the code phase until a line is typed in the terminal
//   [e2e:slow]       three times the pause between phases (to watch them one by one)
// A prompt that asks for an independent review (lib/second-review.js) writes the review JSON with one finding and exits.
// MAAT_E2E_STEP_MS: pause between phases (default 700 ms).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const TR = require('../lib/transcripts');

const engine = process.env.MAAT_E2E_ENGINE === 'codex' ? 'codex' : 'claude';
const argv = process.argv.slice(2);
let STEP = Number(process.env.MAAT_E2E_STEP_MS) || 700;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// also into fake-agent.log next to MAAT_E2E_OUT (results.json), so a failure is visible after the terminal is gone
const log = s => {
  process.stdout.write(`[fake ${engine}] ${s}\r\n`);
  if (process.env.MAAT_E2E_OUT) try { fs.appendFileSync(path.join(path.dirname(process.env.MAAT_E2E_OUT), 'fake-agent.log'), `${new Date().toISOString()} [${engine} ${process.pid} ${path.basename(process.cwd())}] ${s}\n`); } catch { /* best effort */ }
};

// ---------- non-interactive commands ----------
function nonInteractive() {
  const a = argv.join(' ');
  if (/^--version\b|^-v$/.test(a)) { console.log(engine === 'codex' ? 'codex-cli 0.0.0-e2e' : '9.9.9 (Claude Code fake)'); return true; }
  if (engine === 'claude') {
    if (/^auth status/.test(a)) { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'e2e@example.invalid' }, null, 2)); return true; }
    if (/^auth login/.test(a)) { console.log('ok'); return true; }
    if (/^plugin /.test(a)) { console.log('{}'); return true; }
  } else {
    if (/^login status/.test(a)) { console.log('Logged in using ChatGPT'); return true; }
    if (/^login\b/.test(a)) { console.log('ok'); return true; }
    if (/^plugin list/.test(a)) { console.log(JSON.stringify([{ name: 'maat', id: 'maat@maat', version: '2.2.0', enabled: true }])); return true; }
    if (/^plugin /.test(a)) { console.log('{}'); return true; }
  }
  return false;
}

// ---------- arguments of a session ----------
function parseSession() {
  const o = { sessionId: null, resume: null, settings: null, prompt: '' };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--session-id') o.sessionId = argv[++i];
    else if (x === '--resume') o.resume = argv[++i];
    else if (x === '--continue') o.resume = 'last';
    else if (x === '--settings' || x === '--setting-sources') o.settings = argv[++i];
    else if (x === '-c') i++;
    else if (x === '--strict-mcp-config') { /* niente */ } else if (engine === 'codex' && x === 'resume') o.resume = argv[++i];
    else pos.push(x);
  }
  o.prompt = pos.join(' ');
  return o;
}

const scenarioOf = text => {
  const s = { kind: 'ok', shared: null, hold: false, slow: false };
  for (const m of String(text).matchAll(/\[e2e:([a-z]+)(?:=([\w.-]+))?\]/g)) {
    if (m[1] === 'shared') s.shared = m[2];
    else if (m[1] === 'hold') s.hold = true;
    else if (m[1] === 'slow') s.slow = true;
    else s.kind = m[1];
  }
  return s;
};
const slug = s => String(s).toLowerCase().replace(/\[e2e:[^\]]*\]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'task';

function writeStatus(cwd, o) {
  const d = path.join(cwd, '.maat');
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'status.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify({ ...o, updated: new Date().toISOString() }, null, 2));
  fs.renameSync(f + '.tmp', f);
}
// git, retried while another process (VS Code, the extension) holds index.lock: a real agent would retry too
function git(cwd, ...a) {
  for (let i = 0; ; i++) {
    try { return execFileSync('git', a, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
      const err = String(e.stderr || e.message);
      if (i < 20 && /index\.lock|could not lock|Unable to create/i.test(err)) { log(`git ${a[0]} busy (${err.trim().split('\n')[0]}), retry ${i + 1}`); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); continue; }
      log(`git ${a.join(' ')} failed: ${err.trim()}`);
      throw e;
    }
  }
}

// lines typed in the terminal (answers, messages); a session stays open like a real one
const lines = [];
let waiter = null;
process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.search(/[\r\n]/)) >= 0) {
    const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!l) continue;
    lines.push(l);
    if (waiter) { const w = waiter; waiter = null; w(); }
  }
});
process.stdin.on('end', () => process.exit(0));
async function nextLine() { while (!lines.length) await new Promise(r => { waiter = r; }); return lines.shift(); }

function transcript(cwd, sessionId) {
  if (engine === 'codex') return TR.codex(cwd, sessionId || crypto.randomUUID());
  return TR.claude(cwd, sessionId || crypto.randomUUID());
}

// Claude Code's SessionStart / UserPromptSubmit hooks write these (lib/model.js hookInfo, lib/timeline-host.js).
function hookFiles(cwd, sessionId, file, prompt) {
  if (engine !== 'claude') return;
  const d = path.join(cwd, '.maat', 'studio');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'session.json'), JSON.stringify({ session_id: sessionId, transcript_path: file, cwd, hook_event_name: 'SessionStart' }));
  if (prompt) fs.writeFileSync(path.join(d, 'prompt.json'), JSON.stringify({ session_id: sessionId, prompt, hook_event_name: 'UserPromptSubmit' }));
  fs.writeFileSync(path.join(d, 'activity.json'), JSON.stringify({ at: Date.now(), tool: 'Edit' }));
}

// ---------- a spec draft (/maat:spec <brief>) ----------
async function draftSession(cwd, rel, sess) {
  const brief = path.resolve(cwd, rel);
  const dir = path.dirname(brief);
  const text = fs.existsSync(brief) ? fs.readFileSync(brief, 'utf8') : '';
  const T = transcript(cwd, sess.sessionId);
  T.user(sess.prompt);
  const title = ((text.match(/^#\s+(.+)$/m) || [])[1] || (text.match(/\*\*Titolo\*\*:?\s*(.+)/) || [])[1] || 'Specifica di prova').replace(/[«»]/g, '').trim();
  const tags = (text.match(/\[e2e:[^\]]+\]/g) || []).join(' ');
  const st = o => fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ depth: 'medium', mode: 'questions', ...o }));
  st({ step: 'read', state: 'running', note: 'Fake agent reads the idea' });
  T.say(`Leggo il brief «${title}» e il codice coinvolto (spec zibaldone).`);
  await sleep(STEP);
  st({ step: 'write', state: 'running', note: 'Fake agent writes the spec' });
  await sleep(STEP);
  fs.writeFileSync(path.join(dir, 'spec.md'), `# ${title}\n\n${tags}\n\nObiettivo: ${title}.\n\n## Criteri di accettazione\n\n- [ ] il comportamento richiesto funziona\n- [ ] i test passano\n`);
  st({ step: 'done', state: 'done', note: 'Specifica pronta' });
  T.say('La specifica è pronta: spec.md.');
  log('spec written; session stays open');
  for (;;) { const l = await nextLine(); T.user(l); T.say(`Ricevuto: ${l}`); }
}

// ---------- a task ----------
async function taskSession(cwd, sess) {
  let request = sess.prompt;
  const specRef = /\.maat\/studio\/spec\.md/.test(request);
  if (specRef) { try { request = fs.readFileSync(path.join(cwd, '.maat', 'studio', 'spec.md'), 'utf8'); } catch { /* breve */ } }
  const sc = scenarioOf(request);
  if (sc.slow) STEP *= 3;
  const name = slug((request.match(/^#\s+(.+)$/m) || [])[1] || request.replace(/^\/maat:change\s*/, '').replace(/^Usa la skill.*?richiesta:\s*/, ''));
  const sid = sess.resume && sess.resume !== 'last' ? sess.resume : sess.sessionId || crypto.randomUUID();
  const T = transcript(cwd, sid);
  hookFiles(cwd, sid, T.file, sess.prompt);
  if (sess.resume) {
    log(`resumed session ${sid}`);
    T.user(sess.prompt || '(ripresa)');
    T.say('Sessione ripresa.');
    for (;;) { const l = await nextLine(); T.user(l); T.say(`Ricevuto: ${l}`); }
  }
  log(`task «${name}» scenario=${sc.kind}${sc.shared ? ' shared=' + sc.shared : ''} cwd=${cwd}`);
  T.user(sess.prompt);
  const word = `zibaldone-${name}`;
  writeStatus(cwd, { step: 'plan', state: 'running', note: 'Fake agent writes the plan', files: [`src/${name}.js`, `test/${name}.test.js`] });
  T.say(`Piano: aggiungo src/${name}.js con i suoi test. Parola chiave per la ricerca: ${word}.`);
  await sleep(STEP);
  if (sc.kind === 'question') {
    writeStatus(cwd, { step: 'plan', state: 'waiting', question: 'Quale formato di uscita preferisci?', options: [{ label: 'CSV', recommended: true }, { label: 'JSON' }], note: 'Una domanda prima del codice' });
    T.say('Domanda: quale formato di uscita preferisci, CSV o JSON?');
    log('waiting for an answer…');
    const a = await nextLine();
    T.user(a);
    T.say(`Risposta ricevuta: ${a}. Procedo.`);
  }
  writeStatus(cwd, { step: 'code', state: 'running', note: 'Fake agent writes code and tests', files: [`src/${name}.js`, `test/${name}.test.js`], todo: [{ text: 'Codice', done: false }, { text: 'Test', done: false }] });
  if (sc.hold) { log('holding in the code phase: type a line to continue'); const l = await nextLine(); T.user(l); }
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
  fs.mkdirSync(path.join(cwd, 'test'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'src', `${name}.js`), `'use strict';\n// written by the fake agent\nexports.value = () => ${JSON.stringify(word)};\n`);
  T.tool('Write', { file_path: path.join(cwd, 'src', `${name}.js`), content: '…' });
  if (sc.shared) {
    const f = path.join(cwd, 'shared.js');
    const ls = fs.readFileSync(f, 'utf8').split('\n');
    ls[2] = `exports.label = ${JSON.stringify(sc.shared)};`;
    fs.writeFileSync(f, ls.join('\n'));
    T.tool('Edit', { file_path: f, old_string: 'label', new_string: sc.shared });
  }
  await sleep(STEP);
  if (sc.kind === 'error') {
    writeStatus(cwd, { step: 'code', state: 'stopped', note: 'Errore: il modulo di esportazione non compila (fake)' });
    T.say('Mi fermo: errore di compilazione (finto).');
    log('stopped with an error');
    await sleep(300);
    process.exit(1);
  }
  const expected = sc.kind === 'red' ? '"sbagliato"' : JSON.stringify(word);
  fs.writeFileSync(path.join(cwd, 'test', `${name}.test.js`), `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst m = require('../src/${name}.js');\ntest('${name}', () => assert.strictEqual(m.value(), ${expected}));\n`);
  T.tool('Write', { file_path: path.join(cwd, 'test', `${name}.test.js`), content: '…' });
  T.tool('Bash', { command: 'node --test', description: 'Run the tests' });
  git(cwd, 'add', '-A', '--', 'src', 'test', ...(sc.shared ? ['shared.js'] : []));
  git(cwd, 'commit', '-q', '-m', `Fake agent: ${name}`);
  writeStatus(cwd, { step: 'review', state: 'running', note: 'Independent review (fake)' });
  T.say('Revisione indipendente: nessun difetto trovato.');
  await sleep(STEP);
  writeStatus(cwd, { step: 'try', state: 'running', note: 'Trying it like a user (fake)' });
  await sleep(STEP);
  writeStatus(cwd, { step: 'done', state: 'done', note: 'Fatta', summary: `Aggiunto src/${name}.js (${word}).`, tests: sc.kind === 'red' ? { passed: 0, failed: 1 } : { passed: 1, failed: 0 } });
  if (engine === 'codex') T.done();
  T.say(`Fatto. ${word}`);
  log('done; the session stays open (type to talk, Ctrl+C to quit)');
  for (;;) {
    const l = await nextLine();
    T.user(l);
    hookFiles(cwd, sid, T.file, l);
    T.say(`Ricevuto: ${l}`);
  }
}

// ---------- second-agent review (lib/second-review.js) ----------
// Reads the diff Maat Studio prepared, writes the result JSON with one finding on the first changed source file, exits.
async function reviewSession(cwd, id) {
  log(`review session ${id}`);
  await sleep(STEP);
  let diff = '';
  try { diff = fs.readFileSync(path.join(cwd, '.maat', 'studio', `review-${id}.diff`), 'utf8'); } catch { /* no diff */ }
  const file = ((/^\+\+\+ b\/(src\/\S+)/m.exec(diff) || [])[1]) || 'shared.js';
  const out = { schema: 'maat-studio/review@1', verdict: 'defects', summary: 'Fake review: one finding.', findings: [{ file, line: 1, endLine: 2, severity: 'medium', title: 'Fake finding from the e2e reviewer', scenario: 'When the fake reviewer reads this file it always reports this line.', fix: 'Nothing, it is a test.' }] };
  fs.writeFileSync(path.join(cwd, '.maat', 'studio', `review-${id}.json`), JSON.stringify(out, null, 2));
  log(`review written: ${file}`);
  await sleep(300);
  process.exit(0);
}

(async () => {
  if (nonInteractive()) process.exit(0);
  const sess = parseSession();
  const cwd = process.cwd();
  const spec = /\.maat\/studio\/drafts\/[^\s"]+\/brief\.md/.exec(sess.prompt);
  if (spec && !sess.resume) return draftSession(cwd, spec[0], sess);
  const review = /\.maat\/studio\/review-([^\s"'/]+)\.json/.exec(sess.prompt);
  if (review && /revisore/.test(sess.prompt)) return reviewSession(cwd, review[1]);
  return taskSession(cwd, sess);
})().catch(e => { log('error: ' + (e.stack || e.message)); setTimeout(() => process.exit(2), 2000); });

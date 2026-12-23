'use strict';
// Bozze di specifica, risposte a Claude, cronologia, impostazioni e test di un progetto.
// Ogni cosa ha un file suo nella cartella git comune: le scritture non si sovrappongono a quelle del registro delle task.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const G = require('./git');

async function home(repo) { const d = path.join(await G.commonDir(repo), 'maat-studio'); fs.mkdirSync(d, { recursive: true }); return d; }

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, p);
}
function readJson(p, dflt) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return dflt; } }
const newId = p => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- cronologia (un file per progetto, solo in aggiunta) ----------
async function logEvent(repo, ev) {
  const line = JSON.stringify({ at: Date.now(), ...ev }) + '\n';
  fs.appendFileSync(path.join(await home(repo), 'activity.jsonl'), line);
}
async function readEvents(repo, limit = 400) {
  let t = '';
  try { t = fs.readFileSync(path.join(await home(repo), 'activity.jsonl'), 'utf8'); } catch { return []; }
  const lines = t.split('\n').filter(Boolean);
  const out = [];
  for (const l of lines.slice(-limit)) { try { out.push(JSON.parse(l)); } catch { /* riga rotta: ignorata */ } }
  return out;
}

// ---------- impostazioni del progetto ----------
async function loadSettings(repo) { return readJson(path.join(await home(repo), 'settings.json'), {}); }
async function saveSettings(repo, s) { writeJson(path.join(await home(repo), 'settings.json'), s); }

// Il comando di test più probabile per una cartella. null se non si capisce.
function detectTestCommand(dir) {
  const has = f => fs.existsSync(path.join(dir, f));
  if (has('package.json')) {
    const pkg = readJson(path.join(dir, 'package.json'), {});
    const t = pkg.scripts && pkg.scripts.test;
    if (t && !/no test specified/.test(t)) {
      if (has('pnpm-lock.yaml')) return 'pnpm test';
      if (has('yarn.lock')) return 'yarn test';
      return 'npm test';
    }
  }
  if (has('pytest.ini') || has('pyproject.toml') || has('setup.cfg') || has('tox.ini') || (has('tests') && fs.readdirSync(path.join(dir, 'tests')).some(f => /^test_.*\.py$/.test(f)))) return 'python -m pytest -q';
  if (has('go.mod')) return 'go test ./...';
  if (has('Cargo.toml')) return 'cargo test';
  if (has('pom.xml')) return 'mvn -q test';
  if (has('build.gradle') || has('build.gradle.kts')) return process.platform === 'win32' ? 'gradlew.bat test' : './gradlew test';
  if (has('composer.json')) return 'composer test';
  if (has('Gemfile')) return 'bundle exec rake test';
  return null;
}

// Con shell: true, kill() ferma solo la shell: su Windows i test continuerebbero. Si ferma tutto l'albero.
function stopTree(child) {
  try {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill();
  } catch { /* già finito */ }
}

// Esegue il comando di test (scritto dall'utente o riconosciuto) nella cartella. Tiene la coda dell'uscita.
function runCommand(dir, command, { timeoutMs = 20 * 60 * 1000, onData } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    let tail = '';
    const keep = s => { tail = (tail + s).slice(-12000); if (onData) { try { onData(s); } catch { /* chi ascolta non ferma i test */ } } };
    let child;
    try { child = spawn(command, { cwd: dir, shell: true, windowsHide: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0' } }); }
    catch (e) { resolve({ code: -1, ok: false, ms: 0, tail: e.message, command }); return; }
    const timer = setTimeout(() => { keep('\n[Maat Studio] tempo scaduto: test fermati\n'); stopTree(child); }, timeoutMs);
    child.stdout.on('data', b => keep(b.toString()));
    child.stderr.on('data', b => keep(b.toString()));
    child.on('error', e => keep(`\n${e.message}\n`));
    child.on('close', code => { clearTimeout(timer); resolve({ code, ok: code === 0, ms: Date.now() - started, tail: tail.replace(/\x1b\[[0-9;]*m/g, ''), command, at: Date.now() }); });
  });
}

// Riassunto dell'uscita: numeri di test passati e falliti, se si riconoscono.
function summarizeTests(tail) {
  const t = String(tail || '');
  const pick = re => { const m = [...t.matchAll(re)].pop(); return m ? Number(m[1]) : null; };
  const passed = pick(/(\d+)\s+(?:passed|passing|pass(?:ati)?|ok)\b/gi) ?? pick(/\bpass\s+(\d+)/gi) ?? pick(/Tests:\s+(?:\d+\s+failed,\s+)?(\d+)\s+passed/gi);
  const failed = pick(/(\d+)\s+(?:failed|failing|fail(?:iti)?)\b/gi) ?? pick(/\bfail\s+(\d+)/gi);
  return { passed, failed };
}

async function testRuns(repo, taskId) { return readJson(path.join(await home(repo), 'tests', `${taskId}.json`), []); }
async function saveTestRun(repo, taskId, run) {
  const p = path.join(await home(repo), 'tests', `${taskId}.json`);
  const list = readJson(p, []);
  list.push(run);
  writeJson(p, list.slice(-8));
}

// ---------- bozze di specifica ----------
// Metadati e testo in <comune>/maat-studio/drafts/<id>.json; la cartella di lavoro di Claude in <principale>/.maat/studio/drafts/<id>/.
async function draftsDir(repo) { const d = path.join(await home(repo), 'drafts'); fs.mkdirSync(d, { recursive: true }); return d; }
function draftWorkDir(mainWt, id) { return path.join(mainWt, '.maat', 'studio', 'drafts', id); }

async function listDrafts(repo) {
  const dir = await draftsDir(repo);
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => readJson(path.join(dir, f), null)).filter(Boolean).sort((a, b) => b.updated - a.updated);
}
async function getDraft(repo, id) { return readJson(path.join(await draftsDir(repo), `${id}.json`), null); }
async function saveDraft(repo, d) {
  const now = Date.now();
  const draft = { kind: 'guided', fields: {}, free: '', depth: 'medium', ...d, id: d.id || newId('d'), updated: now };
  if (!draft.created) draft.created = now;
  writeJson(path.join(await draftsDir(repo), `${draft.id}.json`), draft);
  return draft;
}
async function deleteDraft(repo, id, mainWt) {
  try { fs.unlinkSync(path.join(await draftsDir(repo), `${id}.json`)); } catch { /* già tolta */ }
  if (mainWt) fs.rmSync(draftWorkDir(mainWt, id), { recursive: true, force: true });
}

// Lo stato di una bozza vista dal pannello.
function draftState(mainWt, d, alive) {
  const dir = draftWorkDir(mainWt, d.id);
  const status = readJson(path.join(dir, 'status.json'), null);
  let spec = null;
  try { spec = fs.readFileSync(path.join(dir, 'spec.md'), 'utf8'); } catch { /* non ancora */ }
  let st = 'draft';
  if (d.taskId) st = 'task';
  // Specifica scritta e sessione finita (anche senza lo stato «done»: crash, terminale chiuso): si può farne una task.
  else if (spec && (!status || status.state === 'done' || status.step === 'done' || !alive)) st = 'ready';
  else if (d.session) {
    const s = status && status.state;
    st = s === 'waiting' ? 'you' : s === 'stopped' ? 'stop' : s === 'done' ? (spec ? 'ready' : 'stop') : 'run';
    if (st === 'run' && !alive) st = 'stop';
  }
  return { status, spec, st, dir };
}

// ---------- domande e risposte ----------
// Domande dallo stato di Claude, in una forma sola: elenco di { id, text, why, options[], multi }.
function questionsOf(status) {
  if (!status) return [];
  const norm = (o) => typeof o === 'string' ? { label: o, detail: '', recommended: false } : { label: String(o.label || ''), detail: String(o.detail || ''), recommended: !!o.recommended };
  if (Array.isArray(status.questions) && status.questions.length) {
    return status.questions.map((q, i) => typeof q === 'string'
      ? { id: `q${i + 1}`, text: q, why: '', options: [], multi: false }
      : { id: String(q.id || `q${i + 1}`), text: String(q.text || q.question || ''), why: String(q.why || ''), options: (Array.isArray(q.options) ? q.options : []).map(norm).filter(o => o.label), multi: !!q.multi });
  }
  if (status.question) return [{ id: 'q1', text: String(status.question), why: '', options: (Array.isArray(status.options) ? status.options : []).map(norm).filter(o => o.label), multi: false }];
  return [];
}

// answers: { [id]: { choice: [label…], text, decide } }; extra: { ideas: [titoli], suggestions: [testi], note }
function answersMarkdown(questions, answers, extra = {}) {
  const out = ['# Risposte', ''];
  questions.forEach((q, i) => {
    const a = answers[q.id] || {};
    out.push(`## ${i + 1}. ${q.text}`, '');
    if (a.decide) out.push('Decidi tu, con la scelta che consigli.');
    else {
      if (a.choice && a.choice.length) out.push(`Scelta: ${a.choice.join('; ')}`);
      if (a.text && a.text.trim()) out.push(`${a.choice && a.choice.length ? 'Note' : 'Risposta'}: ${a.text.trim()}`);
      if (!(a.choice && a.choice.length) && !(a.text && a.text.trim())) out.push('Nessuna risposta: decidi tu.');
    }
    out.push('');
  });
  if (extra.ideas && extra.ideas.length) out.push('## Idee scelte', '', ...extra.ideas.map(x => `- ${x}`), '');
  if (extra.suggestions && extra.suggestions.length) out.push('## Suggerimenti accettati', '', ...extra.suggestions.map(x => `- ${x}`), '');
  if (extra.note && extra.note.trim()) out.push('## Altro', '', extra.note.trim(), '');
  return out.join('\n');
}

// Scrive le risposte, segna lo stato «running» (Claude riprende) e restituisce il percorso relativo a cwd, con le barre /.
function writeAnswers({ answersPath, statusPath, cwd, md }) {
  fs.mkdirSync(path.dirname(answersPath), { recursive: true });
  fs.writeFileSync(answersPath, md);
  const st = readJson(statusPath, null);
  if (st) {
    const { questions, question, options, ...rest } = st; void questions; void question; void options;
    writeJson(statusPath, { ...rest, state: 'running', note: 'Claude legge le tue risposte', answered: Date.now() });
  }
  return path.relative(cwd, answersPath).split(path.sep).join('/');
}

// ---------- confronto fra proposte ----------
// Il verdetto di Claude sta nella cartella principale, fuori da git (.maat/studio/ è escluso).
function compareRel(root) { return `.maat/studio/compare/${root}.md`; }
function compareFile(mainWt, root) { return path.join(mainWt, ...compareRel(root).split('/')); }
// Il comando per la sessione di confronto: sola lettura, verdetto in un file, prima riga «Consiglio: Pn».
function comparePrompt({ title, base, items, rel }) {
  const list = items.map(x => `P${x.n} = ramo ${x.branch} (worktree ${x.worktree})`).join('; ');
  return `Confronta ${items.length} proposte indipendenti per la stessa richiesta, «${title}». ${list}. Ramo principale: ${base}. ` +
    `Per ognuna leggi git diff ${base}...<ramo>, il file .maat/status.json del suo worktree (riassunto, test) e la richiesta. ` +
    'Non modificare file, rami né worktree: è solo un confronto. ' +
    'Valuta: aderenza alla richiesta, correttezza, semplicità, rischi, dipendenze nuove, test (sono test diversi: non confrontare solo i numeri). ' +
    `Scrivi il verdetto in markdown nel file ${rel}: la prima riga esattamente «Consiglio: P<numero>», poi una riga di motivo, ` +
    'poi per ogni proposta un titolo «## P<numero>» con punti brevi (pregi, difetti, rischi). Poi fermati.';
}
// Il verdetto letto dal file: { pick (numero o null), text, at }.
function readCompare(mainWt, root) {
  const f = compareFile(mainWt, root);
  let text, at;
  try { text = fs.readFileSync(f, 'utf8'); at = fs.statSync(f).mtimeMs; } catch { return null; }
  const m = text.match(/^\s*\**Consiglio:?\**\s*:?\s*P\s*(\d+)/im);
  return { pick: m ? Number(m[1]) : null, text: text.slice(0, 20000), at };
}

module.exports = {
  compareRel, compareFile, comparePrompt, readCompare,
  home, logEvent, readEvents, loadSettings, saveSettings, detectTestCommand, runCommand, summarizeTests, testRuns, saveTestRun,
  listDrafts, getDraft, saveDraft, deleteDraft, draftWorkDir, draftState, questionsOf, answersMarkdown, writeAnswers, writeJson, readJson, newId,
};

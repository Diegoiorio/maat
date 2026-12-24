'use strict';
// Revisione da un secondo agente: una sessione indipendente (di preferenza l'altro motore, altri occhi) rilegge le
// modifiche di una task, in sola lettura, e scrive i rilievi in un file JSON con uno schema rigido
// (.maat/studio/review-<id>.json nel worktree). Maat Studio lo legge, lo valida e ne fa commenti di revisione
// «dal revisore», con il codice citato: l'utente scarta quelli che non condivide e manda il resto all'agente della task
// con «Invia i commenti all'agente» (lib/review.js).
// Lo stato di ogni task sta nella cartella di Maat Studio (fuori dal worktree), scritto sotto lucchetto.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const S = require('./studio');
const RV = require('./review');
const N = require('./engine');
const { L } = require('../media/i18n');

const SCHEMA = 'maat-studio/review@1';
const SEVERITIES = ['high', 'medium', 'low'];
const MAX_FINDINGS = 50, MAX_DIFF = 300 * 1024, MAX_REQ = 20000;
const BUSY_MAX_MS = 3 * 60 * 60 * 1000; // come lib/model.js
const WAIT_MS = 5000; // un file appena scritto e non ancora valido: forse è a metà, si aspetta

const outRel = id => `.maat/studio/review-${id}.json`;
const briefRel = id => `.maat/studio/review-${id}.md`;
const diffRel = id => `.maat/studio/review-${id}.diff`;
const termKey = taskId => `r:${taskId}`;
const merged = t => !!(t.merged || t.st === 'merged');
const abs = (wt, rel) => path.join(wt, ...rel.split('/'));

// Il motore del revisore. want: scelto dall'utente. Altrimenti l'altro motore, se tutti e due sono pronti (gli occhi di
// un modello diverso); se no lo stesso, in una sessione nuova. ready: { claude, codex } con true/false/null.
function chooseEngine(taskEngine, ready = {}, want = null) {
  const own = taskEngine === 'codex' ? 'codex' : 'claude';
  const other = own === 'claude' ? 'codex' : 'claude';
  if ((want === 'claude' || want === 'codex') && ready[want] !== false) return { engine: want, other: want !== own };
  if (ready.claude === true && ready.codex === true) return { engine: other, other: true };
  if (ready[own] === false && ready[other] === true) return { engine: other, other: true };
  return { engine: own, other: false };
}

// Il comando per la sessione del revisore, su una riga sola (è un argomento del terminale). Con Claude Code e Maat
// installato riusa /maat:review (lo stesso spirito: solo difetti reali, ognuno con lo scenario in cui fallisce).
function prompt({ engine, maat, title, base, id }) {
  const body = `Sei il revisore indipendente della task «${title}»: queste modifiche non le hai scritte tu. ` +
    `Leggi ${briefRel(id)} (richiesta, specifica, regole e schema del risultato) e il diff in ${diffRel(id)} (rispetto a ${base}); apri i file del worktree quando serve. ` +
    `Sola lettura: non modificare, creare o cancellare file, non fare commit né cambiare ramo; l'unico file che scrivi è ${outRel(id)}. ` +
    'Riporta solo difetti reali (niente stile, gusti o ipotesi senza scenario), ognuno con file, righe, gravità e lo scenario concreto in cui fallisce. ' +
    `Scrivi in ${outRel(id)} il JSON con lo schema del brief, anche se non trovi difetti (verdict "clean"), poi fermati.`;
  if (!maat) return body;
  if (engine === 'codex') return `${N.prompt('codex', '/maat:review')} ${body}`;
  return `/maat:review ${body}`;
}

const cut = (s, n) => { const x = String(s || '').trim(); return x.length > n ? `${x.slice(0, n)}\n…` : x; };

// Il brief in markdown per il revisore: cosa è stato chiesto, le regole e lo schema esatto del risultato.
function brief({ id, title, request, spec, base, branch, truncated }) {
  const example = {
    schema: SCHEMA, verdict: 'defects', summary: 'Una frase sul risultato.',
    findings: [{ file: 'src/cart.js', line: 42, endLine: 47, severity: 'high', title: 'Il totale diventa negativo', scenario: 'Con un coupon più grande del carrello il totale va sotto zero e il pagamento parte con un importo negativo.', fix: 'Limitare lo sconto al totale.' }],
  };
  return [
    `# Revisione indipendente: ${title}`, '',
    `Ramo della task: ${branch || '?'} · ramo di partenza: ${base}. Il diff completo (anche le modifiche non ancora in un commit) è in ${diffRel(id)}${truncated ? ' (tagliato perché troppo lungo: per il resto usa git diff nel worktree)' : ''}.`, '',
    spec ? '## Specifica' : '## Richiesta', '', cut(spec || request, MAX_REQ) || '(nessuna)', '',
    '## Regole', '',
    '- Sola lettura: l\'unico file che scrivi è ' + outRel(id) + '.',
    '- Solo difetti reali: un comportamento sbagliato, un dato perso, un errore non gestito, una falla di sicurezza, un test che non prova quello che dice. Niente stile, nomi o preferenze.',
    '- Ogni rilievo indica il file (relativo alla radice del worktree, con le barre /), le righe nella versione attuale del file, la gravità e lo scenario concreto in cui fallisce.',
    '- Gravità: "high" (rompe un uso normale, perde dati, sicurezza), "medium" (rompe un caso realistico), "low" (caso raro ma reale).',
    `- Al massimo ${MAX_FINDINGS} rilievi, i più gravi.`, '',
    '## Schema del risultato', '',
    `Un oggetto JSON (UTF-8, senza commenti) in ${outRel(id)}:`, '',
    '- "schema": esattamente "' + SCHEMA + '"',
    '- "verdict": "defects" se c\'è almeno un rilievo, "clean" se non ce ne sono',
    '- "summary": una frase',
    '- "findings": lista (vuota se "clean") di oggetti con "file", "line" (intero da 1), "endLine" (intero ≥ line, facoltativo), "severity" ("high", "medium", "low"), "title", "scenario" e, facoltativo, "fix"', '',
    'Esempio:', '', '```json', JSON.stringify(example, null, 2), '```', '',
  ].join('\n');
}

// Validazione rigida. Forma generale sbagliata: { ok: false, error }. Rilievi singoli non validi: scartati, con il
// motivo in invalid (gli altri si importano).
function validate(text) {
  let j;
  try { j = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) { return { ok: false, error: L('non è JSON valido ({0})', e.message.split('\n')[0]) }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: L('non è un oggetto JSON') };
  if (j.schema !== SCHEMA) return { ok: false, error: L('schema «{0}» atteso, trovato «{1}»', SCHEMA, String(j.schema == null ? '' : j.schema).slice(0, 60)) };
  if (j.verdict !== 'defects' && j.verdict !== 'clean') return { ok: false, error: L('verdict deve essere «defects» o «clean»') };
  if (!Array.isArray(j.findings)) return { ok: false, error: L('manca la lista findings') };
  if (j.verdict === 'clean' && j.findings.length) return { ok: false, error: L('verdict «clean» con dei rilievi') };
  if (j.verdict === 'defects' && !j.findings.length) return { ok: false, error: L('verdict «defects» senza rilievi') };
  const findings = [], invalid = [];
  const str = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  j.findings.slice(0, MAX_FINDINGS).forEach((f, i) => {
    const bad = why => invalid.push({ n: i + 1, why });
    if (!f || typeof f !== 'object' || Array.isArray(f)) return bad(L('non è un oggetto'));
    const file = str(f.file, 500);
    if (!file) return bad(L('manca file'));
    const norm = file.replace(/\\/g, '/');
    if (/^([a-z]:)?\//i.test(norm) || norm.split('/').includes('..')) return bad(L('percorso fuori dal worktree: {0}', file));
    if (!Number.isInteger(f.line) || f.line < 1) return bad(L('line deve essere un intero da 1'));
    const endLine = f.endLine == null ? f.line : f.endLine;
    if (!Number.isInteger(endLine) || endLine < f.line) return bad(L('endLine deve essere un intero ≥ line'));
    if (!SEVERITIES.includes(f.severity)) return bad(L('severity deve essere high, medium o low'));
    const title = str(f.title, 300), scenario = str(f.scenario, 3000);
    if (!title) return bad(L('manca title'));
    if (!scenario) return bad(L('manca scenario'));
    findings.push({ file: norm.replace(/^\.\//, ''), line: f.line, endLine, severity: f.severity, title, scenario, fix: str(f.fix, 2000) || '' });
  });
  if (j.verdict === 'defects' && !findings.length) return { ok: false, error: L('nessun rilievo valido: {0}', invalid.map(x => `#${x.n} ${x.why}`).join('; ')) };
  return { ok: true, verdict: j.verdict, summary: str(j.summary, 500) || '', findings, invalid, extra: Math.max(0, j.findings.length - MAX_FINDINGS) };
}

// Le righe citate dal file attuale del worktree ('' se il file non c'è più).
function quote(worktree, file, line, endLine) {
  try { return fs.readFileSync(abs(worktree, file), 'utf8').replace(/\r\n?/g, '\n').split('\n').slice(line - 1, endLine).join('\n'); } catch { return ''; }
}

// Il testo del commento: titolo, scenario, correzione suggerita. Il messaggio all'agente è in italiano, come gli altri.
const commentText = f => [f.title, f.scenario, f.fix ? `Correzione suggerita: ${f.fix}` : ''].filter(Boolean).join('\n\n');

// ---------- stato per task ----------
async function stateFile(repo, taskId) { return path.join(await S.home(repo), 'second-review', `${taskId}.json`); }
async function getState(repo, taskId) { return S.readJson(await stateFile(repo, taskId), null); }
async function setState(repo, taskId, st) { S.writeJson(await stateFile(repo, taskId), st); return st; }

// L'etichetta per il pannello.
function label(st) {
  if (!st) return '';
  if (st.state === 'running') return L('Revisione in corso…');
  if (st.state === 'done') return st.count ? (st.count === 1 ? L('Un rilievo') : L('{0} rilievi', st.count)) : L('Nessun difetto trovato');
  if (st.state === 'malformed') return L('Risultato della revisione non valido: {0}', st.error || '?');
  if (st.state === 'failed') return st.error || L('La revisione si è chiusa senza risultato');
  return '';
}

// Un'unione (o rimozione) di questa task, o un'unione nel ramo principale, è in corso in qualche finestra.
async function mergeBusy(repo, taskId) {
  let dir;
  try { dir = path.join(await G.commonDir(repo), 'maat-studio', 'busy'); } catch { return false; }
  for (const k of ['merge', `task-${taskId}`]) {
    const j = S.readJson(path.join(dir, `${k.replace(/[^\w.-]/g, '_')}.json`), null);
    if (j && j.pid && Date.now() - (j.at || 0) < BUSY_MAX_MS && S.pidAlive(j.pid)) return true;
  }
  return false;
}

// Il diff della task rispetto al punto in cui è partita dalla base, con le modifiche non ancora in un commit
// (istantanea con un indice temporaneo: il worktree e il suo indice non si toccano).
async function writeDiff(t, id, snapshot) {
  const snap = await snapshot(t);
  const mb = (await G.out(t.worktree, ['merge-base', t.base, snap]).catch(() => '')).trim() || t.base;
  let diff = (await G.git(t.worktree, ['diff', '--no-color', '--no-ext-diff', mb, snap])).stdout;
  const truncated = Buffer.byteLength(diff) > MAX_DIFF;
  if (truncated) diff = `${Buffer.from(diff).subarray(0, MAX_DIFF).toString('utf8')}\n… (diff tagliato)\n`;
  const f = abs(t.worktree, diffRel(id));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, diff);
  return { truncated, empty: !diff.trim() };
}

// Prepara i file per il revisore e segna la revisione in corso. Restituisce { id, args, engine }.
// Rifiuta (UserError) durante un'unione, su una task unita o senza worktree.
async function prepare(repo, t, { engine, maat, snapshot, UserError, now = Date.now() }) {
  if (merged(t) || !t.worktree || !fs.existsSync(t.worktree)) throw new UserError(L('La task «{0}» non ha più il suo worktree: non c\'è niente da rivedere.', t.title));
  if (await mergeBusy(repo, t.id)) throw new UserError(L('«{0}» si sta unendo in questo momento: la revisione si avvia dopo, a unione finita.', t.title));
  const id = S.newId('v');
  const { truncated, empty } = await writeDiff(t, id, snapshot);
  if (empty) { try { fs.unlinkSync(abs(t.worktree, diffRel(id))); } catch { /* già tolto */ } throw new UserError(L('«{0}» non ha ancora modifiche rispetto a {1}: niente da rivedere.', t.title, t.base)); }
  fs.writeFileSync(abs(t.worktree, briefRel(id)), brief({ id, title: t.title, request: t.request, spec: t.hasSpec ? t.spec : '', base: t.base, branch: t.branch, truncated }));
  await setState(repo, t.id, { id, state: 'running', engine, at: now, maat: !!maat });
  return { id, engine, args: [prompt({ engine, maat, title: t.title, base: t.base, id })] };
}

// Prova a chiudere la revisione in corso di una task: legge e valida il file, importa i rilievi come commenti.
// final: la sessione è finita (terminale chiuso): senza file, o con un file non valido, la revisione è fallita.
// Restituisce lo stato (nuovo o invariato). Una sola finestra importa: il passaggio da «running» si fa sotto lucchetto.
async function collect(repo, t, { final = false, now = Date.now() } = {}) {
  const st = await getState(repo, t.id);
  if (!st || st.state !== 'running') return st;
  const finish = async (next, findings = null) => {
    let won = false;
    S.updateJson(await stateFile(repo, t.id), null, d => { if (!d || d.id !== st.id || d.state !== 'running') return false; Object.assign(d, next, { endedAt: now }); won = true; return true; });
    if (won && findings) {
      for (const f of findings) await RV.addComment(repo, t.id, { file: f.file, line: f.line, endLine: f.endLine, text: commentText(f), code: quote(t.worktree, f.file, f.line, f.endLine), by: 'reviewer', severity: f.severity, engine: st.engine, reviewId: st.id });
    }
    return getState(repo, t.id);
  };
  if (merged(t) || !t.worktree) return finish({ state: 'failed', error: L('La task è stata unita o tolta durante la revisione: rilievi non importati.') });
  const f = abs(t.worktree, outRel(st.id));
  let text = null, mtime = 0;
  try { text = fs.readFileSync(f, 'utf8'); mtime = fs.statSync(f).mtimeMs; } catch { /* non ancora scritto */ }
  if (text == null) return final ? finish({ state: 'failed', error: L('La revisione si è chiusa senza scrivere il risultato.') }) : st;
  const v = validate(text);
  if (!v.ok) {
    if (!final && now - mtime < WAIT_MS) return st; // forse a metà scrittura
    return finish({ state: 'malformed', error: v.error });
  }
  return finish({ state: 'done', count: v.findings.length, verdict: v.verdict, summary: v.summary, invalid: v.invalid, extra: v.extra }, v.findings);
}

// Lo stato nel modello del pannello (t.secondReview), per ogni task del progetto.
async function attach(p) {
  for (const t of p.tasks || []) {
    const st = await getState(p.repo, t.id).catch(() => null);
    t.secondReview = st ? { state: st.state, label: label(st), engine: st.engine || null, count: st.count || 0, error: st.error || '', at: st.at || 0, invalid: (st.invalid || []).length } : null;
  }
}

// ---------- in VS Code ----------
// deps: { vscode, post, refresh, openTerminal, alive, agentExe, ready: () => READY, maatFor(repo, engine),
//         currentEngine, engLabel, findTask, snapshot, CX, log, UserError }
function host(deps) {
  const { vscode, post, refresh, log = () => {} } = deps;

  async function pickEngine(t, want) {
    const ready = deps.ready();
    const own = t.engine || deps.currentEngine();
    const def = chooseEngine(own, ready, want);
    if (want || !(ready.claude === true && ready.codex === true)) return def.engine;
    const other = own === 'claude' ? 'codex' : 'claude';
    const items = [
      { label: deps.engLabel(other), description: L('consigliato: gli occhi di un altro modello'), id: other },
      { label: deps.engLabel(own), description: L('lo stesso motore, in una sessione nuova'), id: own },
    ];
    const pick = await vscode.window.showQuickPick(items, { title: L('Chi rivede «{0}»?', t.title), placeHolder: L('Una sessione nuova, in sola lettura, che non ha scritto queste modifiche') });
    return pick ? pick.id : undefined;
  }

  async function start(p, t, arg) {
    const key = termKey(t.id);
    const old = deps.alive(key);
    if (old) { old.show(); post({ type: 'toast', text: L('La revisione di «{0}» è già in corso', t.title) }); return; }
    const want = arg && typeof arg === 'object' ? arg.engine : (arg === 'claude' || arg === 'codex' ? arg : null);
    const engine = await pickEngine(t, want);
    if (!engine) return;
    const maat = !!(deps.maatFor(p.repo, engine) || {}).version;
    const r = await prepare(p.repo, t, { engine, maat, snapshot: deps.snapshot, UserError: deps.UserError });
    // Codex: la sessione della task si fissa prima che nella sua cartella ne nasca un'altra (quella del revisore)
    if (engine === 'codex' && deps.CX) { try { deps.CX.findSession(t.worktree, { store: deps.CX.taskStore(t.worktree) }); } catch { /* niente da fissare */ } }
    deps.openTerminal(key, L('Maat · revisione · {0}', t.title), t.worktree, r.args, {}, deps.agentExe(engine));
    post({ type: 'toast', text: L('{0} rivede «{1}» in sola lettura: i rilievi arrivano qui come commenti', deps.engLabel(engine), t.title), ms: 7000 });
    return refresh();
  }

  // Ad ogni aggiornamento: le revisioni in corso il cui risultato è arrivato.
  async function poll(p) {
    for (const t of p.tasks || []) {
      try {
        const before = await getState(p.repo, t.id);
        if (!before || before.state !== 'running') continue;
        const alive = !!deps.alive(termKey(t.id));
        // nessuna sessione viva da più di un minuto (VS Code riavviato senza il terminale): conta come finita
        const st = await collect(p.repo, t, { final: !alive && Date.now() - (before.at || 0) > 60000 });
        if (st && st.state !== 'running') notify(t, st);
      } catch (e) { log(L('Revisione di «{0}»: {1}', t.title, e.message)); }
    }
    return attach(p);
  }

  // Il terminale del revisore si è chiuso: ultima lettura del risultato.
  async function closed(key) {
    const m = /^r:(.+)$/.exec(String(key));
    if (!m) return false;
    const { p, t } = deps.findTask(null, m[1]);
    if (!p || !t) return true;
    try { const st = await collect(p.repo, t, { final: true }); if (st && st.state !== 'running') notify(t, st); } catch (e) { log(L('Revisione di «{0}»: {1}', t.title, e.message)); }
    return true;
  }

  function notify(t, st) {
    const text = L('Revisione di «{0}»: {1}', t.title, label(st));
    post({ type: 'toast', text, ms: 8000 });
    if (st.state === 'malformed' || st.state === 'failed') log(text);
  }

  return { start, poll, closed, pickEngine };
}

module.exports = { SCHEMA, SEVERITIES, chooseEngine, prompt, brief, validate, quote, commentText, label, getState, setState, stateFile, mergeBusy, prepare, collect, attach, host, outRel, briefRel, diffRel, termKey };

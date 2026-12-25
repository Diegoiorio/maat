'use strict';
// Revisione da un secondo agente: una sessione indipendente (di preferenza l'altro motore, altri occhi) rilegge le
// modifiche di una task, in sola lettura, e scrive i rilievi in un file JSON con uno schema rigido
// (.maat/studio/review-<id>.json nel worktree). Maat Studio lo legge, lo valida e ne fa commenti di revisione
// «dal revisore», con il codice citato: l'utente scarta quelli che non condivide e manda il resto all'agente della task
// con «Invia i commenti all'agente» (lib/review.js).
// Lo stato di ogni task sta nella cartella di Maat Studio (fuori dal worktree), scritto sotto lucchetto.
//
// Sola lettura garantita, non solo chiesta nel prompt:
// · il revisore lavora su una COPIA: un worktree temporaneo in detached HEAD sull'istantanea esatta del codice
//   (commit + modifiche non ancora in un commit), tolto a revisione chiusa. Il worktree della task non è la sua cartella;
//   Codex parte con --sandbox workspace-write, quindi scrive solo nella copia;
// · alla fine si confronta il worktree della task con quello di prima (HEAD e impronta del contenuto, G.contentTree):
//   se è cambiato la revisione non si accetta e lo si dice.
// Ogni revisione ricorda lo stato rivisto (HEAD, impronta, istantanea tenuta da un ref refs/maat-studio/reviews/…):
// se il codice cambia dopo, la revisione è «superata» (nel pannello, con «Rifai la revisione») e i rilievi si spostano
// sulle righe giuste con il diff fra lo stato rivisto e quello di adesso (mapLine di lib/marks.js); un rilievo le cui
// righe sono cambiate o sparite è «non più collocabile» e non finisce mai su una riga sbagliata.
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('./git');
const MK = require('./marks');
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
const REF_NS = 'refs/maat-studio/reviews';
const safe = x => String(x).replace(/[^\w.-]/g, '_');
const refOf = (taskId, id) => `${REF_NS}/${safe(taskId)}/${safe(id)}`;
const COPY_PREFIX = 'maat-studio-revisione-';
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
function brief({ id, title, request, spec, base, branch, truncated, from = '' }) {
  const example = {
    schema: SCHEMA, verdict: 'defects', summary: 'Una frase sul risultato.',
    findings: [{ file: 'src/cart.js', line: 42, endLine: 47, severity: 'high', title: 'Il totale diventa negativo', scenario: 'Con un coupon più grande del carrello il totale va sotto zero e il pagamento parte con un importo negativo.', fix: 'Limitare lo sconto al totale.' }],
  };
  return [
    `# Revisione indipendente: ${title}`, '',
    `Ramo della task: ${branch || '?'} · ramo di partenza: ${base}. Il diff completo (anche le modifiche non ancora in un commit) è in ${diffRel(id)}${truncated ? ` (tagliato perché troppo lungo: per il resto usa git diff ${from || base} HEAD)` : ''}.`, '',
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
const lines = (text, line, endLine) => String(text).replace(/\r\n?/g, '\n').split('\n').slice(line - 1, endLine).join('\n');
function quote(worktree, file, line, endLine) {
  try { return lines(fs.readFileSync(abs(worktree, file), 'utf8'), line, endLine); } catch { return ''; }
}
// Le righe citate dallo stato rivisto (l'istantanea), non dalla copia: il revisore potrebbe averla cambiata dopo.
async function quoteAt(wt, snap, file, line, endLine) {
  const r = await G.git(wt, ['cat-file', 'blob', `${snap}:${file}`], { allowFail: true });
  return r.code === 0 ? lines(r.stdout, line, endLine) : '';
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
  if (st.state === 'rejected') return st.error || L('Revisione non accettata: il codice della task è cambiato durante la revisione.');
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

// ---------- lo stato rivisto e la copia del revisore ----------
// L'istantanea del worktree: HEAD, l'impronta del contenuto (commit + modifiche non in un commit, senza .maat/) e un
// commit con quel contenuto (HEAD stesso se non c'è niente fuori dai commit). Il worktree e il suo indice non si toccano.
async function snapshotOf(wt) {
  const head = await G.revParse(wt, 'HEAD');
  const tree = await G.contentTree(wt);
  const headTree = await G.out(wt, ['rev-parse', 'HEAD^{tree}']);
  const snap = tree === headTree ? head : await G.out(wt, ['commit-tree', tree, '-p', head, '-m', 'maat-studio: stato rivisto']);
  return { head, tree, snap };
}

// Toglie la copia del revisore (solo una cartella creata qui: il nome lo dice).
async function dropCopy(repo, copy) {
  if (!copy || !path.basename(copy).startsWith(COPY_PREFIX)) return true;
  await G.git(repo, ['worktree', 'remove', '--force', copy], { allowFail: true });
  if (fs.existsSync(copy)) { try { fs.rmSync(copy, { recursive: true, force: true }); } catch { /* aperta da un programma: si riprova dopo */ } }
  await G.git(repo, ['worktree', 'prune'], { allowFail: true });
  return !fs.existsSync(copy);
}

// I ref delle istantanee di una task che non servono più: tengono solo quelle con rilievi ancora da inviare.
async function pruneRefs(repo, taskId, keep = new Set()) {
  const r = await G.git(repo, ['for-each-ref', '--format=%(refname)', `${REF_NS}/${safe(taskId)}/`], { allowFail: true });
  const used = new Set((await RV.comments(repo, taskId).catch(() => [])).filter(c => c.by === 'reviewer' && !c.sent && c.reviewId).map(c => refOf(taskId, c.reviewId)));
  for (const ref of r.stdout.split(/\r?\n/).filter(Boolean)) if (!used.has(ref) && !keep.has(ref)) await G.git(repo, ['update-ref', '-d', ref], { allowFail: true });
}

// Una task tolta, scartata o unita: via la copia del revisore (e la sua voce fra i worktree), i ref delle istantanee e
// lo stato. false se la copia è ancora occupata (si riprova al prossimo giro, lo stato resta per ritrovarla).
async function forgetReview(repo, taskId) {
  const st = await getState(repo, taskId);
  if (st && st.copy && !(await dropCopy(repo, st.copy))) return false;
  await dropRefs(repo, taskId);
  try { fs.unlinkSync(await stateFile(repo, taskId)); } catch { /* già tolto */ }
  return true;
}
// Tutti i ref delle istantanee di una task (anche da lib/actions.js, quando la task esce dal registro).
async function dropRefs(repo, taskId) {
  const r = await G.git(repo, ['for-each-ref', '--format=%(refname)', `${REF_NS}/${safe(taskId)}/`], { allowFail: true });
  for (const ref of r.stdout.split(/\r?\n/).filter(Boolean)) await G.git(repo, ['update-ref', '-d', ref], { allowFail: true });
}

// Il worktree della task è ancora quello rivisto? { same, head, tree, files } (files: i file cambiati, al più 5).
async function compareOriginal(wt, st) {
  const head = await G.revParse(wt, 'HEAD').catch(() => null);
  const tree = await G.contentTree(wt).catch(() => null);
  const same = !!head && !!tree && head === st.head && tree === st.tree;
  let files = [];
  if (!same && tree && st.tree) files = (await G.treeChanges(wt, st.tree, tree).catch(() => [])).map(c => c.file);
  return { same, head, tree, headMoved: !!head && head !== st.head, files };
}
const changedText = c => (c.files.length ? c.files.slice(0, 5).join(', ') + (c.files.length > 5 ? ' …' : '') : c.headMoved ? L('nuovi commit') : '?');

// Prepara la copia e i file per il revisore e segna la revisione in corso. Restituisce { id, args, engine, cwd }.
// Rifiuta (UserError) durante un'unione, su una task unita o senza worktree, senza modifiche, se la copia non si crea.
// tmpRoot: dove nasce la copia (per i test).
async function prepare(repo, t, { engine, maat, UserError, now = Date.now(), tmpRoot = os.tmpdir() }) {
  if (merged(t) || !t.worktree || !fs.existsSync(t.worktree)) throw new UserError(L('La task «{0}» non ha più il suo worktree: non c\'è niente da rivedere.', t.title));
  if (await mergeBusy(repo, t.id)) throw new UserError(L('«{0}» si sta unendo in questo momento: la revisione si avvia dopo, a unione finita.', t.title));
  const prev = await getState(repo, t.id);
  // una revisione in corso in un'altra finestra ancora aperta: il suo revisore lavora nella copia, non si toglie
  if (prev && prev.state === 'running' && prev.pid && prev.pid !== process.pid && S.pidAlive(prev.pid) && now - (prev.at || 0) < BUSY_MAX_MS) {
    throw new UserError(L('La revisione di «{0}» è già in corso in un\'altra finestra di VS Code.', t.title));
  }
  if (prev && prev.copy) await dropCopy(repo, prev.copy); // una revisione abbandonata
  const id = S.newId('v');
  const shot = await snapshotOf(t.worktree);
  const mb = (await G.out(t.worktree, ['merge-base', t.base, shot.snap]).catch(() => '')).trim() || t.base;
  let diff = (await G.git(t.worktree, ['diff', '--no-color', '--no-ext-diff', mb, shot.snap])).stdout;
  if (!diff.trim()) throw new UserError(L('«{0}» non ha ancora modifiche rispetto a {1}: niente da rivedere.', t.title, t.base));
  const truncated = Buffer.byteLength(diff) > MAX_DIFF;
  if (truncated) diff = `${Buffer.from(diff).subarray(0, MAX_DIFF).toString('utf8')}\n… (diff tagliato)\n`;
  // l'istantanea resta raggiungibile finché servono i suoi rilievi (git gc non la toglie)
  await G.git(t.worktree, ['update-ref', refOf(t.id, id), shot.snap]);
  const copy = path.join(tmpRoot, `${COPY_PREFIX}${id}`);
  const made = await G.git(t.worktree, ['worktree', 'add', '--detach', '-q', copy, shot.snap], { allowFail: true });
  if (made.code !== 0) {
    await G.git(t.worktree, ['update-ref', '-d', refOf(t.id, id)], { allowFail: true });
    await dropCopy(repo, copy);
    throw new UserError(L('Non riesco a preparare la copia del codice per il revisore: {0}', String(made.stderr || '').trim().split('\n')[0] || '?'));
  }
  try {
    fs.mkdirSync(path.dirname(abs(copy, diffRel(id))), { recursive: true });
    fs.writeFileSync(abs(copy, diffRel(id)), diff);
    fs.writeFileSync(abs(copy, briefRel(id)), brief({ id, title: t.title, request: t.request, spec: t.hasSpec ? t.spec : '', base: t.base, branch: t.branch, truncated, from: mb }));
  } catch (e) { await dropCopy(repo, copy); await G.git(t.worktree, ['update-ref', '-d', refOf(t.id, id)], { allowFail: true }); throw e; }
  await setState(repo, t.id, { id, state: 'running', engine, at: now, maat: !!maat, head: shot.head, tree: shot.tree, snap: shot.snap, copy, pid: process.pid });
  await pruneRefs(repo, t.id, new Set([refOf(t.id, id)])).catch(() => {});
  return { id, engine, cwd: copy, args: [...sandboxArgs(engine), prompt({ engine, maat, title: t.title, base: t.base, id })] };
}

// Il motore stesso tiene il revisore dentro la copia, dove può: Codex scrive solo nella sua cartella (--sandbox
// workspace-write: serve scrivere il file del risultato). Claude Code non ha una sandbox da riga di comando che lasci
// scrivere un solo file: resta la copia (fuori dalla sua cartella ogni modifica chiede il permesso) e il controllo finale.
const sandboxArgs = engine => (engine === 'codex' ? ['--sandbox', 'workspace-write'] : []);

// Prova a chiudere la revisione in corso di una task: legge e valida il file (nella copia), controlla che il worktree
// della task non sia cambiato, importa i rilievi come commenti, toglie la copia.
// final: la sessione è finita (terminale chiuso): senza file, o con un file non valido, la revisione è fallita.
// keepCopy: la sessione è ancora aperta (la copia è la sua cartella): si toglie quando si chiude (tidy).
// Restituisce lo stato (nuovo o invariato). Una sola finestra importa: il passaggio da «running» si fa sotto lucchetto.
async function collect(repo, t, { final = false, now = Date.now(), keepCopy = false } = {}) {
  const st = await getState(repo, t.id);
  if (!st || st.state !== 'running') return st;
  const dir = st.copy || t.worktree; // le revisioni di prima della copia lavoravano nel worktree
  const finish = async (next, findings = null) => {
    let won = false;
    S.updateJson(await stateFile(repo, t.id), null, d => { if (!d || d.id !== st.id || d.state !== 'running') return false; Object.assign(d, next, { endedAt: now }); won = true; return true; });
    if (won && findings) {
      for (const f of findings) {
        await RV.addComment(repo, t.id, { file: f.file, line: f.line, endLine: f.endLine, text: commentText(f), code: st.snap ? await quoteAt(t.worktree, st.snap, f.file, f.line, f.endLine) : quote(dir, f.file, f.line, f.endLine), by: 'reviewer', severity: f.severity, engine: st.engine, reviewId: st.id,
          ...(st.tree ? { origin: { tree: st.tree, line: f.line, endLine: f.endLine } } : {}) });
      }
    }
    if (won && !keepCopy) await tidy(repo, t);
    return getState(repo, t.id);
  };
  if (merged(t) || !t.worktree) return finish({ state: 'failed', error: L('La task è stata unita o tolta durante la revisione: rilievi non importati.') });
  const f = abs(dir, outRel(st.id));
  let text = null, mtime = 0;
  try { text = fs.readFileSync(f, 'utf8'); mtime = fs.statSync(f).mtimeMs; } catch { /* non ancora scritto */ }
  if (text == null && !final) return st;
  const v = text == null ? null : validate(text);
  if (v && !v.ok && !final && now - mtime < WAIT_MS) return st; // forse a metà scrittura
  // il codice della task è quello rivisto? Se no, nessun rilievo entra (righe e codice citato non varrebbero più)
  if (st.head && st.tree) {
    const c = await compareOriginal(t.worktree, st);
    if (!c.same) return finish({ state: 'rejected', error: L('Revisione non accettata: il codice della task è cambiato durante la revisione ({0}). Rifai la revisione a task ferma.', changedText(c)) });
  }
  if (text == null) return finish({ state: 'failed', error: L('La revisione si è chiusa senza scrivere il risultato.') });
  if (!v.ok) return finish({ state: 'malformed', error: v.error });
  return finish({ state: 'done', count: v.findings.length, verdict: v.verdict, summary: v.summary, invalid: v.invalid, extra: v.extra }, v.findings);
}

// Una revisione chiusa la cui copia è ancora lì (la sessione era aperta, o la cartella era occupata): si toglie.
async function tidy(repo, t) {
  const st = await getState(repo, t.id);
  if (!st || st.state === 'running' || !st.copy) return st;
  if (!(await dropCopy(repo, st.copy))) return st;
  S.updateJson(await stateFile(repo, t.id), null, d => { if (!d || d.id !== st.id || !d.copy) return false; delete d.copy; return true; });
  return getState(repo, t.id);
}

// ---------- righe dei rilievi nel codice di adesso ----------
// Un tratto [line, endLine] dello stato rivisto portato nel file di adesso, con i blocchi di git diff -U0 rivisto → adesso.
// null se una di quelle righe è cambiata o sparita, o se dentro il tratto sono state aggiunte righe: il rilievo non si
// può più attaccare a righe che non sono quelle che il revisore ha letto.
function relocate(hunks, line, endLine) {
  for (const h of hunks || []) {
    if (h.oc > 0) { if (h.os <= endLine && h.os + h.oc - 1 >= line) return null; }
    else if (h.os >= line && h.os < endLine) return null;
  }
  const at = MK.mapLine(hunks || [], line);
  return { line: at, endLine: at + (endLine - line) };
}

// I blocchi del diff di un file fra due alberi: { hunks, gone } (gone: il file non c'è più); null se git non risponde.
async function fileHunks(wt, from, to, file) {
  if (from === to) return { hunks: [], gone: false };
  const r = await G.git(wt, ['--literal-pathspecs', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', from, to, '--', file], { allowFail: true });
  if (r.code !== 0) return null;
  return { hunks: MK.parseHunks(r.stdout), gone: /^deleted file mode /m.test(r.stdout) };
}

// Riporta i rilievi del revisore non ancora inviati sulle righe del codice di adesso (cur: G.contentTree del worktree).
// Ogni volta dallo stato rivisto (origin), mai da una posizione già spostata: un rilievo non «scivola».
async function realignComments(repo, t, cur) {
  if (!cur || !t.worktree) return 0;
  const todo = (await RV.comments(repo, t.id)).filter(c => c.by === 'reviewer' && !c.sent && c.origin && c.origin.tree && c.mappedTo !== cur);
  if (!todo.length) return 0;
  const memo = new Map(), upd = new Map();
  for (const c of todo) {
    const k = `${c.origin.tree}\n${c.file}`;
    if (!memo.has(k)) memo.set(k, await fileHunks(t.worktree, c.origin.tree, cur, c.file));
    const d = memo.get(k);
    if (!d) continue; // l'albero rivisto non c'è più: si lascia com'è
    const r = d.gone ? null : relocate(d.hunks, c.origin.line, c.origin.endLine);
    upd.set(c.id, r ? { line: r.line, endLine: r.endLine, unplaced: false, mappedTo: cur } : { line: c.origin.line, endLine: c.origin.endLine, unplaced: true, mappedTo: cur });
  }
  if (!upd.size) return 0;
  S.updateJson(await RV.reviewFile(repo, t.id), { comments: [] }, data => {
    let n = 0;
    for (const c of Array.isArray(data.comments) ? data.comments : []) { const u = upd.get(c.id); if (u && !c.sent) { Object.assign(c, u); if (!u.unplaced) delete c.unplaced; n++; } }
    return n > 0;
  });
  return upd.size;
}

// Lo stato rivisto e quello di adesso: { stale, files } per il pannello, e i rilievi riallineati.
async function freshness(repo, t, st) {
  if (!st || !st.tree || !st.head || merged(t) || !t.worktree || !['done', 'running'].includes(st.state)) return null;
  const c = await compareOriginal(t.worktree, st);
  if (st.state === 'done') await realignComments(repo, t, c.tree).catch(() => 0);
  return { stale: !c.same, files: c.files.length, headMoved: c.headMoved };
}

// Lo stato nel modello del pannello (t.secondReview), per ogni task del progetto.
// fresh: { [taskId]: freshness } calcolata da poll (revisione superata, quanti file cambiati).
async function attach(p, fresh = {}, isAlive = null) {
  for (const t of p.tasks || []) {
    const st = await getState(p.repo, t.id).catch(() => null);
    const fr = fresh[t.id] || null;
    t.secondReview = st ? { state: st.state, label: label(st), engine: st.engine || null, count: st.count || 0, error: st.error || '', at: st.at || 0, invalid: (st.invalid || []).length,
      stale: !!(fr && fr.stale && st.state === 'done'), staleFiles: fr ? fr.files : 0, live: st.state === 'running' && st.copy && isAlive && isAlive(t.id) ? liveOf(st) : null } : null;
  }
}
// Il revisore al lavoro, letto come una task: un permesso o una domanda nel terminale (l'aggancio Notification scrive
// nella sua copia), fermo per Esc o un errore, nessuna attività da troppo. Prima si vedeva solo «Revisione in corso…»
// anche mentre aspettava il permesso di scrivere il file dei rilievi.
function liveOf(st) {
  const M = require('./model');
  let live = null;
  try { live = st.engine === 'codex' ? require('./codex').read(st.copy) : require('./sessions').read(st.copy); } catch { live = null; }
  const d = { id: 'r', st: 'run', alive: true, engine: st.engine || 'claude', status: {}, live };
  M._draftExtras(d, st.copy);
  return { view: d.view, ask: d.ask || null, halt: d.halt || null, idleMin: d.idleMin || 0, now: d.now || '', waitsYou: d.waitsYou == null ? null : d.waitsYou };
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

  // Un avvio alla volta per task: fra il controllo del terminale e la sua apertura ci sono la scelta del revisore e la
  // copia (secondi). Un secondo avvio (pannello e vista ad albero, che non passa da guardedAction) trovava la revisione
  // «abbandonata» e ne cancellava la copia, sotto il revisore appena partito.
  const starting = new Set();
  async function start(p, t, arg) {
    const key = termKey(t.id);
    const old = deps.alive(key);
    if (old) { old.show(); post({ type: 'toast', text: L('La revisione di «{0}» è già in corso', t.title) }); return; }
    if (starting.has(t.id)) { post({ type: 'toast', text: L('La revisione di «{0}» sta partendo', t.title) }); return; }
    starting.add(t.id);
    try { return await startNow(p, t, arg, key); } finally { starting.delete(t.id); }
  }
  async function startNow(p, t, arg, key) {
    const want = arg && typeof arg === 'object' ? arg.engine : (arg === 'claude' || arg === 'codex' ? arg : null);
    const engine = await pickEngine(t, want);
    if (!engine) return;
    const maat = !!(deps.maatFor(p.repo, engine) || {}).version;
    const r = await prepare(p.repo, t, { engine, maat, UserError: deps.UserError, ...(deps.tmpRoot ? { tmpRoot: deps.tmpRoot } : {}) });
    // Codex: la sessione della task si fissa prima che nella sua cartella ne nasca un'altra (quella del revisore)
    if (engine === 'codex' && deps.CX) { try { deps.CX.findSession(t.worktree, { store: deps.CX.taskStore(t.worktree) }); } catch { /* niente da fissare */ } }
    // Claude: gli agganci (richieste nel terminale, attività) nella copia del revisore, letti da liveOf; per il pannello
    // la sua richiesta di permesso è un riquadro con i pulsanti, come per le task
    let set = null;
    if (engine === 'claude' && deps.hooks) { try { set = deps.hooks(); } catch (e) { log(e.message); } }
    deps.openTerminal(key, L('Maat · revisione · {0}', t.title), r.cwd, [...(set ? ['--settings', set] : []), ...r.args], set ? { MAAT_STUDIO_WT: r.cwd } : {}, deps.agentExe(engine));
    post({ type: 'toast', text: L('{0} rivede «{1}» in sola lettura: i rilievi arrivano qui come commenti', deps.engLabel(engine), t.title), ms: 7000 });
    return refresh();
  }

  // Ad ogni aggiornamento: le revisioni in corso il cui risultato è arrivato.
  async function poll(p) {
    const fresh = {};
    for (const t of p.tasks || []) {
      try {
        let st = await getState(p.repo, t.id);
        if (!st) continue;
        const alive = !!deps.alive(termKey(t.id));
        if (st.state === 'running') {
          // nessuna sessione viva da più di un minuto (VS Code riavviato senza il terminale): conta come finita. Solo se
          // la revisione è di questa finestra, o la finestra che l'ha avviata non c'è più: in un'altra gira ancora.
          const mine = !st.pid || st.pid === process.pid || !S.pidAlive(st.pid);
          st = await collect(p.repo, t, { final: mine && !alive && Date.now() - (st.at || 0) > 60000, keepCopy: alive || !mine });
          if (st && st.state !== 'running') notify(t, st);
        } else if (st.copy && !alive && (!st.pid || st.pid === process.pid || !S.pidAlive(st.pid))) st = await tidy(p.repo, t);
        if (merged(t) || !t.worktree) { if (st && st.head) await pruneRefs(p.repo, t.id).catch(() => {}); continue; }
        const fr = await freshness(p.repo, t, st);
        if (fr) fresh[t.id] = fr;
      } catch (e) { log(L('Revisione di «{0}»: {1}', t.title, e.message)); }
    }
    await sweep(p).catch(e => log(e.message));
    return attach(p, fresh, id => !!deps.alive(termKey(id)));
  }

  // Le revisioni di task tolte, scartate o unite: si puliscono. Una in corso in un'altra finestra ancora aperta la pulisce
  // quella; un revisore aperto qui si chiude prima, e la pulizia si fa alla chiusura del suo terminale (closed).
  const forgetting = new Map(); // termKey → repo
  async function sweep(p) {
    const live = new Set((p.tasks || []).filter(t => !merged(t) && t.worktree).map(t => t.id));
    let names = [];
    try { names = fs.readdirSync(path.dirname(await stateFile(p.repo, 'x'))); } catch { return; }
    for (const n of names) {
      const id = n.endsWith('.json') ? n.slice(0, -5) : null;
      if (!id || live.has(id)) continue;
      const st = await getState(p.repo, id);
      if (st && st.state === 'running' && st.pid && st.pid !== process.pid && S.pidAlive(st.pid)) continue;
      const term = deps.alive(termKey(id));
      if (term) { forgetting.set(termKey(id), p.repo); term.dispose(); continue; }
      await forgetReview(p.repo, id);
    }
  }

  // Subito prima di inviare i commenti: i rilievi sulle righe di adesso.
  async function realign(p, t) {
    const st = await getState(p.repo, t.id);
    if (!st || !t.worktree || merged(t)) return 0;
    return realignComments(p.repo, t, await G.contentTree(t.worktree));
  }

  // Il terminale del revisore si è chiuso: ultima lettura del risultato.
  async function closed(key) {
    const m = /^r:(.+)$/.exec(String(key));
    if (!m) return false;
    if (forgetting.has(String(key))) { const repo = forgetting.get(String(key)); forgetting.delete(String(key)); await forgetReview(repo, m[1]); return true; }
    const { p, t } = deps.findTask(null, m[1]);
    if (!p || !t) return true;
    try {
      const before = await getState(p.repo, t.id);
      const st = await collect(p.repo, t, { final: true });
      if (before && before.state === 'running' && st && st.state !== 'running') notify(t, st);
      await tidy(p.repo, t);
    } catch (e) { log(L('Revisione di «{0}»: {1}', t.title, e.message)); }
    return true;
  }

  function notify(t, st) {
    const text = L('Revisione di «{0}»: {1}', t.title, label(st));
    post({ type: 'toast', text, ms: 8000 });
    if (st.state === 'malformed' || st.state === 'failed' || st.state === 'rejected') log(text);
  }

  return { start, poll, closed, pickEngine, realign };
}

module.exports = { SCHEMA, SEVERITIES, chooseEngine, prompt, brief, validate, quote, commentText, label, getState, setState, stateFile, mergeBusy, prepare, collect, tidy, attach, host, outRel, briefRel, diffRel, termKey, relocate, realignComments, freshness, snapshotOf, refOf, sandboxArgs, COPY_PREFIX, forgetReview, dropRefs };

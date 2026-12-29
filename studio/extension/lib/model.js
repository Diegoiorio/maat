'use strict';
// Il modello che il pannello disegna: progetti → task → fasi, file in comune, ordine di unione.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const S = require('./studio');
const SS = require('./sessions');
const CX = require('./codex');
const FX = require('./fix');
const { L } = require('../media/i18n');
const L_ = L; // dove una variabile locale si chiama L (la sessione dal vivo)

const STEPS = ['plan', 'code', 'review', 'try', 'done'];
const STATE_MAP = { running: 'run', waiting: 'you', stopped: 'stop', done: 'done' };

// ---------- registro delle task (nella cartella git comune, quindi uguale per tutti i worktree) ----------
async function registryPath(repo) { return path.join(await G.commonDir(repo), 'maat-studio', 'tasks.json'); }

// Più finestre di VS Code (e più azioni nella stessa) leggono e riscrivono il registro: ognuna salva solo quello che ha
// cambiato lei. Al salvataggio, sotto un lucchetto breve, si rilegge il file e si fonde a tre vie (come l'avevo letto,
// come l'ho cambiato, come è adesso): campi cambiati da me → i miei; gli altri → quelli del file; task aggiunte da altri
// restano; quelle tolte da me o da altri spariscono.
// Un registro illeggibile (rovinato da fuori: un programma di sincronizzazione, una modifica a mano, il disco) vale come
// vuoto, ma prima se ne salva una copia accanto (tasks.json.rovinato-<ora>), una volta per contenuto: il salvataggio
// dopo lo riscriverebbe e le task (con i loro worktree) sparirebbero senza traccia. takeDamaged() dà le copie nuove,
// per avvisare.
const damaged = [];
function readRegistryFile(p) {
  let text;
  try { text = fs.readFileSync(p, 'utf8'); } catch { return { tasks: [] }; } // non c'è ancora
  try { const j = JSON.parse(text); if (j && Array.isArray(j.tasks)) return j; } catch { /* sotto */ }
  if (text.trim()) {
    try {
      const h = require('crypto').createHash('sha1').update(text).digest('hex').slice(0, 10);
      const copy = `${p}.rovinato-${h}`;
      if (!fs.existsSync(copy)) { fs.writeFileSync(copy, text); damaged.push(copy); }
    } catch { /* senza copia: resta l'avviso nel registro dell'estensione */ }
  }
  return { tasks: [] };
}
function takeDamaged() { return damaged.splice(0); }
const snapshot = reg => new Map(reg.tasks.map(t => [t.id, JSON.stringify(t)]));
function remember(reg) { Object.defineProperty(reg, '_base', { value: snapshot(reg), enumerable: false, writable: true, configurable: true }); return reg; }

async function loadRegistry(repo) { return remember(readRegistryFile(await registryPath(repo))); }
// MAAT-02 (0.19.5): lettura sincrona (il percorso da registryPath, letto prima) per l'ultima verifica prima di unire da
// sola. A differenza di readRegistryFile, un file che c'è ma non si legge dà null (non «vuoto»), e non si salva una copia.
// Il file si scrive sempre per intero e poi si rinomina (saveRegistry): non si legge mai a metà.
function readRegistryNow(p) {
  let text;
  try { text = fs.readFileSync(p, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? { tasks: [] } : null; }
  try { const j = JSON.parse(text); return j && Array.isArray(j.tasks) ? j : null; } catch { return null; }
}

function mergeRegistry(reg, disk) {
  const base = reg._base || new Map();
  const diskById = new Map(disk.tasks.map(t => [t.id, t]));
  const mine = new Set(reg.tasks.map(t => t.id));
  const kept = [];
  for (const t of reg.tasks) {
    const b = base.has(t.id) ? JSON.parse(base.get(t.id)) : null;
    const d = diskById.get(t.id);
    if (b && !d) continue; // tolta da un'altra finestra
    if (b && d) {
      for (const k of new Set([...Object.keys(d), ...Object.keys(b), ...Object.keys(t)])) {
        const changedByMe = JSON.stringify(t[k]) !== JSON.stringify(b[k]);
        if (!changedByMe) { if (k in d) t[k] = d[k]; else delete t[k]; }
      }
    }
    kept.push(t);
  }
  // aggiunte da altri dopo la mia lettura (non le ho mai viste, quindi non le ho tolte io)
  for (const d of disk.tasks) if (!mine.has(d.id) && !base.has(d.id)) kept.push(d);
  reg.tasks.splice(0, reg.tasks.length, ...kept);
  return reg;
}

// Lucchetto per le scritture brevi (registro, consumi): in studio.js, che non dipende da questo file.
const { withFileLock, pidAlive } = S;

// Operazioni lunghe visibili a tutte le finestre di VS Code (test, prova insieme, unioni): un file per operazione con il
// processo che la fa. Vale finché quel processo è vivo (e al massimo qualche ora, per un riavvio con lo stesso pid).
// Tabella delle esclusioni (le chiavi; nessuna è rientrante, nemmeno nella stessa finestra):
//   merge      il ramo principale: unione, «Unisci tutte» per l'intera sequenza, annullamento di un'unione
//   task-<id>  unione o rimozione di quella task      ⟷ incompatibile con test-<id>
//   test-<id>  i test di quella task                  ⟷ incompatibile con task-<id>
//   insieme    la prova insieme (lavora su una copia temporanea: un'unione nel frattempo ne rende scaduto l'esito)
const BUSY_MAX_MS = 3 * 60 * 60 * 1000;
async function busyDir(repo) { return path.join(await G.commonDir(repo), 'maat-studio', 'busy'); }
const busyFile = (dir, key) => path.join(dir, `${String(key).replace(/[^\w.-]/g, '_')}.json`);
function busyValid(j) { return j && j.pid && Date.now() - (j.at || 0) < BUSY_MAX_MS && pidAlive(j.pid); }
const heldHere = new Map(); // file → token delle operazioni che questa finestra tiene adesso
// Valida e non mia da riprendere: di un'altra finestra viva, o di questa e ancora in corso. Un file con il mio pid ma che
// non tengo è di una vita precedente dello stesso pid (riavvio): si riprende.
const holds = (f, j) => busyValid(j) && (j.pid !== process.pid || (!!j.token && heldHere.get(f) === j.token));
const incompatible = key => { const m = /^(test|task)-(.+)$/.exec(key); return m ? [`${m[1] === 'test' ? 'task' : 'test'}-${m[2]}`] : []; };
function readBusy(f) {
  let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch { return { gone: true }; }
  try { return { raw, j: JSON.parse(raw) }; } catch { return { raw, j: null }; }
}
// Restituisce { ok: true, release } oppure { ok: false, by, here, error? }: by = chi la tiene (here se questa finestra),
// error se il segnale non si può scrivere. Mai via libera senza segnale scritto.
async function claimBusy(repo, key, what = '') {
  let dir;
  try { dir = await busyDir(repo); fs.mkdirSync(dir, { recursive: true }); } catch (error) { return { ok: false, by: null, error }; }
  const f = busyFile(dir, key);
  const mine = { pid: process.pid, at: Date.now(), what, token: Math.random().toString(36).slice(2) };
  const release = () => {
    if (heldHere.get(f) === mine.token) heldHere.delete(f);
    const b = readBusy(f);
    if (b.j && b.j.pid === process.pid && b.j.token === mine.token) { try { fs.unlinkSync(f); } catch { /* già tolto */ } }
  };
  let got = false;
  for (let i = 0; i < 3 && !got; i++) {
    try { fs.writeFileSync(f, JSON.stringify(mine), { flag: 'wx' }); got = true; break; } catch (error) {
      if (error.code !== 'EEXIST') return { ok: false, by: null, error };
    }
    const b = readBusy(f);
    if (b.gone) continue;
    if (holds(f, b.j)) return { ok: false, by: b.j, here: b.j.pid === process.pid };
    if (!b.j) { // vuoto o a metà: forse lo sta scrivendo un altro adesso
      let age = Infinity; try { age = Date.now() - fs.statSync(f).mtimeMs; } catch { continue; }
      if (age < 5000) { await new Promise(r => setTimeout(r, 30)); continue; }
    }
    // abbandonato: si sposta via in un colpo solo; se nel frattempo era cambiato (preso da un altro), si rimette
    const tomb = `${f}.${process.pid}.${mine.token}.stale`;
    try { fs.renameSync(f, tomb); } catch { continue; }
    let raw = null; try { raw = fs.readFileSync(tomb, 'utf8'); } catch { /* sparito */ }
    if (raw != null && raw !== b.raw) { try { fs.writeFileSync(f, raw, { flag: 'wx' }); } catch { /* ne è nato un altro */ } }
    try { fs.unlinkSync(tomb); } catch { /* già tolto */ }
  }
  if (!got) return { ok: false, by: null };
  heldHere.set(f, mine.token);
  // prima scritto il mio, poi guardo gli incompatibili: due richieste incrociate al più si rifiutano entrambe
  for (const k of incompatible(String(key))) {
    const g = busyFile(dir, k), b = readBusy(g);
    if (holds(g, b.j)) { release(); return { ok: false, by: b.j, here: b.j.pid === process.pid, conflict: k }; }
  }
  return { ok: true, release };
}
// Le operazioni in corso in altre finestre (le chiavi), per il pannello.
async function busyElsewhere(repo) {
  const out = [];
  try {
    const dir = await busyDir(repo);
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.json')) continue;
      let j = null; try { j = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { continue; }
      if (busyValid(j) && j.pid !== process.pid) out.push(n.slice(0, -5));
    }
  } catch { /* nessuna */ }
  return out;
}

async function saveRegistry(repo, reg) {
  const p = await registryPath(repo);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  withFileLock(p + '.lock', () => {
    mergeRegistry(reg, readRegistryFile(p));
    const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(reg, null, 2));
    fs.renameSync(tmp, p);
    remember(reg);
  });
}

// Esclude i file di lavoro di Maat Studio da git, per tutti i worktree, senza toccare .gitignore.
const EXCLUDE = ['.maat/status.json', '.maat/studio/'];
async function ensureExcluded(repo) {
  const p = path.join(await G.commonDir(repo), 'info', 'exclude');
  let t = ''; try { t = fs.readFileSync(p, 'utf8'); } catch { /* nuovo */ }
  const have = new Set(t.split(/\r?\n/).map(l => l.trim()));
  const missing = EXCLUDE.filter(x => !have.has(x));
  if (!missing.length) return;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const head = have.has('# Maat Studio') ? '' : '# Maat Studio\n';
  fs.writeFileSync(p, t + (t && !t.endsWith('\n') ? '\n' : '') + head + missing.join('\n') + '\n');
}

// ---------- stato scritto da /maat:change ----------
function readStatus(worktree) {
  try {
    const f = path.join(worktree, '.maat', 'status.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!j || typeof j !== 'object') return null;
    try { Object.defineProperty(j, 'mtime', { value: fs.statSync(f).mtimeMs, enumerable: false }); } catch { /* senza ora */ }
    return j;
  } catch { return null; }
}

function recordNames(worktree) {
  try { return fs.readdirSync(path.join(worktree, '.maat')).filter(f => f.endsWith('.md')); } catch { return []; }
}

// Il registro scritto da /maat:change per QUESTA task: si saltano quelli già presenti al checkout (skip).
function findRecord(worktree, since, skip = []) {
  try {
    const dir = path.join(worktree, '.maat');
    const hits = fs.readdirSync(dir).filter(f => f.endsWith('.md') && !skip.includes(f))
      .map(f => ({ f: path.join(dir, f), t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .filter(x => x.t >= since).sort((a, b) => b.t - a.t);
    return hits.length ? hits[0].f : null;
  } catch { return null; }
}

// Fasi della task: un array di 5 stati (done|run|you|stop|block|todo) e lo stato complessivo.
function derivePhases({ status, record, alive, waitingFor, merged }) {
  if (merged) return { phase: STEPS.map(() => 'done'), st: 'merged', at: 4 };
  if (waitingFor) return { phase: ['block', 'todo', 'todo', 'todo', 'todo'], st: 'block', at: 0 };
  const stepIdx = status && STEPS.includes(status.step) ? STEPS.indexOf(status.step) : 0;
  // Il registro basta se lo stato manca o Claude è almeno alla revisione (la skill 2.0 non scrive «done»).
  if ((status && (status.step === 'done' || status.state === 'done')) || (record && (!status || STEPS.indexOf(status.step) >= 2))) {
    return { phase: STEPS.map(() => 'done'), st: 'done', at: 4 };
  }
  let cur = status ? (STATE_MAP[status.state] || 'run') : 'run';
  if (!alive && cur === 'run') cur = 'stop';
  const phase = STEPS.map((_, i) => i < stepIdx ? 'done' : i === stepIdx ? cur : 'todo');
  return { phase, st: cur, at: stepIdx };
}

function stateText(t) {
  const s = t.status || {};
  if (t.st === 'merged') return L('Unita in {0}', t.base);
  if (t.st === 'block' && t.startError) return L('Non è partita: {0}', t.startError);
  if (t.st === 'block') return L('Aspetta che sia unita «{0}»', t.waitingForTitle);
  if (t.st === 'done') return L('Fatta · pronta da unire');
  if (t.aliveElsewhere && (t.st === 'run' || t.st === 'you')) return t.st === 'you' ? L('Aspetta la tua risposta in un\'altra finestra di VS Code') : L('Al lavoro in un\'altra finestra di VS Code');
  const eng = x => (t.engine === 'codex' ? String(x).replace(/\bClaude\b(?! Code)/g, 'Codex') : x); // il nome del motore della task
  if (t.st === 'stop' && !t.alive && !(s.state === 'stopped')) return eng(L('Sessione di Claude chiusa'));
  if (s.note) return L(s.note); // le note scritte in italiano (agganci, pannello) nella lingua di adesso; le altre restano
  return { run: eng(L('Claude sta lavorando')), you: L('Aspetta la tua risposta'), stop: L('Ferma') }[t.st] || '';
}

// ---------- la sessione di Claude dal suo trascritto ----------
function safeLive(cwd, sessionId, file = null) { try { return SS.read(cwd, { sessionId, file }); } catch { return null; } }
// Codex: la sessione trovata per cartella (e annotata nella cartella della task), nella stessa forma.
function codexLive(wt) { try { return CX.read(wt, { store: CX.taskStore(wt) }); } catch { return null; } }
// Scritti dagli agganci di Claude Code nella cartella della task (fuori da git): la sessione all'avvio (con il percorso
// del trascritto) e l'ultima attività (ora e strumento). Non dipendono dal formato interno del trascritto.
const PRE_CACHE = new Map();
function hookInfo(wt) {
  if (!wt) return { session: null, activity: null, ask: null, askDone: null };
  const rd = f => { try { return JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', f), 'utf8')); } catch { return null; } };
  // ask.json: l'evento Notification di Claude Code (una richiesta nel terminale); l'ora è quella del file.
  // ask-done.json: l'ora in cui hai risposto dal pannello, così il riquadro sparisce subito.
  let ask = null;
  try { const f = path.join(wt, '.maat', 'studio', 'ask.json'), j = JSON.parse(fs.readFileSync(f, 'utf8')); ask = { at: fs.statSync(f).mtimeMs, message: String(j.message || '').slice(0, 300), type: String(j.notification_type || '').slice(0, 40) }; } catch { /* nessuna richiesta */ }
  const done = rd('ask-done.json');
  // pre/<id>.json: gli strumenti passati dall'aggancio PreToolUse e non ancora finiti (PostToolUse toglie il file);
  // l'ora è quella del file. I più recenti, al più 10; quelli vecchi di oltre un'ora si tolgono.
  const pre = [];
  try {
    const dir = path.join(wt, '.maat', 'studio', 'pre');
    const ls = fs.lstatSync(dir);
    if (ls.isDirectory() && !ls.isSymbolicLink()) {
      const files = [];
      for (const n of fs.readdirSync(dir)) {
        if (!/^[\w-]{1,100}\.json$/.test(n)) continue;
        const f = path.join(dir, n);
        try { const s = fs.lstatSync(f); if (!s.isFile()) continue; if (Date.now() - s.mtimeMs > 3600000) { fs.unlinkSync(f); continue; } files.push({ f, s }); } catch { /* sparito */ }
      }
      files.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
      for (const { f, s } of files.slice(0, 10)) {
        // letto una volta: un file non cambia finché non cambiano ora e dimensione (un Write può essere grande)
        const key = `${f}|${s.mtimeMs}|${s.size}`;
        if (PRE_CACHE.has(key)) { const c = PRE_CACHE.get(key); if (c) pre.push(c); continue; }
        let rec = null;
        try {
          if (s.size <= 4000000) {
            const j = JSON.parse(fs.readFileSync(f, 'utf8'));
            if (j && typeof j.tool_use_id === 'string' && typeof j.tool_name === 'string' && path.basename(f) === j.tool_use_id + '.json') {
              const c = { name: j.tool_name, input: j.tool_input && typeof j.tool_input === 'object' ? j.tool_input : {} };
              const it = SS.toolItem(wt, c), ai = SS.askInfo(c, it);
              // agent_id: lo strumento è di un agente delegato, non della sessione principale; questions/plan: le domande
              // a scelta (AskUserQuestion) e il piano da approvare (ExitPlanMode)
              rec = { at: s.mtimeMs, id: j.tool_use_id, tool: j.tool_name, verb: it.verb || '', text: it.text || '', cmd: it.cmd || '', file: it.file || '', agent: !!j.agent_id, ...(ai.questions ? { questions: ai.questions } : {}), ...(ai.plan !== undefined ? { plan: ai.plan || '' } : {}) };
            }
          }
        } catch { /* illeggibile */ }
        if (PRE_CACHE.size > 300) PRE_CACHE.clear();
        PRE_CACHE.set(key, rec);
        if (rec) pre.push(rec);
      }
    }
  } catch { /* nessuno strumento annotato */ }
  // solo gli strumenti della sessione di adesso: session.json si riscrive all'avvio e alla ripresa, e un file rimasto da
  // prima (una sessione chiusa mentre aspettava un permesso) non deve dare un comando a una richiesta di adesso
  let since = 0;
  try { since = fs.statSync(path.join(wt, '.maat', 'studio', 'session.json')).mtimeMs; } catch { /* sessione non annotata */ }
  const preNow = pre.filter(x => x.at >= since - 1000);
  return { session: rd('session.json'), activity: rd('activity.json'), ask, pre: preNow, askDone: done && Number(done.at) || null };
}

const IDLE_MS = 6 * 60 * 1000;
// agenti delegati (lavorano a lungo senza scrivere nel trascritto principale) e ragionamenti lunghi (l'ultima riga è un
// esito: tocca al modello, che scrive solo a blocco finito): soglie più larghe prima del rosso
const AGENT_IDLE_MS = 45 * 60 * 1000, THINK_IDLE_MS = 30 * 60 * 1000;
const NOTSENT_MS = 20000, ENDED_MS = 4000, STALE_NOTE_MS = 30000, RUN_IDLE_MS = 20 * 60 * 1000, DOING_MS = 20000, ASK_HINT_MS = 20000, ASK_SENT_MS = 15000;
// Cosa sta facendo adesso (se Claude non l'ha scritto nello stato) e se la sessione sembra ferma.
function liveExtras(t) {
  const L = t.live, act = t.activity;
  t.idleMin = 0;
  // modalità nativa (Claude Code o Codex): «tocca a te» l'ha scritto l'ultimo fine turno, ma il trascritto dice che
  // l'agente ha ripreso da solo (ha ricevuto l'avviso di fine di un comando in background, o hai scritto direttamente
  // nel terminale, dove non c'è un aggancio che lo segna), oppure ha chiuso il turno solo per aspettare un comando in
  // background. Allora lavora: niente giallo, niente notifica «aspetta te».
  const stAt0 = (t.status && t.status.mtime) || 0;
  if (t.st === 'you' && t.alive && t.mode === 'free' && L && L.format !== 'unknown') {
    const resumed = !L.endTurn && L.lastAt && stAt0 && L.lastAt > stAt0 + 2000;
    const bgOnly = L.endTurn && Array.isArray(L.bg) && L.bg.length > 0;
    if (resumed || bgOnly) { t.st = 'run'; t.phase = (t.phase || []).map(x => (x === 'you' ? 'run' : x)); t.resumedLive = true; }
  }
  // l'ultima attività: la più recente fra trascritto e aggancio (se il trascritto non si legge, basta l'aggancio)
  const lastAt = Math.max((L && L.lastAt) || 0, (act && act.at) || 0) || null;
  t.lastAt = lastAt;
  if (L) {
    const lastAct = [...L.feed].reverse().find(x => x.kind !== 'say' && x.kind !== 'you');
    // il trascritto vale solo se il formato si capisce e non è più vecchio dell'ultimo aggancio
    const fresh = L.format !== 'unknown' && !(act && act.at > (L.lastAt || 0));
    // la frase dello stato è vecchia (l'agente non l'ha aggiornata, per esempio «Aspetto la risposta…» dopo che hai
    // risposto) e il trascritto dice che lavora: si mostra quello che fa davvero
    const stAt = (t.status && t.status.mtime) || 0;
    const stale = t.now && t.st === 'run' && lastAct && fresh && stAt && L.lastAt - stAt > STALE_NOTE_MS;
    if ((!t.now || stale) && t.st === 'run' && lastAct && fresh) t.now = `${lastAct.verb}${lastAct.text ? ' ' + lastAct.text : ''}`;
    if (!t.todo.length && L.todos && L.todos.length) t.todo = L.todos.map(x => ({ text: x.text, done: x.done }));
  }
  if (!t.now && t.st === 'run' && act && act.tool && Date.now() - act.at < IDLE_MS) t.now = L_('Sta usando {0}', act.tool);
  // un comando partito e non ancora finito (i test, una build): Claude lavora, anche se il trascritto tace. Si dice da
  // quanto, e non si segnala «ferma» finché non passa un limite più largo
  // un agente delegato lavora con i suoi strumenti (che aggiornano l'attività): resta «in corso» finché non consegna
  const agentOpen = !!(L && (L.openAgents > 0 || (L.running && L.running.kind === 'agent')));
  const run = L && L.running && L.running.at && (agentOpen || !(act && act.at > L.running.at + 1000)) ? L.running : null;
  if (run && t.st === 'run') {
    const min = Math.floor((Date.now() - run.at) / 60000), what = `${run.verb}${run.text ? ' ' + run.text : ''}`;
    t.now = agentOpen && L.openAgents > 1 ? L_('{0} agenti delegati al lavoro (da {1} min)', L.openAgents, min) : min >= 1 ? L_('{0} — in corso da {1} min', what, min) : what;
    t.running = { at: run.at };
  }
  // cosa sta facendo, per l'icona animata del pannello (media/panel/core.js actIcon): lo strumento in corso, l'ultimo
  // usato da poco, altrimenti «ragiona»; «wait» quando tocca a te
  const recent = L && Array.isArray(L.feed) ? [...L.feed].reverse().find(x => x.kind !== 'say' && x.kind !== 'you') : null;
  t.doing = t.st !== 'run' || !t.alive ? null : run ? (run.kind || 'run') : recent && recent.at && Date.now() - recent.at < DOING_MS ? recent.kind : 'think';
  // tocca al modello (l'ultima riga è un esito o un tuo messaggio) e non c'è uno strumento aperto: ragiona, scrive una
  // risposta o un file lungo, compatta la conversazione. Il trascritto tace finché il blocco non è finito: si dice in
  // ambra da quanto, e il rosso arriva solo dopo THINK_IDLE_MS
  const thinking = !run && !!(L && L.modelTurn);
  const limit = agentOpen && run ? AGENT_IDLE_MS : run ? RUN_IDLE_MS : thinking ? THINK_IDLE_MS : IDLE_MS;
  t.thinkMin = 0;
  if (t.st === 'run' && t.alive && lastAt) {
    const idle = Date.now() - lastAt;
    if (idle > limit) t.idleMin = Math.round(idle / 60000);
    else if (thinking && idle > IDLE_MS) { t.thinkMin = Math.round(idle / 60000); t.now = L_('Ragiona o scrive una risposta lunga da {0} min (succede con i compiti grandi): niente da fare, il terminale mostra che lavora', t.thinkMin); t.doing = 'think'; }
  }
  // Claude fermo per un motivo che si sa dire (il pannello mostra il motivo e il pulsante per uscirne, non il caricamento):
  // - notSent: le risposte sono partite dal pannello (status.answered) ma dopo Claude non ha scritto niente → riga ferma;
  // - waitsYou: il turno è finito (trascritto: end_turn) senza che lo stato dica «aspetto te» → ha scritto nel terminale.
  const answered = Number((t.status || {}).answered) || 0, now = Date.now();
  // turno finito ma con comandi o agenti in background ancora in corso (la suite completa, un revisore): Claude non
  // aspetta te, aspetta loro, e riparte da solo quando finiscono. Lo si dice, senza «tocca a te» né «ferma?».
  const bg = L && Array.isArray(L.bg) ? L.bg : [];
  // …a meno che Claude abbia chiuso il turno con una domanda per te, o che Claude Code dica che aspetta un tuo messaggio
  // (idle_prompt) con comandi partiti da molto: un comando finito senza la sua notifica nel trascritto resterebbe «in
  // corso» per sempre, e la domanda scritta nel terminale non arriverebbe mai al pannello.
  const asks = L && L.endTurn && /\?\s*$/.test(String(L.lastSayEnd || L.lastSay || '').replace(/[\s*_`»"')\]…]+$/g, ''));
  const hk = t.askHook, idleAfter = hk && hk.type === 'idle_prompt' && L && L.lastAt && hk.at >= L.lastAt - 1000;
  // attivo verificato: partito da poco, oppure il file dove Claude Code scrive la sua uscita è cambiato da poco
  const alive = x => (x.at && Date.now() - x.at <= BG_STALE_MS) || outFresh(x.out);
  const stale = bg.length && !bg.some(alive);
  // comandi senza prova di vita e nessuna attività nella conversazione da altrettanto: l'avviso di fine forse si è perso,
  // ma l'età non prova che siano finiti. Stato non verificabile (bgUnknown): né «al lavoro» per sempre, né un falso «tocca
  // a te». Se invece Claude Code dice che aspetta un tuo messaggio (idle_prompt), o Claude ha chiuso con una domanda, tocca a te.
  const quiet = L && L.lastAt && Date.now() - L.lastAt > BG_STALE_MS;
  const live = t.st === 'run' && t.alive && L && L.endTurn && bg.length;
  // idle_prompt con comandi partiti da molto vince anche se il loro file d'uscita si muove ancora (un server di sviluppo
  // che scrive log per ore): Claude ha finito il turno e Claude Code dice che aspetta te
  const old = bg.length && !bg.some(x => x.at && Date.now() - x.at <= BG_STALE_MS);
  t.bgWait = live && !asks && !(old && idleAfter) && !(stale && quiet) ? bg : null;
  t.bgUnknown = live && stale && !t.bgWait ? bg : null;
  if (t.bgWait) {
    const first = bg[0], min = first.at ? Math.floor((Date.now() - first.at) / 60000) : 0;
    t.now = bg.length > 1 ? L_('Aspetta {0} comandi in background; riparte da solo quando finiscono', bg.length) : min >= 1 ? L_('Aspetta un comando in background: {0} (da {1} min); riparte da solo quando finisce', first.text, min) : L_('Aspetta un comando in background: {0}; riparte da solo quando finisce', first.text);
    t.idleMin = 0; t.doing = first.kind || 'run';
  }
  // non verificabile e nessun altro motivo per cui tocca a te: lo si dice, senza rotella e senza «ferma da troppo»
  const unsure = t.bgUnknown && !asks && !idleAfter;
  if (unsure) {
    const min = Math.floor((Date.now() - (L.lastAt || Date.now())) / 60000);
    t.now = L_('Stato dei comandi in background non verificabile: nessun avviso di fine e nessuna attività da {0} min. Guarda il terminale.', min);
    t.idleMin = 0; t.doing = null;
  }
  // arrivato = un tuo messaggio preso da Claude Code dopo l'invio (sessions.js userAt), non un'attività qualunque: una
  // notifica automatica o il lavoro su un comando in background non dicono che la riga mandata è partita. Trascritto
  // illeggibile o assente: non si può verificare, vale l'ultima attività (meglio nessun avviso che uno falso).
  const readable = L && L.format !== 'unknown' && 'userAt' in L;
  const gotAt = readable ? (L.userAt || 0) : (lastAt || 0);
  t.notSent = !!(t.st === 'run' && t.alive && answered && gotAt < answered && now - answered > NOTSENT_MS);
  t.waitsYou = t.st === 'run' && t.alive && !t.notSent && !t.bgWait && !unsure && L && L.endTurn && L.lastAt && now - L.lastAt > ENDED_MS && (!answered || L.lastAt >= answered) && !(act && act.at > L.lastAt) ? String(L.lastSay || '') : null;
  t.ask = askOf(t, run, lastAt, now);
  // fermo e in attesa per un motivo preciso: hai detto «No» o premuto Esc (interrupted), errore dell'API o limite d'uso;
  // oppure l'aggancio Notification «idle_prompt» (Claude aspetta da un minuto) senza un altro motivo già detto
  const h = t.askHook;
  t.halt = t.st === 'run' && t.alive && !t.ask && L && L.halt && L.halt.at && (!answered || L.halt.at >= answered) && !(act && act.at > L.halt.at + 1000) ? L.halt
    : t.st === 'run' && t.alive && !t.ask && !t.notSent && !t.bgWait && (t.waitsYou === null || t.waitsYou === undefined) && h && h.type === 'idle_prompt' && h.at >= (lastAt || 0) - 1000 && (!answered || h.at >= answered) ? { kind: 'idle', at: h.at, text: String(h.message || '') }
    : null;
  if (t.halt) { t.idleMin = 0; t.now = t.halt.kind === 'interrupted' ? L_('Interrotto: aspetta che tu gli dica come continuare') : t.halt.kind === 'limit' ? L_('Fermo: limite d\'uso raggiunto') : t.halt.kind === 'error' ? L_('Fermo per un errore: {0}', t.halt.text) : L_('Aspetta un tuo messaggio'); }
  if (t.ask) t.idleMin = 0;
  if (t.ask) t.now = t.ask.kind === 'question' ? L_('Ti fa una domanda: rispondi qui nel pannello') : t.ask.kind === 'plan' ? L_('Aspetta il tuo via sul piano') : L_('Aspetta il tuo permesso: {0}', `${t.ask.verb || ''} ${t.ask.text || ''}`.trim());
  if (t.notSent || (t.waitsYou !== null && t.waitsYou !== undefined) || (t.st === 'you' && t.alive) || t.ask || t.halt) t.doing = 'wait';
  // un comando aperto da un po' senza segnale di richiesta: potrebbe essere un permesso chiesto da una sessione partita
  // prima dell'aggancio Notification. Il pannello lo dice e porta al terminale, senza premere tasti al buio.
  t.askMaybe = !t.ask && !!run && t.st === 'run' && t.alive && now - run.at > ASK_HINT_MS;
}
// Le stesse letture delle task per una bozza al lavoro (il primo passo del flusso): permesso o domanda nel terminale,
// fermo per Esc o un errore, comando o agente in background, ragionamento lungo, soglie larghe per i comandi lunghi.
// Gli agganci delle bozze scrivono nella loro cartella di lavoro (extension.js launchDraft).
function draftExtras(d, dir) {
  d.view = d.st;
  if (d.st !== 'run' || !d.alive || !d.live) return;
  const h = hookInfo(dir);
  const x = { st: 'run', alive: true, mode: 'draft', engine: d.engine || 'claude', todo: [], phase: [], status: d.status || {}, live: d.live, activity: h.activity, askHook: h.ask, preHook: h.pre || null, askDone: h.askDone, now: null };
  liveExtras(x);
  for (const k of ['idleMin', 'thinkMin', 'now', 'doing', 'running', 'ask', 'halt', 'bgWait', 'bgUnknown', 'notSent', 'waitsYou', 'askMaybe']) d[k] = x[k];
  d.view = viewOf(x);
}
// La sessione di confronto delle proposte, letta come una bozza: dal trascritto che il suo aggancio SessionStart ha
// indicato (mai «l'ultima sessione della cartella principale», dove ci sono anche le tue) e dalle sue richieste.
function compareLiveOf(mainWt, root) {
  let dir; try { dir = S.compareHooksDir(mainWt, root); } catch { return null; }
  const h = hookInfo(dir), s = h.session || {};
  const sid = /^[\w-]{8,80}$/.test(String(s.session_id || '')) ? s.session_id : null;
  if (!sid) return null;
  const d = { id: 'c', st: 'run', alive: true, engine: 'claude', status: {}, live: safeLive(mainWt, sid, s.transcript_path) };
  draftExtras(d, dir);
  return { view: d.view, ask: d.ask || null, halt: d.halt || null, idleMin: d.idleMin || 0, now: d.now || '' };
}
// Uno stato di visualizzazione unico, lo stesso per pannello, albero laterale, barra di stato e badge: oltre a st, dice
// se una task «al lavoro» in realtà aspetta te (domanda, permesso, fermo, messaggio non arrivato, turno finito), se è
// ferma da troppo (idle), se aspetta un comando in background (bg), se ragiona a lungo (think), se lavora in un'altra
// finestra (elsewhere).
function viewOf(t) {
  if (t.st !== 'run') return t.st;
  if (t.aliveElsewhere && !t.alive) return 'elsewhere';
  if (t.ask || t.halt || t.notSent || (t.waitsYou !== null && t.waitsYou !== undefined) || t.notStarted) return 'wait';
  // comandi in background di cui non si sa se sono finiti (nessun avviso, nessuna attività): né al lavoro né «tocca a te»
  if (t.bgUnknown && !t.bgWait) return 'unsure';
  if (t.idleMin) return 'idle';
  if (t.bgWait) return 'bg';
  if (t.thinkMin) return 'think';
  return 'run';
}
// Claude Code aspetta una tua scelta nel terminale:
// - question: lo strumento in corso è AskUserQuestion (domande a scelta), sempre in attesa finché non rispondi;
// - plan: ExitPlanMode, il piano da approvare;
// - perm: l'aggancio Notification è arrivato dopo l'inizio dello strumento in corso (un permesso, «Do you want to proceed?»).
// Sparisce quando lo strumento ha un esito, quando c'è attività più recente o quando hai risposto dal pannello.
// Claude Code (formato 2.1.35x) chiede il permesso per uno strumento che il pannello conosce dall'aggancio PreToolUse
// (pre.json): l'aggancio Notification di un permesso è arrivato poco dopo, e il trascritto non ha ancora niente di
// quello strumento (call-started, esito degli agganci, risultato: si scrivono solo dopo la risposta). Così la richiesta
// si mostra con il comando, e sparisce quando hai risposto, anche nel terminale, senza confrontare le ore di agganci
// che finiscono in ordine sparso (un altro strumento finito intanto non la nasconde più).
// Restituisce: undefined (non si sa: valgono le regole di prima), null (nessuna richiesta), oppure la richiesta.
const PRE_ASK_MS = 60000;
function pendingAsk(t) {
  const h = t.askHook, L = t.live, pres = Array.isArray(t.preHook) ? t.preHook : [];
  if (t.engine === 'codex' || !pres.length || !h || !h.at || !L || L.format === 'unknown' || !L.callStarted || !Array.isArray(L.began)) return undefined;
  const perm = h.type === 'permission_prompt' || (!h.type && /permission/i.test(String(h.message || '')));
  if (!perm) return undefined;
  // lo strumento della richiesta: l'ultimo annotato prima della notifica, entro un minuto (il classificatore della
  // modalità auto può metterci qualche secondo). Quelli annotati dopo (un agente in background) non contano.
  // Uno strumento già finito (ha un esito: riuscito, fallito o rifiutato) non aspetta niente: il suo file può restare se
  // l'aggancio di fine non è scattato, e non deve decidere di una richiesta che è per un altro strumento.
  const ended = Array.isArray(L.ended) ? L.ended : [];
  const open = pres.filter(x => x.at <= h.at + 1000 && h.at - x.at <= PRE_ASK_MS && !ended.includes(x.id)).sort((a, b) => b.at - a.at);
  if (!open.length) return undefined;
  if (L.endTurn) return null;
  // in attesa = senza righe nel trascritto. Tutti partiti: la richiesta è per uno strumento non annotato (un Read fuori
  // dalla cartella) o ha già avuto risposta; decidono le regole di prima (nel formato nuovo: una riga del trascritto più
  // recente della notifica, come il «call-started» dello strumento approvato)
  const waiting = open.filter(x => !L.began.includes(x.id));
  const p = waiting[0];
  if (!p) return undefined;
  // «Sì» solo se il comando è certamente quello che il terminale chiede: un solo strumento in attesa, della sessione
  // principale, e nessun agente al lavoro (delegato o in background), i cui strumenti non stanno in questo trascritto
  const agents = (L.openAgents || 0) > 0 || (Array.isArray(L.bg) && L.bg.some(b => b && b.kind === 'agent'));
  const blind = agents || p.agent || waiting.length > 1;
  return { kind: 'perm', at: h.at, message: String(h.message || ''), verb: p.verb, text: p.text, cmd: p.cmd, tool: p.tool, file: p.file, id: p.id, ...(blind ? { blind: true } : {}) };
}
// Domande a scelta (AskUserQuestion) e piano da approvare (ExitPlanMode) annotati dall'aggancio PreToolUse, che scatta
// prima del dialogo: si vedono anche se Claude Code scrive la chiamata nel trascritto solo dopo la risposta. Il riquadro
// resta finché lo strumento non ha righe nel trascritto (risposta data, anche nel terminale) o il suo file non è tolto
// dall'aggancio di fine strumento.
function pendingDialog(t) {
  const L = t.live, pres = Array.isArray(t.preHook) ? t.preHook : [];
  if (t.engine === 'codex' || !L || L.format === 'unknown' || !Array.isArray(L.began)) return null;
  const ended = Array.isArray(L.ended) ? L.ended : [];
  const p = pres.filter(x => (x.tool === 'AskUserQuestion' && Array.isArray(x.questions) && x.questions.length) || (x.tool === 'ExitPlanMode' && x.plan !== undefined))
    .filter(x => !L.began.includes(x.id) && !ended.includes(x.id)).sort((a, b) => b.at - a.at)[0];
  if (!p) return null;
  return p.tool === 'AskUserQuestion' ? { kind: 'question', at: p.at, questions: p.questions, id: p.id } : { kind: 'plan', at: p.at, plan: p.plan || '', id: p.id };
}
const BG_STALE_MS = 20 * 60 * 1000;
// il file d'uscita di un comando in background cambiato negli ultimi BG_STALE_MS: il comando scrive, quindi è vivo.
// Un file che manca o non si legge non prova niente (né vivo né finito).
function outFresh(file) {
  if (!file || typeof file !== 'string') return false;
  try { return Date.now() - fs.statSync(file).mtimeMs <= BG_STALE_MS; } catch { return false; }
}
function askOf(t, run, lastAt, now) {
  if (t.st === 'done' || !t.alive) return null;
  const dlg = pendingDialog(t);
  if (dlg) { const s = seen(t, dlg.at, now); return s ? { ...dlg, ...s } : null; }
  const pa = pendingAsk(t);
  if (pa !== undefined) { if (!pa) return null; const s = seen(t, pa.at, now); return s ? { ...pa, ...s } : null; }
  // Claude Code 2.1.35x scrive la chiamata nel trascritto solo dopo il permesso: mentre lo chiede non c'è uno strumento
  // aperto, solo l'aggancio Notification più recente di ogni attività. Il comando allora si vede solo nel terminale:
  // il riquadro c'è, ma senza «Sì» (non si approva dal pannello quello che il pannello non mostra).
  if (!run) {
    const h = t.askHook;
    // solo un permesso (o una domanda di un server MCP), strettamente dopo ogni attività: l'ora dell'aggancio è quella
    // in cui ha finito (su Windows PowerShell parte dopo un secondo o più), e un permesso dato subito nel terminale
    // con il comando già finito non deve tornare come richiesta. Turno finito: Claude non sta chiedendo un permesso.
    const perm = h && (h.type === 'permission_prompt' || h.type === 'elicitation_dialog' || (!h.type && /permission/i.test(String(h.message || ''))));
    // formato nuovo: solo il trascritto dice che la richiesta ha avuto risposta; l'aggancio di attività no (finisce in
    // ordine sparso: un comando parallelo o un agente in background che lavora intanto la nasconderebbero)
    const after = t.live && t.live.callStarted && t.live.lastAt ? t.live.lastAt : lastAt;
    if (t.engine === 'codex' || !perm || !h.at || h.at <= (after || 0) || (t.live && t.live.endTurn)) return null;
    const s = seen(t, h.at, now);
    return s ? { kind: 'perm', at: h.at, message: String(h.message || ''), verb: '', text: '', cmd: '', tool: '', blind: true, ...s } : null;
  }
  let o = null;
  if (run.tool === 'AskUserQuestion' && Array.isArray(run.questions) && run.questions.length) o = { kind: 'question', at: run.at, questions: run.questions };
  else if (run.tool === 'ExitPlanMode') o = { kind: 'plan', at: run.at, plan: run.plan || '' };
  else if (t.engine === 'codex') {
    // Codex scrive la richiesta di permesso elevato nella chiamata stessa (sandbox_permissions require_escalated): aspetta
    // la tua approvazione, salvo che la politica sia «never» (nessuna domanda)
    const pol = String((t.live && t.live.approval) || '');
    if (run.escalated && pol !== 'never' && now - run.at > 3000) o = { kind: 'perm', at: run.at, message: run.justification || '', verb: run.verb, text: run.text, cmd: run.cmd || '', tool: run.tool || '' };
  } else {
    const h = t.askHook;
    // formato nuovo: lo strumento aperto è già approvato, una richiesta per un altro arriva dopo ogni attività (stretto,
    // come senza strumento aperto: un permesso dato subito non torna come richiesta mentre il comando gira)
    const fresh = t.live && t.live.callStarted ? h && h.at > (t.live.lastAt || lastAt || 0) : h && h.at >= (lastAt || 0) - 1000;
    if (h && h.at && fresh && h.at >= run.at - 1000 && h.type !== 'idle_prompt' && h.type !== 'auth_success')
      // chiesto da un agente delegato (lo strumento in corso è la delega), oppure da una sessione che scrive la chiamata
      // solo dopo il permesso (riga «call-started», Claude Code 2.1.35x: lo strumento aperto è già approvato, la
      // richiesta è per un altro non ancora scritto): il comando non si conosce, niente «Sì» dal pannello
      o = run.kind === 'agent' || (t.live && t.live.callStarted) ? { kind: 'perm', at: h.at, message: String(h.message || ''), verb: '', text: '', cmd: '', tool: '', blind: true } : { kind: 'perm', at: h.at, message: h.message, verb: run.verb, text: run.text, cmd: run.cmd || '', tool: run.tool || '' };
  }
  if (!o) return null;
  const s = seen(t, o.at, now);
  return s ? { ...o, ...s } : null;
}
// risposto dal pannello: il riquadro sparisce per ASK_SENT_MS; se poi la richiesta è ancora lì, torna con l'avviso
// che i tasti non sono arrivati (retry) e il pulsante per il terminale
function seen(t, at, now) {
  const done = Number(t.askDone) || 0;
  return done >= at ? (now - done < ASK_SENT_MS ? null : { retry: true }) : {};
}

// ---------- file in comune ----------
function overlaps(tasks) {
  const act = tasks.filter(t => t.st !== 'merged');
  const res = [];
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j];
    const fa = new Map(a.files.map(f => [f.file, f])), common = [];
    if ((a.altOf || a.id) === (b.altOf || b.id)) continue; // proposte della stessa richiesta: è normale
    for (const f of b.files) if (fa.has(f.file)) common.push({ file: f.file, planned: fa.get(f.file).planned || f.planned });
    if (common.length) res.push({ kind: 'overlap', a: a.id, b: b.id, files: common.map(c => c.file), real: common.filter(c => !c.planned).map(c => c.file), planned: common.every(c => c.planned) });
  }
  for (const t of tasks) if (t.waitingFor && tasks.some(x => x.id === t.waitingFor)) res.push({ kind: 'dep', a: t.waitingFor, b: t.id });
  return res;
}

// ---------- ordine di unione e simulazione ----------
function mergeOrder(tasks) {
  const rank = { done: 0, try: 1, review: 2, code: 3, plan: 4 };
  const act = tasks.filter(t => t.st !== 'merged' && !t.altState); // le proposte si scelgono a mano
  const score = t => (t.st === 'done' ? 0 : 1 + (4 - t.at)) * 10 + (t.st === 'block' ? 50 : 0);
  const sorted = [...act].sort((a, b) => score(a) - score(b) || a.created - b.created);
  // le dipendenze prima di chi le aspetta
  const out = [], seen = new Set();
  const visit = t => { if (seen.has(t.id)) return; seen.add(t.id); const d = t.waitingFor && act.find(x => x.id === t.waitingFor); if (d) visit(d); out.push(t); };
  sorted.forEach(visit);
  void rank;
  return out;
}

// «Unisci tutte»: fra le task da unire (in ordine), le correttive che non si possono ancora unire perché una task
// d'origine non è unita e non viene unita prima nella stessa sequenza (o è eliminata, o annullata). Restituisce
// { go, waits: [{ t, on: [titoli] }] }. Stessa regola nel pannello (media/panel/flow.js, readyN).
function skipWaiting(list) {
  const ahead = new Set(), go = [], waits = [];
  for (const t of list) {
    const on = (t.mergeAfterPending || []).filter(s => !(s.state === 'open' && ahead.has(s.id)));
    if (on.length) { waits.push({ t, on: on.map(s => s.title) }); continue; }
    go.push(t); ahead.add(t.id);
  }
  return { go, waits };
}

// Snapshot del worktree (commit + modifiche non committate) in un commit temporaneo, senza toccare l'indice vero.
async function snapshotCommit(t) {
  const os = require('os');
  const idx = path.join(os.tmpdir(), `maat-studio-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const env = { ...process.env, GIT_INDEX_FILE: idx };
  const run = (args) => new Promise((res, rej) => require('child_process').execFile('git', args, { cwd: t.worktree, env, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(se || e.message)) : res(so.trim())));
  try {
    await run(['read-tree', 'HEAD']);
    await G.addAll(t.worktree, [], { GIT_INDEX_FILE: idx }); // un repository annidato vuoto non ferma l'istantanea
    const tree = await run(['write-tree']);
    const headTree = await run(['rev-parse', 'HEAD^{tree}']);
    if (tree === headTree) return run(['rev-parse', 'HEAD']);
    return await run(['commit-tree', tree, '-p', 'HEAD', '-m', 'maat-studio: istantanea']);
  } finally { try { fs.unlinkSync(idx); } catch { /* già tolto */ } }
}

async function simulate(repo, base, ordered) {
  // un punto di arrivo per ramo: le task che si uniscono nello stesso ramo si simulano in fila
  const heads = new Map();
  const results = {};
  for (const t of ordered) {
    const b = t.base || base;
    if (!heads.has(b)) heads.set(b, await G.revParse(repo, b).catch(() => null));
    let cur = heads.get(b);
    if (!cur) { results[t.id] = { kind: 'err', text: L('Il ramo «{0}» non esiste più', b) }; continue; }
    if (t.st === 'block') { results[t.id] = { kind: 'wait', text: L('Partirà dopo «{0}»', t.waitingForTitle) }; continue; }
    if (!t.files.some(f => !f.planned)) { results[t.id] = { kind: 'none', text: L('Ancora nessuna modifica') }; continue; }
    try {
      const snap = await snapshotCommit(t);
      const sim = await G.simulateMerge(repo, cur, snap);
      if (sim.clean) {
        cur = await G.tempCommit(repo, sim.tree, [cur, snap]);
        heads.set(b, cur);
        results[t.id] = { kind: 'ok', text: t.st === 'done' ? L('Unione pulita') : L('Per ora unione pulita') };
      } else {
        results[t.id] = { kind: 'ko', text: L('Conflitto'), files: sim.conflicts };
      }
    } catch (e) { results[t.id] = { kind: 'err', text: L('Simulazione non riuscita: {0}', e.message.split('\n')[0]) }; }
  }
  return results;
}

// ---------- percentuale di completamento ----------
// Peso delle fasi: piano 15, codice e test 45, revisione 20, prova reale 15, registro 5.
const PHASE_START = [0, 15, 60, 80, 95], PHASE_WEIGHT = [15, 45, 20, 15, 5];
// File cambiati che il piano non prevedeva. Una voce del piano che finisce con «/» vale per tutta la cartella.
// Senza piano (nessun elenco di file nello stato) non si dice niente.
function outOfPlan(files, planned) {
  const plan = (Array.isArray(planned) ? planned : []).filter(p => typeof p === 'string' && p.trim()).map(p => p.trim().replace(/\\/g, '/').replace(/^\.\//, ''));
  if (!plan.length) return [];
  const inPlan = f => plan.some(p => p === f || (p.endsWith('/') && f.startsWith(p)));
  return files.filter(f => !f.planned && !f.file.startsWith('.maat/') && !inPlan(f.file.replace(/\\/g, '/'))).map(f => f.file);
}

// Il piano della task: quello dello stato o, se manca, quello del trascritto (TodoWrite), già in t.todo.
function planOf(t) {
  const s = t.status || {};
  const src = Array.isArray(t.todo) && t.todo.length ? t.todo : Array.isArray(s.todo) ? s.todo : [];
  return src.filter(x => x && typeof x === 'object');
}

function percent(t) {
  if (t.st === 'merged' || t.st === 'done') return 100;
  if (t.st === 'block') return 0;
  const at = Math.max(0, Math.min(4, t.at || 0)), s = t.status || {};
  let inner = t.st === 'run' ? 0.25 : 0.5;
  const todo = planOf(t);
  // nativa: niente fasi vere, conta solo il piano (senza piano il numero è una stima, vedi progressOf)
  if (t.mode === 'free' && todo.length) return Math.min(99, Math.round(100 * todo.filter(x => x.done).length / todo.length));
  if (at === 1 && todo.length) inner = todo.filter(x => x.done).length / todo.length;
  let v = PHASE_START[at] + PHASE_WEIGHT[at] * inner;
  if (typeof s.progress === 'number' && isFinite(s.progress)) v = Math.max(PHASE_START[at], Math.min(PHASE_START[at] + PHASE_WEIGHT[at], s.progress));
  return Math.round(Math.max(0, Math.min(99, v)));
}

// Da dove viene il numero. Osservato: unita/fatta, piano (voci spuntate), valore scritto da Maat. Stimato: dalla fase.
// Nativa senza piano: nessuna percentuale (pct null), il pannello mostra l'ultima attività.
const PHASE_LABEL = () => [L('Piano'), L('Codice e test'), L('Revisione'), L('Prova reale'), L('Fatta')];
function progressOf(t) {
  const pct = typeof t.percent === 'number' ? t.percent : percent(t);
  if (t.st === 'merged' || t.st === 'done') return { pct: 100, basis: 'final', estimated: false, label: L('Fatta') };
  if (t.st === 'block') return { pct: 0, basis: 'blocked', estimated: false, label: L('In attesa di un\'altra task') };
  const plan = planOf(t), done = plan.filter(x => x.done).length, total = plan.length;
  const at = Math.max(0, Math.min(4, t.at || 0)), s = t.status || {};
  if (t.mode === 'free') {
    if (total) return { pct, basis: 'plan', estimated: false, done, total, label: L('{0} di {1} passi del piano', done, total) };
    return { pct: null, basis: 'activity', estimated: true, label: L('Nessun piano: nessuna percentuale') };
  }
  if (typeof s.progress === 'number' && isFinite(s.progress)) return { pct, basis: 'declared', estimated: false, label: L('Valore scritto da Maat, fase {0}', PHASE_LABEL()[at]) };
  if (at === 1 && total) return { pct, basis: 'plan', estimated: false, done, total, label: L('{0} di {1} passi del piano', done, total) };
  return { pct, basis: 'phase', estimated: true, label: L('Stima dalla fase {0}', PHASE_LABEL()[at]) };
}

// La media dell'avanzamento, la stessa per il progetto, la pagina dei progetti e la barra di stato: le task attive
// (non ancora unite) con una percentuale misurabile. Le native senza piano (pct null) non entrano nella media.
function projectPercent(tasks) {
  const known = (tasks || []).filter(t => t && t.st !== 'merged')
    .map(t => (t.progress ? t.progress.pct : t.percent))
    .filter(v => typeof v === 'number' && isFinite(v));
  if (!known.length) return null;
  return Math.round(known.reduce((n, v) => n + v, 0) / known.length);
}

// Tempo passato in ogni fase, dalla cronologia degli stati.
function phaseTimes(events, now = Date.now()) {
  const out = [0, 0, 0, 0, 0];
  const st = events.filter(e => e.type === 'status' && STEPS.includes(e.step));
  for (let i = 0; i < st.length; i++) {
    const end = i + 1 < st.length ? st[i + 1].at : now;
    if (st[i].state === 'running' || st[i].state === 'waiting') out[STEPS.indexOf(st[i].step)] += Math.max(0, end - st[i].at);
  }
  return out;
}

const list = (x, f) => Array.isArray(x) ? x.filter(f) : [];

// Quando la task ha finito (per la durata nel confronto dei tentativi): l'ultimo stato «fatta» della cronologia, o
// l'unione; null se lavora ancora o non si sa.
function doneAt(t) {
  if (t.st !== 'done' && t.st !== 'merged') return null;
  const d = (t.events || []).filter(e => e.type === 'status' && (e.state === 'done' || e.step === 'done')).pop();
  return d ? d.at : t.mergedAt || null;
}

// ---------- il ramo in cui si unisce una task ----------
// Le stesse regole per il pannello (collectProject) e per la verifica dell'unione automatica (destinationNowSync,
// MAAT-02): il ramo da cui la task è partita (r.base) se è fra i rami locali come li scrive git (i nomi brevi di
// for-each-ref), o quello della task d'origine, o il ramo principale.
const LOCALS_ARGS = ['for-each-ref', '--format=%(refname:short)', 'refs/heads'];
const localBranches = stdout => new Set(String(stdout || '').split(/\r?\n/).filter(Boolean));
function destinationOf(reg, r, locals, base, seen = new Set()) {
  if (r.base && locals.has(r.base)) return r.base;
  if (r.startedFrom && !seen.has(r.id)) { seen.add(r.id); const f = reg.tasks.find(x => x.id === r.startedFrom); if (f) return destinationOf(reg, f, locals, base, seen); }
  return base;
}
// In modo sincrono (git con execFileSync, risposta breve), con il registro e le impostazioni già letti: null se git non
// risponde (0.19.6: allora l'unione automatica non si fa e si riprova più tardi, extension.js gitMute).
function destinationNowSync(repo, reg, r, settings) {
  try {
    const base = G.mainBranchSync(repo, settings);
    const l = G.gitSync(repo, LOCALS_ARGS);
    if (l.code !== 0) return null;
    return destinationOf(reg, r, localBranches(l.stdout), base);
  } catch { return null; }
}

// ---------- raccolta completa di un progetto ----------
// deep: ricalcola anche righe cambiate e commit (più lenti); altrimenti li riprende da prev.
async function collectProject(repo, { alive = new Set(), simulateMerges = true, deep = simulateMerges, prev = null } = {}) {
  const base = await G.mainBranch(repo);
  const reg = await loadRegistry(repo);
  const wts = await G.worktrees(repo);
  const mainWt = wts[0] ? wts[0].path : repo;
  const byPath = new Map(wts.map(w => [path.normalize(w.path).toLowerCase(), w]));
  const events = await S.readEvents(repo);
  const settings = await S.loadSettings(repo);
  const suites = S.testSuites(settings, S.detectTestCommand(mainWt));
  const prevTask = id => prev && prev.tasks ? prev.tasks.find(x => x.id === id) : null;
  const tasks = [], lost = [];
  // il ramo di ogni task: quello da cui è partita (r.base), o quello della task d'origine, o il ramo principale
  const locals = localBranches(await G.out(repo, LOCALS_ARGS).catch(() => ''));
  const baseOf = r => destinationOf(reg, r, locals, base);
  for (const r of reg.tasks) {
    const tbase = r.merged && r.mergedInto ? r.mergedInto : baseOf(r);
    const wt = r.worktree && byPath.get(path.normalize(r.worktree).toLowerCase());
    const status = wt ? readStatus(r.worktree) : null;
    // Task della 0.1 senza elenco: valgono come già presenti i registri tracciati da git nel ramo principale.
    const skip = wt ? (r.preRecords || (await G.out(r.worktree, ['ls-tree', '--name-only', tbase, '.maat/']).catch(() => '')).split(/\r?\n/).map(x => x.replace(/^\.maat\//, '')).filter(Boolean)) : [];
    // riaperta dopo «Fatta» (extension.js backToWork): conta solo un registro scritto dopo
    const record = wt && r.created ? findRecord(r.worktree, Math.max(r.created, Number((status || {}).reopened) || 0), skip) : null;
    const waitingFor = r.waitingFor && (r.startError || reg.tasks.find(x => x.id === r.waitingFor && !x.merged)) ? r.waitingFor : null;
    // cartella cancellata a mano (git l'ha già potata, o la elenca ancora ma non c'è): non una task «viva» con un
    // «Riprendi» che fallirebbe, ma una voce con le sue uscite (pannello: lostBox)
    if (!r.merged && !waitingFor && (!wt || !fs.existsSync(r.worktree))) { lost.push({ id: r.id, title: r.title || r.id, branch: r.branch, worktree: r.worktree, hasBranch: !!(r.branch && locals.has(r.branch)) }); continue; }
    // l'agente lavora in un'altra finestra di VS Code (il suo segno, di un processo vivo): non è «chiusa», e «Riprendi»
    // da qui aprirebbe una seconda sessione sulla stessa cartella
    const elsewhere = !!(wt && !r.merged && !alive.has(r.id) && await require('./checkpoints').agentElsewhere(r.worktree, r.id));
    const d = derivePhases({ status, record, alive: alive.has(r.id) || elsewhere, waitingFor, merged: r.merged });
    let files = [];
    if (wt) {
      try { files = (await G.changedFiles(r.worktree, tbase)).map(f => ({ ...f, planned: false })); } catch { files = []; }
    }
    const pt = prevTask(r.id);
    let stats = null, commits = [];
    if (wt && (deep || !pt || pt.filesKey !== files.map(f => f.status + f.file).join('|'))) {
      try { stats = await G.lineStats(r.worktree, tbase, files.filter(f => f.uncommitted && f.status === 'A').map(f => f.file)); } catch { stats = null; }
      try { commits = await G.commits(r.worktree, tbase); } catch { commits = []; }
    } else if (pt) {
      stats = new Map(pt.files.filter(f => !f.planned).map(f => [f.file, { add: f.add, del: f.del }]));
      commits = pt.commits || [];
    }
    const filesKey = files.map(f => f.status + f.file).join('|');
    if (stats) for (const f of files) { const x = stats.get(f.file); if (x) { f.add = x.add; f.del = x.del; } }
    for (const p of (status && Array.isArray(status.files) ? status.files : [])) {
      if (typeof p === 'string' && !files.some(f => f.file === p)) files.push({ status: 'P', file: p, planned: true });
    }
    let spec = null;
    // senza la nota per l'agente su come fare le domande (lib/questions.js): nel pannello si mostra la specifica
    if (wt) { try { spec = require('./questions').stripNote(fs.readFileSync(path.join(r.worktree, '.maat', 'studio', 'spec.md'), 'utf8')); } catch { /* richiesta breve */ } }
    const s = status || {};
    const t = {
      id: r.id, title: r.title, request: r.request, branch: r.branch, worktree: r.worktree, created: r.created, sessionTracked: !!r.sessionTracked, mode: r.mode, depth: r.depth || null,
      hasSpec: !!r.hasSpec, altOf: r.altOf || null, pair: !!r.pair, draftId: r.draftId || null, startedFrom: r.startedFrom || null, mergedAt: r.mergedAt || null, mergeCommit: r.mergeCommit || null, engine: r.engine || null, stopAt: ['done', 'merge', 'dev', 'prod'].includes(r.stopAt) ? r.stopAt : 'dev', issue: r.issue || null, reverted: !!r.reverted, revertedAt: r.revertedAt || null,
      // statusAt (ciclo 4): l'ora dell'ultimo stato, per il pannello (status.mtime non arriva al pannello)
      statusAt: status ? (Date.parse(status.updated) || Number(status.mtime) || 0) : 0,
      base: tbase, status, record, alive: alive.has(r.id), aliveElsewhere: elsewhere, waitingFor, files, filesKey, commits, spec,
      behind: wt && !r.merged ? await G.behindCount(r.worktree, tbase).catch(() => 0) : 0, // «Aggiorna dal main» (lib/update-base.js)
      lastUpdate: r.lastUpdate || null,
      preview: s.preview || r.preview || null, delicate: s.delicate || null,
      now: typeof s.now === 'string' ? s.now : null,
      todo: list(s.todo, x => x && typeof x === 'object' && x.text).map(x => ({ text: String(x.text), done: !!x.done })),
      tests: s.tests && typeof s.tests === 'object' ? { passed: Number.isFinite(s.tests.passed) ? s.tests.passed : null, failed: Number.isFinite(s.tests.failed) ? s.tests.failed : null, note: s.tests.note ? String(s.tests.note) : '' } : null,
      summary: typeof s.summary === 'string' ? s.summary : null,
      questions: S.questionsOf(status),
      testRuns: await S.testRuns(repo, r.id),
      // il ciclo test → correzione → test (extension.js finishTests): giri fatti e test falliti dell'ultimo giro
      testFix: (() => { if (!wt || r.merged) return null; const j = S.readJson(path.join(r.worktree, '.maat', 'studio', 'test-fix.json'), null); return j && typeof j === 'object' && Number(j.n) > 0 ? { n: Number(j.n), at: Number(j.at) || 0, ok: !!j.ok, stopped: typeof j.stopped === 'string' ? j.stopped : null, names: Array.isArray(j.names) ? j.names.slice(0, 8).map(String) : [] } : null; })(),
      ...(() => { const h = wt && !r.merged ? hookInfo(r.worktree) : { session: null, activity: null }; return { activity: h.activity, askHook: h.ask || null, preHook: h.pre || null, askDone: h.askDone || null, sessionId: r.sessionId || (wt && !r.merged && h.session && /^[\w-]{8,80}$/.test(String(h.session.session_id || '')) ? h.session.session_id : null), live: wt && !r.merged ? safeLive(r.worktree, r.sessionId || null, h.session && h.session.transcript_path) : null }; })(),
      ...(() => { if (r.engine !== 'codex' || !wt || r.merged) return {}; const lv = codexLive(r.worktree); return { live: lv, sessionId: lv && lv.id ? lv.id : null }; })(),
      ...d,
    };
    // l'esito dei test vale per il codice provato: se la cartella è cambiata dopo, decade (per ogni suite)
    const frozen = !!r.merged || !wt;
    const sv = await taskTestState(r.worktree, suites, t.testRuns, frozen);
    t.testState = sv.state; t.lastTest = sv.last; t.suites = sv.suites;
    // di chi sono i test rossi (lib/attribution.js, scritto da extension.js): vale solo per il codice provato (o uno
    // equivalente, che differisce per i soli artefatti dei test), per le suite di adesso e per il ramo di unione di adesso
    t.testVerdict = (() => {
      if (!wt || r.merged || !sv.current) return null;
      const v = S.readJson(path.join(r.worktree, '.maat', 'studio', 'test-verdict.json'), null);
      if (!v || typeof v !== 'object' || !['preexisting', 'new', 'uncertain'].includes(v.kind)) return null;
      if (!(v.tree === sv.current || (sv.equiv && sv.equiv.has(v.tree))) || v.config !== S.suitesKey(S.requiredSuites(suites)) || v.into !== tbase) return null;
      const req = S.requiredSuites(suites);
      if (!verdictRunsMatch(v, req, req.map(s => (t.testRuns || []).filter(x => (x.suite || S.DEFAULT_SUITE) === s.name && !x.targeted).slice(-1)[0]))) return null;
      return { kind: v.kind, into: v.into, baseSha: typeof v.baseSha === 'string' ? v.baseSha : null, fresh: Array.isArray(v.fresh) ? v.fresh.slice(0, 8).map(String) : [], at: Number(v.at) || 0 };
    })();
    // i nomi dei test falliti, per dirli nel riquadro della task (non solo «rossi»)
    if (t.lastTest && !t.lastTest.ok && !t.lastTest.failedNames) t.lastTest = { ...t.lastTest, failedNames: FX.failedTestNames(t.lastTest.tail) };
    liveExtras(t);
    t.recordText = null;
    if (record) { try { t.recordText = fs.readFileSync(record, 'utf8').slice(0, 30000); } catch { /* sparito */ } }
    t.waitingForTitle = waitingFor ? (reg.tasks.find(x => x.id === waitingFor) || {}).title : null;
    // correttive (actions.mergeCheck): le task d'origine non ancora unite. state: open (da unire), gone (eliminata), reverted
    t.mergeAfterPending = (Array.isArray(r.mergeAfter) ? r.mergeAfter : []).map(a => { const s = reg.tasks.find(x => x.id === a.id); return !s ? { id: a.id, title: a.title || a.id, state: 'gone' } : !s.merged ? { id: s.id, title: s.title, state: 'open' } : s.reverted ? { id: s.id, title: s.title, state: 'reverted' } : null; }).filter(Boolean);
    t.startError = r.startError || null;
    t.state = stateText(t);
    t.percent = percent(t);
    t.progress = progressOf(t);
    t.view = viewOf(t);
    t.events = events.filter(e => e.task === r.id).slice(-60);
    t.phaseTimes = phaseTimes(t.events);
    // il giro «test rossi → correzione nella stessa task → test» (extension.js fixInTask): quante volte è tornata al codice
    t.fixRounds = t.events.filter(e => e.type === 'fix').length;
    // test finali saltati per scelta (pulsante «Salta i test»): il Flusso prende la via diretta verso l'unione
    t.testSkip = !!(wt && !r.merged && fs.existsSync(path.join(r.worktree, '.maat', 'studio', 'skip-tests.json')));
    t.doneAt = doneAt(t);
    t.outOfPlan = outOfPlan(files, s.files);
    t.adds = files.reduce((n, f) => n + (f.add || 0), 0);
    t.dels = files.reduce((n, f) => n + (f.del || 0), 0);
    tasks.push(t);
  }
  const drafts = [];
  for (const dr of await S.listDrafts(repo)) {
    const key = 'd:' + dr.id;
    const ds = S.draftState(mainWt, dr, alive.has(key));
    if (ds.st === 'task' && !tasks.some(t => t.id === dr.taskId)) continue; // la task nata dalla bozza è stata tolta
    const s = ds.status || {};
    drafts.push({
      ...dr, st: ds.st, status: ds.status, spec: ds.spec, dir: ds.dir, alive: alive.has(key),
      questions: S.questionsOf(ds.status),
      ideas: list(s.ideas, x => x && typeof x === 'object' && x.title).map(x => ({ title: String(x.title), detail: String(x.detail || ''), pros: String(x.pros || ''), cons: String(x.cons || ''), recommended: !!x.recommended })),
      suggestions: list(s.suggestions, x => x && (typeof x === 'string' || x.text)).map(x => typeof x === 'string' ? { kind: 'idea', text: x } : { kind: String(x.kind || 'idea'), text: String(x.text) }),
      note: typeof s.note === 'string' ? s.note : null,
      events: events.filter(e => e.draft === dr.id).slice(-40),
      // Solo con l'id: nella cartella principale ci sono anche le sessioni dell'utente.
      // (il motore prima dell'id: anche le bozze di Codex hanno un sessionId, che non è un trascritto di Claude)
      live: dr.engine !== 'codex' && dr.sessionId && ds.st !== 'task' ? safeLive(mainWt, dr.sessionId)
        // Codex: la sessione della cartella principale che nomina il brief della bozza
        : dr.engine === 'codex' && ds.st !== 'task' ? (() => { try { return CX.read(mainWt, { contains: `drafts/${dr.id}/brief.md`, store: path.join(S.draftWorkDir(mainWt, dr.id), 'codex-session.json') }); } catch { return null; } })() : null,
    });
    draftExtras(drafts[drafts.length - 1], ds.dir);
  }
  // Proposte della stessa richiesta: ognuna conosce le altre (anche quelle unite).
  const compares = new Map();
  for (const t of tasks) {
    const root = t.altOf || t.id;
    if (!compares.has(root)) compares.set(root, tasks.some(x => x !== t && (x.altOf || x.id) === root) ? S.readCompare(mainWt, root) : null);
    t.compare = compares.get(root);
    t.comparing = alive.has('c:' + root);
    t.compareLive = t.comparing ? compareLiveOf(mainWt, root) : null;
    const sib = tasks.filter(x => x !== t && (x.altOf || x.id) === root);
    t.alts = sib.map(x => x.id);
    const won = sib.find(x => x.st === 'merged');
    // da scegliere: fuori dall'ordine di unione finché non ne tieni una; superata: un'altra è stata unita
    t.altState = t.st === 'merged' || !sib.length ? null : won ? 'superseded' : 'choose';
    t.supersededBy = won ? won.title.replace(/ · proposta \d+$/, '') + (won.altOf ? (won.title.match(/ · proposta \d+$/) || [''])[0] : ' · proposta 1') : null;
    // la prima, accanto alle altre, si chiama anche lei «proposta 1»: nomi coerenti in tutte le viste
    if (sib.length && !t.altOf && !/ · proposta \d+$/.test(t.title)) t.title += ' · proposta 1';
    if (t.altState === 'choose' && t.st === 'done') t.state = L('Fatta · una di {0} proposte, da scegliere', sib.length + 1);
    if (t.altState === 'superseded') t.state = L('Superata: è stata unita «{0}»', t.supersededBy);
  }
  const links = overlaps(tasks);
  const ordered = mergeOrder(tasks);
  const sim = simulateMerges ? await simulate(repo, base, ordered) : {};
  // il comando «principale» (il primo che decide), per chi controlla solo se i test ci sono
  const testCommand = (S.requiredSuites(suites)[0] || suites.find(x => x.enabled) || {}).command || null;
  const combined = await combinedOf(repo, base, ordered.filter(t => (t.base || base) === base), S.requiredSuites(suites)); // la prova insieme: le task che vanno nel ramo principale
  const sync = await G.syncState(mainWt).catch(() => null);
  // Pubblicazione dopo l'unione: i comandi scelti dall'utente per DEV e produzione (impostazioni del progetto) e
  // l'ultima pubblicazione di ciascuno (deploy.json: commit, ora, esito). Una task unita è «in DEV» se il suo commit
  // d'unione è nella storia del commit pubblicato.
  const dset = settings.deploy && typeof settings.deploy === 'object' ? settings.deploy : {};
  const deploy = { dev: typeof dset.dev === 'string' ? dset.dev : '', prod: typeof dset.prod === 'string' ? dset.prod : '' };
  // l'indirizzo di ciascun ambiente (facoltativo): «Apri DEV» dopo la pubblicazione e nella barra
  const uset = settings.deployUrl && typeof settings.deployUrl === 'object' ? settings.deployUrl : {};
  const deployUrl = Object.fromEntries(['dev', 'prod'].map(e => [e, typeof uset[e] === 'string' && /^https?:\/\/\S+$/.test(uset[e]) ? uset[e] : '']));
  // i comandi riconosciuti dai file del progetto (lib/deploy-detect.js), da proporre finché uno dei due manca
  const deployGuess = !deploy.dev || !deploy.prod ? require('./deploy-detect').detect(mainWt) : null;
  const dj = S.readJson(path.join(await S.home(repo), 'deploy.json'), {}) || {};
  // stati: running, interrupted, ok, failed, uncertain (S.deployRecord); solo «ok» fa risultare le task in DEV o in produzione
  const pick = d => { const r = S.deployRecord(d); if (r) r.tail = r.tail.slice(-1500); return r; };
  const deployed = { dev: pick(dj.dev), prod: pick(dj.prod), hidden: Array.isArray(dj.hidden) ? dj.hidden.map(String) : [] };
  const has = async (c, d) => !!(d && d.ok && c) && (await G.git(mainWt, ['merge-base', '--is-ancestor', c, d.commit], { allowFail: true }).catch(() => ({ code: 1 }))).code === 0;
  // «in DEV» solo con una registrazione di adesso (S.deployRecord checked); una di una versione precedente è storia
  // (inDevOld): si vede, ma non porta alla produzione, come per il comando (lib/deploy.js prodCheck)
  const devNow = deployed.dev && deployed.dev.checked ? deployed.dev : null, devOld = deployed.dev && !deployed.dev.checked ? deployed.dev : null;
  for (const t of tasks) {
    if (t.st !== 'merged' || !t.mergeCommit || Date.now() - (t.mergedAt || 0) > 14 * 86400000) continue;
    t.inDev = await has(t.mergeCommit, devNow);
    t.inDevOld = !t.inDev && await has(t.mergeCommit, devOld);
    t.inProd = await has(t.mergeCommit, deployed.prod);
  }
  // La produzione adesso: le stesse regole del comando, sulla cartella principale (senza l'impronta dei file). Il
  // pannello offre «Pubblica in produzione…» solo se partirebbe; altrimenti il motivo e, se serve, «Ripubblica su DEV…».
  if (deploy.prod && tasks.some(t => t.inDev)) { // solo quando il pannello lo mostra: una task unita su DEV
    const D = require('./deploy');
    const tree = await D.deployTree(mainWt, { mark: false }).catch(() => null);
    const c = !tree ? { why: D.treeProblem({ head: '-', branch: '-', dirty: null }), fix: '' } : D.treeProblem(tree) ? { why: D.treeProblem(tree), fix: '' } : D.prodCheck(tree, dj);
    deployed.prodBlock = c.why; deployed.prodFix = c.fix;
  }
  if (sync) { const ab = await G.aheadOfBase(mainWt, base).catch(() => null); if (ab) { sync.baseAhead = ab.ahead; sync.chosenBase = !!(await G.chosenBase(repo).catch(() => null));
    // il ramo scelto per il progetto non c'è più (cancellato, rinominato): prima si ripiegava su main in silenzio
    const want = String(settings.baseBranch || '').trim(); if (want && !sync.chosenBase) sync.baseMissing = want; } }
  if (sync && sync.remote) sync.github = !!(await require('./issues').remoteRepo(mainWt, sync.remote).catch(() => null)); // pulsante «Issue»
  return {
    repo, name: path.basename(repo), base, tasks, lost, drafts, links, order: ordered.map(t => t.id), sim,
    percent: projectPercent(tasks), events: events.slice(-120), testCommand, testCommandAuto: !settings.testCommand && !(Array.isArray(settings.testSuites) && settings.testSuites.length), testSuites: suites,
    rules: typeof settings.rules === 'string' ? settings.rules : '', sync, combined, deploy, deployed, deployUrl, deployGuess,
    // regole proposte dai file del progetto (lib/rules-detect.js), solo finché il progetto non ne ha
    rulesSuggested: typeof settings.rules === 'string' && settings.rules ? '' : require('./rules-detect').suggestCached(mainWt).join('\n'),
  };
}

// L'esito dei test di una task adesso, per suite (vedi S.suitesState). Gli artefatti dei test (file che una corsa ha
// creato, o riscritto dopo averli creati, registrati in `artifacts`) non contano: una corsa la cui impronta differisce
// da quella attuale solo per artefatti vale ancora. Un solo diff-tree per impronta diversa, solo se ci sono artefatti.
async function taskTestState(wt, suites, runs, frozen = false) {
  runs = runs || [];
  if (!runs.length || frozen || !wt) return { ...S.suitesState(suites, runs, null, frozen || !wt), current: null, equiv: null };
  const current = await G.contentTree(wt).catch(() => null);
  const equiv = new Set();
  const arts = new Set(runs.flatMap(r => Array.isArray(r.artifacts) ? r.artifacts : []).filter(S.isTestArtifact));
  if (current && arts.size) {
    const trees = new Set(runs.map(r => r.tree).filter(x => x && x !== current));
    for (const tr of trees) {
      const ch = await G.treeChanges(wt, tr, current).catch(() => null);
      if (ch && ch.length && ch.every(c => arts.has(c.file))) equiv.add(tr);
    }
  }
  return { ...S.suitesState(suites, runs, current, false, equiv), current, equiv };
}
// Un verdetto sui test rossi (lib/attribution.js) vale solo per le corse che ha confrontato: last = l'ultima corsa completa di
// ogni suite richiesta, nello stesso ordine di req. Una corsa dopo (anche di una sola suite) ha un esito che il
// confronto non ha visto; i verdetti scritti senza l'elenco delle corse (prima della 0.19.4) non valgono più.
function verdictRunsMatch(v, req, last) {
  if (!v) return false;
  // verdetto scritto da una versione di prima (senza runs): non vale più. Era calcolato guardando solo i nomi (nessun
  // controllo su falliti, passati, uscita o taglio): i test si rifanno e il confronto si ripete con le regole di adesso
  // (D8). Mai un'unione automatica su un verdetto vecchio.
  if (!Array.isArray(v.runs)) return false;
  // MAAT-01: verdetto di prima della v9 (stesso nome = stesso rosso, senza confrontare l'errore): non vale più, si rifà
  if (v.v !== 'v9') return false;
  // (0.19.5) verdetto calcolato con firme di un'altra versione (prima: date, orari ed esadecimali confusi anche dentro
  // i valori delle asserzioni): non vale più, si rifà (extension.js redoLegacyVerdict)
  if (v.sig !== FX.SIG_VERSION) return false;
  if (!v.runs.length) return false;
  return req.every((s, i) => last[i] && v.runs.some(x => x && x.name === s.name && x.at === last[i].at));
}
// Le suite del progetto come sono adesso nelle impostazioni (per riverificare subito prima di unire).
async function suitesNow(repo) {
  const wts = await G.worktrees(repo).catch(() => []);
  return S.testSuites(await S.loadSettings(repo), S.detectTestCommand(wts[0] ? wts[0].path : repo));
}
// MAAT-02 (0.19.5): le stesse suite di suitesNow, rilette in modo sincrono (i percorsi, che chiedono a git, prima)
async function suitesReader(repo) {
  const wts = await G.worktrees(repo).catch(() => []);
  const f = path.join(await S.home(repo), 'settings.json'), dir = wts[0] ? wts[0].path : repo;
  return () => S.testSuites(S.readJson(f, {}), S.detectTestCommand(dir));
}

// La prova insieme delle task pronte: vale finché il ramo principale (nome e commit), il contenuto di ognuna, l'ordine
// e le suite che decidono restano quelli provati (stesso calcolo di combine.combinedState).
async function combinedOf(repo, base, ordered, suites = null) {
  const ready = ordered.filter(t => t.st === 'done' && t.worktree && !t.merged);
  const last = S.readJson(path.join(await S.home(repo), 'tests', 'insieme.json'), null);
  if (ready.length < 2 && !last) return { state: 'none', ready: ready.length };
  let state = 'none';
  if (last && ready.length >= 2) {
    try {
      const baseSha = await G.revParse(repo, base);
      const parts = [];
      for (const t of ready) parts.push({ id: t.id, tree: await G.contentTree(t.worktree) });
      state = S.combinedKey(baseSha, parts, base) === last.key && (!suites || last.config === S.suitesKey(suites)) ? 'fresh' : 'stale';
    } catch { state = 'stale'; }
  }
  const brief = last ? { ok: !!last.ok, at: last.at, ms: last.ms, passed: last.passed ?? null, failed: last.failed ?? null, titles: (last.tasks || []).map(x => x.title), suites: (last.suites || []).map(x => ({ name: x.name, ok: !!x.ok, passed: x.passed ?? null, failed: x.failed ?? null })), stoppedAt: last.stoppedAt || null, conflicts: last.conflicts || [], tail: String(last.tail || '').split('\n').slice(-30).join('\n') } : null;
  return { state, ready: ready.length, last: brief };
}

// ---------- utilità per creare task ----------
function slug(s) {
  const t = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (t.split('-').filter(Boolean).slice(0, 5).join('-') || 'task').slice(0, 40);
}

function titleFrom(request) {
  const one = request.split(/\r?\n/)[0].trim();
  return one.length > 60 ? one.slice(0, 57).replace(/\s+\S*$/, '') + '…' : one;
}

// Previsione grossolana dei file che una richiesta toccherà: parole della richiesta nei percorsi già cambiati da altre task.
function predictOverlap(request, tasks) {
  const STOP = new Set(['della', 'delle', 'degli', 'dello', 'nella', 'nelle', 'deve', 'devono', 'essere', 'solo', 'una', 'uno', 'per', 'con', 'che', 'non', 'the', 'and', 'with', 'from', 'pagina', 'volta', 'cliente', 'utente']);
  const words = new Set(request.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !STOP.has(w)));
  const stem = w => w.replace(/(i|e|o|a|s)$/, '');
  const stems = new Set([...words].map(stem));
  const hits = [];
  for (const t of tasks) {
    if (t.st === 'merged') continue;
    for (const f of t.files) {
      const toks = f.file.toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length >= 4);
      if (toks.some(x => stems.has(stem(x)))) hits.push({ task: t.id, title: t.title, file: f.file, state: t.state });
    }
  }
  return hits;
}

module.exports = {
  viewOf, _liveExtras: liveExtras, _draftExtras: draftExtras, _hookInfo: hookInfo,
  STEPS, destinationOf, destinationNowSync, loadRegistry, registryPath, readRegistryNow, suitesReader, saveRegistry, takeDamaged, mergeRegistry, withFileLock, claimBusy, busyElsewhere, ensureExcluded, readStatus, findRecord, recordNames, derivePhases, stateText, overlaps, mergeOrder, skipWaiting,
  simulate, snapshotCommit, collectProject, taskTestState, suitesNow, verdictRunsMatch, slug, titleFrom, predictOverlap, percent, progressOf, projectPercent, phaseTimes, doneAt, outOfPlan,
};

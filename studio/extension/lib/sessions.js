'use strict';
// Le sessioni di Claude Code viste dai loro trascritti locali (~/.claude/projects/<cartella>/<sessione>.jsonl).
// Solo lettura, a pezzi: di ogni file si leggono solo i byte nuovi dall'ultima volta.
// Ne esce: il diario dal vivo (file toccati, comandi, ricerche, frasi di Claude), i token, il riempimento del
// contesto, il piano di Claude (TodoWrite) e l'ora dell'ultima attività.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { L } = require('../media/i18n');

const FEED_MAX = 60;
const READ_CHUNK = 4 * 1024 * 1024; // al primo giro di un trascritto lungo si legge solo la coda
// il giorno locale, come lib/usage.js
const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function projectsRoot() {
  if (process.env.MAAT_STUDIO_CLAUDE_PROJECTS) return process.env.MAAT_STUDIO_CLAUDE_PROJECTS;
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

// Claude Code chiama la cartella del progetto come il percorso, con ogni carattere non alfanumerico sostituito da «-».
// La lettera del disco può essere maiuscola o minuscola: si confronta senza badarci.
function encodeCwd(cwd) { return String(cwd).replace(/[^a-zA-Z0-9]/g, '-'); }

let listing = { at: 0, root: null, names: [] };
function sessionDir(cwd) {
  const root = projectsRoot();
  if (listing.root !== root || Date.now() - listing.at > 10000) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { /* nessuna sessione ancora */ }
    listing = { at: Date.now(), root, names };
  }
  const want = encodeCwd(cwd).toLowerCase();
  const hit = listing.names.find(n => n.toLowerCase() === want);
  return hit ? path.join(root, hit) : null;
}

function latestFile(dir, sessionId) {
  if (!dir) return null;
  if (sessionId) {
    const f = path.join(dir, `${sessionId}.jsonl`);
    return fs.existsSync(f) ? f : null;
  }
  let best = null;
  try {
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n);
      const t = fs.statSync(f).mtimeMs;
      if (!best || t > best.t) best = { f, t };
    }
  } catch { return null; }
  return best && best.f;
}

function emptyState(file) {
  return {
    file, offset: 0, rest: '', seenMsg: new Set(), split: {},
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    context: 0, model: null, started: null, lastAt: null, tools: 0, turns: 0,
    edited: new Set(), feed: [], todos: null, lastSay: null, errors: 0, waitingUser: false,
    bgPending: new Map(), bg: new Map(), // comandi e agenti lanciati in background: in partenza (id dello strumento) e in corso (id del compito)
    stopping: new Map(), // stop chiesti e senza esito: id dello strumento → id del compito da fermare
    early: new Map(), // esiti letti prima della loro chiamata (righe fuori ordine): id dello strumento → esito
    gone: new Set(), // compiti provati finiti (avviso di fine, stop riuscito): un esito d'avvio letto dopo non li rimette in corso
    open: new Map(), // strumenti partiti e senza esito (più agenti in parallelo: ognuno finché non arriva il suo)
    modelTurn: false, // l'ultima riga è un esito o un messaggio: tocca al modello (ragiona, scrive una risposta lunga)
  };
}

const rel = (cwd, f) => {
  if (!f) return '';
  const r = path.isAbsolute(f) ? path.relative(cwd, f) : f;
  return (r.startsWith('..') ? f : r).split(path.sep).join('/');
};
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// Una voce del diario da un blocco tool_use.
function toolItem(cwd, c) {
  const i = c.input || {};
  switch (c.name) {
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit':
      return { kind: 'edit', text: rel(cwd, i.file_path || i.notebook_path), file: rel(cwd, i.file_path || i.notebook_path), verb: c.name === 'Write' ? L('Scrive') : L('verbo\u0004Modifica') };
    case 'Read': return { kind: 'read', text: rel(cwd, i.file_path), file: rel(cwd, i.file_path), verb: L('Legge') };
    case 'Bash': case 'PowerShell': return { kind: 'run', text: clip(i.description || i.command, 140), cmd: clip(i.command, 300), verb: L('Esegue') };
    case 'Grep': case 'Glob': return { kind: 'search', text: clip(i.pattern, 100), verb: L('verbo\u0004Cerca') };
    case 'TodoWrite': return { kind: 'plan', text: '', verb: L('Aggiorna il piano') };
    case 'Task': case 'Agent': return { kind: 'agent', text: clip(i.description || i.prompt, 120), verb: L('Delega a un agente') };
    case 'WebFetch': case 'WebSearch': return { kind: 'web', text: clip(i.url || i.query, 120), verb: L('Cerca sul web') };
    case 'AskUserQuestion': return { kind: 'wait', text: clip(((i.questions || [])[0] || {}).question, 140), verb: L('Ti chiede') };
    case 'ExitPlanMode': return { kind: 'wait', text: '', verb: L('Propone il piano e aspetta il tuo via') };
    case 'Skill': return { kind: 'skill', text: clip(i.skill || i.name, 80), verb: L('Usa la skill') };
    default: return { kind: 'tool', text: clip(c.name, 80), verb: L('Usa') };
  }
}

// Cosa serve al pannello per mostrare una richiesta che Claude Code fa nel terminale su questo strumento: il nome, il
// comando (per un permesso), le domande con le scelte (AskUserQuestion), il piano da approvare (ExitPlanMode).
function askOf(c, it) {
  const i = c.input || {}, o = { tool: String(c.name || '').slice(0, 80) };
  if (it.cmd) o.cmd = it.cmd;
  if (c.name === 'AskUserQuestion' && Array.isArray(i.questions)) {
    o.questions = i.questions.slice(0, 4).map(q => ({
      question: clip(q && q.question, 300), header: clip(q && q.header, 40), multi: !!(q && q.multiSelect),
      options: (Array.isArray(q && q.options) ? q.options : []).slice(0, 6).map(x => ({ label: clip(x && x.label, 80), description: clip(x && x.description, 200) })),
    }));
  }
  if (c.name === 'ExitPlanMode') o.plan = clip(i.plan, 1200);
  return o;
}

// Un tuo messaggio nuovo dopo un piano tutto spuntato: quel piano era della richiesta di prima, non vale più (la
// percentuale resterebbe al 99% per tutto il lavoro nuovo). Un piano a metà resta: forse rispondi a una sua domanda.
function oldPlan(st, item) { if (item.kind === 'you' && st.todos && st.todos.length && st.todos.every(x => x.done)) st.todos = null; }
function push(st, item) {
  oldPlan(st, item);
  st.feed.push(item);
  if (st.feed.length > FEED_MAX) st.feed.splice(0, st.feed.length - FEED_MAX);
}

// avvisi che Claude Code scrive da sé come messaggio: comandi o agenti in background finiti, resoconti, altre sessioni
const SYS_MSG = /<(task|bash|agent)-notification>|<agent-message\b|^Another Claude session sent a message/;
// Un avviso di fine (compito in background, resoconto di un agente): il compito non è più in corso (per id del compito
// o dello strumento che l'ha lanciato) e una riga leggibile nel diario. Lo stesso avviso può arrivare due volte (come
// allegato e come messaggio): la riga una volta sola.
// Fine solo con una prova (bgEnded): lo stato dichiarato in <status>, oppure, negli avvisi senza stato, un testo che dice
// che è finito. Uno stato intermedio o sconosciuto lascia il compito in corso. Il resoconto di un agente
// (<agent-message from="…">) è la sua consegna: chiude l'agente che l'ha mandato.
const BG_END = /^(completed?|failed|failure|killed|stopped|errored|error|cancell?ed|aborted|terminated|exited|done|finished|succeeded|success|timed?[_ -]?out)$/;
// Difensivo: non è verificato che Claude Code scriva questi stati in un avviso; se ne scrive uno, il compito non è finito.
const BG_MID = /^(running|started|starting|pending|queued|in[_ -]?progress|progress|active|waiting)$/;
const BG_END_TXT = /\b(completed|finished|failed|killed|stopped|terminated|cancell?ed|exited|exit code)\b/i;
function bgEnded(txt) {
  if (/<agent-message\b/.test(txt) && !/<(task|bash|agent)-notification>/.test(txt)) return { end: true, status: 'delivered' };
  const s = (txt.match(/<status>\s*([^<]*?)\s*<\/status>/i) || [])[1];
  if (s !== undefined) { const v = s.toLowerCase(); return { end: BG_END.test(v), status: BG_END.test(v) ? 'end' : BG_MID.test(v) ? 'mid' : `?${v.slice(0, 30)}` }; }
  const sum = (txt.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1] || '';
  // un evento di un monitor (Claude Code 2.1.358: <summary>Monitor event: "…"</summary> con <event>, senza stato) è un
  // passaggio intermedio del compito, anche se il suo testo dice «failed» o «exit code»
  if (/<event>/.test(txt) || /^\s*Monitor event:/.test(sum)) return { end: false, status: 'event' };
  return BG_END_TXT.test(sum) ? { end: true, status: 'end' } : { end: false, status: '?' };
}
// un compito provato finito: tolto, e ricordato (un esito d'avvio letto dopo, fuori ordine, non lo rimette in corso)
function bgGone(st, id) {
  st.bg.delete(id); st.bgPending.delete(id);
  const g = st.gone || (st.gone = new Set());
  g.add(id); if (g.size > 200) g.delete(g.values().next().value);
}
function bgDone(st, at, txt) {
  const ids = [];
  for (const m of txt.matchAll(/<(?:task-id|shell-id|bash-id|tool-use-id)>\s*([^<\s]+)\s*</g)) ids.push(m[1]);
  for (const m of txt.matchAll(/from="([^"]+)"/g)) ids.push(m[1]);
  const ev = bgEnded(txt);
  if (ev.end) for (const id of ids) bgGone(st, id);
  // la riga del diario una volta per compito e per stato: «in corso» e poi «finito» sono due righe, lo stesso avviso
  // arrivato due volte (allegato e messaggio) una. Senza una fine, eventi diversi dello stesso compito (un monitor) sono
  // righe diverse: conta anche il riassunto
  const sum0 = ev.end ? '' : `:${((txt.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1] || '').slice(0, 160)}`;
  const key = ids[0] ? `id:${ids[0]}:${ev.status}${sum0}` : `txt:${txt.slice(0, 200)}`;
  if (!st.bgSeen) st.bgSeen = new Set();
  if (st.bgSeen.has(key)) return;
  st.bgSeen.add(key); if (st.bgSeen.size > 200) st.bgSeen.delete(st.bgSeen.values().next().value);
  const sum = (txt.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1];
  push(st, { at, kind: 'note', verb: L('Avviso'), text: clip(sum || (/agent-message|Another Claude session/.test(txt) ? L('Un agente ha consegnato il suo resoconto') : ev.end ? L('Un compito in background è finito') : L('Avviso da un compito in background (non dice che è finito)')), 200) });
}
// il testo di un contenuto di messaggio: una stringa o i blocchi di testo
function textOf(c) { return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x && x.type === 'text').map(x => x.text || '').join(' ') : ''; }
// la prima versione di Claude Code vista scrivere la chiamata dopo il permesso
function newFormat(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  if (!m) return false;
  const [a, b, c] = m.slice(1).map(Number);
  return a > 2 || (a === 2 && (b > 1 || (b === 1 && c >= 358)));
}

function resultText(c) { return typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map(x => (x && x.text) || '').join(' ') : ''; }
const STOP_GONE = /\b(is not running|not running|no longer running|already (completed|finished|stopped|killed|exited|terminated)|no (?:background )?(?:shell|task|process|job) (?:found|with (?:id|ID))|(?:shell|task|process) (?:not found|does not exist)|no such (?:shell|task|process))\b/i;
// L'esito di uno strumento che riguarda i compiti in background; true se era di uno stop o di un avvio in background.
// - stop: riuscito → il compito è finito; fallito → resta in corso, salvo che l'errore dica che il compito non gira più
//   (già finito). Un esito ripetuto o tardivo non cambia niente: il legame si usa una volta, e un compito già tolto
//   (dall'avviso di fine) non torna.
// - avvio: l'esito immediato porta l'id del compito, che l'avviso di fine nominerà; un compito già provato finito
//   (avviso letto prima, fuori ordine) non torna in corso.
function settle(st, c) {
  let hit = false;
  const stopK = st.stopping && st.stopping.get(c.tool_use_id);
  if (stopK) {
    hit = true;
    st.stopping.delete(c.tool_use_id);
    if (!c.is_error || STOP_GONE.test(resultText(c))) bgGone(st, stopK);
  }
  const b = st.bgPending.get(c.tool_use_id);
  if (b) {
    hit = true;
    st.bgPending.delete(c.tool_use_id);
    const out = resultText(c);
    const id = (out.match(/\bID:\s*([\w-]+)/) || out.match(/agentId:\s*([\w-]+)/) || [])[1];
    // il file dove Claude Code scrive l'uscita del comando: se cresce, il comando è vivo (model.js). Dopo il percorso
    // può seguire, sulla stessa riga, «. You will be notified…»: ci si ferma al primo punto seguito da spazio
    const file = (out.match(/Output is being written to:\s*(.+?)(?:\.\s|\.?[ \t]*$)/m) || [])[1];
    if (file && path.isAbsolute(file)) b.out = file;
    const gone = st.gone && (st.gone.has(id || '') || st.gone.has(c.tool_use_id));
    if (!c.is_error && !gone) st.bg.set(id || c.tool_use_id, b);
    if (st.bg.size > 20) st.bg.delete(st.bg.keys().next().value);
  }
  return hit;
}

function absorb(st, cwd, j) {
  const at = j.timestamp ? Date.parse(j.timestamp) : null;
  // l'ultima attività è la più recente, non l'ultima riga: Claude Code 2.1.35x scrive la chiamata a uno strumento dopo
  // che è partita (dopo il tuo permesso), con l'ora di quando era stata generata. «queue-operation» non è attività di
  // Claude: è un avviso (un comando in background finito) o un tuo messaggio messo in coda mentre lui è occupato o fermo
  // su un permesso; contarla nasconderebbe la richiesta di permesso.
  if (at && j.type !== 'queue-operation') { if (!st.started) st.started = at; if (!st.lastAt || at > st.lastAt) st.lastAt = at; }
  // Claude Code 2.1.35x: la chiamata si scrive dopo che è partita (dopo il permesso), preceduta da «call-started»
  // (non per tutti gli strumenti: Read e Agent mai): vale anche la versione scritta in ogni riga, dalla 2.1.358 in poi
  if (j.type === 'call-started' || newFormat(j.version)) st.callStarted = true;
  // gli strumenti già passati dal permesso: Claude Code 2.1.35x scrive «call-started», l'esito degli agganci
  // (attachment con toolUseID) e il risultato solo dopo la risposta. Uno strumento che non ne ha ancora aspetta te.
  const began = id => { if (!id || typeof id !== 'string') return; const b = st.began || (st.began = []); if (!b.includes(id)) { b.push(id); if (b.length > 200) b.shift(); } };
  if (j.type === 'call-started') began(j.toolUseId);
  if (j.type === 'attachment' && j.attachment) began(j.attachment.toolUseID);
  if (j.type === 'user' && j.message && Array.isArray(j.message.content)) for (const c of j.message.content) if (c && c.type === 'tool_result') {
    began(c.tool_use_id);
    // finiti (anche falliti o rifiutati): non aspettano più niente
    if (typeof c.tool_use_id === 'string') { const e = st.ended || (st.ended = []); if (!e.includes(c.tool_use_id)) { e.push(c.tool_use_id); if (e.length > 200) e.shift(); } }
  }
  // userAt: l'ultimo TUO messaggio che Claude Code ha preso (la prova che un invio dal pannello è arrivato). Solo righe
  // che sono un messaggio dell'utente: una riga di testo, o (2.1.35x, Claude occupato) il messaggio messo in coda
  // («queue-operation» enqueue, poi l'allegato «queued_command» con commandMode «prompt»). Mai le notifiche automatiche
  // (un comando o un agente in background finito, il messaggio di un'altra sessione), che usano le stesse righe.
  const mine = txt => { const s = String(txt || '').trim(); return !!s && !SYS_MSG.test(s) && !/^<(local-command|system)/.test(s) && !/^\[Request interrupted by user/.test(s); };
  const seenMine = () => { if (at && (!st.userAt || at > st.userAt)) st.userAt = at; };
  if (j.type === 'queue-operation' && j.operation === 'enqueue' && mine(textOf(j.content))) seenMine();
  if (j.type === 'attachment' && j.attachment && j.attachment.type === 'queued_command' && j.attachment.commandMode !== 'task-notification' && mine(textOf(j.attachment.prompt))) seenMine();
  if (j.type === 'user' && j.message && !j.isSidechain && !j.isMeta && !j.isCompactSummary) {
    const c = j.message.content;
    if (typeof c === 'string' ? mine(c) : Array.isArray(c) && c.some(x => x && x.type === 'text') && mine(textOf(c))) seenMine();
  }
  // compattazione della conversazione: il contesto riparte da capo (il chip «contesto 95%» non resta acceso)
  if (j.type === 'system' && j.subtype === 'compact_boundary') { st.context = 0; push(st, { at, kind: 'note', verb: L('Avviso'), text: L('Conversazione compattata') }); st.modelTurn = true; return; }
  // righe scritte da Claude Code come messaggio dell'utente ma non tue: il riassunto dopo la compattazione, il testo
  // di una skill, gli avvisi («Caveat: …»). Non vanno nel diario come «Tu: …»
  if (j.type === 'user' && (j.isCompactSummary || j.isMeta)) { st.modelTurn = true; return; }
  // Claude Code recenti: l'avviso di fine di un compito in background arriva come allegato («queued_command» con
  // <task-notification>), non come messaggio dell'utente. Senza leggerlo, il compito restava «in corso» per sempre e il
  // pannello diceva «aspetta N comandi in background» anche a turno finito, con Claude che aspettava te.
  if (j.type === 'attachment') {
    const a = j.attachment || {}, txt = typeof a.prompt === 'string' ? a.prompt : '';
    // L'avviso consegnato a Claude lo fa ripartire (come l'avviso scritto come messaggio, più sotto): il turno di prima
    // non dice più che aspetta te. Nel formato 2.1.35x la chiamata che segue si scrive solo dopo il permesso: senza
    // questo, un permesso chiesto subito dopo restava nascosto dietro «aspetta un comando in background».
    if (!j.isSidechain && a.type === 'queued_command' && /<task-notification>/.test(txt)) {
      bgDone(st, at, txt);
      st.waitingUser = false; st.modelTurn = true; st.halt = null;
    }
    return;
  }
  if (j.type === 'assistant' && j.message) {
    const m = j.message;
    const id = m.id || j.requestId || j.uuid;
    if (m.usage && id && !st.seenMsg.has(id)) {
      st.seenMsg.add(id);
      const u = m.usage;
      st.tokens.input += u.input_tokens || 0;
      st.tokens.output += u.output_tokens || 0;
      st.tokens.cacheRead += u.cache_read_input_tokens || 0;
      st.tokens.cacheWrite += u.cache_creation_input_tokens || 0;
      // per il cruscotto: ogni messaggio nel suo giorno e con il suo modello (anche quello degli agenti delegati)
      const n = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      if (n) { const k = `${at ? dayKey(at) : '?'}|${m.model || ''}`; st.split[k] = (st.split[k] || 0) + n; }
      if (!j.isSidechain) {
        st.context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        st.turns++;
      }
      if (m.model && !j.isSidechain) st.model = m.model;
    }
    if (j.isSidechain) return; // gli agenti delegati contano nei token, non nel diario
    for (const c of m.content || []) {
      if (c.type === 'tool_use') {
        st.tools++;
        const it = toolItem(cwd, c);
        if (c.name === 'TodoWrite' && Array.isArray((c.input || {}).todos)) {
          st.todos = c.input.todos.map(x => ({ text: clip(x.content || x.activeForm, 160), done: x.status === 'completed', now: x.status === 'in_progress' }));
          const d = st.todos.filter(x => x.done).length;
          it.text = `${d}/${st.todos.length} fatti`;
        }
        if (it.kind === 'edit' && it.file) st.edited.add(it.file);
        push(st, { at, ...it });
        // l'esito di questa chiamata già letto (righe fuori ordine): lo strumento è finito, non resta aperto
        const early = c.id && st.early && st.early.get(c.id);
        if (c.id && !early) { st.running = { id: c.id, at, kind: it.kind, verb: it.verb, text: it.text || '', ...askOf(c, it) }; st.open.set(c.id, st.running); if (st.open.size > 30) st.open.delete(st.open.keys().next().value); } // in corso finché non arriva il suo esito
        if (c.id && (c.input || {}).run_in_background) st.bgPending.set(c.id, { at, kind: it.kind, text: it.text || '' });
        // Claude chiede di fermare un compito in background (TaskStop, KillShell, KillBash): la richiesta non prova niente,
        // conta il suo esito (settle, legato per id dello strumento e del compito)
        if (c.id && /^(TaskStop|KillShell|KillBash)$/.test(c.name || '')) {
          const k = (c.input || {}).task_id || (c.input || {}).shell_id || (c.input || {}).bash_id;
          if (k) { const s = st.stopping || (st.stopping = new Map()); s.set(c.id, String(k)); if (s.size > 30) s.delete(s.keys().next().value); }
        }
        if (early) { st.early.delete(c.id); settle(st, early); }
      } else if (c.type === 'text' && c.text && c.text.trim()) {
        st.lastSay = clip(c.text, 400);
        st.lastSayEnd = String(c.text || '').trim().slice(-200); // la fine: una domanda in fondo a un messaggio lungo
        push(st, { at, kind: 'say', verb: 'Claude', text: clip(c.text, 220) });
      }
    }
    st.waitingUser = m.stop_reason === 'end_turn';
    st.modelTurn = false;
    if (st.waitingUser) { st.running = null; st.open.clear(); }
    // errore dell'API o limite d'uso: Claude Code scrive un messaggio sintetico e si ferma ad aspettare (niente Stop)
    if (j.isApiErrorMessage || m.model === '<synthetic>') {
      const txt = (m.content || []).filter(c => c.type === 'text').map(c => c.text).join(' ').trim();
      st.halt = { kind: /limit|resets?\b/i.test(txt) ? 'limit' : 'error', at, text: clip(txt || 'API Error', 300) };
      st.running = null; st.open.clear();
    } else st.halt = null;
  } else if (j.type === 'user' && j.message && !j.isSidechain) {
    const content = j.message.content;
    if (typeof content === 'string' || (Array.isArray(content) && content.some(c => c.type === 'text'))) {
      const txt = typeof content === 'string' ? content : content.filter(c => c.type === 'text').map(c => c.text).join(' ');
      // avvisi che Claude Code scrive da sé come messaggio (un comando o un agente in background finito, il resoconto di
      // un agente): una riga leggibile nel diario, non «Tu: <task-notification>…»; e il compito non è più in corso
      const sys = SYS_MSG.test(String(txt || '').trim());
      if (sys) bgDone(st, at, String(txt));
      else if (txt && !/^<(command|local-command|system)/.test(txt.trim())) push(st, { at, kind: 'you', verb: L('Tu'), text: clip(txt, 200) });
      st.waitingUser = false;
      // «No» a un permesso o Esc: Claude Code annota l'interruzione e aspetta istruzioni (lo Stop non scatta)
      st.halt = /^\[Request interrupted by user/.test(String(txt || '').trim()) ? { kind: 'interrupted', at, text: '' } : null;
      if (st.halt) { st.running = null; st.open.clear(); }
    }
    st.modelTurn = !st.halt;
    if (Array.isArray(content)) for (const c of content) if (c.type === 'tool_result') {
      if (c.is_error) st.errors++;
      st.open.delete(c.tool_use_id);
      // finito uno strumento: in corso resta l'ultimo ancora aperto (un altro agente lanciato insieme)
      if (st.running && c.tool_use_id === st.running.id) st.running = st.open.size ? [...st.open.values()].pop() : null;
      // l'esito di uno stop o di un avvio in background; letto prima della sua chiamata (fuori ordine), si tiene da parte
      // e vale quando la chiamata arriva
      if (!settle(st, c) && typeof c.tool_use_id === 'string') {
        const e = st.early || (st.early = new Map());
        e.set(c.tool_use_id, { tool_use_id: c.tool_use_id, is_error: !!c.is_error, content: resultText(c).slice(0, 4000) });
        if (e.size > 40) e.delete(e.keys().next().value);
      }
    }
  }
}

const cache = new Map(); // file → stato

function update(st, cwd) {
  let size;
  try { size = fs.statSync(st.file).size; } catch { return st; }
  if (size < st.offset) { const fresh = emptyState(st.file); Object.assign(st, fresh); }
  if (size === st.offset) return st;
  let start = st.offset;
  if (start === 0 && size > READ_CHUNK) { start = size - READ_CHUNK; st.partial = true; }
  const fd = fs.openSync(st.file, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    let text = st.rest + buf.toString('utf8');
    const lines = text.split('\n');
    st.rest = lines.pop(); // riga a metà: si finisce al prossimo giro
    if (start > 0 && st.offset === 0) lines.shift(); // la prima riga della coda è tagliata
    for (const l of lines) {
      if (!l.trim()) continue;
      st.lines = (st.lines || 0) + 1;
      const seen = ok => { (st.recent = st.recent || []).push(ok); if (st.recent.length > 40) st.recent.shift(); };
      // il formato del trascritto è interno a Claude Code: una riga che non si capisce si salta, non ferma il resto
      let j; try { j = JSON.parse(l); } catch { st.bad = (st.bad || 0) + 1; seen(false); continue; }
      try { absorb(st, cwd, j); seen(true); } catch { st.bad = (st.bad || 0) + 1; seen(false); }
    }
  } finally { fs.closeSync(fd); }
  st.offset = size;
  return st;
}

// Il riassunto della sessione più recente nella cartella (o di quella indicata), per il pannello.
// file: il percorso esatto del trascritto, se un aggancio di Claude Code l'ha annotato (vale più della cartella dedotta).
function read(cwd, { sessionId = null, file: known = null } = {}) {
  const file = known && fs.existsSync(known) ? known : latestFile(sessionDir(cwd), sessionId);
  if (!file) return null;
  let st = cache.get(file);
  if (!st) { st = emptyState(file); if (cache.size >= 200) cache.delete(cache.keys().next().value); } else cache.delete(file);
  cache.set(file, st); // in fondo: il più usato di recente (al più 200 trascritti in memoria)
  update(st, cwd);
  if (!st.lastAt) return null;
  const window = /\[1m\]|-1m\b/.test(st.model || '') ? 1000000 : 200000;
  return {
    id: path.basename(file, '.jsonl'),
    model: st.model,
    started: st.started, lastAt: st.lastAt, userAt: st.userAt || null, callStarted: !!st.callStarted,
    began: (st.began || []).slice(-100), ended: (st.ended || []).slice(-100),
    tokens: { ...st.tokens, total: st.tokens.input + st.tokens.output + st.tokens.cacheRead + st.tokens.cacheWrite },
    context: st.context, contextPct: Math.min(100, Math.round(st.context * 100 / window)),
    tools: st.tools, turns: st.turns, errors: st.errors,
    edited: [...st.edited].slice(-40),
    feed: st.feed.slice(-40),
    todos: st.todos,
    lastSay: st.lastSay,
    lastSayEnd: st.lastSayEnd || null,
    endTurn: st.waitingUser,
    modelTurn: !!st.modelTurn && !st.waitingUser,
    // quanti strumenti sono aperti, e quanti sono agenti delegati (lavorano a lungo senza scrivere nel trascritto)
    openTools: st.open.size, openAgents: [...st.open.values()].filter(x => x.kind === 'agent').length,
    // fermo ad aspettarti per un motivo preciso: { kind: interrupted|error|limit, at, text } o null
    halt: st.halt || null,
    // comandi e agenti in background non ancora finiti (Claude li aspetta e riparte da solo quando finiscono)
    bg: [...st.bg.values()].slice(-5),
    // lo strumento partito e non ancora finito (un comando lungo, i test): { at, verb, text } o null
    running: st.running ? { at: st.running.at, kind: st.running.kind, verb: st.running.verb, text: st.running.text, tool: st.running.tool, cmd: st.running.cmd, questions: st.running.questions, plan: st.running.plan } : null,
    partial: !!st.partial,
    // token per «giorno|modello» (giorno locale AAAA-MM-GG; «?» senza ora): completi solo se il trascritto è letto tutto
    split: { ...st.split },
    // sulle ultime righe: un formato che cambia a metà di una sessione lunga si nota subito
    format: (st.recent || []).length >= 20 && st.recent.filter(x => !x).length * 2 > st.recent.length ? 'unknown' : 'ok',
  };
}

function _reset() { cache.clear(); listing = { at: 0, root: null, names: [] }; }

module.exports = { read, encodeCwd, sessionDir, projectsRoot, toolItem, askInfo: askOf, _reset };

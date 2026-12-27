'use strict';
// «Correggi con una task»: la richiesta per l'agente a partire da una selezione dell'editor, dalle diagnostiche di
// VS Code (Problemi, lampadina) o da test rossi (di una task o della prova insieme). Solo testo, niente VS Code:
// l'estensione raccoglie il contesto, qui diventa una richiesta chiara (cosa correggere, dove, testo dell'errore) e
// di lunghezza limitata. La prima riga (instruction) è quella che si conferma o si cambia prima di creare la task.
const { L } = require('../media/i18n');

const MAX = 6000;        // la richiesta intera
const CODE_MAX = 3000;   // il codice selezionato
const DIAG_MAX = 12;     // le diagnostiche elencate
const MSG_MAX = 400;     // il messaggio di una diagnostica
const TAIL_LINES = 40;   // le righe utili della coda dell'uscita
const TAIL_MAX = 2500;
const NAMES_MAX = 10;

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g; // eslint-disable-line no-control-regex
function clip(s, n) { s = String(s == null ? '' : s); return s.length <= n ? s : s.slice(0, Math.max(0, n - 1)).trimEnd() + '…'; }
// righe unite con uno spazio, in tempo lineare (D11: «\\s*\\r?\\n\\s*» era quadratica su una lunga fila di spazi)
const oneLine = s => String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).join(' ');
const where = (file, a, b) => (b && b !== a ? `${file}:${a}-${b}` : `${file}:${a}`);
// Un blocco di codice che non si chiude da solo: se il testo contiene ```, si usa ~~~~.
function fence(text, lang = '') { const f = /```/.test(text) ? '~~~~' : '```'; return `${f}${lang || ''}\n${String(text).replace(/\s+$/, '')}\n${f}`; }
// Il codice: al massimo CODE_MAX caratteri, tagliando a fine riga.
function clipCode(code) {
  const s = String(code || '').replace(/\r\n/g, '\n');
  if (s.length <= CODE_MAX) return s;
  const cut = s.slice(0, CODE_MAX), nl = cut.lastIndexOf('\n');
  return (nl > CODE_MAX / 2 ? cut.slice(0, nl) : cut) + '\n' + L('… (tagliato: {0} righe in tutto)', s.split('\n').length);
}

const SEV = ['errore', 'avviso', 'informazione', 'suggerimento'];
// Una diagnostica: { message, source, code, line (1-based), severity (0 errore … 3 suggerimento), file? }
function diagLine(d, file) {
  const code = d.code && typeof d.code === 'object' ? d.code.value : d.code;
  const src = [d.source, code != null && code !== '' ? String(code) : ''].filter(Boolean).join(' ');
  return `- ${where(d.file || file, d.line)} [${L(SEV[d.severity] || SEV[0])}${src ? ` · ${src}` : ''}] ${clip(oneLine(d.message), MSG_MAX)}`;
}
function diagList(list, file) {
  const shown = list.slice(0, DIAG_MAX).map(d => diagLine(d, file));
  if (list.length > DIAG_MAX) shown.push(L('… e altri {0}', list.length - DIAG_MAX));
  return shown.join('\n');
}

// La coda dell'uscita dei test, solo le righe utili: senza colori, righe vuote, barre di avanzamento e righe di soli
// simboli; le ultime TAIL_LINES, al massimo TAIL_MAX caratteri (dalla fine).
function usefulTail(tail, lines = TAIL_LINES) {
  const keep = String(tail || '').replace(ANSI, '').split(/\r?\n/).map(x => x.replace(/\s+$/, '')).filter(x => x.trim() && !/^[\s.·•*=\-_#~+|>]*$/.test(x));
  let out = keep.slice(-lines).join('\n');
  if (out.length > TAIL_MAX) { out = out.slice(-TAIL_MAX); out = out.slice(out.indexOf('\n') + 1 || 0); }
  return out;
}

// I nomi dei test falliti, quando l'uscita li dice in un formato noto: node:test, TAP, Jest/Vitest, pytest, Go, mocha.
// max: quanti nomi al più (Infinity per l'attribuzione dei rossi, che li confronta tutti)
// il testo fino al primo punto in cui l'espressione trova qualcosa (senza spazi in coda)
// pytest: il nome prima di « - messaggio», anche con spazi o « - » dentro i parametri («test_p[hello world]», «[9 - 4]»):
// le parentesi quadre si contano (tempo lineare). null se non ha la forma di un nome (percorso, poi parametri facoltativi).
function pyName(rest) {
  let d = 0, end = rest.length;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === '[') d++; else if (c === ']' && d > 0) d--; else if (d === 0 && c === ' ' && rest.startsWith(' - ', i)) { end = i; break; }
  }
  const n = rest.slice(0, end).trim();
  return /^[^\s[\]]+(?:\[.*\])?$/.test(n) ? n : null;
}
// un nodo di pytest: «file.py::test…» o un file .py (errori di raccolta); non «(failures=1)» di unittest
const pyNode = n => n.includes('::') || n.replace(/\[.*$/, '').endsWith('.py');
const cutAt = (s, re) => { const i = s.search(re); return (i < 0 ? s : s.slice(0, i)).trimEnd(); };
function failedTestNames(tail, max = NAMES_MAX) {
  // (D16) per l'attribuzione (max Infinity) i nomi restano interi: tagliati, due test con lo stesso inizio sarebbero uno
  const names = [], add = n => { n = max === Infinity ? oneLine(n) : clip(oneLine(n), 150); if (n && !names.includes(n)) names.push(n); };
  for (const raw of String(tail || '').replace(ANSI, '').split(/\r?\n/)) {
    const s = raw.trim();
    let m;
    // (D11) senza un «.+?» seguito da un gruppo facoltativo con spazi: il pezzo finale si toglie dopo, in tempo lineare
    if ((m = /^not ok \d+\s*-?\s*(.+)$/.exec(s))) add(cutAt(m[1], /\s#/));
    else if ((m = /^FAILED\s+(.+)$/.exec(s)) && (m[2] = pyName(m[1])) && pyNode(m[2])) add(m[2]);
    // pytest: errori di setup/teardown delle fixture o di raccolta («ERROR tests/x.py::test_y - …», «ERROR tests/x.py»)
    // (D12) senza «\S+» seguito da «::\S+», che torna indietro in tempo quadratico
    // (D15) un nome a parte, « (error)»: lo stesso test può fallire e avere il teardown in errore (due esiti, due voci), e
    // la completezza dei nomi si misura su falliti + errori
    else if ((m = /^ERROR\s+(.+)$/.exec(s)) && (m[2] = pyName(m[1])) && pyNode(m[2])) add(`${m[2]} (error)`);
    else if ((m = /^--- FAIL:\s+(\S+)/.exec(s))) add(m[1]);
    else if ((m = /^(?:✖|×|✗|✕)\s+(.+)$/.exec(s)) && (m[1] = m[1].trimEnd().replace(/\s\(?\d+(?:\.\d+)?\s?m?s\)?$/, '').trimEnd()) && !/^(failing tests|fail(ed)?)\b:?$/i.test(m[1]) && !/^\d+ problems? \(/.test(m[1])) add(m[1]);
    else if ((m = /^●\s+(.+)$/.exec(s)) && !/^Console$/.test(m[1])) add(m[1]);
    else if ((m = /^FAIL\s+(.+)$/.exec(s))) {
      const n = cutAt(m[1].trimEnd(), /\s\[[^\]]*\]$/);
      // (D14) la riga di un file di jest, anche lento («FAIL src/a.test.js (5.21 s)») o con il nome del progetto («FAIL  web
      // src/a.test.js»): resta solo il percorso, che non conta come test (attribution.js distinctTests)
      // (MAAT-01) anche la riga del pacchetto di go con la durata in coda («FAIL	example.com/shop	0.012s»): prima la durata
      // restava nel nome e lo stesso pacchetto, rosso sul ramo e con la task, sembrava un test diverso
      const f = / [>›] /.test(n) ? null : n.replace(/\s\(\d+(?:\.\d+)? ?m?s\)$/, '').replace(/\s\d+(?:\.\d+)?m?s$/, '').split(/\s+/).pop();
      add(f && /[\\/]|\.[A-Za-z]{1,4}$/.test(f) ? f : n);
    }
  }
  return names.slice(0, max);
}

// La richiesta intera: la prima riga (confermata o cambiata), il contesto, cosa ci si aspetta. Mai oltre MAX.
function request(fix, instruction) {
  const head = oneLine(instruction || fix.instruction);
  const end = L('Trova la causa e correggila con una modifica il più piccola possibile, senza toccare altro; poi verifica che il problema non ci sia più (rifai i test, se ci sono).');
  let ctx = fix.context;
  const room = MAX - head.length - end.length - 4;
  if (ctx.length > room) ctx = ctx.slice(0, Math.max(0, room - 2)) + '\n…';
  return `${head}\n\n${ctx}\n\n${end}`;
}

// Dalla selezione: file:righe, il codice, e i problemi che VS Code segnala in quelle righe.
function fromSelection({ file, start, end, code, language = '', diagnostics = [] }) {
  const loc = where(file, start, end);
  const parts = [L('Dove: {0}', loc), L('Codice selezionato:'), fence(clipCode(code), language)];
  if (diagnostics.length) parts.push(L('Problemi segnalati da VS Code in queste righe:'), diagList(diagnostics, file));
  return { kind: 'selection', instruction: L('Correggi il codice in {0}', loc), context: parts.join('\n'), summary: L('Con il codice selezionato ({0}).', loc) };
}

// Dalle diagnostiche (Problemi o lampadina): l'elenco, e le righe di codice intorno alla prima se ci sono.
// snippet: { start (1-based), code }.
function fromDiagnostics({ file, diagnostics, snippet = null, language = '' }) {
  const list = diagnostics.slice().sort((a, b) => (a.severity || 0) - (b.severity || 0) || a.line - b.line);
  const first = list[0];
  const instruction = list.length === 1 ? L('Correggi il problema in {0}: {1}', where(file, first.line), clip(oneLine(first.message), 120))
    : L('Correggi i {0} problemi segnalati in {1}', list.length, file);
  const parts = [L('Problemi segnalati da VS Code:'), diagList(list, file)];
  const near = snippet && String(snippet.code || '').replace(/\s+$/, '');
  if (near) parts.push(L('Il codice intorno ({0}):', where(file, snippet.start, snippet.start + near.split('\n').length - 1)), fence(clipCode(near), language));
  return { kind: 'diagnostics', instruction, context: parts.join('\n'), summary: list.length === 1 ? L('Con il problema e il codice intorno.') : L('Con {0} problemi di {1}.', list.length, file) };
}

// Da test rossi: di una task (taskTitle) o della prova insieme (together: titoli nell'ordine di unione).
function fromTests({ taskTitle = null, together = null, suite = null, command = '', tail = '', passed = null, failed = null }) {
  const names = failedTestNames(tail);
  const instruction = together ? L('Fai tornare verdi i test che falliscono unendo le task pronte')
    : taskTitle ? L('Fai tornare verdi i test di «{0}»', clip(taskTitle, 80)) : L('Fai tornare verdi i test');
  const parts = [];
  if (together && together.length) parts.push(L('I test sono rossi solo unendo queste task, in quest\'ordine: {0}.', together.join(' → ')));
  if (suite) parts.push(L('Suite: {0}', suite));
  if (command) parts.push(L('Comando: {0}', clip(command, 300)));
  const counts = [failed ? L('{0} falliti', failed) : '', passed != null ? L('{0} passati', passed) : ''].filter(Boolean).join(', ');
  if (counts) parts.push(L('Esito: {0}', counts));
  if (names.length) parts.push(L('Test falliti:'), names.map(n => `- ${n}`).join('\n'));
  const t = usefulTail(tail);
  if (t) parts.push(L('Ultime righe dell\'uscita:'), fence(t));
  return { kind: 'tests', instruction, context: parts.join('\n'), names, summary: names.length ? L('Con i test falliti ({0}) e la coda dell\'uscita.', names.length) : L('Con la coda dell\'uscita dei test.') };
}

// Da dove viene il codice da correggere (una task non ancora unita, la prova insieme), in testa al contesto: la cartella
// della correzione parte da lì, e l'agente lo deve sapere.
function withOrigin(fix, text) { return text ? { ...fix, context: `${text}\n${fix.context}` } : fix; }

// Il ciclo test → correzione → test (TEST_FIX_MAX giri al più): dopo una corsa dei test, che cosa fare.
// state: { n, tree, ok, names, at } salvato in .maat/studio/test-fix.json (o null); run: { ok, tree, names }.
// → { action: 'fix' | 'stopSame' | 'stopMax' | 'green' | 'none', state }
// - verdi: il ciclo è chiuso, il numero di giri resta (lo si mostra: «verdi dopo N giri»);
// - rossi su un codice nuovo: un altro giro; rossi sullo stesso codice dell'ultimo giro (Claude non ha cambiato niente,
//   per esempio perché il guasto non c'entra con la task): ci si ferma, rimandare gli stessi errori sarebbe un giro a vuoto;
// - TEST_FIX_MAX giri senza verdi: ci si ferma e lo si dice.
const TEST_FIX_MAX = 5;
function nextTestFix(state, run, { max = TEST_FIX_MAX, now = Date.now() } = {}) {
  let st = state && typeof state === 'object' && !state.ok ? state : { n: 0, tree: null };
  // fermato, poi il codice è cambiato (l'hai toccato tu, o Claude dopo «Chiedi a Claude»): si riparte da capo
  if (st.stopped && run.tree && st.tree !== run.tree) st = { n: 0, tree: null };
  const n = Number(st.n) || 0;
  if (run.ok) return { action: n ? 'green' : 'none', state: n ? { n, tree: run.tree || null, ok: true, names: [], at: now } : null };
  const names = Array.isArray(run.names) ? run.names.slice(0, 8) : [];
  // fermo: lo stato ricorda il codice su cui si è fermato, così rifare i test sullo stesso codice non riparte, e il motivo resta
  if (st.stopped) return { action: st.stopped === 'max' ? 'stopMax' : 'stopSame', state: { ...st, names, at: now } };
  if (n && run.tree && st.tree === run.tree) return { action: 'stopSame', state: { ...st, names, stopped: 'same', at: now } };
  if (n >= max) return { action: 'stopMax', state: { ...st, tree: run.tree || st.tree || null, names, stopped: 'max', at: now } };
  return { action: 'fix', state: { n: n + 1, tree: run.tree || null, ok: false, names, at: now } };
}

// ---------- la firma di un fallimento (MAAT-01) ----------
// Lo stesso nome non basta: «checkout» rosso sul ramo per un valore atteso diverso e «checkout» rosso con la task per un
// TypeError sono due guasti. La firma di un test rosso è il testo diagnostico che il runner stampa per lui (tipo e
// messaggio dell'errore, atteso e ricevuto, codice d'errore), normalizzato solo in ciò che cambia senza cambiarne il
// senso: colori, durate, ore e date, la cartella di lavoro (la task e la prova di riferimento girano in cartelle
// diverse), numeri di riga e colonna, righe di stack e di codice, indirizzi esadecimali. Niente confronti approssimati:
// due firme sono uguali solo se il testo normalizzato è identico (hash). Formati: pytest (righe «E» della sezione del
// test), jest (blocco «● …»), vitest (blocco «FAIL file > … > nome»), TAP / node --test (blocco YAML), spec («✖ nome» e
// righe rientrate), go («--- FAIL: TestX» e righe rientrate, o quelle dopo «=== RUN TestX»). Un nome senza blocco o con
// un blocco vuoto non ha firma (il confronto diventa incerto, attribution.js).
const crypto = require('crypto');
const SIG_SHORT = 120, SIG_KEYS_MAX = 5000, SIG_LINE_MAX = 4000, SIG_BLOCKS_MAX = 50;
const NAME_SEP = /\s+[>›]\s+|::/;
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// la cartella di lavoro com'è scritta nelle uscite: così com'è, con le barre dell'altro sistema, raddoppiate (JSON di
// Windows), e il percorso reale (macOS: /var → /private/var)
function dirVariants(dir) {
  const out = new Set();
  const add = d => {
    d = String(d || '').replace(/[\\/]+$/, '');
    if (d.length < 4) return;
    for (const v of [d, d.replace(/\\/g, '/'), d.replace(/\//g, '\\'), d.replace(/[\\/]/g, '\\\\')]) out.add(v);
  };
  if (dir) { add(dir); try { add(require('fs').realpathSync(dir)); } catch { /* com'è */ } }
  return [...out].sort((a, b) => b.length - a.length);
}
// la radice temporanea e la sua prima cartella (quella casuale) solo se dopo c'è altro: un file messo direttamente lì
// resta col suo nome; il resto del percorso resta sempre (file diversi, errori diversi): /tmp/…, /var/folders/… (macOS), …\AppData\Local\Temp\…
// e la cartella temporanea di questo sistema
const TMP_PATH = (() => {
  const roots = ['/tmp/', '/var/tmp/', '/private/var/folders/', '/var/folders/', require('os').tmpdir()].map(x => x.replace(/[\\/]+$/, ''));
  // dalla più lunga (ciclo 2: su macOS os.tmpdir() è dentro /var/folders e deve vincere lei)
  const alts = [...new Set(roots)].filter(x => x.length > 3).sort((a, b) => b.length - a.length).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\\|\//g, '[\\\\/]'));
  // la radice comincia una parola (inizio, spazio, apice, parentesi, =, :): non «test/tmp/a.js» a metà di un percorso
  return new RegExp(`(?<=^|[\\s'"(=:])(?:${alts.join('|')}|[A-Za-z]:[\\\\/](?:[^\\s'"\\\\/]+[\\\\/])*?AppData[\\\\/]Local[\\\\/]Temp)(?:[\\\\/][^\\s'"\\\\/]*(?=[\\\\/]))?`, process.platform === 'win32' ? 'gi' : 'g');
})();
function sigNormalizer(dir) {
  const vs = dirVariants(dir);
  const reDir = vs.length ? new RegExp(vs.map(escRe).join('|'), process.platform === 'win32' ? 'gi' : 'g') : null;
  return raw => {
    let s = String(raw).replace(ANSI, '');
    if (reDir) s = s.replace(reDir, '<dir>');
    return s
      .replace(/\bmaat-(?:studio-insieme|unione)-[\w-]+/g, '<tmp>')
      // cartelle temporanee che cambiano a ogni corsa (revisione E: pytest-of-u/pytest-41, mkdtemp, %TEMP%): con loro lo
      // stesso errore sembrava diverso a ogni corsa. Numeri, id e porte no: renderebbero uguali errori diversi.
      .replace(/\bpytest-of-[^\s/\\]+[/\\]pytest-\d+/g, '<tmp>')
      .replace(TMP_PATH, '<tmp>')
      .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<data>')
      .replace(/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, '<ora>')
      .replace(/\b0x[0-9a-fA-F]{4,}\b/g, '0x…')
      .replace(/(\.[A-Za-z]\w{0,5}):\d+(?::\d+)?/g, '$1:N')
      .replace(/, line \d+/g, ', line N')
      .replace(/\(\d+(?:\.\d+)?\s?(?:ms|s|µs|ns|m)\)/g, '(…)')
      .replace(/\s+/g, ' ').trim();
  };
}
// righe che non dicono l'errore ma dove è successo: stack (JS, Python), posizione di vitest, riquadri di codice
const SIG_DROP = [/^at\s/, /^File ".*", line \d+/, /^❯\s/, /^>?\s*\d+\s*\|/, /^\|(?:\s|$)/, /node:internal[\\/]/, /^\^+$/, /^~+$/];
// chiavi del blocco YAML di TAP che descrivono l'errore (le altre: durata, posizione, stack)
const TAP_KEEP = new Set(['error', 'message', 'expected', 'actual', 'found', 'wanted', 'code', 'name', 'operator', 'failureType', 'type']);
const indentOf = l => l.length - l.trimStart().length;
const shortName = n => n.trimEnd().replace(/\s\(?\d+(?:\.\d+)?\s?m?s\)?$/, '').trimEnd();
// Un lettore a righe (in streaming, studio.js runCommand): line(l) per ogni riga, done() alla fine → { blocks, full }.
// full = false se un limite è stato superato (troppi test, blocchi o righe lunghissime).
function sigParser({ dir = null } = {}) {
  const norm = sigNormalizer(dir);
  const blocks = new Map();
  let cur = null, full = true;
  const suites = new Set();
  const close = () => {
    if (!cur) return;
    if (cur.suite && !cur.n) push('(suite: sottotest falliti)');
    const rec = { h: cur.n ? cur.hash.digest('hex').slice(0, 16) : null, s: cur.s2 || cur.s, bad: cur.bad };
    for (const k of cur.keys) {
      if (!blocks.has(k)) { if (blocks.size >= SIG_KEYS_MAX) { full = false; continue; } blocks.set(k, []); }
      const a = blocks.get(k);
      if (a.length < SIG_BLOCKS_MAX) a.push(rec); else full = false;
    }
    cur = null;
  };
  const open = (keys, kind, indent) => { close(); cur = { keys, kind, indent, hash: crypto.createHash('sha1'), n: 0, s: '', bad: false, yaml: -1, keep: false }; };
  const push = text => { const s = norm(text); if (!s) return; cur.hash.update(s + '\n'); cur.n++; if (!cur.s) cur.s = clip(s, SIG_SHORT); };
  const content = t => { if (!SIG_DROP.some(re => re.test(t))) push(t); };
  function line(raw0) {
    const raw = String(raw0 == null ? '' : raw0).replace(ANSI, '').replace(/\r$/, '');
    if (raw.length > SIG_LINE_MAX) { if (cur) cur.bad = true; return; }
    const s = raw.trim();
    let m;
    // ---- inizi di blocco ----
    if ((m = /^_{3,} (.+?) _{3,}$/.exec(s))) {
      const h = m[1];
      const k = (m = /^ERROR at (?:setup|teardown|call) of (.+)$/.exec(h)) ? 'pyerr:' + m[1] : (m = /^ERROR collecting (.+)$/.exec(h)) ? 'pycoll:' + m[1] : 'py:' + h;
      return open([k], 'py', 0);
    }
    if ((m = /^=== (?:RUN|CONT)\s+(\S+)/.exec(s))) return open(['gopre:' + m[1]], 'ind', indentOf(raw));
    if (cur && cur.kind === 'py') {
      if (/^={3,}/.test(s)) return close();
      if ((m = /^E(?:\s+(.*))?$/.exec(raw))) push(m[1] || '');
      return;
    }
    if ((m = /^●\s+(.+)$/.exec(s))) return /^Console$/.test(m[1]) ? open([], 'skip', 0) : open(['n:' + oneLine(m[1])], 'jest', 0);
    if ((m = /^FAIL\s+(.+)$/.exec(s))) {
      const n = cutAt(m[1].trimEnd(), /\s\[[^\]]*\]$/);
      if (!/ [>›] /.test(n)) return close(); // la riga di un file (jest)
      const k = 'n:' + oneLine(n);
      // vitest raggruppa i test con lo stesso errore: più righe FAIL di fila, poi un errore solo per tutti
      if (cur && cur.kind === 'vt' && !cur.n) { cur.keys.push(k); return; }
      return open([k], 'vt', 0);
    }
    if ((m = /^(\s*)not ok \d+\s*-?\s*(.+)$/.exec(raw))) return open(['n:' + oneLine(cutAt(m[2].trim(), /\s#/))], 'tap', m[1].length);
    // node --test, spec: «▶ suite» apre una suite; il suo «✖ suite (…)» senza righe sotto vuol dire «sottotest falliti»
    // (le firme dei sottotest dicono quali e come)
    if ((m = /^(\s*)▶\s+(.+)$/.exec(raw))) { suites.add(`${m[1].length}\n${shortName(m[2])}`); return close(); }
    if ((m = /^(\s*)(?:✖|×|✗|✕)\s+(.+)$/.exec(raw))) {
      const n = shortName(m[2]);
      if (!n || /^(failing tests|fail(ed)?)\b:?$/i.test(n) || /^\d+ problems? \(/.test(n)) return close();
      open(['n:' + oneLine(n)], 'ind', m[1].length);
      cur.suite = suites.has(`${m[1].length}\n${n}`);
      return;
    }
    if ((m = /^(\s*)--- FAIL:\s+(\S+)/.exec(raw))) return open(['n:' + m[2]], 'ind', m[1].length);
    if (!cur) return;
    // ---- dentro un blocco ----
    if (cur.kind === 'skip') { if (/^(?:PASS|FAIL)\s|^(?:Test Suites|Tests|Snapshots|Time):/.test(s)) close(); return; }
    if (cur.kind === 'jest') {
      if (/^(?:PASS|FAIL)\s|^(?:Test Suites|Tests|Snapshots|Time):|^Summary of all failing tests|^Ran all test suites/.test(s)) return close();
      if (s) content(s);
      return;
    }
    if (cur.kind === 'vt') {
      if (/⎯{3,}/.test(s) || /^(?:Test Files|Tests|Duration|Start at|Snapshots)\s/.test(s)) return close();
      if (s) content(s);
      return;
    }
    if (cur.kind === 'tap') {
      if (/^(?:not )?ok \d+/.test(s) || /^# /.test(s) || /^\d+\.\.\d+$/.test(s)) return close();
      if (cur.yaml < 0) { if (s === '---') cur.yaml = indentOf(raw); else if (s && indentOf(raw) <= cur.indent) close(); return; }
      if (!s) return;
      const i = indentOf(raw);
      if (s === '...' && i <= cur.yaml) return close();
      if (i <= cur.yaml && (m = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(s))) {
        cur.keep = TAP_KEEP.has(m[1]);
        // per i messaggi, la forma breve è il testo dell'errore (anche dalla prima riga di un blocco «error: |-»)
        cur.msg = !cur.s2 && (m[1] === 'error' || m[1] === 'message');
        if (cur.keep) push(`${m[1]}: ${m[2] || ''}`);
        if (cur.msg && m[2] && !/^[|>][-+]?$/.test(m[2])) { cur.s2 = clip(norm(m[2]).replace(/^(['"])(.*)\1$/, '$2'), SIG_SHORT); cur.msg = false; }
        return;
      }
      if (i > cur.yaml && cur.keep) { content(s); if (cur.msg) { cur.s2 = clip(norm(s), SIG_SHORT); cur.msg = false; } }
      return;
    }
    // ind: le righe più rientrate della testata
    if (!s) return;
    if (indentOf(raw) <= cur.indent) return close();
    content(s);
  }
  return { line, lost() { full = false; }, done() { close(); return { blocks, full }; } };
}
// la chiave di pytest per un nome «file.py::Classe::test[param]»: la testata della sezione è «Classe.test[param]»
function pyKey(n) {
  let err = false;
  if (/ \(error\)$/.test(n)) { err = true; n = n.slice(0, -8); }
  const i = n.indexOf('::');
  if (i < 0) return err ? 'pycoll:' + n : null;
  return (err ? 'pyerr:' : 'py:') + n.slice(i + 2).split('::').join('.');
}
const isPyName = n => / \(error\)$/.test(n) || pyNode(n);
const leafOf = n => String(n).split(NAME_SEP).pop().trim();
// La firma di ogni nome: { nome: { h, s } } (h: hash del testo normalizzato, s: la sua prima riga, per i messaggi). Un
// nome senza firma non compare. Più blocchi con lo stesso nome (lo stesso test stampato due volte, test omonimi in
// suite diverse): l'insieme delle loro firme. Un nome di pytest che due test condividono (stessa funzione in due file)
// non ha firma: non si sa quale sezione sia la sua. Un nome senza blocco suo (jest «✕ nome», vitest «× nome») prende i
// blocchi con la stessa foglia.
function resolveSigs(names, parsed) {
  const { blocks } = parsed || { blocks: new Map() };
  const out = {};
  const pyCount = new Map();
  for (const n of names) { const k = isPyName(n) ? pyKey(n) : null; if (k) pyCount.set(k, (pyCount.get(k) || 0) + 1); }
  const byLeaf = new Map();
  for (const [k, list] of blocks) if (k.startsWith('n:')) { const l = leafOf(k.slice(2)); if (!byLeaf.has(l)) byLeaf.set(l, []); byLeaf.get(l).push(...list); }
  const pick = list => {
    if (!list || !list.length) return undefined;
    if (list.some(r => r.bad)) return null;
    const ne = list.filter(r => r.h);
    if (!ne.length) return undefined;
    const hs = [...new Set(ne.map(r => r.h))].sort();
    return hs.length === 1 ? { h: hs[0], s: ne[0].s } : { h: crypto.createHash('sha1').update(hs.join(',')).digest('hex').slice(0, 16), s: clip(`${ne[0].s} (+${hs.length - 1})`, SIG_SHORT + 8) };
  };
  for (const n of names) {
    let r;
    if (isPyName(n)) { const k = pyKey(n); r = k && pyCount.get(k) === 1 ? pick(blocks.get(k)) : null; }
    else {
      r = pick(blocks.get('n:' + n));
      if (r === undefined) r = pick(blocks.get('gopre:' + n));
      if (r === undefined) r = pick(byLeaf.get(leafOf(n)));
    }
    if (r) out[n] = r;
  }
  return out;
}
// Le firme di un'uscita intera (non in streaming): per le uscite salvate senza firme.
function failureSignatures(text, names, opts = {}) {
  const p = sigParser(opts);
  for (const l of String(text || '').split(/\r?\n/)) p.line(l);
  return resolveSigs(names || failedTestNames(text, Infinity), p.done());
}

module.exports = { withOrigin, fromSelection, fromDiagnostics, fromTests, request, usefulTail, failedTestNames, nextTestFix, TEST_FIX_MAX, MAX, CODE_MAX, DIAG_MAX, sigParser, resolveSigs, failureSignatures, sigNormalizer };

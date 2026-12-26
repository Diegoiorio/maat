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
const oneLine = s => String(s || '').replace(/\s*\r?\n\s*/g, ' ').trim();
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
function failedTestNames(tail, max = NAMES_MAX) {
  const names = [], add = n => { n = clip(oneLine(n), 150); if (n && !names.includes(n)) names.push(n); };
  for (const raw of String(tail || '').replace(ANSI, '').split(/\r?\n/)) {
    const s = raw.trim();
    let m;
    if ((m = /^not ok \d+\s*-?\s*(.+?)(?:\s+#.*)?$/.exec(s))) add(m[1]);
    else if ((m = /^FAILED\s+(\S+?)(?:\s+-\s+.*)?$/.exec(s))) add(m[1]);
    else if ((m = /^--- FAIL:\s+(\S+)/.exec(s))) add(m[1]);
    else if ((m = /^(?:✖|×|✗|✕)\s+(.+?)(?:\s+\(?\d+(?:\.\d+)?\s*m?s\)?)?$/.exec(s)) && !/^(failing tests|fail(ed)?)\b:?$/i.test(m[1])) add(m[1]);
    else if ((m = /^●\s+(.+)$/.exec(s)) && !/^Console$/.test(m[1])) add(m[1]);
    else if ((m = /^FAIL\s+(.+?)(?:\s+\[.*\])?$/.exec(s))) add(m[1]);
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

module.exports = { withOrigin, fromSelection, fromDiagnostics, fromTests, request, usefulTail, failedTestNames, nextTestFix, TEST_FIX_MAX, MAX, CODE_MAX, DIAG_MAX };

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
    else if ((m = /^FAIL\s+(.+)$/.exec(s))) add(failLineName(m[1]));
  }
  return names.slice(0, max);
}
// il nome di una riga «FAIL …» (jest, vitest, go)
// (D14) la riga di un file di jest, anche lento («FAIL src/a.test.js (5.21 s)») o con il nome del progetto («FAIL  web
// src/a.test.js»): resta solo il percorso, che non conta come test (attribution.js distinctTests)
// (MAAT-01) anche la riga del pacchetto di go con la durata in coda («FAIL	example.com/shop	0.012s»): prima la durata
// restava nel nome e lo stesso pacchetto, rosso sul ramo e con la task, sembrava un test diverso
function failLineName(rest) {
  const n = cutAt(rest.trimEnd(), /\s\[[^\]]*\]$/);
  const f = / [>›] /.test(n) ? null : n.replace(/\s\(\d+(?:\.\d+)? ?m?s\)$/, '').replace(/\s\d+(?:\.\d+)?m?s$/, '').split(/\s+/).pop();
  return f && /[\\/]|\.[A-Za-z]{1,4}$/.test(f) ? f : n;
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
// senso. Formati: pytest (righe «E» della sezione del test), jest (blocco «● …»), vitest (blocco «FAIL file > … >
// nome»), TAP / node --test (blocco YAML), spec («✖ nome» e righe rientrate), go («--- FAIL: TestX» e righe rientrate, o
// quelle dopo «=== RUN TestX»). Un nome senza blocco o con un blocco vuoto non ha firma (il confronto diventa incerto,
// attribution.js).
// (0.19.5, MAAT-01) Due impronte per blocco, e una versione:
// - h, «stretta»: tolto solo ciò che ha una prova di struttura di cambiare senza cambiare il guasto (ciclo 2 della
//   revisione: una riga del messaggio non si tocca per la sua sola forma): colori, la cartella di lavoro e quelle
//   temporanee, le righe di stack nella forma completa («at f (file:N:N)», «at file:N:N», «File "…", line N, in f», «❯
//   file:N:N» di vitest, la traccia di una goroutine), i riquadri di codice dei runner (righe numerate consecutive con
//   il segno «^» sotto, o dopo il «❯ file:N:N» della stessa riga), le intestazioni del runner (la posizione in testa al
//   rapporto di go, una riga fatta solo di «file:N»), le rappresentazioni di Python e dei Mock nella forma esatta dei
//   loro oggetti (mai fra apici), i registri nella riga «[signal …]» di un panic di go. Tutto il resto resta: righe
//   che cominciano con «at » o con un numero e «|», posizioni, date, orari, durate, esadecimali dentro il messaggio. In
//   più il file del primo punto dello stack, senza riga;
// - l, «larga»: in più date, orari, esadecimali, posizioni, numeri di riga dei riquadri, segni «^» e durate ovunque, e
//   gli spazi, ma mai dentro un valore (un testo fra apici, o una riga d'asserzione: atteso, ricevuto, «!==», diff «+ /
//   -»: lì solo date, orari e indirizzi di memoria); senza il file dello stack.
// h uguale: lo stesso errore. h diversa e l uguale: forse lo stesso, forse no (incerto). l diversa: un altro errore.
// Il file del test, a parte (f): «test at file:N:N» del riepilogo spec, «location» di TAP, la riga «FAIL file» di jest
// sopra i blocchi, il pacchetto di go sotto («FAIL pacchetto»). Un nome senza file che compare anche fra i test passati o
// saltati della stessa corsa non ha firma: c'è un omonimo e non si sa quale dei due sia rosso (attribution.js confronta
// i file).
// Prima (v1) date, orari ed esadecimali sparivano ovunque: «'0x1234' !== '0xFFFF'» e «'0x5678' !== '0xFFFF'» erano lo
// stesso errore e la task passava per «già presente».
// SIG_VERSION in ogni firma: firme di un'altra versione (o senza) non si confrontano (incerto), qualunque cache le tenga.
// (ciclo 15) v4: il rientro relativo, le righe vuote interne e gli spazi in coda nell'impronta stretta; t (troncata)
const SIG_VERSION = 4;
const crypto = require('crypto');
const SIG_SHORT = 120, SIG_KEYS_MAX = 5000, SIG_LINE_MAX = 4000, SIG_BLOCKS_MAX = 50;
// (ciclo 15) i segni con cui il runner accorcia da sé un errore: la parte nascosta può essere diversa, la firma è troncata
// (t: mai «già presente»). node --test spec (assert e util.inspect: «...» da solo su una riga, «… Lines skipped»,
// «... N more items», «... N more characters»); pytest («...Full output truncated (N lines hidden)»). TAP stampa
// actual ed expected per intero e Jest non accorcia: lì nessun segno
const NODE_TRUNC = /^\.\.\.$|\.\.\. Lines skipped$|\.\.\. \d+ more (?:items?|characters?|bytes?|lines?)\b/;
const PY_TRUNC = /^\.\.\.Full output truncated \(\d+ lines? hidden\)/;
// (ciclo 16) util.inspect oltre la sua profondità (spec stampa così le proprietà dell'errore, actual ed expected): al
// posto del contenuto «[Object]», «[Array]», «[Object: null prototype]» o il nome della classe («[Map]», «[URL]»), e
// «[Getter]», «[Setter]», «[Getter/Setter]» al posto del valore di un accessore, fuori dagli apici (non «[ERR_X]:»,
// «[Function: f]», «[Circular *1]»). (ciclo 19) Conta in qualunque punto dell'errore, senza eccezioni: nemmeno il diff
// di assert garantisce che actual ed expected siano interi (il test può riassegnarli o aggiungere proprietà), quindi
// anche un rosso identico con valori profondi resta incerto (un giro di correzione in più, mai un falso «già presente»)
const INSPECT_DEPTH = /(?:^|[\s:,{([])\[(?:[A-Za-z_$][\w$]*(?:: null prototype)?|Getter\/Setter)\](?=$|[\s,}\])])/;
const inspectDepth = s => quoteSplit(s).some(([t, q]) => !q && INSPECT_DEPTH.test(t));
// (ciclo 7) il file di un test rosso letto per gli omonimi possibili: al più questi byte (ciclo 8: e in tutto per corsa)
const TEST_FILE_MAX = 1e6, TEST_BYTES_MAX = 8e6, RAW_SCAN_MAX = 64e6;
// (ciclo 8) Le stringhe fra apici di un sorgente JavaScript e quante volte compare ciascuna (senza gli escape), in un
// solo passaggio lineare: commenti // e /* */ saltati, stringhe '…' e "…" con escape, template `…` senza ${…} contati
// (quelli con ${…} attraversati con le loro espressioni). Non sicuro (stringa o commento non chiuso, a capo in una
// stringa fra apici semplici o doppi) ⇒ null: il conteggio è sconosciuto.
// (ciclo 10) Il valore contato è quello che vede il runner: escape decodificati come JavaScript (\x, \u, \u{…}, \n…,
// continuazione di riga; nei template CRLF ⇒ LF), poi righe tagliate e unite come i nomi stampati (oneLine: spazi in
// testa e in coda tolti). (ciclo 11) Gli ottali legacy (\0–\377) come JavaScript non stretto, \8 e \9 d'identità;
// un escape che non si sa decodificare con certezza (\x o \u malformati, oltre U+10FFFF) ⇒ null.
const LIT_ESC = /\\(u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([0-3][0-7]{0,2}|[4-7][0-7]?)|\r\n|[\s\S])/g;
const LIT_CHR = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '\n': '', '\r': '', '\r\n': '', '\u2028': '', '\u2029': '' };
function decodeLiteral(s, tpl) {
  let bad = false;
  if (tpl) s = s.replace(/\r\n?/g, '\n');
  const v = s.indexOf('\\') < 0 ? s : s.replace(LIT_ESC, (all, e, cp, u4, x2, oc) => {
    if (cp !== undefined) { const c = parseInt(cp, 16); if (c > 0x10ffff) { bad = true; return ''; } return String.fromCodePoint(c); }
    if (u4 !== undefined || x2 !== undefined) return String.fromCharCode(parseInt(u4 !== undefined ? u4 : x2, 16));
    if (oc !== undefined) return String.fromCharCode(parseInt(oc, 8));
    if (e === 'u' || e === 'x') { bad = true; return ''; }
    return Object.prototype.hasOwnProperty.call(LIT_CHR, e) ? LIT_CHR[e] : e;
  });
  return bad ? null : v;
}
// (ciclo 11) Le forme con cui un runner può stampare il valore v di un letterale: quella di spec (righe tagliate e unite,
// come oneLine fa coi nomi stampati) e quelle di TAP, che scrive i caratteri di controllo e «\» e «#» con escape
// («\\t» o «\t» secondo la versione di node, «\\», «\#»). Ogni forma distinta conta una volta: forme di letterali
// diversi che coincidono fanno contare di più (omonimo possibile), mai di meno.
const TAP_CTL = { '\b': 'b', '\f': 'f', '\t': 't', '\n': 'n', '\r': 'r', '\v': 'v' };
// (ciclo 12) le forme di TAP non sono più corte del valore senza spazi ai bordi: oltre maxLen (il nome cercato più
// lungo) non servono e non si calcolano
function litForms(v, maxLen = Infinity) {
  const ctl = s => s.replace(/[\b\f\t\n\r\v]/g, c => '\\' + TAP_CTL[c]);
  const sl = s => s.replace(/\\/g, '\\\\'), hash = s => s.replace(/#/g, '\\#');
  const spec = /^\s|\s$|\n/.test(v) ? oneLine(v) : v;
  if (!/[\\#\b\f\t\n\r\v]/.test(v) || (maxLen < Infinity && v.trim().length > maxLen)) return [spec];
  return [...new Set([spec, oneLine(hash(sl(ctl(v)))), oneLine(hash(ctl(sl(v))))])];
}
function literalCounts(txt, maxLen = Infinity) {
  // (ciclo 12) m.spans: inizio e fine di ogni stringa contata, in ordine (la seconda lettura non le rilegge). (ciclo 13)
  // Due array di interi, non una Map, compattati alla fine (al più 4 byte per carattere del file); la seconda lettura
  // li libera appena usati
  const m = new Map(), n = txt.length, tpl = [], spans = { starts: [], ends: [] };
  let unsure = false;
  const add = v => { if (v == null) unsure = true; else for (const f of litForms(v, maxLen)) m.set(f, (m.get(f) || 0) + 1); };
  // il corpo di un template da j: fino al « ` » di chiusura (end) o a «${» (un'espressione)
  const unesc = (a, b, t) => decodeLiteral(txt.slice(a, b), t);
  const body = j => {
    const a = j;
    for (;;) {
      if (j >= n) return null;
      const d = txt[j];
      if (d === '\\') { j += 2; continue; }
      if (d === '`') return { j: j + 1, v: unesc(a, j, true), end: true };
      if (d === '$' && txt[j + 1] === '{') return { j: j + 2, v: '', end: false };
      j++;
    }
  };
  let i = 0, depth = 0;
  while (i < n) {
    const c = txt[i];
    if (c === '/' && txt[i + 1] === '/') { const e = txt.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    if (c === '/' && txt[i + 1] === '*') { const e = txt.indexOf('*/', i + 2); if (e < 0) return null; i = e + 2; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) return null;
        const d = txt[j];
        if (d === '\\') { j += txt[j + 1] === '\r' && txt[j + 2] === '\n' ? 3 : 2; continue; }
        if (d === c) break;
        if (d === '\n') return null;
        j++;
      }
      spans.starts.push(i); spans.ends.push(j); add(unesc(i + 1, j)); i = j + 1; continue;
    }
    // un template, o la fine di un'espressione «${…}» che lo riprende
    if (c === '`' || (c === '}' && tpl.length && tpl[tpl.length - 1] === depth)) {
      const cont = c === '}';
      if (cont) tpl.pop();
      const r = body(i + 1);
      if (!r) return null;
      if (!cont && r.end) { spans.starts.push(i); spans.ends.push(r.j - 1); add(r.v); }
      if (!r.end) tpl.push(depth);
      i = r.j; continue;
    }
    if (c === '{') depth++; else if (c === '}') depth--;
    i++;
  }
  if (tpl.length || unsure) return null;
  m.spans = { starts: Int32Array.from(spans.starts), ends: Int32Array.from(spans.ends) };
  return m;
}
// (ciclo 11) La seconda lettura, senza sintassi: da OGNI apice, virgolette o backtick del file (anche dentro commenti,
// regex o altre stringhe) fino al primo uguale non preceduto da «\», con le stesse regole dello scanner (a capo vietato
// fra apici e virgolette, template senza ${…}) e la stessa decodifica. Ogni letterale vero inizia a uno di quei caratteri
// senza escape, quindi qui c'è anche lui (se lo scanner, ingannato da una regex, apre una stringa da un apice con
// escape, le due letture differiscono: sconosciuto). Un carattere è «con
// escape» se lo precede un numero dispari di «\» (non dipende da dove parte la lettura: l'inizio è un apice), quindi la
// fine di ogni lettura è il primo apice senza escape che segue, trovato con puntatori che avanzano soltanto. Le
// stringhe decodificate in tutto sono al più LOOSE_WORK volte il file (più un margine): oltre ⇒ null (sconosciuto).
// Con wanted (un Set di nomi) si contano solo quelli: un tratto senza «\», senza a capo e senza spazi ai bordi vale
// sé stesso (e le forme di TAP, se ha «#» o caratteri di controllo, sono più lunghe), quindi se la sua lunghezza non è
// quella di un nome cercato (o supera la più lunga) si salta senza decodificarlo.
const LOOSE_WORK = 8;
// (ciclo 12) Con counted (gli m.spans dello scanner) si contano solo le letture che lo scanner non ha già contato,
// identiche per costruzione (stessa fine, stessa decodifica): il risultato è ciò che la seconda lettura vede IN PIÙ, e
// le due letture coincidono se è zero. Se lo scanner ha aperto una stringa da un apice con escape (una regex lo ha
// ingannato) la seconda lettura non può coincidere: null.
function looseLiteralCounts(txt, wanted = null, counted = null) {
  const m = new Map(), n = txt.length;
  const lens = wanted && new Set([...wanted].map(s => s.length)), maxLen = wanted ? Math.max(0, ...lens) : 0, WS = /\s/;
  // uno spazio per String.prototype.trim (come \s): il confronto col codice evita la regex nei casi comuni
  const isWS = (s, k) => { const c = s.charCodeAt(k); return c === 32 || (c >= 9 && c <= 13) || (c > 127 && WS.test(s[k])); };
  const at = (c, k) => { const x = txt.indexOf(c, k); return x < 0 ? n : x; };
  let bs = -1, nl = -1, cr = -1;
  const escaped = k => { let b = 0; while (k - 1 - b >= 0 && txt[k - 1 - b] === '\\') b++; return b % 2 === 1; };
  // il prossimo «c» senza escape da k in poi (per «\n» anche «\<CR><LF>» è una continuazione)
  const nextFree = (c, k) => {
    for (let x = txt.indexOf(c, k); x >= 0; x = txt.indexOf(c, x + 1)) {
      if (!escaped(x) && !(c === '\n' && txt[x - 1] === '\r' && escaped(x - 1))) return x;
    }
    return n;
  };
  let work = 0;
  for (const q of ["'", '"', '`']) {
    const stop = q === '`' ? '${' : '\n';
    // (ciclo 13) i puntatori del filtro veloce valgono per un tipo di apice: si azzerano a ogni passata
    bs = -1; nl = -1; cr = -1;
    let end = -1, brk = -1, k = 0;
    for (let i = txt.indexOf(q); i >= 0; i = txt.indexOf(q, i + 1)) {
      // (ciclo 13) gli inizi dello scanner sono in ordine come gli i di una passata: k avanza soltanto
      if (counted) while (k < counted.starts.length && counted.starts[k] < i) k++;
      const sp = counted && counted.starts[k] === i ? k : -1;
      // (ciclo 12) l'apertura di un letterale vero non è mai preceduta da «\» (dispari): da lì nessuna lettura, così le
      // virgolette con escape di un JSON fra virgolette non fanno ripartire letture sovrapposte (lavoro lineare)
      if (escaped(i)) { if (sp >= 0) return null; continue; }
      if (end <= i) end = nextFree(q, i + 1);
      if (brk <= i) brk = stop === '\n' ? nextFree('\n', i + 1) : nextFree('$', i + 1);
      while (stop === '${' && brk < end && txt[brk + 1] !== '{') brk = nextFree('$', brk + 1);
      if (end >= n || brk < end || (sp >= 0 && counted.ends[sp] === end)) continue;
      if (wanted && !lens.has(end - i - 1)) {
        if (bs <= i) bs = at('\\', i + 1);
        if (nl <= i) nl = at('\n', i + 1);
        if (cr <= i) cr = at('\r', i + 1);
        if (bs > end && nl > end && cr > end) {
          // senza «\» né a capo: la forma di spec è il tratto senza gli spazi ai bordi, quelle di TAP non più corte
          let a = i + 1, b = end;
          while (a < b && isWS(txt, a)) a++;
          while (b > a && isWS(txt, b - 1)) b--;
          if (b - a > maxLen || (!lens.has(b - a) && !/[#\b\f\t\v]/.test(txt.slice(a, b)))) continue;
        }
      }
      if ((work += end - i) > LOOSE_WORK * n + 1e6) return null;
      const v = decodeLiteral(txt.slice(i + 1, end), q === '`');
      if (v != null) for (const f of litForms(v, wanted ? maxLen : Infinity)) if (!wanted || wanted.has(f)) m.set(f, (m.get(f) || 0) + 1);
    }
  }
  return m;
}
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
// indirizzi di memoria, solo dove il contesto dice che lo sono, e mai fra apici (un testo fra apici è un valore)
// (ciclo 2) nella forma esatta che stampa il linguaggio: CPython «<mod.Foo object at 0x7f3a2b1c4d50>», «<function f at
// 0x…>» (un indirizzo vero ha almeno 8 cifre); unittest.mock «<MagicMock name='x' id='140234…'>» (solo le classi di
// unittest.mock e un id(): non l'«<OrderMock id='100001'>» di chi scrive il test)
// (ciclo 3) solo le forme di CPython: «<x.Foo object at …>», «<function f at …>», «<built-in method f of X object at …>»,
// «<generator object f at …>», «<coroutine object …>», «<frame at …>», «<cell at …>», «<code object f at …>»: non un
// testo come «<Symbol main at 0x00401000>»
const MEM_PY = /(<(?:[\w.]+ object|(?:generator|coroutine|async_generator|code) object [\w.<>]+|function [\w.<>]+|built-in method [\w.]+ of [\w.]+ object|frame|cell) at )0x[0-9a-fA-F]{8,}>/g;
const MEM_MOCK = /(<(?:NonCallable)?(?:Magic|Async|Property|Threading)?Mock(?: (?:name|spec|spec_set)='[^'<>]*')* id=')\d{9,}'>/g;
const MEM_GO = /\b0xc0[0-9a-f]{8}\b/g;                          // go: un puntatore nello heap (0xc000012345), solo larga
// go: i registri, solo nella riga del segnale di un panic, com'è stampata dal runtime
const SIGNAL_LINE = /^\[signal SIG[A-Z]+: [^\]]*\bpc=0x[0-9a-f]+\]$/;
const MEM_REGS = /\b(pc|sp|fp|lr)=0x[0-9a-f]+/g;
// la posizione nel codice: un file sorgente seguito da riga (e colonna); «example.com:8080» o «a.json:3» non lo sono
const SRC_EXT = '(?:[cm]?[jt]sx?|py|go|rb|rs|java|kts?|scala|c|cc|cpp|cxx|h|hh|hpp|cs|fs|php|swift|exs?|erl|vue|svelte|dart|lua|pl|sh)';
// (ciclo 2) solo nelle intestazioni: la posizione in testa al rapporto di go (head, la decide il lettore dal rientro),
// la riga di Python «File "…", line N[, in f]» intera. Una posizione dentro il messaggio resta (solo la larga la toglie:
// incerto); (ciclo 3) anche una riga fatta solo di «file:N» (un elenco di posizioni nel messaggio).
const GO_HEAD = /^([\w.-]+\.go):\d+(?=: )/;
const PY_FRAME = /^(File "[^"]+"), line \d+((?:, in \S.*)?)$/;
// una riga che porta valori dell'asserzione: atteso / ricevuto, confronti, diff «+ … / - …», messaggi di assert
const VALUE_LINE = /^[-+?](?:\s|$)|\b(?:expected|actual|received|found|wanted|got|want|assert\w*)\b|!==|===|!=|==|\bto (?:equal|be|deep|strictly|have|contain|match|include|throw)/i;
// I pezzi di una riga fuori e dentro gli apici: [[testo, fraApici], …]. Un apice apre solo dopo un separatore (non
// «don't») e chiude prima di un non-alfanumerico; senza chiusura non è un apice. Tempo lineare: un apice senza chiusura
// vuol dire che non ce ne sono più nemmeno per quelli dopo.
const QUOTE_OPEN = /[\s([{=:,<>!+\-|]/;
function quoteSplit(s) {
  const out = [], none = {};
  let last = 0, i = 0;
  while (i < s.length) {
    const c = s[i];
    if ((c === "'" || c === '"' || c === '`') && !none[c] && (i === 0 || QUOTE_OPEN.test(s[i - 1]))) {
      let j = i + 1, end = -1;
      while ((j = s.indexOf(c, j)) >= 0) { if (s[j - 1] !== '\\' && !/\w/.test(s[j + 1] || '')) { end = j; break; } j++; }
      if (end < 0) { none[c] = true; i++; continue; }
      if (i > last) out.push([s.slice(last, i), false]);
      out.push([s.slice(i, end + 1), true]);
      last = i = end + 1;
      continue;
    }
    i++;
  }
  if (last < s.length) out.push([s.slice(last), false]);
  return out;
}
const outsideQuotes = (s, f, inside = t => t) => quoteSplit(s).map(([t, q]) => (q ? inside(t) : f(t))).join('');
// re → to solo per i punti trovati che cominciano fuori dagli apici (un Mock «<MagicMock id='1'>» comincia fuori)
function replaceOutside(s, re, to) {
  if (!re.test(s)) { re.lastIndex = 0; return s; }
  re.lastIndex = 0;
  const q = []; let p = 0;
  for (const [t, isq] of quoteSplit(s)) { if (isq) q.push([p, p + t.length]); p += t.length; }
  const one = new RegExp(re.source, re.flags.replace('g', ''));
  return s.replace(re, (m, ...a) => { const off = a[a.length - 2]; return q.some(([x, y]) => off >= x && off < y) ? m : m.replace(one, to); });
}
// la sola impronta larga: quello che può cambiare senza cambiare il guasto, ma non si riconosce con certezza. In un
// valore (fra apici, riga d'asserzione) solo date e orari, che possono venire dall'orologio («ricevuto: <adesso>»):
// esadecimali, numeri, posizioni e durate di un valore sono il valore
const looseClock = t => t
  .replace(/\b\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<data>')
  .replace(/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, '<ora>');
// in un valore: anche un indirizzo di memoria (fra apici o in una riga d'asserzione può essere il valore: incerto)
const looseValue = t => looseClock(t).replace(/( at )0x[0-9a-fA-F]{4,}>/g, '$10x…>').replace(MEM_GO, '0x…');
const looseRules = t => looseValue(t)
  .replace(/\b0x[0-9a-fA-F]{4,}\b/g, '0x…')
  .replace(/(\.[A-Za-z]\w{0,5}):\d+(?::\d+)?/g, '$1:N')
  .replace(/, line \d+/g, ', line N')
  .replace(/\(\d+(?:\.\d+)?\s?(?:ms|s|µs|ns|m)\)/g, '(…)')
  // (ciclo 2) quello che la stretta non toglie più per la sola forma: righe di riquadro non riconosciute, segni «^ ~»
  .replace(/^(>?\s*)\d+(\s*\|)/, '$1N$2')
  .replace(/^\|?\s*[\^~]+\s*$/, '^');
// n(riga) → l'impronta stretta; n.both(riga) → [stretta, larga] (la larga viene dalla stretta: stretta uguale ⇒ larga uguale)
function sigNormalizer(dir) {
  const vs = dirVariants(dir);
  const reDir = vs.length ? new RegExp(vs.map(escRe).join('|'), process.platform === 'win32' ? 'gi' : 'g') : null;
  const strict = (raw, head = false) => {
    let s = String(raw).replace(ANSI, '');
    if (reDir) s = s.replace(reDir, '<dir>');
    s = s
      .replace(/\bmaat-(?:studio-insieme|unione)-[\w-]+/g, '<tmp>')
      // cartelle temporanee che cambiano a ogni corsa (revisione E: pytest-of-u/pytest-41, mkdtemp, %TEMP%): con loro lo
      // stesso errore sembrava diverso a ogni corsa. Numeri, id e porte no: renderebbero uguali errori diversi.
      .replace(/\bpytest-of-[^\s/\\]+[/\\]pytest-\d+/g, '<tmp>')
      .replace(TMP_PATH, '<tmp>');
    s = s.trim();
    const value = VALUE_LINE.test(s);
    // (ciclo 1) indirizzi di memoria mai fra apici; i registri solo nella riga del segnale di un panic. Niente ora del
    // logger né durata in coda: «10:00:00 is already booked» o «too short (500ms)» possono essere il messaggio.
    // (ciclo 2) un puntatore di go nemmeno fuori (solo la larga: «got 0xc000012345» può essere il valore); le posizioni
    // solo nelle intestazioni (head: la posizione in testa al rapporto di go, riconosciuta dal lettore)
    s = replaceOutside(replaceOutside(s, MEM_PY, '$10x…>'), MEM_MOCK, '$1…\'>');
    if (SIGNAL_LINE.test(s)) s = s.replace(MEM_REGS, '$1=0x…');
    if (head) s = s.replace(GO_HEAD, '$1:N');
    s = s.replace(PY_FRAME, '$1, line N$2');
    return { s, value };
  };
  const n = raw => strict(raw).s;
  n.both = (raw, head = false) => {
    const { s, value } = strict(raw, head);
    return [s, (value ? looseValue(s) : outsideQuotes(s, looseRules, looseValue)).replace(/\s+/g, ' ').trim()];
  };
  return n;
}
// (ciclo 4) la radice di un percorso normalizzato: «<dir>/…» la cartella di lavoro, assoluto altrove (o «?/…»: radice
// ignota), relativo alla cartella in cui gira il runner
const rootOf = p => (/^<dir>\//.test(p) ? 'dir' : /^(?:\/|[A-Za-z]:\/|<tmp>|\/\/|\?\/)/.test(p) ? 'abs' : 'rel');
// (ciclo 5) un URL file:// (moduli ES: «file:///srv/My%20App%20(v2)/t.test.js», «file:///C:/Lavori/t.test.js») come
// percorso: senza schema e decodificato; se non si decodifica resta com'è (anche un URL con un host). Anche la forma
// breve «file:/srv/My%20App/t.test.js» del «test at» di node 18
const unUrl = p => {
  const m = /^file:(?:\/\/(?:localhost)?)?(\/.*)$/i.exec(String(p));
  if (!m) return String(p);
  let s = m[1];
  try { s = decodeURIComponent(s); } catch { /* com'è */ }
  return /^\/[A-Za-z]:[\\/]/.test(s) ? s.slice(1) : s;
};
// righe che non dicono l'errore ma dove è successo, solo nella loro forma completa (ciclo 2: «at index 3», «3 | x» o
// «| a | b |» in un messaggio sono il messaggio): un punto dello stack di JS («at f (file:N:N)», «at async f (…)»,
// «at file:N:N», «at f (<anonymous>)», «at f (native)»), la posizione di vitest («❯ file:N:N», «❯ f file:N:N»),
// l'intestazione interna di node («node:internal/…:N»). I riquadri di codice si riconoscono a parte (codeFrame).
// (ciclo 3) Il percorso può avere spazi, parentesi e lettere di ogni alfabeto («D:\Lavori\Progetto (2024)\…», «/srv/u/My
// Projects/…»), ma deve essere il file di un sorgente JavaScript (o «node:…»): «at 10:20:30», «at index 3» o «at
// config.yaml:3:5» non lo sono. Fra parentesi la posizione è tutto fino a «:N:N)» in fondo alla riga. Anche i punti
// senza file che node stampa da sé: «(<anonymous>)», «(native)», «at async Promise.all (index N)», «eval at …».
const JS_SRC = /\.(?:[cm]?[jt]sx?|vue|svelte|coffee|astro)$/;
const isSrcPath = (p, paren) => /^node:\S+$/.test(p) || (JS_SRC.test(p) && (/^(?:file:\/\/|\/|[A-Za-z]:[\\/]|\\\\)/.test(p) || /[\\/]/.test(p) || (paren && !/\s/.test(p))));
// → undefined (non è una riga di stack) · { file: null } (punto senza file) · { file, line, fn } (ciclo 4: anche la riga
// e il nome della funzione)
function stackInfo(t) {
  // (ciclo 8) spec stampa l'errore con util.inspect: con proprietà proprie l'ultima riga dello stack finisce con « {»
  t = String(t).replace(/ \{$/, '');
  if (/^at (?:async )?Promise\.(?:all|allSettled|any|race) \(index \d+\)$/.test(t)) return { file: null };
  let m = /^at (?:async )?(?:new )?(\S.*?) \((.+)\)$/.exec(t);
  if (m) {
    if (/^(?:<anonymous>|native|unknown location)$/.test(m[2]) || /^eval at .+, \S+:\d+:\d+$/.test(m[2])) return { file: null };
    const p = /^(.+):(\d+):\d+$/.exec(m[2]);
    return p && isSrcPath(p[1], true) ? { file: p[1], line: +p[2], fn: m[1] } : undefined;
  }
  m = /^at (?:async )?(.+):(\d+):\d+$/.exec(t);
  return m && isSrcPath(m[1], false) ? { file: m[1], line: +m[2], fn: null } : undefined;
}
const stackFile = t => { const i = stackInfo(t); return i === undefined ? undefined : i.file; };
// il nome di funzione di un punto dello stack, se ce l'ha (non «Object.<anonymous>», non «eval»)
const fnName = f => { const n = String(f || '').replace(/^(?:async|new) /, '').replace(/ \[as [^\]]*\]$/, '').trim(); return !n || /<anonymous>|^eval$|\s/.test(n) ? null : n; };
// la posizione di vitest («❯ file:N:N», «❯ f file:N:N») e l'intestazione interna di node
const VITEST_AT = /^❯ (?:\S+ )?(\S.*?):(\d+):\d+$/;
const SIG_DROP = [t => stackFile(t) !== undefined, t => VITEST_AT.test(t), t => /^node:internal[\\/]\S*:\d+$/.test(t)];
// le righe di un riquadro di codice di jest e vitest: «> 12 |     expect(a)», «13 | …», «5| …», e il segno «|    ^»
const FRAME_NUM = /^(?:>\s*)?(\d+)\s*\|/;
const FRAME_MARK = /^\|\s*[\^~]+\s*$/;
// (ciclo 3) un riquadro vero, solo nei blocchi dei runner che lo stampano e dove lo stampano: numeri crescenti; jest
// (ciclo 4) con una sola riga «>», e il numero di quella riga è la riga del punto dello stack subito sotto (jest mostra
// la riga del primo punto: un riquadro di un parser nel messaggio ha i numeri dell'input, non quelli dello stack);
// vitest subito dopo la sua posizione «❯ file:N:N» con la stessa riga N, col segno o con numeri consecutivi. Altrimenti
// (anche un riquadro di Babel nel testo di un errore di node --test) le righe sono del messaggio.
function codeFrame(buf, kind, at, next) {
  const nums = buf.map(t => FRAME_NUM.exec(t)).filter(Boolean).map(m => +m[1]);
  if (!nums.length || nums.some((x, i) => i && x <= nums[i - 1])) return false;
  const mark = buf.some(t => FRAME_MARK.test(t));
  if (kind === 'jest') {
    const gt = buf.filter(t => /^>/.test(t)), si = next != null ? stackInfo(next) : undefined;
    return gt.length === 1 && !!si && !!si.file && !/node_modules|^node:/.test(si.file) && +FRAME_NUM.exec(gt[0])[1] === si.line;
  }
  if (kind === 'vt') return at != null && nums.includes(at) && (mark || nums.every((x, i) => !i || x === nums[i - 1] + 1));
  return false;
}
// chiavi del blocco YAML di TAP che descrivono l'errore (le altre: durata, posizione, stack)
const TAP_KEEP = new Set(['error', 'message', 'expected', 'actual', 'found', 'wanted', 'code', 'name', 'operator', 'failureType', 'type']);
const indentOf = l => l.length - l.trimStart().length;
// (ciclo 11) spec: la durata in coda e una direttiva dopo la durata («(0.2ms) # SKIP»); mai un « #» dentro il nome.
// TAP scrive il «#» del nome come «\#»: lì un « #» è la direttiva. (ciclo 12) La durata può stare da sola sulla riga
// dopo la testata (nome che finisce con un a capo): le righe arrivano già tagliate, quindi senza spazio davanti
const SPEC_TAIL = /(\s\(\d+(?:\.\d+)?m?s\))\s#.*$/, SPEC_DUR = /(?:^|\s)\(\d+(?:\.\d+)?m?s\)$/;
const shortName = n => n.trimEnd().replace(/\s\(?\d+(?:\.\d+)?\s?m?s\)?$/, '').trimEnd();
// Un lettore a righe (in streaming, studio.js runCommand): line(l) per ogni riga, done() alla fine → { blocks, full }.
// full = false se un limite è stato superato (troppi test, blocchi o righe lunghissime).
function sigParser({ dir = null } = {}) {
  const norm = sigNormalizer(dir);
  const blocks = new Map();
  let cur = null, full = true;
  const suites = new Set();
  // (0.19.5) i nomi che vengono da una riga «FAIL file» (jest) o «FAIL pacchetto» (go): non sono test e non hanno firma.
  // Gli altri nomi con la forma di un file («✖ x.js») sono test, e senza firma il confronto è incerto (attribution.js)
  const files = new Set();
  // (ciclo 2) i nomi dei test passati o saltati (per gli omonimi senza file); il file del prossimo «✖» (spec: «test at
  // file:N:N» del riepilogo), quello dei blocchi di jest (la riga «FAIL file» sopra), i blocchi di go in attesa del loro
  // pacchetto (la riga «FAIL pacchetto» / «ok pacchetto» sotto)
  // (ciclo 3) passati con il loro file quando si sa (jest: sotto la riga «PASS|FAIL file»), altrimenti ''; la posizione
  // del test («file:N:N»: spec «test at», TAP «location») per distinguere omonimi nello stesso file
  const passed = new Map();
  let nextFile = null, nextPos = null, jestFile = null, goWait = [], specRuns = 0;
  const unq = p => String(p).replace(/^(['"])(.*)\1$/, '$2');
  const fileOf = p => norm(unUrl(unq(p)).replace(/:\d+(?::\d+)?$/, '')).replace(/\\/g, '/');
  const posOf = p => { const m = /^(.*):(\d+):(\d+)$/.exec(unq(p)); return m ? `${fileOf(m[1])}:${m[2]}:${m[3]}` : null; };
  const close = () => {
    if (!cur) return;
    flush();
    if (cur.suite && !cur.n) push('(suite: sottotest falliti)');
    // (ciclo 1) il file del primo punto dello stack, senza riga, solo nell'impronta stretta: omonimi in file diversi;
    // (ciclo 4) con TAP il primo punto dello stack, se c'è, come con spec (altrimenti il file del test). Nell'impronta la
    // funzione e il nome del file; il percorso (w) a parte, confrontato secondo la radice come i file del test
    const frame = cur.frameT || cur.frame;
    if (cur.n && frame) cur.hash.update('@' + frame.t + '\n');
    // (ciclo 4) il file del test di spec («test at», relativo alla cartella in cui gira node) ancorato alla cartella di
    // lavoro con un punto dello stack che lo contiene: «test/index.test.js» → «<dir>/packages/a/test/index.test.js»
    if (cur.f && cur.fr && rootOf(cur.f) === 'rel') {
      const full = (cur.paths || []).find(x => x.endsWith('/' + cur.f) && rootOf(x) !== 'rel');
      if (full) { if (cur.p) cur.p = full + cur.p.slice(cur.f.length); cur.f = full; cur.fr = false; }
    }
    const rec = { h: cur.n ? cur.hash.digest('hex').slice(0, 16) : null, l: cur.n ? cur.loose.digest('hex').slice(0, 16) : null, s: cur.s2 || cur.s, bad: cur.bad, f: cur.f || null, p: cur.p || null, fr: !!cur.fr, w: cur.n && frame ? frame.w : null, t: !!cur.trunc || !!cur.depth };
    if (cur.go) goWait.push(rec);
    for (const k of cur.keys) {
      if (!blocks.has(k)) { if (blocks.size >= SIG_KEYS_MAX) { full = false; continue; } blocks.set(k, []); }
      const a = blocks.get(k);
      if (a.length < SIG_BLOCKS_MAX) a.push(rec); else full = false;
    }
    cur = null;
  };
  const open = (keys, kind, indent) => { close(); nextFile = nextPos = null; cur = { keys, kind, indent, hash: crypto.createHash('sha1'), loose: crypto.createHash('sha1'), n: 0, s: '', bad: false, yaml: -1, keep: false, fb: null, at: null, f: null, p: null, base: null, blank: 0, trunc: false }; };
  // (ciclo 15) la forma della riga nell'impronta stretta: il rientro relativo al blocco (quello di struttura del reporter
  // tolto: la prima riga del valore), le righe vuote prima e gli spazi in coda. «items:\n  - a» e «items:\n    - a»
  // sono valori diversi; la larga non li vede (incerto)
  const lay = (i, tail = '') => {
    if (cur.base == null) cur.base = i;
    const r = i - cur.base, b = cur.blank;
    cur.blank = 0;
    return (b ? b + '¶' : '') + (r ? r + '→' : '') + (tail ? JSON.stringify(tail) + '⇥' : '');
  };
  const tailOf = r => r.slice(r.trimEnd().length);
  const add = (text, head, pre = '') => { const [s, l] = norm.both(text, head); if (!s) return; cur.hash.update(pre + s + '\n'); cur.loose.update(l + '\n'); cur.n++; if (!cur.s) cur.s = clip(s, SIG_SHORT); };
  // le righe di un possibile riquadro di codice aspettano la prima riga che non lo è: riquadro vero ⇒ fuori; altrimenti
  // sono del messaggio, nell'ordine
  // (ciclo 5) jest disegna il riquadro sul primo punto fuori dalle dipendenze ma stampa prima quelli di node_modules (e
  // di node): il riquadro aspetta, intanto quelle righe dello stack non entrano nella firma
  const depFrame = t => { const si = stackInfo(t); return si !== undefined && (!si.file || /node_modules|^node:|^internal[\\/]/.test(si.file)); };
  const flush = next => { const b = cur && cur.fb; if (!b) return; if (next != null && cur.kind === 'jest' && depFrame(next)) return; cur.fb = null; if (!codeFrame(b.map(x => x.t), cur.kind, cur.at, next)) for (const x of b) add(x.t, false, x.pre); cur.at = null; };
  const push = (text, head, pre) => { flush(); add(text, head, pre); };
  // il punto dello stack («at f (src/a.js:3:5)», «❯ src/a.test.js:3:5»), fuori da node e dalle dipendenze.
  // (ciclo 4) { t: funzione e nome del file, nell'impronta stretta (lo stesso messaggio da total() o da discount() non
  // è provato lo stesso errore: la larga non lo vede, incerto); w: il percorso normalizzato («<dir>/packages/a/index.js»
  // nella cartella di lavoro riconosciuta, relativo com'è stampato, assoluto altrove), confrontato da attribution.js
  // come i file del test: «packages/a/…» ≠ «packages/b/…»; un'uscita salvata riletta senza la cartella (assoluto) vale
  // per suffisso }
  const baseOf = p => String(p).split(/[\\/]/).pop();
  const fullOf = p => norm(unUrl(p)).replace(/\\/g, '/');
  const frameOf = t => {
    const v = VITEST_AT.exec(t), si = v ? { file: v[1], fn: null } : stackInfo(t);
    if (!si || !si.file || /^node:|node_modules|^internal[\\/]|^<anonymous>$/.test(si.file)) return null;
    const fn = fnName(si.fn), w = fullOf(si.file);
    return { t: (fn ? fn + ' ' : '') + baseOf(w), w };
  };
  const content = (t, head, pre = '') => {
    if ((cur.kind === 'jest' || cur.kind === 'vt') && (FRAME_NUM.test(t) || FRAME_MARK.test(t))) { (cur.fb || (cur.fb = [])).push({ t, pre }); return; }
    flush(t);
    cur.at = null;
    if (!SIG_DROP.some(f => f(t))) return push(t, head, pre);
    if (!cur.frame) cur.frame = frameOf(t);
    const sf = stackFile(t);
    if (sf && (cur.paths || (cur.paths = [])).length < 30) cur.paths.push(fullOf(sf));
    // vitest: «❯ file:N:N» e subito sotto il riquadro della riga N
    const m = VITEST_AT.exec(t);
    cur.at = m ? +m[2] : null;
  };
  function line(raw0) {
    const raw = String(raw0 == null ? '' : raw0).replace(ANSI, '').replace(/\r$/, '');
    if (raw.length > SIG_LINE_MAX) { if (cur) cur.bad = true; return; }
    const s = raw.trim();
    let m;
    // (ciclo 2) i test passati o saltati, per nome (TAP «ok N - nome», spec «✔ nome (…)», «﹣ nome # SKIP», ✓ di
    // jest e vitest): la riga non cambia il resto della lettura
    if ((m = /^\s*ok \d+\s*-?\s*(.+)$/.exec(raw)) || (m = /^\s*(?:✔|✓|√|﹣)\s+(.+)$/.exec(raw))) { const p = shortName(/^\s*ok /.test(raw) ? cutAt(m[1].trim(), /\s#/) : m[1].trim().replace(SPEC_TAIL, '$1')); if (p) { const k = oneLine(p); if (!passed.has(k)) passed.set(k, new Set()); passed.get(k).add(jestFile || ''); } }
    // ---- inizi di blocco ----
    // spec: «test at a.test.js:2:1» sopra il «✖ nome» del riepilogo
    if ((m = /^(?:test|suite) at (.+?:\d+:\d+)$/.exec(s))) { close(); nextFile = fileOf(m[1]); nextPos = posOf(m[1]); return; }
    // spec: un riepilogo per ogni esecuzione di node --test (più esecuzioni: un monorepo, «cd …» nel comando)
    if (/^ℹ tests \d+$/.test(s)) specRuns++;
    if ((m = /^_{3,} (.+?) _{3,}$/.exec(s))) {
      const h = m[1];
      const k = (m = /^ERROR at (?:setup|teardown|call) of (.+)$/.exec(h)) ? 'pyerr:' + m[1] : (m = /^ERROR collecting (.+)$/.exec(h)) ? 'pycoll:' + m[1] : 'py:' + h;
      return open([k], 'py', 0);
    }
    if ((m = /^=== (?:RUN|CONT)\s+(\S+)/.exec(s))) { open(['gopre:' + m[1]], 'ind', indentOf(raw)); cur.go = true; return; }
    if (cur && cur.kind === 'py') {
      if (/^={3,}/.test(s)) return close();
      // (ciclo 15) dopo «E» il rientro del valore conta (relativo alla prima riga «E» del blocco), come le righe vuote
      if ((m = /^E(?:(\s+)(.*))?$/.exec(raw))) {
        const t = (m[2] || '').trim();
        if (!t) cur.blank++;
        else { if (PY_TRUNC.test(t)) cur.trunc = true; push(t, false, lay(m[1].length, tailOf(raw))); }
      }
      return;
    }
    if ((m = /^●\s+(.+)$/.exec(s))) { if (/^Console$/.test(m[1])) return open([], 'skip', 0); open(['n:' + oneLine(m[1])], 'jest', 0); cur.f = jestFile; return; }
    // go: il pacchetto sotto i suoi blocchi («ok» se passa: allora non ce ne sono)
    if ((m = /^(?:FAIL|ok)\s+(\S+)\s+(?:\d+(?:\.\d+)?s|\(cached\)|\[[^\]]*\])\s*$/.exec(s)) && (close(), goWait.length)) { for (const r of goWait) r.f = m[1]; goWait = []; }
    if ((m = /^PASS\s+(.+)$/.exec(s))) jestFile = fileOf(oneLine(failLineName(m[1])));
    if ((m = /^FAIL\s+(.+)$/.exec(s))) {
      const n = cutAt(m[1].trimEnd(), /\s\[[^\]]*\]$/);
      if (!/ [>›] /.test(n)) {
        // (ciclo 1) un file che non parte (vitest « FAIL  src/a.test.js [ src/a.test.js ]»): il blocco che segue è la sua
        // firma; un pacchetto di go che non compila («[build failed]», «[setup failed]»): nessuna firma (incerto). Solo le
        // altre righe di file (jest, go con la durata) non sono test
        const br = /\s\[\s*([^\]]*?)\s*\]$/.exec(m[1].trimEnd()), fn = oneLine(failLineName(m[1]));
        if (br && br[1] === fn) return open(['n:' + fn], 'vt', 0);
        if (!(br && /^(?:build|setup) failed$/.test(br[1]))) files.add(fn);
        close();
        jestFile = fileOf(fn);
        return;
      }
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
      const f = nextFile, p = nextPos;
      open(['n:' + oneLine(n)], 'ind', m[1].length);
      // (ciclo 11) spec, nome su più righe: la durata è in coda all'ultima riga del nome, non sulla testata
      cur.cont = /✖/.test(raw.slice(0, m[1].length + 1)) && !SPEC_DUR.test(m[2]);
      cur.suite = suites.has(`${m[1].length}\n${n}`);
      cur.f = f;
      cur.p = p;
      cur.fr = !!f;
      return;
    }
    if ((m = /^(\s*)--- FAIL:\s+(\S+)/.exec(raw))) { open(['n:' + m[2]], 'ind', m[1].length); cur.go = true; return; }
    if (!cur) return;
    // ---- dentro un blocco ----
    if (cur.kind === 'skip') { if (/^(?:PASS|FAIL)\s|^(?:Test Suites|Tests|Snapshots|Time):/.test(s)) close(); return; }
    if (cur.kind === 'jest') {
      if (/^(?:PASS|FAIL)\s|^(?:Test Suites|Tests|Snapshots|Time):|^Summary of all failing tests|^Ran all test suites/.test(s)) return close();
      if (s) content(s, false, lay(indentOf(raw), tailOf(raw))); else cur.blank++;
      return;
    }
    if (cur.kind === 'vt') {
      if (/⎯{3,}/.test(s) || /^(?:Test Files|Tests|Duration|Start at|Snapshots)\s/.test(s)) return close();
      if (s) content(s, false, lay(indentOf(raw), tailOf(raw))); else cur.blank++;
      return;
    }
    if (cur.kind === 'tap') {
      if (/^(?:not )?ok \d+/.test(s) || /^# /.test(s) || /^\d+\.\.\d+$/.test(s)) return close();
      if (cur.yaml < 0) { if (s === '---') cur.yaml = indentOf(raw); else if (s && indentOf(raw) <= cur.indent) close(); return; }
      if (!s) { cur.blank++; return; }
      const i = indentOf(raw);
      if (s === '...' && i <= cur.yaml) return close();
      if (i <= cur.yaml && (m = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(s))) {
        cur.keep = TAP_KEEP.has(m[1]);
        if (m[1] === 'location' && m[2]) { cur.f = fileOf(m[2]); cur.p = posOf(m[2]); if (!cur.frame) cur.frame = { t: baseOf(cur.f), w: cur.f }; }
        cur.stk = m[1] === 'stack';
        // per i messaggi, la forma breve è il testo dell'errore (anche dalla prima riga di un blocco «error: |-»)
        cur.msg = !cur.s2 && (m[1] === 'error' || m[1] === 'message');
        // (ciclo 2) il valore senza gli apici del YAML («error: 'x at a.js:3'»): sono la sintassi di TAP, non un valore
        // fra apici del messaggio; così lo stesso errore si legge come con spec (gli apici del messaggio restano)
        if (cur.keep) push(`${m[1]}: ${String(m[2] || '').replace(/^'((?:[^']|'')*)'$/, (x, v) => v.replace(/''/g, "'"))}`);
        if (cur.msg && m[2] && !/^[|>][-+]?$/.test(m[2])) { cur.s2 = clip(norm(m[2]).replace(/^(['"])(.*)\1$/, '$2'), SIG_SHORT); cur.msg = false; }
        return;
      }
      if (i > cur.yaml && cur.keep) { content(s, false, lay(i, tailOf(raw))); if (cur.msg) { cur.s2 = clip(norm(s), SIG_SHORT); cur.msg = false; } }
      // (ciclo 4) lo stack di TAP («f (file:N:N)», senza «at»): il primo punto fuori da node, come con spec
      if (i > cur.yaml && cur.stk && !cur.frameT) cur.frameT = frameOf('at ' + s);
      return;
    }
    // ind: le righe più rientrate della testata
    if (!s) { cur.blank++; return; }
    if (indentOf(raw) <= cur.indent) return close();
    // (ciclo 11) le righe che continuano il nome di spec: la loro ultima, con la durata, perde la durata; finisce
    // alla prima riga con la durata o a una che sembra già l'errore (stack, «…Error»)
    if (cur.cont) {
      const d = SPEC_DUR.exec(s);
      if (d) { cur.cont = false; const t = s.slice(0, d.index).trimEnd(); if (t) content(t, false, lay(indentOf(raw))); return; }
      if (/^at\s|Error\b/.test(s)) cur.cont = false;
    }
    // go: la posizione in testa al rapporto (t.Errorf), solo al primo rientro sotto la testata: le righe di
    // continuazione di un messaggio su più righe sono più rientrate e restano com'erano
    if (!cur.go && NODE_TRUNC.test(s)) cur.trunc = true;
    if (!cur.go && inspectDepth(s)) cur.depth = true;
    content(s, !!cur.go && indentOf(raw) === cur.indent + 4, lay(indentOf(raw), tailOf(raw)));
  }
  // (ciclo 4) omonimi nello stesso file: le posizioni dei test (spec, TAP) contano solo lì. Si sa se due rossi dello
  // stesso nome hanno posizioni diverse nello stesso file; se il nome è anche fra i passati (che con spec e TAP non
  // dicono il file) si guarda il file del test: il nome scritto fra apici due volte, o file illeggibile, o nome
  // costruito (zero volte) ⇒ omonimo possibile nello stesso file (hs). Un omonimo in un altro file è già distinto dal file.
  // (ciclo 7) Nessuna inferenza dal testo dei sorgenti per i test generati (un ciclo, un helper, una tabella di casi):
  // l'uscita del runner non li distingue, limite dichiarato. Omonimo certo nello stesso file (hc) solo se la corsa lo
  // dice: il nome passato nello stesso file (file noto). Per l'omonimo possibile (hs) resta la sola lettura del ciclo 4:
  // il file del test rosso, se il nome è anche fra i passati senza file (spec, TAP), letto al più una volta (file
  // regolare, al più TEST_FILE_MAX byte), con le stringhe fra apici contate in un solo passaggio.
  const lits = new Map();
  let scanned = 0, bytes = 0;
  const pathOf = f => (dir && f.startsWith('<dir>/') ? require('path').join(dir, f.slice(6)) : dir && rootOf(f) === 'rel' ? require('path').join(dir, f) : null);
  const literalsOf = p => {
    if (!lits.has(p)) {
      let txt = null;
      try { const st = require('fs').statSync(p); if (st.isFile() && st.size <= TEST_FILE_MAX && (bytes += st.size) <= TEST_BYTES_MAX) { txt = require('fs').readFileSync(p, 'utf8'); scanned++; } } catch { /* illeggibile */ }
      lits.set(p, txt == null ? null : { txt, m: literalCounts(txt, Math.max(0, ...[...wantedNames()].map(s => s.length))) });
    }
    return lits.get(p);
  };
  // (ciclo 11) Regola prudente: il conteggio vale un numero solo se le due letture del file danno lo stesso valore,
  // lo scanner con la sintassi (literalCounts) e quella senza sintassi (looseLiteralCounts, mai sotto lo scanner).
  // Se differiscono (una regex con «/*» o «//» che inganna lo scanner, il nome fra apici in un commento…), se lo
  // scanner non è sicuro o oltre il tetto di lavoro (RAW_SCAN_MAX caratteri per corsa) ⇒ sconosciuto (omonimo possibile).
  let raw = 0, wanted = null;
  // i nomi che si possono chiedere: i rossi con un file che sono anche fra i passati senza file
  const wantedNames = () => wanted || (wanted = new Set([...blocks.keys()].filter(k => k.startsWith('n:')).map(k => leafOf(k.slice(2))).filter(nm => passed.has(nm) && passed.get(nm).has(''))));
  const literalCount = (f, name) => {
    const p = pathOf(f), e = p && literalsOf(p);
    if (!e || !e.m) return -1;
    // conta solo se è 1 («nessun omonimo»): con lo scanner a 0 o a 2+ la seconda lettura non cambia l'esito
    if ((e.m.get(name) || 0) !== 1) return -1;
    if (e.loose === undefined) e.loose = (raw += e.txt.length) > RAW_SCAN_MAX ? null : looseLiteralCounts(e.txt, wantedNames(), e.m.spans);
    e.m.spans = null;
    if (!e.loose) return -1;
    // lo scanner dà 1: le letture coincidono se la seconda non vede altro
    return (e.loose.get(name) || 0) === 0 ? 1 : -1;
  };
  function sameFile() {
    for (const [k, list] of blocks) {
      if (!k.startsWith('n:')) continue;
      const name = leafOf(k.slice(2)), withP = list.filter(r => r.p && r.f);
      if (!withP.length) continue;
      const pf = passed.get(name);
      for (const r of withP) {
        r.hs = new Set(withP.filter(x => x.f === r.f).map(x => x.p)).size > 1;
        if (pf && pf.has(r.f)) r.hs = r.hc = true;
        else if (pf && pf.has('') && literalCount(r.f, name) !== 1) r.hs = true;
      }
    }
    // più esecuzioni di node --test: un file relativo non ancorato non dice da quale cartella (radice ignota)
    if (specRuns > 1) for (const list of blocks.values()) for (const r of list) if (r.fr && r.f && rootOf(r.f) === 'rel') { if (r.p) r.p = '?/' + r.p; r.f = '?/' + r.f; }
  }
  return { line, lost() { full = false; }, done() { close(); sameFile(); return { blocks, files, passed, full, scanned }; } };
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
// La firma di ogni nome: { nome: { v, h, l, s } } (v: SIG_VERSION; h e l: le impronte stretta e larga del testo
// normalizzato, s: la sua prima riga, per i messaggi). Un nome senza firma non compare. Più blocchi con lo stesso nome:
// lo stesso test stampato due volte (stessa impronta) ha quella firma; blocchi con impronte diverse (test omonimi in
// suite diverse, o lo stesso nome con errori diversi) non hanno firma (0.19.5: prima l'insieme delle impronte, e due
// omonimi con gli errori scambiati sembravano lo stesso rosso). Un nome di pytest che due test condividono (stessa
// funzione in due file) non ha firma: non si sa quale sezione sia la sua. Un nome senza blocco suo (jest «✕ nome»,
// vitest «× nome») prende i blocchi con la stessa foglia. Il nome di una riga «FAIL file» (jest, go) è { v, file: true }.
function resolveSigs(names, parsed) {
  const { blocks, files, passed } = parsed || { blocks: new Map() };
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
    if (ne.some(r => r.h !== ne[0].h)) return null;
    // (ciclo 2) i file del test (spec, TAP, jest, go): tutti quelli dei blocchi che lo dicono
    const f = [...new Set(ne.map(r => r.f).filter(Boolean))].sort();
    const p = [...new Set(ne.map(r => r.p).filter(Boolean))].sort();
    // (ciclo 4) il percorso del primo punto dello stack, se tutti i blocchi lo dicono
    const w = ne.every(r => r.w) ? [...new Set(ne.map(r => r.w))].sort() : [];
    return { v: SIG_VERSION, h: ne[0].h, l: ne[0].l, s: ne[0].s, ...(f.length ? { f } : {}), ...(p.length ? { p } : {}), ...(w.length ? { w } : {}), ...(ne.some(r => r.hs) ? { hs: true } : {}), ...(ne.some(r => r.hc) ? { hc: true } : {}), ...(ne.some(r => r.t) ? { t: true } : {}) };
  };
  // (ciclo 2) un nome rosso senza file che compare anche fra i passati o i saltati: un omonimo, e non si sa quale dei
  // due sia rosso (ramo rosso in a.test.js, task rossa in b.test.js, stesso errore) ⇒ nessuna firma. Il nome di pytest
  // e di vitest porta già il suo file.
  // (ciclo 3) con il file: un omonimo passato nello stesso file (jest: il file dei passati è noto) ⇒ nessuna firma. Con
  // la posizione del test (spec, TAP) la firma la porta sempre, con hs se c'è un omonimo possibile nello stesso file
  // (sigParser): attribution.js confronta le posizioni solo allora (ciclo 4: un omonimo in un altro file è già distinto
  // dal file, e la task può spostare il test).
  const withFile = new RegExp(`\\.${SRC_EXT}$`);
  const pass = n => (passed instanceof Map ? passed.get(n) : null) || null;
  const homonym = n => !withFile.test(String(n).split(NAME_SEP)[0].trim()) && !!(pass(n) || pass(leafOf(n)));
  for (const n of names) {
    let r;
    if (files && files.has(n) && !blocks.has('n:' + n)) r = { v: SIG_VERSION, file: true };
    else if (isPyName(n)) { const k = pyKey(n); r = k && pyCount.get(k) === 1 ? pick(blocks.get(k)) : null; }
    else {
      r = pick(blocks.get('n:' + n));
      if (r === undefined) r = pick(blocks.get('gopre:' + n));
      if (r === undefined) r = pick(byLeaf.get(leafOf(n)));
      if (r && !r.f && homonym(n)) r = null;
      else if (r && !r.p && r.f && pass(n) && (pass(n).has('') || r.f.some(f => pass(n).has(f)))) r = null;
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

module.exports = { rootOf, withOrigin, fromSelection, fromDiagnostics, fromTests, request, usefulTail, failedTestNames, nextTestFix, TEST_FIX_MAX, MAX, CODE_MAX, DIAG_MAX, sigParser, resolveSigs, failureSignatures, sigNormalizer, SIG_VERSION, literalCounts, looseLiteralCounts };

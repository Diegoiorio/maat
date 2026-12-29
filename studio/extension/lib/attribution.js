'use strict';
// Di chi sono i test rossi di una task (STUDIO-01, MAAT-01). Un fallimento è «preesistente» solo se lo stesso test, nella
// stessa suite, fallisce anche sul codice di riferimento senza la task (il ramo in cui si unirà, con le stesse suite e
// gli stessi comandi), PER LO STESSO ERRORE (la stessa firma diagnostica: tipo, messaggio, atteso e ricevuto, codice;
// lib/fix.js sigParser), E la suite con la task non sta peggio: non si ferma prima (meno test passati), non ha più falliti
// (un test parametrizzato che fallisce più volte), non esce in un altro modo. Nessuna deduzione dall'assenza di
// modifiche, né dal solo nome, uscita o numero: senza nomi confrontabili e completi, o con un guasto dell'ambiente
// (comando assente, processo ucciso, tempo scaduto) l'esito è «incerto», e una task incerta non si unisce da sola.
// Decisione deterministica: nessuna chiamata all'agente.
const FX = require('./fix');
const { L } = require('../media/i18n');

// I nomi dei test falliti di una suite, solo se completi: la coda dell'uscita può aver perso delle righe, e allora il
// numero dei falliti (dal riepilogo) supera i nomi trovati; senza riepilogo, un'uscita tagliata non dice quanti erano.
// null = non confrontabile.
// Quanti test distinti dice un elenco di nomi, contati per difetto: lo stesso rosso compare in più righe (vitest «× suite >
// A» e «FAIL file > suite > A», jest «✕ A», «● suite › A» e la riga del solo file). Si contano le foglie distinte (l'ultimo
// pezzo del nome) senza le righe di soli file: contare meno rende l'elenco «incompleto» (incerto), mai «completo» (D12).
const SEP = /\s+[>›]\s+|::/;
// solo un file: un percorso senza spazi («src/a.test.js»); un nome con spazi («GET /users …», «loads config.json») è
// un test (E13)
const fileOnly = n => { const s = String(n).trim(); return !SEP.test(s) && !/\s/.test(s) && /[\\/]|\.[A-Za-z]{1,4}$/.test(s); };
function distinctTests(names) {
  const leaves = new Set();
  for (const n of names) {
    if (fileOnly(n)) continue;
    leaves.add(String(n).trim().split(SEP).pop().trim());
  }
  return leaves.size;
}

// MAAT-01: le firme dei fallimenti di una suite, { nome: { h, s } }, o null se non affidabili. Quelle raccolte su tutta
// l'uscita (runCommand: sigs) valgono se nessun limite è stato superato (sigsFull); senza (esiti salvati prima della v9,
// voci costruite a mano) si leggono dalla coda, solo se la coda è l'uscita intera: in una coda tagliata il blocco di
// un test può aver perso proprio le righe che lo distinguono.
function sigsOf(x) {
  if (x.sigs && typeof x.sigs === 'object') return x.sigsFull === false ? null : x.sigs;
  if (x.truncated || x.partialCounts) return null;
  return FX.failureSignatures(x.tail || '', Array.isArray(x.names) ? x.names : null);
}
// I test dell'elenco rossi da entrambe le parti: per errori diversi (diff, messaggi per fresh), forse diversi (amb: le
// impronte strette differiscono, le larghe no: date, orari, esadecimali, posizioni fuori dai valori; equivalenza non
// dimostrabile) o senza firma confrontabile da una parte (unk: nome). Confrontabile vuol dire della versione di adesso
// (FX.SIG_VERSION) con le due impronte: firme di prima della 0.19.5 (normalizzazione che confondeva valori diversi) o
// scritte da altri non provano niente. Solo i nomi di una riga «FAIL file» (jest, go) non sono test.
// (ciclo 2) f, i file del test quando il runner li dice: lo stesso nome in un altro file è un altro test (omonimi).
const sigOk = o => !!o && typeof o === 'object' && o.v === FX.SIG_VERSION && typeof o.h === 'string' && !!o.h && typeof o.l === 'string' && !!o.l
  && [o.f, o.p, o.w].every(v => v === undefined || (Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string' && !!x)))
  && [o.hs, o.hc, o.t].every(v => v === undefined || v === true);
const isFile = o => !!o && typeof o === 'object' && o.v === FX.SIG_VERSION && o.file === true;
// (ciclo 3) Un file della task contro uno del riferimento, secondo la radice di ciascuno. Relativo: alla cartella in cui
// gira il runner (la stessa per costruzione, task e riferimento: spec «test at», jest, i pacchetti di go). «<dir>/…»:
// assoluto, nella cartella di lavoro riconosciuta (TAP «location»). Assoluto altrove: radice ignota (cartella non
// riconosciuta). Due relativi, o due «<dir>/», diversi ⇒ file diversi («a.test.js» e «lib/a.test.js»); un relativo e un
// «<dir>/…» si confrontano togliendo «<dir>/»; solo con una radice ignota vale il suffisso (task e riferimento girano in
// cartelle diverse); stesso nome di file senza poterlo dire ⇒ amb.
const baseName = p => p.split('/').pop();
// (ciclo 4) «?/…»: un file relativo di spec che non si sa a quale cartella si riferisca (più esecuzioni di node --test)
const rootOf = FX.rootOf;
function fileRel(f, g) {
  if (f === g && !f.startsWith('?/')) return 'same';
  const rf = rootOf(f), rg = rootOf(g);
  const strip = p => p.replace(/^<dir>\//, '');
  if (rf !== 'abs' && rg !== 'abs') return strip(f) === strip(g) ? 'same' : 'diff';
  if (rf === 'abs' && rg === 'abs') return baseName(f) === baseName(g) ? 'amb' : 'diff';
  const [a, r] = rf === 'abs' ? [f, strip(g)] : [g, strip(f)];
  if (a.endsWith('/' + r)) return 'same';
  return baseName(f) === baseName(g) ? 'amb' : 'diff';
}
// same (ogni file della task c'è sul riferimento), amb (manca da una parte, o non si può dire), diff (un altro file)
function filesCmp(tf, bf) {
  if (!tf && !bf) return 'same';
  if (!tf || !bf) return 'amb';
  let r = 'same';
  for (const f of tf) {
    const rel = bf.map(g => fileRel(f, g));
    if (rel.includes('same')) continue;
    if (!rel.includes('amb')) return 'diff';
    r = 'amb';
  }
  return r;
}
// (ciclo 3) le posizioni dei test («file:N:N»): ognuna della task deve essere sul riferimento (stessa riga e colonna,
// stesso file), altrimenti amb. (ciclo 4) Si confrontano solo se ci sono da entrambe le parti e almeno una corsa ha un
// omonimo possibile nello stesso file (hs): altrove il file distingue già, e la task può spostare il test
function posCmp(tp, bp) {
  if (!tp && !bp) return 'same';
  if (!tp || !bp) return 'amb';
  const sp = p => { const m = /^(.*):(\d+:\d+)$/.exec(p); return m ? [m[1], m[2]] : [p, '']; };
  return tp.every(t => { const [tf, tl] = sp(t); return bp.some(b => { const [bf, bl] = sp(b); return tl === bl && fileRel(tf, bf) === 'same'; }); }) ? 'same' : 'amb';
}
const shownSig = o => (o.s || '?') + (o.f ? ` [${o.f.join(', ')}]` : '');
function compareSigs(x, b, list) {
  const ts = sigsOf(x), bs = sigsOf(b), diff = [], unk = [], amb = [];
  let tests = 0; // i nomi confrontati davvero (non righe di file)
  for (const n of list) {
    const a = ts && ts[n], c = bs && bs[n];
    if (fileOnly(n) && (isFile(a) || isFile(c)) && !sigOk(a) && !sigOk(c)) continue;
    tests++;
    if (!sigOk(a) || !sigOk(c)) { unk.push(n); continue; }
    let fc = filesCmp(a.f, c.f);
    if (fc === 'same' && a.p && c.p && (a.hs || c.hs)) fc = posCmp(a.p, c.p);
    // (ciclo 5) un omonimo certo nella stessa posizione (test generati da un ciclo): le posizioni non dicono quale dei due
    if (fc === 'same' && (a.hc || c.hc)) fc = 'amb';
    // (ciclo 4) il percorso del primo punto dello stack (w), secondo la radice come i file del test: un altro pacchetto
    // del monorepo è un altro errore; la stessa cartella di lavoro in un altro posto è lo stesso
    if (fc === 'same' && a.w && c.w) fc = filesCmp(a.w, c.w);
    // (ciclo 15) una firma troncata dal runner (t): la parte nascosta può essere diversa, uguale non prova niente
    if (fc === 'same' && a.h === c.h && !a.t && !c.t) continue;
    if (fc !== 'diff' && a.l === c.l) amb.push(L('{0}: errore forse diverso da quello sul ramo di riferimento (con la task: {1} · sul ramo: {2})', n, shownSig(a), shownSig(c)));
    else diff.push(L('{0}: errore diverso da quello sul ramo di riferimento (con la task: {1} · sul ramo: {2})', n, shownSig(a), shownSig(c)));
  }
  return { diff, unk, amb, none: list.length > 0 && !tests };
}

function namesOf(x) {
  if (!x || x.ok) return [];
  const names = Array.isArray(x.names) ? x.names : FX.failedTestNames(x.tail || '', Infinity);
  if (!names.length) return null;
  // D13: falliti contati da un runner senza nomi leggibili: altri nomi (un describe, un avviso di eslint) non li coprono
  if (x.unnamed > 0) return null;
  // failed è la somma di tutti i riepiloghi (studio.js summarizeTests): l'elenco deve coprirli tutti
  // (D15) anche gli errori di pytest hanno un nome ciascuno («… (error)»): falliti + errori
  if (typeof x.failed === 'number' && x.failed + (typeof x.errors === 'number' ? x.errors : 0) > distinctTests(names)) return null;
  if (typeof x.failed !== 'number' && x.truncated) return null;
  // D10: uscita tagliata e nomi presi dalla sola coda: possono mancare dei rossi anche se sono più dei falliti (jest elenca
  // anche i file). Completi solo se raccolti su tutta l'uscita (runCommand, namesFull).
  if (x.truncated && !x.namesFull) return null;
  // numeri contati sulla sola coda di un'uscita tagliata (esiti senza i conteggi di runCommand): possono mancare falliti
  if (x.partialCounts) return null;
  return names;
}

const num = v => typeof v === 'number' && Number.isFinite(v);
// Uscite che non vengono dai test ma dall'ambiente: il comando non è partito o non esiste (-1, 126, 127), il processo
// è stato fermato da un segnale (null, ≥ 128: memoria finita, kill), tempo scaduto. Non provano niente sui test.
function brokenRun(x) {
  if (x.timedOut) return true;
  if (!('code' in x) || x.code === undefined) return false; // esiti che non registrano l'uscita (prove scritte prima)
  // mocha e altri escono col numero dei falliti (fino a 255): 130 falliti non sono un processo ucciso (E8)
  const counted = num(x.failed) && x.failed > 0 && x.code === Math.min(x.failed, 255);
  return x.code === null || !num(x.code) || x.code < 0 || x.code === 126 || x.code === 127 || (x.code >= 128 && !counted);
}

const end = x => x.timedOut ? L('tempo scaduto') : L('uscita {0}', x.code);

// task, base: [{ name, ok, tail, failed?, passed?, code?, timedOut?, truncated?, names? }], una voce per suite.
// Restituisce { kind, fresh, why }: green · preexisting (ogni test rosso della task è rosso anche senza di lei, e la suite
// non sta peggio) · new (almeno un test rosso solo con la task, o la suite peggiorata: fresh li elenca) · uncertain
// (manca la prova: suite non eseguita sul riferimento, nomi assenti o incompleti, guasto dell'ambiente, uscite o
// riepiloghi non confrontabili; why dice perché).
// opts.sameBase === false: la task non contiene il codice di riferimento (il ramo di destinazione è andato avanti dopo
// che è partita), e il numero dei test passati non si confronta: altri test possono essere arrivati con altre task.
function classify(task, base, opts = {}) {
  const sameBase = opts.sameBase !== false;
  let removed = false; // incerto perché con la task passano meno test: niente giri di correzione (extension.js autoFixTests)
  const bad = (task || []).filter(x => !x.ok);
  if (!bad.length) return { kind: 'green', fresh: [] };
  const fresh = [], why = [];
  let worse = false, named = false; // worse senza named: solo peggiorata (stessi nomi, numeri peggiori), fresh dice come
  for (const x0 of bad) {
    const b0 = (base || []).find(y => y.name === x0.name);
    if (!b0) { why.push(L('{0}: suite non eseguita sul riferimento', x0.name)); continue; }
    // E10: con un riepilogo da entrambe le parti (falliti contati) una voce che manca vale 0: pytest non scrive «0 passed»
    // né «0 error». Gli errori si sommano ai falliti per il peggioramento; la completezza dei nomi guarda i soli falliti
    // (un test può fallire e andare in errore nel teardown: due righe, un nome).
    // (E16) anche un riepilogo di soli errori («1 error in 0.1s») è un riepilogo: i falliti che non scrive valgono 0
    const summed = r => num(r.failed) || num(r.errors);
    const both = summed(x0) && summed(b0);
    const fill = r => both ? { ...r, failed: num(r.failed) ? r.failed : 0, passed: num(r.passed) ? r.passed : 0, errors: num(r.errors) ? r.errors : 0 } : r;
    const x = fill(x0), b = fill(b0);
    const tot = r => num(r.failed) ? r.failed + (num(r.errors) ? r.errors : 0) : r.failed;
    const tn = namesOf(x);
    // con la task la suite non è arrivata in fondo (comando assente, ucciso, tempo scaduto): anche se sul riferimento
    // passa, non si sa se è colpa sua o dell'ambiente
    if (brokenRun(x)) { why.push(L('{0}: con la task la suite non è arrivata in fondo ({1})', x.name, end(x))); continue; }
    if (b.ok) { named = true; fresh.push(...(tn && tn.length ? tn : [`${x.name}`])); continue; }
    if (brokenRun(b)) { why.push(L('{0}: sul riferimento la suite non è arrivata in fondo ({1})', x.name, end(b))); continue; }
    // peggiorata a parità di nomi: più falliti (anche lo stesso test parametrizzato) o meno passati (fermata prima)
    // i numeri sono somme di tutti i riepiloghi (anche con più pacchetti): si confrontano sempre. Nel dubbio si va verso
    // «incerto» o «nuovo», mai verso «già presenti».
    // falliti con la task che sul riferimento non ci sono (elenco del riferimento completo): sono della task, si dicono
    // per nome (giri di correzione mirati), prima dei numeri
    {
      const rawT = Array.isArray(x.names) ? x.names : FX.failedTestNames(x.tail || '', Infinity);
      const rawB = Array.isArray(b.names) ? b.names : FX.failedTestNames(b.tail || '', Infinity);
      const extra = rawT.filter(n => !rawB.includes(n));
      if (extra.length && rawB.length && namesOf(b)) { named = true; fresh.push(...extra); continue; }
      // MAAT-01: lo stesso test rosso da entrambe le parti, ma per un errore diverso: il guasto è della task (giri di
      // correzione), anche se nomi, numeri e uscita coincidono
      const { diff } = compareSigs(x, b, rawT.filter(n => rawB.includes(n)));
      if (diff.length) { named = true; fresh.push(...diff); continue; }
    }
    if (num(x.failed) && num(b.failed) && tot(x) > tot(b)) { worse = true; fresh.push(L('{0}: {1} falliti invece di {2}', x.name, tot(x), tot(b))); continue; }
    // meno test passati a parità di falliti: un crollo (meno della metà) è la suite che si ferma prima con la task; un calo
    // minore può essere la task che ne toglie o ne salta qualcuno. Allora non si sa (incerto, col motivo): né «già
    // presenti» né «colpa della task» (che spingerebbe a rimettere i test tolti).
    if (num(x.passed) && num(b.passed) && x.passed < b.passed) {
      // falliti con la task che sul riferimento non ci sono (un file di test che non parte più, un test rotto): è la task,
      // decidono i nomi come sempre (giri di correzione). Il calo da solo vale solo con gli stessi falliti.
      const rawT = Array.isArray(x.names) ? x.names : FX.failedTestNames(x.tail || '', Infinity);
      const rawB = Array.isArray(b.names) ? b.names : FX.failedTestNames(b.tail || '', Infinity);
      const extra = rawT.filter(n => !rawB.includes(n));
      if (extra.length && !namesOf(b)) { why.push(L('{0}: elenco dei falliti del riferimento incompleto', x.name)); continue; }
      if (extra.length) { named = true; fresh.push(...extra); continue; }
      const collapse = b.passed >= 4 && x.passed * 2 <= b.passed;
      if (sameBase && collapse) { worse = true; fresh.push(L('{0}: {1} passati invece di {2}', x.name, x.passed, b.passed)); continue; }
      // la task è indietro: un calo piccolo può venire dai test arrivati sul ramo con altre task (si ignora), un crollo
      // no (una parte della suite che non arriva in fondo): incerto, senza colpe
      if (sameBase || collapse) { removed = true; why.push(L('{0}: {1} test passati invece di {2} (tolti o saltati dalla task, o suite interrotta)', x.name, x.passed, b.passed)); continue; }
    }
    // codici diversi: incerto, salvo quando da entrambe le parti il codice È il numero dei falliti (mocha e altri escono
    // così: meno falliti = un altro codice, non un guasto dell'ambiente). Altrimenti un codice diverso a parità di
    // numeri (per esempio pytest 2, interrotto) resta incerto.
    const countExit = r => num(r.failed) && r.failed > 0 && r.code === Math.min(r.failed, 255);
    if (num(x.code) && num(b.code) && x.code !== b.code && !(countExit(x) && countExit(b))) { why.push(L('{0}: uscita {1} invece di {2}', x.name, x.code, b.code)); continue; }
    // un riepilogo da una parte sola: i numeri non si confrontano (null = cercato e non trovato; un campo assente
    // = non fornito da chi chiama, e allora decidono i nomi)
    const one = k => x[k] !== undefined && b[k] !== undefined && num(x[k]) !== num(b[k]);
    if (one('failed') || one('passed')) { why.push(L('{0}: riepilogo dei test non confrontabile', x.name)); continue; }
    // quelli della task devono essere tutti; del riferimento basta trovarli: se l'elenco del riferimento è incompleto e un
    // test della task non c'è, non si sa se sia nuovo (incerto), ma se ci sono tutti la prova regge
    const bn = Array.isArray(b.names) ? b.names : FX.failedTestNames(b.tail || '', Infinity);
    if (!tn || !bn.length) { why.push(L('{0}: nomi dei test falliti assenti o incompleti', x.name)); continue; }
    const miss = tn.filter(n => !bn.includes(n));
    if (miss.length && !namesOf(b)) { why.push(L('{0}: elenco dei falliti del riferimento incompleto', x.name)); continue; }
    if (miss.length) named = true;
    fresh.push(...miss);
    // MAAT-01: stessi nomi, ma l'errore non si confronta (il runner non lo stampa, uscita incompleta, firma assente da
    // una parte): mai «già presenti», incerto
    if (!miss.length) {
      const { unk, amb, none } = compareSigs(x, b, tn);
      // (ciclo 1) rosse solo righe di file o di pacchetto, nessun test da confrontare: mai «già presenti»
      if (none) why.push(L('{0}: errore di {1} non confrontabile con il riferimento (dettagli del fallimento assenti o incompleti)', x.name, tn.slice(0, 5).join(', ') + (tn.length > 5 ? ' …' : '')));
      // (0.19.5) stessi nomi, errori che differiscono solo in ciò che può cambiare da una corsa all'altra (un'ora, un
      // indirizzo fuori dai valori): né «già presenti» né «della task», incerto col motivo
      if (amb.length) why.push(...amb.slice(0, 5));
      if (unk.length) why.push(L('{0}: errore di {1} non confrontabile con il riferimento (dettagli del fallimento assenti o incompleti)', x.name, unk.slice(0, 5).join(', ') + (unk.length > 5 ? ' …' : '')));
    }
  }
  const w = why.length ? { why } : {};
  if (fresh.length) return { kind: 'new', fresh: [...new Set(fresh)], ...w, ...(worse && !named ? { worse: true } : {}) };
  return why.length ? { kind: 'uncertain', fresh: [], why, ...(removed ? { removed: true } : {}) } : { kind: 'preexisting', fresh: [] };
}

// ---------- prove sul codice di riferimento e sul codice integrato ----------
const path = require('path');
const crypto = require('crypto');
const G = require('./git');
const S = require('./studio');
const C = require('./combine');

const sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
// Le voci per classify da un esito di combineAndTest: una per suite, con la coda della sua uscita.
function suitesOf(res) {
  return (res && Array.isArray(res.suites) ? res.suites : []).map(x => ({ name: x.name, ok: !!x.ok, tail: String(x.tail || ''), failed: typeof x.failed === 'number' ? x.failed : null, passed: typeof x.passed === 'number' ? x.passed : null, ...(typeof x.errors === 'number' ? { errors: x.errors } : {}), ...(x.unnamed > 0 ? { unnamed: x.unnamed } : {}), ...('code' in x ? { code: x.code } : {}), timedOut: !!x.timedOut, truncated: !!x.truncated, ...(Array.isArray(x.names) ? { names: x.names } : {}), ...(x.namesFull ? { namesFull: true } : {}), ...(x.sigs && typeof x.sigs === 'object' ? { sigs: x.sigs, sigsFull: !!x.sigsFull } : {}) }));
}

// La prova di riferimento: le suite richieste sul ramo di destinazione così com'è adesso, senza nessuna task, in una
// cartella temporanea. Vale per il contenuto del ramo (l'albero, non il commit) e per la configurazione delle suite:
// la cache è un file per coppia, deterministico. Due task che chiedono la stessa prova insieme la fanno una volta sola.
// MAAT-01: la prova vale anche solo per il sistema e la versione maggiore di node con cui è stata fatta (nella chiave), e
// al più BASELINE_MAX_MS.
// MAAT-03: le prove salvate (questa, l'integrazione, la prova insieme in lib/combine.js e le corse dei test delle task in
// extension.js) valgono solo per lo stesso ambiente: dipendenze installate e strumenti (lib/proofenv.js, impronta
// presa prima e dopo la corsa e ricalcolata al momento dell'uso), lo stesso algoritmo delle firme (lib/fix.js
// SIG_VERSION) e il formato di adesso; una prova incompleta (suite mancante, interrotta, tempo scaduto, ambiente
// cambiato durante la corsa) non si salva. Chi la usa per decidere (unione, DEV) riceve una prova rifatta se quella
// salvata non vale più. → { sha, tree, config, at, env, suites: [{ name, ok, tail, failed }], cached, stale?, envMoved? }
const BASELINE_MAX_MS = 7 * 24 * 3600 * 1000;
const INTEGRATE_MAX_MS = BASELINE_MAX_MS;
const runtimeKey = () => `${process.platform}\nnode${String(process.versions.node).split('.')[0]}`;
const sigVersion = () => FX.SIG_VERSION || 1;
const PE = require('./proofenv');
// Una prova completa: ogni suite richiesta c'è, ed è arrivata in fondo (né tempo scaduto né processo fermato o non
// partito). Un esito così è una prova valida dei test; uno incompleto si usa per la decisione di adesso, non si salva.
function complete(list, suites) {
  if (!Array.isArray(list)) return false;
  return (suites || []).every(s => { const x = list.find(y => y && y.name === s.name); return !!x && !x.timedOut && !('code' in x && (x.code === null || (typeof x.code === 'number' && x.code < 0))); });
}
// Perché una prova salvata non vale più (null = vale). env = l'impronta di adesso.
function staleWhy(hit, env, maxMs) {
  const age = Date.now() - Number(hit.at);
  if (!(age >= 0 && age <= maxMs)) return 'expired';
  const c = PE.compare(hit.env, env);
  return c.ok ? null : c.reason === 'changed' ? 'env' : c.reason;
}
// MAAT-03 (revisione 3, ciclo 3): la corsa di una prova, con le voci volatili confermate (lib/proofenv.js settle). Voci
// cambiate durante la corsa e non ancora confermate (la prova stessa che le rigenera, o qualcuno da fuori): la prova non
// vale e si rifà subito, una volta, dall'impronta di fine corsa. Se cambiano ancora le stesse, è la prova a cambiarle
// (confermate, volatili); se no, il cambiamento era esterno e la seconda corsa è già nell'ambiente nuovo. La prima
// volta costa una corsa in più. → { res, env } (env null = la prova non vale: impronta non verificabile, o voci che
// cambiano ancora in modo diverso)
async function runSettled(repo, config, suites, env0, go) {
  const cmds = { commands: (suites || []).map(s => s.command) };
  const vf = path.join(await S.home(repo), 'tests', 'volatili.json');
  let res, env = null, e0 = env0;
  for (let i = 0; i < 2; i++) {
    res = await go();
    const e1 = await PE.fingerprint(repo, cmds);
    const st = PE.settle(vf, `prova\n${config}`, (suites || []).map(S.suiteKey), e0, e1);
    env = st.env;
    if (env || !st.moved.length || res.stoppedAt) break;
    // revisione 3 (ciclo 15): la corsa che conferma parte da un'impronta letta dopo l'attesa registrata (settle)
    e0 = await PE.fingerprint(repo, cmds);
  }
  return { res, env };
}
const inflight = new Map();
async function baseline(repo, into, suites, opts = {}) {
  return baselineAt(repo, await G.revParse(repo, `refs/heads/${into}`), suites, opts);
}
// La stessa prova su un commit qualunque (MAAT-02: il commit unito, o il ramo com'era prima di un'unione).
async function baselineAt(repo, sha, suites, { onData, run = C.combineAndTest } = {}) {
  const tree = await G.out(repo, ['rev-parse', `${sha}^{tree}`]);
  const config = S.suitesKey(suites);
  const runtime = runtimeKey();
  const sig = sigVersion();
  // v5: numeri su tutta l'uscita (v3 dalla coda), errori di pytest fra i falliti (v4 no); v9: firme dei fallimenti;
  // MAAT-03: la versione dell'algoritmo delle firme nella chiave e nel file, l'impronta dell'ambiente nel file
  const key = sha1(`v9\n${tree}\n${config}\n${runtime}\nsig${sig}`).slice(0, 20);
  const file = path.join(await S.home(repo), 'tests', 'riferimento', `${key}.json`);
  const k = `${repo}\n${key}`;
  if (inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    const hit = S.readJson(file, null);
    const env0 = await PE.fingerprint(repo, { commands: (suites || []).map(s => s.command) });
    let stale = 'none';
    if (hit && typeof hit === 'object') {
      if (hit.v !== 'v9' || hit.sig !== sig) stale = 'format';
      else if (hit.runtime !== runtime || hit.tree !== tree || hit.config !== config) stale = 'context';
      else if (!complete(hit.suites, suites)) stale = 'partial';
      else stale = staleWhy(hit, env0, BASELINE_MAX_MS);
      if (!stale) return { ...hit, sha, cached: true };
    }
    // MAAT-03 (revisione 3, cicli 2 e 3): volatili solo le voci confermate (runSettled); envMoved = la prova non vale
    const { res, env } = await runSettled(repo, config, suites, env0, () => run(repo, sha, [], suites, { onData, file: false }));
    const envMoved = !env;
    const rec = { v: 'v9', sig, runtime, sha: res.baseSha || sha, tree: res.mergedTree || tree, config, at: Date.now(), env, suites: suitesOf(res) };
    if (rec.tree === tree && env && complete(rec.suites, suites)) S.writeJson(file, rec);
    return { ...rec, cached: false, stale, ...(envMoved ? { envMoved: true } : {}) };
  })();
  inflight.set(k, p);
  try { return await p; } finally { inflight.delete(k); }
}

// La prova d'integrazione di una task: il ramo di destinazione di adesso + l'istantanea della task, unite come farà
// l'unione vera, e le suite lì. Salvata per task: vale finché ramo (nome e commit), contenuto della task e suite sono
// quelli (key e config), e (MAAT-03) per lo stesso ambiente, lo stesso algoritmo delle firme e al più INTEGRATE_MAX_MS.
// Un conflitto (stoppedAt) dipende solo da git: vale finché vale la chiave.
// → l'esito di combineAndTest (key, config, baseSha, mergedTree, suites…), con cached (e stale, envMoved).
async function integrate(repo, into, task, suites, { onData, run = C.combineAndTest } = {}) {
  const file = path.join(await S.home(repo), 'tests', `integra-${task.id}.json`);
  const config = S.suitesKey(suites);
  const sig = sigVersion();
  const baseSha = await G.revParse(repo, `refs/heads/${into}`);
  const tree = await G.contentTree(task.worktree);
  const key = S.combinedKey(baseSha, [{ id: task.id, tree }], into);
  const hit = S.readJson(file, null);
  if (hit && hit.key === key && hit.config === config && hit.stoppedAt) return { ...hit, cached: true };
  const env0 = await PE.fingerprint(repo, { commands: (suites || []).map(s => s.command) });
  let stale = 'none';
  if (hit && typeof hit === 'object') {
    if (hit.counts !== 'v9' || hit.sig !== sig) stale = 'format';
    else if (hit.key !== key || hit.config !== config) stale = 'context';
    else if (!complete(hit.suites, suites)) stale = 'partial';
    else stale = staleWhy(hit, env0, INTEGRATE_MAX_MS);
    if (!stale) return { ...hit, cached: true };
  }
  // MAAT-03 (revisione 3, cicli 2 e 3): come in baselineAt, volatili solo le voci confermate
  const { res, env } = await runSettled(repo, config, suites, env0, () => run(repo, into, [task], suites, { onData, file }));
  const envMoved = !env;
  const out = { ...res, sig, env, at: Number(res.at) || Date.now() };
  // combineAndTest l'ha già scritta senza impronta (non riusabile): si riscrive con l'impronta solo se completa
  if (file && !res.stoppedAt && env && complete(res.suites, suites)) S.writeJson(file, out);
  return { ...out, cached: false, stale, ...(envMoved ? { envMoved: true } : {}) };
}

// MAAT-02: un commit unito da te (o da «Unisci tutte») va su DEV da solo solo se è provato. Le suite sul commit unito, in
// una cartella temporanea; rosse ⇒ il confronto con il ramo com'era prima dell'unione (before): verdi, o rosse solo dei
// rossi già presenti e non aggravati ⇒ ok. Il ramo e le cartelle delle task non si toccano.
// MAAT-03: le prove salvate valgono solo se valgono ancora per l'ambiente (baselineAt); una prova durante la quale
// l'ambiente è cambiato non autorizza DEV (incerto).
// → { ok, kind: green | preexisting | new | uncertain, fresh, why? }
async function verifyCommit(repo, commit, before, suites, opts = {}) {
  const m = await baselineAt(repo, commit, suites, opts);
  const moved = { ok: false, kind: 'uncertain', fresh: [], why: [L('dipendenze installate o strumenti non verificabili per la prova')] };
  if (m.envMoved) return moved;
  const list = Array.isArray(m.suites) ? m.suites : [];
  if (list.length && list.every(x => x.ok)) return { ok: true, kind: 'green', fresh: [] };
  if (!before || !list.length) return { ok: false, kind: 'uncertain', fresh: [] };
  const b = await baselineAt(repo, before, suites, opts);
  if (b.envMoved) return moved;
  const cl = classify(list, b.suites);
  return { ok: cl.kind === 'preexisting', ...cl };
}

// MAAT-03: l'impronta dell'ambiente di adesso di una cartella (repository o task), per i controlli nei punti che decidono.
async function envNow(dir, suites) { return PE.fingerprint(dir, { commands: (suites || []).map(s => s.command) }); }

module.exports = { classify, namesOf, baseline, baselineAt, integrate, suitesOf, verifyCommit, envNow, complete, BASELINE_MAX_MS, INTEGRATE_MAX_MS };

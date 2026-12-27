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
// I test dell'elenco rossi da entrambe le parti: per errori diversi (diff, messaggi per fresh) o senza firma da una parte
// (unk: nome, il confronto non regge). I nomi di soli file (jest) non sono test.
function compareSigs(x, b, list) {
  const ts = sigsOf(x), bs = sigsOf(b), diff = [], unk = [];
  for (const n of list) {
    if (fileOnly(n)) continue;
    const a = ts && ts[n], c = bs && bs[n];
    if (!a || !c) unk.push(n);
    else if (a.h !== c.h) diff.push(L('{0}: errore diverso da quello sul ramo di riferimento (con la task: {1} · sul ramo: {2})', n, a.s || '?', c.s || '?'));
  }
  return { diff, unk };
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
      const { unk } = compareSigs(x, b, tn);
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
// al più BASELINE_MAX_MS: le dipendenze installate (node_modules, .venv) non sono nell'albero e possono cambiare.
// → { sha, tree, config, at, suites: [{ name, ok, tail, failed }], cached }
const BASELINE_MAX_MS = 7 * 24 * 3600 * 1000;
const runtimeKey = () => `${process.platform}\nnode${String(process.versions.node).split('.')[0]}`;
const inflight = new Map();
async function baseline(repo, into, suites, opts = {}) {
  return baselineAt(repo, await G.revParse(repo, `refs/heads/${into}`), suites, opts);
}
// La stessa prova su un commit qualunque (MAAT-02: il commit unito, o il ramo com'era prima di un'unione).
async function baselineAt(repo, sha, suites, { onData, run = C.combineAndTest } = {}) {
  const tree = await G.out(repo, ['rev-parse', `${sha}^{tree}`]);
  const config = S.suitesKey(suites);
  const runtime = runtimeKey();
  // v5: numeri su tutta l'uscita (v3 dalla coda), errori di pytest fra i falliti (v4 no); v9: firme dei fallimenti
  const key = sha1(`v9\n${tree}\n${config}\n${runtime}`).slice(0, 20);
  const file = path.join(await S.home(repo), 'tests', 'riferimento', `${key}.json`);
  const hit = S.readJson(file, null);
  const age = hit ? Date.now() - Number(hit.at) : Infinity;
  if (hit && hit.v === 'v9' && hit.runtime === runtime && hit.tree === tree && hit.config === config && Array.isArray(hit.suites) && age >= 0 && age <= BASELINE_MAX_MS) return { ...hit, sha, cached: true };
  const k = `${repo}\n${key}`;
  if (inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    const res = await run(repo, sha, [], suites, { onData, file: false });
    const rec = { v: 'v9', runtime, sha: res.baseSha || sha, tree: res.mergedTree || tree, config, at: Date.now(), suites: suitesOf(res) };
    if (rec.tree === tree) S.writeJson(file, rec);
    return { ...rec, cached: false };
  })();
  inflight.set(k, p);
  try { return await p; } finally { inflight.delete(k); }
}

// La prova d'integrazione di una task: il ramo di destinazione di adesso + l'istantanea della task, unite come farà
// l'unione vera, e le suite lì. Salvata per task: vale finché ramo (nome e commit), contenuto della task e suite sono
// quelli (key e config). → l'esito di combineAndTest (key, config, baseSha, mergedTree, suites…), con cached.
async function integrate(repo, into, task, suites, { onData, run = C.combineAndTest } = {}) {
  const file = path.join(await S.home(repo), 'tests', `integra-${task.id}.json`);
  const config = S.suitesKey(suites);
  const baseSha = await G.revParse(repo, `refs/heads/${into}`);
  const tree = await G.contentTree(task.worktree);
  const key = S.combinedKey(baseSha, [{ id: task.id, tree }], into);
  const hit = S.readJson(file, null);
  if (hit && hit.key === key && hit.config === config && hit.counts === 'v9' && (hit.stoppedAt || Array.isArray(hit.suites))) return { ...hit, cached: true };
  const res = await run(repo, into, [task], suites, { onData, file });
  return { ...res, cached: false };
}

// MAAT-02: un commit unito da te (o da «Unisci tutte») va su DEV da solo solo se è provato. Le suite sul commit unito, in
// una cartella temporanea; rosse ⇒ il confronto con il ramo com'era prima dell'unione (before): verdi, o rosse solo dei
// rossi già presenti e non aggravati ⇒ ok. Il ramo e le cartelle delle task non si toccano.
// → { ok, kind: green | preexisting | new | uncertain, fresh, why? }
async function verifyCommit(repo, commit, before, suites, opts = {}) {
  const m = await baselineAt(repo, commit, suites, opts);
  const list = Array.isArray(m.suites) ? m.suites : [];
  if (list.length && list.every(x => x.ok)) return { ok: true, kind: 'green', fresh: [] };
  if (!before || !list.length) return { ok: false, kind: 'uncertain', fresh: [] };
  const b = await baselineAt(repo, before, suites, opts);
  const cl = classify(list, b.suites);
  return { ok: cl.kind === 'preexisting', ...cl };
}

module.exports = { classify, namesOf, baseline, baselineAt, integrate, suitesOf, verifyCommit, BASELINE_MAX_MS };

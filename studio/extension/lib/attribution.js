'use strict';
// Di chi sono i test rossi di una task (STUDIO-01). Un fallimento è «preesistente» solo se lo stesso test, nella stessa
// suite, fallisce anche sul codice di riferimento senza la task (il ramo in cui si unirà, con le stesse suite e gli
// stessi comandi). Nessuna deduzione dall'assenza di modifiche: senza nomi confrontabili e completi l'esito è
// «incerto», e una task incerta non si unisce da sola. Decisione deterministica: nessuna chiamata all'agente.
const FX = require('./fix');

// I nomi dei test falliti di una suite, solo se completi: la coda dell'uscita può aver perso delle righe, e allora il
// numero dei falliti (dal riepilogo) supera i nomi trovati. null = non confrontabile.
function namesOf(x) {
  if (!x || x.ok) return [];
  const names = Array.isArray(x.names) ? x.names : FX.failedTestNames(x.tail || '', Infinity);
  if (!names.length) return null;
  if (typeof x.failed === 'number' && x.failed > names.length) return null;
  return names;
}

// task, base: [{ name, ok, tail, failed? }], una voce per suite. Restituisce { kind, fresh }:
// green · preexisting (ogni test rosso della task è rosso anche senza di lei) · new (almeno un test rosso solo con la
// task: fresh li elenca) · uncertain (manca la prova: suite non eseguita sul riferimento, nomi assenti o incompleti).
function classify(task, base) {
  const bad = (task || []).filter(x => !x.ok);
  if (!bad.length) return { kind: 'green', fresh: [] };
  const fresh = [];
  let unknown = false;
  for (const x of bad) {
    const b = (base || []).find(y => y.name === x.name);
    if (!b) { unknown = true; continue; }
    const tn = namesOf(x);
    if (b.ok) { fresh.push(...(tn && tn.length ? tn : [`${x.name}`])); continue; }
    const bn = namesOf(b);
    if (!tn || !bn) { unknown = true; continue; }
    fresh.push(...tn.filter(n => !bn.includes(n)));
  }
  if (fresh.length) return { kind: 'new', fresh: [...new Set(fresh)] };
  return unknown ? { kind: 'uncertain', fresh: [] } : { kind: 'preexisting', fresh: [] };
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
  return (res && Array.isArray(res.suites) ? res.suites : []).map(x => ({ name: x.name, ok: !!x.ok, tail: String(x.tail || ''), failed: typeof x.failed === 'number' ? x.failed : null, ...(Array.isArray(x.names) ? { names: x.names } : {}) }));
}

// La prova di riferimento: le suite richieste sul ramo di destinazione così com'è adesso, senza nessuna task, in una
// cartella temporanea. Vale per il contenuto del ramo (l'albero, non il commit) e per la configurazione delle suite:
// la cache è un file per coppia, deterministico. Due task che chiedono la stessa prova insieme la fanno una volta sola.
// → { sha, tree, config, at, suites: [{ name, ok, tail, failed }], cached }
const inflight = new Map();
async function baseline(repo, into, suites, { onData, run = C.combineAndTest } = {}) {
  const sha = await G.revParse(repo, `refs/heads/${into}`);
  const tree = await G.out(repo, ['rev-parse', `${sha}^{tree}`]);
  const config = S.suitesKey(suites);
  const key = sha1(`v2\n${tree}\n${config}`).slice(0, 20); // v2: con i nomi dei falliti presi prima del taglio
  const file = path.join(await S.home(repo), 'tests', 'riferimento', `${key}.json`);
  const hit = S.readJson(file, null);
  if (hit && hit.tree === tree && hit.config === config && Array.isArray(hit.suites)) return { ...hit, sha, cached: true };
  const k = `${repo}\n${key}`;
  if (inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    const res = await run(repo, into, [], suites, { onData, file: false });
    // la cartella temporanea parte dal commit letto adesso: se il ramo si è spostato nel frattempo, la prova vale per quel commit
    const rec = { sha: res.baseSha || sha, tree: res.mergedTree || tree, config, at: Date.now(), suites: suitesOf(res) };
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
  if (hit && hit.key === key && hit.config === config && (hit.stoppedAt || Array.isArray(hit.suites))) return { ...hit, cached: true };
  const res = await run(repo, into, [task], suites, { onData, file });
  return { ...res, cached: false };
}

module.exports = { classify, namesOf, baseline, integrate, suitesOf };

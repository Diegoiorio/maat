'use strict';
// Cruscotto dei token: quanti ne ha usati ogni task (la sua sessione di Claude Code o di Codex) e il progetto, oggi e
// negli ultimi 7 giorni, anche per modello e per motore. I numeri vengono dai trascritti (lib/sessions.js, lib/codex.js); qui se ne tiene un riepilogo per sessione in
// <cartella git comune>/maat-studio/usage.json, così restano anche dopo l'unione o quando il trascritto sparisce.
// Nessun prezzo: con un abbonamento il costo non dipende dai token.
//
// Per ogni sessione: «parts», i token per «periodo|modello», dove il periodo è un giorno (AAAA-MM-GG, ultimi 31
// giorni), un mese (AAAA-MM, oltre) o «?» (non noto: conteggi di versioni precedenti); «approx» segna le parti stimate.
// «days» (i giorni, senza modello) resta per le versioni precedenti che leggono lo stesso file.
// - trascritto letto tutto: le parti sono quelle dei messaggi (giorno e modello di ognuno), esatte, e si riscrivono
//   ogni volta (due finestre di VS Code che leggono lo stesso trascritto non contano due volte);
// - altrimenti (trascritto letto solo in coda): la crescita del totale va nel giorno dell'ultima attività, esatta se
//   anche l'ultima attività di prima era di quel giorno, stimata se no.
// Le sessioni ferme da più di 120 giorni escono da «sessions», ma i loro token restano in «archive», per mese, task,
// motore e modello: i totali non calano. «archivedTotals» ricorda, per id, quanto di ogni sessione è già nell'archivio:
// se la sessione viene riletta o ripresa, si conta solo la crescita oltre quel totale («base» nel suo riepilogo).
// Le versioni precedenti alla 0.14.2 archiviavano senza «archivedTotals» (che nasce insieme alla prima voce
// d'archivio): un archivio non vuoto senza «archivedTotals» è quindi stato scritto da loro, e può contare due volte
// alcune sessioni. Al primo caricamento le sue voci si segnano «dup» e il file «legacyArchive»: restano segnate anche
// dopo, quando «archivedTotals» compare. Con un archivio vecchio, una sessione mai vista che potrebbe esservi già
// finita (cominciata più di 120 giorni fa, o senza inizio noto) si conta come sempre ma si segna «dup» anche lei. I
// numeri non si toccano: il riepilogo segnala soltanto che i totali interessati sono indicativi.
const path = require('path');
const S = require('./studio');

const KEEP_DAYS = 31;      // oltre, i conteggi per giorno diventano per mese
const KEEP_SESSION_DAYS = 120; // le sessioni ferme da più di così passano nell'archivio

const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayStart = (ms, back = 0) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const isDay = k => /^\d{4}-\d{2}-\d{2}$/.test(k);
const splitKey = k => { const i = k.indexOf('|'); return i < 0 ? [k, ''] : [k.slice(0, i), k.slice(i + 1)]; };
const sumOf = o => Object.values(o || {}).reduce((n, x) => n + (+x || 0), 0);

async function usageFile(repo) { return path.join(await S.home(repo), 'usage.json'); }

// Le sessioni del modello di un progetto: task e specifiche con una sessione letta dal trascritto.
function sessionsOf(p) {
  const out = [];
  for (const t of p.tasks || []) if (t.live && t.live.id && t.live.tokens) out.push({ key: 't:' + t.id, title: t.title, live: t.live });
  for (const d of p.drafts || []) if (d.live && d.live.id && d.live.tokens) out.push({ key: 'd:' + d.id, title: (d.fields && d.fields.title) || (d.free || '').split('\n')[0].replace(/^#+\s*/, '').trim() || d.id, live: d.live });
  return out;
}

// Le parti di una sessione, anche da un riepilogo di una versione precedente (solo «days») o scritto da una finestra
// con una versione precedente (giorni cresciuti senza parti): quello che non torna diventa una parte stimata.
function partsOf(rec) {
  const parts = { ...(rec.parts || {}) }, approx = { ...(rec.approx || {}) };
  const byDay = {};
  for (const [k, n] of Object.entries(parts)) { const [p] = splitKey(k); byDay[p] = (byDay[p] || 0) + n; }
  for (const [d, n] of Object.entries(rec.days || {})) {
    const diff = (+n || 0) - (byDay[d] || 0);
    if (diff > 0) { const k = `${d}|${rec.model || ''}`; parts[k] = (parts[k] || 0) + diff; approx[k] = 1; }
  }
  const rest = (rec.total || 0) - (rec.base || 0) - sumOf(parts);
  if (rest > 0) { const k = `?|${rec.model || ''}`; parts[k] = (parts[k] || 0) + rest; approx[k] = 1; }
  return { parts, approx };
}
// archivio scritto da una versione precedente alla 0.14.2 (non ancora segnato): voci, ma nessun «archivedTotals»
const legacyNow = data => !!data && !data.archivedTotals && Object.keys(data.archive || {}).length > 0;
const daysOf = parts => { const d = {}; for (const [k, n] of Object.entries(parts)) { const [p] = splitKey(k); if (isDay(p)) d[p] = (d[p] || 0) + n; } return d; };

// Aggiorna data (in memoria) con le sessioni viste adesso. Restituisce true se è cambiato qualcosa da salvare.
function absorb(data, seen, now = Date.now()) {
  const before = JSON.stringify(data);
  data.sessions = data.sessions || {};
  // archivio di una versione precedente alla 0.14.2: le sue voci, una volta per sempre, «possibile doppio»
  if (legacyNow(data)) { data.legacyArchive = true; for (const e of Object.values(data.archive)) e.dup = 1; }
  const oldDay = dayKey(dayStart(now, KEEP_DAYS)), oldSession = now - KEEP_SESSION_DAYS * 86400000;
  // una parte al suo posto: i giorni troppo vecchi diventano il loro mese
  const fold = (parts, approx, k, n, a) => {
    let [p, m] = splitKey(k);
    if (isDay(p) && p < oldDay) p = p.slice(0, 7);
    const key = `${p}|${m}`;
    parts[key] = (parts[key] || 0) + n;
    if (a || p === '?') approx[key] = 1;
  };
  const settle = (rec, parts, approx) => {
    const P = {}, A = {};
    for (const [k, n] of Object.entries(parts)) if (n > 0) fold(P, A, k, n, !!approx[k]);
    rec.parts = P; rec.approx = A; rec.days = daysOf(P);
  };
  const done = data.archivedTotals || {};
  for (const s of seen) {
    const lv = s.live, tk = lv.tokens, total = tk.total || 0;
    // già nell'archivio: riletta senza crescita non si conta di nuovo; se è cresciuta, riparte dal già archiviato
    const was = data.sessions[lv.id] ? null : done[lv.id];
    if (was != null && total <= was) continue;
    const fresh = !data.sessions[lv.id] && was == null;
    const rec = data.sessions[lv.id] || (data.sessions[lv.id] = was != null ? { key: s.key, title: s.title, total: was, base: was, days: {} } : { key: s.key, title: s.title, total: 0, days: {} });
    // mai vista, con un archivio vecchio: forse c'era già finita (senza id noto), non si può sapere
    if (fresh && data.legacyArchive && !(lv.started && lv.started >= oldSession)) rec.dup = 1;
    const model = lv.model || rec.model || '';
    const split = lv.split && typeof lv.split === 'object' ? lv.split : null;
    if (split && !lv.partial && !rec.base && total > 0 && total >= (rec.total || 0) && sumOf(split) === total) {
      // i messaggi, ognuno nel suo giorno e con il suo modello: si riscrive tutto, esatto
      settle(rec, split, {});
    } else {
      const { parts, approx } = partsOf(rec);
      if (total > (rec.total || 0)) {
        const at = lv.lastAt || now, d = dayKey(at), delta = total - (rec.total || 0);
        // esatta se la crescita sta tutta in un giorno: dall'ultima attività di prima (o dall'inizio) a quella di adesso
        const from = rec.total ? rec.lastAt : lv.started;
        const exact = !!from && dayKey(from) === d && (!rec.total || (rec.model || '') === model);
        const k = `${d}|${model}`;
        parts[k] = (parts[k] || 0) + delta;
        if (!exact) approx[k] = 1;
      }
      settle(rec, parts, approx);
    }
    if (total > (rec.total || 0)) Object.assign(rec, { total, input: tk.input || 0, output: tk.output || 0, cacheRead: tk.cacheRead || 0, cacheWrite: tk.cacheWrite || 0 });
    rec.title = s.title; rec.key = s.key;
    rec.engine = lv.engine === 'codex' ? 'codex' : 'claude';
    if (lv.model) rec.model = lv.model;
    if (lv.lastAt) rec.lastAt = lv.lastAt;
  }
  for (const [id, rec] of Object.entries(data.sessions)) {
    const { parts, approx } = partsOf(rec);
    settle(rec, parts, approx);
    if ((rec.lastAt || 0) < oldSession) { archive(data, rec, id); delete data.sessions[id]; }
  }
  return JSON.stringify(data) !== before;
}

// Una sessione ferma da troppo: i suoi token per mese, task, motore e modello, che non si tolgono più.
function archive(data, rec, id) {
  const ar = data.archive || (data.archive = {});
  const done = data.archivedTotals || (data.archivedTotals = {});
  done[id] = Math.max(done[id] || 0, rec.total || 0);
  const engine = rec.engine || 'claude';
  for (const [k, n] of Object.entries(rec.parts || {})) {
    const [p, m] = splitKey(k);
    const month = p === '?' ? dayKey(rec.lastAt || 0).slice(0, 7) : p.slice(0, 7);
    const key = [month, rec.key, engine, m].join('\t');
    const e = ar[key] || (ar[key] = { n: 0 });
    e.n += n;
    if ((rec.approx || {})[k] || p === '?') e.approx = 1;
    if (rec.dup) e.dup = 1;
  }
  (data.titles || (data.titles = {}))[rec.key] = rec.title;
}

// Il riepilogo per il pannello: totali del progetto, una riga per task (più sessioni della stessa task si sommano), le
// suddivisioni per modello e per motore (per messaggio quando si sa; le sessioni vecchie senza motore erano di Claude
// Code), i mesi, e per ognuno se una parte è stimata (approx: { today, week, total }) o forse contata due volte da un
// archivio di una versione precedente alla 0.14.2 (dup: { today, week, total }).
function summarize(data, { now = Date.now() } = {}) {
  const today = dayKey(now), weekFrom = dayKey(dayStart(now, 6));
  const by = new Map(), byModel = new Map(), byEngine = new Map(), months = {};
  const flags = () => ({ today: false, week: false, total: false });
  const row = (m, k, extra) => { if (!m.has(k)) m.set(k, { key: k, total: 0, today: 0, week: 0, approx: flags(), dup: flags(), ...extra }); return m.get(k); };
  const mark = (f, td, wk) => { f.total = true; if (td) f.today = true; if (wk) f.week = true; };
  const add = (r, td, wk, tot, a, d) => { r.total += tot; r.today += td; r.week += wk; if (a) mark(r.approx, td, wk); if (d) mark(r.dup, td, wk); };
  const sum = { total: 0, today: 0, week: 0, sessions: 0, archived: 0, approx: flags(), dup: flags() };
  const count = (r, engine, period, model, n, a, d) => {
    const td = period === today ? n : 0, wk = isDay(period) && period >= weekFrom && period <= today ? n : 0;
    add(r, td, wk, n, a, d); add(sum, td, wk, n, a, d);
    add(row(byModel, model || ''), td, wk, n, a, d);
    add(row(byEngine, engine || 'claude'), td, wk, n, a, d);
    if (period !== '?') months[period.slice(0, 7)] = (months[period.slice(0, 7)] || 0) + n;
    if (period in daily) daily[period] += n;
  };
  // gli ultimi 14 giorni, per il mini-grafico del pannello (oggi compreso)
  const daily = {};
  for (let i = 13; i >= 0; i--) daily[dayKey(dayStart(now, i))] = 0;
  for (const rec of Object.values((data && data.sessions) || {})) {
    const { parts, approx } = partsOf(rec);
    sum.sessions++;
    const r = row(by, rec.key, { title: rec.title, lastAt: 0 });
    if ((rec.lastAt || 0) >= r.lastAt) { r.lastAt = rec.lastAt || 0; r.title = rec.title; }
    for (const [k, n] of Object.entries(parts)) { const [p, m] = splitKey(k); count(r, rec.engine, p, m, n, !!approx[k], !!rec.dup); }
  }
  const legacy = legacyNow(data); // non ancora segnato (riepilogo senza passare da absorb): tutte le voci sono vecchie
  for (const [k, e] of Object.entries((data && data.archive) || {})) {
    const [month, key, engine, model] = k.split('\t');
    const r = row(by, key, { title: ((data.titles || {})[key]) || '', lastAt: 0 });
    count(r, engine, month, model, e.n || 0, !!e.approx, legacy || !!e.dup);
    sum.archived += e.n || 0;
  }
  const order = (a, b) => b.week - a.week || b.total - a.total;
  sum.tasks = [...by.values()].sort(order);
  sum.models = [...byModel.values()].sort(order);
  sum.engines = [...byEngine.values()].sort(order);
  sum.months = months;
  sum.daily = Object.entries(daily).map(([day, n]) => ({ day, n }));
  return sum;
}

// Da chiamare a ogni aggiornamento del modello di un progetto: salva solo se è cambiato qualcosa.
async function track(repo, p, { now = Date.now() } = {}) {
  const f = await usageFile(repo);
  // prima senza lucchetto: se non cambia niente (il caso di quasi tutti gli aggiornamenti) non si aspetta nessuno.
  // Il lucchetto aspetta in modo sincrono: preso a ogni giro bloccava la finestra quando un'altra lo teneva.
  const peek = S.readJson(f, { sessions: {} });
  if (!absorb(JSON.parse(JSON.stringify(peek)), sessionsOf(p), now)) return summarize(peek, { now });
  // sotto lucchetto: due finestre che aggiornano insieme non si cancellano le sessioni a vicenda
  let data;
  try { data = S.updateJson(f, { sessions: {} }, d => absorb(d, sessionsOf(p), now)); }
  catch (e) { if (e.code !== 'EMAATLOCK') throw e; data = S.readJson(f, { sessions: {} }); absorb(data, sessionsOf(p), now); } // si salva la prossima volta
  return summarize(data, { now });
}

module.exports = { track, absorb, summarize, sessionsOf, dayKey };

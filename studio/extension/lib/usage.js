'use strict';
// Cruscotto dei token: quanti ne ha usati ogni task (la sua sessione di Claude Code o di Codex) e il progetto, oggi e
// negli ultimi 7 giorni, anche per modello e per motore. I numeri vengono dai trascritti (lib/sessions.js, lib/codex.js); qui se ne tiene un riepilogo per sessione in
// <cartella git comune>/maat-studio/usage.json, così restano anche dopo l'unione o quando il trascritto sparisce.
// La crescita del totale fra un giro e l'altro va nel giorno in cui la si vede: due finestre di VS Code che leggono
// lo stesso totale non contano due volte. Nessun prezzo: con un abbonamento il costo non dipende dai token.
const path = require('path');
const S = require('./studio');

const KEEP_DAYS = 31;      // i conteggi per giorno più vecchi si tolgono
const KEEP_SESSION_DAYS = 120; // e le sessioni ferme da più di così

const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayStart = (ms, back = 0) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };

async function usageFile(repo) { return path.join(await S.home(repo), 'usage.json'); }

// Le sessioni del modello di un progetto: task e specifiche con una sessione letta dal trascritto.
function sessionsOf(p) {
  const out = [];
  for (const t of p.tasks || []) if (t.live && t.live.id && t.live.tokens) out.push({ key: 't:' + t.id, title: t.title, live: t.live });
  for (const d of p.drafts || []) if (d.live && d.live.id && d.live.tokens) out.push({ key: 'd:' + d.id, title: (d.fields && d.fields.title) || (d.free || '').split('\n')[0].replace(/^#+\s*/, '').trim() || d.id, live: d.live });
  return out;
}

// Aggiorna data (in memoria) con le sessioni viste adesso. Restituisce true se è cambiato qualcosa da salvare.
function absorb(data, seen, now = Date.now()) {
  let changed = false;
  data.sessions = data.sessions || {};
  for (const s of seen) {
    const tk = s.live.tokens, total = tk.total || 0;
    const rec = data.sessions[s.live.id] || (data.sessions[s.live.id] = { key: s.key, title: s.title, total: 0, days: {} });
    // la prima volta tutto va nel giorno dell'ultima attività; poi la crescita va nel giorno in cui si vede
    const delta = total - rec.total;
    if (delta > 0) {
      const k = dayKey(rec.total ? now : (s.live.lastAt || now));
      rec.days[k] = (rec.days[k] || 0) + delta;
      Object.assign(rec, { total, input: tk.input || 0, output: tk.output || 0, cacheRead: tk.cacheRead || 0, cacheWrite: tk.cacheWrite || 0 });
      changed = true;
    }
    if (rec.title !== s.title || rec.key !== s.key) { rec.title = s.title; rec.key = s.key; changed = true; }
    const engine = s.live.engine === 'codex' ? 'codex' : 'claude';
    if (rec.engine !== engine) { rec.engine = engine; changed = true; }
    if (s.live.model && rec.model !== s.live.model) { rec.model = s.live.model; changed = true; }
    if (s.live.lastAt && s.live.lastAt !== rec.lastAt) { rec.lastAt = s.live.lastAt; changed = true; }
  }
  const oldDay = dayKey(dayStart(now, KEEP_DAYS)), oldSession = now - KEEP_SESSION_DAYS * 86400000;
  for (const [id, rec] of Object.entries(data.sessions)) {
    if ((rec.lastAt || 0) < oldSession) { delete data.sessions[id]; changed = true; continue; }
    for (const k of Object.keys(rec.days || {})) if (k < oldDay) { delete rec.days[k]; changed = true; }
  }
  return changed;
}

// Il riepilogo per il pannello: totali del progetto, una riga per task (più sessioni della stessa task si sommano) e le
// suddivisioni per modello e per motore (una sessione conta tutta sotto l'ultimo modello visto; le vecchie senza motore
// erano di Claude Code).
function summarize(data, { now = Date.now() } = {}) {
  const today = dayKey(now), weekFrom = dayKey(dayStart(now, 6));
  const by = new Map(), byModel = new Map(), byEngine = new Map();
  const add = (m, k, td, wk, tot) => { const r = m.get(k) || { key: k, total: 0, today: 0, week: 0 }; r.total += tot; r.today += td; r.week += wk; m.set(k, r); };
  const sum = { total: 0, today: 0, week: 0, sessions: 0 };
  for (const rec of Object.values((data && data.sessions) || {})) {
    let td = 0, wk = 0;
    for (const [k, n] of Object.entries(rec.days || {})) { if (k === today) td += n; if (k >= weekFrom && k <= today) wk += n; }
    const row = by.get(rec.key) || { key: rec.key, title: rec.title, total: 0, today: 0, week: 0, lastAt: 0 };
    row.total += rec.total || 0; row.today += td; row.week += wk; row.lastAt = Math.max(row.lastAt, rec.lastAt || 0);
    if ((rec.lastAt || 0) >= row.lastAt) row.title = rec.title;
    by.set(rec.key, row);
    sum.total += rec.total || 0; sum.today += td; sum.week += wk; sum.sessions++;
    add(byModel, rec.model || '', td, wk, rec.total || 0);
    add(byEngine, rec.engine || 'claude', td, wk, rec.total || 0);
  }
  const order = (a, b) => b.week - a.week || b.total - a.total;
  sum.tasks = [...by.values()].sort(order);
  sum.models = [...byModel.values()].sort(order);
  sum.engines = [...byEngine.values()].sort(order);
  return sum;
}

// Da chiamare a ogni aggiornamento del modello di un progetto: salva solo se è cambiato qualcosa.
async function track(repo, p, { now = Date.now() } = {}) {
  const f = await usageFile(repo);
  const data = S.readJson(f, { sessions: {} });
  if (absorb(data, sessionsOf(p), now)) S.writeJson(f, data);
  return summarize(data, { now });
}

module.exports = { track, absorb, summarize, sessionsOf, dayKey };

// «La giornata»: dagli eventi di stato ricava, per ogni task, i tratti di tempo (Claude lavora, aspetta te, ferma).
// Funziona nel pannello (window.MaatDay) e in node (require) per i test e per il resoconto.
(function (root) {
  'use strict';

  // testi dell'interfaccia: L di media/i18n.js (nel pannello window.MaatI18n, in node require)
  const L = (s, ...a) => (typeof window !== 'undefined' && window.MaatI18n ? window.MaatI18n : require('./i18n')).L(s, ...a);
  const MIN = 60000;
  const STEP_LABEL = { read: 'Lettura', ideas: 'Idee', questions: 'Domande', write: 'Scrittura', plan: 'Piano', code: 'Codice', review: 'Revisione', try: 'Prova', done: 'Fatta' };

  function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function kindOf(e) {
    if (e.step === 'done' || e.state === 'done') return 'done';
    if (e.state === 'waiting') return 'you';
    if (e.state === 'stopped') return 'stop';
    return 'work';
  }

  // events: eventi del progetto (ogni elemento ha at, type, task|draft, title, step, state, note, ok).
  // Ritorna { from, to, lanes, totals, longestWait } oppure lanes vuote se oggi non è successo nulla.
  function lanes(events, opts) {
    const o = opts || {};
    const to = o.now || Date.now();
    // la giornata di lavoro comincia alle 4: alle due di notte conta ancora la sera prima
    const since = o.since != null ? o.since : startOfDay(to - 4 * 60 * MIN);
    const byKey = new Map();
    const sorted = [...(events || [])].filter(e => e && typeof e.at === 'number' && (e.task || e.draft)).sort((a, b) => a.at - b.at);
    for (const e of sorted) {
      const key = (e.project || '') + '|' + (e.task ? 't:' + e.task : 'd:' + e.draft);
      if (!byKey.has(key)) byKey.set(key, { key, project: e.project || null, task: e.task || null, draft: e.task ? null : e.draft, title: e.title || '', ev: [] });
      const L = byKey.get(key);
      if (e.title) L.title = e.title;
      L.ev.push(e);
    }
    const out = [];
    for (const L of byKey.values()) {
      const segs = [], marks = [];
      let cur = null;
      const close = at => { if (cur) { const a = Math.max(cur.from, since), b = Math.min(at, to); if (b > a) segs.push({ ...cur, from: a, to: b }); cur = null; } };
      let ended = null;
      for (const e of L.ev) {
        if (e.type === 'status') {
          close(e.at);
          const k = kindOf(e);
          if (k === 'done') { if (e.at >= since) marks.push({ at: e.at, kind: 'done' }); ended = e.at; continue; }
          ended = null;
          cur = { from: e.at, kind: k, step: e.step || '', note: e.note || '' };
        } else if (e.type === 'merged' || e.type === 'removed') {
          close(e.at); ended = e.at;
          if (e.at >= since) marks.push({ at: e.at, kind: e.type });
        } else if (e.type === 'tests' && e.at >= since) {
          marks.push({ at: e.at, kind: e.ok ? 'green' : 'red' });
        }
      }
      close(to);
      if (!segs.length && !marks.length) continue;
      const tot = { work: 0, you: 0, stop: 0 };
      for (const s of segs) tot[s.kind] += s.to - s.from;
      const first = Math.min(...segs.map(s => s.from), ...marks.map(m => m.at));
      out.push({ key: L.key, project: L.project, task: L.task, draft: L.draft, title: L.title, segs, marks, totals: tot, first, ended });
    }
    out.sort((a, b) => a.first - b.first);
    const totals = { work: 0, you: 0, stop: 0 };
    let longestWait = null;
    for (const L of out) {
      for (const k in totals) totals[k] += L.totals[k];
      for (const s of L.segs) if (s.kind === 'you' && (!longestWait || s.to - s.from > longestWait.ms)) longestWait = { ms: s.to - s.from, title: L.title, task: L.task, draft: L.draft, open: s.to === to };
    }
    let from = out.length ? Math.min(...out.map(l => l.first)) : to - 60 * MIN;
    from = Math.max(since, Math.floor(from / (30 * MIN)) * 30 * MIN);
    if (to - from < 60 * MIN) from = Math.max(since, to - 60 * MIN);
    return { from, to, lanes: out, totals, longestWait };
  }

  function dur(ms) {
    const m = Math.round(ms / MIN);
    if (m < 1) return L('meno di 1 min');
    if (m < 60) return L('{0} min', m);
    const h = Math.floor(m / 60), r = m % 60;
    return r ? L('{0} h {1} min', h, r) : L('{0} h', h);
  }

  // Tacche dell'asse orario: ogni ora, o ogni mezz'ora se la finestra è corta.
  function ticks(from, to) {
    const span = to - from, step = span <= 3 * 60 * MIN ? 30 * MIN : span <= 8 * 60 * MIN ? 60 * MIN : 120 * MIN;
    const out = [];
    for (let t = Math.ceil(from / step) * step; t <= to; t += step) out.push(t);
    return out;
  }

  const api = { lanes, dur, ticks, startOfDay, STEP_LABEL };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatDay = api;
})(typeof window !== 'undefined' ? window : globalThis);

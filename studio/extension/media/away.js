// «Mentre eri via»: cosa è cambiato dall'ultima volta che hai guardato il pannello.
// Funziona nel pannello (window.MaatAway) e in node (require) per i test.
(function (root) {
  'use strict';

  // testi dell'interfaccia: L di media/i18n.js (nel pannello window.MaatI18n, in node require)
  const L = (s, ...a) => (typeof window !== 'undefined' && window.MaatI18n ? window.MaatI18n : require('./i18n')).L(s, ...a);

  // Per ogni task o specifica conta solo l'ultimo fatto importante dopo `since`.
  function kindOf(e) {
    if (e.type === 'merged') return 'merged';
    if (e.type === 'tests') return e.ok ? 'green' : 'red';
    if (e.type !== 'status') return null;
    if (e.step === 'done' || e.state === 'done') return e.draft ? 'ready' : 'done';
    if (e.state === 'waiting') return 'question';
    if (e.state === 'stopped') return 'stop';
    return 'run'; // di nuovo al lavoro: annulla una domanda o una fermata di prima
  }
  const TEXT = { merged: 'unita', done: 'fatta: pronta da unire', ready: 'specifica pronta', question: 'ha una domanda per te', stop: 'si è fermata', red: 'test rossi', green: 'test verdi' };
  const ORDER = { question: 0, stop: 1, red: 2, done: 3, ready: 4, merged: 5, green: 6 };

  // projects: [{ repo, name, events, tasks, drafts }]; ritorna { items, counts } con gli elementi ancora attuali segnati open.
  // Per ogni elemento: vince l'ultimo cambio di stato (o l'unione); i test contano se sono rossi e più recenti,
  // oppure se non è successo altro.
  function digest(projects, since, now) {
    const by = new Map();
    for (const p of projects || []) {
      for (const e of p.events || []) {
        if (!e || typeof e.at !== 'number' || e.at <= since || (now && e.at > now)) continue;
        const k = kindOf(e);
        if (!k || !(e.task || e.draft)) continue;
        const key = p.repo + '|' + (e.task ? 't:' + e.task : 'd:' + e.draft);
        if (!by.has(key)) by.set(key, { main: null, test: null });
        const slot = by.get(key), it = { kind: k, at: e.at, title: e.title || '', task: e.task || null, draft: e.task ? null : e.draft, project: p.repo, projectName: p.name || '' };
        const f = k === 'red' || k === 'green' ? 'test' : 'main';
        if (!slot[f] || slot[f].at <= e.at) slot[f] = it;
        if (e.title) for (const x of [slot.main, slot.test]) if (x) x.title = e.title;
      }
    }
    const last = new Map();
    for (const [key, { main, test }] of by) {
      const pick = test && test.kind === 'red' && (!main || test.at >= main.at) ? test : main || test;
      if (pick.kind !== 'run') last.set(key, pick);
    }
    const items = [...last.values()];
    for (const it of items) it.text = L(TEXT[it.kind]); // TEXT resta in italiano: la lingua si sa solo al momento
    // ancora attuale? (la domanda è ancora aperta, la task è ancora da unire…)
    for (const it of items) {
      const p = (projects || []).find(x => x.repo === it.project) || {};
      const x = it.task ? (p.tasks || []).find(t => t.id === it.task) : (p.drafts || []).find(d => d.id === it.draft);
      const st = x ? x.st : null;
      it.open = !!x && ({ question: ['you'], stop: ['stop'], done: ['done'], ready: ['ready'], red: ['run', 'you', 'done', 'stop'] }[it.kind] || []).includes(st);
    }
    items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.at - a.at);
    const counts = {};
    for (const it of items) counts[it.kind] = (counts[it.kind] || 0) + 1;
    return { items, counts };
  }

  // Una frase breve: «2 fatte · 1 domanda · test rossi su 1»
  function headline(counts) {
    const c = counts || {}, out = [];
    const n = (k, one, many) => c[k] ? out.push(`${c[k]} ${c[k] === 1 ? one : many}`) : null;
    n('question', L('domanda nuova'), L('domande nuove'));
    n('stop', L('ferma'), L('ferme'));
    n('red', L('con i test rossi'), L('con i test rossi'));
    n('done', L('fatta'), L('fatte'));
    n('ready', L('specifica pronta'), L('specifiche pronte'));
    n('merged', L('unita'), L('unite'));
    return out.join(' · ');
  }

  const api = { digest, headline, TEXT };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatAway = api;
})(typeof window !== 'undefined' ? window : globalThis);

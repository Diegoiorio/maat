'use strict';
// «Sistema tutto automaticamente»: le voci di «Da sistemare» (lib/env.js), corrette in ordine, una dopo l'altra.
// Qui solo l'ordine, l'avanzamento e il riepilogo; le correzioni vere (installare, impostare, committare) sono funzioni
// passate da chi chiama (lib/autofix-host.js), così si prova senza VS Code. Ogni correzione risponde con
// { status: 'fixed' | 'needs' | 'failed', reason? }: 'needs' = serve una tua mossa (un accesso, una conferma negata,
// un passo che resta a mano).
const { L } = require('../media/i18n');

// Prima quello da cui dipende il resto: git, poi il motore (programma, accesso, Maat), poi il progetto.
const ORDER = ['git', 'setup', 'maatUser', 'commitSettings', 'tests', 'loginMethod'];
const rank = it => { const i = ORDER.indexOf(it.auto || it.guide || ''); return i < 0 ? ORDER.length : i; };

// Le voci da correggere, nell'ordine, una per correzione (programma, accesso e Maat sono una sola: «setup»).
function plan(items) {
  const out = [], seen = new Set();
  for (const it of [...(items || [])].sort((a, b) => rank(a) - rank(b))) {
    const id = it.auto || it.guide || null;
    const k = id ? `${id}` : `key:${it.key}`;
    if (seen.has(k)) { const g = out.find(x => x.id === id); if (g) g.items.push(it); continue; }
    seen.add(k);
    out.push({ id, items: [it], title: it.title, manual: !it.auto });
  }
  return out;
}

// Esegue le correzioni. handlers[id](step) → { status, reason }. onStep({ index, total, id, title, state }) per
// l'avanzamento ('run', poi lo stato finale). recheck() (facoltativo) → le voci di adesso: una correzione che dice
// «fatto» ma la cui voce c'è ancora è «non riuscita»; una voce sparita da sola (sistemata da un'altra) è «fatta».
async function runAll(items, { handlers = {}, onStep = () => {}, recheck = null, cancelled = () => false } = {}) {
  const steps = plan(items);
  const results = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (cancelled()) { results.push({ ...s, status: 'needs', reason: L('interrotto') }); continue; }
    onStep({ index: i, total: steps.length, id: s.id, title: s.title, state: 'run' });
    let r;
    const h = s.id && handlers[s.id];
    if (!h) r = { status: 'needs', reason: s.items[0].fix || '' };
    else {
      try { r = (await h(s)) || { status: 'fixed' }; } catch (e) { r = { status: 'failed', reason: String((e && e.message) || e).split('\n')[0] }; }
    }
    if (!['fixed', 'needs', 'failed'].includes(r.status)) r = { ...r, status: 'failed' };
    results.push({ ...s, ...r });
    onStep({ index: i, total: steps.length, id: s.id, title: s.title, state: r.status, reason: r.reason || '' });
  }
  if (recheck) {
    let after = null;
    try { after = await recheck(); } catch { after = null; }
    if (after) {
      const still = new Set(after.map(x => x.key));
      for (const r of results) {
        const left = r.items.filter(it => still.has(it.key));
        if (!left.length && r.status !== 'fixed') { r.status = 'fixed'; r.reason = ''; }
        else if (left.length && r.status === 'fixed') { r.status = 'failed'; r.reason = r.reason || L('dopo la correzione «{0}» c\'è ancora', left[0].title); }
      }
    }
  }
  return { results, summary: summarize(results) };
}

function summarize(results) {
  const pick = st => results.filter(r => r.status === st).map(r => ({ title: r.title, reason: r.reason || '' }));
  return { fixed: pick('fixed'), needs: pick('needs'), failed: pick('failed') };
}

// Il riepilogo in testo: una riga di titolo e le righe di dettaglio.
function summaryText(s) {
  const head = !s.needs.length && !s.failed.length ? L('Sistemato tutto ({0}).', s.fixed.length)
    : L('Sistemati {0} · da fare da te {1} · non riusciti {2}.', s.fixed.length, s.needs.length, s.failed.length);
  const lines = [
    ...s.fixed.map(x => `✓ ${x.title}${x.reason ? ` — ${x.reason}` : ''}`),
    ...s.needs.map(x => `→ ${x.title}${x.reason ? ` — ${x.reason}` : ''}`),
    ...s.failed.map(x => `✕ ${x.title}${x.reason ? ` — ${x.reason}` : ''}`),
  ];
  return { head, detail: lines.join('\n') };
}

module.exports = { ORDER, plan, runAll, summarize, summaryText };

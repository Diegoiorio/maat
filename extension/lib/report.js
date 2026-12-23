'use strict';
// Il resoconto in markdown: cosa è stato fatto, cosa è in corso, cosa aspetta. Per una riunione o un passaggio di
// consegne. Funzione pura sul modello del pannello.
const DAY = require('../media/day');
const PHASES = ['Piano', 'Codice e test', 'Revisione', 'Prova reale', 'Fatta'];

const hm = ms => new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const one = s => String(s || '').replace(/\s+/g, ' ').trim();
const tok = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n);

function lastTest(t) {
  const r = (t.testRuns || []).slice(-1)[0];
  if (r) return `test ${r.ok ? 'verdi' : 'rossi'}${r.passed != null ? ` (${r.passed} passati${r.failed ? `, ${r.failed} falliti` : ''})` : ''}`;
  if (t.tests && t.tests.passed != null) return `test riportati da Claude: ${t.tests.passed} passati${t.tests.failed ? `, ${t.tests.failed} falliti` : ''}`;
  return '';
}

function report(projects, { now = Date.now(), since = null } = {}) {
  const start = since != null ? since : (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const out = [`# Resoconto · ${new Date(now).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}`, ''];
  let totTok = 0, nMerged = 0, nOpen = 0, nYou = 0;
  for (const p of projects) {
    const tasks = p.tasks || [], drafts = (p.drafts || []).filter(d => d.st !== 'task');
    const merged = tasks.filter(t => t.st === 'merged' && t.mergedAt && t.mergedAt >= start);
    const done = tasks.filter(t => t.st === 'done' && !t.altState);
    // proposte della stessa richiesta: un gruppo per radice, se almeno una è fatta
    const groups = new Map();
    for (const t of tasks) if (t.altState === 'choose') { const r = t.altOf || t.id; if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); }
    const choose = [...groups.values()].filter(g => g.some(t => t.st === 'done')).map(g => g.sort((a, b) => (a.created || 0) - (b.created || 0)));
    const dropped = tasks.filter(t => t.altState === 'superseded');
    const run = tasks.filter(t => t.st === 'run');
    const you = tasks.filter(t => t.st === 'you');
    const stop = tasks.filter(t => t.st === 'stop' || t.st === 'block');
    for (const t of tasks) if (t.live) totTok += t.live.tokens.total;
    for (const d of drafts) if (d.live) totTok += d.live.tokens.total;
    nMerged += merged.length; nOpen += tasks.filter(t => t.st !== 'merged').length; nYou += you.length + drafts.filter(d => d.st === 'you').length;
    if (!merged.length && !done.length && !choose.length && !dropped.length && !run.length && !you.length && !stop.length && !drafts.length) continue;
    out.push(`## ${p.name}${p.percent != null ? ` · ${p.percent}%` : ''}`, '');
    const D = DAY.lanes(p.events || [], { now, since: start });
    if (D.totals.work || D.totals.you) {
      const W = D.longestWait;
      out.push(`Tempo: Claude ha lavorato ${DAY.dur(D.totals.work)} · ha aspettato te ${DAY.dur(D.totals.you)}${W && W.ms >= 5 * 60000 ? ` (la più lunga: ${W.title}, ${DAY.dur(W.ms)}${W.open ? ', ancora aperta' : ''})` : ''}`, '');
    }
    const sec = (title, list, line) => { if (list.length) out.push(`**${title}**`, '', ...list.map(line), ''); };
    sec('Unite', merged, t => `- ${t.title} · alle ${hm(t.mergedAt)}${t.adds || t.dels ? ` · +${t.adds || 0} −${t.dels || 0} righe` : ''}`);
    sec('Fatte, da unire', done, t => `- ${t.title}${lastTest(t) ? ` · ${lastTest(t)}` : ''}${(t.outOfPlan || []).length ? ` · ${t.outOfPlan.length} file fuori dal piano` : ''}${t.summary ? `\n  ${one(t.summary)}` : ''}`);
    sec('Da scegliere fra più proposte', choose, g => `- ${g[0].title.replace(/ · proposta \d+$/, '')} · ${g.length} proposte${g.map((t, i) => `\n  P${i + 1}: ${t.st === 'done' ? 'fatta' : `${PHASES[t.at]} ${t.percent}%`}${lastTest(t) ? ` · ${lastTest(t)}` : ''} · +${t.adds || 0} −${t.dels || 0}${t.summary ? ` · ${one(t.summary)}` : ''}`).join('')}`);
    sec('Proposte superate, da scartare', dropped, t => `- ${t.title} · unita al suo posto: ${t.supersededBy}`);
    sec('Al lavoro', run, t => {
      const d = (t.todo || []).filter(x => x.done).length;
      return `- ${t.title} · ${PHASES[t.at]} · ${t.percent}%${t.todo && t.todo.length ? ` · piano ${d}/${t.todo.length}` : ''}${t.now ? `\n  Adesso: ${one(t.now)}` : ''}${t.idleMin ? `\n  ⚠ nessuna attività da ${t.idleMin} min` : ''}`;
    });
    sec('Aspettano una risposta', you, t => `- ${t.title} · ${PHASES[t.at]}${t.questions && t.questions.length ? `\n  ${one(t.questions[0].text)}${t.questions.length > 1 ? ` (e altre ${t.questions.length - 1})` : ''}` : ''}`);
    sec('Ferme o in attesa', stop, t => `- ${t.title} · ${one(t.state)}`);
    sec('Specifiche in preparazione', drafts, d => `- ${one(((d.spec || '').match(/^#\s+(.+)$/m) || [])[1] || (d.fields && d.fields.title) || (d.free || '').split('\n')[0].replace(/^#+\s*/, '')) || 'Bozza'} · ${{ draft: 'bozza', run: 'Claude ci lavora', you: 'domande per te', stop: 'ferma', ready: 'pronta' }[d.st] || d.st}`);
  }
  out.splice(2, 0, `${nMerged} unite · ${nOpen} aperte · ${nYou} aspettano una risposta${totTok ? ` · ${tok(totTok)} token nelle sessioni aperte` : ''}`, '');
  if (out.length <= 4) out.push('Niente da riferire.');
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

module.exports = { report };

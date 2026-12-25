'use strict';
// Il resoconto in markdown: cosa è stato fatto, cosa è in corso, cosa aspetta. Per una riunione o un passaggio di
// consegne. Funzione pura sul modello del pannello.
const DAY = require('../media/day');
const I = require('../media/i18n');
const { L } = I;
const PHASES = () => [L('Piano'), L('Codice e test'), L('Revisione'), L('Prova reale'), L('Fatta')];
const LOC = () => (I.getLang() === 'it' ? 'it-IT' : 'en-US');

const hm = ms => new Date(ms).toLocaleTimeString(LOC(), { hour: '2-digit', minute: '2-digit' });
// La percentuale come la mostra il pannello (progressOf in model.js): «≈» se stimata, niente per una nativa senza piano.
const pctOf = t => { const g = t.progress || { pct: t.percent }; return typeof g.pct === 'number' ? `${g.estimated ? '≈' : ''}${g.pct}%` : ''; };
const one = s => String(s || '').replace(/\s+/g, ' ').trim();
const tok = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n);

function lastTest(t) {
  const r = ('lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0]);
  const counts = (p, f) => (f ? L('{0} passati, {1} falliti', p, f) : L('{0} passati', p));
  if (r) return `${r.ok ? L('test verdi') : L('test rossi')}${r.passed != null ? ` (${counts(r.passed, r.failed)})` : ''}`;
  if (t.tests && t.tests.passed != null) return L('test riportati da Claude: {0}', counts(t.tests.passed, t.tests.failed));
  return '';
}

function report(projects, { now = Date.now(), since = null } = {}) {
  const start = since != null ? since : (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const out = ['# ' + L('Resoconto · {0}', new Date(now).toLocaleDateString(LOC(), { weekday: 'long', day: 'numeric', month: 'long' })), ''];
  const PH = PHASES();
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
      out.push(`${L('Tempo: Claude ha lavorato {0} · ha aspettato te {1}', DAY.dur(D.totals.work), DAY.dur(D.totals.you))}${W && W.ms >= 5 * 60000 ? ` (${L('la più lunga: {0}, {1}', W.title, DAY.dur(W.ms))}${W.open ? L(', ancora aperta') : ''})` : ''}`, '');
    }
    const sec = (title, list, line) => { if (list.length) out.push(`**${title}**`, '', ...list.map(line), ''); };
    sec(L('Unite'), merged, t => `- ${t.title} · ${L('alle {0}', hm(t.mergedAt))}${t.adds || t.dels ? ` · ${L('+{0} −{1} righe', t.adds || 0, t.dels || 0)}` : ''}`);
    sec(L('Fatte, da unire'), done, t => `- ${t.title}${lastTest(t) ? ` · ${lastTest(t)}` : ''}${(t.outOfPlan || []).length ? ` · ${L('{0} file fuori dal piano', t.outOfPlan.length)}` : ''}${t.summary ? `\n  ${one(t.summary)}` : ''}`);
    sec(L('Da scegliere fra più proposte'), choose, g => `- ${g[0].title.replace(/ · proposta \d+$/, '')} · ${L('{0} proposte', g.length)}${g.map((t, i) => `\n  P${i + 1}: ${t.st === 'done' ? L('fatta') : `${PH[t.at]} ${pctOf(t)}`}${lastTest(t) ? ` · ${lastTest(t)}` : ''} · +${t.adds || 0} −${t.dels || 0}${t.summary ? ` · ${one(t.summary)}` : ''}`).join('')}`);
    sec(L('Proposte superate, da scartare'), dropped, t => `- ${t.title} · ${L('unita al suo posto: {0}', t.supersededBy)}`);
    sec(L('Al lavoro'), run, t => {
      const d = (t.todo || []).filter(x => x.done).length;
      return `- ${t.title} · ${PH[t.at]}${pctOf(t) ? ` · ${pctOf(t)}` : ''}${t.todo && t.todo.length ? ` · ${L('piano {0}/{1}', d, t.todo.length)}` : ''}${t.now ? `\n  ${L('Adesso: {0}', one(t.now))}` : ''}${t.idleMin ? `\n  ⚠ ${L('nessuna attività da {0} min', t.idleMin)}` : ''}`;
    });
    sec(L('Aspettano una risposta'), you, t => `- ${t.title} · ${PH[t.at]}${t.questions && t.questions.length ? `\n  ${one(t.questions[0].text)}${t.questions.length > 1 ? ` ${L('(e altre {0})', t.questions.length - 1)}` : ''}` : ''}`);
    sec(L('Ferme o in attesa'), stop, t => `- ${t.title} · ${one(t.state)}`);
    sec(L('Specifiche in preparazione'), drafts, d => `- ${one(((d.spec || '').match(/^#\s+(.+)$/m) || [])[1] || (d.fields && d.fields.title) || (d.free || '').split('\n')[0].replace(/^#+\s*/, '')) || L('Bozza')} · ${{ draft: L('bozza'), run: L('Claude ci lavora'), you: L('domande per te'), stop: L('ferma'), ready: L('pronta') }[d.st] || d.st}`);
  }
  out.splice(2, 0, `${L('{0} unite · {1} aperte · {2} aspettano una risposta', nMerged, nOpen, nYou)}${totTok ? ` · ${L('{0} token nelle sessioni aperte', tok(totTok))}` : ''}`, '');
  if (out.length <= 4) out.push(L('Niente da riferire.'));
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

module.exports = { report };

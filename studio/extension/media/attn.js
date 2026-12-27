// Cose che aspettano te, per tipo: le stesse regole di «Da fare per te» (media/panel/inbox.js), senza i testi.
// Funziona nel pannello (window.MaatAttn: la striscia in cima) e in node (require: il numero sull'icona di Maat Studio).
(function (root) {
  'use strict';

  // projects: i progetti del modello; only: solo quello con questo repo. Un elemento per cosa da fare, come inboxItems.
  function items(projects, only) {
    const out = [];
    for (const p of projects || []) {
      if (only && p.repo !== only) continue;
      const chose = new Set();
      for (const t of p.tasks || []) {
        const last = 'lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0];
        if (t.altState === 'superseded') { out.push({ kind: 'superseded', task: t.id, repo: p.repo }); continue; }
        if (t.st === 'done' && t.altState === 'choose') {
          const r = t.altOf || t.id;
          if (!chose.has(r)) { chose.add(r); out.push({ kind: 'choose', task: t.id, repo: p.repo }); }
          continue;
        }
        if (t.st === 'you' || t.view === 'wait') out.push({ kind: 'question', task: t.id, repo: p.repo });
        else if (t.view === 'unsure' && t.st === 'run') out.push({ kind: 'idle', task: t.id, repo: p.repo }); // come la casella (inbox.js)
        else if (t.idleMin) out.push({ kind: 'idle', task: t.id, repo: p.repo });
        else if (t.st === 'stop') out.push({ kind: 'stop', task: t.id, repo: p.repo });
        else if (t.st === 'done') out.push({ kind: 'merge', task: t.id, repo: p.repo });
        if (t.st === 'done' && t.behind > 0 && t.worktree) out.push({ kind: 'behind', task: t.id, repo: p.repo });
        if (last && t.st !== 'merged' && t.testState === 'stale' && t.st === 'done') out.push({ kind: 'tests', stale: true, task: t.id, repo: p.repo });
        else if (last && !last.ok && t.st !== 'merged' && t.testState !== 'stale') out.push({ kind: 'tests', task: t.id, repo: p.repo });
      }
      for (const e of (p.env || []).filter(x => x.level === 'error')) out.push({ kind: 'env', env: e.title, repo: p.repo });
      for (const d of p.drafts || []) {
        // al lavoro solo in apparenza (lib/model.js draftExtras): aspetta te nel terminale
        if (d.st === 'you' || d.view === 'wait') out.push({ kind: 'dquestion', draft: d.id, repo: p.repo });
        else if (d.st === 'ready') out.push({ kind: 'dready', draft: d.id, repo: p.repo });
        else if (d.st === 'stop') out.push({ kind: 'dstop', draft: d.id, repo: p.repo });
      }
    }
    return out;
  }

  // I gruppi della striscia, in quest'ordine: risposte, test rossi, pronte da unire, ferme, ambiente.
  const BUCKETS = ['answer', 'tests', 'merge', 'stop', 'env'];
  const BY_KIND = { behind: 'merge', question: 'answer', dquestion: 'answer', choose: 'answer', dready: 'answer', tests: 'tests', merge: 'merge', stop: 'stop', idle: 'stop', dstop: 'stop', superseded: 'stop', env: 'env' };
  // i test «da rifare» sono di una task fatta: stanno con le pronte da unire, non con i test rossi
  function bucketOf(it) { return it.kind === 'tests' && it.stale ? 'merge' : BY_KIND[it.kind] || 'stop'; }
  const keyOf = it => it.task ? 't:' + it.task : it.draft ? 'd:' + it.draft : 'e:' + (it.repo || '') + ':' + (it.env || it.title || '');

  // Quante cose per gruppo (una task conta una volta per gruppo) e in tutto (come il numero di «Da fare per te»).
  function counts(list) {
    const c = { total: list.length };
    for (const b of BUCKETS) c[b] = new Set(list.filter(it => bucketOf(it) === b).map(keyOf)).size;
    return c;
  }

  const api = { items, counts, bucketOf, keyOf, BUCKETS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MaatAttn = api;
})(typeof window !== 'undefined' ? window : globalThis);

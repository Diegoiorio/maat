// Pannello di Maat Studio — il consiglio del momento: una raccomandazione per zona (progetto, specifica, task), da regole
// semplici sui dati del modello, mai da una chiamata all'AI. Una alla volta, con il pulsante che la mette in pratica,
// e si può nascondere («Non ora»): resta nascosta finché la situazione non cambia (la chiave include i dati).
'use strict';
  const advHidden = new Set(saved.advHidden || []);
  const lastRun = t => ('lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0]) || null;
  // Regole del progetto (Panoramica, Unioni, Lavagna), dalla più urgente
  function projectAdvice(p) {
    const tasks = p.tasks || [], ready = tasks.filter(t => t.st === 'done' && !t.altState && t.worktree);
    // 1. test vecchi su una task pronta: rifarli prima di unire
    const stale = ready.find(t => t.testState === 'stale');
    if (stale) return { id: `stale:${stale.id}:${(lastRun(stale) || {}).at || ''}`, text: L('I test di «{0}» sono vecchi: rifalli prima di unire.', stale.title), why: L('Il codice è cambiato dopo l\'ultima esecuzione: il verde di prima non vale più.'), btn: L('Esegui i test'), act: 'runTests', id2: stale.id, topic: 'tests' };
    // 2. test rossi su una task pronta: farli correggere
    const red = ready.find(t => t.testState !== 'stale' && lastRun(t) && lastRun(t).ok === false);
    if (red) return { id: `red:${red.id}:${lastRun(red).at || ''}`, text: L('«{0}» ha i test rossi: falli correggere prima di unirla.', red.title), why: byEngine(CUR(), L('Claude riceve l\'errore dei test e prova a sistemarli; poi i test ripartono.')), btn: byEngine(CUR(), L('Fai correggere a Claude')), act: 'fixTests', id2: red.id, topic: 'tests' };
    // 3. pronta ma partita da un codice vecchio: aggiornarla
    const behind = ready.find(t => t.behind > 0);
    if (behind) return { id: `behind:${behind.id}:${behind.behind}`, text: L('«{0}» è partita da un {1} più vecchio: aggiornala prima di unirla.', behind.title, behind.base || 'main'), why: L('Così i test girano sul codice di adesso. Si può annullare.'), btn: L('Aggiorna da {0}', behind.base || 'main'), act: 'updateBase', id2: behind.id, topic: 'update' };
    // 4. più pronte e conflitti previsti: l'ordine consigliato
    const order = (p.conflicts && p.conflicts.order) || [], conflicts = (p.conflicts && p.conflicts.conflicts) || 0;
    const first = ready.length > 1 && conflicts ? order.map(id => ready.find(t => t.id === id)).find(Boolean) : null;
    if (first) return { id: `order:${first.id}:${order.join(',')}`, text: L('Unisci prima «{0}»: è l\'ordine con meno conflitti.', first.title), why: (p.conflicts && p.conflicts.reason) || L('Le altre si aggiornano dopo e risolvono i conflitti una volta sola.'), btn: L('Unisci…'), act: 'merge', id2: first.id, topic: 'conflicts' };
    // 5. due task al lavoro sullo stesso file: valutare di farne aspettare una
    const busy = new Set(tasks.filter(t => ['run', 'you'].includes(t.st)).map(t => t.id));
    const ov = (p.links || []).find(l => l.kind === 'overlap' && !l.planned && busy.has(l.a) && busy.has(l.b));
    if (ov) { const a = tasks.find(t => t.id === ov.a), b = tasks.find(t => t.id === ov.b); return { id: `overlap:${ov.a}:${ov.b}:${(ov.files || []).join(',')}`, text: L('«{0}» e «{1}» toccano lo stesso file ({2}): considera di far aspettare una delle due.', a.title, b.title, (ov.files || [])[0] || '?'), why: L('Se lavorano insieme, all\'unione la seconda dovrà risolvere i conflitti.'), btn: L('Fai aspettare «{0}»…', b.title), act: 'waitFor', id2: b.id, topic: 'conflicts' }; }
    return null;
  }
  // Regole della specifica in scrittura (Studio)
  function studioAdvice(s) {
    if (!s) return null;
    const q = Q.analyze(s), words = q.words;
    if (words < 6) return null; // prima scrivi l'idea: nessun consiglio su un campo vuoto
    const crit = q.checks.find(c => c.id === 'criteria');
    if (crit && !crit.ok) return { id: 'studio:criteria', text: L('Questa specifica non dice come verificare il risultato: aggiungi un criterio.'), why: byEngine(CUR(), L('Ogni criterio diventa un test o una prova: senza, «fatto» lo decide Claude.')), btn: s.kind === 'free' ? L('Inserisci la struttura') : L('+ Criterio'), local: s.kind === 'free' ? 'structure' : 'criteria', topic: 'spec' };
    const risk = q.suggestions.find(x => x.kind === 'risk');
    if (risk) return { id: `studio:risk:${risk.key}`, text: risk.text, why: L('Il piano si fermerà per la tua approvazione prima di scrivere il codice.'), btn: L('Segna come delicata'), local: `del:${risk.key}`, topic: 'spec' };
    return null;
  }
  // Regole della task aperta (Riepilogo)
  function taskAdvice(p, t) {
    if (!t || !t.worktree || t.st === 'merged') return null;
    if (t.idleMin && t.st === 'run') return null; // c'è già il riquadro «Ferma?» con il pulsante
    if (t.st === 'done' && t.testState === 'stale') return { id: `tstale:${t.id}:${(lastRun(t) || {}).at || ''}`, text: L('I test sono vecchi: rifalli prima di unire.'), why: L('Il codice è cambiato dopo l\'ultima esecuzione.'), btn: L('Esegui i test'), act: 'runTests', id2: t.id, topic: 'tests' };
    if (lastRun(t) && lastRun(t).ok === false && t.testState !== 'stale') return { id: `tred:${t.id}:${lastRun(t).at || ''}`, text: byEngine(t, L('I test sono rossi: falli correggere a Claude, con l\'errore.')), why: L('Unire con i test rossi porterebbe l\'errore nel ramo principale.'), btn: byEngine(t, L('Fai correggere a Claude')), act: 'fixTests', id2: t.id, topic: 'tests' };
    if (t.st === 'done' && t.behind > 0) return { id: `tbehind:${t.id}:${t.behind}`, text: L('Il ramo {0} è andato avanti: aggiorna la task prima di unirla.', t.base || 'main'), why: L('Si può annullare; se c\'è un conflitto si ferma senza cambiare niente.'), btn: L('Aggiorna da {0}', t.base || 'main'), act: 'updateBase', id2: t.id, topic: 'update' };
    if (t.st === 'done' && !lastRun(t) && !t.altState) return { id: `tnone:${t.id}`, text: L('È fatta, ma i test non sono ancora stati eseguiti dal pannello.'), why: L('L\'unione vale solo con test verdi su questo codice.'), btn: L('Esegui i test'), act: 'runTests', id2: t.id, topic: 'tests' };
    return null;
  }
  function adviceBox(a) {
    if (!a || advHidden.has(a.id)) return '';
    const btn = a.act ? `<button class="btn small primary" data-act="${esc(a.act)}" data-id="${esc(a.id2 || '')}">${esc(a.btn)}</button>` : a.local ? `<button class="btn small primary" data-adv-local="${esc(a.local)}">${esc(a.btn)}</button>` : '';
    return `<div class="advice" role="note" data-adv="${esc(a.id)}"><span class="advk">${L('Consiglio')}</span><div class="grow"><b>${esc(a.text)}</b>${a.why ? `<div class="muted small">${esc(a.why)}</div>` : ''}</div>${btn}${a.topic ? helpBtn(a.topic) : ''}<button class="btn small ghost" data-adv-x="${esc(a.id)}"${tipAttr(L('Non ora'), L('Nasconde questo consiglio finché la situazione non cambia.'))}>${L('Non ora')}</button></div>`;
  }
  // la zona del consiglio nella vista principale (render.js)
  function adviceSlot(p) {
    if (!p) return '';
    if (['overview', 'merge', 'board'].includes(view)) return adviceBox(projectAdvice(p));
    return '';
  }
  document.addEventListener('click', e => {
    const T = e.target; if (!T || !T.closest) return;
    const x = T.closest('[data-adv-x]');
    if (x) { e.stopPropagation(); advHidden.add(x.dataset.advX); saved.advHidden = [...advHidden].slice(-60); persist(); return rerenderDetailOrMain(); }
    const lo = T.closest('[data-adv-local]');
    if (lo && studio) {
      e.stopPropagation();
      const k = lo.dataset.advLocal;
      if (k === 'criteria') { studio.fields.criteria = (studio.fields.criteria || []).filter(c => c.trim()).concat(['']); studio.focus = null; studioChanged(); rerenderMain(); const n = document.querySelectorAll('[data-crit]'); if (n.length) n[n.length - 1].focus(); return; }
      if (k === 'structure') { studio.free = (studio.free.trim() ? studio.free.trim() + '\n\n' : '') + '## Criteri di accettazione\n\n- [ ] \n- [ ] \n'; studio.focus = 'free'; studioChanged(); return rerenderMain(); }
      if (k.startsWith('del:')) { studio.fields.delicate = [...new Set([...(studio.fields.delicate || []), k.slice(4)])]; studioChanged(); return rerenderMain(); }
    }
  }, true);

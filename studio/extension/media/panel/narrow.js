// Pannello di Maat Studio — pannello stretto (320–980 px, per esempio accanto all'editor): la barra laterale diventa un
// selettore in alto che apre l'elenco dei progetti, il dettaglio della task si apre a tutto schermo con «← Indietro».
// La disposizione la fa il CSS (panel-narrow.css, con le stesse soglie); qui solo lo stato: elenco aperto, dettaglio chiuso.
'use strict';
  // ---------- pannello stretto ----------
  const NARROW_SIDE = 760;   // fino a qui la barra laterale è un selettore in alto
  const NARROW_DETAIL = 980; // fino a qui il dettaglio della task copre la vista, con «← Indietro»
  let sideOpen = false;      // l'elenco dei progetti aperto dal selettore
  let detailClosedFor = null; // la task il cui dettaglio è stato chiuso con «← Indietro» (solo nel pannello stretto)
  const vw = () => (typeof innerWidth === 'number' && innerWidth > 0 ? innerWidth : 1280);
  const narrowSide = () => vw() <= NARROW_SIDE;
  const narrowDetail = () => vw() <= NARROW_DETAIL;
  // «← Indietro» chiude il dettaglio della task scelta; la scelta resta (tasti m, r…), il dettaglio torna scegliendola.
  const detailClosed = () => narrowDetail() && !!selTask && detailClosedFor === selTask;

  // Da render(): le classi della disposizione stretta.
  function narrowLayout(app, withDetail) {
    if (!narrowSide()) sideOpen = false;
    app.classList.toggle('side-open', sideOpen);
    app.classList.toggle('detail-on', !!withDetail);
    // la scheda aperta resta in vista nella fila delle schede, che nel pannello stretto scorre
    if (narrowSide()) requestAnimationFrame(() => { const on = document.querySelector('#tabs button.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
  }
  // Il selettore in cima all'intestazione (visibile solo nel pannello stretto): dove sei, e quante cose aspettano te.
  function sideToggle() {
    const p = proj();
    const here = p ? p.name : view === 'inbox' ? L('Da fare per te') : view === 'tasks' ? L('Task') : view === 'welcome' ? L('Configurazione') : view === 'focus' ? L('Una alla volta') : L('Tutti i progetti');
    const n = inboxItems().length;
    return `<button class="nsel" data-sidetoggle aria-expanded="${sideOpen}" aria-controls="side"${tipAttr(L('Progetti e task'), L('Apre l\'elenco dei progetti, delle task e delle specifiche.'))}><span class="nsel-i" aria-hidden="true">☰</span><b class="ell">${esc(here)}</b>${n ? ` <span class="badge amber">${n}</span>` : ''}<span aria-hidden="true">▾</span></button>`;
  }
  // In cima al dettaglio (visibile solo quando il dettaglio copre la vista).
  function detailBack() {
    const t = selTask && task(selTask);
    return `<div class="dback"><button class="btn small" data-detail-back>${L('← Indietro')}</button><span class="faint small ell">${t ? esc(t.title) : ''}</span></div>`;
  }
  // Dal gestore dei clic (mode.js → events.js): true se il clic era del pannello stretto.
  function narrowClick(T) {
    if (T.closest('[data-sidetoggle]')) { sideOpen = !sideOpen; render(); return true; }
    if (T.closest('[data-side-scrim]')) { sideOpen = false; render(); return true; }
    if (T.closest('[data-detail-back]')) { detailClosedFor = selTask; document.getElementById('detail').__force = true; render(); return true; }
    // scegliere una task (anche la stessa di prima) riapre il suo dettaglio; una voce dell'elenco chiude l'elenco
    if (T.closest('[data-task]') || T.closest('[data-go-task]') || T.closest('[data-bcard]') || (T.closest('[data-act]') && T.closest('[data-act]').dataset.act === 'select')) detailClosedFor = null;
    if (sideOpen && (T.closest('[data-project]') || T.closest('[data-nav]') || T.closest('[data-tasks]') || T.closest('[data-draft]'))) sideOpen = false;
    return false;
  }
  // Esc chiude l'elenco aperto o il dettaglio a tutto schermo.
  function narrowKey(e) {
    if (e.key !== 'Escape' || document.getElementById('modal').innerHTML) return false;
    if (sideOpen) { sideOpen = false; render(); return true; }
    // la pagina della task: Esc torna alla vista di prima (non mentre scrivi in un campo)
    if (view === 'task' && !(e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) { view = TASK_FROM.includes(taskFrom) ? taskFrom : 'flow'; document.getElementById('main').__force = true; render(); return true; }
    if (narrowDetail() && selTask && !detailClosed() && document.getElementById('app').classList.contains('detail-on')) { detailClosedFor = selTask; render(); return true; }
    return false;
  }
  // Cambiando larghezza la disposizione cambia da sola (CSS); lo stato si riallinea al ridisegno.
  let resizeT = 0;
  addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (data) render(); }, 120); });

// Pannello di Maat Studio — il giro guidato del primo avvio: tre passi sulle parti vere del pannello, saltabile.
'use strict';
  // ---------- giro guidato ----------
  // Compare una volta sola (l'estensione lo ricorda: data.tourDone), quando c'è almeno un progetto e il motore è pronto.
  // Si riapre dalla guida dei tasti (?) o dalla tavolozza dei comandi.
  const TOUR = [
    { sel: ['[data-act="newSpec"]'], title: 'Scrivi cosa vuoi', text: 'Da «Nuova specifica» descrivi la modifica, anche in una riga. Maat Studio ti aiuta a scriverla bene e la fa diventare una task, con un ramo e un worktree solo per lei.' },
    { sel: ['#side .proj', '#side'], title: 'Le tue task', text: 'Qui ci sono i progetti e le task al lavoro, con lo stato e la percentuale. Clic su una task per aprirla, sul nome del progetto per la sua vista. Il numero giallo: le cose che aspettano te.' },
    { sel: ['[data-act="merge"]', '#tabs [data-v="board"]', '#tabs [data-v="merge"]', '[data-nav="inbox"]'], title: 'Unisci quando è pronta', text: 'Quando una task è fatta e i test sono verdi, «Unisci…» la porta nel ramo principale, dopo una conferma. Sulla Lavagna la trascini su «Unite». Premi ? per tutti i tasti rapidi.' },
    { sel: ['.hbtn', '.hq-view'], title: 'Un dubbio? La Guida', text: 'Ogni vista e ogni sezione ha un «?»: spiega cos\'è, come si legge e cosa fare. La Guida (F1) ha anche la legenda dei colori e i problemi frequenti, con la ricerca.' },
  ];
  let tour = null, tourAsked = false, tourSaved = false; // il giro in corso ({ i }); già proposto, già ricordato dall'estensione
  // Da render(): parte da solo la prima volta, se ha senso farlo adesso.
  function maybeTour() {
    if (tour || tourAsked || !data || data.tourDone) return false;
    if (!projects().length || !(data.setup || {}).ready || ['welcome', 'studio', 'draft', 'focus'].includes(view)) return false;
    tourAsked = true;
    startTour();
    return true;
  }
  function startTour() {
    tour = { i: 0 };
    requestAnimationFrame(drawTour);
  }
  function tourTarget(step) {
    for (const s of step.sel) { const el = document.querySelector(s); if (el && el.getBoundingClientRect && el.getBoundingClientRect().width) return el; }
    return null;
  }
  function drawTour() {
    if (!tour) return;
    let box = document.getElementById('tour');
    if (!box) { box = document.createElement('div'); box.id = 'tour'; document.body.appendChild(box); }
    const step = TOUR[tour.i], el = tourTarget(step);
    const r = el ? el.getBoundingClientRect() : null;
    const last = tour.i === TOUR.length - 1;
    const pad = 6;
    const spot = r ? `<div class="tour-spot" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + 2 * pad}px;height:${r.height + 2 * pad}px"></div>` : '<div class="tour-dim"></div>';
    // il fumetto sotto la parte evidenziata, o sopra se non c'è posto; senza parte, al centro
    const bw = 320, x = r ? Math.max(12, Math.min(r.left, innerWidth - bw - 12)) : null;
    const below = r && r.bottom + 190 < innerHeight;
    const pos = r ? `left:${x}px;${below ? `top:${r.bottom + 14}px` : `bottom:${innerHeight - r.top + 14}px`}` : 'left:50%;top:40%;transform:translate(-50%,-50%)';
    box.innerHTML = `${spot}<div class="tour-tip" role="dialog" aria-modal="false" aria-labelledby="tour-h" style="${pos}">
      <div class="tour-n faint small">${L('Giro guidato · {0} di {1}', tour.i + 1, TOUR.length)}</div>
      <h3 id="tour-h">${esc(L(step.title))}</h3><div class="muted">${esc(L(step.text))}</div>
      <div class="tour-b"><span class="tour-dots">${TOUR.map((_, k) => `<i class="${k === tour.i ? 'on' : ''}"></i>`).join('')}</span><span class="grow"></span>
        <button class="btn small ghost" data-tour="skip">${L('Salta il giro')}</button>
        ${tour.i ? `<button class="btn small" data-tour="back">${L('← Indietro')}</button>` : ''}
        <button class="btn small primary" data-tour="next">${last ? L('Ho capito') : L('Avanti →')}</button></div></div>`;
    box.onclick = e => { const b = e.target.closest && e.target.closest('[data-tour]'); if (b) tourGo(b.dataset.tour); };
    const nb = box.querySelector('[data-tour="next"]'); if (nb && nb.focus) nb.focus();
  }
  // next, back, skip; alla fine (o saltando) l'estensione lo ricorda e non ricompare da solo.
  function tourGo(how) {
    if (!tour) return;
    if (how === 'back') tour.i = Math.max(0, tour.i - 1);
    else if (how === 'next' && tour.i < TOUR.length - 1) tour.i++;
    else return endTour();
    drawTour();
  }
  function endTour() {
    tour = null;
    const box = document.getElementById('tour'); if (box) box.innerHTML = '';
    if (data && !data.tourDone && !tourSaved) { tourSaved = true; data.tourDone = true; send('action', { action: 'tourDone', project: '' }); }
  }
  // Dal gestore dei tasti (palette.js): mentre il giro è aperto, Esc lo salta, Invio o → avanti, ← indietro.
  function tourKey(e) {
    if (!tour) return false;
    const how = { Escape: 'skip', Enter: 'next', ArrowRight: 'next', ArrowLeft: 'back' }[e.key];
    if (!how) return false;
    e.preventDefault(); tourGo(how);
    return true;
  }

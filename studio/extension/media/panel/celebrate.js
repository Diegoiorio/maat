// Pannello di Maat Studio — la piccola festa quando un'unione finisce con i test verdi.
'use strict';
  // L'estensione la manda solo con maatStudio.celebrate acceso. Con «riduci animazioni» del sistema niente coriandoli:
  // resta l'avviso. Ritorna come è andata ('confetti' o 'quiet'), per i test.
  let lastCelebration = null;
  function celebrate(m) {
    const titles = (m && m.titles) || [];
    toast(titles.length === 1 ? L('Unita con i test verdi: «{0}»', titles[0]) : L('Unite con i test verdi: {0} task', titles.length), 4000);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return (lastCelebration = 'quiet');
    const box = document.createElement('div');
    box.className = 'celebrate'; box.setAttribute('aria-hidden', 'true');
    const COLORS = ['green', 'blue', 'amber', 'violet', 'cyan'];
    // coriandoli: pochi, piccoli, cadono e spariscono; un segno di spunta al centro
    let h = '<div class="cel-check"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg></div>';
    for (let k = 0; k < 28; k++) {
      const x = Math.round(Math.random() * 100), d = (0.9 + Math.random() * 0.9).toFixed(2), dl = (Math.random() * 0.25).toFixed(2), r = Math.round(Math.random() * 540 - 270);
      h += `<i style="left:${x}%;background:var(--${COLORS[k % COLORS.length]});--r:${r}deg;animation-duration:${d}s;animation-delay:${dl}s"></i>`;
    }
    box.innerHTML = h;
    document.body.appendChild(box);
    setTimeout(() => { if (box.remove) box.remove(); }, 2400);
    return (lastCelebration = 'confetti');
  }

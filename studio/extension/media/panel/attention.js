// Pannello di Maat Studio — la striscia «cosa aspetta te» in cima alla home, al progetto e alla lavagna, e il segnale sonoro.
'use strict';
  // ---------- striscia dell'attenzione ----------
  // I gruppi sono quelli di media/attn.js (gli stessi del numero sull'icona); le righe e i pulsanti sono quelli di
  // «Da fare per te» (inboxItems, inboxRow): un clic su un gruppo apre sotto la striscia le sue cose, ognuna con la sua azione.
  let attnOpen = null; // gruppo aperto, per «<repo o *>|<gruppo>»
  const ATTN_COLOR = { answer: 'amber', tests: 'red', merge: 'green', stop: 'red', env: 'red' };
  const attnBucket = it => window.MaatAttn.bucketOf({ kind: it.kind, stale: it.kind === 'tests' && it.color === 'amber' });
  const attnKey = it => window.MaatAttn.keyOf({ task: it.task, draft: it.draft, repo: it.p.repo, env: it.title });
  function attnGroups(only) {
    const items = inboxItems(only || undefined);
    return window.MaatAttn.BUCKETS.map(b => {
      const list = items.filter(it => attnBucket(it) === b);
      return { b, list, n: new Set(list.map(attnKey)).size };
    }).filter(g => g.n);
  }
  function attnLabel(b, n) {
    if (b === 'answer') return plural(n, L('aspetta una tua risposta'), L('aspettano una tua risposta'));
    if (b === 'tests') return plural(n, L('ha i test rossi'), L('hanno i test rossi'));
    if (b === 'merge') return plural(n, L('pronta da unire'), L('pronte da unire'));
    if (b === 'stop') return plural(n, L('ferma'), L('ferme'));
    return plural(n, L('problema dell\'ambiente'), L('problemi dell\'ambiente'));
  }
  // only: il repo del progetto, o null per tutti i progetti. Niente da fare: nessuna striscia.
  function attnStrip(only) {
    if (!window.MaatAttn) return '';
    const groups = attnGroups(only);
    if (!groups.length) return '';
    const scope = only || '*';
    const open = attnOpen && attnOpen.startsWith(scope + '|') ? attnOpen.slice(scope.length + 1) : null;
    const seg = g => `<button class="attn-seg k-${ATTN_COLOR[g.b]} ${open === g.b ? 'on' : ''}" data-attn="${esc(scope)}|${g.b}" aria-expanded="${open === g.b}"${tipAttr(attnLabel(g.b, g.n), L('Clic per vederle qui sotto, ognuna con la sua azione.'))}><b>${g.n}</b> ${esc(attnLabel(g.b, g.n).replace(/^\d+ /, ''))}</button>`;
    const sel = groups.find(g => g.b === open);
    const list = sel ? `<div class="attn-list">${sel.list.map(it => inboxRow(it, !only)).join('')}</div>` : '';
    return `<div class="attn-wrap"><div class="attn" role="group" aria-label="${L('Cosa aspetta te')}"><span class="attn-ic" aria-hidden="true">!</span>${groups.map(seg).join('<span class="attn-sep">·</span>')}<span class="grow"></span><button class="btn ghost small" data-focus${tipAttr(L('Una alla volta'), L('Le cose che aspettano te, in fila, da sbrigare senza cambiare schermata.'), L('Spazio'))}>▶ ${L('Una alla volta')}</button></div>${list}</div>`;
  }
  // Dal gestore dei clic (events.js): true se il clic era su un gruppo della striscia.
  function attnClick(T) {
    const s = T.closest('[data-attn]');
    if (!s) return false;
    attnOpen = attnOpen === s.dataset.attn ? null : s.dataset.attn;
    rerenderMain();
    return true;
  }

  // Le righe e le schede cliccabili si raggiungono anche con Tab e si aprono con Invio (events.js), come pulsanti.
  function markFocusable() {
    try {
      for (const el of document.querySelectorAll('#main .pcard, #main .irow, #main .nextmove, #main .work, #main .mini.click, #main .trow.click')) {
        if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
        if (!el.getAttribute('role')) el.setAttribute('role', 'button');
      }
    } catch { /* senza DOM vero (test) */ }
  }

  // ---------- segnale sonoro (maatStudio.notify.sound) ----------
  // Due note brevi e basse, con Web Audio: niente file né codice nativo. Senza audio nella webview, niente.
  let chimeCtx = null;
  function chime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      chimeCtx = chimeCtx || new AC();
      const t0 = chimeCtx.currentTime;
      [[660, 0], [880, 0.12]].forEach(([f, at]) => {
        const o = chimeCtx.createOscillator(), g = chimeCtx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(0.06, t0 + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.22);
        o.connect(g); g.connect(chimeCtx.destination); o.start(t0 + at); o.stop(t0 + at + 0.25);
      });
      return true;
    } catch { return false; }
  }

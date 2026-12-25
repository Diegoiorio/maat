// Pannello di Maat Studio — la scheda di una domanda dell'agente: il dubbio, cosa cambia, le scelte con cosa
// comportano, la consigliata e perché, la più prudente; «Decidi tu» e «Non so: scegli la più prudente»; testo libero.
// Le domande arrivano già in una forma sola (lib/questions.js); quelle di prima, solo testo, restano semplici.
'use strict';
  // una risposta data: una scelta, un testo, «Decidi tu» o «Non so»
  const qAnswered = a => !!(a && (a.decide || a.prudent || (a.choice && a.choice.length) || (a.text && a.text.trim())));
  const qRec = q => ((q && q.options) || []).find(o => o.recommended) || null;
  const qPru = q => ((q && q.options) || []).find(o => o.prudent) || null;
  function qCard(q, i, n, a) {
    a = a || {};
    const opts = q.options || [], sel = a.choice || [], rec = qRec(q), pru = qPru(q);
    const row = (k, v, cls) => v ? `<div class="qx ${cls || ''}"><span class="qxk">${k}</span><span>${esc(v)}</span></div>` : '';
    const optHtml = opts.length ? `<div class="qopts" role="group" aria-label="${esc(L('Scelte possibili'))}">${opts.map(o => {
      const on = sel.includes(o.label);
      return `<button class="qo ${on ? 'on' : ''} ${o.recommended ? 'rec-o' : ''}" data-qo="${esc(o.label)}" aria-pressed="${on}">${q.multi ? `<span class="cbx sq">${on ? '✓' : ''}</span>` : ''}<span><b class="qol">${esc(o.label)}</b>${o.recommended ? ` <span class="rec">${L('consigliata')}</span>` : ''}${o.prudent ? ` <span class="pru">${L('più prudente')}</span>` : ''}${o.detail ? `<small><span class="qck">${L('Comporta:')}</span> ${esc(o.detail)}</small>` : ''}</span></button>`;
    }).join('')}</div>${q.multi ? `<div class="faint small">${L('Puoi sceglierne più di una.')}</div>` : ''}` : '';
    const advice = rec ? `<div class="qadv"><span class="qxk">${L('Consiglio')}</span><span>${byEngine(CUR(), L('Claude consiglia «{0}»', esc(rec.label)))}${q.recommendWhy ? `: ${esc(q.recommendWhy)}` : '.'}</span></div>` : '';
    const plain = !opts.length && !q.doubt && !q.why ? `<div class="qx plain"><span class="qxk">${L('Domanda aperta')}</span><span>${byEngine(CUR(), L('Claude non ha proposto delle scelte: rispondi con parole tue, oppure lascia decidere a lui.'))}</span></div>` : '';
    const ifNone = qAnswered(a) ? '' : `<div class="qdef faint small">${rec ? byEngine(CUR(), L('Se non rispondi, Claude sceglie «{0}», la consigliata.', esc(rec.label))) : byEngine(CUR(), L('Se non rispondi, decide Claude e lo scrive nella specifica.'))}</div>`;
    const decideTip = tipAttr(L('Decidi tu'), rec ? byEngine(CUR(), L('Claude usa la scelta che consiglia: «{0}».', rec.label)) : byEngine(CUR(), L('Claude sceglie la strada che gli sembra migliore e la scrive nella specifica, dove puoi rileggerla.')));
    const prudentTip = tipAttr(L('Non so: scegli la più prudente'), pru ? byEngine(CUR(), L('Claude usa «{0}»: è la scelta che cambia meno e si annulla più facilmente.', pru.label)) : byEngine(CUR(), L('Claude sceglie la strada che cambia meno e si annulla più facilmente, e ti scrive quale ha scelto.')));
    return `<div class="qcard ${a.decide || a.prudent ? 'decided' : ''}" data-q="${esc(q.id)}"><div class="qn">${i + 1}<small>/${n}</small></div><div class="grow">
      <div class="qt">${esc(q.text)}</div>${row(L('Perché te lo chiede'), q.doubt, 'doubt')}${row(L('Cosa cambia'), q.why, 'why')}${plain}
      ${optHtml}${advice}
      <textarea data-qtext rows="${opts.length ? 1 : 2}" aria-label="${esc(L('La tua risposta a: {0}', q.text))}" placeholder="${opts.length ? L('Oppure scrivi la tua risposta, o un dettaglio…') : L('La tua risposta…')}">${esc(a.text || '')}</textarea>
      <div class="qquick"><label class="decide"${decideTip}><input type="checkbox" data-qdecide ${a.decide ? 'checked' : ''}> ${L('Decidi tu')}</label><label class="decide"${prudentTip}><input type="checkbox" data-qprudent ${a.prudent ? 'checked' : ''}> ${L('Non so: scegli la più prudente')}</label></div>
      ${ifNone}</div></div>`;
  }
  // «Decidi tu», «Non so» e una scelta si escludono: qui prima dei gestori di events.js (fase di cattura)
  document.addEventListener('change', e => {
    const el = e.target, form = el && el.closest && el.closest('[data-form]');
    if (!form || !(el.dataset.qprudent !== undefined || el.dataset.qdecide !== undefined)) return;
    const [target, id] = form.dataset.form.split(':'), fm = formOf(target, id), qc = el.closest('[data-q]');
    const a = fm.answers[qc.dataset.q] = fm.answers[qc.dataset.q] || {};
    if (el.dataset.qprudent !== undefined) { a.prudent = el.checked; if (el.checked) { a.decide = false; a.choice = []; } persist(); rerenderDetailOrMain(); }
    else if (el.checked) { a.prudent = false; a.choice = []; } // poi events.js segna «decide»
  }, true);
  document.addEventListener('click', e => {
    const qo = e.target && e.target.closest && e.target.closest('[data-qo]'), form = qo && qo.closest('[data-form]');
    if (!form) return;
    const [target, id] = form.dataset.form.split(':'), fm = formOf(target, id), qc = qo.closest('[data-q]');
    const a = fm.answers[qc.dataset.q]; if (a) a.prudent = false; // poi events.js segna la scelta
  }, true);

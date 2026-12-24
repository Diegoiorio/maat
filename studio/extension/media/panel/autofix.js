// Pannello di Maat Studio — «Sistema tutto automaticamente» nel riquadro «Da sistemare»: il pulsante in cima, il
// «Sistema» di ogni voce, l'avanzamento voce per voce e il riepilogo finale (sistemate, da fare da te, non riuscite).
// Le correzioni le fa l'estensione (lib/autofix-host.js); qui solo i pulsanti e lo stato che arriva con i messaggi
// «autofixStep» e «autofixDone».
'use strict';
  let autofixLive = {}; // per progetto: { running, steps: { [correzione]: { state, reason } }, summary }
  const afState = repo => autofixLive[repo] || (autofixLive[repo] = { running: false, steps: {}, summary: null });

  // Il pulsante in cima al riquadro, se almeno una voce si sistema da sola (o con un clic).
  function autofixHead(p) {
    const list = (p.env || []).filter(e => e.auto || e.guide);
    if (!list.length) return '';
    const st = afState(p.repo);
    return `<button class="btn small primary" data-act="autofixAll"${st.running ? ' disabled' : ''}${tipAttr(L('Sistema tutto automaticamente'), L('Una voce dopo l\'altra, nell\'ordine giusto: trova i programmi, installa e aggiorna Maat, apre l\'accesso nel browser, riconosce e verifica il comando dei test. Chiede conferma solo per un commit o per installare un programma dal web; non fa mai push. Alla fine ti dice cosa è sistemato, cosa resta a te e cosa non è riuscito.'))}>${st.running ? `<span class="spin"></span> ${L('Sistemo…')}` : `✦ ${L('Sistema tutto automaticamente')}`}</button>`;
  }
  const AF_ICON = { run: '<span class="spin"></span>', fixed: '✓', needs: '→', failed: '✕' };
  const AF_TEXT = { run: 'in corso', fixed: 'sistemata', needs: 'tocca a te', failed: 'non riuscita' };
  // Sotto ogni voce: il suo pulsante e, durante e dopo «Sistema tutto», com'è andata.
  function autofixItem(p, e) {
    const id = e.auto || e.guide;
    const st = id ? afState(p.repo).steps[id] : null;
    const badge = st ? `<div class="small af-st af-${st.state}" style="margin-top:4px">${AF_ICON[st.state] || ''} ${L(AF_TEXT[st.state] || st.state)}${st.reason ? ` — ${esc(st.reason)}` : ''}</div>` : '';
    const btn = id ? `<button class="btn small${e.auto ? ' primary' : ''}" data-act="autofix" data-arg="${esc(id)}" style="margin-top:6px"${afState(p.repo).running ? ' disabled' : ''}>${esc(e.autoLabel || L('Sistema'))}</button>` : '';
    return btn + badge;
  }
  // Il riepilogo dell'ultimo «Sistema tutto», finché non lo chiudi.
  function autofixSummary(p) {
    const s = afState(p.repo).summary;
    if (!s) return '';
    const row = (ic, x) => `<div class="small">${ic} <b>${esc(x.title)}</b>${x.reason ? ` <span class="muted">— ${esc(x.reason)}</span>` : ''}</div>`;
    return `<div class="af-sum" style="margin:6px 0 8px"><div class="small"><b>${L('Sistemate: {0} · da fare da te: {1} · non riuscite: {2}', s.fixed.length, s.needs.length, s.failed.length)}</b> <button class="btn small ghost" data-af-close="${esc(p.repo)}">${L('Chiudi')}</button></div>${s.fixed.map(x => row('✓', x)).join('')}${s.needs.map(x => row('→', x)).join('')}${s.failed.map(x => row('✕', x)).join('')}</div>`;
  }
  addEventListener('message', ev => {
    const m = (ev && ev.data) || {};
    if (m.type === 'autofixStep') {
      const st = afState(m.project);
      if (m.state === 'run' && m.index === 0) { st.steps = {}; st.summary = null; }
      st.running = true;
      st.steps[m.id || m.title] = { state: m.state, reason: m.reason || '' };
    } else if (m.type === 'autofixDone') {
      const st = afState(m.project);
      st.running = false; st.summary = m.summary || null;
    } else return;
    if (typeof data !== 'undefined' && data) rerenderMain();
  });
  addEventListener('click', ev => {
    const b = ev.target && ev.target.closest && ev.target.closest('[data-af-close]');
    if (!b) return;
    const st = afState(b.dataset.afClose); st.summary = null; st.steps = {};
    rerenderMain();
  });

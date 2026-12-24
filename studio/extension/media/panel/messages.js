// Pannello di Maat Studio — tooltip e messaggi dall'estensione.
'use strict';
  // tooltip
  const tip = document.getElementById('tip');
  function showTip(el) {
    tip.innerHTML = el.dataset.tip; tip.classList.add('on');
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    let x = Math.min(r.left, innerWidth - w - 10), y = r.bottom + 8;
    if (y + h > innerHeight - 10) y = r.top - h - 8;
    tip.style.left = Math.max(10, x) + 'px'; tip.style.top = Math.max(6, y) + 'px';
  }
  document.addEventListener('mouseover', e => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); else tip.classList.remove('on'); });
  window.addEventListener('resize', () => requestAnimationFrame(drawLinks));

  window.addEventListener('message', e => {
    const m = e.data || {};
    if (m.type === 'model') {
      data = m.data;
      I18N.setLang(((data && data.setup) || {}).lang);
      if (studio && studio.id && !draft(studio.id)) { studio = null; if (view === 'studio') view = 'specs'; }
      if (selDraft && !draft(selDraft)) { selDraft = null; if (view === 'draft') view = 'specs'; }
      if (m.select) {
        if (m.select.project) selProject = m.select.project;
        if (m.select.task !== undefined) selTask = m.select.task;
        if (m.select.draft !== undefined) { selDraft = m.select.draft; if (selDraft) view = 'draft'; }
        if (m.select.view) view = m.select.view === 'specs' && selDraft ? 'draft' : m.select.view;
        if (m.select.task) { const t = task(m.select.task); dtab = t && t.st === 'you' ? 'questions' : 'summary'; }
        if (m.select.tab) dtab = m.select.tab;
      }
      render();
    } else if (m.type === 'predict') { hits = m.hits || []; if (studio && view === 'studio') refreshStudioSide(); }
    else if (m.type === 'files') { files[m.project] = m.files; }
    else if (m.type === 'draftSaved') { if (studio && (studio.tmp === m.tmp || studio.id === m.id)) { studio.id = m.id; persist(); } }
    else if (m.type === 'newSpec') newStudio();
    else if (m.type === 'toast') toast(m.text, m.ms);
    else if (m.type === 'chime') chime();
    else if (m.type === 'celebrate') celebrate(m);
    else if (m.type === 'dictated') dictated(m);
    else if (m.type === 'micTarget') { micSel = m.sel; markMic(); }
    else if (m.type === 'micState') { mic = { sel: m.sel, state: m.state }; markMicState(); }
    else if (m.type === 'dictLive') dictLive(m);
    else if (m.type === 'setupStep') { if (m.step === 'error') { setupError = m.text; setupRunning = ''; } else { setupLive[(m.engine || '') + ':' + m.step] = { state: m.state, text: m.text }; if (m.step === 'maat' && m.state === 'ok') setupRunning = ''; } if (view === 'welcome') { document.getElementById('main').__force = true; render(); } }
    else if (m.type === 'answersSent') { if (view === 'focus') focusDone++; delete forms[m.key]; clearTimeout(sending[m.key]); delete sending[m.key]; persist(); rerenderMain(); }
  });

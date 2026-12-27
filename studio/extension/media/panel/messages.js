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
  // anche con la tastiera: il suggerimento spesso è l'unica spiegazione di un pulsante o di uno stato
  document.addEventListener('focusin', e => { const el = e.target && e.target.closest && e.target.closest('[data-tip]'); let kb = true; try { kb = !!el && el.matches(':focus-visible'); } catch { /* senza :focus-visible */ } if (el && kb) showTip(el); else tip.classList.remove('on'); });
  document.addEventListener('focusout', () => tip.classList.remove('on'));
  window.addEventListener('resize', () => requestAnimationFrame(drawLinks));

  // Le scritte di stato già in inglese (dal plugin Maat, che scrive nella lingua della richiesta, o calcolate quando la
  // lingua era l'inglese) con il pannello in italiano: le frasi note tornano in italiano (MaatI18n.toIt), le altre restano.
  function statusInLang(d) {
    if (!I18N.toIt || !I18N.getLang || I18N.getLang() !== 'it') return;
    const it = I18N.toIt, note = o => (o && typeof o.note === 'string' ? { ...o, note: it(o.note) } : o);
    for (const p of (d && d.projects) || []) {
      for (const t of p.tasks || []) {
        for (const k of ['state', 'now']) if (typeof t[k] === 'string') t[k] = it(t[k]);
        if (t.progress && typeof t.progress.label === 'string') t.progress = { ...t.progress, label: it(t.progress.label) };
        t.status = note(t.status); t.tests = note(t.tests);
      }
      for (const dr of p.drafts || []) dr.status = note(dr.status);
    }
  }
  // Le bozze salvate in questa sessione, con l'ora (dell'estensione) del salvataggio: un modello letto PRIMA di quell'ora
  // può non contenerle ancora, e la loro assenza non vuol dire che siano state eliminate.
  const savedAt = {};
  const gone = id => !draft(id) && !(savedAt[id] && !(data && data.readAt > savedAt[id]));
  // Il cursore in un campo del pannello: si sta scrivendo.
  const typing = () => { const a = document.activeElement; return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(String(a.tagName)) || a.isContentEditable === true); };
  window.addEventListener('message', e => {
    const m = e.data || {};
    if (m.type === 'model') {
      data = m.data;
      I18N.setLang(((data && data.setup) || {}).lang);
      statusInLang(data);
      if (studio && studio.id && gone(studio.id)) { studio = null; if (view === 'studio') view = 'specs'; }
      if (selDraft && gone(selDraft)) { selDraft = null; if (view === 'draft') view = 'specs'; }
      // una scelta che arriva a fine operazione (soft) non porta via da quello che si sta facendo: lo Studio aperto o un
      // campo in cui si scrive; la voce nuova è comunque nella barra laterale. Le scelte dei gesti valgono sempre.
      // né chi, dopo averla lanciata, è passato ad altro (un clic o un tasto nel pannello): lì la vista non cambia da sola
      if (m.select && !(m.select.soft && (view === 'studio' || typing() || movedOn()))) {
        if (m.select.project) selProject = m.select.project;
        if (m.select.task !== undefined) selTask = m.select.task;
        if (m.select.draft !== undefined) { selDraft = m.select.draft; if (selDraft) view = 'draft'; }
        if (m.select.view) view = m.select.view === 'specs' && selDraft ? 'draft' : m.select.view;
        if (m.select.task) { const t = task(m.select.task); dtab = t && t.st === 'you' ? 'questions' : 'summary'; }
        if (m.select.tab) dtab = m.select.tab;
      }
      render();
      // la pubblicazione da impostare (il comando «Pubblica» senza comando): il dialogo, sopra la vista
      if (m.select && (m.select.deploy === 'dev' || m.select.deploy === 'prod')) deployDialog(m.select.deploy, m.select.project);
    } else if (m.type === 'predict') { hits = m.hits || []; if (studio && view === 'studio') refreshStudioSide(); }
    else if (m.type === 'files') { files[m.project] = m.files; }
    else if (m.type === 'draftSaved') { if (m.at) savedAt[m.id] = m.at; if (studio && (studio.tmp === m.tmp || studio.id === m.id)) { studio.id = m.id;
      // la bozza nuova, appena salvata, diventa la voce scelta nella barra laterale (prima restava evidenziato il progetto)
      if (view === 'studio' && selDraft !== m.id) { selDraft = m.id; side(); }
      persist(); } }
    else if (m.type === 'newSpec') newStudio();
    else if (m.type === 'toast') toast(m.text, m.ms);
    else if (m.type === 'inflight') { if (data) data.inflight = m.keys || []; clickedNow.clear(); markBusyAll(); }
    else if (m.type === 'chime') chime();
    else if (m.type === 'celebrate') celebrate(m);
    else if (m.type === 'dictated') dictated(m);
    else if (m.type === 'micTarget') { micSel = m.sel; markMic(); }
    else if (m.type === 'micState') { mic = { sel: m.sel, state: m.state }; markMicState(); }
    else if (m.type === 'dictLive') dictLive(m);
    else if (m.type === 'setupStep') { if (m.step === 'error') { setupError = m.text; setupRunning = ''; } else { setupLive[(m.engine || '') + ':' + m.step] = { state: m.state, text: m.text }; if (m.step === 'maat' && m.state === 'ok') setupRunning = ''; } if (view === 'welcome') { document.getElementById('main').__force = true; render(); } }
    else if (m.type === 'answersNotSent') { clearTimeout(sending[m.key]); delete sending[m.key]; rerenderMain(); } // il testo resta nel modulo
    else if (m.type === 'answersSent') { if (view === 'focus') focusDone++; delete forms[m.key]; clearTimeout(sending[m.key]); delete sending[m.key]; persist(); rerenderMain(); }
  });

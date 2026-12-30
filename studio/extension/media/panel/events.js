// Pannello di Maat Studio — eventi: input, change, tasti, clic, invio delle risposte, conferme.
'use strict';
  // ---------- eventi ----------
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.tagName === 'TEXTAREA') autoGrow(el);
    if (studio && view === 'studio') {
      if (el.dataset.f) { if (el.dataset.f === 'free') studio.free = el.value; else studio.fields[el.dataset.f] = el.value; studioChanged(); refreshStudioSide(); return; }
      if (el.dataset.crit !== undefined) { studio.fields.criteria[Number(el.dataset.crit)] = el.value; studioChanged(); refreshStudioSide(); return; }
    }
    const form = el.closest('[data-form]');
    if (form) {
      const [target, id] = form.dataset.form.split(':'), fm = formOf(target, id);
      if (el.dataset.anote !== undefined) fm.note = el.value;
      const qc = el.closest('[data-q]');
      if (qc && el.dataset.qtext !== undefined) { const a = fm.answers[qc.dataset.q] = fm.answers[qc.dataset.q] || {}; a.text = el.value; }
      persist();
    }
  });
  document.addEventListener('change', e => {
    const el = e.target, form = el.closest('[data-form]');
    if (form && el.dataset.qdecide !== undefined) {
      const [target, id] = form.dataset.form.split(':'), fm = formOf(target, id), qc = el.closest('[data-q]');
      const a = fm.answers[qc.dataset.q] = fm.answers[qc.dataset.q] || {}; a.decide = el.checked; persist(); rerenderDetailOrMain();
    }
  });
  function rerenderDetailOrMain() { document.getElementById('main').__force = true; document.getElementById('detail').__force = true; render(); }

  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && e.target && e.target.getAttribute && e.target.getAttribute('role') === 'button' && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.target.click(); return; }
    if (e.key === 'Escape') { if (document.getElementById('modal').innerHTML) { document.getElementById('modal').innerHTML = ''; return; } }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      if (view === 'studio' && studio) { e.preventDefault(); studioGo(); return; }
      const form = e.target.closest && e.target.closest('[data-form]');
      if (form) { e.preventDefault(); sendForm(form.dataset.form); return; }
    }
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.crit !== undefined) {
      e.preventDefault(); const i = Number(e.target.dataset.crit);
      studio.fields.criteria.splice(i + 1, 0, ''); studioChanged(); rerenderMain();
      const n = document.querySelector(`[data-crit="${i + 1}"]`); if (n) n.focus();
    }
    if (e.key === 'Backspace' && e.target.dataset && e.target.dataset.crit !== undefined && !e.target.value && studio.fields.criteria.length > 1) {
      e.preventDefault(); const i = Number(e.target.dataset.crit);
      studio.fields.criteria.splice(i, 1); studioChanged(); rerenderMain();
      const n = document.querySelector(`[data-crit="${Math.max(0, i - 1)}"]`); if (n) n.focus();
    }
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.say) { e.preventDefault(); saySend(e.target.dataset.say); }
  });
  function saySend(id) {
    const el = document.querySelector(`[data-say="${(typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&')}"]`); if (!el || !el.value.trim()) return;
    act('say', id, { text: el.value }, projOfTask(id).repo); el.value = '';
  }
  function sendForm(key) {
    const [target, id] = key.split(':'), fm = formOf(target, id);
    const item = target === 'draft' ? draft(id) : task(id); if (!item) return;
    const p = target === 'draft' ? projOfDraft(id) : projOfTask(id);
    if (!item.questions.length && !(item.ideas || []).length && !fm.note.trim()) { toast(L('Scrivi la risposta nel campo, o usa il terminale')); return; }
    const go = () => {
      // Il modulo si svuota solo quando l'estensione conferma l'invio (answersSent): se fallisce, il testo resta.
      sending[key] = setTimeout(() => { delete sending[key]; rerenderMain(); }, 20000);
      rerenderMain();
      act('answers', null, { target, id, answers: fm.answers, extra: { ideas: fm.ideas, suggestions: fm.suggestions, note: fm.note } }, p.repo);
    };
    const open = formGaps(item, fm);
    if (!open.length) return go();
    confirmModal(open.length === 1 ? open[0] : L('{0} risposte mancano', open.length), `${open.length > 1 ? open.map(x => '· ' + x).join('\n') + '\n\n' : ''}${byEngine(item, L('Per quello che manca Claude sceglie la strada che consiglia. Vuoi inviare lo stesso?'))}`, L('Invia lo stesso'), go);
  }
  const sending = {};
  // Cosa resta senza risposta: domande e, nelle specifiche, la scelta della strada.
  function formGaps(item, fm) {
    const out = [];
    const qs = item.questions || [];
    const left = qs.filter(q => !qAnswered(fm.answers[q.id])).length; // media/panel/questions.js
    if (left) out.push(left === 1 ? L('1 domanda senza risposta') : L('{0} domande senza risposta', left));
    if ((item.ideas || []).length && !fm.ideas.length) out.push(L('nessuna strada scelta'));
    return out;
  }
  function confirmModal(title, text, okLabel, fn) {
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${esc(title)}</h3><div class="muted" style="margin:6px 0 14px;white-space:pre-line">${esc(text)}</div><div class="end"><button class="btn" data-modal="no">${L('Torna alle domande')}</button><button class="btn primary" data-modal="ok">${esc(okLabel)}</button></div></div></div>`;
    el.querySelector('[data-modal="ok"]').focus();
    el.onclick = e => { const b = e.target.closest('[data-modal]'); if (!b) return; el.innerHTML = ''; if (b.dataset.modal === 'ok') fn(); };
  }

  document.addEventListener('click', e => {
    const T = e.target;
    touch();
    if (T.closest('[data-away-ok]')) { awayFrom = awayTo = null; persist(); return render(); }
    if (attnClick(T)) return;
    if (attachClick(T)) return; // allegati e «Chiedi una modifica» (attach.js)
    if (modeClick(T)) return; // modalità, menu «Altro», pannello stretto, correzioni degli errori (mode.js)
    { const ff = T.closest('[data-focus]'); if (ff && !ff.dataset.focus) return openFocus(); } // con un valore è il campo della specifica (più sotto)
    const fs = T.closest('[data-focus-step]'); if (fs) { focusI += Number(fs.dataset.focusStep); return rerenderDetailOrMain(); }
    const fg = T.closest('[data-focus-go]'); if (fg) { focusI = Number(fg.dataset.focusGo); return rerenderDetailOrMain(); }
    if (T.closest('[data-focus-open]')) { const it = inboxItems()[focusI]; if (it) { selProject = it.p.repo; if (it.task) { openTask(it.task, { tab: it.kind === 'choose' ? 'compare' : undefined }); } else if (it.draft) { selDraft = it.draft; view = 'draft'; } else view = 'overview'; return render(); } }
    const nav = T.closest('[data-nav]'); if (nav) { selProject = '*'; view = nav.dataset.nav; return render(); }
    const gv = T.closest('[data-goview]'); if (gv) { view = gv.dataset.goview; return render(); }
    const tb = T.closest('#tabs button'); if (tb) { view = tb.dataset.v; if (view !== 'studio') studio = null; return render(); }
    const dt = T.closest('[data-dtab]'); if (dt && !dt.disabled) { dtab = dt.dataset.dtab; document.getElementById('detail').__force = true; return render(); }
    const tf = T.closest('[data-tasks]'); if (tf) { selProject = '*'; view = 'tasks'; tasksFilter = tf.dataset.tasks; persist(); return render(); }
    const fl = T.closest('[data-filter]'); if (fl) { actFilter = fl.dataset.filter; return render(); }
    const ffl = T.closest('[data-flowf]'); if (ffl) { flowFilter = ffl.dataset.flowf; persist(); return render(); }
    // studio
    if (studio && view === 'studio') {
      const k = T.closest('[data-kind]'); if (k) { if (k.dataset.kind === 'free' && studio.kind !== 'free' && !studio.free.trim()) studio.free = Q.compose({ kind: 'guided', fields: { ...studio.fields, title: '' } }).replace(/^# .*\n\n?/, '').replace(/^# Senza titolo\n\n?/, ''); studio.kind = prefKind = k.dataset.kind; studioChanged(); return rerenderMain(); }
      const tp = T.closest('[data-tpl]'); if (tp) return applyTemplate(tp.dataset.tpl);
      const dp = T.closest('[data-depth]'); if (dp) { studio.depth = dp.dataset.depth; studio.depthTouched = true; studioChanged(); return rerenderMain(); }
      const hw = T.closest('[data-how]'); if (hw && !hw.closest('.spec-cta')) { studio.how = hw.dataset.how; if (studio.how === 'brainstorm' && !studio.depthTouched) studio.depth = 'deep'; persist(); return rerenderMain(); }
      const md = T.closest('[data-mode]'); if (md) { studio.mode = md.dataset.mode; persist(); return rerenderMain(); }
      const sp = T.closest('[data-stop]'); if (sp) { studio.stop = sp.dataset.stop; persist(); return rerenderMain(); }
      const st = T.closest('[data-start]'); if (st) { studio.start = st.dataset.start; persist(); return rerenderMain(); }
      if (attemptsClick(T, studio)) { persist(); return rerenderMain(); }
      const dl = T.closest('[data-del]'); if (dl) { const a = studio.fields.delicate = studio.fields.delicate || []; const i = a.indexOf(dl.dataset.del); if (i >= 0) a.splice(i, 1); else a.push(dl.dataset.del); studioChanged(); return rerenderMain(); }
      const ca = T.closest('[data-crit-add]'); if (ca) { studio.fields.criteria.push(''); studioChanged(); rerenderMain(); const n = document.querySelector(`[data-crit="${studio.fields.criteria.length - 1}"]`); if (n) n.focus(); return; }
      const cd = T.closest('[data-crit-del]'); if (cd) { studio.fields.criteria.splice(Number(cd.dataset.critDel), 1); if (!studio.fields.criteria.length) studio.fields.criteria.push(''); studioChanged(); return rerenderMain(); }
      const wh = T.closest('[data-where]'); if (wh) { const cur = studio.fields.where || ''; studio.fields.where = cur.replace(/[^\s,;]*$/, '') + wh.dataset.where + ', '; studio.focus = 'where'; studioChanged(); return rerenderMain(); }
      const ins = T.closest('[data-insert]'); if (ins) { studio.free = (studio.free.trim() ? studio.free.trim() + '\n\n' : '') + '## Obiettivo\n\n\n\n## Cosa deve succedere\n\n\n\n## Criteri di accettazione\n\n- [ ] \n- [ ] \n\n## Fuori ambito\n\n'; studio.focus = 'free'; studioChanged(); return rerenderMain(); }
      const fc = T.closest('[data-focus]'); if (fc) { const el = document.querySelector(fc.dataset.focus === 'criteria' ? '[data-crit]' : `[data-f="${fc.dataset.focus}"]`); if (el) el.focus(); return; }
      const sg = T.closest('[data-sugg]');
      if (sg) {
        const x = Q.analyze(studio).suggestions[Number(sg.dataset.sugg)];
        if (x && x.key) { studio.fields.delicate = [...new Set([...(studio.fields.delicate || []), x.key])]; studioChanged(); return rerenderMain(); }
        if (x && x.field === 'criteria' && x.insert) { studio.fields.criteria = (studio.fields.criteria || []).filter(c => c.trim()).concat([x.insert]); studioChanged(); return rerenderMain(); }
        if (x && x.field) { const el = document.querySelector(x.field === 'criteria' ? '[data-crit]' : `[data-f="${x.field}"]`); if (el) el.focus(); }
        return;
      }
    }
    // modulo delle risposte
    const form = T.closest('[data-form]');
    if (form) {
      const [target, id] = form.dataset.form.split(':'), fm = formOf(target, id);
      const item = target === 'draft' ? draft(id) : task(id);
      const qo = T.closest('[data-qo]');
      if (qo && item) {
        const qid = qo.closest('[data-q]').dataset.q, q = item.questions.find(x => x.id === qid);
        const a = fm.answers[qid] = fm.answers[qid] || {}; a.choice = a.choice || []; a.decide = false;
        const i = a.choice.indexOf(qo.dataset.qo);
        if (q && q.multi) { if (i >= 0) a.choice.splice(i, 1); else a.choice.push(qo.dataset.qo); }
        else a.choice = i >= 0 ? [] : [qo.dataset.qo];
        persist(); return rerenderDetailOrMain();
      }
      const id2 = T.closest('[data-idea]');
      if (id2 && item) { const t = item.ideas[Number(id2.dataset.idea)].title; const i = fm.ideas.indexOf(t); if (i >= 0) fm.ideas.splice(i, 1); else fm.ideas.push(t); persist(); return rerenderDetailOrMain(); }
      const as = T.closest('[data-asugg]');
      if (as && item) { const t = item.suggestions[Number(as.dataset.asugg)].text; const i = fm.suggestions.indexOf(t); if (i >= 0) fm.suggestions.splice(i, 1); else fm.suggestions.push(t); persist(); return rerenderDetailOrMain(); }
      const sf = T.closest('[data-send-form]'); if (sf) return sendForm(sf.dataset.sendForm);
      if (T.closest('[data-accept-rec]') && item) {
        for (const q of item.questions) {
          const a = fm.answers[q.id] = fm.answers[q.id] || {};
          if (qAnswered(a)) continue; // le risposte date restano
          const rec = q.options.filter(o => o.recommended).map(o => o.label);
          if (rec.length) a.choice = q.multi ? rec : [rec[0]];
        }
        if (!fm.ideas.length) fm.ideas = (item.ideas || []).filter(x => x.recommended).map(x => x.title);
        persist(); toast(L('Scelte le consigliate: controlla e invia')); return rerenderDetailOrMain();
      }
    }
    if (T.closest('[data-spreview]') && studio) { studio.preview = !studio.preview; persist(); return rerenderMain(); }
    if (T.closest('[data-report]')) return send('action', { action: 'report', project: proj() ? proj().repo : '' });
    if (T.closest('[data-rules]') && proj()) { const pr = proj(); return promptModal(L('Regole del progetto'), !pr.rules && pr.rulesSuggested ? L('Te le propongo dai file del progetto (formattazione, lint, gestore di pacchetti…): correggile o salvale così. Una per riga; valgono per tutte le prossime specifiche.') : L('Una per riga. Valgono per tutte le prossime specifiche di questo progetto. Lascia vuoto per toglierle.'), L('Salva'), v => act('setRules', null, { text: v }, pr.repo), pr.rules || pr.rulesSuggested || '- ', true); }
    if (T.closest('[data-palette]')) return openPalette();
    const cp = T.closest('[data-copy]'); if (cp) return send('action', { action: 'copy', project: selProject, arg: { text: cp.dataset.copy } });
    if (T.closest('[data-resume-all]')) return send('action', { action: 'resumeAll', project: '' });
    const dm = T.closest('[data-dmode]'); if (dm) { if (selDraft) { dmode[selDraft] = dm.dataset.dmode; rerenderMain(); } return; }
    const ds0 = T.closest('[data-dstop]'); if (ds0) { if (selDraft) { dstop[selDraft] = ds0.dataset.dstop; rerenderMain(); } return; }
    const dd = T.closest('[data-ddepth]'); if (dd) { if (selDraft) { ddepth[selDraft] = dd.dataset.ddepth; rerenderMain(); } return; }
    if (selDraft && view === 'draft' && (T.closest('[data-attempts]') || T.closest('[data-aeng]'))) { attemptsClick(T, dattempts[selDraft] = dattempts[selDraft] || {}); return rerenderMain(); }
    const sy = T.closest('[data-say-send]'); if (sy) return saySend(sy.dataset.saySend);
    if (T.closest('[data-voice-spec]') && studio) { const st = studio; if (st.attaching && Date.now() - st.attaching < 10000) { toast(L('Un attimo: sto salvando l\'allegato. Poi riprova.')); return; } clearTimeout(saveTimer); act('specStart', null, { draft: { id: st.id || undefined, kind: st.kind, fields: st.fields, free: st.free, depth: st.depth }, tmp: st.tmp || undefined, how: 'questions', depth: st.depth, mode: st.mode, voice: true }); studio = null; view = 'specs'; return render(); }
    const vo = T.closest('[data-voice]');
    if (vo) { const [kind, id] = vo.dataset.voice.split(':'); const p = kind === 'draft' ? projOfDraft(id) : projOfTask(id); if (p) send('action', { action: 'voice', project: p.repo, arg: { kind, id } }); return; }
    const ir = T.closest('.irow, .nrow, .nextmove');
    if (ir && (T.closest('[data-open]') || !T.closest('button'))) {
      selProject = ir.dataset.project;
      if (ir.dataset.goTask) { const t = task(ir.dataset.goTask); openTask(ir.dataset.goTask, { tab: t && t.st === 'you' ? 'questions' : t && t.altState === 'choose' && t.st === 'done' ? 'compare' : 'summary' }); }
      else if (ir.dataset.goDraft) { selDraft = ir.dataset.goDraft; view = 'draft'; }
      else view = 'overview';
      return render();
    }
    const a = T.closest('[data-act]');
    if (a) {
      const action = a.dataset.act, id = a.dataset.id, arg = a.dataset.arg;
      if (action === 'select') { if (a.dataset.view && TASK_FROM.includes(a.dataset.view)) { if (view !== 'task') view = a.dataset.view; openTask(id, { tab: a.dataset.tab || 'summary' }); return render(); } if (a.dataset.view) { selTask = id; const pp = projOfTask(id); if (pp) selProject = pp.repo; if (a.dataset.tab) dtab = a.dataset.tab; view = a.dataset.view; } else openTask(id, { tab: a.dataset.tab || 'summary' }); return render(); }
      if (action === 'setup') { const en = a.dataset.engine || (data.setup || {}).engine || 'claude'; setupRunning = en; setupLive = {}; setupError = ''; act('setup', null, { engine: en }, proj() ? proj().repo : (projects()[0] || {}).repo || ''); document.getElementById('main').__force = true; return render(); }
      if (action === 'envRecheck') { act('envRecheck', null, { engine: a.dataset.engine || '' }, ''); return; }
      if (action === 'setDictation') { act('setDictation', null, { id }, ''); return; }
      if (action === 'setTaskMode') { act('setTaskMode', null, { id }, ''); return; }
      if (action === 'setLanguage') { act('setLanguage', null, { id }, ''); return; }
      if (action === 'setOpenAIKey') { act('setOpenAIKey', null, null, ''); return; }
      if (action === 'setEngine') { setupLive = {}; setupError = ''; act('setEngine', null, { engine: a.dataset.engine }, ''); return; }
      if (action === 'welcomeLater') { act('welcomeLater', null, null, ''); view = 'home'; return render(); }
      if (action === 'newSpec') return newStudio(a.dataset.how);
      if (action === 'deploySetup') return deployDialog(arg, a.dataset.project); // il dialogo della pubblicazione (deploy-setup.js)
      if (action === 'closeStudio') { const id0 = studio && studio.id; studio = null; if (id0) { selDraft = id0; view = 'draft'; } else view = 'specs'; return render(); }
      if (action === 'studioGo') return studioGo();
      if (action === 'editDraft') { const d = draft(id); if (d) editDraft(d); return; }
      if (action === 'askPick') { const [qi, oi] = String(a.dataset.arg || '').split(':').map(Number); (askSel[id] || (askSel[id] = []))[qi] = oi; return render(); }
      if (action === 'taskReply') { const tk = task(id); return promptModal(byEngine(tk, L('Rispondi a Claude')), L('Arriva nel suo terminale, come se lo scrivessi lì.'), byEngine(tk, L('Invia a Claude')), v => act('answer', id, v, tk ? projOfTask(id).repo : undefined)); }
      // dai riquadri delle bozze (core.js forDraft): «Riprova» porta già il testo; la risposta a una richiesta nel terminale
      if (action === 'draftReply' && a.dataset.arg) { const p = projOfDraft(id); return act('draftReply', null, { id, text: a.dataset.arg }, p.repo); }
      if (action === 'draftAskAnswer') { const p = projOfDraft(id); return act('draftAskAnswer', null, { id, arg: a.dataset.arg || '' }, p.repo); }
      if (action === 'draftReply') { const p = projOfDraft(id); return promptModal(byEngine(draft(id), L('Rispondi a Claude')), L('Arriva nel suo terminale, come se lo scrivessi lì.'), byEngine(draft(id), L('Invia a Claude')), v => act('draftReply', null, { id, text: v }, p.repo)); }
      if (action === 'draftMore') { const p = projOfDraft(id); return promptModal(L('Cosa cambiare nella specifica?'), byEngine(draft(id), L('Claude la riscrive tenendo conto di quello che scrivi.')), byEngine(draft(id), L('Invia a Claude')), v => act('draftSay', null, { id, text: `Rivedi la specifica (${'spec.md'}) così: ${v}` }, p.repo)); }
      if (action === 'draftToTask') return act('draftToTask', null, { id, depth: ddepth[id] || 'minimal', mode: dmode[id] || defMode(), stopAt: dstop[id] || 'dev', ...attemptsArg(dattempts[id]) }, projOfDraft(id).repo);
      if (['draftResume', 'draftTerminal', 'draftOpenSpec', 'draftDelete', 'draftBase'].includes(action)) return act(action, null, { id }, projOfDraft(id).repo);
      if (action === 'openGh') return act('openGh', null, { url: a.dataset.url }, '');
      if (action === 'ghLinks') { const kind = a.dataset.kind === 'draft' ? 'draft' : 'task', pp = kind === 'draft' ? projOfDraft(id) : projOfTask(id); return act('ghLinks', null, { kind, id }, pp && pp.repo); }
      // le cartelle: il progetto è scritto sul pulsante (anche fuori dalla vista del progetto, es. nella home)
      if ((action === 'reveal' || action === 'copyPath') && a.dataset.project) return act(action, id, null, a.dataset.project);
      const pr = id ? (projOfTask(id) || proj()) : proj();
      return act(action, id, arg, pr && pr.repo);
    }
    const dc = T.closest('[data-draft]');
    if (dc) { const pp = projOfDraft(dc.dataset.draft); if (pp) selProject = pp.repo; selDraft = dc.dataset.draft; const d = draft(selDraft); if (d && d.st === 'draft') return editDraft(d); view = 'draft'; return render(); }
    const pc = T.closest('[data-nav-to]'); if (pc) { selProject = pc.dataset.project; view = pc.dataset.navTo; selTask = null; return render(); }
    if (T.closest('[data-task-back]')) { view = TASK_FROM.includes(taskFrom) ? taskFrom : 'flow'; document.getElementById('main').__force = true; return render(); }
    const tk = T.closest('[data-task]');
    if (tk) { if (view === 'task' && tk.dataset.task === selTask && T.closest('#main')) return; openTask(tk.dataset.task, { tab: selTask === tk.dataset.task ? undefined : 'summary' }); return render(); }
    // il progetto (non una sua task) porta alla vista del progetto, senza task aperta
    const pr = T.closest('[data-project]'); if (pr) { selProject = pr.dataset.project; view = 'overview'; selTask = null; document.getElementById('main').__force = true; return render(); }
  });


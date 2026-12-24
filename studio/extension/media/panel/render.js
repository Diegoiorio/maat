// Pannello di Maat Studio — render: ridisegno delle zone del pannello.
'use strict';
  // ---------- render ----------
  function render() {
    if (!data) return;
    if (selProject !== '*' && !proj()) selProject = '*';
    if (view === 'focus') selProject = '*'; // la fila è di tutti i progetti
    const p = proj();
    if (!p && !['home', 'inbox', 'focus', 'tasks', 'welcome'].includes(view)) view = 'home';
    if (p && ['home', 'inbox', 'tasks', 'welcome'].includes(view)) view = 'overview';
    if (selTask && !task(selTask)) selTask = null;
    if (view === 'draft' && !(selDraft && draft(selDraft))) view = 'specs';
    if (view === 'studio' && !studio) view = 'specs';
    // la Panoramica è la vista del progetto: nessuna task scelta da sola (il dettaglio si apre solo se la scegli tu)
    if (p && !selTask && ['flow', 'merge', 'prev'].includes(view)) { const pick = p.tasks.find(t => t.st === 'you') || p.tasks.find(t => t.st !== 'merged'); selTask = pick ? pick.id : null; }
    persist();
    const app = document.getElementById('app');
    if (!app.__built) { app.innerHTML = '<aside class="side" id="side"></aside><main><div id="head"></div><section class="view" id="main"></section></main><aside class="detail" id="detail"></aside>'; app.__built = true; app.className = 'app'; }
    const withDetail = p && ['flow', 'merge', 'prev', 'overview', 'board'].includes(view) && selTask && task(selTask) && projOfTask(selTask) === p;
    app.classList.toggle('nodetail', !withDetail);
    side(); header();
    let main = '';
    if (!p) main = view === 'welcome' ? welcomeView() : view === 'inbox' ? inboxView() : view === 'focus' ? focusView() : view === 'tasks' ? tasksView() : homeView();
    else if (view === 'overview') main = overviewView(p);
    else if (view === 'specs') main = specsView(p);
    else if (view === 'studio') main = studioView(p);
    else if (view === 'draft') main = draftView(p, draft(selDraft));
    else if (view === 'flow') main = flowView(p);
    else if (view === 'merge') main = mergeView(p);
    else if (view === 'prev') main = prevView(p);
    else if (view === 'activity') main = activityView(p);
    else if (view === 'board') main = boardView(p);
    const mainEl = document.getElementById('main');
    mainEl.classList.toggle('wide', view === 'studio' || view === 'draft');
    // in cima alla home, al progetto e alla lavagna: cosa aspetta te, a gruppi cliccabili (attention.js)
    const attn = ['home', 'overview', 'board'].includes(view) ? attnStrip(p ? p.repo : null) : '';
    setHTML(mainEl, (view !== 'welcome' ? choiceBar(data.setup || {}) : '') + attn + main);
    const g = document.querySelector('#mgraph g[data-vb]'); if (g) g.parentNode.setAttribute('viewBox', g.dataset.vb);
    setHTML(document.getElementById('detail'), withDetail ? detailView() : '');
    if (view === 'flow') requestAnimationFrame(drawLinks);
    if (studio && studio.focus && view === 'studio') { const el = document.querySelector(`[data-f="${studio.focus}"]`); studio.focus = null; if (el) { el.focus(); autoGrow(el); } }
    document.querySelectorAll('textarea').forEach(autoGrow);
    markMic(); markMicState();
    markDictable();
    markFocusable(); maybeTour();
  }
  function autoGrow(el) { if (el.tagName !== 'TEXTAREA' || el.classList.contains('big-ta')) return; el.style.height = 'auto'; el.style.height = Math.min(600, el.scrollHeight + 2) + 'px'; }
  function toast(text, ms) { const t = document.getElementById('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), ms || 2600); }
  const rerenderMain = () => { document.getElementById('main').__force = true; render(); };


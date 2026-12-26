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
    // la pagina della task: senza task (tolta, unita e sparita) o di un altro progetto si torna alla vista di prima
    if (view === 'task' && !(p && selTask && projOfTask(selTask) === p)) view = TASK_FROM.includes(taskFrom) ? taskFrom : 'flow';
    if (view === 'draft' && !(selDraft && draft(selDraft))) view = 'specs';
    if (view === 'studio' && !studio) view = 'specs';
    // la Panoramica è la vista del progetto: nessuna task scelta da sola (il dettaglio si apre solo se la scegli tu)
    if (p && !selTask && ['flow', 'merge', 'prev'].includes(view)) { const pick = p.tasks.find(t => t.st === 'you') || p.tasks.find(t => t.st !== 'merged'); selTask = pick ? pick.id : null; }
    persist();
    // il fuoco della tastiera prima del ridisegno (si rimette alla fine: keepFocus)
    const fBefore = focusKey(document.activeElement), nav = navSig(), navChanged = lastNav !== null && nav !== lastNav, taskOpened = !!selTask && selTask !== lastNavTask;
    const app = document.getElementById('app');
    if (!app.__built) { app.innerHTML = '<aside class="side" id="side"></aside><div class="side-scrim" data-side-scrim></div><main><div id="head"></div><section class="view" id="main"></section></main><aside class="detail" id="detail"></aside>'; app.__built = true; app.className = 'app'; }
    // nel pannello stretto il dettaglio copre la vista e si chiude con «← Indietro» (narrow.js)
    // il dettaglio laterale non c'è più: la task si apre nella sua pagina (view 'task', taskPage)
    const withDetail = false;
    app.classList.toggle('nodetail', !withDetail);
    narrowLayout(app, withDetail);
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
    else if (view === 'task') main = taskPage();
    const mainEl = document.getElementById('main');
    // chi chiedeva di ridisegnare il dettaglio (cambio di scheda, una risposta…) ora parla della pagina della task
    const detEl = document.getElementById('detail'); if (detEl && detEl.__force && view === 'task') { mainEl.__force = true; detEl.__force = false; }
    // «wide» (senza scorrimento proprio) solo per le viste a colonne che scorrono da sole (Studio, bozza): la pagina della
    // task scorre con la vista, anche quando il terminale o un altro pannello la accorcia
    mainEl.classList.toggle('wide', view === 'studio' || view === 'draft');
    // in cima alla home, al progetto e alla lavagna: cosa aspetta te, a gruppi cliccabili (attention.js)
    const attn = ['home', 'overview', 'board'].includes(view) ? attnStrip(p ? p.repo : null) : '';
    setHTML(mainEl, (view !== 'welcome' ? choiceBar(data.setup || {}) : '') + fixBanner() + attn + adviceSlot(p) + main); // adviceSlot: il consiglio del momento (advice.js)
    const g = document.querySelector('#mgraph g[data-vb]'); if (g) g.parentNode.setAttribute('viewBox', g.dataset.vb);
    setHTML(document.getElementById('detail'), withDetail ? detailBack() + detailView() : '');
    if (view === 'flow') requestAnimationFrame(drawLinks);
    if (studio && studio.focus && view === 'studio') { const el = document.querySelector(`[data-f="${studio.focus}"]`); studio.focus = null; if (el) { el.focus(); autoGrow(el); } }
    document.querySelectorAll('textarea').forEach(autoGrow);
    markMic(); markMicState();
    markDictable();
    markFocusable(); maybeTour();
    lastNav = nav; lastNavTask = selTask;
    keepFocus(fBefore, navChanged, navChanged && taskOpened && withDetail);
  }

  // ---------- il fuoco della tastiera fra un ridisegno e l'altro ----------
  // Un ridisegno sostituisce l'HTML di una zona: l'elemento che aveva il fuoco sparisce, il fuoco torna al body e il Tab
  // successivo ripartirebbe dall'inizio della pagina. Prima del ridisegno si annota l'elemento (zona, tag, attributi data-*,
  // testo); dopo si rimette il fuoco sull'elemento equivalente. Se la vista è cambiata (Invio su una task, un progetto,
  // una scelta di Ctrl+K) il fuoco va alla zona appena aperta: il dettaglio della task, altrimenti la vista principale.
  let lastNav = null, lastNavTask = null, focusWant = null, focusOutside = null;
  const navSig = () => [view, selProject, selTask || '', selDraft || ''].join('|');
  const FOCUS_ATTRS = n => n === 'id' || n === 'name' || n === 'aria-label' || (n.startsWith('data-') && n !== 'data-tip' && n !== 'data-tip-h');
  function focusKey(el) {
    if (!el || el === document.body || !el.closest || !el.isConnected) return null;
    const zone = el.closest('#side, #head, #main, #detail');
    if (!zone) return null;
    if (el === zone) return { zone: zone.id, self: true };
    return { zone: zone.id, tag: el.tagName, attrs: [...el.attributes].filter(a => FOCUS_ATTRS(a.name)).map(a => [a.name, a.value]), text: (el.textContent || '').trim().slice(0, 60) };
  }
  function findByKey(k) {
    const zone = k && k.zone && document.getElementById(k.zone);
    if (!zone || k.self || !k.tag) return null;
    const text = el => (el.textContent || '').trim().slice(0, 60);
    const c = [...zone.querySelectorAll(k.tag)].filter(el => k.attrs.every(([n, v]) => el.getAttribute(n) === v));
    if (!k.attrs.length) return c.find(el => text(el) === k.text) || null; // senza attributi conta solo il testo
    return c.find(el => text(el) === k.text) || c[0] || null;
  }
  function focusZone(id) {
    let z = document.getElementById(id);
    if (z && (!z.innerHTML || z.offsetParent === null) && id === 'detail') z = document.getElementById('main');
    if (!z) return;
    if (!z.hasAttribute('tabindex')) z.tabIndex = -1; // raggiungibile dal codice, non dal Tab
    z.focus({ preventScroll: true });
  }
  function keepFocus(before, navChanged, toDetail) {
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) { focusWant = null; return; } // il fuoco è ancora dove serve
    const k = before || focusWant; focusWant = null;
    if (!k) return; // nessuno stava usando la tastiera nel pannello: non si ruba il fuoco
    const navigated = navChanged || k.nav;
    // le zone di navigazione (barra laterale, testata) tengono il fuoco sul proprio elemento anche dopo un cambio di vista
    if (!navigated || k.zone === 'side' || k.zone === 'head') { const el = findByKey(k); if (el) { el.focus({ preventScroll: true }); return; } }
    focusZone(toDetail ? 'detail' : navigated || !k.zone ? 'main' : k.zone);
  }
  // Una finestra aperta (Guida, Ctrl+K, una conferma) trattiene il Tab: dall'ultimo elemento si torna al primo e viceversa.
  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  document.addEventListener('keydown', e => {
    const m = e.key === 'Tab' && document.getElementById('modal');
    if (!m || !m.innerHTML) return;
    const els = [...m.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null);
    if (!els.length) return;
    const i = els.indexOf(document.activeElement);
    const n = e.shiftKey ? (i <= 0 ? els.length - 1 : -1) : (i < 0 || i === els.length - 1 ? 0 : -1);
    if (n < 0) return; // in mezzo: il Tab normale
    e.preventDefault(); els[n].focus();
  }, true);
  // Una finestra (Ctrl+K, una conferma, i tasti rapidi) chiusa con il fuoco dentro: il fuoco torna dov'era prima.
  document.addEventListener('focusin', e => { const k = focusKey(e.target); if (k) focusOutside = k; });
  try {
    const modal = document.getElementById('modal');
    if (modal && typeof MutationObserver === 'function') new MutationObserver(() => { if (!modal.innerHTML) { if (!focusWant) focusWant = focusOutside; keepFocus(null, false, false); } }).observe(modal, { childList: true });
  } catch { /* senza DOM vero (test) */ }
  function autoGrow(el) { if (el.tagName !== 'TEXTAREA' || el.classList.contains('big-ta')) return; el.style.height = 'auto'; el.style.height = Math.min(600, el.scrollHeight + 2) + 'px'; }
  function toast(text, ms) { const t = document.getElementById('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), ms || Math.min(9000, Math.max(2600, String(text).length * 70))); } // il tempo di leggerlo
  const rerenderMain = () => { document.getElementById('main').__force = true; render(); };


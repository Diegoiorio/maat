// Pannello di Maat Studio — tavolozza dei comandi (Ctrl+K o /) e tasti rapidi.
'use strict';
  // ---------- tavolozza dei comandi (Ctrl+K o /) e tasti rapidi ----------
  const goTo = o => { if (o.project) selProject = o.project; if (o.task !== undefined) selTask = o.task; if (o.draft !== undefined) selDraft = o.draft; if (o.view) view = o.view; if (o.dtab) dtab = o.dtab; document.getElementById('main').__force = true; render(); };
  function paletteItems() {
    const items = [];
    const ps = projects();
    const stopped = ps.reduce((n, p) => n + p.tasks.filter(t => t.st === 'stop' && !t.alive && t.worktree).length + (p.drafts || []).filter(d => d.st === 'stop').length, 0);
    items.push({ g: 'Azioni', label: L('Nuova specifica'), hint: 'n', icon: '+', run: () => { if (!proj() && ps.length) selProject = ps[0].repo; newStudio(); } });
    items.push({ g: 'Azioni', label: L('Da fare per te'), hint: 'i', icon: '!', run: () => goTo({ project: '*', view: 'inbox' }) });
    items.push({ g: 'Azioni', label: L('Benvenuto: prepara tutto'), sub: L('Claude Code, accesso e Maat in un clic'), icon: '✦', run: () => { view = 'welcome'; selProject = '*'; render(); } });
    { const ct = selTask && task(selTask); if (ct && ct.st !== 'merged' && ct.worktree) items.push({ g: 'Azioni', label: L('Parla con Claude in «{0}»', ct.title), sub: L('microfono di Claude Code: tieni premuto Spazio nel terminale'), icon: '🎙', run: () => send('action', { action: 'voice', project: projOfTask(ct.id).repo, arg: { kind: 'task', id: ct.id } }) }); }
    { const ct = selTask && task(selTask); if (ct && ct.st !== 'merged' && ct.worktree && ct.altState !== 'superseded') items.push({ g: 'Azioni', label: (ct.alts || []).length ? L('Altra proposta per «{0}»', ct.title) : L('Seconda proposta per «{0}»', ct.title), sub: L('un altro tentativo in parallelo, poi tieni il migliore'), icon: '+', run: () => act('alt', ct.id, null, projOfTask(ct.id).repo) }); }
    items.push({ g: 'Azioni', label: L('Tutte le task'), sub: L('di tutti i progetti, per stato'), icon: '≡', run: () => { tasksFilter = 'active'; goTo({ project: '*', view: 'tasks' }); } });
    items.push({ g: 'Azioni', label: L('Una alla volta'), sub: L('le cose che aspettano te, in fila, da sbrigare lì'), hint: L('Spazio'), icon: '▶', run: openFocus });
    items.push({ g: 'Azioni', label: L('Tutti i progetti'), hint: 'h', icon: '⌂', run: () => goTo({ project: '*', view: 'home' }) });
    if (stopped) items.push({ g: 'Azioni', label: L('Riprendi tutte le sessioni chiuse ({0})', stopped), icon: '▶', run: () => send('action', { action: 'resumeAll', project: '' }) });
    items.push({ g: 'Azioni', label: L('Resoconto della giornata'), sub: L('unite, fatte, al lavoro, in attesa: in markdown'), icon: '≡', run: () => send('action', { action: 'report', project: proj() ? proj().repo : '' }) });
    items.push({ g: 'Azioni', label: L('Aggiungi un progetto'), icon: '+', run: () => act('addProject') });
    if (proj() && (proj().sync || {}).github) { const pr = proj(); items.push({ g: 'Azioni', label: L('Task da una Issue di GitHub'), sub: L('scegli fra le Issue aperte di {0}', pr.name), icon: '#', run: () => act('ghIssues', null, null, pr.repo) }); }
    // ogni cosa che aspetta te è anche un comando: «rispondi», «unisci», «riprendi»…
    for (const it of inboxItems().slice(0, 12)) {
      if (it.kind === 'env') continue;
      const go = () => { if (it.act) return act(it.act, it.task, null, it.p.repo); goTo(it.task ? { project: it.p.repo, task: it.task, view: 'flow', dtab: it.kind === 'question' ? 'questions' : 'summary' } : { project: it.p.repo, draft: it.draft, view: 'draft' }); };
      items.push({ g: 'Azioni', label: L('{0} «{1}»', it.btn.replace(/…$/, ''), it.title), sub: `${it.p.name} · ${it.text}`, icon: '!', col: it.color, run: go });
    }
    const t = selTask && task(selTask);
    if (t && view !== 'home') {
      const tp = projOfTask(t.id).repo;
      if (t.worktree) items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Terminale di Claude'), hint: 't', icon: '›', run: () => act('terminal', t.id, null, tp) });
      if (t.worktree) items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Differenze'), hint: 'd', icon: '±', run: () => act('diff', t.id, null, tp) });
      if (t.worktree) items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Esegui i test'), icon: '⚗', run: () => act('runTests', t.id, null, tp) });
      if (t.st === 'done' && !t.altState) items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Unisci…'), icon: '⑃', run: () => act('merge', t.id, null, tp) });
      if (t.live) items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Diario dal vivo'), icon: '●', run: () => goTo({ dtab: 'live' }) });
      if (t.st === 'you') items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Rispondi alle domande'), icon: '?', run: () => goTo({ dtab: 'questions' }) });
      if (t.alive) items.push({ g: `Task «${t.title}»`, gl: L('Task «{0}»', t.title), label: L('Ferma Claude'), sub: L('interrompe la sessione nel terminale'), icon: '■', run: () => act('stop', t.id, null, tp) });
    }
    for (const p of ps) {
      items.push({ g: 'Progetti', label: p.name, sub: `${p.percent != null ? p.percent + '% · ' : ''}${active(p).length === 1 ? L('1 task') : L('{0} task', active(p).length)}`, icon: '◫', run: () => goTo({ project: p.repo, task: null, view: 'overview' }) });
      for (const x of active(p)) items.push({ g: 'Task', label: x.title, sub: `${p.name} · ${x.idleMin ? L('ferma? nessuna attività da {0} min', x.idleMin) : L(STLABEL[ds(x)])} · ${L(PHASES[x.at])} · ${x.percent}%`, icon: '●', col: x.idleMin ? 'red' : STCOLOR[ds(x)], run: () => goTo({ project: p.repo, task: x.id, view: 'flow', dtab: x.st === 'you' ? 'questions' : 'summary' }) });
      for (const d of (p.drafts || []).filter(d => d.st !== 'task')) items.push({ g: 'Specifiche', label: dtitle(d), sub: `${p.name} · ${L(DSTATE[d.st][0])}`, icon: '✎', col: DSTATE[d.st][1], run: () => d.st === 'draft' && !d.session ? (goTo({ project: p.repo }), editDraft(d)) : goTo({ project: p.repo, draft: d.id, view: 'draft' }) });
    }
    // Un gruppo per volta, nell'ordine in cui compaiono la prima volta (le task prima dei progetti).
    const order = ['Azioni', ...new Set(items.map(x => x.g).filter(g => g.startsWith('Task «'))), 'Task', 'Specifiche', 'Progetti'];
    return items.map((x, k) => ({ x, k })).sort((a, b) => (order.indexOf(a.x.g) - order.indexOf(b.x.g)) || a.k - b.k).map(o => o.x);
  }
  // Corrispondenza «a salti»: le lettere della ricerca in ordine; meglio se all'inizio di parola o di seguito.
  function fuzzy(q, s) {
    if (!q) return 1;
    q = q.toLowerCase(); s = s.toLowerCase();
    let i = 0, score = 0, prev = -2;
    for (let j = 0; j < s.length && i < q.length; j++) {
      if (s[j] !== q[i]) continue;
      score += 1 + (j === prev + 1 ? 3 : 0) + (j === 0 || /[\s«·\-_/]/.test(s[j - 1]) ? 4 : 0);
      prev = j; i++;
    }
    if (i < q.length) return 0;
    // lettere sparse lontane non bastano: «ferma» non deve trovare «Resoconto della giornata»
    const min = q.length >= 4 ? 3 * q.length : q.length >= 3 ? 2 * q.length : 0;
    return score < min ? 0 : score;
  }
  let pal = null;
  function openPalette() {
    const el = document.getElementById('modal');
    pal = { q: '', i: 0, items: paletteItems() };
    el.innerHTML = `<div class="modal-bg pal-bg"><div class="palette"><input id="palq" placeholder="${L('Cerca una task, una specifica, un progetto o un comando…')}" autocomplete="off"><div id="pall" class="pall"></div><div class="palf faint small">${L('↑↓ per scegliere · Invio per aprire · Esc per chiudere ·')} <b>?</b> ${L('tutti i tasti')}</div></div></div>`;
    el.onclick = e => { const r = e.target.closest('[data-pi]'); if (r) return pickPalette(Number(r.dataset.pi)); if (e.target.classList.contains('modal-bg')) closePalette(); };
    const inp = document.getElementById('palq');
    inp.addEventListener('input', () => { pal.q = inp.value; pal.i = 0; drawPalette(); });
    inp.focus(); drawPalette();
  }
  function paletteList() {
    // Il nome pesa più del resto: «carr» trova prima la task «Totale carrello», poi i suoi comandi.
    return pal.items.map((it, k) => ({ it, k, s: Math.max(3 * fuzzy(pal.q, it.label), fuzzy(pal.q, `${it.sub || ''} ${it.gl || L(it.g)}`)) })).filter(x => x.s > 0).sort((a, b) => pal.q ? b.s - a.s : a.k - b.k).slice(0, 40);
  }
  function drawPalette() {
    const list = paletteList();
    pal.shown = list;
    let lastG = '';
    document.getElementById('pall').innerHTML = list.length ? list.map((x, n) => { const g = !pal.q && x.it.g !== lastG ? `<div class="palg">${esc(x.it.gl || L(x.it.g))}</div>` : ''; lastG = x.it.g; return `${g}<div class="pali ${n === pal.i ? 'on' : ''}" data-pi="${n}"><span class="palic"${x.it.col ? ` style="color:var(--${x.it.col})"` : ''}>${esc(x.it.icon || '·')}</span><span class="grow ell"><b>${esc(x.it.label)}</b>${x.it.sub ? ` <span class="faint small">${esc(x.it.sub)}</span>` : ''}</span>${x.it.hint ? `<kbd>${esc(x.it.hint)}</kbd>` : ''}</div>`; }).join('') : `<div class="muted" style="padding:12px">${L('Niente con questo nome.')}</div>`;
    const on = document.querySelector('.pali.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function pickPalette(n) { const x = pal && pal.shown[n]; closePalette(); if (x) x.it.run(); }
  function closePalette() { document.getElementById('modal').innerHTML = ''; pal = null; }
  function helpKeys() {
    const K = [[L('Ctrl+K oppure /'), L('Cerca e comanda: task, specifiche, progetti, azioni')], ['n', L('Nuova specifica')], [L('Spazio'), L('Una alla volta: le cose da fare, in fila')], ['i', L('Da fare per te')], ['h', L('Tutti i progetti')], ['j / k', L('Task successiva / precedente')], ['t', L('Terminale di Claude della task scelta')], ['d', L('Differenze della task scelta')], ['1 … 6', L('Schede del progetto')], [L('Ctrl+Invio'), L('Invia le risposte · avvia la specifica')], ['Esc', L('Chiude')], ['?', L('Questa guida')]];
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${L('Tasti rapidi')}</h3><table class="keys">${K.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('')}</table><div class="end"><button class="btn primary" data-modal="ok">${L('Ho capito')}</button></div></div></div>`;
    el.onclick = e => { if (e.target.closest('[data-modal]') || e.target.classList.contains('modal-bg')) el.innerHTML = ''; };
  }
  document.addEventListener('keydown', e => {
    touch();
    if (pal) {
      if (e.key === 'ArrowDown') { e.preventDefault(); pal.i = Math.min(pal.i + 1, pal.shown.length - 1); drawPalette(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); pal.i = Math.max(pal.i - 1, 0); drawPalette(); }
      else if (e.key === 'Enter') { e.preventDefault(); pickPalette(pal.i); }
      else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openPalette(); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable);
    if (typing || e.ctrlKey || e.metaKey || e.altKey || document.getElementById('modal').innerHTML) return;
    const p = proj();
    const go = k => { e.preventDefault(); k(); };
    if (e.key === '/') return go(openPalette);
    if (view === 'focus' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) return go(() => { focusI += e.key === 'ArrowRight' ? 1 : -1; rerenderDetailOrMain(); });
    if (view === 'focus' && e.key === 'Escape') return go(() => goTo({ project: '*', view: 'home' }));
    if (e.key === ' ' && view !== 'focus') return go(openFocus);
    if (e.key === '?') return go(helpKeys);
    if (e.key === 'n') return go(() => { if (!p && projects().length) selProject = projects()[0].repo; newStudio(); });
    if (e.key === 'i') return go(() => goTo({ project: '*', view: 'inbox' }));
    if (e.key === 'h') return go(() => goTo({ project: '*', view: 'home' }));
    if (p && /^[1-6]$/.test(e.key)) return go(() => goTo({ view: TABS[Number(e.key) - 1][0] }));
    if (p && (e.key === 'j' || e.key === 'k')) return go(() => {
      const list = active(p); if (!list.length) return;
      const i = list.findIndex(t => t.id === selTask);
      const n = list[(i + (e.key === 'j' ? 1 : -1) + list.length) % list.length];
      goTo({ task: n.id, view: ['flow', 'merge', 'prev', 'overview'].includes(view) ? view : 'flow' });
    });
    const t = selTask && task(selTask);
    if (t && t.worktree && e.key === 't') return go(() => act('terminal', t.id, null, projOfTask(t.id).repo));
    if (t && t.worktree && e.key === 'd') return go(() => act('diff', t.id, null, projOfTask(t.id).repo));
  });

// Pannello di Maat Studio — costanti, stato salvato, utilità comuni (esc, tipAttr, send, act, progetti/task), «Mentre eri via», setHTML e anello.
// Il pannello è diviso in più file di media/panel/, caricati in ordine da extension.js (html()) come script classici:
// condividono lo scope globale degli script, quindi una costante o funzione definita qui si vede negli altri file.
// Il codice eseguito al caricamento può usare solo ciò che è definito nei file precedenti; il resto, nelle funzioni.
'use strict';
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: m => (window.__sent = window.__sent || []).push(m), getState: () => null, setState: () => {} };
  const Q = window.MaatSpecQ, MD = window.MaatMd, DAY = window.MaatDay, AWAY = window.MaatAway;
  // Testi dell'interfaccia: in italiano nel codice, tradotti da L quando la lingua è l'inglese (media/i18n.js).
  const I18N = window.MaatI18n || { L: (s, ...a) => s.replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m)), setLang() {} };
  const L = I18N.L; const loc = () => ((I18N.getLang ? I18N.getLang() : 'it') === 'it' ? 'it-IT' : 'en-GB'); // formato di date e ore secondo la lingua
  const PHASES = ['Piano', 'Codice e test', 'Revisione', 'Prova reale', 'Fatta'];
  const PHASE_HELP = [
    'Mezza pagina: cosa cambia, cosa può rompersi, come sapremo che funziona. Si ferma solo se c\'è una scelta da fare o se la modifica è delicata.',
    'Claude scrive il codice e i test che dimostrano il piano.',
    'Un agente che non ha scritto il codice lo rilegge senza sapere cosa pensa l\'autore.',
    'La modifica viene usata come la userebbe una persona: i test verdi possono avere lo stesso errore del codice.',
    'Registro di una pagina in .maat/. Pronta da unire.',
  ];
  const SHORT = { run: 'in corso', you: 'aspetta te', stop: 'ferma', block: 'in attesa' };
  const STLABEL = { run: 'Claude sta lavorando', you: 'Aspetta te', done: 'Fatta', block: 'In attesa di un\'altra task', stop: 'Ferma', merged: 'Unita', choose: 'Proposta da scegliere', superseded: 'Superata, da scartare' };
  const STCOLOR = { run: 'blue', you: 'amber', done: 'green', block: 'violet', stop: 'red', merged: 'green', choose: 'cyan', superseded: 'muted' };
  // Stato da mostrare: le proposte fatte sono «da scegliere», non «fatte»; le sessioni senza attività sono ferme.
  const ds = t => t.altState === 'superseded' ? 'superseded' : t.altState === 'choose' && t.st === 'done' ? 'choose' : t.idleMin && t.st === 'run' ? 'stop' : t.st;
  const STICON = { done: '✓', run: '●', you: '!', stop: '✕', block: '❙❙', todo: '', merged: '✓' };
  const DSTATE = { draft: ['Bozza', 'faint'], run: ['Claude ci lavora', 'blue'], you: ['Domande per te', 'amber'], stop: ['Ferma', 'red'], ready: ['Specifica pronta', 'green'], task: ['Diventata task', 'green'] };
  const DEPTH = {
    minimal: ['Minima', 'Solo le domande senza cui non si capisce cosa vuoi. Per richieste già chiare.'],
    medium: ['Media', 'Casi limite, errori, dati esistenti, permessi, testi. Il giusto per la maggior parte delle task.'],
    deep: ['Massima', 'Mette in dubbio la richiesta: alternative, rischi, cose non considerate. Per funzioni nuove o delicate.'],
  };
  const DSTEPS = { questions: [['read', 'Lettura'], ['questions', 'Domande'], ['write', 'Stesura'], ['done', 'Pronta']], brainstorm: [['read', 'Lettura'], ['ideas', 'Idee e domande'], ['questions', 'Altre domande'], ['write', 'Stesura'], ['done', 'Pronta']] };
  const ICON = {
    merge: '<svg class="i" viewBox="0 0 16 16"><circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="10" r="1.6"/><path d="M4 5.1v5.8M5.1 4.7c1.4 2.6 3.6 4.4 5.3 5"/></svg>',
    branch: '<svg class="i" viewBox="0 0 16 16"><circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="5" r="1.6"/><path d="M4 5v6M12 6.6c0 3-5 2.5-7.5 4.6"/></svg>',
    clock: '<svg class="i" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/></svg>',
    home: '<svg class="i" viewBox="0 0 16 16"><path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h8V6.5"/></svg>',
    list: '<svg class="i" viewBox="0 0 16 16"><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.5M2.5 8h.5M2.5 12h.5"/></svg>',
    inbox: '<svg class="i" viewBox="0 0 16 16"><path d="M2.5 9.5h3l1 2h3l1-2h3M2.5 9.5 4 3.5h8l1.5 6v3.5h-11z"/></svg>',
    pen: '<svg class="i" viewBox="0 0 16 16"><path d="M3 13l1-3.5L10.5 3 13 5.5 6.5 12zM9.5 4l2.5 2.5"/></svg>',
    spark: '<svg class="i" viewBox="0 0 16 16"><path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2"/></svg>',
    test: '<svg class="i" viewBox="0 0 16 16"><path d="M6 2.5h4M7 2.5v4L3.5 12.5a1 1 0 0 0 .9 1.5h7.2a1 1 0 0 0 .9-1.5L9 6.5v-4"/></svg>',
    bolt: '<svg class="i" viewBox="0 0 16 16"><path d="M9 2 4 9h4l-1 5 5-7H8z"/></svg>',
    gear: '<svg class="i" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/></svg>',
    trash: '<svg class="i" viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4"/></svg>',
    folder: '<svg class="i" viewBox="0 0 16 16"><path d="M2 4.5V12.5h12V6H8L6.5 4.5z"/></svg>',
    copy: '<svg class="i" viewBox="0 0 16 16"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-1H2.5v8h1"/></svg>',
    mic: '<svg class="i" viewBox="0 0 16 16"><rect x="6" y="2" width="4" height="7.5" rx="2"/><path d="M3.8 7.8a4.2 4.2 0 0 0 8.4 0M8 12v2M5.8 14h4.4"/></svg>',
    chat: '<svg class="i" viewBox="0 0 16 16"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/></svg>',
    globe: '<svg class="i" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c-2.2 2.2-2.2 9.8 0 12M8 2c2.2 2.2 2.2 9.8 0 12"/></svg>',
  };

  const saved = vscode.getState() || {};
  let data = null;
  let view = saved.view || 'home', selProject = saved.selProject || '*', selTask = saved.selTask || null, selDraft = saved.selDraft || null, dtab = saved.dtab || 'summary';
  let studio = saved.studio || null;           // editor della specifica aperto
  let actFilter = 'all';
  let tasksFilter = saved.tasksFilter || 'active';
  let prefKind = saved.prefKind === 'free' ? 'free' : 'guided'; // come scrivere le nuove specifiche: l'ultima scelta // lista delle task di tutti i progetti
  const forms = saved.forms || {};             // risposte in corso, per «task:<id>» o «draft:<id>»
  const files = {};                            // file tracciati per progetto, per il campo «Dove»
  let hits = [];
  const ddepth = {};                           // profondità scelta per «Fanne una task», per bozza

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Colore e sigla di ogni task (media/taskcolor.js): gli stessi della barretta nell'editor e del terminale della task.
  const TCOL = window.MaatTaskColor || { taskColor: () => ({ css: 'var(--muted)' }), taskInitials: () => '' };
  const tcolor = t => TCOL.taskColor(t.id).css;
  // la sigla senza doppioni nel progetto (taskcolor.js uniqueInitials), ricalcolata a ogni modello nuovo
  let initialsFor = null, initialsMap = new Map();
  function taskInitialsOf(t) {
    if (!TCOL.uniqueInitials) return TCOL.taskInitials(t.title);
    if (initialsFor !== data) { initialsFor = data; initialsMap = new Map(); for (const p of (data && data.projects) || []) for (const [k, v] of TCOL.uniqueInitials(p.tasks || [])) initialsMap.set(k, v); }
    return initialsMap.get(t.id) || TCOL.taskInitials(t.title);
  }
  const tchip = (t, cls = '') => `<span class="tchip${cls ? ' ' + cls : ''}" style="--tc:${tcolor(t)}" aria-hidden="true">${esc(taskInitialsOf(t))}</span>`;
  const tipAttr = (title, body, extra) => ` data-tip="${esc(`<b>${esc(title)}</b>${body ? esc(body) : ''}${extra ? `<span class=k>${esc(extra)}</span>` : ''}`)}"`;
  // Dove sta la cartella (progetto o worktree della task): mostrarla nel gestore di file del sistema o copiarne il percorso.
  // L'etichetta segue il sistema (lib/reveal.js: Esplora file, Finder, la cartella) e arriva col modello.
  const revealLabel = () => (data && data.revealLabel) || L('Mostra nella cartella');
  const vsContext = o => ` data-vscode-context="${esc(JSON.stringify({ preventDefaultContextMenuItems: true, ...o }))}"`;
  function folderBtns(repo, taskId, dir) {
    const at = `${taskId ? ` data-id="${esc(taskId)}"` : ''} data-project="${esc(repo)}"`;
    return `<span class="fbtns"><button class="btn ghost small ibtn" data-act="reveal"${at} aria-label="${esc(revealLabel())}"${tipAttr(revealLabel(), taskId ? L('La cartella di lavoro della task, nel gestore di file del sistema.') : L('La cartella del progetto, nel gestore di file del sistema.'), dir)}>${ICON.folder}</button><button class="btn ghost small ibtn" data-act="copyPath"${at} aria-label="${esc(L('Copia il percorso'))}"${tipAttr(L('Copia il percorso'), '', dir)}>${ICON.copy}</button></span>`;
  }
  const send = (type, payload) => vscode.postMessage({ type, ...payload });
  // Parla invece di scrivere: porta nel terminale della sessione, dove funziona il microfono di Claude Code (/voice).
  const micBtn = (kind, id, label) => `<button class="btn small mic" data-voice="${kind}:${esc(id)}"${tipAttr(L('Parla con Claude'), L('Apre la sessione di Claude con il cursore pronto: tieni premuto Spazio e parla, rilascia e premi Invio. È il microfono di Claude Code (/voice); se è spento, Maat Studio offre di accenderlo.'))}>${ICON.mic}${label ? ' ' + label : ''}</button>`;
  const act = (action, id, arg, project) => send('action', { action, project: project || (proj() && proj().repo), id, arg });
  const projects = () => (data ? data.projects : []);
  const proj = () => (selProject && selProject !== '*' ? projects().find(p => p.repo === selProject) : null) || null;
  const task = id => { for (const p of projects()) { const t = p.tasks.find(x => x.id === id); if (t) return t; } return null; };
  const draft = id => { for (const p of projects()) { const d = (p.drafts || []).find(x => x.id === id); if (d) return d; } return null; };
  const projOfTask = id => projects().find(p => p.tasks.some(t => t.id === id));
  const projOfDraft = id => projects().find(p => (p.drafts || []).some(t => t.id === id));
  // «Mentre eri via»: l'ultima volta che hai usato il pannello; se è passato abbastanza, al ritorno un riassunto.
  const AWAY_MIN = 10 * 60000;
  let lastActive = saved.lastActive || Date.now();
  let awayFrom = saved.awayFrom || (saved.lastActive && Date.now() - saved.lastActive > AWAY_MIN ? saved.lastActive : null);
  let awayTo = saved.awayTo || (awayFrom ? Date.now() : null); // il riassunto si ferma al ritorno
  let hiddenAt = null;
  const persist = () => vscode.setState({ view, selProject, selTask, selDraft, dtab, studio, forms, lastActive, awayFrom, awayTo, tasksFilter, prefKind, advHidden: saved.advHidden || [] }); // advHidden: i consigli nascosti (advice.js)
  const touch = () => { const n = Date.now(); if (n - lastActive > 30000) { lastActive = n; persist(); } else lastActive = n; };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > AWAY_MIN && !awayFrom) { awayFrom = hiddenAt; awayTo = Date.now(); persist(); render(); }
    hiddenAt = null;
  });
  function awayBanner(ps) {
    if (!awayFrom || !AWAY) return '';
    const D = AWAY.digest(ps, awayFrom, awayTo || Date.now());
    if (!D.items.length) { if (data) { awayFrom = awayTo = null; } return ''; }
    const rows = D.items.slice(0, 6).map(it => `<div class="awi ${it.open ? 'open' : ''}" ${it.task ? `data-task="${esc(it.task)}"` : `data-draft="${esc(it.draft)}"`} data-project="${esc(it.project)}"><span class="awk k-${it.kind}"></span><b class="ell">${esc(it.title)}</b><span class="muted small">${esc(it.text)}</span>${ps.length > 1 ? `<span class="faint small">· ${esc(it.projectName)}</span>` : ''}${it.open ? '' : `<span class="faint small">· ${L('già sistemata')}</span>`}</div>`).join('');
    return `<div class="panel away"><div class="awh"><div><h2 class="hx">${L('Mentre eri via')} <span class="faint notr">· ${dur((awayTo || Date.now()) - awayFrom)}</span></h2><div class="awt">${esc(AWAY.headline(D.counts)) || L('Qualche novità')}</div></div><button class="btn small" data-away-ok>${L('Ho visto')}</button></div>${rows}${D.items.length > 6 ? `<div class="faint small">${L('e altre {0}: le trovi in Attività', D.items.length - 6)}</div>` : ''}</div>`;
  }
  const ago = ms => { if (!ms) return ''; const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? L('ora') : m < 60 ? L('{0} min fa', m) : m < 1440 ? L('{0} h fa', Math.floor(m / 60)) : L('{0} g fa', Math.floor(m / 1440)); };
  const dur = ms => { const m = Math.round(ms / 60000); return m < 1 ? '<1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
  const dtitle = d => { const m = d.spec && d.spec.match(/^#\s+(.+)$/m); return (m && m[1].trim()) || Q.titleOf(d) || L('Bozza senza titolo'); };
  // modalità delle nuove task: 'free' = Claude Code nativo (predefinito), 'change' = Maat Assurance
  const defMode = () => ((data && data.setup) || {}).taskMode === 'change' ? 'change' : 'free';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const active = p => p.tasks.filter(t => t.st !== 'merged');

  // Una zona si ridisegna solo se è cambiata, e mai mentre ci si scrive dentro.
  const pending = new Set();
  function setHTML(el, html) {
    if (!el) return;
    if (el.__h === html) return;
    const a = document.activeElement;
    if (a && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && el.__h !== undefined && !el.__force) { pending.add(el.id); return; }
    el.__force = false;
    el.innerHTML = html; el.__h = html;
    nameIconButtons(el);
  }
  // Un pulsante con solo un simbolo (✎ ⇄ × ↻…) non ha un nome per chi usa un lettore di schermo: prende il titolo del suo
  // suggerimento. Quelli con un testo o un aria-label restano come sono.
  function nameIconButtons(el) {
    if (!el.querySelectorAll) return;
    for (const b of el.querySelectorAll('button[data-tip]:not([aria-label])')) {
      if (/\p{L}/u.test(b.textContent || '')) continue;
      const m = /<b>([\s\S]*?)<\/b>/.exec(b.dataset.tip || '');
      if (!m) continue;
      const d = document.createElement('div'); d.innerHTML = m[1];
      const name = (d.textContent || '').trim();
      if (name) b.setAttribute('aria-label', name);
    }
  }
  document.addEventListener('focusout', () => setTimeout(() => { if (pending.size) { pending.clear(); render(); } }, 60));

  function ring(pct, size = 44, w = 5, color) {
    const r = (size - w) / 2, c = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const col = color || (v >= 100 ? 'var(--green)' : 'var(--blue)');
    return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line)" stroke-width="${w}" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${col}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-dasharray="${c * v / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-size="${Math.round(size / 3.6)}" fill="var(--text)" font-weight="600">${size < 30 ? '' : pct == null ? '–' : v + '%'}</text></svg>`;
  }

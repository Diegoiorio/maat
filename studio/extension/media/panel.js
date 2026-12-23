// Pannello di Maat Studio: disegna il modello che arriva dall'estensione e rimanda le azioni.
(function () {
  'use strict';
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: m => (window.__sent = window.__sent || []).push(m), getState: () => null, setState: () => {} };
  const Q = window.MaatSpecQ, MD = window.MaatMd, DAY = window.MaatDay, AWAY = window.MaatAway;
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
    mic: '<svg class="i" viewBox="0 0 16 16"><rect x="6" y="2" width="4" height="7.5" rx="2"/><path d="M3.8 7.8a4.2 4.2 0 0 0 8.4 0M8 12v2M5.8 14h4.4"/></svg>',
    chat: '<svg class="i" viewBox="0 0 16 16"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/></svg>',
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
  const tipAttr = (title, body, extra) => ` data-tip="${esc(`<b>${esc(title)}</b>${body ? esc(body) : ''}${extra ? `<span class=k>${esc(extra)}</span>` : ''}`)}"`;
  const send = (type, payload) => vscode.postMessage({ type, ...payload });
  // Parla invece di scrivere: porta nel terminale della sessione, dove funziona il microfono di Claude Code (/voice).
  const micBtn = (kind, id, label) => `<button class="btn small mic" data-voice="${kind}:${id}"${tipAttr('Parla con Claude', 'Apre la sessione di Claude con il cursore pronto: tieni premuto Spazio e parla, rilascia e premi Invio. È il microfono di Claude Code (/voice); se è spento, Maat Studio offre di accenderlo.')}>${ICON.mic}${label ? ' ' + label : ''}</button>`;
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
  const persist = () => vscode.setState({ view, selProject, selTask, selDraft, dtab, studio, forms, lastActive, awayFrom, awayTo, tasksFilter, prefKind });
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
    const rows = D.items.slice(0, 6).map(it => `<div class="awi ${it.open ? 'open' : ''}" ${it.task ? `data-task="${it.task}"` : `data-draft="${it.draft}"`} data-project="${esc(it.project)}"><span class="awk k-${it.kind}"></span><b class="ell">${esc(it.title)}</b><span class="muted small">${esc(it.text)}</span>${ps.length > 1 ? `<span class="faint small">· ${esc(it.projectName)}</span>` : ''}${it.open ? '' : '<span class="faint small">· già sistemata</span>'}</div>`).join('');
    return `<div class="panel away"><div class="awh"><div><h4>Mentre eri via <span class="faint notr">· ${dur((awayTo || Date.now()) - awayFrom)}</span></h4><div class="awt">${esc(AWAY.headline(D.counts)) || 'Qualche novità'}</div></div><button class="btn small" data-away-ok>Ho visto</button></div>${rows}${D.items.length > 6 ? `<div class="faint small">e altre ${D.items.length - 6}: le trovi in Attività</div>` : ''}</div>`;
  }
  const ago = ms => { if (!ms) return ''; const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'ora' : m < 60 ? `${m} min fa` : m < 1440 ? `${Math.floor(m / 60)} h fa` : `${Math.floor(m / 1440)} g fa`; };
  const dur = ms => { const m = Math.round(ms / 60000); return m < 1 ? '<1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
  const dtitle = d => { const m = d.spec && d.spec.match(/^#\s+(.+)$/m); return (m && m[1].trim()) || Q.titleOf(d) || 'Bozza senza titolo'; };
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
  }
  document.addEventListener('focusout', () => setTimeout(() => { if (pending.size) { pending.clear(); render(); } }, 60));

  function ring(pct, size = 44, w = 5, color) {
    const r = (size - w) / 2, c = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const col = color || (v >= 100 ? 'var(--green)' : 'var(--blue)');
    return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line)" stroke-width="${w}" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${col}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-dasharray="${c * v / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-size="${Math.round(size / 3.6)}" fill="var(--text)" font-weight="600">${size < 30 ? '' : pct == null ? '–' : v + '%'}</text></svg>`;
  }
  // ---------- la sessione di Claude, dal suo trascritto ----------
  const FEED_ICON = { edit: '✎', read: '◔', run: '▸', search: '⌕', plan: '☰', agent: '↗', web: '◍', skill: '✦', tool: '·', say: '❝', you: '↪' };
  const FEED_COL = { edit: 'blue', run: 'violet', plan: 'green', agent: 'violet', say: 'text', you: 'amber' };
  const fmtTok = n => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n || 0);
  const modelName = m => { const x = /claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(m || ''); return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] && x[3].length < 3 ? '.' + x[3] : ''}` : (m || ''); };
  const agoS = ms => { if (!ms) return ''; const s = Math.round((Date.now() - ms) / 1000); return s < 50 ? `${Math.max(1, s)} s fa` : ago(ms); };
  function liveLine(L) {
    const it = L && [...L.feed].reverse().find(x => x.kind !== 'you');
    if (!it) return '';
    return `<span class="fi c-${FEED_COL[it.kind] || 'faint'}">${FEED_ICON[it.kind] || '·'}</span> ${esc(it.kind === 'say' ? it.text : `${it.verb}${it.text ? ' ' + it.text : ''}`)}`;
  }
  function liveChips(L, idleMin) {
    const ctxCol = L.contextPct >= 85 ? 'red' : L.contextPct >= 65 ? 'amber' : 'blue';
    return `<div class="lchips">
      ${idleMin ? `<span class="lchip warn"${tipAttr('Sessione ferma?', `Nessuna attività di Claude da ${idleMin} minuti, ma lo stato dice che lavora. Guarda il terminale: può aspettare un permesso o essersi bloccato.`)}>⚠ ferma da ${idleMin} min</span>` : `<span class="lchip"${tipAttr('Ultima attività', new Date(L.lastAt).toLocaleTimeString('it-IT'))}><span class="pulse ${Date.now() - L.lastAt < 90000 ? 'on' : ''}"></span>${agoS(L.lastAt)}</span>`}
      ${L.model ? `<span class="lchip"${tipAttr('Modello', L.model)}>${esc(modelName(L.model))}</span>` : ''}
      <span class="lchip"${tipAttr('Contesto', `${fmtTok(L.context)} token nella conversazione. Oltre l'80% Claude Code compatta la conversazione e può perdere dettagli: per task lunghe meglio spezzarle.`)}>contesto <span class="cbar"><i class="b-${ctxCol}" style="width:${L.contextPct}%"></i></span> ${L.contextPct}%</span>
      <span class="lchip"${tipAttr('Token della sessione', `Letti dalla cache ${fmtTok(L.tokens.cacheRead)} · scritti in cache ${fmtTok(L.tokens.cacheWrite)} · in ingresso ${fmtTok(L.tokens.input)} · generati ${fmtTok(L.tokens.output)}. Agenti delegati compresi.`)}>${fmtTok(L.tokens.total)} token</span>
      <span class="lchip"${tipAttr('Strumenti usati', `${L.tools} chiamate in ${L.turns} risposte${L.errors ? `, ${L.errors} con errore` : ''}.`)}>${L.tools} azioni${L.errors ? ` · <span class="c-red">${L.errors} errori</span>` : ''}</span>
      ${L.started ? `<span class="lchip"${tipAttr('Durata', `Dalla prima riga della sessione, ${new Date(L.started).toLocaleString('it-IT')}.`)}>${dur(L.lastAt - L.started)}</span>` : ''}
    </div>`;
  }
  function feedList(L, taskId, max = 40, skipSay = '') {
    // l'ultima frase di Claude è già, intera, nel riquadro sopra: qui non si ripete
    const norm = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const said = norm(skipSay);
    let skipped = !said;
    const items = L.feed.slice(-max).reverse().filter(x => {
      if (skipped || x.kind !== 'say') return true;
      const a = norm(x.text);
      if (a && (said.startsWith(a) || a.startsWith(said))) { skipped = true; return false; }
      return true;
    });
    if (!items.length) return '<div class="muted small">Ancora niente.</div>';
    return `<ul class="feed">${items.map(x => {
      const open = x.file && x.kind === 'edit' && taskId ? ` data-act="openFile" data-id="${taskId}" data-arg="${esc(x.file)}"` : '';
      const tip = x.cmd ? tipAttr('Comando', '', x.cmd) : x.kind === 'edit' && taskId ? tipAttr('Confronto', `Apre ${x.file} accanto alla versione del ramo principale.`) : '';
      return `<li class="k-${x.kind} ${open ? 'click' : ''}"${open}${tip}><span class="ft"${x.at ? ` title="${new Date(x.at).toLocaleTimeString('it-IT')}"` : ''}>${x.at ? new Date(x.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : ''}</span><span class="fi c-${FEED_COL[x.kind] || 'faint'}">${FEED_ICON[x.kind] || '·'}</span><div class="grow">${x.kind === 'say' || x.kind === 'you' ? `<span class="${x.kind === 'you' ? 'c-amber' : ''}">${esc(x.text)}</span>` : `<span class="muted">${esc(x.verb)}</span> <span class="${x.file ? 'mono' : ''}">${esc(x.text)}</span>`}</div></li>`;
    }).join('')}</ul>`;
  }
  function liveTab(p, t) {
    const L = t.live;
    if (!L) return `<div class="muted">Nessuna sessione di Claude trovata per questa task. Compare quando Claude parte nel suo worktree.</div>`;
    const todos = L.todos && L.todos.length ? `<div class="sec"><h4>Il piano di Claude · ${L.todos.filter(x => x.done).length} di ${L.todos.length}</h4><ul class="todo">${L.todos.map(x => `<li class="${x.done ? 'on' : ''} ${x.now ? 'now' : ''}"><span class="cbx">${x.done ? '✓' : x.now ? '▸' : ''}</span>${esc(x.text)}</li>`).join('')}</ul></div>` : '';
    const edited = L.edited.length ? `<div class="sec"><h4>File toccati in questa sessione · ${L.edited.length}</h4><div class="chips">${L.edited.map(f => `<button class="chip btnchip mono" data-act="openFile" data-id="${t.id}" data-arg="${esc(f)}">${esc(f)}</button>`).join('')}</div></div>` : '';
    return `${liveChips(L, t.idleMin)}${L.lastSay ? `<div class="lastsay"><span class="faint small">Claude ha scritto</span><div class="md small-md">${MD.render(L.lastSay)}</div></div>` : ''}${todos}
      <div class="sec"><h4>Diario dal vivo${L.partial ? ' <span class="faint small">· sessione lunga: solo la parte recente</span>' : ''}</h4>${feedList(L, t.id, 40, L.lastSay)}</div>${edited}
      <div class="faint small" style="margin-top:10px">Letto dal trascritto locale di Claude Code, sessione <span class="mono">${esc(L.id.slice(0, 8))}</span>. Niente esce dal computer.</div>`;
  }

  const bar = (pct, cls = '') => `<div class="pbar ${cls}"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%"></i></div>`;

  // ---------- cose che aspettano te, in tutti i progetti ----------
  function inboxItems(only) {
    const out = [];
    for (const p of projects()) {
      if (only && p.repo !== only) continue;
      const chose = new Set();
      for (const t of p.tasks) {
        const lastRun = (t.testRuns || []).slice(-1)[0];
        if (t.altState === 'superseded') { out.push({ p, kind: 'superseded', pri: 2, title: t.title, text: `Superata: è stata unita «${t.supersededBy}». Questa proposta si può scartare`, task: t.id, btn: 'Scarta…', act: 'remove', color: 'red' }); continue; }
        if (t.st === 'done' && t.altState === 'choose') {
          const root = t.altOf || t.id;
          if (!chose.has(root)) { chose.add(root); out.push({ p, kind: 'choose', pri: 0.5, title: t.title.replace(/ · proposta \d+$/, ''), text: `${t.alts.length + 1} proposte per la stessa richiesta: confrontale e tieni la migliore`, task: t.id, btn: 'Confronta', color: 'green' }); }
          continue;
        }
        if (t.st === 'you') out.push({ p, kind: 'question', pri: 0, title: t.title, text: t.questions.length ? `${plural(t.questions.length, 'domanda', 'domande')}: ${t.questions[0].text}` : 'Aspetta una tua risposta nel terminale', task: t.id, btn: 'Rispondi', color: 'amber' });
        else if (t.idleMin) out.push({ p, kind: 'idle', pri: 1, title: t.title, text: `Nessuna attività da ${t.idleMin} min: forse aspetta un permesso nel terminale`, task: t.id, btn: 'Terminale', act: 'terminal', color: 'red' });
        else if (t.st === 'stop') out.push({ p, kind: 'stop', pri: 2, title: t.title, text: t.state, task: t.id, btn: t.alive ? 'Vedi' : 'Riprendi', act: t.alive ? 'terminal' : 'resume', color: 'red' });
        else if (t.st === 'done') out.push({ p, kind: 'merge', pri: 1, title: t.title, text: `Pronta da unire · ${(p.sim[t.id] || {}).text || 'simulazione in corso'}`, task: t.id, btn: 'Unisci…', act: 'merge', color: 'green' });
        if (lastRun && !lastRun.ok && t.st !== 'merged') out.push({ p, kind: 'tests', pri: 1, title: t.title, text: `Test rossi ${ago(lastRun.at)}`, task: t.id, btn: 'Dettagli', color: 'red' });
      }
      for (const e of (p.env || []).filter(x => x.level === 'error')) out.push({ p, kind: 'env', pri: -1, title: `${e.short || e.title} in ${p.name}`, text: `${e.title}. ${e.text}`, btn: 'Sistema', color: 'red' });
      for (const d of p.drafts || []) {
        if (d.st === 'you') out.push({ p, kind: 'dquestion', pri: 0, title: dtitle(d), text: d.ideas.length && !d.questions.length ? `${plural(d.ideas.length, 'idea', 'idee')} da scegliere` : `${plural(d.questions.length, 'domanda', 'domande')} sulla specifica`, draft: d.id, btn: 'Rispondi', color: 'amber' });
        else if (d.st === 'ready') out.push({ p, kind: 'dready', pri: 1, title: dtitle(d), text: 'Specifica pronta: rileggila e falla diventare una task', draft: d.id, btn: 'Apri', color: 'green' });
        else if (d.st === 'stop') out.push({ p, kind: 'dstop', pri: 2, title: dtitle(d), text: 'La sessione di Claude si è chiusa', draft: d.id, btn: 'Riprendi', color: 'red' });
      }
    }
    // Un solo ordine per tutte le viste, uguale ai gruppi di «Da fare per te»: ambiente, domande, pronte, problemi.
    // Dentro il gruppo: urgenza, poi chi aspetta da più tempo.
    const rank = it => it.kind === 'env' ? 0 : ({ amber: 1, green: 2, red: 3 })[it.color] || 3;
    for (const it of out) it.since = waitingSince(it);
    return out.sort((a, b) => rank(a) - rank(b) || a.pri - b.pri || (a.since || Infinity) - (b.since || Infinity));
  }
  // Da quando aspetta: l'ultimo passaggio nello stato attuale, dalla cronologia.
  function waitingSince(it) {
    const x = it.task ? task(it.task) : draft(it.draft);
    if (!x) return null;
    if (it.kind === 'idle' && x.idleMin) return Date.now() - x.idleMin * 60000; // come «ferma da N min»
    const want = { question: 'waiting', dquestion: 'waiting', merge: 'done', dready: 'done', stop: 'stopped' }[it.kind];
    const ev = [...(x.events || [])].reverse().find(e => e.type === 'status' && (e.state === want || (want === 'done' && e.step === 'done')));
    return ev ? ev.at : x.updated || x.created || null;
  }
  function nextMove(items) {
    const it = items[0];
    if (!it) return `<div class="nextmove calm-nm"><div class="nmk">Prossima mossa</div><div class="nmt">Niente da fare per te</div><div class="muted small">Claude lavora da solo: quando servi, arriva una notifica.</div></div>`;
    const why = { question: 'Claude è fermo finché non rispondi', dquestion: 'La specifica non va avanti senza le tue risposte', merge: 'È pronta: unirla libera la strada alle altre', dready: 'Rileggila e falla diventare una task', stop: 'La sessione è ferma', idle: 'Forse aspetta un permesso nel terminale', tests: 'I test sono rossi', dstop: 'La sessione è ferma', env: 'Senza Maat le task non avanzano di fase' }[it.kind] || '';
    return `<div class="nextmove k-${it.color}" data-go-task="${it.task || ''}" data-go-draft="${it.draft || ''}" data-project="${esc(it.p.repo)}">
      <div class="nmk">Prossima mossa${items.length > 1 ? ` <span class="faint">· poi altre ${items.length - 1} · <a class="tlink" data-focus>una alla volta</a></span>` : ''}</div>
      <div class="nmt ell">${esc(it.title)}</div>
      <div class="small muted">${esc(why)}${it.since ? ` · da ${dur(Date.now() - it.since)}` : ''}</div>
      <button class="btn small ${it.color === 'amber' ? 'warn' : it.color === 'green' ? 'primary' : ''}" ${it.act ? `data-act="${it.act}" data-id="${it.task}"` : `data-open="1"`}>${esc(it.btn)} →</button></div>`;
  }
  const KIND_LABEL = { env: 'Ambiente', idle: 'Ferma?', question: 'Domanda', stop: 'Ferma', merge: 'Da unire', tests: 'Test', dquestion: 'Specifica', dready: 'Specifica', dstop: 'Specifica', choose: 'Da scegliere', superseded: 'Da scartare' };
  function inboxRow(it, showProject) {
    return `<div class="irow" data-go-task="${it.task || ''}" data-go-draft="${it.draft || ''}" data-project="${esc(it.p.repo)}">
      <span class="ikind k-${it.color}">${KIND_LABEL[it.kind]}</span>
      <div class="grow"><b>${esc(it.title)}</b>${showProject ? ` <span class="faint">· ${esc(it.p.name)}</span>` : ''}<div class="muted small ell">${esc(it.text)}</div></div>
      <button class="btn small ${it.color === 'amber' ? 'warn' : it.color === 'green' ? 'primary' : ''}" ${it.act ? `data-act="${it.act}" data-id="${it.task}"` : `data-open="1"`}>${esc(it.btn)}</button></div>`;
  }

  // ---------- barra laterale ----------
  function cfgNav() {
    const st = data.setup || {};
    const dot = st.needChoice ? 'amber' : st.ready ? 'green' : 'amber';
    return `<div class="nav ${view === 'welcome' ? 'sel' : ''}" data-nav="welcome"${tipAttr('Configurazione', st.needChoice ? 'Claude Code e Codex sono pronti: scegli quale usare di default.' : st.ready ? `Motore in uso: ${st.engineLabel}. Qui lo cambi e configuri l'altro.` : 'Manca qualcosa per cominciare: clic per configurare.')}>${ICON.gear}<span class="grow">Configurazione</span><span class="etag small">${esc(st.engineLabel || '')}</span><span class="cdot ${dot}"></span></div>`;
  }
  function side() {
    const inb = inboxItems().length;
    const ps = projects();
    let h = `<div class="nav ${selProject === '*' && view === 'home' ? 'sel' : ''}" data-nav="home">${ICON.home}<span class="grow">Tutti i progetti</span></div>
      <div class="nav ${view === 'inbox' ? 'sel' : ''}" data-nav="inbox"${tipAttr('Da fare per te', 'Domande di Claude, task ferme, specifiche pronte, unioni da fare: in tutti i progetti, in ordine di urgenza.')}>${ICON.inbox}<span class="grow">Da fare per te</span>${inb ? `<span class="badge amber">${inb}</span>` : ''}</div>
      <div class="nav ${view === 'tasks' ? 'sel' : ''}" data-tasks="${view === 'tasks' ? tasksFilter : 'active'}"${tipAttr('Task', 'Tutte le task di tutti i progetti, filtrabili per stato: al lavoro, aspettano te, da unire, ferme, unite.')}>${ICON.list}<span class="grow">Task</span></div>
      ${cfgNav()}
      <h2>PROGETTI</h2>`;
    h += ps.map(p => {
      const act = active(p), waiting = inboxItems(p.repo).length;
      const drafts = (p.drafts || []).filter(d => d.st !== 'task');
      return `<div class="proj"><div class="row ${p.repo === selProject ? 'sel' : ''}" data-project="${esc(p.repo)}"${tipAttr(p.name, `${act.length} task attive${waiting ? `, ${waiting} da fare per te` : ''}${p.percent != null ? `, completamento ${p.percent}%` : ''}`, p.repo)}>${ring(p.percent, 22, 3)}<span class="grow">${esc(p.name)}</span>${(p.env || []).some(x => x.level === 'error') ? `<span class="c-red"${tipAttr('Da sistemare', (p.env || []).filter(x => x.level === 'error').map(x => x.title).join(' · '))}>⚠</span>` : ''}${waiting ? `<span class="badge amber">${waiting}</span>` : `<span class="count">${act.length}</span>`}</div>` +
        act.map(t => `<div class="row task ${t.id === selTask && p.repo === selProject ? 'sel' : ''}" data-project="${esc(p.repo)}" data-task="${t.id}"${tipAttr(t.title, `${t.idleMin ? `Nessuna attività da ${t.idleMin} min` : STLABEL[ds(t)]} · ${PHASES[t.at]} · ${t.percent}%`)}><span class="dot s-${ds(t)}"></span><span class="grow">${esc(t.title.replace(/ · proposta \d+$/, ''))}</span>${altNum(p, t)}<span class="pct">${t.percent}%</span></div>`).join('') +
        drafts.map(d => `<div class="row task ${d.id === selDraft && p.repo === selProject ? 'sel' : ''}" data-project="${esc(p.repo)}" data-draft="${d.id}"${tipAttr(dtitle(d), `Specifica · ${DSTATE[d.st][0]}`)}><span class="dpen c-${DSTATE[d.st][1]}">${ICON.pen}</span><span class="grow">${esc(dtitle(d))}</span><button class="rtrash" data-act="draftDelete" data-id="${d.id}" aria-label="Elimina la bozza"${tipAttr('Elimina la bozza', 'Chiede conferma.')}>${ICON.trash}</button></div>`).join('') + '</div>';
    }).join('');
    h += `<button class="btn small add" data-act="addProject"${tipAttr('Aggiungi progetto', 'Scegli la cartella di un repository git. Le sue task compariranno qui.')}>+ Progetto</button>`;
    setHTML(document.getElementById('side'), h);
    // Raggiungibili con Tab e attivabili con Invio, come pulsanti.
    for (const el of document.querySelectorAll('#side .row, #side .nav')) { el.tabIndex = 0; el.setAttribute('role', 'button'); }
  }

  // ---------- intestazione ----------
  const TABS = [['overview', 'Panoramica', 'Lo stato del progetto in una pagina: chi lavora, chi aspetta te, cosa è pronto.'], ['specs', 'Specifiche', 'Le richieste in preparazione: scritte da te, con le domande e le idee di Claude.'], ['flow', 'Flusso', 'Ogni riga è una task, da sinistra a destra le sue fasi.'], ['merge', 'Unioni', 'In che ordine unire le task e cosa succederebbe, simulato prima di farlo.'], ['prev', 'Anteprime', 'Le app avviate dalle task, da vedere qui o nel browser.'], ['activity', 'Attività', 'Tutto quello che è successo, in ordine di tempo.']];
  // Invia / Ricevi: il ramo rispetto al remoto (conteggi all'ultimo aggiornamento da Git).
  function engTag() {
    const st = data.setup || {}; if (!st.engineLabel) return '';
    return `<span class="etag on click" data-nav="welcome"${tipAttr('Motore in uso', `Le specifiche e le task nuove partono con ${st.engineLabel}. Clic: Configurazione, dove lo cambi.`)}>${esc(st.engineLabel)}</span>`;
  }
  function syncBox(p) {
    const sy = p.sync; if (!sy || !sy.branch) return '';
    if (!sy.remote) return `<button class="btn ghost small sync" data-act="gitPush"${tipAttr('Nessun repository remoto', 'Il progetto non è collegato a GitHub, GitLab o simili. Clic: VS Code lo collega e pubblica il ramo.')}>☁ Collega…</button>`;
    const up = sy.upstream ? sy.ahead : null;
    return `<span class="sync"><button class="btn ghost small" data-act="gitPull"${tipAttr('Ricevi (pull)', `Porta qui i commit nuovi di ${sy.upstream || sy.remote}. Solo avanzamento semplice: se servirebbe fondere, Git si ferma e lo dice.`)}>↓ Ricevi${sy.behind ? ` <span class="badge">${sy.behind}</span>` : ''}</button><button class="btn ghost small" data-act="gitPush"${tipAttr('Invia (push)', sy.upstream ? `Invia a ${sy.upstream} i commit di ${sy.branch} non ancora inviati. Chiede conferma.` : `Il ramo ${sy.branch} non è ancora su ${sy.remote}: lo pubblica. Chiede conferma.`)}>↑ Invia${up ? ` <span class="badge">${up}</span>` : up === null ? ' <span class="badge">nuovo</span>' : ''}</button></span>`;
  }
  function header() {
    const p = proj();
    let h;
    if (!p) {
      h = `<div class="top"><h1>${view === 'welcome' ? 'Configurazione' : view === 'inbox' ? 'Da fare per te' : view === 'focus' ? 'Una alla volta' : view === 'tasks' ? 'Task' : 'Tutti i progetti'}</h1><span class="sub">${view === 'welcome' ? 'Claude Code o Codex: ne basta uno, i passi li faccio io' : view === 'tasks' ? 'In tutti i progetti · clic su una task per aprirla' : view === 'focus' ? 'Le cose che aspettano te, in ordine: rispondi, unisci, poi passa alla prossima' : view === 'inbox' ? 'In ordine di urgenza, in tutti i progetti' : plural(projects().length, 'progetto', 'progetti')}</span><span id="busy">${data.busy ? `<span class="busy"><span class="spin"></span>${esc(data.busy)}</span>` : ''}</span><div class="spacer"></div>
        <button class="btn ghost" data-report${tipAttr('Resoconto', 'Cosa è stato unito oggi, cosa è fatto, al lavoro o in attesa, in un documento markdown da copiare.')}>≡ Resoconto</button><button class="btn ghost srch" data-palette${tipAttr('Cerca e comanda', 'Vai a una task, una specifica o un progetto, o lancia un comando. Premi ? per tutti i tasti rapidi.', 'Ctrl+K oppure /')}>⌕ Cerca <kbd>Ctrl K</kbd></button>${projects().length ? `<button class="btn primary" data-act="newSpec"${tipAttr('Nuova specifica', 'Scrivi cosa vuoi, con l\'aiuto della guida. Poi scegli: domande di Claude, brainstorming, o task subito.', 'Ctrl+Invio per avviare')}>+ Nuova specifica</button>` : ''}</div>`;
    } else {
      const nd = (p.drafts || []).filter(d => d.st !== 'task').length, ny = inboxItems(p.repo).length;
      h = `<div class="top has2"><h1>${esc(p.name)}</h1><span class="sub mono"${tipAttr('Cartella e ramo principale', '', p.repo)}>${esc(p.base)}</span>
        ${p.percent != null ? `<span class="ptot"${tipAttr('Completamento del progetto', 'Media delle task registrate: le fasi pesano 15 piano, 45 codice e test, 20 revisione, 15 prova reale, 5 registro. Unite e fatte contano 100.')}>${bar(p.percent)}<b>${p.percent}%</b></span>` : ''}
        <span id="busy">${data.busy ? `<span class="busy"><span class="spin"></span>${esc(data.busy)}</span>` : ''}</span><div class="spacer"></div>
        ${engTag()}${syncBox(p)}<button class="btn ghost" data-report${tipAttr('Resoconto', 'Cosa è stato unito oggi, cosa è fatto, al lavoro o in attesa, in un documento markdown da copiare.')}>≡ Resoconto</button><button class="btn ghost srch" data-palette${tipAttr('Cerca e comanda', 'Vai a una task, una specifica o un progetto, o lancia un comando. Premi ? per tutti i tasti rapidi.', 'Ctrl+K oppure /')}>⌕ Cerca <kbd>Ctrl K</kbd></button><button class="btn primary" data-act="newSpec"${tipAttr('Nuova specifica', 'Scrivi cosa vuoi, con l\'aiuto della guida. Poi scegli: domande di Claude, brainstorming, o task subito.', 'Ctrl+Invio per avviare')}>+ Nuova specifica</button></div>
        <div class="top2"><div class="tabs" id="tabs">${TABS.map(([v, l, tip]) => `<button data-v="${v}" class="${view === v || (v === 'specs' && (view === 'studio' || view === 'draft')) ? 'on' : ''}"${tipAttr(l, tip)}>${l}${v === 'specs' && nd ? ` <span class="badge">${nd}</span>` : ''}${v === 'overview' && ny ? ` <span class="badge amber">${ny}</span>` : ''}</button>`).join('')}</div></div>`;
    }
    setHTML(document.getElementById('head'), h);
  }

  // ---------- Tutti i progetti ----------
  function homeView() {
    const ps = projects();
    if (!ps.length) return `<div class="empty"><h2>Benvenuto in Maat Studio</h2>Maat Studio segue le task di Claude Code in uno o più repository git: ogni task lavora in un worktree suo, con <span class="mono">/maat:change</span>, e qui vedi a che punto è, cosa aspetta da te e in che ordine unire.<br><button class="btn primary" data-act="addProject">+ Aggiungi un progetto</button></div>`;
    const all = ps.flatMap(p => p.tasks), act = all.filter(t => t.st !== 'merged');
    const by = s => act.filter(t => t.st === s).length;
    const pct = act.length ? Math.round(act.reduce((n, t) => n + t.percent, 0) / act.length) : null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const mergedToday = all.filter(t => t.mergedAt && t.mergedAt >= today.getTime()).length;
    const inbox = inboxItems();
    const events = ps.flatMap(p => (p.events || []).map(e => ({ ...e, p }))).sort((a, b) => b.at - a.at).slice(0, 14);
    return `${awayBanner(ps)}<div class="hero">${ring(pct, 84, 8)}<div class="hstats">
        ${tile('active', act.length, '', 'task attive')}${tile('run', act.filter(t => tasksMatch(t, 'run')).length, 'c-blue', 'al lavoro')}
        <div class="hlink" data-nav="inbox"${tipAttr('Da fare per te', 'Domande, sessioni ferme, test rossi, unioni e specifiche pronte. Clic per la lista.')}><b class="c-amber">${inbox.length}</b><span>da fare per te</span></div>${tile('done', nMatch(act, 'done'), 'c-green', 'pronte da unire')}
        ${tile('today', mergedToday, '', 'unite oggi')}</div>${nextMove(inbox)}</div>
      <div class="cols2 home2"><div class="stack">${nowPanel(ps)}<div class="panel"><h4>Da fare per te${inbox.length ? ` · ${inbox.length}` : ''}</h4>${inbox.length ? inbox.slice(0, 6).map(it => inboxRow(it, true)).join('') + (inbox.length > 6 ? `<button class="btn small" data-nav="inbox">Tutte (${inbox.length})</button>` : '') : '<div class="calm">Niente da fare: Claude non aspetta nessuna risposta.</div>'}</div></div>
        <div class="panel scrolly"><h4>Attività recente</h4>${events.length ? timeline(events, true) : '<div class="muted">Ancora nulla.</div>'}</div></div>
      ${dayChart(ps.flatMap(p => (p.events || []).map(e => ({ ...e, project: p.repo }))), { quiet: true, names: Object.fromEntries(ps.map(p => [p.repo, p.name])) })}
      <h3 class="sect">Progetti</h3><div class="pgrid">${ps.map(projectCard).join('')}</div>`;
  }
  // «Adesso»: cosa fa in questo momento ogni sessione di Claude, in tutti i progetti.
  function nowPanel(ps) {
    const rows = [];
    for (const p of ps) {
      for (const t of p.tasks) if ((t.st === 'run' || t.idleMin) && t.alive) rows.push({ p, t, L: t.live, title: t.title, sub: PHASES[t.at], go: `data-go-task="${t.id}"` });
      for (const d of p.drafts || []) if (d.st === 'run') rows.push({ p, L: d.live, title: dtitle(d), sub: 'Specifica', go: `data-go-draft="${d.id}"` });
    }
    const totTok = ps.reduce((n, p) => n + p.tasks.reduce((m, t) => m + (t.live ? t.live.tokens.total : 0), 0) + (p.drafts || []).reduce((m, d) => m + (d.live ? d.live.tokens.total : 0), 0), 0);
    if (!rows.length) return `<div class="panel now"><h4>Adesso</h4><div class="calm">Nessuna sessione di Claude al lavoro.</div></div>`;
    return `<div class="panel now"><h4>Adesso · ${plural(rows.length, 'sessione aperta', 'sessioni aperte')}${totTok ? ` <span class="faint notr"${tipAttr('Token', 'Somma delle sessioni delle task e delle specifiche, letta dai trascritti locali.')}>· ${fmtTok(totTok)} token</span>` : ''}</h4>
      ${rows.map(r => `<div class="nrow ${r.t && r.t.idleMin ? 'idle' : ''}" ${r.go} data-project="${esc(r.p.repo)}">
        <span class="pulse ${r.L && Date.now() - r.L.lastAt < 90000 ? 'on' : ''} ${r.t && r.t.idleMin ? 'red' : ''}"></span>
        <div class="grow"><div class="nh"><b class="ell">${esc(r.title)}</b><span class="faint small">· ${esc(r.p.name)} · ${esc(r.sub)}</span>${r.t ? `<span class="grow"></span>${bar(r.t.percent, 'sm')}<span class="pct">${r.t.percent}%</span>` : ''}</div>
          <div class="nl small ell">${r.t && r.t.idleMin ? `<span class="c-red">⚠ Nessuna attività da ${r.t.idleMin} min: guarda il terminale</span>` : r.L ? `${liveLine(r.L)} <span class="faint">· ${agoS(r.L.lastAt)}</span>${r.L.contextPct >= 85 ? ` <span class="c-amber"${tipAttr('Contesto quasi pieno', `${r.L.contextPct}% della finestra. Claude Code sta per compattare la conversazione e può perdere dettagli del piano.`)}>· contesto ${r.L.contextPct}%</span>` : ''}` : `<span class="muted">${esc(r.t ? (r.t.now || r.t.state) : 'Claude legge e prepara')}</span>`}</div></div></div>`).join('')}</div>`;
  }
  function projectCard(p) {
    const act = active(p), by = s => act.filter(t => t.st === s).length;
    const you = inboxItems(p.repo).filter(x => x.color === 'amber').length;
    const running = act.filter(t => t.st === 'run').slice(0, 3);
    return `<div class="pcard" data-project="${esc(p.repo)}" data-nav-to="overview">
      <div class="ph">${ring(p.percent, 50, 5)}<div class="grow"><b>${esc(p.name)}</b><div class="muted small mono ell">${esc(p.base)} · ${esc(p.repo)}</div></div>${you ? `<span class="badge amber"${tipAttr('Aspettano te', 'Domande o specifiche che aspettano una tua risposta.')}>${you}</span>` : ''}</div>
      <div class="chips"><span class="chip"><b>${act.length}</b> attive</span><span class="chip"><span class="dot s-run"></span><b>${nMatch(act, 'run')}</b> al lavoro</span><span class="chip"><span class="dot s-done"></span><b>${nMatch(act, 'done')}</b> da unire</span>${(p.drafts || []).filter(d => d.st !== 'task').length ? `<span class="chip">${ICON.pen}<b>${(p.drafts || []).filter(d => d.st !== 'task').length}</b> specifiche</span>` : ''}</div>
      ${running.map(t => `<div class="mini"><span class="dot s-${t.idleMin ? 'stop' : 'run'}"></span><span class="grow ell">${esc(t.title)}</span><span class="muted small">${esc(PHASES[t.at])}</span>${bar(t.percent, 'sm')}</div>`).join('') || `<div class="muted small" style="margin-top:8px">${act.length ? 'Nessuna task al lavoro adesso.' : 'Nessuna task: crea una specifica.'}</div>`}
    </div>`;
  }
  // «Una alla volta»: le cose che aspettano te, una per schermata, con quello che serve per sbrigarle lì.
  let focusI = 0, focusDone = 0;
  function focusView() {
    const items = inboxItems();
    if (!items.length) return `<div class="empty focus-end"><h2>${focusDone ? `Fatto: ${plural(focusDone, 'cosa sbrigata', 'cose sbrigate')}` : 'Niente che aspetti te'}</h2>Claude lavora da solo. Quando avrà bisogno di te arriva una notifica, e la trovi qui.<br><br><button class="btn primary" data-nav="home">Torna alla home</button></div>`;
    focusI = Math.max(0, Math.min(focusI, items.length - 1));
    const it = items[focusI];
    const dots = `<div class="fdots">${items.map((x, n) => `<span class="fd k-${x.color} ${n === focusI ? 'on' : ''}" data-focus-go="${n}"${tipAttr(x.title, KIND_LABEL[x.kind])}></span>`).join('')}</div>`;
    let body = '';
    const t = it.task ? task(it.task) : null, d = it.draft ? draft(it.draft) : null;
    if (it.kind === 'question' && t) body = answerForm('task', t);
    else if (it.kind === 'dquestion' && d) body = answerForm('draft', d);
    else if (it.kind === 'dready' && d) body = `<div class="md small-md fspec">${MD.render(d.spec || '')}</div><div class="btnrow" style="margin-top:12px"><button class="btn primary" data-act="draftToTask" data-id="${d.id}">Crea worktree e avvia /maat:change →</button><button class="btn" data-act="draftMore" data-id="${d.id}">Chiedi una modifica…</button></div>`;
    else if (it.kind === 'choose' && t) body = altsBox(it.p, t, true);
    else if (it.kind === 'merge' && t) {
      const sim = (it.p.sim || {})[t.id] || {}, last = (t.testRuns || []).slice(-1)[0];
      body = `<ul class="fcheck"><li class="${sim.kind === 'ok' ? 'ok' : sim.kind === 'ko' ? 'ko' : ''}">Simulazione su ${esc(t.base)}: ${esc(sim.text || 'in corso')}</li>
        <li class="${last ? (last.ok ? 'ok' : 'ko') : ''}">${last ? `Test ${last.ok ? 'verdi' : 'rossi'}${last.passed != null ? ` · ${last.passed} passati` : ''} · ${ago(last.at)}` : 'Test non ancora eseguiti dal pannello'}</li>
        <li>${plural(t.files.filter(f => !f.planned).length, 'file', 'file')} · <span class="c-green">+${t.adds || 0}</span> <span class="c-red">−${t.dels || 0}</span>${(t.outOfPlan || []).length ? ` · <span class="c-amber">${t.outOfPlan.length} fuori dal piano: ${t.outOfPlan.map(esc).join(', ')}</span>` : ''}</li></ul>
        ${t.summary ? `<div class="md small-md">${MD.render(t.summary)}</div>` : ''}
        <div class="btnrow" style="margin-top:12px"><button class="btn primary" data-act="merge" data-id="${t.id}">Unisci…</button><button class="btn" data-act="diff" data-id="${t.id}">Differenze</button></div>`;
    } else body = `<div class="muted" style="margin-bottom:12px">${esc(it.text)}</div><div class="btnrow"><button class="btn primary" ${it.act ? `data-act="${it.act}" data-id="${it.task}"` : `data-focus-open`}>${esc(it.btn)}</button></div>`;
    return `<div class="focus">${dots}
      <div class="fhead"><span class="ikind k-${it.color}">${KIND_LABEL[it.kind]}</span><div class="grow"><h2>${esc(it.title)}</h2><div class="faint small">${esc(it.p.name)}${it.since ? ` · aspetta da ${dur(Date.now() - it.since)}` : ''}</div></div><span class="faint">${focusI + 1} di ${items.length}</span></div>
      <div class="fbody">${body}</div>
      <div class="fnav"><button class="btn small" data-focus-step="-1" ${focusI ? '' : 'disabled'}>← Precedente</button><span class="grow"></span><span class="faint small">← → per spostarti · Esc per uscire</span><button class="btn small" data-focus-step="1" ${focusI < items.length - 1 ? '' : 'disabled'}>Salta →</button></div></div>`;
  }
  function openFocus() { focusI = 0; focusDone = 0; selProject = '*'; view = 'focus'; render(); }
  // Numero della home che apre la lista delle task con quel filtro.
  function tile(f, n, cls, label) {
    return `<div class="hlink" data-tasks="${f}"${tipAttr(label[0].toUpperCase() + label.slice(1), 'Clic per la lista, in tutti i progetti.')}><b class="${cls}">${n}</b><span>${label}</span></div>`;
  }
  const TFILTERS = [['active', 'Attive'], ['run', 'Al lavoro'], ['you', 'Aspettano te'], ['done', 'Da unire'], ['choose', 'Proposte da scegliere'], ['stuck', 'Ferme o in attesa'], ['today', 'Unite oggi'], ['merged', 'Unite']];
  // Conteggi unici, usati da tutte le viste: «al lavoro» esclude le sessioni ferme, «da unire» esclude le proposte.
  const nMatch = (tasks, f) => tasks.filter(t => tasksMatch(t, f)).length;
  function tasksMatch(t, f) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (f === 'active') return t.st !== 'merged';
    if (f === 'run') return t.st === 'run' && !t.idleMin;
    if (f === 'done') return t.st === 'done' && !t.altState;
    if (f === 'choose') return t.altState === 'choose';
    if (f === 'stuck') return t.st === 'stop' || t.st === 'block' || (t.st === 'run' && !!t.idleMin);
    if (f === 'today') return t.st === 'merged' && t.mergedAt >= today.getTime();
    return t.st === f;
  }
  function tasksView() {
    const ps = projects(), many = ps.length > 1;
    const all = ps.flatMap(p => p.tasks.map(t => ({ t, p })));
    const n = f => all.filter(x => tasksMatch(x.t, f)).length;
    const rank = { you: 0, stop: 1, run: 2, block: 3, done: 4, merged: 5 };
    const list = all.filter(x => tasksMatch(x.t, tasksFilter))
      .sort((a, b) => tasksFilter === 'today' || tasksFilter === 'merged' ? (b.t.mergedAt || 0) - (a.t.mergedAt || 0) : (rank[a.t.st] - rank[b.t.st]) || (b.t.percent - a.t.percent));
    const chips = `<div class="chips">${TFILTERS.filter(([k]) => k !== 'choose' || n(k) || tasksFilter === k).map(([k, l]) => `<button class="chip btnchip ${tasksFilter === k ? 'on' : ''}" data-tasks="${k}">${l} <span class="faint">${n(k)}</span></button>`).join('')}</div>`;
    const row = ({ t, p }) => {
      const st = ds(t);
      const w = t.st === 'block' && t.waitingFor && task(t.waitingFor);
      const what = t.st === 'merged' ? `unita ${ago(t.mergedAt)}` : t.idleMin && t.st === 'run' ? `ferma da ${t.idleMin} min` : w ? `aspetta «${w.title}»` : STLABEL[ds(t)];
      return `<div class="trow click" data-task="${t.id}" data-project="${esc(p.repo)}"><span class="dot s-${st}"></span><span class="grow ell"><b>${esc(t.title)}</b>${many ? ` <span class="faint small">· ${esc(p.name)}</span>` : ''}</span><span class="muted small tst ell" title="${esc(what)}">${esc(what)}</span><span class="muted small tph">${t.st === 'merged' ? '' : esc(PHASES[t.at])}</span>${bar(t.percent, 'sm')}<span class="pct">${t.percent}%</span></div>`;
    };
    return `${chips}<div class="panel" style="margin-top:12px">${list.length ? list.map(row).join('') : `<div class="muted">Nessuna task ${esc((TFILTERS.find(x => x[0] === tasksFilter) || [, ''])[1].toLowerCase())}.</div>`}</div>`;
  }
  function inboxView() {
    const items = inboxItems();
    if (!items.length) return `<div class="empty"><h2>Tutto a posto</h2>Nessuna domanda, nessuna task ferma, niente da unire. Quando Claude avrà bisogno di te, comparirà qui e in una notifica di VS Code.</div>`;
    const stopped = items.filter(x => (x.kind === 'stop' && x.act === 'resume') || x.kind === 'dstop').length;
    const resume = stopped > 1 ? `<div class="info" style="margin-top:14px;display:flex;align-items:center;gap:10px"><span class="grow">${stopped} sessioni di Claude sono chiuse (per esempio dopo un riavvio di VS Code).</span><button class="btn small primary" data-resume-all${tipAttr('Riprendi tutte', 'Riapre ogni sessione chiusa nel suo terminale, con la conversazione di prima.')}>▶ Riprendi tutte</button></div>` : '';
    const groups = [['Da sistemare prima', items.filter(x => x.kind === 'env')], ['Domande per te', items.filter(x => x.color === 'amber')], ['Pronte', items.filter(x => x.color === 'green')], ['Ferme o con problemi', items.filter(x => x.color === 'red' && x.kind !== 'env')]];
    const start = `<div class="focus-cta"><div class="grow"><b>${plural(items.length, 'cosa aspetta', 'cose aspettano')} te.</b> <span class="muted">Sbrigale una alla volta, senza cambiare schermata.</span></div><button class="btn primary" data-focus>▶ Una alla volta <kbd>Spazio</kbd></button></div>`;
    return start + resume + groups.filter(g => g[1].length).map(([h, l]) => `<div class="panel" style="margin-top:14px"><h4>${h} · ${l.length}</h4>${l.map(it => inboxRow(it, true)).join('')}</div>`).join('');
  }

  // ---------- Panoramica di un progetto ----------
  function overviewView(p) {
    const act = active(p), by = s => act.filter(t => t.st === s);
    const inbox = inboxItems(p.repo); // stesso conteggio della barra laterale e della home
    const working = act.filter(t => tasksMatch(t, 'run'));
    const recent = p.tasks.filter(t => t.st === 'merged').sort((a, b) => (b.mergedAt || 0) - (a.mergedAt || 0)).slice(0, 5);
    const drafts = (p.drafts || []).filter(d => d.st !== 'task');
    if (!act.length && !drafts.length && !recent.length) return envPanel(p) + emptyProject(p);
    return `${envPanel(p)}<div class="hero">${ring(p.percent, 84, 8)}<div class="hstats">
        <div><b>${act.length}</b><span>task attive</span></div><div><b class="c-blue">${working.length}</b><span>al lavoro</span></div>
        <div><b class="c-amber">${inbox.length}</b><span>da fare per te</span></div><div><b class="c-green">${nMatch(act, 'done')}</b><span>pronte da unire</span></div>
        <div><b>${p.links.filter(l => l.kind === 'overlap').length}</b><span${tipAttr('Sovrapposizioni', 'Coppie di task che toccano gli stessi file.')}>sovrapposizioni</span></div>
        <div><b>${p.tasks.reduce((n, t) => n + (t.adds || 0), 0)}<small class="c-green"> +</small> ${p.tasks.reduce((n, t) => n + (t.dels || 0), 0)}<small class="c-red"> −</small></b><span>righe cambiate</span></div></div>${nextMove(inbox)}</div>
      ${inbox.length ? `<div class="panel" style="margin-top:14px"><h4>Ti aspettano · ${inbox.length}</h4>${inbox.map(it => inboxRow(it, false)).join('')}</div>` : ''}
      <div class="cols2">
        <div class="panel"><h4>Al lavoro adesso</h4>${working.length ? working.map(workCard).join('') : '<div class="muted">Nessuna task al lavoro.</div>'}</div>
        <div class="panel"><h4>Tutte le task</h4>${act.length ? act.map(t => `<div class="mini click" data-task="${t.id}" data-project="${esc(p.repo)}"><span class="dot s-${t.st}"></span><span class="grow ell">${esc(t.title)}</span><span class="muted small">${esc(PHASES[t.at])}</span>${bar(t.percent, 'sm')}<span class="pct">${t.percent}%</span></div>`).join('') : '<div class="muted">Nessuna task attiva.</div>'}
          ${recent.length ? `<h4 style="margin-top:16px">Unite di recente</h4>${recent.map(t => `<div class="mini"><span class="dot s-merged"></span><span class="grow ell">${esc(t.title)}</span><span class="muted small">${ago(t.mergedAt)}</span></div>`).join('')}` : ''}</div>
      </div>
      ${drafts.length ? `<div class="panel" style="margin-top:14px"><h4>Specifiche in preparazione</h4><div class="dgrid">${drafts.map(draftCard).join('')}</div></div>` : ''}
      <div class="panel" style="margin-top:14px"><h4>Attività recente</h4>${(p.events || []).length ? timeline([...p.events].reverse().slice(0, 12).map(e => ({ ...e, p })), false) : '<div class="muted">Ancora nulla.</div>'}</div>`;
  }
  function workCard(t) {
    const done = t.todo.filter(x => x.done).length;
    return `<div class="work" data-task="${t.id}" data-project="${esc(projOfTask(t.id).repo)}">
      <div class="wh"><span class="pulse ${t.live && Date.now() - t.live.lastAt < 90000 ? 'on' : ''} ${t.idleMin ? 'red' : ''}"></span><b class="grow ell">${esc(t.title)}</b><span class="pct">${t.percent}%</span></div>
      ${bar(t.percent)}
      <div class="small" style="margin-top:6px"><span class="c-blue">${esc(PHASES[t.at])}</span> · ${esc(t.now || t.state)}</div>
      ${t.idleMin ? `<div class="small c-red" style="margin-top:4px">⚠ Nessuna attività da ${t.idleMin} min: guarda il terminale</div>` : t.live ? `<div class="small muted ell" style="margin-top:4px">${liveLine(t.live)} <span class="faint">· ${agoS(t.live.lastAt)}</span></div>` : ''}
      ${t.todo.length ? `<div class="muted small" style="margin-top:4px">${done} di ${t.todo.length} punti del piano fatti${t.todo.find(x => !x.done) ? ` · prossimo: ${esc(t.todo.find(x => !x.done).text)}` : ''}</div>` : ''}</div>`;
  }
  // «Prima di cominciare»: cosa manca nell'ambiente, con il comando per sistemarlo.
  function envPanel(p) {
    const list = p.env || [];
    if (!list.length) return '';
    const err = list.some(x => x.level === 'error');
    return `<div class="panel env ${err ? 'err' : ''}"><div class="envh"><h4>${err ? 'Prima di cominciare' : 'Da sistemare'}</h4>${list.some(x => x.setup) ? `<button class="btn small primary" data-act="setup"${tipAttr('Configura automaticamente', 'In ordine, saltando quello che c\'è già: installa Claude Code, apre l\'accesso nel browser e aspetta che tu finisca, installa Maat per te (vale in tutti i progetti, nessun file del progetto cambia).')}>✦ Configura automaticamente</button>` : ''}<button class="btn small" data-act="envRecheck"${tipAttr('Ricontrolla', 'Rilegge i plugin di Claude Code e la versione di git.')}>↻ Ricontrolla</button></div>
      ${list.map(e => `<div class="envi ${e.level}"><span class="envk">${e.level === 'error' ? '✕' : '!'}</span><div class="grow"><b>${esc(e.title)}</b><div class="muted small">${esc(e.text)}</div>
        ${e.fix ? `<div class="small" style="margin-top:4px">${esc(e.fix)}</div>` : ''}
        ${(e.copy || []).map(c => `<div class="cmdrow"><code class="mono">${esc(c)}</code><button class="btn small" data-copy="${esc(c)}">Copia</button></div>`).join('')}
        ${e.copy && e.copy.length > 1 ? `<button class="btn small" data-copy="${esc(e.copy.join('\n'))}" style="margin-top:4px">Copia tutti</button>` : ''}
        ${e.team ? `<details class="small envteam"><summary>Per il team: installalo nel progetto</summary><div class="muted">Scrive in .claude/settings.json, da committare: lo trova chiunque cloni il progetto.</div>${e.team.map(c => `<div class="cmdrow"><code class="mono">${esc(c)}</code><button class="btn small" data-copy="${esc(c)}">Copia</button></div>`).join('')}</details>` : ''}
        ${e.action ? `<button class="btn small primary" data-act="${e.action}" style="margin-top:6px">${e.action === 'setTestCommand' ? 'Scegli il comando…' : 'Imposta…'}</button>` : ''}</div></div>`).join('')}</div>`;
  }
  function emptyProject(p) {
    return `<div class="empty"><h2>Nessuna task in ${esc(p.name)}</h2>Comincia da una specifica: scrivi cosa vuoi, anche in una riga. Maat Studio:<ol>
      <li>ti guida a scriverla bene, e ti dice cosa manca;</li><li>se vuoi, fa preparare a Claude le domande o delle idee, e scrivere la specifica completa;</li>
      <li>crea un ramo e un worktree solo per la task, e avvia Claude con <span class="mono">/maat:change</span>;</li><li>ti mostra qui a che punto è, e cosa aspetta da te.</li></ol><br>
      <button class="btn primary" data-act="newSpec">+ Nuova specifica</button></div>`;
  }

  // ---------- cronologia ----------
  const EV_ICON = { status: '●', created: '+', started: '▶', merged: '⑃', removed: '✕', answer: '↩', tests: '⚗', spec: '✎' };
  const STEP_LABEL = { plan: 'Piano', code: 'Codice e test', review: 'Revisione', try: 'Prova reale', done: 'Fatta', read: 'Lettura', ideas: 'Idee', questions: 'Domande', write: 'Stesura' };
  const STATE_LABEL = { running: 'in corso', waiting: 'aspetta te', stopped: 'ferma', done: 'fatto' };
  function evText(e) {
    if (e.type === 'status' && (e.step === 'done' || e.state === 'done')) return e.note || (e.draft ? 'Specifica pronta' : 'Fatta: pronta da unire');
    if (e.type === 'status') return `${STEP_LABEL[e.step] || e.step} · ${STATE_LABEL[e.state] || e.state}${e.note ? ` — ${e.note}` : ''}`;
    return e.text || e.type;
  }
  function evClass(e) {
    if (e.type === 'status') return { running: 'blue', waiting: 'amber', stopped: 'red', done: 'green' }[e.state] || 'faint';
    if (e.type === 'tests') return e.ok ? 'green' : 'red';
    return { merged: 'green', removed: 'faint', answer: 'amber', created: 'blue', started: 'blue', spec: 'violet' }[e.type] || 'faint';
  }
  function timeline(events, showProject) {
    let lastDay = '';
    return `<ul class="tl">${events.map(e => {
      const day = new Date(e.at).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
      const head = day !== lastDay ? `<li class="day">${esc(day.charAt(0).toUpperCase() + day.slice(1))}</li>` : ''; lastDay = day;
      const link = e.task ? `data-task="${e.task}"` : e.draft ? `data-draft="${e.draft}"` : '';
      return `${head}<li class="ev c-${evClass(e)}" ${link} ${e.p ? `data-project="${esc(e.p.repo)}"` : ''}><span class="et">${new Date(e.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</span><span class="ei">${EV_ICON[e.type] || '·'}</span><div class="grow"><b>${esc(e.title || '')}</b>${showProject && e.p ? ` <span class="faint small">· ${esc(e.p.name)}</span>` : ''}<div class="muted small">${esc(evText(e))}</div></div></li>`;
    }).join('')}</ul>`;
  }
  // ---------- La giornata: dove è andato il tempo, task per task ----------
  function dayChart(events, opts) {
    const o = opts || {};
    const D = DAY.lanes(events, { now: Date.now() });
    if (!D.lanes.length) return o.quiet ? '' : `<div class="panel day"><h4>La giornata</h4><div class="muted">Oggi non è ancora successo nulla. Qui vedrai, task per task, quando Claude ha lavorato e quando ha aspettato te.</div></div>`;
    const span = D.to - D.from, x = t => ((t - D.from) / span * 100).toFixed(2);
    const hm = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const KL = { work: 'Claude lavora', you: 'Aspetta te', stop: 'Ferma' };
    const T = D.totals, W = D.longestWait;
    const sum = `<div class="dsum">
      <span${tipAttr('Lavoro di Claude', 'Somma, su tutte le task di oggi, del tempo in cui Claude lavorava (piano, codice, revisione, prova).')}><i class="sw k-work"></i><b>${DAY.dur(T.work)}</b> di lavoro${D.lanes.filter(l => l.totals.work).length > 1 ? ` <span class="faint">su ${D.lanes.filter(l => l.totals.work).length} task in parallelo</span>` : ''}</span>
      <span${tipAttr('Attesa per te', 'Tempo in cui una task era ferma su una tua risposta. È spesso il collo di bottiglia: rispondere prima accorcia la giornata più di qualunque modello.')}><i class="sw k-you"></i><b>${DAY.dur(T.you)}</b> ad aspettare te</span>
      ${T.stop ? `<span${tipAttr('Ferma', 'Tempo in cui una task era ferma per un problema.')}><i class="sw k-stop"></i><b>${DAY.dur(T.stop)}</b> ferme</span>` : ''}
      ${W && W.ms >= 5 * 60000 ? `<span class="faint">attesa più lunga: <a class="tlink" ${W.task ? `data-task="${W.task}"` : `data-draft="${W.draft}"`}>${esc(W.title)}</a>, ${DAY.dur(W.ms)}${W.open ? ' e continua' : ''}</span>` : ''}
    </div>`;
    const axis = `<div class="drow axis"><div></div><div class="dtrack">${DAY.ticks(D.from, D.to).filter(t => (D.to - t) / span > 0.07).map(t => `<span class="tick" style="left:${x(t)}%">${hm(t)}</span>`).join('')}<span class="tick now" style="left:100%">adesso</span></div><div class="dtot faint small"${tipAttr('Per task', 'Tempo di lavoro di Claude · tempo in cui ha aspettato te (in giallo).')}>lavoro · <span class="c-amber">attesa</span></div></div>`;
    const rows = D.lanes.map(L => {
      const segs = L.segs.map(s => `<span class="dseg k-${s.kind} st-${esc(s.step)}" style="left:${x(s.from)}%;width:${Math.max(0.4, x(s.to) - x(s.from))}%"${tipAttr(`${KL[s.kind]} · ${DAY.STEP_LABEL[s.step] || s.step || ''}`, `${hm(s.from)}–${hm(s.to)} · ${DAY.dur(s.to - s.from)}${s.note ? ` · ${s.note}` : ''}`)}></span>`).join('');
      const MK = { green: ['●', 'Test verdi'], red: ['●', 'Test rossi'], done: ['✓', 'Fatta'], merged: ['◆', 'Unita'], removed: ['×', 'Tolta'] };
      const marks = L.marks.map(m => `<span class="mk ${m.kind}" style="left:${x(m.at)}%"${tipAttr(MK[m.kind][1], hm(m.at))}>${MK[m.kind][0]}</span>`).join('');
      const link = L.task ? `data-task="${L.task}"` : `data-draft="${L.draft}"`;
      const pn = L.project && o.names ? o.names[L.project] : '';
      return `<div class="drow"><a class="dname" ${link}${L.project ? ` data-project="${esc(L.project)}"` : ''} title="${esc(L.title)}${pn ? ` · ${esc(pn)}` : ''}">${L.draft ? '✎ ' : ''}${esc(L.title)}${pn ? ` <span class="faint small">· ${esc(pn)}</span>` : ''}</a><div class="dtrack">${segs}${marks}</div><div class="dtot faint small">${[L.totals.work >= 60000 ? DAY.dur(L.totals.work) : '', L.totals.you >= 60000 ? `<span class="c-amber">${DAY.dur(L.totals.you)}</span>` : ''].filter(Boolean).join(' · ')}</div></div>`;
    }).join('');
    const legend = `<div class="dlegend faint small"><span><i class="sw k-work st-plan"></i>piano</span><span><i class="sw k-work st-code"></i>codice</span><span><i class="sw k-work st-review"></i>revisione e prova</span><span><i class="sw k-you"></i>aspetta te</span><span><i class="sw k-stop"></i>ferma</span><span>● test · ✓ fatta · ◆ unita</span></div>`;
    return `<div class="panel day"><h4>La giornata <span class="qi"${tipAttr('La giornata', 'Una riga per task o specifica toccata oggi. Le barre mostrano quando Claude lavorava e quando aspettava te. Passa sopra una barra per i dettagli, clicca un nome per aprirlo.')}>?</span></h4>${sum}<div class="dchart">${axis}${rows}</div>${legend}</div>`;
  }
  function activityView(p) {
    const F = [['all', 'Tutto'], ['status', 'Fasi'], ['answer', 'Risposte'], ['tests', 'Test'], ['merged', 'Unioni'], ['spec', 'Specifiche']];
    const ev = [...(p.events || [])].reverse().filter(e => actFilter === 'all' || e.type === actFilter || (actFilter === 'merged' && (e.type === 'removed' || e.type === 'created' || e.type === 'started')));
    return `${dayChart(p.events || [])}<div class="chips" style="margin-top:12px">${F.map(([k, l]) => `<button class="chip btnchip ${actFilter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
      <div class="panel" style="margin-top:12px">${ev.length ? timeline(ev.map(e => ({ ...e })), false) : '<div class="muted">Niente da mostrare con questo filtro.</div>'}</div>`;
  }

  // ---------- Flusso ----------
  function flowView(p) {
    const act = active(p), merged = p.tasks.filter(t => t.st === 'merged');
    if (!act.length) return emptyProject(p) + mergedList(merged);
    const head = `<div class="phases-head"><div></div><div style="text-align:left;padding-left:4px">Task</div>${PHASES.map((ph, i) => `<div${tipAttr(ph, PHASE_HELP[i])}><span class="phl">${ph}</span><span class="phs">${['Piano', 'Codice', 'Revis.', 'Prova', 'Fatta'][i]}</span> <span class="qi">?</span></div>`).join('')}<div></div></div>`;
    const lanes = act.map(t => {
      const doneN = t.phase.filter(x => x === 'done').length;
      const col = STCOLOR[ds(t)];
      const tests = lastTests(t);
      const acts = {
        you: `<button class="btn small warn" data-act="select" data-id="${t.id}" data-tab="questions"${tipAttr('Rispondi', 'Apre le domande nel pannello a destra.')}>Rispondi</button><button class="btn small" data-act="terminal" data-id="${t.id}"${tipAttr('Terminale', 'Apre il terminale di VS Code dove lavora Claude per questa task.')}>Terminale</button>`,
        run: `<button class="btn small" data-act="terminal" data-id="${t.id}"${tipAttr('Terminale', 'Apre il terminale di VS Code dove lavora Claude per questa task.')}>Terminale</button><button class="btn small" data-act="diff" data-id="${t.id}"${tipAttr('Differenze', 'Le modifiche rispetto al ramo principale, file per file, nella vista confronto di VS Code.')}>Differenze</button>`,
        done: t.altState === 'choose' ? `<button class="btn small primary" data-act="keepAlt" data-id="${t.id}"${tipAttr('Scegli e unisci', `Una di ${t.alts.length + 1} proposte per la stessa richiesta: la unisce dopo la conferma e poi ti chiede se scartare le altre.`)}>Scegli…</button>` : `<button class="btn small primary" data-act="merge" data-id="${t.id}"${tipAttr('Unisci', 'Controlla e simula l\'unione; se è pulita ti chiede conferma e unisce.')}>Unisci…</button>${t.record ? `<button class="btn small" data-act="select" data-id="${t.id}" data-tab="summary"${tipAttr('Registro', 'Il registro di una pagina scritto da Maat, nel pannello a destra.')}>Registro</button>` : ''}`,
        block: `<button class="btn small" data-act="select" data-id="${t.id}"${tipAttr('Perché?', 'Mostra quale task aspetta.')}>Perché?</button>`,
        stop: t.alive ? `<button class="btn small" data-act="terminal" data-id="${t.id}"${tipAttr('Vedi', 'Apre il terminale con il motivo.')}>Vedi</button>` : `<button class="btn small" data-act="resume" data-id="${t.id}"${tipAttr('Riprendi', 'Riapre Claude in questo worktree e continua la conversazione di prima.')}>Riprendi</button>`,
      }[t.st] || '';
      return `<div class="lane ${t.id === selTask ? 'sel' : ''}" data-task="${t.id}">
        <div></div>
        <div class="card" data-task="${t.id}">
          <div class="t"><span class="dot s-${t.st}"></span><span class="grow">${esc(t.title)}</span><span class="pct"${tipAttr('Completamento', `${t.percent}%: fase ${PHASES[t.at]}${t.todo.length ? `, ${t.todo.filter(x => x.done).length} di ${t.todo.length} punti del piano` : ''}.`)}>${t.percent}%</span></div>
          ${bar(t.percent, 'sm card-bar')}
          <div class="meta"><span class="mono"${tipAttr('Ramo e worktree', 'La task lavora qui, separata dalle altre.', t.worktree || 'Il worktree si crea quando la task parte')}>${ICON.branch} ${esc(t.branch)}</span>${t.delicate ? `<span class="tag delicate"${tipAttr('Modifica delicata', `Tocca ${t.delicate}: il piano si ferma sempre per la tua approvazione.`)}>${esc(t.delicate)}</span>` : ''}${t.mode === 'free' ? `<span class="tag"${tipAttr('Claude libero', 'Senza piano Maat: la revisione la lanci tu quando vuoi.')}>libero</span>` : ''}${t.hasSpec ? `<span class="tag spec"${tipAttr('Da una specifica', 'La task è partita da una specifica completa, in .maat/studio/spec.md.')}>specifica</span>` : ''}${tests}</div>
          <div class="state" style="color:var(--${t.idleMin ? 'red' : col})">${t.idleMin ? `⚠ Nessuna attività da ${t.idleMin} min` : esc(t.now && t.st === 'run' ? t.now : t.state)}${t.live && t.st === 'run' && !t.idleMin ? ` <span class="faint small">· ${agoS(t.live.lastAt)}</span>` : ''}</div>
          <div class="meta"><span${tipAttr('Da quanto è aperta', new Date(t.created).toLocaleString())}>${ICON.clock} ${ago(t.created)}</span><span>${plural(t.files.filter(f => !f.planned).length, 'file', 'file')}${t.adds || t.dels ? ` · <span class="c-green">+${t.adds}</span> <span class="c-red">−${t.dels}</span>` : ''}</span></div>
        </div>
        <div class="track"><div class="fill" style="width:${Math.min(doneN, 4) * 20}%"></div>
          ${t.phase.map((x, i) => `<div class="node ${x}"${tipAttr(`${PHASES[i]}${x === 'done' ? ': fatto' : x === 'todo' ? '' : ': ' + (SHORT[x] || '')}${t.phaseTimes && t.phaseTimes[i] ? ` · ${dur(t.phaseTimes[i])}` : ''}`, x === 'run' ? (t.now || 'Clic sulla task per vedere cosa sta facendo Claude.') : x === 'you' ? 'C\'è una risposta da dare. È nel pannello a destra.' : x === 'stop' ? 'Il motivo e cosa fare sono nel pannello a destra.' : x === 'block' ? 'Aspetta un\'altra task. Parte da sola.' : PHASE_HELP[i])}><div class="c">${STICON[x]}</div><div class="lbl">${PHASES[i]}${SHORT[x] ? `<br><span class="sl">${SHORT[x]}</span>` : ''}</div></div>`).join('')}
        </div>
        <div class="acts">${acts}</div>
      </div>`;
    }).join('');
    const legend = `<div class="legend"><span><span class="dot s-run"></span> Claude sta lavorando</span><span><span class="dot s-you"></span> Aspetta te</span><span><span class="dot s-block"></span> In attesa di un'altra task</span><span><span class="dot s-done"></span> Fatta</span><span><span class="dot s-stop"></span> Ferma</span><span><i></i> File in comune</span><span><i class="dep"></i> Deve aspettare</span></div>`;
    return head + `<div class="lanes" id="lanes"><svg class="links" id="links"></svg>${lanes}</div>` + legend + mergedList(merged);
  }
  function lastTests(t) {
    const r = (t.testRuns || []).slice(-1)[0];
    if (r) return `<span class="tag ${r.ok ? 'ok' : 'ko'}"${tipAttr(r.ok ? 'Test verdi' : 'Test rossi', `${r.command} · ${ago(r.at)} · ${Math.round(r.ms / 1000)} s${r.passed != null ? ` · ${r.passed} passati` : ''}${r.failed ? ` · ${r.failed} falliti` : ''}`)}>${ICON.test} ${r.ok ? 'verdi' : 'rossi'}</span>`;
    if (t.tests && (t.tests.passed != null || t.tests.failed != null)) return `<span class="tag ${t.tests.failed ? 'ko' : 'ok'}"${tipAttr('Test riportati da Claude', `${t.tests.passed ?? '?'} passati, ${t.tests.failed ?? 0} falliti${t.tests.note ? ` · ${t.tests.note}` : ''}`)}>${ICON.test} ${t.tests.passed ?? '?'}/${(t.tests.passed || 0) + (t.tests.failed || 0)}</span>`;
    return '';
  }
  function mergedList(merged) {
    if (!merged.length) return '';
    return `<details class="merged"><summary>${plural(merged.length, 'task già unita', 'task già unite')}</summary>${merged.map(t => `<div class="row"><span class="dot s-merged"></span><span class="grow">${esc(t.title)}</span><span class="muted small">${ago(t.mergedAt)}</span><button class="btn small" data-act="remove" data-id="${t.id}"${tipAttr('Togli', 'Rimuove il worktree e il ramo, già uniti.')}>Togli worktree</button></div>`).join('')}</details>`;
  }
  function drawLinks() {
    const box = document.getElementById('lanes'), svg = document.getElementById('links'), p = proj();
    if (!svg || !p || view !== 'flow') return;
    const top = box.getBoundingClientRect().top;
    const card = id => box.querySelector(`.lane[data-task="${id}"] .card`);
    const mid = id => { const r = card(id).getBoundingClientRect(); return r.top - top + r.height / 2; };
    box.querySelectorAll('.link-badge').forEach(b => b.remove());
    let paths = '', k = 0;
    const title = id => (p.tasks.find(t => t.id === id) || {}).title;
    // la colonna dei collegamenti si stringe sugli schermi piccoli: le corsie si adattano alla sua larghezza
    const first = box.querySelector('.lane .card');
    const W = first ? Math.max(40, Math.round(first.getBoundingClientRect().left - box.getBoundingClientRect().left)) : 140;
    const step = Math.max(10, Math.floor((W - 12) / 5));
    p.links.forEach(l => {
      if (!card(l.a) || !card(l.b)) return;
      const y1 = mid(l.a), y2 = mid(l.b), xx = W - 18 - step * (k++ % 4);
      const ov = l.kind === 'overlap', col = ov ? 'var(--orange)' : 'var(--violet)';
      paths += `<path d="M${W} ${y1} H${xx} V${y2} H${W}" stroke="${col}" ${ov ? 'stroke-dasharray="5 4"' : ''}/>`;
      if (!ov) paths += `<path d="M${W - 6} ${y2 - 4} L${W} ${y2} L${W - 6} ${y2 + 4}" stroke="${col}"/>`;
      const b = document.createElement('div');
      b.className = 'link-badge ' + (ov ? 'overlap' : 'dep');
      const full = ov ? (l.planned ? `${l.files.length} file previst${l.files.length > 1 ? 'i' : 'o'} in comune` : `${l.files.length} file in comune`) : 'aspetta';
      b.textContent = ov ? `${l.planned ? '○' : '⚠'} ${l.files.length}` : '❙❙';
      b.dataset.tip = ov
        ? `<b>${esc(full)}</b>«${esc(title(l.a))}» e «${esc(title(l.b))}» ${l.planned ? 'prevedono di toccare' : 'toccano'} ${l.files.map(f => `<span class=mono>${esc(f)}</span>`).join(', ')}.<span class=k>${l.planned ? 'Per ora è solo un avviso: almeno una delle due non ha ancora cambiato il file.' : 'Si possono unire, ma la seconda potrebbe avere conflitti. Ordine e simulazione nella vista Unioni.'}</span>`
        : `<b>Deve aspettare</b>«${esc(title(l.b))}» parte da sola quando «${esc(title(l.a))}» è unita.`;
      b.style.top = (ov ? (y1 + y2) / 2 : y2 - 22) + 'px';
      b.style.left = xx + 'px';
      box.appendChild(b);
    });
    svg.innerHTML = paths;
  }

  // ---------- Unioni ----------
  function mergeView(p) {
    const ordered = p.order.map(id => p.tasks.find(t => t.id === id)).filter(Boolean);
    const toChoose = p.tasks.filter(t => t.altState === 'choose' && !t.altOf);
    const chooseNote = toChoose.length ? `<div class="info" style="margin-bottom:12px">Fuori dall'ordine, finché non ne scegli una: ${toChoose.map(t => `<a class="tlink" data-task="${t.id}">${esc(t.title)}</a> (${t.alts.length + 1} proposte)`).join(', ')}.</div>` : '';
    const list = ordered.length ? ordered.map((t, i) => {
      const s = p.sim[t.id] || { kind: 'none', text: '' };
      // Con chi si scontra: le task che vengono prima nell'ordine e toccano gli stessi file.
      const rivals = s.kind === 'ko' && s.files ? ordered.slice(0, i).filter(o => o.files.some(f => !f.planned && s.files.includes(f.file))) : [];
      const cls = { ok: 'ok', ko: 'ko', wait: 'wait', none: '', err: 'ko' }[s.kind];
      const icon = { ok: '✓', ko: '⚠', wait: '❙❙', none: '●', err: '✕' }[s.kind];
      return `<li><b>${esc(t.title)}</b> <span class="muted small">· ${esc(STLABEL[ds(t)])} · ${t.percent}%</span><div class="res ${cls}">${icon} ${esc(s.text)}${s.files ? `: <span class="mono">${s.files.map(esc).join(', ')}</span>` : ''}${rivals.length ? `<div class="small" style="margin-top:3px">con ${rivals.map(o => `<a class="tlink" data-task="${o.id}">«${esc(o.title)}»</a>`).join(', ')}, che va unita prima. Dopo quell'unione, Claude può portare dentro le modifiche e risolvere.</div>` : ''}</div>
        ${t.st === 'done' && s.kind === 'ok' ? `<button class="btn small primary" style="margin-top:7px" data-act="merge" data-id="${t.id}">Unisci…</button>` : ''}
        ${s.kind === 'ko' ? `<button class="btn small" style="margin-top:7px" data-act="askResolve" data-id="${t.id}"${tipAttr('Chiedi a Claude', 'Scrive nel terminale della task di portare dentro il ramo principale, risolvere i conflitti e rifare i test.')}>Chiedi a Claude di risolvere</button>` : ''}</li>`;
    }).join('') : '<li style="list-style:none;padding-left:10px;color:var(--muted)">Nessuna task da unire.</li>';
    return `${chooseNote}<div class="merge-wrap"><div class="panel"><h4>Rami delle task e ramo principale</h4><svg id="mgraph" style="width:100%;height:auto">${mergeGraph(p, ordered)}</svg></div>
      <div><div class="panel"><h4>Ordine di unione consigliato</h4><ol class="order">${list}</ol>
        <div class="btnrow" style="margin-top:6px">${ordered.filter(t => t.st === 'done' && (p.sim[t.id] || {}).kind === 'ok').length > 1 ? `<button class="btn small primary" data-act="mergeAll"${tipAttr('Unisci tutte le pronte', 'In ordine, una per volta, con conferma. Salta quelle con i test rossi e si ferma al primo problema.')}>⑃ Unisci tutte le pronte (${ordered.filter(t => t.st === 'done' && (p.sim[t.id] || {}).kind === 'ok').length})</button>` : ''}<button class="btn small" data-act="simulate"${tipAttr('Simula di nuovo', 'Rifà la simulazione sul ramo principale com\'è adesso. Non cambia nulla.')}>↻ Simula di nuovo</button></div></div>
        <div class="info" style="margin-top:14px;color:var(--muted)">La simulazione usa <span class="mono">git merge-tree</span> sulle modifiche di ogni task, anche quelle non ancora in un commit: calcola il risultato senza toccare né i rami né le cartelle. L'unione vera avviene solo quando premi <b style="color:var(--text)">Unisci</b> e confermi.</div></div></div>`;
  }
  function mergeGraph(p, ordered) {
    if (!ordered.length) return '';
    const COLORS = ['#3fb950', '#4c9aff', '#f0883e', '#e3a008', '#b083f0', '#39c5cf'];
    const n = ordered.length, Y = 60 + n * 52, W = 740;
    let s = `<line x1="30" y1="${Y}" x2="${W}" y2="${Y}" stroke="#9aa0a6" stroke-width="3"/><text x="30" y="${Y + 26}" fill="#9aa0a6" font-size="15">${esc(p.base)}</text>`;
    const C = (x1, y1, x2, y2, c, dash) => `<path d="M${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}" stroke="${c}" stroke-width="2.5" fill="none" ${dash ? 'stroke-dasharray="6 5"' : ''}/>`;
    ordered.forEach((t, i) => {
      const c = COLORS[i % COLORS.length], y = 50 + i * 52, x0 = 60 + i * 30, x1 = 430 + i * 290 / Math.max(1, n);
      const sim = p.sim[t.id] || {};
      s += C(x0, Y, x0 + 40, y, c) + `<line x1="${x0 + 40}" y1="${y}" x2="${x1 - 40}" y2="${y}" stroke="${c}" stroke-width="2.5"/>`;
      s += `<circle cx="${x0}" cy="${Y}" r="5" fill="#1e1f22" stroke="#9aa0a6" stroke-width="2"/><text x="${x0 + 48}" y="${y - 9}" fill="#e6e6e6" font-size="16">${esc(t.title)}</text>`;
      if (sim.kind === 'ok' || sim.kind === 'ko') {
        s += C(x1 - 40, y, x1, Y, c, true) + `<circle cx="${x1}" cy="${Y}" r="8" fill="${sim.kind === 'ok' ? '#3fb950' : '#f0883e'}" stroke="#1e1f22" stroke-width="2"/><text x="${x1}" y="${Y + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#0b1220">${sim.kind === 'ok' ? '✓' : '!'}</text>`;
      }
    });
    s += `<text x="${W - 300}" y="${Y + 26}" fill="#9aa0a6" font-size="14">unioni simulate, nell'ordine consigliato →</text>`;
    return s.replace(/^/, `<g data-vb="20 20 ${W} ${Y + 40}"></g>`);
  }

  // ---------- Anteprime ----------
  function prevView(p) {
    const list = p.tasks.filter(t => t.st !== 'merged' && t.worktree);
    if (!list.length) return '<div class="empty">Nessuna task attiva.</div>';
    return `<div class="prev-grid">${list.map(t => t.preview ? `
      <div class="browser"><div class="bar"><span class="dot s-${t.st}"></span><span class="url mono">${esc(t.preview)}</span>
        <button class="btn small" data-act="previewInside" data-id="${t.id}"${tipAttr('Apri qui', 'Apre l\'anteprima in una scheda di VS Code.')}>Apri qui</button>
        <button class="btn small" data-act="previewOutside" data-id="${t.id}"${tipAttr('Browser', 'Apre l\'indirizzo nel browser predefinito.')}>Browser ↗</button>
        <button class="btn small" data-act="setPreview" data-id="${t.id}"${tipAttr('Cambia indirizzo', '')}>✎</button></div>
        <iframe class="pv" src="${esc(t.preview)}" sandbox="allow-scripts allow-forms allow-same-origin"></iframe>
        <div class="foot"><b style="color:var(--text)">${esc(t.title)}</b> · ${esc(t.state)}</div></div>` : `
      <div class="browser off"><div class="bar"><span class="dot"></span><span class="url mono">nessun indirizzo</span>
        <button class="btn small" data-act="setPreview" data-id="${t.id}"${tipAttr('Imposta indirizzo', 'L\'indirizzo dell\'app avviata nel worktree di questa task, per esempio http://localhost:5173. Lo scrive anche Maat, quando fa la prova reale.')}>Imposta indirizzo</button></div>
        <div class="page"><div style="text-align:center">Anteprima non impostata<br><small>${esc(t.title)}</small></div></div>
        <div class="foot"><b style="color:var(--text)">${esc(t.title)}</b> · ${esc(t.state)}</div></div>`).join('')}</div>`;
  }

  // ---------- Specifiche ----------
  function specsView(p) {
    const ds = p.drafts || [];
    const cols = [['Bozze', ds.filter(d => d.st === 'draft')], ['Claude ci lavora', ds.filter(d => d.st === 'run' || d.st === 'stop')], ['Aspettano te', ds.filter(d => d.st === 'you')], ['Pronte', ds.filter(d => d.st === 'ready')], ['Diventate task', ds.filter(d => d.st === 'task')]];
    return `<div class="spec-hero"><div><h2>Specifiche</h2><div class="muted">Una buona specifica fa la differenza: dice cosa vuoi, perché, e come capire che funziona. Scrivila con la guida, poi lascia che Claude faccia le domande giuste, o proponga delle idee.</div></div>
      <div class="spec-cta">
        <button class="big" data-act="newSpec" data-how="guided">${ICON.pen}<b>Scrivi con la guida</b><small>Obiettivo, comportamento, criteri: un campo alla volta</small></button>
        <button class="big" data-act="newSpec" data-how="free">${ICON.chat}<b>Scrivi liberamente</b><small>Tutto in un testo, anche lungo; la guida controlla cosa manca</small></button>
        <button class="big" data-act="newSpec" data-how="brainstorm">${ICON.spark}<b>Brainstorming</b><small>Hai solo un'idea? Claude propone strade diverse da scegliere</small></button>
      </div></div>
      <div class="panel rules"><div class="sdh"><h4 class="grow">Regole del progetto<span class="qi"${tipAttr('Regole del progetto', 'Vincoli che valgono per ogni modifica: librerie da usare, cartelle da non toccare, convenzioni. Vengono aggiunti in fondo a ogni specifica, così Claude li rispetta senza che tu li riscriva.')}>?</span></h4><button class="btn small" data-rules>${p.rules ? 'Modifica' : '+ Aggiungi'}</button></div>
        ${p.rules ? `<div class="md small-md">${MD.render(p.rules)}</div>` : '<div class="muted small">Nessuna. Esempi: «I test si scrivono con vitest», «Non toccare la cartella legacy/», «Testi dell\'interfaccia in italiano».</div>'}</div>
      <div class="kanban">${cols.map(([h, l]) => `<div class="kcol"><h4>${h} <span class="count">${l.length}</span></h4>${l.map(draftCard).join('') || '<div class="kempty">—</div>'}</div>`).join('')}</div>`;
  }
  function draftCard(d) {
    const [lab, col] = DSTATE[d.st];
    const q = Q.analyze(d);
    const t = d.taskId && task(d.taskId);
    return `<div class="dcard ${d.id === selDraft ? 'sel' : ''}" data-draft="${d.id}" data-project="${esc(projOfDraft(d.id).repo)}">
      <div class="dh"><span class="dot" style="background:var(--${col})"></span><b class="grow ell">${esc(dtitle(d))}</b><button class="btn small ghost dtrash" data-act="draftDelete" data-id="${d.id}" aria-label="Elimina la bozza"${tipAttr('Elimina la bozza', d.taskId ? 'La task creata da questa specifica resta. Chiede conferma.' : 'Testo, domande e risposte vanno persi. Chiede conferma.')}>${ICON.trash}</button></div>
      <div class="muted small">${lab}${d.st === 'you' ? ` · ${d.questions.length ? plural(d.questions.length, 'domanda', 'domande') : plural(d.ideas.length, 'idea', 'idee')}` : ''}${t ? ` · ${t.percent}% (${esc(PHASES[t.at])})` : ''}</div>
      ${d.spec ? `<div class="dq small c-green">✓ Specifica completa, scritta con Claude</div>` : `<div class="dq"><span${tipAttr('Qualità della bozza', `${q.score}/100, ${q.level}. Calcolata qui, senza Claude.`)}>${bar(q.score, q.score >= 85 ? 'good' : q.score >= 55 ? '' : 'weak')}</span><span class="small muted">qualità ${q.score}/100</span></div>`}
      <div class="faint small">${ago(d.updated)}${d.how === 'brainstorm' ? ' · brainstorming' : ''}</div></div>`;
  }

  // ---------- Studio: scrivere la specifica ----------
  function newStudio(how) {
    const p = proj() || projects()[0];
    if (!p) return;
    selProject = p.repo;
    studio = { id: null, tmp: 'n' + Date.now(), kind: how === 'free' ? 'free' : how === 'guided' ? 'guided' : prefKind, fields: { criteria: [''], delicate: [] }, free: '', depth: how === 'brainstorm' ? 'deep' : 'medium', depthTouched: false, mode: 'change', start: 'go', how: how === 'brainstorm' ? 'brainstorm' : null, focus: how === 'free' ? 'free' : 'title' };
    view = 'studio'; selDraft = null; hits = [];
    send('files', { project: p.repo });
    render();
  }
  function editDraft(d) {
    studio = { id: d.id, kind: d.kind || 'guided', fields: { criteria: [''], delicate: [], ...(d.fields || {}) }, free: d.free || '', depth: d.depth || 'medium', depthTouched: true, mode: 'change', start: 'go', how: null };
    view = 'studio'; selDraft = d.id; send('files', { project: proj().repo }); render();
  }
  function studioView(p) {
    const s = studio, f = s.fields;
    const q = Q.analyze(s);
    if (!s.depthTouched) s.depth = s.how === 'brainstorm' ? 'deep' : q.advice.depth;
    const byTask = [...new Map(hits.map(h => [h.task, h])).values()];
    const tpl = Object.entries(Q.TEMPLATES).map(([k, t]) => `<button class="chip btnchip" data-tpl="${k}"${tipAttr(t.label, 'Riempie i campi con una traccia da completare: le parti tra [parentesi] vanno sostituite.')}>${t.icon} ${t.label}</button>`).join('');
    // Qui non c'è ancora una sessione di Claude: per dettare, la dettatura di Windows (Win+H) scrive dove c'è il cursore.
    const dict = `<span class="dict small"${tipAttr('Dettare invece di scrivere', 'Clicca in un campo: nell\'angolo compare 🎙. Si apre un editor accanto con la dettatura di VS Code (sul PC, anche in italiano): parli, poi «Inserisci» e il testo torna nel campo. In alternativa la dettatura di Windows, Win+H, scrive dove c\'è il cursore.', 'Ctrl+Alt+V nell\'editor · Win+H')}>${ICON.mic} Detta in ogni campo</span>`;
    const editor = s.kind === 'free'
      ? `<div class="field"><label>Titolo <span class="faint">(facoltativo: altrimenti la prima riga)</span></label><input data-f="title" value="${esc(f.title || '')}" placeholder="Una riga che dica cosa cambia"></div>
         <div class="field grow-field"><label>La specifica, con parole tue</label>
         <div class="toolbar"><button class="btn small" data-insert="structure"${tipAttr('Inserisci la struttura', 'Aggiunge i titoli Obiettivo, Cosa deve succedere, Criteri di accettazione, Fuori ambito.')}>Inserisci la struttura</button><span class="faint small">Markdown: # titoli, - elenchi, - [ ] criteri</span><span class="grow"></span>${dict}</div>
         <textarea data-f="free" class="big-ta" placeholder="Scrivi come lo spiegheresti a un collega: cosa vuoi, perché, cosa deve succedere, cosa non va toccato, come capire che funziona.&#10;&#10;Puoi incollare un testo lungo, una mail, un elenco di requisiti.">${esc(s.free)}</textarea></div>`
      : Q.FIELDS.map(fd => {
        if (fd.list) {
          const items = (f.criteria && f.criteria.length ? f.criteria : ['']);
          return `<div class="field"><label>${fd.label}<span class="qi"${tipAttr(fd.label, fd.help)}>?</span></label>
            <div class="crit">${items.map((c, i) => `<div class="citem"><span class="cnum">${i + 1}</span><input data-crit="${i}" value="${esc(c)}" placeholder="${esc(i === 0 ? 'Per esempio: il secondo uso dello stesso coupon mostra «Hai già usato questo coupon»' : fd.ph)}"><button class="x" data-crit-del="${i}"${tipAttr('Togli', '')}>×</button></div>`).join('')}</div>
            <button class="btn small" data-crit-add="1">+ Criterio</button> <span class="faint small">Invio nel campo aggiunge il successivo</span></div>`;
        }
        if (fd.key === 'title') return `<div class="field"><label>${fd.label}<span class="qi"${tipAttr(fd.label, fd.help)}>?</span></label><input data-f="title" class="title-in" value="${esc(f.title || '')}" placeholder="${esc(fd.ph)}"></div>`;
        const extra = fd.key === 'where' ? `<div class="sugg" id="where-sugg">${whereSuggestions(p, f.where)}</div>` : '';
        return `<div class="field"><label>${fd.label}<span class="qi"${tipAttr(fd.label, fd.help)}>?</span></label><textarea data-f="${fd.key}" rows="${fd.rows}" placeholder="${esc(fd.ph)}">${esc(f[fd.key] || '')}</textarea>${extra}</div>`;
      }).join('') + `<div class="field"><label>Aree delicate<span class="qi"${tipAttr('Aree delicate', 'Se la modifica tocca una di queste, il piano di Maat si ferma sempre per la tua approvazione prima del codice.')}>?</span></label>
        <div class="chips">${Q.DELICATE.map(x => `<button class="chip btnchip ${(f.delicate || []).includes(x.key) ? 'on danger' : ''} ${q.delicate.includes(x.key) && !(f.delicate || []).includes(x.key) ? 'hint' : ''}" data-del="${x.key}">${x.label}</button>`).join('')}</div></div>`;
    const qcol = q.score >= 85 ? 'var(--green)' : q.score >= 55 ? 'var(--blue)' : 'var(--amber)';
    const sugg = q.suggestions.map((x, i) => `<div class="sg k-${x.kind}" ${x.field || x.key ? `data-sugg="${i}"` : ''}><span class="sgk">${{ missing: 'Manca', vague: 'Vago', risk: 'Delicato', idea: 'Idea' }[x.kind]}</span><span class="grow">${esc(x.text)}</span>${x.field || x.key ? '<span class="faint small">↵</span>' : ''}</div>`).join('');
    const how = s.how || q.advice.how;
    const H = [
      ['questions', ICON.chat, 'Fammi le domande', `Claude legge il codice e ti fa le domande (${DEPTH[s.depth][0].toLowerCase()}); poi scrive la specifica completa. La rileggi prima della task.`],
      ['brainstorm', ICON.spark, 'Brainstorming', 'Claude propone 3–5 strade diverse, con pro e contro. Scegli o combini, poi le domande.'],
      ['task', ICON.bolt, 'Avvia subito la task', `La tua specifica va diretta a /maat:change. Domande solo nel piano, profondità ${DEPTH[s.depth][0].toLowerCase()}.`],
    ];
    return `<div class="studio">
      <div class="seditor">
        <div class="shead"><h2>${s.id ? 'Modifica la specifica' : 'Nuova specifica'} <span class="faint">in ${esc(p.name)}</span></h2>
          <button class="btn small ${s.preview ? 'on' : ''}" data-spreview${tipAttr('Anteprima', 'Il testo esatto che riceverà Claude, composto dai campi.')}>${s.preview ? '✎ Torna a scrivere' : '◉ Anteprima'}</button>
          <div class="seg"><button class="${s.kind === 'free' ? 'on' : ''}" data-kind="free"${tipAttr('Un unico testo', 'Scrivi o detta tutto di seguito, come un solo prompt: Claude lo riceve così com\'è. Il controllo di qualità resta attivo. Maat Studio ricorda la scelta per le prossime specifiche.')}>Un unico testo</button><button class="${s.kind === 'guided' ? 'on' : ''}" data-kind="guided"${tipAttr('Per sezioni', 'Un campo per ogni parte di una buona specifica: obiettivo, comportamento, criteri, fuori ambito. Passando a «Un unico testo» le sezioni scritte diventano un testo solo.')}>Per sezioni</button></div></div>
        ${s.kind === 'guided' ? `<div class="chips tpl"><span class="faint small">Parti da un modello:</span>${tpl}<span class="grow"></span>${dict}</div>` : ''}
        ${s.preview ? `<div class="info small" style="margin-bottom:10px">Questo è il testo che riceve Claude. Le domande e la specifica completa partono da qui.</div><div class="panel md specprev">${MD.render(Q.compose(s, { depth: s.depth, mode: how === 'brainstorm' ? 'brainstorm' : 'questions', rules: p.rules }))}</div>` : `<div class="fields">${editor}</div>`}${s.id ? `<div class="sdel"><button class="btn small" style="color:var(--red)" data-act="draftDelete" data-id="${s.id}">${ICON.trash} Elimina questa bozza</button><span class="faint small">Testo, domande e risposte vanno persi. Chiede conferma.</span></div>` : ''}
      </div>
      <div class="sside">
        <div class="panel qpanel"><div class="qhead">${ring(q.score, 64, 6, qcol)}<div><b>Qualità ${esc(q.level)}</b><div class="muted small">${q.words} parole · calcolata qui, senza Claude</div></div></div>
          <ul class="checks">${q.checks.map(c => `<li class="${c.ok ? 'on' : ''}" ${c.ok ? '' : `data-focus="${c.field}"`}${c.ok ? '' : tipAttr(c.label, c.hint)}><span class="cbx">${c.ok ? '✓' : ''}</span>${esc(c.label)}</li>`).join('')}</ul>
          ${sugg ? `<h4>Suggerimenti</h4><div class="sgs">${sugg}</div>` : ''}</div>
        <div class="panel"><h4>Quanto deve chiedere Claude<span class="qi"${tipAttr('Profondità delle domande', 'Vale per le domande sulla specifica e per quelle del piano. Il consiglio viene dalla qualità della bozza.')}>?</span></h4>
          <div class="depth">${Object.entries(DEPTH).map(([k, [l, d]]) => `<button class="${s.depth === k ? 'on' : ''}" data-depth="${k}"><b>${l}${q.advice.depth === k ? ' <span class="rec">consigliata</span>' : ''}</b><small>${d}</small></button>`).join('')}</div></div>
        <button class="btn voice-start" data-voice-spec${tipAttr('Racconta a voce a Claude', 'Apre subito una sessione di Claude: racconti cosa vuoi con il microfono di Claude Code (tieni premuto Spazio), lui fa le domande e scrive la specifica, che poi rileggi qui. Quello che hai già scritto nei campi lo riceve anche lui.')}>${ICON.mic}<span><b>Racconta a voce</b><small>Parli con Claude: domande e specifica le scrive lui</small></span></button>
        <div class="panel"><h4>Come procedere</h4>
          <div class="how">${H.map(([k, ic, l, d]) => `<button class="${how === k ? 'on' : ''}" data-how="${k}">${ic}<span><b>${l}${q.advice.how === k ? ' <span class="rec">consigliato</span>' : ''}</b><small>${esc(d)}</small></span></button>`).join('')}</div>
          ${how === 'task' ? `<div class="seg small" style="margin-top:10px"><button class="${s.mode !== 'free' ? 'on' : ''}" data-mode="change"${tipAttr('Maat completo', 'Piano, codice e test, revisione indipendente, prova reale, registro.')}>Maat completo</button><button class="${s.mode === 'free' ? 'on' : ''}" data-mode="free"${tipAttr('Claude libero', 'Senza piano Maat: la revisione la lanci tu quando vuoi.')}>Claude libero</button></div>` : ''}
          ${how === 'task' && byTask.length ? `<div class="check"><b style="color:var(--orange)">⚠ Probabile sovrapposizione</b><br>Potrebbe toccare ${hits.slice(0, 3).map(h => `<span class="mono">${esc(h.file)}</span>`).join(', ')}, già ${byTask.length > 1 ? 'in altre task' : `in «${esc(byTask[0].title)}»`}.
            <div class="btnrow" style="margin-top:8px"><button class="btn small ${s.start === 'wait' ? 'on' : ''}" data-start="wait"${tipAttr('Aspetta che finisca', 'La task resta in attesa e parte da sola quando l\'altra è unita.')}>Aspetta</button><button class="btn small ${s.start === 'from' ? 'on' : ''}" data-start="from"${tipAttr('Parti dal suo ramo', 'Il worktree parte dal ramo dell\'altra task.')}>Parti dal suo ramo</button><button class="btn small ${s.start === 'go' ? 'on' : ''}" data-start="go"${tipAttr('Parti comunque', 'Dal ramo principale. Potresti avere conflitti all\'unione.')}>Parti comunque</button></div></div>` : ''}
        </div>
        <div class="sfoot"><button class="btn primary sgo" data-act="studioGo"${tipAttr('Avvia', 'Scorciatoia: Ctrl+Invio. La bozza si salva da sola mentre scrivi.')}>${{ questions: 'Fammi le domande', brainstorm: 'Avvia il brainstorming', task: byTask.length && s.start === 'wait' ? 'Metti in attesa' : 'Crea worktree e avvia' }[how]} →</button><div class="end"><button class="btn" data-act="closeStudio">${s.id ? 'Chiudi' : 'Annulla'}</button><span class="grow faint small" style="text-align:center">${s.id ? 'Salvata' : 'Salvataggio automatico'} · <kbd>Ctrl+Invio</kbd></span>${s.id ? `<button class="btn" style="color:var(--red)" data-act="draftDelete" data-id="${s.id}"${tipAttr('Elimina la bozza', 'Testo, domande e risposte vanno persi. Chiede conferma.')}>${ICON.trash} Elimina</button>` : ''}</div></div>
      </div></div>`;
  }
  function whereSuggestions(p, where) {
    const list = files[p.repo] || [];
    const last = String(where || '').split(/[\s,;]+/).pop() || '';
    if (last.length < 2 || !list.length) return '';
    const l = last.toLowerCase();
    const m = list.filter(x => x.toLowerCase().includes(l)).slice(0, 6);
    return m.map(x => `<button class="chip btnchip mono" data-where="${esc(x)}">${esc(x)}</button>`).join('');
  }

  // ---------- Bozza al lavoro con Claude ----------
  function draftView(p, d) {
    const [lab, col] = DSTATE[d.st];
    const steps = DSTEPS[d.how === 'brainstorm' ? 'brainstorm' : 'questions'];
    const cur = d.status ? steps.findIndex(x => x[0] === d.status.step) : -1;
    const stepper = d.session ? `<div class="stepper">${steps.map(([k, l], i) => { const stc = d.st === 'ready' || d.st === 'task' || i < cur ? 'done' : i === cur ? (d.st === 'you' ? 'you' : d.st === 'stop' ? 'stop' : 'run') : 'todo'; return `<div class="sp ${stc}"><span class="c">${stc === 'done' ? '✓' : i + 1}</span>${l}</div>`; }).join('<span class="sl"></span>')}</div>` : '';
    const q = Q.analyze(d);
    let claude = '';
    if (!d.session && d.st === 'draft') {
      claude = `<div class="info">Questa bozza non è ancora stata data a Claude.<div class="btnrow" style="margin-top:10px"><button class="btn primary" data-act="editDraft" data-id="${d.id}">Continua a scriverla</button></div></div>`;
    } else if (d.st === 'run') {
      claude = `<div class="info run"><span class="spin"></span> <b>${esc(d.note || 'Claude ci lavora')}</b><div class="muted small" style="margin-top:6px">Le domande e le idee compaiono qui appena pronte. Intanto puoi fare altro: arriva una notifica.</div>
        ${d.live ? `${liveChips(d.live, 0)}<div class="minifeed">${feedList({ feed: d.live.feed.slice(-8) }, null, 8)}</div>` : ''}
        <div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="draftTerminal" data-id="${d.id}">Terminale</button></div></div>`;
    } else if (d.st === 'stop') {
      claude = `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>La sessione di Claude si è chiusa.</b><div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="draftResume" data-id="${d.id}">Riprendi la conversazione</button></div></div>`;
    } else if (d.st === 'you') {
      claude = answerForm('draft', d);
    } else if (d.st === 'ready' || d.st === 'task') {
      const t = d.taskId && task(d.taskId);
      claude = `<div class="panel specdoc"><div class="sdh"><h4 class="grow">La specifica scritta da Claude</h4><button class="btn small" data-act="draftOpenSpec" data-id="${d.id}"${tipAttr('Apri nell\'editor', 'Puoi modificarla a mano prima di creare la task: il file è .maat/studio/drafts/…/spec.md.')}>Apri nell'editor</button></div><div class="md">${MD.render(d.spec || '')}</div></div>
        ${t ? `<div class="info" style="margin-top:12px;border-color:rgba(63,185,80,.5)"><b>È diventata la task «${esc(t.title)}»</b> · ${t.percent}% · ${esc(t.state)}<div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="select" data-id="${t.id}" data-view="flow">Vai alla task</button></div></div>`
        : `<div class="panel" style="margin-top:12px"><h4>Fanne una task</h4><div class="depth row3">${Object.entries(DEPTH).map(([k, [l]]) => `<button class="${(ddepth[d.id] || 'minimal') === k ? 'on' : ''}" data-ddepth="${k}"><b>${l}</b></button>`).join('')}</div>
          <div class="muted small" style="margin:6px 0 10px">Domande nel piano: di solito bastano le minime, quelle importanti sono già nella specifica.</div>
          <div class="btnrow"><button class="btn primary" data-act="draftToTask" data-id="${d.id}">Crea worktree e avvia /maat:change →</button><button class="btn" data-act="draftMore" data-id="${d.id}"${tipAttr('Chiedi una modifica', 'Scrivi a Claude cosa cambiare nella specifica: la riscrive.')}>Chiedi una modifica…</button>${micBtn('draft', d.id, 'Dilla a voce')}</div></div>`}`;
    }
    const brief = d.kind === 'free' ? MD.render(d.free || '') : MD.render(Q.compose(d));
    return `<div class="dview">
      <div class="dleft"><div class="dtop"><span class="tag" style="border-color:var(--${col});color:var(--${col})">${lab}</span><h2 class="grow">${esc(dtitle(d))}</h2></div>
        ${stepper}
        <div class="claude">${claude}</div>
        ${(d.suggestions || []).length && d.st !== 'you' ? `<div class="panel" style="margin-top:12px"><h4>Osservazioni di Claude</h4>${d.suggestions.map(x => `<div class="sg k-${esc(x.kind)}"><span class="sgk">${esc({ missing: 'Manca', vague: 'Vago', risk: 'Delicato', idea: 'Idea' }[x.kind] || x.kind)}</span><span class="grow">${esc(x.text)}</span></div>`).join('')}</div>` : ''}
      </div>
      <div class="dright"><div class="panel"><div class="sdh"><h4 class="grow">La tua bozza</h4>${d.spec ? '' : `<span class="small muted"${tipAttr('Qualità della bozza', q.level)}>${q.score}/100</span>`}${d.st === 'draft' ? `<button class="btn small" data-act="editDraft" data-id="${d.id}">Modifica</button>` : ''}</div><div class="md small-md">${brief}</div></div>
        ${(d.events || []).length ? `<div class="panel" style="margin-top:12px"><h4>Cronologia</h4>${timeline([...d.events].reverse(), false)}</div>` : ''}
        <div class="btnrow" style="margin-top:12px">${d.alive ? `<button class="btn small" data-act="draftTerminal" data-id="${d.id}">Terminale</button>` : ''}<button class="btn small" style="color:var(--red)" data-act="draftDelete" data-id="${d.id}">Elimina la bozza</button></div></div>
    </div>`;
  }

  // ---------- modulo delle risposte (task e bozze) ----------
  function formOf(target, id) { const k = `${target}:${id}`; if (!forms[k]) forms[k] = { answers: {}, ideas: [], suggestions: [], note: '' }; return forms[k]; }
  function answerForm(target, item) {
    const fm = formOf(target, item.id);
    const qs = item.questions || [];
    const answered = qs.filter(q => { const a = fm.answers[q.id] || {}; return a.decide || (a.choice && a.choice.length) || (a.text && a.text.trim()); }).length;
    const ideas = target === 'draft' ? item.ideas || [] : [];
    const sugg = target === 'draft' ? item.suggestions || [] : [];
    const need = qs.length + (ideas.length ? 1 : 0), got = answered + (ideas.length && fm.ideas.length ? 1 : 0);
    const head = `<div class="ahead"><div><b>${qs.length ? (ideas.length ? 'Claude propone delle strade e ha delle domande' : 'Claude ha delle domande') : ideas.length ? 'Claude propone delle strade' : 'Claude aspetta una tua risposta'}</b>${item.status && item.status.note ? `<div class="muted small">${esc(item.status.note)}</div>` : ''}</div><div class="arow">${qs.some(q => q.options.some(o => o.recommended)) || ideas.some(x => x.recommended) ? `<button class="btn small" data-accept-rec${tipAttr('Accetta le consigliate', 'Sceglie l\'opzione consigliata in ogni domanda ancora senza risposta, e l\'idea consigliata. Poi puoi cambiare quello che vuoi.')}>✓ Accetta le consigliate</button>` : ''}<span class="grow"></span>${need ? `<span class="cnt"${tipAttr('Risposte date', 'Quello che resta senza risposta lo decide Claude, con la scelta che consiglia.')}>${got} di ${need} ${bar(100 * got / need, 'sm')}</span>` : ''}</div></div>`;
    const ideaHtml = ideas.length ? `<h4>Strade possibili <span class="faint">· scegline una o più</span></h4><div class="ideas">${ideas.map((x, i) => `<div class="idea ${fm.ideas.includes(x.title) ? 'on' : ''}" data-idea="${i}"><div class="it"><span class="cbx">${fm.ideas.includes(x.title) ? '✓' : ''}</span><b class="grow">${esc(x.title)}</b>${x.recommended ? '<span class="rec">consigliata</span>' : ''}</div><div class="small">${esc(x.detail)}</div>${x.pros ? `<div class="small c-green">+ ${esc(x.pros)}</div>` : ''}${x.cons ? `<div class="small c-red">− ${esc(x.cons)}</div>` : ''}</div>`).join('')}</div>` : '';
    const qHtml = qs.map((q, i) => {
      const a = fm.answers[q.id] || {};
      return `<div class="qcard ${a.decide ? 'decided' : ''}" data-q="${esc(q.id)}"><div class="qn">${i + 1}<small>/${qs.length}</small></div><div class="grow">
        <div class="qt">${esc(q.text)}</div>${q.why ? `<div class="why">${ICON.chat} ${esc(q.why)}</div>` : ''}
        ${q.options.length ? `<div class="qopts">${q.options.map(o => `<button class="qo ${(a.choice || []).includes(o.label) ? 'on' : ''} ${o.recommended ? 'rec-o' : ''}" data-qo="${esc(o.label)}">${q.multi ? `<span class="cbx sq">${(a.choice || []).includes(o.label) ? '✓' : ''}</span>` : ''}<span>${esc(o.label)}${o.recommended ? ' <span class="rec">consigliata</span>' : ''}${o.detail ? `<small>${esc(o.detail)}</small>` : ''}</span></button>`).join('')}</div>` : ''}
        <textarea data-qtext rows="${q.options.length ? 1 : 2}" placeholder="${q.options.length ? 'Dettagli, eccezioni, o una risposta diversa…' : 'La tua risposta…'}">${esc(a.text || '')}</textarea>
        <label class="decide"><input type="checkbox" data-qdecide ${a.decide ? 'checked' : ''}> Decidi tu</label></div></div>`;
    }).join('');
    const suggHtml = sugg.length ? `<h4>Suggerimenti di Claude sulla tua bozza <span class="faint">· accetta quelli che vuoi</span></h4>${sugg.map((x, i) => `<div class="sg k-${esc(x.kind)} ${fm.suggestions.includes(x.text) ? 'on' : ''}" data-asugg="${i}"><span class="cbx">${fm.suggestions.includes(x.text) ? '✓' : ''}</span><span class="grow">${esc(x.text)}</span></div>`).join('')}` : '';
    const noQ = !qs.length && !ideas.length;
    return `<div class="aform" data-form="${target}:${item.id}">${head}${ideaHtml}${qHtml ? `${ideas.length ? '<h4>Domande</h4>' : ''}<div class="qs">${qHtml}</div>` : ''}${suggHtml}
      <div class="field"><label>${noQ ? 'La tua risposta' : 'Altro da dire a Claude'} <span class="faint">(facoltativo)</span></label><textarea data-anote rows="2" placeholder="${noQ ? 'La domanda è nel terminale: puoi rispondere qui.' : 'Un vincolo che ti è venuto in mente, un esempio, una preferenza…'}">${esc(fm.note)}</textarea></div>
      <div class="end"><button class="btn small" data-act="${target === 'draft' ? 'draftTerminal' : 'terminal'}" data-id="${item.id}"${tipAttr('Terminale', 'Le stesse domande sono anche nella conversazione con Claude.')}>Terminale</button>${micBtn(target, item.id, 'Rispondi a voce')}<span class="grow"></span>${sending[`${target}:${item.id}`] ? '<button class="btn primary" disabled><span class="spin"></span> Invio…</button>' : `<button class="btn primary" data-send-form="${target}:${item.id}">Invia a Claude →</button>`}</div></div>`;
  }

  // ---------- dettaglio di una task ----------
  function detailView() {
    const t = task(selTask);
    if (!t) return `<div class="calm" style="margin-top:30px">Seleziona una task per vedere a che punto è, cosa aspetta e quali file tocca.</div>`;
    const p = projOfTask(t.id);
    const nq = t.st === 'you' ? Math.max(1, t.questions.length) : 0;
    const tabs = [['summary', 'Riepilogo'], ...(t.live ? [['live', `Dal vivo${t.st === 'run' && Date.now() - t.live.lastAt < 90000 ? ' <span class="pulse on"></span>' : ''}`]] : []), ['questions', `Domande${nq ? ` <span class="badge amber">${nq}</span>` : ''}`], ['spec', 'Specifica'], ['files', `File <span class="count">${t.files.length}</span>`], ['history', 'Storia']];
    if (dtab === 'questions' && t.st !== 'you') dtab = 'summary';
    let body = '';
    if (dtab === 'live' && !t.live) dtab = 'summary';
    if (dtab === 'questions') body = answerForm('task', t);
    else if (dtab === 'live') body = liveTab(p, t);
    else if (dtab === 'spec') body = `<div class="sdh"><h4 class="grow">${t.hasSpec ? 'Specifica' : 'Richiesta'}</h4>${t.hasSpec ? `<button class="btn small" data-act="openSpec" data-id="${t.id}">Apri nell'editor</button>` : ''}</div><div class="md small-md">${t.hasSpec || t.spec ? MD.render(t.spec || t.request) : `<p>${esc(t.request)}</p>`}</div>`;
    else if (dtab === 'files') body = filesTab(p, t);
    else if (dtab === 'history') body = historyTab(t);
    else body = summaryTab(p, t);
    return `<div class="dhead">${ring(t.percent, 54, 5, t.st === 'done' || t.st === 'merged' ? 'var(--green)' : t.st === 'you' ? 'var(--amber)' : t.st === 'stop' ? 'var(--red)' : undefined)}<div class="grow"><div class="small" style="color:var(--${STCOLOR[ds(t)]})">${STLABEL[ds(t)]} · ${PHASES[t.at]}</div><h3>${esc(t.title)}</h3><div class="faint small mono ell"${tipAttr('Ramo', '', t.worktree || '')}>${esc(t.branch)}</div></div></div>
      <div class="dtabs">${tabs.map(([k, l]) => `<button class="${dtab === k ? 'on' : ''}" data-dtab="${k}" ${k === 'questions' && t.st !== 'you' ? 'disabled' : ''}>${l}</button>`).join('')}</div>
      <div class="dbody">${body}</div>`;
  }
  function summaryTab(p, t) {
    const s = t.status || {};
    let box = '';
    if (t.st === 'you') {
      const qs = t.questions;
      const simple = qs.length === 1 && qs[0].options.length && !qs[0].why;
      box = `<div class="ask"><div class="q">${qs.length > 1 ? `Claude ha ${qs.length} domande` : 'Claude ha una domanda'}</div><p>${esc(qs.length ? qs[0].text : 'La domanda è nel terminale della task.')}</p>
        ${simple ? qs[0].options.map(o => `<button class="opt ${o.recommended ? 'rec' : ''}" data-act="answer" data-id="${t.id}" data-arg="${esc(o.label)}"${tipAttr('Rispondi così', 'Scrive questa risposta nel terminale di Claude.')}>${esc(o.label)}<small>${o.recommended ? 'Consigliata' + (o.detail ? ' · ' : '') : ''}${esc(o.detail)}</small></button>`).join('') : ''}
        ${!qs.length && s.step === 'plan' ? `<div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="answer" data-id="${t.id}" data-arg="Approvo il piano: procedi."${tipAttr('Approva il piano', 'Scrive a Claude che il piano va bene e può passare al codice. Il piano è nel terminale; i punti sono nel riepilogo.')}>Approva il piano</button></div>` : ''}
        <div class="btnrow" style="margin-top:8px"><button class="btn small warn" data-dtab="questions">${simple ? 'Rispondi con dettagli' : 'Rispondi'} →</button><button class="btn small" data-act="terminal" data-id="${t.id}">Terminale</button></div></div>`;
    } else if (t.st === 'run') {
      box = t.idleMin
        ? `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>Ferma da ${t.idleMin} min?</b> Lo stato dice che Claude lavora, ma la sessione non fa niente. Di solito aspetta un permesso nel terminale.<div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="terminal" data-id="${t.id}">Apri il terminale</button></div></div>`
        : `<div class="info run"><b>Adesso:</b> ${esc(t.now || t.state)}${t.live ? `<div class="minifeed">${feedList({ feed: t.live.feed.filter(x => x.kind !== 'say').slice(-4) }, t.id)}</div><button class="link small" data-dtab="live">Tutto il diario →</button>` : '<br><span class="muted small">Non serve fare niente: quando Claude avrà bisogno di te, la task diventa gialla e arriva una notifica.</span>'}</div>`;
    } else if (t.st === 'stop') {
      box = `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>Ferma.</b> ${esc(t.state)}.<div class="btnrow" style="margin-top:8px">${t.alive ? `<button class="btn small" data-act="terminal" data-id="${t.id}">Apri il terminale</button>` : `<button class="btn small primary" data-act="resume" data-id="${t.id}">Riprendi la conversazione</button>`}</div></div>`;
    } else if (t.st === 'done') {
      const sim = (p.sim || {})[t.id];
      box = `<div class="info" style="border-color:${t.altState === 'choose' ? 'rgba(57,197,207,.55)' : 'rgba(63,185,80,.5)'}"><b>${t.altState === 'choose' ? 'Da scegliere.' : 'Fatta.'}</b> ${sim ? `Simulazione su ${esc(t.base)}: <span class="${sim.kind === 'ok' ? 'ok' : 'ko'}">${esc(sim.text)}</span>${sim.files ? ` in <span class="mono">${sim.files.map(esc).join(', ')}</span>` : ''}.` : ''}<div class="btnrow" style="margin-top:8px">${t.altState === 'choose' ? `<span class="muted small">È una di ${t.alts.length + 1} proposte per la stessa richiesta: confrontale qui sotto e scegline una.</span>` : `<button class="btn small primary" data-act="merge" data-id="${t.id}">Unisci…</button>`}</div></div>`;
    } else if (t.st === 'block') {
      box = `<div class="info" style="border-color:rgba(176,131,240,.5)"><b>In attesa.</b> Parte da sola quando «${esc(t.waitingForTitle)}» è unita.<div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="unwait" data-id="${t.id}"${tipAttr('Non aspettare più', 'La task parte subito dal ramo principale com\'è adesso.')}>Non aspettare più</button></div></div>`;
    } else if (t.st === 'merged') {
      const undo = t.reverted ? '' : t.mergeCommit
        ? `<button class="btn small" data-act="revert" data-id="${t.id}"${tipAttr('Annulla l\'unione', 'Aggiunge un commit che toglie le modifiche di questa task (git revert). La storia resta. Se si intrecciano con lavori arrivati dopo, si ferma senza cambiare niente.')}>↶ Annulla l'unione…</button>`
        : `<span class="faint small"${tipAttr('Annulla l\'unione', 'Si può solo per le task unite dal pannello (da questa versione in poi): di queste so quale commit togliere.')}>Annullare l'unione non è disponibile per questa task</span>`;
      box = t.reverted
        ? `<div class="info" style="border-color:rgba(210,153,34,.5)"><b>Unione annullata</b> ${ago(t.revertedAt)}: le sue modifiche sono state tolte da ${esc(t.base)} con un commit nuovo.</div>`
        : `<div class="info" style="border-color:rgba(63,185,80,.5)"><b>Unita</b> in ${esc(t.base)} ${ago(t.mergedAt)}.<div class="btnrow" style="margin-top:8px">${t.worktree ? `<button class="btn small" data-act="remove" data-id="${t.id}">Togli worktree e ramo</button>` : ''}${undo}</div></div>`;
    }
    const steps = t.phase.map((x, i) => `<li class="${x === 'merged' ? 'done' : x}"><span class="d"></span><span class="name">${PHASES[i]}</span>${x === 'done' ? '<span class="when">fatto</span>' : x === 'run' ? '<span class="when">adesso</span>' : x === 'you' ? '<span class="when">aspetta te</span>' : ''}${t.phaseTimes && t.phaseTimes[i] ? `<span class="when">${dur(t.phaseTimes[i])}</span>` : ''}${i === t.at && s.note && t.st !== 'done' && t.st !== 'merged' ? `<div class="ops">${esc(s.note)}</div>` : ''}</li>`).join('');
    const todoDone = t.todo.filter(x => x.done).length;
    const todo = t.todo.length ? `<div class="sec"><h4>Piano · ${todoDone} di ${t.todo.length}</h4>${bar(100 * todoDone / t.todo.length, 'thin')}<ul class="todo">${t.todo.map(x => `<li class="${x.done ? 'on' : ''}"><span class="cbx">${x.done ? '✓' : ''}</span>${esc(x.text)}</li>`).join('')}</ul></div>` : '';
    const runs = t.testRuns || [], last = runs.slice(-1)[0], busyTests = (p.running || []).includes(t.id);
    const tests = `<div class="sec"><h4>Test</h4>
      ${t.tests ? `<div class="small" style="margin-bottom:6px">Riportati da Claude: <b class="${t.tests.failed ? 'c-red' : 'c-green'}">${t.tests.passed ?? '?'} passati${t.tests.failed ? `, ${t.tests.failed} falliti` : ''}</b>${t.tests.note ? ` · ${esc(t.tests.note)}` : ''}</div>` : ''}
      ${last ? `<div class="trun ${last.ok ? 'ok' : 'ko'}"><b>${last.ok ? '✓ Verdi' : '✕ Rossi'}</b> <span class="muted small">${ago(last.at)} · ${Math.round(last.ms / 1000)} s${last.passed != null ? ` · ${last.passed} passati` : ''}${last.failed ? ` · ${last.failed} falliti` : ''}</span><details><summary class="small">Ultime righe dell'uscita</summary><pre>${esc(String(last.tail || '').split('\n').slice(-30).join('\n'))}</pre></details></div>` : ''}
      ${runs.length > 1 ? `<div class="spark"${tipAttr('Ultime esecuzioni', 'Da sinistra la più vecchia.')}>${runs.map(r => `<i class="${r.ok ? 'ok' : 'ko'}"></i>`).join('')}</div>` : ''}
      <div class="btnrow" style="margin-top:6px">${t.worktree ? `<button class="btn small ${busyTests ? '' : 'primary'}" data-act="runTests" data-id="${t.id}" ${busyTests ? 'disabled' : ''}${tipAttr('Esegui i test', `Esegue «${p.testCommand || 'da impostare'}» nella cartella della task. L'uscita è nel canale Maat Studio.`)}>${busyTests ? '<span class="spin"></span> Test in corso…' : `${ICON.test} Esegui i test`}</button>` : ''}<button class="btn small" data-act="setTestCommand"${tipAttr('Comando dei test', p.testCommandAuto ? 'Riconosciuto da solo. Clic per cambiarlo.' : 'Impostato da te.')}><span class="mono">${esc(p.testCommand || 'imposta il comando')}</span>${p.testCommandAuto && p.testCommand ? ' <span class="faint">auto</span>' : ''}</button></div></div>`;
    const summary = t.summary ? `<div class="sec"><h4>Riassunto di Claude</h4><div class="md small-md">${MD.render(t.summary)}</div></div>` : '';
    const record = t.recordText ? `<div class="sec"><details ${t.st === 'done' ? 'open' : ''}><summary><h4 style="display:inline">Registro</h4></summary><div class="md small-md">${MD.render(t.recordText)}</div><button class="btn small" data-act="record" data-id="${t.id}">Apri nell'editor</button></details></div>` : '';
    const say = t.alive ? `<div class="sec"><h4>Scrivi a Claude</h4><div class="say"><input data-say="${t.id}" placeholder="Una precisazione, un cambio di rotta… Invio per inviare"><button class="btn small" data-say-send="${t.id}">Invia</button>${micBtn('task', t.id, 'Parla')}</div></div>` : '';
    const oop = (t.outOfPlan || []).length && t.st !== 'merged' ? `<div class="oop"${tipAttr('Fuori dal piano', 'Il piano di Maat non elencava questi file. Può essere giusto (un test, una correzione vicina) oppure un allargamento non chiesto: guardali prima di unire.')}><b>${plural(t.outOfPlan.length, 'file fuori dal piano', 'file fuori dal piano')}</b> ${t.outOfPlan.slice(0, 4).map(f => `<a class="mono tlink" data-act="openFile" data-id="${t.id}" data-arg="${esc(f)}">${esc(f.split('/').pop())}</a>`).join(', ')}${t.outOfPlan.length > 4 ? ` e altri ${t.outOfPlan.length - 4}` : ''}</div>` : '';
    return `${box}${altsBox(p, t)}${oop}${summary}${todo}<div class="sec"><h4>Percorso</h4><ul class="steps">${steps}</ul></div>${tests}${record}${say}
      <div class="sec btnrow">
        ${t.worktree ? `<button class="btn small" data-act="terminal" data-id="${t.id}">Terminale</button><button class="btn small" data-act="diff" data-id="${t.id}">Differenze</button><button class="btn small" data-act="openFolder" data-id="${t.id}"${tipAttr('Apri cartella', 'Apre il worktree della task in una nuova finestra di VS Code.')}>Apri cartella</button>` : ''}
        ${t.mode === 'free' && t.st !== 'done' && t.worktree ? `<button class="btn small" data-act="review" data-id="${t.id}"${tipAttr('Revisione', 'Lancia /maat:review nel terminale della task.')}>Revisione</button><button class="btn small" data-act="markDone" data-id="${t.id}">Segna fatta</button>` : ''}
        ${t.st !== 'merged' && t.altState !== 'superseded' && t.worktree ? `<button class="btn small" data-act="alt" data-id="${t.id}"${tipAttr('Seconda proposta', 'Un\'altra sessione di Claude lavora sulla stessa richiesta, in un worktree suo, con approccio libero. Quando sono pronte le confronti e tieni la migliore.')}>${(t.alts || []).length ? '+ Altra proposta' : '+ Seconda proposta'}</button>` : ''}
        ${t.st !== 'merged' ? `<button class="btn small" data-act="waitFor" data-id="${t.id}"${tipAttr('Aspetta un\'altra task', 'Questa task non verrà unita prima di quella scelta.')}>Aspetta…</button>` : ''}
        <button class="btn small" data-act="preview" data-id="${t.id}"${tipAttr('Anteprima', t.preview ? `Apre ${t.preview} dentro VS Code.` : 'Imposta l\'indirizzo dell\'app avviata da questa task.')}>Anteprima</button>
        <span class="grow"></span><span class="danger-zone">${t.alive ? `<button class="btn small" style="color:var(--red)" data-act="stop" data-id="${t.id}"${tipAttr('Ferma Claude', 'Chiude il terminale di Claude per questa task. Il worktree resta com\'è.')}>Ferma</button>` : ''}
        ${t.st !== 'merged' ? `<button class="btn small" style="color:var(--red)" data-act="remove" data-id="${t.id}"${tipAttr('Elimina task', 'Rimuove worktree e ramo. Chiede conferma, e una seconda se ci sono modifiche non unite.')}>Elimina</button>` : ''}</span>
      </div>`;
  }
  // Numero della proposta (1, 2, …) accanto al titolo, che troncato sarebbe uguale per tutte.
  function altNum(p, t) {
    if (!(t.alts || []).length) return '';
    const root = t.altOf || t.id;
    const n = p.tasks.filter(x => (x.altOf || x.id) === root).sort((a, b) => a.created - b.created).indexOf(t) + 1;
    return `<span class="altn"${tipAttr(`Proposta ${n}`, 'Una delle proposte per la stessa richiesta.')}>P${n}</span>`;
  }
  // Proposte della stessa richiesta, una sotto l'altra: numeri, prima frase del riassunto, «Tieni questa».
  function altsBox(p, t, wide) {
    if (!(t.alts || []).length) return '';
    const group = [t, ...t.alts.map(id => p.tasks.find(x => x.id === id)).filter(Boolean)].sort((a, b) => a.created - b.created);
    const test = x => { const r = (x.testRuns || []).slice(-1)[0]; return r ? `<span class="${r.ok ? 'c-green' : 'c-red'}">${r.ok ? '✓ test verdi' : '✕ test rossi'}</span>` : x.tests ? `<span class="${x.tests.failed ? 'c-red' : 'c-green'}">${x.tests.passed ?? '?'} test ok${x.tests.failed ? `, ${x.tests.failed} ko` : ''}</span>` : '<span class="faint">test: —</span>'; };
    const first = md => { const x = String(md || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim(); const m = x.match(/^.{1,160}?[.!?](\s|$)/); return m ? m[0].trim() : x.slice(0, 160); };
    const C = t.compare;
    const open = group.filter(x => x.st !== 'merged' && x.worktree).length;
    const ask = t.comparing
      ? `<div class="altask"><span class="spin"></span> Claude sta confrontando le proposte… <button class="btn small ghost" data-act="compare" data-id="${t.id}">Terminale</button></div>`
      : open >= 2 ? `<div class="altask"><button class="btn small" data-act="compare" data-id="${t.id}"${tipAttr('Fatti consigliare', 'Una sessione di Claude legge le differenze di ogni proposta, in sola lettura, e scrive quale consiglia e perché.')}>✦ ${C ? 'Chiedi un nuovo confronto' : 'Fatti consigliare'}</button>${C ? `<span class="faint small">verdetto di ${ago(C.at)}</span>` : '<span class="faint small">Claude legge le differenze e ti dice quale tenere</span>'}</div>` : '';
    const verdict = C ? `<details class="altv" ${t.comparing ? '' : 'open'}><summary><b>Verdetto di Claude</b>${C.pick ? ` · consiglia la proposta ${C.pick}` : ''}</summary><div class="md small-md">${MD.render(C.text.replace(/^\s*\**Consiglio:?\**[^\n]*\n?/i, ''))}</div></details>` : '';
    const cards = group.map((x, i) => {
      const st = ds(x);
      const nf = x.files.filter(f => !f.planned).length, oop = (x.outOfPlan || []).length;
      const btn = x.st === 'merged' ? '<span class="c-green small">✓ tenuta</span>'
        : x.st === 'done' && x.altState === 'choose' ? `<button class="btn small primary" data-act="keepAlt" data-id="${x.id}"${tipAttr('Scegli e unisci', `Unisce questa proposta in ${esc(x.base || 'main')} dopo la solita conferma. Poi ti chiede se scartare le altre: worktree e ramo eliminati.`)}>Scegli e unisci…</button>`
        : x.altState === 'superseded' ? `<button class="btn small" data-act="remove" data-id="${x.id}">Scarta</button>`
        : `<span class="muted small">${esc(x.st === 'run' && x.idleMin ? `ferma da ${x.idleMin} min` : STLABEL[ds(x)])} · ${x.percent}%</span>`;
      const rec = C && C.pick === i + 1;
      return `<div class="altc ${x.id === t.id ? 'me' : ''} ${rec ? 'altc-rec' : ''}"><div class="altc-h"><span class="dot s-${st}"></span><b ${x.id === t.id ? '' : `class="tlink" data-task="${x.id}" data-project="${esc(p.repo)}"`}>Proposta ${i + 1}</b>${rec ? '<span class="altrec">consigliata da Claude</span>' : ''}${x.id === t.id && !wide ? '<span class="altme">questa</span>' : ''}<span class="grow"></span>${x.worktree && x.st !== 'merged' ? `<button class="btn small ghost" data-act="diff" data-id="${x.id}">Differenze</button>` : ''}${btn}</div>
        ${x.summary ? `<div class="small altc-s">${esc(first(x.summary))}</div>` : ''}
        <div class="small altc-n">${plural(nf, 'file', 'file')} · <span class="c-green">+${x.adds || 0}</span> <span class="c-red">−${x.dels || 0}</span> · ${test(x)}${oop ? ` · <span class="c-amber"${tipAttr('Fuori dal piano', x.outOfPlan.join(', '))}>${oop} fuori piano</span>` : ''}</div></div>`;
    }).join('');
    const sup = t.altState === 'superseded' ? `<div class="small c-amber" style="margin-bottom:6px">È stata unita «${esc(t.supersededBy)}»: questa proposta non serve più.</div>` : '';
    return `<div class="sec alts"><h4>Proposte a confronto · ${group.length}</h4>${sup}<div class="${wide ? 'altgrid' : ''}">${cards}</div>${ask}${verdict}
      <div class="faint small" style="margin-top:6px">Ognuna lavora nel suo worktree, senza disturbare le altre. Leggi i riassunti, guarda le differenze, poi scegli la migliore: verrà unita, e le altre si possono scartare.</div></div>`;
  }
  function filesTab(p, t) {
    const ovFiles = new Set(p.links.filter(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id)).flatMap(l => l.files));
    const other = f => { const l = p.links.find(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id) && l.files.includes(f)); return l ? (p.tasks.find(x => x.id === (l.a === t.id ? l.b : l.a)) || {}).title : ''; };
    const max = Math.max(1, ...t.files.map(f => (f.add || 0) + (f.del || 0)));
    const list = t.files.length ? `<ul class="files">${t.files.map(f => `<li ${f.planned ? 'class="static"' : `data-act="openFile" data-id="${t.id}" data-arg="${esc(f.file)}"`}${f.planned ? tipAttr('Previsto dal piano', 'Non ancora modificato.') : tipAttr('Confronto', `Apre ${f.file} accanto alla versione di ${t.base}.`)}><span class="st ${f.planned ? 'P' : f.status}">${f.planned ? '○' : f.status}</span><span class="mono grow ell">${esc(f.file)}</span>${ovFiles.has(f.file) ? `<span class="ov"${tipAttr('File in comune', `Anche in «${other(f.file)}»`)}>⚠</span>` : ''}${(t.outOfPlan || []).includes(f.file) ? `<span class="oopchip"${tipAttr('Fuori dal piano', 'Il piano di Maat non prevedeva questo file.')}>fuori piano</span>` : ''}${f.add != null ? `<span class="ns"><span class="c-green">+${f.add}</span> <span class="c-red">−${f.del || 0}</span></span><span class="nbar"><i class="a" style="width:${36 * (f.add || 0) / max}px"></i><i class="d" style="width:${36 * (f.del || 0) / max}px"></i></span>` : ''}</li>`).join('')}</ul>
      <div class="faint small" style="margin-top:6px">M modificato · A aggiunto · D cancellato · ○ previsto dal piano · clic per il confronto</div>` : '<div class="muted">Ancora nessun file cambiato.</div>';
    // Con chi e in che ordine: la prima nell'ordine di unione va unita per prima.
    const ovl = p.links.filter(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id)).map(l => ({ o: p.tasks.find(x => x.id === (l.a === t.id ? l.b : l.a)), files: l.files })).filter(x => x.o);
    const pos = id => { const i = p.order.indexOf(id); return i < 0 ? 999 : i; };
    const ovText = ovl.map(({ o, files }) => `<div>${plural(files.length, 'file', 'file')} in comune con <a class="tlink" data-task="${o.id}">${esc(o.title)}</a>: ${pos(o.id) === pos(t.id) ? 'decidi tu quale unire prima' : pos(o.id) < pos(t.id) ? 'unisci prima quella' : 'questa va unita per prima'}.</div>`).join('');
    return `${ovl.length ? `<div class="info warnbox" style="margin-bottom:10px">⚠ ${ovText}<button class="link small" data-goview="merge"${tipAttr('Ordine di unione', 'La scheda Unioni mostra l\'ordine consigliato e la simulazione di ogni unione.')}>Vedi l'ordine di unione →</button></div>` : ''}
      <div class="small" style="margin-bottom:8px"><b>${plural(t.files.filter(f => !f.planned).length, 'file cambiato', 'file cambiati')}</b> · <span class="c-green">+${t.adds || 0}</span> <span class="c-red">−${t.dels || 0}</span>${(t.outOfPlan || []).length ? ` · <span class="c-amber">${t.outOfPlan.length} fuori dal piano</span>` : ''}</div>${list}
      ${(t.commits || []).length ? `<div class="sec"><h4>Commit · ${t.commits.length}</h4><ul class="commits">${t.commits.map(c => `<li><span class="mono faint">${esc(c.hash)}</span><span class="grow">${esc(c.subject)}</span><span class="faint small">${ago(c.at)}</span></li>`).join('')}</ul></div>` : '<div class="faint small" style="margin-top:10px">Nessun commit ancora: le modifiche sono nella cartella della task. All\'unione vengono salvate in un commit.</div>'}`;
  }
  function historyTab(t) {
    const tot = t.phaseTimes.reduce((a, b) => a + b, 0);
    const times = tot ? `<div class="sec"><h4>Tempo per fase · ${dur(tot)}</h4><div class="ptimes">${t.phaseTimes.map((ms, i) => ms ? `<div${tipAttr(PHASES[i], dur(ms))} style="flex:${ms}" class="pt${i}"><span>${ms / tot > 0.14 ? esc(PHASES[i]) : ''}</span></div>` : '').join('')}</div></div>` : '';
    return `${times}<div class="sec"><h4>Eventi</h4>${t.events.length ? timeline([...t.events].reverse(), false) : '<div class="muted">Ancora nessun evento registrato.</div>'}</div>
      <div class="kv" style="margin-top:14px"><span>Aperta</span><b>${new Date(t.created).toLocaleString('it-IT')}</b><span>Worktree</span><b class="mono" style="word-break:break-all">${esc(t.worktree || '— (si crea alla partenza)')}</b>${t.depth ? `<span>Domande</span><b>${esc(DEPTH[t.depth] ? DEPTH[t.depth][0] : t.depth)}</b>` : ''}</div>`;
  }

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
    if (p && !selTask && ['flow', 'merge', 'prev', 'overview'].includes(view)) { const pick = p.tasks.find(t => t.st === 'you') || p.tasks.find(t => t.st !== 'merged'); selTask = pick ? pick.id : null; }
    persist();
    const app = document.getElementById('app');
    if (!app.__built) { app.innerHTML = '<aside class="side" id="side"></aside><main><div id="head"></div><section class="view" id="main"></section></main><aside class="detail" id="detail"></aside>'; app.__built = true; app.className = 'app'; }
    const withDetail = p && ['flow', 'merge', 'prev', 'overview'].includes(view) && selTask && task(selTask) && projOfTask(selTask) === p;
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
    const mainEl = document.getElementById('main');
    mainEl.classList.toggle('wide', view === 'studio' || view === 'draft');
    setHTML(mainEl, (view !== 'welcome' ? choiceBar(data.setup || {}) : '') + main);
    const g = document.querySelector('#mgraph g[data-vb]'); if (g) g.parentNode.setAttribute('viewBox', g.dataset.vb);
    setHTML(document.getElementById('detail'), withDetail ? detailView() : '');
    if (view === 'flow') requestAnimationFrame(drawLinks);
    if (studio && studio.focus && view === 'studio') { const el = document.querySelector(`[data-f="${studio.focus}"]`); studio.focus = null; if (el) { el.focus(); autoGrow(el); } }
    document.querySelectorAll('textarea').forEach(autoGrow);
    markMic(); markMicState();
    markDictable();
  }
  function autoGrow(el) { if (el.tagName !== 'TEXTAREA' || el.classList.contains('big-ta')) return; el.style.height = 'auto'; el.style.height = Math.min(600, el.scrollHeight + 2) + 'px'; }
  function toast(text, ms) { const t = document.getElementById('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), ms || 2600); }
  const rerenderMain = () => { document.getElementById('main').__force = true; render(); };

  // ---------- studio: salvataggio e invio ----------
  let saveTimer, predictTimer;
  function studioChanged(immediate) {
    persist();
    clearTimeout(saveTimer);
    const p = proj();
    if (!p || !studio) return;
    // Si salva la specifica di adesso, anche se nel frattempo l'editor si chiude; una nuova ancora vuota non diventa bozza.
    const st = studio;
    const go = () => { if (!st.id && !Q.fullText(st).trim()) return; send('saveDraft', { project: p.repo, tmp: st.tmp, draft: { id: st.id || undefined, kind: st.kind, fields: st.fields, free: st.free, depth: st.depth } }); };
    if (immediate) go(); else saveTimer = setTimeout(go, 700);
    clearTimeout(predictTimer);
    predictTimer = setTimeout(() => send('predict', { project: p.repo, request: Q.fullText(studio) }), 400);
  }
  function refreshStudioSide() {
    // il lato destro (qualità, suggerimenti) si aggiorna mentre scrivi, senza toccare il campo in cui scrivi
    const p = proj(); if (!p || view !== 'studio') return;
    const tmp = document.createElement('div'); tmp.innerHTML = studioView(p);
    const side = document.querySelector('.sside'), nside = tmp.querySelector('.sside');
    if (side && nside) side.innerHTML = nside.innerHTML;
    const ws = document.getElementById('where-sugg'), nws = tmp.querySelector('#where-sugg');
    if (ws && nws) ws.innerHTML = nws.innerHTML;
    document.getElementById('main').__h = '\u0000modificato';
  }
  function studioGo() {
    const s = studio, p = proj();
    if (!s || !p) return;
    if (!Q.fullText(s).trim()) { toast('Scrivi almeno l\'idea, anche in una riga'); return; }
    const q = Q.analyze(s);
    const how = s.how || q.advice.how;
    const other = hits[0] ? hits[0].task : null;
    clearTimeout(saveTimer);
    act('specStart', null, { draft: { id: s.id || undefined, kind: s.kind, fields: s.fields, free: s.free, depth: s.depth }, how, depth: s.depth, mode: s.mode, start: other ? s.start : 'go', other });
    studio = null; view = how === 'task' ? 'flow' : 'specs'; render();
  }
  function applyTemplate(k) {
    const t = Q.TEMPLATES[k]; if (!t) return;
    const f = studio.fields, filled = ['goal', 'behaviour', 'outOfScope'].some(x => (f[x] || '').trim()) || (f.criteria || []).some(c => c.trim());
    const go = () => { Object.assign(f, JSON.parse(JSON.stringify(t.fields))); if (!f.title) studio.focus = 'title'; else studio.focus = 'goal'; studioChanged(); rerenderMain(); };
    if (filled) { modal(`Sostituire il testo dei campi con il modello «${t.label}»?`, 'Il titolo resta. Il resto viene sostituito dalla traccia del modello.', 'Sostituisci', go); } else go();
  }
  function modal(title, text, okLabel, fn) {
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${esc(title)}</h3><div class="muted" style="margin-top:6px">${esc(text)}</div><div class="end"><button class="btn" data-modal="no">Annulla</button><button class="btn primary" data-modal="ok">${esc(okLabel)}</button></div></div></div>`;
    el.onclick = e => { const b = e.target.closest('[data-modal]'); if (!b && e.target.classList.contains('modal-bg')) { el.innerHTML = ''; return; } if (!b) return; el.innerHTML = ''; if (b.dataset.modal === 'ok') fn(); };
  }
  function promptModal(title, text, okLabel, fn, initial = '', allowEmpty = false) {
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${esc(title)}</h3><div class="muted" style="margin:6px 0 10px">${esc(text)}</div><textarea id="pm" rows="${initial ? 8 : 4}" style="width:100%">${esc(initial)}</textarea><div class="end"><button class="btn" data-modal="no">Annulla</button><button class="btn primary" data-modal="ok">${esc(okLabel)}</button></div></div></div>`;
    const ta = document.getElementById('pm'); ta.focus();
    el.onclick = e => { const b = e.target.closest('[data-modal]'); if (!b) return; const v = ta.value; el.innerHTML = ''; if (b.dataset.modal === 'ok' && (v.trim() || allowEmpty)) fn(v); };
  }

  // ---------- benvenuto: i tre passi per cominciare ----------
  // ---------- Configurazione: Claude Code e Codex, ognuno con i suoi passi; ne basta uno ----------
  let setupLive = {}, setupRunning = '', setupError = '';
  const ENG_ACCOUNT = { claude: 'account claude.ai (Anthropic)', codex: 'account ChatGPT (OpenAI) · beta' };
  function engBlock(id, st) {
    const e = (st.engines || {})[id] || {};
    const live = k => setupLive[id + ':' + k] || {};
    const state = (k, done) => done === true || live(k).state === 'ok' ? 'ok' : live(k).state === 'run' ? 'run' : done === false ? 'todo' : k === 'login' && e.loginCheck === 'unknown' ? 'unk' : 'chk';
    const steps = [
      ['claude', e.label || id, e.claude, id === 'codex' ? 'L\'estensione di Codex e il suo programma.' : 'L\'estensione di Claude Code: lavora nel terminale di VS Code.', 'La installo dalle estensioni di VS Code.'],
      ['login', e.loginTitle || 'Accesso', e.login, id === 'claude' && e.login && e.method && e.method !== 'claude.ai' ? `Fatto con «${e.method}»: per il microfono di Claude serve l'account claude.ai.` : `Con il tuo ${ENG_ACCOUNT[id].replace(' · beta', '')}: è l'unica cosa che fai tu, nel browser.`, 'Apro il browser e aspetto che tu finisca.'],
      ['maat', `Maat ${e.maatMin || ''}`, e.maat, e.maat ? `Installato (${e.maatVersion}), per tutti i tuoi progetti.` : e.maatVersion ? `Hai la ${e.maatVersion}: la aggiorno.` : 'Il metodo: piano, revisione indipendente, prova reale.', 'Lo installo per te: nessun file del progetto cambia.'],
    ];
    const ico = { ok: '✓', run: '<span class="spin"></span>', chk: '<span class="spin"></span>', todo: '', unk: '?' };
    const UNK = `Non riesco a leggerlo da ${e.label || id}: lo verifico io quando configuri.`;
    const cards = steps.map(([k, title, done, txt, how], i) => { const s0 = state(k, done); return `<div class="wstep w-${s0}"><div class="wico">${ico[s0] || i + 1}</div><div class="grow"><b>${esc(title)}</b><div class="small muted">${esc(s0 === 'run' && live(k).text ? live(k).text : s0 === 'unk' ? UNK : txt)}</div>${s0 === 'unk' ? `<button class="btn small" data-act="envRecheck" data-engine="${id}" style="margin-top:6px"${tipAttr('Ricontrolla', 'Chiedo di nuovo lo stato dell\'accesso e ti dico cosa risulta.')}>Ricontrolla</button>` : ''}${s0 === 'todo' ? `<div class="small faint">${esc(how)}</div>` : ''}</div><span class="wst small">${s0 === 'ok' ? 'pronto' : s0 === 'run' ? 'in corso…' : s0 === 'todo' ? 'da fare' : s0 === 'unk' ? 'da verificare' : 'sto controllando…'}</span></div>`; }).join('');
    const inUse = st.engine === id, running = setupRunning === id;
    const anyReady = ['claude', 'codex'].some(k => ((st.engines || {})[k] || {}).ready);
    const tag = e.ready ? (inUse ? '<span class="etag on">✓ in uso</span>' : `<button class="btn small" data-act="setEngine" data-engine="${id}"${tipAttr('Usa questo motore', 'Le specifiche e le task nuove partono con questo. Quelle già avviate restano con il loro.')}>Usa questo</button>`) : inUse && !anyReady ? '<span class="etag">scelto</span>' : '';
    const cta = e.ready ? `<div class="small c-green weready">✓ Pronto${inUse ? ' · è il motore in uso' : ''}</div>`
      : `<button class="btn ${!anyReady && inUse ? 'primary' : ''} wgo" data-act="setup" data-engine="${id}"${setupRunning ? ' disabled' : ''}>${running ? '<span class="spin"></span> Configuro…' : `✦ Configura ${esc(e.label || id)} automaticamente`}</button>`;
    const manual = e.ready ? '' : `<details class="small wmanual"><summary>Preferisco farlo a mano</summary><div class="muted">In un terminale, dopo aver installato ${esc(e.label || id)} e fatto l'accesso (${id === 'codex' ? 'codex login' : 'claude auth login'}):</div>${(e.install || []).map(c => `<div class="cmdrow"><code class="mono">${esc(c)}</code><button class="btn small" data-copy="${esc(c)}">Copia</button></div>`).join('')}</details>`;
    return `<div class="weng ${inUse ? 'use' : ''}"><div class="wengh"><b>${esc(e.label || id)}</b><span class="small muted">${ENG_ACCOUNT[id]}</span><span class="grow"></span>${tag}</div><div class="wsteps">${cards}</div>${cta}${manual}</div>`;
  }
  function choiceBar(st) {
    if (!st.needChoice) return '';
    return `<div class="wchoose"><div class="grow"><b>Hai configurato sia Claude Code sia Codex.</b><div class="small muted">Quale usi di default per le specifiche e le task nuove? Lo cambi quando vuoi da Configurazione.</div></div><button class="btn primary" data-act="setEngine" data-engine="claude">Claude Code</button><button class="btn primary" data-act="setEngine" data-engine="codex">Codex</button></div>`;
  }
  // Il microfono dei campi: quale si usa e perché, e la scelta in un clic.
  function dictBlock(st) {
    const d = st.dictation; if (!d) return '';
    const opts = [['auto', 'Automatico', 'Segue il motore: Claude → microfono di Claude, Codex → OpenAI. Se non si può, la riserva.'],
      ['claude', 'Claude', 'Il microfono di Claude Code (account claude.ai). Nessun token: il testo non arriva al modello.'],
      ['openai', 'OpenAI', 'gpt-transcribe con la tua chiave API: si paga a minuto (pochi centesimi).'],
      ...(d.windows ? [['windows', 'Windows', 'La dettatura di Windows (Win+H): scrive direttamente nel campo. Gratuita.']] : []),
      ['vscode', 'VS Code', 'La dettatura di VS Code, in un editor accanto.']];
    const chips = opts.map(([id, lab, tipx]) => d.setting === id ? `<span class="etag on"${tipAttr(lab, tipx)}>✓ ${lab}</span>` : `<button class="btn small" data-act="setDictation" data-id="${id}"${tipAttr(lab, tipx)}>${lab}</button>`).join('');
    const key = `<button class="btn small ghost" data-act="setOpenAIKey">${d.hasKey ? 'Cambia la chiave OpenAI' : 'Imposta la chiave OpenAI'}</button>`;
    return `<div class="weng wdict"><div class="wengh"><b>🎙 Microfono nei campi</b><span class="small muted">in uso: <b>${esc(d.label)}</b> · ${esc(d.why)}</span></div>
      <div class="small muted">Clic sul 🎙 di un campo, parla, clic di nuovo (o Invio): il testo arriva nel campo. Esc annulla.</div>
      <div class="wdchips">${chips}${key}</div></div>`;
  }
  function welcomeView() {
    const st = data.setup || {};
    const ready = st.ready;
    const proj = st.project ? '' : `<div class="wstep w-todo"><div class="wico">+</div><div class="grow"><b>Un progetto</b><div class="small muted">Apri in VS Code la cartella di un repository git, o sceglila qui.</div></div><button class="btn small" data-act="addProject">Scegli la cartella…</button></div>`;
    const main = ready ? `<div class="wcta"><button class="btn primary big-cta" data-act="newSpec">Scrivi una specifica →</button><div class="small muted wnote">Motore in uso: <b>${esc(st.engineLabel || '')}</b>. Puoi anche dettarla: clic in un campo, poi 🎙.</div></div>` : '';
    return `<div class="welcome">
      <div class="wintro muted">Basta <b>uno</b> dei due per cominciare: <b>Claude Code</b> (account claude.ai) oppure <b>Codex</b> (account ChatGPT). Se li configuri entrambi, scegli quale usare di default; quelle già avviate restano con il loro.</div>
      ${choiceBar(st)}
      <div class="wengs">${engBlock('claude', st)}${engBlock('codex', st)}</div>
      ${dictBlock(st)}
      ${proj ? `<div class="wsteps">${proj}</div>` : ''}
      ${setupError ? `<div class="info small werr">${esc(setupError)}</div>` : ''}
      ${main}
      ${ready ? '' : '<div class="wlater"><button class="btn small ghost" data-act="welcomeLater">Più tardi</button></div>'}
    </div>`;
  }

  // ---------- dettatura in ogni campo ----------
  // Il campo con il cursore mostra 🎙 nell'angolo: la dettatura di VS Code (sul PC) scrive in un editor accanto, poi il
  // testo torna qui. Il campo si ritrova con un selettore fatto dei suoi attributi, perché il pannello si ridisegna.
  const DICT_ATTRS = ['f', 'crit', 'say', 'anote', 'qtext'];
  const kebab = k => k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  function dictTarget(el) {
    if (!el || !['TEXTAREA', 'INPUT'].includes(el.tagName) || (el.tagName === 'INPUT' && el.type && el.type !== 'text')) return null;
    if (el.id === 'pm') return { sel: '#pm', label: (document.querySelector('.modal h3') || {}).textContent || 'Testo' };
    const k = DICT_ATTRS.find(a => el.dataset[a] !== undefined); if (!k) return null;
    const v = el.dataset[k], q = (x, a) => `[data-${a}${x ? `="${CSS.escape(x)}"` : ''}]`;
    let sel = q(v, kebab(k));
    const qc = el.closest('[data-q]'), form = el.closest('[data-form]');
    if (qc) sel = q(qc.dataset.q, 'q') + ' ' + sel;
    if (form) sel = q(form.dataset.form, 'form') + ' ' + sel;
    const fl = el.closest('.field'), lab = fl && fl.querySelector('label');
    const label = (qc && qc.querySelector('.qt') ? qc.querySelector('.qt').textContent : lab ? lab.childNodes[0].textContent : el.placeholder || 'Testo').trim();
    return { sel, label: label.length > 48 ? label.slice(0, 46) + '…' : label };
  }
  // Ogni campo dove si può dettare mostra sempre un 🎙 tenue nell'angolo (si vede senza cercarlo); un clic lì detta subito.
  function markDictable() { document.querySelectorAll('textarea, input').forEach(el => el.classList.toggle('dictable', !!dictTarget(el))); }
  const onDictIcon = (el, e) => { const r = el.getBoundingClientRect(); return e.clientX > r.right - 32 && e.clientY < r.top + 28; };
  function startDictate(el) {
    const t = dictTarget(el); if (!t) return;
    send('action', { action: 'dictate', project: '', arg: { sel: t.sel, label: t.label, text: el.value, project: selProject !== '*' ? selProject : (proj() ? proj().repo : '') } });
  }
  // Stato del microfono (dall'estensione): il campo che ascolta pulsa, quello che trascrive gira.
  let mic = { sel: null, state: null };
  const micEl = () => mic.sel && document.querySelector(mic.sel);
  function markMicState() {
    document.querySelectorAll('.mic-listen, .mic-work').forEach(e => e.classList.remove('mic-listen', 'mic-work'));
    const el = micEl(); if (!el) return;
    el.classList.add(mic.state === 'listening' ? 'mic-listen' : 'mic-work');
  }
  function micClick(el) {
    const t = dictTarget(el);
    if (t && mic.sel === t.sel && mic.state) { if (mic.state === 'listening') send('action', { action: 'dictateStop', project: '', arg: null }); return; }
    startDictate(el);
  }
  document.addEventListener('mousedown', e => {
    const el = e.target; if (!el.classList || !el.classList.contains('dictable') || !onDictIcon(el, e)) return;
    e.preventDefault(); el.focus(); micClick(el);
  });
  // mentre ascolta: Invio finisce, Esc annulla (nel campo che ascolta)
  document.addEventListener('keydown', e => {
    if (!mic.state) return;
    const el = micEl(); if (!el || e.target !== el) return;
    if (e.key === 'Enter' && mic.state === 'listening' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); send('action', { action: 'dictateStop', project: '', arg: null }); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); send('action', { action: 'dictateCancel', project: '', arg: null }); }
  }, true);
  document.addEventListener('mousemove', e => { const el = e.target; if (el.classList && el.classList.contains('dictable')) el.classList.toggle('dict-hot', onDictIcon(el, e)); });
  const fab = document.createElement('button');
  fab.className = 'dfab'; fab.type = 'button'; fab.innerHTML = ICON.mic; fab.setAttribute('aria-label', 'Detta in questo campo');
  fab.title = "Detta in questo campo: clic, parla, clic di nuovo (o Invio)";
  document.body.appendChild(fab);
  let fabFor = null;
  function placeFab(el) {
    const t = dictTarget(el); if (!t) { fab.classList.remove('on'); fabFor = null; return; }
    const r = el.getBoundingClientRect();
    fab.style.left = (r.right - 28) + 'px'; fab.style.top = (r.top + 4) + 'px';
    fab.classList.add('on'); fabFor = el;
  }
  document.addEventListener('focusin', e => placeFab(e.target));
  document.addEventListener('focusout', () => setTimeout(() => { if (document.activeElement !== fabFor) { fab.classList.remove('on'); fabFor = null; } }, 0));
  window.addEventListener('scroll', () => { if (fabFor) placeFab(fabFor); }, true);
  fab.addEventListener('mousedown', e => e.preventDefault()); // il cursore resta nel campo
  fab.addEventListener('click', () => { if (fabFor) micClick(fabFor); });
  function dictated(m) {
    const el = document.querySelector(m.sel);
    if (!el) { toast('Il campo non c\'è più: il testo dettato è negli appunti', 5000); send('action', { action: 'copy', project: '', arg: { text: m.text } }); return; }
    el.value = m.append && el.value.trim() ? el.value.replace(/\s*$/, el.tagName === 'TEXTAREA' ? '\n' : ' ') + m.text : m.text;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.focus();
    el.classList.add('just-dictated'); setTimeout(() => el.classList.remove('just-dictated'), 900);
    el.selectionStart = el.selectionEnd = el.value.length;
    toast(m.append ? 'Aggiunto: continua a parlare, o scegli un altro campo' : 'Testo dettato inserito');
  }
  // Il campo che riceve il microfono di Claude resta segnato, anche dopo che il pannello si ridisegna.
  let micSel = null;
  function markMic() { document.querySelectorAll('.mic-target').forEach(e => e.classList.remove('mic-target')); const el = micSel && document.querySelector(micSel); if (el) el.classList.add('mic-target'); }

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
    const el = document.querySelector(`[data-say="${id}"]`); if (!el || !el.value.trim()) return;
    act('say', id, { text: el.value }, projOfTask(id).repo); el.value = '';
  }
  function sendForm(key) {
    const [target, id] = key.split(':'), fm = formOf(target, id);
    const item = target === 'draft' ? draft(id) : task(id); if (!item) return;
    const p = target === 'draft' ? projOfDraft(id) : projOfTask(id);
    if (!item.questions.length && !(item.ideas || []).length && !fm.note.trim()) { toast('Scrivi la risposta nel campo, o usa il terminale'); return; }
    const go = () => {
      // Il modulo si svuota solo quando l'estensione conferma l'invio (answersSent): se fallisce, il testo resta.
      sending[key] = setTimeout(() => { delete sending[key]; rerenderMain(); }, 20000);
      rerenderMain();
      act('answers', null, { target, id, answers: fm.answers, extra: { ideas: fm.ideas, suggestions: fm.suggestions, note: fm.note } }, p.repo);
    };
    const open = formGaps(item, fm);
    if (!open.length) return go();
    confirmModal(`${open.length === 1 ? open[0] : `${open.length} risposte mancano`}`, `${open.length > 1 ? open.map(x => '· ' + x).join('\n') + '\n\n' : ''}Per quello che manca Claude sceglie la strada che consiglia. Vuoi inviare lo stesso?`, 'Invia lo stesso', go);
  }
  const sending = {};
  // Cosa resta senza risposta: domande e, nelle specifiche, la scelta della strada.
  function formGaps(item, fm) {
    const out = [];
    const qs = item.questions || [];
    const left = qs.filter(q => { const a = fm.answers[q.id] || {}; return !(a.decide || (a.choice && a.choice.length) || (a.text && a.text.trim())); }).length;
    if (left) out.push(left === 1 ? '1 domanda senza risposta' : `${left} domande senza risposta`);
    if ((item.ideas || []).length && !fm.ideas.length) out.push('nessuna strada scelta');
    return out;
  }
  function confirmModal(title, text, okLabel, fn) {
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${esc(title)}</h3><div class="muted" style="margin:6px 0 14px;white-space:pre-line">${esc(text)}</div><div class="end"><button class="btn" data-modal="no">Torna alle domande</button><button class="btn primary" data-modal="ok">${esc(okLabel)}</button></div></div></div>`;
    el.querySelector('[data-modal="ok"]').focus();
    el.onclick = e => { const b = e.target.closest('[data-modal]'); if (!b) return; el.innerHTML = ''; if (b.dataset.modal === 'ok') fn(); };
  }

  document.addEventListener('click', e => {
    const T = e.target;
    touch();
    if (T.closest('[data-away-ok]')) { awayFrom = awayTo = null; persist(); return render(); }
    if (T.closest('[data-focus]')) return openFocus();
    const fs = T.closest('[data-focus-step]'); if (fs) { focusI += Number(fs.dataset.focusStep); return rerenderDetailOrMain(); }
    const fg = T.closest('[data-focus-go]'); if (fg) { focusI = Number(fg.dataset.focusGo); return rerenderDetailOrMain(); }
    if (T.closest('[data-focus-open]')) { const it = inboxItems()[focusI]; if (it) { selProject = it.p.repo; if (it.task) { selTask = it.task; view = 'flow'; } else if (it.draft) { selDraft = it.draft; view = 'draft'; } else view = 'overview'; return render(); } }
    const nav = T.closest('[data-nav]'); if (nav) { selProject = '*'; view = nav.dataset.nav; return render(); }
    const gv = T.closest('[data-goview]'); if (gv) { view = gv.dataset.goview; return render(); }
    const tb = T.closest('#tabs button'); if (tb) { view = tb.dataset.v; if (view !== 'studio') studio = null; return render(); }
    const dt = T.closest('[data-dtab]'); if (dt && !dt.disabled) { dtab = dt.dataset.dtab; document.getElementById('detail').__force = true; return render(); }
    const tf = T.closest('[data-tasks]'); if (tf) { selProject = '*'; view = 'tasks'; tasksFilter = tf.dataset.tasks; persist(); return render(); }
    const fl = T.closest('[data-filter]'); if (fl) { actFilter = fl.dataset.filter; return render(); }
    // studio
    if (studio && view === 'studio') {
      const k = T.closest('[data-kind]'); if (k) { if (k.dataset.kind === 'free' && studio.kind !== 'free' && !studio.free.trim()) studio.free = Q.compose({ kind: 'guided', fields: { ...studio.fields, title: '' } }).replace(/^# .*\n\n?/, '').replace(/^# Senza titolo\n\n?/, ''); studio.kind = prefKind = k.dataset.kind; studioChanged(); return rerenderMain(); }
      const tp = T.closest('[data-tpl]'); if (tp) return applyTemplate(tp.dataset.tpl);
      const dp = T.closest('[data-depth]'); if (dp) { studio.depth = dp.dataset.depth; studio.depthTouched = true; studioChanged(); return rerenderMain(); }
      const hw = T.closest('[data-how]'); if (hw && !hw.closest('.spec-cta')) { studio.how = hw.dataset.how; if (studio.how === 'brainstorm' && !studio.depthTouched) studio.depth = 'deep'; persist(); return rerenderMain(); }
      const md = T.closest('[data-mode]'); if (md) { studio.mode = md.dataset.mode; persist(); return rerenderMain(); }
      const st = T.closest('[data-start]'); if (st) { studio.start = st.dataset.start; persist(); return rerenderMain(); }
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
          if (a.decide || (a.choice && a.choice.length) || (a.text && a.text.trim())) continue; // le risposte date restano
          const rec = q.options.filter(o => o.recommended).map(o => o.label);
          if (rec.length) a.choice = q.multi ? rec : [rec[0]];
        }
        if (!fm.ideas.length) fm.ideas = (item.ideas || []).filter(x => x.recommended).map(x => x.title);
        persist(); toast('Scelte le consigliate: controlla e invia'); return rerenderDetailOrMain();
      }
    }
    if (T.closest('[data-spreview]') && studio) { studio.preview = !studio.preview; persist(); return rerenderMain(); }
    if (T.closest('[data-report]')) return send('action', { action: 'report', project: proj() ? proj().repo : '' });
    if (T.closest('[data-rules]') && proj()) { const pr = proj(); return promptModal('Regole del progetto', 'Una per riga. Valgono per tutte le prossime specifiche di questo progetto. Lascia vuoto per toglierle.', 'Salva', v => act('setRules', null, { text: v }, pr.repo), pr.rules || '- ', true); }
    if (T.closest('[data-palette]')) return openPalette();
    const cp = T.closest('[data-copy]'); if (cp) return send('action', { action: 'copy', project: selProject, arg: { text: cp.dataset.copy } });
    if (T.closest('[data-resume-all]')) return send('action', { action: 'resumeAll', project: '' });
    const dd = T.closest('[data-ddepth]'); if (dd) { if (selDraft) { ddepth[selDraft] = dd.dataset.ddepth; rerenderMain(); } return; }
    const sy = T.closest('[data-say-send]'); if (sy) return saySend(sy.dataset.saySend);
    if (T.closest('[data-voice-spec]') && studio) { const st = studio; clearTimeout(saveTimer); act('specStart', null, { draft: { id: st.id || undefined, kind: st.kind, fields: st.fields, free: st.free, depth: st.depth }, how: 'questions', depth: st.depth, mode: st.mode, voice: true }); studio = null; view = 'specs'; return render(); }
    const vo = T.closest('[data-voice]');
    if (vo) { const [kind, id] = vo.dataset.voice.split(':'); const p = kind === 'draft' ? projOfDraft(id) : projOfTask(id); if (p) send('action', { action: 'voice', project: p.repo, arg: { kind, id } }); return; }
    const ir = T.closest('.irow, .nrow, .nextmove');
    if (ir && (T.closest('[data-open]') || !T.closest('button'))) {
      selProject = ir.dataset.project;
      if (ir.dataset.goTask) { selTask = ir.dataset.goTask; view = 'flow'; const t = task(selTask); dtab = t && t.st === 'you' ? 'questions' : 'summary'; }
      else if (ir.dataset.goDraft) { selDraft = ir.dataset.goDraft; view = 'draft'; }
      else view = 'overview';
      return render();
    }
    const a = T.closest('[data-act]');
    if (a) {
      const action = a.dataset.act, id = a.dataset.id, arg = a.dataset.arg;
      if (action === 'select') { selTask = id; const pp = projOfTask(id); if (pp) selProject = pp.repo; if (a.dataset.tab) dtab = a.dataset.tab; if (a.dataset.view) view = a.dataset.view; else if (!['flow', 'merge', 'prev', 'overview'].includes(view)) view = 'flow'; document.getElementById('detail').__force = true; return render(); }
      if (action === 'setup') { const en = a.dataset.engine || (data.setup || {}).engine || 'claude'; setupRunning = en; setupLive = {}; setupError = ''; act('setup', null, { engine: en }, proj() ? proj().repo : (projects()[0] || {}).repo || ''); document.getElementById('main').__force = true; return render(); }
      if (action === 'envRecheck') { act('envRecheck', null, { engine: a.dataset.engine || '' }, ''); return; }
      if (action === 'setDictation') { act('setDictation', null, { id }, ''); return; }
      if (action === 'setOpenAIKey') { act('setOpenAIKey', null, null, ''); return; }
      if (action === 'setEngine') { setupLive = {}; setupError = ''; act('setEngine', null, { engine: a.dataset.engine }, ''); return; }
      if (action === 'welcomeLater') { act('welcomeLater', null, null, ''); view = 'home'; return render(); }
      if (action === 'newSpec') return newStudio(a.dataset.how);
      if (action === 'closeStudio') { const id0 = studio && studio.id; studio = null; if (id0) { selDraft = id0; view = 'draft'; } else view = 'specs'; return render(); }
      if (action === 'studioGo') return studioGo();
      if (action === 'editDraft') { const d = draft(id); if (d) editDraft(d); return; }
      if (action === 'draftMore') { const p = projOfDraft(id); return promptModal('Cosa cambiare nella specifica?', 'Claude la riscrive tenendo conto di quello che scrivi.', 'Invia a Claude', v => act('draftSay', null, { id, text: `Rivedi la specifica (${'spec.md'}) così: ${v}` }, p.repo)); }
      if (action === 'draftToTask') return act('draftToTask', null, { id, depth: ddepth[id] || 'minimal', mode: 'change' }, projOfDraft(id).repo);
      if (['draftResume', 'draftTerminal', 'draftOpenSpec', 'draftDelete'].includes(action)) return act(action, null, { id }, projOfDraft(id).repo);
      const pr = id ? (projOfTask(id) || proj()) : proj();
      return act(action, id, arg, pr && pr.repo);
    }
    const dc = T.closest('[data-draft]');
    if (dc) { const pp = projOfDraft(dc.dataset.draft); if (pp) selProject = pp.repo; selDraft = dc.dataset.draft; const d = draft(selDraft); if (d && d.st === 'draft') return editDraft(d); view = 'draft'; return render(); }
    const pc = T.closest('[data-nav-to]'); if (pc) { selProject = pc.dataset.project; view = pc.dataset.navTo; selTask = null; return render(); }
    const tk = T.closest('[data-task]');
    if (tk) { const pp = projOfTask(tk.dataset.task); if (pp) selProject = pp.repo; selTask = tk.dataset.task; if (!['flow', 'merge', 'prev', 'overview'].includes(view)) view = 'flow'; const t = task(selTask); if (t && t.st === 'you' && dtab === 'summary') dtab = 'summary'; document.getElementById('detail').__force = true; return render(); }
    const pr = T.closest('[data-project]'); if (pr) { selProject = pr.dataset.project; if (['home', 'inbox'].includes(view)) view = 'overview'; return render(); }
  });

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
      if (studio && studio.id && !draft(studio.id)) { studio = null; if (view === 'studio') view = 'specs'; }
      if (selDraft && !draft(selDraft)) { selDraft = null; if (view === 'draft') view = 'specs'; }
      if (m.select) {
        if (m.select.project) selProject = m.select.project;
        if (m.select.task !== undefined) selTask = m.select.task;
        if (m.select.draft !== undefined) { selDraft = m.select.draft; if (selDraft) view = 'draft'; }
        if (m.select.view) view = m.select.view === 'specs' && selDraft ? 'draft' : m.select.view;
        if (m.select.task) { const t = task(m.select.task); dtab = t && t.st === 'you' ? 'questions' : 'summary'; }
      }
      render();
    } else if (m.type === 'predict') { hits = m.hits || []; if (studio && view === 'studio') refreshStudioSide(); }
    else if (m.type === 'files') { files[m.project] = m.files; }
    else if (m.type === 'draftSaved') { if (studio && (studio.tmp === m.tmp || studio.id === m.id)) { studio.id = m.id; persist(); } }
    else if (m.type === 'newSpec') newStudio();
    else if (m.type === 'toast') toast(m.text, m.ms);
    else if (m.type === 'dictated') dictated(m);
    else if (m.type === 'micTarget') { micSel = m.sel; markMic(); }
    else if (m.type === 'micState') { mic = { sel: m.sel, state: m.state }; markMicState(); }
    else if (m.type === 'setupStep') { if (m.step === 'error') { setupError = m.text; setupRunning = ''; } else { setupLive[(m.engine || '') + ':' + m.step] = { state: m.state, text: m.text }; if (m.step === 'maat' && m.state === 'ok') setupRunning = ''; } if (view === 'welcome') { document.getElementById('main').__force = true; render(); } }
    else if (m.type === 'answersSent') { if (view === 'focus') focusDone++; delete forms[m.key]; clearTimeout(sending[m.key]); delete sending[m.key]; persist(); rerenderMain(); }
  });
  // ---------- tavolozza dei comandi (Ctrl+K o /) e tasti rapidi ----------
  const goTo = o => { if (o.project) selProject = o.project; if (o.task !== undefined) selTask = o.task; if (o.draft !== undefined) selDraft = o.draft; if (o.view) view = o.view; if (o.dtab) dtab = o.dtab; document.getElementById('main').__force = true; render(); };
  function paletteItems() {
    const items = [];
    const ps = projects();
    const stopped = ps.reduce((n, p) => n + p.tasks.filter(t => t.st === 'stop' && !t.alive && t.worktree).length + (p.drafts || []).filter(d => d.st === 'stop').length, 0);
    items.push({ g: 'Azioni', label: 'Nuova specifica', hint: 'n', icon: '+', run: () => { if (!proj() && ps.length) selProject = ps[0].repo; newStudio(); } });
    items.push({ g: 'Azioni', label: 'Da fare per te', hint: 'i', icon: '!', run: () => goTo({ project: '*', view: 'inbox' }) });
    items.push({ g: 'Azioni', label: 'Benvenuto: prepara tutto', sub: 'Claude Code, accesso e Maat in un clic', icon: '✦', run: () => { view = 'welcome'; selProject = '*'; render(); } });
    { const ct = selTask && task(selTask); if (ct && ct.st !== 'merged' && ct.worktree) items.push({ g: 'Azioni', label: `Parla con Claude in «${ct.title}»`, sub: 'microfono di Claude Code: tieni premuto Spazio nel terminale', icon: '🎙', run: () => send('action', { action: 'voice', project: projOfTask(ct.id).repo, arg: { kind: 'task', id: ct.id } }) }); }
    { const ct = selTask && task(selTask); if (ct && ct.st !== 'merged' && ct.worktree && ct.altState !== 'superseded') items.push({ g: 'Azioni', label: `${(ct.alts || []).length ? 'Altra' : 'Seconda'} proposta per «${ct.title}»`, sub: 'un altro tentativo in parallelo, poi tieni il migliore', icon: '+', run: () => act('alt', ct.id, null, projOfTask(ct.id).repo) }); }
    items.push({ g: 'Azioni', label: 'Tutte le task', sub: 'di tutti i progetti, per stato', icon: '≡', run: () => { tasksFilter = 'active'; goTo({ project: '*', view: 'tasks' }); } });
    items.push({ g: 'Azioni', label: 'Una alla volta', sub: 'le cose che aspettano te, in fila, da sbrigare lì', hint: 'Spazio', icon: '▶', run: openFocus });
    items.push({ g: 'Azioni', label: 'Tutti i progetti', hint: 'h', icon: '⌂', run: () => goTo({ project: '*', view: 'home' }) });
    if (stopped) items.push({ g: 'Azioni', label: `Riprendi tutte le sessioni chiuse (${stopped})`, icon: '▶', run: () => send('action', { action: 'resumeAll', project: '' }) });
    items.push({ g: 'Azioni', label: 'Resoconto della giornata', sub: 'unite, fatte, al lavoro, in attesa: in markdown', icon: '≡', run: () => send('action', { action: 'report', project: proj() ? proj().repo : '' }) });
    items.push({ g: 'Azioni', label: 'Aggiungi un progetto', icon: '+', run: () => act('addProject') });
    // ogni cosa che aspetta te è anche un comando: «rispondi», «unisci», «riprendi»…
    for (const it of inboxItems().slice(0, 12)) {
      if (it.kind === 'env') continue;
      const go = () => { if (it.act) return act(it.act, it.task, null, it.p.repo); goTo(it.task ? { project: it.p.repo, task: it.task, view: 'flow', dtab: it.kind === 'question' ? 'questions' : 'summary' } : { project: it.p.repo, draft: it.draft, view: 'draft' }); };
      items.push({ g: 'Azioni', label: `${it.btn.replace(/…$/, '')} «${it.title}»`, sub: `${it.p.name} · ${it.text}`, icon: '!', col: it.color, run: go });
    }
    const t = selTask && task(selTask);
    if (t && view !== 'home') {
      const tp = projOfTask(t.id).repo;
      if (t.worktree) items.push({ g: `Task «${t.title}»`, label: 'Terminale di Claude', hint: 't', icon: '›', run: () => act('terminal', t.id, null, tp) });
      if (t.worktree) items.push({ g: `Task «${t.title}»`, label: 'Differenze', hint: 'd', icon: '±', run: () => act('diff', t.id, null, tp) });
      if (t.worktree) items.push({ g: `Task «${t.title}»`, label: 'Esegui i test', icon: '⚗', run: () => act('runTests', t.id, null, tp) });
      if (t.st === 'done' && !t.altState) items.push({ g: `Task «${t.title}»`, label: 'Unisci…', icon: '⑃', run: () => act('merge', t.id, null, tp) });
      if (t.live) items.push({ g: `Task «${t.title}»`, label: 'Diario dal vivo', icon: '●', run: () => goTo({ dtab: 'live' }) });
      if (t.st === 'you') items.push({ g: `Task «${t.title}»`, label: 'Rispondi alle domande', icon: '?', run: () => goTo({ dtab: 'questions' }) });
      if (t.alive) items.push({ g: `Task «${t.title}»`, label: 'Ferma Claude', sub: 'interrompe la sessione nel terminale', icon: '■', run: () => act('stop', t.id, null, tp) });
    }
    for (const p of ps) {
      items.push({ g: 'Progetti', label: p.name, sub: `${p.percent != null ? p.percent + '% · ' : ''}${active(p).length} task`, icon: '◫', run: () => goTo({ project: p.repo, view: 'overview' }) });
      for (const x of active(p)) items.push({ g: 'Task', label: x.title, sub: `${p.name} · ${x.idleMin ? `ferma? nessuna attività da ${x.idleMin} min` : STLABEL[ds(x)]} · ${PHASES[x.at]} · ${x.percent}%`, icon: '●', col: x.idleMin ? 'red' : STCOLOR[ds(x)], run: () => goTo({ project: p.repo, task: x.id, view: 'flow', dtab: x.st === 'you' ? 'questions' : 'summary' }) });
      for (const d of (p.drafts || []).filter(d => d.st !== 'task')) items.push({ g: 'Specifiche', label: dtitle(d), sub: `${p.name} · ${DSTATE[d.st][0]}`, icon: '✎', col: DSTATE[d.st][1], run: () => d.st === 'draft' && !d.session ? (goTo({ project: p.repo }), editDraft(d)) : goTo({ project: p.repo, draft: d.id, view: 'draft' }) });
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
    el.innerHTML = `<div class="modal-bg pal-bg"><div class="palette"><input id="palq" placeholder="Cerca una task, una specifica, un progetto o un comando…" autocomplete="off"><div id="pall" class="pall"></div><div class="palf faint small">↑↓ per scegliere · Invio per aprire · Esc per chiudere · <b>?</b> tutti i tasti</div></div></div>`;
    el.onclick = e => { const r = e.target.closest('[data-pi]'); if (r) return pickPalette(Number(r.dataset.pi)); if (e.target.classList.contains('modal-bg')) closePalette(); };
    const inp = document.getElementById('palq');
    inp.addEventListener('input', () => { pal.q = inp.value; pal.i = 0; drawPalette(); });
    inp.focus(); drawPalette();
  }
  function paletteList() {
    // Il nome pesa più del resto: «carr» trova prima la task «Totale carrello», poi i suoi comandi.
    return pal.items.map((it, k) => ({ it, k, s: Math.max(3 * fuzzy(pal.q, it.label), fuzzy(pal.q, `${it.sub || ''} ${it.g}`)) })).filter(x => x.s > 0).sort((a, b) => pal.q ? b.s - a.s : a.k - b.k).slice(0, 40);
  }
  function drawPalette() {
    const list = paletteList();
    pal.shown = list;
    let lastG = '';
    document.getElementById('pall').innerHTML = list.length ? list.map((x, n) => { const g = !pal.q && x.it.g !== lastG ? `<div class="palg">${esc(x.it.g)}</div>` : ''; lastG = x.it.g; return `${g}<div class="pali ${n === pal.i ? 'on' : ''}" data-pi="${n}"><span class="palic"${x.it.col ? ` style="color:var(--${x.it.col})"` : ''}>${esc(x.it.icon || '·')}</span><span class="grow ell"><b>${esc(x.it.label)}</b>${x.it.sub ? ` <span class="faint small">${esc(x.it.sub)}</span>` : ''}</span>${x.it.hint ? `<kbd>${esc(x.it.hint)}</kbd>` : ''}</div>`; }).join('') : '<div class="muted" style="padding:12px">Niente con questo nome.</div>';
    const on = document.querySelector('.pali.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function pickPalette(n) { const x = pal && pal.shown[n]; closePalette(); if (x) x.it.run(); }
  function closePalette() { document.getElementById('modal').innerHTML = ''; pal = null; }
  function helpKeys() {
    const K = [['Ctrl+K oppure /', 'Cerca e comanda: task, specifiche, progetti, azioni'], ['n', 'Nuova specifica'], ['Spazio', 'Una alla volta: le cose da fare, in fila'], ['i', 'Da fare per te'], ['h', 'Tutti i progetti'], ['j / k', 'Task successiva / precedente'], ['t', 'Terminale di Claude della task scelta'], ['d', 'Differenze della task scelta'], ['1 … 6', 'Schede del progetto'], ['Ctrl+Invio', 'Invia le risposte · avvia la specifica'], ['Esc', 'Chiude'], ['?', 'Questa guida']];
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>Tasti rapidi</h3><table class="keys">${K.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('')}</table><div class="end"><button class="btn primary" data-modal="ok">Ho capito</button></div></div></div>`;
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

  send('ready', {});
  window.__maatStudio = { away: min => { awayFrom = Date.now() - min * 60000; awayTo = Date.now(); render(); },
    render: d => { data = d; render(); }, go: (o) => { if (o.view) view = o.view; if (o.project) selProject = o.project; if (o.task !== undefined) selTask = o.task; if (o.draft !== undefined) selDraft = o.draft; if (o.dtab) dtab = o.dtab; render(); },
    newSpec: how => newStudio(how), palette: q => { openPalette(); if (q) { const i = document.getElementById('palq'); i.value = q; i.dispatchEvent(new Event('input')); } }, keys: () => helpKeys(), studio: () => studio, setStudio: s => { studio = s; view = 'studio'; rerenderMain(); }, form: k => forms[k], hits: h => { hits = h; },
  };
})();

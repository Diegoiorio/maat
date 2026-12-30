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
  const STLABEL = { run: 'Claude sta lavorando', you: 'Aspetta te', done: 'Fatta', block: 'In attesa di un\'altra task', stop: 'Ferma', merged: 'Unita', choose: 'Proposta da scegliere', superseded: 'Superata, da scartare', unsure: 'Stato dei comandi in background non verificabile' };
  const STCOLOR = { run: 'blue', you: 'amber', done: 'green', block: 'violet', stop: 'red', merged: 'green', choose: 'cyan', superseded: 'muted', unsure: 'amber' };
  // Stato da mostrare: le proposte fatte sono «da scegliere», non «fatte»; le sessioni senza attività sono ferme; i comandi
  // in background di cui non si sa se sono finiti (lib/model.js viewOf «unsure») non sono né «al lavoro» né «aspetta te».
  const ds = t => t.altState === 'superseded' ? 'superseded' : t.altState === 'choose' && t.st === 'done' ? 'choose' : t.idleMin && t.st === 'run' ? 'stop' : t.view === 'wait' ? 'you' : t.view === 'unsure' && t.st === 'run' ? 'unsure' : t.st;
  const STICON = { done: '✓', run: '●', you: '!', stop: '✕', block: '❙❙', todo: '', merged: '✓', unsure: '?' };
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
    clip: '<svg class="i" viewBox="0 0 16 16"><path d="M10.5 4.5v6a2.5 2.5 0 0 1-5 0V4a1.5 1.5 0 0 1 3 0v6a.5.5 0 0 1-1 0V5"/></svg>',
    file: '<svg class="i" viewBox="0 0 16 16"><path d="M4 1.5h5L12.5 5v9.5H4zM9 1.5V5h3.5"/></svg>',
    image: '<svg class="i" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2.5 11.5l3.5-3.5 3 3 1.5-1.5 3 3"/><circle cx="10.5" cy="6" r="1"/></svg>',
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
  let flowFilter = saved.flowFilter || 'todo'; // il filtro del Flusso (flow.js FLOWF)
  let prefKind = saved.prefKind === 'free' ? 'free' : 'guided'; // come scrivere le nuove specifiche: l'ultima scelta // lista delle task di tutti i progetti
  const forms = saved.forms || {};             // risposte in corso, per «task:<id>» o «draft:<id>»
  const files = {};                            // file tracciati per progetto, per il campo «Dove»
  let hits = [];
  const dmode = {};                            // Claude Code o Maat Assurance per «Passo successivo», per bozza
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
  // Cosa sta facendo l'agente, in un'icona: solo contorni, colorata, animata secondo l'azione (lib/model.js t.doing;
  // per le specifiche doingOf sul trascritto). Con «riduci movimento» del sistema restano ferme (panel-ux.css).
  const ACT_ICONS = {
    think: ['Sta ragionando', '<path d="M6 3.2a2.3 2.3 0 0 0-3.6 2 2.2 2.2 0 0 0-.4 3.6 2.3 2.3 0 0 0 3 2.8A2 2 0 0 0 8 12.8V3.6a2 2 0 0 0-2-.4z"/><path d="M10 3.2a2.3 2.3 0 0 1 3.6 2 2.2 2.2 0 0 1 .4 3.6 2.3 2.3 0 0 1-3 2.8A2 2 0 0 1 8 12.8"/><path class="ai-spark" d="M5 7h1.5M9.5 9H11"/>'],
    edit: ['Sta scrivendo', '<path class="ai-pen" d="M10.5 2.5l3 3-7 7H3.5v-3z"/><path class="ai-line" d="M2 14.5h12"/>'],
    read: ['Sta leggendo', '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle class="ai-pupil" cx="8" cy="8" r="1.8"/>'],
    run: ['Sta eseguendo un comando', '<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M4 6l2 2-2 2"/><path class="ai-cursor" d="M8 10.5h3.5"/>'],
    search: ['Sta cercando', '<g class="ai-lens"><circle cx="7" cy="7" r="4"/><path d="M10 10l4 4"/></g>'],
    web: ['Sta cercando sul web', '<circle cx="8" cy="8" r="6"/><ellipse class="ai-merid" cx="8" cy="8" rx="2.6" ry="6"/><path d="M2 8h12"/>'],
    agent: ['Ha delegato a un agente', '<circle class="ai-hop" cx="5" cy="5" r="2"/><circle class="ai-hop2" cx="11" cy="5" r="2"/><path d="M1.5 13a3.5 3.5 0 0 1 7 0M7.5 13a3.5 3.5 0 0 1 7 0"/>'],
    plan: ['Sta pianificando', '<path d="M6 4h8M6 8h8M6 12h5"/><path class="ai-tick" d="M1.8 4l1 1 1.6-1.8M1.8 8l1 1 1.6-1.8"/>'],
    skill: ['Al lavoro', '<g class="ai-gear"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/></g>'],
    wait: ['Aspetta te', '<g class="ai-glass"><path d="M4 1.5h8M4 14.5h8"/><path d="M5 1.5c0 3.5 6 3.5 6 6.5s-6 3-6 6.5M11 1.5c0 3.5-6 3.5-6 6.5s6 3 6 6.5"/></g>'],
  };
  ACT_ICONS.tool = ACT_ICONS.skill;
  function actIcon(kind, big = false) {
    const k = ACT_ICONS[kind] ? kind : 'think', [label, body] = ACT_ICONS[k];
    return `<svg class="ai ai-${k}${big ? ' ai-big' : ''}" viewBox="0 0 16 16" role="img" aria-label="${esc(L(label))}"><title>${esc(L(label))}</title>${body}</svg>`;
  }
  // per le specifiche (nessun t.doing dal modello): dallo stato del trascritto
  function doingOf(live) {
    if (!live) return 'think';
    if (live.running) return live.running.kind || 'run';
    const last = (live.feed || []).slice().reverse().find(x => x.kind !== 'say' && x.kind !== 'you');
    return last && last.at && Date.now() - last.at < 20000 ? last.kind : 'think';
  }
  // Le ultime azioni del motore (Claude o Codex: stesso diario), una frase per riga: in alto quella in corso, in grassetto,
  // sotto le due precedenti più tenui. Una voce nuova (meno di 3,5 s) entra con una dissolvenza; i ridisegni ogni 3 s non la
  // rianimano perché dopo quella finestra la classe sparisce.
  function actTicker(live, n = 3) {
    const feed = ((live && live.feed) || []).filter(x => x.kind !== 'you' && (x.text || x.verb));
    if (!feed.length) return '';
    const rows = feed.slice(-n).reverse(), run = live.running;
    return `<div class="ticker" aria-live="polite">${rows.map((x, i) => {
      const k = x.kind === 'say' ? 'think' : x.kind, txt = x.kind === 'say' ? x.text.replace(/\s+/g, ' ').slice(0, 110) + (x.text.length > 110 ? '…' : '') : `${x.verb} ${x.text || ''}`.trim();
      const now = i === 0 && run && run.at <= (x.at || 0) + 1000 ? ` <span class="faint">· ${L('in corso')}</span>` : x.at ? ` <span class="faint">· ${agoS(x.at)}</span>` : '';
      return `<div class="tk tk-${i}${x.at && Date.now() - x.at < 3500 ? ' tk-new' : ''}">${actIcon(k)}<span class="tkt">${esc(txt)}</span>${now}</div>`;
    }).join('')}</div>`;
  }
  // La richiesta che Claude Code fa nel terminale (lib/model.js askOf), con i pulsanti che premono i tasti al posto tuo.
  // compact: nella scheda del Flusso, solo la domanda e i pulsanti principali.
  const askSel = {};
  // Claude (o Codex) è fermo e aspetta te per un motivo preciso (lib/model.js t.halt): hai detto «No» o premuto Esc, un
  // errore dell'API, il limite d'uso, oppure aspetta da un minuto senza aver detto altro. Niente rotella: il motivo e
  // come ripartire. compact: per la scheda del Flusso.
  // I testi scritti per Claude Code, con una task di Codex: il nome giusto e la domanda che fa Codex nel terminale
  // il motore delle task nuove (Configurazione), per i testi che non riguardano una task o una bozza già nata
  const CUR = () => ({ engine: (data && data.setup && data.setup.engine) || 'claude' });
  function byEngine(t, html) {
    if (!t || t.engine !== 'codex' || !html) return html;
    // la domanda del terminale prima; poi «Claude» → «Codex» fuori da «…» (titoli e parole tue restano come sono)
    return String(html).replace(/«Do you want to (?:proceed\?|…\?)»/g, '«Would you like to run…?»').split(/(«[^»]*»)/).map((p, i) => (i % 2 ? p : p.replace(/\bClaude(?! Code)\b/g, 'Codex'))).join('');
  }
  // draft: lo stesso riquadro per una bozza di specifica (true o 'draft') o per il revisore di una task ('review'), con le
  // azioni che vanno al suo terminale
  const forDraft = (html, draft) => !draft ? html
    : draft === 'compare' ? html.replace(/data-act="(?:terminal|answer|taskReply)"/g, 'data-act="compare"').replace(/data-act="askAnswer"/g, 'data-act="compareAskAnswer"')
    : draft === 'review' ? html.replace(/data-act="terminal"/g, 'data-act="reviewTerminal"').replace(/data-act="askAnswer"/g, 'data-act="reviewAskAnswer"').replace(/data-act="(?:answer|taskReply)"/g, 'data-act="reviewTerminal"')
    : html.replace(/data-act="terminal"/g, 'data-act="draftTerminal"').replace(/data-act="askAnswer"/g, 'data-act="draftAskAnswer"').replace(/data-act="(?:answer|taskReply)"/g, 'data-act="draftReply"');
  function haltBox(t, compact = false, draft = false) {
    const h = t && t.halt;
    if (!h) return '';
    const id = esc(t.id), who = t.engine === 'codex' ? 'Codex' : 'Claude';
    const red = h.kind === 'error' || h.kind === 'limit';
    const title = h.kind === 'interrupted' ? L('{0} si è fermato: hai risposto «No» o premuto Esc', who)
      : h.kind === 'limit' ? L('{0} si è fermato: limite d\'uso raggiunto', who)
      : h.kind === 'error' ? L('{0} si è fermato per un errore', who)
      : L('{0} aspetta un tuo messaggio', who);
    const why = h.kind === 'interrupted' ? L('Non fa niente finché non gli scrivi come continuare: per esempio cosa fare al posto del comando che hai rifiutato.')
      : h.kind === 'limit' ? L('Il limite si azzera all\'ora scritta nel messaggio. Dopo, «Riprova» gli chiede di continuare da dove era.')
      : h.kind === 'error' ? L('Di solito è un problema passeggero del servizio o della rete: «Riprova» gli chiede di continuare da dove era.')
      : L('Ha finito quello che stava facendo e non ha scritto una domanda nel pannello: guarda il terminale o scrivigli cosa fare.');
    const retry = L('Continua da dove ti eri fermato.');
    const btns = `<div class="btnrow" style="margin-top:${compact ? 4 : 8}px">${red ? `<button class="btn small primary" data-act="answer" data-id="${id}" data-arg="${esc(retry)}">${L('Riprova')}</button>` : ''}<button class="btn small${red ? '' : ' primary'}" data-act="taskReply" data-id="${id}">${L('Scrivi a {0}', who)}</button><button class="btn small" data-act="terminal" data-id="${id}">${L('Mostra il terminale')}</button></div>`;
    return forDraft(`<div class="info askbox" style="border-color:${red ? 'rgba(248,81,73,.7)' : 'rgba(210,153,34,.8)'}"><b>${actIcon('wait', true)}${title}</b>${h.text ? `<div class="askcmd mono small">${esc(h.text)}</div>` : ''}${compact ? '' : `<div class="muted small" style="margin-top:4px">${why}</div>`}${btns}</div>`, draft);
  }
  function askBox(t, compact = false, draft = false) {
    const a = t.ask; if (!a) return '';
    const id = esc(t.id), term = `<button class="btn small" data-act="terminal" data-id="${id}">${L('Mostra il terminale')}</button>`;
    const retry = a.retry ? `<div class="small c-red" style="margin-top:4px">${L('La risposta mandata dal pannello non è arrivata: rispondi nel terminale (frecce e Invio).')}</div>` : '';
    const at = esc(String(a.at || ''));
    const btn = (arg, label, cls = '') => `<button class="btn small ${cls}" data-act="askAnswer" data-id="${id}" data-arg="${esc(arg)}@${at}">${label}</button>`;
    let body = '', title, row;
    if (a.kind === 'perm') {
      title = byEngine(t, L('Claude chiede il tuo permesso'));
      body = `<div class="small" style="margin-top:4px">${esc(`${a.verb || ''} ${a.text || ''}`.trim())}</div>${a.cmd && !compact ? `<pre class="askcmd">${esc(a.cmd)}</pre>` : ''}${a.message && !compact ? `<div class="muted small">${esc(a.message)}</div>` : ''}${compact ? '' : `<div class="muted small" style="margin-top:4px">${byEngine(t, L('«Sì» lo lascia fare una volta; «No» lo ferma e Claude ti chiede come procedere. Per le altre scelte (per esempio «non chiedere più») usa il terminale.'))}</div>`}`;
      row = btn('yes', L('Sì, procedi'), 'primary') + btn('no', L('No'));
      // il comando non si conosce ancora (lo scrive solo il terminale): niente «Sì» dal pannello
      if (a.blind) {
        body = `${a.message && !compact ? `<div class="muted small" style="margin-top:4px">${esc(a.message)}</div>` : ''}${compact ? '' : `<div class="small" style="margin-top:4px">${byEngine(t, L('Il comando si vede solo nel terminale: guardalo lì e rispondi. «No» lo ferma e Claude ti chiede come procedere.'))}</div>`}`;
        row = `<button class="btn small primary" data-act="terminal" data-id="${id}">${L('Mostra il terminale')}</button>` + btn('no', L('No'));
      }
    } else if (a.kind === 'plan') {
      title = byEngine(t, L('Claude ha pronto il piano e aspetta il tuo via'));
      body = a.plan && !compact ? `<div class="md small-md askplan">${MD.render(a.plan)}</div>` : '';
      row = btn('yes', L('Approva il piano'), 'primary') + btn('no', L('Continua a pianificare'));
    } else {
      const qs = a.questions, multi = qs.some(q => q.multi || !q.options.length), sel = askSel[t.id] || (askSel[t.id] = []);
      title = qs.length > 1 ? byEngine(t, L('Claude ti fa {0} domande', qs.length)) : byEngine(t, L('Claude ti fa una domanda'));
      body = qs.map((q, qi) => `<div class="askq"><div class="small"><b>${esc(q.header ? q.header + ' · ' : '')}</b>${esc(q.question)}</div>${compact && qs.length > 1 ? '' : q.options.map((o, oi) => qs.length === 1 && !multi
        ? `<button class="opt" data-act="askAnswer" data-id="${id}" data-arg="q:${oi}@${at}">${esc(o.label)}${o.description && !compact ? `<small>${esc(o.description)}</small>` : ''}</button>`
        : `<button class="opt${sel[qi] === oi ? ' rec' : ''}" data-act="askPick" data-id="${id}" data-arg="${qi}:${oi}"${q.multi ? ' disabled' : ''}>${esc(o.label)}${o.description && !compact ? `<small>${esc(o.description)}</small>` : ''}</button>`).join('')}</div>`).join('');
      const ready = qs.length > 1 && !multi && qs.every((q, qi) => typeof sel[qi] === 'number');
      row = multi ? `<span class="muted small">${L('Qui si sceglie più di una voce: rispondi nel terminale (Spazio per scegliere, Invio per confermare).')}</span>`
        : qs.length > 1 ? (compact ? '' : `<button class="btn small primary" data-act="askAnswer" data-id="${id}" data-arg="q:${qs.map((q, qi) => sel[qi]).join(',')}@${at}"${ready ? '' : ' disabled'}>${L('Invia le risposte')}</button>`) : '';
    }
    return forDraft(`<div class="info askbox" style="border-color:rgba(210,153,34,.8)"><b>${actIcon('wait', true)}${title}</b>${body}${retry}<div class="btnrow" style="margin-top:8px">${row}${a.blind ? '' : term}</div></div>`, draft);
  }
  const send = (type, payload) => vscode.postMessage({ type, ...payload });
  // Parla invece di scrivere: porta nel terminale della sessione, dove funziona il microfono di Claude Code (/voice).
  const micBtn = (kind, id, label) => `<button class="btn small mic" data-voice="${kind}:${esc(id)}"${tipAttr(L('Parla con Claude'), L('Apre la sessione di Claude con il cursore pronto: tieni premuto Spazio e parla, rilascia e premi Invio. È il microfono di Claude Code (/voice); se è spento, Maat Studio offre di accenderlo.'))}>${ICON.mic}${label ? ' ' + label : ''}</button>`;
  // l'ultima azione mandata all'estensione e l'ultimo gesto (clic o tasto) nel pannello: una scelta che arriva a fine
  // operazione non porta via chi nel frattempo è andato altrove (messages.js, movedOn)
  // Conta solo un clic che ha davvero cambiato pagina, task o scheda, entro 15 minuti dall'azione: i tasti (frecce, PagSu)
  // e i clic che non spostano niente non bloccano, e i comandi dall'editor (senza azione recente) navigano come prima.
  let actAt = 0, gestureAt = 0, actNav = '';
  const selSig = () => `${view}|${selProject}|${selTask}|${selDraft}|${dtab}`;
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', () => { gestureAt = Date.now(); }, true);
  const movedOn = () => gestureAt - actAt > 1500 && Date.now() - actAt < 15 * 60000 && selSig() !== actNav;
  const act = (action, id, arg, project) => {
    actAt = Date.now(); actNav = selSig();
    if (action === 'runTests' && projects().some(p => (p.running || []).includes(id))) return toast(L('I test di questa task stanno già girando: aspetta l\'esito.'));
    if (LONG_ACTS.has(action)) { const k = `${action}|${id || (arg && typeof arg === 'object' && arg.id) || ''}`; if (inflightKeys().includes(k)) return; clickedNow.set(k, Date.now()); markBusyAll(); }
    send('action', { action, project: project || (proj() && proj().repo), id, arg });
  };
  const projects = () => (data ? data.projects : []);
  const proj = () => (selProject && selProject !== '*' ? projects().find(p => p.repo === selProject) : null) || null;
  const task = id => { for (const p of projects()) { const t = p.tasks.find(x => x.id === id); if (t) return t; } return null; };
  const draft = id => { for (const p of projects()) { const d = (p.drafts || []).find(x => x.id === id); if (d) return d; } return null; };
  const projOfTask = id => projects().find(p => p.tasks.some(t => t.id === id));
  // La pagina della task: un clic su una task (Flusso, barra laterale, Panoramica, unioni, ricerca…) apre la sua pagina
  // intera nella vista principale; «← Torna» riporta alla vista da cui eri partito (taskFrom).
  let taskFrom = saved.taskFrom || 'flow';
  const TASK_FROM = ['flow', 'merge', 'prev', 'overview', 'board', 'activity', 'specs'];
  function openTask(id, o = {}) {
    const pp = projOfTask(id); if (pp) selProject = pp.repo; else if (o.project) selProject = o.project;
    selTask = id;
    if (o.tab) dtab = o.tab;
    if (view !== 'task') taskFrom = TASK_FROM.includes(view) ? view : 'flow';
    view = 'task';
    const m = typeof document !== 'undefined' && document.getElementById ? document.getElementById('main') : null; if (m) m.__force = true;
  }
  const projOfDraft = id => projects().find(p => (p.drafts || []).some(t => t.id === id));
  // «Mentre eri via»: l'ultima volta che hai usato il pannello; se è passato abbastanza, al ritorno un riassunto.
  const AWAY_MIN = 10 * 60000;
  let lastActive = saved.lastActive || Date.now();
  let awayFrom = saved.awayFrom || (saved.lastActive && Date.now() - saved.lastActive > AWAY_MIN ? saved.lastActive : null);
  let awayTo = saved.awayTo || (awayFrom ? Date.now() : null); // il riassunto si ferma al ritorno
  let hiddenAt = null;
  const persist = () => vscode.setState({ view, taskFrom, selProject, selTask, selDraft, dtab, studio, forms, lastActive, awayFrom, awayTo, tasksFilter, flowFilter, prefKind, advHidden: saved.advHidden || [] }); // advHidden: i consigli nascosti (advice.js)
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
    if (el.__h === html) { markBusy(el); return; }
    const a = document.activeElement;
    if (a && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && el.__h !== undefined && !el.__force) { pending.add(el.id); return; }
    el.__force = false;
    // le colonne che scorrono dentro la zona (scheda della specifica, dettaglio di una bozza…) nascono di nuovo a ogni
    // ridisegno e ripartirebbero dalla cima: si annota dove erano e si rimettono lì (stessa classe, stesso ordine)
    const sc = el.querySelectorAll ? [...el.querySelectorAll(SCROLLERS)].map((x, i) => [x.className, i, x.scrollTop, x.scrollLeft]).filter(s => s[2] || s[3]) : [];
    el.innerHTML = html; el.__h = html;
    restoreDetails(el);
    if (sc.length) { const now = [...el.querySelectorAll(SCROLLERS)]; for (const [cls, i, top, left] of sc) { const x = now[i]; if (x && x.className === cls) { x.scrollTop = top; x.scrollLeft = left; } } }
    nameIconButtons(el);
    markBusy(el);
  }
  // I test di una task già in corso (p.running, dall'estensione): ogni pulsante «Esegui i test» di quella task, ovunque
  // sia (scheda, Flusso, consigli, da fare), diventa spento con «Test in corso…», così non si rilancia per sbaglio.
  // Quando finiscono torna com'era. Vale anche se il resto della zona non cambia (il ridisegno sopra salta).
  // Le altre operazioni lunghe (extension.js LONG_ACTIONS, data.inflight): spento il pulsante che l'ha lanciata (stessa
  // azione e stessa task o bozza), già al clic (clickedNow) senza aspettare la risposta; torna quando l'operazione finisce.
  const LONG_ACTS = new Set(['askChange', 'createTask', 'draftToTask', 'alt', 'merge', 'mergeAll', 'revert', 'remove', 'keepAlt', 'review', 'secondReview', 'openPr', 'gitPush', 'gitPull', 'askAnswer', 'draftAskAnswer', 'taskEnter', 'draftEnter', 'resume', 'resumeAll', 'compare', 'answer', 'draftReply', 'draftSay', 'answers', 'askResolve', 'fixTests', 'runSuite', 'combineTest', 'updateBase', 'reviewAskAnswer', 'compareAskAnswer', 'deploy', 'deploySetup', 'lostRestore', 'lostForget']);
  // al clic, finché l'estensione non risponde (al massimo 10 s: se il messaggio si perde il pulsante non resta spento)
  const clickedNow = new Map();
  const inflightKeys = () => [...((data && data.inflight) || []), ...[...clickedNow].filter(([, at]) => Date.now() - at < 10000).map(([k]) => k)];
  function markBusyAll() { if (typeof document === 'undefined' || !document.getElementById) return; for (const id of ['main', 'detail', 'side', 'head']) markBusy(document.getElementById(id)); }
  function markBusy(el) {
    if (!el || !el.querySelectorAll) return;
    const inf = inflightKeys().map(k => { const i = k.indexOf('|'); return [k.slice(0, i), k.slice(i + 1)]; });
    for (const b of el.querySelectorAll('[data-act]')) {
      const a = b.dataset.act;
      if (a === 'runTests' || !LONG_ACTS.has(a)) continue;
      const on = inf.some(([x, id]) => x === a && (!id || id === (b.dataset.id || '')));
      if (on && !b.__busy) { b.__busy = { html: b.innerHTML, dis: b.disabled }; b.innerHTML = `<span class="spin"></span> ${esc(L('In corso…'))}`; b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
      else if (!on && b.__busy) { b.innerHTML = b.__busy.html; b.disabled = b.__busy.dis; b.__busy = null; b.removeAttribute('aria-disabled'); }
    }
    const busy = new Set(projects().flatMap(p => p.running || []));
    for (const b of el.querySelectorAll('[data-act="runTests"]')) {
      const on = busy.has(b.dataset.id);
      if (on && !b.__label) { b.__label = b.innerHTML; b.innerHTML = `<span class="spin"></span> ${esc(L('Test in corso…'))}`; b.disabled = true; b.setAttribute('aria-disabled', 'true'); b.title = L('I test di questa task stanno girando: il pulsante torna quando finiscono.'); }
      else if (!on && b.__label) { b.innerHTML = b.__label; b.__label = null; b.disabled = false; b.removeAttribute('aria-disabled'); b.removeAttribute('title'); }
    }
  }
  // La sessione avviata che non parte (extension.js startWatch, x.notStarted = secondi): di solito il terminale chiede di
  // fidarsi della cartella nuova. «Sì, mi fido» preme Invio sulla prima scelta («Yes, proceed» / «Yes, allow»); se nel
  // terminale c'è altro, «Mostra il terminale». kind: 'task' o 'draft' (azioni taskEnter / draftEnter).
  function startBox(x, kind) {
    if (!x || !x.notStarted) return '';
    const id = esc(x.id), enter = kind === 'draft' ? 'draftEnter' : 'taskEnter', term = kind === 'draft' ? 'draftTerminal' : 'terminal';
    const who = x.engine === 'codex' ? 'Codex' : 'Claude';
    // Codex: la prima scelta della sua domanda di fiducia può cambiare la politica di approvazione (una scelta tua):
    // niente Invio dal pannello, solo il terminale, dove leggi le opzioni
    if (x.engine === 'codex') return `<div class="info askbox" style="border-color:rgba(210,153,34,.8)"><b>${actIcon('wait', true)}${L('{0} non è ancora partito: nel terminale chiede qualcosa', who)}</b>
      <div class="small" style="margin-top:4px">${L('Avviato da {0} s e ancora nessuna attività. Di solito alla prima apertura di una cartella Codex chiede se fidarsi e con quali permessi lavorare: le scelte cambiano le sue approvazioni, quindi rispondi tu nel terminale.', x.notStarted)}</div>
      <div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="${term}" data-id="${id}">${L('Mostra il terminale')}</button></div></div>`;
    return `<div class="info askbox" style="border-color:rgba(210,153,34,.8)"><b>${actIcon('wait', true)}${L('{0} non è ancora partito: nel terminale chiede qualcosa', who)}</b>
      <div class="small" style="margin-top:4px">${L('Avviato da {0} s e ancora nessuna attività. Quasi sempre è la prima apertura di questa cartella: {1} chiede se ti fidi dei suoi file («Do you trust the files in this folder?»). Può anche chiedere di approvare i server MCP del progetto o di accedere.', x.notStarted, who)}</div>
      <div class="muted small" style="margin-top:4px">${L('«Sì, mi fido» conferma la prima scelta («Yes»). Se nel terminale vedi un\'altra domanda, aprilo e rispondi lì.')}</div>
      <div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="${enter}" data-id="${id}">${L('Sì, mi fido')}</button><button class="btn small" data-act="${term}" data-id="${id}">${L('Mostra il terminale')}</button></div></div>`;
  }
  // I test in corso di una task (p.running, p.testLive dall'estensione): cosa gira, da quanto, le ultime righe. Se girano
  // in un'altra finestra di VS Code si sa solo che girano. compact: una riga per il Flusso e le unioni.
  function testRunBox(p, t, compact = false) {
    if (!p || !(p.running || []).includes(t.id)) return '';
    const v = (p.testLive || {})[t.id], sec = at => Math.max(0, Math.round((Date.now() - at) / 1000));
    const dur = at => { const s = sec(at); return s < 60 ? L('{0} s', s) : L('{0} min {1} s', Math.floor(s / 60), s % 60); };
    const what = v ? `${v.of > 1 && v.n ? `${v.n}/${v.of} · ` : ''}${v.label || ''}` : L('in un\'altra finestra di VS Code');
    if (compact) return `<div class="trunning small">${actIcon('run')}<b>${L('Test in corso')}</b> · ${esc(what)}${v ? ` <span class="faint">· ${dur(v.at)}</span>` : ''}</div>`;
    return `<div class="info run trunning-box">${actIcon('run', true)}<b>${L('Test in corso')}</b>${v ? ` <span class="muted small">· ${L('da {0}', dur(v.at))}</span>` : ''}
      <div class="small mono ell" style="margin-top:4px">${esc(what)}</div>
      ${v && v.tail && v.tail.length ? `<pre class="ttail">${v.tail.map(esc).join('\n')}</pre>` : ''}
      <div class="muted small" style="margin-top:4px">${L('Non serve fare niente: alla fine arriva l\'esito qui e una notifica.')}</div>
      <div class="btnrow" style="margin-top:6px"><button class="btn small" data-act="showOutput">${L('Mostra l\'uscita completa')}</button></div></div>`;
  }
  const SCROLLERS = '.seditor, .sside, .dleft, .dright, .studio, .dview, .scrolly, .fspec, .helpl, .helpt, details[open] > pre';
  // I riquadri apribili (<details>: «Ultime righe dell'uscita», «Registro», «Inviati di recente»…) rinascono a ogni
  // ridisegno, e un ridisegno arriva anche solo perché «3 min fa» diventa «4 min fa»: si richiudevano da soli dopo circa
  // un minuto. Si ricorda la scelta fatta con un clic sul titolo (zona, task, titolo senza numeri, posizione) e la si
  // rimette dopo ogni ridisegno; i riquadri mai toccati restano come li disegna la vista.
  const detOpen = new Map();
  function detKey(d, zone) {
    const s = d.querySelector ? d.querySelector('summary') : null;
    const name = String((s && s.textContent) || '').replace(/[\d.,:]+/g, '#').replace(/\s+/g, ' ').trim();
    const own = d.closest && d.closest('[data-task]'), tid = own ? own.dataset.task : (zone.id === 'detail' || (zone.id === 'main' && view === 'task') ? selTask || '' : '');
    const same = [...zone.querySelectorAll('details')].filter(x => { const o = x.closest('[data-task]'); return (o ? o.dataset.task : tid) === tid && String((x.querySelector('summary') || {}).textContent || '').replace(/[\d.,:]+/g, '#').replace(/\s+/g, ' ').trim() === name; });
    // con il progetto (revisione E): senza, una sezione aperta nel Flusso di un progetto si apriva in quello di un altro
    return `${zone.id}|${tid ? '' : selProject}|${tid}|${name}|${same.indexOf(d)}`;
  }
  function restoreDetails(el) {
    if (!detOpen.size || !el.querySelectorAll) return;
    for (const d of el.querySelectorAll('details')) { const k = detKey(d, el); if (detOpen.has(k) && d.open !== detOpen.get(k)) d.open = detOpen.get(k); }
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', e => {
    const s = e.target && e.target.closest && e.target.closest('summary'), d = s && s.parentElement;
    const zone = d && d.tagName === 'DETAILS' && d.closest('#main, #detail, #side, #head');
    if (!zone) return;
    const k = detKey(d, zone);
    // il clic apre o chiude dopo questo gestore: si legge lo stato al giro dopo
    setTimeout(() => { detOpen.delete(k); detOpen.set(k, d.open); if (detOpen.size > 300) detOpen.delete(detOpen.keys().next().value); }, 0);
  }, true);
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
  // Lasciando un campo, gli aggiornamenti tenuti da parte mentre scrivevi ridisegnano il pannello. Mai con il tasto del
  // mouse (o il dito) ancora giù: il clic che ha tolto il fuoco al campo (per esempio «Fammi le domande») cadrebbe su un
  // pulsante già sostituito, e andava ripetuto. Il ridisegno aspetta il rilascio e parte dopo il clic.
  let pointerHeld = false;
  const flushPending = () => { if (pending.size) { pending.clear(); render(); } };
  document.addEventListener('pointerdown', () => { pointerHeld = true; }, true);
  document.addEventListener('pointerup', () => { pointerHeld = false; setTimeout(flushPending, 0); }, true);
  document.addEventListener('pointercancel', () => { pointerHeld = false; setTimeout(flushPending, 0); }, true);
  document.addEventListener('focusout', () => setTimeout(() => { if (!pointerHeld) flushPending(); }, 60));

  function ring(pct, size = 44, w = 5, color) {
    const r = (size - w) / 2, c = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const col = color || (v >= 100 ? 'var(--green)' : 'var(--blue)');
    return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line)" stroke-width="${w}" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${col}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-dasharray="${c * v / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-size="${Math.round(size / 3.6)}" fill="var(--text)" font-weight="600">${size < 30 ? '' : pct == null ? '–' : v + '%'}</text></svg>`;
  }

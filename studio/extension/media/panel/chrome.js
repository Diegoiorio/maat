// Pannello di Maat Studio — barra laterale e intestazione (Invia/Ricevi).
'use strict';
  // ---------- barra laterale ----------
  function cfgNav() {
    const st = data.setup || {};
    const dot = st.needChoice ? 'amber' : st.ready ? 'green' : 'amber';
    return `<div class="nav ${view === 'welcome' ? 'sel' : ''}" data-nav="welcome"${tipAttr(L('Configurazione'), st.needChoice ? L('Claude Code e Codex sono pronti: scegli quale usare di default.') : st.ready ? L('Motore in uso: {0}. Qui lo cambi e configuri l\'altro.', st.engineLabel) : L('Manca qualcosa per cominciare: clic per configurare.'))}>${ICON.gear}<span class="grow">${L('Configurazione')}</span><span class="etag small">${esc(st.engineLabel || '')}</span><span class="cdot ${dot}"></span></div>`;
  }
  function side() {
    const inb = inboxItems().length;
    const ps = projects();
    let h = `<div class="nav ${selProject === '*' && view === 'home' ? 'sel' : ''}" data-nav="home">${ICON.home}<span class="grow">${L('Tutti i progetti')}</span></div>
      <div class="nav ${view === 'inbox' ? 'sel' : ''}" data-nav="inbox"${tipAttr(L('Da fare per te'), byEngine(CUR(), L('Domande di Claude, task ferme, specifiche pronte, unioni da fare: in tutti i progetti, in ordine di urgenza.')))}>${ICON.inbox}<span class="grow">${L('Da fare per te')}</span>${inb ? `<span class="badge amber">${inb}</span>` : ''}</div>
      <div class="nav ${view === 'tasks' ? 'sel' : ''}" data-tasks="${view === 'tasks' ? tasksFilter : 'active'}"${tipAttr(L('Task'), L('Tutte le task di tutti i progetti, filtrabili per stato: al lavoro, aspettano te, da unire, ferme, unite.'))}>${ICON.list}<span class="grow">${L('Task')}</span></div>
      ${cfgNav()}
      <h2>${L('PROGETTI')}</h2>`;
    h += ps.map(p => {
      const act = active(p), waiting = inboxItems(p.repo).length;
      const drafts = (p.drafts || []).filter(d => d.st !== 'task');
      return `<div class="proj"><div class="row ${p.repo === selProject ? 'sel' : ''}" data-project="${esc(p.repo)}"${vsContext({ webviewSection: 'project', repo: p.repo })}${tipAttr(p.name, L('{0} task attive', act.length) + (waiting ? L(', {0} da fare per te', waiting) : '') + (p.percent != null ? L(', completamento {0}%', p.percent) : ''), p.repo)}>${ring(p.percent, 22, 3)}<span class="grow">${esc(p.name)}</span>${(p.env || []).some(x => x.level === 'error') ? `<span class="c-red"${tipAttr(L('Da sistemare'), (p.env || []).filter(x => x.level === 'error').map(x => x.title).join(' · '))}>⚠</span>` : ''}${waiting ? `<span class="badge amber">${waiting}</span>` : `<span class="count">${act.length}</span>`}</div>` +
        groupAttempts(act).map(({ t, pos }) => `<div class="row task ${pos} ${t.id === selTask && p.repo === selProject ? 'sel' : ''}" data-project="${esc(p.repo)}" data-task="${esc(t.id)}"${t.worktree ? vsContext({ webviewSection: 'task', repo: p.repo, task: t.id }) : ''}${tipAttr(t.title, `${t.idleMin ? L('Nessuna attività da {0} min', t.idleMin) : L(STLABEL[ds(t)])} · ${L(PHASES[t.at])} · ${pctT(t)}`, t.worktree || '')}>${t.doing || (p.running || []).includes(t.id) ? actIcon(t.doing || 'run') : `<span class="dot s-${ds(t)}" role="img" aria-label="${esc(L(STLABEL[ds(t)] || ''))}"></span>`}${tchip(t)}<span class="grow">${esc(t.title.replace(/ · proposta \d+$/, ''))}</span>${altNum(p, t)}<span class="pct">${pctT(t)}</span></div>`).join('') +
        drafts.map(d => `<div class="row task rdraft ${d.id === selDraft && p.repo === selProject ? 'sel' : ''}"><span class="rmain" data-project="${esc(p.repo)}" data-draft="${esc(d.id)}"${tipAttr(dtitle(d), `${L('Specifica')} · ${L(DSTATE[d.st][0])}`)}><span class="dpen c-${DSTATE[d.st][1]}">${ICON.pen}</span><span class="grow">${esc(dtitle(d))}</span></span><button class="rtrash" data-act="draftDelete" data-id="${esc(d.id)}" aria-label="${L('Elimina la bozza')}"${tipAttr(L('Elimina la bozza'), L('Chiede conferma.'))}>${ICON.trash}</button></div>`).join('') + '</div>';
    }).join('');
    h += `<button class="btn small add" data-act="addProject"${tipAttr(L('Aggiungi progetto'), L('Scegli la cartella di un repository git. Le sue task compariranno qui.'))}>+ ${L('Progetto')}</button>`;
    setHTML(document.getElementById('side'), h);
    // Raggiungibili con Tab e attivabili con Invio, come pulsanti.
    // la riga di una bozza contiene il cestino: il ruolo di pulsante va alla sua parte cliccabile (mai un pulsante in un pulsante)
    for (const el of document.querySelectorAll('#side .row:not(.rdraft), #side .rdraft .rmain, #side .nav')) { el.tabIndex = 0; el.setAttribute('role', 'button'); }
  }

  // ---------- intestazione ----------
  const TABS = [['overview', 'Panoramica', 'Lo stato del progetto in una pagina: chi lavora, chi aspetta te, cosa è pronto.'], ['specs', 'Specifiche', 'Le richieste in preparazione: scritte da te, con le domande e le idee di Claude.'], ['flow', 'Flusso', 'Ogni riga è una task, da sinistra a destra le sue fasi.'], ['merge', 'Unioni', 'In che ordine unire le task e cosa succederebbe, simulato prima di farlo.'], ['prev', 'Anteprime', 'Le app avviate dalle task, da vedere qui o nel browser.'], ['activity', 'Attività', 'Tutto quello che è successo, in ordine di tempo.'], ['board', 'Lavagna', 'Le task in colonne per stato: in corso, aspettano te, ferme, pronte da unire, unite. Trascina una pronta su «Unite» per unirla.']];
  // Invia / Ricevi: il ramo rispetto al remoto (conteggi all'ultimo aggiornamento da Git).
  function engTag() {
    const st = data.setup || {}; if (!st.engineLabel) return '';
    return `<span class="etag on click" data-nav="welcome"${tipAttr(L('Motore in uso'), L('Le specifiche e le task nuove partono con {0}. Clic: Configurazione, dove lo cambi.', st.engineLabel))}>${esc(st.engineLabel)}</span>`;
  }
  function syncBox(p) {
    const sy = p.sync; if (!sy || !sy.branch) return '';
    if (!sy.remote) return `<button class="btn ghost small sync" data-act="gitPush"${tipAttr(L('Nessun repository remoto'), L('Il progetto non è collegato a GitHub, GitLab o simili. Clic: VS Code lo collega e pubblica il ramo.'))}>☁ ${L('Collega…')}</button>`;
    const up = sy.upstream ? sy.ahead : null;
    const issues = sy.github ? `<button class="btn ghost small" data-act="ghIssues"${tipAttr(L('Issue di GitHub'), L('Elenca le Issue aperte del repository: quella che scegli diventa una task, o prima una specifica. Non chiude né modifica le Issue.'))}># ${L('Issue')}</button>` : '';
    return `<span class="sync">${issues}<button class="btn ghost small" data-act="gitPull"${tipAttr(L('Ricevi (pull)'), L('Porta qui i commit nuovi di {0}. Solo avanzamento semplice: se servirebbe fondere, Git si ferma e lo dice.', sy.upstream || sy.remote))}>↓ ${L('Ricevi')}${sy.behind ? ` <span class="badge">${sy.behind}</span>` : ''}</button><button class="btn ghost small" data-act="gitPush"${tipAttr(L('Invia (push)'), sy.upstream ? L('Invia a {0} i commit di {1} non ancora inviati. Chiede conferma.', sy.upstream, sy.branch) : L('Il ramo {0} non è ancora su {1}: lo pubblica. Chiede conferma.', sy.branch, sy.remote))}>↑ ${L('Invia')}${up ? ` <span class="badge">${up}</span>` : up === null ? ` <span class="badge">${L('nuovo')}</span>` : ''}</button></span>`;
  }
  const reportBtn = () => `<button class="btn ghost" data-report${tipAttr(L('Resoconto'), L('Cosa è stato unito oggi, cosa è fatto, al lavoro o in attesa, in un documento markdown da copiare.'))}>≡ ${L('Resoconto')}</button>`;
  // la Guida (help.js): sempre in vista, anche nel pannello essenziale
  const guideBtn = () => `<button class="btn ghost hbtn" data-help="${VIEW_HELP[view] || 'start'}"${tipAttr(L('Guida'), L('Cos\'è questa vista, legenda di colori e simboli, problemi frequenti, ricerca.'), 'F1')}>? <span class="srch-l">${L('Guida')}</span></button>`;
  const searchBtn = () => `<button class="btn ghost srch" data-palette${tipAttr(L('Cerca e comanda'), L('Vai a una task, una specifica o un progetto, o lancia un comando. Premi ? per tutti i tasti rapidi.'), L('Ctrl+K oppure /'))}>⌕ <span class="srch-l">${L('Cerca')}</span> <kbd>Ctrl K</kbd></button>`;
  function header() {
    const p = proj();
    let h;
    if (!p) {
      h = `<div class="top">${sideToggle()}<h1>${view === 'welcome' ? L('Configurazione') : view === 'inbox' ? L('Da fare per te') : view === 'focus' ? L('Una alla volta') : view === 'tasks' ? L('Task') : L('Tutti i progetti')}</h1>${helpBtn(VIEW_HELP[view] || 'home', 'hq-view')}<span class="sub">${view === 'welcome' ? L('Claude Code o Codex: ne basta uno, i passi li faccio io') : view === 'tasks' ? L('In tutti i progetti · clic su una task per aprirla') : view === 'focus' ? L('Le cose che aspettano te, in ordine: rispondi, unisci, poi passa alla prossima') : view === 'inbox' ? L('In ordine di urgenza, in tutti i progetti') : plural(projects().length, L('progetto'), L('progetti'))}</span><span id="busy">${data.busy ? `<span class="busy"><span class="spin"></span>${esc(data.busy)}</span>` : ''}</span><div class="spacer"></div>
        ${modeToggle()}${essential() ? '' : reportBtn()}${guideBtn()}${searchBtn()}${projects().length ? `<button class="btn primary" data-act="newSpec"${tipAttr(L('Nuova specifica'), byEngine(CUR(), L('Scrivi cosa vuoi, con l\'aiuto della guida. Poi scegli: domande di Claude, brainstorming, o task subito.')), L('Ctrl+Invio per avviare'))}>+ ${L('Nuova specifica')}</button>` : ''}</div>`;
    } else {
      // il numero di «da fare per te» sta nella barra laterale e nella striscia dell'attenzione: non anche sulla scheda
      const nd = (p.drafts || []).filter(d => d.st !== 'task').length;
      h = `<div class="top has2">${sideToggle()}<h1>${esc(p.name)}</h1>${helpBtn(VIEW_HELP[view] || 'overview', 'hq-view')}<button class="sub mono linkbtn" data-act="setBaseBranch" data-project="${esc(p.repo)}"${tipAttr(L('Ramo principale'), L('Le task nuove partono da qui e qui si uniscono. Clic per cambiarlo.'), p.repo)}>${esc(p.base)} ▾</button>${folderBtns(p.repo, null, p.repo)}
        ${p.percent != null ? `<span class="ptot"${tipAttr(L('Completamento del progetto'), L('Media delle task attive (non ancora unite) con un avanzamento misurabile, la stessa della barra di stato: le fasi pesano 15 piano, 45 codice e test, 20 revisione, 15 prova reale, 5 registro; le fatte contano 100. Le native senza piano non entrano nella media.'))}>${bar(p.percent)}<b>${p.percent}%</b></span>` : ''}
        <span id="busy">${data.busy ? `<span class="busy"><span class="spin"></span>${esc(data.busy)}</span>` : ''}</span><div class="spacer"></div>
        ${essential() ? '' : engTag()}${syncBox(p)}${essential() ? '' : reportBtn()}${guideBtn()}${searchBtn()}<button class="btn ${view === 'overview' ? 'ghost' : 'primary'}" data-act="newSpec"${tipAttr(L('Nuova specifica'), byEngine(CUR(), L('Scrivi cosa vuoi, con l\'aiuto della guida. Poi scegli: domande di Claude, brainstorming, o task subito.')), L('Ctrl+Invio per avviare'))}>+ ${L('Nuova specifica')}</button></div>
        <div class="top2"><div class="tabs" id="tabs">${projectTabs().shown.map(([v, l, tip]) => `<button data-v="${v}" class="${view === v || (view === 'task' && v === taskFrom) || (v === 'specs' && (view === 'studio' || view === 'draft')) ? 'on' : ''}"${tipAttr(L(l), L(tip))}>${L(l)}${v === 'specs' && nd ? ` <span class="badge">${nd}</span>` : ''}</button>`).join('')}</div>${projectTabsMore()}<span class="spacer"></span>${modeToggle()}</div>`;
    }
    setHTML(document.getElementById('head'), h);
  }


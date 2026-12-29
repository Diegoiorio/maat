// Pannello di Maat Studio — dettaglio di una task e proposte alternative.
'use strict';
  // ---------- dettaglio di una task ----------
  // stato · fase · avanzamento, senza ripetere le parti uguali (una task fatta diceva «Fatta · Fatta · Fatta»)
  function stateLine(t) {
    const st = L(STLABEL[ds(t)]), ph = L(PHASES[t.at]), pl = String(prog(t).label || '');
    const norm = x => String(x).trim().toLowerCase();
    return `${esc(st)}${norm(ph) !== norm(st) ? ` · ${esc(ph)}` : ''}${pl && norm(pl) !== norm(st) && norm(pl) !== norm(ph) ? ` <span class="faint progsrc"${progTip(t)}>· ${esc(pl)}</span>` : ''}`;
  }
  // La pagina intera della task: in cima «← Torna» alla vista di prima, poi la stessa scheda del dettaglio (testata,
  // schede Riepilogo / Dal vivo / File / Storia…), larga, con le sezioni del riepilogo affiancate quando c'è spazio.
  function taskPage() {
    const t = task(selTask);
    const back = { flow: L('Flusso'), merge: L('Unioni'), prev: L('Anteprime'), overview: L('Panoramica'), board: L('Lavagna'), activity: L('Attività'), specs: L('Specifiche') }[taskFrom] || L('Flusso');
    // la riga git della task, sempre in vista: il suo ramo, da dove è partita, dove si unirà; e come annullarla
    const git = t ? `<div class="tpgit small"><span class="mono"${tipAttr(L('Ramo della task'), L('La task lavora qui, in una cartella sua, senza toccare gli altri rami.'), t.worktree || '')}>⎇ ${esc(t.branch)}</span>${t.st === 'merged' ? `<span>${L('unita in')} <b class="mono">${esc(t.base)}</b></span>` : `<span${tipAttr(L('Ramo di partenza e di unione'), L('La task è partita da questo ramo e, quando premi «Unisci», ti propone di unirsi qui (puoi sceglierne un altro).'))}>${L('parte da')} <b class="mono">${esc(t.base)}</b> → ${L('si unisce in')} <b class="mono">${esc(t.base)}</b></span>`}<span class="grow"></span>${t.st !== 'merged' && t.worktree ? `<button class="btn small danger" data-act="remove" data-id="${esc(t.id)}"${tipAttr(L('Annulla e cancella'), L('Butta via questa task: cartella e ramo spariscono, «{0}» resta com\'era. Prima salva una copia recuperabile.', t.base))}>${L('Annulla e cancella…')}</button>` : t.st === 'merged' && t.mergeCommit && !t.reverted ? `<button class="btn small danger" data-act="revert" data-id="${esc(t.id)}"${tipAttr(L('Annulla l\'unione'), L('Toglie da «{0}» le modifiche di questa task con un commit di annullamento.', t.base))}>${L('Annulla l\'unione…')}</button>` : ''}</div>` : '';
    return `<div class="taskpage"><div class="tpback"><button class="btn small" data-task-back>← ${esc(L('Torna a {0}', back))}</button>${t ? `<span class="faint small ell">${esc(projOfTask(t.id).name || '')} › ${esc(t.title)}</span>` : ''}</div>${git}${detailView()}</div>`;
  }
  // L'esito dei test della task in parole: ✓ verdi (quanti), ✕ rossi (quanti falliti su quanti, e quali), da rifare,
  // mai eseguiti. k come mergeTests del Flusso: ok / ko / stale / none / '' (nessun comando dei test).
  // test rossi su cui il giro di correzione si è fermato perché Claude non ha cambiato il codice: il guasto non è della
  // task (lo stesso criterio dell'estensione, testsNotTask)
  // (lo stesso criterio dell'estensione: gli stessi test rossi anche sul ramo di unione, senza la task)
  function testsNotTask(t) { return !!(t && t.testVerdict && t.testVerdict.kind === 'preexisting' && t.testState === 'fresh' && t.lastTest && !t.lastTest.ok); }
  // giro di correzione davvero in corso: Claude al lavoro, la task appena fatta (i test stanno per ripartire) o una task
  // nativa a fine turno. Sessione ferma o altro: il rosso torna a vedersi.
  // «Claude corregge» solo mentre Claude lavora: a task di nuovo fatta il giro è finito e si aspettano i test (testStep: fixwait)
  // (ciclo 4) anche appena aperto il giro, prima che Claude cominci (stato non ancora riscritto dopo la richiesta): non
  // «Claude ha finito la correzione», al più per 10 minuti
  function fixJustAsked(t) { const f = t.testFix; return t.st === 'done' && !!f.at && !(Number(t.statusAt) > f.at) && !(t.lastTest && t.lastTest.at > f.at) && Date.now() - f.at < 600000; }
  function testsFixing(t) { const f = t && t.testFix; return !!(f && f.n && !f.ok && !f.stopped && (t.st === 'run' || (t.st === 'you' && t.status && t.status.native && !t.ask) || fixJustAsked(t))); }
  // giro di correzione finito (task di nuovo fatta) con i test non ancora ripartiti: l'esito rosso è di prima della correzione
  function testsFixWait(t) { const f = t && t.testFix; return !!(f && f.n && !f.ok && !f.stopped && t.st === 'done' && !(f.at && t.lastTest && t.lastTest.at > f.at) && !fixJustAsked(t)); }
  // Claude ha finito (task fatta) e nell'ultimo messaggio ti chiede qualcosa (finisce con «?»): il testo, o ''
  function doneAsk(t) { const lv = t && t.st === 'done' && t.live; return lv && lv.endTurn && /\?\s*$/.test(String(lv.lastSayEnd || lv.lastSay || '')) ? String(lv.lastSay || lv.lastSayEnd) : ''; }
  function testVerdict(p, t) {
    const has = (p.testSuites || []).some(x => x.enabled && !x.onDemand) || !!p.testCommand;
    // per suite: una suite richiesta rossa su questo codice rende rossa la task anche se un'altra non è ancora stata
    // eseguita (prima il pannello diceva «mai eseguiti» e la posta «Test rossi»)
    // (S.suitesState: una suite richiesta rossa su questo codice rende «fresh» e rosso l'esito complessivo)
    const req = (t.suites || []).filter(x => x.enabled && !x.onDemand), r = t.lastTest;
    const k = r && t.testState === 'fresh' ? (r.ok ? 'ok' : 'ko') : r && t.testState === 'stale' ? 'stale' : has ? 'none' : '';
    const todo = req.length > 1 ? req.filter(x => x.state === 'none').map(x => x.name) : [];
    if (!k) return { k, html: '' };
    const n = x => (typeof x === 'number' ? x.toLocaleString() : null);
    const tot = typeof r?.passed === 'number' && typeof r?.failed === 'number' ? r.passed + r.failed : null;
    const when = r ? ` <span class="faint">· ${ago(r.at)}${r.command ? ` · <span class="mono">${esc(r.command)}</span>` : ''}</span>` : '';
    let html;
    if (k === 'ko' && testsNotTask(t)) return { k: 'nottask', html: `<div class="small" style="margin-top:4px">≠ ${L('Test rossi, ma non per questa task')}${when}</div><div class="muted small" style="margin-top:4px">${L('Gli stessi test falliscono anche su {0} senza questa task (provato con le stesse suite): il guasto viene da prima. La task prosegue verso l\'unione.', esc(t.testVerdict.into || t.base))}</div>` };
    if (k === 'ok') html = `<div class="small c-green" style="margin-top:4px">✓ ${n(r.passed) ? L('Test verdi: {0} passati', n(r.passed)) : L('Test verdi')}${when}</div>`;
    else if (k === 'ko') {
      const names = (r.failedNames || []).slice(0, 5);
      html = `<div class="small c-red" style="margin-top:4px">✕ ${r.failed != null && tot ? L('{0} test falliti su {1}', n(r.failed), n(tot)) : L('Test rossi')}${when}</div>${names.length ? `<ul class="failnames">${names.map(x => `<li class="mono">${esc(x)}</li>`).join('')}${(r.failedNames || []).length > 5 ? `<li class="faint">${L('e altri {0}', r.failedNames.length - 5)}</li>` : ''}</ul>` : ''}<div class="muted small" style="margin-top:4px">${L('Prima di unire: fai correggere a Claude (riceve l\'errore e i nomi dei test) oppure, se il test fallisce per un motivo che non c\'entra con questa task, unisci comunque.')}</div>`;
    } else if (k === 'stale') html = `<div class="small c-amber" style="margin-top:4px">↻ ${L('Il codice è cambiato dopo l\'ultima esecuzione: l\'esito di allora non vale più.')}${when}</div>`;
    else html = `<div class="small c-amber" style="margin-top:4px">○ ${todo.length && todo.length < req.length ? L('Mancano ancora i test di: {0}.', esc(todo.join(', '))) : L('I test non sono ancora stati eseguiti su questo codice.')}</div>`;
    if (k === 'ko' && todo.length) html += `<div class="faint small">${L('Mancano ancora i test di: {0}.', esc(todo.join(', ')))}</div>`;
    return { k, html };
  }
  function detailView() {
    const t = task(selTask);
    if (!t) return `<div class="calm" style="margin-top:30px">${L('Seleziona una task per vedere a che punto è, cosa aspetta e quali file tocca.')}</div>`;
    const p = projOfTask(t.id);
    const nq = t.st === 'you' ? Math.max(1, t.questions.length) : 0;
    const tabs = [['summary', L('Riepilogo')], ...((t.alts || []).length ? [['compare', `⇄ ${L('Confronto')} <span class="count">${t.alts.length + 1}</span>`]] : []), ...(t.live ? [['live', `${L('Dal vivo')}${t.st === 'run' && Date.now() - t.live.lastAt < 90000 ? ' <span class="pulse on"></span>' : ''}`]] : []), ['questions', `${L('Domande')}${nq ? ` <span class="badge amber">${nq}</span>` : ''}`], ['spec', L('Specifica')], ['files', `${L('File')} <span class="count">${t.files.length}</span>${t.risk && t.risk.first ? ` <span class="badge risk"${tipAttr(L('Rischio delle modifiche'), t.risk.first === 1 ? L('Da guardare per primo: 1 file') : L('Da guardare per primi: {0} file', t.risk.first))}>⚑ ${t.risk.first}</span>` : ''}`], ['timeline', L('scheda\u0004Cronologia')], ['history', L('Storia')]];
    // la scheda scelta resta quella dell'utente: se adesso non c'è (domanda già risposta, «Dal vivo» letto a vuoto per un
    // momento) si mostra il riepilogo, ma senza dimenticare la scelta: quando torna, si torna lì
    let tab = dtab;
    if (tab === 'questions' && t.st !== 'you') tab = 'summary';
    let body = '', DT; // DT: le schede in vista e il menu «Altro ▾» (mode.js)
    if (tab === 'live' && !t.live) tab = 'summary';
    if (tab === 'compare' && !(t.alts || []).length) tab = 'summary';
    if (tab === 'questions') body = answerForm('task', t);
    else if (tab === 'live') body = liveTab(p, t);
    else if (tab === 'compare') body = compareView(p, t);
    else if (tab === 'spec') body = `<div class="sdh"><h2 class="hx grow">${t.hasSpec ? L('Specifica') : L('Richiesta')}</h2>${t.hasSpec ? `<button class="btn small" data-act="openSpec" data-id="${esc(t.id)}">${L('Apri nell\'editor')}</button>` : ''}</div><div class="md small-md">${t.hasSpec || t.spec ? MD.render(t.spec || t.request) : `<p>${esc(t.request)}</p>`}</div>`;
    else if (tab === 'files') body = filesTab(p, t);
    else if (tab === 'timeline') body = timelineTab(p, t);
    else if (tab === 'history') body = historyTab(t);
    else { const adv = taskAdvice(p, t); body = (t.st === 'done' && adv && /^tred:/.test(adv.id || '') ? '' : adviceBox(adv)) + summaryTab(p, t); } // il consiglio del momento (advice.js); quello dei test rossi no su una task fatta: il riquadro qui sotto dice lo stesso con i pulsanti
    // una task fatta ma non unita: la testata dice a che punto è (test rossi, si unirà da sola, tocca a te), lo stesso
    // stato del pallino «Unione»; il cerchio resta verde solo quando non c'è niente da fare o da aspettare
    const hm = t.st === 'done' ? mergeState(p, t) : null, hcol = hm && hm.label ? ({ hold: 'amber', you: 'amber', auto: 'blue', merging: 'blue', after: 'violet' })[hm.k] : null;
    return `<div class="dhead">${ring(prog(t).pct, 54, 5, hcol ? `var(--${hcol})` : t.st === 'done' || t.st === 'merged' ? 'var(--green)' : t.st === 'you' ? 'var(--amber)' : t.st === 'stop' ? 'var(--red)' : undefined)}<div class="grow"><div class="small" style="color:var(--${hcol || STCOLOR[ds(t)]})">${hcol ? `${esc(L('Fatta'))} · ${esc(hm.label)}` : stateLine(t)}</div><h2 class="dtitle">${tchip(t, 'lg')}${esc(t.title)}</h2><div class="faint small mono ell"${tipAttr(L('Ramo'), '', t.worktree || '')}>${esc(t.branch)}</div>${t.worktree ? `<div class="fpath"><span class="mono faint small ell"${tipAttr(L('Cartella della task'), '', t.worktree)}>${esc(t.worktree)}</span>${folderBtns(p.repo, t.id, t.worktree)}</div>` : ''}${ghLine('task', t, p)}</div></div>
      <div class="dtabs">${(DT = detailTabs(tabs, t)).shown.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-dtab="${k}" ${k === 'questions' && t.st !== 'you' ? 'disabled' : ''}>${l}</button>`).join('')}${DT.more}${helpBtn(DTAB_HELP[tab] || 'detail', 'hq-tabs')}</div>
      <div class="dbody dbody-${esc(tab)}">${body}</div>`;
  }
  // Issue di GitHub d'origine e pull request collegate (task e bozze). Le PR si chiedono a GitHub solo col clic.
  const PRSTATE = { open: ['aperta', 'green'], merged: ['unita', 'violet'], closed: ['chiusa', 'red'] };
  function ghLine(kind, it, p) {
    const iss = it.issue && it.issue.number ? `<button class="link" data-act="openGh" data-url="${esc(it.issue.url || '')}"${tipAttr(L('Apri su GitHub'), '', it.issue.url || '')}>Issue #${it.issue.number}</button>` : '';
    if (!iss && !(kind === 'task' && p && (p.sync || {}).github && it.branch)) return '';
    const g = it.gh || {};
    const ask = label => `<button class="link" data-act="ghLinks" data-kind="${kind}" data-id="${esc(it.id)}"${tipAttr(L('Pull request collegate'), kind === 'task' ? L('Chiede a GitHub le PR che citano l\'Issue e, se il ramo della task è pubblicato, quelle aperte da quel ramo.') : L('Chiede a GitHub le PR che citano l\'Issue.'))}>${label}</button>`;
    let prs;
    if (g.loading) prs = `<span class="faint">${L('cerco le PR…')}</span>`;
    else if (g.error) prs = `<span style="color:var(--red)">${esc(g.error)}</span> ${ask(L('Riprova'))}`;
    else if (g.prs) prs = g.prs.length ? g.prs.map(pr => { const [lab, col] = PRSTATE[pr.state] || PRSTATE.open; return `<button class="link" data-act="openGh" data-url="${esc(pr.url)}"${tipAttr(`PR #${pr.number}`, pr.title, pr.url)}>PR #${pr.number}</button> <span style="color:var(--${col})">(${L(lab)})</span>`; }).join(' · ') + ` ${ask('↻')}` : `<span class="faint">${L('nessuna PR collegata')}</span> ${ask('↻')}`;
    else prs = ask(L('PR collegate'));
    return `<div class="small ghline">${iss}${iss ? ' · ' : ''}${prs}</div>`;
  }
  function summaryTab(p, t) {
    const s = t.status || {};
    let box = '';
    if (t.st === 'you') {
      const qs = t.questions;
      const simple = qs.length === 1 && qs[0].options.length && !qs[0].why && !qs[0].doubt;
      box = `<div class="ask"><div class="q">${qs.length > 1 ? byEngine(t, L('Claude ha {0} domande', qs.length)) : byEngine(t, L('Claude ha una domanda'))}</div><p>${esc(qs.length ? qs[0].text : L('La domanda è nel terminale della task.'))}</p>
        ${simple ? qs[0].options.map(o => `<button class="opt ${o.recommended ? 'rec' : ''}" data-act="answer" data-id="${esc(t.id)}" data-arg="${esc(o.label)}"${tipAttr(L('Rispondi così'), byEngine(t, L('Scrive questa risposta nel terminale di Claude.')))}>${esc(o.label)}<small>${o.recommended ? L('Consigliata') + (o.detail ? ' · ' : '') : ''}${esc(o.detail)}</small></button>`).join('') : ''}
        ${!qs.length && s.step === 'plan' ? `<div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="answer" data-id="${esc(t.id)}" data-arg="Approvo il piano: procedi."${tipAttr(L('Approva il piano'), byEngine(t, L('Scrive a Claude che il piano va bene e può passare al codice. Il piano è nel terminale; i punti sono nel riepilogo.')))}>${L('Approva il piano')}</button></div>` : ''}
        <div class="btnrow" style="margin-top:8px"><button class="btn small warn" data-dtab="questions">${simple ? L('Rispondi con dettagli') : L('Rispondi')} →</button><button class="btn small" data-act="terminal" data-id="${esc(t.id)}">${L('Terminale')}</button></div></div>`;
    } else if (t.notStarted) {
      box = startBox(t, 'task');
    } else if (t.st === 'run' && t.ask) {
      box = askBox(t);
    } else if (t.st === 'run' && t.halt) {
      box = haltBox(t);
    } else if (t.st === 'run' && t.notSent) {
      box = `<div class="info" style="border-color:rgba(210,153,34,.7)"><b>⚠ ${byEngine(t, L('Il tuo messaggio non è arrivato a Claude'))}</b><div class="muted small" style="margin-top:4px">${byEngine(t, L('Claude non ha cominciato a leggerlo: la riga è rimasta nel terminale in attesa di Invio. «Invia ora» la manda; se non basta, guarda nel terminale cosa chiede.'))}</div><div class="btnrow" style="margin-top:8px"><button class="btn primary small" data-act="taskEnter" data-id="${esc(t.id)}">${L('Invia ora')}</button><button class="btn small" data-act="terminal" data-id="${esc(t.id)}">${L('Mostra il terminale')}</button></div></div>`;
    } else if (t.st === 'run' && t.waitsYou !== null && t.waitsYou !== undefined) {
      // Maat Assurance con file cambiati: spesso Claude ha fatto una modifica piccola e si è fermato senza chiudere il
      // percorso (niente «fatta», niente registro). Lo diciamo, e «Segna fatta» chiude la task da qui.
      const off = t.mode !== 'free' && (t.files || []).length;
      box = `<div class="info" style="border-color:rgba(210,153,34,.7)"><b>⚠ ${off ? byEngine(t, L('Claude ha finito il turno senza chiudere il percorso Maat')) : byEngine(t, L('Claude ha finito il turno e aspetta una tua risposta'))}</b><div class="muted small" style="margin-top:4px">${off ? L('Ha lasciato {0} e ti ha scritto nel terminale. Se il lavoro va bene, «Segna fatta» la porta ai test e all\'unione; altrimenti rispondigli qui sotto.', plural(t.files.length, L('file cambiato'), L('file cambiati'))) : L('Ti ha scritto nel terminale invece che nel pannello. Rispondi qui sotto o nel terminale: il lavoro riprende appena gli rispondi.')}</div>${t.waitsYou ? `<div class="lastsay"><span class="faint small">${byEngine(t, L('Claude ha scritto'))}</span><div class="md small-md">${MD.render(t.waitsYou)}</div></div>` : ''}<div class="btnrow" style="margin-top:8px"><button class="btn primary small" data-act="taskReply" data-id="${esc(t.id)}">${byEngine(t, L('Rispondi a Claude'))}</button>${off ? `<button class="btn small" data-act="markDone" data-id="${esc(t.id)}"${tipAttr(L('Segna fatta'), L('La task passa a «fatta»: poi i test finali e l\'unione, come sempre.'))}>✓ ${L('Segna fatta')}</button>` : ''}<button class="btn small" data-act="terminal" data-id="${esc(t.id)}">${L('Mostra il terminale')}</button></div></div>`;
    } else if (t.st === 'run') {
      box = t.idleMin
        ? `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>${L('Ferma da {0} min?', t.idleMin)}</b> ${byEngine(t, L('Lo stato dice che Claude lavora, ma la sessione non fa niente. Di solito aspetta un permesso nel terminale.'))}<div class="muted small" style="margin-top:6px">${byEngine(t, L('Nel terminale cerca una domanda come «Do you want to…?»: scegli con le frecce e premi Invio. Se invece Claude si è bloccato, scrivigli cosa fare o fermalo: il lavoro resta.'))}</div><div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="terminal" data-id="${esc(t.id)}">${L('Apri il terminale')}</button>${helpBtn('trouble')}</div></div>`
        : `<div class="info run">${actIcon(t.doing || 'think', true)}<b>${L('Adesso:')}</b> ${esc(t.now || t.state)}${t.askMaybe ? `<div class="small" style="margin-top:6px">${byEngine(t, L('Se nel terminale compare «Do you want to proceed?», Claude aspetta il tuo permesso: le sessioni avviate da questa versione lo mostrano qui con i pulsanti; per questa rispondi nel terminale.'))} <button class="link small" data-act="terminal" data-id="${esc(t.id)}">${L('Mostra il terminale')}</button></div>` : ''}${t.live ? `<div class="minifeed">${feedList({ feed: t.live.feed.filter(x => x.kind !== 'say').slice(-4) }, t.id)}</div><button class="link small" data-dtab="live">${L('Tutto il diario →')}</button>` : `<br><span class="muted small">${byEngine(t, L('Non serve fare niente: quando Claude avrà bisogno di te, la task diventa gialla e arriva una notifica.'))}</span>`}</div>`;
    } else if (t.st === 'stop') {
      box = `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>${L('Ferma.')}</b> ${esc(t.state)}.<div class="muted small" style="margin-top:6px">${t.alive ? byEngine(t, L('Claude si è fermato: il motivo è nel terminale. Leggilo e scrivigli cosa fare; il worktree e le modifiche restano.')) : (t.exit ? (t.exit.code ? byEngine(t, L('Il terminale di Claude è uscito con il codice {0}: di solito un accesso scaduto, impostazioni non valide o una versione vecchia. Il messaggio era nel terminale.', t.exit.code)) : byEngine(t, L('Il terminale si è chiuso prima che Claude partisse.'))) + ' ' : '') + byEngine(t, L('La sessione di Claude si è chiusa (VS Code riavviato, terminale chiuso o un errore). Il lavoro fatto resta nel worktree: «Riprendi la conversazione» riparte da dove era.'))}</div><div class="btnrow" style="margin-top:8px">${t.alive ? `<button class="btn small" data-act="terminal" data-id="${esc(t.id)}">${L('Apri il terminale')}</button>` : `<button class="btn small primary" data-act="resume" data-id="${esc(t.id)}">${L('Riprendi la conversazione')}</button>`}</div></div>`;
    } else if (t.st === 'done') {
      const sim = (p.sim || {})[t.id];
      // l'esito dei test detto per esteso (quanti, quali falliti), e il pulsante principale segue l'esito: rossi → correggi,
      // da rifare o mai eseguiti → esegui, verdi → unisci. «Unisci» resta, ma non in evidenza se i test non sono verdi.
      const tv = testVerdict(p, t), choose = t.altState === 'choose', mt = mergeTarget(p, t), into = esc(mt.base);
      const border = choose ? 'rgba(57,197,207,.55)' : tv.k === 'ko' ? 'rgba(248,81,73,.6)' : tv.k === 'ok' || !tv.k ? 'rgba(63,185,80,.5)' : 'rgba(210,153,34,.7)';
      const ms = mergeState(p, t), waitNow = ms.k === 'auto' || ms.k === 'merging' || (ms.k === 'hold' && !ms.fix && !ms.runTests);
      const head = choose ? L('Da scegliere.') : ms.k === 'merging' ? L('Fatta: si sta unendo.') : ms.k === 'auto' ? L('Fatta: si unirà da sola.') : tv.k === 'ko' ? L('Fatta, ma i test sono rossi.') : tv.k === 'stale' ? L('Fatta, ma i test sono da rifare.') : tv.k === 'none' ? L('Fatta: mancano i test.') : tv.k === 'nottask' ? L('Fatta: test rossi, ma non per questa task.') : L('Fatta.');
      const btns = waitNow ? mergeCtas(p, t, ms) : choose ? `<span class="muted small">${L('È una di {0} proposte per la stessa richiesta: confrontale qui sotto e scegline una.', t.alts.length + 1)}</span>`
        : tv.k === 'ko' ? `${fixTestsBtn(t, t.lastTest).replace('class="btn small fixbtn"', 'class="btn small primary fixbtn"')}<button class="btn small" data-act="showOutput">${L('Mostra l\'uscita')}</button><button class="btn small" data-act="runTests" data-id="${esc(t.id)}">${L('Rifai i test')}</button><button class="btn small" data-act="merge" data-id="${esc(t.id)}"${tipAttr(L('Unisci comunque'), L('I test di questo codice sono rossi: la conferma lo ricorda prima di unire.'))}>${L('Unisci comunque in «{0}»…', into)}</button>`
        : tv.k === 'stale' || tv.k === 'none' ? `<button class="btn small primary" data-act="runTests" data-id="${esc(t.id)}">${ICON.test} ${L('Esegui i test')}</button><button class="btn small" data-act="merge" data-id="${esc(t.id)}">${L('Unisci in «{0}»…', into)}</button>`
        : `<button class="btn small primary" data-act="merge" data-id="${esc(t.id)}">${L('Unisci in «{0}»…', into)}</button>`;
      const where = choose ? '' : `<div class="small" style="margin-top:4px">${L('Si unisce in')} <b class="mono">${into}</b>${mt.after.length ? ` · <span class="c-violet">${L('solo dopo «{0}»: è nata dal suo ramo', esc(mt.after.join('», «')))}</span>` : ''}</div>${ms.why && ms.k !== 'after' ? `<div class="small mwhy ms-${ms.k}" style="margin-top:4px"><b>${esc(L('Non ancora unita.'))}</b> ${esc(ms.why)} <span class="muted">${esc(ms.advice)}</span></div>` : ''}${doneAsk(t) ? `<div class="lastsay"><span class="faint small">${byEngine(t, L('Claude ti ha scritto dopo aver finito'))}</span><div class="md small-md">${MD.render(doneAsk(t))}</div><div class="muted small" style="margin-top:4px">${L('Unire si può anche da qui: «Unisci in…» fa il commit e l\'unione, con la conferma. Rispondi a Claude solo se vuoi che lo faccia lui o se ti chiede altro.')}</div><div class="btnrow" style="margin-top:6px"><button class="btn small" data-act="taskReply" data-id="${esc(t.id)}">${byEngine(t, L('Rispondi a Claude'))}</button></div></div>` : ''}`;
      box = `<div class="info" style="border-color:${border}"><b>${head}</b>${where}${tv.html}${sim ? `<div class="small" style="margin-top:4px">${L('Simulazione su {0}:', esc(t.base))} <span class="${sim.kind === 'ok' ? 'ok' : 'ko'}">${esc(sim.text)}</span>${sim.files ? ` ${L('in')} <span class="mono">${sim.files.map(esc).join(', ')}</span>` : ''}${sim.kind === 'ok' ? ` <span class="faint">· ${L('git non vede conflitti; non dice se il codice funziona')}</span>` : ''}</div>` : ''}<div class="btnrow" style="margin-top:8px">${btns}${choose || ms.k === 'merging' ? '' : changeBtn(t)}</div>${choose ? '' : changeForm(p, t)}</div>`;
    } else if (t.st === 'block') {
      box = `<div class="info" style="border-color:rgba(176,131,240,.5)"><b>${L('In attesa.')}</b> ${L('Parte da sola quando «{0}» è unita.', esc(t.waitingForTitle))}<div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="unwait" data-id="${esc(t.id)}"${tipAttr(L('Non aspettare più'), L('La task parte subito dal ramo principale com\'è adesso.'))}>${L('Non aspettare più')}</button></div></div>`;
    } else if (t.st === 'merged') {
      const undo = t.reverted ? '' : t.mergeCommit
        ? `<button class="btn small" data-act="revert" data-id="${esc(t.id)}"${tipAttr(L('Annulla l\'unione'), L('Aggiunge un commit che toglie le modifiche di questa task (git revert). La storia resta. Se si intrecciano con lavori arrivati dopo, si ferma senza cambiare niente.'))}>↶ ${L('Annulla l\'unione…')}</button>`
        : `<span class="faint small"${tipAttr(L('Annulla l\'unione'), L('Si può solo per le task unite dal pannello (da questa versione in poi): di queste so quale commit togliere.'))}>${L('Annullare l\'unione non è disponibile per questa task')}</span>`;
      box = t.reverted
        ? `<div class="info" style="border-color:rgba(210,153,34,.5)"><b>${L('Unione annullata')}</b> ${L('{0}: le sue modifiche sono state tolte da {1} con un commit nuovo.', ago(t.revertedAt), esc(t.base))}</div>`
        : `<div class="info" style="border-color:rgba(63,185,80,.5)"><b>${L('Unita')}</b> ${L('in {0} {1}.', esc(t.base), ago(t.mergedAt))}<div class="btnrow" style="margin-top:8px">${changeBtn(t)}${t.worktree ? `<button class="btn small" data-act="remove" data-id="${esc(t.id)}">${L('Togli worktree e ramo')}</button>` : ''}${undo}</div>${changeForm(p, t)}</div>`;
    }
    if (t.st === 'run' && t.thinkMin) box = box.replace('<div class="info run">', '<div class="info run think">');
    const steps = t.phase.map((x, i) => `<li class="${x === 'merged' ? 'done' : x}"><span class="d"></span><span class="name">${L(PHASES[i])}</span>${x === 'done' ? `<span class="when">${L('fatto')}</span>` : x === 'run' ? `<span class="when">${L('adesso')}</span>` : x === 'you' ? `<span class="when">${L('aspetta te')}</span>` : ''}${t.phaseTimes && t.phaseTimes[i] ? `<span class="when">${dur(t.phaseTimes[i])}</span>` : ''}${i === t.at && s.note && t.st !== 'done' && t.st !== 'merged' ? `<div class="ops">${esc(L(s.note))}</div>` : ''}</li>`).join('');
    const todoDone = t.todo.filter(x => x.done).length;
    const todo = t.todo.length ? `<div class="sec"><h2 class="hx">${L('Piano · {0} di {1}', todoDone, t.todo.length)}</h2>${bar(100 * todoDone / t.todo.length, 'thin')}<ul class="todo">${t.todo.map(x => `<li class="${x.done ? 'on' : ''}"><span class="cbx">${x.done ? '✓' : ''}</span>${esc(x.text)}</li>`).join('')}</ul></div>` : '';
    const runs = t.testRuns || [], last = 'lastTest' in t ? t.lastTest : runs.slice(-1)[0], busyTests = (p.running || []).includes(t.id);
    // una chip per suite (solo se le suite sono più di una o hanno un nome): ✓ verde, ✕ rossa, ↻ da rifare, ○ non eseguita
    const sv = t.suites || [], req = (p.testSuites || []).filter(x => x.enabled && !x.onDemand);
    const suiteChip = x => {
      const st = !x.enabled ? 'off' : x.state === 'stale' ? 'stale' : !x.last ? 'none' : x.last.ok ? 'ok' : 'ko';
      const txt = { ok: L('verde su questo codice'), ko: L('rossa su questo codice'), stale: L('da rifare: il codice è cambiato dopo l\'ultima esecuzione'), none: L('non eseguita su questo codice'), off: L('disattivata') }[st];
      const can = t.worktree && x.enabled && !busyTests;
      return `<button class="tag btnchip ${{ ok: 'ok', ko: 'ko', stale: 'warn' }[st] || ''}" data-act="runSuite" data-id="${esc(t.id)}" data-arg="${esc(x.name)}" ${can ? '' : 'disabled'}${tipAttr(x.name, `${txt}${x.onDemand ? ' · ' + L('solo a richiesta: non blocca l\'unione') : ''} · ${x.command || ''}`, can ? L('Clic per eseguirla') : '')}>${{ ok: '✓', ko: '✕', stale: '↻', none: '○', off: '–' }[st]} ${esc(x.name)}${x.onDemand ? ` <span class="faint">${L('a richiesta')}</span>` : ''}</button>`;
    };
    const chips = sv.length > 1 || (sv[0] && sv[0].name !== 'Test') ? `<div class="chips" style="margin-bottom:6px">${sv.map(suiteChip).join(' ')}</div>` : '';
    const what = req.length === 1 ? req[0].command : req.length ? req.map(x => x.name).join(' + ') : p.testCommand;
    const tests = `<div class="sec"><h2 class="hx">${L('Test')}</h2>
      ${t.tests ? `<div class="small" style="margin-bottom:6px">${byEngine(t, L('Riportati da Claude:'))} <b class="${t.tests.failed ? 'c-red' : 'c-green'}">${L('{0} passati', t.tests.passed ?? '?')}${t.tests.failed ? `, ${plural(t.tests.failed, L('fallito'), L('falliti'))}` : ''}</b>${t.tests.note ? ` · ${esc(t.tests.note)}` : ''}</div>` : ''}
      ${chips}
      ${last && t.testState === 'stale' ? `<div class="small c-amber" style="margin-bottom:6px">⚠ ${L('Il codice è cambiato dopo questa esecuzione: l\'esito qui sotto non vale più. Rieseguili prima di unire.')}</div>` : ''}
      ${last ? `<div class="trun ${t.testState === 'stale' ? 'stale' : last.ok ? 'ok' : 'ko'}"><b>${last.ok ? L('✓ Verdi') : L('✕ Rossi')}</b>${last.targeted ? ` <span class="tag warn">${L('Mirati ({0} file)', (last.targetedFiles || []).length)}</span>` : ''} <span class="muted small">${ago(last.at)} · ${Math.round(last.ms / 1000)} s${last.passed != null ? ` · ${plural(last.passed, L('passato'), L('passati'))}` : ''}${last.failed ? ` · ${plural(last.failed, L('fallito'), L('falliti'))}` : ''}</span>${t.testState === 'stale' ? '' : fixTestsBtn(t, last)}<details><summary class="small">${L('Ultime righe dell\'uscita')}</summary><pre>${esc(String(last.tail || '').split('\n').slice(-30).join('\n'))}</pre></details></div>` : noTestsHint(t, p)}
      ${runs.length > 1 ? `<div class="spark"${tipAttr(L('Ultime esecuzioni'), L('Da sinistra la più vecchia.'))}>${runs.map(r => `<i class="${r.ok ? 'ok' : 'ko'}"></i>`).join('')}</div>` : ''}
      <div class="btnrow" style="margin-top:6px">${t.worktree ? `<button class="btn small ${busyTests ? '' : 'primary'}" data-act="runTests" data-id="${esc(t.id)}" ${busyTests ? 'disabled' : ''}${tipAttr(L('Esegui i test'), L('Esegue «{0}» nella cartella della task. L\'uscita è nel canale Maat Studio.', what || L('da impostare')))}>${busyTests ? `<span class="spin"></span> ${L('Test in corso…')}` : `${ICON.test} ${L('Esegui i test')}`}</button>` : ''}<button class="btn small" data-act="setTestCommand"${tipAttr((p.testSuites || []).length > 1 ? L('Suite di verifica') : L('Comando dei test'), p.testCommandAuto ? L('Riconosciuto da solo. Clic per cambiarlo.') : L('Impostato da te. Clic per cambiarlo o aggiungere una suite (frontend, backend, end-to-end, build…).'))}><span class="mono">${esc((p.testSuites || []).length > 1 ? L('{0} suite', p.testSuites.length) : p.testCommand || L('imposta il comando'))}</span>${p.testCommandAuto && p.testCommand ? ' <span class="faint">auto</span>' : ''}</button></div></div>`;
    const summary = t.summary ? `<div class="sec"><h2 class="hx">${byEngine(t, L('Riassunto di Claude'))}</h2><div class="md small-md">${MD.render(t.summary)}</div></div>` : '';
    const record = t.recordText ? `<div class="sec"><details ${t.st === 'done' ? 'open' : ''}><summary><h2 class="hx" style="display:inline">${L('Registro')}</h2></summary><div class="md small-md">${MD.render(t.recordText)}</div><button class="btn small" data-act="record" data-id="${esc(t.id)}">${L('Apri nell\'editor')}</button></details></div>` : '';
    const say = t.alive ? `<div class="sec"><h2 class="hx">${byEngine(t, L('Scrivi a Claude'))}</h2><div class="say"><input data-say="${esc(t.id)}" placeholder="${L('Una precisazione, un cambio di rotta… Invio per inviare')}"><button class="btn small" data-say-send="${esc(t.id)}">${L('messaggio\u0004Invia')}</button>${micBtn('task', t.id, L('Parla'))}</div></div>` : '';
    const oop = (t.outOfPlan || []).length && t.st !== 'merged' ? `<div class="oop"${tipAttr(L('Fuori dal piano'), L('Il piano di Maat non elencava questi file. Può essere giusto (un test, una correzione vicina) oppure un allargamento non chiesto: guardali prima di unire.'))}><b>${t.outOfPlan.length === 1 ? L('1 file fuori dal piano') : L('{0} file fuori dal piano', t.outOfPlan.length)}</b> ${t.outOfPlan.slice(0, 4).map(f => `<a class="mono tlink" data-act="openFile" data-id="${esc(t.id)}" data-arg="${esc(f)}">${esc(f.split('/').pop())}</a>`).join(', ')}${t.outOfPlan.length > 4 ? ` ${L('e altri {0}', t.outOfPlan.length - 4)}` : ''}</div>` : '';
    return `${testRunBox(p, t)}${box}${behindBox(t)}${altsBox(p, t)}${oop}${summary}${todo}${t.mode === 'free' ? '' : `<div class="sec"><h2 class="hx">${L('Percorso')}</h2><ul class="steps">${steps}</ul></div>`}${tests}${t.st !== 'merged' ? `<div class="sec">${stopPicker(p, t.stopAt, `data-act="setStop" data-id="${esc(t.id)}" data-arg`)}</div>` : ''}${record}${reviewHint(t)}${say}
      <div class="sec btnrow">
        ${t.worktree ? `<button class="btn small" data-act="terminal" data-id="${esc(t.id)}">${L('Terminale')}</button><button class="btn small" data-act="diff" data-id="${esc(t.id)}">${L('Differenze')}</button><button class="btn small" data-act="openFolder" data-id="${esc(t.id)}"${tipAttr(L('Apri cartella'), L('Apre il worktree della task in una nuova finestra di VS Code.'))}>${L('Apri cartella')}</button><button class="btn small" data-act="reveal" data-id="${esc(t.id)}" data-project="${esc(p.repo)}"${tipAttr(revealLabel(), L('La cartella di lavoro della task, nel gestore di file del sistema.'), t.worktree)}>${esc(revealLabel())}</button>` : ''}
        ${t.mode !== 'free' && !['done', 'merged'].includes(t.st) && t.worktree && (t.files || []).length && t.st === 'stop' ? `<button class="btn small" data-act="markDone" data-id="${esc(t.id)}"${tipAttr(L('Segna fatta'), L('La sessione è chiusa ma ha lasciato {0}: se il lavoro va bene, la task passa a «fatta» e poi ai test e all\'unione.', plural(t.files.length, L('file cambiato'), L('file cambiati'))))}>${L('Segna fatta')}</button>` : ''}
        ${t.mode === 'free' && t.st !== 'done' && t.worktree ? `<button class="btn small" data-act="review" data-id="${esc(t.id)}"${tipAttr(L('Revisione'), L('Lancia /maat:review nel terminale della task.'))}>${L('Revisione')}</button><button class="btn small" data-act="markDone" data-id="${esc(t.id)}">${L('Segna fatta')}</button>` : ''}
        ${t.st !== 'merged' && t.altState !== 'superseded' && t.worktree ? `<button class="btn small" data-act="alt" data-id="${esc(t.id)}"${tipAttr(L('Seconda proposta'), byEngine(t, L('Un\'altra sessione di Claude lavora sulla stessa richiesta, in un worktree suo, con approccio libero. Quando sono pronte le confronti e tieni la migliore.')))}>${(t.alts || []).length ? L('+ Altra proposta') : L('+ Seconda proposta')}</button>` : ''}
        ${t.st !== 'merged' ? `<button class="btn small" data-act="waitFor" data-id="${esc(t.id)}"${tipAttr(L('Aspetta un\'altra task'), L('Questa task non verrà unita prima di quella scelta.'))}>${L('Aspetta…')}</button>` : ''}
        <button class="btn small" data-act="preview" data-id="${esc(t.id)}"${tipAttr(L('Anteprima'), t.preview ? L('Apre {0} dentro VS Code.', t.preview) : L('Imposta l\'indirizzo dell\'app avviata da questa task.'))}>${L('Anteprima')}</button>${prButton(t)}
        <span class="grow"></span><span class="danger-zone">${t.alive ? `<button class="btn small danger" data-act="stop" data-id="${esc(t.id)}"${tipAttr(byEngine(t, L('Ferma Claude')), byEngine(t, L('Chiude il terminale di Claude per questa task. Il worktree resta com\'è.')))}>${L('azione\u0004Ferma')}</button>` : ''}
        ${t.st !== 'merged' ? `<button class="btn small danger" data-act="remove" data-id="${esc(t.id)}"${tipAttr(L('Annulla e cancella'), L('Butta via questa task: cartella e ramo spariscono, «{0}» resta com\'era. Prima salva una copia recuperabile.', t.base))}>${L('Annulla e cancella…')}</button>` : ''}</span>
      </div>`;
  }
  // «Aggiorna dal main» (lib/update-base.js): il ramo principale è andato avanti dopo la partenza della task. Dopo un
  // aggiornamento, per qualche ora, si può annullarlo.
  function behindText(base, n) { return n === 1 ? L('{0} è avanti di 1 commit', base) : L('{0} è avanti di {1} commit', base, n); }
  function behindBox(t) {
    if (t.st === 'merged' || !t.worktree) return '';
    const u = t.lastUpdate;
    if (!t.behind) {
      if (!u || Date.now() - u.at > 6 * 3600000) return '';
      return `<div class="small faint behind-done" style="margin:-4px 0 10px">✓ ${L('Aggiornata da {0} {1}', esc(u.base), ago(u.at))} · <button class="link" data-act="undoUpdate" data-id="${esc(t.id)}"${tipAttr(L('Annulla l\'aggiornamento'), L('Il ramo torna alla cima di prima e i file al punto di ripristino preso prima dell\'aggiornamento. Solo se dopo non è cambiato niente.'))}>↶ ${L('Annulla l\'aggiornamento')}</button></div>`;
    }
    return `<div class="info behind" style="border-color:rgba(210,153,34,.5)"><b>↓ ${esc(behindText(t.base, t.behind))}</b> ${L('La task è partita da un codice più vecchio: aggiornarla porta qui quei commit con un\'unione (mai un rebase), dopo aver provato che non ci sono conflitti.')}<div class="btnrow" style="margin-top:8px"><button class="btn small warn" data-act="updateBase" data-id="${esc(t.id)}"${tipAttr(L('Aggiorna da {0}', t.base), L('Prima salvo un punto di ripristino: si può annullare. Se va in conflitto non cambio niente e puoi affidarlo all\'agente. Dopo, i test vanno rifatti.'), 'u')}>↓ ${L('Aggiorna da {0}', esc(t.base))}</button></div></div>`;
  }
  // Numero della proposta (1, 2, …) accanto al titolo, che troncato sarebbe uguale per tutte.
  function altNum(p, t) {
    if (!(t.alts || []).length) return '';
    const root = t.altOf || t.id;
    const group = p.tasks.filter(x => (x.altOf || x.id) === root).sort((a, b) => a.created - b.created);
    const n = group.findIndex(x => x.id === t.id) + 1;
    const others = group.filter(x => x.id !== t.id).map(x => `P${group.indexOf(x) + 1}${x.engine ? ` (${ENGINE_LABEL[x.engine] || x.engine})` : ''}`).join(', ');
    const mixed = new Set(group.map(x => x.engine || '')).size > 1;
    return `<span class="altn${mixed && t.engine ? ` e-${esc(t.engine)}` : ''}"${tipAttr(L('Proposta {0}', n) + (t.engine ? ` · ${ENGINE_LABEL[t.engine] || t.engine}` : ''), L('Una delle proposte per la stessa richiesta. Le altre: {0}.', others))}>⇄ P${n}${mixed && t.engine ? `<i>${t.engine === 'codex' ? 'Cx' : 'CC'}</i>` : ''}</span>`;
  }
  // Proposte della stessa richiesta, una sotto l'altra: numeri, prima frase del riassunto, «Tieni questa».
  function altsBox(p, t, wide) {
    if (!(t.alts || []).length) return '';
    const group = [t, ...t.alts.map(id => p.tasks.find(x => x.id === id)).filter(Boolean)].sort((a, b) => a.created - b.created);
    const test = x => { const r = ('lastTest' in x ? x.lastTest : (x.testRuns || []).slice(-1)[0]); return r ? `<span class="${r.ok ? 'c-green' : 'c-red'}">${r.ok ? L('✓ test verdi') : L('✕ test rossi')}</span>` : x.tests ? `<span class="${x.tests.failed ? 'c-red' : 'c-green'}">${L('{0} test ok', x.tests.passed ?? '?')}${x.tests.failed ? `, ${L('{0} ko', x.tests.failed)}` : ''}</span>` : `<span class="faint">${L('test: —')}</span>`; };
    const first = md => { const x = String(md || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim(); const m = x.match(/^.{1,160}?[.!?](\s|$)/); return m ? m[0].trim() : x.slice(0, 160); };
    const C = t.compare;
    const open = group.filter(x => x.st !== 'merged' && x.worktree).length;
    // la sessione di confronto aspetta te nel terminale (il permesso di scrivere il verdetto) o tace da troppo
    const cl = t.comparing && t.compareLive, cx = cl ? { id: t.id, engine: 'claude', ask: cl.ask, halt: cl.halt } : null;
    const ask = cl && cl.ask ? askBox(cx, false, 'compare') : cl && cl.halt ? haltBox(cx, false, 'compare')
      : cl && cl.idleMin ? `<div class="altask c-red">⚠ ${L('Il confronto non scrive niente da {0} min: forse aspetta un permesso nel terminale.', cl.idleMin)} <button class="btn small" data-act="compare" data-id="${esc(t.id)}">${L('Mostra il terminale')}</button></div>`
      : t.comparing
      ? `<div class="altask"><span class="spin"></span> ${byEngine(t, L('Claude sta confrontando le proposte…'))} <button class="btn small ghost" data-act="compare" data-id="${esc(t.id)}">${L('Terminale')}</button></div>`
      : open >= 2 ? `<div class="altask"><button class="btn small" data-act="compare" data-id="${esc(t.id)}"${tipAttr(L('Fatti consigliare'), byEngine(t, L('Una sessione di Claude legge le differenze di ogni proposta, in sola lettura, e scrive quale consiglia e perché.')))}>✦ ${C ? L('Chiedi un nuovo confronto') : L('Fatti consigliare')}</button>${C ? `<span class="faint small">${L('verdetto di {0}', ago(C.at))}</span>` : `<span class="faint small">${byEngine(t, L('Claude legge le differenze e ti dice quale tenere'))}</span>`}</div>` : '';
    const verdict = C ? `<details class="altv" ${t.comparing ? '' : 'open'}><summary><b>${byEngine(t, L('Verdetto di Claude'))}</b>${C.pick ? ` · ${L('consiglia la proposta {0}', C.pick)}` : ''}</summary><div class="md small-md">${MD.render(C.text.replace(/^\s*\**Consiglio:?\**[^\n]*\n?/i, ''))}</div></details>` : '';
    const cards = group.map((x, i) => {
      const st = ds(x);
      const nf = x.files.filter(f => !f.planned).length, oop = (x.outOfPlan || []).length;
      const btn = x.st === 'merged' ? `<span class="c-green small">${L('✓ tenuta')}</span>`
        : x.st === 'done' && x.altState === 'choose' ? `<button class="btn small primary" data-act="keepAlt" data-id="${esc(x.id)}"${tipAttr(L('Scegli e unisci'), L('Unisce questa proposta in {0} dopo la solita conferma. Poi ti chiede se scartare le altre: worktree e ramo eliminati.', esc(x.base || 'main')))}>${L('Scegli e unisci…')}</button>`
        : x.altState === 'superseded' ? `<button class="btn small" data-act="remove" data-id="${esc(x.id)}">${L('Scarta')}</button>`
        : `<span class="muted small">${esc(x.st === 'run' && x.idleMin ? L('ferma da {0} min', x.idleMin) : L(STLABEL[ds(x)]))} · ${pctT(x)}</span>`;
      const rec = C && C.pick === i + 1;
      return `<div class="altc ${x.id === t.id ? 'me' : ''} ${rec ? 'altc-rec' : ''}"><div class="altc-h"><span class="dot s-${st}"></span><b ${x.id === t.id ? '' : `class="tlink" data-task="${esc(x.id)}" data-project="${esc(p.repo)}"`}>${L('Proposta {0}', i + 1)}</b>${x.engine ? `<span class="engpill e-${esc(x.engine)}">${esc(ENGINE_LABEL[x.engine] || x.engine)}</span>` : ''}${rec ? `<span class="altrec">${byEngine(t, L('consigliata da Claude'))}</span>` : ''}${x.id === t.id && !wide ? `<span class="altme">${L('questa')}</span>` : ''}<span class="grow"></span>${x.worktree && x.st !== 'merged' ? `<button class="btn small ghost" data-act="diff" data-id="${esc(x.id)}">${L('Differenze')}</button>` : ''}${btn}</div>
        ${x.summary ? `<div class="small altc-s">${esc(first(x.summary))}</div>` : ''}
        <div class="small altc-n">${nf === 1 ? L('1 file') : L('{0} file', nf)} · <span class="c-green">+${x.adds || 0}</span> <span class="c-red">−${x.dels || 0}</span> · ${test(x)}${oop ? ` · <span class="c-amber"${tipAttr(L('Fuori dal piano'), x.outOfPlan.join(', '))}>${L('{0} fuori piano', oop)}</span>` : ''}</div></div>`;
    }).join('');
    const sup = t.altState === 'superseded' ? `<div class="small c-amber" style="margin-bottom:6px">${L('È stata unita «{0}»: questa proposta non serve più.', esc(t.supersededBy))}</div>` : '';
    return `<div class="sec alts"><div class="chead"><h2 class="hx grow">${L('Proposte a confronto · {0}', group.length)}</h2>${wide ? '' : `<button class="btn small" data-dtab="compare"${tipAttr(L('Fianco a fianco'), L('Test, righe, file, token e durata di ogni proposta, con il valore migliore di ogni riga in evidenza.'))}>⇄ ${L('Fianco a fianco')}</button>`}</div>${sup}<div class="${wide ? 'altgrid' : ''}">${cards}</div>${ask}${verdict}
      <div class="faint small" style="margin-top:6px">${L('Ognuna lavora nel suo worktree, senza disturbare le altre. Leggi i riassunti, guarda le differenze, poi scegli la migliore: verrà unita, e le altre si possono scartare.')}</div></div>`;
  }
  function filesTab(p, t) {
    const ovFiles = new Set(p.links.filter(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id)).flatMap(l => l.files));
    const other = f => { const l = p.links.find(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id) && l.files.includes(f)); return l ? (p.tasks.find(x => x.id === (l.a === t.id ? l.b : l.a)) || {}).title : ''; };
    const max = Math.max(1, ...t.files.map(f => (f.add || 0) + (f.del || 0)));
    const list = t.files.length ? `${riskHead(t)}<ul class="files">${filesByRisk(t).map(f => `<li ${f.planned ? 'class="static"' : `data-act="openFile" data-id="${esc(t.id)}" data-arg="${esc(f.file)}"`}${f.planned ? tipAttr(L('Previsto dal piano'), L('Non ancora modificato.')) : tipAttr(L('Confronto'), L('Apre {0} accanto alla versione di {1}.', f.file, t.base))}><span class="st ${f.planned ? 'P' : f.status}">${f.planned ? '○' : f.status}</span><span class="mono grow ell">${esc(f.file)}</span>${riskChips(t, f.file)}${ovFiles.has(f.file) ? `<span class="ov"${tipAttr(L('File in comune'), L('Anche in «{0}»', other(f.file)))}>⚠</span>` : ''}${(t.outOfPlan || []).includes(f.file) ? `<span class="oopchip"${tipAttr(L('Fuori dal piano'), L('Il piano di Maat non prevedeva questo file.'))}>${L('fuori piano')}</span>` : ''}${f.add != null ? `<span class="ns"><span class="c-green">+${f.add}</span> <span class="c-red">−${f.del || 0}</span></span><span class="nbar"><i class="a" style="width:${36 * (f.add || 0) / max}px"></i><i class="d" style="width:${36 * (f.del || 0) / max}px"></i></span>` : ''}</li>`).join('')}</ul>
      <div class="faint small" style="margin-top:6px">${L('M modificato · A aggiunto · D cancellato · ○ previsto dal piano · clic per il confronto')}</div>` : `<div class="muted">${L('Ancora nessun file cambiato.')}</div>`;
    // Con chi e in che ordine: la prima nell'ordine di unione va unita per prima.
    const ovl = p.links.filter(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id)).map(l => ({ o: p.tasks.find(x => x.id === (l.a === t.id ? l.b : l.a)), files: l.files })).filter(x => x.o);
    const pos = id => { const i = p.order.indexOf(id); return i < 0 ? 999 : i; };
    const ovText = ovl.map(({ o, files }) => { const lk = `<a class="tlink" data-task="${esc(o.id)}">${esc(o.title)}</a>`, wh = pos(o.id) === pos(t.id) ? L('decidi tu quale unire prima') : pos(o.id) < pos(t.id) ? L('unisci prima quella') : L('questa va unita per prima'); return `<div>${files.length === 1 ? L('1 file in comune con {0}: {1}.', lk, wh) : L('{0} file in comune con {1}: {2}.', files.length, lk, wh)}${pairShort(p, t.id, o.id)}</div>`; }).join('');
    return `${ovl.length ? `<div class="info warnbox" style="margin-bottom:10px">⚠ ${ovText}<button class="link small" data-goview="merge"${tipAttr(L('Ordine di unione'), L('La scheda Unioni mostra l\'ordine consigliato e la simulazione di ogni unione.'))}>${L('Vedi l\'ordine di unione')} →</button></div>` : ''}
      <div class="small" style="margin-bottom:8px"><b>${plural(t.files.filter(f => !f.planned).length, L('file cambiato'), L('file cambiati'))}</b> · <span class="c-green">+${t.adds || 0}</span> <span class="c-red">−${t.dels || 0}</span>${(t.outOfPlan || []).length ? ` · <span class="c-amber">${L('{0} fuori dal piano', t.outOfPlan.length)}</span>` : ''}</div>${list}${reviewBox(p, t)}
      ${(t.commits || []).length ? `<div class="sec"><h2 class="hx">${L('Commit')} · ${t.commits.length}</h2><ul class="commits">${t.commits.map(c => `<li><span class="mono faint">${esc(c.hash)}</span><span class="grow">${esc(c.subject)}</span><span class="faint small">${ago(c.at)}</span></li>`).join('')}</ul></div>` : `<div class="faint small" style="margin-top:10px">${L('Nessun commit ancora: le modifiche sono nella cartella della task. All\'unione vengono salvate in un commit.')}</div>`}`;
  }
  function historyTab(t) {
    const tot = t.phaseTimes.reduce((a, b) => a + b, 0);
    const times = tot ? `<div class="sec"><h2 class="hx">${L('Tempo per fase')} · ${dur(tot)}</h2><div class="ptimes">${t.phaseTimes.map((ms, i) => ms ? `<div${tipAttr(L(PHASES[i]), dur(ms))} style="flex:${ms}" class="pt${i}"><span>${ms / tot > 0.14 ? esc(L(PHASES[i])) : ''}</span></div>` : '').join('')}</div></div>` : '';
    return `${times}<div class="sec"><h2 class="hx">${L('Eventi')}</h2>${t.events.length ? timeline([...t.events].reverse(), false) : `<div class="muted">${L('Ancora nessun evento registrato.')}</div>`}</div>
      <div class="kv" style="margin-top:14px"><span>${L('Aperta')}</span><b>${new Date(t.created).toLocaleString(loc())}</b><span>Worktree</span><b class="mono" style="word-break:break-all">${esc(t.worktree || L('— (si crea alla partenza)'))}</b>${t.depth ? `<span>${L('Domande')}</span><b>${esc(DEPTH[t.depth] ? L(DEPTH[t.depth][0]) : t.depth)}</b>` : ''}</div>`;
  }


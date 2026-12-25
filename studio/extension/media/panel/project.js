// Pannello di Maat Studio — panoramica di un progetto, cruscotto dei token, «Prima di cominciare», cronologia, la giornata.
'use strict';
  // ---------- Panoramica di un progetto ----------
  // Dall'alto: cosa sistemare, la prossima mossa, la nuova specifica, chi è al lavoro e chi è pronta da unire. Il resto
  // (mappa, tutte le task, specifiche, token, attività) segue; nel pannello essenziale sta dietro «Mostra di più».
  // Cosa aspetta te lo dice la striscia dell'attenzione in cima (render.js): niente secondo elenco né secondo conteggio qui.
  // Git in una scheda: quale repository, quale ramo, quale remoto (con il link), cosa c'è da inviare o ricevere, e come
  // Maat Studio usa Git. Prima queste cose erano sparse (la testata, i suggerimenti di Pull e Push, il dettaglio della task).
  function gitPanel(p) {
    const sy = p.sync || {}, repo = esc(p.repo);
    const host = sy.web ? (/github\.com/i.test(sy.web) ? 'GitHub' : /gitlab/i.test(sy.web) ? 'GitLab' : /bitbucket/i.test(sy.web) ? 'Bitbucket' : L('il sito del repository')) : '';
    const ex = (p.tasks || []).find(t => t.branch && t.st !== 'merged');
    const row = (k, v) => `<div class="gitrow"><span class="faint small">${k}</span><span class="grow">${v}</span></div>`;
    const remote = !sy.remote
      ? `${L('Nessun remoto: il progetto vive solo su questo computer. Va bene così; per GitHub o simili:')} <button class="btn small" data-act="gitPush">☁ ${L('Collega…')}</button>`
      : `<span class="mono">${esc(sy.remote)}</span>${sy.url ? ` · <span class="mono small ell">${esc(sy.url)}</span>` : ''}${sy.web ? ` <button class="btn small" data-act="openRemote" data-project="${repo}">↗ ${L('Apri su {0}', host)}</button>` : ''}`;
    const sync = !sy.remote ? '' : sy.upstream
      ? row(L('Allineamento'), `${L('{0} da inviare, {1} da ricevere', sy.ahead || 0, sy.behind || 0)} <span class="faint small">(${L('rispetto a {0}, all\'ultimo controllo', esc(sy.upstream))})</span>`)
      : sy.branch ? row(L('Allineamento'), L('Il ramo {0} non è ancora sul remoto: «Invia» lo pubblica.', `<span class="mono">${esc(sy.branch)}</span>`)) : '';
    return `<div class="panel gitpanel" style="margin-top:14px"><h2 class="hx">Git</h2>
      ${row(L('Repository'), `<span class="mono small">${repo}</span> ${folderBtns(p.repo)}`)}
      ${row(L('Ramo principale'), `<span class="mono">${esc(p.base)}</span>${sy.chosenBase ? ` <span class="faint small">${L('scelto per il progetto')}</span>` : ''} <button class="btn small" data-act="setBaseBranch" data-project="${repo}"${tipAttr(L('Ramo principale'), L('Da qui partono le task nuove e qui si uniscono. Di solito main; scegli il ramo su cui lavori davvero (per esempio develop).'))}>${L('Cambia…')}</button>${sy.baseMissing ? `<div class="warnline small" style="margin-top:4px">⚠ ${L('Il ramo scelto per il progetto, {0}, non c\'è più: uso {1}. Con «Cambia…» ne scegli un altro.', `<span class="mono">${esc(sy.baseMissing)}</span>`, `<span class="mono">${esc(p.base)}</span>`)}</div>` : ''}${sy.branch && sy.branch !== p.base ? `<div class="${sy.baseAhead ? 'warnline' : 'faint'} small" style="margin-top:4px">${sy.baseAhead ? '⚠ ' + L('La cartella del progetto è sul ramo {0}, {1} commit avanti a {2}: le task partono da {2} e non vedono quel lavoro. Se lavori su {0}, sceglilo con «Cambia…».', `<span class="mono">${esc(sy.branch)}</span>`, sy.baseAhead, `<span class="mono">${esc(p.base)}</span>`) : L('la cartella del progetto ora è sul ramo {0}', esc(sy.branch))}</div>` : ''}`)}
      ${row(L('Remoto'), remote)}
      ${sync}
      <div class="muted small" style="margin-top:8px">${L('Come lavora Maat Studio: ogni task ha un ramo e una cartella solo suoi (un worktree di Git){0}; il ramo principale cambia solo quando unisci. Non serve GitHub: basta il repository locale.', ex ? ` — ${L('per esempio {0}', `<span class="mono">${esc(ex.branch)}</span>`)}` : '')}</div></div>`;
  }
  // Task con la cartella cancellata a mano (lib/model.js, lost): cosa è successo e le due uscite
  function lostBox(p) {
    const lost = p.lost || [];
    if (!lost.length) return '';
    const row = x => `<div class="mini" style="align-items:flex-start;gap:8px;flex-wrap:wrap"><div class="grow" style="flex:1 1 260px;min-width:0"><b>${esc(x.title)}</b><div class="small muted">${x.hasBranch ? L('La cartella {0} non c\'è più. I commit sono nel ramo {1}; le modifiche non salvate in un commit erano nella cartella.', `<span class="mono">${esc(x.worktree || '')}</span>`, `<span class="mono">${esc(x.branch)}</span>`) : L('La cartella {0} e il ramo {1} non ci sono più.', `<span class="mono">${esc(x.worktree || '')}</span>`, `<span class="mono">${esc(x.branch || '')}</span>`)}</div></div>
      ${x.hasBranch ? `<button class="btn small primary" data-act="lostRestore" data-id="${esc(x.id)}" data-project="${esc(p.repo)}"${tipAttr(L('Ricrea la cartella'), L('Un worktree nuovo dal ramo {0}, nello stesso posto: la task riparte dal suo ultimo commit.', x.branch))}>${L('Ricrea la cartella')}</button>` : ''}
      <button class="btn small" data-act="lostForget" data-id="${esc(x.id)}" data-project="${esc(p.repo)}"${tipAttr(L('Togli dalla lista'), x.hasBranch ? L('La task esce da Maat Studio; il ramo {0} resta in git, con i suoi commit.', x.branch) : L('La task esce da Maat Studio.'))}>${L('Togli dalla lista')}</button></div>`;
    return `<div class="fixbox" role="alert"><span class="fix-ic" aria-hidden="true">⚠</span><div class="grow"><b>${lost.length === 1 ? L('Una task non ha più la sua cartella') : L('{0} task non hanno più la loro cartella', lost.length)}</b><div class="muted small">${L('È stata cancellata fuori da Maat Studio. Scegli cosa fare:')}</div>${lost.map(row).join('')}</div></div>`;
  }
  function overviewView(p) {
    const act = active(p);
    const inbox = inboxItems(p.repo); // stesso elenco della barra laterale e della striscia: dà la prossima mossa
    const working = act.filter(t => tasksMatch(t, 'run'));
    // ferme, o senza attività da molti minuti: senza lavoro in corso le mostra qui, con l'azione per sbloccarle
    const stuck = act.filter(t => ds(t) === 'stop');
    const stuckRow = t => `<div class="mini click" data-task="${esc(t.id)}" data-project="${esc(p.repo)}"><span class="dot s-stop"></span>${tchip(t)}<span class="grow ell">${esc(t.title)}</span><span class="small c-red">${t.idleMin ? L('Nessuna attività da {0} min', t.idleMin) : L('Ferma')}</span>${t.alive ? `<button class="btn small" data-act="terminal" data-id="${esc(t.id)}">${L('Terminale')}</button>` : `<button class="btn small" data-act="resume" data-id="${esc(t.id)}">${L('Riprendi')}</button>`}</div>`;
    const ready = act.filter(t => tasksMatch(t, 'done'));
    const recent = p.tasks.filter(t => t.st === 'merged').sort((a, b) => (b.mergedAt || 0) - (a.mergedAt || 0)).slice(0, 5);
    const drafts = (p.drafts || []).filter(d => d.st !== 'task');
    if (!act.length && !drafts.length && !recent.length) return envPanel(p) + projectErrorBox(p) + lostBox(p) + emptyProject(p) + gitPanel(p);
    const ess = essential();
    const pairs = (p.conflicts && p.conflicts.pairs) || [];
    const clash = pairs.some(x => x.state === 'conflict');
    const hero = `<div class="hero">${ring(p.percent, 84, 8)}<div class="hstats">
        <div><b>${act.length}</b><span>${L('task attive')}</span></div><div><b class="c-blue">${working.length}</b><span>${L('al lavoro')}</span></div>
        ${ess ? '' : `<div><b>${p.links.filter(l => l.kind === 'overlap').length}</b><span${tipAttr(L('Sovrapposizioni'), L('Coppie di task che toccano gli stessi file.'))}>${L('sovrapposizioni')}</span></div>
        <div><b>${p.tasks.reduce((n, t) => n + (t.adds || 0), 0)}<small class="c-green"> +</small> ${p.tasks.reduce((n, t) => n + (t.dels || 0), 0)}<small class="c-red"> −</small></b><span>${L('righe cambiate')}</span></div>`}</div>${nextMove(inbox, act.length + (p.drafts || []).filter(d => d.st !== 'task').length)}</div>`;
    const readyRow = t => `<div class="mini click" data-task="${esc(t.id)}" data-project="${esc(p.repo)}"><span class="dot s-done"></span>${tchip(t)}<span class="grow ell">${esc(t.title)}</span>${t.lastTest ? `<span class="small ${t.lastTest.ok && t.testState === 'fresh' ? 'c-green' : t.lastTest.ok ? 'c-amber' : 'c-red'}">⚗ ${t.lastTest.ok ? (t.testState === 'fresh' ? L('verdi') : L('da rifare')) : L('rossi')}</span>` : ''}<button class="btn small primary" data-act="merge" data-id="${esc(t.id)}">${L('Unisci…')}</button></div>`;
    const now = `<div class="cols2">
        <div class="panel"><h2 class="hx">${L('Al lavoro adesso')}${working.length ? ` · ${working.length}` : ''}</h2>${working.length ? working.map(workCard).join('') : stuck.length ? `<div class="muted">${L('Nessuna task al lavoro: queste sono ferme.')}</div>${stuck.map(stuckRow).join('')}` : `<div class="muted">${L('Nessuna task al lavoro.')}</div>`}</div>
        <div class="panel"><h2 class="hx">${L('Pronte da unire')}${ready.length ? ` · ${ready.length}` : ''}</h2>${ready.length ? ready.map(readyRow).join('') : `<div class="muted">${L('Nessuna task pronta da unire.')}</div>`}</div>
      </div>`;
    const all = `<div class="panel" style="margin-top:14px"><h2 class="hx">${L('Tutte le task')} · ${act.length}</h2>${act.length ? act.map(t => `<div class="mini click" data-task="${esc(t.id)}" data-project="${esc(p.repo)}"><span class="dot s-${t.st}"></span>${tchip(t)}<span class="grow ell">${esc(t.title)}</span><span class="muted small tph">${esc(L(PHASES[t.at]))}</span>${pbarT(t, 'sm')}<span class="pct">${pctT(t)}</span></div>`).join('') : `<div class="muted">${L('Nessuna task attiva.')}</div>`}
          ${recent.length ? `<h2 class="hx" style="margin-top:16px">${L('Unite di recente')}</h2>${recent.map(t => `<div class="mini"><span class="dot s-merged"></span><span class="grow ell">${esc(t.title)}</span><span class="muted small">${ago(t.mergedAt)}</span></div>`).join('')}` : ''}</div>`;
    const rest = `${taskMap(p)}${ess && clash ? '' : `${conflictsPanel(p, false)}`}${all}
      ${drafts.length ? `<div class="panel" style="margin-top:14px"><h2 class="hx">${L('Specifiche in preparazione')}</h2><div class="dgrid">${drafts.map(draftCard).join('')}</div></div>` : ''}
      ${usagePanel(p)}
      <div class="panel" style="margin-top:14px"><h2 class="hx">${L('Attività recente')}</h2>${(p.events || []).length ? timeline([...p.events].reverse().slice(0, 12).map(e => ({ ...e, p })), false) : `<div class="muted">${L('Ancora nulla.')}</div>`}</div>`;
    // nell'essenziale i conflitti veri (non le coppie pulite) restano in vista: decidono l'ordine delle unioni
    return `${envPanel(p)}${projectErrorBox(p)}${lostBox(p)}${hero}${newSpecStrip()}${ess && clash ? `${conflictsPanel(p, false)}` : ''}${now}${gitPanel(p)}${moreSection(rest)}`;
  }
  // Nuova specifica dalla vista del progetto: le stesse tre strade della scheda Specifiche
  function newSpecStrip() {
    return `<div class="nspec"><b>+ ${L('Nuova specifica')}</b><span class="grow"></span>
      <button class="btn small primary" data-act="newSpec" data-how="guided">${ICON.pen} ${L('Scrivi con la guida')}</button>
      <button class="btn small" data-act="newSpec" data-how="free">${ICON.chat} ${L('Scrivi liberamente')}</button>
      <button class="btn small" data-act="newSpec" data-how="brainstorm">${ICON.spark} ${L('Brainstorming')}</button></div>`;
  }
  // Cruscotto dei token del progetto: oggi, 7 giorni, totale, e le task che ne hanno usati di più. Niente prezzi.
  function usagePanel(p) {
    const U = p.usage;
    if (!U || (!U.sessions && !U.archived)) return '';
    const tip = tipAttr(L('Token'), L('Letti dai file locali delle sessioni di Claude Code e di Codex: ingresso, generati, letture e scritture in cache, agenti delegati compresi. Restano anche dopo l\'unione e dopo che le sessioni vecchie sono state tolte (per mese). Nessun prezzo: con un abbonamento il costo non dipende dai token. Ogni messaggio conta nel suo giorno e con il suo modello; «≈» segna le quote stimate.'));
    // «≈»: una parte del numero è stimata (giorno o modello non noti con certezza)
    const APPROX = L('≈ stimato: una parte non ha il giorno o il modello esatto (trascritto letto solo in coda, conteggi di una versione precedente di Maat Studio, o sessione ripresa dopo giorni senza vederla) e conta nel giorno della sua ultima attività.');
    // e «≈» anche dove l'archivio di una versione precedente può contare due volte alcune sessioni (dup)
    const DUP = L('Lo storico scritto dalle versioni precedenti alla 0.14.2 può contare due volte alcune sessioni archiviate: i totali interessati sono indicativi.');
    const ax = (r, k) => (r && ((r.approx && r.approx[k]) || (r.dup && r.dup[k])) ? '≈' : '');
    const notes = (r, k) => [r && r.approx && r.approx[k] ? APPROX : '', r && r.dup && r.dup[k] ? DUP : ''].filter(Boolean).join('\n');
    const nums = (r, title) => tipAttr(title, L('Oggi {0} · ultimi 7 giorni {1} · in tutto {2}', ax(r, 'today') + fmtTok(r.today), ax(r, 'week') + fmtTok(r.week), ax(r, 'total') + fmtTok(r.total)) + (ax(r, 'total') ? '\n' + notes(r, 'total') : ''));
    // per modello e per motore: una riga compatta ciascuna, ultimi 7 giorni e (in grassetto) in tutto
    const ENG = { claude: 'Claude Code', codex: 'Codex' };
    const split = (label, list, name) => list && list.length ? `<div class="mini"><span class="muted small" style="min-width:90px">${label}</span><span class="grow small">${list.slice(0, 5).map(r => `<span${nums(r, name(r.key))}>${esc(name(r.key))} <b>${ax(r, 'total')}${fmtTok(r.total)}</b></span>`).join(' · ')}</span></div>` : '';
    const splits = split(L('per modello'), U.models, k => (k ? modelName(k) : L('non noto'))) + split(L('per motore'), U.engines, k => ENG[k] || k);
    const rows = U.tasks.slice(0, 6).map(r => {
      const id = r.key.slice(2), t = r.key.startsWith('t:') && p.tasks.find(x => x.id === id);
      return `<div class="mini${t ? ' click' : ''}"${t ? ` data-task="${esc(id)}" data-project="${esc(p.repo)}"` : ''}><span class="grow ell">${esc(r.title || id)}</span><span class="muted small"${nums(r, L('Token della task'))}>${L('{0} in 7 gg', ax(r, 'week') + fmtTok(r.week))} · <b>${ax(r, 'total')}${fmtTok(r.total)}</b></span></div>`;
    }).join('');
    // i mesi, dal più recente (anche quelli delle sessioni ormai tolte)
    const months = Object.entries(U.months || {}).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 12).map(([m, n]) => `${m}: ${fmtTok(n)}`).join('\n');
    const chip = (k, label, n) => `<span class="chip"${ax(U, k) || (k === 'total' && months) ? tipAttr(label, [k === 'total' && months ? L('Per mese:') + '\n' + months : '', ax(U, k) ? notes(U, k) : ''].filter(Boolean).join('\n\n')) : ''}>${label} <b>${ax(U, k)}${fmtTok(n)}</b></span>`;
    return `<div class="panel usage" style="margin-top:14px"><h2 class="hx"${tip}>${L('Token')}</h2>
      <div class="chips">${chip('today', L('oggi'), U.today)}${chip('week', L('ultimi 7 giorni'), U.week)}${chip('total', L('in tutto'), U.total)}${tokenSpark(U.daily)}</div>
      ${splits ? `<div style="margin-top:8px">${splits}</div>` : ''}
      <div style="margin-top:8px">${rows}</div>${U.tasks.length > 6 ? `<div class="faint small">${L('e altre {0}', U.tasks.length - 6)}</div>` : ''}</div>`;
  }
  function workCard(t) {
    const done = t.todo.filter(x => x.done).length;
    return `<div class="work" data-task="${esc(t.id)}" data-project="${esc(projOfTask(t.id).repo)}">
      <div class="wh"><span class="pulse ${t.live && Date.now() - t.live.lastAt < 90000 ? 'on' : ''} ${t.idleMin ? 'red' : ''}"></span><b class="grow ell">${esc(t.title)}</b><span class="pct">${pctT(t)}</span></div>
      ${pbarT(t)}
      <div class="small" style="margin-top:6px">${t.doing ? actIcon(t.doing) : ''}<span class="c-blue">${esc(L(PHASES[t.at]))}</span> · ${esc(t.now || t.state)}</div>
      ${t.idleMin ? `<div class="small c-red" style="margin-top:4px">${L('⚠ Nessuna attività da {0} min: guarda il terminale', t.idleMin)}</div>` : t.live ? (actTicker(t.live) || `<div class="small muted ell" style="margin-top:4px">${liveLine(t.live)} <span class="faint">· ${agoS(t.live.lastAt)}</span></div>`) : ''}
      ${t.todo.length ? `<div class="muted small" style="margin-top:4px">${L('{0} di {1} punti del piano fatti', done, t.todo.length)}${t.todo.find(x => !x.done) ? ` · ${L('prossimo: {0}', esc(t.todo.find(x => !x.done).text))}` : ''}</div>` : ''}</div>`;
  }
  // «Prima di cominciare»: cosa manca nell'ambiente, con il comando per sistemarlo.
  function envPanel(p) {
    const list = p.env || [];
    // tutto sistemato: resta il riepilogo dell'ultimo «Sistema tutto automaticamente» (media/panel/autofix.js), finché lo chiudi
    if (!list.length) return autofixSummary(p) ? `<div class="panel env"><div class="envh"><h2 class="hx">${L('Da sistemare')}</h2></div>${autofixSummary(p)}</div>` : '';
    const err = list.some(x => x.level === 'error');
    return `<div class="panel env ${err ? 'err' : ''}"><div class="envh"><h2 class="hx">${err ? L('Prima di cominciare') : L('Da sistemare')}${helpBtn('trouble')}</h2>${autofixHead(p)}<button class="btn small" data-act="envRecheck"${tipAttr(L('Ricontrolla'), L('Rilegge i plugin di Claude Code e la versione di git.'))}>↻ ${L('Ricontrolla')}</button></div>
      ${autofixSummary(p)}
      ${list.map(e => `<div class="envi ${e.level}"><span class="envk">${e.level === 'error' ? '✕' : '!'}</span><div class="grow"><b>${esc(e.title)}</b><div class="muted small">${esc(e.text)}</div>
        ${e.fix ? `<div class="small" style="margin-top:4px">${esc(e.fix)}</div>` : ''}
        ${(e.copy || []).map(c => `<div class="cmdrow"><code class="mono">${esc(c)}</code><button class="btn small" data-copy="${esc(c)}">${L('Copia')}</button></div>`).join('')}
        ${e.copy && e.copy.length > 1 ? `<button class="btn small" data-copy="${esc(e.copy.join('\n'))}" style="margin-top:4px">${L('Copia tutti')}</button>` : ''}
        ${e.team ? `<details class="small envteam"><summary>${L('Per il team: installalo nel progetto')}</summary><div class="muted">${L('Scrive in .claude/settings.json, da committare: lo trova chiunque cloni il progetto.')}</div>${e.team.map(c => `<div class="cmdrow"><code class="mono">${esc(c)}</code><button class="btn small" data-copy="${esc(c)}">${L('Copia')}</button></div>`).join('')}</details>` : ''}
        ${autofixItem(p, e)}${e.action ? ` <button class="btn small${e.auto ? '' : ' primary'}" data-act="${e.action}" style="margin-top:6px">${e.action === 'setTestCommand' ? L('Scegli il comando…') : L('Imposta…')}</button>` : ''}</div></div>`).join('')}</div>`;
  }
  function emptyProject(p) {
    return `<div class="empty"><h2>${L('Nessuna task in {0}', esc(p.name))}</h2>${L('Comincia da una specifica: scrivi cosa vuoi, anche in una riga. Maat Studio:')}<ol>
      <li>${L('ti guida a scriverla bene, e ti dice cosa manca;')}</li><li>${byEngine(CUR(), L('se vuoi, fa preparare a Claude le domande o delle idee, e scrivere la specifica completa;'))}</li>
      <li>${byEngine(CUR(), L('crea un ramo e un worktree solo per la task, e avvia Claude con {0};', '<span class="mono">/maat:change</span>'))}</li><li>${L('ti mostra qui a che punto è, e cosa aspetta da te.')}</li></ol><br>
      <button class="btn primary" data-act="newSpec">${L('+ Nuova specifica')}</button></div>`;
  }

  // ---------- cronologia ----------
  const EV_ICON = { status: '●', created: '+', started: '▶', merged: ICON.merge, removed: '✕', answer: '↩', tests: '⚗', spec: '✎' };
  const STEP_LABEL = { plan: 'Piano', code: 'Codice e test', review: 'Revisione', try: 'Prova reale', done: 'Fatta', read: 'Lettura', ideas: 'Idee', questions: 'Domande', write: 'Stesura' };
  const STATE_LABEL = { running: 'in corso', waiting: 'aspetta te', stopped: 'ferma', done: 'fatto' };
  // la voce nella lingua di adesso (msg, lib/studio.js logEvent); le voci vecchie hanno solo il testo di allora
  const evMsgText = e => (e.msg && I18N.renderMsg ? I18N.renderMsg(e.msg) : '') || e.text || e.type;
  function evText(e) {
    if (e.type === 'status' && (e.step === 'done' || e.state === 'done')) return e.note || (e.draft ? L('Specifica pronta') : L('Fatta: pronta da unire'));
    if (e.type === 'status') return `${L(STEP_LABEL[e.step] || e.step)} · ${L(STATE_LABEL[e.state] || e.state)}${e.note ? ` — ${e.note}` : ''}`;
    return evMsgText(e);
  }
  function evClass(e) {
    if (e.type === 'status') return { running: 'blue', waiting: 'amber', stopped: 'red', done: 'green' }[e.state] || 'faint';
    if (e.type === 'tests') return e.ok ? 'green' : 'red';
    return { merged: 'green', removed: 'faint', answer: 'amber', created: 'blue', started: 'blue', spec: 'violet' }[e.type] || 'faint';
  }
  function timeline(events, showProject) {
    let lastDay = '';
    return `<ul class="tl">${events.map(e => {
      const day = new Date(e.at).toLocaleDateString(loc(), { weekday: 'long', day: 'numeric', month: 'long' });
      const head = day !== lastDay ? `<li class="day">${esc(day.charAt(0).toUpperCase() + day.slice(1))}</li>` : ''; lastDay = day;
      const link = e.task ? `data-task="${esc(e.task)}"` : e.draft ? `data-draft="${esc(e.draft)}"` : '';
      return `${head}<li class="ev c-${evClass(e)}" ${link} ${e.p ? `data-project="${esc(e.p.repo)}"` : ''}><span class="et">${new Date(e.at).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' })}</span><span class="ei">${EV_ICON[e.type] || '·'}</span><div class="grow"><b>${esc(e.title || '')}</b>${showProject && e.p ? ` <span class="faint small">· ${esc(e.p.name)}</span>` : ''}<div class="muted small">${esc(evText(e))}</div></div></li>`;
    }).join('')}</ul>`;
  }
  // ---------- La giornata: dove è andato il tempo, task per task ----------
  function dayChart(events, opts) {
    const o = opts || {};
    const D = DAY.lanes(events, { now: Date.now() });
    if (!D.lanes.length) return o.quiet ? '' : `<div class="panel day"><h2 class="hx">${L('La giornata')}</h2><div class="muted">${byEngine(CUR(), L('Oggi non è ancora successo nulla. Qui vedrai, task per task, quando Claude ha lavorato e quando ha aspettato te.'))}</div></div>`;
    const span = D.to - D.from, x = t => ((t - D.from) / span * 100).toFixed(2);
    const hm = t => new Date(t).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' });
    const KL = { work: byEngine(CUR(), L('Claude lavora')), you: L('Aspetta te'), stop: L('Ferma') };
    const T = D.totals, W = D.longestWait;
    const sum = `<div class="dsum">
      <span${tipAttr(byEngine(CUR(), L('Lavoro di Claude')), byEngine(CUR(), L('Somma, su tutte le task di oggi, del tempo in cui Claude lavorava (piano, codice, revisione, prova).')))}><i class="sw k-work"></i><b>${DAY.dur(T.work)}</b> ${L('di lavoro')}${D.lanes.filter(l => l.totals.work).length > 1 ? ` <span class="faint">${L('su {0} task in parallelo', D.lanes.filter(l => l.totals.work).length)}</span>` : ''}</span>
      <span${tipAttr(L('Attesa per te'), L('Tempo in cui una task era ferma su una tua risposta. È spesso il collo di bottiglia: rispondere prima accorcia la giornata più di qualunque modello.'))}><i class="sw k-you"></i><b>${DAY.dur(T.you)}</b> ${L('ad aspettare te')}</span>
      ${T.stop ? `<span${tipAttr(L('Ferma'), L('Tempo in cui una task era ferma per un problema.'))}><i class="sw k-stop"></i><b>${DAY.dur(T.stop)}</b> ${L('ferme')}</span>` : ''}
      ${W && W.ms >= 5 * 60000 ? `<span class="faint">${L('attesa più lunga:')} <a class="tlink" ${W.task ? `data-task="${esc(W.task)}"` : `data-draft="${esc(W.draft)}"`}>${esc(W.title)}</a>, ${DAY.dur(W.ms)}${W.open ? ` ${L('e continua')}` : ''}</span>` : ''}
    </div>`;
    const axis = `<div class="drow axis"><div></div><div class="dtrack">${DAY.ticks(D.from, D.to).filter(t => (D.to - t) / span > 0.07).map(t => `<span class="tick" style="left:${x(t)}%">${hm(t)}</span>`).join('')}<span class="tick now" style="left:100%">${L('adesso')}</span></div><div class="dtot faint small"${tipAttr(L('Per task'), byEngine(CUR(), L('Tempo di lavoro di Claude · tempo in cui ha aspettato te (in giallo).')))}>${L('lavoro')} · <span class="c-amber">${L('attesa')}</span></div></div>`;
    const rows = D.lanes.map(LV => {
      const segs = LV.segs.map(s => `<span class="dseg k-${s.kind} st-${esc(s.step)}" style="left:${x(s.from)}%;width:${Math.max(0.4, x(s.to) - x(s.from))}%"${tipAttr(`${KL[s.kind]} · ${L(DAY.STEP_LABEL[s.step] || s.step || '')}`, `${hm(s.from)}–${hm(s.to)} · ${DAY.dur(s.to - s.from)}${s.note ? ` · ${s.note}` : ''}`)}></span>`).join('');
      const MK = { green: ['●', L('Test verdi')], red: ['●', L('Test rossi')], done: ['✓', L('Fatta')], merged: ['◆', L('Unita')], removed: ['×', L('Tolta')] };
      const marks = LV.marks.map(m => `<span class="mk ${m.kind}" style="left:${x(m.at)}%"${tipAttr(MK[m.kind][1], hm(m.at))}>${MK[m.kind][0]}</span>`).join('');
      const link = LV.task ? `data-task="${esc(LV.task)}"` : `data-draft="${esc(LV.draft)}"`;
      const pn = LV.project && o.names ? o.names[LV.project] : '';
      return `<div class="drow"><a class="dname" ${link}${LV.project ? ` data-project="${esc(LV.project)}"` : ''} title="${esc(LV.title)}${pn ? ` · ${esc(pn)}` : ''}">${LV.draft ? '✎ ' : ''}${esc(LV.title)}${pn ? ` <span class="faint small">· ${esc(pn)}</span>` : ''}</a><div class="dtrack">${segs}${marks}</div><div class="dtot faint small">${[LV.totals.work >= 60000 ? DAY.dur(LV.totals.work) : '', LV.totals.you >= 60000 ? `<span class="c-amber">${DAY.dur(LV.totals.you)}</span>` : ''].filter(Boolean).join(' · ')}</div></div>`;
    }).join('');
    const legend = `<div class="dlegend faint small"><span><i class="sw k-work st-plan"></i>${L('piano')}</span><span><i class="sw k-work st-code"></i>${L('codice')}</span><span><i class="sw k-work st-review"></i>${L('revisione e prova')}</span><span><i class="sw k-you"></i>${L('aspetta te')}</span><span><i class="sw k-stop"></i>${L('ferma')}</span><span>● test · ✓ ${L('fatta')} · ◆ ${L('unita')}</span></div>`;
    return `<div class="panel day"><h2 class="hx">${L('La giornata')} <span class="qi"${tipAttr(L('La giornata'), byEngine(CUR(), L('Una riga per task o specifica toccata oggi. Le barre mostrano quando Claude lavorava e quando aspettava te. Passa sopra una barra per i dettagli, clicca un nome per aprirlo.')))}>?</span></h2>${sum}<div class="dchart">${axis}${rows}</div>${legend}</div>`;
  }
  function activityView(p) {
    const F = [['all', L('Tutto')], ['status', L('Fasi')], ['answer', L('Risposte')], ['tests', L('Test')], ['merged', L('Unioni')], ['spec', L('Specifiche')]];
    const ev = [...(p.events || [])].reverse().filter(e => actFilter === 'all' || e.type === actFilter || (actFilter === 'merged' && (e.type === 'removed' || e.type === 'created' || e.type === 'started')));
    return `${dayChart(p.events || [])}${typeof convoSearchBox === 'function' ? convoSearchBox(p) : ''}<div class="chips" style="margin-top:12px">${F.map(([k, l]) => `<button class="chip btnchip ${actFilter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
      <div class="panel" style="margin-top:12px">${ev.length ? timeline(ev.map(e => ({ ...e })), false) : `<div class="muted">${L('Niente da mostrare con questo filtro.')}</div>`}</div>`;
  }


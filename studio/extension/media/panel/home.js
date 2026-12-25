// Pannello di Maat Studio — Tutti i progetti, «Adesso», «Una alla volta», filtri e conteggi.
'use strict';
  // ---------- Tutti i progetti ----------
  function homeView() {
    const ps = projects();
    if (!ps.length) return `<div class="empty"><h2>${L('Benvenuto in Maat Studio')}</h2>${L('Maat Studio segue le task di Claude Code in uno o più repository git: ogni task lavora in un worktree suo, con {0}, e qui vedi a che punto è, cosa aspetta da te e in che ordine unire.', '<span class="mono">/maat:change</span>')}<br><button class="btn primary" data-act="addProject">${L('+ Aggiungi un progetto')}</button></div>`;
    const all = ps.flatMap(p => p.tasks), act = all.filter(t => t.st !== 'merged');
    const by = s => act.filter(t => t.st === s).length;
    // la media calcolata dall'estensione (lib/model.js projectPercent), la stessa della barra di stato
    const pct = data && typeof data.percent === 'number' ? data.percent : null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const mergedToday = all.filter(t => t.mergedAt && t.mergedAt >= today.getTime()).length;
    const inbox = inboxItems();
    const events = ps.flatMap(p => (p.events || []).map(e => ({ ...e, p }))).sort((a, b) => b.at - a.at).slice(0, 14);
    return `${awayBanner(ps)}<div class="hero">${ring(pct, 84, 8)}<div class="hstats">
        ${tile('active', act.length, '', L('task attive'))}${tile('run', act.filter(t => tasksMatch(t, 'run')).length, 'c-blue', L('al lavoro'))}
        <div class="hlink" data-nav="inbox"${tipAttr(L('Da fare per te'), L('Domande, sessioni ferme, test rossi, unioni e specifiche pronte. Clic per la lista.'))}><b class="c-amber">${inbox.length}</b><span>${L('da fare per te')}</span></div>${tile('done', nMatch(act, 'done'), 'c-green', L('pronte da unire'))}
        ${tile('today', mergedToday, '', L('unite oggi'))}</div>${nextMove(inbox, act.length + ps.reduce((n, p) => n + (p.drafts || []).filter(d => d.st !== 'task').length, 0))}</div>
      <div class="cols2 home2"><div class="stack">${nowPanel(ps)}<div class="panel"><h2 class="hx">${L('Da fare per te')}${inbox.length ? ` · ${inbox.length}` : ''}</h2>${inbox.length ? inbox.slice(0, 6).map(it => inboxRow(it, true)).join('') + (inbox.length > 6 ? `<button class="btn small" data-nav="inbox">${L('Tutte ({0})', inbox.length)}</button>` : '') : `<div class="calm">${byEngine(CUR(), L('Niente da fare: Claude non aspetta nessuna risposta.'))}</div>`}</div></div>
        <div class="panel scrolly"><h2 class="hx">${L('Attività recente')}</h2>${events.length ? timeline(events, true) : `<div class="muted">${L('Ancora nulla.')}</div>`}</div></div>
      ${dayChart(ps.flatMap(p => (p.events || []).map(e => ({ ...e, project: p.repo }))), { quiet: true, names: Object.fromEntries(ps.map(p => [p.repo, p.name])) })}
      <h3 class="sect">${L('Progetti')}</h3><div class="pgrid">${ps.map(projectCard).join('')}</div>`;
  }
  // «Adesso»: cosa fa in questo momento ogni sessione di Claude, in tutti i progetti.
  function nowPanel(ps) {
    const rows = [];
    for (const p of ps) {
      for (const t of p.tasks) if ((t.st === 'run' || t.idleMin) && t.alive) rows.push({ p, t, L: t.live, title: t.title, sub: L(PHASES[t.at]), go: `data-go-task="${esc(t.id)}"` });
      for (const d of p.drafts || []) if (d.st === 'run') rows.push({ p, L: d.live, title: dtitle(d), sub: L('Specifica'), go: `data-go-draft="${esc(d.id)}"` });
    }
    const totTok = ps.reduce((n, p) => n + p.tasks.reduce((m, t) => m + (t.live ? t.live.tokens.total : 0), 0) + (p.drafts || []).reduce((m, d) => m + (d.live ? d.live.tokens.total : 0), 0), 0);
    if (!rows.length) return `<div class="panel now"><h2 class="hx">${L('Adesso')}</h2><div class="calm">${byEngine(CUR(), L('Nessuna sessione di Claude al lavoro.'))}</div></div>`;
    return `<div class="panel now"><h2 class="hx">${L('Adesso')} · ${plural(rows.length, L('sessione aperta'), L('sessioni aperte'))}${totTok ? ` <span class="faint notr"${tipAttr(L('Token'), L('Somma delle sessioni delle task e delle specifiche, letta dai trascritti locali.'))}>· ${fmtTok(totTok)} token</span>` : ''}</h2>
      ${rows.map(r => `<div class="nrow ${r.t && r.t.idleMin ? 'idle' : ''}" ${r.go} data-project="${esc(r.p.repo)}">
        <span class="pulse ${r.L && Date.now() - r.L.lastAt < 90000 ? 'on' : ''} ${r.t && r.t.idleMin ? 'red' : ''}"></span>
        <div class="grow"><div class="nh"><b class="ell">${esc(r.title)}</b><span class="faint small">· ${esc(r.p.name)} · ${esc(r.sub)}</span>${r.t ? `<span class="grow"></span>${pbarT(r.t, 'sm')}<span class="pct">${pctT(r.t)}</span>` : ''}</div>
          <div class="nl small ell">${r.t && r.t.idleMin ? `<button class="btn small" data-act="terminal" data-id="${esc(r.t.id)}"${tipAttr(L('Terminale'), byEngine(CUR(), L('Apre il terminale di VS Code dove lavora Claude per questa task.')))}>${L('Terminale')}</button> <span class="c-red">${L('⚠ Nessuna attività da {0} min: guarda il terminale', r.t.idleMin)}</span>` : r.L ? `${liveLine(r.L)} <span class="faint">· ${agoS(r.L.lastAt)}</span>${r.L.contextPct >= 85 ? ` <span class="c-amber"${tipAttr(L('Contesto quasi pieno'), L('{0}% della finestra. Claude Code sta per compattare la conversazione e può perdere dettagli del piano.', r.L.contextPct))}>${L('· contesto {0}%', r.L.contextPct)}</span>` : ''}` : `<span class="muted">${esc(r.t ? (r.t.now || r.t.state) : byEngine(CUR(), L('Claude legge e prepara')))}</span>`}</div></div></div>`).join('')}</div>`;
  }
  function projectCard(p) {
    const act = active(p), by = s => act.filter(t => t.st === s).length;
    const you = inboxItems(p.repo).filter(x => x.color === 'amber').length;
    const running = act.filter(t => t.st === 'run').slice(0, 3);
    return `<div class="pcard" data-project="${esc(p.repo)}" data-nav-to="overview">
      <div class="ph">${ring(p.percent, 50, 5)}<div class="grow"><b>${esc(p.name)}</b><div class="muted small mono ell">${esc(p.base)} · ${esc(p.repo)}</div></div>${you ? `<span class="badge amber"${tipAttr(L('Aspettano te'), L('Domande o specifiche che aspettano una tua risposta.'))}>${you}</span>` : ''}</div>
      <div class="chips"><span class="chip"><b>${act.length}</b> ${L('attive')}</span><span class="chip"><span class="dot s-run"></span><b>${nMatch(act, 'run')}</b> ${L('al lavoro')}</span><span class="chip"><span class="dot s-done"></span><b>${nMatch(act, 'done')}</b> ${L('da unire')}</span>${(p.drafts || []).filter(d => d.st !== 'task').length ? `<span class="chip">${ICON.pen}<b>${(p.drafts || []).filter(d => d.st !== 'task').length}</b> ${L('specifiche')}</span>` : ''}</div>
      ${running.map(t => `<div class="mini"><span class="dot s-${t.idleMin ? 'stop' : 'run'}"></span><span class="grow ell">${esc(t.title)}</span><span class="muted small">${esc(L(PHASES[t.at]))}</span>${pbarT(t, 'sm')}</div>`).join('') || `<div class="muted small" style="margin-top:8px">${act.length ? (act.some(t => ds(t) === 'stop') ? `${L('Nessuna task al lavoro adesso:')} <span class="c-red">${plural(act.filter(t => ds(t) === 'stop').length, L('ferma'), L('ferme'))}</span>` : L('Nessuna task al lavoro adesso.')) : L('Nessuna task: crea una specifica.')}</div>`}
    </div>`;
  }
  // «Una alla volta»: le cose che aspettano te, una per schermata, con quello che serve per sbrigarle lì.
  let focusI = 0, focusDone = 0;
  function focusView() {
    const items = inboxItems();
    if (!items.length) return `<div class="empty focus-end"><h2>${focusDone ? L('Fatto: {0}', plural(focusDone, L('cosa sbrigata'), L('cose sbrigate'))) : L('Niente che aspetti te')}</h2>${byEngine(CUR(), L('Claude lavora da solo. Quando avrà bisogno di te arriva una notifica, e la trovi qui.'))}<br><br><button class="btn primary" data-nav="home">${L('Torna alla home')}</button></div>`;
    focusI = Math.max(0, Math.min(focusI, items.length - 1));
    const it = items[focusI];
    const dots = `<div class="fdots">${items.map((x, n) => `<span class="fd k-${x.color} ${n === focusI ? 'on' : ''}" data-focus-go="${n}"${tipAttr(x.title, L(KIND_LABEL[x.kind]))}></span>`).join('')}</div>`;
    let body = '';
    const t = it.task ? task(it.task) : null, d = it.draft ? draft(it.draft) : null;
    if (it.kind === 'question' && t) body = answerForm('task', t);
    else if (it.kind === 'dquestion' && d) body = answerForm('draft', d);
    else if ((it.kind === 'dwait' || it.kind === 'didle') && d) body = stuckBox(d);
    else if (it.kind === 'dready' && d) body = `<div class="md small-md fspec">${MD.render(d.spec || '')}</div><div class="btnrow" style="margin-top:12px"><button class="btn primary" data-act="draftToTask" data-id="${esc(d.id)}">${L('Crea worktree e avvia /maat:change →')}</button><button class="btn" data-act="draftMore" data-id="${esc(d.id)}">${L('Chiedi una modifica…')}</button></div>`;
    else if (it.kind === 'choose' && t) body = compareView(it.p, t, true);
    else if (it.kind === 'merge' && t) {
      const sim = (it.p.sim || {})[t.id] || {}, last = ('lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0]);
      body = `<ul class="fcheck"><li class="${sim.kind === 'ok' ? 'ok' : sim.kind === 'ko' ? 'ko' : ''}">${L('Simulazione su {0}: {1}', esc(t.base), esc(sim.text || L('in corso')))}</li>
        <li class="${last && t.testState === 'fresh' ? (last.ok ? 'ok' : 'ko') : ''}">${last && t.testState === 'stale' ? `<span class="c-amber">${L('Test da rifare: il codice è cambiato dopo l\'ultima esecuzione ({0}, {1})', last.ok ? L('verdi') : L('rossi'), ago(last.at))}</span>` : last ? `${last.ok ? L('Test verdi su questo codice') : L('Test rossi su questo codice')}${last.passed != null ? ` · ${plural(last.passed, L('passato'), L('passati'))}` : ''} · ${ago(last.at)}` : L('Test non ancora eseguiti dal pannello')}</li>
        <li>${nFiles(t.files.filter(f => !f.planned).length)} · <span class="c-green">+${t.adds || 0}</span> <span class="c-red">−${t.dels || 0}</span>${(t.outOfPlan || []).length ? ` · <span class="c-amber">${L('{0} fuori dal piano: {1}', t.outOfPlan.length, t.outOfPlan.map(esc).join(', '))}</span>` : ''}</li></ul>
        ${t.summary ? `<div class="md small-md">${MD.render(t.summary)}</div>` : ''}
        <div class="btnrow" style="margin-top:12px"><button class="btn primary" data-act="merge" data-id="${esc(t.id)}">${L('Unisci…')}</button><button class="btn" data-act="diff" data-id="${esc(t.id)}">${L('Differenze')}</button></div>`;
    } else body = `<div class="muted" style="margin-bottom:12px">${esc(it.text)}</div><div class="btnrow"><button class="btn primary" ${it.act ? `data-act="${it.act}" data-id="${esc(it.task)}"` : `data-focus-open`}>${esc(it.btn)}</button></div>`;
    return `<div class="focus">${dots}
      <div class="fhead"><span class="ikind k-${it.color}">${L(KIND_LABEL[it.kind])}</span><div class="grow"><h2>${esc(it.title)}</h2><div class="faint small">${esc(it.p.name)}${it.since ? ` · ${L('aspetta da {0}', dur(Date.now() - it.since))}` : ''}</div></div><span class="faint">${L('{0} di {1}', focusI + 1, items.length)}</span></div>
      <div class="fbody">${body}</div>
      <div class="fnav"><button class="btn small" data-focus-step="-1" ${focusI ? '' : 'disabled'}>${L('← Precedente')}</button><span class="grow"></span><span class="faint small">${L('← → per spostarti · Esc per uscire')}</span><button class="btn small" data-focus-step="1" ${focusI < items.length - 1 ? '' : 'disabled'}>${L('Salta →')}</button></div></div>`;
  }
  function openFocus() { focusI = 0; focusDone = 0; selProject = '*'; view = 'focus'; render(); }
  // Numero della home che apre la lista delle task con quel filtro.
  function tile(f, n, cls, label) {
    return `<div class="hlink" data-tasks="${f}"${tipAttr(label[0].toUpperCase() + label.slice(1), L('Clic per la lista, in tutti i progetti.'))}><b class="${cls}">${n}</b><span>${label}</span></div>`;
  }
  const TFILTERS = [['active', 'Attive'], ['run', 'Al lavoro'], ['you', 'Aspettano te'], ['done', 'Da unire'], ['choose', 'Proposte da scegliere'], ['stuck', 'Ferme o in attesa'], ['today', 'Unite oggi'], ['merged', 'Unite']];
  // Conteggi unici, usati da tutte le viste: «al lavoro» esclude le sessioni ferme, «da unire» esclude le proposte.
  const nMatch = (tasks, f) => tasks.filter(t => tasksMatch(t, f)).length; const nFiles = k => k === 1 ? `1 ${L('file')}` : L('{0} file', k);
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
    const chips = `<div class="chips">${TFILTERS.filter(([k]) => k !== 'choose' || n(k) || tasksFilter === k).map(([k, l]) => `<button class="chip btnchip ${tasksFilter === k ? 'on' : ''}" data-tasks="${k}">${L(l)} <span class="faint">${n(k)}</span></button>`).join('')}</div>`;
    const row = ({ t, p }) => {
      const st = ds(t);
      const w = t.st === 'block' && t.waitingFor && task(t.waitingFor);
      const what = t.st === 'merged' ? L('unita {0}', ago(t.mergedAt)) : t.idleMin && t.st === 'run' ? L('ferma da {0} min', t.idleMin) : w ? L('aspetta «{0}»', w.title) : L(STLABEL[ds(t)]);
      return `<div class="trow click" data-task="${esc(t.id)}" data-project="${esc(p.repo)}"><span class="dot s-${st}"></span>${tchip(t)}<span class="grow ell"><b>${esc((t.alts || []).length ? t.title.replace(/ · proposta \d+$/, '') : t.title)}</b>${altNum(p, t)}${many ? ` <span class="faint small">· ${esc(p.name)}</span>` : ''}</span><span class="muted small tst ell" title="${esc(what)}">${esc(what)}</span><span class="muted small tph">${t.st === 'merged' ? '' : esc(L(PHASES[t.at]))}</span>${pbarT(t, 'sm')}<span class="pct">${pctT(t)}</span></div>`;
    };
    return `${chips}<div class="panel" style="margin-top:12px">${list.length ? list.map(row).join('') : `<div class="muted">${L('Nessuna task {0}.', esc(L((TFILTERS.find(x => x[0] === tasksFilter) || [, ''])[1]).toLowerCase()))}${tasksFilter === 'active' && ps.length ? ` ${L('Scrivi cosa vuoi in una specifica: diventa una task.')} <button class="btn small primary" data-act="newSpec">${L('+ Nuova specifica')}</button>` : ''}</div>`}</div>`;
  }
  function inboxView() {
    const items = inboxItems();
    if (!items.length) return `<div class="empty"><h2>${L('Tutto a posto')}</h2>${byEngine(CUR(), L('Nessuna domanda, nessuna task ferma, niente da unire. Quando Claude avrà bisogno di te, comparirà qui e in una notifica di VS Code.'))}</div>`;
    const stopped = items.filter(x => (x.kind === 'stop' && x.act === 'resume') || x.kind === 'dstop').length;
    const resume = stopped > 1 ? `<div class="info" style="margin-top:14px;display:flex;align-items:center;gap:10px"><span class="grow">${byEngine(CUR(), L('{0} sessioni di Claude sono chiuse (per esempio dopo un riavvio di VS Code).', stopped))}</span><button class="btn small primary" data-resume-all${tipAttr(L('Riprendi tutte'), L('Riapre ogni sessione chiusa nel suo terminale, con la conversazione di prima.'))}>▶ ${L('Riprendi tutte')}</button></div>` : '';
    const groups = [[L('Da sistemare prima'), items.filter(x => x.kind === 'env')], [L('Domande per te'), items.filter(x => x.color === 'amber')], [L('Pronte'), items.filter(x => x.color === 'green')], [L('Ferme o con problemi'), items.filter(x => x.color === 'red' && x.kind !== 'env')]];
    const start = `<div class="focus-cta"><div class="grow"><b>${L('{0} te.', plural(items.length, L('cosa aspetta'), L('cose aspettano')))}</b> <span class="muted">${L('Sbrigale una alla volta, senza cambiare schermata.')}</span></div><button class="btn primary" data-focus>▶ ${L('Una alla volta')} <kbd>${L('Spazio')}</kbd></button></div>`;
    return start + resume + groups.filter(g => g[1].length).map(([h, l]) => `<div class="panel" style="margin-top:14px"><h2 class="hx">${h} · ${l.length}</h2>${l.map(it => inboxRow(it, true)).join('')}</div>`).join('');
  }


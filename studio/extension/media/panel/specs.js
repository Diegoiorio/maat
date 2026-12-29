// Pannello di Maat Studio — Specifiche, Studio, bozza al lavoro con Claude, modulo delle risposte.
'use strict';
  // ---------- Specifiche ----------
  function specsView(p) {
    const ds = p.drafts || [];
    const cols = [[L('Bozze'), ds.filter(d => d.st === 'draft')], [byEngine(CUR(), L('Claude ci lavora')), ds.filter(d => d.st === 'run' || d.st === 'stop')], [L('Aspettano te'), ds.filter(d => d.st === 'you')], [L('Pronte'), ds.filter(d => d.st === 'ready')], [L('Diventate task'), ds.filter(d => d.st === 'task')]];
    return `<div class="spec-hero"><div><h2>${L('Specifiche')}${helpBtn('specs')}</h2><div class="muted">${byEngine(CUR(), L('Una buona specifica fa la differenza: dice cosa vuoi, perché, e come capire che funziona. Scrivila con la guida, poi lascia che Claude faccia le domande giuste, o proponga delle idee.'))}</div></div>
      <div class="spec-cta">
        <button class="big" data-act="newSpec" data-how="guided">${ICON.pen}<b>${L('Scrivi con la guida')}</b><small>${L('Obiettivo, comportamento, criteri: un campo alla volta')}</small></button>
        <button class="big" data-act="newSpec" data-how="free">${ICON.chat}<b>${L('Scrivi liberamente')}</b><small>${L('Tutto in un testo, anche lungo; la guida controlla cosa manca')}</small></button>
        <button class="big" data-act="newSpec" data-how="brainstorm">${ICON.spark}<b>${L('Brainstorming')}</b><small>${byEngine(CUR(), L('Hai solo un\'idea? Claude propone strade diverse da scegliere'))}</small></button>
      </div></div>
      <div class="panel rules"><div class="sdh"><h2 class="hx grow">${L('Regole del progetto')}<span class="qi"${tipAttr(L('Regole del progetto'), byEngine(CUR(), L('Vincoli che valgono per ogni modifica: librerie da usare, cartelle da non toccare, convenzioni. Vengono aggiunti in fondo a ogni specifica, così Claude li rispetta senza che tu li riscriva.')))}>?</span></h2><button class="btn small" data-rules>${p.rules ? L('Modifica') : L('+ Aggiungi')}</button></div>
        ${p.rules ? `<div class="md small-md">${MD.render(p.rules)}</div>` : `<div class="muted small">${L('Nessuna. Esempi: «I test si scrivono con vitest», «Non toccare la cartella legacy/», «Testi dell\'interfaccia in italiano».')}</div>`}</div>
      <div class="kanban">${cols.map(([h, l]) => `<div class="kcol"><h2 class="hx">${h} <span class="count">${l.length}</span></h2>${l.map(draftCard).join('') || '<div class="kempty">—</div>'}</div>`).join('')}</div>`;
  }
  function draftCard(d) {
    const [lab, col] = DSTATE[d.st];
    const q = Q.analyze(d);
    const t = d.taskId && task(d.taskId);
    return `<div class="dcard ${d.id === selDraft ? 'sel' : ''}" data-draft="${esc(d.id)}" data-project="${esc(projOfDraft(d.id).repo)}">
      <div class="dh"><span class="dot" style="background:var(--${col})"></span><b class="grow ell">${esc(dtitle(d))}</b><button class="btn small ghost dtrash" data-act="draftDelete" data-id="${esc(d.id)}" aria-label="${L('Elimina la bozza')}"${tipAttr(L('Elimina la bozza'), d.taskId ? L('La task creata da questa specifica resta. Chiede conferma.') : L('Testo, domande e risposte vanno persi. Chiede conferma.'))}>${ICON.trash}</button></div>
      <div class="muted small">${L(lab)}${d.st === 'you' ? ` · ${d.questions.length ? plural(d.questions.length, L('domanda'), L('domande')) : plural(d.ideas.length, L('idea'), L('idee'))}` : ''}${t ? ` · ${pctT(t)} (${esc(L(PHASES[t.at]))})` : ''}</div>
      ${d.spec ? `<div class="dq small c-green">✓ ${byEngine(d, L('Specifica completa, scritta con Claude'))}</div>` : `<div class="dq"><span${tipAttr(L('Qualità della bozza'), byEngine(d, L('{0}/100, {1}. Calcolata qui, senza Claude.', q.score, q.level)))}>${bar(q.score, q.score >= 85 ? 'good' : q.score >= 55 ? '' : 'weak')}</span><span class="small muted">${L('qualità {0}/100', q.score)}</span></div>`}
      <div class="faint small">${ago(d.updated)}${d.how === 'brainstorm' ? ' · ' + L('brainstorming') : ''}</div></div>`;
  }

  // ---------- Studio: scrivere la specifica ----------
  function newStudio(how) {
    const p = proj() || projects()[0];
    if (!p) return;
    selProject = p.repo;
    studio = { id: null, tmp: 'n' + Date.now(), kind: how === 'free' ? 'free' : how === 'guided' ? 'guided' : prefKind, fields: { criteria: [''], delicate: [] }, free: '', depth: how === 'brainstorm' ? 'deep' : 'medium', depthTouched: false, mode: defMode(), start: 'go', how: how === 'brainstorm' ? 'brainstorm' : null, focus: how === 'free' ? 'free' : 'title' };
    view = 'studio'; selDraft = null; hits = [];
    send('files', { project: p.repo });
    render();
  }
  function editDraft(d) {
    studio = { id: d.id, kind: d.kind || 'guided', fields: { criteria: [''], delicate: [], ...(d.fields || {}) }, free: d.free || '', depth: d.depth || 'medium', depthTouched: true, mode: defMode(), start: 'go', how: null };
    view = 'studio'; selDraft = d.id; send('files', { project: proj().repo }); render();
  }
  function studioView(p) {
    const s = studio, f = s.fields;
    const q = Q.analyze(s);
    if (!s.depthTouched) s.depth = s.how === 'brainstorm' ? 'deep' : q.advice.depth;
    const byTask = [...new Map(hits.map(h => [h.task, h])).values()];
    const tpl = Object.entries(Q.TEMPLATES).map(([k, t]) => `<button class="chip btnchip" data-tpl="${k}"${tipAttr(t.label, L('Riempie i campi con una traccia da completare: le parti tra [parentesi] vanno sostituite.'))}>${t.icon} ${t.label}</button>`).join('');
    // Qui non c'è ancora una sessione di Claude: per dettare, la dettatura di Windows (Win+H) scrive dove c'è il cursore.
    const dict = `<span class="dict small"${tipAttr(L('Dettare invece di scrivere'), L('Clicca in un campo: nell\'angolo compare 🎙. Si apre un editor accanto con la dettatura di VS Code (sul PC, anche in italiano): parli, poi «Inserisci» e il testo torna nel campo. In alternativa la dettatura di Windows, Win+H, scrive dove c\'è il cursore.'), L('Ctrl+Alt+V nell\'editor · Win+H'))}>${ICON.mic} ${L('Detta in ogni campo')}</span>`;
    const editor = s.kind === 'free'
      ? `<div class="field"><label>${L('Titolo')} <span class="faint">${L('(facoltativo: altrimenti la prima riga)')}</span></label><input data-f="title" value="${esc(f.title || '')}" placeholder="${L('Una riga che dica cosa cambia')}"></div>
         <div class="field grow-field"><label>${L('La specifica, con parole tue')}</label>
         <div class="toolbar"><button class="btn small" data-insert="structure"${tipAttr(L('Inserisci la struttura'), L('Aggiunge i titoli Obiettivo, Cosa deve succedere, Criteri di accettazione, Fuori ambito.'))}>${L('Inserisci la struttura')}</button><span class="faint small">${L('Markdown: # titoli, - elenchi, - [ ] criteri')}</span><span class="grow"></span>${dict}</div>
         <textarea data-f="free" class="big-ta" placeholder="${L('Scrivi come lo spiegheresti a un collega: cosa vuoi, perché, cosa deve succedere, cosa non va toccato, come capire che funziona.')}&#10;&#10;${L('Puoi incollare un testo lungo, una mail, un elenco di requisiti.')}">${esc(s.free)}</textarea></div>`
      : Q.FIELDS.map(fd => {
        if (fd.list) {
          const items = (f.criteria && f.criteria.length ? f.criteria : ['']);
          return `<div class="field"><label>${fd.label}<span class="qi"${tipAttr(fd.label, fd.help)}>?</span></label>
            <div class="crit">${items.map((c, i) => `<div class="citem"><span class="cnum">${i + 1}</span><input data-crit="${i}" value="${esc(c)}" placeholder="${esc(i === 0 ? L('Per esempio: il secondo uso dello stesso coupon mostra «Hai già usato questo coupon»') : fd.ph)}"><button class="x" data-crit-del="${i}"${tipAttr(L('Togli'), '')}>×</button></div>`).join('')}</div>
            <button class="btn small" data-crit-add="1">${L('+ Criterio')}</button> <span class="faint small">${L('Invio nel campo aggiunge il successivo')}</span></div>`;
        }
        if (fd.key === 'title') return `<div class="field"><label>${fd.label}<span class="qi"${tipAttr(fd.label, fd.help)}>?</span></label><input data-f="title" class="title-in" value="${esc(f.title || '')}" placeholder="${esc(fd.ph)}"></div>`;
        const extra = fd.key === 'where' ? `<div class="sugg" id="where-sugg">${whereSuggestions(p, f.where)}</div>` : '';
        return `<div class="field"><label>${fd.label}<span class="qi"${tipAttr(fd.label, fd.help)}>?</span></label><textarea data-f="${fd.key}" rows="${fd.rows}" placeholder="${esc(fd.ph)}">${esc(f[fd.key] || '')}</textarea>${extra}</div>`;
      }).join('') + `<div class="field"><label>${L('Aree delicate')}<span class="qi"${tipAttr(L('Aree delicate'), L('Se la modifica tocca una di queste, il piano di Maat si ferma sempre per la tua approvazione prima del codice.'))}>?</span></label>
        <div class="chips">${Q.DELICATE.map(x => `<button class="chip btnchip ${(f.delicate || []).includes(x.key) ? 'on danger' : ''} ${q.delicate.includes(x.key) && !(f.delicate || []).includes(x.key) ? 'hint' : ''}" data-del="${x.key}">${x.label}</button>`).join('')}</div></div>`;
    const qcol = q.score >= 85 ? 'var(--green)' : q.score >= 55 ? 'var(--blue)' : 'var(--amber)';
    const sugg = q.suggestions.map((x, i) => `<div class="sg k-${x.kind}" ${x.field || x.key ? `data-sugg="${i}"` : ''}><span class="sgk">${{ missing: L('Manca'), vague: L('Vago'), risk: L('Delicato'), idea: L('Idea') }[x.kind]}</span><span class="grow">${esc(x.text)}</span>${x.field || x.key ? '<span class="faint small">↵</span>' : ''}</div>`).join('');
    const how = s.how || q.advice.how;
    const H = [
      ['questions', ICON.chat, L('Fammi le domande'), byEngine(CUR(), L('Claude legge il codice e ti fa le domande ({0}); poi scrive la specifica completa. La rileggi prima della task.', L(DEPTH[s.depth][0]).toLowerCase()))],
      ['brainstorm', ICON.spark, L('Brainstorming'), byEngine(CUR(), L('Claude propone 3–5 strade diverse, con pro e contro. Scegli o combini, poi le domande.'))],
      ['task', ICON.bolt, L('Avvia subito la task'), L('La tua specifica va diretta a /maat:change. Domande solo nel piano, profondità {0}.', L(DEPTH[s.depth][0]).toLowerCase())],
    ];
    return `<div class="studio">
      <div class="seditor">
        <div class="shead"><h2>${s.id ? L('Modifica la specifica') : L('Nuova specifica')} <span class="faint">${L('in {0}', esc(p.name))}</span></h2>
          <button class="btn small ${s.preview ? 'on' : ''}" data-spreview${tipAttr(L('Anteprima'), byEngine(CUR(), L('Il testo esatto che riceverà Claude, composto dai campi.')))}>${s.preview ? '✎ ' + L('Torna a scrivere') : '◉ ' + L('Anteprima')}</button>
          <div class="seg"><button class="${s.kind === 'free' ? 'on' : ''}" data-kind="free"${tipAttr(L('Un unico testo'), byEngine(CUR(), L('Scrivi o detta tutto di seguito, come un solo prompt: Claude lo riceve così com\'è. Il controllo di qualità resta attivo. Maat Studio ricorda la scelta per le prossime specifiche.')))}>${L('Un unico testo')}</button><button class="${s.kind === 'guided' ? 'on' : ''}" data-kind="guided"${tipAttr(L('Per sezioni'), L('Un campo per ogni parte di una buona specifica: obiettivo, comportamento, criteri, fuori ambito. Passando a «Un unico testo» le sezioni scritte diventano un testo solo.'))}>${L('Per sezioni')}</button></div></div>
        ${s.kind === 'guided' ? `<div class="chips tpl"><span class="faint small">${L('Parti da un modello:')}</span>${tpl}<span class="grow"></span>${dict}</div>` : ''}
        ${s.preview ? `<div class="info small" style="margin-bottom:10px">${byEngine(CUR(), L('Questo è il testo che riceve Claude. Le domande e la specifica completa partono da qui.'))}</div><div class="panel md specprev">${MD.render(Q.compose(s, { depth: s.depth, mode: how === 'brainstorm' ? 'brainstorm' : 'questions', rules: p.rules }) + attPreview(s))}</div>` : `<div class="fields">${editor}${attachZone(studioScope())}</div>`}${s.id ? `<div class="sdel"><button class="btn small danger" data-act="draftDelete" data-id="${esc(s.id)}">${ICON.trash} ${L('Elimina questa bozza')}</button><span class="faint small">${L('Testo, domande e risposte vanno persi. Chiede conferma.')}</span></div>` : ''}
      </div>
      <div class="sside">
        <div class="panel qpanel"><div class="qhead">${ring(q.score, 64, 6, qcol)}<div><b>${L('Qualità {0}', esc(q.level))}</b><div class="muted small">${byEngine(CUR(), L('{0} parole · calcolata qui, senza Claude', q.words))}</div></div></div>
          <ul class="checks">${q.checks.map(c => `<li class="${c.ok ? 'on' : ''}" ${c.ok ? '' : `data-focus="${c.field}"`}${c.ok ? '' : tipAttr(c.label, c.hint)}><span class="cbx">${c.ok ? '✓' : ''}</span>${esc(c.label)}</li>`).join('')}</ul>
          ${sugg ? `<h2 class="hx">${L('Suggerimenti')}</h2><div class="sgs">${sugg}</div>` : ''}</div>
        <div class="panel"><h2 class="hx">${byEngine(CUR(), L('Quanto deve chiedere Claude'))}<span class="qi"${tipAttr(L('Profondità delle domande'), L('Vale per le domande sulla specifica e per quelle del piano. Il consiglio viene dalla qualità della bozza.'))}>?</span></h2>
          <div class="depth">${Object.entries(DEPTH).map(([k, [l, d]]) => `<button class="${s.depth === k ? 'on' : ''}" data-depth="${k}"><b>${L(l)}${q.advice.depth === k ? ` <span class="rec">${L('consigliata')}</span>` : ''}</b><small>${L(d)}</small></button>`).join('')}</div></div>
        <button class="btn voice-start" data-voice-spec${tipAttr(byEngine(CUR(), L('Racconta a voce a Claude')), byEngine(CUR(), L('Apre subito una sessione di Claude: racconti cosa vuoi con il microfono di Claude Code (tieni premuto Spazio), lui fa le domande e scrive la specifica, che poi rileggi qui. Quello che hai già scritto nei campi lo riceve anche lui.')))}>${ICON.mic}<span><b>${L('Racconta a voce')}</b><small>${byEngine(CUR(), L('Parli con Claude: domande e specifica le scrive lui'))}</small></span></button>
        ${adviceBox(studioAdvice(s))}
        <div class="panel"><h2 class="hx">${L('Come procedere')}${helpBtn('studio')}</h2>
          <div class="how">${H.map(([k, ic, l, d]) => `<button class="${how === k ? 'on' : ''}" data-how="${k}">${ic}<span><b>${l}${q.advice.how === k ? ` <span class="rec">${L('consigliato')}</span>` : ''}</b><small>${esc(d)}</small></span></button>`).join('')}</div>
          ${how === 'task' ? `${stopPicker(p, s.stop, 'data-stop')}<div class="seg small" style="margin-top:10px"><button class="${s.mode === 'free' ? 'on' : ''}" data-mode="free"${tipAttr('Claude Code', L('Claude Code com\'è, nella cartella e nel ramo della task. A fine turno il pannello dice che tocca a te: rivedi, chiedi altro o segna fatta. Non serve Maat. La predefinita si cambia in Configurazione (maatStudio.taskMode).'))}>Claude Code</button><button class="${s.mode !== 'free' ? 'on' : ''}" data-mode="change"${tipAttr('Maat Assurance', L('Piano, codice e test, revisione indipendente, prova reale, registro. Serve il plugin Maat.'))}>Maat Assurance</button></div>${attemptsPicker(studio)}` : ''}
          ${how === 'task' && byTask.length ? `<div class="check"><b style="color:var(--orange)">⚠ ${L('Probabile sovrapposizione')}</b><br>${L('Potrebbe toccare {0}, già {1}.', hits.slice(0, 3).map(h => `<span class="mono">${esc(h.file)}</span>`).join(', '), byTask.length > 1 ? L('in altre task') : L('in «{0}»', esc(byTask[0].title)))}
            <div class="btnrow" style="margin-top:8px"><button class="btn small ${s.start === 'wait' ? 'on' : ''}" data-start="wait"${tipAttr(L('Aspetta che finisca'), L('La task resta in attesa e parte da sola quando l\'altra è unita.'))}>${L('Aspetta')}</button><button class="btn small ${s.start === 'from' ? 'on' : ''}" data-start="from"${tipAttr(L('Parti dal suo ramo'), L('Il worktree parte dal ramo dell\'altra task.'))}>${L('Parti dal suo ramo')}</button><button class="btn small ${s.start === 'go' ? 'on' : ''}" data-start="go"${tipAttr(L('Parti comunque'), L('Dal ramo principale. Potresti avere conflitti all\'unione.'))}>${L('Parti comunque')}</button></div></div>` : ''}
        </div>
        <div class="sfoot"><button class="btn primary sgo" data-act="studioGo"${tipAttr(L('Avvia'), L('Scorciatoia: Ctrl+Invio. La bozza si salva da sola mentre scrivi.'))}>${{ questions: L('Fammi le domande'), brainstorm: L('Avvia il brainstorming'), task: byTask.length && s.start === 'wait' ? L('Metti in attesa') : s.attempts === 2 ? L('Crea i due tentativi e avvia') : L('Crea worktree e avvia') }[how]} →</button><div class="end"><button class="btn" data-act="closeStudio">${s.id ? L('Chiudi') : L('Annulla')}</button><span class="grow faint small" style="text-align:center">${s.id ? L('Salvata') : L('Salvataggio automatico')} · <kbd>Ctrl+Invio</kbd></span>${s.id ? `<button class="btn" style="color:var(--red)" data-act="draftDelete" data-id="${esc(s.id)}"${tipAttr(L('Elimina la bozza'), L('Testo, domande e risposte vanno persi. Chiede conferma.'))}>${ICON.trash} ${L('Elimina')}</button>` : ''}</div></div>
      </div></div>`;
  }
  // Nell'anteprima: gli allegati come li riceverà Claude (l'elenco lo aggiunge l'estensione, con i percorsi della task).
  function attPreview(s) {
    const list = attLists[attKey(studioScope() || {})] || [];
    return list.length && s ? `\n\n## ${L('Allegati')}\n\n${list.map(x => `- ${x.name}`).join('\n')}\n` : '';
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
  // Il caricamento non basta: se Claude è fermo il pannello dice perché e come si esce (dal trascritto della sessione,
  // lib/sessions.js: l'ora dell'ultima scrittura e se il turno è finito). Tre casi:
  // - «notsent»: le risposte sono partite dal pannello ma Claude non ha scritto niente dopo → la riga è ferma nel terminale;
  // - «you»: Claude ha chiuso il turno senza aggiornare il pannello (una domanda scritta nel terminale) → aspetta te;
  // - «quiet»: nessuna scrittura da minuti a turno aperto → probabilmente una conferma o un permesso nel terminale.
  const NOTSENT_MS = 20000, QUIET_MS = 180000, ENDED_MS = 4000;
  // Le letture vere arrivano dal modello (lib/model.js draftExtras, le stesse delle task): permesso o domanda nel
  // terminale, fermo per Esc o un errore, comando in background, soglie larghe per comandi e agenti. Quello che segue
  // resta solo per un modello senza quei campi.
  function draftStuck(d) {
    if (d.notStarted) return 'start';
    if (d.ask) return 'ask';
    if (d.halt) return 'halt';
    if ('view' in d && 'idleMin' in d) return d.notSent ? 'notsent' : d.waitsYou !== null && d.waitsYou !== undefined ? 'you' : d.idleMin ? 'quiet' : null;
    const LV = d.live; if (!LV || !LV.lastAt || !d.alive) return null;
    const now = Date.now(), answered = Number((d.status || {}).answered) || 0, idle = now - LV.lastAt;
    if (answered && LV.lastAt < answered && now - answered > NOTSENT_MS) return 'notsent';
    if (LV.endTurn && (!answered || LV.lastAt >= answered) && idle > ENDED_MS) return 'you';
    if (!LV.endTurn && idle > QUIET_MS) return 'quiet';
    return null;
  }
  function stuckBox(d) {
    const why = draftStuck(d), id = esc(d.id), LV = d.live;
    const term = `<button class="btn small" data-act="draftTerminal" data-id="${id}">${L('Mostra il terminale')}</button>`;
    const head = (t, sub) => `<div class="info" style="border-color:rgba(210,153,34,.7)"><b>⚠ ${t}</b><div class="muted small" style="margin-top:4px">${sub}</div>`;
    if (why === 'start') return startBox(d, 'draft');
    if (why === 'ask') return askBox(d, false, true);
    if (why === 'halt') return haltBox(d, false, true);
    if (why === 'notsent') return head(byEngine(d, L('Il tuo messaggio non è arrivato a Claude')), byEngine(d, L('Le risposte sono salvate, ma Claude non ha cominciato a leggerle: la riga è rimasta nel terminale in attesa di Invio. «Invia ora» la manda; se non basta, guarda nel terminale cosa chiede.')))
      + `<div class="btnrow" style="margin-top:8px"><button class="btn primary small" data-act="draftEnter" data-id="${id}">${L('Invia ora')}</button>${term}</div></div>`;
    if (why === 'you') return head(byEngine(d, L('Claude ha finito il turno e aspetta una tua risposta')), L('Ti ha scritto nel terminale invece che nel pannello. Rispondi qui sotto o nel terminale: il lavoro riprende appena gli rispondi.'))
      + (LV.lastSay ? `<div class="lastsay"><span class="faint small">${byEngine(d, L('Claude ha scritto'))}</span><div class="md small-md">${MD.render(LV.lastSay)}</div></div>` : '')
      + `<div class="btnrow" style="margin-top:8px"><button class="btn primary small" data-act="draftReply" data-id="${id}">${byEngine(d, L('Rispondi a Claude'))}</button>${term}</div></div>`;
    return head(byEngine(d, L('Claude non scrive niente da {0} minuti', d.idleMin || Math.round((Date.now() - LV.lastAt) / 60000))), L('Il turno è ancora aperto: di solito vuol dire che nel terminale aspetta una conferma o un permesso per un comando. Aprilo e rispondi lì.'))
      + `${liveChips(LV, 0)}<div class="btnrow" style="margin-top:8px">${term}</div></div>`;
  }
  // La specifica è pronta: cosa succede adesso, in passi, prima del pulsante. Il pulsante dice cosa fa, senza gergo
  // (prima: «Crea worktree e avvia /maat:change»). Il modo (Claude Code o Maat Assurance) si sceglie qui per questa
  // specifica; le domande sul piano esistono solo con Maat Assurance.
  function nextStepBox(d) {
    const id = esc(d.id), mode = dmode[d.id] || defMode(), two = (dattempts[d.id] || {}).attempts === 2;
    const steps = mode === 'change'
      ? [[L('Copia separata'), L('Un ramo e una cartella solo per questa task: il tuo progetto non cambia.')],
        [L('Piano'), byEngine(CUR(), L('Claude scrive il piano e ti fa le domande che servono (quante, lo scegli qui sotto).'))],
        [L('Modifiche e test'), L('Poi una revisione indipendente e una prova reale.')],
        [L('Unione: decidi tu'), L('Vedi cosa è cambiato; «Unisci» porta le modifiche nel progetto.')]]
      : [[L('Copia separata'), L('Un ramo e una cartella solo per questa task: il tuo progetto non cambia.')],
        [L('Modifiche'), byEngine(CUR(), L('Claude legge la specifica e fa le modifiche nel suo terminale; lo segui da qui.'))],
        [L('Controllo'), L('A fine turno vedi cosa è cambiato e l\'esito dei test; puoi chiedere correzioni.')],
        [L('Unione: decidi tu'), L('Quando ti va bene, «Unisci» porta le modifiche nel progetto.')]];
    return `<div class="panel nextstep" style="margin-top:12px"><h2 class="hx">${L('Passo successivo: realizzarla')}</h2>
      ${stopPicker(projOfDraft(d.id), dstop[d.id], 'data-dstop')}
      <div class="seg small" style="margin:4px 0 10px"><button class="${mode === 'free' ? 'on' : ''}" data-dmode="free"${tipAttr('Claude Code', L('Claude Code com\'è, guidato dalla specifica. Veloce.'))}>Claude Code</button><button class="${mode === 'change' ? 'on' : ''}" data-dmode="change"${tipAttr('Maat Assurance', L('Piano, codice e test, revisione indipendente, prova reale, registro. Serve il plugin Maat.'))}>Maat Assurance</button></div>
      <ol class="nsteps">${steps.map(([h, t]) => `<li><b>${h}</b> <span class="muted small">${t}</span></li>`).join('')}</ol>
      ${mode === 'change' ? `<div class="small" style="margin:10px 0 4px"><b>${L('Quante domande sul piano')}</b></div><div class="depth row3">${Object.entries(DEPTH).map(([k, [l, ds]]) => `<button class="${(ddepth[d.id] || 'minimal') === k ? 'on' : ''}" data-ddepth="${k}"${tipAttr(L(l), L(ds))}><b>${L(l)}</b></button>`).join('')}</div>
      <div class="muted small" style="margin:6px 0 10px">${L('Di solito basta la minima: le domande importanti sono già nella specifica.')}</div>` : ''}
      <div style="margin:8px 0">${attemptsPicker(dattempts[d.id])}</div>
      <div class="btnrow"><button class="btn primary" data-act="draftToTask" data-id="${id}">${two ? L('▶ Avvia i due tentativi') : L('▶ Avvia: crea la task e comincia')}</button><button class="btn" data-act="draftMore" data-id="${id}"${tipAttr(L('Chiedi una modifica'), byEngine(CUR(), L('Scrivi a Claude cosa cambiare nella specifica: la riscrive.')))}>${L('Prima cambia la specifica…')}</button>${micBtn('draft', d.id, L('Dilla a voce'))}</div>
      <div class="faint small" style="margin-top:8px">${byEngine(CUR(), L('Dopo il clic la task compare a sinistra e in «Flusso»; quando Claude ha bisogno di te arriva una notifica.'))}</div></div>`;
  }
  function draftView(p, d) {
    const [lab, col] = DSTATE[d.st];
    const steps = DSTEPS[d.how === 'brainstorm' ? 'brainstorm' : 'questions'];
    const cur = d.status ? steps.findIndex(x => x[0] === d.status.step) : -1;
    const stepper = d.session ? `<div class="stepper">${steps.map(([k, l], i) => { const stc = d.st === 'ready' || d.st === 'task' || i < cur ? 'done' : i === cur ? (d.st === 'you' ? 'you' : d.st === 'stop' ? 'stop' : 'run') : 'todo'; return `<div class="sp ${stc}"><span class="c">${stc === 'done' ? '✓' : i + 1}</span>${L(l)}</div>`; }).join('<span class="sl"></span>')}</div>` : '';
    const q = Q.analyze(d);
    let claude = '';
    if (!d.session && d.st === 'draft') {
      claude = `<div class="info">${byEngine(d, L('Questa bozza non è ancora stata data a Claude.'))}<div class="btnrow" style="margin-top:10px"><button class="btn primary" data-act="editDraft" data-id="${esc(d.id)}">${L('Continua a scriverla')}</button></div></div>`;
    } else if (d.st === 'run' && draftStuck(d)) {
      claude = stuckBox(d);
    } else if (d.st === 'run') {
      // cosa fa davvero, quando conta: un comando o un agente lungo, un comando in background, un ragionamento lungo
      const deep = d.now && (d.running || d.bgWait || d.thinkMin);
      claude = `<div class="info run${d.thinkMin ? ' think' : ''}">${actIcon(d.doing || doingOf(d.live), true)}<b>${esc(d.note || byEngine(d, L('Claude ci lavora')))}</b>${deep ? ` <span class="muted small">· ${esc(d.now)}</span>` : d.live && d.live.running ? ` <span class="muted small">· ${esc(`${d.live.running.verb} ${d.live.running.text || ''}`.trim())}${Date.now() - d.live.running.at >= 60000 ? ` — ${L('in corso da {0} min', Math.floor((Date.now() - d.live.running.at) / 60000))}` : ''}</span>` : ''}${actTicker(d.live)}<div class="muted small" style="margin-top:6px">${L('Le domande e le idee compaiono qui appena pronte. Intanto puoi fare altro: arriva una notifica.')}</div>
        ${d.live ? `${liveChips(d.live, 0)}<div class="minifeed">${feedList({ feed: d.live.feed.slice(-8) }, null, 8)}</div>` : ''}
        <div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="draftTerminal" data-id="${esc(d.id)}">${L('Terminale')}</button></div></div>`;
    } else if (d.st === 'stop') {
      claude = `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>${byEngine(d, L('La sessione di Claude si è chiusa.'))}</b><div class="muted small" style="margin-top:4px">${L('Succede dopo un riavvio di VS Code o se il terminale viene chiuso. Bozza, domande e risposte restano: «Riprendi la conversazione» riparte da dove era.')}</div><div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="draftResume" data-id="${esc(d.id)}">${L('Riprendi la conversazione')}</button></div></div>`;
    } else if (d.st === 'you') {
      claude = answerForm('draft', d);
    } else if (d.st === 'ready' || d.st === 'task') {
      const t = d.taskId && task(d.taskId);
      claude = `<div class="panel specdoc"><div class="sdh"><h2 class="hx grow">${byEngine(d, L('La specifica scritta da Claude'))}</h2><button class="btn small" data-act="draftOpenSpec" data-id="${esc(d.id)}"${tipAttr(L('Apri nell\'editor'), L('Puoi modificarla a mano prima di creare la task: il file è .maat/studio/drafts/…/spec.md.'))}>${L('Apri nell\'editor')}</button></div><div class="md">${MD.render(d.spec || '')}</div></div>
        ${t ? `<div class="info" style="margin-top:12px;border-color:rgba(63,185,80,.5)"><b>${L('È diventata la task «{0}»', esc(t.title))}</b> · ${pctT(t)} · ${esc(t.state)}<div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="select" data-id="${esc(t.id)}" data-view="flow">${L('Vai alla task')}</button></div></div>`
        : nextStepBox(d)}`;
    }
    const brief = d.kind === 'free' ? MD.render(d.free || '') : MD.render(Q.compose(d));
    return `<div class="dview">
      <div class="dleft"><div class="dtop"><span class="tag" style="border-color:var(--${col});color:var(--${col})">${L(lab)}</span><h2 class="grow">${esc(dtitle(d))}</h2>${helpBtn('draft')}</div>${ghLine('draft', d, p)}
        ${d.st !== 'task' ? `<div class="small muted dbase" style="margin:2px 0 8px">${L('Parte da')} <span class="mono">${esc(d.startBase || p.base)}</span>${d.startBase && d.startBase !== p.base ? ` <span class="faint">${L('(scelto per questa specifica)')}</span>` : ''} <button class="btn small" data-act="draftBase" data-id="${esc(d.id)}"${tipAttr(L('Ramo di partenza'), L('La task di questa specifica lavora su una copia di questo ramo e alla fine si unisce di nuovo lì.'))}>${L('Cambia…')}</button></div>` : ''}
        ${stepper}
        <div class="claude">${claude}</div>
        ${(d.suggestions || []).length && d.st !== 'you' ? `<div class="panel" style="margin-top:12px"><h2 class="hx">${byEngine(d, L('Osservazioni di Claude'))}</h2>${d.suggestions.map(x => `<div class="sg k-${esc(x.kind)}"><span class="sgk">${esc({ missing: L('Manca'), vague: L('Vago'), risk: L('Delicato'), idea: L('Idea') }[x.kind] || x.kind)}</span><span class="grow">${esc(x.text)}</span></div>`).join('')}</div>` : ''}
      </div>
      <div class="dright"><div class="panel"><div class="sdh"><h2 class="hx grow">${L('La tua bozza')}</h2>${d.spec ? '' : `<span class="small muted"${tipAttr(L('Qualità della bozza'), q.level)}>${q.score}/100</span>`}${d.st === 'draft' ? `<button class="btn small" data-act="editDraft" data-id="${esc(d.id)}">${L('Modifica')}</button>` : ''}</div><div class="md small-md">${brief}</div></div>
        ${(d.events || []).length ? `<div class="panel" style="margin-top:12px"><h2 class="hx">${L('Cronologia')}</h2>${timeline([...d.events].reverse(), false)}</div>` : ''}
        <div class="btnrow" style="margin-top:12px">${d.alive ? `<button class="btn small" data-act="draftTerminal" data-id="${esc(d.id)}">${L('Terminale')}</button>` : ''}<button class="btn small danger" data-act="draftDelete" data-id="${esc(d.id)}">${L('Elimina la bozza')}</button></div></div>
    </div>`;
  }

  // ---------- modulo delle risposte (task e bozze) ----------
  function formOf(target, id) { const k = `${target}:${id}`; if (!forms[k]) forms[k] = { answers: {}, ideas: [], suggestions: [], note: '' }; return forms[k]; }
  function answerForm(target, item) {
    const fm = formOf(target, item.id);
    const qs = item.questions || [];
    const answered = qs.filter(q => qAnswered(fm.answers[q.id])).length;
    const ideas = target === 'draft' ? item.ideas || [] : [];
    const sugg = target === 'draft' ? item.suggestions || [] : [];
    const need = qs.length + (ideas.length ? 1 : 0), got = answered + (ideas.length && fm.ideas.length ? 1 : 0);
    const head = `<div class="ahead"><div><b>${qs.length ? (ideas.length ? byEngine(item, L('Claude propone delle strade e ha delle domande')) : byEngine(item, L('Claude ha delle domande'))) : ideas.length ? byEngine(item, L('Claude propone delle strade')) : byEngine(item, L('Claude aspetta una tua risposta'))}${helpBtn('questions')}</b>${item.status && item.status.note ? `<div class="muted small">${esc(L(item.status.note))}</div>` : ''}${qs.length ? `<div class="muted small aintro">${byEngine(item, L('Claude si è fermato per chiederti queste cose. Rispondi a quelle che sai: per le altre decide lui, con la scelta che consiglia.'))}</div>` : ''}</div><div class="arow">${qs.some(q => q.options.some(o => o.recommended)) || ideas.some(x => x.recommended) ? `<button class="btn small" data-accept-rec${tipAttr(L('Accetta le consigliate'), L('Sceglie l\'opzione consigliata in ogni domanda ancora senza risposta, e l\'idea consigliata. Poi puoi cambiare quello che vuoi.'))}>✓ ${L('Accetta le consigliate')}</button>` : ''}<span class="grow"></span>${need ? `<span class="cnt"${tipAttr(L('Risposte date'), byEngine(item, L('Quello che resta senza risposta lo decide Claude, con la scelta che consiglia.')))}>${L('{0} di {1}', got, need)} ${bar(100 * got / need, 'sm')}</span>` : ''}</div></div>`;
    const ideaHtml = ideas.length ? `<h2 class="hx">${L('Strade possibili')} <span class="faint">· ${L('scegline una o più')}</span></h2><div class="ideas">${ideas.map((x, i) => `<div class="idea ${fm.ideas.includes(x.title) ? 'on' : ''}" data-idea="${i}"><div class="it"><span class="cbx">${fm.ideas.includes(x.title) ? '✓' : ''}</span><b class="grow">${esc(x.title)}</b>${x.recommended ? `<span class="rec">${L('consigliata')}</span>` : ''}</div><div class="small">${esc(x.detail)}</div>${x.pros ? `<div class="small c-green">+ ${esc(x.pros)}</div>` : ''}${x.cons ? `<div class="small c-red">− ${esc(x.cons)}</div>` : ''}</div>`).join('')}</div>` : '';
    const qHtml = qs.map((q, i) => qCard(q, i, qs.length, fm.answers[q.id])).join(''); // media/panel/questions.js
    const suggHtml = sugg.length ? `<h2 class="hx">${byEngine(item, L('Suggerimenti di Claude sulla tua bozza'))} <span class="faint">· ${L('accetta quelli che vuoi')}</span></h2>${sugg.map((x, i) => `<div class="sg k-${esc(x.kind)} ${fm.suggestions.includes(x.text) ? 'on' : ''}" data-asugg="${i}"><span class="cbx">${fm.suggestions.includes(x.text) ? '✓' : ''}</span><span class="grow">${esc(x.text)}</span></div>`).join('')}` : '';
    const noQ = !qs.length && !ideas.length;
    return `<div class="aform" data-form="${target}:${esc(item.id)}">${head}${ideaHtml}${qHtml ? `${ideas.length ? `<h2 class="hx">${L('Domande')}</h2>` : ''}<div class="qs">${qHtml}</div>` : ''}${suggHtml}
      <div class="field"><label>${noQ ? L('La tua risposta') : byEngine(item, L('Altro da dire a Claude'))} <span class="faint">${L('(facoltativo)')}</span></label><textarea data-anote rows="2" placeholder="${noQ ? L('La domanda è nel terminale: puoi rispondere qui.') : L('Un vincolo che ti è venuto in mente, un esempio, una preferenza…')}">${esc(fm.note)}</textarea></div>
      <div class="end"><button class="btn small" data-act="${target === 'draft' ? 'draftTerminal' : 'terminal'}" data-id="${esc(item.id)}"${tipAttr(L('Terminale'), byEngine(item, L('Le stesse domande sono anche nella conversazione con Claude.')))}>${L('Terminale')}</button>${micBtn(target, item.id, L('Rispondi a voce'))}<span class="grow"></span>${sending[`${target}:${item.id}`] || ((data && data.inflight) || []).includes(`answers|${item.id}`) ? `<button class="btn primary" disabled><span class="spin"></span> ${L('Invio…')}</button>` : `<button class="btn primary" data-send-form="${target}:${esc(item.id)}">${byEngine(item, L('Invia a Claude →'))}</button>`}</div></div>`;
  }


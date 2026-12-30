// Pannello di Maat Studio — Flusso, Prova insieme, Unioni, Anteprime.
'use strict';
  // ---------- Flusso ----------
  function flowView(p) {
    const all = active(p), merged = p.tasks.filter(t => t.st === 'merged');
    const g = flowGroups(p, all, merged);
    if (!all.length && !g.dev.length && !g.prod.length) return emptyProject(p) + mergedList(merged); // nulla da completare: la pagina vuota (le già in produzione restano fra le unite)
    // il filtro scelto (flowFilter, core.js): quali corsie si vedono
    const ff = FLOWF.some(x => x[0] === flowFilter) ? flowFilter : 'todo';
    const act = ff === 'todo' || ff === 'work' ? all : [];
    const after = ff === 'todo' ? [...g.dev, ...g.prod] : ff === 'dev' ? g.dev : ff === 'prod' ? g.prod : ff === 'live' ? g.live : [];
    const shown = new Set([...g.dev, ...g.prod, ...g.live].map(t => t.id));
    const rest = mergedList(merged.filter(t => !shown.has(t.id)));
    const chips = flowChips(g, ff);
    if (!act.length && !after.length) return chips + `<div class="panel muted" style="margin-top:12px">${L('Nessuna task in «{0}».', L(FLOWF.find(x => x[0] === ff)[1]))}</div>` + deployBar(p) + rest;
    const hd = (name, short, help) => `<div${tipAttr(name, help)}><span class="phl">${name}</span><span class="phs">${short}</span> <span class="qi">?</span></div>`;
    const head = `<div class="phases-head"><div></div><div style="text-align:left;padding-left:4px">${L('Task')}</div><div class="ghead">${PHASES.map((ph, i) => hd(L(ph), [L('Piano'), L('Codice'), L('Revis.'), L('Prova'), L('Fatta')][i], L(PHASE_HELP[i]))).join('')}${hd(L('Test'), L('Test'), L('I test finali, da soli quando la task è fatta. Si possono saltare: allora la task va diretta all\'unione (l\'arco «senza test»). Se sono rossi, la correzione torna al codice della stessa task (l\'arco ↺, con il numero di giri).'))}${hd(L('Unione'), L('Unione'), L('Le modifiche della task entrano nel ramo indicato sotto il pallino: quello da cui la task è partita, salvo che all\'unione tu ne scelga un altro. Una task nata dal ramo di un\'altra si unisce dopo di lei.'))}${hd('DEV', 'DEV', L('Pubblicazione nell\'ambiente di prova, con il comando che scegli tu per il progetto (clic sul pallino per impostarlo). Parte solo quando premi il pulsante.'))}${hd(L('Produzione'), 'PROD', L('Pubblicazione in produzione: solo dopo un DEV riuscito sullo stesso commit, e solo con il tuo comando esplicito e una conferma.'))}</div><div></div></div>`;
    const lanes = act.map(t => {
      const doneN = t.phase.filter(x => x === 'done').length;
      const col = STCOLOR[ds(t)];
      const tests = lastTests(t);
      const ms = mergeState(p, t);
      // Claude ha finito il turno e ti ha scritto nel terminale: la task è ferma finché non rispondi. Prima la corsia
      // mostrava solo l'ultimo comando (in giallo) e non si capiva che aspettava te: ora lo dice, con l'inizio del messaggio
      // e «Leggi e rispondi» (apre il riepilogo, dove c'è il messaggio intero e la risposta)
      const dAsk = doneAsk(t);
      const waits = (t.st === 'run' && t.waitsYou !== null && t.waitsYou !== undefined && !t.ask && !t.halt) || !!dAsk;
      const waitTxt = waits ? String(dAsk || t.waitsYou).replace(/[`*_#>]+/g, '').replace(/\s+/g, ' ').trim() : '';
      const readBtn = cls => `<button class="btn small ${cls}" data-act="select" data-id="${esc(t.id)}" data-tab="summary"${tipAttr(L('Leggi e rispondi'), byEngine(t, L('Apre il messaggio intero di Claude e il riquadro per rispondergli.')))}>${L('Leggi e rispondi')}</button>`;
      const waitBox = waits ? `<div class="waitbox"><b>❚❚ ${dAsk ? byEngine(t, L('Claude ha finito e ti fa una domanda')) : byEngine(t, L('Claude aspetta la tua risposta'))}</b>${waitTxt ? `<div class="small muted wsay">«${esc(waitTxt.length > 160 ? waitTxt.slice(0, 157) + '…' : waitTxt)}»</div>` : ''}<div class="btnrow">${readBtn('warn')}</div></div>`
        : t.st === 'run' && t.notSent ? `<div class="waitbox"><b>⚠ ${byEngine(t, L('Il tuo messaggio non è arrivato a Claude'))}</b><div class="btnrow"><button class="btn small warn" data-act="taskEnter" data-id="${esc(t.id)}">${L('Invia ora')}</button></div></div>` : '';
      const acts = {
        you: `<button class="btn small warn" data-act="select" data-id="${esc(t.id)}" data-tab="questions"${tipAttr(L('Rispondi'), L('Apre le domande nel pannello a destra.'))}>${L('Rispondi')}</button><button class="btn small" data-act="terminal" data-id="${esc(t.id)}"${tipAttr(L('Terminale'), byEngine(t, L('Apre il terminale di VS Code dove lavora Claude per questa task.')))}>${L('Terminale')}</button>`,
        run: (waits ? readBtn('warn') : '') + `<button class="btn small" data-act="terminal" data-id="${esc(t.id)}"${tipAttr(L('Terminale'), byEngine(t, L('Apre il terminale di VS Code dove lavora Claude per questa task.')))}>${L('Terminale')}</button>${t.sessionId ? `<button class="btn small" data-act="openChat" data-id="${esc(t.id)}"${tipAttr(L('Chat'), L('Continua la stessa conversazione nella chat di Claude Code: lì puoi dettare con il microfono e correggere il testo prima di inviarlo.'))}>${ICON.chat} ${L('Chat')}</button>` : ''}<button class="btn small" data-act="diff" data-id="${esc(t.id)}"${tipAttr(L('Differenze'), L('Le modifiche rispetto al ramo principale, file per file, nella vista confronto di VS Code.'))}>${L('Differenze')}</button>`,
        done: (dAsk ? readBtn('') : '') + (t.altState === 'choose' ? `<button class="btn small primary" data-act="keepAlt" data-id="${esc(t.id)}"${tipAttr(L('Scegli e unisci'), L('Una di {0} proposte per la stessa richiesta: la unisce dopo la conferma e poi ti chiede se scartare le altre.', t.alts.length + 1))}>${L('Scegli…')}</button>` : `${mergeCtas(p, t, ms)}${['none', 'stale'].includes(testStep(p, t)) ? `<button class="btn small ghost" data-act="skipTests" data-id="${esc(t.id)}"${tipAttr(L('Salta i test'), L('Niente test finali per questa task: va diretta all\'unione (l\'arco «senza test» nel Flusso). Puoi rifarli quando vuoi con un clic sul pallino Test.'))}>↷ ${L('Salta i test')}</button>` : ''}${t.record ? `<button class="btn small" data-act="select" data-id="${esc(t.id)}" data-tab="summary"${tipAttr(L('Registro'), L('Il registro di una pagina scritto da Maat, nel pannello a destra.'))}>${L('Registro')}</button>` : ''}`),
        block: `<button class="btn small" data-act="select" data-id="${esc(t.id)}"${tipAttr(L('Perché?'), L('Mostra quale task aspetta.'))}>${L('Perché?')}</button>`,
        stop: t.alive ? `<button class="btn small" data-act="terminal" data-id="${esc(t.id)}"${tipAttr(L('Vedi'), L('Apre il terminale con il motivo.'))}>${L('Vedi')}</button>` : `<button class="btn small" data-act="resume" data-id="${esc(t.id)}"${tipAttr(L('Riprendi'), byEngine(t, L('Riapre Claude in questo worktree e continua la conversazione di prima.')))}>${L('Riprendi')}</button>`,
      }[t.st] || '';
      return (`<div class="lane ${t.id === selTask ? 'sel' : ''}" data-task="${esc(t.id)}">
        <div></div>
        <div class="card" data-task="${esc(t.id)}" style="--tc:${tcolor(t)}">
          <div class="t"><span class="dot s-${ds(t)}" role="img" aria-label="${esc(L(STLABEL[ds(t)] || ''))}"></span>${tchip(t)}<span class="grow">${esc(t.title)}</span><span class="pct"${progTip(t)}>${pctT(t)}</span></div>
          ${pbarT(t, 'sm card-bar')}
          <div class="meta"><span class="mono"${tipAttr(L('Ramo e worktree'), L('La task lavora qui, separata dalle altre.'), t.worktree || L('Il worktree si crea quando la task parte'))}>${ICON.branch} ${esc(t.branch)}</span>${t.delicate ? `<span class="tag delicate"${tipAttr(L('Modifica delicata'), L('Tocca {0}: il piano si ferma sempre per la tua approvazione.', t.delicate))}>${esc(t.delicate)}</span>` : ''}${t.mode === 'free' ? `<span class="tag"${tipAttr('Claude Code', L('Claude Code nativo, senza il piano di Maat: la revisione la lanci tu quando vuoi.'))}>Claude Code</span>` : ''}${t.hasSpec ? `<span class="tag spec"${tipAttr(L('Da una specifica'), L('La task è partita da una specifica completa, in .maat/studio/spec.md.'))}>${L('specifica')}</span>` : ''}${tests}</div>
          <div class="state" style="color:var(--${t.idleMin ? 'red' : t.thinkMin ? 'amber' : col})">${t.idleMin ? L('⚠ Nessuna attività da {0} min', t.idleMin) : (t.doing ? actIcon(t.doing) : '') + esc(waits && !dAsk ? byEngine(t, L('Aspetta la tua risposta: ti ha scritto')) : t.now && t.st === 'run' ? t.now : t.st === 'done' && ms.label ? `${L('Fatta')} · ${ms.label}` : t.state)}${t.live && t.st === 'run' && !t.idleMin ? ` <span class="faint small">· ${agoS(t.live.lastAt)}</span>` : ''}</div>
          ${waitBox}
          ${t.notStarted ? startBox(t, 'task') : t.st === 'run' && t.ask ? askBox(t, true) : t.st === 'run' && t.halt ? haltBox(t, true) : t.live && t.st === 'run' && !t.idleMin && !waitBox ? actTicker(t.live) : ''}
          ${testRunBox(p, t, true)}
          <div class="meta"><span${tipAttr(L('Da quanto è aperta'), new Date(t.created).toLocaleString())}>${ICON.clock} ${ago(t.created)}</span><span>${nFiles(t.files.filter(f => !f.planned).length)}${t.adds || t.dels ? ` · <span class="c-green">+${t.adds}</span> <span class="c-red">−${t.dels}</span>` : ''}</span></div>
        </div>
        ${flowTrack(p, t, doneN)}
        <div class="acts">${acts}</div>
      </div>`);
    }).join('');
    const legend = `<div class="legend"><span><span class="dot s-run"></span> ${byEngine(CUR(), L('Claude sta lavorando'))}</span><span><span class="dot s-you"></span> ${L('Aspetta te')}</span><span><span class="dot s-block"></span> ${L('In attesa di un\'altra task')}</span><span><span class="dot s-done"></span> ${L('Fatta')}</span><span><span class="dot s-stop"></span> ${L('Ferma')}</span><span><i></i> ${L('File in comune')}</span><span><i class="dep"></i> ${L('Deve aspettare')}</span></div>`;
    const afterLanes = after.map(t => mergedLane(p, t)).join('');
    const pub = after.some(t => !t.inProd) ? publishBox(p, g) : '';
    return chips + deployBar(p) + pub + head + `<div class="lanes" id="lanes"><svg class="links" id="links"></svg>${lanes}${afterLanes}</div>` + legend + rest;
  }
  // Il pallino «Unione», dopo «Fatta»: dove finisce la task (il suo ramo base, di solito il ramo principale del progetto) e
  // dopo quali altre (una task nata dal ramo di un'altra, o che deve aspettarla). Verde quando è pronta da unire.
  function mergeTarget(p, t) {
    const base = t.base || p.base || 'main';
    const after = (t.mergeAfterPending || []).filter(s => s.state === 'open').map(s => s.title);
    const from = t.startedFrom ? p.tasks.find(x => x.id === t.startedFrom) : null;
    if (from && from.st !== 'merged' && !after.includes(from.title)) after.unshift(from.title);
    return { base, after };
  }
  // Lo stato dell'unione di una task fatta, per esteso: chi la farà (da sola o tu), perché non è ancora fatta e se conviene
  // aspettare. «Pronta» non è «unita»: il ✓ verde resta solo alla task unita. k: merging (l'unione automatica sta provando),
  // auto (si unirà da sola: conviene aspettare), you (si può unire: tocca a te), hold (non ancora: prima i test), after
  // (aspetta un'altra task), choose (una proposta da scegliere), todo (la task non è fatta). now: ha senso «Unisci ora».
  function mergeState(p, t) {
    if (t.st !== 'done') return { k: 'todo' };
    if (t.altState) return { k: 'choose' }; // da scegliere o superata: autoMerge non la unisce mai (extension.js)
    const { base, after } = mergeTarget(p, t);
    if (after.length) return { k: 'after', label: L('aspetta un\'altra task'), why: L('Si unisce solo dopo {0}: è nata dal suo ramo.', `«${after.join('», «')}»`), advice: L('Conviene aspettare: si sblocca quando quella è unita.') };
    const am = p.autoMerge || {}, has = x => (x || []).includes(t.id);
    const stopDone = (t.stopAt || 'dev') === 'done', on = am.on !== false && !stopDone;
    const manual = am.on === false ? L('L\'unione automatica è spenta (impostazione maatStudio.autoMerge).') : L('La task si ferma a «Fatta»: l\'unione la decidi tu.');
    const k = testStep(p, t);
    if (has(am.merging)) return { k: 'merging', label: L('si sta unendo'), why: L('L\'unione automatica sta provando le modifiche insieme a «{0}».', base), advice: L('Aspetta: dura poco.') };
    // ciclo 4: una corsa di una sola suite (partial) non porta all'unione: servono tutti i test. La fase mirata di una corsa
    // completa sì (dopo i mirati partono tutti)
    const part = k === 'run' && ((p.testLive || {})[t.id] || {}).partial;
    if (part) return { k: 'hold', label: L('una sola suite in corso'), why: L('È in corso una sola suite: non porta all\'unione, servono tutti i test.'), advice: L('Aspetta l\'esito, poi esegui tutti i test.'), now: true };
    if (k === 'run') return on ? { k: 'auto', label: L('si unirà da sola dopo i test'), why: L('I test sono in corso: se passano, si unisce da sola.'), advice: L('Conviene aspettare l\'esito.'), now: true }
      : { k: 'hold', label: L('test in corso, poi la unisci tu'), why: `${L('I test sono in corso.')} ${manual}`, advice: L('Conviene aspettare l\'esito, poi unire.'), now: true };
    // (ciclo 2: senza i test automatici, a correzione finita i test non ripartono e l'unione da sola non arriva)
    const onFix = on && am.tests !== false;
    if (k === 'fixing') return { k: onFix ? 'auto' : 'hold', label: onFix ? L('si unirà da sola dopo la correzione') : L('in correzione'), why: byEngine(t, L('I test erano rossi: Claude sta correggendo, poi si rifanno.')), advice: L('Conviene aspettare.'), now: true };
    if (k === 'fixwait') return { k: 'hold', label: L('test da rifare dopo la correzione'), why: byEngine(t, L('Claude ha finito la correzione, ma i test non sono ancora ripartiti: l\'ultimo esito, rosso, è di prima.')), advice: L('Rifai i test: se passano, la task va avanti.'), runTests: true, red: true };
    if (k === 'ko' || k === 'fixstop') return { k: 'hold', label: L('test rossi, da decidere'), why: L('Il lavoro è finito, ma i test sono rossi e nessuno li sta correggendo: da sola non si unisce. Scegli tu.'), advice: L('Fai correggere a Claude; se il rosso non dipende da questa task, rifai i test o unisci comunque.'), fix: true };
    if (on && has(am.retry)) return { k: 'auto', label: L('si unirà da sola fra poco'), why: L('«{0}» era occupato (un\'altra unione o una pubblicazione): riprova da sola fra poco.', base), advice: L('Conviene aspettare.'), now: true };
    const warned = on && (am.warned || {})[t.id];
    if (warned && has(am.later)) return { k: 'auto', label: L('riprova da sola fra qualche minuto'), why: `${L('Non unita da sola: {0}', warned)} ${L('Riprova da sola fra qualche minuto.')}`, advice: L('Conviene aspettare, o unirla adesso.'), now: true };
    if (warned) return { k: 'you', label: L('non unita da sola: tocca a te'), why: L('Non unita da sola: {0}', warned), advice: L('Leggi il motivo, poi decidi tu.') };
    if (k === 'stale' || k === 'none') {
      const what = k === 'stale' ? L('Il codice è cambiato dopo gli ultimi test.') : L('I test non sono ancora stati eseguiti su questo codice.');
      // su una task già fatta i test non ripartono da soli (partono solo quando diventa fatta): li avvii tu; verdi, se
      // l'unione automatica è accesa, si unisce da sola
      return { k: 'hold', label: L('mancano i test'), why: `${what} ${on ? L('Avviali: se passano, si unisce da sola.') : manual}`, advice: L('Conviene eseguire i test prima di unire.'), runTests: true };
    }
    // verdi, senza test, saltati, o rossi non per colpa della task
    if (!on) return { k: 'you', label: L('pronta: la unisci tu'), why: manual, advice: L('Puoi unirla adesso.') };
    // (ciclo 2) l'unione automatica riprende solo le task in coda (diventate fatte in questa sessione, o dopo un'azione
    // tua): una task già fatta prima dell'apertura di VS Code non parte da sola
    if (Array.isArray(am.pending) && !has(am.pending)) return { k: 'you', label: L('pronta: la unisci tu'), why: L('Era già fatta prima che si aprisse VS Code: l\'unione automatica non la riprende da sola.'), advice: L('Puoi unirla adesso.') };
    return { k: 'auto', label: L('si unirà da sola fra poco'), why: L('Tutto pronto: l\'unione automatica parte fra poco.'), advice: L('Non serve fare niente.'), now: true };
  }
  // la scelta chiara, sotto la task: aspettare (consigliato quando si unirà da sola) o unire adesso, oppure prima i test
  function mergeCtas(p, t, ms) {
    const id = esc(t.id), base = esc(mergeTarget(p, t).base);
    const merge = (cls, label, tip) => `<button class="btn small${cls ? ' ' + cls : ''}" data-act="merge" data-id="${id}"${tipAttr(label, tip)}>${label}</button>`;
    const wait = text => `<span class="mwait small"${tipAttr(text, `${ms.why} ${ms.advice}`)}>◔ ${text}</span>`;
    const runT = cls => `<button class="btn small${cls ? ' ' + cls : ''}" data-act="runTests" data-id="${id}"${tipAttr(L('Esegui i test'), L('Avvia adesso i test finali di questa task.'))}>${ICON.test} ${L('Esegui i test')}</button>`;
    const early = L('Non aspetta: controlla, simula e chiede conferma, e la conferma dice cosa manca.');
    if (ms.k === 'merging') return wait(L('Si sta unendo'));
    if (ms.k === 'after') return merge('', L('Unisci in «{0}»…', base), L('Controlla e simula l\'unione; se è pulita ti chiede conferma e unisce.'));
    if (ms.k === 'auto') return `${wait(L('Aspetta: si unirà da sola (consigliato)'))}${ms.runTests ? runT('') : ''}${merge('', L('Unisci ora…'), early)}`;
    if (ms.k === 'you') return merge('primary', L('Unisci in «{0}»…', base), L('Controlla e simula l\'unione; se è pulita ti chiede conferma e unisce.'));
    if (ms.k === 'hold' && ms.fix) return `${fixTestsBtn(t, t.lastTest).replace('class="btn small fixbtn"', 'class="btn small primary fixbtn"')}${merge('', L('Unisci comunque…'), L('I test di questo codice sono rossi: la conferma lo ricorda prima di unire.'))}`;
    // (ciclo 3) con l'ultimo esito rosso non è «senza test»
    if (ms.k === 'hold' && ms.runTests) return `${runT('primary')}${ms.red ? merge('', L('Unisci comunque…'), L('L\'ultimo esito, rosso, è di prima della correzione: la conferma lo ricorda prima di unire.')) : merge('', L('Unisci senza test…'), early)}`;
    if (ms.k === 'hold') return `${wait(L('Aspetta l\'esito dei test (consigliato)'))}${merge('', L('Unisci ora…'), early)}`;
    return '';
  }
  function mergeNode(p, t, doneN) {
    const { base, after } = mergeTarget(p, t);
    const ms = mergeState(p, t);
    const cls = { after: 'block', merging: 'run', auto: 'wait', you: 'can', hold: 'hold' }[ms.k] || 'todo';
    const icon = { merging: '⟳', auto: '◔', you: '⇥', hold: '…' }[ms.k] || '';
    const tag = { merging: L('si sta unendo'), auto: L('da sola, poi'), you: L('tocca a te'), hold: L('non ancora') }[ms.k];
    const sl = `${L('in «{0}»', esc(base))}${after.length ? `<br>${L('dopo «{0}»', esc(after.join('», «')))}` : tag ? `<br>${tag}` : ''}`;
    const tip = after.length ? L('Le modifiche entrano in «{0}», ma solo dopo che è unita {1}: questa task è nata dal suo ramo, e unita prima porterebbe con sé anche le sue modifiche.', base, `«${after.join('», «')}»`)
      : ms.why ? `${L('Non ancora unita.')} ${ms.why} ${ms.advice}${ms.k === 'you' ? ' ' + L('«Unisci in «{0}»…» controlla, simula e chiede conferma prima di unire.', base) : ''}`
      : L('Quando la task è fatta, le sue modifiche entreranno in «{0}».', base);
    return `<div class="node merge ${cls}"${tipAttr(L('Unione'), tip)}><div class="c">${icon}</div><div class="lbl">${L('Unione')}<br><span class="sl mono">${sl}</span></div></div>`;
  }
  // ---------- Il grafo del Flusso ----------
  // Nove pallini in fila: Piano, Codice, Revisione, Prova, Fatta (le fasi di Maat), poi Test finali, Unione, DEV,
  // Produzione. Due archi sopra la fila: «senza test» (da Fatta direttamente all'Unione, quando i test si saltano) e il
  // giro di correzione (da Test di nuovo a Codice, con il numero di giri). I pallini dopo «Fatta» si premono.
  const G9 = 9, gx = i => ((i + 0.5) * 100 / G9).toFixed(2) + '%';
  // le task unite restano nel Flusso finché non sono in produzione (anche senza un comando di pubblicazione: allora la
  // corsia dice di impostarlo), salvo che tu le abbia nascoste o annullate; dopo 14 giorni si guardano solo fra le unite
  const RECENT_MS = 14 * 86400000;
  function afterMerge(p, merged) {
    const hid = (p.deployed && p.deployed.hidden) || [];
    return merged.filter(t => t.mergedAt && Date.now() - t.mergedAt < RECENT_MS && !t.inProd && !t.reverted && !hid.includes(t.id));
  }
  // I gruppi del Flusso: in lavorazione, unite da pubblicare su DEV, su DEV da mettere in produzione, in produzione
  const FLOWF = [['todo', 'Da completare'], ['work', 'In lavorazione'], ['dev', 'Da pubblicare su DEV'], ['prod', 'Su DEV, per la produzione'], ['live', 'In produzione']];
  function flowGroups(p, act, merged) {
    const after = afterMerge(p, merged);
    return { work: act, dev: after.filter(t => !t.inDev), prod: after.filter(t => t.inDev), live: merged.filter(t => t.inProd && t.mergedAt && Date.now() - t.mergedAt < RECENT_MS && !t.reverted) };
  }
  function flowChips(g, ff) {
    const n = { todo: g.work.length + g.dev.length + g.prod.length, work: g.work.length, dev: g.dev.length, prod: g.prod.length, live: g.live.length };
    const tip = { todo: L('Tutto quello che non è ancora in produzione: le task in lavorazione e quelle unite da pubblicare.'), work: L('Le task non ancora unite.'), dev: L('Unite nel ramo, non ancora pubblicate su DEV.'), prod: L('Pubblicate su DEV: da controllare e poi mettere in produzione.'), live: L('Pubblicate in produzione negli ultimi 14 giorni.') };
    return `<div class="chips flowf">${FLOWF.map(([k, l]) => `<button class="chip btnchip ${ff === k ? 'on' : ''}" data-flowf="${k}"${tipAttr(L(l), tip[k])}>${L(l)} <span class="faint">${n[k]}</span></button>`).join('')}</div>`;
  }
  // Sopra le unite: che cosa manca per pubblicarle, e i pulsanti. Si pubblica il ramo intero, non la singola task.
  function publishBox(p, g) {
    const d = p.deploy || {}, dd = p.deployed || {}, busyD = !!p.deploying || ['dev', 'prod'].some(e => (dd[e] || {}).state === 'running');
    const base = esc(p.base || 'main'), nd = g.dev.length, np = g.prod.length;
    const what = [nd ? L('{0} da pubblicare su DEV', nd) : '', np ? L('{0} su DEV, da mettere in produzione', np) : ''].filter(Boolean).join(' · ');
    const devPart = !d.dev ? `<span class="c-amber">${L('DEV non è impostato: senza il suo comando Maat Studio non può pubblicare.')}</span> <button class="btn small primary" data-act="deploySetup" data-arg="dev"${tipAttr(L('Imposta DEV'), L('Il comando che pubblica il ramo su DEV: riconosciuto dai file del progetto, preparato da Claude o scritto a mano. Parte solo quando lo chiedi tu (o da solo dopo l\'unione, se la task lo prevede).'))}>${L('Imposta DEV…')}</button>`
      : nd ? `<button class="btn small primary" data-act="deploy" data-arg="dev" ${busyD ? 'disabled' : ''}${tipAttr(L('Pubblica su DEV'), L('Esegue il comando di DEV nella cartella principale, sul ramo «{0}»: vanno su DEV tutte le task unite qui ({1}). Ti chiedo conferma prima di partire.', p.base || 'main', nd))}>${L('Pubblica su DEV… ({0})', nd)}</button>` : '';
    const prodPart = !d.prod ? (np || !d.dev ? `<button class="btn small" data-act="deploySetup" data-arg="prod"${tipAttr(L('Imposta la produzione'), L('Il comando per pubblicare in produzione: parte solo dopo un DEV riuscito sullo stesso commit, con la tua conferma.'))}>${L('Imposta produzione…')}</button>` : '')
      : np && !dd.prodBlock ? `<button class="btn small warn" data-act="deploy" data-arg="prod" ${busyD ? 'disabled' : ''}${tipAttr(L('Pubblica in produzione'), L('Solo dopo un DEV riuscito sullo stesso commit; ti chiedo conferma.'))}>${L('Pubblica in produzione… ({0})', np)}</button>`
      : np && dd.prodBlock ? `<span class="c-amber small">${esc(dd.prodBlock)}</span>` : '';
    return `<div class="panel pubbox" style="margin:10px 0"><div class="small"><b>${L('Unite in «{0}»', base)}</b>${what ? ` · ${what}` : ''}</div><div class="faint small" style="margin-top:2px">${L('Si pubblica il ramo intero: DEV e produzione ricevono insieme tutte le task unite.')}</div><div class="btnrow" style="margin-top:8px">${devPart}${prodPart}</div></div>`;
  }
  function gnode(cls, icon, name, sl, tip, act) {
    const a = act ? ` data-act="${act.act}"${act.id ? ` data-id="${esc(act.id)}"` : ''}${act.arg ? ` data-arg="${esc(act.arg)}"` : ''} role="button" tabindex="0"` : '';
    return `<div class="node ${cls}${act ? ' clk' : ''}"${a}${tipAttr(name, tip)}><div class="c">${icon || '&#8203;'}</div><div class="lbl">${name}${sl ? `<br><span class="sl">${sl}</span>` : ''}</div></div>`;
  }
  function phaseNode(t, x, i) {
    return gnode(x, STICON[x], L(PHASES[i]), SHORT[x] ? L(SHORT[x]) : '', (x === 'run' ? (t.now || byEngine(t, L('Clic sulla task per vedere cosa sta facendo Claude.'))) : x === 'you' ? L('C\'è una risposta da dare. È nel pannello a destra.') : x === 'stop' ? L('Il motivo e cosa fare sono nel pannello a destra.') : x === 'block' ? L('Aspetta un\'altra task. Parte da sola.') : L(PHASE_HELP[i])) + (t.phaseTimes && t.phaseTimes[i] ? ` · ${dur(t.phaseTimes[i])}` : ''));
  }
  // Claude Code nativo: niente fasi di Maat, un solo pallino «Lavoro» al posto del codice
  function workNode(t) {
    const x = t.st === 'merged' || t.st === 'done' ? 'done' : ({ run: 'run', you: 'you', stop: 'stop', block: 'block' })[t.st] || 'todo';
    return gnode(x, STICON[x], L('Lavoro'), SHORT[x] ? L(SHORT[x]) : x === 'done' ? L('fatto') : '', L('Claude Code nativo, senza le fasi di Maat: il lavoro è un passo solo. È fatto quando l\'agente finisce il turno senza domande.'));
  }
  // lo stato dei test finali di una task: run, ok, ko, stale, none, skip, todo (la task non è ancora fatta), off (nessun comando)
  function testStep(p, t) {
    if ((p.running || []).includes(t.id)) return 'run';
    const tv = testVerdict(p, t).k;
    if (t.st === 'merged') return tv === 'ok' ? 'ok' : tv === 'ko' ? (testsNotTask(t) ? 'notTask' : 'ko') : 'skip';
    // il giro test → correzione → test lavora da solo: mai il rosso mentre corregge, né quando il guasto non è della task
    const tf = t.testFix;
    if (testsFixing(t)) return 'fixing';
    // giro di correzione finito (task di nuovo fatta) ma i test non sono ancora ripartiti: l'esito rosso è di prima
    if (testsFixWait(t)) return 'fixwait';
    if (testsNotTask(t)) return 'notTask';
    if (tf && tf.n && !tf.ok && tf.stopped && t.testState === 'fresh') return 'fixstop';
    if (t.testSkip) return 'skip';
    if (!tv) return 'off';
    // ancora al lavoro: l'esito rosso è di una corsa di prima, non quello finale (i test finali ripartono a task fatta)
    if (t.st !== 'done') return tv === 'ko' ? 'kowork' : 'todo';
    return tv;
  }
  function testNode(p, t, k) {
    const r = t.lastTest, live = t.st !== 'merged';
    const run = { act: 'runTests', id: t.id }, skip = { act: 'skipTests', id: t.id };
    const cnt = r && typeof r.passed === 'number' ? `${r.passed}${r.failed ? `/${r.passed + r.failed}` : ''}` : '';
    // in ogni suggerimento, per esteso: i test sono finiti? com'è andata? quando?
    const nf = x => (typeof x === 'number' ? x.toLocaleString() : '?');
    const last = !r ? '' : ' ' + (r.ok ? L('Ultima corsa finita: verdi ({0} passati), {1}.', nf(r.passed), ago(r.at)) : r.failed != null ? L('Ultima corsa finita: rossi, {0} falliti su {1}, {2}.', nf(r.failed), nf((r.passed || 0) + r.failed), ago(r.at)) : L('Ultima corsa finita: rossi, {0}.', ago(r.at)));
    switch (k) {
      case 'run': return gnode('run', '●', L('Test'), L('in corso'), L('I test finali stanno girando: l\'esito arriva qui da solo, con una notifica. Non serve fare niente.'));
      case 'ok': return gnode('done', '✓', L('Test'), cnt ? L('verdi · {0}', cnt) : L('verdi'), L('Test finiti e verdi su questo codice.') + last + ' ' + L('Clic per rifarli.'), live ? run : null);
      case 'ko': return gnode('stop', '✕', L('Test'), r && r.failed ? L('{0} falliti', r.failed) : L('rossi'), live ? L('Test finiti: rossi su questo codice.') + last + ' ' + byEngine(t, L('Nel pannello a destra: «Chiedi a Claude di correggere» (torna al codice della stessa task, il giro ↺) oppure unisci comunque. Clic per rifarli.')) : L('Era unita con i test rossi.'), live ? run : null);
      case 'fixwait': return gnode('you', '↻', L('Test'), L('da rifare dopo la correzione'), byEngine(t, L('Claude ha finito il giro {0} di correzione. I test non sono ancora ripartiti: l\'esito rosso è di prima della correzione.', t.testFix.n)) + last + ' ' + L('Clic per rifarli adesso.'), run);
      case 'fixing': { const tf = t.testFix, nm = (tf.names || []).length ? ' ' + L('Falliti: {0}.', tf.names.join(', ')) : ''; return gnode('run', '↻', L('Test'), L('Claude corregge · giro {0}', tf.n), byEngine(t, L('Giro {0} di correzione automatica: Claude corregge i test rossi nella stessa task, poi i test ripartono da soli. Non serve fare niente.', tf.n)) + nm + last); }
      case 'notTask': return gnode('skip', '≠', L('Test'), L('rossi anche su {0}', (t.testVerdict && t.testVerdict.into) || t.base), L('Gli stessi test falliscono anche su {0}, senza questa task (provato con le stesse suite): il guasto non viene da lei. La task prosegue verso l\'unione.', (t.testVerdict && t.testVerdict.into) || t.base) + (live ? ' ' + L('Clic per rifarli.') : ''), live ? run : null);
      case 'fixstop': return gnode('you', '⚠', L('Test'), L('{0} giri, non risolti', t.testFix.n), L('Ancora rossi dopo {0} giri di correzione automatica: qui serve il tuo sguardo (nel pannello a destra, l\'uscita e i test falliti). Clic per rifarli.', t.testFix.n), run);
      case 'kowork': return gnode('you', '○', L('Test'), r && r.failed ? L('{0} falliti prima', r.failed) : L('rossi prima'), byEngine(t, L('L\'ultima corsa era rossa, ma la task è ancora al lavoro: i test finali ripartono da soli quando è fatta. Se Claude ti ha chiesto qualcosa, la domanda è nella task.')), run);
      case 'stale': return gnode('you', '↻', L('Test'), L('da rifare'), L('Il codice è cambiato dopo l\'ultima esecuzione. Clic per rifarli adesso.'), run);
      case 'none': return gnode('you', '○', L('Test'), L('da fare'), L('I test finali non sono ancora stati eseguiti su questo codice. Clic per eseguirli; per andare diretto all\'unione c\'è «Salta i test» accanto alla task.'), run);
      case 'skip': return gnode('skip', '↷', L('Test'), L('saltati'), live ? L('Hai scelto di saltare i test finali: la task va diretta all\'unione (l\'arco «senza test»). Clic per eseguirli comunque.') : L('Unita senza test finali verdi.'), live ? run : null);
      case 'off': return gnode('skip off', '–', L('Test'), L('nessun comando'), L('Il progetto non ha un comando dei test: questo passo si salta. Clic per impostarlo e avere i test finali qui.'), { act: 'setTestCommand' });
      default: return gnode('todo', '', L('Test'), '', L('Quando la task è fatta, i test finali partono da soli. Clic per saltarli: la task andrà diretta all\'unione (lo puoi ripensare con un altro clic).'), live && t.worktree ? skip : null);
    }
  }
  function deployNode(p, t, env) {
    const cmd = (p.deploy || {})[env], name = env === 'prod' ? L('Produzione') : 'DEV';
    const live = (p.deploying && p.deploying.env === env) || ((p.deployed || {})[env] || {}).state === 'running';
    const isIn = env === 'prod' ? t.inProd : t.inDev;
    if (!cmd) return gnode('todo off', '', name, L('non impostato'), env === 'prod' ? L('Nessun comando per la produzione. Clic per impostarlo: gira nella cartella principale e parte solo dopo un DEV riuscito, con la tua conferma.') : L('Nessun comando per DEV. Clic per impostarlo (per esempio uno script di rilascio): poi le task unite restano qui fino alla produzione.'), { act: 'deploySetup', arg: env });
    if (t.st !== 'merged') return gnode('todo', '', name, '', env === 'prod' ? L('Dopo DEV, solo con il tuo comando e una conferma.') : L('Dopo l\'unione: pubblichi su DEV con un clic, quando vuoi.'));
    const dd = p.deployed || {}, x = dd[env] || {}, redev = (p.deploy || {}).dev ? { act: 'deploy', arg: 'dev' } : null;
    if (isIn && env === 'dev' && x.dirty) return gnode('stop', '⚠', name, L('con file non in un commit'), L('Su DEV c\'è questa task, ma pubblicata con {0} file modificati non in un commit: il codice su DEV non è solo quello del commit. Per la produzione ripubblica su DEV da una cartella pulita.', x.dirty) + (redev ? ' ' + L('Clic per pubblicare su DEV.') : ''), redev);
    if (isIn) return gnode('done', '✓', name, x.checked === false ? L('pubblicata, registrazione precedente') : L('pubblicata'), L('Il commit pubblicato contiene questa task.') + (x.checked === false ? ' ' + L('Registrata da una versione precedente di Maat Studio, senza i controlli di adesso.') : ''));
    if (live) return gnode('run', '●', name, L('in corso'), L('La pubblicazione sta girando: l\'uscita è nella barra in alto.'));
    // su DEV, ma con una registrazione che non vale (versione precedente, o incompleta): storia, non porta alla produzione
    if (env === 'dev' && t.inDevOld) return x.legacy
      ? gnode('stop', '⚠', name, L('registrazione precedente'), L('Su DEV risulta pubblicata da una versione precedente di Maat Studio, senza i controlli di adesso: non vale per la produzione. Clic per ripubblicarla su DEV.'), redev)
      : gnode('stop', '⚠', name, L('registrazione incompleta'), L('La registrazione della pubblicazione su DEV è incompleta o danneggiata: non vale per la produzione. Clic per ripubblicarla su DEV.'), redev);
    if (env === 'prod' && !t.inDev) return gnode('todo', '', name, L('dopo DEV'), L('Prima va pubblicata e controllata su DEV.'));
    // la produzione non partirebbe (lib/deploy.js prodCheck, calcolato nel modello): il motivo, e DEV se è DEV che manca
    if (env === 'prod' && dd.prodBlock) return gnode('todo', '', name, dd.prodFix === 'dev' ? L('prima di nuovo DEV') : dd.prodFix === 'commit' ? L('file non in un commit') : dd.prodFix === 'wait' ? L('DEV in corso') : L('bloccata'), dd.prodBlock + (dd.prodFix === 'dev' && redev ? ' ' + L('Clic per pubblicare su DEV.') : ''), dd.prodFix === 'dev' ? redev : null);
    const last = dd[env];
    const failed = last && !last.ok && t.mergedAt && last.at > t.mergedAt;
    const doubt = failed && (last.state === 'uncertain' || last.state === 'interrupted');
    return gnode(failed ? 'stop' : 'ready', failed ? (doubt ? '⚠' : '✕') : '⇥', name, failed ? (doubt ? (last.state === 'interrupted' ? L('interrotta') : L('incerta')) : L('non riuscita')) : L('pronta'), (failed ? (doubt ? L('L\'ultima pubblicazione ha un esito sconosciuto: non la conto. ') : L('L\'ultima pubblicazione non è riuscita (codice {0}). ', last.code)) : '') + (env === 'prod' ? L('Clic per pubblicare in produzione: ti chiedo conferma prima di partire.') : L('Clic per pubblicare su DEV: ti chiedo conferma prima di partire.')), { act: 'deploy', arg: env });
  }
  function flowTrack(p, t, doneN) {
    const free = t.mode === 'free', merged = t.st === 'merged';
    const k = testStep(p, t);
    const phases = free ? ['<div></div>', workNode(t), '<div></div>', '<div></div>', '<div></div>'].join('') : t.phase.map((x, i) => phaseNode(t, merged ? 'done' : x, i)).join('');
    const md = merged ? gnode('done', '✓', L('Unione'), L('in «{0}»', esc(t.mergedInto || t.base || p.base)), L('Unita in «{0}» {1}.', t.mergedInto || t.base || p.base, ago(t.mergedAt))) : mergeNode(p, t, doneN);
    // fin dove arriva la linea verde: fasi fatte, poi test, unione, DEV, produzione
    const fatta = merged || t.st === 'done' || (free && t.st === 'done');
    let reach = free ? (fatta ? 4 : t.st === 'merged' ? 4 : 1) : Math.min(doneN, 5) - 1;
    if (fatta) reach = 4;
    if (fatta && (k === 'ok' || k === 'notTask' || (k === 'skip' && merged))) reach = 5;
    if (merged) reach = 6;
    if (merged && t.inDev) reach = 7;
    if (merged && t.inProd) reach = 8;
    const start = free ? 1 : 0;
    const fill = reach > start ? `<div class="fill" style="left:${gx(start)};width:${((reach - start) * 100 / G9).toFixed(2)}%"></div>` : '';
    // archi: «senza test» (Fatta → Unione) quando i test si saltano o non ci sono; il giro di correzione (Test → Codice)
    const bypass = k === 'skip' || k === 'off';
    const loops = t.fixRounds || 0;
    const svg = `<svg class="garcs" viewBox="0 0 900 100" preserveAspectRatio="none" aria-hidden="true">
      <path class="arc bypass${bypass ? ' on' : ''}" d="M450,36 C480,14 620,14 650,36" vector-effect="non-scaling-stroke"/>
      <path class="arc loop${loops ? ' on' : ''}" d="M550,34 C530,0 170,0 150,34" vector-effect="non-scaling-stroke"/></svg>`;
    const tags = `${bypass ? `<span class="gtag bypass on" style="left:${gx(5)}"${tipAttr(L('Senza test'), L('La via diretta dall\'ultima fase all\'unione, quando i test finali si saltano.'))}>${L('senza test')}</span>` : ''}${loops ? `<span class="gtag loop on" style="left:${gx(3)}"${tipAttr(L('Giri di correzione'), L('Test rossi → correzione nella stessa task → di nuovo i test: {0}.', plural(loops, L('giro'), L('giri'))))}>↺ ×${loops}</span>` : ''}`;
    return `<div class="track g${free ? ' free' : ''}">${svg}${tags}${fill}${phases}${testNode(p, t, k)}${md}${deployNode(p, t, 'dev')}${deployNode(p, t, 'prod')}</div>`;
  }
  // una task unita che aspetta DEV o la produzione: la sua corsia, con i pulsanti della pubblicazione
  function mergedLane(p, t) {
    const d = p.deploy || {}, dd = p.deployed || {}, busyD = !!p.deploying || ['dev', 'prod'].some(e => (dd[e] || {}).state === 'running');
    const devBtn = again => `<button class="btn small primary" data-act="deploy" data-arg="dev" ${busyD ? 'disabled' : ''}${tipAttr(again ? L('Ripubblica su DEV') : L('Pubblica su DEV'), L('Esegue il comando di DEV nella cartella principale, dopo la tua conferma.'))}>${again ? L('Ripubblica su DEV…') : L('Pubblica su DEV…')}</button>`;
    // la produzione bloccata (le regole del comando, lib/deploy.js): niente pulsante che poi direbbe di no
    const blocked = t.inDev && d.prod && dd.prodBlock;
    const setDev = `<button class="btn small" data-act="deploySetup" data-arg="dev"${tipAttr(L('Imposta DEV'), L('Senza il comando di DEV Maat Studio non può pubblicare: impostalo una volta per il progetto.'))}>${L('Imposta DEV…')}</button>`;
    const btn = t.inProd ? '' : !t.inDev && !d.dev ? setDev : !t.inDev && d.dev ? devBtn(t.inDevOld)
      : blocked ? (dd.prodFix === 'dev' && d.dev ? devBtn(true) : '')
      : t.inDev && d.prod ? `<button class="btn small warn" data-act="deploy" data-arg="prod" ${busyD ? 'disabled' : ''}${tipAttr(L('Pubblica in produzione'), L('Solo dopo un DEV riuscito sullo stesso commit; ti chiedo conferma.'))}>${L('Pubblica in produzione…')}</button>`
      : t.inDev && !d.prod ? `<button class="btn small" data-act="deploySetup" data-arg="prod"${tipAttr(L('Imposta la produzione'), L('Il comando per pubblicare in produzione.'))}>${L('Imposta produzione…')}</button>` : '';
    const state = t.inProd ? L('In produzione.') : !t.inDev && !d.dev ? L('Unita in «{0}»: da pubblicare su DEV (comando di DEV non impostato).', t.mergedInto || t.base || p.base) : t.inDevOld ? ((dd.dev || {}).legacy ? L('Unita; su DEV con una versione precedente di Maat Studio: ripubblicala su DEV prima della produzione.') : L('Unita; la registrazione su DEV è incompleta: ripubblicala su DEV prima della produzione.'))
      : blocked ? L('Unita e su DEV, ma la produzione adesso non parte: {0}', dd.prodBlock)
      : t.inDev ? L('Unita e su DEV: controllala, poi pubblicala in produzione.') : L('Unita in «{0}»: pronta per DEV.', t.mergedInto || t.base || p.base);
    return `<div class="lane after" data-task="${esc(t.id)}">
        <div></div>
        <div class="card" data-task="${esc(t.id)}" style="--tc:${tcolor(t)}">
          <div class="t"><span class="dot s-merged" role="img" aria-label="${esc(L('Unita'))}"></span><span class="grow">${esc(t.title)}</span></div>
          <div class="meta"><span class="mono">${ICON.branch} ${esc(t.mergedInto || t.base || p.base)}</span><span>${ago(t.mergedAt)}</span></div>
          <div class="state" style="color:var(--green)">${esc(state)}</div>
        </div>
        ${flowTrack(p, t, 5)}
        <div class="acts">${btn}${t.inProd ? '' : `<button class="btn small ghost" data-act="deployHide" data-id="${esc(t.id)}"${tipAttr(L('Togli dal Flusso'), L('Non la mostro più qui (resta fra le unite). Non cambia niente in git né nelle pubblicazioni.'))}>${L('Nascondi')}</button>`}</div>
      </div>`;
  }
  // la barra delle pubblicazioni: l'ultima su DEV e in produzione, e l'uscita dal vivo mentre una gira
  function deployBar(p) {
    const d = p.deploy || {}, dd = p.deployed || {}, run = p.deploying;
    if (!d.dev && !d.prod && !run) return '';
    const one = (env, name) => {
      const x = dd[env];
      const warn = x && (x.state === 'uncertain' || x.state === 'interrupted');
      const what = !x ? '' : x.state === 'interrupted' ? L('interrotta: esito sconosciuto') : x.state === 'uncertain' ? (x.timedOut ? L('fermata dopo un\'ora: esito incerto') : L('esito incerto: la cartella è cambiata mentre girava')) : !x.ok ? L('codice {0}', x.code) : x.dirty ? L('con {0} file non in un commit', x.dirty) : x.checked === false ? (env === 'dev' ? L('registrata senza i controlli di adesso: per la produzione ripubblica su DEV') : L('registrata da una versione precedente, senza i controlli di adesso')) : '';
      const tip = x && x.ok ? tipAttr(L('Comando terminato senza errori'), L('Il comando è terminato con codice 0 su questo commit, con la cartella rimasta com\'era. Maat Studio non può verificare che il server giri davvero questa versione: controllalo.')) : '';
      const st = !d[env] ? `<button class="btn small" data-act="deploySetup" data-arg="${env}"${tipAttr(L('Imposta la pubblicazione'), L('Il comando, riconosciuto dai file del progetto, preparato da Claude o scritto a mano.'))}>${L('non impostato · Imposta…')}</button>` : run && run.env === env ? `<span class="c-blue">${actIcon('run')}${L('in corso da {0}', ago(run.at))}</span>` : x && x.state === 'running' ? `<span class="c-blue">${actIcon('run')}${L('in corso in un\'altra finestra, da {0}', ago(x.at))}</span>` : !x ? `<span class="faint">${L('mai pubblicato')}</span>` : `<span class="${x.ok ? 'c-green' : warn ? 'c-amber' : 'c-red'}"${tip}>${x.ok ? '✓' : warn ? '⚠' : '✕'} <span class="mono">${esc(x.commit.slice(0, 8))}</span>${x.branch ? ` · ${esc(x.branch)}` : ''} · ${ago(x.at)}${what ? ` · ${what}` : ''}</span>`;
      const u = (p.deployUrl || {})[env];
      return `<span class="dpart"><b>${name}</b> ${st}${u ? ` <button class="btn small ghost" data-act="openDeployUrl" data-arg="${env}"${tipAttr(L('Apri {0}', name), u)}>↗</button>` : ''}${d[env] ? ` <button class="btn small ghost" data-act="deploySetup" data-arg="${env}"${tipAttr(L('Comando'), d[env])}>⚙</button>` : ''}</span>`;
    };
    const tail = run && run.tail ? `<pre class="ttail">${esc(String(run.tail).split(/\r?\n/).slice(-8).join('\n'))}</pre>` : '';
    return `<div class="deploybar small">${one('dev', 'DEV')}${one('prod', L('Produzione'))}${tail}</div>`;
  }
  // Prova insieme: le pronte unite in una cartella temporanea e i test lì; l'esito vale per questo codice.
  function togetherBox(p) {
    const c = p.combined || {}, l = c.last, busyT = (p.running || []).includes('insieme');
    if ((c.ready || 0) < 2 && !l) return '';
    const res = !l ? `<span class="faint">${L('Non ancora provate insieme.')}</span>`
      : c.state === 'stale' ? `<span class="c-amber">⚠ ${L('Da rifare: da allora il codice è cambiato (era {0}, {1}).', l.ok ? L('verde') : l.stoppedAt ? L('in conflitto') : L('rosso'), ago(l.at))}</span>`
      : l.stoppedAt ? `<span class="c-red">✕ ${L('Conflitto unendo «{0}»: {1}', esc(l.stoppedAt.title), `<span class="mono">${(l.conflicts || []).map(esc).join(', ')}</span>`)}</span>`
      : `<span class="${l.ok ? 'c-green' : 'c-red'}">${l.ok ? '✓ ' + L('Insieme i test sono verdi') : '✕ ' + L('Insieme i test sono rossi')}</span> <span class="muted small">· ${L('{0} task', l.titles.length)} · ${ago(l.at)}${l.passed != null ? ` · ${plural(l.passed, L('passato'), L('passati'))}` : ''}${l.failed ? ` · ${plural(l.failed, L('fallito'), L('falliti'))}` : ''}</span>${fixCombinedBtn(l)}${!l.ok && l.tail ? `<details><summary class="small">${L('Ultime righe dell\'uscita')}</summary><pre>${esc(l.tail)}</pre></details>` : ''}`;
    const per = l && (l.suites || []).length > 1 && !l.stoppedAt ? `<div class="small" style="margin-top:4px">${l.suites.map(x => `<span class="${x.ok ? 'c-green' : 'c-red'}">${x.ok ? '✓' : '✕'} ${esc(x.name)}</span>`).join(' · ')}</div>` : '';
    const btn = (c.ready || 0) >= 2 ? `<button class="btn small" data-act="combineTest" ${busyT ? 'disabled' : ''}${tipAttr(L('Prova insieme'), L('Unisce le {0} task pronte, nell\'ordine qui sopra, in una cartella temporanea ed esegue lì «{1}». Trova i problemi che nascono solo dall\'unione, anche senza conflitti. Non tocca il ramo principale né le task.', c.ready, p.testCommand || L('il comando dei test')))}>${busyT ? '<span class="spin"></span> ' + L('Provo insieme…') : `⚗ ${L('Prova insieme ({0})', c.ready)}`}</button>` : '';
    return `<div class="panel" style="margin-top:14px"><h2 class="hx">${L('Insieme')}</h2><div class="small">${res}${per}</div>${btn ? `<div class="btnrow" style="margin-top:8px">${btn}</div>` : ''}</div>`;
  }
  // il ciclo test → correzione → test: quanti giri, e che cosa è fallito nell'ultimo
  function testFixTag(t) {
    const f = t.testFix;
    if (!f || !f.n) return '';
    const names = f.names && f.names.length ? ' ' + L('Falliti: {0}.', f.names.join(', ')) : '';
    if (f.ok) return ` <span class="tag ok"${tipAttr(L('Correzione automatica dei test'), L('Verdi dopo {0} giri fra correzione e test.', f.n))}>↻ ${f.n}</span>`;
    if (f.stopped === 'same') return ` <span class="tag warn"${tipAttr(L('Correzione automatica fermata'), byEngine(t, L('Claude non ha cambiato il codice dall\'ultimo giro, ma questi test falliscono solo con la task: non si unisce da sola. Guarda tu.')) + names)}>↻ ${f.n} ■</span>`;
    if (f.stopped) return ` <span class="tag warn"${tipAttr(L('Correzione automatica fermata'), L('Ancora rossi dopo {0} giri: guarda tu.', f.n) + names)}>↻ ${f.n} ■</span>`;
    return ` <span class="tag warn"${tipAttr(L('Correzione automatica dei test'), byEngine(t, L('Giro {0}: Claude corregge i test rossi, poi ripartono da soli.', f.n)) + names)}>↻ ${f.n}</span>`;
  }
  function lastTests(t) { return lastTests0(t) + testFixTag(t); }
  function lastTests0(t) {
    const r = ('lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0]);
    // più suite, non tutte eseguite su questo codice: si vede quante mancano
    const req = (t.suites || []).filter(x => x.enabled && !x.onDemand);
    if (r && req.length > 1 && t.testState === 'none') { const miss = req.filter(x => x.state !== 'fresh').map(x => x.name); return `<span class="tag warn"${tipAttr(L('Test incompleti'), L('Suite non ancora eseguite su questo codice: {0}.', miss.join(', ')))}>${ICON.test} ${L('{0}/{1} suite', req.length - miss.length, req.length)}</span>`; }
    if (r && t.testState === 'stale') return `<span class="tag warn"${tipAttr(L('Test da rifare'), L('Il codice è cambiato dopo l\'ultima esecuzione ({0}, {1}): quell\'esito non vale più.', r.ok ? L('verdi') : L('rossi'), ago(r.at)))}>${ICON.test} ${L('da rifare')}</span>`;
    const soft = r && !r.ok && (testsFixing(t) || testsFixWait(t) || testsNotTask(t) || (t.st !== 'done' && t.st !== 'merged'));
    if (r) return `<span class="tag ${r.ok ? 'ok' : soft ? '' : 'ko'}"${tipAttr(r.ok ? L('Test verdi') : L('Test rossi'), `${r.command} · ${ago(r.at)} · ${Math.round(r.ms / 1000)} s${r.passed != null ? ` · ${plural(r.passed, L('passato'), L('passati'))}` : ''}${r.failed ? ` · ${plural(r.failed, L('fallito'), L('falliti'))}` : ''}`)}>${ICON.test} ${r.ok ? L('verdi') : L('rossi')}</span>`;
    if (t.tests && (t.tests.passed != null || t.tests.failed != null)) return `<span class="tag ${t.tests.failed ? 'ko' : 'ok'}"${tipAttr(byEngine(t, L('Test riportati da Claude')), `${L('{0} passati, {1} falliti', t.tests.passed ?? '?', t.tests.failed ?? 0)}${t.tests.note ? ` · ${t.tests.note}` : ''}`)}>${ICON.test} ${t.tests.passed ?? '?'}/${(t.tests.passed || 0) + (t.tests.failed || 0)}</span>`;
    return '';
  }
  function mergedList(merged) {
    if (!merged.length) return '';
    return `<details class="merged"><summary>${plural(merged.length, L('task già unita'), L('task già unite'))}</summary>${merged.map(t => `<div class="row"><span class="dot s-merged"></span><span class="grow">${esc(t.title)}</span><span class="muted small">${ago(t.mergedAt)}</span><button class="btn small" data-act="remove" data-id="${esc(t.id)}"${tipAttr(L('Togli'), L('Rimuove il worktree e il ramo, già uniti.'))}>${L('Togli worktree')}</button></div>`).join('')}</details>`;
  }
  function drawLinks() {
    const box = document.getElementById('lanes'), svg = document.getElementById('links'), p = proj();
    if (!svg || !p || view !== 'flow') return;
    const top = box.getBoundingClientRect().top;
    const card = id => box.querySelector(`.lane[data-task="${(typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&')}"] .card`);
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
      const ov = l.kind === 'overlap', pr = ov ? pairFor(p, l.a, l.b) : null, bad = !!pr && pr.state === 'conflict';
      const col = bad ? 'var(--red)' : ov ? 'var(--orange)' : 'var(--violet)';
      paths += `<path d="M${W} ${y1} H${xx} V${y2} H${W}" stroke="${col}" ${ov ? 'stroke-dasharray="5 4"' : ''}/>`;
      if (!ov) paths += `<path d="M${W - 6} ${y2 - 4} L${W} ${y2} L${W - 6} ${y2 + 4}" stroke="${col}"/>`;
      const b = document.createElement('div');
      b.className = 'link-badge ' + (ov ? 'overlap' : 'dep') + (bad ? ' conflict' : '');
      const full = ov ? (l.planned ? (l.files.length > 1 ? L('{0} file previsti in comune', l.files.length) : L('{0} file previsto in comune', l.files.length)) : L('{0} file in comune', l.files.length)) : L('aspetta');
      b.textContent = ov ? `${bad ? '✕' : l.planned ? '○' : '⚠'} ${l.files.length}` : '❙❙';
      b.dataset.tip = ov
        ? `<b>${esc(full)}</b>${l.planned ? L('«{0}» e «{1}» prevedono di toccare {2}.', esc(title(l.a)), esc(title(l.b)), l.files.map(f => `<span class=mono>${esc(f)}</span>`).join(', ')) : L('«{0}» e «{1}» toccano {2}.', esc(title(l.a)), esc(title(l.b)), l.files.map(f => `<span class=mono>${esc(f)}</span>`).join(', '))}<span class=k>${l.planned ? L('Per ora è solo un avviso: almeno una delle due non ha ancora cambiato il file.') : pr && pr.state !== 'pending' ? esc(pairLine(p, pr)) : L('Si possono unire, ma la seconda potrebbe avere conflitti. Ordine e simulazione nella vista Unioni.')}</span>`
        : `<b>${L('Deve aspettare')}</b>${L('«{0}» parte da sola quando «{1}» è unita.', esc(title(l.b)), esc(title(l.a)))}`;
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
    const chooseNote = toChoose.length ? `<div class="info" style="margin-bottom:12px">${L('Fuori dall\'ordine, finché non ne scegli una: {0}.', toChoose.map(t => `<a class="tlink" data-task="${esc(t.id)}">${esc(t.title)}</a> (${L('{0} proposte', t.alts.length + 1)})`).join(', '))}</div>` : '';
    const list = ordered.length ? ordered.map((t, i) => {
      const s = p.sim[t.id] || { kind: 'none', text: '' };
      // Con chi si scontra: le task che vengono prima nell'ordine e toccano gli stessi file.
      const rivals = s.kind === 'ko' && s.files ? ordered.slice(0, i).filter(o => o.files.some(f => !f.planned && s.files.includes(f.file))) : [];
      const cls = { ok: 'ok', ko: 'ko', wait: 'wait', none: '', err: 'ko' }[s.kind];
      const icon = { ok: '✓', ko: '⚠', wait: '❙❙', none: '●', err: '✕' }[s.kind];
      const mt = mergeTests(p, t);
      return `<li><b>${esc(t.title)}</b> <span class="muted small">· ${esc(L(STLABEL[ds(t)]))} · ${pctT(t)}</span>${testRunBox(p, t, true) || mt.html}<div class="res ${cls}">${icon} ${esc(s.text)}${s.files ? `: <span class="mono">${s.files.map(esc).join(', ')}</span>` : ''}${rivals.length ? `<div class="small" style="margin-top:3px">${byEngine(t, L('con {0}, che va unita prima. Dopo quell\'unione, Claude può portare dentro le modifiche e risolvere.', rivals.map(o => `<a class="tlink" data-task="${esc(o.id)}">«${esc(o.title)}»</a>`).join(', ')))}</div>` : ''}</div>
        ${t.st === 'done' && s.kind === 'ok' ? mergeBtn(t, mt) : ''}
        ${s.kind === 'ko' ? `<button class="btn small" style="margin-top:7px" data-act="askResolve" data-id="${esc(t.id)}"${tipAttr(byEngine(t, L('Chiedi a Claude')), L('Scrive nel terminale della task di portare dentro il ramo principale, risolvere i conflitti e rifare i test.'))}>${byEngine(t, L('Chiedi a Claude di risolvere'))}</button>` : ''}</li>`;
    }).join('') : `<li style="list-style:none;padding-left:10px;color:var(--muted)">${L('Nessuna task da unire.')}</li>`;
    // «Unisci tutte le pronte» salta quelle con i test rossi su questo codice (extension.js mergeAll): il numero è lo stesso
    // e salta le correttive che aspettano una task d'origine non unita prima nella stessa sequenza (model.skipWaiting)
    const ahead = new Set();
    const readyN = ordered.filter(t => t.st === 'done' && (p.sim[t.id] || {}).kind === 'ok' && mergeTests(p, t).k !== 'ko').filter(t => {
      if ((t.mergeAfterPending || []).some(s => !(s.state === 'open' && ahead.has(s.id)))) return false;
      ahead.add(t.id); return true;
    }).length;
    return `${chooseNote}<div class="merge-wrap"><div class="panel"><h2 class="hx">${L('Rami delle task e ramo principale')}</h2><svg id="mgraph" style="width:100%;height:auto">${mergeGraph(p, ordered)}</svg></div>
      <div><div class="panel"><h2 class="hx">${L('Ordine di unione consigliato')}</h2><ol class="order">${list}</ol>
        <div class="btnrow" style="margin-top:6px">${readyN > 1 ? `<button class="btn small primary" data-act="mergeAll"${tipAttr(L('Unisci tutte le pronte'), L('In ordine, una per volta, con conferma. Salta quelle con i test rossi e si ferma al primo problema.'))}>${ICON.merge} ${L('Unisci tutte le pronte ({0})', readyN)}</button>` : ''}<button class="btn small" data-act="simulate"${tipAttr(L('Simula di nuovo'), L('Rifà la simulazione sul ramo principale com\'è adesso. Non cambia nulla.'))}>↻ ${L('Simula di nuovo')}</button></div>${p.mergingElsewhere ? `<div class="small c-amber" style="margin-top:6px">${ICON.clock} ${L('Un\'altra finestra di VS Code sta unendo una task in questo progetto: le unioni da qui aspettano che finisca.')}</div>` : ''}</div>
        ${conflictsPanel(p, true)}
        ${togetherBox(p)}
        <div class="info" style="margin-top:14px;color:var(--muted)">${L('La simulazione usa {0} sulle modifiche di ogni task, anche quelle non ancora in un commit: calcola il risultato senza toccare né i rami né le cartelle. L\'unione vera avviene solo quando premi {1} e confermi.', '<span class="mono">git merge-tree</span>', `<b style="color:var(--text)">${L('Unisci')}</b>`)}</div></div></div>`;
  }
  // L'esito dei test accanto all'esito della simulazione: «Unione pulita» dice solo che git non vede conflitti. Come la
  // conferma dell'unione (extension.js doMerge): rossi su questo codice = attenzione; da rifare o mai eseguiti = prima i test.
  function mergeTests(p, t) {
    const has = (p.testSuites || []).some(x => x.enabled && !x.onDemand) || !!p.testCommand;
    const r = t.lastTest;
    const k = r && t.testState === 'fresh' ? (r.ok ? 'ok' : 'ko') : r && t.testState === 'stale' ? 'stale' : has ? 'none' : '';
    if (!k) return { k, html: '' };
    const txt = { ok: L('Test verdi su questo codice'), ko: L('Test rossi su questo codice'), stale: L('Test da rifare: il codice è cambiato dopo l\'ultima esecuzione'), none: L('Test non ancora eseguiti su questo codice') }[k];
    const ic = { ok: '✓', ko: '✕', stale: '↻', none: '○' }[k];
    return { k, html: `<div class="mtest ${k}" data-mtest="${k}">${ic} ${txt}${r && k !== 'none' ? ` <span class="faint">· ${ago(r.at)}</span>` : ''}</div>` };
  }
  function mergeBtn(t, mt) {
    if (mt.k === 'ko') return `<div class="btnrow" style="margin-top:7px">${fixTestsBtn(t, t.lastTest)}<button class="btn small" data-act="merge" data-id="${esc(t.id)}"${tipAttr(L('Unisci comunque'), L('I test di questo codice sono rossi: la conferma lo ricorda prima di unire.'))}>${L('Unisci comunque…')}</button></div>`;
    if (mt.k === 'stale' || mt.k === 'none') return `<div class="btnrow" style="margin-top:7px"><button class="btn small primary" data-act="runTests" data-id="${esc(t.id)}">${ICON.test} ${L('Esegui i test')}</button><button class="btn small" data-act="merge" data-id="${esc(t.id)}"${tipAttr(L('Unisci'), L('La conferma propone di eseguire prima i test.'))}>${L('Unisci…')}</button></div>`;
    return `<button class="btn small primary" style="margin-top:7px" data-act="merge" data-id="${esc(t.id)}">${L('Unisci…')}</button>`;
  }
  function mergeGraph(p, ordered) {
    if (!ordered.length) return '';
    const COLORS = ['#3fb950', '#4c9aff', '#f0883e', '#e3a008', '#b083f0', '#39c5cf'];
    const n = ordered.length, Y = 60 + n * 52, W = 740;
    let s = `<line x1="30" y1="${Y}" x2="${W}" y2="${Y}" stroke="#9aa0a6" stroke-width="3"/><text x="30" y="${Y + 26}" style="fill:var(--muted)" font-size="15">${esc(p.base)}</text>`;
    const C = (x1, y1, x2, y2, c, dash) => `<path d="M${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}" stroke="${c}" stroke-width="2.5" fill="none" ${dash ? 'stroke-dasharray="6 5"' : ''}/>`;
    ordered.forEach((t, i) => {
      const c = COLORS[i % COLORS.length], y = 50 + i * 52, x0 = 60 + i * 30, x1 = 430 + i * 290 / Math.max(1, n);
      const sim = p.sim[t.id] || {};
      s += C(x0, Y, x0 + 40, y, c) + `<line x1="${x0 + 40}" y1="${y}" x2="${x1 - 40}" y2="${y}" stroke="${c}" stroke-width="2.5"/>`;
      s += `<circle cx="${x0}" cy="${Y}" r="5" style="fill:var(--bg)" stroke="#9aa0a6" stroke-width="2"/><text x="${x0 + 48}" y="${y - 9}" style="fill:var(--text)" font-size="16">${esc(t.title)}</text>`;
      if (sim.kind === 'ok' || sim.kind === 'ko') {
        s += C(x1 - 40, y, x1, Y, c, true) + `<circle cx="${x1}" cy="${Y}" r="8" fill="${sim.kind === 'ok' ? '#3fb950' : '#f0883e'}" stroke="#1e1f22" stroke-width="2"/><text x="${x1}" y="${Y + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#0b1220">${sim.kind === 'ok' ? '✓' : '!'}</text>`;
      }
    });
    s += `<text x="${W - 300}" y="${Y + 26}" style="fill:var(--muted)" font-size="14">${L('unioni simulate, nell\'ordine consigliato →')}</text>`;
    return s.replace(/^/, `<g data-vb="20 20 ${W} ${Y + 40}"></g>`);
  }

  // ---------- Anteprime ----------
  function prevView(p) {
    const list = p.tasks.filter(t => t.st !== 'merged' && t.worktree);
    if (!list.length) return `<div class="empty">${L('Nessuna task attiva.')}</div>`;
    return `<div class="prev-grid">${list.map(t => t.preview ? `
      <div class="browser"><div class="bar"><span class="dot s-${t.st}"></span><span class="url mono">${esc(t.preview)}</span>
        <button class="btn small" data-act="previewInside" data-id="${esc(t.id)}"${tipAttr(L('Apri qui'), L('Apre l\'anteprima in una scheda di VS Code.'))}>${L('Apri qui')}</button>
        <button class="btn small" data-act="previewOutside" data-id="${esc(t.id)}"${tipAttr(L('Browser'), L('Apre l\'indirizzo nel browser predefinito.'))}>${L('Browser')} ↗</button>
        <button class="btn small" data-act="setPreview" data-id="${esc(t.id)}"${tipAttr(L('Cambia indirizzo'), '')}>✎</button></div>
        <iframe class="pv" src="${esc(t.preview)}" sandbox="allow-scripts allow-forms allow-same-origin"></iframe>
        <div class="foot"><b style="color:var(--text)">${esc(t.title)}</b> · ${esc(t.state)}</div></div>` : `
      <div class="browser off"><div class="bar"><span class="dot"></span><span class="url mono">${L('nessun indirizzo')}</span>
        <button class="btn small" data-act="setPreview" data-id="${esc(t.id)}"${tipAttr(L('Imposta indirizzo'), L('L\'indirizzo dell\'app avviata nel worktree di questa task, per esempio http://localhost:5173. Lo scrive anche Maat, quando fa la prova reale.'))}>${L('Imposta indirizzo')}</button></div>
        <div class="page"><div style="text-align:center">${L('Anteprima non impostata')}<br><small>${esc(t.title)}</small></div></div>
        <div class="foot"><b style="color:var(--text)">${esc(t.title)}</b> · ${esc(t.state)}</div></div>`).join('')}</div>`;
  }


// Pannello di Maat Studio: disegna il modello che arriva dall'estensione e rimanda le azioni.
(function () {
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: m => console.log('azione', m), getState: () => null, setState: () => {} };
  const PHASES = ['Piano', 'Codice e test', 'Revisione', 'Prova reale', 'Fatta'];
  const PHASE_HELP = [
    'Mezza pagina: cosa cambia, cosa può rompersi, come sapremo che funziona. Si ferma solo se c\'è una scelta da fare o se la modifica è delicata.',
    'Claude scrive il codice e i test che dimostrano il piano.',
    'Un agente che non ha scritto il codice lo rilegge senza sapere cosa pensa l\'autore.',
    'La modifica viene usata come la userebbe una persona: i test verdi possono avere lo stesso errore del codice.',
    'Registro di una pagina in .maat/. Pronta da unire.',
  ];
  const SHORT = { run: 'in corso', you: 'aspetta te', stop: 'ferma', block: 'in attesa' };
  const STLABEL = { run: 'Claude sta lavorando', you: 'Aspetta te', done: 'Fatta', block: 'In attesa di un\'altra task', stop: 'Ferma', merged: 'Unita' };
  const STCOLOR = { run: 'blue', you: 'amber', done: 'green', block: 'violet', stop: 'red', merged: 'green' };
  const STICON = { done: '✓', run: '●', you: '!', stop: '✕', block: '❙❙', todo: '', merged: '✓' };
  const ICON = {
    branch: '<svg class="i" viewBox="0 0 16 16"><circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="5" r="1.6"/><path d="M4 5v6M12 6.6c0 3-5 2.5-7.5 4.6"/></svg>',
    clock: '<svg class="i" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/></svg>',
  };

  const saved = vscode.getState() || {};
  let data = null, view = saved.view || 'flow', selProject = saved.selProject || null, selTask = saved.selTask || null, modal = null;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tipAttr = (title, body, extra) => ` data-tip="${esc(`<b>${esc(title)}</b>${body ? esc(body) : ''}${extra ? `<span class=k>${esc(extra)}</span>` : ''}`)}"`;
  const send = (type, payload) => vscode.postMessage({ type, ...payload });
  const act = (action, id, arg) => send('action', { action, project: proj() && proj().repo, id, arg });
  const proj = () => data && (data.projects.find(p => p.repo === selProject) || data.projects[0]);
  const task = id => proj() && proj().tasks.find(t => t.id === id);
  const persist = () => vscode.setState({ view, selProject, selTask });
  const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'ora' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${Math.floor(m / 1440)} g`; };

  // ---------- albero a sinistra ----------
  function tree() {
    const el = document.getElementById('tree');
    if (!data.projects.length) { el.innerHTML = ''; return; }
    el.innerHTML = data.projects.map(p => {
      const active = p.tasks.filter(t => t.st !== 'merged');
      const waiting = active.filter(t => t.st === 'you').length;
      return `<div class="proj"><div class="row ${p.repo === proj().repo ? 'sel' : ''}" data-project="${esc(p.repo)}"${tipAttr(p.name, `${active.length} task attive${waiting ? `, ${waiting} aspetta te` : ''}`, p.repo)}>▾ <span class="grow">${esc(p.name)}</span><span class="count">${active.length}</span></div>` +
        active.map(t => `<div class="row task ${t.id === selTask ? 'sel' : ''}" data-project="${esc(p.repo)}" data-task="${t.id}"${tipAttr(t.title, `${STLABEL[t.st]} · ${PHASES[t.at]}`)}><span class="dot s-${t.st}"></span><span class="grow">${esc(t.title)}</span></div>`).join('') + '</div>';
    }).join('') + `<button class="btn small add" data-act="addProject"${tipAttr('Aggiungi progetto', 'Scegli la cartella di un repository git. Le sue task compariranno qui.')}>+ Progetto</button>`;
  }

  // ---------- intestazione e riepilogo ----------
  function top() {
    const p = proj();
    document.getElementById('ptitle').textContent = p ? p.name : 'Maat Studio';
    document.getElementById('ppath').textContent = p ? `${p.repo} · ${p.base}` : '';
    document.getElementById('newtask').style.visibility = p ? 'visible' : 'hidden';
    document.getElementById('busy').innerHTML = data.busy ? '<span class="busy"><span class="spin"></span>' + esc(data.busy) + '</span>' : '';
    if (!p) { document.getElementById('summary').innerHTML = ''; return; }
    const ids = p.tasks.filter(t => t.st !== 'merged'), by = s => ids.filter(t => t.st === s).length;
    const ov = p.links.filter(l => l.kind === 'overlap').length;
    document.getElementById('summary').innerHTML = `
      <span class="chip"><b>${ids.length}</b> task attive</span>
      <span class="chip"><span class="dot s-run"></span><b>${by('run')}</b> in lavorazione</span>
      ${by('you') ? `<span class="chip you" data-go="you"${tipAttr('Aspetta te', 'Clic per andare alla prima task che ha bisogno di una tua risposta.')}><span class="dot s-you"></span><b>${by('you')}</b> aspetta te</span>` : ''}
      ${by('stop') ? `<span class="chip" data-go="stop"${tipAttr('Ferme', 'Clic per andare alla prima task ferma.')}><span class="dot s-stop"></span><b>${by('stop')}</b> ferme</span>` : ''}
      ${ov ? `<span class="chip conf"${tipAttr('File in comune', 'Task diverse che toccano gli stessi file: vanno unite in ordine. Vedi la vista Unioni.')}><span style="color:var(--orange)">⚠</span><b>${ov}</b> sovrapposizion${ov > 1 ? 'i' : 'e'}</span>` : ''}
      <span class="chip"><span class="dot s-done"></span><b>${by('done')}</b> pronte da unire</span>`;
  }

  // ---------- vista Flusso ----------
  function lanes() {
    const p = proj(), el = document.getElementById('lanes'), head = document.getElementById('phases-head'), leg = document.getElementById('legend');
    if (!p) {
      head.classList.add('hidden'); leg.classList.add('hidden');
      el.innerHTML = `<div class="empty"><h2>Nessun progetto</h2>Maat Studio mostra le task di uno o più repository git: ogni task lavora in un worktree suo, con Claude e <span class="mono">/maat:change</span>.<br><button class="btn primary" data-act="addProject">+ Aggiungi un progetto</button></div>`;
      return;
    }
    const active = p.tasks.filter(t => t.st !== 'merged'), merged = p.tasks.filter(t => t.st === 'merged');
    head.classList.toggle('hidden', !active.length); leg.classList.toggle('hidden', !active.length);
    if (!active.length) {
      el.innerHTML = `<div class="empty"><h2>Nessuna task in ${esc(p.name)}</h2>Crea una task e scrivi cosa deve cambiare. Maat Studio:<ol><li>crea un ramo e un worktree solo per lei, accanto alla cartella del progetto;</li><li>avvia Claude con <span class="mono">/maat:change</span> in un terminale di VS Code;</li><li>ti mostra qui a che fase è, e cosa aspetta da te.</li></ol><br><button class="btn primary" data-act="newTask">+ Nuova task</button></div>` + mergedList(merged);
      return;
    }
    el.innerHTML = '<svg class="links" id="links"></svg>' + active.map(t => {
      const doneN = t.phase.filter(x => x === 'done').length;
      const col = STCOLOR[t.st];
      const acts = {
        you: `<button class="btn small warn" data-act="select" data-id="${t.id}"${tipAttr('Rispondi', 'Apre la domanda nel pannello a destra.')}>Rispondi</button><button class="btn small" data-act="terminal" data-id="${t.id}"${tipAttr('Terminale', 'Apre il terminale di VS Code dove lavora Claude per questa task.')}>Terminale</button>`,
        run: `<button class="btn small" data-act="terminal" data-id="${t.id}"${tipAttr('Terminale', 'Apre il terminale di VS Code dove lavora Claude per questa task.')}>Terminale</button><button class="btn small" data-act="diff" data-id="${t.id}"${tipAttr('Differenze', 'Le modifiche rispetto al ramo principale, file per file, nella vista confronto di VS Code.')}>Differenze</button>`,
        done: `<button class="btn small primary" data-act="merge" data-id="${t.id}"${tipAttr('Unisci', 'Controlla e simula l\'unione; se è pulita ti chiede conferma e unisce.')}>Unisci…</button>${t.record ? `<button class="btn small" data-act="record" data-id="${t.id}"${tipAttr('Registro', 'Apre il registro di una pagina scritto da Maat.')}>Registro</button>` : ''}`,
        block: `<button class="btn small" data-act="select" data-id="${t.id}"${tipAttr('Perché?', 'Mostra quale task aspetta.')}>Perché?</button>`,
        stop: t.alive ? `<button class="btn small" data-act="terminal" data-id="${t.id}"${tipAttr('Vedi', 'Apre il terminale con il motivo.')}>Vedi</button>` : `<button class="btn small" data-act="resume" data-id="${t.id}"${tipAttr('Riprendi', 'Riapre Claude in questo worktree e continua la conversazione di prima.')}>Riprendi</button>`,
      }[t.st] || '';
      return `<div class="lane ${t.id === selTask ? 'sel' : ''}" data-task="${t.id}">
        <div></div>
        <div class="card" data-task="${t.id}">
          <div class="t"><span class="dot s-${t.st}"></span>${esc(t.title)}</div>
          <div class="meta"><span class="mono"${tipAttr('Ramo e worktree', 'La task lavora qui, separata dalle altre.', t.worktree || 'Il worktree si crea quando la task parte')}>${ICON.branch} ${esc(t.branch)}</span>${t.delicate ? `<span class="tag delicate"${tipAttr('Modifica delicata', `Tocca ${t.delicate}: il piano si ferma sempre per la tua approvazione.`)}>${esc(t.delicate)}</span>` : ''}${t.mode === 'free' ? `<span class="tag"${tipAttr('Claude libero', 'Senza piano Maat: la revisione la lanci tu quando vuoi.')}>libero</span>` : ''}</div>
          <div class="state" style="color:var(--${col})">${esc(t.state)}</div>
          <div class="meta"><span${tipAttr('Da quanto è aperta', new Date(t.created).toLocaleString())}>${ICON.clock} ${ago(t.created)}</span><span>${t.files.filter(f => !f.planned).length} file cambiati</span></div>
        </div>
        <div class="track"><div class="fill" style="width:${Math.min(doneN, 4) * 20}%"></div>
          ${t.phase.map((x, i) => `<div class="node ${x}"${tipAttr(`${PHASES[i]}${x === 'done' ? ': fatto' : x === 'todo' ? '' : ': ' + (SHORT[x] || '')}`, x === 'run' ? 'Clic sulla task per vedere cosa sta facendo Claude.' : x === 'you' ? 'C\'è una risposta da dare. È nel pannello a destra.' : x === 'stop' ? 'Il motivo e cosa fare sono nel pannello a destra.' : x === 'block' ? 'Aspetta un\'altra task. Parte da sola.' : PHASE_HELP[i])}><div class="c">${STICON[x]}</div><div class="lbl">${PHASES[i]}${SHORT[x] ? `<br><span class="sl">${SHORT[x]}</span>` : ''}</div></div>`).join('')}
        </div>
        <div class="acts">${acts}</div>
      </div>`;
    }).join('') + mergedList(merged);
    requestAnimationFrame(drawLinks);
  }

  function mergedList(merged) {
    if (!merged.length) return '';
    return `<details class="merged"><summary>${merged.length} task già unite</summary>${merged.map(t => `<div class="row"><span class="dot s-merged"></span><span class="grow">${esc(t.title)}</span><button class="btn small" data-act="remove" data-id="${t.id}"${tipAttr('Togli', 'Rimuove il worktree e il ramo, già uniti.')}>Togli worktree</button></div>`).join('')}</details>`;
  }

  function drawLinks() {
    const box = document.getElementById('lanes'), svg = document.getElementById('links'), p = proj();
    if (!svg || !p) return;
    const top = box.getBoundingClientRect().top;
    const card = id => box.querySelector(`.lane[data-task="${id}"] .card`);
    const mid = id => { const r = card(id).getBoundingClientRect(); return r.top - top + r.height / 2; };
    box.querySelectorAll('.link-badge').forEach(b => b.remove());
    let paths = '', k = 0;
    const title = id => (p.tasks.find(t => t.id === id) || {}).title;
    p.links.forEach(l => {
      if (!card(l.a) || !card(l.b)) return;
      const y1 = mid(l.a), y2 = mid(l.b), xx = [136, 104, 72, 40][k++ % 4];
      const ov = l.kind === 'overlap', col = ov ? 'var(--orange)' : 'var(--violet)';
      paths += `<path d="M156 ${y1} H${xx} V${y2} H156" stroke="${col}" ${ov ? 'stroke-dasharray="5 4"' : ''}/>`;
      if (!ov) paths += `<path d="M150 ${y2 - 4} L156 ${y2} L150 ${y2 + 4}" stroke="${col}"/>`;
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

  // ---------- pannello di dettaglio ----------
  function detail() {
    const d = document.getElementById('detail'), t = task(selTask);
    if (!t) {
      d.innerHTML = `<div style="color:var(--muted);line-height:1.6;margin-top:30px">Seleziona una task per vedere a che punto è, cosa aspetta e quali file tocca.</div>`;
      return;
    }
    const s = t.status || {};
    let ask = '';
    if (t.st === 'you') {
      const opts = Array.isArray(s.options) ? s.options : [];
      ask = `<div class="ask"><div class="q">${esc(s.question ? 'Claude ha una domanda' : 'Claude aspetta una tua risposta')}</div>
        <p>${esc(s.question || 'La domanda è nel terminale della task.')}</p>
        ${opts.map(o => { const label = typeof o === 'string' ? o : o.label; const det = typeof o === 'string' ? '' : (o.detail || ''); const rec = typeof o === 'object' && o.recommended;
          return `<button class="opt ${rec ? 'rec' : ''}" data-act="answer" data-id="${t.id}" data-arg="${esc(label)}"${tipAttr('Rispondi così', 'Scrive questa risposta nel terminale di Claude.')}>${esc(label)}<small>${rec ? 'Consigliata' + (det ? ' · ' : '') : ''}${esc(det)}</small></button>`; }).join('')}
        <button class="opt" data-act="terminal" data-id="${t.id}">Scrivo io a Claude <small>Apre il terminale della task</small></button></div>`;
    } else if (t.st === 'run') {
      ask = `<div class="info run"><b>Adesso:</b> ${esc(t.state)}.<br><span style="color:var(--muted)">Non serve fare niente: quando Claude avrà bisogno di te, la task diventa gialla.</span></div>`;
    } else if (t.st === 'stop') {
      ask = `<div class="info" style="border-color:rgba(248,81,73,.55)"><b>Ferma.</b> ${esc(t.state)}.<div class="btnrow" style="margin-top:8px">${t.alive ? `<button class="btn small" data-act="terminal" data-id="${t.id}">Apri il terminale</button>` : `<button class="btn small primary" data-act="resume" data-id="${t.id}">Riprendi la conversazione</button>`}</div></div>`;
    } else if (t.st === 'done') {
      const sim = (proj().sim || {})[t.id];
      ask = `<div class="info" style="border-color:rgba(63,185,80,.5)"><b>Fatta.</b> ${sim ? `Simulazione su ${esc(t.base)}: <span class="${sim.kind === 'ok' ? 'ok' : 'ko'}">${esc(sim.text)}</span>${sim.files ? ` in <span class="mono">${sim.files.map(esc).join(', ')}</span>` : ''}.` : ''}<div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="merge" data-id="${t.id}">Unisci…</button>${t.record ? `<button class="btn small" data-act="record" data-id="${t.id}">Registro</button>` : ''}</div></div>`;
    } else if (t.st === 'block') {
      ask = `<div class="info" style="border-color:rgba(176,131,240,.5)"><b>In attesa.</b> Parte da sola quando «${esc(t.waitingForTitle)}» è unita.<div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="unwait" data-id="${t.id}"${tipAttr('Non aspettare più', 'La task parte subito dal ramo principale com\'è adesso.')}>Non aspettare più</button></div></div>`;
    } else if (t.st === 'merged') {
      ask = `<div class="info" style="border-color:rgba(63,185,80,.5)"><b>Unita</b> in ${esc(t.base)}.<div class="btnrow" style="margin-top:8px"><button class="btn small" data-act="remove" data-id="${t.id}">Togli worktree e ramo</button></div></div>`;
    }
    const steps = t.phase.map((x, i) => `<li class="${x === 'merged' ? 'done' : x}"><span class="d"></span><span class="name">${PHASES[i]}</span>${x === 'done' ? '<span class="when">fatto</span>' : x === 'run' ? '<span class="when">adesso</span>' : x === 'you' ? '<span class="when">aspetta te</span>' : ''}${i === t.at && s.note && t.st !== 'done' ? `<div class="ops">${esc(s.note)}</div>` : ''}</li>`).join('');
    const ovFiles = new Set(proj().links.filter(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id)).flatMap(l => l.files));
    const other = f => { const l = proj().links.find(l => l.kind === 'overlap' && (l.a === t.id || l.b === t.id) && l.files.includes(f)); return l ? (task(l.a === t.id ? l.b : l.a) || {}).title : ''; };
    d.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px"><span class="dot s-${t.st}"></span><span style="color:var(--muted);font-size:12px">${STLABEL[t.st]}</span></div>
      <h3>${esc(t.title)}</h3>
      <div class="kv" style="margin-top:8px">
        <span>Ramo</span><b class="mono">${esc(t.branch)}</b>
        <span>Worktree</span><b class="mono" style="word-break:break-all">${esc(t.worktree || '— (si crea alla partenza)')}</b>
        <span>Aperta</span><b>${ago(t.created)} fa</b>
        <span>Richiesta</span><b style="white-space:pre-wrap">${esc(t.request)}</b>
      </div>
      <div class="sec">${ask}</div>
      <div class="sec"><h4>Percorso</h4><ul class="steps">${steps}</ul></div>
      <div class="sec"><h4>File${t.files.length ? ' · ' + t.files.length : ''}</h4>
        ${ovFiles.size ? `<div class="info warnbox" style="margin-bottom:8px">⚠ ${ovFiles.size} file ${ovFiles.size > 1 ? 'sono' : 'è'} anche in un'altra task. Andranno uniti in ordine.</div>` : ''}
        ${t.files.length ? `<ul class="files">${t.files.map(f => `<li ${f.planned ? 'class="static"' : `data-act="openFile" data-id="${t.id}" data-arg="${esc(f.file)}"`}${f.planned ? tipAttr('Previsto dal piano', 'Non ancora modificato.') : tipAttr('Confronto', `Apre ${f.file} accanto alla versione di ${t.base}.`)}><span class="st ${f.planned ? 'P' : f.status}">${f.planned ? '○' : f.status}</span><span class="mono">${esc(f.file)}</span>${ovFiles.has(f.file) ? `<span class="ov">anche in «${esc(other(f.file))}»</span>` : ''}</li>`).join('')}</ul>
        <div style="color:var(--faint);font-size:11px;margin-top:6px">M modificato · A aggiunto · D cancellato · ○ previsto dal piano</div>` : '<div style="color:var(--muted)">Ancora nessun file cambiato.</div>'}</div>
      <div class="sec btnrow">
        ${t.worktree ? `<button class="btn small" data-act="terminal" data-id="${t.id}">Terminale</button><button class="btn small" data-act="diff" data-id="${t.id}">Differenze</button><button class="btn small" data-act="openFolder" data-id="${t.id}"${tipAttr('Apri cartella', 'Apre il worktree della task in una nuova finestra di VS Code.')}>Apri cartella</button>` : ''}
        ${t.mode === 'free' && t.st !== 'done' && t.worktree ? `<button class="btn small" data-act="review" data-id="${t.id}"${tipAttr('Revisione', 'Lancia /maat:review nel terminale della task.')}>Revisione</button><button class="btn small" data-act="markDone" data-id="${t.id}">Segna fatta</button>` : ''}
        ${t.st !== 'merged' ? `<button class="btn small" data-act="waitFor" data-id="${t.id}"${tipAttr('Aspetta un\'altra task', 'Questa task non verrà unita prima di quella scelta.')}>Aspetta…</button>` : ''}
        <button class="btn small" data-act="preview" data-id="${t.id}"${tipAttr('Anteprima', t.preview ? `Apre ${t.preview} dentro VS Code.` : 'Imposta l\'indirizzo dell\'app avviata da questa task.')}>Anteprima</button>
        ${t.alive ? `<button class="btn small" style="color:var(--red)" data-act="stop" data-id="${t.id}"${tipAttr('Ferma Claude', 'Chiude il terminale di Claude per questa task. Il worktree resta com\'è.')}>Ferma</button>` : ''}
        ${t.st !== 'merged' ? `<button class="btn small" style="color:var(--red)" data-act="remove" data-id="${t.id}"${tipAttr('Elimina task', 'Rimuove worktree e ramo. Chiede conferma, e una seconda se ci sono modifiche non unite.')}>Elimina</button>` : ''}
      </div>`;
  }

  // ---------- vista Unioni ----------
  function merge() {
    const p = proj(), ol = document.getElementById('morder'), g = document.getElementById('mgraph');
    if (!p) { ol.innerHTML = ''; g.innerHTML = ''; return; }
    const ordered = p.order.map(id => task(id)).filter(Boolean);
    if (!ordered.length) { ol.innerHTML = '<li style="list-style:none;padding-left:10px;color:var(--muted)">Nessuna task da unire.</li>'; g.innerHTML = ''; return; }
    ol.innerHTML = ordered.map(t => {
      const s = p.sim[t.id] || { kind: 'none', text: '' };
      const cls = { ok: 'ok', ko: 'ko', wait: 'wait', none: '', err: 'ko' }[s.kind];
      const icon = { ok: '✓', ko: '⚠', wait: '❙❙', none: '●', err: '✕' }[s.kind];
      return `<li><b>${esc(t.title)}</b> <span style="color:var(--muted);font-size:11.5px">· ${esc(STLABEL[t.st])}</span><div class="res ${cls}">${icon} ${esc(s.text)}${s.files ? `: <span class="mono">${s.files.map(esc).join(', ')}</span>` : ''}</div>
        ${t.st === 'done' && s.kind === 'ok' ? `<button class="btn small primary" style="margin-top:7px" data-act="merge" data-id="${t.id}">Unisci…</button>` : ''}
        ${s.kind === 'ko' ? `<button class="btn small" style="margin-top:7px" data-act="askResolve" data-id="${t.id}"${tipAttr('Chiedi a Claude', 'Scrive nel terminale della task di portare dentro il ramo principale, risolvere i conflitti e rifare i test.')}>Chiedi a Claude di risolvere</button>` : ''}</li>`;
    }).join('');
    const COLORS = ['#3fb950', '#4c9aff', '#f0883e', '#e3a008', '#b083f0', '#39c5cf'];
    const n = ordered.length, Y = 60 + n * 52, W = 740;
    g.setAttribute('viewBox', `20 20 ${W} ${Y + 40}`);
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
    g.innerHTML = s;
  }

  // ---------- vista Anteprime ----------
  function previews() {
    const p = proj(), el = document.getElementById('pgrid');
    if (!p) { el.innerHTML = ''; return; }
    const list = p.tasks.filter(t => t.st !== 'merged' && t.worktree);
    if (!list.length) { el.innerHTML = '<div class="empty">Nessuna task attiva.</div>'; return; }
    el.innerHTML = list.map(t => t.preview ? `
      <div class="browser"><div class="bar"><span class="dot s-${t.st}"></span><span class="url mono">${esc(t.preview)}</span>
        <button class="btn small" data-act="previewInside" data-id="${t.id}"${tipAttr('Apri qui', 'Apre l\'anteprima in una scheda di VS Code.')}>Apri qui</button>
        <button class="btn small" data-act="previewOutside" data-id="${t.id}"${tipAttr('Browser', 'Apre l\'indirizzo nel browser predefinito di Windows.')}>Browser ↗</button>
        <button class="btn small" data-act="setPreview" data-id="${t.id}"${tipAttr('Cambia indirizzo', '')}>✎</button></div>
        <iframe class="pv" src="${esc(t.preview)}" sandbox="allow-scripts allow-forms allow-same-origin"></iframe>
        <div class="foot"><b style="color:var(--text)">${esc(t.title)}</b> · ${esc(t.state)}</div></div>` : `
      <div class="browser off"><div class="bar"><span class="dot"></span><span class="url mono">nessun indirizzo</span>
        <button class="btn small" data-act="setPreview" data-id="${t.id}"${tipAttr('Imposta indirizzo', 'L\'indirizzo dell\'app avviata nel worktree di questa task, per esempio http://localhost:5173. Lo scrive anche Maat, quando fa la prova reale.')}>Imposta indirizzo</button></div>
        <div class="page"><div style="text-align:center">Anteprima non impostata<br><small>${esc(t.title)}</small></div></div>
        <div class="foot"><b style="color:var(--text)">${esc(t.title)}</b> · ${esc(t.state)}</div></div>`).join('');
  }

  // ---------- nuova task ----------
  function renderModal() {
    const el = document.getElementById('modal');
    if (!modal) { el.innerHTML = ''; return; }
    const p = proj(), hits = modal.hits || [];
    const byTask = [...new Map(hits.map(h => [h.task, h])).values()];
    el.innerHTML = `<div class="modal-bg"><div class="modal">
      <h3>Nuova task in ${esc(p.name)}</h3><div style="color:var(--muted)">${modal.mode === 'free' ? 'Claude lavora liberamente; la revisione la lanci tu.' : 'Claude prepara un piano. Tu lo vedi prima che scriva codice.'}</div>
      <label>Cosa deve cambiare</label>
      <textarea id="req" placeholder="Per esempio: il codice coupon deve poter essere usato una sola volta per cliente">${esc(modal.request)}</textarea>
      <div class="hint">Scrivi come lo diresti a un collega. La prima riga diventa il titolo.</div>
      <label>Come lavorare</label>
      <div class="radio"><div data-mode="change" class="${modal.mode !== 'free' ? 'on' : ''}"><b>Maat completo</b><small>piano, codice e test, revisione, prova reale</small></div><div data-mode="free" class="${modal.mode === 'free' ? 'on' : ''}"><b>Claude libero</b><small>senza piano; la revisione indipendente quando vuoi</small></div></div>
      ${byTask.length ? `<div class="check"><b style="color:var(--orange)">⚠ Probabile sovrapposizione</b><br>Dalle parole della richiesta, questa task potrebbe toccare ${hits.slice(0, 3).map(h => `<span class="mono">${esc(h.file)}</span>`).join(', ')}, già ${byTask.length > 1 ? 'in lavorazione in altre task' : `in lavorazione in «${esc(byTask[0].title)}» (${esc(byTask[0].state)})`}.
        <div class="btnrow" style="margin-top:8px">
          <button class="btn small ${modal.start === 'wait' ? 'on' : ''}" data-start="wait"${tipAttr('Aspetta che finisca', 'La task resta in attesa e parte da sola quando l\'altra è unita.')}>Aspetta che finisca</button>
          <button class="btn small ${modal.start === 'from' ? 'on' : ''}" data-start="from"${tipAttr('Parti dal suo ramo', 'Il worktree parte dal ramo dell\'altra task: vedi già le sue modifiche.')}>Parti dal suo ramo</button>
          <button class="btn small ${modal.start === 'go' || !modal.start ? 'on' : ''}" data-start="go"${tipAttr('Parti comunque', 'Parte dal ramo principale. Potresti avere conflitti all\'unione.')}>Parti comunque</button></div></div>`
        : (modal.request && modal.request.trim().length > 8 ? `<div class="check ok">✓ Nessuna sovrapposizione prevista con le task attive.</div>` : '')}
      <div class="end"><button class="btn" data-act="closeModal">Annulla</button><button class="btn primary" data-act="createTask">${modal.start === 'wait' && byTask.length ? 'Metti in attesa' : 'Crea worktree e avvia'}</button></div>
    </div></div>`;
    const ta = document.getElementById('req');
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  // ---------- render e eventi ----------
  function setView(v) {
    view = v; persist();
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    ['flow', 'merge', 'prev'].forEach(x => document.getElementById('v-' + x).classList.toggle('hidden', x !== v));
    if (v === 'flow') requestAnimationFrame(drawLinks);
  }
  function render() {
    if (!data) return;
    const p = proj(); if (p) selProject = p.repo;
    if (selTask && !task(selTask)) selTask = null;
    if (!selTask && p) { const pick = p.tasks.find(t => t.st === 'you') || p.tasks.find(t => t.st !== 'merged'); selTask = pick ? pick.id : null; }
    persist();
    tree(); top(); lanes(); detail(); merge(); previews(); setView(view);
  }
  function toast(text) { const t = document.getElementById('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600); }

  let predictTimer;
  document.addEventListener('input', e => {
    if (e.target.id !== 'req' || !modal) return;
    modal.request = e.target.value;
    clearTimeout(predictTimer);
    predictTimer = setTimeout(() => send('predict', { project: proj().repo, request: modal.request }), 350);
  });
  document.addEventListener('click', e => {
    const tb = e.target.closest('#tabs button'); if (tb) return setView(tb.dataset.v);
    const m = e.target.closest('[data-mode]'); if (m && modal) { modal.mode = m.dataset.mode; return renderModal(); }
    const st = e.target.closest('[data-start]'); if (st && modal) { modal.start = st.dataset.start; return renderModal(); }
    const go = e.target.closest('[data-go]');
    if (go) { const t = proj().tasks.find(x => x.st === go.dataset.go); if (t) { selTask = t.id; render(); } return; }
    const a = e.target.closest('[data-act]');
    if (a) {
      const action = a.dataset.act, id = a.dataset.id, arg = a.dataset.arg;
      if (action === 'select') { selTask = id; return render(); }
      if (action === 'newTask') { modal = { request: '', mode: 'change', hits: [], start: 'go' }; return renderModal(); }
      if (action === 'closeModal') { modal = null; return renderModal(); }
      if (action === 'createTask') {
        const req = (document.getElementById('req').value || '').trim();
        if (!req) { toast('Scrivi cosa deve cambiare'); return; }
        const other = modal.hits && modal.hits[0] ? modal.hits[0].task : null;
        act('createTask', null, { request: req, mode: modal.mode, start: other ? modal.start || 'go' : 'go', other });
        modal = null; renderModal(); return;
      }
      return act(action, id, arg);
    }
    const pr = e.target.closest('[data-project]');
    if (pr) { selProject = pr.dataset.project; selTask = pr.dataset.task || null; return render(); }
    const tk = e.target.closest('[data-task]'); if (tk) { selTask = tk.dataset.task; render(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal) { modal = null; renderModal(); } });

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
      if (m.select) { selProject = m.select.project || selProject; selTask = m.select.task || selTask; if (m.select.view) view = m.select.view; }
      render();
    } else if (m.type === 'predict' && modal) { modal.hits = m.hits; if (!modal.hits.length) modal.start = 'go'; else if (!modal.start) modal.start = 'go'; renderModal(); }
    else if (m.type === 'newTask') { modal = { request: '', mode: 'change', hits: [], start: 'go' }; renderModal(); }
    else if (m.type === 'toast') toast(m.text);
  });
  send('ready', {});
  window.__maatStudio = { render: d => { data = d; render(); }, newTask: () => { modal = { request: '', mode: 'change', hits: [], start: 'go' }; renderModal(); }, setModal: x => { modal = x; renderModal(); } };
})();

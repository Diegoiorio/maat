// Pannello di Maat Studio — la sessione di Claude dal suo trascritto (diario, chip) e l'avanzamento di una task (barre).
'use strict';
  // ---------- la sessione di Claude, dal suo trascritto ----------
  const FEED_ICON = { edit: '✎', read: '◔', run: '▸', search: '⌕', plan: '☰', agent: '↗', web: '◍', skill: '✦', tool: '·', say: '❝', you: '↪', note: 'ⓘ' };
  const FEED_COL = { edit: 'blue', run: 'violet', plan: 'green', agent: 'violet', say: 'text', you: 'amber', note: 'green' };
  const fmtTok = n => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n || 0);
  const modelName = m => { const x = /claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(m || ''); return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] && x[3].length < 3 ? '.' + x[3] : ''}` : (m || ''); };
  const agoS = ms => { if (!ms) return ''; const s = Math.round((Date.now() - ms) / 1000); return s < 50 ? L('{0} s fa', Math.max(1, s)) : ago(ms); };
  function liveLine(LV) {
    const it = LV && [...LV.feed].reverse().find(x => x.kind !== 'you');
    if (!it) return '';
    return `<span class="fi c-${FEED_COL[it.kind] || 'faint'}">${FEED_ICON[it.kind] || '·'}</span> ${esc(it.kind === 'say' ? it.text : `${it.verb}${it.text ? ' ' + it.text : ''}`)}`;
  }
  function liveChips(LV, idleMin) {
    const ctxCol = LV.contextPct >= 85 ? 'red' : LV.contextPct >= 65 ? 'amber' : 'blue';
    return `<div class="lchips">
      ${idleMin ? `<span class="lchip warn"${tipAttr(L('Sessione ferma?'), byEngine(CUR(), L('Nessuna attività di Claude da {0} minuti, ma lo stato dice che lavora. Guarda il terminale: può aspettare un permesso o essersi bloccato.', idleMin)))}>⚠ ${L('ferma da {0} min', idleMin)}</span>` : `<span class="lchip"${tipAttr(L('Ultima attività'), new Date(LV.lastAt).toLocaleTimeString(loc()))}><span class="pulse ${Date.now() - LV.lastAt < 90000 ? 'on' : ''}"></span>${agoS(LV.lastAt)}</span>`}
      ${LV.model ? `<span class="lchip"${tipAttr(L('Modello'), LV.model)}>${esc(modelName(LV.model))}</span>` : ''}
      <span class="lchip"${tipAttr(L('Contesto'), L('{0} token nella conversazione. Oltre l\'80% Claude Code compatta la conversazione e può perdere dettagli: per task lunghe meglio spezzarle.', fmtTok(LV.context)))}>${L('contesto')} <span class="cbar"><i class="b-${ctxCol}" style="width:${LV.contextPct}%"></i></span> ${LV.contextPct}%</span>
      <span class="lchip"${tipAttr(L('Token della sessione'), L('Letti dalla cache {0} · scritti in cache {1} · in ingresso {2} · generati {3}. Agenti delegati compresi.', fmtTok(LV.tokens.cacheRead), fmtTok(LV.tokens.cacheWrite), fmtTok(LV.tokens.input), fmtTok(LV.tokens.output)))}>${L('{0} token', fmtTok(LV.tokens.total))}</span>
      <span class="lchip"${tipAttr(L('Strumenti usati'), L('{0} chiamate in {1} risposte', LV.tools, LV.turns) + (LV.errors ? L(', {0} con errore', LV.errors) : '') + '.')}>${L('{0} azioni', LV.tools)}${LV.errors ? ` · <span class="c-red">${L('{0} errori', LV.errors)}</span>` : ''}</span>
      ${LV.started ? `<span class="lchip"${tipAttr(L('Durata'), L('Dalla prima riga della sessione, {0}.', new Date(LV.started).toLocaleString(loc())))}>${dur(LV.lastAt - LV.started)}</span>` : ''}
    </div>`;
  }
  function feedList(LV, taskId, max = 40, skipSay = '') {
    // l'ultima frase di Claude è già, intera, nel riquadro sopra: qui non si ripete
    const norm = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const said = norm(skipSay);
    let skipped = !said;
    const items = LV.feed.slice(-max).reverse().filter(x => {
      if (skipped || x.kind !== 'say') return true;
      const a = norm(x.text);
      if (a && (said.startsWith(a) || a.startsWith(said))) { skipped = true; return false; }
      return true;
    });
    if (!items.length) return `<div class="muted small">${L('Ancora niente.')}</div>`;
    return `<ul class="feed">${items.map(x => {
      const open = x.file && x.kind === 'edit' && taskId ? ` data-act="openFile" data-id="${esc(taskId)}" data-arg="${esc(x.file)}"` : '';
      const tip = x.cmd ? tipAttr(L('Comando'), '', x.cmd) : x.kind === 'edit' && taskId ? tipAttr(L('Confronto'), L('Apre {0} accanto alla versione del ramo principale.', x.file)) : '';
      return `<li class="k-${x.kind} ${open ? 'click' : ''}"${open}${tip}><span class="ft"${x.at ? ` title="${new Date(x.at).toLocaleTimeString('it-IT')}"` : ''}>${x.at ? new Date(x.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : ''}</span><span class="fi c-${FEED_COL[x.kind] || 'faint'}">${FEED_ICON[x.kind] || '·'}</span><div class="grow">${x.kind === 'say' || x.kind === 'you' ? `<span class="${x.kind === 'you' ? 'c-amber' : ''}">${esc(x.text)}</span>` : `<span class="muted">${esc(x.verb)}</span> <span class="${x.file ? 'mono' : ''}">${esc(x.text)}</span>`}</div></li>`;
    }).join('')}</ul>`;
  }
  function liveTab(p, t) {
    const LV = t.live;
    if (!LV) return `<div class="muted">${byEngine(t, L('Nessuna sessione di Claude trovata per questa task. Compare quando Claude parte nel suo worktree.'))}</div>`;
    const todos = LV.todos && LV.todos.length ? `<div class="sec"><h2 class="hx">${byEngine(t, L('Il piano di Claude · {0} di {1}', LV.todos.filter(x => x.done).length, LV.todos.length))}</h2><ul class="todo">${LV.todos.map(x => `<li class="${x.done ? 'on' : ''} ${x.now ? 'now' : ''}"><span class="cbx">${x.done ? '✓' : x.now ? '▸' : ''}</span>${esc(x.text)}</li>`).join('')}</ul></div>` : '';
    const edited = LV.edited.length ? `<div class="sec"><h2 class="hx">${L('File toccati in questa sessione · {0}', LV.edited.length)}</h2><div class="chips">${LV.edited.map(f => `<button class="chip btnchip mono" data-act="openFile" data-id="${esc(t.id)}" data-arg="${esc(f)}">${esc(f)}</button>`).join('')}</div></div>` : '';
    return `${liveChips(LV, t.idleMin)}${LV.lastSay ? `<div class="lastsay"><span class="faint small">${byEngine(t, L('Claude ha scritto'))}</span><div class="md small-md">${MD.render(LV.lastSay)}</div></div>` : ''}${todos}
      <div class="sec"><h2 class="hx">${L('Diario dal vivo')}${LV.partial ? ` <span class="faint small">· ${L('sessione lunga: solo la parte recente')}</span>` : ''}</h2>${feedList(LV, t.id, 40, LV.lastSay)}</div>${edited}
      <div class="faint small" style="margin-top:10px">${L('Letto dal trascritto locale di Claude Code, sessione {0}. Niente esce dal computer.', `<span class="mono">${esc(LV.id.slice(0, 8))}</span>`)}</div>`;
  }

  const bar = (pct, cls = '') => `<div class="pbar ${cls}"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%"></i></div>`;
  // Avanzamento di una task (t.progress dal modello): osservato = barra piena; stimato = barra tratteggiata e «≈»;
  // nativa senza piano = nessuna percentuale, solo l'ultima attività.
  const prog = t => t.progress || { pct: t.percent, estimated: false, label: '' };
  const progTip = t => { const g = prog(t); return tipAttr(g.estimated ? L('Avanzamento stimato') : L('Avanzamento osservato'), g.pct == null && t.lastAt ? `${g.label} · ${L('ultimo passo {0}', agoS(t.lastAt))}` : g.label); };
  const pctT = t => { const g = prog(t); return g.pct == null ? (t.lastAt ? agoS(t.lastAt) : '–') : `${g.estimated ? '≈' : ''}${g.pct}%`; };
  const pbarT = (t, cls = '') => { const g = prog(t); return bar(g.pct, `${cls}${g.pct == null ? ' none' : g.estimated ? ' est' : ''}`).replace('<div ', `<div${progTip(t)} `); };


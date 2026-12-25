// Pannello di Maat Studio — scheda «Cronologia» di una task: i turni dell'agente (richiesta, file, comandi, durata,
// token), test, unioni e punti di ripristino, dal più recente. I dati li manda l'estensione su richiesta (azione
// «timeline», risposta { type: 'timeline' }), al più ogni 5 secondi mentre la scheda è aperta.
'use strict';
  const tlData = {};   // task → { tl, cps, max, at }
  const tlAsked = {};  // task → ora dell'ultima richiesta
  let tlFilter = 'all';
  const TL_FILTERS = [['all', 'Tutto'], ['files', 'File'], ['cmds', 'Comandi'], ['tests', 'Test'], ['points', 'Punti di ripristino']];
  const TL_REASON = { start: 'all\'avvio', resume: 'alla ripresa', say: 'prima di un tuo messaggio', prompt: 'prima di un tuo messaggio', late: 'dopo l\'inizio del turno: può già contenere modifiche dell\'agente', 'before-restore': 'prima di un ritorno a un punto', manual: 'salvato a mano' };
  const TL_EVENT = { tests: '⚗', merged: ICON.merge, reverted: '↶', created: '+', started: '▶', restored: '⟲' };

  (function tlStyle() {
    // gli stili della scheda stanno qui, accanto al suo codice
    const st = document.createElement('style');
    st.textContent = `.tlx{list-style:none;margin:10px 0 0;padding:0}.tlx>li{display:flex;gap:8px;padding:8px 4px;border-top:1px solid var(--line);align-items:flex-start}
.tlx>li.day{border:0;padding:12px 0 2px;font-size:11px;color:var(--muted);letter-spacing:.04em}.tlx .et{font-size:11px;color:var(--faint);width:40px;flex:none;padding-top:2px}
.tlx .fi{width:14px;flex:none;text-align:center}.tlx-files{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}.tlx-files .chip{padding:2px 8px;font-size:11px}
.tlx-cmds{list-style:none;margin:6px 0 0;padding:0}.tlx-cmds li{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tlx-meta{font-size:11px;color:var(--faint);white-space:nowrap;padding-top:2px}.tlx>li.tlx-pt{background:rgba(176,131,240,.06);border-radius:8px}
.tlx-acts{display:flex;gap:6px;flex:none;flex-wrap:wrap}.tlx-say{margin-top:6px;font-size:11.5px;color:var(--muted);font-style:italic}`;
    if (document.head) document.head.appendChild(st);
  })();

  function askTimeline(t) {
    const now = Date.now();
    if (tlAsked[t.id] && now - tlAsked[t.id] < 5000) return;
    tlAsked[t.id] = now;
    const pp = projOfTask(t.id);
    act('timeline', t.id, null, pp && pp.repo);
  }
  window.addEventListener('message', e => {
    const m = e.data || {};
    if (m.type !== 'timeline' || !m.id) return;
    tlData[m.id] = m.data || {};
    if (selTask === m.id && dtab === 'timeline') { const d = document.getElementById('detail'); if (d) d.__force = true; render(); }
  });
  // i filtri: prima del gestore generale dei clic (events.js, caricato dopo), che non deve vederli
  document.addEventListener('click', e => {
    const f = e.target && e.target.closest && e.target.closest('[data-tlf]');
    if (!f) return;
    e.stopImmediatePropagation();
    tlFilter = f.dataset.tlf;
    const d = document.getElementById('detail'); if (d) d.__force = true;
    render();
  });

  const tlTime = at => (at ? new Date(at).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) : '');
  const tlDur = ms => (ms == null ? '' : ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : dur(ms));

  function tlTurn(t, x, only) {
    const files = only === 'cmds' ? [] : x.files || [];
    const cmds = only === 'files' ? [] : x.cmds || [];
    const meta = [x.dur != null ? tlDur(x.dur) : '', x.tokens ? L('{0} token', fmtTok(x.tokens)) : ''].filter(Boolean).join(' · ');
    const chip = f => `<button class="chip btnchip mono" data-act="tlOpen" data-id="${esc(t.id)}" data-arg="${esc(f.file)}"${tipAttr(f.kind === 'edit' ? L('Modificato') : L('Letto'), L('Apre il file nella cartella della task.'), f.file)}><span class="${f.kind === 'edit' ? 'c-blue' : 'c-faint'}">${f.kind === 'edit' ? '✎' : '◔'}</span>${esc(f.file)}</button>`;
    const edited = files.filter(f => f.kind === 'edit'), read = files.filter(f => f.kind !== 'edit');
    return `<li class="tlx-turn${x.at && typeof rpCurAt === 'function' && rpCurAt(t.id) === x.at ? ' rp-cur' : ''}"${x.at ? ` data-rpat="${x.at}"` : ''}><span class="et">${tlTime(x.at)}</span><span class="fi c-amber">↪</span><div class="grow" style="min-width:0">
      <b>${x.prompt ? esc(x.prompt) : `<span class="faint">${L('Inizio della sessione non letto')}</span>`}</b>
      ${edited.length || read.length ? `<div class="tlx-files">${[...edited, ...read].map(chip).join('')}</div>` : ''}
      ${cmds.length ? `<ul class="tlx-cmds">${cmds.map(c => `<li class="mono"${tipAttr(L('Comando'), '', c.cmd)}><span class="c-violet">▸</span> ${esc(c.text)}</li>`).join('')}</ul>` : ''}
      ${!only && (x.other || x.errors) ? `<div class="faint small" style="margin-top:4px">${x.other ? L('{0} altre azioni', x.other) : ''}${x.other && x.errors ? ' · ' : ''}${x.errors ? `<span class="c-red">${L('{0} errori', x.errors)}</span>` : ''}</div>` : ''}
      ${!only && x.say ? `<div class="tlx-say">❝ ${esc(x.say)}</div>` : ''}
    </div><span class="tlx-meta">${esc(meta)}</span></li>`;
  }
  function tlPoint(t, c) {
    const open = t.st !== 'merged';
    const diff = c.current ? L('Uguale ad adesso') : c.changes ? L('{0} file diversi da adesso', c.changes.length) : '';
    const list = c.changes && c.changes.length ? c.changes.slice(0, 8).map(x => x.file).join(', ') + (c.changes.length > 8 ? '…' : '') : '';
    return `<li class="tlx-pt"><span class="et">${tlTime(c.at)}</span><span class="fi c-violet">⟲</span><div class="grow" style="min-width:0">
      <b>${L('Punto di ripristino')}</b> <span class="faint small">· ${esc(L(TL_REASON[c.reason] || 'salvato'))}</span>
      ${c.label ? `<div class="muted small ell">${esc(c.label)}</div>` : ''}
      <div class="small"${list ? tipAttr(L('File diversi da adesso'), list) : ''}>${esc(diff)}</div>
    </div>${open ? `<span class="tlx-acts"><button class="btn small" data-act="cpCompare" data-id="${esc(t.id)}" data-arg="${c.n}" ${c.current ? 'disabled' : ''}${tipAttr(L('Confronta'), L('I file diversi fra questo punto e adesso, nella vista confronto di VS Code.'))}>${L('Confronta')}</button><button class="btn small" data-act="cpRestore" data-id="${esc(t.id)}" data-arg="${c.n}" ${c.current ? 'disabled' : ''}${tipAttr(L('Torna a questo punto'), L('Riporta i file della task come erano qui, dopo una conferma. Prima salva un punto dello stato attuale, così puoi tornare indietro. Ramo e commit non cambiano.'))}>${L('Torna a questo punto')}</button></span>` : ''}</li>`;
  }
  function tlEvent(e) {
    const col = e.type === 'tests' ? (e.ok ? 'green' : 'red') : e.type === 'reverted' ? 'amber' : e.type === 'merged' ? 'green' : 'blue';
    return `<li><span class="et">${tlTime(e.at)}</span><span class="fi c-${col}">${TL_EVENT[e.type] || '·'}</span><div class="grow"><span class="c-${col}">${esc(evMsgText(e))}</span></div></li>`;
  }

  function timelineTab(p, t) {
    askTimeline(t);
    const D = tlData[t.id];
    if (!D) return `<div class="muted">${L('Leggo la cronologia…')}</div>`;
    const tl = D.tl, f = tlFilter;
    const items = [];
    if (f === 'all' || f === 'files' || f === 'cmds') for (const x of (tl && tl.turns) || []) {
      if ((f === 'files' && !(x.files || []).length) || (f === 'cmds' && !(x.cmds || []).length)) continue;
      items.push({ at: x.at || 0, html: () => tlTurn(t, x, f === 'all' ? null : f) });
    }
    if (f === 'all' || f === 'tests') for (const e of t.events || []) if (TL_EVENT[e.type] && (f === 'all' || e.type === 'tests')) items.push({ at: e.at || 0, html: () => tlEvent(e) });
    if (f === 'all' || f === 'points') for (const c of D.cps || []) items.push({ at: c.at || 0, html: () => tlPoint(t, c) });
    items.sort((a, b) => b.at - a.at);
    let lastDay = '';
    const rows = items.map(it => {
      const day = it.at ? new Date(it.at).toLocaleDateString(loc(), { weekday: 'long', day: 'numeric', month: 'long' }) : '';
      const head = day && day !== lastDay ? `<li class="day">${esc(day.charAt(0).toUpperCase() + day.slice(1))}</li>` : '';
      if (day) lastDay = day;
      return head + it.html();
    }).join('');
    const bar = `<div class="sdh"><div class="chips grow">${TL_FILTERS.map(([k, l]) => `<button class="chip btnchip ${f === k ? 'on' : ''}" data-tlf="${k}">${L(l)}</button>`).join('')}</div>${t.st !== 'merged' && t.worktree ? `<button class="btn small" data-act="cpSave" data-id="${esc(t.id)}"${tipAttr(L('Salva un punto adesso'), L('Un punto di ripristino con i file come sono ora. Maat Studio ne salva uno da solo prima di ogni turno dell\'agente (con Codex solo per i messaggi mandati da Maat Studio, non per quelli scritti nel suo terminale); ne tiene al massimo {0}.', D.max || 30))}>⟲ ${L('Salva un punto')}</button>` : ''}</div>`;
    const eng = tl && tl.engine === 'codex' ? 'Codex' : 'Claude Code';
    const note = !tl ? L('Nessun trascritto della sessione trovato: qui ci sono solo test, unioni e punti di ripristino.')
      : tl.format === 'unknown' ? L('Il formato del trascritto di {0} non si riconosce: mostro solo test, unioni e punti di ripristino.', eng)
        : L('Dal trascritto locale di {0}{1}. Niente esce dal computer.', eng, tl.partial ? L(', solo la parte più recente') : '');
    // la moviola dei turni (media/panel/replay.js)
    return `${bar}${typeof replayBox === 'function' && f === 'all' ? replayBox(p, t, D) : ''}${rows ?`<ul class="tlx">${rows}</ul>` : `<div class="muted" style="margin-top:12px">${L('Ancora niente da mostrare.')}</div>`}<div class="faint small" style="margin-top:10px">${esc(note)}</div>`;
  }

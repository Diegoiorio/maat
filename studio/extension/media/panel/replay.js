// Pannello di Maat Studio — «Moviola» della task, in cima alla scheda Cronologia: un cursore sui turni dell'agente.
// Trascinandolo, con le frecce o con ▶ (un turno ogni 1,5 s) si va di turno in turno; per il turno scelto si vedono la
// richiesta, i file che ha cambiato (+/−, dal punto di ripristino del turno a quello dopo) e si apre il codice com'era
// (lib/replay.js nell'estensione). I passi arrivano con la cronologia (data.rp); i file del turno su richiesta
// (azione «rpChanges», risposta { type: 'replay' }). Un turno senza punto di ripristino si vede, spento, con il motivo.
'use strict';
  const rpSel = {};    // task → indice del passo scelto
  const rpWant = {};   // task → ora del turno da scegliere appena arriva la cronologia (dalla ricerca)
  const rpMiss = {};   // task → ora di un turno cercato che non è fra quelli della cronologia
  const rpFiles = {};  // «task|da>a» → { files, error, at } (null mentre si legge)
  let rpPlay = null;   // { id, h } mentre la moviola scorre da sola
  let rpDrag = null;   // { id, el } mentre si trascina il cursore
  let rpFocus = false; // ridare il fuoco al cursore dopo il ridisegno
  const RP_STEP_MS = 1500;
  const rpReduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  (function rpStyle() {
    const st = document.createElement('style');
    st.textContent = `.rp{margin:12px 0 6px;padding:12px 14px 10px;border:1px solid var(--line);border-radius:var(--radius);background:linear-gradient(180deg,color-mix(in srgb,var(--violet) 9%,var(--bg2)),var(--bg2) 70%)}
.rp-head{display:flex;align-items:center;gap:8px}.rp-title{font-weight:600;letter-spacing:.02em}.rp-title .ic{color:var(--violet)}
.rp-ctl{display:flex;gap:4px;align-items:center}.rp-ctl button{width:26px;height:26px;border-radius:50%;border:1px solid var(--line);background:var(--bg);display:grid;place-items:center;font-size:11px;padding:0}
.rp-ctl button:hover:not(:disabled){border-color:var(--line-hi)}.rp-ctl button.play{width:32px;height:32px;background:var(--violet);color:#fff;border-color:transparent;font-size:13px}
.rp-ctl button.play.on{background:var(--blue)}
.rp-track{position:relative;height:46px;margin:12px 8px 2px;cursor:pointer;outline:none;touch-action:none;user-select:none}
.rp-track:focus-visible{box-shadow:0 0 0 2px var(--blue);border-radius:6px}
.rp-rail,.rp-fill{position:absolute;left:0;bottom:7px;height:3px;border-radius:2px}.rp-rail{right:0;background:var(--line)}
.rp-fill{background:linear-gradient(90deg,var(--violet),var(--blue));transition:width .25s ease}
.rp-tick{position:absolute;bottom:14px;width:8px;margin-left:-4px;height:var(--h);min-height:7px;border:0;border-radius:3px 3px 1px 1px;padding:0;background:var(--faint);opacity:.7;transition:transform .15s ease,opacity .15s ease;transform-origin:bottom}
.rp-tick.k-edit{background:var(--blue)}.rp-tick.k-ok{background:var(--green)}.rp-tick.k-fail{background:var(--red)}.rp-tick.k-err{background:var(--amber)}
.rp-tick.nopt{background:repeating-linear-gradient(135deg,var(--faint) 0 2px,transparent 2px 4px);opacity:.55}
.rp-tick:hover{opacity:1;transform:scaleY(1.12)}.rp-tick.on{opacity:1;box-shadow:0 0 0 2px var(--bg),0 0 0 3.5px var(--text)}
.rp-knob{position:absolute;bottom:3px;width:11px;height:11px;margin-left:-5.5px;border-radius:50%;background:var(--text);box-shadow:0 0 0 3px color-mix(in srgb,var(--violet) 45%,transparent);transition:left .25s ease;pointer-events:none}
.rp-axis{display:flex;justify-content:space-between;font-size:10.5px;color:var(--faint);margin:0 8px}
.rp-card{margin-top:10px;padding:10px 12px;border-radius:8px;background:var(--bg);border:1px solid var(--line);animation:rpIn .22s ease}
@keyframes rpIn{from{opacity:.35;transform:translateY(3px)}to{opacity:1;transform:none}}
.rp-meta{display:flex;flex-wrap:wrap;gap:6px 10px;font-size:11px;color:var(--muted);align-items:center}.rp-meta b{color:var(--text)}
.rp-req{margin-top:6px;font-weight:600;line-height:1.4}.rp-req .c-amber{margin-right:4px}.rp-say{margin-top:4px;font-size:11.5px;color:var(--muted);font-style:italic}
.rp-why{margin-top:8px;padding:6px 8px;border-radius:6px;font-size:11.5px;background:color-mix(in srgb,var(--amber) 12%,transparent);color:var(--text)}
.rp-files{list-style:none;margin:8px 0 0;padding:0}.rp-files li{display:flex;gap:8px;align-items:center;padding:3px 0;border-top:1px dashed color-mix(in srgb,var(--line) 70%,transparent)}
.rp-files li:first-child{border-top:0}.rp-files .st{width:14px;text-align:center;font-size:11px}.rp-files .fn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px}
.rp-files .n{font-size:11px;white-space:nowrap}.rp-add{color:var(--green)}.rp-del{color:var(--red)}
.rp-bar{display:inline-flex;width:42px;height:5px;border-radius:3px;overflow:hidden;background:var(--line);vertical-align:middle}.rp-bar i{display:block;height:100%}.rp-bar i.a{background:var(--green)}.rp-bar i.d{background:var(--red)}
.rp-files button{padding:1px 7px;font-size:11px}.rp-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.rp-legend{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:6px;font-size:10.5px;color:var(--faint)}.rp-legend i{display:inline-block;width:7px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
.rp-miss{margin-top:8px;font-size:11.5px;color:var(--muted)}.tlx>li.rp-cur{background:color-mix(in srgb,var(--violet) 8%,transparent);border-radius:8px}
@media (prefers-reduced-motion: reduce){.rp-fill,.rp-knob,.rp-tick{transition:none}.rp-card{animation:none}}`;
    if (document.head) document.head.appendChild(st);
  })();

  const rpRepo = id => { const pp = projOfTask(id); return pp && pp.repo; };
  const rpData = id => { const D = tlData[id]; return D && Array.isArray(D.rp) ? D : null; };
  // il passo scelto (l'ultimo, se non se n'è scelto uno)
  function rpIndex(id) {
    const D = rpData(id); const n = D ? D.rp.length : 0;
    if (!n) return -1;
    const i = rpSel[id];
    return i == null || i < 0 || i >= n ? n - 1 : i;
  }
  function rpRedraw() {
    const d = document.getElementById('detail'); if (d) d.__force = true;
    render();
    if (rpFocus) { rpFocus = false; const tr = document.querySelector('.rp-track'); if (tr && tr.focus) tr.focus({ preventScroll: true }); }
  }
  function rpGo(id, i, focus) {
    const D = rpData(id); if (!D || !D.rp.length) return;
    const n = Math.max(0, Math.min(D.rp.length - 1, i));
    if (n === rpIndex(id) && rpSel[id] != null) return;
    rpSel[id] = n;
    if (focus) rpFocus = true;
    rpRedraw();
  }
  function rpStop() { if (rpPlay) { clearInterval(rpPlay.h); rpPlay = null; } }
  function rpToggle(id) {
    if (rpPlay) { const was = rpPlay.id; rpStop(); if (was === id) { rpRedraw(); return; } }
    const D = rpData(id); if (!D || !D.rp.length) return;
    if (rpIndex(id) >= D.rp.length - 1) rpSel[id] = -1; // dalla fine: si riparte dal primo
    rpPlay = { id, h: setInterval(() => {
      const E = rpData(id);
      if (!E || selTask !== id || dtab !== 'timeline') { rpStop(); return; }
      const i = rpIndex(id) + 1;
      if (i >= E.rp.length) { rpStop(); rpRedraw(); return; }
      rpSel[id] = i; rpRedraw();
    }, RP_STEP_MS) };
    rpSel[id] = Math.max(0, rpSel[id] == null ? 0 : rpSel[id] < 0 ? 0 : rpSel[id]);
    rpRedraw();
  }
  // Dalla ricerca: apre la task alla scheda Cronologia con la moviola su quel turno.
  function rpJump(project, id, at) {
    rpStop();
    if (at) rpWant[id] = at; else delete rpWant[id];
    delete rpMiss[id];
    if (project) selProject = project;
    openTask(id, { tab: 'timeline', project });
    document.getElementById('main').__force = true;
    rpRedraw();
  }
  // il turno cercato: quello con la stessa ora (o la più vicina entro pochi secondi)
  function rpResolve(id) {
    const want = rpWant[id], D = rpData(id);
    if (!want || !D) return;
    delete rpWant[id];
    let best = -1, gap = Infinity;
    D.rp.forEach((s, k) => { const g = s.at ? Math.abs(s.at - want) : Infinity; if (g < gap) { gap = g; best = k; } });
    if (best >= 0 && gap <= 3000) { rpSel[id] = best; delete rpMiss[id]; } else rpMiss[id] = want;
  }

  // l'ora del turno scelto nella moviola (per evidenziarlo nell'elenco della cronologia)
  function rpCurAt(id) { rpResolve(id); const D = rpData(id), i = rpIndex(id); return D && i >= 0 ? D.rp[i].at : null; }

  window.addEventListener('message', e => {
    const m = e.data || {};
    if (m.type !== 'replay' || !m.id) return;
    rpFiles[`${m.id}|${m.key}`] = { files: m.files || [], error: m.error || null, at: Date.now() };
    if (selTask === m.id && dtab === 'timeline') rpRedraw();
  });

  // i clic della moviola: prima del gestore generale (events.js, caricato dopo)
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest ? e.target : null;
    if (!el) return;
    const tick = el.closest('[data-rp]');
    if (tick) { e.stopImmediatePropagation(); rpStop(); return rpGo(tick.dataset.id, Number(tick.dataset.rp), true); }
    const b = el.closest('[data-rpx]');
    if (b) {
      e.stopImmediatePropagation();
      const id = b.dataset.id, D = rpData(id); if (!D) return;
      const i = rpIndex(id), s = D.rp[i], k = b.dataset.rpx, repo = rpRepo(id);
      if (k === 'play') return rpToggle(id);
      rpStop();
      if (k === 'prev') return rpGo(id, i - 1);
      if (k === 'next') return rpGo(id, i + 1);
      if (k === 'first') return rpGo(id, 0);
      if (k === 'last') return rpGo(id, D.rp.length - 1);
      if (k === 'miss') { delete rpMiss[id]; return rpRedraw(); }
      if (!s || !s.point) return;
      const to = k === 'now' ? 'now' : s.after === 'now' ? 'now' : s.after && s.after.n;
      if (k === 'diff' || k === 'now') { if (to) act('rpDiff', id, { from: s.point.n, to, step: i, file: b.dataset.file || null }, repo); return; }
      if (k === 'old') return act('rpOld', id, { n: s.point.n, file: b.dataset.file, step: i }, repo);
      return;
    }
    // una riga di turno della cronologia (non i suoi pulsanti): la moviola va lì
    const row = el.closest('[data-rpat]');
    if (row && !el.closest('button,[data-act]')) {
      const id = selTask, D = rpData(id), at = Number(row.dataset.rpat);
      if (!D || !at) return;
      const k = D.rp.findIndex(s => s.at === at);
      if (k >= 0) { e.stopImmediatePropagation(); rpStop(); rpGo(id, k); }
    }
  });
  // tasti sul cursore: ← → Home Fine e Spazio; prima dei tasti rapidi del pannello (palette.js), che non devono vederli
  document.addEventListener('keydown', e => {
    const tr = e.target && e.target.closest && e.target.closest('.rp-track');
    if (!tr) return;
    const id = tr.dataset.id, D = rpData(id); if (!D) return;
    const i = rpIndex(id);
    const k = { ArrowLeft: i - 1, ArrowDown: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, Home: 0, End: D.rp.length - 1, PageUp: i - 5, PageDown: i + 5 }[e.key];
    if (k === undefined && e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === ' ' || e.key === 'Enter') { rpFocus = true; return rpToggle(id); }
    rpStop(); rpGo(id, k, true);
  });
  // trascinare il cursore: il turno più vicino al puntatore
  const rpAt = (el, x) => { const r = el.getBoundingClientRect(); const D = rpData(el.dataset.id); const n = D ? D.rp.length : 0; if (!n || !r.width) return 0; return Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * (n - 1)); };
  document.addEventListener('pointerdown', e => {
    const tr = e.target && e.target.closest && e.target.closest('.rp-track');
    if (!tr || e.button > 0) return;
    rpStop();
    rpDrag = { id: tr.dataset.id };
    rpGo(tr.dataset.id, rpAt(tr, e.clientX), true);
  });
  document.addEventListener('pointermove', e => {
    if (!rpDrag) return;
    const tr = document.querySelector('.rp-track'); if (!tr || tr.dataset.id !== rpDrag.id) return;
    const n = rpAt(tr, e.clientX); if (n !== rpIndex(rpDrag.id)) rpGo(rpDrag.id, n, true);
  });
  document.addEventListener('pointerup', () => { rpDrag = null; });

  const rpTime = at => (at ? new Date(at).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) : '');
  const rpDay = at => (at ? new Date(at).toLocaleString(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  const rpClip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const RP_KIND = s => (s.tests === 'fail' ? 'fail' : s.tests === 'ok' ? 'ok' : s.errors ? 'err' : s.edits ? 'edit' : 'idle');

  // I file cambiati nel turno (dal punto del turno a quello dopo), chiesti all'estensione una volta per coppia di punti.
  function rpChanged(t, s, i) {
    if (!s.point || !s.after) return null;
    const to = s.after === 'now' ? 'now' : s.after.n;
    const key = `${t.id}|${s.point.n}>${to}`;
    const hit = rpFiles[key];
    // «adesso» cambia: si richiede dopo un po'; fra due punti il risultato non cambia più
    if (hit === undefined || (hit && to === 'now' && Date.now() - hit.at > 10000)) {
      if (hit === undefined) rpFiles[key] = null; else hit.at = Date.now();
      act('rpChanges', t.id, { from: s.point.n, to, step: i }, rpRepo(t.id));
    }
    return rpFiles[key];
  }

  function rpFileRows(t, s, i, ch) {
    const SI = { A: ['+', 'c-green', L('aggiunto')], D: ['−', 'c-red', L('cancellato')], M: ['✎', 'c-blue', L('modificato')], T: ['✎', 'c-blue', L('modificato')] };
    const max = Math.max(1, ...ch.map(f => (f.add || 0) + (f.del || 0)));
    return `<ul class="rp-files">${ch.slice(0, 40).map(f => {
      const [ic, col, what] = SI[f.status] || SI.M;
      const tot = (f.add || 0) + (f.del || 0), w = Math.round(42 * Math.min(1, tot / max));
      const bar = f.add == null ? `<span class="faint small">${L('binario')}</span>` : `<span class="rp-bar" style="width:${Math.max(6, w)}px">${tot ? `<i class="a" style="width:${Math.round(100 * (f.add || 0) / tot)}%"></i><i class="d" style="width:${Math.round(100 * (f.del || 0) / tot)}%"></i>` : ''}</span>`;
      const nums = f.add == null ? '' : `<span class="n"><span class="rp-add">+${f.add}</span> <span class="rp-del">−${f.del || 0}</span></span>`;
      return `<li><span class="st ${col}"${tipAttr(what, '')}>${ic}</span><span class="fn mono" title="${esc(f.file)}">${esc(f.file)}</span>${nums}${bar}<button class="btn small" data-rpx="diff" data-id="${esc(t.id)}" data-file="${esc(f.file)}"${tipAttr(L('Prima ↔ dopo'), L('Il file prima e dopo questo turno, nella vista confronto di VS Code.'))}>⇄</button><button class="btn small" data-rpx="old" data-id="${esc(t.id)}" data-file="${esc(f.file)}" ${f.status === 'A' ? 'disabled' : ''}${tipAttr(L('Com\'era'), f.status === 'A' ? L('Prima di questo turno il file non c\'era.') : L('Apre il file com\'era prima di questo turno, in sola lettura.'))}>◔</button></li>`;
    }).join('')}</ul>${ch.length > 40 ? `<div class="faint small">${L('e altri {0} file', ch.length - 40)}</div>` : ''}`;
  }

  function replayBox(p, t, D) {
    const S = D && Array.isArray(D.rp) ? D.rp : [];
    if (!S.length) return '';
    rpResolve(t.id);
    const turns = (D.tl && D.tl.turns) || [];
    const i = rpIndex(t.id), s = S[i], x = turns[i] || {}, n = S.length;
    const pos = k => (n === 1 ? 50 : (k / (n - 1)) * 100);
    const maxEd = Math.max(1, ...S.map(y => y.edits || 0));
    const ticks = S.map((y, k) => {
      const z = turns[k] || {};
      const h = Math.round(28 + 72 * Math.min(1, (y.edits || 0) / maxEd));
      const what = [z.prompt ? rpClip(z.prompt, 120) : L('Inizio della sessione non letto'), y.tests === 'fail' ? L('test rossi') : y.tests === 'ok' ? L('test verdi') : '', y.edits ? L('{0} file modificati', y.edits) : '', y.point ? '' : y.note].filter(Boolean).join(' · ');
      return `<button class="rp-tick k-${RP_KIND(y)}${k === i ? ' on' : ''}${y.point ? '' : ' nopt'}" data-rp="${k}" data-id="${esc(t.id)}" tabindex="-1" style="left:${pos(k).toFixed(2)}%;--h:${h}%"${y.point ? '' : ' aria-disabled="true"'} aria-label="${esc(L('Turno {0}', k + 1))}"${tipAttr(L('Turno {0} · {1}', k + 1, rpTime(y.at)), what)}></button>`;
    }).join('');
    const playing = rpPlay && rpPlay.id === t.id;
    const ctl = `<span class="rp-ctl"><button data-rpx="first" data-id="${esc(t.id)}" ${i === 0 ? 'disabled' : ''} aria-label="${esc(L('Primo turno'))}">⇤</button><button data-rpx="prev" data-id="${esc(t.id)}" ${i === 0 ? 'disabled' : ''} aria-label="${esc(L('Turno prima'))}">◀</button><button class="play${playing ? ' on' : ''}" data-rpx="play" data-id="${esc(t.id)}" aria-label="${esc(playing ? L('Ferma la moviola') : L('Fai scorrere i turni'))}"${tipAttr(playing ? L('Ferma la moviola') : L('Fai scorrere i turni'), L('Un turno ogni {0} secondi. Anche con Spazio sul cursore.', '1,5'))}>${playing ? '❚❚' : '▶'}</button><button data-rpx="next" data-id="${esc(t.id)}" ${i === n - 1 ? 'disabled' : ''} aria-label="${esc(L('Turno dopo'))}">▶</button><button data-rpx="last" data-id="${esc(t.id)}" ${i === n - 1 ? 'disabled' : ''} aria-label="${esc(L('Ultimo turno'))}">⇥</button></span>`;
    const head = `<div class="rp-head"><span class="rp-title grow"><span class="ic">◉</span> ${L('Moviola')} <span class="faint small">· ${L('turno {0} di {1}', i + 1, n)}</span> <span class="qi"${tipAttr(L('Moviola della task'), L('Scorri i turni dell\'agente per capire dove ha preso la strada sbagliata: per ogni turno la richiesta, i file cambiati e il codice com\'era, dal punto di ripristino salvato prima del turno. Frecce ← → sul cursore, Spazio per farla scorrere.'))}>?</span></span>${ctl}</div>`;
    const track = `<div class="rp-track" tabindex="0" role="slider" data-id="${esc(t.id)}" aria-label="${esc(L('Moviola della task'))}" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${i + 1}" aria-valuetext="${esc(L('Turno {0} di {1}', i + 1, n) + (x.prompt ? ': ' + rpClip(x.prompt, 80) : ''))}"><div class="rp-rail"></div><div class="rp-fill" style="width:${pos(i).toFixed(2)}%"></div>${ticks}<div class="rp-knob" style="left:${pos(i).toFixed(2)}%"></div></div>
      <div class="rp-axis"><span>${esc(rpDay(S[0].at))}</span><span>${n > 1 ? esc(rpDay(S[n - 1].at)) : ''}</span></div>`;
    // la scheda del turno scelto
    const meta = [`<b>${L('Turno {0}', i + 1)}</b>`, esc(rpDay(s.at)), x.dur != null ? esc(tlDur(x.dur)) : '', x.tokens ? esc(L('{0} token', fmtTok(x.tokens))) : '',
      s.tests ? `<span class="c-${s.tests === 'ok' ? 'green' : 'red'}">● ${s.tests === 'ok' ? L('test verdi') : L('test rossi')}</span>` : '',
      s.errors ? `<span class="c-amber">${L('{0} errori', s.errors)}</span>` : '',
      s.point ? `<span class="c-violet"${tipAttr(L('Punto di ripristino'), s.shared ? L('Lo stesso del turno prima: quel turno non ha cambiato file.') : L('Salvato prima di questo turno, alle {0}.', rpTime(s.point.at)))}>⟲ ${L('punto delle {0}', rpTime(s.point.at))}</span>` : ''].filter(Boolean).join('<span class="faint">·</span>');
    let files = '';
    const ch = rpChanged(t, s, i);
    if (s.point && s.after) {
      if (ch === null) files = `<div class="faint small" style="margin-top:8px">${L('Leggo i file cambiati…')}</div>`;
      else if (ch.error) files = `<div class="faint small" style="margin-top:8px">${esc(ch.error)}</div>`;
      else if (!ch.files.length) files = `<div class="faint small" style="margin-top:8px">${s.after === 'now' ? L('Nessun file diverso da adesso.') : L('Questo turno non ha cambiato file.')}</div>`;
      else files = `<div class="small muted" style="margin-top:8px">${s.after === 'now' ? L('Cambiati da allora (è l\'ultimo turno):') : L('Cambiati in questo turno:')}</div>${rpFileRows(t, s, i, ch.files)}`;
    } else {
      const ed = (x.files || []).filter(f => f.kind === 'edit');
      if (ed.length) files = `<div class="small muted" style="margin-top:8px">${L('Modificati secondo il trascritto:')}</div><div class="tlx-files">${ed.map(f => `<button class="chip btnchip mono" data-act="tlOpen" data-id="${esc(t.id)}" data-arg="${esc(f.file)}"><span class="c-blue">✎</span>${esc(f.file)}</button>`).join('')}</div>`;
      if (s.point && !s.after) files += `<div class="faint small" style="margin-top:6px">${L('Il turno dopo non ha un punto di ripristino: il confronto si può fare solo con adesso.')}</div>`;
    }
    const open = t.st !== 'merged' && t.worktree;
    const acts = s.point && open ? `<div class="rp-acts">${s.after ? `<button class="btn small" data-rpx="diff" data-id="${esc(t.id)}"${tipAttr(L('Prima ↔ dopo il turno'), L('I file cambiati in questo turno, nella vista confronto: dal punto di questo turno a quello del turno dopo.'))}>⇄ ${L('Prima ↔ dopo')}</button>` : ''}<button class="btn small" data-rpx="now" data-id="${esc(t.id)}"${tipAttr(L('Prima del turno ↔ adesso'), L('Tutto quello che è cambiato da prima di questo turno a oggi.'))}>⇥ ${L('↔ adesso')}</button><button class="btn small" data-act="cpRestore" data-id="${esc(t.id)}" data-arg="${s.point.n}"${tipAttr(L('Torna a questo punto'), L('Riporta i file della task come erano prima di questo turno, dopo una conferma. Prima salva un punto dello stato attuale, così puoi tornare indietro. Ramo e commit non cambiano.'))}>⟲ ${L('Torna a questo punto')}</button></div>` : '';
    const why = s.point ? (s.uncertain && s.note ? `<div class="rp-why">⚠ ${esc(s.note)}</div>` : '') : `<div class="rp-why">⚠ ${esc(s.note || L('Nessun punto di ripristino per questo turno.'))}</div>`;
    const card = `<div class="rp-card" aria-live="polite"><div class="rp-meta">${meta}</div><div class="rp-req"><span class="c-amber">↪</span>${x.prompt ? esc(x.prompt) : `<span class="faint">${L('Inizio della sessione non letto')}</span>`}</div>${x.say ? `<div class="rp-say">❝ ${esc(rpClip(x.say, 300))}</div>` : ''}${why}${files}${acts}</div>`;
    const miss = rpMiss[t.id] ? `<div class="rp-miss">${L('Il turno cercato ({0}) non è fra quelli della cronologia: è in una sessione precedente o più vecchio degli ultimi turni letti.', esc(rpDay(rpMiss[t.id])))} <button class="btn small" data-rpx="miss" data-id="${esc(t.id)}">${L('Ho capito')}</button></div>` : '';
    const legend = `<div class="rp-legend"><span><i style="background:var(--blue)"></i>${L('file cambiati (altezza)')}</span><span><i style="background:var(--green)"></i>${L('test verdi')}</span><span><i style="background:var(--red)"></i>${L('test rossi')}</span><span><i style="background:var(--amber)"></i>${L('errori')}</span><span><i style="background:repeating-linear-gradient(135deg,var(--faint) 0 2px,transparent 2px 4px)"></i>${L('senza punto di ripristino')}</span></div>`;
    return `<div class="rp">${head}${track}${legend}${miss}${card}</div>`;
  }

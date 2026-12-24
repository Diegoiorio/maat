// Pannello di Maat Studio — ricerca nelle conversazioni: le parole dette (tu e l'agente) nelle sessioni di tutte le
// task del progetto, anche quelle unite, e nelle specifiche. La ricerca la fa l'estensione (lib/search.js: messaggio
// «search», risposta «searchResults»); qui solo la casella nella scheda Attività, la sezione «Nelle conversazioni»
// della tavolozza (Ctrl+K) e l'apertura di un risultato: la task alla scheda Cronologia, con la moviola su quel turno.
'use strict';
  const CV_MIN = 3, CV_WAIT = 220;
  // per la casella (box) e per la tavolozza (pal): l'ultima richiesta e i suoi risultati
  const cvState = { box: { q: '', seq: 0, hits: null, busy: false, total: 0, truncated: false, ms: 0, project: null }, pal: { q: '', seq: 0, hits: null, busy: false } };
  let cvSeq = 0;
  const cvTimers = {};
  const cvLen = q => String(q || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '').length;

  (function cvStyle() {
    const st = document.createElement('style');
    st.textContent = `.cvs{margin-top:12px}.cvs .hx{display:flex;align-items:center;gap:6px}.cvs-in{position:relative}.cvs-in input{width:100%;padding:8px 10px 8px 30px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--text);font:inherit}
.cvs-in input:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 2px color-mix(in srgb,var(--blue) 25%,transparent)}.cvs-in .ic{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--faint)}
.cvr{list-style:none;margin:8px 0 0;padding:0}.cvr>li{padding:8px 6px;border-top:1px solid var(--line);cursor:pointer;border-radius:6px}.cvr>li:hover{background:var(--bg3)}
.cvr .cvh{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}.cvr .cvx{margin-top:3px;font-size:12px;line-height:1.45;color:var(--muted)}
mark.cvm{background:color-mix(in srgb,var(--amber) 32%,transparent);color:var(--text);border-radius:3px;padding:0 1px}
.cvr .tlx-files{margin-top:4px}.cvr .chip{padding:1px 7px;font-size:10.5px}.cv-who{font-size:10.5px;padding:0 6px;border-radius:8px;border:1px solid var(--line);color:var(--muted)}
.pali .cvx{display:block;font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;
    if (document.head) document.head.appendChild(st);
  })();

  // Chiede la ricerca all'estensione, poco dopo l'ultima lettera; sotto le 3 lettere niente.
  function cvAsk(scope, q, project) {
    const S = cvState[scope];
    S.q = q; S.project = project || null;
    clearTimeout(cvTimers[scope]);
    if (cvLen(q) < CV_MIN) { S.hits = null; S.busy = false; S.seq = ++cvSeq; return false; }
    S.busy = true;
    cvTimers[scope] = setTimeout(() => { S.seq = ++cvSeq; send('search', { q, project: project || '*', scope, seq: S.seq, limit: scope === 'pal' ? 8 : 30 }); }, CV_WAIT);
    return true;
  }

  const cvWhen = at => (at ? new Date(at).toLocaleString(loc(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const cvSnippet = parts => (parts || []).map(x => (x.hl ? `<mark class="cvm">${esc(x.t)}</mark>` : esc(x.t))).join('');
  function cvMeta(h, many) {
    return [h.kind === 'spec' ? L('Specifica') : h.turn ? L('turno {0}', h.turn) : '', cvWhen(h.at), many ? h.projectName : '', h.merged ? L('unita') : ''].filter(Boolean).map(esc).join(' · ');
  }
  function cvHitHtml(h, k, scope, many) {
    const who = h.kind === 'spec' ? '' : `<span class="cv-who">${h.role === 'user' ? L('tu') : L('agente')}</span>`;
    const files = (h.files || []).length ? `<div class="tlx-files">${h.files.slice(0, 6).map(f => `<span class="chip mono"><span class="c-blue">✎</span>${esc(f)}</span>`).join('')}${h.files.length > 6 ? `<span class="faint small">+${h.files.length - 6}</span>` : ''}</div>` : '';
    return `<li data-cv="${k}" data-cvs="${scope}"><div class="cvh"><b>${h.kind === 'spec' ? '✎ ' : ''}${esc(h.title || '')}</b>${who}<span class="faint small">${cvMeta(h, many)}</span></div><div class="cvx">${cvSnippet(h.snippet)}</div>${files}</li>`;
  }
  function cvResults(scope) {
    const S = cvState[scope];
    if (cvLen(S.q) < CV_MIN) return `<div class="faint small" style="margin-top:6px">${L('Almeno {0} lettere. Cerca nelle richieste e nelle risposte delle sessioni di tutte le task, anche unite, e nelle specifiche. Niente esce dal computer.', CV_MIN)}</div>`;
    if (!S.hits) return `<div class="faint small" style="margin-top:6px">${L('Cerco nelle conversazioni…')}</div>`;
    if (!S.hits.length) return `<div class="muted small" style="margin-top:6px">${L('Nessuna conversazione con queste parole.')}</div>`;
    const many = new Set(S.hits.map(h => h.project)).size > 1;
    return `<ul class="cvr">${S.hits.map((h, k) => cvHitHtml(h, k, scope, many)).join('')}</ul><div class="faint small" style="margin-top:4px">${S.truncated ? L('I primi {0} di {1} risultati.', S.hits.length, S.total) : L('{0} risultati', S.hits.length)}${S.ms != null ? ` · ${S.ms} ms` : ''}</div>`;
  }

  // La casella nella scheda Attività del progetto.
  function convoSearchBox(p) {
    const S = cvState.box;
    if (S.project && S.project !== p.repo) { S.q = ''; S.hits = null; S.project = p.repo; }
    return `<div class="panel cvs"><h2 class="hx">${L('Cerca nelle conversazioni')} <span class="qi"${tipAttr(L('Cerca nelle conversazioni'), L('Le parole dette da te e dall\'agente nelle sessioni di tutte le task di questo progetto, anche quelle già unite (finché i trascritti ci sono), e nelle specifiche. Senza maiuscole né accenti. Un clic apre la task su quel turno. Anche da Ctrl+K.'))}>?</span></h2>
      <div class="cvs-in"><span class="ic">⌕</span><input id="cvq" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(L('Per esempio: dove abbiamo deciso il formato delle date?'))}" value="${esc(S.q)}" data-project="${esc(p.repo)}"></div>
      <div id="cvr">${cvResults('box')}</div></div>`;
  }

  // Apre un risultato: la task alla Cronologia con la moviola sul turno; una specifica dove si legge.
  function cvOpen(h) {
    if (!h) return;
    if (h.kind === 'turn' && h.task) return rpJump(h.project, h.task, h.at);
    if (h.project) selProject = h.project;
    if (h.draft) { selDraft = h.draft; view = 'draft'; }
    else if (h.task) { selTask = h.task; dtab = 'spec'; if (!['flow', 'merge', 'prev', 'overview'].includes(view)) view = 'flow'; }
    document.getElementById('main').__force = true;
    const d = document.getElementById('detail'); if (d) d.__force = true;
    render();
  }

  // «Nelle conversazioni» nella tavolozza: dopo i risultati rapidi, da 3 lettere.
  function palConvoAsk(q) { const p = proj(); cvAsk('pal', q, p ? p.repo : '*'); }
  function palConvoItems(q) {
    const S = cvState.pal;
    if (cvLen(q) < CV_MIN || S.q !== q) return [];
    const g = 'Nelle conversazioni', gl = L('Nelle conversazioni');
    if (!S.hits) return [{ g, gl, conv: true, label: L('Cerco nelle conversazioni…'), icon: '⌕', run: () => {} }];
    if (!S.hits.length) return [{ g, gl, conv: true, label: L('Nessuna conversazione con queste parole.'), icon: '⌕', run: () => {} }];
    const many = new Set(S.hits.map(h => h.project)).size > 1;
    return S.hits.map(h => ({ g, gl, conv: true, label: h.title, icon: h.kind === 'spec' ? '✎' : '❝', html: `<b>${esc(h.title || '')}</b> <span class="faint small">${cvMeta(h, many)}</span><span class="cvx">${cvSnippet(h.snippet)}</span>`, run: () => cvOpen(h) }));
  }

  window.addEventListener('message', e => {
    const m = e.data || {};
    if (m.type !== 'searchResults') return;
    const S = cvState[m.scope];
    if (!S || m.seq !== S.seq) return; // una risposta vecchia: ne è già partita un'altra
    Object.assign(S, { hits: m.hits || [], total: m.total || 0, truncated: !!m.truncated, ms: m.ms, busy: false });
    if (m.scope === 'pal') { if (typeof pal !== 'undefined' && pal) drawPalette(); return; }
    const el = document.getElementById('cvr');
    if (el) el.innerHTML = cvResults('box'); // senza ridisegnare il resto: il cursore resta nella casella
  });
  document.addEventListener('input', e => {
    const el = e.target;
    if (!el || el.id !== 'cvq') return;
    cvAsk('box', el.value, el.dataset && el.dataset.project);
    const r = document.getElementById('cvr'); if (r) r.innerHTML = cvResults('box');
  });
  // prima del gestore generale dei clic (events.js, caricato dopo)
  document.addEventListener('click', e => {
    const li = e.target && e.target.closest && e.target.closest('[data-cv]');
    if (!li) return;
    e.stopImmediatePropagation();
    const S = cvState[li.dataset.cvs || 'box'];
    cvOpen(S.hits && S.hits[Number(li.dataset.cv)]);
  });

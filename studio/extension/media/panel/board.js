// Pannello di Maat Studio — la lavagna delle task: colonne per stato, schede trascinabili solo dove c'è un'azione vera.
'use strict';
  // ---------- lavagna ----------
  // Le colonne, da sinistra: lo stato lo decide il lavoro di Claude, non lo spostamento. L'unico spostamento che fa
  // qualcosa è da «Pronte da unire» a «Unite»: apre la solita conferma dell'unione.
  const BCOLS = [
    ['run', 'In corso', 'Claude ci lavora adesso.'],
    ['you', 'Aspettano te', 'Claude ha delle domande: rispondi e la task riparte.'],
    ['stop', 'Ferme', 'Sessioni chiuse, senza attività da un po\', in attesa di un\'altra task o proposte superate.'],
    ['done', 'Pronte da unire', 'Fatte: trascinale su «Unite» (o premi «Unisci…») per unirle, con la solita conferma.'],
    ['merged', 'Unite', 'Le ultime unite, negli ultimi 7 giorni.'],
  ];
  const BOARD_RECENT = 7 * 86400000, BOARD_MERGED_MAX = 8;
  const BCOLOR = { run: 'blue', you: 'amber', stop: 'red', done: 'green', merged: 'green' };
  // La colonna di una task.
  function boardCol(t) {
    if (t.st === 'merged') return 'merged';
    if (t.altState === 'superseded') return 'stop';
    if (t.st === 'you') return 'you';
    if (t.st === 'stop' || t.st === 'block' || (t.st === 'run' && t.idleMin)) return 'stop';
    if (t.st === 'done') return 'done';
    return 'run';
  }
  // Le task del progetto per colonna; le unite solo le recenti, dalla più nuova.
  function boardColumns(p, now) {
    const at = now || Date.now();
    const cols = Object.fromEntries(BCOLS.map(c => [c[0], []]));
    for (const t of p.tasks) {
      const c = boardCol(t);
      if (c === 'merged' && !(t.mergedAt && at - t.mergedAt <= BOARD_RECENT)) continue;
      cols[c].push(t);
    }
    cols.merged.sort((a, b) => (b.mergedAt || 0) - (a.mergedAt || 0)).splice(BOARD_MERGED_MAX);
    const rank = { you: 0, stop: 1, run: 2, block: 3, done: 4 };
    for (const k of ['run', 'you', 'stop', 'done']) cols[k].sort((a, b) => (rank[a.st] - rank[b.st]) || (b.percent || 0) - (a.percent || 0));
    return cols;
  }
  // Si può lasciare la task t sulla colonna to? { ok, act } se c'è un'azione vera; altrimenti { ok: false, why }.
  function boardDrop(t, to) {
    if (!t) return { ok: false, why: '' };
    const from = boardCol(t);
    if (from === to) return { ok: false, same: true, why: '' };
    if (to === 'merged') {
      if (from !== 'done') return { ok: false, why: L('Si unisce solo una task pronta: prima deve arrivare in «Pronte da unire».') };
      if (t.altState) return { ok: false, why: L('È una delle proposte per la stessa richiesta: prima confrontale e scegli quale tenere.') };
      return { ok: true, act: 'merge' };
    }
    if (to === 'done') return { ok: false, why: byEngine(t, L('Una task diventa pronta da sola, quando Claude finisce e i controlli passano: non serve spostarla.')) };
    const col = BCOLS.find(c => c[0] === to);
    return { ok: false, why: byEngine(t, L('Lo stato lo decide il lavoro di Claude: la task non si sposta a mano in «{0}».', col ? L(col[1]) : to)) };
  }
  // Il colore della scheda: quello impostato sulla task, se valido, altrimenti il colore stabile della task (taskcolor.js),
  // lo stesso della mappa, dell'editor e del terminale; lo stato resta nel pallino.
  function boardTint(t) {
    const c = t.color;
    if (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c)) return c;
    if (typeof c === 'string' && ['blue', 'green', 'amber', 'red', 'violet', 'cyan', 'orange'].includes(c)) return `var(--${c})`;
    return typeof TCOL !== 'undefined' ? tcolor(t) : `var(--${BCOLOR[boardCol(t)] || 'blue'})`;
  }
  function boardTests(t) {
    const last = 'lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0];
    if (!last) return `<span class="btest none"${tipAttr(L('Test'), L('Non ancora eseguiti dal pannello.'))}>⚗ –</span>`;
    if (t.testState === 'stale') return `<span class="btest stale"${tipAttr(L('Test da rifare'), L('Il codice è cambiato dopo l\'ultima esecuzione ({0}, {1}).', last.ok ? L('verdi') : L('rossi'), ago(last.at)))}>⚗ ${L('da rifare')}</span>`;
    return `<span class="btest ${last.ok ? 'ok' : 'ko'}"${tipAttr(last.ok ? L('Test verdi') : L('Test rossi'), `${last.passed != null ? plural(last.passed, L('passato'), L('passati')) + ' · ' : ''}${ago(last.at)}`)}>⚗ ${last.ok ? L('verdi') : L('rossi')}</span>`;
  }
  function boardTokens(p, t) {
    const u = p.usage && (p.usage.tasks || []).find(r => r.key === 't:' + t.id);
    const n = u ? u.total : t.live && t.live.tokens ? t.live.tokens.total : 0;
    return n ? `<span class="btok"${tipAttr(L('Token'), L('Usati dalla sessione della task, letti dai trascritti locali.'))}>${fmtTok(n)} ${L('token')}</span>` : '';
  }
  function boardCard(p, t) {
    const c = boardCol(t), st = ds(t), merged = c === 'merged';
    const sub = merged ? L('unita {0}', ago(t.mergedAt)) : t.idleMin && t.st === 'run' ? L('nessuna attività da {0} min', t.idleMin) : `${L(PHASES[t.at])} · ${pctT(t)}`;
    const btn = c === 'done' && !t.altState ? `<button class="btn small primary" data-act="merge" data-id="${esc(t.id)}">${L('Unisci…')}</button>`
      : c === 'you' ? `<button class="btn small warn" data-act="select" data-id="${esc(t.id)}" data-tab="questions" data-view="board">${L('Rispondi')}</button>`
      : t.altState === 'choose' ? `<button class="btn small" data-act="select" data-id="${esc(t.id)}" data-view="board">${L('Confronta')}</button>` : '';
    const sel = t.id === selTask ? ' sel' : '';
    return `<div class="bcard${sel}${merged ? ' bmerged' : ''}" data-act="select" data-id="${esc(t.id)}" data-view="board" data-bcard="${esc(t.id)}" data-project="${esc(p.repo)}" draggable="${merged ? 'false' : 'true'}" tabindex="0" role="button" aria-label="${esc(`${t.title} · ${L(STLABEL[st] || st)} · ${sub}`)}" style="--tc:${boardTint(t)}">
      <div class="bch"><span class="dot s-${st}"></span>${typeof TCOL !== 'undefined' ? tchip(t) : ''}<b class="grow ell" title="${esc(t.title)}">${esc(t.title)}</b></div>
      <div class="small muted ell">${esc(sub)}</div>
      ${merged ? '' : pbarT(t, 'thin')}
      <div class="bcf">${merged ? '' : boardTests(t)}${boardTokens(p, t)}<span class="grow"></span>${btn}</div></div>`;
  }
  const BEMPTY = { run: 'Nessuna task al lavoro.', you: 'Nessuna domanda: Claude non aspetta te.', stop: 'Nessuna task ferma.', done: 'Niente da unire, per ora.', merged: 'Nessuna unione negli ultimi 7 giorni.' };
  function boardView(p) {
    if (!p.tasks.length) return emptyProject(p);
    const cols = boardColumns(p);
    return `<div class="bhint faint small">${L('Clic o Invio apre la task · frecce per spostarti fra le schede · trascina una task pronta su «Unite» per unirla, con la solita conferma')}</div>
      <div class="board" id="board">${BCOLS.map(([k, label, tip]) => `<section class="bcol c-${k}" data-bcol="${k}" aria-label="${esc(L(label))}">
        <header${tipAttr(L(label), L(tip))}><span class="bdot" style="background:var(--${BCOLOR[k]})"></span><b>${L(label)}</b><span class="count">${cols[k].length}</span></header>
        <div class="bwhy" aria-live="polite"></div>
        <div class="blist">${cols[k].map(t => boardCard(p, t)).join('') || `<div class="bempty">${L(BEMPTY[k])}</div>`}</div></section>`).join('')}</div>`;
  }

  // ---------- trascinamento ----------
  let boardDrag = null, boardWhy = ''; // la task che si sta trascinando; il perché dell'ultima colonna che la rifiuta
  const bcolOf = el => el && el.closest ? el.closest('[data-bcol]') : null;
  function boardMark(colEl, res) {
    if (!colEl) return;
    colEl.classList.toggle('drop-ok', !!res.ok);
    colEl.classList.toggle('drop-no', !res.ok && !res.same);
    const w = colEl.querySelector('.bwhy'); if (w) w.textContent = res.ok ? L('Lascia qui per unirla: prima chiedo conferma.') : res.why || '';
  }
  function boardUnmark() { for (const c of document.querySelectorAll('[data-bcol]')) { c.classList.remove('drop-ok', 'drop-no'); const w = c.querySelector('.bwhy'); if (w) w.textContent = ''; } }
  document.addEventListener('dragstart', e => {
    const c = e.target && e.target.closest && e.target.closest('[data-bcard]');
    if (!c) return;
    boardDrag = c.dataset.bcard;
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', boardDrag); } catch { /* alcune webview non lo permettono */ } }
    if (c.classList) c.classList.add('dragging');
  });
  document.addEventListener('dragover', e => {
    if (!boardDrag) return;
    const col = bcolOf(e.target); if (!col) return;
    const res = boardDrop(task(boardDrag), col.dataset.bcol);
    if (res.ok) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; } else if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    boardWhy = res.ok ? '' : res.why || '';
    boardMark(col, res);
  });
  document.addEventListener('dragleave', e => { const col = bcolOf(e.target); if (col && col.classList && !(e.relatedTarget && col.contains && col.contains(e.relatedTarget))) { col.classList.remove('drop-ok', 'drop-no'); } });
  // Il rilascio: l'azione se c'è, altrimenti il perché in un avviso. Ritorna il risultato (per i test).
  function boardRelease(id, to) {
    const t = task(id), res = boardDrop(t, to);
    if (res.ok && res.act === 'merge') act('merge', t.id, null, projOfTask(t.id).repo);
    else if (res.why) toast(res.why, 5000);
    return res;
  }
  document.addEventListener('drop', e => {
    if (!boardDrag) return;
    const col = bcolOf(e.target), id = boardDrag;
    boardDrag = null; boardWhy = '';
    if (!col) return;
    e.preventDefault();
    boardUnmark();
    boardRelease(id, col.dataset.bcol);
  });
  // rilasciata dove non si può: il browser non manda «drop», il perché arriva qui
  document.addEventListener('dragend', () => { if (boardDrag && boardWhy) toast(boardWhy, 5000); boardDrag = null; boardWhy = ''; boardUnmark(); for (const c of document.querySelectorAll('.bcard.dragging')) c.classList.remove('dragging'); });

  // ---------- tastiera ----------
  // Dal gestore dei tasti (palette.js): frecce fra le schede, Spazio come Invio. true se il tasto era per la lavagna.
  function boardKey(e) {
    const a = document.activeElement;
    if (view !== 'board' || !a || !a.dataset || !a.dataset.bcard || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === ' ') { e.preventDefault(); a.click(); return true; }
    const dir = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[e.key];
    if (!dir) return false;
    e.preventDefault();
    const cols = [...document.querySelectorAll('#board [data-bcol]')].map(c => [...c.querySelectorAll('[data-bcard]')]);
    const ci = cols.findIndex(l => l.includes(a)), ri = ci >= 0 ? cols[ci].indexOf(a) : -1;
    if (ci < 0) return true;
    let next = null;
    if (dir[1]) next = cols[ci][ri + dir[1]];
    else for (let k = ci + dir[0]; k >= 0 && k < cols.length && !next; k += dir[0]) if (cols[k].length) next = cols[k][Math.min(ri, cols[k].length - 1)];
    if (next) next.focus();
    return true;
  }
  // La task della scheda che ha il fuoco, se c'è (per m e r sulla lavagna).
  function boardFocused() { const a = document.activeElement; return a && a.dataset && a.dataset.bcard ? task(a.dataset.bcard) : null; }

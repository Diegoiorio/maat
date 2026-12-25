// Pannello di Maat Studio — piccoli grafici SVG senza librerie: la mappa delle task del progetto, il mini-grafico dei
// token degli ultimi 14 giorni; e i pezzi di «Correggi questo» accanto ai test rossi.
'use strict';
  // ---------- Mappa delle task ----------
  // Le task aperte come nodi colorati per stato, nell'ordine di unione consigliato (numerati); sopra, gli archi:
  // «parte dal ramo di» (blu), «aspetta» (viola), file in comune (arancione tratteggiato, con il numero dei file),
  // tentativi della stessa richiesta (ciano, doppio, «⇄»: uno accanto all'altro, da confrontare).
  // Clic su un nodo: apre la task (data-task). Niente se le task aperte sono meno di 2.
  const MAP_GAP = 124, MAP_PAD = 70, MAP_R = 14;
  function taskMapSvg(p) {
    const open = (p.tasks || []).filter(t => t.st !== 'merged');
    if (open.length < 2) return '';
    const order = (p.order || []).filter(id => open.some(t => t.id === id));
    // le proposte fuori dall'ordine stanno accanto alla prima della loro richiesta
    const nodes = groupAttempts([...order.map(id => open.find(t => t.id === id)), ...open.filter(t => !order.includes(t.id))]).map(x => x.t);
    const idx = new Map(nodes.map((t, i) => [t.id, i]));
    const edges = [];
    for (const t of nodes) {
      if (t.startedFrom && idx.has(t.startedFrom)) edges.push({ kind: 'from', a: t.startedFrom, b: t.id });
      if (t.waitingFor && idx.has(t.waitingFor)) edges.push({ kind: 'wait', a: t.waitingFor, b: t.id });
    }
    // l'unione di prova della coppia (foresight.js): rosso se litigheranno davvero
    for (const l of p.links || []) if (l.kind === 'overlap' && idx.has(l.a) && idx.has(l.b)) edges.push({ kind: 'overlap', a: l.a, b: l.b, files: l.files || [], planned: !!l.planned, pair: pairFor(p, l.a, l.b) });
    for (const t of nodes) {
      const sib = nodes.filter(x => (x.altOf || x.id) === (t.altOf || t.id));
      const i = sib.indexOf(t);
      if (i > 0) edges.push({ kind: 'alt', a: sib[i - 1].id, b: t.id, n: i + 1 });
    }
    const span = e => Math.abs(idx.get(e.a) - idx.get(e.b));
    const hOf = e => Math.min(16 + span(e) * 20, 120);
    const top = Math.max(24, ...edges.map(hOf)) + 18, y0 = top + MAP_R, W = MAP_PAD * 2 + (nodes.length - 1) * MAP_GAP, H = y0 + MAP_R + 40;
    const x = id => MAP_PAD + idx.get(id) * MAP_GAP;
    const title = id => (nodes[idx.get(id)] || {}).title || '';
    const ovIds = new Set(edges.filter(e => e.kind === 'overlap' && !e.planned).flatMap(e => [e.a, e.b]));
    const arcs = edges.map(e => {
      const x1 = x(e.a), x2 = x(e.b), y = y0 - MAP_R - 1, h = hOf(e), mx = (x1 + x2) / 2;
      const tip = e.kind === 'alt' ? L('«{0}» e «{1}» sono tentativi della stessa richiesta: confrontali e tieni il migliore.', title(e.a), title(e.b)) : e.kind === 'overlap' ? (e.planned ? L('«{0}» e «{1}» prevedono di toccare {2}.', title(e.a), title(e.b), e.files.join(', ')) : L('«{0}» e «{1}» toccano {2}.', title(e.a), title(e.b), e.files.join(', ')))
        : e.kind === 'from' ? L('«{0}» parte dal ramo di «{1}».', title(e.b), title(e.a)) : L('«{0}» parte da sola quando «{1}» è unita.', title(e.b), title(e.a));
      const head = e.kind === 'overlap' || e.kind === 'alt' ? '' : `<path class="ah" d="M${x2 - 4} ${y - 7} L${x2} ${y} L${x2 + 4} ${y - 7}"/>`;
      const ps = e.pair && (e.pair.state === 'conflict' || e.pair.state === 'clean') ? e.pair.state : '';
      const mark = e.kind !== 'overlap' ? '' : ps === 'conflict' ? `✕ ${e.files.length}` : ps === 'clean' ? `✓ ${e.files.length}` : `${e.planned ? '○' : '⚠'} ${e.files.length}`;
      const badge = e.kind === 'overlap' ? `<text class="eb" x="${mx}" y="${y - h * 0.75 - 4}" text-anchor="middle">${mark}</text>` : e.kind === 'alt' ? `<text class="eb ea" x="${mx}" y="${y - h * 0.75 - 4}" text-anchor="middle">⇄</text>` : '';
      const full = e.pair ? `${tip}\n${pairLine(p, e.pair)}` : tip;
      return `<g class="me e-${e.kind}${e.planned ? ' planned' : ''}${ps ? ' ' + ps : ''}"><title>${esc(full)}</title><path d="M${x1} ${y} C${x1} ${y - h}, ${x2} ${y - h}, ${x2} ${y}"/>${head}${badge}</g>`;
    }).join('');
    const short = s => (s.length > 18 ? s.slice(0, 17) + '…' : s);
    // una proposta: il suo numero (P1, P2…) e il motore al posto del titolo, uguale per tutte
    const label = t => { const sib = nodes.filter(x => (x.altOf || x.id) === (t.altOf || t.id)); if (sib.length < 2) return short(t.title); const k = sib.indexOf(t) + 1; return `P${k}${t.engine ? ` · ${ENGINE_LABEL[t.engine] || t.engine}` : ''}`; };
    const dots = nodes.map(t => {
      const n = order.indexOf(t.id), cx = x(t.id), st = ds(t);
      const what = [L(STLABEL[st] || st), n >= 0 ? L('n. {0} nell\'ordine di unione', n + 1) : '', ovIds.has(t.id) ? L('file in comune con altre task') : ''].filter(Boolean).join(' · ');
      return `<g class="mn s-${st}${ovIds.has(t.id) ? ' ov' : ''}" data-task="${esc(t.id)}" data-project="${esc(p.repo)}"><title>${esc(t.title)} — ${esc(what)}</title><circle class="mring" cx="${cx}" cy="${y0}" r="${MAP_R + 4}" style="--tc:${tcolor(t)}"/><circle cx="${cx}" cy="${y0}" r="${MAP_R}"/><text class="mnum" x="${cx}" y="${y0 + 4}" text-anchor="middle">${n >= 0 ? n + 1 : '·'}</text><text class="ml" x="${cx}" y="${y0 + MAP_R + 16}" text-anchor="middle">${esc(label(t))}</text><text class="mlini" x="${cx}" y="${y0 + MAP_R + 29}" text-anchor="middle" style="--tc:${tcolor(t)}">${esc(TCOL.taskInitials(t.title))}</text></g>`;
    }).join('');
    const nOv = edges.filter(e => e.kind === 'overlap').length, nAlt = edges.filter(e => e.kind === 'alt').length, nDep = edges.length - nOv - nAlt;
    const aria = L('Mappa di {0} task: {1} collegamenti tra rami, {2} sovrapposizioni di file', nodes.length, nDep, nOv);
    return `<svg class="tmsvg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${arcs}${dots}</svg>`;
  }
  function taskMap(p) {
    const svg = taskMapSvg(p);
    if (!svg) return '';
    // fino a ~1400 px la mappa si restringe e sta tutta nel riquadro; più larga scorre, e lo si dice
    const W = Number((/ width="(\d+)"/.exec(svg) || [])[1]) || 0, scrolls = W > 1400;
    const legend = `<div class="dlegend faint small"><span><i class="sw lg-from"></i>${L('parte dal ramo di')}</span><span><i class="sw lg-wait"></i>${L('aspetta')}</span><span><i class="sw lg-ov"></i>${L('file in comune')}</span>${pairsOf(p).some(x => x.state === 'conflict') ? `<span><i class="sw lg-cf"></i>${L('conflitto previsto')}</span>` : ''}${(p.tasks || []).some(t => t.st !== 'merged' && (t.alts || []).length) ? `<span><i class="sw lg-alt"></i>${L('tentativi a confronto')}</span>` : ''}<span>①${L('ordine di unione')}</span></div>`;
    return `<div class="panel tmap" style="margin-top:14px"><h2 class="hx">${L('Mappa delle task')} <span class="qi"${tipAttr(L('Mappa delle task'), L('Le task aperte, nell\'ordine di unione consigliato. Il colore è lo stato; gli archi dicono da quale ramo parte una task, chi aspetta chi e quali toccano gli stessi file. Clic su un nodo per aprire la task.'))}>?</span></h2><div class="tmapw${scrolls ? ' scrolls' : ''}" tabindex="0" role="region" aria-label="${L('Mappa delle task')}">${svg}</div>${scrolls ? `<div class="faint small tmap-more">${L('Scorri a destra per vedere tutte le task →')}</div>` : ''}${legend}</div>`;
  }

  // ---------- Mini-grafico dei token ----------
  // daily: [{ day: 'AAAA-MM-GG', n }], dal più vecchio a oggi (lib/usage.js summarize). Niente se è tutto zero.
  function tokenSpark(daily) {
    const d = Array.isArray(daily) ? daily : [];
    const max = Math.max(0, ...d.map(x => x.n || 0));
    if (d.length < 2 || !max) return '';
    const W = 140, H = 30, step = (W - 4) / (d.length - 1);
    const pts = d.map((x, i) => [2 + i * step, H - 3 - ((x.n || 0) / max) * (H - 7)].map(v => +v.toFixed(1)));
    const line = pts.map(q => q.join(',')).join(' ');
    const area = `M${pts[0][0]},${H - 1} L${line.replace(/ /g, ' L')} L${pts[pts.length - 1][0]},${H - 1} Z`;
    const peak = d.reduce((b, x) => ((x.n || 0) > (b.n || 0) ? x : b), d[0]), last = d[d.length - 1];
    const label = L('Token negli ultimi {0} giorni: massimo {1} il {2}, oggi {3}', d.length, fmtTok(peak.n), peak.day, fmtTok(last.n || 0));
    const list = d.map(x => `${x.day}: ${fmtTok(x.n || 0)}`).join('\n');
    const [lx, ly] = pts[pts.length - 1];
    return `<svg class="spark-tok" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><title>${esc(label + '\n' + list)}</title><path class="sa" d="${area}"/><polyline class="sl" points="${line}"/><circle class="sd" cx="${lx}" cy="${ly}" r="2.5"/></svg>`;
  }

  // ---------- «Correggi questo» accanto ai test rossi ----------
  // Crea una task con la coda dell'uscita e i test falliti (estensione: fixTests / fixCombined, lib/fix.js).
  function fixTestsBtn(t, r) {
    if (!r || r.ok || t.st === 'merged') return '';
    return ` <button class="btn small fixbtn" data-act="fixTests" data-id="${esc(t.id)}" data-arg="${esc(r.suite || '')}"${tipAttr(L('Fai correggere a Claude'), t.worktree ? L('Lo chiede a Claude nella stessa task, con i nomi dei test falliti e le ultime righe dell\'uscita. La task torna al lavoro qui; poi rifai i test.') : L('La task non ha più la cartella: crea una task che corregge questi test. Prima ti chiede conferma.'))}>${t.worktree ? '↻' : '✚'} ${L('Fai correggere a Claude')}</button>`;
  }
  function fixCombinedBtn(l) {
    if (!l || l.ok || l.stoppedAt) return '';
    return ` <button class="btn small fixbtn" data-act="fixCombined"${tipAttr(L('Correggi questo'), L('Crea una task che corregge i test rossi della prova insieme: con la coda dell\'uscita e i nomi dei test falliti. Prima ti chiede conferma.'))}>✚ ${L('Correggi questo')}</button>`;
  }
  // Nessun test ancora eseguito su questa task: cosa fare, con il pulsante giusto.
  function noTestsHint(t, p) {
    if (!t.worktree || t.st === 'merged') return '';
    const has = (p.testSuites || []).some(s => s.enabled) || p.testCommand;
    return `<div class="emptyline small">${has ? L('Nessun test eseguito su questo codice: eseguili prima di unire.') : L('Nessun comando dei test: impostalo e Maat Studio li eseguirà nella cartella della task.')}</div>`;
  }

// Pannello di Maat Studio — piccoli grafici SVG senza librerie: la mappa delle task del progetto, il mini-grafico dei
// token degli ultimi 14 giorni; e i pezzi di «Correggi questo» accanto ai test rossi.
'use strict';
  // ---------- Mappa delle task ----------
  // Le task aperte come nodi colorati per stato, nell'ordine di unione consigliato (numerati); sopra, gli archi:
  // «parte dal ramo di» (blu), «aspetta» (viola), file in comune (arancione tratteggiato, con il numero dei file).
  // Clic su un nodo: apre la task (data-task). Niente se le task aperte sono meno di 2.
  const MAP_GAP = 124, MAP_PAD = 70, MAP_R = 14;
  function taskMapSvg(p) {
    const open = (p.tasks || []).filter(t => t.st !== 'merged');
    if (open.length < 2) return '';
    const order = (p.order || []).filter(id => open.some(t => t.id === id));
    const nodes = [...order.map(id => open.find(t => t.id === id)), ...open.filter(t => !order.includes(t.id))];
    const idx = new Map(nodes.map((t, i) => [t.id, i]));
    const edges = [];
    for (const t of nodes) {
      if (t.startedFrom && idx.has(t.startedFrom)) edges.push({ kind: 'from', a: t.startedFrom, b: t.id });
      if (t.waitingFor && idx.has(t.waitingFor)) edges.push({ kind: 'wait', a: t.waitingFor, b: t.id });
    }
    for (const l of p.links || []) if (l.kind === 'overlap' && idx.has(l.a) && idx.has(l.b)) edges.push({ kind: 'overlap', a: l.a, b: l.b, files: l.files || [], planned: !!l.planned });
    const span = e => Math.abs(idx.get(e.a) - idx.get(e.b));
    const hOf = e => Math.min(16 + span(e) * 20, 120);
    const top = Math.max(24, ...edges.map(hOf)) + 18, y0 = top + MAP_R, W = MAP_PAD * 2 + (nodes.length - 1) * MAP_GAP, H = y0 + MAP_R + 30;
    const x = id => MAP_PAD + idx.get(id) * MAP_GAP;
    const title = id => (nodes[idx.get(id)] || {}).title || '';
    const ovIds = new Set(edges.filter(e => e.kind === 'overlap' && !e.planned).flatMap(e => [e.a, e.b]));
    const arcs = edges.map(e => {
      const x1 = x(e.a), x2 = x(e.b), y = y0 - MAP_R - 1, h = hOf(e), mx = (x1 + x2) / 2;
      const tip = e.kind === 'overlap' ? (e.planned ? L('«{0}» e «{1}» prevedono di toccare {2}.', title(e.a), title(e.b), e.files.join(', ')) : L('«{0}» e «{1}» toccano {2}.', title(e.a), title(e.b), e.files.join(', ')))
        : e.kind === 'from' ? L('«{0}» parte dal ramo di «{1}».', title(e.b), title(e.a)) : L('«{0}» parte da sola quando «{1}» è unita.', title(e.b), title(e.a));
      const head = e.kind === 'overlap' ? '' : `<path class="ah" d="M${x2 - 4} ${y - 7} L${x2} ${y} L${x2 + 4} ${y - 7}"/>`;
      const badge = e.kind === 'overlap' ? `<text class="eb" x="${mx}" y="${y - h * 0.75 - 4}" text-anchor="middle">${e.planned ? '○' : '⚠'} ${e.files.length}</text>` : '';
      return `<g class="me e-${e.kind}${e.planned ? ' planned' : ''}"><title>${esc(tip)}</title><path d="M${x1} ${y} C${x1} ${y - h}, ${x2} ${y - h}, ${x2} ${y}"/>${head}${badge}</g>`;
    }).join('');
    const short = s => (s.length > 18 ? s.slice(0, 17) + '…' : s);
    const dots = nodes.map(t => {
      const n = order.indexOf(t.id), cx = x(t.id), st = ds(t);
      const what = [L(STLABEL[st] || st), n >= 0 ? L('n. {0} nell\'ordine di unione', n + 1) : '', ovIds.has(t.id) ? L('file in comune con altre task') : ''].filter(Boolean).join(' · ');
      return `<g class="mn s-${st}${ovIds.has(t.id) ? ' ov' : ''}" data-task="${esc(t.id)}" data-project="${esc(p.repo)}"><title>${esc(t.title)} — ${esc(what)}</title><circle cx="${cx}" cy="${y0}" r="${MAP_R}"/><text class="mnum" x="${cx}" y="${y0 + 4}" text-anchor="middle">${n >= 0 ? n + 1 : '·'}</text><text class="ml" x="${cx}" y="${y0 + MAP_R + 16}" text-anchor="middle">${esc(short(t.title))}</text></g>`;
    }).join('');
    const nOv = edges.filter(e => e.kind === 'overlap').length, nDep = edges.length - nOv;
    const aria = L('Mappa di {0} task: {1} collegamenti tra rami, {2} sovrapposizioni di file', nodes.length, nDep, nOv);
    return `<svg class="tmsvg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${arcs}${dots}</svg>`;
  }
  function taskMap(p) {
    const svg = taskMapSvg(p);
    if (!svg) return '';
    const legend = `<div class="dlegend faint small"><span><i class="sw lg-from"></i>${L('parte dal ramo di')}</span><span><i class="sw lg-wait"></i>${L('aspetta')}</span><span><i class="sw lg-ov"></i>${L('file in comune')}</span><span>① ${L('ordine di unione')}</span></div>`;
    return `<div class="panel tmap" style="margin-top:14px"><h4>${L('Mappa delle task')} <span class="qi"${tipAttr(L('Mappa delle task'), L('Le task aperte, nell\'ordine di unione consigliato. Il colore è lo stato; gli archi dicono da quale ramo parte una task, chi aspetta chi e quali toccano gli stessi file. Clic su un nodo per aprire la task.'))}>?</span></h4><div class="tmapw">${svg}</div>${legend}</div>`;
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
    return ` <button class="btn small fixbtn" data-act="fixTests" data-id="${esc(t.id)}" data-arg="${esc(r.suite || '')}"${tipAttr(L('Correggi questo'), L('Crea una task che corregge questi test: con la coda dell\'uscita e i nomi dei test falliti. Prima ti chiede conferma.'))}>✚ ${L('Correggi questo')}</button>`;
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

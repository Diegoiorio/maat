// Pannello di Maat Studio — conflitti visti in anticipo (coppie di task provate insieme in sottofondo, lib/conflicts.js)
// e rischio delle modifiche di una task (lib/risk.js): i pezzi usati da mappa, panoramica, Unioni, «Da fare per te» e File.
'use strict';
  // ---------- conflitti fra coppie di task ----------
  function pairsOf(p) { return (p && p.conflicts && Array.isArray(p.conflicts.pairs)) ? p.conflicts.pairs : []; }
  function pairFor(p, a, b) { return pairsOf(p).find(x => (x.a === a && x.b === b) || (x.a === b && x.b === a)) || null; }
  function ptitle(p, id) { return ((p.tasks || []).find(t => t.id === id) || {}).title || id; }
  // Il testo di una coppia, semplice (va nei title e nei tooltip, che proteggono il testo da soli).
  function pairLine(p, r) {
    if (!r) return '';
    const A = ptitle(p, r.a), B = ptitle(p, r.b), files = (r.files || []).map(f => f.file).join(', ');
    if (r.state === 'clean') return L('«{0}» e «{1}» si uniscono senza conflitti.', A, B);
    if (r.state === 'conflict') return r.lines === 1 ? L('«{0}» e «{1}» litigheranno su 1 riga in {2}.', A, B, files) : L('«{0}» e «{1}» litigheranno su {2} righe in {3}.', A, B, r.lines, files);
    if (r.state === 'error') return L('Unione di prova di «{0}» e «{1}» non riuscita: {2}', A, B, r.error || '');
    return L('Unione di prova di «{0}» e «{1}» in corso…', A, B);
  }
  const rng = x => (x && x[1] >= x[0] ? (x[0] === x[1] ? String(x[0]) : `${x[0]}–${x[1]}`) : '—');
  // L'anteprima dei blocchi in conflitto di una coppia: per file, le righe di A e di B, le due versioni affiancate.
  function hunkPreview(p, r) {
    if (!r || r.state !== 'conflict') return '';
    const A = ptitle(p, r.a), B = ptitle(p, r.b);
    const side = (who, lines, more, cls) => `<div class="hside ${cls}"><div class="hwho ell">${esc(who)}</div><pre>${lines.length ? lines.map(esc).join('\n') : `<i class="faint">${esc(L('(tolte)'))}</i>`}${more ? `\n<i class="faint">${esc(L('… e altre {0} righe', more))}</i>` : ''}</pre></div>`;
    return (r.files || []).map(f => `<div class="cfile"><div class="cfh"><span class="mono ell grow">${esc(f.file)}</span><span class="ckind">${esc(f.kind === 'content' ? L('stesse righe') : f.kind)}</span><span class="faint small">${esc(f.lines === 1 ? L('1 riga') : L('{0} righe', f.lines))}</span></div>${(f.hunks || []).map(h => `<div class="hunk"><div class="hrange faint small">${esc(L('righe {0} in «{1}» · righe {2} in «{3}»', rng(h.a), A, rng(h.b), B))}</div><div class="hsides">${side(A, h.ours || [], h.oursMore, 'ha')}${side(B, h.theirs || [], h.theirsMore, 'hb')}</div></div>`).join('')}${f.more ? `<div class="faint small">${esc(L('… e altri {0} blocchi', f.more))}</div>` : ''}${!(f.hunks || []).length ? `<div class="faint small">${esc(L('Nessuna riga da mostrare: il conflitto è sul file intero (tolto da una parte, cambiato dall\'altra, o binario).'))}</div>` : ''}</div>`).join('');
  }
  // L'ordine che riduce i conflitti, con il perché in una riga.
  function conflictOrder(p) {
    const c = p.conflicts || {};
    if (!c.conflicts || !Array.isArray(c.order) || !c.order.length) return '';
    const names = c.order.map((id, i) => `<span class="corder-i${(c.resolvers || []).includes(id) ? ' res' : ''}">${i + 1}. <a class="tlink" data-task="${esc(id)}">${esc(ptitle(p, id))}</a></span>`).join(' <span class="faint">→</span> ');
    return `<div class="corder"><div class="small"><b>${esc(c.changed ? L('Per avere meno conflitti, unisci in quest\'ordine') : L('L\'ordine consigliato è già quello con meno conflitti'))}</b></div><div class="small" style="margin-top:3px">${names}</div>${c.reason ? `<div class="faint small" style="margin-top:3px">${esc(c.reason)}</div>` : ''}</div>`;
  }
  // Il riquadro «Conflitti visti in anticipo»: panoramica (compatto) e Unioni (con le anteprime aperte sulla prima).
  function conflictsPanel(p, full) {
    const list = pairsOf(p);
    if (!list.length) return '';
    const bad = list.filter(x => x.state === 'conflict'), good = list.filter(x => x.state === 'clean'), wait = list.filter(x => x.state === 'pending'), err = list.filter(x => x.state === 'error');
    const help = tipAttr(L('Conflitti visti in anticipo'), L('Per ogni coppia di task che tocca gli stessi file, Maat Studio prova in sottofondo l\'unione vera dei due rami, con le modifiche non ancora in un commit. Non tocca né i rami né le cartelle. Si rifà da sola quando una delle due cambia.'));
    const row = (r, i) => {
      const icon = { conflict: '✕', clean: '✓', pending: '<span class="spin"></span>', error: '!' }[r.state];
      const prev = r.state === 'conflict' ? `<details class="cprev"${full && i === 0 ? ' open' : ''}><summary class="small">${esc(L('Anteprima dei blocchi in conflitto'))}</summary>${hunkPreview(p, r)}</details>` : '';
      return `<div class="crow c-${r.state}"><span class="cicon">${icon}</span><div class="grow"><div class="small">${esc(pairLine(p, r))}</div>${prev}</div></div>`;
    };
    const head = bad.length ? `<span class="c-red">${esc(bad.length === 1 ? L('1 coppia litigherà') : L('{0} coppie litigheranno', bad.length))}</span>` : wait.length && !good.length ? `<span class="faint">${esc(L('Provo le coppie in sottofondo…'))}</span>` : `<span class="c-green">${esc(L('Nessun conflitto previsto'))}</span>`;
    const rows = [...bad, ...err, ...wait, ...good];
    return `<div class="panel cpanel${bad.length ? ' has-bad' : ''}" style="margin-top:14px"><h2 class="hx">${L('Conflitti visti in anticipo')} <span class="qi"${help}>?</span> <span class="small" style="font-weight:400">· ${head}</span></h2>${rows.map(row).join('')}${conflictOrder(p)}${full ? '' : bad.length ? `<div class="btnrow" style="margin-top:6px"><button class="link small" data-goview="merge">${L('Vedi nella scheda Unioni')} →</button></div>` : ''}</div>`;
  }
  // Una riga breve per il riquadro dei file in comune della task: con «o» si litiga o no.
  function pairShort(p, a, b) {
    const r = pairFor(p, a, b);
    if (!r) return '';
    if (r.state === 'conflict') return ` <span class="c-red small">${esc(r.lines === 1 ? L('Unione di prova: conflitto su 1 riga.') : L('Unione di prova: conflitto su {0} righe.', r.lines))}</span>`;
    if (r.state === 'clean') return ` <span class="c-green small">${esc(L('Unione di prova: nessun conflitto.'))}</span>`;
    return '';
  }

  // ---------- rischio delle modifiche ----------
  function riskOf(t, file) { return t && t.risk ? (t.risk.files || []).find(x => x.file === file) || null : null; }
  // I file della task, dal più rischioso; quelli previsti dal piano (non ancora cambiati) in fondo.
  function filesByRisk(t) {
    const files = t.files || [];
    if (!t.risk) return files;
    const at = new Map((t.risk.files || []).map((x, i) => [x.file, i]));
    return [...files].sort((a, b) => (at.has(a.file) ? at.get(a.file) : 1e9) - (at.has(b.file) ? at.get(b.file) : 1e9));
  }
  function riskChips(t, file) {
    const r = riskOf(t, file);
    if (!r || !r.reasons.length) return '';
    return r.reasons.map(x => `<span class="riskchip rk-${esc(x.code)}${r.score >= RISK_FIRST ? ' hot' : ''}"${tipAttr(x.label, x.why)}>${esc(x.label)}</span>`).join('');
  }
  const RISK_FIRST = 3; // come FIRST_LOOK_SCORE in lib/risk.js
  function riskHead(t) {
    if (!t.risk || !(t.risk.files || []).length) return '';
    const n = t.risk.first || 0;
    const help = tipAttr(L('Rischio delle modifiche'), L('Regole semplici, senza intelligenza artificiale: codice senza test, migrazioni, accessi e sicurezza, configurazione e variabili d\'ambiente, dipendenze, CI, modifiche molto grandi, file tolti, generati o binari. I file sono ordinati dal più rischioso.'));
    return n ? `<div class="riskhead"${help}>⚑ <b>${esc(n === 1 ? L('Da guardare per primo: 1 file') : L('Da guardare per primi: {0} file', n))}</b></div>` : `<div class="riskhead calm"${help}>✓ ${esc(L('Nessun file da guardare per primo'))}</div>`;
  }

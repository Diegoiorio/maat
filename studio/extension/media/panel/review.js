// Pannello di Maat Studio — revisione di una task: commenti sulle righe per l'agente, descrizione della PR.
'use strict';
  // I commenti nella scheda File: quelli da inviare (si possono togliere) e gli ultimi inviati.
  function reviewBox(p, t) {
    const all = t.review || [], open = all.filter(c => !c.sent), sent = all.filter(c => c.sent).slice(-5).reverse();
    if (!t.worktree && !all.length) return '';
    const where = c => `${c.file}:${c.line}${c.endLine > c.line ? `-${c.endLine}` : ''}`;
    const item = c => `<li style="display:block;padding:6px 0;border-bottom:1px solid var(--line, rgba(127,127,127,.2))"><div style="display:flex;gap:6px;align-items:center"><a class="mono tlink grow ell" data-act="openFile" data-id="${esc(t.id)}" data-arg="${esc(c.file)}"${tipAttr(L('Confronto'), L('Apre {0} accanto alla versione di {1}.', c.file, t.base))}>${esc(where(c))}</a>${c.side === 'base' ? `<span class="faint small">${L('versione di partenza')}</span>` : ''}${byReviewer(c)}${c.unplaced && !c.sent ? `<span class="small" style="color:var(--amber)" data-unplaced="1"${tipAttr(L('Non più collocabile'), L('Le righe citate sono cambiate dopo la revisione: il rilievo non si attacca a righe diverse. Le righe indicate sono quelle della versione rivista.'))}>${L('non più collocabile')}</span>` : ''}${c.sent ? `<span class="faint small"${tipAttr(L('Consegnato al terminale'), L('La riga con i commenti è arrivata al terminale dell\'agente. Maat Studio non può sapere se l\'ha già letta.'))}>${L('consegnato al terminale {0}', ago(c.sent))}</span>` : c.sending && Date.now() - (c.sendingAt || 0) < 600000 ? `<span class="faint small">${L('in consegna…')}</span>` : c.by === 'reviewer' ? `<button class="btn small ghost" data-act="reviewRemove" data-id="${esc(t.id)}" data-arg="${esc(c.id)}"${tipAttr(L('Scarta il rilievo'), L('Non lo condividi: non verrà inviato all\'agente.'))}>${L('Scarta')}</button>` : `<button class="btn small ghost" data-act="reviewRemove" data-id="${esc(t.id)}" data-arg="${esc(c.id)}"${tipAttr(L('Togli il commento'), L('Non verrà inviato all\'agente.'))}>${L('Togli')}</button>`}</div>${c.code ? `<pre class="small" style="margin:4px 0;max-height:120px;overflow:auto">${esc(c.code)}</pre>` : ''}<div class="small" style="white-space:pre-wrap">${esc(c.text)}</div></li>`;
    const send = open.length && t.worktree ? `<button class="btn small primary" data-act="reviewSend" data-id="${esc(t.id)}"${tipAttr(L('Invia i commenti all\'agente'), L('Li compone in un unico messaggio (file e righe, codice citato, richiesta) e lo manda all\'agente della task. Se il terminale è chiuso, riprende la conversazione.'))}>${open.length === 1 ? L('Invia il commento all\'agente') : L('Invia i {0} commenti all\'agente', open.length)}</button>` : '';
    const how = `<div class="faint small" style="margin-top:6px">${L('Seleziona delle righe in un file della task (o nel confronto) e scegli «Commenta per l\'agente» dal menu del tasto destro.')}</div>`;
    return `<div class="sec"><h2 class="hx">${L('Revisione')}${open.length ? ` <span class="badge amber">${open.length}</span>` : ''}</h2>${secondReviewLine(t)}
      ${open.length ? `<ul style="list-style:none;margin:0;padding:0">${open.map(item).join('')}</ul><div class="btnrow" style="margin-top:6px">${send}</div>` : `<div class="muted small">${L('Nessun commento da inviare.')}</div>`}${how}
      ${sent.length ? `<details style="margin-top:6px"><summary class="small">${L('Inviati di recente')} · ${sent.length}</summary><ul style="list-style:none;margin:0;padding:0">${sent.map(item).join('')}</ul></details>` : ''}</div>`;
  }
  // Nel riepilogo: un promemoria se ci sono commenti non ancora inviati.
  function reviewHint(t) {
    const n = (t.review || []).filter(c => !c.sent).length;
    const sr = t.secondReview && t.secondReview.state === 'running' ? `<div class="small faint" style="margin-top:8px">${secondReviewLine(t)}</div>` : '';
    return n ? `<div class="info" style="margin-top:8px">${n === 1 ? L('Un commento di revisione da inviare all\'agente.') : L('{0} commenti di revisione da inviare all\'agente.', n)} <button class="link small" data-dtab="files">${L('Vedi e invia')} →</button></div>` : sr;
  }
  // Un rilievo del secondo agente: «dal revisore» e la gravità.
  function byReviewer(c) {
    if (c.by !== 'reviewer') return '';
    const [lab, col] = c.severity === 'high' ? [L('alta'), 'red'] : c.severity === 'low' ? [L('bassa'), 'blue'] : [L('media'), 'amber'];
    return `<span class="small" style="color:var(--${col})"${tipAttr(L('Dal revisore'), L('Trovato dalla revisione di un secondo agente, che non ha scritto queste modifiche.'))}>${L('dal revisore · {0}', lab)}</span>`;
  }
  // Lo stato della revisione da un secondo agente: in corso, quanti rilievi, nessun difetto, risultato non valido.
  function secondReviewLine(t) {
    const s = t.secondReview;
    if (!s || !s.label) return '';
    // il revisore aspetta te nel terminale (il permesso di scrivere il file dei rilievi, una domanda) o tace da troppo
    const lv = s.state === 'running' && s.live;
    if (lv && (lv.ask || lv.halt)) { const x = { id: t.id, engine: s.engine, ask: lv.ask, halt: lv.halt }; return lv.ask ? askBox(x, false, 'review') : haltBox(x, false, 'review'); }
    if (lv && lv.idleMin) return `<div class="small c-red" data-second-review="idle">⚠ ${byEngine({ engine: s.engine }, L('Il revisore non scrive niente da {0} min: forse aspetta un permesso nel terminale.', lv.idleMin))} <button class="btn small" data-act="reviewTerminal" data-id="${esc(t.id)}">${L('Mostra il terminale')}</button></div>`;
    const style = s.state === 'malformed' || s.state === 'failed' || s.state === 'rejected' ? ' style="color:var(--red)"' : s.state === 'done' && !s.count && !s.stale ? ' style="color:var(--green)"' : '';
    // il codice è cambiato dopo la revisione: lo si dice, con il modo per rifarla
    const stale = s.stale && t.worktree ? `<div class="small" style="color:var(--amber);margin-top:2px" data-second-review-stale="1">⚠ ${s.staleFiles ? (s.staleFiles === 1 ? L('Revisione superata: un file è cambiato dopo la revisione.') : L('Revisione superata: {0} file sono cambiati dopo la revisione.', s.staleFiles)) : L('Revisione superata: il codice è cambiato dopo la revisione.')} <button class="btn small ghost" data-act="secondReview" data-id="${esc(t.id)}"${tipAttr(L('Rifai la revisione'), L('Un secondo agente rilegge il codice com\'è adesso. I rilievi già arrivati restano, spostati sulle righe di adesso o segnati «non più collocabile».'))}>${L('Rifai la revisione')}</button></div>` : '';
    return `<div class="small${s.state === 'running' ? ' faint' : ''}"${style} data-second-review="${esc(s.state)}">${s.state === 'running' ? '◔ ' : s.state === 'done' ? (s.count ? '⌕ ' : '✓ ') : '⚠ '}${esc(s.label)}${s.invalid ? ` · ${L('{0} rilievi non validi ignorati', s.invalid)}` : ''}</div>${stale}`;
  }
  function prButton(t) {
    const desc = `<button class="btn small" data-act="prDescription" data-id="${esc(t.id)}"${tipAttr(L('Descrizione PR'), L('Prepara il testo della pull request: richiesta, piano, file cambiati, esito dei test, Issue collegata. Si apre in un documento, con «Copia».'))}>${L('Descrizione PR')}</button>`;
    if (!t.worktree || t.merged || t.st === 'merged') return desc;
    const running = t.secondReview && t.secondReview.state === 'running';
    const rev = `<button class="btn small" data-act="secondReview" data-id="${esc(t.id)}"${tipAttr(L('Revisione da un secondo agente'), L('Un agente che non ha scritto queste modifiche le rilegge in sola lettura (di preferenza l\'altro motore) e segnala solo difetti reali: arrivano come commenti, da scartare o inviare all\'agente.'))}>${running ? L('Revisione in corso…') : L('Secondo parere')}</button>`;
    const pr = t.pr && t.pr.url
      ? `<button class="btn small" data-act="openPr" data-id="${esc(t.id)}"${tipAttr(L('Aggiorna la pull request'), L('Invia al remote le ultime modifiche del ramo: la PR #{0} si aggiorna.', t.pr.number))}>${L('Aggiorna la PR #{0}', t.pr.number)}</button>`
      : `<button class="btn small" data-act="openPr" data-id="${esc(t.id)}"${tipAttr(L('Apri la pull request'), L('Invia il ramo al remote (con conferma) e apre su GitHub la pull request verso il ramo di partenza, con la descrizione preparata da Maat Studio.'))}>${L('Apri la pull request')}</button>`;
    return `${desc}${rev}${pr}`;
  }

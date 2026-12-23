// Pannello di Maat Studio — revisione di una task: commenti sulle righe per l'agente, descrizione della PR.
'use strict';
  // I commenti nella scheda File: quelli da inviare (si possono togliere) e gli ultimi inviati.
  function reviewBox(p, t) {
    const all = t.review || [], open = all.filter(c => !c.sent), sent = all.filter(c => c.sent).slice(-5).reverse();
    if (!t.worktree && !all.length) return '';
    const where = c => `${c.file}:${c.line}${c.endLine > c.line ? `-${c.endLine}` : ''}`;
    const item = c => `<li style="display:block;padding:6px 0;border-bottom:1px solid var(--line, rgba(127,127,127,.2))"><div style="display:flex;gap:6px;align-items:center"><a class="mono tlink grow ell" data-act="openFile" data-id="${t.id}" data-arg="${esc(c.file)}"${tipAttr(L('Confronto'), L('Apre {0} accanto alla versione di {1}.', c.file, t.base))}>${esc(where(c))}</a>${c.side === 'base' ? `<span class="faint small">${L('versione di partenza')}</span>` : ''}${c.sent ? `<span class="faint small">${L('inviato {0}', ago(c.sent))}</span>` : `<button class="btn small ghost" data-act="reviewRemove" data-id="${t.id}" data-arg="${esc(c.id)}"${tipAttr(L('Togli il commento'), L('Non verrà inviato all\'agente.'))}>${L('Togli')}</button>`}</div>${c.code ? `<pre class="small" style="margin:4px 0;max-height:120px;overflow:auto">${esc(c.code)}</pre>` : ''}<div class="small">${esc(c.text)}</div></li>`;
    const send = open.length && t.worktree ? `<button class="btn small primary" data-act="reviewSend" data-id="${t.id}"${tipAttr(L('Invia i commenti all\'agente'), L('Li compone in un unico messaggio (file e righe, codice citato, richiesta) e lo manda all\'agente della task. Se il terminale è chiuso, riprende la conversazione.'))}>${open.length === 1 ? L('Invia il commento all\'agente') : L('Invia i {0} commenti all\'agente', open.length)}</button>` : '';
    const how = `<div class="faint small" style="margin-top:6px">${L('Seleziona delle righe in un file della task (o nel confronto) e scegli «Commenta per l\'agente» dal menu del tasto destro.')}</div>`;
    return `<div class="sec"><h4>${L('Revisione')}${open.length ? ` <span class="badge amber">${open.length}</span>` : ''}</h4>
      ${open.length ? `<ul style="list-style:none;margin:0;padding:0">${open.map(item).join('')}</ul><div class="btnrow" style="margin-top:6px">${send}</div>` : `<div class="muted small">${L('Nessun commento da inviare.')}</div>`}${how}
      ${sent.length ? `<details style="margin-top:6px"><summary class="small">${L('Inviati di recente')} · ${sent.length}</summary><ul style="list-style:none;margin:0;padding:0">${sent.map(item).join('')}</ul></details>` : ''}</div>`;
  }
  // Nel riepilogo: un promemoria se ci sono commenti non ancora inviati.
  function reviewHint(t) {
    const n = (t.review || []).filter(c => !c.sent).length;
    return n ? `<div class="info" style="margin-top:8px">${n === 1 ? L('Un commento di revisione da inviare all\'agente.') : L('{0} commenti di revisione da inviare all\'agente.', n)} <button class="link small" data-dtab="files">${L('Vedi e invia')} →</button></div>` : '';
  }
  function prButton(t) {
    return `<button class="btn small" data-act="prDescription" data-id="${t.id}"${tipAttr(L('Descrizione PR'), L('Prepara il testo della pull request: richiesta, piano, file cambiati, esito dei test, Issue collegata. Si apre in un documento, con «Copia».'))}>${L('Descrizione PR')}</button>`;
  }

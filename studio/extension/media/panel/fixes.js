// Pannello di Maat Studio — errori che dicono cosa fare: il riquadro dell'ultimo errore, con i pulsanti che lo sistemano,
// e quello di un progetto che non si legge. Causa e azioni le decide l'estensione (lib/errors.js); qui solo i pulsanti
// (data-fix), che chiedono all'estensione di eseguire l'azione (azione «fix»).
'use strict';
  // ---------- errori con la correzione ----------
  let fixShown = null; // l'ultimo errore arrivato dall'estensione: { text, cause, actions, project, id }

  function fixButtons(actions, project, taskId) {
    return (actions || []).map((a, k) => `<button class="btn small${k === 0 ? ' primary' : ''}" data-fix="${esc(a.id)}" data-project="${esc(project || '')}"${taskId ? ` data-task-id="${esc(taskId)}"` : ''}>${esc(a.label)}</button>`).join('');
  }
  // In cima alla vista: l'ultimo errore, finché non lo chiudi o non scegli una correzione.
  function fixBanner() {
    const f = fixShown;
    if (!f) return '';
    return `<div class="fixbox" role="alert"><span class="fix-ic" aria-hidden="true">!</span><div class="grow"><b>${esc(f.text)}</b>${f.cause ? `<div class="muted small">${esc(f.cause)}</div>` : ''}<div class="btnrow fix-b">${fixButtons(f.actions, f.project, f.id)}<button class="btn small ghost" data-fix-close>${L('Chiudi')}</button></div></div></div>`;
  }
  // Un progetto che non si legge (p.error): cosa è successo e cosa fare, al posto della vista vuota.
  function projectErrorBox(p) {
    if (!p || !p.error) return '';
    const f = p.errorFix || {};
    return `<div class="fixbox err" role="alert"><span class="fix-ic" aria-hidden="true">✕</span><div class="grow"><b>${L('Non riesco a leggere il progetto')}</b><div class="small mono fix-msg">${esc(p.error)}</div>${f.cause ? `<div class="muted small">${esc(f.cause)}</div>` : ''}<div class="btnrow fix-b">${fixButtons(f.actions, p.repo)}</div></div></div>`;
  }
  // Dal gestore dei clic (mode.js): true se il clic era su un pulsante di correzione.
  function fixClick(T) {
    if (T.closest('[data-fix-close]')) { fixShown = null; rerenderMain(); return true; }
    const b = T.closest('[data-fix]');
    if (!b) return false;
    const project = b.dataset.project || (proj() ? proj().repo : '');
    send('action', { action: 'fix', project, arg: { id: b.dataset.fix, task: b.dataset.taskId || null } });
    if (fixShown) { fixShown = null; rerenderMain(); }
    return true;
  }
  addEventListener('message', e => {
    const m = (e && e.data) || {};
    if (m.type !== 'fixable') return;
    fixShown = { text: m.text, cause: m.cause || '', actions: m.actions || [], project: m.project || '', id: m.id || null };
    if (data) rerenderMain();
  });

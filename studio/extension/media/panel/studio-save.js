// Pannello di Maat Studio — Studio: salvataggio e invio della specifica.
'use strict';
  // ---------- studio: salvataggio e invio ----------
  let saveTimer, predictTimer;
  function studioChanged(immediate) {
    persist();
    clearTimeout(saveTimer);
    const p = proj();
    if (!p || !studio) return;
    // Si salva la specifica di adesso, anche se nel frattempo l'editor si chiude; una nuova ancora vuota non diventa bozza.
    const st = studio;
    const go = () => { if (!st.id && st.attaching && Date.now() - st.attaching < 10000) { saveTimer = setTimeout(go, 500); return; } if (!st.id && !Q.fullText(st).trim()) return; send('saveDraft', { project: p.repo, tmp: st.tmp, draft: { id: st.id || undefined, kind: st.kind, fields: st.fields, free: st.free, depth: st.depth }, refresh: !st.id }); }; // al primo salvataggio la bozza entra nella barra laterale
    if (immediate) go(); else saveTimer = setTimeout(go, 700);
    clearTimeout(predictTimer);
    predictTimer = setTimeout(() => send('predict', { project: p.repo, request: Q.fullText(studio) }), 400);
  }
  function refreshStudioSide() {
    // il lato destro (qualità, suggerimenti) si aggiorna mentre scrivi, senza toccare il campo in cui scrivi
    const p = proj(); if (!p || view !== 'studio') return;
    const tmp = document.createElement('div'); tmp.innerHTML = studioView(p);
    const side = document.querySelector('.sside'), nside = tmp.querySelector('.sside');
    if (side && nside) side.innerHTML = nside.innerHTML;
    const ws = document.getElementById('where-sugg'), nws = tmp.querySelector('#where-sugg');
    if (ws && nws) ws.innerHTML = nws.innerHTML;
    document.getElementById('main').__h = '\u0000modificato';
  }
  function studioGo() {
    const s = studio, p = proj();
    if (!s || !p) return;
    if (!Q.fullText(s).trim()) { toast(L('Scrivi almeno l\'idea, anche in una riga')); return; }
    if (s.attaching && Date.now() - s.attaching < 10000) { toast(L('Un attimo: sto salvando l\'allegato. Poi riprova.')); return; } // partirebbe senza
    const q = Q.analyze(s);
    const how = s.how || q.advice.how;
    const other = hits[0] ? hits[0].task : null;
    clearTimeout(saveTimer);
    act('specStart', null, { draft: { id: s.id || undefined, kind: s.kind, fields: s.fields, free: s.free, depth: s.depth }, tmp: s.tmp || undefined, how, depth: s.depth, mode: s.mode, stopAt: s.stop || 'dev', start: other ? s.start : 'go', other, ...(how === 'task' ? attemptsArg(s) : {}) });
    studio = null; view = how === 'task' ? 'flow' : 'specs'; render();
  }
  function applyTemplate(k) {
    const t = Q.TEMPLATES[k]; if (!t) return;
    const f = studio.fields, filled = ['goal', 'behaviour', 'outOfScope'].some(x => (f[x] || '').trim()) || (f.criteria || []).some(c => c.trim());
    const go = () => { Object.assign(f, JSON.parse(JSON.stringify(t.fields))); if (!f.title) studio.focus = 'title'; else studio.focus = 'goal'; studioChanged(); rerenderMain(); };
    if (filled) { modal(L('Sostituire il testo dei campi con il modello «{0}»?', t.label), L('Il titolo resta. Il resto viene sostituito dalla traccia del modello.'), L('Sostituisci'), go); } else go();
  }
  function modal(title, text, okLabel, fn) {
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${esc(title)}</h3><div class="muted" style="margin-top:6px">${esc(text)}</div><div class="end"><button class="btn" data-modal="no">${L('Annulla')}</button><button class="btn primary" data-modal="ok">${esc(okLabel)}</button></div></div></div>`;
    el.onclick = e => { const b = e.target.closest('[data-modal]'); if (!b && e.target.classList.contains('modal-bg')) { el.innerHTML = ''; return; } if (!b) return; el.innerHTML = ''; if (b.dataset.modal === 'ok') fn(); };
  }
  function promptModal(title, text, okLabel, fn, initial = '', allowEmpty = false) {
    const el = document.getElementById('modal');
    el.innerHTML = `<div class="modal-bg"><div class="modal"><h3>${esc(title)}</h3><div class="muted" style="margin:6px 0 10px">${esc(text)}</div><textarea id="pm" rows="${initial ? 8 : 4}" style="width:100%">${esc(initial)}</textarea><div class="end"><button class="btn" data-modal="no">${L('Annulla')}</button><button class="btn primary" data-modal="ok">${esc(okLabel)}</button></div></div></div>`;
    const ta = document.getElementById('pm'); ta.focus();
    el.onclick = e => { const b = e.target.closest('[data-modal]'); if (!b) return; const v = ta.value; el.innerHTML = ''; if (b.dataset.modal === 'ok' && (v.trim() || allowEmpty)) fn(v); };
  }


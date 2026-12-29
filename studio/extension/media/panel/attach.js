// Pannello di Maat Studio — allegati (screenshot e file per Claude) e «Chiedi una modifica» dopo la prova a mano.
// Gli allegati li salva l'estensione (lib/attach.js, sotto .maat/: mai nei commit); qui si raccolgono (incolla, trascina,
// «Scegli file…»), si mostrano e si tolgono. Due ambiti: la specifica aperta nello Studio («draft») e la modifica di una
// task («change:<id>»).
'use strict';
  const ATT_MAX = 20 * 1024 * 1024; // come lib/attach.js MAX_FILE
  const attLists = {};      // «draft:<id>» / «change:<task>» → [{ name, size, image, thumb? }] (null: chiesto)
  const changeForms = {};   // task → { open, text }
  const cssq = v => String(v).replace(/["\\]/g, '\\$&'); // valore fra virgolette in un selettore
  const attKey = sc => (sc.kind === 'change' ? `change:${sc.task}` : `draft:${sc.id || sc.tmp || ''}`);
  const studioScope = () => (studio ? { kind: 'draft', id: studio.id || null, tmp: studio.tmp || null, draft: { kind: studio.kind, fields: studio.fields, free: studio.free, depth: studio.depth } } : null);
  function scopeOfKey(k) {
    if (k.startsWith('change:')) return { kind: 'change', task: k.slice(7) };
    return studioScope();
  }
  function projOfScope(sc) { return sc.kind === 'change' ? (projOfTask(sc.task) || proj()) : proj(); }
  function sendAttach(type, sc, extra) {
    const p = projOfScope(sc);
    if (!p || !sc) return;
    // la bozza nasce con l'allegato: il salvataggio automatico aspetta (studio-save.js). «Scegli file…» no: annullato non
    // crea la bozza, e il salvataggio del testo deve partire lo stesso (l'estensione unisce i due per id provvisorio).
    if (sc.kind === 'draft' && !sc.id && studio && (type === 'attach' || type === 'attachUris')) studio.attaching = Date.now();
    send(type, { project: p.repo, scope: sc, ...extra });
  }
  function sizeText(n) { return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`; }
  function attachZone(sc) {
    const k = attKey(sc);
    if (sc.kind === 'change' ? attLists[k] === undefined : sc.id && attLists[k] === undefined) { attLists[k] = null; sendAttach('attachList', sc, {}); }
    const list = attLists[k] || [];
    const items = list.map(x => `<div class="att${x.thumb ? ' img' : ''}"${tipAttr(x.name, sizeText(x.size))}>${x.thumb ? `<img src="${esc(x.thumb)}" alt="">` : `<span class="atticon">${x.image ? ICON.image : ICON.file}</span>`}<span class="attname">${esc(x.name)}</span><button class="x" data-att-del="${esc(x.name)}"${tipAttr(L('Togli l\'allegato'), '')}>×</button></div>`).join('');
    return `<div class="attz" data-attz="${esc(k)}"><div class="atth"><b>${ICON.clip} ${L('Allegati')}</b>${list.length ? ` <span class="faint small">${list.length}</span>` : ''}<span class="qi"${tipAttr(L('Allegati'), byEngine(CUR(), L('Screenshot e file per Claude: li riceve con la richiesta e li apre (le immagini le vede). Restano fuori da git: non entrano nei commit. Trascinando un file su un campo o su un criterio, nel testo compare anche «(allegato: nome)».')))}>?</span></div>
      ${items ? `<div class="attl">${items}</div>` : ''}
      <div class="attdrop"><button class="btn small" data-att-pick>${L('Scegli file…')}</button><span class="faint small">${L('oppure incolla uno screenshot (Ctrl+V) o trascina qui i file tenendo premuto Maiusc')}</span></div></div>`;
  }
  function redrawZones(k) {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    const sc = scopeOfKey(k); if (!sc) return;
    for (const z of document.querySelectorAll('[data-attz]')) {
      if (z.dataset.attz !== k && !(k.startsWith('draft:') && z.dataset.attz.startsWith('draft:'))) continue;
      const tmp = document.createElement('div'); tmp.innerHTML = attachZone(sc);
      z.replaceWith(tmp.firstElementChild);
    }
  }
  // Il testo «(allegato: nome)» nel campo su cui il file è stato lasciato cadere.
  function addRef(sc, ref, names) {
    if (!ref || !names || !names.length) return;
    const tag = names.map(n => `(${L('allegato')}: ${n})`).join(' ');
    const join = v => (String(v || '').trim() ? `${String(v).replace(/\s+$/, '')} ${tag}` : tag);
    if (sc.kind === 'change') {
      const f = changeForms[sc.task]; if (!f) return;
      f.text = join(f.text);
      const el = document.querySelector(`[data-change-text="${cssq(sc.task)}"]`); if (el) el.value = f.text;
      return;
    }
    if (!studio) return;
    let el = null;
    if (ref.startsWith('crit:')) { const i = Number(ref.slice(5)); if (!Number.isInteger(i) || i < 0) return; studio.fields.criteria = studio.fields.criteria || ['']; studio.fields.criteria[i] = join(studio.fields.criteria[i]); el = document.querySelector(`[data-crit="${i}"]`); if (el) el.value = studio.fields.criteria[i]; }
    else if (ref.startsWith('f:')) { const key = ref.slice(2); if (key === 'free') { studio.free = join(studio.free); } else if (/^\w+$/.test(key)) studio.fields[key] = join(studio.fields[key]); else return; el = document.querySelector(`[data-f="${cssq(key)}"]`); if (el) el.value = key === 'free' ? studio.free : studio.fields[key]; }
    else return;
    studioChanged();
  }
  // I file (dagli appunti o trascinati dal sistema) letti qui e mandati all'estensione in base64.
  function readFiles(files, sc, ref) {
    const ok = [...files].slice(0, 20).filter(f => { if (f.size > ATT_MAX) { toast(L('«{0}» è troppo grande: un allegato può essere al massimo di {1} MB.', f.name || 'file', 20), 6000); return false; } return true; });
    if (!ok.length) return;
    if (sc.kind === 'draft' && studio) studio.attaching = Date.now(); // l'avvio della specifica aspetta l'allegato
    Promise.all(ok.map((f, i) => new Promise(res => {
      const r = new FileReader();
      r.onload = () => res({ name: f.name || `screenshot-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}${i ? '-' + (i + 1) : ''}.${(String(f.type).split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^\w]/g, '')}`, data: String(r.result || '').replace(/^data:[^,]*,/, '') });
      r.onerror = () => res(null);
      r.readAsDataURL(f);
    }))).then(list => { const files2 = list.filter(Boolean); if (files2.length) sendAttach('attach', sc, { files: files2, ref }); else if (studio && sc.kind === 'draft') studio.attaching = 0; });
  }
  // Dove si può allegare: il riquadro della modifica di una task, oppure lo Studio aperto.
  function attachTarget(el) {
    const cf = el && el.closest && el.closest('[data-change]');
    if (cf) return { kind: 'change', task: cf.dataset.change };
    if (studio && view === 'studio' && !studio.preview && el && el.closest && el.closest('.seditor')) return studioScope();
    return null;
  }
  function refOf(el) {
    if (!el || !el.closest) return null;
    const c = el.closest('[data-crit]'); if (c) return `crit:${c.dataset.crit}`;
    const f = el.closest('textarea[data-f], input[data-f]'); if (f) return `f:${f.dataset.f}`;
    if (el.closest('[data-change-text]')) return 'change';
    return null;
  }
  // file del sistema, o file di Esplora risorse; un testo trascinato da un editor di VS Code (vscode-editor-data) resta testo
  const dragHasFiles = dt => { const ty = dt ? [...(dt.types || [])] : []; return ty.includes('Files') || (!ty.includes('vscode-editor-data') && (ty.includes('text/uri-list') || ty.includes('application/vnd.code.uri-list'))); };

  // ---------- «Chiedi una modifica» ----------
  function changeBtn(t) {
    return `<button class="btn small" data-change-open="${esc(t.id)}"${tipAttr(L('Chiedi una modifica'), t.st === 'merged' ? byEngine(t, L('Hai provato e vuoi cambiare qualcosa: è già unita, quindi nasce una task nuova dal ramo in cui è entrata, con questa richiesta come contesto.')) : byEngine(t, L('Hai provato e vuoi cambiare qualcosa: scrivi cosa (anche con screenshot) e Claude lo fa in questa stessa task. Poi test e unione come sempre.')))}>✎ ${L('Chiedi una modifica')}</button>`;
  }
  function changeForm(p, t) {
    const f = changeForms[t.id];
    if (!f || !f.open) return '';
    const merged = t.st === 'merged';
    return `<div class="chform" data-change="${esc(t.id)}"><label class="small"><b>${L('Cosa va cambiato')}</b> <span class="faint">${L('dopo la tua prova')}</span></label>
      <textarea data-change-text="${esc(t.id)}" rows="4" placeholder="${esc(L('Per esempio: il pulsante deve stare sopra la tabella, non sotto; il messaggio di errore dice «Codice non valido» invece di «Errore».'))}">${esc(f.text || '')}</textarea>
      ${attachZone({ kind: 'change', task: t.id })}
      <div class="btnrow" style="margin-top:8px"><button class="btn small primary" data-act="askChange" data-id="${esc(t.id)}"${tipAttr(L('Invia la modifica'), L('Scorciatoia: Ctrl+Invio nel campo.'))}>${merged ? L('Crea la task della modifica') : byEngine(t, L('Invia a Claude'))}</button><button class="btn small" data-change-close="${esc(t.id)}">${L('Annulla')}</button>
      <span class="faint small">${merged ? L('Nasce una task nuova da «{0}».', esc(t.base || '')) : byEngine(t, L('Claude la fa in questa task, poi test e unione come sempre.'))}</span></div></div>`;
  }
  function sendChange(id) {
    const f = changeForms[id];
    if (!f || !String(f.text || '').trim()) { toast(L('Scrivi che cosa va cambiato.')); const el = document.querySelector(`[data-change-text="${cssq(id)}"]`); if (el) el.focus(); return; }
    const p = projOfTask(id);
    act('askChange', id, { text: f.text }, p && p.repo);
  }
  function redrawDetail() { const d = document.getElementById('detail'), m = document.getElementById('main'); if (d) d.__force = true; if (m) m.__force = true; render(); }
  function attachClick(T) {
    if (!T || !T.closest) return false;
    const op = T.closest('[data-change-open]');
    if (op) {
      const id = op.dataset.changeOpen;
      changeForms[id] = { open: true, text: (changeForms[id] && changeForms[id].text) || '' };
      redrawDetail();
      setTimeout(() => { const el = document.querySelector(`[data-change-text="${cssq(id)}"]`); if (el) el.focus(); }, 0);
      return true;
    }
    const cl = T.closest('[data-change-close]');
    if (cl) { const f = changeForms[cl.dataset.changeClose]; if (f) f.open = false; redrawDetail(); return true; }
    const sd = T.closest('[data-act="askChange"]');
    if (sd) { if (!sd.disabled) sendChange(sd.dataset.id); return true; }
    const z = T.closest('[data-attz]');
    if (!z) return false;
    const sc = scopeOfKey(z.dataset.attz);
    if (!sc) return false;
    if (T.closest('[data-att-pick]')) { sendAttach('attachPick', sc, {}); return true; }
    const del = T.closest('[data-att-del]');
    if (del) { sendAttach('attachRemove', sc, { name: del.dataset.attDel }); return true; }
    return false;
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('input', e => {
      const el = e.target;
      if (el && el.dataset && el.dataset.changeText !== undefined) { const f = changeForms[el.dataset.changeText]; if (f) f.text = el.value; }
    });
    document.addEventListener('keydown', e => {
      const el = e.target;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && el && el.dataset && el.dataset.changeText !== undefined) { e.preventDefault(); e.stopPropagation(); sendChange(el.dataset.changeText); }
    }, true);
    // Incolla: solo i file (uno screenshot). Se negli appunti c'è anche del testo (una cella di Excel, una pagina web)
    // l'incolla resta quello di sempre.
    document.addEventListener('paste', e => {
      const sc = attachTarget(e.target);
      const cd = e.clipboardData;
      if (!sc || !cd) return;
      const types = [...(cd.types || [])];
      if (types.includes('text/plain') || types.includes('text/html')) return;
      const files = [...(cd.files || [])];
      if (!files.length) return;
      e.preventDefault();
      readFiles(files, sc, null);
    });
    let overZone = null;
    const unmark = () => { if (overZone) { overZone.classList.remove('att-over'); overZone = null; } };
    document.addEventListener('dragover', e => {
      const sc = attachTarget(e.target);
      if (!sc || !dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'copy'; } catch { /* sola lettura */ }
      const z = e.target.closest('[data-change]') || e.target.closest('.seditor');
      if (z !== overZone) { unmark(); overZone = z; if (z) z.classList.add('att-over'); }
    });
    document.addEventListener('dragleave', e => { if (overZone && !(e.relatedTarget && overZone.contains(e.relatedTarget))) unmark(); });
    document.addEventListener('drop', e => {
      const sc = attachTarget(e.target);
      unmark();
      if (!sc || !dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const ref = refOf(e.target), dt = e.dataTransfer;
      if (dt.files && dt.files.length) return readFiles(dt.files, sc, ref);
      const raw = dt.getData('application/vnd.code.uri-list') || dt.getData('text/uri-list') || '';
      const uris = raw.split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith('#'));
      if (uris.length) sendAttach('attachUris', sc, { uris, ref });
    });
  }
  addEventListener('message', ev => {
    const m = ev.data || {};
    if (m.type === 'attachments' && m.scope) {
      const sc = m.scope;
      if (sc.kind === 'draft' && studio && ((sc.tmp && studio.tmp === sc.tmp) || studio.id === sc.id)) { if (!studio.id) studio.id = sc.id; studio.attaching = 0; }
      const k = attKey(sc);
      attLists[k] = Array.isArray(m.list) ? m.list : [];
      if (m.ref && Array.isArray(m.added) && m.added.length) addRef(sc, m.ref, m.added);
      redrawZones(k);
    } else if (m.type === 'changeSent' && m.task) {
      delete changeForms[m.task];
      attLists[`change:${m.task}`] = [];
      redrawDetail();
    }
  });

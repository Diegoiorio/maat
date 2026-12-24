// Pannello di Maat Studio — modalità essenziale o completa: quali schede si vedono, il menu «Altro ▾», l'interruttore
// dell'intestazione e «Mostra di più» della panoramica. Niente si toglie: quello che l'essenziale non mostra subito sta in
// «Altro ▾», dietro «Mostra di più» e in Ctrl+K.
'use strict';
  // ---------- modalità del pannello ----------
  // La decide l'estensione (lib/panelmode.js: impostazione maatStudio.panelMode, «auto» = essenziale per chi arriva adesso).
  // Senza l'informazione (modelli vecchi, test) il pannello è quello completo di sempre.
  const ESS_TABS = ['overview', 'specs', 'flow', 'merge'];           // le schede del progetto nell'essenziale
  const ESS_DTAB_MORE = ['spec', 'timeline', 'history'];             // schede della task in «Altro ▾» nell'essenziale
  let moreOpen = null;  // menu «Altro ▾» aperto: 'tabs' (progetto) o 'dtabs' (task)
  let ovMore = null;    // «Mostra di più» scelto qui, prima che l'estensione lo ricordi
  const panelMode = () => (data && data.panelMode === 'essential' ? 'essential' : 'full');
  const essential = () => panelMode() === 'essential';
  const overviewMore = () => (ovMore !== null ? ovMore : !!(data && data.overviewMore));

  // Le schede del progetto: quelle in vista e quelle nel menu «Altro ▾» (vuoto nella completa).
  function projectTabs() {
    if (!essential()) return { shown: TABS, more: [] };
    return { shown: TABS.filter(t => ESS_TABS.includes(t[0])), more: TABS.filter(t => !ESS_TABS.includes(t[0])) };
  }
  // Il menu «Altro ▾»: se la scheda aperta è lì dentro, il pulsante porta il suo nome ed è acceso.
  // items: [[chiave, etichetta, descrizione, tasto]]; attr: l'attributo che apre la voce (data-goview o data-dtab).
  function moreMenu(kind, items, cur, attr) {
    if (!items.length) return '';
    const sel = items.find(x => x[0] === cur);
    const open = moreOpen === kind;
    const menu = open ? `<div class="tmenu" role="menu">${items.map(([k, l, d, key]) => `<button role="menuitem" ${attr}="${k}" class="${k === cur ? 'on' : ''}"><span class="grow">${l}${d ? `<span class="faint small tmd">${esc(d)}</span>` : ''}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}</button>`).join('')}</div>` : '';
    return `<div class="tmore${open ? ' open' : ''}"><button class="tmore-b${sel ? ' on' : ''}" data-more="${kind}" aria-haspopup="menu" aria-expanded="${open}"${tipAttr(L('Altro'), L('Le altre schede: nel pannello essenziale stanno qui. Le trovi anche con Ctrl+K.'))}>${sel ? sel[1] : L('Altro')} <span aria-hidden="true">▾</span></button>${menu}</div>`;
  }
  function projectTabsMore() {
    const { more } = projectTabs();
    return moreMenu('tabs', more.map(([v, l, tip]) => [v, esc(L(l)), L(tip), String(TABS.findIndex(x => x[0] === v) + 1)]), view, 'data-goview');
  }
  // Le schede della task. tabs: [[chiave, etichetta html]]; t: la task. Nell'essenziale: niente «Domande» spenta
  // (si accende quando Claude chiede), Specifica, Cronologia e Storia in «Altro ▾».
  function detailTabs(tabs, t) {
    if (!essential()) return { shown: tabs, more: '' };
    const shown = tabs.filter(([k]) => !ESS_DTAB_MORE.includes(k) && !(k === 'questions' && t.st !== 'you'));
    const more = tabs.filter(([k]) => ESS_DTAB_MORE.includes(k)).map(([k, l]) => [k, l, '', '']);
    return { shown, more: moreMenu('dtabs', more, dtab, 'data-dtab') };
  }

  // L'interruttore dell'intestazione: due pulsanti, quello acceso è la modalità in uso.
  function modeToggle() {
    const m = panelMode();
    const b = (k, label, tip) => `<button class="${m === k ? 'on' : ''}" data-pmode="${k}" aria-pressed="${m === k}"${tipAttr(label, tip)}>${label}</button>`;
    return `<span class="pmode" role="group" aria-label="${L('Modalità del pannello')}">${b('essential', L('Essenziale'), L('Meno schede e, nella panoramica, solo quello che conta adesso. Il resto è in «Altro ▾», dietro «Mostra di più» e in Ctrl+K.'))}${b('full', L('Completo'), L('Tutte le schede e tutta la panoramica, come prima.'))}</span>`;
  }
  function setPanelMode(m) {
    if (m !== 'essential' && m !== 'full') return;
    moreOpen = null;
    if (data) data.panelMode = m;
    send('action', { action: 'setPanelMode', project: '', arg: { id: m } });
    toast(m === 'essential' ? L('Pannello essenziale: le altre schede sono in «Altro ▾» e in Ctrl+K.') : L('Pannello completo: tutte le schede e tutta la panoramica.'));
    rerenderAll();
  }
  function rerenderAll() { for (const id of ['main', 'detail', 'head']) { const el = document.getElementById(id); if (el) el.__force = true; } render(); }

  // «Mostra di più» della panoramica essenziale: la mappa, tutte le task, le specifiche, i token e l'attività.
  function moreSection(html) {
    if (!essential() || !html) return html;
    const on = overviewMore();
    return `<div class="ovmore"><button class="btn ghost small" data-ovmore="${on ? 0 : 1}" aria-expanded="${on}">${on ? L('▴ Mostra di meno') : L('▾ Mostra di più')}</button>${on ? '' : `<span class="faint small">${L('mappa delle task, tutte le task, specifiche, token, attività')}</span>`}</div>${on ? html : ''}`;
  }

  // Dal gestore dei clic (events.js): true se il clic era per la modalità, il menu «Altro» o «Mostra di più».
  function modeClick(T) {
    const mb = T.closest('[data-more]');
    if (mb) { moreOpen = moreOpen === mb.dataset.more ? null : mb.dataset.more; rerenderAll(); return true; }
    const pm = T.closest('[data-pmode]');
    if (pm) { if (pm.dataset.pmode !== panelMode()) setPanelMode(pm.dataset.pmode); return true; }
    const om = T.closest('[data-ovmore]');
    if (om) { ovMore = om.dataset.ovmore === '1'; if (data) data.overviewMore = ovMore; send('action', { action: 'setOverviewMore', project: '', arg: { on: ovMore } }); rerenderMain(); return true; }
    // un clic altrove chiude il menu «Altro»; la voce scelta fa poi il suo lavoro (data-goview, data-dtab)
    if (moreOpen) { moreOpen = null; rerenderAll(); }
    return narrowClick(T) || fixClick(T);
  }
  // Esc chiude il menu «Altro» (da palette.js, prima dei tasti rapidi).
  function modeKey(e) {
    if (!moreOpen) return false;
    // Esc: chiude e rimette il fuoco al pulsante «Altro»
    if (e.key === 'Escape') { const kind = moreOpen; moreOpen = null; rerenderAll(); const b = document.querySelector(`[data-more="${kind}"]`); if (b) b.focus(); return true; }
    // frecce su e giù, Home e Fine: da una voce all'altra (in giro)
    const items = [...document.querySelectorAll('.tmore.open [role="menuitem"]')], last = items.length - 1;
    if (!items.length) return false;
    const i = items.indexOf(document.activeElement);
    const n = { ArrowDown: i < 0 || i === last ? 0 : i + 1, ArrowUp: i <= 0 ? last : i - 1, Home: 0, End: last }[e.key];
    if (n === undefined) return false;
    e.preventDefault(); items[n].focus(); return true;
  }

  // Ctrl+K: le schede che l'essenziale tiene in «Altro», e l'interruttore.
  function modePaletteItems() {
    const out = [];
    const cp = proj();
    if (cp && essential()) for (const [v, l, tip] of projectTabs().more) if (v !== 'board') out.push({ g: 'Azioni', label: L(l), sub: `${cp.name} · ${L(tip)}`, hint: String(TABS.findIndex(x => x[0] === v) + 1), icon: '›', run: () => goTo({ project: cp.repo, view: v }) });
    out.push(essential()
      ? { g: 'Azioni', label: L('Pannello completo'), sub: L('tutte le schede e tutta la panoramica'), icon: '▣', run: () => setPanelMode('full') }
      : { g: 'Azioni', label: L('Pannello essenziale'), sub: L('meno schede, solo quello che conta adesso'), icon: '◧', run: () => setPanelMode('essential') });
    return out;
  }

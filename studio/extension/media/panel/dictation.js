// Pannello di Maat Studio — dettatura in ogni campo (🎙, dal vivo, campo che riceve il microfono).
'use strict';
  // ---------- dettatura in ogni campo ----------
  // Il campo con il cursore mostra 🎙 nell'angolo: la dettatura di VS Code (sul PC) scrive in un editor accanto, poi il
  // testo torna qui. Il campo si ritrova con un selettore fatto dei suoi attributi, perché il pannello si ridisegna.
  const DICT_ATTRS = ['f', 'crit', 'say', 'anote', 'qtext'];
  const kebab = k => k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  function dictTarget(el) {
    if (!el || !['TEXTAREA', 'INPUT'].includes(el.tagName) || (el.tagName === 'INPUT' && el.type && el.type !== 'text')) return null;
    if (el.id === 'pm') return { sel: '#pm', label: (document.querySelector('.modal h3') || {}).textContent || L('Testo') };
    const k = DICT_ATTRS.find(a => el.dataset[a] !== undefined); if (!k) return null;
    const v = el.dataset[k], q = (x, a) => `[data-${a}${x ? `="${CSS.escape(x)}"` : ''}]`;
    let sel = q(v, kebab(k));
    const qc = el.closest('[data-q]'), form = el.closest('[data-form]');
    if (qc) sel = q(qc.dataset.q, 'q') + ' ' + sel;
    if (form) sel = q(form.dataset.form, 'form') + ' ' + sel;
    const fl = el.closest('.field'), lab = fl && fl.querySelector('label');
    const label = (qc && qc.querySelector('.qt') ? qc.querySelector('.qt').textContent : lab ? lab.childNodes[0].textContent : el.placeholder || L('Testo')).trim();
    return { sel, label: label.length > 48 ? label.slice(0, 46) + '…' : label };
  }
  // Ogni campo dove si può dettare mostra sempre un 🎙 tenue nell'angolo (si vede senza cercarlo); un clic lì detta subito.
  // Nella task con Claude Code aperto nel terminale, il 🎙 di «Scrivi a Claude» porta in quel terminale, dove si detta
  // con il microfono di Claude Code (/voice), come «Parla». Con Codex resta la dettatura nel campo.
  function termVoice(el) {
    const id = el && el.dataset && el.dataset.say; if (id === undefined) return null;
    const t = task(id); if (!t || !t.alive || t.engine === 'codex') return null;
    const p = projOfTask(t.id); return p ? { project: p.repo, id: t.id } : null;
  }
  function markDictable() { document.querySelectorAll('textarea, input').forEach(el => el.classList.toggle('dictable', !!dictTarget(el))); }
  const onDictIcon = (el, e) => { const r = el.getBoundingClientRect(); return e.clientX > r.right - 32 && e.clientY < r.top + 28; };
  function startDictate(el) {
    const tv = termVoice(el);
    if (tv) return send('action', { action: 'voice', project: tv.project, arg: { kind: 'task', id: tv.id } });
    const t = dictTarget(el); if (!t) return;
    send('action', { action: 'dictate', project: '', arg: { sel: t.sel, label: t.label, text: el.value, project: selProject !== '*' ? selProject : (proj() ? proj().repo : '') } });
  }
  // Stato del microfono (dall'estensione): il campo che ascolta pulsa, quello che trascrive gira.
  let mic = { sel: null, state: null };
  const micEl = () => mic.sel && document.querySelector(mic.sel);
  function markMicState() {
    document.querySelectorAll('.mic-listen, .mic-work').forEach(e => e.classList.remove('mic-listen', 'mic-work'));
    const el = micEl(); if (!el) return;
    el.classList.add(mic.state === 'listening' ? 'mic-listen' : 'mic-work');
  }
  function micClick(el) {
    const t = dictTarget(el);
    if (t && mic.sel === t.sel && mic.state) { if (mic.state === 'listening') send('action', { action: 'dictateStop', project: '', arg: null }); return; }
    startDictate(el);
  }
  document.addEventListener('mousedown', e => {
    const el = e.target; if (!el.classList || !el.classList.contains('dictable') || !onDictIcon(el, e)) return;
    e.preventDefault(); el.focus(); micClick(el);
  });
  // mentre ascolta: Invio finisce, Esc annulla (nel campo che ascolta)
  document.addEventListener('keydown', e => {
    if (!mic.state) return;
    const el = micEl(); if (!el || e.target !== el) return;
    if (e.key === 'Enter' && mic.state === 'listening' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); send('action', { action: 'dictateStop', project: '', arg: null }); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); send('action', { action: 'dictateCancel', project: '', arg: null }); }
  }, true);
  document.addEventListener('mousemove', e => { const el = e.target; if (el.classList && el.classList.contains('dictable')) el.classList.toggle('dict-hot', onDictIcon(el, e)); });
  const fab = document.createElement('button');
  fab.className = 'dfab'; fab.type = 'button'; fab.innerHTML = ICON.mic; fab.setAttribute('aria-label', L('Detta in questo campo'));
  fab.title = L('Detta in questo campo: clic, parla, clic di nuovo (o Invio)');
  document.body.appendChild(fab);
  let fabFor = null;
  function placeFab(el) {
    const t = dictTarget(el); if (!t) { fab.classList.remove('on'); fabFor = null; return; }
    const r = el.getBoundingClientRect();
    fab.style.left = (r.right - 28) + 'px'; fab.style.top = (r.top + 4) + 'px';
    fab.classList.add('on'); fabFor = el; // la lingua può essere cambiata dopo il caricamento
    const tv = termVoice(el);
    fab.title = tv ? L('Parla con Claude nel terminale della task, con il microfono di Claude Code (/voice)') : L('Detta in questo campo: clic, parla, clic di nuovo (o Invio)');
    fab.setAttribute('aria-label', tv ? L('Parla con Claude nel terminale') : L('Detta in questo campo'));
  }
  document.addEventListener('focusin', e => placeFab(e.target));
  document.addEventListener('focusout', () => setTimeout(() => { if (document.activeElement !== fabFor) { fab.classList.remove('on'); fabFor = null; } }, 0));
  window.addEventListener('scroll', () => { if (fabFor) placeFab(fabFor); }, true);
  fab.addEventListener('mousedown', e => e.preventDefault()); // il cursore resta nel campo
  fab.addEventListener('click', () => { if (fabFor) micClick(fabFor); });
  // Dal vivo: il campo mostra il testo mentre parli. Si parte da quello che c'era (base); Annulla lo rimette.
  const liveBase = {};
  function dictLive(m) {
    const el = document.querySelector(m.sel);
    if (m.cancel) { if (el && liveBase[m.sel] !== undefined) { el.value = liveBase[m.sel]; el.dispatchEvent(new Event('input', { bubbles: true })); } delete liveBase[m.sel]; return; }
    if (!el) { if (m.done && m.text) { toast(L('Il campo non c\'è più: il testo dettato è negli appunti'), 5000); send('action', { action: 'copy', project: '', arg: { text: m.text } }); } delete liveBase[m.sel]; return; }
    if (liveBase[m.sel] === undefined) liveBase[m.sel] = el.value;
    const b = liveBase[m.sel], sep = b.trim() ? (el.tagName === 'TEXTAREA' ? '\n' : ' ') : '';
    el.value = m.text ? b.replace(/\s*$/, '') + sep + m.text : b;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.selectionStart = el.selectionEnd = el.value.length;
    el.classList.toggle('mic-interim', !!m.interim && !m.done);
    if (m.done) { delete liveBase[m.sel]; el.classList.remove('mic-interim'); if (m.text) { el.focus(); el.classList.add('just-dictated'); setTimeout(() => el.classList.remove('just-dictated'), 900); toast(L('Testo dettato inserito')); } }
  }
  function dictated(m) {
    const el = document.querySelector(m.sel);
    if (!el) { toast(L('Il campo non c\'è più: il testo dettato è negli appunti'), 5000); send('action', { action: 'copy', project: '', arg: { text: m.text } }); return; }
    el.value = m.append && el.value.trim() ? el.value.replace(/\s*$/, el.tagName === 'TEXTAREA' ? '\n' : ' ') + m.text : m.text;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.focus();
    el.classList.add('just-dictated'); setTimeout(() => el.classList.remove('just-dictated'), 900);
    el.selectionStart = el.selectionEnd = el.value.length;
    toast(m.append ? L('Aggiunto: continua a parlare, o scegli un altro campo') : L('Testo dettato inserito'));
  }
  // Il campo che riceve il microfono di Claude resta segnato, anche dopo che il pannello si ridisegna.
  let micSel = null;
  function markMic() { document.querySelectorAll('.mic-target').forEach(e => e.classList.remove('mic-target')); const el = micSel && document.querySelector(micSel); if (el) el.classList.add('mic-target'); }


// Lingua dell'interfaccia: inglese (predefinita) o italiano. I testi sono scritti in italiano nel codice, dentro L(...);
// in inglese L li cerca nei dizionari (media/i18n/en-*.js, italiano → inglese). Le parti variabili sono {0}, {1}, …
// Un testo senza traduzione resta in italiano (il test i18n controlla che non ne manchino).
// Funziona nel pannello (window.MaatI18n) e in node (require).
(function (root) {
  'use strict';
  let lang = 'en';
  let dict = null;
  function load() {
    if (dict) return dict;
    dict = {};
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      const fs = require('fs'), path = require('path');
      const dir = path.join(__dirname, 'i18n');
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) if (/^en-.*\.js$/.test(f)) Object.assign(dict, require(path.join(dir, f)));
    } else if (root.MaatI18nEN) Object.assign(dict, root.MaatI18nEN);
    return dict;
  }
  const norm = l => (l === 'it' ? 'it' : 'en');
  function setLang(l) { lang = norm(l); }
  function getLang() { return lang; }
  function fill(s, a) { return a.length ? String(s).replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined && a[i] !== null ? String(a[i]) : m)) : s; }
  // Contesto (come in gettext): 'azione\u0004Ferma' mostra «Ferma» in italiano e ha una sua voce inglese, distinta da
  // quella dello stato 'Ferma'.
  const CTX = '\u0004';
  function L(s, ...a) {
    const d = lang === 'en' ? load() : null;
    const it = String(s).includes(CTX) ? String(s).slice(String(s).indexOf(CTX) + 1) : s;
    return fill(d && Object.prototype.hasOwnProperty.call(d, s) ? d[s] : it, a);
  }
  // Testi della cronologia (lib/studio.js logEvent): si salvano la chiave italiana e gli argomenti, non solo il testo
  // tradotto, così una voce si legge nella lingua di adesso. LK = un testo da tradurre più tardi (anche come argomento
  // di un altro); LE = { text, msg } per un evento: text nella lingua di adesso (per chi legge solo text), msg per dopo.
  const isMsg = x => !!x && typeof x === 'object' && typeof x.k === 'string' && Array.isArray(x.a);
  function renderMsg(m) { return isMsg(m) ? L(m.k, ...m.a.map(x => (isMsg(x) ? renderMsg(x) : x))) : ''; }
  function LK(s, ...a) { return { k: s, a }; }
  function LE(s, ...a) { const msg = { k: s, a }; return { text: renderMsg(msg), msg }; }
  // Il contrario, per le scritte di stato che arrivano già in inglese (dal plugin Maat, o calcolate quando la lingua era
  // l'inglese) mentre il pannello è in italiano: una frase nota dei dizionari torna nel suo testo italiano, anche con i
  // segnaposto (le parti variabili si traducono a loro volta). Una frase sconosciuta resta com'è. In inglese non cambia nulla.
  let rev = null;
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function reverse() {
    if (rev) return rev;
    const exact = new Map(), pats = [];
    for (const [k, v] of Object.entries(load())) {
      const it = k.includes(CTX) ? k.slice(k.indexOf(CTX) + 1) : k;
      if (typeof v !== 'string' || v === it || v.trim().length < 4) continue;
      if (!/\{\d+\}/.test(v)) { if (!exact.has(v.trim())) exact.set(v.trim(), it); continue; }
      if (v.replace(/\{\d+\}/g, '').replace(/[^A-Za-z]/g, '').length < 8) continue; // troppo generica: prenderebbe tutto
      // una parte fra virgolette è un titolo o un nome scritto da qualcuno: resta com'è, non si traduce
      const order = [], quoted = [], parts = v.trim().split(/(\{\d+\})/);
      const src = parts.map((x, i) => { const m = /^\{(\d+)\}$/.exec(x); if (m) { order.push(+m[1]); quoted.push(/[«“"‘']$/.test(parts[i - 1] || '')); return '(.+?)'; } return esc(x); }).join('');
      pats.push({ re: new RegExp(`^${src}$`), order, quoted, it, lit: v.replace(/\{\d+\}/g, '').length });
    }
    // la più precisa per prima: «waiting for “{0}”» prima di «waiting for {0}» (aspetta da 5 min)
    pats.sort((a, b) => b.lit - a.lit);
    rev = { exact, pats, memo: new Map() };
    return rev;
  }
  function toIt(s, depth = 0) {
    if (lang !== 'it' || typeof s !== 'string' || !s.trim() || depth > 2) return s;
    const r = reverse(), t = s.trim();
    if (r.memo.has(t)) return r.memo.get(t);
    let out = s;
    if (r.exact.has(t)) out = r.exact.get(t);
    else for (const p of r.pats) { const m = p.re.exec(t); if (m) { const a = []; p.order.forEach((n, i) => { a[n] = p.quoted[i] ? m[i + 1] : toIt(m[i + 1], depth + 1); }); out = fill(p.it, a); break; } }
    if (r.memo.size > 500) r.memo.clear();
    r.memo.set(t, out);
    return out;
  }
  const api = { L, LK, LE, renderMsg, isMsg, setLang, getLang, fill, toIt, dict: () => load(), _reset: () => { dict = null; rev = null; } };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatI18n = api;
})(typeof window !== 'undefined' ? window : globalThis);

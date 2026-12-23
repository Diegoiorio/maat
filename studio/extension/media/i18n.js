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
  const api = { L, setLang, getLang, fill, dict: () => load(), _reset: () => { dict = null; } };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatI18n = api;
})(typeof window !== 'undefined' ? window : globalThis);

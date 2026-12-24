// Il colore e la sigla di ogni task, uguali ovunque: righe e mappa del pannello, segni nell'editor, terminali.
// Un solo file per l'estensione (require) e per il pannello (window.MaatTaskColor).
// Il colore dipende solo dall'id (sempre lo stesso per la stessa task) e viene dai colori ANSI del terminale del tema:
// VS Code li definisce leggibili sia sui temi chiari sia su quelli scuri, e sono gli unici che un terminale accetta.
// Niente rosso: nel pannello vuol dire errore, test rossi, task ferma.
(function (root) {
  'use strict';
  // ansi: il colore del tema (ThemeColor nell'estensione, --vscode-terminal-ansi* nel pannello); hex: di riserva fuori da VS Code.
  const PALETTE = [
    { name: 'blue', ansi: 'terminal.ansiBlue', hex: '#4c9aff' },
    { name: 'magenta', ansi: 'terminal.ansiMagenta', hex: '#b083f0' },
    { name: 'green', ansi: 'terminal.ansiGreen', hex: '#3fb950' },
    { name: 'yellow', ansi: 'terminal.ansiYellow', hex: '#e3a008' },
    { name: 'cyan', ansi: 'terminal.ansiCyan', hex: '#39c5cf' },
  ];
  // FNV-1a a 32 bit: stabile fra sessioni e macchine, senza dipendere dall'ordine delle task.
  function hash(s) {
    let h = 0x811c9dc5;
    for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function taskColor(id) {
    const i = hash(id) % PALETTE.length, c = PALETTE[i];
    return { index: i, name: c.name, ansi: c.ansi, hex: c.hex, css: `var(--vscode-${c.ansi.replace('.', '-')}, ${c.hex})` };
  }
  // La sigla: le iniziali delle prime due parole che contano (almeno quattro lettere, o sigle come CSV), maiuscole.
  // «Esporta gli ordini» → «EO», «Coupon nel carrello» → «CC». Senza parole lunghe, le prime due.
  // Le proposte alternative («… · proposta 2») hanno la sigla della richiesta.
  function taskInitials(title) {
    const t = String(title || '').replace(/ · proposta \d+$/, '');
    const words = t.match(/[\p{L}\p{N}]+/gu) || [];
    if (!words.length) return '#';
    const big = words.filter(w => w.length >= 4 || (w.length >= 2 && w === w.toUpperCase() && /\p{Lu}/u.test(w)));
    const pick = (big.length ? big : words).slice(0, 2);
    return pick.map(w => [...w][0]).join('').toUpperCase();
  }
  // Le sigle di tutte le task di un progetto, senza doppioni: due task diverse con la stessa sigla («RL» e «RL») la
  // prima resta «RL», le altre prendono un numero («RL2», «RL3»), nell'ordine di creazione (poi di id): sempre lo stesso
  // risultato per le stesse task, in qualunque ordine arrivino. Le proposte della stessa richiesta (altOf) restano uguali.
  // tasks: [{ id, title, created?, altOf? }] → Map id → sigla.
  function uniqueInitials(tasks) {
    const groups = new Map();
    for (const t of tasks || []) {
      if (!t || !t.id) continue;
      const base = taskInitials(t.title), req = t.altOf || t.id;
      if (!groups.has(base)) groups.set(base, new Map());
      const g = groups.get(base);
      if (!g.has(req)) g.set(req, []);
      g.get(req).push(t);
    }
    const out = new Map();
    for (const [base, g] of groups) {
      const reqs = [...g.entries()].map(([req, list]) => ({ req, list, created: Math.min(...list.map(t => Number(t.created) || Infinity)) }));
      reqs.sort((a, b) => (a.created - b.created) || (a.req < b.req ? -1 : a.req > b.req ? 1 : 0));
      reqs.forEach((r, k) => { for (const t of r.list) out.set(t.id, k ? `${base}${k + 1}` : base); });
    }
    return out;
  }
  const api = { PALETTE, hash, taskColor, taskInitials, uniqueInitials };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatTaskColor = api;
})(typeof window !== 'undefined' ? window : globalThis);

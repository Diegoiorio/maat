// Markdown minimo e sicuro: prima si escapa tutto, poi si riconoscono titoli, elenchi, caselle, codice, grassetto.
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function inline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  }
  function render(md) {
    const lines = String(md || '').replace(/\r/g, '').split('\n');
    let html = '', list = null, code = null, para = [];
    const flushPara = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
    const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
    let i = 0;
    if (lines[0] === '---') { const end = lines.indexOf('---', 1); if (end > 0) i = end + 1; }
    for (; i < lines.length; i++) {
      const l = lines[i];
      if (code !== null) {
        if (/^```/.test(l)) { html += `<pre><code>${esc(code.join('\n'))}</code></pre>`; code = null; } else code.push(l);
        continue;
      }
      if (/^```/.test(l)) { flushPara(); closeList(); code = []; continue; }
      const h = l.match(/^(#{1,4})\s+(.*)$/);
      if (h) { flushPara(); closeList(); const n = Math.min(4, h[1].length + 1); html += `<h${n}>${inline(h[2])}</h${n}>`; continue; }
      const cb = l.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
      const ul = l.match(/^\s*[-*•]\s+(.*)$/);
      const ol = l.match(/^\s*\d+[.)]\s+(.*)$/);
      if (cb || ul || ol) {
        flushPara();
        const want = ol && !cb && !ul ? 'ol' : 'ul';
        if (list !== want) { closeList(); html += `<${want}${cb ? ' class="checks"' : ''}>`; list = want; }
        html += cb ? `<li class="${cb[1].trim() ? 'on' : ''}"><span class="cbx">${cb[1].trim() ? '✓' : ''}</span>${inline(cb[2])}</li>` : `<li>${inline((ul || ol)[1])}</li>`;
        continue;
      }
      if (!l.trim()) { flushPara(); closeList(); continue; }
      closeList(); para.push(l);
    }
    if (code !== null) html += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
    flushPara(); closeList();
    return html;
  }
  const api = { render, esc };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatMd = api;
})(typeof window !== 'undefined' ? window : globalThis);

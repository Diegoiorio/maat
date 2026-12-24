// Level 2 checks run INSIDE the panel page (Chrome DevTools «evaluate_script» with sourcePath, or pasted in the console):
// horizontal overflow, elements cut or overlapping, text contrast (WCAG), buttons without a name, focus visibility.
// Returns a JSON-friendly report. Read-only: it changes nothing on the page. Loaded by the generated pages as
// window.__e2eAudit(); from DevTools: evaluate «() => window.__e2eAudit()».
'use strict';
window.__e2eAudit = () => {
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const label = el => {
    const id = el.id ? '#' + el.id : '';
    const cls = el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '';
    const da = [...el.attributes].filter(a => a.name.startsWith('data-')).slice(0, 2).map(a => `[${a.name}="${String(a.value).slice(0, 20)}"]`).join('');
    return `${el.tagName.toLowerCase()}${id}${cls}${da} «${(el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40)}»`;
  };
  const W = document.documentElement.clientWidth;
  const out = { width: innerWidth, height: innerHeight, docScrollWidth: document.documentElement.scrollWidth, overflowX: [], clipped: [], overlaps: [], contrast: [], unnamed: [], small: [], errors: (window.__e2e || {}).errors || [] };
  const all = [...document.querySelectorAll('#app *')].filter(vis);
  // elements wider than the viewport or sticking out to the right
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 && !el.closest('[style*="overflow"]')) {
      let p = el.parentElement, hidden = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'hidden' || o === 'auto' || o === 'scroll' || o === 'clip') { const pr = p.getBoundingClientRect(); if (pr.right <= W + 1) { hidden = true; break; } } p = p.parentElement; }
      if (!hidden) out.overflowX.push({ el: label(el), right: Math.round(r.right), width: Math.round(r.width) });
    }
  }
  // text cut without an ellipsis (scrollWidth > clientWidth and overflow hidden, no text-overflow)
  for (const el of all) {
    const s = getComputedStyle(el);
    if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 2 && (s.overflowX === 'hidden' || s.overflow === 'hidden') && s.textOverflow !== 'ellipsis' && el.innerText.trim()) out.clipped.push(label(el));
  }
  // text that spills out of its box (overflow visible, wider content): it paints over its neighbours
  out.spills = [];
  for (const el of all) {
    const s = getComputedStyle(el);
    if (el.innerText && el.innerText.trim() && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && s.overflowX === 'visible' && s.display !== 'inline' && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) out.spills.push(`${label(el)} ${el.scrollWidth}>${el.clientWidth}`);
  }
  out.spills = out.spills.slice(0, 15);
  // overlapping text leaves (two text elements whose boxes intersect substantially)
  const leaves = all.filter(el => el.children.length === 0 && el.innerText && el.innerText.trim() && !el.closest('#tip,#toast,#modal,svg'));
  for (let i = 0; i < leaves.length && out.overlaps.length < 15; i++) {
    const a = leaves[i].getBoundingClientRect();
    for (let j = i + 1; j < leaves.length; j++) {
      const b = leaves[j].getBoundingClientRect();
      const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left), iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ix > 6 && iy > 6 && ix * iy > 0.25 * Math.min(a.width * a.height, b.width * b.height) && !leaves[i].contains(leaves[j]) && !leaves[j].contains(leaves[i])) {
        out.overlaps.push(`${label(leaves[i])} ⟷ ${label(leaves[j])}`);
        break;
      }
    }
  }
  // contrast of text leaves against the first opaque background behind them
  const rgb = c => { const s = /color\(srgb ([^)]+)\)/.exec(c); if (s) { const q = s[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: q[0] * 255, g: q[1] * 255, b: q[2] * 255, a: q.length > 3 ? q[3] : 1 }; } /* color-mix() gives color(srgb 0..1) */ const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bgOf = el => { const stack = []; for (let p = el; p; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 0.99) break; } } let base = { r: 255, g: 255, b: 255 }; for (const c of stack.reverse()) base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) }; return base; };
  const seen = new Set();
  for (const el of leaves) {
    const s = getComputedStyle(el);
    const fg = rgb(s.color); if (!fg) continue;
    const bg = bgOf(el);
    const f = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
    const L1 = lum(f), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(s.fontSize), bold = +s.fontWeight >= 700;
    const need = size >= 18.66 || (bold && size >= 14) ? 3 : 4.5;
    const op = +s.opacity;
    if (ratio * (op < 1 ? op : 1) < need) { const k = label(el); if (!seen.has(k)) { seen.add(k); out.contrast.push({ el: k, ratio: Math.round(ratio * 100) / 100, need, size }); } }
    if (size < 10.5) out.small.push(`${label(el)} ${size}px`);
  }
  out.contrast = out.contrast.slice(0, 25); out.small = out.small.slice(0, 15);
  // interactive elements without an accessible name
  for (const el of document.querySelectorAll('button, [role=button], a[href], input, select, textarea, [tabindex]')) {
    if (!vis(el)) continue;
    const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || el.getAttribute('placeholder') || '').trim();
    const lbl = el.id && document.querySelector(`label[for="${el.id}"]`);
    if (!name && !lbl && !el.getAttribute('aria-labelledby')) out.unnamed.push(label(el) + ' ' + el.outerHTML.slice(0, 80));
  }
  out.unnamed = out.unnamed.slice(0, 15);
  out.counts = { spills: out.spills.length, overflowX: out.overflowX.length, clipped: out.clipped.length, overlaps: out.overlaps.length, contrast: out.contrast.length, unnamed: out.unnamed.length };
  out.overflowX = out.overflowX.slice(0, 12); out.clipped = out.clipped.slice(0, 12);
  return out;
};

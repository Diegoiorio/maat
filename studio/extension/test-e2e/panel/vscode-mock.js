// Level 2: what the VS Code webview host gives the panel, for a static page in Chrome.
// - acquireVsCodeApi(): records every message the panel posts (window.__e2e.sent) and answers the requests the
//   extension would answer, from the fixture (window.__FX): ready → model, files, search, timeline, saveDraft.
// - the theme: VS Code's CSS variables on <html> and the vscode-light / vscode-dark class on <body>.
// Loaded before the panel scripts, with the page nonce (the real Content-Security-Policy stays on).
'use strict';
(function () {
  const FX = window.__FX || { model: { projects: [] } };
  const THEMES = window.__E2E_THEMES || {};
  const q = new URLSearchParams(location.search);
  let state = null;
  try { state = JSON.parse(sessionStorage.getItem('e2e-state') || 'null'); } catch { state = null; }
  const e2e = window.__e2e = { sent: [], delivered: [], errors: [], theme: null };
  window.addEventListener('error', e => e2e.errors.push(String(e.message || e)));
  window.addEventListener('unhandledrejection', e => e2e.errors.push('unhandled: ' + String(e.reason && (e.reason.stack || e.reason.message) || e.reason)));
  const deliver = msg => setTimeout(() => { e2e.delivered.push(msg.type); window.dispatchEvent(new MessageEvent('message', { data: msg })); }, 0);
  e2e.deliver = deliver;
  function answer(m) {
    if (m.type === 'ready') {
      deliver({ type: 'model', data: FX.model, select: FX.select || null });
      // ?go={"view":"board"} or {"task":"<title start>"}: open a view after the model, for screenshots without clicks
      if (q.get('go')) setTimeout(() => { try { const g = JSON.parse(q.get('go')); const p = FX.model.projects[0]; if (g.task && p) { const t = p.tasks.find(x => x.title.startsWith(g.task)); g.task = t ? t.id : null; g.project = g.project || p.repo; } if (g.project === 'first' && p) g.project = p.repo; window.__maatStudio.go(g); } catch (e) { e2e.errors.push('go: ' + e.message); } }, 50);
      // ?click=["css selector", …]: clicks after the view, one every 120 ms (no eval: the panel's CSP forbids it), for screenshots of opened states
      if (q.get('click')) { let sel = []; try { sel = JSON.parse(q.get('click')); } catch (e) { e2e.errors.push('click: ' + e.message); } sel.forEach((s, i) => setTimeout(() => { const el = document.querySelector(s); if (el) el.click(); else e2e.errors.push('click: no ' + s); }, 200 + 120 * i)); }
      return;
    }
    if (m.type === 'files') return deliver({ type: 'files', project: m.project, files: (FX.files || {})[m.project] || [] });
    if (m.type === 'predict') return deliver({ type: 'predict', hits: [] });
    if (m.type === 'saveDraft') return deliver({ type: 'draftSaved', id: (m.draft && m.draft.id) || 'dE2E' + e2e.sent.length, tmp: m.tmp });
    if (m.type === 'search') {
      const key = String(m.q || '').trim().toLowerCase();
      const r = (FX.search || {})[key] || { q: m.q, terms: [key], hits: [], total: 0, truncated: false, ms: 1 };
      return deliver({ type: 'searchResults', seq: m.seq, scope: m.scope || '', ...r, q: m.q });
    }
    if (m.type === 'action' && m.action === 'timeline') {
      const t = (FX.timeline || {})[m.id];
      return deliver(t || { type: 'timeline', project: m.project, id: m.id, data: { tl: null, cps: [], rp: [], max: 30, at: Date.now() } });
    }
    if (m.type === 'action') return deliver({ type: 'toast', text: `[e2e] ${m.action}${m.id ? ' · ' + m.id : ''}` });
  }
  window.acquireVsCodeApi = function () {
    if (window.__acquired) throw new Error('acquireVsCodeApi called twice');
    window.__acquired = true;
    return {
      postMessage(m) { e2e.sent.push(JSON.parse(JSON.stringify(m))); answer(m); },
      getState() { return state; },
      setState(s) { state = s; try { sessionStorage.setItem('e2e-state', JSON.stringify(s)); } catch { /* pieno */ } },
    };
  };
  e2e.setTheme = function (name) {
    const t = THEMES[name];
    if (!t) throw new Error('unknown theme ' + name);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(t.vars)) root.style.setProperty(k, v);
    const apply = () => { document.body.classList.remove('vscode-light', 'vscode-dark'); document.body.classList.add(t.kind); document.body.dataset.vscodeThemeKind = t.kind; document.body.dataset.vscodeThemeName = t.name; };
    if (document.body) apply(); else document.addEventListener('DOMContentLoaded', apply);
    e2e.theme = name;
  };
  e2e.reset = () => { sessionStorage.removeItem('e2e-state'); };
  e2e.setTheme(q.get('theme') || 'dark');
})();

'use strict';
require('./lang-it');
// Il riquadro «Da sistemare» del pannello: «Sistema tutto automaticamente» in cima, il pulsante di ogni voce,
// l'avanzamento e il riepilogo che arrivano dall'estensione (media/panel/autofix.js e project.js), caricati come nella webview.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()),
  apply: () => any(), construct: () => any(), set: () => true,
});
function panel() {
  const on = {};
  const ctx = vm.createContext({ document: any(), addEventListener: (t, fn) => (on[t] = on[t] || []).push(fn), requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("MaatI18n.setLang('it')", ctx);
  const fire = msg => (on.message || []).forEach(fn => { try { fn({ data: msg }); } catch { /* il ridisegno nel finto non serve */ } });
  return { ctx, fire, html: p => vm.runInContext(`envPanel(${JSON.stringify(p)})`, ctx) };
}

const P = { repo: '/r/negozio', env: [
  { key: 'maat', level: 'error', title: 'Maat non è installato per questo progetto', text: 't', auto: 'setup', autoLabel: 'Installa Maat' },
  { key: 'tests', level: 'warn', title: 'Nessun comando per i test', text: 't', auto: 'tests', autoLabel: 'Configura automaticamente', action: 'setTestCommand' },
  { key: 'login-method', level: 'warn', title: 'Il microfono di Claude chiede l\'account claude.ai', text: 't', guide: 'loginMethod', autoLabel: 'Apri il terminale con il comando' },
] };

test('«Da sistemare»: il pulsante globale, un pulsante per voce, «Scegli il comando…» resta come alternativa', () => {
  const { html } = panel();
  const h = html(P);
  assert.match(h, /data-act="autofixAll"[^>]*>✦ Sistema tutto automaticamente</);
  assert.match(h, /data-act="autofix" data-arg="setup"[^>]*>Installa Maat</);
  assert.match(h, /class="btn small primary" data-act="autofix" data-arg="tests"[^>]*>Configura automaticamente</);
  assert.match(h, /class="btn small" data-act="autofix" data-arg="loginMethod"/, 'il passo guidato non è il pulsante principale');
  assert.match(h, /data-act="setTestCommand"[^>]*>Scegli il comando…</);
  assert.match(h, /data-act="envRecheck"/);
  assert.strictEqual(html({ repo: '/r/x', env: [] }), '', 'niente da sistemare: niente riquadro');
  assert.doesNotMatch(html({ repo: '/r/y', env: [{ key: 'x', level: 'warn', title: 'a', text: 'b' }] }), /autofixAll/, 'senza correzioni, niente pulsante globale');
});

test('avanzamento e riepilogo: stato per voce, pulsanti disattivati mentre lavora, riepilogo anche quando è tutto sistemato', () => {
  const { html, fire } = panel();
  fire({ type: 'autofixStep', project: P.repo, index: 0, total: 3, id: 'setup', title: 'Maat', state: 'run' });
  let h = html(P);
  assert.match(h, /data-act="autofixAll" disabled/);
  assert.match(h, /Sistemo…/);
  fire({ type: 'autofixStep', project: P.repo, index: 0, total: 3, id: 'setup', title: 'Maat', state: 'fixed' });
  fire({ type: 'autofixStep', project: P.repo, index: 1, total: 3, id: 'tests', title: 'Test', state: 'failed', reason: 'npm test non risponde' });
  h = html(P);
  assert.match(h, /af-fixed[^>]*>✓ sistemata/);
  assert.match(h, /af-failed[^>]*>✕ non riuscita — npm test non risponde/);
  fire({ type: 'autofixDone', project: P.repo, summary: { fixed: [{ title: 'Maat', reason: '' }], needs: [{ title: 'Microfono', reason: 'premi Invio' }], failed: [{ title: 'Test', reason: 'npm test non risponde' }] } });
  h = html(P);
  assert.doesNotMatch(h, /disabled/);
  assert.match(h, /Sistemate: 1 · da fare da te: 1 · non riuscite: 1/);
  assert.match(h, /→ <b>Microfono<\/b> <span class="muted">— premi Invio/);
  // tutto sistemato: il riquadro resta con il riepilogo, finché lo chiudi
  assert.match(html({ repo: P.repo, env: [] }), /Sistemate: 1/);
  assert.strictEqual(html({ repo: '/r/altro', env: [] }), '', 'il riepilogo è del suo progetto');
});

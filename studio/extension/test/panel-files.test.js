'use strict';
// Il pannello è diviso nei file di media/panel/: ognuno deve essere caricato dalla webview (un tag <script> con il nonce,
// nell'ordine giusto) e finire nel pacchetto .vsix; caricati in quell'ordine, devono partire senza errori.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const PANEL = path.join(ROOT, 'media', 'panel');
const files = () => fs.readdirSync(PANEL).filter(f => f.endsWith('.js')).sort();
const scripts = () => {
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  return [...src.matchAll(/<script ([^>]*)src="\$\{u\('([^']+)'\)\}"><\/script>/g)].map(m => ({ attrs: m[1], file: m[2] }));
};

test('pannello: ogni file di media/panel/ ha il suo tag <script> con il nonce, una volta sola', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'media', 'panel.js')), 'media/panel.js non deve tornare: il pannello sta in media/panel/');
  const tags = scripts().filter(s => s.file.startsWith('panel/'));
  for (const s of tags) assert.match(s.attrs, /nonce="\$\{nonce\}"/, `${s.file} senza nonce`);
  assert.deepStrictEqual(tags.map(s => s.file.slice('panel/'.length)).sort(), files(), 'tag <script> e file di media/panel/ devono coincidere');
  assert.strictEqual(tags[0].file, 'panel/core.js', 'core.js per primo: definisce lo stato e le utilità comuni');
  assert.strictEqual(tags[tags.length - 1].file, 'panel/main.js', 'main.js per ultimo: avvia il pannello');
});

test('pannello: i file di media/panel/ finiscono nel pacchetto .vsix', () => {
  const py = fs.readFileSync(path.join(ROOT, '..', 'tools', 'build-vsix.py'), 'utf8');
  const m = /^INCLUDE = \[(.*)\]\s*$/m.exec(py);
  assert.ok(m, 'manca INCLUDE in tools/build-vsix.py');
  const include = [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
  for (const f of files()) {
    const rel = `media/panel/${f}`;
    assert.ok(include.some(i => rel === i || rel.startsWith(i + '/')), `${rel} non è nel pacchetto (INCLUDE: ${include.join(', ')})`);
  }
});

// Un oggetto finto che risponde a tutto: basta per far girare il codice che i file eseguono al caricamento.
const any = () => new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()),
  apply: () => any(), construct: () => any(), set: () => true,
});

test('pannello: gli script della webview, nell\'ordine dei tag, si caricano senza errori e mandano «ready»', () => {
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const s of scripts()) {
    const file = path.join(ROOT, 'media', s.file);
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: s.file });
  }
  assert.ok((ctx.window.__sent || []).some(m => m.type === 'ready'), 'il pannello non ha mandato «ready»');
  // la riga dal vivo di «Adesso»: dati della sessione, non la funzione delle traduzioni (era rotta)
  assert.match(vm.runInContext("liveLine({ feed: [{ kind: 'read', verb: 'Legge', text: 'a.txt' }, { kind: 'you', text: 'x' }] })", ctx), /Legge a\.txt/);
  assert.strictEqual(vm.runInContext('liveLine(null)', ctx), '');
  assert.strictEqual(typeof ctx.window.__maatStudio.render, 'function');
});

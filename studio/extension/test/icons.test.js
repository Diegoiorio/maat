'use strict';
// Le icone dell'interfaccia del pannello: niente emoji che in alcuni font diventano quadratini (🌐, 🔎, ✅, ⏳…).
// Al loro posto simboli testuali comuni o le piccole SVG di ICON (media/panel/core.js). Il 🎙 resta solo dentro i
// testi da tradurre, dove nomina l'icona del microfono nei campi (che è una SVG).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = ['extension.js', 'media/specq.js', 'media/attn.js', 'media/away.js', 'media/day.js',
  ...fs.readdirSync(path.join(ROOT, 'media', 'panel')).filter(f => f.endsWith('.js')).map(f => `media/panel/${f}`)];
// emoji fuori dal piano di base (U+1F000…), selettore di variante emoji, e quelli del piano di base che i font
// mostrano solo come emoji a colori; e i simboli rari che molti font non hanno (⑃ U+2443, ⧉ U+29C9: quadratini in
// Chrome su Linux con i font di VS Code)
const RISKY = /[\u{1F000}-\u{1FFFF}\uFE0F\u23E9-\u23FA\u2705\u274C\u274E\u26A1\u2B50\u2B55\u2443\u29C9]/u;
// i testi dentro L('…') e i commenti non sono icone
const strip = src => src
  .replace(/\b(?:L|LE|LK)\(\s*(['"`])(?:\\.|(?!\1)[\s\S])*?\1/g, 'L(\'\'')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/\s\/\/ .*$/gm, '');

test('nessuna emoji a rischio di quadratino nelle icone del pannello', () => {
  const bad = [];
  for (const f of FILES) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    strip(fs.readFileSync(p, 'utf8')).split('\n').forEach((l, i) => { const m = RISKY.exec(l); if (m) bad.push(`${f}:${i + 1} ${m[0]} ${l.trim().slice(0, 80)}`); });
  }
  assert.deepStrictEqual(bad, []);
});

test('le intestazioni della Configurazione e il pulsante Chat usano le SVG del pannello', () => {
  const setup = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'setup.js'), 'utf8');
  for (const [icon, label] of [['globe', 'Lingua'], ['gear', 'Come lavorano le nuove task'], ['mic', 'Microfono nei campi']]) {
    assert.ok(setup.includes(`\${ICON.${icon}} \${L('${label}')}`), label);
  }
  const core = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'core.js'), 'utf8');
  assert.match(core, /globe: '<svg class="i"/);
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'flow.js'), 'utf8'), /data-act="openChat"[^`]*>\$\{ICON\.chat\} \$\{L\('Chat'\)\}<\/button>/);
});

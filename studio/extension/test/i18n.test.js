'use strict';
// Lingua dell'interfaccia: inglese predefinito, italiano a scelta. Ogni testo dentro L(...) deve avere la traduzione
// inglese, con gli stessi segnaposto {n}; nessun L riceve un template con ${...} (non si potrebbe tradurre).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const I = require('../media/i18n');

const ROOT = path.join(__dirname, '..');
const SOURCES = ['extension.js', ...fs.readdirSync(path.join(ROOT, 'media', 'panel')).filter(f => f.endsWith('.js')).map(f => `media/panel/${f}`), 'media/day.js', 'media/away.js', 'media/specq.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter(f => f.endsWith('.js')).map(f => `lib/${f}`)];

// i primi argomenti letterali di L( … ), LE( … ) e LK( … ) (i testi della cronologia): '…', "…" o `…` senza ${}
function keysIn(src) {
  const out = [], bad = [];
  const re = /\b(?:L|LE|LK)\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1\s*[,)]/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1] === '`' && m[2].includes('${')) { bad.push(m[2].slice(0, 60)); continue; }
    out.push(new Function(`return ${m[1]}${m[2]}${m[1]};`)());
  }
  for (const m2 of src.matchAll(/\b(?:L|LE|LK)\(\s*`[^`]*\$\{/g)) bad.push(m2[0].slice(0, 60));
  return { out, bad: [...new Set(bad)] };
}
const holes = s => [...String(s).matchAll(/\{(\d+)\}/g)].map(x => x[1]).sort().join(',');

test('ogni testo dentro L ha la traduzione inglese, con gli stessi segnaposto', () => {
  I._reset();
  const dict = I.dict();
  const missing = [], badHoles = [], badTpl = [];
  let n = 0;
  for (const f of SOURCES) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    const { out, bad } = keysIn(fs.readFileSync(p, 'utf8'));
    n += out.length;
    for (const b of bad) badTpl.push(`${f}: ${b}`);
    for (const k of out) {
      if (!Object.prototype.hasOwnProperty.call(dict, k)) missing.push(`${f}: ${k}`);
      else if (holes(k) !== holes(dict[k])) badHoles.push(`${f}: «${k}» → «${dict[k]}»`);
    }
  }
  assert.deepStrictEqual(badTpl, [], 'L con ${...}: usare {0} e gli argomenti');
  assert.deepStrictEqual([...new Set(missing)], [], 'testi senza traduzione');
  assert.deepStrictEqual(badHoles, [], 'segnaposto diversi');
  assert.ok(n > 0);
});

test('una chiave in più dizionari ha la stessa traduzione (vince l\'ultimo caricato: non deve cambiare nulla)', () => {
  const dir = path.join(ROOT, 'media', 'i18n');
  const seen = new Map(), clash = [];
  for (const f of fs.readdirSync(dir).filter(x => /^en-.*\.js$/.test(x)).sort()) {
    const d = require(path.join(dir, f));
    for (const [k, v] of Object.entries(d)) { if (seen.has(k) && seen.get(k).v !== v) clash.push(`«${k}»: ${seen.get(k).f} «${seen.get(k).v}» / ${f} «${v}»`); seen.set(k, { f, v }); }
  }
  assert.deepStrictEqual(clash, []);
});

test('L: inglese con traduzione e segnaposto; italiano com\'è; senza traduzione resta il testo', () => {
  I._reset();
  I.setLang('en');
  const d = I.dict();
  d['Prova {0} di {1}'] = 'Try {0} of {1}';
  assert.strictEqual(I.L('Prova {0} di {1}', 2, 'tre'), 'Try 2 of tre');
  I.setLang('it');
  assert.strictEqual(I.L('Prova {0} di {1}', 2, 'tre'), 'Prova 2 di tre');
  I.setLang('en');
  assert.strictEqual(I.L('Mai visto {0}', 'x'), 'Mai visto x');
  // contesto: stesso testo italiano, voci inglesi diverse
  assert.strictEqual(I.L('azione\u0004Ferma'), 'Stop');
  assert.strictEqual(I.L('Ferma'), d['Ferma'] || 'Ferma');
  assert.notStrictEqual(I.L('azione\u0004Ferma'), I.L('Ferma'));
  I.setLang('it');
  assert.strictEqual(I.L('azione\u0004Ferma'), 'Ferma', 'in italiano il contesto non si vede');
  I.setLang('xx');
  assert.strictEqual(I.getLang(), 'en', 'lingua sconosciuta: inglese');
  I._reset();
});

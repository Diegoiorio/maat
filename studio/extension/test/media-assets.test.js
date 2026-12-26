'use strict';
// Icon and screenshots: the files package.json, the walkthrough and the READMEs point to exist, are what VS Code
// expects (PNG 128×128 icon, one-colour SVG for the activity bar) and stay small.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
const pngSize = f => { const b = fs.readFileSync(f); assert.strictEqual(b.toString('latin1', 1, 4), 'PNG', `${f} is not a PNG`); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const images = (md, base) => [...fs.readFileSync(md, 'utf8').matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map(m => path.resolve(base, m[1]));

test('icona: PNG 128×128 per l\'estensione, SVG a un colore per la barra delle attività', () => {
  assert.ok(pkg.icon, 'package.json icon');
  assert.deepStrictEqual(pngSize(path.join(EXT, pkg.icon)), [128, 128]);
  const bar = pkg.contributes.viewsContainers.activitybar[0].icon;
  const svg = fs.readFileSync(path.join(EXT, bar), 'utf8');
  assert.match(svg, /fill="currentColor"/, 'segue il colore del tema');
  // solo il bianco e il nero della maschera: nessun colore fisso, nessuno sfondo
  const colours = [...svg.matchAll(/#[0-9a-fA-F]{3,6}\b/g)].map(m => m[0].toLowerCase());
  assert.deepStrictEqual([...new Set(colours)].sort(), ['#000', '#fff']);
  assert.ok(!/<rect width="64" height="64"[^>]*fill="(?!#fff)/.test(svg), 'nessun rettangolo di sfondo');
});

test('schermate: quelle del walkthrough e dei README esistono, in inglese e in italiano, sotto i 300 KB', () => {
  const found = [];
  for (const s of pkg.contributes.walkthroughs[0].steps) { const md = path.join(EXT, s.media.markdown); found.push(...images(md, path.dirname(md))); }
  found.push(...images(path.join(EXT, 'README.md'), EXT));
  const root = path.join(EXT, '..', 'README.md');
  if (fs.existsSync(root)) found.push(...images(root, path.dirname(root)));
  assert.ok(found.length >= 8, `immagini trovate: ${found.length}`);
  for (const f of found) { assert.ok(fs.existsSync(f), `manca ${f}`); assert.ok(f.startsWith(path.join(EXT, 'media') + path.sep), `fuori da media/, non finirebbe nel pacchetto: ${f}`); }
  const dir = path.join(EXT, 'media', 'screenshots');
  const it = fs.readdirSync(path.join(dir, 'it')).sort(), en = fs.readdirSync(path.join(dir, 'en')).sort();
  assert.deepStrictEqual(it, en, 'stesse schermate nelle due lingue');
  for (const l of ['it', 'en']) for (const f of fs.readdirSync(path.join(dir, l))) {
    const p = path.join(dir, l, f);
    assert.ok(fs.statSync(p).size < 300 * 1024, `${l}/${f}: ${fs.statSync(p).size} byte`);
    const [w, h] = pngSize(p); assert.ok(w >= 1000 && h >= 600, `${l}/${f}: ${w}×${h}`);
  }
});

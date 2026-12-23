'use strict';
require('./lang-it');
// Nessun percorso di una macchina in quello che si pubblica (cartelle utente di Windows, /mnt/c di WSL, home Linux).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SKIP = new Set(['dist', 'node_modules', '.git']);
const TEXT = /\.(js|json|md|ps1|sh|py|css|html|svg|txt)$/i;
const BAD = [/[A-Z]:[\\/]+Users[\\/]+(?!<|\$|%|\.\.\.)[\w.-]+/i, /\/mnt\/[a-z]\//, /\/home\/(?!runner\b)[a-z][\w-]*\//];

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p); else if (TEXT.test(e.name) && p !== __filename) yield p;
  }
}

test('nessun percorso di macchina nei file pubblicati', () => {
  const hits = [];
  for (const f of files(ROOT)) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (BAD.some(r => r.test(l))) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${l.trim().slice(0, 120)}`); });
  }
  assert.deepStrictEqual(hits, []);
});

'use strict';
require('./lang-it');
// Un file «nul» nella cartella della task (creato da una redirezione «> nul» in bash): git per Windows non lo legge e,
// oltre a «unable to index file 'nul'», scrive «short read while indexing nul» e «nul: failed to insert into database».
// Maat saltava già i file non indicizzabili, ma quelle due righe facevano fallire tutto il punto di ripristino
// (segnalato nell'uso vero, 0.19.4). Ora sono riconosciute come parte dello stesso file saltato.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

function withFakeGit(stderr, code, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-fakegit-'));
  const bin = path.join(dir, 'git');
  fs.writeFileSync(path.join(dir, 'stderr.txt'), stderr);
  fs.writeFileSync(bin, `#!/bin/sh\ncat '${path.join(dir, 'stderr.txt')}' >&2\nexit ${code}\n`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${old}`;
  return Promise.resolve().then(fn).finally(() => { process.env.PATH = old; fs.rmSync(dir, { recursive: true, force: true }); });
}

test('UI-1 il file «nul» di Windows viene saltato, non fa fallire l\'aggiunta', { skip: process.platform === 'win32' }, async () => {
  const G = require('../lib/git');
  const err = "warning: in the working copy of 'a.vue', LF will be replaced by CRLF the next time Git touches it\nerror: short read while indexing nul\nerror: nul: failed to insert into database\nerror: unable to index file 'nul'\n";
  await withFakeGit(err, 1, async () => {
    assert.deepStrictEqual(await G.addAll(os.tmpdir()), ['nul']);
  });
});

test('UI-2 un errore diverso fa ancora fallire (le righe nuove valgono solo come compagne)', { skip: process.platform === 'win32' }, async () => {
  const G = require('../lib/git');
  await withFakeGit('error: short read while indexing nul\nfatal: index file corrupt\n', 128, async () => {
    await assert.rejects(G.addAll(os.tmpdir()), /index file corrupt/);
  });
  await withFakeGit('error: something else entirely\n', 1, async () => {
    await assert.rejects(G.addAll(os.tmpdir()), /something else entirely/);
  });
});

test('UI-3 (revisione D) per un file vero le stesse righe sono un errore: il file non resta fuori dal commit in silenzio', { skip: process.platform === 'win32' }, async () => {
  const G = require('../lib/git');
  const err = "error: short read while indexing src/app.js\nerror: src/app.js: failed to insert into database\nerror: unable to index file 'src/app.js'\n";
  await withFakeGit(err, 1, async () => {
    await assert.rejects(G.addAll(os.tmpdir()), /short read while indexing src\/app\.js/);
  });
  // i nomi riservati di Windows, anche in una sottocartella o con estensione, restano saltati
  const nul = "error: short read while indexing web/aux.txt\nerror: web/aux.txt: failed to insert into database\nerror: unable to index file 'web/aux.txt'\n";
  await withFakeGit(nul, 1, async () => {
    assert.deepStrictEqual(await G.addAll(os.tmpdir()), ['web/aux.txt']);
  });
});

'use strict';
require('./lang-it');
// Ciclo 14 di revisione (0.19.4): variabili di make arrivate come ambiente e cache dei Makefile letti, «env -» ed
// «env --ignore-environment», «::» con più di 50 ricette, commento prima del «;». Casi presi dalle sonde del revisore
// della validità. Nessuna pubblicazione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dd = require('../lib/deploy-detect');
const made = [];
const tmp = p => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const put = (d, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } };
const rk = (d, c) => dd.devRiskInfo(d, c);
const show = r => JSON.stringify({ risk: r.risk, files: r.files, un: r.unresolved });

test('R14-1 stessa ricetta annidata con due valori arrivati come ambiente: entrambi i file', () => {
  const d = tmp('p1-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) mid V=a\n\t$(MAKE) mid V=b\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'include cfg/$(V).mk\ndeploy:\n\ttrue\n', 'web/cfg/a.mk': 'X = 1\n', 'web/cfg/b.mk': 'X = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/cfg/a.mk') && r.files.includes('web/cfg/b.mk'), show(r));
});

test('R14-2 la variabile passata come ambiente non resta dopo la chiamata', () => {
  const d = tmp('p2-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) mid V=dev\n\t$(MAKE) -C web2 deploy\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'deploy:\n\ttrue\n',
    'web2/Makefile': 'V ?= prod\ninclude cfg/$(V).mk\ndeploy:\n\ttrue\n', 'web2/cfg/dev.mk': 'X = 1\n', 'web2/cfg/prod.mk': 'X = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web2/cfg/prod.mk') && !r.files.includes('web2/cfg/dev.mk'), show(r));
});

test('R14-3 «::» con più di 50 ricette: ambiguo', () => {
  const d = tmp('p3-');
  put(d, { 'Makefile': 'deploy-dev::\n\ttrue\n\n'.repeat(50) + 'deploy-dev::\n\tvercel deploy --prod\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok((r.unresolved || []).includes('make deploy-dev: troppe righe'), show(r));
});

test('R14-4 env - e env --ignore-environment come env -i', () => {
  const WEB = { 'web/Makefile': 'CONFIG ?= config/prod.mk\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n', 'web/config/prod.mk': 'HOST = 1\n', 'web/config/dev.mk': 'HOST = 2\n' };
  for (const pre of ['env - PATH=$$PATH $(MAKE)', 'env --ignore-environment PATH=$$PATH $(MAKE)']) {
    const d = tmp('p6-');
    put(d, { ...WEB, 'Makefile': `deploy-dev:\n\t${pre} -C web deploy\n` });
    const r = rk(d, 'make deploy-dev CONFIG=config/dev.mk');
    assert.ok(r.files.includes('web/config/prod.mk') && !r.files.includes('web/config/dev.mk'), `${pre} ${show(r)}`);
  }
});

test('R14-5 commento sulla riga dell\'obiettivo con «;»', () => {
  const d = tmp('p7-');
  put(d, { 'Makefile': 'deploy-dev: # nota ; vercel deploy --prod\n\tvercel deploy\n' });
  const r = rk(d, 'make deploy-dev');
  assert.notStrictEqual(r.risk, 'prod', show(r));
});

test('R14-6 obiettivo definito nell\'include scelto dall\'ambiente, due valori: entrambe le ricette', () => {
  const d = tmp('p1b-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) mid V=a\n\t$(MAKE) mid V=b\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'include cfg/$(V).mk\n', 'web/cfg/a.mk': 'deploy:\n\ttrue\n', 'web/cfg/b.mk': 'deploy:\n\t./ship.sh\n', 'web/ship.sh': '#!/bin/sh\nrsync -a dist/ prod.example.com:/srv\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/ship.sh'), show(r));
});

test('R14-7 Makefile letto prima con V dall\'ambiente e poi senza V: il default di «?=»', () => {
  const d = tmp('p10-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) mid V=dev\n\t$(MAKE) -C web deploy\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'V ?= prod\ninclude cfg/$(V).mk\ndeploy:\n\ttrue\n', 'web/cfg/dev.mk': 'X = 1\n', 'web/cfg/prod.mk': 'X = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/cfg/prod.mk') && r.files.includes('web/cfg/dev.mk'), show(r));
});

test('R14-8 come P10 con «include $(CONFIG)»', () => {
  const d = tmp('p10b-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) mid CONFIG=cfg/dev.mk\n\t$(MAKE) -C web deploy\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'CONFIG ?= cfg/prod.mk\ninclude $(CONFIG)\ndeploy:\n\ttrue\n', 'web/cfg/dev.mk': 'X = 1\n', 'web/cfg/prod.mk': 'X = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/cfg/prod.mk') && r.files.includes('web/cfg/dev.mk'), show(r));
});

test('R14-9 Makefile letto prima senza V e poi con V dall\'ambiente: il file dell\'ambiente', () => {
  const d = tmp('p12-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) -C web deploy\n\t$(MAKE) mid V=dev\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'V ?= prod\ninclude cfg/$(V).mk\ndeploy:\n\ttrue\n', 'web/cfg/dev.mk': 'X = 1\n', 'web/cfg/prod.mk': 'X = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/cfg/prod.mk') && r.files.includes('web/cfg/dev.mk'), show(r));
});

test('R14-10 stesso obiettivo, ambiente diverso, che lo passa a un make più interno', () => {
  const d = tmp('p1c-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) mid V=a\n\t$(MAKE) mid V=b\nmid:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'deploy:\n\t$(MAKE) -C sub ship\n', 'web/sub/Makefile': 'include cfg/$(V).mk\nship:\n\ttrue\n', 'web/sub/cfg/a.mk': 'X = 1\n', 'web/sub/cfg/b.mk': 'X = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/sub/cfg/a.mk') && r.files.includes('web/sub/cfg/b.mk'), show(r));
});

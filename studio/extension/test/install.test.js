'use strict';
require('./lang-it');
// install.sh (Mac e Linux): VS Code e Git finti, Releases finte su file:// locali. Nessuna rete, nessun VS Code vero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'install.sh');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-install-')));
const zip = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from('pacchetto')]);
const asset = (ver, body = zip) => { const p = path.join(dir, 'download', `studio-v${ver}`, 'maat-studio.vsix'); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); return 'file://' + p; };
const feed = (name, urls) => { const p = path.join(dir, name); fs.writeFileSync(p, JSON.stringify(urls.map((u, i) => ({ tag_name: `t${i}`, assets: [{ name: 'maat-studio.vsix', browser_download_url: u }] })), null, 2)); return 'file://' + p; };
const exe = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return p; };
const codeLog = path.join(dir, 'code.log');
const CODE = exe('code-finto', `echo "ARGS $*" >> "${codeLog}"; if [ "$1" = --install-extension ]; then cp "$2" "${dir}/installato.vsix"; fi`);
const GIT_OK = exe('git-nuovo', 'echo "git version 2.45.1"');
const GIT_OLD = exe('git-vecchio', 'echo "git version 2.30.2 (Apple Git-1)"');

function run(env) {
  try { fs.unlinkSync(codeLog); } catch {}
  try { fs.unlinkSync(path.join(dir, 'installato.vsix')); } catch {}
  const r = spawnSync('sh', [SCRIPT], { encoding: 'utf8', input: '', timeout: 30000, env: { ...process.env, MAAT_STUDIO_CODE: CODE, MAAT_STUDIO_GIT: GIT_OK, MAAT_STUDIO_NO_OPEN: '1', MAAT_STUDIO_YES: '0', ...env } });
  const log = fs.existsSync(codeLog) ? fs.readFileSync(codeLog, 'utf8').trim().split('\n') : [];
  return { ...r, log };
}

test('install.sh: sceglie la versione più nuova fra le Releases, la installa in VS Code e dice cosa succede dopo', () => {
  const r = run({ MAAT_STUDIO_RELEASES_URL: feed('rel.json', [asset('3.2.0'), 'file:///altro/download/v9.0.0/maat.vsix', asset('3.10.0'), asset('0.9.0')]) });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Downloading Maat Studio 3\.10\.0/);
  assert.match(r.stdout, /Maat Studio 3\.10\.0: installed/);
  assert.match(r.stdout, /Git: 2\.45\.1/);
  assert.match(r.stdout, /Configura automaticamente/);
  assert.strictEqual(r.log.length, 1);
  assert.match(r.log[0], /^ARGS --install-extension .*maat-studio\.vsix --force$/);
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, 'installato.vsix')), zip);
});

test('install.sh: un pacchetto dato a mano; alla fine apre VS Code; Git vecchio è un avviso, non un blocco', () => {
  const local = path.join(dir, 'mio.vsix'); fs.writeFileSync(local, zip);
  const r = run({ MAAT_STUDIO_VSIX: local, MAAT_STUDIO_GIT: GIT_OLD, MAAT_STUDIO_NO_OPEN: '' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Warning: Git 2\.30\.2 is older than 2\.38\.0/);
  assert.doesNotMatch(r.stdout, /Downloading/);
  assert.deepStrictEqual(r.log.map(l => l.replace(/ \S*maat-studio\.vsix/, ' F')), ['ARGS --install-extension F --force', 'ARGS']);
});

test('install.sh: niente da installare se il file non è un .vsix o se non ci sono Releases', () => {
  let r = run({ MAAT_STUDIO_RELEASES_URL: feed('rotta.json', [asset('5.0.0', Buffer.from('<html>404</html>'))]) });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /not a \.vsix package/);
  assert.deepStrictEqual(r.log, []);
  r = run({ MAAT_STUDIO_RELEASES_URL: feed('vuota.json', []) });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /No Maat Studio release found/);
  assert.deepStrictEqual(r.log, []);
});

test('install.sh: senza VS Code lo dice e si ferma', () => {
  const r = run({ MAAT_STUDIO_CODE: path.join(dir, 'non-esiste'), MAAT_STUDIO_VSIX: path.join(dir, 'mio.vsix') });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /VS Code is needed/);
});

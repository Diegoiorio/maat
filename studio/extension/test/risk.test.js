'use strict';
require('./lang-it');
// Rischio delle modifiche (lib/risk.js): le regole una per una, l'ordine dei file, il riepilogo per la conferma di unione.
const test = require('node:test');
const assert = require('node:assert');
const RK = require('../lib/risk');

const F = (file, extra = {}) => ({ file, status: 'M', add: 3, del: 1, planned: false, ...extra });
const one = (file, extra, opts) => RK.assess([F(file, extra)], opts).files[0];
const codes = r => r.reasons.map(x => x.code);

test('rischio: codice cambiato senza test cambiati nella task', () => {
  const r = RK.assess([F('src/cart.js'), F('README.md')], { allFiles: ['src/cart.js', 'test/cart.test.js', 'README.md'] });
  const cart = r.files.find(x => x.file === 'src/cart.js');
  assert.deepStrictEqual(codes(cart), ['tests']);
  assert.match(cart.reasons[0].why, /la task non ha cambiato nessun test/);
  assert.deepStrictEqual(codes(r.files.find(x => x.file === 'README.md')), [], 'la documentazione non è codice');
  assert.strictEqual(r.testsTouched, false);
});

test('rischio: la task cambia un test, ma il file non ha un test corrispondente', () => {
  const r = RK.assess([F('src/cart.js'), F('src/price.ts'), F('test/cart.test.js')], { allFiles: ['src/cart.js', 'src/price.ts'] });
  assert.deepStrictEqual(codes(r.files.find(x => x.file === 'src/cart.js')), [], 'il test nuovo della task copre cart.js');
  const price = r.files.find(x => x.file === 'src/price.ts');
  assert.deepStrictEqual(codes(price), ['tests']);
  assert.match(price.reasons[0].why, /Nessun test corrispondente/);
  assert.deepStrictEqual(codes(r.files.find(x => x.file === 'test/cart.test.js')), [], 'un test non chiede un test');
  assert.strictEqual(r.testsTouched, true);
});

test('rischio: nessun test corrispondente e nessun test cambiato; senza elenco del repository la regola del corrispondente tace', () => {
  assert.match(one('lib/pay.py', {}, { allFiles: ['lib/pay.py'] }).reasons[0].why, /nessun test corrispondente e la task non ne ha cambiati/);
  assert.match(one('lib/pay.py').reasons[0].why, /la task non ha cambiato nessun test/);
  // i nomi dei test nelle varie lingue
  for (const t of ['tests/test_pay.py', 'lib/pay_test.go', 'src/PayTest.java', 'spec/pay_spec.rb', 'src/__tests__/pay.tsx', 'pay.spec.ts']) {
    assert.ok(RK.isTestFile(t), t);
    assert.strictEqual(RK.stem(t), 'pay', t);
  }
  assert.deepStrictEqual(codes(one('lib/pay.py', {}, { allFiles: ['lib/pay.py', 'tests/test_pay.py'] })), ['tests'], 'corrispondente sì, ma non cambiato');
});

test('rischio: file delicati, uno per tipo', () => {
  const cases = {
    'db/migrations/0042_add_coupon.sql': 'migration',
    'prisma/schema.prisma': 'migration',
    'src/auth/login.ts': 'security',
    'app/middleware/permissions.py': 'security',
    '.env.production': 'config',
    'config/app.yml': 'config',
    'Dockerfile': 'config',
    'package.json': 'deps',
    'package-lock.json': 'deps',
    'requirements.txt': 'deps',
    'go.sum': 'deps',
    '.github/workflows/ci.yml': 'ci',
    '.gitlab-ci.yml': 'ci',
  };
  for (const [file, code] of Object.entries(cases)) assert.ok(codes(one(file)).includes(code), `${file} → ${code}: ${codes(one(file))}`);
  assert.match(one('yarn.lock').reasons.find(x => x.code === 'deps').why, /File di blocco/);
  assert.ok(!codes(one('src/author.js')).includes('security'), '«author» non è «auth»');
  assert.ok(!codes(one('package-lock.json')).includes('generated'), 'un lockfile è una dipendenza, non un generato');
});

test('rischio: modifiche molto grandi, alla soglia esatta', () => {
  const T = RK.LARGE_CHANGE_LINES;
  assert.ok(codes(one('docs/a.md', { add: T - 10, del: 10 })).includes('large'));
  assert.ok(!codes(one('docs/a.md', { add: T - 11, del: 10 })).includes('large'));
});

test('rischio: file cancellati, generati e binari', () => {
  assert.deepStrictEqual(codes(one('src/old.js', { status: 'D' }, { allFiles: [] })), ['deleted'], 'un file tolto non chiede test');
  assert.ok(codes(one('dist/app.min.js')).includes('generated'));
  assert.ok(codes(one('src/api.pb.go')).includes('generated'));
  assert.ok(codes(one('assets/logo.png', { add: null, del: null })).includes('binary'));
  assert.ok(codes(one('data/blob.xyz', { add: null, del: null })).includes('binary'), 'git dice «binario» (righe non contate)');
  assert.deepStrictEqual(codes(one('notes.txt')), []);
});

test('rischio: ordine dal più rischioso, «da guardare per primi» dalla soglia, i previsti dal piano esclusi', () => {
  const r = RK.assess([
    F('README.md'),
    F('src/util.js', { add: 1, del: 0 }),
    F('db/migrations/1.sql'),
    F('src/auth/token.js'),
    F('src/big.js', { add: 900, del: 0 }),
    F('src/plan.js', { planned: true, status: 'P' }),
  ], { allFiles: [] });
  assert.deepStrictEqual(r.files.map(x => x.file), ['src/auth/token.js', 'db/migrations/1.sql', 'src/big.js', 'src/util.js', 'README.md']);
  assert.strictEqual(r.files[0].score, RK.WEIGHT.security + RK.WEIGHT.tests);
  assert.strictEqual(r.first, 3, 'sicurezza, migrazione, grande + senza test; non util.js (solo senza test)');
  assert.ok(RK.WEIGHT.tests < RK.FIRST_LOOK_SCORE, 'senza test da solo non basta');
});

test('rischio: la riga della conferma di unione', () => {
  assert.strictEqual(RK.summaryLine(RK.assess([F('README.md')])), '');
  const line = RK.summaryLine(RK.assess([F('db/migrations/1.sql'), F('src/auth/x.js'), F('README.md')], { allFiles: [] }));
  assert.match(line, /^Da guardare per primi: 2 file\. src\/auth\/x\.js \(sicurezza, senza test\); db\/migrations\/1\.sql \(migrazione\)\.$/);
  const many = RK.assess(Array.from({ length: RK.MAX_LISTED + 2 }, (_, i) => F(`db/migrations/${i}.sql`)));
  assert.match(RK.summaryLine(many), new RegExp(`^Da guardare per primi: ${RK.MAX_LISTED + 2} file\\..* e altri 2\\.$`));
});

test('rischio: attach mette t.risk alle task aperte, con i file del repository letti una volta', async () => {
  let calls = 0;
  const G = { trackedFiles: async () => { calls++; return ['src/a.js', 'test/a.test.js']; } };
  const p = { repo: '/r/negozio-risk', tasks: [{ id: 'a', st: 'run', files: [F('src/a.js')] }, { id: 'm', st: 'merged', files: [F('src/a.js')] }, { id: 'n', st: 'run', files: [] }] };
  await RK.attach(p, { G, now: 1000 });
  assert.strictEqual(calls, 1);
  assert.deepStrictEqual(codes(p.tasks[0].risk.files[0]), ['tests'], 'il test esiste ma la task non l\'ha cambiato');
  assert.ok(!p.tasks[1].risk && !p.tasks[2].risk);
  await RK.attach(p, { G, now: 2000 });
  assert.strictEqual(calls, 1, 'elenco in memoria');
});

'use strict';
require('./lang-it');
// Il pallino «Unione» di una task fatta ma non ancora unita (richiesta dell'utente, 0.19.4): prima mostrava il verde con ⇥
// anche mentre i test giravano, e sembrava già unita. Ora dice chi la unirà (da sola o tu), perché non è ancora fatto e se
// conviene aspettare, con una scelta chiara: aspetta (consigliato) o unisci ora; il ✓ verde resta solo alla task unita.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { panelVm: panel } = require('./helpers');

const ROOT = path.join(__dirname, '..');
function setup(over = {}, tOver = {}) {
  const P = panel();
  const p = { repo: '/r', base: 'main', tasks: [], running: [], testSuites: [{ enabled: true, name: 'unit' }], testCommand: 'npm test', deploy: { dev: '', prod: '' }, deployed: {}, autoMerge: { on: true, tests: true, merging: [], retry: [], warned: {} }, ...over };
  const t = { id: 't', title: 'Coupon', st: 'done', mode: 'change', phase: ['done', 'done', 'done', 'done', 'done'], base: 'develop', worktree: '/w', fixRounds: 0, stopAt: 'dev', lastTest: { ok: true, passed: 7, failed: 0, at: 1 }, testState: 'fresh', files: [], ...tOver };
  p.tasks.push(t);
  P.ctx.__p = p; P.ctx.__t = t;
  return { P, p, t, ms: () => JSON.parse(P.run('JSON.stringify(mergeState(__p, __t))')), node: () => P.run('mergeNode(__p, __t, 5)'), ctas: () => P.run('mergeCtas(__p, __t, mergeState(__p, __t))') };
}

test('MS-1 test in corso con l\'unione automatica: «si unirà da sola», niente verde, aspettare è consigliato', () => {
  const { ms, node, ctas } = setup({ running: ['t'] });
  const s = ms();
  assert.strictEqual(s.k, 'auto');
  assert.match(s.why, /test sono in corso/);
  assert.match(s.advice, /aspettare/);
  const n = node();
  assert.match(n, /node merge wait/); assert.match(n, /◔/);
  assert.ok(!/node merge (ready|can|done)/.test(n) && !/⇥|✓/.test(n), 'mai il verde né ⇥ mentre i test girano: ' + n);
  assert.match(n, /Non ancora unita\./);
  const c = ctas();
  assert.match(c, /Aspetta: si unirà da sola \(consigliato\)/);
  assert.match(c, /data-act="merge"[^>]*>Unisci ora…/);
  assert.ok(!/btn small primary"[^>]*data-act="merge"/.test(c), 'unire adesso non è il pulsante in evidenza');
});

test('MS-2 tocca a te: fermata a «Fatta», unione automatica spenta, o non unita da sola con il motivo', () => {
  let x = setup({}, { stopAt: 'done' });
  assert.strictEqual(x.ms().k, 'you'); assert.match(x.ms().why, /l'unione la decidi tu/);
  assert.match(x.node(), /node merge can/); assert.match(x.node(), /tocca a te/);
  assert.match(x.ctas(), /btn small primary" data-act="merge"[^>]*>Unisci in «develop»…/);
  x = setup({ autoMerge: { on: false, tests: true, merging: [], retry: [], warned: {} } });
  assert.strictEqual(x.ms().k, 'you'); assert.match(x.ms().why, /maatStudio\.autoMerge/);
  x = setup({ autoMerge: { on: true, tests: true, merging: [], retry: [], warned: { t: 'il ramo principale è cambiato' } } });
  assert.strictEqual(x.ms().k, 'you'); assert.match(x.ms().why, /Non unita da sola: il ramo principale è cambiato/);
});

test('MS-3 non ancora: test rossi (correggi in evidenza), test da rifare con i test automatici spenti (esegui in evidenza)', () => {
  let x = setup({}, { lastTest: { ok: false, passed: 5, failed: 2, at: 1 } });
  assert.strictEqual(x.ms().k, 'hold'); assert.ok(x.ms().fix);
  assert.match(x.node(), /node merge hold/); assert.match(x.node(), /non ancora/);
  assert.match(x.ctas(), /primary fixbtn/); assert.match(x.ctas(), /Unisci comunque…/);
  x = setup({ autoMerge: { on: true, tests: false, merging: [], retry: [], warned: {} } }, { testState: 'stale' });
  assert.strictEqual(x.ms().k, 'hold'); assert.match(x.ms().why, /Avviali: se passano/);
  assert.match(x.ctas(), /btn small primary" data-act="runTests"/); assert.match(x.ctas(), /Unisci senza test…/);
  // anche con i test automatici accesi: su una task già fatta non ripartono da soli (extension.js li avvia solo quando
  // diventa fatta), quindi «si unirà da sola» sarebbe falso: li avvii tu (revisione: aggiorna da base, file toccati a mano)
  x = setup({}, { testState: 'stale' });
  assert.strictEqual(x.ms().k, 'hold'); assert.match(x.ms().why, /Avviali: se passano, si unisce da sola/);
  assert.match(x.ctas(), /btn small primary" data-act="runTests"/);
  x = setup({}, { lastTest: null, testState: 'none' });
  assert.strictEqual(x.ms().k, 'hold');
});

test('MS-4 l\'unione automatica sta provando o riprova: nessun pulsante per unire a mano mentre prova', () => {
  let x = setup({ autoMerge: { on: true, tests: true, merging: ['t'], retry: [], warned: {} } });
  assert.strictEqual(x.ms().k, 'merging');
  assert.match(x.node(), /node merge run/); assert.ok(!/data-act="merge"/.test(x.ctas()));
  x = setup({ autoMerge: { on: true, tests: true, merging: [], retry: ['t'], warned: {} } });
  assert.strictEqual(x.ms().k, 'auto'); assert.match(x.ms().why, /era occupato/);
});

test('MS-5 la task unita resta l\'unico ✓; la scheda del Flusso e il riquadro dicono lo stesso stato', () => {
  const x = setup({ running: ['t'] });
  const lane = x.P.run('flowView(__p)');
  assert.match(lane, /Fatta · si unirà da sola dopo i test/);
  assert.ok(!/Fatta · pronta da unire/.test(lane), 'non più «pronta da unire» mentre i test girano');
  x.t.st = 'merged'; x.t.mergedAt = Date.now(); x.t.mergedInto = 'develop';
  assert.match(x.P.run('flowTrack(__p, __t, 5)'), /node done"[^>]*><div class="c">✓<\/div><div class="lbl">Unione/);
  const task = fs.readFileSync(path.join(ROOT, 'media/panel/task.js'), 'utf8');
  assert.match(task, /const btns = waitNow \? mergeCtas\(p, t, ms\)/, 'il riquadro usa la stessa scelta');
  assert.match(task, /Non ancora unita\./);
});

test('MS-6 l\'estensione manda al pannello lo stato dell\'unione automatica, solo per le task del progetto', () => {
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /p\.autoMerge = autoMergeView\(p\);/);
  const fn = ext.slice(ext.indexOf('function autoMergeView(p)'), ext.indexOf('async function autoMerge(repo'));
  for (const w of ['autoMerging', 'retryWait', 'autoWarned', "get('autoMerge', true)", "get('autoTests', true)", 'mine.has(id)']) assert.ok(fn.includes(w), w);
});

test('MS-7 proposta superata: mai «si unirà da sola»; aspetta un\'altra task: resta «Unisci in…»', () => {
  let x = setup({}, { altState: 'superseded' });
  assert.strictEqual(x.ms().k, 'choose');
  assert.ok(!/node merge wait/.test(x.node()));
  assert.ok(!/si unirà da sola/.test(x.P.run('flowView(__p)')), 'la riga di stato resta quella della task superata');
  x = setup({}, { startedFrom: 'z' }); x.p.tasks.push({ id: 'z', title: 'Prima', st: 'done' });
  assert.strictEqual(x.ms().k, 'after'); assert.match(x.ctas(), /data-act="merge"[^>]*>Unisci in «develop»…/);
});

test('MS-8 stop passeggero che l\'estensione riprova da sola: «riprova da sola», non «tocca a te»', () => {
  const x = setup({ autoMerge: { on: true, tests: true, merging: [], retry: [], later: ['t'], warned: { t: 'il ramo principale è rimasto occupato' } } });
  assert.strictEqual(x.ms().k, 'auto'); assert.match(x.ms().why, /Riprova da sola fra qualche minuto/);
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /later: \[\.\.\.autoSeen\]\.filter\(\(\[id, s\]\) => mine\.has\(id\) && s\.transient && \(s\.n \|\| 0\) < SWEEP_TRANSIENT_MAX\)/);
});

test('MS-9 Claude aspetta la tua risposta: la corsia del Flusso lo dice, con l\'inizio del messaggio e «Leggi e rispondi»', () => {
  const x = setup({}, { st: 'run', phase: ['done', 'run', 'todo', 'todo', 'todo'], waitsYou: 'Il rosso dipende **dall\'ambiente**, non da questo lavoro.', now: 'Runs Verifica in WSL', view: 'wait' });
  const h = x.P.run('flowView(__p)');
  assert.match(h, /class="waitbox"><b>❚❚ Claude aspetta la tua risposta/);
  assert.match(h, /«Il rosso dipende dall(&#39;|')ambiente, non da questo lavoro\.»/);
  assert.match(h, /data-act="select" data-id="t" data-tab="summary"[^>]*>Leggi e rispondi/);
  assert.match(h, /Aspetta la tua risposta: ti ha scritto/);
  assert.ok(!/<div class="state"[^>]*>[^<]*Runs Verifica in WSL/.test(h), 'la riga di stato non mostra più l\'ultimo comando al posto della richiesta');
});

test('MS-10 task fatta con test rossi: una storia sola (testata, riquadro, niente consiglio doppio)', () => {
  const x = setup({}, { lastTest: { ok: false, passed: 6813, failed: 1, at: 1, failedNames: ['tests/test_x.py::test_y'] }, record: true, status: {}, questions: [], alts: [] });
  const s = x.ms();
  assert.strictEqual(s.label, 'test rossi, da decidere');
  assert.match(s.why, /nessuno li sta correggendo/);
  const task = fs.readFileSync(path.join(ROOT, 'media/panel/task.js'), 'utf8');
  assert.match(task, /hcol \? `\$\{esc\(L\('Fatta'\)\)\} · \$\{esc\(hm\.label\)\}` : stateLine\(t\)/, 'la testata dice «Fatta · test rossi, da decidere»');
  assert.match(task, /hold: 'amber'/, 'il cerchio non è verde');
  assert.match(task, /t\.st === 'done' && adv && \/\^tred:\/\.test\(adv\.id/, 'niente consiglio dei test rossi sopra il riquadro che dice lo stesso');
});

test('MS-11 giro di correzione chiuso senza nuova corsa: niente «Claude corregge» per sempre; il suggerimento dice com\'è finita', () => {
  const x = setup({}, { lastTest: { ok: false, passed: 6813, failed: 1, at: Date.now() - 32 * 60000 }, testFix: { n: 1, at: Date.now() - 31 * 60000, ok: false, stopped: null, names: ['tests/test_x.py::test_y'] } });
  assert.strictEqual(x.P.run('testStep(__p, __t)'), 'fixwait');
  const h = x.P.run('flowTrack(__p, __t, 5)');
  assert.ok(!/Claude corregge/.test(h), 'non dice più che Claude corregge: ' + h.slice(0, 200));
  assert.match(h, /da rifare dopo la correzione/);
  assert.match(h, /Ultima corsa finita: rossi, 1 falliti su 6[.,]?814, 32 min fa\./);
  assert.match(h, /node you clk" data-act="runTests" data-id="t"/);
  assert.strictEqual(x.ms().k, 'hold'); assert.ok(x.ms().runTests);
  // mentre Claude lavora sì
  x.t.st = 'run';
  assert.strictEqual(x.P.run('testStep(__p, __t)'), 'fixing');
  // verdi: lo dice
  const y = setup({}, { lastTest: { ok: true, passed: 7, failed: 0, at: Date.now() - 60000 } });
  assert.match(y.P.run('flowTrack(__p, __t, 5)'), /Test finiti e verdi su questo codice\. Ultima corsa finita: verdi \(7 passati\)/);
});

test('MS-12 Claude ha finito e chiede qualcosa: la corsia lo mostra, con «Leggi e rispondi» e la strada del pannello', () => {
  const x = setup({}, { live: { endTurn: true, lastSay: 'Vuoi che faccia il commit e lo integri?', lastSayEnd: 'Vuoi che faccia il commit e lo integri?', feed: [] } });
  const h = x.P.run('flowView(__p)');
  assert.match(h, /❚❚ Claude ha finito e ti fa una domanda/);
  assert.match(h, /«Vuoi che faccia il commit e lo integri\?»/);
  assert.match(h, /data-act="select" data-id="t" data-tab="summary"[^>]*>Leggi e rispondi/);
  const task = fs.readFileSync(path.join(ROOT, 'media/panel/task.js'), 'utf8');
  assert.match(task, /Claude ti ha scritto dopo aver finito/);
  assert.match(task, /data-act=\\"taskReply\\"|data-act="taskReply"/);
  // senza domanda in fondo: niente riquadro
  x.t.live.lastSayEnd = 'Fatto.'; x.t.live.lastSay = 'Fatto.';
  assert.ok(!/waitbox/.test(x.P.run('flowView(__p)')));
});

test('MS-13 l\'estensione rifà i test una volta se il giro di correzione si chiude senza nuova corsa', () => {
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const i = ext.indexOf('giro di correzione dei test chiuso da Claude');
  assert.ok(i > 0);
  const blk = ext.slice(i, ext.indexOf('for (const q of [...doneTestsQueued])', i)); // fino alla fine del ciclo (ciclo 4: non una finestra fissa)
  assert.ok(blk.length > 200 && blk.length < 4000, 'blocco del ciclo trovato');
  for (const w of ["t.st !== 'done'", 'tf.stopped', 't.lastTest.at > tf.at', 'fixRerun.has(', "get('autoTests', true)", "get('autoFixTests', true)", 'runTests(p, t, null, { auto: true })']) assert.ok(blk.includes(w), w);
  const model = fs.readFileSync(path.join(ROOT, 'lib/model.js'), 'utf8');
  assert.match(model, /at: Number\(j\.at\) \|\| 0/);
});

test('MS-14 (revisione E) «test da rifare dopo la correzione» smette quando i test sono ripartiti dopo il giro', () => {
  const { panelVm } = require('./helpers');
  const P = panelVm();
  P.ctx.__t = { st: 'done', testFix: { n: 1, ok: false, stopped: null, at: 1000 }, lastTest: { ok: false, at: 900 } };
  assert.strictEqual(P.run('testsFixWait(__t)'), true, 'esito di prima del giro: da rifare');
  P.ctx.__t.lastTest = { ok: false, at: 2000 };
  assert.strictEqual(P.run('testsFixWait(__t)'), false, 'corsa dopo il giro: l\'esito rosso è di adesso, non «da rifare»');
});

test('MS-15 (ciclo 2) una task fatta fuori dalla coda dell\'unione automatica: «la unisci tu», non «si unirà da sola»', () => {
  const x = setup({}, {});
  x.p.autoMerge.pending = [];
  const s = x.ms();
  assert.strictEqual(s.k, 'you', JSON.stringify(s));
  assert.match(s.why, /già fatta prima che si aprisse VS Code/);
  x.p.autoMerge.pending = ['t'];
  assert.strictEqual(x.ms().k, 'auto', 'in coda: si unirà da sola');
  // l'estensione manda l'elenco delle task in coda (auto-pending.json)
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /const pending = \(p\.tasks \|\| \[\]\)\.filter\(t => t\.st === 'done' && t\.worktree && !t\.merged && fs\.existsSync\(pendFile\(t\)\)\)/);
});

test('MS-16 (ciclo 3) corsa di poche suite: nessuna promessa di unione; test da rifare dopo un rosso: «Unisci comunque…», non «senza test»', () => {
  const x = setup({ running: ['t'], testLive: { t: { at: Date.now(), targeted: false, partial: true, label: 'unit' } } });
  const s = x.ms();
  assert.strictEqual(s.k, 'hold', JSON.stringify(s));
  assert.match(s.why, /una sola suite/);
  assert.ok(!/si unisce da sola/.test(s.why), 'promette l\'unione per una corsa mirata');
  x.p.testLive = { t: { at: Date.now(), targeted: false } };
  assert.strictEqual(x.ms().k, 'auto', 'la corsa completa sì');
  // ciclo 4: la fase mirata di una corsa completa (dopo partono tutti) promette l'unione come la corsa completa
  x.p.testLive = { t: { at: Date.now(), targeted: true } };
  assert.strictEqual(x.ms().k, 'auto', 'fase mirata di una corsa completa');
  const y = setup({}, { lastTest: { ok: false, passed: 6, failed: 1, at: Date.now() - 32 * 60000 }, testFix: { n: 1, at: Date.now() - 31 * 60000, ok: false, stopped: null, names: ['a'] } });
  assert.strictEqual(y.P.run('testStep(__p, __t)'), 'fixwait');
  const c = y.ctas();
  assert.match(c, /data-act="runTests"/);
  assert.match(c, /Unisci comunque…/);
  assert.ok(!/Unisci senza test…/.test(c), 'i test ci sono e sono rossi: ' + c);
  assert.match(c, /di prima della correzione/);
});

test('MS-17 (ciclo 4) giro di correzione appena aperto, Claude non ha ancora cominciato: «sta correggendo», non «ha finito la correzione»', () => {
  const now = Date.now();
  const x = setup({}, { lastTest: { ok: false, passed: 6, failed: 1, at: now - 5000 }, testFix: { n: 1, at: now - 3000, ok: false, stopped: null, names: ['a'] }, statusAt: now - 8000 });
  assert.strictEqual(x.P.run('testStep(__p, __t)'), 'fixing', 'appena chiesto');
  assert.ok(!/data-act="runTests"/.test(x.ctas()), 'nessun «Esegui i test» sullo stesso codice: ' + x.ctas());
  // stato riscritto dopo la richiesta (Claude ha corretto ed è di nuovo fatta): ora sì, test da rifare
  x.t.statusAt = now - 1000;
  assert.strictEqual(x.P.run('testStep(__p, __t)'), 'fixwait');
  // la model manda l'ora dello stato
  const model = fs.readFileSync(path.join(ROOT, 'lib/model.js'), 'utf8');
  assert.match(model, /statusAt: status \? \(Date\.parse\(status\.updated\) \|\| Number\(status\.mtime\) \|\| 0\) : 0/);
});

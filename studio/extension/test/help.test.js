'use strict';
require('./lang-it');
// Il pannello che si spiega da solo: domande dell'agente spiegate (lib/questions.js, media/panel/questions.js), Guida
// (media/panel/help.js), consigli del momento (media/panel/advice.js), stati fermi con la via d'uscita, primo avvio,
// impostazioni descritte in tutte e due le lingue.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const QN = require('../lib/questions');
const S = require('../lib/studio');

const ROOT = path.join(__dirname, '..');
function panel() {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  return (expr, data) => { ctx.D = data; return vm.runInContext(expr, ctx); };
}
const STRUCT = { questions: [{
  id: 'q1', text: 'Il coupon vale per cliente o per ordine?', doubt: 'La richiesta dice «una volta» ma non per chi.', why: 'Per cliente serve salvare chi l\'ha usato.',
  options: [{ label: 'Per cliente', detail: 'Si salva chi l\'ha usato.', recommended: true }, { label: 'Per ordine', detail: 'Nessun dato nuovo.', prudent: true }],
  recommendWhy: 'È il senso più comune.',
}] };

test('domande: la forma strutturata si legge tutta (dubbio, cosa comporta, consigliata e perché, più prudente)', () => {
  const [q] = QN.parse(STRUCT);
  assert.strictEqual(q.doubt, 'La richiesta dice «una volta» ma non per chi.');
  assert.strictEqual(q.why, 'Per cliente serve salvare chi l\'ha usato.');
  assert.strictEqual(q.recommendWhy, 'È il senso più comune.');
  assert.deepStrictEqual(q.options.map(o => [o.label, o.detail, o.recommended, o.prudent]), [['Per cliente', 'Si salva chi l\'ha usato.', true, false], ['Per ordine', 'Nessun dato nuovo.', false, true]]);
  assert.strictEqual(q.structured, true);
  // sinonimi: question/context/implies/safe, recommendation come oggetto
  const [s] = QN.parse({ questions: [{ id: 'a', question: 'Dove?', context: 'Non è detto.', options: [{ label: 'Qui', implies: 'Poco codice.', safe: true }, 'Là'], recommendation: { label: 'Là', why: 'Più chiaro.' } }] });
  assert.strictEqual(s.text, 'Dove?');
  assert.strictEqual(s.doubt, 'Non è detto.');
  assert.strictEqual(s.options[0].detail, 'Poco codice.');
  assert.strictEqual(s.options[0].prudent, true);
  assert.strictEqual(s.options[1].recommended, true, 'la consigliata dal nome');
  assert.strictEqual(s.recommendWhy, 'Più chiaro.');
});

test('domande: le vecchie restano come prima, il solo testo con un elenco diventa scelte, quelle rotte non rompono niente', () => {
  const [old] = QN.parse({ questions: [{ id: 'q1', text: 'Formato?', why: 'Cambia i test', options: [{ label: 'CSV', recommended: true }, { label: 'JSON' }] }] });
  assert.deepStrictEqual([old.text, old.why, old.doubt, old.options.map(o => o.label), old.options[0].recommended, old.options[1].prudent], ['Formato?', 'Cambia i test', '', ['CSV', 'JSON'], true, false]);
  const [plain] = QN.parse({ questions: ['Cosa vede il cliente?\n- Un errore sotto il campo (consigliata)\n- Il coupon sparisce (più prudente)'] });
  assert.strictEqual(plain.text, 'Cosa vede il cliente?');
  assert.deepStrictEqual(plain.options.map(o => [o.label, o.recommended, o.prudent]), [['Un errore sotto il campo', true, false], ['Il coupon sparisce', false, true]]);
  const [one] = QN.parse({ questions: ['Solo una domanda\n- una voce sola'] });
  assert.strictEqual(one.options.length, 0, 'una voce sola non è una scelta');
  for (const bad of [null, undefined, 7, 'x', { questions: 'no' }, { questions: [null, 3, { options: 'x' }, { text: '' }] }]) assert.doesNotThrow(() => QN.parse(bad));
  assert.deepStrictEqual(QN.parse({ questions: [null, 3] }), []);
  assert.strictEqual(S.questionsOf(STRUCT)[0].doubt, STRUCT.questions[0].doubt, 'lib/studio usa lo stesso lettore');
});

test('domande: la nota su come farle va alle sessioni (prima delle regole del progetto), una volta sola, e non si vede nel pannello', () => {
  const md = '# Coupon\n\ntesto\n\n## Regole del progetto\n\n- vitest\n';
  const w = QN.withNote(md);
  assert.ok(w.includes(QN.NOTE));
  assert.match(w, /## Nota di Maat Studio[\s\S]*## Regole del progetto\n\n- vitest\n$/, 'le regole restano in fondo');
  assert.strictEqual(QN.withNote(w), w, 'una volta sola');
  assert.strictEqual(QN.stripNote(w), md);
  assert.match(QN.NOTE, /`doubt`/);
  assert.match(QN.NOTE, /`recommendWhy`/);
  assert.match(QN.NOTE, /prudent: true/);
  assert.match(QN.NOTE, /Decidi tu/);
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /brief\.md'\), QN\.withNote\(/, 'il brief della specifica ha la nota');
  const acts = fs.readFileSync(path.join(ROOT, 'lib', 'actions.js'), 'utf8');
  assert.match(acts, /task\.mode === 'free' \? spec : QN\.withNote\(spec\)/, 'la task da specifica ha la nota; la richiesta libera no');
  // «Non so»: la risposta scritta per l'agente
  const out = S.answersMarkdown([{ id: 'q1', text: 'Dove?', options: [] }], { q1: { prudent: true } });
  assert.match(out, /Non so: scegli l'opzione più prudente/);
});

test('scheda della domanda: dubbio, cosa cambia, scelte con cosa comportano, consigliata e perché, «Decidi tu», «Non so», testo libero', () => {
  const run = panel();
  const q = QN.parse(STRUCT)[0];
  const html = run('qCard(D, 0, 1, {})', q);
  assert.match(html, /Perché te lo chiede<\/span><span>La richiesta dice «una volta» ma non per chi\./);
  assert.match(html, /Cosa cambia<\/span><span>Per cliente serve salvare chi l&#39;ha usato\./);
  assert.match(html, /Per cliente[\s\S]*consigliata[\s\S]*Comporta:[\s\S]*Si salva chi l&#39;ha usato\./);
  assert.match(html, /Per ordine[\s\S]*più prudente/);
  assert.match(html, /Claude consiglia «Per cliente»: È il senso più comune\./);
  assert.match(html, /data-qdecide/);
  assert.match(html, /data-qprudent/);
  assert.match(html, /Non so: scegli la più prudente/);
  assert.match(html, /<textarea data-qtext[^>]*aria-label="La tua risposta a: /);
  assert.match(html, /Se non rispondi, Claude sceglie «Per cliente», la consigliata\./);
  assert.doesNotMatch(html, /Domanda aperta/);
  assert.doesNotMatch(run('qCard(D, 0, 1, { prudent: true })', q), /Se non rispondi/, 'con una risposta la riga sparisce');
  // vecchia domanda senza scelte né perché: la nota «Domanda aperta», nessuna riga vuota
  const open = run('qCard(D, 0, 1, {})', { id: 'x', text: 'Altro?', options: [] });
  assert.match(open, /Domanda aperta/);
  assert.doesNotMatch(open, /Perché te lo chiede/);
  assert.strictEqual(run('qAnswered(D)', { prudent: true }), true);
  assert.strictEqual(run('qAnswered(D)', { text: '  ' }), false);
});

test('Guida: argomenti completi, ogni vista e ogni scheda della task ha il suo «?», ricerca e collegamenti', () => {
  const run = panel();
  const topics = run('helpTopics()');
  const ids = topics.map(t => t.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'id unici');
  for (const id of ['start', 'setup', 'questions', 'merge', 'legend', 'glossary', 'shortcuts', 'trouble', 'undo', 'settings']) assert.ok(ids.includes(id), id);
  for (const g of ['Per cominciare', 'Concetti', 'Le viste', 'Riferimento', 'Problemi e soluzioni']) assert.ok(topics.some(t => t.g === g), g);
  for (const t of topics) {
    assert.ok(t.title && (t.md || t.id === 'legend'), t.id);
    for (const s of t.see) assert.ok(ids.includes(s), `${t.id} → ${s}`);
  }
  const views = run('VIEW_HELP'), tabs = run('DTAB_HELP');
  for (const v of ['home', 'inbox', 'focus', 'tasks', 'welcome', 'overview', 'specs', 'studio', 'draft', 'flow', 'merge', 'prev', 'activity', 'board']) assert.ok(ids.includes(views[v]), `vista ${v}`);
  for (const d of ['summary', 'live', 'compare', 'questions', 'spec', 'files', 'timeline', 'history']) assert.ok(ids.includes(tabs[d]), `scheda ${d}`);
  const b = run("helpBtn('tests')");
  assert.match(b, /class="hq" data-help="tests" aria-label="Guida: Test"/);
  assert.strictEqual(run("helpBtn('nessuno')"), '');
  // ricerca: senza accenti, tutte le parole, titoli prima, radice semplice
  assert.strictEqual(run("helpSearch('conflitto')")[0].id, 'conflicts');
  assert.strictEqual(run("helpSearch('UNIONE')")[0].id, 'merge');
  assert.ok(run("helpSearch('perche')").length > 0, 'senza accento');
  assert.strictEqual(run("helpSearch('zzzz qqqq')").length, 0);
  assert.ok(run("helpSearch('prudente')").some(t => t.id === 'legend'), 'la legenda si trova');
  // dalla palette: un comando per argomento
  assert.strictEqual(run('helpPaletteItems()').length, topics.length);
  // le viste mostrano il «?» e il pulsante Guida
  const chrome = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'chrome.js'), 'utf8');
  assert.strictEqual((chrome.match(/helpBtn\(VIEW_HELP\[view\][^)]*'hq-view'\)/g) || []).length, 2, 'le due intestazioni');
  assert.strictEqual((chrome.match(/\$\{guideBtn\(\)\}/g) || []).length, 2);
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'task.js'), 'utf8'), /helpBtn\(DTAB_HELP\[(?:dtab|tab)\]/);
});

test('Guida: legenda di stati, fasi, simboli e badge; comando e apertura da fuori', () => {
  const run = panel();
  const lg = run('legendHtml()');
  for (const s of ['Stato di una task', 'Fasi di Maat', 'Stato di una specifica', 'Simboli', 'Anelli, numeri e sigle']) assert.ok(lg.includes(s), s);
  for (const k of ['run', 'you', 'stop', 'block', 'done', 'choose', 'merged', 'superseded']) assert.match(lg, new RegExp(`dot s-${k}`), k);
  assert.match(lg, /<th scope="row">/, 'righe con intestazione');
  assert.match(lg, /consigliata/);
  assert.match(lg, /più prudente/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.contributes.commands.some(c => c.command === 'maatStudio.help' && c.title === '%command.help%'));
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /registerCommand\('maatStudio\.help'/);
  assert.ok(pkg.contributes.walkthroughs[0].steps.some(s => s.completionEvents.includes('onCommand:maatStudio.help')), 'passo della guida introduttiva');
});

test('consigli: una regola per zona, dalla più urgente, con il pulsante giusto; «Non ora» li nasconde', () => {
  const run = panel();
  const T = (id, st, x = {}) => ({ id, title: `Task ${id}`, st, worktree: `/w/${id}`, ...x });
  const P = (tasks, x = {}) => ({ repo: '/r', name: 'r', base: 'main', tasks, links: [], conflicts: { order: [], conflicts: 0 }, ...x });
  let a = run('projectAdvice(D)', P([T('a', 'done', { testState: 'stale', lastTest: { ok: true, at: 1 } })]));
  assert.deepStrictEqual([a.act, a.id2, a.topic], ['runTests', 'a', 'tests']);
  a = run('projectAdvice(D)', P([T('a', 'done', { testState: 'fresh', lastTest: { ok: false, at: 2 } })]));
  assert.strictEqual(a.act, 'fixTests');
  a = run('projectAdvice(D)', P([T('a', 'done', { behind: 2, lastTest: { ok: true } })]));
  assert.strictEqual(a.act, 'updateBase');
  a = run('projectAdvice(D)', P([T('a', 'done', { lastTest: { ok: true } }), T('b', 'done', { lastTest: { ok: true } })], { conflicts: { order: ['b', 'a'], conflicts: 1, reason: 'Prima b.' } }));
  assert.deepStrictEqual([a.act, a.id2, a.why], ['merge', 'b', 'Prima b.']);
  assert.match(a.text, /Unisci prima «Task b»/);
  a = run('projectAdvice(D)', P([T('a', 'run'), T('b', 'you')], { links: [{ kind: 'overlap', a: 'a', b: 'b', files: ['src/x.js'], planned: false }] }));
  assert.deepStrictEqual([a.act, a.id2], ['waitFor', 'b']);
  assert.match(a.text, /toccano lo stesso file \(src\/x\.js\)/);
  assert.strictEqual(run('projectAdvice(D)', P([T('a', 'run'), T('b', 'you')], { links: [{ kind: 'overlap', a: 'a', b: 'b', files: ['x'], planned: true }] })), null, 'sovrapposizione prevista: niente');
  assert.strictEqual(run('projectAdvice(D)', P([T('a', 'done', { lastTest: { ok: true } })])), null, 'tutto a posto: nessun consiglio');
  // la task aperta
  assert.strictEqual(run('taskAdvice(D.p, D.t)', { p: P([]), t: T('a', 'done') }).act, 'runTests', 'fatta senza test');
  assert.strictEqual(run('taskAdvice(D.p, D.t)', { p: P([]), t: T('a', 'run', { idleMin: 9 }) }), null, 'c\'è già il riquadro «Ferma?»');
  // la specifica in scrittura: manca come verificare
  a = run('studioAdvice(D)', { kind: 'guided', fields: { title: 'Coupon', goal: 'Un coupon vale una volta sola per ogni cliente del negozio', behavior: '', criteria: [], out: '', constraints: '', where: '' }, free: '', depth: 'auto' });
  assert.ok(a && a.local === 'criteria', JSON.stringify(a));
  // il riquadro: testo, perché, pulsante, «?», «Non ora»
  const box = run('adviceBox(D)', { id: 'k1', text: 'Fai così', why: 'Perché sì', btn: 'Vai', act: 'runTests', id2: 'a', topic: 'tests' });
  assert.match(box, /role="note" data-adv="k1"/);
  assert.match(box, /data-act="runTests" data-id="a">Vai</);
  assert.match(box, /data-help="tests"/);
  assert.match(box, /data-adv-x="k1"/);
  run("advHidden.add('k1')");
  assert.strictEqual(run('adviceBox(D)', { id: 'k1', text: 'x' }), '', 'nascosto resta nascosto');
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'core.js'), 'utf8'), /advHidden: saved\.advHidden/, 'ricordato fra le sessioni');
});

test('stati fermi: ognuno dice cosa è successo e ha la via d\'uscita in un clic', () => {
  const run = panel();
  const p = { repo: '/r', name: 'r', base: 'main', tasks: [], links: [], sim: {}, env: [], drafts: [], conflicts: { order: [] } };
  const t = x => ({ id: 't1', title: 'T', st: 'run', worktree: '/w', files: [], questions: [], events: [], todo: [], testRuns: [], alts: [], percent: 30, phase: ['done', 'now', 'todo', 'todo', 'todo'], state: 'running', ...x });
  const idle = run('summaryTab(D.p, D.t)', { p, t: t({ idleMin: 12 }) });
  assert.match(idle, /Nel terminale cerca una domanda come «Do you want to…\?»/);
  assert.match(idle, /data-act="terminal"/);
  assert.match(idle, /data-help="trouble"/);
  const alive = run('summaryTab(D.p, D.t)', { p, t: t({ st: 'stop', alive: true, state: 'errore' }) });
  assert.match(alive, /il motivo è nel terminale/);
  assert.match(alive, /data-act="terminal"/);
  const closed = run('summaryTab(D.p, D.t)', { p, t: t({ st: 'stop', alive: false, state: 'chiusa' }) });
  assert.match(closed, /Il lavoro fatto resta nel worktree/);
  assert.match(closed, /data-act="resume"/);
  // il clic su un controllo della qualità della specifica va al campo, non apre «Una alla volta»
  const ev = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'events.js'), 'utf8');
  assert.match(ev, /const ff = T\.closest\('\[data-focus\]'\); if \(ff && !ff\.dataset\.focus\) return openFocus\(\);/);
});

test('primo avvio: una riga su cos\'è, i quattro passi e il primo passo giusto; il giro finisce sulla Guida', () => {
  const run = panel();
  const notReady = run('firstRunIntro(D)', { ready: false });
  assert.match(notReady, /fa lavorare un agente su più modifiche insieme/);
  for (const s of ['Configura un motore', 'Scrivi una specifica', 'Rispondi alle domande', 'Unisci']) assert.ok(notReady.includes(s), s);
  assert.match(notReady, /<li class="now"><span class="c">1<\/span>/);
  assert.match(notReady, /Primo passo: premi «Configura … automaticamente»/);
  assert.match(notReady, /data-help="start"/);
  const ready = run('firstRunIntro(D)', { ready: true });
  assert.match(ready, /<li class="done"><span class="c">✓<\/span>/);
  assert.match(ready, /<li class="now"><span class="c">2<\/span>/);
  assert.match(ready, /Primo passo: scrivi una specifica/);
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'setup.js'), 'utf8'), /\$\{firstRunIntro\(st\)\}/);
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'tour.js'), 'utf8'), /Un dubbio\? La Guida/);
});

test('impostazioni: ognuna descritta in inglese e in italiano, con il valore predefinito e quando cambiarla', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const cfg = [].concat(pkg.contributes.configuration);
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.json'), 'utf8'));
  const it = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.it.json'), 'utf8'));
  let n = 0;
  for (const g of cfg) for (const [k, v] of Object.entries(g.properties)) {
    n++;
    const d = v.description || v.markdownDescription || '';
    const m = /^%(.+)%$/.exec(d);
    assert.ok(m, `${k}: descrizione nei file nls`);
    assert.ok(en[m[1]], `${k}: inglese`);
    assert.ok(it[m[1]], `${k}: italiano`);
    assert.match(en[m[1]], /Default/, `${k}: valore predefinito (en)`);
    assert.match(it[m[1]], /Predefinit/, `${k}: valore predefinito (it)`);
    for (const e of v.enumDescriptions || []) { const x = /^%(.+)%$/.exec(e); if (x) { assert.ok(en[x[1]], e); assert.ok(it[x[1]], e); } }
  }
  assert.ok(n >= 18, `${n} impostazioni`);
  for (const k of ['command.help', 'walkthrough.merge.title', 'walkthrough.help.title']) { assert.ok(en[k], k); assert.ok(it[k], k); }
  for (const s of pkg.contributes.walkthroughs[0].steps) assert.ok(fs.existsSync(path.join(ROOT, s.media.markdown)), s.media.markdown);
});

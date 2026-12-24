'use strict';
require('./lang-it');
// Analisi della specifica, markdown, domande e risposte: le parti pure.
const test = require('node:test');
const assert = require('node:assert');
const Q = require('../media/specq');
const MD = require('../media/md');
const S = require('../lib/studio');

const complete = {
  kind: 'guided',
  fields: {
    title: 'Coupon utilizzabile una sola volta per cliente',
    goal: 'Oggi un cliente può riusare lo stesso coupon; vogliamo che ogni coupon valga una volta per cliente, per non perdere margine.',
    behaviour: 'Quando il cliente inserisce un coupon già usato, il carrello mostra «Hai già usato questo coupon» e il totale non cambia. Se il coupon è scaduto mostra «Coupon scaduto».',
    criteria: ['Il secondo uso dello stesso coupon mostra un errore e il totale resta uguale', 'Un coupon nuovo applica lo sconto del 10%'],
    outOfScope: 'I coupon aziendali restano illimitati.',
    where: 'src/cart/coupon.ts',
    delicate: ['money'],
  },
};

test('una specifica completa ha un punteggio alto e il consiglio di partire subito', () => {
  const a = Q.analyze(complete);
  assert.ok(a.score >= 85, `punteggio ${a.score}`);
  assert.strictEqual(a.advice.how, 'task');
  assert.ok(a.checks.every(c => c.ok), JSON.stringify(a.checks.filter(c => !c.ok)));
  assert.ok(!a.suggestions.some(s => s.kind === 'risk'), 'soldi già segnati come delicati: nessun avviso');
});

test('una bozza vuota o vaga: punteggio basso, suggerimenti precisi', () => {
  const empty = Q.analyze({ kind: 'guided', fields: {} });
  assert.ok(empty.score < 20);
  assert.strictEqual(empty.advice.how, 'questions');
  const vague = Q.analyze({ kind: 'free', free: 'Migliora la gestione dei pagamenti e ottimizza le pagine, ecc.' });
  const texts = vague.suggestions.map(s => s.text).join('\n');
  assert.match(texts, /«Migliora»/);
  assert.match(texts, /ottimizz/);
  assert.match(texts, /ecc/);
  assert.ok(vague.suggestions.some(s => s.kind === 'risk' && s.key === 'money'), 'pagamenti → delicato');
  assert.strictEqual(vague.advice.depth, 'deep');
});

test('le parti tra parentesi quadre dei modelli tengono basso il punteggio', () => {
  const t = { kind: 'guided', fields: { title: 'Prova', ...JSON.parse(JSON.stringify(Q.TEMPLATES.feature.fields)) } };
  const a = Q.analyze(t);
  assert.ok(a.score <= 60);
  assert.ok(a.suggestions[0].text.includes('parentesi quadre'));
});

test('testo libero: riconosce obiettivo, criteri e fuori ambito', () => {
  const free = 'Obiettivo: esportare gli ordini per il commercialista.\n\nCriteri di accettazione:\n- il file CSV contiene una riga per ordine\n- se non ci sono ordini mostra «Nessun ordine»\n\nFuori ambito: non toccare la fatturazione. Il cliente admin lo usa dalla pagina ordini in src/orders.ts.';
  const a = Q.analyze({ kind: 'free', free });
  for (const id of ['goal', 'criteria', 'outOfScope', 'verifiable', 'errors', 'who', 'where']) assert.ok(a.checks.find(c => c.id === id).ok, id);
});

test('composizione in markdown: titoli, criteri come caselle, profondità in testa', () => {
  const md = Q.compose(complete, { depth: 'deep', mode: 'brainstorm' });
  assert.match(md, /^---\ndepth: deep\nmode: brainstorm\n---\n/);
  assert.match(md, /^# Coupon utilizzabile una sola volta per cliente$/m);
  assert.match(md, /^## Criteri di accettazione\n\n- \[ \] Il secondo uso/m);
  assert.match(md, /^## Aree delicate\n\nSoldi e prezzi/m);
  assert.doesNotMatch(Q.compose({ kind: 'guided', fields: { title: 'x' } }), /## Obiettivo/, 'sezioni vuote omesse');
  assert.strictEqual(Q.titleOf({ kind: 'free', free: '# Esporta\nresto' }), 'Esporta');
});

test('markdown: tutto il testo è escapato; caselle, titoli, codice', () => {
  const h = MD.render('# Titolo <script>alert(1)</script>\n\n- [x] fatto\n- [ ] da fare\n\n```\n<b>\n```\nUn `codice` e **forte** <img src=x onerror=alert(1)>');
  assert.doesNotMatch(h, /<script>|<img/);
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /<h2>Titolo/);
  assert.match(h, /<ul class="checks"><li class="on">/);
  assert.match(h, /<pre><code>&lt;b&gt;<\/code><\/pre>/);
  assert.match(h, /<code>codice<\/code>/);
  assert.match(h, /<b>forte<\/b>/);
  assert.doesNotMatch(MD.render('---\ndepth: deep\n---\n# A'), /depth/, 'l\'intestazione YAML non si mostra');
});

test('domande: forma unica da formati diversi', () => {
  assert.deepStrictEqual(S.questionsOf({ question: 'CSV con ; o ,?', options: ['Punto e virgola', { label: 'Virgola', recommended: true }] }), [
    { id: 'q1', text: 'CSV con ; o ,?', doubt: '', why: '', multi: false, recommendWhy: '', structured: true, options: [{ label: 'Punto e virgola', detail: '', recommended: false, prudent: false }, { label: 'Virgola', detail: '', recommended: true, prudent: false }] },
  ]);
  const qs = S.questionsOf({ questions: ['Libera?', { id: 'tipo', text: 'Quali formati?', why: 'cambia il parser', multi: true, options: [{ label: 'CSV' }, { label: '' }] }] });
  assert.strictEqual(qs.length, 2);
  assert.strictEqual(qs[0].id, 'q1');
  assert.strictEqual(qs[1].id, 'tipo');
  assert.strictEqual(qs[1].multi, true);
  assert.strictEqual(qs[1].options.length, 1, 'opzioni senza etichetta scartate');
  assert.deepStrictEqual(S.questionsOf(null), []);
  assert.deepStrictEqual(S.questionsOf({ step: 'plan' }), []);
});

test('risposte in markdown: scelta, note, decidi tu, idee e suggerimenti', () => {
  const qs = S.questionsOf({ questions: [{ id: 'a', text: 'Separatore?', options: ['Punto e virgola', 'Virgola'] }, { id: 'b', text: 'Intestazione?' }, { id: 'c', text: 'Codifica?' }] });
  const md = S.answersMarkdown(qs, { a: { choice: ['Virgola'], text: 'come Excel' }, b: { decide: true } }, { ideas: ['Esportazione in background'], suggestions: ['Aggiungere un limite di righe'], note: 'Serve entro venerdì' });
  assert.match(md, /## 1\. Separatore\?\n\nScelta: Virgola\nNote: come Excel/);
  assert.match(md, /## 2\. Intestazione\?\n\nDecidi tu/);
  assert.match(md, /## 3\. Codifica\?\n\nNessuna risposta: decidi tu\./);
  assert.match(md, /## Idee scelte\n\n- Esportazione in background/);
  assert.match(md, /## Suggerimenti accettati\n\n- Aggiungere un limite di righe/);
  assert.match(md, /## Altro\n\nServe entro venerdì/);
});

test('riassunto dei test dalle uscite più comuni', () => {
  assert.deepStrictEqual(S.summarizeTests('==== 12 passed, 1 failed in 3.2s ===='), { passed: 12, failed: 1 });
  assert.deepStrictEqual(S.summarizeTests('# tests 14\n# pass 14\n# fail 0'), { passed: 14, failed: 0 });
  assert.deepStrictEqual(S.summarizeTests('Tests:       2 failed, 30 passed, 32 total'), { passed: 30, failed: 2 });
  assert.deepStrictEqual(S.summarizeTests('niente'), { passed: null, failed: null });
});

test('regole del progetto in fondo alla specifica, guidata o libera; niente se vuote', () => {
  const Q = require('../media/specq');
  const g = Q.compose({ kind: 'guided', fields: { title: 'T', goal: 'G' } }, { rules: '- vitest\n' });
  assert.match(g, /## Obiettivo\n\nG\n[\s\S]*## Regole del progetto\n\n- vitest\n$/);
  const f = Q.compose({ kind: 'free', free: '# Libera\ntesto' }, { depth: 'deep', rules: 'Niente librerie nuove' });
  assert.match(f, /^---\ndepth: deep\n---\n# Libera\ntesto\n\n## Regole del progetto\n\nNiente librerie nuove\n$/);
  assert.ok(!/Regole/.test(Q.compose({ kind: 'free', free: 'x' }, { rules: '  ' })));
});

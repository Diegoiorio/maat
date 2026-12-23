// Crea due repository di prova con task e specifiche in stati diversi e genera anteprima/index.html con il pannello vero.
// I dati vengono dal codice dell'estensione (git, modello, bozze); solo i tempi della cronologia sono distribuiti a mano.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const EXT = path.join(__dirname, '..', 'extension');
const M = require(path.join(EXT, 'lib/model')), A = require(path.join(EXT, 'lib/actions')), S = require(path.join(EXT, 'lib/studio'));
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const w = (dir, f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const MIN = 60000, now = Date.now();

function repoAt(root, name, files) {
  const repo = path.join(root, name);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 'demo@example.com'); sh(repo, 'config', 'user.name', 'Demo');
  for (const [f, s] of Object.entries(files)) w(repo, f, s);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return repo;
}

// Trascritto finto di una sessione di Claude Code: le righe hanno la forma di quelle vere (assistant/user, usage, tool_use).
let CP = null, nMsg = 0;
function transcript(cwd, id, steps) {
  const dir = path.join(CP, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  let ctx = 18000;
  const lines = steps.map(([ago, kind, a, b]) => {
    const timestamp = new Date(now - ago * 1000).toISOString();
    if (kind === 'you') return { type: 'user', timestamp, sessionId: id, message: { role: 'user', content: a } };
    ctx += 2500 + Math.round(Math.random() * 4000);
    const content = kind === 'say' ? [{ type: 'text', text: a }] : [{ type: 'tool_use', id: 't' + nMsg, name: a, input: b }];
    return { type: 'assistant', timestamp, sessionId: id, message: { id: 'm' + (nMsg++), model: 'claude-opus-5-5', role: 'assistant', stop_reason: kind === 'say' ? 'end_turn' : 'tool_use', content, usage: { input_tokens: 3, cache_read_input_tokens: ctx - 1500, cache_creation_input_tokens: 1500, output_tokens: 300 + Math.round(Math.random() * 900) } } };
  });
  fs.writeFileSync(path.join(dir, id + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
}

async function events(repo, list) {
  const p = path.join(await S.home(repo), 'activity.jsonl');
  fs.writeFileSync(p, list.map(e => JSON.stringify(e)).join('\n') + '\n');
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-demo-'));
  CP = process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'claude-projects');
  const repo = repoAt(root, 'negozio-online', {
    'src/cart/total.ts': 'export function total(items) {\n  return items.reduce((s, x) => s + x.price, 0);\n}\n',
    'src/cart/Cart.vue': '<template><div>Carrello</div></template>\n',
    'src/admin/Orders.vue': '<template><div>Ordini</div></template>\n',
    'src/checkout/payment.ts': 'export const pay = () => {};\n',
    'package.json': JSON.stringify({ name: 'negozio', scripts: { test: 'vitest run' } }),
  });
  await M.ensureExcluded(repo);
  const mk = (r, o = {}) => A.createTask(repo, { request: r, ...o });
  const coupon = await mk('# Sconti con codice coupon\n\n## Obiettivo\n\nUn codice coupon dà il 10% di sconto, una volta per cliente.\n\n## Criteri di accettazione\n\n- [ ] il codice valido applica il 10%\n- [ ] il secondo uso mostra «Hai già usato questo coupon»\n', { title: 'Sconti con codice coupon', spec: true });
  const csv = await mk('Esportazione ordini in CSV');
  const paypal = await mk('Pagamento con PayPal');
  const iva = await mk('Totale carrello con IVA');
  const storico = await mk('Storico ordini nel profilo', { waitForId: csv.id });

  w(coupon.worktree, 'src/cart/total.ts', 'export function total(items, coupon) {\n  const t = items.reduce((s, x) => s + x.price, 0);\n  return coupon ? t * 0.9 : t;\n}\n');
  sh(coupon.worktree, 'commit', '-qam', 'Totale con coupon');
  w(coupon.worktree, 'src/cart/Cart.vue', '<template><div>Carrello e coupon</div></template>\n');
  w(coupon.worktree, 'src/cart/coupon.ts', 'export const valid = c => /^[A-Z0-9]{6}$/.test(c);\nexport const used = new Set();\nexport function apply(c, customer) {\n  if (used.has(customer + c)) throw new Error("già usato");\n  used.add(customer + c);\n}\n');
  w(coupon.worktree, 'src/cart/coupon.test.ts', 'test("una volta sola", () => {});\ntest("10%", () => {});\n');
  A.writeStatus(coupon.worktree, { step: 'review', state: 'running', note: 'Il revisore indipendente legge coupon.ts', now: 'Il revisore sta leggendo coupon.ts (2 di 4 file)', progress: 68, files: ['src/cart/coupon.ts', 'src/cart/coupon.test.ts', 'src/cart/total.ts'],
    todo: [{ text: 'Tabella degli usi per cliente', done: true }, { text: 'Controllo nel carrello', done: true }, { text: 'Messaggio «Hai già usato questo coupon»', done: true }, { text: 'Test: uso doppio, coupon scaduto', done: true }],
    tests: { passed: 14, failed: 0, note: 'vitest, parte carrello' } });
  await S.saveTestRun(repo, coupon.id, { ok: true, code: 0, ms: 8400, command: 'npm test', at: now - 22 * MIN, passed: 14, failed: 0, tail: ' ✓ src/cart/coupon.test.ts (6)\n ✓ src/cart/total.test.ts (8)\n\n Test Files  2 passed (2)\n      Tests  14 passed (14)' });
  await S.saveTestRun(repo, coupon.id, { ok: false, code: 1, ms: 7900, command: 'npm test', at: now - 61 * MIN, passed: 12, failed: 2, tail: 'FAIL src/cart/coupon.test.ts > secondo uso\nexpected "Hai già usato" got undefined' });
  const runs = await S.testRuns(repo, coupon.id); runs.reverse(); S.writeJson(path.join(await S.home(repo), 'tests', `${coupon.id}.json`), runs);

  w(csv.worktree, 'src/admin/exportCsv.ts', 'export const toCsv = rows => rows.map(r => r.join(";")).join("\\n");\n');
  w(csv.worktree, 'src/admin/Orders.vue', '<template><div>Ordini <button>CSV</button></div></template>\n');
  w(csv.worktree, '.maat/2026-12-22-export-csv.md', '# Esportazione ordini in CSV\n\n**Richiesta**: esportare gli ordini in CSV per il commercialista. Scelta: separatore punto e virgola.\n\n**Fatto**: `src/admin/exportCsv.ts`, pulsante in `Orders.vue`.\n\n**Revisione**: un difetto serio (virgolette nei nomi dei clienti), corretto e rivisto.\n\n**Test e prova reale**: 9 test verdi; esportati 120 ordini veri dalla pagina, aperti in Excel.\n\n**Non verificato**: file con più di 50.000 righe.\n');
  A.writeStatus(csv.worktree, { step: 'done', state: 'done', summary: 'Pulsante **CSV** nella pagina Ordini; separatore `;`, virgolette gestite. 9 test verdi, prova reale con 120 ordini.' });
  await S.saveTestRun(repo, csv.id, { ok: true, code: 0, ms: 5200, command: 'npm test', at: now - 35 * MIN, passed: 9, failed: 0, tail: 'Tests  9 passed (9)' });

  A.writeStatus(paypal.worktree, { step: 'plan', state: 'waiting', delicate: 'pagamenti', note: 'Piano scritto: tre scelte prima del codice',
    questions: [
      { id: 'rimborsi', text: 'PayPal permette rimborsi parziali. Li gestiamo già in questa modifica o solo il pagamento?', why: 'I rimborsi toccano anche la pagina ordini e il registro contabile: quasi il doppio dei file.', options: [{ label: 'Solo il pagamento, rimborsi dopo', detail: 'modifica più piccola, 4 file', recommended: true }, { label: 'Pagamento e rimborsi parziali', detail: '7 file, tocca anche la pagina ordini' }] },
      { id: 'fallito', text: 'Se il pagamento PayPal non va a buon fine, l\'ordine resta in sospeso o si annulla?', why: 'Oggi con la carta l\'ordine si annulla; con PayPal la conferma può arrivare minuti dopo.', options: [{ label: 'In sospeso per 30 minuti, poi annullato', recommended: true }, { label: 'Annullato subito' }] },
      { id: 'sandbox', text: 'Per la prova reale uso l\'ambiente di prova di PayPal con le credenziali di sviluppo che sono nel file .env?', why: '', options: [{ label: 'Sì' }, { label: 'No, ti do io i passi' }] },
    ],
    files: ['src/checkout/payment.ts', 'src/checkout/paypal.ts', 'src/cart/total.ts'] });

  w(iva.worktree, 'src/cart/total.ts', 'export function total(items) {\n  const t = items.reduce((s, x) => s + x.price, 0);\n  return Math.round(t * 1.22 * 100) / 100;\n}\n');
  w(iva.worktree, 'src/cart/Cart.vue', '<template><div>Carrello (IVA inclusa)</div></template>\n');
  A.writeStatus(iva.worktree, { step: 'try', state: 'running', note: 'Prova reale nel browser', now: 'Apro il carrello con 3 articoli e controllo il totale con IVA', preview: 'http://localhost:5173/carrello', tests: { passed: 6, failed: 0 },
    todo: [{ text: 'Aliquota da configurazione', done: true }, { text: 'Arrotondamento al centesimo', done: true }, { text: 'Etichetta «IVA inclusa»', done: true }] });

  // bozze di specifica
  const d1 = await S.saveDraft(repo, { kind: 'guided', session: true, how: 'brainstorm', depth: 'deep', created: now - 40 * MIN, fields: { title: 'Consigliati nel carrello', goal: 'Aumentare il valore medio dell\'ordine mostrando prodotti collegati nel carrello.', behaviour: 'Nel carrello compaiono alcuni prodotti consigliati.', criteria: [''] } });
  const dir1 = S.draftWorkDir(repo, d1.id);
  S.writeJson(path.join(dir1, 'status.json'), { step: 'ideas', state: 'waiting', note: 'Tre strade possibili e due domande',
    ideas: [
      { title: 'Comprati insieme', detail: 'Dagli ordini passati: chi ha comprato X ha comprato anche Y.', pros: 'dati già nel database, nessuna libreria', cons: 'poco utile per i prodotti nuovi', recommended: true },
      { title: 'Stessa categoria, fascia di prezzo vicina', detail: 'Regola semplice sul catalogo.', pros: 'mezza giornata di lavoro', cons: 'consigli prevedibili' },
      { title: 'Scelti a mano dall\'amministratore', detail: 'Un campo «consigliati» nella scheda prodotto.', pros: 'controllo totale', cons: 'lavoro continuo per chi gestisce il catalogo' },
    ],
    questions: [
      { id: 'quanti', text: 'Quanti prodotti consigliati al massimo?', options: [{ label: '3', recommended: true }, { label: '4' }, { label: '6, in un carosello' }] },
      { id: 'esaurito', text: 'I prodotti esauriti vanno esclusi o mostrati con «non disponibile»?', why: 'Mostrarli invoglia meno ma dice che il prodotto esiste.', options: [{ label: 'Esclusi', recommended: true }, { label: 'Mostrati come non disponibili' }] },
    ],
    suggestions: [{ kind: 'missing', text: 'Nessun criterio misura il risultato: per esempio «il valore medio dell\'ordine si può confrontare prima e dopo».' }, { kind: 'risk', text: 'Il carrello è la pagina più usata: dì un limite di tempo per caricare i consigli.' }] });
  const d2 = await S.saveDraft(repo, { kind: 'free', session: true, how: 'questions', depth: 'medium', created: now - 90 * MIN, free: 'Gli amministratori devono poter disattivare un cliente senza cancellarlo.' });
  const dir2 = S.draftWorkDir(repo, d2.id);
  fs.mkdirSync(dir2, { recursive: true });
  fs.writeFileSync(path.join(dir2, 'spec.md'), '# Disattivare un cliente senza cancellarlo\n\n## Obiettivo\n\nOggi l\'unico modo per bloccare un cliente è cancellarlo, e si perdono i suoi ordini. Serve uno stato «disattivato».\n\n## Cosa deve succedere\n\n- Nella scheda cliente l\'amministratore vede **Disattiva**; chiede conferma con il motivo.\n- Un cliente disattivato non può accedere: vede «Account disattivato, contatta l\'assistenza».\n- Gli ordini e le fatture restano, e compaiono nei report.\n- **Riattiva** riporta tutto com\'era.\n\n## Criteri di accettazione\n\n- [ ] il cliente disattivato riceve il messaggio al login e non entra\n- [ ] i suoi ordini restano nei report e nell\'esportazione CSV\n- [ ] solo gli amministratori vedono Disattiva e Riattiva\n- [ ] ogni cambio di stato è nel registro con chi l\'ha fatto e il motivo\n\n## Fuori ambito\n\nCancellazione definitiva e richieste GDPR: restano come oggi.\n\n## Decisioni prese con te\n\n- Le sessioni aperte si chiudono subito.\n- Il cliente non riceve email automatiche.\n');
  S.writeJson(path.join(dir2, 'status.json'), { step: 'done', state: 'done' });
  await S.saveDraft(repo, { kind: 'guided', created: now - 5 * MIN, fields: { title: 'Ricerca prodotti più veloce', goal: 'Migliorare la ricerca, che è lenta.', behaviour: '', criteria: [''] } });

  await events(repo, [
    { at: now - 180 * MIN, type: 'created', task: csv.id, title: csv.title, text: 'Creata: worktree e ramo pronti' },
    { at: now - 178 * MIN, type: 'status', task: csv.id, title: csv.title, step: 'plan', state: 'running', note: 'Claude legge il codice e prepara il piano' },
    { at: now - 160 * MIN, type: 'status', task: csv.id, title: csv.title, step: 'plan', state: 'waiting', note: 'Separatore: punto e virgola o virgola?' },
    { at: now - 150 * MIN, type: 'answer', task: csv.id, title: csv.title, text: 'Risposta: Punto e virgola' },
    { at: now - 149 * MIN, type: 'status', task: csv.id, title: csv.title, step: 'code', state: 'running', note: 'Scrivo exportCsv.ts e i test' },
    { at: now - 110 * MIN, type: 'status', task: csv.id, title: csv.title, step: 'review', state: 'running', note: 'Revisione indipendente' },
    { at: now - 80 * MIN, type: 'status', task: csv.id, title: csv.title, step: 'try', state: 'running', note: 'Esporto 120 ordini dalla pagina' },
    { at: now - 60 * MIN, type: 'status', task: csv.id, title: csv.title, step: 'done', state: 'done', note: '' },
    { at: now - 35 * MIN, type: 'tests', task: csv.id, title: csv.title, ok: true, text: 'Test verdi · 9 passati · 5 s' },
    { at: now - 150 * MIN, type: 'created', task: coupon.id, title: coupon.title, text: 'Creata: worktree e ramo pronti' },
    { at: now - 150 * MIN, type: 'status', task: coupon.id, title: coupon.title, step: 'plan', state: 'running', note: 'Claude legge la specifica e il codice' },
    { at: now - 140 * MIN, type: 'status', task: coupon.id, title: coupon.title, step: 'code', state: 'running', note: 'Codice e test' },
    { at: now - 61 * MIN, type: 'tests', task: coupon.id, title: coupon.title, ok: false, text: 'Test rossi · 12 passati · 2 falliti · 8 s' },
    { at: now - 22 * MIN, type: 'tests', task: coupon.id, title: coupon.title, ok: true, text: 'Test verdi · 14 passati · 8 s' },
    { at: now - 18 * MIN, type: 'status', task: coupon.id, title: coupon.title, step: 'review', state: 'running', note: 'Il revisore indipendente legge coupon.ts' },
    { at: now - 90 * MIN, type: 'spec', draft: d2.id, title: 'Disattivare un cliente senza cancellarlo', text: 'Domande avviate (profondità media)' },
    { at: now - 70 * MIN, type: 'answer', draft: d2.id, title: 'Disattivare un cliente senza cancellarlo', text: 'Risposte inviate a 4 domande' },
    { at: now - 52 * MIN, type: 'status', draft: d2.id, title: 'Disattivare un cliente senza cancellarlo', step: 'done', state: 'done', note: 'Specifica pronta' },
    { at: now - 45 * MIN, type: 'created', task: paypal.id, title: paypal.title, text: 'Creata: worktree e ramo pronti' },
    { at: now - 44 * MIN, type: 'status', task: paypal.id, title: paypal.title, step: 'plan', state: 'running', note: 'Claude legge il codice e prepara il piano' },
    { at: now - 40 * MIN, type: 'spec', draft: d1.id, title: 'Consigliati nel carrello', text: 'Brainstorming avviato' },
    { at: now - 31 * MIN, type: 'status', task: paypal.id, title: paypal.title, step: 'plan', state: 'waiting', note: 'Piano scritto: tre scelte prima del codice' },
    { at: now - 28 * MIN, type: 'status', draft: d1.id, title: 'Consigliati nel carrello', step: 'ideas', state: 'waiting', note: 'Tre strade possibili e due domande' },
    { at: now - 40 * MIN, type: 'created', task: iva.id, title: iva.title, text: 'Creata: worktree e ramo pronti' },
    { at: now - 39 * MIN, type: 'status', task: iva.id, title: iva.title, step: 'code', state: 'running', note: 'Codice e test' },
    { at: now - 12 * MIN, type: 'status', task: iva.id, title: iva.title, step: 'try', state: 'running', note: 'Prova reale nel browser' },
    { at: now - 100 * MIN, type: 'created', task: storico.id, title: storico.title, text: 'Creata, in attesa di un\'altra task' },
  ].sort((a, b) => a.at - b.at));

  const repo2 = repoAt(root, 'app-prenotazioni', { 'api/slots.py': 'def slots():\n    return []\n', 'tests/test_slots.py': 'def test_x():\n    assert True\n' });
  const t21 = await A.createTask(repo2, { request: 'Promemoria via SMS il giorno prima' });
  w(t21.worktree, 'api/reminders.py', 'def send():\n    pass\n');
  A.writeStatus(t21.worktree, { step: 'code', state: 'running', now: 'Scrivo i test dei promemoria', todo: [{ text: 'Coda dei promemoria', done: true }, { text: 'Invio con il fornitore SMS', done: false }, { text: 'Test', done: false }] });
  const t22 = await A.createTask(repo2, { request: 'Orari di apertura diversi per festivi' });
  A.writeStatus(t22.worktree, { step: 'plan', state: 'waiting', question: 'I festivi li prendiamo da un calendario nazionale o li inserisce lo studio?', options: [{ label: 'Li inserisce lo studio', recommended: true }, { label: 'Calendario nazionale' }] });

  // Due proposte per la stessa richiesta, entrambe fatte: si confrontano e se ne tiene una.
  const t23 = await A.createTask(repo2, { request: 'Esporta gli appuntamenti nel calendario del telefono' });
  w(t23.worktree, 'api/ics.py', 'def ics():\n    pass\n'); w(t23.worktree, 'api/slots.py', 'def slots():\n    return [1]\n');
  A.writeStatus(t23.worktree, { step: 'done', state: 'done', files: ['api/ics.py'], tests: { passed: 12, failed: 0 }, summary: 'File **.ics** generato a mano: nessuna dipendenza nuova.' });
  const t23b = await A.createAlternative(repo2, t23.id);
  w(t23b.worktree, 'api/calendar_feed.py', 'def feed():\n    pass\n'); w(t23b.worktree, 'requirements.txt', 'icalendar\n');
  A.writeStatus(t23b.worktree, { step: 'done', state: 'done', files: ['api/calendar_feed.py'], tests: { passed: 9, failed: 0 }, summary: 'Feed **iCal** in abbonamento con la libreria `icalendar`: il telefono si aggiorna da solo.' });

  { const cf = S.compareFile(repo2, t23.id); fs.mkdirSync(path.dirname(cf), { recursive: true });
    fs.writeFileSync(cf, 'Consiglio: P1\nFa quello che serve senza dipendenze nuove; il feed della P2 è comodo ma porta una libreria e un indirizzo pubblico da proteggere.\n\n## P1\n- File .ics generato a mano, 40 righe\n- Nessuna dipendenza nuova\n- Il telefono non si aggiorna da solo: va riesportato\n\n## P2\n- Feed in abbonamento: si aggiorna da solo\n- Aggiunge `icalendar` a requirements.txt\n- L\'indirizzo del feed è pubblico: serve un token\n'); }
  const F = (wt, f) => path.join(wt, f);
  transcript(coupon.worktree, '6f1c2a90-1111-4c4c-8888-000000000001', [
    [3100, 'you', '/maat:change .maat/studio/spec.md'],
    [3080, 'tool', 'Read', { file_path: F(coupon.worktree, '.maat/studio/spec.md') }],
    [3050, 'tool', 'Grep', { pattern: 'coupon|discount' }],
    [3000, 'tool', 'Read', { file_path: F(coupon.worktree, 'src/cart/total.ts') }],
    [2900, 'tool', 'TodoWrite', { todos: [{ content: 'Validazione del codice', status: 'completed' }, { content: 'Uso unico per cliente', status: 'completed' }, { content: 'Totale scontato nel carrello', status: 'completed' }, { content: 'Revisione indipendente', status: 'in_progress' }] }],
    [2400, 'tool', 'Write', { file_path: F(coupon.worktree, 'src/cart/coupon.ts') }],
    [2100, 'tool', 'Edit', { file_path: F(coupon.worktree, 'src/cart/total.ts') }],
    [1500, 'tool', 'Bash', { command: 'npx vitest run src/cart', description: 'Test del carrello' }],
    [1300, 'say', '14 test verdi. Passo alla revisione indipendente: un agente senza il mio contesto legge le modifiche.'],
    [1200, 'tool', 'Agent', { description: 'Revisione indipendente di coupon.ts e total.ts' }],
    [40, 'tool', 'Read', { file_path: F(coupon.worktree, 'src/cart/coupon.ts') }],
    [12, 'tool', 'Grep', { pattern: 'used.has' }],
  ]);
  transcript(iva.worktree, '6f1c2a90-2222-4c4c-8888-000000000002', [
    [2500, 'you', '/maat:change Totale carrello con IVA'],
    [2400, 'tool', 'Edit', { file_path: F(iva.worktree, 'src/cart/total.ts') }],
    [1700, 'tool', 'Bash', { command: 'npx vitest run', description: 'Tutti i test' }],
    [800, 'say', 'Test verdi (6). Avvio l\'app e controllo il totale nel browser.'],
    [700, 'tool', 'Bash', { command: 'npm run dev -- --port 5173', description: 'Avvia l\'app in locale' }],
    [25, 'tool', 'Read', { file_path: F(iva.worktree, 'src/cart/Cart.vue') }],
    [6, 'tool', 'Edit', { file_path: F(iva.worktree, 'src/cart/Cart.vue') }],
  ]);
  transcript(paypal.worktree, '6f1c2a90-3333-4c4c-8888-000000000003', [
    [2200, 'you', '/maat:change Pagamento con PayPal'],
    [2100, 'tool', 'Read', { file_path: F(paypal.worktree, 'src/checkout/payment.ts') }],
    [1900, 'tool', 'WebSearch', { query: 'PayPal Orders API v2 refund partial' }],
    [1500, 'say', 'Il piano è pronto. Tocca i pagamenti, quindi mi fermo: tre scelte da fare prima del codice (rimborsi, valuta, webhook).'],
  ]);

  transcript(t21.worktree, '6f1c2a90-4444-4c4c-8888-000000000004', [
    [1500, 'you', '/maat:change Promemoria via SMS il giorno prima'],
    [1400, 'tool', 'Write', { file_path: F(t21.worktree, 'api/reminders.py') }],
    [560, 'tool', 'Bash', { command: 'pip install twilio', description: 'Installa la libreria SMS' }],
  ]);
  const alive = new Set([coupon.id, paypal.id, iva.id, csv.id, 'd:' + d1.id, t21.id, t22.id]);
  const p = await M.collectProject(repo, { alive });
  const p2 = await M.collectProject(repo2, { alive });
  p.running = []; p2.running = [];
  // ambiente: il primo progetto è a posto; nel secondo Maat è installato solo per un'altra cartella
  const E = require('../extension/lib/env');
  p.env = E.checks({ maat: { version: '2.1.0', scope: 'user' }, git: '2.45.1', claude: { path: 'claude', found: null }, testCommand: p.testCommand });
  p2.env = E.checks({ maat: { version: null, others: [{}] }, git: '2.45.1', claude: { path: 'claude', found: null }, testCommand: p2.testCommand });
  const data = { projects: [p, p2], busy: null };
  // i file del pannello, nello stesso ordine della webview (extension.js)
  const PANEL = [...fs.readFileSync(path.join(EXT, 'extension.js'), 'utf8').matchAll(/u\('(panel\/[^']+)'\)/g)].map(m => m[1]);
  const html = `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Maat Studio — anteprima con dati veri</title>
<link rel="stylesheet" href="../extension/media/panel.css"></head><body>
<div id="app"></div><div id="tip"></div><div id="modal"></div><div id="toast"></div>
<script>window.__DATA = ${JSON.stringify(data).replace(/</g, '\\u003c')};</script>
<script src="../extension/media/md.js"></script><script src="../extension/media/specq.js"></script><script src="../extension/media/day.js"></script><script src="../extension/media/away.js"></script>${PANEL.map(f => `<script src="../extension/media/${f}"></script>`).join('')}
<script>
const q = new URLSearchParams(location.search);
const d = window.__DATA, p = d.projects[0];
const byTitle = s => (p.tasks.find(t => t.title.startsWith(s)) || {}).id;
const dByTitle = s => (p.drafts.find(x => (x.fields && x.fields.title || x.free || '').startsWith(s)) || {}).id;
window.__maatStudio.render(d);
const v = q.get('view') || 'home';
const sel = { view: v, project: ['home', 'inbox'].includes(v) ? '*' : p.repo };
if (q.get('task')) { sel.task = byTitle(q.get('task')); sel.dtab = q.get('dtab') || 'summary'; }
if (q.get('draft')) sel.draft = dByTitle(q.get('draft'));
window.__maatStudio.go(sel);
if (q.get('away')) window.__maatStudio.away(Number(q.get('away')));
if (v === 'studio') {
  window.__maatStudio.go({ view: 'specs', project: p.repo });
  window.__maatStudio.newSpec();
  window.__maatStudio.hits([{ task: byTitle('Sconti'), title: 'Sconti con codice coupon', file: 'src/cart/coupon.ts', state: 'in revisione' }]);
  window.__maatStudio.setStudio({ ...window.__maatStudio.studio(), how: q.get('how') || null, fields: { title: 'Coupon utilizzabile una sola volta per cliente', goal: 'Oggi un cliente può riusare lo stesso coupon; vogliamo che ogni coupon valga una volta per cliente.', behaviour: 'Quando il cliente inserisce un coupon già usato, il carrello mostra «Hai già usato questo coupon» e il totale non cambia. Bisogna gestire bene anche i coupon aziendali, ecc.', criteria: ['Il secondo uso dello stesso coupon mostra un errore e il totale resta uguale', 'Un coupon nuovo applica lo sconto'], outOfScope: '', where: 'src/cart/', delicate: [] } });
}
</script></body></html>`;
  fs.writeFileSync(path.join(__dirname, 'index.html'), html);
  console.log('task:', p.tasks.map(t => `${t.title}=${t.st} ${t.percent}%`).join(' | '));
  console.log('bozze:', p.drafts.map(x => `${x.fields && x.fields.title || x.free.slice(0, 20)}=${x.st}`).join(' | '));
  console.log('progetti:', data.projects.map(x => `${x.name} ${x.percent}%`).join(' | '));
  fs.rmSync(root, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });

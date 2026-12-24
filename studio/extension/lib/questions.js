'use strict';
// Le domande dell'agente, lette dallo stato (status.json) in una forma sola, e l'istruzione che Maat Studio aggiunge
// alla specifica perché l'agente le scriva spiegate: il dubbio, cosa cambia, le scelte con cosa comportano, quella
// consigliata e perché, quella più prudente. Puro: nessun file, nessun processo.
//
// Forma di una domanda (tutti i campi oltre a id e text sono facoltativi; le domande di prima restano valide):
//   { id, text, doubt, why, options: [{ label, detail, recommended, prudent }], multi, recommendWhy }
// Sinonimi accettati: question (text), context/dubbio (doubt), implies/consequence (detail di un'opzione),
// safe (prudent), recommendation: "etichetta" o { label, why } (consigliata e motivo).
// Una domanda scritta solo come testo può contenere le scelte in un elenco («- A: cosa comporta», «(consigliata)»).

const str = v => (v == null ? '' : String(v)).trim();
const REC_MARK = /\s*[([]\s*(consigliat[ao]|raccomandat[ao]|recommended|suggested)\s*[)\]]\s*/i;
const PRU_MARK = /\s*[([]\s*(più prudente|prudente|la più sicura|safest|safe|prudent)\s*[)\]]\s*/i;

function option(o) {
  if (typeof o === 'string') {
    let label = o, recommended = false, prudent = false;
    if (REC_MARK.test(label)) { recommended = true; label = label.replace(REC_MARK, ' '); }
    if (PRU_MARK.test(label)) { prudent = true; label = label.replace(PRU_MARK, ' '); }
    const m = /^(.{1,80}?)\s*(?::|—|–| - )\s+(.+)$/.exec(label.trim());
    return m ? { label: str(m[1]), detail: str(m[2]), recommended, prudent } : { label: str(label), detail: '', recommended, prudent };
  }
  if (!o || typeof o !== 'object') return { label: '', detail: '', recommended: false, prudent: false };
  return { label: str(o.label || o.title || o.text), detail: str(o.detail || o.implies || o.consequence || o.effect), recommended: !!o.recommended, prudent: !!(o.prudent || o.safe) };
}

// Le scelte dentro un testo libero: le righe d'elenco dopo la prima riga. Restituisce { text, options }.
const ITEM = /^\s*(?:[-*•]|\d+[.)]|[a-hA-H][.)])\s+(.+)$/;
function splitPlain(s) {
  const lines = String(s || '').split(/\r?\n/);
  const items = [], rest = [];
  for (const l of lines) { const m = ITEM.exec(l); if (m && rest.some(x => x.trim())) items.push(m[1]); else rest.push(l); }
  if (items.length < 2) return { text: str(s), options: [] };
  return { text: str(rest.join('\n')), options: items.map(option).filter(o => o.label) };
}

function one(q, i, multiDefault = false) {
  if (typeof q === 'string') {
    const { text, options } = splitPlain(q);
    return finish({ id: `q${i + 1}`, text, doubt: '', why: '', options, multi: multiDefault, recommendWhy: '' }, !!options.length);
  }
  if (!q || typeof q !== 'object') return null;
  let text = str(q.text || q.question);
  let options = (Array.isArray(q.options) ? q.options : []).map(option).filter(o => o.label);
  if (!options.length && text.includes('\n')) { const sp = splitPlain(text); if (sp.options.length) { text = sp.text; options = sp.options; } }
  const rec = q.recommendation || q.recommend;
  let recommendWhy = str(q.recommendWhy || q.recommendationWhy || q.recommendReason);
  const recLabel = typeof rec === 'string' ? str(rec) : rec && typeof rec === 'object' ? str(rec.label) : '';
  if (rec && typeof rec === 'object' && !recommendWhy) recommendWhy = str(rec.why || rec.reason);
  if (recLabel) for (const o of options) if (o.label.toLowerCase() === recLabel.toLowerCase()) o.recommended = true;
  return finish({ id: str(q.id) || `q${i + 1}`, text, doubt: str(q.doubt || q.context || q.dubbio), why: str(q.why), options, multi: !!q.multi, recommendWhy }, !!(q.doubt || q.context || q.dubbio || q.recommendWhy || q.recommendation || options.some(o => o.detail)));
}
// structured: la domanda spiega almeno qualcosa oltre al testo (il pannello la mostra come scheda completa)
function finish(q, rich) {
  q.structured = !!(rich || q.why || q.options.length);
  return q;
}

// Le domande dallo stato, in una forma sola. Mai un'eccezione: uno stato rotto dà nessuna domanda.
function parse(status) {
  if (!status || typeof status !== 'object') return [];
  try {
    if (Array.isArray(status.questions) && status.questions.length) return status.questions.map((q, i) => one(q, i)).filter(q => q && q.text);
    if (status.question) {
      const q = one({ text: status.question, why: status.why, doubt: status.doubt, options: Array.isArray(status.options) ? status.options : [] }, 0);
      return q && q.text ? [{ ...q, id: 'q1' }] : [];
    }
  } catch { /* stato inatteso: nessuna domanda */ }
  return [];
}

// La consigliata (la prima) e la più prudente di una domanda; null se l'agente non le ha indicate.
const recommended = q => (q && q.options || []).find(o => o.recommended) || null;
const prudent = q => (q && q.options || []).find(o => o.prudent) || null;

// L'istruzione aggiunta alla specifica (la leggono l'agente e Maat: resta in italiano, come la specifica composta).
const NOTE_HEAD = '## Nota di Maat Studio: come fare le domande';
const NOTE = `${NOTE_HEAD}

Le domande che fai compaiono nel pannello di Maat Studio, come schede da leggere in pochi secondi. Quando aspetti una
risposta, ogni elemento di \`questions\` nel file di stato può avere, oltre a \`id\`, \`text\`, \`why\`, \`options\` e \`multi\`:

- \`doubt\`: il dubbio, in una o due frasi semplici: cosa non è chiaro, o cosa manca, e perché lo chiedi;
- \`why\`: cosa cambia nel risultato a seconda della risposta;
- per ogni opzione, \`detail\`: cosa comporta sceglierla (effetto, costo, rischio, se si può tornare indietro);
  \`recommended: true\` su quella che consigli; \`prudent: true\` su quella più prudente (reversibile, che cambia meno);
- \`recommendWhy\`: perché consigli quell'opzione, in una frase.

\`\`\`json
{ "id": "q1", "text": "Il coupon vale una volta per cliente o una volta per ordine?",
  "doubt": "La richiesta dice «una volta» ma non per chi: cambia cosa salviamo.",
  "why": "Per cliente serve ricordare chi l'ha usato; per ordine no.",
  "options": [
    { "label": "Per cliente", "detail": "Si salva chi l'ha usato; un cliente non lo riusa mai più.", "recommended": true },
    { "label": "Per ordine", "detail": "Nessun dato nuovo; lo stesso cliente lo riusa all'ordine dopo.", "prudent": true } ],
  "recommendWhy": "È il senso più comune di «una volta» per un coupon." }
\`\`\`

Scrivi per chi non conosce il codice: niente gergo senza spiegarlo. Se la risposta è «Non so: scegli la più prudente»,
scegli l'opzione più prudente e scrivi quale hai scelto; se è «Decidi tu», usa quella che consigli.
`;
// La nota va prima delle «Regole del progetto», che restano l'ultima cosa che l'agente legge.
const RULES_HEAD = '\n## Regole del progetto';
function withNote(md) {
  const s = String(md || '');
  if (s.includes(NOTE_HEAD)) return s;
  const i = s.indexOf(RULES_HEAD);
  if (i >= 0) return `${s.slice(0, i).replace(/\s*$/, '')}\n\n${NOTE}${s.slice(i)}`;
  return `${s.replace(/\s*$/, '')}\n\n${NOTE}`;
}
function stripNote(md) {
  const s = String(md || '');
  if (s.includes(NOTE)) return s.replace(`\n\n${NOTE}`, '\n').replace(NOTE, '').replace(/\s*$/, '\n');
  const i = s.indexOf(NOTE_HEAD);
  return i < 0 ? s : s.slice(0, i).replace(/\s*$/, '\n');
}

module.exports = { stripNote, parse, option, splitPlain, recommended, prudent, NOTE, NOTE_HEAD, withNote };

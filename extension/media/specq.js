// Analisi locale di una specifica: punteggio, controlli, suggerimenti. Nessuna rete, nessun modello.
// Funziona nel pannello (window.MaatSpecQ) e in node (require) per i test.
(function (root) {
  'use strict';

  const FIELDS = [
    { key: 'title', label: 'Titolo', ph: 'Per esempio: Coupon utilizzabile una sola volta per cliente', help: 'Una riga. Diventa il nome della task e del ramo.', rows: 1 },
    { key: 'goal', label: 'Obiettivo', ph: 'Perché serve, per chi, e come capiremo che ha funzionato.\nPer esempio: oggi un cliente può riusare lo stesso coupon all\'infinito; vogliamo che ogni coupon valga una volta per cliente, senza toccare i coupon aziendali.', help: 'Il perché, non il come: aiuta Claude a scegliere bene quando la richiesta non dice tutto.', rows: 3 },
    { key: 'behaviour', label: 'Cosa deve succedere', ph: 'Il comportamento, passo per passo, come lo vedrebbe chi usa il programma.\nQuando il cliente inserisce un coupon già usato, il carrello mostra «Hai già usato questo coupon» e il totale non cambia.', help: 'Scrivi casi concreti: «quando… allora…». Gli esempi valgono più delle descrizioni.', rows: 6 },
    { key: 'criteria', label: 'Criteri di accettazione', ph: 'Un criterio verificabile', help: 'Ognuno diventa un test o una prova reale. Scrivili in modo che si possa dire sì o no.', list: true },
    { key: 'outOfScope', label: 'Fuori ambito', ph: 'Cosa NON va fatto o toccato. Per esempio: i coupon aziendali restano illimitati; nessuna modifica all\'amministrazione.', help: 'Evita che Claude allarghi il lavoro. Spesso è la parte che manca.', rows: 2 },
    { key: 'constraints', label: 'Vincoli e note tecniche', ph: 'Librerie da usare o evitare, compatibilità, prestazioni, convenzioni del progetto, dati esistenti da rispettare.', help: 'Facoltativo. Quello che un collega nuovo non saprebbe.', rows: 3 },
    { key: 'where', label: 'Dove', ph: 'File, cartelle o pagine coinvolte, se le conosci. Per esempio: src/cart/, la pagina Carrello.', help: 'Facoltativo. Aiuta anche a prevedere le sovrapposizioni con le altre task.', rows: 2 },
  ];

  const DELICATE = [
    { key: 'money', label: 'Soldi e prezzi', re: /\b(pagament\w*|prezz\w*|import\w*|fattur\w*|sconto|sconti|coupon|iva|carta di credito|rimbors\w*|abbonament\w*|payment|price|invoice|billing|refund)\b/i },
    { key: 'permissions', label: 'Permessi e accessi', re: /\b(permess\w*|ruol\w*|admin\w*|accesso|accessi|login|password|autorizz\w*|autentic\w*|token|role|permission|auth\w*)\b/i },
    { key: 'personal', label: 'Dati personali', re: /\b(dati personali|email|e-mail|telefono|indirizz\w*|codice fiscale|gdpr|privacy|anagrafic\w*|personal data)\b/i },
    { key: 'deletion', label: 'Cancellazioni', re: /\b(cancell\w*|elimin\w*|rimuov\w*|svuot\w*|delete|remove|purge|drop)\b/i },
    { key: 'schema', label: 'Schema del database', re: /\b(migrazion\w*|schema|tabell\w*|colonn\w*|database|db|migration|column|table)\b/i },
  ];

  const VAGUE = [
    [/\bmigliora\w*\b/i, 'migliorare', 'Di quanto, o in che cosa? Scrivi il risultato che vuoi vedere.'],
    [/\bottimizz\w*\b/i, 'ottimizzare', 'Rispetto a cosa? Un tempo, un numero di query, un peso: metti un valore.'],
    [/\bpiù (veloce|rapid\w*|semplice|chiar\w*|bell\w*)\b/i, 'più veloce / più semplice', 'Un confronto senza misura: scrivi il valore di arrivo o un esempio.'],
    [/\b(user[- ]friendly|intuitiv\w*|moderno|moderna|pulit\w*)\b/i, 'intuitivo / moderno', 'Gusto personale: descrivi cosa deve vedere o fare la persona.'],
    [/\b(gestire|gestione)\b/i, 'gestire', 'può voler dire creare, modificare, cancellare, mostrare: dì quali.'],
    [/\b(ecc\.?|eccetera|e così via|etc\.?)/i, 'ecc.', 'Quello che c\'è dopo «ecc.» Claude lo deve indovinare: elencalo.'],
    [/\b(alcun[ie]|vari[ie]?|divers[ie])\b/i, 'alcuni / vari', 'Quali, esattamente?'],
    [/\b(se possibile|magari|forse|eventualmente)\b/i, 'se possibile / magari', 'È richiesto o no? Decidilo, o mettilo tra i fuori ambito.'],
    [/\b(sistemare|aggiustare|fixare|fix)\b/i, 'sistemare', 'Cosa succede oggi e cosa deve succedere invece?'],
  ];

  const TEMPLATES = {
    feature: { label: 'Nuova funzione', icon: '✦', fields: {
      goal: '[Chi] vuole [fare cosa] per [quale motivo].',
      behaviour: 'Quando [la persona fa…], allora [il programma mostra / salva / invia…].\nSe [caso particolare o errore], allora […].',
      criteria: ['[Azione] → [risultato visibile]', 'Se [dato non valido], viene mostrato [messaggio] e non si salva nulla'],
      outOfScope: '[Cosa resta com\'è]',
    } },
    bug: { label: 'Correzione di un difetto', icon: '⚑', fields: {
      goal: 'Correggere [il difetto]: oggi [chi] non riesce a [fare cosa].',
      behaviour: 'Passi per riprodurlo:\n1. [apri…]\n2. [fai…]\nSuccede: [cosa si vede adesso]\nDovrebbe succedere: [cosa ti aspetti]',
      criteria: ['Seguendo i passi, succede [il comportamento atteso]', 'Un test riproduce il difetto e prima della correzione fallisce'],
      outOfScope: 'Nessun cambiamento di comportamento oltre la correzione.',
    } },
    ui: { label: 'Modifica dell\'interfaccia', icon: '◧', fields: {
      goal: 'Rendere [la pagina / il componente] [più chiaro per chi fa cosa].',
      behaviour: 'Nella pagina [nome], [elemento] diventa [com\'è dopo].\nSu schermo piccolo [come si comporta].\nStati: vuoto [cosa mostra], caricamento [cosa mostra], errore [cosa mostra].',
      criteria: ['[Elemento] è visibile e funziona su desktop e mobile', 'Testi e messaggi: [elencali]'],
      outOfScope: 'Nessun cambiamento ai dati o alle API.',
    } },
    refactor: { label: 'Riorganizzazione del codice', icon: '⟲', fields: {
      goal: 'Riorganizzare [parte del codice] perché [motivo: duplicazione, lentezza nello sviluppo, difetti ricorrenti].',
      behaviour: 'Il comportamento esterno resta identico. Cambia: [struttura, file, nomi].',
      criteria: ['Tutti i test esistenti passano senza modifiche', '[Misura della riorganizzazione: file, righe, duplicazioni]'],
      outOfScope: 'Nessuna nuova funzione, nessun cambiamento visibile.',
    } },
    perf: { label: 'Prestazioni', icon: '⚡', fields: {
      goal: '[Operazione] oggi impiega [tempo]; deve scendere sotto [valore].',
      behaviour: 'Misura di partenza: [come la misuri, su quali dati].',
      criteria: ['[Operazione] sotto [valore] con [quantità di dati]', 'I risultati restano identici a prima'],
      outOfScope: 'Nessun cambiamento ai risultati.',
    } },
  };

  const text = s => String(s == null ? '' : s);
  const listOf = f => (Array.isArray(f.criteria) ? f.criteria : []).map(text).map(s => s.trim()).filter(Boolean);

  // Testo completo della bozza, per le ricerche di parole.
  function fullText(d) {
    if (d.kind === 'free') return text(d.free);
    const f = d.fields || {};
    return [f.title, f.goal, f.behaviour, listOf(f).join('\n'), f.outOfScope, f.constraints, f.where].map(text).join('\n');
  }

  // Sezioni riconosciute nel testo libero (titoli markdown o righe che iniziano con la parola).
  function freeSections(t) {
    const has = re => re.test(t);
    const bullets = (t.match(/^\s*(?:[-*•]|\d+[.)]|\[[ x]\])\s+\S/gim) || []).length;
    return {
      goal: has(/\b(obiettivo|scopo|perch[eé]|in modo che|così che|goal|so that|why)\b/i),
      criteria: bullets >= 2 && has(/\b(criteri|accettazione|deve|devono|must|should|acceptance)\b/i),
      outOfScope: has(/\b(fuori ambito|non (va|deve|devono|toccare|cambiare)|escluso|esclusi|out of scope|non fare)\b/i),
      where: /[\w-]+\/[\w./-]+|\.\w{2,4}\b/.test(t),
      bullets,
    };
  }

  function analyze(d) {
    const kind = d.kind === 'free' ? 'free' : 'guided';
    const f = d.fields || {};
    const all = fullText(d);
    const words = (all.match(/\S+/g) || []).length;
    const crit = kind === 'guided' ? listOf(f) : [];
    const fs = kind === 'free' ? freeSections(all) : null;
    const checks = [];
    const add = (id, ok, weight, label, hint, field) => checks.push({ id, ok: !!ok, weight, label, hint, field });

    if (kind === 'guided') {
      add('title', text(f.title).trim().length >= 6, 6, 'Titolo', 'Una riga che dica cosa cambia.', 'title');
      add('goal', text(f.goal).trim().length >= 25, 16, 'Obiettivo chiaro', 'Scrivi perché serve e per chi.', 'goal');
      add('behaviour', text(f.behaviour).trim().length >= 50, 18, 'Comportamento descritto', 'Descrivi cosa succede, con almeno un esempio «quando… allora…».', 'behaviour');
      add('criteria', crit.length >= 2, 18, 'Almeno due criteri di accettazione', 'Aggiungi criteri che si possano verificare con un sì o un no.', 'criteria');
      add('outOfScope', text(f.outOfScope).trim().length >= 8, 8, 'Fuori ambito', 'Dì cosa non va toccato: evita lavoro in più.', 'outOfScope');
    } else {
      add('length', words >= 40, 16, 'Abbastanza dettagli', 'Meno di 40 parole: Claude dovrà indovinare molto.', 'free');
      add('goal', fs.goal, 16, 'Obiettivo chiaro', 'Aggiungi una frase «Obiettivo: …» con il perché.', 'free');
      add('criteria', fs.criteria, 22, 'Criteri di accettazione', 'Aggiungi un elenco «Criteri di accettazione» con almeno due punti verificabili.', 'free');
      add('outOfScope', fs.outOfScope, 8, 'Fuori ambito', 'Aggiungi «Fuori ambito: …».', 'free');
    }
    const verifiableSrc = kind === 'guided' ? crit : (all.match(/^\s*(?:[-*•]|\d+[.)]|\[[ x]\])\s+.+$/gim) || []);
    const verifiable = verifiableSrc.filter(c => /\d|\b(mostra|restituisc\w*|salva|invia|appare|compare|non |errore|rifiut\w*|blocca|entro|esattamente|uguale|vuot\w*|→|->|returns?|shows?|rejects?)\b/i.test(c)).length;
    add('verifiable', verifiableSrc.length > 0 && verifiable >= Math.ceil(verifiableSrc.length / 2), 10, 'Criteri verificabili', 'Ogni criterio dovrebbe dire un risultato osservabile: cosa si vede, cosa viene salvato, quale errore.', kind === 'guided' ? 'criteria' : 'free');
    add('errors', /\b(errore|errori|non valid\w*|vuot[oia]|mancant\w*|fallisc\w*|limite|massim\w*|minim\w*|nessun\w*|se non|scadut\w*|duplicat\w*|invalid|empty|fails?|error)\b/i.test(all), 12, 'Casi d\'errore e casi limite', 'Cosa succede con dati sbagliati, vuoti, duplicati, o quando qualcosa fallisce?', kind === 'guided' ? 'behaviour' : 'free');
    add('who', /\b(utent\w*|client\w*|admin\w*|amministrat\w*|operator\w*|visitator\w*|ruol\w*|chi |persona|user|customer)\b/i.test(all), 6, 'Chi lo usa', 'Dì chi fa l\'operazione: un cliente, un amministratore, un sistema.', kind === 'guided' ? 'goal' : 'free');
    const where = kind === 'guided' ? text(f.where).trim().length > 2 : fs.where;
    add('where', where, 6, 'Dove (facoltativo)', 'Se sai quali file o pagine sono coinvolti, scrivilo: aiuta Claude e la previsione delle sovrapposizioni.', kind === 'guided' ? 'where' : 'free');

    const total = checks.reduce((s, c) => s + c.weight, 0);
    let score = Math.round(100 * checks.reduce((s, c) => s + (c.ok ? c.weight : 0), 0) / total);

    const suggestions = [];
    const placeholders = (all.match(/\[[^\]\n]{2,60}\]/g) || []).filter(p => !/^\[[ x]\]$/.test(p));
    if (placeholders.length) {
      score = Math.min(score, 60);
      suggestions.push({ kind: 'missing', text: `Completa le parti tra parentesi quadre: ${placeholders.slice(0, 3).join(', ')}${placeholders.length > 3 ? '…' : ''}.` });
    }
    const seen = new Set();
    for (const [re, word, tip] of VAGUE) {
      const m = all.match(re);
      if (m && !seen.has(word)) { seen.add(word); suggestions.push({ kind: 'vague', text: `«${m[0]}»: ${tip}` }); }
      if (seen.size >= 4) break;
    }
    const delicate = DELICATE.filter(x => x.re.test(all)).map(x => x.key);
    const marked = new Set(Array.isArray(f.delicate) ? f.delicate : []);
    // le parole vaghe e le aree delicate non segnate tolgono punti: una specifica «ottima» non deve averne
    score -= Math.min(12, 4 * seen.size) + 5 * delicate.filter(k => !marked.has(k)).length;
    score = Math.max(0, score);
    for (const k of delicate) {
      if (marked.has(k)) continue;
      const x = DELICATE.find(y => y.key === k);
      suggestions.push({ kind: 'risk', key: k, text: `Sembra toccare ${x.label.toLowerCase()}: segnalo come delicata, così il piano si ferma per la tua approvazione, e scrivi chi può e chi non può farlo.` });
    }
    if (kind === 'guided' && crit.length && !crit.some(c => /\b(non|errore|rifiut\w*|blocca|vietat\w*)\b/i.test(c))) {
      suggestions.push({ kind: 'missing', field: 'criteria', insert: 'Se [caso non valido], [cosa succede] e non viene salvato nulla', text: 'Nessun criterio dice cosa deve essere rifiutato. Aggiungine uno: è il caso che i test dimenticano più spesso.' });
    }
    if (words > 0 && words < 15) suggestions.push({ kind: 'missing', text: 'Molto breve: va bene per una piccola modifica, altrimenti scegli «Fammi le domande».' });
    for (const c of checks) if (!c.ok && c.weight >= 10) suggestions.push({ kind: 'missing', field: c.field, text: c.hint });

    const level = score >= 85 ? 'ottima' : score >= 65 ? 'buona' : score >= 40 ? 'da completare' : 'appena abbozzata';
    return { score, level, checks, suggestions: suggestions.slice(0, 8), delicate, words, advice: advise(score, words) };
  }

  function advise(score, words) {
    if (words < 3) return { depth: 'medium', how: 'questions', text: 'Scrivi l\'idea come viene: le domande le fa Claude.' };
    if (score >= 85) return { depth: 'minimal', how: 'task', text: 'Specifica completa: puoi avviare subito la task, con le sole domande indispensabili.' };
    if (score >= 55) return { depth: 'medium', how: 'questions', text: 'Buona base: lascia che Claude faccia le domande sui punti scoperti.' };
    return { depth: 'deep', how: 'questions', text: 'Ancora molte cose da decidere: domande approfondite, o un brainstorming se non sai ancora come farla.' };
  }

  // Bozza → markdown (il file che legge /maat:spec o /maat:change).
  // rules: le regole fisse del progetto, aggiunte in fondo a ogni specifica.
  function compose(d, { depth, mode, rules } = {}) {
    const tail = text(rules).trim() ? `\n## Regole del progetto\n\n${text(rules).trim()}\n` : '';
    return composeBody(d, { depth, mode }) + tail;
  }
  function composeBody(d, { depth, mode } = {}) {
    const fm = [];
    if (depth || mode) { fm.push('---'); if (depth) fm.push(`depth: ${depth}`); if (mode) fm.push(`mode: ${mode}`); fm.push('---', ''); }
    if (d.kind === 'free') {
      const t = text(d.free).trim();
      const title = text(d.fields && d.fields.title).trim();
      return fm.join('\n') + (title && !t.startsWith('#') ? `# ${title}\n\n` : '') + t + '\n';
    }
    const f = d.fields || {};
    const out = [`# ${text(f.title).trim() || 'Senza titolo'}`, ''];
    const sec = (h, v) => { v = text(v).trim(); if (v) out.push(`## ${h}`, '', v, ''); };
    sec('Obiettivo', f.goal);
    sec('Cosa deve succedere', f.behaviour);
    const crit = listOf(f);
    if (crit.length) out.push('## Criteri di accettazione', '', ...crit.map(c => `- [ ] ${c}`), '');
    sec('Fuori ambito', f.outOfScope);
    sec('Vincoli e note tecniche', f.constraints);
    sec('Dove', f.where);
    const del = (Array.isArray(f.delicate) ? f.delicate : []).map(k => (DELICATE.find(x => x.key === k) || {}).label).filter(Boolean);
    if (del.length) out.push('## Aree delicate', '', del.join(', ') + ': il piano va approvato prima del codice.', '');
    return fm.join('\n') + out.join('\n');
  }

  function titleOf(d) {
    const f = d.fields || {};
    if (text(f.title).trim()) return text(f.title).trim();
    const t = text(d.kind === 'free' ? d.free : f.goal || f.behaviour).trim();
    const first = (t.split(/\r?\n/).find(l => l.trim()) || '').replace(/^#+\s*/, '').trim();
    return first.length > 60 ? first.slice(0, 57).replace(/\s+\S*$/, '') + '…' : first;
  }

  const api = { FIELDS, DELICATE: DELICATE.map(({ key, label }) => ({ key, label })), TEMPLATES, analyze, compose, titleOf, fullText };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MaatSpecQ = api;
})(typeof window !== 'undefined' ? window : globalThis);

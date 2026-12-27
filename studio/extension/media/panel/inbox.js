// Pannello di Maat Studio — le cose che aspettano te, in tutti i progetti, e da quando aspettano.
'use strict';
  // ---------- cose che aspettano te, in tutti i progetti ----------
  function inboxItems(only) {
    const out = [];
    for (const p of projects()) {
      if (only && p.repo !== only) continue;
      const chose = new Set();
      for (const t of p.tasks) {
        const lastRun = ('lastTest' in t ? t.lastTest : (t.testRuns || []).slice(-1)[0]);
        if (t.altState === 'superseded') { out.push({ p, kind: 'superseded', pri: 2, title: t.title, text: L('Superata: è stata unita «{0}». Questa proposta si può scartare', t.supersededBy), task: t.id, btn: L('Scarta…'), act: 'remove', color: 'red' }); continue; }
        if (t.st === 'done' && t.altState === 'choose') {
          const root = t.altOf || t.id;
          if (!chose.has(root)) { chose.add(root); out.push({ p, kind: 'choose', pri: 0.5, title: t.title.replace(/ · proposta \d+$/, ''), text: L('{0} proposte per la stessa richiesta: confrontale e tieni la migliore', t.alts.length + 1), task: t.id, btn: L('Confronta'), color: 'green' }); }
          continue;
        }
        if (t.st === 'you') out.push({ p, kind: 'question', pri: 0, title: t.title, text: t.questions.length ? `${plural(t.questions.length, L('domanda'), L('domande'))}: ${t.questions[0].text}` : L('Aspetta una tua risposta nel terminale'), task: t.id, btn: L('Rispondi'), color: 'amber' });
        // «al lavoro» solo in apparenza: aspetta te (un permesso, una domanda nel terminale, fermo per Esc o un errore, il
        // messaggio rimasto nel terminale, il turno finito con una domanda scritta lì)
        else if (t.view === 'wait') out.push({ p, kind: 'question', pri: 0, title: t.title, text: byEngine(t, t.ask ? (t.now || L('Aspetta il tuo permesso')) : t.halt ? (t.now || L('Fermo: aspetta che tu gli dica come continuare')) : t.notSent ? L('Il tuo messaggio non è arrivato: è rimasto nel terminale') : t.notStarted ? L('Non è ancora partito: nel terminale chiede qualcosa') : L('Ha finito il turno e aspetta una tua risposta')), task: t.id, btn: L('Rispondi'), color: 'amber' });
        else if (t.view === 'unsure' && t.st === 'run') out.push({ p, kind: 'idle', pri: 1, title: t.title, text: t.now || L('Stato dei comandi in background non verificabile: guarda il terminale'), task: t.id, btn: L('Terminale'), act: 'terminal', color: 'amber' });
        else if (t.idleMin) out.push({ p, kind: 'idle', pri: 1, title: t.title, text: L('Nessuna attività da {0} min: forse aspetta un permesso nel terminale', t.idleMin), task: t.id, btn: L('Terminale'), act: 'terminal', color: 'red' });
        else if (t.st === 'stop') out.push({ p, kind: 'stop', pri: 2, title: t.title, text: t.alive ? byEngine(t, L('Claude si è fermato: leggi il motivo nel terminale ({0})', t.state)) : L('Sessione chiusa: il lavoro resta, «Riprendi» riparte da dove era'), task: t.id, btn: t.alive ? L('Vedi') : L('Riprendi'), act: t.alive ? 'terminal' : 'resume', color: 'red' });
        else if (t.st === 'done') out.push({ p, kind: 'merge', pri: 1, title: t.title, text: L('Pronta da unire · {0}', (p.sim[t.id] || {}).text || L('simulazione in corso')), task: t.id, btn: L('Unisci…'), act: 'merge', color: 'green' });
        // pronta ma partita da un codice vecchio: aggiornarla dal ramo principale prima di unirla (lib/update-base.js)
        if (t.st === 'done' && t.behind > 0 && t.worktree) out.push({ p, kind: 'behind', pri: 1.2, title: t.title, text: L('{0}: aggiornala prima di unirla', behindText(t.base, t.behind)), task: t.id, btn: L('Aggiorna da {0}', t.base), act: 'updateBase', color: 'amber' });
        if (lastRun && t.st !== 'merged' && t.testState === 'stale' && t.st === 'done') out.push({ p, kind: 'tests', pri: 1.5, title: t.title, text: L('Test da rifare: il codice è cambiato dopo l\'ultima esecuzione ({0}, {1})', lastRun.ok ? L('verdi') : L('rossi'), ago(lastRun.at)), task: t.id, btn: L('Esegui i test'), act: 'runTests', color: 'amber' });
        else if (lastRun && !lastRun.ok && t.st !== 'merged' && t.testState !== 'stale' && !testsFixing(t) && !testsNotTask(t)) out.push({ p, kind: 'tests', pri: 1, title: t.title, text: L('Test rossi {0}', ago(lastRun.at)), task: t.id, btn: L('Dettagli'), color: 'red' });
      }
      // conflitti visti in anticipo (foresight.js): prima che una delle due sia unita; si apre la scheda Unioni
      const cOrder = (p.conflicts && p.conflicts.order) || [];
      for (const r of pairsOf(p).filter(x => x.state === 'conflict')) {
        const first = cOrder.indexOf(r.a) >= 0 && cOrder.indexOf(r.b) >= 0 && cOrder.indexOf(r.b) < cOrder.indexOf(r.a) ? r.b : r.a;
        const files = (r.files || []).map(f => f.file).join(', ');
        out.push({ p, kind: 'conflict', pri: 0.8, title: `${ptitle(p, r.a)} ↔ ${ptitle(p, r.b)}`, text: r.lines === 1 ? L('Litigheranno su 1 riga in {0}. Unisci prima «{1}»', files, ptitle(p, first)) : L('Litigheranno su {0} righe in {1}. Unisci prima «{2}»', r.lines, files, ptitle(p, first)), task: first, btn: L('Vedi'), act: 'select', view: 'merge', color: 'red' });
      }
      for (const e of (p.env || []).filter(x => x.level === 'error')) out.push({ p, kind: 'env', pri: -1, title: L('{0} in {1}', e.short || e.title, p.name), text: `${e.title}. ${e.text}`, btn: L('Sistema'), color: 'red' });
      for (const d of p.drafts || []) {
        if (d.st === 'run' && d.view === 'wait') out.push({ p, kind: 'dwait', pri: 0, title: dtitle(d), text: byEngine(d, d.ask ? (d.now || L('Aspetta il tuo permesso')) : d.halt ? (d.now || L('Fermo: aspetta che tu gli dica come continuare')) : d.notSent ? L('Il tuo messaggio non è arrivato: è rimasto nel terminale') : L('Ha finito il turno e aspetta una tua risposta')), draft: d.id, btn: L('Rispondi'), color: 'amber' });
        else if (d.st === 'run' && d.view === 'idle') out.push({ p, kind: 'didle', pri: 1, title: dtitle(d), text: L('Nessuna attività da {0} min: forse aspetta un permesso nel terminale', d.idleMin), draft: d.id, btn: L('Vedi'), color: 'red' });
        else if (d.st === 'you') out.push({ p, kind: 'dquestion', pri: 0, title: dtitle(d), text: d.ideas.length && !d.questions.length ? L('{0} da scegliere', plural(d.ideas.length, L('idea'), L('idee'))) : L('{0} sulla specifica', plural(d.questions.length, L('domanda'), L('domande'))), draft: d.id, btn: L('Rispondi'), color: 'amber' });
        else if (d.st === 'ready') out.push({ p, kind: 'dready', pri: 1, title: dtitle(d), text: L('Specifica pronta: rileggila e falla diventare una task'), draft: d.id, btn: L('Apri'), color: 'green' });
        else if (d.st === 'stop') out.push({ p, kind: 'dstop', pri: 2, title: dtitle(d), text: byEngine(d, L('La sessione di Claude si è chiusa')), draft: d.id, btn: L('Riprendi'), color: 'red' });
      }
    }
    // Un solo ordine per tutte le viste, uguale ai gruppi di «Da fare per te»: ambiente, domande, pronte, problemi.
    // Dentro il gruppo: urgenza, poi chi aspetta da più tempo.
    const rank = it => it.kind === 'env' ? 0 : ({ amber: 1, green: 2, red: 3 })[it.color] || 3;
    for (const it of out) it.since = waitingSince(it);
    return out.sort((a, b) => rank(a) - rank(b) || a.pri - b.pri || (a.since || Infinity) - (b.since || Infinity));
  }
  // Da quando aspetta: l'ultimo passaggio nello stato attuale, dalla cronologia.
  function waitingSince(it) {
    const x = it.task ? task(it.task) : draft(it.draft);
    if (!x) return null;
    if (it.kind === 'idle' && x.idleMin) return Date.now() - x.idleMin * 60000; // come «ferma da N min»
    const want = { question: 'waiting', dquestion: 'waiting', dwait: 'waiting', merge: 'done', dready: 'done', stop: 'stopped' }[it.kind];
    const ev = [...(x.events || [])].reverse().find(e => e.type === 'status' && (e.state === want || (want === 'done' && e.step === 'done')));
    return ev ? ev.at : x.updated || x.created || null;
  }
  // open: task non ancora unite e bozze nel raggio della vista; con zero, la prossima mossa è la prima specifica
  function nextMove(items, open) {
    const it = items[0];
    if (!it && open === 0) return `<div class="nextmove k-green start-nm"><div class="nmk">${L('Prossima mossa')}</div><div class="nmt">${L('Scrivi la prima specifica')}</div><div class="muted small">${byEngine(CUR(), L('Descrivi cosa vuoi: Claude la trasforma in una task con il suo worktree, e qui la segui fino all\'unione.'))}</div><button class="btn small primary" data-act="newSpec">+ ${L('Nuova specifica')}</button></div>`;
    if (!it) return `<div class="nextmove calm-nm"><div class="nmk">${L('Prossima mossa')}</div><div class="nmt">${L('Niente da fare per te')}</div><div class="muted small">${byEngine(CUR(), L('Claude lavora da solo: quando servi, arriva una notifica.'))}</div></div>`;
    const why = { behind: L('Il ramo principale è andato avanti: meglio provarla sul codice di adesso'), question: byEngine(CUR(), L('Claude è fermo finché non rispondi')), dquestion: L('La specifica non va avanti senza le tue risposte'), dwait: L('La specifica non va avanti senza le tue risposte'), didle: L('Forse aspetta un permesso nel terminale'), merge: L('È pronta: unirla libera la strada alle altre'), dready: L('Rileggila e falla diventare una task'), stop: L('La sessione è ferma'), idle: L('Forse aspetta un permesso nel terminale'), tests: L('I test sono rossi'), dstop: L('La sessione è ferma'), env: L('Senza Maat le task non avanzano di fase'), conflict: L('Meglio saperlo prima di unire: l\'ordine giusto riduce i conflitti') }[it.kind] || '';
    return `<div class="nextmove k-${it.color}" data-go-task="${esc(it.task || '')}" data-go-draft="${esc(it.draft || '')}" data-project="${esc(it.p.repo)}">
      <div class="nmk">${L('Prossima mossa')}${items.length > 1 ? ` <span class="faint">· ${L('poi altre {0}', items.length - 1)} · <a class="tlink" data-focus>${L('una alla volta')}</a></span>` : ''}</div>
      <div class="nmt ell">${esc(it.title)}</div>
      <div class="small muted">${esc(why)}${it.since ? ` · ${L('da {0}', dur(Date.now() - it.since))}` : ''}</div>
      <button class="btn small ${it.color === 'amber' ? 'warn' : it.color === 'green' ? 'primary' : ''}" ${it.act ? `data-act="${it.act}" data-id="${esc(it.task)}"${it.view ? ` data-view="${it.view}"` : ''}` : `data-open="1"`}>${esc(it.btn)} →</button></div>`;
  }
  const KIND_LABEL = { behind: 'Da aggiornare', conflict: 'Conflitto', env: 'Ambiente', idle: 'Ferma?', question: 'Domanda', stop: 'Ferma', merge: 'Da unire', tests: 'Test', dquestion: 'Specifica', dwait: 'Specifica', didle: 'Specifica', dready: 'Specifica', dstop: 'Specifica', choose: 'Da scegliere', superseded: 'Da scartare' };
  function inboxRow(it, showProject) {
    return `<div class="irow" data-go-task="${esc(it.task || '')}" data-go-draft="${esc(it.draft || '')}" data-project="${esc(it.p.repo)}">
      <span class="ikind k-${it.color}">${L(KIND_LABEL[it.kind])}</span>
      <div class="grow"><b>${esc(it.title)}</b>${showProject ? ` <span class="faint">· ${esc(it.p.name)}</span>` : ''}<div class="muted small ell">${esc(it.text)}</div></div>
      <button class="btn small ${it.color === 'amber' ? 'warn' : it.color === 'green' ? 'primary' : ''}" ${it.act ? `data-act="${it.act}" data-id="${esc(it.task)}"${it.view ? ` data-view="${it.view}"` : ''}` : `data-open="1"`}>${esc(it.btn)}</button></div>`;
  }


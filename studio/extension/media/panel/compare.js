// Pannello di Maat Studio — due tentativi a confronto: le proposte della stessa richiesta fianco a fianco (motore,
// test, righe, file, token, durata, riassunto), con il valore migliore di ogni riga in evidenza. Nessun vincitore
// automatico: sceglie l'utente. E la scelta «uno o due tentativi» quando una specifica diventa task.
'use strict';
  const dattempts = {};                         // uno o due tentativi scelti per «Fanne una task», per bozza
  const ENGINE_LABEL = { claude: 'Claude Code', codex: 'Codex' };
  // Le proposte della stessa richiesta, in ordine di creazione (la prima è la «proposta 1»).
  function attemptsOf(p, t) {
    const root = t.altOf || t.id;
    return (p.tasks || []).filter(x => (x.altOf || x.id) === root).sort((a, b) => a.created - b.created);
  }
  // I numeri di un tentativo, dai dati che il modello calcola già.
  function cmpTests(x) {
    const r = 'lastTest' in x ? x.lastTest : (x.testRuns || []).slice(-1)[0];
    if (r) {
      const failed = r.failed != null ? r.failed : r.ok ? 0 : null;
      return { failed: failed != null ? failed : 1, passed: r.passed, ok: !!r.ok, known: failed != null, stale: x.testState === 'stale', at: r.at };
    }
    if (x.tests && (x.tests.passed != null || x.tests.failed != null)) return { failed: x.tests.failed || 0, passed: x.tests.passed, ok: !x.tests.failed, known: true, stale: false, fromAgent: true };
    return null;
  }
  function cmpTokens(p, x) {
    const row = ((p.usage && p.usage.tasks) || []).find(r => r.key === 't:' + x.id);
    if (row && row.total) return row.total;
    return x.live && x.live.tokens && x.live.tokens.total ? x.live.tokens.total : null;
  }
  function cmpDuration(x, now = Date.now()) {
    if (!x.created) return null;
    const end = x.doneAt || (x.st === 'merged' ? x.mergedAt : null);
    return end ? { ms: Math.max(0, end - x.created), running: false } : { ms: Math.max(0, now - x.created), running: true };
  }
  const nFilesOf = x => (x.files || []).filter(f => !f.planned).length;
  // Gli indici con il valore migliore (il più basso) fra quelli noti: nessuno se mancano dati o se sono tutti uguali.
  function bestOf(values) {
    const known = values.map((v, i) => [v, i]).filter(([v]) => typeof v === 'number' && isFinite(v));
    if (known.length < 2) return [];
    const min = Math.min(...known.map(([v]) => v));
    if (known.every(([v]) => v === min)) return [];
    return known.filter(([v]) => v === min).map(([, i]) => i);
  }
  // Le righe del confronto: { key, label, tip, cells: [html], vals: [numero|null], best: [indici] }.
  function cmpRows(p, group, now = Date.now()) {
    const tests = group.map(cmpTests);
    // «a parità di risultato»: righe e file contano solo se i test dicono la stessa cosa (o nessuno li ha eseguiti)
    const sameResult = tests.every(r => (r ? r.failed : null) === (tests[0] ? tests[0].failed : null));
    const durs = group.map(x => cmpDuration(x, now));
    const allDone = durs.every(d => d && !d.running);
    const rows = [];
    const row = (key, label, tip, cells, vals, rule = true) => rows.push({ key, label, tip, cells, vals: vals || [], best: rule && vals ? bestOf(vals) : [] });
    row('engine', L('Motore'), '', group.map(x => x.engine ? `<span class="engpill e-${esc(x.engine)}">${esc(ENGINE_LABEL[x.engine] || x.engine)}</span>` : `<span class="faint">—</span>`));
    row('state', L('Stato'), '', group.map(x => `<span class="dot s-${ds(x)}"></span> ${esc(L(STLABEL[ds(x)] || x.st))}${x.st !== 'merged' ? ` <span class="faint">· ${x.percent || 0}%</span>` : ''}`));
    row('tests', L('Test'), L('Meno test rossi è meglio. L\'esito è quello dell\'ultima esecuzione; «da rifare» se il codice è cambiato dopo.'), tests.map(r => !r ? `<span class="faint">${L('non eseguiti')}</span>`
      : `<span class="${r.ok ? 'c-green' : 'c-red'}">${r.ok ? '✓' : '✕'} ${r.ok ? (r.passed != null ? L('{0} verdi', r.passed) : L('verdi')) : r.known ? L('{0} rossi', r.failed) : L('rossi')}</span>${!r.ok && r.passed != null ? ` <span class="faint">${L('su {0}', r.passed + r.failed)}</span>` : ''}${r.stale ? ` <span class="c-amber small">${L('da rifare')}</span>` : ''}${r.fromAgent ? ` <span class="faint small"${tipAttr(L('Dall\'agente'), L('Numeri scritti dall\'agente nello stato della task: Maat Studio non ha ancora eseguito i test.'))}>${L('dall\'agente')}</span>` : ''}`), tests.map(r => (r ? r.failed : null)));
    const lines = group.map(x => (x.adds || 0) + (x.dels || 0));
    row('lines', L('Righe cambiate'), sameResult ? L('Meno righe a parità di risultato dei test è meglio.') : L('Non in evidenza: i test danno risultati diversi, quindi meno righe non vuol dire meglio.'), group.map(x => `<span class="c-green">+${x.adds || 0}</span> <span class="c-red">−${x.dels || 0}</span>`), lines, sameResult);
    const nf = group.map(nFilesOf);
    row('files', L('File toccati'), sameResult ? L('Meno file a parità di risultato dei test è meglio.') : L('Non in evidenza: i test danno risultati diversi.'), group.map((x, i) => `${nf[i] === 1 ? L('1 file') : L('{0} file', nf[i])}${(x.outOfPlan || []).length ? ` <span class="c-amber small"${tipAttr(L('Fuori dal piano'), x.outOfPlan.join(', '))}>${L('{0} fuori piano', x.outOfPlan.length)}</span>` : ''}`), nf, sameResult);
    const tok = group.map(x => cmpTokens(p, x));
    row('tokens', L('Token'), L('Letti dai trascritti locali della sessione di ogni tentativo. Meno è meglio.'), tok.map(n => (n ? fmtTok(n) : `<span class="faint">—</span>`)), tok);
    row('time', L('Durata'), allDone ? L('Dalla creazione alla fine del lavoro. Meno è meglio.') : L('Non in evidenza finché tutti i tentativi non hanno finito.'), durs.map(d => (!d ? `<span class="faint">—</span>` : d.running ? `<span class="muted">${L('in corso da {0}', dur(d.ms))}</span>` : dur(d.ms))), durs.map(d => (d ? d.ms : null)), allDone);
    return rows;
  }
  // La barra proporzionale sotto un numero: si confrontano a colpo d'occhio.
  function cmpBar(v, max) { return typeof v === 'number' && max > 0 ? `<span class="cbar-x"><i style="width:${Math.max(3, Math.round((100 * v) / max))}%"></i></span>` : ''; }
  // La vista: una colonna per tentativo, una riga per misura, il migliore di ogni riga in verde. wide: nella vista larga.
  function compareView(p, t, wide) {
    const group = attemptsOf(p, t);
    if (group.length < 2) return `<div class="muted">${L('Una sola proposta: niente da confrontare. Crea una seconda proposta per vederle fianco a fianco.')}</div>`;
    const rows = cmpRows(p, group);
    const n = group.length;
    const head = group.map((x, i) => `<div class="ch ${x.id === t.id ? 'me' : ''}"${x.id === t.id && !wide ? tipAttr(L('questa'), L('La task aperta adesso.')) : ''}><span class="cnum">P${i + 1}</span><span class="grow ell"><b ${x.id === t.id ? '' : `class="tlink" data-task="${esc(x.id)}" data-project="${esc(p.repo)}"`}${tipAttr(x.title, x.branch)}>${L('Proposta {0}', i + 1)}</b></span></div>`).join('');
    const body = rows.map(r => {
      const max = Math.max(0, ...r.vals.filter(v => typeof v === 'number'));
      const bars = ['lines', 'tokens', 'time'].includes(r.key);
      return `<div class="cl"${r.tip ? tipAttr(r.label, r.tip) : ''}>${esc(r.label)}</div>${r.cells.map((c, i) => `<div class="cc${r.best.includes(i) ? ' cbest' : ''}" data-row="${r.key}">${c}${r.best.includes(i) ? ` <span class="cmark"${tipAttr(L('Il valore migliore di questa riga'), r.tip || '')}>▲</span>` : ''}${bars ? cmpBar(r.vals[i], max) : ''}</div>`).join('')}`;
    }).join('');
    const first = md => { const x = String(md || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim(); return x.length > 420 ? x.slice(0, 419) + '…' : x; };
    const sums = `<div class="cl">${L('Riassunto')}</div>${group.map(x => `<div class="cc csum">${x.summary ? esc(first(x.summary)) : `<span class="faint">${x.st === 'run' || x.st === 'you' ? L('Ancora al lavoro: il riassunto arriva alla fine.') : L('Nessun riassunto.')}</span>`}</div>`).join('')}`;
    const acts = `<div class="cl"></div>${group.map((x, i) => {
      const can = x.st === 'done' && x.altState === 'choose';
      const keep = x.st === 'merged' ? `<span class="c-green small">${L('✓ tenuta')}</span>`
        : `<button class="btn small ${can ? 'primary' : ''}" data-act="keepAlt" data-id="${esc(x.id)}" ${can ? '' : 'disabled'}${tipAttr(L('Scegli questa'), can ? L('Unisce questa proposta in {0} dopo la solita conferma, poi ti chiede se scartare le altre: worktree e ramo eliminati.', esc(x.base || 'main')) : L('Si sceglie quando ha finito.'))}>✓ ${L('Scegli questa')}</button>`;
      const diff = x.worktree && x.st !== 'merged' ? `<button class="btn small" data-act="diff" data-id="${esc(x.id)}"${tipAttr(L('Differenze'), L('I file cambiati da questa proposta rispetto a {0}.', esc(x.base || 'main')))}>${L('Differenze')}</button>` : '';
      const others = n > 2 ? group.filter((o, j) => j > i && o.worktree && o.st !== 'merged' && x.worktree && x.st !== 'merged').map(o => `<button class="btn small ghost" data-act="cmpBoth" data-id="${esc(x.id)}" data-arg="${esc(o.id)}">⇄ P${group.indexOf(o) + 1}</button>`).join('') : '';
      return `<div class="cc cacts">${keep}${diff}${others}</div>`;
    }).join('')}`;
    const open = group.filter(x => x.worktree && x.st !== 'merged');
    const both = n === 2 && open.length === 2 ? `<button class="btn small cboth" data-act="cmpBoth" data-id="${esc(group[0].id)}" data-arg="${esc(group[1].id)}"${tipAttr(L('Confronta le due'), L('I file in cui le due proposte differiscono fra loro, nella vista confronto di VS Code: proposta 1 a sinistra, proposta 2 a destra.'))}>⇄ ${L('Confronta le due')}</button>` : '';
    const engs = [...new Set(group.map(x => x.engine).filter(Boolean))];
    const vs = engs.length > 1 ? `<span class="cvs">${group.map(x => esc(ENGINE_LABEL[x.engine] || '?')).join(' <i>vs</i> ')}</span>` : '';
    return `<div class="sec cmpv${wide ? ' wide' : ''}"><div class="chead"><h2 class="hx grow">${L('Tentativi a confronto · {0}', n)}</h2>${vs}${both}</div>
      <div class="cgrid" style="grid-template-columns:minmax(84px,auto) repeat(${n}, minmax(0,1fr))"><div class="cl h0"></div>${head}${body}${sums}${acts}</div>
      <div class="faint small cnote">${L('▲ in verde il valore migliore di ogni riga: meno test rossi, meno righe e file a parità di test, meno token, meno tempo. Non è un vincitore: decidi tu.')}</div></div>`;
  }

  // ---------- uno o due tentativi, quando una specifica diventa task ----------
  // st: { attempts: 1|2, engines: [id, id] }. Con un solo motore pronto, due tentativi usano quello.
  function engineChoice() {
    const S0 = (data && data.setup) || {}, E0 = S0.engines || {};
    const ready = ['claude', 'codex'].filter(k => (E0[k] || {}).ready);
    const cur = S0.engine === 'codex' ? 'codex' : 'claude';
    return { both: ready.length === 2, cur, other: cur === 'claude' ? 'codex' : 'claude' };
  }
  // I motori predefiniti di due tentativi: con tutti e due pronti, uno per motore (il confronto più utile).
  function defaultEngines() { const c = engineChoice(); return c.both ? [c.cur, c.other] : [c.cur, c.cur]; }
  function attemptsPicker(st) {
    const two = st && st.attempts === 2, c = engineChoice();
    const eng = (st && st.engines) || defaultEngines();
    const seg = `<div class="seg small attseg"><button class="${two ? '' : 'on'}" data-attempts="1"${tipAttr(L('Un tentativo'), L('Una task sola, come sempre.'))}>${L('Un tentativo')}</button><button class="${two ? 'on' : ''}" data-attempts="2"${tipAttr(L('Due a confronto'), L('La stessa richiesta in due task parallele, ognuna nel suo worktree. Alla fine le vedi fianco a fianco (test, righe, token, durata) e tieni la migliore; l\'altra si scarta.'))}>⇄ ${L('Due a confronto')}</button></div>`;
    if (!two) return `<div class="attpick">${seg}</div>`;
    const pick = i => `<div class="attrow"><span class="cnum">P${i + 1}</span>${['claude', 'codex'].map(k => `<button class="chip btnchip ${eng[i] === k ? 'on' : ''}" data-aeng="${i}:${k}">${ENGINE_LABEL[k]}</button>`).join('')}</div>`;
    const body = c.both ? `${pick(0)}${pick(1)}` : `<div class="faint small" style="margin-top:6px">${L('Tutti e due con {0}: configura anche l\'altro motore per confrontarli.', ENGINE_LABEL[c.cur])}</div>`;
    return `<div class="attpick">${seg}${body}</div>`;
  }
  // Gli argomenti per l'estensione: niente se un tentativo solo.
  function attemptsArg(st) {
    if (!st || st.attempts !== 2) return {};
    const c = engineChoice();
    return { attempts: 2, engines: c.both ? (st.engines || defaultEngines()) : [c.cur, c.cur] };
  }
  // Un clic sui controlli: aggiorna st e dice se va ridisegnato.
  function attemptsClick(T, st) {
    const at = T.closest('[data-attempts]');
    if (at) { st.attempts = Number(at.dataset.attempts) === 2 ? 2 : 1; if (st.attempts === 2 && !st.engines) st.engines = defaultEngines(); return true; }
    const ae = T.closest('[data-aeng]');
    if (ae) { const [i, k] = ae.dataset.aeng.split(':'); st.engines = (st.engines || defaultEngines()).slice(); st.engines[Number(i)] = k; return true; }
    return false;
  }
  // Le proposte della stessa richiesta una accanto all'altra negli elenchi, con la posizione nel gruppo per la staffa
  // che le unisce (alt-first, alt-mid, alt-last; '' se è da sola). L'ordine dell'elenco resta quello della prima.
  function groupAttempts(list) {
    const out = [], done = new Set();
    for (const t of list) {
      if (done.has(t.id)) continue;
      const root = t.altOf || t.id;
      const sib = list.filter(x => (x.altOf || x.id) === root).sort((a, b) => a.created - b.created);
      sib.forEach((x, i) => { done.add(x.id); out.push({ t: x, pos: sib.length < 2 ? '' : i === 0 ? 'alt-first' : i === sib.length - 1 ? 'alt-last' : 'alt-mid' }); });
    }
    return out;
  }

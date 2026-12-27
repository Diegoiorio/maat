// Pannello di Maat Studio — il dialogo «Pubblicazione su DEV / in produzione»: lo apre ogni «non impostato» e ogni ⚙
// della pubblicazione (Flusso, barra delle pubblicazioni, Unioni), e il comando «Pubblica» quando manca il comando.
// Tre strade: un comando riconosciuto dai file del progetto (lib/deploy-detect.js, un clic per usarlo), una task che lo
// fa preparare a Claude, o i campi a mano, ciascuno spiegato. Salva l'estensione (deploySave), che ricontrolla i valori.
'use strict';
  function deployDialog(env, repo) {
    const p = (repo && projects().find(x => x.repo === repo)) || proj();
    const el = document.getElementById('modal');
    if (!p || !el) return;
    env = env === 'prod' ? 'prod' : 'dev';
    const name = env === 'prod' ? L('Produzione') : 'DEV';
    const cur = (p.deploy || {})[env] || '', url = (p.deployUrl || {})[env] || '';
    const guess = ((p.deployGuess || {})[env] || []).filter(g => g.cmd !== cur);
    const intro = env === 'prod'
      ? L('Il comando che pubblica in produzione. Parte solo quando lo chiedi tu, dopo un DEV riuscito sullo stesso commit e con una conferma: mai da solo.')
      : L('Il comando che pubblica nell\'ambiente di prova (DEV). Lo lanci con un clic dopo l\'unione.');
    const found = guess.length
      ? `<div class="dsg"><div class="small"><b>${L('Trovati nei file del progetto')}</b> <span class="faint">${L('· un clic per usarlo, poi controlla e salva')}</span></div>${guess.map((g, i) => `<div class="cmdrow"><code class="mono grow">${esc(g.cmd)}</code><span class="faint small">${esc(g.why)}</span>${g.prodHint ? `<span class="tag warn"${tipAttr(L('Sembra produzione'), L('Quello che fa contiene un\'indicazione di produzione (per esempio --prod o production): per DEV, dove parte da solo dopo ogni unione, Maat Studio chiede una conferma al salvataggio.'))}>${L('sembra produzione')}</span>` : g.ambiguous ? `<span class="tag warn"${tipAttr(L('Ambiente non determinabile'), L('Il nome non dice se pubblica su DEV o in produzione: guarda che cosa fa prima di salvarlo.'))}>${L('ambiente non determinabile')}</span>` : ''}<button class="btn small" data-dsg="${i}">${L('Usa')}</button></div>`).join('')}</div>`
      : `<div class="dsg small faint">${env === 'prod' ? L('Nei file del progetto non ho trovato un comando per la produzione (script «deploy» in package.json, Makefile, script/deploy-prod.sh, Vercel, Netlify, Fly, Firebase).') : L('Nei file del progetto non ho trovato un comando per DEV (script «deploy» in package.json, Makefile, script/deploy-dev.sh, Vercel, Netlify).')}</div>`;
    const field = (id, label, value, help, ph) => `<label class="dsf"><b>${label}</b><input id="${id}" class="mono" value="${esc(value)}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false"><span class="faint small">${help}</span></label>`;
    el.innerHTML = `<div class="modal-bg"><div class="modal dsetup" role="dialog" aria-modal="true" aria-labelledby="ds-h">
      <h3 id="ds-h">${env === 'prod' ? L('Pubblicazione in produzione') : L('Pubblicazione su DEV')} <span class="faint small">· ${esc(p.name)}</span></h3>
      <div class="muted small" style="margin:6px 0 10px">${intro}</div>
      ${found}
      <div class="dsclaude small"><span class="grow">${L('Non sai che comando usare, o non c\'è ancora? Una task studia il progetto, ti chiede quello che non può sapere (server, credenziali, indirizzo) e scrive lo script; dopo l\'unione lo trovi qui sopra.')}</span><button class="btn small" data-dsclaude>${byEngine({ engine: (data && data.setup && data.setup.engine) || 'claude' }, L('Fallo preparare a Claude'))}</button></div>
      ${field('dscmd', L('Comando'), cur, esc(L('Gira nella cartella principale del progetto, sul ramo aperto lì, senza tastiera: deve fare tutto da solo. Riceve MAAT_DEPLOY_ENV ({0}) e MAAT_COMMIT (il commit pubblicato). Codice di uscita 0 = riuscito.', env)), env === 'prod' ? 'npm run deploy:prod' : 'npm run deploy:dev')}
      ${field('dsurl', L('Indirizzo (facoltativo)'), url, esc(L('Dove si vede l\'ambiente, per esempio https://dev.esempio.it. Dopo la pubblicazione Maat Studio offre «Apri {0}»; non lo usa per altro.', name)), env === 'prod' ? 'https://www.esempio.it' : 'https://dev.esempio.it')}
      <div class="dserr small c-red" id="dserr" role="alert"></div>
      <div class="end">${cur ? `<button class="btn ghost" data-modal="off">${L('Togli il comando')}</button>` : ''}<button class="btn" data-modal="no">${L('Annulla')}</button><button class="btn primary" data-modal="ok">${L('Salva')}</button></div>
    </div></div>`;
    const cmdIn = document.getElementById('dscmd'), urlIn = document.getElementById('dsurl'), err = document.getElementById('dserr');
    if (cmdIn && cmdIn.focus) cmdIn.focus();
    const close = () => { el.innerHTML = ''; el.onclick = null; el.onkeydown = null; };
    const save = (cmd, u) => { close(); act('deploySave', null, { env, cmd, url: u }, p.repo); };
    el.onkeydown = e => { if (e.key === 'Escape') close(); else if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') { e.preventDefault(); const b = el.querySelector('[data-modal="ok"]'); if (b) b.click(); } };
    el.onclick = e => {
      const g = e.target.closest('[data-dsg]');
      if (g) { const x = guess[Number(g.dataset.dsg)]; if (x && cmdIn) { cmdIn.value = x.cmd; cmdIn.focus(); } return; }
      if (e.target.closest('[data-dsclaude]')) { close(); act('deployAsk', null, { env }, p.repo); return; }
      const b = e.target.closest('[data-modal]');
      if (!b) { if (e.target.classList && e.target.classList.contains('modal-bg')) close(); return; }
      if (b.dataset.modal === 'no') return close();
      if (b.dataset.modal === 'off') return save('', '');
      const cmd = String(cmdIn ? cmdIn.value : '').trim(), u = String(urlIn ? urlIn.value : '').trim();
      if (!cmd) { if (err) err.textContent = L('Scrivi il comando, o usa uno di quelli trovati. Per toglierlo c\'è «Togli il comando».'); return; }
      if (/[\r\n]/.test(cmd)) { if (err) err.textContent = L('Il comando va su una riga: per più passi usa uno script.'); return; }
      if (u && !/^https?:\/\/\S+$/.test(u)) { if (err) err.textContent = L('L\'indirizzo deve iniziare con http:// o https://, oppure lascialo vuoto.'); return; }
      save(cmd, u);
    };
  }

  // «Quando è fatta»: fermarsi prima dell'unione, unire e fermarsi, unire e pubblicare da sola su DEV (predefinito) o
  // arrivare fino alla produzione, che parte
  // sempre e solo con il tuo clic e una conferma. Nello Studio (data-stop), nella bozza (data-dstop) e nella task
  // (data-act="setStop"). Senza il comando che serve, accanto c'è «Imposta…».
  const dstop = {};                            // la scelta per bozza, per «Passo successivo»
  function stopPicker(p, cur, attr) {
    cur = ['done', 'merge', 'dev', 'prod'].includes(cur) ? cur : 'dev';
    const d = (p && p.deploy) || {};
    const b = (k, label, tip) => `<button class="${cur === k ? 'on' : ''}" ${attr}="${k}"${tipAttr(label, tip)}>${label}</button>`;
    const need = ['dev', 'prod'].includes(cur) && !d.dev ? 'dev' : cur === 'prod' && !d.prod ? 'prod' : '';
    return `<div class="stoppick small"><span class="faint">${L('Quando è fatta:')}</span> <span class="seg small">${b('done', L('fermati prima dell\'unione'), L('Fatta, si ferma lì: l\'unione, DEV e la produzione li lanci tu.'))}${b('merge', L('unisci'), L('Con i test a posto si unisce da sola nel ramo da cui è partita, poi si ferma: DEV e produzione li lanci tu.'))}${b('dev', L('unisci e pubblica su DEV'), L('Con i test a posto si unisce da sola, poi la pubblicazione su DEV parte da sola, senza chiedere. La produzione resta a te.'))}${b('prod', L('fino alla produzione'), L('Come DEV; poi, quando DEV è riuscito, ti propongo la produzione: parte solo con il tuo clic e una conferma, mai da sola.'))}</span>${need ? ` <button class="btn small" data-act="deploySetup" data-arg="${need}"${p ? ` data-project="${esc(p.repo)}"` : ''}>${need === 'prod' ? L('Produzione non impostata · Imposta…') : L('DEV non impostato · Imposta…')}</button>` : ''}</div>`;
  }

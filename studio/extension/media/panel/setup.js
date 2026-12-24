// Pannello di Maat Studio — benvenuto, Configurazione di Claude Code e Codex, scelta del microfono.
'use strict';
  // ---------- benvenuto: i tre passi per cominciare ----------
  // ---------- Configurazione: Claude Code e Codex, ognuno con i suoi passi; ne basta uno ----------
  let setupLive = {}, setupRunning = '', setupError = '';
  const ENG_ACCOUNT = { claude: 'account claude.ai (Anthropic)', codex: 'account ChatGPT (OpenAI) · beta' };
  function engBlock(id, st) {
    const e = (st.engines || {})[id] || {};
    const live = k => setupLive[id + ':' + k] || {};
    const state = (k, done) => done === true || live(k).state === 'ok' ? 'ok' : live(k).state === 'run' ? 'run' : done === false ? 'todo' : k === 'login' && e.loginCheck === 'unknown' ? 'unk' : 'chk';
    const steps = [
      ['claude', e.label || id, e.claude, id === 'codex' ? L('L\'estensione di Codex e il suo programma.') : L('L\'estensione di Claude Code: lavora nel terminale di VS Code.'), L('La installo dalle estensioni di VS Code.')],
      ['login', e.loginTitle || L('Accesso'), e.login, id === 'claude' && e.login && e.method && e.method !== 'claude.ai' ? L('Fatto con «{0}»: per il microfono di Claude serve l\'account claude.ai.', e.method) : L('Con il tuo {0}: è l\'unica cosa che fai tu, nel browser.', L(ENG_ACCOUNT[id].replace(' · beta', ''))), L('Apro il browser e aspetto che tu finisca.')],
      ['maat', `Maat ${e.maat ? e.maatVersion : e.maatLatest || e.maatMin || ''}`, e.maat, e.maat ? L('Installato ({0}), per tutti i tuoi progetti.', e.maatVersion) : e.maatConflict ? L('Claude Code ha già un marketplace «maat» che punta a {0}: finché resta, Maat da GitHub non si installa. Va sostituito: lo faccio io se confermi, oppure con i comandi a mano qui sotto.', e.maatConflict) : e.maatVersion ? L('Hai la {0}: la aggiorno.', e.maatVersion) : L('Il metodo: piano, revisione indipendente, prova reale.'), L('Lo installo per te: nessun file del progetto cambia.')],
    ];
    const ico = { ok: '✓', run: '<span class="spin"></span>', chk: '<span class="spin"></span>', todo: '', unk: '?' };
    const UNK = L('Non riesco a leggerlo da {0}: lo verifico io quando configuri.', e.label || id);
    const cards = steps.map(([k, title, done, txt, how], i) => { const s0 = state(k, done); return `<div class="wstep w-${s0}"><div class="wico">${ico[s0] || i + 1}</div><div class="grow"><b>${esc(title)}</b><div class="small muted">${esc(s0 === 'run' && live(k).text ? live(k).text : s0 === 'unk' ? UNK : txt)}</div>${s0 === 'unk' ? `<button class="btn small" data-act="envRecheck" data-engine="${esc(id)}" style="margin-top:6px"${tipAttr(L('Ricontrolla'), L('Chiedo di nuovo lo stato dell\'accesso e ti dico cosa risulta.'))}>${L('Ricontrolla')}</button>` : ''}${s0 === 'todo' ? `<div class="small faint">${esc(how)}</div>` : ''}</div><span class="wst small">${s0 === 'ok' ? L('pronto') : s0 === 'run' ? L('in corso…') : s0 === 'todo' ? L('da fare') : s0 === 'unk' ? L('da verificare') : L('sto controllando…')}</span></div>`; }).join('');
    const inUse = st.engine === id, running = setupRunning === id;
    const anyReady = ['claude', 'codex'].some(k => ((st.engines || {})[k] || {}).ready);
    // Si può sempre scegliere un motore: se non è pronto, l'estensione lo dice e offre di configurarlo.
    const tag = inUse ? `<span class="etag on">✓ ${L('in uso')}</span>` : `<button class="btn small${e.ready ? ' primary' : ''}" data-act="setEngine" data-engine="${esc(id)}"${tipAttr(L('Usa questo motore'), e.ready ? L('Le specifiche e le task nuove partono con questo. Quelle già avviate restano con il loro.') : L('Non è ancora pronto: te lo dico e ti propongo di configurarlo.'))}>${L('Usa questo')}</button>`;
    const re = `<button class="btn small ghost" data-act="envRecheck" data-engine="${esc(id)}"${tipAttr(L('Ricontrolla'), L('Rilegge programma, accesso e Maat: serve dopo un\'installazione fatta a mano dal terminale.'))}>↻ ${L('Ricontrolla')}</button>`;
    const cta = e.ready ? `<div class="small c-green weready">✓ ${L('Pronto')}${inUse ? ` · ${L('è il motore in uso')}` : ''}</div>`
      : `<button class="btn ${!anyReady && inUse ? 'primary' : ''} wgo" data-act="setup" data-engine="${esc(id)}"${setupRunning ? ' disabled' : ''}>${running ? `<span class="spin"></span> ${L('Configuro…')}` : `✦ ${L('Configura {0} automaticamente', esc(e.label || id))}`}</button>`;
    const manual = e.ready ? '' : `<details class="small wmanual"><summary>${L('Preferisco farlo a mano')}</summary><div class="muted">${L('In un terminale, dopo aver installato {0} e fatto l\'accesso ({1}):', esc(e.label || id), id === 'codex' ? 'codex login' : 'claude auth login')}</div>${(e.install || []).map(c => `<div class="cmdrow"><code class="mono">${esc(c)}</code><button class="btn small" data-copy="${esc(c)}">${L('Copia')}</button></div>`).join('')}<div class="cmdrow">${L('Fatto?')} ${re}</div></details>`;
    return `<div class="weng ${inUse ? 'use' : ''}"><div class="wengh"${inUse ? '' : ` data-act="setEngine" data-engine="${esc(id)}" style="cursor:pointer"${tipAttr(L('Usa questo motore'), L('Clic per passare a {0}.', e.label || id))}`}><b>${esc(e.label || id)}</b><span class="small muted">${L(ENG_ACCOUNT[id])}</span><span class="grow"></span>${re}${tag}</div><div class="wsteps">${cards}</div>${cta}${manual}</div>`;
  }
  function choiceBar(st) {
    if (!st.needChoice) return '';
    return `<div class="wchoose"><div class="grow"><b>${L('Hai configurato sia Claude Code sia Codex.')}</b><div class="small muted">${L('Quale usi di default per le specifiche e le task nuove? Lo cambi quando vuoi da Configurazione.')}</div></div><button class="btn primary" data-act="setEngine" data-engine="claude">Claude Code</button><button class="btn primary" data-act="setEngine" data-engine="codex">Codex</button></div>`;
  }
  // Il microfono dei campi: quale si usa e perché, e la scelta in un clic.
  function langBlock(st) {
    const cur = st.lang === 'it' ? 'it' : 'en';
    const chips = [['en', 'English'], ['it', 'Italiano']].map(([id, lab]) => cur === id ? `<span class="etag on">✓ ${lab}</span>` : `<button class="btn small" data-act="setLanguage" data-id="${esc(id)}">${lab}</button>`).join('');
    return `<div class="weng wdict"><div class="wengh"><b>${ICON.globe} ${L('Lingua')}</b></div><div class="wdchips">${chips}</div></div>`;
  }
  function modeBlock(st) {
    const cur = st.taskMode === 'change' ? 'maat' : 'native';
    const opts = [['native', 'Claude Code', L('Claude Code com\'è, nella cartella e nel ramo della task; a fine turno il pannello dice che tocca a te. Non serve Maat.')],
      ['maat', 'Maat Assurance', L('Piano, codice e test, revisione indipendente, prova reale, registro. Serve il plugin Maat.')]];
    const chips = opts.map(([id, lab, tipx]) => cur === id ? `<span class="etag on"${tipAttr(lab, tipx)}>✓ ${lab}</span>` : `<button class="btn small" data-act="setTaskMode" data-id="${esc(id)}"${tipAttr(lab, tipx)}>${lab}</button>`).join('');
    return `<div class="weng wdict"><div class="wengh"><b>${ICON.gear} ${L('Come lavorano le nuove task')}</b></div>
      <div class="small muted">${L('La predefinita; quando crei una task puoi sceglierne un\'altra.')}</div>
      <div class="wdchips">${chips}</div></div>`;
  }
  function dictBlock(st) {
    const d = st.dictation; if (!d) return '';
    const opts = [['auto', L('Automatico'), L('Dal vivo se c\'è Chrome o Edge; altrimenti segue il motore (Claude → microfono di Claude, Codex → OpenAI), con la riserva.')],
      ['browser', L('Dal vivo'), L('Una finestrella di Chrome o Edge ascolta: il testo compare nel campo mentre parli. Gratuita.')],
      ['claude', 'Claude', L('Il microfono di Claude Code (account claude.ai). Nessun token: il testo non arriva al modello.')],
      ['openai', 'OpenAI', L('gpt-transcribe con la tua chiave API: si paga a minuto (pochi centesimi).')],
      ...(d.windows ? [['windows', 'Windows', L('La dettatura di Windows (Win+H): scrive direttamente nel campo. Gratuita.')]] : []),
      ['vscode', 'VS Code', L('La dettatura di VS Code, in un editor accanto.')]];
    const chips = opts.map(([id, lab, tipx]) => d.setting === id ? `<span class="etag on"${tipAttr(lab, tipx)}>✓ ${lab}</span>` : `<button class="btn small" data-act="setDictation" data-id="${esc(id)}"${tipAttr(lab, tipx)}>${lab}</button>`).join('');
    const key = `<button class="btn small ghost" data-act="setOpenAIKey">${d.hasKey ? L('Cambia la chiave OpenAI') : L('Imposta la chiave OpenAI')}</button>`;
    return `<div class="weng wdict"><div class="wengh"><b>${ICON.mic} ${L('Microfono nei campi')}</b><span class="small muted">${L('in uso')}: <b>${esc(d.label)}</b> · ${esc(d.why)}</span></div>
      <div class="small muted">${L('Clic sul 🎙 di un campo, parla, clic di nuovo (o Invio): il testo arriva nel campo. Esc annulla.')}</div>
      <div class="wdchips">${chips}${key}</div></div>`;
  }
  function welcomeView() {
    const st = data.setup || {};
    const ready = st.ready;
    const proj = st.project ? '' : `<div class="wstep w-todo"><div class="wico">+</div><div class="grow"><b>${L('Un progetto')}</b><div class="small muted">${L('Apri in VS Code la cartella di un repository git, o sceglila qui.')}</div></div><button class="btn small" data-act="addProject">${L('Scegli la cartella…')}</button></div>`;
    const main = ready ? `<div class="wcta"><div class="wnext">${L('Primo passo')}</div><button class="btn primary big-cta" data-act="newSpec">${L('Scrivi una specifica')} →</button><div class="small muted wnote">${L('Motore in uso: {0}. Puoi anche dettarla: clic in un campo, poi 🎙.', `<b>${esc(st.engineLabel || '')}</b>`)}</div></div>` : '';
    return `<div class="welcome">
      ${firstRunIntro(st)}
      <div class="wintro muted">${L('Basta {0} dei due per cominciare: {1} (account claude.ai) oppure {2} (account ChatGPT). Se li configuri entrambi, scegli quale usare di default; quelle già avviate restano con il loro.', `<b>${L('uno')}</b>`, '<b>Claude Code</b>', '<b>Codex</b>')}</div>
      ${choiceBar(st)}
      <div class="wengs">${engBlock('claude', st)}${engBlock('codex', st)}</div>
      ${langBlock(st)}
      ${modeBlock(st)}
      ${dictBlock(st)}
      ${proj ? `<div class="wsteps">${proj}</div>` : ''}
      ${setupError ? `<div class="info small werr">${esc(setupError)}</div>` : ''}
      ${main}
      ${ready ? '' : `<div class="wlater"><button class="btn small ghost" data-act="welcomeLater">${L('Più tardi')}</button></div>`}
    </div>`;
  }


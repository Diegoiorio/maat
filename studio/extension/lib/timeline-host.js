'use strict';
// La parte di extension.js per la cronologia e i punti di ripristino delle task: dati al pannello, «Confronta»,
// «Torna a questo punto», punti salvati all'inizio dei turni. Riceve da extension.js quello che serve (VS Code, post,
// busy…), così la logica resta qui e extension.js ha solo gli agganci.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const S = require('./studio');
const CP = require('./checkpoints');
const TL = require('./timeline');
const RP = require('./replay');
const CPH = require('./cp-hook');
const { L, LE } = require('../media/i18n');

const AFTER_SAY_MS = () => Number(process.env.MAAT_STUDIO_CP_QUIET_MS || 30000); // un messaggio dal pannello ha già il suo punto: l'aggancio del prompt subito dopo non ne fa un altro
const PROMPT_FRESH_MS = 60000; // un prompt.json più vecchio di così, visto per la prima volta, è di prima: nessun punto
// I tentativi del punto di un turno partito da solo (checkpointBefore auto) e la pausa fra l'uno e l'altro.
const AUTO_TRIES = () => Math.max(1, Math.floor(Number(process.env.MAAT_STUDIO_CP_TRIES)) || 3);
const AUTO_RETRY_MS = () => Math.max(0, Number(process.env.MAAT_STUDIO_CP_RETRY_MS || 2000));
const AUTO_LOCK_MS = 15000;

function create({ vscode, post, busy, alive, starting = () => false, out, findTask, baseScheme, UserError }) {
  const lastCp = new Map();     // task → ora dell'ultimo punto salvato da questa finestra
  const promptSeen = new Map(); // task → mtime del prompt.json già considerato
  const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
  const when = at => new Date(at).toLocaleString();
  const live = t => t && t.worktree && t.st !== 'merged' && fs.existsSync(t.worktree);

  // Un punto prima di un turno dell'agente. Esiti: { outcome: 'created' } punto nuovo, 'same' i file sono come
  // nell'ultimo punto (nessun doppione), 'skipped' non riuscito e l'utente ha scelto di procedere senza; null se la task
  // non ha una cartella viva (niente da salvare). Se non riesce lo chiede: «Riprova», «Procedi senza punto» o «Annulla»
  // (anche chiudendo la finestra): allora false, e chi chiama non avvia il turno. ask: false (il turno è già partito,
  // per esempio dall'aggancio del prompt): niente domanda, solo il registro.
  // auto: true (MAAT-03) — un turno che parte da solo (ripresa dopo il riavvio, giro di correzione dei test, richiesta
  // dell'unione automatica): nessuna finestra, si ritenta qualche volta a breve distanza (un guasto passeggero: git
  // occupato, un'altra finestra che salva un punto); se non riesce, { outcome: 'failed' } e chi chiama NON manda
  // all'agente istruzioni che cambiano il codice, ma lo dice con un avviso non modale (extension.js holdForCheckpoint).
  async function checkpointBefore(t, reason, label = '', { ask = true, lockMs, auto = false } = {}) {
    if (!live(t)) return null;
    const tries = auto ? AUTO_TRIES() : 1;
    if (auto) { ask = false; if (!lockMs && !process.env.MAAT_STUDIO_CP_LOCK_MS) lockMs = AUTO_LOCK_MS; } // ogni tentativo aspetta il lucchetto al più così, non un minuto
    for (let n = 1; ; n++) {
      try {
        const r = await CP.create(t.worktree, t.id, { reason, label: oneLine(label), ...(lockMs ? { lockMs } : {}) });
        // solo i punti nati dal pannello (avvio, ripresa, messaggio): per un po' l'aggancio del prompt che segue è lo stesso turno
        if (reason !== 'late' && reason !== 'prompt') { lastCp.set(t.id, Date.now()); lastTree.set(t.id, r.checkpoint && r.checkpoint.tree); }
        return { ...r, outcome: r.created ? 'created' : 'same' };
      } catch (e) {
        out.appendLine(L('Punto di ripristino non salvato per «{0}»: {1}', t.title, e.message));
        if (!ask && n < tries) { await new Promise(r => setTimeout(r, AUTO_RETRY_MS())); continue; }
        if (!ask) { if (reason !== 'late' && reason !== 'prompt') lastTree.delete(t.id); return { outcome: 'failed', error: e, tries: n }; }
        const B_RETRY = L('Riprova'), B_SKIP = L('Procedi senza punto'), B_CANCEL = { title: L('Annulla'), isCloseAffordance: true };
        const pick = await vscode.window.showWarningMessage(L('Non riesco a salvare il punto di ripristino di «{0}» prima del turno dell\'agente: {1}', t.title, e.message),
          { modal: true, detail: L('Senza il punto, quello che l\'agente cambia in questo turno non si potrà annullare con «Torna a questo punto». «Annulla»: il messaggio non parte.') }, B_RETRY, B_SKIP, B_CANCEL);
        const b = pick && typeof pick === 'object' ? pick.title : pick;
        if (b === B_RETRY) continue;
        if (b === B_SKIP) return { outcome: 'skipped', error: e };
        return false;
      }
    }
  }

  // I turni scritti direttamente nel terminale: l'aggancio UserPromptSubmit di Claude Code scrive .maat/studio/prompt.json
  // e salva il punto prima che Claude legga il messaggio (lib/cp-hook.js), con l'esito in .maat/studio/cp-hook.json.
  // Qui si legge quell'esito. Un punto preso da qui è sempre DOPO l'inizio del turno: si salva come «late» (la cronologia
  // lo dice e la moviola non lo usa come punto di prima), e il turno si segna senza punto di prima.
  const HOOK_WAIT_MS = 20000; // l'aggancio ha 15 s: «trying» più vecchio di così vuol dire fermato
  // Correlazione messaggio ↔ esito dell'aggancio, senza finestre di tempo per i doppioni. Il registro cp-hook.jsonl
  // (lib/cp-hook.js) ha una riga per evento, in ordine, e non si sovrascrive: due messaggi fra due controlli restano
  // due. Un invio del pannello ({ said }, scritto solo quando la riga è arrivata al terminale: il suo punto c'è già)
  // copre soltanto il primo esito dell'aggancio che lo segue, entro SAY_HOOK_MS; un messaggio scritto a mano subito
  // dopo ha un esito suo e si valuta per conto suo. Un esito fallito, fermato («trying» senza seguito) o mancante
  // (prompt.json senza esito) e non coperto si dice una volta sola anche con più finestre: { handled } sotto lucchetto.
  // Entro il tempo dell'aggancio: un invio più vecchio era in coda, l'agente ha lavorato nel frattempo e il punto del
  // pannello non è più lo stato prima di questo turno (prima 120 s).
  const SAY_HOOK_MS = HOOK_WAIT_MS;
  const LOCK_WAIT_MS = 1000; // il lucchetto del registro: lo si tiene per millisecondi, oltre è guasto o un'altra finestra ferma
  const RETRY_MAX = 5;       // tentativi del punto tardivo e ritentativi del segno nel registro, uno per giro
  const LATE_LOCK_MS = 2000; // il punto tardivo aspetta il lucchetto dei punti al più così (fino a 0.18.7 il primo 60 s)
  const INCOMPLETE_MAX_MS = 24 * 3600 * 1000; // un evento interrotto si riprende alla riapertura entro un giorno
  const OTHER_MAX_MS = 120000; // un'altra finestra che gestisce un evento: la si aspetta al più così
  const ME = require('crypto').randomBytes(6).toString('hex'); // questa finestra, nei segni { started }
  const keep = (set, k) => { set.delete(k); set.add(k); };
  const logs = new Map(); // task → { off, said, pending, hooked, handled, prompt }
  const lastTree = new Map(); // task → contenuto del punto del pannello appena salvato, per l'invio che segue (noteSent)
  // text: la riga mandata al terminale. Se ne registra solo l'impronta (lib/cp-hook.js, promptHash), la sessione se
  // nota e il contenuto del punto salvato dal pannello prima dell'invio (tree, l'impronta git del contenuto: mai il
  // testo). Non è la prova che il messaggio sia arrivato: lo prova soltanto un esito dell'aggancio con la stessa impronta.
  function noteSent(t, text) {
    if (!live(t) || (t.engine && t.engine !== 'claude')) return; // Codex non ha l'aggancio del messaggio
    const sid = CPH.sessionOf(t.sessionId), tree = lastTree.get(t.id);
    lastTree.delete(t.id); // un punto per un invio: un invio senza il suo punto non copre niente
    try { CPH.append(t.worktree, { said: true, at: Date.now(), pid: process.pid, ...(tree ? { tree } : {}), ...(text != null ? { h: CPH.promptHash(text) } : {}), ...(sid ? { sid } : {}) }); } catch (e) { out.appendLine(L('Punto di ripristino: registro non scritto per «{0}»: {1}', t.title, e.message)); }
  }
  // Un esito dell'aggancio è coperto da un invio del pannello solo se è lo STESSO messaggio: stessa impronta del testo,
  // stessa sessione (note tutte e due: una sessione mancante non prova niente), inviato prima e da non più di
  // SAY_HOOK_MS. Prima bastava l'ordine: un invio rimasto nel campo (mai inviato, o cancellato) copriva il messaggio
  // diverso scritto poi a mano, e il suo fallimento spariva. Ogni esito chiude gli invii che lo precedono: quello
  // accoppiato si consuma (due messaggi uguali: uno per esito), quelli prima o non accoppiati non sono arrivati prima
  // di questo messaggio e non coprono un turno dopo. Nel dubbio non si copre: meglio un avviso in più che un
  // fallimento nascosto. Torna il contenuto del punto del pannello ('' se nessun invio corrisponde): vale solo se è
  // uguale al contenuto che l'aggancio ha visto PRIMA del turno (tree nel registro, lib/cp-hook.js), perché un
  // messaggio in coda parte quando l'agente ha già lavorato, e quel lavoro (strumenti riusciti o no, processi in
  // background, modifiche a mano) il punto del pannello non lo contiene. Senza quella prova (aggancio fermato prima di
  // calcolarlo, aggancio che non risponde, versione di prima) non si copre: lo stato visto adesso, dopo l'inizio del
  // turno, non prova lo stato di prima (A → B → A). Fino a 0.18.6 si guardava la cartella al momento del controllo.
  function cover(st, at, h, sid) {
    const before = st.said.filter(s => s.at <= at);
    const i = h && sid ? before.findIndex(s => at - s.at <= SAY_HOOK_MS && s.h === h && s.sid === sid && s.tree) : -1;
    const tree = i < 0 ? '' : before[i].tree;
    st.said = st.said.filter(s => s.at > at).concat(before.slice(i < 0 ? before.length : i + 1));
    return tree;
  }
  const proven = (covered, tree) => !!(covered && tree && tree === covered);
  // Righe intere da off; whole: anche l'ultima senza a capo (il file .old non cresce più).
  function readFrom(f, off, size, whole = false) {
    const fd = fs.openSync(f, 'r');
    try {
      const buf = Buffer.alloc(Math.max(0, size - off));
      fs.readSync(fd, buf, 0, buf.length, off);
      const end = whole ? buf.length : buf.lastIndexOf(10); // solo righe intere: l'ultima può essere a metà
      if (end < 0) return { lines: [], used: 0 };
      return { lines: buf.subarray(0, end).toString('utf8').split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(x => x && typeof x === 'object'), used: whole ? buf.length : end + 1 };
    } finally { fs.closeSync(fd); }
  }
  // Il registro ruota (lib/cp-hook.js: oltre LOG_MAX passa a .old e ricomincia). Il file che si stava leggendo si
  // riconosce dall'identità (ino) e dalla dimensione: se è diventato .old, prima si legge il suo resto da off, poi il file
  // nuovo da 0. Prima si ripartiva da 0 nel nuovo e le righe del vecchio non ancora lette (un fallimento) si perdevano;
  // e un file nuovo già più lungo di off si leggeva da metà. Limite: due rotazioni fra due letture (oltre 256 KB di
  // righe) perdono il primo .old.
  function readNew(t, st) {
    const f = CPH.logFile(t.worktree);
    try { S.guardMeta(f); } catch { return []; }
    let s; try { s = fs.statSync(f); } catch { return null; } // null: nessun registro (aggancio di prima)
    const ino = s.ino || 0, out = [];
    if (size0(st) && ((st.ino && ino && ino !== st.ino) || s.size < st.off)) {
      try {
        S.guardMeta(`${f}.old`);
        const o = fs.statSync(`${f}.old`);
        if ((!st.ino || !o.ino || o.ino === st.ino) && o.size > st.off) out.push(...readFrom(`${f}.old`, st.off, o.size, true).lines);
      } catch { /* niente .old: ricominciato da capo */ }
      st.off = 0;
    }
    st.ino = ino;
    if (s.size > st.off) { const r = readFrom(f, st.off, s.size); st.off += r.used; out.push(...r.lines); }
    return out;
  }
  const size0 = st => st.off > 0;
  // Due segni nel registro, sotto lucchetto (il lucchetto che ruota il registro: lib/cp-hook.js). { started } quando una
  // finestra comincia a gestire l'evento, { handled } solo quando ha finito: avviso dato e punto tardivo salvato, o detto
  // che non si salva. Fino a 0.18.7 { handled } si scriveva per primo: un'estensione interrotta prima dell'avviso o del
  // punto tardivo lasciava l'evento chiuso e perso. Ora un evento con { started } e senza { handled } è incompleto: alla
  // riapertura si riprende (promptCheckpoints, incomplete), anche dopo il minuto in cui si riavvisano solo le cose
  // fresche. Il segno può essere anche nel registro ruotato.
  const seenIn = (t, mark, key) => { const f = CPH.logFile(t.worktree); const has = g => { try { S.guardMeta(g); return fs.readFileSync(g, 'utf8').includes(`"${mark}":${JSON.stringify(key)}`); } catch { return false; } }; return has(f) || has(`${f}.old`); };
  // false se l'evento è già chiuso (da un'altra finestra, o da questa prima di un riavvio); un errore si rilancia
  function mark(t, key, kind, waitMs) {
    const f = CPH.logFile(t.worktree);
    return S.withFileLock(`${f}.lock`, () => {
      if (seenIn(t, 'handled', key)) return false;
      CPH.append(t.worktree, { [kind]: key, at: Date.now(), pid: process.pid, w: ME }, { rotate: false }); // il lucchetto è già nostro
      return true;
    }, { waitMs });
  }
  // Un'altra finestra viva ha appena cominciato a gestire l'evento ({ started } suo da meno di OTHER_MAX_MS, processo
  // vivo): questa aspetta invece di avvisare di nuovo, e lo riprende lei se quella non lo chiude (processo morto o tempo
  // scaduto). Fino a 0.18.7 il segno unico evitava il doppione; con { started } senza questo controllo due finestre
  // avvisavano quasi sempre tutte e due.
  const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); } };
  function busyElsewhere(t, key) {
    const f = CPH.logFile(t.worktree), now = Date.now(), tag = `"started":${JSON.stringify(key)}`;
    let rows = []; try { S.guardMeta(f); rows = fs.readFileSync(f, 'utf8').split('\n').filter(l => l.includes(tag)); } catch { return false; }
    return rows.some(l => { try { const r = JSON.parse(l); return r.w !== ME && now - (Number(r.at) || 0) < OTHER_MAX_MS && Number.isInteger(r.pid) && pidAlive(r.pid); } catch { return false; } });
  }
  // Un turno senza punto di prima: avviso, cronologia, punto «late». Le fasi: ricevuto (la riga letta), in elaborazione
  // (handled in memoria: questa finestra non lo ripete; { started } nel registro), avvisato, punto tardivo salvato o
  // fallito dopo RETRY_MAX tentativi (detto con un avviso), chiuso ({ handled }). Un lucchetto occupato o un registro non
  // scrivibile non fermano l'avviso: meglio un doppione in un'altra finestra che un fallimento taciuto. Ogni attesa di
  // lucchetto è breve (quello del registro è sincrono: al più LOCK_WAIT_MS per evento).
  async function report(p, t, st, key, why, label, { takeover = false } = {}) {
    st.handled.add(key);
    if (!takeover && busyElsewhere(t, key)) { st.waiting.set(key, { why, label, since: Date.now() }); return; }
    let fresh = true;
    try { fresh = mark(t, key, 'started', LOCK_WAIT_MS); } catch (e) {
      out.appendLine(L('Punto di ripristino: registro non scritto per «{0}»: {1}. Avviso lo stesso e riprovo a segnarlo.', t.title, e.message));
    }
    if (!fresh) return;
    out.appendLine(L('Nessun punto di ripristino prima del messaggio a «{0}»: {1}', t.title, why));
    await S.logEvent(p.repo, { type: 'checkpoint', task: t.id, title: t.title, ...LE('Nessun punto prima del messaggio: {0}. Ne salvo uno ora, già dopo l\'inizio del turno.', why) }).catch(() => {});
    post({ type: 'toast', text: L('«{0}»: il punto di ripristino prima del tuo messaggio non si è salvato ({1}). Quello di adesso può contenere già modifiche dell\'agente.', t.title, why), ms: 9000 });
    await late(p, t, st, key, label, 0);
  }
  // Il punto tardivo, con un'attesa breve del lucchetto dei punti: gira dentro l'aggiornamento del pannello. Riuscito o
  // fallito per l'ultima volta, l'evento si chiude; fallito prima, si riprova al giro dopo.
  async function late(p, t, st, key, label, tries) {
    const r = await checkpointBefore(t, 'late', label, { ask: false, lockMs: LATE_LOCK_MS });
    if (r && r.outcome === 'failed') {
      if (tries + 1 < RETRY_MAX) { st.lates.set(key, { label, tries: tries + 1 }); return; }
      st.lates.delete(key);
      out.appendLine(L('Punto di ripristino tardivo non salvato per «{0}» dopo {1} tentativi.', t.title, RETRY_MAX));
      await S.logEvent(p.repo, { type: 'checkpoint', task: t.id, title: t.title, ...LE('Punto di ripristino tardivo non salvato per «{0}» dopo {1} tentativi.', t.title, RETRY_MAX) }).catch(() => {});
      post({ type: 'toast', text: L('Punto di ripristino tardivo non salvato per «{0}» dopo {1} tentativi.', t.title, RETRY_MAX), ms: 9000 });
    } else st.lates.delete(key);
    finish(t, st, key, 0);
  }
  function finish(t, st, key, n) {
    try { mark(t, key, 'handled', n ? 0 : LOCK_WAIT_MS); st.unsaved.delete(key); } catch (e) {
      if (n + 1 <= RETRY_MAX) st.unsaved.set(key, n + 1); else st.unsaved.delete(key);
      if (!n || n + 1 > RETRY_MAX) out.appendLine(L('Punto di ripristino: registro non scritto per «{0}»: {1}', t.title, e.message)); // il primo errore e la resa
    }
  }
  // I ritentativi in sospeso, a ogni giro: il segno nel registro e il punto tardivo.
  async function retries(p, t, st) {
    for (const [key, n] of [...st.unsaved]) finish(t, st, key, n);
    for (const [key, x] of [...st.lates]) await late(p, t, st, key, x.label, x.tries);
    for (const [key, w] of [...st.waiting]) {
      if (seenIn(t, 'handled', key)) { st.waiting.delete(key); continue; } // l'altra finestra l'ha chiuso
      if (busyElsewhere(t, key) && Date.now() - w.since < OTHER_MAX_MS) continue;
      st.waiting.delete(key);
      await report(p, t, st, key, w.why, w.label, { takeover: true });
    }
  }
  const promptJson = t => { try { const j = JSON.parse(fs.readFileSync(path.join(t.worktree, '.maat', 'studio', 'prompt.json'), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  async function promptCheckpoints(p) {
    for (const t of p.tasks || []) {
      if (!live(t)) continue;
      let st = logs.get(t.id);
      const first = !st;
      if (!st) { st = { off: 0, ino: 0, said: [], pending: new Map(), hooked: [], handled: new Set(), done: new Set(), prompt: undefined, unsaved: new Map(), lates: new Map(), incomplete: new Set(), waiting: new Map() }; logs.set(t.id, st); }
      const lines = readNew(t, st);
      if (lines === null) { logs.delete(t.id); await legacyPrompt(p, t); continue; }
      await retries(p, t, st);
      const now = Date.now();
      // La prima lettura (VS Code appena aperto) ripercorre il registro per la sequenza, ma non riavvisa per cose vecchie;
      // un evento cominciato e non chiuso ({ started } senza { handled }: estensione interrotta) sì, fino a un giorno.
      if (first) {
        const closed = new Set(lines.filter(r => r.handled).map(r => String(r.handled)));
        for (const r of lines) if (r.started && !closed.has(String(r.started)) && now - (Number(r.at) || 0) < INCOMPLETE_MAX_MS) st.incomplete.add(String(r.started));
      }
      const stale = (at, key) => first && now - (at || 0) > PROMPT_FRESH_MS && !st.incomplete.has(key);
      for (const r of lines) {
        if (r.said) { st.said.push({ at: Number(r.at) || 0, h: typeof r.h === 'string' ? r.h : '', sid: typeof r.sid === 'string' ? r.sid : '', tree: typeof r.tree === 'string' ? r.tree : '' }); continue; }
        if (r.handled) { st.handled.add(String(r.handled)); continue; }
        if (typeof r.id !== 'string') continue;
        if (typeof r.prompt === 'number') st.hooked.push(r.prompt);
        // un esito che arriva dopo che quel messaggio è già stato chiuso (tempo scaduto, già valutato): non è un evento
        // nuovo e non prende la copertura di un altro messaggio (prima consumava l'invio del pannello che seguiva)
        if (st.done.has(r.id)) { if (r.state && r.state !== 'trying') out.appendLine(L('Esito in ritardo dell\'aggancio del punto per «{0}»: {1}', t.title, r.state)); continue; }
        let e = st.pending.get(r.id);
        if (!e) { e = { covered: cover(st, Number(r.at) || 0, typeof r.h === 'string' ? r.h : '', typeof r.sid === 'string' ? r.sid : ''), at: Number(r.at) || 0, old: stale(r.at, r.id), label: '' }; st.pending.set(r.id, e); }
        if (r.label) e.label = String(r.label);
        if (r.state === 'trying') continue;
        st.pending.delete(r.id); keep(st.done, r.id);
        if (r.state !== 'failed') continue;
        // la prova è solo il contenuto preso dall'aggancio AL MOMENTO del fallimento, nella riga «failed» stessa: mai una
        // riga «trying» di prima (0.18.7), che non sa cosa è cambiato dopo
        if (proven(e.covered, r.proof === 'fail' && typeof r.tree === 'string' ? r.tree : '')) { out.appendLine(L('Aggancio del punto non riuscito per «{0}», ma il messaggio veniva dal pannello: il punto l\'ha già salvato il pannello, o hai scelto tu di procedere senza: {1}', t.title, r.error || '')); continue; }
        if (!e.old && !st.handled.has(r.id)) await report(p, t, st, r.id, String(r.error || ''), e.label);
      }
      // fermato: «trying» senza seguito oltre il tempo dell'aggancio
      for (const [id, e] of [...st.pending]) {
        if (now - e.at <= HOOK_WAIT_MS) continue;
        st.pending.delete(id); keep(st.done, id);
        if (!e.old && !st.handled.has(id)) await report(p, t, st, id, L('tempo scaduto'), e.label); // nessun esito: nessuna prova
      }
      // nessun esito: prompt.json è cambiato ma l'aggancio non è arrivato a lib/cp-hook.js (programma che non parte)
      let m = null; try { m = fs.statSync(path.join(t.worktree, '.maat', 'studio', 'prompt.json')).mtimeMs; } catch { /* nessun messaggio */ }
      if (m !== null && m !== st.prompt) {
        if (st.prompt === undefined && now - m > PROMPT_FRESH_MS && !st.incomplete.has(`p:${Math.round(m)}`)) st.prompt = m; // di prima
        else if (st.hooked.some(x => Math.abs(x - m) < 1)) st.prompt = m; // l'aggancio ne ha dato notizia
        else if (now - m > HOOK_WAIT_MS) {
          st.prompt = m;
          const key = `p:${Math.round(m)}`;
          const pj = promptJson(t);
          // consuma l'invio comunque; senza esito dell'aggancio non c'è la prova dello stato prima del turno: si avvisa
          cover(st, m, pj.prompt != null ? CPH.promptHash(pj.prompt) : '', CPH.sessionOf(pj.session_id));
          if (!st.handled.has(key)) await report(p, t, st, key, L('l\'aggancio non ha risposto'), String(pj.prompt || ''));
        }
      }
      if (st.hooked.length > 50) st.hooked = st.hooked.slice(-50);
      for (const s of [st.handled, st.done]) while (s.size > 500) s.delete(s.values().next().value); // memoria limitata
    }
  }

  // Agganci di una versione di prima (nessun registro cp-hook.jsonl): l'esito è solo in cp-hook.json, l'ultimo.
  async function legacyPrompt(p, t) {
    const f = path.join(t.worktree, '.maat', 'studio', 'prompt.json');
    let st; try { st = fs.statSync(f); } catch { return; }
    const was = promptSeen.get(t.id);
    if (was === st.mtimeMs || (was === undefined && Date.now() - st.mtimeMs > PROMPT_FRESH_MS)) { promptSeen.set(t.id, st.mtimeMs); return; }
    if (Date.now() - (lastCp.get(t.id) || 0) < AFTER_SAY_MS()) { promptSeen.set(t.id, st.mtimeMs); return; } // messaggio dal pannello: ha già il suo punto
    let hook = null; try { hook = JSON.parse(fs.readFileSync(path.join(t.worktree, '.maat', 'studio', 'cp-hook.json'), 'utf8')); } catch { /* aggancio di una versione di prima, o nessuno */ }
    const mine = hook && Math.abs((hook.prompt || 0) - st.mtimeMs) < 1;
    if (mine && (hook.state === 'created' || hook.state === 'same')) { promptSeen.set(t.id, st.mtimeMs); return; }
    // l'aggancio sta ancora salvando: si guarda al giro dopo
    if (mine && hook.state === 'trying' && Date.now() - (hook.at || 0) < HOOK_WAIT_MS) return;
    // messaggio appena scritto e l'aggancio non ha ancora detto niente (sta partendo): si aspetta, non è un fallimento
    if (!mine && Date.now() - st.mtimeMs < HOOK_WAIT_MS) return;
    // nessun esito dell'aggancio (versione di prima): il suo punto c'è se è nato con il messaggio
    // Solo un punto dell'aggancio («prompt») nato entro il suo tempo: uno nato dopo, o per altro motivo, contiene già le
    // modifiche dell'agente e non prova lo stato di prima.
    if (!hook) { const cp0 = (await CP.list(t.worktree, t.id).catch(() => []))[0]; if (cp0 && cp0.reason === 'prompt' && cp0.at >= st.mtimeMs - 2000 && cp0.at <= st.mtimeMs + HOOK_WAIT_MS) { promptSeen.set(t.id, st.mtimeMs); return; } }
    promptSeen.set(t.id, st.mtimeMs);
    let label = ''; try { label = String(JSON.parse(fs.readFileSync(f, 'utf8')).prompt || ''); } catch { /* formato diverso: senza etichetta */ }
    const why = mine ? (hook.state === 'failed' ? hook.error || '' : L('tempo scaduto')) : L('l\'aggancio non ha risposto');
    out.appendLine(L('Nessun punto di ripristino prima del messaggio a «{0}»: {1}', t.title, why));
    await S.logEvent(p.repo, { type: 'checkpoint', task: t.id, title: t.title, ...LE('Nessun punto prima del messaggio: {0}. Ne salvo uno ora, già dopo l\'inizio del turno.', why) }).catch(() => {});
    post({ type: 'toast', text: L('«{0}»: il punto di ripristino prima del tuo messaggio non si è salvato ({1}). Quello di adesso può contenere già modifiche dell\'agente.', t.title, why), ms: 9000 });
    await checkpointBefore(t, 'late', label, { ask: false });
  }

  // I dati della scheda Cronologia: i turni dal trascritto e i punti di ripristino con i file diversi da adesso.
  async function postTimeline(p, t) {
    let tl = null, cps = [];
    // il trascritto resta anche quando la cartella della task non c'è più (task unita): la cronologia si legge lo stesso
    try { tl = t.worktree ? TL.forTask(t) : null; } catch (e) { out.appendLine(L('Cronologia di «{0}»: {1}', t.title, e.message)); }
    try { cps = t.worktree && fs.existsSync(t.worktree) ? await CP.listWithChanges(t.worktree, t.id) : []; } catch (e) { out.appendLine(L('Cronologia di «{0}»: {1}', t.title, e.message)); }
    // la moviola: per ogni turno il punto di ripristino di prima (lib/replay.js)
    const rp = tl ? RP.steps(tl.turns, cps, { events: t.events, engine: tl.engine, live: live(t), max: CP.MAX }) : [];
    post({ type: 'timeline', project: p.repo, id: t.id, data: { tl, cps, rp, max: CP.MAX, at: Date.now() } });
  }

  // Apre un file del worktree (dalla cronologia). Solo dentro il worktree.
  async function openFile(t, file) {
    if (!t.worktree || typeof file !== 'string' || !file) return;
    const abs = path.resolve(t.worktree, file);
    // dentro il worktree anche dopo i collegamenti simbolici: un link dell'agente verso ~/.ssh non si apre
    const inside = (root, p) => { const r = path.relative(root, p); return !!r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
    if (!inside(t.worktree, abs)) return;
    if (!fs.existsSync(abs)) { post({ type: 'toast', text: L('{0} non c\'è più nella cartella della task.', file) }); return; }
    try { if (!inside(fs.realpathSync(t.worktree), fs.realpathSync(abs))) { post({ type: 'toast', text: L('{0} porta fuori dalla cartella della task: non lo apro.', file) }); return; } } catch { return; }
    await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: true });
  }

  async function save(p, t) {
    if (!live(t)) throw new UserError(L('Questa task non ha più una cartella di lavoro: niente da salvare.'));
    const r = await CP.create(t.worktree, t.id, { reason: 'manual', label: L('Salvato a mano') });
    lastCp.set(t.id, Date.now());
    post({ type: 'toast', text: r.created ? L('Punto di ripristino salvato') : L('Niente di nuovo da salvare: i file sono come nell\'ultimo punto') });
    return postTimeline(p, t);
  }

  async function point(t, n) {
    const cp = (await CP.list(t.worktree, t.id)).find(c => c.n === n);
    if (!cp) throw new UserError(L('Il punto di ripristino non esiste più.'));
    return cp;
  }

  // «Confronta»: i file diversi fra il punto e adesso; uno scelto si apre nella vista confronto (punto ↔ adesso).
  async function compare(t, n) {
    if (!t.worktree || !fs.existsSync(t.worktree)) throw new UserError(L('La cartella della task non c\'è più.'));
    const cp = await point(t, n);
    const ch = await G.treeChanges(t.worktree, cp.tree, await G.contentTree(t.worktree));
    if (!ch.length) { post({ type: 'toast', text: L('Nessuna differenza: i file sono come in quel punto') }); return; }
    const what = { A: L('aggiunto dopo'), D: L('tolto dopo'), M: L('modificato dopo'), T: L('modificato dopo') };
    const items = ch.map(c => ({ label: c.file, description: what[c.status[0]] || '', c }));
    const pick = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: L('«{0}»: file diversi dal punto delle {1}', t.title, when(cp.at)) });
    if (!pick) return;
    const c = pick.c;
    // la versione del punto: il fornitore del ramo principale con il commit del punto (senza genitori, quindi senza
    // base comune con HEAD: legge proprio da quel commit)
    const left = vscode.Uri.from({ scheme: baseScheme, path: '/' + c.file, query: JSON.stringify({ wt: t.worktree, base: cp.commit }) });
    if (c.status === 'D') return vscode.commands.executeCommand('vscode.open', left);
    return vscode.commands.executeCommand('vscode.diff', left, vscode.Uri.file(path.join(t.worktree, c.file)), L('{0} · punto delle {1} ↔ adesso', c.file, when(cp.at)));
  }

  // «Torna a questo punto»: conferma, punto dello stato attuale, poi i file del punto.
  async function restore(p, t, n) {
    if (!t.worktree || t.st === 'merged') throw new UserError(L('«{0}» è già unita: i punti di ripristino valgono solo per le task in corso.', t.title));
    // anche mentre si avvia o si riprende in questa finestra (il terminale non c'è ancora)
    const working = () => { const cur = findTask(p.repo, t.id).t || t; return starting(t.id) ? L('«{0}» sta lavorando adesso: aspetta che finisca il turno (o fermalo), poi riprova.', t.title) : CP.agentWorking(cur, !!alive(t.id)); };
    let why = working(); if (why) throw new UserError(why);
    const cp = (await CP.listWithChanges(t.worktree, t.id)).find(c => c.n === n);
    if (!cp) throw new UserError(L('Il punto di ripristino non esiste più.'));
    if (cp.current) { post({ type: 'toast', text: L('Nessuna differenza: i file sono come in quel punto') }); return; }
    const ok = await vscode.window.showWarningMessage(L('Riportare i file di «{0}» al punto delle {1}?', t.title, when(cp.at)), { modal: true, detail: L('Cambiano {0} file. Prima salvo un punto con lo stato attuale: per annullare basta tornare a quello. Il ramo e i commit restano come sono; i file ignorati e .maat non si toccano.', cp.changes.length) }, L('Torna a questo punto'));
    if (!ok) return;
    why = working(); if (why) throw new UserError(why); // nel frattempo l'agente può essere ripartito
    // l'evento dentro busy: il pannello lo vede con il ridisegno che segue
    const r = await busy(L('Torno al punto…'), async () => {
      const x = await CP.restore(p.repo, t.id, n);
      await S.logEvent(p.repo, { type: 'restored', task: t.id, title: t.title, ...LE('Tornata al punto delle {0} ({1} file)', when(cp.at), x.changes.length) });
      return x;
    });
    lastCp.set(t.id, Date.now());
    const skipped = r.skipped.length ? ' ' + L('Non toccati (oggi ignorati, o cartelle come i repository annidati): {0}.', r.skipped.slice(0, 5).join(', ')) : '';
    post({ type: 'toast', text: L('File riportati al punto delle {0}. Per annullare torna al punto «Prima del ritorno».', when(cp.at)) + skipped, ms: 8000 });
    return postTimeline(p, findTask(p.repo, t.id).t || t);
  }

  return { checkpointBefore, promptCheckpoints, noteSent, postTimeline, openFile, save, compare, restore };
}

module.exports = { create };

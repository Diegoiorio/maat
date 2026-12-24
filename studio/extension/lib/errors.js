'use strict';
// Errori che dicono cosa fare. Per gli errori più comuni (git assente o vecchio, motore assente o senza accesso, cartella
// della task sparita, ramo sparito, cartella principale con modifiche, lucchetto occupato, conflitto d'unione, test non
// configurati o da rifare, terminale chiuso, accesso a GitHub) dà un codice, la causa in una riga e le azioni che lo
// sistemano con un clic. Il testo dell'errore non cambia (i messaggi restano quelli di sempre): si aggiungono la causa,
// dove il messaggio non la dice già, e i pulsanti.
// Riconosce l'errore dal codice (e.fixCode), dal codice di sistema (ENOENT di git, claude, codex) o dal testo, nella lingua
// in uso e in italiano (i modelli dei messaggi di lib/ ed extension.js, gli stessi di L). Niente vscode qui: le azioni
// sono identificatori che extension.js esegue (runFix) e che il pannello mostra come pulsanti (data-fix).
const { L } = require('../media/i18n');

// Etichette dei pulsanti, una per azione. Le funzioni: la lingua si decide quando si mostra.
const ACTION_LABEL = {
  setup: () => L('Configura automaticamente'),
  recheck: () => L('Ricontrolla'),
  installGit: () => L('Scarica git'),
  openSettings: () => L('Apri le impostazioni'),
  openFolder: () => L('Apri la cartella'),
  addProject: () => L('Aggiungi progetto'),
  projectTerminal: () => L('Apri un terminale nel progetto'),
  showTerminal: () => L('Mostra il terminale'),
  showOutput: () => L('Mostra i dettagli'),
  rerunTests: () => L('Rifai i test'),
  retry: () => L('Riprova'),
  refresh: () => L('Aggiorna il pannello'),
  openScm: () => L('Apri Controllo del codice sorgente'),
  askResolve: () => L('Chiedi a Claude di risolvere'),
  setTestCommand: () => L('Scegli il comando dei test…'),
  detectTests: () => L('Riconosci e verifica il comando dei test'),
  ghLogin: () => L('Accedi a GitHub con gh'),
};

// Un modello di messaggio («… {0} …») diventa un'espressione regolare: le parti variabili valgono qualunque testo.
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const holes = s => esc(String(s)).replace(/\\\{\d+\\\}/g, '[\\s\\S]*?');
// Il modello nella lingua in uso e in italiano (per un messaggio nato prima di un cambio di lingua).
const tpl = (...its) => () => new RegExp(its.map(it => {
  const a = holes(it.includes('\u0004') ? it.slice(it.indexOf('\u0004') + 1) : it), b = holes(L(it));
  return a === b ? a : `${a}|${b}`;
}).join('|'));

// Dal più specifico al più generico: vince il primo che corrisponde.
const KINDS = [
  { code: 'git-missing', sys: /^git$/, re: () => /spawn git ENOENT|git: (command )?not found|'git' is not recognized|git non risponde|git is not responding/i,
    cause: () => L('git non è installato o VS Code non lo trova: senza git non ci sono rami, worktree né unioni.'), actions: ['installGit', 'recheck'] },
  { code: 'git-old', re: () => /unknown option [`'"]?write-tree|usage: git merge-tree|git \S+ è vecchio|git \S+ is old/i,
    cause: () => L('La versione di git è troppo vecchia per questa operazione: aggiornala (serve almeno la 2.38).'), actions: ['installGit', 'recheck'] },
  { code: 'engine-missing', sys: /^(claude|codex)(\.exe|\.cmd)?$/i,
    re: () => new RegExp(`spawn (claude|codex)\\S* ENOENT|${tpl('Non trovo {0}', '{0} non è ancora configurato: non posso usarlo.', '{0} è nata con {1}, che ora non è pronto (manca il programma o l\'accesso).')().source}`),
    cause: () => L('Il motore (Claude Code o Codex) non è installato o non è nel percorso indicato nelle impostazioni.'), actions: ['setup', 'openSettings'], setting: 'maatStudio.claudePath' },
  { code: 'not-signed-in', re: () => new RegExp(`not logged in|please run /login|invalid api key|authentication_error|oauth token has expired|${tpl('{0} non ha un accesso')().source}`, 'i'),
    cause: () => L('Il motore non ha un accesso valido: va fatto (o rifatto) l\'accesso, nel browser.'), actions: ['setup', 'recheck'] },
  { code: 'terminal-closed', re: tpl('Il terminale di Claude è chiuso: riprendi la task, poi rispondi.', 'Il terminale di Claude è chiuso: riprendi la task, poi riprova.'),
    actions: ['showTerminal'] },
  { code: 'task-folder-missing', re: () => new RegExp(`is not a working tree|${tpl('La cartella della task non c\'è più.', 'Questa task non ha più una cartella di lavoro: niente da salvare.', 'La task non ha più il suo worktree: non c\'è un agente a cui mandare i commenti.', 'La task non ha ancora un worktree.', 'Una delle due proposte non ha più la sua cartella: non si possono confrontare.')().source}`),
    cause: () => L('La cartella di lavoro della task è stata spostata o cancellata fuori da Maat Studio.'), actions: ['refresh', 'openFolder'] },
  { code: 'project-folder-missing', re: tpl('La cartella del progetto non c\'è più: {0}'),
    cause: () => L('La cartella del progetto è stata spostata, rinominata o cancellata fuori da Maat Studio: se l\'hai spostata, togli il progetto dall\'elenco e aggiungilo dalla nuova posizione.'), actions: ['refresh', 'addProject'] },
  { code: 'task-gone', re: tpl('La task non esiste più', 'La bozza non esiste più', 'La task di partenza non esiste più', 'Progetto non trovato'),
    cause: () => L('Il pannello mostrava uno stato vecchio: aggiornalo.'), actions: ['refresh'] },
  { code: 'branch-gone', re: () => /not a valid (object name|ref|branch name)|unknown revision|invalid reference|couldn't find remote ref|did not match any file\(s\) known to git|no such ref/i,
    cause: () => L('Il ramo non c\'è più (cancellato o rinominato fuori da Maat Studio).'), actions: ['refresh', 'showOutput'] },
  { code: 'git-halfway', re: () => new RegExp(`You have not concluded your merge|MERGE_HEAD exists|rebase in progress|cherry-pick is already in progress|${tpl('Nella cartella principale c\'è un\'operazione di git a metà ({0}): finiscila o annullala, poi riprova.')().source}`, 'i'),
    actions: ['openScm', 'projectTerminal', 'retry'] },
  { code: 'main-dirty', re: () => new RegExp(`would be overwritten by (merge|checkout)|Your local changes to the following files|${tpl('La cartella principale ha modifiche non salvate in un commit.', 'La cartella principale ha modifiche non salvate in un commit: salvale o mettile da parte, poi riprova.')().source}`, 'i'),
    cause: () => L('Salva in un commit (o metti da parte) le modifiche della cartella principale, poi riprova.'), actions: ['openScm', 'retry'] },
  { code: 'main-wrong-branch', re: tpl('La cartella principale è sul ramo «{0}», non su «{1}».', 'La cartella principale è sul ramo «{0}», ma «{1}» è stata unita in «{2}»: passa a «{2}» e riprova.'),
    actions: ['openScm', 'retry'] },
  { code: 'lock-busy', re: () => new RegExp(`index\\.lock|Unable to create '[^']*\\.lock'|${tpl('Sono in corso i test di «{0}»: aspetta che finiscano, poi riprova.', 'Un\'unione o un annullamento è già in corso in questa finestra: aspetta che finisca, poi riprova.', 'Un\'altra finestra di VS Code sta unendo una task o annullando un\'unione in questo progetto: riprova tra poco.', 'Questa task è già in fase di unione o rimozione in questa finestra: aspetta che finisca.', 'Un\'altra finestra di VS Code sta unendo o togliendo questa task: riprova tra poco.')().source}`),
    cause: () => L('Un\'altra operazione sullo stesso progetto è in corso: quando finisce, riprova.'), actions: ['retry'] },
  { code: 'merge-conflict', re: () => new RegExp(`CONFLICT \\(|Automatic merge failed|${tpl('Conflitto in {0}.', 'Prova insieme: unendo «{0}» dopo le altre c\'è un conflitto in {1}.')().source}`),
    cause: () => L('Le stesse righe sono cambiate sia nella task sia nel ramo principale: vanno messe d\'accordo prima di unire.'), actions: ['askResolve', 'openScm'] },
  { code: 'tests-stale', re: tpl('Non unisco «{0}»: dopo gli ultimi test il codice o le suite sono cambiati, quell\'esito non vale più. Rifai i test.', 'Durante i test il codice di «{0}» è cambiato: rieseguili prima di unire.', 'Non unisco: dopo la prova insieme sono cambiati il codice, il ramo o le suite. Rifai la prova insieme.'),
    actions: ['rerunTests'] },
  { code: 'tests-missing', re: () => new RegExp(`missing script:? "?test|no test specified|no tests ran|${tpl('Nessun comando per i test')().source}`, 'i'),
    cause: () => L('Il progetto non ha un comando per i test, o quello scelto non esiste.'), actions: ['detectTests', 'setTestCommand'] },
  { code: 'gh-auth', re: () => new RegExp(`Bad credentials|requires authentication|gh auth login|${tpl('Limite di richieste a GitHub raggiunto: riprova più tardi, oppure autentica la CLI gh.', 'GitHub ha negato l\'accesso alle Issue di {0}/{1}.')().source}`, 'i'),
    cause: () => L('GitHub non ha un accesso valido da questo computer: accedi con la CLI gh (gh auth login).'), actions: ['ghLogin', 'retry'] },
];
const CODES = KINDS.map(k => k.code);

// Il programma che non si avvia (ENOENT di spawn): il nome, senza cartella.
function sysProgram(e) {
  if (!e || e.code !== 'ENOENT') return '';
  const p = String(e.path || e.spawnfile || (/spawn (\S+) ENOENT/.exec(String(e.message)) || [])[1] || '');
  return p.split(/[\\/]/).pop();
}

// { code, cause, actions: [{ id, label }], setting? } oppure null se l'errore non è fra quelli noti.
// ctx (facoltativo): { task: true } se c'è una task a cui riferire le azioni, { retry: true } se si può riprovare.
function classify(e, ctx = {}) {
  if (!e) return null;
  const msg = typeof e === 'string' ? e : String(e.message || '');
  let k = e.fixCode ? KINDS.find(x => x.code === e.fixCode) : null;
  if (!k) { const prog = sysProgram(e); if (prog) k = KINDS.find(x => x.sys && x.sys.test(prog)); }
  if (!k) k = KINDS.find(x => x.re().test(msg));
  if (!k) return null;
  const can = id => (id === 'retry' ? ctx.retry !== false : id === 'askResolve' || id === 'showTerminal' || id === 'rerunTests' ? ctx.task !== false : true);
  const actions = k.actions.filter(can).map(id => ({ id, label: ACTION_LABEL[id]() }));
  return { code: k.code, cause: k.cause ? k.cause() : '', actions, ...(k.setting ? { setting: k.setting } : {}) };
}

// Il testo da mostrare: il messaggio di sempre e, se non la dice già, la causa.
function describe(e, info) {
  const msg = typeof e === 'string' ? e : String((e && e.message) || '');
  const first = msg.split('\n')[0];
  if (!info || !info.cause || first.includes(info.cause)) return first;
  return `${first} — ${info.cause}`;
}

module.exports = { ACTION_LABEL, KINDS, CODES, classify, describe, sysProgram };

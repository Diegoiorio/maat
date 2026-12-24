'use strict';
// Controllo dell'ambiente: ci sono Maat (e in che versione), claude, un git abbastanza recente e il comando dei test?
// Legge soltanto: l'elenco dei plugin di Claude Code e `git --version`. Non installa e non cambia niente.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { L } = require('../media/i18n');

const MAAT_MIN = '2.1.0'; // /maat:spec e lo stato completo
const MAAT_PHASES = '2.0.2'; // solo le fasi
const GIT_MIN = '2.38.0'; // git merge-tree --write-tree
const MAAT_LATEST = '2.2.0'; // l'ultima pubblicata: è quella che si installa (MAAT_MIN è solo il minimo accettato)
const MAAT_SOURCE = `https://github.com/Diegoiorio/maat.git#v${MAAT_LATEST}`;
// «Per te»: vale in tutti i progetti e nei worktree delle task, senza toccare i file del progetto.
const INSTALL = [`claude plugin marketplace add ${MAAT_SOURCE} --scope user`, 'claude plugin install maat@maat --scope user'];
// «Per il team»: in .claude/settings.json del progetto, da committare.
const INSTALL_TEAM = [`claude plugin marketplace add ${MAAT_SOURCE} --scope project`, 'claude plugin install maat@maat --scope project'];

function configDir() { return process.env.MAAT_STUDIO_CLAUDE_HOME || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'); }

function cmpVer(a, b) {
  const x = String(a || '0').split(/[.+-]/).map(n => parseInt(n, 10) || 0), y = String(b || '0').split(/[.+-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

const same = (a, b) => path.resolve(a).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(b).replace(/[\\/]+$/, '').toLowerCase();

let cache = { file: '', mtime: -1, data: null };
function installedPlugins(base) {
  const file = path.join(base || configDir(), 'plugins', 'installed_plugins.json');
  let st; try { st = fs.statSync(file); } catch { return {}; }
  if (cache.file !== file || cache.mtime !== st.mtimeMs) {
    let data = {};
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); data = (j && typeof j.plugins === 'object' && j.plugins) || {}; } catch { data = {}; }
    cache = { file, mtime: st.mtimeMs, data };
  }
  return cache.data;
}

// Maat per un progetto: l'installazione per l'utente vale ovunque; quella di progetto o locale solo nella sua cartella.
// Ritorna { version, scope, where } della migliore, oppure { others: [...] } se c'è soltanto altrove.
function maatFor(repo, base) {
  const plugins = installedPlugins(base);
  const found = [], others = [];
  for (const [key, list] of Object.entries(plugins)) {
    if (!/^maat@/i.test(key) || !Array.isArray(list)) continue;
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const scope = e.scope || 'user';
      if (scope === 'user' || (e.projectPath && same(e.projectPath, repo))) found.push({ version: e.version || '', scope, where: e.projectPath || '' });
      else if (e.projectPath) others.push({ version: e.version || '', scope, where: e.projectPath });
    }
  }
  found.sort((a, b) => cmpVer(b.version, a.version) || (a.scope === 'user' ? -1 : 1));
  return found.length ? found[0] : { version: null, others };
}

// Il marketplace «maat» già registrato in Claude Code. Il nome è unico: se punta altrove (per esempio a una copia
// locale), «marketplace add» da GitHub non lo sostituisce e «plugin install maat@maat» installa da lì o non installa.
function maatMarketplace(base) {
  let j; try { j = JSON.parse(fs.readFileSync(path.join(base || configDir(), 'plugins', 'known_marketplaces.json'), 'utf8')); } catch { return null; }
  const m = j && typeof j === 'object' ? j.maat : null;
  if (!m || typeof m !== 'object') return null;
  const s = m.source && typeof m.source === 'object' ? m.source : {};
  const where = String(s.repo || s.url || s.path || '');
  return { where, kind: String(s.source || ''), ours: /(^|[/:])Diegoiorio\/maat(\.git)?(#.*)?$/i.test(where) };
}

let gitVer = null;
function gitVersion() {
  if (gitVer) return gitVer;
  gitVer = new Promise(resolve => execFile('git', ['--version'], { windowsHide: true }, (err, stdout) => {
    const m = /(\d+\.\d+(?:\.\d+)?)/.exec(String(stdout || ''));
    resolve(err || !m ? null : m[1]);
  }));
  return gitVer;
}

// Pura, per i test. in: { maat, maatCommitted, git, claude: { path, found }, auth: { loggedIn, method }?, testCommand }
// Ritorna i problemi, dal più grave: { key, level: 'error'|'warn', title, text, fix?, copy? }.
// input.engine (facoltativo): il motore scelto, { id, label, maatMin, install, team, setting }. Senza: Claude Code.
function checks(input) {
  const out = [];
  const m = input.maat || {};
  const en = input.engine || {};
  const label = en.label || 'Claude Code', min = en.maatMin || MAAT_MIN, codex = en.id === 'codex';
  const install = en.install || INSTALL, team = en.id && en.id !== 'claude' ? undefined : INSTALL_TEAM;
  const upd = codex ? L('Aggiorna il plugin Maat in Codex: «Configura automaticamente», oppure codex plugin marketplace upgrade maat.') : L('Aggiorna il plugin Maat dal menu /plugin di Claude Code.');
  if (!m.version) {
    const elsewhere = (m.others || []).length;
    out.push({
      short: L('Maat manca'), key: 'maat', level: 'error', title: L('Maat non è installato per questo progetto'),
      text: elsewhere ? L('{0} ha Maat solo per un\'altra cartella. Senza Maat, /maat:change e /maat:spec non esistono e le task non avanzano di fase.', label) : L('Senza Maat, /maat:change e /maat:spec non esistono e le task non avanzano di fase.'),
      fix: L('«Configura automaticamente» lo installa per te: vale in tutti i tuoi progetti e nei worktree delle task, senza toccare i file del progetto. A mano, in un terminale:'),
      copy: install, team, setup: true, auto: 'setup', autoLabel: L('Installa Maat'),
    });
  } else {
    if (cmpVer(m.version, MAAT_PHASES) < 0) out.push({ short: L('Maat da aggiornare'), key: 'maat-old', level: 'error', setup: true, auto: 'setup', autoLabel: L('Aggiorna Maat'), title: L('Maat {0} è troppo vecchio', m.version), text: L('Il pannello legge lo stato scritto da Maat {0} o successivo: con questa versione le task restano ferme sulla prima fase.', MAAT_PHASES), fix: upd });
    else if (cmpVer(m.version, min) < 0) out.push({ key: 'maat-old', level: codex ? 'error' : 'warn', setup: codex || undefined, auto: 'setup', autoLabel: L('Aggiorna Maat'), title: codex ? L('Maat {0} non conosce Codex', m.version) : L('Maat {0}: manca /maat:spec', m.version), text: codex ? L('Con Codex serve Maat {0} o successivo.', min) : L('Le specifiche con le domande di Claude, il piano, i test e il riepilogo nel pannello chiedono Maat {0}.', min), fix: upd });
    if (m.scope === 'local') out.push({ key: 'maat-scope', level: 'warn', title: L('Maat è installato solo in locale'), text: L('L\'installazione locale non entra in git: nei worktree delle task Claude Code potrebbe non trovarlo.'), fix: L('Installalo per te (vale anche nei worktree), in un terminale:'), copy: install, team, auto: 'maatUser', autoLabel: L('Installalo per te') });
    else if (m.scope === 'project' && input.maatCommitted === false) out.push({ key: 'maat-scope', level: 'warn', title: L('.claude/settings.json non è nel commit'), text: L('Maat è attivato per il progetto, ma i worktree delle task nascono dall\'ultimo commit: lì Claude Code non lo vedrebbe.'), fix: L('Committa .claude/settings.json nel ramo principale.'), auto: 'commitSettings', autoLabel: L('Committa il file…') });
  }
  if (input.git === null) out.push({ short: L('git non risponde'), key: 'git', level: 'error', title: L('git non risponde'), text: L('Senza git non ci sono rami, worktree né unioni.'), fix: L('Installa git e riapri VS Code.'), auto: 'git', missing: true, autoLabel: L('Installa git…') });
  else if (input.git && cmpVer(input.git, GIT_MIN) < 0) out.push({ key: 'git', level: 'warn', title: L('git {0} è vecchio', input.git), text: L('La simulazione delle unioni chiede git {0} o successivo.', GIT_MIN.replace(/\.0$/, '')), fix: L('Aggiorna git.'), auto: 'git', autoLabel: L('Aggiorna git…') });
  const c = input.claude || {};
  const prog = codex ? 'codex' : 'claude';
  if (c.found === false) out.push({ short: L('{0} non trovato', prog), key: 'claude', level: 'error', setup: true, title: L('Non trovo {0}', prog), text: L('Ho cercato «{0}».', c.path), fix: codex ? L('«Configura automaticamente» installa l\'estensione Codex di VS Code; se il programma codex non si trova ancora, installa la CLI di Codex o indica il percorso in maatStudio.codexPath.') : L('«Configura automaticamente» installa l\'estensione Claude Code; oppure indica il percorso in maatStudio.claudePath.'), auto: 'setup', autoLabel: L('Trovalo o installalo') });
  const au = input.auth;
  if (au && au.loggedIn === false) out.push({ short: L('Accesso mancante'), key: 'login', level: 'error', setup: true, title: L('{0} non ha un accesso', label), text: L('Senza accesso le sessioni di {0} non partono.', codex ? 'Codex' : 'Claude'), fix: L('«Configura automaticamente» apre l\'accesso nel browser e aspetta che tu finisca.'), auto: 'setup', autoLabel: L('Apri l\'accesso') });
  else if (!codex && au && au.loggedIn && au.method && au.method !== 'claude.ai') out.push({ key: 'login-method', level: 'warn', title: L('Il microfono di Claude chiede l\'account claude.ai'), text: L('Claude Code usa «{0}»: le sessioni funzionano, ma la dettatura di Claude no.', au.method), fix: L('In un terminale: claude auth login --claudeai. In alternativa, impostazione maatStudio.dictation = vscode.'), guide: 'loginMethod', autoLabel: L('Apri il terminale con il comando') });
  if (!input.testCommand) out.push(testsItem(input.testsDetected));
  return out.sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1));
}

// La voce «Nessun comando per i test», con quello che il riconoscimento (lib/detect-tests.js) ha trovato nelle
// sottocartelle. det: { mode: 'single'|'suites'|'ambiguous'|'none', picks: [{ command, why, dir }], count }.
function testsItem(det) {
  const d = det || { mode: 'none', picks: [] };
  const base = { key: 'tests', level: 'warn', title: L('Nessun comando per i test'), action: 'setTestCommand' };
  const why = L('Senza, il pannello non può eseguire i test delle task né saltare quelle rosse quando unisce.');
  const p = d.picks || [];
  if (d.mode === 'single' && p[0]) return { ...base, text: L('Non è ancora impostato, ma ho trovato {0} ({1}).', p[0].command, p[0].why) + ' ' + why, fix: L('«Configura automaticamente» lo imposta e lo verifica con una prova veloce, senza cambiare il progetto.'), auto: 'tests', autoLabel: L('Configura automaticamente'), detected: p };
  if (d.mode === 'suites' && p.length > 1) return { ...base, text: L('Il progetto ha più parti con i loro test: {0}.', p.map(x => `${x.command}`).join(' · ')) + ' ' + why, fix: L('«Configura automaticamente» crea una suite per parte e le verifica con una prova veloce; la task è verde solo se lo sono tutte.'), auto: 'tests', autoLabel: L('Configura automaticamente'), detected: p };
  if (d.mode === 'ambiguous' && p[0]) return { ...base, text: L('Ho trovato {0} comandi possibili, nessuno sicuro: il più probabile è {1} ({2}).', d.count || p.length, p[0].command, p[0].why) + ' ' + why, fix: L('Scegli con un clic: il più probabile è già selezionato e lo verifico prima di salvarlo.'), auto: 'tests', autoLabel: L('Scegli e verifica…'), detected: p };
  return { ...base, text: L('Non l\'ho riconosciuto dai file del progetto. Senza, il pannello non può eseguire i test delle task né saltare quelle rosse quando unisce.'), fix: L('Scegli: ti propongo i comandi trovati nelle sottocartelle, con il motivo, ed esempi (npm test, python -m pytest -q, go test ./…).') };
}

// Il ramo principale ha .claude/settings.json con Maat attivato? (I worktree delle task nascono da lì.)
const committedCache = new Map();
async function maatCommitted(repo, base, gitFn) {
  const k = repo + '|' + base, c = committedCache.get(k);
  if (c && Date.now() - c.at < 60000) return c.v;
  let v = false;
  try { const r = await gitFn(repo, ['show', `${base}:.claude/settings.json`], { allowFail: true }); v = r.code === 0 && /"maat@[^"]*"\s*:\s*true/.test(r.stdout); } catch { v = false; }
  committedCache.set(k, { at: Date.now(), v });
  return v;
}

function claudeFound(p) {
  if (!p) return false;
  if (path.isAbsolute(p)) return fs.existsSync(p);
  return null; // un nome nudo: lo cerca il sistema, non si sa
}

// Microfono di Claude Code (/voice): acceso? in che modo? in che lingua detta?
// Legge soltanto le impostazioni utente e, se c'è, quelle della cartella della sessione (le ultime vincono).
function voiceSettings(cwd) {
  const files = [path.join(configDir(), 'settings.json')];
  if (cwd) files.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  const out = { enabled: false, mode: 'hold', language: '' };
  for (const f of files) {
    let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    if (!j || typeof j !== 'object') continue;
    if (j.voice && typeof j.voice === 'object') {
      if (typeof j.voice.enabled === 'boolean') out.enabled = j.voice.enabled;
      if (j.voice.mode === 'tap' || j.voice.mode === 'hold') out.mode = j.voice.mode;
    }
    if (typeof j.language === 'string') out.language = j.language;
  }
  return out;
}

module.exports = { checks, testsItem, voiceSettings, MAAT_SOURCE, MAAT_LATEST, maatMarketplace, INSTALL, INSTALL_TEAM, maatFor, maatCommitted, installedPlugins, gitVersion, cmpVer, claudeFound, MAAT_MIN, GIT_MIN, _reset() { cache = { file: '', mtime: -1, data: null }; gitVer = null; committedCache.clear(); } };

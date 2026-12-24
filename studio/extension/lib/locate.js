'use strict';
// Trova il programma di un motore (claude o codex) dove lo mettono gli installatori più comuni, su Windows, macOS e
// Linux: PATH, prefisso globale di npm, Homebrew, ~/.local/bin, bun, volta, nvm, scoop, pnpm. Serve a scrivere da solo
// maatStudio.claudePath / maatStudio.codexPath quando il percorso salvato non vale più o il programma non è nel PATH di
// VS Code. Puro: il file system e l'ambiente arrivano come argomenti (per i test); non avvia niente.
const fs = require('fs');
const os = require('os');
const path = require('path');

function names(id, platform) {
  // su Windows claude si avvia solo come .exe (un .cmd non parte senza shell); codex anche come .cmd, come altrove
  if (id === 'codex') return platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex'];
  return platform === 'win32' ? ['claude.exe'] : ['claude'];
}

// Le cartelle da guardare, nell'ordine. env: le variabili d'ambiente; npmPrefix: il risultato di «npm prefix -g», se noto.
function dirs({ platform = process.platform, env = process.env, home = os.homedir(), npmPrefix = '', list = d => { try { return fs.readdirSync(d); } catch { return []; } } } = {}) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const out = [];
  const sep = platform === 'win32' ? ';' : ':';
  for (const d of String(env.PATH || env.Path || '').split(sep)) if (d) out.push(d.replace(/^"|"$/g, ''));
  if (npmPrefix) out.push(platform === 'win32' ? npmPrefix : P.join(npmPrefix, 'bin'));
  if (platform === 'win32') {
    const appData = env.APPDATA || P.join(home, 'AppData', 'Roaming'), local = env.LOCALAPPDATA || P.join(home, 'AppData', 'Local');
    out.push(P.join(home, '.local', 'bin'), P.join(appData, 'npm'), P.join(local, 'Programs', 'claude'), P.join(local, 'Programs', 'codex'), P.join(home, '.bun', 'bin'), P.join(local, 'Volta', 'bin'), P.join(home, 'scoop', 'shims'), P.join(local, 'pnpm'), P.join(local, 'Microsoft', 'WinGet', 'Links'));
  } else {
    out.push(P.join(home, '.local', 'bin'), P.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', P.join(home, '.npm-global', 'bin'), P.join(home, '.bun', 'bin'), P.join(home, '.volta', 'bin'), P.join(home, '.local', 'share', 'pnpm'), P.join(home, 'Library', 'pnpm'));
    // nvm: le versioni di node installate, dalla più recente
    const nvm = P.join(env.NVM_DIR || P.join(home, '.nvm'), 'versions', 'node');
    for (const v of list(nvm).sort().reverse()) out.push(P.join(nvm, v, 'bin'));
  }
  return [...new Set(out)];
}

// Il primo programma che esiste, o null. exists(file) → bool.
function locate(id, opts = {}) {
  const platform = opts.platform || process.platform;
  const P = platform === 'win32' ? path.win32 : path.posix;
  const exists = opts.exists || (f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  for (const d of dirs(opts)) for (const n of names(id, platform)) { const f = P.join(d, n); if (exists(f)) return f; }
  return null;
}

module.exports = { locate, dirs, names };

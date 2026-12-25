'use strict';
// Avviare un programma con argomenti separati, anche quando su Windows il programma è un .cmd o un .bat (per esempio
// codex.cmd installato da npm). Da Node 18.20.2 / 20.12 execFile e spawn di un .cmd/.bat senza shell falliscono con
// EINVAL (CVE-2024-27980); con `shell: true` gli argomenti passerebbero a cmd.exe senza protezione. Qui il .cmd parte
// da cmd.exe /d /s /c con la riga costruita a mano: ogni argomento fra virgolette (regole di CommandLineToArgvW) e
// ogni carattere speciale di cmd preceduto da ^, così nessun argomento può aggiungere comandi o espandere variabili.
// È lo stesso schema di cross-spawn. Gli altri programmi (.exe, o qualsiasi cosa fuori da Windows) partono come prima.
const cp = require('child_process');

const META = /([()\][%!^"`<>&|;, *?])/g;
const isBatch = (exe, platform = process.platform) => platform === 'win32' && /\.(cmd|bat)$/i.test(String(exe || ''));

// Il percorso del programma: niente virgolette (cmd cercherebbe un file con le virgolette nel nome), solo ^ davanti ai
// caratteri speciali, spazi compresi.
const escapeCommand = s => String(s).replace(/\//g, '\\').replace(META, '^$1');
// Un argomento: prima le regole di CommandLineToArgvW (le \ prima di una " raddoppiano, la " diventa \"), poi fra
// virgolette, poi ^ davanti a ogni carattere speciale, virgolette comprese (cmd non entra mai in una stringa quotata).
function escapeArg(a) {
  let s = String(a);
  s = s.replace(/(\\*)"/g, '$1$1\\"');
  s = s.replace(/(\\*)$/, '$1$1');
  return `"${s}"`.replace(META, '^$1');
}
// La riga per cmd.exe: [ '/d', '/s', '/c', '"…"' ], da passare con windowsVerbatimArguments.
function cmdArgs(exe, args) {
  if (/[\r\n\0]/.test(String(exe)) || (args || []).some(a => /[\r\n\0]/.test(String(a)))) throw new Error('newline in a command argument');
  const line = [escapeCommand(exe), ...(args || []).map(escapeArg)].join(' ');
  return ['/d', '/s', '/c', `"${line}"`];
}
// Che cosa lanciare davvero: { file, args, options }. Esposto per i test.
function plan(exe, args, options = {}, platform = process.platform, comspec = process.env.ComSpec) {
  if (!isBatch(exe, platform)) return { file: exe, args: args || [], options };
  const { shell, ...rest } = options; // eslint-disable-line no-unused-vars
  return { file: comspec || 'cmd.exe', args: cmdArgs(exe, args), options: { ...rest, windowsVerbatimArguments: true } };
}

function execFile(exe, args, options, cb) {
  if (typeof options === 'function') { cb = options; options = {}; }
  const p = plan(exe, args, options || {});
  return cp.execFile(p.file, p.args, p.options, cb);
}
function spawn(exe, args, options) {
  const p = plan(exe, args, options || {});
  return cp.spawn(p.file, p.args, p.options);
}

// Un terminale di VS Code con un .cmd come programma: node-pty lo fa partire da cmd.exe con la riga costruita con le
// regole dei .exe (\" per le virgolette), che cmd non conosce. Un testo libero con «"» e «&» (la richiesta di una task,
// il corpo di una issue) aggiungerebbe comandi, e %VAR% si espanderebbe. Per i .cmd di npm (codex.cmd) si avvia
// direttamente node con lo script che il .cmd richiama: nessun cmd.exe in mezzo.
// Restituisce { exe, args } da usare al posto di (cmdPath, args), o null se il .cmd non è uno di npm, pnpm o yarn riconoscibile.
// findNode(): node.exe nel PATH, se il .cmd non ne ha uno accanto.
function terminalPlan(cmdPath, args, { read = f => require('fs').readFileSync(f, 'utf8'), exists = f => require('fs').existsSync(f), findNode = () => null } = {}) {
  let text; try { text = read(cmdPath); } catch { return null; }
  // npm: "%dp0%\…\x.js"; pnpm e yarn: "%~dp0\…\x.cjs"
  const m = /"%(?:dp0%|~dp0)\\?([^"%]+\.(?:js|cjs|mjs))"/i.exec(text);
  if (!m) return null;
  const dir = require('path').win32.dirname(cmdPath);
  const script = require('path').win32.join(dir, m[1]);
  if (!exists(script)) return null;
  const near = require('path').win32.join(dir, 'node.exe');
  const node = exists(near) ? near : findNode();
  return node ? { exe: node, args: [script, ...(args || [])] } : null;
}
// I caratteri che cmd.exe interpreta anche fra virgolette (o che chiudono le virgolette): un argomento con questi non
// può passare in sicurezza da un .cmd avviato da un terminale.
const unsafeForCmd = a => /["%!^&|<>\r\n]/.test(String(a));

module.exports = { execFile, spawn, plan, cmdArgs, escapeArg, escapeCommand, isBatch, terminalPlan, unsafeForCmd };

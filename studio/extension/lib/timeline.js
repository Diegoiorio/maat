'use strict';
// La cronologia di una task, turno per turno, dal trascritto della sua sessione (Claude Code o Codex): la richiesta
// dell'utente, i file letti e modificati, i comandi eseguiti, la durata e i token del turno, l'ultima frase dell'agente.
// Solo lettura e a misura: si legge al più la coda del file (MAX_BYTES) e si tengono gli ultimi MAX_TURNS turni.
// I formati sono interni ai due programmi: una riga che non si capisce si salta; se non si capisce niente, nessun turno
// e format «unknown», mai eccezioni.
const fs = require('fs');
const path = require('path');
const SS = require('./sessions');
const CX = require('./codex');

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TURNS = 40;
const MAX_FILES = 40;
const MAX_CMDS = 30;

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const rel = (cwd, f) => {
  if (!f) return '';
  const r = path.isAbsolute(String(f)) && cwd ? path.relative(cwd, f) : String(f);
  return (r.startsWith('..') ? String(f) : r).split(path.sep).join('/');
};
const parse = s => { if (s && typeof s === 'object') return s; try { return JSON.parse(s); } catch { return {}; } };

function newTurn(at, prompt) { return { at, end: at, prompt, tokens: 0, files: [], cmds: [], other: 0, errors: 0, say: '' }; }
function addFile(turn, file, kind) {
  if (!file) return;
  const f = turn.files.find(x => x.file === file);
  if (f) { if (kind === 'edit') f.kind = 'edit'; return; } // letto e poi modificato: conta la modifica
  if (turn.files.length < MAX_FILES) turn.files.push({ file, kind });
}
function addCmd(turn, text, cmd) { if (turn.cmds.length < MAX_CMDS) turn.cmds.push({ text: clip(text || cmd, 140), cmd: clip(cmd, 400) }); else turn.other++; }

// ---------- Claude Code ----------
// Il testo di un messaggio dell'utente che apre un turno, o null (risultati di strumenti, messaggi di sistema).
function claudePrompt(j) {
  if (j.type !== 'user' || !j.message || j.isSidechain || j.isMeta || j.isCompactSummary) return null;
  const c = j.message.content;
  const txt = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x && x.type === 'text').map(x => x.text).join(' ') : '';
  if (!txt || !txt.trim()) return null;
  const t = txt.trim();
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(t);
  if (cmd) { const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t); return clip(`${cmd[1].trim()}${args && args[1].trim() ? ' ' + args[1].trim() : ''}`, 400); }
  if (/^<(local-command|system|command)/.test(t) || /^\[Request interrupted/.test(t)) return null;
  return clip(t, 400);
}

function claudeTurns(lines, cwd) {
  const turns = []; let cur = null; const seen = new Set(); let ok = 0;
  const turn = at => { if (!cur) { cur = newTurn(at, null); turns.push(cur); } return cur; };
  for (const j of lines) {
    if (!j || typeof j !== 'object') continue;
    const at = j.timestamp ? Date.parse(j.timestamp) || null : null;
    const p = claudePrompt(j);
    if (p !== null) { cur = newTurn(at, p); turns.push(cur); ok++; continue; }
    if (j.type === 'assistant' && j.message) {
      ok++;
      const tr = turn(at);
      if (at) tr.end = Math.max(tr.end || at, at);
      const m = j.message, id = m.id || j.requestId || j.uuid;
      if (m.usage && id && !seen.has(id)) {
        seen.add(id);
        const u = m.usage;
        tr.tokens += (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      }
      if (j.isSidechain) continue; // gli agenti delegati contano nei token, non nelle azioni
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (!c) continue;
        if (c.type === 'tool_use') {
          const i = c.input || {};
          if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(c.name)) addFile(tr, rel(cwd, i.file_path || i.notebook_path), 'edit');
          else if (c.name === 'Read') addFile(tr, rel(cwd, i.file_path), 'read');
          else if (c.name === 'Bash' || c.name === 'PowerShell') addCmd(tr, i.description || i.command, i.command);
          else tr.other++;
        } else if (c.type === 'text' && c.text && c.text.trim()) tr.say = clip(c.text, 300);
      }
    } else if (j.type === 'user' && j.message && !j.isSidechain && Array.isArray(j.message.content)) {
      ok++;
      const tr = cur; if (!tr) continue;
      if (at) tr.end = Math.max(tr.end || at, at);
      for (const c of j.message.content) if (c && c.type === 'tool_result' && c.is_error) tr.errors++;
    }
  }
  return { turns, understood: ok };
}

// ---------- Codex ----------
function codexTurns(lines, cwd, partial) {
  const turns = []; let cur = null; let ok = 0; let counted = null;
  const turn = at => { if (!cur) { cur = newTurn(at, null); turns.push(cur); } return cur; };
  const call = (tr, name, args) => {
    const input = typeof args === 'string' ? args : (args && (args.input || args.patch)) || '';
    if (name === 'apply_patch' || /\*\*\* Begin Patch/.test(input)) {
      const re = /^\*\*\* (Add|Update|Delete) File: (.+)$/gm; let m, any = false;
      while ((m = re.exec(input))) { addFile(tr, rel(cwd, m[2].trim()), 'edit'); any = true; }
      if (!any) tr.other++;
      return;
    }
    const c = args && (args.command !== undefined ? args.command : args.cmd);
    const cmd = Array.isArray(c) ? (c.length >= 3 && /^-(l?c|command)$/i.test(String(c[c.length - 2])) ? String(c[c.length - 1]) : c.join(' ')) : typeof c === 'string' ? c : '';
    if (cmd) addCmd(tr, cmd, cmd); else tr.other++;
  };
  for (const j of lines) {
    if (!j || typeof j !== 'object') continue;
    const at = j.timestamp ? Date.parse(j.timestamp) || null : null;
    const p = j.payload && typeof j.payload === 'object' ? j.payload : j;
    if (j.type === 'session_meta' || j.type === 'turn_context') { ok++; continue; }
    if (j.type === 'event_msg') {
      ok++;
      if (p.type === 'user_message') { cur = newTurn(at, clip(p.message, 400) || null); turns.push(cur); continue; }
      const tr = cur; if (tr && at) tr.end = Math.max(tr.end || at, at);
      if (p.type === 'token_count' && p.info && p.info.total_token_usage) {
        const u = p.info.total_token_usage, tot = (u.input_tokens || 0) + (u.output_tokens || 0);
        // cumulativo: al turno va la crescita. Letta solo la coda, il primo conteggio fa da base.
        if (counted === null && partial) { counted = tot; continue; }
        if (tot > (counted || 0)) { turn(at).tokens += tot - (counted || 0); counted = tot; }
      }
      continue;
    }
    if (j.payload !== undefined && j.type !== 'response_item') continue;
    const tr = () => { const x = turn(at); if (at) x.end = Math.max(x.end || at, at); return x; };
    switch (p.type) {
      case 'message':
        ok++;
        if (p.role === 'assistant') { const txt = (Array.isArray(p.content) ? p.content : []).filter(c => c && typeof c.text === 'string').map(c => c.text).join(' '); if (txt.trim()) tr().say = clip(txt, 300); }
        break;
      case 'function_call': ok++; call(tr(), String(p.name || ''), parse(p.arguments)); break;
      case 'custom_tool_call': ok++; call(tr(), String(p.name || ''), { input: p.input }); break;
      case 'local_shell_call': ok++; call(tr(), 'shell', { command: (p.action || {}).command }); break;
      case 'web_search_call': ok++; tr().other++; break;
      case 'function_call_output': case 'custom_tool_call_output': {
        ok++;
        const o = parse(p.output), code = o && o.metadata && o.metadata.exit_code;
        if (typeof code === 'number' && code !== 0 && cur) cur.errors++;
        break;
      }
      default:
    }
  }
  return { turns, understood: ok };
}

// ---------- lettura ----------
// Le righe JSON della coda del file (al più MAX_BYTES); partial se l'inizio non è stato letto.
function readLines(file, maxBytes = MAX_BYTES) {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const fd = fs.openSync(file, 'r');
  let text;
  try { const buf = Buffer.alloc(size - start); fs.readSync(fd, buf, 0, buf.length, start); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
  const raw = text.split('\n');
  if (start > 0) raw.shift(); // la prima riga è tagliata
  const lines = []; let bad = 0;
  for (const l of raw) { if (!l.trim()) continue; try { lines.push(JSON.parse(l)); } catch { bad++; } }
  return { lines, bad, partial: start > 0, size };
}

const cache = new Map(); // file → { key, result }
// La cronologia di un trascritto. engine: 'claude' | 'codex'. Restituisce { engine, file, partial, format, turns }:
// turns dal più vecchio, ognuno { at, end, dur, prompt, tokens, files: [{ file, kind: edit|read }], cmds: [{ text, cmd }],
// other, errors, say }.
function fromFile(file, engine, cwd, { maxBytes = MAX_BYTES, maxTurns = MAX_TURNS } = {}) {
  try {
    const st = fs.statSync(file);
    const key = `${st.size}|${st.mtimeMs}|${engine}|${maxBytes}|${maxTurns}`;
    const hit = cache.get(file);
    if (hit && hit.key === key) return hit.result;
    const { lines, bad, partial } = readLines(file, maxBytes);
    const { turns, understood } = engine === 'codex' ? codexTurns(lines, cwd, partial) : claudeTurns(lines, cwd);
    const format = lines.length + bad === 0 ? 'empty' : understood === 0 ? 'unknown' : 'ok';
    const kept = turns.slice(-maxTurns).map(t => ({ ...t, dur: t.at && t.end ? Math.max(0, t.end - t.at) : null }));
    const result = { engine, file, partial: partial || turns.length > kept.length, format, turns: kept };
    cache.set(file, { key, result });
    if (cache.size > 50) cache.delete(cache.keys().next().value);
    return result;
  } catch {
    return { engine, file, partial: false, format: 'unknown', turns: [] };
  }
}

// Il trascritto della sessione di una task: Codex dalla sessione annotata nella cartella; Claude Code da quello che
// l'aggancio SessionStart ha scritto, poi dalla sessione nota, poi dal più recente della cartella.
function transcriptOf(t) {
  const wt = t && t.worktree;
  if (!wt) return null;
  try {
    if (t.engine === 'codex') { const s = CX.findSession(wt, { store: CX.taskStore(wt) }); return s && s.file ? s.file : null; }
    let hook = null; try { hook = JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'session.json'), 'utf8')); } catch { /* nessun aggancio */ }
    if (hook && typeof hook.transcript_path === 'string' && fs.existsSync(hook.transcript_path) && (!t.sessionId || path.basename(hook.transcript_path, '.jsonl') === t.sessionId)) return hook.transcript_path;
    const dir = SS.sessionDir(wt);
    if (!dir) return null;
    if (t.sessionId) { const f = path.join(dir, `${t.sessionId}.jsonl`); return fs.existsSync(f) ? f : null; }
    let best = null;
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n), m = fs.statSync(f).mtimeMs;
      if (!best || m > best.m) best = { f, m };
    }
    return best && best.f;
  } catch { return null; }
}

// La cronologia della task (null se non c'è un trascritto).
function forTask(t, opts) {
  const file = transcriptOf(t);
  return file ? fromFile(file, t.engine === 'codex' ? 'codex' : 'claude', t.worktree, opts) : null;
}

function _reset() { cache.clear(); }

module.exports = { forTask, fromFile, transcriptOf, claudeTurns, codexTurns, claudePrompt, MAX_TURNS, _reset };

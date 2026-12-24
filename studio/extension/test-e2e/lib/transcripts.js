'use strict';
// Fake session transcripts, in the shape lib/sessions.js (Claude Code) and lib/codex.js (Codex) read.
// They are written under the FAKE home of the test run (CLAUDE_CONFIG_DIR / CODEX_HOME), never the real one.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

function claudeProjectsRoot() {
  if (process.env.MAAT_STUDIO_CLAUDE_PROJECTS) return process.env.MAAT_STUDIO_CLAUDE_PROJECTS;
  const base = process.env.CLAUDE_CONFIG_DIR;
  if (!base) throw new Error('CLAUDE_CONFIG_DIR is not set: refusing to write into the real ~/.claude');
  return path.join(base, 'projects');
}
function codexSessionsRoot() {
  if (process.env.MAAT_STUDIO_CODEX_SESSIONS) return process.env.MAAT_STUDIO_CODEX_SESSIONS;
  const base = process.env.CODEX_HOME;
  if (!base) throw new Error('CODEX_HOME is not set: refusing to write into the real ~/.codex');
  return path.join(base, 'sessions');
}
const encodeCwd = cwd => String(cwd).replace(/[^a-zA-Z0-9]/g, '-');
const pad = n => String(n).padStart(2, '0');

// A Claude Code transcript: one JSON object per line (user / assistant with usage and tool_use blocks).
function claude(cwd, sessionId) {
  const dir = path.join(claudeProjectsRoot(), encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  let n = 0;
  const line = (o, at) => fs.appendFileSync(file, JSON.stringify({ sessionId, cwd, uuid: crypto.randomUUID(), timestamp: new Date(at || Date.now()).toISOString(), ...o }) + '\n');
  const usage = () => ({ input_tokens: 1200, output_tokens: 340, cache_read_input_tokens: 9000, cache_creation_input_tokens: 400 });
  return {
    file,
    user(text, at) { line({ type: 'user', message: { role: 'user', content: text } }, at); },
    say(text, at) { line({ type: 'assistant', message: { id: `msg_${sessionId.slice(0, 8)}_${++n}`, role: 'assistant', model: 'claude-fake-e2e', usage: usage(), content: [{ type: 'text', text }] } }, at); },
    tool(name, input, at) {
      const id = `toolu_${sessionId.slice(0, 8)}_${++n}`;
      line({ type: 'assistant', message: { id: `msg_${sessionId.slice(0, 8)}_${n}`, role: 'assistant', model: 'claude-fake-e2e', usage: usage(), content: [{ type: 'tool_use', id, name, input }] } }, at);
      line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }, at);
    },
  };
}

// A Codex rollout: session_meta first (id and cwd), then response_item / event_msg lines.
function codex(cwd, id = crypto.randomUUID(), start = new Date()) {
  const d = start;
  const dir = path.join(codexSessionsRoot(), String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
  fs.mkdirSync(dir, { recursive: true });
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const file = path.join(dir, `rollout-${stamp}-${id}.jsonl`);
  const line = (o, at) => fs.appendFileSync(file, JSON.stringify({ timestamp: new Date(at || Date.now()).toISOString(), ...o }) + '\n');
  line({ type: 'session_meta', payload: { id, cwd, timestamp: d.toISOString(), originator: 'codex_cli_fake', cli_version: '0.0.0-e2e' } }, d.getTime());
  line({ type: 'turn_context', payload: { cwd, model: 'gpt-fake-e2e' } });
  return {
    file, id,
    user(text, at) {
      line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }, at);
      line({ type: 'event_msg', payload: { type: 'user_message', message: text } }, at);
      line({ type: 'event_msg', payload: { type: 'task_started' } }, at);
    },
    say(text, at) {
      line({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } }, at);
      line({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 2000, cached_input_tokens: 500, output_tokens: 300, total_tokens: 2300 }, last_token_usage: { input_tokens: 2000, cached_input_tokens: 500, output_tokens: 300, total_tokens: 2300 } } } }, at);
    },
    tool(name, input, at) {
      const call = `call_${++this.n}`;
      line({ type: 'response_item', payload: { type: 'function_call', name: name === 'Bash' ? 'shell' : 'apply_patch', arguments: JSON.stringify(name === 'Bash' ? { command: ['bash', '-lc', input.command || ''] } : { input: `*** Update File: ${input.file_path || ''}` }), call_id: call } }, at);
      line({ type: 'response_item', payload: { type: 'function_call_output', call_id: call, output: 'ok' } }, at);
    },
    done(at) { line({ type: 'event_msg', payload: { type: 'task_complete' } }, at); },
    n: 0,
  };
}

module.exports = { claude, codex, encodeCwd, claudeProjectsRoot, codexSessionsRoot, homedir: os.homedir };

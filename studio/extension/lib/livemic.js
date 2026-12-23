'use strict';
// «Microfono di Maat»: una finestrella di Chrome o Edge che ascolta con il riconoscimento vocale del browser e manda il
// testo, anche quello provvisorio, a Maat Studio mentre parli. VS Code non dà il microfono al pannello: il browser sì.
// Un piccolo server su 127.0.0.1 con una chiave casuale: serve la pagina, le manda i comandi (SSE), riceve il testo.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const I = require('../media/i18n');
const { L } = I;

function exists(f) { try { return fs.statSync(f).isFile(); } catch { return false; } }
function onPath(names) {
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  for (const n of names) for (const d of dirs) { const f = path.join(d, n); if (exists(f)) return f; }
  return '';
}
// Chrome prima di Edge: il suo riconoscimento vocale è il più affidabile. MAAT_STUDIO_BROWSER (per le prove) lo sceglie.
function findBrowser() {
  if (process.env.MAAT_STUDIO_BROWSER !== undefined) return process.env.MAAT_STUDIO_BROWSER;
  const e = process.env;
  if (process.platform === 'win32') {
    const c = [
      [e.ProgramFiles, 'Google\\Chrome\\Application\\chrome.exe'], [e['ProgramFiles(x86)'], 'Google\\Chrome\\Application\\chrome.exe'],
      [e.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'],
      [e['ProgramFiles(x86)'], 'Microsoft\\Edge\\Application\\msedge.exe'], [e.ProgramFiles, 'Microsoft\\Edge\\Application\\msedge.exe'],
    ].filter(([b]) => b).map(([b, r]) => path.join(b, r));
    return c.find(exists) || '';
  }
  if (process.platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium'].find(exists) || '';
  return onPath(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']);
}

// I testi della pagina seguono la lingua dell'interfaccia; la lingua del riconoscimento resta quella passata.
const pageText = () => ({
  ready: L('Pronto'), hint: L('Clicca 🎙 in un campo di Maat Studio'), done: L('Fine (Invio)'), cancel: L('Annulla (Esc)'),
  listening: L('Ti ascolto…'), error: L('Non riesco ad ascoltare'),
  noPerm: L('il browser non ha il permesso del microfono'), network: L('il riconoscimento vocale del browser non risponde (rete)'), noMic: L('nessun microfono trovato'),
  stopped: L('il riconoscimento si è fermato'), noRecUi: L('Questo browser non ha il riconoscimento vocale: usa Chrome o Edge'), noRec: L('questo browser non ha il riconoscimento vocale'),
  said: L('Detto in «{0}»'), field: L('Testo'),
});
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const PAGE = (lang, T = pageText()) => `<!DOCTYPE html><html lang="${I.getLang()}"><head><meta charset="utf-8"><title>${esc(L('Microfono di Maat'))}</title>
<style>
:root{color-scheme:dark}body{margin:0;font:14px/1.45 system-ui,Segoe UI,sans-serif;background:#16181d;color:#e6e6e6;display:flex;flex-direction:column;height:100vh}
header{display:flex;align-items:center;gap:10px;padding:12px 14px 6px}#dot{width:14px;height:14px;border-radius:50%;background:#555;flex:none}
#dot.on{background:#e5534b;animation:p 1.2s ease-in-out infinite}@keyframes p{50%{box-shadow:0 0 0 7px rgba(229,83,75,.15)}}
#st{font-weight:600}#lab{color:#8a8f98;font-size:12px}#txt{flex:1;margin:6px 14px;padding:10px;border-radius:8px;background:#1f232a;overflow:auto;white-space:pre-wrap}
#txt i{color:#8a8f98}footer{display:flex;gap:8px;padding:8px 14px 12px}button{flex:1;padding:8px;border-radius:7px;border:1px solid #333;background:#262b33;color:#e6e6e6;font:inherit;cursor:pointer}
button.p{background:#2a6f77;border-color:#39c5cf}button:disabled{opacity:.4;cursor:default}
</style></head><body>
<header><div id="dot"></div><div><div id="st">${esc(T.ready)}</div><div id="lab">${esc(T.hint)}</div></div></header>
<div id="txt"></div>
<footer><button id="fine" class="p" disabled>${esc(T.done)}</button><button id="annulla" disabled>${esc(T.cancel)}</button></footer>
<script>
const K = new URLSearchParams(location.search).get('k');
const T = ${JSON.stringify(T).replace(/</g, '\\u003c')};
const R = window.SpeechRecognition || window.webkitSpeechRecognition;
const $ = id => document.getElementById(id);
const send = o => fetch('/t?k=' + K, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }).catch(() => {});
let rec = null, on = false, finals = '', lang = ${JSON.stringify(lang)}, cancelled = false, restarts = 0;
function ui(state, label) {
  $('dot').className = state === 'listening' ? 'on' : '';
  $('st').textContent = { listening: T.listening, idle: T.ready, error: T.error }[state] || state;
  if (label !== undefined) $('lab').textContent = label;
  $('fine').disabled = $('annulla').disabled = state !== 'listening';
}
function show(interim) { $('txt').innerHTML = ''; $('txt').append(finals); if (interim) { const i = document.createElement('i'); i.textContent = (finals ? ' ' : '') + interim; $('txt').append(i); } }
function mk() {
  rec = new R(); rec.lang = lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
  rec.onstart = () => { if (on) { ui('listening'); send({ state: 'listening' }); } };
  rec.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i], t = r[0].transcript.trim();
      if (!t) continue;
      if (r.isFinal) finals += (finals ? ' ' : '') + t; else interim += (interim ? ' ' : '') + t;
    }
    restarts = 0; show(interim); send({ text: (finals + (interim ? ' ' + interim : '')).trim(), interim: !!interim });
  };
  rec.onerror = e => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    on = false;
    const why = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? T.noPerm : e.error === 'network' ? T.network : e.error === 'audio-capture' ? T.noMic : e.error;
    ui('error', why); send({ error: why });
  };
  // Chrome chiude la sessione dopo un po' di silenzio: finché ascoltiamo, si riapre da sola
  rec.onend = () => {
    if (on && restarts++ < 20) { try { rec.start(); return; } catch { /* riprova sotto */ } }
    if (on) { on = false; send({ error: T.stopped }); ui('error'); return; }
    if (!cancelled) send({ text: finals.trim(), done: true });
    ui('idle', T.hint);
  };
  rec.start();
}
function start(m) {
  if (!R) { ui('error', T.noRecUi); send({ error: T.noRec }); return; }
  if (rec) { try { cancelled = true; on = false; rec.abort(); } catch {} }
  finals = ''; cancelled = false; on = true; restarts = 0; if (m.lang) lang = m.lang; show('');
  ui('listening', T.said.replace('{0}', m.label || T.field));
  setTimeout(mk, 60);
}
function stop() { if (!rec || !on) return; on = false; rec.stop(); }
function cancel() { cancelled = true; on = false; if (rec) rec.abort(); send({ cancelled: true }); ui('idle'); }
$('fine').onclick = stop; $('annulla').onclick = cancel;
addEventListener('keydown', e => { if (e.key === 'Enter') stop(); if (e.key === 'Escape') cancel(); });
const es = new EventSource('/events?k=' + K);
es.onmessage = ev => { const m = JSON.parse(ev.data); if (m.cmd === 'start') start(m); else if (m.cmd === 'stop') stop(); else if (m.cmd === 'cancel') cancel(); else if (m.cmd === 'close') window.close(); };
</script></body></html>`;

// Il server: uno per sessione di VS Code, creato al primo uso. onMsg riceve quello che manda la pagina.
function createLiveMic({ lang = 'it-IT', onMsg = () => {}, log = () => {} } = {}) {
  const key = crypto.randomBytes(16).toString('hex');
  let clients = [], server = null, port = 0, child = null;
  const ok = (req) => new URL(req.url, 'http://x').searchParams.get('k') === key;
  const handler = (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (!ok(req)) { res.writeHead(403); res.end(); return; }
    if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(PAGE(lang)); return; }
    if (req.method === 'GET' && u.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': ciao\n\n');
      clients.push(res);
      req.on('close', () => { clients = clients.filter(c => c !== res); });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/t') {
      let b = ''; req.on('data', d => { b += d; if (b.length > 1e6) req.destroy(); });
      req.on('end', () => { res.writeHead(204); res.end(); try { onMsg(JSON.parse(b)); } catch (e) { log('microfono: ' + e.message); } });
      return;
    }
    res.writeHead(404); res.end();
  };
  return {
    async listen() {
      if (server) return port;
      server = http.createServer(handler);
      await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res); });
      port = server.address().port;
      return port;
    },
    url() { return `http://127.0.0.1:${port}/?k=${key}`; },
    connected() { return clients.length > 0; },
    send(m) { const d = `data: ${JSON.stringify(m)}\n\n`; for (const c of clients) c.write(d); return clients.length; },
    // La finestrella: Chrome o Edge in modalità app, con un profilo tutto suo (il permesso del microfono resta lì).
    open(browser, profile) {
      const args = [`--app=${this.url()}`, `--user-data-dir=${profile}`, '--window-size=460,320', '--no-first-run', '--no-default-browser-check', '--use-fake-ui-for-media-stream'];
      child = cp.spawn(browser, args, { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', e => log('microfono: il browser non parte: ' + e.message));
      child.unref();
      return child;
    },
    waitConnected(ms) { return new Promise(res => { const t0 = Date.now(); const tick = () => { if (clients.length) return res(true); if (Date.now() - t0 > ms) return res(false); setTimeout(tick, 100); }; tick(); }); },
    close() { this.send({ cmd: 'close' }); for (const c of clients) try { c.end(); } catch {} clients = []; if (server) server.close(); server = null; },
  };
}

module.exports = { createLiveMic, findBrowser, PAGE };

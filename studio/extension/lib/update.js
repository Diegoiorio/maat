'use strict';
// Aggiornamenti senza Marketplace: le versioni di Maat Studio sono pubblicate fra le Releases del repo di Maat,
// con un tag «studio-vX.Y.Z» e il pacchetto .vsix allegato. Qui si sceglie la più nuova e la si scarica.
const fs = require('fs');
const https = require('https');
const { fileURLToPath } = require('url');
const { L } = require('../media/i18n');

const RELEASES_URL = 'https://api.github.com/repos/Diegoiorio/maat/releases?per_page=30';
const TAG = /^studio-v(\d+\.\d+\.\d+)$/;

function parts(v) { return String(v || '').split('.').map(n => parseInt(n, 10) || 0); }
function cmpVer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

// La versione più nuova di quella installata, con il suo .vsix; null se non ce n'è.
function pickUpdate(releases, current) {
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const m = TAG.exec(r && r.tag_name || '');
    if (!m || r.draft) continue;
    const asset = (r.assets || []).find(a => /\.vsix$/i.test(a.name || ''));
    if (!asset || cmpVer(m[1], current) <= 0) continue;
    if (!best || cmpVer(m[1], best.version) > 0) best = { version: m[1], url: asset.browser_download_url, page: r.html_url || '' };
  }
  return best;
}

// GET con i rinvii di GitHub (i pacchetti stanno su un altro dominio); file:// per i test.
// Solo https e solo i domini di GitHub (anche dopo un rinvio): il pacchetto si installa come estensione.
const HOSTS = /^(?:github\.com|api\.github\.com|objects\.githubusercontent\.com|[a-z0-9-]+\.githubusercontent\.com)$/i;
function allowed(url) { try { const u = new URL(url); return u.protocol === 'https:' && HOSTS.test(u.hostname); } catch { return false; } }
function get(url, hops = 5) {
  if (url.startsWith('file:')) return Promise.resolve(fs.readFileSync(fileURLToPath(url)));
  if (!allowed(url)) return Promise.reject(new Error(L('indirizzo non di GitHub: {0}', String(url).slice(0, 80))));
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'maat-studio', Accept: 'application/vnd.github+json, application/octet-stream' }, timeout: 20000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops > 0) { res.resume(); return resolve(get(new URL(res.headers.location, url).toString(), hops - 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(L('GitHub ha risposto {0}', res.statusCode))); }
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve(Buffer.concat(chunks))); res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(L('GitHub non risponde'))));
    req.on('error', reject);
  });
}

async function latest(current, url = process.env.MAAT_STUDIO_RELEASES_URL || RELEASES_URL) {
  return pickUpdate(JSON.parse((await get(url)).toString('utf8')), current);
}

async function download(url, dest) {
  const buf = await get(url);
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error(L('il file scaricato non è un pacchetto .vsix'));
  fs.writeFileSync(dest, buf);
  return dest;
}

module.exports = { RELEASES_URL, cmpVer, pickUpdate, latest, download, allowed };

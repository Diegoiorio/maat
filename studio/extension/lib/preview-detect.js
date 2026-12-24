'use strict';
// L'indirizzo dell'anteprima di una task, riconosciuto dai file del progetto: la porta scritta nello script «dev» di
// package.json o nella configurazione (vite, nuxt, next, angular…), altrimenti quella predefinita del framework.
// Legge soltanto file; non avvia niente. guess(dir) → { url, port, why } oppure null.
const fs = require('fs');
const path = require('path');
const { L } = require('../media/i18n');

const readText = f => { try { const st = fs.statSync(f); return st.isFile() && st.size < 256 * 1024 ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; } };
const readJson = f => { try { return JSON.parse(readText(f)); } catch { return null; } };

// I framework più comuni, con la porta predefinita del loro server di sviluppo.
const FRAMEWORKS = [
  ['nuxt', 3000, 'Nuxt'], ['next', 3000, 'Next.js'], ['@angular/core', 4200, 'Angular'], ['astro', 4321, 'Astro'],
  ['@sveltejs/kit', 5173, 'SvelteKit'], ['@remix-run/dev', 5173, 'Remix'], ['gatsby', 8000, 'Gatsby'], ['react-scripts', 3000, 'Create React App'],
  ['@vue/cli-service', 8080, 'Vue CLI'], ['vite', 5173, 'Vite'], ['parcel', 1234, 'Parcel'], ['webpack-dev-server', 8080, 'webpack-dev-server'],
];
const portIn = s => { const m = /(?:--port[ =]|\s-p\s+|PORT=)(\d{2,5})\b/.exec(String(s || '')); return m ? Number(m[1]) : null; };
const configPort = (dir, names) => {
  for (const n of names) {
    const t = readText(path.join(dir, n));
    const m = t && /\bport\s*:\s*(\d{2,5})\b/.exec(t);
    if (m) return { port: Number(m[1]), file: n };
  }
  return null;
};
const envPort = dir => { for (const n of ['.env.local', '.env.development', '.env']) { const m = /^\s*PORT\s*=\s*"?(\d{2,5})/m.exec(readText(path.join(dir, n))); if (m) return { port: Number(m[1]), file: n }; } return null; };

// Una cartella: il progetto JavaScript, se c'è; poi Django, Flask, Rails, Phoenix.
function guessIn(dir, rel = '') {
  const where = rel ? L(' in {0}', rel) : '';
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg) {
    const sc = pkg.scripts || {};
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const dev = sc.dev || sc.start || sc.serve || '';
    const fw = FRAMEWORKS.find(([d]) => deps[d]);
    const p1 = portIn(dev);
    if (p1) return { port: p1, why: L('lo script «{0}» di package.json{1} usa la porta {2}', sc.dev ? 'dev' : sc.start ? 'start' : 'serve', where, p1) };
    const cfg = configPort(dir, ['vite.config.ts', 'vite.config.js', 'vite.config.mts', 'vite.config.mjs', 'nuxt.config.ts', 'nuxt.config.js', 'angular.json', 'astro.config.mjs', 'svelte.config.js', 'vue.config.js', 'webpack.config.js']);
    if (cfg) return { port: cfg.port, why: L('{0}{1} imposta la porta {2}', cfg.file, where, cfg.port) };
    const env = envPort(dir);
    if (env && fw) return { port: env.port, why: L('{0}{1} imposta PORT={2}', env.file, where, env.port) };
    if (fw && dev) return { port: fw[1], why: L('{0}{1}: porta predefinita {2}', fw[2], where, fw[1]) };
  }
  if (fs.existsSync(path.join(dir, 'manage.py'))) return { port: 8000, why: L('manage.py{0}: Django, porta predefinita 8000', where) };
  if (/\bflask\b/i.test(readText(path.join(dir, 'requirements.txt')) + readText(path.join(dir, 'pyproject.toml')))) return { port: 5000, why: L('Flask{0}: porta predefinita 5000', where) };
  if (fs.existsSync(path.join(dir, 'bin', 'rails')) || /\brails\b/.test(readText(path.join(dir, 'Gemfile')))) return { port: 3000, why: L('Rails{0}: porta predefinita 3000', where) };
  if (fs.existsSync(path.join(dir, 'mix.exs')) && /phoenix/.test(readText(path.join(dir, 'mix.exs')))) return { port: 4000, why: L('Phoenix{0}: porta predefinita 4000', where) };
  return null;
}

// La radice e, se non dice niente, le sottocartelle fino a 4 livelli, in ampiezza (le più in alto prima), al più 80.
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'venv', '__pycache__', 'coverage', 'test', 'tests', 'docs']);
function guess(dir) {
  const queue = [['', 0]];
  for (let n = 0; queue.length && n < 80; n++) {
    const [rel, depth] = queue.shift();
    const abs = rel ? path.join(dir, ...rel.split('/')) : dir;
    const g = guessIn(abs, rel);
    if (g) return { url: `http://localhost:${g.port}`, port: g.port, why: g.why };
    if (depth >= 4) continue;
    let ents = [];
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { /* illeggibile */ }
    for (const e of ents.filter(x => x.isDirectory() && !x.name.startsWith('.') && !SKIP.has(x.name)).sort((a, b) => (a.name < b.name ? -1 : 1))) queue.push([rel ? `${rel}/${e.name}` : e.name, depth + 1]);
  }
  return null;
}

module.exports = { guess, guessIn, portIn };

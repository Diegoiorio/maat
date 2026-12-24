'use strict';
// Regole del progetto proposte dai file che ci sono già: gestore di pacchetti, formattazione, lint, TypeScript rigoroso,
// stile dei commit, guida per chi contribuisce. Le istruzioni per gli agenti (CLAUDE.md, AGENTS.md) non si ripetono:
// gli agenti le leggono già da soli. Solo letture. suggest(dir) → righe di testo («- …»), da mostrare già scritte
// nell'editor delle regole quando il progetto non ne ha.
const fs = require('fs');
const path = require('path');
const { L } = require('../media/i18n');

const has = (d, f) => fs.existsSync(path.join(d, f));
const anyOf = (d, list) => list.find(f => has(d, f)) || null;
const readText = f => { try { const st = fs.statSync(f); return st.isFile() && st.size < 256 * 1024 ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; } };
const readJson = f => { try { return JSON.parse(readText(f)); } catch { return null; } };

function suggest(dir) {
  const out = [];
  const pkg = readJson(path.join(dir, 'package.json')) || null;
  const deps = pkg ? { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) } : {};
  const pm = pkg && /^(pnpm|yarn|bun)@/.exec(String(pkg.packageManager || ''));
  const pmName = pm ? pm[1] : has(dir, 'pnpm-lock.yaml') ? 'pnpm' : has(dir, 'yarn.lock') ? 'yarn' : has(dir, 'bun.lockb') || has(dir, 'bun.lock') ? 'bun' : null;
  if (pmName) out.push(L('Usa {0} per installare e lanciare gli script (c\'è il suo file di blocco): non npm.', pmName));
  const prettier = anyOf(dir, ['.prettierrc', '.prettierrc.json', '.prettierrc.js', '.prettierrc.cjs', '.prettierrc.yaml', '.prettierrc.yml', 'prettier.config.js', 'prettier.config.cjs', 'prettier.config.mjs']) || (pkg && pkg.prettier ? 'package.json' : null);
  if (prettier) out.push(L('Formatta con Prettier e la configurazione del progetto ({0}).', prettier));
  const eslint = anyOf(dir, ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml']) || (pkg && pkg.eslintConfig ? 'package.json' : null);
  if (eslint) out.push(L('Il codice nuovo non deve aggiungere errori di ESLint ({0}).', eslint) + (pkg && pkg.scripts && pkg.scripts.lint ? ' ' + L('Controlla con lo script «lint».') : ''));
  if (has(dir, 'biome.json') || has(dir, 'biome.jsonc')) out.push(L('Formattazione e lint con Biome (biome.json).'));
  const tsc = readText(path.join(dir, 'tsconfig.json'));
  if (/"strict"\s*:\s*true/.test(tsc)) out.push(L('TypeScript in modalità strict: niente any e niente @ts-ignore nuovi.'));
  const py = readText(path.join(dir, 'pyproject.toml')) + readText(path.join(dir, 'setup.cfg'));
  if (/\[tool\.ruff/.test(py) || has(dir, 'ruff.toml') || has(dir, '.ruff.toml')) out.push(L('Python: il codice deve passare ruff con la configurazione del progetto.'));
  else if (/\[flake8\]/.test(py) || has(dir, '.flake8')) out.push(L('Python: il codice deve passare flake8.'));
  if (/\[tool\.black\]/.test(py)) out.push(L('Python: formatta con black.'));
  if (/\[tool\.mypy\]|\[mypy\]/.test(py) || has(dir, 'mypy.ini')) out.push(L('Python: i tipi devono passare mypy.'));
  if (has(dir, '.golangci.yml') || has(dir, '.golangci.yaml')) out.push(L('Go: il codice deve passare golangci-lint.'));
  if (has(dir, 'rustfmt.toml') || has(dir, '.rustfmt.toml')) out.push(L('Rust: formatta con cargo fmt.'));
  const commit = anyOf(dir, ['commitlint.config.js', 'commitlint.config.cjs', 'commitlint.config.mjs', 'commitlint.config.ts', '.commitlintrc', '.commitlintrc.json', '.commitlintrc.js']) || (pkg && pkg.commitlint ? 'package.json' : null);
  if (commit || deps['@commitlint/config-conventional']) out.push(L('Messaggi di commit nel formato Conventional Commits (feat:, fix:, …): c\'è commitlint.'));
  const ec = readText(path.join(dir, '.editorconfig'));
  if (ec) {
    const style = (/^\s*indent_style\s*=\s*(\w+)/m.exec(ec) || [])[1], size = (/^\s*indent_size\s*=\s*(\d+)/m.exec(ec) || [])[1];
    if (style) out.push(style === 'tab' ? L('Rientro con le tabulazioni (.editorconfig).') : L('Rientro di {0} spazi (.editorconfig).', size || '2'));
  }
  const contrib = anyOf(dir, ['CONTRIBUTING.md', '.github/CONTRIBUTING.md', 'docs/CONTRIBUTING.md']);
  if (contrib) out.push(L('Segui {0}.', contrib));
  return out.map(x => `- ${x}`);
}

// Una cache per cartella (le regole proposte non cambiano a ogni aggiornamento del pannello).
const cache = new Map();
function suggestCached(dir, ttlMs = 300000) {
  const c = cache.get(dir);
  if (c && Date.now() - c.at < ttlMs) return c.v;
  const v = suggest(dir);
  cache.set(dir, { at: Date.now(), v });
  return v;
}

module.exports = { suggest, suggestCached, _reset() { cache.clear(); } };

'use strict';
// Scenario builders: temporary git repositories for the end-to-end tests, with a tiny node:test suite.
// Every repository lives in its own parent folder, because Maat Studio puts the task worktrees next to the repository.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', windowsHide: true });
const write = (dir, f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };

const FILES = {
  'package.json': JSON.stringify({ name: 'e2e-shop', version: '1.0.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n',
  'README.md': '# e2e shop\n\nA tiny project used by the Maat Studio end-to-end tests.\n',
  '.gitignore': 'node_modules/\n*.log\n',
  'shared.js': "'use strict';\n// a file many tasks touch\nexports.label = 'base';\nexports.total = (a, b) => a + b;\nexports.tax = x => x * 0.22;\n",
  'src/app.js': "'use strict';\nconst shared = require('../shared');\nexports.run = () => shared.label;\n",
  'test/app.test.js': "'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst shared = require('../shared');\ntest('total', () => assert.strictEqual(shared.total(2, 3), 5));\n",
};

// A repository with a first commit on «main». root: an empty folder that will contain only this repository.
function initRepo(root, name = 'shop', extra = {}) {
  fs.mkdirSync(root, { recursive: true });
  const repo = path.join(root, name);
  if (fs.existsSync(repo)) throw new Error(`already exists: ${repo}`);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'e2e@example.invalid');
  git(repo, 'config', 'user.name', 'Maat E2E');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'config', 'core.autocrlf', 'false');
  for (const [f, s] of Object.entries({ ...FILES, ...extra })) write(repo, f, s);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'Initial commit');
  return fs.realpathSync.native ? fs.realpathSync.native(repo) : repo;
}

// The fake HOME: a Claude Code folder with Maat installed for the user, an empty Codex folder, a git identity.
function fakeHome(home) {
  const claude = path.join(home, '.claude'), codex = path.join(home, '.codex');
  for (const d of [path.join(claude, 'plugins'), path.join(claude, 'projects'), path.join(codex, 'sessions')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'maat@maat': [{ scope: 'user', version: '2.2.0', installPath: path.join(claude, 'plugins', 'cache', 'maat') }] } }, null, 2));
  fs.writeFileSync(path.join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ maat: { source: { source: 'github', repo: 'Diegoiorio/maat' } } }, null, 2));
  fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\temail = e2e@example.invalid\n\tname = Maat E2E\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
  return { claude, codex, gitconfig: path.join(home, '.gitconfig') };
}

module.exports = { initRepo, fakeHome, git, write, FILES };

// node scenario.js repo <root> [name]  |  node scenario.js home <dir>
if (require.main === module) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'repo') console.log(initRepo(a, b || 'shop'));
  else if (cmd === 'home') console.log(JSON.stringify(fakeHome(a)));
  else { console.error('usage: scenario.js repo <root> [name] | home <dir>'); process.exit(2); }
}

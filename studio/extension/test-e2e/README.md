# End-to-end tests

Two levels, both outside the normal suite (`extension/test/`) and outside the `.vsix` (`tools/build-vsix.py` packs a
whitelist). Nothing here talks to a real `claude` or `codex`, reads the real `~/.claude` or `~/.codex`, or touches your
VS Code profile: every run lives in a throwaway work folder.

## Level 1: the extension in a real VS Code

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/e2e.ps1            # all tests, work folder in %TEMP%
powershell -NoProfile -ExecutionPolicy Bypass -File tools/e2e.ps1 -Only "merge|revert" -Work C:\tmp\e2e-1
```

What the launcher does:

1. makes a work folder with a fake HOME (`home/`, with a fake `.claude/plugins` that has the maat plugin), a git
   config, a temporary repository on `main` (`repos/p1/shop`) and the fake agents in `bin/` (`claude.cmd`,
   `codex.cmd`);
2. starts VS Code with `--extensionDevelopmentPath=extension --extensionTestsPath=extension/test-e2e/runner.js`, a
   throwaway `--user-data-dir` and `--extensions-dir`, `--disable-extensions`, `--disable-workspace-trust`, and the
   environment pointed at the fake HOME (`USERPROFILE`, `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
   `GIT_CONFIG_GLOBAL`) plus `MAAT_STUDIO_E2E=1`;
3. waits (`-TimeoutSec`, default 600; on timeout it kills only the VS Code it started), prints one line per test and
   leaves `results.json` in the work folder. Exit code = number of tests not passed; 90+ = the harness could not run.

Options: `-Code <Code.exe>` (default: the per-user install), `-Only <regex>` (test names), `-StepMs` (pause between
the fake agent's phases, default 1200), `-Python <python.exe>`, `-Panel` (also builds the level-2 pages), `-Keep`.

`-PrivateCopy <dir>`: while the installed VS Code has an update waiting, a new instance refuses to start («Code is
currently being updated»). This option copies `Code.exe` and its version folder into `<dir>` once (about 1 GB) and
renames the update mutex in the copy's `product.json`. The installation is not changed.

Requirements: Windows, VS Code, git, Python 3. Python runs `agents/relay.py`, a console relay: the fake agent is a
Node script run by `Code.exe` itself (`ELECTRON_RUN_AS_NODE=1`, no separate Node needed), and `Code.exe` is a GUI
program that gets no terminal input without it.

### The fake agent (`agents/fake-agent.js`)

Answers the readiness probes (`auth status`, `login status`, `plugin list`) and then behaves like a session: it writes
the hook files (`.maat/studio/session.json`, `prompt.json`, `activity.json`), a Claude transcript or a Codex rollout
(`lib/transcripts.js`) and `.maat/status.json` through the phases plan → code → review → try → done, commits in its
worktree and stays open reading the terminal. Tags in the request choose the scenario:

| tag | effect |
| --- | --- |
| `[e2e:ok]` | the normal path (default) |
| `[e2e:question]` | waits in the plan phase with options until a line is typed in the terminal |
| `[e2e:red]` | the test it writes fails |
| `[e2e:error]` | stops with an error and exits 1 |
| `[e2e:shared=X]` | also rewrites line 3 of `shared.js` (two tasks with different X conflict) |
| `[e2e:slow]` | three times the pause between phases |
| `[e2e:hold]` | stays in the code phase |

It logs to its terminal and to `fake-agent.log` next to `results.json`.

### What the runner covers (`runner.js`)

Activation; contributed commands; engines ready; tree view; panel HTML (CSP, nonce, `ready` from the webview); spec
draft → task (worktree and branch); phases; terminal colour; running the tests; restore point and restore;
conversation search; merge into `main` and revert; a task waiting for you (attention badge, answer); red tests; an
agent error and removing the task; conflict foresight between two tasks on the same line; editor marks (decorations,
CodeLens with two tasks, `maatStudio.editorMarks` off and on); two attempts with two engines; targeted tests (related
test files first, then all); essential and full panel mode; update from main (clean with undo, and a conflict that
changes nothing); a second-agent review (the fake agent writes the reviewer JSON, findings become comments); a pull
request against a local bare remote and a mocked GitHub API (`MAAT_STUDIO_GH_API`, never the real GitHub); activity
texts in the current language; project and task folders in the file manager (`revealFileInOS` and the clipboard
intercepted: no Explorer window, the real clipboard untouched); and a model snapshot (`model-flow.json`) for level 2.

Confirmation dialogs are answered by the runner, which patches `vscode.window.show*Message` (same API object as the
extension) and records every dialog in `results.json`. The extension's test hooks: `_test` export (model, refresh,
onMessage, panel, tree, marks, foresight) and, only with `MAAT_STUDIO_E2E=1`, the record of posted and received panel
messages. The fake agents are `.cmd` files: they run through `lib/proc.js` like any `.cmd` agent (npm's `codex.cmd`).

## Level 2: the panel in a real browser

```bash
node test-e2e/panel-page.js --work <dir> --file         # pages to open from file://
node test-e2e/panel-page.js --work <dir> --wsl-paths    # same, for a Chrome running inside WSL (drive paths as WSL sees them)
node test-e2e/panel-page.js --work <dir> --serve        # also serves them on http://127.0.0.1:8737/
```

It builds model fixtures with the real `lib/model.js` from temporary repositories (`lib/fixtures.js`: 0, 3 and 30
tasks, plus a pair of attempts), takes `model-flow.json` from `<dir>` if a level-1 run left one there, gets the panel
HTML from the real `html()` of `extension.js` (with its CSP and nonce) and adds what VS Code would add: theme
variables (`panel/themes.js`, Dark Modern and Light Modern), the default webview styles, and a mocked
`acquireVsCodeApi` (`panel/vscode-mock.js`). Output: `<dir>/panel/fx-0.html`, `fx-3.html`, `fx-30.html`,
`fx-multi.html`, `fx-flow.html` and an `index.html`.

In the page:

- `?theme=dark|light`, `?go={"view":"board"}` (JSON for the panel's own navigation);
- `window.__e2e.sent` — every message the panel posted; `__e2e.errors` — uncaught errors; `__e2e.setTheme('light')`;
  `__e2e.reset()`;
- `window.__e2eAudit()` — horizontal overflow, clipped and overflowing text, overlapping elements, WCAG contrast,
  very small fonts, interactive elements without a name.

The mock answers like the extension where the panel needs data (model, files, conversation search, timeline) and
answers any other action with a toast, so a click is visible. Drive it with Chrome DevTools (MCP or by hand): every
tab, task details, Ctrl+K, the board's drag and drop (the MCP `drag` tool does not fire HTML5 drag events: dispatch
`dragstart`/`dragover`/`drop` with a `DataTransfer`), keyboard only, widths 360/480/800/1280, both themes, a
Lighthouse accessibility audit and a performance trace on `fx-30.html`.

## Screenshots for the README and the walkthrough

```bash
node test-e2e/screenshots.js --work <dir> --lang en   # and --lang it; add --win-paths for a Windows browser from WSL
```

Builds a small sample project (`shop-demo`, five tasks in different phases, one waiting for a permission, one with
green tests after two automatic fix rounds) with the real `lib/` code, and writes one page of the real panel per
screenshot in `<dir>/<lang>/`, with `shots.json` listing them. The temporary paths are replaced by `~/code`.
Capture them at 1440×900, dark theme, with a headless browser and a throwaway profile, for example
`msedge --headless=new --user-data-dir=<tmp> --window-size=1440,900 --virtual-time-budget=5000 --screenshot=<png> <url>`,
and copy the PNGs to `media/screenshots/<lang>/` (they are in the `.vsix`: the walkthrough shows them).

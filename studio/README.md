# Maat Studio (beta)

> **Beta.** Maat Studio is a preview: it is versioned and released separately from Maat (tags `studio-v*`), and
> Maat works fine without it. Expect rough edges and changes between versions. The interface is in **English** and
> **Italian** (setting `maatStudio.language`).

A VS Code extension that runs a coding agent (Claude Code, or Codex in beta) on several changes at once, each in its own
git worktree, and puts the whole [Maat](../README.md) loop in one panel: write a better spec with Claude's questions,
follow each task through its phases, see what is waiting for you, which files more than one task touches, the tests,
and merge in the right order.

## Install

One command. Copy it into a terminal:

| System | Command |
|---|---|
| **Windows** (PowerShell) | `irm https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.ps1 \| iex` |
| **macOS and Linux** | `curl -fsSL https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.sh \| sh` |

What it does, in order:

1. Checks **VS Code**. If it is missing it asks *«Install it now with winget?»* (Windows) or *«with Homebrew?»* (macOS);
   otherwise it tells you where to download it and stops.
2. Checks **Git** (2.38 or later). If it is missing or old it asks to install it (winget, Homebrew or apt-get); if you
   say no, it warns you and goes on.
3. Downloads the latest Maat Studio release and installs it into VS Code. Nothing else on your machine changes.
4. Opens VS Code and prints the next steps.

Without the script: download the `.vsix` from the [Releases](https://github.com/Diegoiorio/maat/releases) (tags
`studio-v*`) and use *Extensions → … → Install from VSIX…* in VS Code.

## Your first merged task in 5 minutes

1. **Setup.** In VS Code the Maat Studio **Setup** page opens by itself (otherwise: `Ctrl+Shift+P` → *Maat Studio:
   Open*). Press **Set up Claude Code automatically**: it installs the Claude Code extension and the Maat plugin (for
   your user, no project file changes) and opens the browser to sign in. Signing in is the only step you do yourself.
2. **Project.** The folder open in VS Code is already a project; **+ Project** adds others. If something is missing
   (Git, the test command, a setting), the project's **Overview** shows the **Needs fixing** box: press **Fix
   everything automatically**.
3. **Spec.** Press **New spec** (or `n`), choose **Write with the guide** and say what you want, even in one line. Then
   **Ask me the questions**.
4. **Answer.** Claude reads the code and asks only what it needs. Each question shows why Claude asks, the choices with
   what each one means and the recommended one; **You decide** and **Not sure: pick the safest** are always there.
   Press **Send to Claude →**.
5. **Start.** Claude writes the complete spec. Read it and press **Create worktree and start**: a **task** is born,
   with its own branch and folder.
6. **Merge.** When the task is **Done** and its tests are green, press **Merge…**. Maat Studio simulates the merge
   first; **Undo merge…** takes it back.

Stuck at any point? Every view and section has a **?**, and **F1** opens the **Help**: views, legend of colours,
glossary, shortcuts and common problems, with search.

## What you'll see

- **All projects** (home): a ring with the average completion, the **next move** waiting for you, what each agent is
  doing right now.
- **Your to-do**: everything waiting for a move from you, each with the button that resolves it. **One at a time**
  (`Space`) shows them one per screen.
- **Project tabs**: Overview, Specs, Tasks, Board, Merge, Activity and more. The panel starts in **Essential** mode
  (fewer tabs); the switch in the header turns on **Full**.
- **Task details**: phase, tests, changed files (⚑ the ones to look at first), history with restore points, replay,
  and the comparison when there are several proposals.
- **Colours**: blue the agent is working, yellow your turn, red stopped, green ready or done, cyan to choose among
  proposals. The full legend is in the Help.
- **In VS Code**: a coloured bar next to lines a task is changing, a CodeLens where two tasks touch the same code, a
  status bar item and the **Tasks** view in the sidebar, notifications when it's your turn.

## Troubleshooting

| Problem | What to do |
|---|---|
| **Git missing or too old** | Install Git 2.38 or later from https://git-scm.com, then press **Check again** on the Setup page. |
| **Engine missing or not signed in** | Setup page → **Set up … automatically** on the engine you want; it signs you in from the browser. Codex needs a ChatGPT account and Maat 2.2.0 or later. |
| **No test command** | Overview → **Needs fixing** → **Fix everything automatically**: it recognises the command from the project and tries it. If it can't, **Choose the command…** once. |
| **VS Code has an update pending** | Restart VS Code, then try again: installing extensions can fail until the update is applied. |
| **Windows: the agent doesn't start** | If `claude` or `codex` is a `.cmd` file, set its full path in the settings **Claude Path** or **Codex Path** (search «Maat Studio» in the Settings). |
| **A task is «Stuck?» for many minutes** | Usually the agent is asking for a permission in the terminal: **Open the terminal**, choose with the arrows and Enter. |
| **«Stopped» after VS Code restarts** | The session closed, the work didn't: **Resume the conversation**. |

**Updates** are not on the VS Code Marketplace yet. Once a day the extension checks the Releases and offers to update
when a new version is out; *Maat Studio: Check for updates* checks right away, and the `maatStudio.updates` setting
turns the check off.

## Requirements

- VS Code 1.85 or later, Git 2.38 or later.
- Claude Code (the VS Code extension) with a Claude account; the Claude microphone needs a claude.ai sign-in.
- Maat 2.1.0 or later; with **Codex** as the engine (beta, `maatStudio.engine`), Maat 2.2.0 or later and the Codex CLI
  with a ChatGPT sign-in.

## Beta status

| | |
|---|---|
| **Tested automatically** | The extension logic against a fake VS Code and a fake `claude` (Node test runner, Linux and macOS); the install scripts against fake VS Code and Git (`install.sh` on Linux and macOS, `install.ps1` on Windows). |
| **Tried for real** | Windows only: an integration test in a real VS Code, and short manual sessions with real Claude Code. |
| **Not verified yet** | macOS and Linux with a real VS Code; the full first-run flow on a clean machine; the Claude microphone outside Windows. |
| **May change** | Commands, settings, the panel layout and the files written under `.maat/`. |

Please report problems in the [issues](https://github.com/Diegoiorio/maat/issues), with "Maat Studio" in the title.

## Development

Plain JavaScript, no build step and no npm dependencies.

```sh
cd studio/extension && node --test test/*.test.js   # tests (Linux or macOS: they use sh scripts)
python studio/tools/build-vsix.py          # package -> studio/dist/maat-studio-<version>.vsix
```

The Italian user guide is in [extension/README.md](extension/README.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## License

MIT, like Maat.

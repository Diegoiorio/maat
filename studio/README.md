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
- **Attachments**: a spec can carry screenshots and files for the agent (paste with Ctrl+V, "Choose files…", or drag
  them while holding Shift). They stay out of git.
- **Ask for a change**: after you try a done task, tell the agent what to change, with screenshots, in the same task;
  an already merged task gets a new one.
- **Colours**: blue the agent is working, yellow your turn, red stopped, green ready or done, cyan to choose among
  proposals. The full legend is in the Help.
- **In VS Code**: a coloured bar next to lines a task is changing, a CodeLens where two tasks touch the same code, a
  status bar item and the **Tasks** view in the sidebar, notifications when it's your turn.

## Screenshots

Sample data, dark theme. The same views exist in Italian (`extension/media/screenshots/it/`).

**Flow**: one row per task, its phases from left to right; the badges say what each task is doing and who it is waiting
for. ↻ 2 on the first task: its tests went green after two automatic fix rounds.

![The Flow tab with five tasks in different phases](extension/media/screenshots/en/1-flow.png)

**Task details**: summary, tests and the merge simulation, with the button to merge.

![A finished task with green tests, ready to merge](extension/media/screenshots/en/2-task-tests.png)

**A permission in the panel**: when Claude asks to run a command, the panel shows the command with **Yes, go ahead** and
**No**, so you do not have to look for it in the terminal.

![Claude asks permission to run npm install: the command and the buttons in the panel](extension/media/screenshots/en/3-permission.png)

**New spec**: write what you want with the guide, then let Claude ask you the questions, brainstorm, or start the task.

![The spec editor with title, goal, behaviour and acceptance criteria](extension/media/screenshots/en/4-new-spec.png)

**All projects**: the average completion, the next move waiting for you, what each agent is doing right now.

![The home view with the project ring and the next move](extension/media/screenshots/en/5-home.png)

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

## Restore points: what they guarantee

Before every turn of an agent (start, resume, message, answers, review comments) Maat Studio saves a **restore point**
of the task's folder: tracked and untracked files, not the ignored ones. **Go back** puts the folder as it was, after
saving a point of the current state, so going back can itself be undone.

- **Guaranteed**: a point before each turn Maat Studio starts. If it cannot be saved you choose «Retry», «Continue
  without a point» or «Cancel»; nothing starts until you choose.
- **Messages typed in the Claude Code terminal** get their point from a `UserPromptSubmit` hook before Claude reads
  them. If the hook fails, Maat Studio saves a point as soon as it notices and marks it «after the start of the turn»:
  it may already contain some of the agent's changes. The history says so.
- **Not covered**: messages typed in a Codex terminal (Codex has no such hook), agents not started by Maat Studio,
  ignored files (`node_modules`, build output, `.env` if ignored), the content of nested repositories, and anything
  outside the task's folder (databases, other folders, pushed commits).

## Security and privacy

- Maat Studio runs `git`, the test command you chose and the agent (`claude` or `codex`) in your repositories, with
  your user's permissions. It does not run in Restricted Mode: trust the workspace first.
- The programs it starts are chosen by machine settings (`maatStudio.claudePath`, `maatStudio.codexPath`), never by a
  workspace's settings.
- It never pushes, deletes a task or merges without a confirmation. It does not send telemetry. Network access: the
  update check (GitHub Releases), GitHub Issues and pull requests when you open them, and the dictation you choose
  (the browser's speech recognition: on this PC with Chrome 139 or later once its language pack is downloaded,
  otherwise the browser's online service, Google for Chrome and Microsoft for Edge; or OpenAI with your own API key,
  stored in VS Code's secret storage).
- It reads the agents' local transcripts (`~/.claude/projects`, `~/.codex/sessions`) without changing them.
- Its own files inside your projects (`.maat/`, `maat-studio/` in the Git folder) are never written, deleted or read
  for the agent through a symbolic link, a junction or a hard link: a repository may contain them. A link swapped in
  the milliseconds between the check and the write is the remaining limit.
- An answer from the panel to a permission prompt is sent only after re-reading the current request; «Yes» always
  means «this time only». Publishing to production asks for an explicit confirmation and runs only the commit that was
  confirmed, already published to DEV; Maat Studio cannot verify what the server actually runs.

## Known limits

- One window at a time per project is the tested case; with several windows each one checks and notifies.
  Merges, publishing and pulls are locked across windows.
- Publishing runs in the project folder (not in an isolated copy): untracked files are not checked. DEV records
  written before 0.18.5 do not count for production: deploy to DEV again.
- An answer to several questions stops if the request changes between keys: finish it in the terminal.
- The panel shows tokens, not money.
- Codex support is beta (see above for the restore-point limit).
- The day view is rebuilt from status changes seen while the panel was running.

## Uninstall

Uninstall the extension from VS Code's Extensions view. Your code and branches stay as they are. What remains, to
delete by hand if you want:

- task folders next to each project (`<project>-<task>`, git worktrees: remove them with `git worktree remove`, or
  from Maat Studio before uninstalling) and their branches;
- `maat-studio/` inside each repository's git folder (task list, drafts, history) and the restore points, kept as git
  refs under `refs/maat-studio/` (list them with `git for-each-ref refs/maat-studio/`);
- `.maat/` inside task folders (excluded from git through `info/exclude`);
- the dictation window's browser profile in the temporary folder (`maat-studio-voce`);
- Maat itself, if «Set up automatically» installed it: `claude plugin uninstall maat@maat --scope user`.

## Requirements

- VS Code 1.85 or later, Git 2.38 or later.
- Claude Code (the VS Code extension) with a Claude account; the Claude microphone needs a claude.ai sign-in.
- Maat 2.1.0 or later; with **Codex** as the engine (beta, `maatStudio.engine`), Maat 2.2.0 or later and the Codex CLI
  with a ChatGPT sign-in.

## Compatibility

| Component | Supported | How it is checked |
|---|---|---|
| VS Code | 1.85 or later | Automatic tests against a fake VS Code; an integration test in a real VS Code on Windows |
| Node | The one inside VS Code (no separate install) | The extension logic runs in CI on Node 18, 20, 22 and 24 (Linux) and 20 (macOS) |
| Operating system | Windows 10/11, macOS, Linux | CI: logic on Linux and macOS, `install.ps1` on Windows, `install.sh` on Linux and macOS. Used for real: Windows |
| Git | 2.38 or later | Every test uses real Git |
| Claude Code (default engine) | The VS Code extension, or the `claude` CLI, signed in | A fake `claude` in tests; manual sessions with real Claude Code on Windows |
| Codex (beta) | The Codex CLI, signed in with ChatGPT | A fake `codex` in tests; not yet tried end to end with the real CLI (manual checklist in the release notes) |
| Maat | 2.1.0 or later with Claude Code; 2.2.0 or later with Codex | Checked at start-up; «Set up automatically» installs it for the user |
| GitHub CLI (`gh`) | Optional | Pull requests and issues go through the GitHub API, with the token from `GH_TOKEN`, Git's credential helper or `gh auth token` |
| Test and deploy commands | Yours, run by the system shell (`sh` on macOS and Linux, `cmd.exe` on Windows) | Real commands in tests on Linux and macOS |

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

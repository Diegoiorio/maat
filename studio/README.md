# Maat Studio (beta)

> **Beta.** Maat Studio is a preview: it is versioned and released separately from Maat (tags `studio-v*`), and
> Maat works fine without it. Expect rough edges and changes between versions. The interface is in **Italian** only
> for now.

A VS Code extension that puts the whole [Maat](../README.md) loop in one panel: write a better spec with guidance and
Claude's questions, then follow each task Claude Code works on in its own git worktree — Maat phases, progress, who is
waiting for you, files touched by more than one task, tests, merge simulation and merge order.

## Install

One command. It installs the extension into VS Code, offers to install VS Code and Git if they are missing, and opens
VS Code at the end:

- **Windows** (PowerShell): `irm https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.ps1 | iex`
- **macOS and Linux**: `curl -fsSL https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.sh | sh`

On first start the **Benvenuto** (welcome) page checks the three things Maat Studio needs and sets them up with one
button, **Configura automaticamente**: the Claude Code extension, your Claude sign-in (the only step you do yourself, in the
browser) and Maat, installed for your user (`--scope user`, no project file changes).

Without the script: download the `.vsix` from the [Releases](https://github.com/Diegoiorio/maat/releases) (tags
`studio-v*`) and use *Extensions → … → Install from VSIX…* in VS Code.

**Updates** are not on the VS Code Marketplace yet. Once a day the extension checks the Releases and offers
**Aggiorna** (update) when a new version is out; *Maat Studio: Cerca aggiornamenti* checks right away, and the
`maatStudio.updates` setting turns the check off.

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
cd studio/extension && node --test test/   # tests (Linux or macOS: they use sh scripts)
python studio/tools/build-vsix.py          # package -> studio/dist/maat-studio-<version>.vsix
```

The Italian user guide is in [extension/README.md](extension/README.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## License

MIT, like Maat.

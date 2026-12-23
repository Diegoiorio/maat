# Maat Studio changelog

Maat Studio is versioned separately from Maat; its releases are tagged `studio-vX.Y.Z`. All versions so far are
**beta** (preview).

## 0.12.0

- **Codex** as an alternative engine (beta): choose Claude Code or Codex on the welcome page (`maatStudio.engine`). Tasks
  and specs run in the Codex CLI with Maat's skills (Maat 2.2.0); *Prepara tutto* installs the Codex extension, opens
  the ChatGPT sign-in and installs Maat in Codex. Claude Code stays the default and is unchanged.

## 0.11.0

- One-command install: `install.ps1` (Windows) and `install.sh` (macOS, Linux). They find VS Code even when `code` is
  not on the PATH, offer VS Code and Git when missing, install the latest `.vsix` from the Releases and open VS Code.
- Updates without the Marketplace: a daily check of the Releases with an **Aggiorna** button, the command
  *Cerca aggiornamenti* and the `maatStudio.updates` setting.
- Publisher id is now `diegoiorio` (the extension id becomes `diegoiorio.maat-studio`); marked as preview.

## 0.10.0

- **Benvenuto** page, opened on first start when something is missing: Claude Code, Claude sign-in and Maat, each
  checked automatically, and one **Prepara tutto** button. A VS Code walkthrough with the same steps.

## 0.9.0

- **Prepara tutto**: installs the Claude Code extension if missing, opens the Claude sign-in in the browser and waits,
  then installs Maat for the user (`--scope user`). Sign-in check in the environment panel.

## 0.8.0

- The Claude Code microphone in every text field: a dedicated session whose `UserPromptSubmit` hook passes the
  dictated text to the field and blocks the prompt, so the model never reads it.
- Specs can be written as one single text or by sections; the last choice is remembered.

## 0.7.0 – 0.7.1

- Talk to Claude: a microphone button that brings you to the task's Claude session (`/voice`); dictation hints.

## 0.6.0

- *Fatti consigliare*: Claude compares two alternative implementations read-only and recommends one.

## 0.5.0

- A second proposal for the same request, run in parallel, with side-by-side comparison; UX review.

## 0.4.0

- *Una alla volta*: the things waiting for you, one at a time, handled in place.

## 0.3.0 – 0.3.1

- Live view, day summary, next move, report, search, rules, fewer clicks.

## 0.2.0

- Spec studio with guidance, answers in the panel, progress and tests.

## 0.1.0

- First version: task diagram, one worktree and one Claude terminal per task, shared files, merge simulation and
  merge.

# Maat Studio changelog

Maat Studio is versioned separately from Maat; its releases are tagged `studio-vX.Y.Z`. All versions so far are
**beta** (preview).

## 0.14.0

- **A real microphone in every field**: click 🎙, speak, click again (or press Enter) and the text lands in the field.
  Esc cancels. The field pulses red while listening and turns blue while transcribing; the status bar says the same.
- **Three providers, chosen in Configurazione** (block «🎙 Microfono nei campi», setting `maatStudio.dictation`):
  - **Claude**: Claude Code's own dictation, driven in *tap* mode inside a hidden session. No terminal to hold keys in;
    the dictated text goes to the field and is never sent to the model (no tokens). Needs a claude.ai sign-in.
  - **OpenAI**: records on your computer and sends the audio to `gpt-transcribe` with your API key, kept in VS Code's
    secret storage (or `OPENAI_API_KEY`). Recording uses Windows' own audio API; elsewhere sox, arecord or ffmpeg.
  - **Windows**: presses Win+H for you, so Windows dictation types straight into the field. Free; the fallback on Windows.
  - VS Code dictation (editor beside the panel) stays available.
- **Automatic by default**: follows the default engine (Claude → Claude's microphone, Codex → OpenAI). If that one
  cannot be used, it falls back to Windows dictation (VS Code dictation elsewhere) and says why. A failure offers
  «Riprova», the fallback, or changing the key.
- If the hidden Claude session stops on a question at start-up, its window is shown instead of waiting silently.

## 0.13.0

- **Configurazione** page, always in the sidebar with the engine in use and a green/amber dot. Claude Code and Codex
  sit side by side, each with its steps, its state and its own *Configura … automaticamente*. One engine is enough.
- The **engine in use** shows as a tag in the project header. With only one engine ready, that one is used; with both
  ready, the panel asks once which one is the default. It can be changed from Configurazione at any time.
- Safe switching: you cannot switch to an engine that is not configured (the panel offers to configure it first). If the
  chosen engine stops working and the other is ready, the other is used and the panel says so. A task or draft is only
  resumed with the engine it started with; if that one is gone, the panel says so and offers to configure it again.
- An engine whose program is gone no longer counts as ready because of an old successful sign-in.
- **Claude's microphone** works with Claude Code 2.1.3xx: it no longer passes `--no-session-persistence`, which now only
  works with `--print` and made the session exit with code 1. If the microphone terminal still closes with an error
  right away, the panel says why and offers a way out: *Accedi a Claude* when the sign-in is missing, otherwise
  *Riprova*, *Usa la dettatura di VS Code* or *Apri il registro*.
- The Claude sign-in is read correctly again: Claude Code 2.1.3xx prints `auth status` as multi-line JSON, which left
  the step on *da verificare*. *Ricontrolla* now checks the right engine and says what it found.

## 0.12.0

- **Codex** as an alternative engine (beta): choose Claude Code or Codex on the welcome page (`maatStudio.engine`). Tasks
  and specs run in the Codex CLI with Maat's skills (Maat 2.2.0); *Configura automaticamente* installs the Codex extension, opens
  the ChatGPT sign-in and installs Maat in Codex. Claude Code stays the default and is unchanged. Each task and draft keeps
  the engine it started with, so switching engine never resumes a Claude session with Codex or the other way round.
- Choosing the **test command** is now a pick list: what the project suggests first, each command with the reason
  (also in subfolders, for monorepos), then examples, a free command and *Riconoscilo da solo*. PlatformIO projects get
  `pio test -e native`.
- **Deleting a draft** spec: a trash icon next to each draft in the project list and on its card, *Elimina questa bozza*
  at the end of the writing area and *Elimina* in the footer, which no longer overlaps the main button.
- The 🎙 is now always visible (faint) in every field you can dictate into, and one click starts dictation.
- Welcome page: the button is now **Configura automaticamente** (was *Prepara tutto*). The sign-in step says
  *sto controllando…* with a spinner while it checks, and *da verificare* with a *Ricontrolla* button when Claude Code's
  answer cannot be read; before, it showed *controllo…* forever and checked again on every refresh.
- **Annulla l'unione** (rollback) on tasks merged by the panel: one new commit that takes the task's changes out
  (`git revert -m 1` of the merge commit). The history stays. With conflicts it stops and changes nothing, and it refuses
  on a dirty folder. Merged tasks now stay listed after *Togli worktree e ramo*, so they can still be undone.
- **Ricevi / Invia** next to the branch, with the commits to receive and send. Push asks first and says where it goes;
  pull is `--ff-only`. Both run in a terminal, so Git shows credentials and errors itself. With no remote, VS Code
  publishes the branch.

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

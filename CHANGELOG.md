# Changelog

## 2.0.2 — progress file

- `/maat:change` keeps `.maat/status.json` current when the file already exists: step, state, the open question with its
  options, the files it expects to touch, the local address of the application. A tool can then show where each change
  is. Without the file nothing changes.

## 2.0.1 — the record outside `.claude/`

- `/maat:change` writes its record in `.maat/` at the root of the project. Claude Code protects `.claude/` and asked for a
  confirmation to write there: in a non-interactive session the record was not written at all. Seen on the first real run
  of 2.0.0.

## 2.0.0 — a lighter Maat

A new design. Recent Claude models already write good code on their own, so Maat keeps only what is worth its time on
delicate changes, inside the normal Claude Code session:

- `/maat:change`: a short plan, code and tests, an independent review, a real try of the change, a one-page record;
- `/maat:review`: the independent review on its own, of any change;
- a smaller guard: it asks for a confirmation before commands that cannot be undone or that leave the machine, and asks on
  every command when it cannot run. It reads the production rules of a 1.x `.claude/maat.json`.

Removed: the full cycle and its driver, spec and plan formats, tests proven red, counterproofs, sign-off, `/maat:setup`,
`maat-doctor`, the WSL test copy and the configuration of modules. Maat 1.x is on the `maat-1.x` branch; its last version
is `v1.10.0`. How to stay on it: README, «Coming from Maat 1.x».

The history of the 1.x versions is in the `CHANGELOG.md` of that branch.

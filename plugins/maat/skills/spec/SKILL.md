---
name: spec
description: Turns a rough idea into a complete specification before any code - reads the code involved, asks the questions that change the result (as many as the chosen depth), can propose alternative approaches, and writes the specification to a file.
argument-hint: "<the idea, or the path of a file that describes it>"
disable-model-invocation: true
---

# From an idea to a specification

The input: $ARGUMENTS

(If the line above is empty or shows a placeholder, as in Codex, the input is the user's message that started this skill.)

The aim is a specification that a developer, or `/maat:change`, can implement without guessing: what is wanted, why, what
must happen, how we will know it works, what is out of scope. **Do not write or change code**: read only. Write to the user,
and write the specification, in the language of the input.

If the input is the path of a file, read it. It may start with a block like this:

```yaml
---
depth: medium        # minimal | medium | deep
mode: questions      # questions | brainstorm
---
```

Without it: `depth: medium`, `mode: questions`. If the user says otherwise in the chat, the chat wins.

## Progress file

If a `status.json` exists next to the input file, a tool is showing this work (for example Maat Studio). Keep it current:
overwrite it at each step, when you wait for the user, and when you stop. Do not create it if it does not exist.

```json
{"step": "read", "state": "running", "note": "one short line"}
```

- `step`: `read`, `ideas`, `questions`, `write`, `done`. `state`: `running`, `waiting`, `stopped`, `done`.
- When you wait, add `questions`: a list of `{"id", "text", "why", "options": [{"label", "detail", "recommended"}], "multi"}`.
  `why` is one line on what the answer changes; `options` may be empty for an open question. In brainstorm mode add `ideas`:
  a list of `{"title", "detail", "pros", "cons", "recommended"}`. Add `suggestions` on the input itself: a list of
  `{"kind": "missing" | "vague" | "risk" | "idea", "text"}`.
- Ask the same things in the chat, **as plain text, not with an interactive question tool**: the answer may arrive typed, or
  as a line telling you to read an `answers.md` file next to the input. Read that file when you are told to.
- At the end write `{"step": "done", "state": "done", "note": "…"}`.

## 1. Read

Read the input and the code it involves: the files, the data, who uses that code, how similar things are done in this
project. Note what the code already answers, so that you do not ask it.

## 2. Ideas (only with `mode: brainstorm`)

Propose 3 to 5 approaches that are really different (not variations of one), each with what it costs, what it gives and
what it risks, and say which you recommend and why. Wait for the user: they may choose one, combine some, or reject all.

## 3. Questions

Ask only what changes the result and the code does not answer. How many depends on `depth`:

- **minimal**: only what you cannot do without, to understand what is asked. Often zero to three questions.
- **medium**: also the edge cases, errors and empty states, existing data, permissions, the texts the user will see,
  compatibility. Usually three to seven.
- **deep**: also question the request itself: alternatives, risks, what was not considered, whether a smaller change would
  reach the same goal. Up to about ten, offering alternatives as options.

Group them in one round; ask a second round only if an answer opens a new choice. For each question give the options you
see and recommend one, so that the user can answer quickly; an unanswered question is decided by you, with the recommended
option, and listed as such in the specification. Point out vague words, missing out-of-scope, and areas that touch money,
permissions, personal data, deletion or a database schema.

## 4. Write

Write `spec.md` next to the input file (if the input was text, write `.maat/spec-<short-name>.md` at the root of the
project), at most two pages:

- `# Title`
- **Goal**: why, for whom.
- **What must happen**: the behaviour, with concrete cases («when… then…»), including errors and empty states.
- **Acceptance criteria**: a checklist (`- [ ] …`), each one verifiable with a yes or a no.
- **Out of scope**.
- **Constraints and notes**: what the code imposes, files and data involved.
- **Delicate areas**, if any: the plan of `/maat:change` must stop for approval.
- **Decisions**: each question with the answer, marking those you decided.
- **Open points**: always present; «none» only if it is true.

Close with a short message: the path of the file, what you decided on your own, and that `/maat:change <path>` can start
from it.

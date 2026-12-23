---
name: change
description: Makes one delicate change under control - short plan, code and tests, independent review, real use, one-page record.
argument-hint: "<what you want to change, or the path of a file that describes it>"
disable-model-invocation: true
---

# A change under control

The request: $ARGUMENTS

(If the line above is empty or shows a placeholder, as in Codex, the request is the user's message that started this skill.)

Five steps, in this conversation. The aim is a change that works, not paperwork: if a step has nothing to say, one line is
enough. Write to the user, and write the record, in the language of the request.

## Progress file

If `.maat/status.json` exists when you start, a tool is showing this change's progress (for example Maat Studio). Keep the
file current: overwrite it when a step starts, when you finish a point of the plan, when you wait for the user, and when you
stop. Do not create it if it does not exist. One line of JSON is enough:

```json
{"step": "plan", "state": "running", "note": "one short line, in the language of the request", "now": "what you are doing right now"}
```

- `step`: `plan`, `code`, `review`, `try`, `done`. `state`: `running`, `waiting`, `stopped`, `done`. Keep the other fields
  you wrote before, unless they are no longer true.
- If the file has `depth` when you start, it sets how many questions the plan asks: `minimal` only what you cannot do
  without, `medium` also edge cases, errors, existing data and permissions, `deep` also alternatives and risks of the
  request itself. Without it, as below.
- When you wait for the user, add `questions`: a list of `{"id", "text", "why", "options": [{"label", "detail",
  "recommended"}], "multi"}`, and ask the same in the chat **as plain text, not with an interactive question tool**: the
  answer may arrive typed, or as a line telling you to read `.maat/studio/answers.md`.
- In the plan, add `files` with the paths you expect to touch (relative to the repository, with `/`), `delicate` (one word) if the change touches money,
  permissions, personal data, deletion or a database schema, and `todo`: the points of the plan, as `{"text", "done"}`.
  Mark them done as you go.
- When you run the tests, add `tests`: `{"passed", "failed", "note"}`, with the counts as numbers.
- During the real use, if the application runs at a local address, add `preview` with it.
- Before the record, set `step` and `state` to `"done"` and add `summary` (two or three lines: what was done and how it
  was verified), keeping the other fields: the plan, the files and the test counts stay visible to the user.

If the request is a small change with no consequences (a text, a colour, a rename), say that it does not need this command,
make it, test it, and stop there.

## 1. Plan

Read the code involved before writing. Note `git status --short`: what was already modified is not yours. Then write in the
chat, at most half a page:

- **What changes**, and in which files.
- **What can break**: who else uses this code, what happens to existing data, who must not be able to do this.
- **How we will know it works**: for each thing requested, the test or the action that shows it.
- **Open choices**, only those that change the result and that the code does not answer.

**Wait for the user's approval** if there is an open choice, or if the change touches money, permissions, personal data,
deletion, a database schema, or something hard to undo. Otherwise go on without asking.

## 2. Code and tests

Write the code as you normally would, following the project's own rules. For each behaviour requested add or update a test,
in the way the project already does; fix a defect starting from a test that shows it. When you simulate an answer (an API, a
database), **copy its shape from the real code**, not from memory. Run the tests of the parts you touched.

If you discover that the plan is wrong, say so and correct it. Ask again only if the choice belongs to the user.

## 3. Independent review

Follow the `review` skill of this plugin (`${CLAUDE_PLUGIN_ROOT}/skills/review/SKILL.md`; in Codex `../review/SKILL.md`
from this file), steps 1 to 4, on your change. Fix the confirmed serious defects, and
the minor ones that cost little; run the tests again. If you fixed a serious defect launch **one** more reviewer, on the
corrections only. Do not go beyond two rounds: what is still open goes to the user.

## 4. Real use

Green tests are not enough: they can share the same wrong assumption as the code. **Use the change as a person would**, in the
project's development environment: open the page and do the operation, call the API, run the command, with realistic data and
at least one case that must be refused or that fails. Look at the result, not only at the exit code.

If you cannot (no browser, no credentials, environment off), do not replace it with another test and do not say it works:
write in the record the exact steps the user has to do. Never try on production.

If you find a defect, fix it, run the tests and try again.

## 5. Record

Write `.maat/<YYYY-MM-DD>-<short-name>.md` at the root of the project (not under `.claude/`, which Claude Code protects), one page at most:

- **Request**, in the user's words, and the choices the user made.
- **What was done**, with the files.
- **Review**: defects found, how each one ended.
- **Tests and real use**: what was run or done, and what was seen.
- **Not verified**: always present; «nothing» only if it is true.

Do not commit, push or deploy unless the user asks. Close with a short message: does it work, what the review and the real
use found, what is not verified, the path of the record.

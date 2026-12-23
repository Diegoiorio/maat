---
name: review
description: Independent review of a change by an agent that did not write it, looking only for real defects. Use after writing delicate code (payments, permissions, data, migrations) or when the user asks for a second opinion on the current changes.
argument-hint: "[what the change must do] [commit range, if already committed]"
---

# Independent review

The user's input: $ARGUMENTS

(If the line above is empty or shows a placeholder, as in Codex, the input is the user's message that started this skill.)

1. **Find the change.** By default everything not committed: `git status --short`, `git diff HEAD`, and the untracked
   files. If the user names commits, that range. If the folder also holds changes that belong to something else, list the
   files that count. Nothing to review: say so and stop.
2. **Find the request.** What the user wrote, or the record in `.maat/`, or this conversation. If you cannot tell
   what the change is for, ask: without a request a review can only guess.
3. **Launch one reviewer agent**, in the foreground: in Claude Code the `maat:reviewer` agent; in Codex a subagent whose
   instructions are the file `agents/reviewer.md` of this plugin (`../../agents/reviewer.md` from this file), without
   its front matter. If no separate agent can be started, tell the user: a review of your own work is not independent.
   Give it the request in the user's words, the plan if there is
   one, and how to see the change (range or list of files). **Do not give it your opinion of the code, nor what you think
   is risky**: it must look with its own eyes.
4. **Check every defect** by opening the code. A reviewer can be wrong: discard what does not hold and say why.
5. **Report** the confirmed defects, the most serious first, each with the situation in which it fails; then what was not
   verified. Do not fix anything unless the user asked you to, or `/maat:change` is running.

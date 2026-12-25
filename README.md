<p align="center">
  <img src="plugins/maat/assets/maat-logo-orizzontale-chiaro.svg" alt="Maat — Multi-Agent Assurance Toolkit" width="360">
</p>

# Maat — Multi-Agent Assurance Toolkit

[![CI](https://github.com/Diegoiorio/maat/actions/workflows/ci.yml/badge.svg)](https://github.com/Diegoiorio/maat/actions/workflows/ci.yml)

**Controlled AI development for Claude Code and Codex.**

Maat is a small plugin for Claude Code (and, in beta, for OpenAI Codex) for the changes where one mistake costs a lot: payments, permissions, personal data,
migrations, deletion. It adds three things to the way you already work with Claude Code:

- **a short plan** you can approve before the code is written;
- **an independent review**, by an agent that did not write the code and does not know what its author thinks;
- **a real try**: the change is used as a person would use it, because green tests can share the same wrong assumption
  as the code.

A guard asks for your confirmation before commands that cannot be undone or that leave your machine.

> **Read this first.** Recent Claude models already write good code on their own, and for most changes Claude Code alone
> is the right tool. Maat adds time and tokens, and **we have not measured yet how many defects it saves**. Use it where
> a defect would cost more than a review.

## Commands

| Command | What it does |
|---|---|
| `/maat:change <request>` | The whole change: plan, code and tests, independent review, real try, a one-page record |
| `/maat:review [request]` | Only the independent review, of the changes in your folder or of a commit range, whoever wrote them |
| `/maat:spec <idea>` | Before the code: from a rough idea to a complete specification, with the questions that change the result |

### `/maat:change`

```text
/maat:change users with the Viewer role must not be able to export invoices
```

1. **Plan.** Half a page in the chat: what changes, what can break, how we will know it works, the open choices. It waits
   for you only if there is a choice to make, or if the change touches money, permissions, personal data, deletion or a
   database schema.
2. **Code and tests.** Claude writes them as it normally does, following your project's rules.
3. **Independent review.** A separate agent receives the request and the change, not the author's opinion, and looks
   for real defects only. Claude checks each finding against the code, fixes the confirmed ones, and asks for at most one
   more round.
4. **Real try.** Claude opens the page, calls the API or runs the command, with at least one case that must fail. If it
   cannot, it says so and writes down the steps for you; it never tries on production.
5. **Record.** One page in `.maat/`, at the root of the project: request, choices, what was done, what the review found, what was tried and
   **what was not verified**.

It does not commit, push or deploy unless you ask. For a small change with no consequences it tells you it is not needed.

### `/maat:review`

```text
/maat:review the export must refuse users without the invoices permission
/maat:review main..HEAD
```

The most useful part of Maat on its own: a second look at code you already wrote, with Claude Code alone or by hand. It
reports only defects it can describe with the situation in which they fail, checked against the code, the most serious
first. It does not fix anything unless you ask.

### `/maat:spec`

```text
/maat:spec customers should be able to use a coupon only once
/maat:spec docs/ideas/coupons.md
```

For a request that is still an idea. Claude reads the code involved and asks only what changes the result and the code
does not answer, each question with the options it sees and the one it recommends. How deep it goes is up to you: put
`depth: minimal`, `medium` or `deep` at the top of the file, or say it in the chat. With `mode: brainstorm` it first proposes
three to five different approaches. Then it writes `spec.md`: goal, behaviour, acceptance criteria, out of scope, the
decisions taken and the open points. It writes no code; `/maat:change spec.md` starts from there.

## When to use it

| Your situation | What to use |
|---|---|
| An ordinary change | Claude Code alone, with tests |
| A change where a mistake costs money, data or access | `/maat:change` |
| Code already written that you want checked | `/maat:review` |
| Only an idea, or a request with gaps | `/maat:spec`, then `/maat:change` on the file it writes |
| You only want to think it through first | the plan mode of Claude Code |

**Whatever you choose, try the result yourself before releasing it.**

## Installation

From the main folder of the project:

```bash
claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v2.2.1 --scope project
claude plugin install maat@maat --scope project
```

Then restart Claude Code or type `/reload-plugins`. `--scope project` writes the choice in `.claude/settings.json`: if you
commit it, whoever clones the project gets Maat too.

You need Claude Code, git, bash (on Windows the one of Git for Windows) and Python 3.10 or newer for the guard. Maat has
no other configuration, no working folder to set up and no test report format to follow.

### Codex (beta)

```bash
codex plugin marketplace add Diegoiorio/maat --ref v2.2.1
codex plugin add maat@maat
```

The same plugin works in the Codex CLI. The skills are `change`, `review` and `spec`: type `$` to pick one, or ask for it
by name; `change` and `spec` start only when you ask. The reviewer runs as a Codex subagent. Codex asks you to trust the
plugin's hook (the guard) before it runs. Codex cannot show a confirmation for a hook, so there the guard **stops** a risky
command and the agent asks you in the chat; when you say yes, it runs the command again with the comment
`# maat: confirmed by the user` at the end. That comment is written by the agent: on Codex the guard is a stop and a
question, not a lock. Codex support follows the Codex documentation and is not measured yet: reports are welcome.

## Maat Studio (beta)

An optional VS Code extension that puts the Maat loop in one panel: spec writing with Claude's questions, one worktree
per task, progress, files shared between tasks, tests and merges. It lives in [`studio/`](studio/README.md), is
**in beta** and is versioned on its own (`studio-v*` releases), so Maat does not need it and installing Maat does not
install it. One command sets it up, Maat included:

```powershell
irm https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.ps1 | iex   # Windows
```

```bash
curl -fsSL https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.sh | sh   # macOS, Linux
```

## The guard

Before each Bash or PowerShell command Claude Code asks you to confirm, with the reason, when the command:

- publishes or rewrites git history (`push`, `rebase`, `reset --hard`, `branch -D`) or discards uncommitted changes;
- deletes a folder, or the files `find` finds;
- works on another machine (`ssh`, `scp`, `rsync`) or on a database (`psql`, `DROP TABLE`, migrations);
- acts on containers, clusters or infrastructure (`docker compose down`, `kubectl delete`, `terraform apply`);
- publishes a package or merges on GitHub.

It reads the text of the command: it is a safety net against mistakes, not a sandbox. It never blocks and never approves
on its own: it only makes sure you are asked.

Its limits:

- if the guard starts but cannot do its check (no Python, a broken `.claude/maat.json`), it asks on every command and
  says why;
- if Claude Code cannot start the guard at all, it reports an error in its debug log and **runs the command without
  asking**: this is how Claude Code treats a hook that fails, and a plugin cannot change it. We saw it in a sandbox that
  made the plugin data folder read-only;
- in a session that skips permissions (`--dangerously-skip-permissions`) nobody is asked, and in a session with no
  person (`claude -p`) we have not verified what happens to a confirmation request.

To check it in your project: ask Claude to run `git push`. You must see a confirmation request with the reason
«Maat guard».

Optional rules for your project, in `.claude/maat.json` (regular expressions, case-insensitive):

```json
{
  "production": ["www\\.example\\.com", "deploy-prod"],
  "ask": ["script/release"],
  "allow": ["git push origin dev"]
}
```

- `production`: always ask, whatever the command;
- `ask`: more commands to confirm;
- `allow`: commands not to ask about. The **whole** command must match, so `git push origin dev && rm -rf x` is still
  asked; `allow` never covers `production`.

## Coming from Maat 1.x

Maat 2.0 replaces the full cycle (spec, plan reviews, tests proven red, counterproofs, driver, sign-off) with the two
commands above. It is a new design, not a lighter setting of the old one.

- `/maat:full-implementation-cycle`, `/maat:plan-review-cycle`, `/maat:implementation-review-cycle` and `/maat:setup`
  are gone. Instead: `/maat:change`, and `/maat:review`.
- `.claude/maat.json` from 1.x keeps protecting production: its `guardia.produzione` and `guardia.rilascio` are read.
  Everything else in it is ignored. You can delete it, or keep only the new keys.
- `.claude/.ai-workflow/` is no longer used: your old specs and records stay where they are.
- To stay on the full cycle, install the last 1.x version:

  ```bash
  claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v1.10.0 --scope project
  ```

  Its code and documentation are on the [`maat-1.x`](https://github.com/Diegoiorio/maat/tree/maat-1.x) branch.

## Developing Maat

The tests run in a few seconds, with no dependencies:

```bash
python -m unittest discover -s tests -v
```

On Windows, if `bash` is the one of WSL, set `MAAT_TEST_BASH` to the bash of Git for Windows. To try a change by hand:
`claude --plugin-dir plugins/maat`. Reports and proposals: open an issue on GitHub.

## Disclaimer

Maat runs artificial intelligence agents that read and modify your project's code and run commands on your machine. The
guard reduces the risks, but does not eliminate them.

- **You use it at your own risk.** Check the changes before committing, and don't run it where a mistake cannot be
  undone.
- Maat is provided **"as is", without warranties of any kind**. The author is not liable for damages, data loss or other
  consequences of its use: see the [license](LICENSE).
- The cost of the Claude Code sessions is borne by whoever uses it.
- Maat is an independent project, not affiliated with Anthropic. Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE) © 2026 Diego Iorio.

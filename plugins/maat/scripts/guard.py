#!/usr/bin/env python3
"""Maat guard: asks for a confirmation before commands that cannot be undone or that leave the machine.

PreToolUse hook for Bash and PowerShell (Claude Code) and for Bash (Codex). It reads the text of the command, it does not run or parse it: it is a safety
net against mistakes, not a sandbox. When in doubt it asks; it never denies and never approves on its own.

Optional project rules in .claude/maat.json (regular expressions, case-insensitive):
  {"production": ["www\\.example\\.com"],   always ask, whatever the command
   "ask": ["script/deploy"],                more commands to ask about
   "allow": ["git push origin dev"]}        commands not to ask about: the WHOLE command must match; never production
"""
import json
import os
import re
import sys

ARG = r"""(?:"[^"]*"|'[^']*'|[^\s"';&|]+)+"""  # a word, also with quoted parts (--git-dir="a b")
# The start of a command: also inside a wrapper (wsl -- bash -lc "..."), after a path or with .exe
CMD = r"""(?:^|[\s;&|(`"'{])(?:[^\s;&|"'()]*[/\\])?"""
# git's global options, also those whose value is a separate word (git --git-dir .git push)
GIT_TAIL = r"(?:\.exe)?\"?(?:\s+(?:-[Cc]\s+" + ARG + r"|--(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source)\s+(?!-)" + ARG + r"|-" + ARG + r"))*\s+"
GIT = CMD + r"git" + GIT_TAIL
OPTS = r"(?:\s+[^;&|\n]*?)?\s"  # anything up to the option, in the same command

RULES = [(re.compile(p, re.I | re.M), why) for p, why in [
    (GIT + r"push\b", "it publishes commits outside this machine"),
    # long options also abbreviated, as git accepts them (--har, --forc); -f also among other short options (-qf, -ff)
    (GIT + r"reset" + OPTS + r"--ha\w*", "it discards uncommitted changes"),
    (GIT + r"clean" + OPTS + r"(?:-[a-z]*f|--f\w*)", "it deletes files git does not track"),
    (GIT + r"checkout(?:" + OPTS + r"(?:--(?=\s)|\.(?=[\s;&|\"']|$)|(?-i:-[a-zA-Z]*f[a-zA-Z]*\b)|--f\w*))", "it discards uncommitted changes"),
    # checkout <commit> <file>: two words that are not options put the files back as in that commit, also without --
    # (not when it creates a branch: checkout -b new start)
    (GIT + r"checkout(?![^;&|\n]*\s(?-i:-[a-zA-Z]*[bB]\b|--orphan\b))(?:\s+-[^\s;&|]+)*\s+[^\s\-;&|][^\s;&|]*\s+[^\s\-;&|]",
     "it puts files back as in a commit, discarding their changes"),
    (GIT + r"switch" + OPTS + r"(?:(?-i:-[a-zA-Z]*f[a-zA-Z]*\b)|--f\w*|--di\w*)", "it discards uncommitted changes"),
    # every forced form: -D, -d --force, -df, -f (moves a branch), -M and -C (overwrite another branch)
    (GIT + r"branch" + OPTS + r"(?:(?-i:-[a-zA-Z]*[DMCf][a-zA-Z]*\b)|--forc\w*)", "it deletes, moves or overwrites a branch without the usual checks"),
    (GIT + r"(?:(?-i:checkout" + OPTS + r"-[a-zA-Z]*B)|(?-i:switch" + OPTS + r"-[a-zA-Z]*C))\b", "it resets a branch that may already exist"),
    (GIT + r"stash\s+(?:drop|clear)\b", "it deletes saved changes"),
    (GIT + r"(?:rebase|filter-branch|filter-repo)\b", "it rewrites the history"),
    (GIT + r"worktree\s+remove" + OPTS + r"(?:(?-i:-[a-zA-Z]*f[a-zA-Z]*\b)|--f\w*)", "it deletes a folder with its changes"),
    (CMD + r"rm(?:\.exe)?" + OPTS + r"(?:-[a-z]*r|--recursive\b)", "it deletes a whole folder"),
    (CMD + r"(?:remove-item|ri|del|rd|rmdir)" + OPTS + r"(?:-r[a-z]*\b|/s\b)", "it deletes a whole folder"),
    (CMD + r"find\s[^;&|\n]*\s-delete\b", "it deletes the files it finds"),
    (CMD + r"(?:ssh|scp|sftp|rsync)(?:\.exe)?\s", "it works on another machine or copies files over others"),
    (CMD + r"(?:psql|mysql|mariadb|mongosh|redis-cli|sqlcmd)(?:\.exe)?(?:\s|$)", "it works on a database"),
    (r"\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from)\b", "it deletes data"),
    (CMD + r"prisma\s+(?:migrate\s+(?:dev|deploy|reset)|db\s+push)\b", "it changes the schema of a database"),
    (CMD + r"alembic\s+(?:upgrade|downgrade)\b", "it changes the schema of a database"),
    (CMD + r"docker(?:-compose)?\s[^;&|\n]*?(?<![-\w])(?:down|rm|rmi|prune|push|exec|kill|stop)\b", "it acts on containers or their data"),
    (CMD + r"kubectl\s[^;&|\n]*?(?<![-\w])(?:apply|delete|scale|patch|replace|rollout|exec|drain)\b", "it changes a cluster"),
    (CMD + r"(?:terraform|tofu)\s[^;&|\n]*?(?<![-\w])(?:apply|destroy)\b", "it changes the infrastructure"),
    (CMD + r"helm\s+(?:install|upgrade|uninstall|rollback)\b", "it changes a cluster"),
    (CMD + r"(?:npm|pnpm|yarn|cargo|poetry)\s+publish\b|" + CMD + r"twine\s+upload\b", "it publishes a package"),
    (CMD + r"gh\s+(?:pr\s+merge|release\s+(?:create|delete)|repo\s+delete)\b", "it changes the repository on GitHub"),
    (CMD + r"(?:mkfs\S*\s|dd\s[^;&|\n]*\bof=)", "it overwrites a disk or a file"),
]]


# Codex parses "ask" but does not support it yet: it reports the hook as failed and runs the command. There the guard
# stops the command instead, and the agent asks the user in the chat; a confirmed command carries CONFIRMED at the end
# (a comment, the same in bash and PowerShell).
CONFIRMED = re.compile(r"#\s*maat:\s*confirmed by the user\s*$", re.I)


def host():
    """claude or codex. Claude Code always sets CLAUDE_PROJECT_DIR for hooks; Codex sets PLUGIN_ROOT (and CLAUDE_PLUGIN_ROOT)."""
    forced = os.environ.get("MAAT_HOST", "").strip().lower()
    if forced in ("claude", "codex"):
        return forced
    if os.environ.get("CLAUDE_PROJECT_DIR"):
        return "claude"
    return "codex" if os.environ.get("PLUGIN_ROOT") else "claude"


def answer(reason):
    if host() == "codex":
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "Maat guard: " + reason
            + " Ask the user to confirm this exact command. Only if they say yes, run it again with this comment at the end:"
            " # maat: confirmed by the user"}}))
        return
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": "Maat guard: " + reason}}))


def load_config(folder):
    """The project rules. A file that cannot be read is an error, never an empty list of rules."""
    path = os.path.join(folder, ".claude", "maat.json")
    if not os.path.isfile(path):
        return {"production": [], "ask": [], "allow": []}
    with open(path, encoding="utf-8-sig") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        raise ValueError("it must contain an object")
    old = data.get("guardia") or {}  # maat.json of Maat 1.x: its production rules keep working
    config = {
        "production": data.get("production", []) + old.get("produzione", []) + [re.escape(s) for s in old.get("rilascio", [])],
        "ask": data.get("ask", []),
        "allow": data.get("allow", []),
    }
    return {key: [re.compile(p, re.I) for p in value] for key, value in config.items()}


# A line ending with \ (bash) or ` (PowerShell) continues on the next one: it is the same command.
CONTINUED = re.compile(r"(?:\\|`)\r?\n")
# The message of a commit, tag, stash, note or merge: its words are not commands, but only when the whole command is
# that one git command, with nothing the shell could read as another command or as a different string: no ; & | < >,
# no newline, no $ ( ) or backtick, no backslash, and quotes only around the messages. Reading quotes as every shell
# does (bash, PowerShell, heredocs, comments) is not possible from the text: anything else is read whole, as before.
PLAIN = r"""[^;&|<>\n"'`$()\\]"""
MESSAGE_ARG = r"""((?:-[a-zA-Z]*m|--message)(?:\s+|=))(?:"[^"'`$\\\n]+"|'[^'"\\\n]+')"""
LONE_MESSAGE = re.compile(r"""\s*(?:[^\s;&|<>"'`$()\\]*/)?git(?:\.exe)?""" r"(?:\s+-[Cc]\s+" + PLAIN + r"+|\s+-" + PLAIN + r"+)*"
                          r"\s+(?:commit|tag|stash|notes|merge)\b(?:" + PLAIN + r"|" + MESSAGE_ARG + r")*", re.I)


# git restore touches the files unless it touches only the index. Options count only before -- (after it every word is
# a file, also "-S.txt") and only as plain words: a quoted or expanded word cannot be read safely, so it asks.
RESTORE = re.compile(GIT + r"restore\b([^;&|\n]*)", re.I | re.M)


def restore_discards(args):
    """Whether the arguments of a git restore touch the working tree (when unsure: yes)."""
    staged = worktree = False
    for word in args.split():
        if word == "--":
            break
        if any(c in word for c in "\"'`$\\"):
            return True
        staged = staged or bool(re.fullmatch(r"--st\w*|-[a-zA-Z]*S[a-zA-Z]*", word))
        worktree = worktree or bool(re.fullmatch(r"--w\w*|-[a-zA-Z]*W[a-zA-Z]*", word))
    return worktree or not staged


def strip_messages(text):
    """The text with the messages replaced by '', if it is a lone git command with messages (see LONE_MESSAGE)."""
    if not LONE_MESSAGE.fullmatch(text):
        return text
    return re.sub(MESSAGE_ARG, lambda m: m.group(1) + "''", text)


def check(command, config):
    """The reason to ask, or None."""
    joined = CONTINUED.sub(" ", command)
    for rule in config["production"]:
        if rule.search(command) or rule.search(joined):
            return "this command mentions production (%s)." % rule.pattern
    if any(rule.fullmatch(command.strip()) for rule in config["allow"]):
        return None
    for rule in config["ask"]:
        if rule.search(command) or rule.search(joined):
            return "this project asks to confirm this command (%s)." % rule.pattern
    text = strip_messages(joined)
    for rule, why in RULES:
        if rule.search(text):
            return why + "."
    if any(restore_discards(m.group(1)) for m in RESTORE.finditer(text)):
        return "it discards uncommitted changes."
    return None


def main():
    data = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
    command = (data.get("tool_input") or {}).get("command") or ""
    if isinstance(command, list):  # an argument list, just in case: the guard reads text
        command = " ".join(str(c) for c in command)
    if host() == "codex" and CONFIRMED.search(command):
        return
    try:
        config = load_config(os.environ.get("CLAUDE_PROJECT_DIR") or data.get("cwd") or ".")
    except (OSError, ValueError, TypeError, AttributeError, re.error) as e:
        return answer(".claude/maat.json is not valid (%s), so this command was not checked." % e)
    reason = check(command, config)
    if reason:
        answer(reason)


if __name__ == "__main__":
    main()

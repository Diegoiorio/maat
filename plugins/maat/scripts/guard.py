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

ARG = r"""(?:"[^"]*"|'[^']*'|[^\s"';&|])+"""  # a word, also with quoted parts (--git-dir="a b")
# The start of a command: also inside a wrapper (wsl -- bash -lc "..."), after a path or with .exe
CMD = r"""(?:^|[\s;&|(`"'{])(?:[^\s;&|"'()]*[/\\])?"""
# git's global options, also those whose value is a separate word (git --git-dir .git push)
# git's global options whose value can be the next word (git --git-dir .git push). A value never starts with -, also for
# -C and -c: otherwise -C -C -C ... could be read in exponentially many ways.
VALUE_OPTS = r"--(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source)"


def git_tail(sp):
    """git's global options separated by sp (\\s, or [ \\t] for the same line); each run of spaces is taken whole."""
    s = sp + r"+(?!" + sp + r")"
    return r"(?:\.exe)?\"?(?:" + s + r"(?:-[Cc]" + s + r"(?!-)" + ARG + r"|" + VALUE_OPTS + s + r"(?!-)" + ARG + r"|-" + ARG + r"))*" + sp + r"+"


GIT_TAIL = git_tail(r"\s")
GIT = CMD + r"git" + GIT_TAIL
OPTS = r"(?:\s+[^;&|\n]*?)?\s"  # anything up to the option, in the same command

RULES = [(re.compile(p, re.I | re.M), why) for p, why in [
    (GIT + r"push\b", "it publishes commits outside this machine"),
    # long options also abbreviated, as git accepts them (--har, --forc); -f also among other short options (-qf, -ff)
    (GIT + r"reset" + OPTS + r"--(?:h|me)\w*", "it discards uncommitted changes"),  # --hard (git takes --h too), --merge
    (GIT + r"clean" + OPTS + r"(?:-[a-z]*f|--f\w*)", "it deletes files git does not track"),
    (GIT + r"checkout(?:" + OPTS + r"(?:--(?=\s)|\.(?=[\s;&|\"']|$)|(?-i:-[a-zA-Z]*f[a-zA-Z]*\b)|--f\w*))", "it discards uncommitted changes"),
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
WORD = r"""[^\s;&|<>"'`$()\\]"""
LONE_MESSAGE = re.compile(r"""\s*(?:[^\s;&|<>"'`$()\\]*/)?git(?:\.exe)?""" r"(?:\s+(?!\s)-[Cc]\s+(?!\s)(?!-)" + WORD + r"+|\s+(?!\s)" + VALUE_OPTS + r"\s+(?!\s)(?!-)" + WORD + r"+|\s+(?!\s)-" + WORD + r"+)*"
                          r"\s+(?:commit|tag|stash|notes|merge)\b(?:" + PLAIN + r"|" + MESSAGE_ARG + r")*", re.I)


# The words of the arguments as the shell passes them, read with a small reader, not a shell interpreter:
# - quotes are removed and protect what is inside: '>' or "a > b.txt" is an argument, never a redirection;
# - a redirection outside quotes is dropped with its target (2>&1, > out, >> log, *> $null, 2> >(tee e.log));
# - a comment (# at the start of a word, outside quotes) ends the words;
# - $(...), `...` and >(...)/<(...) are one word each: what runs inside is a separate command, found by its own match;
# - a backslash before a letter, a digit, . or _ is a path separator (src\app.py, .\src in PowerShell), except in an
#   option (--\force is --force); before anything else it escapes the character (\> \- \#); an escaped quote (\" \') is a quote of a command inside a wrapper
#   (bash -c "git restore \"-W\" f"), so it is dropped;
# - inside double quotes \" \\ \$ and \` are the character itself;
# - a quote left open by a wrapper (bash -c "git restore --staged x" 2>&1) ends the words there, if only redirections
#   follow it.
# None when the words cannot be read (a quote or a substitution left open in another way): the callers then ask.
REDIR_OP = re.compile(r"(?:\d+|&|\*)?(?:>\||>>|<<<|<<|<>|>|<)&?")
PATH_CHAR = re.compile(r"[A-Za-z0-9._]")


def quoted(text, i):
    """(index after the closing quote, text inside) of the quote at i, or (None, None) if it is left open."""
    q, j, inner = text[i], i + 1, []
    while j < len(text):
        c = text[j]
        if c == q:
            return j + 1, "".join(inner)
        if q == '"' and c == "\\" and text[j + 1:j + 2] in ('"', "\\", "$", "`"):
            inner.append(text[j + 1])
            j += 2
            continue
        inner.append(c)
        j += 1
    return None, None


def closing(text, i, open_char, close_char):
    """The index after the character that closes the one at i (nesting counted, quotes skipped), or None."""
    depth, quote = 0, None
    for j in range(i, len(text)):
        c = text[j]
        if quote:
            quote = None if c == quote else quote
        elif c in "\"'":
            quote = c
        elif c == open_char:
            depth += 1
        elif c == close_char:
            depth -= 1
            if depth == 0:
                return j + 1
    return None


def shell_words(args):
    words, cur, skip, i, n = [], None, False, 0, len(args)

    def flush():
        nonlocal cur, skip
        if cur is not None:
            if skip:
                skip = False
            else:
                words.append(cur)
        cur = None

    while i < n:
        c = args[i]
        if c.isspace():
            flush()
            i += 1
        elif c == "#" and cur is None:
            break
        elif c in "<>" and args[i + 1:i + 2] == "(":
            end = closing(args, i + 1, "(", ")")
            cur, i = (cur or "") + "$CMD", end if end else n  # left open: the rest is inside it
        elif (cur is None or c in "<>") and REDIR_OP.match(args, i):
            flush()
            skip = True  # the next word is the target (attached or after spaces)
            i = REDIR_OP.match(args, i).end()
        elif c == "\\":
            nxt = args[i + 1:i + 2]
            if not nxt or (PATH_CHAR.match(nxt) and not (cur or "").startswith("-")):  # --\force is --force
                cur, i = (cur or "") + c, i + 1
            else:
                cur, i = (cur or "") + ("" if nxt in "\"'" else nxt), i + 2
        elif c in "\"'":
            end, inner = quoted(args, i)
            if end is None:
                rest = shell_words(args[i + 1:])
                return shell_words(args[:i]) if rest == [] and i > 0 else None
            cur, i = (cur or "") + ("$CMD" if c == '"' and ("$(" in inner or "`" in inner) else inner), end
        elif c == "$" and args[i + 1:i + 2] == "(":
            end = closing(args, i + 1, "(", ")")
            if end is None:
                return None
            cur, i = (cur or "") + "$CMD", end
        elif c == "`":
            end = args.find("`", i + 1)
            if end < 0:
                return None
            cur, i = (cur or "") + "$CMD", end + 1
        else:
            cur = (cur or "") + c
            i += 1
    flush()
    return words


# The options of a git command as git reads them: short options grouped (-qf is -q -f), long options also abbreviated,
# a value either attached (--source=HEAD, -sHEAD) or in the next word (--source HEAD): the value is never read as an
# option (--pathspec-from-file --staged reads the paths from a file named --staged). Every word after -- is a name.
# values: the long options that take a value, as regular expressions for their accepted abbreviations; short: the short
# options that take a value. Returns (short letters, long options without their value, names).
def git_opts(words, values, short):
    """The options in the order git reads them, ("-", letter) or ("--", long name), and the names."""
    opts, names, take = [], [], False
    for k, word in enumerate(words):
        if take:
            take = False
        elif word == "--":
            names.extend(words[k + 1:])
            break
        elif word.startswith("--"):
            name = word.split("=", 1)[0]
            opts.append(("--", name))
            take = "=" not in word and any(re.fullmatch(v, name) for v in values)
        elif word.startswith("-") and len(word) > 1:
            for j, letter in enumerate(word[1:]):
                opts.append(("-", letter))
                if letter in short:
                    take = j == len(word) - 2  # the value is the rest of the word, or the next word
                    break
        else:
            names.append(word)
    return opts, names


def git_args(words, values, short):
    opts, names = git_opts(words, values, short)
    return {o for kind, o in opts if kind == "-"}, [o for kind, o in opts if kind == "--"], names


def git_flag(opts, letters, on, off):
    """Whether an on/off option of git is on at the end: the last of its forms wins, and --no-<name> (also abbreviated,
    as git accepts it) turns it off (git rm -f --cached --no-cached removes the file). letters: its short forms."""
    state = False
    for kind, name in opts:
        if kind == "-" and name in letters:
            state = True
        elif kind == "--" and re.fullmatch(off, name):
            state = False
        elif kind == "--" and re.fullmatch(on, name):
            state = True
    return state


def any_long(longs, pattern):
    return any(re.fullmatch(pattern, name) for name in longs)


# The arguments of a command up to its end (; & | or a new line), but across the & of a redirection (2>&1, &> out) and
# across >(...), <(...) and $(...), whose ; and | belong to the command inside (three levels of parentheses)
TAIL = r"((?:[<>$]\((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*\)|[<>]&|&>|>\||[^;&|\n])*)"


def all_matches(rule, text):
    """Every match, also those inside another (a git command inside $(...) or >(...) of another)."""
    at = 0
    while True:
        m = rule.search(text, at)
        if not m:
            return
        yield m
        at = m.start() + 1


# git restore touches the files unless it touches only the index: -S/--staged without -W/--worktree. A word that is
# still a variable or a command ($F, `...`) could be anything, so it asks.
RESTORE = re.compile(GIT + r"""(?:restore|"restore"|'restore')(?![\w-])""" + TAIL, re.I | re.M)
RESTORE_VALUES = [r"--so\w*", r"--pathspec-fr[\w-]*", r"--con\w*", r"--un\w*", r"--inter[\w-]*"]


def restore_discards(args):
    """Whether the arguments of a git restore touch the working tree (when unsure: yes)."""
    words = shell_words(args)
    if words is None:
        return True
    head = words[:words.index("--")] if "--" in words else words
    if any(c in word for word in head for c in "`$"):
        return True
    opts, _ = git_opts(words, RESTORE_VALUES, "sU")
    staged = git_flag(opts, "S", r"--st\w*", r"--no-st[\w-]*")
    worktree = git_flag(opts, "W", r"--w\w*", r"--no-w[\w-]*")
    return worktree or not staged


# git checkout puts files back, discarding their changes, when it gets files: two names (checkout <commit> <file>, also
# with options in between), --ours/--theirs, --pathspec-from-file, -m/--merge or --conflict (they recreate a conflict
# over a resolution made by hand; with a branch, -m is a switch that keeps the changes, but the two cannot be told
# apart), or one name that cannot be a branch (./src, .\src, .., *.js, :/). Not when it creates a branch (-b, -B, which
# RULES asks for, --orphan). The forms with -- and . are in RULES. Only up to the end of the line.
CHECKOUT = re.compile(GIT + r"""(?:checkout|"checkout"|'checkout')(?![\w-])""" + TAIL, re.I | re.M)
CHECKOUT_VALUES = [r"--or\w*", r"--con\w*", r"--pathspec-fr[\w-]*"]


def checkout_discards(args):
    """Whether the arguments of a git checkout name files to put back (when unsure: yes)."""
    words = shell_words(args)
    if words is None:
        words = [w.strip("\"'") for w in args.split()]
    letters, longs, names = git_args(words, CHECKOUT_VALUES, "bB")
    if letters & {"b", "B"} or any_long(longs, r"--or\w*"):
        return False
    if letters & {"m", "f"} or "--" in words or any_long(longs, r"--ou\w*|--th\w*|--pathspec-fr[\w-]*|--me\w*|--con\w*|--f\w*"):
        return True  # -f, --force and -- also when quoted ("-f"), which RULES does not see
    return len(names) >= 2 or any(re.match(r"\.{1,2}(?:[/\\]|$)|:/|.*[*?\[]", w) for w in names)


# git rm -f removes files with changes not committed (also from the folder); not with --cached (only the index) or -n.
# A word that is still a variable or a command could be -f, so it asks. Without -f git refuses to remove files with
# changes: git rm -r is not the rm -r of RULES, which reads the text with git rm renamed (git _rm).
RM = re.compile(GIT + r"""(?:rm|"rm"|'rm')(?![\w-])""" + TAIL, re.I | re.M)
GIT_RM = re.compile(CMD + r"git" + git_tail(r"[ \t]") + r"rm\b", re.I | re.M)  # same line: "which git" + new line + "rm -r" is rm


def rm_discards(args):
    """Whether a git rm forces the removal of files with changes (when unsure: yes)."""
    words = shell_words(args)
    if words is None:
        return True
    opts, _ = git_opts(words, [r"--pathspec-fr[\w-]*"], "")
    if git_flag(opts, "", r"--ca[\w-]*", r"--no-ca[\w-]*"):
        return False  # only the index
    head = words[:words.index("--")] if "--" in words else words
    force = git_flag(opts, "f", r"--f[\w-]*", r"--no-f[\w-]*") or any(c in word for word in head for c in "`$")
    return force and not git_flag(opts, "n", r"--d[\w-]*", r"--no-d[\w-]*")


# The git commands of RULES also as git gets their words: an option in quotes is the same option ("--hard" is --hard,
# '-fd' is -fd). Each command is rebuilt from its words (shell_words: quotes taken off word by word, redirection
# targets, comments and $(...) left out), so the rest of the text (messages, file names) is never unquoted as a whole.
GIT_SUBS = r"push|reset|clean|checkout|switch|branch|stash|rebase|filter-branch|filter-repo|worktree"
GIT_RULE_CMD = re.compile(GIT + r"""(["']?)(""" + GIT_SUBS + r")\1(?![\w-])" + TAIL, re.I | re.M)
GIT_RULES = [(rule, why) for rule, why in RULES if rule.pattern.startswith(GIT)]


def git_words_text(text):
    """The git commands of RULES rewritten from their words, one per line ('' if there are none)."""
    lines = []
    for m in all_matches(GIT_RULE_CMD, text):
        # bash ANSI-C quoting without escapes: $'--hard' is --hard
        args = re.sub(r"\$'([^'\\]*)'", r"'\1'", m.group(3))
        words = shell_words(args)
        # a quote left open: the arguments were cut at a ; & | inside quotes, or the command ends a wrapper's quoted
        # text (bash -c "git stash"). Up to the last quote, then without it; otherwise this command is left to RULES.
        for _ in range(2):
            if words is not None:
                break
            cut = max(args.rfind('"'), args.rfind("'"))
            if cut < 0:
                break
            args = args[:cut]
            words = shell_words(args)
        if words is not None:
            lines.append(("git %s %s" % (m.group(2), " ".join(words))).rstrip())
    return "\n".join(lines)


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
    rules_text = GIT_RM.sub(lambda m: m.group(0)[:-2] + "_rm", text)
    for rule, why in RULES:
        if rule.search(rules_text):
            return why + "."
    words_text = git_words_text(text)
    for rule, why in GIT_RULES if words_text else []:
        if rule.search(words_text):
            return why + "."
    if any(restore_discards(m.group(1)) for m in all_matches(RESTORE, text)):
        return "it discards uncommitted changes."
    if any(checkout_discards(m.group(1)) for m in all_matches(CHECKOUT, text)):
        return "it puts files back, discarding their changes or a resolved conflict."
    if any(rm_discards(m.group(1)) for m in all_matches(RM, text)):
        return "it removes files with changes not committed."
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

"""The guard, called as Claude Code calls it (through guard-hook.sh) and rule by rule."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(ROOT, "plugins", "maat", "scripts")
sys.path.insert(0, SCRIPTS)
import guard  # noqa: E402

EMPTY = {"production": [], "ask": [], "allow": []}

ASK = r"""
git push
git push --force origin main
git -C "/my folder/x" push origin dev
git -c user.name=x push
cd app && git push
wsl -- bash -lc 'cd x && git push origin dev'
"C:\Program Files\Git\bin\git.exe" push
git reset --hard HEAD~1
git reset -q --hard
git clean -fd
git clean -d --force
git checkout -- file.txt
git checkout .
git checkout HEAD -- src
git restore src/a.py
git restore --staged --worktree a.py
git branch -D old
git stash drop
git rebase main
git worktree remove --force ../x
rm -rf build
rm -r build
rm -f -r build
/bin/rm -Rf build
sudo rm -rf /
Remove-Item -Recurse -Force build
Remove-Item build -Recurse
rmdir /s /q build
find . -name "*.tmp" -delete
ssh user@host 'ls'
wsl -- bash -lc "ssh host ls"
rsync -a a/ b/
scp a host:b
psql -c "select 1"
docker compose exec db psql -U x
docker compose down -v
docker system prune
echo "DROP TABLE users" | sqlite3 x.db
sqlite3 x.db "delete from users"
npx prisma migrate deploy
alembic upgrade head
kubectl delete pod x
terraform -chdir=x apply
helm upgrade x y
npm publish
gh pr merge 3
dd if=a of=/dev/sda
# 2.2.1: global options with a separate value, every forced branch form, restore and switch forms, continued lines
git --git-dir .git push
git --work-tree . reset --hard
git --namespace x push origin main
git branch --delete --force old
git branch -d --force old
git branch -df old
git branch -fd old
git branch --force -d old
git branch -f main HEAD~3
git branch --force main HEAD~3
git branch -M old main
git branch -C old main
git restore --staged -W a.py
git restore -s HEAD a.py
git switch -f main
git switch --discard-changes main
git switch -C main origin/main
git checkout -B main origin/main
git checkout HEAD file.txt
git commit -m "msg" && git push
git commit -m "it's done; git push now"
git commit -m "$(git push --force)"
# a quote that is not a message: the end of one string and the start of another, real commands between them
grep -rn "git commit -m " docs/ && git push origin main && echo "done"
echo "git commit -m "; git reset --hard; echo "y"
git commit -m "fix: don't use -m "; git push; echo "ok"
git commit -m "bump $V -m "; git push --force; echo "x"
git commit --author="x -m "; git push; echo "
git commit -m "a" -m "b"; git push
git switch -fq main
git switch -qf main
git checkout -qf main
git switch --disc main
git --git-dir="/c/my repo/.git" push
git --work-tree="a b" reset --hard
git -c user.name='A B' reset --hard
git --attr-source HEAD push
echo "a\" "x git commit -m "; git push; echo "y"
echo "a`" ; git commit -m "; git push #"
echo $'a\' git commit -m '; git push; echo 'b'
git commit -m "x"; git push
git add -A && git commit -m "wip" && git push
git commit -m "`rm -rf build`"
git tag -a v1 -m "x" && git reset --hard
""".strip().splitlines()

PASS = r"""
git status --short
git diff HEAD
git log --oneline -5
git commit -m "text"
git add -A
git checkout -b feature
git checkout main
git restore --staged a.py
git branch -d merged
git branch --show-current
git stash
git stash list
git reset HEAD a.txt
git clean -n
git worktree add ../x
rm file.txt
rm -f file.txt
ls -la
cat ~/.ssh/config
npm run format
npm test
npm install
docker compose up -d
docker ps
docker run --rm image
kubectl get pods
terraform plan
python -m pytest -q
find . -name "*.py"
grep -r "push" src
gh pr view 3
Get-ChildItem -Recurse
# 2.2.1: index only, plain branch operations, words inside a commit message
git restore -S a.py
git restore --staged -- a.py
git branch -m old new
git branch --list
git branch -vv
git switch main
git switch -c feature
git checkout -b feature2
git commit -m "rm -rf build when cleaning"
git commit -am 'fix git push retry'
git tag -a v1 -m "after git reset --hard"
git commit --message="drop table docs"
git commit -m "first" -m "then git push"
git commit -m 'one' -m "rm -rf old build"
git switch -q main
git checkout -q main
""".strip().splitlines()

ASK = [c for c in ASK if not c.startswith("#")]
PASS = [c for c in PASS if not c.startswith("#")]


def ask_hook(command, folder, env=None, codex=False):
    e = dict(os.environ, CLAUDE_PROJECT_DIR=folder, **(env or {}))
    for k in ("MAAT_HOST", "PLUGIN_ROOT"):
        if k not in (env or {}):
            e.pop(k, None)
    if codex:  # as Codex calls it: PLUGIN_ROOT and CLAUDE_PLUGIN_ROOT, no CLAUDE_PROJECT_DIR, the folder in "cwd"
        e.pop("CLAUDE_PROJECT_DIR", None)
        e.update(PLUGIN_ROOT=os.path.dirname(SCRIPTS), CLAUDE_PLUGIN_ROOT=os.path.dirname(SCRIPTS))
    # Git for Windows, not the bash.exe of WSL that Windows finds first
    bash = os.environ.get("MAAT_TEST_BASH") or shutil.which("bash")
    r = subprocess.run([bash, os.path.join(SCRIPTS, "guard-hook.sh").replace("\\", "/")], env=e, stdout=subprocess.PIPE,
                       input=json.dumps({"tool_name": "Bash", "cwd": folder, "tool_input": {"command": command}}).encode("utf-8"))
    out = r.stdout.decode("utf-8").strip()
    return r.returncode, json.loads(out)["hookSpecificOutput"] if out else None


class Rules(unittest.TestCase):
    def test_asks(self):
        for c in ASK:
            with self.subTest(c):
                self.assertIsNotNone(guard.check(c, EMPTY))

    def test_passes(self):
        for c in PASS:
            with self.subTest(c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_every_rule_has_an_example(self):
        for rule, why in guard.RULES:
            with self.subTest(rule.pattern):
                self.assertTrue(any(rule.search(c) for c in ASK), why)

    def test_second_line(self):
        self.assertIsNotNone(guard.check("ls\ngit push", EMPTY))
        self.assertIsNotNone(guard.check("ls\nrm -rf x", EMPTY))

    def test_continued_lines(self):
        # a command split with \ (bash) or ` (PowerShell) at the end of a line is one command
        for c in ["git reset \\\n  --hard", "git \\\n  push", "git reset `\n  --hard", "git reset \\\r\n  --hard", "rm \\\n -rf build"]:
            with self.subTest(c):
                self.assertIsNotNone(guard.check(c, EMPTY))

    def test_message_never_hides_production(self):
        # the words of a commit message do not ask, but production rules read the whole command
        cfg = {"production": [re.compile(r"prod\.example", re.I)], "ask": [], "allow": []}
        self.assertIsNotNone(guard.check('git commit -m "deploy to prod.example"', cfg))

    def test_destructive_git_variants(self):
        # files restored from a commit without --, repeated force, abbreviated options git accepts
        for c in ["git checkout HEAD file.txt", "git checkout HEAD~2 src/a.py b.py", "git checkout main -- a.py",
                  "git worktree remove -ff task", "git worktree remove --forc task",
                  "git restore --staged --workt file.txt", "git restore -S --w file.txt",
                  "git reset --har", "git clean --forc", "git switch --forc main", "git checkout --fo main",
                  "git branch --forc main HEAD~1",
                  # options between the commit and the file, files named without a commit, conflict sides
                  "git checkout HEAD -q file.txt", "git checkout HEAD~1 --quiet src/app.py",
                  "git checkout main --no-overlay src", "git checkout ./src", "git checkout ..", "git checkout '*.js'",
                  "git checkout :/", "git checkout --ours file.txt", "git checkout --theirs file.txt",
                  "git checkout --pathspec-from-file=list.txt", 'git checkout "$REF" "$FILE"',
                  "git restore file.txt # keep --staged", "git checkout HEAD file.txt 2>&1",
                  # PowerShell paths, an escaped quote before a comment, abbreviated options
                  "git checkout .\\src", "git checkout ..\\lib", "git checkout .\\src\\app.py",
                  "git restore it\\'s.txt #note -S", "git checkout --ou file.txt", "git checkout --th file.txt",
                  "git checkout --pathspec-from=list.txt"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git checkout main", "git checkout -b feature main", "git checkout -q main",
                  "git checkout --track origin/x", "git switch -c feature origin/main", "git restore --stag a.py",
                  "git worktree remove task", "git reset --soft HEAD~1", "git checkout -", "git checkout -b feature HEAD",
                  # a branch switch followed by a redirection, a comment or another line is not a file
                  "git checkout main 2>&1", "git checkout develop 2>/dev/null", "git checkout main > /dev/null",
                  "git checkout -q main 2>&1 | tail -2", "git checkout main 2>$null", "git checkout main *> $null",
                  "git checkout --detach main 2>&1", "git checkout -t origin/feat 2>&1", "git checkout @{-1} 2>&1",
                  "git checkout main # back to main", "wsl -- bash -lc 'git checkout develop' 2>&1",
                  "git checkout main\nnpm test", "git fetch && git checkout main\ngit pull", "git checkout $BRANCH",
                  "git checkout $(git describe --tags --abbrev=0)", "git checkout $(git rev-parse --abbrev-ref HEAD) 2>&1",
                  "git checkout --orph new", "git checkout feature\\x",
                  # index only, with quoted names, Windows paths or inside a wrapper
                  'git restore --staged "my file.txt"', "git restore --staged src\\app.py",
                  "wsl -- bash -lc 'git restore --staged x.txt'", 'bash -c "git restore --staged x.txt"']:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_restore_filename_is_not_option(self):
        # options count only before -- and outside quotes: a file name is not --staged
        for c in ["git restore -- --staged", "git restore -- file.txt -S", "git restore --source HEAD -- file.txt -S",
                  'git restore -- "report --staged.txt"', 'git restore -- "report -S.txt"',
                  "git restore 'notes -S.md'", 'git restore "-S"W a.py']:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git restore -S file.txt", "git restore --staged file.txt", "git restore --staged -- a.py",
                  'git restore --staged -- "report --worktree.txt"', "git restore -S -- -W.txt",
                  # the shell joins "-S"x into -Sx: git refuses it (unknown switch), nothing is lost
                  'git restore "-S"x a.py']:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))
        # production and project rules still come first
        cfg = {"production": [re.compile(r"prod-db", re.I)], "ask": [re.compile(r"secret", re.I)], "allow": []}
        self.assertIsNotNone(guard.check("git restore --staged prod-db.sql", cfg))
        self.assertIsNotNone(guard.check("git restore -S secret.txt", cfg))

    # 2.2.3 (audit after 2.2.2): one test per defect, each fails on 2.2.2
    def test_quoted_redirection_chars_are_arguments(self):
        # a quoted ">" is a file name, not a redirection: the option after it still counts
        for c in ['git restore --staged ">" -W file.txt', 'git restore --staged ">" --worktree file.txt',
                  "git restore --staged '<' -W file.txt", "git restore --staged \\> -W file.txt",
                  'git restore --staged ">out" -W file.txt', 'git checkout HEAD ">" file.txt',
                  "git restore --staged x.txt 2>&1 -W", "git restore --staged x.txt > out.txt -W"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git restore --staged file.txt", 'git restore -S "my file.txt"', "git checkout main 2>&1",
                  "git checkout main > /dev/null", "git checkout main *> $null", "git checkout main >> log.txt",
                  "git checkout main 2>/dev/null", "git checkout main >$null", "git checkout main 1>out 2>&1",
                  "git checkout main >| out", "git checkout main &> /dev/null", "git checkout main 2>&1 >/dev/null",
                  'git restore --staged "a > b.txt"', "git restore --staged x.txt > out.txt",
                  "wsl -- bash -lc 'git restore --staged x.txt' 2>&1", 'bash -c "git checkout main > /dev/null"']:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_destructive_merge_and_force_variants(self):
        for c in ["git checkout --merge file.txt", "git checkout --conflict=merge file.txt", "git checkout -m file.txt",
                  "git checkout --conflict diff3 file.txt", "git checkout --me file.txt", "git checkout -qm file.txt",
                  "git reset --merge HEAD", "git reset --me", "git -C repo reset --merge",
                  "git rm -f file.txt", "git rm --force file.txt", "git rm -rf src", "git rm -fr src",
                  "git rm --fo -- file.txt", "git -C repo rm -qf a.txt", "wsl -- bash -lc 'git rm -f file.txt'"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git checkout main", "git checkout -b feature", "git switch main", "git reset --soft HEAD~1",
                  "git restore --staged file.txt", "git rm --cached file.txt", "git rm --cached -f file.txt",
                  "git rm -n -f file.txt", "git rm --dry-run --force file.txt", "git rm file.txt",
                  "git reset --mixed HEAD~1", "git reset HEAD file.txt", "git reset --keep HEAD~1"]:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_option_values_are_not_flags(self):
        # the value of an option is not an option: --pathspec-from-file --staged reads the paths from a file "--staged"
        for c in ["git restore --pathspec-from-file --staged", "git restore --pathspec-from-file=--staged",
                  "git restore --pathspec-from --staged", "git restore --source --staged file.txt",
                  "git restore -s --staged file.txt", "git restore -s -S file.txt", "git restore --source HEAD -- file.txt",
                  "git restore -- --staged", "git restore -- file.txt -S", 'git restore -- "report --staged.txt"',
                  'git restore -- "report -S.txt"', "git restore -U --staged file.txt", "git restore --conflict -S x.txt",
                  "git rm --pathspec-from-file -n -f", "git rm --pathspec-from-file --cached -f"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git restore --staged file.txt", "git restore -S file.txt", 'git restore --staged -- "my file.txt"',
                  "git restore --source HEAD --staged file.txt", "git restore -sHEAD -S file.txt",
                  "git restore --source=HEAD -S file.txt", "git restore -S --source HEAD file.txt",
                  "git restore --staged --pathspec-from-file list.txt", "git restore -Ss HEAD file.txt"]:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_process_substitution_is_a_redirection(self):
        for c in ["git checkout main 2> >(tee errors.log)", "git checkout main > >(cat)", "git checkout main > /dev/null",
                  "git checkout main 2> >(grep -v warning >&2)", "git restore --staged x.txt 2> >(tee e.log)"]:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))
        # a destructive command inside the substitution is still seen
        for c in ["git checkout main 2> >(git reset --hard)", "git status > >(git checkout HEAD file.txt)",
                  "git checkout main 2> >(git restore file.txt)", "git log > >(git rm -f a.txt)",
                  "diff <(git checkout HEAD a.txt) b"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))

    def test_substitution_with_pipe_or_semicolon_inside(self):
        # what is inside >(...), <(...) or $(...) does not end the git command: the names after it still count
        for c in ["git checkout HEAD 2> >(grep -v x | cat) file.txt", "git checkout HEAD 2> >(tee a; cat) file.txt",
                  "git restore --staged 2> >(grep x | cat) -W file.txt", "git rm 2> >(cat | cat) -f a.txt"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        self.assertIsNotNone(guard.check("git checkout HEAD 2> >(a $(b $(c | d)) | e) file.txt", EMPTY))  # three levels
        for c in ["git checkout main 2> >(grep -v x | cat)", "git restore --staged a.txt 2> >(tee e; cat)"]:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_long_words_are_read_quickly(self):
        # the hook has a time limit: a slow regular expression would let the command through
        import time
        for c in ["git -c user.name=" + "ClaudeCodeAgent" * 4 + " status",
                  "git -c core.quotepath=false -c " + "a" * 60 + "=b status",
                  "git -c user.name=" + "x" * 80 + " reset --hard",
                  "git --git-dir=" + "d" * 80 + " -c " + "e" * 80 + "=" + "f" * 80 + " log !"]:
            with self.subTest(c=c[:40]):
                start = time.perf_counter()
                guard.check(c, EMPTY)
                self.assertLess(time.perf_counter() - start, 0.5)
        self.assertIsNotNone(guard.check("git -c user.name=" + "x" * 80 + " reset --hard", EMPTY))
        self.assertIsNotNone(guard.check("git " + "-C -C " * 24 + "push x", EMPTY))
        for c in ["git --no-pager log " + "--all --oneline " * 15 + "-n 50", "git " + "-a " * 30 + "status",
                  "git -C" + " " * 1500 + "x status", "git --no-pager -c a=b " + "-q " * 30 + "commit -m 'x'",
                  "git " + "-C -C " * 24 + "push x", "git " + "--work-tree -c " * 24 + "commit -m 'x'"]:
            with self.subTest(c=c[:40]):
                start = time.perf_counter()
                guard.check(c, EMPTY)
                self.assertLess(time.perf_counter() - start, 0.5)

    def test_quoted_and_escaped_options(self):
        for c in ['git checkout "-f"', "git checkout '-f' main", 'git checkout "--" file.txt', "git checkout '--force' main",
                  "git restore --staged \\-W file.txt", 'bash -c "git restore --staged \\"-W\\" f.txt"',
                  "git rm -$X a.txt", "git rm `echo -f` a.txt", "git rm -f\\ a.txt",
                  # in an option a backslash before a letter is that letter (bash reads --\force as --force)
                  "git rm --\\force x", "git checkout --\\merge f.txt", "git restore --\\worktree --staged f.txt"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git restore --staged src\\app.py", "git restore --staged .\\src\\a.py", "git checkout main",
                  'git restore --staged "a \\"b\\".txt"', "git rm --cached $F",
                  'git restore --staged "\\-W" f.txt']:  # inside double quotes bash keeps \-W: a name for git
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_negated_options_last_one_wins(self):
        # git reads on/off options in order and the last one wins (checked with real git: these delete changed files)
        for c in ["git rm -rf --cached --no-cached dir", "git rm -rf --dry-run --no-dry-run dir",
                  "git rm -f --cached --no-cached file.txt", "git rm -f --dry-run --no-dry-run file.txt",
                  "git rm -f --cached --no-cached --cached --no-cached f.txt", "git rm -f --no-ca f.txt",
                  "git rm -f --cached --no-dry -r --no-ca d", "git rm --no-force -f file.txt", "git rm -n --no-dry-run -f f.txt",
                  "git restore --staged --worktree --no-staged f.txt"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ["git rm -rf --no-cached --cached dir", "git rm -rf --no-dry-run --dry-run dir", "git rm -rf --no-dry-run -n dir",
                  "git rm -f --no-force file.txt", "git rm -r --cached dir", "git rm -rf -n dir",
                  "git restore --worktree --no-worktree --staged f.txt", "git restore --staged f.txt"]:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_quoted_git_commands_of_the_rules(self):
        # an option or a subcommand in quotes is the same for git: git reset "--hard" discards changes
        for c in ['git reset "--hard" HEAD', "git reset '--hard' HEAD", 'git reset "--merge" HEAD', "git reset '--merge' HEAD",
                  "git reset --h HEAD", "git reset --me HEAD", "git clean '-fd'", 'git clean "-f"', 'git branch "-D" x',
                  "git branch '--delete' '--force' x", 'git switch "--discard-changes" main', "git switch '-f' main",
                  'git checkout "-f" main', 'git worktree remove "--force" w', 'git "push"', 'git "push" --force',
                  "git 'reset' --hard", 'git -C x "reset" "--hard"', 'git "stash" drop', 'git "rm" -rf d', "git 'restore' f",
                  'git "checkout" -- f', 'wsl -- bash -lc "git reset \'--hard\' HEAD"', "git reset $'--hard'",
                  "git clean $'-fd'", 'bash -c "git reset \'--hard\'"']:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ['git reset "--soft" HEAD~1', 'git commit -m "git reset --hard"',
                  'git log --grep "--hard"', 'echo "--hard"', 'git "status"', 'git "checkout" main', 'git "rm" --cached -r d',
                  'git "restore" --staged f', "git switch main", "git branch -d x",
                  # quotes that look open where the arguments end (wrapper, ; & | inside quotes): no crash, no ask
                  'bash -c "git stash"', 'wsl -- bash -lc "cd /x && git stash"', 'bash -lc "git branch" 2>&1',
                  'git branch --list "feat|fix*"', 'git stash push -m "wip; x" && npm test']:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))

    def test_git_rm_is_not_the_rm_command(self):
        # git rm -r without -f refuses to remove files with changes: it is not rm -r
        for c in ["git rm -r --cached node_modules", "git rm -r old_dir", "git -C repo rm -r --cached build"]:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))
        for c in ["git rm -r -f old_dir", "git rm -rf old_dir", "git rm x.txt; rm -r dir", "git rm -r x && rm -rf y",
                  # git at the end of a line is not the git of an rm on the next one
                  "which git\nrm -r node_modules", "command -v git\nrm -r build", "cd ~/src/git\nrm -r build",
                  "echo git\nrm -r build", "git --version\nrm -r build", "git -C repo\nrm --recursive build", "git\nrm -R dir"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))

    def test_message_only_in_a_lone_command(self):
        # quotes cannot be read as every shell does: a message is skipped only when the whole command is one git
        # command; an apostrophe in a heredoc, a comment or a here-string must not turn a real command into a message
        for c in ["cat <<EOF\nit's\nEOF\necho 'x git commit -m '; git push; echo 'y'",
                  "# don't\necho 'x git commit -m '; git push; echo 'y'",
                  "git status # what's up\necho 'x git commit -m '; git reset --hard; echo 'y'",
                  "$s = @'\nit's\n'@\necho 'x git commit -m '; git push; echo 'y'"]:
            with self.subTest(c=c):
                self.assertIsNotNone(guard.check(c, EMPTY))
        for c in ['git commit -m "fix git push retry"', 'git -C repo commit -am "after git reset --hard"',
                  '/usr/bin/git tag -a v1 -m "git push --force is banned"',
                  # global options with the value in the next word
                  'git --git-dir .git commit -m "git push"', 'git --work-tree w commit -m "rm -rf build"',
                  'git -c a=b --git-dir .git tag -m "drop table x"']:
            with self.subTest(c=c):
                self.assertIsNone(guard.check(c, EMPTY))


class Config(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="maat è ")
        os.mkdir(os.path.join(self.dir, ".claude"))
        self.addCleanup(shutil.rmtree, self.dir)

    def write(self, text):
        with open(os.path.join(self.dir, ".claude", "maat.json"), "w", encoding="utf-8") as f:
            f.write(text if isinstance(text, str) else json.dumps(text))

    def check(self, command):
        return guard.check(command, guard.load_config(self.dir))

    def test_no_file(self):
        self.assertIsNone(self.check("curl https://www.example.com"))

    def test_project_rules(self):
        self.write({"production": [r"www\.example\.com"], "ask": ["script/deploy"], "allow": ["git push origin dev"]})
        self.assertIn("production", self.check("curl https://WWW.example.com"))
        self.assertIsNotNone(self.check("bash script/deploy.sh"))
        self.assertIsNone(self.check("git push origin dev"))
        self.assertIsNotNone(self.check("git push origin dev && rm -rf x"))
        self.assertIsNotNone(self.check("git push origin main"))

    def test_allow_never_covers_production(self):
        self.write({"production": ["prod"], "allow": [".*"]})
        self.assertIsNotNone(self.check("git push prod"))

    def test_config_of_version_1(self):
        self.write({"versione_schema": 1, "guardia": {"produzione": [r"www\.example\.com"], "rilascio": ["script/release.sh"]}})
        self.assertIsNotNone(self.check("curl www.example.com"))
        self.assertIsNotNone(self.check("bash script/release.sh"))

    def test_hook_asks_and_passes(self):
        rc, out = ask_hook("git push", self.dir)
        self.assertEqual((rc, out["permissionDecision"], out["hookEventName"]), (0, "ask", "PreToolUse"))
        self.assertEqual(ask_hook("git status", self.dir), (0, None))
        self.assertEqual(ask_hook("echo è «ok»", self.dir), (0, None))

    def test_hook_asks_when_the_config_is_broken(self):
        for text in ["{", "[]", '{"ask": ["("]}', '{"ask": "x", "production": "y"}', '{"guardia": []  , "ask": [1]}']:
            with self.subTest(text):
                self.write(text)
                rc, out = ask_hook("git status", self.dir)
                self.assertEqual((rc, out["permissionDecision"]), (0, "ask"))
                self.assertIn("maat.json", out["permissionDecisionReason"])

    def test_hook_asks_when_the_guard_crashes(self):
        copy = os.path.join(self.dir, "scripts")
        shutil.copytree(SCRIPTS, copy, ignore=shutil.ignore_patterns("__pycache__"))
        with open(os.path.join(copy, "guard.py"), "w") as f:
            f.write("raise SystemExit(3)\n")
        bash = os.environ.get("MAAT_TEST_BASH") or shutil.which("bash")
        r = subprocess.run([bash, os.path.join(copy, "guard-hook.sh").replace("\\", "/")], input=b"{}", stdout=subprocess.PIPE)
        self.assertEqual(json.loads(r.stdout.decode())["hookSpecificOutput"]["permissionDecision"], "ask")


class Codex(unittest.TestCase):
    """Codex does not support "ask": the guard stops the command and says how to run it once the user confirms."""
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="maat codex ")
        self.addCleanup(shutil.rmtree, self.dir)

    def test_stops_and_explains(self):
        rc, out = ask_hook("git push origin main", self.dir, codex=True)
        self.assertEqual((rc, out["permissionDecision"], out["hookEventName"]), (0, "deny", "PreToolUse"))
        self.assertIn("# maat: confirmed by the user", out["permissionDecisionReason"])
        self.assertEqual(ask_hook("git status", self.dir, codex=True), (0, None))

    def test_confirmed_command_runs(self):
        self.assertEqual(ask_hook("git push origin main # maat: confirmed by the user", self.dir, codex=True), (0, None))
        self.assertEqual(ask_hook("git push origin main  #Maat: Confirmed by the user  ", self.dir, codex=True), (0, None))
        rc, out = ask_hook("git push # maat: confirmed by the user\nrm -rf x", self.dir, codex=True)
        self.assertEqual(out["permissionDecision"], "deny", "the comment must close the whole command")

    def test_project_rules_from_cwd(self):
        os.mkdir(os.path.join(self.dir, ".claude"))
        with open(os.path.join(self.dir, ".claude", "maat.json"), "w") as f:
            json.dump({"production": ["www\\.example\\.com"]}, f)
        rc, out = ask_hook("curl https://www.example.com", self.dir, codex=True)
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertIn("production", out["permissionDecisionReason"])

    def test_claude_is_unchanged(self):
        # Claude Code sets CLAUDE_PROJECT_DIR: even with PLUGIN_ROOT around it still asks, and the comment changes nothing
        rc, out = ask_hook("git push # maat: confirmed by the user", self.dir, env={"PLUGIN_ROOT": "/x"})
        self.assertEqual(out["permissionDecision"], "ask")
        rc, out = ask_hook("git push", self.dir, env={"MAAT_HOST": "codex"})
        self.assertEqual(out["permissionDecision"], "deny", "MAAT_HOST wins")

    def test_stops_when_the_guard_crashes(self):
        copy = os.path.join(self.dir, "scripts")
        shutil.copytree(SCRIPTS, copy, ignore=shutil.ignore_patterns("__pycache__"))
        with open(os.path.join(copy, "guard.py"), "w") as f:
            f.write("raise SystemExit(3)\n")
        bash = os.environ.get("MAAT_TEST_BASH") or shutil.which("bash")
        e = {k: v for k, v in os.environ.items() if k not in ("CLAUDE_PROJECT_DIR", "MAAT_HOST")}
        e["PLUGIN_ROOT"] = self.dir
        r = subprocess.run([bash, os.path.join(copy, "guard-hook.sh").replace("\\", "/")], input=b"{}", stdout=subprocess.PIPE, env=e)
        self.assertEqual(json.loads(r.stdout.decode())["hookSpecificOutput"]["permissionDecision"], "deny")


if __name__ == "__main__":
    unittest.main()

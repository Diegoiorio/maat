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
""".strip().splitlines()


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

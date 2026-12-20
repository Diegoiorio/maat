"""Prints «hidden: <passed>/<TOTAL>» from `go test -json` output plus «check <name> PASS|FAIL» lines:
    python go-summary.py <log> <TOTAL>
Counted: every hidden test and subtest (name starting with TestHidden) that passed, and every check that passed,
over the FIXED total of the task (a hidden test that did not run, e.g. after a build failure, counts as failed)."""
import json
import sys

total = int(sys.argv[2])
res = {}
ok_checks = 0
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    line = line.strip()
    if line.startswith("check "):
        ok_checks += line.split()[-1] == "PASS"
        continue
    try:
        ev = json.loads(line)
    except ValueError:
        continue
    t = ev.get("Test")
    if t and t.startswith("TestHidden") and ev.get("Action") in ("pass", "fail", "skip"):
        res[(ev.get("Package"), t)] = ev["Action"]
ok = sum(1 for a in res.values() if a == "pass") + ok_checks
print("hidden: %d/%d" % (min(ok, total), total))

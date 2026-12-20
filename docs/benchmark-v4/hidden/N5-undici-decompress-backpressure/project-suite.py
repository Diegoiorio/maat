"""project-suite.py — the check «project-suite» of the hidden tests of N5: the project's interceptor suite
(`test/interceptors/*.js`, with the tests of the final tree) passes. Runs it with the format adapter of the task (a copy
next to this file), then reruns the files with a red at most twice: some tests of the project race real sockets
against timers, and a loaded machine must not become a failure of the agent. A test that really fails fails every
attempt. Exit 0 = PASS.
    python3 project-suite.py <out dir>      (from the root of the copied tree)"""
import os
import subprocess
import sys
import xml.etree.ElementTree as ET

here = os.path.dirname(os.path.abspath(__file__))
adapter = os.path.join(here, "adapter", "node-junit.py")
out = sys.argv[1]


def known_files():
    """{classname form: path} of every test file of the tree"""
    out = {}
    for d, _, fs in os.walk("test"):
        for f in fs:
            if f.endswith((".js", ".mjs", ".cjs")):
                p = os.path.join(d, f).replace(os.sep, "/")
                out[p.replace("/", ".")] = p
    return out


def red_files(report):
    try:
        root = ET.parse(report).getroot()
    except Exception:
        return None
    known = known_files()
    bad, n = set(), 0
    for c in root.iter("testcase"):
        n += 1
        if any(e.tag in ("failure", "error") for e in c):
            cn = c.get("classname") or ""
            bad.add(known.get(cn, cn) if cn else c.get("name") or "?")
    return bad if n else None


def run(args, label):
    report = os.path.join(out, "project-suite-%s.xml" % label)
    with open(os.path.join(out, "project-suite-%s.txt" % label), "w") as log:
        subprocess.run([sys.executable, adapter] + args[:1] + [report] + args[1:], stdout=log, stderr=subprocess.STDOUT,
                       stdin=subprocess.DEVNULL)
    return red_files(report)


bad = run([], "1")
if bad is None:
    print("project-suite: no report")
    sys.exit(1)
for attempt in (2, 3):
    if not bad:
        break
    files = sorted(f for f in bad if os.path.isfile(f))
    if len(files) != len(bad):
        print("project-suite: red outside a test file: %s" % sorted(bad))
        sys.exit(1)
    bad = run(["--only"] + files, str(attempt))
    if bad is None:
        print("project-suite: no report on attempt %d" % attempt)
        sys.exit(1)
print("project-suite: %s" % ("PASS" if not bad else "FAIL %s" % sorted(bad)))
sys.exit(0 if not bad else 1)

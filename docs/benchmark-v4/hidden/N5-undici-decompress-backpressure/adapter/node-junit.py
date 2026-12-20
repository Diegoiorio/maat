#!/usr/bin/env python3
"""node-junit.py — format adapter of the benchmark (N5): runs test files of the project with the Node test runner and
writes a JUnit report that Maat reads (report "junit"). Not part of the project: on the Maat side it is installed in
.claude/bench/ (excluded from the final diff), with node-junit-reporter.mjs next to it; the baseline side does not use it.

    python3 .claude/bench/node-junit.py [--only] <report.xml> [test files…]      (from the repository root)

Which files run: the project's interceptor suite (`test/interceptors/*.js`, what `npm run test:interceptors` runs), plus
every file named after the report that exists and is a test of the Node test runner (it mentions `node:test`). A name
`<file>::<test>` counts as its file. With --only, the interceptor suite is not added: only the named files run (the
counterproofs). The runner is the one of the project's scripts: `node --test`, a time limit of 180 s per test, files in
parallel. If a file `node-junit.skip` lies next to this script, its lines (blank lines and `#` comments left out) are the
names of the tests the task's spec declares as not counted: they are passed as `--test-skip-pattern` and reported as
skipped.

A few tests of the interceptor suite depend on timing and fail now and then on a busy machine. Without --only, the
files of the suite that came out red and that were not named run once more, and their second result is the one
reported; a named file never runs twice, so the red of a plan's test is read at once.

Each test of the runner (a `test()`, an `it()`, a `describe()`, a subtest at any depth) is one <testcase>: classname =
the path of its file from the repository root, with "/" written as "." (the form Maat matches with the plan's
`file::name`); name = its name, preceded by the names of the tests and suites that contain it, joined by "::" (so a plan
may name a test by its own name or with its parents). A failure keeps the message and the stack of the error, with
every absolute path of the repository written as its path from the root, so Maat finds the `file:line` of the red. A
file that gives no result, or that fails outside any test (it does not load, the process crashed, a timeout), is one
case with no classname, named after the file: Maat reads it as the whole file being red. Characters that XML 1.0 cannot
hold are replaced by U+FFFD. Exit status: 0 when every case passed, 1 when one failed, 2 when the runner could not run
or found no test.
"""

import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

NODE = os.environ.get("NODE", "node")
TIMEOUT_TEST_MS = os.environ.get("NODE_JUNIT_TEST_TIMEOUT", "180000")
TIMEOUT_RUN = int(os.environ.get("NODE_JUNIT_TIMEOUT", "1800"))
SUITE = "test/interceptors/*.js"
HERE = os.path.dirname(os.path.abspath(__file__))
REPORTER = os.path.join(HERE, "node-junit-reporter.mjs")
NOT_XML = re.compile("[^\t\n\r\x20-퟿-�\U00010000-\U0010ffff]")


def xml_text(s):
    return NOT_XML.sub("�", s or "")


def skip_names():
    try:
        with open(os.path.join(HERE, "node-junit.skip"), encoding="utf-8") as fh:
            lines = [l.strip() for l in fh]
    except OSError:
        return []
    return [l for l in lines if l and not l.startswith("#")]


def is_node_test(path):
    if not path.endswith((".js", ".mjs", ".cjs")) or not os.path.isfile(path):
        return False
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return "node:test" in fh.read()
    except OSError:
        return False


def rel(path):
    if not path:
        return ""
    if path.startswith("file://"):
        path = path[len("file://"):]
    return os.path.relpath(os.path.abspath(path), os.getcwd()).replace(os.sep, "/")


def main(argv):
    only = False
    if argv and argv[0] == "--only":
        only, argv = True, argv[1:]
    if not argv:
        print("usage: node-junit.py [--only] <report.xml> [test files…]", file=sys.stderr)
        return 2
    report, named = argv[0], argv[1:]
    files = [] if only else sorted(glob.glob(SUITE))
    for n in named:
        f = rel(n.split("::", 1)[0])
        if f and f not in files and is_node_test(f):
            files.append(f)
    if not files:
        print("node-junit: no test file to run", file=sys.stderr)
        return 2

    root_abs = os.getcwd().replace(os.sep, "/") + "/"

    def clean(s):
        return (s or "").replace("file://" + root_abs, "").replace(root_abs, "")

    rc, out, per_file, order, output = run_files(files)
    # A few tests of the interceptor suite depend on timing and fail now and then on a busy machine (the spec says so).
    # The files of the suite that nobody named and that came out red run once more, and their second result counts;
    # the named files (the plan's tests, the tests of the touched sources) never run twice: their red stays red.
    named_files = {rel(n.split("::", 1)[0]) for n in named}
    again = [f for f in files if f not in named_files and (f not in per_file or failed(per_file[f]))]
    if not only and again:
        print("node-junit: %d file(s) of the suite red, run once more: %s" % (len(again), " ".join(again)))
        rc2, out2, pf2, _, out_f2 = run_files(again)
        for f in again:
            if f in pf2:
                per_file[f] = pf2[f]
                if f not in order:
                    order.append(f)
            else:
                per_file.pop(f, None)
                if f in order:
                    order.remove(f)
            output[f] = out_f2.get(f, [])
        out += out2
        rc = rc or rc2

    suite = ET.Element("testsuite", name="node --test")
    count = {"n": 0, "f": 0, "s": 0}

    def case(cn, name, kind=None, msg="", text=""):
        c = ET.SubElement(suite, "testcase", classname=cn, name=xml_text(name))
        count["n"] += 1
        if kind in ("failure", "error"):
            count["f"] += 1
            ET.SubElement(c, kind, message=xml_text(clean(msg))[:4000]).text = xml_text(clean(text))
        elif kind == "skipped":
            count["s"] += 1
            ET.SubElement(c, "skipped")

    def wrapper(node, f):
        """a test that stands for the file itself (the runner names it after the file)"""
        nm = node.get("name") or ""
        return int(node.get("nesting") or 0) == 0 and (rel(nm) == f or nm == f)

    seen = set()

    def walk(node, f, parents):
        cn = f.replace("/", ".")
        if wrapper(node, f):
            bad_inside = any(c.get("kind") == "fail" for c in node["children"])
            for c in node["children"]:
                walk(c, f, parents)
            if node.get("kind") == "fail" and not bad_inside:
                case("", f, "error", "%s failed outside any test: %s" % (f, node.get("msg") or ""),
                     (node.get("msg") or "") + "\n" + (node.get("stack") or "") + "\n" + "".join(output.get(f, []))[-4000:])
            return
        name = "::".join(parents + [node.get("name") or ""])
        if node.get("skip") or node.get("todo"):
            case(cn, name, "skipped")
        elif node.get("kind") == "fail":
            where = "%s:%s" % (f, node.get("line")) if node.get("line") else f
            case(cn, name, "failure", "FAIL: %s: %s" % (name, node.get("msg") or ""),
                 "%s\n%s\n(test declared at %s)" % (node.get("msg") or "", node.get("stack") or "", where))
        else:
            case(cn, name)
        for c in node["children"]:
            walk(c, f, parents + [node.get("name") or ""])

    for f in order:
        seen.add(f)
        if not f:
            for node in per_file[f]["top"]:
                if node.get("kind") == "fail":
                    case("", "node --test", "error", node.get("msg") or "failure outside any file", node.get("stack") or "")
            continue
        for node in per_file[f]["top"]:
            walk(node, f, [])
    for f in files:
        if f not in seen:
            case("", f, "error", "no result for " + f, out[-4000:])

    suite.set("tests", str(count["n"]))
    suite.set("failures", str(count["f"]))
    suite.set("errors", "0")
    suite.set("skipped", str(count["s"]))
    root = ET.Element("testsuites")
    root.append(suite)
    ET.ElementTree(root).write(report, encoding="utf-8", xml_declaration=True)
    print("node-junit: %d files, %d cases, %d failed, %d skipped, node exit %d -> %s"
          % (len(files), count["n"], count["f"], count["s"], rc, report))
    if not count["n"]:
        return 2
    return 1 if count["f"] else 0


def failed(st):
    """whether a file's tree of tests holds a failure at any depth"""
    stack = list(st["top"])
    while stack:
        node = stack.pop()
        if node.get("kind") == "fail":
            return True
        stack += node["children"]
    return False


def run_files(files):
    """one run of the Node test runner on the files: (exit status, output, tests per file, files in order, output per file)"""
    fd, events = tempfile.mkstemp(prefix="node-junit-", suffix=".jsonl")
    os.close(fd)
    cmd = [NODE, "--test", "--test-timeout=" + TIMEOUT_TEST_MS,
           "--test-reporter=" + REPORTER, "--test-reporter-destination=" + events,
           "--test-reporter=spec", "--test-reporter-destination=stdout"]
    for s in skip_names():
        cmd.append("--test-skip-pattern=" + s)
    cmd += files
    env = dict(os.environ)
    env.pop("NODE_TEST_CONTEXT", None)
    env["NO_COLOR"] = "1"
    rc, out = 0, ""
    try:
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
                           env=env, timeout=TIMEOUT_RUN, stdin=subprocess.DEVNULL)
        rc, out = p.returncode, p.stdout
    except subprocess.TimeoutExpired as e:
        rc, out = 124, (e.stdout or b"").decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        out += "\nnode-junit: the run was stopped after %d s\n" % TIMEOUT_RUN
    except OSError as e:
        rc, out = 127, "node-junit: %s\n" % e
    sys.stdout.write(out)

    evs = []
    try:
        with open(events, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                try:
                    evs.append(json.loads(line))
                except ValueError:
                    pass
    except OSError:
        pass
    finally:
        try:
            os.unlink(events)
        except OSError:
            pass

    # the tests of each file, rebuilt from the nesting: a test ends after its subtests, so the finished tests one level
    # deeper that came since are its children
    per_file, order, output = {}, [], {}
    for ev in evs:
        if ev.get("kind") in ("stderr", "stdout"):
            f = rel(ev.get("file") or "")
            output.setdefault(f, []).append(ev.get("text") or "")
            continue
        f = rel(ev.get("file") or "")
        if f not in per_file:
            per_file[f] = {"pending": {}, "top": []}
            order.append(f)
        st = per_file[f]
        n = int(ev.get("nesting") or 0)
        node = dict(ev, children=st["pending"].pop(n + 1, []))
        for deeper in [k for k in st["pending"] if k > n + 1]:
            node["children"] = st["pending"].pop(deeper) + node["children"]
        st["pending"].setdefault(n, []).append(node)
    for f in order:
        st = per_file[f]
        for k in sorted(st["pending"]):
            st["top"] += st["pending"][k]

    return rc, out, per_file, order, output


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

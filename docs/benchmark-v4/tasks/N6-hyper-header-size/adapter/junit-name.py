#!/usr/bin/env python3
"""junit-name.py — counterproof helper of the benchmark (Rust tasks), run after cargo-junit.py by the `controprova`
command of maat.json. Not part of the project: on the Maat side it is installed in .claude/bench/ with the adapter.

    python3 .claude/bench/junit-name.py <report.xml> <name>

libtest names a test with its module path (`module::test_name`), and cargo-junit.py keeps that name. A plan may name the
test by its function only, which Maat accepts when it reads the gates, while the counterproof reader (counterproof.sh,
runner "pytest", a JUnit report) wants the name exactly as the plan wrote it. So each case whose name ends with
`::<name>` is renamed <name>; its classname (the file) and its result are left as they are. Nothing else changes. A
missing or unreadable report is left as it is (the counterproof then reads «no report»). Exit status: always 0.
"""

import sys
import xml.etree.ElementTree as ET


def main(argv):
    if len(argv) != 2 or not argv[1]:
        return 0
    report, name = argv
    try:
        tree = ET.parse(report)
    except (OSError, ET.ParseError):
        return 0
    n = 0
    for c in tree.getroot().iter("testcase"):
        if (c.get("name") or "").endswith("::" + name):
            c.set("name", name)
            n += 1
    if n:
        tree.write(report, encoding="utf-8", xml_declaration=True)
    print("junit-name: %d case(s) named %s" % (n, name))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

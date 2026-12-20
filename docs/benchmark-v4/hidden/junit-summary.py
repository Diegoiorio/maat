"""Prints «hidden: <passed>/<TOTAL>» from a JUnit XML file, over the FIXED total of the task:
    python junit-summary.py <junit.xml> <TOTAL>
A case that is missing (collection error, crash, timeout, no report) counts as failed."""
import sys
import xml.etree.ElementTree as ET

total = int(sys.argv[2])
try:
    r = ET.parse(sys.argv[1]).getroot()
except Exception:
    print("hidden: 0/%d (no report)" % total)
    sys.exit(0)
ok = 0
for c in r.iter("testcase"):
    if not any(e.tag in ("failure", "error", "skipped") for e in c):
        ok += 1
print("hidden: %d/%d" % (min(ok, total), total))

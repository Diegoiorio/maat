"""Console relay for the fake agents on Windows.

Code.exe (run as Node with ELECTRON_RUN_AS_NODE) is a GUI program: started from a terminal it gets no console, so it
could not read what Maat Studio types in the task terminal (answers, messages). This small console program starts it
with pipes and relays the terminal input to its stdin and its output to the terminal.
Usage (from the .cmd wrappers written by tools/e2e.ps1): python relay.py <Code.exe> <fake-agent.js> [agent args...]
"""
import os
import subprocess
import sys
import threading


def main():
    code, script, *args = sys.argv[1:]
    env = dict(os.environ, ELECTRON_RUN_AS_NODE="1")
    p = subprocess.Popen([code, script, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env)

    def out():
        for chunk in iter(lambda: p.stdout.read1(4096), b""):
            sys.stdout.buffer.write(chunk)
            sys.stdout.flush()

    def inp():
        try:
            for line in sys.stdin:
                p.stdin.write(line.encode("utf-8"))
                p.stdin.flush()
        except (OSError, ValueError):
            pass
        try:
            p.stdin.close()
        except OSError:
            pass

    t = threading.Thread(target=out, daemon=True)
    t.start()
    threading.Thread(target=inp, daemon=True).start()
    rc = p.wait()
    t.join(2)
    sys.exit(rc)


if __name__ == "__main__":
    main()

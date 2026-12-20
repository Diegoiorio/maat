#!/bin/bash
# repro.sh <copy-id> <script-file>: runs <script-file> (bash) inside the sandbox of the review copy <copy-id>
# (~/bench4-run/home/copies/<copy-id>, e.g. N6-baseline-R01), with the task's toolchain and PATH, cwd = the copy.
# The script file is copied into the copy as .repro.sh and removed afterwards. Output: stdout/stderr of the script.
set -u
id=${1:?copy-id}; s=${2:?script}
. "$HOME/bench4-run/env.sh"
c=$BENCH_HOME/copies/$id
[ -d "$c" ] || { echo "no copy $c"; exit 2; }
cp "$s" "$c/.repro.sh"
cd "$HOME/bench4-run/maat/docs/benchmark-v4" || exit 2
timeout 1800 bash run-bench.sh sandbox-exec "$id" -- bash .repro.sh; rc=$?
rm -f "$c/.repro.sh"
echo "[repro rc=$rc]"
( cd "$c" && git status --short | head -20 )

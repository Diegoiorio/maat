#!/bin/bash
# CI: runs the extension tests (from studio/extension). If they have not finished after $1 seconds (default 480),
# it prints the processes still alive (which test file, which child process) and stops the run: a hang becomes a
# readable failure instead of a job cancelled by the time limit, with nothing in the log.
limit=${1:-480}
node --test test/*.test.js &
pid=$!
(
  sleep "$limit"
  if kill -0 "$pid" 2>/dev/null; then
    echo "::error::tests still running after ${limit}s; processes still alive:"
    ps -eo pid,ppid,etime,args --forest 2>/dev/null || ps -axo pid,ppid,etime,command
    pkill -TERM -P "$pid" 2>/dev/null
    kill -TERM "$pid" 2>/dev/null
  fi
) &
watch=$!
wait "$pid"
code=$?
pkill -P "$watch" 2>/dev/null
kill "$watch" 2>/dev/null
exit "$code"

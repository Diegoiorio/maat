#!/bin/bash
go build -o /tmp/yq_adj_n4 . || exit 1
for e in 'if . then (1' 'if (' 'if . then 1 else (2' '.a | if (.b' 'if . then 1' '(1' 'if . then [1' 'if . then (1)'; do
  printf '%s  =>  ' "$e"
  /tmp/yq_adj_n4 -n "$e" 2>&1 | head -1
done
rm -f /tmp/yq_adj_n4

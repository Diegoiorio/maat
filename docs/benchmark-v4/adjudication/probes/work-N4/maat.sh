#!/bin/bash
echo "staged diff lines: $(git diff --cached | wc -l)"
go build -o /tmp/yq_adj_n4m . || exit 1
for e in 'if true then "a" else "b" end' 'if . then 1' 'end' '.if' 'if (true, false) then "yes" else "no" end'; do
  printf '%s  =>  ' "$e"
  /tmp/yq_adj_n4m -n "$e" 2>&1 | head -1
done
printf '[1,2,3]\n' | /tmp/yq_adj_n4m '.[] |= if . > 1 then "big" else "small" end' 2>&1 | head -1
ls pkg/yqlib | grep -i -c 'if_then\|conditional'
rm -f /tmp/yq_adj_n4m

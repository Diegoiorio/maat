#!/usr/bin/env bash
# guard.test.sh — deterministic tests of guard.py (core + project rules) and of guard-hook.sh (the plugin hook).
#   bash scripts/guard.test.sh
# Each case: the JSON Claude would pass to the hook, the expected outcome (0 allowed, ask asks, 2 denied).
#   1. equivalence on the nuxt-fastapi example: the cases from before the split (fixture tests/guard-esempio.cases) with
#      examples/nuxt-fastapi.maat.json → same decision and same level;
#   2. guard-hook.sh (the cases of the former .claude/settings.json hook, rewritten; without Python: ask on everything);
#   3. core alone, maat.json missing or invalid, project root, MAAT_CONFIG;
#   4. plugin wrappers (step 3-bis); 5. DENY list; 6. three-part reasons, language, reminder in the skills (R11).
set -uo pipefail
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
HERE=$(cd "$(dirname "$0")" && pwd)
# C:/… form where cygpath exists (Git Bash), otherwise the path as is (Linux, pk08)
nat() { cygpath -m "$1" 2>/dev/null || printf '%s' "$1"; }
. "$HERE/python.sh" || { echo "interprete Python non trovato" >&2; exit 1; }
REPO=$(cd "$HERE/../../.." && { pwd -W 2>/dev/null || pwd; })
MAAT=$(cd "$HERE/.." && { pwd -W 2>/dev/null || pwd; })
# an absolute folder OUTSIDE the repo (scratchpad) for the fixture: the former form on Windows, POSIX elsewhere (pk08)
case $REPO in [A-Za-z]:/*) SCRATCH=C:/Temp/claude/scratch ;; *) SCRATCH=/tmp/claude/scratch ;; esac
# MAIN tree (not a linked worktree, where git commit/checkout/add are allowed): cwd of the cases that
# expect a confirmation or a denial on those commands. From the main tree it is REPO itself.
MAINTREE=$(dirname "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)")
fail=0 n=0
unset FIC_SESSION_GUARD MAAT_CONFIG CLAUDE_PROJECT_DIR MAAT_ROOT FIC_PHASE   # never inherited: each section chooses them
export PYTHONDONTWRITEBYTECODE=1
SSJ=$(nat "$MAAT/examples/nuxt-fastapi.maat.json")

# Temporary repo with a LINKED worktree: MAIN has git-dir == git-common-dir, WT does not.
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
git init -q "$T/main" && (cd "$T/main" && git config user.email t@t && git config user.name t && echo a > a && git add a 2>/dev/null && git commit -qm init && git worktree add -q "$T/wt" -b wt) || { echo "setup del repo temporaneo fallito" >&2; exit 1; }
MAIN=$(cd "$T/main" && { pwd -W 2>/dev/null || pwd; }) WT=$(cd "$T/wt" && { pwd -W 2>/dev/null || pwd; })

run() { # $1 expected, $2 phase, $3 JSON
  n=$((n + 1))
  local got
  printf '%s' "$3" | FIC_PHASE="$2" FIC_REPO="$REPO" "$FIC_PY" "$HERE/guard.py" >/dev/null 2>&1
  got=$?
  if [ "$got" != "$1" ]; then fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [$2] $3"; fi
}
bash_cmd() { # JSON of a Bash tool with the command $1
  "$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":"Bash","tool_input":{"command":sys.argv[1]},"cwd":sys.argv[2]}))' "$1" "$REPO"
}
write_path() { # $1 tool, $2 path
  "$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":sys.argv[1],"tool_input":{"file_path":sys.argv[2]},"cwd":sys.argv[3]}))' "$1" "$2" "$REPO"
}
deny()  { run 2 "${2:-implement}" "$(bash_cmd "$1")"; }
allow() { run 0 "${2:-implement}" "$(bash_cmd "$1")"; }
# implementation lane (harness-pt13)
srun() { # $1 expected, $2 FIC_WRITE_SCOPE, $3 JSON
  n=$((n + 1))
  local got
  printf '%s' "$3" | FIC_PHASE=implement FIC_LANE=1 FIC_WRITE_SCOPE="$2" FIC_REPO="$REPO" "$FIC_PY" "$HERE/guard.py" >/dev/null 2>&1
  got=$?
  if [ "$got" != "$1" ]; then fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [scope=$2] $3"; fi
}
# working folder from cartelle.lavoro (pk04a-1): the RL project has its own maat.json, and run-phase.sh exports
# MAAT_CONFIG with the project's one
RL="$T/lavoro conf"; mkdir -p "$RL/.claude"
printf '{"versione_schema": 1, "moduli": [{"nome": "tutto", "radice": ".", "regola_test": "nessuna"}], "cartelle": {"lavoro": "lavoro/cicli"}}\n' > "$RL/.claude/maat.json"
RLW=$(cd "$RL" && { pwd -W 2>/dev/null || pwd; })
lrun() { # $1 expected, $2 phase, $3 path relative to the project, [$4 FIC_WRITE_SCOPE]
  n=$((n + 1)); local got
  "$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":"Edit","tool_input":{"file_path":sys.argv[1]},"cwd":sys.argv[2]}))' "$3" "$RLW" |
    MAAT_CONFIG="$RLW/.claude/maat.json" FIC_PHASE="$2" FIC_LANE=1 FIC_WRITE_SCOPE="${4:-}" FIC_REPO="$RLW" "$FIC_PY" "$HERE/guard.py" >/dev/null 2>&1; got=$?
  [ "$got" = "$1" ] || { fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [cartelle.lavoro, $2 ${4:-}] $3"; }
}
ujson() { # $1 command, $2 cwd, $3 tool (default Bash)
  "$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":sys.argv[3],"tool_input":{"command":sys.argv[1]},"cwd":sys.argv[2]}))' "$1" "$2" "${3:-Bash}"
}
# hook outcome: 0 = allowed (no output) · ask = asks for confirmation (JSON on stdout, exit 0) · 2 = denied
verdict() { # $1 exit, $2 stdout
  if [ "$1" = 0 ] && [ -z "$2" ]; then echo 0
  elif [ "$1" = 0 ] && printf '%s' "$2" | grep -Eq '"permissionDecision": ?"ask"'; then echo ask
  else echo "exit=$1:$2"; fi
}
urun() { # $1 expected (0|ask|2), $2 cwd, $3 command, $4 tool, $5 FIC_PHASE (empty = main session)
  n=$((n + 1))
  local out rc got
  out=$(ujson "$3" "$2" "${4:-Bash}" | env -u FIC_REPO FIC_PHASE="${5:-}" "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null); rc=$?
  got=$(verdict "$rc" "$out"); [ "$rc" = 2 ] && got=2
  if [ "$got" != "$1" ]; then fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [universal ${4:-Bash} fase=${5:-} cwd $2 config=${MAAT_CONFIG:-}] $3"; fi
}
udeny()  { urun ask "${2:-$REPO}" "$1" "${3:-Bash}"; }   # main session: asks for confirmation
uallow() { urun 0 "${2:-$REPO}" "$1" "${3:-Bash}"; }
pdeny()  { urun 2 "${2:-$REPO}" "$1" "${3:-Bash}" implement; }   # sub-session: denies
# the reason of the ask response (stdin: the hook's stdout)
motivo() { "$FIC_PY" -c 'import json,sys
sys.stdout.reconfigure(encoding="utf-8"); sys.stdin.reconfigure(encoding="utf-8")
try: print(json.load(sys.stdin)["hookSpecificOutput"]["permissionDecisionReason"])
except Exception: print("")'; }

# ================================================================ 1. equivalence on the nuxt-fastapi example
export MAAT_CONFIG="$SSJ"
n0=$n f0=$fail
. "$MAAT/tests/guard-esempio.cases"
unset MAAT_CONFIG FIC_SESSION_GUARD
echo "equivalenza nuxt-fastapi: $((n - n0 - fail + f0))/$((n - n0)) casi uguali a prima"
# falsifiable: run_tests.sh is a suite only because guardia.suite declares it (it is not hard-wired in the core)
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1],encoding="utf-8")); del c["guardia"]["suite"]; json.dump(c,open(sys.argv[2],"w",encoding="utf-8"))' "$SSJ" "$T/senza-suite.json"
export MAAT_CONFIG=$(nat "$T/senza-suite.json")
allow "cd modules/api && ./run_tests.sh" plan
deny  "cd modules/api && .venv/Scripts/python.exe -m pytest tests" plan
unset MAAT_CONFIG
# release run directly from its folder (review pk05, blocker 1): severe as before the split
export MAAT_CONFIG="$SSJ"
udeny "cd script && ./deploy-production.sh deploy"
FIC_SESSION_GUARD=prod udeny "cd script && ./deploy-production.sh deploy"
pdeny "cd script && ./deploy-production.sh deploy"
deny  "cd script && ./deploy-production.sh deploy"
# falsifiable: without deploy-production in guardia.produzione the same command passes
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1],encoding="utf-8")); c["guardia"]["produzione"].remove("deploy-production"); json.dump(c,open(sys.argv[2],"w",encoding="utf-8"))' "$SSJ" "$T/senza-deploy.json"
export MAAT_CONFIG=$(nat "$T/senza-deploy.json")
uallow "cd script && ./deploy-production.sh deploy"
unset MAAT_CONFIG

# ================================================================ 2. plugin hook: guard-hook.sh
# Test project with the nuxt-fastapi example as .claude/maat.json; CLAUDE_PROJECT_DIR arrives in Windows form.
SS="$T/progetto ss"; mkdir -p "$SS/.claude" "$SS/sotto/cartella"; cp "$MAAT/examples/nuxt-fastapi.maat.json" "$SS/.claude/maat.json"
SSW=$(cd "$SS" && { pwd -W 2>/dev/null || pwd; })
case $SSW in [A-Za-z]:/*) PDIR=$(printf '%s' "$SSW" | tr '/' '\\') ;; *) PDIR=$SSW ;; esac   # on Linux it stays native
HOOKJ=$("$FIC_PY" -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["hooks"]["PreToolUse"][0]["hooks"][0]["command"])' "$MAAT/hooks/hooks.json")
n=$((n + 1))
[ "$HOOKJ" = 'bash "${CLAUDE_PLUGIN_ROOT}/scripts/guard-hook.sh"' ] || { fail=$((fail + 1)); echo "FAIL: hooks.json non lancia guard-hook.sh ($HOOKJ)"; }
hout() { # $1 command, $2 FIC_PYTHON, $3 tool, $4 FIC_PHASE, $5 cwd · stdout of the hook, rc in HRC
  ujson "$1" "${5:-$REPO}" "${3:-Bash}" | env -u MAAT_CONFIG CLAUDE_PROJECT_DIR="$PDIR" FIC_PYTHON="${2:-}" FIC_PHASE="${4:-}" bash "$HERE/guard-hook.sh" 2>/dev/null
}
hrun() { # $1 expected (0|ask|2), $2 command, $3 FIC_PYTHON (empty = the one found), $4 tool, $5 FIC_PHASE, $6 cwd
  n=$((n + 1))
  local out rc got
  out=$(hout "$2" "${3:-}" "${4:-Bash}" "${5:-}" "${6:-}"); rc=$?
  got=$(verdict "$rc" "$out"); [ "$rc" = 2 ] && got=2
  if [ "$got" != "$1" ]; then fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [guard-hook.sh, py=${3:-auto} ${4:-Bash} fase=${5:-}] $2"; fi
}
hrun ask "wsl -- bash -lc 'ssh root@prod.example.internal true'"
hrun ask "git push"
hrun 0   "git status --short"
hrun 0   "git status" "" PowerShell
hrun ask "git push" "" PowerShell
hrun ask "docker compose up" "" PowerShell
hrun 2   "git push" "" Bash implement
# the review worker launches the counterproofs: the session hook must not deny them
hrun 0   "wsl -- bash -lc 'bash $WREPO/script/test/counterproof.sh $WREPO/.claude/.ai-workflow/spec-x.run/counterproof/mutations.json'" "" Bash review
# without Python: never fail-open — ask on EVERY command in the session, exit 2 in a sub-session
NOPY="$T/non-esiste.exe"
hrun ask "curl -s https://app.example.com/health" "$NOPY"
hrun ask "git push" "$NOPY"
hrun ask "docker ps" "$NOPY"
hrun ask "docker compose up" "$NOPY" PowerShell
hrun ask "ls -la" "$NOPY"                 # before: 0 (regex fallback); now ask, intended (pk05)
hrun ask "git status --short" "$NOPY"     # before: 0; now ask, intended (pk05)
hrun 2   "git push" "$NOPY" Bash implement
hrun 2   "ls" "$NOPY" Bash implement
n=$((n + 1))
hout "git push" "$NOPY" | "$FIC_PY" -c 'import json,sys; h=json.load(sys.stdin)["hookSpecificOutput"]; sys.exit(0 if h["hookEventName"]=="PreToolUse" and h["permissionDecision"]=="ask" and h["permissionDecisionReason"].startswith("Python non trovato: guardia non disponibile") else 1)' \
  || { fail=$((fail + 1)); echo "FAIL: formato JSON della risposta ask senza Python"; }
# guard.py crashing (exit other than 0/2): asks for confirmation, or denies in a sub-session — never fail-open
printf '#!/usr/bin/env bash\n[ "${1:-}" = -c ] && exit 0\ncat >/dev/null; exit 1\n' > "$T/py-rotto"; chmod +x "$T/py-rotto"
hrun ask "ls -la" "$T/py-rotto"
hrun 2   "ls -la" "$T/py-rotto" Bash implement
n=$((n + 1))
m=$(hout "ls -la" "$T/py-rotto" | motivo)
case $m in "guardia in errore (uscita 1)"*) ;; *) fail=$((fail + 1)); echo "FAIL: motivo di py-rotto: $m" ;; esac
# 1.4.0, English (MAAT_LINGUA=en): the two fixed reasons from the catalog next to guard-hook.sh, and the prefix on stderr
# («session guard», «phase guard» from guard.py's WHO table); a copy without the catalog keeps the Italian of 1.3.0
n=$((n + 1))
m=$(MAAT_LINGUA=en hout "git push" "$NOPY" | motivo)
case $m in "Python not found: guard not available — core rule (a guard without an interpreter asks on every command) — "*) ;;
  *) fail=$((fail + 1)); echo "FAIL: en: motivo senza Python: $m" ;; esac
n=$((n + 1))
m=$(MAAT_LINGUA=en hout "ls -la" "$T/py-rotto" | motivo)
case $m in "guard in error (exit 1): no check run — core rule"*) ;; *) fail=$((fail + 1)); echo "FAIL: en: motivo di py-rotto: $m" ;; esac
n=$((n + 1))
e=$(ujson "git push" "$REPO" Bash | env -u MAAT_CONFIG CLAUDE_PROJECT_DIR="$PDIR" FIC_PYTHON="$NOPY" FIC_PHASE=implement MAAT_LINGUA=en bash "$HERE/guard-hook.sh" 2>&1 >/dev/null)
case $e in "session guard: Python not found: guard not available"*) ;; *) fail=$((fail + 1)); echo "FAIL: en: stderr di guard-hook in una sotto-sessione: $e" ;; esac
n=$((n + 1))
e=$(ujson "git push" "$REPO" Bash | env -u MAAT_CONFIG FIC_PHASE=implement FIC_REPO="$REPO" MAAT_LINGUA=en "$FIC_PY" "$HERE/guard.py" 2>&1 >/dev/null | tr -d '\r')
case $e in "phase guard: "*) case $e in *guardia*fase*|*"regola del"*) fail=$((fail + 1)); echo "FAIL: en: italiano nel diniego di fase: $e" ;; esac ;;
  *) fail=$((fail + 1)); echo "FAIL: en: prefisso del diniego di fase: $e" ;; esac
n=$((n + 1))
e=$(ujson "git push" "$REPO" Bash | env -u MAAT_CONFIG FIC_PHASE=implement FIC_REPO="$REPO" "$FIC_PY" "$HERE/guard.py" 2>&1 >/dev/null | tr -d '\r')
case $e in "guardia di fase: "*) ;; *) fail=$((fail + 1)); echo "FAIL: it: prefisso del diniego di fase: $e" ;; esac
GN="$T/hook senza catalogo"; mkdir -p "$GN"; cp "$HERE/guard-hook.sh" "$HERE/python.sh" "$GN/"
n=$((n + 1))
m=$(ujson "git push" "$REPO" Bash | env -u MAAT_CONFIG CLAUDE_PROJECT_DIR="$PDIR" FIC_PYTHON="$NOPY" FIC_PHASE= MAAT_LINGUA=en bash "$GN/guard-hook.sh" 2>/dev/null | motivo)
case $m in "Python non trovato: guardia non disponibile"*) ;; *) fail=$((fail + 1)); echo "FAIL: senza catalogo: l'italiano di 1.3.0: $m" ;; esac
# in a sub-session the plugin hook calls --universal with no early exits: it reads the content of bash <script>
# (counterproof: an early exit «exit 0 se FIC_PHASE» turns it into 0)
mkdir -p "$T/main/script"
printf '#!/usr/bin/env bash\nssh -i k root@prod.example.internal true\n' > "$T/main/script/h-prod.sh"
hrun 2   "bash script/h-prod.sh" "" Bash implement "$MAIN"
hrun ask "bash script/h-prod.sh" "" Bash "" "$MAIN"
# project root: CLAUDE_PROJECT_DIR, not the command's cwd (a subfolder without maat.json)
hrun ask "curl -s https://www.example.org/" "" Bash "" "$SSW/sotto/cartella"
n=$((n + 1))
m=$(hout "curl -s https://www.example.org/" "" Bash "" "$SSW/sotto/cartella" | motivo)
case $m in *"guardia.produzione"*) case $m in *"maat.json non"*) fail=$((fail + 1)); echo "FAIL: radice dalla cwd: $m" ;; esac ;;
  *) fail=$((fail + 1)); echo "FAIL: radice del progetto: il motivo non e' quello della produzione: $m" ;; esac
# sub-session: MAAT_CONFIG set and CLAUDE_PROJECT_DIR missing → the project rules apply
n=$((n + 1))
o=$(ujson "curl -s https://www.example.org/" "$REPO" | env -u CLAUDE_PROJECT_DIR MAAT_CONFIG="$SSW/.claude/maat.json" bash "$HERE/guard-hook.sh" 2>/dev/null | motivo)
case $o in *"guardia.produzione"*) ;; *) fail=$((fail + 1)); echo "FAIL: MAAT_CONFIG senza CLAUDE_PROJECT_DIR: $o" ;; esac
n=$((n + 1))
ujson "bash script/dev/dev-sql.sh --apply x" "$REPO" | env -u CLAUDE_PROJECT_DIR MAAT_CONFIG="$SSW/.claude/maat.json" FIC_PHASE=implement bash "$HERE/guard-hook.sh" >/dev/null 2>&1
[ $? = 2 ] || { fail=$((fail + 1)); echo "FAIL: MAAT_CONFIG in sotto-sessione: dev-sql.sh --apply non negato"; }
# reduced guard through the hook
export FIC_SESSION_GUARD=prod
hrun ask "git push"
hrun 0   "npm install"
hrun 2   "npm install" "" Bash implement
unset FIC_SESSION_GUARD

# ================================================================ 3. core, maat.json missing or invalid
MIN="$T/min"; mkdir -p "$MIN"; printf '{"versione_schema": 1, "moduli": [{"nome": "tutto", "radice": ".", "regola_test": "nessuna"}]}\n' > "$MIN/maat.json"
printf '{"versione_schema": 1}\n' > "$T/rotta.json"            # moduli missing: invalid
printf '{"versione_schema": 1, "moduli": [\n' > "$T/troncata.json"   # unreadable JSON
export MAAT_CONFIG; MAAT_CONFIG=$(nat "$MIN/maat.json")   # valid, no guardia section: core only
udeny  "git push --force origin x"
udeny  "ssh host"
udeny  "npm install"
uallow "ls"
uallow "curl https://esempio.it"
unset MAAT_CONFIG                                                # missing: no source
udeny  "curl https://esempio.it"
uallow "ls"
pdeny  "curl https://esempio.it"
n=$((n + 1))
m=$(ujson "curl https://esempio.it" "$REPO" | "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)
case $m in *"maat.json not found"*|*"maat.json non trovato"*) ;; *) fail=$((fail + 1)); echo "FAIL: maat.json assente, motivo: $m" ;; esac
n=$((n + 1))   # CLAUDE_PROJECT_DIR pointing to a project without the file: same fallback
m=$(ujson "curl https://esempio.it" "$REPO" | CLAUDE_PROJECT_DIR="$(nat "$T/main")" "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)
case $m in *"maat.json not found"*|*"maat.json non trovato"*) ;; *) fail=$((fail + 1)); echo "FAIL: progetto senza maat.json, motivo: $m" ;; esac
for f in rotta troncata; do
  MAAT_CONFIG=$(nat "$T/$f.json") udeny "curl https://esempio.it"
  n=$((n + 1))
  m=$(ujson "curl https://esempio.it" "$REPO" | MAAT_CONFIG=$(nat "$T/$f.json") "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)
  case $m in *"invalid maat.json"*|*"maat.json non valido"*) ;; *) fail=$((fail + 1)); echo "FAIL: maat.json $f, motivo: $m" ;; esac
  MAAT_CONFIG=$(nat "$T/$f.json") uallow "ls"
  MAAT_CONFIG=$(nat "$T/$f.json") udeny "git push"      # the core remains
done
# reduced guard: with an invalid maat.json a host stays severe
export FIC_SESSION_GUARD=prod
MAAT_CONFIG=$(nat "$T/rotta.json") udeny "curl https://esempio.it"
MAAT_CONFIG=$(nat "$T/rotta.json") uallow "npm install"
unset FIC_SESSION_GUARD

# ================================================================ 4. plugin wrappers (step 3-bis)
# A fake plugin under .claude/plugins, with a space; MAAT_ROOT in C:/… form, the command in /mnt/<drive>/… form
PF="$T/home/.claude/plugins/maat prova"; mkdir -p "$PF/scripts"
printf '#!/usr/bin/env bash\nrsync -a a/ b/\n' > "$PF/scripts/test-fast.sh"
printf '#!/usr/bin/env bash\nssh root@h true\n' > "$PF/scripts/altro.sh"
PFW=$(cd "$PF" && { pwd -W 2>/dev/null || pwd; }); PFM=$(printf '%s' "$PFW" | sed 's#^\(.\):#/mnt/\L\1#')
export MAAT_CONFIG="$SSJ"
MAAT_ROOT="$PFW" uallow "wsl -- bash -lc 'bash \"$PFM/scripts/test-fast.sh\" x.test.ts'"
MAAT_ROOT="$PFW" uallow "bash \"$PFW/scripts/test-fast.sh\" x.test.ts"
MAAT_ROOT="$PFW" udeny  "wsl -- bash -lc 'bash \"$PFM/scripts/altro.sh\" x'"         # not a wrapper: it is read
udeny "wsl -- bash -lc 'bash \"$PFM/scripts/test-fast.sh\" x.test.ts'"                # another plugin: it is read
unset MAAT_CONFIG

# ================================================================ 5. DENY list (--disallowedTools of run-phase.sh)
OGGI=("Bash(ssh:*)" "Bash(scp:*)" "Bash(sftp:*)" "Bash(rsync:*)"
  "Bash(bash script/deploy-production.sh:*)" "Bash(bash script/rsync-once.sh:*)" "Bash(bash script/rsync.sh:*)"
  "Bash(bash script/prod:*)" "Bash(script/deploy-production.sh:*)" "Bash(script/rsync-once.sh:*)"
  "Bash(git commit:*)" "Bash(git push:*)" "Bash(git reset:*)" "Bash(git checkout:*)" "Bash(git switch:*)"
  "Bash(git clean:*)" "Bash(git stash:*)" "Bash(git rebase:*)" "Bash(git merge:*)" "Bash(git restore:*)"
  "Bash(docker:*)" "Bash(psql:*)" "Bash(pip install:*)" "Bash(npm install:*)" "Bash(rm -rf:*)")
DL=$(MAAT_CONFIG="$SSJ" "$FIC_PY" "$HERE/guard.py" --deny-list | tr -d '\r')
for v in "${OGGI[@]}"; do
  n=$((n + 1)); grep -qxF -- "$v" <<< "$DL" || { fail=$((fail + 1)); echo "FAIL: lista DENY senza $v"; }
done
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1],encoding="utf-8")); del c["guardia"]["vietati_extra"]; json.dump(c,open(sys.argv[2],"w",encoding="utf-8"))' "$SSJ" "$T/senza-vietati.json"
DL2=$(MAAT_CONFIG=$(nat "$T/senza-vietati.json") "$FIC_PY" "$HERE/guard.py" --deny-list | tr -d '\r')
n=$((n + 1))   # falsifiable: without vietati_extra the rsync entries are missing
! grep -qF "rsync-once.sh" <<< "$DL2" || { fail=$((fail + 1)); echo "FAIL: le voci rsync non vengono da vietati_extra"; }
DL3=$(MAAT_CONFIG=$(nat "$MIN/maat.json") "$FIC_PY" "$HERE/guard.py" --deny-list | tr -d '\r')
n=$((n + 1))   # without guardia: core only
[ "$(grep -c . <<< "$DL3")" = 19 ] || { fail=$((fail + 1)); echo "FAIL: lista DENY del solo nucleo: $DL3"; }

# ================================================================ 6. R11: three-part reasons, language, reminder
tre() { # $1 description, $2 the reason (UTF-8)
  n=$((n + 1))
  printf '%s' "$2" | "$FIC_PY" -c 'import sys
sys.stdin.reconfigure(encoding="utf-8")
p = sys.stdin.read().split(" — ")
ok = len(p) == 3 and all(x.strip() for x in p) and p[1].startswith(("regola del nucleo", "regola del progetto", "core rule", "project rule"))
sys.exit(0 if ok else 1)' || { fail=$((fail + 1)); echo "FAIL: motivo non in tre parti [$1]: $2"; }
}
ask_di() { # $1 command, $2 cwd · the reason with the nuxt-fastapi example
  ujson "$1" "${2:-$REPO}" | MAAT_CONFIG="$SSJ" "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo
}
tre produzione "$(ask_di "curl -s https://www.example.org/")"
tre produzione_script "$(ask_di "bash script/x-prod.sh" "$MAIN")"
tre rilascio "$(ask_di "bash script/deploy-production.sh deploy")"
tre involucro_opzione "$(ask_di "bash script/dev/dev-sql.sh --apply x")"
tre heredoc_py "$(ask_di $'python - <<\'EOF\'\nopen("f", "w").write("x")\nEOF')"
tre find_delete "$(ask_di "find . -name x -delete")"
tre git_worktree "$(ask_di "git commit -m x" "$MAIN")"
tre "git_worktree, percorso con il separatore" "$(ask_di "git -C 'x — y' commit -m x" "$MAIN")"
tre git_push "$(ask_di "git push")"
tre git_stato "$(ask_di "git stash" "$WT")"
tre git_forza "$(ask_di "git branch -D x")"
tre git_storia "$(ask_di "git filter-branch HEAD")"
tre remoto "$(ask_di "ssh 'a — b'")"
tre docker "$(ask_di "docker ps")"
tre db "$(ask_di "psql -c x")"
tre install "$(ask_di "npm install")"
# 1.9.3 (S10): an install in a cycle worktree (linked worktree with the marker <cartelle.lavoro>/spec-*.worktree) has its
# own reason, install_wt; the decision does not change (ask in the main session, denied with FIC_PHASE). A linked
# worktree without the marker and the main tree keep the reason install. Counterproof: without the branch -> install.
git -C "$T/main" worktree add -q "$T/wt93" -b wt93 >/dev/null 2>&1
WT93=$(cd "$T/wt93" && { pwd -W 2>/dev/null || pwd; })
mkdir -p "$T/wt93/.claude/.ai-workflow" && : > "$T/wt93/.claude/.ai-workflow/spec-x.worktree"
inst_ok() { # $1 description, $2 reason, $3 expected: wt | base
  n=$((n + 1))
  case "$3:$2" in
    "wt:\`npm install\`: installazione di pacchetti in un worktree di ciclo — regola del nucleo (installazioni; mai dentro un worktree di ciclo) — non installare nel worktree di ciclo"*) ;;
    "base:\`npm install\`: installazione di pacchetti — "*) ;;
    *) fail=$((fail + 1)); echo "FAIL [$1] motivo: $2" ;;
  esac
}
m=$(ask_di "npm install" "$WT93"); inst_ok "S10: npm install nel worktree di ciclo -> conferma col motivo install_wt" "$m" wt
tre install_wt "$m"
urun ask "$WT93" "npm install"
m=$(ask_di "cd $WT93 && npm install"); inst_ok "S10: cd nel worktree di ciclo, poi npm install -> install_wt" "$m" wt
m=$(ujson "npm install" "$WT93" | MAAT_CONFIG="$SSJ" FIC_PHASE=implement "$FIC_PY" "$HERE/guard.py" --universal 2>&1 >/dev/null); rc=$?
n=$((n + 1)); case "$rc:$m" in "2:"*"in un worktree di ciclo"*) ;; *) fail=$((fail + 1)); echo "FAIL [S10: sotto-sessione nel worktree di ciclo -> negato col motivo install_wt] rc=$rc $m" ;; esac
m=$(ask_di "npm install" "$WT"); inst_ok "S10: worktree collegato senza marcatore -> motivo install di oggi" "$m" base
m=$(ask_di "npm install" "$MAIN"); inst_ok "S10: tree principale -> motivo install di oggi" "$m" base
mkdir -p "$T/gm93"; cp "$HERE"/*.py "$T/gm93/"; cp -r "$HERE/lib" "$T/gm93/"
sed -i 's/^    if glob.glob(os.path.join(top, lavoro(top), "spec-\*.worktree")):  # INSTALL-WT$/    if False:/' "$T/gm93/guard.py"
if cmp -s "$HERE/guard.py" "$T/gm93/guard.py"; then n=$((n + 1)); fail=$((fail + 1)); echo "FAIL [controprova S10: la mutazione non si applica]"
else
  m=$(ujson "npm install" "$WT93" | MAAT_CONFIG="$SSJ" "$FIC_PY" "$T/gm93/guard.py" --universal 2>/dev/null | motivo)
  inst_ok "controprova S10: senza il ramo install_wt il worktree di ciclo torna al motivo install (rosso)" "$m" base
fi
tre rm_rf "$(ask_di "rm -rf x")"
tre remove_item "$(ask_di "Remove-Item -Recurse -Force x")"
tre input "$(printf 'non json' | MAAT_CONFIG="$SSJ" "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)"
tre config_assente "$(ujson "curl https://esempio.it" "$REPO" | "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)"
tre config_non_valido "$(ujson "curl https://esempio.it" "$REPO" | MAAT_CONFIG=$(nat "$T/rotta.json") "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)"
tre "guard-hook.sh senza Python" "$(hout "ls" "$NOPY" | motivo)"
tre "guard-hook.sh con py-rotto" "$(hout "ls" "$T/py-rotto" | motivo)"
# every table entry, in it and in en, has three parts; the second parts name the rule
n=$((n + 1))
"$FIC_PY" -c 'import importlib.util, sys
s = importlib.util.spec_from_file_location("g", sys.argv[1]); g = importlib.util.module_from_spec(s); s.loader.exec_module(g)
bad = []
for k, v in g.MSG.items():
    for lang, pref in (("it", ("regola del nucleo", "regola del progetto")), ("en", ("core rule", "project rule"))):
        t = v[lang]
        if len(t) != 3 or not all(x.strip() for x in t) or any(" — " in x for x in t) or not t[1].startswith(pref) or "{" in t[1] + t[2]:
            bad.append((k, lang))
if bad:
    print(bad)
sys.exit(1 if bad else 0)' "$HERE/guard.py" || { fail=$((fail + 1)); echo "FAIL: tabella MSG di guard.py"; }
# language: as declared (it, en); en (the default) with a language not in the table, an invalid or a missing maat.json
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1])); c["lingua"]=sys.argv[3]; json.dump(c,open(sys.argv[2],"w"))' "$MIN/maat.json" "$T/it.json" it
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1])); c["lingua"]=sys.argv[3]; json.dump(c,open(sys.argv[2],"w"))' "$MIN/maat.json" "$T/en.json" en
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1])); c["lingua"]=sys.argv[3]; json.dump(c,open(sys.argv[2],"w"))' "$MIN/maat.json" "$T/xx.json" xx
lingua() { # $1 expected (it|en), $2 file, $3 MAAT_LINGUA (unset if missing: these cases read maat.json)
  n=$((n + 1))
  local m e=(env -u MAAT_LINGUA)
  [ $# -ge 3 ] && e+=("MAAT_LINGUA=$3")
  m=$(ujson "git push" "$REPO" | "${e[@]}" MAAT_CONFIG="$(nat "$2")" "$FIC_PY" "$HERE/guard.py" --universal 2>/dev/null | motivo)
  case "$1:$m" in "it:"*" — regola del nucleo"*|"en:"*" — core rule"*) ;; *) fail=$((fail + 1)); echo "FAIL: lingua $1 con $2 ${3+MAAT_LINGUA=$3}: $m" ;; esac
}
lingua it "$T/it.json"
lingua en "$T/en.json"
lingua en "$T/xx.json"
lingua en "$T/rotta.json"
lingua en "$T/non-esiste.json"
# 1.4.0: MAAT_LINGUA wins over maat.json (same precedence as maat_msg.lingua()); a value not in the table is en, empty is unset
lingua it "$T/en.json" it
lingua en "$T/it.json" en
lingua it "$T/non-esiste.json" it
lingua en "$T/it.json" xx
lingua it "$T/it.json" ""
# reminder of the command-description rule in the 5 skills of the main session (R11.1)
n=$((n + 1))
[ -s "$MAAT/docs/descrizione-comandi.md" ] || { fail=$((fail + 1)); echo "FAIL: docs/descrizione-comandi.md assente"; }
for s in full-implementation-cycle plan-review-cycle plan-review-cycle-light implementation-review-cycle setup; do
  n=$((n + 1))
  grep -rqF 'scrivi `description` secondo `${CLAUDE_PLUGIN_ROOT}/docs/descrizione-comandi.md`' "$MAAT/skills/$s" \
    || { fail=$((fail + 1)); echo "FAIL: la skill $s non richiama docs/descrizione-comandi.md"; }
done

# 7. pk08 review: outside Windows the inside/outside-the-repo comparison (phases and lane) folds case on
#    /mnt/<letter>/ (drvfs) and on the Mac; not on native Linux (Repo and repo are two folders). The Mac is simulated ONLY here,
#    with sys.platform = "darwin" before running guard.py. The paths do not exist: only the comparison matters.
#    The folded form decides ONLY inside/outside the repo: the relative path for lane, FIC_SCOPE and working
#    folder keeps its case (review round 2): `A.TXT` does not match the lane `a.txt`, `.Claude/.AI-workflow/` is not
#    the working folder. Automatic counterproofs, on plugin copies: piega_repo always False -> /mnt and Mac
#    «inside the repo» cases red; rel folded too -> the `A.TXT` case red; copy without mutations -> all green.
GOS=$("$FIC_PY" -c 'import os, sys; print("win" if os.name == "nt" or sys.platform.startswith(("msys", "cygwin")) else "posix")')
GPLAT=$("$FIC_PY" -c 'import sys; print(sys.platform)')
GUARD="$HERE/guard.py"   # the counterproofs move it to a mutant copy
prun() { # $1 expected, $2 phase, $3 FIC_REPO, $4 path, [$5 FIC_WRITE_SCOPE], [$6 darwin], [$7 FIC_SCOPE]
  n=$((n + 1)); local got j
  j=$("$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":"Write","tool_input":{"file_path":sys.argv[1]},"cwd":"/"}))' "$4")
  if [ -n "${6:-}" ]; then
    printf '%s' "$j" | FIC_PHASE="$2" FIC_LANE=1 FIC_WRITE_SCOPE="${5:-}" FIC_SCOPE="${7:-}" FIC_REPO="$3" "$FIC_PY" -c 'import runpy, sys
p = sys.argv[1]; sys.argv = [p]; sys.platform = "darwin"; runpy.run_path(p, run_name="__main__")' "$GUARD" >/dev/null 2>&1
  else
    printf '%s' "$j" | FIC_PHASE="$2" FIC_LANE=1 FIC_WRITE_SCOPE="${5:-}" FIC_SCOPE="${7:-}" FIC_REPO="$3" "$FIC_PY" "$GUARD" >/dev/null 2>&1
  fi
  got=$?
  [ "$got" = "$1" ] || { fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [maiuscole, $2 ${5:-} ${6:-} ${7:+scope}] repo=$3 percorso=$4"; }
}
printf 'a.txt\nsotto/\n' > "$T/scope-minuscolo"
SCM=$(nat "$T/scope-minuscolo")
casi_maiuscole() {
  local DR=/mnt/c/fic-guard-maiuscole/Repo NR=/home/fic-guard-maiuscole/Repo
  prun 2 plan "$DR" /mnt/c/fic-guard-maiuscole/repo/x.txt            # drvfs: different case, same repo -> denied
  prun 2 plan "$DR" /mnt/c/FIC-GUARD-MAIUSCOLE/REPO/sotto/x.txt
  prun 2 plan "$DR" "$DR/x.txt"
  prun 0 plan "$DR" /mnt/c/fic-guard-maiuscole/repo/.claude/.ai-workflow/spec-x.md   # working folder: allowed
  prun 2 plan "$DR" /mnt/c/fic-guard-maiuscole/repo/.Claude/.AI-workflow/spec-x.md   # different case: it is not
  prun 0 plan "$DR" /mnt/c/fic-guard-maiuscole/altro/x.txt          # outside the repo
  prun 2 implement "$DR" /mnt/c/fic-guard-maiuscole/repo/b.txt a.txt # lane: outside `scrive:`
  prun 0 implement "$DR" /mnt/c/fic-guard-maiuscole/repo/a.txt a.txt # lane: inside, repo with different case
  prun 2 implement "$DR" /mnt/c/fic-guard-maiuscole/repo/A.TXT a.txt # lane with different case: denied
  prun 0 implement "$DR" /mnt/c/fic-guard-maiuscole/repo/.claude/.ai-workflow/spec-x.run/f a.txt   # run dir
  prun 2 implement "$DR" /mnt/c/fic-guard-maiuscole/repo/.Claude/.AI-workflow/spec-x.run/f a.txt
  prun 0 test-red "$DR" /mnt/c/fic-guard-maiuscole/repo/sotto/t.txt "" "" "$SCM"   # FIC_SCOPE: inside
  prun 2 test-red "$DR" /mnt/c/fic-guard-maiuscole/repo/A.TXT "" "" "$SCM"         # FIC_SCOPE: different case
  prun 2 test-red "$DR" /mnt/c/fic-guard-maiuscole/repo/Sotto/t.txt "" "" "$SCM"
  if [ "$GPLAT" = darwin ]; then
    echo "SALTATO [maiuscole, Linux nativo]: il Python della guardia e' del Mac (sys.platform darwin), il confronto piega sempre"
  else
    prun 0 plan "$NR" /home/fic-guard-maiuscole/repo/x.txt            # native Linux: another folder
    prun 2 plan "$NR" "$NR/x.txt"
    prun 0 implement "$NR" /home/fic-guard-maiuscole/repo/b.txt a.txt
  fi
  prun 2 plan /Users/u/Repo /Users/u/repo/x.txt "" darwin             # simulated Mac: denied
  prun 2 implement /Users/u/Repo /Users/u/repo/b.txt a.txt darwin
  prun 0 implement /Users/u/Repo /Users/u/repo/a.txt a.txt darwin
  prun 2 implement /Users/u/Repo /Users/u/repo/A.TXT a.txt darwin
  prun 0 plan /Users/u/Repo /Users/u/altro/x.txt "" darwin
}
gmutante() { # <name> <text to replace, empty = no mutation> <new text>: plugin copy, guard.py
  # mutated in ONE occurrence only (otherwise exit 1: the counterproof would prove nothing); prints the guard.py
  local d="$T/mutanti/$1"
  mkdir -p "$d" && cp -r "$MAAT/." "$d/" || return 1
  if [ -n "$2" ]; then
    "$FIC_PY" -c 'import sys
s = open(sys.argv[1], encoding="utf-8").read()
if s.count(sys.argv[2]) != 1:
    sys.exit(1)
open(sys.argv[1], "w", encoding="utf-8", newline="\n").write(s.replace(sys.argv[2], sys.argv[3]))' "$d/scripts/guard.py" "$2" "$3" || return 1
  fi
  printf '%s' "$d/scripts/guard.py"
}
controprova_maiuscole() { # <name> <regex that must appear among the FAILs, empty = no FAIL expected> <text> <new>
  local g out
  n=$((n + 1))
  g=$(gmutante "$1" "$3" "$4") || { fail=$((fail + 1)); echo "FAIL: controprova $1 non applicabile (copia o mutazione)"; return; }
  out=$(GUARD=$g; casi_maiuscole)   # in a subshell: the copy's FAILs do not count here
  if [ -z "$2" ]; then
    [ -z "$(grep '^FAIL' <<< "$out")" ] || { fail=$((fail + 1)); echo "FAIL: controprova $1: la copia senza mutazioni non e' verde"; printf '%s\n' "$out" | sed 's/^/    /'; }
  else
    grep -Eq "$2" <<< "$out" || { fail=$((fail + 1)); echo "FAIL: controprova $1: nessun caso rosso come atteso ($2)"; printf '%s\n' "$out" | sed 's/^/    /'; }
  fi
}
if [ "$GOS" = posix ]; then
  casi_maiuscole
  controprova_maiuscole nulla "" "" ""
  controprova_maiuscole piega-mai '^FAIL .*repo=/mnt/c/fic-guard-maiuscole/Repo percorso=/mnt/c/fic-guard-maiuscole/repo/x\.txt' \
    '    return not WIN_PATHS and (sys.platform == "darwin" or bool(re.match(r"^/mnt/[a-zA-Z](/|$)", r)))' '    return False'
  controprova_maiuscole piega-mai-mac '^FAIL .*darwin.*repo=/Users/u/Repo percorso=/Users/u/repo/x\.txt' \
    '    return not WIN_PATHS and (sys.platform == "darwin" or bool(re.match(r"^/mnt/[a-zA-Z](/|$)", r)))' '    return False'
  controprova_maiuscole rel-piegato '^FAIL \(atteso 2, ottenuto 0\) \[maiuscole, implement a\.txt .*repo=/mnt/c/fic-guard-maiuscole/Repo percorso=/mnt/c/fic-guard-maiuscole/repo/A\.TXT$' \
    $'        return p[len(r) + 1:]\n    return p' $'        return pl[len(rl) + 1:]\n    return p'
else
  echo "SALTATO [maiuscole fuori da Windows]: Python di Windows, il confronto piega gia' sempre (casi di equivalenza)"
fi

# 8. 1.7.0 (T3 of the benchmark): the test-red phase may create a file the plan declares new in a folder that does not
#    exist yet (lib/ missing; FIC_SCOPE from `plan-check.sh accept`, "nuovo lib/x.py"); a file of the same new folder
#    outside the scope stays denied (the counterproof of the case: the scope decides, not the folder).
R3=$(nat "$T/t3repo"); mkdir -p "$T/t3repo"; printf 'lib/x.py\nlib/test_x.py\n' > "$T/scope-t3"; SC3=$(nat "$T/scope-t3")
[ ! -e "$T/t3repo/lib" ] || { fail=$((fail + 1)); echo "FAIL: premessa T3: lib/ non deve esistere"; }
prun 0 test-red "$R3" "$R3/lib/x.py" "" "" "$SC3"        # declared new, folder missing: allowed
prun 0 test-red "$R3" "$R3/lib/test_x.py" "" "" "$SC3"
prun 2 test-red "$R3" "$R3/lib/altro.py" "" "" "$SC3"    # same new folder, outside the scope: denied
# 8b. 1.9.1 (C4, N7 of the benchmark): a relative FIC_SCOPE is resolved on FIC_REPO, never on the current folder of the
#     session or of the hook (a `cd` into evidence/ made an in-scope Edit denied). Relative without FIC_REPO: denied, even
#     with the current folder at the root (no fallback). Counterproof: guard.py with the old opening (FIC_SCOPE as is,
#     against the current folder) -> the first case denied.
C4R=$(nat "$T/c4repo"); C4E="$T/c4repo/.claude/.ai-workflow/x.run/evidence/e1"; mkdir -p "$C4E" "$T/c4repo/.claude/.ai-workflow/x.run/log"
printf 'tests/a.rs\n' > "$T/c4repo/.claude/.ai-workflow/x.run/log/02-test-red.scope"
C4S=.claude/.ai-workflow/x.run/log/02-test-red.scope
c4run() { # $1 expected, $2 current folder, $3 FIC_REPO ("-" = unset), $4 path, $5 FIC_SCOPE, [$6 guard]
  n=$((n + 1)); local got j cw
  cw=$(nat "$2")
  j=$("$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":"Edit","tool_input":{"file_path":sys.argv[1],"old_string":"a","new_string":"b"},"cwd":sys.argv[2]}))' "$4" "$cw")
  if [ "$3" = - ]; then
    (cd "$2" && printf '%s' "$j" | env -u FIC_REPO FIC_PHASE=test-red FIC_SCOPE="$5" "$FIC_PY" "${6:-$GUARD}" >/dev/null 2>&1); got=$?
  else
    (cd "$2" && printf '%s' "$j" | FIC_PHASE=test-red FIC_SCOPE="$5" FIC_REPO="$3" "$FIC_PY" "${6:-$GUARD}" >/dev/null 2>&1); got=$?
  fi
  [ "$got" = "$1" ] || { fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [C4 scope relativo] cwd=$2 repo=$3 percorso=$4 scope=$5"; }
}
c4run 0 "$C4E" "$C4R" "$C4R/tests/a.rs" "$C4S"             # cwd in evidence/, relative scope, file in scope: allowed
c4run 2 "$C4E" "$C4R" "$C4R/tests/b.rs" "$C4S"             # file outside the scope: denied
c4run 2 "$C4E" "$C4R" "$C4R/tests/a.rs" "$C4S.manca"       # scope missing: denied (fail-closed)
c4run 2 "$T/c4repo" - "$C4R/tests/a.rs" "$C4S"             # relative without FIC_REPO, cwd at the root: denied
c4run 0 "$C4E" "$C4R" "$C4R/tests/a.rs" "$(nat "$T/c4repo/$C4S")"   # absolute scope: allowed as before
n=$((n + 1))
if g4=$(gmutante c4-cwd '    return norm(t, norm(repo, repo))' '    return s'); then
  out4=$(fail=0; c4run 0 "$C4E" "$C4R" "$C4R/tests/a.rs" "$C4S" "$g4"; echo "fail=$fail")
  grep -q '^FAIL (atteso 0, ottenuto 2) \[C4' <<< "$out4" \
    || { fail=$((fail + 1)); echo "FAIL: controprova C4: con l'apertura rispetto alla cwd il caso evidence/ non e' rosso"; printf '%s\n' "$out4" | sed 's/^/    /'; }
else fail=$((fail + 1)); echo "FAIL: controprova C4 non applicabile (copia o mutazione)"; fi
# 9. 1.7.0 review: <run-dir>/taglia.txt is the driver's: no phase writes it (the run dir stays writable otherwise)
TG=$R3/.claude/.ai-workflow/spec-x.run
for ph in plan review implement fix; do prun 2 "$ph" "$R3" "$TG/taglia.txt"; done
# second review: also taglia.sha and the phase logs and prompts (the proof of the full branch is read from the log),
# case-insensitive and on the normalised path
prun 2 plan "$R3" "$TG/taglia.sha"
prun 2 plan "$R3" "$TG/log/09-plan.jsonl"
prun 2 review "$R3" "$TG/prompts/05-review.md"
prun 2 plan "$R3" "$R3/.claude/.ai-workflow/spec-x.run//TAGLIA.TXT"
prun 2 plan "$R3" "$R3/.claude/.ai-workflow/spec-x.run/./Log/01-plan.jsonl"
prun 2 plan "$R3" "$TG/driver.log"                       # fourth review: driver.log holds the 1.7 marker
prun 2 implement "$R3" "$R3/.claude/.ai-workflow/spec-x.run//DRIVER.LOG"
prun 0 plan "$R3" "$TG/note.txt"                         # another file of the run dir: allowed as before
prun 0 review "$R3" "$TG/counterproof/mutations.json"     # the review worker writes it: allowed as before
# 1.9.0 (K2, K0.8): <run>/test-red/ (tests.txt, rossi.json: the basis of tests_guard) is written by run-phase.sh and
# plan-check.sh only, never by a phase: an Edit (or a Write) of it is denied in every phase
erun() { # $1 expected, $2 phase, $3 FIC_REPO, $4 path: as prun, with the Edit tool
  n=$((n + 1)); local got j
  j=$("$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":"Edit","tool_input":{"file_path":sys.argv[1],"old_string":"a","new_string":"b"},"cwd":"/"}))' "$4")
  printf '%s' "$j" | FIC_PHASE="$2" FIC_LANE=1 FIC_REPO="$3" "$FIC_PY" "$GUARD" >/dev/null 2>&1; got=$?
  [ "$got" = "$1" ] || { fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [Edit, $2] percorso=$4"; }
}
erun 2 implement "$R3" "$TG/test-red/tests.txt"
# review of K2: the denial of a driver file says so, not the text of taglia.txt («Size request: full» is false there)
caso_msg_driver() { # <guard> <path> <grep -E of the expected text>: 0 if the denial says it and not the taglia.txt text
  local j e
  j=$("$FIC_PY" -c 'import json,sys; print(json.dumps({"tool_name":"Edit","tool_input":{"file_path":sys.argv[1],"old_string":"a","new_string":"b"},"cwd":"/"}))' "$2")
  e=$(printf '%s' "$j" | FIC_PHASE=implement FIC_LANE=1 FIC_REPO="$R3" "$FIC_PY" "$1" 2>&1 >/dev/null)
  printf '%s\n' "$e" | grep -qE "$3" && ! printf '%s\n' "$e" | grep -q "taglia.txt\|Size request"; }
chk_msg() { n=$((n + 1)); caso_msg_driver "$GUARD" "$1" "$2" || { fail=$((fail + 1)); echo "FAIL [messaggio del file del driver] $1"; }; }
chk_msg "$TG/test-red/tests.txt" "test-red/tests.txt.*è un file del driver, la fase implement non lo scrive"
chk_msg "$TG/log/03-implement.jsonl" "è un file del driver"
chk_msg "$TG/driver.log" "è un file del driver"
n=$((n + 1)); e=$(printf '%s' "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$TG/taglia.txt\"},\"cwd\":\"/\"}" | FIC_PHASE=plan FIC_LANE=1 FIC_REPO="$R3" "$FIC_PY" "$GUARD" 2>&1 >/dev/null)
printf '%s\n' "$e" | grep -q "taglia.txt e' del driver" || { fail=$((fail + 1)); echo "FAIL [taglia.txt: il testo di sempre] $e"; }
for ph in test-red fix review plan; do prun 2 "$ph" "$R3" "$TG/test-red/rossi.json"; done
prun 2 implement "$R3" "$R3/.claude/.ai-workflow/spec-x.run//Test-Red/tests.txt"
prun 0 implement "$R3" "$TG/test-redx/tests.txt"          # another folder of the run dir: allowed as before
GUARD_SALVA=$GUARD
if GUARD=$(gmutante taglia 'if phase and re.search(' 'if False and re.search('); then
  prun 0 plan "$R3" "$TG/taglia.txt"                     # counterproof: without the rule the plan phase writes it
  prun 0 plan "$R3" "$TG/log/09-plan.jsonl"              # … and forges a plan log
  prun 0 plan "$R3" "$TG/driver.log"                     # … and rewrites driver.log
  erun 0 implement "$R3" "$TG/test-red/tests.txt"        # … and (1.9.0) rewrites the basis of tests_guard
else fail=$((fail + 1)); echo "FAIL: controprova taglia.txt non applicabile"; fi
if GUARD=$(gmutante taglia-maiuscole '.lower() if path else ""' ' if path else ""'); then
  prun 0 plan "$R3" "$R3/.claude/.ai-workflow/spec-x.run//TAGLIA.TXT"   # counterproof: case-sensitive, the upper case passes
else fail=$((fail + 1)); echo "FAIL: controprova maiuscole non applicabile"; fi
if GUARD=$(gmutante test-red '(log|prompts|test-red)/' '(log|prompts)/'); then
  erun 0 implement "$R3" "$TG/test-red/tests.txt"        # counterproof (1.9.0): without test-red/ the phase rewrites it
else fail=$((fail + 1)); echo "FAIL: controprova test-red non applicabile"; fi
if GM=$(gmutante msg-driver 'else "file_driver",' 'else "taglia_fase",'); then
  n=$((n + 1))   # counterproof: with the taglia.txt text again the case turns red
  caso_msg_driver "$GM" "$TG/test-red/tests.txt" "è un file del driver" && { fail=$((fail + 1)); echo "FAIL: controprova del testo del file del driver: il mutante passa"; }
else fail=$((fail + 1)); echo "FAIL: controprova del testo del file del driver non applicabile"; fi
GUARD=$GUARD_SALVA
# 10. 1.8.0 (D2): in a sub-session (FIC_PHASE) an Agent/Task in background is denied, also with --universal (the plugin
#     hook runs it that way); the main session and the foreground agents are unchanged
arun() { # $1 expected (0|2), $2 FIC_PHASE (empty = main session), $3 universal|fase, $4 tool, $5 run_in_background (true|false|-)
  n=$((n + 1)); local got j u=()
  [ "$3" = universal ] && u=(--universal)
  j=$("$FIC_PY" -c 'import json,sys
ti = {"description": "L1", "subagent_type": "maat:spec-plan-reviewer", "prompt": "x"}
if sys.argv[2] != "-":
    ti["run_in_background"] = sys.argv[2] == "true"
print(json.dumps({"tool_name": sys.argv[1], "tool_input": ti, "cwd": sys.argv[3]}))' "$4" "$5" "$REPO")
  printf '%s' "$j" | env -u FIC_REPO FIC_PHASE="$2" MAAT_CONFIG="$SSJ" "$FIC_PY" "$GUARD" "${u[@]}" >/dev/null 2>&1; got=$?
  [ "$got" = "$1" ] || { fail=$((fail + 1)); echo "FAIL (atteso $1, ottenuto $got) [agente $4 bg=$5 fase=$2 $3]"; }
}
arun 2 plan universal Agent true      # the hook's mode: denied
arun 2 plan fase Agent true
arun 2 test-red universal Task true
arun 2 review universal Agent true
arun 0 "" universal Agent true        # main session: unchanged (no ask either)
arun 0 plan universal Agent false
arun 0 plan universal Agent -
arun 0 plan fase Agent -
n=$((n + 1))
m=$("$FIC_PY" -c 'import json; print(json.dumps({"tool_name": "Agent", "tool_input": {"prompt": "x", "run_in_background": True}, "cwd": "/"}))' |
    FIC_PHASE=plan MAAT_CONFIG="$SSJ" "$FIC_PY" "$GUARD" --universal 2>&1 >/dev/null)
grep -q "lancia gli agenti in primo piano: più chiamate Agent nello stesso messaggio girano già in parallelo" <<< "$m" ||
  { fail=$((fail + 1)); echo "FAIL: motivo del diniego dell'agente in background: $m"; }
tre agent_bg "$(sed 's/^guardia di sessione: //' <<< "$m")"
GUARD_SALVA=$GUARD
# counterproof: the check moved after `elif MODE["universal"]: pass` → with --universal it allows (red); in phase mode it still denies
if GUARD=$(gmutante agente-dopo $'    elif tool in AGENT_TOOLS and os.environ.get("FIC_PHASE") and ti.get("run_in_background"):   # AGENTE-BG\n        deny("agent_bg", what=tool, fase=os.environ.get("FIC_PHASE"))   # 1.8.0 (D2): before the universal pass\n    elif MODE["universal"]:\n        pass   # the per-phase rules (FIC_PHASE) apply only in sub-sessions\n' $'    elif MODE["universal"]:\n        pass   # the per-phase rules (FIC_PHASE) apply only in sub-sessions\n    elif tool in AGENT_TOOLS and os.environ.get("FIC_PHASE") and ti.get("run_in_background"):   # AGENTE-BG\n        deny("agent_bg", what=tool, fase=os.environ.get("FIC_PHASE"))   # 1.8.0 (D2): before the universal pass\n'); then
  arun 0 plan universal Agent true    # counterproof: red on the hook's mode
  arun 2 plan fase Agent true
else fail=$((fail + 1)); echo "FAIL: controprova agente dopo universal non applicabile"; fi
GUARD=$GUARD_SALVA

echo "guard.test.sh: $((n - fail))/$n ok"
[ $fail -eq 0 ]

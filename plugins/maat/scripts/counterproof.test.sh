#!/usr/bin/env bash
# Deterministic tests of counterproof.sh, in a fake repo with a temporary HOME (never the real mirror,
# no real vitest or pytest, no /mnt/c). The script is launched FROM ITS LOCATION IN THE PLUGIN, with
# PROJECT_ROOT on the fake repo (never copied into the repo: the root must not come from the script location).
# The fake repo's configuration is examples/nuxt-fastapi.maat.json (modules fe and be, vitest and pytest runners
# declared); the cases on N modules and on the `comando` runner use their own configuration (MAAT_CONFIG).
# To be run in WSL:
#   wsl -- bash -lc 'bash /mnt/c/<maat>/plugins/maat/scripts/counterproof.test.sh'
# Variant to test (counterproofs by mutating the script): CP=<plugin copy>/scripts/counterproof.sh — the
# variant lives in a copy of the plugin (scripts/ with lib/, fic-mirror.sh, maat-config.py, python.sh; schemas/;
# .claude-plugin/), because it sources the files next to itself.
set -u
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
HERE=$(cd "$(dirname "$0")" && pwd)
PLUGIN=$(dirname "$HERE")
CP=${CP:-$HERE/counterproof.sh}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
n=0; fail=0
# 1.8.0 (CI): every run of counterproof.sh goes through limitato: a line «caso: riga <n> (<function>) <time>» on stderr
# before it (the log of tools/suite.sh, whose TIMEOUT prints its last 20 lines: the case that hangs is named) and a
# deadline of CP_CASO_LIMITE seconds (FIC_LOCK_WAIT 60 + FIC_CP_TIMEOUT 120 + a margin; a run of the fakes takes
# seconds). Over it: TERM, KILL 10 s later, «TIMEOUT caso: …» on stderr, and the next check FAILs with that line,
# instead of the suite hanging until the limit of tools/suite.sh (CI of 1.8.0, Linux: rc=124 after 1016 s, empty log)
CP_CASO_LIMITE=${CP_CASO_LIMITE:-240}
check() { # a run over its deadline, before the check or inside its condition (a cpr in a case function), FAILs it
  local prima=""
  n=$((n + 1))
  [ ! -s "$T/scaduto" ] || { prima=$(cat "$T/scaduto"); rm -f "$T/scaduto"; }
  if [ -z "$prima" ] && eval "$2" && [ ! -s "$T/scaduto" ]; then :
  else fail=$((fail + 1)); prima=${prima:-$(cat "$T/scaduto" 2>/dev/null)}; echo "FAIL: $1${prima:+ ($prima)}"; fi
  rm -f "$T/scaduto"
}
limitato() { # <out> <command…>: the command with stdout and stderr in <out>, at most CP_CASO_LIMITE s; exit in $T/rc
  local o=$1 p w c i=1
  shift
  while [[ ${FUNCNAME[i]:-} == cpr* || ${FUNCNAME[i]:-} == cpb ]]; do i=$((i + 1)); done   # the line that called cpr/cpb
  c="riga ${BASH_LINENO[i - 1]} (${FUNCNAME[i]:-main})"
  echo "caso: $c $(date +%T)" >&2
  "$@" > "$o" 2>&1 &
  p=$!
  ( trap 'kill "$s" 2>/dev/null; exit 0' TERM
    sleep "$CP_CASO_LIMITE" & s=$!; wait "$s" || exit 0
    echo "TIMEOUT caso: $c dopo $CP_CASO_LIMITE s" > "$T/scaduto"
    kill -TERM "$p" 2>/dev/null; sleep 10 & s=$!; wait "$s" || exit 0
    kill -KILL "$p" 2>/dev/null ) > /dev/null 2>&1 &   # GUARDIANO
  w=$!
  wait "$p"; echo $? > "$T/rc"
  kill -TERM "$w" 2>/dev/null; wait "$w" 2>/dev/null
  [ ! -s "$T/scaduto" ] || cat "$T/scaduto" >&2
}
# 1.6.0: the cases of step 2 in parallel want N >= 2, and counterproof.sh caps N at nproc/2: on a machine with fewer
# than 4 CPUs (the macOS runner of the CI: 3) step 2 is rightly serial, and those cases are SALTATO, declared
NPROC=$(nproc 2>/dev/null || echo 0)
check_par() { if [ $((NPROC / 2)) -ge 2 ]; then check "$@"; else echo "SALTATO [$1]: il gradino 2 vuole almeno 4 CPU (nproc $NPROC)"; fi; }
unset MAAT_CONFIG MAAT_ROOT FIC_REPO PROJECT_ROOT FIC_GATES_VENV_PY MAAT_MODULO
# 1.8.0 (C1): the lock wait of every case is 60 s, not the default 900: a lock held by an orphan of an earlier case
# fails soon and says so (BLOCKED «mirror occupato») instead of hanging the suite past the CI job
export FIC_LOCK_WAIT=60
# 1.8.0 (CI): and every fake run at most 120 s, not the default 1800 (no fake run lasts more than 30 s): on the CI of
# 1.8.0 the suite printed nothing for 1200 s on Linux and was cut by the limit of tools/suite.sh, with no case named;
# a run that hangs now ends BLOCKED by its timeout, its case FAILs with its name and the suite goes on
export FIC_CP_TIMEOUT=120

# fake repo: .claude/maat.json (the example) + modules/app + modules/api
R=$T/repo; A=$R/modules/app; AD=$A/apps/admin; API=$R/modules/api
mkdir -p "$R/.claude" "$AD/tests" "$A/node_modules/dep" "$API/app" "$API/tests" "$R/run/counterproof"
cp "$PLUGIN/examples/nuxt-fastapi.maat.json" "$R/.claude/maat.json"
echo '{"name":"root"}' > "$A/package.json"; echo '{"lock":1}' > "$A/package-lock.json"
echo '{"name":"admin"}' > "$AD/package.json"
echo 'export const x = 1' > "$AD/src.ts"
echo 'export const y = 1' > "$AD/other.ts"
echo 'export const w = 1' > "$AD/uncovered.ts"
echo 'import { x } from "../src"' > "$AD/tests/a.test.ts"
echo 'dep' > "$A/node_modules/dep/index.js"
echo 'UNO = 1' > "$API/app/core.py"
echo 'from app.core import UNO' > "$API/tests/test_core.py"
printf 'node_modules\n.nuxt\n.venv\n__pycache__\nrun/\n' > "$R/.gitignore"
(cd "$R" && git init -q . && git config user.email t@t && git config user.name t && git add -A && git commit -qm init)

BIN=$T/bin; mkdir -p "$BIN"
# 1.6.0: the real rsync found in the PATH, not /usr/bin/rsync (on macOS that is openrsync; GNU rsync from Homebrew is in
# the PATH). The same file on Linux.
export FAKE_RSYNC_VERO=$(command -v rsync)
# fake vitest (npx): reads the sources in the cwd (the mirror's apps/admin) and writes the JSON report like vitest 1.6.
#   IMPORTROTTO in a source -> the test file does not load · ROSSO in src.ts/other.ts -> "somma vale uno"
#   red on "expected 2 to be 1" · DIVERSO -> red with another message · "altro resta verde" always green.
#   -t filters by regex on fullName (the other tests come out skipped). FAKE_KILL: kills counterproof halfway.
cat > "$BIN/npx" <<'EOF'
#!/usr/bin/env bash
exec 9>&- 2>/dev/null
echo "cwd=$PWD args=$*" >> "$FAKE_LOG.all"
echo "cache=${FIC_VITE_CACHE_DIR:-}" >> "$FAKE_LOG.all"
echo "allow=${FIC_VITE_FS_ALLOW:-}" >> "$FAKE_LOG.all"
echo "maat=${NOMI_TEST_PY:-}|${MAAT_MSG_PY:-}|${MAAT_CONFIG_PY:-}" >> "$FAKE_LOG.all"   # 1.9.4 (review 3)
if flock -n "$FAKE_LOCKFILE" true; then echo "lock=libero" >> "$FAKE_LOG.all"; else echo "lock=occupato" >> "$FAKE_LOG.all"; fi
# FAKE_LOCKDIR: is the fallback lock (mkdir, without flock) present during the run?
[ -z "${FAKE_LOCKDIR:-}" ] || { if [ -d "$FAKE_LOCKDIR" ]; then echo lockdir=presente; else echo lockdir=assente; fi; } >> "$FAKE_LOG.all"
echo "seen=$(cat src.ts other.ts uncovered.ts 2>/dev/null | tr '\n' ' ')" >> "$FAKE_LOG.all"
if [ -e .output ]; then echo output=presente; else echo output=assente; fi >> "$FAKE_LOG.all"   # 1.6.1: a build in the copy?
if [ -f node_modules/annidata/x ]; then echo annidata=presente; else echo annidata=assente; fi >> "$FAKE_LOG.all"   # nested deps
# FAKE_SECOND: only once, a second counterproof.sh (lock wait cap 1 s) tries to take the mirror
if [ -n "${FAKE_SECOND:-}" ] && mkdir "$FAKE_SECOND.once" 2>/dev/null; then
  FIC_LOCK_WAIT=1 bash "$FAKE_SECOND_SCRIPT" "$FAKE_SECOND" > "$FAKE_SECOND.out" 2>&1; echo "second=$?" >> "$FAKE_LOG.all"
fi
# FAKE_KILL: signal to the running counterproof.sh; the run (and one of its children) stay alive FAKE_KILL_SLEEP seconds
if [ -n "${FAKE_KILL:-}" ]; then
  echo $$ >> "$FAKE_LOG.pids"
  # 1.6.0: the pkill of macOS (BSD) leaves out its own ancestors, and counterproof.sh is one of them (exit 1, no
  # signal; in step 2 it finds only the other worker); so the targets are what pgrep -f finds plus the ancestors whose
  # command line holds FAKE_KILL, all signalled with one kill: on Linux (procps) the same set as pkill. Collected
  # first, because a subshell signalled alone dies and breaks the chain up to counterproof.sh
  p=$$ tgt=""
  while p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ') && [ -n "$p" ] && [ "$p" -gt 1 ]; do
    case "$(ps -o command= -p "$p" 2>/dev/null)" in *"$FAKE_KILL"*) tgt+=" $p" ;; esac
  done
  tgt=$(printf '%s\n' $tgt $(pgrep -f "$FAKE_KILL" 2>/dev/null) | sort -un)
  # FAKE_KILL_RAFFICA (1.8.0): a burst of 200 TERM with no gap (no fork between them), as from several runs
  # signalling at the same moment
  nk=1; [ -z "${FAKE_KILL_RAFFICA:-}" ] || nk=200
  [ -z "$tgt" ] || for ((k = 0; k < nk; k++)); do kill -TERM $tgt 2>/dev/null; done
  sleep "${FAKE_KILL_SLEEP:-3}" & echo $! >> "$FAKE_LOG.pids"; wait; exit 1
fi
out=""; pat=""; prev=""
for a in "$@"; do
  case "$a" in --outputFile.json=*) out=${a#--outputFile.json=} ;; esac
  [ "$prev" = -t ] && pat=$a
  prev=$a
done
imp=0; red=0; div=0
grep -q IMPORTROTTO src.ts other.ts uncovered.ts 2>/dev/null && imp=1
grep -q ROSSO src.ts other.ts 2>/dev/null && red=1
grep -q DIVERSO src.ts 2>/dev/null && div=1
# 1.9.3 (S11): FAKE_DATI <path from the cwd>: the test reads a repository file as data (missing -> red on another text);
# FAKE_DATI_SCRIVI <path>: the test writes there its cwd, and says so if it finds the cwd of another run
[ -n "${FAKE_DATI:-}" ] && [ ! -f "$FAKE_DATI" ] && { red=0; div=1; }
if [ -n "${FAKE_DATI_SCRIVI:-}" ]; then
  [ -f "$FAKE_DATI_SCRIVI" ] && [ "$(cat "$FAKE_DATI_SCRIVI")" != "$PWD" ] && echo "scritto_altrui" >> "$FAKE_LOG.all"
  echo "$PWD" > "$FAKE_DATI_SCRIVI"
fi
python3 - "$out" "$pat" "$imp" "$red" "$div" "$PWD/tests/a.test.ts" <<'PYEOF'
import json, os, re, sys
out, pat, imp, red, div, name = sys.argv[1:7]
tests = []
# 1.9.5: FAKE_MATRICE=1, «vale uno» run by a describe matrix: «somma > web > vale uno (web)» and the node twin
casi = ((["somma", "web"], "vale uno (web)"), (["somma", "node"], "vale uno (node)"), (["altro"], "resta verde")) \
    if os.environ.get("FAKE_MATRICE") else ((["somma"], "vale uno"), (["altro"], "resta verde"))
for anc, title in casi:
    full = " ".join(anc + [title])
    st, msgs = "passed", []
    if pat and not re.search(pat, full):
        st = "skipped"
    elif anc[0] == "somma" and red == "1":
        st, msgs = "failed", ["AssertionError: expected 2 to be 1 // Object.is equality\n    at tests/a.test.ts:3:5"]
    elif anc[0] == "somma" and div == "1":
        st, msgs = "failed", ["TypeError: boom is not a function"]
    tests.append({"ancestorTitles": anc, "fullName": full, "title": title, "status": st, "failureMessages": msgs})
if imp == "1":
    fr = {"name": name, "status": "failed", "message": "Failed to resolve import \"./nope\" from \"src.ts\". Does the file exist?", "assertionResults": []}
else:
    fr = {"name": name, "status": "failed" if any(t["status"] == "failed" for t in tests) else "passed", "message": "", "assertionResults": tests}
if os.environ.get("FAKE_FILE_FAIL") and fr.get("assertionResults"):   # 1.9.0 (K3 bis): afterAll throws, cases passed
    fr["status"], fr["message"] = "failed", "Error: boom in afterAll hook"
if os.environ.get("FAKE_NO_REPORT"):
    sys.exit(0)
with open(out, "w") as fh:
    # 1.9.0 (K3): numTotalTests as the real JSON reporter (FAKE_NUMTOT: a different count); FAKE_NO_REPORT: none
    json.dump({"numTotalTests": int(os.environ.get("FAKE_NUMTOT") or len(tests)), "testResults": [fr]}, fh)
sys.exit(1 if fr["status"] == "failed" else 0)
PYEOF
EOF
# fake pytest (FIC_PYTEST_PY): junit like pytest; ROSSO in app/core.py -> failure, IMPORTROTTO -> collection error
cat > "$BIN/fakepy" <<'EOF'
#!/usr/bin/env bash
echo "cwd=$PWD args=$*" >> "$FAKE_LOG.all"
jx=""; for a in "$@"; do case "$a" in --junitxml=*) jx=${a#--junitxml=} ;; esac; done
if grep -q IMPORTROTTO app/core.py; then
  printf '<testsuites><testsuite><testcase classname="" name="tests.test_core"><error message="collection failure">ImportError: cannot import name UNO</error></testcase></testsuite></testsuites>' > "$jx"; exit 2
elif grep -q ROSSO app/core.py; then
  printf '<testsuites><testsuite><testcase classname="%s" name="%s"><failure message="AssertionError: assert 2 == 1">tests/test_core.py:3: AssertionError</failure></testcase></testsuite></testsuites>' "${FAKE_PY_CLASS:-tests.test_core}" "${FAKE_PY_NAME:-test_uno}" > "$jx"; exit 1
fi
# 1.9.0 (K3 bis): FAKE_PY_SKIP a skipped case, FAKE_PY_SUITE_ERR an error outside every testcase (errors=1)
tc='/>'; [ -n "${FAKE_PY_SKIP:-}" ] && tc='><skipped message="skip"/></testcase>'
se=''; er=0; [ -n "${FAKE_PY_SUITE_ERR:-}" ] && { se='<error message="teardown of the module failed">boom</error>'; er=1; }
printf '<testsuites><testsuite tests="%s" errors="%s"><testcase classname="%s" name="%s"%s%s</testsuite></testsuites>' "${FAKE_PY_TESTS:-1}" "$er" "${FAKE_PY_CLASS:-tests.test_core}" "${FAKE_PY_NAME:-test_uno}" "$tc" "$se" > "$jx"; exit 0
EOF
# fake rsync: FAKE_RSYNC_LOG records the arguments (sources, destinations, exclusions), then the real one
cat > "$BIN/rsync" <<'EOF'
#!/usr/bin/env bash
[ -n "${FAKE_RSYNC_LOG:-}" ] && printf '%s\n' "$*" >> "$FAKE_RSYNC_LOG"
[ -n "${FAKE_RSYNC_FAIL:-}" ] && exit 23
[ -n "${FAKE_RSYNC_NOOP:-}" ] && exit 0
exec "$FAKE_RSYNC_VERO" "$@"
EOF
chmod +x "$BIN/npx" "$BIN/fakepy" "$BIN/rsync"
export PATH="$BIN:$PATH" HOME=$T/home FAKE_LOG=$T/npx FIC_PYTEST_PY=$BIN/fakepy
mkdir -p "$HOME"
M=$HOME/fic-mirror/modules/app; MA=$HOME/fic-mirror/modules/api
export FAKE_LOCKFILE=$M/.fic-lock
OUT=$R/run/counterproof
# the copy as `test-fast.sh --setup` prepares it (origin with node_modules: fic_deps_refresh of fic-mirror.sh)
( . "$HERE/fic-mirror.sh" && fic_mirror_init "$R" && fic_deps_refresh "$A" "$FIC_MIRROR/modules/app" ) > /dev/null 2>&1

# CPX: a script other than $CP (a copy of the plugin with one changed file), for a single case
cpr() { rm -f "$FAKE_LOG.all"; limitato "$T/out" env PROJECT_ROOT="${CPR_ROOT:-$R}" bash "${CPX:-$CP}" "$1"; }
rc() { cat "$T/rc"; }
field() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1]))[sys.argv[2]]; print("" if v is None else v)' "$OUT/$1.json" "$2" 2>/dev/null; }
wt_hash() { (cd "$R" && find . -path ./.git -prune -o -path ./run -prune -o -type f -print | LC_ALL=C sort | xargs sha256sum) | sha256sum; }
mir_hash() { (cd "$HOME/fic-mirror" && find . -name node_modules -prune -o -type f ! -name '.fic-*' -print | LC_ALL=C sort | xargs sha256sum) | sha256sum; }
# mj <name> <json>: the input list, written as in-<name> next to the outcomes (counterproof.sh writes <id>.json in the
# folder of its input). 1.8.0 (CI): before, the input was <name> and pyp.json, vtd.json, … differed from the outcome of
# their id (PYP.json, VTD.json) only by case: on a case-insensitive filesystem (macOS, Windows) the same file, deleted
# by the run before the first one and then overwritten by the outcome (the red of macOS). The «in-» prefix keeps them
# apart, and mj records in $T/mj-collisioni every input that still equals an <id>.json of its list, ignoring case
# (checked at the end of the suite).
mj() {
  printf '%s\n' "$2" > "$OUT/in-$1"
  python3 -c 'import json, sys
n = sys.argv[1].lower()
try:
    ids = [str(e.get("id")) for e in json.loads(sys.argv[2]) if isinstance(e, dict)]
except ValueError:
    ids = []
for i in ids:
    if (i + ".json").lower() == n:
        print("%s = %s.json" % (n, i))' "in-$1" "$2" >> "$T/mj-collisioni"
  echo "$OUT/in-$1"
}
mkplug() { # <dir>: copy of the plugin (scripts, lib, schemas, .claude-plugin) with $CP as counterproof.sh
  mkdir -p "$1/scripts"; cp -r "$PLUGIN/.claude-plugin" "$PLUGIN/schemas" "$1/"
  cp "$HERE"/*.sh "$HERE"/*.py "$1/scripts/"; cp -r "$HERE/lib" "$1/scripts/"; cp "$CP" "$1/scripts/counterproof.sh"
}

# entry: id file search replace [test] [test_id] [assertion]
V=modules/app/apps/admin
entry() {
  python3 -c 'import json,sys
i,f,c,s,t,tid,a=sys.argv[1:8]
print(json.dumps({"id":i,"file":f,"simbolo":"sym","mutazione":{"cerca":c,"sostituisci":s},"test":{"percorso":t,"nome":tid},"rosso_se":{"test_id":tid,"asserzione":a},"superficie":"S"}))' \
    "$1" "$2" "$3" "$4" "${5:-$V/tests/a.test.ts}" "${6:-somma vale uno}" "${7:-expected 2 to be 1}"
}

# 1. the full list: valid proof, exact duplicate, same assert from another file, import, not covered, pytest
LIST=$(mj mutations.json "[
$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),
$(entry A1-DUP $V/src.ts 'x = 1' 'x = 2 // ROSSO'),
$(entry B1 $V/other.ts 'y = 1' 'y = 2 // ROSSO'),
$(entry IMP $V/src.ts 'export const x = 1' 'import { z } from "./nope" // IMPORTROTTO
export const x = 1'),
$(entry VERDE $V/uncovered.ts 'w = 1' 'w = 2'),
$(entry PY modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')
]")
mkdir -p "$MA" && "$FAKE_RSYNC_VERO" -a --exclude=__pycache__ "$API/" "$MA/"   # initial state of the api mirror
WT0=$(wt_hash); MIR0=$(mir_hash)
FIC_CP_PARALLEL=1 cpr "$LIST"
check "lista con FAIL -> exit 1, ultima riga esito=FAIL" '[ "$(rc)" = 1 ] && tail -1 "$T/out" | grep -q "esito=FAIL prove=4/6 fail=2 bloccate=0"'
check "  gradino 1: seriale nel mirror, sotto il lock" 'tail -1 "$T/out" | grep -q "luogo=mirror" && ! grep -q "lock=libero" "$FAKE_LOG.all"'
check "rosso sull asserzione -> rosso_asserzione, PASS" '[ "$(field A1 esito)" = rosso_asserzione ] && [ "$(field A1 controprova)" = PASS ]'
check "  la mutazione l ha vista il runner nel mirror" 'grep -q "seen=export const x = 2 // ROSSO" "$FAKE_LOG.all"'
check "  solo il test nominato (-t) e report JSON" 'grep -q -- "-t somma vale uno" "$FAKE_LOG.all" && grep -q -- "--reporter=json" "$FAKE_LOG.all"'
check "  riga e cartella di vitest uguali a oggi (dal comando dichiarato)" 'grep -Eq "^cwd=$M/apps/admin args=vitest run tests/a\.test\.ts -t somma vale uno --reporter=default --reporter=json --outputFile\.json=/[^ ]*/report$" "$FAKE_LOG.all"'
check "import rotto -> rosso_import, mai una prova" '[ "$(field IMP esito)" = rosso_import ] && [ "$(field IMP controprova)" = FAIL ]'
check "mutazione non coperta -> verde, FAIL" '[ "$(field VERDE esito)" = verde ] && [ "$(field VERDE controprova)" = FAIL ]'
check "duplicato esatto: stesso esito, duplicato_di A1" '[ "$(field A1-DUP esito)" = rosso_asserzione ] && [ "$(field A1-DUP duplicato_di)" = A1 ]'
check "  eseguito una volta sola (4 run vitest per 5 voci frontend)" '[ "$(grep -c "args=vitest" "$FAKE_LOG.all")" = 4 ]'
check "stesso assert da un file diverso: eseguita anche B1" '[ "$(field B1 esito)" = rosso_asserzione ] && [ -z "$(field B1 duplicato_di)" ] && grep -q "seen=.*y = 2 // ROSSO" "$FAKE_LOG.all"'
check "backend: pytest nel mirror api, rosso sull asserzione" '[ "$(field PY esito)" = rosso_asserzione ] && grep -q "cwd=$MA args=-B -m pytest tests/test_core.py::test_uno -p no:cacheprovider" "$FAKE_LOG.all"'
check "  riga e cartella di pytest uguali a oggi (dal comando dichiarato)" 'grep -Eq "^cwd=$MA args=-B -m pytest tests/test_core\.py::test_uno -p no:cacheprovider --junitxml=/[^ ]*/report$" "$FAKE_LOG.all"'
check "nessun run nel working tree (/mnt/c): tutte le cwd nel mirror" '! grep "^cwd=" "$FAKE_LOG.all" | grep -v "^cwd=$HOME/fic-mirror/" | grep -q .'
check "  sotto il lock del mirror" '[ "$(grep -c "^lock=occupato" "$FAKE_LOG.all")" = 4 ]'
check "hash del working tree invariato" '[ "$(wt_hash)" = "$WT0" ]'
check "hash del mirror invariato" '[ "$(mir_hash)" = "$MIR0" ]'
check "i campi dell input restano nel risultato" '[ "$(field A1 superficie)" = S ] && [ "$(field A1 simbolo)" = sym ] && [ "$(field A1 luogo)" = mirror ]'

# 1b. same list, step 2: private copies in parallel, same results
FIC_CP_PARALLEL=2 cpr "$LIST"
check_par "gradino 2: stessi esiti del seriale" '[ "$(rc)" = 1 ] && tail -1 "$T/out" | grep -q "esito=FAIL prove=4/6 fail=2 bloccate=0 .*luogo=copie(2)" && [ "$(field A1 esito)" = rosso_asserzione ] && [ "$(field B1 esito)" = rosso_asserzione ] && [ "$(field IMP esito)" = rosso_import ] && [ "$(field VERDE esito)" = verde ] && [ "$(field A1-DUP duplicato_di)" = A1 ] && [ "$(field PY esito)" = rosso_asserzione ]'
check_par "  i run vitest girano nelle copie private, fuori dal mirror" '[ "$(grep "args=vitest" "$FAKE_LOG.all" | grep -c "^cwd=$HOME/fic-cp\.")" = 4 ]'
check "  il backend resta seriale nel mirror" 'grep -q "^cwd=$MA args=-B -m pytest" "$FAKE_LOG.all"'
check_par "  cacheDir di vite privata per copia (2 distinte)" '[ "$(grep "^cache=$HOME/fic-cp\..*/.fic-vite-cache$" "$FAKE_LOG.all" | sort -u | wc -l)" = 2 ]'
check_par "  fs.allow = radice della copia + node_modules e packages del mirror" '[ "$(grep -c "^allow=$HOME/fic-cp\.[^/]*/[12]/modules/app:$M/node_modules:$M/packages$" "$FAKE_LOG.all")" = 4 ]'
check "  lock del mirror tenuto durante i run nelle copie" '[ "$(grep -c "^lock=occupato" "$FAKE_LOG.all")" = 4 ] && ! grep -q "^lock=libero" "$FAKE_LOG.all"'
check "  copie private cancellate alla fine" '! ls -d "$HOME"/fic-cp.* >/dev/null 2>&1'
check "  hash del working tree e del mirror invariati" '[ "$(wt_hash)" = "$WT0" ] && [ "$(mir_hash)" = "$MIR0" ]'
# 1b-bis (1.6.1). A build left in the mirror (apps/admin/.output/server/node_modules, from the driver's build gate):
#   the nested node_modules under an excluded folder is not copied (before: the second sync wrote into a .output the
#   copy does not have -> BLOCKED «non copiato»). Counterproof: the find without the exclusions -> BLOCKED.
mkdir -p "$M/apps/admin/.output/server/node_modules/dep" && echo 'module.exports = 1' > "$M/apps/admin/.output/server/node_modules/dep/index.js"
mkdir -p "$M/apps/admin/node_modules/annidata" && echo a > "$M/apps/admin/node_modules/annidata/x"   # a legit nested dependency
L_OUT=$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")
FIC_CP_PARALLEL=2 cpr "$L_OUT"
check_par "build nel mirror (.output/server/node_modules): gradino 2 non BLOCKED, stessi esiti" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=2/2 .*luogo=copie(2)" && ! grep -q "BLOCKED" "$T/out"'
check_par "  la copia privata non contiene .output" '[ "$(grep -c "^output=assente" "$FAKE_LOG.all")" = 2 ] && ! grep -q "^output=presente" "$FAKE_LOG.all"'
check_par "  e contiene la node_modules annidata dichiarata in collega_nel_worktree (apps/*/node_modules)" '[ "$(grep -c "^annidata=presente" "$FAKE_LOG.all")" = 2 ]'
# counterproof (review of 1.6.1): the collega_nel_worktree entries among the pruned ones -> the nested deps are lost
CPNM="$(dirname "$CP")/.cp-nested-nm.$$.sh"
python3 - "$CP" "$CPNM" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
old = '[ "${x##*/}" = node_modules ] || ex_nm+=("$x")'
assert s.count(old) == 1, "the filter of ex_nm changed: update the counterproof"
open(sys.argv[2], "w", encoding="utf-8").write(s.replace(old, '[ "$x" = node_modules ] || ex_nm+=("$x")'))
PY
if [ -f "$CPNM" ]; then
  FIC_CP_PARALLEL=2 CPX="$CPNM" cpr "$L_OUT"
  check_par "  controprova: con le voci di collega_nel_worktree fra le potate la node_modules annidata manca" '[ "$(grep -c "^annidata=assente" "$FAKE_LOG.all")" = 2 ]'
  rm -f "$CPNM"
else echo "FAIL [controprova annidata: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi
CPOLD="$(dirname "$CP")/.cp-nested-old.$$.sh"
python3 - "$CP" "$CPOLD" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
old = ' -o \\( "${FIC__FX[@]}" \\) -prune -o -name node_modules'
assert s.count(old) == 1, "the find of NESTED changed: update the counterproof"
open(sys.argv[2], "w", encoding="utf-8").write(s.replace(old, " -o -name node_modules"))
PY
if [ -f "$CPOLD" ]; then
  FIC_CP_PARALLEL=2 CPX="$CPOLD" cpr "$L_OUT"
  check_par "  controprova: il find senza le esclusioni -> BLOCKED «non copiato»" '[ "$(rc)" != 0 ] && grep -q "esito=BLOCKED" "$T/out"'
  rm -f "$CPOLD"
else echo "FAIL [controprova .output: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi
rm -rf "$M/apps/admin/.output" "$M/apps/admin/node_modules/annidata"

# 1c. goals-ux-12: test named "describe > it", as vitest prints it in FAILs. Counterproof: without the
# " > " form in pattern() -t does not match (all skipped -> rosso_raccolta); without vitest_ids the red is not its own.
FIC_CP_PARALLEL=1 cpr "$(mj gt.json "[$(entry GT $V/src.ts 'x = 1' 'x = 2 // ROSSO' "$V/tests/a.test.ts" 'somma > vale uno')]")"
check "nome «describe > it»: -t col fullName, rosso sull asserzione" '[ "$(rc)" = 0 ] && [ "$(field GT esito)" = rosso_asserzione ] && grep -qF -- "-t somma (?:.+ )?vale uno" "$FAKE_LOG.all"'
# 1.9.5 (VARIANTE-INTERNA): the same name on a describe matrix, «somma > web > vale uno (web)» and the node twin: the
# optional level of pattern() selects both variants and the red is the test's own. Counterproof: the -t of 1.9.4
# («somma vale uno») selects nothing (rosso_raccolta), the STOP of the development benchmark round N2-maat-8
GTM=$(mj gtm.json "[$(entry GTM $V/src.ts 'x = 1' 'x = 2 // ROSSO' "$V/tests/a.test.ts" 'somma > vale uno')]")
FAKE_MATRICE=1 FIC_CP_PARALLEL=1 cpr "$GTM"
check "1.9.5 nome «describe > it» su una describeMatrix (somma > web > vale uno (web)): -t con il livello facoltativo, rosso sull asserzione" '[ "$(rc)" = 0 ] && [ "$(field GTM esito)" = rosso_asserzione ]'
CPPV="$(dirname "$CP")/.cp-pattern-old.$$.sh"
python3 - "$CP" "$CPPV" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
old = '    return esc(" ".join(parti[:-1])) + " (?:.+ )?" + esc(parti[-1])   # PATTERN-VARIANTE'
assert s.count(old) == 1, "PATTERN-VARIANTE changed: update the counterproof"
open(sys.argv[2], "w", encoding="utf-8").write(s.replace(old, '    return esc(" ".join(parti))'))
PY
if [ -f "$CPPV" ]; then
  FAKE_MATRICE=1 FIC_CP_PARALLEL=1 CPX="$CPPV" cpr "$GTM"
  check "controprova 1.9.5: pattern() senza il livello facoltativo -> nessun caso selezionato, rosso_raccolta (rosso)" '[ "$(field GTM esito)" = rosso_raccolta ]'
  rm -f "$CPPV"
else echo "FAIL [controprova 1.9.5 PATTERN-VARIANTE: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi
cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
check_par "default: parallelo senza variabili" '[ "$(rc)" = 0 ] && grep -q "gradino 2" "$T/out"'
FIC_CP_MEM_MB=99999999 cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
check "memoria insufficiente per 2 run -> seriale nel mirror" '[ "$(rc)" = 0 ] && ! grep -q "gradino 2" "$T/out" && tail -1 "$T/out" | grep -q "luogo=mirror"'
check "  nel seriale nessuna variabile di vite (config identica)" '[ "$(grep -c "^cache=$" "$FAKE_LOG.all")" = 2 ] && [ "$(grep -c "^allow=$" "$FAKE_LOG.all")" = 2 ]'

# 1c. a second writer during step 2: does not take the mirror (1 s cap -> BLOCKED 3), does not change it
mkdir -p "$T/second"
printf '[%s]\n' "$(entry S1 $V/other.ts 'y = 1' 'y = 2 // ROSSO')" > "$T/second/mutations.json"
MIRS=$(mir_hash)
FAKE_SECOND="$T/second/mutations.json" FAKE_SECOND_SCRIPT="$CP" FIC_CP_PARALLEL=2 \
  cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
check "secondo scrittore durante il gradino 2 -> attende e resta fuori (exit 3), il primo finisce" '[ "$(rc)" = 0 ] && grep -qx "second=3" "$FAKE_LOG.all" && grep -q "mirror occupato" "$T/second/mutations.json.out"'
check "  il secondo non ha eseguito nulla e non ha cambiato il mirror" '[ ! -e "$T/second/S1.json" ] && [ "$(mir_hash)" = "$MIRS" ]'

# 2. lock held beyond the cap -> exit 3, nothing run, no fallback
# 1.8.0 (CI): the holder says when it has the lock (preso), the case waits for it instead of a fixed second: under
# load the second was not enough and counterproof.sh took the lock first (2 FAIL in a run on 4 loaded CPUs)
preso_attendi() { local k=0; while [ ! -e "$1" ] && [ $k -lt 300 ]; do sleep 0.1; k=$((k + 1)); done; rm -f "$1"; }
rm -f "$T/preso"; ( flock -w 30 9 || exit 1; : > "$T/preso"; sleep 5 ) 9>"$M/.fic-lock" & holder=$!
preso_attendi "$T/preso"
FIC_LOCK_WAIT=1 cpr "$LIST"
check "lock occupato oltre il tetto -> exit 3, BLOCKED" '[ "$(rc)" = 3 ] && grep -q "esito=BLOCKED (mirror occupato" "$T/out"'
check "  nessun runner lanciato (ne mirror ne /mnt/c)" '[ ! -f "$FAKE_LOG.all" ]'
wait $holder

# 3. lock held but released within the cap -> waits and runs
rm -f "$T/preso"; ( flock -w 30 9 || exit 1; : > "$T/preso"; sleep 2 ) 9>"$M/.fic-lock" & holder=$!
preso_attendi "$T/preso"
FIC_LOCK_WAIT=20 cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "lock liberato entro il tetto -> attende ed esegue" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=1/1"'
wait $holder

# 4. sync that does not align -> exit 3, nothing run
echo 'export const x = 1 // divergente' > "$AD/src.ts"
FAKE_RSYNC_NOOP=1 cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "copia non allineata -> exit 3, nessun runner" '[ "$(rc)" = 3 ] && grep -q "copia non allineata" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
echo 'export const x = 1' > "$AD/src.ts"

# 5. stale dependencies -> the copy realigns itself from the origin (which has node_modules), under the lock, and the
#    proof runs in the mirror; failed rsync or no source -> exit 3 with the reason
fp() { ( . "$HERE/fic-mirror.sh"; fic_deps_fp "$1" ); }
old12=$(cut -c1-12 "$M/.fic-deps")
echo '{"lock":2}' > "$A/package-lock.json"; echo 'nuovo' > "$A/node_modules/dep/nuovo.js"
new12=$(fp "$A" | cut -c1-12)
cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "dipendenze stantie -> riallineamento automatico, riga d avviso, prova eseguita nel mirror" '[ "$(rc)" = 0 ] && grep -qx "counterproof: dipendenze cambiate (impronta $old12 -> $new12): copia riallineata dall'"'"'origine" "$T/out" && grep -q "^cwd=$M/apps/admin" "$FAKE_LOG.all" && [ "$(field A1 esito)" = rosso_asserzione ]'
check "  .fic-deps aggiornato, node_modules copiati" '[ "$(cat "$M/.fic-deps")" = "$(fp "$A")" ] && [ -f "$M/node_modules/dep/nuovo.js" ]'
rm -f "$A/node_modules/dep/nuovo.js"; echo '{"lock":3}' > "$A/package-lock.json"
FAKE_RSYNC_FAIL=1 cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "  rsync del riallineamento fallito -> exit 3 col motivo, nessun runner" '[ "$(rc)" = 3 ] && grep -q "dipendenze stantie, riallineamento automatico non riuscito: rsync dall'"'"'origine fallito (uscita 23)" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
mv "$A/node_modules" "$T/nm.via"
cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "  origine senza node_modules, nessuna fonte -> exit 3 col motivo" '[ "$(rc)" = 3 ] && grep -q "riallineamento automatico non riuscito: l'"'"'origine non ha node_modules" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
mv "$T/nm.via" "$A/node_modules"
# realignment that exits 0 but records a wrong fingerprint (fake fic_deps_fp at write time) -> exit 3;
# the fic-mirror.sh variant lives in a copy of the plugin (the script sources the files next to itself)
PCF=$T/plug-fm; mkplug "$PCF"
sed '0,/^  fic_deps_fp "\$src" > "\$dst\/.fic-deps"/s//  echo sbagliata > "$dst\/.fic-deps"/' "$HERE/fic-mirror.sh" > "$PCF/scripts/fic-mirror.sh"
check "  premessa: impronta finta nel riallineamento" 'grep -q "^  echo sbagliata" "$PCF/scripts/fic-mirror.sh"'
CPX="$PCF/scripts/counterproof.sh" cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "  riallineamento con impronta sbagliata -> exit 3 dal secondo controllo, nessun runner" '[ "$(rc)" = 3 ] && grep -q "dipendenze stantie anche dopo il riallineamento automatico" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
echo '{"lock":1}' > "$A/package-lock.json"

# 6. mutation not applicable (0 occurrences, then 2) -> blocked, exit 2, file untouched
echo 'export const x = 1; export const x2 = 1' > "$AD/dup.ts"
(cd "$R" && git add -A && git commit -qm dup)
cpr "$(mj nomatch.json "[$(entry NM $V/src.ts 'non esiste' 'boh'),$(entry TWO $V/dup.ts '= 1' '= 2')]")"
check "cerca assente o ambiguo -> bloccato, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NM esito)" = bloccato ] && [ "$(field TWO controprova)" = BLOCKED ] && grep -q "compare 2 volte" "$OUT/TWO.json"'
check "  nessun runner lanciato" '[ ! -f "$FAKE_LOG.all" ]'

# 7. red with another message -> rosso_diverso
cpr "$(mj div.json "[$(entry DIV $V/src.ts 'x = 1' 'x = 1 // DIVERSO')]")"
check "rosso non sull asserzione -> rosso_diverso, FAIL" '[ "$(rc)" = 1 ] && [ "$(field DIV esito)" = rosso_diverso ]'

# 8. named test that does not exist -> rosso_raccolta (never green)
cpr "$(mj rac.json "[$(entry RAC $V/src.ts 'x = 1' 'x = 2 // ROSSO' $V/tests/a.test.ts 'non esiste' 'expected')]")"
check "test nominato non eseguito -> rosso_raccolta" '[ "$(field RAC esito)" = rosso_raccolta ] && [ "$(field RAC controprova)" = FAIL ]'

# 9. pytest: collection error on import -> rosso_import
cpr "$(mj pyi.json "[$(entry PYI modules/api/app/core.py 'UNO = 1' 'UNO = 1  # IMPORTROTTO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")"
check "pytest: import rotto in raccolta -> rosso_import" '[ "$(field PYI esito)" = rosso_import ]'

# 9b. (1.8.0, D1-bis) hierarchical names (nomi_test.py, the same relation as plan-check.sh rossi): pytest `test_uno[a]`
#     with the plan naming test_uno, and a class TestC named by the plan with its method test_a in the report ->
#     rosso_asserzione; vitest on a `describe` («somma», its test «somma vale uno» red) -> rosso_asserzione. Before:
#     rosso_raccolta (exact name only). Counterproof: NOMI_TEST_PY on a copy with relazione reduced to equality -> red.
PYP=$(mj pyp.json "[$(entry PYP modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")
PYC=$(mj pyc.json "[$(entry PYC modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::TestC' 'assert 2 == 1')]")
VTD=$(mj vtd.json "[$(entry VTD $V/src.ts 'x = 1' 'x = 2 // ROSSO' "$V/tests/a.test.ts" 'somma')]")
# 1.8.0 (CI): each <id>.json removed before its run, so an outcome is never the one of the run before (a run that
# writes nothing gives an empty outcome); $T/nomi keeps, per case, the outcome, the exit and the last line of the run,
# NOMI_ESITI the three outcomes («-» for none), NOMI_RC the three exits
caso_nomi() { # [NOMI_TEST_PY]: the three cases -> 0 if all rosso_asserzione with exit 0
  local a b c ra rb rv
  rm -f "$OUT/PYP.json"; NOMI_TEST_PY=${1:-} FAKE_PY_NAME='test_uno[a]' cpr "$PYP"; a=$(field PYP esito); ra=$(rc)
  echo "PYP=${a:-(nessuno)} rc=$ra · $(tail -1 "$T/out")" > "$T/nomi"
  rm -f "$OUT/PYC.json"; NOMI_TEST_PY=${1:-} FAKE_PY_CLASS=tests.test_core.TestC FAKE_PY_NAME=test_a cpr "$PYC"; b=$(field PYC esito); rb=$(rc)
  echo "PYC=${b:-(nessuno)} rc=$rb · $(tail -1 "$T/out")" >> "$T/nomi"
  rm -f "$OUT/VTD.json"; NOMI_TEST_PY=${1:-} FIC_CP_PARALLEL=1 cpr "$VTD"; c=$(field VTD esito); rv=$(rc)
  echo "VTD=${c:-(nessuno)} rc=$rv · $(tail -1 "$T/out")" >> "$T/nomi"
  NOMI_ESITI="${a:--} ${b:--} ${c:--}"; NOMI_RC="$ra $rb $rv"
  [ "$NOMI_ESITI" = "rosso_asserzione rosso_asserzione rosso_asserzione" ] && [ "$NOMI_RC" = "0 0 0" ]
}
check "pytest test_uno[a] e classe TestC, vitest su un describe -> rosso_asserzione (D1-bis)" 'caso_nomi || { sed "s/^/    /" "$T/nomi"; false; }'
cp "$HERE/nomi_test.py" "$T/nomi-uguale.py"
python3 - "$T/nomi-uguale.py" <<'PY'
import sys
p = sys.argv[1]; s = open(p, encoding="utf-8").read()
a = "    for k in range(0, m - n):   # RELAZIONE-DISCENDENTE"
assert s.count(a) == 1
open(p, "w", encoding="utf-8").write(s.replace(a, "    return \"altro\"\n" + a))
PY
# the counterproof wants the outcome the mutation causes, in all three cases: exact names only -> the named test is not
# in the report -> rosso_raccolta (as case 8), FAIL, exit 1. Not just «not rosso_asserzione»: a run that writes nothing,
# bloccato, exit 64 or a busy mirror passed that too (the CI of 1.8.0 on a case-insensitive filesystem: three exits 64)
check "controprova: relazione ridotta all uguaglianza -> i tre casi rosso_raccolta con exit 1: rosso" \
  '{ grep -qF "    return \"altro\"" "$T/nomi-uguale.py" && ! caso_nomi "$T/nomi-uguale.py" &&
     [ "$NOMI_ESITI" = "rosso_raccolta rosso_raccolta rosso_raccolta" ] && [ "$NOMI_RC" = "1 1 1" ]; } || { sed "s/^/    /" "$T/nomi"; false; }'

# 10. invalid input -> 64, nothing run
cpr "$(mj bad.json "[$(entry X modules/api/app/core.py 'UNO = 1' 'UNO = 2')]")"
check "file backend osservato con un test vitest -> 64" '[ "$(rc)" = 64 ] && [ ! -f "$FAKE_LOG.all" ]'
cpr "$(mj bad2.json '[{"id":"X","file":"modules/app/apps/admin/src.ts"}]')"
check "voce incompleta -> 64" '[ "$(rc)" = 64 ]'
cpr "$(mj bad3.json "[$(entry X $V/src.ts 'x = 1' 'x = 2'),$(entry X $V/other.ts 'y = 1' 'y = 2')]")"
check "id duplicato -> 64" '[ "$(rc)" = 64 ] && grep -q "id duplicato" "$T/out"'
MAAT_LINGUA=en cpr "$OUT/in-bad3.json"
check "en: id duplicato -> 64, the reason in English from the embedded Python" '[ "$(rc)" = 64 ] && grep -qx "counterproof: id X: duplicate id" "$T/out"'

# 10b. L2 (harness-pt11): "absorbed" entry -> not run, <id>.json with outcome `assorbita`; absorbed only -> exit 0,
#      no runner. Counterproof (by hand, CP=<variant> without SALTO-ASSORBITE): the absorbed entry would be run.
AB=$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); d["assorbita"]=True; d["motivo"]="L2 prova"; print(json.dumps(d))' "$(entry AB1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')")
cpr "$(mj ab.json "[$AB,$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "assorbita saltata: A1 eseguita, AB1 no" '[ "$(rc)" = 0 ] && [ "$(field AB1 esito)" = assorbita ] && [ "$(field AB1 controprova)" = ASSORBITA ] && [ "$(field AB1 motivo)" = "L2 prova" ] && [ "$(field A1 esito)" = rosso_asserzione ] && [ "$(grep -c "args=vitest" "$FAKE_LOG.all")" = 1 ]'
check "  ultima riga: prove 1/1 e assorbite=1" 'tail -1 "$T/out" | grep -q "esito=PASS prove=1/1 .*assorbite=1"'
cpr "$(mj ab2.json "[$AB]")"
check "solo assorbite -> exit 0, nessun runner" '[ "$(rc)" = 0 ] && [ ! -f "$FAKE_LOG.all" ] && tail -1 "$T/out" | grep -q "esito=PASS prove=0/0 .*assorbite=1" && [ "$(field AB1 esito)" = assorbita ]'
cpr "$(mj ab3.json "[$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); d["assorbita"]="si"; print(json.dumps(d))' "$(entry AB2 $V/src.ts 'x = 1' 'x = 2')")]")"
check "assorbita non booleana -> 64" '[ "$(rc)" = 64 ]'
check "opzione al posto del path -> 64" 'limitato /dev/null env PROJECT_ROOT="$R" bash "$CP" --help; [ "$(rc)" -eq 64 ]'

# 11. death halfway through the run: the trap puts the mirror file back
MIR1=$(mir_hash)
FAKE_KILL="$CP" cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "morte durante il run: exit 143 (SIGTERM), il trap ripristina il mirror" '[ "$(rc)" = 143 ] && [ "$(mir_hash)" = "$MIR1" ] && grep -qx "export const x = 1" "$M/apps/admin/src.ts"'

# 11b. signal during step 2: no surviving process (not even in the timeout groups), no copy
alive() { local p s; for p in $(cat "$FAKE_LOG.pids" 2>/dev/null); do s=$(ps -o stat= -p "$p" 2>/dev/null); [ -n "$s" ] && [ "${s#Z}" = "$s" ] && echo "$p"; done; }
rm -f "$FAKE_LOG.pids"
t0=$(date +%s)
FAKE_KILL="$CP" FAKE_KILL_SLEEP=30 FIC_CP_PARALLEL=2 \
  cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
sleep 1
check_par "segnale nel gradino 2: il trap non aspetta la fine dei run" '[ $(( $(date +%s) - t0 )) -lt 25 ] && [ "$(rc)" = 143 ]'
# 1.8.0 (C1): no more waiting here (1.6.1 waited up to 15 s, and 3 runs out of 12 under load still failed: the runs
# really survived, their group unrecorded). Each run records its group before it exists, and cleanup waits (at most
# 5 s) for the recorded groups to be empty before deleting the copies: when counterproof.sh has exited, nothing is
# left, so the checks are made at once.
check "  nessun processo dei run superstite" '[ -s "$FAKE_LOG.pids" ] && [ -z "$(alive)" ] || { echo "    superstiti: $(for p in $(alive); do ps -o pid=,ppid=,pgid=,stat=,args= -p "$p" 2>/dev/null; done | tr "\n" ";")"; false; }'
check "  nessuna copia fic-cp.* residua, mirror invariato, lock libero" '! ls -d "$HOME"/fic-cp.* >/dev/null 2>&1 && [ "$(mir_hash)" = "$MIR1" ] && flock -n "$M/.fic-lock" true'
for p in $(alive); do kill -KILL "$p" 2>/dev/null; done
rm -rf "$HOME"/fic-cp.*   # 1.6.1: a failure here stays here (it used to fail the «nessuna copia» checks of later cases too)

# 11c. (1.8.0, C1) the race of 11b made certain: the fake run signals counterproof.sh as soon as it starts, and the
#      registration of the group is delayed (FAKE_KILL_DELAY_REGISTRA seconds, in a copy of the plugin: a `sleep`
#      before the line that records the group). Registered before the run exists → the delay only delays the run:
#      no survivor, no copy. Counterproof: the registration after the fork (as in 1.7: the parent writes `$!`) with the
#      same delay → the TERM kills the subshell before it writes, the group of `timeout` is orphaned: survivors, red.
# $1 = name, $2 = python replacement program on the text of counterproof.sh → the mutated script, empty if unchanged
mut_cp() {
  local d=$T/mut11-$1; mkplug "$d"
  python3 -c "$2" "$CP" "$d/scripts/counterproof.sh" && ! cmp -s "$CP" "$d/scripts/counterproof.sh" && printf '%s' "$d/scripts/counterproof.sh"
}
caso_registra() {  # <script>: step 2 killed by the first run, the registration delayed 2 s → rc, survivors, copies
  rm -f "$FAKE_LOG.pids"
  FAKE_KILL="$1" FAKE_KILL_SLEEP=30 FAKE_KILL_DELAY_REGISTRA=2 FIC_CP_PARALLEL=2 CPX="$1" \
    cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
  [ "$(rc)" = 143 ] && [ -s "$FAKE_LOG.pids" ] && [ -z "$(alive)" ] && ! ls -d "$HOME"/fic-cp.* >/dev/null 2>&1 &&
    [ "$(mir_hash)" = "$MIR1" ] && flock -n "$M/.fic-lock" true
}
pulisci11() { local p; for p in $(alive); do kill -KILL "$p" 2>/dev/null; done; rm -rf "$HOME"/fic-cp.*; }
# the delay before the registration line, whatever its form (1.8.0: the subshell writes its own pid; 1.7: `$!`)
m=$(mut_cp ritardo 'import sys
t = open(sys.argv[1]).read()
z = "sleep \"${FAKE_KILL_DELAY_REGISTRA:-0}\"; "
for a in ("   echo \"$BASHPID\" >> \"$TMPD/runpgids\"", "   echo $! >> \"$TMPD/runpgids\"; wait $!)"):
    if t.count(a) == 1:
        t = t.replace(a, "   " + z + a[3:])
        break
open(sys.argv[2], "w").write(t)')
check "  premessa 11c: la registrazione del gruppo ritardata nella copia del plugin" '[ -n "$m" ] && grep -q "FAKE_KILL_DELAY_REGISTRA" "$m"'
diag11() {  # detail of a red: rc, survivors with their group, copies, lock, mirror
  echo "    rc=$(rc) superstiti: $(for p in $(alive); do ps -o pid=,ppid=,pgid=,stat=,args= -p "$p" 2>/dev/null; done | tr '\n' ';')"
  echo "    copie: $(ls -d "$HOME"/fic-cp.* 2>&1 | tr '\n' ' ') lock: $(flock -n "$M/.fic-lock" true && echo libero || echo preso) mirror: $([ "$(mir_hash)" = "$MIR1" ] && echo invariato || echo cambiato)"
  sed 's/^/    out: /' "$T/out" | tail -6
}
check_par "11c registrazione ritardata (FAKE_KILL_DELAY_REGISTRA) e segnale appena parte il run → exit 143, nessun superstite, nessuna copia, lock libero" '[ -n "$m" ] && caso_registra "$m" || { diag11; false; }'
pulisci11
# counterproof: the 1.7 form (the parent records $! after the fork), with the same delay
m=$(mut_cp dopo-fork 'import sys
t = open(sys.argv[1]).read()
a = """   echo "$BASHPID" >> "$TMPD/runpgids"   # REGISTRA
   [ -d "$TMPD" ] && [ ! -e "$TMPD/fine" ] || exit 143   # FINE
   # 1.9.4 (review 3): the variables of maat itself never reach the tests (a test could tell the two runs apart);
   # FIC_VITE_* stay (the private cacheDir of the copy) and so does PROJECT_ROOT (the root the caller gives)
   exec env -u NOMI_TEST_PY -u MAAT_MSG_PY -u MAAT_CONFIG_PY ${allow:+"FIC_VITE_CACHE_DIR=$cache" "FIC_VITE_FS_ALLOW=$allow"} timeout -k 10 "$RUN_TIMEOUT" bash -c "$line") > "$w/log" 2>&1 &
"""
b = """   env ${allow:+"FIC_VITE_CACHE_DIR=$cache" "FIC_VITE_FS_ALLOW=$allow"} timeout -k 10 "$RUN_TIMEOUT" bash -c "$line" &
   sleep "${FAKE_KILL_DELAY_REGISTRA:-0}"; echo $! >> "$TMPD/runpgids"; wait $!) > "$w/log" 2>&1 &
"""
open(sys.argv[2], "w").write(t.replace(a, b, 1))')
check "controprova: premessa, la registrazione dopo il fork (com era in 1.7) applicata" '[ -n "$m" ] && grep -q "echo \$! >> \"\$TMPD/runpgids\"" "$m"'
check_par "controprova: registrazione dopo il fork, con il ritardo → superstiti o copia residua: il caso 11c è rosso" '[ -n "$m" ] && ! caso_registra "$m"'
pulisci11

# 1.9.4 (review 3): the variables of maat itself (NOMI_TEST_PY, MAAT_MSG_PY, MAAT_CONFIG_PY) never reach the runner of
# the tests: a test that reads them would exist in one run and not in the other (the gates do not export them)
cpr "$(mj ev3.json "[$(entry EV1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "1.9.4 review 3: il runner dei test non vede NOMI_TEST_PY, MAAT_MSG_PY, MAAT_CONFIG_PY" 'grep -q "^maat=" "$FAKE_LOG.all" && ! grep "^maat=" "$FAKE_LOG.all" | grep -qv "^maat=||$"' || grep "^maat=" "$FAKE_LOG.all"
m=$(mut_cp envu 'import sys
t = open(sys.argv[1]).read()
open(sys.argv[2], "w").write(t.replace("exec env -u NOMI_TEST_PY -u MAAT_MSG_PY -u MAAT_CONFIG_PY ", "exec env ", 1))')
[ -z "$m" ] || CPX="$m" cpr "$(mj ev3.json "[$(entry EV1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
check "controprova 1.9.4 review 3: senza env -u il runner vede le variabili di maat (rosso)" '[ -n "$m" ] && grep "^maat=" "$FAKE_LOG.all" | grep -qv "^maat=||$"'

# 11d. (1.8.0, C1) a burst of TERM (FAKE_KILL_RAFFICA: 200 signals after the first, as from the two runs of 11b at the
#      same moment) does not cut cleanup short: the handler exits once. Step 1 (the mirror file restored by cleanup)
#      and step 2 (no survivor, no copy). Its counterproof is 11e: the burst lands in the window of the 1.7 handler only
#      by chance (39 times out of 40 idle, less under load), the pause of 11e makes it certain.
caso_raffica() {  # <script>
  local s=$1
  FAKE_KILL="$s" FAKE_KILL_RAFFICA=1 CPX="$s" cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
  [ "$(rc)" = 143 ] && grep -qx "export const x = 1" "$M/apps/admin/src.ts" && flock -n "$M/.fic-lock" true || return 1
  rm -f "$FAKE_LOG.pids"
  FAKE_KILL="$s" FAKE_KILL_RAFFICA=1 FAKE_KILL_SLEEP=30 FIC_CP_PARALLEL=2 CPX="$s" \
    cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
  [ "$(rc)" = 143 ] && [ -z "$(alive)" ] && ! ls -d "$HOME"/fic-cp.* >/dev/null 2>&1 && [ "$(mir_hash)" = "$MIR1" ]
}
check_par "11d raffica di TERM: la pulizia non si interrompe (mirror ripristinato, lock libero; nel gradino 2 nessun superstite, nessuna copia)" 'caso_raffica "$CP" || { diag11; false; }'
pulisci11
# 11e. (1.8.0, CI) the window of that race made certain: in a copy of the plugin, cleanup starts with a pause
#      (FAKE_PAUSA_PULIZIA=<prefix>, a line only the copies have: «<pid>» in <prefix>.pronto, then it waits for
#      <prefix>.via, at most 30 s, in steps of 0.05 s) — the moment between `exit 143` of the handler and the first line
#      of cleanup. The test, from the background, waits for .pronto, sends the second TERM to that pid, and only then
#      writes .via: bash runs a pending trap at the end of the `sleep` it is in, before the test of .via, so the second
#      signal is always handled inside the window, under any load. The 1.8.0 handler ignores it (cleanup goes on: step
#      1 the mirror file restored, step 2 no survivor, no copy); the counterproof, the 1.7 handler (`exit 143` at every
#      signal) with the same pause, exits inside the EXIT trap and cuts cleanup short: red at every round. Before
#      (1.8.0 up to fbcde0a) the counterproof relied on a burst of TERM landing in the window: under load it missed it.
pausa_py='import sys
t = open(sys.argv[1]).read()
a = "cleanup() {\n"
h = ("  [ -z \"${FAKE_PAUSA_PULIZIA:-}\" ] || { echo $$ > \"$FAKE_PAUSA_PULIZIA.pronto\"; k=0; "
     "until [ -e \"$FAKE_PAUSA_PULIZIA.via\" ] || [ $k -ge 600 ]; do sleep 0.05; k=$((k + 1)); done; }   # PAUSA-PULIZIA\n")
assert t.count(a) == 1
t = t.replace(a, a + h, 1)
if len(sys.argv) > 3:
    g = "trap '"'"'[ -n \"$CP_FINE\" ] || { CP_FINE=1; exit 143; }'"'"' TERM INT HUP"
    assert t.count(g) == 1
    t = t.replace(g, "trap '"'"'exit 143'"'"' TERM INT HUP", 1)
open(sys.argv[2], "w").write(t)'
mut_cp_args() { local d=$T/mut11-$1; mkplug "$d"; shift
  python3 -c "$pausa_py" "$CP" "$d/scripts/counterproof.sh" "$@" && ! cmp -s "$CP" "$d/scripts/counterproof.sh" && printf '%s' "$d/scripts/counterproof.sh"; }
secondo_term() { # <prefix>: from the background, the second TERM inside the pause of cleanup (see above)
  rm -f "$1.pronto" "$1.via" "$1.inviato"
  ( k=0; until [ -s "$1.pronto" ] || [ $k -ge 600 ]; do sleep 0.1; k=$((k + 1)); done
    p=$(cat "$1.pronto" 2>/dev/null)
    [ -n "$p" ] && kill -TERM "$p" 2>/dev/null && : > "$1.inviato"
    : > "$1.via" ) > /dev/null 2>&1 &
  ST_PID=$!
}
caso_finestra() {  # <script>: 0 if cleanup survives the second TERM inside its window, in step 1 and in step 2
  local s=$1 f=$T/pausa
  secondo_term "$f"
  FAKE_KILL="$s" FAKE_PAUSA_PULIZIA="$f" CPX="$s" cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")"
  wait "$ST_PID" 2>/dev/null
  [ -e "$f.inviato" ] || { FINESTRA="passo 1: il secondo TERM non è partito"; return 2; }
  [ "$(rc)" = 143 ] && grep -qx "export const x = 1" "$M/apps/admin/src.ts" && flock -n "$M/.fic-lock" true ||
    { FINESTRA="passo 1: pulizia interrotta"; return 1; }
  rm -f "$FAKE_LOG.pids"; secondo_term "$f"
  FAKE_KILL="$s" FAKE_KILL_SLEEP=30 FAKE_PAUSA_PULIZIA="$f" FIC_CP_PARALLEL=2 CPX="$s" \
    cpr "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
  wait "$ST_PID" 2>/dev/null
  [ -e "$f.inviato" ] || { FINESTRA="passo 2: il secondo TERM non è partito"; return 2; }
  [ "$(rc)" = 143 ] && [ -z "$(alive)" ] && ! ls -d "$HOME"/fic-cp.* >/dev/null 2>&1 && [ "$(mir_hash)" = "$MIR1" ] ||
    { FINESTRA="passo 2: superstiti, copie o mirror cambiato"; return 1; }
}
m=$(mut_cp_args pausa)
check "  premessa 11e: la pausa all inizio della pulizia, solo nella copia del plugin" '[ -n "$m" ] && grep -q "# PAUSA-PULIZIA$" "$m" && ! grep -q "FAKE_PAUSA_PULIZIA" "$CP"'
FINESTRA=; caso_finestra "$m"; r=$?
check_par "11e secondo TERM dentro la finestra fra exit 143 e la pulizia → la pulizia va avanti (passo 1 e passo 2)" '[ -n "$m" ] && [ $r = 0 ] || { echo "    esito $r: $FINESTRA"; diag11; false; }'
pulisci11; cp "$AD/src.ts" "$M/apps/admin/src.ts"; cp "$AD/other.ts" "$M/apps/admin/other.ts"
m=$(mut_cp_args gestore-17 17)
FINESTRA=; caso_finestra "$m"; r=$?
check_par "controprova: il gestore della 1.7 (exit 143 a ogni segnale), stesso secondo TERM nella finestra → pulizia interrotta: rosso" \
  '[ -n "$m" ] && grep -q "^trap '"'"'exit 143'"'"' TERM INT HUP$" "$m" && [ $r = 1 ] || { echo "    esito $r: $FINESTRA"; false; }'
pulisci11; cp "$AD/src.ts" "$M/apps/admin/src.ts"; cp "$AD/other.ts" "$M/apps/admin/other.ts"   # the mirror as before the counterproof

# 11f. (1.8.0, CI) cleanup has a deadline for the children of the main process (figli_morti, at most 5 s). Before, its
#      kills ended with a bare `wait`: one child still alive there held the counterproof forever, TERM ignored (CI of
#      ba82a71, Linux: 11b and the counterproof of 11c cut by the deadline of the test at 240 s, `Killed`). In a copy of
#      the plugin a child of the main process is started right before that point (FAKE_FIGLIO_TARDIVO=<file>: a
#      `sleep 300`, its pid in <file>; a line only the copies have), as a child that the kills did not reach: the
#      death halfway of 11 still ends with exit 143 within 15 s, the mirror restored, that child dead. Counterproof:
#      the bare `wait` back in place of figli_morti -> the run waits for the child: cut by the deadline (20 s here), red.
tardivo_py='import sys
t = open(sys.argv[1]).read()
a = "  figli_morti   # FIGLI-ENTRO\n"
h = "  [ -z \"${FAKE_FIGLIO_TARDIVO:-}\" ] || { sleep 300 & echo $! > \"$FAKE_FIGLIO_TARDIVO\"; }   # FIGLIO-TARDIVO\n"
assert t.count(a) == 1
t = t.replace(a, h + (a if len(sys.argv) < 4 else "  wait 2>/dev/null   # FIGLI-ENTRO tolto\n"), 1)
open(sys.argv[2], "w").write(t)'
mut_tardivo() { local d=$T/mut11-$1; mkplug "$d"; shift
  python3 -c "$tardivo_py" "$CP" "$d/scripts/counterproof.sh" "$@" && ! cmp -s "$CP" "$d/scripts/counterproof.sh" && printf '%s' "$d/scripts/counterproof.sh"; }
caso_tardivo() {  # <script> -> 0: exit 143 within 15 s, no deadline hit, the mirror restored, the late child dead
  local s=$1 t0 dt q st
  rm -f "$T/tardivo" "$T/scaduto"; t0=$(date +%s)
  CP_CASO_LIMITE=20 FAKE_KILL="$s" FAKE_FIGLIO_TARDIVO=$T/tardivo CPX="$s" cpr "$(mj one.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')]")" 2> "$T/tardivo.err"
  dt=$(( $(date +%s) - t0 )); q=$(cat "$T/tardivo" 2>/dev/null)
  st=$([ -n "$q" ] && ps -o stat= -p "$q" 2>/dev/null)
  [ -n "$q" ] && kill -KILL "$q" 2>/dev/null   # never left running, whatever the outcome
  TARDIVO="rc=$(rc) ${dt}s figlio=${q:-nessuno} stato=${st:-morto} $(cat "$T/scaduto" 2>/dev/null)"
  [ -n "$q" ] || return 2   # the hook never ran: the case tested nothing
  [ ! -s "$T/scaduto" ] && [ "$(rc)" = 143 ] && [ "$dt" -le 15 ] && { [ -z "$st" ] || [ "${st#Z}" != "$st" ]; } &&
    grep -qx "export const x = 1" "$M/apps/admin/src.ts"
}
m=$(mut_tardivo tardivo)
check "  premessa 11f: il figlio tardivo solo nella copia del plugin" '[ -n "$m" ] && grep -q "# FIGLIO-TARDIVO$" "$m" && ! grep -q "FAKE_FIGLIO_TARDIVO" "$CP"'
caso_tardivo "$m"; r=$?; rm -f "$T/scaduto"
check "11f un figlio del processo principale ancora vivo alla fine della pulizia -> exit 143 entro 15 s, mirror ripristinato, figlio ucciso" '[ $r = 0 ] || { echo "    esito $r: $TARDIVO"; sed "s/^/    /" "$T/tardivo.err" | tail -3; false; }'
cp "$AD/src.ts" "$M/apps/admin/src.ts"
m=$(mut_tardivo wait-nudo vecchio)
caso_tardivo "$m"; r=$?; rm -f "$T/scaduto"
check "controprova: il wait senza scadenza al posto di figli_morti -> il run aspetta il figlio fino alla scadenza: rosso" \
  '[ -n "$m" ] && grep -q "FIGLI-ENTRO tolto" "$m" && [ $r = 1 ] && printf "%s" "$TARDIVO" | grep -q "TIMEOUT caso" || { echo "    esito $r: $TARDIVO"; false; }'
pulisci11; cp "$AD/src.ts" "$M/apps/admin/src.ts"; cp "$AD/other.ts" "$M/apps/admin/other.ts"

# 12. from a worktree (pt03): same rule as test-fast.sh — copy ~/fic-mirror-<hash> (seeded from
#     ~/fic-mirror) and ITS lock; the worktree code never enters the main tree's copy.
#     Counterproof: fixed destination ~/fic-mirror -> red.
(cd "$R" && git add -A && git commit -qm pre-worktree) > /dev/null 2>&1
W=$T/wt
(cd "$R" && git worktree add -q -b wt "$W") > /dev/null 2>&1
echo 'export const x = 1 // del worktree' > "$W/modules/app/apps/admin/src.ts"
WM=$HOME/fic-mirror-$(printf '%s' "$(git -C "$W" rev-parse --show-toplevel)" | sha256sum | cut -c1-12)/modules/app
mkdir -p "$W/run/counterproof"
printf '[%s]\n' "$(entry W1 $V/src.ts 'x = 1' 'x = 2 // ROSSO')" > "$W/run/counterproof/mutations.json"
MIRW=$(mir_hash)
rm -f "$FAKE_LOG.all"
limitato "$T/out" env FAKE_LOCKFILE="$WM/.fic-lock" PROJECT_ROOT="$W" bash "$CP" "$W/run/counterproof/mutations.json"
check "worktree: gira nella copia ~/fic-mirror-<hash> del worktree, seminata" '[ "$(rc)" = 0 ] && grep -q "^cwd=$WM/apps/admin " "$FAKE_LOG.all" && [ -d "$WM/node_modules/dep" ] && tail -1 "$T/out" | grep -q "esito=PASS prove=1/1"'
check "  la mutazione vista e' sul codice del worktree" 'grep -q "seen=export const x = 2 // ROSSO // del worktree" "$FAKE_LOG.all"'
check "  sotto il lock della copia del worktree" 'grep -q "^lock=occupato" "$FAKE_LOG.all"'
check "  la copia del tree principale non e' stata toccata" '[ "$(mir_hash)" = "$MIRW" ] && grep -qx "export const x = 1" "$M/apps/admin/src.ts"'

# 13. pytest: the copy also carries the module's `copia_anche` folders (in the example modules/db/prisma, the
#     schema read by the coverage tests), aligned with --delete. Counterproof: without the loop on copia_anche in
#     counterproof.sh -> red.
mkdir -p "$R/modules/db/prisma/migrations/m1"
echo 'model a { id Int @id }' > "$R/modules/db/prisma/schema.prisma"
echo 'SELECT 1;' > "$R/modules/db/prisma/migrations/m1/migration.sql"
cpr "$(mj nc.json "[$(entry NC modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")"
check "pytest: schema.prisma copiato nella copia" 'cmp -s "$R/modules/db/prisma/schema.prisma" "$HOME/fic-mirror/modules/db/prisma/schema.prisma"'
rm -rf "$R/modules/db/prisma/migrations/m1"
cpr "$(mj nc2.json "[$(entry NC2 modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")"
check "  allineata: una migrazione tolta sparisce dalla copia" '[ ! -e "$HOME/fic-mirror/modules/db/prisma/migrations/m1" ] && [ -f "$HOME/fic-mirror/modules/db/prisma/schema.prisma" ]'

# 13b. 1.9.3 (S11): step 2 copies the copia_anche folders of the module with copia into EVERY private copy (a test that
#     reads a repository file outside its module as data); a write there stays in its copy. A copia_anche that contains
#     radice_pacchetti is refused before any copy. Counterproofs: without the copy -> rosso_diverso; without the check
#     the parent folder is synced.
mkdir -p "$R/dati"; echo uno > "$R/dati/x"
anche_cfg() { python3 -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8")); c["moduli"][0]["copia_anche"] = json.loads(sys.argv[3])
json.dump(c, open(sys.argv[2], "w", encoding="utf-8"))' "$R/.claude/maat.json" "$1" "$2"; }
anche_cfg "$T/anche.json" '["dati"]'
L_AN=$(mj an.json "[$(entry AN1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry AN2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")
DATI=../../../../dati
MAAT_CONFIG=$T/anche.json FAKE_DATI=$DATI/x FAKE_DATI_SCRIVI=$DATI/scritto FIC_CP_PARALLEL=2 cpr "$L_AN"
check_par "copia_anche al gradino 2: ogni copia privata ha dati/x -> rosso_asserzione" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=2/2 .*luogo=copie(2)" && [ "$(field AN1 esito)" = rosso_asserzione ] && [ "$(field AN2 esito)" = rosso_asserzione ]'
check_par "  una scrittura in dati/ resta nella sua copia: nessun run la vede da un'altra, il mirror non la ha" '! grep -q "^scritto_altrui" "$FAKE_LOG.all" && [ "$(grep -c "args=vitest" "$FAKE_LOG.all")" = 2 ] && [ ! -e "$HOME/fic-mirror/dati/scritto" ]'
rm -rf "$T/pl-an"; mkplug "$T/pl-an"
sed -i 's/^      \[ -n "\$a" \] \&\& \[ -d "\$MIR\/\$a" \] || continue$/      continue/' "$T/pl-an/scripts/counterproof.sh"
if cmp -s "$CP" "$T/pl-an/scripts/counterproof.sh"; then echo "FAIL [controprova S11 copia privata: la mutazione non si applica]"; fail=$((fail+1)); n=$((n+1))
else
  MAAT_CONFIG=$T/anche.json FAKE_DATI=$DATI/x FIC_CP_PARALLEL=2 CPX="$T/pl-an/scripts/counterproof.sh" cpr "$L_AN"
  check_par "  controprova: senza la copia di copia_anche nelle copie private -> rosso_diverso" '[ "$(field AN1 esito)" = rosso_diverso ] && [ "$(field AN2 esito)" = rosso_diverso ]'
fi
for a in . modules; do
  anche_cfg "$T/anche-c.json" "[\"$a\"]"
  rm -f "$T/rsync-an.log"; MAAT_CONFIG=$T/anche-c.json FAKE_RSYNC_LOG=$T/rsync-an.log FIC_CP_PARALLEL=1 cpr "$L_AN"
  check "copia_anche [\"$a\"] contiene radice_pacchetti -> BLOCKED anche_contains, exit 3, nessuna copia" '[ "$(rc)" = 3 ] && grep -q "esito=BLOCKED (copia_anche $a del modulo fe contiene la sua radice_pacchetti (modules/app)" "$T/out" && [ ! -s "$T/rsync-an.log" ] && [ ! -f "$FAKE_LOG.all" ]'
done
sed -i 's/^  \[ -z "\$x" \] || blocked "\$(msg counterproof-193.anche_contains .*$/  :/' "$T/pl-an/scripts/counterproof.sh"
if ! grep -q '^  :$' "$T/pl-an/scripts/counterproof.sh"; then echo "FAIL [controprova S11 anche_contains: la mutazione non si applica]"; fail=$((fail+1)); n=$((n+1))
else
  rm -f "$T/rsync-an.log"; MAAT_CONFIG=$T/anche-c.json FAKE_RSYNC_LOG=$T/rsync-an.log FAKE_RSYNC_NOOP=1 FIC_CP_PARALLEL=1 CPX="$T/pl-an/scripts/counterproof.sh" cpr "$L_AN"
  check "  controprova: senza il controllo la cartella genitore modules/ e' sincronizzata nel mirror" 'grep -q -- "$R/modules/ $HOME/fic-mirror/modules/" "$T/rsync-an.log"'
fi
rm -rf "$T/pl-an" "$R/dati" "$HOME/fic-mirror/dati"

# 14. per-module sync on the example: mutations on both modules -> the same effective sources, destinations and
#     exclusions as before (EXCL_APP for modules/app, EXCL_API for modules/api, now from the core's single list) and cleanup of
#     .nuxt and of the vite/vitest caches under <copy>/modules/app, at every sync.
for d in "$M/apps/admin/.nuxt" "$M/apps/admin/node_modules/.vite" "$M/node_modules/.vite" "$M/node_modules/.vitest"; do
  mkdir -p "$d" && echo x > "$d/marker"
done
RL=$T/rsync.log; rm -f "$RL"
FAKE_RSYNC_LOG=$RL FIC_CP_PARALLEL=1 cpr "$(mj both.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PY modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")"
rline() { grep -- "--delete --checksum --exclude=" "$RL" | grep -- " $1/ $2/\$"; }
has_ex() { local l=$1 e; shift; for e in "$@"; do case " $l " in *" --exclude=$e "*) ;; *) return 1 ;; esac; done; }
check "sync per modulo: prove su entrambi i moduli" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=2/2"'
check "  modules/app: <repo>/modules/app -> <copia>/modules/app, esclusioni di prima" 'l=$(rline "$A" "$M") && [ "$(printf "%s\n" "$l" | wc -l)" = 1 ] && has_ex "$l" node_modules .nuxt .output coverage .turbo "/.fic-*"'
check "  modules/api: <repo>/modules/api -> <copia>/modules/api, esclusioni di prima" 'l=$(rline "$API" "$MA") && [ "$(printf "%s\n" "$l" | wc -l)" = 1 ] && has_ex "$l" .venv __pycache__ .pytest_cache "/.fic-*"'
check "  copia_anche: <repo>/modules/db/prisma con --delete, senza node_modules" 'grep -qx -- "-a --delete --checksum --exclude=node_modules $R/modules/db/prisma/ $HOME/fic-mirror/modules/db/prisma/" "$RL"'
check "  pulizia: .nuxt e cache di vite/vitest tolte sotto <copia>/modules/app" '! ls "$M/apps/admin/.nuxt/marker" "$M/apps/admin/node_modules/.vite/marker" "$M/node_modules/.vite/marker" "$M/node_modules/.vitest/marker" >/dev/null 2>&1'

# 15. N declared modules (own configuration): one with a copy, two without, arbitrary roots, one without counterproof.
#     Only the modules of the mutations are synced, each into its <copy>/<radice_pacchetti>; the module with a copy
#     outside the mutations is neither seeded nor verified. `comando` runner: red = exit != 0 -> rosso_generico
#     (weak proof), exit 0 -> green. Module without counterproof -> NOT RUN (declared).
#     Counterproofs: hard-wired loop over the modules (MODS=(app api)) -> the third module is not synced and the case is red;
#     rosso_generico classified as rosso_asserzione -> red.
for d in x/web/app y/svc z/lib w/doc; do
  mkdir -p "$R/$d"; echo 'UNO=1' > "$R/$d/core.txt"
  printf 'grep -q ROSSO core.txt && { echo "rosso: ROSSO in core.txt"; exit 1; }\nexit 0\n' > "$R/$d/t.sh"
done
(cd "$R" && git add -A && git commit -qm tre-moduli) > /dev/null 2>&1
CMDC='"controprova": {"runner": "comando", "comando": "bash {test}"}'
cat > "$T/tre.json" <<EOF
{"versione_schema": 1, "moduli": [
  {"nome": "web", "radice": "x/web/app", "radice_pacchetti": "x/web", "copia": {"test": "true {test}"}, $CMDC},
  {"nome": "svc", "radice": "y/svc", $CMDC},
  {"nome": "lib", "radice": "z/lib", $CMDC},
  {"nome": "doc", "radice": "w/doc"}
]}
EOF
te() { entry "$1" "$2/core.txt" 'UNO=1' "${3:-UNO=1 ROSSO}" "$2/t.sh" "$2/t.sh" 'rosso'; }
MAAT_CONFIG=$T/tre.json cpr "$(mj tre.json "[$(te S1 y/svc),$(te L1 z/lib),$(te D1 w/doc)]")"
check "N moduli: svc e lib eseguiti, doc NOT RUN, exit 0" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=2/2 .*non_eseguite=1"'
check "  runner comando: rosso = uscita != 0 -> rosso_generico, PASS (prova debole)" '[ "$(field S1 esito)" = rosso_generico ] && [ "$(field S1 controprova)" = PASS ] && [ "$(field L1 esito)" = rosso_generico ] && [ "$(field S1 runner)" = comando ]'
check "  ognuno nella sua <copia>/<radice_pacchetti>, ripristinato" 'grep -qx "UNO=1" "$HOME/fic-mirror/y/svc/core.txt" && grep -qx "UNO=1" "$HOME/fic-mirror/z/lib/core.txt"'
check "  solo i moduli delle mutazioni: web e doc non sincronizzati" '[ ! -e "$HOME/fic-mirror/x/web/app" ] && [ ! -e "$HOME/fic-mirror/w" ]'
check "  modulo senza controprova -> non_eseguita, NOT RUN (dichiarato), mai verde ne rosso" '[ "$(field D1 esito)" = non_eseguita ] && [ "$(field D1 controprova)" = "NOT RUN" ] && field D1 motivo | grep -q "^NOT RUN (dichiarato): il modulo doc non dichiara controprova"'
# 1.4.0: the same run in English (MAAT_LINGUA=en): the last line, the values of <id>.json and the «NOT RUN» prefix read by
# finalize.sh stay; the reasons and the progress lines follow the language, no Italian of the catalog is left
MAAT_LINGUA=en MAAT_CONFIG=$T/tre.json cpr "$(mj tre-en.json "[$(te S1 y/svc),$(te L1 z/lib),$(te D1 w/doc)]")"
check "en: N moduli -> stessa ultima riga e stessi esiti, motivi e righe d'avanzamento in inglese" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=2/2 .*non_eseguite=1" && [ "$(field D1 esito)" = non_eseguita ] && [ "$(field S1 esito)" = rosso_generico ] && field D1 motivo | grep -q "^NOT RUN (declared): module doc declares no counterproof$" && field S1 motivo | grep -q "^the counterproof command exits 1: red without a report" && grep -q "^counterproof: 2 mutations, 2 to run (exact duplicates once only), luogo=mirror$" "$T/out" && grep -q "^counterproof: 1 NOT RUN (declared): modules without a counterproof, <id>.json with esito=non_eseguita$" "$T/out" && ! grep -qE "mutazioni|da eseguire|dichiarato|non dichiara|il comando della controprova|senza report" "$T/out" "$OUT/D1.json" "$OUT/S1.json"'
MAAT_CONFIG=$T/tre.json cpr "$(mj tre-v.json "[$(te V1 z/lib 'UNO=2')]")"
check "  runner comando: uscita 0 -> verde, FAIL" '[ "$(rc)" = 1 ] && [ "$(field V1 esito)" = verde ] && [ "$(field V1 controprova)" = FAIL ]'
MAAT_CONFIG=$T/tre.json cpr "$(mj tre-d.json "[$(te D2 w/doc)]")"
check "  solo moduli senza controprova -> esito=NOT RUN, exit 0, niente mirror" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=NOT RUN prove=0/0 .*non_eseguite=1" && [ ! -e "$HOME/fic-mirror/w" ]'
MAAT_CONFIG=$T/tre.json cpr "$(mj tre-w.json "[$(te W1 x/web/app)]")"
check "  il modulo con copia nelle mutazioni vuole la copia preparata (--setup): exit 3" '[ "$(rc)" = 3 ] && grep -q "mirror assente: eseguire test-fast.sh --setup" "$T/out"'
sed 's/"nome": "svc", "radice": "y\/svc", /"nome": "svc", "radice": "y\/svc", "copia": {"test": "true {test}"}, /' "$T/tre.json" > "$T/tre2.json"
MAAT_CONFIG=$T/tre2.json cpr "$(mj tre-2c.json "[$(te S1 y/svc),$(te W1 x/web/app)]")"
check "due moduli con copia nelle mutazioni -> exit 64 «più moduli con copia»" '[ "$(rc)" = 64 ] && grep -q "più moduli con copia" "$T/out"'

# 16. pk08, CHANGES THE CONTRACT (before: PATH without rsync -> BLOCKED). PATH without rsync and without flock (Git Bash on
#     Windows without WSL) -> counterproofs run with the fallback copy (fic_sync: find, sha256 fingerprints, tar) and the lock
#     with mkdir (fic_lock_dir), declared in one line, with the real results and the SAME copy as the rsync path (from a drifted
#     copy: stale file, extraneous files, a folder in place of a file, excluded items to keep, also inside an extraneous folder
#     which therefore stays, as with rsync). Lock held during the runs,
#     released at the end and on signal; a live lock blocks (exit 3), an orphaned one is taken over; step 2 (worker queue
#     with the mkdir lock) with the same results. Without sha256sum, timeout, or rsync and tar -> BLOCKED with the reason.
#     (The known limit of pk04b-2, radice_pacchetti = repository root -> 64, is gone in 1.8.0: section 16c.)
#     Counterproofs, run here: fallback disabled in fic_sync -> «sync fallito», red; --delete ignored by the fallback
#     -> different copy, red; mkdir lock never released -> the folder stays, red; tools not checked -> red.
path_senza() { # <folder> <name…>: the PATH with the folders containing one of the <name> replaced by <folder>, which
               # links every file in them except those; the /mnt/… folders (Windows, inside WSL) stay out
  local dst=$1 d f b x hit out="" messa=0 skip; shift; skip=" $* "
  mkdir -p "$dst"
  local IFS=:
  for d in $PATH; do
    case "$d" in /mnt/*|"") continue ;; esac
    hit=0; for x in "$@"; do [ -e "$d/$x" ] && hit=1; done
    if [ "$hit" = 0 ]; then out+="${out:+:}$d"; continue; fi
    for f in "$d"/*; do
      b=${f##*/}
      case "$skip" in *" $b "*) continue ;; esac
      [ -e "$dst/$b" ] || [ -L "$dst/$b" ] || ln -s "$f" "$dst/$b"
    done
    [ "$messa" = 1 ] || { out+="${out:+:}$dst"; messa=1; }
  done
  printf '%s' "$out"
}
cpb() { # <PATH> <list> [script]: like cpr, with the given PATH
  rm -f "$FAKE_LOG.all"; limitato "$T/out" env PATH="$1" PROJECT_ROOT="$R" "$BASH" "${3:-$CP}" "$2"
}
diverge() { # the same drift of the copy before every round
  echo 'export const x = 0 // stantio' > "$M/apps/admin/src.ts"
  echo estraneo > "$M/apps/admin/estraneo.ts"; mkdir -p "$M/apps/admin/vuota-estranea/sotto"
  mkdir -p "$M/apps/admin/vuota-estranea/node_modules" && echo x > "$M/apps/admin/vuota-estranea/node_modules/x"   # stays, as with rsync
  rm -rf "$M/apps/admin/other.ts"; mkdir -p "$M/apps/admin/other.ts" && echo d > "$M/apps/admin/other.ts/dentro"
  mkdir -p "$M/apps/admin/node_modules/tieni" && echo t > "$M/apps/admin/node_modules/tieni/x"
  echo 'STANTIO = 1' > "$MA/app/estraneo.py"; mkdir -p "$MA/__pycache__" && echo c > "$MA/__pycache__/c.pyc"
  mkdir -p "$HOME/fic-mirror/modules/db/prisma" && echo 'model z {}' > "$HOME/fic-mirror/modules/db/prisma/estraneo.prisma"
}
albero_copia() { # type, path and content of the whole copy, locks excluded
  (cd "$HOME/fic-mirror" && find . -name '.fic-lock*' -prune -o -printf '%y %p\n' | LC_ALL=C sort
   find . -name '.fic-lock*' -prune -o -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) | sha256sum | cut -c1-64
}
L16=$(mj l16.json "[$(entry A1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry VERDE $V/uncovered.ts 'w = 1' 'w = 2'),$(entry PY modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")
esiti16() { printf '%s %s %s' "$(field A1 esito)" "$(field VERDE esito)" "$(field PY esito)"; }
diverge; rm -f "$OUT/A1.json" "$OUT/VERDE.json" "$OUT/PY.json"
FIC_CP_PARALLEL=1 cpr "$L16"
RC_RS=$(rc); ES_RS=$(esiti16); AL_RS=$(albero_copia)
check "via rsync, copia derivata -> FAIL vero (A1 e PY rossi, VERDE verde), copia riallineata" '[ "$RC_RS" = 1 ] && [ "$ES_RS" = "rosso_asserzione verde rosso_asserzione" ] && [ ! -e "$M/apps/admin/estraneo.ts" ] && [ -f "$M/apps/admin/node_modules/tieni/x" ] && [ -f "$M/apps/admin/vuota-estranea/node_modules/x" ] && [ ! -e "$M/apps/admin/vuota-estranea/sotto" ]'
PX=$(path_senza "$T/bin-rf" rsync flock)
check "  premessa: PATH senza rsync e flock, con tar e sha256sum" '! PATH=$PX command -v rsync >/dev/null && ! PATH=$PX command -v flock >/dev/null && PATH=$PX command -v tar >/dev/null && PATH=$PX command -v sha256sum >/dev/null'
caso_ripiego() { # [script]: drifted copy, PATH without rsync and flock -> same results and same copy as the rsync path, fallback
                 # lock held during the two vitest runs and released at the end
  diverge; rm -f "$OUT/A1.json" "$OUT/VERDE.json" "$OUT/PY.json"
  FIC_CP_PARALLEL=1 FAKE_LOCKDIR=$M/.fic-lock.d cpb "$PX" "$L16" "${1:-$CP}"
  [ "$(rc)" = "$RC_RS" ] && [ "$(esiti16)" = "$ES_RS" ] && tail -1 "$T/out" | grep -q "esito=FAIL prove=2/3 fail=1 bloccate=0" &&
    [ "$(albero_copia)" = "$AL_RS" ] && [ "$(grep -c '^lockdir=presente' "$FAKE_LOG.all")" = 2 ] && [ ! -e "$M/.fic-lock.d" ]
}
check "PATH senza rsync e flock -> controprove eseguite: stessi esiti, stessa copia della via rsync, lock rilasciato" 'caso_ripiego'
check "  ripieghi dichiarati in una riga" 'grep -qx "counterproof: rsync assente: copia di ripiego (find, impronte sha256, tar); flock assente: lock di ripiego (mkdir atomico); piu'"'"' lenti, stessi esiti" "$T/out"'
check "  la mutazione l ha vista il runner nel mirror" 'grep -q "seen=export const x = 2 // ROSSO" "$FAKE_LOG.all" && ! grep "^cwd=" "$FAKE_LOG.all" | grep -v "^cwd=$HOME/fic-mirror/" | grep -q .'
# fallback lock held by a live process -> waits, beyond the cap exit 3; then orphaned (dead pid) -> taken over
sleep 30 & vivo=$!
mkdir "$M/.fic-lock.d" && echo "$vivo" > "$M/.fic-lock.d/pid"
FIC_LOCK_WAIT=1 cpb "$PX" "$OUT/in-one.json"
check "  lock di ripiego di un processo vivo -> exit 3 «mirror occupato», niente eseguito, lock intatto" '[ "$(rc)" = 3 ] && grep -qF "esito=BLOCKED (mirror occupato oltre 1s (lock $M/.fic-lock.d)" "$T/out" && [ ! -f "$FAKE_LOG.all" ] && [ "$(cat "$M/.fic-lock.d/pid")" = "$vivo" ]'
kill "$vivo"; wait "$vivo" 2>/dev/null
FIC_LOCK_WAIT=5 cpb "$PX" "$OUT/in-one.json"
check "  lock orfano (pid morto) -> ripreso, prova eseguita, lock rilasciato" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=1/1" && [ ! -e "$M/.fic-lock.d" ] && [ ! -e "$M/.fic-lock.d.rec" ]'
# step 2: private copies with the fallback, worker queue with the mkdir lock
FIC_CP_PARALLEL=2 cpb "$PX" "$(mj pk.json "[$(entry PK1 $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(entry PK2 $V/other.ts 'y = 1' 'y = 2 // ROSSO')]")"
check_par "  gradino 2 senza rsync e flock: stessi esiti, ogni mutazione una volta, copie cancellate, lock rilasciato" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=2/2 .*luogo=copie(2)" && [ "$(field PK1 esito)" = rosso_asserzione ] && [ "$(field PK2 esito)" = rosso_asserzione ] && [ "$(grep -c "args=vitest" "$FAKE_LOG.all")" = 2 ] && ! ls -d "$HOME"/fic-cp.* >/dev/null 2>&1 && [ ! -e "$M/.fic-lock.d" ]'
# signal halfway through the run: the trap restores the mirror and releases the fallback lock
FAKE_KILL="$CP" cpb "$PX" "$OUT/in-one.json"
check "  segnale durante il run -> exit 143, mirror ripristinato, lock di ripiego rilasciato" '[ "$(rc)" = 143 ] && grep -qx "export const x = 1" "$M/apps/admin/src.ts" && [ ! -e "$M/.fic-lock.d" ]'
[ "$(rc)" = 143 ] && grep -qx "export const x = 1" "$M/apps/admin/src.ts" && [ ! -e "$M/.fic-lock.d" ] ||   # detail of a red
  { echo "    rc=$(rc) src.ts=$(cat "$M/apps/admin/src.ts" 2>&1) lock=$(ls -la "$M/.fic-lock.d" 2>&1 | tr '\n' ' ') pid=$(cat "$M/.fic-lock.d/pid" 2>&1)"
    sed 's/^/    out: /' "$T/out" | tail -15; sed 's/^/    npx: /' "$FAKE_LOG.all" 2>/dev/null | tail -8; }
# tools without fallback
for v in "sha256sum|rsync flock sha256sum" "timeout|timeout" "rsync e tar|rsync tar flock"; do
  cpb "$(path_senza "$T/bin-${v#*|}" ${v#*|})" "$OUT/in-one.json"
  check "senza ${v%%|*} -> exit 3, «controprove non disponibili: manca ${v%%|*}», niente eseguito" '[ "$(rc)" = 3 ] && grep -q "esito=BLOCKED (controprove non disponibili: manca ${v%%|*})" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
done
MAAT_LINGUA=en cpb "$(path_senza "$T/bin-sha256sum-en" rsync flock sha256sum)" "$OUT/in-one.json"
check "en: senza sha256sum -> exit 3, prefisso «esito=BLOCKED (» congelato, motivo in inglese" '[ "$(rc)" = 3 ] && grep -qx "counterproof: esito=BLOCKED (counterproofs not available: missing sha256sum) luogo=-" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
# (1.8.0, A4: the known limit «radice_pacchetti = repository root -> 64» is gone, the root cases are in 16c)
# counterproofs by mutation (plugin copies with fic-mirror.sh or counterproof.sh mutated)
mut16() { # <name> <file> <sed>: plugin copy with <file> mutated -> its counterproof.sh; empty if the sed changes nothing
  local d=$T/mut16-$1; mkplug "$d"; sed "$3" "$HERE/$2" > "$d/scripts/$2"
  cmp -s "$HERE/$2" "$d/scripts/$2" || printf '%s' "$d/scripts/counterproof.sh"
}
m=$(mut16 senza-ripiego fic-mirror.sh 's/^  if command -v rsync >\/dev\/null 2>&1; then rsync -a "\$@"; else fic__sync_ripiego "\$@"; fi$/  rsync -a "$@"/')
check "controprova: ripiego disattivato (fic_sync solo rsync) -> «sync fallito», rosso" '[ -n "$m" ] && ! caso_ripiego "$m" && grep -q "esito=BLOCKED (sync fallito" "$T/out"'
m=$(mut16 senza-delete fic-mirror.sh 's/^      --delete) del=1 ;;$/      --delete) ;;/')
check "controprova: --delete ignorato dal ripiego -> copia diversa da quella di rsync, rosso" '[ -n "$m" ] && ! caso_ripiego "$m"'
m=$(mut16 senza-rilascio fic-mirror.sh 's/^  \[ "\$(cat "\$d\/pid" 2>\/dev\/null)" = "\$me" \] && rm -rf -- "\$d"$/  :/')
check "controprova: lock mkdir mai rilasciato -> la cartella resta, rosso" '[ -n "$m" ] && ! caso_ripiego "$m" && [ -d "$M/.fic-lock.d" ]'
rm -rf "$M/.fic-lock.d"
m=$(mut16 senza-strumenti counterproof.sh 's/^for t in sha256sum timeout; do/for t in ; do/')
cpb "$(path_senza "$T/bin-sha256sum-m" rsync flock sha256sum)" "$OUT/in-one.json" "$m"
check "controprova: strumenti non controllati -> niente «manca sha256sum», rosso" '[ -n "$m" ] && ! grep -q "manca sha256sum" "$T/out"'
caso_ripiego >/dev/null   # copy realigned after the mutants
rm -rf "$M/apps/admin/node_modules/tieni" "$M/apps/admin/vuota-estranea" "$MA/__pycache__"

# 16b. (1.8.0, A5) the mutation keeps the mode of the file and does not break a link (own configuration a5.json:
#      module sx, `comando` runner, and lib for a link that leaves the module).
#      - an executable script mutated: its test exits 0 when the file is NOT executable («non eseguibile» = green) and
#        1 when its output says ROSSO → rosso_generico (1.7: the file reborn 0644, verde); mode 755 after the restore
#      - a symbolic link inside the module mutated: the target is mutated, and after the restore the link is still a
#        link to the same target, with the content of before; the same with a signal halfway through the run (the
#        restore of cleanup, FAKE_KILL)
#      - a link to a file outside the module → bloccato «collegamento fuori dal modulo», nothing mutated
#      Counterproofs: chmod taken out of apply() → verde, red; restore on the path of the link (as in 1.7) → the link
#      becomes a file, red.
mkdir -p "$R/v/sx"
printf '#!/usr/bin/env bash\necho UNO\n' > "$R/v/sx/core.sh"; chmod 755 "$R/v/sx/core.sh"
printf '[ -x core.sh ] || { echo "non eseguibile"; exit 0; }\n./core.sh | grep -q ROSSO && { echo "rosso: ROSSO"; exit 1; }\nexit 0\n' > "$R/v/sx/t-x.sh"
echo 'UNO=1' > "$R/v/sx/dati.txt"; ln -s dati.txt "$R/v/sx/link.txt"; ln -s ../../z/lib/core.txt "$R/v/sx/fuori.txt"
printf 'grep -q ROSSO link.txt && { echo "rosso: ROSSO"; exit 1; }\nexit 0\n' > "$R/v/sx/t-l.sh"
printf 'grep -q ROSSO fuori.txt && { echo "rosso: ROSSO"; exit 1; }\nexit 0\n' > "$R/v/sx/t-f.sh"
printf 'grep -q ROSSO link.txt && npx uccidi\nexit 0\n' > "$R/v/sx/t-k.sh"
(cd "$R" && git add -A && git commit -qm a5) > /dev/null 2>&1
cat > "$T/a5.json" <<EOF
{"versione_schema": 1, "moduli": [
  {"nome": "sx", "radice": "v/sx", $CMDC},
  {"nome": "lib", "radice": "z/lib", $CMDC}
]}
EOF
SX=$HOME/fic-mirror/v/sx
ta5() { entry "$1" "v/sx/$2" "$3" "$4" "v/sx/$5" "v/sx/$5" 'rosso'; }
LX=$(mj a5x.json "[$(ta5 X1 core.sh 'echo UNO' 'echo ROSSO' t-x.sh)]")
LK=$(mj a5k.json "[$(ta5 K1 link.txt 'UNO=1' 'UNO=1 ROSSO' t-l.sh)]")
LS=$(mj a5s.json "[$(ta5 K2 link.txt 'UNO=1' 'UNO=1 ROSSO' t-k.sh)]")
LF=$(mj a5f.json "[$(ta5 O1 fuori.txt 'UNO=1' 'UNO=1 ROSSO' t-f.sh),$(te L1 z/lib)]")
caso_x() { MAAT_CONFIG=$T/a5.json CPX=${1:-} cpr "$LX"
  [ "$(rc)" = 0 ] && [ "$(field X1 esito)" = rosso_generico ] && [ "$(field X1 controprova)" = PASS ] && [ "$(stat -c %a "$SX/core.sh")" = 755 ] && grep -qx "echo UNO" "$SX/core.sh"; }
link_intatto() { [ -L "$SX/link.txt" ] && [ "$(readlink "$SX/link.txt")" = dati.txt ] && [ -f "$SX/dati.txt" ] && [ ! -L "$SX/dati.txt" ] && grep -qx "UNO=1" "$SX/dati.txt"; }
caso_k() { MAAT_CONFIG=$T/a5.json CPX=${1:-} cpr "$LK"
  [ "$(rc)" = 0 ] && [ "$(field K1 esito)" = rosso_generico ] && link_intatto; }
caso_x
check "16b script eseguibile mutato: resta eseguibile durante il run → rosso_generico, PASS; modo 755 dopo il ripristino" '[ "$(rc)" = 0 ] && [ "$(field X1 esito)" = rosso_generico ] && [ "$(field X1 controprova)" = PASS ] && [ "$(stat -c %a "$SX/core.sh")" = 755 ] && grep -qx "echo UNO" "$SX/core.sh"'
caso_k
check "  collegamento interno mutato: il bersaglio vede la mutazione (rosso_generico); dopo il ripristino ancora un collegamento a dati.txt, contenuto di prima" '[ "$(rc)" = 0 ] && [ "$(field K1 esito)" = rosso_generico ] && link_intatto'
MAAT_CONFIG=$T/a5.json FAKE_KILL="$CP" cpr "$LS"
check "  lo stesso con un segnale a metà run: exit 143, il ripristino di cleanup lascia il collegamento intatto" '[ "$(rc)" = 143 ] && link_intatto'
MAAT_CONFIG=$T/a5.json cpr "$LF"
check "  collegamento verso fuori dal modulo → bloccato «collegamento fuori dal modulo», nessuna mutazione" '[ "$(field O1 esito)" = bloccato ] && field O1 motivo | grep -q "collegamento fuori dal modulo" && [ -L "$SX/fuori.txt" ] && grep -qx "UNO=1" "$HOME/fic-mirror/z/lib/core.txt" && [ "$(field L1 esito)" = rosso_generico ]'
# counterproofs on plugin copies (mut16: a sed on one file of the copy)
m=$(mut16 a5-chmod counterproof.sh 's/^    os\.chmod(path, stat\.S_IMODE(st\.st_mode))$/    pass   # CHMOD tolto/')
check "controprova: chmod tolto da apply() → il file perde il bit x, verde: il caso 16b è rosso" '[ -n "$m" ] && ! caso_x "$m" && [ "$(field X1 esito)" = verde ]'
m=$(mut16 a5-restore counterproof.sh 's/^    restore "\$w\/bak" "\$mf"   # RESTORE$/    restore "$w\/bak" "$mroot\/$f"   # RESTORE sul collegamento/')
check "controprova: restore sul percorso del collegamento (come in 1.7) → il collegamento diventa un file: rosso" '[ -n "$m" ] && ! caso_k "$m" && [ ! -L "$SX/link.txt" ]'
rm -f "$SX/link.txt"; ln -s dati.txt "$SX/link.txt"   # the mirror as before the counterproof

# 16c. (1.8.0, A4) a module at the ROOT of the repository ("radice": "."), without copia: the counterproof runs (before:
#      64 «la copia vuole una cartella»). Own configurations: radc.json (the root module, a sibling svc without copia with
#      a collega_nel_worktree folder, the sibling fe with copia of the example; cycles folder `run`, where OUT is) and
#      radn.json (the same without fe: no module with copia).
#      - covered -> rosso_generico PASS, uncovered -> verde FAIL, with rsync and without (the same copy); the mirror holds
#        neither .git nor the cycles folder; the sibling keeps its collega folder; the sibling with copia keeps .fic-deps,
#        .fic-sync-gen and .fic-lock; from a worktree its .git file is not copied
#      - the lock of a sibling held (with copia: as test-fast.sh; without: as a counterproof on it) -> exit 3 «mirror
#        occupato» with that lock, no sync, no runner; released -> it runs. Two locks held: one total deadline
#      - a run orphaned out of its group (the C1 case) keeps none of the locks
#      - a module with copia at the root -> 64 with the new message; a tracked .fic-* file -> BLOCKED with the reason
#      Counterproofs on plugin copies, one per rule (below).
mkdir -p "$R/top"
echo 'UNO=1' > "$R/top/core.txt"
printf 'echo ran >> "$FAKE_LOG.all"\ngrep -q ROSSO top/core.txt && { echo "rosso: ROSSO"; exit 1; }\nexit 0\n' > "$R/top/t.sh"
# the orphan: a sleep in a session of its own, by Python's os.setsid (macOS has no setsid command: the CI of 1.8.0 was
# red there, the orphan never started); it keeps the descriptors it inherits, like `setsid sleep`. Its pid is written
# by Python itself, after os.setsid() and before the exec (the same pid then sleeps): the file exists only if the
# orphan really left the group (Python starts slower than `setsid`), and caso_orfano wants it
cat > "$R/top/t-o.sh" <<'EOF'
python3 -c 'import os, sys
os.setsid()
with open(sys.argv[1] + ".tmp", "w") as f:
    f.write("%d\n" % os.getpid())
os.replace(sys.argv[1] + ".tmp", sys.argv[1])
os.execvp("sleep", ["sleep", "27"])' "$FAKE_LOG.orfano" > /dev/null 2>&1 < /dev/null &
grep -q ROSSO top/core.txt && { echo "rosso: ROSSO"; exit 1; }
exit 0
EOF
(cd "$R" && git add -A && git commit -qm radice) > /dev/null 2>&1
SVC='{"nome": "svc", "radice": "y/svc", "collega_nel_worktree": ["deps"], '"$CMDC"'}'
FE='{"nome": "fe", "radice": "modules/app/apps/admin", "radice_pacchetti": "modules/app", "copia": {"test": "true {test}"}}'
echo "{\"versione_schema\": 1, \"cartelle\": {\"lavoro\": \"run\"}, \"moduli\": [{\"nome\": \"tutto\", \"radice\": \".\", $CMDC}, $SVC, $FE]}" > "$T/radc.json"
echo "{\"versione_schema\": 1, \"cartelle\": {\"lavoro\": \"run\"}, \"moduli\": [{\"nome\": \"tutto\", \"radice\": \".\", $CMDC}, $SVC]}" > "$T/radn.json"
MR=$HOME/fic-mirror; SVCL=$MR/y/svc/.fic-lock
tr16() { entry "$1" top/core.txt 'UNO=1' "$2" "top/${3:-t.sh}" "top/${3:-t.sh}" 'rosso'; }
LR=$(mj radl.json "[$(tr16 RT1 'UNO=1 ROSSO'),$(tr16 RV1 'UNO=2')]")
LR1=$(mj radl1.json "[$(tr16 RT1 'UNO=1 ROSSO')]")
LRO=$(mj radlo.json "[$(tr16 RO1 'UNO=1 ROSSO' t-o.sh)]")
FDEPS=$(cat "$M/.fic-deps"); echo 7 > "$M/.fic-sync-gen"
semina16() { # the state of the siblings in the mirror before a root run, and a drifted copy of the root module
  mkdir -p "$MR/y/svc/deps" && echo d > "$MR/y/svc/deps/x"
  echo "$FDEPS" > "$M/.fic-deps"; echo 7 > "$M/.fic-sync-gen"; touch "$M/.fic-lock"
  mkdir -p "$MR/top" && echo 'UNO=0 stantio' > "$MR/top/core.txt" && echo x > "$MR/top/estraneo.txt"
}
fratelli_intatti() { [ -f "$MR/y/svc/deps/x" ] && [ "$(cat "$M/.fic-deps")" = "$FDEPS" ] && [ -f "$M/.fic-sync-gen" ] && [ -f "$M/.fic-lock" ]; }
caso_radice() { # [script] [PATH]: the list covered + uncovered at the root
  semina16; rm -f "$OUT/RT1.json" "$OUT/RV1.json"
  if [ -n "${2:-}" ]; then MAAT_CONFIG=$T/radc.json FIC_CP_PARALLEL=1 cpb "$2" "$LR" "${1:-$CP}"
  else MAAT_CONFIG=$T/radc.json FIC_CP_PARALLEL=1 CPX=${1:-} cpr "$LR"; fi
  [ "$(rc)" = 1 ] && [ "$(field RT1 esito)" = rosso_generico ] && [ "$(field RT1 controprova)" = PASS ] &&
    [ "$(field RV1 esito)" = verde ] && [ "$(field RV1 controprova)" = FAIL ] &&
    tail -1 "$T/out" | grep -q "esito=FAIL prove=1/2 fail=1 bloccate=0" && grep -qx "UNO=1" "$MR/top/core.txt" && [ ! -e "$MR/top/estraneo.txt" ]
}
caso_radice
check "16c modulo alla radice senza copia: coperta -> rosso_generico PASS, scoperta -> verde FAIL" '[ "$(rc)" = 1 ] && [ "$(field RT1 esito)" = rosso_generico ] && [ "$(field RV1 esito)" = verde ] && grep -qx "UNO=1" "$MR/top/core.txt" && [ ! -e "$MR/top/estraneo.txt" ] || { sed "s/^/    out: /" "$T/out" | tail -8; false; }'
check "  lo specchio non contiene .git ne la cartella dei cicli (run)" '[ ! -e "$MR/.git" ] && [ ! -e "$MR/run" ]'
check "  il fratello svc conserva la sua cartella collega_nel_worktree (deps)" '[ -f "$MR/y/svc/deps/x" ]'
check "  il fratello con copia conserva .fic-deps, .fic-sync-gen e .fic-lock" '[ "$(cat "$M/.fic-deps")" = "$FDEPS" ] && [ -f "$M/.fic-sync-gen" ] && [ -f "$M/.fic-lock" ]'
check "  i lock presi rilasciati alla fine" 'flock -n "$MR/.fic-lock" true && flock -n "$SVCL" true && flock -n "$M/.fic-lock" true'
AL_R=$(albero_copia)
caso_radice "" "$PX"
check "  senza rsync e flock: stessi esiti e stessa copia della via rsync, lock di ripiego rilasciati" '[ "$(rc)" = 1 ] && [ "$(field RT1 esito)" = rosso_generico ] && [ "$(field RV1 esito)" = verde ] && [ "$(albero_copia)" = "$AL_R" ] && fratelli_intatti && [ -z "$(find "$MR" -name ".fic-lock.d*")" ]'
# from a worktree: the .git file is not copied (W of case 12; the root files written there, untracked and not ignored)
mkdir -p "$W/top" && cp "$R/top/core.txt" "$R/top/t.sh" "$W/top/"
WMR=${WM%/modules/app}
printf '[%s]\n' "$(tr16 RW1 'UNO=1 ROSSO')" > "$W/run/counterproof/radw.json"
rm -f "$FAKE_LOG.all"
limitato "$T/out" env MAAT_CONFIG="$T/radc.json" PROJECT_ROOT="$W" bash "$CP" "$W/run/counterproof/radw.json"
check "  da un worktree: gira nella copia del worktree, il file .git non è copiato" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=1/1" && [ -f "$W/.git" ] && [ ! -e "$WMR/.git" ] && [ -f "$WMR/top/core.txt" ] || { sed "s/^/    out: /" "$T/out" | tail -6; false; }'
# the lock of a sibling held: with copia (fe, as test-fast.sh takes it) and without (svc, as a counterproof on svc)
caso_lock_fratello() { # <config> <lock> [script]: the lock held by another process -> exit 3 with that lock, nothing synced, no run
  local h; semina16; AL0=$(albero_copia)
  rm -f "$T/preso"; ( flock -w 30 9 || exit 1; : > "$T/preso"; exec sleep 30 ) 9>"$2" & h=$!
  preso_attendi "$T/preso"
  MAAT_CONFIG=$1 FIC_LOCK_WAIT=1 CPX=${3:-} cpr "$LR1"
  kill "$h" 2>/dev/null; wait "$h" 2>/dev/null
  [ "$(rc)" = 3 ] && grep -qF "esito=BLOCKED (mirror occupato oltre 1s (lock $2)" "$T/out" && [ "$(albero_copia)" = "$AL0" ] && [ ! -f "$FAKE_LOG.all" ]
}
check "  lock del fratello con copia tenuto -> exit 3 «mirror occupato» con quel lock, specchio identico, nessun runner" 'caso_lock_fratello "$T/radc.json" "$M/.fic-lock" || { sed "s/^/    out: /" "$T/out" | tail -4; false; }'
MAAT_CONFIG=$T/radc.json cpr "$LR1"
check "    liberato il lock, gira" '[ "$(rc)" = 0 ] && tail -1 "$T/out" | grep -q "esito=PASS prove=1/1" && grep -qx ran "$FAKE_LOG.all"'
check "  nessun modulo con copia: lock del fratello svc tenuto -> exit 3 senza sincronizzare" 'caso_lock_fratello "$T/radn.json" "$SVCL" || { sed "s/^/    out: /" "$T/out" | tail -4; false; }'
# one total deadline: the lock of the mirror root released 3 s after the run prints its count line (just before the
# locks), that of svc held; FIC_LOCK_WAIT=6 -> the BLOCKED line on svc about 6 s after the count line (a deadline per
# lock: 3 + 6 = 9 s); limit 7.5 s. Both moments are read from the output of the run (start-up and cleanup not timed).
caso_scadenza() { # [script] -> 0 if exit 3 on the lock of svc within 7.5 s of the count line
  local h1 h2 h3 dt
  rm -f "$T/out" "$T/t-avvio" "$T/t-esito"
  rm -f "$T/preso1"; ( flock -w 30 9 || exit 1; : > "$T/preso1"; k=0; until grep -q "da eseguire" "$T/out" 2>/dev/null || [ $k -ge 1200 ]; do sleep 0.05; k=$((k + 1)); done; date +%s%N > "$T/t-avvio"
    exec sleep 3 ) 9>"$MR/.fic-lock" & h1=$!
  rm -f "$T/preso"; ( flock -w 30 9 || exit 1; : > "$T/preso"; exec sleep 60 ) 9>"$SVCL" & h2=$!
  ( k=0; until grep -q "esito=" "$T/out" 2>/dev/null || [ $k -ge 1200 ]; do sleep 0.05; k=$((k + 1)); done; date +%s%N > "$T/t-esito" ) & h3=$!
  preso_attendi "$T/preso1"; preso_attendi "$T/preso"
  MAAT_CONFIG=$T/radn.json FIC_LOCK_WAIT=6 CPX=${1:-} cpr "$LR1"
  sleep 0.2; kill "$h1" "$h2" "$h3" 2>/dev/null; wait "$h1" "$h2" "$h3" 2>/dev/null
  dt=$(( ($(cat "$T/t-esito" 2>/dev/null || echo 0) - $(cat "$T/t-avvio" 2>/dev/null || echo 0)) / 1000000 ))
  echo "dalla riga di avvio alla riga esito: $dt ms" > "$T/dt"
  [ "$(rc)" = 3 ] && grep -qF "(lock $SVCL)" "$T/out" && [ "$dt" -gt 0 ] && [ "$dt" -lt 7500 ]
}
check "  due lock tenuti, FIC_LOCK_WAIT=6: exit 3 su svc entro 7,5 s (scadenza unica, non 3 + 6)" 'caso_scadenza || { echo "    $(cat "$T/dt")"; sed "s/^/    out: /" "$T/out" | tail -3; false; }'
# C1: a run that leaves an orphan out of its group (setsid): when the counterproof is over, no lock is held
# -> 0: the orphan detached (its pid file, written after os.setsid), alive, no lock held; 1: detached and alive, a lock
# held; 2: a case that tested nothing (the run not PASS, no pid file within 10 s, the orphan dead)
caso_orfano() { # [script]
  rm -f "$FAKE_LOG.orfano"
  MAAT_CONFIG=$T/radc.json CPX=${1:-} cpr "$LRO"
  local ok=2 o="" k=0
  while [ ! -s "$FAKE_LOG.orfano" ] && [ $k -lt 100 ]; do sleep 0.1; k=$((k + 1)); done
  o=$(cat "$FAKE_LOG.orfano" 2>/dev/null)
  if [ "$(rc)" = 0 ] && [ -n "$o" ] && kill -0 "$o" 2>/dev/null; then
    ok=1; flock -n "$MR/.fic-lock" true && flock -n "$SVCL" true && flock -n "$M/.fic-lock" true && ok=0
  fi
  [ -z "$o" ] || kill "$o" 2>/dev/null
  return $ok
}
check "  run orfano fuori dal suo gruppo (caso C1): finita la controprova nessun lock resta preso" 'caso_orfano || { echo "    esito $? (1 = un lock preso, 2 = orfano non staccato o run non PASS)"; sed "s/^/    out: /" "$T/out" | tail -4; false; }'
# a module with copia at the root -> 64 with the new message (DA3)
echo "{\"versione_schema\": 1, \"moduli\": [{\"nome\": \"tutto\", \"radice\": \".\", \"copia\": {\"test\": \"true {test}\"}, $CMDC}]}" > "$T/radcopia.json"
MAAT_CONFIG=$T/radcopia.json cpr "$LR1"
check "  modulo con copia alla radice -> 64 col messaggio nuovo, niente eseguito" '[ "$(rc)" = 64 ] && grep -q "radice_pacchetti del modulo tutto e la radice del repository: la copia vuole una cartella — modulo con copia alla radice, non supportato (1.8.0): per la controprova usa un modulo senza copia, o metti radice_pacchetti in una sottocartella" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
# a tracked file named .fic-*: not copied at the root -> the manifest check blocks, with the reason (fail-closed)
echo n > "$R/top/.fic-nota"; (cd "$R" && git add -A && git commit -qm fic-nota) > /dev/null 2>&1
MAAT_CONFIG=$T/radc.json cpr "$LR1"
check "  file tracciato .fic-* alla radice -> exit 3 «copia non allineata» col motivo" '[ "$(rc)" = 3 ] && grep -q "alla radice i nomi .fic-\* non vengono copiati" "$T/out" && grep -q "copia non allineata" "$T/out"'
(cd "$R" && git rm -q top/.fic-nota && git commit -qm via-fic-nota) > /dev/null 2>&1
# counterproofs: one plugin copy per rule (the exact text replaced once, otherwise the premise is red)
mut_rep() { # <name> <text> <replacement> -> counterproof.sh of a plugin copy with <text> (exactly once) replaced; empty otherwise
  local d=$T/mut16c-$1; mkplug "$d"
  python3 - "$CP" "$d/scripts/counterproof.sh" "$2" "$3" <<'PY' && printf '%s' "$d/scripts/counterproof.sh"
import sys
s = open(sys.argv[1], encoding="utf-8").read()
if s.count(sys.argv[3]) != 1:
    sys.exit(1)
open(sys.argv[2], "w", encoding="utf-8").write(s.replace(sys.argv[3], sys.argv[4]))
PY
}
m=$(mut_rep radice 'if not pac and x.get("copia"):' 'if not pac:')
check "controprova: il rifiuto della radice ripristinato (if not pac) -> il caso radice è rosso" '[ -n "$m" ] && ! caso_radice "$m" && [ "$(rc)" = 64 ]'
m=$(mut_rep git '".fic-*", "/.git"]' '".fic-*"]')
check "controprova: /.git tolto dalle esclusioni -> lo specchio contiene .git: rosso" '[ -n "$m" ] && { caso_radice "$m"; [ -e "$MR/.git" ]; }'
rm -rf "$MR/.git"
m=$(mut_rep collega '"/" + (p[len(pac) + 1:] if pac else p)' '"/" + p[len(pac) + 1:]')
check "controprova: :406 non corretta (primo carattere tagliato) -> la cartella deps del fratello sparisce: rosso" '[ -n "$m" ] && { caso_radice "$m"; [ ! -e "$MR/y/svc/deps/x" ]; }'
m=$(mut_rep ancorata '[".fic-*", "/.git"]' '["/.fic-*", "/.git"]')
check "controprova: esclusione .fic-* di nuovo ancorata -> .fic-deps del fratello sparisce: rosso" '[ -n "$m" ] && { caso_radice "$m"; [ ! -e "$M/.fic-deps" ]; }'
echo "$FDEPS" > "$M/.fic-deps"
m=$(mut_rep solo-radice 'for x in r["moduli"]:   # LOCK-TUTTI' 'for x in []:   # LOCK-TUTTI')
check "controprova: solo il lock dello specchio preso -> col lock del fratello tenuto sincronizza: rosso" '[ -n "$m" ] && ! caso_lock_fratello "$T/radc.json" "$M/.fic-lock" "$m"'
m=$(mut_rep solo-copia 'for x in r["moduli"]:   # LOCK-TUTTI' 'for x in [y for y in r["moduli"] if y.get("copia")]:   # LOCK-TUTTI')
check "controprova: lock presi solo per i moduli con copia -> col lock di svc tenuto sincronizza: rosso" '[ -n "$m" ] && ! caso_lock_fratello "$T/radn.json" "$SVCL" "$m"'
m=$(mut_rep scadenza 'RESTO=$(( WAIT_MS - ($(date +%s%N) - T_LOCK) / 1000000 ))   # SCADENZA-UNICA' 'RESTO=$WAIT_MS   # SCADENZA-UNICA')
check "controprova: una scadenza per lock -> oltre 4 s: rosso" '[ -n "$m" ] && ! caso_scadenza "$m"'
m=$(mut_rep chiudi 'for f in ${LOCKFDS[@]+"${LOCKFDS[@]}"}; do exec {f}>&-; done' 'for f in ${LOCKFDS[@]:0:1}; do exec {f}>&-; done')
check "controprova: run_cmd chiude solo il primo lock -> l orfano, staccato e vivo, tiene i lock dei fratelli: rosso" '[ -n "$m" ] && { caso_orfano "$m"; [ $? = 1 ]; }'
caso_radice >/dev/null   # the mirror as the real script leaves it

# 17. project root: from PROJECT_ROOT, never from the script location; without it (outside a repo) -> exit 64.
#     Counterproof: ROOT again from $HERE/../.. -> the cases above are red.
mkdir -p "$T/nogit"
(cd "$T/nogit" && limitato "$T/out" env -u PROJECT_ROOT -u FIC_REPO bash "$CP" "$OUT/in-one.json")
check "PROJECT_ROOT non risolvibile -> exit 64" '[ "$(rc)" = 64 ] && grep -q "radice del progetto non risolta" "$T/out"'

# 18. {python} of the be module (wsl environment): without FIC_PYTEST_PY, gates.sh's search among the module's candidates
#     (.venv312/bin/python, .venv/bin/python): none -> exit 3 «python WSL assente»; the first one that exists wins.
FIC_PYTEST_PY= cpr "$(mj pyw.json "[$(entry PW modules/api/app/core.py 'UNO = 1' 'UNO = 1  # ROSSO' modules/api/tests/test_core.py 'tests/test_core.py::test_uno' 'assert 2 == 1')]")"
check "python WSL assente fra i candidati del modulo -> exit 3, niente eseguito" '[ "$(rc)" = 3 ] && grep -q "esito=BLOCKED (python WSL assente: $API/.venv312/bin/python $API/.venv/bin/python)" "$T/out" && [ ! -f "$FAKE_LOG.all" ]'
mkdir -p "$API/.venv/bin" && cp "$BIN/fakepy" "$API/.venv/bin/python" && chmod +x "$API/.venv/bin/python"
FIC_PYTEST_PY= cpr "$OUT/in-pyw.json"
check "  il primo candidato che esiste (.venv/bin/python) esegue il test" '[ "$(rc)" = 0 ] && [ "$(field PW esito)" = rosso_asserzione ] && field PW comando | grep -q "$API/.venv/bin/python -B -m pytest"'
rm -rf "$API/.venv"

# 1.9.0 (K3): --senza-mutazione (interface (a) of spec 1.9.0). Entries without "mutazione" and without
# rosso_se.asserzione (file = test.percorso): the named test alone runs in the copy (nothing mutated), its outcome read
# from the report: green alone -> verde, red (any assertion) -> rosso, "controprova" "-", senza_mutazione true, exit 0;
# pytest the same; the comando runner (no report) -> bloccato, exit 2; a module without controprova -> non_eseguita,
# exit 2; without the option an entry without a mutation -> exit 64; with the option an entry with a mutation -> exit
# 64 (no mixed lists). Counterproofs on altered copies of the script: (a) the refusal without the option taken out ->
# its case is red (no such refusal); (b) the refusal of a mutation with the option taken out -> the same.
nm_entry() { # id test test_id: an entry without a mutation (file = test, simbolo = the test launched)
  python3 -c 'import json,sys
i,t,tid=sys.argv[1:4]
print(json.dumps({"id":i,"file":t,"simbolo":tid,"test":{"percorso":t,"nome":tid},"rosso_se":{"test_id":tid}}))' "$@"
}
cprs() { rm -f "$FAKE_LOG.all"; limitato "$T/out" env PROJECT_ROOT="${CPR_ROOT:-$R}" bash "${CPX:-$CP}" --senza-mutazione "$1"; }
NM1=$(mj nm1.json "[$(nm_entry NMV $V/tests/a.test.ts 'somma vale uno')]")
cpr "$NM1"
check "1.9.0 voce senza mutazione senza --senza-mutazione -> exit 64, rifiutata" '[ "$(rc)" = 64 ] && grep -q "voce senza mutazione: ammessa solo con --senza-mutazione" "$T/out" && [ ! -e "$OUT/NMV.json" ]'
WT0=$(wt_hash)
FIC_CP_PARALLEL=1 cprs "$NM1"
check "1.9.0 --senza-mutazione: test verde da solo -> verde, controprova -, senza_mutazione, exit 0" '[ "$(rc)" = 0 ] && [ "$(field NMV esito)" = verde ] && [ "$(field NMV controprova)" = - ] && [ "$(field NMV senza_mutazione)" = True ] && [ "$(field NMV runner)" = vitest ] && [ "$(field NMV luogo)" = mirror ]'
check "  solo il test nominato (-t), nel mirror, niente mutato" 'grep -q -- "-t somma vale uno" "$FAKE_LOG.all" && grep -q "seen=export const x = 1 export const y = 1" "$FAKE_LOG.all" && ! grep "^cwd=" "$FAKE_LOG.all" | grep -v "^cwd=$HOME/fic-mirror/" | grep -q . && [ "$(wt_hash)" = "$WT0" ]'
cp "$AD/src.ts" "$T/src.ts.bak"; echo 'export const x = 2 // ROSSO' > "$AD/src.ts"
FIC_CP_PARALLEL=1 cprs "$NM1"
cp "$T/src.ts.bak" "$AD/src.ts"
check "1.9.0 --senza-mutazione: test rosso sull'albero -> rosso (qualunque asserzione) dal report, exit 0" '[ "$(rc)" = 0 ] && [ "$(field NMV esito)" = rosso ] && [ "$(field NMV controprova)" = - ] && field NMV messaggio | grep -q "expected 2 to be 1"'
echo 'export const x = 2 // DIVERSO' > "$AD/src.ts"
FIC_CP_PARALLEL=1 cprs "$NM1"
cp "$T/src.ts.bak" "$AD/src.ts"
check "  rosso su un altro messaggio -> rosso anche lui (non rosso_diverso)" '[ "$(rc)" = 0 ] && [ "$(field NMV esito)" = rosso ]'
echo 'import { z } from "./nope" // IMPORTROTTO' > "$AD/src.ts"
FIC_CP_PARALLEL=1 cprs "$NM1"
cp "$T/src.ts.bak" "$AD/src.ts"
check "  file che non si carica -> rosso_import, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMV esito)" = rosso_import ]'
FIC_CP_PARALLEL=1 cprs "$(mj nm2.json "[$(nm_entry NMP modules/api/tests/test_core.py 'tests/test_core.py::test_uno')]")"
check "1.9.0 --senza-mutazione: pytest verde da solo -> verde (report JUnit)" '[ "$(rc)" = 0 ] && [ "$(field NMP esito)" = verde ] && grep -q "args=-B -m pytest tests/test_core.py::test_uno" "$FAKE_LOG.all"'
cp "$API/app/core.py" "$T/core.py.bak"; echo 'UNO = 2 # ROSSO' > "$API/app/core.py"
FIC_CP_PARALLEL=1 cprs "$OUT/in-nm2.json"
cp "$T/core.py.bak" "$API/app/core.py"
check "  pytest rosso -> rosso" '[ "$(rc)" = 0 ] && [ "$(field NMP esito)" = rosso ]'
rm -f "$OUT/NMA.json" "$OUT/NMB.json"
FIC_CP_PARALLEL=1 cprs "$(mj nm3.json "[$(entry NMA $V/src.ts 'x = 1' 'x = 2 // ROSSO'),$(nm_entry NMB $V/tests/a.test.ts 'somma vale uno')]")"
check "1.9.0 --senza-mutazione: una voce con mutazione -> exit 64 (niente liste miste), niente eseguito" '[ "$(rc)" = 64 ] && grep -q "voce con mutazione: non ammessa con --senza-mutazione" "$T/out" && [ ! -e "$OUT/NMA.json" ] && [ ! -e "$OUT/NMB.json" ]'
FIC_CP_PARALLEL=1 cprs "$(mj nm5.json "[$(python3 -c 'import json; print(json.dumps({"id":"NMF","file":"modules/app/apps/admin/src.ts","test":{"percorso":"modules/app/apps/admin/tests/a.test.ts","nome":"somma vale uno"},"rosso_se":{"test_id":"somma vale uno"}}))')]")"
check "  file diverso da test.percorso -> exit 64" '[ "$(rc)" = 64 ] && [ ! -e "$OUT/NMF.json" ]'
MAAT_CONFIG=$T/tre.json FIC_CP_PARALLEL=1 cprs "$(mj nm4.json "[$(nm_entry NMC y/svc/t.sh y/svc/t.sh)]")"
check "1.9.0 --senza-mutazione: runner comando (nessun report) -> bloccato, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMC esito)" = bloccato ] && [ "$(field NMC controprova)" = - ] && field NMC motivo | grep -q "non ha un adattatore con report"'
MAAT_CONFIG=$T/tre.json FIC_CP_PARALLEL=1 cprs "$(mj nm6.json "[$(nm_entry NMD w/doc/t.sh w/doc/t.sh)]")"
check "1.9.0 --senza-mutazione: modulo senza controprova -> non_eseguita, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMD esito)" = non_eseguita ] && [ "$(field NMD controprova)" = - ]'
# counterproofs: altered copies of the script
cp_senza() { # <out> <old text>: counterproof.sh without that text (one occurrence), or nothing
  python3 - "$CP" "$1" "$2" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
assert s.count(sys.argv[3]) == 1, "the text to take out changed: update the counterproof"
open(sys.argv[2], "w", encoding="utf-8").write(s.replace(sys.argv[3], ""))
PY
}
CPNMU="$(dirname "$CP")/.cp-senza-mut.$$.sh"
cp_senza "$CPNMU" '        if mut is None and not nomut:
            die(where + ": " + T("counterproof-190.senza_mutazione"))
'
if [ -f "$CPNMU" ]; then
  rm -f "$OUT/NMV.json"; CPX="$CPNMU" cpr "$NM1"
  check "  controprova (a): senza il rifiuto il caso «senza l'opzione» torna rosso (niente messaggio senza_mutazione: la voce cade su un altro controllo)" '! grep -q "voce senza mutazione: ammessa solo con --senza-mutazione" "$T/out" && [ "$(rc)" = 64 ] && grep -q "mutazione deve essere" "$T/out" && [ ! -e "$OUT/NMV.json" ]'
  rm -f "$CPNMU"
else echo "FAIL [controprova (a) senza-mutazione: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi
cp_senza "$CPNMU" '        if mut is not None and nomut:
            die(where + ": " + T("counterproof-190.con_mutazione"))
'
if [ -f "$CPNMU" ]; then
  rm -f "$OUT/NMA.json"; CPX="$CPNMU" FIC_CP_PARALLEL=1 cprs "$OUT/in-nm3.json"
  check "  controprova (b): senza il rifiuto il caso «lista mista» torna rosso (niente messaggio con_mutazione: la voce cade su un altro controllo)" '! grep -q "voce con mutazione: non ammessa con --senza-mutazione" "$T/out" && [ "$(rc)" = 64 ] && grep -q "file deve essere un path" "$T/out" && [ ! -e "$OUT/NMA.json" ]'
  rm -f "$CPNMU"
else echo "FAIL [controprova (b) senza-mutazione: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi

# 1.9.0 (K3): --senza-mutazione with "intero": true, the WHOLE test file without a name filter (K6b: «V green in its file
# with the new Tn» from the report, not from the gates' log). <id>.json lists every case with its outcome (test_id as
# the casi of plan-check.sh esiti) and casi_completo; red case -> rosso; report missing or a count that does not match
# the report -> bloccato, never verde; intero without the option -> 64. Counterproof: the completeness check taken out
# of a copy -> the count mismatch becomes verde.
nm_file() { # id test: an entry for the whole file
  python3 -c 'import json,sys
i,t=sys.argv[1:3]
print(json.dumps({"id":i,"file":t,"simbolo":t,"test":{"percorso":t},"intero":True}))' "$@"
}
casi() { python3 -c 'import json,sys
r=json.load(open(sys.argv[1]))
print(" | ".join("%s=%s" % (c["test_id"], c["esito"]) for c in r.get("casi") or []), r.get("casi_completo"))' "$OUT/$1.json" 2>/dev/null; }
NF1=$(mj nf1.json "[$(nm_file NFV $V/tests/a.test.ts)]")
cpr "$NF1"
check "1.9.0 intero senza --senza-mutazione -> exit 64" '[ "$(rc)" = 64 ] && [ ! -e "$OUT/NFV.json" ]'
FIC_CP_PARALLEL=1 cprs "$NF1"
check "1.9.0 intero: file tutto verde -> verde, ogni caso elencato con il suo esito, completo, exit 0" '[ "$(rc)" = 0 ] && [ "$(field NFV esito)" = verde ] && [ "$(field NFV intero)" = True ] && [ "$(casi NFV)" = "somma vale uno=verde | altro resta verde=verde True" ]' || casi NFV
check "  nessun filtro sul nome (-t vuoto)" 'grep -q -- "a.test.ts -t  --reporter" "$FAKE_LOG.all"'
check "1.9.4 C: intero vitest verde -> file_fallito False nel record" '[ "$(field NFV file_fallito)" = False ]' || field NFV file_fallito
echo 'export const x = 2 // ROSSO' > "$AD/src.ts"
FIC_CP_PARALLEL=1 cprs "$NF1"
cp "$T/src.ts.bak" "$AD/src.ts"
check "1.9.0 intero: un caso rosso -> rosso, il caso rosso e quello verde elencati, completo" '[ "$(rc)" = 0 ] && [ "$(field NFV esito)" = rosso ] && [ "$(casi NFV)" = "somma vale uno=rosso | altro resta verde=verde True" ]' || casi NFV
check "1.9.4 C: intero vitest con un caso rosso -> file_fallito False (il rosso e del caso, non del file)" '[ "$(field NFV file_fallito)" = False ]' || field NFV file_fallito
FAKE_NO_REPORT=1 FIC_CP_PARALLEL=1 cprs "$NF1"
check "1.9.0 intero: report assente -> bloccato (mai verde), exit 2" '[ "$(rc)" = 2 ] && [ "$(field NFV esito)" = bloccato ] && [ "$(casi NFV)" = " False" ]' || casi NFV
check "1.9.4 C: intero vitest senza report -> file_fallito True" '[ "$(field NFV file_fallito)" = True ]' || field NFV file_fallito
FAKE_NUMTOT=3 FIC_CP_PARALLEL=1 cprs "$NF1"
check "1.9.0 intero: il report dichiara 3 casi, ne elenca 2 -> bloccato, casi_completo falso" '[ "$(rc)" = 2 ] && [ "$(field NFV esito)" = bloccato ] && [ "$(field NFV casi_completo)" = False ]' || casi NFV
NF2=$(mj nf2.json "[$(nm_file NFP modules/api/tests/test_core.py)]")
FIC_CP_PARALLEL=1 cprs "$NF2"
check "1.9.0 intero: pytest file verde -> verde, test_id <percorso>::<nome> come esiti, completo" '[ "$(rc)" = 0 ] && [ "$(field NFP esito)" = verde ] && [ "$(casi NFP)" = "modules/api/tests/test_core.py::test_uno=verde True" ] && grep -q "args=-B -m pytest tests/test_core.py -p" "$FAKE_LOG.all"' || casi NFP
check "1.9.4 C: intero pytest -> nessuna chiave file_fallito, nessun segmenti nei casi" 'python3 -c "import json,sys; r=json.load(open(sys.argv[1])); sys.exit(0 if r[\"esito\"] == \"verde\" and \"file_fallito\" not in r and all(\"segmenti\" not in c for c in r[\"casi\"]) else 1)" "$OUT/NFP.json"'
FAKE_PY_CLASS=tests.test_core.TestUno FIC_CP_PARALLEL=1 cprs "$NF2"
check "  pytest: classe -> <percorso>::TestUno::<nome>" '[ "$(casi NFP)" = "modules/api/tests/test_core.py::TestUno::test_uno=verde True" ]' || casi NFP
FAKE_PY_TESTS=2 FIC_CP_PARALLEL=1 cprs "$NF2"
check "  pytest: il report dichiara 2 casi, ne elenca 1 -> bloccato" '[ "$(rc)" = 2 ] && [ "$(field NFP esito)" = bloccato ]'
# 1.9.0 (K3 bis, review): never verde. Whole file: the file itself failed with every case passed (vitest afterAll,
# pytest an error outside every testcase) -> rosso_raccolta; a skipped case -> rosso_raccolta. One named test: skipped,
# not collected (wrong name), report missing -> not verde, exit 2. Counterproof (d): the file-level check taken out.
FAKE_FILE_FAIL=1 FIC_CP_PARALLEL=1 cprs "$NF1"
check "1.9.0 intero: il file fallisce fuori dai casi (afterAll) con ogni caso passato -> rosso_raccolta, mai verde, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NFV esito)" = rosso_raccolta ] && [ "$(casi NFV)" = "somma vale uno=verde | altro resta verde=verde True" ] && field NFV messaggio | grep -q "afterAll"' || casi NFV
check "1.9.4 C: intero vitest, afterAll fallito con ogni caso passato -> file_fallito True" '[ "$(field NFV file_fallito)" = True ]' || field NFV file_fallito
FAKE_PY_SUITE_ERR=1 FIC_CP_PARALLEL=1 cprs "$NF2"
check "1.9.0 intero: pytest con un errore fuori da ogni testcase -> rosso_raccolta" '[ "$(rc)" = 2 ] && [ "$(field NFP esito)" = rosso_raccolta ]' || casi NFP
FAKE_PY_SKIP=1 FIC_CP_PARALLEL=1 cprs "$NF2"
check "1.9.0 intero: un caso saltato -> rosso_raccolta (verde solo se ogni caso è verde)" '[ "$(rc)" = 2 ] && [ "$(field NFP esito)" = rosso_raccolta ] && [ "$(casi NFP)" = "modules/api/tests/test_core.py::test_uno=saltato True" ]' || casi NFP
FAKE_PY_SKIP=1 FIC_CP_PARALLEL=1 cprs "$OUT/in-nm2.json"
check "1.9.0 un test nominato saltato -> rosso_raccolta, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMP esito)" = rosso_raccolta ]'
FAKE_PY_NAME=test_altro FIC_CP_PARALLEL=1 cprs "$OUT/in-nm2.json"
check "1.9.0 un test nominato non raccolto (nome diverso nel report) -> rosso_raccolta, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMP esito)" = rosso_raccolta ]'
FIC_CP_PARALLEL=1 cprs "$(mj nm7.json "[$(nm_entry NMX $V/tests/a.test.ts 'nessun caso con questo nome')]")"
check "1.9.0 un test nominato che non esiste (vitest, tutto saltato) -> rosso_raccolta, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMX esito)" = rosso_raccolta ]'
FAKE_NO_REPORT=1 FIC_CP_PARALLEL=1 cprs "$NM1"
check "1.9.0 un test nominato senza report -> bloccato, exit 2" '[ "$(rc)" = 2 ] && [ "$(field NMV esito)" = bloccato ]'
cp_senza "$CPNMU" '    if fallito is not None:
        e = "rosso_import" if imp is not None and imp.search(fallito) else "rosso_raccolta"
        return e, T("counterproof-190.file_fallito", m=fallito[:300]), fallito[:4000], casi, True
'
if [ -f "$CPNMU" ]; then
  CPX="$CPNMU" FAKE_FILE_FAIL=1 FIC_CP_PARALLEL=1 cprs "$NF1"
  check "  controprova (d): senza il controllo del file fallito l'afterAll che lancia diventa verde (rosso)" '[ "$(field NFV esito)" = verde ]'
  rm -f "$CPNMU"
else echo "FAIL [controprova (d) intero: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi
cp_senza "$CPNMU" '    if fuori or dich is None or dich > con_errore:  # FILE-FALLITO
        fallito = norm("\n".join((x.get("message") or "") + "\n" + (x.text or "") for x in fuori)) or "errors=%s" % dich
'
if [ -f "$CPNMU" ]; then
  CPX="$CPNMU" FAKE_PY_SUITE_ERR=1 FIC_CP_PARALLEL=1 cprs "$NF2"
  check "  controprova (f): senza il controllo pytest del file fallito l'errore fuori dai testcase diventa verde (rosso)" '[ "$(field NFP esito)" = verde ]'
  rm -f "$CPNMU"
else echo "FAIL [controprova (f) intero pytest: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi
cp_senza "$CPNMU" '    if not casi or not completo:
        return "bloccato", T("counterproof-190.casi_incompleti", n=len(casi)), "", casi, False
'
if [ -f "$CPNMU" ]; then
  CPX="$CPNMU" FAKE_NUMTOT=3 FIC_CP_PARALLEL=1 cprs "$NF1"
  check "  controprova (c): senza il controllo di completezza il conteggio diverso diventa verde (rosso)" '[ "$(field NFV esito)" = verde ]'
  rm -f "$CPNMU"
else echo "FAIL [controprova (c) intero: la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); fi

# the deadline of limitato (CI of 1.8.0: a hang of the suite on Linux, rc=124 at 1016 s, nothing in its log): a run
# that hangs (a script sleeping 6 s, CP_CASO_LIMITE=2) ends by TERM within about 2 s, «TIMEOUT caso: riga <n>» recorded,
# the line «caso: riga <n>» printed before it. Counterproof: limitato without its watchdog -> the run lasts 6 s, nothing
# recorded
printf '#!/usr/bin/env bash\nexec sleep 6\n' > "$T/appeso.sh"
caso_appeso() { # [function]: 0 if the hanging run was cut within 4 s, recorded and named
  local t0 dt
  rm -f "$T/scaduto"; t0=$(date +%s)
  CP_CASO_LIMITE=2 CPX=$T/appeso.sh "${1:-cpr}" "$OUT/in-one.json" 2> "$T/appeso.err"
  dt=$(( $(date +%s) - t0 ))
  grep -q '^TIMEOUT caso: riga [0-9]* (caso_appeso) dopo 2 s$' "$T/scaduto" 2>/dev/null &&
    grep -q '^caso: riga [0-9]* (caso_appeso) ' "$T/appeso.err" && [ "$dt" -le 4 ] && [ "$(rc)" = 143 ]
}
caso_appeso; r=$?; rm -f "$T/scaduto"
check "un run appeso (6 s, CP_CASO_LIMITE=2) -> TERM entro 4 s, «TIMEOUT caso: riga …» registrato, «caso: riga …» prima" '[ $r = 0 ] || { sed "s/^/    /" "$T/appeso.err"; false; }'
MUTL=$(sed -n '/^limitato() {/,/^}$/p' "$HERE/counterproof.test.sh" | sed '1s/^limitato()/limitato_mut()/; /^  ( trap /,/   # GUARDIANO$/d; s/^  w=\$!$/  w=   # GUARDIANO tolto/')
eval "$MUTL"
cpr_mut() { rm -f "$FAKE_LOG.all"; limitato_mut "$T/out" env PROJECT_ROOT="${CPR_ROOT:-$R}" bash "${CPX:-$CP}" "$1"; }
caso_appeso cpr_mut; r=$?; rm -f "$T/scaduto"
check "controprova: limitato senza il suo guardiano -> il run appeso dura 6 s, nulla registrato: rosso" \
  'printf "%s\n" "$MUTL" | grep -q "GUARDIANO tolto" && ! printf "%s\n" "$MUTL" | grep -q "sleep \"\$CP_CASO_LIMITE\"" && [ $r != 0 ]'

# the inputs of mj never the outcome of one of their ids, ignoring case (CI of 1.8.0: pyp.json = PYP.json on macOS).
# Counterproof: an input whose name is the outcome of its id (in-zz.json with the id «IN-ZZ») is recorded
check "nessun input di mj coincide, ignorando le maiuscole, con l <id>.json di una sua voce" '[ ! -s "$T/mj-collisioni" ] || { sed "s/^/    /" "$T/mj-collisioni"; false; }'
mj zz.json '[{"id": "IN-ZZ"}]' > /dev/null
check "controprova: in-zz.json con l id IN-ZZ -> registrato fra le collisioni" 'grep -qx "in-zz.json = IN-ZZ.json" "$T/mj-collisioni"'

# 1.9.2: a single-root Node project (one module at the root, without copia, vitest runner) with its node_modules in the
# source. Before, the sync excluded node_modules and nothing brought it: npx found no local vitest and went to the
# registry (ENOTCACHED offline -> no JSON report -> bloccato). Here npx is a fake like the real one: node_modules/.bin
# of the cwd, otherwise «npm error code ENOTCACHED», exit 1. The local vitest is a fake that reads node_modules
# through the links and writes, as the real tools do, under node_modules/.vite/vitest and node_modules/.vite-temp.
# The source's node_modules also holds its own .vite/vitest/sorgente.json, .cache/x and .vite-temp/ (never linked).
#   - covered -> rosso_asserzione PASS; the source (files and node_modules, dot folders included) unchanged; the
#     mirror's node_modules is a real folder of links, its .vite and .vite-temp real, no dot entry linked but .bin
#   - relinking: node_modules/nuovo added and @scope removed in the source -> link to nuovo, none to @scope
#   - source without node_modules, copy with the marker -> no link left (no orphan link for npx)
#   - a real node_modules of the copy without the marker -> left as it is
#   - links impossible (a fake ln that fails, as Git Bash without Developer Mode) -> BLOCKED with the reason, no npx
#   Counterproofs (copies of the plugin): without the linking -> bloccato with npx on the network, as in the benchmark;
#   with the dot entries linked -> the source's node_modules changes (the caches land there)
NR=$T/nmrepo; NH=$T/home-nm; NB=$T/bin-nm; NO=$NR/run/counterproof; NM=$NH/fic-mirror/node_modules
mkdir -p "$NR/src" "$NR/test/unit" "$NR/node_modules/vitest" "$NR/node_modules/.bin" "$NR/node_modules/@scope/dep" "$NO" "$NH" "$NB" \
  "$NR/node_modules/.vite/vitest" "$NR/node_modules/.cache" "$NR/node_modules/.vite-temp"
echo 'export const uno = 1' > "$NR/src/event.ts"
echo 'import { uno } from "../../src/event"' > "$NR/test/unit/event.test.ts"
echo '{"name":"h"}' > "$NR/package.json"; echo '{"name":"vitest","version":"9.9.9"}' > "$NR/node_modules/vitest/package.json"
echo dep > "$NR/node_modules/@scope/dep/index.js"
echo '{"sorgente":1}' > "$NR/node_modules/.vite/vitest/sorgente.json"; echo x > "$NR/node_modules/.cache/x"
echo 'export default {}' > "$NR/node_modules/.vite-temp/vite.config.ts.sorgente.mjs"
cat > "$NR/node_modules/vitest/cli.sh" <<'EOF'
#!/usr/bin/env bash
[ -f node_modules/vitest/package.json ] || { echo "vitest finto: dipendenze non viste"; exit 1; }
echo "vitest-locale cwd=$PWD" >> "$FAKE_LOG.all"
mkdir -p node_modules/.vite/vitest node_modules/.vite-temp && echo '{}' > node_modules/.vite/vitest/results.json &&
  echo 'export default {}' > node_modules/.vite-temp/vite.config.ts.timestamp.mjs
out=""; for a in "$@"; do case "$a" in --outputFile.json=*) out=${a#--outputFile.json=} ;; esac; done
st=passed; msg='[]'
grep -q ROSSO src/event.ts && { st=failed; msg='["AssertionError: expected 2 to be 1"]'; }
printf '{"numTotalTests":1,"testResults":[{"name":"%s","status":"%s","message":"","assertionResults":[{"ancestorTitles":["evento"],"fullName":"evento vale uno","title":"vale uno","status":"%s","failureMessages":%s}]}]}\n' \
  "$PWD/test/unit/event.test.ts" "$st" "$st" "$msg" > "$out"
[ "$st" = passed ]
EOF
chmod +x "$NR/node_modules/vitest/cli.sh"; ln -s ../vitest/cli.sh "$NR/node_modules/.bin/vitest"
cat > "$NB/npx" <<'EOF'
#!/usr/bin/env bash
[ -x "node_modules/.bin/$1" ] && exec "node_modules/.bin/$@"
echo "npx-rete $*" >> "$FAKE_LOG.all"
echo "npm error code ENOTCACHED"; echo "npm error request to https://registry.npmjs.org/$1 failed"; exit 1
EOF
chmod +x "$NB/npx"
printf 'node_modules\nrun/\n' > "$NR/.gitignore"
(cd "$NR" && git init -q . && git config user.email t@t && git config user.name t && git add -A && git commit -qm init)
echo '{"versione_schema": 1, "cartelle": {"lavoro": "run"}, "moduli": [{"nome": "h", "radice": ".", "controprova": {"runner": "vitest", "comando": "CI=true npx vitest run {test} -t {nome} --reporter=default --reporter=json --outputFile.json={report}"}}]}' > "$T/nm.json"
printf '[%s]\n' "$(entry NM1 src/event.ts 'uno = 1' 'uno = 1 // ROSSO' test/unit/event.test.ts 'evento vale uno')" > "$NO/in-nm.json"
albero() { # <dir> [pruned names…]: type, path, link target and content of the tree
  local d=$1; shift; local pr=(-path ./.git -prune); for x in "$@"; do pr+=(-o -path "./$x" -prune); done
  (cd "$d" && find . \( "${pr[@]}" \) -o -printf '%y %p %l\n' | LC_ALL=C sort
   find . \( "${pr[@]}" \) -o -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) | sha256sum | cut -c1-64; }
nm_tree() { albero "$NR" run; }
cpnm() { # [script] [extra PATH dir]: the single-root case
  rm -f "$FAKE_LOG.all" "$NO/NM1.json"
  limitato "$T/out" env HOME="$NH" PATH="${2:+$2:}$NB:$PATH" MAAT_CONFIG="$T/nm.json" PROJECT_ROOT="$NR" bash "${1:-$CP}" "$NO/in-nm.json"
}
nmfield() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$NO/NM1.json" "$1" 2>/dev/null; }
nm_pass() { [ "$(rc)" = 0 ] && [ "$(nmfield esito)" = rosso_asserzione ] && [ "$(nmfield controprova)" = PASS ] &&
  grep -q "^vitest-locale cwd=$NH/fic-mirror$" "$FAKE_LOG.all" && ! grep -q npx-rete "$FAKE_LOG.all"; }
punti_collegati() { (cd "$NM" && find . -mindepth 1 -maxdepth 1 -type l -name '.*' | sed 's|^\./||' | LC_ALL=C sort | tr '\n' ' '); }
NT0=$(nm_tree)
cpnm
check "1.9.2 progetto Node a radice unica con node_modules: la controprova gira nel mirror col vitest locale, PASS" 'nm_pass || { sed "s/^/    out: /" "$T/out" | tail -8; false; }'
check "  sorgente e node_modules dell origine invariati (.vite, .cache, .vite-temp compresi), nessuna cache nell origine" '[ "$(nm_tree)" = "$NT0" ] && [ -f "$NR/node_modules/.vite/vitest/sorgente.json" ] && [ ! -e "$NR/node_modules/.vite/vitest/results.json" ] && [ ! -e "$NR/node_modules/.vite-temp/vite.config.ts.timestamp.mjs" ]'
check "  node_modules del mirror: cartella vera di link per voce, .vite e .vite-temp vere, nessuna voce col punto collegata tranne .bin" '[ -d "$NM" ] && [ ! -L "$NM" ] && [ -f "$NM/.fic-collegato" ] && [ "$(readlink "$NM/vitest")" = "$NR/node_modules/vitest" ] && [ -L "$NM/@scope" ] && [ "$(punti_collegati)" = ".bin " ] && [ -f "$NM/.vite/vitest/results.json" ] && [ ! -L "$NM/.vite" ] && [ -f "$NM/.vite-temp/vite.config.ts.timestamp.mjs" ] && [ ! -L "$NM/.vite-temp" ] && [ ! -e "$NM/.cache" ] && [ ! -e "$NM/.vite/vitest/sorgente.json" ]'
mkdir -p "$NR/node_modules/nuovo" && echo n > "$NR/node_modules/nuovo/index.js" && rm -rf "$NR/node_modules/@scope"; NT0=$(nm_tree)
cpnm
check "  riallineamento: nuovo nella sorgente -> collegato, @scope tolto -> link rimosso; stesso esito, origine invariata" 'nm_pass && [ "$(readlink "$NM/nuovo")" = "$NR/node_modules/nuovo" ] && [ ! -e "$NM/@scope" ] && [ ! -L "$NM/@scope" ] && [ "$(nm_tree)" = "$NT0" ]'
mv "$NR/node_modules" "$T/nm-via"
cpnm
check "  sorgente senza node_modules, copia col marcatore -> nessun link rimasto (niente link orfani)" '[ -f "$NM/.fic-collegato" ] && [ -z "$(find "$NM" -type l)" ] && [ "$(nmfield esito)" = bloccato ]'
mv "$T/nm-via" "$NR/node_modules"
rm -rf "$NH/fic-mirror"; mkdir -p "$NM"; cp -R "$NR/node_modules/." "$NM/"; rm -rf "$NM/.vite" "$NM/.vite-temp"; echo sentinella > "$NM/vitest/sentinella"
NV0=$(albero "$NM" .vite .vite-temp)
cpnm
check "  node_modules vera del mirror senza marcatore -> lasciata com e (nessun link, nessun marcatore)" 'nm_pass && [ "$(albero "$NM" .vite .vite-temp)" = "$NV0" ] && [ ! -e "$NM/.fic-collegato" ] && [ -z "$(find "$NM" -maxdepth 1 -type l ! -name .bin)" ] || { sed "s/^/    out: /" "$T/out" | tail -8; false; }'
rm -rf "$NH/fic-mirror"; mkdir -p "$T/bin-noln"; printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin-noln/ln"; chmod +x "$T/bin-noln/ln"
cpnm "" "$T/bin-noln"
check "  link simbolici non disponibili -> BLOCKED col motivo, npx mai lanciato" '[ "$(rc)" = 3 ] && grep -q "collegamenti in sola lettura non creati" "$T/out" && [ ! -f "$FAKE_LOG.all" ] && [ "$(nm_tree)" = "$NT0" ]'
rm -rf "$NH/fic-mirror" "$T/pl-nm"; mkplug "$T/pl-nm"
sed -i 's/{ \[ -d "\$src\/node_modules" \] || \[ -f "\$dst\/node_modules\/.fic-collegato" \]; }/false/' "$T/pl-nm/scripts/counterproof.sh"
if ! grep -q 'nm_collega "\$src/node_modules"' "$T/pl-nm/scripts/counterproof.sh" || grep -q '\[ -d "\$src/node_modules" \] ||' "$T/pl-nm/scripts/counterproof.sh"; then
  echo "FAIL [controprova 1.9.2 (a): la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); n=$((n+1))
else
  cpnm "$T/pl-nm/scripts/counterproof.sh"
  check "  controprova (a): senza il collegamento -> npx in rete, ENOTCACHED, bloccato (come nel benchmark)" '[ "$(nmfield esito)" = bloccato ] && grep -q npx-rete "$FAKE_LOG.all"'
fi
rm -rf "$NH/fic-mirror" "$T/pl-nm"; mkplug "$T/pl-nm"
sed -i 's/^\(nm_voce_ok() {.*\)\.\*) return 1 ;;/\1.*) return 0 ;;/' "$T/pl-nm/scripts/counterproof.sh"
if ! grep -q '^nm_voce_ok() {.*\.\*) return 0 ;;' "$T/pl-nm/scripts/counterproof.sh"; then
  echo "FAIL [controprova 1.9.2 (b): la copia alterata di counterproof.sh non è stata scritta]"; fail=$((fail+1)); n=$((n+1))
else
  cpnm "$T/pl-nm/scripts/counterproof.sh"
  check "  controprova (b): voci col punto collegate -> la node_modules della sorgente cambia (le cache finiscono li)" '[ "$(nm_tree)" != "$NT0" ] && [ -L "$NM/.vite" ]'
fi

# 1.9.4: the Python of counterproof.sh (the PY block) loaded as it is, its functions called on synthetic JSON reports of
# vitest. cpu <copy of counterproof.sh> <report JSON> classify <trel> <name> [assertion] → the esito of classify_vitest ·
# … intero <trel> → «<esito> casi_completo=<b> file_fallito=<b> <test_id>=<segmenti joined by |>…» of casi_vitest_file
cat > "$T/cp_unit.py" <<'EOF'
import json, os, sys
src, rep, fn = sys.argv[1:4]
args = sys.argv[4:]
g = {"__name__": "cp_unit"}
sys.argv = ["counterproof", "-"]   # the dispatch at the end of the block matches no command
exec(compile(open(src, encoding="utf-8").read(), src, "exec"), g)
if fn == "classify":
    print(g["classify_vitest"](rep, args[0], args[1], args[2] if len(args) > 2 else None)[0])
else:
    r = g["casi_vitest_file"](rep, args[0])
    ff = r[5] if len(r) > 5 else "assente"
    print("%s casi_completo=%s file_fallito=%s %s" % (r[0], r[4], ff, " ".join("%s=%s" % (c["test_id"], "|".join(c.get("segmenti") or ["-"])) for c in r[3])))
EOF
cpu() { # <counterproof.sh> <report> <fn> <args…>
  local s=$1; shift
  sed -n "/^PY='$/,/^'$/p" "$s" | sed '1d;$d' > "$T/cp_py.py"
  MAAT_MSG_PY="$HERE/maat_msg.py" NOMI_TEST_PY="${CPU_NOMI:-$HERE/nomi_test.py}" python3 "$T/cp_unit.py" "$T/cp_py.py" "$@" 2>&1 | tr -d '\r'
}
vtrep() { # <file> <json of the assertionResults> [extra keys of the report, json without braces] [status of the file] [message]
  python3 - "$@" <<'PY'
import json, sys
p, a = sys.argv[1], json.loads(sys.argv[2])
extra = json.loads("{" + (sys.argv[3] if len(sys.argv) > 3 else "") + "}")
st = sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else ("failed" if any(x["status"] == "failed" for x in a) else "passed")
d = {"numTotalTests": len(a), "success": st == "passed",
     "testResults": [{"name": "/x/tests/a.test.ts", "status": st, "message": sys.argv[5] if len(sys.argv) > 5 else "", "assertionResults": a}]}
d.update(extra)
json.dump(d, open(p, "w"))
PY
}
vcase() { # <ancestors joined by |> <title> <status> [failure message]: one assertionResult
  python3 -c 'import json,sys; a=[x for x in sys.argv[1].split("|") if x]; m=sys.argv[4:] ; print(json.dumps({"ancestorTitles": a, "fullName": " ".join(a + [sys.argv[2]]), "title": sys.argv[2], "status": sys.argv[3], "failureMessages": m}))' "$@"
}
# 1.9.4 (B): the source title of an `it` of a describe matrix claims its variants in the JSON report too (vitest_mio)
vtrep "$T/vb-ok.json" "[$(vcase 'm|web' 'foo (web)' passed), $(vcase 'm|node' 'foo (node)' passed)]"
check "1.9.4 B: nome foo, varianti foo (web) e foo (node) passate -> verde (1.9.3: rosso_raccolta)" '[ "$(cpu "$CP" "$T/vb-ok.json" classify tests/a.test.ts foo)" = verde ]' || cpu "$CP" "$T/vb-ok.json" classify tests/a.test.ts foo
vtrep "$T/vb-red.json" "[$(vcase 'm|web' 'foo (web)' failed 'AssertionError: expected 2 to be 1'), $(vcase 'm|node' 'foo (node)' passed)]"
# 1.9.4 (review 2): one variant red and the other passed is green, never a proof on the red one (OGNI-VARIANTE-ROSSA)
check "1.9.4 B: una variante rossa sul testo, l altra passata -> verde" '[ "$(cpu "$CP" "$T/vb-red.json" classify tests/a.test.ts foo "expected 2 to be 1")" = verde ]' || cpu "$CP" "$T/vb-red.json" classify tests/a.test.ts foo "expected 2 to be 1"
vtrep "$T/vb-red2.json" "[$(vcase 'm|web' 'foo (web)' failed 'AssertionError: expected 2 to be 1'), $(vcase 'm|node' 'foo (node)' failed 'AssertionError: expected 2 to be 1')]"
check "1.9.4 B: ogni variante rossa sul testo -> rosso_asserzione" '[ "$(cpu "$CP" "$T/vb-red2.json" classify tests/a.test.ts foo "expected 2 to be 1")" = rosso_asserzione ]' || cpu "$CP" "$T/vb-red2.json" classify tests/a.test.ts foo "expected 2 to be 1"
vtrep "$T/vb-x.json" "[$(vcase 'm' 'foo (x)' passed)]"
check "1.9.4 B: nome foo e solo foo (x) (x non e un describe del caso) -> rosso_raccolta" '[ "$(cpu "$CP" "$T/vb-x.json" classify tests/a.test.ts foo)" = rosso_raccolta ]' || cpu "$CP" "$T/vb-x.json" classify tests/a.test.ts foo
sed '/^    if varianti and segmenti is not None and _variante(P, C) is not None:   # RELAZIONE-VARIANTE$/,+1d' "$HERE/nomi_test.py" > "$T/nomi-senza-variante.py"
check "controprova 1.9.4 B: nomi_test.py senza RELAZIONE-VARIANTE -> le varianti passate tornano rosso_raccolta (rosso)" '! cmp -s "$HERE/nomi_test.py" "$T/nomi-senza-variante.py" && [ "$(CPU_NOMI="$T/nomi-senza-variante.py" cpu "$CP" "$T/vb-ok.json" classify tests/a.test.ts foo)" = rosso_raccolta ]'
# 1.9.4 (review): the variants only on a matrix of the file (MATRICE): the shape of a real vitest 1.6.1 report (the
# leading empty ancestor), «vale due» passed and «vale due (somma)» failed under describe somma = the literal test decides
vtrep "$T/vb-lit.json" '[{"ancestorTitles": ["", "somma"], "fullName": " somma vale due", "title": "vale due", "status": "passed", "failureMessages": []}, {"ancestorTitles": ["", "somma"], "fullName": " somma vale due (somma)", "title": "vale due (somma)", "status": "failed", "failureMessages": ["AssertionError: expected 1 to be 2 // Object.is equality"]}]' '"numFailedTestSuites": 0'
for nm in "vale due" "somma > vale due"; do
  check "1.9.4 review: nome «$nm», il letterale passato e «vale due (somma)» rosso -> verde (mai rosso_asserzione)" '[ "$(cpu "$CP" "$T/vb-lit.json" classify tests/a.test.ts "$nm" "expected 1 to be 2")" = verde ]' || cpu "$CP" "$T/vb-lit.json" classify tests/a.test.ts "$nm" "expected 1 to be 2"
done
vtrep "$T/vb-una.json" "[$(vcase 'somma' 'vale due (somma)' failed 'AssertionError: expected 1 to be 2')]"
check "1.9.4 review: una sola variante «vale due (somma)» (nessuna matrice) -> rosso_raccolta, non la si reclama" '[ "$(cpu "$CP" "$T/vb-una.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = rosso_raccolta ]' || cpu "$CP" "$T/vb-una.json" classify tests/a.test.ts "vale due" "expected 1 to be 2"
sed 's/^    var = NT.matrice(.*  # 1.9.4 (review): MATRICE$/    var = True/' "$CP" > "$T/cp-matr.sh"
check "controprova 1.9.4 review: senza la guardia MATRICE il test letterale «vale due (somma)» rosso diventa rosso_asserzione (rosso)" '! cmp -s "$CP" "$T/cp-matr.sh" && [ "$(cpu "$T/cp-matr.sh" "$T/vb-lit.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = rosso_asserzione ]'
# 1.9.4 (review 2): a name that claims the variants of a matrix says they are all red: in the shape of real vitest
# 1.6.1 reports (the leading empty ancestor), a variant passed = verde, skipped or todo = rosso_raccolta, never a proof
# on the red ones (OGNI-VARIANTE-ROSSA); the literal test in any state = no variant claimed (MATRICE)
vab() { printf '{"ancestorTitles": ["", "somma", "%s"], "fullName": " somma %s vale due (%s)", "title": "vale due (%s)", "status": "%s", "failureMessages": [%s]}' "$1" "$1" "$1" "$1" "$2" "$([ "$2" = failed ] && echo '"AssertionError: expected 1 to be 2 // Object.is equality"')"; }
vlit() { printf '{"ancestorTitles": ["", "somma"], "fullName": " somma vale due", "title": "vale due", "status": "%s", "failureMessages": []}' "$1"; }
vtrep "$T/vr-ab.json" "[$(vab a failed), $(vab b failed)]" '"numFailedTestSuites": 0'
check "1.9.4 review 2: matrice a/b, ogni variante rossa sul testo -> rosso_asserzione" '[ "$(cpu "$CP" "$T/vr-ab.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = rosso_asserzione ]' || cpu "$CP" "$T/vr-ab.json" classify tests/a.test.ts "vale due" "expected 1 to be 2"
vtrep "$T/vr-a8.json" "[$(vab a failed), $(vab b failed), $(vab c passed)]" '"numFailedTestSuites": 0'
check "1.9.4 review 2 (A8): la variante c passata accanto ad a e b rosse -> verde (mai rosso_asserzione)" '[ "$(cpu "$CP" "$T/vr-a8.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = verde ]' || cpu "$CP" "$T/vr-a8.json" classify tests/a.test.ts "vale due" "expected 1 to be 2"
for st in skipped todo; do
  vtrep "$T/vr-a8$st.json" "[$(vab a failed), $(vab b failed), $(vab c $st)]" '"numFailedTestSuites": 0'
  check "1.9.4 review 2 (A8): la variante c $st -> rosso_raccolta (non eseguita, mai rosso_asserzione)" '[ "$(cpu "$CP" "$T/vr-a8$st.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = rosso_raccolta ]' || cpu "$CP" "$T/vr-a8$st.json" classify tests/a.test.ts "vale due" "expected 1 to be 2"
done
for st in passed skipped todo; do
  vtrep "$T/vr-a1$st.json" "[$(vlit $st), $(vab a failed), $(vab b failed)]" '"numFailedTestSuites": 0'
  check "1.9.4 review 2 (A1): il letterale «vale due» $st accanto alla matrice a/b rossa -> mai rosso_asserzione" '[ "$(cpu "$CP" "$T/vr-a1$st.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" != rosso_asserzione ]' || cpu "$CP" "$T/vr-a1$st.json" classify tests/a.test.ts "vale due" "expected 1 to be 2"
done
# 1.9.4 (review 3, R2): a title that holds « > » («a > vale due», passed) is the literal test of «vale due» at the level of the
# string: no matrix, the literal is the named test, green (before: rosso_asserzione on the variants a and b)
vtrep "$T/vr-r2.json" "[$(vcase '|somma' 'a > vale due' passed), $(vab a failed), $(vab b failed)]" '"numFailedTestSuites": 0'
check "1.9.4 review 3 (R2): «a > vale due» passato accanto alle varianti a e b rosse -> verde (mai rosso_asserzione)" '[ "$(cpu "$CP" "$T/vr-r2.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = verde ]' || cpu "$CP" "$T/vr-r2.json" classify tests/a.test.ts "vale due" "expected 1 to be 2"
sed 's/ or NT\.letterale(tid, segs) or \\$/ or \\/' "$CP" > "$T/cp-vls.sh"
check "controprova 1.9.4 review 3: vitest_mio senza il letterale sulla stringa non vede «a > vale due» (rosso)" '! cmp -s "$CP" "$T/cp-vls.sh" && [ "$(cpu "$T/cp-vls.sh" "$T/vr-r2.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" != verde ]'
sed 's/^    if any(a.get("status") != "failed" for a in vt):  # OGNI-VARIANTE-ROSSA$/    if False:  # OGNI-VARIANTE-ROSSA/' "$CP" > "$T/cp-ovr.sh"
check "controprova 1.9.4 review 2: senza OGNI-VARIANTE-ROSSA la variante c passata diventa rosso_asserzione (rosso)" '! cmp -s "$CP" "$T/cp-ovr.sh" && [ "$(cpu "$T/cp-ovr.sh" "$T/vr-a8.json" classify tests/a.test.ts "vale due" "expected 1 to be 2")" = rosso_asserzione ]'
# 1.9.4 (C): a whole vitest file gives every case its segmenti and the record file_fallito (FILE-STESSO-FALLITO): an
# error of the file itself, never a red case alone (a red case already makes the run failed in the JSON of vitest)
vtrep "$T/vc-caso.json" "[$(vcase 'somma' 'vale uno' failed 'AssertionError: x'), $(vcase '' 'altro' passed)]" '"numFailedTestSuites": 0'
check "1.9.4 C: un caso rosso (success false, status failed, numFailedTestSuites 0 come vitest 1.6.1, nessun messaggio del file) -> file_fallito False, segmenti" '[ "$(cpu "$CP" "$T/vc-caso.json" intero tests/a.test.ts)" = "rosso casi_completo=True file_fallito=False somma vale uno=somma|vale uno altro=altro" ]' || cpu "$CP" "$T/vc-caso.json" intero tests/a.test.ts
vtrep "$T/vc-after.json" "[$(vcase 'somma' 'vale uno' passed)]" '"numFailedTestSuites": 1' failed 'Error: afterAll hook failed'
check "1.9.4 C: messaggio di afterAll con ogni caso passato -> file_fallito True" '[ "$(cpu "$CP" "$T/vc-after.json" intero tests/a.test.ts)" = "rosso_raccolta casi_completo=True file_fallito=True somma vale uno=somma|vale uno" ]' || cpu "$CP" "$T/vc-after.json" intero tests/a.test.ts
vtrep "$T/vc-rt.json" "[$(vcase 'somma' 'vale uno' passed)]" '"numRuntimeErrorTestSuites": 1'
check "1.9.4 C: numRuntimeErrorTestSuites 1 -> file_fallito True" '[ "$(cpu "$CP" "$T/vc-rt.json" intero tests/a.test.ts | cut -d" " -f1-3)" = "rosso_raccolta casi_completo=True file_fallito=True" ]' || cpu "$CP" "$T/vc-rt.json" intero tests/a.test.ts
vtrep "$T/vc-unh.json" "[$(vcase 'somma' 'vale uno' passed)]" '"success": false'
check "1.9.4 C: ogni caso passato e success false (Unhandled Errors di vitest) -> file_fallito True" '[ "$(cpu "$CP" "$T/vc-unh.json" intero tests/a.test.ts | cut -d" " -f1-3)" = "rosso_raccolta casi_completo=True file_fallito=True" ]' || cpu "$CP" "$T/vc-unh.json" intero tests/a.test.ts
# 1.9.4 (review): an afterAll error next to a red case: vitest 1.6.1 leaves the message of the file empty and counts
# the file in numFailedTestSuites (1; 0 when only a case is red)
vtrep "$T/vc-afterred.json" "[$(vcase 'm' 'foo' passed), $(vcase 'm' 'victim' failed 'AssertionError: x')]" '"numFailedTestSuites": 1'
check "1.9.4 review: errore di afterAll accanto a un caso rosso (numFailedTestSuites 1, messaggio vuoto) -> file_fallito True" '[ "$(cpu "$CP" "$T/vc-afterred.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=True ]' || cpu "$CP" "$T/vc-afterred.json" intero tests/a.test.ts
sed 's/ or suite_fallite(rep, fr)//' "$CP" > "$T/cp-nfts.sh"
check "controprova 1.9.4 review: file_fallito senza numFailedTestSuites -> l errore di afterAll accanto al rosso torna file_fallito False (rosso)" '! cmp -s "$CP" "$T/cp-nfts.sh" && [ "$(cpu "$T/cp-nfts.sh" "$T/vc-afterred.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=False ]'
# 1.9.4 (review 2): vitest 4 counts in numFailedTestSuites the file and every describe around a red case (a real run of
# vitest 4.1: one red case in describe m = 2, four red cases in describes p > web and p > node = 4): no error of the file
vtrep "$T/vc-v4.json" "[$(vcase 'm' 'foo' passed), $(vcase 'm' 'victim' failed 'AssertionError: x')]" '"numFailedTestSuites": 2'
check "1.9.4 review 2: vitest 4, un caso rosso nel describe m (numFailedTestSuites 2 = file + m) -> file_fallito False" '[ "$(cpu "$CP" "$T/vc-v4.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=False ]' || cpu "$CP" "$T/vc-v4.json" intero tests/a.test.ts
vtrep "$T/vc-v4m.json" "[$(vcase 'p|web' 'a (web)' failed 'AssertionError: x'), $(vcase 'p|web' 'b (web)' failed 'AssertionError: x'), $(vcase 'p|node' 'a (node)' failed 'AssertionError: x'), $(vcase 'p|node' 'b (node)' failed 'AssertionError: x')]" '"numFailedTestSuites": 4'
check "1.9.4 review 2: vitest 4, matrice p > web / p > node tutta rossa (numFailedTestSuites 4) -> file_fallito False" '[ "$(cpu "$CP" "$T/vc-v4m.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=False ]' || cpu "$CP" "$T/vc-v4m.json" intero tests/a.test.ts
vtrep "$T/vc-v4h.json" "[$(vcase 'm' 'foo' failed 'AssertionError: x'), $(vcase 'h' 'bar' passed)]" '"numFailedTestSuites": 3'
check "1.9.4 review 2: vitest 4, una suite fallita in piu (un hook del describe h, senza casi rossi) -> file_fallito True" '[ "$(cpu "$CP" "$T/vc-v4h.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=True ]' || cpu "$CP" "$T/vc-v4h.json" intero tests/a.test.ts
sed 's/^    return n != len(pre)  # SUITE-FALLITE$/    return True  # SUITE-FALLITE/' "$CP" > "$T/cp-sfal.sh"
check "controprova 1.9.4 review 2: senza il confronto SUITE-FALLITE un caso rosso di vitest 4 da file_fallito True (rosso)" '! cmp -s "$CP" "$T/cp-sfal.sh" && [ "$(cpu "$T/cp-sfal.sh" "$T/vc-v4.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=True ]'
sed 's/^    file_fallito = .*  # FILE-STESSO-FALLITO$/    file_fallito = fallito  # FILE-STESSO-FALLITO/' "$CP" > "$T/cp-ffall.sh"
check "controprova 1.9.4 C: file_fallito = fallito -> il caso rosso da file_fallito True (rosso)" 'grep -q "^    file_fallito = fallito  # FILE-STESSO-FALLITO$" "$T/cp-ffall.sh" && [ "$(cpu "$T/cp-ffall.sh" "$T/vc-caso.json" intero tests/a.test.ts | cut -d" " -f3)" = file_fallito=True ]'

echo "counterproof.test.sh: $((n - fail))/$n ok"
[ $fail -eq 0 ]

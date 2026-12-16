#!/usr/bin/env bash
# finalize.test.sh — finalize.sh on a synthetic repository (configured with the nuxt-fastapi example) with the REAL
# evidence of gates.sh (WSL, test-fast.sh,
# node, npm and the venv python FAKE as in gates.test.sh; temporary HOME, no contact with the WSL copy):
# all gates PASS at the current key -> IMPLEMENTED; old key -> NEEDS_VERIFICATION; review that declares
# PASS without evidence files -> never IMPLEMENTED; gate FAIL, full level without lint, counterproofs (JSON of
# counterproof.sh and review table), nothing to sign, CRLF preserved. Mutation counterproof run
# here: without the key comparison the «chiave vecchia» case becomes IMPLEMENTED. harness-pt09: verdict = AND
# (review APPROVED + gate FAIL or counterproof not red -> FAIL; + gate BLOCKED -> NEEDS_VERIFICATION) and merge
# requirement -> test ID -> results (--copertura): an ID without result -> requirement «non coperto».
#   bash script/fic/finalize.test.sh
#   FZ=/path/variant.sh bash script/fic/finalize.test.sh   # the suite on a variant
set -uo pipefail
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)   # plugin root
FZ=${FZ:-$HERE/finalize.sh}
pass=0 fail=0
W=$(mktemp -d) || exit 2
trap 'rm -rf "$W"' EXIT
# the mutants written in $W include the resolver next to themselves ($W/lib) and find the plugin from MAAT_ROOT;
# 1.4.0: also the message catalog and its two readers (lib/messages.tsv, lib/maat-msg.sh, maat_msg.py)
mkdir -p "$W/lib" && cp "$HERE/lib/maat-paths.sh" "$HERE/lib/maat-msg.sh" "$HERE/lib/messages.tsv" "$W/lib/" &&
  cp "$HERE/maat_msg.py" "$W/"; export MAAT_ROOT=$ROOT
export HOME="$W/home"; mkdir -p "$HOME"
ok() { pass=$((pass + 1)); }
ko() { fail=$((fail + 1)); echo "FAIL [$1]"; [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/    /'; }
chk() { if eval "$2"; then ok; else ko "$1" "${3:-}"; fi; }

# --- synthetic repository (as in gates.test.sh) ---
R="$W/repo"; A="$R/modules/app/apps/admin"; API="$R/modules/api"; FB="$W/bin"
# test-fast.sh belongs to the harness (pk04b-1): the fake lives in a COPY of the plugin, given as FIC_GATES_HARNESS
HP="$W/plugin"; cp -r "$ROOT" "$HP" && find "$HP" -name __pycache__ -type d -prune -exec rm -rf {} +
mkdir -p "$A/utils" "$API/app/services" "$API/tests" "$FB" "$R/.claude"
cp "$ROOT/examples/nuxt-fastapi.maat.json" "$R/.claude/maat.json"
printf 'export const somma = (a: number) => a\n' > "$A/utils/goals.ts"
printf "import { somma } from './goals'\nit('x', () => expect(somma(1)).toBe(1))\n" > "$A/utils/goals.test.ts"
printf '{"name":"app"}\n' > "$R/modules/app/package.json"
printf 'def f():\n    return 1\n' > "$API/app/services/goals.py"
printf 'def test_f():\n    assert True\n' > "$API/tests/test_goals.py"
cat > "$HP/scripts/test-fast.sh" <<'EOF'
#!/usr/bin/env bash
case ${FAKE_VF:-pass} in
  pass) echo " ✓ utils/goals.test.ts (2 tests) 3ms"; echo " Tests  2 passed (2)"; echo "vitest-fast: esito=PASS luogo=copia"; exit 0 ;;
  fail) echo " FAIL  utils/goals.test.ts > somma > x"; echo " Tests  1 failed | 1 passed (2)"; echo "vitest-fast: esito=FAIL luogo=copia"; exit 1 ;;
esac
EOF
(cd "$R" && git init -q . && git config user.email t@t && git config user.name t && git config core.autocrlf false &&
  git add -A && git commit -qm init)
cat > "$FB/wsl" <<EOF
#!/usr/bin/env bash
c=\${1//\/mnt\//\/}
PATH="$FB:\$PATH" bash -c "\$c"
EOF
printf '#!/usr/bin/env bash\necho v18.19.0\n' > "$FB/node"
printf '#!/usr/bin/env bash\n[ "${FAKE_NPM:-}" = fail ] && { echo "build rotto"; exit 1; }\necho "build ok"\n' > "$FB/npm"
cat > "$FB/venv-python" <<'EOF'
#!/usr/bin/env bash
[ "$1" = --version ] && { echo "Python 3.12.1"; exit 0; }
[ "$1 $2" = "-m pip" ] && { echo "fastapi==0.110.0"; exit 0; }
if [ "$1 $2" = "-m pytest" ]; then
  for a in "$@"; do case $a in --junitxml=*) j=${a#--junitxml=} ;; esac; done
  printf '<?xml version="1.0"?><testsuites><testsuite name="pytest" tests="1" failures="0" errors="0" skipped="0"><testcase classname="tests.test_goals" name="test_f"/></testsuite></testsuites>\n' > "$j"
  echo "1 passed"; exit 0
fi
exit 9
EOF
chmod +x "$FB"/* "$HP/scripts/test-fast.sh"
export FIC_GATES_ROOT="$R" FIC_GATES_HARNESS="$HP" FIC_GATES_WSL="$FB/wsl" FIC_GATES_VENV_PY="$FB/venv-python"
export FIC_GATES="$ROOT/scripts/gates.sh"
F_STD=(modules/api/app/services/goals.py modules/app/apps/admin/utils/goals.ts)

# --- spec and run dir ---
WF="$W/wf"; SP="$WF/spec-x.md"; RUN="$WF/spec-x.run"
mkdir -p "$RUN"; printf '%s\n' "${F_STD[@]}" > "$RUN/touched.txt"
spec() { # $1 Review status, $2 Feature status, $3 outcome of the counterproof row in the table
  printf '%s\n' "# X" "## Contesto" "Contesto." "## Requisiti funzionali" "1. Fare A." \
    "## Piano di implementazione" "Plan status: APPROVED" "Test level: std" "Superfici a rischio: nessuna" \
    "### Passi" "1. Modificare \`utils/goals.ts\`." \
    "## Review implementazione" "Review status: $1" "Feature status: $2" "Verification: VERIFIED" \
    "Reviewed snapshot:  base aaaaaaaaaaaa ·  tree bbbbbbbbbbbb · fingerprint cccccccccccc · 2 paths " \
    "Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1" "" \
    "| Gate | Req. | Command / check | Result | Evidence |" \
    "| backend tests (touched) | yes | pytest tests/test_goals.py | PASS | 1/1 |" \
    "| plan: counterproof on goals.ts | yes | mutazione di somma | ${3:-PASS} | observed this session |" > "$SP"
}
out="" rc=0
fin() { out=$(bash "$FZ" "$@" "$RUN" 2>&1); rc=$?; }
fstat() { tr -d '\r' < "$SP" | sed -n 's/^Feature status: //p'; }
gates() { bash "$FIC_GATES" --run-dir "$RUN" std "${F_STD[@]}" >/dev/null 2>&1; }

# --- 1. all gates PASS at the current key => IMPLEMENTED confirmed ---
gates; spec APPROVED IMPLEMENTED
fin --level std
chk "gate PASS alla chiave attuale: uscita 0" '[ $rc -eq 0 ]' "$out"
chk "  Feature status resta IMPLEMENTED, firmato" '[ "$(fstat)" = IMPLEMENTED ] && grep -q "^Finalize: IMPLEMENTED — " "$SP"' "$(cat "$SP")"
chk "  riga finale" 'printf "%s\n" "$out" | tail -1 | grep -q "^finalize: esito=IMPLEMENTED"'
SFP=$(printf '%s' "base aaaaaaaaaaaa · tree bbbbbbbbbbbb · fingerprint cccccccccccc · 2 paths" | sha256sum | cut -c1-12)
chk "  la riga Finalize porta l'impronta del Reviewed snapshot (spazi compressi, come snap_fp di cycle-state)" 'grep -q "^Finalize: IMPLEMENTED — snapshot $SFP — " "$SP"' "$(grep "^Finalize" "$SP")"
fin
chk "livello letto dal piano (Test level: std) senza --level" '[ $rc -eq 0 ] && [ "$(grep -c "^Finalize:" "$SP")" = 1 ]' "$out"

# --- 2. old key (a new file in the tree after the gates) => NEEDS_VERIFICATION ---
spec APPROVED IMPLEMENTED
printf 'nuovo\n' > "$R/nota.md"
fin --level std
chk "chiave vecchia: uscita 1, NEEDS_VERIFICATION" '[ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ]' "$out"
chk "  Verification PARTIAL col gate mancante" 'grep -q "^Verification: PARTIAL (finalize.sh: nessuna evidenza del driver alla chiave attuale.*chiavi vecchie" "$SP"' "$(cat "$SP")"
rm -f "$R/nota.md"

# --- 3. the review declares PASS but there is no evidence file => never IMPLEMENTED ---
RUN0=$RUN; RUN="$WF/spec-y.run"; SP="$WF/spec-y.md"; mkdir -p "$RUN"; cp "$RUN0/touched.txt" "$RUN/"
spec APPROVED IMPLEMENTED
fin --level std
chk "report senza file di evidenza: NEEDS_VERIFICATION" '[ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ]' "$out"
RUN=$RUN0; SP="$WF/spec-x.md"

# --- 4. gate FAIL at the current key ---
printf 'x\n' > "$R/altro.md"
FAKE_VF=fail gates; spec APPROVED IMPLEMENTED
fin --level std
# harness-pt09, verdict = AND: review APPROVED + gate FAIL => FAIL (the «APPROVED + any FAIL» row of the review)
chk "review APPROVED + tests-fe FAIL alla chiave attuale: FAIL (uscita 3)" '[ $rc -eq 3 ] && grep -q "^Finalize: FAIL — " "$SP" && printf "%s\n" "$out" | tail -1 | grep -q "^finalize: esito=FAIL"' "$out"
chk "  Review NEEDS_CHANGES, Feature PLANNED, Verification PARTIAL col gate" 'grep -qx "Review status: NEEDS_CHANGES" "$SP" && [ "$(fstat)" = PLANNED ] && grep -q "^Verification: PARTIAL (finalize.sh: tests-fe: FAIL" "$SP"' "$(cat "$SP")"
chk "  cycle-state manda a FIX (budget 1/3)" 'bash "$ROOT/scripts/cycle-state.sh" "$SP" 2>/dev/null | grep -q "^Next: FIX"' "$(bash "$ROOT/scripts/cycle-state.sh" "$SP" 2>&1)"
fin --level std
chk "  una seconda firma non tocca nulla (niente APPROVED da firmare): uscita 4" '[ $rc -eq 4 ]' "$out"
rm -f "$R/altro.md"

# --- 4b. review APPROVED + gate BLOCKED (venv missing) => NEEDS_VERIFICATION, not FAIL ---
printf 'y\n' > "$R/altro.md"
FIC_GATES_VENV_PY="$W/venv-assente.exe" gates; spec APPROVED IMPLEMENTED
out=$(FIC_GATES_VENV_PY="$W/venv-assente.exe" bash "$FZ" --level std "$RUN" 2>&1); rc=$?
chk "review APPROVED + tests-be BLOCKED: NEEDS_VERIFICATION (uscita 1)" '[ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ] && grep -qx "Review status: APPROVED" "$SP" && grep -q "^Verification: PARTIAL (finalize.sh: tests-be: BLOCKED" "$SP"' "$out"
rm -f "$R/altro.md"

# --- 5. full level: lint required, std evidence only => NEEDS_VERIFICATION ---
spec APPROVED IMPLEMENTED
fin --level full
chk "full senza evidenza al livello full: NEEDS_VERIFICATION" '[ $rc -eq 1 ] && grep -q "livello full" "$SP"' "$out"

# --- 6. counterproofs: counterproof.sh JSON (green, absent, red on assertion) ---
mkdir -p "$RUN/counterproof"; printf '[{"id":"CP-1"}]\n' > "$RUN/counterproof/mutations.json"
spec APPROVED IMPLEMENTED; fin --level std
chk "controprova senza risultato: NEEDS_VERIFICATION" '[ $rc -eq 1 ] && grep -q "controprova CP-1: risultato assente" "$SP"' "$out"
printf '{"id":"CP-1","esito":"verde","motivo":"la mutazione non e coperta"}\n' > "$RUN/counterproof/CP-1.json"
spec APPROVED IMPLEMENTED; fin --level std
chk "controprova verde (non rossa): FAIL anche con la review APPROVED" '[ $rc -eq 3 ] && [ "$(fstat)" = PLANNED ] && grep -q "controprova CP-1: verde" "$SP"' "$out"
printf '{"id":"CP-1","esito":"bloccato","motivo":"mirror"}\n' > "$RUN/counterproof/CP-1.json"
spec APPROVED IMPLEMENTED; fin --level std
chk "controprova bloccata: NEEDS_VERIFICATION, non FAIL" '[ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ] && grep -q "controprova CP-1: bloccato" "$SP"' "$out"
printf '{"id":"CP-1","esito":"rosso_asserzione","controprova":"PASS"}\n' > "$RUN/counterproof/CP-1.json"
spec APPROVED IMPLEMENTED NOT\ RUN; fin --level std
chk "controprova rossa su asserzione: IMPLEMENTED (il JSON vince sulla tabella)" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ]' "$out"

# --- 6b. merge requirement -> test ID -> results (harness-pt09) ---
printf '%s\n' '{"fase":"review","esito":"OK","motivo":"m","deviazioni":[],"bloccato_su":"nessuno","file":[],"gate_interni":[],"finding":[],' \
  '"copertura":[{"requisito":"R1 somma","test":["modules/api/tests/test_goals.py::test_f"]},' \
  '{"requisito":"R2 vista","test":["utils/goals.test.ts"]},' \
  '{"requisito":"R3 mancante","test":["tests/test_goals.py::test_f","tests/test_goals.py::test_inesistente"]},' \
  '{"requisito":"R4 mutazione","test":["CP-1"]},' \
  '{"requisito":"R5 per nome","test":["utils/goals.test.ts > somma > x"]},' \
  '{"requisito":"R6 nessuno","test":[]}]}' > "$W/review.result.json"
spec APPROVED IMPLEMENTED; sed -i 's/^Verification: VERIFIED$/Verification: VERIFIED (provvisorio: VERIFY del driver in parallelo)/' "$SP"
fin --level std --copertura "$W/review.result.json"
row() { tr -d '\r' < "$SP" | grep -F "| $1 |"; }
chk "unione: verdetto invariato dai requisiti non coperti (IMPLEMENTED, uscita 0)" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ]' "$out"
chk "  Verification provvisoria confermata da finalize" 'grep -q "^Verification: VERIFIED (finalize.sh: gate" "$SP"' "$(grep ^Verification "$SP")"
chk "  tabella sotto la riga Finalize" 'tr -d "\r" < "$SP" | grep -A1 "^Finalize: IMPLEMENTED" | tail -1 | grep -q "^Requirement evidence (finalize.sh: "' "$(cat "$SP")"
chk "  node id pytest con risultato nel JUnit -> PASS (tests-be)" 'row "R1 somma" | grep -q "test_f → PASS (tests-be) |$"' "$(row "R1 somma")"
chk "  file di test con la riga ✓ del wrapper -> PASS (tests-fe)" 'row "R2 vista" | grep -q "goals.test.ts → PASS (tests-fe) |$"' "$(row "R2 vista")"
chk "  un ID senza risultato -> requisito non coperto, anche se l altro ID ce l ha" 'row "R3 mancante" | grep -q "| non coperto (senza risultato: tests/test_goals.py::test_inesistente) |$"' "$(row "R3 mancante")"
chk "  id di controprova -> esito di counterproof/<id>.json" 'row "R4 mutazione" | grep -q "CP-1 → PASS (controprova rosso_asserzione) |$"' "$(row "R4 mutazione")"
chk "  test frontend per nome: il report non ha l esito per test -> non coperto" 'row "R5 per nome" | grep -q "| non coperto (senza risultato: utils/goals.test.ts > somma > x) |$"' "$(row "R5 per nome")"
chk "  requisito senza ID -> non coperto" 'row "R6 nessuno" | grep -q "non coperto (nessun ID di test)"' "$(row "R6 nessuno")"
chk "  riepilogo su stdout" 'printf "%s\n" "$out" | grep -q "Evidence composta — 6 requisiti, 3 non coperti"' "$out"
sed -i 's/^Review status: .*/Review status: APPROVED/; s/^Feature status: .*/Feature status: IMPLEMENTED/' "$SP"
fin --level std --copertura "$W/review.result.json"
chk "  una seconda firma sostituisce la tabella (una sola)" '[ "$(grep -c "^Requirement evidence (finalize.sh" "$SP")" = 1 ] && [ "$(grep -c "^| R1 somma |" "$SP")" = 1 ]' "$(cat "$SP")"
# 1.3.0: the English review heading and the English provisional marker that the review skill now writes
spec APPROVED IMPLEMENTED; sed -i 's/^## Review implementazione$/## Implementation review/; s/^Verification: VERIFIED$/Verification: VERIFIED (provisional: driver VERIFY in parallel)/' "$SP"
fin --level std --copertura "$W/review.result.json"
chk "«## Implementation review» con «(provisional: …)»: firmata IMPLEMENTED, Verification confermata da finalize" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ] && grep -q "^Finalize: IMPLEMENTED — " "$SP" && grep -q "^Verification: VERIFIED (finalize.sh: gate" "$SP"' "$(cat "$SP")"
# L2 (harness-pt11): an "assorbita" entry counts only if plan-check.sh l2 confirms it on the current code; this spec
# is in format 1, so l2 confirms nothing -> the entry is not enough (fail-closed); red on assertion, yes.
printf '[{"id":"CP-1","assorbita":true,"motivo":"L2"}]\n' > "$RUN/counterproof/mutations.json"
printf '{"id":"CP-1","esito":"assorbita","controprova":"ASSORBITA"}\n' > "$RUN/counterproof/CP-1.json"
spec APPROVED IMPLEMENTED; fin --level std
chk "controprova assorbita non confermata da l2: NEEDS_VERIFICATION" '[ $rc -eq 1 ] && grep -q "controprova CP-1: assorbita (L2) non valida" "$SP" && [ -f "$RUN/counterproof/l2.txt" ]' "$out"
printf '{"id":"CP-1","esito":"rosso_asserzione","controprova":"PASS"}\n' > "$RUN/counterproof/CP-1.json"
spec APPROVED IMPLEMENTED; fin --level std
chk "  assorbita ma comunque rossa su asserzione: IMPLEMENTED" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ]' "$out"
# new counterproof.sh outcomes (pk04b-2): rosso_generico (command runner) = PASS but WEAK proof, declared;
# non_eseguita (module without counterproof) = NOT RUN (declared): NEEDS_VERIFICATION, never FAIL
printf '[{"id":"CP-1"}]\n' > "$RUN/counterproof/mutations.json"
cp_generico() { printf '{"id":"CP-1","esito":"rosso_generico","controprova":"PASS","motivo":"il comando della controprova esce 1"}\n' > "$RUN/counterproof/CP-1.json"; }
cp_non_eseguita() { printf '{"id":"CP-1","esito":"non_eseguita","controprova":"NOT RUN","motivo":"NOT RUN (dichiarato): modulo be senza controprova"}\n' > "$RUN/counterproof/CP-1.json"; }
caso_generico() { # $1 script: IMPLEMENTED, weak proof in the Finalize line and on stdout, weak PASS in the table
  cp_generico; spec APPROVED IMPLEMENTED; out=$(bash "$1" --level std --copertura "$W/review.result.json" "$RUN" 2>&1); rc=$?
  [ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ] && grep -q "^Finalize: IMPLEMENTED — .*prove deboli: controprova CP-1: rosso_generico, prova debole" "$SP" &&
    printf '%s\n' "$out" | grep -q "^prova debole: controprova CP-1: rosso_generico" &&
    row "R4 mutazione" | grep -q "CP-1 → PASS (controprova rosso_generico, prova debole) |$"
}
caso_non_eseguita() { # $1 script: NEEDS_VERIFICATION with the reason NOT RUN (dichiarato), never FAIL
  cp_non_eseguita; spec APPROVED IMPLEMENTED; out=$(bash "$1" --level std "$RUN" 2>&1); rc=$?
  [ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ] && grep -q "^Verification: PARTIAL (finalize.sh: controprova CP-1: NOT RUN (dichiarato): modulo be senza controprova" "$SP"
}
chk "controprova rosso_generico: IMPLEMENTED, dichiarata prova debole (dettaglio, stdout, tabella)" 'caso_generico "$FZ"' "$out $(grep "^Finalize" "$SP") $(row "R4 mutazione")"
chk "controprova non_eseguita: NOT RUN (dichiarato) -> NEEDS_VERIFICATION, non FAIL" 'caso_non_eseguita "$FZ"' "$out $(grep "^Verification" "$SP")"
# mutation counterproofs: rosso_generico counted as FAIL; non_eseguita counted as FAIL
for mu in 'rosso_generico|s/^CP_DEBOLE = "rosso_generico"$/CP_DEBOLE = "nessuno"/; s/^CP_FAIL = (\(.*\)"verde")$/CP_FAIL = (\1"verde", "rosso_generico")/' \
          'non_eseguita|s/^CP_NON_ESEGUITA = "non_eseguita"$/CP_NON_ESEGUITA = "nessuno"/; s/^CP_FAIL = (\(.*\)"verde")$/CP_FAIL = (\1"verde", "non_eseguita")/'; do
  M="$W/mut-${mu%%|*}.sh"; sed "${mu#*|}" "$FZ" > "$M"
  if cmp -s "$FZ" "$M"; then ko "controprova (${mu%%|*} come FAIL): la mutazione non si applica"; continue; fi
  if [ "${mu%%|*}" = rosso_generico ]; then caso_generico "$M"; else caso_non_eseguita "$M"; fi; r=$?
  if [ $r -ne 0 ]; then ok   # expected red
  else ko "controprova: con ${mu%%|*} contato come FAIL il caso resta verde (il test non discrimina)" "$out"; fi
done
rm -rf "$RUN/counterproof"
spec APPROVED IMPLEMENTED; fin --level std --copertura "$W/review.result.json"
chk "  controprova senza risultato (niente counterproof/) -> non coperto" 'row "R4 mutazione" | grep -q "non coperto (senza risultato: CP-1)"' "$(row "R4 mutazione")"
spec APPROVED IMPLEMENTED "NOT RUN"; fin --level std
chk "senza JSON: riga di controprova della tabella non PASS => NEEDS_VERIFICATION" '[ $rc -eq 1 ] && grep -q "controprova (tabella della review) plan: counterproof on goals.ts: NOT RUN" "$SP"' "$out"
spec APPROVED IMPLEMENTED "FAIL"; fin --level std
chk "senza JSON: riga di controprova della tabella FAIL => FAIL" '[ $rc -eq 3 ] && [ "$(fstat)" = PLANNED ]' "$out"

# --- 6c. report by FORMAT, not by gate name (pk04b-1): the pytest module is called «api», junit report ---
RUNX=$RUN SPX=$SP
RUN="$WF/spec-api.run"; SP="$WF/spec-api.md"; mkdir -p "$RUN"; cp "$RUNX/touched.txt" "$RUN/"
sed 's/"nome": "be"/"nome": "api"/' "$R/.claude/maat.json" > "$W/api.maat.json"
export MAAT_CONFIG="$W/api.maat.json"
gates; spec APPROVED IMPLEMENTED; fin --level std --copertura "$W/review.result.json"
chk "report per formato: modulo «api» (junit) -> la tabella dal JUnit di tests-api.json" 'ls "$RUN"/evidence/*/tests-api.json >/dev/null 2>&1 && [ $rc -eq 0 ] && row "R1 somma" | grep -q "test_f → PASS (tests-api) |$"' "$out $(row "R1 somma")"
M="$W/mut-nome.sh"
sed 's/ for n, rep, rad in mods if rep == "junit"\]/ for n, rep, rad in mods if "tests-" + n == "tests-be"]/' "$FZ" > "$M"
if cmp -s "$FZ" "$M"; then ko "controprova (formato dal nome del gate): la mutazione non si applica"; else
  spec APPROVED IMPLEMENTED; out=$(bash "$M" --level std --copertura "$W/review.result.json" "$RUN" 2>&1)
  if row "R1 somma" | grep -q "| non coperto (senza risultato: modules/api/tests/test_goals.py::test_f) |$"; then ok   # expected red
  else ko "controprova: col formato scelto dal nome del gate la tabella ha ancora il risultato (il test non discrimina)" "$(row "R1 somma")"; fi
fi
unset MAAT_CONFIG; RUN=$RUNX SP=$SPX

# --- 6d. 1.4.0, English (MAAT_LINGUA=en): the detail of the Verification:/Finalize: lines and the Evidence table
#     follow the language, prefixes and separators do not; «not covered» is counted like «non coperto»; the English
#     Finalize: line is read back by plan-check.sh closed (the criterion of the chain in basis) and by cycle-state.sh.
#     Counterproof: the reader of «non coperto» only in Italian -> the English count is 0 (red). ---
RUNX=$RUN SPX=$SP
RUN="$WF/spec-en.run"; SP="$WF/spec-en.md"; mkdir -p "$RUN"; cp "$RUNX/touched.txt" "$RUN/"
MAAT_LINGUA=en gates
fin_en() { # $1 script: en signature with the merge, provisional Verification confirmed
  spec APPROVED IMPLEMENTED; sed -i 's/^Verification: VERIFIED$/Verification: VERIFIED (provisional: VERIFY of the driver in parallel)/' "$SP"
  out=$(MAAT_LINGUA=en bash "$1" --level std --copertura "$W/review.result.json" "$RUN" 2>&1); rc=$?
}
fin_en "$FZ"
chk "en: IMPLEMENTED, Verification e Finalize col dettaglio inglese e i prefissi di sempre" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ] && grep -q "^Verification: VERIFIED (finalize.sh: gates tests-.* at the current key (evidence/" "$SP" && grep -q "^Finalize: IMPLEMENTED — snapshot $SFP — gates .*counterproofs red on assertion · [0-9T:Z-]*$" "$SP" && printf "%s\n" "$out" | tail -1 | grep -q "^finalize: esito=IMPLEMENTED — confirmed: gates "' "$out $(grep -E "^(Verification|Finalize)" "$SP")"
chk "en: tabella Evidence in inglese, «not covered» contato" 'row "R6 nessuno" | grep -q "| not covered (no test ID) |$" && row "R3 mancante" | grep -q "| not covered (no result: tests/test_goals.py::test_inesistente) |$" && grep -q "^Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/" "$SP" && printf "%s\n" "$out" | grep -q "^finalize: Evidence composed — 6 requirements, 4 not covered$"' "$out $(grep -A8 "^Requirement evidence" "$SP")"
chk "en: niente italiano del catalogo nella spec" '! grep -qE "non coperto|alla chiave attuale|controprove rosse|requisito → ID|Evidence composta" "$SP"' "$(grep -A8 "^Finalize" "$SP")"
# 1.9.3 (S4): closed also checks the code; this fixture has no repository and a symbolic snapshot, so the code is UNKNOWN:
# the English Finalize: line is accepted when the answer is about the code (past every check of the Finalize: line)
chk "en: plan-check.sh closed rilegge la riga Finalize inglese (accettata: la risposta riguarda il codice), in en e in it" '{ MAAT_LINGUA=en bash "$ROOT/scripts/plan-check.sh" closed "$SP" 2>&1 || :; } | grep -q "^Ring: OPEN — code of the ring UNKNOWN" && { MAAT_LINGUA=it bash "$ROOT/scripts/plan-check.sh" closed "$SP" 2>&1 || :; } | grep -q "^Anello: APERTO — codice dell.anello UNKNOWN"' "$(MAAT_LINGUA=en bash "$ROOT/scripts/plan-check.sh" closed "$SP" 2>&1)"
nx() { MAAT_LINGUA=$1 bash "$ROOT/scripts/cycle-state.sh" "$SP" 2>/dev/null | tr -d '\r' | sed -n 's/^Next: \([A-Z-]*\).*/\1/p'; }
chk "en: cycle-state.sh legge la riga Finalize inglese: stessa parola di Next in it e in en" '[ -n "$(nx it)" ] && [ "$(nx it)" = "$(nx en)" ]' "it=$(nx it) en=$(nx en)"
M="$W/mut-uncov.sh"
sed 's/^UNCOVERED = ("non coperto", "not covered")$/UNCOVERED = ("non coperto",)/' "$FZ" > "$M"
if cmp -s "$FZ" "$M"; then ko "controprova (lettore di «non coperto» solo italiano): la mutazione non si applica"; else
  fin_en "$M"
  if printf '%s\n' "$out" | grep -q "Evidence composed — 6 requirements, 4 not covered"; then
    ko "controprova: col lettore solo italiano il conteggio inglese resta 4 (il test non discrimina)" "$out"
  else ok; fi   # expected red: «not covered» no longer counted
fi
gates; spec APPROVED IMPLEMENTED; sed -i 's/^Verification: VERIFIED$/Verification: VERIFIED (provvisorio: VERIFY del driver in parallelo)/' "$SP"
fin --level std --copertura "$W/review.result.json"
chk "it, stesso run dir: il testo di sempre («non coperto», 4 non coperti, CP-1 senza risultato qui)" '[ $rc -eq 0 ] && printf "%s\n" "$out" | grep -q "Evidence composta — 6 requisiti, 4 non coperti" && row "R6 nessuno" | grep -q "non coperto (nessun ID di test)"' "$out"
RUN=$RUNX SP=$SPX

# --- 6e. 1.9.0 (K8, S4): the build at closing (default on) is required at std like the other gates; with the key false
#     the exclusion of 1.8. Each case in a run dir of its own (the shared tree is not changed). ---
RUNK=$RUN SPK=$SP
. "$ROOT/scripts/python.sh" || { echo "interprete Python non trovato" >&2; exit 2; }
k8run() { RUN="$WF/spec-k8$1.run"; SP="$WF/spec-k8$1.md"; rm -rf "$RUN"; mkdir -p "$RUN"; printf '%s\n' "${@:2}" > "$RUN/touched.txt"; }
k8gates() { mapfile -t tf < "$RUN/touched.txt"; bash "$FIC_GATES" --run-dir "$RUN" std "${tf[@]}" >/dev/null 2>&1; }
k8ev() { ls -dt "$RUN"/evidence/*/ 2>/dev/null | head -1 | sed 's|/$||'; }
caso_k8_senza_build() { # [finalize]: std evidence without build.json -> NEEDS_VERIFICATION, no longer IMPLEMENTED
  k8run a "${F_STD[@]}"; k8gates; [ -f "$(k8ev)/build.json" ] || return 2; rm -f "$(k8ev)/build.json"
  spec APPROVED IMPLEMENTED; out=$(bash "${1:-$FZ}" --level std "$RUN" 2>&1); rc=$?
  [ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ] && grep -q "^Verification: PARTIAL (finalize.sh: build: evidenza assente" "$SP"; }
chk "K8 std, evidenza senza build.json: NEEDS_VERIFICATION (non più IMPLEMENTED)" 'caso_k8_senza_build' "$out"$'\n'"$(grep ^Verification "$SP")"
k8run b "${F_STD[@]}"; FAKE_NPM=fail k8gates; spec APPROVED IMPLEMENTED; fin --level std
chk "K8 std, build.json FAIL: FAIL (uscita 3)" '[ $rc -eq 3 ] && grep -q "^Finalize: FAIL — " "$SP" && grep -q "^Verification: PARTIAL (finalize.sh: build: FAIL" "$SP"' "$out"$'\n'"$(grep ^Verification "$SP")"
k8run c "${F_STD[@]}"; k8gates; spec APPROVED IMPLEMENTED; fin --level std
chk "K8 std, build.json PASS: IMPLEMENTED" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ] && [ "$("$FIC_PY" -c "import json,sys; print(json.load(open(sys.argv[1], encoding=\"utf-8\"))[\"esito\"])" "$(k8ev)/build.json")" = PASS ]' "$out"
"$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8")); c["harness"] = ">=1.9"; c["ciclo"] = {"build_chiusura": False}
json.dump(c, open(sys.argv[2], "w", encoding="utf-8"))' "$R/.claude/maat.json" "$W/k8-falso.json"
k8run d "${F_STD[@]}"; MAAT_CONFIG=$W/k8-falso.json k8gates; spec APPROVED IMPLEMENTED
out=$(MAAT_CONFIG=$W/k8-falso.json bash "$FZ" --level std "$RUN" 2>&1); rc=$?
chk "K8 chiave false: nessun build.json e IMPLEMENTED come 1.8" '[ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ] && [ ! -f "$(k8ev)/build.json" ]' "$out"
k8run e modules/app/packages/ui/Button.vue; k8gates; rm -f "$(k8ev)/build.json"; spec APPROVED IMPLEMENTED; fin --level std
chk "K8 file di un pacchetto condiviso (radice_pacchetti): build.json richiesto" '[ $rc -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ] && grep -q "^Verification: PARTIAL (finalize.sh: build: evidenza assente" "$SP"' "$out"$'\n'"$(grep ^Verification "$SP")"
k8run f; k8gates; spec APPROVED IMPLEMENTED; fin --level std
chk "K8 touched.txt vuoto: il build di ogni modulo che lo dichiara è eseguito (PASS, non SKIPPED) e richiesto" '[ $rc -eq 0 ] && [ "$("$FIC_PY" -c "import json,sys; print(json.load(open(sys.argv[1], encoding=\"utf-8\"))[\"esito\"])" "$(k8ev)/build.json")" = PASS ]' "$out"
rm -f "$(k8ev)/build.json"; spec APPROVED IMPLEMENTED; fin --level std
chk "  senza build.json: NEEDS_VERIFICATION" '[ $rc -eq 1 ] && grep -q "^Verification: PARTIAL (finalize.sh: build: evidenza assente" "$SP"' "$out"
MK="$W/mut-build.sh"
sed '/# BUILD-RICHIESTO-190$/s/|| \[ "\$build_req" = 1 \]; }/|| false; }/' "$FZ" > "$MK"
if cmp -s "$FZ" "$MK"; then ko "K8 controprova: la mutazione dell esclusione del build non si applica"; else
  caso_k8_senza_build "$MK"
  if [ $rc -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ]; then ok   # expected red: the «senza build.json» test would fail
  else ko "K8 controprova: con l esclusione del build rimessa il caso senza build.json non diventa IMPLEMENTED" "$out"; fi
fi
RUN=$RUNK SP=$SPK

# --- 6f. 1.9.3 (S7): APPROVED + NEEDS_VERIFICATION promoted in the same phase. The spec lives in the repository (an
#     ignored folder: the tree check and driver.py codice need it there), plan in format 2, evidence at the current key,
#     a red counterproof, the review's result.json. Every condition alone refuses (exit 4, spec identical byte for byte).
W7="$R/wf7"; mkdir -p "$W7"; printf '*\n' > "$W7/.gitignore"
S7="$W7/spec-p.md" R7="$W7/spec-p.run"; PCS="$ROOT/scripts/plan-check.sh" RSS="$ROOT/scripts/review-surface.sh"
plan7() { # $1 extra line of the test plan, $2 1 = format 1, $3 the risk surfaces
  printf '%s\n' "# P" "## Contesto" "Contesto." "## Requisiti funzionali" "1. RF1 — somma." "## Piano di implementazione" \
    "$([ "${2:-}" = 1 ] || echo "Plan format: 2")" "Plan status: APPROVED" "Test level: std" "Superfici a rischio: ${3:-nessuna}" \
    "### File toccati" "- \`modules/api/app/services/goals.py\`" "- \`modules/app/apps/admin/utils/goals.ts\`" \
    "### Passi" "#### Blocco B1 — x" "scrive: \`modules/api/app/services/goals.py\`" "dopo: nessuno" "" \
    "| id | file | modifica | test |" "|---|---|---|---|" "| P1 | \`modules/api/app/services/goals.py\` | x | T1 |" \
    "### Tracciabilità requisiti" "| Req | Passi del piano | Verifica |" "|---|---|---|" "| RF1 | P1 | T1 |" \
    "### Piano di test" "| ID | requisito | file | asserzione | mutazione |" "|---|---|---|---|---|" \
    "| T1 | RF1 | \`modules/api/tests/test_goals.py::test_f\` | rosso se: \`assert 1 == 2\` | — |" ${1:+"$1"} \
    "### Changelog revisione piano" "- giro 1: ok"
}
rev7() { # $1 extra row of the evidence table, $2 Excluded — the review section as it is written with --no-dev
  local cur sn; cur=$(bash "$PCS" basis "$S7" | sed -n 's/^Basis: //p')
  sn="base $(git -C "$R" rev-parse HEAD) · tree $(cd "$R" && bash "$RSS" tree)"
  printf '%s\n' "## Review implementazione" "Review status: APPROVED" "Feature status: NEEDS_VERIFICATION" "Verification: NOT RUN (--no-dev)" \
    "Reviewed snapshot: $sn" "Reviewed contract: $(printf '%s' "$cur" | grep -o 'spec [0-9a-f]\{12\} · plan [0-9a-f]\{12\}')" \
    "Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1" "" \
    "| Gate | Req. | Command / check | Result | Evidence |" "|---|---|---|---|---|" \
    "| backend tests (tests-be) | yes | pytest | NOT RUN (--no-dev) | — |" \
    "| frontend tests | yes | tests-fe | VERIFY (driver, in parallelo) | — |" \
    "| plan: counterproof CP-1 | yes | mutazione di f | NOT RUN (--no-dev) | — |" ${1:+"$1"} "" \
    "<details><summary>Manifest</summary>" "" "Scope:" "${F_STD[@]}" "" "Excluded:" "${2:-}" "" "</details>" >> "$S7"
}
finding7() { printf '{"fase":"review","esito":"OK","motivo":"m","deviazioni":[],"bloccato_su":"nessuno","file":[],"gate_interni":[],"finding":[%s],"copertura":[{"requisito":"RF1","test":["CP-1"]}]}\n' "${1:-}" > "$W/r7.json"; }
build7() { # $1 extra test-plan line, $2 extra evidence row, $3 Excluded, $4 format 1, $5 surfaces — then the gates
  rm -rf "$R7"; mkdir -p "$R7/counterproof"; printf '%s\n' "${F_STD[@]}" > "$R7/touched.txt"
  plan7 "${1:-}" "${4:-}" "${5:-}" > "$S7"
  local cur; cur=$(bash "$PCS" basis "$S7" | sed -n 's/^Basis: //p'); sed -i "s/^Superfici a rischio: .*/&\nApproved basis: $cur/" "$S7"
  rev7 "${2:-}" "${3:-}"
  printf '[{"id":"CP-1"}]\n' > "$R7/counterproof/mutations.json"
  printf '{"id":"CP-1","esito":"rosso_asserzione","controprova":"PASS"}\n' > "$R7/counterproof/CP-1.json"
  bash "$FIC_GATES" --run-dir "$R7" std "${F_STD[@]}" >/dev/null 2>&1; finding7; cp "$S7" "$W/s7-prima"
}
fin7() { out=$(bash "${1:-$FZ}" --level std ${COP7---copertura "$W/r7.json"} "$R7" 2>&1); rc=$?; }
f7() { tr -d '\r' < "$S7" | sed -n 's/^Feature status: //p'; }
no7() { # $1 description, $2 regex of the reason, [$3 script]
  fin7 "${3:-}"
  if [ $rc -eq 4 ] && cmp -s "$S7" "$W/s7-prima" && printf '%s\n' "$out" | grep -Eq "^promozione: no — $2"; then ok
  else ko "$1: atteso exit 4, spec identica, «promozione: no — /$2/» (rc=$rc)" "$out"; fi
}
SN7=""
build7; SN7=$(tr -d '\r' < "$S7" | sed -n 's/^Reviewed snapshot: //p'); sed -i 's/$/\r/' "$S7"; cp "$S7" "$W/s7-prima"
fin7
chk "S7: APPROVED + NEEDS_VERIFICATION, righe dei gate del driver, evidenze PASS, controprova rossa → IMPLEMENTED nella stessa fase (exit 0)" '[ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ] && printf "%s\n" "$out" | tail -1 | grep -q "^finalize: esito=IMPLEMENTED — promozione da NEEDS_VERIFICATION nella stessa fase: gate "' "$out"
chk "  Verification VERIFIED (finalize.sh: …), Finalize: IMPLEMENTED sullo snapshot, la riga Promozione: subito sotto" 'tr -d "\r" < "$S7" | grep -q "^Verification: VERIFIED (finalize.sh: gate" && tr -d "\r" < "$S7" | grep -A1 "^Finalize: IMPLEMENTED — snapshot $(printf "%s" "$SN7" | sha256sum | cut -c1-12) — " | tail -1 | grep -q "^Promozione: finalize.sh — da NEEDS_VERIFICATION (NOT RUN (--no-dev)) · "' "$(cat "$S7")"
chk "  spec CRLF: ogni riga resta CRLF" '[ "$(grep -c $'"'"'\r$'"'"' "$S7")" = "$(wc -l < "$S7")" ]'
chk "  la tabella delle evidenze del revisore resta com e" 'grep -q "^| backend tests (tests-be) | yes | pytest | NOT RUN (--no-dev) | — |" "$S7"'
# each condition alone
build7 "" "" "modules/x_altro.txt"; printf 'altro flusso\n' > "$R/modules/x_altro.txt"; bash "$FIC_GATES" --run-dir "$R7" std "${F_STD[@]}" >/dev/null 2>&1
no7 "S7 1.3: un file cambiato dopo la review (escluso: il codice resta FRESH, evidenze fresche) → nessuna promozione" "tree del Reviewed snapshot diverso"
M7="$W/mut-s7-tree.sh"; sed 's/^\( *\)if not rt or rt != now:  # PROMO-TREE$/\1if False:/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova 1.3: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ]; then ok; else ko "S7 controprova: senza il controllo del tree il caso non promuove (il test non discrimina)" "$out"; fi; fi
rm -f "$R/modules/x_altro.txt"
build7; sed -i 's/^| P1 | `modules\/api\/app\/services\/goals.py` | x | T1 |$/| P1 | `modules\/api\/app\/services\/goals.py` | y | T1 |/' "$S7"; cp "$S7" "$W/s7-prima"
no7 "S7 1.2: il piano cambiato dopo la review → nessuna promozione" "contratto della review diverso"
build7 "" "| obligation: permessi | yes | tests-be, controllo a mano | NOT RUN | — |"
no7 "S7 1.4: una riga obligation: NOT RUN (anche col nome di un gate) → nessuna promozione" "riga delle evidenze che il driver non sa verificare: obligation: permessi \(classe obbligo\)"
M7="$W/mut-s7-righe.sh"; sed 's/^\( *\)aperte = .*# PROMO-RIGHE$/\1aperte = []/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova 1.4: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ]; then ok; else ko "S7 controprova: senza la classificazione delle righe il caso obligation: non promuove" "$out"; fi; fi
build7 "" "| e2e goals | yes | playwright e2e-6-goals.spec.ts | NOT RUN (--no-dev) | — |"
no7 "S7 1.4: una riga e2e → nessuna promozione" "riga delle evidenze .*\(classe altro\)"
build7 "" "| controllo a mano della pagina | yes | guardare | NOT RUN | — |"
no7 "S7 1.4: una riga non classificabile → nessuna promozione" "riga delle evidenze .*\(classe altro\)"
build7; EV7=$(ls -dt "$R7"/evidence/*/ | head -1); "$FIC_PY" -c 'import json, sys
p = sys.argv[1]; d = json.load(open(p, encoding="utf-8")); d["esito"] = "BLOCKED"; json.dump(d, open(p, "w", encoding="utf-8"))' "$(cygpath -m "${EV7}tests-be.json" 2>/dev/null || printf '%s' "${EV7}tests-be.json")"
no7 "S7 1.5: un gate BLOCKED nelle evidenze → nessuna promozione" "evidenze mancanti: "
build7; printf '{"id":"CP-1","esito":"verde","motivo":"non coperta"}\n' > "$R7/counterproof/CP-1.json"
no7 "S7 1.5: una controprova verde → nessuna promozione e nessun FAIL scritto (spec intatta)" "evidenze mancanti: controprova CP-1: verde"
build7 "" "" "" 1
no7 "S7 1.1: piano in formato 1 → nessuna promozione" "piano non in formato 2"
build7 "" "" "" "" permessi
no7 "S7 1.1: contratto con Obbligo: → nessuna promozione" "il contratto ha un obbligo \(Obbligo: permessi"
build7 "- [dev: T3] riga nel DB dopo il salvataggio rosso se: la riga manca" "| dev: dev:T3 | yes | psql … tests-be … | NOT RUN (--no-dev) | — |"
no7 "S7 1.1: piano con [dev: T3] e la riga dev: dev:T3 che nomina tests-be → nessuna promozione (senza --no-dev)" "il piano ha voci DEV \(dev:T3\)"
pyf() { sed '1,/^#__PYTHON__$/d' "$1" | PYTHONDONTWRITEBYTECODE=1 MAAT_MSG_PY="$(cygpath -m "$HERE/maat_msg.py" 2>/dev/null || printf '%s' "$HERE/maat_msg.py")" "$FIC_PY" - "${@:2}" | tr -d '\r'; }
S7W=$(cygpath -m "$S7" 2>/dev/null || printf '%s' "$S7")
chk "S7 6.a (test unitario): la riga dev: dev:T3 | … tests-be … e' della classe dev:dev:T3, non driver" '[ "$(pyf "$FZ" classifica "$S7W" 1 tests-be tests-fe | grep "dev: dev:T3" | cut -f1)" = dev:dev:T3 ]' "$(pyf "$FZ" classifica "$S7W" 1 tests-be tests-fe)"
M7="$W/mut-s7-6a.sh"; sed 's/^\( *\)if g.lower().startswith("dev:"):  # 6.a.*$/\1if False:/' "$FZ" > "$M7"
chk "S7 controprova 6.a: senza la precedenza dev: la stessa riga diventa driver" '! cmp -s "$FZ" "$M7" && [ "$(pyf "$M7" classifica "$S7W" 1 tests-be tests-fe | grep "dev: dev:T3" | cut -f1)" = driver ]'
no7 "  senza la sola 6.a il caso resta exit 4 grazie alla condizione «dev vuoto» di 1.1" "il piano ha voci DEV" "$M7"
M7B="$W/mut-s7-dev.sh"; sed 's/^\( *\)if rd("dev.rc").strip() != "0" or dev:  # PROMO-DEV$/\1if False:/' "$FZ" > "$M7B"
no7 "  senza la sola condizione «dev vuoto» il caso resta exit 4 grazie alla 6.a" "riga delle evidenze .*\(classe dev:dev:T3\)" "$M7B"
sed 's/^\( *\)if g.lower().startswith("dev:"):  # 6.a.*$/\1if False:/' "$M7B" > "$M7"
if cmp -s "$M7B" "$M7"; then ko "S7 controprova 1.1+6.a: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]; then ok; else ko "S7 controprova: senza «dev vuoto» e senza la 6.a il caso [dev: T3] non promuove (il test non discrimina)" "$out"; fi; fi
build7 "" "| obligation: permessi | yes | tests-be | NOT RUN | — |"
chk "S7 6.b (test unitario): una riga obligation: col nome di un gate → classe obbligo" '[ "$(pyf "$FZ" classifica "$S7W" 1 tests-be tests-fe | grep "obligation: permessi" | cut -f1)" = obbligo ]'
M7="$W/mut-s7-6b.sh"; sed 's/^\( *\)if g.lower().startswith(("obligation:", "obbligo:")):  # 6.b$/\1if False:/' "$FZ" > "$M7"
chk "S7 controprova 6.b: senza la 6.b la riga obligation: diventa driver" '! cmp -s "$FZ" "$M7" && [ "$(pyf "$M7" classifica "$S7W" 1 tests-be tests-fe | grep "obligation: permessi" | cut -f1)" = driver ]'
# 1.6: tree equal, NEW-SURFACE (a file outside the manifest, changed from the recorded base BEFORE the snapshot)
printf 'nuovo fuori\n' > "$R/modules/fuori_manifesto.txt"; build7
no7 "S7 1.6: tree uguale ma NEW-SURFACE → driver.py codice STALE, nessuna promozione" "codice STALE"
out6=$(cd "$W7" && "$FIC_PY" "$(cygpath -m "$ROOT/scripts/driver.py" 2>/dev/null || echo "$ROOT/scripts/driver.py")" codice spec-p.md 2>&1)
chk "  driver.py codice dice NEW-SURFACE" 'printf "%s
" "$out6" | grep -q "NEW-SURFACE	modules/fuori_manifesto.txt"' "$out6"
M7="$W/mut-s7-codice.sh"; sed 's/^\( *\)co = rd("codice").split("\\n")  # 1.6, PROMO-CODICE$/\1co = ["Code: FRESH"]/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova 1.6: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]; then ok; else ko "S7 controprova: senza la 1.6 il caso NEW-SURFACE non promuove (il test non discrimina)" "$out"; fi; fi
rm -f "$R/modules/fuori_manifesto.txt"
build7; printf 'import sys\nsys.exit(1)\n' > "$W/drv-rotto.py"
FIC_DRIVER_PY="$(cygpath -m "$W/drv-rotto.py" 2>/dev/null || printf '%s' "$W/drv-rotto.py")" no7 "S7 1.6: driver che esce 1 → nessuna promozione" "codice non verificabile"
# 1.7: findings of the review
build7; finding7 '{"severita":"major","file":"a.py","riga":1,"testo":"manca il caso vuoto"}'
no7 "S7 1.7: result.json con un finding major → nessuna promozione" "rilievo bloccante della review \(major: manca il caso vuoto\)"
M7="$W/mut-s7-finding.sh"; sed 's/^\( *\)obj = load(cop) if cop else None  # 1.7, PROMO-FINDING$/\1return ""/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova 1.7: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ]; then ok; else ko "S7 controprova: senza la 1.7 il caso major non promuove (il test non discrimina)" "$out"; fi; fi
build7; finding7 '{"severita":"minor","file":"a.py","riga":1,"testo":"un nome"},{"severita":"nit","file":"a.py","riga":2,"testo":"spazio"}'
fin7; chk "S7 1.7: solo minor e nit → promozione (exit 0)" '[ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]' "$out"
build7; COP7= no7 "S7 1.7: senza --copertura → nessuna promozione" "result.json della review assente"
# 1.9.3 (review): the promotion is fail-closed. A promuovibile that crashes (a mutated copy raising an exception at its
# start) prints nothing: no promotion, exit 4, spec identical. Counterproof: the old rule «promote when the reason is
# empty» in place of the positive token → the same crash promotes (red).
build7; M7C="$W/mut-s7-crash.sh"
sed "s/^\( *\)\"\"\"'' if APPROVED + NEEDS_VERIFICATION can be promoted.*/\1raise RuntimeError(\"guasto simulato\")/" "$FZ" > "$M7C"
if cmp -s "$FZ" "$M7C"; then ko "S7 promuovibile che si rompe: la mutazione non si applica"; else
  no7 "S7: promuovibile che solleva un'eccezione (nessuna stampa) → nessuna promozione" "la verifica della promozione non ha risposto \(exit 1: .*RuntimeError: guasto simulato\)" "$M7C"; fi
M7="$W/mut-s7-vuoto.sh"; sed 's/^\( *\)if \[ \$prc -ne 0 \] || \[ "\$(printf .%s\\n. "\$pout" | tail -n 1)" != PROMUOVIBILE \]; then   # PROMO-TOKEN$/\1if [ -n "$pout" ]; then/' "$M7C" > "$M7"
if cmp -s "$M7C" "$M7"; then ko "S7 controprova del token: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]; then ok; else ko "S7 controprova: con «motivo vuoto = promuovi» il guasto deve promuovere (il test non discrimina)" "$out"; fi; fi
# 1.9.3 (review): rule 1.4 with nothing to classify. No evidence-table header recognised (table removed, or a header
# with fewer columns) → no promotion. Counterproof: without the header and rows checks (PROMO-VUOTA covers a missing header too, since round 2) the same spec promotes (red).
build7; sed -i '/^| Gate | Req\. | Command \/ check | Result | Evidence |$/d' "$S7"; cp "$S7" "$W/s7-prima"
no7 "S7 1.4: tabella delle evidenze senza intestazione → nessuna promozione" "tabella delle evidenze della review assente o non riconosciuta"
M7="$W/mut-s7-tabella.sh"; sed -e 's/^\( *\)if not testa_evidenze(spec):  # PROMO-TABELLA .*$/\1if False:/' -e 's/^\( *\)if not righe_evidenze(spec):  # PROMO-VUOTA .*$/\1if False:/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova tabella: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]; then ok; else ko "S7 controprova: senza il controllo dell'intestazione la spec senza tabella non promuove (il test non discrimina)" "$out"; fi; fi
build7; sed -i 's/^| Gate | Req\. | Command \/ check | Result | Evidence |$/| Gate | Req. | Command \/ check | Result |/' "$S7"; cp "$S7" "$W/s7-prima"
no7 "S7 1.4: intestazione delle evidenze con meno colonne → nessuna promozione" "tabella delle evidenze della review assente o non riconosciuta"
# 1.9.3 (review, round 2): rule 1.4 fail-closed. A recognised header with zero rows, or another table of the review with a
# Req. column that is not the evidence table → no promotion (and never DEV_PENDING). Counterproofs: each check off → red.
build7; sed -i '/^| backend tests (tests-be) |/d; /^| frontend tests |/d; /^| plan: counterproof CP-1 |/d' "$S7"; cp "$S7" "$W/s7-prima"
no7 "S7 1.4: intestazione delle evidenze senza righe → nessuna promozione" "tabella delle evidenze della review senza righe"
M7="$W/mut-s7-vuota.sh"; sed 's/^\( *\)if not righe_evidenze(spec):  # PROMO-VUOTA .*$/\1if False:/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova tabella vuota: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]; then ok; else ko "S7 controprova: senza il controllo delle righe la tabella vuota non promuove (il test non discrimina)" "$out"; fi; fi
ALTRA=$'| Controllo | Req. | Esito |\n|---|---|---|\n| permessi a mano | yes | NOT RUN |\n'
altra7() { A="$ALTRA" awk '/^<details><summary>Manifest/ { printf "%s", ENVIRON["A"] } { print }' "$S7" > "$S7.n" && mv "$S7.n" "$S7"; cp "$S7" "$W/s7-prima"; }
build7; altra7
no7 "S7 1.4: un'altra tabella con la colonna Req. (non riconosciuta) → nessuna promozione" "una tabella della review con la colonna Req\. non e' la tabella delle evidenze \(\| Controllo \| Req\. \| Esito \|\)"
M7="$W/mut-s7-altra.sh"; sed 's/^\( *\)if ig:  # PROMO-ALTRA .*$/\1if False:/' "$FZ" > "$M7"
if cmp -s "$FZ" "$M7"; then ko "S7 controprova altra tabella: la mutazione non si applica"; else
  fin7 "$M7"; if [ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ]; then ok; else ko "S7 controprova: senza il controllo dell'altra tabella la spec non promuove (il test non discrimina)" "$out"; fi; fi

# --- 6g. 1.9.3 (S8): --no-dev, APPROVED + NEEDS_VERIFICATION whose only open rows are the driver's gates and one row
#     «dev: <token>» NOT RUN for each DEV item of the plan → DEV_PENDING (exit 5); every missing condition leaves the
#     NV of the review as today (exit 4, spec identical byte for byte). Same fixture as 6f.
DL="- [dev: RF1] la riga e' nel DB dopo il salvataggio rosso se: la riga manca"
DR="| dev: dev:RF1 | yes | psql select … tests-be … | NOT RUN (--no-dev) | — |"
fin8() { out=$(bash "${1:-$FZ}" --level std --no-dev ${COP7---copertura "$W/r7.json"} "$R7" 2>&1); rc=$?; }
no8() { # $1 description, [$2 script], [$3 regex of the «DEV_PENDING: no — » reason]
  fin8 "${2:-}"
  if [ $rc -eq 4 ] && cmp -s "$S7" "$W/s7-prima" && { [ -z "${3:-}" ] || printf '%s\n' "$out" | grep -Eq "^DEV_PENDING: no — $3"; }; then ok
  else ko "$1: atteso exit 4, spec identica${3:+, «DEV_PENDING: no — /$3/»} (rc=$rc)" "$out"; fi
}
si8() { # $1 description, [$2 script]: the counterproof is red — the mutant signs DEV_PENDING
  fin8 "${2:-}"; if [ $rc -eq 5 ] && [ "$(f7)" = DEV_PENDING ]; then ok; else ko "$1 (rc=$rc)" "$out"; fi
}
mut8() { # $1 file of the mutant, $2 sed expression: the mutant, or a red line if the mutation does not apply
  sed "$2" "$FZ" > "$1"; if cmp -s "$FZ" "$1"; then ko "S8 controprova: la mutazione $2 non si applica"; return 1; fi
}
build7 "$DL" "$DR"; SN8=$(tr -d '\r' < "$S7" | sed -n 's/^Reviewed snapshot: //p'); sed -i 's/$/\r/' "$S7"; cp "$S7" "$W/s7-prima"
fin8
chk "S8: --no-dev, righe del driver (NOT RUN/VERIFY) e una riga dev: dev:RF1 NOT RUN per la voce [dev: RF1] → DEV_PENDING (exit 5)" '[ $rc -eq 5 ] && [ "$(f7)" = DEV_PENDING ] && printf "%s\n" "$out" | tail -1 | grep -q "^finalize: esito=DEV_PENDING — "' "$out"
chk "  Finalize: DEV_PENDING — snapshot <fp> — <dettaglio> · dev: dev:RF1 · <UTC>" 'tr -d "\r" < "$S7" | grep -Eq "^Finalize: DEV_PENDING — snapshot $(printf "%s" "$SN8" | sha256sum | cut -c1-12) — gate .* · dev: dev:RF1 · [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z$"' "$(cat "$S7")"
chk "  Verification: PARTIAL (finalize.sh: <dettaglio> — DEV pendente: dev:RF1), CRLF conservati" 'tr -d "\r" < "$S7" | grep -q "^Verification: PARTIAL (finalize.sh: gate .* — DEV pendente: dev:RF1)$" && [ "$(grep -c $'"'"'\r$'"'"' "$S7")" = "$(wc -l < "$S7")" ]' "$(cat "$S7")"
chk "  Review status resta APPROVED, la tabella delle evidenze del revisore resta com e" 'tr -d "\r" < "$S7" | grep -q "^Review status: APPROVED$" && grep -qF "$DR" "$S7"'
cp "$S7" "$W/s8-firmata"; fin8
chk "S8: una spec DEV_PENDING non si rifirma (exit 4, spec intatta): DEV_PENDING non e' IMPLEMENTED*" '[ $rc -eq 4 ] && cmp -s "$S7" "$W/s8-firmata"' "$out"
fin7
chk "S8: senza --no-dev la spec DEV_PENDING non diventa IMPLEMENTED (exit 4, spec intatta)" '[ $rc -eq 4 ] && cmp -s "$S7" "$W/s8-firmata"' "$out"
sed -i 's/^Feature status: DEV_PENDING/Feature status: IMPLEMENTED_DEV_PENDING/' "$S7"; fin7
chk "controprova di protocollo (S8): col nome IMPLEMENTED_DEV_PENDING finalize.sh la rifirmerebbe (per questo DEV_PENDING)" '[ $rc -ne 4 ] && grep -q "^Finalize: IMPLEMENTED — " "$S7"' "$out"
build7 "- [e2e-locator: e2e-6-goals.spec.ts] la pagina degli obiettivi" "| dev: e2e:e2e-6-goals.spec.ts | yes | playwright e2e-6-goals.spec.ts | NOT RUN (--no-dev) | — |"
fin8; chk "S8: voce [e2e-locator:] con la sua riga dev: e2e:<spec> NOT RUN → DEV_PENDING (exit 5)" '[ $rc -eq 5 ] && [ "$(f7)" = DEV_PENDING ] && tr -d "\r" < "$S7" | grep -q "· dev: e2e:e2e-6-goals.spec.ts · "' "$out"
build7 "$DL" "$DR"
no7 "S8: senza --no-dev il ramo DEV_PENDING non esiste (exit 4, nessuna promozione)" "il piano ha voci DEV \(dev:RF1\)"
chk "  e nessuna riga DEV_PENDING: no" '! printf "%s\n" "$out" | grep -q "^DEV_PENDING"' "$out"
build7; fin8
chk "S8 ordine: nessuna voce DEV, solo righe del driver, --no-dev → promozione S7 a IMPLEMENTED (exit 0), mai DEV_PENDING" '[ $rc -eq 0 ] && [ "$(f7)" = IMPLEMENTED ] && ! grep -q DEV_PENDING "$S7"' "$out"
# D1: the criteria of IMPLEMENTED
setev8() { # $1 esito of tests-be at the current key, [$2 motivo]
  local e; e=$(ls -dt "$R7"/evidence/*/ | head -1); "$FIC_PY" -c 'import json, sys
p = sys.argv[1]; d = json.load(open(p, encoding="utf-8")); d["esito"] = sys.argv[2]; d["motivo"] = sys.argv[3]
json.dump(d, open(p, "w", encoding="utf-8"))' "$(cygpath -m "${e}tests-be.json" 2>/dev/null || printf '%s' "${e}tests-be.json")" "$1" "${2:-}"
}
build7 "$DL" "$DR"; setev8 BLOCKED "venv assente"
no8 "S8 D1: un gate BLOCKED → NV resta (exit 4)" "" "evidenze mancanti: "
mut8 "$W/mut-s8-d1.sh" 's/^\( *\)if miss or nfail != "0":  # DEV-D1$/\1if False:/' && si8 "S8 controprova D1: senza D1 il caso «gate BLOCKED» diventa DEV_PENDING" "$W/mut-s8-d1.sh"
build7 "$DL" "$DR"; setev8 "NOT RUN" "modulo senza test"
no8 "S8 D1: un NOT RUN dichiarato (modulo senza test) → NV resta" "" "evidenze mancanti: "
build7 "$DL" "$DR"; setev8 FAIL "1 failed"
no8 "S8: un gate FAIL → exit 4 come oggi con NV (nessun FAIL scritto, spec intatta)"
build7 "$DL" "$DR"; rm -f "$R7/counterproof/CP-1.json"
no8 "S8 D1: una controprova senza risultato → NV resta" "" "evidenze mancanti: "
# D3: only the classes driver and dev:<token of the plan> with Result NOT RUN
build7 "$DL" "$DR"$'\n'"| obligation: permessi | yes | tests-be, controllo a mano | NOT RUN | — |"
no8 "S8 D3: una riga obligation: NOT RUN (anche col nome di un gate di REQ) + la voce DEV → NV resta" "" "riga delle evidenze che il driver non sa verificare: obligation: permessi \(classe obbligo\)"
mut8 "$W/mut-s8-d3.sh" 's/^\( *\)fuori = .*# DEV-D3$/\1fuori = []/' && si8 "S8 controprova D3: senza D3 il caso «obligation NOT RUN + voce DEV» diventa DEV_PENDING" "$W/mut-s8-d3.sh"
build7 "$DL" "| dev: | yes | psql select … | NOT RUN (--no-dev) | — |"
no8 "S8 D3: una riga DEV senza token → NV resta"
build7 "$DL" "| dev: dev:RF1 | yes | psql select … | FAIL | — |"
no8 "S8 D3: la riga dev:dev:RF1 con Result FAIL → NV resta"
build7 "" "$DR"
no8 "S8 D2: piano senza voci DEV, una riga dev: → NV resta" "" "il piano non ha voci DEV"
# D4: one to one
build7 "$DL"$'\n'"- [dev: T1] il valore in tabella rosso se: il valore manca" "$DR"
no8 "S8 D4: un token del piano (dev:T1) senza la sua riga → NV resta" "" "righe DEV diverse dalle voci del piano"
build7 "$DL" "$DR"$'\n'"| dev: dev:RF1 | yes | controllo a mano della pagina | NOT RUN | — |"
no8 "S8 D4: due righe con lo stesso token (una vera, una che copre un controllo non-DEV non eseguito) → NV resta" "" "righe DEV diverse dalle voci del piano"
mut8 "$W/mut-s8-d4.sh" 's/^\( *\)doppi = .*# DEV-D4$/\1doppi = []/' && si8 "S8 controprova D4: senza l'unicita' dei token il caso «due righe con lo stesso token» diventa DEV_PENDING" "$W/mut-s8-d4.sh"
# D0: the approval is not stale (contract, tree, reviewed surface FRESH), format 2
build7 "$DL" "$DR"; sed -i 's/^| P1 | `modules\/api\/app\/services\/goals.py` | x | T1 |$/| P1 | `modules\/api\/app\/services\/goals.py` | y | T1 |/' "$S7"; cp "$S7" "$W/s7-prima"
no8 "S8 D0: il piano cambiato dopo la review → NV resta" "" "contratto della review diverso"
mut8 "$W/mut-s8-d0.sh" 's/^\( *\)w = _d0_contratto(.*# DEV-D0$/\1w = ""/' && si8 "S8 controprova D0: senza D0 il caso «piano cambiato» diventa DEV_PENDING" "$W/mut-s8-d0.sh"
build7 "$DL" "$DR" "modules/x_altro.txt"; printf 'altro flusso\n' > "$R/modules/x_altro.txt"; bash "$FIC_GATES" --run-dir "$R7" std "${F_STD[@]}" >/dev/null 2>&1
no8 "S8 D0: un file cambiato dopo la review (tree) → NV resta" "" "tree del Reviewed snapshot diverso"
[ -f "$W/mut-s8-d0.sh" ] && si8 "S8 controprova D0: senza D0 il caso «file cambiato dopo la review» diventa DEV_PENDING" "$W/mut-s8-d0.sh"
rm -f "$R/modules/x_altro.txt"
printf 'nuovo fuori\n' > "$R/modules/fuori_manifesto.txt"; build7 "$DL" "$DR"
no8 "S8 D0 (S7 1.6): tree uguale ma NEW-SURFACE, solo righe dev: aperte → NV resta" "" "codice STALE"
mut8 "$W/mut-s8-codice.sh" 's/^\( *\)co = _pd(pd, "codice").split("\\n")  # DEV-CODICE$/\1co = ["Code: FRESH"]/' && si8 "S8 controprova D0: togliendo la 1.6 da D0 il caso NEW-SURFACE diventa DEV_PENDING" "$W/mut-s8-codice.sh"
rm -f "$R/modules/fuori_manifesto.txt"
build7 "$DL" "$DR" "" 1
no8 "S8 D0: piano in formato 1 → NV resta" "" "piano non in formato 2"
# D5
build7 "$DL" "$DR"; finding7 '{"severita":"major","file":"a.py","riga":1,"testo":"manca il caso vuoto"}'
no8 "S8 D5: un finding major nel result.json → NV resta" "" "rilievo bloccante della review \(major: manca il caso vuoto\)"
build7 "$DL" "$DR"; COP7= no8 "S8 D5: senza --copertura → NV resta" "" "result.json della review assente"
# 1.9.3 (merge of S8 with the review): evidence → S7 → DEV_PENDING → exit 4. A crashed S7 check is not a refusal to
# build on: with --no-dev and only the DEV item's row open, no DEV_PENDING (exit 4, spec identical). Counterproof: the
# branch opened by --no-dev alone → the same crash signs DEV_PENDING (red).
build7 "$DL" "$DR"; M8C="$W/mut-s8-crash.sh"
sed "s/^\( *\)\"\"\"'' if APPROVED + NEEDS_VERIFICATION can be promoted.*/\1raise RuntimeError(\"guasto simulato\")/" "$FZ" > "$M8C"
if cmp -s "$FZ" "$M8C"; then ko "S8 dopo S7 che si rompe: la mutazione non si applica"; else
  fin8 "$M8C"
  if [ $rc -eq 4 ] && cmp -s "$S7" "$W/s7-prima" && printf '%s\n' "$out" | grep -q "^promozione: no — la verifica della promozione non ha risposto (exit 1: " \
     && ! printf '%s\n' "$out" | grep -q '^DEV_PENDING'; then ok
  else ko "S8: S7 che si rompe con --no-dev → exit 4, spec intatta, nessun ramo DEV_PENDING (rc=$rc)" "$out"; fi
  sed 's/^\( *\)if \[ \$no_dev -eq 1 \] && \[ \$prc -eq 0 \] && .*; then$/\1if [ $no_dev -eq 1 ]; then/' "$M8C" > "$W/mut-s8-crash2.sh"
  if cmp -s "$M8C" "$W/mut-s8-crash2.sh"; then ko "S8 controprova dell'ordine: la mutazione non si applica"; else
    si8 "S8 controprova dell'ordine: aperto dal solo --no-dev, il ramo DEV_PENDING firma dopo un S7 rotto (il test non discrimina)" "$W/mut-s8-crash2.sh"; fi
fi
# DEV-RC: devpendente that prints OK and then exits non-zero is not a DEV_PENDING. Counterproof: without DEV-RC it is (red).
build7 "$DL" "$DR"
if mut8 "$W/mut-s8-rc.sh" 's/^\( *\)print("OK\\t" + tok if tok else .*$/&; sys.exit(3)/'; then
  no8 "S8 DEV-RC: devpendente che stampa OK ed esce 3 → NV resta" "$W/mut-s8-rc.sh" "la verifica di DEV_PENDING non ha risposto \(exit 3: -\)"
  sed 's/^\( *\)if \[ \$drc -ne 0 \]; then .*# DEV-RC$/\1:/' "$W/mut-s8-rc.sh" > "$W/mut-s8-rc2.sh"
  if cmp -s "$W/mut-s8-rc.sh" "$W/mut-s8-rc2.sh"; then ko "S8 controprova DEV-RC: la mutazione non si applica"; else
    si8 "S8 controprova DEV-RC: senza il controllo dell'exit il caso «OK poi exit 3» diventa DEV_PENDING" "$W/mut-s8-rc2.sh"; fi
fi
# 1.9.3 (review, round 2): an unrecognised table with a Req. column is outside D3 → never DEV_PENDING. Counterproof: off → red.
build7 "$DL" "$DR"; altra7
no8 "S8: un'altra tabella con la colonna Req. accanto alla riga dev: → NV resta" "" "una tabella della review con la colonna Req\. non e' la tabella delle evidenze"
mut8 "$W/mut-s8-altra.sh" 's/^\( *\)if ig:  # DEV-ALTRA .*$/\1if False:/' && si8 "S8 controprova: senza DEV-ALTRA l'altra tabella diventa DEV_PENDING" "$W/mut-s8-altra.sh"
rm -rf "$W7"

# --- 7. nothing to sign: spec untouched ---
spec NEEDS_CHANGES PLANNED; cp "$SP" "$W/prima"
fin --level std
chk "Review NEEDS_CHANGES: uscita 4, spec intatta" '[ $rc -eq 4 ] && cmp -s "$SP" "$W/prima"' "$out"
spec APPROVED NEEDS_VERIFICATION; cp "$SP" "$W/prima"; fin --level std
chk "NEEDS_VERIFICATION non viene promosso" '[ $rc -eq 4 ] && cmp -s "$SP" "$W/prima"' "$out"

# --- 8. CRLF preserved ---
spec APPROVED IMPLEMENTED; sed -i 's/$/\r/' "$SP"; printf 'nuovo\n' > "$R/nota.md"
fin --level std
chk "spec CRLF: ogni riga resta CRLF dopo la scrittura" '[ $rc -eq 1 ] && [ "$(grep -c $'"'"'\r$'"'"' "$SP")" = "$(wc -l < "$SP")" ]' "$(od -c "$SP" | tail -5)"
rm -f "$R/nota.md"

# --- 9. usage ---
spec APPROVED IMPLEMENTED; bash "$FZ" --level boh "$RUN" >/dev/null 2>&1; r=$?; chk "livello sconosciuto: uscita 2" '[ $r -eq 2 ]'
bash "$FZ" "$W/non-esiste.run" >/dev/null 2>&1; r=$?; chk "run dir assente: uscita 2" '[ $r -eq 2 ]'

# --- counterproof: without the key comparison, the «chiave vecchia» case becomes IMPLEMENTED ---
LINE='  if bash "$GATES" --verify "$d" >/dev/null 2>&1; then ev=$d; break; fi   # confronto della chiave'
chk "controprova: riga del confronto unica" '[ "$(grep -cxF -- "$LINE" "$FZ")" = 1 ]'
M="$W/mut-chiave.sh"
sed 's|^  if bash "\$GATES" --verify "\$d" >/dev/null 2>&1; then|  if true; then|' "$FZ" > "$M"
if cmp -s "$FZ" "$M"; then ko "controprova: la mutazione non si applica"; else
  # new run dir with only PASS evidence, then the tree changes: the same state as case 2
  RUN="$WF/spec-z.run"; SP="$WF/spec-z.md"; mkdir -p "$RUN"; cp "$RUN0/touched.txt" "$RUN/"; gates
  printf 'nuovo\n' > "$R/nota.md"
  spec APPROVED IMPLEMENTED; out=$(bash "$FZ" --level std "$RUN" 2>&1); r=$?
  chk "controprova: sull'originale lo stesso stato e' NEEDS_VERIFICATION" '[ $r -eq 1 ] && [ "$(fstat)" = NEEDS_VERIFICATION ]' "$out"
  spec APPROVED IMPLEMENTED; out=$(bash "$M" --level std "$RUN" 2>&1); r=$?
  if [ $r -eq 0 ] && [ "$(fstat)" = IMPLEMENTED ]; then ok   # expected red: the «chiave vecchia» test would fail
  else ko "controprova: sul mutante la chiave vecchia non diventa IMPLEMENTED (il test non discrimina)" "$out"; fi
  rm -f "$R/nota.md"
fi

echo "finalize.test.sh: $pass ok, $fail falliti"
[ $fail -eq 0 ]

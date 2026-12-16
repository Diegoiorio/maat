#!/usr/bin/env bash
# finalize.sh — signs the final state of a feature (harness-pt08): the review writes the verdict, the script
# confirms `Feature status: IMPLEMENTED` only with the evidence, otherwise it moves it to NEEDS_VERIFICATION.
#
#   bash script/fic/finalize.sh [--level min|std|full|legacy] [--copertura <result.json>] [--no-dev] <run-dir>
#
# <run-dir> = .claude/.ai-workflow/spec-<name>.run; the spec is <run-dir without .run>.md. run-phase.sh runs it
# after every review that exits 0 (outcome in log/<label>.finalize), with the level in force.
#
# IT ACTS only if the "## Review implementazione" (or "## Implementation review") section (outside the fences) has
# `Review status: APPROVED` and `Feature status: IMPLEMENTED`: it never promotes beyond the review verdict (obligations, e2e and snapshot are
# known only to the review). Otherwise it touches nothing (exit 4).
# 1.9.3 (S7): `Review status: APPROVED` + `Feature status: NEEDS_VERIFICATION` is a candidate for the PROMOTION in the
# same phase: IMPLEMENTED (exit 0, «Promozione: finalize.sh — da NEEDS_VERIFICATION (…)» under Finalize:) only with a
# format 2 plan without Obbligo: and without DEV items (plan-check.sh dev), the review's contract still the Basis:, the
# tree of the Reviewed snapshot = the current tree, every open row of the evidence table a gate of the driver
# (classifica_righe, shared with S8), the evidence below complete, the reviewed surface FRESH (driver.py codice) and no
# blocker/major finding in the --copertura result.json; otherwise «promozione: no — <reason>» and exit 4, spec untouched.
# 1.9.3 (S8): with --no-dev (run-phase.sh passes it only when the driver ran with --no-dev) a promotion refused because the
# plan HAS DEV items becomes DEV_PENDING (exit 5) only if ALL hold: D0 the conditions above but «no DEV item» (format 2,
# no Obbligo:, contract, tree, reviewed surface FRESH), D1 the evidence complete, D2 plan-check.sh dev not empty, D3 every
# open row of the evidence table of class driver or dev:<token of D2> with Result NOT RUN…, D4 exactly one row per
# token, D5 no blocker/major finding. It writes `Feature status: DEV_PENDING`, `Verification: PARTIAL (finalize.sh:
# <detail> — DEV pendente: <tokens>)` and `Finalize: DEV_PENDING — snapshot <x12> — <detail> · dev: <tokens> · <UTC>`.
# DEV_PENDING is NOT IMPLEMENTED: no name prefix IMPLEMENTED, never re-signed here (APPROVED + DEV_PENDING: exit 4).
# Otherwise «DEV_PENDING: no — <reason>» and exit 4, the review's NV untouched. Without --no-dev the branch does not exist.
# IT CONFIRMS IMPLEMENTED only if:
#   1. every REQUIRED gate — the gates.sh list, `maat_gate_richiesti <level> <files of touched.txt>` from
#      .claude/maat.json: tests-<module> for every module with a test command or with touched files, controlli-<module>
#      for every module with checks, lint if the level requires it, build (1.9.0, K8: required with the build at
#      closing on, ciclo.build_chiusura / FIC_BUILD_CHIUSURA; off = optional, as in 1.8) — has
#      evidence/<CURRENT key>/<gate>.json with esito PASS and the report next to it, or SKIPPED (nothing to
#      run, with the reason: satisfied as in the review). NOT RUN (declared: module without tests, skipped entries)
#      does not satisfy and is not an error: the signature is at most NEEDS_VERIFICATION, with the reason «nessun test nel
#      modulo X, controlli verdi» (or «controlli saltati: …»). The directory is the one whose argomenti.txt is
#      <level> + the files of touched.txt, and that `gates.sh --verify` declares FRESH; the "chiave" field of the JSON
#      must be the directory name;
#   2. every counterproof is red on assertion: if <run-dir>/counterproof/mutations.json exists, each of its ids has
#      <id>.json with esito rosso_asserzione (counterproof.sh, harness-pt05) — or rosso_generico (command runner:
#      red without report), which satisfies but is a WEAK proof, declared («prove deboli: …» in the detail and a
#      «prova debole: …» line on stdout); non_eseguita (module without counterproof) is NOT RUN (declared): like a
#      NOT RUN gate it does not satisfy and is not an error (at most NEEDS_VERIFICATION); otherwise every required row of the
#      review evidence table that names a counterproof has Result PASS. An entry with
#      "assorbita": true (L2, harness-pt11: new file, red at the base with a stub, green after) counts only if
#      `plan-check.sh l2` confirms it on the current code (lines in <run-dir>/counterproof/l2.txt: tests fingerprint
#      FRESH, stub = exported symbols, every symbol in an acceptance test) or if it is red on assertion anyway;
#      otherwise evidence is missing (NEEDS_VERIFICATION, not FAIL).
# VERDICT = AND (harness-pt09): a required gate FAIL (controlli-<module> included), or a counterproof that is not red (rosso_import, rosso_raccolta,
# rosso_diverso, verde; or a counterproof row of the table with Result FAIL), is FAIL even with the review
# APPROVED: it writes `Review status: NEEDS_CHANGES`, `Feature status: PLANNED`, `Verification: PARTIAL (finalize.sh:
# <what>)` (the «APPROVED + any FAIL» row of the review decision table; cycle-state.sh sends it to FIX).
# OTHERWISE, if evidence is missing (absent, BLOCKED, old key, counterproof blocked or without result) it writes
# `Feature status: NEEDS_VERIFICATION` and `Verification: PARTIAL (finalize.sh: <what is missing>)`. When confirming
# IMPLEMENTED, a provisional `Verification:` (review in parallel with VERIFY) becomes `VERIFIED (finalize.sh: …)`.
# In all cases it writes (or replaces) the line `Finalize: <IMPLEMENTED|NEEDS_VERIFICATION|FAIL> — snapshot <x12> —
# <detail> · <UTC time>` under `Feature status:`, where <x12> is the fingerprint (sha256, 12 digits, spaces squeezed) of the
# verified `Reviewed snapshot:`: cycle-state.sh (line 13f) gives DONE only if it matches the current snapshot.
# The spec line endings stay as they were (CRLF included).
# MERGE (harness-pt09, --copertura <log/<label>.result.json of the review>): the "copertura" field (requirement -> test
# IDs, written by the reviewer without results) is merged MECHANICALLY with the VERIFY results and becomes the
# "Requirement evidence (finalize.sh: …)" table under the Finalize: line (replaced at every signature). Results by
# FORMAT of the module report (field `report`), never by gate name: junit -> from the JUnit of tests-<module> in the
# FRESH directory (pytest node id -> classname/name); vitest -> from the wrapper report (test-fast.sh), which has no
# per-test outcome: FAIL from the "FAIL <id>" lines, PASS only for an ID that is a test file with the line "✓ <file>";
# nessuno -> no per-test result. The module root in front of an ID is removed; the table suffix
# is the gate label. Counterproofs from counterproof/<id>.json. An ID without result -> requirement «non
# coperto»: it is a table datum, it does not change the verdict (which stays the AND above). Without --copertura no
# table.
#
# Level: --level, otherwise the plan's Test level: line (plan-check.sh contract), otherwise legacy.
# Exit: 0 IMPLEMENTED confirmed · 1 NEEDS_VERIFICATION written · 3 FAIL written · 4 nothing to sign (spec
# untouched) · 5 DEV_PENDING written (1.9.3, S8: --no-dev only) · 2 usage.
# Stdout: one line for each missing item, then "finalize: esito=<IMPLEMENTED|NEEDS_VERIFICATION|FAIL|INVARIATO|DEV_PENDING> — <…>".
# LANGUAGE (1.4.0): the reasons, the detail of the Verification:/Finalize: lines and the Evidence table follow the
# language of the messages (catalog: English by default, Italian with "lingua": "it"; the quoted texts above are the
# Italian ones). Prefixes, separators and outcome words stay as they are; «non coperto» and «not covered» are both
# counted as a requirement not covered.
# Variables: FIC_GATES gates.sh to use for --verify (default: the one next to this script) · FIC_GATES_ROOT and the other
# gates.sh variables pass through the environment (FIC_GATES_ROOT is also the project of maat.json; MAAT_CONFIG replaces it) ·
# FIC_GATES_HARNESS plugin root (default MAAT_ROOT; scripts/plan-check.sh, scripts/python.sh,
# scripts/lib/maat-conf.sh).
# Tests: scripts/finalize.test.sh (next to this script).
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/maat-paths.sh" || exit 4   # MAAT_ROOT (plugin)
# Messages (1.4.0): the catalog next to this script. The language is resolved once and exported (gates.sh and
# plan-check.sh read the same one); the embedded Python imports maat_msg.py from MAAT_MSG_PY. The lines written in
# the spec keep their prefixes and separators here: only the detail ({det}) follows the language.
. "$HERE/lib/maat-msg.sh"; maat_msg_carica
maat_lingua -v MAAT_LINGUA; export MAAT_LINGUA
MAAT_MSG_PY=$(maat_cygm "$HERE/maat_msg.py" 2>/dev/null || printf '%s' "$HERE/maat_msg.py"); export MAAT_MSG_PY
HROOT=${FIC_GATES_HARNESS:-$MAAT_ROOT}
GATES=${FIC_GATES:-$HERE/gates.sh}
PC="$HROOT/scripts/plan-check.sh"
usage() { sed -n '2,/^set -uo/p' "$0" | sed '$d; s/^# \{0,1\}//' >&2; exit 2; }
win() { maat_cygm "$1" 2>/dev/null || printf '%s' "$1"; }

level="" cop="" no_dev=0
while [ $# -gt 0 ]; do
  case $1 in
    --level) [ $# -ge 2 ] || usage; level=$2; shift 2 ;;
    --copertura) [ $# -ge 2 ] || usage; cop=$2; shift 2 ;;
    --no-dev) no_dev=1; shift ;;   # 1.9.3 (S8): the DEV_PENDING branch, below
    -h|--help) usage ;;
    -*) echo "finalize: $(msg finalize.unknown_option opt="$1")" >&2; exit 2 ;;
    *) break ;;
  esac
done
[ $# -eq 1 ] || usage
run=${1%/}
[ -d "$run" ] || { echo "finalize: $(msg finalize.no_run_dir run="$run")" >&2; exit 2; }
SPEC="${run%.run}.md"
[ -f "$SPEC" ] || { echo "finalize: $(msg finalize.no_spec spec="$SPEC")" >&2; exit 2; }
. "$HROOT/scripts/python.sh" || { echo "finalize: $(msg finalize.no_python)" >&2; exit 2; }
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8 PYTHONDONTWRITEBYTECODE=1
py() { sed '1,/^#__PYTHON__$/d' "$0" | "$FIC_PY" - "$@"; }   # the code comes from a pipe: no temporary file
WSPEC=$(win "$SPEC")

# --- is there anything to sign? ---
st=$(py stato "$WSPEC" | tr -d '\r')
rs=${st%%|*} fs=${st#*|}
promo=0
case "$rs/$fs" in
  APPROVED*/IMPLEMENTED*) ;;
  APPROVED*/NEEDS_VERIFICATION*) promo=1 ;;   # 1.9.3 (S7): a candidate for the promotion (below), otherwise exit 4
  *) echo "finalize: esito=INVARIATO — $(msg finalize.nothing_to_sign rs="${rs}" fs="${fs}")"; exit 4 ;;
esac

# --- level in force and required gates ---
if [ -z "$level" ]; then
  level=$(bash "$PC" contract "$SPEC" 2>/dev/null | tr -d '\r' | sed -n 's/^Test level: \([a-z]*\).*/\1/p' | head -1)
  case $level in min|std|full) ;; *) level=legacy ;; esac
fi
case $level in min|std|full|legacy) ;; *) echo "finalize: $(msg finalize.unknown_level level="$level")" >&2; exit 2 ;; esac
FILES=()
[ -f "$run/touched.txt" ] && mapfile -t FILES < <(tr -d '\r' < "$run/touched.txt" | sed 's|^\./||' | grep -v '^$' | LC_ALL=C sort -u)

# --- required gates: the gates.sh list (maat_gate_richiesti, same level and files). 1.9.0 (K8, S4 point 3): with the
# build at closing on (maat-config.py opzione build_chiusura: 1, also when unreadable) the build rows are required like
# the others; off (0) -> build excluded, optional as in 1.8. For each gate its module; for each module the report
# format and the root (merge). ---
export PROJECT_ROOT=${FIC_GATES_ROOT:-$PROJECT_ROOT}   # the gates.sh project: <repo>/.claude/maat.json
REQ=() GM=() MODINFO=() conf_err=""
build_req=$( { [ -n "${FIC_PY:-}" ] && "$FIC_PY" "$HROOT/scripts/maat-config.py" opzione build_chiusura; } 2>/dev/null | tr -d '\r')
[ "$build_req" = 0 ] || build_req=1   # not readable: required (the safe side)
if . "$HROOT/scripts/lib/maat-conf.sh" 2>/dev/null && maat_conf_carica 2>/dev/null &&
   gl=$(maat_gate_richiesti "$level" ${FILES[@]+"${FILES[@]}"} 2>/dev/null | tr -d '\r'); then
  while IFS=$'\t' read -r g m t; do
    [ -n "$g" ] && { [ "$t" != build ] || [ "$build_req" = 1 ]; } || continue   # BUILD-RICHIESTO-190
    REQ+=("$g"); GM+=("$g=$m")
  done <<< "$gl"
  i=0
  while n=$(maat_conf "moduli.$i.nome" 2>/dev/null); do
    MODINFO+=("$n|$(maat_conf "moduli.$i.report" --default nessuno)|$(maat_conf "moduli.$i.radice")"); i=$((i + 1))
  done
else
  conf_err=$( { [ -n "${FIC_PY:-}" ] && "$FIC_PY" "$HROOT/scripts/maat-config.py" valida; } 2>&1 | tr -d '\r' | sed 's/^maat-config: //' | head -2 | tr '\n' ' ')
  conf_err=${conf_err:-$(msg finalize.reader_unusable)}
fi

# --- evidence at the current key: same arguments as gates.sh (level + touched.txt), then --verify ---
want=$(printf '%s\n' "$level" ${FILES[@]+"${FILES[@]}"})
ev="" stale=""
while IFS= read -r d; do
  [ -n "$d" ] && [ -f "$d/argomenti.txt" ] || continue
  [ "$(tr -d '\r' < "$d/argomenti.txt")" = "$want" ] || continue
  if bash "$GATES" --verify "$d" >/dev/null 2>&1; then ev=$d; break; fi   # confronto della chiave
  stale="$stale $(basename "$d" | cut -c1-12)"
done < <(ls -dt "$run"/evidence/*/ 2>/dev/null | sed 's|/$||')

# Verdict = AND (harness-pt09): every missing line is "F|…" (gate FAIL, counterproof not red: the code is
# wrong) or "N|…" (absent, BLOCKED, old key: evidence is missing). One F -> FAIL even with the review APPROVED.
miss=() nfail=0 weak=()
# "W|…" = counterproof rosso_generico: satisfies (PASS) but is a WEAK proof, declared in the detail and on stdout
add() { [ -n "$1" ] || return 0; case $1 in F\|*) nfail=$((nfail + 1)) ;; W\|*) weak+=("${1#W|}"); return 0 ;; esac; miss+=("${1#[FN]|}"); }
if [ -n "$conf_err" ]; then
  add "N|$(msg finalize.gates_unknown err="${conf_err% }")"
elif [ -z "$ev" ]; then
  add "N|$(msg finalize.no_evidence level="$level" stale="${stale:+ — $(msg finalize.old_keys stale="$stale")}")"
else
  while IFS= read -r m; do add "$m"; done < <(py gate "$(win "$ev")" ${GM[@]+"${GM[@]}"} | tr -d '\r')
fi
# L2 (harness-pt11): mutations marked "assorbita" (new files) count only if plan-check.sh l2 confirms them on the
# current code (tests fingerprint FRESH, stub = exported symbols, every symbol in an acceptance test).
l2f=""
if [ -f "$run/counterproof/mutations.json" ] && grep -q '"assorbita": *true' "$run/counterproof/mutations.json"; then
  l2f="$run/counterproof/l2.txt"
  bash "$PC" l2 "$SPEC" --run-dir "$run" 2>&1 | tr -d '\r' > "$l2f"
fi
while IFS= read -r m; do add "$m"; done < <(py controprove "$(win "$run")" "$WSPEC" "${l2f:+$(win "$l2f")}" | tr -d '\r')

# Merge requirement -> test ID -> results (harness-pt09): the section's Evidence table, after the signature.
unisci() {
  [ -n "$cop" ] || return 0
  if [ ! -f "$cop" ]; then echo "finalize: $(msg finalize.no_coverage cop="$cop")"; return 0; fi
  py unisci "$WSPEC" "$(win "$cop")" "$([ -n "$ev" ] && win "$ev")" "$(win "$run")" ${MODINFO[@]+"${MODINFO[@]}"} | tr -d '\r'
}

deboli=""
if [ ${#weak[@]} -gt 0 ]; then
  for w in "${weak[@]}"; do printf '%s\n' "$(msg finalize.weak_proof w="$w")"; done
  deboli=$(printf '%s; ' "${weak[@]}"); deboli=" ($(msg finalize.weak_proofs list="${deboli%; }"))"
fi
# 1.9.3 (S7): APPROVED + NEEDS_VERIFICATION is promoted to IMPLEMENTED in the same phase only if ALL hold (Python
# promuovibile): plan in format 2 without Obbligo: and without DEV items (plan-check.sh dev empty), the contract of the
# review unchanged, the tree of the Reviewed snapshot = the current tree, every open row of the evidence table a gate of
# the driver (classifica_righe), the evidence complete (miss empty, no F), the reviewed surface FRESH (driver.py codice:
# the function of row 13) and no blocker/major finding in the review's result.json (--copertura). Otherwise one line
# «promozione: no — <reason>» and exit 4 with the spec untouched, byte for byte. (S8's DEV_PENDING would come after.)
if [ $promo -eq 1 ]; then
  pd=$(mktemp -d) || exit 2
  bash "$PC" contract "$SPEC" > "$pd/contract" 2>/dev/null; echo $? > "$pd/contract.rc"
  bash "$PC" basis "$SPEC" > "$pd/basis" 2>/dev/null
  bash "$PC" dev "$SPEC" > "$pd/dev" 2>/dev/null; echo $? > "$pd/dev.rc"
  (cd "$(dirname "$SPEC")" && bash "$HROOT/scripts/review-surface.sh" tree) > "$pd/tree" 2>/dev/null
  drvp=${FIC_DRIVER_PY:-$HROOT/scripts/driver.py}
  "$FIC_PY" "$(win "$drvp")" codice "$WSPEC" > "$pd/codice" 2>&1; echo $? > "$pd/codice.rc"
  cpj=0; [ -f "$run/counterproof/mutations.json" ] && cpj=1
  mdet=""; [ ${#miss[@]} -gt 0 ] && { mdet=$(printf '%s; ' "${miss[@]}"); mdet=${mdet%; }; }
  # fail-closed (1.9.3, review): promoted only when promuovibile exits 0 AND its last line is the token PROMUOVIBILE;
  # a crash (no output, a traceback on stderr) or any other output is «not promoted», with its reason
  pout=$(py promuovibile "$WSPEC" "$(win "$pd")" "$([ -n "$cop" ] && win "$cop")" "$mdet" "$nfail" "$cpj" ${REQ[@]+"${REQ[@]}"} 2> "$pd/promo.err")
  prc=$?; pout=$(printf '%s' "$pout" | tr -d '\r')
  perr=$(tr -d '\r' < "$pd/promo.err" | grep -v '^[[:space:]]*$' | tail -n 1)
  # 1.9.3 (S8): after the refused promotion, only with --no-dev: DEV_PENDING (D0-D5), «OK<TAB><tokens>» or «NO<TAB><why>».
  # Order (merge): evidence → S7 → DEV_PENDING → exit 4. Only a refusal the S7 check answered (exit 0, a reason) opens
  # it: a crashed S7 check is not a refusal to build on. DEV_PENDING needs devpendente's exit 0 too (DEV-RC, below).
  dres=""; drc=1
  if [ $no_dev -eq 1 ] && [ $prc -eq 0 ] && [ -n "$pout" ] && [ "$(printf '%s\n' "$pout" | tail -n 1)" != PROMUOVIBILE ]; then
    dres=$(py devpendente "$WSPEC" "$(win "$pd")" "$([ -n "$cop" ] && win "$cop")" "$mdet" "$nfail" "$cpj" ${REQ[@]+"${REQ[@]}"} 2> "$pd/dev.err")
    drc=$?; dres=$(printf '%s' "$dres" | tr -d '\r')
    derr=$(tr -d '\r' < "$pd/dev.err" | grep -v '^[[:space:]]*$' | tail -n 1)
    if [ $drc -ne 0 ]; then dres="NO"$'\t'"$(msg finalize-193.dev_failed rc="$drc" why="${derr:--}")"; fi   # DEV-RC
  fi
  rm -rf "$pd"
  if [ $prc -ne 0 ] || [ "$(printf '%s\n' "$pout" | tail -n 1)" != PROMUOVIBILE ]; then   # PROMO-TOKEN
    if [ $prc -eq 0 ] && [ -n "$pout" ]; then why=$pout
    else why=$(msg finalize-193.promo_failed rc="$prc" why="${perr:--}"); fi
    echo "promozione: no — $why"
    case $dres in
      OK$'\t'?*)
        dtok=${dres#OK$'\t'}
        det="$(msg finalize.det_ok gates="${REQ[*]}" key="$(basename "$ev" | cut -c1-12)")$deboli"
        py scrivi "$WSPEC" DEV_PENDING "$det" "$dtok" || { echo "finalize: $(msg finalize.spec_unwritable)" >&2; exit 2; }
        unisci
        echo "finalize: esito=DEV_PENDING — $(msg finalize-193.dev_pending tok="$dtok" det="$det")"
        exit 5 ;;
      NO$'\t'*) echo "DEV_PENDING: no — ${dres#NO$'\t'}" ;;
      ?*) echo "DEV_PENDING: no — $dres" ;;
    esac
    echo "finalize: esito=INVARIATO — $(msg finalize.nothing_to_sign rs="${rs}" fs="${fs}")"
    exit 4
  fi
  det="$(msg finalize.det_ok gates="${REQ[*]}" key="$(basename "$ev" | cut -c1-12)")$deboli"
  py scrivi "$WSPEC" PROMOSSO "$det" || { echo "finalize: $(msg finalize.spec_unwritable)" >&2; exit 2; }
  unisci
  echo "finalize: esito=IMPLEMENTED — $(msg finalize-193.promoted det="$det")"
  exit 0
fi
if [ ${#miss[@]} -eq 0 ]; then
  det="$(msg finalize.det_ok gates="${REQ[*]}" key="$(basename "$ev" | cut -c1-12)")$deboli"
  py scrivi "$WSPEC" IMPLEMENTED "$det" || { echo "finalize: $(msg finalize.spec_unwritable)" >&2; exit 2; }
  unisci
  echo "finalize: esito=IMPLEMENTED — $(msg finalize.confirmed det="$det")"
  exit 0
fi
printf '%s\n' "${miss[@]}"
det=$(printf '%s; ' "${miss[@]}"); det=${det%; }$deboli
if [ $nfail -gt 0 ]; then
  py scrivi "$WSPEC" FAIL "$det" || { echo "finalize: $(msg finalize.spec_unwritable)" >&2; exit 2; }
  unisci
  echo "finalize: esito=FAIL — $det"
  exit 3
fi
py scrivi "$WSPEC" NEEDS_VERIFICATION "$det" || { echo "finalize: $(msg finalize.spec_unwritable)" >&2; exit 2; }
unisci
echo "finalize: esito=NEEDS_VERIFICATION — $det"
exit 1

#__PYTHON__
import datetime
import hashlib
import importlib.util
import json
import os
import re
import sys

_s = importlib.util.spec_from_file_location("maat_msg", os.environ["MAAT_MSG_PY"])
_m = importlib.util.module_from_spec(_s)
_s.loader.exec_module(_m)
T = _m.T   # the message catalog (1.4.0), next to finalize.sh

FENCE = re.compile(r"^[ \t]*(```|~~~)")


def leggi(spec):
    with open(spec, encoding="utf-8", newline="") as f:
        return f.read().splitlines(keepends=True)


def corpo(line):
    return line.rstrip("\r\n")


def review(lines):
    """Indexes of the lines of the review section outside the fences (as cycle-state.sh)."""
    out, inf, on = [], False, False
    for i, ln in enumerate(lines):
        t = corpo(ln)
        if FENCE.match(t):
            inf = not inf
            continue
        if inf:
            continue
        if not on and t.startswith(("## Review implementazione", "## Implementation review")):
            on = True
        if on:
            out.append(i)
    return out


def primo(lines, idx, pref):
    return next((i for i in idx if corpo(lines[i]).startswith(pref)), None)


def valore(lines, idx, pref):
    i = primo(lines, idx, pref)
    return "" if i is None else corpo(lines[i])[len(pref):].strip()


def cmd_stato(spec):
    lines = leggi(spec)
    idx = review(lines)
    print("%s|%s" % (valore(lines, idx, "Review status:"), valore(lines, idx, "Feature status:")))


def load(p):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def cmd_gate(ev, *coppie):
    """One line for each required gate («gate=module» pairs) that does not satisfy: PASS with the report, or SKIPPED;
    key = folder. NOT RUN (declared: module without tests, skipped entries) does not satisfy but is not an error:
    at most NEEDS_VERIFICATION, with the reason «no test in the module X, checks green» (or «checks skipped»).
    FAIL of any required gate, controlli-<module> included: F."""
    key = os.path.basename(ev.rstrip("/\\"))
    gm = [c.split("=", 1) for c in coppie]
    nomi = {g for g, _m in gm}

    def gate(g):
        d = load(os.path.join(ev, g + ".json"))
        if not isinstance(d, dict):
            return None, "N|" + T("finalize.ev_missing", g=g, key=key[:12])
        if d.get("chiave") != key:
            return None, "N|" + T("finalize.ev_key", g=g)
        return d, None

    for g, m in gm:
        d, err = gate(g)
        if err:
            print(err)
            continue
        es = d.get("esito")
        if es == "PASS":
            rep = d.get("report")
            if not rep or not os.path.isfile(os.path.join(ev, rep)):
                print("N|" + T("finalize.pass_no_report", g=g))
        elif es == "NOT RUN":
            ctl = "controlli-" + m
            if g == "tests-" + m:
                c = gate(ctl)[0] if ctl in nomi else None
                ce = c.get("esito") if isinstance(c, dict) else None
                if ce == "PASS":
                    print("N|" + T("finalize.nr_checks_green", g=g, why=d.get("motivo") or T("finalize.declared"), m=m))
                elif ce == "NOT RUN":
                    print("N|" + T("finalize.nr_checks_skipped", g=g, why=d.get("motivo") or T("finalize.declared"), m=m,
                                   why2=c.get("motivo") or T("finalize.no_reason")))
                else:
                    print("N|" + T("finalize.nr_no_test", g=g, why=d.get("motivo") or T("finalize.declared"), m=m))
            elif not (g == ctl and ("tests-" + m) in nomi and
                      (gate("tests-" + m)[0] or {}).get("esito") == "NOT RUN"):
                print("N|%s: NOT RUN (%s)" % (g, d.get("motivo") or T("finalize.no_reason")))
        elif es != "SKIPPED":
            print("%s|%s: %s (%s)" % ("F" if es == "FAIL" else "N", g, es,
                                      d.get("motivo") or d.get("riepilogo") or T("finalize.no_reason")))


# counterproof.sh outcomes (harness-pt05) that mean "wrong code": FAIL; blocked and absent: missing evidence
CP_FAIL = ("rosso_import", "rosso_raccolta", "rosso_diverso", "verde")
# rosso_generico (command runner): red without report, PASS but WEAK proof -> satisfies, and is declared (W| line);
# non_eseguita (module without counterproof): declared NOT RUN -> does not satisfy and is not an error (N| line)
CP_DEBOLE = "rosso_generico"
CP_NON_ESEGUITA = "non_eseguita"


def non_eseguita(r):
    m = (r.get("motivo") or "").strip()
    return m if m.startswith("NOT RUN") else "NOT RUN (%s)" % T("finalize.declared") + (": " + m if m else "")


def cmd_controprove(run, spec, l2file=""):
    mj = os.path.join(run, "counterproof", "mutations.json")
    if os.path.isfile(mj):
        lst = load(mj)
        if not isinstance(lst, list):
            print("N|" + T("finalize.mj_unreadable"))
            return
        l2 = {}
        if l2file and os.path.isfile(l2file):
            with open(l2file, encoding="utf-8", errors="replace") as f:
                for ln in f:
                    m = re.match(r"^L2 (\S+): (OK|NO)(?: — (.*))?$", ln.strip())
                    if m:
                        l2[m.group(1)] = (m.group(2), m.group(3) or "")
        for e in lst:
            mid = e.get("id") if isinstance(e, dict) else None
            if not mid:
                print("N|" + T("finalize.mj_no_id"))
                continue
            r = load(os.path.join(run, "counterproof", str(mid) + ".json"))
            if e.get("assorbita") is True:  # L2: counts only if plan-check.sh l2 confirms it on the current code
                st = l2.get(str(mid))
                if (st and st[0] == "OK") or (isinstance(r, dict) and r.get("esito") == "rosso_asserzione"):
                    continue
                print("N|" + T("finalize.l2_invalid", mid=mid, why=st[1] if st else T("finalize.l2_unverified")))
                continue
            if not isinstance(r, dict):
                print("N|" + T("finalize.cp_no_result", mid=mid))
            elif r.get("esito") == CP_DEBOLE:
                print("W|" + T("finalize.cp_weak", mid=mid, why=r.get("motivo") or T("finalize.no_assertion")))
            elif r.get("esito") == CP_NON_ESEGUITA:
                print("N|" + T("finalize.cp_line", mid=mid, why=non_eseguita(r)))
            elif r.get("esito") != "rosso_asserzione":
                print("%s|%s" % ("F" if r.get("esito") in CP_FAIL else "N",
                                 T("finalize.cp_outcome", mid=mid, es=r.get("esito"), why=r.get("motivo") or "")))
        return
    lines = leggi(spec)
    for i in review(lines):
        t = corpo(lines[i]).strip()
        if not t.startswith("|"):
            continue
        cells = [c.strip() for c in t.strip("|").split("|")]
        if len(cells) < 4 or not re.search(r"counterproof|controprov", cells[0], re.I):
            continue
        if cells[1].lower() == "no":
            continue
        if not cells[3].upper().startswith("PASS"):
            print("%s|%s" % ("F" if cells[3].upper().startswith("FAIL") else "N",
                             T("finalize.cp_table", cell=cells[0], res=cells[3] or T("finalize.no_outcome"))))


def _testa_evidenze(cells):
    return len(cells) >= 5 and re.match(r"(?i)gate$", cells[0]) and re.match(r"(?i)req", cells[1])


def testa_evidenze(spec):
    """True if the review section has the header of the evidence table (5 columns, Gate and Req. first)."""
    lines = leggi(spec)
    for i in review(lines):
        t = corpo(lines[i]).strip()
        if t.startswith("|") and _testa_evidenze([c.strip() for c in t.strip("|").split("|")]):
            return True
    return False


def tabella_req_ignota(spec):
    """1.9.3 (review, rule 1.4): the header of the first table of the review section that has a Req. column but is not
    the evidence table's header ('' if none). Its rows are invisible to righe_evidenze, so they cannot be classified."""
    lines = leggi(spec)
    prima = True   # the next «|» line is the first row (the header) of a table
    for i in review(lines):
        t = corpo(lines[i]).strip()
        if not t.startswith("|"):
            prima = True
            continue
        if prima:
            cells = [_testa(c) for c in t.strip("|").split("|")]
            if any(re.match(r"(?i)req", c) for c in cells) and not _testa_evidenze([c.strip() for c in t.strip("|").split("|")]):
                return t
        prima = False
    return ""


def righe_evidenze(spec):
    """The rows of the review's evidence table (| Gate | Req. | Command / check | Result | Evidence |), 5 cells each."""
    lines = leggi(spec)
    out, on = [], False
    for i in review(lines):
        t = corpo(lines[i]).strip()
        if not t.startswith("|"):
            on = False
            continue
        cells = [c.strip() for c in t.strip("|").split("|")]
        if _testa_evidenze(cells):
            on = True
            continue
        if not on or all(re.match(r"^:?-+:?$", c) for c in cells if c):
            continue
        out.append((cells + [""] * 5)[:5])
    return out


def _testa(c):
    """A cell without the leading spaces and markdown markers (*, _, `)."""
    return c.strip().lstrip(" \t*_`")


def classe_riga(gate, cmd, ris, evid, req, cp):
    """1.9.3 (S7 point 6, shared with S8): the class of an OPEN row, the first rule that holds decides."""
    g = _testa(gate)
    if g.lower().startswith("dev:"):  # 6.a: a dev: Gate cell is never driver, whatever the other columns say
        tok = g[4:].split()
        return "dev:" + (tok[0].strip("*_`") if tok else "")
    if g.lower().startswith(("obligation:", "obbligo:")):  # 6.b
        return "obbligo"
    if ris.strip().upper().startswith(("FAIL", "BLOCKED")) or re.search(r"(?i)e2e", gate + " " + cmd):
        return "altro"
    for r in req:  # 6.c
        if re.search(r"(?<![\w-])" + re.escape(r) + r"(?![\w-])", gate + " " + cmd):
            return "driver"
    if "VERIFY (driver" in ris + " " + evid or "driver (evidence/" in ris + " " + evid:
        return "driver"
    if cp and re.search(r"counterproof|controprov", gate, re.I):  # 6.d
        return "driver"
    return "altro"  # 6.e


def _aperta(rq, ris):
    """An OPEN row: Req. not «no», Result not PASS/SKIPPED (the one filter of classifica_righe, S7 and S8)."""
    return not (re.match(r"(?i)no\b", _testa(rq)) or ris.strip().upper().startswith(("PASS", "SKIPPED")))


def classifica_righe(spec, req, cp):
    """[(Gate cell, class)] of the open rows of the evidence table (Req. not «no», Result not PASS/SKIPPED): driver,
    dev:<token>, obbligo or altro. S7 (promotion) and S8 (DEV_PENDING) read the same classes, neither reclassifies."""
    res = []
    for gate, rq, cmd, ris, evid in righe_evidenze(spec):
        if not _aperta(rq, ris):
            continue
        res.append((gate, classe_riga(gate, cmd, ris, evid, req, cp)))
    return res


def cmd_classifica(spec, cp, *req):
    for gate, cl in classifica_righe(spec, req, cp == "1"):
        print("%s\t%s" % (cl, gate))


def promuovibile(spec, pd, cop, miss, nfail, cp, req):
    """'' if APPROVED + NEEDS_VERIFICATION can be promoted to IMPLEMENTED (S7 points 1.1-1.7), otherwise the reason."""
    import subprocess

    def rd(n):
        try:
            with open(os.path.join(pd, n), encoding="utf-8", errors="replace") as f:
                return f.read().replace("\r", "")
        except OSError:
            return ""
    con = rd("contract").split("\n")
    if rd("contract.rc").strip() != "0" or "Plan format: 2" not in con:  # 1.1
        return T("finalize-193.no_fmt2")
    obl = [l for l in con if l.startswith("Obbligo:")]
    if obl:
        return T("finalize-193.obbligo", o=obl[0])
    dev = [l for l in rd("dev").split("\n") if l.strip()]
    if rd("dev.rc").strip() != "0" or dev:  # PROMO-DEV
        return T("finalize-193.dev", tok=" ".join(l.split()[1] for l in dev if len(l.split()) > 1) or "?")
    bl = rd("basis").split("\n")  # 1.2
    st = ([l[8:] for l in bl if l.startswith("Status: ")] or [""])[0]
    cur = ([l[7:] for l in bl if l.startswith("Basis: ")] or [""])[0]
    lines = leggi(spec)
    idx = review(lines)
    hx = re.compile(r"spec [0-9a-f]{12}|plan [0-9a-f]{12}")
    rc = hx.findall(valore(lines, idx, "Reviewed contract:"))
    if not st.startswith(("FRESH", "LEGACY")) or len(rc) != 2 or rc != hx.findall(cur):
        return T("finalize-193.contract", st=st or "-")
    mt = re.match(r".*tree ([0-9a-f]{7,})", valore(lines, idx, "Reviewed snapshot:"))  # 1.3
    now = rd("tree").strip()
    rt = ""
    if mt and now:
        try:   # git missing or not runnable: no tree, so no promotion (1.9.3, review)
            p = subprocess.run(["git", "rev-parse", "--verify", "-q", mt.group(1) + "^{tree}"], cwd=os.path.dirname(spec)
                               or ".", stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            rt = p.stdout.decode("utf-8", "replace").strip() if p.returncode == 0 else ""
        except OSError:
            rt = ""
    if not rt or rt != now:  # PROMO-TREE
        return T("finalize-193.tree")
    if not testa_evidenze(spec):  # PROMO-TABELLA (1.9.3, review: nothing to classify is not «every row a driver gate»)
        return T("finalize-193.no_table")
    if not righe_evidenze(spec):  # PROMO-VUOTA (1.9.3, review: a header without rows is nothing to classify too)
        return T("finalize-193.no_rows")
    ig = tabella_req_ignota(spec)
    if ig:  # PROMO-ALTRA (1.9.3, review: a table with a Req. column we cannot read is not «every row a driver gate»)
        return T("finalize-193.table_unknown", h=ig[:200])
    aperte = [(g, c) for g, c in classifica_righe(spec, req, cp == "1") if c != "driver"]  # PROMO-RIGHE
    if aperte:
        return T("finalize-193.row", cell=aperte[0][0], cl=aperte[0][1])
    if miss or nfail != "0":  # 1.5
        return T("finalize-193.evidence", det=miss or "FAIL")
    co = rd("codice").split("\n")  # 1.6, PROMO-CODICE
    if rd("codice.rc").strip() != "0" or not co[0].startswith("Code: "):
        return T("finalize-193.codice_fail", why=(co[-1] if co[-1] else co[0])[:200] or "-")
    if co[0] != "Code: FRESH":
        return T("finalize-193.codice", code=co[0][6:])
    obj = load(cop) if cop else None  # 1.7, PROMO-FINDING
    if not isinstance(obj, dict) or not isinstance(obj.get("finding", []), list):
        return T("finalize-193.no_cop")
    bloc = [f for f in obj.get("finding", []) if isinstance(f, dict) and f.get("severita") in ("blocker", "major")]
    if bloc:
        return T("finalize-193.finding", sev=bloc[0].get("severita"), t=" ".join(str(bloc[0].get("testo", "")).split())[:200])
    return ""


def cmd_promuovibile(spec, pd, cop, miss, nfail, cp, *req):
    why = promuovibile(spec, pd, cop, miss, nfail, cp, req)
    # the shell promotes only on this explicit token (1.9.3, review): an exception prints nothing and is not a yes
    print(" ".join(why.split()) if why else "PROMUOVIBILE")


def _pd(pd, n):
    try:
        with open(os.path.join(pd, n), encoding="utf-8", errors="replace") as f:
            return f.read().replace("\r", "")
    except OSError:
        return ""


def _d0_contratto(spec, pd):
    """S7 1.2 for S8 D0: '' if the plan's Basis is FRESH or LEGACY and the review's contract is the current Basis."""
    bl = _pd(pd, "basis").split("\n")
    st = ([l[8:] for l in bl if l.startswith("Status: ")] or [""])[0]
    cur = ([l[7:] for l in bl if l.startswith("Basis: ")] or [""])[0]
    lines = leggi(spec)
    hx = re.compile(r"spec [0-9a-f]{12}|plan [0-9a-f]{12}")
    rc = hx.findall(valore(lines, review(lines), "Reviewed contract:"))
    if not st.startswith(("FRESH", "LEGACY")) or len(rc) != 2 or rc != hx.findall(cur):
        return T("finalize-193.contract", st=st or "-")
    return ""


def _d0_tree(spec, pd):
    """S7 1.3 for S8 D0: '' if the tree of the Reviewed snapshot is exactly the current tree of the working tree."""
    import subprocess
    lines = leggi(spec)
    mt = re.match(r".*tree ([0-9a-f]{7,})", valore(lines, review(lines), "Reviewed snapshot:"))
    now = _pd(pd, "tree").strip()
    rt = ""
    if mt and now:
        try:   # git missing or not runnable: no tree, so no DEV_PENDING (as promuovibile, 1.9.3 review; merge)
            p = subprocess.run(["git", "rev-parse", "--verify", "-q", mt.group(1) + "^{tree}"], cwd=os.path.dirname(spec)
                               or ".", stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            rt = p.stdout.decode("utf-8", "replace").strip() if p.returncode == 0 else ""
        except OSError:
            rt = ""
    return "" if rt and rt == now else T("finalize-193.tree")


def dev_pendente(spec, pd, cop, miss, nfail, cp, req):
    """1.9.3 (S8, D0-D5): (tokens, '') if APPROVED + NEEDS_VERIFICATION becomes DEV_PENDING, else ('', reason). Called
    only with --no-dev and after the S7 promotion was refused; the classes come from classifica_righe (never redone)."""
    con = _pd(pd, "contract").split("\n")
    if _pd(pd, "contract.rc").strip() != "0" or "Plan format: 2" not in con:  # D0 (S7 1.1, without «dev empty»)
        return "", T("finalize-193.no_fmt2")
    obl = [l for l in con if l.startswith("Obbligo:")]
    if obl:
        return "", T("finalize-193.obbligo", o=obl[0])
    w = _d0_contratto(spec, pd) or _d0_tree(spec, pd)  # DEV-D0
    if w:
        return "", w
    voci = [l.split()[1] for l in _pd(pd, "dev").split("\n") if l.startswith("dev: ") and len(l.split()) > 1]
    if _pd(pd, "dev.rc").strip() != "0" or not voci:  # D2
        return "", T("finalize-193.dev_none")
    tok = sorted(set(voci))
    ig = tabella_req_ignota(spec)
    if ig:  # DEV-ALTRA (1.9.3, review): the rows of that table are outside D3, so it is never DEV_PENDING
        return "", T("finalize-193.table_unknown", h=ig[:200])
    aperte = [r for _g, rq, _cmd, r, _ev in righe_evidenze(spec) if _aperta(rq, r)]   # same rows, same order
    righe = [(g, c, r) for (g, c), r in zip(classifica_righe(spec, req, cp == "1"), aperte)]
    fuori = [(g, c, r) for g, c, r in righe if c != "driver" and not c.startswith("dev:")]  # DEV-D3
    if fuori:
        return "", T("finalize-193.row", cell=fuori[0][0], cl=fuori[0][1])
    for g, c, r in righe:  # D3: a dev: row with a token of D2 and Result NOT RUN…
        if c.startswith("dev:") and c[4:] not in tok:
            return "", T("finalize-193.dev_row_unknown", cell=g, tok=c[4:] or "-")
        if c.startswith("dev:") and not r.strip().upper().startswith("NOT RUN"):
            return "", T("finalize-193.dev_row_result", cell=g, res=r or "-")
    usati = [c[4:] for g, c, r in righe if c.startswith("dev:")]
    manca = [t for t in tok if t not in usati]  # D4: one row for each token…
    doppi = sorted({t for t in usati if usati.count(t) > 1})  # DEV-D4
    if manca or doppi:
        why = "; ".join(([T("finalize-193.dev_missing", tok=" ".join(manca))] if manca else []) +
                        ([T("finalize-193.dev_repeated", tok=" ".join(doppi))] if doppi else []))
        return "", T("finalize-193.dev_rows", why=why)
    if miss or nfail != "0":  # DEV-D1
        return "", T("finalize-193.evidence", det=miss or "FAIL")
    co = _pd(pd, "codice").split("\n")  # DEV-CODICE
    if _pd(pd, "codice.rc").strip() != "0" or not co[0].startswith("Code: "):
        return "", T("finalize-193.codice_fail", why=(co[-1] if co[-1] else co[0])[:200] or "-")
    if co[0] != "Code: FRESH":
        return "", T("finalize-193.codice", code=co[0][6:])
    obj = load(cop) if cop else None  # D5
    if not isinstance(obj, dict) or not isinstance(obj.get("finding", []), list):
        return "", T("finalize-193.no_cop")
    bloc = [f for f in obj.get("finding", []) if isinstance(f, dict) and f.get("severita") in ("blocker", "major")]
    if bloc:
        return "", T("finalize-193.finding", sev=bloc[0].get("severita"), t=" ".join(str(bloc[0].get("testo", "")).split())[:200])
    return " ".join(tok), ""


def cmd_devpendente(spec, pd, cop, miss, nfail, cp, *req):
    tok, why = dev_pendente(spec, pd, cop, miss, nfail, cp, req)
    print("OK\t" + tok if tok else "NO\t" + " ".join(why.split()))


def cmd_scrivi(spec, stato, det, dev=""):
    lines = leggi(spec)
    idx = review(lines)
    fsi = primo(lines, idx, "Feature status:")
    if fsi is None:
        sys.exit(1)
    eol = lines[fsi][len(corpo(lines[fsi])):] or "\n"
    ora = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    det = " ".join(det.split())
    ver = None
    promo = None
    if stato == "PROMOSSO":
        # 1.9.3 (S7): APPROVED + NEEDS_VERIFICATION promoted in the same phase; the old Verification: in the trace line
        promo = "Promozione: finalize.sh — da NEEDS_VERIFICATION (%s) · %s" % (valore(lines, idx, "Verification:") or "-", ora)
        stato = "IMPLEMENTED"
        lines[fsi] = "Feature status: IMPLEMENTED" + eol
        ver = "Verification: VERIFIED (finalize.sh: %s)" % det
    elif stato == "DEV_PENDING":
        # 1.9.3 (S8): every evidence but the DEV items of the plan; NOT IMPLEMENTED (no name prefix IMPLEMENTED)
        dev = " ".join(dev.split())
        lines[fsi] = "Feature status: DEV_PENDING" + eol
        ver = "Verification: PARTIAL (finalize.sh: %s — %s)" % (det, T("finalize-193.dev_verif", tok=dev))
        det = "%s · dev: %s" % (det, dev)
    elif stato in ("NEEDS_VERIFICATION", "FAIL"):
        # FAIL (harness-pt09, verdict = AND): the review decision row "APPROVED + un gate FAIL"
        lines[fsi] = "Feature status: %s" % ("PLANNED" if stato == "FAIL" else stato) + eol
        if stato == "FAIL":
            ri = primo(lines, idx, "Review status:")
            if ri is not None:
                lines[ri] = "Review status: NEEDS_CHANGES" + lines[ri][len(corpo(lines[ri])):]
        ver = "Verification: PARTIAL (finalize.sh: %s)" % det
    elif any(w in valore(lines, idx, "Verification:").lower() for w in ("provvisori", "provisional")):
        # provisional verdict of the review in parallel with VERIFY (harness-pt09): confirmed by the merge
        ver = "Verification: VERIFIED (finalize.sh: %s)" % det
    if ver is not None:
        vi = primo(lines, idx, "Verification:")
        if vi is None:
            lines.insert(fsi + 1, ver + eol)
            idx = review(lines)
        else:
            lines[vi] = ver + lines[vi][len(corpo(lines[vi])):]
    # fingerprint of the verified Reviewed snapshot: the same as snap_fp in cycle-state.sh (line 13f)
    snap = re.sub(r"[ \t]+", " ", valore(lines, idx, "Reviewed snapshot:")).strip(" ")
    sfp = hashlib.sha256(snap.encode("utf-8")).hexdigest()[:12]
    fin = "Finalize: %s — snapshot %s — %s · %s" % (stato, sfp, det, ora) + eol
    old = [i for i in idx if corpo(lines[i]).startswith(("Finalize:", "Promozione:"))]
    for i in reversed(old):
        del lines[i]
    fsi = primo(lines, review(lines), "Feature status:")
    lines.insert(fsi + 1, fin)
    if promo is not None:
        lines.insert(fsi + 2, promo + eol)
    salva(spec, lines)


def salva(spec, lines):
    tmp = spec + ".finalize.tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write("".join(lines))
    os.replace(tmp, spec)


# --- merge requirement -> test ID -> VERIFY results (harness-pt09) ---
EV_HEAD = "Requirement evidence (finalize.sh"
# An evidence cell that starts with one of these is a requirement not covered (finalize.uncovered_*): the Italian and
# the English form, so a table written in either language is counted the same (the reviewer writes them too).
UNCOVERED = ("non coperto", "not covered")
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def risultati_junit(ev, gate):
    """{(classname, name): outcome} from the JUnit of a gate (module with a junit report) in the FRESH evidence; empty
    if there is none."""
    import xml.etree.ElementTree as ET
    out = {}
    d = load(os.path.join(ev, gate + ".json")) if ev else None
    if not isinstance(d, dict) or not d.get("report"):
        return out
    try:
        root = ET.parse(os.path.join(ev, d["report"])).getroot()
    except (OSError, ET.ParseError):
        return out
    for tc in root.iter("testcase"):
        if tc.find("failure") is not None or tc.find("error") is not None:
            es = "FAIL"
        elif tc.find("skipped") is not None:
            es = "SKIPPED"
        else:
            es = "PASS"
        out[(tc.get("classname") or "", tc.get("name") or "")] = es
    return out


def senza_radice(t, radice):
    r = radice.replace("\\", "/").strip("/")
    while r.startswith("./"):
        r = r[2:]
    if r and r != "." and t.startswith(r + "/"):
        return t[len(r) + 1:]
    return t


def chiave_junit(tid, radice):
    """pytest node id (tests/x.py::C::t, also with the module root in front) -> (classname, name) of the JUnit."""
    t = senza_radice(tid.strip().replace("\\", "/"), radice)
    parti = t.split("::")
    if len(parti) < 2 or not parti[0].endswith(".py"):
        return None
    return (".".join([parti[0][:-3].replace("/", ".")] + parti[1:-1]), parti[-1])


def log_vitest(ev, gate):
    d = load(os.path.join(ev, gate + ".json")) if ev else None
    if not isinstance(d, dict) or not d.get("report"):
        return []
    try:
        with open(os.path.join(ev, d["report"]), encoding="utf-8", errors="replace") as f:
            return [" ".join(ANSI.sub("", l).split()) for l in f.read().splitlines()]
    except OSError:
        return []


def esito_vitest(righe, tid, radice):
    """The wrapper report (test-fast.sh) has no per-test outcome: FAIL from the "FAIL <id>" lines, PASS only at the
    file level ("✓ <file>" line). Nothing else is a result. The module root in front of the ID is removed."""
    t = senza_radice(" ".join(tid.strip().replace("\\", "/").split()), radice)
    fine = r"(\s|$)"
    if any(re.match(r"(FAIL|❯|×)\s+" + re.escape(t) + fine, l) for l in righe):
        return "FAIL"
    if " > " not in t and any(re.match(r"✓\s+" + re.escape(t) + fine, l) for l in righe):
        return "PASS"
    return None


def cmd_unisci(spec, cop, ev, run, *moduli):
    """moduli: «name|report|root»; the report format (junit, vitest, nessuno) says how to read the results of the
    gate tests-<name>, never the gate name. A module with report nessuno gives no per-test results."""
    obj = load(cop)
    cov = obj.get("copertura") if isinstance(obj, dict) else None
    if not isinstance(cov, list):
        print("finalize: " + T("finalize.no_cov_map", cop=cop))
        return
    mods = [x.split("|", 2) for x in moduli if x.count("|") >= 2]
    ju = [("tests-" + n, rad, risultati_junit(ev, "tests-" + n)) for n, rep, rad in mods if rep == "junit"]
    vi = [("tests-" + n, rad, log_vitest(ev, "tests-" + n)) for n, rep, rad in mods if rep == "vitest"]

    def risultato(tid):
        for g, rad, res in ju:
            k = chiave_junit(tid, rad)
            if k is None:
                continue
            if k in res:
                return res[k] + " (%s)" % g
        if any(chiave_junit(tid, rad) is not None for _g, rad, _r in ju):
            return None
        r = load(os.path.join(run, "counterproof", tid.strip() + ".json")) if re.match(r"^[\w.-]+$", tid.strip()) else None
        if isinstance(r, dict) and r.get("esito"):
            es = r["esito"]
            if es == CP_DEBOLE:
                return "PASS (%s)" % T("finalize.cp_weak_cell", es=es)
            if es == CP_NON_ESEGUITA:
                return "NOT RUN (%s)" % T("finalize.cp_cell", es=es)
            return "%s (%s)" % ("PASS" if es == "rosso_asserzione" else "BLOCKED" if es == "bloccato" else "FAIL",
                                T("finalize.cp_cell", es=es))
        for g, rad, righe in vi:
            es = esito_vitest(righe, tid, rad)
            if es is not None:
                return es + " (%s)" % g
        return None

    cella = lambda s: " ".join(str(s).split()).replace("|", "\\|")
    righe, scoperti = [], 0
    for voce in cov:
        if not isinstance(voce, dict):
            continue
        ids = [str(i) for i in voce.get("test") or [] if str(i).strip()]
        ris = [(i, risultato(i)) for i in ids]
        senza = [i for i, r in ris if r is None]
        if not ids:
            evid = T("finalize.uncovered_no_id")
        elif senza:
            evid = T("finalize.uncovered_no_result", ids="; ".join(senza))
        else:
            evid = " · ".join("%s → %s" % (i, r) for i, r in ris)
        scoperti += evid.startswith(UNCOVERED)
        righe.append("| %s | %s | %s |" % (cella(voce.get("requisito", "")), cella("; ".join(ids) or "—"), cella(evid)))

    lines = leggi(spec)
    idx = review(lines)
    fi = primo(lines, idx, "Finalize:")
    if fi is None:
        return
    eol = lines[fi][len(corpo(lines[fi])):] or "\n"
    old = primo(lines, idx, EV_HEAD)
    if old is not None:   # the table of a previous finalize: header and the "|" lines that follow it
        j = old + 1
        while j < len(lines) and corpo(lines[j]).lstrip().startswith("|"):
            j += 1
        del lines[old:j]
        fi = primo(lines, review(lines), "Finalize:")
    if fi + 1 < len(lines) and corpo(lines[fi + 1]).startswith("Promozione:"):
        fi += 1   # 1.9.3 (S7): the trace of the promotion stays right under the Finalize: line
    k12 = os.path.basename(ev.rstrip("/\\"))[:12] if ev else T("finalize.no_current_key")
    blocco = ["%s: %s)" % (EV_HEAD, T("finalize.ev_head", k12=k12)),
              "| Requirement | Test IDs | Evidence |", "|---|---|---|"] + righe
    lines[fi + 1:fi + 1] = [b + eol for b in blocco]
    salva(spec, lines)
    print("finalize: " + T("finalize.ev_composed", n=len(righe), k=scoperti))


sys.stdout.reconfigure(encoding="utf-8")
{"stato": cmd_stato, "gate": cmd_gate, "controprove": cmd_controprove, "scrivi": cmd_scrivi,
 "unisci": cmd_unisci, "promuovibile": cmd_promuovibile, "classifica": cmd_classifica, "devpendente": cmd_devpendente}[sys.argv[1]](*sys.argv[2:])

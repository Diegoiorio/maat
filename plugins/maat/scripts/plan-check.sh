#!/usr/bin/env bash
# plan-check.sh — DETERMINISTIC checks of the /plan-review-cycle loop.
#
# Turns into a mechanical check what the skill would otherwise leave to the orchestrator judgment
# (the same orchestrator that has just written the plan). It does not judge the plan content: only
# structure, boundaries and differences.
#
#   plan-check.sh delta        <baseline> <corrente>      changed ranges + xref, for the delta round
#   plan-check.sh lint         <spec> [--baseline <copia>] structure of the plan section
#   plan-check.sh contract     <spec>                      verification contract, for /implementation-review-cycle
#   plan-check.sh basis        <spec>                      is the approval still the one of this spec and this plan?
#   plan-check.sh lint2        <spec> [--run-dir <dir>]    structure of a FORMAT 2 plan (Plan format: 2); 1.8.0: the
#                                                          probes against the registered resumes of <dir> (<spec>.run)
#   plan-check.sh gen          <spec> [--run-dir <dir>]    procedure generated from a format 2 plan (commands, mutations.json)
#   plan-check.sh route        <spec> [--diff <file>]      L5: surfaces detected from the files, light or full path
#   plan-check.sh s2           <spec> --delta <f> --gate <f> [--respinti <n>]   S2: delta and fresh eyes clean?
#   plan-check.sh skeleton     <spec>                      skeleton (steps, files, surfaces, lines) below or above the cap
#   plan-check.sh split        <madre> [<figlia>…]         partition of the requirements among the children of a chain
#   plan-check.sh closed       <spec> [--dev-pendente]     is the ring closed? (fresh Finalize: IMPLEMENTED) · exit 0|1;
#                                                          1.9.3 (S8): with the option a fresh DEV_PENDING ring = exit 5
#   plan-check.sh dev          <spec>                      1.9.3: the DEV items of the plan, «dev: <token> — <line>» (read-only)
#   plan-check.sh basis        <spec> --write-tests        (format 2) records "tests <fp>" in the Approved basis
#   plan-check.sh basis        <spec> --citati-inizio --out <f> · --write-citati [--run-dir <d>]   1.9.3 (S9): L6, below
#   plan-check.sh accept|tests|stubs|rossi|l2 <spec> …     test-red phase and L2 (harness-pt11, below: cmd_f2x)
#   plan-check.sh attesi <spec> <Tn> · toccati <spec>      1.9.3 (N2-c.4): the expected texts of a Tn (one per line, spaces
#                                                          compressed; exit 1 no such Tn) and the paths of File toccati, as
#                                                          the parser of the plan reads them (run-phase.sh D3-TESTO and D1)
#   plan-check.sh taglia       <spec> [--diff <file>] [--override full|light]   1.7.0: the size of the cycle
#   plan-check.sh e1           <reply>                     1.7.0: the round of the small plan review escalates?
#
# THE SIZE OF THE CYCLE (1.7.0). `taglia` measures facts of the plan, of the spec and of maat.json (with --diff also
#   of the code written: a unified git diff, review-surface.sh diff) and prints one fact per line, then
#   "Fatti: F1=<n>/<cap> …" and last "Taglia: piccola|piena — <motivi>"; exit 0 (it is an answer). piccola only if
#   EVERY fact is under its threshold: F1 source files (Touched files minus the test files of the test table) <= 3,
#   F2 new source files <= 1, F3 steps <= 6, F4 requirements (the MAXIMUM of the traceability ids and of the ids in
#   the spec above the plan) <= 12, F5 rows of the test table <= 10, F6 plan lines (as skeleton) <= 250, F7 no
#   critical surface declared or detected (piano.superfici_critiche), F8 no api-contract declared or detected, F9 no
#   migration, F10 no destructive word (DESTR, plan and diff), F11 no security word (SIZE_SEC plus
#   piano.taglia.parole_sicurezza; spec, plan and diff), F12 no deleted file (diff), F13 <= 2 new public symbols
#   (diff; Python def/class, JS/TS export, Go capitalised names; a language without a rule is not measurable),
#   F14 no "Size request: full" line; with --diff also no path outside the plan. A fact that cannot be measured
#   (format 1, missing section, maat.json invalid, diff unreadable) is piena (fail-closed). --override full: piena;
#   --override light: the numeric facts (F1-F6, F13) do not count, the barriers do. piano.taglia.automatica false:
#   piena unless --override light. Thresholds in piano.taglia.soglie. Read by the plan skill (T1) and by driver.py
#   (T2 after the plan, T3 after implement/fix). The words Taglia:, Fatti:, piccola, piena and the F-ids are the
#   same in every language; the explanation follows the language.
# lint (1.7.0): "Size request: <v>" (Italian "Taglia richiesta:") is optional, at most one, and <v> must be full
#   (piena): the plan author may only ask for MORE weight (R3).
# e1 (1.7.0): reads the reply of the ONE round of spec-plan-reviewer-light of the small size and prints
#   "E1: STOP | piena | piccola — <motivo>": STOP for STOP_HUMAN_DECISION_REQUIRED, piena for a blocker, more than
#   2 major, a partial reply (Blocked on: <reason>) or no Decision: line; exit 0.
# lint2 (1.7.0, T3): a file the plan declares new (`path` (new) in Touched files) may be in a folder that does not
#   exist yet (path_ok); a path not declared new still needs its first segment in the repo.
#
# Exit: 0 = ok · 1 = VIOLAZIONE (or, for delta, ERRORE DURO) · 2 = usage error.
# AVVISO lines are printed but do not change the exit code.
#
# FORMAT 2 — line "Plan format: 2" under "## Piano di implementazione" (defined in SKILL.md, "Plan format 2").
# Without that line the plan is in format 1: lint, delta, contract and basis behave as before, byte for byte;
# lint2 and gen answer "non si applica" with exit 0. lint2, gen and route read the tables with Python
# (python.sh of the full cycle), on the annotate lines: same plan boundary, same fences.
#   lint2  VIOLAZIONE: traceability requirement without a test · test outside a step · file of a step not
#          in "### File toccati" · block without scrive: · malformed test table or mutation · open risk
#          without a test · string/data-test removed but still asserted by a test the plan does not touch · test
#          plan row with a "resta verde" assertion (existing non-regression test: it goes in the note under the
#          table, and the traceability says "non verificabile a test (invarianza, ...)").
#   gen    writes <run-dir>/gen/procedura.txt ("key: value" lines: Plan format, Impronta piano, Test level,
#          vitest, pytest, altri, cmd vitest|pytest|lint|counterproof, mutazioni, "blocco <id>: scrive=… · dopo=…")
#          and <run-dir>/counterproof/mutations.json in the format of script/test/counterproof.sh (removed if no
#          row has a mutation). Default <run-dir>: <spec without .md>.run. Exit 1 on a malformed row.
#   route  prints the detected surfaces (paths + destructive keywords in the plan and in --diff), the declared
#          ones and "Percorso: leggero|pieno — <motivo>"; exit 0 (it is an answer).
#   s2     reads the two responses (first line "Impronta piano: <fp12>", then the reviewer contract) and prints
#          "S2: APPROVA | CORREGGI | RILANCIA | IMPRONTA DIVERSA | STOP — <motivo>"; exit 0.
#
# SPLITTING AND CHAINS (harness-pt12, L6):
#   skeleton  (format 2; format 1: "non si applica", exit 0) counts the steps of "### Passi", the files (File
#          toccati + files of the steps), the declared surfaces and the plan lines; prints "Scheletro: SOTTO IL
#          TETTO" (exit 0) or "Scheletro: SOPRA IL TETTO — <cosa>" (exit 1: a split proposal, no waiver).
#          Caps: <=15 steps, <=40 files (the skeleton) and <=400 lines (the full plan, same command).
#          The user decision NOT to split lives in the spec, above the plan: "Taglio: rifiutato — <data>";
#          with that line a skeleton above the cap says so and reports it, but exits 0 (single plan, no stop).
#   split     every ID (RF<n>, CA<n>, also dotted: RF5.4) DEFINED by the parent in the "Requisiti funzionali"
#          and "Criteri di accettazione" sections (at the start of a heading, a list item or a table row) is in
#          ONE and only one child; no child has IDs the parent lacks; every child has "Dipende da:" and
#          "Interfaccia per:" (above the plan, at line start). Children: from the arguments, in chain order, or
#          from the parent "Figlie:" line. Exit 1 = VIOLAZIONE (STOP).
#   basis of a CHILD (a spec in the same folder lists it in its "Figlie:" line): the Basis adds
#          "madre <fp>" (the parent sections above the plan), for ring k>1 "prec <fp>" (spec and plan
#          of ring k-1) and, once k-1 is closed (plan-check.sh closed), "interfaccia
#          <fp>" (the backticked files of its "Interfaccia per:" line in its last .post-tree; closed = as in
#          `closed`: fresh Finalize: IMPLEMENTED, no legacy fallback). STALE if one of the
#          recorded fields has changed; STALE (madre|prec) if the current Basis has the field and the recorded one does not;
#          with k-1 closed and no "interfaccia" recorded (plan approved while k-1 was implementing: L6), STALE
#          (touched: <file>) if ANY file cited by the plan (in backticks, :line and ::name stripped) is in
#          the touched.txt of k-1: a delta round is done with k-1 closed, UNLESS the plan recorded "citati" (approved
#          after k-1's code was reviewed: 1.9.3, S9) and the cited and interface files have the same content in k-1's
#          last .post-tree; different → STALE (citati: <first cited file in k-1's touched.txt>) or STALE (citati)
#          (none, or no .post-tree). "citati" is not in the Basis: line (State unchanged). A spec outside a chain:
#          Basis unchanged.
#   basis --citati-inizio <spec> --out <file> (1.9.3, S9; run-phase.sh at the start of a plan phase): ring k >= 2, k-1
#          not closed and already reviewed APPROVED → snapshot=<fingerprint of its Reviewed snapshot>, tree=<the
#          working tree, review-surface.sh tree>, ora=<UTC>; otherwise no file (exit 0).
#   basis --write-citati <spec> [--run-dir <dir>] (1.9.3, S9; run-phase.sh at the end of an OK plan phase): appends
#          " · citati <fp>" to the Approved basis (the files cited by the plan of k ∪ the "Interfaccia per:" files of
#          k-1: path + blob in the working tree, or ABSENT) only if EVERY plan label of <dir> has its start file, k-1
#          is not closed and has now and at every start the same APPROVED Reviewed snapshot, and the cited files have
#          the same content in every start tree and now; otherwise "Citati: non registrati — <why>", exit 0 (a citati
#          of an earlier launch is removed: fail-closed). Approval missing or STALE: exit 1, as --write-tests.
# Repository root: PLAN_CHECK_ROOT, otherwise git of the spec folder, otherwise the current folder.
#
# Invariants (see SKILL.md and the memory on the traps of markdown gates):
# - spec files are CRLF: every read strips the \r, and diff uses --strip-trailing-cr;
# - the plan section runs from "## Piano di implementazione" to "## Review implementazione" or to the end of
#   the file: an H2 inside the plan does NOT close it (it happens, e.g. spec-restyling-ui-soft);
# - everything inside a code block (``` or ~~~) does not count as structure.
#
# Languages (Maat 1.3.0): every heading and keyword the plan author WRITES is read in both forms, the
# Italian one (existing specs, approved plans) and the English one (written from 1.3.0 on): "## Implementation
# plan", "## Implementation review", "### Plan review changelog", the H3 sections, "Risk surfaces:", "[floor: …]",
# "⚠️ Surface", "static sufficient:", "⚠️ Open risk", "Children:", "Depends on:", "Interface for:", "Split:",
# FR/AC ids, the English table headers and cell words. The comparison stays exact, with the English alternative
# (no fuzzy matching). Surface tokens are mapped to the Italian canonical token at read time (surf_canon,
# CANON in the Python): every output, mutations.json included, carries the Italian token. The lines printed
# for other scripts (Recorded:, Catena:, Impronta piano:, blocco …, L2 …, rossi:, S2:, Percorso:, Scheletro:)
# do not change. For an Italian spec every output is byte for byte the one of 1.2.1. A section present in
# BOTH languages (same H2 zone, same H3, Figlie: and Children:) is a VIOLAZIONE of lint.
# Messages (Maat 1.4.0): the text for a person comes from the catalog lib/messages.tsv (msg in bash, _msg.T in
# PY2), English by default, Italian with "lingua": "it" or MAAT_LINGUA=it. The keywords VIOLAZIONE, AVVISO,
# ERRORE DURO, Percorso: leggero|pieno, Scheletro: SOPRA|SOTTO IL TETTO and S2: <word> stay Italian (the skills
# read them); only the explanation after them follows the language. NEVER through the catalog: the whole stdout of
# basis and contract (basis enters State), the keys of gen/procedura.txt, the tokens of accept, tests, rossi.json
# (esito) and the prefixes "L2 <id>: OK|NO — " and "rossi: esito=" (frozen in lib/protocol-strings.list).
#
# Tests: plan-check.test.sh (every check has its red counterproof).

set -uo pipefail
set -f

# Single vocabulary of the risk surfaces (defined in SKILL.md, Step 0). CRITICHE = those that
# trigger the verification floor and, if round 1 approves right away, the fresh-eyes gate.
SURFACES="permessi dati contratto-api import logica-condivisa distruttiva"
CRITICAL="permessi dati distruttiva"
# Backticked tokens too generic to serve as a cross-reference.
XREF_STOP=" std full min true false none null APPROVED DRAFT legacy TODO nessuna "
XREF_MAX_LINES=8
XREF_MAX_HITS=15   # a token that appears in more lines than this is noise, not a reference

# English surface token = Italian canonical token (Maat 1.3.0); "import" is the same word in both.
# The same pairs are in CANON of the Python below.
SURF_PAIRS="permissions=permessi data=dati destructive=distruttiva api-contract=contratto-api shared-logic=logica-condivisa none=nessuna"
# surf_canon <token>: the canonical (Italian) token; anything else unchanged.
surf_canon() { local p; for p in $SURF_PAIRS; do [ "${p%%=*}" = "$1" ] && { printf '%s\n' "${p#*=}"; return; }; done; printf '%s\n' "$1"; }
# surf_en <canonical token>: its English form (for the "⚠️ Surface <token>" line); anything else unchanged.
surf_en() { local p; for p in $SURF_PAIRS; do [ "${p#*=}" = "$1" ] && { printf '%s\n' "${p%%=*}"; return; }; done; printf '%s\n' "$1"; }
# Headings that exist in two languages: "<Italian>|<English>" (H2 = zone of the file, H3 = plan sections), for
# the both-languages check of lint. The readers spell the alternatives in their own regexes.
H2_PAIRS="Piano di implementazione|Implementation plan
Review implementazione|Implementation review"
H3_PAIRS="Piano di test|Test plan
Tracciabilità requisiti|Requirement traceability
File toccati|Touched files
Passi|Steps
Decisioni|Decisions
Stringhe e data-test|Strings and data-test
Changelog revisione piano|Plan review changelog"

die_usage() { echo "$(msg plan-check.usage script="$0")" >&2; exit 2; }

# annotate FILE → lines "NR<TAB>zona<TAB>infence<TAB>testo"
# zona: above | plan | changelog | review. infence=1 also on the fence lines themselves.
annotate() {
  tr -d '\r' < "$1" | awk '
    BEGIN { zone = "above"; infence = 0 }
    {
      line = $0
      isfence = (line ~ /^[ \t]*(```|~~~)/)
      if (!infence && !isfence) {
        if (zone == "above" && line ~ /^## (Piano di implementazione|Implementation plan)/) zone = "plan"
        else if ((zone == "plan" || zone == "changelog") && line ~ /^## (Review implementazione|Implementation review)/) zone = "review"
        else if (zone == "plan" && line ~ /^###[ \t]+([0-9]+\.[ \t]*)?(Changelog revisione piano|Plan review changelog)/) zone = "changelog"
        else if (zone == "changelog" && line ~ /^##?#?[ \t]/) zone = "plan"
      }
      fl = infence
      if (isfence) { infence = !infence; fl = 1 }
      printf "%d\t%s\t%d\t%s\n", NR, zone, fl, line
    }'
}

# above_norm: strips trailing spaces and trailing blank lines (stdin → stdout).
above_norm() { sed 's/[[:space:]]*$//' | awk 'NF { for (i = 0; i < b; i++) print ""; b = 0; print; next } { b++ }'; }

# test_zone: prints "NR<TAB>testo" of the lines of "### Piano di test" (outside fences), from the annotate on stdin.
test_zone() {
  awk -F'\t' '
    $2 != "plan" { if (in_t) exit; next }
    $3 == 0 && $4 ~ /^###[ \t]+([0-9]+\.[ \t]*)?(Piano di test|Test plan)/ { in_t = 1; next }
    in_t && $3 == 0 && $4 ~ /^##?#?[ \t]/ { exit }
    in_t { print $1 "\t" $4 }'
}
# A floor line is a LIST ITEM inside "### Piano di test": a mention in prose
# elsewhere ("coperto dal [pavimento: permessi] sotto") is not a second floor line.
PAV_RE='^[ \t]*([-*]|[0-9]+\.)[ \t]+\[(pavimento|floor):'
# pav_toks: "NR<TAB>token" for every "[pavimento: <s>]" / "[floor: <s>]" of the floor lines ("NR<TAB>testo" on
# stdin; every occurrence of the line, as grep -o did), token stripped and mapped to the canonical one.
pav_toks() {
  PAV="$PAV_RE" awk -v pairs="$SURF_PAIRS" '
    BEGIN { n = split(pairs, a, " "); for (i = 1; i <= n; i++) { split(a[i], kv, "="); cm[kv[1]] = kv[2] } }
    { nr = $0; sub(/\t.*$/, "", nr); t = $0; sub(/^[^\t]*\t/, "", t)
      if (t !~ ENVIRON["PAV"]) next
      while (match(t, /\[(pavimento|floor):/)) {
        x = substr(t, RSTART + RLENGTH); e = index(x, "]")
        if (!e) break
        t = substr(x, e + 1); x = substr(x, 1, e - 1)
        sub(/^[ \t]+/, "", x); sub(/[ \t]+$/, "", x)
        print nr "\t" ((x in cm) ? cm[x] : x)
      } }'
}
# An [e2e-locator: <spec>] line is the targeted e2e that the plan prescribes AT EVERY LEVEL when an e2e
# spec changes or a string/class/attribute used by its locators changes: outside the caps like the floor.
E2E_RE='^[ \t]*([-*]|[0-9]+\.)[ \t]+\[e2e-locator:'
# 1.9.3 (S8): a [dev: <ID>] item (Italian [su-dev: <ID>]) of the test plan, a DEV check: outside the cap like it
DEV_RE='^[ \t]*([-*]|[0-9]+\.)[ \t]+\[(dev|su-dev):'

# warn_line <token>: "NR<TAB>testo" of the first "⚠️ Superficie <token>" line of the plan, outside the
# fences (annotate on stdin). The token must follow "⚠️ Superficie" (markdown `, * and _ tolerated):
# a ⚠️ line on ANOTHER surface does not cover this one.
# English form (1.3.0): "⚠️ Surface <token>", the token in either language.
warn_line() {
  local en; en=$(surf_en "$1")
  awk -F'\t' '$2 == "plan" && $3 == 0 && (index($4, "⚠️ Superficie") || index($4, "⚠️ Surface")) { print $1 "\t" $4 }' \
    | grep -E "⚠️ (Superficie|Surface)[[:space:]*_\`]+($1|$en)([^[:alnum:]_-]|\$)" | head -1 || true
}
# waiver_of <text of the ⚠️ line>: the reason of the "statica sufficiente: <motivo>" (or "static sufficient:
# <reason>") waiver, or empty.
waiver_of() { printf '%s\n' "$1" | sed -En 's/.*(statica sufficiente|static sufficient):[[:space:]]*//p' | sed 's/[[:space:]]*$//'; }
# decl_of: the value of the first "Superfici a rischio:" / "Risk surfaces:" line of the plan (annotate on stdin).
decl_of() {
  awk -F'\t' '$2 == "plan" && $3 == 0 && (index($4, "Superfici a rischio:") == 1 || index($4, "Risk surfaces:") == 1) {
    sub(/^(Superfici a rischio|Risk surfaces):[ \t]*/, "", $4); print $4; exit }'
}
# declared_surfaces: the valid tokens of the declaration (annotate on stdin), canonical, space separated.
declared_surfaces() {
  local d s out=""
  d=$(decl_of)
  for s in $(printf '%s' "$d" | tr -d '`' | tr ',·;' '   ' | tr -s ' '); do
    s=$(surf_canon "$s")
    case " $SURFACES " in *" $s "*) out="$out $s" ;; esac
  done
  printf '%s\n' "$out"
}
# section_range <H3 name>: "offset=N limit=M" of the plan subsection (annotate on stdin).
section_range() {
  awk -F'\t' -v name="$1" '
    $2 != "plan" { if (s) exit; next }
    !s && $3 == 0 && $4 ~ ("^###[ \t]+([0-9]+\\.[ \t]*)?" name) { s = $1; last = $1; next }
    s && $3 == 0 && $4 ~ /^##?#?[ \t]/ { exit }
    s { last = $1 }
    END { if (s) printf "offset=%d limit=%d\n", s, last - s + 1 }'
}
# fmt2_of: 1 if the plan (annotate on stdin) has the "Plan format: 2" line outside fences, otherwise 0.
fmt2_of() { awk -F'\t' '$2 == "plan" && $3 == 0 && $4 ~ /^Plan format:[ \t]*2[ \t]*$/ { f = 1 } END { print f ? 1 : 0 }'; }

# ─────────────────────────────────────────────────────────────────────────── delta
cmd_delta() {
  [ $# -eq 2 ] || die_usage
  local base="$1" cur="$2"
  if [ ! -s "$base" ]; then echo "ERRORE DURO: $(msg plan-check.delta_no_base base="$base")"; return 1; fi
  [ -f "$cur" ] || { echo "$(msg plan-check.delta_no_cur cur="$cur")" >&2; return 2; }

  local d; d=$(diff --strip-trailing-cr "$base" "$cur")
  if [ -z "$d" ]; then echo "ERRORE DURO: $(msg plan-check.delta_empty)"; return 1; fi

  local ann; ann=$(annotate "$cur")
  local total_new total_old
  total_new=$(printf '%s\n' "$ann" | wc -l)
  total_old=$(tr -d '\r' < "$base" | wc -l)

  # Hunk → range on the current file (1-based). A pure deletion becomes the line after which it fell.
  # the text of the message reaches awk through the environment (ENVIRON: no escape processing, unlike -v)
  printf '%s\n' "$d" | PC_WHOLE="$(msg plan-check.delta_whole)" awk -v tn="$total_new" -v to="$total_old" '
    /^[0-9]+(,[0-9]+)?[acd][0-9]+(,[0-9]+)?$/ {
      match($0, /[acd]/); op = substr($0, RSTART, 1)
      split(substr($0, 1, RSTART - 1), o, ","); split(substr($0, RSTART + 1), n, ",")
      os = o[1]; oe = (2 in o) ? o[2] : o[1]
      ns = n[1]; ne = (2 in n) ? n[2] : n[1]
      if (op == "d") { chold += oe - os + 1; s = (ns < 1 ? 1 : ns); e = s + 1 }
      else { if (op == "c") chold += oe - os + 1; chnew += ne - ns + 1; s = ns; e = ne }
      s -= 2; e += 2; if (s < 1) s = 1; if (e > tn) e = tn
      rs[++k] = s; re[k] = e
    }
    END {
      if ((tn > 20 && chnew > 0.9 * tn) || (to > 20 && chold > 0.9 * to)) {
        print "ERRORE DURO: " ENVIRON["PC_WHOLE"]
        exit 1
      }
      # merges nearby ranges (distance <= 3) so as not to spend reviewer calls
      for (i = 1; i <= k; i++) {
        if (m && rs[i] <= me + 3) { if (re[i] > me) me = re[i]; continue }
        if (m) printf "range: offset=%d limit=%d\n", ms, me - ms + 1
        ms = rs[i]; me = re[i]; m = 1
      }
      if (m) printf "range: offset=%d limit=%d\n", ms, me - ms + 1
    }' > "$TMPD/ranges" || { cat "$TMPD/ranges"; return 1; }
  cat "$TMPD/ranges"

  # xref: backticked tokens of the changed lines, searched in the OTHER lines of the plan.
  awk '{ split($2, a, "="); split($3, b, "="); for (i = a[2]; i < a[2] + b[2]; i++) print i }' "$TMPD/ranges" | sort -un > "$TMPD/inrange"
  printf '%s\n' "$ann" | awk -F'\t' 'NR==FNR { r[$1] = 1; next } ($1 in r) { print $4 }' "$TMPD/inrange" - \
    | grep -o '`[^`]*`' | tr -d '`' | sort -u > "$TMPD/tokens" || true

  : > "$TMPD/cand"
  local tok hits
  while IFS= read -r tok; do
    [ -n "$tok" ] || continue
    [ ${#tok} -le 60 ] || continue
    case "$XREF_STOP" in *" $tok "*) continue ;; esac
    if ! printf '%s' "$tok" | grep -q '[/._(:]' && ! printf '%s' "$tok" | grep -q '[a-z][A-Z]' && [ ${#tok} -lt 6 ]; then continue; fi
    printf '%s\n' "$ann" | awk -F'\t' -v t="$tok" 'NR==FNR { r[$1] = 1; next }
      $2 == "plan" && !($1 in r) && index($4, t) { print $1 }' "$TMPD/inrange" - > "$TMPD/hits"
    hits=$(wc -l < "$TMPD/hits")
    [ "$hits" -gt 0 ] && [ "$hits" -le "$XREF_MAX_HITS" ] || continue
    while IFS= read -r ln; do printf '%d\t%d\t%s\n' "$hits" "$ln" "$tok" >> "$TMPD/cand"; done < "$TMPD/hits"
  done < "$TMPD/tokens"
  # rarest first; a single line per line number; cap XREF_MAX_LINES
  sort -t$'\t' -k1,1n -k2,2n "$TMPD/cand" | PC_LINE="$(msg plan-check.xref_line)" awk -F'\t' -v max="$XREF_MAX_LINES" '!seen[$2]++ { print "xref: " ENVIRON["PC_LINE"] " " $2 " (" $3 ")"; if (++n >= max) exit }'
  return 0
}

# ─────────────────────────────────────────────────────────────────────────── lint
cmd_lint() {
  local spec="" base=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --baseline) [ $# -ge 2 ] || die_usage; base="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  local rc=0 ann; ann=$(annotate "$spec")
  viol() { echo "VIOLAZIONE: $*"; rc=1; }
  warn() { echo "AVVISO: $*"; }

  if ! printf '%s\n' "$ann" | awk -F'\t' '$2 != "above" { f = 1 } END { exit !f }'; then
    viol "$(msg plan-check.no_plan)"; return 1
  fi

  # Status lines: a single anchored occurrence in the plan (changelog included), outside fences.
  local lit l2 n ln prev=""
  for lit in "Plan status:" "Test level:" "Superfici a rischio:"; do
    # l2: the English form of the literal (the same literal when it is already English)
    l2=$lit; [ "$lit" = "Superfici a rischio:" ] && l2="Risk surfaces:"
    n=$(printf '%s\n' "$ann" | awk -F'\t' -v l="$lit" -v l2="$l2" '($2 == "plan" || $2 == "changelog") && $3 == 0 && (index($4, l) == 1 || index($4, l2) == 1)' | wc -l)
    if [ "$n" -gt 1 ]; then viol "$(msg plan-check.lit_dup lit="$lit" n="$n")"
    elif [ "$n" -eq 0 ]; then warn "$(msg plan-check.lit_missing lit="$lit")"
    fi
    ln=$(printf '%s\n' "$ann" | awk -F'\t' -v l="$lit" -v l2="$l2" '$2 == "plan" && $3 == 0 && (index($4, l) == 1 || index($4, l2) == 1) { print $1; exit }')
    if [ -n "$prev" ] && [ -n "$ln" ] && [ "$ln" -ne $((prev + 1)) ]; then warn "$(msg plan-check.lit_not_next lit="$lit")"; fi
    [ -n "$ln" ] && prev="$ln"
    # In the changelog the literal must not be quoted even mid-line: that is where the duplicate comes from.
    if printf '%s\n' "$ann" | awk -F'\t' -v l="$lit" -v l2="$l2" '$2 == "changelog" && (index($4, l) > 1 || index($4, l2) > 1) { f = 1 } END { exit !f }'; then
      warn "$(msg plan-check.lit_changelog lit="$lit")"
    fi
  done

  # Approved basis: written at approval (written by the skill, never by hand); only one.
  n=$(printf '%s
' "$ann" | awk -F'	' '($2 == "plan" || $2 == "changelog") && $3 == 0 && index($4, "Approved basis:") == 1' | wc -l)
  if [ "$n" -gt 1 ]; then viol "$(msg plan-check.basis_dup n="$n")"
  elif [ "$n" -eq 0 ] && printf '%s
' "$ann" | awk -F'	' '$2 == "plan" && $3 == 0 && $4 ~ /^Plan status:[ 	]*APPROVED/ { f = 1 } END { exit !f }'; then
    warn "$(msg plan-check.basis_legacy)"
  fi

  # Declared surfaces: vocabulary tokens only (backticks are tolerated, notes are not).
  # English tokens (Risk surfaces: permissions, none…) are mapped to the canonical ones (surf_canon).
  local decl; decl=$(printf '%s\n' "$ann" | decl_of)
  local declared="" s sc nnone=0 ntok=0
  if [ -n "$decl" ]; then
    for s in $(printf '%s' "$decl" | tr -d '`' | tr ',·;' '   ' | tr -s ' '); do
      ntok=$((ntok + 1))
      sc=$(surf_canon "$s")
      case " $SURFACES " in
        *" $sc "*) declared="$declared $sc" ;;
        *) if [ "$sc" = "nessuna" ]; then nnone=1
           else viol "$(msg plan-check.surf_unknown s="$s" surfaces="$SURFACES")"; fi ;;
      esac
    done
    [ "$nnone" -eq 1 ] && [ "$ntok" -gt 1 ] && viol "$(msg plan-check.surf_none_mixed)"
  fi

  # Floor: list item in "### Piano di test", on a CRITICAL and DECLARED surface, one per surface.
  local tz; tz=$(printf '%s\n' "$ann" | test_zone)
  local pav; pav=$(printf '%s\n' "$tz" | pav_toks | cut -f2)
  if [ -n "$pav" ]; then
    while IFS= read -r s; do
      case " $CRITICAL " in *" $s "*) ;; *) viol "$(msg plan-check.floor_not_critical s="$s" critical="$CRITICAL")" ;; esac
      case " $declared " in *" $s "*) ;; *) viol "$(msg plan-check.floor_undeclared s="$s")" ;; esac
    done <<< "$pav"
    printf '%s\n' "$pav" | sort | uniq -d | while IFS= read -r s; do echo "VIOLAZIONE: $(msg plan-check.floor_dup s="$s")"; done
    printf '%s\n' "$pav" | sort | uniq -d | grep -q . && rc=1
  fi
  # Declared critical surface with neither a floor nor a ⚠️ line that NAMES it: AVVISO (L3 judges it).
  # A ⚠️ line on another surface does not cover it. Waiver ("statica sufficiente:") without a reason or
  # broken across lines: AVVISO — downstream `contract` would read it as an obligation.
  local wl wn wt nxt
  for s in $declared; do
    case " $CRITICAL " in *" $s "*) ;; *) continue ;; esac
    printf '%s\n' "$pav" | grep -qx "$s" && continue
    wl=$(printf '%s\n' "$ann" | warn_line "$s")
    if [ -z "$wl" ]; then
      warn "$(msg plan-check.critical_uncovered s="$s" s="$s" s="$s")"
      continue
    fi
    wn=${wl%%$'\t'*}; wt=${wl#*$'\t'}
    if printf '%s\n' "$wt" | grep -Eq '(statica sufficiente|static sufficient):' && [ -z "$(waiver_of "$wt")" ]; then
      warn "$(msg plan-check.waiver_no_reason wn="$wn")"
    fi
    nxt=$(printf '%s\n' "$ann" | awk -F'\t' -v n=$((wn + 1)) '$1 == n { print $4; exit }')
    if printf '%s\n' "$nxt" | grep -Eq '^[[:space:]]*(—|-)?[[:space:]]*(statica|sufficiente|static[[:space:]]+sufficient)'; then
      warn "$(msg plan-check.waiver_wrapped wn="$wn" s="$s")"
    fi
  done

  # targeted e2e by locator: at most 2 (beyond that, a ⚠️ line and the regression-watch).
  local ne2e; ne2e=$(printf '%s\n' "$tz" | cut -f2- | grep -cE "$E2E_RE" || true)
  [ "${ne2e:-0}" -le 2 ] || warn "$(msg plan-check.e2e_cap n="$ne2e")"
  # 1.9.3 (S8): the [dev: <ID>] items (Italian [su-dev: <ID>]) of the test plan, DEV checks of the remote verification:
  # at most 3, each with red if:/rosso se: and an <ID> that is a requirement of the spec or a test (Tn) of the plan
  local dvl dvn dvid dvt dvids
  dvl=$(printf '%s\n' "$tz" | DVR="$DEV_RE" awk '{ t = $0; sub(/^[^\t]*\t/, "", t); if (t ~ ENVIRON["DVR"]) print }')
  if [ -n "$dvl" ]; then
    dvids=" $(req_ids "$spec" | tr '\n' ' ') $(printf '%s\n' "$tz" | cut -f2- | sed -nE 's/^[[:space:]]*\|[[:space:]]*[*_`]*(T[0-9]+)[*_`]*[[:space:]]*\|.*/\1/p' | tr '\n' ' ') "
    [ "$(printf '%s\n' "$dvl" | grep -c .)" -le 3 ] || viol "$(msg plan-check-193.dev_lint_cap n="$(printf '%s\n' "$dvl" | grep -c .)")"
    while IFS=$'\t' read -r dvn dvt; do
      dvid=$(printf '%s\n' "$dvt" | sed -nE 's/^[[:space:]]*([-*]|[0-9]+\.)[[:space:]]+\[(dev|su-dev):[[:space:]]*([^]]*[^][:space:]])[[:space:]]*\].*/\3/p')
      case "$dvids" in *" $dvid "*) ;; *) viol "$(msg plan-check-193.dev_lint_id n="$dvn" id="$dvid")" ;; esac
      printf '%s\n' "$dvt" | grep -Eq '(red if|rosso se):' || viol "$(msg plan-check-193.dev_lint_red n="$dvn" id="$dvid")"
    done <<< "$dvl"
  fi

  # Length of "### Piano di test" relative to the level (AVVISO: L3 judges it, here it is measured).
  # Not counted: blank lines, floor lines, [e2e-locator: lines and ⚠️ lines: outside the cap.
  local lvl; lvl=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Test level:") == 1 { sub(/^Test level:[ \t]*/, "", $4); sub(/[ \t].*$/, "", $4); print $4; exit }')
  if printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && $4 ~ /^###[ \t]+([0-9]+\.[ \t]*)?(Piano di test|Test plan)/ { f = 1 } END { exit !f }'; then
    # Format 2: header and separator of the test table and the "⚠️ Rischio aperto" lines do not count.
    local f2; f2=$(printf '%s\n' "$ann" | fmt2_of)
    local tlen; tlen=$(printf '%s\n' "$tz" | cut -f2- | grep -vE "$PAV_RE" | grep -vE "$E2E_RE" | grep -vE "$DEV_RE" | grep -vE '⚠️ (Superficie|Surface)' \
      | { if [ "$f2" = 1 ]; then grep -vE '^[[:space:]]*\|[[:space:]]*(ID[[:space:]]*\||:?-)' | grep -vE '⚠️ (Rischio aperto|Open risk)'; else cat; fi; } \
      | grep -c '[^[:space:]]' || true)
    case "$lvl" in
      min) [ "$tlen" -le 1 ] || warn "$(msg plan-check.testplan_min n="$tlen")" ;;
      std) [ "$tlen" -le 15 ] || warn "$(msg plan-check.testplan_std n="$tlen")" ;;
    esac
  fi

  # The same section in BOTH languages (1.3.0): e.g. an author who added the English heading next to the
  # existing Italian one. The readers would take only one of the two: VIOLAZIONE. H2 zones of the file and H3
  # sections of the plan, outside fences; "Figlie:" and "Children:" above the plan.
  local dup
  dup=$(printf '%s\n' "$ann" | H2P="$H2_PAIRS" H3P="$H3_PAIRS" PC_IN="$(msg plan-check.dup_in_plan)" PC_ABOVE="$(msg plan-check.dup_above_plan)" awk -F'\t' '
    BEGIN { n2 = split(ENVIRON["H2P"], h2, "\n"); n3 = split(ENVIRON["H3P"], h3, "\n") }
    $3 != 0 { next }
    { for (i = 1; i <= n2; i++) { split(h2[i], p, "|"); if (index($4, "## " p[1]) == 1) a2[i]++; if (index($4, "## " p[2]) == 1) b2[i]++ } }
    ($2 == "plan" || $2 == "changelog") && $4 ~ /^###[ \t]/ { t = $4; sub(/^###[ \t]+([0-9]+\.[ \t]*)?/, "", t)
      for (i = 1; i <= n3; i++) { split(h3[i], p, "|"); if (index(t, p[1]) == 1) a3[i]++; if (index(t, p[2]) == 1) b3[i]++ } }
    $2 == "above" && index($4, "Figlie:") == 1 { fi++ }
    $2 == "above" && index($4, "Children:") == 1 { ch++ }
    END {
      for (i = 1; i <= n2; i++) if (a2[i] && b2[i]) { split(h2[i], p, "|"); print "## " p[1] "\t## " p[2] "\t" }
      for (i = 1; i <= n3; i++) if (a3[i] && b3[i]) { split(h3[i], p, "|"); print "### " p[1] "\t### " p[2] "\t " ENVIRON["PC_IN"] }
      if (fi && ch) print "Figlie:\tChildren:\t " ENVIRON["PC_ABOVE"]
    }')
  local it en where
  while IFS=$'\t' read -r it en where; do
    [ -n "$it" ] && viol "$(msg plan-check.dup_lang it="$it" en="$en" where="$where")"
  done <<< "$dup"

  # Size request (1.7.0, fact F14 of `taglia`): optional, at most one, and only full (piena): the plan author may
  # ask for MORE weight, never less (R3), so any other value is a VIOLAZIONE.
  local sr nsr srv
  sr=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && (index($4, "Size request:") == 1 || index($4, "Taglia richiesta:") == 1) { print $4 }')
  nsr=$(printf '%s' "$sr" | grep -c . || true)
  if [ "${nsr:-0}" -gt 1 ]; then viol "$(msg plan-check-170.size_request_dup n="$nsr")"
  elif [ "${nsr:-0}" -eq 1 ]; then
    srv=$(printf '%s\n' "$sr" | sed -E 's/^(Size request|Taglia richiesta):[[:space:]]*//; s/[^A-Za-z].*$//' | tr 'A-Z' 'a-z')
    case $srv in full|piena) ;; *) viol "$(msg plan-check-170.size_request_bad v="$srv")" ;; esac  # TAGLIA-RICHIESTA
  fi

  # With baseline: the spec above the plan and the implementation review must not be touched.
  if [ -n "$base" ]; then
    [ -f "$base" ] || { echo "$(msg plan-check.lint_no_base base="$base")" >&2; return 2; }
    local bann; bann=$(annotate "$base")
    local b_above c_above b_rev c_rev
    # Trailing spaces and blank lines at the END of the part above the plan do not count: the blank line before
    # "## Piano di implementazione" is added by whoever writes the plan, not by whoever wrote the spec.
    b_above=$(printf '%s\n' "$bann" | awk -F'\t' '$2 == "above" { print $4 }' | above_norm | sha256sum)
    c_above=$(printf '%s\n' "$ann"  | awk -F'\t' '$2 == "above" { print $4 }' | above_norm | sha256sum)
    [ "$b_above" = "$c_above" ] || viol "$(msg plan-check.above_changed)"
    b_rev=$(printf '%s\n' "$bann" | awk -F'\t' '$2 == "review" { print $4 }' | sha256sum)
    c_rev=$(printf '%s\n' "$ann"  | awk -F'\t' '$2 == "review" { print $4 }' | sha256sum)
    [ "$b_rev" = "$c_rev" ] || viol "$(msg plan-check.review_changed)"
  fi

  [ $rc -eq 0 ] && echo "lint: OK"
  return $rc
}

# ─────────────────────────────────────────────────────────────────────────── contract
# The verification contract of the plan, as /implementation-review-cycle consumes it: a single parser for
# both sides, so that level, surfaces and obligations are not re-derived by hand downstream.
cmd_contract() {
  [ $# -eq 1 ] && [ -f "$1" ] || die_usage
  local ann; ann=$(annotate "$1")
  if ! printf '%s\n' "$ann" | awk -F'\t' '$2 != "above" { f = 1 } END { exit !f }'; then
    echo "nessuna sezione '## Piano di implementazione' (fuori dai blocchi di codice)"; return 1
  fi
  local st n lvl decl s pl wl wn wt why r
  st=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Plan status:") == 1 { print $4; exit }')
  echo "${st:-Plan status: (assente)}"
  n=$(printf '%s\n' "$ann" | awk -F'\t' '($2 == "plan" || $2 == "changelog") && $3 == 0 && index($4, "Test level:") == 1' | wc -l)
  lvl=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Test level:") == 1 { sub(/^Test level:[ \t]*/, "", $4); sub(/[ \t].*$/, "", $4); print $4; exit }')
  # n also counts the changelog (where the literal is a duplicate), lvl only the plan: a line that
  # lives only in the changelog is not a level.
  if [ "$n" -eq 0 ] || { [ "$n" -eq 1 ] && [ -z "$lvl" ]; }; then echo "Test level: legacy (assente)"
  elif [ "$n" -gt 1 ]; then echo "Test level: legacy (duplicata: $n)"
  else echo "Test level: $lvl"; fi
  # The declaration as written (an English one too: the consumer is a model); the checks below use the
  # canonical tokens.
  decl=$(printf '%s\n' "$ann" | decl_of)
  echo "Superfici a rischio: ${decl:-(assente)}"
  local tz; tz=$(printf '%s\n' "$ann" | test_zone)
  for s in $(printf '%s\n' "$ann" | declared_surfaces); do
    case " $CRITICAL " in *" $s "*) ;; *) continue ;; esac
    # the text up to the first TAB, as awk $2 read it before pav_toks
    pl=$(printf '%s\n' "$tz" | cut -f1,2 | pav_toks | awk -F'\t' -v s="$s" '$2 == s { print $1; exit }')
    if [ -n "$pl" ]; then echo "Pavimento: $s (riga $pl)"; continue; fi
    wl=$(printf '%s\n' "$ann" | warn_line "$s")
    if [ -z "$wl" ]; then echo "Obbligo: $s — né pavimento né ⚠️"; continue; fi
    wn=${wl%%$'\t'*}; wt=${wl#*$'\t'}
    why=$(waiver_of "$wt")
    if [ -n "$why" ]; then echo "Statica sufficiente: $s — $why (riga $wn)"
    else echo "Obbligo: $s — ⚠️ senza deroga (riga $wn)"; fi
  done
  # Format 2: the "⚠️ Rischio aperto" lines (defect found late, with an assigned test) are risk focuses too.
  local f2; f2=$(printf '%s\n' "$ann" | fmt2_of)
  printf '%s\n' "$ann" | awk -F'\t' -v f2="$f2" '$2 == "plan" && $3 == 0 && (index($4, "⚠️ Superficie") || index($4, "⚠️ Surface") || (f2 == 1 && (index($4, "⚠️ Rischio aperto") || index($4, "⚠️ Open risk")))) {
    t = $4; sub(/^[ \t]*([-*][ \t]+)?/, "", t); print "Rischio: riga " $1 " — " t }'
  # the output keys stay Italian (read by the skills); the headings are read in both languages
  r=$(printf '%s\n' "$ann" | section_range "(Piano di test|Test plan)"); echo "Piano di test: ${r:-assente}"
  r=$(printf '%s\n' "$ann" | section_range "(Tracciabilità requisiti|Requirement traceability)"); echo "Tracciabilità requisiti: ${r:-assente}"
  [ "$f2" = 1 ] && echo "Plan format: 2"
  return 0
}

# ─────────────────────────────────────────────────────────────────────────── basis
# The plan approval bound to what it approved. Two fingerprints (sha256, 12 characters):
#   spec = the sections above "## Piano di implementazione" (as in lint --baseline: trailing spaces and
#          blank lines do not count);
#   plan = the plan BODY: without the changelog (notes and metric line are written after approval)
#          and without the "Approved basis:" line itself. Code blocks count.
# CRs stripped, trailing spaces stripped. The implementation review does not count: it is written later, by someone else.
# At approval the skill writes "Approved basis: spec <fp> · plan <fp>"; /implementation-review-cycle
# records the same two fingerprints as "Reviewed contract:". Missing line → LEGACY (no check).
# Declared limits: an indented or deleted "Approved basis:" line makes the plan LEGACY (lint warns
# on APPROVED without the line); text under a #### heading after the changelog counts as changelog; the
# changelog notes (optional) are not in the fingerprint.
full_line() { sed 's/^[^\t]*\t[^\t]*\t[^\t]*\t//'; }   # the whole line: $4 would stop at the first TAB
basis_of() {
  local s p
  s=$(printf '%s\n' "$1" | awk -F'\t' '$2 == "above"' | full_line | above_norm | sha256sum | cut -c1-12)
  p=$(printf '%s\n' "$1" | awk -F'\t' '$2 == "plan" && !($3 == 0 && index($4, "Approved basis:") == 1)' | full_line | above_norm | sha256sum | cut -c1-12)
  printf 'spec %s · plan %s\n' "$s" "$p"
}
# ─────────────────────────────────────────────────────────────────────────── chains (harness-pt12)
# head_val <file> <letterale> [<English letterale>]: the value of the first "<letterale> …" line above the plan,
# outside fences; with two literals the first line that has either wins (Figlie:/Children:, 1.3.0).
head_val() { annotate "$1" | awk -F'\t' -v l="$2" -v l2="${3:-$2}" '$2 != "above" { exit }
  $3 == 0 && (index($4, l) == 1 || index($4, l2) == 1) { k = (index($4, l) == 1) ? l : l2; v = substr($4, length(k) + 1); gsub(/^[ \t]+|[ \t]+$/, "", v); print v; exit }'; }
# figlie_of <madre>: the names (without .md) of the "Figlie:" (or "Children:") line, in chain order, one per line.
figlie_of() { head_val "$1" "Figlie:" "Children:" | grep -o 'spec-[A-Za-z0-9._-]*' | sed 's/\.md$//; s/\.$//' || true; }
# req_ids <file>: the IDs (RF<n>, CA<n>, and since 1.3.0 FR<n>, AC<n>; also dotted) DEFINED in "Requisiti
# funzionali" / "Functional requirements" and "Criteri di accettazione" / "Acceptance criteria" above the plan,
# outside fences: at the start of a heading, a list item or a table row (the first one on the line). Unique, in
# order. RF1 and FR1 are DISTINCT ids (no alias): a child uses the id family of its mother.
req_ids() {
  annotate "$1" | awk -F'\t' '
    $2 != "above" { exit }
    $3 == 1 { next }
    $4 ~ /^##[ \t]/ { s = $4; sub(/^##[ \t]+([0-9]+\.[ \t]*)?/, "", s); s = tolower(s)
      on = (index(s, "requisiti funzionali") == 1 || index(s, "criteri di accettazione") == 1 ||
        index(s, "functional requirements") == 1 || index(s, "acceptance criteria") == 1); next }
    on && match($4, /^(###+[ \t]+|[ \t]*([-*]|[0-9]+\.)[ \t]+|[ \t]*\|[ \t]*)?[*_`]*(RF|CA|FR|AC)[0-9]+(\.[0-9]+)*/) {
      x = substr($4, RSTART, RLENGTH); match(x, /(RF|CA|FR|AC)[0-9]+(\.[0-9]+)*$/); id = substr(x, RSTART)
      if (!(id in seen)) { seen[id] = 1; print id } }'
}
# madre_of <spec>: "<madre><TAB><k><TAB><n><TAB><precedente|->" if a spec in the same folder lists this one
# in its "Figlie:" (or "Children:") line (the first one, in name order); otherwise nothing.
madre_of() {
  local d b m k
  d=$(dirname "$1"); b=$(basename "$1" .md)
  while IFS= read -r m; do
    [ -n "$m" ] && [ "$(basename "$m" .md)" != "$b" ] || continue
    figlie_of "$m" > "$TMPD/figlie"
    k=$(grep -nxF -- "$b" "$TMPD/figlie" | head -1 | cut -d: -f1)
    [ -n "$k" ] || continue
    printf '%s\t%s\t%s\t%s\n' "$m" "$k" "$(grep -c . "$TMPD/figlie")" \
      "$(if [ "$k" -gt 1 ]; then printf '%s/%s.md' "$d" "$(sed -n "$((k - 1))p" "$TMPD/figlie")"; else printf -- -; fi)"
    return 0
  done < <(find "$d" -maxdepth 1 -type f -name 'spec-*.md' -exec grep -lE '^(Figlie|Children):' {} + 2>/dev/null | LC_ALL=C sort)
}
# closed_why <spec>: prints why the ring is NOT closed (nothing = closed). A single criterion, also used by
# cycle-state.sh (plan-check.sh closed): Review status APPROVED, Feature status IMPLEMENTED and a FRESH
# "Finalize: IMPLEMENTED — snapshot <x12> — … · <ora UTC>" line, with the finalize_gap rules of cycle-state.sh:
# <x12> = fingerprint of the current "Reviewed snapshot:" and a time not older than the last launched review
# (<run-dir>/log/<n>-*review*.jsonl). No legacy fallback: without Finalize the ring is open. 1.9.3 (S4): then the code
# of the ring, as the driver computes it (closed_code).
closed_why() {
  local sec rs fs fz snap fs12 now ts rl rt run="${1%.md}.run"
  sec=$(tr -d '\r' < "$1" | awk '{ isf = ($0 ~ /^[ \t]*(```|~~~)/) } isf { inf = !inf; next } inf { next }
    !r && /^## (Review implementazione|Implementation review)/ { r = 1; next } r { print }')
  rs=$(printf '%s\n' "$sec" | sed -n 's/^Review status:[[:space:]]*//p' | head -1)
  fs=$(printf '%s\n' "$sec" | sed -n 's/^Feature status:[[:space:]]*//p' | head -1)
  fz=$(printf '%s\n' "$sec" | sed -n 's/^Finalize:[[:space:]]*//p' | head -1)
  snap=$(printf '%s\n' "$sec" | sed -n 's/^Reviewed snapshot:[[:space:]]*//p' | head -1)
  case "$rs" in APPROVED*) ;; *) echo "Review status ${rs:-(assente)}"; return ;; esac
  local want=IMPLEMENTED   # 1.9.3 (S8): with closed --dev-pendente ($2 = dev) a DEV_PENDING ring too, its own rules below
  case "$fs" in IMPLEMENTED*) ;; DEV_PENDING*) if [ "${2:-}" = dev ]; then want=DEV_PENDING; else echo "Feature status $fs"; return; fi ;;
    *) echo "Feature status ${fs:-(assente)}"; return ;; esac
  case "$fz" in "$want"*) ;; "") echo "$(msg plan-check.closed_no_finalize)"; return ;; *) echo "Finalize: $fz"; return ;; esac
  fs12=$(printf '%s\n' "$fz" | sed -n 's/.*snapshot \([0-9a-f]\{12\}\).*/\1/p' | head -1)
  now=$(printf '%s' "$snap" | tr -s ' \t' '  ' | sed 's/^ //; s/ $//' | tr -d '\n' | sha256sum | cut -c1-12)
  [ -n "$fs12" ] && [ "$fs12" = "$now" ] || { echo "$(msg plan-check.closed_other_snap fs="${fs12:-$(msg plan-check.closed_no_fp)}")"; return; }
  ts=$(printf '%s\n' "$fz" | grep -o '[0-9]\{4\}-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z' | tail -1)
  ts=$( [ -n "$ts" ] && date -u -d "$ts" +%s 2>/dev/null )
  [ -n "$ts" ] || { echo "$(msg plan-check.closed_no_time)"; return; }
  rl=$(ls "$run/log" 2>/dev/null | sed -n 's/^\([0-9][0-9]*-[^.]*review[^.]*\)\.jsonl$/\1/p' | sort -t- -k1,1n | tail -1)
  if [ -n "$rl" ]; then
    rt=$(date -r "$run/log/$rl.jsonl" +%s 2>/dev/null)
    [ -n "$rt" ] && [ "$ts" -ge "$rt" ] || { echo "$(msg plan-check.closed_older rl="$rl")"; return; }
  fi
  if [ "$want" = DEV_PENDING ]; then   # S8 D0 at the call: the contract of the review = the current Basis, code FRESH
    local rc12 cur12
    rc12=$(printf '%s\n' "$sec" | sed -n 's/^Reviewed contract:[[:space:]]*//p' | head -1 | grep -o 'spec [0-9a-f]\{12\}\|plan [0-9a-f]\{12\}')
    cur12=$(basis_of "$(annotate "$1")" | grep -o 'spec [0-9a-f]\{12\}\|plan [0-9a-f]\{12\}')
    [ "$(printf '%s\n' "$rc12" | grep -c .)" = 2 ] && [ "$rc12" = "$cur12" ] || { echo "$(msg plan-check-193.closed_dev_contract)"; return; }
    closed_code "$1" fresh; return
  fi
  closed_code "$1"
}
# closed_code <spec> (1.9.3, S4): the code of the ring, from `driver.py codice` (FIC_DRIVER_PY or the driver next to this
# script): the single function of the driver's row 13 (the ring's base, the files of the previous rings, the final tree
# of a ring whose successor started). FRESH or LEGACY = closed; STALE, UNKNOWN, no Python or a failed driver = open.
closed_code() {
  local drv out rc c p
  need_py >/dev/null 2>&1 || { echo "$(msg plan-check-193.closed_no_driver why="$(msg plan-check.no_python)")"; return; }
  drv=${FIC_DRIVER_PY:-$PC_HERE/driver.py}
  drv=$(maat_cygm "$drv" 2>/dev/null || printf '%s' "$drv")
  out=$("$FIC_PY" "$drv" codice "$(maat_cygm "$1" 2>/dev/null || printf '%s' "$1")" 2>&1); rc=$?
  out=${out//$'\r'/}
  c=$(printf '%s\n' "$out" | sed -n 's/^Code: //p' | head -1)
  case "$rc/$c" in
    0/FRESH) return 0 ;;
    0/LEGACY) [ "${2:-}" = fresh ] || return 0; echo "$(msg plan-check-193.closed_code code="$c" p=-)" ;;   # S8: FRESH only
    0/STALE|0/UNKNOWN|0/n/a)
      p=$(printf '%s\n' "$out" | grep -m1 $'\t' | cut -f2-)
      echo "$(msg plan-check-193.closed_code code="$c" p="${p:--}")" ;;
    *) echo "$(msg plan-check-193.closed_no_driver why="driver.py codice: exit $rc$(printf '%s\n' "$out" | tail -1 | sed 's/^./ — &/')")" ;;
  esac
}
closed_of() { [ -z "$(closed_why "$1")" ]; }
cmd_closed() {
  local sp="" dv=""   # 1.9.3 (S8): --dev-pendente, a fresh DEV_PENDING ring = exit 5 (closed with DEV pending)
  while [ $# -gt 0 ]; do
    case "$1" in --dev-pendente) dv=dev ;; -*) die_usage ;; *) [ -z "$sp" ] || die_usage; sp=$1 ;; esac; shift
  done
  [ -n "$sp" ] && [ -f "$sp" ] || die_usage
  set -- "$sp"
  local w; w=$(closed_why "$1" "$dv")
  if [ -z "$w" ] && [ -n "$dv" ] && tr -d '\r' < "$1" | awk '{ isf = ($0 ~ /^[ \t]*(```|~~~)/) } isf { inf = !inf; next } inf { next }
    !r && /^## (Review implementazione|Implementation review)/ { r = 1; next } r' | grep -m1 '^Feature status:' | grep -q 'DEV_PENDING'; then
    echo "$(msg plan-check-193.closed_dev)"; return 5
  fi
  if [ -z "$w" ]; then echo "$(msg plan-check.closed_yes)"; return 0; fi
  echo "$(msg plan-check.closed_no w="$w")"; return 1
}
# dev <spec> (1.9.3; S8, point 1 — read-only): the DEV items of the plan, frozen by its fingerprint, one line
# «dev: <token> — <the list item>»: every [e2e-locator: <e2e spec>] item of the plan (token e2e:<e2e spec>) and every
# item of the test plan marked [dev: <ID>] (Italian [su-dev: <ID>]; token dev:<ID>), outside the fences. Nothing
# printed = no DEV item. Exit 0; no plan section: 1. finalize.sh promotes a NEEDS_VERIFICATION only when it is empty.
cmd_dev() {
  [ $# -eq 1 ] && [ -f "$1" ] || die_usage
  local ann; ann=$(annotate "$1")
  has_plan_section "$ann" || { echo "nessuna sezione '## Piano di implementazione' (fuori dai blocchi di codice)"; return 1; }
  printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0' | full_line \
    | sed -nE 's/^[[:space:]]*(([-*]|[0-9]+\.)[[:space:]]+\[e2e-locator:[[:space:]]*([^]]*[^][:space:]])[[:space:]]*\].*)$/dev: e2e:\3 — \1/p'
  printf '%s\n' "$ann" | awk -F'\t' '$3 == 0' | test_zone | cut -f2- \
    | sed -nE 's/^[[:space:]]*(([-*]|[0-9]+\.)[[:space:]]+\[(dev|su-dev):[[:space:]]*([^]]*[^][:space:]])[[:space:]]*\].*)$/dev: dev:\4 — \1/p'
  return 0
}
# last_post_tree <run-dir>: the tree of the last .post-tree (highest number label), or nothing.
last_post_tree() {
  local l; l=$(ls "$1/log" 2>/dev/null | sed -n 's/^\([0-9][0-9]*-[^.]*\)\.post-tree$/\1/p' | sort -t- -k1,1n | tail -1)
  [ -n "$l" ] && tr -d '\r\n ' < "$1/log/$l.post-tree"
}
# code_paths: the backticked paths of the lines on stdin (with a /), without ::name and :line. 1.9.3 (N2-c.5): the spans
# are read by toks of the plan parser (double-backtick spans as CommonMark, an unpaired backtick is text); a line that the
# two readings read differently (a backslash-escaped backtick inside a single-backtick span) is refused: exit 1, no path
# (a path could disappear or change). Exit 2 without Python. The callers treat a non-zero exit as STALE.
code_paths() { need_py || return 2; "$FIC_PY" -I "$TMPD/plan_check_f2.py" code_paths; }
# iface_fp <previous spec> <tree> <root>: fingerprint of the files of its "Interfaccia per:" (or "Interface
# for:") line in that tree
# (path + blob, or ABSENT); nothing if the line names no files; exit 1 if the line cannot be read (code_paths).
iface_fp() {
  local l p out=""
  l=$(head_val "$1" "Interfaccia per:" "Interface for:" | code_paths) || return 1   # IFACE-ILLEGGIBILE
  [ -n "$l" ] || return 0
  while IFS= read -r p; do
    out="$out$p $(git -C "$3" rev-parse -q --verify "$2:$p" 2>/dev/null || echo ABSENT)
"
  done <<< "$l"
  printf '%s' "$out" | sha256sum | cut -c1-12
}
# ─── 1.9.3 (S9): the cited files of the plan of ring k, recorded at approval ("citati", L6)
# rev_snap <spec>: the fingerprint of the "Reviewed snapshot:" of its implementation review (as closed_why and finalize
# compute it), only with Review status APPROVED and a non-empty snapshot; nothing otherwise.
rev_snap() {
  local sec rs snap
  sec=$(tr -d '\r' < "$1" | awk '{ isf = ($0 ~ /^[ \t]*(```|~~~)/) } isf { inf = !inf; next } inf { next }
    !r && /^## (Review implementazione|Implementation review)/ { r = 1; next } r { print }')
  rs=$(printf '%s\n' "$sec" | sed -n 's/^Review status:[[:space:]]*//p' | head -1)
  snap=$(printf '%s\n' "$sec" | sed -n 's/^Reviewed snapshot:[[:space:]]*//p' | head -1)
  case "$rs" in APPROVED*) ;; *) return 0 ;; esac
  [ -n "$snap" ] || return 0
  printf '%s' "$snap" | tr -s ' \t' '  ' | sed 's/^ //; s/ $//' | tr -d '\n' | sha256sum | cut -c1-12
}
# cited_set <spec k> <spec k-1>: the set P, sorted and unique: the paths of the plan zone of k (fences skipped, as the L6
# rule reads them) ∪ the paths of the "Interfaccia per:" line of k-1. Exit 1 if code_paths refuses a line.
cited_set() {
  local a b
  a=$(annotate "$1" | awk -F'\t' '$2 == "plan" && $3 == 0' | full_line | code_paths) || return 1
  b=$(head_val "$2" "Interfaccia per:" "Interface for:" | code_paths) || return 1
  printf '%s\n%s\n' "$a" "$b" | grep -v '^$' | LC_ALL=C sort -u
  return 0
}
# cited_fp_tree <tree> <root> (P on stdin): fingerprint of the lines "<p> <object in the tree, or ABSENT>"; exit 1 if
# the tree is not an object of the repository (never a fingerprint of "everything ABSENT").
cited_fp_tree() {
  local p out=""
  [ -n "$1" ] && git -C "$2" cat-file -e "$1^{tree}" 2>/dev/null || return 1
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    out="$out$p $(git -C "$2" rev-parse -q --verify "$1:$p" 2>/dev/null || echo ABSENT)
"
  done
  printf '%s' "$out" | sha256sum | cut -c1-12
}
# cited_fp_wt <root> (P on stdin): the same lines on the working tree, the blob by git hash-object (the filters of git
# add: the blob the .post-tree would have), ABSENT if the path does not exist; exit 1 for a path that is not a regular
# file (a folder, a broken link).
cited_fp_wt() {
  local p b out=""
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    if [ ! -e "$1/$p" ] && [ ! -L "$1/$p" ]; then b=ABSENT
    elif [ -f "$1/$p" ]; then b=$(git -C "$1" hash-object -- "$p" 2>/dev/null) && [ -n "$b" ] || return 1
    else return 1; fi
    out="$out$p $b
"
  done
  printf '%s' "$out" | sha256sum | cut -c1-12
}
# citati_inizio <spec> <out>: basis --citati-inizio (see the header): ring k >= 2, k-1 not closed and reviewed APPROVED →
# <out> with snapshot=, tree=, ora=; otherwise no file (any previous one is removed), exit 0.
citati_inizio() {
  local ch madre k nk prev s root rsx t
  rm -f "$2"
  ch=$(madre_of "$1"); [ -n "$ch" ] || return 0
  IFS=$'\t' read -r madre k nk prev <<< "$ch"
  [ "$prev" != - ] && [ -f "$prev" ] || return 0
  closed_of "$prev" && return 0
  s=$(rev_snap "$prev"); [ -n "$s" ] || return 0
  root=$(repo_root "$1")
  rsx=${PLAN_CHECK_RS:-$PC_HERE/review-surface.sh}; [ -f "$rsx" ] || rsx=$MAAT_SCRIPTS/review-surface.sh
  t=$(cd "$root" && bash "$rsx" tree 2>/dev/null | tr -d '\r')
  [ -n "$t" ] || { echo "basis --citati-inizio: $(msg plan-check-193.citati_no_tree)"; return 1; }
  printf 'snapshot=%s\ntree=%s\nora=%s\n' "$s" "$t" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$2.tmp" && mv -f "$2.tmp" "$2" ||
    { rm -f "$2.tmp"; echo "basis --citati-inizio: $(msg plan-check-193.citati_no_tree)"; return 1; }
}
# citati_calc <spec k> <spec k-1> <run dir of k>: the fingerprint of P to record (stdout, exit 0), or the reason why not
# (stdout, exit 1). Every plan label of the run dir (log/<n>-*plan*.jsonl or .esito, all of them: the restart of a phase
# from scratch cannot be told by code; safe side) needs its start file; one snapshot of k-1 at every start, the same as
# now; P with the same content in every start tree and in the working tree now.
citati_calc() {
  local labels l f s="" t snaps="" trees="" snow pset root fend ft
  labels=$(ls "$3/log" 2>/dev/null | sed -n 's/^\([0-9][0-9]*-[^.]*plan[^.]*\)\.\(jsonl\|esito\)$/\1/p' | LC_ALL=C sort -u)   # CITATI-TUTTE-LE-LABEL
  [ -n "$labels" ] || { msg plan-check-193.citati_no_label run="$3"; return 1; }
  for l in $labels; do
    f="$3/log/$l.citati-pre"
    [ -f "$f" ] || { msg plan-check-193.citati_no_start label="$l"; return 1; }
    s=$(tr -d '\r' < "$f" | sed -n 's/^snapshot=//p' | head -1); t=$(tr -d '\r' < "$f" | sed -n 's/^tree=//p' | head -1)
    [ -n "$s" ] && [ -n "$t" ] || { msg plan-check-193.citati_bad_start label="$l"; return 1; }
    snaps="$snaps$s
" trees="$trees$t
"
  done
  [ "$(printf '%s' "$snaps" | LC_ALL=C sort -u | grep -c .)" -eq 1 ] || { msg plan-check-193.citati_snap_launches; return 1; }   # CITATI-INIZIO-FINE
  snow=$(rev_snap "$2")
  [ -n "$snow" ] || { msg plan-check-193.citati_prev_not_approved; return 1; }
  [ "$snow" = "$s" ] || { msg plan-check-193.citati_snap_changed; return 1; }   # CITATI-INIZIO-FINE
  pset=$(cited_set "$1" "$2") || { msg plan-check-193.citati_unreadable; return 1; }
  root=$(repo_root "$1")
  fend=$(printf '%s\n' "$pset" | cited_fp_wt "$root") || { msg plan-check-193.citati_unmeasurable; return 1; }
  while IFS= read -r t; do
    [ -n "$t" ] || continue
    ft=$(printf '%s\n' "$pset" | cited_fp_tree "$t" "$root") && [ "$ft" = "$fend" ] || { msg plan-check-193.citati_p_changed; return 1; }   # CITATI-INIZIO-FINE
  done <<< "$trees"
  printf '%s\n' "$fend"
}

# TESTS (harness-pt11, format 2 only): the test-red phase, closed OK, appends " · tests <fp>" to the line
# (basis --write-tests): <fp> = sha256 (12) of the lines "<sha256 without CR>  <path>" of the acceptance test
# files (test plan table; `tests` prints them). Compared ONLY when present: different ->
# "Status: STALE (tests)" (an acceptance test changed after test-red is a deviation). In format 2 also
# "Tests: <current fp>" and "Tests status: FRESH | STALE | ASSENTE". Format 1: output unchanged, byte for byte.
cmd_basis() {
  local spec="" wt=0 wc=0 ci=0 out="" run=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --write-tests) wt=1; shift ;;
      --write-citati) wc=1; shift ;;     # 1.9.3 (S9)
      --citati-inizio) ci=1; shift ;;    # 1.9.3 (S9)
      --out) [ $# -ge 2 ] || die_usage; out="$2"; shift 2 ;;
      --run-dir) [ $# -ge 2 ] || die_usage; run="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  [ $((wt + wc + ci)) -le 1 ] || die_usage
  if [ $ci -eq 1 ]; then [ -n "$out" ] && [ -z "$run" ] || die_usage; citati_inizio "$spec" "$out"; return; fi
  [ -z "$out" ] && { [ -z "$run" ] || [ $wc -eq 1 ]; } || die_usage
  [ -n "$run" ] || run="${spec%.md}.run"
  set -- "$spec"
  local ann cur rec rs rp cs cp what="" f2 tl tcur="" trec="" tst="" nr
  ann=$(annotate "$1")
  if ! printf '%s\n' "$ann" | awk -F'\t' '$2 != "above" { f = 1 } END { exit !f }'; then
    echo "nessuna sezione '## Piano di implementazione' (fuori dai blocchi di codice)"; return 1
  fi
  cur=$(basis_of "$ann")
  # Chain (harness-pt12): the madre / prec / interfaccia fields, only for a child.
  local ch madre="" k="" nk="" prev="" pclosed=0 ptree="" f iunr=0
  ch=$(madre_of "$1")
  if [ -n "$ch" ]; then
    IFS=$'\t' read -r madre k nk prev <<< "$ch"
    cur="$cur · madre $(annotate "$madre" | awk -F'\t' '$2 == "above"' | full_line | above_norm | sha256sum | cut -c1-12)"
    if [ "$prev" != - ] && [ -f "$prev" ]; then
      cur="$cur · prec $(basis_of "$(annotate "$prev")" | sha256sum | cut -c1-12)"
      if closed_of "$prev"; then
        pclosed=1
        ptree=$(last_post_tree "${prev%.md}.run")
        if [ -n "$ptree" ]; then
          if f=$(iface_fp "$prev" "$ptree" "$(repo_root "$1")"); then [ -n "$f" ] && cur="$cur · interfaccia $f"
          else iunr=1; fi   # 1.9.3 (N2-c.5): the line cannot be read = STALE (below), never a fingerprint without it
        fi
      fi
    fi
    echo "Catena: anello $k/$nk di $(basename "$madre" .md)$([ "$prev" != - ] && printf ' · precedente %s (%s)' "$(basename "$prev" .md)" "$([ $pclosed -eq 1 ] && echo chiuso || echo aperto)")"
  fi
  rec=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Approved basis:") == 1 { sub(/^Approved basis:[ \t]*/, "", $4); sub(/[ \t]+$/, "", $4); print $4; exit }')
  f2=$(printf '%s\n' "$ann" | fmt2_of)
  if [ "$f2" = 1 ]; then
    need_py || return 2
    tl=$(printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" tests "$(repo_root "$1")") || return 2
    tcur=$(printf '%s\n' "$tl" | sha256sum | cut -c1-12)
    trec=$(printf '%s\n' "$rec" | sed -n 's/.*tests[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p')
    if [ -z "$trec" ]; then tst=ASSENTE; elif [ "$trec" = "$tcur" ]; then tst=FRESH; else tst=STALE; fi
  fi
  rs=$(printf '%s\n' "$rec" | sed -n 's/.*spec[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p')
  rp=$(printf '%s\n' "$rec" | sed -n 's/.*plan[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p')
  cs=$(printf '%s\n' "$cur" | sed -n 's/.*spec \([0-9a-f]*\).*/\1/p')
  cp=$(printf '%s\n' "$cur" | sed -n 's/.*plan \([0-9a-f]*\).*/\1/p')
  if [ $wt -eq 1 ]; then   # test-red closed OK: records the test fingerprint in the line
    [ "$f2" = 1 ] || { echo "basis --write-tests: solo per i piani in formato 2"; return 1; }
    [ -n "$rec" ] || { echo "basis --write-tests: nessuna riga Approved basis (piano non approvato)"; return 1; }
    [ "$rs" = "$cs" ] && [ "$rp" = "$cp" ] || { echo "basis --write-tests: approvazione STALE (spec o piano cambiati): non si registra"; return 1; }
    nr=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Approved basis:") == 1 { print $1; exit }')
    "$FIC_PY" "$TMPD/plan_check_f2.py" wbasis "$1" "$nr" "$tcur" || { echo "basis --write-tests: riga Approved basis non scritta"; return 1; }
    echo "Tests: $tcur registrata in Approved basis"
    return 0
  fi
  if [ $wc -eq 1 ]; then   # 1.9.3 (S9): end of an OK plan phase, records " · citati <fp>" (see the header)
    local ps stale="" fld r c cfp
    if [ -z "$ch" ] || [ "$prev" = - ] || [ ! -f "$prev" ]; then echo "Citati: non registrati — $(msg plan-check-193.citati_no_chain)"; return 0; fi
    [ -n "$rec" ] || { echo "basis --write-citati: $(msg plan-check-193.citati_no_basis)"; return 1; }
    ps=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Plan status:") == 1 { sub(/^Plan status:[ \t]*/, "", $4); print $4; exit }')
    case "$ps" in APPROVED*) ;; *) echo "basis --write-citati: $(msg plan-check-193.citati_not_approved)"; return 1 ;; esac
    # the approval must be FRESH on spec and plan (as --write-tests) and, stricter, on madre and prec
    [ "$rs" = "$cs" ] || stale="spec"
    [ "$rp" = "$cp" ] || stale="${stale:+$stale, }plan"
    for fld in madre prec; do
      r=$(printf '%s\n' "$rec" | sed -n "s/.*$fld[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p")
      c=$(printf '%s\n' "$cur" | sed -n "s/.*$fld \([0-9a-f]*\).*/\1/p")
      [ "$r" = "$c" ] || stale="${stale:+$stale, }$fld"
    done
    [ -z "$stale" ] || { echo "basis --write-citati: $(msg plan-check-193.citati_stale what="$stale")"; return 1; }
    need_py || return 2
    nr=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0 && index($4, "Approved basis:") == 1 { print $1; exit }')
    if [ $pclosed -eq 0 ] && cfp=$(citati_calc "$1" "$prev" "$run"); then
      "$FIC_PY" "$TMPD/plan_check_f2.py" wbasis "$1" "$nr" "$cfp" citati || { echo "basis --write-citati: $(msg plan-check-193.citati_not_written)"; return 1; }
      echo "Citati: $cfp registrata in Approved basis"
      return 0
    fi
    [ $pclosed -eq 0 ] || cfp=$(msg plan-check-193.citati_prev_closed)
    # fail-closed: a citati recorded by an earlier launch that this one cannot confirm is removed (the L6 rule of 1.9.2)
    if printf '%s\n' "$rec" | grep -q 'citati[[:space:]]\{1,\}[0-9a-f]'; then
      "$FIC_PY" "$TMPD/plan_check_f2.py" wbasis "$1" "$nr" - citati || { echo "basis --write-citati: $(msg plan-check-193.citati_not_written)"; return 1; }
      cfp="$cfp · $(msg plan-check-193.citati_removed)"
    fi
    echo "Citati: non registrati — $cfp"
    return 0
  fi
  echo "Basis: $cur"
  echo "Recorded: ${rec:-assente}"
  if [ -z "$rec" ]; then
    echo "Status: LEGACY"
    [ "$f2" = 1 ] && { echo "Tests: $tcur"; echo "Tests status: $tst"; }
    return 0
  fi
  [ "$rs" = "$cs" ] || what="spec"
  [ "$rp" = "$cp" ] || what="${what:+$what, }plan"
  local fld r c hit cited
  [ $iunr -eq 0 ] || what="${what:+$what, }interfaccia: $(msg plan-check-193.iface_unreadable)"
  for fld in madre prec interfaccia; do
    [ $iunr -eq 1 ] && [ $fld = interfaccia ] && continue
    r=$(printf '%s\n' "$rec" | sed -n "s/.*$fld[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p")
    c=$(printf '%s\n' "$cur" | sed -n "s/.*$fld \([0-9a-f]*\).*/\1/p")
    if [ -n "$r" ]; then [ "$r" = "$c" ] || what="${what:+$what, }$fld"
    elif [ -n "$c" ] && [ "$fld" != interfaccia ]; then what="${what:+$what, }$fld"; fi
  done
  # L6: plan approved while the previous ring was implementing (no "interfaccia" recorded), now closed:
  # ANY file cited by the plan and touched by the previous ring → STALE, delta round with k-1 closed.
  if [ $pclosed -eq 1 ] && [ -z "$(printf '%s\n' "$rec" | sed -n 's/.*interfaccia[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p')" ]; then
    # 1.9.3 (S9): with "citati" recorded (approved after k-1's code was reviewed) the cited set P is compared with k-1's
    # last .post-tree: equal = no STALE from L6; different, P unreadable or no .post-tree = STALE (citati[: <file>])
    local crec cnow
    crec=$(printf '%s\n' "$rec" | sed -n 's/.*citati[[:space:]]\{1,\}\([0-9a-f]\{12\}\).*/\1/p')
    hit=""
    if [ -n "$crec" ]; then   # CITATI-L6
      if ! cited=$(cited_set "$1" "$prev") || ! cnow=$(printf '%s\n' "$cited" | cited_fp_tree "$ptree" "$(repo_root "$1")"); then
        what="${what:+$what, }citati"
      elif [ "$cnow" != "$crec" ]; then   # CONFRONTO-CITATI
        hit=$([ -f "${prev%.md}.run/touched.txt" ] && printf '%s\n' "$cited" | grep -xF -f <(tr -d '\r' < "${prev%.md}.run/touched.txt") | head -1)
        what="${what:+$what, }citati${hit:+: $hit}"
      fi
    else
      # 1.9.3 (N2-c.5): the lines of the fences are skipped as in the other readers of the plan; a plan that code_paths
      # cannot read is STALE (touched), never fewer cited paths
      if ! cited=$(printf '%s\n' "$ann" | awk -F'\t' '$2 == "plan" && $3 == 0' | full_line | code_paths); then
        cited=""; what="${what:+$what, }touched"
      fi
      [ -n "$cited" ] && hit=$([ -f "${prev%.md}.run/touched.txt" ] && tr -d '\r' < "${prev%.md}.run/touched.txt" | grep -xF -f <(printf '%s\n' "$cited") | head -1)   # CONTROLLO-L6-TOUCHED
      [ -n "$hit" ] && what="${what:+$what, }touched: $hit"
    fi
  fi
  [ "$tst" = STALE ] && what="${what:+$what, }tests"   # CONFRONTO-TESTS
  if [ -z "$what" ]; then echo "Status: FRESH"; else echo "Status: STALE ($what)"; fi
  [ "$f2" = 1 ] && { echo "Tests: $tcur"; echo "Tests status: $tst"; }
  return 0
}

# ─────────────────────────────────────────────────────────────────────────── format 2
# Parser of the format 2 tables, in Python (stdin = annotate lines). No single quote in here,
# and ASCII only (non-ASCII characters as \u escapes). need_py writes it to a file in $TMPD (too long for `-c`).
PY2='
import ast, collections, copy as copymod, importlib.util, json, os, re, sys

sys.dont_write_bytecode = True   # no __pycache__ under MAAT_ROOT
# the message catalog (1.4.0): maat_msg.py from MAAT_MSG_PY (need_py), the same keys as msg in the bash above
_s = importlib.util.spec_from_file_location("maat_msg", os.environ["MAAT_MSG_PY"])
_msg = importlib.util.module_from_spec(_s)
_s.loader.exec_module(_msg)

sys.stdin.reconfigure(encoding="utf-8", errors="replace")
sys.stdout.reconfigure(encoding="utf-8", newline="\n")

SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
H3 = re.compile(r"^###[ \t]+(?:[0-9]+\.[ \t]*)?(.*?)[ \t]*$")
HEAD = re.compile(r"^#{1,3}[ \t]")
# Maat 1.3.0: every heading, keyword and table word is read in Italian AND in English (the canonical name in
# the program stays the Italian one: KEYS, SEC, STR_AZ, STR_TP and CANON map the English forms onto it).
BLOCK = re.compile(r"^####[ \t]+(?:Blocco|Block)[ \t]+([A-Za-z0-9._-]+)")
KV = re.compile(r"^[ \t]*(?:[-*][ \t]+)?(scrive|dopo|writes|after):[ \t]*(.*)$")
KEYS = {"scrive": "scrive", "dopo": "dopo", "writes": "scrive", "after": "dopo"}
SEP = re.compile(r"^:?-+:?$")
LIST = re.compile(r"[,;\u00b7]")
PAV = re.compile(r"^[ \t]*(?:[-*]|[0-9]+\.)[ \t]+\[(?:pavimento|floor):[ \t]*([^\]]*?)[ \t]*\]")
E2E = re.compile(r"^[ \t]*(?:[-*]|[0-9]+\.)[ \t]+\[e2e-locator:[ \t]*([^\]]*?)[ \t]*\]")
RISK = re.compile(r"\u26a0\ufe0f?[ \t]*(?:Rischio aperto|Open risk)")
# assertion of an existing non-regression test (harness-pt15, D): "resta verde", "rimane verde",
# "restano verdi", "continua a passare"... at the start of the cell (after any * _ \u00ab " formatting); in English
# "stays/stay green", "remains/remain green", "keeps/keep passing"
INVARIANZA = re.compile(r"^[\s*_\u00ab\"]*(?:rest(?:a|ano)\s+verd[ei]|riman(?:e|gono)\s+verd[ei]|continu(?:a|ano)\s+a\s+passare"
                        r"|stays?\s+green|remains?\s+green|keeps?\s+passing)\b", re.I)
DESTR = re.compile(r"\bDELETE\b|\.delete\(|\bDROP\b|\bTRUNCATE\b|(?<![A-Za-z0-9_])rm ")
TEST_HDR = ["id", "requisito", "file", "asserzione", "mutazione"]
TEST_HDRS = (TEST_HDR, ["id", "requirement", "file", "assertion", "mutation"])
STEP_HDR = ["id", "file", "modifica", "test"]
STEP_HDRS = (STEP_HDR, ["id", "file", "change", "test"])
STR_HDR = ["azione", "tipo", "valore"]
STR_HDRS = [h + v for h in (STR_HDR, ["action", "type", "value"]) for v in ([], ["verificato"], ["verified"])]
STR_AZ = {"aggiunge": "aggiunge", "toglie": "toglie", "adds": "aggiunge", "removes": "toglie"}
STR_TP = {"stringa": "stringa", "data-test": "data-test", "string": "stringa"}
NONE = ("", "-", "\u2014", "nessuna", "nessuno", "none")
SEC = {"decisioni": "Decisioni", "file toccati": "File toccati", "passi": "Passi",
       "tracciabilit\u00e0 requisiti": "Tracciabilit\u00e0 requisiti", "piano di test": "Piano di test",
       "stringhe e data-test": "Stringhe e data-test",
       "decisions": "Decisioni", "touched files": "File toccati", "steps": "Passi",
       "requirement traceability": "Tracciabilit\u00e0 requisiti", "test plan": "Piano di test",
       "strings and data-test": "Stringhe e data-test"}
VOCAB = ["permessi", "dati", "distruttiva", "contratto-api", "import", "logica-condivisa"]
# English surface token -> canonical (Italian) token: the same pairs as SURF_PAIRS of the bash
CANON = {"permissions": "permessi", "data": "dati", "destructive": "distruttiva", "api-contract": "contratto-api",
         "shared-logic": "logica-condivisa", "none": "nessuna"}
RED_IF = ("rosso se:", "red if:")
NEW = ("(nuovo)", "(new)")


def canon(t):
    return CANON.get(t, t)
MUT_FORM = "`file` \u00b7 `simbolo` \u00b7 `cerca` \u2192 `sostituisci` \u00b7 rosso se: `testo`"
SKIP = {"node_modules", ".nuxt", ".output", ".venv", "__pycache__", ".turbo", "coverage", "dist", ".git", ".pytest_cache"}


def load():
    rows = []
    for raw in sys.stdin.read().split("\n"):
        if not raw:
            continue
        p = raw.split("\t", 3)
        while len(p) < 4:
            p.append("")
        rows.append((int(p[0]), p[1], p[2] == "1", p[3]))
    return rows


def chiusura_esc(s, j):
    """1.9.3 (N2-c): the closing backtick of a span opened by ONE backtick at j-1, when a backslash-escaped backtick
    is a literal backtick: the first single backtick not preceded by an odd number of backslashes; -1 if none"""
    n = len(s)
    k = j
    while k < n:
        if s[k] != "`":
            k += 1
            continue
        e = k
        while e < n and s[e] == "`":
            e += 1
        b = k
        while b > j and s[b - 1] == "\\":
            b -= 1
        if e - k == 1 and (k - b) % 2 == 0:
            return k
        k = e
    return -1


def toks(s, esc=True):
    """testo e code span (anche con piu backtick), come li legge il markdown. 1.9.3 (N2-c): con esc (il default),
    in uno span aperto da UN backtick un backtick preceduto da un numero dispari di barre rovesciate e un backtick
    letterale; se cosi lo span non si chiude, la lettura di prima (CommonMark). esc=False: CommonMark sempre (testi,
    mutazione e Stringhe, dove le due letture devono coincidere: lint2)"""
    out, buf, i, n = [], "", 0, len(s)
    while i < n:
        if s[i] == "`":
            j = i
            while j < n and s[j] == "`":
                j += 1
        if s[i] == "`" and esc and j == i + 1:  # ESC-LETTERALE
            k = chiusura_esc(s, j)
            if k >= 0:
                if buf:
                    out.append(("t", buf))
                    buf = ""
                c = s[j:k].replace("\\`", "`")
                if len(c) >= 2 and c[0] == " " and c[-1] == " " and c.strip():
                    c = c[1:-1]
                out.append(("c", c))
                i = k + 1
                continue
        if s[i] == "`":
            m = re.compile("(?<!`)" + s[i:j] + "(?!`)").search(s, j)
            if m:
                if buf:
                    out.append(("t", buf))
                    buf = ""
                c = s[j:m.start()]
                if len(c) >= 2 and c[0] == " " and c[-1] == " " and c.strip():
                    c = c[1:-1]
                out.append(("c", c))
                i = m.end()
                continue
            buf += s[i:j]
            i = j
            continue
        buf += s[i]
        i += 1
    if buf:
        out.append(("t", buf))
    return out


def codes(s, esc=True):
    return [v for k, v in toks(s, esc) if k == "c"]


def cells(t):
    s = t.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]


def is_sep(c):
    return bool(c) and all(SEP.match(x.replace(" ", "")) for x in c)


def hnorm(c):
    return [x.lower().replace("*", "").replace("`", "").strip() for x in c]


def bare(s):
    return s.strip().strip("`*").strip()


def items(s):
    return [bare(x) for x in LIST.split(s) if bare(x).lower() not in NONE]


def tables(lines):
    out, cur = [], None
    for n, t in lines:
        if t.lstrip().startswith("|"):
            c = cells(t)
            if cur is None:
                cur = {"hdr": hnorm(c), "n": n, "rows": []}
                out.append(cur)
            elif not is_sep(c):
                cur["rows"].append((n, c))
        else:
            cur = None
    return out


def rel_ok(p):
    return (isinstance(p, str) and p != "" and not p.startswith("/") and "\\" not in p
            and ".." not in p.split("/") and not re.match(r"^[A-Za-z]:", p) and " " not in p)


def in_repo(root, p):
    return rel_ok(p) and os.path.exists(os.path.join(root, p.split("/")[0]))


def path_ok(root, p, M):
    """1.7.0 (T3): in_repo, or a file the plan declares new ((new) in Touched files) in a folder that may not exist
    yet: the plan phase writes only the spec, so it cannot create the folder. A path not declared new still needs
    its first segment in the repo (a typo), and rel_ok always holds (no absolute path, .., backslash or space)."""
    return in_repo(root, p) or (rel_ok(p) and p in M["new_files"])  # ECCEZIONE-NUOVI


_CONF = {}


def conf():
    """maat.json del progetto, risolta, letta IMPORTANDO maat-config.py (MAAT_CONFIG_PY, esportata da need_py): le
    stesse funzioni dei comandi modulo-di e comando, nessuna copia delle regole. Il file: MAAT_CONFIG, altrimenti
    <radice>/.claude/maat.json. Progetto non configurato: nessun modulo, nessuna superficie, nessuna migrazione.
    Configurazione non valida o lettore assente: uscita 2."""
    if "r" in _CONF:
        return _CONF["r"]
    import importlib.util
    p = os.environ.get("MAAT_CONFIG_PY") or ""
    try:
        import sys; sys.dont_write_bytecode = True   # no __pycache__ under MAAT_ROOT
        sp = importlib.util.spec_from_file_location("maat_config", p)
        mc = importlib.util.module_from_spec(sp)
        sp.loader.exec_module(mc)
    except Exception as e:
        sys.stderr.write("plan-check: " + _msg.T("plan-check.conf_reader", p=p, e=e) + "\n")
        sys.exit(2)
    f = os.environ.get("MAAT_CONFIG") or os.path.join(_CONF.get("root", "."), ".claude", "maat.json")
    try:
        cfg, _p = mc.carica(f)
        r = mc.risolto(cfg)
    except mc.Uscita as u:
        if u.codice != 4:
            sys.stderr.write("plan-check: maat.json: %s\n" % (u.messaggio or _msg.T("plan-check.conf_invalid", code=u.codice)))
            sys.exit(2)
        cfg, r = {"moduli": []}, {"moduli": []}
    _CONF["cfg"] = cfg
    piano = r.get("piano") or {}
    try:
        _CONF["sup"] = [(canon(x["superficie"]), re.compile(x["regex"])) for x in piano.get("superfici_critiche", [])]
        _CONF["mig"] = [re.compile(x) for x in piano.get("migrazioni", [])]
    except re.error as e:
        sys.stderr.write("plan-check: maat.json: " + _msg.T("plan-check.conf_regex", e=e) + "\n")
        sys.exit(2)
    _CONF.update(mc=mc, r=r)
    return r


def modulo(p):
    """(modulo, "radice" | "pacchetti") del percorso (relativo al repo) secondo maat.json, (None, None) fuori"""
    r = conf()
    d = _CONF["mc"].modulo_di(r, p)
    if d is None:
        return None, None
    return next(m for m in r["moduli"] if m["nome"] == d[0]), d[1]


def radice(m):
    return _CONF["mc"].norm(m["radice"])


def rel_radice(m, p):
    rad = radice(m)
    return p[len(rad) + 1:] if rad else p


def runner(f, tp):
    """il modulo che esegue la controprova del file f osservata dal test tp, o None: la regola di counterproof.sh
    (file e test nello stesso modulo di maat.json, il test sotto la radice del modulo)"""
    mf, _kf = modulo(f)
    mt, kt = modulo(tp)
    if mf is None or mt is None or mf["nome"] != mt["nome"] or kt != "radice":
        return None
    return mf["nome"]


def parse_mut(cell):
    if cell.strip().lower() in NONE:
        return None, None
    parts, cur = [], []
    for k, v in toks(cell, False):
        if k == "c":
            cur.append((k, v))
            continue
        for i, sg in enumerate(v.split("\u00b7")):
            if i:
                parts.append(cur)
                cur = []
            if sg.strip():
                cur.append(("t", sg.strip()))
    parts.append(cur)
    bad = _msg.T("plan-check.mut_bad") + ": " + MUT_FORM + " " + _msg.T("plan-check.mut_bad_empty")
    if len(parts) != 4:
        return None, bad
    f, sym, cs, rs = parts
    if [k for k, v in f] != ["c"] or [k for k, v in sym] != ["c"]:
        return None, bad
    kinds = [k for k, v in cs]
    if kinds == ["c", "t", "c"] and re.match(r"^(\u2192|->)$", cs[1][1]):
        if cs[2][1].strip() in ("(vuoto)", "(empty)"):
            # `x` -> `(vuoto)` would insert the literal text: forbidden, the form is `x` -> (vuoto) (1.6.1)
            return None, _msg.T("plan-check-161.mut_empty_quoted")
        sost = cs[2][1]
    elif kinds == ["c", "t"] and re.match(r"^(\u2192|->)[ \t]*\((?:vuoto|empty)\)$", cs[1][1]):
        sost = ""
    else:
        return None, bad
    if [k for k, v in rs] != ["t", "c"] or rs[0][1].lower() not in RED_IF:
        return None, bad
    m = {"file": f[0][1].strip(), "simbolo": sym[0][1].strip(), "cerca": cs[0][1],
         "sostituisci": sost, "asserzione": rs[1][1]}
    if not m["simbolo"] or not m["asserzione"].strip():
        return None, _msg.T("plan-check.mut_empty_fields")
    if m["cerca"] == m["sostituisci"]:
        return None, _msg.T("plan-check.mut_noop")
    return m, None


def sections(plan):
    sec, dup, cur = {}, [], None
    for n, t in plan:
        m = H3.match(t)
        if m:
            name = m.group(1).lower().replace("*", "")
            cur = None
            for k, v in SEC.items():
                if name == k or name.startswith(k + " ") or name.startswith(k + ":"):
                    cur = v
            if cur in sec:
                dup.append((n, cur))
                cur = None
            elif cur:
                sec[cur] = []
            continue
        if HEAD.match(t):
            cur = None
            continue
        if cur:
            sec[cur].append((n, t))
    return sec, dup


def build(rows, root):
    M = {"E": [], "W": [], "G": []}
    E, W, G = M["E"], M["W"], M["G"]
    plan = [(n, t) for n, z, f, t in rows if z == "plan" and not f]
    M["plan"] = plan
    M["plan_all"] = [(n, t) for n, z, f, t in rows if z == "plan"]
    # 1.7.0 (taglia): the spec above the plan, outside the fences (F4) and whole (F11)
    M["above"] = [(n, t) for n, z, f, t in rows if z == "above" and not f]
    M["above_all"] = [(n, t) for n, z, f, t in rows if z == "above"]
    tg = [t for n, z, f, t in rows if z == "above" and not f and (t.startswith("Taglio:") or t.startswith("Split:"))]
    M["taglio"] = tg[0].split(":", 1)[1].strip() if tg else ""
    M["is2"] = any(re.match(r"^Plan format:[ \t]*2[ \t]*$", t) for n, t in plan)
    fmt = [n for n, t in plan if t.startswith("Plan format:")]
    if len(fmt) > 1:
        E.append(_msg.T("plan-check.fmt_dup", n=fmt[1], k=len(fmt)))
    lvl = [t for n, t in plan if t.startswith("Test level:")]
    M["level"] = (lvl[0][len("Test level:"):].split() or ["legacy"])[0] if lvl else "legacy"
    dl = [t for n, t in plan if t.startswith("Superfici a rischio:") or t.startswith("Risk surfaces:")]
    M["declared"] = None
    if dl:
        M["declared"] = [canon(x) for x in re.split(r"[,;\u00b7\s]+", dl[0].split(":", 1)[1].replace("`", "")) if x]
    sec, dup = sections(plan)
    M["sec"] = sec
    for n, name in dup:
        E.append(_msg.T("plan-check.sec_dup", n=n, name=name))
    for name in ("File toccati", "Passi", "Tracciabilit\u00e0 requisiti", "Piano di test"):
        if name not in sec:
            E.append(_msg.T("plan-check.sec_missing", name=name))

    files, newf = [], []
    for n, t in sec.get("File toccati", []):
        tk = toks(t)
        for i, (k, c) in enumerate(tk):
            if k != "c":
                continue
            c = c.strip()
            if ("/" in c or "." in c) and c not in files:
                files.append(c)
            # harness-pt11: `path` (new) = file the plan creates (scope of the test-red phase, stub, L2)
            if ("/" in c or "." in c) and i + 1 < len(tk) and tk[i + 1][0] == "t" \
                    and tk[i + 1][1].strip().lower().startswith(NEW) and c not in newf:
                newf.append(c)
    M["files"], M["new_files"] = files, newf

    tests, order = {}, []
    tbls = [tb for tb in tables(sec.get("Piano di test", [])) if tb["hdr"] in TEST_HDRS]
    if "Piano di test" in sec and not tbls:
        G.append(_msg.T("plan-check.tp_no_table"))
    for tb in tbls:
        for n, c in tb["rows"]:
            if len(c) != 5:
                G.append(_msg.T("plan-check.tp_cols", n=n, k=len(c)))
                continue
            tid = bare(c[0])
            if not SAFE_ID.match(tid):
                G.append(_msg.T("plan-check.tp_bad_id", n=n, id=tid))
                continue
            if tid in tests:
                G.append(_msg.T("plan-check.tp_dup_id", n=n, id=tid))
                continue
            cs = codes(c[2])
            ref = cs[0].strip() if cs else ""
            path, name = (ref.split("::", 1) + [""])[:2]
            T = {"id": tid, "n": n, "reqs": items(c[1]), "path": path.strip(), "name": name.strip(), "mut": None,
                 "asserzione": c[3].strip(), "texts": [x for x in codes(c[3], False) if x.strip()]}
            # 1.9.3 (N2-c): the texts and the mutation are a proof or a search: the old reading (esc=False) is used, and
            # a cell the two readings read differently is refused (a double-backtick span is the markdown form)
            if codes(c[3], False) != codes(c[3]) or codes(c[4], False) != codes(c[4]):  # TEXT-ESCAPE
                G.append(_msg.T("plan-check-193.text_escape", n=n, id=tid))
            if not ref:
                G.append(_msg.T("plan-check.tp_no_backtick", n=n, id=tid))
            elif not path_ok(root, T["path"], M):
                G.append(_msg.T("plan-check.tp_path", n=n, id=tid, path=T["path"]))
            if not c[3].strip():
                G.append(_msg.T("plan-check.tp_no_assert", n=n, id=tid))
            m, why = parse_mut(c[4])
            if why:
                G.append(_msg.T("plan-check.tp_why", n=n, id=tid, why=why))
            elif m:
                if not path_ok(root, m["file"], M):
                    G.append(_msg.T("plan-check.tp_mut_path", n=n, id=tid, path=m["file"]))
                elif not T["name"]:
                    G.append(_msg.T("plan-check.tp_mut_noname", n=n, id=tid))
                elif not runner(m["file"], T["path"]):
                    G.append(_msg.T("plan-check.tp_mut_module", n=n, id=tid))
                else:
                    T["mut"] = m
            tests[tid] = T
            order.append(tid)
    M["tests"], M["order"] = tests, order

    blocks, steps, bids = [], [], set()
    cur, hdr = None, None
    for n, t in sec.get("Passi", []):
        m = BLOCK.match(t)
        if m:
            cur = {"id": m.group(1), "n": n, "scrive": None, "dopo": None}
            if cur["id"] in bids:
                E.append(_msg.T("plan-check.blk_dup", n=n, id=cur["id"]))
            bids.add(cur["id"])
            blocks.append(cur)
            hdr = None
            continue
        if t.lstrip().startswith("|"):
            c = cells(t)
            if hdr is None:
                hdr = hnorm(c)
                continue
            if is_sep(c) or hdr not in STEP_HDRS:
                continue
            if len(c) != 4:
                E.append(_msg.T("plan-check.step_cols", n=n, k=len(c)))
                continue
            S = {"id": bare(c[0]), "n": n, "files": [x.strip() for x in codes(c[1]) if x.strip()],
                 "tests": items(c[3]), "block": cur["id"] if cur else None}
            if cur is None:
                E.append(_msg.T("plan-check.step_no_block", n=n, id=S["id"]))
            steps.append(S)
            continue
        hdr = None
        m = KV.match(t)
        if m and cur is not None and cur[KEYS[m.group(1)]] is None:
            cur[KEYS[m.group(1)]] = m.group(2).strip()
    if "Passi" in sec and not steps:
        E.append(_msg.T("plan-check.steps_no_table"))
    if "Passi" in sec and not blocks:
        E.append(_msg.T("plan-check.steps_no_blocks"))
    for b in blocks:
        s = b["scrive"] or ""
        b["files"] = [x.strip() for x in codes(s) if x.strip()] or items(s)
        b["deps"] = [x for x in re.split(r"[,;\u00b7\s]+", (b["dopo"] or "").replace("`", "")) if x and x.lower() not in NONE]
        if not b["files"]:
            E.append(_msg.T("plan-check.blk_no_writes", n=b["n"], id=b["id"]))
        if b["dopo"] is None:
            W.append(_msg.T("plan-check.blk_no_after", n=b["n"], id=b["id"]))
        for d in b["deps"]:
            if d not in bids:
                W.append(_msg.T("plan-check.blk_bad_dep", n=b["n"], id=b["id"], dep=d))
    M["blocks"], M["steps"] = blocks, steps

    reqs = []
    for tb in tables(sec.get("Tracciabilit\u00e0 requisiti", []))[:1]:
        for n, c in tb["rows"]:
            r = bare(c[0])
            if r:
                reqs.append((n, r, c[2].strip() if len(c) > 2 else ""))
    if "Tracciabilit\u00e0 requisiti" in sec and not reqs:
        E.append(_msg.T("plan-check.trace_no_rows"))
    M["reqs"] = reqs
    return M


def test_files(root):
    for d, subs, fs in os.walk(os.path.join(root, "modules")):
        subs[:] = sorted(s for s in subs if s not in SKIP)
        for f in sorted(fs):
            if ".test." in f or ".spec." in f or (f.startswith("test_") and f.endswith(".py")) or f.endswith("_test.py"):
                yield os.path.join(d, f)


# A value counts only INSIDE a literal of the test (single quotes, double quotes, backticks) and WHOLE: never as part of
# a longer word. A line that asserts its ABSENCE stays green when the value disappears: it is an
# AVVISO, not a violation. The decision is PER LITERAL, by position; the line is an absence line only if ALL the
# literals of the value are. A literal is in absence position only if:
#   it is immediately followed by "not in" (python: assert ... "X" not in body);
#   it is INSIDE the argument of .not.toContain( / .not.toHaveText( / .not.toMatch(;
#   it is the argument of a find/get/query... to which .exists()).toBe(false) applies DIRECTLY, or
#   .toBeNull() / .toBeFalsy() without .not. in front: a chained access before the matcher (.attributes(
#   .text() .classes() .element ...) requires the element to exist, and the literal stays positive.
LITERAL = re.compile(r"\x27(?:[^\x27\\]|\\.)*\x27|\x22(?:[^\x22\\]|\\.)*\x22|`(?:[^`\\]|\\.)*`")
NEG_CALL = re.compile(r"\.not\.(?:toContain|toHaveText|toMatch)\(")
NULLISH = re.compile(r"(?<!\.not)\.(?:toBeNull|toBeFalsy)\(\)")  # REGOLA-NULLISH
NOT_EXISTS = re.compile(r"\.exists\(\)\)\.toBe\(false\)")
PY_NOT_IN = re.compile(r"^\s*not\s+in\b")
QUERY = re.compile(r"\b(?:find|findAll|get|querySelector|querySelectorAll|query\w*|findBy\w+|findAllBy\w+|getBy\w+|getAllBy\w+)\(\s*$")
# Not assertions: comment lines and the TITLE of it/test/describe (their first literal);
# nor /re/.test( or x.it( : there must be no dot or letter before the name.
COMMENT = re.compile(r"^\s*(//|/\*|\*|#)")
TITLE = re.compile(r"(?<![.\w])(?:it|test|describe)(?:\.\w+)*\(\s*(" + LITERAL.pattern + ")")


def close_of(l, i, lits):
    """indice della parentesi che chiude quella aperta in l[i], saltando i letterali; len(l) se manca"""
    d, j = 0, i
    while j < len(l):
        inl = [b for a, b in lits if a <= j < b]
        if inl:
            j = inl[0]
            continue
        if l[j] == "(":
            d += 1
        elif l[j] == ")":
            d -= 1
            if d == 0:
                return j
        j += 1
    return len(l)


def lit_absent(l, m, lits):
    """True se il letterale m sta in una posizione di assenza"""
    if PY_NOT_IN.match(l[m.end():]):  # REGOLA-PY-POSIZIONE
        return True
    for c in NEG_CALL.finditer(l):
        if c.end() <= m.start() and m.end() <= close_of(l, c.end() - 1, lits):
            return True
    if QUERY.search(l[:m.start()]):
        k = close_of(l, l.rfind("(", 0, m.start()), lits)
        for t in NOT_EXISTS.finditer(l, k + 1):
            if not l[k + 1:t.start()].strip():
                return True
        for t in NULLISH.finditer(l, k + 1):
            if re.fullmatch(r"[\s)]*", l[k + 1:t.start()]):  # NULLISH-DIRETTO
                return True
    return False


def absent(l, tp, spans):
    """True se la riga l asserisce l ASSENZA del valore: tutti i suoi letterali (spans) in posizione di assenza"""
    lits = [(x.start(), x.end()) for x in LITERAL.finditer(l)]
    return all(lit_absent(l, m, lits) for m in spans)  # TUTTI-I-LETTERALI


def find_hits(root, vals):
    """valore -> [(file, riga, assenza)]: ogni riga di test che lo cita in un letterale"""
    pats, pats_tp = {}, {}
    for tp, val in vals:
        pats_tp[val] = tp
        if tp == "data-test":
            pats[val] = re.compile(r"(?<![A-Za-z0-9_-])" + re.escape(val) + r"(?![A-Za-z0-9_-])")
        else:
            pats[val] = re.compile(r"(?<!\w)" + re.escape(val) + r"(?!\w)")
    hits = {}
    for p in test_files(root):
        try:
            with open(p, encoding="utf-8", errors="replace") as fh:
                lines = fh.read().split("\n")
        except OSError:
            continue
        rel = os.path.relpath(p, root).replace(os.sep, "/")
        for val, rx in pats.items():
            for i, l in enumerate(lines):
                if COMMENT.match(l):
                    continue
                l = TITLE.sub("(", l)
                spans = [m for m in LITERAL.finditer(l) if rx.search(m.group(0)[1:-1])]
                if spans:  # CRITERIO-LETTERALE
                    hits.setdefault(val, []).append((rel, i + 1, absent(l, pats_tp[val], spans)))  # CLASSIFICA-ASSENZA
    return hits


def doctest_py(path, nm):
    """True when `nm` is the name pytest gives to a doctest of the .py file `path` (--doctest-modules): the dotted name
    of the module (its stem, or the folder for __init__.py, with the packages before it) followed by the object, as in
    `mod.py::mod.func`, `src/pkg/mod.py::pkg.mod.Class.method`, `pkg/__init__.py::pkg.func`. The package prefix of
    the module depends on rootdir and import mode, so it is not compared with the folders of the path."""
    parts = path.replace("\\", "/").split("/")
    stem = parts[-1][:-3]
    mod = parts[-2] if stem == "__init__" and len(parts) > 1 else stem
    comps = nm.split(".")
    if not all(c.isidentifier() for c in comps):
        return False
    return mod in comps[:-1] or (comps[-1] == mod and len(comps) > 1)


def id_py(M):
    """D-C (1.6.0): a Python test named in the unittest form `file.py::Class.method` never matches the report (the JUnit
    case is read as file::Class::method) and the test-red phase stops with a misleading conflict with the existing
    suite. A dot in the name (outside the [parameters]) of a .py test: VIOLAZIONE with the pytest form. A doctest id
    (`mod.py::mod.func`, the dots of the module path included) is a valid pytest id: never refused (CONTROLLO-DOCTEST)."""
    out = []
    for tid in M["order"]:
        T = M["tests"][tid]
        nm, par = (T["name"].split("[", 1) + [None])[:2]
        if T["path"].endswith(".py") and "." in nm and not doctest_py(T["path"], nm):  # CONTROLLO-DOCTEST
            want = T["path"] + "::" + "::".join(x for x in nm.split(".") if x) + ("[" + par if par is not None else "")
            out.append(_msg.T("plan-check-z.id_py", n=T["n"], id=tid, got=T["path"] + "::" + T["name"], want=want))
    return out


# a red text that already names the TypeError of a call with a wrong signature (D-A)
TYPE_RED = re.compile(r"TypeError|unexpected keyword argument|positional argument")


def py_sigs(root, p):
    """top-level functions (not decorated) of a Python file: name -> (n. positional, keyword names, *args, **kw);
    None if the file cannot be read or parsed"""
    import ast
    try:
        with open(os.path.join(root, p), encoding="utf-8", errors="replace") as fh:
            tree = ast.parse(fh.read())
    except (OSError, SyntaxError, ValueError):
        return None
    out = {}
    for n in tree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and not n.decorator_list:
            a = n.args
            out[n.name] = (len(a.posonlyargs) + len(a.args), set(x.arg for x in a.args + a.kwonlyargs),
                           a.vararg is not None, a.kwarg is not None)
        elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
            out.pop(n.name, None)   # a decorated function may have any signature: never judged
    return out


def firma_base(M, root):
    """D-A (1.6.0): the test-red phase writes stubs only in the files the plan declares new. An acceptance test that
    calls an EXISTING function (top level, in a .py file of ### Touched files that is neither new nor a test file) with
    a parameter it does not have yet fails on the base with the TypeError of the call, before its assertion: a row
    whose texts do not name that TypeError asks for a signature stub that nobody writes, and the cycle would stop at
    test-red. VIOLAZIONE, with the red of the base to write. Only the calls written as Python in the backticked texts
    of the assertion; a name defined in several files is judged only if the call is wrong for all of them."""
    import ast
    newf, acc = set(M["new_files"]), set(acc_paths(M))
    sigs = {}
    for f in M["files"]:
        if f.endswith(".py") and f not in newf and f not in acc:
            for name, v in (py_sigs(root, f) or {}).items():
                sigs.setdefault(name, []).append((f, v))
    out = []
    for tid in (M["order"] if sigs else []):
        T = M["tests"][tid]
        if not (T["path"] or "").endswith(".py"):   # SOLO-TEST-PY: a .ts row is not Python, even if a name coincides
            continue
        if any(TYPE_RED.search(x) for x in T["texts"]):
            continue
        why = None
        for x in T["texts"]:
            try:
                tree = ast.parse(x.strip(), mode="eval")
            except (SyntaxError, ValueError):
                continue
            for c in ast.walk(tree):
                if not isinstance(c, ast.Call):
                    continue
                if isinstance(c.func, ast.Name):
                    name, qual = c.func.id, None
                elif isinstance(c.func, ast.Attribute) and isinstance(c.func.value, ast.Name):
                    name, qual = c.func.attr, c.func.value.id
                else:
                    continue
                cand = [(f, v) for f, v in sigs.get(name, [])
                        if qual is None or qual == os.path.splitext(os.path.basename(f))[0]]
                errs = []
                for f, (npos, kws, va, vk) in cand:
                    bad = [k.arg for k in c.keywords if k.arg is not None and k.arg not in kws]
                    npass = len(c.args)
                    if bad and not vk:
                        errs.append(_msg.T("plan-check-z.sig_kw", n=T["n"], id=tid, fn=name, f=f, p=bad[0],
                                           texts=" | ".join(T["texts"])))
                    elif not va and not any(isinstance(a, ast.Starred) for a in c.args) and npass > npos:
                        errs.append(_msg.T("plan-check-z.sig_pos", n=T["n"], id=tid, fn=name, f=f, k=npos, m=npass,
                                           texts=" | ".join(T["texts"])))
                if cand and len(errs) == len(cand):
                    why = errs[0]
                    break
            if why:
                break
        if why:
            out.append(why)
    return out


def report_nessuno(M):
    """D-B (1.6.0): a test row in a module with `report: nessuno`: the test-red phase cannot read the outcome of the
    single tests and stops BLOCKED. A configuration problem, not a plan one: AVVISO, once per module."""
    out, seen = [], set()
    for tid in M["order"]:
        T = M["tests"][tid]
        mt, kt = modulo(T["path"]) if T["path"] else (None, None)
        if mt is None or kt != "radice" or mt["nome"] in seen or (mt.get("report") or "nessuno") != "nessuno":
            continue
        seen.add(mt["nome"])
        out.append(_msg.T("plan-check-z.report_none", id=tid, nome=mt["nome"], path=T["path"]))
    return out


# 1.9.9 (N6 of benchmark v4): the languages where a name left unused breaks the build of the counterproof (Go: an unused
# local or import is always an error; Rust with deny(warnings); TypeScript with noUnusedLocals; C, C++, C#, Java with
# warnings as errors), and the words that are not names of the code (keywords, literals)
NOMI_ESTENSIONI = (".go", ".rs", ".ts", ".tsx", ".mts", ".cts", ".cs", ".java", ".c", ".cc", ".cpp", ".cxx", ".h", ".hh",
                   ".hpp")
NOMI_PAROLE = set("""if else for while loop do switch case default match break continue return yield goto fallthrough
func fn def let mut const var static final pub private protected public internal async await go defer select chan
type struct enum union interface impl trait class new delete this self Self super extends implements import package use
mod crate where in is as of typeof instanceof sizeof try catch finally throw throws panic true false nil null None
Some Ok Err undefined void int uint float double bool boolean char byte string str usize isize i8 i16 i32 i64 u8 u16 u32
u64 f32 f64 auto unsafe ref move dyn box""".split())
NOMI_ID = re.compile(r"(?<![\w$])[A-Za-z_][A-Za-z0-9_]*")
NOMI_STRINGA = re.compile(r"\"(?:\\.|[^\"\\])*\"|\x27(?:\\.|[^\x27\\])*\x27|`[^`]*`")   # \x27: the apostrophe


def nomi_persi(M):
    """1.9.9 (N6 of benchmark v4): a mutation whose replacement drops names its search uses (`if a > max {` -> `if
    false {`): where an unused name is a build error the counterproof never compiles (rosso_raccolta, nothing proven).
    AVVISO, not a violation (the name may still be used elsewhere): keep the names, `<cond> && false`, `<cond> || true`"""
    out = []
    for tid in M["order"]:
        T = M["tests"][tid]
        m = T.get("mut")
        if not m or not m["file"].lower().endswith(NOMI_ESTENSIONI):
            continue
        ids = lambda s: [x for x in NOMI_ID.findall(NOMI_STRINGA.sub(" ", s)) if x not in NOMI_PAROLE]
        dopo = set(ids(m["sostituisci"]))
        persi = []
        for x in ids(m["cerca"]):
            if x not in dopo and x not in persi:
                persi.append(x)
        if persi:
            out.append(_msg.T("plan-check-199.mut_names_dropped", n=T["n"], id=tid, f=m["file"], names=", ".join(persi)))
    return out


# 1.8.0 (D3, B10): the probe of a declassified decision, a list item of the plan zone, the tokens the same in every
# language: «⚠️ Rischio da verificare in test-red: <claim> — sonda: <Tn> — decisione: <key> — se vera: «<expected>»».
# It is valid only if <key> is a «declassata:» key of a .ripresa of the run dir REGISTERED in driver.log (driver.py
# riprese(), the single reader: DRIVER_PY, exported by need_py), <Tn> is a row of the test table and it is the first
# probe of that key. lint2 gives VIOLAZIONE for every other probe line; rossi ignores it (a normal row).
SONDA_PREF = re.compile(r"\u26a0\ufe0f?[ \t]*Rischio da verificare in test-red:")
SONDA = re.compile(r"\u26a0\ufe0f?[ \t]*Rischio da verificare in test-red:[ \t]*(\S.*?)[ \t]+\u2014[ \t]+sonda:[ \t]*"
                   r"([A-Za-z0-9._-]+)[ \t]+\u2014[ \t]+decisione:[ \t]*([0-9a-f]{8})[ \t]+\u2014[ \t]+se vera:[ \t]*"
                   r"\u00ab(.+)\u00bb[ \t]*$")


def declassate(run):
    """(keys declassified by the registered .ripresa files of the run dir, [labels of the ignored ones], error)"""
    if not run or not os.path.isdir(os.path.join(run, "log")):
        return set(), [], ""
    try:
        sp = importlib.util.spec_from_file_location("maat_driver_pc", os.environ["DRIVER_PY"])
        drv = importlib.util.module_from_spec(sp)
        sp.loader.exec_module(drv)
        reg, ign = drv.riprese(run)
    except BaseException as e:   # the driver cannot be read: no probe is valid (fail-closed)
        return set(), [], str(e)[:200] or type(e).__name__
    return set(k for _l, d in reg for k in d.get("declassata") or []), ign, ""


def _sorgente(root, path):
    try:
        with open(os.path.join(root, path), encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except (OSError, TypeError):
        return None


def sonde(M, run, root=None):
    """({Tn: {decisione, affermazione, atteso, riga}} of the valid probes, [VIOLAZIONE texts], [AVVISO texts]).
    B10-B11 review: a probe whose expected text the assertion of the row (red if) already contains, or the source of the test
    file holds (`assert False, "<expected>"`: the test would print it itself), proves no limit: VIOLAZIONE, ignored"""
    righe = [(n, x) for n, x in M["plan"] if SONDA_PREF.search(x)]
    if not righe:
        return {}, [], []
    keys, ign, err = declassate(run)
    E, W, ok, viste = [], [], {}, set()
    if err:
        W.append(_msg.T("plan-check-180.probe_driver", e=err))
    for lab in ign:
        W.append(_msg.T("plan-check-180.probe_ignored", label=lab))
    for n, x in righe:
        m = SONDA.search(x)
        if not m:  # SONDA-FORMA
            E.append(_msg.T("plan-check-180.probe_form", n=n))
            continue
        aff, tid, k, att = m.groups()
        if tid not in M["tests"]:  # SONDA-RIGA
            E.append(_msg.T("plan-check-180.probe_no_row", n=n, id=tid))
        elif k in viste:  # SONDA-SECONDA
            E.append(_msg.T("plan-check-180.probe_second", n=n, k=k))
        elif k not in keys:  # SONDA-SENZA-RIPRESA
            E.append(_msg.T("plan-check-180.probe_no_resume", n=n, k=k))
        elif tid in ok:
            E.append(_msg.T("plan-check-180.probe_same_row", n=n, id=tid))
        elif any(nrm(att) in nrm(x) for x in [M["tests"][tid]["asserzione"]] + M["tests"][tid]["texts"] + (
                [M["tests"][tid]["mut"]["asserzione"]] if M["tests"][tid]["mut"] else [])):  # SONDA-NEL-ROSSO
            E.append(_msg.T("plan-check-180.probe_in_assert", n=n, id=tid))
        elif root and nrm(att) in nrm(_sorgente(root, M["tests"][tid]["path"]) or ""):  # SONDA-NEL-SORGENTE
            E.append(_msg.T("plan-check-180.probe_in_source", n=n, id=tid, f=M["tests"][tid]["path"]))
        else:
            ok[tid] = {"decisione": k, "affermazione": aff.strip(), "atteso": att.strip(), "riga": n}
        viste.add(k)
    return ok, E, W


# 1.9.3 (S2): the source of a vitest matcher (closed list of prefixes: toString( or toISOString( may be in a real
# message) and the form printed by the matchers built on matcherHint (jest-dom, expect.extend)
MATCHER_SRC = re.compile(r"(?<![\w$])(?:expect\s*\(|(?:not\s*\.\s*)?to(?:Be|Have|Equal|StrictEqual|Contain|Match|Throw|Satisfy|Return)\w*\s*\()")
MATCHER_HINT = re.compile(r"expect\((?:received|element|actual|value)\)\.(?:not\.)?\w+\(")
# the text vitest prints for the most common native matchers: shown in the message, never used in a comparison
MATCHER_STAMPA = (("toBeDefined", "expected undefined not to be undefined"), ("toBeUndefined", "to be undefined"),
                  ("toBeNull", "to be null"), ("toBe", "to be {x}"), ("toEqual", "to deeply equal {x}"),
                  ("toHaveBeenCalledTimes", "to be called {x} times"), ("toContain", "to include {x} / to contain {x}"))


def sorgente_matcher(t):
    """1.9.3 (S2): t is certainly the source of a vitest matcher (not the matcherHint form)"""
    return bool(MATCHER_SRC.search(t)) and not MATCHER_HINT.search(t)


def suggerimento_matcher(t):
    """1.9.3 (S2): the hint of a red if written as matcher source: the text vitest prints for it, when known"""
    m = re.search(r"\.?(to[A-Za-z]+)\s*\(([^()]*)\)", t)
    if m:
        for nome, forma in MATCHER_STAMPA:
            if m.group(1) == nome:
                return _msg.T("plan-check-193.matcher_use", f=forma.replace("{x}", m.group(2).strip() or "x"))
    return _msg.T("plan-check-193.matcher_generic")


def lint2(M, root, run=None):
    E, W = M["E"], M["W"]
    tests, steps = M["tests"], M["steps"]
    E.extend(M["G"])
    # 1.9.3 (S2): vitest does not print the matcher source in the error (the counterproof reads failureMessages of the
    # JSON report: message and stack). A red if of a vitest counterproof that is matcher source is refused; the texts of
    # the assertion column of a report: vitest module all matcher source too (N2-d: they could never prove the red)
    for tid in M["order"]:
        T = tests[tid]
        mt, _k = modulo(T["path"]) if T["path"] else (None, None)
        if mt is None:
            continue
        if T["mut"] and (mt.get("controprova") or {}).get("runner") == "vitest":
            a = T["mut"]["asserzione"]
            if sorgente_matcher(a):  # MATCHER-SRC
                E.append(_msg.T("plan-check-193.matcher_src", n=T["n"], id=tid, t=a, hint=suggerimento_matcher(a)))
            elif MATCHER_HINT.search(a):
                W.append(_msg.T("plan-check-193.matcher_hint", n=T["n"], id=tid, t=a))
        if mt.get("report") == "vitest" and T["texts"]:
            src = [x for x in T["texts"] if sorgente_matcher(x)]
            if src and len(src) == len(T["texts"]):  # MATCHER-SRC-ALL
                E.append(_msg.T("plan-check-193.matcher_src_all", n=T["n"], id=tid, texts=" | ".join(src)))
            elif src:
                W.append(_msg.T("plan-check-193.matcher_src_assert", n=T["n"], id=tid, texts=" | ".join(src)))
    # 1.9.3 (N2-c): a backslash-escaped backtick inside a single-backtick span is read as a literal backtick (names and
    # paths): the reviewer of the plan sees the reading (each cell of a table row, otherwise the whole line)
    for name in ("Piano di test", "File toccati", "Passi"):
        for n, t in M["sec"].get(name, []):
            for x in (cells(t) if t.lstrip().startswith("|") else [t]):
                vecchi = codes(x, False)
                if codes(x) != vecchi:  # CODE-ESCAPE
                    W.append(_msg.T("plan-check-193.code_escape", n=n,
                                    c=" · ".join(y for y in codes(x) if y not in vecchi)))
    covered = set(r for T in tests.values() for r in T["reqs"])
    known = set(r for n, r, v in M["reqs"])
    for n, r, ver in M["reqs"]:
        if r not in covered and not ver.lower().startswith(("non verificabile", "not verifiable")):  # CONTROLLO-REQUISITO-SENZA-TEST
            E.append(_msg.T("plan-check.req_no_test", n=n, r=r))
    for tid in M["order"]:
        for r in tests[tid]["reqs"]:
            if known and r not in known:
                W.append(_msg.T("plan-check.test_bad_req", n=tests[tid]["n"], id=tid, r=r))
    in_steps = set(x for S in steps for x in S["tests"])
    for tid in M["order"]:
        if tid not in in_steps:
            E.append(_msg.T("plan-check.test_no_step", n=tests[tid]["n"], id=tid))
        # harness-pt11: the test-red phase verifies the red on a text of the assertion (ID + position)
        if not tests[tid]["texts"] and not tests[tid]["mut"]:  # CONTROLLO-ASSERZIONE-LINT2
            E.append(_msg.T("plan-check.test_no_text", n=tests[tid]["n"], id=tid))
        # harness-pt15 (D): an EXISTING non-regression test cannot be shown red on the stubbed base; in the
        # table it stops the cycle at test-red. It goes in a note under the table.
        if INVARIANZA.match(tests[tid]["asserzione"]):  # CONTROLLO-NON-REGRESSIONE-LINT2
            E.append(_msg.T("plan-check.test_invariance", n=tests[tid]["n"], id=tid))
        # 1.8.0 (D4.4): the red on the base is an assertion, never a compilation or import error (a stub is due)
        mt, _k = modulo(tests[tid]["path"]) if tests[tid]["path"] else (None, None)
        rc_ = nomi().rosso_di_compilazione(tests[tid]["asserzione"], (mt or {}).get("simbolo_mancante") or [])
        if rc_ and run is not None:  # ROSSO-COMPILAZIONE-LINT2 (not in taglia: the size of an approved plan does not change)
            E.append(_msg.T("plan-check-180.red_compile", n=tests[tid]["n"], id=tid, t=rc_))
    E.extend(id_py(M))  # CONTROLLO-ID-PY-LINT2
    E.extend(firma_base(M, root))  # CONTROLLO-FIRMA-LINT2
    W.extend(report_nessuno(M))
    W.extend(nomi_persi(M))  # MUT-NOMI-PERSI
    files = set(M["files"])
    for S in steps:
        for x in S["tests"]:
            if x not in tests:
                W.append(_msg.T("plan-check.step_bad_test", n=S["n"], id=S["id"], t=x))
        for f in S["files"]:
            if f not in files:
                E.append(_msg.T("plan-check.step_not_touched", n=S["n"], id=S["id"], f=f))
            if not path_ok(root, f, M):
                E.append(_msg.T("plan-check.step_path", n=S["n"], id=S["id"], f=f))
    if run is not None:   # the probes (B10): None = not checked (taglia measures the structure only)
        _ok, e2, w2 = sonde(M, run, root)  # CONTROLLO-SONDE-LINT2
        E.extend(e2)
        W.extend(w2)
    for n, t in M["plan"]:
        if RISK.search(t) and not any(re.search(r"(?<![A-Za-z0-9._-])" + re.escape(tid) + r"(?![A-Za-z0-9._-])", t) for tid in tests):
            E.append(_msg.T("plan-check.risk_no_test", n=n))
    rows = []
    for tb in tables(M["sec"].get("Stringhe e data-test", [])):
        if tb["hdr"] not in STR_HDRS:
            E.append(_msg.T("plan-check.str_table", n=tb["n"]))
            continue
        for n, c in tb["rows"]:
            ver = None   # waiver: verificato column = `file` - reason (long or short dash)
            if len(tb["hdr"]) == 4 and len(c) == 4:
                v, c = c[3].strip(), c[:3]
                if v.lower() not in NONE:
                    vs = re.split(r"\s+(?:" + chr(0x2014) + r"|-)\s+", v, maxsplit=1)
                    if codes(vs[0], False) != codes(vs[0]):  # STR-ESCAPE (verificato)
                        E.append(_msg.T("plan-check-193.str_escape", n=n, v=" · ".join(codes(vs[0]))))
                    vc = codes(vs[0], False)
                    vf = (vc[0] if vc else vs[0]).strip()
                    why = vs[1].strip() if len(vs) > 1 else ""
                    if not rel_ok(vf) or not why:
                        E.append(_msg.T("plan-check.str_verified", n=n))
                    else:
                        ver = (vf, why)
            az, tp = (c[0].strip().lower(), c[1].strip().lower()) if len(c) == 3 else ("", "")
            az, tp = STR_AZ.get(az, az), STR_TP.get(tp, tp)
            # 1.9.3 (N2-c): a longer value would find fewer existing tests: the two readings must agree
            if c[2:3] and codes(c[2], False) != codes(c[2]):  # STR-ESCAPE
                E.append(_msg.T("plan-check-193.str_escape", n=n, v=" · ".join(codes(c[2]))))
            cs = codes(c[2], False) if len(c) == 3 else []
            val = cs[0] if cs else (c[2].strip().strip("\u00ab\u00bb\"") if len(c) == 3 else "")
            if az not in ("aggiunge", "toglie") or tp not in ("stringa", "data-test") or not val:
                E.append(_msg.T("plan-check.str_row", n=n))
                continue
            rows.append((n, az, tp, val, ver))
    if rows:
        hits = find_hits(root, [(tp, val) for n, az, tp, val, ver in rows])
        touched = set(M["files"]) | set(f for S in steps for f in S["files"]) | set(T["path"] for T in tests.values())
        e2e = set(x.group(1) for n, t in M["sec"].get("Piano di test", []) for x in [E2E.match(t)] if x)
        for n, az, tp, val, ver in rows:
            byfile = {}
            for rel, ln, neg in hits.get(val, []):
                byfile.setdefault(rel, []).append((ln, neg))
            if ver and ver[0] not in byfile:
                W.append(_msg.T("plan-check.str_unused_waiver", n=n, f=ver[0], tp=tp, val=val))
            for rel, occ in byfile.items():
                pos = [ln for ln, neg in occ if not neg]
                if az == "aggiunge":
                    W.append(_msg.T("plan-check.str_already", n=n, tp=tp, val=val, rel=rel, ln=occ[0][0]))
                elif rel in touched:
                    continue
                elif "/e2e/" in "/" + rel and os.path.basename(rel) in e2e:
                    continue
                elif not pos:
                    W.append(_msg.T("plan-check.str_absence", n=n, tp=tp, val=val, rel=rel, ln=occ[0][0]))
                elif ver and ver[0] == rel:
                    W.append(_msg.T("plan-check.str_waived", n=n, tp=tp, val=val, rel=rel, ln=pos[0], why=ver[1]))
                else:
                    E.append(_msg.T("plan-check.str_asserted", n=n, tp=tp, val=val, rel=rel, ln=pos[0]))
    for w in W:
        print("AVVISO: " + w)
    for e in E:
        print("VIOLAZIONE: " + e)
    if E:
        return 1
    print("lint2: OK")
    return 0


def to_mnt(p):
    p = p.replace("\\", "/")
    if p.startswith("//?/"):   # prefix of Windows long paths, stripped like maat_cygm
        p = p[4:]
    m = re.match(r"^([A-Za-z]):/(.*)$", p) or re.match(r"^/([A-Za-z])/(.*)$", p)
    return "/mnt/" + m.group(1).lower() + "/" + m.group(2) if m else p


def su_windows():
    """le righe vanno in WSL solo su Windows (come run_cp di run-phase.sh): altrove si eseguono dirette"""
    return os.name == "nt" or sys.platform.startswith(("cygwin", "msys"))


def maat_dir(wsl):
    p = (os.environ.get("MAAT_ROOT") or _CONF["mc"].PLUGIN).replace("\\", "/").rstrip("/")
    return to_mnt(p) if wsl else p


def py_wsl(m, root):
    """{python} di un modulo wsl, con la ricerca di gates.sh: i candidati del modulo (relativi alla radice), poi
    piattaforma.python (relativo al repo), poi python3; vince il primo che esiste (il file del repo e lo stesso visto
    da WSL), in forma /mnt. Un nome senza / vale com e ma NON e verificato: gates.sh lo cerca nel PATH di WSL (e se
    manca passa al candidato dopo), qui non si chiama WSL; la riga lo dichiara (riga_cmd). Ritorna (interprete,
    verificato); nessuno: (None, True) (python WSL assente)."""
    if os.environ.get("FIC_GATES_VENV_PY"):
        return os.environ["FIC_GATES_VENV_PY"], True
    mc = _CONF["mc"]
    v, base = m.get("python"), mc.norm(m["radice"])
    if not v:
        v, base = (_CONF["cfg"].get("piattaforma") or {}).get("python") or "python3", ""
    for c in (v if isinstance(v, list) else [v]):
        c = c.replace("\\", "/")
        if "/" not in c:
            return c, False
        if c.startswith("/") or re.match(r"^[A-Za-z]:/", c):
            p = c
        else:
            p = "/".join(x for x in (root.replace("\\", "/").rstrip("/"), base, mc.norm(c)) if x)
        if os.path.lexists(p):
            return to_mnt(p), True
    return None, True


def avvolgi(wsl, inner):
    """la riga in WSL (wsl -- bash -lc <riga quotata per bash: gli apici di espandi diventano \x27\\\x27\x27>) o diretta"""
    return "wsl -- bash -lc " + _CONF["mc"].sq(inner) if wsl else inner


def riga_cmd(m, tipo, root, run, file=(), test=()):
    """la riga di shell di comandi.<tipo> del modulo, da comando() di maat-config.py (stessa espansione di gates.sh):
    cd nella cartella del comando, poi il comando. Modulo ambiente wsl su Windows: dentro WSL, con {maat}, {python} e
    {report} in forma /mnt. {report}: <run>/gen/tests-<modulo>.junit.xml (o .report). Dentro WSL anche MAAT_CONFIG,
    se impostata, in forma /mnt (come in_wsl di gates.sh). {python} preso per nome (non verificato in WSL): un
    commento in coda lo dichiara. Comando non risolvibile: NON DISPONIBILE e il motivo."""
    mc = _CONF["mc"]
    wsl = m.get("ambiente") == "wsl" and su_windows()
    root = root.replace("\\", "/").rstrip("/")
    rep = os.path.abspath(os.path.join(run, "gen", "tests-%s.%s" % (
        m["nome"], "junit.xml" if m.get("report") == "junit" else "report"))).replace("\\", "/")
    env = {"MAAT_ROOT": maat_dir(wsl)}
    nota = ""
    if wsl and "{python}" in mc.testo(m.get("comandi", {}).get(tipo)):
        py, verificato = py_wsl(m, root)
        if py is None:
            return "NON DISPONIBILE \u2014 " + _msg.T("plan-check.gen_no_wsl_py", m=m["nome"])
        if not verificato:
            nota = "  # " + _msg.T("plan-check.gen_unverified", py=py)
        env["FIC_GATES_VENV_PY"] = py
    prima = {k: os.environ.get(k) for k in env}
    os.environ.update(env)
    try:
        cart, riga = mc.comando(_CONF["cfg"], m["nome"], tipo, file=list(file), test=list(test),
                                report=to_mnt(rep) if wsl else rep, root=root)[0]
    except mc.Uscita as u:
        return "NON DISPONIBILE — " + (u.messaggio or _msg.T("plan-check.gen_no_cmd", tipo=tipo, m=m["nome"], code=u.codice))
    finally:
        for k, v in prima.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    d = to_mnt(root + ("/" + cart if cart else "")) if wsl else cart
    pre = ""
    if wsl and os.environ.get("MAAT_CONFIG"):   # outside WSL the line inherits the environment: nothing to add
        pre = "export MAAT_CONFIG=" + mc.sq_se_serve(to_mnt(os.environ["MAAT_CONFIG"].replace("\\", "/"))) + "; "
    return avvolgi(wsl, pre + ("cd " + mc.sq_se_serve(d) + " && " if d else "") + riga) + nota


def riga_cp(muts, root, run):
    """la riga delle controprove: counterproof.sh del plugin su <run>/counterproof/mutations.json, con PROJECT_ROOT
    (e MAAT_CONFIG se impostata); dentro WSL solo su Windows e con un modulo delle mutazioni ambiente wsl (run_cp)"""
    mc = _CONF["mc"]
    wsl = su_windows() and any((modulo(e["file"])[0] or {}).get("ambiente") == "wsl" for e in muts)
    tr = to_mnt if wsl else (lambda x: x)
    mj = os.path.abspath(os.path.join(run, "counterproof", "mutations.json")).replace("\\", "/")
    env = "PROJECT_ROOT=" + mc.sq_se_serve(tr(root.replace("\\", "/").rstrip("/")))
    if os.environ.get("MAAT_CONFIG"):
        env += " MAAT_CONFIG=" + mc.sq_se_serve(tr(os.environ["MAAT_CONFIG"].replace("\\", "/")))
    return avvolgi(wsl, env + " bash " + mc.sq_se_serve(maat_dir(wsl) + "/scripts/counterproof.sh") + " " + mc.sq_se_serve(tr(mj)))


def gen(M, root, run, fp):
    for w in M["W"]:
        print("AVVISO: " + w)
    if M["G"]:
        for e in M["G"]:
            print("VIOLAZIONE: " + e)
        return 1
    tests = M["tests"]
    # vitest:/pytest: lists by DECLARED RUNNER of the test module (controprova.runner, like runner() and
    # counterproof.sh), paths relative to the module root; the other tests (outside the modules, under the packages,
    # comando runner or none) in altri:, with the repo path. per_mod: the tests of each module, for the commands.
    vit, pyt, other = [], [], []
    per_mod = {"vitest": [], "pytest": []}   # [(module, [repo paths])] in order of first appearance
    for tid in M["order"]:
        p = tests[tid]["path"]
        mt, kt = modulo(p)
        rn = (mt.get("controprova") or {}).get("runner") if mt is not None and kt == "radice" else None
        if rn in per_mod:
            x, lst = rel_radice(mt, p), (vit if rn == "vitest" else pyt)
            g = next((v for k, v in per_mod[rn] if k["nome"] == mt["nome"]), None)
            if g is None:
                g = []
                per_mod[rn].append((mt, g))
            if p not in g:
                g.append(p)
        else:
            x, lst = p, other
        if x not in lst:
            lst.append(x)
    pav = [(canon(PAV.match(t).group(1)), t) for n, t in M["sec"].get("Piano di test", []) if PAV.match(t)]
    # L2 (harness-pt11): after the test-red phase (test-red/rossi.json) the mutations of NEW files with the red on
    # the stubbed base proven are marked absorbed; counterproof.sh skips them, finalize.sh rechecks them (l2).
    # Finalize criterion (final=True: stub = symbols exported NOW): when test-red closes the code is the
    # stubs just recorded, so nothing changes; regenerated after the implementation (cp_from_gen of run-phase.sh,
    # L2 promotion of the driver) it does not absorb what finalize would reject.
    l2 = l2_eval(M, root, run, True) if os.path.isfile(os.path.join(run, "test-red", "rossi.json")) else {}
    muts, absorbed = [], []
    for tid in M["order"]:
        T = tests[tid]
        m = T["mut"]
        if not m:
            continue
        mt, _kt = modulo(T["path"])
        # the pytest runner of the counterproofs wants the node id (<file>::<nome>), the others the test name
        pyid = mt is not None and (mt.get("controprova") or {}).get("runner") == "pytest"
        e = {"id": tid, "file": m["file"], "simbolo": m["simbolo"],
             "mutazione": {"cerca": m["cerca"], "sostituisci": m["sostituisci"]},
             "test": {"percorso": T["path"]},
             "rosso_se": {"test_id": T["path"] + "::" + T["name"] if pyid else T["name"],
                          "asserzione": m["asserzione"]}}
        for s, t in pav:
            if re.search(r"(?<![A-Za-z0-9._-])" + re.escape(tid) + r"(?![A-Za-z0-9._-])", t):
                e["superficie"] = s
                break
        if l2.get(tid) == "":
            e["assorbita"] = True
            e["motivo"] = "L2: " + _msg.T("plan-check.gen_l2_reason")
            absorbed.append(tid)
        muts.append(e)
        fpath = os.path.join(root, m["file"])
        if not os.path.isfile(fpath):
            print("AVVISO: " + _msg.T("plan-check.gen_mut_missing", id=tid, f=m["file"]))
        else:
            with open(fpath, "rb") as fh:
                data = fh.read()
            c = m["cerca"].encode("utf-8")
            k = data.count(c)
            if k == 0 and b"\r\n" in data and b"\n" in c:
                k = data.count(c.replace(b"\n", b"\r\n"))
            if k != 1:
                print("AVVISO: " + _msg.T("plan-check.gen_mut_count", id=tid, k=k, f=m["file"]))
    lines = ["Plan format: 2", "Impronta piano: " + fp, "Test level: " + M["level"],
             "vitest: " + (" ".join(vit) or "(nessuno)"), "pytest: " + (" ".join(pyt) or "(nessuno)"),
             "altri: " + (" ".join(other) or "(nessuno)")]
    # the commands: comandi.test and comandi.lint of the module, expanded by comando() of maat-config.py (riga_cmd)
    for rn in ("vitest", "pytest"):
        for mt, g in per_mod[rn]:
            lines.append("cmd %s: %s" % (rn, riga_cmd(mt, "test", root, run, test=g)))
    if M["level"] == "full":   # lint: every file of the plan for the module (root or packages), like gates.sh
        for mt in conf()["moduli"]:
            if "lint" not in mt.get("comandi", {}):
                continue
            fl = [f for f in M["files"] if (modulo(f)[0] or {}).get("nome") == mt["nome"]]
            if fl:
                lines.append("cmd lint: " + riga_cmd(mt, "lint", root, run, file=fl))
    if muts:
        lines.append("cmd counterproof: " + riga_cp(muts, root, run))
    lines.append("mutazioni: %d" % len(muts))
    for b in M["blocks"]:
        lines.append("blocco %s: scrive=%s \u00b7 dopo=%s" % (b["id"], ",".join(b["files"]) or "(nessuno)", ",".join(b["deps"]) or "nessuno"))
    os.makedirs(os.path.join(run, "gen"), exist_ok=True)
    with open(os.path.join(run, "gen", "procedura.txt"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")
    mj = os.path.join(run, "counterproof", "mutations.json")
    if muts:
        os.makedirs(os.path.dirname(mj), exist_ok=True)
        with open(mj, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(muts, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
    elif os.path.isfile(mj):
        os.unlink(mj)
    for l in lines:
        print(l)
    for tid in absorbed:
        print("gen: " + _msg.T("plan-check.gen_absorbed", id=tid))
    print("gen: " + _msg.T("plan-check.gen_written", path=os.path.join(run, "gen", "procedura.txt").replace(os.sep, "/"), extra=(" " + _msg.T("plan-check.gen_and_mut")) if muts else ""))
    return 0


def surf_of(p):
    """superfici del percorso (relativo al repo): ogni regola {superficie, regex} di piano.superfici_critiche di
    maat.json la cui regex si trova nel percorso (re.search); nessuna regola = nessuna superficie"""
    conf()
    return {s for s, rx in _CONF["sup"] if rx.search(p)}


def is_mig(p):
    """il percorso e un file di migrazione: una regex di piano.migrazioni di maat.json si trova nel percorso"""
    conf()
    return any(rx.search(p) for rx in _CONF["mig"])


def route(M, diff):
    paths = []
    def add(p, where):
        p = re.sub(r":[0-9]+(-[0-9]+)?$", "", p.split("::")[0].strip())
        if p and "/" in p and " " not in p and (p, where) not in paths:
            paths.append((p, where))
    if M["is2"]:
        for f in M["files"]:
            add(f, "piano")
        for S in M["steps"]:
            for f in S["files"]:
                add(f, "piano")
        for b in M["blocks"]:
            for f in b["files"]:
                add(f, "piano")
        for T in M["tests"].values():
            add(T["path"], "piano")
    else:
        for n, t in M["plan"]:
            for c in codes(t):
                add(c, "piano")
    text = [(_msg.T("plan-check.route_plan_line", n=n), t) for n, t in M["plan_all"]]
    if diff:
        with open(diff, encoding="utf-8", errors="replace") as fh:
            for i, l in enumerate(fh.read().split("\n")):
                m = re.match(r"^diff --git a/(\S+) b/(\S+)", l)
                if m:
                    add(m.group(1), "diff")
                    add(m.group(2), "diff")
                elif l[:1] in "+-" and not l.startswith("+++") and not l.startswith("---"):
                    text.append((_msg.T("plan-check.route_diff_line", n=i + 1), l[1:]))
    ev = {}
    mig = []
    for p, where in paths:
        for s in surf_of(p):
            ev.setdefault(s, []).append(p)
        if is_mig(p) and p not in mig:
            mig.append(p)
    for where, t in text:
        m = DESTR.search(t)
        if m:
            ev.setdefault("distruttiva", []).append(_msg.T("plan-check.route_keyword", k=m.group(0).strip(), where=where))
    decl = M["declared"]
    dset = set(x for x in (decl or []) if x in VOCAB)
    if "distruttiva" in dset and "distruttiva" not in ev:
        ev["distruttiva"] = [_msg.T("plan-check.route_declared")]
    det = [s for s in VOCAB if s in ev]
    nl = len(M["plan_all"])
    print(_msg.T("plan-check.route_lines", n=nl))
    print(_msg.T("plan-check.route_migration") + ": " + (", ".join(mig) if mig else "no"))
    for s in det:
        print(_msg.T("plan-check.route_surface", s=s, ev=", ".join(ev[s][:3]) + (" (+%d)" % (len(ev[s]) - 3) if len(ev[s]) > 3 else "")))
    print(_msg.T("plan-check.route_detected") + ": " + (", ".join(det) or "nessuna"))
    print(_msg.T("plan-check.route_declared_label") + ": " + ("(assente)" if decl is None else (", ".join(decl) or "(vuota)")))
    why = []
    if nl > 150:
        why.append(_msg.T("plan-check.route_why_lines", n=nl))
    if mig:
        why.append(_msg.T("plan-check.route_why_mig"))
    if det:
        why.append(_msg.T("plan-check.route_why_det") + ": " + ", ".join(det))
    if decl is None:
        why.append(_msg.T("plan-check.route_why_nodecl"))
    elif decl != ["nessuna"]:
        why.append(_msg.T("plan-check.route_why_decl") + ": " + (", ".join(decl) or "(vuota)"))
    a = [s for s in det if s not in dset]
    b = [s for s in VOCAB if s in dset and s not in det]
    if a or b:
        d = []
        if a:
            d.append(_msg.T("plan-check.route_det_undecl") + ": " + ", ".join(a))
        if b:
            d.append(_msg.T("plan-check.route_decl_undet") + ": " + ", ".join(b))
        print(_msg.T("plan-check.route_mismatch") + ": " + " \u00b7 ".join(d))
        why.append(_msg.T("plan-check.route_why_mismatch"))
    if why:
        print("Percorso: pieno \u2014 " + " \u00b7 ".join(why))
    else:
        print("Percorso: leggero \u2014 " + _msg.T("plan-check.route_light"))
    return 0


SKEL_STEPS, SKEL_FILES, PLAN_LINES = 15, 40, 400


def skeleton(M):
    """harness-pt12: scheletro sotto o sopra il tetto (passi, file) e piano completo entro le righe"""
    files = list(M["files"])
    for S in M["steps"]:
        for f in S["files"]:
            if f not in files:
                files.append(f)
    ns, nf, nl = len(M["steps"]), len(files), len(M["plan_all"])
    if not ns:
        print("AVVISO: " + _msg.T("plan-check.skel_no_steps"))
    decl = M["declared"]
    print(_msg.T("plan-check.skel_steps", n=ns, cap=SKEL_STEPS))
    print(_msg.T("plan-check.skel_files", n=nf, cap=SKEL_FILES))
    print(_msg.T("plan-check.skel_surfaces") + ": " + ("(assente)" if decl is None else (", ".join(decl) or "(vuota)")))
    print(_msg.T("plan-check.skel_lines", n=nl, cap=PLAN_LINES))
    over = []
    if ns > SKEL_STEPS:  # TETTO-PASSI
        over.append(_msg.T("plan-check.skel_over_steps", n=ns, cap=SKEL_STEPS))
    if nf > SKEL_FILES:
        over.append(_msg.T("plan-check.skel_over_files", n=nf, cap=SKEL_FILES))
    if nl > PLAN_LINES:
        over.append(_msg.T("plan-check.skel_over_lines", n=nl, cap=PLAN_LINES))
    if M["taglio"]:
        print("Taglio: " + M["taglio"])
    if over and M["taglio"].lower().startswith(("rifiutato", "rejected")):  # DECISIONE-TAGLIO
        print("Scheletro: SOPRA IL TETTO — " + " · ".join(over)
              + ": " + _msg.T("plan-check.skel_cut_refused"))
        return 0
    if over:
        print("Scheletro: SOPRA IL TETTO — " + " · ".join(over)
              + ": " + _msg.T("plan-check.skel_cut_proposal"))
        return 1
    print("Scheletro: SOTTO IL TETTO \u2014 " + _msg.T("plan-check.skel_under"))
    return 0


# ---- 1.7.0: the size of the cycle (taglia), from verifiable facts only (header of this file) ----
SIZE_CAPS = (("file_sorgente", 3), ("file_nuovi", 1), ("passi", 6), ("requisiti", 12), ("test", 10),
             ("righe", 250), ("simboli_pubblici", 2))
SIZE_CRIT = ("permessi", "dati", "distruttiva")
# F11, at word boundaries, case-insensitive (D6: a false positive costs only the full flow); a project may ADD words
# (piano.taglia.parole_sicurezza), never remove these
SIZE_SEC = (r"(?!author(?:s|ed|ing|ship)?\b)auth\w*", r"passwords?", r"passwd", r"secrets?", r"credential\w*",
            r"(?:access|auth|api)[ _-]?tokens?", r"(?:en|de)?crypt\w*", r"permission\w*", r"privilege\w*", r"sudo",
            r"chmod", r"eval\(", r"exec\(", r"shell\s*=\s*True", r"sql", r"inject\w*", r"sanitiz\w*", r"csrf",
            r"xss", r"cookies?", r"sessions?")
# 1.8.0 (A2): the negated mentions of the plan template do not count for F11. In each sentence (split on "." or ";")
# the list of areas right before ": no implication" (or the Italian token) is ignored: the plan template makes every
# plan write "…, permissions, …: no implication". Only the two canonical tokens (not "none", not "unchanged"), and only
# when the token ends there (end of the sentence, or a non-word character: "(", ","): "no implication for X" is not
# the template. "**" and case do not matter. The rest of the sentence and every other sentence count as before.
SIZE_NEG = re.compile(r"(?:no implication|nessuna implicazione)(?![ \t]*\w)", re.I)


def size_negated(t):
    """The (start, end) spans of t whose security words F11 ignores (the negated lists of the template)."""
    u = t.replace("**", "  ")   # same offsets as t
    spans, s = [], 0
    for e in [m.start() for m in re.finditer(r"[.;]", u)] + [len(u)]:
        sent = u[s:e]
        for m in SIZE_NEG.finditer(sent):
            c = sent[:m.start()].rstrip()
            if not c.endswith(":"):
                continue
            a = sent.rfind(":", 0, len(c) - 1) + 1   # the list starts after the previous colon of the sentence
            spans.append((s + a, s + len(c) - 1))
        s = e + 1
    return spans
# F4: the id families always counted in the spec, plus those of the traceability table
SIZE_REQ = ("RF", "RNF", "NFR", "FR", "CA", "AC", "REQ", "R")
SIZE_REQUEST = re.compile(r"^(?:Size request|Taglia richiesta):[ \t]*(.*)$")
# F13: files that define no public symbol (documents, data, styles, images) count 0; a language not listed here and
# not ruled below (shell, for example) is not measurable (D9): piena
SIZE_NOCODE = (".md", ".markdown", ".txt", ".rst", ".json", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".csv", ".tsv",
               ".lock", ".css", ".scss", ".sass", ".less", ".html", ".htm", ".svg", ".png", ".jpg", ".jpeg", ".gif",
               ".ico", ".xml")
SIZE_JS = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte")
GO_SYM = re.compile(r"^(?:func[ \t]+(?:\([^)]*\)[ \t]*)?|type[ \t]+|var[ \t]+|const[ \t]+)([A-Z]\w*)")
JS_CJS = re.compile(r"^[ \t]*(?:module\.)?exports(?:\.(\w+))?[ \t]*=(?!=)")
# the catalog keys of each fact: (label of its line, short label of the Taglia: line)
SIZE_LAB = {
    "F1": (lambda: _msg.T("plan-check-170.l_f1"), lambda: _msg.T("plan-check-170.s_f1")),
    "F2": (lambda: _msg.T("plan-check-170.l_f2"), lambda: _msg.T("plan-check-170.s_f2")),
    "F3": (lambda: _msg.T("plan-check-170.l_f3"), lambda: _msg.T("plan-check-170.s_f3")),
    "F4": (lambda: _msg.T("plan-check-170.l_f4"), lambda: _msg.T("plan-check-170.s_f4")),
    "F5": (lambda: _msg.T("plan-check-170.l_f5"), lambda: _msg.T("plan-check-170.s_f5")),
    "F6": (lambda: _msg.T("plan-check-170.l_f6"), lambda: _msg.T("plan-check-170.s_f6")),
    "F7": (lambda: _msg.T("plan-check-170.l_f7"), lambda: _msg.T("plan-check-170.s_f7")),
    "F8": (lambda: _msg.T("plan-check-170.l_f8"), lambda: _msg.T("plan-check-170.s_f8")),
    "F9": (lambda: _msg.T("plan-check-170.l_f9"), lambda: _msg.T("plan-check-170.s_f9")),
    "F10": (lambda: _msg.T("plan-check-170.l_f10"), lambda: _msg.T("plan-check-170.s_f10")),
    "F11": (lambda: _msg.T("plan-check-170.l_f11"), lambda: _msg.T("plan-check-170.s_f11")),
    "F12": (lambda: _msg.T("plan-check-170.l_f12"), lambda: _msg.T("plan-check-170.s_f12")),
    "F13": (lambda: _msg.T("plan-check-170.l_f13"), lambda: _msg.T("plan-check-170.s_f13")),
    "F14": (lambda: _msg.T("plan-check-170.l_f14"), lambda: _msg.T("plan-check-170.s_f14")),
}


def size_clean(p):
    return re.sub(r":[0-9]+(-[0-9]+)?$", "", p.split("::")[0].strip())


def size_names(ext, lines):
    out = []
    for l in lines:
        if ext == ".py":
            m = PY_DEF.match(l)   # F13-PY: top level only, a method or a nested function is not public API
            if m:
                out.append(m.group(1))
        elif ext in SIZE_JS:
            m = TS_EXP.match(l)  # F13-JS
            if m:
                out.append(m.group(1))
                continue
            m = TS_EXP_LIST.match(l)
            if m:
                out += [x.strip().split(" as ")[-1].strip() for x in m.group(1).split(",") if x.strip()]
                continue
            if TS_EXP_ANON.match(l):
                out.append("default")
                continue
            m = JS_CJS.match(l)
            if m:
                out.append(m.group(1) or "module.exports")
        elif ext == ".go":
            m = GO_SYM.match(l)  # F13-GO
            if m:
                out.append(m.group(1))
    return out


def size_sym(path, added, removed):
    """F13 for one file: the public names on the added lines minus those on the removed lines (a changed signature
    is not a new symbol); 0 for a file that defines none (SIZE_NOCODE); None = no rule for the language (D9)."""
    ext = os.path.splitext(path)[1].lower()
    if ext in SIZE_NOCODE:
        return 0
    if ext != ".py" and ext != ".go" and ext not in SIZE_JS:  # SIMBOLI-NON-MISURABILI
        return None
    rm = set(size_names(ext, removed))
    return len([x for x in size_names(ext, added) if x not in rm])


def size_diff(diff):
    """(paths, {path: (added, removed)}, deleted, changed lines) of a unified git diff; None if unreadable"""
    try:
        with open(diff, encoding="utf-8", errors="replace") as fh:
            t = fh.read().replace("\r", "")
    except OSError:
        return None
    # 1.7.0 review: the paths come from the "--- a/" and "+++ b/" lines (to the end of the line: a path with spaces
    # too), the "diff --git" header only when it is unambiguous; a file whose path cannot be read makes the whole
    # diff not measurable (None). "rename from" is a deletion of the old path (F12), "new file mode" a new file (F2).
    paths, files, deleted, text, new = [], {}, [], [], []
    st = {}

    def chiudi():   # the file of the header just read; False if its path is unknown
        if not st:
            return True
        cur = st.get("b") or st.get("rto") or st.get("hb")
        if not cur:
            return False
        for p in (st.get("a"), st.get("ha"), st.get("rfrom"), st.get("rto"), cur):
            if p and p not in paths:
                paths.append(p)
        files.setdefault(cur, ([], []))
        if st.get("del"):
            deleted.append(cur)
        if st.get("rfrom"):  # RINOMINA-ELIMINA
            deleted.append(st["rfrom"])
        if st.get("new"):
            new.append(cur)
        st["cur"] = cur
        return True

    cur, hdr = None, False
    for i, l in enumerate(t.split("\n")):
        if l.startswith("diff --git "):
            if hdr and not chiudi():
                return None
            m = re.match(r"^diff --git a/(\S+) b/(\S+)$", l)
            st.clear()
            st.update({"ha": m.group(1), "hb": m.group(2)} if m else {"unreadable": True})
            cur, hdr = None, True
        elif hdr and l.startswith("--- "):
            p = l[4:].rstrip("\t")
            if p.startswith("a/"):
                st["a"] = p[2:]
            elif p != "/dev/null":
                return None
        elif hdr and l.startswith("+++ "):
            p = l[4:].rstrip("\t")
            if p.startswith("b/"):
                st["b"] = p[2:]
            elif p == "/dev/null" and st.get("a"):
                st["b"] = st["a"]
            else:
                return None
            if not chiudi():
                return None
            cur, hdr = st["cur"], False
        elif hdr and l.startswith("new file mode"):
            st["new"] = True
        elif hdr and l.startswith("deleted file mode"):
            st["del"] = True
        elif hdr and l.startswith("rename from "):
            st["rfrom"] = l[len("rename from "):]
        elif hdr and l.startswith("rename to "):
            st["rto"] = l[len("rename to "):]
        elif hdr and l.startswith("@@"):
            return None
        elif cur is None:
            continue
        elif l.startswith("+"):
            files[cur][0].append(l[1:])
            text.append((i + 1, l[1:]))
        elif l.startswith("-"):
            files[cur][1].append(l[1:])
            text.append((i + 1, l[1:]))
    if hdr and not chiudi():
        return None
    return paths, files, deleted, text, new


SIZE_TEST = re.compile(r"\.(test|spec)\.[cm]?[jt]sx?$|(^|/)test_[^/]*\.py$|_test\.(py|go)$|(^|/)conftest\.py$")


def size_is_test(p, cfg):
    """a test file by the project convention: the name (SIZE_TEST) or the specchio.a glob of a module of maat.json.
    A path in the file column of the test table that is neither counts as a source file (1.7.0 review)."""
    import fnmatch
    if SIZE_TEST.search(p):  # CONVENZIONE-TEST
        return True
    for m in (cfg or {}).get("moduli", []) or []:
        g = ((m.get("specchio") or {}).get("a") or "").replace("{m}", "*")
        if g and (fnmatch.fnmatch(p, g) or fnmatch.fnmatch(p, g.lstrip("*/"))):
            return True
    return False


def taglia(M, root, diff, ovr, touched=""):
    if os.environ.get("FIC_TAGLIA") == "off":   # a cycle started before 1.7: no size, the flow of 1.6 (driver.py)
        print("Taglia: piena — " + _msg.T("plan-check-170.why_off"))
        return 0
    nm = lambda why: _msg.T("plan-check-170.unmeasurable", why=why)
    sec = M["sec"]
    conf_ok = True
    try:
        r = conf()
    except SystemExit:   # maat.json invalid: conf has said why on stderr; every fact from it is not measurable
        conf_ok, r = False, {}
    tg = ((r.get("piano") or {}).get("taglia") or {}) if conf_ok else {}
    caps, badcap = dict(SIZE_CAPS), []
    for k, v in (tg.get("soglie") or {}).items():
        if k in caps and isinstance(v, int) and not isinstance(v, bool) and v >= 0:
            caps[k] = v
        else:
            badcap.append(str(k))
    words = list(SIZE_SEC) + [w if isinstance(w, str) and w else "(" for w in (tg.get("parole_sicurezza") or [])]
    try:
        sec_rx = re.compile("|".join(r"\b(?:%s)%s" % (w, "" if w.endswith(r"\(") else r"\b") for w in words), re.I)
    except re.error:
        sec_rx = None
    auto = tg.get("automatica", True)
    fmt1 = not M["is2"]
    decl_tests = set(T["path"] for T in M["tests"].values() if T["path"])   # the file column of the test table
    tpaths = set(p for p in decl_tests if size_is_test(p, r if conf_ok else {}))   # only real test files
    plan_paths = []
    for f in list(M["files"]) + [x for S in M["steps"] for x in S["files"]] + [x for b in M["blocks"] for x in b.get("files", [])]:
        p = size_clean(f)
        if p and p not in plan_paths:
            plan_paths.append(p)
    for p in sorted(decl_tests - tpaths):   # a "test" that does not follow the convention is a source file
        if p not in plan_paths:
            plan_paths.append(p)
    src = [p for p in plan_paths if p not in tpaths]
    dd = size_diff(diff) if diff else None
    # new: declared (new), or not in the repo yet, or "new file mode" in the diff (1.7.0 review: (new) is optional)
    newf = set(size_clean(x) for x in M["new_files"]) | set(dd[4] if dd else [])
    newf |= set(p for p in src if rel_ok(p) and not os.path.exists(os.path.join(root, p)))  # NUOVI-DAL-DISCO

    def why_sec(name):   # the reason a fact of a plan section is not measurable, or ""
        if fmt1:
            return _msg.T("plan-check-170.why_fmt1")
        return "" if name in sec else _msg.T("plan-check-170.why_sec", name=name)

    facts = []   # (id, kind num|bar, value, cap, items, unmeasurable reason, extra text)

    def num(fid, key, v, why, extra=""):
        facts.append((fid, "num", v, caps[key], [], why, extra))

    def bar(fid, items, why=""):
        facts.append((fid, "bar", None, None, items, why, ""))

    w = why_sec("File toccati") or ("" if M["files"] else _msg.T("plan-check-170.why_nopaths"))  # NESSUN-PERCORSO
    num("F1", "file_sorgente", len(src), w)
    num("F2", "file_nuovi", len([p for p in src if p in newf]), w)
    w = why_sec("Passi") or ("" if M["steps"] else _msg.T("plan-check-170.why_nosteps"))
    num("F3", "passi", len(M["steps"]), w)
    w = why_sec("Tracciabilit\u00e0 requisiti")
    tr = set(x for n, x, v in M["reqs"])
    pref = set(SIZE_REQ)
    for x in tr:
        mm = re.match(r"^([A-Za-z]+)-?[0-9]", x)
        if mm:
            pref.add(mm.group(1))
    idrx = re.compile(r"(?<![A-Za-z0-9_.-])((?:%s)-?[0-9]+(?:\.[0-9]+)*)(?![A-Za-z0-9_-])"
                      % "|".join(sorted((re.escape(x) for x in pref), key=len, reverse=True)))
    ids = set()
    for n, t in M["above"]:
        ids.update(idrx.findall(t))
    num("F4", "requisiti", max(len(tr), len(ids)), w or ("" if tr else _msg.T("plan-check.trace_no_rows")),
        _msg.T("plan-check-170.f4_detail", a=len(tr), b=len(ids)))  # F4-CONTA-LA-SPEC
    tbls = [tb for tb in tables(sec.get("Piano di test", [])) if tb["hdr"] in TEST_HDRS]
    w = why_sec("Piano di test") or ("" if tbls else _msg.T("plan-check.tp_no_table"))
    num("F5", "test", sum(len(tb["rows"]) for tb in tbls), w)
    num("F6", "righe", len(M["plan_all"]), "")

    dwhy = _msg.T("plan-check-170.why_diff", p=diff) if diff and dd is None else ""
    dpaths = dd[0] if dd else []
    tlines = []   # the touched.txt lines (--touched): the paths of the code written, spaces included
    if touched:
        try:
            with open(touched, encoding="utf-8", errors="replace") as fh:
                tlines = [x.strip("\r") for x in fh.read().split("\n") if x.strip()]
        except OSError:
            dwhy = dwhy or _msg.T("plan-check-170.why_diff", p=touched)
    every = plan_paths + [p for p in sorted(tpaths) if p not in plan_paths]
    every += [p for p in dpaths + tlines if p not in every]
    decl = M["declared"]
    dwhy7 = _msg.T("plan-check-170.why_nodecl") if decl is None else ""
    cwhy = "" if conf_ok else _msg.T("plan-check-170.why_conf")
    f7 = [s + " (" + _msg.T("plan-check-170.v_declared") + ")" for s in SIZE_CRIT if s in (decl or [])]
    f8 = [_msg.T("plan-check-170.v_declared")] if "contratto-api" in (decl or []) else []
    f9 = []
    if conf_ok:
        for p in every:
            ss = surf_of(p)
            f7 += [s + " (" + p + ")" for s in SIZE_CRIT if s in ss]  # F7-RILEVATA
            if "contratto-api" in ss:
                f8.append(p)
            if is_mig(p) and p not in f9:
                f9.append(p)
    bar("F7", f7, dwhy7 or cwhy or dwhy)
    bar("F8", f8, dwhy7 or cwhy or dwhy)
    bar("F9", f9, cwhy or dwhy)
    text = [(_msg.T("plan-check.route_plan_line", n=n), t) for n, t in M["plan_all"]]
    dtext = [(_msg.T("plan-check.route_diff_line", n=n), t) for n, t in (dd[3] if dd else [])]
    f10 = []
    for where, t in text + dtext:
        m = DESTR.search(t)  # F10-DESTR
        if m:
            f10.append(_msg.T("plan-check.route_keyword", k=m.group(0).strip(), where=where))
    bar("F10", f10, dwhy)
    f11, seen = [], set()
    # the Risk surfaces: line is the declaration itself (F7, F8), not a word of the change
    stext = [(w_, t) for w_, t in text if not (t.startswith("Risk surfaces:") or t.startswith("Superfici a rischio:"))]
    ntext = len(M["above_all"]) + len(stext)   # spec and plan: the negated lists of the template (A2); the diff: all
    for i, (where, t) in enumerate([(_msg.T("plan-check-170.spec_line", n=n), t) for n, t in M["above_all"]] + stext + dtext):
        neg = size_negated(t) if i < ntext else []
        for m in (sec_rx.finditer(t) if sec_rx else []):  # F11-SICUREZZA
            if any(a <= m.start() < b for a, b in neg):  # F11-NEGATA
                continue
            k = m.group(0).lower()
            if k not in seen:
                seen.add(k)
                f11.append("%s (%s)" % (m.group(0), where))
    bar("F11", f11, dwhy or ("" if sec_rx else _msg.T("plan-check-170.why_words")))
    if not diff:   # F12 and F13 are facts of the code written: only with --diff
        facts.append(("F12", "na", None, None, [], "", ""))
        facts.append(("F13", "na", None, None, [], "", ""))
    else:
        bar("F12", list(dd[2]) if dd else [], dwhy)
        sym, nosym = 0, []
        for p, (a, rm) in (dd[1].items() if dd else []):
            if p in tpaths or not a:
                continue
            k = size_sym(p, a, rm)
            if k is None:
                nosym.append(p)
            else:
                sym += k
        num("F13", "simboli_pubblici", sym, dwhy or (_msg.T("plan-check-170.why_sym", p=", ".join(nosym)) if nosym else ""))
    f14, f14bad = [], []
    for n, t in M["plan"]:
        m = SIZE_REQUEST.match(t)
        if m:
            v = m.group(1).strip()
            w0 = re.split(r"[^A-Za-z]", v, 1)[0].lower() if v else ""
            if w0 in ("full", "piena"):
                f14.append(v)
            else:
                f14bad.append(_msg.T("plan-check-170.v_invalid", v=v or "-"))
    bar("F14", f14 + f14bad, "")
    oop = []   # a path of the diff or of touched.txt the plan does not name (E3)
    for p in dpaths + tlines:
        if p not in plan_paths and p not in tpaths and p not in oop:
            oop.append(p)
    # 1.7.0 review: a plan that lint2 refuses is not measurable (a malformed table can hide files, steps, tests)
    import contextlib, io
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            rc2 = 0 if fmt1 else lint2(M, root)
    except SystemExit:
        rc2 = 1
    if rc2:  # LINT2-NON-MISURABILE
        v1 = [x[len("VIOLAZIONE: "):] for x in buf.getvalue().splitlines() if x.startswith("VIOLAZIONE: ")]
        facts.append(("FL", "bar", None, None, [], _msg.T("plan-check-170.why_lint2", n=len(v1), first=(v1 or ["-"])[0]), ""))

    light = ovr == "light"
    if badcap:
        facts.append(("F0", "bar", None, None, [], _msg.T("plan-check-170.why_caps", keys=", ".join(badcap)), ""))
    if not isinstance(auto, bool):
        facts.append(("F0", "bar", None, None, [], _msg.T("plan-check-170.why_auto_bad"), ""))
    none_ = _msg.T("plan-check-170.v_none")
    piena, tutti, fatti = [], [], []
    for fid, kind, v, cap, items, why, extra in facts:
        lab = SIZE_LAB[fid][1]() if fid in SIZE_LAB else {"F0": "piano.taglia", "FL": "lint2"}[fid]
        if kind == "na":
            print("%s %s: %s" % (fid, SIZE_LAB[fid][0](), _msg.T("plan-check-170.v_na")))
            fatti.append(fid + "=-")
            continue
        if why:
            val, fv = nm(why), "?"
        elif kind == "num":
            val, fv = "%d/%d" % (v, cap), "%d/%d" % (v, cap)
        else:
            val = ", ".join(items[:3]) + (" (+%d)" % (len(items) - 3) if len(items) > 3 else "") if items else none_
            fv = str(len(items))
        short = lab + " " + val if kind == "num" and not why else lab + ": " + val
        if fid in SIZE_LAB:
            print("%s %s: %s%s" % (fid, SIZE_LAB[fid][0](), val, (" " + extra) if extra and not why else ""))
            fatti.append("%s=%s" % (fid, fv))
        tutti.append(short)
        if why or (kind == "bar" and items) or (kind == "num" and v > cap and not light):  # SOGLIE-NUMERICHE
            piena.append(short)
    if diff or touched:
        print("%s: %s" % (_msg.T("plan-check-170.l_oop"), ", ".join(oop) if oop else none_))
        if oop:
            piena.append(_msg.T("plan-check-170.l_oop") + ": " + ", ".join(oop[:3]) + (" (+%d)" % (len(oop) - 3) if len(oop) > 3 else ""))
    if ovr == "full":
        ov = "override: --full"
        piena.insert(0, ov)
    elif light:
        ov = "override: --light"
    elif auto is False:
        ov = "override: " + _msg.T("plan-check-170.why_auto")
        piena.insert(0, ov)
    else:
        ov = "override: " + _msg.T("plan-check-170.ovr_none")
    print(ov)
    print("Fatti: " + " ".join(fatti))
    if piena:
        print("Taglia: piena \u2014 " + " \u00b7 ".join(piena))
    else:
        print("Taglia: piccola \u2014 " + " \u00b7 ".join(tutti + [ov]))
    return 0


# ---- harness-pt11: test-red phase (acceptance tests, stubs, verification of the reds) and L2 ----
IMPORT_JS = re.compile(r"Failed to load url|Failed to resolve import|Cannot find module|Cannot find package|does not provide an export named|is not exported by|Failed to parse source|Transform failed|SyntaxError|ERR_MODULE_NOT_FOUND")
IMPORT_PY = re.compile(r"ImportError|ModuleNotFoundError|SyntaxError|IndentationError|cannot import name")
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
TS_EXP = re.compile(r"^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:default[ \t]+)?(?:async[ \t]+)?(?:abstract[ \t]+)?(?:function\*?|const|let|var|class|interface|type|enum)[ \t]+([A-Za-z_$][\w$]*)", re.M)
TS_EXP_LIST = re.compile(r"^[ \t]*export[ \t]*(?:type[ \t]*)?\{([^}]*)\}", re.M)
TS_EXP_ANON = re.compile(r"^[ \t]*export[ \t]+default[ \t]+(?!(?:async[ \t]+)?(?:function|class)[ \t]+[A-Za-z_$])", re.M)
PY_DEF = re.compile(r"^(?:async[ \t]+)?(?:def|class)[ \t]+([A-Za-z]\w*)", re.M)
PY_ASSIGN = re.compile(r"^([A-Za-z]\w*)[ \t]*(?::[^=\n]*)?=(?!=)", re.M)
FAILH = re.compile(r"^\s*FAIL\s+(?:\|[^|]*\|\s+)?(\S+)(.*)$")
RANL = re.compile(r"^\s*(?:\u2713|\u276f|\u00d7|\u2193|FAIL)\s+(?:\|[^|]*\|\s+)?(\S+)")
SEPL = re.compile(r"\u23af{3,}")


def nrm(s):
    return " ".join(ANSI.sub("", s or "").split())


def jload(p):
    try:
        with open(p, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def jsave(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + ".tmp", "w", encoding="utf-8", newline="\n") as fh:
        json.dump(d, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    os.replace(p + ".tmp", p)


def acc_paths(M):
    """i file dei test di accettazione (tabella del piano di test), in ordine"""
    out = []
    for tid in M["order"]:
        p = M["tests"][tid]["path"]
        if p and p not in out:
            out.append(p)
    return out


STUB_ESISTENTI = "stub_esistenti"   # 1.8.0 (D4): the key of stubs.json for the stubs in existing files (never a path)
STUB_NON_MISURATO = "non misurato"   # its note for a language without the F13 regexes (a token, the same in every language)


def stub_files(M):
    """i file che il piano dichiara nuovi e che non sono test di accettazione: vi vanno gli stub"""
    tp = set(acc_paths(M))
    return [f for f in M["new_files"] if f not in tp]


def stub_existing(M):
    """1.8.0 (D4): the production files of File toccati that are NOT new and not acceptance test files: test-red may
    write in them only ADDITIVE stubs (run-phase.sh verify_red, nomi_test.diff_additivo), never logic"""
    tp, newf = set(acc_paths(M)), set(M["new_files"])
    return [f for f in M["files"] if f not in tp and f not in newf]


def cmd_accept(M):
    """scope della fase test-red: test <path> (i file di test del piano), nuovo <path> (i file nuovi) e, dalla 1.8.0,
    stub <path> (i file di produzione esistenti: solo stub additivi)"""
    for p in acc_paths(M):
        print("test " + p)
    for p in stub_files(M):
        print("nuovo " + p)
    for p in stub_existing(M):  # STUB-ESISTENTI
        print("stub " + p)
    return 0


def cmd_tests(M, root):
    """le righe dell impronta dei test di accettazione: sha256 del contenuto senza CR, due spazi, path"""
    import hashlib
    for p in sorted(acc_paths(M)):
        fp = os.path.join(root, p)
        if os.path.isfile(fp):
            with open(fp, "rb") as fh:
                h = hashlib.sha256(fh.read().replace(b"\r", b"")).hexdigest()
        else:
            h = "ABSENT"
        print(h + "  " + p)
    return 0


def exports(root, p):
    """simboli esportati di un file (None se assente): TS/JS export, Python def/class/nomi pubblici di modulo,
    .vue il componente (nome del file). Un export default anonimo vale il nome del file."""
    try:
        with open(os.path.join(root, p), encoding="utf-8", errors="replace") as fh:
            s = fh.read()
    except OSError:
        return None
    out = []

    def add(x):
        if x and x not in out:
            out.append(x)
    base_name = os.path.splitext(os.path.basename(p))[0]
    if p.endswith(".py"):
        for m in PY_DEF.finditer(s):
            add(m.group(1))
        for m in PY_ASSIGN.finditer(s):
            add(m.group(1))
    elif p.endswith(".vue"):
        add(base_name)
    else:
        for m in TS_EXP.finditer(s):
            add(m.group(1))
        for m in TS_EXP_LIST.finditer(s):
            for x in m.group(1).split(","):
                w = x.split()
                if w:
                    add(w[-1])
        if TS_EXP_ANON.search(s):
            add(base_name)
    return sorted(out)


def mentioned(root, paths, sym):
    rx = re.compile(r"(?<![\w$])" + re.escape(sym) + r"(?![\w$])")
    for p in paths:
        try:
            with open(os.path.join(root, p), encoding="utf-8", errors="replace") as fh:
                if rx.search(fh.read()):
                    return True
        except OSError:
            continue
    return False


def cmd_stubs(M, root, run, diffp=""):
    """alla chiusura OK di test-red: i simboli degli stub di ogni file nuovo -> <run>/test-red/stubs.json. 1.8.0 (D4):
    con --diff (il diff pre-tree -> post-tree dei file `stub`, git diff -w) anche stub_esistenti: {path: {simboli}} i
    nomi pubblici aggiunti (le regex di F13, size_names: Go, Python, JS/TS), per gli altri linguaggi {simboli: null,
    nota: non misurato}. Fuori da L2: l2_eval guarda solo i file nuovi, e stubs[<file esistente>] non viene scritto"""
    d = {}
    for f in stub_files(M):
        ex = exports(root, f)
        d[f] = {"simboli": ex}
        print("stub %s: %s" % (f, _msg.T("plan-check.stub_absent") if ex is None else (", ".join(ex) or ("(" + _msg.T("plan-check.stub_none") + ")"))))
    if diffp:
        sd = size_diff(diffp)
        es = {}
        for f in stub_existing(M):
            if sd is None or f not in sd[1]:
                continue
            added, removed = sd[1][f]
            ext = os.path.splitext(f)[1].lower()
            if ext == ".py" or ext == ".go" or ext in SIZE_JS:
                rm = set(size_names(ext, removed))
                es[f] = {"simboli": sorted(set(x for x in size_names(ext, added) if x not in rm))}
            else:  # STUB-NON-MISURATO
                es[f] = {"simboli": None, "nota": STUB_NON_MISURATO}
            print("stub %s: %s" % (f, ", ".join(es[f]["simboli"] or []) or ("(" + _msg.T("plan-check-180.stub_not_measured") + ")"
                                                                            if es[f]["simboli"] is None else "(" + _msg.T("plan-check.stub_none") + ")")))
        d[STUB_ESISTENTI] = es
    jsave(os.path.join(run, "test-red", "stubs.json"), d)
    return 0


DEV_ACCEPT = re.compile(r"^[ \t>*_`-]*Deviation verdict:[ \t*_`]*(.*?)[ \t*_`]*$", re.M)
DEV_COPERTI = re.compile(r"^[ \t>*_`-]*Requirements still covered:[ \t*_`]*(.*?)[ \t*_`]*$", re.M)


# 1.8.0 (A1): the plan lines a test-data deviation of <Tn> is judged on — «test row: <its line of the test plan>»,
# «trace row: <each line of the traceability table naming it>», «test file: <path>» — the same bytes the worker puts
# in the prompt of the judge and run-phase.sh looks for in it. With a result of the judge (a file; «-» = the lines
# only): the ACCEPTED line when it says Deviation verdict: ACCEPT and Requirements still covered holds every
# requirement ID of <Tn> (its traceability rows and its requisito column), else the STOP line with the cause.
# Exit 0 accepted (or lines only), 1 STOP. DEV_STOP / DEV_OK: tokens read by run-phase.sh, the same in every language.
DEV_STOP, DEV_OK = "Deviazione: STOP — ", "Deviazione: ACCETTATA"
# (B12-B13 review) the fixed instructions of the judge, printed first («judge instructions: …») and looked for verbatim in
# its prompt by run-phase.sh: the phase cannot replace them
DEV_ISTRUZIONI = ("Judge a test deviation of test-red. Answer with two lines: «Deviation verdict: ACCEPT | STOP — "
                  "<reason>» and «Requirements still covered: <requirement IDs>». ACCEPT only if the change "
                  "touches data, fixtures, internal names or the organization of the tests, never an assertion, a "
                  "requirement, a file or a test name, and the assertion still proves every requirement of the row. "
                  "If the prompt has a `diff file:` line, read that file whole with Read before judging; it is the "
                  "diff of the test file.")
# 1.9.1 (C1, N2 of the benchmark): the diff is of the WHOLE test file, so it also holds the changes other planned tests of
# the same file make. Their plan rows reach the judge as «other row: » lines, with this fixed sentence (in both families).
DEV_ALTRE = ("The `other row:` lines are other planned tests of the same file: their changes in the diff are planned "
             "and are not part of this deviation; judge only the change of the test row, and STOP if a change "
             "outside the scope of the other rows touches an assertion.")
DEV_ISTRUZIONI = DEV_ISTRUZIONI.rstrip() + " " + DEV_ALTRE


def altre_righe(M, righe, T, tid):
    """1.9.1 (C1): «other row: <plan line>» for every OTHER test of the plan with the same file, in plan order"""
    for t, U in M["tests"].items():
        if t != tid and U["path"] == T["path"]:
            print("other row: " + righe.get(U["n"], ""))


def cmd_deviazione(M, ris, tid):
    righe = dict(M["plan"])
    T = M["tests"].get(tid)
    if T is None:
        print(DEV_STOP + _msg.T("plan-check-180.dev_no_row", id=tid))
        return 1
    print("judge instructions: " + DEV_ISTRUZIONI)
    print("test row: " + righe.get(T["n"], ""))
    ids = list(T["reqs"])
    for n, r, ver in M["reqs"]:
        if tid in items(ver):
            print("trace row: " + righe.get(n, ""))
            if r not in ids:
                ids.append(r)
    altre_righe(M, righe, T, tid)
    print("test file: " + T["path"])
    if ris == "-":
        return 0
    try:
        with open(ris, encoding="utf-8", errors="replace") as fh:
            t = fh.read().replace("\r", "")
    except OSError:
        print(DEV_STOP + _msg.T("plan-check-180.dev_no_result"))
        return 1
    v = DEV_ACCEPT.findall(t)
    if not v or not re.match(r"ACCEPT\b(?!\s*\|)", v[-1]):  # VERDETTO-ACCEPT (never the template «ACCEPT | STOP»)
        print(DEV_STOP + _msg.T("plan-check-180.dev_judge", v=(v[-1] if v else "-")[:200]))
        return 1
    c = DEV_COPERTI.findall(t)
    cov = set(re.findall(r"[A-Za-z]+[0-9]+(?:\.[0-9]+)*", c[-1])) if c else set()
    miss = [r for r in ids if r not in cov]
    if miss:  # REQUISITI-COPERTI
        print(DEV_STOP + _msg.T("plan-check-180.dev_req", r=", ".join(miss)))
        return 1
    print(DEV_OK)
    return 0


def cmd_additivo(M, diffp):
    """1.8.0 (D4): the stubs in EXISTING files (accept: `stub <path>`) changed only by extension, on the diff of those
    files (git diff -w --ignore-blank-lines pre-tree post-tree): a removed line is admitted only as a list instruction
    that grows (nomi_test.diff_additivo). Prints one line per violation; exit 0 additive, 1 not, 2 unreadable"""
    try:
        with open(diffp, encoding="utf-8", errors="replace") as fh:
            t = fh.read()
    except OSError:
        return 2
    vv = nomi().diff_additivo(t)  # CONTROLLO-ADDITIVO: every file of the diff (run-phase.sh passes only the stub files)
    for f, n, x in vv:
        print(_msg.T("plan-check-180.stub_not_additive", f=f or "?", n=n, line=" ".join(x.split())[:160]))
    return 1 if vv else 0


def l2_why(T, m, stubs, rossi, root, acc, final, corr=None):
    """perche la controprova di T NON e assorbita (vuoto = assorbita). final: codice implementato."""
    c = corr.get(T["id"]) if isinstance(corr, dict) else None
    if isinstance(c, dict) and c.get("famiglia") == "rilievo-test":  # L2-RILIEVO
        return _msg.T("plan-check-193.l2_finding")   # 1.9.3 (S5): its test changed after test-red: it runs again
    st = stubs.get(m["file"])
    if not isinstance(st, dict) or not isinstance(st.get("simboli"), list):
        return _msg.T("plan-check.l2_no_stubs")
    r = rossi.get(T["id"]) if isinstance(rossi, dict) else None
    if not isinstance(r, dict) or r.get("esito") != "dimostrato":
        return _msg.T("plan-check.l2_not_proven")
    if not r.get("posizione"):
        return _msg.T("plan-check.l2_no_pos")
    if nrm(m["asserzione"]) not in nrm(r.get("messaggio")):
        return _msg.T("plan-check.l2_other_assert", a=m["asserzione"])
    sy = st["simboli"]
    if final:
        cur = exports(root, m["file"])
        if cur is None:
            return _msg.T("plan-check.l2_file_missing")
        if sorted(cur) != sorted(sy):
            return _msg.T("plan-check.l2_symbols", cur=", ".join(cur) or "-", sy=", ".join(sy) or "-")
        sy = cur
    miss = [s for s in sy if not mentioned(root, acc, s)]  # SIMBOLI-TESTATI
    if miss:
        return _msg.T("plan-check.l2_untested") + ": " + ", ".join(miss)
    return ""


def l2_eval(M, root, run, final):
    """tid -> motivo ("" = assorbibile), per le sole mutazioni su file NUOVI (non di test)"""
    stubs = jload(os.path.join(run, "test-red", "stubs.json")) or {}
    rossi = (jload(os.path.join(run, "test-red", "rossi.json")) or {}).get("test") or {}
    acc = acc_paths(M)
    corr = jload(os.path.join(run, "test-red", "correzioni.json"))
    newf = set(stub_files(M))
    res = {}
    for tid in M["order"]:
        T = M["tests"][tid]
        m = T["mut"]
        if m and m["file"] in newf:
            res[tid] = l2_why(T, m, stubs, rossi, root, acc, final, corr)
    return res


def cmd_l2(M, root, run, tests_state):
    """per finalize.sh: una riga per mutazione su un file nuovo, L2 <id>: OK | NO - <motivo>"""
    for tid, why in l2_eval(M, root, run, True).items():
        if tests_state != "FRESH":
            why = _msg.T("plan-check.l2_tests_changed", state=tests_state)
        print("L2 %s: %s" % (tid, "OK" if not why else "NO \u2014 " + why))
    return 0


def junit_cases(p):
    import xml.etree.ElementTree as ET
    try:
        root = ET.parse(p).getroot()
    except Exception:
        return None
    out = []
    for c in root.iter("testcase"):
        kids = list(c)
        out.append({"cn": c.get("classname") or "", "nm": c.get("name") or "",
                    "bad": [(e.get("message") or "") + "\n" + (e.text or "") for e in kids if e.tag in ("failure", "error")],
                    # 1.9.0 (K1): riga_errore of each failure, in the order of bad (riga_py)
                    "err": [riga_py(e.get("message") or "", e.text or "") for e in kids if e.tag in ("failure", "error")],
                    "skip": any(e.tag == "skipped" for e in kids), "own": None})
    return out


def riga_py(message, text):
    """1.9.0 (K1): the riga_errore of a JUnit <failure>/<error>: ONLY the line of the exception or of the assertion, never
    the source of the test nor the traceback (which always prints the expected text): the message attribute; without it
    the E lines of the textual output of pytest. Spaces compressed into one, at most 4000 characters"""
    m = nrm(message)
    if not m:
        m = nrm(" ".join(x[1:] for x in ANSI.sub("", text or "").split("\n") if re.match(r"^E\s", x)))
    return m[:4000]


STACK_JS = re.compile(r"^\s*(?:at\s|❯\s)")
# 1.9.3 (N2-d): the code frame the default reporter of vitest prints after the error ("  7|   expect(f()).toBe(1)" and the
# cursor line "   |   ^"): source, never the text of the error
CORNICE_VT = re.compile(r"^\s*(?:[0-9]+\s*)?\|")


def senza_cornice(raw):
    """1.9.3 (N2-d): nrm of the lines of a FAIL block of vitest without the lines of its code frame: the text the
    declared texts are compared with (verdict, ramo vitest; the twin of N2-b). The position and the frames
    (cornici) read the whole body"""
    return nrm("\n".join(l for l in ANSI.sub("", raw or "").split("\n") if not CORNICE_VT.match(l)))


def cornici(raw, trel):
    """1.9.3 (N2-b): the lines <trel>:<n> of a FAIL body, in order (the same form as posizione): the sequence of the
    positions of the failure in the test file"""
    return [int(m.group(1)) for m in re.finditer(re.escape(trel) + r":([0-9]+)", (raw or "").replace("\\", "/"))]


def gemello(st, sb):
    """1.9.3 (N2-b): sb is the twin of st (segments of two test names) when they have the same length (2 or more),
    the first different index k is a describe (not the leaf), both non-empty there, and every other different index is
    the same substitution st[k] -> sb[k] as a whole word"""
    if len(st) != len(sb) or len(st) < 2:
        return False
    diff = [i for i in range(len(st)) if st[i] != sb[i]]
    if not diff:
        return False
    k = diff[0]
    if k >= len(st) - 1 or not st[k] or not sb[k]:
        return False
    pat = re.compile(r"(?<![\w])" + re.escape(st[k]) + r"(?![\w])")
    return all(sb[i] == pat.sub(lambda _m: sb[k], st[i]) for i in diff[1:])


def riga_vt(body):
    """1.9.0 (K1): the riga_errore of a FAIL block of vitest: its message up to the first stack line (at, ❯), the
    first blank line or the diff (- Expected); spaces compressed into one, at most 4000 characters"""
    out = []
    for x in body:
        x = ANSI.sub("", x)
        if STACK_JS.match(x) or (out and not x.strip()) or re.match(r"^\s*- Expected", x):
            break
        if x.strip():
            out.append(x)
    return nrm(" ".join(out))[:4000]


_NOMI = []


def nomi():
    """1.8.0 (D1-bis): nomi_test.py next to this script (NOMI_TEST_PY, exported by need_py), imported: the same
    relation of the test names as counterproof.sh"""
    if not _NOMI:
        import importlib.util
        sp = importlib.util.spec_from_file_location("nomi_test", os.environ["NOMI_TEST_PY"])
        mo = importlib.util.module_from_spec(sp)
        sp.loader.exec_module(mo)
        _NOMI.append(mo)
    return _NOMI[0]


def py_claim(T, c, trel, seps=None):
    """come un caso JUnit riguarda il test T (trel: il suo percorso relativo alla radice del modulo): target | antenato
    | file | suite | None. 1.8.0 (D1-bis): la relazione dei nomi di nomi_test.py coi separatori del linguaggio
    (seps): uguale e discendente -> target (un sottotest Go, un parametro pytest, i metodi di una classe nominata),
    antenato -> reclamato (un adattatore che piega i sottotest nel padre)"""
    mod = trel[:-3].replace("/", ".") if trel.endswith(".py") else trel.replace("/", ".")
    cn, nm = c["cn"], c["nm"]
    if not cn:
        return "suite" if nm in (mod, trel, T["path"]) or nm.endswith("." + mod) else None
    if cn == mod:
        rest = ""
    elif cn.startswith(mod + "."):
        rest = "::" + cn[len(mod) + 1:].replace(".", "::")
    else:
        return None
    if not T["name"]:
        return "target"
    nt = nomi()
    rel = nt.relazione(T["name"], trel + rest + "::" + nm, seps or nt.separatori(trel))
    return {"uguale": "target", "discendente": "target", "antenato": "antenato"}.get(rel, "file")


def vitest_blocks(text):
    """blocchi FAIL del reporter di default: file (relativo alla radice del modulo), segmenti del nome o None (suite), testo.
    Intestazioni consecutive senza corpo = un gruppo di vitest con lo stesso errore: condividono il corpo che segue
    (1.9.3, N2-a); un separatore chiude il gruppo"""
    lines = ANSI.sub("", text).split("\n")
    blocks, cur, ran = [], None, set()
    for l in lines:
        s = re.match(r"^\s*Tests\s+([0-9]+)\s+failed", l)  # runner summary: how many tests are red
        if s:
            ran.add("#failed=" + s.group(1))
        r = RANL.match(l)
        if r:
            ran.add(r.group(1).lstrip("./"))
        m = FAILH.match(l)
        if m:
            rest = m.group(2).strip()
            segs = [x.strip() for x in rest[1:].split(" > ")] if rest.startswith(">") else None
            body = []
            if cur is not None and not any(x.strip() for x in cur["body"]):
                body = cur["body"]  # GRUPPO-VITEST
            cur = {"file": m.group(1).lstrip("./"), "segs": segs, "body": body, "own": None}
            blocks.append(cur)
            continue
        if SEPL.search(l):
            cur = None
            continue
        if cur is not None:
            cur["body"].append(l)
    return blocks, ran


def vt_claim(T, b, trel, varianti=True):
    if b["file"] != trel:
        return None
    if b["segs"] is None:
        return "suite"
    if not T["name"]:
        return "target"
    # the plan may name the test as vitest prints it ("describe > it") or with the full -t name ("describe it");
    # 1.8.0 (D1-bis): a `describe` named by the plan claims its tests (the structured chain, never a prefix with a space)
    nt = nomi()
    if not varianti and nt.variante(T["name"], b["segs"]) is not None:   # 1.9.4 (review): not a matrix, not a variant
        return "file"
    rel = nt.relazione(T["name"], None, nt.SEP_VITEST, segmenti=b["segs"], varianti=varianti)
    return {"uguale": "target", "discendente": "target", "antenato": "antenato"}.get(rel, "file")


# D-D (1.6.0): the frame of a Python traceback, as a JUnit of a runner other than pytest (unittest) carries it
TRACEBACK_POS = re.compile(r"File \"([^\"]+)\", line ([0-9]+)")


def posizione(T, raw, trel):
    r = raw.replace("\\", "/")
    m = re.search(re.escape(trel) + r":([0-9]+)", r)
    if m:
        return "%s:%s" % (T["path"], m.group(1))
    # no pytest «file:line:» line: the deepest frame of the traceback in the test file (the path ends with it)
    m = TRACEBACK_POS.findall(r)  # POSIZIONE-TRACEBACK
    hit = [ln for f, ln in m if f == trel or f.endswith("/" + trel)]
    return "%s:%s" % (T["path"], hit[-1]) if hit else None


# 1.9.9 (N4 of benchmark v4): a relative «<path>:<line>» of a Go or Rust source in a failure message (never an absolute
# path, never the «File "…", line N» form of a traceback)
HELPER_POS = re.compile(r"(?<![\w./-])((?:[\w.-]+/)*[\w.-]+\.(?:go|rs)):([0-9]+)")


def posizione_helper(T, raw, trel):
    """1.9.9 (N4 of benchmark v4): the position of a shared test helper, only when the test file is named nowhere in
    the message: the first «<path>:<line>» whose path is another test file of the same test unit. Go: a *_test.go in
    the folder of the test file (a _test.go is never imported by another package); Rust: a .rs under the same tests/
    tree (tests/common/mod.rs of tests/limits.rs). Never a production file. The position relative to the repository
    root, as T["path"]; None otherwise"""
    r = raw.replace("\\", "/")
    if trel.rsplit("/", 1)[-1] in r:   # the test file is named: its own position or none
        return None
    d = trel.rsplit("/", 1)[0] if "/" in trel else ""
    if trel.endswith("_test.go"):
        ok = lambda p: p.endswith("_test.go") and (p.rsplit("/", 1)[0] if "/" in p else "") == d
    elif trel.endswith(".rs") and "tests" in trel.split("/")[:-1]:
        segs = trel.split("/")
        tree = "/".join(segs[:segs.index("tests") + 1]) + "/"
        ok = lambda p: p.endswith(".rs") and p.startswith(tree)
    else:
        return None
    for p, ln in HELPER_POS.findall(r):
        p = p[2:] if p.startswith("./") else p
        if p != trel and ok(p):
            return "%s%s:%s" % (T["path"][:len(T["path"]) - len(trel)], p, ln)
    return None


def verdict(T, failed, suite, ran, passed, imp, trel, cornice=False):
    """(esito, motivo, messaggio, posizione) di un test di accettazione sulla base con stub. 1.9.3 (N2-d): cornice=True
    (only the vitest branch): the texts are compared with the error without the code frame vitest prints
    (senza_cornice), and that is the message returned; the position is always read on the whole body"""
    texts = T["texts"] or ([T["mut"]["asserzione"]] if T["mut"] else [])
    if failed:
        raw = "\n".join(failed)
        msg = senza_cornice(raw) if cornice else nrm(raw)  # CORNICE-VT
        pos = posizione(T, raw, trel)
        if imp.search(msg):  # CLASSIFICAZIONE-IMPORT
            return "rosso_import", _msg.T("plan-check.red_import"), msg, pos
        if not texts:  # CONTROLLO-ASSERZIONE: without an assertion text no red is proven
            return "rosso_senza_asserzione", _msg.T("plan-check.red_no_text"), msg, pos
        if texts and not any(nrm(x) in msg for x in texts):
            if cornice and any(nrm(x) in nrm(raw) for x in texts):  # SOLO-CORNICE
                return "rosso_diverso", _msg.T("plan-check-193.red_frame_only", texts=" | ".join(texts)), msg, pos
            return "rosso_diverso", _msg.T("plan-check.red_other", texts=" | ".join(texts)), msg, pos
        if not pos:  # CONTROLLO-POSIZIONE: ID + position in the test file
            # 1.9.9: or, the declared text matched, at the position of a shared test helper of the same test unit
            hp = posizione_helper(T, raw, trel)  # POSIZIONE-HELPER
            if hp:
                return "dimostrato", _msg.T("plan-check-199.red_proven_helper", pos=hp), msg, hp
            return "rosso_senza_asserzione", _msg.T("plan-check.red_no_pos"), msg, pos
        return "dimostrato", _msg.T("plan-check.red_proven"), msg, pos
    if suite:
        msg = nrm("\n".join(suite))
        if imp.search(msg):
            return "rosso_import", _msg.T("plan-check.red_suite_import"), msg, None
        return "rosso_raccolta", _msg.T("plan-check.red_collection"), msg, None
    if not ran:
        return "rosso_raccolta", _msg.T("plan-check.red_not_collected"), "", None
    if passed:
        return "verde", _msg.T("plan-check.red_green"), "", None
    return "rosso_raccolta", _msg.T("plan-check.red_not_run"), "", None


ACC_PY_DEF = re.compile(r"^(\s*)(?:async\s+)?(?:def|class)\s+(\w+)")
ACC_JS_TEST = re.compile(r"(?<![.\w])(?:it|test)(?:\.\w+)*\(\s*$")
ACC_JS_DESCRIBE = re.compile(r"(?<![.\w])describe(?:\.\w+)*\(\s*$")
ACC_JS_CALL = re.compile(r"(?<![.\w])(?:it|test|describe)(?:\.\w+)*\(")   # any it/test/describe, literal title or not
ACC_JS_EXT = (".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts")


def accept_span(root, T):
    """1.8.0 (D5): (first, last) line, from 1, of the body of the acceptance test T in its file; None when it cannot be
    found. From the text, no parsing. Python: the def named T["name"] (Class::method along the classes, the first
    segment at column 0; a [param] dropped as in py_claim), up to the line before the first non-empty, non-comment
    line indented no more than the def. JS/TS: the only it(/test( whose literal title, with the titles of the
    describes around it, is `uguale` to the plan name in the relation of nomi_test.py (as vt_claim matches it), up to
    the line before the next it/test/describe. Fail-closed: no name, unreadable file, other language, dynamic title,
    name not found or ambiguous -> None, and the line stays a conflict."""
    if not T.get("name"):
        return None
    path = T["path"]
    try:
        with open(os.path.join(root, path), encoding="utf-8", errors="replace") as fh:
            lines = fh.read().split("\n")
    except OSError:
        return None
    if path.endswith(".py"):
        lo, ind = 0, -1
        for seg in [s.strip().split("[")[0] for s in T["name"].split("::")]:
            if not seg:
                return None
            found = None
            for i in range(lo, len(lines)):
                m = ACC_PY_DEF.match(lines[i])
                if not m:
                    continue
                if len(m.group(1)) <= ind:   # out of the class of the previous segment
                    break
                if m.group(2) == seg and (ind >= 0 or not m.group(1)):   # the first segment at column 0
                    found = (i, len(m.group(1)))
                    break
            if found is None:
                return None
            lo, ind = found[0] + 1, found[1]
        end = len(lines)
        for i in range(lo, len(lines)):
            s = lines[i]
            if s.strip() and len(s) - len(s.lstrip()) <= ind and not COMMENT.match(s):
                end = i
                break
        return (lo, end)
    if not path.endswith(ACC_JS_EXT):
        return None
    nt = nomi()
    found = []
    for i, l in enumerate(lines):
        m = TITLE.search(l)
        if not m or not ACC_JS_TEST.search(l[:m.start(1)]):
            continue
        lit = m.group(1)
        if lit.startswith("`") and "${" in lit:   # dynamic title: never matched
            continue
        segs, ind = [lit[1:-1]], len(l) - len(l.lstrip())
        for j in range(i - 1, -1, -1):   # the describes around it: titles at a smaller and smaller indentation
            d = TITLE.search(lines[j])
            dj = len(lines[j]) - len(lines[j].lstrip())
            if d and dj < ind and ACC_JS_DESCRIBE.search(lines[j][:d.start(1)]):
                segs.insert(0, d.group(1)[1:-1])
                ind = dj
        if nt.relazione(T["name"], None, nt.SEP_VITEST, segmenti=segs, varianti=False) == "uguale":   # a source title never has the suffix
            end = len(lines)
            for j in range(i + 1, len(lines)):
                if ACC_JS_CALL.search(lines[j]) and not COMMENT.match(lines[j]):
                    end = j
                    break
            found.append((i + 1, end))
    return found[0] if len(found) == 1 else None   # two tests with that name: ambiguous, no exclusion


def cmd_rossi(M, root, run, ev, inst="", intero=""):
    """Verifica del driver sulla base con stub (evidenza di gates.sh in <ev>): ogni test di accettazione rosso
    sulla sua asserzione, nessuna suite esistente in conflitto. Scrive <run>/test-red/rossi.json.
    Uscita 0 OK (tutti dimostrati) - 1 STOP - 3 BLOCKED (evidenza assente o gate BLOCKED)."""
    tests = M["tests"]
    carica_intero(intero)
    out, _rerr, blocked, gates, fmt, rad, rep = leggi_esiti(M, root, ev)
    return rossi_resto(M, root, run, ev, inst, tests, out, blocked, gates, fmt, rad, rep)


_VT_RAW = {}
_VARIANTI = {}   # 1.9.4 (review): {Tn: whether its name may claim variants} (leggi_esiti, read again by padri)
_INTERO = {}     # 1.9.4 (review 2): {test file of the plan: the <id>.json of its whole-file run} (rossi --intero)
_INTERO_CHIESTO = []   # 1.9.4 (review 2): the test files whose variants need that record (rossi.json intero_richiesto)
_INTERO_VAR = {}   # 1.9.4 (review 2): {Tn: [(segments, outcome)] of the cases of its file that are variants of its name}


def carica_intero(d):
    """1.9.4 (review 2): the records of the whole-file runs of the counterproof in the folder d, by test file"""
    if not d or not os.path.isdir(d):
        return
    for f in sorted(os.listdir(d)):
        rec = jload(os.path.join(d, f)) if f.endswith(".json") else None
        t = rec.get("test") if isinstance(rec, dict) and rec.get("intero") is True else None
        if isinstance(t, dict) and isinstance(t.get("percorso"), str):
            _INTERO[t["percorso"]] = rec


def intero_vt(T, leaf_vt, raw, blocks, trel):
    """1.9.4 (review 2): the text log of vitest never prints a green, skipped or todo case, so it cannot prove a variant
    claim (B). The claim holds only on the record of a whole-file run of the counterproof on the same tree (JSON
    report, every case in every state): complete, no error of the file itself, no case that is the literal test of the
    name in any state (LETTERALE-JSON), at least two distinct variants of the leaf (MATRICE-JSON). Returns the cases of
    the file that are variants of the name, [(segments, verde|rosso|saltato)], or None: no claim (fail-closed)"""
    nt = nomi()
    rec = _INTERO.get(T["path"])
    if rec is None:   # INTERO-CHIESTO
        if T["path"] not in _INTERO_CHIESTO:
            _INTERO_CHIESTO.append(T["path"])
        return None
    casi = rec.get("casi")
    if rec.get("casi_completo") is not True or rec.get("file_fallito") is not False or not isinstance(casi, list) or not casi \
            or not all(isinstance(c, dict) and isinstance(c.get("segmenti"), list) and c.get("esito") in ("verde", "rosso", "saltato")
                       for c in casi):  # INTERO-USABILE
        return None
    segs = [[x.strip() for x in c["segmenti"] if isinstance(x, str) and x.strip()] for c in casi]
    if any(nt.relazione(T["name"], None, nt.SEP_VITEST, segmenti=x, varianti=False) == "uguale" or nt.letterale(T["name"], x) for x in segs):  # LETTERALE-JSON
        return None
    # 1.9.4 (review 3): the record and the log of the gates are two runs (another environment): the record speaks for
    # the run of the gates only if the log declares the same number of tests for the file and its FAIL blocks are the
    # red cases of the record, no more and no less (INTERO-LOG)
    # 1.9.4 (review 4): the tests AND the failed of the per-file line (conteggio_vt), the red names as a multiset (a
    # describe.each with a repeated title: one copy green in the gates, all red in the record)
    nr = [x for x, c in zip(segs, casi) if c["esito"] == "rosso"]
    if conteggio_vt(raw, trel) != (len(casi), len(nr)):  # INTERO-CONTEGGIO
        return None
    fb = [b["segs"] for b in blocks if b["file"] == trel]
    if any(not s for s in fb):
        return None
    if collections.Counter(" > ".join(nt.dividi(" > ".join(s), nt.SEP_VITEST)) for s in fb) != collections.Counter(" > ".join(nt.dividi(" > ".join(x), nt.SEP_VITEST)) for x in nr):  # INTERO-ROSSI
        return None
    if len({nt.variante(leaf_vt, x) for x in segs} - {None}) < 2:  # MATRICE-JSON
        return None
    return [(x, c["esito"]) for x, c in zip(segs, casi) if nt.variante(T["name"], x) is not None]


def leggi_esiti(M, root, ev):
    """1.9.0 (K1): the outcome of every acceptance test on the evidence <ev> (the classification of rossi, verdict()),
    shared by rossi and esiti. Returns out {tid: (esito, motivo, messaggio, posizione)}, rerr {tid: riga_errore},
    blocked, and the gates, report formats, roots and reports read (for the conflicts of rossi)."""
    tests = M["tests"]
    rerr = {}
    # one tests-<modulo> gate per module of maat.json; the report is read via the report field of the module
    mods = conf()["moduli"]
    gates = {"tests-" + m["nome"]: jload(os.path.join(ev, "tests-" + m["nome"] + ".json")) for m in mods}
    fmt = {"tests-" + m["nome"]: m.get("report", "nessuno") for m in mods}
    rad = {"tests-" + m["nome"]: radice(m) for m in mods}
    rep = {}
    for g, d in gates.items():
        # NOT RUN (with the space, phase-result.schema.json) as SKIPPED: tests not run, never blocked;
        # any other outcome (BLOCKED, NOT_RUN...) stays out of rep, that is blocked
        if not isinstance(d, dict) or d.get("esito") not in ("PASS", "FAIL", "SKIPPED", "NOT RUN"):
            continue
        p = os.path.join(ev, d.get("report") or "-")
        if d.get("esito") in ("SKIPPED", "NOT RUN"):
            rep[g] = None
        elif fmt[g] == "junit":
            rep[g] = junit_cases(p)
            if rep[g] is None:
                rep[g] = False
        elif fmt[g] == "vitest":
            try:
                with open(p, encoding="utf-8", errors="replace") as fh:
                    _VT_RAW[g] = fh.read()   # 1.9.0 (K1): the log, for the cases of esiti (casi_vitest)
                rep[g] = vitest_blocks(_VT_RAW[g])
            except OSError:
                rep[g] = False
        else:
            rep[g] = False   # report none: the outcomes of the single tests cannot be read
    out, blocked, attesa = {}, [], []
    if not M["order"]:
        print("AVVISO: " + _msg.T("plan-check.red_no_rows"))
    for tid in M["order"]:
        T = tests[tid]
        mt, kt = modulo(T["path"])
        g = "tests-" + mt["nome"] if mt is not None and kt == "radice" else None
        if g is None:
            out[tid] = ("non_eseguito", _msg.T("plan-check.red_outside"), "", None)
            continue
        d = gates[g]
        if not isinstance(d, dict) or g not in rep or rep[g] is False:
            why = _msg.T("plan-check.red_no_ev") if not isinstance(d, dict) else (
                _msg.T("plan-check.red_gate_esito", esito=d.get("esito"), motivo=d.get("motivo") or "") if g not in rep else
                _msg.T("plan-check.red_report_bad") if fmt[g] != "nessuno" else
                _msg.T("plan-check.red_report_none") + " (" + _msg.T("plan-check-z.red_report_none_fix") + ")")
            if "%s: %s" % (g, why) not in blocked:
                blocked.append("%s: %s" % (g, why))
            continue
        if rep[g] is None:
            out[tid] = ("non_eseguito", "gate %s %s: %s" % (g, d.get("esito"), d.get("motivo") or ""), "", None)
            continue
        trel = rel_radice(mt, T["path"])
        # 1.8.0 (D1-bis): an ancestor case (antenato) is claimed, never a conflict; its text counts only without a case
        # uguale/discendente and if it holds the leaf of the plan name (the adapter that folds the subtests)
        seps = nomi().separatori(trel, mt.get("separatori_test"))
        leaf = nomi().foglia(T["name"], seps)
        anc_bad, anc_pass, has_t = [], False, False
        errs, anc_err = [], []   # 1.9.0 (K1): riga_errore of the failures, parallel to failed and anc_bad
        err_v, tb = None, []   # 1.9.4 (B-severa): the riga_errore of the variant that decides; the target blocks of T
        if fmt[g] == "junit":
            failed, suite, ran, passed = [], [], False, False
            for c in rep[g]:
                k = py_claim(T, c, trel, seps)
                if k is None:
                    continue
                if k == "suite":
                    ran = True
                    if c["bad"]:
                        suite += c["bad"]
                        c["own"] = tid
                    continue
                ran = True
                if k == "antenato":   # ANTENATO-RECLAMATO
                    if c["bad"]:
                        anc_bad += c["bad"]
                        anc_err += c["err"]
                        c["own"] = c["own"] or tid
                    elif not c["skip"]:
                        anc_pass = True
                    continue
                if k == "target":
                    has_t = True
                    if c["bad"]:
                        failed += c["bad"]
                        errs += c["err"]
                        c["own"] = tid
                    elif not c["skip"]:
                        passed = True
            if not has_t:
                sel = [(x, e) for x, e in zip(anc_bad, anc_err) if leaf and leaf in x]
                failed, errs = [x for x, _e in sel], [e for _x, e in sel]
                passed = anc_pass and not anc_bad
            out[tid] = verdict(T, failed, suite, ran, passed, IMPORT_PY, trel)
        else:
            blocks, ran_files = rep[g]
            failed, suite = [], []
            leaf_vt = nomi().foglia(T["name"], nomi().SEP_VITEST)
            var = matrice_vt(T, _VT_RAW.get(g, ""), blocks, trel, leaf_vt) if T["name"] else True   # 1.9.4 (review)
            if var and T["name"]:   # 1.9.4 (review 2): the claim only on the whole-file JSON (INTERO)
                _INTERO_VAR[tid] = intero_vt(T, leaf_vt, _VT_RAW.get(g, ""), blocks, trel)
                var = _INTERO_VAR[tid] is not None
            _VARIANTI[tid] = var
            for b in blocks:
                k = vt_claim(T, b, trel, var)
                if k == "target":
                    failed.append("\n".join(b["body"]))
                    errs.append(riga_vt(b["body"]))
                    b["own"] = tid
                    tb.append(b)
                elif k == "antenato":
                    anc_bad.append("\n".join(b["body"]))
                    anc_err.append(riga_vt(b["body"]))
                    b["own"] = b["own"] or tid
                elif k == "suite":
                    suite.append("\n".join(b["body"]))
                    b["own"] = tid
            if not failed:
                sel = [(x, e) for x, e in zip(anc_bad, anc_err) if leaf and leaf in x]
                failed, errs = [x for x, _e in sel], [e for _x, e in sel]
            ran = trel in ran_files or any(b["file"] == trel for b in blocks)
            out[tid] = verdict(T, failed, suite, ran, ran and not failed and not suite, IMPORT_JS, trel, cornice=True)
            # 1.9.4 (B-severa): a plan name that claims the variants of a describe matrix covers them all, so it says they
            # are all red: each variant block must be proven on its own (OGNI-VARIANTE: the first one that is not decides,
            # with its riga_errore), and a variant green on the base, listed by the tree of the file, is variante_verde
            # (VARIANTE-VERDE), unless the name already selects the variant with its describe (NOME-SCEGLIE-VARIANTE)
            if out[tid][0] == "dimostrato":
                if any(nomi().variante(T["name"], b["segs"]) for b in tb):  # OGNI-VARIANTE
                    for b in tb:
                        v1 = verdict(T, ["\n".join(b["body"])], [], True, False, IMPORT_JS, trel, cornice=True)
                        if v1[0] != "dimostrato":
                            out[tid] = (v1[0], _msg.T("plan-check-194.red_variant", cid="%s > %s" % (b["file"], " > ".join(b["segs"])),
                                                      why=v1[1]), v1[2], v1[3])
                            err_v = riga_vt(b["body"])
                            break
                    rb = [b for b in tb if nomi().variante(T["name"], b["segs"])]
                    # 1.9.4 (review 2): every variant of the name in the whole-file JSON is red: a passed, skipped or
                    # todo one (never printed by the text log) is variante_verde (OGNI-VARIANTE-ROSSA)
                    for s, e in (_INTERO_VAR.get(tid) or []) if out[tid][0] == "dimostrato" and rb else []:
                        if e != "rosso":  # OGNI-VARIANTE-ROSSA
                            kw = {"green": " > ".join(s), "vr": "%s > %s" % (rb[0]["file"], " > ".join(rb[0]["segs"])),
                                  "file": T["path"], "example": " > ".join(rb[0]["segs"])}
                            why = _msg.T("plan-check-194.red_variant_green", **kw) if e == "verde" else _msg.T("plan-check-194.red_variant_skipped", **kw)
                            out[tid] = ("variante_verde", why, out[tid][2], out[tid][3])
                            break
                    pre = nomi().dividi(T["name"], nomi().SEP_VITEST)[:-1]
                    sceglie = all(nomi().variante(T["name"], b["segs"]) in pre for b in rb) \
                        and not any(b["segs"][:-1] == pre for b in rb)   # DESCRIBE-DEL-PIANO: the describe of the plan is no choice
                    if out[tid][0] == "dimostrato" and not sceglie:  # NOME-SCEGLIE-VARIANTE
                        for s in verdi_vt(_VT_RAW.get(g, ""), trel):
                            if nomi().variante(T["name"], s) or (len(s) == 1 and re.fullmatch(re.escape(leaf_vt) + r" \((.+)\)", s[0])):  # VARIANTE-VERDE
                                out[tid] = ("variante_verde", _msg.T("plan-check-194.red_variant_green", green=" > ".join(s),
                                                                     vr="%s > %s" % (rb[0]["file"], " > ".join(rb[0]["segs"])),
                                                                     file=T["path"], example=" > ".join(rb[0]["segs"])), out[tid][2], out[tid][3])
                                break
            # 1.9.4 (A): a green T (no block of its own, its file ran) whose name no case of the log carries, while its file
            # has reds no T claims whose last segment is the vitest leaf of the name, or «<leaf> (<something>)»: the name
            # is not the one vitest prints. Pending until every T has claimed its blocks (DOPO-TUTTI, below). A green line
            # of the tree of the file with that name (VERDE-NELL-ALBERO) keeps it green: the test exists and passes.
            if out[tid][0] == "verde":  # NOME-NON-ATTRIBUITO
                nt = nomi()
                vis = any(nt.relazione(T["name"], None, nt.SEP_VITEST, segmenti=s) == "uguale" or (len(s) == 1 and s[0] == leaf_vt)
                          for s in verdi_vt(_VT_RAW.get(g, ""), trel))
                q = [b for b in blocks if b["file"] == trel and b["segs"] and b["own"] is None
                     and simile_vt(b["segs"][-1], leaf_vt)]  # SIMILE-FOGLIA-VT
                if q and not vis:  # VERDE-NELL-ALBERO
                    attesa.append((tid, q))
        # 1.9.0 (K1): the riga_errore of the first failure; empty when not recognized (the caller stops: not verifiable)
        rerr[tid] = err_v if err_v is not None else (errs[0] if failed and errs else "")
    for tid, q in attesa:   # DOPO-TUTTI: a block claimed by a later T is not a hint
        q = [b for b in q if b["own"] is None]  # DOPO-TUTTI
        if not q:
            continue
        T = tests[tid]
        cid = ["%s > %s" % (b["file"], " > ".join(b["segs"])) for b in q]
        out[tid] = ("nome_non_attribuito", _msg.T("plan-check-194.red_unattributed", name=T["name"], cids="; ".join(cid[:3]),
                                                  more=_msg.T("plan-check-194.red_more", n=len(cid) - 3) if len(cid) > 3 else "",
                                                  file=T["path"], example=" > ".join(q[0]["segs"])), "", None)
        rerr[tid] = ""
        for b in q:
            b["own"], b["quasi"] = tid, True
    return out, rerr, blocked, gates, fmt, rad, rep


def rossi_resto(M, root, run, ev, inst, tests, out, blocked, gates, fmt, rad, rep):
    """the part of rossi after the outcome of every test (leggi_esiti): missing symbols, probes, conflicts, rossi.json"""
    # 1.8.0 (D3, B11): a VALID probe (sonde(): its key declassified by a resume registered in driver.log, the first probe
    # of that key) decides its row: red with the expected text, at a position -> limite_dimostrato (the human decision,
    # now proven: STOP, exit 1 as every STOP; classifica reads the class from rossi.json); green on the base ->
    # sonda_smentita (not a STOP: the claim is false, the test stays as a regression test); otherwise the rules above.
    # Any other probe line is ignored: its row is a normal row (green = verde, STOP).
    # 1.8.0 (D4): a collection or import red whose text is a missing symbol (SIMBOLO_MANCANTE of nomi_test.py, plus the
    # moduli[].simbolo_mancante of the module in maat.json) -> rosso_simbolo: never a proof, the driver resumes test-red with
    # the stubs (classifica reads this token, and «simbolo», the matched text)
    simboli = {}
    for tid in M["order"]:
        es, why, msg, pos = out.get(tid, ("", "", "", None))
        if es in ("rosso_raccolta", "rosso_import"):
            mt, _k = modulo(tests[tid]["path"]) if tests[tid]["path"] else (None, None)
            sm = nomi().simbolo_mancante(msg, (mt or {}).get("simbolo_mancante") or [])
            # (B12-B13 review) «cannot import name X» is a missing symbol only if X is a name of the plan (File toccati,
            # the test table, the steps): otherwise it may be a typo of the test itself and stays rosso_import
            nm_ = re.search(r"cannot import name \W?([A-Za-z_]\w*)", msg) if sm and sm[0] == "python" else None
            if nm_ and not re.search(r"(?<![\w$])" + re.escape(nm_.group(1)) + r"(?![\w$])",
                                     "\n".join(t for _n, t in M["plan"])):  # IMPORT-NEL-PIANO
                sm = None
            if sm:  # ROSSO-SIMBOLO
                out[tid] = ("rosso_simbolo", _msg.T("plan-check-180.red_symbol", s=sm[2][:200]), msg, pos)
                simboli[tid] = sm[2]
    sv, _se, sw = sonde(M, run, root)  # SONDE-ROSSI
    for w in sw:
        print("AVVISO: " + w)
    for tid, s in sorted(sv.items()):
        es, why, msg, pos = out.get(tid, ("", "", "", None))
        if es in ("dimostrato", "rosso_diverso", "rosso_senza_asserzione") and pos and nrm(s["atteso"]) in msg:  # LIMITE-DIMOSTRATO
            out[tid] = ("limite_dimostrato", _msg.T("plan-check-180.red_limit", k=s["decisione"], a=s["affermazione"][:200]), msg, pos)
        elif es == "verde":  # SONDA-SMENTITA
            out[tid] = ("sonda_smentita", _msg.T("plan-check-180.red_disproved", k=s["decisione"], a=s["affermazione"][:200]), msg, pos)
    # conflicts: an EXISTING suite red on the stubbed base (a case no acceptance test claims),
    # or an existing test asserting the ABSENCE of a value the plan adds (### Stringhe e data-test)
    # 1.8.1 (G2-1): the acceptance tests of the file f; none -> \u00abno acceptance test claims it\u00bb, never all the T
    def related(*fs):
        ids = [t for t in M["order"] if tests[t]["path"] in fs]
        if not ids:  # RELATED-NESSUNO
            return _msg.T("plan-check-181.red_unclaimed")
        return "; ".join("%s: %s" % (t, tests[t]["asserzione"][:100]) for t in ids)
    # 1.8.1 (R2): confl keeps every conflict line as before; csuite the conflicts of a suite (JUnit, vitest) with their
    # identity, the text before \u00ab \u2014 \u00bb, computed only here. Static and vitest-summary conflicts have no identity.
    confl, csuite, confl_acc = [], [], []
    def suite_c(cid, testo, acc=False):
        confl.append(testo)
        csuite.append({"id": cid, "testo": testo})
        if acc:   # 1.9.4 (D): the red is in a test file of the plan (an acceptance file): no acceptance test claims it
            confl_acc.append(testo)
    def parte_c():   # 1.9.4 (D): the part of the summary for the first conflict
        acc = confl[0] in confl_acc  # SUITE-ACC
        return (_msg.T("plan-check-194.red_sum_unattributed") if acc else _msg.T("plan-check.red_sum_conflict")) + ": " + confl[0]
    piano_fs = {tests[t]["path"] for t in M["order"] if tests[t]["path"]}
    def sotto_rad(g, x):
        return (rad[g] + "/" if rad[g] else "") + x
    # 1.8.1 (R4): \u00abdid not run \u2026 the package failed before this test ran\u00bb (go-junit, for a package that fell) is shown
    # under the only real red of that package (same classname prefix): one conflict, identity <cn>::<nm>, with
    # \u00ab(+N tests not run)\u00bb after \u00ab \u2014 \u00bb. More than one real red in the package, or one owned by an acceptance test:
    # not bindable with certainty, each stays a conflict of its own (as in 1.8.0).
    def pacchetto(cn):   # go-junit classnames only (<dir>.<file>.go): a Python module path is never a package here
        p = cn.split(".")
        return ".".join(p[:-2]) if len(p) >= 2 and p[-1] == "go" else None
    def non_eseguito(c):
        return any(x.startswith("did not run") and "the package failed before this test ran" in x for x in c["bad"])
    for g in [x for x in gates if fmt[x] == "junit"]:   # JUnit first, then vitest: the previous order
        cases = rep.get(g) or []
        veri = {}
        for c in cases:
            if c["bad"] and c["cn"] and not non_eseguito(c) and pacchetto(c["cn"]) is not None:
                veri.setdefault(pacchetto(c["cn"]), []).append(c)
        caduto = {p: l[0] for p, l in veri.items() if len(l) == 1 and l[0]["own"] is None}
        piegati = {}
        for c in cases:
            if c["bad"] and c["own"] is None and c["cn"] and non_eseguito(c) and pacchetto(c["cn"]) in caduto:  # PACCHETTO-CADUTO
                c["piegato"] = True
                piegati[pacchetto(c["cn"])] = piegati.get(pacchetto(c["cn"]), 0) + 1
        for c in cases:
            if c["bad"] and c["own"] is None and not c.get("piegato"):
                if c["cn"]:
                    pp = c["cn"].split(".")
                    fs = [sotto_rad(g, c["cn"].replace(".", "/") + ".py")]
                    if len(pp) >= 2:   # go-junit: <dir>.<file>.go
                        fs.append(sotto_rad(g, "/".join(pp[:-2] + [pp[-2] + "." + pp[-1]])))
                else:
                    fs = [c["nm"]]
                n = piegati.get(pacchetto(c["cn"]), 0) if c["cn"] and caduto.get(pacchetto(c["cn"])) is c else 0
                cid = "%s::%s" % (c["cn"] or ("(" + _msg.T("plan-check.red_collection_case") + ")"), c["nm"])
                suite_c(cid, "%s \u2014 %s%s <-> %s" % (cid, (_msg.T("plan-check-181.red_not_run_n", n=n) + " ") if n else "",
                                                       nrm("\n".join(c["bad"]))[:200], related(*fs)),
                        acc=any(x in piano_fs for x in fs))
    # 1.9.3 (N2-b): the twin of a proven Tn (a describe matrix of the test file: the same code run twice) is not a
    # conflict: the only Tn proven in the same file whose name differs by one substitution on a describe, red on a
    # declared text of Tn in the error (not in the code frame), with the same sequence of positions as a block that
    # Tn claims as target. Zero or more than one candidate: a conflict as before.
    gemelli, righe_gem = {}, []
    def padri(g, b, blocks):
        raw = "\n".join(b["body"])
        sc = senza_cornice(raw)
        if not raw.strip() or IMPORT_JS.search(sc):
            return []
        cand = []
        for tid in M["order"]:
            T = tests[tid]
            if out.get(tid, ("",))[0] != "dimostrato" or not T["path"] or " > " not in T["name"]:
                continue
            mt, kt = modulo(T["path"])
            if mt is None or kt != "radice" or "tests-" + mt["nome"] != g:
                continue
            trel = rel_radice(mt, T["path"])
            if trel != b["file"] or not gemello([x.strip() for x in T["name"].split(" > ")], b["segs"]):
                continue
            if not any(nrm(x) in sc for x in testi_attesi(T)):
                continue
            cb = cornici(raw, trel)
            if cb and any(o["own"] == tid and vt_claim(T, o, trel, _VARIANTI.get(tid, True)) == "target"
                          and cornici("\n".join(o["body"]), trel) == cb for o in blocks):
                cand.append((tid, cb))
        return cand
    for g in [x for x in gates if fmt[x] == "vitest"]:
        fe = rep.get(g)
        if fe:  # the vitest summary and the blocks read must add up: otherwise the parser has lost some reds
            nsum = [int(x.split("=")[1]) for x in fe[1] if x.startswith("#failed=")]
            nblk = len([b for b in fe[0] if b["segs"] is not None])
            if nsum and nsum[-1] != nblk:
                confl.append(_msg.T("plan-check.red_vitest_sum", n=nsum[-1], k=nblk))
        for b in (fe[0] if fe else []):
            if b["own"] is None and b["segs"] is not None:
                cand = padri(g, b, fe[0])
                if len(cand) == 1:  # GEMELLO-ADOTTATO
                    tid, cb = cand[0]
                    b["own"] = tid
                    cid = "%s > %s" % (b["file"], " > ".join(b["segs"]))
                    gemelli.setdefault(tid, []).append(cid)
                    righe_gem.append("%s — %s" % (cid, _msg.T("plan-check-193.red_twin", tid=tid, pos=", ".join(str(x) for x in cb))))
                    continue
            if b["own"] is None:
                cid = "%s%s" % (b["file"], " > " + " > ".join(b["segs"]) if b["segs"] else " (file)")
                suite_c(cid, "%s \u2014 %s <-> %s" % (cid, nrm("\n".join(b["body"]))[:200], related(sotto_rad(g, b["file"]))),
                        acc=sotto_rad(g, b["file"]) in piano_fs)
    adds = []
    for tb in tables(M["sec"].get("Stringhe e data-test", [])):
        for n, c in tb["rows"]:
            if len(c) >= 3 and STR_AZ.get(c[0].strip().lower()) == "aggiunge" and c[1].strip().lower() in STR_TP:
                cs = codes(c[2], False)
                v = cs[0] if cs else c[2].strip().strip("\u00ab\u00bb\"")
                if v:
                    adds.append((STR_TP[c[1].strip().lower()], v))
    if adds:
        # 1.8.0 (D5): an absence asserted INSIDE an acceptance test of the plan is its assertion, not an existing suite
        own = [(tests[t]["path"], accept_span(root, tests[t])) for t in M["order"]]
        own = [(p, s) for p, s in own if s]
        for val, hs in find_hits(root, adds).items():
            for rel, ln, neg in hs:
                if neg and any(p == rel and a <= ln <= b for p, (a, b) in own):  # ESCLUDI-ACCETTAZIONE
                    continue
                if neg:  # CONFLITTO-STATICO
                    near = [t for t in M["order"] if val in tests[t]["asserzione"]] or M["order"]
                    confl.append(_msg.T("plan-check.red_absence", rel=rel, ln=ln, val=val,
                                        near="; ".join("%s: %s" % (t, tests[t]["asserzione"][:100]) for t in near)))
    # 1.8.1 (G2-1): --instabili, one identity per line (run-phase.sh, after two rounds): a suite conflict whose identity
    # is listed is an unstable existing test, not a conflict; static and vitest-summary conflicts are never touched
    inst_ids = set()
    if inst:
        try:
            with open(inst, encoding="utf-8", errors="replace") as fh:
                inst_ids = {l.strip("\r\n") for l in fh if l.strip()}
        except OSError:
            inst_ids = set()   # unreadable: no unstable test, every conflict stays (fail-closed)
    instabili = [x for x in csuite if x["id"] in inst_ids]  # INSTABILI-FILTRO
    if instabili:
        kept = [x for x in csuite if x["id"] not in inst_ids]
        drop = [x["testo"] for x in instabili]   # once per unstable conflict (two equal lines: two conflicts)
        rest = []
        for c in confl:
            if c in drop:
                drop.remove(c)
            else:
                rest.append(c)
        confl, csuite = rest, kept
    for tid in M["order"]:
        es, why, msg, pos = out.get(tid, ("bloccato", _msg.T("plan-check.red_gate_unusable"), "", None))
        print("rosso %s: %s%s \u2014 %s%s" % (tid, es, (" " + pos) if pos else "", why, (" \u2014 " + msg[:200]) if msg else ""))
    for x in righe_gem:
        print("gemello: " + x)
    for c in confl:
        print("conflitto: " + c)
    for x in instabili:
        print("instabile: " + x["testo"])
    bad = [t for t in M["order"] if t in out and out[t][0] not in ("dimostrato", "sonda_smentita")]
    # 1.9.4 (A): the blocks taken by a nome_non_attribuito, {Tn: [cid…]} in the order of the log
    non_attr = {}
    for g in [x for x in gates if fmt[x] == "vitest"]:
        for b in ((rep.get(g) or [[]])[0] or []):
            if b.get("quasi"):
                non_attr.setdefault(b["own"], []).append("%s > %s" % (b["file"], " > ".join(b["segs"])))
    nna = [t for t in bad if out[t][0] == "nome_non_attribuito"]
    if blocked:
        esito, riass = "BLOCKED", _msg.T("plan-check.red_sum_blocked") + ": " + "; ".join(blocked)
    elif nna:   # 1.9.4 (A): the remedy first (the cause of the driver is cut at 300 characters), then at most 5 T
        t0 = tests[nna[0]]
        q0 = non_attr.get(nna[0]) or ["-"]
        rim = _msg.T("plan-check-194.red_unattributed", name=t0["name"], cids=q0[0],
                     more=_msg.T("plan-check-194.red_more", n=len(q0) - 1) if len(q0) > 1 else "", file=t0["path"],
                     example=q0[0].split(" > ", 1)[1] if " > " in q0[0] else q0[0])
        head = "%s: %s" % (nna[0], rim[:200]) + " · " + _msg.T("plan-check.red_sum_bad") + ": " + \
            ", ".join("%s %s" % (t, out[t][0]) for t in bad[:5]) + \
            (_msg.T("plan-check-194.red_more", n=len(bad) - 5) if len(bad) > 5 else "")
        parts = [head]
        if confl:
            parts.append(parte_c())
        esito, riass = "STOP", "; ".join(parts)
    elif bad or confl:
        parts = [_msg.T("plan-check.red_sum_bad") + ": " + ", ".join("%s %s" % (t, out[t][0]) for t in bad)] if bad else []
        if confl:
            parts.append(parte_c())
        esito, riass = "STOP", "; ".join(parts)
    else:
        esito, riass = "OK", _msg.T("plan-check.red_sum_ok", n=len(out), k=len(M["order"]))
        sm = [t for t in M["order"] if t in out and out[t][0] == "sonda_smentita"]
        if sm:
            riass += " \u00b7 " + _msg.T("plan-check-180.red_sum_disproved", t=", ".join(sm))
    # «sonda» (B11): the valid probe of a row, {decisione, affermazione, atteso, riga}: the review prompt shows the claim
    jsave(os.path.join(run, "test-red", "rossi.json"), {
        "esito": esito, "riassunto": riass, "evidence": ev, "conflitti": confl,
        "conflitti_suite": csuite, "instabili": instabili, "gemelli": gemelli, "non_attribuiti": non_attr,
        "intero_richiesto": list(_INTERO_CHIESTO),
        "test": {t: dict({"esito": v[0], "motivo": v[1], "messaggio": v[2][:4000], "posizione": v[3],
                          "file": tests[t]["path"], "nome": tests[t]["name"]}, **({"sonda": sv[t]} if t in sv else {}),
                         **({"simbolo": simboli[t]} if t in simboli and v[0] == "rosso_simbolo" else {}))
                 for t, v in out.items()}})
    print("rossi: esito=%s \u2014 %s" % (esito, riass))
    return {"OK": 0, "STOP": 1}.get(esito, 3)


def casi_junit(T, mt, cases):
    """1.9.0 (K1): every case of the JUnit report in the file of T, in the order of the report: test_id as gen for a case
    uguale to an acceptance test of that file (pytest: <path>::<name>, otherwise the name), else <path of T>::<classname
    without the module prefix>::<name>; a case outside the file (or of the suite, without classname) never enters"""
    trel = rel_radice(mt, T["path"])
    mod = trel[:-3].replace("/", ".") if trel.endswith(".py") else trel.replace("/", ".")
    seps = nomi().separatori(trel, mt.get("separatori_test"))
    pyid = (mt.get("controprova") or {}).get("runner") == "pytest"
    out = []
    for c in cases or []:
        cn, nm = c["cn"], c["nm"]
        if cn == mod:
            rest = ""
        elif cn.startswith(mod + "."):
            rest = cn[len(mod) + 1:].replace(".", "::")
        else:
            continue
        full = trel + ("::" + rest if rest else "") + "::" + nm
        tid = T["path"] + ("::" + rest if rest else "") + "::" + nm
        for U in _TESTS_FILE.get(T["path"], []):
            if U["name"] and nomi().relazione(U["name"], full, seps) == "uguale":
                tid = U["path"] + "::" + U["name"] if pyid else U["name"]
                break
        es = "rosso" if c["bad"] else ("saltato" if c["skip"] else "verde")
        out.append({"test_id": tid, "nome": nm, "esito": es, "riga_errore": c["err"][0] if c["bad"] else ""})
    return out


# 1.9.0 (K1): the tree of the vitest default reporter under a file: «  ✓|×|↓ <describe> > <it> [time]»
VT_FILE = re.compile(r"^(\s*)(?:✓|❯|×|↓)\s+(?:\|[^|]*\|\s+)?(\S+)\s")
VT_CASE = re.compile(r"^(\s*)(✓|×|↓)\s+(.*?)(?:\s+[0-9]+(?:\.[0-9]+)?\s*m?s)?\s*$")


def albero_vt(raw, trel):
    """1.9.4: the tree the default reporter prints under the file trel (relative to the root of the module), the one
    reading shared by casi_vitest, verdi_vt and the checks of leggi_esiti: [(segments, verde|rosso|saltato)] in the order
    of the log, and n, the number of tests the reporter declares for the file («(3 tests | 1 failed)»), None when absent.
    vitest prints the tree only for a file with a red; an all-green file has one line (and its slow tests)"""
    n_file, out = None, []
    cur, ind = None, 0
    for l in ANSI.sub("", raw or "").split("\n"):
        if FAILH.match(l) or SEPL.search(l):
            cur = None
            continue
        f = VT_FILE.match(l + " ")
        if f and len(f.group(1)) <= 2 and ("/" in f.group(2) or f.group(2).endswith(ACC_JS_EXT)):
            cur, ind = f.group(2).lstrip("./"), len(f.group(1))
            k = re.search(r"\(([0-9]+) tests?\b", l)
            if cur == trel and k:
                n_file = int(k.group(1))
            continue
        m = VT_CASE.match(l)
        if cur == trel and m and len(m.group(1)) > ind and m.group(3):
            out.append(([x.strip() for x in m.group(3).split(" > ")], {"✓": "verde", "×": "rosso", "↓": "saltato"}[m.group(2)]))
        elif m is None and l.strip() and cur is not None and len(l) - len(l.lstrip()) <= ind:
            cur = None
    return out, n_file


def conteggio_vt(raw, trel):
    """1.9.4 (review 4): (tests, failed) of the per-file line the default reporter prints for trel («(3 tests | 2
    failed)», failed 0 when absent), or None: no line, a line without its count, or more than one line that disagree (the
    output of a test can print a line of the same shape; the real one comes first)"""
    seen = []
    for l in ANSI.sub("", raw or "").split("\n"):
        f = VT_FILE.match(l + " ")
        if f and len(f.group(1)) <= 2 and f.group(2).lstrip("./") == trel:
            k = re.search(r"\(([0-9]+) tests?\b([^)]*)\)", l)
            m = re.search(r"\|\s*([0-9]+) failed\b", k.group(2)) if k else None
            seen.append((int(k.group(1)), int(m.group(1)) if m else 0) if k else None)
    if not seen or None in seen or len(set(seen)) > 1:  # CONTEGGIO-UNICO
        return None
    return seen[0]


def matrice_vt(T, raw, blocks, trel, leaf_vt):
    """1.9.4 (review): whether T may claim the variants of a describe matrix in its file (nomi_test.matrice) on the cases
    the log shows: the FAIL blocks of the file and the lines of its tree. A line of the tree is the title only: the
    title equal to the vitest leaf of the name is the literal test, «<leaf> (<v>)» a variant v. Fail-closed: vitest does
    not print the green cases of a file, so a literal test green on the base can stay unseen here; the counterproof
    reads every case from the JSON report"""
    nt = nomi()
    casi = [b["segs"] for b in blocks if b["file"] == trel and b["segs"]] + [x for x, _e in albero_vt(raw, trel)[0]]
    vs = nt.varianti_file(T["name"], [x for x in casi if len(x) > 1 or x[0] != leaf_vt])
    if vs is None or any(len(x) == 1 and x[0] == leaf_vt for x in casi):  # LETTERALE-ALBERO
        return False
    for x in casi:
        m = re.fullmatch(re.escape(leaf_vt) + r" \((.+)\)", x[0]) if len(x) == 1 else None
        if m:
            vs.add(m.group(1))
    return len(vs) >= 2  # MATRICE-VT


def verdi_vt(raw, trel):
    """1.9.4: the segments of every green line («✓») of the tree of the file trel in the vitest log (albero_vt)"""
    return [s for s, e in albero_vt(raw, trel)[0] if e == "verde"]


def simile_vt(s, f):
    """1.9.4 (A): the last segment s of a FAIL block is «similar» to the vitest leaf f of a plan name: equal, or f with a
    parenthesised suffix «f (<something>)» (the variant suffix of a describe matrix, the parameter of it.each). Never a
    prefix with a space (1.8.0, D1-bis: «parse» is not the parent of «parse empty»)"""
    return s == f or re.fullmatch(re.escape(f) + r" \(.+\)", s) is not None  # SIMILE


def casi_vitest(T, raw, blocks):
    """1.9.0 (K1): the cases of the vitest log in the file of T, in the order of the log: the tree the reporter prints
    under the file (verde, rosso, saltato) and the FAIL blocks (rosso, with their riga_errore); test_id the full name
    (the titles joined by a space, as -t), the plan name for a case uguale to an acceptance test of that file. Returns
    (cases, n): n the number of tests the reporter declares for the file («(3 tests | 1 failed)»), None when absent"""
    trel = rel_radice(modulo(T["path"])[0], T["path"])
    nt = nomi()
    seen, out = {}, []
    def add(segs, es, rerr):
        k = " > ".join(segs)
        if k in seen:
            if rerr and not seen[k]["riga_errore"]:
                seen[k]["riga_errore"] = rerr
            return
        tid = " ".join(segs)
        for U in _TESTS_FILE.get(T["path"], []):
            if U["name"] and nt.relazione(U["name"], None, nt.SEP_VITEST, segmenti=segs) == "uguale":
                tid = U["name"]
                break
        seen[k] = {"test_id": tid, "nome": k, "esito": es, "riga_errore": rerr}
        out.append(seen[k])
    albero, n_file = albero_vt(raw, trel)
    for segs, es in albero:
        add(segs, es, "")
    for b in blocks:
        if b["file"] == trel and b["segs"] is not None:
            add(b["segs"], "rosso", riga_vt(b["body"]))
    return out, n_file


_TESTS_FILE = {}


def cmd_esiti(M, root, ev, outp):
    """1.9.0 (K1, K0.4, interface (b)): the outcome of every acceptance test on the evidence <ev> (verdict(), the
    classification of rossi) with message, position and riga_errore, and every case of the report in the files of the
    tests («casi»), as JSON in <outp> (written whole, then renamed); one «esito <Tn>: <esito>» line per test, in the order
    of the table. «file_completi»: the files whose every case is in «casi» (JUnit: the report lists every case, unless a
    T of the file is not collected or not loaded; vitest: as many cases listed as the tests the reporter declares for the
    file: an all-green file shows no case and is not complete). A case absent from «casi» is never green (K6b).
    Never writes test-red/rossi.json, computes no conflict. Exit 0 file written · 3 BLOCKED (no file)."""
    out, rerr, blocked, _g, fmt, _r, rep = leggi_esiti(M, root, ev)
    tests = M["tests"]
    for tid in M["order"]:
        if tid in out:
            print("esito %s: %s" % (tid, out[tid][0]))
    outp = os.path.abspath(outp)
    if blocked:
        for b in blocked:
            print("bloccato: " + b)
        try:
            os.remove(outp)   # BLOCKED: no file --out, not even an old one
        except OSError:
            pass
        return 3
    d = {"evidence": ev, "test": {}, "casi": {}, "file_completi": []}
    for tid in M["order"]:
        es, why, msg, pos = out.get(tid, ("non_eseguito", _msg.T("plan-check.red_gate_unusable"), "", None))
        d["test"][tid] = {"esito": es, "motivo": why, "messaggio": msg[:4000], "posizione": pos,
                          "file": tests[tid]["path"], "nome": tests[tid]["name"],
                          "riga_errore": "" if es in ("verde", "rosso_raccolta", "nome_non_attribuito") else rerr.get(tid, "")}
    _TESTS_FILE.clear()
    for tid in M["order"]:
        _TESTS_FILE.setdefault(tests[tid]["path"], []).append(tests[tid])
    for p, Ts in _TESTS_FILE.items():
        mt, kt = modulo(p)
        g = "tests-" + mt["nome"] if mt is not None and kt == "radice" else None
        if g is None or rep.get(g) is None or rep.get(g) is False:
            continue
        caricati = not any(d["test"][t]["esito"] in ("rosso_raccolta", "rosso_import", "non_eseguito")
                           for t in M["order"] if tests[t]["path"] == p)
        if fmt[g] == "junit":
            d["casi"][p] = casi_junit(Ts[0], mt, rep[g])
            completo = caricati
        elif fmt[g] == "vitest":
            d["casi"][p], nf = casi_vitest(Ts[0], _VT_RAW.get(g, ""), rep[g][0])
            completo = caricati and nf is not None and nf == len(d["casi"][p])  # FILE-COMPLETO
        else:
            continue
        if completo:
            d["file_completi"].append(p)
    jsave(outp, d)
    return 0


# 1.9.0 (K1, S2): the family of implement deviations «test-difettoso: » / «defective-test: », accepted with a proof.
# The admitted classes (closed list, both languages, canonical = Italian) and the transformations of D8 per runner.
CLASSI_DIF = {"stato-condiviso": "stato-condiviso", "shared-state": "stato-condiviso",
              "patch-non-ripristinata": "patch-non-ripristinata", "unrestored-patch": "patch-non-ripristinata"}
FORME_D8 = {("patch-non-ripristinata", "pytest"): ("monkeypatch.setattr", "with patch", "stop in finally"),
            ("patch-non-ripristinata", "vitest"): ("mockRestore in finally", "restoreAllMocks in finally"),
            ("stato-condiviso", "pytest"): ("copy.deepcopy",),
            ("stato-condiviso", "vitest"): ("structuredClone", "spread")}
# (D7) the fixed instructions of its judge, printed first by «deviazione --famiglia test-difettoso» and looked for
# verbatim in the prompt of the judge by run-phase.sh
DEV_ISTRUZIONI_DIFETTO = ("Judge a defective-test deviation of implement. Answer with three lines: «Deviation "
                          "verdict: ACCEPT | STOP — <reason>», «Requirements still covered: <requirement "
                          "IDs>» and «Defect class: <class>». ACCEPT only if the old test leaks state it "
                          "created itself (of the declared class) into the victim test, so that the victim cannot pass "
                          "in its file for any correct implementation, the correction only restores or isolates that "
                          "state, and the new test checks the same expected behaviour. REJECT if the production code "
                          "may keep state keyed on object identity (a WeakMap, a memo on id() or on the reference) that "
                          "a copy of the test data would break or hide. If the prompt has a `diff file:` line, read that "
                          "file whole with Read before judging; it is the diff of the test file from the post-tree of "
                          "test-red. " + DEV_ALTRE)
DEV_CLASSE = re.compile(r"^[ \t>*_`-]*Defect class:[ \t*_`]*(.*?)[ \t*_`]*$", re.M)


def controllo(code, why):
    """a failed check of the family: the key (a token read by run-phase.sh) and the STOP line with the reason"""
    print("controllo: " + code)
    print(DEV_STOP + why)
    return 1


def testi_attesi(T):
    return [x for x in (T["texts"] or ([T["mut"]["asserzione"]] if T["mut"] else [])) if x.strip()]


def dev_difetto(M, ris, tid, classe):
    """1.9.0 (K1, D7): «deviazione <result|-> <spec> <Tn> --famiglia test-difettoso [--classe <c>]»: the inputs of the
    judge that plan-check computes (its fixed instructions, «test row:», every «trace row:», with --classe the line
    «defect: <Tn> — <c>»: never the why of the deviation). With the result of the judge also its verdict: ACCEPT, every
    requirement of <Tn>, «Defect class:» the declared class (without --classe not verifiable: STOP). A failed check:
    «controllo: judge|d_class» then the STOP line, exit 1."""
    righe = dict(M["plan"])
    T = M["tests"].get(tid)
    if T is None:
        print(DEV_STOP + _msg.T("plan-check-180.dev_no_row", id=tid))
        return 1
    print("judge instructions: " + DEV_ISTRUZIONI_DIFETTO)
    print("test row: " + righe.get(T["n"], ""))
    ids = list(T["reqs"])
    for n, r, ver in M["reqs"]:
        if tid in items(ver):
            print("trace row: " + righe.get(n, ""))
            if r not in ids:
                ids.append(r)
    altre_righe(M, righe, T, tid)
    cl = CLASSI_DIF.get(classe) if classe else None
    if classe and cl is None:  # CLASSE-AMMESSA
        return controllo("d_class", classe[:100])
    if classe:
        print("defect: %s — %s" % (tid, classe))
    if ris == "-":
        return 0
    try:
        with open(ris, encoding="utf-8", errors="replace") as fh:
            t = fh.read().replace("\r", "")
    except OSError:
        return controllo("judge", _msg.T("plan-check-180.dev_no_result"))
    v = DEV_ACCEPT.findall(t)
    if not v or not re.match(r"ACCEPT\b(?!\s*\|)", v[-1]):
        return controllo("judge", _msg.T("plan-check-180.dev_judge", v=(v[-1] if v else "-")[:200]))
    c = DEV_COPERTI.findall(t)
    cov = set(re.findall(r"[A-Za-z]+[0-9]+(?:\.[0-9]+)*", c[-1])) if c else set()
    miss = [r for r in ids if r not in cov]
    if miss:
        return controllo("judge", _msg.T("plan-check-180.dev_req", r=", ".join(miss)))
    k = DEV_CLASSE.findall(t)
    if cl is None or not k or CLASSI_DIF.get(k[-1].strip().lower()) != cl:  # CLASSE-DEL-GIUDICE
        return controllo("d_class", (k[-1] if k else "-")[:100])
    print(DEV_OK)
    return 0


# 1.9.0 (K1, S2 D1, D2, D8): «corretto <spec> <Tn> --classe <c> --vecchio <file> --nuovo <file> --run-dir <d>»
# (interface (b)). The skip markers the diff may not add (D1, run-phase-190.d_skip): counted in the whole file.
SALTO = re.compile(r"(?<![A-Za-z0-9_$])(?:skip|skipif|skipIf|skipUnless|skipTest|xfail|xit|xdescribe|xtest)(?![A-Za-z0-9_$])"
                   r"|\.(?:only|todo)(?![A-Za-z0-9_$])")


def nodo_py(albero, nome):
    """(parent list, index, node) of the Class::method node of the plan name ([params] removed), the last definition
    winning as in Python; None when missing"""
    corpo, trovato = albero.body, None
    for seg in re.sub(r"\[.*\]$", "", nome).split("::"):
        trovato = None
        for i, n in enumerate(corpo):
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and n.name == seg:
                trovato = (corpo, i, n)
        if trovato is None:
            return None
        corpo = getattr(trovato[2], "body", [])
    return trovato


def nome_chiamato(f):
    return f.id if isinstance(f, ast.Name) else (f.attr if isinstance(f, ast.Attribute) else "")


def protetti_py(nodo, attesi):
    """the protected nodes of Tn: an Assert, a Compare, or a Call whose called name starts with assert, holding an
    expected text as a string constant of its subtree (docstrings and comments never count), as ast.dump"""
    out = []
    for x in ast.walk(nodo):
        if isinstance(x, (ast.Assert, ast.Compare)) or (isinstance(x, ast.Call) and nome_chiamato(x.func).startswith("assert")):
            cs = [y.value for y in ast.walk(x) if isinstance(y, ast.Constant) and isinstance(y.value, str)]
            if any(nrm(a) in nrm(c) for a in attesi for c in cs):
                out.append(ast.dump(x))
    return out


def dd(x):
    if x is None:
        return None
    return [ast.dump(y) for y in x] if isinstance(x, list) else ast.dump(x)


def diff_ast(a, b, out):
    """the pairs (old, new) where the two trees differ, at the highest node that differs"""
    if type(a) is not type(b):
        out.append((a, b))
        return
    if isinstance(a, ast.AST):
        for f in a._fields:
            va, vb = getattr(a, f, None), getattr(b, f, None)
            if isinstance(va, list) and isinstance(vb, list):
                if len(va) != len(vb):
                    out.append((a, b))
                    return
                for x, y in zip(va, vb):
                    diff_ast(x, y, out)
            elif isinstance(va, ast.AST) or isinstance(vb, ast.AST):
                diff_ast(va, vb, out)
            elif va != vb or type(va) is not type(vb):
                out.append((a, b))
                return
    elif a != b:
        out.append((a, b))


def import_copy(s):
    return isinstance(s, ast.Import) and len(s.names) == 1 and s.names[0].name == "copy" and s.names[0].asname is None


def legati_py(albero):
    """name -> number of bindings in the whole module (assignment targets, def and class, imports, global), and the
    names bound by an import"""
    n, imp = {}, set()
    def piu(k):
        n[k] = n.get(k, 0) + 1
    for x in ast.walk(albero):
        if isinstance(x, ast.Name) and isinstance(x.ctx, (ast.Store, ast.Del)):
            piu(x.id)
        elif isinstance(x, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            piu(x.name)
        elif isinstance(x, (ast.Import, ast.ImportFrom)):
            for a in x.names:
                k = a.asname or a.name.split(".")[0]
                piu(k)
                imp.add(k)
        elif isinstance(x, (ast.Global, ast.Nonlocal)):
            for k in x.names:
                piu(k)
    return n, imp


COSTRUTTORI_PY = ("dict", "list", "set", "tuple")


def rhs_py(v, legati):
    """(D8, «definito nel file di test») the right-hand side of the definition: a literal or a display, a constant, or a
    call of a predefined constructor (not rebound in the module); nothing else in its subtree, so no imported name"""
    for x in ast.walk(v):
        if isinstance(x, (ast.Constant, ast.Dict, ast.List, ast.Tuple, ast.Set, ast.Load, ast.UnaryOp, ast.USub,
                          ast.UAdd, ast.keyword)):
            continue
        if isinstance(x, ast.Name) and x.id in COSTRUTTORI_PY and x.id not in legati:
            continue
        if isinstance(x, ast.Call) and isinstance(x.func, ast.Name) and x.func.id in COSTRUTTORI_PY and x.func.id not in legati:
            continue
        return False
    return True


MUTA_PY = ("update", "append", "extend", "insert", "pop", "popitem", "clear", "remove", "setdefault", "add", "discard",
           "sort", "reverse", "__setitem__", "__delitem__", "__iadd__", "__ior__", "difference_update", "intersection_update",
           "symmetric_difference_update")


def radice_dati(x):
    """the root name of an Attribute / Subscript chain (NOME["a"].b -> NOME)"""
    while isinstance(x, (ast.Attribute, ast.Subscript)):
        x = x.value
    return x.id if isinstance(x, ast.Name) else None


def mutato_py(an, N, nome):
    """(D8, «definito nel file di test») NOME changed outside the new node N of Tn (module code, a hook, a fixture, the
    other tests): an assignment or del of NOME[...] / NOME.x, an augmented assignment, a mutating method
    (NOME.update(, .append(, …), setattr/delattr(NOME, …). "" = never, otherwise the form"""
    dentro = set(id(x) for x in ast.walk(N))
    for x in ast.walk(an):
        if id(x) in dentro:
            continue
        ts = x.targets if isinstance(x, (ast.Assign, ast.Delete)) else [x.target] if isinstance(x, (ast.AugAssign, ast.AnnAssign)) else []
        if any(isinstance(t, (ast.Attribute, ast.Subscript)) and radice_dati(t) == nome for t in ts):
            return "written outside the test"
        if isinstance(x, ast.AugAssign) and isinstance(x.target, ast.Name) and x.target.id == nome:
            return "written outside the test"
        if isinstance(x, ast.Call):
            f = x.func
            if isinstance(f, ast.Attribute) and f.attr in MUTA_PY and radice_dati(f.value) == nome:
                return "%s.%s() outside the test" % (nome, f.attr)
            if isinstance(f, ast.Name) and f.id in ("setattr", "delattr") and x.args and radice_dati(x.args[0]) == nome:
                return "%s(%s) outside the test" % (f.id, nome)
    return ""


def alias_importati(an, imp):
    """the names bound, anywhere in the module, to a value that uses an imported name (m = prod, m = prod.sub,
    with prod.ctx() as m, for m in prod.xs), to a fixed point, plus the imported names"""
    al = set(imp)
    leg = []
    for x in ast.walk(an):
        if isinstance(x, (ast.Assign, ast.AnnAssign, ast.AugAssign, ast.NamedExpr)) and x.value is not None:
            ts = x.targets if isinstance(x, ast.Assign) else [x.target]
            leg.append((ts, x.value))
        elif isinstance(x, ast.withitem) and x.optional_vars is not None:
            leg.append(([x.optional_vars], x.context_expr))
        elif isinstance(x, (ast.For, ast.AsyncFor, ast.comprehension)):
            leg.append(([x.target], x.iter))
    ch = True
    while ch:
        ch = False
        for ts, v in leg:
            if any(isinstance(y, ast.Name) and y.id in al for y in ast.walk(v)):
                for t in ts:
                    for y in ast.walk(t):
                        if isinstance(y, ast.Name) and y.id not in al:
                            al.add(y.id)
                            ch = True
    return al


def definito_py(an, O, nome, N=None):
    """(D8) NOME defined in the test file in the strict sense: a parameter of Tn whose fixture of the file is its only
    binding and has one return of an admitted right-hand side, or (not a parameter) one assignment at module level,
    its only binding in the module, never changed outside the new node N of Tn (mutato_py). "" = defined, otherwise
    the reason"""
    legati, imp = legati_py(an)
    if nome in imp:
        return "imported name"
    params = [a.arg for a in O.args.posonlyargs + O.args.args + O.args.kwonlyargs]
    if nome in params:
        fx = [s for s in an.body if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef)) and s.name == nome]
        if len(fx) != 1 or legati.get(nome, 0) != 1:
            return "fixture not defined once in the file"
        f = fx[0]
        if not any(nome_chiamato(d.func if isinstance(d, ast.Call) else d) == "fixture" for d in f.decorator_list):
            return "not a fixture"
        corpo = f.body[1:] if f.body and isinstance(f.body[0], ast.Expr) and isinstance(f.body[0].value, ast.Constant) else f.body
        if len(corpo) != 1 or not isinstance(corpo[0], ast.Return) or corpo[0].value is None:
            return "fixture without one return"
        return "" if rhs_py(corpo[0].value, legati) else "right-hand side of the fixture"
    defs = [s for s in an.body if isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.targets[0], ast.Name)
            and s.targets[0].id == nome]
    if len(defs) != 1 or legati.get(nome, 0) != 1:
        return "not defined once at module level"
    w = mutato_py(an, N if N is not None else O, nome)
    if w:  # MUTATO-FUORI
        return w
    return "" if rhs_py(defs[0].value, legati) else "right-hand side of the definition"


def e_patch(c):
    """a call of patch, mock.patch, patch.object, patch.dict, patch.multiple (unittest.mock)"""
    if not isinstance(c, ast.Call):
        return False
    f = c.func
    if isinstance(f, ast.Attribute) and f.attr in ("object", "dict", "multiple"):
        f = f.value
    return (isinstance(f, ast.Name) and f.id == "patch") or (isinstance(f, ast.Attribute) and f.attr == "patch")


def avvio(s):
    """[m =] X.start(): (target or None, X)"""
    t = None
    if isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.targets[0], ast.Name):
        v, t = s.value, s.targets[0]
    elif isinstance(s, ast.Expr):
        v = s.value
    else:
        return None
    if isinstance(v, ast.Call) and not v.args and not v.keywords and isinstance(v.func, ast.Attribute) and v.func.attr == "start":
        return t, v.func.value
    return None


def patcher(s):
    """p = <patch call>: (p, the call)"""
    if isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.targets[0], ast.Name) and e_patch(s.value):
        return s.targets[0].id, s.value
    return None


def usa_nome(nodi, nome):
    return any(isinstance(x, ast.Name) and x.id == nome for s in nodi for x in ast.walk(s))


def assegna_attr(s):
    """X.attr = v (one target) or setattr(X, "attr", v): (X, attr, v)"""
    if isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.targets[0], ast.Attribute):
        return s.targets[0].value, s.targets[0].attr, s.value
    if isinstance(s, ast.Expr) and isinstance(s.value, ast.Call) and isinstance(s.value.func, ast.Name) and \
            s.value.func.id == "setattr" and len(s.value.args) == 3 and not s.value.keywords and \
            isinstance(s.value.args[1], ast.Constant) and isinstance(s.value.args[1].value, str):
        return s.value.args[0], s.value.args[1].value, s.value.args[2]
    return None


def mp_setattr(s):
    """monkeypatch.setattr(X, "attr", v): (X, attr, v)"""
    if isinstance(s, ast.Expr) and isinstance(s.value, ast.Call) and isinstance(s.value.func, ast.Attribute) and \
            s.value.func.attr == "setattr" and isinstance(s.value.func.value, ast.Name) and \
            s.value.func.value.id == "monkeypatch" and len(s.value.args) == 3 and not s.value.keywords and \
            isinstance(s.value.args[1], ast.Constant) and isinstance(s.value.args[1].value, str):
        return s.value.args[0], s.value.args[1].value, s.value.args[2]
    return None


def radice_nome(x):
    while isinstance(x, ast.Attribute):
        x = x.value
    return x.id if isinstance(x, ast.Name) else None


def args_mp(a, b):
    """the parameters of the new Tn are the old ones plus monkeypatch (or the same, if it was there already)"""
    if dd(a) == dd(b):
        return any(x.arg == "monkeypatch" for x in a.args + a.kwonlyargs + a.posonlyargs)
    if any(x.arg == "monkeypatch" for x in a.args + a.kwonlyargs + a.posonlyargs):
        return False
    k = [i for i, x in enumerate(b.args) if x.arg == "monkeypatch" and x.annotation is None]
    if len(k) != 1:
        return False
    c = copymod.deepcopy(b)
    del c.args[k[0]]
    return dd(c) == dd(a)


def perche_py(O, N, imp):
    """the reason of a correction that is not a transformation of the list (for the person: tokens in English)"""
    vecchie = set(dd(x) for x in ast.walk(O) if isinstance(x, ast.AST))
    for x in ast.walk(N):
        if not isinstance(x, ast.AST) or ast.dump(x) in vecchie:
            continue
        if isinstance(x, ast.Call):
            nm = nome_chiamato(x.func)
            if nm == "reload":
                return "importlib.reload added"
            if nm in ("clear", "cache_clear") or nm.startswith("reset"):
                return "reset of an object (%s) added" % nm
            if e_patch(x) or nm == "setattr":
                return "new patch or write (%s)" % nm
        if isinstance(x, (ast.Assign, ast.AugAssign)):
            ts = x.targets if isinstance(x, ast.Assign) else [x.target]
            if any(isinstance(t, (ast.Attribute, ast.Subscript)) and radice_nome(t) in imp for t in ts):
                return "write to the state of an imported module"
    return "not a transformation of the closed list"


def trasf_py(O, N, cl, an):
    """(D8) the transformation of the list that turns the old node of Tn into the new one: (form, "") or (None, reason)"""
    _l, imp = legati_py(an)
    if type(O) is not type(N) or O.name != N.name or dd(O.decorator_list) != dd(N.decorator_list) or \
            dd(O.returns) != dd(N.returns):
        return None, "decorators or signature changed"
    Ob, Nb = O.body, N.body
    i = 0
    while i < min(len(Ob), len(Nb)) and dd(Ob[i]) == dd(Nb[i]):
        i += 1
    if cl == "patch-non-ripristinata":
        if len(Ob) == len(Nb) and i < len(Ob) and dd(Ob[i + 1:]) == dd(Nb[i + 1:]) and args_mp(O.args, N.args):
            a, b = assegna_attr(Ob[i]), mp_setattr(Nb[i])
            if a and b and dd(a[0]) == dd(b[0]) and a[1] == b[1] and dd(a[2]) == dd(b[2]):  # STESSO-BERSAGLIO
                if radice_nome(a[0]) is None or radice_nome(a[0]) in alias_importati(an, imp):  # BERSAGLIO-DEL-TEST
                    return None, "monkeypatch of a target imported from a module (%s)" % (radice_nome(a[0]) or "-")
                return "monkeypatch.setattr", ""
        if dd(O.args) == dd(N.args) and len(Nb) == i + 1 and i < len(Ob):
            w = Nb[i]
            av = avvio(Ob[i])
            pa = patcher(Ob[i])
            if isinstance(w, (ast.With, ast.AsyncWith)) and len(w.items) == 1:
                it = w.items[0]
                if av and e_patch(av[1]) and dd(it.context_expr) == dd(av[1]) and dd(it.optional_vars) == dd(av[0]) \
                        and Ob[i + 1:] and dd(w.body) == dd(Ob[i + 1:]):  # WITH-FINO-ALLA-FINE
                    return "with patch", ""
                av2 = avvio(Ob[i + 1]) if pa and i + 1 < len(Ob) else None
                if av2 and isinstance(av2[1], ast.Name) and av2[1].id == pa[0] and dd(it.context_expr) == dd(pa[1]) and \
                        dd(it.optional_vars) == dd(av2[0]) and Ob[i + 2:] and dd(w.body) == dd(Ob[i + 2:]) and \
                        not usa_nome(Ob[i + 2:], pa[0]):
                    return "with patch", ""
                return None, "with that does not hold exactly the statements after start()"
            if isinstance(w, ast.Try) and not w.handlers and not w.orelse and len(w.finalbody) == 1 and i >= 2 and \
                    Ob[i:] and dd(w.body) == dd(Ob[i:]):
                st = avvio(Ob[i - 1])
                fb = w.finalbody[0]
                pp = [patcher(s) for s in Ob[:i - 1]]
                if st and isinstance(st[1], ast.Name) and any(p and p[0] == st[1].id for p in pp) and \
                        isinstance(fb, ast.Expr) and isinstance(fb.value, ast.Call) and not fb.value.args and \
                        not fb.value.keywords and isinstance(fb.value.func, ast.Attribute) and \
                        fb.value.func.attr == "stop" and dd(fb.value.func.value) == dd(st[1]) and \
                        not any(isinstance(x, ast.Attribute) and x.attr == "stop" and dd(x.value) == dd(st[1])
                                for x in ast.walk(O)):  # TRY-FINO-ALLA-FINE
                    return "stop in finally", ""
                return None, "finally that does not stop the patcher started just before"
        return None, perche_py(O, N, imp)
    # stato-condiviso: one Name NOME wrapped in copy.deepcopy(NOME), at its first use in Tn
    dif = []
    diff_ast(O, N, dif)
    if len(dif) == 1:
        o, n = dif[0]
        if isinstance(o, ast.Name) and isinstance(o.ctx, ast.Load) and isinstance(n, ast.Call) and len(n.args) == 1 and \
                not n.keywords and isinstance(n.func, ast.Attribute) and n.func.attr == "deepcopy" and \
                isinstance(n.func.value, ast.Name) and n.func.value.id == "copy" and dd(n.args[0]) == dd(o):
            if not any(import_copy(s) for s in an.body) or _l.get("copy", 0) != 1:
                return None, "copy is not the module copy (import copy)"
            usi = sorted((x.lineno, x.col_offset) for s in Ob for x in ast.walk(s) if isinstance(x, ast.Name) and x.id == o.id)
            if not usi or usi[0] != (o.lineno, o.col_offset):  # PRIMO-USO
                return None, "deepcopy not at the first use of %s" % o.id
            w = definito_py(an, O, o.id, N)
            if w:  # DEFINITO-NEL-FILE
                return None, "%s is not defined in the test file (%s)" % (o.id, w)
            return "copy.deepcopy", ""
    return None, ("more than one change" if len(dif) > 1 else perche_py(O, N, imp))


def js_corpo(testo, foglia):
    """(start, end) offsets of the body of Tn: from the start of the line of it(/test( whose literal title is the leaf
    to the closing parenthesis opened there, counting () {} [] outside strings and comments. None + reason when not
    delimitable: no such line (name), several (body), a template with ${, a regex literal, an unclosed count"""
    linee, pos, cand = testo.split("\n"), 0, []
    for l in linee:
        m = TITLE.search(l)
        if m and ACC_JS_TEST.search(l[:m.start(1)]) and m.group(1)[1:-1] == foglia:
            cand.append((pos, pos + l.index("(", m.start(0))))
        pos += len(l) + 1
    if len(cand) != 1:
        return None, ("name" if not cand else "body")
    ini, i = cand[0]
    prof, n, prev = 0, len(testo), "("
    while i < n:
        ch = testo[i]
        if ch in "\"\x27`":
            j = i + 1
            while j < n and testo[j] != ch:
                if testo[j] == "\\":
                    j += 1
                elif ch == "`" and testo.startswith("${", j):
                    return None, "template"
                elif ch != "`" and testo[j] == "\n":
                    return None, "unclosed"
                j += 1
            if j >= n:
                return None, "unclosed"
            i, prev = j + 1, ch
            continue
        if testo.startswith("//", i):
            k = testo.find("\n", i)
            i = n if k < 0 else k
            continue
        if testo.startswith("/*", i):
            k = testo.find("*/", i + 2)
            if k < 0:
                return None, "unclosed"
            i = k + 2
            continue
        if ch == "/":   # a regex literal (not a division) after an operator, a brace or a keyword: not verifiable
            pw = re.search(r"([A-Za-z_$][\w$]*)\s*$", testo[max(0, i - 40):i])
            if prev in "(,=:[!&|?{};+-*%<>~^}" or (pw and pw.group(1) in JS_KW_REGEX and prev == pw.group(1)[-1]):
                return None, "regex"
        if ch in "([{":
            prof += 1
        elif ch in ")]}":
            prof -= 1
            if prof == 0:
                return (ini, i + 1), ""
        if not ch.isspace():
            prev = ch
        i += 1
    return None, "unclosed"


JS_KW_REGEX = ("return", "typeof", "case", "in", "of", "void", "delete", "instanceof", "new", "throw", "yield", "await",
               "do", "else")


def protetti_js(corpo, attesi):
    """the protected lines of Tn: a line of its body, not a comment, holding an expected text and expect( or assert"""
    out = []
    for l in corpo.split("\n"):
        if COMMENT.match(l) and not l.strip().startswith("*/"):
            continue
        if ("expect(" in l or "assert" in l) and any(nrm(a) in nrm(l) for a in attesi):
            out.append(nrm(l))
    return out


def righe_r(s):
    """the lines of a body for D8 and D1 inside it: only the leading and trailing spaces stripped, blank lines ignored,
    never squeezed inside the line (a space changed inside a string is a change)"""
    return [l.strip() for l in s.split("\n") if l.strip()]


JS_ID = re.compile(r"(?<![\w$.])([A-Za-z_$][\w$]*)(?![\w$])")
JS_IMPORT = re.compile(r"^\s*import\b")


def fuori_stringhe(l):
    """the spans of the string literals of a line"""
    return [(m.start(), m.end()) for m in LITERAL.finditer(l)]


def ids_js(l):
    """the identifiers of a line outside its string literals: (start, end, name)"""
    sp = fuori_stringhe(l)
    return [(m.start(1), m.end(1), m.group(1)) for m in JS_ID.finditer(l) if not any(a <= m.start(1) < b for a, b in sp)]


JS_COSTANTI = ("true", "false", "null", "undefined", "NaN", "Infinity")


def rhs_js(r, testo):
    """(D8, «definito nel file di test») the right-hand side of the declaration: an object or array literal, a constant,
    new Map(...) / new Set(...) or Array.from of a literal; outside strings no identifier but the keys of an object
    (name:) and the constants, so no imported name; no template literal"""
    r = r.strip().rstrip(";").strip()
    if not r or "`" in r:
        return False
    usati = []
    for p in ("new Map(", "new Set(", "Array.from("):
        if r.startswith(p) and r.endswith(")"):
            if p.startswith("new") and any(JS_IMPORT.match(l) and re.search(r"\b" + p[4:-1] + r"\b", l) for l in testo.split("\n")):
                return False
            r = r[len(p):-1].strip()
            if p == "Array.from(" and r[:1] not in ("[", "{"):
                return False
            break
    if not (r[:1] in ("[", "{") or re.match(r"^-?[0-9][0-9_.eE+-]*$", r) or (LITERAL.fullmatch(r) and r[0] != "`")
            or r in JS_COSTANTI):
        return False
    for a, b, nm in ids_js(r):
        if nm in JS_COSTANTI:
            continue
        if r[b:].lstrip().startswith(":") and r[:a].rstrip()[-1:] in ("{", ","):   # a key of an object literal
            continue
        usati.append(nm)
    return not usati


JS_MUTA = ("push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete",
           "clear", "$patch", "$reset")


def mutato_js(fuori, nome):
    """(D8, «definito nel file di test») NOME changed in the text outside the body of Tn (strings blanked): an assignment
    (=, op=) of NOME or of NOME.x / NOME[...], ++ / --, delete, a mutating method (NOME.push(, .set(, .$patch(, …),
    Object.assign / defineProperty of NOME, NOME inside a destructuring assignment. The declaration itself excluded."""
    t = LITERAL.sub("\"\"", fuori)
    N = r"(?<![\w$.])" + re.escape(nome) + r"(?![\w$])"
    acc = r"(?:\s*(?:\.\s*[\w$]+|\[[^\]]*\]))*"
    for m in re.finditer(N + acc + r"\s*(?:\*\*|<<|>>>?|\|\||&&|\?\?|[-+*/%&|^])?=(?!=)", t):
        if not re.search(r"(?:const|let|var)\s+$", t[:m.start()]):
            return "assigned outside the test"
    if re.search(r"(?:\+\+|--)\s*" + N + "|" + N + acc + r"\s*(?:\+\+|--)|\bdelete\s+" + N, t):
        return "changed outside the test"
    k = re.search(N + acc + r"\s*\.\s*(" + "|".join(re.escape(x) for x in JS_MUTA) + r")\s*\(", t)
    if k:
        return "%s.%s() outside the test" % (nome, k.group(1))
    if re.search(r"\bObject\s*\.\s*(?:assign|defineProperty|defineProperties|setPrototypeOf)\s*\(\s*" + N, t):
        return "Object.assign of %s outside the test" % nome
    if re.search(r"[\[{][^\]};=]*" + N + r"[^\]};=]*[\]}]\s*=(?!=)", t):
        return "destructuring assignment outside the test"
    return ""


def definito_js(testo, nome, fuori=""):
    """(D8) NOME declared in the test file in the strict sense: one declaration in the whole file, «const NOME = …» at
    module level (column 0; let is refused: the stricter choice, a let can be rebound by a hook), never imported, never
    changed outside the body of Tn (mutato_js on <fuori>), with an admitted right-hand side. "" = defined, otherwise the
    reason"""
    linee = testo.split("\n")
    if any(JS_IMPORT.match(l) and re.search(r"(?<![\w$])" + re.escape(nome) + r"(?![\w$])", l) for l in linee):
        return "imported name"
    dich = re.findall(r"(?<![\w$.])(?:const|let|var|function|class)\s+" + re.escape(nome) + r"(?![\w$])", testo)
    m = [i for i, l in enumerate(linee) if re.match(r"^(?:export\s+)?const\s+" + re.escape(nome) + r"\s*=", l)]  # SOLO-CONST
    if len(dich) != 1 or len(m) != 1:
        return "not declared once at module level with const"
    w = mutato_js(fuori, nome)
    if w:  # MUTATO-FUORI
        return w
    resto = "\n".join(linee[m[0]:])
    resto = resto[resto.index("=") + 1:]
    prof, out, i = 0, [], 0
    while i < len(resto):
        ch = resto[i]
        if ch in "\"\x27`":
            k = LITERAL.match(resto, i)
            if not k:
                return "right-hand side of the declaration"
            out.append(k.group(0))
            i = k.end()
            continue
        if ch in "([{":
            prof += 1
        elif ch in ")]}":
            prof -= 1
        elif prof == 0 and ch in ";\n" and "".join(out).strip():
            break
        out.append(ch)
        i += 1
    return "" if rhs_js("".join(out), testo) else "right-hand side of the declaration"


JS_RIPRISTINO = re.compile(r"^([A-Za-z_$][\w$]*)\.mockRestore\(\);?$")
JS_SPIA = re.compile(r"(?<![\w$.])(?:vi\s*\.\s*)?spyOn\s*\(|(?<![\w$])vi\s*\.\s*spyOn\s*\(")   # vi.spyOn(, vi . spyOn (, spyOn(


def vitest_major(path):
    """the major version of the vitest installed for the module of path (node_modules/vitest/package.json from the root
    of the module up to the repository root); None when not found"""
    root = os.path.abspath(_CONF.get("root") or ".")
    mt, _k = modulo(path)
    d = os.path.abspath(os.path.join(root, radice(mt) if mt is not None else ""))
    while True:
        js = jload(os.path.join(d, "node_modules", "vitest", "package.json"))
        if isinstance(js, dict):
            k = re.match(r"^\D*([0-9]+)", str(js.get("version") or ""))
            return int(k.group(1)) if k else None
        if d == root or os.path.dirname(d) == d or not d.startswith(root):
            return None
        d = os.path.dirname(d)
JS_TUTTI = re.compile(r"^vi\.restoreAllMocks\(\);?$")
JS_AVVOLGI = (("structuredClone", "structuredClone(%s)"), ("spread", "{ ...%s }"), ("spread", "{...%s}"),
              ("spread", "[...%s]"), ("spread", "[ ...%s ]"))


def perche_js(ol, nl):
    nuove = [l for l in nl if l not in ol]
    for l in nuove:
        if re.search(r"\b(?:reset\w*|clear\w*|mockClear|mockReset|resetModules|restoreAllMocks|mockRestore)\(", l):
            return "reset or restore not in the closed list"
        if JS_SPIA.search(l) or "vi.mock(" in l or "vi.fn(" in l:
            return "new mock or spy"
    return "not a transformation of the closed list"


def trasf_js(cl, ob, nb, testo_n, fuori_n, major=None):
    """(D8, vitest) the transformation of the list between the old and the new body of Tn (lines compared raw, only
    stripped at the ends, blank lines ignored: righe_r): (form, "") or (None, reason). restoreAllMocks assumes the
    semantics of vitest >= 3 (it restores only the vi.spyOn spies): refused when the installed vitest is older"""
    ol, nl = righe_r(ob), righe_r(nb)
    if len(ol) < 2 or len(nl) < 2 or ol[0] != nl[0] or ol[-1] != nl[-1]:
        return None, "first or last line of the body changed"
    if cl == "patch-non-ripristinata":
        if len(nl) == len(ol) + 4 and nl[-4] == "} finally {" and nl[-2] == "}":
            k = 0
            while k < len(ol) - 1 and ol[k] == nl[k]:
                k += 1
            r = nl[-3]
            if nl[k] == "try {" and nl[k + 1:-4] == ol[k:-1] and k < len(ol) - 1:   # TRY-FINO-ALLA-FINE
                spie = [j for j in range(1, k) if JS_SPIA.search(ol[j])]
                m = JS_RIPRISTINO.match(r)
                if m:
                    if any(re.match(r"^(?:const|let|var)\s+" + re.escape(m.group(1)) + r"\s*=\s*(?:vi\s*\.\s*)?spyOn\s*\(", ol[j]) for j in spie):  # SPIA-NEL-CORPO
                        return "mockRestore in finally", ""
                    return None, "mockRestore of %s, not a vi.spyOn created in the test before the try" % m.group(1)
                if JS_TUTTI.match(r):
                    if not spie:
                        return None, "restoreAllMocks without a vi.spyOn created in the test before the try"
                    if JS_SPIA.search(fuori_n):  # NESSUNA-SPIA-FUORI
                        return None, "restoreAllMocks with a vi.spyOn outside the test"
                    if major is not None and major < 3:  # VITEST-3
                        return None, "restoreAllMocks with vitest %d (< 3: it also resets the vi.fn mocks)" % major
                    return "restoreAllMocks in finally", ""
                return None, "finally with something other than the restore"
        return None, perche_js(ol, nl)
    dif = [j for j in range(len(ol)) if len(ol) == len(nl) and ol[j] != nl[j]]
    if len(ol) != len(nl) or len(dif) != 1:
        return None, ("more than one change" if len(dif) > 1 else perche_js(ol, nl))
    j = dif[0]
    for a, b, nm in ids_js(ol[j]):
        for forma, w in JS_AVVOLGI:
            if ol[j][:a] + (w % nm) + ol[j][b:] != nl[j]:
                continue
            if any(x[2] == nm for l in ol[1:j] for x in ids_js(l)) or any(x[2] == nm and x[0] < a for x in ids_js(ol[j])):  # PRIMO-USO
                return None, "copy not at the first use of %s" % nm
            w2 = definito_js(testo_n, nm, fuori_n)
            if w2:  # DEFINITO-NEL-FILE
                return None, "%s is not declared in the test file (%s)" % (nm, w2)
            return forma, ""
    return None, perche_js(ol, nl)


def cmd_corretto(M, tid, cl_in, vp, np_, run):
    """1.9.0 (K1, interface (b)): the comparison of the old (test-red) and the new version of the file of Tn. Stdout, in
    this order: zero or more «violazione <key>: <detail>» (d_outside, d_skip, d_assert, d_transform), one «zone protette:
    <n>» (the protected nodes or lines of the old version), and only without violations one «trasformazione: <class>/
    <runner> — <form>». Exit 0 no violation and a transformation · 1 a violation · 3 unreadable."""
    T = M["tests"].get(tid)
    if T is None:
        print(_msg.T("plan-check-180.dev_no_row", id=tid))
        return 3
    cl = "rilievo" if cl_in == "rilievo" else CLASSI_DIF[cl_in]   # 1.9.3 (S5): rilievo only here, never in CLASSI_DIF
    rs = jload(os.path.join(run, "test-red", "rossi.json"))
    if not isinstance(rs, dict) or not isinstance(rs.get("test"), dict) or not isinstance(rs["test"].get(tid), dict):
        print("rossi.json: " + tid)
        return 3
    nome = rs["test"][tid].get("nome")
    try:
        with open(vp, "rb") as fh:
            so = fh.read().replace(b"\r", b"").decode("utf-8")
        with open(np_, "rb") as fh:
            sn = fh.read().replace(b"\r", b"").decode("utf-8")
    except (OSError, UnicodeDecodeError):
        print("file: " + vp + " " + np_)
        return 3
    viol = []
    def v(k, det):
        viol.append("violazione %s: %s" % (k, det))
    def fine(nz, forma=None, runner=""):
        if forma is None and not viol:
            v("d_transform", "-")
        for x in sorted(viol, key=lambda y: ["d_outside", "d_skip", "d_assert", "d_transform"].index(y.split(":")[0][11:])):
            print(x)
        print("zone protette: %d" % nz)
        if viol:
            return 1
        print("trasformazione: %s/%s — %s" % (cl, runner, forma))
        return 0
    attesi = testi_attesi(T)
    ko, kn = SALTO.findall(so), SALTO.findall(sn)
    if len(kn) > len(ko):  # SALTI
        v("d_skip", ", ".join(sorted(set(kn))))
    if not nome:
        v("d_outside", "%s: no name of %s in rossi.json" % (T["path"], tid))
        return fine(0)
    if cl == "rilievo":
        return rilievo_r3(T, nome, so, sn, attesi, v, fine)
    if T["path"].endswith(".py"):
        try:
            ao, an = ast.parse(so), ast.parse(sn)
        except (SyntaxError, ValueError) as e:
            v("d_outside", "%s: not parsable (%s)" % (T["path"], str(e)[:100]))
            return fine(0)
        xo, xn = nodo_py(ao, nome), nodo_py(an, nome)
        if xo is None:
            v("d_outside", "%s: %s not found in the old version" % (T["path"], nome))
            return fine(0)
        po = protetti_py(xo[2], attesi)
        if xn is None:
            v("d_assert", "%s disappeared" % nome)
            return fine(len(po))
        # D1: the module without the node of Tn (imports, fixtures also autouse, module code, the other tests) is the
        # version of test-red, save the «import copy» that D8 admits for stato-condiviso
        mo, mn = copymod.deepcopy(ao), copymod.deepcopy(an)
        yo, yn = nodo_py(mo, nome), nodo_py(mn, nome)
        yo[0][yo[1]] = ast.Pass()
        yn[0][yn[1]] = ast.Pass()
        copia = False
        if dd(mo.body) != dd(mn.body):  # MODULO-FUORI-DA-TN
            k = [i for i, s in enumerate(mn.body) if import_copy(s)]
            if cl == "stato-condiviso" and len(k) == 1 and not any(import_copy(s) for s in mo.body) and \
                    dd(mn.body[:k[0]] + mn.body[k[0] + 1:]) == dd(mo.body):
                copia = True
            else:
                v("d_outside", T["path"])
        pn = protetti_py(xn[2], attesi)
        if not po:  # NODI-PROTETTI
            v("d_assert", "none")
        elif sorted(po) != sorted(pn):
            v("d_assert", "%d -> %d" % (len(po), len(pn)))
        forma, why = trasf_py(xo[2], xn[2], cl, an)  # D8
        if forma is not None and forma not in FORME_D8[(cl, "pytest")]:
            forma, why = None, "%s is not a form of %s" % (forma, cl)
        if forma is not None and copia and forma != "copy.deepcopy":
            v("d_outside", "import copy")
        if forma is None:
            v("d_transform", why)
        return fine(len(po), forma, "pytest")
    if T["path"].endswith(ACC_JS_EXT):
        leaf = nomi().foglia(nome, nomi().SEP_VITEST)
        bo, wo = js_corpo(so, leaf)
        if bo is None:
            v("d_outside", "%s: body of %s (%s)" % (T["path"], nome, wo))
            return fine(0)
        po = protetti_js(so[bo[0]:bo[1]], attesi)
        bn, wn = js_corpo(sn, leaf)
        if bn is None:
            v("d_assert" if wn == "name" else "d_outside", "%s (%s)" % (nome, wn))
            return fine(len(po))
        if so[:bo[0]] != sn[:bn[0]] or so[bo[1]:] != sn[bn[1]:]:  # BYTE-FUORI-DAL-CORPO
            v("d_outside", T["path"])
        pn = protetti_js(sn[bn[0]:bn[1]], attesi)
        if not po:  # RIGHE-PROTETTE
            v("d_assert", "none")
        elif sorted(po) != sorted(pn):
            v("d_assert", "%d -> %d" % (len(po), len(pn)))
        forma, why = trasf_js(cl, so[bo[0]:bo[1]], sn[bn[0]:bn[1]], sn, sn[:bn[0]] + sn[bn[1]:], vitest_major(T["path"]))  # D8
        if forma is None:
            v("d_transform", why)
        return fine(len(po), forma, "vitest")
    v("d_transform", "language of %s" % T["path"])
    return fine(0)


# ── 1.9.3 (S5): an acceptance test changed by the fix because a finding of the review asks for it, the family
# «rilievo-test: <Tn> — <key> — <why>» («finding-test: »). The finding comes from the result.json of the review (data of
# the driver), its key is that of driver.py chiavi_rilievi; Tn is mapped here on the tree the review saw.
SEV_RILIEVO = ("blocker", "major")


def chiave_rilievo(f):
    """the key of a finding, as driver.py chiavi_rilievi: sha256 of its JSON with sorted keys, 8 hex"""
    import hashlib
    return hashlib.sha256(json.dumps(f, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:8]


def rilievi_di(run, review):
    """the findings of <run>/log/<review>.result.json, None when unreadable"""
    d = jload(os.path.join(run, "log", review + ".result.json"))
    ff = d.get("finding") if isinstance(d, dict) else None
    return ff if isinstance(ff, list) else None


def ultima_review(run):
    """the review label with the highest number that has a result.json, None without one"""
    best, lg = None, os.path.join(run, "log")
    for n in (os.listdir(lg) if os.path.isdir(lg) else []):
        m = re.match(r"^(([0-9]+)-review)\.result\.json$", n)
        if m and (best is None or int(m.group(2)) > best[0]):
            best = (int(m.group(2)), m.group(1))
    return best[1] if best else None


def blob_albero(root, albero, p):
    import subprocess
    r = subprocess.run(["git", "-C", root, "cat-file", "blob", "%s:%s" % (albero, p)], capture_output=True)
    if r.returncode != 0:
        return None
    try:
        return r.stdout.replace(b"\r", b"").decode("utf-8")
    except UnicodeDecodeError:
        return None


def righe_corpo(src, path, nome):
    """(first, last) line, 1-based, of the test <nome> in <src> (Python: its node with the decorators; JS: js_corpo)"""
    if path.endswith(".py"):
        try:
            x = nodo_py(ast.parse(src), nome)
        except (SyntaxError, ValueError):
            return None
        if x is None:
            return None
        return min([x[2].lineno] + [d.lineno for d in x[2].decorator_list]), x[2].end_lineno
    if path.endswith(ACC_JS_EXT):
        b, _w = js_corpo(src, nomi().foglia(nome, nomi().SEP_VITEST))
        return None if b is None else (src.count("\n", 0, b[0]) + 1, src.count("\n", 0, b[1]) + 1)
    return None


def parola(x, t):
    return re.search(r"(?<![A-Za-z0-9_])" + re.escape(x) + r"(?![A-Za-z0-9_])", t) is not None


def cmd_rilievi(M, root, run, review, albero):
    """«rilievi-test <spec> --run-dir <d> --review <label> --albero <tree>»: one line «<key>\\t<Tn>\\t<file>\\t<riga|->»
    per blocker/major finding of log/<label>.result.json and acceptance test it hits: finding.file is the file of Tn in
    rossi.json and (a) its line falls in the body of Tn in the version of the file at <tree> (the tree the review saw),
    or (b) the line is null and the text holds the id Tn or the name of the test (whole words). Exit 0 (no line too),
    3 unreadable"""
    ff = rilievi_di(run, review)
    rs = jload(os.path.join(run, "test-red", "rossi.json"))
    tt = rs.get("test") if isinstance(rs, dict) else None
    if ff is None or not isinstance(tt, dict):
        return 3
    srcs = {}
    for f in ff:
        if not isinstance(f, dict) or f.get("severita") not in SEV_RILIEVO:  # SOLO-BLOCKER-MAJOR
            continue
        k, fp, riga, testo = chiave_rilievo(f), f.get("file"), f.get("riga"), str(f.get("testo") or "")
        for tid in M["order"]:
            r = tt.get(tid)
            if not isinstance(r, dict) or not r.get("file") or r.get("file") != fp:
                continue
            nome = str(r.get("nome") or "")
            if riga is None:
                hit = parola(tid, testo) or (nome != "" and parola(nome, testo))
            elif type(riga) is int and nome:
                if fp not in srcs:
                    srcs[fp] = blob_albero(root, albero, fp)
                c = righe_corpo(srcs[fp], fp, nome) if srcs[fp] is not None else None
                hit = c is not None and c[0] <= riga <= c[1]   # CORPO-ALL-ALBERO
            else:
                hit = False
            if hit:
                print("%s\t%s\t%s\t%s" % (k, tid, fp, "-" if riga is None else riga))
    return 0


DEV_ISTRUZIONI_RILIEVO = ("Judge a finding-test change of the fix phase. Answer with three lines: «Deviation verdict: "
                          "ACCEPT | STOP — <reason>», «Requirements still covered: <requirement IDs>» and «Finding: "
                          "<key>». ACCEPT only if the change does what the finding asks and nothing else, every "
                          "assertion of the test row still holds at least as strictly as before (no broader exception "
                          "type, no looser comparison or tolerance, no removed case or branch, no assertion moved under "
                          "a condition), and the test would still fail for an implementation that violates the row. "
                          "STOP if the finding asks for a different expected behaviour than the plan row: that is a "
                          "plan change. The `finding:` line is the finding of the review that asks for the change; the "
                          "diff is of the test file from the post-tree of test-red. " + DEV_ALTRE)
DEV_FINDING = re.compile(r"^[ \t>*_`-]*Finding:[ \t*_`]*(.*?)[ \t*_`]*$", re.M)


def runner_ext(p):
    return "pytest" if p.endswith(".py") else ("vitest" if p.endswith(ACC_JS_EXT) else "-")


def dev_rilievo(M, ris, tid, k, run, review):
    """1.9.3 (S5): «deviazione <result|-> <spec> <Tn> --famiglia rilievo-test --rilievo <key> --run-dir <d> [--review
    <label>]»: the inputs of the judge (its fixed instructions, test row, trace rows, other rows, «finding:» from the
    result.json of the review — the given one, else the last — «trasformazione:» of R3, «test file:»). The key must be a
    blocker/major finding of that review. With the result of the judge: ACCEPT, every requirement of Tn, «Finding:» the
    declared key. A failed check: «controllo: finding|judge|d_finding» then the STOP line, exit 1"""
    righe = dict(M["plan"])
    T = M["tests"].get(tid)
    if T is None:
        print(DEV_STOP + _msg.T("plan-check-180.dev_no_row", id=tid))
        return 1
    rv = review or ultima_review(run)
    f = next((x for x in (rilievi_di(run, rv) if rv else None) or [] if isinstance(x, dict) and chiave_rilievo(x) == k), None)
    if f is None or f.get("severita") not in SEV_RILIEVO:  # RILIEVO-DEL-DRIVER
        return controllo("finding", _msg.T("plan-check-193.dev_no_finding", k=k, review=rv or "-"))
    print("judge instructions: " + DEV_ISTRUZIONI_RILIEVO)
    print("test row: " + righe.get(T["n"], ""))
    ids = list(T["reqs"])
    for n, r, ver in M["reqs"]:
        if tid in items(ver):
            print("trace row: " + righe.get(n, ""))
            if r not in ids:
                ids.append(r)
    altre_righe(M, righe, T, tid)
    print("finding: %s — %s %s:%s — %s" % (k, f.get("severita"), f.get("file"), "-" if f.get("riga") is None else f.get("riga"),
                                          " ".join(str(f.get("testo") or "").split())[:1000]))
    print("trasformazione: rilievo/%s — libera" % runner_ext(T["path"]))
    print("test file: " + T["path"])
    if ris == "-":
        return 0
    try:
        with open(ris, encoding="utf-8", errors="replace") as fh:
            t = fh.read().replace("\r", "")
    except OSError:
        return controllo("judge", _msg.T("plan-check-180.dev_no_result"))
    v = DEV_ACCEPT.findall(t)
    if not v or not re.match(r"ACCEPT\b(?!\s*\|)", v[-1]):
        return controllo("judge", _msg.T("plan-check-180.dev_judge", v=(v[-1] if v else "-")[:200]))
    c = DEV_COPERTI.findall(t)
    cov = set(re.findall(r"[A-Za-z]+[0-9]+(?:\.[0-9]+)*", c[-1])) if c else set()
    miss = [r for r in ids if r not in cov]
    if miss:
        return controllo("judge", _msg.T("plan-check-180.dev_req", r=", ".join(miss)))
    kk = DEV_FINDING.findall(t)
    if not kk or kk[-1].strip().lower() != k:  # CHIAVE-DEL-GIUDICE
        return controllo("d_finding", _msg.T("plan-check-193.judge_finding", f=(kk[-1] if kk else "-")[:100], k=k))
    print(DEV_OK)
    return 0


# R3 of the class rilievo (corretto --classe rilievo): the protected nodes of test-red contained in the new version
# (raises with an expected text included), each with the same chain of the statements that hold it, no new early exit
# before a protected node, nothing changed outside the body of Tn but added imports of new names; no closed list.
RAISES_RILIEVO = True


def testo_in(x, attesi):
    cs = [y.value for y in ast.walk(x) if isinstance(y, ast.Constant) and isinstance(y.value, str)]
    return any(nrm(a) in nrm(c) for a in attesi for c in cs)


def protetto_rt(x, attesi):
    """a protected node of the class rilievo: those of protetti_py, plus (RAISES_RILIEVO) a call of raises and the
    withitem that holds it, with an expected text in its arguments (match=)"""
    if isinstance(x, (ast.Assert, ast.Compare)) or (isinstance(x, ast.Call) and nome_chiamato(x.func).startswith("assert")):
        return testo_in(x, attesi)
    if RAISES_RILIEVO and isinstance(x, ast.Call) and nome_chiamato(x.func) == "raises":  # NODI-RAISES
        return testo_in(x, attesi)
    if RAISES_RILIEVO and isinstance(x, ast.withitem) and isinstance(x.context_expr, ast.Call) and \
            nome_chiamato(x.context_expr.func) == "raises":
        return testo_in(x.context_expr, attesi)
    return False


def pos_py(x):
    x = x.context_expr if isinstance(x, ast.withitem) else x
    return (x.lineno, x.col_offset)


def catene_py(fn, attesi):
    """the protected nodes of fn: (ast.dump, the types of the statements that hold it from fn down, its position)"""
    out = []
    def giu(n, cat):
        for c in ast.iter_child_nodes(n):
            cc = cat + (type(c).__name__,) if isinstance(c, ast.stmt) else cat
            if protetto_rt(c, attesi):
                out.append((ast.dump(c), cc, pos_py(c)))
            giu(c, cc)
    giu(fn, (type(fn).__name__,))
    return out


def salti_py(fn, prot):
    """the jumps of fn (return, continue, break; never in a nested def, lambda or class) before a protected node, each
    as (type, ast.dump of the first protected node after it)"""
    pp, out = sorted((x[2], x[0]) for x in prot), []
    def giu(n):
        for c in ast.iter_child_nodes(n):
            if isinstance(c, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
                continue
            if isinstance(c, (ast.Return, ast.Continue, ast.Break)):
                dopo = [d for p, d in pp if p > (c.lineno, c.col_offset)]
                if dopo:
                    out.append((type(c).__name__, dopo[0]))
            giu(c)
    giu(fn)
    return out


def includi(po, pn, so_, sn_):
    """d_assert of the class rilievo ("" none): the protected nodes of test-red contained in the new ones, the same
    chains for the same nodes, no new jump before a protected node"""
    from collections import Counter
    if not po:
        return "none"
    a, b = Counter(x[0] for x in po), Counter(x[0] for x in pn)
    if a - b:  # INCLUSIONE-PROTETTI
        return "%d -> %d" % (len(po), len(pn))
    for k in a:
        co, cn = Counter(x[1] for x in po if x[0] == k), Counter(x[1] for x in pn if x[0] == k)
        if k in b and co - cn:  # CATENA-ANTENATI
            return "catena"
    if any(len(x) > 3 and x[3] for x in pn):  # GUARDIA-RIGA-PRIMA (JS only: the pytest nodes have no such field)
        return "catena"
    if Counter(sn_) - Counter(so_):  # USCITE-ANTICIPATE
        return "catena"
    return ""


def importi_py(ao, mo, mn):
    """the module of the new version without Tn = that of test-red plus Import/ImportFrom nodes only, each binding names
    test-red binds nowhere (never *; none at all when test-red has «from x import *»): "" ok, otherwise the reason"""
    if dd(mo.body) == dd(mn.body):
        return ""
    if any(isinstance(s, ast.ImportFrom) and any(a.name == "*" for a in s.names) for s in ast.walk(ao)):
        return "import * in the test-red version"
    legati, _imp = legati_py(ao)
    gia = set(legati) | {a.arg for a in ast.walk(ao) if isinstance(a, ast.arg)}
    i, nuovi = 0, set()
    for s in mn.body:
        if i < len(mo.body) and dd(s) == dd(mo.body[i]):
            i += 1
            continue
        if not isinstance(s, (ast.Import, ast.ImportFrom)):
            return "module changed outside the test"
        for a in s.names:
            if a.name == "*":
                return "import *"
            k = a.asname or (a.name.split(".")[0] if isinstance(s, ast.Import) else a.name)
            if k in gia or k in nuovi:
                return "import of a name already bound (%s)" % k
            nuovi.add(k)
    return "" if i == len(mo.body) else "module changed outside the test"


JS_IMPORT_RIGA = re.compile(r"^\s*import\s+(.+?)\s+from\s+(\x27[^\x27]*\x27|\x22[^\x22]*\x22)\s*;?\s*$")


def nomi_import_js(l):
    """the local names of a one-line «import … from …», None when it is not one"""
    m = JS_IMPORT_RIGA.match(l)
    if not m:
        return None
    mm = re.match(r"^(?:([A-Za-z_$][\w$]*)\s*(?:,\s*|$))?(?:\{([^}]*)\}|\*\s+as\s+([A-Za-z_$][\w$]*))?$", m.group(1).strip())
    if not mm or not (mm.group(1) or mm.group(2) is not None or mm.group(3)):
        return None
    out = [x for x in (mm.group(1), mm.group(3)) if x]
    for x in (mm.group(2) or "").split(","):
        if x.strip():
            y = re.match(r"^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$", x.strip())
            if not y:
                return None
            out.append(y.group(2) or y.group(1))
    return out


def importi_js(op, np_, so):
    """the text before the body of Tn: that of test-red plus one-line import lines before the first statement, each
    binding identifiers the test-red file never uses: "" ok, otherwise the reason"""
    if op == np_:
        return ""
    ol, nl = op.split("\n"), np_.split("\n")
    usati = {x[2] for l in so.split("\n") for x in ids_js(l)}
    i, nuovi, testa = 0, set(), True
    for l in nl:
        if i < len(ol) and l == ol[i]:
            i += 1
            if l.strip() and not COMMENT.match(l) and not JS_IMPORT.match(l):
                testa = False
            continue
        nn = nomi_import_js(l)
        if nn is None or not testa:
            return "changed outside the test"
        for k in nn:
            if k in usati or k in nuovi:
                return "import of a name already used (%s)" % k
            nuovi.add(k)
    return "" if i == len(ol) else "changed outside the test"


JS_APRE = re.compile(r"^\s*(?:\}\s*)?(if|else|for|while|do|try|catch|finally|switch)\b")


def righe_js(corpo, attesi):
    """per line of a JS body: (line, its code without comments, protected?). Fail-closed: a line inside or touching a
    /* … */ block is never a present protected line (BLOCCO-COMMENTO); a line inside the block has no code"""
    out, inb = [], False
    for l in corpo.split("\n"):
        c0 = LITERAL.sub("\x22\x22", l)
        tocca = inb or "/*" in re.sub(r"//.*$", "", c0)
        if inb:
            if "*/" not in c0:
                out.append((l, "", False))
                continue
            inb, c0 = False, c0[c0.index("*/") + 2:]
        c0 = re.sub(r"/\*.*?\*/", "", c0)
        k, j = c0.find("//"), c0.find("/*")
        if j >= 0 and (k < 0 or j < k):
            inb, c0 = True, c0[:j]  # BLOCCO-APERTO
        if COMMENT.match(l) and not l.strip().startswith("*/"):
            out.append((l, "", False))
            continue
        prot = ("expect(" in l or "assert" in l) and any(nrm(a) in nrm(l) for a in attesi) and not tocca  # BLOCCO-COMMENTO
        out.append((l, re.sub(r"//.*$", "", c0), prot))
    return out


def prima_js(righe, i):
    """the previous code line of line i (blank, comment and block comment lines skipped): (line, stripped code, protected?)
    or None at the top of the body"""
    for l, c, p in reversed(righe[:i]):
        if c.strip():
            return l, c.strip(), p
    return None


def guardia_js(righe, i, rif):
    """1.9.3 (review of S5, round 2), one general fail-closed rule: the previous code line of the protected line i is a
    guard unless it ends a statement or opens or closes a block (ends with ; { }), or is a protected line or an assertion
    line of test-red (ending with ) or ;), or is the very line before the same assertion in test-red. Anything else
    (an if or loop condition, else, =>, a comma, && || ? :, an operator, an identifier, a call without ;) is a guard.
    A protected line that itself starts with && || ? : is a guard too. rif: (the assertion lines of test-red, the
    lines before each of its protected lines)"""
    l, c, _ = righe[i]
    if re.match(r"^(&&|\|\||\?|:)", c.strip()):
        return True
    pr = prima_js(righe, i)
    if pr is None:
        return False
    pl, ps, pp = pr
    if ps.endswith((";", "{", "}")):
        return False
    asserzione = ps.endswith((")", ";")) and ("expect(" in pl or "assert" in pl)
    if asserzione and (pp or nrm(pl) in rif[0]):
        return False
    return ps not in rif[1].get(nrm(l), ())


def rif_js(corpo, attesi):
    """what guardia_js reads of test-red: its assertion lines, and the code line before each protected line"""
    righe = righe_js(corpo, attesi)
    asserzioni = {nrm(l) for l, c, p in righe if c.strip() and ("expect(" in l or "assert" in l)}
    prima = {}
    for i, (l, c, p) in enumerate(righe):
        if p:
            pr = prima_js(righe, i)
            prima.setdefault(nrm(l), set()).add(pr[1] if pr else "")
    return asserzioni, prima


def barre_js(vecchio, nuovo):
    """1.9.3 (review of S5, round 3), fail-closed (BARRA-FUORI-STRINGHE): regex literals are not masked, so the comment
    strip and the brace count can be fooled by them. A line of the corrected body of Tn that is not byte-identical to a
    line of the body in test-red and holds a / outside the masked string literals (a regex, a division, a comment after
    code) is not readable: "" none, otherwise the reason. Pure comment lines pass: // at the start, or /* or * at the
    start with no code after a */ (a line */ alone too)"""
    righe = set(vecchio.split("\n"))
    for l in nuovo.split("\n"):
        s = l.strip()
        if s.startswith("*/"):
            puro = s == "*/"
        elif s.startswith(("/*", "*")):
            k = s.find("*/", 2 if s.startswith("/*") else 1)
            puro = k < 0 or k == len(s) - 2
        else:
            puro = s.startswith("//")
        if l in righe or puro:
            continue
        if "/" in LITERAL.sub("\x22\x22", l):
            return _msg.T("plan-check-193.r3_js_slash")
    return ""


def catene_js(corpo, attesi, rif=None):
    """the protected lines of a JS body (protetti_js) with the chain of the blocks that hold them (the kind of the line
    that opened each brace: if, for, try, …, callback, block) and whether the line before guards them (guardia_js, read
    against rif, the body of test-red; never for test-red itself), and the returns before a protected line, each as
    (return, the first protected line after it)"""
    stack, prot, ret = [], [], []
    righe = righe_js(corpo, attesi)
    rr = rif_js(rif, attesi) if rif is not None else None
    for i, (l, c, p) in enumerate(righe):
        if p:
            prot.append((nrm(l), tuple(stack), i, rr is not None and guardia_js(righe, i, rr)))
        if not c.strip():
            continue
        if re.search(r"(?<![\w$.])return(?![\w$])", c):
            ret.append(i)
        m = JS_APRE.match(c)
        kind = m.group(1) if m else ("callback" if "=>" in c or re.search(r"\bfunction\b", c) else "block")
        for ch in c:
            if ch == "}" and stack:
                stack.pop()
            elif ch == "{":
                stack.append(kind)
    salti = []
    for r in ret:
        dopo = [x[0] for x in prot if x[2] > r]
        if dopo:
            salti.append(("return", dopo[0]))
    return prot, salti


def rilievo_r3(T, nome, so, sn, attesi, v, fine):
    """R3 of S5 (corretto --classe rilievo), after d_skip; prints through v/fine of cmd_corretto"""
    if T["path"].endswith(".py"):
        try:
            ao, an = ast.parse(so), ast.parse(sn)
        except (SyntaxError, ValueError) as e:
            v("d_outside", "%s: not parsable (%s)" % (T["path"], str(e)[:100]))
            return fine(0)
        xo, xn = nodo_py(ao, nome), nodo_py(an, nome)
        if xo is None:
            v("d_outside", "%s: %s not found in the old version" % (T["path"], nome))
            return fine(0)
        po = catene_py(xo[2], attesi)
        if xn is None:
            v("d_assert", "%s disappeared" % nome)
            return fine(len(po))
        # 1.9.3 (review of S5): the decorators of Tn as in test-red. importi_py replaces the whole node (decorators included)
        # and catene_py walks the statements only: a wrapper added, removed or changed could swallow AssertionError
        if dd(getattr(xo[2], "decorator_list", [])) != dd(getattr(xn[2], "decorator_list", [])):  # DECORATORI-TN
            v("d_assert", "decorators of %s changed" % nome)
        mo, mn = copymod.deepcopy(ao), copymod.deepcopy(an)
        yo, yn = nodo_py(mo, nome), nodo_py(mn, nome)
        yo[0][yo[1]] = ast.Pass()
        yn[0][yn[1]] = ast.Pass()
        w = importi_py(ao, mo, mn)  # MODULO-SOLO-IMPORT
        if w:
            v("d_outside", "%s (%s)" % (T["path"], w))
        pn = catene_py(xn[2], attesi)
        w = includi(po, pn, salti_py(xo[2], po), salti_py(xn[2], pn))
        if w:
            v("d_assert", w)
        return fine(len(po), "libera", "pytest")
    if T["path"].endswith(ACC_JS_EXT):
        leaf = nomi().foglia(nome, nomi().SEP_VITEST)
        bo, wo = js_corpo(so, leaf)
        if bo is None:
            v("d_outside", "%s: body of %s (%s)" % (T["path"], nome, wo))
            return fine(0)
        po, so_ = catene_js(so[bo[0]:bo[1]], attesi)
        bn, wn = js_corpo(sn, leaf)
        if bn is None:
            v("d_assert" if wn == "name" else "d_outside", "%s (%s)" % (nome, wn))
            return fine(len(po))
        # 1.9.3 (review of S5, round 4), fail-closed and first: JS cannot be read here (automatic semicolons, multi-line
        # strings and templates, regex literals, the value under test reassigned), so the body of Tn may not change at
        # all, comment and blank lines included (CRLF read as LF). The checks below stay as a second line of defence
        if so[bo[0]:bo[1]].replace("\r\n", "\n") != sn[bn[0]:bn[1]].replace("\r\n", "\n"):  # CORPO-JS-INVARIATO
            v("d_assert", _msg.T("plan-check-193.r3_js_body", tn=nome))
        w = importi_js(so[:bo[0]], sn[:bn[0]], so) if so[bo[1]:] == sn[bn[1]:] else "changed after the test"
        if w:
            v("d_outside", "%s (%s)" % (T["path"], w))
        pn, sn_ = catene_js(sn[bn[0]:bn[1]], attesi, so[bo[0]:bo[1]])
        wb = barre_js(so[bo[0]:bo[1]], sn[bn[0]:bn[1]])
        if wb:  # BARRA-FUORI-STRINGHE
            v("d_assert", wb)
        w = includi(po, pn, so_, sn_)
        if w:
            v("d_assert", w)
        return fine(len(po), "libera", "vitest")
    v("d_transform", "language of %s" % T["path"])
    return fine(0)


def cmd_wbasis(spec, nr, fp, campo="tests"):
    """scrive (o sostituisce) \u00b7 <campo> <fp> in coda alla riga Approved basis (riga nr), fine riga conservata;
    1.9.3 (S9): the field is tests (default) or citati; fp "-" removes the field"""
    if campo not in ("tests", "citati"):
        return 1
    with open(spec, encoding="utf-8", newline="") as fh:
        lines = fh.read().splitlines(keepends=True)
    i = int(nr) - 1
    if i < 0 or i >= len(lines):
        return 1
    body = lines[i].rstrip("\r\n")
    eol = lines[i][len(body):]
    if not body.startswith("Approved basis:"):
        return 1
    body = re.sub(r"[ \t]*\u00b7[ \t]*" + campo + r"[ \t]+[0-9a-f]+", "", body).rstrip()
    lines[i] = body + ("" if fp == "-" else " \u00b7 " + campo + " " + fp) + eol
    with open(spec + "." + campo + ".tmp", "w", encoding="utf-8", newline="") as fh:
        fh.write("".join(lines))
    os.replace(spec + "." + campo + ".tmp", spec)
    return 0


def cmd_code_paths():
    """1.9.3 (N2-c.5): code_paths of the bash (the lines on stdin): the paths of the spans as toks reads them; a line
    that the two readings read differently = exit 1 and no path"""
    out = set()
    for l in sys.stdin.read().split("\n"):
        l = l.rstrip("\r")
        if codes(l) != codes(l, False):  # CODE-PATHS-RIFIUTO
            return 1
        for c in codes(l):
            c = c.replace("`", "")
            if "/" not in c:
                continue
            c = re.sub(r"::.*", "", c)
            c = re.sub(r":[0-9]+(-[0-9]+)?$", "", c)
            c = re.sub(r"\s.*$", "", c)
            if c:
                out.add(c)
    for c in sorted(out, key=lambda x: x.encode("utf-8")):
        print(c)
    return 0


cmd = sys.argv[1]
if cmd == "wbasis":
    sys.exit(cmd_wbasis(*sys.argv[2:6]))
if cmd == "code_paths":
    sys.exit(cmd_code_paths())
_CONF["root"] = sys.argv[2]   # the repository root: maat.json by default, read at the first question (conf)
M = build(load(), sys.argv[2])
if not M["is2"] and cmd in ("lint2", "gen", "skeleton"):
    print(_msg.T("plan-check.not_applicable", cmd=cmd))
    sys.exit(0)
if not M["is2"] and cmd in ("accept", "tests", "stubs", "rossi", "l2", "additivo", "deviazione", "esiti", "corretto",
                            "attesi", "toccati", "rilievi-test"):
    print(_msg.T("plan-check.not_applicable", cmd=cmd))
    sys.exit(2)
if cmd == "accept":
    sys.exit(cmd_accept(M))
elif cmd == "attesi":   # 1.9.3 (N2-c.4): the expected texts of a Tn as rossi reads them (run-phase.sh D3-TESTO)
    if sys.argv[3] not in M["tests"]:
        sys.exit(1)
    for x in testi_attesi(M["tests"][sys.argv[3]]):
        print(" ".join(x.split()))
    sys.exit(0)
elif cmd == "toccati":   # 1.9.3 (N2-c.4): the paths of ### File toccati as toks reads them, without ::name (run-phase.sh D1)
    for x in M["files"]:
        print(re.sub(r"::.*$", "", x))
    sys.exit(0)
elif cmd == "tests":
    sys.exit(cmd_tests(M, sys.argv[2]))
elif cmd == "stubs":
    sys.exit(cmd_stubs(M, sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else ""))
elif cmd == "additivo":
    sys.exit(cmd_additivo(M, sys.argv[3]))
elif cmd == "deviazione" and len(sys.argv) > 5 and sys.argv[5] == "rilievo-test":   # 1.9.3 (S5): … fam key run review|-
    sys.exit(dev_rilievo(M, sys.argv[3], sys.argv[4], sys.argv[6], sys.argv[7], "" if sys.argv[8] == "-" else sys.argv[8]))
elif cmd == "rilievi-test":   # 1.9.3 (S5): root run review tree
    sys.exit(cmd_rilievi(M, sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]))
elif cmd == "deviazione" and len(sys.argv) > 5:   # 1.9.0 (K1): root ris tid test-difettoso classe|-
    sys.exit(dev_difetto(M, sys.argv[3], sys.argv[4], "" if sys.argv[6] == "-" else sys.argv[6]))
elif cmd == "deviazione":
    sys.exit(cmd_deviazione(M, sys.argv[3], sys.argv[4]))
elif cmd == "esiti":
    sys.exit(cmd_esiti(M, sys.argv[2], sys.argv[3], sys.argv[4]))
elif cmd == "corretto":   # 1.9.0 (K1): root tid classe vecchio nuovo run
    sys.exit(cmd_corretto(M, sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6], sys.argv[7]))
elif cmd == "rossi":
    sys.exit(cmd_rossi(M, sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5] if len(sys.argv) > 5 else "",
                       sys.argv[6] if len(sys.argv) > 6 else ""))
elif cmd == "l2":
    sys.exit(cmd_l2(M, sys.argv[2], sys.argv[3], sys.argv[4]))
if cmd == "lint2":
    sys.exit(lint2(M, sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else ""))
elif cmd == "gen":
    sys.exit(gen(M, sys.argv[2], sys.argv[3], sys.argv[4]))
elif cmd == "route":
    sys.exit(route(M, sys.argv[3] if len(sys.argv) > 3 else ""))
elif cmd == "skeleton":
    sys.exit(skeleton(M))
elif cmd == "taglia":
    sys.exit(taglia(M, sys.argv[2], "" if sys.argv[3] == "-" else sys.argv[3], "" if sys.argv[4] == "-" else sys.argv[4],
                    "" if sys.argv[5] == "-" else sys.argv[5]))
sys.exit(2)
'

need_py() {
  # The program goes into a file in $TMPD, never into `-c`: beyond ~32k characters Windows rejects the command line.
  printf '%s' "$PY2" > "$TMPD/plan_check_f2.py" || return 2
  # PY2 imports the message catalog: maat_msg.py next to THIS script (a copy of the plugin uses its own), in the
  # form native Python reads
  MAAT_MSG_PY=$(maat_cygm "$PC_HERE/maat_msg.py" 2>/dev/null || printf '%s' "$PC_HERE/maat_msg.py"); export MAAT_MSG_PY
  # 1.8.0 (D1-bis): the relation of the test names (shared with counterproof.sh): NOMI_TEST_PY if set, otherwise
  # nomi_test.py next to THIS script, otherwise the plugin's (a copy of plan-check.sh alone, in the tests)
  if [ -z "${NOMI_TEST_PY:-}" ]; then
    NOMI_TEST_PY=$PC_HERE/nomi_test.py; [ -f "$NOMI_TEST_PY" ] || NOMI_TEST_PY=$MAAT_SCRIPTS/nomi_test.py
    NOMI_TEST_PY=$(maat_cygm "$NOMI_TEST_PY" 2>/dev/null || printf '%s' "$NOMI_TEST_PY")
  fi
  export NOMI_TEST_PY
  # 1.8.0 (B10): driver.py, the single reader of the registered .ripresa files (the probes of lint2 and rossi)
  if [ -z "${DRIVER_PY:-}" ]; then
    DRIVER_PY=$PC_HERE/driver.py; [ -f "$DRIVER_PY" ] || DRIVER_PY=$MAAT_SCRIPTS/driver.py
    DRIVER_PY=$(maat_cygm "$DRIVER_PY" 2>/dev/null || printf '%s' "$DRIVER_PY")
  fi
  export DRIVER_PY
  export MAAT_CONFIG_PY="${MAAT_CONFIG_PY:-$MAAT_SCRIPTS/maat-config.py}"   # the Python imports the single reader (conf)
  [ -n "${FIC_PY:-}" ] && return 0
  . "$MAAT_SCRIPTS/python.sh" && [ -n "${FIC_PY:-}" ] && return 0
  echo "plan-check: $(msg plan-check.no_python)" >&2; return 2
}
repo_root() {
  if [ -n "${PLAN_CHECK_ROOT:-}" ]; then printf '%s\n' "$PLAN_CHECK_ROOT"; return; fi
  git -C "$(dirname "$1")" rev-parse --show-toplevel 2>/dev/null || pwd
}
has_plan_section() { printf '%s\n' "$1" | awk -F'\t' '$2 != "above" { f = 1 } END { exit !f }'; }

cmd_lint2() {
  local spec="" run=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --run-dir) [ $# -ge 2 ] || die_usage; run="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  [ -n "$run" ] || run="${spec%.md}.run"   # 1.8.0 (B10): the run dir of the probes, as gen and rossi
  local ann; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "VIOLAZIONE: $(msg plan-check.no_plan)"; return 1; }
  need_py || return 2
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" lint2 "$(repo_root "$spec")" "$(maat_cygm "$run" 2>/dev/null || printf '%s' "$run")"
}

cmd_gen() {
  local spec="" run=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --run-dir) [ $# -ge 2 ] || die_usage; run="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  [ -n "$run" ] || run="${spec%.md}.run"
  local ann fp; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "VIOLAZIONE: $(msg plan-check.no_plan)"; return 1; }
  need_py || return 2
  fp=$(basis_of "$ann" | sed -n 's/.*plan \([0-9a-f]*\).*/\1/p')
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" gen "$(repo_root "$spec")" "$run" "$fp"
}

# test-red phase (harness-pt11), format 2 only (format 1: "non si applica", exit 2):
#   accept <spec>                          scope of the phase: "test <path>" (test file of the plan), "nuovo <path>"
#   tests  <spec>                          lines of the acceptance test fingerprint ("<sha256>  <path>")
#   stubs  <spec> [--run-dir <d>]          stub symbols of the new files -> <d>/test-red/stubs.json
#   rossi  <spec> --evidence <ev> [--run-dir <d>]   verification of the reds on the stubbed base, from the evidence of
#          gates.sh (tests-be JUnit, tests-fe reporter output): every test red on its assertion (backticked texts
#          of the asserzione column, otherwise the rosso_se of the mutation), import/collection = not
#          proven, green = STOP, existing suite red or test asserting the absence of a value added by the
#          plan = conflict. Writes <d>/test-red/rossi.json. Exit 0 OK · 1 STOP · 3 BLOCKED.
#          1.8.1: --instabili <file> (one identity per line, the «id» of conflitti_suite in rossi.json): a suite
#          conflict listed there is printed «instabile: …», goes into rossi.json «instabili» and weighs nothing
#          1.9.4 (review 2): --intero <dir> (the <id>.json of whole-file runs of the counterproof, --senza-mutazione):
#          a vitest name claims the variants of a describe matrix only on the record of its file there; the files
#          that would need one go into rossi.json «intero_richiesto» (run-phase.sh runs them and calls rossi again)
#   l2     <spec> [--run-dir <d>]          for finalize.sh: "L2 <id>: OK | NO — <motivo>" of the mutations on new
#          files, on the current code (stub = exported symbols, every symbol in a test, tests fingerprint FRESH)
cmd_f2x() {
  local sub=$1 spec="" run="" ev="" dif="" inst="" tn="" intero=""; shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --run-dir) [ $# -ge 2 ] || die_usage; run="$2"; shift 2 ;;
      --evidence) [ "$sub" = rossi ] && [ $# -ge 2 ] || die_usage; ev="$2"; shift 2 ;;
      --instabili) [ "$sub" = rossi ] && [ $# -ge 2 ] && [ -f "$2" ] || die_usage; inst="$2"; shift 2 ;;
      --intero) [ "$sub" = rossi ] && [ $# -ge 2 ] && [ -d "$2" ] || die_usage; intero="$2"; shift 2 ;;   # 1.9.4 (review 2)
      --diff) { [ "$sub" = stubs ] || [ "$sub" = additivo ]; } && [ $# -ge 2 ] && [ -f "$2" ] || die_usage; dif="$2"; shift 2 ;;
      -*) die_usage ;;
      *) if [ -z "$spec" ]; then spec="$1"
         elif [ "$sub" = attesi ] && [ -z "$tn" ]; then tn="$1"
         else die_usage; fi; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  [ "$sub" != attesi ] || [ -n "$tn" ] || die_usage
  [ "$sub" != rossi ] || [ -n "$ev" ] || die_usage
  [ "$sub" != additivo ] || [ -n "$dif" ] || die_usage
  [ -n "$run" ] || run="${spec%.md}.run"
  local ann root ts; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "VIOLAZIONE: $(msg plan-check.no_plan)"; return 1; }
  need_py || return 2
  root=$(repo_root "$spec")
  [ -z "$dif" ] || dif=$(maat_cygm "$dif" 2>/dev/null || printf '%s' "$dif")
  case $sub in
    accept|tests|toccati) printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" "$sub" "$root" ;;
    attesi) printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" attesi "$root" "$tn" ;;
    stubs) printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" stubs "$root" "$run" ${dif:+"$dif"} ;;
    additivo) printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" additivo "$root" "$dif" ;;
    rossi) [ -z "$inst" ] || inst=$(maat_cygm "$inst" 2>/dev/null || printf '%s' "$inst")
      [ -z "$intero" ] || intero=$(maat_cygm "$intero" 2>/dev/null || printf '%s' "$intero")
      printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" rossi "$root" "$run" "$ev" "$inst" "$intero" ;;
    l2)
      ts=$(cmd_basis "$spec" | sed -n 's/^Tests status: //p')
      printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" l2 "$root" "$run" "${ts:-ASSENTE}" ;;
  esac
}

# 1.8.0 (A1): a test-data deviation of test-red, judged by maat:spec-plan-reviewer-light on verified input:
#   deviazione <result|-> <spec> <Tn>   the plan lines of <Tn> («test row:», «trace row:», «test file:»); with the
#          result of the judge (a file) also «Deviazione: ACCETTATA | STOP — <why>» (verdict ACCEPT, every requirement
#          of <Tn> in «Requirements still covered:»). Exit 0 accepted / lines only · 1 STOP · 2 usage
#   diff-test <spec> <file> [--run-dir <d>]   the diff of <file> from the .pre-tree of the last test-red of <d> to the
#          CURRENT tree photographed with review-surface.sh tree (untracked files included: a new test file shows
#          whole), CR removed. The worker prints it for the judge, run-phase.sh computes it again after the phase: the
#          same command, the same bytes. Exit 0 · 2 usage · 3 no pre-tree or tree not computable
#          1.8.1 (G2-2) --file: exactly those bytes into <d>/test-red/diff-test-<first 16 of their sha256>.diff and
#          ONE line, «diff file: <path> · sha256 <full sha256>» (<path> relative to the repository root; absolute when
#          the run dir is outside it): a long diff reaches the judge as a file it Reads whole (run-phase.sh checks it)
#   1.9.0 (K1) deviazione <result|-> <spec> <Tn> --famiglia test-difettoso [--classe <class>]   the inputs of the judge of
#          a defective-test deviation of implement that plan-check computes: its fixed instructions, «test row:», every
#          «trace row:» and, with --classe, «defect: <Tn> — <class>» (never the why). With the result of the judge also the
#          verdict: ACCEPT, every requirement of <Tn>, «Defect class:» the declared class (without --classe: STOP). A failed
#          check: «controllo: judge|d_class» then the STOP line, exit 1
#   1.9.0 (K1) diff-test … --dal-post   the diff from the .post-tree of the last test-red (not the .pre-tree)
#   1.9.0 (K1) esiti <spec> --evidence <ev> --out <file> [--run-dir <d>]   (interface (b) of spec K0) every T: the outcome
#          of verdict() (as rossi) with message, position and riga_errore, and «casi» (every case of the report in the
#          files of the T), JSON in <file>; «esito <Tn>: <esito>» lines; never rossi.json. Exit 0 · 2 usage · 3 BLOCKED
#   1.9.0 (K1) corretto <spec> <Tn> --classe <class> --vecchio <file> --nuovo <file> --run-dir <d>   (interface (b)) S2
#          D1, D2, D8 between the version of test-red and the current one: «violazione <key>: <detail>» lines,
#          «zone protette: <n>», «trasformazione: <class>/<runner> — <form>». Exit 0 · 1 violation · 2 usage · 3 unreadable
CLASSI_190="stato-condiviso shared-state patch-non-ripristinata unrestored-patch"   # the four tokens of corretto --classe
#   1.9.3 (S5) deviazione <result|-> <spec> <Tn> --famiglia rilievo-test --rilievo <key> [--run-dir <d>] [--review <label>]
#          the inputs of the judge of a finding-test change of the fix (the finding from log/<label>.result.json, by
#          default the review with the highest number); with the result also «Finding: <key>»
#   1.9.3 (S5) rilievi-test <spec> --run-dir <d> --review <label> --albero <tree>   «<key>\t<Tn>\t<file>\t<riga|->» per
#          blocker/major finding of that review and acceptance test it hits on <tree>. Exit 0 · 2 usage · 3 unreadable
cmd_deviazione() {
  local fam="" cl="" rk="" rrun="" rrev="" a=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --famiglia) [ $# -ge 2 ] && { [ "$2" = test-difettoso ] || [ "$2" = rilievo-test ]; } || die_usage; fam=$2; shift 2 ;;
      --classe) [ $# -ge 2 ] && [ -n "$2" ] || die_usage; cl=$2; shift 2 ;;
      --rilievo) [ $# -ge 2 ] && printf '%s' "$2" | grep -qx '[0-9a-f]\{8\}' || die_usage; rk=$2; shift 2 ;;
      --run-dir) [ $# -ge 2 ] && [ -n "$2" ] || die_usage; rrun=$2; shift 2 ;;
      --review) [ $# -ge 2 ] && case $2 in *[!A-Za-z0-9._-]*|"") false ;; esac || die_usage; rrev=$2; shift 2 ;;
      *) a+=("$1"); shift ;;
    esac
  done
  set -- ${a[@]+"${a[@]}"}
  [ $# -eq 3 ] && [ -f "$2" ] && { [ "$1" = - ] || [ -f "$1" ]; } || die_usage
  [ -n "$fam" ] || [ -z "$cl" ] || die_usage
  # 1.9.3 (S5): --rilievo only with rilievo-test, which wants it and no --classe; --run-dir/--review only with it
  if [ "$fam" = rilievo-test ]; then [ -n "$rk" ] && [ -z "$cl" ] || die_usage
  else [ -z "$rk" ] && [ -z "$rrun" ] && [ -z "$rrev" ] || die_usage; fi
  local ris=$1 spec=$2 tn=$3 ann
  ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "Deviazione: STOP — $(msg plan-check.no_plan)"; return 1; }
  need_py || return 2
  [ "$ris" = - ] || ris=$(maat_cygm "$ris" 2>/dev/null || printf '%s' "$ris")
  if [ "$fam" = rilievo-test ]; then
    [ -n "$rrun" ] || rrun="${spec%.md}.run"
    printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" deviazione "$(repo_root "$spec")" "$ris" "$tn" rilievo-test "$rk" \
      "$(maat_cygm "$rrun" 2>/dev/null || printf '%s' "$rrun")" "${rrev:--}"
    return
  fi
  if [ -n "$fam" ]; then
    printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" deviazione "$(repo_root "$spec")" "$ris" "$tn" "$fam" "${cl:--}"
    return
  fi
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" deviazione "$(repo_root "$spec")" "$ris" "$tn"
}
cmd_esiti() {
  local spec="" ev="" out="" run="" u
  u="$(msg plan-check-190.esiti_usage script="$0")"
  while [ $# -gt 0 ]; do
    case "$1" in
      --evidence) [ $# -ge 2 ] && [ -n "$2" ] || { echo "$u" >&2; return 2; }; ev="$2"; shift 2 ;;
      --out) [ $# -ge 2 ] && [ -n "$2" ] || { echo "$u" >&2; return 2; }; out="$2"; shift 2 ;;
      --run-dir) [ $# -ge 2 ] && [ -n "$2" ] || { echo "$u" >&2; return 2; }; run="$2"; shift 2 ;;
      -*) echo "$u" >&2; return 2 ;;
      *) [ -z "$spec" ] || { echo "$u" >&2; return 2; }; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] && [ -n "$ev" ] && [ -n "$out" ] || { echo "$u" >&2; return 2; }
  local ann; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "VIOLAZIONE: $(msg plan-check.no_plan)"; return 2; }
  need_py || return 2
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" esiti "$(repo_root "$spec")" "$ev" \
    "$(maat_cygm "$out" 2>/dev/null || printf '%s' "$out")"
}
cmd_corretto() {
  local spec="" tn="" vo="" nu="" cl="" run="" u
  u="$(msg plan-check-190.corretto_usage script="$0")"
  while [ $# -gt 0 ]; do
    case "$1" in
      --vecchio|--nuovo|--classe|--run-dir) [ $# -ge 2 ] && [ -n "$2" ] || { echo "$u" >&2; return 2; }
        case $1 in --vecchio) vo=$2 ;; --nuovo) nu=$2 ;; --classe) cl=$2 ;; --run-dir) run=$2 ;; esac; shift 2 ;;
      -*) echo "$u" >&2; return 2 ;;
      *) if [ -z "$spec" ]; then spec="$1"; elif [ -z "$tn" ]; then tn="$1"; else echo "$u" >&2; return 2; fi; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -n "$tn" ] && [ -n "$vo" ] && [ -n "$nu" ] && [ -n "$cl" ] && [ -n "$run" ] || { echo "$u" >&2; return 2; }
  case " $CLASSI_190 rilievo " in *" $cl "*) ;; *) echo "$u" >&2; return 2 ;; esac   # CLASSE-CORRETTO (1.9.3, S5: rilievo)
  [ -f "$spec" ] && [ -f "$vo" ] && [ -f "$nu" ] || { echo "corretto: $spec $vo $nu" >&2; return 3; }
  local ann; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "corretto: $(msg plan-check.no_plan)" >&2; return 3; }
  need_py || return 3
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" corretto "$(repo_root "$spec")" "$tn" "$cl" \
    "$(maat_cygm "$vo" 2>/dev/null || printf '%s' "$vo")" "$(maat_cygm "$nu" 2>/dev/null || printf '%s' "$nu")" \
    "$(maat_cygm "$run" 2>/dev/null || printf '%s' "$run")"
}

cmd_diff_test() {
  local spec="" file="" run="" afile=0 base=pre bopt=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --run-dir) [ $# -ge 2 ] || die_usage; run="$2"; shift 2 ;;
      --file) afile=1; shift ;;
      --dal-post) base=post; bopt=(--dal-post); shift ;;   # 1.9.0 (K1)
      -*) die_usage ;;
      *) if [ -z "$spec" ]; then spec="$1"; elif [ -z "$file" ]; then file="$1"; else die_usage; fi; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] && [ -n "$file" ] || die_usage
  [ -n "$run" ] || run="${spec%.md}.run"
  local root pre pf cur rs
  root=$(repo_root "$spec")
  # DIFF-BASE: the .pre-tree of the last test-red (1.8.0) or, 1.9.0 (K1) --dal-post, its .post-tree
  pf=$(ls "$run/log" 2>/dev/null | grep -- "-test-red\.$base-tree\$" | sort -n | tail -1)
  pre=$([ -n "$pf" ] && tr -d '\r\n' < "$run/log/$pf")
  rs=${PLAN_CHECK_RS:-$PC_HERE/review-surface.sh}; [ -f "$rs" ] || rs=$MAAT_SCRIPTS/review-surface.sh
  cur=$(cd "$root" && bash "$rs" tree 2>/dev/null | tr -d '\r')
  [ -n "$pre" ] && [ -n "$cur" ] || { echo "$(msg plan-check-180.diff_no_tree run="$run")" >&2; return 3; }
  if [ $afile -eq 0 ]; then
    (cd "$root" && git -c core.quotePath=false diff --no-color --no-ext-diff "$pre" "$cur" -- "$file") | tr -d '\r'  # DIFF-DALL-ALBERO
    return
  fi
  # --file: the bytes of the call without it (one place that makes them), the name and the line from their sha256
  local td tmp sha out ab rt rc
  td="$run/test-red"; tmp="$TMPD/diff-test.out"
  cmd_diff_test "$spec" "$file" --run-dir "$run" ${bopt[@]+"${bopt[@]}"} > "$tmp"; rc=$?
  [ $rc -eq 0 ] || return $rc
  sha=$(sha256sum < "$tmp" | cut -c1-64)
  out="$td/diff-test-${sha:0:16}.diff"
  mkdir -p "$td" && cp "$tmp" "$out.tmp" && mv -f "$out.tmp" "$out" || { rm -f "$out.tmp"; return 3; }
  ab=$(cd "$td" && pwd)/${out##*/}; rt=$(cd "$root" 2>/dev/null && pwd)
  if [ -n "$rt" ] && [ "${ab#"$rt"/}" != "$ab" ]; then ab=${ab#"$rt"/}   # DIFF-FILE-RELATIVO
  else ab=$(maat_cygm "$ab" 2>/dev/null || printf '%s' "$ab"); fi   # outside the repository: absolute
  printf 'diff file: %s · sha256 %s\n' "$ab" "$sha"
}

# 1.9.1 (C2, N9 of the benchmark): the inputs of the judge of a test-data deviation in ONE file composed here, so the
# session never copies a block verbatim (it rewrote the deviation text in prose). The deviation text on stdin, exactly
# one non-empty line (CR removed, a final newline allowed): more lines could fake «other row:» or a diff. The file
# <run>/test-red/giudizio-<Tn>-<sha16>.md = the lines of «deviazione - <spec> <Tn>», «deviation: <text>», then the bytes
# of «diff-test <spec> <its test file> --run-dir <run>». Prints «judge file: <path> · sha256 <sha>» (path relative to
# the repository root as «diff file:») and the fixed sentence: the two lines are the whole prompt of the judge.
# Exit 0 · 1 stdin not one line or no row of Tn · 2 usage · 3 no diff or over the limits of Read (2000 lines of 2000)
GIUDIZIO_FRASE="Read that file whole with Read before judging: it holds your instructions, the plan rows, the deviation and the diff."
# 1.9.3 (S5) --famiglia rilievo-test --rilievo <key> [--review <label>]: the blocks of «deviazione - … --famiglia
# rilievo-test» and the diff from the .post-tree of test-red (diff-test --dal-post), as run-phase.sh recomputes them.
cmd_giudizio() {
  local spec="" tn="" run="" gfam="" gk="" grev="" dopt=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --run-dir) [ $# -ge 2 ] || die_usage; run="$2"; shift 2 ;;
      --famiglia) [ $# -ge 2 ] && [ "$2" = rilievo-test ] || die_usage; gfam=$2; shift 2 ;;
      --rilievo) [ $# -ge 2 ] || die_usage; gk="$2"; shift 2 ;;
      --review) [ $# -ge 2 ] || die_usage; grev="$2"; shift 2 ;;
      -*) die_usage ;;
      *) if [ -z "$spec" ]; then spec="$1"; elif [ -z "$tn" ]; then tn="$1"; else die_usage; fi; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] && [ -n "$tn" ] || die_usage
  case $tn in *[!A-Za-z0-9._-]*) die_usage ;; esac
  [ -n "$run" ] || run="${spec%.md}.run"
  local raw out file sha td dest ab rt
  raw=$(tr -d '\r'; printf x); raw=${raw%x}; raw=${raw%$'\n'}   # GIUDIZIO-UNA-RIGA
  case $raw in *$'\n'*) echo "$(msg plan-check-191.giudizio_stdin)" >&2; return 1 ;; esac
  [ -n "${raw//[[:space:]]/}" ] || { echo "$(msg plan-check-191.giudizio_stdin)" >&2; return 1; }
  local rc
  { [ -n "$gfam" ] && [ -n "$gk" ]; } || { [ -z "$gfam" ] && [ -z "$gk" ] && [ -z "$grev" ]; } || die_usage
  if [ -n "$gfam" ]; then
    out=$(cmd_deviazione - "$spec" "$tn" --famiglia rilievo-test --rilievo "$gk" --run-dir "$run" ${grev:+--review "$grev"}); rc=$?
    dopt=(--dal-post)
  else out=$(cmd_deviazione - "$spec" "$tn"); rc=$?; fi
  out=$(printf '%s\n' "$out" | tr -d '\r')
  [ $rc -eq 0 ] || { printf '%s\n' "$out"; return 1; }
  file=$(printf '%s\n' "$out" | sed -n 's/^test file: //p' | head -1)
  cmd_diff_test "$spec" "$file" --run-dir "$run" ${dopt[@]+"${dopt[@]}"} > "$TMPD/giudizio.diff" || return 3
  { printf '%s\n' "$out"; printf 'deviation: %s\n' "$raw"; cat "$TMPD/giudizio.diff"; } > "$TMPD/giudizio.md"
  "$FIC_PY" -c 'import sys
t = open(sys.argv[1], encoding="utf-8", errors="replace").read()
r = t.split("\n")
if r and r[-1] == "":
    r.pop()
sys.exit(0 if len(r) <= 2000 and all(len(l) <= 2000 for l in r) else 1)' "$(maat_cygm "$TMPD/giudizio.md" 2>/dev/null || printf '%s' "$TMPD/giudizio.md")" ||
    { echo "$(msg plan-check-191.giudizio_limit)" >&2; return 3; }
  sha=$(sha256sum < "$TMPD/giudizio.md" | cut -c1-64)
  td="$run/test-red"; dest="$td/giudizio-$tn-${sha:0:16}.md"
  mkdir -p "$td" && cp "$TMPD/giudizio.md" "$dest.tmp" && mv -f "$dest.tmp" "$dest" || { rm -f "$dest.tmp"; return 3; }
  ab=$(cd "$td" && pwd)/${dest##*/}; rt=$(cd "$(repo_root "$spec")" 2>/dev/null && pwd)
  if [ -n "$rt" ] && [ "${ab#"$rt"/}" != "$ab" ]; then ab=${ab#"$rt"/}
  else ab=$(maat_cygm "$ab" 2>/dev/null || printf '%s' "$ab"); fi
  printf 'judge file: %s · sha256 %s\n%s\n' "$ab" "$sha" "$GIUDIZIO_FRASE"
}

cmd_rilievi_test() {   # 1.9.3 (S5): see the comment of cmd_deviazione
  local spec="" run="" rev="" alb=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --run-dir) [ $# -ge 2 ] && [ -n "$2" ] || die_usage; run="$2"; shift 2 ;;
      --review) [ $# -ge 2 ] && [ -n "$2" ] || die_usage; rev="$2"; shift 2 ;;
      --albero) [ $# -ge 2 ] && [ -n "$2" ] || die_usage; alb="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] && [ -n "$run" ] && [ -n "$rev" ] && [ -n "$alb" ] || die_usage
  case $rev in *[!A-Za-z0-9._-]*) die_usage ;; esac
  case $alb in *[!0-9a-f]*) die_usage ;; esac
  local ann; ann=$(annotate "$spec")
  has_plan_section "$ann" || return 3
  need_py || return 3
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" rilievi-test "$(repo_root "$spec")" \
    "$(maat_cygm "$run" 2>/dev/null || printf '%s' "$run")" "$rev" "$alb"
}

cmd_route() {
  local spec="" diff=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --diff) [ $# -ge 2 ] && [ -f "$2" ] || die_usage; diff="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  local ann; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "$(msg plan-check.no_plan)"; return 1; }
  need_py || return 2
  if [ -n "$diff" ]; then printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" route "$(repo_root "$spec")" "$diff"
  else printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" route "$(repo_root "$spec")"; fi
}

# S2 · delta ∥ fresh eyes. Each response is a file: first line "Impronta piano: <fp12>" (the "plan" value
# of `basis` at launch, written by the orchestrator), then the reviewer contract (Decision:, Severity: …).
# APPROVA only if both are on the current fingerprint and clean: no blocker/major, NOT EVEN a rejected one.
review_info() {   # <file> → "<impronta|-> <decisione|-> <n. blocker/major> <parziale 0|1>"
  local t fp d nb p=0
  t=$(tr -d '\r' < "$1")
  fp=$(printf '%s\n' "$t" | sed -n 's/^Impronta piano:[[:space:]]*\([0-9a-f]\{12\}\).*/\1/p' | head -1)
  d=$(printf '%s\n' "$t" | sed -n 's/^Decision:[[:space:]]*\([A-Z_]*\).*/\1/p' | head -1)
  nb=$(printf '%s\n' "$t" | grep -cE '^[[:space:]]*([0-9]+\.[[:space:]]*)?Severity:[[:space:]]*(blocker|major)' || true)
  # partial only if the "Blocked on:" line gives a reason: "none" / "nessuno" is not a block
  printf '%s\n' "$t" | grep -E 'Blocked on:' | grep -qviE 'Blocked on:[[:space:]]*(none|nessuno)[[:space:].]*$' && p=1
  echo "${fp:--} ${d:--} ${nb:-0} $p"
}
cmd_s2() {
  local spec="" fd="" fg="" nr=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --delta) [ $# -ge 2 ] || die_usage; fd="$2"; shift 2 ;;
      --gate) [ $# -ge 2 ] || die_usage; fg="$2"; shift 2 ;;
      --respinti) [ $# -ge 2 ] || die_usage; nr="$2"; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] && [ -f "$fd" ] && [ -f "$fg" ] || die_usage
  case "$nr" in ''|*[!0-9]*) die_usage ;; esac
  local ann cur; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "$(msg plan-check.no_plan)"; return 1; }
  cur=$(basis_of "$ann" | sed -n 's/.*plan \([0-9a-f]*\).*/\1/p')
  local dfp dd dnb dp gfp gd gnb gp
  read -r dfp dd dnb dp <<< "$(review_info "$fd")"
  read -r gfp gd gnb gp <<< "$(review_info "$fg")"
  local tot=$((dnb + gnb))
  [ "$nr" -le "$tot" ] || { echo "$(msg plan-check.s2_rejected_over nr="$nr" tot="$tot")" >&2; return 2; }
  case "$dd $gd" in *STOP_HUMAN*) echo "S2: STOP — $(msg plan-check.s2_stop dd="$dd" gd="$gd")"; return 0 ;; esac
  if [ "$dfp" != "$cur" ] || [ "$gfp" != "$cur" ]; then
    echo "S2: IMPRONTA DIVERSA — $(msg plan-check.s2_fp dfp="$dfp" gfp="$gfp" cur="$cur")"; return 0
  fi
  if [ "$dp" = 1 ] || [ "$gp" = 1 ]; then echo "S2: RILANCIA — $(msg plan-check.s2_partial)"; return 0; fi
  if [ $((tot - nr)) -gt 0 ]; then echo "S2: CORREGGI — $(msg plan-check.s2_fix n="$((tot - nr))" dnb="$dnb" gnb="$gnb" nr="$nr")"; return 0; fi
  [ "$nr" -gt 0 ] && { echo "S2: RILANCIA — $(msg plan-check.s2_rejected nr="$nr")"; return 0; }  # REGOLA-RESPINTI
  if { [ "$dnb" -eq 0 ] && [ "$dd" != APPROVED ]; } || { [ "$gnb" -eq 0 ] && [ "$gd" != APPROVED ]; }; then
    echo "S2: RILANCIA — $(msg plan-check.s2_not_approved dd="$dd" gd="$gd")"; return 0
  fi
  echo "S2: APPROVA — $(msg plan-check.s2_ok cur="$cur")"
  return 0
}

# ─────────────────────────────────────────────────────────────────────────── size of the cycle (1.7.0)
# taglia: the facts and the size (header of this file). Always exit 0 with a last line "Taglia: …": what cannot be
# measured (no plan, no Python) is piena, said in the line.
cmd_taglia() {
  local spec="" diff="" ovr="" touched=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --diff) [ $# -ge 2 ] || die_usage; diff="$2"; shift 2 ;;
      --touched) [ $# -ge 2 ] || die_usage; touched="$2"; shift 2 ;;
      --override) [ $# -ge 2 ] || die_usage; case $2 in full|light) ovr="$2" ;; *) die_usage ;; esac; shift 2 ;;
      -*) die_usage ;;
      *) [ -z "$spec" ] || die_usage; spec="$1"; shift ;;
    esac
  done
  [ -n "$spec" ] && [ -f "$spec" ] || die_usage
  local ann; ann=$(annotate "$spec")
  has_plan_section "$ann" || { echo "Taglia: piena — $(msg plan-check-170.no_plan)"; return 0; }
  need_py 2>/dev/null || { echo "Taglia: piena — $(msg plan-check-170.no_python)"; return 0; }
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" taglia "$(repo_root "$spec")" "${diff:--}" "${ovr:--}" "${touched:--}"
}
# e1 <reply>: the ONE round of spec-plan-reviewer-light of the small size (D3-A, D4). Counted on the reply as it is,
# rejected findings included: the plan author cannot stay small by rejecting.
E1_MAJOR=2
cmd_e1() {
  [ $# -eq 1 ] && [ -f "$1" ] || die_usage
  local t d nb nm p=0
  t=$(tr -d '\r' < "$1")
  d=$(printf '%s\n' "$t" | sed -n 's/^[[:space:]*]*Decision:[[:space:]*]*\([A-Z_]*\).*/\1/p' | head -1)
  # anywhere on the line, any markdown around it (1.7.0 review: «1. **Severity:** major», «- Severity: major»,
  # «### 1. Severity: major»)
  nb=$(printf '%s\n' "$t" | grep -ciE 'Severity[*]*:[*[:space:]]*blocker' || true)  # SEVERITA-OVUNQUE
  nm=$(printf '%s\n' "$t" | grep -ciE 'Severity[*]*:[*[:space:]]*major' || true)
  printf '%s\n' "$t" | grep -E 'Blocked on:' | grep -qviE 'Blocked on:[[:space:]]*(none|nessuno)[[:space:].]*$' && p=1
  case $d in STOP_HUMAN*) echo "E1: STOP — $(msg plan-check-170.e1_stop)"; return 0 ;; esac
  if [ -z "$d" ]; then echo "E1: piena — $(msg plan-check-170.e1_no_decision)"; return 0; fi
  if [ "$p" = 1 ]; then echo "E1: piena — $(msg plan-check-170.e1_partial)"; return 0; fi
  if [ "${nb:-0}" -gt 0 ] || [ "${nm:-0}" -gt "$E1_MAJOR" ]; then  # SOGLIA-E1
    echo "E1: piena — $(msg plan-check-170.e1_over nb="${nb:-0}" nm="${nm:-0}")"; return 0
  fi
  # NEEDS_CHANGES with no blocker or major counted: the reply and the count disagree → fail-closed
  if [ "$d" = NEEDS_CHANGES ] && [ "${nb:-0}" -eq 0 ] && [ "${nm:-0}" -eq 0 ]; then  # E1-INCOERENTE
    echo "E1: piena — $(msg plan-check-170.e1_inconsistent)"; return 0
  fi
  echo "E1: piccola — $(msg plan-check-170.e1_ok nb="${nb:-0}" nm="${nm:-0}")"
}

# ─────────────────────────────────────────────────────────────────────────── skeleton, split (harness-pt12)
cmd_skeleton() {
  [ $# -eq 1 ] && [ -f "$1" ] || die_usage
  local ann; ann=$(annotate "$1")
  has_plan_section "$ann" || { echo "VIOLAZIONE: $(msg plan-check.no_plan)"; return 1; }
  need_py || return 2
  printf '%s\n' "$ann" | "$FIC_PY" "$TMPD/plan_check_f2.py" skeleton "$(repo_root "$1")"
}

cmd_split() {
  [ $# -ge 1 ] && [ -f "$1" ] || die_usage
  local madre=$1 d rc=0 id who n f lit; shift
  local kids=("$@")
  d=$(dirname "$madre")
  if [ ${#kids[@]} -eq 0 ]; then
    while IFS= read -r n; do [ -n "$n" ] && kids+=("$d/$n.md"); done < <(figlie_of "$madre")
  fi
  sviol() { echo "VIOLAZIONE: $*"; rc=1; }
  # both forms of the children line (1.3.0): the first one is read, but the mother is ambiguous
  if [ -n "$(head_val "$madre" "Figlie:")" ] && [ -n "$(head_val "$madre" "Children:")" ]; then
    sviol "$(msg plan-check.split_both)"
  fi
  [ ${#kids[@]} -ge 2 ] || { sviol "$(msg plan-check.split_few)"; return 1; }
  for f in "${kids[@]}"; do [ -f "$f" ] || { sviol "$(msg plan-check.split_kid_missing f="$f")"; return 1; }; done
  n=$(for f in "${kids[@]}"; do basename "$f" .md; done | LC_ALL=C sort | uniq -d | tr '\n' ' ' | sed 's/ $//')
  [ -z "$n" ] || { sviol "$(msg plan-check.split_kid_dup n="$n")"; return 1; }
  req_ids "$madre" > "$TMPD/split.madre"
  if [ ! -s "$TMPD/split.madre" ]; then
    sviol "$(msg plan-check.split_no_ids)"; return 1
  fi
  : > "$TMPD/split.figlie"
  for f in "${kids[@]}"; do
    req_ids "$f" | awk -v k="$(basename "$f" .md)" '{ print $0 "\t" k }' >> "$TMPD/split.figlie"
  done
  # CONTROLLO-PARTIZIONE: every ID of the parent in one and only one child (lost or duplicated = STOP)
  while IFS= read -r id; do
    who=$(awk -F'\t' -v i="$id" '$1 == i { print $2 }' "$TMPD/split.figlie" | LC_ALL=C sort -u)
    n=$(printf '%s' "$who" | grep -c . || true)
    if [ "$n" -eq 0 ]; then sviol "$(msg plan-check.split_lost id="$id")"
    elif [ "$n" -gt 1 ]; then sviol "$(msg plan-check.split_twice id="$id" n="$n" who="$(printf '%s' "$who" | tr '\n' ' ' | sed 's/ $//')")"; fi
  done < "$TMPD/split.madre"
  # the children add no requirements: each of their IDs belongs to the parent
  while IFS=$'\t' read -r id who; do
    grep -qxF -- "$id" "$TMPD/split.madre" || sviol "$(msg plan-check.split_foreign who="$who" id="$id")"
  done < "$TMPD/split.figlie"
  for f in "${kids[@]}"; do
    for lit in "Dipende da:" "Interfaccia per:"; do
      [ -n "$(head_val "$f" "$lit" "$([ "$lit" = "Dipende da:" ] && echo "Depends on:" || echo "Interface for:")")" ] || sviol "$(msg plan-check.split_no_line spec="$(basename "$f" .md)" lit="$lit")"
    done
  done
  [ $rc -eq 0 ] && echo "split: OK — $(msg plan-check.split_ok n="$(grep -c . "$TMPD/split.madre")" k="${#kids[@]}")"
  return $rc
}

PC_HERE=$(cd "$(dirname "$0")" && pwd)
. "$PC_HERE/lib/maat-paths.sh" || exit 4   # MAAT_SCRIPTS (plugin)
# Messages (1.4.0): the catalog next to this script; the language is resolved once and exported (PY2 and the
# children read the same one). The stdout of basis and contract does not go through it: it enters State.
. "$PC_HERE/lib/maat-msg.sh"; maat_msg_carica
maat_lingua -v MAAT_LINGUA; export MAAT_LINGUA
# relative MAAT_CONFIG (to the working directory, even with spaces) made absolute HERE, in bash, like run-phase.sh: the
# gen cmd/cp lines run after a cd or inside WSL, and os.path.abspath of Windows Python on a /c/… would give C:\c\….
# C:/… form where cygpath exists (maat_cygm), otherwise that of `pwd`.
if [ -n "${MAAT_CONFIG:-}" ]; then
  case $MAAT_CONFIG in
    /*|[A-Za-z]:[/\\]*) ;;
    *) # Windows form even without cygpath (pwd -W); folder not reachable -> relative to the current folder
       if _d=$(cd "$(dirname "$MAAT_CONFIG")" 2>/dev/null && { pwd -W 2>/dev/null || pwd; }); then
         MAAT_CONFIG=$_d/$(basename "$MAAT_CONFIG")
       else MAAT_CONFIG=$PWD/$MAAT_CONFIG; fi; unset _d ;;
  esac
  MAAT_CONFIG=$(maat_cygm "$MAAT_CONFIG" 2>/dev/null || printf '%s' "$MAAT_CONFIG"); export MAAT_CONFIG
fi
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

[ $# -ge 1 ] || die_usage
sub="$1"; shift
case "$sub" in
  delta) cmd_delta "$@" ;;
  lint) cmd_lint "$@" ;;
  contract) cmd_contract "$@" ;;
  basis) cmd_basis "$@" ;;
  lint2) cmd_lint2 "$@" ;;
  gen) cmd_gen "$@" ;;
  route) cmd_route "$@" ;;
  s2) cmd_s2 "$@" ;;
  skeleton) cmd_skeleton "$@" ;;
  split) cmd_split "$@" ;;
  closed) cmd_closed "$@" ;;
  dev) cmd_dev "$@" ;;
  taglia) cmd_taglia "$@" ;;
  e1) cmd_e1 "$@" ;;
  accept|tests|stubs|rossi|l2|additivo|attesi|toccati) cmd_f2x "$sub" "$@" ;;
  deviazione) cmd_deviazione "$@" ;;
  diff-test) cmd_diff_test "$@" ;;
  giudizio) cmd_giudizio "$@" ;;
  esiti) cmd_esiti "$@" ;;
  corretto) cmd_corretto "$@" ;;
  rilievi-test) cmd_rilievi_test "$@" ;;
  *) die_usage ;;
esac
exit $?

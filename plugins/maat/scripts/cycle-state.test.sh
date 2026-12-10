#!/usr/bin/env bash
# cycle-state.test.sh — the resume table, row by row, in a throwaway git repo.
#   bash plugins/maat/scripts/cycle-state.test.sh
#   CS=/path/variant.sh bash .../cycle-state.test.sh   # counterproof on a mutation (1.6.0: cycle-state.sh is a
#     wrapper of driver.py next, the only engine: a mutation of the table is made in driver.py, FIC_DRIVER_PY)
set -uo pipefail
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
set -f
HERE=$(cd "$(dirname "$0")" && pwd)
CS=${CS:-$HERE/cycle-state.sh}
PC="$HERE/plan-check.sh"
RS="$HERE/review-surface.sh"
# the script looks for plan-check and review-surface next to itself: a variant must go into a copy of the tree
pass=0 fail=0
W=$(mktemp -d) || exit 2
O=$(mktemp -d) || exit 2
trap 'rm -rf "$W" "$O"' EXIT
cd "$W" || exit 2
git init -q .; git config user.email t@t; git config user.name t; git config core.autocrlf false
mkdir -p src .claude/.ai-workflow
printf 'spec-*\n' > .claude/.ai-workflow/.gitignore
printf 'uno\n' > src/a.py; printf 'altro\n' > src/b.py
git add -A; git commit -qm init
SP=.claude/.ai-workflow/spec-x.md
RUN=.claude/.ai-workflow/spec-x.run

expect() { # $1 description, $2 expected regex on the Next line
  local out; out=$(bash "$CS" "$SP" 2>&1)
  if printf '%s\n' "$out" | grep -q "^Next: " && printf '%s\n' "$out" | sed -n "s/^Next: //p" | grep -Eq -- "$2"; then pass=$((pass + 1))
  else fail=$((fail + 1)); echo "FAIL [$1] atteso /$2/"; printf '%s\n' "$out" | sed 's/^/    /'; fi
  en_twin "$1" "$out"
}
# 1.4.0, block B (b): every case above is also run in English (MAAT_LINGUA=en): the same first word of Next and the
# same State. The English Next lines are collected and checked at the end (en_check): no Italian outside the frozen
# tokens and the data they share with the Italian line (paths, labels, the text of the fixtures). CS_EN=0 skips it.
# A run dir with harness.fp is skipped: the language is part of the harness fingerprint, en stops there by design.
en_twin() { # $1 description, $2 output of the Italian call
  [ "${CS_EN:-1}" = 1 ] || return 0
  [ -f "${SP%.md}.run/harness.fp" ] && return 0
  local en a b
  en=$(MAAT_LINGUA=en bash "$CS" "$SP" 2>&1)
  a=$(printf '%s\n' "$2" | sed -n 's/^Next: //p'); b=$(printf '%s\n' "$en" | sed -n 's/^Next: //p')
  if [ -n "$b" ] && [ "${a%% *}" = "${b%% *}" ] &&
     [ "$(printf '%s\n' "$2" | sed -n 's/^State: //p')" = "$(printf '%s\n' "$en" | sed -n 's/^State: //p')" ]; then pass=$((pass + 1))
  else fail=$((fail + 1)); echo "FAIL [en: $1] in inglese la prima parola di Next o State cambiano"; printf 'it: %s\nen: %s\n' "$a" "$b" | sed 's/^/    /'; fi
  printf '%s\t%s\t%s\n' "$1" "$a" "$b" >> "$O/en-next"
}
state() { bash "$CS" "$SP" | sed -n 's/^State: //p'; }

above() { printf '%s\n' "# X" "## Contesto" "Contesto." "## Requisiti funzionali" "1. Fare A."; }
plan() { # $1 Plan status
  printf '%s\n' "## Piano di implementazione" "Plan status: $1" "Test level: std" "Superfici a rischio: nessuna" \
    "### Passi" "1. Modificare \`src/a.py\`." "### Changelog revisione piano" "- giro 1: ok"
}
. "$HERE/lib/fixture-cicli.sh"   # with_basis, review, esito, esito_inline, rjson (1.5.0: shared with tools/esempi-equiv)
reset() { rm -rf "$RUN"; git checkout -q -- src; git clean -qfd src; }

# --- plan ---
above > "$SP"; expect "nessun piano" "^PLAN"
{ above; plan DRAFT; } > "$SP"; expect "DRAFT senza review" "^PLAN"
{ above; plan "NEEDS HUMAN DECISION"; } > "$SP"; expect "NHD senza review" "^STOP — decisione aperta"
{ above; plan "PENDING"; } > "$SP"; expect "Plan status non standard" "^STOP — Plan status non riconosciuto"
{ above; plan APPROVED; } > "$SP"; expect "APPROVED legacy, nessuna review" "^IMPLEMENT"
with_basis; expect "APPROVED con basis FRESH" "^IMPLEMENT"
sed -i 's/^Contesto\.$/Contesto cambiato./' "$SP"; expect "spec cambiata dopo l'approvazione" "^STOP — spec o piano cambiati.*STALE \(spec\)"
{ above; plan APPROVED; } > "$SP"; with_basis; sed -i 's/Modificare `src\/a.py`/Modificare `src\/c.py`/' "$SP"
expect "piano cambiato a mano dopo l'approvazione" "^STOP — .*STALE \(plan\)"
{ above; plan APPROVED; } > "$SP"; with_basis; sed -i 's/^- giro 1: ok/&\nMetrica ciclo: giri=1 · esito=approvato/' "$SP"
expect "solo il changelog cambiato" "^IMPLEMENT"

# --- implement → review (run dir) ---
{ above; plan APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"; expect "implement OK, stato invariato" "^REVIEW — implementazione finita"
esito 02-implement "ESITO FASE implement: STOP — migrazione" "$(state)"; expect "implement STOP" "^IMPLEMENT"
esito 02-implement "ESITO FASE implement: OK — fatto" "000000000000"; expect "implement OK ma spec cambiata da allora" "^IMPLEMENT"
rm -f "$RUN/log/02-implement.esito"; expect "implement uccisa (nessun .esito)" "^IMPLEMENT"
reset

# --- structured outcome (harness-pt08): result.json, rules in code ---
{ above; plan APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"
expect "run dir vecchia senza result.json: stesso Next di prima" "^REVIEW — implementazione finita \(02-implement\)"
rjson 02-implement implement OK '[]' nessuno; expect "result.json OK senza deviazioni → REVIEW" "^REVIEW — implementazione finita"
rjson 02-implement implement OK '["passo 8 adattato"]' nessuno
expect "deviazioni non vuote con esito OK → STOP" "^STOP — 02-implement: deviazioni dichiarate \(1\): passo 8 adattato"
rjson 02-implement implement OK '["difensiva: a.py:3 — ramo per un caso escluso dal CHECK", "difensiva: helper interno"]' nessuno
expect "solo deviazioni «difensiva: » → nessuno STOP, REVIEW" "^REVIEW — implementazione finita"
rjson 02-implement implement OK '["difensiva: a.py:3 — ramo", "passo 8 adattato"]' nessuno
expect "una difensiva e una no → STOP, tutte elencate" "^STOP — 02-implement: deviazioni dichiarate \(2\): difensiva: a.py:3 — ramo; passo 8 adattato"
rjson 02-implement implement STOP '["difensiva: a.py:3 — ramo"]' nessuno
expect "solo difensive ma esito STOP → STOP per l'esito" "^STOP — 02-implement: esito STOP"
rjson 02-implement implement STOP '[]' "migrazione da applicare — m.sql"
expect "bloccato_su diverso da nessuno → STOP" "^STOP — 02-implement: bloccato su: migrazione da applicare"
rjson 02-implement implement STOP '[]' nessuno; expect "esito STOP → STOP" "^STOP — 02-implement: esito STOP"
esito 02-implement "ESITO FASE implement: STOP — riga" "$(state)"; rjson 02-implement implement OK '[]' nessuno
expect "riga ESITO STOP con result.json OK: vale il piu conservativo" "^IMPLEMENT"
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"; printf '{rotto' > "$RUN/log/02-implement.result.json"
expect "result.json illeggibile → STOP" "^STOP — 02-implement: result.json illeggibile"
rjson 02-implement implement OK '["x"]' nessuno; esito 02-implement "ESITO FASE implement: OK — fatto" "000000000000"
expect "result.json STOP ma spec cambiata da allora → IMPLEMENT (non uno STOP perpetuo)" "^IMPLEMENT"
esito 02-implement "ESITO FASE implement: STOP — JSON: deviazioni dichiarate (1): x" "$(state)"   # as run-phase writes it
expect "deviazioni con stato invariato → STOP" "^STOP — 02-implement: deviazioni"
mv "$RUN/log/02-implement.result.json" "$RUN/log/02-implement.result.json.visto"
expect "recupero: result.json rinominato → decide la riga ESITO (STOP: si rilancia)" "^IMPLEMENT"
reset

# --- measured attribution (R-b) ---
{ above; plan APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"; rm -f "$RUN/log/02-implement.post-tree"
expect "implement OK senza .post-tree → STOP" "^STOP — attribuzione non misurata \(02-implement senza .post-tree\)"
rm -f "$RUN/log/02-implement.pre-tree"; expect "implement OK senza pre ne' post-tree → STOP" "^STOP — attribuzione non misurata"
reset; { above; plan APPROVED; } > "$SP"; with_basis
mkdir -p "$RUN/log"; : > "$RUN/log/02-implement.jsonl"; echo x > "$RUN/log/02-implement.pre-tree"   # killed phase
: > "$RUN/log/04-implement.jsonl"; echo 4 > "$RUN/log/04-implement.exit"                          # relaunch: lock occupato
expect "pre-tree aperto + rilancio bloccato dal lock: nessuno STOP spurio" "^IMPLEMENT"
esito 05-implement "ESITO FASE implement: OK — fatto" "$(state)"
expect "fase OK ma un .pre-tree di un label minore e' rimasto aperto → STOP" "^STOP — attribuzione non misurata \(02-implement con .pre-tree ancora aperto\)"
echo z > "$RUN/log/02-implement.post-tree"; expect "controprova: chiuso il .pre-tree → REVIEW" "^REVIEW — implementazione finita \(05-implement\)"
reset

# --- --inline: only .esito, no .jsonl ---
{ above; plan APPROVED; } > "$SP"; with_basis
esito_inline 02-implement "ESITO FASE implement: OK — inline" "$(state)"; expect "implement inline OK → REVIEW" "^REVIEW — implementazione finita \(02-implement\)"
esito_inline 02-implement "ESITO FASE implement: STOP — deviazione" "$(state)"; expect "implement inline con STOP → IMPLEMENT (l'orchestratore si ferma sulla riga STOP)" "^IMPLEMENT"
reset
{ above; plan APPROVED; review NEEDS_CHANGES PLANNED; } > "$SP"
esito 03-review "ESITO FASE review: OK" "x"; esito_inline 04-fix "ESITO FASE fix: OK — inline" "$(state)"
expect "fix inline OK → REVIEW" "^REVIEW — correzione finita \(04-fix\)"
rm -f "$RUN/log/04-fix.post-tree"; expect "fix inline senza misura → STOP" "^STOP — attribuzione non misurata"
reset

# --- 1.3.0: the English formats are read, the Italian ones still are (constraint 5: an old run dir resumes as before) ---
{ above; plan APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"
expect "vincolo 5: run dir vecchio, .esito «ESITO FASE implement: OK» → lo stesso Next di 1.2.1 (REVIEW)" "^REVIEW — implementazione finita \(02-implement\)"
esito 02-implement "PHASE RESULT implement: OK — done" "$(state)"
expect "riga inglese «PHASE RESULT implement: OK» → REVIEW" "^REVIEW — implementazione finita \(02-implement\)"
esito 02-implement "PHASE RESULT implement: STOP — migrazione" "$(state)"; expect "riga inglese STOP → IMPLEMENT" "^IMPLEMENT"
esito 02-implement "PHASE RESULT fix: OK — done" "$(state)"; expect "  controprova: la riga di un'altra fase non vale" "^IMPLEMENT"
esito 02-implement "PHASE RESULT implement: OK — done" "$(state)"
rjson 02-implement implement OK '["defensive: a.py:3 — branch for a case the CHECK excludes", "difensiva: helper interno"]' none
expect "deviazioni «defensive: » (e «difensiva: ») con bloccato_su «none» → REVIEW" "^REVIEW — implementazione finita"
rjson 02-implement implement OK '["defensive:branch"]' none
expect "  prefisso inglese storpiato («defensive:» senza spazio) → STOP" "^STOP — 02-implement: deviazioni dichiarate \(1\)"
rjson 02-implement implement STOP '[]' "migration to apply — m.sql"
expect "  bloccato_su diverso da «none» → STOP" "^STOP — 02-implement: bloccato su: migration to apply"
reset
# review section with the English heading; both headings → STOP (decided by driver.py, the only engine since 1.6.0)
{ above; plan APPROVED; review NEEDS_CHANGES PLANNED | sed 's/^## Review implementazione$/## Implementation review/'; } > "$SP"
expect "«## Implementation review» letta come sezione di review" "^FIX"
{ above; plan APPROVED; review NEEDS_CHANGES PLANNED; printf '%s\n' "## Implementation review" "Review status: APPROVED"; } > "$SP"
expect "«## Review implementazione» e «## Implementation review» insieme → STOP" "^STOP — la spec ha sia '## Review implementazione' sia '## Implementation review': la stessa sezione in due lingue"
{ above; plan APPROVED; review NEEDS_CHANGES PLANNED; printf '%s\n' '```text' "## Implementation review" '```'; } > "$SP"
expect "  controprova: la seconda intestazione dentro un recinto non conta → FIX" "^FIX"
{ above; plan APPROVED | sed 's/^## Piano di implementazione$/## Implementation plan/; s/^### Changelog revisione piano$/### Plan review changelog/'
  review APPROVED IMPLEMENTED | sed 's/^## Review implementazione$/## Implementation review/'; } > "$SP"
expect "spec con piano e review in inglese → DONE (legacy, senza snapshot)" "^DONE — sezione senza snapshot"
reset

# --- review ---
{ review APPROVED IMPLEMENTED; } > "$SP"; expect "review senza piano" "^STOP — sezione di review senza piano"
{ above; plan DRAFT; review APPROVED IMPLEMENTED; } > "$SP"; expect "piano riaperto dopo la review" "^STOP — piano riaperto"
{ above; plan APPROVED; printf '%s\n' "## Review implementazione" "Qualcosa di legacy."; } > "$SP"; expect "review legacy senza stati" "^REVIEW — sezione di review legacy"
{ above; plan APPROVED; review "NEEDS HUMAN DECISION" PLANNED; } > "$SP"; expect "Review NHD" "^STOP — Review status: NEEDS HUMAN DECISION"
{ above; plan APPROVED; review NEEDS_CHANGES PLANNED; } > "$SP"; expect "NEEDS_CHANGES" "^FIX"
esito 9-review "ESITO FASE review: OK" "x"; esito 10-fix "ESITO FASE fix: OK — risolto" "$(state)"
expect "fix OK (ordinamento numerico: 10 dopo 9)" "^REVIEW — correzione finita \(10-fix\)"
: > "$RUN/log/11-review.jsonl"; expect "review lanciata e mai partita dopo il fix (lock, crash): resta REVIEW" "^REVIEW — correzione finita \(10-fix\)"
sed -i 's/^Review rounds: 1\/3/Review rounds: 2\/3/' "$SP"; expect "una review ha scritto dopo il fix (stato cambiato)" "^FIX"
# fix budget computed (harness-pt08)
sed -i 's/^Review rounds: 2\/3/Review rounds: 3\/3/' "$SP"; expect "budget esaurito: 3/3 → STOP" "^STOP — budget dei fix esaurito \(Review rounds 3/3"
sed -i 's/^Review rounds: 3\/3 · post-approval NEEDS_CHANGES: 0\/1/Review rounds: 1\/3 · post-approval NEEDS_CHANGES: 1\/1/' "$SP"
expect "budget esaurito: post-approval 1/1 → STOP" "^STOP — budget dei fix esaurito .*post-approval NEEDS_CHANGES 1/1"
sed -i '/^Review rounds:/d' "$SP"; expect "riga Review rounds assente → STOP" "^STOP — budget dei fix non calcolabile"
reset
{ above; plan APPROVED; review NEEDS_CHANGES PLANNED; } > "$SP"
esito 03-review "ESITO FASE review: OK" "x"; esito 04-fix "ESITO FASE fix: OK — ok" "$(state)"; rjson 04-fix fix OK '["finding F2 chiuso diversamente"]' nessuno
expect "fix con deviazioni dichiarate → STOP, non REVIEW" "^STOP — 04-fix: deviazioni dichiarate"
reset
{ above; plan APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"; : > "$RUN/log/03-review.jsonl"
expect "implement OK, review mai partita: resta REVIEW (non IMPLEMENT)" "^REVIEW — implementazione finita"
reset
{ above; plan APPROVED; review APPROVED NEEDS_VERIFICATION; } > "$SP"; expect "NEEDS_VERIFICATION" "^REVIEW — NEEDS_VERIFICATION"
{ above; plan APPROVED; review APPROVED PLANNED; } > "$SP"; expect "combinazione impossibile" "^STOP — combinazione non riconosciuta"
{ above; plan APPROVED; review APPROVED IMPLEMENTED; } > "$SP"; expect "IMPLEMENTED senza snapshot (legacy)" "^DONE — sezione senza snapshot"

# --- IMPLEMENTED: freshness of the code ---
printf 'due\n' > src/a.py
snap=$(bash "$RS" snapshot); B=$(printf '%s\n' "$snap" | sed -n 's/^Base: //p'); T=$(printf '%s\n' "$snap" | sed -n 's/^Tree: //p')
printf 'src/a.py\n' > "$O/scope"; FP=$(bash "$RS" fingerprint --tree "$T" --paths-file "$O/scope" | sed -n 's/^Fingerprint: //p')
SNAPL="Reviewed snapshot: base ${B:0:12} · tree ${T:0:12} · fingerprint $FP · 1 paths"
{ above; plan APPROVED; } > "$SP"; with_basis; C=$(bash "$PC" basis "$SP" | sed -n 's/^Basis: //p')
review APPROVED IMPLEMENTED "$SNAPL" "Reviewed contract: $C" >> "$SP"
expect "IMPLEMENTED + codice FRESH" "^DONE — codice uguale"
printf 'tre\n' > src/a.py; expect "IMPLEMENTED + file in scope cambiato" "^REVIEW — codice cambiato.*STALE"
printf 'due\n' > src/a.py; printf 'x\n' > src/b.py; expect "file escluso cambiato: resta DONE" "^DONE"
o=$(bash "$CS" "$SP"); printf '%s\n' "$o" | grep -q "EXCLUDED-CHANGED" && pass=$((pass + 1)) || { fail=$((fail + 1)); echo "FAIL [EXCLUDED-CHANGED stampato]"; }
# In rings k>1 the reviewer also writes the reason after « — » in Excluded: (workers/review.md). The annotated
# path counts as the bare path: the excluded file that changed stays EXCLUDED-CHANGED and the code FRESH, never NEW-SURFACE
# (before: STALE forever, and the driver stopped on the anti-loop with the review APPROVED)
sed -i 's|^src/b\.py$|src/b.py — stessa catena, anello precedente (spec-m-1-a)|' "$SP"
expect "Excluded annotato «path — stessa catena, anello precedente (…)», file escluso cambiato → DONE, non STALE" "^DONE"
o=$(bash "$CS" "$SP"); printf '%s\n' "$o" | grep -q "^Code: FRESH" && ! printf '%s\n' "$o" | grep -q "NEW-SURFACE" && pass=$((pass + 1)) ||
  { fail=$((fail + 1)); echo "FAIL [  Excluded annotato: Code FRESH, nessun NEW-SURFACE]"; printf '%s\n' "$o" | sed 's/^/    /'; }
sed -i 's|^src/b\.py — stessa catena, anello precedente (spec-m-1-a)$|src/b.py|' "$SP"
git checkout -q -- src/b.py
sed -i 's/^Reviewed contract: .*/Reviewed contract: spec 000000000000 · plan 000000000000/' "$SP"
expect "contratto diverso dalla basis" "^REVIEW — spec o piano cambiati dopo la review"
sed -i 's/^Reviewed contract: .*/Reviewed contract: '"$C"'/' "$SP"; expect "controprova: contratto uguale" "^DONE"
# 13f (harness-pt08): in the new regime DONE only with a Finalize: IMPLEMENTED line on the current snapshot, not
# older than the review. SFP = fingerprint of the Reviewed snapshot as finalize.sh writes it (sha256 of the value, 12 digits).
SFP=$(printf '%s' "${SNAPL#Reviewed snapshot: }" | sha256sum | cut -c1-12)
mkdir -p "$RUN/evidence"
expect "nuovo regime (evidence/) senza Finalize → REVIEW, mai DONE" "^REVIEW — IMPLEMENTED non firmato da finalize.sh \(nessuna riga Finalize:\)"
sed -i "s/^Feature status: IMPLEMENTED\$/&\nFinalize: IMPLEMENTED — snapshot $SFP — firmato · $(date -u +%Y-%m-%dT%H:%M:%SZ)/" "$SP"
expect "  con Finalize: IMPLEMENTED sullo snapshot attuale → DONE" "^DONE — codice uguale"
# 1.4.0: the Finalize: line written in English (finalize.sh with "lingua": "en": the detail follows the language)
cp "$SP" "$O/spec-it"
sed -i "s/^Finalize: IMPLEMENTED — snapshot $SFP — firmato · /Finalize: IMPLEMENTED — snapshot $SFP — signed · /" "$SP"
expect "  1.4.0: la riga Finalize: scritta in inglese («signed») → lo stesso DONE" "^DONE — codice uguale"
cp "$O/spec-it" "$SP"
# manual / --inline review: new Reviewed snapshot, no new .jsonl, the old Finalize survives
cp "$SP" "$O/spec-prima"
# (base, tree and fingerprint stay the FRESH ones, otherwise row 13 would give REVIEW for the code and 13f would
# never be reached: only the rest of the value changes, like another review on the same tree)
sed -i 's/^Reviewed snapshot: .* · 1 paths$/& (review inline)/' "$SP"
expect "vecchia Finalize: IMPLEMENTED + Reviewed snapshot cambiato, nessun .jsonl → REVIEW, non DONE" "^REVIEW — Finalize: firmata su un altro snapshot \(snapshot $SFP\)"
cp "$O/spec-prima" "$SP"
sed -i "s/^Finalize: IMPLEMENTED — snapshot $SFP/Finalize: IMPLEMENTED/" "$SP"
expect "  Finalize senza impronta dello snapshot → REVIEW" "^REVIEW — riga Finalize: senza l'impronta dello snapshot"
cp "$O/spec-prima" "$SP"
mkdir -p "$RUN/log"; : > "$RUN/log/07-review.jsonl"; touch -d '2000-01-01' "$RUN/log/07-review.jsonl"
expect "  Finalize piu recente dell'ultima review → DONE" "^DONE"
sed -i "s/^Finalize: .*/Finalize: IMPLEMENTED — snapshot $SFP — vecchio · 2001-01-01T00:00:00Z/" "$SP"; touch "$RUN/log/07-review.jsonl"
expect "  Finalize piu vecchia dell'ultima review (finalize non ripartito) → REVIEW" "^REVIEW — Finalize: piu' vecchia dell'ultima review lanciata \(07-review\)"
sed -i 's/^Finalize: .*/Finalize: NEEDS_VERIFICATION — tests-fe: FAIL · 2001-01-01T00:00:00Z/' "$SP"
expect "  Finalize non IMPLEMENTED → REVIEW" "^REVIEW — IMPLEMENTED non firmato da finalize.sh \(Finalize: NEEDS_VERIFICATION"
rm -rf "$RUN/evidence"; expect "  senza evidence/ ne' result.json (vecchio regime) → DONE come prima" "^DONE"
echo '{}' > "$RUN/log/02-implement.result.json"; expect "nuovo regime anche da un *.result.json → REVIEW" "^REVIEW — IMPLEMENTED non firmato"
mv "$RUN/log/02-implement.result.json" "$RUN/log/02-implement.result.json.visto"
expect "nuovo regime anche da un *.result.json.visto (dopo il recupero) → REVIEW" "^REVIEW — IMPLEMENTED non firmato"
sed -i '/^Finalize:/d' "$SP"; rm -rf "$RUN"; expect "run dir vecchia, nessuna Finalize → DONE come prima" "^DONE"
# X1: a file touched by the feature (touched.txt) among the excluded ones → STOP, even if everything else would give DONE
mkdir -p "$RUN"; printf 'src/a.py\nsrc/b.py\n' > "$RUN/touched.txt"
expect "file toccato fra gli esclusi → STOP" "^STOP — la review ha escluso un file toccato dalla feature: src/b.py"
printf 'src/a.py\n' > "$RUN/touched.txt"; expect "controprova: touched solo in Scope → DONE" "^DONE"
printf 'src/b.pyc\n' > "$RUN/touched.txt"; expect "controprova: match esatto, non per prefisso" "^DONE"
rm -rf "$RUN"
sed -i 's/^Review status: APPROVED/Review status: NEEDS HUMAN DECISION/; s/^Reviewed contract: .*/Reviewed contract: spec 000000000000 · plan 000000000000/' "$SP"
expect "NHD vince sul contratto cambiato" "^STOP — Review status: NEEDS HUMAN DECISION"
# a state line inside a fence in the review does not count
{ above; plan APPROVED; printf '%s\n' "## Review implementazione" '```text' "Review status: APPROVED" "Feature status: IMPLEMENTED" '```'; } > "$SP"
expect "stati dentro un recinto non contano" "^REVIEW — sezione di review legacy"
reset

# --- chains (harness-pt12): mother, rings in the same working tree, L6, closing ---
CW=.claude/.ai-workflow; MA=$CW/spec-m.md; RA=$CW/spec-m-1-a.run; RB=$CW/spec-m-2-b.run; RM=$CW/spec-m.run
KA=$CW/spec-m-1-a.md; KB=$CW/spec-m-2-b.md
printf '%s\n' "# M" "Figlie: spec-m-1-a, spec-m-2-b" "## Requisiti funzionali" "1. RF1 — a" "2. RF2 — b" > "$MA"
ring() { # $1 spec, $2 Plan status, $3 file cited by the plan
  { printf '%s\n' "# Anello" "Dipende da: x" "Interfaccia per: nessuna" "## Requisiti funzionali" "1. RF1 — a"
    printf '%s\n' "## Piano di implementazione" "Plan status: $2" "Test level: std" "Superfici a rischio: nessuna" "### Passi" "1. Modificare \`$3\`."; } > "$1"
}
# 1.9.3 (S4): a closed ring has a real Reviewed snapshot (HEAD, the working tree at the closing) and the Finalize: computed
# on it, as finalize.sh writes it: `closed` and row 13 also check the code (driver.py codice). SFP: its fingerprint.
SFP=""
closed() { # $1 spec, $2 Scope, $3 Excluded, [$4 senza-finalize] — closed ring = Reviewed snapshot + fresh Finalize: IMPLEMENTED
  local sn fz
  sn="base $(git rev-parse HEAD) · tree $(bash "$RS" tree)"; SFP=$(printf '%s' "$sn" | sha256sum | cut -c1-12)
  fz="Finalize: IMPLEMENTED — snapshot $SFP — firmato · $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  [ "${4:-}" = senza-finalize ] && fz=""
  printf '%s\n' "## Review implementazione" "Review status: APPROVED" "Feature status: IMPLEMENTED" ${fz:+"$fz"} "Verification: VERIFIED" \
  "Reviewed snapshot: $sn" "Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1" "" "<details><summary>Manifest</summary>" "" "Scope:" "$2" "" "Excluded:" "$3" "" "</details>" >> "$1"; }
# counterproofs of S4 on a copy of the driver: the line with the marker of _codice becomes `pass`
s4mut() { mkdir -p "$O/s4/lib"; sed "s/^\( *\).*# $1\$/\1pass/" "$HERE/driver.py" > "$O/s4/driver.py"
  cp "$HERE/maat_paths.py" "$HERE/maat_msg.py" "$O/s4/"; cp "$HERE/lib/messages.tsv" "$O/s4/lib/"; ! cmp -s "$HERE/driver.py" "$O/s4/driver.py"; }
s4next() { FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/s4/driver.py" bash "$CS" "$1" 2>&1 | sed -n 's/^Next: //p'; }
s4closed() { FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/s4/driver.py" bash "$PC" closed "$1" >/dev/null 2>&1; }
s4cp() { # $1 description, $2 marker, $3 spec, $4 regex the mutant's Next must match (the original's test would fail)
  local o; if ! s4mut "$2"; then fail=$((fail + 1)); echo "FAIL [controprova $1: la mutazione $2 si applica]"; return; fi
  o=$(s4next "$3"); if printf '%s\n' "$o" | grep -Eq -- "$4"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [controprova $1] atteso /$4/ dal mutante"; printf '    %s\n' "$o"; fi; }
pcc() { # $1 spec, $2 description, $3 expected exit of plan-check.sh closed (0 CHIUSO, 1 APERTO)
  local o rc; o=$(bash "$PC" closed "$1" 2>&1); rc=$?
  if [ $rc -eq "$3" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [$2] closed: atteso exit $3, avuto $rc"; printf '    %s\n' "$o"; fi; }
out_has() { # $1 spec, $2 description, $3 regex on a line of the output
  local out; out=$(bash "$CS" "$1" 2>&1)   # output first: grep -q in a pipe with pipefail would give SIGPIPE
  if printf '%s\n' "$out" | grep -Eq -- "$3"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [$2] manca /$3/"; printf '%s\n' "$out" | sed 's/^/    /'; fi
}
ring "$KA" DRAFT src/a.py; printf '%s\n' "# Anello 2" "Dipende da: spec-m-1-a" "Interfaccia per: nessuna" > "$KB"
SP=$MA; expect "madre, anello 1 aperto → WAIT sull'anello" "^WAIT — catena: anello 1/2 \(spec-m-1-a\) non chiuso"
export MAAT_LINGUA=en   # 1.4.0, block B (e): the WAIT in English keeps the prefix and (spec-…), read by driver.py run
expect "  in inglese: WAIT — catena: con (spec-m-1-a)" "^WAIT — catena: ring 1/2 \(spec-m-1-a\) not closed"
export MAAT_LINGUA=it
SP=$KB; expect "anello 2 senza piano, piano di 1 in DRAFT → WAIT (L6)" "^WAIT — catena: il piano dell'anello 2 parte quando il piano dell'anello 1 \(spec-m-1-a\) e' APPROVED"
ring "$KA" APPROVED src/a.py; SP=$KA; with_basis
SP=$KB; expect "piano di 1 APPROVED → il piano di 2 parte mentre 1 implementa (L6)" "^PLAN — nessun piano"
ring "$KB" APPROVED src/b.py; with_basis
expect "anello 2 approvato, anello 1 aperto → WAIT: l'implement aspetta" "^WAIT — catena: l'implement dell'anello 2 aspetta l'anello 1"
SP=$KA; expect "anello 1: una spec normale → IMPLEMENT" "^IMPLEMENT"
# ring 1 closes: its work (src/a.py) stays in the working tree, the commit is the user's
printf 'uno-anello1\n' > src/a.py
mkdir -p "$RA/log"; printf 'src/a.py\n' > "$RA/touched.txt"; bash "$RS" tree > "$RA/log/02-implement.post-tree"
closed "$KA" src/a.py src/c.py senza-finalize
SP=$MA; expect "B1: anello 1 APPROVED+IMPLEMENTED senza Finalize → la madre resta in WAIT su di lui" "^WAIT — catena: anello 1/2 \(spec-m-1-a\) non chiuso"
SP=$KB; expect "B1: anello 1 senza Finalize → l'implement dell'anello 2 aspetta" "^WAIT — catena: l'implement dell'anello 2 aspetta l'anello 1"
sed -i "s/^Feature status: IMPLEMENTED\$/&\nFinalize: IMPLEMENTED — snapshot 000000000000 — vecchia · $(date -u +%Y-%m-%dT%H:%M:%SZ)/" "$KA"
SP=$MA; expect "B1: Finalize su un altro snapshot → la madre resta in WAIT" "^WAIT — catena: anello 1/2 \(spec-m-1-a\) non chiuso"
SP=$KB; expect "B1: Finalize su un altro snapshot → l'anello 2 aspetta" "^WAIT — catena: l'implement dell'anello 2 aspetta l'anello 1"
sed -i "s/snapshot 000000000000 — vecchia/snapshot $SFP — firmato/" "$KA"
SP=$MA; expect "madre: anello 2 ancora aperto → WAIT" "^WAIT — catena: anello 2/2 \(spec-m-2-b\) non chiuso"
SP=$KB; expect "anello 1 chiuso, tree = .post-tree di 1 → IMPLEMENT" "^IMPLEMENT"
out_has "$KB" "file dell'anello precedente: stessa catena, non altri flussi" "^Anelli precedenti: src/a.py — stessa catena, anello precedente"
out_has "$KB" "base dell'anello = .post-tree dell'anello 1" "^Base anello: $(cat "$RA/log/02-implement.post-tree")$"
printf 'src/a.py\nsrc/b.py\n' > "$RA/touched.txt"
expect "L6: file citato da 2 nel touched.txt di 1 (approvato mentre 1 implementava) → STALE, giro delta" "^STOP — spec o piano cambiati .*STALE \(touched: src/b.py\)"
# 1.9.3 (S9): plan of 2 approved after the code of 1 was reviewed, with "citati" (the cited files as it read them, the
# format of plan-check.sh basis --write-citati): the same content in the .post-tree of 1 → IMPLEMENT instead of the STOP
C9=$(printf 'src/b.py %s\n' "$(git rev-parse -q --verify "$(cat "$RA/log/02-implement.post-tree"):src/b.py")" | sha256sum | cut -c1-12)
sed -i "s/^Approved basis: .*/& · citati $C9/" "$KB"
expect "S9: citati uguale al .post-tree di 1 → IMPLEMENT invece dello STOP (touched)" "^IMPLEMENT"
sed -i "s/ · citati $C9\$/ · citati 000000000000/" "$KB"
expect "  S9 controprova: citati diverso dal .post-tree di 1 → STOP (citati: src/b.py)" "^STOP — spec o piano cambiati .*STALE \(citati: src/b.py\)"
sed -i "s/ · citati 000000000000\$//" "$KB"
printf 'src/a.py\n' > "$RA/touched.txt"
# 1.9.3 (S4): a change to a file the review of ring 1 excluded (src/c.py) leaves ring 1 closed: the tree check stops
printf 'mano umana\n' > src/c.py
expect "anello 2 all'avvio con il tree diverso dal .post-tree di 1 (file escluso dalla review di 1) → STOP" "^STOP — catena: il working tree .* non e' il .post-tree dell'anello 1"
rm -f src/c.py; printf 'mano umana\n' > src/b.py
expect "1.9.3 (S4): file non escluso cambiato dopo la chiusura di 1, anello 2 non partito → l'anello 1 non e' chiuso" "^WAIT — catena: l'implement dell'anello 2 aspetta l'anello 1"
pcc "$KA" "  e closed dice APERTO (il codice dell'anello 1 e' cambiato dopo la firma)" 1
git checkout -q -- src/b.py; expect "  controprova: tree riportato com'era → IMPLEMENT" "^IMPLEMENT"
# ring 2 works: its surface is only its own diff, not that of ring 1
mkdir -p "$RB/log"; bash "$RS" tree > "$RB/log/03-implement.pre-tree"; printf 'altro-anello2\n' > src/b.py
out_has "$KB" "la review dell'anello 2 vede solo il suo diff (base = .post-tree di 1, mai HEAD)" "^Diff anello: src/b.py$"
printf 'mano umana dopo\n' > src/c.py
expect "anello gia' partito (.pre-tree): il controllo del tree non si ripete" "^IMPLEMENT"
rm -f src/c.py
# 1.9.3 (S4): a file shared by the two rings, changed by ring 2 (started): ring 1 is judged on its final tree, its .post-tree
printf 'a-anello2\n' > src/a.py
pcc "$KA" "S4 file condiviso: anello 2 partito cambia src/a.py, closed dell'anello 1 → CHIUSO (tree finale = suo .post-tree)" 0
SP=$MA; expect "S4 file condiviso: la madre non torna sull'anello 1" "^WAIT — catena: anello 2/2 \(spec-m-2-b\) non chiuso"
s4cp "senza --current-tree, il file condiviso rende aperto l'anello 1" S4-CURRENT-TREE "$MA" "^WAIT — catena: anello 1/2 \(spec-m-1-a\) non chiuso"
if s4closed "$KA"; then fail=$((fail + 1)); echo "FAIL [controprova: senza --current-tree closed dell'anello 1 resta CHIUSO]"; else pass=$((pass + 1)); fi
printf 'uno-anello1\n' > src/a.py
bash "$RS" tree > "$RB/log/03-implement.post-tree"; printf 'src/b.py\n' > "$RB/touched.txt"
closed "$KB" src/b.py src/a.py
SP=$KB; expect "anello 2: la review esclude src/a.py (anello precedente, non nel suo touched.txt) → DONE, nessuno STOP" "^DONE"
# 1.9.3 (S4), the case of the report: the review of ring 2 does not write src/a.py anywhere (Excluded empty)
ring "$KB" APPROVED src/b.py; with_basis; closed "$KB" src/b.py ""
expect "S4 caso della segnalazione: anello 2 chiuso con Excluded vuoto → DONE (la superficie parte dalla base dell'anello)" "^DONE"
pcc "$KB" "  e closed dell'anello 2 → CHIUSO (stessa risposta)" 0
# without --surface-base src/a.py is NEW-SURFACE although unchanged: REVIEW, or the STOP of row 13 (a PREV file)
s4cp "senza --surface-base il caso della segnalazione non e' piu' DONE" S4-SURFACE-BASE "$KB" "^(REVIEW|STOP — catena)"
SP=$MA; expect "anelli chiusi, nessuna chiusura → CHIUSURA (la madre non e' IMPLEMENTED)" "^CHIUSURA — 2 anelli chiusi"
mkdir -p "$RM"; printf 'src/a.py\nsrc/b.py\n' > "$RM/touched.txt"
printf 'Chiusura: NEEDS_VERIFICATION — gates FAIL · 2026-09-29T00:00:00Z\n' > "$RM/chiusura.txt"
expect "chiusura non riuscita → STOP col recupero" "^STOP — chiusura della catena non riuscita .*chiusura.txt.visto"
printf 'Chiusura: IMPLEMENTED — base %s · tree %s · gates PASS · e2e non richiesto · 2026-09-29T00:00:00Z\n' "$(git rev-parse HEAD)" "$(bash "$RS" tree)" > "$RM/chiusura.txt"
expect "chiusura IMPLEMENTED sul codice attuale → DONE" "^DONE — catena chiusa"
# 1.9.3 (S4): this case changes on purpose (up to 1.9.2: CHIUSURA, code nobody reviewed signed by the closing)
printf 'cambiato dopo\n' > src/a.py
expect "S4: file dell'anello 1 cambiato a catena chiusa → la madre aspetta l'anello 2 (non CHIUSURA)" "^WAIT — catena: anello 2/2 \(spec-m-2-b\) non chiuso"
SP=$KB; expect "  e l'anello 2 si ferma col file e il rimedio (nessuna review lo vedrebbe)" "^STOP — catena: .*\(src/a.py\).*touched.txt"
pcc "$KB" "  closed dell'anello 2 → APERTO" 1
printf 'src/b.py\nsrc/a.py\n' > "$RB/touched.txt"
expect "  con src/a.py aggiunto al touched.txt dell'anello 2 → REVIEW (entra nel suo diff)" "^REVIEW"
printf 'src/b.py\n' > "$RB/touched.txt"; printf 'uno-anello1\n' > src/a.py; printf 'b cambiato\n' > src/b.py
expect "  src/b.py (file proprio dell'anello 2) cambiato → REVIEW come per una spec qualunque" "^REVIEW"
printf 'altro-anello2\n' > src/b.py
ring "$KB" APPROVED src/b.py; with_basis; closed "$KB" src/b.py src/a.py; printf 'cambiato dopo\n' > src/a.py
expect "  stesso caso con src/a.py in Excluded: dell'anello 2 → STOP" "^STOP — catena: .*\(src/a.py\)"
SP=$MA; expect "    e la madre aspetta l'anello 2" "^WAIT — catena: anello 2/2 \(spec-m-2-b\) non chiuso"
# 1.9.3 (S4): a file of ring 1 changed by hand after its closing and BEFORE the review of ring 2, which writes it in Scope:
ring "$KB" APPROVED src/b.py; SP=$KB; with_basis; closed "$KB" "src/b.py"$'\n'"src/a.py" ""
expect "S4: file dell'anello 1 in Scope: dell'anello 2 (non nel suo touched.txt) → STOP — catena" "^STOP — catena: .*\(src/a.py\)"
pcc "$KB" "  closed dell'anello 2 → APERTO" 1
SP=$MA; expect "  la madre aspetta l'anello 2, mai CHIUSURA" "^WAIT — catena: anello 2/2 \(spec-m-2-b\) non chiuso"
s4cp "senza --prev-file l'anello 2 con src/a.py in Scope: torna DONE" S4-PREV-FILE "$KB" "^DONE"
s4cp "  e la madre torna a CHIUSURA" S4-PREV-FILE "$MA" "^CHIUSURA"
ring "$KB" APPROVED src/b.py; SP=$KB; with_basis; closed "$KB" src/b.py src/a.py
s4cp "senza --prev-file l'anello 2 con src/a.py in Excluded: torna DONE" S4-PREV-FILE "$KB" "^DONE"
expect "  sull'originale: STOP — catena" "^STOP — catena: .*\(src/a.py\)"
# 1.9.3 (S4 2.4): the base of the ring recorded by the last review of ring 2 (log/<label>.anello) and the current one
printf 'uno-anello1\n' > src/a.py; ring "$KB" APPROVED src/b.py; with_basis; closed "$KB" src/b.py ""
expect "S4 2.4: nessun .anello → DONE come prima" "^DONE"
: > "$RB/log/04-review.jsonl"; touch -d '2020-01-01T00:00:00Z' "$RB/log/04-review.jsonl"
printf 'base=%s\ntree=%s\n' "$(cat "$RA/log/02-implement.post-tree")" "$(bash "$RS" tree)" > "$RB/log/04-review.anello"
expect "S4 2.4: .anello con la base attuale → DONE" "^DONE"
printf 'base=0123456789abcdef0123456789abcdef01234567\ntree=x\n' > "$RB/log/04-review.anello"
expect "S4 2.4: base dell'anello cambiata dopo la review → REVIEW" "^REVIEW"
out_has "$KB" "  con la riga RING-BASE-MOVED" $'^  RING-BASE-MOVED\t0123456789abcdef0123456789abcdef01234567 → '
# counterproof (1.9.3, review): the check of _codice off (its if never holds) → the same ring 2 is DONE again
mkdir -p "$O/s4/lib"; sed 's/^\( *\)if .*# RING-BASE-MOVED$/\1if False:/' "$HERE/driver.py" > "$O/s4/driver.py"
cp "$HERE/maat_paths.py" "$HERE/maat_msg.py" "$O/s4/"; cp "$HERE/lib/messages.tsv" "$O/s4/lib/"
if cmp -s "$HERE/driver.py" "$O/s4/driver.py"; then fail=$((fail + 1)); echo "FAIL [controprova RING-BASE-MOVED: la mutazione non si applica]"
else o=$(s4next "$KB"); if printf '%s\n' "$o" | grep -q '^DONE'; then pass=$((pass + 1))
  else fail=$((fail + 1)); echo "FAIL [controprova RING-BASE-MOVED: senza il controllo l'anello 2 deve tornare DONE]"; printf '    %s\n' "$o"; fi; fi
pcc "$KB" "  closed dell'anello 2 → APERTO" 1
rm -f "$RB/log/04-review.anello"; expect "  .anello assente → nessun cambio (DONE)" "^DONE"
rm -rf "$RA" "$RB" "$RM" "$MA" "$KA" "$KB" "$O/s4"; SP=.claude/.ai-workflow/spec-x.md; reset

# --- 1.3.0: "Children:" next to "Figlie:" (mother and ring discovery; both lines: the first one wins) ---
printf '%s\n' "# M" "Children: spec-m-1-a, spec-m-2-b" "## Functional requirements" "1. FR1 — a" > "$MA"
ring "$KA" DRAFT src/a.py; printf '%s\n' "# Anello 2" "Depends on: spec-m-1-a" "Interface for: none" > "$KB"
SP=$MA; expect "madre con «Children:» → WAIT sull'anello 1" "^WAIT — catena: anello 1/2 \(spec-m-1-a\) non chiuso"
SP=$KB; expect "anello 2 di una madre «Children:» (scoperta dell'anello) → WAIT (L6)" "^WAIT — catena: il piano dell'anello 2 parte quando il piano dell'anello 1 \(spec-m-1-a\) e' APPROVED"
out_has "$KB" "  e la riga Catena dell'anello" "^Catena: anello 2/2 di spec-m$"
printf '%s\n' "# M" "Figlie: spec-m-1-a" "Children: spec-m-1-a, spec-m-2-b" "## Requisiti funzionali" "1. RF1 — a" > "$MA"
out_has "$MA" "«Figlie:» e «Children:» insieme: vale la prima riga (1 anello)" "^Catena: madre di 1 anelli"
rm -f "$MA" "$KA" "$KB"; SP=.claude/.ai-workflow/spec-x.md; reset

# --- constraint 1 (1.3.0): State unchanged for identical input. Fixture: a chain mother (chain_state: an open ring,
# an absent one, chiusura.txt) with plan and review section, "Verification: VERIFIED (provvisorio: …)" included.
# 1d0181258ccc = the State printed by cycle-state.sh AND driver.py next of a2c5b99 (1.2.1) on this same fixture,
# computed once from `git archive a2c5b99 plugins` (FIC_DRIVER=0): a fixed value, never recomputed by the new code.
SS=$CW/spec-s.md
printf '%s\n' "# M" "Figlie: spec-s-1-a, spec-s-2-b" "## Requisiti funzionali" "1. RF1 — a" "## Piano di implementazione" \
  "Plan status: APPROVED" "Test level: std" "Superfici a rischio: nessuna" "### Passi" "1. Modificare \`src/a.py\`." \
  "## Review implementazione" "Review status: APPROVED" "Feature status: NEEDS_VERIFICATION" \
  "Verification: VERIFIED (provvisorio: VERIFY del driver in parallelo)" "Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1" \
  "" "Scope:" "src/a.py" "" "Excluded:" "src/b.py — stessa catena, anello precedente (spec-s-1-a)" > "$SS"
printf '%s\n' "# A" "## Requisiti funzionali" "1. RF1 — a" > $CW/spec-s-1-a.md
mkdir -p $CW/spec-s.run; printf 'Chiusura: NEEDS_VERIFICATION — gates FAIL · 2026-09-29T00:00:00Z\n' > $CW/spec-s.run/chiusura.txt
out_has "$SS" "vincolo 1: State della fixture italiana = quello di 1.2.1 (1d0181258ccc)" "^State: 1d0181258ccc$"
out_has "$SS" "  e la fixture copre la catena (madre, anello aperto, assente, chiusura)" "^Catena: madre di 2 anelli · spec-s-1-a aperto; spec-s-2-b assente; Chiusura: NEEDS_VERIFICATION"
# 1.4.0, block B (a): the same State in English and in Italian: chain_state, the basis and the frozen lines do not go
# through the catalog. 1.6.0: one engine, so this no longer compares two engines: it checks the language on both entry
# points of the driver, the wrapper cycle-state.sh and driver.py next called directly
. "$HERE/python.sh" >/dev/null 2>&1
for L in it en; do
  for impl in cycle-state driver; do
    if [ $impl = driver ]; then st=$(MAAT_LINGUA=$L "$FIC_PY" "$HERE/driver.py" next "$SS" 2>&1 | tr -d '\r' | sed -n 's/^State: //p')
    else st=$(MAAT_LINGUA=$L bash "$HERE/cycle-state.sh" "$SS" 2>&1 | sed -n 's/^State: //p'); fi
    if [ "$st" = 1d0181258ccc ]; then pass=$((pass + 1))
    else fail=$((fail + 1)); echo "FAIL [vincolo 1 (1.4.0): State di $impl in $L = 1d0181258ccc] trovato '$st'"; fi
  done
done
rm -rf "$SS" $CW/spec-s-1-a.md $CW/spec-s.run; reset

# --- row 7t: test-red phase (harness-pt11), format 2 only, between APPROVED plan and implement ---
plan2() { # $1 Plan status — format-2 plan with a new acceptance test
  printf '%s\n' "## Piano di implementazione" "Plan format: 2" "Plan status: $1" "Test level: std" "Superfici a rischio: nessuna" \
    "### File toccati" "- \`src/a.py\`" "- \`src/test_a.py\` (nuovo)" "### Passi" "#### Blocco B1 — x" "scrive: \`src/a.py\`" "dopo: nessuno" "" \
    "| id | file | modifica | test |" "|---|---|---|---|" "| P1 | \`src/a.py\` | x | T1 |" \
    "### Tracciabilità requisiti" "| Req | Passi del piano | Verifica |" "|---|---|---|" "| RF1 | P1 | T1 |" \
    "### Piano di test" "| ID | requisito | file | asserzione | mutazione |" "|---|---|---|---|---|" \
    "| T1 | RF1 | \`src/test_a.py::test_a\` (nuovo) | rosso se: \`assert 1 == 2\` | — |" "### Changelog revisione piano" "- giro 1: ok"
}
{ above; plan2 APPROVED; } > "$SP"; with_basis
expect "formato 2 approvato, nessuna fase → TEST-RED" "^TEST-RED — piano in formato 2 approvato"
{ above; plan APPROVED; } > "$SP"; with_basis
expect "formato 1 approvato → IMPLEMENT (niente test-red)" "^IMPLEMENT"
{ above; plan2 APPROVED; } > "$SP"; with_basis
esito 03-test-red "ESITO FASE test-red: STOP — test di accettazione non dimostrati: T1 verde" "$(state)"
expect "test-red STOP, stato invariato → STOP con la riga" "^STOP — 03-test-red: test di accettazione non registrati \(ESITO FASE test-red: STOP — .*T1 verde\).*esito\.visto"
mv "$RUN/log/03-test-red.esito" "$RUN/log/03-test-red.esito.visto"
expect "  recupero: .esito rinominato → TEST-RED di nuovo" "^TEST-RED"
printf 'def test_a():\n    assert 1 == 2\n' > src/test_a.py
bash "$PC" basis "$SP" --write-tests >/dev/null
esito 03-test-red "ESITO FASE test-red: OK — rossi dimostrati" "$(state)"
expect "test-red OK, impronta tests registrata → IMPLEMENT" "^IMPLEMENT — piano approvato"
printf 'def test_a():\n    assert True\n' > src/test_a.py
expect "test di accettazione cambiato dopo test-red → STOP (deviazione)" "^STOP — test di accettazione cambiati dopo la fase test-red"
printf 'def test_a():\n    assert 1 == 2\n' > src/test_a.py
esito 04-implement "ESITO FASE implement: OK — fatto" "$(state)"
expect "  poi implement OK → REVIEW come prima" "^REVIEW — implementazione finita \(04-implement\)"
reset; rm -f src/test_a.py
{ above; plan2 APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"
expect "formato 2 gia' implementato senza test-red (ciclo avviato prima): REVIEW come prima" "^REVIEW — implementazione finita \(02-implement\)"
reset

# --- row 0: harness fingerprint (pt03; pk04a-2: decided by run-phase.sh --harness-fp-confronta), only above the phases
# to launch. Mutations are made on a COPY of the plugin: MAAT_ROOT for cycle-state.sh and FIC_DRIVER_ROOT for
# `driver.py next` (1.6.0: cycle-state.sh is its wrapper, so the path in the remedy is the driver's).
unset FIC_REPO   # the repository is the spec's one, not that of a phase hosting the test
HPC="$O/plug/maat"; mkdir -p "$O/plug" && cp -r "$HERE/.." "$HPC" && find "$HPC" -name __pycache__ -type d -prune -exec rm -rf {} +
HPC_M=$(cygpath -m "$HPC" 2>/dev/null || printf '%s' "$HPC")
fdr_prima=${FIC_DRIVER_ROOT-__non_impostata__}
export MAAT_ROOT="$HPC" FIC_DRIVER_ROOT="$HPC"
hfp() { bash "$HERE/run-phase.sh" --harness-fp "$W" > "$RUN/harness.fp"; }
# 1.6.0 (code review): the remedy ends with the note for Windows, on every platform
RIM="bash \"$HPC_M/scripts/run-phase\.sh\" --harness-fp > \"[^\"]*harness\.fp\" \(su Windows: in Git Bash\)"
{ above; plan APPROVED; } > "$SP"; with_basis; mkdir -p "$RUN"; hfp
expect "harness invariato → la riga della tabella" "^IMPLEMENT"
printf '#' >> "$HPC/scripts/context-pack.sh"
expect "harness cambiato → STOP con data e rimedio a percorso assoluto" "^STOP — harness cambiato dal [0-9T:-]+Z \(impronta registrata [0-9a-f]{12}, attuale [0-9a-f]{12}\): ricomincia la fase o conferma\. Rimedio: se il cambio e' voluto, $RIM e riprendi \(prossima fase: IMPLEMENT\)"
hfp; expect "controprova: impronta confermata → IMPLEMENT" "^IMPLEMENT"
echo x | sha256sum | cut -c1-64 > "$RUN/harness.fp"
expect "harness.fp di formato precedente → STOP col rimedio" "^STOP — impronta di formato precedente: ciclo iniziato col harness interno \(impronta registrata [0-9a-f]{12} dal [0-9T:-]+Z, attuale [0-9a-f]{12}\)\. Rimedio: .*$RIM e riprendi \(prossima fase: IMPLEMENT\)"
: > "$RUN/harness.fp"
expect "harness.fp vuoto → STOP illeggibile col rimedio" "^STOP — harness\.fp illeggibile \(vuoto o senza impronta, registrato dal [0-9T:-]+Z; attuale [0-9a-f]{12}\)\. Rimedio: .*$RIM e riprendi \(prossima fase: IMPLEMENT\)"
echo 0000 > "$RUN/harness.fp"
expect "harness.fp con 0000 → lo stesso STOP" "^STOP — harness\.fp illeggibile \(vuoto o senza impronta.*$RIM"
hfp; expect "controprova: impronta riconfermata → IMPLEMENT" "^IMPLEMENT"
printf '#' >> "$HPC/scripts/context-pack.sh"; rm -f "$RUN/harness.fp"
expect "senza harness.fp (ciclo vecchio) nessun controllo" "^IMPLEMENT"
echo 0000 > "$RUN/harness.fp"
{ above; plan APPROVED; review APPROVED IMPLEMENTED; } > "$SP"; expect "harness cambiato ma ciclo DONE → resta DONE" "^DONE"
{ above; plan "NEEDS HUMAN DECISION"; } > "$SP"; expect "harness cambiato ma STOP della tabella → resta quello" "^STOP — decisione aperta"
unset MAAT_ROOT
if [ "$fdr_prima" = __non_impostata__ ]; then unset FIC_DRIVER_ROOT; else export FIC_DRIVER_ROOT="$fdr_prima"; fi
reset

# --- 1.8.0 (B9): rows R1-R3, the resumes. A stopped phase with its .ripresa, registered in driver.log as driver.py run
# writes it (the line with the sha of the file); the State recorded is the current one unless said otherwise.
ripresa() { # $1 label, $2 phase, $3 esito, $4 state, [$5 = noreg: no line in driver.log]
  mkdir -p "$RUN/log"; : > "$RUN/log/$1.jsonl"
  printf 'PHASE RESULT %s: STOP — round 1 not collected\nstate=%s\n' "$2" "$4" > "$RUN/log/$1.esito"
  printf '%s\n' "classe=RIPRENDIBILE" "regola=draft" "fase=$2" "causa=piano non approvato (DRAFT)" "prova=log/$1.result.json" \
    "esito=$3" "n=1" "n_fase=1" "max=2" "state=$4" "piano=000000000000" "rilievi=-" > "$RUN/log/$1.ripresa"
  local sha; sha=$(sha256sum "$RUN/log/$1.ripresa" | cut -c1-12)
  [ "${5:-}" = noreg ] || echo "2026-11-16T10:00:00Z Ripresa: $1 · esito=$3 · n=1 · declassata=- · sha=$sha" >> "$RUN/driver.log"
}
reset; { above; plan DRAFT; } > "$SP"
ripresa 01-plan plan rilancio "$(state)"; expect "R1: plan fermato con .ripresa rilancio registrata, State uguale" "^PLAN — ripresa 1/2 \(piano non approvato \(DRAFT\)\)$"
FIC_RIPRESE=0 expect "R1 spenta (FIC_RIPRESE=0): la riga di oggi" "^PLAN — piano in DRAFT$"
reset; ripresa 01-plan plan rilancio "$(state)" noreg; expect "R1: .ripresa senza la riga in driver.log → ignorata, la riga di oggi" "^PLAN — piano in DRAFT$"
out=$(bash "$CS" "$SP" 2>&1)
if printf '%s\n' "$out" | grep -q "^AVVISO: .*01-plan.ripresa non è registrato in driver.log: ignorato$" &&
   [ "$(printf '%s\n' "$out" | grep -n '^AVVISO: ' | cut -d: -f1)" -lt "$(printf '%s\n' "$out" | grep -n '^State: ' | cut -d: -f1)" ]; then pass=$((pass + 1))
else fail=$((fail + 1)); echo "FAIL [R1: l AVVISO del .ripresa ignorato, sopra State:]"; printf '%s\n' "$out" | sed 's/^/    /'; fi
reset; ripresa 01-plan plan rilancio 000000000000; expect "R1: .ripresa di un altro State → la riga di oggi" "^PLAN — piano in DRAFT$"
reset; ripresa 01-plan plan limite "$(state)"; expect "R2: .ripresa limite, State uguale → STOP" "^STOP — 01-plan fermata: limite delle riprese: 1/3 nel ciclo, 1/2 per plan: piano non approvato \(DRAFT\)"
reset; ripresa 01-plan plan senza-progresso "$(state)"; expect "R2: .ripresa senza-progresso → STOP" "^STOP — 01-plan fermata: ripresa senza progresso"
reset; ripresa 01-plan plan limite "$(state)"; sed -i 's/^Contesto\.$/Contesto cambiato./' "$SP"; expect "R2: limite ma la spec cambiata (State diverso) → la riga di oggi" "^PLAN — piano in DRAFT$"
# R3: the last phase is not the plan (a later label without .ripresa), the last plan stopped at the limit: still STOP
reset; { above; plan DRAFT; } > "$SP"; ripresa 01-plan plan limite "$(state)"; esito 02-review "PHASE RESULT review: OK — x" "$(state)"
expect "R3: DRAFT e l ultima plan con .ripresa limite, State uguale → STOP (non PLAN)" "^STOP — 01-plan fermata: limite delle riprese"
# R4 (B9 fix 2): the last plan printed OK on a spec still DRAFT, a final UMANO STOP that driver.py run registered
stopumano() { # $1 label, $2 state
  mkdir -p "$RUN/log"; : > "$RUN/log/$1.jsonl"; printf 'PHASE RESULT plan: OK — done\nstate=x\n' > "$RUN/log/$1.esito"
  echo "2026-11-16T10:00:00Z Stop umano: $1 · regola=piano · state=$2" >> "$RUN/driver.log"; }
reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan "$(state)"
expect "R4: DRAFT e l ultima plan con «Stop umano:» registrato in driver.log, State uguale → STOP (non PLAN)" "^STOP — 01-plan ha dato OK su un piano ancora DRAFT"
reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan -
expect "R4 (review B12-B13): «Stop umano:» scritto con state=- (State ignoto) → STOP (fail-closed)" "^STOP — 01-plan ha dato OK su un piano ancora DRAFT"
expect "  (review finale) state=-: il rimedio detto, cambiare la spec non basta, una persona cancella la riga" "né lo State né il file della spec erano leggibili.*una persona cancella la riga di 01-plan da .*driver.log$"
sed -i 's/^Contesto\.$/Contesto cambiato./' "$SP"
expect "  (review finale) state=-: anche con la spec cambiata resta STOP (fail-closed)" "^STOP — 01-plan ha dato OK su un piano ancora DRAFT"
# (final review 1.8.0) State not computable when the line was written: state=sha:<sha256[:12] of the spec file>, equal
# only while the spec file has that hash
reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan "sha:$(sha256sum "$SP" | cut -c1-12)"
expect "R4 (review finale): state=sha:<impronta della spec> e la spec invariata → STOP" "^STOP — 01-plan ha dato OK su un piano ancora DRAFT \(uno STOP finale, in .*driver.log\): approva"
sed -i 's/^Contesto\.$/Contesto cambiato./' "$SP"
expect "R4 (review finale): state=sha:<impronta> e la spec cambiata → PLAN (lo STOP si toglie cambiando la spec)" "^PLAN — piano in DRAFT$"
reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan 000000000000
expect "R4: «Stop umano:» di un altro State (la spec e cambiata) → PLAN come oggi" "^PLAN — piano in DRAFT$"
reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan "$(state)"; : > "$RUN/log/02-plan.jsonl"
expect "R4: «Stop umano:» di una plan che non e l ultima → PLAN come oggi" "^PLAN — piano in DRAFT$"
reset; { above; plan APPROVED; } > "$SP"; ripresa 01-test-red test-red rilancio "$(state)"
expect "R1: test-red fermato con .ripresa rilancio → TEST-RED" "^TEST-RED — ripresa 1/2 \(piano non approvato \(DRAFT\)\)$"
# counterproofs on a copy of the driver (FIC_DRIVER_PY): R1 and R3 off → the rows of 1.7
csmut() { sed "$1" "$HERE/driver.py" > "$O/driver.py"; cp "$HERE/maat_paths.py" "$HERE/maat_msg.py" "$O/"; mkdir -p "$O/lib"; cp "$HERE/lib/messages.tsv" "$O/lib/"; ! cmp -s "$HERE/driver.py" "$O/driver.py"; }
if csmut 's/^\( *\)if d.get("esito") == "rilancio" and w and .*# RIPRESA-RILANCIO$/\1if False:/'; then
  reset; { above; plan APPROVED; } > "$SP"; ripresa 01-test-red test-red rilancio "$(state)"
  o=$(FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/driver.py" bash "$CS" "$SP" 2>&1 | sed -n 's/^Next: //p')
  if printf '%s\n' "$o" | grep -q "^TEST-RED — ripresa"; then fail=$((fail + 1)); echo "FAIL [controprova R1: senza la riga il test-red non e ripreso]"; else pass=$((pass + 1)); fi
else fail=$((fail + 1)); echo "FAIL [controprova R1: la mutazione si applica]"; fi
if csmut 's/^\( *\)if dp and .*# DRAFT-LIMITE$/\1if False:/'; then
  reset; { above; plan DRAFT; } > "$SP"; ripresa 01-plan plan limite "$(state)"; esito 02-review "PHASE RESULT review: OK — x" "$(state)"
  o=$(FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/driver.py" bash "$CS" "$SP" 2>&1 | sed -n 's/^Next: //p')
  if printf '%s\n' "$o" | grep -q "^PLAN — piano in DRAFT$"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [controprova R3: senza la riga DRAFT → PLAN scavalca il limite]"; printf '    %s\n' "$o"; fi
else fail=$((fail + 1)); echo "FAIL [controprova R3: la mutazione si applica]"; fi
if csmut 's/^\( *\)if su is not None and .*# DRAFT-STOP-UMANO$/\1if False:/'; then
  reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan "$(state)"
  o=$(FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/driver.py" bash "$CS" "$SP" 2>&1 | sed -n 's/^Next: //p')
  if printf '%s\n' "$o" | grep -q "^PLAN — piano in DRAFT$"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [controprova R4: senza la riga DRAFT → PLAN rilancia il piano]"; printf '    %s\n' "$o"; fi
else fail=$((fail + 1)); echo "FAIL [controprova R4: la mutazione si applica]"; fi
if csmut 's/(su in (STATE, "-") or /(su == STATE or /'; then
  reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan -
  o=$(FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/driver.py" bash "$CS" "$SP" 2>&1 | sed -n 's/^Next: //p')
  if printf '%s\n' "$o" | grep -q "^PLAN — piano in DRAFT$"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [controprova R4 state=-: senza il caso ignoto la riga DRAFT → PLAN rilancia]"; printf '    %s\n' "$o"; fi
else fail=$((fail + 1)); echo "FAIL [controprova R4 state=-: la mutazione si applica]"; fi
if csmut 's/(su.startswith("sha:") and su == impronta_spec(spec_fs))/su.startswith("sha:")/'; then
  reset; { above; plan DRAFT; } > "$SP"; stopumano 01-plan "sha:$(sha256sum "$SP" | cut -c1-12)"; sed -i 's/^Contesto\.$/Contesto cambiato./' "$SP"
  o=$(FIC_DRIVER_ROOT="$(cd "$HERE/.." && pwd)" FIC_DRIVER_PY="$O/driver.py" bash "$CS" "$SP" 2>&1 | sed -n 's/^Next: //p')
  if printf '%s\n' "$o" | grep -q "^STOP — 01-plan ha dato OK"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL [controprova R4 sha: senza il confronto dell impronta la spec cambiata resta STOP per sempre]"; printf '    %s\n' "$o"; fi
else fail=$((fail + 1)); echo "FAIL [controprova R4 sha: la mutazione si applica]"; fi
rm -f "$O/driver.py" "$O/maat_paths.py" "$O/maat_msg.py"; rm -rf "$O/lib"
reset

# --- 1.4.0, block B (b, d): explicit English cases. A run dir written in Italian (ESITO FASE … OK — fatto) read with
# MAAT_LINGUA=en gives the same step and the same destination; then the check of every English Next collected above.
{ above; plan APPROVED; } > "$SP"; with_basis
esito 02-implement "ESITO FASE implement: OK — fatto" "$(state)"
export MAAT_LINGUA=en
expect "1.4.0 (d): .esito italiano letto in inglese → REVIEW della stessa etichetta" "^REVIEW — implementation finished \(02-implement\)$"
rm -rf "$RUN"; { above; plan DRAFT; } > "$SP"; expect "1.4.0: PLAN in inglese" "^PLAN — plan in DRAFT$"
export MAAT_LINGUA=it
reset
SCANNER=$(cd "$HERE/../../.." && pwd)/tools/lingua-inventario.py
if [ "${CS_EN:-1}" = 1 ] && [ -f "$SCANNER" ] && [ -s "$O/en-next" ]; then
  . "$HERE/python.sh" >/dev/null 2>&1
  r=$("$FIC_PY" - "$SCANNER" "$O/en-next" <<'EOF' 2>&1
import importlib.util, re, sys
sys.dont_write_bytecode = True
s = importlib.util.spec_from_file_location("inv", sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
FROZEN = re.compile(r"— catena\b|\bCHIUSURA\b|\bBase anello\b|Figlie:")
for l in open(sys.argv[2], encoding="utf-8"):
    d, it, en = l.rstrip("\n").split("\t")
    it0, en0 = FROZEN.sub(" ", it), FROZEN.sub(" ", en)
    shared = set(it0.split())
    rest = " ".join(w for w in en0.split() if w not in shared)
    if m.italian(rest) or (en == it and m.italian(it0)):
        print("%s\n    it: %s\n    en: %s" % (d, it, en))
EOF
)
  n_en=$(grep -c . "$O/en-next")
  if [ -z "$r" ]; then pass=$((pass + 1))
  else fail=$((fail + 1)); echo "FAIL [1.4.0 (b): $n_en Next inglesi senza italiano fuori dai token congelati e dai dati]"; printf '%s\n' "$r" | head -30 | sed 's/^/    /'; fi
fi

echo "cycle-state.test.sh: $pass passati, $fail falliti"
[ $fail -eq 0 ]

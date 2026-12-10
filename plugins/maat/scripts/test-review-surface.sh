#!/usr/bin/env bash
# test-review-surface.sh — assertions on review-surface.sh, in a throwaway git repo.
#
#   bash .claude/skills/implementation-review-cycle/test-review-surface.sh
#   SCRIPT=/path/variant.sh bash .../test-review-surface.sh   # counterproof on a mutation
#
# Every case has a built-in counterproof (the same check, under the opposite condition, must
# give the opposite result): an assertion that cannot fail does not count as coverage.

set -uo pipefail
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
set -f

HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT=${SCRIPT:-$HERE/review-surface.sh}
case "$SCRIPT" in /*|[A-Za-z]:*) ;; *) SCRIPT="$PWD/$SCRIPT" ;; esac
[ -f "$SCRIPT" ] || { echo "script non trovato: $SCRIPT"; exit 2; }

PASS=0 FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ok   $1"; }
ko()  { FAIL=$((FAIL+1)); echo "  FAIL $1"; [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/       | /'; }
has() { printf '%s\n' "$1" | grep -Eq "$2"; }
rs()  { bash "$SCRIPT" "$@"; }
field() { printf '%s\n' "$1" | sed -n "s/^$2: //p" | head -1; }

WORK=$(mktemp -d) || exit 2
trap 'rm -rf "$WORK"' EXIT
cd "$WORK" || exit 2
git init -q .
git config user.email t@t; git config user.name t
git config core.autocrlf false; git config core.safecrlf false
mkdir -p src tests
printf 'a\n' > src/a.py
printf 'b\n' > src/b.py
printf 'out\n' > src/other.py
printf 'def test_a():\n    assert f() == 1\n    assert g() == 2\n' > tests/test_a.py
printf 'line1\r\nline2\r\n' > src/crlf.txt          # committed CRLF
printf '#!/bin/sh\necho x\n' > run.sh
chmod +x run.sh   # pk08: where core.filemode applies (Linux) the file on disk must have the index mode
git add -A; git update-index --chmod=+x run.sh
git commit -qm init
git config core.autocrlf true                      # as on the project's Windows machine
HEAD_TREE=$(git rev-parse 'HEAD^{tree}')

echo "1. snapshot pulito, autocrlf=true, CRLF committato + 100755"
out=$(rs snapshot)
if [ "$(field "$out" Tree)" = "$HEAD_TREE" ] && has "$out" '^  \(none\)$'; then ok "nessun cambio fittizio"; else ko "cambi fittizi su tree pulito" "$out"; fi

echo "2. unstaged + staged + untracked + deleted + renamed entrano tutti"
printf 'a2\n' > src/a.py                            # unstaged
printf 'b2\n' > src/b.py; git add src/b.py          # staged
printf 'new\n' > src/new.py                         # untracked
git rm -q src/other.py                              # deleted
git mv tests/test_a.py tests/test_renamed.py        # renamed
out=$(rs snapshot)
for pat in $'^  M\tsrc/a.py$' $'^  M\tsrc/b.py$' $'^  A\tsrc/new.py$' $'^  D\tsrc/other.py$' $'^  R[0-9]+\ttests/test_a.py\ttests/test_renamed.py$'; do
  if has "$out" "$pat"; then ok "presente: $pat"; else ko "manca: $pat" "$out"; fi
done
if has "$out" 'crlf.txt|run.sh'; then ko "file non toccati riportati come cambiati" "$out"; else ok "controprova: i file non toccati non compaiono"; fi
# The real index must NOT be touched: new.py stays untracked.
if git status --porcelain | grep -q '^?? src/new.py$'; then ok "indice reale intatto"; else ko "l'indice reale e' stato modificato"; fi

BASE=$(field "$out" Base); TREE=$(field "$out" Tree)
PF="$WORK/../paths.$$"; trap 'rm -rf "$WORK" "$PF"' EXIT
git diff --name-only --no-renames "$BASE" "$TREE" > "$PF"
FP=$(rs fingerprint --tree "$TREE" --paths-file "$PF" | sed -n 's/^Fingerprint: //p')

echo "3. check subito dopo = FRESH"
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: FRESH$'; then ok "fresh"; else ko "atteso FRESH" "$out"; fi

echo "4. commit dopo l'approvazione = ancora FRESH (base registrata, non HEAD)"
git add -A; git commit -qm impl
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: FRESH$'; then ok "fresh dopo commit"; else ko "un commit non e' una modifica" "$out"; fi

echo "5. file NUOVO comparso dopo l'approvazione (anche fuori dal manifest) = STALE"
printf 'unrelated\n' > src/unrelated_flow.py
git -c core.autocrlf=false add src/unrelated_flow.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
# A file NEW relative to the base is new surface: it must give STALE (we cannot tell whether it belongs to the feature).
if has "$out" '^Status: STALE$' && has "$out" $'NEW-SURFACE\tsrc/unrelated_flow.py'; then ok "file nuovo dopo l'approvazione = NEW-SURFACE"; else ko "file nuovo non rilevato" "$out"; fi
git rm -q --cached src/unrelated_flow.py; rm -f src/unrelated_flow.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: FRESH$'; then ok "controprova: tolto il file, torna FRESH"; else ko "controprova fallita" "$out"; fi

echo "6. modifica di codice dopo l'approvazione = STALE, non gate-only"
printf 'a3\n' > src/a.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: STALE$' && has "$out" $'M\tsrc/a.py' && has "$out" '^Gate-only eligible: no'; then ok "stale + delta + no gate-only"; else ko "atteso STALE su src/a.py" "$out"; fi
git checkout -q -- src/a.py

echo "7. solo un test AGGIUNTO (nessun indebolimento) = gate-only yes"
printf 'def test_a():\n    assert f() == 1\n    assert g() == 2\n\ndef test_b():\n    assert h() == 3\n' > tests/test_renamed.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Gate-only eligible: yes$' && has "$out" '^Test signals: none$'; then ok "gate-only"; else ko "atteso gate-only yes" "$out"; fi

echo "8. assert rimosso + skip aggiunto = segnali, gate-only NO"
printf 'import pytest\n\n@pytest.mark.skip\ndef test_a():\n    assert f() == 1\n' > tests/test_renamed.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" 'REMOVED-ASSERTIONS tests/test_renamed.py: -1' && has "$out" 'ADDED-SKIP tests/test_renamed.py' && has "$out" '^Gate-only eligible: no'; then ok "indebolimento rilevato"; else ko "indebolimento NON rilevato" "$out"; fi
out=$(rs test-signals --from "$BASE" --to HEAD)
if has "$out" '^Test signals: none$'; then ok "controprova: la rinomina senza tagli non da' segnali"; else ko "falso positivo sulla rinomina" "$out"; fi
git checkout -q -- tests/test_renamed.py

echo "9. test cancellato = DELETED-TEST"
git rm -q tests/test_renamed.py
out=$(rs test-signals --from HEAD --to "$(git write-tree)")
if has "$out" '^DELETED-TEST tests/test_renamed.py$'; then ok "cancellazione rilevata"; else ko "cancellazione non rilevata" "$out"; fi
git reset -q HEAD -- tests/test_renamed.py; git checkout -q -- tests/test_renamed.py

echo "10. tree potato: ripiego sull'impronta"
FAKE=0123456789abcdef0123456789abcdef01234567
out=$(rs check --base "$BASE" --tree "$FAKE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: FRESH \(via fingerprint\)$'; then ok "fresh via fingerprint"; else ko "ripiego fallito" "$out"; fi
printf 'a4\n' > src/a.py
out=$(rs check --base "$BASE" --tree "$FAKE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: STALE \(via fingerprint'; then ok "controprova: stale via fingerprint"; else ko "modifica non vista dall'impronta" "$out"; fi
git checkout -q -- src/a.py
rs check --base "$BASE" --tree "$FAKE" --paths-file "$PF" >/dev/null; rc=$?
if [ "$rc" -eq 3 ]; then ok "senza impronta: UNKNOWN exit 3"; else ko "atteso exit 3, avuto $rc"; fi

echo "11. file di un ALTRO flusso, escluso dallo scope: non rende stale la review"
XFILE="$WORK/../excl.$$"; trap 'rm -rf "$WORK" "$PF" "$XFILE"' EXIT
printf 'altro\n' > src/other_flow.py
printf 'src/other_flow.py\n' > "$XFILE"
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP" --exclude-file "$XFILE")
if has "$out" '^Status: FRESH$'; then ok "escluso: fresh"; else ko "un file escluso ha invalidato la review" "$out"; fi
# ...but if the excluded file already existed in the approved tree and changes, it must be REPORTED (mixed file).
printf 'src/other_flow.py\nsrc/crlf.txt\n' > "$XFILE"
printf 'changed\r\n' > src/crlf.txt
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP" --exclude-file "$XFILE")
if has "$out" '^Status: FRESH$' && has "$out" $'EXCLUDED-CHANGED\tsrc/crlf.txt'; then ok "escluso cambiato: fresh ma segnalato"; else ko "EXCLUDED-CHANGED assente" "$out"; fi
git checkout -q -- src/crlf.txt
printf 'src/other_flow.py\n' > "$XFILE"
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Status: STALE$' && has "$out" $'NEW-SURFACE\tsrc/other_flow.py'; then ok "controprova: senza esclusione e' superficie nuova"; else ko "controprova fallita" "$out"; fi
# report 2026-10-30: an exclusion line carrying the note « — …» (rings k>1 of a chain) counts as the bare path
printf 'src/other_flow.py — stessa catena, anello precedente (spec-x-1)\n' > "$XFILE"
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP" --exclude-file "$XFILE")
if has "$out" '^Status: FRESH$' && ! has "$out" 'NEW-SURFACE'; then ok "escluso con la nota « — …»: fresh, conta solo il path"; else ko "la nota dopo il path ha reso il file superficie nuova" "$out"; fi
printf 'src/other_flow.py\n' > "$XFILE"
rm -f src/other_flow.py

echo "12. test RINOMINATO e svuotato nello stesso passo: il segnale non si perde"
git mv tests/test_renamed.py tests/test_moved.py
printf 'def test_a():\n    pass\n' > tests/test_moved.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
# Heavily rewritten: git does not see it as a rename → DELETED-TEST. Lightly: rename → REMOVED-ASSERTIONS.
if has "$out" 'REMOVED-ASSERTIONS tests/test_moved.py|DELETED-TEST tests/test_renamed.py' && has "$out" '^Gate-only eligible: no'; then ok "rinomina+svuotamento rilevati"; else ko "indebolimento nascosto dalla rinomina" "$out"; fi
git mv tests/test_moved.py tests/test_renamed.py; git checkout -q -- tests/test_renamed.py
# "True rename" variant (>50% similar): one assertion out of three removed, recognized as R.
printf 'def test_a():\n    assert f() == 1\n    assert g() == 2\n\ndef test_c():\n    x = 1\n    y = 2\n    return x + y\n' > tests/test_renamed.py
git add tests/test_renamed.py; git commit -qm more
B3=$(git rev-parse HEAD)
git mv tests/test_renamed.py tests/test_moved.py
printf 'def test_a():\n    assert f() == 1\n\ndef test_c():\n    x = 1\n    y = 2\n    return x + y\n' > tests/test_moved.py
git add tests/test_moved.py
out=$(rs test-signals --from "$B3" --to "$(git write-tree)")
if has "$out" 'REMOVED-ASSERTIONS tests/test_moved.py: -1'; then ok "rinomina riconosciuta: asserzione tolta vista"; else ko "rinomina: asserzione tolta persa" "$out"; fi
git reset -q --hard HEAD   # throwaway repo: nothing left in the index for the following cases

echo "13. solo conftest/fixture cambiati: MAI gate-only"
printf 'import pytest\n@pytest.fixture\ndef f():\n    return lambda: 1\n' > tests/conftest.py
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Gate-only eligible: no' && has "$out" $'NEW-SURFACE\ttests/conftest.py'; then ok "conftest escluso dal gate-only"; else ko "conftest ammesso al gate-only" "$out"; fi
rm -f tests/conftest.py
printf 'def fake():\n    return True\n' > tests/goals_fakes.py      # python helper, not a test
out=$(rs check --base "$BASE" --tree "$TREE" --paths-file "$PF" --fingerprint "$FP")
if has "$out" '^Gate-only eligible: no'; then ok "helper in tests/ escluso dal gate-only"; else ko "helper in tests/ ammesso al gate-only" "$out"; fi
rm -f tests/goals_fakes.py

echo "14. path NON ASCII: nel manifest senza virgolette, e il delta lo vede"
printf 'x\n' > "src/città.py"
out=$(rs snapshot)
if has "$out" $'^  A\tsrc/città.py$'; then ok "path non ASCII stampato in chiaro"; else ko "path non ASCII quotato" "$out"; fi
B2=$(field "$out" Base); T2=$(field "$out" Tree)
PF2="$WORK/../paths2.$$"; trap 'rm -rf "$WORK" "$PF" "$XFILE" "$PF2"' EXIT
printf 'src/città.py\n' > "$PF2"
printf 'y\n' > "src/città.py"
out=$(rs check --base "$B2" --tree "$T2" --paths-file "$PF2")
if has "$out" '^Status: STALE$' && has "$out" $'M\tsrc/città.py'; then ok "modifica del path non ASCII vista"; else ko "modifica del path non ASCII persa" "$out"; fi
rm -f "src/città.py"

echo "15. gate-only: nei test GIA' esistenti solo aggiunte pure (niente setup condiviso ne' controllo)"
git reset -q --hard HEAD
mkdir -p web
# Expected value on a continuation line (as prettier writes it): no assertion token.
printf "it('nega', async () => {\n  const r = await call('viewer')\n  expect(r.status).toBe(\n    403,\n  )\n  expect(\n    r.body,\n  ).toStrictEqual(\n    {},\n  )\n})\n" > web/deny.test.ts
printf "it('altro', () => {\n  expect(1).toBe(1)\n})\n" > web/other.test.ts
printf 'def test_ok():\n    r = call()\n    assert r == 1\n    mock.assert_called_once_with(1)\n' > tests/test_ok.py
git -c core.autocrlf=false add -A; git commit -qm gates
out=$(rs snapshot); B4=$(field "$out" Base); T4=$(field "$out" Tree)
PF4="$WORK/../paths4.$$"; trap 'rm -rf "$WORK" "$PF" "$XFILE" "$PF2" "$PF4"' EXIT
printf 'web/deny.test.ts\ntests/test_ok.py\n' > "$PF4"
chk() { rs check --base "$B4" --tree "$T4" --paths-file "$PF4"; }
# checkout without CRLF: Linux sed (unlike MSYS sed) does not match ^…$ on a line ending in \r
back() { git -c core.autocrlf=false checkout -q -- web tests; git clean -qfd web tests >/dev/null; }
gate_no() { # $1 description, $2 expected reason (regex)
  if has "$out" "^Gate-only eligible: no — ($2)"; then ok "$1"; else ko "$1" "$out"; fi; }
gate_yes() { if has "$out" '^Gate-only eligible: yes$'; then ok "$1"; else ko "$1" "$out"; fi; }

sed -i 's/^    assert r == 1$/    assert r == 2/' tests/test_ok.py                 # 1 -> 2 on the same line
out=$(chk)
if has "$out" 'REMOVED-ASSERTIONS tests/test_ok.py: -1 \+1'; then ok "asserzione cambiata sulla stessa riga: gia' presa"; else ko "asserzione cambiata non vista" "$out"; fi
gate_no "stessa riga: gate-only chiuso" "segnali"; back

sed -i 's/^    403,$/    200,/' web/deny.test.ts                                # 403 -> 200 on a wrapped line
out=$(chk)
if has "$out" '^Test signals: none$'; then ok "controprova: i segnali NON vedono il valore a capo"; else ko "atteso nessun segnale" "$out"; fi
out_it=$out; out=$(MAAT_LINGUA=en chk)   # 1.4.0: the same check in English, the prefix read by the skill as it is
gate_no "en: gate-only chiuso col motivo inglese" "lines removed or changed in an existing test: web/deny.test.ts"; out=$out_it
gate_no "valore atteso a capo cambiato: gate-only chiuso" "righe tolte o modificate.*web/deny.test.ts"; back

sed -i '/^  ).toStrictEqual($/d; /^    {},$/d' web/deny.test.ts                        # matcher removed, expect( stays
out=$(rs test-signals --from "$T4" --to "$(rs snapshot | sed -n 's/^Tree: //p')")
if has "$out" 'REMOVED-ASSERTIONS web/deny.test.ts: -1'; then ok "matcher a capo senza expect( riconosciuto"; else ko "toStrictEqual a capo non visto" "$out"; fi; back
sed -i '/assert_called_once_with/d' tests/test_ok.py
out=$(chk)
if has "$out" 'REMOVED-ASSERTIONS tests/test_ok.py: -1'; then ok "mock.assert_called_once_with riconosciuto"; else ko "assert_called_* non visto" "$out"; fi; back

sed -i 's/^def test_ok():$/def test_ok():\n    return/' tests/test_ok.py          # return at the top
out=$(chk)
if has "$out" '^Test signals: none$'; then ok "controprova: return in testa invisibile ai segnali"; else ko "atteso nessun segnale" "$out"; fi
gate_no "return in testa a un test esistente: gate-only chiuso" "flusso di controllo"; back

sed -i 's/^    assert r == 1$/    if False:\n        assert r == 1/' tests/test_ok.py  # if around it, re-indent
out=$(chk); gate_no "if attorno a un'asserzione esistente: gate-only chiuso" "segnali|righe tolte|flusso"; back

sed -i '1i vi.mock("../auth")' web/deny.test.ts                                    # shared setup, in manifest
out=$(chk); gate_no "vi.mock aggiunto a un test esistente: gate-only chiuso" "setup condiviso.*web/deny.test.ts"; back

printf 'beforeEach(() => {})\n' >> web/other.test.ts                              # OUTSIDE manifest
out=$(chk)
if has "$out" $'NEW-SURFACE\tweb/other.test.ts'; then ok "test esistente fuori manifest = NEW-SURFACE"; else ko "fuori manifest non visto" "$out"; fi
gate_no "beforeEach aggiunto a un test esistente fuori manifest: gate-only chiuso" "setup condiviso.*web/other.test.ts"; back

printf "vi.mock('../auth')\nbeforeEach(() => {})\nit('n', () => {\n  if (x) {\n    return\n  }\n  expect(1).toBe(1)\n})\n" > web/nuovo.test.ts
out=$(chk); gate_yes "controprova: file di test NUOVO con vi.mock/beforeEach/if = gate-only"; back

printf '\ndef test_two():\n    assert call() == 2\n' >> tests/test_ok.py            # new pure function
out=$(chk); gate_yes "controprova: funzione nuova pura in un test esistente = gate-only"; back

printf "\n\n" >> web/deny.test.ts                                                   # blank lines only
out=$(chk); gate_yes "controprova: righe vuote aggiunte = gate-only"; back

git mv web/deny.test.ts web/deny2.test.ts                                           # pure rename
out=$(chk); gate_no "rinomina pura: gate-only chiuso (falso positivo accettato)" "righe tolte"
git mv web/deny2.test.ts web/deny.test.ts; back

echo "N. tree e diff (per touched.txt e per il reviewer senza Bash), in un repo a parte"
mkdir "$WORK/d" && cd "$WORK/d" || exit 2
git init -q .; git config user.email t@t; git config user.name t; git config core.autocrlf false
printf 'uno\ndue\n' > a.py; printf 'x\n' > old.py; printf 'fuori\n' > other.py
git add -A; git commit -qm init
D0=$(rs tree)
if [ "$D0" = "$(git rev-parse 'HEAD^{tree}')" ]; then ok "tree su working tree pulito = tree di HEAD"; else ko "tree diverso da HEAD su tree pulito" "$D0"; fi
printf 'uno\nDUE\n' > a.py; printf 'nuovo\n' > new.py; git mv old.py renamed.py; printf 'y\n' > other.py
D1=$(rs tree)
if [ "$D1" = "$(field "$(rs snapshot)" Tree)" ]; then ok "tree = Tree di snapshot"; else ko "tree diverso da snapshot"; fi
if [ "$D1" != "$D0" ]; then ok "controprova: tree cambia col working tree"; else ko "tree non cambia"; fi
printf 'a.py\nnew.py\nold.py\nrenamed.py\n' > "$WORK/dscope"
idx=$(rs diff --from "$D0" --to "$D1" --paths-file "$WORK/dscope" --out "$WORK/d.diff")
for pat in $'^a.py\toffset=1 limit=' $'^new.py\toffset=' $'^old.py → renamed.py\toffset='; do
  if has "$idx" "$pat"; then ok "indice: $pat"; else ko "indice senza: $pat" "$idx"; fi
done
if has "$idx" 'other.py'; then ko "path fuori scope nell'indice" "$idx"; else ok "controprova: path fuori scope assente"; fi
if grep -q '^+nuovo$' "$WORK/d.diff"; then ok "file nuovo NON tracciato presente nel diff"; else ko "file nuovo assente dal diff"; fi
# offset/limit: the chunk given for new.py contains its header and its content, and nothing else
o=$(printf '%s\n' "$idx" | sed -n 's/^new.py\toffset=\([0-9]*\) limit=\([0-9]*\)$/\1 \2/p')
piece=$(sed -n "${o% *},$(( ${o% *} + ${o#* } - 1 ))p" "$WORK/d.diff")
if has "$piece" '^diff --git a/new.py b/new.py$' && has "$piece" '^\+nuovo$' && ! has "$piece" 'a.py|renamed'; then ok "offset/limit delimitano il file"; else ko "offset/limit sbagliati" "$piece"; fi
total=0; while IFS=$'\t' read -r _ ol; do l=${ol#*limit=}; total=$((total + l)); done <<< "$idx"
if [ "$total" -eq "$(wc -l < "$WORK/d.diff")" ]; then ok "i pezzi coprono tutto il file"; else ko "i pezzi non coprono il file ($total righe)"; fi
: > "$WORK/dempty"
if rs diff --from "$D0" --to "$D1" --paths-file "$WORK/dempty" --out "$WORK/x.diff" 2>/dev/null; then ko "scope vuoto accettato"; else ok "scope vuoto = errore"; fi
printf 'other.py\n' > "$WORK/dsame"
if has "$(rs diff --from "$D1" --to "$D1" --paths-file "$WORK/dsame" --out "$WORK/y.diff")" 'nessuna differenza'; then ok "nessuna differenza dichiarata"; else ko "diff vuoto non dichiarato"; fi
# 1.4.0, English (MAAT_LINGUA=en): the messages from the catalog, no Italian of the catalog
out=$(MAAT_LINGUA=en rs diff --from "$D1" --to "$D1" --paths-file "$WORK/dsame" --out "$WORK/y.diff")
if has "$out" '^\(no differences\)$'; then ok "en: diff vuoto dichiarato in inglese"; else ko "en: diff vuoto non dichiarato in inglese" "$out"; fi
out=$(MAAT_LINGUA=en rs diff --from "$D0" --to "$D1" --paths-file "$WORK/dempty" --out "$WORK/x.diff" 2>&1)
if has "$out" '^review-surface: paths-file empty: no path to show$' && ! has "$out" 'nessun path'; then ok "en: errore in inglese col prefisso review-surface:"; else ko "en: errore non in inglese" "$out"; fi

echo "1.7.0. una cartella nuova non tracciata: i suoi file uno per uno, mai la cartella (touched.txt, diff della taglia)"
N0=$(rs tree)
mkdir -p newdir; printf 'x = 1\n' > newdir/x.py; printf 'y = 2\n' > newdir/y.py
out=$(rs snapshot); N1=$(field "$out" Tree)
if has "$out" $'^  A\tnewdir/x.py$' && has "$out" $'^  A\tnewdir/y.py$'; then ok "snapshot: newdir/x.py e newdir/y.py, uno per uno"; else ko "snapshot: i file della cartella nuova mancano" "$out"; fi
if has "$out" $'^  A\tnewdir/?$'; then ko "snapshot: la cartella al posto dei file" "$out"; else ok "controprova: nessuna riga per la cartella sola"; fi
tl=$(git diff --name-only --no-renames "$N0" "$N1")
if [ "$tl" = $'newdir/x.py\nnewdir/y.py' ]; then ok "touched (diff fra i due tree, come run-phase.sh): i due file"; else ko "touched: atteso newdir/x.py e newdir/y.py" "$tl"; fi
printf 'newdir/x.py\n' > "$WORK/dnew"
rs diff --from "$N0" --to "$N1" --paths-file "$WORK/dnew" --out "$WORK/n.diff" > /dev/null
if grep -q '^diff --git a/newdir/x.py b/newdir/x.py$' "$WORK/n.diff" && grep -q '^+x = 1$' "$WORK/n.diff" && ! grep -q 'newdir/y.py' "$WORK/n.diff"; then ok "diff: il file nuovo nominato, con le sue righe"; else ko "diff del file nuovo" "$(cat "$WORK/n.diff")"; fi
rm -rf newdir

echo "1.9.3 (S4). check --surface-base, --current-tree, --prev-file: la base dell'anello, il tree finale, i file degli anelli precedenti"
# Repo of its own: base B (commit), P = B + a.py changed (the «post-tree» of the previous ring), T = P + b.py changed
R5=$(mktemp -d) || exit 2; trap 'rm -rf "$WORK" "$PF" "${XFILE:-}" "$R5"' EXIT
cd "$R5" || exit 2
git init -q .; git config user.email t@t; git config user.name t; git config core.autocrlf false
printf 'a\n' > a.py; printf 'b\n' > b.py; git add -A; git commit -qm init; B5=$(git rev-parse HEAD)
printf 'a-anello1\n' > a.py; P5=$(rs tree)
printf 'b-anello2\n' > b.py; T5=$(rs tree)
printf 'b.py\n' > "$R5/.git/scope-b"; printf 'a.py\n' > "$R5/.git/scope-a"; printf 'a.py\nb.py\n' > "$R5/.git/scope-ab"
printf 'a.py\n' > "$R5/.git/prev-a"
out=$(rs check --base "$B5" --tree "$T5" --paths-file "$R5/.git/scope-b")
if has "$out" '^Status: STALE$' && has "$out" $'^  NEW-SURFACE\ta.py$'; then ok "senza opzioni: a.py (anello precedente) e' NEW-SURFACE, come oggi"; else ko "senza opzioni: atteso STALE con NEW-SURFACE a.py" "$out"; fi
out=$(rs check --base "$B5" --tree "$T5" --paths-file "$R5/.git/scope-b" --surface-base "$P5")
if has "$out" '^Status: FRESH$'; then ok "--surface-base P: la superficie parte dalla base dell'anello, FRESH"; else ko "--surface-base: atteso FRESH" "$out"; fi
printf 'a-dopo\n' > a.py
out=$(rs check --base "$B5" --tree "$T5" --paths-file "$R5/.git/scope-b" --surface-base "$P5")
if has "$out" '^Status: STALE$' && has "$out" $'^  NEW-SURFACE\ta.py$'; then ok "  controprova: a.py cambiato dopo la base dell'anello → STALE, NEW-SURFACE a.py"; else ko "--surface-base: a.py cambiato dopo P non visto" "$out"; fi
out=$(rs check --base "$B5" --tree "$P5" --paths-file "$R5/.git/scope-a" --current-tree "$P5")
if has "$out" '^Status: FRESH$' && has "$out" "^Current tree: $P5\$"; then ok "--current-tree P: il working tree (a.py cambiato) non conta, FRESH"; else ko "--current-tree: atteso FRESH sul tree dato" "$out"; fi
out=$(rs check --base "$B5" --tree "$P5" --paths-file "$R5/.git/scope-a")
if has "$out" '^Status: STALE$'; then ok "  controprova: senza --current-tree lo stesso check e' STALE"; else ko "senza --current-tree: atteso STALE" "$out"; fi
printf 'b-anello2\n' > b.py; printf 'a-anello1\n' > a.py
out=$(rs check --base "$B5" --tree "$T5" --paths-file "$R5/.git/scope-b" --surface-base 0123456789abcdef0123456789abcdef01234567); rc=$?
if [ $rc -eq 3 ] && has "$out" '^Status: UNKNOWN \(.+\)$'; then ok "--surface-base inesistente: UNKNOWN, exit 3"; else ko "--surface-base inesistente: atteso UNKNOWN exit 3 (rc=$rc)" "$out"; fi
out=$(rs check --base "$B5" --tree "$T5" --paths-file "$R5/.git/scope-b" --current-tree 0123456789abcdef0123456789abcdef01234567); rc=$?
if [ $rc -eq 3 ] && has "$out" '^Status: UNKNOWN \(.+\)$'; then ok "--current-tree inesistente: UNKNOWN, exit 3"; else ko "--current-tree inesistente: atteso UNKNOWN exit 3 (rc=$rc)" "$out"; fi
# --prev-file: T6 = P + a.py changed again + b.py; snapshot (B, T6) with Scope a.py b.py
printf 'a-anello2\n' > a.py; T6=$(rs tree)
out=$(rs check --base "$B5" --tree "$T6" --paths-file "$R5/.git/scope-ab" --surface-base "$P5" --prev-file "$R5/.git/prev-a")
if has "$out" '^Status: STALE$' && has "$out" $'^  NEW-SURFACE\ta.py$'; then ok "--prev-file a.py: file di un anello precedente in Scope e cambiato dopo la base → NEW-SURFACE"; else ko "--prev-file: atteso STALE con NEW-SURFACE a.py" "$out"; fi
out=$(rs check --base "$B5" --tree "$T6" --paths-file "$R5/.git/scope-ab" --surface-base "$P5")
if has "$out" '^Status: FRESH$'; then ok "  controprova: senza --prev-file lo Scope lo nasconde (FRESH)"; else ko "senza --prev-file: atteso FRESH" "$out"; fi
rs check --base "$B5" --tree "$T6" --paths-file "$R5/.git/scope-ab" --prev-file "$R5/.git/prev-a" >/dev/null 2>&1; rc=$?
if [ $rc -eq 2 ]; then ok "--prev-file senza --surface-base: uso, exit 2"; else ko "--prev-file senza --surface-base: atteso exit 2, avuto $rc"; fi
# 1.9.3 (review): --prev-file does not depend on the caller's locale. Mixed-case paths: in C order m/B.py comes before
# m/a.py, a UTF-8 locale that sorts by letter puts them the other way round (comm in that locale on C-sorted input
# misses the match). Ring 1's m/a.py in ring 2's Scope (with ring 2's own m/B.py), changed after the ring's base → NEW-SURFACE.
LOC=""
for l in en_US.UTF-8 en_US.utf8 it_IT.UTF-8 it_IT.utf8 $(locale -a 2>/dev/null | tr -d '\r' | grep -iE '\.utf-?8$' | grep -viE '^(C|POSIX)([._]|$)'); do
  [ "$(printf 'B\na\n' | LC_ALL=$l sort 2>/dev/null | head -1)" = a ] && { LOC=$l; break; }
done
if [ -z "$LOC" ]; then
  echo "  SKIPPED --prev-file nel locale del chiamante: nessun locale UTF-8 che ordini a prima di B (qui l'ordine e' sempre quello di C)"
else
  mkdir -p m; printf 'a-anello1\n' > m/a.py; P7=$(rs tree)
  printf 'b-anello2\n' > m/B.py; printf 'a-dopo\n' > m/a.py; T7=$(rs tree)
  printf 'm/a.py\nm/B.py\n' > "$R5/.git/scope-m"; printf 'm/a.py\n' > "$R5/.git/prev-m"
  out=$(env LC_ALL="$LOC" bash "$SCRIPT" check --base "$B5" --tree "$T7" --paths-file "$R5/.git/scope-m" --surface-base "$P7" --prev-file "$R5/.git/prev-m" 2>&1)
  if has "$out" '^Status: STALE$' && has "$out" $'^  NEW-SURFACE\tm/a.py$'; then ok "--prev-file con LC_ALL=$LOC e percorsi misti (m/a.py, m/B.py): il file dell'anello 1 in Scope cambiato dopo la base → NEW-SURFACE"
  else ko "--prev-file con LC_ALL=$LOC: atteso STALE con NEW-SURFACE m/a.py" "$out"; fi
  # 1.9.3 (CI): the counterproof needs a locale where comm itself, on C-sorted input, misses the match; a sort that puts
  # a before B is not enough (on the Ubuntu runner comm in such a locale still matched m/a.py). Without one: SKIPPED.
  if ! LC_ALL="$LOC" comm -23 <(printf 'm/B.py\nm/a.py\n') <(printf 'm/a.py\n') 2>/dev/null | grep -qx 'm/a.py'; then
    echo "  SKIPPED controprova locale: comm nel locale $LOC trova m/a.py anche su input in ordine C (il mutante qui non sbaglia)"
  else
  MUT7=$(mktemp -d) || exit 2; trap 'rm -rf "$WORK" "$PF" "${XFILE:-}" "$R5" "$MUT7"' EXIT
  cp -r "$HERE/lib" "$MUT7/lib"; sed 's/LC_ALL=C comm /comm /g' "$SCRIPT" > "$MUT7/review-surface.sh"
  if cmp -s "$SCRIPT" "$MUT7/review-surface.sh"; then ko "controprova locale: la mutazione (comm senza LC_ALL=C) non si applica"
  else
    out=$(env LC_ALL="$LOC" bash "$MUT7/review-surface.sh" check --base "$B5" --tree "$T7" --paths-file "$R5/.git/scope-m" --surface-base "$P7" --prev-file "$R5/.git/prev-m" 2>&1)
    # a positive marker of a normal run too (1.9.3, review): a mutant that crashes loses m/a.py as well, and proves nothing
    if has "$out" '^Status: (FRESH|STALE)$' && ! has "$out" $'^  NEW-SURFACE\tm/a.py$'; then ok "  controprova: comm senza LC_ALL=C nel locale $LOC perde m/a.py (rosso), con la riga Status di un run normale"
    else ko "controprova locale: il mutante vede ancora m/a.py, o non ha dato un esito normale (Status:)" "$out"; fi
  fi
  fi
  rm -rf m
fi
# without the new options the output is byte for byte that of 1.9.2 (the script of the tag, when the history is readable)
OLD5=$(mktemp -d) || exit 2; trap 'rm -rf "$WORK" "$PF" "${XFILE:-}" "$R5" "$OLD5"' EXIT
if git -C "$HERE" show v1.9.2:plugins/maat/scripts/review-surface.sh > "$OLD5/review-surface.sh" 2>/dev/null && [ -s "$OLD5/review-surface.sh" ]; then
  cp -r "$HERE/lib" "$OLD5/lib"; diffs=""
  for args in "--tree $T5 --paths-file $R5/.git/scope-b" "--tree $P5 --paths-file $R5/.git/scope-a" \
              "--tree $T6 --paths-file $R5/.git/scope-ab" "--tree $T6 --paths-file $R5/.git/scope-b --exclude-file $R5/.git/scope-a" \
              "--tree 0123456789abcdef0123456789abcdef01234567 --paths-file $R5/.git/scope-b --fingerprint 000000000000"; do
    set -- $args
    n=$(bash "$SCRIPT" check --base "$B5" "$@" 2>&1; echo "rc=$?"); o=$(bash "$OLD5/review-surface.sh" check --base "$B5" "$@" 2>&1; echo "rc=$?")
    [ "$n" = "$o" ] || diffs="$diffs"$'\n'"$args"$'\n'"$(diff <(printf '%s\n' "$o") <(printf '%s\n' "$n"))"
  done
  if [ -z "$diffs" ]; then ok "senza le opzioni nuove: output e uscita identici a v1.9.2"; else ko "senza le opzioni nuove l'output cambia rispetto a v1.9.2" "$diffs"; fi
else
  echo "  SKIPPED confronto con v1.9.2: storia del repository non leggibile qui"
fi
cd "$WORK" || exit 2

echo
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]

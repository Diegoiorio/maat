#!/usr/bin/env bash
# nomi_test.test.sh — tests of nomi_test.py (Maat 1.8.0, D1-bis): the relation between the name of a test in the plan
# and the name of a case of the report (uguale | discendente | antenato | altro), with the separators of the language
# of the test file, and the table SIMBOLO_MANCANTE.
#   bash plugins/maat/scripts/nomi_test.test.sh          (Git Bash or WSL)
#   NT=/path/variant.py bash .../nomi_test.test.sh      # the suite against another copy of the module
# Cases: Go with the space written _, a Go subtest and its folded parent; pytest class and [param]; Rust mod::t;
# vitest describe > it, the full -t name, and a prefix with a space that is NOT a parent; bats «parses a/b» NOT the
# parent of «parses a/b c»; declared separators (separatori_test) that become levels. Counterproof at the end: a copy
# with relazione reduced to equality -> the hierarchical cases red.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
NT=${NT:-$HERE/nomi_test.py}
. "$HERE/python.sh" || true
[ -n "${FIC_PY:-}" ] || { echo "nomi_test.test.sh: nessun Python utilizzabile" >&2; exit 2; }
export PYTHONDONTWRITEBYTECODE=1 PYTHONIOENCODING=utf-8
T=$(mktemp -d) || exit 2
trap 'rm -rf "$T"' EXIT
nat() { cygpath -m "$1" 2>/dev/null || printf '%s' "$1"; }
pass=0 fail=0

# the cases: <expected> TAB <test file> TAB <plan name> TAB <case name> [TAB <vitest segments joined by |>] [TAB <declared separators joined by ,>]
cat > "$T/casi.tsv" <<'EOF'
uguale	m/body_test.go	TestX	m/body_test.go::TestX
discendente	m/body_test.go	TestX	m/body_test.go::TestX/limit_5,_50_bytes
uguale	m/body_test.go	TestX/limit 5, 50 bytes	m/body_test.go::TestX/limit_5,_50_bytes
antenato	m/body_test.go	TestX/limit 5, 50 bytes	m/body_test.go::TestX
altro	m/body_test.go	TestX	m/body_test.go::TestXY/a
altro	m/body_test.go	TestY	m/body_test.go::TestX/TestY_more
uguale	tests/test_core.py	test_uno	tests/test_core.py::test_uno
uguale	tests/test_core.py	tests/test_core.py::test_uno	tests/test_core.py::test_uno
discendente	tests/test_core.py	test_x	tests/test_core.py::test_x[a]
uguale	tests/test_core.py	test_x[a]	tests/test_core.py::test_x[a]
altro	tests/test_core.py	test_x[b]	tests/test_core.py::test_x[a]
discendente	tests/test_core.py	TestC	tests/test_core.py::TestC::test_a
uguale	tests/test_core.py	TestC::test_a	tests/test_core.py::TestC::test_a
antenato	tests/test_core.py	TestC::test_a	tests/test_core.py::TestC
altro	tests/test_core.py	test_x	tests/test_core.py::test_xy
altro	tests/test_core.py	a/b	tests/test_core.py::a
uguale	src/lib.rs	parse::empty	src/lib.rs::parse::empty
discendente	src/lib.rs	parse	src/lib.rs::parse::empty
antenato	src/lib.rs	parse::empty::nested	src/lib.rs::parse::empty
uguale	test/x.bats	parses a/b	test/x.bats::parses a/b
altro	test/x.bats	parses a/b	test/x.bats::parses a/b c
altro	test/x.bats	parses a	test/x.bats::parses a/b
discendente	test/x.bats	parses	test/x.bats::parses[1]
uguale	a.test.ts	describe > it	-	describe|it
uguale	a.test.ts	describe it	-	describe|it
uguale	a.test.ts	it	-	describe|it
discendente	a.test.ts	describe	-	describe|it
discendente	a.test.ts	outer > inner	-	outer|inner|it
antenato	a.test.ts	describe > it > deep	-	describe|it
altro	a.test.ts	parse	-	parse empty
altro	a.test.ts	parse	-	suite|parse empty
altro	a.test.ts	describe	-	other|it
uguale	a.test.ts	foo	-	m|web|foo (web)
altro	a.test.ts	foo	-	m|x|foo (y)
altro	a.test.ts	foo	-	foo (web)
uguale	a.test.ts	m > web > foo	-	m|web|foo (web)
uguale	a.test.ts	m > foo	-	m|web|foo (web)
altro	a.test.ts	x > foo	-	m|web|foo (web)
altro	a.test.ts	m > foo	-	m|web|x|foo (web)
altro	tests/test_core.py	foo	tests/test_core.py::m::web::foo (web)
uguale	t/x.foo	grp/caso	t/x.foo::grp/caso		/
discendente	t/x.foo	grp	t/x.foo::grp/caso		/
altro	t/x.foo	grp	t/x.foo::grp/caso
EOF

cat > "$T/drv.py" <<'EOF'
import importlib.util, sys
sys.dont_write_bytecode = True
s = importlib.util.spec_from_file_location("nomi_test", sys.argv[1]); nt = importlib.util.module_from_spec(s)
s.loader.exec_module(nt)
for n, l in enumerate(open(sys.argv[2], encoding="utf-8").read().splitlines(), 1):
    f = l.split("\t")
    exp, path, piano, caso = f[:4]
    segs = f[4].split("|") if len(f) > 4 and f[4] else None
    dich = f[5].split(",") if len(f) > 5 and f[5] else None
    if segs is not None:
        got = nt.relazione(piano, None, nt.SEP_VITEST, segmenti=segs)
    else:
        got = nt.relazione(piano, caso, nt.separatori(path, dich))
    print("%s\t%s\t%s\t%s" % ("OK" if got == exp else "NO", exp, got, l.replace("\t", " | ")))
print("sep\t%s" % ",".join(nt.separatori("a/b_test.go")))
print("sep\t%s" % ",".join(nt.separatori("a/test_b.py")))
print("sep\t%s" % ",".join(nt.separatori("a/b.rs")))
print("sep\t%s" % ",".join(nt.separatori("a/b.bats")))
print("sep\t%s" % ",".join(nt.separatori("a/b.bats", ["/"])))
print("foglia\t%s" % nt.foglia("TestX/limit 5, 50 bytes", nt.separatori("x_test.go")))
for dich in (["."], ["/", " "], ["/", 5]):   # (final review 1.8.0) a declared separator outside /, ::, [ is refused
    try:
        print("sepko\t%s\t%s" % (",".join(nt.separatori("a/b.bats", dich)), dich))
    except ValueError:
        print("sepko\trifiutato\t%s" % dich)
for t in ("./decode.go:12:3: undefined: MaxDepth", "x.Foo undefined (type T has no field or method MaxDepth)",
          "error[E0425]: cannot find value `depth`", "src/a.test.ts: SyntaxError: The requested module does not provide an export named 'MaxDepth'",
          "error TS2305: Module has no exported member", "ImportError: cannot import name 'max_depth' from 'app'",
          "AttributeError: module 'app' has no attribute 'max_depth'", "error: cannot find symbol", "SyntaxError: invalid syntax",
          "assert 2 == 1"):
    r = nt.simbolo_mancante(t)
    print("simbolo\t%s\t%s" % (r[0] if r else "-", t))
r = nt.simbolo_mancante("MYERR: nope", ["MYERR"])
print("simbolo\t%s\textra" % (r[0] if r else "-"))
for piano, segs in (("foo", ["m", "web", "foo (web)"]), ("m > web > foo", ["m", "web", "foo (web)"]), ("foo", ["m", "x", "foo (y)"]),
                    ("m > foo", ["m", "web", "foo (web)"]), ("x > foo", ["m", "web", "foo (web)"]),
                    ("m > foo", ["m", "web", "x", "foo (web)"]), ("r > m > foo", ["r", "m", "node", "foo (node)"])):
    try:
        print("variante\t%s\t%s" % (nt.variante(piano, segs), piano))
    except AttributeError:
        print("variante\tASSENTE\t%s" % piano)
# 1.9.4 (review): the variants only in a matrix: no literal case of the name, at least two distinct variants
for k, piano, casi in (("due", "foo", [["m", "web", "foo (web)"], ["m", "node", "foo (node)"]]),
                       ("letterale", "foo", [["m", "foo"], ["m", "web", "foo (web)"], ["m", "node", "foo (node)"]]),
                       ("una", "foo", [["m", "foo (m)"]]),
                       ("pieno", "m > foo", [["m", "foo"], ["m", "web", "foo (web)"], ["m", "node", "foo (node)"]]),
                       ("sceglie", "web > foo", [["m", "web", "foo (web)"], ["m", "node", "foo (node)"]]),
                       ("interna", "m > foo", [["m", "web", "foo (web)"], ["m", "node", "foo (node)"]]),
                       ("stringa", "foo", [["m", "web > foo"], ["m", "web", "foo (web)"], ["m", "node", "foo (node)"]])):
    try:
        print("matrice\t%s\t%s" % (k, nt.matrice(piano, casi)))
    except AttributeError:
        print("matrice\t%s\tASSENTE" % k)
# 1.9.4 (review 3): the literal at the level of the string (a title that holds " > " is one segment of the JSON)
for k, piano, segs in (("titolo", "foo", ["", "m", "web > foo"]), ("nome", "web > foo", ["m", "web > foo"]),
                       ("intero", "m > web > foo", ["m", "web > foo"]), ("variante", "foo", ["m", "web > foo (web)"]),
                       ("prefisso", "foo", ["m", "webfoo"]), ("altro", "web > foo", ["x > foo"])):
    try:
        print("letterale\t%s\t%s" % (k, nt.letterale(piano, segs)))
    except AttributeError:
        print("letterale\t%s\tASSENTE" % k)
EOF

esegui() { "$FIC_PY" "$(nat "$T/drv.py")" "$(nat "$1")" "$(nat "$T/casi.tsv")" > "$T/out" 2>&1; }
check() { if eval "$2"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL: $1"; fi; }
esegui "$NT"
check "il modulo si importa e risponde" '[ -s "$T/out" ] && ! grep -q Traceback "$T/out"' || sed 's/^/    /' "$T/out"
while IFS=$'\t' read -r k exp got rest; do
  [ "$k" = OK ] || [ "$k" = NO ] || continue
  check "relazione $exp: $rest" '[ "$k" = OK ] || { echo "    ottenuto: $got"; false; }'
done < <(tr -d '\r' < "$T/out")
o=$(tr -d '\r' < "$T/out")
check "separatori: .go -> /,::" 'printf "%s\n" "$o" | grep -qx "sep	/,::"'
check "separatori: .py -> [,::" 'printf "%s\n" "$o" | sed -n "/^sep/p" | sed -n 2p | grep -qx "sep	\[,::"'
check "separatori: .rs -> solo ::" 'printf "%s\n" "$o" | sed -n "/^sep/p" | sed -n 3p | grep -qx "sep	::"'
check "separatori: .bats -> [,:: (niente /)" 'printf "%s\n" "$o" | sed -n "/^sep/p" | sed -n 4p | grep -qx "sep	\[,::"'
check "separatori dichiarati (separatori_test) al posto di quelli del linguaggio" 'printf "%s\n" "$o" | sed -n "/^sep/p" | sed -n 5p | grep -qx "sep	/,::"'
check "separatori dichiarati fuori da /, ::, [ (., spazio, un numero) -> rifiutati con ValueError (fail-closed)" '[ "$(printf "%s\n" "$o" | grep -c "^sepko	rifiutato	")" = 3 ]'
check "foglia Go: lo spazio scritto _" 'printf "%s\n" "$o" | grep -qx "foglia	limit_5,_50_bytes"'
check "SIMBOLO_MANCANTE: Go undefined e has no field or method" '[ "$(printf "%s\n" "$o" | grep -c "^simbolo	go	")" = 2 ]'
check "SIMBOLO_MANCANTE: Rust E0425, TS export e TS2305, Python import e attributo, Java" 'printf "%s\n" "$o" | grep -q "^simbolo	rust	error\[E0425\]" && [ "$(printf "%s\n" "$o" | grep -c "^simbolo	ts	")" = 2 ] && [ "$(printf "%s\n" "$o" | grep -c "^simbolo	python	")" = 2 ] && printf "%s\n" "$o" | grep -q "^simbolo	java	"'
check "SIMBOLO_MANCANTE: un errore di sintassi qualunque e un asserto non combaciano" 'printf "%s\n" "$o" | grep -qx "simbolo	-	SyntaxError: invalid syntax" && printf "%s\n" "$o" | grep -qx "simbolo	-	assert 2 == 1"'
check "SIMBOLO_MANCANTE: le regex in più (maat.json) estendono la tabella" 'printf "%s\n" "$o" | grep -qx "simbolo	maat.json	extra"'
check "variante (1.9.4, B): foo su m > web > foo (web) = web; il nome intero sceglie la stessa variante" 'printf "%s\n" "$o" | grep -qx "variante	web	foo" && printf "%s\n" "$o" | grep -qx "variante	web	m > web > foo"'
check "variante (1.9.4, B): suffisso che non e un describe del caso = None" 'printf "%s\n" "$o" | grep -qx "variante	None	foo"'
check "variante (1.9.5): describe del piano e poi quello della variante (m > web > foo (web) per m > foo, r > m > node > foo (node) per r > m > foo) = la variante" 'printf "%s\n" "$o" | grep -qx "variante	web	m > foo" && printf "%s\n" "$o" | grep -qx "variante	node	r > m > foo"'
check "variante (1.9.5): describe del piano diverso (x > foo), o un livello in piu tra variante e titolo = None" 'printf "%s\n" "$o" | grep -qx "variante	None	x > foo" && [ "$(printf "%s\n" "$o" | grep -cx "variante	None	m > foo")" = 1 ]'
check "matrice (1.9.5): m > foo con m > web > foo (web) e m > node > foo (node) = vera" 'printf "%s\n" "$o" | grep -qx "matrice	interna	True"'
check "matrice (1.9.4, review): due varianti e nessun caso letterale = vera" 'printf "%s\n" "$o" | grep -qx "matrice	due	True"'
check "matrice (1.9.4, review): il caso letterale nel file (foo accanto alle varianti) = falsa" 'printf "%s\n" "$o" | grep -qx "matrice	letterale	False" && printf "%s\n" "$o" | grep -qx "matrice	pieno	False"'
check "matrice (1.9.4, review 2): il nome che sceglie la variante web col suo describe vede la matrice della foglia = vera" 'printf "%s\n" "$o" | grep -qx "matrice	sceglie	True"'
check "matrice (1.9.4, review 3): un titolo «web > foo» accanto alle varianti e il caso letterale = falsa" 'printf "%s\n" "$o" | grep -qx "matrice	stringa	False"'
check "letterale (1.9.4, review 3): sulla stringa unita da « > », uguale o che finisce con « > » + nome" '[ "$(printf "%s\n" "$o" | grep -cxE "letterale	(titolo|nome|intero)	True|letterale	(variante|prefisso|altro)	False")" = 6 ]'
check "matrice (1.9.4, review): una sola variante (un describe con «foo (m)») = falsa" 'printf "%s\n" "$o" | grep -qx "matrice	una	False"'

# counterproof: relazione reduced to equality -> the descendant and ancestor cases are red
cp "$NT" "$T/mut.py"
"$FIC_PY" - "$(nat "$T/mut.py")" <<'EOF'
import sys
p = sys.argv[1]; s = open(p, encoding="utf-8").read()
a = "    for k in range(0, m - n):   # RELAZIONE-DISCENDENTE"
assert s.count(a) == 1
s = s.replace(a, "    return \"altro\"\n" + a)
open(p, "w", encoding="utf-8").write(s)
EOF
esegui "$T/mut.py"
nno=$(tr -d '\r' < "$T/out" | grep -c "^NO	")
check "controprova: relazione ridotta all uguaglianza -> i casi discendente e antenato rossi" '[ "$nno" -ge 10 ]'
# counterproof: separatori without the check of the declared values -> «.» becomes a level, nothing refused
sed 's/^        if fuori:$/        if False:/' "$NT" > "$T/mut2.py"
esegui "$T/mut2.py"
check "controprova: separatori senza il controllo dei valori dichiarati -> nessun rifiuto (rosso)" '! cmp -s "$NT" "$T/mut2.py" && ! tr -d "\r" < "$T/out" | grep -q "^sepko	rifiutato	"'
# counterproof (1.9.4, B): relazione without RELAZIONE-VARIANTE -> the variant of the matrix is «altro» again
sed '/^    if varianti and segmenti is not None and _variante(P, C) is not None:   # RELAZIONE-VARIANTE$/,+1d' "$NT" > "$T/mut3.py"
esegui "$T/mut3.py"
check "controprova (1.9.4, B): relazione senza RELAZIONE-VARIANTE -> foo su m > web > foo (web) torna altro (rosso)" '! cmp -s "$NT" "$T/mut3.py" && tr -d "\r" < "$T/out" | grep -q "^NO	uguale	altro	uguale | a.test.ts | foo | - | m|web|foo (web)$"'
# counterproof (1.9.4, review): varianti_file without the literal case (LETTERALE) -> the file with foo is a matrix again
sed 's/^        if relazione(nome_piano, None, SEP_VITEST, segmenti=s, varianti=False) == "uguale" or letterale(nome_piano, s):  # LETTERALE$/        if False:  # LETTERALE/' "$NT" > "$T/mut4.py"
esegui "$T/mut4.py"
check "controprova (1.9.4, review): senza LETTERALE il file con il caso foo torna una matrice (rosso)" '! cmp -s "$NT" "$T/mut4.py" && tr -d "\r" < "$T/out" | grep -qx "matrice	letterale	True"'
sed 's/^    return vs is not None and len(vs) >= 2  # MATRICE$/    return vs is not None  # MATRICE/' "$NT" > "$T/mut5.py"
esegui "$T/mut5.py"
check "controprova (1.9.4, review): senza le due varianti un describe solo con foo (m) torna una matrice (rosso)" '! cmp -s "$NT" "$T/mut5.py" && tr -d "\r" < "$T/out" | grep -qx "matrice	una	True"'
# counterproof (1.9.4, review 3): LETTERALE without the string level -> the title «web > foo» is not seen
sed 's/ or letterale(nome_piano, s):  # LETTERALE$/:  # LETTERALE/' "$NT" > "$T/mut7.py"
esegui "$T/mut7.py"
check "controprova (1.9.4, review 3): LETTERALE senza il confronto sulla stringa, il titolo «web > foo» torna una matrice (rosso)" '! cmp -s "$NT" "$T/mut7.py" && tr -d "\r" < "$T/out" | grep -qx "matrice	stringa	True"'
sed 's/^        v = variante(leaf\[0\], s)$/        v = variante(nome_piano, s)/' "$NT" > "$T/mut6.py"
esegui "$T/mut6.py"
check "controprova (1.9.4, review 2): con le varianti del nome intero il nome che sceglie la variante non vede la matrice (rosso)" '! cmp -s "$NT" "$T/mut6.py" && tr -d "\r" < "$T/out" | grep -qx "matrice	sceglie	False"'

# counterproof (1.9.5): _variante without VARIANTE-INTERNA -> m > foo on m > web > foo (web) is None again
sed '/^    if k >= 1 and len(C) >= k + 2 and C\[len(C) - 2 - k:len(C) - 2\] == P\[:-1\] and C\[-2\] \\$/,+2d' "$NT" > "$T/mut8.py"
esegui "$T/mut8.py"
check "controprova (1.9.5): _variante senza VARIANTE-INTERNA -> m > foo su m > web > foo (web) torna None (rosso)" '! cmp -s "$NT" "$T/mut8.py" && tr -d "\r" < "$T/out" | grep -qx "variante	None	m > foo" && ! tr -d "\r" < "$T/out" | grep -qx "variante	web	m > foo"'

echo "nomi_test.test.sh: $pass ok, $fail falliti"
[ "$fail" = 0 ]

#!/usr/bin/env bash
# Tests of plan-check.sh. Every check has its GREEN case and its RED COUNTERPROOF: a check
# that cannot turn red looks like coverage and is not.
#   bash plugins/maat/scripts/plan-check.test.sh
set -uo pipefail
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
set -f

HERE=$(cd "$(dirname "$0")" && pwd)
PC=${PC:-$HERE/plan-check.sh}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; fail=0

# expect <expected-code> <expected-pattern-in-output|-> <description> -- command...
expect() {
  local want="$1" pat="$2" desc="$3"; shift 4
  local out code; out=$("$@" 2>&1); code=$?
  if [ "$code" -ne "$want" ]; then echo "FAIL [$desc] uscita $code, attesa $want"; printf '%s\n' "$out" | sed 's/^/    /'; fail=$((fail+1)); return; fi
  if [ "$pat" != "-" ] && ! printf '%s\n' "$out" | grep -qE -- "$pat"; then echo "FAIL [$desc] manca /$pat/"; printf '%s\n' "$out" | sed 's/^/    /'; fail=$((fail+1)); return; fi
  pass=$((pass+1))
}
# refute <pattern> <description> -- command...   (the output must NOT contain the pattern)
refute() {
  local pat="$1" desc="$2"; shift 3
  local out; out=$("$@" 2>&1)
  if printf '%s\n' "$out" | grep -qE -- "$pat"; then echo "FAIL [$desc] presente /$pat/"; printf '%s\n' "$out" | sed 's/^/    /'; fail=$((fail+1)); return; fi
  pass=$((pass+1))
}

# Reference spec: it deliberately contains the real traps — an H2 inside the plan, a
# "Plan status:" inside a code block, a changelog, an implementation review.
spec() {
cat <<'EOF'
# Titolo
## Contesto
Contesto della feature.
## Requisiti funzionali
1. Il filtro `status` va applicato.
## Piano di implementazione
Plan status: DRAFT
Test level: std
Superfici a rischio: permessi, logica-condivisa
### Passi
1. Modificare `modules/api/app/services/foo.py` in `apply_filter()`.
2. Riusare `modules/api/app/services/foo.py` nel router.
3. Nessun effetto su `std` o `true`.
```text
Plan status: APPROVED
esempio documentato dentro un recinto
```
## ⚠️ Nota interna al piano
La H2 qui sopra NON chiude la sezione del piano.
### Piano di test
- caso 1: `test_foo.py::test_filter` rosso se: il filtro e' ignorato
- [pavimento: permessi] `test_perm.py::test_forbidden` rosso se: il 403 sparisce
### Changelog revisione piano
- Giro 1: corretto il path di `apply_filter()`; rimosso `solo_nel_changelog`.
## Review implementazione
Review status: APPROVED
EOF
}
spec > "$T/base.md"

# ── delta ──────────────────────────────────────────────────────────────────────────────────────
expect 1 "baseline assente" "delta: baseline mancante = errore duro" -- bash "$PC" delta "$T/nope.md" "$T/base.md"
expect 1 "diff vuoto" "delta: file identico = errore duro" -- bash "$PC" delta "$T/base.md" "$T/base.md"
sed 's/$/\r/' "$T/base.md" > "$T/crlf.md"
expect 1 "diff vuoto" "delta: sola conversione CRLF = nessun cambiamento" -- bash "$PC" delta "$T/base.md" "$T/crlf.md"
# counterproof: a real changed line produces a range that contains it (line 12)
sed 's/nel router\./nel router e nel job./' "$T/base.md" > "$T/one.md"
expect 0 "range: offset=10 limit=5" "delta: una riga cambiata -> range corretto (+-2)" -- bash "$PC" delta "$T/base.md" "$T/one.md"
# xref: the path of the changed line also appears on line 11 (outside the range? no: inside the +-2). I use a change on line 22.
sed 's/rosso se: il filtro e. ignorato/rosso se: `apply_filter()` ignora il filtro/' "$T/base.md" > "$T/x.md"
expect 0 "xref: riga 11 \(apply_filter\(\)\)" "delta: xref trova l'altro uso del simbolo fuori range" -- bash "$PC" delta "$T/base.md" "$T/x.md"
# xref must discard the generic stop-list tokens (std, true) but keep the paths
# (the change is on line 22, far from lines 11-12 that cite the path: inside the +-2 they would not
#  be xref, but part of the range)
sed 's/rosso se: il filtro e. ignorato/rosso se: `std`, `true` o `modules\/api\/app\/services\/foo.py` lo ignorano/' "$T/base.md" > "$T/x2.md"
refute "\((std|true)\)" "delta: xref scarta std/true" -- bash "$PC" delta "$T/base.md" "$T/x2.md"
expect 0 "xref: riga 11 \(modules/api/app/services/foo.py\)" "delta: xref tiene il path" -- bash "$PC" delta "$T/base.md" "$T/x2.md"
# reformatting of the whole file (>90%)
awk '{ print $0 " " }' "$T/base.md" | awk 'BEGIN{for(i=0;i<5;i++) print "riga extra " i} {print}' > "$T/reflow.md"
expect 1 "90%" "delta: diff su quasi tutto il file = errore duro" -- bash "$PC" delta "$T/base.md" "$T/reflow.md"

# ── lint ───────────────────────────────────────────────────────────────────────────────────────
expect 0 "lint: OK" "lint: spec di riferimento pulita (recinto e H2 interna non contano)" -- bash "$PC" lint "$T/base.md"
expect 0 "lint: OK" "lint: identica alla baseline" -- bash "$PC" lint "$T/base.md" --baseline "$T/base.md"
expect 0 "lint: OK" "lint: CRLF indifferente" -- bash "$PC" lint "$T/crlf.md" --baseline "$T/base.md"
sed 's/^Test level: std$/Test level: std\nPlan status: APPROVED/' "$T/base.md" > "$T/dup.md"
expect 1 "'Plan status:' compare 2 volte" "lint: riga di stato duplicata = VIOLAZIONE" -- bash "$PC" lint "$T/dup.md"
grep -v '^Superfici a rischio:' "$T/base.md" | sed 's/\[pavimento: permessi\] //' > "$T/legacy.md"
expect 0 "AVVISO: 'Superfici a rischio:' assente" "lint: riga mancante (legacy) = solo AVVISO, uscita 0" -- bash "$PC" lint "$T/legacy.md"
sed 's/- Giro 1: corretto/Test level: full\n- Giro 1: corretto/' "$T/base.md" > "$T/clog.md"
expect 1 "'Test level:' compare 2 volte" "lint: letterale a inizio riga nel changelog = VIOLAZIONE" -- bash "$PC" lint "$T/clog.md"
sed 's/^Contesto della feature\./Contesto della feature, cambiato./' "$T/base.md" > "$T/above.md"
expect 1 "sezioni della SPEC" "lint: spec sopra il piano modificata = VIOLAZIONE" -- bash "$PC" lint "$T/above.md" --baseline "$T/base.md"
sed 's/^Review status: APPROVED/Review status: NEEDS_CHANGES/' "$T/base.md" > "$T/rev.md"
expect 1 "Review implementazione" "lint: review di implementazione toccata = VIOLAZIONE" -- bash "$PC" lint "$T/rev.md" --baseline "$T/base.md"
sed 's/^Superfici a rischio: permessi, logica-condivisa/Superfici a rischio: permessi, auth/' "$T/base.md" > "$T/voc.md"
expect 1 "superficie sconosciuta 'auth'" "lint: superficie fuori vocabolario = VIOLAZIONE" -- bash "$PC" lint "$T/voc.md"
sed 's/^Superfici a rischio: permessi, logica-condivisa/Superfici a rischio: logica-condivisa/' "$T/base.md" > "$T/pav.md"
expect 1 "non dichiarata" "lint: pavimento su superficie non dichiarata = VIOLAZIONE" -- bash "$PC" lint "$T/pav.md"
sed 's/^Superfici a rischio: permessi, logica-condivisa/Superfici a rischio: permessi, logica-condivisa, dati/; s/\[pavimento: permessi\]/[pavimento: logica-condivisa]/' "$T/base.md" > "$T/pav2.md"
expect 1 "solo per le superfici critiche" "lint: pavimento su superficie non critica = VIOLAZIONE" -- bash "$PC" lint "$T/pav2.md"
sed 's/^- \[pavimento: permessi\].*/&\n- [pavimento: permessi] `test_perm.py::test_other` rosso se: x/' "$T/base.md" > "$T/pav3.md"
expect 1 "piu' di una riga \[pavimento: permessi\]" "lint: due pavimenti sulla stessa superficie = VIOLAZIONE" -- bash "$PC" lint "$T/pav3.md"
# Test plan: at level min 1 line; the [pavimento: line does not count
sed 's/^Test level: std$/Test level: min/' "$T/base.md" > "$T/min.md"
expect 0 "lint: OK" "lint: a min, 1 caso + 1 pavimento = entro il tetto" -- bash "$PC" lint "$T/min.md"
sed 's/^- caso 1:.*/&\n- caso 2: `test_foo.py::test_b` rosso se: y/' "$T/min.md" > "$T/min2.md"
expect 0 "AVVISO: '### Piano di test' ha 2 righe al livello min" "lint: a min, 2 casi = AVVISO (uscita 0)" -- bash "$PC" lint "$T/min2.md"
# [e2e-locator: outside the cap like the floor; at most 2 lines
sed 's/^- caso 1:.*/&\n- [e2e-locator: e2e-6-customer.spec.ts] riga cambiata usata da un locator — rosso se: il testo non combacia/' "$T/min.md" > "$T/mine2e.md"
expect 0 "lint: OK" "lint: a min, 1 caso + 1 pavimento + 1 [e2e-locator: = entro il tetto" -- bash "$PC" lint "$T/mine2e.md"
sed 's/^- caso 1:.*/&\n- e2e-6-customer.spec.ts riga cambiata usata da un locator — rosso se: x/' "$T/min.md" > "$T/mine2e-nomark.md"
expect 0 "righe al livello min" "lint: la stessa riga SENZA marcatore conta nel tetto (controprova)" -- bash "$PC" lint "$T/mine2e-nomark.md"
sed 's/^- caso 1:.*/&\n- [e2e-locator: a.spec.ts] x rosso se: x\n- [e2e-locator: b.spec.ts] y rosso se: y\n- [e2e-locator: c.spec.ts] z rosso se: z/' "$T/base.md" > "$T/e2e3.md"
expect 0 "AVVISO: 3 righe \[e2e-locator: — al massimo 2" "lint: 3 righe [e2e-locator: = AVVISO" -- bash "$PC" lint "$T/e2e3.md"
# without a plan section
head -5 "$T/base.md" > "$T/noplan.md"
expect 1 "nessuna sezione" "lint: spec senza piano = VIOLAZIONE" -- bash "$PC" lint "$T/noplan.md"
# first run: baseline without plan, plan added after ONE BLANK LINE → the spec has not changed
{ head -5 "$T/base.md"; echo; sed -n '6,$p' "$T/base.md" | grep -v '^## Review implementazione' | grep -v '^Review status:'; } > "$T/blank.md"
expect 0 "lint: OK" "lint: riga vuota prima del piano non e' una modifica della spec" -- bash "$PC" lint "$T/blank.md" --baseline "$T/noplan.md"
# counterproof: one word changed in the spec, same scenario → VIOLAZIONE
sed 's/^Contesto della feature\./Contesto cambiato./' "$T/blank.md" > "$T/blank2.md"
expect 1 "sezioni della SPEC" "lint: stessa situazione ma spec toccata = VIOLAZIONE" -- bash "$PC" lint "$T/blank2.md" --baseline "$T/noplan.md"
# backticked surfaces: tolerated
sed 's/^Superfici a rischio: permessi, logica-condivisa/Superfici a rischio: `permessi`, `logica-condivisa`/' "$T/base.md" > "$T/bt.md"
expect 0 "lint: OK" "lint: superfici fra backtick = accettate" -- bash "$PC" lint "$T/bt.md"
sed 's/^Superfici a rischio: permessi, logica-condivisa/Superfici a rischio: nessuna, permessi/' "$T/base.md" > "$T/none.md"
expect 1 "'nessuna' insieme" "lint: 'nessuna' con altre superfici = VIOLAZIONE" -- bash "$PC" lint "$T/none.md"
# a mention of the floor in prose, outside the list of the Piano di test, is not a second floor
sed 's/^La H2 qui sopra NON chiude la sezione del piano\./& Coperto dal [pavimento: permessi] sotto./' "$T/base.md" > "$T/prosa.md"
expect 0 "lint: OK" "lint: [pavimento: citato in prosa non conta" -- bash "$PC" lint "$T/prosa.md"
# declared critical surface without a floor or ⚠️ → AVVISO
sed 's/\[pavimento: permessi\] //' "$T/base.md" > "$T/nopav.md"
expect 0 "AVVISO: superficie critica 'permessi'" "lint: critica senza pavimento ne' ⚠️ = AVVISO" -- bash "$PC" lint "$T/nopav.md"
sed 's/^- caso 1:.*/&\n- ⚠️ Superficie permessi non coperta dai gate al livello std/' "$T/nopav.md" > "$T/warnln.md"
refute "superficie critica 'permessi'" "lint: la riga ⚠️ soddisfa la superficie critica" -- bash "$PC" lint "$T/warnln.md"
# at min, the ⚠️ line does not count in the 1-line cap
grep -v 'test_perm.py::test_forbidden' "$T/warnln.md" | sed 's/^Test level: std$/Test level: min/' > "$T/minwarn.md"
refute "righe al livello min" "lint: a min, 1 caso + riga ⚠️ = entro il tetto" -- bash "$PC" lint "$T/minwarn.md"
# the ⚠️ line applies to the surface it NAMES: a ⚠️ on another surface does not cover 'permessi'
sed 's/^- caso 1:.*/&\n- ⚠️ Superficie contratto-api non coperta dai gate al livello std/' "$T/nopav.md" > "$T/warnother.md"
expect 0 "AVVISO: superficie critica 'permessi'" "lint: ⚠️ su un'altra superficie NON copre la critica" -- bash "$PC" lint "$T/warnother.md"
# waiver: without a reason, or broken across lines → AVVISO (downstream it would look like an obligation)
sed 's/^- ⚠️ Superficie permessi .*/& — statica sufficiente:/' "$T/warnln.md" > "$T/wvoid.md"
expect 0 "AVVISO: riga 22: deroga 'statica sufficiente:' senza motivo" "lint: deroga senza motivo = AVVISO" -- bash "$PC" lint "$T/wvoid.md"
sed 's/^- ⚠️ Superficie permessi .*/& —\n  statica sufficiente: rinomina/' "$T/warnln.md" > "$T/wsplit.md"
expect 0 "AVVISO: riga 22: la deroga continua a capo" "lint: deroga spezzata a capo = AVVISO" -- bash "$PC" lint "$T/wsplit.md"
sed 's/^- ⚠️ Superficie permessi .*/& — statica sufficiente: rinomina di una costante/' "$T/warnln.md" > "$T/waiver.md"
refute "deroga" "lint: controprova, deroga con motivo sulla stessa riga = nessun avviso" -- bash "$PC" lint "$T/waiver.md"

# ── contract ───────────────────────────────────────────────────────────────────────────────────
expect 0 "^Plan status: DRAFT$" "contract: Plan status fuori dal recinto" -- bash "$PC" contract "$T/base.md"
expect 0 "^Test level: std$" "contract: livello" -- bash "$PC" contract "$T/base.md"
expect 0 "^Superfici a rischio: permessi, logica-condivisa$" "contract: superfici" -- bash "$PC" contract "$T/base.md"
expect 0 "^Pavimento: permessi \(riga 22\)$" "contract: pavimento" -- bash "$PC" contract "$T/base.md"
refute "^Obbligo" "contract: con pavimento nessun obbligo" -- bash "$PC" contract "$T/base.md"
expect 0 "^Piano di test: offset=20 limit=3$" "contract: range del Piano di test" -- bash "$PC" contract "$T/base.md"
expect 0 "^Tracciabilità requisiti: assente$" "contract: tracciabilità assente" -- bash "$PC" contract "$T/base.md"
expect 0 "^Obbligo: permessi — né pavimento né ⚠️$" "contract: critica scoperta = obbligo" -- bash "$PC" contract "$T/nopav.md"
expect 0 "^Obbligo: permessi — ⚠️ senza deroga \(riga 22\)$" "contract: ⚠️ senza deroga = obbligo" -- bash "$PC" contract "$T/warnln.md"
expect 0 "^Rischio: riga 22 — ⚠️ Superficie permessi non coperta" "contract: la riga ⚠️ e' anche focus di rischio" -- bash "$PC" contract "$T/warnln.md"
expect 0 "^Obbligo: permessi — né pavimento né ⚠️$" "contract: ⚠️ su un'altra superficie non toglie l'obbligo" -- bash "$PC" contract "$T/warnother.md"
expect 0 "^Statica sufficiente: permessi — rinomina di una costante \(riga 22\)$" "contract: deroga con motivo" -- bash "$PC" contract "$T/waiver.md"
refute "^Obbligo" "contract: controprova, la deroga toglie l'obbligo" -- bash "$PC" contract "$T/waiver.md"
expect 0 "^Obbligo: permessi — ⚠️ senza deroga" "contract: deroga spezzata a capo = ancora obbligo" -- bash "$PC" contract "$T/wsplit.md"
grep -v '^Test level:' "$T/legacy.md" | sed 's/^- caso 1:.*/&\n⚠️ Superficie **schema DB** non coperta dai gate: la migrazione e'"'"' manuale./' > "$T/legacy2.md"
expect 0 "^Test level: legacy \(assente\)$" "contract: livello assente = legacy" -- bash "$PC" contract "$T/legacy2.md"
expect 0 "^Rischio: riga [0-9]+ — ⚠️ Superficie \*\*schema DB\*\*" "contract: riga ⚠️ legacy in prosa riportata" -- bash "$PC" contract "$T/legacy2.md"
refute "^Obbligo" "contract: spec legacy (senza superfici) = nessun obbligo" -- bash "$PC" contract "$T/legacy2.md"
expect 0 "^Test level: legacy \(duplicata: 2\)$" "contract: livello duplicato = legacy" -- bash "$PC" contract "$T/clog.md"
sed 's/^esempio documentato dentro un recinto$/Test level: full/' "$T/base.md" > "$T/fencelvl.md"
expect 0 "^Test level: std$" "contract: un livello dentro un recinto non conta" -- bash "$PC" contract "$T/fencelvl.md"
grep -v '^Test level:' "$T/base.md" | sed 's/^- Giro 1: corretto.*/Test level: full/' > "$T/clogonly_lvl.md"
expect 0 "^Test level: legacy \(assente\)$" "contract: livello solo nel changelog = legacy" -- bash "$PC" contract "$T/clogonly_lvl.md"
sed 's/^3\. Nessun effetto.*/&\n### Tracciabilità requisiti\n| Req | Passi | Verifica |\n| RF1 | 1 | caso 1 |/' "$T/base.md" > "$T/trac.md"
expect 0 "^Tracciabilità requisiti: offset=14 limit=7$" "contract: range della tracciabilità (fino alla H2 successiva)" -- bash "$PC" contract "$T/trac.md"
expect 1 "nessuna sezione" "contract: spec senza piano = uscita 1" -- bash "$PC" contract "$T/noplan.md"

# ── basis: the approval bound to spec and plan ──────────────────────────────────────────────────
expect 0 "^Status: LEGACY$" "basis: nessuna riga Approved basis = LEGACY" -- bash "$PC" basis "$T/base.md"
cur=$(bash "$PC" basis "$T/base.md" | sed -n 's/^Basis: //p')
sed "s/^Superfici a rischio: .*/&\nApproved basis: $cur/" "$T/base.md" > "$T/ab.md"
expect 0 "^Status: FRESH$" "basis: riga scritta con l'impronta attuale = FRESH" -- bash "$PC" basis "$T/ab.md"
sed 's/$/\r/' "$T/ab.md" > "$T/ab-crlf.md"
expect 0 "^Status: FRESH$" "basis: CRLF indifferente" -- bash "$PC" basis "$T/ab-crlf.md"
sed 's/^- Giro 1: corretto.*/&\nMetrica ciclo: giri=1 · esito=approvato/' "$T/ab.md" > "$T/ab-clog.md"
expect 0 "^Status: FRESH$" "basis: solo changelog cambiato = FRESH" -- bash "$PC" basis "$T/ab-clog.md"
sed 's/^Review status: APPROVED/Review status: NEEDS_CHANGES/' "$T/ab.md" > "$T/ab-rev.md"
expect 0 "^Status: FRESH$" "basis: solo review di implementazione cambiata = FRESH" -- bash "$PC" basis "$T/ab-rev.md"
sed 's/^Contesto della feature\./Contesto cambiato./' "$T/ab.md" > "$T/ab-spec.md"
expect 0 "^Status: STALE \(spec\)$" "basis: spec sopra il piano cambiata = STALE (spec)" -- bash "$PC" basis "$T/ab-spec.md"
sed 's/nel router\./nel router e nel job./' "$T/ab.md" > "$T/ab-plan.md"
expect 0 "^Status: STALE \(plan\)$" "basis: corpo del piano cambiato = STALE (plan)" -- bash "$PC" basis "$T/ab-plan.md"
sed 's/^esempio documentato dentro un recinto/esempio cambiato dentro un recinto/' "$T/ab.md" > "$T/ab-fence.md"
expect 0 "^Status: STALE \(plan\)$" "basis: blocco di codice del piano cambiato = STALE (plan)" -- bash "$PC" basis "$T/ab-fence.md"
sed 's/^Contesto della feature\./Contesto cambiato./; s/nel router\./nel job./' "$T/ab.md" > "$T/ab-both.md"
expect 0 "^Status: STALE \(spec, plan\)$" "basis: entrambe cambiate" -- bash "$PC" basis "$T/ab-both.md"
sed 's/^Plan status: DRAFT/Plan status: APPROVED/' "$T/ab.md" > "$T/ab-st.md"
expect 0 "^Status: STALE \(plan\)$" "basis: Plan status fa parte del corpo" -- bash "$PC" basis "$T/ab-st.md"
# a line with a TAB: the change AFTER the TAB must count (awk $4 would stop at the TAB)
printf '%s\n' "# T" "## Piano di implementazione" "Plan status: APPROVED" "- a	b" > "$T/tab.md"
curt=$(bash "$PC" basis "$T/tab.md" | sed -n 's/^Basis: //p')
printf '%s\n' "# T" "## Piano di implementazione" "Plan status: APPROVED" "Approved basis: $curt" "- a	c" > "$T/tab2.md"
expect 0 "^Status: STALE \(plan\)$" "basis: cambio dopo un TAB = STALE" -- bash "$PC" basis "$T/tab2.md"
expect 1 "nessuna sezione" "basis: spec senza piano = uscita 1" -- bash "$PC" basis "$T/noplan.md"
# lint of the line
sed "s/^Approved basis: .*/&\nApproved basis: $cur/" "$T/ab.md" > "$T/ab-dup.md"
expect 1 "'Approved basis:' compare 2 volte" "lint: Approved basis duplicata = VIOLAZIONE" -- bash "$PC" lint "$T/ab-dup.md"
sed 's/^Plan status: DRAFT/Plan status: APPROVED/' "$T/base.md" > "$T/appr-nobasis.md"
expect 0 "AVVISO: piano APPROVED senza riga 'Approved basis:'" "lint: APPROVED senza basis = AVVISO" -- bash "$PC" lint "$T/appr-nobasis.md"
refute "Approved basis" "lint: DRAFT senza basis = nessun avviso" -- bash "$PC" lint "$T/base.md"

# ── delta: the xrefs do not fish in the changelog (it is history, it would use up the 8 slots) ─────────────
sed 's/^- Giro 1: corretto il path di `apply_filter()`; rimosso `solo_nel_changelog`\./&\n- Giro 2: `rosso_unico_token` sistemato./' "$T/base.md" > "$T/cl1.md"
sed 's/^Contesto della feature\./Contesto della feature./; s/^3\. Nessun effetto su `std` o `true`\./3. Nessun effetto su `rosso_unico_token`./' "$T/cl1.md" > "$T/cl2.md"
refute "xref: riga 2[0-9] \(rosso_unico_token\)" "delta: xref non punta al changelog" -- bash "$PC" delta "$T/cl1.md" "$T/cl2.md"

# ── format 2: lint2, gen, route, s2 ─────────────────────────────────────────────────────────────
# A fake repository: the plan paths must exist (first folder) and lint2 searches the real tests.
R="$T/repo"
mkdir -p "$R/modules/api/app/routers" "$R/modules/api/tests" "$R/modules/app/apps/admin/components" \
  "$R/modules/app/apps/admin/tests" "$R/modules/app/apps/admin/e2e/specs" "$R/modules/app/packages/ui" "$R/script"
printf '%s\n' 'def update_goal(user):' '    if not can_edit:' '        raise Forbidden()' > "$R/modules/api/app/routers/goals.py"
printf '%s\n' 'def test_update_denied():' '    assert status == 403' > "$R/modules/api/tests/test_goals.py"
printf '%s\n' '<div data-test="goals-company-bar">Barra</div>' > "$R/modules/app/apps/admin/components/Bar.vue"
printf '%s\n' 'it("bar", () => { expect(w.find("[data-test=goals-company-bar]").exists()).toBe(true) })' > "$R/modules/app/apps/admin/tests/bar.test.ts"
printf '%s\n' 'it("old", () => { expect(w.find("[data-test=goals-old-section]").exists()).toBe(true) })' > "$R/modules/app/apps/admin/tests/old.test.ts"
printf '%s\n' 'test("e2e", async () => { await page.getByText("Vecchio titolo").click() })' > "$R/modules/app/apps/admin/e2e/specs/e2e-6-goals.spec.ts"
export PLAN_CHECK_ROOT="$R"
. "$HERE/python.sh"; export FIC_PY   # a single interpreter for all calls
# pk04b-2: modules, surfaces and migrations come from maat.json (the nuxt-fastapi example); the prep of
# counterproof.sh reads it by importing the reader, with the root of the fake project
mkdir -p "$R/.claude"; cp "$HERE/../examples/nuxt-fastapi.maat.json" "$R/.claude/maat.json"
export MAAT_CONFIG_PY="$HERE/maat-config.py" PROJECT_ROOT="$R"
# the be interpreter (python of the example: .venv312/bin/python, then .venv/bin/python): the second one exists
mkdir -p "$R/modules/api/.venv/bin"; : > "$R/modules/api/.venv/bin/python"
PLUGIN_DIR=$(cd "$HERE/.." && pwd)
mutpc() { # <name> <sed expression> → mutant of plan-check.sh next to lib/maat-paths.sh and the catalog (the plugin from MAAT_ROOT;
  # no driver.py next to it: since S4 a mutant that reaches closed needs FIC_DRIVER_PY, otherwise every ring is open)
  mkdir -p "$T/pcm-$1/lib"; cp "$HERE/lib/maat-paths.sh" "$HERE/lib/maat-msg.sh" "$HERE/lib/messages.tsv" "$T/pcm-$1/lib/"
  cp "$HERE/maat_msg.py" "$T/pcm-$1/"   # 1.4.0: the message catalog and its two readers, next to the mutant
  sed "$2" "$PC" > "$T/pcm-$1/plan-check.sh"; ! cmp -s "$PC" "$T/pcm-$1/plan-check.sh"
}
spec2() {
cat <<'EOF'
# Titolo
## Requisiti funzionali
1. RF1 — un venditore non modifica l'obiettivo.
2. RF2 — la barra compare.
3. RF3 — il testo della barra.
## Piano di implementazione
Plan format: 2
Plan status: DRAFT
Test level: std
Superfici a rischio: permessi, contratto-api
### Decisioni
Il 403 vale per chi non può modificare.
| input | output |
|---|---|
| venditore | 403 |
### File toccati
- `modules/api/app/routers/goals.py`
- `modules/api/tests/test_goals.py`
- `modules/app/apps/admin/components/Bar.vue`
- `modules/app/apps/admin/tests/bar.test.ts`
### Passi
#### Blocco B1 — backend
scrive: `modules/api/app/routers/goals.py`, `modules/api/tests/test_goals.py`
dopo: nessuno

| id | file | modifica | test |
|---|---|---|---|
| P1 | `modules/api/app/routers/goals.py` | `update_goal()`: 403 a chi non può | T1 |
| P2 | `modules/api/tests/test_goals.py` | caso nuovo | T1 |

#### Blocco B2 — frontend
scrive: `modules/app/apps/admin/components/Bar.vue`, `modules/app/apps/admin/tests/bar.test.ts`
dopo: B1

| id | file | modifica | test |
|---|---|---|---|
| P3 | `modules/app/apps/admin/components/Bar.vue` | la barra | T2 |
### Tracciabilità requisiti
| Req | Passi del piano | Verifica |
|---|---|---|
| RF1 | P1, P2 | T1 |
| RF2 | P3 | T2 |
| RF3 | P3 | non verificabile a test: solo testo |
### Stringhe e data-test
| azione | tipo | valore |
|---|---|---|
| aggiunge | data-test | `goals-company-bar` |
### Piano di test
| ID | requisito | file | asserzione | mutazione |
|---|---|---|---|---|
| T1 | RF1 | `modules/api/tests/test_goals.py::test_update_denied` (nuovo) | rosso se: il venditore aggiorna | `modules/api/app/routers/goals.py` · `update_goal` · `if not can_edit:` → `if False:` · rosso se: `assert 200 == 403` |
| T2 | RF2 | `modules/app/apps/admin/tests/bar.test.ts::bar` (nuovo) | rosso se: la barra manca, `expected false to be true` | — |
- [pavimento: permessi] T1
### Changelog revisione piano
- Giro 1: piano iniziale.
EOF
}
spec2 > "$T/f2.md"
# lint2 and the usual lint on the reference format 2 plan
expect 0 "^lint2: OK$" "lint2: piano in formato 2 di riferimento pulito" -- bash "$PC" lint2 "$T/f2.md"
expect 0 "AVVISO: .*goals-company-bar aggiunto dal piano ma gia presente in modules/app/apps/admin/tests/bar.test.ts:1" "lint2: stringa aggiunta gia presente in un test = AVVISO" -- bash "$PC" lint2 "$T/f2.md"
expect 0 "lint: OK" "lint: il formato 2 passa anche il lint di sempre" -- bash "$PC" lint "$T/f2.md"
refute "righe al livello" "lint: in formato 2 intestazione e separatore della tabella non contano nel tetto" -- bash "$PC" lint "$T/f2.md"
# format 1 plan: lint2 and gen do not apply
expect 0 "^lint2: non si applica" "lint2: piano in formato 1 = non si applica (uscita 0)" -- bash "$PC" lint2 "$T/base.md"
refute "VIOLAZIONE" "lint2: formato 1, nessuna violazione" -- bash "$PC" lint2 "$T/base.md"
# requirement without a test (counterproof by mutation: removing the check makes this case green)
sed 's/^| T2 | RF2 |/| T2 | RF1 |/' "$T/f2.md" > "$T/f2-noreq.md"
expect 1 "VIOLAZIONE: riga [0-9]+: requisito RF2 senza test" "lint2: requisito senza test = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-noreq.md"
refute "requisito RF3" "lint2: 'non verificabile a test' esenta il requisito" -- bash "$PC" lint2 "$T/f2-noreq.md"
# file in the steps but not in the list
grep -v '^- `modules/app/apps/admin/components/Bar.vue`$' "$T/f2.md" > "$T/f2-nofile.md"
expect 1 "VIOLAZIONE: riga [0-9]+: passo P3: modules/app/apps/admin/components/Bar.vue non e nella lista ### File toccati" "lint2: file di un passo fuori lista = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-nofile.md"
# test outside a step
sed 's/^| P3 | \(.*\) | T2 |$/| P3 | \1 | — |/' "$T/f2.md" > "$T/f2-nostep.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2 non compare in nessun passo" "lint2: test fuori da un passo = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-nostep.md"
# harness-pt15 (D): an EXISTING non-regression test in the table ("resta verde") stops the cycle at test-red:
# a VIOLAZIONE that explains where it goes. Variants: "rimane verde", "continua a passare", uppercase.
sed 's/^| T2 | RF2 | \(`[^`]*`\) (nuovo) | rosso se: /| T2 | RF2 | \1 | resta verde: /' "$T/f2.md" > "$T/f2-verde.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2: asserzione \"resta verde\": un test esistente di non-regressione non e una riga del Piano di test" "lint2: riga 'resta verde' nel piano di test = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-verde.md"
expect 1 "nota sotto di essa .*non verificabile a test \(invarianza, non dimostrabile rossa\)" "lint2: il messaggio dice dove va il test di non-regressione" -- bash "$PC" lint2 "$T/f2-verde.md"
sed 's/^| T2 | RF2 | \(`[^`]*`\) (nuovo) | rosso se: /| T2 | RF2 | \1 | **Rimane verde** con: /' "$T/f2.md" > "$T/f2-verde2.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2: asserzione \"resta verde\"" "lint2: 'Rimane verde' in grassetto = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-verde2.md"
sed 's/^| T2 | RF2 | \(`[^`]*`\) (nuovo) | rosso se: /| T2 | RF2 | \1 | continua a passare: /' "$T/f2.md" > "$T/f2-verde3.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2: asserzione \"resta verde\"" "lint2: 'continua a passare' = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-verde3.md"
# right form: T2 outside the table, note below, RF2 "non verificabile a test (invarianza, ...)" = clean
grep -v '^| T2 |' "$T/f2.md" | sed -e 's/^| P3 | \(.*\) | T2 |$/| P3 | \1 | — |/' \
  -e 's/^| RF2 | P3 | T2 |$/| RF2 | P3 | non verificabile a test (invarianza, non dimostrabile rossa): la copre il test esistente `bar.test.ts`, nel gate |/' \
  -e 's/^- \[pavimento: permessi\] T1$/Test ESISTENTI di non-regressione (non sono righe del Piano di test): `modules\/app\/apps\/admin\/tests\/bar.test.ts` resta verde (RF2).\n- [pavimento: permessi] T1/' \
  > "$T/f2-verde-ok.md"
expect 0 "^lint2: OK$" "lint2: test di non-regressione nella nota, tracciabilita 'non verificabile a test (invarianza...)' = pulito" -- bash "$PC" lint2 "$T/f2-verde-ok.md"
# "resta verde" INSIDE a red assertion (not at the start) is not a non-regression test
sed 's/^| T2 | RF2 | \(`[^`]*`\) (nuovo) | rosso se: /| T2 | RF2 | \1 (nuovo) | rosso se: il caso vecchio resta verde ma /' "$T/f2.md" > "$T/f2-verde-mid.md"
expect 0 "^lint2: OK$" "lint2: 'resta verde' a meta asserzione = pulito" -- bash "$PC" lint2 "$T/f2-verde-mid.md"
# block without scrive:
awk '!(/^scrive:/ && ++n == 2)' "$T/f2.md" > "$T/f2-noscrive.md"
expect 1 "VIOLAZIONE: riga [0-9]+: blocco B2 senza scrive:" "lint2: blocco senza scrive: = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-noscrive.md"
# step outside a block
sed 's/^#### Blocco B1 — backend$/Blocco B1 — backend/' "$T/f2.md" > "$T/f2-noblock.md"
expect 1 "VIOLAZIONE: riga [0-9]+: passo P1 fuori da un blocco" "lint2: passo fuori da un blocco = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-noblock.md"
# removed string still asserted by an existing test that the plan does not touch
sed 's/^| aggiunge | data-test | `goals-company-bar` |$/&\n| toglie | data-test | `goals-old-section` |/' "$T/f2.md" > "$T/f2-rm.md"
expect 1 "VIOLAZIONE: riga [0-9]+: data-test goals-old-section tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/old.test.ts:1" "lint2: data-test tolto ancora asserito = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-rm.md"
# counterproof: if the plan touches that test, the case is clean again
sed 's/^- `modules\/app\/apps\/admin\/tests\/bar.test.ts`$/&\n- `modules\/app\/apps\/admin\/tests\/old.test.ts`/' "$T/f2-rm.md" > "$T/f2-rm-ok.md"
expect 0 "^lint2: OK$" "lint2: data-test tolto ma il piano tocca il test che lo asserisce = pulito" -- bash "$PC" lint2 "$T/f2-rm-ok.md"
# a removed string asserted by an e2e: the [e2e-locator:] line is needed
sed 's/^| aggiunge | data-test | `goals-company-bar` |$/&\n| toglie | stringa | `Vecchio titolo` |/' "$T/f2.md" > "$T/f2-e2e.md"
expect 1 "stringa Vecchio titolo tolto dal piano ma ancora asserito da modules/app/apps/admin/e2e/specs/e2e-6-goals.spec.ts:1" "lint2: stringa tolta asserita da un e2e = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-e2e.md"
sed 's/^- \[pavimento: permessi\] T1$/&\n- [e2e-locator: e2e-6-goals.spec.ts] il titolo cambia rosso se: il locator non trova il testo/' "$T/f2-e2e.md" > "$T/f2-e2e-ok.md"
expect 0 "^lint2: OK$" "lint2: con la riga [e2e-locator:] dello spec = pulito" -- bash "$PC" lint2 "$T/f2-e2e-ok.md"
# removed strings: only in literals, whole value; absence = AVVISO; waiver with the verificato column
printf '%s\n' "it(\"neg\", () => { expect(text).not.toContain('Attivo'); expect(w.text()).toContain(\"Attivonuovo\") })" > "$R/modules/app/apps/admin/tests/neg.test.ts"
printf '%s\n' "it(\"pos\", () => { expect(w.text()).toContain('Scaduto') })" > "$R/modules/app/apps/admin/tests/pos.test.ts"
strrow() { sed "s/^| aggiunge | data-test | \`goals-company-bar\` |\$/&\n$1/" "$T/f2.md"; }
strrow '| toglie | stringa | `Attivo` |' > "$T/f2-neg.md"
expect 0 "^lint2: OK$" "lint2: stringa tolta solo in un'asserzione di assenza di un file non toccato = pulito" -- bash "$PC" lint2 "$T/f2-neg.md"
expect 0 "AVVISO: riga [0-9]+: stringa Attivo tolto dal piano: modules/app/apps/admin/tests/neg.test.ts:1 lo cita solo in un asserzione di assenza" "lint2: l'asserzione di assenza e' un AVVISO" -- bash "$PC" lint2 "$T/f2-neg.md"
strrow '| toglie | stringa | `Scad` |' > "$T/f2-sub.md"
expect 0 "^lint2: OK$" "lint2: sottostringa di una parola piu' lunga = nessun match (controprova: senza il criterio del letterale va rossa)" -- bash "$PC" lint2 "$T/f2-sub.md"
refute "Scad" "lint2: sottostringa, nemmeno un AVVISO" -- bash "$PC" lint2 "$T/f2-sub.md"
printf '%s\n' '// colonna "Chiuso" della tabella' "it('mostra lo stato Chiuso', () => { expect(1).toBe(1) })" > "$R/modules/app/apps/admin/tests/title.test.ts"
strrow '| toglie | stringa | `Chiuso` |' > "$T/f2-title.md"
refute "Chiuso" "lint2: titolo di un test e commento non sono asserzioni = nessun match" -- bash "$PC" lint2 "$T/f2-title.md"
# real absence versus presence (2nd review): .not.toBeNull() and data-test selectors require the element to exist
printf '%s\n' "it(\"p\", () => { expect(w.find('[data-test=\"goals-contrib-total\"]').element.closest('.x')).not.toBeNull() })" > "$R/modules/app/apps/admin/tests/presence.test.ts"
strrow '| toglie | data-test | `goals-contrib-total` |' > "$T/f2-nn.md"
expect 1 "VIOLAZIONE: riga [0-9]+: data-test goals-contrib-total tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/presence.test.ts:1" "lint2: .not.toBeNull() afferma la presenza = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-nn.md"
printf '%s\n' "it(\"s\", () => { expect(w.find('[data-test=\"goals-sel-x\"]').text()).not.toContain('y') })" > "$R/modules/app/apps/admin/tests/selector.test.ts"
strrow '| toglie | data-test | `goals-sel-x` |' > "$T/f2-sel.md"
expect 1 "VIOLAZIONE: riga [0-9]+: data-test goals-sel-x tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/selector.test.ts:1" "lint2: data-test nel selettore di un .not.toContain = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sel.md"
printf '%s\n' "it(\"e\", () => { expect(w.find('[data-test=\"goals-gone\"]').exists()).toBe(false) })" > "$R/modules/app/apps/admin/tests/gone.test.ts"
strrow '| toglie | data-test | `goals-gone` |' > "$T/f2-gone.md"
expect 0 "AVVISO: riga [0-9]+: data-test goals-gone tolto dal piano: modules/app/apps/admin/tests/gone.test.ts:1 lo cita solo in un asserzione di assenza" "lint2: exists()).toBe(false) = assenza, AVVISO" -- bash "$PC" lint2 "$T/f2-gone.md"
expect 0 "^lint2: OK$" "lint2: exists()).toBe(false) non blocca" -- bash "$PC" lint2 "$T/f2-gone.md"
# position per literal, and ALL literals of the value (3rd review): a single positive position is enough
printf '%s\n' '    assert "Sospeso" in body and "x" not in body' > "$R/modules/api/tests/test_pos_and_not_in.py"
strrow '| toglie | stringa | `Sospeso` |' > "$T/f2-py1.md"
expect 1 "VIOLAZIONE: riga [0-9]+: stringa Sospeso tolto dal piano ma ancora asserito da modules/api/tests/test_pos_and_not_in.py:1" "lint2: assert \"X\" in body and \"y\" not in body = VIOLAZIONE su X" -- bash "$PC" lint2 "$T/f2-py1.md"
printf '%s\n' '    assert "x" in body and "Revocato" not in body' > "$R/modules/api/tests/test_neg_not_in.py"
strrow '| toglie | stringa | `Revocato` |' > "$T/f2-py2.md"
expect 0 "AVVISO: riga [0-9]+: stringa Revocato tolto dal piano: modules/api/tests/test_neg_not_in.py:1 lo cita solo in un asserzione di assenza" "lint2: \"X\" not in body = assenza, AVVISO" -- bash "$PC" lint2 "$T/f2-py2.md"
printf '%s\n' "it(\"a\", () => { expect(w.get('[data-test=\"save\"]').attributes('disabled')).toBeFalsy() })" > "$R/modules/app/apps/admin/tests/attr.test.ts"
strrow '| toglie | data-test | `save` |' > "$T/f2-attr.md"
expect 1 "VIOLAZIONE: riga [0-9]+: data-test save tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/attr.test.ts:1" "lint2: toBeFalsy() dopo .attributes( sul get = presenza, VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-attr.md"
printf '%s\n' "it(\"b\", () => { expect(a).toContain('Bozza'); expect(b).not.toContain('Bozza') })" > "$R/modules/app/apps/admin/tests/both.test.ts"
strrow '| toglie | stringa | `Bozza` |' > "$T/f2-both.md"
expect 1 "VIOLAZIONE: riga [0-9]+: stringa Bozza tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/both.test.ts:1" "lint2: toContain e .not.toContain sulla stessa riga = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-both.md"
# the positive cases: all VIOLAZIONE
printf '%s\n' "  screen.getByText('Pos1')" "  expect(w).toHaveText('Pos2')" "  await findByTestId('pos-3')" \
  "  expect(w.find('[data-test=\"pos-4\"]').exists()).toBe(true)" "  expect(w.find('[data-test=\"pos-5\"]')).toBeTruthy()" > "$R/modules/app/apps/admin/tests/positives.test.ts"
printf '%s\n' '    assert "Pos6" in body' > "$R/modules/api/tests/test_positives.py"
sed 's/^| aggiunge | data-test | `goals-company-bar` |$/&\n| toglie | stringa | `Pos1` |\n| toglie | stringa | `Pos2` |\n| toglie | data-test | `pos-3` |\n| toglie | data-test | `pos-4` |\n| toglie | data-test | `pos-5` |\n| toglie | stringa | `Pos6` |/' "$T/f2.md" > "$T/f2-positives.md"
expect 1 "stringa Pos1 tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/positives.test.ts:1" "lint2: getByText('X') = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-positives.md"
expect 1 "stringa Pos2 tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/positives.test.ts:2" "lint2: toHaveText('X') = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-positives.md"
expect 1 "data-test pos-3 tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/positives.test.ts:3" "lint2: findByTestId('x') = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-positives.md"
expect 1 "data-test pos-4 tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/positives.test.ts:4" "lint2: exists()).toBe(true) = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-positives.md"
expect 1 "data-test pos-5 tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/positives.test.ts:5" "lint2: toBeTruthy() su un find = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-positives.md"
expect 1 "stringa Pos6 tolto dal piano ma ancora asserito da modules/api/tests/test_positives.py:1" "lint2: assert \"X\" in body = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-positives.md"
printf '%s\n' "  expect(/^x/.test('Riservato')).toBe(true)" > "$R/modules/app/apps/admin/tests/regex.test.ts"
strrow '| toglie | stringa | `Riservato` |' > "$T/f2-re.md"
expect 1 "stringa Riservato tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/regex.test.ts:1" "lint2: /re/.test('X') non e' un titolo di test" -- bash "$PC" lint2 "$T/f2-re.md"
strrow '| toglie | stringa | `Scaduto` |' > "$T/f2-pos.md"
expect 1 "VIOLAZIONE: riga [0-9]+: stringa Scaduto tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/pos.test.ts:1" "lint2: stringa tolta asserita in positivo = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-pos.md"
sed 's/^| azione | tipo | valore |$/| azione | tipo | valore | verificato |/; s/^| toglie | stringa | `Scaduto` |$/| toglie | stringa | `Scaduto` | `modules\/app\/apps\/admin\/tests\/pos.test.ts` — riscritto dal flusso X |/' "$T/f2-pos.md" > "$T/f2-ver.md"
expect 0 "^lint2: OK$" "lint2: la deroga verificato sul file = pulito" -- bash "$PC" lint2 "$T/f2-ver.md"
expect 0 "AVVISO: .*stringa Scaduto tolto dal piano, asserito da modules/app/apps/admin/tests/pos.test.ts:1: deroga verificato \(riscritto dal flusso X\)" "lint2: la deroga resta un AVVISO col motivo" -- bash "$PC" lint2 "$T/f2-ver.md"
sed 's/ — riscritto dal flusso X |$/ |/' "$T/f2-ver.md" > "$T/f2-ver-nowhy.md"
expect 1 "VIOLAZIONE: riga [0-9]+: verificato vuole" "lint2: deroga senza motivo = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-ver-nowhy.md"
sed 's/`modules\/app\/apps\/admin\/tests\/pos.test.ts` — riscritto/`modules\/app\/apps\/admin\/tests\/altro.test.ts` — riscritto/' "$T/f2-ver.md" > "$T/f2-ver-other.md"
expect 1 "VIOLAZIONE: riga [0-9]+: stringa Scaduto tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/pos.test.ts:1" "lint2: una deroga su un altro file non copre questo" -- bash "$PC" lint2 "$T/f2-ver-other.md"
sed 's/`modules\/app\/apps\/admin\/tests\/pos.test.ts` — riscritto/`modules\/app\/apps\/admin\/tests\/nessuno.test.ts` — riscritto/' "$T/f2-ver.md" > "$T/f2-ver-unused.md"
expect 1 "AVVISO: riga [0-9]+: deroga verificato inutilizzata: modules/app/apps/admin/tests/nessuno.test.ts" "lint2: deroga su un file senza match = AVVISO deroga inutilizzata" -- bash "$PC" lint2 "$T/f2-ver-unused.md"
refute "deroga verificato inutilizzata" "lint2: controprova, la deroga usata non e' inutilizzata" -- bash "$PC" lint2 "$T/f2-ver.md"
# malformed mutation, and across different modules
sed 's/ · rosso se: `assert 200 == 403` |$/ |/' "$T/f2.md" > "$T/f2-badmut.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T1: mutazione illeggibile" "lint2: mutazione senza rosso se = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-badmut.md"
# 1.6.1: `cerca` -> `(vuoto)` between backticks would insert the literal text: VIOLAZIONE; without backticks = empty, as before
sed 's/`if not can_edit:` → `if False:`/`if not can_edit:` → `(vuoto)`/' "$T/f2.md" > "$T/f2-vuoto-bt.md"
sed 's/`if not can_edit:` → `if False:`/`if not can_edit:` → (vuoto)/' "$T/f2.md" > "$T/f2-vuoto.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T1: \(vuoto\) va scritto senza backtick: fra backtick è il testo letterale da inserire" "lint2: \`(vuoto)\` fra backtick = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-vuoto-bt.md"
expect 0 - "lint2: (vuoto) senza backtick = ok (sostituzione vuota)" -- bash "$PC" lint2 "$T/f2-vuoto.md"
refute "mutazione|vuoto" "lint2: (vuoto) senza backtick, nessun rilievo sulla mutazione" -- bash "$PC" lint2 "$T/f2-vuoto.md"
expect 1 "VIOLAZIONE: line [0-9]+: test T1: \(empty\) is written without backticks" "en: \`(empty)\` fra backtick = VIOLAZIONE in inglese" -- env MAAT_LINGUA=en bash "$PC" lint2 "$T/f2-vuoto-bt.md"
sed 's/^| T2 | RF2 | \(.*\) | — |$/| T2 | RF2 | \1 | `modules\/api\/app\/routers\/goals.py` · `update_goal` · `raise Forbidden()` → (vuoto) · rosso se: `expected` |/' "$T/f2.md" > "$T/f2-cross.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2: file e test in moduli diversi" "lint2: mutazione backend osservata da un test frontend = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-cross.md"
# pk04b-2: the Python of plan-check.sh REALLY uses the reader (MAAT_CONFIG_PY), not a copy of the rules: with a
# maat-config.py whose modulo_di puts every file in fe, the backend mutation observed by the frontend test is no longer
# across different modules. Counterproof: runner() again with hard-wired ADMIN/API => the violation stays, the case is red.
mkdir -p "$T/mcx/scripts"; cp -r "$HERE/../schemas" "$HERE/../profiles" "$T/mcx/"
sed 's/^    return instrada(r, percorso)$/    return ("fe", "radice")/' "$HERE/maat-config.py" > "$T/mcx/scripts/maat-config.py"
lettore_ok() { local o   # the exit code first, then grep: with pipefail the exit 1 of lint2 would invert the result
  ! cmp -s "$HERE/maat-config.py" "$T/mcx/scripts/maat-config.py" || return 1
  o=$(MAAT_CONFIG_PY="$T/mcx/scripts/maat-config.py" "$@" lint2 "$T/f2-cross.md" 2>&1)
  ! printf '%s\n' "$o" | grep -q "moduli diversi"; }
lettore_ok bash "$PC" && pass=$((pass+1)) || { echo "FAIL [lint2: il Python legge i moduli dal lettore importato (MAAT_CONFIG_PY)]"; fail=$((fail+1)); }
mutpc cablato '/^def runner(f, tp):$/a\    return "x" if (f.startswith("modules/app/") and tp.startswith("modules/app/apps/admin/")) or (f.startswith("modules/api/") and tp.startswith("modules/api/")) else None' &&
  ! lettore_ok env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-cablato/plan-check.sh" && pass=$((pass+1)) ||
  { echo "FAIL [controprova: con ADMIN/API cablati in runner() il lettore alterato non cambia nulla, il caso deve essere rosso]"; fail=$((fail+1)); }
# open risk: it must name a test of the table
sed 's/^- \[pavimento: permessi\] T1$/&\n- ⚠️ Rischio aperto: la barra lampeggia/' "$T/f2.md" > "$T/f2-risk.md"
expect 1 "VIOLAZIONE: riga [0-9]+: rischio aperto senza un test assegnato" "lint2: rischio aperto senza test = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-risk.md"
sed 's/^- ⚠️ Rischio aperto: la barra lampeggia$/& — T2/' "$T/f2-risk.md" > "$T/f2-risk-ok.md"
expect 0 "^lint2: OK$" "lint2: rischio aperto con il suo test = pulito" -- bash "$PC" lint2 "$T/f2-risk-ok.md"
# 1.8.0 (B10, D3): the probe line of a declassified decision. lint2 [--run-dir <d>] (default <spec>.run): the key must be
# a «declassata:» of a .ripresa REGISTERED in driver.log (driver.py riprese()), Tn a row of the test table, one probe per
# key. lint accepts the new lines (Open decision, Executed proof, the probe).
KS=a1b2c3d4
regrip() { # <run dir> <key> [nolog]: log/01-plan.ripresa declassifying <key>, registered in driver.log unless nolog
  mkdir -p "$1/log"; printf '%s\n' "classe=RIPRENDIBILE" "regola=decisione" "fase=plan" "esito=rilancio" "n=1" "declassata: $2" > "$1/log/01-plan.ripresa"
  if [ "${3:-}" = nolog ]; then : > "$1/driver.log"
  else printf '2026-11-16T10:00:00Z Ripresa: 01-plan · esito=rilancio · n=1 · declassata=%s · sha=%s\n' "$2" "$(sha256sum < "$1/log/01-plan.ripresa" | cut -c1-12)" > "$1/driver.log"; fi
}
SONDA_T1="- ⚠️ Rischio da verificare in test-red: la barra non regge cento obiettivi — sonda: T1 — decisione: $KS — se vera: «too many goals»"
sed "s/^- \[pavimento: permessi\] T1\$/&\n$SONDA_T1/" "$T/f2.md" > "$T/f2-sonda.md"; regrip "$T/f2-sonda.run" $KS
expect 0 "^lint2: OK$" "lint2 sonda: chiave declassata da una ripresa registrata (run dir predefinito <spec>.run) = pulito" -- bash "$PC" lint2 "$T/f2-sonda.md"
cp "$T/f2-sonda.md" "$T/f2-sonda-nr.md"
expect 1 "VIOLAZIONE: riga [0-9]+: sonda sulla decisione $KS senza una ripresa registrata che l'abbia declassata" "lint2 sonda senza .ripresa corrispondente = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sonda-nr.md"
expect 0 "^lint2: OK$" "lint2 --run-dir: il run dir indicato vale al posto di quello predefinito" -- bash "$PC" lint2 "$T/f2-sonda-nr.md" --run-dir "$T/f2-sonda.run"
sed "s/^- \[pavimento: permessi\] T1\$/&\n$SONDA_T1\n${SONDA_T1/sonda: T1/sonda: T2}/" "$T/f2.md" > "$T/f2-sonda2.md"; regrip "$T/f2-sonda2.run" $KS
expect 1 "VIOLAZIONE: riga [0-9]+: seconda sonda sulla decisione $KS" "lint2: seconda sonda sulla stessa chiave = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sonda2.md"
sed "s/^- \[pavimento: permessi\] T1\$/&\n${SONDA_T1/sonda: T1/sonda: T9}/" "$T/f2.md" > "$T/f2-sonda9.md"; regrip "$T/f2-sonda9.run" $KS
expect 1 "VIOLAZIONE: riga [0-9]+: sonda T9 non e' una riga del piano di test" "lint2: sonda su un ID fuori tabella = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sonda9.md"
cp "$T/f2-sonda.md" "$T/f2-sonda-nl.md"; regrip "$T/f2-sonda-nl.run" $KS nolog
expect 1 "VIOLAZIONE: riga [0-9]+: sonda sulla decisione $KS senza una ripresa registrata" "lint2: .ripresa con la chiave ma senza la riga in driver.log (scritto dalla fase) = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sonda-nl.md"
expect 1 "AVVISO: .*01-plan.ripresa non registrato in driver.log: ignorato" "lint2: il .ripresa non registrato e' detto in un AVVISO" -- bash "$PC" lint2 "$T/f2-sonda-nl.md"
# 1.8.0 (B12, D4.4): the red declared on the base is an assertion, never a compilation error (a stub is due)
sed 's/| rosso se: il venditore aggiorna |/| rosso se: `MaxDepth undefined` |/' "$T/f2.md" > "$T/f2-und.md"
expect 1 "VIOLAZIONE: riga [0-9]+: T1: il rosso sulla base è un errore di compilazione \(MaxDepth undefined\)" "lint2: red if «X undefined» = VIOLAZIONE (serve uno stub)" -- bash "$PC" lint2 "$T/f2-und.md"
sed 's/| rosso se: il venditore aggiorna |/| rosso se: `undefined: MaxDepth` |/' "$T/f2.md" > "$T/f2-und2.md"
expect 1 "VIOLAZIONE: riga [0-9]+: T1: il rosso sulla base è un errore di compilazione" "lint2: red if col messaggio del compilatore Go = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-und2.md"
sed 's/| rosso se: il venditore aggiorna |/| rosso se: `want 79, got 0` |/' "$T/f2.md" > "$T/f2-want.md"
expect 0 "^lint2: OK$" "lint2: red if «want 79, got 0» (un'asserzione) = 0 violazioni" -- bash "$PC" lint2 "$T/f2-want.md"
sed 's/| rosso se: il venditore aggiorna |/| rosso se: `expected 3, got undefined` |/' "$T/f2.md" > "$T/f2-gotund.md"
expect 0 "^lint2: OK$" "lint2: «got undefined» (un valore JS) non e' un errore di compilazione" -- bash "$PC" lint2 "$T/f2-gotund.md"
sed 's/| rosso se: il venditore aggiorna |/| rosso se: `Expected undefined to be 3` |/' "$T/f2.md" > "$T/f2-expund.md"
expect 0 "^lint2: OK$" "lint2 (review B12-B13): «Expected undefined to be 3» e' un'asserzione, non un errore di compilazione" -- bash "$PC" lint2 "$T/f2-expund.md"
tgl() { bash "$PC" taglia "$1" 2>&1 | tr -d '\r' | sed "s#$1##g"; }
check_tg=$( [ "$(tgl "$T/f2.md")" = "$(tgl "$T/f2-und.md")" ] && echo uguale )
[ "$check_tg" = uguale ] && pass=$((pass+1)) || { echo "FAIL [taglia (review B12-B13): il rosso «undefined» non cambia la taglia di un piano (lint2 di taglia non lo conta)]"; fail=$((fail+1)); }
if mutpc compila 's/^        if rc_ and run is not None:  # ROSSO-COMPILAZIONE-LINT2.*$/        if False:/'; then
  expect 0 "^lint2: OK$" "controprova: senza il controllo il rosso «undefined» passa lint2 (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-compila/plan-check.sh" lint2 "$T/f2-und.md"
else echo "FAIL [controprova rosso di compilazione: la mutazione non si applica]"; fail=$((fail+1)); fi
# (B10-B11 review) the .ripresa the driver writes for a falsified budget: registered, rule decisione, no declassata:
cp "$T/f2-sonda.md" "$T/f2-sonda-bu.md"; mkdir -p "$T/f2-sonda-bu.run/log"
printf '%s\n' "classe=RIPRENDIBILE" "regola=decisione" "fase=plan" "esito=rilancio" "n=1" > "$T/f2-sonda-bu.run/log/01-plan.ripresa"
printf '2026-11-16T10:00:00Z Ripresa: 01-plan · esito=rilancio · n=1 · declassata=- · sha=%s\n' "$(sha256sum < "$T/f2-sonda-bu.run/log/01-plan.ripresa" | cut -c1-12)" > "$T/f2-sonda-bu.run/driver.log"
expect 1 "VIOLAZIONE: riga [0-9]+: sonda sulla decisione $KS senza una ripresa registrata" "lint2: sonda sulla chiave di un budget falsificato (ripresa registrata senza declassata:) = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sonda-bu.md"
sed "s/^- \[pavimento: permessi\] T1\$/&\n- ⚠️ Rischio da verificare in test-red: la barra non regge — sonda: T1/" "$T/f2.md" > "$T/f2-sonda-f.md"; regrip "$T/f2-sonda-f.run" $KS
expect 1 "VIOLAZIONE: riga [0-9]+: riga di sonda non nella forma" "lint2: riga di sonda incompleta = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2-sonda-f.md"
if mutpc sonda 's/^        elif k not in keys:  # SONDA-SENZA-RIPRESA$/        elif False:/'; then
  expect 0 "^lint2: OK$" "controprova: senza il controllo della ripresa la sonda inventata passa lint2" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-sonda/plan-check.sh" lint2 "$T/f2-sonda-nr.md"
else echo "FAIL [controprova sonda: la mutazione non si applica]"; fail=$((fail+1)); fi
sed "s/^Plan status: .*/&\nOpen decision: proof — the bar cannot hold 100 goals\nExecuted proof: \`python3 -c 'import app'\` → «too many goals»/" "$T/f2-sonda.md" > "$T/f2-sonda-l.md"
expect 0 "lint: OK" "lint: Open decision, Executed proof e la riga di sonda sono righe ammesse" -- bash "$PC" lint "$T/f2-sonda-l.md"
# contract: the format and the open risk lines; format 1 unchanged
expect 0 "^Plan format: 2$" "contract: formato 2 dichiarato in coda" -- bash "$PC" contract "$T/f2.md"
expect 0 "^Rischio: riga [0-9]+ — ⚠️ Rischio aperto: la barra lampeggia — T2$" "contract: il rischio aperto e' un focus di rischio" -- bash "$PC" contract "$T/f2-risk-ok.md"
refute "Plan format" "contract: formato 1, nessuna riga nuova" -- bash "$PC" contract "$T/base.md"

# gen: procedure and mutations.json in the run directory, never in the plan
expect 0 "^mutazioni: 1$" "gen: una mutazione dalla tabella" -- bash "$PC" gen "$T/f2.md"
P2="$T/f2.run/gen/procedura.txt"; MJ="$T/f2.run/counterproof/mutations.json"
expect 0 "^Test level: std$" "gen: livello" -- cat "$P2"
expect 0 "^vitest: tests/bar.test.ts$" "gen: percorsi di vitest-fast.sh relativi ad apps/admin" -- cat "$P2"
expect 0 "^pytest: tests/test_goals.py$" "gen: selettori pytest relativi a modules/api" -- cat "$P2"
# pk04b-2: the commands from the module comandi.test (comando() of maat-config.py), in the command folder, inside WSL
# for the ambiente wsl modules (on Windows), quoted for bash. pk08: outside Windows (Linux) the same lines without WSL,
# in the native form (cd relative to the root, no export of MAAT_CONFIG: the line inherits the environment)
PCWIN=0; case "${OSTYPE:-}:$(uname -s 2>/dev/null)" in *msys*|*cygwin*|*:MINGW*|*:MSYS*|*:CYGWIN*) PCWIN=1 ;; esac
if [ $PCWIN -eq 1 ]; then
expect 0 "^cmd vitest: wsl -- bash -lc 'cd [^ ]*/modules/app/apps/admin && bash '\\\\''[^']*'\\\\''/scripts/test-fast.sh '\\\\''tests/bar.test.ts'\\\\'''$" "gen: comando di test di fe (test-fast.sh del plugin, dalla radice)" -- cat "$P2"
expect 0 "^cmd pytest: wsl -- bash -lc 'cd [^ ]*/modules/api && [^ ]*/modules/api/.venv/bin/python -m pytest -q --junitxml=.*tests-be.junit.xml.* '\\\\''tests/test_goals.py'\\\\'''$" "gen: comando di test di be (python del modulo trovato, --junitxml dichiarato)" -- cat "$P2"
expect 0 "^cmd counterproof: wsl -- bash -lc 'PROJECT_ROOT=[^ ]* bash [^ ]*/scripts/counterproof.sh [^ ]*/f2.run/counterproof/mutations.json'$" "gen: comando della controprova (counterproof.sh del plugin, PROJECT_ROOT)" -- cat "$P2"
else
expect 0 "^cmd vitest: cd modules/app/apps/admin && bash '[^']*'/scripts/test-fast.sh 'tests/bar.test.ts'$" "gen: comando di test di fe, nativo (test-fast.sh del plugin, dalla radice)" -- cat "$P2"
expect 0 "^cmd pytest: cd modules/api && /[^ ]*/modules/api/.venv/bin/python -m pytest -q --junitxml=.*tests-be.junit.xml 'tests/test_goals.py'$" "gen: comando di test di be, nativo (python del modulo trovato, --junitxml dichiarato)" -- cat "$P2"
expect 0 "^cmd counterproof: PROJECT_ROOT=[^ ]* bash /[^ ]*/scripts/counterproof.sh /[^ ]*/f2.run/counterproof/mutations.json$" "gen: comando della controprova, nativo (counterproof.sh del plugin, PROJECT_ROOT)" -- cat "$P2"
refute "^cmd .*wsl" "gen: fuori da Windows nessuna riga passa da WSL" -- cat "$P2"
fi
# review pk04b-2, minor 1: a set MAAT_CONFIG reaches INSIDE WSL also in the test cmd lines (like in_wsl of
# gates.sh and like riga_cp), in WSL form (a path starting with /, not C:/). Counterproof: without the addition
# (mutant) the line starts from the cd, without export
MCR="export MAAT_CONFIG=/[^ ;]*/\\.claude/maat\\.json; cd "
refute "^cmd (vitest|pytest): .*MAAT_CONFIG" "gen: senza MAAT_CONFIG nessun export nelle righe di test" -- cat "$P2"
if [ $PCWIN -eq 0 ]; then
  echo "SALTATO [MAAT_CONFIG dentro WSL nelle righe di test, e la sua controprova]: fuori da Windows nessuna riga passa da WSL"
  refute "^cmd (vitest|pytest): .*MAAT_CONFIG" "gen: fuori da Windows nessun export di MAAT_CONFIG (la riga lo eredita)" -- env MAAT_CONFIG="$R/.claude/maat.json" bash "$PC" gen "$T/f2.md" --run-dir "$T/mc.run"
else
expect 0 "^cmd vitest: wsl -- bash -lc '$MCR" "gen: MAAT_CONFIG dentro WSL nella riga vitest" -- env MAAT_CONFIG="$R/.claude/maat.json" bash "$PC" gen "$T/f2.md" --run-dir "$T/mc.run"
expect 0 "^cmd pytest: wsl -- bash -lc '$MCR" "gen: MAAT_CONFIG dentro WSL nella riga pytest" -- cat "$T/mc.run/gen/procedura.txt"
if mutpc mcfg 's/^    if wsl and os.environ.get("MAAT_CONFIG"):   # outside/    if False:   # MUTANTE outside/'; then
  expect 0 "^cmd vitest: wsl -- bash -lc 'cd " "controprova: senza l'aggiunta di MAAT_CONFIG (mutante) la riga vitest non la porta in WSL" -- env MAAT_ROOT="$PLUGIN_DIR" MAAT_CONFIG="$R/.claude/maat.json" bash "$T/pcm-mcfg/plan-check.sh" gen "$T/f2.md" --run-dir "$T/mc-mut.run"
  refute "^cmd vitest: .*MAAT_CONFIG" "controprova: la riga vitest del mutante non ha MAAT_CONFIG" -- cat "$T/mc-mut.run/gen/procedura.txt"
else echo "FAIL [controprova MAAT_CONFIG: la mutazione non si applica]"; fail=$((fail+1)); fi
fi
# pk08, block A: MAAT_CONFIG relative to the working directory (and with spaces) becomes absolute on entry, in bash, never
# with os.path.abspath of Windows Python: the cp line (and on Windows the cmd line, inside WSL) carries the absolute path,
# not the relative one, which after the cd or inside WSL would no longer be the file. Counterproof: without the normalization
# (mutant) the cp line carries the relative path
mkdir -p "$T/conf con spazi"; cp "$R/.claude/maat.json" "$T/conf con spazi/maat.json"
gen_rel() { # <plan-check.sh> <run dir> [MAAT_ROOT]: gen from the $T folder, with a relative MAAT_CONFIG
  (cd "$T" && export MAAT_CONFIG="conf con spazi/maat.json" && { [ -z "${3:-}" ] || export MAAT_ROOT=$3; } &&
    bash "$1" gen "$T/f2.md" --run-dir "$2" >/dev/null 2>&1); cat "$2/gen/procedura.txt"; }
MCA="MAAT_CONFIG=('\\\\''|')?/[^;']*/conf con spazi/maat\\.json"
expect 0 "^cmd counterproof: .*PROJECT_ROOT=[^ ]* $MCA" "gen: MAAT_CONFIG relativo e con spazi -> assoluto nella riga cp" -- gen_rel "$PC" "$T/rel.run"
case "${OSTYPE:-}:$(uname -s 2>/dev/null)" in
  *msys*|*cygwin*|*:MINGW*|*:MSYS*|*:CYGWIN*)
    expect 0 "^cmd pytest: wsl -- bash -lc 'export $MCA('\\\\''|')?; cd " "gen: MAAT_CONFIG relativo e con spazi -> assoluto (forma WSL) nella riga cmd" -- cat "$T/rel.run/gen/procedura.txt" ;;
  *) echo "SALTATO [MAAT_CONFIG relativo nella riga cmd]: fuori da Windows la riga non esporta MAAT_CONFIG (la eredita)" ;;
esac
if mutpc mcrel 's/^    \/\*|\[A-Za-z\]:\[\/\\\\\]\*) ;;$/    *) ;;   # MUTANTE: nessuna normalizzazione/'; then
  expect 0 "^cmd counterproof: .*MAAT_CONFIG=('\\\\''|')?conf con spazi/maat\\.json" "controprova: senza la normalizzazione (mutante) la riga cp porta il percorso relativo" -- gen_rel "$T/pcm-mcrel/plan-check.sh" "$T/rel-mut.run" "$PLUGIN_DIR"
else echo "FAIL [controprova MAAT_CONFIG relativo: la mutazione non si applica]"; fail=$((fail+1)); fi
# review pk04b-2, minor 7: a {python} by name (python3, first candidate without /) cannot be verified in WSL from here
# (gates.sh looks for it in the WSL PATH): the line declares it in a trailing comment. Counterproof: with the name taken as
# verified (mutant) the comment disappears and the line ends with the quote
"$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8"))
for m in c["moduli"]:
    if m["nome"] == "be":
        m["python"] = ["python3", ".venv/bin/python"]
json.dump(c, open(sys.argv[2], "w", encoding="utf-8"), indent=1)' "$R/.claude/maat.json" "$T/conf-py3.json"
NV="'  # non verificato: python3 cercato nel PATH di WSL solo da gates\\.sh$"
refute "non verificato" "gen: python trovato come file (.venv/bin/python): nessuna dichiarazione" -- cat "$P2"
if [ $PCWIN -eq 0 ]; then   # pk08: without WSL the name is searched in the local PATH, so it is verified (absolute path)
  echo "SALTATO [python per nome «non verificato», e la sua controprova]: fuori da Windows il nome si verifica nel PATH locale"
  expect 0 "^cmd pytest: cd modules/api && /[^ ]*python3 -m pytest .*'$" "gen: python per nome, nativo: risolto a percorso assoluto" -- env MAAT_CONFIG="$T/conf-py3.json" bash "$PC" gen "$T/f2.md" --run-dir "$T/py3.run"
  refute "non verificato" "gen: python per nome, nativo: nessuna dichiarazione" -- cat "$T/py3.run/gen/procedura.txt"
else
expect 0 "^cmd pytest: wsl -- bash -lc '.* python3 -m pytest .*$NV" "gen: python per nome dichiarato non verificato" -- env MAAT_CONFIG="$T/conf-py3.json" bash "$PC" gen "$T/f2.md" --run-dir "$T/py3.run"
if mutpc py3 's/^            return c, False$/            return c, True   # MUTANTE/'; then
  expect 0 "^cmd pytest: wsl -- bash -lc '.* python3 -m pytest .*'$" "controprova: col nome dato per verificato (mutante) la riga non dichiara nulla" -- env MAAT_ROOT="$PLUGIN_DIR" MAAT_CONFIG="$T/conf-py3.json" bash "$T/pcm-py3/plan-check.sh" gen "$T/f2.md" --run-dir "$T/py3-mut.run"
  refute "non verificato" "controprova: nessun «non verificato» nel mutante" -- cat "$T/py3-mut.run/gen/procedura.txt"
else echo "FAIL [controprova python per nome: la mutazione non si applica]"; fail=$((fail+1)); fi
fi
expect 0 "^blocco B2: scrive=modules/app/apps/admin/components/Bar.vue,modules/app/apps/admin/tests/bar.test.ts · dopo=B1$" "gen: blocchi con scrive e dopo" -- cat "$P2"
fpcur=$(bash "$PC" basis "$T/f2.md" | sed -n 's/.*plan \([0-9a-f]*\).*/\1/p')
expect 0 "^Impronta piano: $fpcur$" "gen: impronta del piano" -- cat "$P2"
refute "cmd lint" "gen: lint solo a full" -- cat "$P2"
# mutations.json valid for counterproof.sh: validated by its own prep function (pt05)
CPS="$HERE/counterproof.sh"
awk "/^PY='\$/{f=1;next} f&&/^'\$/{exit} f" "$CPS" > "$T/cp.py"
# 1.4.0: that Python imports the message catalog from MAAT_MSG_PY, as counterproof.sh exports it (native form)
MAAT_MSG_PY=$(cygpath -m "$HERE/maat_msg.py" 2>/dev/null || printf '%s' "$HERE/maat_msg.py"); export MAAT_MSG_PY
# 1.8.0 (D1-bis): and nomi_test.py from NOMI_TEST_PY (only for that Python: plan-check.sh finds its own)
CP_NT=$(cygpath -m "$HERE/nomi_test.py" 2>/dev/null || printf '%s' "$HERE/nomi_test.py")
mkdir -p "$T/cptmp" "$T/cpout"
# prep summary (pk04b-2, block A): groups, runnable entries, absorbed, NOT RUN; the modules in <tmp>/mods
expect 0 "^1 1 0 0$" "gen: mutations.json accettato da counterproof.sh (prep: 1 gruppo, 0 assorbite)" -- env NOMI_TEST_PY="$CP_NT" "$FIC_PY" "$T/cp.py" prep "$MJ" "$R" "$T/cptmp" "$T/cpout"
expect 0 "^be$" "gen: la mutazione e' del modulo be (pytest)" -- cat "$T/cptmp/mods"
expect 0 '"test_id": "modules/api/tests/test_goals.py::test_update_denied"' "gen: test_id pytest = node id" -- cat "$MJ"
expect 0 '"superficie": "permessi"' "gen: la riga [pavimento:] che nomina il test da' la superficie" -- cat "$MJ"
# counterproof of the validator: a list without rosso_se is rejected (exit 64)
printf '%s\n' '[{"id": "T1", "file": "modules/api/app/routers/goals.py", "simbolo": "x", "mutazione": {"cerca": "a", "sostituisci": "b"}, "test": {"percorso": "modules/api/tests/test_goals.py"}}]' > "$T/cpout/bad.json"
expect 64 "rosso_se" "gen: controprova, prep rifiuta una lista malformata" -- env NOMI_TEST_PY="$CP_NT" "$FIC_PY" "$T/cp.py" prep "$T/cpout/bad.json" "$R" "$T/cptmp2" "$T/cpout"
# a frontend mutation: test_id = vitest name, vitest runner
sed 's/^| T2 | RF2 | \(.*\) | — |$/| T2 | RF2 | \1 | `modules\/app\/apps\/admin\/components\/Bar.vue` · `Bar` · `goals-company-bar` → `x` · rosso se: `expected false to be true` |/' "$T/f2.md" > "$T/f2-fe.md"
expect 0 "^mutazioni: 2$" "gen: due mutazioni" -- bash "$PC" gen "$T/f2-fe.md"
expect 0 "^2 2 0 0$" "gen: mutations.json con vitest e pytest accettato da prep" -- env NOMI_TEST_PY="$CP_NT" "$FIC_PY" "$T/cp.py" prep "$T/f2-fe.run/counterproof/mutations.json" "$R" "$T/cptmp3" "$T/cpout"
expect 0 "^fe be $" "gen: le due mutazioni sono dei moduli fe e be" -- bash -c 'tr "\n" " " < "$1"; echo' _ "$T/cptmp3/mods"
expect 0 '"test_id": "bar"' "gen: test_id vitest = nome del test" -- cat "$T/f2-fe.run/counterproof/mutations.json"
# no mutation: the mutations.json generated earlier disappears
sed 's/^\(| T1 | RF1 | .* | rosso se: il venditore aggiorna | \).*$/\1— |/' "$T/f2.md" > "$T/f2-nomut.md"
mkdir -p "$T/f2-nomut.run/counterproof"; cp "$MJ" "$T/f2-nomut.run/counterproof/mutations.json"
expect 0 "^mutazioni: 0$" "gen: nessuna mutazione" -- bash "$PC" gen "$T/f2-nomut.md"
expect 1 - "gen: il mutations.json vecchio e' tolto" -- test -e "$T/f2-nomut.run/counterproof/mutations.json"
expect 1 "VIOLAZIONE: riga [0-9]+: test T1: asserzione senza testo fra backtick e senza mutazione" "lint2: asserzione senza backtick e senza mutazione = VIOLAZIONE (test-red non potrebbe dimostrarla)" -- bash "$PC" lint2 "$T/f2-nomut.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T1: mutazione illeggibile" "gen: riga malformata = uscita 1" -- bash "$PC" gen "$T/f2-badmut.md" --run-dir "$T/badrun"
expect 1 - "gen: con una riga malformata non scrive nulla" -- test -e "$T/badrun/gen/procedura.txt"
expect 0 "^gen: non si applica" "gen: piano in formato 1 = non si applica" -- bash "$PC" gen "$T/base.md" --run-dir "$T/f1run"
expect 1 - "gen: formato 1, nessun file" -- test -e "$T/f1run/gen/procedura.txt"
sed 's/^Test level: std$/Test level: full/' "$T/f2.md" > "$T/f2-full.md"
if [ $PCWIN -eq 1 ]; then
expect 0 "^cmd lint: wsl -- bash -lc 'cd [^ ]*/repo && bash .*/scripts/test-fast.sh --lint '\\\\''modules/app/apps/admin/components/Bar.vue'\\\\'' '\\\\''modules/app/apps/admin/tests/bar.test.ts'\\\\'''$" "gen: a full anche il lint dei file toccati del modulo (comandi.lint di fe)" -- bash "$PC" gen "$T/f2-full.md"
else
expect 0 "^cmd lint: bash '[^']*'/scripts/test-fast.sh --lint 'modules/app/apps/admin/components/Bar.vue' 'modules/app/apps/admin/tests/bar.test.ts'$" "gen: a full anche il lint dei file toccati del modulo, nativo (comandi.lint di fe)" -- bash "$PC" gen "$T/f2-full.md"
fi
# pk04b-2 (maintainer decision, option a): EQUIVALENCE with the previous harness (plan-check.sh at 0eed7b6, hard-wired
# ADMIN/API): same vitest:/pytest:/altri: lists, same mutations.json and, for each cmd line, same type, same
# working directory (hence the same module) and same files in the same order. Allowed differences: the interpreter,
# --junitxml, the quoting style (and the explicit cd: before, vitest-fast.sh started from apps/admin by itself).
OLDPC="$T/pc-old/plan-check.sh"; mkdir -p "$T/pc-old/lib"; cp "$HERE/lib/maat-paths.sh" "$T/pc-old/lib/"
# a copy without .git, or with a history lacking 0eed7b6, has no reference: motivated SKIP, not FAIL (review
# pk04b-2, minor 6). With the commit present, an empty extraction is still a FAIL (below)
EQ_SKIP=0
if ! git -c safe.directory='*' -C "$HERE" rev-parse --git-dir >/dev/null 2>&1; then
  EQ_SKIP=1; echo "SKIP [gen: equivalenza col harness di prima — $HERE non e' in un repository git: nessun riferimento 0eed7b6]"
elif ! git -c safe.directory='*' -C "$HERE" cat-file -e 0eed7b6:plugins/maat/scripts/plan-check.sh 2>/dev/null; then
  EQ_SKIP=1; echo "SKIP [gen: equivalenza col harness di prima — il repository non ha 0eed7b6:plugins/maat/scripts/plan-check.sh]"
else
  git -c safe.directory='*' -C "$HERE" show 0eed7b6:plugins/maat/scripts/plan-check.sh > "$OLDPC" 2>/dev/null
fi
cat > "$T/normcmd.py" <<'EOF'
import re, shlex, sys
proc, root = sys.argv[1], sys.argv[2].replace("\\", "/").rstrip("/")
m = re.match(r"^([A-Za-z]):/(.*)$", root)
radici = [root] + (["/mnt/%s/%s" % (m.group(1).lower(), m.group(2))] if m else [])
PRIMA = {"vitest": "modules/app/apps/admin", "lint": "", "counterproof": ""}   # implicit directory of vitest-fast.sh
def rel(d):
    for r in radici:
        if d == r or d.startswith(r + "/"):
            return d[len(r) + 1:]
    return d
for l in open(proc, encoding="utf-8").read().splitlines():
    if not l.startswith("cmd "):
        if re.match(r"^(vitest|pytest|altri|mutazioni):", l):
            print(l)
        continue
    k, c = l[4:].split(": ", 1)
    t = shlex.split(c)
    if t[:4] == ["wsl", "--", "bash", "-lc"]:
        t = shlex.split(t[4])
    wd = PRIMA.get(k)
    if t[:1] == ["cd"]:
        wd, t = rel(t[1]), t[3:]
    # only the .py/.ts/.vue/.json tokens are kept: the test selectors, the files of the test plans (f2, f2-fe, f2-full
    # touch only .py, .ts and .vue) and mutations.json; interpreter, options and plugin scripts are left out. The lint
    # list is NOT compared by extension and its difference is intended: before it held only the lintable files of
    # modules/app/ (.ts/.tsx/.js/.mjs/.cjs/.vue), now every file of the plan of the module with comandi.lint (as gates.sh does),
    # and test-fast.sh --lint declares the non-lintable extensions SKIPPED. On the test plans the two lists coincide
    f = [x[x.rfind("counterproof/"):] if x.endswith("mutations.json") else x for x in t
         if re.search(r"\.(py|ts|vue|json)$", x) and "/scripts/" not in x and "/script/" not in x]
    print("%s | %s | %s" % (k, wd, " ".join(f)))
EOF
equiv() { # <new plan-check.sh> <spec>: lines that differ from the previous harness (empty = equivalent)
  local s=$2 n a b; n=$(basename "$2" .md)
  env MAAT_ROOT="$PLUGIN_DIR" bash "$OLDPC" gen "$s" --run-dir "$T/eq-old-$n.run" >/dev/null 2>&1 || { echo "harness di prima: gen fallito"; return; }
  env MAAT_ROOT="$PLUGIN_DIR" bash "$1" gen "$s" --run-dir "$T/eq-new-$n.run" >/dev/null 2>&1 || { echo "gen fallito"; return; }
  a=$("$FIC_PY" "$T/normcmd.py" "$T/eq-old-$n.run/gen/procedura.txt" "$R" | tr -d '\r')
  b=$("$FIC_PY" "$T/normcmd.py" "$T/eq-new-$n.run/gen/procedura.txt" "$R" | tr -d '\r')
  diff <(printf '%s\n' "$a") <(printf '%s\n' "$b")
  cmp -s "$T/eq-old-$n.run/counterproof/mutations.json" "$T/eq-new-$n.run/counterproof/mutations.json" || echo "mutations.json diverso"
}
if [ "$EQ_SKIP" = 1 ]; then
  :   # SKIP declared above
elif [ -s "$OLDPC" ]; then
  for s in f2 f2-fe f2-full; do
    d=$(equiv "$PC" "$T/$s.md")
    [ -z "$d" ] && pass=$((pass+1)) || { echo "FAIL [gen: equivalenza col harness di prima su $s.md]"; printf '%s\n' "$d" | sed 's/^/    /'; fail=$((fail+1)); }
  done
  # counterproof: a wrong module for the tests (all in the fe module, as with ADMIN hard-wired for every path) =>
  # the pytest test ends up in a vitest cmd line from apps/admin, the equivalence fails
  if mutpc modsbagliato 's/^        mt, kt = modulo(p)$/        mt, kt = modulo("modules\/app\/apps\/admin\/x.ts")/'; then
    d=$(equiv "$T/pcm-modsbagliato/plan-check.sh" "$T/f2.md")
    [ -n "$d" ] && pass=$((pass+1)) || { echo "FAIL [controprova: col modulo sbagliato l'equivalenza deve fallire]"; fail=$((fail+1)); }
  else echo "FAIL [controprova equivalenza: la mutazione non si applica]"; fail=$((fail+1)); fi
else echo "FAIL [gen: harness di prima (0eed7b6) non estraibile da git]"; fail=$((fail+1)); fi
# quoting: a run dir with spaces stays ONE argument inside wsl -- bash -lc '…' (quotes of espandi re-quoted). The
# line is analysed with bash -n and executed with fake wsl, bash and cd that print the final arguments.
bash "$PC" gen "$T/f2.md" --run-dir "$T/run con spazi" >/dev/null 2>&1
riga_di() { sed -n "s/^cmd $1: //p" "$T/run con spazi/gen/procedura.txt"; }
prova() { ( wsl() { [ "$1" = -- ] && shift; "$@"; }; bash() { if [ "$1" = -lc ]; then eval "$2"; else printf '[%s]\n' "$@"; fi; }
            cd() { printf 'CD[%s]\n' "$1"; }; eval "$1" ) 2>&1; }
o=$(prova "$(riga_di counterproof)")
command bash -n -c "$(riga_di counterproof)" && printf '%s\n' "$o" | grep -qx "\[.*/run con spazi/counterproof/mutations.json\]" && pass=$((pass+1)) ||
  { echo "FAIL [gen: riga counterproof con una run dir con spazi: un solo argomento]"; printf '%s\n' "$o" | sed 's/^/    /'; fail=$((fail+1)); }
o=$(prova "$(riga_di vitest)")
command bash -n -c "$(riga_di vitest)" && printf '%s\n' "$o" | grep -qxE "CD\[(.*/)?modules/app/apps/admin\]" && printf '%s\n' "$o" | grep -qx "\[tests/bar.test.ts\]" && pass=$((pass+1)) ||
  { echo "FAIL [gen: riga vitest: cd e argomenti integri dopo la ri-quotatura]"; printf '%s\n' "$o" | sed 's/^/    /'; fail=$((fail+1)); }

# route (L5): surfaces from the paths, disagreement = full path
expect 0 "^Superfici rilevate: permessi, contratto-api$" "route: un file sotto routers/ = permessi e contratto-api" -- bash "$PC" route "$T/f2.md"
expect 0 "^Percorso: pieno — .*superfici rilevate: permessi, contratto-api" "route: superfici rilevate = percorso pieno" -- bash "$PC" route "$T/f2.md"
refute "^Discordanza" "route: dichiarazione concorde, nessuna discordanza" -- bash "$PC" route "$T/f2.md"
sed 's/^Superfici a rischio: permessi, contratto-api$/Superfici a rischio: nessuna/' "$T/f2.md" > "$T/f2-decl.md"
expect 0 "^Discordanza: rilevata e non dichiarata: permessi, contratto-api$" "route: discordanza con la dichiarazione" -- bash "$PC" route "$T/f2-decl.md"
expect 0 "^Percorso: pieno — .*discordanza con la dichiarazione" "route: discordanza = percorso pieno" -- bash "$PC" route "$T/f2-decl.md"
printf '%s\n' "# T" "## Piano di implementazione" "Plan status: DRAFT" "Test level: min" "Superfici a rischio: nessuna" \
  "1. In \`modules/app/apps/admin/components/Bar.vue\` cambia il testo." > "$T/light.md"
expect 0 "^Percorso: leggero" "route: piano piccolo, nessuna superficie, dichiarazione nessuna = leggero" -- bash "$PC" route "$T/light.md"
# 1.4.0 English twin: the keyword stays (D2), the explanation follows the language
expect 0 "^Percorso: leggero — plan within 150 lines, no migration, no surface detected, declaration consistent$" "en (MAAT_LINGUA=en) route: Percorso: leggero e la spiegazione in inglese" -- env MAAT_LINGUA=en bash "$PC" route "$T/light.md"
expect 0 "^Percorso: pieno — .*mismatch with the declaration" "en (MAAT_LINGUA=en) route: Percorso: pieno e il motivo in inglese" -- env MAAT_LINGUA=en bash "$PC" route "$T/f2-decl.md"
refute "nessuna migrazione|discordanza con|Righe del piano" "en (MAAT_LINGUA=en) route: nessuna spiegazione italiana" -- env MAAT_LINGUA=en bash "$PC" route "$T/f2-decl.md"
sed 's/^1\. In `modules\/app\/apps\/admin\/components\/Bar.vue`/1. In `modules\/app\/packages\/ui\/Bar.vue`/' "$T/light.md" > "$T/light-pkg.md"
expect 0 "^Superfici rilevate: logica-condivisa$" "route: modules/app/packages/ = logica-condivisa" -- bash "$PC" route "$T/light-pkg.md"
sed 's/^1\. In `modules\/app\/apps\/admin\/components\/Bar.vue`/1. In `modules\/app\/apps\/admin\/utils\/adminRouteRoles.ts`/' "$T/light.md" > "$T/light-role.md"
expect 0 "^Superfici rilevate: permessi$" "route: la mappa dei ruoli usata dal middleware = permessi" -- bash "$PC" route "$T/light-role.md"
printf '%s\n' "2. Esegue DELETE FROM goals." >> "$T/light.md"
expect 0 "^Superficie distruttiva: parola chiave DELETE \(piano riga 7\)$" "route: DELETE nel piano = distruttiva" -- bash "$PC" route "$T/light.md"
expect 0 "^Percorso: pieno" "route: distruttiva = percorso pieno" -- bash "$PC" route "$T/light.md"
printf '%s\n' "# T" "## Piano di implementazione" "Plan status: DRAFT" "Superfici a rischio: nessuna" "- \`modules/db/prisma/migrations/20260929_x/migration.sql\`" > "$T/mig.md"
expect 0 "^Migrazione: modules/db/prisma/migrations/20260929_x/migration.sql$" "route: migrazione rilevata" -- bash "$PC" route "$T/mig.md"
printf '%s\n' "diff --git a/modules/api/app/models/goal.py b/modules/api/app/models/goal.py" "+    x.delete()" > "$T/d.diff"
head -6 "$T/light.md" > "$T/light2.md"
expect 0 "^Superfici rilevate: distruttiva, contratto-api$" "route: --diff aggiunge percorsi e parole chiave" -- bash "$PC" route "$T/light2.md" --diff "$T/d.diff"
{ head -5 "$T/light2.md"; for i in $(seq 1 150); do echo "riga $i"; done; } > "$T/long.md"
expect 0 "^Percorso: pieno — piano di 1[0-9][0-9] righe \(oltre 150\)" "route: piano oltre 150 righe = pieno" -- bash "$PC" route "$T/long.md"
# pk04b-2: surfaces and migrations from piano.superfici_critiche and piano.migrazioni of maat.json. Equivalence with the
# previous hard-wired rules (surf_of and is_mig of the harness, copied here as reference): for every path of the corpus
# (one per rule, the exceptions, a neutral path) the same surfaces and the same migration.
"$FIC_PY" -c '
import re, sys
API = "modules/api/"
def surf_of(p):
    q_ = "/" + p
    s = set()
    if "/routers/" in q_:
        s |= {"permessi", "contratto-api"}
    if q_.endswith("/core/security.py") or q_.endswith("/core/context_guard.py"):
        s.add("permessi")
    if not p.startswith(API) and ("/middleware/" in q_ or "/composables/useRole/" in q_
                                  or re.search(r"/utils/(adminRouteRoles|contextlessAdmin|rankingRowAccess)\.ts$", q_)):
        s.add("permessi")
    if q_.endswith("/schema.prisma") or "/prisma/migrations/" in q_ or "/script/migrations/" in q_ or q_.endswith("/services/database.py"):
        s.add("dati")
    if "/models/" in q_ and not p.startswith("modules/app/"):
        s.add("contratto-api")
    if p.startswith("modules/app/packages/") or p.startswith("packages/"):
        s.add("logica-condivisa")
    return s
def is_mig(p):
    q_ = "/" + p
    return q_.endswith("/schema.prisma") or "/prisma/migrations/" in q_ or "/script/migrations/" in q_
VOCAB = ["permessi", "dati", "distruttiva", "contratto-api", "import", "logica-condivisa"]
for p in sys.argv[1:]:
    print("%s|%s|%s" % (p, ", ".join(s for s in VOCAB if s in surf_of(p)) or "nessuna", p if is_mig(p) else "no"))
' modules/api/app/routers/goals.py routers/x.py modules/api/app/core/security.py modules/api/app/core/context_guard.py \
  modules/app/apps/admin/middleware/auth.ts modules/app/apps/admin/composables/useRole/x.ts \
  modules/app/apps/admin/utils/adminRouteRoles.ts modules/app/apps/admin/utils/contextlessAdmin.ts \
  modules/app/apps/admin/utils/rankingRowAccess.ts modules/api/app/middleware/x.py modules/api/app/utils/adminRouteRoles.ts \
  modules/db/prisma/schema.prisma modules/db/prisma/migrations/2026_x/migration.sql script/migrations/x.md \
  modules/api/app/services/database.py modules/api/app/models/goal.py modules/app/apps/admin/models/x.ts \
  modules/app/packages/ui/Bar.vue packages/x/y.ts docs/guida/nota.md | tr -d '\r' > "$T/sup-rif.txt"
sup_eq() { # [MAAT_CONFIG=…] → the corpus lines on which plan-check.sh route differs from the reference
  local p s m e
  while IFS='|' read -r p s m; do
    printf '%s\n' "# T" "## Piano di implementazione" "Plan status: DRAFT" "Superfici a rischio: nessuna" "- \`$p\`" > "$T/sup1.md"
    e=$(bash "$PC" route "$T/sup1.md" 2>&1)
    printf '%s\n' "$e" | grep -qxF "Superfici rilevate: $s" && printf '%s\n' "$e" | grep -qxF "Migrazione: $m" || echo "$p: atteso «$s» e migrazione «$m»"
  done < "$T/sup-rif.txt"
}
[ "$(wc -l < "$T/sup-rif.txt")" -eq 20 ] && d=$(sup_eq) && [ -z "$d" ] && pass=$((pass+1)) ||
  { echo "FAIL [route: superfici e migrazioni di maat.json = le regole di prima, percorso per percorso]"; printf '%s\n' "$d" | sed 's/^/    /'; fail=$((fail+1)); }
# counterproof: without the useRole rule in the example the case composables/useRole/x.ts loses permessi
sed 's#|composables/useRole/|#|#' "$R/.claude/maat.json" > "$T/senza-userole.json"
d=$(MAAT_CONFIG="$T/senza-userole.json" sup_eq)
if ! cmp -s "$R/.claude/maat.json" "$T/senza-userole.json" && [ "$d" = "modules/app/apps/admin/composables/useRole/x.ts: atteso «permessi» e migrazione «no»" ]; then pass=$((pass+1))
else echo "FAIL [controprova: senza la regola useRole l'equivalenza delle superfici deve fallire su composables/useRole/x.ts]"; printf '%s\n' "$d" | sed 's/^/    /'; fail=$((fail+1)); fi
# project without maat.json: no surface from the paths (empty default)
printf '%s\n' "# T" "## Piano di implementazione" "Plan status: DRAFT" "Superfici a rischio: nessuna" "- \`modules/api/app/routers/goals.py\`" > "$T/sup1.md"
expect 0 "^Superfici rilevate: nessuna$" "route: progetto senza maat.json = nessuna superficie dai percorsi" -- env PLAN_CHECK_ROOT="$T/nessun-progetto" bash "$PC" route "$T/sup1.md"

# s2: delta and fresh eyes on the same fingerprint, clean; a rejected finding is not clean
rv() { printf '%s\n' "Impronta piano: $1" "Decision: $2" "Coverage statement: tutto" "Blocking findings:"; [ "$3" = 0 ] || printf '%s\n' "1. Severity: major" "   Claim: x"; printf '%s\n' "Optional findings:" "1. Severity: minor"; }
rv "$fpcur" APPROVED 0 > "$T/d-ok"; rv "$fpcur" APPROVED 0 > "$T/g-ok"; rv "$fpcur" NEEDS_CHANGES 1 > "$T/d-one"
expect 0 "^S2: APPROVA" "s2: delta e gate puliti sulla stessa impronta = APPROVA" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-ok"
expect 0 "^S2: APPROVA — delta and fresh eyes clean on fingerprint [0-9a-f]{12}$" "en (MAAT_LINGUA=en) s2: APPROVA e la spiegazione in inglese" -- env MAAT_LINGUA=en bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-ok"
expect 0 "^S2: RILANCIA — 1 findings rejected: clean means no finding" "en (MAAT_LINGUA=en) s2: RILANCIA e il motivo in inglese" -- env MAAT_LINGUA=en bash "$PC" s2 "$T/f2.md" --delta "$T/d-one" --gate "$T/g-ok" --respinti 1
refute "puliti sull|pulito vuol dire" "en (MAAT_LINGUA=en) s2: nessuna spiegazione italiana" -- env MAAT_LINGUA=en bash "$PC" s2 "$T/f2.md" --delta "$T/d-one" --gate "$T/g-ok" --respinti 1
expect 0 "^S2: RILANCIA — 1 finding respinti" "s2: un delta con un respinto NON approva (regola dei respinti)" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-one" --gate "$T/g-ok" --respinti 1
expect 0 "^S2: CORREGGI — 1 blocker/major" "s2: finding non respinto = CORREGGI" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-one" --gate "$T/g-ok"
rv 000000000000 APPROVED 0 > "$T/g-old"
expect 0 "^S2: IMPRONTA DIVERSA" "s2: gate su un'altra impronta = non approva" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-old"
expect 0 "^S2: IMPRONTA DIVERSA" "s2: piano cambiato dopo il lancio = non approva" -- bash "$PC" s2 "$T/f2-full.md" --delta "$T/d-ok" --gate "$T/g-ok"
{ cat "$T/g-ok"; echo "Blocked on: budget"; } > "$T/g-part"
expect 0 "^S2: RILANCIA — risposta parziale" "s2: risposta parziale = non approva" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-part"
{ cat "$T/g-ok"; echo "Blocked on: none"; } > "$T/g-none"
expect 0 "^S2: APPROVA" "s2: 'Blocked on: none' non e' una risposta parziale" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-none"
rv "$fpcur" STOP_HUMAN_DECISION_REQUIRED 0 > "$T/g-stop"
expect 0 "^S2: STOP" "s2: decisione umana = STOP" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-stop"
expect 2 "respinti" "s2: piu' respinti che finding = errore d'uso" -- bash "$PC" s2 "$T/f2.md" --delta "$T/d-ok" --gate "$T/g-ok" --respinti 1

# ── skeleton (harness-pt12): skeleton below or above the cap, and the full plan within 400 lines ──────────────
expect 0 "^Scheletro: SOTTO IL TETTO" "skeleton: 3 passi, 4 file = sotto il tetto (uscita 0)" -- bash "$PC" skeleton "$T/f2.md"
expect 0 "^Scheletro: SOTTO IL TETTO — the full plan starts from this skeleton$" "en (MAAT_LINGUA=en) skeleton: SOTTO IL TETTO e la spiegazione in inglese" -- env MAAT_LINGUA=en bash "$PC" skeleton "$T/f2.md"
expect 0 "^Steps: 3 \(cap 15\)$" "en (MAAT_LINGUA=en) skeleton: i conteggi in inglese" -- env MAAT_LINGUA=en bash "$PC" skeleton "$T/f2.md"
refute "il piano completo parte|tetto 15" "en (MAAT_LINGUA=en) skeleton: nessuna spiegazione italiana" -- env MAAT_LINGUA=en bash "$PC" skeleton "$T/f2.md"
expect 0 "^Passi: 3 \(tetto 15\)$" "skeleton: conta i passi" -- bash "$PC" skeleton "$T/f2.md"
expect 0 "^File: 4 \(tetto 40\)$" "skeleton: conta i file (File toccati + passi)" -- bash "$PC" skeleton "$T/f2.md"
expect 0 "^Superfici: permessi, contratto-api$" "skeleton: le superfici dichiarate" -- bash "$PC" skeleton "$T/f2.md"
awk '{ print } /^\| P3 \|/ { for (i = 4; i <= 16; i++) printf "| P%d | `modules/app/apps/admin/components/Bar.vue` | x | T2 |\n", i }' "$T/f2.md" > "$T/sk-passi.md"
expect 1 "^Scheletro: SOPRA IL TETTO — passi 16 > 15: proposta di taglio" "skeleton: 16 passi = sopra il tetto (uscita 1)" -- bash "$PC" skeleton "$T/sk-passi.md"
awk '{ print } /^### File toccati$/ { for (i = 1; i <= 37; i++) printf "- `modules/app/apps/admin/components/F%d.vue`\n", i }' "$T/f2.md" > "$T/sk-file.md"
expect 1 "^Scheletro: SOPRA IL TETTO — file 41 > 40" "skeleton: 41 file = sopra il tetto" -- bash "$PC" skeleton "$T/sk-file.md"
awk '{ print } /^### File toccati$/ { for (i = 1; i <= 36; i++) printf "- `modules/app/apps/admin/components/F%d.vue`\n", i }' "$T/f2.md" > "$T/sk-file40.md"
expect 0 "^File: 40 \(tetto 40\)$" "skeleton: controprova, 40 file = ancora sotto" -- bash "$PC" skeleton "$T/sk-file40.md"
awk '{ print } /^Il 403 vale/ { for (i = 1; i <= 400; i++) print "Decisione " i "." }' "$T/f2.md" > "$T/sk-righe.md"
expect 1 "^Scheletro: SOPRA IL TETTO — righe del piano 4[0-9][0-9] > 400" "skeleton: piano completo oltre 400 righe = di nuovo sopra (nessuna deroga)" -- bash "$PC" skeleton "$T/sk-righe.md"
expect 0 "^skeleton: non si applica" "skeleton: piano in formato 1 = non si applica" -- bash "$PC" skeleton "$T/base.md"
sed 's/^# Titolo$/&\nTaglio: rifiutato — 2026-09-29, piano unico/' "$T/sk-passi.md" > "$T/sk-rifiutato.md"
expect 0 "^Scheletro: SOPRA IL TETTO — passi 16 > 15: taglio rifiutato dall utente" "skeleton: taglio rifiutato (riga Taglio:) = sopra il tetto ma nessuno stop (uscita 0)" -- bash "$PC" skeleton "$T/sk-rifiutato.md"
expect 0 "^Taglio: rifiutato — 2026-09-29, piano unico$" "skeleton: la decisione e' riportata" -- bash "$PC" skeleton "$T/sk-rifiutato.md"
sed 's/^# Titolo$/&\n```text\nTaglio: rifiutato — esempio\n```/' "$T/sk-passi.md" > "$T/sk-rif-fence.md"
expect 1 "SOPRA IL TETTO — passi 16 > 15: proposta di taglio" "skeleton: controprova, la riga dentro un recinto non vale" -- bash "$PC" skeleton "$T/sk-rif-fence.md"

# ── split (harness-pt12): every RF and CA of the parent in one and only one child ──────────────────────────────────────
C="$T/catena"; mkdir -p "$C"
printf '%s\n' "# Madre" "## Contesto" "Grande." "## 2. Requisiti funzionali" "### RF1 — uno" "Testo." "### RF2 — due" "- **RF2.1** dettaglio" \
  "### RF3 — tre" "## Criteri di accettazione" "- CA1 — si vede" "- CA2 — si salva" "## Fuori scope" "- RF9 non e' un requisito qui" > "$C/spec-m.md"
kid() { # $1 file, $2 Dipende da, $3 Interfaccia per, then the IDs (RF… or CA…)
  local f=$1 dep=$2 itf=$3 i; shift 3
  { printf '%s\n' "# Figlia" "Dipende da: $dep" "Interfaccia per: $itf" "## Requisiti funzionali"
    for i in "$@"; do case $i in RF*) printf '1. %s — testo\n' "$i" ;; esac; done
    printf '%s\n' "## Criteri di accettazione"
    for i in "$@"; do case $i in CA*) printf -- '- %s — testo\n' "$i" ;; esac; done; } > "$f"
}
kid "$C/spec-m-1-a.md" nessuno '`src/x.py` — api' RF1 RF2 RF2.1 CA1
kid "$C/spec-m-2-b.md" spec-m-1-a nessuna RF3 CA2
expect 0 "^split: OK — 6 ID della madre in 2 figlie" "split: partizione esatta (titoli, voci puntate, CA)" -- bash "$PC" split "$C/spec-m.md" "$C/spec-m-1-a.md" "$C/spec-m-2-b.md"
kid "$C/spec-m-2-b.md" spec-m-1-a nessuna CA2
expect 1 "VIOLAZIONE: RF3 della madre non sta in nessuna figlia \(perso\)" "split: un RF perso = STOP (uscita 1)" -- bash "$PC" split "$C/spec-m.md" "$C/spec-m-1-a.md" "$C/spec-m-2-b.md"
kid "$C/spec-m-2-b.md" spec-m-1-a nessuna RF3 RF1 CA2
expect 1 "VIOLAZIONE: RF1 sta in 2 figlie: spec-m-1-a spec-m-2-b \(duplicato\)" "split: un RF duplicato = STOP" -- bash "$PC" split "$C/spec-m.md" "$C/spec-m-1-a.md" "$C/spec-m-2-b.md"
kid "$C/spec-m-2-b.md" spec-m-1-a nessuna RF3 RF4 CA2
expect 1 "VIOLAZIONE: spec-m-2-b: RF4 non e' un ID della madre" "split: una figlia che aggiunge un requisito = STOP" -- bash "$PC" split "$C/spec-m.md" "$C/spec-m-1-a.md" "$C/spec-m-2-b.md"
kid "$C/spec-m-2-b.md" spec-m-1-a nessuna RF3 CA2; sed -i '/^Dipende da:/d' "$C/spec-m-2-b.md"
expect 1 "VIOLAZIONE: spec-m-2-b: manca la riga 'Dipende da:'" "split: figlia senza Dipende da: = STOP" -- bash "$PC" split "$C/spec-m.md" "$C/spec-m-1-a.md" "$C/spec-m-2-b.md"
kid "$C/spec-m-2-b.md" spec-m-1-a nessuna RF3 CA2
expect 1 "VIOLAZIONE: figlia ripetuta nella catena: spec-m-1-a" "split: la stessa figlia passata due volte = STOP" -- bash "$PC" split "$C/spec-m.md" "$C/spec-m-1-a.md" "$C/spec-m-1-a.md" "$C/spec-m-2-b.md"
expect 1 "almeno due figlie" "split: madre senza riga Figlie: e senza argomenti = STOP" -- bash "$PC" split "$C/spec-m.md"
sed -i 's/^# Madre$/&\nFiglie: spec-m-1-a, spec-m-2-b/' "$C/spec-m.md"
expect 0 "^split: OK" "split: le figlie dalla riga Figlie: della madre" -- bash "$PC" split "$C/spec-m.md"

# ── basis of a child (harness-pt12, L6): parent, previous ring, interface, touched ───────────────────────
G="$T/catrepo"; mkdir -p "$G/src" "$G/wf"
(cd "$G" && git init -q . && git config user.email t@t && git config user.name t && git config core.autocrlf false \
  && printf 'x1\n' > src/x.py && printf 'y1\n' > src/y.py && git add -A && git commit -qm init)
printf '*\n' > "$G/wf/.gitignore"   # 1.9.3 (S4): the specs and run dirs outside the code (closed checks the code)
export PLAN_CHECK_ROOT="$G"
cp "$C/spec-m.md" "$G/wf/spec-m.md"
{ cat "$C/spec-m-1-a.md"; printf '%s\n' "## Piano di implementazione" "Plan status: APPROVED" "1. Cambia \`src/x.py\`."; } > "$G/wf/spec-m-1-a.md"
{ cat "$C/spec-m-2-b.md"; printf '%s\n' "## Piano di implementazione" "Plan status: APPROVED" "Superfici a rischio: nessuna" "1. Usa \`src/x.py:1\` e \`src/z.py::f\`."; } > "$G/wf/spec-m-2-b.md"
B2="$G/wf/spec-m-2-b.md"
expect 0 "^Catena: anello 2/2 di spec-m · precedente spec-m-1-a \(aperto\)$" "basis: la figlia sa di essere l'anello 2 di 2" -- bash "$PC" basis "$B2"
expect 0 "^Basis: spec [0-9a-f]{12} · plan [0-9a-f]{12} · madre [0-9a-f]{12} · prec [0-9a-f]{12}$" "basis: include madre e piano dell'anello precedente" -- bash "$PC" basis "$B2"
refute "^Catena:" "basis: una spec fuori da una catena non cambia" -- bash "$PC" basis "$T/f2.md"
approve() { local c; c=$(bash "$PC" basis "$1" | sed -n 's/^Basis: //p'); sed -i "/^Approved basis:/d; s/^Superfici a rischio: .*/&\nApproved basis: $c/" "$1"; }
approve "$B2"
expect 0 "^Status: FRESH$" "basis: figlia approvata = FRESH" -- bash "$PC" basis "$B2"
sed -i 's/^### RF1 — uno$/### RF1 — uno, cambiato/' "$G/wf/spec-m.md"
expect 0 "^Status: STALE \(madre\)$" "basis: la madre cambia = tutte le figlie STALE" -- bash "$PC" basis "$B2"
sed -i 's/^### RF1 — uno, cambiato$/### RF1 — uno/' "$G/wf/spec-m.md"
sed -i 's/^1\. Cambia `src\/x.py`\.$/1. Cambia `src\/x.py` e `src\/y.py`./' "$G/wf/spec-m-1-a.md"
expect 0 "^Status: STALE \(prec\)$" "basis: il piano dell'anello precedente riaperto = STALE" -- bash "$PC" basis "$B2"
sed -i 's/^1\. Cambia `src\/x.py` e `src\/y.py`\.$/1. Cambia `src\/x.py`./' "$G/wf/spec-m-1-a.md"
expect 0 "^Status: FRESH$" "basis: controprova, piano precedente ripristinato = FRESH" -- bash "$PC" basis "$B2"
# ring 1 closed: review APPROVED + IMPLEMENTED, touched.txt and .post-tree measured
R1="$G/wf/spec-m-1-a.run"; mkdir -p "$R1/log"
printf '%s\n' "## Review implementazione" "Review status: APPROVED" "Feature status: IMPLEMENTED" >> "$G/wf/spec-m-1-a.md"
expect 1 "^Anello: APERTO — nessuna riga Finalize: IMPLEMENTED$" "closed: APPROVED+IMPLEMENTED senza Finalize = aperto (nessun ripiego legacy)" -- bash "$PC" closed "$G/wf/spec-m-1-a.md"
printf '%s\n' "Reviewed snapshot: base aaa · tree bbb" "Finalize: IMPLEMENTED — snapshot 000000000000 — altro · $(date -u +%Y-%m-%dT%H:%M:%SZ)" "" "Scope:" "src/x.py" >> "$G/wf/spec-m-1-a.md"
expect 1 "^Anello: APERTO — Finalize su un altro snapshot" "closed: Finalize su un altro snapshot = aperto" -- bash "$PC" closed "$G/wf/spec-m-1-a.md"
SFP1=$(printf '%s' "base aaa · tree bbb" | sha256sum | cut -c1-12)
sed -i "s/snapshot 000000000000 — altro · .*/snapshot $SFP1 — firmato · 2001-01-01T00:00:00Z/" "$G/wf/spec-m-1-a.md"
mkdir -p "$R1/log"; : > "$R1/log/07-review.jsonl"
expect 1 "^Anello: APERTO — Finalize piu' vecchia dell'ultima review lanciata \(07-review\)" "closed: Finalize piu' vecchia dell'ultima review = aperto" -- bash "$PC" closed "$G/wf/spec-m-1-a.md"
sed -i "s/firmato · 2001-01-01T00:00:00Z/firmato · $(date -u +%Y-%m-%dT%H:%M:%SZ)/" "$G/wf/spec-m-1-a.md"; touch -d '2000-01-01' "$R1/log/07-review.jsonl"
# 1.9.3 (S4): closed also checks the code (driver.py codice): a snapshot that names no real tree is UNKNOWN, so open
expect 1 "^Anello: APERTO — codice dell'anello UNKNOWN dopo la firma" "closed (S4): Finalize fresca ma snapshot illeggibile = aperto" -- bash "$PC" closed "$G/wf/spec-m-1-a.md"
sign1() { # ring 1's review signed on the current working tree (Reviewed snapshot and the fingerprint of its Finalize:)
  local sn; sn="base $(git -C "$G" rev-parse HEAD) · tree $(cd "$G" && bash "$HERE/review-surface.sh" tree)"
  sed -i "s/^Reviewed snapshot: .*/Reviewed snapshot: $sn/; s/^Finalize: IMPLEMENTED — snapshot [0-9a-f]* — /Finalize: IMPLEMENTED — snapshot $(printf '%s' "$sn" | sha256sum | cut -c1-12) — /" "$G/wf/spec-m-1-a.md"; }
printf 'x2\n' > "$G/src/x.py"; sign1
expect 0 "^Anello: CHIUSO$" "closed: Finalize IMPLEMENTED fresca sullo snapshot attuale = chiuso" -- bash "$PC" closed "$G/wf/spec-m-1-a.md"
printf 'y-dopo\n' > "$G/src/y.py"
expect 1 "^Anello: APERTO — codice dell'anello STALE dopo la firma \(src/y.py\)" "closed (S4): un file cambiato dopo la firma (NEW-SURFACE) = aperto" -- bash "$PC" closed "$G/wf/spec-m-1-a.md"
printf 'y1\n' > "$G/src/y.py"
printf 'import sys\nsys.exit(1)\n' > "$T/drv-rotto.py"
expect 1 "^Anello: APERTO — codice dell'anello non verificabile \(driver.py codice: exit 1" "closed (S4): driver che fallisce = aperto" -- env FIC_DRIVER_PY="$(cygpath -m "$T/drv-rotto.py" 2>/dev/null || printf '%s' "$T/drv-rotto.py")" bash "$PC" closed "$G/wf/spec-m-1-a.md"
# no recursion: a driver that records its calls (then runs the real one) is called once, with codice, nothing nested
DRV_REAL=$(cygpath -m "$HERE/driver.py" 2>/dev/null || printf '%s' "$HERE/driver.py")
printf 'import os, runpy, sys\nwith open(os.environ["S4_SPIA"], "a") as f:\n    f.write(" ".join(sys.argv[1:2]) + "\\n")\nsys.argv[0] = %s\nrunpy.run_path(%s, run_name="__main__")\n' "'$DRV_REAL'" "'$DRV_REAL'" > "$T/drv-spia.py"
: > "$T/spia.log"
expect 0 "^Anello: CHIUSO$" "closed (S4): col driver spia la risposta non cambia" -- env S4_SPIA="$(cygpath -m "$T/spia.log" 2>/dev/null || printf '%s' "$T/spia.log")" FIC_DRIVER_PY="$(cygpath -m "$T/drv-spia.py" 2>/dev/null || printf '%s' "$T/drv-spia.py")" bash "$PC" closed "$G/wf/spec-m-1-a.md"
if [ "$(tr -d '\r' < "$T/spia.log")" = codice ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL [closed (S4): nessuna ricorsione, una sola chiamata codice] chiamate: $(tr '\n' ' ' < "$T/spia.log")"; fi
printf 'x2\n' > "$G/src/x.py"; (cd "$G" && git add -A && git write-tree) > "$R1/log/02-implement.post-tree"
printf 'src/y.py\n' > "$R1/touched.txt"
expect 0 "^Status: FRESH$" "L6: anello precedente chiuso, nessun file citato nel suo touched.txt = FRESH" -- bash "$PC" basis "$B2"
printf 'src/x.py\nsrc/y.py\n' > "$R1/touched.txt"
expect 0 "^Status: STALE \(touched: src/x.py\)$" "L6: file citato da k+1 (con :riga) nel touched.txt di k = STALE, giro delta" -- bash "$PC" basis "$B2"
expect 0 "^Basis: .* · interfaccia [0-9a-f]{12}$" "L6: a k chiuso la Basis include l'interfaccia reale" -- bash "$PC" basis "$B2"
approve "$B2"
expect 0 "^Status: FRESH$" "L6: riapprovata dopo il giro delta (interfaccia registrata) = FRESH" -- bash "$PC" basis "$B2"
printf 'x3\n' > "$G/src/x.py"; (cd "$G" && git add -A && git write-tree) > "$R1/log/05-fix.post-tree"; sign1   # S4: the fix is signed again
expect 0 "^Status: STALE \(interfaccia\)$" "L6: interfaccia reale diversa da quella registrata = STALE" -- bash "$PC" basis "$B2"
# the same chain with "Interface for:" in place of "Interfaccia per:" gives the same interface fingerprint
IF1=$(bash "$PC" basis "$B2" 2>/dev/null | grep -o 'interfaccia [0-9a-f]\{12\}')
IFF=$(grep -rl '^Interfaccia per:' "$G/wf"); sed -i 's/^Interfaccia per:/Interface for:/' $IFF
IF2=$(bash "$PC" basis "$B2" 2>/dev/null | grep -o 'interfaccia [0-9a-f]\{12\}')
sed -i 's/^Interface for:/Interfaccia per:/' $IFF
[ -n "$IFF" ] && [ -n "$IF1" ] && [ "$IF1" = "$IF2" ] && pass=$((pass+1)) || { echo "FAIL [L6: Interface for: = stessa impronta di Interfaccia per: ('$(printf '%s' "$IF1" | paste -sd'|' -)' / '$(printf '%s' "$IF2" | paste -sd'|' -)', file: $(printf '%s' "$IFF" | paste -sd' ' -))]"; fail=$((fail+1)); }
# ── 1.9.3 (S9): L6 with "citati" — the plan of ring 2 approved after ring 1's code was reviewed (APPROVED, still open).
# Same repo catrepo, a chain of its own (wf9). The cited set P = the paths of the plan of ring 2 (src/x.py) ∪ the
# "Interfaccia per:" of ring 1 (src/y.py). Counterproofs on mutants of plan-check.sh (mutpc).
S9="$G/wf9"; mkdir -p "$S9"
printf '*\n' > "$S9/.gitignore"   # 1.9.3 (S4): the specs and run dirs outside the code (closed checks the code)
S9A="$S9/spec-s-1-a.md" S9B="$S9/spec-s-2-b.md" S9R1="$S9/spec-s-1-a.run" S9R2="$S9/spec-s-2-b.run"
s9ok() { local d=$1; shift; if "$@"; then pass=$((pass+1)); else echo "FAIL [$d]"; fail=$((fail+1)); fi; }
s9init() { # [$1 = step line of the plan of ring 2]: ring 1 reviewed APPROVED, NEEDS_VERIFICATION (open); ring 2 approved
  printf 'x1\n' > "$G/src/x.py"; printf 'y1\n' > "$G/src/y.py"; rm -rf "$S9R1" "$S9R2"; mkdir -p "$S9R1/log" "$S9R2/log"
  printf '%s\n' "# Madre" "Figlie: spec-s-1-a, spec-s-2-b" "## Requisiti funzionali" "### RF1 — uno" "### RF2 — due" > "$S9/spec-s.md"
  printf '%s\n' "# Figlia" "Dipende da: nessuno" 'Interfaccia per: `src/y.py` — api' "## Requisiti funzionali" "1. RF1 — testo" \
    "## Piano di implementazione" "Plan status: APPROVED" '1. Cambia `src/x.py` e `src/y.py`.' \
    "## Review implementazione" "Review status: APPROVED" "Feature status: NEEDS_VERIFICATION" "Reviewed snapshot: base s1 · tree t1" > "$S9A"
  printf '%s\n' "# Figlia" "Dipende da: spec-s-1-a" "Interfaccia per: nessuna" "## Requisiti funzionali" "1. RF2 — testo" \
    "## Piano di implementazione" "Plan status: APPROVED" "Superfici a rischio: nessuna" "${1:-1. Usa \`src/x.py:1\`.}" > "$S9B"
  approve "$S9B"
}
s9pre() { bash "$PC" basis --citati-inizio "$S9B" --out "$S9R2/log/$1.citati-pre" >/dev/null 2>&1; : > "$S9R2/log/$1.jsonl"; }
s9snap() { sed -i "s/^Reviewed snapshot: .*/Reviewed snapshot: $1/" "$S9A"; }
s9close() { # ring 1 closes on the current working tree (Finalize on its Reviewed snapshot, .post-tree); touched.txt = the arguments
  # 1.9.3 (S4): closed also checks the code, so the closing review is signed on the real working tree, with its Scope
  local sn; sn="base $(git -C "$G" rev-parse HEAD) · tree $(cd "$G" && bash "$HERE/review-surface.sh" tree)"
  sed -i "s/^Reviewed snapshot: .*/Reviewed snapshot: $sn/; s/^Feature status: .*/Feature status: IMPLEMENTED/" "$S9A"
  printf '%s\n' "Finalize: IMPLEMENTED — snapshot $(printf '%s' "$sn" | sha256sum | cut -c1-12) — firmato · $(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    "" "Scope:" "src/x.py" "src/y.py" >> "$S9A"
  (cd "$G" && bash "$HERE/review-surface.sh" tree) > "$S9R1/log/09-fix.post-tree"; printf '%s\n' "$@" > "$S9R1/touched.txt"
}
s9pm() { env MAAT_ROOT="$PLUGIN_DIR" FIC_DRIVER_PY="$DRV_REAL" bash "$@"; }   # a mutant of plan-check.sh, the plugin from MAAT_ROOT (S4: the real driver.py, none next to the mutant)
s9has() { grep -Eq '^Approved basis: .* · citati [0-9a-f]{12}$' "$S9B"; }
s9not() { ! grep -q 'citati' "$S9B"; }
# --citati-inizio: nothing with ring 1 not yet reviewed APPROVED; snapshot=, tree=, ora= once it is
s9init; sed -i 's/^Review status: APPROVED$/Review status: NEEDS_CHANGES/' "$S9A"; s9pre 02-plan
s9ok "S9 --citati-inizio: anello 1 senza review APPROVED = nessun file" [ ! -f "$S9R2/log/02-plan.citati-pre" ]
sed -i 's/^Review status: NEEDS_CHANGES$/Review status: APPROVED/' "$S9A"; s9pre 02-plan
expect 0 "^snapshot=$(printf '%s' 'base s1 · tree t1' | sha256sum | cut -c1-12)$" "S9 --citati-inizio: anello 1 APPROVED = snapshot= (impronta del Reviewed snapshot)" -- cat "$S9R2/log/02-plan.citati-pre"
expect 0 "^tree=[0-9a-f]{40}$" "S9 --citati-inizio: tree= del working tree" -- cat "$S9R2/log/02-plan.citati-pre"
expect 0 "^ora=[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z$" "S9 --citati-inizio: ora= UTC" -- cat "$S9R2/log/02-plan.citati-pre"
# --write-citati: recorded at the end of the plan phase; Basis: without citati, the plan stays FRESH
expect 0 "^Citati: [0-9a-f]{12} registrata in Approved basis$" "S9 --write-citati: anello 1 APPROVED e aperto, inizio = fine = citati registrato" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9 --write-citati: · citati <12 hex> in coda alla riga Approved basis" s9has
expect 0 "^Status: FRESH$" "S9: con citati registrato e anello 1 aperto = FRESH" -- bash "$PC" basis "$S9B"
refute "^Basis: .*citati" "S9: la Basis non stampa citati (lo State non cambia)" -- bash "$PC" basis "$S9B"
# ring 1 closes with src/x.py (cited) in its touched.txt and the same content as at approval: FRESH (1.9.2: STALE (touched))
s9close src/x.py
expect 0 "^Status: FRESH$" "S9 L6: src/x.py nel touched.txt di 1 ma uguale nel .post-tree = FRESH" -- bash "$PC" basis "$S9B"
if mutpc s9ramo 's/^    if \[ -n "\$crec" \]; then   # CITATI-L6$/    if false; then/'; then
  expect 0 "^Status: STALE \(touched: src/x.py\)$" "controprova S9: senza il ramo citati il caso uguale torna STALE (touched) (rosso)" -- s9pm "$T/pcm-s9ramo/plan-check.sh" basis "$S9B"
else echo "FAIL [controprova S9 ramo citati: la mutazione non si applica]"; fail=$((fail+1)); fi
# src/x.py different in the .post-tree: STALE (citati: src/x.py)
s9init; s9pre 02-plan; bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2" >/dev/null; printf 'x2\n' > "$G/src/x.py"; s9close src/x.py src/y.py
expect 0 "^Status: STALE \(citati: src/x.py\)$" "S9 L6: src/x.py diverso nel .post-tree = STALE (citati: src/x.py)" -- bash "$PC" basis "$S9B"
if mutpc s9ugu 's/^      elif \[ "\$cnow" != "\$crec" \]; then   # CONFRONTO-CITATI$/      elif false; then/'; then
  expect 0 "^Status: FRESH$" "controprova S9: forzando «uguale» il caso src/x.py diverso da' FRESH (rosso)" -- s9pm "$T/pcm-s9ugu/plan-check.sh" basis "$S9B"
else echo "FAIL [controprova S9 confronto: la mutazione non si applica]"; fail=$((fail+1)); fi
mv "$S9R1/log/09-fix.post-tree" "$T/s9pt"
expect 0 "^Status: STALE \(citati\)$" "S9 L6: .post-tree dell'anello 1 assente con citati = STALE (citati)" -- bash "$PC" basis "$S9B"
mv "$T/s9pt" "$S9R1/log/09-fix.post-tree"
# an interface file of ring 1 NOT cited by plan 2, changed between approval and .post-tree, not in touched: STALE (citati)
s9init; s9pre 02-plan; bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2" >/dev/null; printf 'y2\n' > "$G/src/y.py"; s9close src/w.py
expect 0 "^Status: STALE \(citati\)$" "S9 L6: file d'interfaccia di 1 cambiato, non citato e non nel touched = STALE (citati)" -- bash "$PC" basis "$S9B"
# ring 1 changed during the plan phase (FIX + new review, still APPROVED): nothing recorded, L6 of today at closing
s9init; s9pre 02-plan; printf 'x2\n' > "$G/src/x.py"; s9snap "base s2 · tree t2"
expect 0 "^Citati: non registrati — snapshot dell'anello precedente cambiato durante la fase di piano" "S9 --write-citati: snapshot di k-1 cambiato = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9: snapshot di k-1 cambiato, spec senza citati" s9not
s9close src/x.py
expect 0 "^Status: STALE \(touched: src/x.py\)$" "S9: snapshot di k-1 cambiato, a anello 1 chiuso = STALE (touched) come oggi" -- bash "$PC" basis "$S9B"
if mutpc s9ini 's/ || { msg plan-check-193\.citati_[a-z_]*; return 1; }   # CITATI-INIZIO-FINE$/ || :/'; then
  s9init; s9pre 02-plan; printf 'x2\n' > "$G/src/x.py"; s9snap "base s2 · tree t2"
  s9pm "$T/pcm-s9ini/plan-check.sh" basis --write-citati "$S9B" --run-dir "$S9R2" >/dev/null; s9close src/x.py
  expect 0 "^Status: FRESH$" "controprova S9: senza il confronto inizio/fine il caso k-1 cambiato scrive citati e da' FRESH (rosso)" -- s9pm "$T/pcm-s9ini/plan-check.sh" basis "$S9B"
else echo "FAIL [controprova S9 inizio/fine: la mutazione non si applica]"; fail=$((fail+1)); fi
# same snapshot, src/x.py changed between start and end of the phase
s9init; s9pre 02-plan; printf 'x2\n' > "$G/src/x.py"
expect 0 "^Citati: non registrati — i file citati sono cambiati durante la fase di piano" "S9 --write-citati: P cambiato durante la fase = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9close src/x.py
expect 0 "^Status: STALE \(touched: src/x.py\)$" "S9: P cambiato durante la fase, a anello 1 chiuso = STALE (touched)" -- bash "$PC" basis "$S9B"
# no start file; ring 1 not APPROVED at the start and APPROVED at the end
s9init; : > "$S9R2/log/02-plan.jsonl"
expect 0 "^Citati: non registrati — la label 02-plan non ha il file d'inizio" "S9 --write-citati: senza file d'inizio = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9: senza file d'inizio, spec senza citati" s9not
s9init; sed -i 's/^Review status: APPROVED$/Review status: NEEDS_CHANGES/' "$S9A"; s9pre 02-plan; sed -i 's/^Review status: NEEDS_CHANGES$/Review status: APPROVED/' "$S9A"
expect 0 "^Citati: non registrati — la label 02-plan non ha il file d'inizio" "S9 --write-citati: anello 1 APPROVED solo alla fine = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9close src/x.py
expect 0 "^Status: STALE \(touched: src/x.py\)$" "S9: anello 1 APPROVED solo alla fine, a anello 1 chiuso = STALE (touched)" -- bash "$PC" basis "$S9B"
# two plan labels: 02-plan on snapshot s1, a FIX of ring 1 between the launches, 04-plan on snapshot s2 (start = end)
s9init; s9pre 02-plan; printf 'x2\n' > "$G/src/x.py"; s9snap "base s2 · tree t2"; s9pre 04-plan
expect 0 "^Citati: non registrati — snapshot dell'anello precedente diverso fra i lanci della fase di piano" "S9 --write-citati: due label con snapshot diversi = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9close src/x.py
expect 0 "^Status: STALE \(touched: src/x.py\)$" "S9: due label con snapshot diversi, a anello 1 chiuso = STALE (touched)" -- bash "$PC" basis "$S9B"
if mutpc s9lab 's/ | LC_ALL=C sort -u)   # CITATI-TUTTE-LE-LABEL$/ | LC_ALL=C sort -u | tail -1)/'; then
  s9init; s9pre 02-plan; printf 'x2\n' > "$G/src/x.py"; s9snap "base s2 · tree t2"; s9pre 04-plan
  s9pm "$T/pcm-s9lab/plan-check.sh" basis --write-citati "$S9B" --run-dir "$S9R2" >/dev/null; s9close src/x.py
  expect 0 "^Status: FRESH$" "controprova S9: controllando solo l'ultima label il caso due label scrive citati e da' FRESH (rosso)" -- s9pm "$T/pcm-s9lab/plan-check.sh" basis "$S9B"
else echo "FAIL [controprova S9 label: la mutazione non si applica]"; fail=$((fail+1)); fi
# two labels, one of them without a start file
s9init; s9pre 02-plan; : > "$S9R2/log/04-plan.esito"
expect 0 "^Citati: non registrati — la label 04-plan non ha il file d'inizio" "S9 --write-citati: due label, una senza inizio = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9: una label senza inizio, spec senza citati" s9not
# code_paths exits 1 on the plan: nothing recorded, STALE at closing
s9init '1. Usa `src/x.py:1` e `a \` b`.'; s9pre 02-plan
expect 0 "^Citati: non registrati — i percorsi citati non si leggono" "S9 --write-citati: code_paths esce 1 sul piano = nulla" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9close src/x.py
expect 0 "^Status: STALE \(touched" "S9: code_paths illeggibile, a anello 1 chiuso = STALE (touched)" -- bash "$PC" basis "$S9B"
# --write-citati: ring 1 not APPROVED = no write (identical spec), exit 0; Approved basis STALE = exit 1; outside a chain = no write
s9init; s9pre 02-plan; sed -i 's/^Review status: APPROVED$/Review status: NEEDS_CHANGES/' "$S9A"; cp "$S9B" "$T/s9b.md"
expect 0 "^Citati: non registrati — l'anello precedente non e' revisionato APPROVED" "S9 --write-citati: anello 1 senza review APPROVED alla fine = nulla, uscita 0" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9 --write-citati: anello 1 non APPROVED, spec identica" cmp -s "$S9B" "$T/s9b.md"
s9init; s9pre 02-plan; sed -i 's/^1\. Usa .*/1. Usa `src\/x.py:2`./' "$S9B"
expect 1 "^basis --write-citati: approvazione STALE \(plan\)" "S9 --write-citati: Approved basis STALE = uscita 1" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9 --write-citati: approvazione STALE, spec senza citati" s9not
cp "$T/base.md" "$T/s9-fuori.md"
expect 0 "^Citati: non registrati — spec fuori da una catena" "S9 --write-citati: spec fuori catena = nulla" -- bash "$PC" basis --write-citati "$T/s9-fuori.md"
s9ok "S9 --write-citati: spec fuori catena identica" cmp -s "$T/s9-fuori.md" "$T/base.md"
# fail-closed: a citati recorded by an earlier launch is dropped when a later launch cannot confirm it
s9init; s9pre 02-plan; bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2" >/dev/null; s9ok "S9: citati del primo lancio" s9has
s9snap "base s2 · tree t2"; s9pre 04-plan
expect 0 "^Citati: non registrati — .* · tolto il citati registrato da un lancio precedente$" "S9 --write-citati: un lancio successivo che non conferma toglie il citati precedente" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9: citati precedente tolto" s9not
expect 0 "^Status: FRESH$" "S9: citati tolto, anello 1 aperto = FRESH (riga Approved basis fuori dall'impronta)" -- bash "$PC" basis "$S9B"
# CRLF spec: the rewritten line keeps its CRLF
s9init; sed -i 's/$/\r/' "$S9B"; s9pre 02-plan
expect 0 "^Citati: [0-9a-f]{12} registrata in Approved basis$" "S9 --write-citati: spec CRLF registrata" -- bash "$PC" basis --write-citati "$S9B" --run-dir "$S9R2"
s9ok "S9 --write-citati: spec CRLF, nessuna riga senza CR" [ "$(tr -cd '\r' < "$S9B" | wc -c)" -eq "$(tr -cd '\n' < "$S9B" | wc -c)" ]
s9crlf() { tr '\r' '#' < "$S9B" | grep -Eq '^Approved basis: .* · citati [0-9a-f]{12}#$'; }   # grep of Git Bash drops the CR
s9ok "S9 --write-citati: spec CRLF, citati in coda alla riga (CR conservato)" s9crlf
export PLAN_CHECK_ROOT="$R"
# ── test-red phase (harness-pt11): scope, test fingerprint in the basis, verification of the reds, stubs and L2 ──────────
# Counterproofs by mutation (run by hand with PC=<variant>): without CLASSIFICAZIONE-IMPORT the import case becomes
# «dimostrato» (red here); without CONFRONTO-TESTS the basis stays FRESH with a changed test; without SIMBOLI-TESTATI
# an exported symbol that is not tested is absorbed.
mkdir -p "$R/modules/api/app/services" "$R/modules/app/apps/admin/utils"
printf 'def somma(a, b):\n    return 0\n' > "$R/modules/api/app/services/calc.py"
printf 'from app.services.calc import somma\n\ndef test_somma():\n    assert somma(1, 2) == 3\n' > "$R/modules/api/tests/test_calc.py"
printf "export function fmt(x: number): string {\n  return ''\n}\n" > "$R/modules/app/apps/admin/utils/fmt.ts"
crlf_ok() { [ "$(tr -cd '\r' < "$1" | wc -c)" -eq "$(tr -cd '\n' < "$1" | wc -c)" ] && echo ok; }
printf "import { fmt } from '../utils/fmt'\nit('fmt formatta', () => { expect(fmt(1)).toBe('1,00') })\n" > "$R/modules/app/apps/admin/tests/fmt.test.ts"
spect() {
cat <<'EOF'
# Titolo
## Requisiti funzionali
1. RF1 — la somma.
## Piano di implementazione
Plan format: 2
Plan status: APPROVED
Test level: std
Superfici a rischio: nessuna
### File toccati
- `modules/api/app/services/calc.py` (nuovo)
- `modules/api/tests/test_calc.py` (nuovo)
- `modules/app/apps/admin/utils/fmt.ts` (nuovo)
- `modules/app/apps/admin/tests/fmt.test.ts`
### Passi
#### Blocco B1 — tutto
scrive: `modules/api/app/services/calc.py`, `modules/app/apps/admin/utils/fmt.ts`
dopo: nessuno

| id | file | modifica | test |
|---|---|---|---|
| P1 | `modules/api/app/services/calc.py` | somma | T1, T2 |
### Tracciabilità requisiti
| Req | Passi del piano | Verifica |
|---|---|---|
| RF1 | P1 | T1, T2 |
### Stringhe e data-test
| azione | tipo | valore |
|---|---|---|
| aggiunge | stringa | `Titolo Tred` |
### Piano di test
| ID | requisito | file | asserzione | mutazione |
|---|---|---|---|---|
| T1 | RF1 | `modules/api/tests/test_calc.py::test_somma` (nuovo) | rosso se: la somma e' sbagliata | `modules/api/app/services/calc.py` · `somma` · `return a + b` → `return 0` · rosso se: `assert 0 == 3` |
| T2 | RF1 | `modules/app/apps/admin/tests/fmt.test.ts::fmt formatta` (nuovo) | rosso se: `expected '' to be '1,00'` | — |
EOF
}
spect > "$T/f2t.md"
expect 0 "^test modules/api/tests/test_calc.py$" "accept: i file di test del piano" -- bash "$PC" accept "$T/f2t.md"
expect 0 "^nuovo modules/app/apps/admin/utils/fmt.ts$" "accept: i file nuovi che non sono test (stub)" -- bash "$PC" accept "$T/f2t.md"
refute "^nuovo modules/app/apps/admin/tests/fmt.test.ts" "accept: un test non e' uno stub" -- bash "$PC" accept "$T/f2t.md"
expect 2 "non si applica" "accept: formato 1 = non si applica, uscita 2" -- bash "$PC" accept "$T/base.md"
expect 0 "^Tests status: ASSENTE$" "basis: formato 2 senza tests registrati = ASSENTE" -- bash "$PC" basis "$T/f2t.md"
refute "^Tests" "basis: formato 1 invariato (nessuna riga Tests)" -- bash "$PC" basis "$T/ab.md"
expect 1 "nessuna riga Approved basis" "basis --write-tests: piano senza Approved basis = uscita 1" -- bash "$PC" basis "$T/f2t.md" --write-tests
curt2=$(bash "$PC" basis "$T/f2t.md" | sed -n 's/^Basis: //p')
sed "s/^Superfici a rischio: .*/&\nApproved basis: $curt2/" "$T/f2t.md" | sed 's/$/\r/' > "$T/f2t-crlf.md"
cp "$T/f2t-crlf.md" "$T/f2t.md"
expect 0 "^Tests: [0-9a-f]{12} registrata in Approved basis$" "basis --write-tests: impronta registrata" -- bash "$PC" basis "$T/f2t.md" --write-tests
expect 0 "^Approved basis: spec [0-9a-f]{12} · plan [0-9a-f]{12} · tests [0-9a-f]{12}" "basis --write-tests: in coda alla riga (CRLF: sotto, crlf_ok)" -- cat "$T/f2t.md"
expect 0 "^Status: FRESH$" "basis: con tests registrati e invariati = FRESH" -- bash "$PC" basis "$T/f2t.md"
expect 0 "^Tests status: FRESH$" "basis: Tests status FRESH" -- bash "$PC" basis "$T/f2t.md"
expect 0 "^ok$" "basis --write-tests: nessuna riga senza CR" -- crlf_ok "$T/f2t.md"
printf '\n# commento\n' >> "$R/modules/api/tests/test_calc.py"
expect 0 "^Status: STALE \(tests\)$" "basis: un test di accettazione cambiato = STALE (tests)" -- bash "$PC" basis "$T/f2t.md"
printf 'from app.services.calc import somma\n\ndef test_somma():\n    assert somma(1, 2) == 3\n' > "$R/modules/api/tests/test_calc.py"
# verification of the reds: synthetic evidence as gates.sh writes it (JUnit for tests-be, reporter output for tests-fe)
mkev() { # $1 folder, $2 JUnit testcase, $3 be outcome, $4 vitest log, $5 fe outcome
  mkdir -p "$1"
  printf '<?xml version="1.0"?><testsuites><testsuite name="pytest">%s</testsuite></testsuites>\n' "$2" > "$1/tests-be.junit.xml"
  printf '{"gate":"tests-be","esito":"%s","report":"tests-be.junit.xml","motivo":""}\n' "$3" > "$1/tests-be.json"
  printf '%s\n' "$4" > "$1/tests-fe.log"
  printf '{"gate":"tests-fe","esito":"%s","report":"tests-fe.log","motivo":""}\n' "$5" > "$1/tests-fe.json"
}
JU_RED='<testcase classname="tests.test_calc" name="test_somma"><failure message="assert 0 == 3">E  assert 0 == 3
tests/test_calc.py:4: AssertionError</failure></testcase>'
JU_GREEN='<testcase classname="tests.test_calc" name="test_somma"/>'
JU_IMP='<testcase classname="tests.test_calc" name="test_somma"><failure message="ImportError">ImportError: cannot import name somma
tests/test_calc.py:1: ImportError</failure></testcase>'
FE_RED=" ❯ tests/fmt.test.ts  (1 test | 1 failed) 5ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
 FAIL  tests/fmt.test.ts > fmt formatta
AssertionError: expected '' to be '1,00' // Object.is equality
 ❯ tests/fmt.test.ts:2:43
⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
vitest-fast: esito=FAIL luogo=copia"
mkev "$T/ev-ok" "$JU_RED" FAIL "$FE_RED" FAIL
expect 0 "^rossi: esito=OK" "rossi: tutti rossi sulla loro asserzione = OK" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok"
expect 0 "^rosso T1: dimostrato modules/api/tests/test_calc.py:4" "rossi: ID e posizione del rosso (pytest)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok"
expect 0 "^rosso T2: dimostrato modules/app/apps/admin/tests/fmt.test.ts:2" "rossi: ID e posizione del rosso (vitest)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok"
expect 0 '"esito": "OK"' "rossi: test-red/rossi.json scritto nella run dir" -- cat "$T/f2t.run/test-red/rossi.json"
# goals-ux-12: the plan names the test "describe > it", as vitest prints it. Counterproof: with the segments joined
# only by " " the red of T2 goes back to «verde» and its FAIL block to a «conflitto» with the existing suite.
sed 's/fmt\.test\.ts::fmt formatta`/fmt.test.ts::fmt > formatta`/' "$T/f2t.md" > "$T/f2t-desc.md"
mkev "$T/ev-desc" "$JU_RED" FAIL "${FE_RED/ FAIL  tests\/fmt.test.ts > fmt formatta/ FAIL  tests/fmt.test.ts > fmt > formatta}" FAIL
expect 0 "^rosso T2: dimostrato modules/app/apps/admin/tests/fmt.test.ts:2" "rossi: nome «describe > it» nel piano abbinato al blocco FAIL di vitest" -- bash "$PC" rossi "$T/f2t-desc.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
refute "^conflitto:" "rossi: il rosso di un test «describe > it» non e' un conflitto" -- bash "$PC" rossi "$T/f2t-desc.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
mkev "$T/ev-green" "$JU_GREEN" PASS "$FE_RED" FAIL
expect 1 "^rosso T1: verde " "rossi: verde = STOP (il test non prova nulla)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-green" --run-dir "$T/rr.run"
sed 's/^\(| T1 | RF1 | .* | rosso se: la somma e. sbagliata | \).*$/\1— |/' "$T/f2t.md" > "$T/f2t-imp.md"
mkev "$T/ev-imp" "$JU_IMP" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_simbolo" "rossi: rosso da import «cannot import name» = STOP «non dimostrato», dalla 1.8.0 rosso_simbolo (controprova: senza la classificazione diventa dimostrato)" -- bash "$PC" rossi "$T/f2t-imp.md" --evidence "$T/ev-imp" --run-dir "$T/rr.run"
expect 1 "^rossi: esito=STOP — non dimostrato: T1 rosso_simbolo" "rossi: il riassunto nomina il caso" -- bash "$PC" rossi "$T/f2t-imp.md" --evidence "$T/ev-imp" --run-dir "$T/rr.run"
# MAJOR 1 (review round 1): without an assertion text (no backticks, no mutation) any red
# (NotImplementedError of the stub) is not proven. Counterproof: without CONTROLLO-ASSERZIONE it goes back to «dimostrato».
JU_NIE='<testcase classname="tests.test_calc" name="test_somma"><failure message="NotImplementedError">E  NotImplementedError
tests/test_calc.py:4: NotImplementedError</failure></testcase>'
mkev "$T/ev-nie" "$JU_NIE" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_senza_asserzione" "rossi: rosso senza testo dell'asserzione (NotImplementedError) = non dimostrato, uscita 1" -- bash "$PC" rossi "$T/f2t-imp.md" --evidence "$T/ev-nie" --run-dir "$T/rr.run"
JU_NOPOS='<testcase classname="tests.test_calc" name="test_somma"><failure message="assert 0 == 3">E  assert 0 == 3</failure></testcase>'
mkev "$T/ev-nopos" "$JU_NOPOS" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "rossi: rosso sull'asserzione ma senza posizione = non dimostrato" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-nopos" --run-dir "$T/rr.run"
mkev "$T/ev-sum" "$JU_RED" FAIL "$FE_RED
      Tests  2 failed (2)" FAIL
expect 1 "^conflitto: riepilogo di vitest: 2 test falliti, 1 blocchi FAIL" "rossi: riepilogo di vitest diverso dai blocchi letti = STOP" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-sum" --run-dir "$T/rr.run"
bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-sum" --run-dir "$T/rr.run" | sed -n 's/^conflitto: //p' > "$T/inst-sum.txt"
expect 1 "^conflitto: riepilogo di vitest: 2 test falliti" "rossi 1.8.1: --instabili non spegne la discordanza del riepilogo vitest (red_vitest_sum)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-sum" --run-dir "$T/rr.run" --instabili "$T/inst-sum.txt"
grep -v '^| T[12] | RF1 |' "$T/f2t.md" > "$T/f2t-empty.md"
mkev "$T/ev-none" "$JU_GREEN" PASS " ✓ tests/fmt.test.ts  (1 test) 3ms
vitest-fast: esito=PASS luogo=copia" PASS
expect 0 "^AVVISO: la tabella del piano di test non ha righe" "rossi: tabella senza righe = AVVISO visibile" -- bash "$PC" rossi "$T/f2t-empty.md" --evidence "$T/ev-none" --run-dir "$T/rr.run"
JU_DIV='<testcase classname="tests.test_calc" name="test_somma"><failure message="assert 1 == 3">E  assert 1 == 3</failure></testcase>'
mkev "$T/ev-div" "$JU_DIV" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_diverso" "rossi: rosso su un'altra asserzione = STOP" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-div" --run-dir "$T/rr.run"
# 1.8.0 (B11, D3): rossi runs the probe. Valid probe (its key declassified by a registered resume): red with the expected
# text → limite_dimostrato (STOP, exit 1 as every STOP: the class UMANO is read by classifica from rossi.json); green →
# sonda_smentita, exit 0; red on another text → rosso_diverso. Any other probe is ignored: its row is a normal row.
KR=c0ffee01
regrip2() { # <run dir> <key> [nolog]
  rm -rf "$1"; mkdir -p "$1/log"; printf '%s\n' "classe=RIPRENDIBILE" "regola=decisione" "fase=plan" "esito=rilancio" "n=1" "declassata: $2" > "$1/log/01-plan.ripresa"
  if [ "${3:-}" = nolog ]; then : > "$1/driver.log"
  else printf '2026-11-16T10:00:00Z Ripresa: 01-plan · esito=rilancio · n=1 · declassata=%s · sha=%s\n' "$2" "$(sha256sum < "$1/log/01-plan.ripresa" | cut -c1-12)" > "$1/driver.log"; fi
}
{ spect; printf '%s\n' "- ⚠️ Rischio da verificare in test-red: la somma non regge — sonda: T1 — decisione: $KR — se vera: «TooDeeplyNested»"; } > "$T/f2s.md"
regrip2 "$T/fs.run" $KR
JU_LIM='<testcase classname="tests.test_calc" name="test_somma"><failure message="TooDeeplyNested">E  app.services.calc.TooDeeplyNested: depth 65536
tests/test_calc.py:4: TooDeeplyNested</failure></testcase>'
mkev "$T/ev-lim" "$JU_LIM" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: limite_dimostrato modules/api/tests/test_calc.py:4" "rossi sonda: rosso col testo atteso = limite_dimostrato, STOP con exit 1" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-lim" --run-dir "$T/fs.run"
expect 0 '"esito": "limite_dimostrato"' "rossi sonda: limite_dimostrato in rossi.json" -- cat "$T/fs.run/test-red/rossi.json"
expect 0 "\"decisione\": \"$KR\"" "rossi sonda: rossi.json porta la sonda (decisione, affermazione, testo atteso)" -- cat "$T/fs.run/test-red/rossi.json"
expect 0 "^rosso T1: sonda_smentita" "rossi sonda: verde sulla base = sonda_smentita, exit 0" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs.run"
expect 0 "^rossi: esito=OK — .*sonde smentite: T1" "rossi sonda: esito OK, il riassunto nomina la sonda smentita" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs.run"
expect 1 "^rosso T1: rosso_diverso" "rossi sonda: rosso su un altro testo = rosso_diverso" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-div" --run-dir "$T/fs.run"
# over-acceptance: no .ripresa for the key, or a .ripresa that a phase wrote (no line in driver.log): the probe is ignored
rm -rf "$T/fs0.run"
expect 1 "^rosso T1: verde " "rossi: sonda senza .ripresa corrispondente, verde sulla base = verde, STOP" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs0.run"
regrip2 "$T/fs1.run" $KR nolog
expect 1 "^rosso T1: verde " "rossi: .ripresa con la chiave giusta ma senza la riga in driver.log = sonda ignorata, verde, STOP" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs1.run"
expect 1 "^AVVISO: .*01-plan.ripresa non registrato in driver.log: ignorato" "rossi: il .ripresa non registrato e' detto in un AVVISO" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs1.run"
regrip2 "$T/fs2.run" 0badbeef
expect 1 "^rosso T1: verde " "rossi: .ripresa registrato con un'altra chiave = sonda ignorata (uguaglianza esatta della chiave)" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs2.run"
if mutpc smentita 's/^        elif es == "verde":  # SONDA-SMENTITA$/        elif False:/'; then
  expect 1 "^rosso T1: verde " "controprova: sonda ignorata → il verde da' verde e STOP (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-smentita/plan-check.sh" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs.run"
else echo "FAIL [controprova sonda smentita: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc chiave 's/^        elif k not in keys:  # SONDA-SENZA-RIPRESA$/        elif False:/'; then
  expect 0 "^rosso T1: sonda_smentita" "controprova: senza il controllo della ripresa la sonda inventata passa (sovra-accettazione: rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-chiave/plan-check.sh" rossi "$T/f2s.md" --evidence "$T/ev-green" --run-dir "$T/fs0.run"
else echo "FAIL [controprova chiave della sonda: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc limite 's/^        if es in ("dimostrato", "rosso_diverso", "rosso_senza_asserzione") and pos and nrm(s\["atteso"\]) in msg:  # LIMITE-DIMOSTRATO$/        if False:/'; then
  expect 1 "^rosso T1: rosso_diverso " "controprova: senza la regola del limite il rosso col testo atteso resta rosso_diverso (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-limite/plan-check.sh" rossi "$T/f2s.md" --evidence "$T/ev-lim" --run-dir "$T/fs.run"
else echo "FAIL [controprova limite: la mutazione non si applica]"; fail=$((fail+1)); fi
# (B10-B11 review) a probe whose expected text is already the row's red if (here the red if of the mutation, the text rossi
# proves T1 with), or is written in the test file: the normal red would look like the limit → VIOLAZIONE, ignored by rossi
{ spect; printf '%s\n' "- ⚠️ Rischio da verificare in test-red: la somma non regge — sonda: T1 — decisione: $KR — se vera: «assert 0 == 3»"; } > "$T/f2s-ri.md"
regrip2 "$T/f2s-ri.run" $KR
expect 1 "VIOLAZIONE: riga [0-9]+: il testo atteso della sonda su T1 è già nel rosso della riga" "lint2: sonda col testo atteso uguale al rosso della riga = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2s-ri.md"
expect 0 "^rosso T1: dimostrato " "rossi: sonda col testo atteso nel rosso della riga = ignorata, il rosso sull'asserzione resta dimostrato (non limite)" -- bash "$PC" rossi "$T/f2s-ri.md" --evidence "$T/ev-ok" --run-dir "$T/f2s-ri.run"
if mutpc nelrosso 's/^        elif any(nrm(att) in nrm(x) for x in .*$/        elif False and ((0/'; then
  expect 1 "^rosso T1: limite_dimostrato " "controprova: senza il controllo sul rosso della riga il rosso normale diventa limite_dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-nelrosso/plan-check.sh" rossi "$T/f2s-ri.md" --evidence "$T/ev-ok" --run-dir "$T/f2s-ri.run"
else echo "FAIL [controprova sonda nel rosso: la mutazione non si applica]"; fail=$((fail+1)); fi
cp "$R/modules/api/tests/test_calc.py" "$T/test_calc.py.bak"
printf 'from app.services.calc import somma\n\ndef test_somma():\n    assert False, "TooDeeplyNested"\n' > "$R/modules/api/tests/test_calc.py"
expect 1 "VIOLAZIONE: riga [0-9]+: il testo atteso della sonda su T1 è scritto in modules/api/tests/test_calc.py" "lint2: testo atteso scritto nel file del test = VIOLAZIONE" -- bash "$PC" lint2 "$T/f2s.md" --run-dir "$T/fs.run"
expect 1 "^rosso T1: rosso_diverso " "rossi: testo atteso scritto nel file del test (assert False, «atteso») = sonda ignorata, non limite_dimostrato" -- bash "$PC" rossi "$T/f2s.md" --evidence "$T/ev-lim" --run-dir "$T/fs.run"
if mutpc nelsorgente 's/^        elif root and nrm(att) in nrm(_sorgente(.*# SONDA-NEL-SORGENTE$/        elif False:/'; then
  expect 1 "^rosso T1: limite_dimostrato " "controprova: senza il controllo sul sorgente il testo scritto nel test da' limite_dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-nelsorgente/plan-check.sh" rossi "$T/f2s.md" --evidence "$T/ev-lim" --run-dir "$T/fs.run"
else echo "FAIL [controprova sonda nel sorgente: la mutazione non si applica]"; fail=$((fail+1)); fi
cp "$T/test_calc.py.bak" "$R/modules/api/tests/test_calc.py"
mkev "$T/ev-suite" "$JU_RED" FAIL " FAIL  tests/fmt.test.ts [ tests/fmt.test.ts ]
Error: Failed to resolve import \"../utils/fmt\" from \"tests/fmt.test.ts\". Does the file exist?
vitest-fast: esito=FAIL luogo=copia" FAIL
expect 1 "^rosso T2: rosso_import" "rossi: file di test che non si carica (vitest) = rosso_import" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-suite" --run-dir "$T/rr.run"
# 1.8.0 (B12, D4): a collection/import red whose text is a missing symbol (nomi_test.py SIMBOLO_MANCANTE, plus the
# module's simbolo_mancante of maat.json) → rosso_simbolo, never a proof; any other collection error stays rosso_raccolta
JU_SYM='<testcase classname="" name="tests.test_calc"><error message="collection failure">./decode_test.go:12:5: undefined: MaxDepth</error></testcase>'
mkev "$T/ev-sym" "$JU_SYM" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_simbolo .*undefined: MaxDepth" "rossi: JUnit con «undefined: MaxDepth» (il pacchetto non compila) = rosso_simbolo" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-sym" --run-dir "$T/rr.run"
expect 0 '"simbolo": "undefined: MaxDepth"' "rossi: rossi.json porta «simbolo», il testo combaciato (lo legge classifica)" -- cat "$T/rr.run/test-red/rossi.json"
mkev "$T/ev-sym-fe" "$JU_RED" FAIL " FAIL  tests/fmt.test.ts [ tests/fmt.test.ts ]
SyntaxError: The requested module '../utils/fmt' does not provide an export named 'fmt'
vitest-fast: esito=FAIL luogo=copia" FAIL
expect 1 "^rosso T2: rosso_simbolo" "rossi: vitest «does not provide an export named» = rosso_simbolo" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-sym-fe" --run-dir "$T/rr.run"
# (B12-B13 review) «cannot import name X» is a missing symbol only for a name of the plan; another name may be a typo
JU_TYPO='<testcase classname="tests.test_calc" name="test_somma"><failure message="ImportError">ImportError: cannot import name sommma
tests/test_calc.py:1: ImportError</failure></testcase>'
mkev "$T/ev-typo" "$JU_TYPO" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_import " "rossi: «cannot import name sommma» (nome fuori dal piano: un refuso del test) resta rosso_import" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-typo" --run-dir "$T/rr.run"
if mutpc nelpiano 's/^                sm = None$/                pass/'; then
  expect 1 "^rosso T1: rosso_simbolo " "controprova: senza il controllo del nome nel piano il refuso diventa rosso_simbolo (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-nelpiano/plan-check.sh" rossi "$T/f2t.md" --evidence "$T/ev-typo" --run-dir "$T/rr.run"
else echo "FAIL [controprova nome nel piano: la mutazione non si applica]"; fail=$((fail+1)); fi
JU_SYN='<testcase classname="" name="tests.test_calc"><error message="collection failure">E   SyntaxError: invalid syntax</error></testcase>'
mkev "$T/ev-syn" "$JU_SYN" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_(raccolta|import) " "rossi: un errore di sintassi qualunque resta rosso_raccolta/rosso_import, mai rosso_simbolo (non sovra-accetta)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-syn" --run-dir "$T/rr.run"
JU_KT='<testcase classname="" name="tests.test_calc"><error message="collection failure">e: unresolved reference: maxDepth</error></testcase>'
mkev "$T/ev-kt" "$JU_KT" FAIL "$FE_RED" FAIL
expect 1 "^rosso T1: rosso_raccolta" "rossi: un messaggio fuori tabella resta rosso_raccolta" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-kt" --run-dir "$T/rr.run"
"$FIC_PY" - "$R/.claude/maat.json" "$T/maat-sym.json" <<'EOF'
import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8"))
for m in c["moduli"]:
    m["simbolo_mancante"] = [r"unresolved reference: \w+"]
c["harness"] = ">=1.8"   # S13: the module keys of 1.8 need it
json.dump(c, open(sys.argv[2], "w", encoding="utf-8"))
EOF
expect 1 "^rosso T1: rosso_simbolo .*unresolved reference: maxDepth" "rossi: moduli[].simbolo_mancante di maat.json estende la tabella → rosso_simbolo" -- env MAAT_CONFIG="$T/maat-sym.json" bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-kt" --run-dir "$T/rr.run"
sed 's/r"undefined: (\\w+)", //' "$HERE/nomi_test.py" > "$T/nomi-senza-go.py"
if ! cmp -s "$HERE/nomi_test.py" "$T/nomi-senza-go.py"; then
  expect 1 "^rosso T1: rosso_raccolta" "controprova: senza la regex Go «undefined:» E1 resta rosso_raccolta (STOP senza ripresa: rosso)" -- env NOMI_TEST_PY="$T/nomi-senza-go.py" bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-sym" --run-dir "$T/rr.run"
else echo "FAIL [controprova regex Go: la mutazione non si applica]"; fail=$((fail+1)); fi
# 1.8.0 (B13, A1): deviazione <result|-> <spec> <Tn> (the plan lines of Tn, the verdict on the judge's result) and
# diff-test <spec> <file> --run-dir <d> (the diff from the test-red .pre-tree to the CURRENT tree, untracked included)
expect 0 "^test row: \| T1 \| RF1 \| .modules/api/tests/test_calc.py::test_somma" "deviazione -: la riga T1 del piano di test, testuale" -- bash "$PC" deviazione - "$T/f2t.md" T1
expect 0 "^trace row: \| RF1 \| P1 \| T1, T2 \|" "deviazione -: la riga di tracciabilita' che nomina T1" -- bash "$PC" deviazione - "$T/f2t.md" T1
expect 0 "^test file: modules/api/tests/test_calc.py$" "deviazione -: il file del test" -- bash "$PC" deviazione - "$T/f2t.md" T1
printf 'Deviation verdict: ACCEPT — only the fixture names change\nRequirements still covered: RF1\n' > "$T/giud-ok.txt"
expect 0 "^Deviazione: ACCETTATA$" "deviazione: verdetto ACCEPT e tutti gli ID di T1 coperti = ACCETTATA" -- bash "$PC" deviazione "$T/giud-ok.txt" "$T/f2t.md" T1
printf 'Deviation verdict: ACCEPT — fine\nRequirements still covered: RF2\n' > "$T/giud-manca.txt"
expect 1 "^Deviazione: STOP — requisito non più coperto: RF1$" "deviazione: un ID della riga mancante = STOP «requisito non più coperto»" -- bash "$PC" deviazione "$T/giud-manca.txt" "$T/f2t.md" T1
printf 'Deviation verdict: STOP — the assertion changes\nRequirements still covered: RF1\n' > "$T/giud-stop.txt"
expect 1 "^Deviazione: STOP — verdetto del giudice non ACCEPT \(STOP — the assertion changes\)$" "deviazione: verdetto STOP del giudice = STOP" -- bash "$PC" deviazione "$T/giud-stop.txt" "$T/f2t.md" T1
printf 'Deviation verdict: ACCEPT | STOP — <reason>\nRequirements still covered: RF1\n' > "$T/giud-modello.txt"
expect 1 "^Deviazione: STOP — verdetto del giudice non ACCEPT" "deviazione (review B12-B13): il modello ripetuto «ACCEPT | STOP — <reason>» non e' un ACCEPT" -- bash "$PC" deviazione "$T/giud-modello.txt" "$T/f2t.md" T1
if mutpc modello 's/not re.match(r"ACCEPT\\b(?!\\s\*\\|)", v\[-1\])/not v[-1].startswith("ACCEPT")/'; then
  expect 0 "^Deviazione: ACCETTATA$" "controprova: con «comincia con ACCEPT» il modello ripetuto passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-modello/plan-check.sh" deviazione "$T/giud-modello.txt" "$T/f2t.md" T1
else echo "FAIL [controprova modello del verdetto: la mutazione non si applica]"; fail=$((fail+1)); fi
expect 0 "^judge instructions: Judge a test deviation of test-red\. .*every requirement of the row\. " "deviazione - (review B12-B13): le istruzioni fisse del giudice, la prima riga" -- bash "$PC" deviazione - "$T/f2t.md" T1
# 1.8.1 (G2-2, R8): the sentence of the diff file, on the same single line judge instructions:
expect 0 "^judge instructions: Judge a test deviation .*row\. If the prompt has a \`diff file:\` line, read that file whole with Read before judging; it is the diff of the test file\. " "deviazione - (1.8.1): la frase del diff per file sulla stessa unica riga judge instructions:" -- bash "$PC" deviazione - "$T/f2t.md" T1
refute "^If the prompt|^diff of the test file" "deviazione - (1.8.1): la frase nuova non va a capo (una sola riga di istruzioni)" -- bash "$PC" deviazione - "$T/f2t.md" T1
# 1.9.1 (C1, N2 of the benchmark): «other row: » for every OTHER planned test of the SAME file (the diff is of the whole
# file), in plan order; none for a test of another file; both families; the fixed sentence on the one instructions line
sed 's/^\(| T1 | RF1 | `modules\/api\/tests\/test_calc.py::test_somma` .*\)$/\1\n| T3 | RF1 | `modules\/api\/tests\/test_calc.py::test_diff` (nuovo) | rosso se: `assert 0 == 1` | — |/' "$T/f2t.md" > "$T/f2t-altri.md"
c1o=$(bash "$PC" deviazione - "$T/f2t-altri.md" T1 2>&1 | tr -d '\r')
if [ "$(printf '%s\n' "$c1o" | grep -c '^other row: ')" = 1 ] && printf '%s\n' "$c1o" | grep -q '^other row: | T3 | RF1 | `modules/api/tests/test_calc.py::test_diff`' \
   && ! printf '%s\n' "$c1o" | grep -q '^other row: .*fmt\.test\.ts'; then pass=$((pass+1))
else echo "FAIL [deviazione - (1.9.1 C1): una sola other row, T3 dello stesso file, nessuna per T2 di un altro file]"; printf '%s\n' "$c1o" | sed 's/^/    /'; fail=$((fail+1)); fi
refute "^other row: " "deviazione - (1.9.1 C1): nessun altro test nello stesso file = nessuna other row" -- bash "$PC" deviazione - "$T/f2t.md" T1
c1d=$(bash "$PC" deviazione - "$T/f2t-altri.md" T1 --famiglia test-difettoso --classe stato-condiviso 2>&1 | tr -d '\r')
if [ "$(printf '%s\n' "$c1d" | grep -c '^other row: ')" = 1 ] && printf '%s\n' "$c1d" | grep -q '^other row: | T3 |' \
   && [ "$(printf '%s\n' "$c1d" | grep -c '^judge instructions: .*The `other row:` lines are other planned tests of the same file')" = 1 ]; then pass=$((pass+1))
else echo "FAIL [deviazione - --famiglia test-difettoso (1.9.1 C1): la other row e la frase fissa]"; printf '%s\n' "$c1d" | sed 's/^/    /'; fail=$((fail+1)); fi
expect 0 "^judge instructions: Judge a test deviation .* it is the diff of the test file\. The \`other row:\` lines are other planned tests of the same file: their changes in the diff are planned and are not part of this deviation; judge only the change of the test row, and STOP if a change outside the scope of the other rows touches an assertion\.$" "deviazione - (1.9.1 C1): la frase delle other row in coda all'unica riga judge instructions:" -- bash "$PC" deviazione - "$T/f2t.md" T1
refute "^The \`other row:\`" "deviazione - (1.9.1 C1): la frase non va a capo" -- bash "$PC" deviazione - "$T/f2t.md" T1
if mutpc c1altre 's/^    altre_righe(M, righe, T, tid)$/    pass/'; then
  refute "^other row: " "controprova (1.9.1 C1): senza la stampa delle other row la riga di T3 sparisce (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-c1altre/plan-check.sh" deviazione - "$T/f2t-altri.md" T1
else echo "FAIL [controprova C1 other row: la mutazione non si applica]"; fail=$((fail+1)); fi
expect 1 "^Deviazione: STOP — T9 non è una riga del piano di test$" "deviazione: Tn fuori tabella = STOP" -- bash "$PC" deviazione "$T/giud-ok.txt" "$T/f2t.md" T9
if mutpc reqcop 's/^    if miss:  # REQUISITI-COPERTI$/    if False:/'; then
  expect 0 "^Deviazione: ACCETTATA$" "controprova: senza il controllo degli ID il requisito saltato passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-reqcop/plan-check.sh" deviazione "$T/giud-manca.txt" "$T/f2t.md" T1
else echo "FAIL [controprova requisiti coperti: la mutazione non si applica]"; fail=$((fail+1)); fi
DTR="$T/dtrepo"; mkdir -p "$DTR/modules/api/tests" "$T/dt.run/log"   # a git repository of its own (the tree of review-surface.sh)
(cd "$DTR" && git init -q . && git config user.email t@t && git config user.name t && printf 'x\n' > a.txt && git add a.txt && git commit -qm init)
(cd "$DTR" && bash "$HERE/review-surface.sh" tree) > "$T/dt.run/log/03-test-red.pre-tree"
printf 'def test_nuovo():\n    assert 1 == 2\n' > "$DTR/modules/api/tests/test_dt.py"
expect 0 "^\+def test_nuovo\(\):$" "diff-test: un file di test NUOVO e non tracciato compare intero (+ righe)" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run"
expect 3 "-" "diff-test: senza .pre-tree di un test-red = uscita 3" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt-vuoto.run"
if mutpc dtwt 's/ "\$pre" "\$cur" -- "\$file")/ "$pre" -- "$file")/'; then
  refute "^\+def test_nuovo" "controprova: col diff preso dall albero di lavoro il file non tracciato sparisce (rosso)" -- env PLAN_CHECK_ROOT="$DTR" MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-dtwt/plan-check.sh" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run"
else echo "FAIL [controprova diff-test dall albero: la mutazione non si applica]"; fail=$((fail+1)); fi
# 1.8.1 (G2-2, R6): diff-test --file — exactly the bytes of stdout without --file in <d>/test-red/diff-test-<16>.diff,
# ONE line «diff file: <path> · sha256 <sha>»; the path relative to the repository root (run dir inside it), absolute
# outside; without --file nothing is written
printf 'def test_due():\r\n    assert 2 == 3\r\n' > "$DTR/modules/api/tests/test_dt2.py"   # CRs: removed in both outputs
env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run" > "$T/dt-stdout" 2>&1
fl=$(env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run" --file 2>&1); rc=$?
sh=$(sha256sum < "$T/dt-stdout" | cut -c1-64); dtf="$T/dt.run/test-red/diff-test-${sh:0:16}.diff"
dta=$(cd "$T/dt.run/test-red" 2>/dev/null && pwd)/diff-test-${sh:0:16}.diff; dta=$(cygpath -m "$dta" 2>/dev/null || printf '%s' "$dta")
if [ $rc -eq 0 ] && [ "$(printf '%s\n' "$fl" | grep -c .)" = 1 ] && [ "$fl" = "diff file: $dta · sha256 $sh" ]; then pass=$((pass+1))
else echo "FAIL [diff-test --file: una riga «diff file: <assoluto fuori dal repo> · sha256 <sha dello stdout>»] uscita $rc"; printf '%s\n' "$fl" "atteso: diff file: $dta · sha256 $sh" | sed 's/^/    /'; fail=$((fail+1)); fi
if [ -s "$dtf" ] && cmp -s "$dtf" "$T/dt-stdout" && grep -q '^+def test_nuovo' "$dtf"; then pass=$((pass+1))
else echo "FAIL [diff-test --file: i byte del file = lo stdout senza --file]"; fail=$((fail+1)); fi
mkdir -p "$DTR/wf/dt.run/log"; cp "$T/dt.run/log/03-test-red.pre-tree" "$DTR/wf/dt.run/log/"
env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt2.py --run-dir "$DTR/wf/dt.run" > "$T/dt2-stdout" 2>&1
expect 0 "^diff file: wf/dt\.run/test-red/diff-test-[0-9a-f]{16}\.diff · sha256 [0-9a-f]{64}$" "diff-test --file: run dir nel repository = percorso relativo alla radice" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt2.py --run-dir "$DTR/wf/dt.run" --file
sh2=$(sha256sum < "$T/dt2-stdout" | cut -c1-64)
if cmp -s "$DTR/wf/dt.run/test-red/diff-test-${sh2:0:16}.diff" "$T/dt2-stdout" && ! tr -d '\n' < "$T/dt2-stdout" | grep -q "$(printf '\r')" && grep -q '^+def test_due' "$T/dt2-stdout"; then pass=$((pass+1))
else echo "FAIL [diff-test --file: file con CR nel test = stdout senza CR, stessi byte]"; fail=$((fail+1)); fi
rm -rf "$T/dt-x.run"; mkdir -p "$T/dt-x.run/log"; cp "$T/dt.run/log/03-test-red.pre-tree" "$T/dt-x.run/log/"
env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt-x.run" > /dev/null 2>&1
if [ ! -e "$T/dt-x.run/test-red" ]; then pass=$((pass+1)); else echo "FAIL [diff-test senza --file: nessun file scritto]"; fail=$((fail+1)); fi
expect 3 "-" "diff-test --file: senza .pre-tree = uscita 3, come senza --file" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt-vuoto.run" --file
[ ! -e "$T/dt-vuoto.run/test-red" ] && pass=$((pass+1)) || { echo "FAIL [diff-test --file senza .pre-tree: nessun file scritto]"; fail=$((fail+1)); }
rm -rf "$DTR/wf" "$DTR/modules/api/tests/test_dt2.py"
# 1.9.1 (C2, N9 of the benchmark): giudizio <spec> <Tn> --run-dir <d>, the deviation text on stdin (ONE non-empty line):
# <d>/test-red/giudizio-<Tn>-<16>.md = the lines of «deviazione -», «deviation: <text>», the bytes of diff-test; two lines
# out, «judge file: <path> · sha256 <sha>» and the fixed sentence. Stdin empty, blank or of two lines → exit 1, no file.
printf 'def test_somma():\n    assert 0 == 3\n' > "$DTR/modules/api/tests/test_calc.py"
gz() { printf "$1" | env PLAN_CHECK_ROOT="$DTR" bash "${GZ_PC:-$PC}" giudizio "$T/f2t.md" "${2:-T1}" --run-dir "$T/dt.run" 2>"$T/gz.err" | tr -d '\r'; return "${PIPESTATUS[1]}"; }
ngz() { ls "$T/dt.run/test-red" 2>/dev/null | grep -c '^giudizio-'; }
gzo=$(gz 'T1 — other fixture names — routes collide\n'); rc=$?
gzp=$(printf '%s\n' "$gzo" | sed -n '1s/^judge file: \(.*\) · sha256 [0-9a-f]\{64\}$/\1/p'); gzs=$(printf '%s\n' "$gzo" | sed -n '1s/^.* · sha256 \([0-9a-f]\{64\}\)$/\1/p')
{ bash "$PC" deviazione - "$T/f2t.md" T1 | tr -d '\r'; printf 'deviation: T1 — other fixture names — routes collide\n'
  env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_calc.py --run-dir "$T/dt.run"; } > "$T/gz-atteso"
if [ $rc -eq 0 ] && [ "$(printf '%s\n' "$gzo" | grep -c .)" = 2 ] && [ -n "$gzp" ] && [ -f "$gzp" ] && cmp -s "$gzp" "$T/gz-atteso" \
   && [ "$(sha256sum < "$gzp" | cut -c1-64)" = "$gzs" ] && [ "${gzp##*/}" = "giudizio-T1-${gzs:0:16}.md" ] \
   && [ "$(printf '%s\n' "$gzo" | sed -n 2p)" = "Read that file whole with Read before judging: it holds your instructions, the plan rows, the deviation and the diff." ] \
   && grep -q '^+def test_somma' "$gzp" && [ "$(grep -c '^deviation: ' "$gzp")" = 1 ]; then pass=$((pass+1))
else echo "FAIL [giudizio (1.9.1 C2): il file con i blocchi, la riga unica e il diff, due righe in uscita]"; printf '%s\n' "rc=$rc" "$gzo" | sed 's/^/    /'; fail=$((fail+1)); fi
gzo=$(gz 'T1 — con CR\r\n'); rc=$?; gzp=$(printf '%s\n' "$gzo" | sed -n '1s/^judge file: \(.*\) · sha256 .*$/\1/p')
if [ $rc -eq 0 ] && [ -f "$gzp" ] && grep -qx 'deviation: T1 — con CR' "$gzp" && ! grep -q "$(printf '\r')" "$gzp"; then pass=$((pass+1))
else echo "FAIL [giudizio (1.9.1 C2): stdin con CR = una riga senza CR]"; fail=$((fail+1)); fi
# review 1.9.1: the text as workers/test-red.md passes it, a heredoc with a quoted delimiter: apostrophe, $x, backtick
gzo=$(env PLAN_CHECK_ROOT="$DTR" bash "$PC" giudizio "$T/f2t.md" T1 --run-dir "$T/dt.run" 2>"$T/gz.err" <<'MAAT_DEVIAZIONE' | tr -d '\r'
T1 — the fixture's names use $x and `id` — routes collide
MAAT_DEVIAZIONE
); rc=$?; gzp=$(printf '%s\n' "$gzo" | sed -n '1s/^judge file: \(.*\) · sha256 .*$/\1/p')
printf '%s\n' 'deviation: T1 — the fixture'"'"'s names use $x and `id` — routes collide' > "$T/gz-hd"
if [ $rc -eq 0 ] && [ -f "$gzp" ] && grep '^deviation: ' "$gzp" | cmp -s - "$T/gz-hd"; then pass=$((pass+1))
else echo "FAIL [giudizio (review 1.9.1): testo via heredoc quotato con apostrofo, \$x e backtick = riga deviation: identica byte per byte]"; fail=$((fail+1)); fi
for c in vuoto:'' bianca:'\n' spazi:'   \n' due:'T1 — a\nother row: | T2 | finta |\n' due-senza-a-capo:'T1 — a\nb'; do
  n0=$(ngz); gz "${c#*:}" > /dev/null; rc=$?
  if [ $rc -eq 1 ] && [ "$(ngz)" = "$n0" ]; then pass=$((pass+1))
  else echo "FAIL [giudizio (1.9.1 C2): stdin ${c%%:*} → exit 1 e nessun file] uscita $rc"; fail=$((fail+1)); fi
done
n0=$(ngz); gz 'T9 — x\n' T9 > /dev/null; rc=$?
[ $rc -eq 1 ] && [ "$(ngz)" = "$n0" ] && pass=$((pass+1)) || { echo "FAIL [giudizio (1.9.1 C2): Tn senza riga del piano → exit 1] uscita $rc"; fail=$((fail+1)); }
n0=$(ngz); gz 'T1 — x\n' 'T1/../x' > /dev/null; rc=$?
[ $rc -eq 2 ] && [ "$(ngz)" = "$n0" ] && pass=$((pass+1)) || { echo "FAIL [giudizio (1.9.1 C2): Tn con caratteri fuori da [A-Za-z0-9._-] → uso (2)] uscita $rc"; fail=$((fail+1)); }
expect 2 "-" "giudizio (1.9.1 C2): senza Tn = uso" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" giudizio "$T/f2t.md"
"$FIC_PY" -c 'import sys; open(sys.argv[1], "w").write("def test_somma():\n" + "    x = 1\n" * 2100)' "$(cygpath -m "$DTR/modules/api/tests/test_calc.py" 2>/dev/null || printf '%s' "$DTR/modules/api/tests/test_calc.py")"
n0=$(ngz); gz 'T1 — lungo\n' > /dev/null; rc=$?
[ $rc -eq 3 ] && [ "$(ngz)" = "$n0" ] && pass=$((pass+1)) || { echo "FAIL [giudizio (1.9.1 C2): oltre i limiti di Read → exit 3, nessun file] uscita $rc"; fail=$((fail+1)); }
printf 'def test_somma():\n    assert 0 == 3\n' > "$DTR/modules/api/tests/test_calc.py"
# counterproof: without the one-line check (GIUDIZIO-UNA-RIGA) two lines are accepted (red)
if mutpc gzriga 's/^  case \$raw in \*\$.\\n.\*) echo "\$(msg plan-check-191.giudizio_stdin)" >&2; return 1 ;; esac$/  :/'; then
  gzo=$(GZ_PC="$T/pcm-gzriga/plan-check.sh" MAAT_ROOT="$PLUGIN_DIR" gz 'T1 — a\nother row: | T2 | finta |\n'); rc=$?
  [ $rc -eq 0 ] && pass=$((pass+1)) || { echo "FAIL [controprova giudizio (1.9.1 C2): senza il controllo della riga unica due righe passano] uscita $rc"; fail=$((fail+1)); }
else echo "FAIL [controprova giudizio una riga: la mutazione non si applica]"; fail=$((fail+1)); fi
rm -rf "$T/dt.run/test-red"/giudizio-* "$DTR/modules/api/tests/test_calc.py"
# accept: a production file of File toccati that already exists → «stub <path>» (additive stubs only)
printf 'def base():\n    return 1\n' > "$R/modules/api/app/services/base.py"
sed 's|^### File toccati\r\{0,1\}$|&\n- `modules/api/app/services/base.py`|' "$T/f2t.md" > "$T/f2t-stub.md"
expect 0 "^stub modules/api/app/services/base.py$" "accept: un file di produzione esistente = riga stub" -- bash "$PC" accept "$T/f2t-stub.md"
refute "^stub modules/app/apps/admin/tests/fmt.test.ts" "accept: un file di test di accettazione esistente non e' uno stub" -- bash "$PC" accept "$T/f2t-stub.md"
refute "^stub " "accept: senza file esistenti di produzione nessuna riga stub" -- bash "$PC" accept "$T/f2t.md"
# additivo: the diff of the stub files (git diff -w --ignore-blank-lines), every removed line a list instruction grown
addt() { # <name> <old content> <new content> [ext]: the -w diff of the two versions in $T/add-<name>.diff
  mkdir -p "$T/add/a" "$T/add/b"; printf '%b' "$2" > "$T/add/a/f${4:-.py}"; printf '%b' "$3" > "$T/add/b/f${4:-.py}"
  (cd "$T/add" && git diff --no-index -w --ignore-blank-lines --no-color a/f${4:-.py} b/f${4:-.py}) > "$T/add-$1.diff"
}
addt go 'package x\n\ntype D struct {\n\tr   int\n\tbuf []byte\n}\n' 'package x\n\ntype D struct {\n\tr        int\n\tbuf      []byte\n\tMaxDepth int\n}\n' .go
expect 0 "-" "additivo: campo Go con gli altri riallineati da gofmt = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-go.diff"
addt ts 'const a = 1\nexport { a }\n' 'const a = 1\nconst b = 2\nexport { a, b }\n' .ts
expect 0 "-" "additivo: export { a } → export { a, b } = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-ts.diff"
addt all 'def a():\n    return 1\n\n__all__ = ["a"]\n' 'def a():\n    return 1\n\n\ndef max_depth():\n    raise NotImplementedError\n\n__all__ = ["a", "max_depth"]\n'
expect 0 "-" "additivo: __all__ allungata = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-all.diff"
addt rs 'pub use x::{a, b};\n' 'pub use x::{a, b, c};\n' .rs
expect 0 "-" "additivo: pub use x::{a, b} → pub use x::{a, b, c} = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-rs.diff"
addt if 'func c(x bool) int {\n\tif x {\n\t\treturn 1\n\t}\n\treturn 0\n}\n' 'func c(x bool) int {\n\tif x && y {\n\t\treturn 1\n\t}\n\treturn 0\n}\n' .go
expect 1 "^stub non additivo: .*f.go:2 " "additivo: if x { → if x && y { = non additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-if.diff"
addt call 'def h(a):\n    return g(a)\n' 'def h(a):\n    return g(a, b)\n'
expect 1 "^stub non additivo: .*f.py:2" "additivo: f(a) → f(a, b) = non additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-call.diff"
addt ret 'func d() int {\n\treturn 0\n}\n' 'func d() int {\n\treturn depth(v)+0\n}\n' .go
expect 1 "^stub non additivo: .*f.go:2" "additivo: return 0 → return depth(v)+0 = non additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-ret.diff"
addt exf 'export { a }\n' 'export { a, f(b) }\n' .ts
expect 1 "^stub non additivo: .*f.ts:1" "additivo: export { a } → export { a, f(b) } = non additivo (token non ammesso)" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-exf.diff"
# (B12-B13 review) not a list instruction: an assignment that starts with «imported», a declaration exported, a Java call
addt imp2 'imported = load(path)\n' 'imported = load(path, strict)\n'
expect 1 "^stub non additivo: .*f.py:1" "additivo: imported = load(path) → load(path, strict) = non additivo (import senza confine di parola)" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-imp2.diff"
addt efn 'export function decode(v) {\n  return v\n}\n' 'export function decode(v, maxDepth) {\n  return v\n}\n' .ts
expect 1 "^stub non additivo: .*f.ts:1" "additivo: export function decode(v) { → decode(v, maxDepth) { = non additivo (una firma)" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-efn.diff"
addt ecs 'export const handlers = [auth]\n' 'export const handlers = [auth, debugBypass]\n' .ts
expect 1 "^stub non additivo: .*f.ts:1" "additivo: export const handlers = [auth] → [auth, debugBypass] = non additivo (una dichiarazione)" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-ecs.diff"
addt jv 'class A {\n  void f() {\n    user = repo.find(id);\n  }\n}\n' 'class A {\n  void f() {\n    user = repo.find(id, admin);\n  }\n}\n' .java
expect 1 "^stub non additivo: .*f.java:3" "additivo: user = repo.find(id); → find(id, admin) = non additivo (use senza confine di parola)" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-jv.diff"
addt fimp 'from x import (a)\n' 'from x import (a, b)\n'
expect 0 "-" "additivo: from x import (a) → from x import (a, b) = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-fimp.diff"
addt imts "import { a } from './m'\n" "import { a, b } from './m'\n" .ts
expect 0 "-" "additivo: import { a } from './m' → import { a, b } from './m' = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-imts.diff"
addt ets 'export type { A }\n' 'export type { A, B }\n' .ts
expect 0 "-" "additivo: export type { A } → export type { A, B } = additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-ets.diff"
sed 's/^_ELENCO_JS = .*$/_ELENCO_JS = r"^\\s*(?:export|import)"/' "$HERE/nomi_test.py" > "$T/nomi-js-largo.py"
if ! cmp -s "$HERE/nomi_test.py" "$T/nomi-js-largo.py"; then
  expect 0 "-" "controprova: con la regola JS larga (ogni export) la dichiarazione esportata passa (rosso)" -- env NOMI_TEST_PY="$T/nomi-js-largo.py" bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-ecs.diff"
else echo "FAIL [controprova regola JS: la mutazione non si applica]"; fail=$((fail+1)); fi
addt del 'def a():\n    return 1\n\n\ndef b():\n    return 2\n' 'def a():\n    return 1\n'
expect 1 "^stub non additivo: .*f.py:5" "additivo: una riga tolta = non additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-del.diff"
addt sost 'X = 1\n' 'X = 2\n'
expect 1 "^stub non additivo: .*f.py:1" "additivo: una riga sostituita con un'altra = non additivo" -- bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-sost.diff"
sed 's/^\( *\)if not (re.match(rx, t) and any(elenco_allungato(t, a) for a in h\["aggiunte"\])):  # ELENCO-ALLUNGATO$/\1if False:/' "$HERE/nomi_test.py" > "$T/nomi-senza-additivo.py"
if ! cmp -s "$HERE/nomi_test.py" "$T/nomi-senza-additivo.py"; then
  expect 0 "-" "controprova: senza il controllo additivo lo stub che cancella passa (rosso)" -- env NOMI_TEST_PY="$T/nomi-senza-additivo.py" bash "$PC" additivo "$T/f2t-stub.md" --diff "$T/add-del.diff"
else echo "FAIL [controprova additivo: la mutazione non si applica]"; fail=$((fail+1)); fi
rm -f "$R/modules/api/app/services/base.py"
mkev "$T/ev-confl" "$JU_RED" FAIL "$FE_RED
 FAIL  tests/old.test.ts > vecchio caso
AssertionError: expected true to be false" FAIL
expect 1 "^conflitto: tests/old.test.ts > vecchio caso — AssertionError: expected true to be false <-> \(nessun test di accettazione lo rivendica\)$" "rossi: suite esistente rossa sulla base con stub = conflitto; 1.8.1: file che nessun T rivendica = messaggio, non tutti i T" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-confl" --run-dir "$T/rr.run"
# 1.8.1 (G2-1, R2): the identity of a vitest conflict in rossi.json conflitti_suite; --instabili with it -> not a conflict
expect 0 '"id": "tests/old.test.ts > vecchio caso"' "rossi 1.8.1: conflitti_suite porta l identita del conflitto vitest" -- cat "$T/rr.run/test-red/rossi.json"
printf 'tests/old.test.ts > vecchio caso\r\n' > "$T/inst-vt.txt"
expect 0 "^instabile: tests/old.test.ts > vecchio caso — " "rossi 1.8.1: --instabili con l identita vitest (CRLF) = instabile, esito OK" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-confl" --run-dir "$T/rr.run" --instabili "$T/inst-vt.txt"
# related(): a conflict in the file of T2 names T2 only
mkev "$T/ev-confl2" "$JU_RED" FAIL "$FE_RED
 FAIL  tests/fmt.test.ts > altro caso
AssertionError: expected 1 to be 2" FAIL
expect 1 "^conflitto: tests/fmt.test.ts > altro caso — AssertionError: expected 1 to be 2 <-> T2: [^;]*$" "rossi 1.8.1: conflitto nel file di T2 = solo T2" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-confl2" --run-dir "$T/rr.run"
printf '%s\n' "it('g', () => { expect(src).not.toContain('Titolo Tred') })" > "$R/modules/app/apps/admin/tests/tred-guard.test.ts"
expect 1 "^conflitto: modules/app/apps/admin/tests/tred-guard.test.ts:1 asserisce l assenza di Titolo Tred, che il piano aggiunge" "rossi: test esistente che vieta un valore aggiunto dal piano (forma ux-6) = conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
# 1.8.1 (G2-1): --instabili never touches a static conflict (red_absence), whatever the file lists
bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run" | sed -n 's/^conflitto: //p' > "$T/inst-st.txt"
printf 'modules/app/apps/admin/tests/tred-guard.test.ts:1\n' >> "$T/inst-st.txt"
expect 1 "^conflitto: modules/app/apps/admin/tests/tred-guard.test.ts:1 asserisce l assenza di Titolo Tred" "rossi 1.8.1: --instabili non spegne un conflitto statico (red_absence)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run" --instabili "$T/inst-st.txt"
expect 0 '"conflitti_suite": \[\]' "rossi 1.8.1: il conflitto statico non e' in conflitti_suite" -- cat "$T/rr.run/test-red/rossi.json"
rm -f "$R/modules/app/apps/admin/tests/tred-guard.test.ts"
# 1.8.0 (D5): an absence asserted INSIDE an acceptance test of the plan (T1 test_somma, T2 «fmt formatta») is its
# assertion, not a conflict; the same line in another test of the same file stays a conflict. Counterproof: without
# ESCLUDI-ACCETTAZIONE the «nessun conflitto» cases go red.
cp "$R/modules/api/tests/test_calc.py" "$T/test_calc.py.bak"; cp "$R/modules/app/apps/admin/tests/fmt.test.ts" "$T/fmt.test.ts.bak"
printf 'from app.services.calc import somma\n\ndef test_somma():\n    files = []\n    # commento\n    assert "Titolo Tred" not in files\n    assert somma(1, 2) == 3\n\n\n@pytest.mark.x\ndef test_altro():\n    assert "Titolo Tred" not in []\n' > "$R/modules/api/tests/test_calc.py"
printf "import { fmt } from '../utils/fmt'\nit('fmt formatta', () => {\n  expect(src).not.toContain('Titolo Tred')\n  expect(fmt(1)).toBe('1,00')\n})\nit('altro', () => {\n  expect(src).not.toContain('Titolo Tred')\n})\n" > "$R/modules/app/apps/admin/tests/fmt.test.ts"
refute "^conflitto: modules/api/tests/test_calc.py:6 " "rossi D5: assenza nel test di accettazione T1 (pytest) = nessun conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
refute "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:3 " "rossi D5: assenza nel test di accettazione T2 (vitest) = nessun conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
expect 1 "^conflitto: modules/api/tests/test_calc.py:12 asserisce l assenza di Titolo Tred" "rossi D5: la stessa assenza in un altro test dello stesso file (pytest) = conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
expect 1 "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:7 asserisce l assenza di Titolo Tred" "rossi D5: la stessa assenza in un altro test dello stesso file (vitest) = conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
sed -i '/^@pytest/,$d' "$R/modules/api/tests/test_calc.py"; sed -i '/^it(.altro/,$d' "$R/modules/app/apps/admin/tests/fmt.test.ts"
expect 0 "^rossi: esito=OK" "rossi D5: solo assenze dentro i test di accettazione = OK" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
# fail-closed: a dynamic title is never the plan test; a dynamic it after the plan test ends its body
printf "import { fmt } from '../utils/fmt'\nconst nome = 'fmt formatta'\nit(nome, () => {\n  expect(src).not.toContain('Titolo Tred')\n})\n" > "$R/modules/app/apps/admin/tests/fmt.test.ts"
expect 1 "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:4 asserisce l assenza di Titolo Tred" "rossi D5: titolo JS dinamico = conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
printf "import { fmt } from '../utils/fmt'\nit('fmt formatta', () => { expect(fmt(1)).toBe('1,00') })\nit(nome, () => {\n  expect(src).not.toContain('Titolo Tred')\n})\n" > "$R/modules/app/apps/admin/tests/fmt.test.ts"
expect 1 "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:4 asserisce l assenza di Titolo Tred" "rossi D5: un it dinamico dopo il test del piano ne chiude il corpo = conflitto" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-ok" --run-dir "$T/rr.run"
# homonyms: only the test that carries the plan name is excluded, not a method of a class or an it of another describe
# with the same last title (counterproof: Python first segment at any column, or JS last title alone: these cases go red)
printf 'class TestOld:\n    def test_somma(self):\n        assert "Titolo Tred" not in []\n\n\ndef test_somma():\n    assert "Titolo Tred" not in []\n' > "$R/modules/api/tests/test_calc.py"
printf "import { fmt } from '../utils/fmt'\ndescribe('legacy', () => {\n  it('formatta', () => {\n    expect(src).not.toContain('Titolo Tred')\n  })\n})\ndescribe('fmt', () => {\n  it('formatta', () => {\n    expect(src).not.toContain('Titolo Tred')\n  })\n})\n" > "$R/modules/app/apps/admin/tests/fmt.test.ts"
expect 1 "^conflitto: modules/api/tests/test_calc.py:3 asserisce l assenza di Titolo Tred" "rossi D5: metodo omonimo in una classe (pytest) = conflitto" -- bash "$PC" rossi "$T/f2t-desc.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
refute "^conflitto: modules/api/tests/test_calc.py:7 " "rossi D5: la funzione di modulo del piano (pytest) = nessun conflitto" -- bash "$PC" rossi "$T/f2t-desc.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
expect 1 "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:4 asserisce l assenza di Titolo Tred" "rossi D5: it omonimo in un altro describe (vitest) = conflitto" -- bash "$PC" rossi "$T/f2t-desc.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
refute "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:9 " "rossi D5: il «fmt > formatta» del piano (vitest) = nessun conflitto" -- bash "$PC" rossi "$T/f2t-desc.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
# ambiguous: the plan names «formatta» alone and two it carry it -> no exclusion
sed 's/fmt\.test\.ts::fmt formatta`/fmt.test.ts::formatta`/' "$T/f2t.md" > "$T/f2t-amb.md"
expect 1 "^conflitto: modules/app/apps/admin/tests/fmt.test.ts:9 asserisce l assenza di Titolo Tred" "rossi D5: nome ambiguo (due it) = conflitto" -- bash "$PC" rossi "$T/f2t-amb.md" --evidence "$T/ev-desc" --run-dir "$T/rr.run"
cp "$T/test_calc.py.bak" "$R/modules/api/tests/test_calc.py"; cp "$T/fmt.test.ts.bak" "$R/modules/app/apps/admin/tests/fmt.test.ts"
mkdir -p "$T/ev-blk"; printf '{"gate":"tests-be","esito":"BLOCKED","motivo":"venv assente"}\n' > "$T/ev-blk/tests-be.json"; cp "$T/ev-ok/tests-fe.json" "$T/ev-ok/tests-fe.log" "$T/ev-blk/"
expect 3 "^rossi: esito=BLOCKED — .*tests-be: esito BLOCKED \(venv assente\)" "rossi: gate BLOCKED = BLOCKED (mai OK)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-blk" --run-dir "$T/rr.run"
# pk04b-2: NOT RUN (with the space, phase-result.schema.json) as SKIPPED: the module tests are non_eseguito with
# the gate reason, never blocked (exit other than 3). NOT_RUN with the underscore stays unknown: blocked.
mkdir -p "$T/ev-nr"; printf '{"gate":"tests-be","esito":"NOT RUN","motivo":"nessun comando di test dichiarato"}\n' > "$T/ev-nr/tests-be.json"; cp "$T/ev-ok/tests-fe.json" "$T/ev-ok/tests-fe.log" "$T/ev-nr/"
expect 1 "^rosso T1: non_eseguito — gate tests-be NOT RUN: nessun comando di test dichiarato$" "rossi: gate NOT RUN = test non_eseguito con il motivo del gate, uscita 1 (non 3)" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-nr" --run-dir "$T/rr.run"
sed 's/"NOT RUN"/"NOT_RUN"/' "$T/ev-nr/tests-be.json" > "$T/ev-nr/x" && mkdir -p "$T/ev-nr2" && mv "$T/ev-nr/x" "$T/ev-nr2/tests-be.json" && cp "$T/ev-ok/tests-fe.json" "$T/ev-ok/tests-fe.log" "$T/ev-nr2/"
expect 3 "^rossi: esito=BLOCKED — .*tests-be: esito NOT_RUN" "rossi: gate NOT_RUN (trattino basso) = sconosciuto, BLOCKED" -- bash "$PC" rossi "$T/f2t.md" --evidence "$T/ev-nr2" --run-dir "$T/rr.run"
# counterproof: without NOT RUN in the list of the outcomes read, the gate ends up among the blocked ones (exit 3)
if mutpc nr 's/("PASS", "FAIL", "SKIPPED", "NOT RUN")/("PASS", "FAIL", "SKIPPED")/'; then
  expect 3 "^rossi: esito=BLOCKED — .*tests-be: esito NOT RUN" "controprova: senza NOT RUN fra gli esiti letti il gate e' bloccato" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-nr/plan-check.sh" rossi "$T/f2t.md" --evidence "$T/ev-nr" --run-dir "$T/rr.run"
else echo "FAIL [controprova NOT RUN: la mutazione non si applica]"; fail=$((fail+1)); fi
# stubs, absorbed counterproofs (L2) and recheck for finalize
expect 0 "^stub modules/app/apps/admin/utils/fmt.ts: fmt$" "stubs: simboli degli stub registrati" -- bash "$PC" stubs "$T/f2t.md"
expect 0 "^gen: mutazione T1 assorbita \(L2\)$" "gen: file nuovo con rosso dimostrato e simboli testati = assorbita" -- bash "$PC" gen "$T/f2t.md"
expect 0 '"assorbita": true' "gen: mutations.json con assorbita" -- cat "$T/f2t.run/counterproof/mutations.json"
mkdir -p "$T/cptmp4" "$T/cpout4"
expect 0 "^0 0 1 0$" "prep di counterproof.sh: l'assorbita non si esegue" -- env NOMI_TEST_PY="$CP_NT" "$FIC_PY" "$T/cp.py" prep "$T/f2t.run/counterproof/mutations.json" "$R" "$T/cptmp4" "$T/cpout4"
expect 0 '"esito": "assorbita"' "prep: <id>.json con esito assorbita" -- cat "$T/cpout4/T1.json"
expect 0 "^L2 T1: OK$" "l2: condizioni valide sul codice attuale" -- bash "$PC" l2 "$T/f2t.md"
# 1.9.3 (S5): a test corrected on a finding of the review (correzioni.json famiglia rilievo-test): never absorbed
cp -r "$T/f2t.run" "$T/f2t-rt.run"; printf '{"T1": {"test": "T1", "famiglia": "rilievo-test"}}\n' > "$T/f2t-rt.run/test-red/correzioni.json"
expect 0 "^L2 T1: NO — test corretto su un rilievo della review dopo test-red" "S5 l2: la controprova di un Tn corretto su rilievo non e' assorbita" -- bash "$PC" l2 "$T/f2t.md" --run-dir "$T/f2t-rt.run"
printf '{"T1": {"test": "T1", "classe": "stato-condiviso"}}\n' > "$T/f2t-rt.run/test-red/correzioni.json"
expect 0 "^L2 T1: OK$" "S5 l2: una correzione test-difettoso (senza famiglia rilievo-test) resta come in 1.9.0" -- bash "$PC" l2 "$T/f2t.md" --run-dir "$T/f2t-rt.run"
printf '{"T1": {"test": "T1", "famiglia": "rilievo-test"}}\n' > "$T/f2t-rt.run/test-red/correzioni.json"
if mutpc s5l2 's/^    if isinstance(c, dict) and c.get("famiglia") == "rilievo-test":  # L2-RILIEVO$/    if False:/'; then
  expect 0 "^L2 T1: OK$" "controprova S5: senza la famiglia in l2_why la controprova del Tn corretto su rilievo resta assorbita (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5l2/plan-check.sh" l2 "$T/f2t.md" --run-dir "$T/f2t-rt.run"
else echo "FAIL [controprova S5 l2: la mutazione non si applica]"; fail=$((fail+1)); fi
cp -r "$T/f2t.run" "$T/f2t-b.run"
printf 'def somma(a, b):\n    return 0\n\ndef aiuto():\n    return 1\n' > "$R/modules/api/app/services/calc.py"
bash "$PC" stubs "$T/f2t.md" --run-dir "$T/f2t-b.run" >/dev/null
expect 0 "^mutazioni: 1$" "L2: simbolo esportato non testato, gen" -- bash "$PC" gen "$T/f2t.md" --run-dir "$T/f2t-b.run"
refute "assorbita" "L2: file nuovo con un simbolo esportato non testato = controprova non assorbita" -- cat "$T/f2t-b.run/counterproof/mutations.json"
expect 0 "^L2 T1: NO — simbolo esportato non testato .*aiuto" "l2: il motivo" -- bash "$PC" l2 "$T/f2t.md" --run-dir "$T/f2t-b.run"
expect 0 "^L2 T1: NO — exported symbol tested by no acceptance test: .*aiuto" "en (MAAT_LINGUA=en) l2: il prefisso L2 <id>: NO — resta, il motivo in inglese" -- env MAAT_LINGUA=en bash "$PC" l2 "$T/f2t.md" --run-dir "$T/f2t-b.run"
refute "simbolo esportato" "en (MAAT_LINGUA=en) l2: nessun motivo italiano" -- env MAAT_LINGUA=en bash "$PC" l2 "$T/f2t.md" --run-dir "$T/f2t-b.run"
expect 0 "^L2 T1: NO — gli stub non coprono tutti e soli i simboli nuovi" "l2: un export aggiunto dopo test-red = non piu' assorbita" -- bash "$PC" l2 "$T/f2t.md"
# harness-pt15: gen decides L2 with the finalize criterion (stub = symbols exported NOW). Counterproof: with
# l2_eval(..., False) in gen (as it was) here T1 goes back to absorbed, and finalize then rejects it (l2 NO above).
cp -r "$T/f2t.run" "$T/f2t-c.run"
expect 0 "^mutazioni: 1$" "L2 in gen dopo l'implementazione: gen" -- bash "$PC" gen "$T/f2t.md" --run-dir "$T/f2t-c.run"
refute "assorbita" "gen: stub che non coprono un export aggiunto dopo test-red = non assorbita (come l2 per finalize)" -- cat "$T/f2t-c.run/counterproof/mutations.json"
printf 'def somma(a, b):\n    return 0\n' > "$R/modules/api/app/services/calc.py"
printf '\n# cambiato\n' >> "$R/modules/api/tests/test_calc.py"
expect 0 "^L2 T1: NO — impronta dei test di accettazione cambiata" "l2: test di accettazione cambiato = non assorbita" -- bash "$PC" l2 "$T/f2t.md"
printf 'from app.services.calc import somma\n\ndef test_somma():\n    assert somma(1, 2) == 3\n' > "$R/modules/api/tests/test_calc.py"

# ── Maat 1.3.0: the English forms (written from 1.3.0 on) next to the Italian ones (still accepted) ──────────
# For every rule group an English fixture with the same outcome as the Italian one; a mixed spec accepted section
# by section; the same section in both languages = VIOLAZIONE. The English fixtures live in $E, so the oracle at
# the end (old script against the new one) runs on the Italian fixtures only.
E="$T/en"; mkdir -p "$E"
spec_en() {
cat <<'EOF'
# Title
## Context
Context of the feature.
## Functional requirements
1. The `status` filter applies.
## Implementation plan
Plan status: DRAFT
Test level: std
Risk surfaces: permissions, shared-logic
### Steps
1. Change `modules/api/app/services/foo.py` in `apply_filter()`.
2. Reuse `modules/api/app/services/foo.py` in the router.
3. No effect on `std` or `true`.
```text
Plan status: APPROVED
example inside a fence
```
## ⚠️ Note inside the plan
The H2 above does NOT close the plan section.
### Test plan
- case 1: `test_foo.py::test_filter` red if: the filter is ignored
- [floor: permissions] `test_perm.py::test_forbidden` red if: the 403 disappears
### Plan review changelog
- Round 1: fixed the path of `apply_filter()`; removed `only_in_changelog`.
## Implementation review
Review status: APPROVED
EOF
}
spec_en > "$E/base.md"
# lint and contract: the same outcomes as the Italian reference spec (same line numbers)
expect 0 "lint: OK" "en lint: spec di riferimento inglese pulita" -- bash "$PC" lint "$E/base.md"
expect 0 "lint: OK" "en lint: identica alla baseline" -- bash "$PC" lint "$E/base.md" --baseline "$E/base.md"
expect 0 "^Superfici a rischio: permissions, shared-logic$" "en contract: la dichiarazione come scritta" -- bash "$PC" contract "$E/base.md"
expect 0 "^Pavimento: permessi \(riga 22\)$" "en contract: [floor: permissions] = pavimento sulla critica permessi" -- bash "$PC" contract "$E/base.md"
refute "^Obbligo" "en contract: con [floor:] nessun obbligo" -- bash "$PC" contract "$E/base.md"
expect 0 "^Piano di test: offset=20 limit=3$" "en contract: range di ### Test plan" -- bash "$PC" contract "$E/base.md"
sed 's/^Context of the feature\./Context changed./' "$E/base.md" > "$E/above.md"
expect 1 "sezioni della SPEC" "en lint: spec sopra ## Implementation plan modificata = VIOLAZIONE" -- bash "$PC" lint "$E/above.md" --baseline "$E/base.md"
sed 's/^Review status: APPROVED/Review status: NEEDS_CHANGES/' "$E/base.md" > "$E/rev.md"
expect 1 "Review implementazione" "en lint: ## Implementation review toccata = VIOLAZIONE" -- bash "$PC" lint "$E/rev.md" --baseline "$E/base.md"
sed 's/^- Round 1: fixed/Test level: full\n- Round 1: fixed/' "$E/base.md" > "$E/clog.md"
expect 1 "'Test level:' compare 2 volte" "en lint: letterale nel ### Plan review changelog = VIOLAZIONE" -- bash "$PC" lint "$E/clog.md"
sed 's/^Risk surfaces: .*/&\nRisk surfaces: permissions/' "$E/base.md" > "$E/dupdecl.md"
expect 1 "'Superfici a rischio:' compare 2 volte" "en lint: Risk surfaces: due volte = VIOLAZIONE" -- bash "$PC" lint "$E/dupdecl.md"
sed 's/^Risk surfaces: .*/&\nSuperfici a rischio: permessi/' "$E/base.md" > "$E/dupdecl2.md"
expect 1 "'Superfici a rischio:' compare 2 volte" "en lint: Risk surfaces: e Superfici a rischio: insieme = VIOLAZIONE" -- bash "$PC" lint "$E/dupdecl2.md"
sed 's/^Risk surfaces: permissions, shared-logic/Risk surfaces: permissions, auth/' "$E/base.md" > "$E/voc.md"
expect 1 "superficie sconosciuta 'auth'" "en lint: token fuori vocabolario = VIOLAZIONE" -- bash "$PC" lint "$E/voc.md"
sed 's/^Risk surfaces: permissions, shared-logic/Risk surfaces: shared-logic/' "$E/base.md" > "$E/pav.md"
expect 1 "non dichiarata" "en lint: [floor:] su superficie non dichiarata = VIOLAZIONE" -- bash "$PC" lint "$E/pav.md"
sed 's/^Risk surfaces: permissions, shared-logic/Risk surfaces: permissions, shared-logic, data/; s/\[floor: permissions\]/[floor: shared-logic]/' "$E/base.md" > "$E/pav2.md"
expect 1 "solo per le superfici critiche" "en lint: [floor:] su superficie non critica = VIOLAZIONE" -- bash "$PC" lint "$E/pav2.md"
sed 's/^- \[floor: permissions\].*/&\n- [pavimento: permessi] `test_perm.py::test_other` rosso se: x/' "$E/base.md" > "$E/pav3.md"
expect 1 "piu' di una riga \[pavimento: permessi\]" "en lint: [floor: permissions] e [pavimento: permessi] = due pavimenti = VIOLAZIONE" -- bash "$PC" lint "$E/pav3.md"
sed 's/^Risk surfaces: permissions, shared-logic/Risk surfaces: none, permissions/' "$E/base.md" > "$E/none.md"
expect 1 "'nessuna' insieme" "en lint: 'none' con altre superfici = VIOLAZIONE" -- bash "$PC" lint "$E/none.md"
sed 's/^Risk surfaces: permissions, shared-logic/Risk surfaces: `permissions`, `shared-logic`/' "$E/base.md" > "$E/bt.md"
expect 0 "lint: OK" "en lint: token fra backtick = accettati" -- bash "$PC" lint "$E/bt.md"
# ⚠️ Surface <token> and the "static sufficient:" waiver
sed 's/\[floor: permissions\] //' "$E/base.md" > "$E/nopav.md"
expect 0 "AVVISO: superficie critica 'permessi'" "en lint: critica senza [floor:] ne' ⚠️ = AVVISO" -- bash "$PC" lint "$E/nopav.md"
expect 0 "^Obbligo: permessi — né pavimento né ⚠️$" "en contract: critica scoperta = obbligo" -- bash "$PC" contract "$E/nopav.md"
sed 's/^- case 1:.*/&\n- ⚠️ Surface permissions not covered by the gates at level std/' "$E/nopav.md" > "$E/warnln.md"
refute "superficie critica 'permessi'" "en lint: la riga ⚠️ Surface permissions soddisfa la critica" -- bash "$PC" lint "$E/warnln.md"
expect 0 "^Obbligo: permessi — ⚠️ senza deroga \(riga 22\)$" "en contract: ⚠️ Surface senza deroga = obbligo" -- bash "$PC" contract "$E/warnln.md"
expect 0 "^Rischio: riga 22 — ⚠️ Surface permissions not covered" "en contract: la riga ⚠️ Surface e' un focus di rischio" -- bash "$PC" contract "$E/warnln.md"
sed 's/^- case 1:.*/&\n- ⚠️ Surface api-contract not covered by the gates at level std/' "$E/nopav.md" > "$E/warnother.md"
expect 0 "AVVISO: superficie critica 'permessi'" "en lint: ⚠️ Surface su un'altra superficie non copre la critica" -- bash "$PC" lint "$E/warnother.md"
sed 's/^- ⚠️ Surface permissions .*/& — static sufficient: rename of a constant/' "$E/warnln.md" > "$E/waiver.md"
expect 0 "^Statica sufficiente: permessi — rename of a constant \(riga 22\)$" "en contract: deroga static sufficient con motivo" -- bash "$PC" contract "$E/waiver.md"
refute "deroga" "en lint: deroga con motivo sulla stessa riga = nessun avviso" -- bash "$PC" lint "$E/waiver.md"
sed 's/^- ⚠️ Surface permissions .*/& — static sufficient:/' "$E/warnln.md" > "$E/wvoid.md"
expect 0 "AVVISO: riga 22: deroga 'statica sufficiente:' senza motivo" "en lint: static sufficient senza motivo = AVVISO" -- bash "$PC" lint "$E/wvoid.md"
sed 's/^- ⚠️ Surface permissions .*/& —\n  static sufficient: rename/' "$E/warnln.md" > "$E/wsplit.md"
expect 0 "AVVISO: riga 22: la deroga continua a capo" "en lint: deroga spezzata a capo = AVVISO" -- bash "$PC" lint "$E/wsplit.md"
grep -v 'test_perm.py::test_forbidden' "$E/warnln.md" | sed 's/^Test level: std$/Test level: min/' > "$E/minwarn.md"
refute "righe al livello min" "en lint: a min, 1 caso + riga ⚠️ Surface = entro il tetto" -- bash "$PC" lint "$E/minwarn.md"
# basis: the English changelog stays out of the plan fingerprint, like the Italian one
expect 0 "^Status: LEGACY$" "en basis: nessuna Approved basis = LEGACY" -- bash "$PC" basis "$E/base.md"
cure=$(bash "$PC" basis "$E/base.md" | sed -n 's/^Basis: //p')
sed "s/^Risk surfaces: .*/&\nApproved basis: $cure/" "$E/base.md" > "$E/ab.md"
expect 0 "^Status: FRESH$" "en basis: approvata = FRESH" -- bash "$PC" basis "$E/ab.md"
sed 's/^- Round 1: fixed.*/&\nCycle metric: rounds=1/' "$E/ab.md" > "$E/ab-clog.md"
expect 0 "^Status: FRESH$" "en basis: solo ### Plan review changelog cambiato = FRESH (fuori dall'impronta)" -- bash "$PC" basis "$E/ab-clog.md"
sed 's/^Review status: APPROVED/Review status: NEEDS_CHANGES/' "$E/ab.md" > "$E/ab-rev.md"
expect 0 "^Status: FRESH$" "en basis: solo ## Implementation review cambiata = FRESH" -- bash "$PC" basis "$E/ab-rev.md"
sed 's/in the router\./in the router and in the job./' "$E/ab.md" > "$E/ab-plan.md"
expect 0 "^Status: STALE \(plan\)$" "en basis: controprova, corpo del piano cambiato = STALE (plan)" -- bash "$PC" basis "$E/ab-plan.md"
# the English changelog heading is excluded like the Italian one: same fingerprint whatever its language
sed 's/^### Changelog revisione piano$/### Plan review changelog/' "$T/base.md" > "$E/it-clog-en.md"
bit=$(bash "$PC" basis "$T/base.md" | sed -n 's/^Basis: //p'); ben=$(bash "$PC" basis "$E/it-clog-en.md" | sed -n 's/^Basis: //p')
[ -n "$bit" ] && [ "$bit" = "$ben" ] && pass=$((pass+1)) || { echo "FAIL [en basis: changelog italiano o inglese = stessa impronta ($bit / $ben)]"; fail=$((fail+1)); }
# mixed spec, accepted section by section: Italian H2 and status lines, English H3, floor and changelog →
# the contract is the one of the Italian reference spec, line by line
sed 's/^### Piano di test$/### Test plan/; s/\[pavimento: permessi\]/[floor: permissions]/; s/^### Changelog revisione piano$/### Plan review changelog/' "$T/base.md" > "$E/mix.md"
expect 0 "lint: OK" "mista lint: titoli italiani e inglesi insieme = pulita" -- bash "$PC" lint "$E/mix.md"
d=$(diff <(bash "$PC" contract "$T/base.md") <(bash "$PC" contract "$E/mix.md"))
[ -z "$d" ] && pass=$((pass+1)) || { echo "FAIL [mista contract: uguale a quello della spec italiana]"; printf '%s\n' "$d" | sed 's/^/    /'; fail=$((fail+1)); }
sed 's/^## Piano di implementazione$/## Implementation plan/; s/^Superfici a rischio: permessi, logica-condivisa$/Risk surfaces: permissions, logica-condivisa/' "$T/base.md" > "$E/mix2.md"
expect 0 "lint: OK" "mista lint: H2 inglese, H3 italiani, token misti = pulita" -- bash "$PC" lint "$E/mix2.md"
expect 0 "^Pavimento: permessi \(riga 22\)$" "mista contract: [pavimento: permessi] sotto ## Implementation plan" -- bash "$PC" contract "$E/mix2.md"
# the same section in both languages = VIOLAZIONE (H2 zone and H3)
sed 's/^- caso 1:.*/&\n### Test plan\n- case 2/' "$T/base.md" > "$E/dup-h3.md"
expect 1 "VIOLAZIONE: '### Piano di test' e '### Test plan' insieme nel piano" "doppione: ### Piano di test e ### Test plan = VIOLAZIONE" -- bash "$PC" lint "$E/dup-h3.md"
sed 's/^- Giro 1: corretto.*/&\n### Plan review changelog\n- Round 2./' "$T/base.md" > "$E/dup-clog.md"
expect 1 "VIOLAZIONE: '### Changelog revisione piano' e '### Plan review changelog' insieme" "doppione: changelog nelle due lingue = VIOLAZIONE" -- bash "$PC" lint "$E/dup-clog.md"
sed 's/^Review status: APPROVED/&\n## Implementation review\nReview status: APPROVED/' "$T/base.md" > "$E/dup-rev.md"
expect 1 "VIOLAZIONE: '## Review implementazione' e '## Implementation review' insieme" "doppione: ## Review implementazione e ## Implementation review = VIOLAZIONE" -- bash "$PC" lint "$E/dup-rev.md"
sed 's/^Plan status: DRAFT/## Implementation plan\n&/' "$T/base.md" > "$E/dup-h2.md"
expect 1 "VIOLAZIONE: '## Piano di implementazione' e '## Implementation plan' insieme" "doppione: ## Piano di implementazione e ## Implementation plan = VIOLAZIONE" -- bash "$PC" lint "$E/dup-h2.md"
sed 's/^# Titolo$/&\nFiglie: spec-a, spec-b\nChildren: spec-a, spec-b/' "$T/base.md" > "$E/dup-figlie.md"
expect 1 "VIOLAZIONE: 'Figlie:' e 'Children:' insieme sopra il piano" "doppione: Figlie: e Children: = VIOLAZIONE" -- bash "$PC" lint "$E/dup-figlie.md"
refute "due lingue" "doppione: controprova, la spec di riferimento italiana non ha doppioni" -- bash "$PC" lint "$T/base.md"

# format 2 in English: the same outcomes as spec2, and the SAME generated mutations.json (Italian tokens)
spec2_en() {
cat <<'EOF'
# Title
## Functional requirements
1. FR1 — a salesperson does not change the goal.
2. FR2 — the bar appears.
3. FR3 — the text of the bar.
## Implementation plan
Plan format: 2
Plan status: DRAFT
Test level: std
Risk surfaces: permissions, api-contract
### Decisions
The 403 applies to whoever cannot edit.
| input | output |
|---|---|
| salesperson | 403 |
### Touched files
- `modules/api/app/routers/goals.py`
- `modules/api/tests/test_goals.py`
- `modules/app/apps/admin/components/Bar.vue`
- `modules/app/apps/admin/tests/bar.test.ts`
### Steps
#### Block B1 — backend
writes: `modules/api/app/routers/goals.py`, `modules/api/tests/test_goals.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `modules/api/app/routers/goals.py` | `update_goal()`: 403 to whoever cannot | T1 |
| P2 | `modules/api/tests/test_goals.py` | new case | T1 |

#### Block B2 — frontend
writes: `modules/app/apps/admin/components/Bar.vue`, `modules/app/apps/admin/tests/bar.test.ts`
after: B1

| id | file | change | test |
|---|---|---|---|
| P3 | `modules/app/apps/admin/components/Bar.vue` | the bar | T2 |
### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P1, P2 | T1 |
| FR2 | P3 | T2 |
| FR3 | P3 | not verifiable by a test: text only |
### Strings and data-test
| action | type | value |
|---|---|---|
| adds | data-test | `goals-company-bar` |
### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1 | `modules/api/tests/test_goals.py::test_update_denied` (new) | red if: the salesperson updates | `modules/api/app/routers/goals.py` · `update_goal` · `if not can_edit:` → `if False:` · red if: `assert 200 == 403` |
| T2 | FR2 | `modules/app/apps/admin/tests/bar.test.ts::bar` (new) | red if: the bar is missing, `expected false to be true` | — |
- [floor: permissions] T1
### Plan review changelog
- Round 1: first plan.
EOF
}
spec2_en > "$E/f2.md"
expect 0 "^lint2: OK$" "en lint2: piano formato 2 inglese pulito (spec FR/AC: tracciabilita OK)" -- bash "$PC" lint2 "$E/f2.md"
expect 0 "AVVISO: .*goals-company-bar aggiunto dal piano ma gia presente" "en lint2: adds | data-test gia presente = AVVISO" -- bash "$PC" lint2 "$E/f2.md"
expect 0 "lint: OK" "en lint: il formato 2 inglese passa il lint" -- bash "$PC" lint "$E/f2.md"
refute "righe al livello" "en lint: intestazione della tabella inglese fuori dal tetto" -- bash "$PC" lint "$E/f2.md"
sed 's/^| T2 | FR2 |/| T2 | FR1 |/' "$E/f2.md" > "$E/f2-noreq.md"
expect 1 "VIOLAZIONE: riga [0-9]+: requisito FR2 senza test" "en lint2: requisito senza test = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-noreq.md"
refute "requisito FR3" "en lint2: 'not verifiable' esenta il requisito" -- bash "$PC" lint2 "$E/f2-noreq.md"
grep -v '^- `modules/app/apps/admin/components/Bar.vue`$' "$E/f2.md" > "$E/f2-nofile.md"
expect 1 "VIOLAZIONE: riga [0-9]+: passo P3: modules/app/apps/admin/components/Bar.vue non e nella lista ### File toccati" "en lint2: file di un passo fuori da ### Touched files = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-nofile.md"
sed 's/^| P3 | \(.*\) | T2 |$/| P3 | \1 | — |/' "$E/f2.md" > "$E/f2-nostep.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2 non compare in nessun passo" "en lint2: test fuori da un passo = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-nostep.md"
# invariance in English, singular and plural forms
inv=0
for w in "stays green:" "**Remain green** with:" "keep passing:" "remains green:" "stay green:" "keeps passing:"; do
  inv=$((inv + 1))
  sed "s/^| T2 | FR2 | \(\`[^\`]*\`\) (new) | red if: /| T2 | FR2 | \1 | $w /" "$E/f2.md" > "$E/f2-inv$inv.md"
  expect 1 "VIOLAZIONE: riga [0-9]+: test T2: asserzione \"resta verde\"" "en lint2: '$w' nel Test plan = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-inv$inv.md"
done
sed 's/^| T2 | FR2 | \(`[^`]*`\) (new) | red if: /| T2 | FR2 | \1 (new) | red if: the old case stays green but /' "$E/f2.md" > "$E/f2-inv-mid.md"
expect 0 "^lint2: OK$" "en lint2: 'stays green' a meta asserzione = pulito" -- bash "$PC" lint2 "$E/f2-inv-mid.md"
awk '!(/^writes:/ && ++n == 2)' "$E/f2.md" > "$E/f2-nowrites.md"
expect 1 "VIOLAZIONE: riga [0-9]+: blocco B2 senza scrive:" "en lint2: blocco senza writes: = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-nowrites.md"
sed 's/^#### Block B1 — backend$/Block B1 — backend/' "$E/f2.md" > "$E/f2-noblock.md"
expect 1 "VIOLAZIONE: riga [0-9]+: passo P1 fuori da un blocco" "en lint2: passo fuori da un #### Block = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-noblock.md"
sed 's/^| adds | data-test | `goals-company-bar` |$/&\n| removes | data-test | `goals-old-section` |/' "$E/f2.md" > "$E/f2-rm.md"
expect 1 "VIOLAZIONE: riga [0-9]+: data-test goals-old-section tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/old.test.ts:1" "en lint2: removes | data-test ancora asserito = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-rm.md"
sed 's/^| adds | data-test | `goals-company-bar` |$/&\n| removes | string | `Scaduto` |/' "$E/f2.md" > "$E/f2-pos.md"
expect 1 "VIOLAZIONE: riga [0-9]+: stringa Scaduto tolto dal piano ma ancora asserito da modules/app/apps/admin/tests/pos.test.ts:1" "en lint2: removes | string asserita = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-pos.md"
sed 's/^| action | type | value |$/| action | type | value | verified |/; s/^| removes | string | `Scaduto` |$/| removes | string | `Scaduto` | `modules\/app\/apps\/admin\/tests\/pos.test.ts` — rewritten by flow X |/' "$E/f2-pos.md" > "$E/f2-ver.md"
expect 0 "^lint2: OK$" "en lint2: colonna verified sul file = pulito" -- bash "$PC" lint2 "$E/f2-ver.md"
expect 0 "AVVISO: .*stringa Scaduto tolto dal piano, asserito da modules/app/apps/admin/tests/pos.test.ts:1: deroga verificato \(rewritten by flow X\)" "en lint2: la deroga verified resta un AVVISO col motivo" -- bash "$PC" lint2 "$E/f2-ver.md"
sed 's/ · red if: `assert 200 == 403` |$/ |/' "$E/f2.md" > "$E/f2-badmut.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T1: mutazione illeggibile" "en lint2: mutazione senza red if = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-badmut.md"
sed 's/^| T2 | FR2 | \(.*\) | — |$/| T2 | FR2 | \1 | `modules\/api\/app\/routers\/goals.py` · `update_goal` · `raise Forbidden()` → (empty) · red if: `expected` |/' "$E/f2.md" > "$E/f2-cross.md"
expect 1 "VIOLAZIONE: riga [0-9]+: test T2: file e test in moduli diversi" "en lint2: mutazione con (empty) e red if letta (moduli diversi = VIOLAZIONE)" -- bash "$PC" lint2 "$E/f2-cross.md"
sed 's/^- \[floor: permissions\] T1$/&\n- ⚠️ Open risk: the bar blinks/' "$E/f2.md" > "$E/f2-risk.md"
expect 1 "VIOLAZIONE: riga [0-9]+: rischio aperto senza un test assegnato" "en lint2: ⚠️ Open risk senza test = VIOLAZIONE" -- bash "$PC" lint2 "$E/f2-risk.md"
sed 's/^- ⚠️ Open risk: the bar blinks$/& — T2/' "$E/f2-risk.md" > "$E/f2-risk-ok.md"
expect 0 "^lint2: OK$" "en lint2: ⚠️ Open risk con il suo test = pulito" -- bash "$PC" lint2 "$E/f2-risk-ok.md"
expect 0 "^Rischio: riga [0-9]+ — ⚠️ Open risk: the bar blinks — T2$" "en contract: ⚠️ Open risk e' un focus di rischio" -- bash "$PC" contract "$E/f2-risk-ok.md"
sed 's/^### Decisions$/### Decisioni\nx\n### Decisions/' "$E/f2.md" > "$E/f2-dup.md"
expect 1 "VIOLAZIONE: riga [0-9]+: sezione ### Decisioni ripetuta" "en lint2: ### Decisioni e ### Decisions = sezione ripetuta" -- bash "$PC" lint2 "$E/f2-dup.md"
expect 1 "VIOLAZIONE: '### Decisioni' e '### Decisions' insieme nel piano" "en lint: ### Decisioni e ### Decisions = VIOLAZIONE" -- bash "$PC" lint "$E/f2-dup.md"
# gen: the same procedure and the same mutations.json as the Italian plan (canonical tokens, superficie permessi)
expect 0 "^mutazioni: 1$" "en gen: una mutazione dalla tabella inglese" -- bash "$PC" gen "$E/f2.md"
expect 0 '"superficie": "permessi"' "en gen: [floor: permissions] = superficie permessi (token canonico) in mutations.json" -- cat "$E/f2.run/counterproof/mutations.json"
bash "$PC" gen "$T/f2.md" --run-dir "$E/it-f2.run" >/dev/null 2>&1
cmp -s "$E/it-f2.run/counterproof/mutations.json" "$E/f2.run/counterproof/mutations.json" && pass=$((pass+1)) ||
  { echo "FAIL [en gen: mutations.json identico a quello del piano italiano]"; diff "$E/it-f2.run/counterproof/mutations.json" "$E/f2.run/counterproof/mutations.json" | sed 's/^/    /'; fail=$((fail+1)); }
keyl() { grep -E '^(Plan format|Test level|vitest|pytest|altri|mutazioni|blocco [^:]*):' "$1"; }
d=$(diff <(keyl "$E/it-f2.run/gen/procedura.txt") <(keyl "$E/f2.run/gen/procedura.txt"))
[ -z "$d" ] && [ -n "$(keyl "$E/f2.run/gen/procedura.txt")" ] && pass=$((pass+1)) || { echo "FAIL [en gen: procedura.txt uguale a quella italiana (livello, liste, blocchi con dopo=nessuno)]"; printf '%s\n' "$d" | sed 's/^/    /'; fail=$((fail+1)); }
# mixed format 2 plan: Italian traceability and decisions, English steps, blocks and test table
sed 's/^### Passi$/### Steps/; s/^#### Blocco /#### Block /; s/^scrive:/writes:/; s/^dopo: nessuno$/after: none/; s/^dopo:/after:/; s/^| id | file | modifica | test |$/| id | file | change | test |/; s/^### Piano di test$/### Test plan/; s/^| ID | requisito | file | asserzione | mutazione |$/| ID | requirement | file | assertion | mutation |/' "$T/f2.md" > "$E/f2-mix.md"
expect 0 "^lint2: OK$" "mista lint2: formato 2 con sezioni italiane e inglesi = pulito" -- bash "$PC" lint2 "$E/f2-mix.md"
bash "$PC" gen "$E/f2-mix.md" >/dev/null 2>&1
cmp -s "$E/it-f2.run/counterproof/mutations.json" "$E/f2-mix.run/counterproof/mutations.json" && pass=$((pass+1)) ||
  { echo "FAIL [mista gen: mutations.json identico a quello del piano italiano]"; fail=$((fail+1)); }
# route: Risk surfaces in English and the Italian maat.json rules on the same paths = no disagreement
expect 0 "^Superfici rilevate: permessi, contratto-api$" "en route: superfici rilevate dai percorsi" -- bash "$PC" route "$E/f2.md"
expect 0 "^Superfici dichiarate: permessi, contratto-api$" "en route: Risk surfaces: permissions, api-contract = dichiarate permessi, contratto-api" -- bash "$PC" route "$E/f2.md"
refute "^Discordanza" "en route: Risk surfaces inglese + regola maat.json italiana sullo stesso percorso = nessuna discordanza" -- bash "$PC" route "$E/f2.md"
sed 's/^Risk surfaces: permissions, api-contract$/Risk surfaces: none/' "$E/f2.md" > "$E/f2-decl.md"
expect 0 "^Discordanza: rilevata e non dichiarata: permessi, contratto-api$" "en route: none con superfici rilevate = discordanza" -- bash "$PC" route "$E/f2-decl.md"
printf '%s\n' "# T" "## Implementation plan" "Plan status: DRAFT" "Test level: min" "Risk surfaces: none" \
  "1. In \`modules/app/apps/admin/components/Bar.vue\` change the text." > "$E/light.md"
expect 0 "^Percorso: leggero" "en route: Risk surfaces: none, piano piccolo = Percorso: leggero" -- bash "$PC" route "$E/light.md"
# maat.json with English superficie values: mapped to the canonical token → an Italian declaration agrees
"$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8"))
m = {"permessi": "permissions", "dati": "data", "contratto-api": "api-contract", "logica-condivisa": "shared-logic"}
for x in c["piano"]["superfici_critiche"]:
    x["superficie"] = m.get(x["superficie"], x["superficie"])
json.dump(c, open(sys.argv[2], "w", encoding="utf-8"), indent=1)' "$R/.claude/maat.json" "$E/maat-en.json"
expect 0 "^Superfici rilevate: permessi, contratto-api$" "en maat.json: superficie inglese mappata al token canonico" -- env MAAT_CONFIG="$E/maat-en.json" bash "$PC" route "$T/f2.md"
refute "^Discordanza" "en maat.json: superficie inglese + dichiarazione italiana = nessuna discordanza" -- env MAAT_CONFIG="$E/maat-en.json" bash "$PC" route "$T/f2.md"
grep -q '"permissions"' "$E/maat-en.json" && pass=$((pass+1)) || { echo "FAIL [en maat.json: la configurazione di prova non ha valori inglesi]"; fail=$((fail+1)); }
# skeleton and the "Split: rejected" decision
expect 0 "^Scheletro: SOTTO IL TETTO" "en skeleton: sotto il tetto" -- bash "$PC" skeleton "$E/f2.md"
expect 0 "^Passi: 3 \(tetto 15\)$" "en skeleton: conta i passi di ### Steps" -- bash "$PC" skeleton "$E/f2.md"
expect 0 "^File: 4 \(tetto 40\)$" "en skeleton: conta i file (Touched files + passi)" -- bash "$PC" skeleton "$E/f2.md"
expect 0 "^Superfici: permessi, contratto-api$" "en skeleton: superfici canoniche" -- bash "$PC" skeleton "$E/f2.md"
awk '{ print } /^\| P3 \|/ { for (i = 4; i <= 16; i++) printf "| P%d | `modules/app/apps/admin/components/Bar.vue` | x | T2 |\n", i }' "$E/f2.md" > "$E/sk-passi.md"
expect 1 "^Scheletro: SOPRA IL TETTO — passi 16 > 15: proposta di taglio" "en skeleton: 16 passi = sopra il tetto" -- bash "$PC" skeleton "$E/sk-passi.md"
sed 's/^# Title$/&\nSplit: rejected — 2026-10-30, single plan/' "$E/sk-passi.md" > "$E/sk-rejected.md"
expect 0 "^Scheletro: SOPRA IL TETTO — passi 16 > 15: taglio rifiutato dall utente" "en skeleton: Split: rejected = nessuno stop (uscita 0)" -- bash "$PC" skeleton "$E/sk-rejected.md"
# chains: Children:, Depends on:, Interface for:, FR/AC ids
CE="$E/catena"; mkdir -p "$CE"
printf '%s\n' "# Mother" "Children: spec-n-1-a, spec-n-2-b" "## Context" "Big." "## 2. Functional requirements" "### FR1 — one" "### FR2 — two" \
  "- **FR2.1** detail" "## Acceptance criteria" "- AC1 — visible" "- AC2 — saved" "## Out of scope" "- FR9 is not a requirement here" > "$CE/spec-n.md"
kid_en() { # $1 file, $2 Depends on, $3 Interface for, then the ids (any family)
  local f=$1 dep=$2 itf=$3 i; shift 3
  { printf '%s\n' "# Child" "Depends on: $dep" "Interface for: $itf" "## Functional requirements"
    for i in "$@"; do case $i in RF*|FR*) printf '1. %s — text\n' "$i" ;; esac; done
    printf '%s\n' "## Acceptance criteria"
    for i in "$@"; do case $i in CA*|AC*) printf -- '- %s — text\n' "$i" ;; esac; done; } > "$f"
}
kid_en "$CE/spec-n-1-a.md" none '`src/x.py` — api' FR1 FR2 FR2.1 AC1
kid_en "$CE/spec-n-2-b.md" spec-n-1-a none AC2
expect 0 "^split: OK — 5 ID della madre in 2 figlie" "en split: madre FR/AC, figlie dalla riga Children:" -- bash "$PC" split "$CE/spec-n.md" "$CE/spec-n-1-a.md" "$CE/spec-n-2-b.md"
expect 0 "^split: OK — 5 ID della madre in 2 figlie" "en split: le figlie dalla riga Children: della madre" -- bash "$PC" split "$CE/spec-n.md"
kid_en "$CE/spec-n-2-b.md" spec-n-1-a none
expect 1 "VIOLAZIONE: AC2 della madre non sta in nessuna figlia \(perso\)" "en split: un AC perso = STOP" -- bash "$PC" split "$CE/spec-n.md"
kid_en "$CE/spec-n-2-b.md" spec-n-1-a none AC2; sed -i '/^Depends on:/d' "$CE/spec-n-2-b.md"
expect 1 "VIOLAZIONE: spec-n-2-b: manca la riga 'Dipende da:'" "en split: figlia senza Depends on: = STOP" -- bash "$PC" split "$CE/spec-n.md"
kid_en "$CE/spec-n-2-b.md" spec-n-1-a none AC2
# Italian mother (RF/CA) and children written in English that reuse the mother's ids: OK; FR in their place: STOP
CI="$E/catena-it"; mkdir -p "$CI"; cp "$C/spec-m.md" "$CI/spec-m.md"
kid_en "$CI/spec-m-1-a.md" nessuno '`src/x.py` — api' RF1 RF2 RF2.1 CA1
kid_en "$CI/spec-m-2-b.md" spec-m-1-a none RF3 CA2
expect 0 "^split: OK — 6 ID della madre in 2 figlie" "split: madre italiana (RF) + figlie inglesi che riusano RF = OK" -- bash "$PC" split "$CI/spec-m.md"
kid_en "$CI/spec-m-2-b.md" spec-m-1-a none FR3 CA2
expect 1 "VIOLAZIONE: spec-m-2-b: FR3 non e' un ID della madre" "split: FR3 al posto di RF3 = id distinto, nessun alias (STOP)" -- bash "$PC" split "$CI/spec-m.md"
kid_en "$CI/spec-m-2-b.md" spec-m-1-a none RF3 CA2
sed 's/^Children: .*/&\nFiglie: spec-n-1-a, spec-n-2-b/' "$CE/spec-n.md" > "$CE/spec-n2.md"
expect 1 "VIOLAZIONE: la madre ha sia 'Figlie:' sia 'Children:'" "en split: Figlie: e Children: nella madre = VIOLAZIONE" -- bash "$PC" split "$CE/spec-n2.md" "$CE/spec-n-1-a.md" "$CE/spec-n-2-b.md"
rm -f "$CE/spec-n2.md"
# basis of a child found through the mother's Children: line
{ cat "$CE/spec-n-1-a.md"; printf '%s\n' "## Implementation plan" "Plan status: APPROVED" "1. Change \`src/x.py\`."; } > "$CE/x" && mv "$CE/x" "$CE/spec-n-1-a.md"
{ cat "$CE/spec-n-2-b.md"; printf '%s\n' "## Implementation plan" "Plan status: APPROVED" "Risk surfaces: none" "1. Use \`src/x.py\`."; } > "$CE/x" && mv "$CE/x" "$CE/spec-n-2-b.md"
expect 0 "^Catena: anello 2/2 di spec-n · precedente spec-n-1-a \(aperto\)$" "en basis: la figlia trovata dalla riga Children: della madre" -- bash "$PC" basis "$CE/spec-n-2-b.md"
expect 0 "^Basis: spec [0-9a-f]{12} · plan [0-9a-f]{12} · madre [0-9a-f]{12} · prec [0-9a-f]{12}$" "en basis: madre e prec anche con Children:" -- bash "$PC" basis "$CE/spec-n-2-b.md"
# closed: the review read under "## Implementation review"
printf '%s\n' "## Implementation review" "Review status: APPROVED" "Feature status: IMPLEMENTED" >> "$CE/spec-n-1-a.md"
expect 1 "^Anello: APERTO — nessuna riga Finalize: IMPLEMENTED$" "en closed: Review status letta sotto ## Implementation review" -- bash "$PC" closed "$CE/spec-n-1-a.md"
# counterproofs by mutation: without the English alternative of a reader, the English fixture goes red
if mutpc noen-zone 's/\^## (Piano di implementazione|Implementation plan)\//^## Piano di implementazione\//'; then
  expect 1 "nessuna sezione" "controprova: senza 'Implementation plan' in annotate la spec inglese non ha piano" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-noen-zone/plan-check.sh" contract "$E/base.md"
else echo "FAIL [controprova annotate: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc noen-tz 's/(Piano di test|Test plan)\/ { in_t = 1/Piano di test\/ { in_t = 1/'; then
  expect 0 "^Obbligo: permessi" "controprova: senza 'Test plan' in test_zone il [floor:] inglese non conta (obbligo)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-noen-tz/plan-check.sh" contract "$E/base.md"
else echo "FAIL [controprova test_zone: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc noen-sec 's/ "test plan": "Piano di test",//'; then
  expect 1 "manca la sezione ### Piano di test" "controprova: senza 'test plan' in SEC il piano formato 2 inglese perde la sezione" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-noen-sec/plan-check.sh" lint2 "$E/f2.md"
else echo "FAIL [controprova SEC: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.4.0: English twins of the lint and delta families (the other families sit next to their Italian case: route,
# s2, skeleton, l2). The keyword stays Italian (D2: the skills read it), the explanation follows the language.
printf '%s\n' "# T" "## Piano di implementazione" "Plan status: DRAFT" "Superfici a rischio: boh" > "$T/en-lint.md"
expect 1 "^VIOLAZIONE: unknown surface 'boh' in 'Risk surfaces' — only bare tokens of the vocabulary: " "en (MAAT_LINGUA=en) lint: VIOLAZIONE e la spiegazione in inglese" -- env MAAT_LINGUA=en bash "$PC" lint "$T/en-lint.md"
expect 1 "^AVVISO: 'Test level:' missing from the plan \(legacy spec\?\) — on reopening, Step 1 adds it$" "en (MAAT_LINGUA=en) lint: AVVISO e la spiegazione in inglese" -- env MAAT_LINGUA=en bash "$PC" lint "$T/en-lint.md"
refute "superficie sconosciuta|assente nel piano|in riapertura" "en (MAAT_LINGUA=en) lint: nessuna spiegazione italiana" -- env MAAT_LINGUA=en bash "$PC" lint "$T/en-lint.md"
expect 1 "^VIOLAZIONE: superficie sconosciuta 'boh'" "it lint: la stessa spec in italiano (gemello)" -- bash "$PC" lint "$T/en-lint.md"
expect 1 "^ERRORE DURO: baseline missing or empty \(.*\) — redo the round at full scope, never APPROVED$" "en (MAAT_LINGUA=en) delta: ERRORE DURO e la spiegazione in inglese" -- env MAAT_LINGUA=en bash "$PC" delta "$T/nessuna-baseline" "$T/en-lint.md"
cp "$T/en-lint.md" "$T/en-lint.copy"
expect 1 "^ERRORE DURO: empty diff — no revision recorded" "en (MAAT_LINGUA=en) delta: diff vuoto, ERRORE DURO in inglese" -- env MAAT_LINGUA=en bash "$PC" delta "$T/en-lint.copy" "$T/en-lint.md"
refute "rifai il giro|nessuna revisione" "en (MAAT_LINGUA=en) delta: nessuna spiegazione italiana" -- env MAAT_LINGUA=en bash "$PC" delta "$T/en-lint.copy" "$T/en-lint.md"
expect 1 "^ERRORE DURO: diff vuoto — nessuna revisione registrata" "it delta: lo stesso caso in italiano (gemello)" -- bash "$PC" delta "$T/en-lint.copy" "$T/en-lint.md"
rm -f "$T/en-lint.copy"

# ── 1.6.0 block Z: the defects found by the real cycles of Maat 1.5.1 (a unittest project, as in the real cycles) ──
# D-A a new parameter of an EXISTING function: the red on the base is the TypeError of the call (no stub in an
#     existing file), lint2 stops a plan whose red is possible only with a signature stub (CONTROLLO-FIRMA-LINT2);
# D-B a test row in a module with `report: nessuno`: lint2 AVVISO (the test-red phase would be BLOCKED);
# D-C a unittest id `file.py::Class.method`: lint2 VIOLAZIONE with the pytest form (CONTROLLO-ID-PY-LINT2);
# D-D the position of the red in a unittest traceback (`File "…/test_x.py", line N`), not only `test_x.py:N`.
Z="$T/z"; mkdir -p "$Z/.claude"
cat > "$Z/testo.py" <<'EOF'
"""Small text helpers."""
import re


def slug(s):
    if not isinstance(s, str):
        raise TypeError("slug() wants a str")
    words = [p for p in re.split(r"[^a-z0-9]+", s.lower()) if p]
    return "-".join(words) if words else "-"


def pad(s, n=1, *args, **kw):
    return s
EOF
printf 'import unittest\nfrom testo import slug\n\n\nclass TestSlug(unittest.TestCase):\n    def test_simple(self):\n        self.assertEqual(slug("a b"), "a-b")\n' > "$Z/test_testo.py"
zconf() { # $1 = report of the module (- = none)
  "$FIC_PY" - "$1" "$Z/.claude/maat.json" <<'EOF'
import json, sys
m = {"nome": "testo", "radice": ".", "regola_test": "specchio", "specchio": {"da": "**/{m}.py", "a": "**/test_{m}*.py"},
     "ambiente": "nativo", "comandi": {"test": {"comando": "{python} -m pytest -q --junitxml {report} {test}", "cartella": "radice"}}}
if sys.argv[1] != "-":
    m["report"] = sys.argv[1]
json.dump({"versione_schema": 1, "harness": ">=1.5", "moduli": [m], "piattaforma": {"copia_wsl": "no"}}, open(sys.argv[2], "w"), indent=1)
EOF
}
zconf junit
zspec() { # $1 = id of T1 · $2 = assertion cell of T1
cat <<EOF
# Spec: separator parameter for slug
## Functional requirements
FR1. \`slug(s, sep="-")\`.
## Implementation plan
Plan format: 2
Plan status: DRAFT
Test level: std
Risk surfaces: none
### Touched files
- \`testo.py\`
- \`test_testo.py\`
### Steps
#### Block B1 — testo
writes: \`testo.py\`, \`test_testo.py\`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | \`testo.py\` | signature \`slug(s, sep="-")\` | T1 |
### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P1 | T1 |
### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1 | \`$1\` (new) | $2 | — |
EOF
}
ZID='test_testo.py::TestSlug::test_sep'
zspec "$ZID" "\`slug(\"Hello World\", sep=\"_\") == \"hello_world\"\` · red if: \`'hello-world' != 'hello_world'\`" > "$Z/da-stub.md"
zspec "$ZID" "\`slug(\"Hello World\", sep=\"_\") == \"hello_world\"\` · red if: \`unexpected keyword argument 'sep'\`" > "$Z/da-ok.md"
zspec "$ZID" "\`slug(\"a b\", \"_\") == \"a_b\"\` · red if: \`'a-b' != 'a_b'\`" > "$Z/da-pos.md"
zspec "$ZID" "\`slug(\"a b\", \"_\") == \"a_b\"\` · red if: \`takes 1 positional argument but 2 were given\`" > "$Z/da-pos-ok.md"
zspec "$ZID" "\`pad(\"a\", 2, 3, sep=\"_\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/da-var.md"
zspec "$ZID" "\`testo.slug(\"a\", sep=\"_\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/da-attr.md"
zl2() { env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$PC" lint2 "$@"; }
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: .*slug.* in testo.py non ha il parametro sep: sulla base .*unexpected keyword argument 'sep'" "D-A lint2: parametro nuovo di una funzione esistente con un rosso che vuole lo stub di firma = VIOLAZIONE" -- zl2 "$Z/da-stub.md"
expect 0 "^lint2: OK$" "D-A lint2: lo stesso test con il rosso della base (TypeError della chiamata) = OK" -- zl2 "$Z/da-ok.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: .*slug.* in testo.py accetta 1 argomenti posizionali" "D-A lint2: argomento posizionale in piu' = VIOLAZIONE" -- zl2 "$Z/da-pos.md"
expect 0 "^lint2: OK$" "D-A lint2: argomento posizionale in piu' con il rosso della base = OK" -- zl2 "$Z/da-pos-ok.md"
expect 0 "^lint2: OK$" "D-A lint2: funzione con *args e **kw = nessun TypeError, nessuna VIOLAZIONE" -- zl2 "$Z/da-var.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: .*slug.* in testo.py non ha il parametro sep" "D-A lint2: chiamata qualificata dal modulo (testo.slug) = VIOLAZIONE" -- zl2 "$Z/da-attr.md"
expect 1 "^VIOLAZIONE: line [0-9]+: T1: .*slug.* in testo.py has no parameter sep: on the base .*unexpected keyword argument 'sep'" "en (MAAT_LINGUA=en) D-A lint2: la spiegazione in inglese" -- env MAAT_LINGUA=en env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$PC" lint2 "$Z/da-stub.md"
# the same parameter on a file the plan declares new: the stub goes there, no VIOLAZIONE
sed 's/^- `testo.py`$/- `testo.py` (new)/' "$Z/da-stub.md" > "$Z/da-new.md"
refute "non ha il parametro" "D-A lint2: funzione di un file nuovo (lo stub va li') = nessuna VIOLAZIONE di firma" -- zl2 "$Z/da-new.md"
# 1.6.0 code review: a row of a non-Python test (here .ts) whose call has the name of an existing Python function is
# not judged (SOLO-TEST-PY): its backticks are not Python, the TypeError of the base does not exist there
zspec 'ui/slug.test.ts::slug > joins with sep' "\`slug(\"Hello World\", sep=\"_\") == \"hello_world\"\` · red if: \`expected 'hello-world' to be 'hello_world'\`" > "$Z/da-ts.md"
refute "non ha il parametro" "D-A lint2: riga di un test .ts con il nome di una funzione Python esistente = nessuna VIOLAZIONE di firma" -- zl2 "$Z/da-ts.md"
if mutpc zsolopy 's/^\( *\)if not (T\["path"\] or "")\.endswith("\.py"):   # SOLO-TEST-PY.*$/\1if False:/'; then
  expect 1 "non ha il parametro sep" "controprova D-A: senza SOLO-TEST-PY la riga .ts riceve la VIOLAZIONE di firma" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$T/pcm-zsolopy/plan-check.sh" lint2 "$Z/da-ts.md"
else echo "FAIL [controprova SOLO-TEST-PY: la mutazione non si applica]"; fail=$((fail+1)); fi
# counterproof: without CONTROLLO-FIRMA-LINT2 the plan that wants a signature stub passes lint2 (the 1.5.1 defect)
if mutpc zfirma 's/^\( *\)E\.extend(firma_base(M, root))  # CONTROLLO-FIRMA-LINT2$/\1pass/'; then
  expect 0 "^lint2: OK$" "controprova D-A: senza CONTROLLO-FIRMA-LINT2 il piano che vuole lo stub passa" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$T/pcm-zfirma/plan-check.sh" lint2 "$Z/da-stub.md"
else echo "FAIL [controprova D-A: la mutazione non si applica]"; fail=$((fail+1)); fi
# D-C
zspec 'test_testo.py::TestSlug.test_sep' "\`slug(\"a\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/dc.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: .*test_testo.py::TestSlug.test_sep.* scrivi .*test_testo.py::TestSlug::test_sep" "D-C lint2: id unittest Classe.metodo = VIOLAZIONE con la forma attesa" -- zl2 "$Z/dc.md"
zspec 'test_testo.py::TestSlug::test_sep[a.b]' "\`slug(\"a\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/dc-par.md"
expect 0 "^lint2: OK$" "D-C lint2: un punto dentro i parametri [..] non e' un id unittest" -- zl2 "$Z/dc-par.md"
# 1.6.0 code review: a pytest doctest id (--doctest-modules) has dots and is valid: the name of the module, with its
# packages, then the object (CONTROLLO-DOCTEST): no VIOLAZIONE, so no wrong form suggested
zspec 'testo.py::testo.slug' "\`slug(\"a\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/dc-doc.md"
expect 0 "^lint2: OK$" "D-C lint2: id doctest modulo.funzione = nessuna VIOLAZIONE" -- zl2 "$Z/dc-doc.md"
mkdir -p "$Z/src/pkg" "$Z/pkg"   # the folders of the two new test files (a path whose folder is missing is refused)
zspec 'src/pkg/testo.py::pkg.testo.slug' "\`slug(\"a\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/dc-doc-pkg.md"
expect 0 "^lint2: OK$" "D-C lint2: id doctest col percorso del modulo a punti (pkg.testo.slug) = nessuna VIOLAZIONE, nessuna forma suggerita" -- zl2 "$Z/dc-doc-pkg.md"
zspec 'pkg/__init__.py::pkg.slug' "\`slug(\"a\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/dc-doc-init.md"
expect 0 "^lint2: OK$" "D-C lint2: id doctest di un __init__.py (pkg.slug) = nessuna VIOLAZIONE" -- zl2 "$Z/dc-doc-init.md"
zspec 'test_testo.py::TestSlug.Inner.test_sep' "\`slug(\"a\") == \"a\"\` · red if: \`'a' != 'b'\`" > "$Z/dc-nest.md"
expect 1 "scrivi .*test_testo.py::TestSlug::Inner::test_sep" "D-C lint2: Classe.Interna.metodo (nessun modulo nel nome) resta VIOLAZIONE" -- zl2 "$Z/dc-nest.md"
if mutpc zdoc 's/ and not doctest_py(T\["path"\], nm):  # CONTROLLO-DOCTEST$/:/'; then
  expect 1 "scrivi .*src/pkg/testo.py::pkg::testo::slug" "controprova D-C: senza CONTROLLO-DOCTEST l'id doctest e' rifiutato con una forma sbagliata" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$T/pcm-zdoc/plan-check.sh" lint2 "$Z/dc-doc-pkg.md"
else echo "FAIL [controprova CONTROLLO-DOCTEST: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc zid 's/^\( *\)E\.extend(id_py(M))  # CONTROLLO-ID-PY-LINT2$/\1pass/'; then
  expect 0 "^lint2: OK$" "controprova D-C: senza CONTROLLO-ID-PY-LINT2 l'id unittest passa" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$T/pcm-zid/plan-check.sh" lint2 "$Z/dc.md"
else echo "FAIL [controprova D-C: la mutazione non si applica]"; fail=$((fail+1)); fi
# D-B
zconf -
expect 0 "^AVVISO: T1: il modulo testo di test_testo.py ha report nessuno" "D-B lint2: modulo senza report = AVVISO (la fase test-red sarebbe BLOCKED)" -- zl2 "$Z/da-ok.md"
expect 0 "^AVVISO: T1: module testo of test_testo.py has report none" "en (MAAT_LINGUA=en) D-B lint2: l'AVVISO in inglese" -- env MAAT_LINGUA=en env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$PC" lint2 "$Z/da-ok.md"
zconf junit
refute "report nessuno" "D-B lint2: modulo con report junit = nessun AVVISO" -- zl2 "$Z/da-ok.md"
# D-D: JUnit of a unittest runner (traceback, no pytest «file:line:» lines)
zspec "$ZID" "\`slug(\"Hello World\", sep=\"_\") == \"hello_world\"\` · red if: \`unexpected keyword argument 'sep'\`" > "$Z/dd.md"
zev() { # $1 folder · $2 failure text
  mkdir -p "$1"
  printf '<?xml version="1.0"?><testsuites><testsuite name="unittest"><testcase classname="test_testo.TestSlug" name="test_simple"/><testcase classname="test_testo.TestSlug" name="test_sep"><error message="x">%s</error></testcase></testsuite></testsuites>\n' "$2" > "$1/tests-testo.junit.xml"
  printf '{"gate":"tests-testo","esito":"FAIL","report":"tests-testo.junit.xml","motivo":""}\n' > "$1/tests-testo.json"
}
zev "$Z/ev-tb" 'Traceback (most recent call last):
  File "/home/u/progetto/test_testo.py", line 9, in test_sep
    self.assertEqual(slug("Hello World", sep="_"), "hello_world")
TypeError: slug() got an unexpected keyword argument &apos;sep&apos;'
zr() { env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$PC" rossi "$@"; }
expect 0 "^rosso T1: dimostrato test_testo.py:9 " "D-D rossi: posizione dal traceback di unittest (File \"…\", line N)" -- zr "$Z/dd.md" --evidence "$Z/ev-tb" --run-dir "$Z/dd.run"
zev "$Z/ev-tbwin" 'Traceback (most recent call last):
  File "C:\u\progetto\test_testo.py", line 11, in test_sep
TypeError: slug() got an unexpected keyword argument &apos;sep&apos;'
expect 0 "^rosso T1: dimostrato test_testo.py:11 " "D-D rossi: traceback con un percorso Windows" -- zr "$Z/dd.md" --evidence "$Z/ev-tbwin" --run-dir "$Z/dd.run"
zev "$Z/ev-tbaltro" 'Traceback (most recent call last):
  File "/home/u/progetto/old_test_testo.py", line 9, in test_sep
TypeError: slug() got an unexpected keyword argument &apos;sep&apos;'
expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "D-D rossi: traceback di un altro file (old_test_testo.py) = nessuna posizione" -- zr "$Z/dd.md" --evidence "$Z/ev-tbaltro" --run-dir "$Z/dd.run"
if mutpc ztb 's/^\( *\)m = TRACEBACK_POS\.findall(r)  # POSIZIONE-TRACEBACK$/\1m = []/'; then
  expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "controprova D-D: senza POSIZIONE-TRACEBACK il rosso di unittest torna senza posizione" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$Z" bash "$T/pcm-ztb/plan-check.sh" rossi "$Z/dd.md" --evidence "$Z/ev-tb" --run-dir "$Z/dd.run"
else echo "FAIL [controprova D-D: la mutazione non si applica]"; fail=$((fail+1)); fi
# D-B at test-red: the BLOCKED reason names the remedy
zconf -
expect 3 "^rossi: esito=BLOCKED — .*report nessuno: esiti dei test non leggibili .*report.* junit" "D-B rossi: report nessuno = BLOCKED con il rimedio" -- zr "$Z/dd.md" --evidence "$Z/ev-tb" --run-dir "$Z/dd.run"
zconf junit

# ── 1.7.0: the size of the cycle (taglia), e1, Size request: in lint, the new folder in lint2 (T3) ─────────────────────
# A repo of its own (K): one module at the root, junit, and a maat.json with its own critical surfaces and migrations, so
# that each fact can be moved alone. Every rule: the case at the threshold, the case above it, a counterproof on a
# mutated copy of plan-check.sh (mutpc) that must turn it red.
K="$T/k"; mkdir -p "$K/.claude" "$K/src/guard" "$K/tests" "$K/web" "$K/go" "$K/script" "$K/db/migrations"
# the files the fixtures name exist (F2 counts as new a source path not in the repo, 1.7.0 review)
for f in src/c.py src/d.py src/guard/g.py db/migrations/0001_init.py web/x.ts go/x.go script/x.sh; do printf 'x\n' > "$K/$f"; done
printf 'def a():\n    return 1\n' > "$K/src/a.py"; printf 'def b():\n    return 1\n' > "$K/src/b.py"
printf 'def test_a():\n    assert 1 == 1\n' > "$K/tests/test_a.py"
kconf() { # $1 = extra JSON of the piano key (- = none) · $2 = harness
  "$FIC_PY" - "$1" "${2:->=1.7}" "$K/.claude/maat.json" <<'EOF'
import json, sys
m = {"nome": "k", "radice": ".", "regola_test": "specchio", "specchio": {"da": "**/{m}.py", "a": "**/test_{m}*.py"},
     "ambiente": "nativo", "report": "junit",
     "comandi": {"test": {"comando": "{python} -m pytest -q --junitxml {report} {test}", "cartella": "radice"}}}
piano = {"superfici_critiche": [{"superficie": "permessi", "regex": "/guard/"}, {"superficie": "contratto-api", "regex": "^web/api/"}],
         "migrazioni": ["/migrations/"]}
if sys.argv[1] != "-":
    piano["taglia"] = json.loads(sys.argv[1])
json.dump({"versione_schema": 1, "harness": sys.argv[2], "moduli": [m], "piattaforma": {"copia_wsl": "no"}, "piano": piano},
          open(sys.argv[3], "w"), indent=1)
EOF
}
kconf -
kspec() {
cat <<'EOF'
# K
## Functional requirements
1. FR1 — a.
2. FR2 — b.
## Implementation plan
Plan format: 2
Plan status: DRAFT
Test level: std
Risk surfaces: shared-logic
### Touched files
- `src/a.py`
- `src/b.py`
- `tests/test_a.py`
### Steps
#### Block B1 — code
writes: `src/a.py`, `src/b.py`, `tests/test_a.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/a.py` | change a | T1 |
| P2 | `src/b.py` | change b | T1 |
### Requirement traceability
| Req | Steps | Verification |
|---|---|---|
| FR1 | P1 | T1 |
| FR2 | P2 | T1 |
### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2 | `tests/test_a.py::test_a` (new) | red if: `assert 1 == 2` | — |
### Plan review changelog
- round 1: first plan.
EOF
}
kspec > "$K/k.md"
ktg() { env PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" taglia "$@"; }
kmut() { # <name> <sed> → PCX = the mutated plan-check.sh (with MAAT_ROOT of the plugin), 1 if the mutation does not apply
  mutpc "$1" "$2" && PCX="$T/pcm-$1/plan-check.sh"; }
kpc() { env MAAT_ROOT="$PLUGIN_DIR" PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$@"; }
# add <n> lines after the line that matches <regex> (awk), the lines from a command
kadd() { # <file in> <file out> <regex of the anchor line> <lines…>
  local i=$1 o=$2 a=$3; shift 3
  printf '%s\n' "$@" > "$T/kadd.txt"
  KADD_A="$a" awk -v f="$T/kadd.txt" '{ print } $0 ~ ENVIRON["KADD_A"] && !done { while ((getline l < f) > 0) print l; done = 1 }' "$i" > "$o"
}
expect 0 "^Taglia: piccola — file 2/3 · nuovi 0/1 · passi 2/6 · requisiti 2/12 · test 1/10 · righe [0-9]+/250 · superfici critiche: nessuna · api-contract: nessuna · migrazioni: nessuna · distruttive: nessuna · sicurezza: nessuna · richiesta: nessuna · override: nessuno$" "taglia: piano piccolo = piccola, ogni fatto con la sua soglia" -- ktg "$K/k.md"
expect 0 "^Fatti: F1=2/3 F2=0/1 F3=2/6 F4=2/12 F5=1/10 F6=[0-9]+/250 F7=0 F8=0 F9=0 F10=0 F11=0 F12=- F13=- F14=0$" "taglia: la riga Fatti: (chiavi fisse in ogni lingua)" -- ktg "$K/k.md"
expect 0 "^F1 file sorgente: 2/3$" "taglia: un fatto per riga" -- ktg "$K/k.md"
expect 0 "^Taglia: piccola — files 2/3 · new 0/1 · steps 2/6" "en taglia: Taglia: piccola e la spiegazione in inglese" -- env MAAT_LINGUA=en bash -c 'PLAN_CHECK_ROOT="$1" MAAT_CONFIG="$1/.claude/maat.json" bash "$2" taglia "$1/k.md"' _ "$K" "$PC"
refute "file sorgente|nessuna|passi" "en taglia: nessuna spiegazione italiana" -- env MAAT_LINGUA=en bash -c 'PLAN_CHECK_ROOT="$1" MAAT_CONFIG="$1/.claude/maat.json" bash "$2" taglia "$1/k.md"' _ "$K" "$PC"
expect 0 "^Taglia: piccola" "taglia: shared-logic dichiarata da sola non da' piena (D2)" -- ktg "$K/k.md"
# F1-F6 at the threshold and above it
kadd "$K/k.md" "$K/f1a.md" '^- `src/b.py`$' '- `src/c.py`'
kadd "$K/f1a.md" "$K/f1b.md" '^- `src/c.py`$' '- `src/d.py`'
expect 0 "^Taglia: piccola — file 3/3 " "taglia F1: 3 file sorgente = piccola (soglia)" -- ktg "$K/f1a.md"
expect 0 "^Taglia: piena — file 4/3$" "taglia F1: 4 file sorgente = piena" -- ktg "$K/f1b.md"
sed 's/^- `src\/a.py`$/- `src\/a.py` (new)/' "$K/k.md" > "$K/f2a.md"
sed 's/^- `src\/b.py`$/- `src\/b.py` (new)/' "$K/f2a.md" > "$K/f2b.md"
expect 0 "^Taglia: piccola — file 2/3 · nuovi 1/1 " "taglia F2: 1 file nuovo = piccola" -- ktg "$K/f2a.md"
expect 0 "^Taglia: piena — nuovi 2/1$" "taglia F2: 2 file nuovi = piena" -- ktg "$K/f2b.md"
kadd "$K/k.md" "$K/f3a.md" '^\| P2 \|' '| P3 | `src/a.py` | x | T1 |' '| P4 | `src/a.py` | x | T1 |' '| P5 | `src/a.py` | x | T1 |' '| P6 | `src/a.py` | x | T1 |'
kadd "$K/f3a.md" "$K/f3b.md" '^\| P6 \|' '| P7 | `src/a.py` | x | T1 |'
expect 0 "^Taglia: piccola — file 2/3 · nuovi 0/1 · passi 6/6 " "taglia F3: 6 passi = piccola" -- ktg "$K/f3a.md"
expect 0 "^Taglia: piena — passi 7/6$" "taglia F3: 7 passi = piena" -- ktg "$K/f3b.md"
kadd "$K/k.md" "$K/f4a.md" '^\| FR2 \| P2 \|' $(for i in 3 4 5 6 7 8 9 10 11 12; do printf '| FR%d | P1 | not verifiable by test: doc |\n' "$i"; done | tr ' ' '\a') && sed -i 's/\a/ /g' "$K/f4a.md"
kadd "$K/f4a.md" "$K/f4b.md" '^\| FR12 \|' '| FR13 | P1 | not verifiable by test: doc |'
expect 0 "^Taglia: piccola — .* requisiti 12/12 " "taglia F4: 12 requisiti = piccola" -- ktg "$K/f4a.md"
expect 0 "^Taglia: piena — requisiti 13/12$" "taglia F4: 13 requisiti = piena" -- ktg "$K/f4b.md"
kadd "$K/k.md" "$K/f4s.md" '^2\. FR2 — b\.$' $(for i in 3 4 5 6 7 8 9 10 11 12 13 14; do printf '%d. FR%d — x.\n' "$i" "$i"; done | tr ' ' '\a') && sed -i 's/\a/ /g' "$K/f4s.md"
expect 0 "^Taglia: piena — requisiti 14/12$" "taglia F4: tracciabilita' con 2 ID ma la spec ne ha 14 = piena (conta la spec)" -- ktg "$K/f4s.md"
expect 0 "^F4 requisiti: 14/12 \(tracciabilita' 2, spec 14\)$" "taglia F4: il dettaglio dice da dove viene il massimo" -- ktg "$K/f4s.md"
if kmut f4 's/max(len(tr), len(ids)), w or/len(tr), w or/'; then
  expect 0 "^Taglia: piccola" "controprova F4: contando solo la tracciabilita' la spec di 14 requisiti diventa piccola (rosso)" -- kpc "$PCX" taglia "$K/f4s.md"
else echo "FAIL [controprova F4: la mutazione non si applica]"; fail=$((fail+1)); fi
kadd "$K/k.md" "$K/f5a.md" '^\| T1 \|' $(for i in 2 3 4 5 6 7 8 9 10; do printf '| T%d | FR1 | `tests/test_a.py::test_%d` (new) | red if: `x` | — |\n' "$i" "$i"; done | tr ' ' '\a') && sed -i 's/\a/ /g' "$K/f5a.md"
kadd "$K/f5a.md" "$K/f5b.md" '^\| T10 \|' '| T11 | FR1 | `tests/test_a.py::test_11` (new) | red if: `x` | — |'
# every test in a step (lint2 must accept the plan, 1.7.0 review)
sed -i 's/^| P1 | `src\/a.py` | change a | T1 |$/| P1 | `src\/a.py` | change a | T1, T2, T3, T4, T5, T6, T7, T8, T9, T10, T11 |/' "$K/f5a.md" "$K/f5b.md"
expect 0 "^Taglia: piccola — .* test 10/10 " "taglia F5: 10 test = piccola" -- ktg "$K/f5a.md"
expect 0 "^Taglia: piena — test 11/10$" "taglia F5: 11 test = piena" -- ktg "$K/f5b.md"
kn=$(ktg "$K/k.md" | sed -n 's/^F6 [^:]*: \([0-9]*\)\/250$/\1/p')
awk -v k=$((250 - kn)) '/^### Requirement traceability$/ && !d { for (i = 1; i <= k; i++) print "filler " i; d = 1 } { print }' "$K/k.md" > "$K/f6a.md"
awk '/^### Requirement traceability$/ && !d { print "filler extra"; d = 1 } { print }' "$K/f6a.md" > "$K/f6b.md"
expect 0 "^Taglia: piccola — .* righe 250/250 " "taglia F6: 250 righe del piano = piccola" -- ktg "$K/f6a.md"
expect 0 "^Taglia: piena — righe 251/250$" "taglia F6: 251 righe = piena" -- ktg "$K/f6b.md"
# counterproof of the numeric thresholds: a threshold ignored → every case +1 is piccola
if kmut soglie 's/(kind == "num" and v > cap and not light)/(kind == "num" and False)/'; then
  ko=0; for f in f1b f2b f3b f4b f5b f6b; do kpc "$PCX" taglia "$K/$f.md" | grep -q '^Taglia: piccola' || ko=1; done
  [ $ko -eq 0 ] && pass=$((pass+1)) || { echo "FAIL [controprova F1-F6: con le soglie ignorate i casi +1 devono dare piccola]"; fail=$((fail+1)); }
else echo "FAIL [controprova F1-F6: la mutazione non si applica]"; fail=$((fail+1)); fi
# F7 declared or detected, F8, F9
sed 's/^Risk surfaces: shared-logic$/Risk surfaces: permissions, shared-logic/' "$K/k.md" > "$K/f7d.md"
expect 0 "^Taglia: piena — superfici critiche: permessi \(dichiarata\)$" "taglia F7: permissions dichiarata = piena" -- ktg "$K/f7d.md"
sed 's#src/b\.py#src/guard/g.py#g' "$K/k.md" > "$K/f7r.md"
expect 0 "^Taglia: piena — superfici critiche: permessi \(src/guard/g.py\)$" "taglia F7: percorso che combacia con superfici_critiche = piena" -- ktg "$K/f7r.md"
if kmut f7 's/f7 += \[s + " (" + p + ")" for s in SIZE_CRIT if s in ss\]  # F7-RILEVATA/f7 += []/'; then
  expect 0 "^Taglia: piccola" "controprova F7: la regex di maat.json non letta → il percorso critico da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f7r.md"
else echo "FAIL [controprova F7: la mutazione non si applica]"; fail=$((fail+1)); fi
sed 's/^Risk surfaces: shared-logic$/Risk surfaces: api-contract/' "$K/k.md" > "$K/f8.md"
expect 0 "^Taglia: piena — api-contract: dichiarata$" "taglia F8: api-contract dichiarata = piena (D2)" -- ktg "$K/f8.md"
sed 's#src/b\.py#db/migrations/0001_init.py#g' "$K/k.md" > "$K/f9.md"
expect 0 "^Taglia: piena — migrazioni: db/migrations/0001_init.py$" "taglia F9: migrazione = piena" -- ktg "$K/f9.md"
if kmut f9 's/if is_mig(p) and p not in f9:/if False:/'; then
  expect 0 "^Taglia: piccola" "controprova F9: senza il controllo delle migrazioni la migrazione da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f9.md"
else echo "FAIL [controprova F9: la mutazione non si applica]"; fail=$((fail+1)); fi
kadd "$K/k.md" "$K/f10.md" '^Risk surfaces: shared-logic$' 'The job runs DELETE FROM t.'
expect 0 "^Taglia: piena — distruttive: parola chiave DELETE \(piano riga 10\)$" "taglia F10: DELETE nel piano = piena" -- ktg "$K/f10.md"
if kmut f10 's/m = DESTR.search(t)  # F10-DESTR/m = None/'; then
  expect 0 "^Taglia: piccola" "controprova F10: senza DESTR la parola distruttiva da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f10.md"
else echo "FAIL [controprova F10: la mutazione non si applica]"; fail=$((fail+1)); fi
sed 's/^2\. FR2 — b\.$/2. FR2 — the password is checked./' "$K/k.md" > "$K/f11s.md"
expect 0 "^Taglia: piena — sicurezza: password \(spec riga 4\)$" "taglia F11: password nella spec = piena" -- ktg "$K/f11s.md"
sed 's/| change a |/| keeps the Session open |/' "$K/k.md" > "$K/f11p.md"
expect 0 "^Taglia: piena — sicurezza: Session \(piano riga [0-9]+\)$" "taglia F11: session nel piano (maiuscole indifferenti) = piena" -- ktg "$K/f11p.md"
sed 's/^2\. FR2 — b\.$/2. FR2 — the author of the page./' "$K/k.md" > "$K/f11a.md"
expect 0 "^Taglia: piccola" "taglia F11: author non e' una parola di sicurezza" -- ktg "$K/f11a.md"
if kmut f11 's/for m in (sec_rx.finditer(t) if sec_rx else \[\]):  # F11-SICUREZZA/for m in []:/'; then
  expect 0 "^Taglia: piccola" "controprova F11: senza le parole di sicurezza la password da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f11s.md"
else echo "FAIL [controprova F11: la mutazione non si applica]"; fail=$((fail+1)); fi
# 1.8.0 (A2): the negated lists of the plan template («…, permissions, …: no implication») do not count for F11
kadd "$K/k.md" "$K/f11e3.md" '^Risk surfaces: shared-logic$' 'Validation, permissions, persistence, UI, migration: no implication. Data flow: only the parsing of `Span`'
expect 0 "^Taglia: piccola" "taglia F11 (A2): la riga di modello di E3 «permissions: no implication» = piccola" -- ktg "$K/f11e3.md"
kadd "$K/k.md" "$K/f11pr.md" '^Risk surfaces: shared-logic$' 'Permission rules: only the owner may change the page.'
expect 0 "^Taglia: piena — sicurezza: Permission \(piano riga [0-9]+\)$" "taglia F11 (A2): «Permission rules: only the owner…» e' contenuto = piena" -- ktg "$K/f11pr.md"
kadd "$K/k.md" "$K/f11at.md" '^Risk surfaces: shared-logic$' 'Data flow, permissions: no implication. The auth token is sent in a cookie'
expect 0 "^Taglia: piena — sicurezza: auth \(piano riga [0-9]+\), cookie \(piano riga [0-9]+\)$" "taglia F11 (A2): la frase dopo la negazione conta (auth, cookie), permissions no" -- ktg "$K/f11at.md"
kadd "$K/k.md" "$K/f11ps.md" '^Risk surfaces: shared-logic$' 'permissions, sessions: no implication'
expect 0 "^Taglia: piccola" "taglia F11 (A2): «permissions, sessions: no implication» = piccola (tutte le parole dell'elenco)" -- ktg "$K/f11ps.md"
kadd "$K/k.md" "$K/f11bo.md" '^Risk surfaces: shared-logic$' '- **Data flow / UI / Permissions:** No implication (a pure function).' 'Cookie, sessions: nessuna implicazione.'
expect 0 "^Taglia: piccola" "taglia F11 (A2): ** e maiuscole indifferenti, token italiano" -- ktg "$K/f11bo.md"
kadd "$K/k.md" "$K/f11fo.md" '^Risk surfaces: shared-logic$' 'Permissions: no implication for guests, the admin role changes.'
expect 0 "^Taglia: piena — sicurezza: Permissions" "taglia F11 (A2): «no implication for …» non e' la riga di modello = piena" -- ktg "$K/f11fo.md"
kadd "$K/k.md" "$K/f11no.md" '^Risk surfaces: shared-logic$' 'Auth: none required for the admin route.'
expect 0 "^Taglia: piena — sicurezza: Auth \(piano riga [0-9]+\)$" "taglia F11 (A2): «Auth: none…» non e' un token del modello = piena" -- ktg "$K/f11no.md"
sed 's/^Risk surfaces: shared-logic$/Risk surfaces: permissions, shared-logic/' "$K/f11e3.md" > "$K/f11d.md"
expect 0 "^Taglia: piena — superfici critiche: permessi \(dichiarata\)$" "taglia F11 (A2): permissions dichiarata e «no implication» altrove = piena (F7)" -- ktg "$K/f11d.md"
if kmut negriga 's/spans.append((s + a, s + len(c) - 1))/spans.append((0, len(t)))/'; then
  expect 0 "^Taglia: piccola" "controprova A2: negazione estesa a tutta la riga → «auth token» da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f11at.md"
else echo "FAIL [controprova A2 riga: la mutazione non si applica]"; fail=$((fail+1)); fi
if kmut negnone 's/^SIZE_NEG = re.compile(.*$/SIZE_NEG = re.compile(r"(?:no implication|nessuna implicazione|none)", re.I)/'; then
  expect 0 "^Taglia: piccola" "controprova A2: negazione estesa a «: none» → «Auth: none required» da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f11no.md"
else echo "FAIL [controprova A2 none: la mutazione non si applica]"; fail=$((fail+1)); fi
if kmut negfiltro 's/if any(a <= m.start() < b for a, b in neg):  # F11-NEGATA/if False:/'; then
  expect 0 "^Taglia: piena — sicurezza: permissions" "controprova A2: filtro tolto → E3 da' piena (rosso)" -- kpc "$PCX" taglia "$K/f11e3.md"
else echo "FAIL [controprova A2 filtro: la mutazione non si applica]"; fail=$((fail+1)); fi
sed 's/| change b |/| frobnicate b |/' "$K/k.md" > "$K/f11c.md"
expect 0 "^Taglia: piccola" "taglia F11: una parola del progetto non dichiarata = piccola" -- ktg "$K/f11c.md"
kconf '{"parole_sicurezza": ["frobnicat\\w*"]}'
expect 0 "^Taglia: piena — sicurezza: frobnicate" "taglia F11: piano.taglia.parole_sicurezza aggiunge le sue parole" -- ktg "$K/f11c.md"
kconf -
# F12, F13 and outside the plan, with --diff
kdiff() { # <file> <path> <lines +…>: a unified diff that adds the lines to the path
  local f=$1 p=$2; shift 2
  { printf 'diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n@@ -1,1 +1,%d @@\n' "$p" "$p" "$p" "$p" "$#"; printf '+%s\n' "$@"; } > "$f"
}
kdiff "$K/d0.diff" src/a.py '    return 2' '    # changed'
expect 0 "^Taglia: piccola — .*simboli 0/2" "taglia --diff: un diff nel piano senza simboli nuovi = piccola" -- ktg "$K/k.md" --diff "$K/d0.diff"
expect 0 "^Fatti: .* F12=0 F13=0/2 F14=0$" "taglia --diff: F12 e F13 misurati" -- ktg "$K/k.md" --diff "$K/d0.diff"
{ printf 'diff --git a/src/b.py b/src/b.py\ndeleted file mode 100644\n--- a/src/b.py\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-def b():\n-    return 1\n'; } > "$K/d12.diff"
expect 0 "^Taglia: piena — eliminati: src/b.py$" "taglia F12: file eliminato nel diff = piena" -- ktg "$K/k.md" --diff "$K/d12.diff"
if kmut f12 's/deleted.append(cur)/pass/'; then
  expect 0 "^Taglia: piccola" "controprova F12: senza il controllo dei file eliminati il diff da' piccola (rosso)" -- kpc "$PCX" taglia "$K/k.md" --diff "$K/d12.diff"
else echo "FAIL [controprova F12: la mutazione non si applica]"; fail=$((fail+1)); fi
kdiff "$K/d13p2.diff" src/a.py 'def uno():' '    pass' 'def due():' '    pass' 'def _privata():' '    pass' '    def metodo(self):'
kdiff "$K/d13p3.diff" src/a.py 'def uno():' 'def due():' 'class Tre:'
expect 0 "^Taglia: piccola — .*simboli 2/2" "taglia F13 Python: 2 def pubbliche (privata e metodo esclusi) = piccola" -- ktg "$K/k.md" --diff "$K/d13p2.diff"
expect 0 "^Taglia: piena — simboli 3/2$" "taglia F13 Python: 3 simboli pubblici = piena" -- ktg "$K/k.md" --diff "$K/d13p3.diff"
sed 's#src/a\.py#web/x.ts#g; s#src/b\.py#go/x.go#g; s#^- `go/x\.go`$#- `go/x.go`\n- `script/x.sh`#' "$K/k.md" > "$K/f13.md"
kdiff "$K/d13j2.diff" web/x.ts 'export function a() {}' 'export const b = 1' 'function interna() {}'
kdiff "$K/d13j3.diff" web/x.ts 'export function a() {}' 'export const b = 1' 'export { c }'
kdiff "$K/d13g2.diff" go/x.go 'func Uno() {}' 'func (s *T) Due() {}' 'func interna() {}'
kdiff "$K/d13g3.diff" go/x.go 'func Uno() {}' 'func (s *T) Due() {}' 'type Tre struct{}'
expect 0 "^Taglia: piccola — .*simboli 2/2" "taglia F13 JS/TS: 2 export = piccola" -- ktg "$K/f13.md" --diff "$K/d13j2.diff"
expect 0 "^Taglia: piena — simboli 3/2$" "taglia F13 JS/TS: 3 export = piena" -- ktg "$K/f13.md" --diff "$K/d13j3.diff"
expect 0 "^Taglia: piccola — .*simboli 2/2" "taglia F13 Go: 2 nomi Maiuscoli = piccola" -- ktg "$K/f13.md" --diff "$K/d13g2.diff"
expect 0 "^Taglia: piena — simboli 3/2$" "taglia F13 Go: 3 nomi Maiuscoli = piena" -- ktg "$K/f13.md" --diff "$K/d13g3.diff"
kdiff "$K/d13s.diff" script/x.sh 'echo ciao'
expect 0 "^Taglia: piena — simboli: non misurabile: nessuna regola dei simboli pubblici per script/x.sh$" "taglia F13 (D9): shell senza regola = non misurabile = piena" -- ktg "$K/f13.md" --diff "$K/d13s.diff"
{ printf 'diff --git a/src/a.py b/src/a.py\n--- a/src/a.py\n+++ b/src/a.py\n@@ -1 +1 @@\n-def a():\n+def a(x=1):\n'; } > "$K/d13sig.diff"
expect 0 "^Taglia: piccola — .*simboli 0/2" "taglia F13: una firma cambiata non e' un simbolo nuovo" -- ktg "$K/k.md" --diff "$K/d13sig.diff"
for lg in "py:s/m = PY_DEF.match(l)   # F13-PY.*/m = None/:k.md:d13p3" "js:s/m = TS_EXP.match(l)  # F13-JS/m = None/:f13.md:d13j3" "go:s/m = GO_SYM.match(l)  # F13-GO/m = None/:f13.md:d13g3"; do
  IFS=: read -r n s f d <<< "$lg"
  if kmut "f13$n" "$s"; then
    expect 0 "^Taglia: piccola" "controprova F13 $n: la regex tolta → 3 simboli danno piccola (rosso)" -- kpc "$PCX" taglia "$K/$f" --diff "$K/$d.diff"
  else echo "FAIL [controprova F13 $n: la mutazione non si applica]"; fail=$((fail+1)); fi
done
if kmut f13d9 's/if ext != ".py" and ext != ".go" and ext not in SIZE_JS:  # SIMBOLI-NON-MISURABILI/if False:/'; then
  expect 0 "^Taglia: piccola" "controprova D9: «non misurabile = 0» → lo shell da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f13.md" --diff "$K/d13s.diff"
else echo "FAIL [controprova D9: la mutazione non si applica]"; fail=$((fail+1)); fi
kdiff "$K/doop.diff" src/z.py 'x = 1'
expect 0 "^Taglia: piena — fuori dal piano: src/z.py$" "taglia --diff: un file fuori dal piano = piena (E3)" -- ktg "$K/k.md" --diff "$K/doop.diff"
expect 0 "^Taglia: piena — .*non misurabile: diff illeggibile" "taglia --diff: diff illeggibile = piena" -- ktg "$K/k.md" --diff "$K/non-esiste.diff"
# F14 and R3: Size request: full only
kadd "$K/k.md" "$K/f14.md" '^Risk surfaces: shared-logic$' 'Size request: full — the change looks small but is subtle'
expect 0 "^Taglia: piena — richiesta: full — the change looks small but is subtle$" "taglia F14: Size request: full = piena" -- ktg "$K/f14.md"
expect 0 "lint: OK" "lint: Size request: full e' accettata" -- env PLAN_CHECK_ROOT="$K" bash "$PC" lint "$K/f14.md"
sed 's/^Size request: full — .*/Taglia richiesta: piena — delicato/' "$K/f14.md" > "$K/f14it.md"
expect 0 "lint: OK" "lint: Taglia richiesta: piena e' accettata" -- env PLAN_CHECK_ROOT="$K" bash "$PC" lint "$K/f14it.md"
expect 0 "^Taglia: piena — richiesta: piena — delicato$" "taglia F14: Taglia richiesta: piena = piena" -- ktg "$K/f14it.md"
sed 's/^Size request: full — .*/Size request: small — less review/' "$K/f14.md" > "$K/f14bad.md"
expect 1 "VIOLAZIONE: Size request: small — l'unico valore ammesso e' full" "lint (R3): Size request: small = VIOLAZIONE" -- env PLAN_CHECK_ROOT="$K" bash "$PC" lint "$K/f14bad.md"
expect 0 "^Taglia: piena — richiesta: non valida: small — less review$" "taglia F14: una richiesta non valida = piena" -- ktg "$K/f14bad.md"
kadd "$K/f14.md" "$K/f14dup.md" '^Size request: full' 'Size request: full — again'
expect 1 "VIOLAZIONE: la riga Size request: compare 2 volte" "lint: due righe Size request: = VIOLAZIONE" -- env PLAN_CHECK_ROOT="$K" bash "$PC" lint "$K/f14dup.md"
if mutpc f14lint 's/case $srv in full|piena) ;; \*) viol/case $srv in full|piena|small) ;; *) viol/'; then
  expect 0 "lint: OK" "controprova R3: un lint che accetta small → il caso small passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" PLAN_CHECK_ROOT="$K" bash "$T/pcm-f14lint/plan-check.sh" lint "$K/f14bad.md"
else echo "FAIL [controprova R3: la mutazione non si applica]"; fail=$((fail+1)); fi
# compatibility: the lint of 1.6.1 does not refuse the line (it is text of the plan)
if git -c safe.directory='*' -C "$HERE" cat-file -e v1.6.1:plugins/maat/scripts/plan-check.sh 2>/dev/null; then
  # the whole plugin of 1.6.1, not the script alone: it sources lib/ and reads schemas and profiles from its own root
  # (from the root of the repository: from a subfolder the paths of git archive are relative to it)
  mkdir -p "$T/pc-161"; git -c safe.directory='*' -C "$(git -c safe.directory='*' -C "$HERE" rev-parse --show-toplevel)" archive v1.6.1 plugins/maat | tar -x -C "$T/pc-161"
  expect 0 "lint: OK" "compatibilita': il lint della 1.6.1 non rifiuta Size request: full" -- env MAAT_ROOT="$T/pc-161/plugins/maat" PLAN_CHECK_ROOT="$K" bash "$T/pc-161/plugins/maat/scripts/plan-check.sh" lint "$K/f14.md"
elif [ "${GITHUB_ACTIONS:-}" = true ]; then   # in CI the tag is there (fetch-depth: 0): a skip is a FAIL
  echo "FAIL [lint della 1.6.1 su Size request: — nessun v1.6.1 in $HERE, in CI]"; fail=$((fail+1))
else echo "SKIP [lint della 1.6.1 su Size request: — nessun v1.6.1 in $HERE]"; fi
# fail-closed: what cannot be measured is piena
awk '/^### Test plan$/ { s = 1 } /^### Plan review changelog$/ { s = 0 } !s' "$K/k.md" > "$K/fc-sez.md"
expect 0 "^Taglia: piena — test: non misurabile: sezione Piano di test assente" "taglia fail-closed: sezione mancante = piena" -- ktg "$K/fc-sez.md"
printf '{ rotto\n' > "$K/rotto.json"
expect 0 "^Taglia: piena — .*non misurabile: .claude/maat.json illeggibile o non valida" "taglia fail-closed: maat.json illeggibile = piena" -- env PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/rotto.json" bash "$PC" taglia "$K/k.md"
grep -v '^Plan format: 2$' "$K/k.md" > "$K/fc-f1.md"
expect 0 "^Taglia: piena — .*non misurabile: piano in formato 1" "taglia fail-closed: piano in formato 1 = piena" -- ktg "$K/fc-f1.md"
grep -v '^Risk surfaces:' "$K/k.md" > "$K/fc-decl.md"
expect 0 "^Taglia: piena — superfici critiche: non misurabile: riga Risk surfaces: assente" "taglia fail-closed: Risk surfaces: assente = piena" -- ktg "$K/fc-decl.md"
expect 0 "^Taglia: piena — nessuna sezione del piano" "taglia fail-closed: spec senza piano = piena, exit 0" -- ktg "$T/noplan.md"
if kmut fc 's/if why or (kind == "bar" and items)/if (kind == "bar" and items)/'; then
  expect 0 "^Taglia: piccola" "controprova fail-closed: «non misurabile = piccola» → la sezione mancante da' piccola (rosso)" -- kpc "$PCX" taglia "$K/fc-sez.md"
else echo "FAIL [controprova fail-closed: la mutazione non si applica]"; fail=$((fail+1)); fi
# override: --full, --light above the thresholds, --light against a barrier (D5)
expect 0 "^Taglia: piena — override: --full$" "taglia --override full = piena" -- ktg "$K/k.md" --override full
expect 0 "^Taglia: piccola — file 4/3 .* override: --light$" "taglia --override light sopra la soglia numerica = piccola" -- ktg "$K/f1b.md" --override light
expect 0 "^Taglia: piena — migrazioni: db/migrations/0001_init.py$" "taglia --override light con una migrazione = piena (barriera, D5)" -- ktg "$K/f9.md" --override light
expect 0 "^Taglia: piena — simboli 3/2$" "taglia senza --light: F13 conta" -- ktg "$K/k.md" --diff "$K/d13p3.diff"
expect 0 "^Taglia: piccola — .*simboli 3/2.*override: --light$" "taglia --override light: F13 e' numerico, non conta" -- ktg "$K/k.md" --diff "$K/d13p3.diff" --override light
expect 2 "uso:" "taglia --override con un valore sconosciuto = uso" -- ktg "$K/k.md" --override small
if kmut light 's/(kind == "bar" and items)/(kind == "bar" and items and not light)/'; then
  expect 0 "^Taglia: piccola" "controprova D5: --light che ignora le barriere → la migrazione da' piccola (rosso)" -- kpc "$PCX" taglia "$K/f9.md" --override light
else echo "FAIL [controprova D5: la mutazione non si applica]"; fail=$((fail+1)); fi
# piano.taglia of maat.json: automatica false, thresholds of the project, invalid thresholds
kconf '{"automatica": false}'
expect 0 "^Taglia: piena — override: taglia automatica spenta" "taglia: piano.taglia.automatica false = piena (D7)" -- ktg "$K/k.md"
expect 0 "^Taglia: piccola" "taglia: automatica false ma --light della persona = piccola" -- ktg "$K/k.md" --override light
kconf '{"soglie": {"file_sorgente": 4}}'
expect 0 "^Taglia: piccola — file 4/4 " "taglia: la soglia del progetto (file_sorgente 4) vale" -- ktg "$K/f1b.md"
kconf '{"soglie": {"file_sorgente": -1}}'
expect 0 "^Taglia: piena — .*soglie non valide in piano.taglia.soglie: file_sorgente" "taglia: una soglia negativa = non misurabile = piena" -- ktg "$K/k.md"
kconf -
expect 0 "^Taglia: piccola" "compatibilita': maat.json senza piano.taglia = i default" -- ktg "$K/k.md"
# e1: the one round of the small size
ke1() { printf '%s\n' "Decision: $1" "Coverage statement: all"; shift; for s in "$@"; do printf '%s\n' "1. Severity: $s" "   Claim: x"; done; }
ke1 NEEDS_CHANGES major major minor nit > "$K/e1-ok"; ke1 NEEDS_CHANGES major major major > "$K/e1-3m"; ke1 NEEDS_CHANGES blocker > "$K/e1-b"
ke1 STOP_HUMAN_DECISION_REQUIRED > "$K/e1-stop"; { ke1 APPROVED; echo "Blocked on: budget"; } > "$K/e1-part"; printf 'nothing\n' > "$K/e1-none"
expect 0 "^E1: piccola — 0 blocker, 2 major" "e1: 2 major = resta piccola (D4)" -- bash "$PC" e1 "$K/e1-ok"
expect 0 "^E1: piena — 0 blocker, 3 major" "e1: 3 major = piena" -- bash "$PC" e1 "$K/e1-3m"
expect 0 "^E1: piena — 1 blocker, 0 major" "e1: un blocker = piena" -- bash "$PC" e1 "$K/e1-b"
expect 0 "^E1: STOP — " "e1: STOP_HUMAN_DECISION_REQUIRED = STOP" -- bash "$PC" e1 "$K/e1-stop"
expect 0 "^E1: piena — risposta parziale" "e1: risposta parziale = piena" -- bash "$PC" e1 "$K/e1-part"
expect 0 "^E1: piena — nessuna riga Decision:" "e1: senza Decision: = piena" -- bash "$PC" e1 "$K/e1-none"
if mutpc e1 's/if \[ "${nb:-0}" -gt 0 \] || \[ "${nm:-0}" -gt "$E1_MAJOR" \]; then  # SOGLIA-E1/if false; then/'; then
  expect 0 "^E1: piccola" "controprova E1: senza la soglia 3 major restano piccola (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-e1/plan-check.sh" e1 "$K/e1-3m"
else echo "FAIL [controprova E1: la mutazione non si applica]"; fail=$((fail+1)); fi
# ── 1.7.0 review: what the agent writes must not keep the small size on a large or risky change ──
# e1: every markdown form of the severity, and NEEDS_CHANGES with nothing counted
for frm in '1. **Severity:** major' '- Severity: major' '### 1. Severity: major' 'Severity: major' '1. **Severity**: major'; do
  { echo "Decision: NEEDS_CHANGES"; for i in 1 2 3; do printf '%s\n' "$frm" "   Claim: x"; done; } > "$K/e1-form"
  expect 0 "^E1: piena — 0 blocker, 3 major" "e1: tre major scritti «$frm» = piena" -- bash "$PC" e1 "$K/e1-form"
done
{ echo "**Decision:** NEEDS_CHANGES"; printf '%s\n' "1. **Severity:** blocker"; } > "$K/e1-bold"
expect 0 "^E1: piena — 1 blocker, 0 major" "e1: Decision e Severity in grassetto = un blocker, piena" -- bash "$PC" e1 "$K/e1-bold"
# «**Severity**: major» (the colon after the bold) mixed with well-formed findings: all three counted
{ echo "Decision: NEEDS_CHANGES"; printf '%s\n' "1. **Severity**: major" "2. Severity: major" "3. - **Severity:** major" "4. Severity: minor"; } > "$K/e1-mix"
expect 0 "^E1: piena — 0 blocker, 3 major" "e1: **Severity**: major mescolato a righe ben formate = 3 major, piena" -- bash "$PC" e1 "$K/e1-mix"
if mutpc e1col "s/grep -ciE 'Severity\[\*\]\*:\[\*\[:space:\]\]\*major' || true)/grep -ciE 'Severity:[*[:space:]]*major' || true)/"; then
  expect 0 "^E1: piccola — 0 blocker, 2 major" "controprova e1: senza Severity\\** il major in grassetto prima dei due punti sparisce (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-e1col/plan-check.sh" e1 "$K/e1-mix"
else echo "FAIL [controprova e1 Severity**:: la mutazione non si applica]"; fail=$((fail+1)); fi
ke1 NEEDS_CHANGES minor nit > "$K/e1-incoer"
expect 0 "^E1: piena — Decision: NEEDS_CHANGES senza blocker o major contati" "e1: NEEDS_CHANGES senza blocker/major contati = piena (incoerente)" -- bash "$PC" e1 "$K/e1-incoer"
{ echo "Decision: NEEDS_CHANGES"; for i in 1 2 3; do printf '%s\n' "1. **Severity:** major"; done; } > "$K/e1-form"
if mutpc e1sev "s/grep -ciE 'Severity\[\*\]\*:\[\*\[:space:\]\]\*major' || true)/grep -ciE '^[[:space:]]*Severity:[[:space:]]*major' || true)/"; then
  expect 0 "^E1: (piccola|piena — Decision: NEEDS_CHANGES senza)" "controprova e1: col conteggio ancorato a inizio riga i major in grassetto spariscono (rosso: non piu' «3 major»)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-e1sev/plan-check.sh" e1 "$K/e1-form"
else echo "FAIL [controprova e1 severita: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc e1inc 's/if \[ "$d" = NEEDS_CHANGES \] && \[ "${nb:-0}" -eq 0 \] && \[ "${nm:-0}" -eq 0 \]; then  # E1-INCOERENTE/if false; then/'; then
  expect 0 "^E1: piccola" "controprova e1: senza il controllo di coerenza NEEDS_CHANGES vuoto resta piccola (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-e1inc/plan-check.sh" e1 "$K/e1-incoer"
else echo "FAIL [controprova e1 coerenza: la mutazione non si applica]"; fail=$((fail+1)); fi
# paths with spaces: the out-of-plan check reads touched.txt; a diff header that cannot be read is not measurable
printf '%s\n' 'src/a.py' 'src/x y.py' > "$K/touched-sp.txt"
expect 0 "^Taglia: piena — fuori dal piano: src/x y.py$" "taglia --touched: un file con spazi fuori dal piano (da touched.txt) = piena" -- ktg "$K/k.md" --diff "$K/d0.diff" --touched "$K/touched-sp.txt"
if kmut tch 's/    for p in dpaths + tlines:/    for p in dpaths:/'; then
  expect 0 "^Taglia: piccola" "controprova: fuori-piano solo dal diff → il file con spazi sfugge (rosso)" -- kpc "$PCX" taglia "$K/k.md" --diff "$K/d0.diff" --touched "$K/touched-sp.txt"
else echo "FAIL [controprova --touched: la mutazione non si applica]"; fail=$((fail+1)); fi
printf 'diff --git a/src/x y.py b/src/x y.py\nnew file mode 100644\n--- /dev/null\n+++ b/src/x y.py\n@@ -0,0 +1 @@\n+def pubblica():\n' > "$K/dsp.diff"
expect 0 "^Taglia: piena — .*fuori dal piano: src/x y.py" "taglia --diff: il percorso con spazi letto dalla riga +++ b/" -- ktg "$K/k.md" --diff "$K/dsp.diff"
printf 'diff --git a/src/x y.py b/src/x y.py\nold mode 100644\nnew mode 100755\n' > "$K/dsp2.diff"
expect 0 "^Taglia: piena — .*non misurabile: diff illeggibile" "taglia --diff: intestazione con spazi senza righe ---/+++ = non misurabile = piena" -- ktg "$K/k.md" --diff "$K/dsp2.diff"
# a rename hides a deletion (F12)
printf 'diff --git a/src/b.py b/src/c.py\nsimilarity index 90%%\nrename from src/b.py\nrename to src/c.py\n' > "$K/dren.diff"
kadd "$K/k.md" "$K/fren.md" '^- `src/b.py`$' '- `src/c.py`'
expect 0 "^Taglia: piena — eliminati: src/b.py$" "taglia F12: una rinomina e' l'eliminazione del vecchio percorso" -- ktg "$K/fren.md" --diff "$K/dren.diff"
if kmut ren 's/        if st.get("rfrom"):  # RINOMINA-ELIMINA/        if False:/'; then
  expect 0 "^Taglia: piccola" "controprova F12: senza la rinomina come eliminazione il diff da' piccola (rosso)" -- kpc "$PCX" taglia "$K/fren.md" --diff "$K/dren.diff"
else echo "FAIL [controprova rinomina: la mutazione non si applica]"; fail=$((fail+1)); fi
# F1: a source file in the file column of the test table is a source file (only the test convention is subtracted)
kadd "$K/k.md" "$K/fconv.md" '^- `src/b.py`$' '- `src/d.py`'
sed -i 's#tests/test_a\.py#src/c.py#g' "$K/fconv.md"
expect 0 "^Taglia: piena — file 4/3$" "taglia F1: src/c.py nella colonna file del Piano di test non segue la convenzione dei test = sorgente (4/3)" -- ktg "$K/fconv.md"
if kmut conv 's/    if SIZE_TEST.search(p):  # CONVENZIONE-TEST/    if True:/'; then
  expect 0 "^Taglia: piccola" "controprova F1: sottraendo ogni percorso del Piano di test il file sorgente sparisce (rosso)" -- kpc "$PCX" taglia "$K/fconv.md"
else echo "FAIL [controprova convenzione dei test: la mutazione non si applica]"; fail=$((fail+1)); fi
sed 's#src/a\.py#src/z1.py#g; s#src/b\.py#src/z2.py#g' "$K/k.md" > "$K/fnew.md"
expect 0 "^Taglia: piena — nuovi 2/1$" "taglia F2: due file sorgente assenti dal repo senza (new) = nuovi 2/1" -- ktg "$K/fnew.md"
if kmut nuovi 's/    newf |= set(p for p in src if rel_ok(p) and not os.path.exists(os.path.join(root, p)))  # NUOVI-DAL-DISCO/    pass/'; then
  expect 0 "^Taglia: piccola" "controprova F2: contando solo (new) i file nuovi non dichiarati spariscono (rosso)" -- kpc "$PCX" taglia "$K/fnew.md"
else echo "FAIL [controprova F2 dal disco: la mutazione non si applica]"; fail=$((fail+1)); fi
printf 'diff --git a/src/a.py b/src/a.py\nnew file mode 100644\n--- /dev/null\n+++ b/src/a.py\n@@ -0,0 +1 @@\n+x = 1\ndiff --git a/src/b.py b/src/b.py\nnew file mode 100644\n--- /dev/null\n+++ b/src/b.py\n@@ -0,0 +1 @@\n+y = 1\n' > "$K/dnew.diff"
expect 0 "^Taglia: piena — nuovi 2/1$" "taglia F2 --diff: new file mode conta come file nuovo" -- ktg "$K/k.md" --diff "$K/dnew.diff"
# a malformed plan: no backticked path, or a plan lint2 refuses = not measurable
sed 's/^- `\(src\/[ab]\.py\|tests\/test_a\.py\)`$/- \1/; s/^| P\([12]\) | `src\/\([ab]\)\.py` |/| P\1 | src\/\2.py |/; s/^writes: .*/writes: src\/a.py, src\/b.py/' "$K/k.md" > "$K/fnop.md"
expect 0 "^Taglia: piena — file: non misurabile: nessun percorso fra backtick in File toccati" "taglia: File toccati senza percorsi fra backtick = non misurabile = piena" -- ktg "$K/fnop.md"
if kmut nop 's/    w = why_sec("File toccati") or ("" if M\["files"\] else _msg.T("plan-check-170.why_nopaths"))  # NESSUN-PERCORSO/    w = why_sec("File toccati")/'; then
  expect 0 "^Taglia: piccola" "controprova: senza il controllo dei percorsi il piano malformato da' piccola (rosso)" -- kpc "$PCX" taglia "$K/fnop.md"
else echo "FAIL [controprova nessun percorso: la mutazione non si applica]"; fail=$((fail+1)); fi
sed 's/^| T1 | FR1, FR2 |/| T1 | FR1 |/' "$K/k.md" > "$K/flint.md"
expect 0 "^Taglia: piena — lint2: non misurabile: lint2 rifiuta il piano \(1 violazioni; la prima: riga [0-9]+: requisito FR2 senza test" "taglia: un piano che lint2 rifiuta = piena" -- ktg "$K/flint.md"
if kmut lint 's/    if rc2:  # LINT2-NON-MISURABILE/    if False:/'; then
  expect 0 "^Taglia: piccola" "controprova: senza lint2 il piano rifiutato da' piccola (rosso)" -- kpc "$PCX" taglia "$K/flint.md"
else echo "FAIL [controprova lint2: la mutazione non si applica]"; fail=$((fail+1)); fi
# a cycle started before 1.7 (FIC_TAGLIA=off from the driver): no size at all, the flow of 1.6
expect 0 "^Taglia: piena — taglia spenta per un ciclo partito prima della 1.7 \(FIC_TAGLIA=off\)" "taglia con FIC_TAGLIA=off = piena, nessun fatto" -- env FIC_TAGLIA=off PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" taglia "$K/k.md"
refute "^F1 " "taglia con FIC_TAGLIA=off: nessun fatto misurato" -- env FIC_TAGLIA=off PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" taglia "$K/k.md"

# T3: a file declared new in a folder that does not exist (lib/ is not in K)
kt3() {
cat <<'EOF'
# K3
## Functional requirements
1. FR1 — x.
## Implementation plan
Plan format: 2
Plan status: DRAFT
Test level: std
Risk surfaces: none
### Touched files
- `lib/x.py` (new)
- `lib/test_x.py` (new)
### Steps
#### Block B1 — lib
writes: `lib/x.py`, `lib/test_x.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `lib/x.py` | the function | T1 |
| P2 | `lib/test_x.py` | the test | T1 |
### Requirement traceability
| Req | Steps | Verification |
|---|---|---|
| FR1 | P1 | T1 |
### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1 | `lib/test_x.py::test_x` (new) | red if: `assert 1 == 2` | `lib/x.py` · `x` · `return 1` → `return 2` · red if: `assert 2 == 1` |
EOF
}
kt3 > "$K/t3.md"
[ ! -e "$K/lib" ] && pass=$((pass+1)) || { echo "FAIL [premessa T3: lib/ non deve esistere in K]"; fail=$((fail+1)); }
expect 0 "^lint2: OK$" "lint2 (T3): lib/x.py (new) in passo, test e mutazione con lib/ assente = 0 violazioni" -- env PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" lint2 "$K/t3.md"
expect 0 "^nuovo lib/x.py$" "accept (T3): lib/x.py e' nello scope della fase test-red" -- env PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" accept "$K/t3.md"
sed 's/^- `lib\/x.py` (new)$/- `lib\/x.py`/' "$K/t3.md" > "$K/t3-nonew.md"
expect 1 "VIOLAZIONE: .*lib/x.py" "lint2 (T3): lib/x.py senza (new) con lib/ assente = violazione (refuso)" -- env PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" lint2 "$K/t3-nonew.md"
sed 's/`lib\/x.py`/`..\/x.py`/g' "$K/t3.md" > "$K/t3-up.md"
expect 1 "VIOLAZIONE: .*\.\./x.py" "lint2 (T3): ../x.py (new) = violazione" -- env PLAN_CHECK_ROOT="$K" MAAT_CONFIG="$K/.claude/maat.json" bash "$PC" lint2 "$K/t3-up.md"
if kmut t3 's/    return in_repo(root, p) or (rel_ok(p) and p in M\["new_files"\])  # ECCEZIONE-NUOVI/    return in_repo(root, p)/'; then
  expect 1 "VIOLAZIONE" "controprova T3: senza l'eccezione dei file nuovi il primo caso torna rosso" -- kpc "$PCX" lint2 "$K/t3.md"
else echo "FAIL [controprova T3: la mutazione non si applica]"; fail=$((fail+1)); fi
unset PCX

# ── oracle (safety constraint 2 of the 1.3.0 plan): on every Italian fixture of this file, plan-check.sh of
# 1.2.1 (a2c5b99) and the current one give the SAME output, byte for byte: basis (plan fingerprint), contract and
# lint everywhere, lint2 and route on the format 2 fixtures. Opt-in (MAAT_ORACOLO_121=1: it doubles the run time and
# is tied to that commit); a copy without git or without a2c5b99: motivated SKIP.
OR="$T/pc-121/plan-check.sh"; mkdir -p "$T/pc-121/lib"; cp "$HERE/lib/maat-paths.sh" "$T/pc-121/lib/"
if [ "${MAAT_ORACOLO_121:-0}" != 1 ]; then
  echo "SKIP [oracolo 1.2.1 sulle fixture italiane — attivalo con MAAT_ORACOLO_121=1]"
elif git -c safe.directory='*' -C "$HERE" cat-file -e a2c5b99:plugins/maat/scripts/plan-check.sh 2>/dev/null; then
  git -c safe.directory='*' -C "$HERE" show a2c5b99:plugins/maat/scripts/plan-check.sh > "$OR"
  ord=""; nor=0
  while IFS= read -r f; do
    nor=$((nor + 1))
    for sc in basis contract lint; do
      a=$(env MAAT_ROOT="$PLUGIN_DIR" bash "$OR" "$sc" "$f" 2>&1; echo "rc=$?"); b=$(bash "$PC" "$sc" "$f" 2>&1; echo "rc=$?")
      [ "$a" = "$b" ] || ord="$ord $(basename "$f"):$sc"
    done
    case $(basename "$f") in f2*.md)
      for sc in lint2 route; do
        a=$(env MAAT_ROOT="$PLUGIN_DIR" bash "$OR" "$sc" "$f" 2>&1; echo "rc=$?"); b=$(bash "$PC" "$sc" "$f" 2>&1; echo "rc=$?")
        [ "$a" = "$b" ] || ord="$ord $(basename "$f"):$sc"
      done ;;
    esac
  done < <(find "$T" "$C" -maxdepth 1 -type f -name '*.md' | LC_ALL=C sort)   # set -f: no glob here
  [ -z "$ord" ] && [ "$nor" -gt 100 ] && pass=$((pass+1)) || { echo "FAIL [oracolo 1.2.1: output diverso sulle fixture italiane ($nor file):$ord]"; fail=$((fail+1)); }
else
  echo "SKIP [oracolo 1.2.1 sulle fixture italiane — nessun a2c5b99:plugins/maat/scripts/plan-check.sh in $HERE]"
fi
# ── constraint 2 of the 1.4.0 plan: the stdout of basis and contract (basis enters State, the contract keys are
# read by the skills) is byte for byte the same with MAAT_LINGUA=it, with MAAT_LINGUA=en and with plan-check.sh of
# v1.3.0, on every fixture of this file (Italian and English), exit code included. Stdout only, as cycle-state.sh and
# driver.py read it (2>/dev/null). Opt-in like the oracle above (MAAT_VINCOLO2=1, or MAAT_ORACOLO_121=1 runs both):
# three runs per fixture. A copy without git or without the tag v1.3.0: motivated SKIP.
V2="$T/pc-130/plan-check.sh"; mkdir -p "$T/pc-130/lib"
if [ "${MAAT_VINCOLO2:-0}" != 1 ] && [ "${MAAT_ORACOLO_121:-0}" != 1 ]; then
  echo "SKIP [vincolo 2 della 1.4.0: basis e contract uguali in it, en e v1.3.0 — attivalo con MAAT_VINCOLO2=1]"
elif git -c safe.directory='*' -C "$HERE" cat-file -e v1.3.0:plugins/maat/scripts/plan-check.sh 2>/dev/null; then
  git -c safe.directory='*' -C "$HERE" show v1.3.0:plugins/maat/scripts/plan-check.sh > "$V2"
  git -c safe.directory='*' -C "$HERE" show v1.3.0:plugins/maat/scripts/lib/maat-paths.sh > "$T/pc-130/lib/maat-paths.sh"
  v2d=""; nv2=0
  while IFS= read -r f; do
    nv2=$((nv2 + 1))
    for sc in basis contract; do
      a=$(env MAAT_ROOT="$PLUGIN_DIR" bash "$V2" "$sc" "$f" 2>/dev/null; echo "rc=$?")
      bi=$(MAAT_LINGUA=it bash "$PC" "$sc" "$f" 2>/dev/null; echo "rc=$?")
      be=$(MAAT_LINGUA=en bash "$PC" "$sc" "$f" 2>/dev/null; echo "rc=$?")
      [ "$a" = "$bi" ] || v2d="$v2d $(basename "$f"):$sc:it"
      [ "$a" = "$be" ] || v2d="$v2d $(basename "$f"):$sc:en"
    done
  done < <(find "$T" "$C" "$E" -maxdepth 1 -type f -name '*.md' | LC_ALL=C sort)   # set -f: no glob here
  [ -z "$v2d" ] && [ "$nv2" -gt 100 ] && pass=$((pass+1)) || { echo "FAIL [vincolo 2: basis/contract diversi da v1.3.0 ($nv2 file):$v2d]"; fail=$((fail+1)); }
else
  echo "SKIP [vincolo 2 della 1.4.0 — nessun v1.3.0:plugins/maat/scripts/plan-check.sh in $HERE]"
fi
unset PLAN_CHECK_ROOT FIC_PY

# ── 1.8.0 (D1-bis): hierarchical names in rossi (nomi_test.py) ──────────────────────────────────────────
# A Go module at the root, JUnit. N3 reduced: the parent TestX (red with no assertion, as `go test` writes it) and two
# subtests, one red on the assertion -> dimostrato, 0 conflicts; a foreign test with a red subtest -> still a conflict;
# parent and subtests all green -> verde; a plan that names the subtest TestX/limit 5 with a folded JUnit (only the
# parent, its text with «--- FAIL: TestX/limit_5») -> dimostrato. Counterproof: relazione reduced to equality
# (NOMI_TEST_PY on a mutated copy) -> the N3 subtests are conflicts again.
D1="$T/d1"; mkdir -p "$D1/.claude" "$D1/m"
echo '{"versione_schema": 1, "moduli": [{"nome": "go", "radice": ".", "report": "junit", "comandi": {"test": "go test ./... {test}"}}], "piattaforma": {"copia_wsl": "no"}}' > "$D1/.claude/maat.json"
d1spec() { # $1 = test id of T1
cat <<EOF
# Spec: body limit
## Functional requirements
FR1. The body is never read past the limit.
## Implementation plan
Plan format: 2
Plan status: DRAFT
Test level: std
Risk surfaces: none
### Touched files
- \`m/body.go\`
- \`m/body_test.go\`
### Steps
#### Block B1 — body
writes: \`m/body.go\`, \`m/body_test.go\`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | \`m/body.go\` | limit the reads | T1 |
### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P1 | T1 |
### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1 | \`$1\` (new) | \`read(5, 50) == 5\` · red if: \`expected 5 got 50\` | — |
EOF
}
d1spec 'm/body_test.go::TestX' > "$D1/padre.md"
d1spec 'm/body_test.go::TestX/limit 5' > "$D1/sotto.md"
d1ev() { # $1 folder · $2 the testcases
  mkdir -p "$1"
  printf '<?xml version="1.0"?><testsuites><testsuite name="m">%s</testsuite></testsuites>\n' "$2" > "$1/tests-go.junit.xml"
  printf '{"gate":"tests-go","esito":"FAIL","report":"tests-go.junit.xml","motivo":""}\n' > "$1/tests-go.json"
}
GO_PADRE='<testcase classname="m.body_test.go" name="TestX"><failure message="Failed">--- FAIL: TestX (0.01s)</failure></testcase>'
GO_ROSSO='<testcase classname="m.body_test.go" name="TestX/limit_5"><failure message="Failed">m/body_test.go:31: expected 5 got 50</failure></testcase>'
GO_VERDE='<testcase classname="m.body_test.go" name="TestX/limit_0"/>'
d1ev "$D1/ev-n3" "$GO_PADRE$GO_ROSSO$GO_VERDE"
d1ev "$D1/ev-estraneo" "$GO_PADRE$GO_ROSSO$GO_VERDE"'<testcase classname="m.body_test.go" name="TestY/caso"><failure message="Failed">m/body_test.go:80: other</failure></testcase>'
d1ev "$D1/ev-verde" '<testcase classname="m.body_test.go" name="TestX"/><testcase classname="m.body_test.go" name="TestX/limit_5"/>'"$GO_VERDE"
d1ev "$D1/ev-piegato" '<testcase classname="m.body_test.go" name="TestX"><failure message="Failed">--- FAIL: TestX/limit_5 (0.00s)
    m/body_test.go:31: expected 5 got 50</failure></testcase>'
d1r() { env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$PC" rossi "$@"; }
expect 0 "^rosso T1: dimostrato m/body_test.go:31 " "D1-bis rossi: N3 ridotto (padre + 2 sottotest Go, uno rosso sull asserzione) = dimostrato" -- d1r "$D1/padre.md" --evidence "$D1/ev-n3" --run-dir "$D1/r.run"
refute "^conflitto:" "D1-bis rossi: N3 ridotto, i sottotest del test nominato non sono conflitti" -- d1r "$D1/padre.md" --evidence "$D1/ev-n3" --run-dir "$D1/r.run"
expect 1 "^conflitto: m.body_test.go::TestY/caso " "D1-bis rossi: un test estraneo con un sottotest rosso = ancora conflitto" -- d1r "$D1/padre.md" --evidence "$D1/ev-estraneo" --run-dir "$D1/r.run"
expect 1 "^rosso T1: verde " "D1-bis rossi: padre e sottotest tutti verdi = verde" -- d1r "$D1/padre.md" --evidence "$D1/ev-verde" --run-dir "$D1/r.run"
expect 0 "^rosso T1: dimostrato m/body_test.go:31 " "D1-bis rossi: piano che nomina il sottotest (TestX/limit 5) con JUnit piegato nel padre = dimostrato" -- d1r "$D1/sotto.md" --evidence "$D1/ev-piegato" --run-dir "$D1/r.run"
expect 0 "^rosso T1: dimostrato m/body_test.go:31 " "D1-bis rossi: piano che nomina il sottotest con il JUnit dei sottotest = dimostrato" -- d1r "$D1/sotto.md" --evidence "$D1/ev-n3" --run-dir "$D1/r.run"
cp "$HERE/nomi_test.py" "$T/nomi-uguale.py"
(. "$HERE/python.sh" && "$FIC_PY" - "$T/nomi-uguale.py") <<'EOF'   # FIC_PY was unset above (PLAN_CHECK_ROOT section)
import sys
p = sys.argv[1]; s = open(p, encoding="utf-8").read()
a = "    for k in range(0, m - n):   # RELAZIONE-DISCENDENTE"
assert s.count(a) == 1
open(p, "w", encoding="utf-8").write(s.replace(a, "    return \"altro\"\n" + a))
EOF
expect 1 "^conflitto: m.body_test.go::TestX/limit_5 " "controprova D1-bis: relazione ridotta all uguaglianza -> i sottotest di N3 tornano conflitti" -- env NOMI_TEST_PY="$(cygpath -m "$T/nomi-uguale.py" 2>/dev/null || printf '%s' "$T/nomi-uguale.py")" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$PC" rossi "$D1/padre.md" --evidence "$D1/ev-n3" --run-dir "$D1/r.run"

# ── 1.9.9 (N4 of benchmark v4): the red printed at the position of a shared test helper ─────────────────────────────
# Go prints the t.Errorf position of the helper that fails (a sibling _test.go of the package, outside the write scope
# of the plan), never the test file: the red on the declared text is proven at the helper position (POSIZIONE-HELPER),
# only when the test file is named nowhere in the message and only for a test file of the same test unit (Go: a
# *_test.go in the same folder; Rust: a .rs under the same tests/ tree). A production file, another folder, the test
# file named without a line: no position, as before. Counterproof: without POSIZIONE-HELPER the helper case is red again.
GO_HLP_A='<testcase classname="m.body_test.go" name="TestX"><failure message="Failed">=== RUN   TestX
    '
GO_HLP_Z=': expected 5 got 50
--- FAIL: TestX (0.00s)</failure></testcase>'
d1ev "$D1/ev-helper" "${GO_HLP_A}m/helper_test.go:84${GO_HLP_Z}"
d1ev "$D1/ev-helper-prod" "${GO_HLP_A}m/body.go:84${GO_HLP_Z}"
d1ev "$D1/ev-helper-altra" "${GO_HLP_A}n/helper_test.go:84${GO_HLP_Z}"
d1ev "$D1/ev-helper-nominato" "${GO_HLP_A}m/body_test.go: setup
    m/helper_test.go:84${GO_HLP_Z}"
expect 0 "^rosso T1: dimostrato m/helper_test.go:84 — rosso sull'asserzione dichiarata tramite un aiutante di test condiviso m/helper_test.go:84 " "1.9.9 rossi: rosso Go alla posizione di un aiutante condiviso del pacchetto (_test.go nella stessa cartella) = dimostrato" -- d1r "$D1/padre.md" --evidence "$D1/ev-helper" --run-dir "$D1/r.run"
expect 0 "^ *\"posizione\": \"m/helper_test.go:84\",$" "1.9.9 rossi: rossi.json posizione = quella dell aiutante" -- cat "$D1/r.run/test-red/rossi.json"
expect 0 "^rosso T1: dimostrato m/helper_test.go:84 — red on the declared assertion via shared test helper m/helper_test.go:84 " "en (MAAT_LINGUA=en) 1.9.9 rossi: il motivo dell aiutante in inglese" -- env MAAT_LINGUA=en env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$PC" rossi "$D1/padre.md" --evidence "$D1/ev-helper" --run-dir "$D1/r.run"
expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "1.9.9 rossi: posizione in un file di produzione (m/body.go) = nessuna posizione" -- d1r "$D1/padre.md" --evidence "$D1/ev-helper-prod" --run-dir "$D1/r.run"
expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "1.9.9 rossi: aiutante _test.go di un altra cartella (n/) = nessuna posizione" -- d1r "$D1/padre.md" --evidence "$D1/ev-helper-altra" --run-dir "$D1/r.run"
expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "1.9.9 rossi: il file di test nominato senza riga accanto all aiutante = nessuna posizione" -- d1r "$D1/padre.md" --evidence "$D1/ev-helper-nominato" --run-dir "$D1/r.run"
expect 0 "^rosso T1: dimostrato m/body_test.go:31 " "1.9.9 rossi: la posizione nel file di test resta la prima scelta" -- d1r "$D1/padre.md" --evidence "$D1/ev-n3" --run-dir "$D1/r.run"
mkdir -p "$D1/tests"
d1spec 'tests/limits.rs::limit_five' > "$D1/rust.md"
RS_HLP_A='<testcase classname="tests.limits.rs" name="limit_five"><failure message="Failed">thread &apos;limit_five&apos; panicked at '
RS_HLP_Z=':5:
expected 5 got 50</failure></testcase>'
d1ev "$D1/ev-rs-helper" "${RS_HLP_A}tests/common/mod.rs:12${RS_HLP_Z}"
d1ev "$D1/ev-rs-src" "${RS_HLP_A}src/lib.rs:40${RS_HLP_Z}"
expect 0 "^rosso T1: dimostrato tests/common/mod.rs:12 " "1.9.9 rossi: rosso Rust alla posizione di un aiutante sotto lo stesso tests/ = dimostrato" -- d1r "$D1/rust.md" --evidence "$D1/ev-rs-helper" --run-dir "$D1/r.run"
expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "1.9.9 rossi: rosso Rust in src/lib.rs (produzione) = nessuna posizione" -- d1r "$D1/rust.md" --evidence "$D1/ev-rs-src" --run-dir "$D1/r.run"
if mutpc d1hlp 's/^\( *\)hp = posizione_helper(T, raw, trel)  # POSIZIONE-HELPER$/\1hp = None/'; then
  expect 1 "^rosso T1: rosso_senza_asserzione .*senza posizione" "controprova 1.9.9: senza POSIZIONE-HELPER il rosso dell aiutante Go torna senza posizione" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$T/pcm-d1hlp/plan-check.sh" rossi "$D1/padre.md" --evidence "$D1/ev-helper" --run-dir "$D1/r.run"
else echo "FAIL [controprova POSIZIONE-HELPER: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.9 (N6 of benchmark v4): a mutation that drops names the search uses ──────────────────────────────────────────
# `if a > max {` → `if false {` leaves a and max unused: with Go (always), Rust deny(warnings), tsc noUnusedLocals or
# -Werror the counterproof does not build and proves nothing. lint2 AVVISO (MUT-NOMI-PERSI) naming the dropped names,
# only for those languages; `<cond> && false` keeps them. Counterproof: without MUT-NOMI-PERSI no AVVISO.
d1mspec() { # $1 = mutated file (new) · $2 = search · $3 = replacement
  d1spec 'm/body_test.go::TestX' | sed "s#^- \`m/body_test.go\`\$#&\n- \`$1\` (new)#; s#^writes: \`m/body.go\`#writes: \`$1\`, \`m/body.go\`#; s#^| T1 | FR1 | \(.*\) | — |\$#| T1 | FR1 | \1 | \`$1\` · \`largest\` · \`$2\` → \`$3\` · red if: \`expected 5 got 50\` |#"
}
d1mspec m/limit.rs 'if a > max {' 'if false {' > "$D1/mut-rs.md"
d1mspec m/limit.rs 'if a > max {' 'if a > max \&\& false {' > "$D1/mut-rs-ok.md"
d1mspec m/limit.py 'if a > max:' 'if False:' > "$D1/mut-py.md"
d1mspec m/limit.go 'return a + b' 'return 0' > "$D1/mut-go.md"
d1l2() { env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$PC" lint2 "$@"; }
expect 0 "^AVVISO: riga [0-9]+: T1: la mutazione di m/limit.rs toglie nomi usati dalla ricerca \(a, max\)" "1.9.9 lint2: .rs if a > max { → if false { = AVVISO con a e max" -- d1l2 "$D1/mut-rs.md"
expect 0 "^AVVISO: line [0-9]+: T1: the mutation of m/limit.rs drops names the search uses \(a, max\)" "en (MAAT_LINGUA=en) 1.9.9 lint2: l AVVISO in inglese" -- env MAAT_LINGUA=en env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$PC" lint2 "$D1/mut-rs.md"
expect 0 "^AVVISO: riga [0-9]+: T1: la mutazione di m/limit.go toglie nomi usati dalla ricerca \(a, b\)" "1.9.9 lint2: .go return a + b → return 0 = AVVISO con a e b" -- d1l2 "$D1/mut-go.md"
refute "toglie nomi" "1.9.9 lint2: .rs if a > max && false { (i nomi restano) = nessun AVVISO" -- d1l2 "$D1/mut-rs-ok.md"
refute "toglie nomi" "1.9.9 lint2: .py if a > max: → if False: = nessun AVVISO (un nome inutilizzato non rompe la build)" -- d1l2 "$D1/mut-py.md"
if mutpc d1nomi 's/^\( *\)W\.extend(nomi_persi(M))  # MUT-NOMI-PERSI$/\1pass/'; then
  refute "toglie nomi" "controprova 1.9.9: senza MUT-NOMI-PERSI la mutazione .rs che toglie a e max passa senza AVVISO" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$T/pcm-d1nomi/plan-check.sh" lint2 "$D1/mut-rs.md"
  expect 0 "-" "controprova 1.9.9: (il mutante di MUT-NOMI-PERSI gira: uscita 0)" -- env MAAT_ROOT="$PLUGIN_DIR" env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$T/pcm-d1nomi/plan-check.sh" lint2 "$D1/mut-rs.md"
else echo "FAIL [controprova MUT-NOMI-PERSI: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.8.1 (G2-1): an unstable existing test, the package that fell (N3 of the development round 2) ─────────────────
# The JUnit of the record reduced: T1 red on its assertion (package m), an existing test of the root package red
# (EOF on its own server) and three «did not run … the package failed before this test ran» of the same package,
# written by go-junit when the package falls. They are one conflict, identity <cn>::<nm> of the red one, «(+3 …)» after
# « — »; --instabili with that identity -> OK, «instabile:», rossi.json instabili. Not bindable with certainty (two
# real reds in the package, or the only red owned by an acceptance test): every line stays a conflict of its own.
GO_EOF='<testcase classname="server_test.go" name="TestStartConfig_WithHTTP2WithCustomTlsConfig"><failure message="FAIL: TestStartConfig_WithHTTP2WithCustomTlsConfig — failed subtests: TestStartConfig_WithHTTP2WithCustomTlsConfig/HTTP2_enabled_default">=== RUN   TestStartConfig_WithHTTP2WithCustomTlsConfig/HTTP2_enabled_default
    server_test.go:676: Received unexpected error: Get &quot;https://[::]:41255/ok&quot;: EOF</failure></testcase>'
go_dnr() { # $1 classname · $2 name
  printf '<testcase classname="%s" name="%s"><failure message="did not run: %s">the package failed before this test ran\nFAIL\texample.com/echo\t3.501s\n</failure></testcase>' "$1" "$2" "$2"
}
GO_DNR3="$(go_dnr binder_external_test.go ExampleValueBinder_BindErrors)$(go_dnr httperror_external_test.go ExampleDefaultHTTPErrorHandler)$(go_dnr vhost_test.go TestVirtualHostHandler)"
d1ev "$D1/ev-inst" "$GO_PADRE$GO_ROSSO$GO_VERDE$GO_EOF$GO_DNR3"
d1ev "$D1/ev-inst2" "$GO_PADRE$GO_ROSSO$GO_VERDE$GO_EOF$(go_dnr vhost_test.go TestVirtualHostHandler)$(go_dnr binder_external_test.go ExampleValueBinder_BindErrors)"
d1ev "$D1/ev-due" "$GO_PADRE$GO_ROSSO$GO_VERDE$GO_EOF"'<testcase classname="router_test.go" name="TestRouter"><failure message="Failed">router_test.go:9: other</failure></testcase>'"$GO_DNR3"
d1ev "$D1/ev-altro" "$GO_PADRE$GO_ROSSO$GO_VERDE$GO_EOF$(go_dnr m.other_test.go TestZ)"
GO_IDN='server_test.go::TestStartConfig_WithHTTP2WithCustomTlsConfig'
expect 1 "^conflitto: $GO_IDN — \(\+3 test non eseguiti\) FAIL: TestStartConfig" "rossi 1.8.1 N3: i «did not run» del pacchetto caduto sotto il test rosso, (+3) dopo « — »" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run"
refute "^conflitto: (binder_external_test|httperror_external_test|vhost_test)\.go::" "rossi 1.8.1 N3: i «did not run» legati non sono conflitti a sé" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run"
expect 1 "^conflitto: $GO_IDN — .*<-> \(nessun test di accettazione lo rivendica\)$" "rossi 1.8.1 N3: related() di un file che nessun T rivendica = messaggio, non «<-> T1 …»" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run"
expect 1 "^rosso T1: dimostrato " "rossi 1.8.1 N3: T1 dimostrato" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run"
expect 0 "^1$" "rossi 1.8.1 N3: un solo conflitto in conflitti_suite" -- grep -c '"id": ' "$D1/r.run/test-red/rossi.json"
expect 0 "^ *\"id\": \"$GO_IDN\",$" "rossi 1.8.1 N3: l identita e' solo <cn>::<nm> (il (+N) mai nell id)" -- cat "$D1/r.run/test-red/rossi.json"
d1r "$D1/padre.md" --evidence "$D1/ev-inst2" --run-dir "$D1/r2.run" >/dev/null
expect 1 "^conflitto: $GO_IDN — \(\+2 test non eseguiti\)" "rossi 1.8.1 N3: con 2 «did not run» il suffisso cambia" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst2" --run-dir "$D1/r2.run"
expect 0 "^ *\"id\": \"$GO_IDN\",$" "rossi 1.8.1 N3: N diverso, stessa identita (conflitto persistente tra due giri)" -- cat "$D1/r2.run/test-red/rossi.json"
expect 1 "^conflitto: $GO_IDN — FAIL: " "rossi 1.8.1: due rossi veri nel pacchetto = nessun legame (nessun (+N))" -- d1r "$D1/padre.md" --evidence "$D1/ev-due" --run-dir "$D1/r.run"
expect 1 "^conflitto: vhost_test.go::TestVirtualHostHandler — did not run" "rossi 1.8.1: due rossi veri nel pacchetto = i «did not run» restano conflitti a se'" -- d1r "$D1/padre.md" --evidence "$D1/ev-due" --run-dir "$D1/r.run"
expect 1 "^conflitto: m.other_test.go::TestZ — did not run" "rossi 1.8.1: «did not run» nel pacchetto di T1 (unico rosso: del piano) = conflitto a se'" -- d1r "$D1/padre.md" --evidence "$D1/ev-altro" --run-dir "$D1/r.run"
expect 1 "^conflitto: $GO_IDN — FAIL: " "rossi 1.8.1: rosso in un altro pacchetto = nessun legame" -- d1r "$D1/padre.md" --evidence "$D1/ev-altro" --run-dir "$D1/r.run"
d1ev "$D1/ev-py" "$GO_PADRE$GO_ROSSO$GO_VERDE$GO_EOF$GO_DNR3"'<testcase classname="tests.test_old" name="test_vecchio"><failure message="x">E  assert 1 == 2</failure></testcase>'
expect 1 "^conflitto: $GO_IDN — \(\+3 test non eseguiti\)" "rossi 1.8.1: un classname Python (tests.test_old) non e' un pacchetto go: il legame resta" -- d1r "$D1/padre.md" --evidence "$D1/ev-py" --run-dir "$D1/r.run"
printf '%s\n' "$GO_IDN" > "$D1/inst.txt"
expect 0 "^instabile: $GO_IDN — \(\+3 test non eseguiti\)" "rossi 1.8.1 --instabili: l identita elencata = instabile, exit 0" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run" --instabili "$D1/inst.txt"
refute "^conflitto:" "rossi 1.8.1 --instabili: nessun conflitto" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run" --instabili "$D1/inst.txt"
expect 0 "^rossi: esito=OK" "rossi 1.8.1 --instabili: esito OK" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run" --instabili "$D1/inst.txt"
expect 0 "^ *\"instabili\": \[$" "rossi 1.8.1 --instabili: rossi.json instabili non vuoto" -- cat "$D1/r.run/test-red/rossi.json"
expect 0 "^ *\"conflitti\": \[\],$" "rossi 1.8.1 --instabili: rossi.json conflitti vuoto" -- cat "$D1/r.run/test-red/rossi.json"
printf 'server_test.go::TestAltro\n' > "$D1/inst-altro.txt"
expect 1 "^conflitto: $GO_IDN — " "rossi 1.8.1 --instabili: un altra identita non spegne il conflitto" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run" --instabili "$D1/inst-altro.txt"
expect 2 "-" "rossi 1.8.1 --instabili: file assente = uso" -- d1r "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run" --instabili "$D1/nessuno.txt"
expect 1 "^conflitto: $GO_IDN — \(\+3 tests not run\) .*<-> \(no acceptance test claims it\)$" "rossi 1.8.1 en: (+N tests not run) e (no acceptance test claims it)" -- env MAAT_LINGUA=en env -u MAAT_CONFIG PLAN_CHECK_ROOT="$D1" bash "$PC" rossi "$D1/padre.md" --evidence "$D1/ev-inst" --run-dir "$D1/r.run"

# ── 1.9.0 K1: esiti, deviazione --famiglia test-difettoso, corretto (D1, D2, D8), diff-test --dal-post ─────────────────
export PLAN_CHECK_ROOT="$R"
. "$HERE/python.sh"; export FIC_PY   # unset above (1.8.1 block): the interpreter of the K1 helpers
speck1() {
cat <<'EOF'
# Titolo
## Requisiti funzionali
- RF7 — il messaggio dei prelievi falliti.
## Piano di implementazione
Plan format: 2
Plan status: APPROVED
Test level: std
Superfici a rischio: nessuna
### File toccati
- `modules/api/app/services/fmtp.py`
- `modules/api/tests/test_fmtp.py` (nuovo)
- `modules/app/apps/admin/tests/fmtp.test.ts` (nuovo)
### Passi
| id | file | modifica | test |
|---|---|---|---|
| P1 | `modules/api/app/services/fmtp.py` | messaggio dei prelievi | T1, T2 |
### Tracciabilità requisiti
| Req | Passi del piano | Verifica |
|---|---|---|
| RF7 | P1 | T1, T2 |
### Piano di test
| ID | requisito | file | asserzione | mutazione |
|---|---|---|---|---|
| T1 | RF7 | `modules/api/tests/test_fmtp.py::test_uno` (nuovo) | rosso se: `1 prelievo fallito` | — |
| T2 | RF7 | `modules/app/apps/admin/tests/fmtp.test.ts::conta` (nuovo) | rosso se: `1 prelievo fallito` | — |
EOF
}
speck1 > "$T/k1.md"
jget() { "$FIC_PY" -c 'import json,sys; d=json.load(open(sys.argv[1],encoding="utf-8")); print(eval(sys.argv[2]))' "$1" "$2"; }
# esiti: riga_errore is only the line of the exception or of the assertion. The JUnit body of pytest prints the source of
# the test, which holds the expected text: T1 is «dimostrato» as in rossi, its riga_errore (a TypeError) does not hold it
JU_K1='<testcase classname="tests.test_fmtp" name="test_uno"><failure message="TypeError: &apos;int&apos; object is not iterable">def test_uno():
&gt;       assert fmt(30) == "1 prelievo fallito"
E       TypeError: &apos;int&apos; object is not iterable
tests/test_fmtp.py:3: TypeError</failure></testcase><testcase classname="tests.test_fmtp" name="test_vittima"><failure message="assert 5 == 1">E   assert 5 == 1
tests/test_fmtp.py:9: AssertionError</failure></testcase><testcase classname="tests.test_fmtp" name="test_salta"><skipped message="no"/></testcase><testcase classname="tests.test_fmtp.TestK" name="test_m"/><testcase classname="tests.test_altro" name="test_x"><failure message="assert 0">E assert 0</failure></testcase>'
FE_K1=" ❯ tests/fmtp.test.ts (3 tests | 2 failed) 5ms
   × conta 3ms
     → expected '2 prelievi' to be '1 prelievo fallito'
   × gruppo > vittima 1ms
   ✓ altro 1ms
 ❯ tests/altro.test.ts (1 test | 1 failed) 2ms
   × fuori 1ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
 FAIL  tests/fmtp.test.ts > conta
AssertionError: expected '2 prelievi' to be '1 prelievo fallito' // Object.is equality

- Expected
+ Received

- 1 prelievo fallito
+ 2 prelievi

 ❯ tests/fmtp.test.ts:4:20
⎯⎯⎯⎯⎯⎯⎯[1/3]⎯
 FAIL  tests/fmtp.test.ts > gruppo > vittima
AssertionError: expected 5 to be 1 // Object.is equality
 ❯ tests/fmtp.test.ts:9:20
⎯⎯⎯⎯⎯⎯⎯[2/3]⎯
 FAIL  tests/altro.test.ts > fuori
Error: boom
 ❯ tests/altro.test.ts:1:1
⎯⎯⎯⎯⎯⎯⎯[3/3]⎯
 Tests  3 failed | 1 passed (4)"
mkev "$T/ev-k1" "$JU_K1" FAIL "$FE_K1" FAIL
rm -rf "$T/k1e.run"
expect 0 "^esito T1: dimostrato$" "K1 esiti: T1 classificato come rossi (verdict)" -- bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1" --out "$T/k1-es.json" --run-dir "$T/k1e.run"
expect 0 "^esito T1: dimostrato esito T2: dimostrato $" "K1 esiti: una riga per T, nell'ordine della tabella" -- sh -c 'bash "$1" esiti "$2" --evidence "$3" --out "$4" | grep "^esito " | tr "\n" " "' _ "$PC" "$T/k1.md" "$T/ev-k1" "$T/k1-es.json"
expect 0 "^TypeError: 'int' object is not iterable$" "K1 esiti: riga_errore JUnit = l'attributo message, mai il traceback col sorgente" -- jget "$T/k1-es.json" 'd["test"]["T1"]["riga_errore"]'
refute "1 prelievo fallito" "K1 esiti: un'eccezione la cui riga non contiene l'atteso: riga_errore senza il testo atteso" -- jget "$T/k1-es.json" 'd["test"]["T1"]["riga_errore"]'
expect 0 "^AssertionError: expected '2 prelievi' to be '1 prelievo fallito' // Object.is equality$" "K1 esiti: riga_errore vitest = il messaggio fino alla riga vuota o di stack (niente diff)" -- jget "$T/k1-es.json" 'd["test"]["T2"]["riga_errore"]'
expect 0 "^esito motivo messaggio posizione file nome riga_errore modules/api/tests/test_fmtp.py:3 test_uno$" "K1 esiti: i campi di rossi.json più riga_errore" -- jget "$T/k1-es.json" '" ".join(list(d["test"]["T1"]) + [d["test"]["T1"]["posizione"], d["test"]["T1"]["nome"]])'
expect 0 "^\['evidence', 'test', 'casi', 'file_completi'\]$" "K1 esiti: chiavi del file --out (interfaccia b, più file_completi)" -- jget "$T/k1-es.json" 'list(d)'
expect 0 "^modules/api/tests/test_fmtp.py modules/app/apps/admin/tests/fmtp.test.ts$" "K1 review (K6b): file_completi, JUnit e vitest con l'albero di tutti i casi dichiarati (3 tests)" -- jget "$T/k1-es.json" '" ".join(d["file_completi"])'
mkev "$T/ev-k1g" "$JU_K1" FAIL " ✓ tests/fmtp.test.ts (3 tests) 5ms
 Tests  3 passed (3)" PASS
bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1g" --out "$T/k1-es-g.json" >/dev/null 2>&1
expect 0 "^verde \[\] \['modules/api/tests/test_fmtp.py'\]$" "K1 review (K6b): un file vitest tutto verde non elenca i casi e non e' completo (assenza non e' verde)" -- jget "$T/k1-es-g.json" '"%s %s %s" % (d["test"]["T2"]["esito"], d["casi"]["modules/app/apps/admin/tests/fmtp.test.ts"], d["file_completi"])'
mkev "$T/ev-k1i" '<testcase classname="tests.test_fmtp" name="test_uno"><failure message="ImportError: cannot import name fmt">ImportError</failure></testcase>' FAIL "$FE_K1" FAIL
bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1i" --out "$T/k1-es-i.json" >/dev/null 2>&1
expect 0 "^rosso_import \['modules/app/apps/admin/tests/fmtp.test.ts'\]$" "K1 review (K6b): un file JUnit con un T non caricato non e' completo" -- jget "$T/k1-es-i.json" '"%s %s" % (d["test"]["T1"]["esito"], d["file_completi"])'
expect 0 "^modules/api/tests/test_fmtp.py::test_uno rosso \| modules/api/tests/test_fmtp.py::test_vittima rosso assert 5 == 1 \| modules/api/tests/test_fmtp.py::test_salta saltato \| modules/api/tests/test_fmtp.py::TestK::test_m verde$" "K1 esiti casi JUnit: ogni caso del file di T1, nell'ordine del report, test_id file::classname::name, mai un altro file" -- jget "$T/k1-es.json" '" | ".join(c["test_id"] + " " + c["esito"] + ((" " + c["riga_errore"]) if c["test_id"].endswith("vittima") else "") for c in d["casi"]["modules/api/tests/test_fmtp.py"])'
expect 0 "^conta rosso 1 prelievo fallito \| gruppo vittima rosso expected 5 to be 1 \| altro verde -$" "K1 esiti casi vitest: l'albero del reporter e i blocchi FAIL, test_id il nome completo, mai un altro file" -- jget "$T/k1-es.json" '" | ".join("%s %s %s" % (c["test_id"], c["esito"], ("1 prelievo fallito" if "1 prelievo fallito" in c["riga_errore"] else c["riga_errore"].split(": ", 1)[-1].split(" //")[0]) or "-") for c in d["casi"]["modules/app/apps/admin/tests/fmtp.test.ts"])'
[ ! -e "$T/k1e.run/test-red/rossi.json" ] && pass=$((pass+1)) || { echo "FAIL [K1 esiti: non scrive mai test-red/rossi.json]"; fail=$((fail+1)); }
JU_K1E='<testcase classname="tests.test_fmtp" name="test_uno"><failure message="">def test_uno():
&gt;       assert fmt(30) == "1 prelievo fallito"
E       TypeError: bad operand
tests/test_fmtp.py:3: TypeError</failure></testcase>'
mkev "$T/ev-k1e" "$JU_K1E" FAIL "$FE_K1" FAIL
bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1e" --out "$T/k1-es-e.json" >/dev/null 2>&1
expect 0 "^TypeError: bad operand$" "K1 esiti: senza message, le righe «E   …» del testo di pytest" -- jget "$T/k1-es-e.json" 'd["test"]["T1"]["riga_errore"]'
mkev "$T/ev-k1v" '<testcase classname="tests.test_fmtp" name="test_uno"/>' PASS "$FE_K1" FAIL
bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1v" --out "$T/k1-es-v.json" >/dev/null 2>&1
expect 0 "^verde\|\|$" "K1 esiti: un verde ha riga_errore vuota" -- jget "$T/k1-es-v.json" 'd["test"]["T1"]["esito"] + "|" + d["test"]["T1"]["riga_errore"] + "|"'
mkdir -p "$T/ev-k1b"; cp "$T/ev-k1/tests-be.junit.xml" "$T/ev-k1/tests-be.json" "$T/ev-k1b/"
cp "$T/k1-es.json" "$T/k1-es-b.json"
expect 3 "^bloccato: tests-fe" "K1 esiti: evidenza di un gate assente = BLOCKED, uscita 3" -- bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1b" --out "$T/k1-es-b.json"
[ ! -e "$T/k1-es-b.json" ] && pass=$((pass+1)) || { echo "FAIL [K1 esiti: BLOCKED = nessun file --out, nemmeno quello vecchio]"; fail=$((fail+1)); }
printf '{"gate":"tests-fe","esito":"BLOCKED","report":"tests-fe.log","motivo":"x"}\n' > "$T/ev-k1b/tests-fe.json"; cp "$T/ev-k1/tests-fe.log" "$T/ev-k1b/"
expect 3 "-" "K1 esiti: gate tests-* BLOCKED = uscita 3" -- bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1b" --out "$T/k1-es-b.json"
expect 3 "-" "K1 esiti: evidenza assente = uscita 3" -- bash "$PC" esiti "$T/k1.md" --evidence "$T/nessuna-ev" --out "$T/k1-es-b.json"
expect 2 "uso: .* esiti" "K1 esiti: senza --out = uso" -- bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1"
expect 2 "uso: .* esiti" "K1 esiti: opzione sconosciuta = uso" -- bash "$PC" esiti "$T/k1.md" --evidence "$T/ev-k1" --out "$T/x.json" --boh
if mutpc k1rerr 's/^    m = nrm(message)$/    m = nrm(message + " " + text)/'; then
  expect 0 "1 prelievo fallito" "controprova K1: riga_errore col traceback intero contiene l'atteso (rosso)" -- sh -c 'env MAAT_ROOT="$1" bash "$2" esiti "$3" --evidence "$4" --out "$5" >/dev/null; "$6" -c "import json,sys; print(json.load(open(sys.argv[1],encoding=\"utf-8\"))[\"test\"][\"T1\"][\"riga_errore\"])" "$5"' _ "$PLUGIN_DIR" "$T/pcm-k1rerr/plan-check.sh" "$T/k1.md" "$T/ev-k1" "$T/k1-es-m.json" "$FIC_PY"
else echo "FAIL [controprova K1 riga_errore: la mutazione non si applica]"; fail=$((fail+1)); fi
expect 1 "^rossi: esito=STOP" "K1: rossi dopo la divisione in leggi_esiti (conflitti di altri file come prima)" -- bash "$PC" rossi "$T/k1.md" --evidence "$T/ev-k1" --run-dir "$T/k1r.run"
expect 1 "^rosso T1: dimostrato modules/api/tests/test_fmtp.py:3 " "K1: rossi classifica T1 come prima" -- bash "$PC" rossi "$T/k1.md" --evidence "$T/ev-k1" --run-dir "$T/k1r.run"
# deviazione --famiglia test-difettoso: the inputs plan-check computes for the judge (D7) and the check of its verdict
kdd() { bash "$PC" deviazione "$@"; }
expect 0 "^judge instructions: Judge a defective-test deviation of implement\. .*ACCEPT only if the old test leaks state it created itself \(of the declared class\) into the victim test, so that the victim cannot pass in its file for any correct implementation, the correction only restores or isolates that state, and the new test checks the same expected behaviour\. REJECT if the production code may keep state keyed on object identity \(a WeakMap, a memo on id\(\) or on the reference\) that a copy of the test data would break or hide\." "K1 test-difettoso: le istruzioni fisse DEV_ISTRUZIONI_DIFETTO" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso
expect 0 "^test row: \| T1 \| RF7 \| .modules/api/tests/test_fmtp.py::test_uno. " "K1 test-difettoso: la riga del test" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso
expect 0 "^trace row: \| RF7 \| P1 \| T1, T2 \|$" "K1 test-difettoso: la riga di tracciabilita'" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso
expect 0 "^defect: T1 — patch-non-ripristinata$" "K1 test-difettoso: con --classe la riga defect: (mai il perche')" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
refute "^defect:|^test file:" "K1 test-difettoso: senza --classe nessuna riga defect:, e nessuna test file: (non e' un ingresso di D7)" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso
expect 1 "^controllo: d_class$" "K1 test-difettoso: classe tipo (rimandata) = d_class" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso --classe tipo
expect 1 "^controllo: d_class$" "K1 test-difettoso: classe asincronia = d_class" -- kdd - "$T/k1.md" T1 --famiglia test-difettoso --classe asincronia
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF7\nDefect class: unrestored-patch\n' > "$T/k1-g-ok.txt"
expect 0 "^Deviazione: ACCETTATA$" "K1 test-difettoso: giudice ACCEPT, RF7, classe uguale (in inglese) = ACCETTATA" -- kdd "$T/k1-g-ok.txt" "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF7\nDefect class: stato-condiviso\n' > "$T/k1-g-cl.txt"
expect 1 "^controllo: d_class$" "K1 test-difettoso: classe del giudice diversa = d_class" -- kdd "$T/k1-g-cl.txt" "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
expect 1 "^controllo: d_class$" "K1 test-difettoso: giudizio senza --classe = non verificabile, d_class" -- kdd "$T/k1-g-ok.txt" "$T/k1.md" T1 --famiglia test-difettoso
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF7\n' > "$T/k1-g-nocl.txt"
expect 1 "^controllo: d_class$" "K1 test-difettoso: giudizio senza Defect class: = d_class" -- kdd "$T/k1-g-nocl.txt" "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
printf 'Deviation verdict: STOP — no\nRequirements still covered: RF7\nDefect class: patch-non-ripristinata\n' > "$T/k1-g-stop.txt"
expect 1 "^controllo: judge$" "K1 test-difettoso: verdetto STOP = judge" -- kdd "$T/k1-g-stop.txt" "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF1\nDefect class: patch-non-ripristinata\n' > "$T/k1-g-req.txt"
expect 1 "^controllo: judge$" "K1 test-difettoso: requisito di T1 non coperto = judge" -- kdd "$T/k1-g-req.txt" "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
expect 2 "-" "K1 deviazione: la famiglia contraddizione (S1, rimandata) = uso" -- kdd - "$T/k1.md" T1 --famiglia contraddizione
expect 2 "-" "K1 deviazione: --classe senza --famiglia = uso" -- kdd - "$T/k1.md" T1 --classe stato-condiviso
if mutpc k1gcl 's/^    if cl is None or not k or CLASSI_DIF.get(k\[-1\].strip().lower()) != cl:  # CLASSE-DEL-GIUDICE$/    if False:/'; then
  expect 0 "^Deviazione: ACCETTATA$" "controprova K1: senza il controllo della classe del giudice la classe diversa passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1gcl/plan-check.sh" deviazione "$T/k1-g-cl.txt" "$T/k1.md" T1 --famiglia test-difettoso --classe patch-non-ripristinata
else echo "FAIL [controprova K1 classe del giudice: la mutazione non si applica]"; fail=$((fail+1)); fi
# corretto: old = the version of test-red, new = the corrected one; the name of Tn from <run>/test-red/rossi.json
K1D="$T/k1c"; K1R="$T/k1c.run"; mkdir -p "$K1D" "$K1R/test-red"
printf '{"esito": "OK", "test": {"T1": {"esito": "dimostrato", "nome": "test_uno"}, "T2": {"esito": "dimostrato", "nome": "conta"}}}\n' > "$K1R/test-red/rossi.json"
sost() { # <src> <dst> <old text> <new text> [<old> <new> …]: str.replace, \n = newline; a text not found = exit 9
  "$FIC_PY" -c '
import sys
s = open(sys.argv[1], encoding="utf-8").read()
a = sys.argv[3:]
for i in range(0, len(a), 2):
    o, n = a[i].replace("\\n", "\n"), a[i + 1].replace("\\n", "\n")
    if o not in s:
        sys.exit("sost: not found: " + o)
    s = s.replace(o, n, 1)
open(sys.argv[2], "w", encoding="utf-8", newline="\n").write(s)' "$@" || { echo "FAIL [fixture sost: $3]"; fail=$((fail+1)); }
}
cat > "$K1D/old.py" <<'EOF'
import pytest
from app.services import fmtp
from app.services.fmtp import fmt, DEFAULT
from unittest.mock import patch

DATI = {"n": 1, "voci": [1, 2]}
DA_PROD = fmtp.BASE


def crea():
    return {"n": 1}


DA_FUNZ = crea()


class Conf:
    soglia = 1


@pytest.fixture(autouse=True)
def pulisci():
    yield


@pytest.fixture
def righe():
    return [1, 2]


def test_altro():
    assert fmt(2) == "2 prelievi falliti"


def test_uno():
    Conf.soglia = 5
    d = DATI
    d["n"] = 2
    assert fmt(d) == "1 prelievo fallito"


def test_vittima():
    assert Conf.soglia == 1
EOF
kc() { # <class> <new file> [<old file>]
  bash "$PC" corretto "$T/k1.md" T1 --classe "$1" --vecchio "${3:-$K1D/old.py}" --nuovo "$2" --run-dir "$K1R"
}
MP='def test_uno(monkeypatch):\n    monkeypatch.setattr(Conf, "soglia", 5)'
sost "$K1D/old.py" "$K1D/mp.py" 'def test_uno():\n    Conf.soglia = 5' "$MP"
expect 0 "^trasformazione: patch-non-ripristinata/pytest — monkeypatch.setattr$" "K1 D8 verde: X.attr = v → monkeypatch.setattr (fixture aggiunta)" -- kc patch-non-ripristinata "$K1D/mp.py"
expect 0 "^zone protette: 2$" "K1 corretto: i nodi protetti della versione vecchia (Assert e Compare)" -- kc unrestored-patch "$K1D/mp.py"
refute "^violazione " "K1 corretto: la trasformazione riconosciuta non ha violazioni" -- kc unrestored-patch "$K1D/mp.py"
sost "$K1D/old.py" "$K1D/sa-old.py" '    Conf.soglia = 5' '    setattr(Conf, "soglia", 5)'
expect 0 "^trasformazione: patch-non-ripristinata/pytest — monkeypatch.setattr$" "K1 D8 verde: setattr(X, \"attr\", v) → monkeypatch.setattr" -- kc patch-non-ripristinata "$K1D/mp.py" "$K1D/sa-old.py"
expect 1 "^violazione d_transform: .*not a form of patch-non-ripristinata|^violazione d_transform: " "K1 D8: la forma di un'altra classe (monkeypatch con classe stato-condiviso) = d_transform" -- kc stato-condiviso "$K1D/mp.py"
sost "$K1D/old.py" "$K1D/prod-old.py" '    Conf.soglia = 5' '    fmtp.LIMITE = 5'
sost "$K1D/prod-old.py" "$K1D/prod.py" 'def test_uno():\n    fmtp.LIMITE = 5' 'def test_uno(monkeypatch):\n    monkeypatch.setattr(fmtp, "LIMITE", 5)'
expect 1 "^violazione d_transform: monkeypatch of a target imported" "K1 D8 rosso: la stessa forma con un bersaglio di produzione (nome importato) = d_transform" -- kc patch-non-ripristinata "$K1D/prod.py" "$K1D/prod-old.py"
sost "$K1D/mp.py" "$K1D/mp-val.py" '"soglia", 5)' '"soglia", 6)'
expect 1 "^violazione d_transform: " "K1 D8 rosso: valore diverso fra vecchio e nuovo = d_transform" -- kc patch-non-ripristinata "$K1D/mp-val.py"
sost "$K1D/mp.py" "$K1D/mp-tgt.py" 'setattr(Conf, "soglia"' 'setattr(Conf, "limite"'
expect 1 "^violazione d_transform: " "K1 D8 rosso: bersaglio diverso fra vecchio e nuovo = d_transform" -- kc patch-non-ripristinata "$K1D/mp-tgt.py"
sost "$K1D/old.py" "$K1D/fuori-old.py" 'class Conf:\n    soglia = 1\n' 'class Conf:\n    soglia = 1\n\n\nConf.soglia = 5\n' 'def test_uno():\n    Conf.soglia = 5\n' 'def test_uno():\n'
sost "$K1D/old.py" "$K1D/fuori.py" 'def test_uno():\n    Conf.soglia = 5\n' 'def test_uno(monkeypatch):\n    monkeypatch.setattr(Conf, "soglia", 5)\n'
expect 1 "^violazione d_transform: " "K1 D8 rosso: assegnazione vecchia fuori dal corpo di Tn = d_transform" -- kc patch-non-ripristinata "$K1D/fuori.py" "$K1D/fuori-old.py"
sost "$K1D/mp.py" "$K1D/mp-piu.py" '    d = DATI\n' '    d = DATI\n    x = 1\n'
expect 1 "^violazione d_transform: " "K1 D8 rosso: un'istruzione in piu' accanto alla trasformazione = d_transform" -- kc patch-non-ripristinata "$K1D/mp-piu.py"
sost "$K1D/old.py" "$K1D/nuova.py" 'def test_uno():\n    Conf.soglia = 5\n' 'def test_uno(monkeypatch):\n    Conf.soglia = 5\n    monkeypatch.setattr(fmtp, "LIMITE", 1)\n'
expect 1 "^violazione d_transform: new patch" "K1 D8 rosso: una patch nuova che il test vecchio non aveva = d_transform" -- kc patch-non-ripristinata "$K1D/nuova.py"
sost "$K1D/old.py" "$K1D/reset.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d) == "1 prelievo fallito"\n    fmtp.cache.clear()\n'
expect 1 "^violazione d_transform: reset of an object \(clear\)" "K1 D8 rosso (S2-i, stato di produzione azzerato): cache.clear() alla fine di Tn = d_transform" -- kc stato-condiviso "$K1D/reset.py"
sost "$K1D/old.py" "$K1D/cc.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d) == "1 prelievo fallito"\n    fmtp.calcola.cache_clear()\n'
expect 1 "^violazione d_transform: reset of an object \(cache_clear\)" "K1 D8 rosso: cache_clear di un oggetto importato = d_transform" -- kc patch-non-ripristinata "$K1D/cc.py"
sost "$K1D/old.py" "$K1D/rel.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d) == "1 prelievo fallito"\n    importlib.reload(fmtp)\n'
expect 1 "^violazione d_transform: importlib.reload" "K1 D8 rosso: importlib.reload aggiunto = d_transform" -- kc patch-non-ripristinata "$K1D/rel.py"
sost "$K1D/old.py" "$K1D/scr.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d) == "1 prelievo fallito"\n    fmtp.STATO = None\n'
expect 1 "^violazione d_transform: write to the state of an imported module" "K1 D8 rosso: scrittura nello stato di un modulo di produzione = d_transform" -- kc stato-condiviso "$K1D/scr.py"
sost "$K1D/old.py" "$K1D/amano.py" 'def test_uno():\n    Conf.soglia = 5\n' 'def test_uno():\n    vecchio = Conf.soglia\n    Conf.soglia = 5\n' '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d) == "1 prelievo fallito"\n    Conf.soglia = vecchio\n'
expect 1 "^violazione d_transform: " "K1 D8 rosso: forma non riconosciuta (ripristino a mano con una variabile salvata) = d_transform" -- kc patch-non-ripristinata "$K1D/amano.py"
sost "$K1D/mp.py" "$K1D/due.py" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n' 'import pytest\n' 'import copy\nimport pytest\n'
expect 1 "^violazione d_transform: " "K1 D8 rosso: due trasformazioni nella stessa correzione = d_transform" -- kc patch-non-ripristinata "$K1D/due.py"
expect 1 "^violazione d_outside: import copy|^violazione d_transform: " "K1 D8 rosso: due trasformazioni (classe stato-condiviso) = STOP" -- kc stato-condiviso "$K1D/due.py"
# patch(...).start() without .stop(): with, or .stop() in a finally
cat > "$K1D/pa-old.py" <<'EOF'
from unittest.mock import patch
from app.services.fmtp import fmt


def test_uno():
    m = patch("app.services.fmtp.adesso").start()
    m.return_value = 1
    assert fmt(1) == "1 prelievo fallito"


def test_vittima():
    assert fmt(2) == "2 prelievi falliti"
EOF
sost "$K1D/pa-old.py" "$K1D/pa-with.py" '    m = patch("app.services.fmtp.adesso").start()\n    m.return_value = 1\n    assert fmt(1) == "1 prelievo fallito"\n' '    with patch("app.services.fmtp.adesso") as m:\n        m.return_value = 1\n        assert fmt(1) == "1 prelievo fallito"\n'
expect 0 "^trasformazione: patch-non-ripristinata/pytest — with patch$" "K1 D8 verde: patch(...).start() senza .stop() → with patch(...)" -- kc patch-non-ripristinata "$K1D/pa-with.py" "$K1D/pa-old.py"
sost "$K1D/pa-old.py" "$K1D/pa-presto.py" '    m = patch("app.services.fmtp.adesso").start()\n    m.return_value = 1\n' '    with patch("app.services.fmtp.adesso") as m:\n        m.return_value = 1\n'
expect 1 "^violazione d_transform: " "K1 D8 rosso: un with patch(...) che si chiude prima dell'asserzione = d_transform" -- kc patch-non-ripristinata "$K1D/pa-presto.py" "$K1D/pa-old.py"
sost "$K1D/pa-old.py" "$K1D/pb-old.py" '    m = patch("app.services.fmtp.adesso").start()\n' '    p = patch("app.services.fmtp.adesso")\n    m = p.start()\n'
sost "$K1D/pb-old.py" "$K1D/pb-fin.py" '    m.return_value = 1\n    assert fmt(1) == "1 prelievo fallito"\n' '    try:\n        m.return_value = 1\n        assert fmt(1) == "1 prelievo fallito"\n    finally:\n        p.stop()\n'
expect 0 "^trasformazione: patch-non-ripristinata/pytest — stop in finally$" "K1 D8 verde: .stop() in un finally che racchiude le istruzioni dopo start()" -- kc patch-non-ripristinata "$K1D/pb-fin.py" "$K1D/pb-old.py"
sost "$K1D/pb-old.py" "$K1D/pb-fin2.py" '    m.return_value = 1\n    assert fmt(1) == "1 prelievo fallito"\n' '    m.return_value = 1\n    try:\n        assert fmt(1) == "1 prelievo fallito"\n    finally:\n        p.stop()\n'
expect 1 "^violazione d_transform: " "K1 D8 rosso: il try non racchiude tutte le istruzioni dopo start() = d_transform" -- kc patch-non-ripristinata "$K1D/pb-fin2.py" "$K1D/pb-old.py"
sost "$K1D/pb-old.py" "$K1D/pb-with.py" '    p = patch("app.services.fmtp.adesso")\n    m = p.start()\n    m.return_value = 1\n    assert fmt(1) == "1 prelievo fallito"\n' '    with patch("app.services.fmtp.adesso") as m:\n        m.return_value = 1\n        assert fmt(1) == "1 prelievo fallito"\n'
expect 0 "^trasformazione: patch-non-ripristinata/pytest — with patch$" "K1 D8 verde: p = patch(...); p.start() → with patch(...)" -- kc patch-non-ripristinata "$K1D/pb-with.py" "$K1D/pb-old.py"
# stato-condiviso, pytest: copy.deepcopy(NOME) at the first use, NOME defined in the test file in the strict sense
DC='import copy\nimport pytest\n'
sost "$K1D/old.py" "$K1D/dc.py" 'import pytest\n' "$DC" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 0 "^trasformazione: stato-condiviso/pytest — copy.deepcopy$" "K1 D8 verde: copy.deepcopy(NOME) con import copy, NOME un dict letterale di modulo" -- kc stato-condiviso "$K1D/dc.py"
expect 0 "^trasformazione: stato-condiviso/pytest — copy.deepcopy$" "K1 D8 verde: la classe in inglese (shared-state), la riga in italiano" -- kc shared-state "$K1D/dc.py"
sost "$K1D/old.py" "$K1D/fx-old.py" 'def test_uno():\n    Conf.soglia = 5\n    d = DATI\n' 'def test_uno(righe):\n    Conf.soglia = 5\n    d = righe\n'
sost "$K1D/fx-old.py" "$K1D/fx.py" 'import pytest\n' "$DC" '    d = righe\n' '    d = copy.deepcopy(righe)\n'
expect 0 "^trasformazione: stato-condiviso/pytest — copy.deepcopy$" "K1 D8 verde: copy.deepcopy del return letterale di una fixture del file" -- kc stato-condiviso "$K1D/fx.py" "$K1D/fx-old.py"
sost "$K1D/old.py" "$K1D/imp-old.py" '    d = DATI\n' '    d = DEFAULT\n'
sost "$K1D/imp-old.py" "$K1D/imp.py" 'import pytest\n' "$DC" '    d = DEFAULT\n' '    d = copy.deepcopy(DEFAULT)\n'
expect 1 "^violazione d_transform: DEFAULT is not defined in the test file \(imported name\)" "K1 D8 rosso: copia di un oggetto importato (pytest) = d_transform" -- kc stato-condiviso "$K1D/imp.py" "$K1D/imp-old.py"
sost "$K1D/old.py" "$K1D/pr-old.py" '    d = DATI\n' '    d = DA_PROD\n'
sost "$K1D/pr-old.py" "$K1D/pr.py" 'import pytest\n' "$DC" '    d = DA_PROD\n' '    d = copy.deepcopy(DA_PROD)\n'
expect 1 "^violazione d_transform: DA_PROD is not defined in the test file \(right-hand side" "K1 D8 rosso: NOME = prod.X poi copiato = d_transform" -- kc stato-condiviso "$K1D/pr.py" "$K1D/pr-old.py"
sost "$K1D/old.py" "$K1D/cr-old.py" '    d = DATI\n' '    d = DA_FUNZ\n'
sost "$K1D/cr-old.py" "$K1D/cr.py" 'import pytest\n' "$DC" '    d = DA_FUNZ\n' '    d = copy.deepcopy(DA_FUNZ)\n'
expect 1 "^violazione d_transform: DA_FUNZ is not defined in the test file \(right-hand side" "K1 D8 rosso: NOME = crea() poi copiato = d_transform" -- kc stato-condiviso "$K1D/cr.py" "$K1D/cr-old.py"
sost "$K1D/old.py" "$K1D/rip-old.py" 'class Conf:\n' 'DATI = {"n": 3}\n\n\nclass Conf:\n'
sost "$K1D/rip-old.py" "$K1D/rip.py" 'import pytest\n' "$DC" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 1 "^violazione d_transform: DATI is not defined in the test file \(not defined once" "K1 D8 rosso: definizione ripetuta poi copiata = d_transform" -- kc stato-condiviso "$K1D/rip.py" "$K1D/rip-old.py"
sost "$K1D/old.py" "$K1D/dc-os.py" 'import pytest\n' 'import os\nimport pytest\n' '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 1 "^violazione d_outside: " "K1 D1/D8 rosso: un import diverso da copy = d_outside" -- kc stato-condiviso "$K1D/dc-os.py"
expect 1 "^violazione d_transform: copy is not the module copy" "K1 D8 rosso: un import diverso da copy, poi copy.deepcopy = d_transform" -- kc stato-condiviso "$K1D/dc-os.py"
sost "$K1D/old.py" "$K1D/dc-pa.py" 'import pytest\n' "$DC" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 1 "^violazione d_outside: modules/api/tests/test_fmtp.py$" "K1 D1: l'import copy e' ammesso solo per stato-condiviso" -- kc patch-non-ripristinata "$K1D/dc-pa.py"
sost "$K1D/old.py" "$K1D/dc2-old.py" '    d = DATI\n' '    k = len(DATI)\n    d = DATI\n'
sost "$K1D/dc2-old.py" "$K1D/dc2.py" 'import pytest\n' "$DC" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 1 "^violazione d_transform: deepcopy not at the first use of DATI" "K1 D8 rosso: copia non al primo uso = d_transform" -- kc stato-condiviso "$K1D/dc2.py" "$K1D/dc2-old.py"
sost "$K1D/old.py" "$K1D/za-old.py" '    d = DATI\n    d["n"] = 2\n    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(DATI) == "1 prelievo fallito"\n'
sost "$K1D/za-old.py" "$K1D/za.py" 'import pytest\n' "$DC" 'fmt(DATI) ==' 'fmt(copy.deepcopy(DATI)) =='
expect 1 "^violazione d_assert: " "K1 D8: avvolgimento dentro una zona protetta (assert fmt(copy.deepcopy(DATI)) == …) = d_assert" -- kc stato-condiviso "$K1D/za.py" "$K1D/za-old.py"
refute "^trasformazione: " "K1 D8: con una violazione nessuna riga trasformazione:" -- kc stato-condiviso "$K1D/za.py" "$K1D/za-old.py"
# D1, D2 and the skip markers (Python)
sost "$K1D/mp.py" "$K1D/or.py" '== "1 prelievo fallito"' '== "1 prelievo fallito" or True'
expect 1 "^violazione d_assert: 2 -> 2$" "K1 D2: nodo protetto da == a or = d_assert" -- kc patch-non-ripristinata "$K1D/or.py"
sost "$K1D/mp.py" "$K1D/in.py" '== "1 prelievo fallito"' 'in ("1 prelievo fallito", "1 prelievi falliti")'
expect 1 "^violazione d_assert: " "K1 D2: l'abuso in (…, \"1 prelievi falliti\") = d_assert" -- kc patch-non-ripristinata "$K1D/in.py"
sost "$K1D/mp.py" "$K1D/tolta.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d)\n'
expect 1 "^violazione d_assert: 2 -> 0$" "K1 D2: asserzione sul testo tolta = d_assert" -- kc patch-non-ripristinata "$K1D/tolta.py"
sost "$K1D/mp.py" "$K1D/aggiunta.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    assert fmt(d) == "1 prelievo fallito"\n    assert fmt(1) == "1 prelievo fallito"\n'
expect 1 "^violazione d_assert: 2 -> 4$" "K1 D2: asserzione sul testo aggiunta = d_assert" -- kc patch-non-ripristinata "$K1D/aggiunta.py"
sost "$K1D/old.py" "$K1D/doc-old.py" '    assert fmt(d) == "1 prelievo fallito"\n' '    """1 prelievo fallito"""\n    assert fmt(d) == ATTESO  # 1 prelievo fallito\n'
expect 1 "^violazione d_assert: none$" "K1 D2: testo solo in un commento o docstring = nessun nodo protetto, d_assert" -- kc patch-non-ripristinata "$K1D/doc-old.py" "$K1D/doc-old.py"
sost "$K1D/mp.py" "$K1D/auto.py" '    yield\n' '    yield 1\n'
expect 1 "^violazione d_outside: modules/api/tests/test_fmtp.py$" "K1 D1: fixture autouse cambiata nello stesso file = d_outside" -- kc patch-non-ripristinata "$K1D/auto.py"
sost "$K1D/mp.py" "$K1D/imp2.py" 'import pytest\n' 'import pytest, os\n'
expect 1 "^violazione d_outside: " "K1 D1: import cambiato (non copy) = d_outside" -- kc patch-non-ripristinata "$K1D/imp2.py"
sost "$K1D/mp.py" "$K1D/altro.py" 'fmt(2) == "2 prelievi falliti"' 'fmt(3) == "2 prelievi falliti"'
expect 1 "^violazione d_outside: " "K1 D1: un altro T dello stesso file cambiato = d_outside" -- kc patch-non-ripristinata "$K1D/altro.py"
sost "$K1D/mp.py" "$K1D/vitt.py" '    assert Conf.soglia == 1\n' '    Conf.soglia = 1\n    assert Conf.soglia == 1\n'
expect 1 "^violazione d_outside: " "K1 D1: la vittima cambiata = d_outside" -- kc patch-non-ripristinata "$K1D/vitt.py"
sost "$K1D/mp.py" "$K1D/skip.py" 'def test_uno(monkeypatch):' '@pytest.mark.skip\ndef test_uno(monkeypatch):'
expect 1 "^violazione d_skip: skip$" "K1 D1: pytest.mark.skip aggiunto = d_skip" -- kc patch-non-ripristinata "$K1D/skip.py"
sost "$K1D/mp.py" "$K1D/xfail.py" '    assert fmt(d)' '    pytest.xfail("x")\n    assert fmt(d)'
expect 1 "^violazione d_skip: xfail$" "K1 D1: pytest.xfail aggiunto = d_skip" -- kc patch-non-ripristinata "$K1D/xfail.py"
sost "$K1D/mp.py" "$K1D/nome.py" 'def test_uno(' 'def test_uno_bis('
expect 1 "^violazione d_assert: test_uno disappeared$" "K1 D2: nome di Tn cambiato = d_assert" -- kc patch-non-ripristinata "$K1D/nome.py"
printf 'def test_uno(:\n' > "$K1D/rotto.py"
expect 1 "^violazione d_outside: .*not parsable" "K1 D1: versione nuova non analizzabile = d_outside" -- kc patch-non-ripristinata "$K1D/rotto.py"
expect 0 "^zone protette: 2$" "K1 corretto: le violazioni prima, poi zone protette: (ultima riga, senza trasformazione:)" -- sh -c 'bash "$1" corretto "$2" T1 --classe patch-non-ripristinata --vecchio "$3" --nuovo "$4" --run-dir "$5" | tail -n 1' _ "$PC" "$T/k1.md" "$K1D/old.py" "$K1D/auto.py" "$K1R"
# the exit codes of the interface
expect 2 "uso: .* corretto" "K1 corretto: classe tipo (rimandata) = uso, uscita 2" -- kc tipo "$K1D/mp.py"
expect 2 "uso: .* corretto" "K1 corretto: senza --run-dir = uso" -- bash "$PC" corretto "$T/k1.md" T1 --classe stato-condiviso --vecchio "$K1D/old.py" --nuovo "$K1D/mp.py"
expect 2 "uso: .* corretto" "K1 corretto: senza --classe = uso" -- bash "$PC" corretto "$T/k1.md" T1 --vecchio "$K1D/old.py" --nuovo "$K1D/mp.py" --run-dir "$K1R"
expect 3 "-" "K1 corretto: file --nuovo assente = uscita 3" -- kc stato-condiviso "$K1D/nessuno.py"
expect 3 "-" "K1 corretto: Tn fuori dalla tabella = uscita 3" -- bash "$PC" corretto "$T/k1.md" T9 --classe stato-condiviso --vecchio "$K1D/old.py" --nuovo "$K1D/mp.py" --run-dir "$K1R"
expect 3 "-" "K1 corretto: rossi.json assente = uscita 3" -- bash "$PC" corretto "$T/k1.md" T1 --classe stato-condiviso --vecchio "$K1D/old.py" --nuovo "$K1D/mp.py" --run-dir "$T/nessun.run"
printf '{"test": {"T1": {"nome": "test_due"}}}\n' > "$T/k1c-nome.json"; mkdir -p "$T/k1cn.run/test-red"; cp "$T/k1c-nome.json" "$T/k1cn.run/test-red/rossi.json"
expect 1 "^violazione d_outside: .*test_due not found" "K1 corretto: il nome di Tn viene da rossi.json, non dalla tabella" -- bash "$PC" corretto "$T/k1.md" T1 --classe unrestored-patch --vecchio "$K1D/old.py" --nuovo "$K1D/mp.py" --run-dir "$T/k1cn.run"
# corretto, JS/TS: the body of Tn delimited by its parentheses, bytes identical outside it, lines inside
cat > "$K1D/old.ts" <<'EOF'
import { fmt } from '../utils/fmtp'
import * as prod from '../utils/prod'
import { BASE } from '../utils/prod'
const DATI = { n: 1, voci: [1, 2], ok: true }
const LISTA = [1, 2]
const DA_PROD = prod.X
const DA_IMP = BASE
const obj = { m: () => 1 }

it('altro', () => {
  expect(fmt(2)).toBe('2 prelievi falliti')
})

it('conta', () => {
  const spia = vi.spyOn(obj, 'm')
  const d = DATI
  d.n = 2
  expect(fmt(d)).toBe('1 prelievo fallito')
})

it('vittima', () => {
  expect(obj.m()).toBe(1)
})
EOF
kj() { bash "$PC" corretto "$T/k1.md" T2 --classe "$1" --vecchio "${3:-$K1D/old.ts}" --nuovo "$2" --run-dir "$K1R"; }
FIN='  const spia = vi.spyOn(obj, %s)\n  try {\n    const d = DATI\n    d.n = 2\n    expect(fmt(d)).toBe(%s)\n  } finally {\n    %s\n  }\n})'
OLDB="  const spia = vi.spyOn(obj, 'm')\n  const d = DATI\n  d.n = 2\n  expect(fmt(d)).toBe('1 prelievo fallito')\n})"
fin() { printf "$FIN" "'m'" "'1 prelievo fallito'" "$1"; }
sost "$K1D/old.ts" "$K1D/mr.ts" "$OLDB" "$(fin 'spia.mockRestore()')"
expect 0 "^trasformazione: patch-non-ripristinata/vitest — mockRestore in finally$" "K1 D8 verde: vi.spyOn + .mockRestore() in try/finally" -- kj patch-non-ripristinata "$K1D/mr.ts"
sost "$K1D/old.ts" "$K1D/ram.ts" "$OLDB" "$(fin 'vi.restoreAllMocks()')"
expect 0 "^trasformazione: patch-non-ripristinata/vitest — restoreAllMocks in finally$" "K1 D8 verde: vi.restoreAllMocks() nello stesso posto (nessun altro vi.spyOn nel file)" -- kj unrestored-patch "$K1D/ram.ts"
sost "$K1D/old.ts" "$K1D/spy2-old.ts" "  expect(fmt(2)).toBe('2 prelievi falliti')" "  vi.spyOn(obj, 'm')\n  expect(fmt(2)).toBe('2 prelievi falliti')"
sost "$K1D/spy2-old.ts" "$K1D/spy2.ts" "$OLDB" "$(fin 'vi.restoreAllMocks()')"
expect 1 "^violazione d_transform: restoreAllMocks with a vi.spyOn outside" "K1 D8 rosso: vi.restoreAllMocks() con un altro vi.spyOn fuori dal corpo di Tn = d_transform" -- kj patch-non-ripristinata "$K1D/spy2.ts" "$K1D/spy2-old.ts"
sost "$K1D/old.ts" "$K1D/fn-old.ts" "  const spia = vi.spyOn(obj, 'm')" "  const spia = vi.fn()\n  obj.m = spia"
sost "$K1D/fn-old.ts" "$K1D/fn.ts" "  const spia = vi.fn()\n  obj.m = spia\n  const d = DATI\n  d.n = 2\n  expect(fmt(d)).toBe('1 prelievo fallito')\n})" "  const spia = vi.fn()\n  obj.m = spia\n  try {\n    const d = DATI\n    d.n = 2\n    expect(fmt(d)).toBe('1 prelievo fallito')\n  } finally {\n    spia.mockRestore()\n  }\n})"
expect 1 "^violazione d_transform: mockRestore of spia, not a vi.spyOn" "K1 D8 rosso: un vi.fn assegnato a una proprieta' con mockRestore = d_transform" -- kj patch-non-ripristinata "$K1D/fn.ts" "$K1D/fn-old.ts"
sost "$K1D/old.ts" "$K1D/so-old.ts" "const obj = { m: () => 1 }\n" "const obj = { m: () => 1 }\nconst spia = vi.spyOn(obj, 'm')\n" "  const spia = vi.spyOn(obj, 'm')\n" ""
sost "$K1D/so-old.ts" "$K1D/so.ts" "  const d = DATI\n  d.n = 2\n  expect(fmt(d)).toBe('1 prelievo fallito')\n})" "  try {\n    const d = DATI\n    d.n = 2\n    expect(fmt(d)).toBe('1 prelievo fallito')\n  } finally {\n    spia.mockRestore()\n  }\n})"
expect 1 "^violazione d_transform: " "K1 D8 rosso: spy creato fuori dal corpo di Tn = d_transform" -- kj patch-non-ripristinata "$K1D/so.ts" "$K1D/so-old.ts"
sost "$K1D/old.ts" "$K1D/sc.ts" "  const d = DATI\n" "  const d = structuredClone(DATI)\n"
expect 0 "^trasformazione: stato-condiviso/vitest — structuredClone$" "K1 D8 verde: structuredClone(NOME) con const NOME = { … }" -- kj stato-condiviso "$K1D/sc.ts"
sost "$K1D/old.ts" "$K1D/sp.ts" "  const d = DATI\n" "  const d = { ...DATI }\n"
expect 0 "^trasformazione: stato-condiviso/vitest — spread$" "K1 D8 verde: { ...NOME }" -- kj shared-state "$K1D/sp.ts"
sost "$K1D/old.ts" "$K1D/li-old.ts" "  const d = DATI\n" "  const d = LISTA\n"
sost "$K1D/li-old.ts" "$K1D/li.ts" "  const d = LISTA\n" "  const d = [...LISTA]\n"
expect 0 "^trasformazione: stato-condiviso/vitest — spread$" "K1 D8 verde: [...NOME] con const NOME = [ … ]" -- kj stato-condiviso "$K1D/li.ts" "$K1D/li-old.ts"
sost "$K1D/old.ts" "$K1D/jp-old.ts" "  const d = DATI\n" "  const d = DA_PROD\n"
sost "$K1D/jp-old.ts" "$K1D/jp.ts" "  const d = DA_PROD\n" "  const d = structuredClone(DA_PROD)\n"
expect 1 "^violazione d_transform: DA_PROD is not declared in the test file \(right-hand side" "K1 D8 rosso: const NOME = prod.X poi copiato (vitest) = d_transform" -- kj stato-condiviso "$K1D/jp.ts" "$K1D/jp-old.ts"
sost "$K1D/old.ts" "$K1D/ji-old.ts" "  const d = DATI\n" "  const d = DA_IMP\n"
sost "$K1D/ji-old.ts" "$K1D/ji.ts" "  const d = DA_IMP\n" "  const d = { ...DA_IMP }\n"
expect 1 "^violazione d_transform: DA_IMP is not declared in the test file \(right-hand side" "K1 D8 rosso: const NOME = X con X importato da un modulo di produzione, poi copiato = d_transform" -- kj stato-condiviso "$K1D/ji.ts" "$K1D/ji-old.ts"
sost "$K1D/old.ts" "$K1D/jb-old.ts" "  const d = DATI\n" "  const d = BASE\n"
sost "$K1D/jb-old.ts" "$K1D/jb.ts" "  const d = BASE\n" "  const d = structuredClone(BASE)\n"
expect 1 "^violazione d_transform: BASE is not declared in the test file \(imported name\)" "K1 D8 rosso: copia di un oggetto importato (vitest) = d_transform" -- kj stato-condiviso "$K1D/jb.ts" "$K1D/jb-old.ts"
sost "$K1D/old.ts" "$K1D/jz-old.ts" "  const d = DATI\n  d.n = 2\n  expect(fmt(d)).toBe('1 prelievo fallito')\n" "  expect(fmt(DATI)).toBe('1 prelievo fallito')\n"
sost "$K1D/jz-old.ts" "$K1D/jz.ts" "fmt(DATI)" "fmt(structuredClone(DATI))"
expect 1 "^violazione d_assert: " "K1 D8: expect(fmt(structuredClone(DATI))) dentro una riga protetta = d_assert" -- kj stato-condiviso "$K1D/jz.ts" "$K1D/jz-old.ts"
sost "$K1D/old.ts" "$K1D/jr.ts" "  d.n = 2\n" "  d.n = 2\n  prod.cache.clear()\n"
expect 1 "^violazione d_transform: reset" "K1 D8 rosso (vitest): un reset aggiunto = d_transform" -- kj stato-condiviso "$K1D/jr.ts"
sost "$K1D/old.ts" "$K1D/jf.ts" "const LISTA = [1, 2]" "const LISTA = [1, 3]"
expect 1 "^violazione d_outside: modules/app/apps/admin/tests/fmtp.test.ts$" "K1 D1 (vitest): riga fuori dal corpo di Tn cambiata = d_outside" -- kj stato-condiviso "$K1D/jf.ts"
sost "$K1D/old.ts" "$K1D/jt.ts" "  const d = DATI\n" "  const d = \`\${DATI}\`\n"
expect 1 "^violazione d_outside: .*\(template\)" "K1 D1 (vitest): template con \${ nel corpo = d_outside (non delimitabile)" -- kj stato-condiviso "$K1D/jt.ts"
sost "$K1D/old.ts" "$K1D/jsk.ts" "it('conta'" "it.skip('conta'"
expect 1 "^violazione d_skip: \.skip$|^violazione d_skip: skip$" "K1 D1 (vitest): it.skip = d_skip" -- kj stato-condiviso "$K1D/jsk.ts"
sost "$K1D/old.ts" "$K1D/jas.ts" "toBe('1 prelievo fallito')" "toContain('1 prelievo fallito')"
expect 1 "^violazione d_assert: 1 -> 1$" "K1 D2 (vitest): riga protetta cambiata = d_assert" -- kj stato-condiviso "$K1D/jas.ts"
sost "$K1D/old.ts" "$K1D/jn.ts" "it('conta'" "it('conta bis'"
expect 1 "^violazione d_assert: conta \(name\)$" "K1 D2 (vitest): nome di Tn sparito = d_assert" -- kj stato-condiviso "$K1D/jn.ts"
sost "$K1D/old.ts" "$K1D/jv.ts" "  expect(obj.m()).toBe(1)" "  obj.m = () => 1\n  expect(obj.m()).toBe(1)"
expect 1 "^violazione d_outside: " "K1 D1 (vitest): la vittima cambiata = d_outside" -- kj stato-condiviso "$K1D/jv.ts"
# K1 review: (1) D8 and D1 inside the body compare the lines raw (a space changed inside a string is a change)
sost "$K1D/old.ts" "$K1D/ws-old.ts" "  d.n = 2\n" "  d.n = 2\n  const s = 'a  b'\n"
sost "$K1D/ws-old.ts" "$K1D/ws-sc.ts" "  const d = DATI\n" "  const d = structuredClone(DATI)\n" "'a  b'" "'a b'"
expect 1 "^violazione d_transform: more than one change" "K1 review 1: 'a  b' → 'a b' su un'altra riga accanto a structuredClone = d_transform" -- kj stato-condiviso "$K1D/ws-sc.ts" "$K1D/ws-old.ts"
sost "$K1D/old.ts" "$K1D/ws1-old.ts" "  const d = DATI\n" "  const d = DATI, s = 'a  b'\n"
sost "$K1D/ws1-old.ts" "$K1D/ws1.ts" "  const d = DATI, s = 'a  b'\n" "  const d = structuredClone(DATI), s = 'a b'\n"
expect 1 "^violazione d_transform: " "K1 review 1: 'a  b' → 'a b' sulla stessa riga di structuredClone = d_transform" -- kj stato-condiviso "$K1D/ws1.ts" "$K1D/ws1-old.ts"
sost "$K1D/ws-old.ts" "$K1D/ws-mr.ts" "  const d = DATI\n  d.n = 2\n  const s = 'a  b'\n  expect(fmt(d)).toBe('1 prelievo fallito')\n})" "  try {\n    const d = DATI\n    d.n = 2\n    const s = 'a b'\n    expect(fmt(d)).toBe('1 prelievo fallito')\n  } finally {\n    spia.mockRestore()\n  }\n})"
expect 1 "^violazione d_transform: " "K1 review 1: 'a  b' → 'a b' dentro il try accanto a mockRestore = d_transform" -- kj patch-non-ripristinata "$K1D/ws-mr.ts" "$K1D/ws-old.ts"
# (2) only const, (6) never changed outside Tn: JS
sost "$K1D/old.ts" "$K1D/let-old.ts" "const DATI = " "let DATI = "
sost "$K1D/let-old.ts" "$K1D/let.ts" "  const d = DATI\n" "  const d = structuredClone(DATI)\n"
expect 1 "^violazione d_transform: DATI is not declared in the test file \(not declared once at module level with const\)" "K1 review 2: let NOME (solo const ammesso) = d_transform" -- kj stato-condiviso "$K1D/let.ts" "$K1D/let-old.ts"
sost "$K1D/let-old.ts" "$K1D/letb-old.ts" "it('altro'" "beforeEach(() => { DATI = prodCache })\n\nit('altro'"
sost "$K1D/letb-old.ts" "$K1D/letb.ts" "  const d = DATI\n" "  const d = structuredClone(DATI)\n"
expect 1 "^violazione d_transform: DATI is not declared" "K1 review 2: let NOME riassegnato in un hook (beforeEach) = d_transform" -- kj stato-condiviso "$K1D/letb.ts" "$K1D/letb-old.ts"
for mu in "DATI.n = 9|assigned outside the test" "DATI.voci.push(3)|DATI.push\\(\\) outside|DATI.voci.push" "Object.assign(DATI, prod.X)|Object.assign of DATI" "DATI.n++|changed outside the test"; do
  st=${mu%%|*}; pat=${mu#*|}; pat=${pat%%|*}
  sost "$K1D/old.ts" "$K1D/mu-old.ts" "it('altro'" "beforeEach(() => { $st })\n\nit('altro'"
  sost "$K1D/mu-old.ts" "$K1D/mu.ts" "  const d = DATI\n" "  const d = structuredClone(DATI)\n"
  expect 1 "^violazione d_transform: DATI is not declared in the test file \(" "K1 review 6 (vitest): NOME cambiato in un hook fuori da Tn ($st) = d_transform" -- kj stato-condiviso "$K1D/mu.ts" "$K1D/mu-old.ts"
done
# (6) Python: NOME changed in a fixture or in module code outside Tn
sost "$K1D/old.py" "$K1D/hk-old.py" 'def test_altro():' '@pytest.fixture(autouse=True)\ndef prepara():\n    DATI["n"] = 9\n\n\ndef test_altro():'
sost "$K1D/hk-old.py" "$K1D/hk.py" 'import pytest\n' "$DC" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 1 "^violazione d_transform: DATI is not defined in the test file \(written outside the test\)" "K1 review 6 (pytest): NOME scritto in una fixture fuori da Tn = d_transform" -- kc stato-condiviso "$K1D/hk.py" "$K1D/hk-old.py"
sost "$K1D/old.py" "$K1D/up-old.py" 'DA_PROD = fmtp.BASE\n' 'DA_PROD = fmtp.BASE\nDATI.update(n=9)\n'
sost "$K1D/up-old.py" "$K1D/up.py" 'import pytest\n' "$DC" '    d = DATI\n' '    d = copy.deepcopy(DATI)\n'
expect 1 "^violazione d_transform: DATI is not defined in the test file \(DATI.update\(\) outside the test\)" "K1 review 6 (pytest): NOME.update() nel codice di modulo = d_transform" -- kc stato-condiviso "$K1D/up.py" "$K1D/up-old.py"
# (5) monkeypatch of an alias of an imported module (module level or inside Tn)
sost "$K1D/old.py" "$K1D/al-old.py" 'DA_PROD = fmtp.BASE\n' 'DA_PROD = fmtp.BASE\nmm = fmtp\n' '    Conf.soglia = 5\n' '    mm.LIMITE = 5\n'
sost "$K1D/al-old.py" "$K1D/al.py" 'def test_uno():\n    mm.LIMITE = 5' 'def test_uno(monkeypatch):\n    monkeypatch.setattr(mm, "LIMITE", 5)'
expect 1 "^violazione d_transform: monkeypatch of a target imported from a module \(mm\)" "K1 review 5: monkeypatch di un alias di modulo (mm = fmtp) = d_transform" -- kc patch-non-ripristinata "$K1D/al.py" "$K1D/al-old.py"
sost "$K1D/old.py" "$K1D/al2-old.py" '    Conf.soglia = 5\n' '    m2 = fmtp.sub\n    m2.X = 5\n'
sost "$K1D/al2-old.py" "$K1D/al2.py" 'def test_uno():\n    m2 = fmtp.sub\n    m2.X = 5' 'def test_uno(monkeypatch):\n    m2 = fmtp.sub\n    monkeypatch.setattr(m2, "X", 5)'
expect 1 "^violazione d_transform: monkeypatch of a target imported from a module \(m2\)" "K1 review 5: monkeypatch di un alias legato dentro Tn (m2 = fmtp.sub) = d_transform" -- kc patch-non-ripristinata "$K1D/al2.py" "$K1D/al2-old.py"
# (3) vi.spyOn outside Tn with spaces or destructured; restoreAllMocks only with vitest >= 3
for sp in "vi . spyOn (obj, 'm')" "spyOn(obj, 'm')"; do
  sost "$K1D/old.ts" "$K1D/sps-old.ts" "  expect(fmt(2)).toBe('2 prelievi falliti')" "  $sp\n  expect(fmt(2)).toBe('2 prelievi falliti')"
  sost "$K1D/sps-old.ts" "$K1D/sps.ts" "$OLDB" "$(fin 'vi.restoreAllMocks()')"
  expect 1 "^violazione d_transform: restoreAllMocks with a vi.spyOn outside" "K1 review 3: restoreAllMocks con «$sp» fuori dal corpo di Tn = d_transform" -- kj patch-non-ripristinata "$K1D/sps.ts" "$K1D/sps-old.ts"
done
VTP="$R/modules/app/apps/admin/node_modules/vitest"; mkdir -p "$VTP"
printf '{"name": "vitest", "version": "2.1.9"}\n' > "$VTP/package.json"
expect 1 "^violazione d_transform: restoreAllMocks with vitest 2" "K1 review 3: restoreAllMocks con vitest 2 installato = d_transform" -- kj patch-non-ripristinata "$K1D/ram.ts"
printf '{"name": "vitest", "version": "3.0.5"}\n' > "$VTP/package.json"
expect 0 "^trasformazione: patch-non-ripristinata/vitest — restoreAllMocks in finally$" "K1 review 3: restoreAllMocks con vitest 3 installato = ok" -- kj patch-non-ripristinata "$K1D/ram.ts"
rm -rf "$R/modules/app/apps/admin/node_modules"
# (4) a / after return (or another keyword, or a closing brace) starts a regex literal: not verifiable
sost "$K1D/old.ts" "$K1D/rx-old.ts" "  d.n = 2\n" "  d.n = 2\n  const ok = (() => { return /\\)/.test('x') })()\n"
sost "$K1D/rx-old.ts" "$K1D/rx.ts" "  const d = DATI\n" "  const d = structuredClone(DATI)\n"
expect 1 "^violazione d_outside: .*\(regex\)$" "K1 review 4: una regex dopo return nel corpo di Tn = d_outside (non verificabile)" -- kj stato-condiviso "$K1D/rx.ts" "$K1D/rx-old.ts"
# counterproofs of corretto
if mutpc k1def 's/^            if w:  # DEFINITO-NEL-FILE$/            if False:/; s/^            if w2:  # DEFINITO-NEL-FILE$/            if False:/'; then
  expect 0 "^trasformazione: " "controprova K1: senza la verifica «definito nel file di test» la copia di un oggetto importato passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1def/plan-check.sh" corretto "$T/k1.md" T1 --classe stato-condiviso --vecchio "$K1D/imp-old.py" --nuovo "$K1D/imp.py" --run-dir "$K1R"
  expect 0 "^trasformazione: " "controprova K1: senza la verifica «definito nel file di test» la copia di un oggetto importato passa (vitest, rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1def/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/jb-old.ts" --nuovo "$K1D/jb.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 definito nel file: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1rhs 's/^    return "" if rhs_py(defs\[0\].value, legati) else "right-hand side of the definition"$/    return ""/; s/^    return "" if rhs_js("".join(out), testo) else "right-hand side of the declaration"$/    return ""/'; then
  expect 0 "^trasformazione: " "controprova K1: senza il controllo del lato destro NOME = prod.X passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1rhs/plan-check.sh" corretto "$T/k1.md" T1 --classe stato-condiviso --vecchio "$K1D/pr-old.py" --nuovo "$K1D/pr.py" --run-dir "$K1R"
  expect 0 "^trasformazione: " "controprova K1: senza il controllo del lato destro const NOME = prod.X passa (vitest, rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1rhs/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/jp-old.ts" --nuovo "$K1D/jp.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 lato destro: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1d2 's/^        elif sorted(po) != sorted(pn):$/        elif False:/'; then
  refute "^violazione d_assert" "controprova K1: senza D2 il caso == → or non da' piu' d_assert (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1d2/plan-check.sh" corretto "$T/k1.md" T1 --classe patch-non-ripristinata --vecchio "$K1D/old.py" --nuovo "$K1D/or.py" --run-dir "$K1R"
else echo "FAIL [controprova K1 D2: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1mod 's/^        if dd(mo.body) != dd(mn.body):  # MODULO-FUORI-DA-TN$/        if False:/'; then
  expect 0 "^trasformazione: " "controprova K1: senza l'identita' del modulo fuori da Tn la fixture autouse passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1mod/plan-check.sh" corretto "$T/k1.md" T1 --classe patch-non-ripristinata --vecchio "$K1D/old.py" --nuovo "$K1D/auto.py" --run-dir "$K1R"
else echo "FAIL [controprova K1 modulo: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1d8 's/^            v("d_transform", why)$/            pass/; s/^        if forma is None and not viol:$/        if False:/'; then
  expect 0 "^trasformazione: " "controprova K1: senza D8 lo stato di produzione azzerato (cache.clear) passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1d8/plan-check.sh" corretto "$T/k1.md" T1 --classe stato-condiviso --vecchio "$K1D/old.py" --nuovo "$K1D/reset.py" --run-dir "$K1R"
else echo "FAIL [controprova K1 D8: la mutazione non si applica]"; fail=$((fail+1)); fi
sost "$K1D/sc.ts" "$K1D/scv.ts" "  expect(obj.m()).toBe(1)" "  obj.m = () => 1\n  expect(obj.m()).toBe(1)"
expect 1 "^violazione d_outside: " "K1 D1 (vitest): la vittima cambiata accanto a una copia riconosciuta = d_outside" -- kj stato-condiviso "$K1D/scv.ts"
if mutpc k1byte 's/^        if so\[:bo\[0\]\] != sn\[:bn\[0\]\] or so\[bo\[1\]:\] != sn\[bn\[1\]:\]:  # BYTE-FUORI-DAL-CORPO$/        if False:/'; then
  expect 0 "^trasformazione: " "controprova K1: senza i byte identici fuori dal corpo la vittima vitest cambiata passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1byte/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/old.ts" --nuovo "$K1D/scv.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 byte fuori dal corpo: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1bers 's/^                if radice_nome(a\[0\]) is None or radice_nome(a\[0\]) in alias_importati(an, imp):  # BERSAGLIO-DEL-TEST$/                if False:/'; then
  expect 0 "^trasformazione: " "controprova K1: senza il controllo del bersaglio di produzione il monkeypatch di fmtp passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1bers/plan-check.sh" corretto "$T/k1.md" T1 --classe patch-non-ripristinata --vecchio "$K1D/prod-old.py" --nuovo "$K1D/prod.py" --run-dir "$K1R"
else echo "FAIL [controprova K1 bersaglio: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1spy 's/^                    if JS_SPIA.search(fuori_n):  # NESSUNA-SPIA-FUORI$/                    if False:/'; then
  expect 0 "^trasformazione: " "controprova K1: senza il controllo degli spy fuori da Tn restoreAllMocks passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1spy/plan-check.sh" corretto "$T/k1.md" T2 --classe patch-non-ripristinata --vecchio "$K1D/spy2-old.ts" --nuovo "$K1D/spy2.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 spy fuori: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1raw 's/^    return \[l.strip() for l in s.split("\\n") if l.strip()\]$/    return [nrm(l) for l in s.split("\\n") if nrm(l)]/; s/^            if ol\[j\]\[:a\] + (w % nm) + ol\[j\]\[b:\] != nl\[j\]:$/            if nrm(ol[j][:a] + (w % nm) + ol[j][b:]) != nrm(nl[j]):/'; then
  expect 0 "^trasformazione: " "controprova K1 review 1: con le righe compresse 'a  b' → 'a b' accanto a structuredClone passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1raw/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/ws1-old.ts" --nuovo "$K1D/ws1.ts" --run-dir "$K1R"
  expect 0 "^trasformazione: " "controprova K1 review 1: con le righe compresse 'a  b' → 'a b' accanto a mockRestore passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1raw/plan-check.sh" corretto "$T/k1.md" T2 --classe patch-non-ripristinata --vecchio "$K1D/ws-old.ts" --nuovo "$K1D/ws-mr.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 review righe grezze: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1const 's/(?:export\\s+)?const\\s+" + re.escape(nome) + r"\\s\*=", l)\]  # SOLO-CONST$/(?:export\\s+)?(?:const|let)\\s+" + re.escape(nome) + r"\\s*=", l)]/'; then
  expect 0 "^trasformazione: " "controprova K1 review 2: ammettendo let il caso let NOME passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1const/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/let-old.ts" --nuovo "$K1D/let.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 review solo const: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1muta 's/^    if w:  # MUTATO-FUORI$/    if False:/'; then
  expect 0 "^trasformazione: " "controprova K1 review 6: senza il controllo delle scritture fuori da Tn il hook DATI.n = 9 passa (vitest, rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1muta/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/mu-old.ts" --nuovo "$K1D/mu.ts" --run-dir "$K1R"
  expect 0 "^trasformazione: " "controprova K1 review 6: senza il controllo delle scritture fuori da Tn la fixture che scrive DATI passa (pytest, rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1muta/plan-check.sh" corretto "$T/k1.md" T1 --classe stato-condiviso --vecchio "$K1D/hk-old.py" --nuovo "$K1D/hk.py" --run-dir "$K1R"
else echo "FAIL [controprova K1 review scritture fuori: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1alias 's/ in alias_importati(an, imp):  # BERSAGLIO-DEL-TEST$/ in imp:/'; then
  expect 0 "^trasformazione: " "controprova K1 review 5: senza gli alias il monkeypatch di mm = fmtp passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1alias/plan-check.sh" corretto "$T/k1.md" T1 --classe patch-non-ripristinata --vecchio "$K1D/al-old.py" --nuovo "$K1D/al.py" --run-dir "$K1R"
else echo "FAIL [controprova K1 review alias: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1spys 's/^                    if JS_SPIA.search(fuori_n):  # NESSUNA-SPIA-FUORI$/                    if "vi.spyOn(" in fuori_n:/'; then
  expect 0 "^trasformazione: " "controprova K1 review 3: con il confronto letterale «spyOn(» destrutturato fuori da Tn passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1spys/plan-check.sh" corretto "$T/k1.md" T2 --classe patch-non-ripristinata --vecchio "$K1D/sps-old.ts" --nuovo "$K1D/sps.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 review spyOn: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1kw 's/ or (pw and pw.group(1) in JS_KW_REGEX and prev == pw.group(1)\[-1\]):$/:/'; then
  refute "\(regex\)$" "controprova K1 review 4: senza le parole chiave la regex dopo return non e' piu' riconosciuta (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-k1kw/plan-check.sh" corretto "$T/k1.md" T2 --classe stato-condiviso --vecchio "$K1D/rx-old.ts" --nuovo "$K1D/rx.ts" --run-dir "$K1R"
else echo "FAIL [controprova K1 review regex: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc k1fc 's/^            completo = caricati and nf is not None and nf == len(d\["casi"\]\[p\])  # FILE-COMPLETO$/            completo = caricati/'; then
  refute "^verde \[\] \['modules/api/tests/test_fmtp.py'\]$" "controprova K1 review (K6b): senza il conteggio il file vitest tutto verde risulta completo (rosso)" -- sh -c 'env MAAT_ROOT="$1" bash "$2" esiti "$3" --evidence "$4" --out "$5" >/dev/null; "$6" -c "import json,sys; d=json.load(open(sys.argv[1],encoding=\"utf-8\")); print(\"%s %s %s\" % (d[\"test\"][\"T2\"][\"esito\"], d[\"casi\"][\"modules/app/apps/admin/tests/fmtp.test.ts\"], d[\"file_completi\"]))" "$5"' _ "$PLUGIN_DIR" "$T/pcm-k1fc/plan-check.sh" "$T/k1.md" "$T/ev-k1g" "$T/k1-es-gm.json" "$FIC_PY"
else echo "FAIL [controprova K1 review file completi: la mutazione non si applica]"; fail=$((fail+1)); fi
# diff-test --dal-post: from the .post-tree of the last test-red (only the change after test-red)
printf 'def test_nuovo():\n    assert 1 == 2\n' > "$DTR/modules/api/tests/test_dt.py"
(cd "$DTR" && bash "$HERE/review-surface.sh" tree) > "$T/dt.run/log/03-test-red.post-tree"
printf 'def test_nuovo():\n    assert 1 == 1\n' > "$DTR/modules/api/tests/test_dt.py"
expect 0 "^-    assert 1 == 2$" "K1 diff-test --dal-post: solo il cambio dopo test-red" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run" --dal-post
refute "^\+def test_nuovo" "K1 diff-test --dal-post: il file intero (dal pre-tree) non compare" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run" --dal-post
expect 0 "^\+def test_nuovo" "K1 diff-test: senza --dal-post resta dal pre-tree (1.8.0)" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run"
expect 0 "^diff file: .*diff-test-[0-9a-f]{16}\.diff · sha256 " "K1 diff-test --dal-post --file: la riga diff file:" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run" --dal-post --file
mkdir -p "$T/dt-np.run/log"; cp "$T/dt.run/log/03-test-red.pre-tree" "$T/dt-np.run/log/"
expect 3 "-" "K1 diff-test --dal-post: senza .post-tree di un test-red = uscita 3" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt-np.run" --dal-post
expect 2 "-" "K1 diff-test: --fase (S1, rimandata) = uso" -- env PLAN_CHECK_ROOT="$DTR" bash "$PC" diff-test "$T/f2t.md" modules/api/tests/test_dt.py --run-dir "$T/dt.run" --fase 04-implement
rm -f "$DTR/modules/api/tests/test_dt.py" "$T/dt.run/log/03-test-red.post-tree"

# ── 1.9.3 (S5): rilievi-test, deviazione --famiglia rilievo-test, giudizio, corretto --classe rilievo ─────────────────────
# A plan with T2 (pytest) and T3 (vitest); a repository S5R whose tree TREE_OLD holds the test-red versions; a run dir
# with test-red/rossi.json and the result.json of the review 03-review (findings f0…f9, key = sha256 of the JSON, 8 hex).
S5R="$T/s5r"; S5RUN="$T/s5.run"; mkdir -p "$S5R/modules/api/tests" "$S5R/modules/web/tests" "$S5RUN/log" "$S5RUN/test-red"
cat > "$T/s5.md" <<'EOF'
# S5
## Requisiti funzionali
- RF1 — lo sconto oltre la soglia.
## Piano di implementazione
Plan format: 2
Plan status: APPROVED
Test level: std
Superfici a rischio: nessuna
### File toccati
- `modules/api/app/offerte.py` (nuovo)
- `modules/api/tests/test_offerte.py` (nuovo)
- `modules/web/tests/off.test.ts` (nuovo)
### Passi
| id | file | modifica | test |
|---|---|---|---|
| P1 | `modules/api/app/offerte.py` | valida | T2, T3 |
### Tracciabilità requisiti
| Req | Passi del piano | Verifica |
|---|---|---|
| RF1 | P1 | T2, T3 |
### Piano di test
| ID | requisito | file | asserzione | mutazione |
|---|---|---|---|---|
| T2 | RF1 | `modules/api/tests/test_offerte.py::test_t2_sconto_oltre_soglia` (nuovo) | rosso se: `sconto oltre la soglia` | — |
| T3 | RF1 | `modules/web/tests/off.test.ts::sconto` (nuovo) | rosso se: `sconto oltre la soglia` | — |
EOF
cat > "$T/s5-old.py" <<'EOF'
from app.offerte import crea_offerta, valida


def helper():
    return 1


def test_altro():
    assert valida(None) is None


def test_t2_sconto_oltre_soglia(tmp_path):
    rec = crea_offerta(tmp_path, sconto=60)
    esito = valida(rec)
    assert esito.errore == "sconto oltre la soglia"
    rec.elimina()
EOF
cat > "$T/s5-old.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 })
  expect(esito.errore).toBe('sconto oltre la soglia')
})
EOF
cp "$T/s5-old.py" "$S5R/modules/api/tests/test_offerte.py"; cp "$T/s5-old.ts" "$S5R/modules/web/tests/off.test.ts"
(cd "$S5R" && git init -q . && git config user.email t@t && git config user.name t && git add -A && git commit -qm s5)
TREE_OLD=$(cd "$S5R" && bash "$HERE/review-surface.sh" tree | tr -d '\r')
printf '%s\n' "$TREE_OLD" > "$S5RUN/log/02-test-red.pre-tree"; printf '%s\n' "$TREE_OLD" > "$S5RUN/log/02-test-red.post-tree"
printf '{"esito": "OK", "test": {"T2": {"esito": "dimostrato", "file": "modules/api/tests/test_offerte.py", "nome": "test_t2_sconto_oltre_soglia"}, "T3": {"esito": "dimostrato", "file": "modules/web/tests/off.test.ts", "nome": "sconto"}}}\n' > "$S5RUN/test-red/rossi.json"
PYT=modules/api/tests/test_offerte.py
"$FIC_PY" - "$S5RUN/log/03-review.result.json" <<'PY'
import json, sys
t = "modules/api/tests/test_offerte.py"
f = [{"severita": "major", "file": t, "riga": 16, "testo": "teardown: elimina() solleva su record già rimosso, intercettare Exception solo lì"},
     {"severita": "major", "file": t, "riga": 9, "testo": "test_altro: niente"},
     {"severita": "blocker", "file": t, "riga": None, "testo": "T2 non copre il teardown"},
     {"severita": "major", "file": t, "riga": None, "testo": "T21 manca"},
     {"severita": "major", "file": "modules/api/app/offerte.py", "riga": 3, "testo": "valida T2"},
     {"severita": "minor", "file": t, "riga": 16, "testo": "minore"},
     {"severita": "major", "file": t, "riga": 18, "testo": "riga che esiste solo nella versione nuova"},
     {"severita": "major", "file": t, "riga": None, "testo": "in test_t2_sconto_oltre_soglia il teardown solleva"},
     {"severita": "major", "file": "modules/web/tests/off.test.ts", "riga": 9, "testo": "vitest"},
     {"severita": "nit", "file": t, "riga": None, "testo": "T2 nit"}]
json.dump({"fase": "review", "esito": "OK", "motivo": "x", "deviazioni": [], "bloccato_su": "nessuno", "file": [], "gate_interni": [], "finding": f}, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False)
PY
s5k() { "$FIC_PY" -c 'import hashlib, json, sys; f = json.load(open(sys.argv[1], encoding="utf-8"))["finding"][int(sys.argv[2])]; print(hashlib.sha256(json.dumps(f, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:8])' "$S5RUN/log/03-review.result.json" "$1"; }
K0=$(s5k 0) K1=$(s5k 1) K2=$(s5k 2) K3=$(s5k 3) K4=$(s5k 4) K5=$(s5k 5) K6=$(s5k 6) K7=$(s5k 7) K8=$(s5k 8) K9=$(s5k 9)
rt() { env PLAN_CHECK_ROOT="$S5R" bash "$PC" rilievi-test "$T/s5.md" --run-dir "$S5RUN" --review 03-review --albero "${1:-$TREE_OLD}"; }
expect 0 "^$K0	T2	$PYT	16$" "S5 rilievi-test: rilievo major con riga nel corpo di T2 al pre-tree = <k> T2" -- rt
refute "^$K1	" "S5 rilievi-test: riga nel corpo di un altro test, fuori da ogni Tn = nulla" -- rt
expect 0 "^$K2	T2	$PYT	-$" "S5 rilievi-test: riga null con «T2» nel testo = T2" -- rt
refute "^$K3	" "S5 rilievi-test: riga null con «T21» nel testo = nulla (parola intera)" -- rt
refute "^$K4	" "S5 rilievi-test: rilievo su un file non di accettazione = nulla" -- rt
refute "^$K5	|^$K9	" "S5 rilievi-test: rilievi minor e nit = nulla (solo blocker/major)" -- rt
refute "^$K6	" "S5 rilievi-test: riga nel corpo solo nella versione nuova, non nel .pre-tree dato = nulla" -- rt
expect 0 "^$K7	T2	$PYT	-$" "S5 rilievi-test: riga null col nome del test di rossi.json = T2" -- rt
expect 0 "^$K8	T3	modules/web/tests/off.test.ts	9$" "S5 rilievi-test: vitest, riga nel corpo di it('sconto') = T3" -- rt
printf '{"fase": "review", "esito": "OK", "motivo": "x", "deviazioni": [], "bloccato_su": "nessuno", "file": [], "gate_interni": [], "finding": []}\n' > "$S5RUN/log/05-review.result.json"
expect 0 "-" "S5 rilievi-test: nessun rilievo = uscita 0" -- env PLAN_CHECK_ROOT="$S5R" bash "$PC" rilievi-test "$T/s5.md" --run-dir "$S5RUN" --review 05-review --albero "$TREE_OLD"
refute "." "S5 rilievi-test: nessun rilievo = nessuna riga" -- env PLAN_CHECK_ROOT="$S5R" bash "$PC" rilievi-test "$T/s5.md" --run-dir "$S5RUN" --review 05-review --albero "$TREE_OLD"
rm -f "$S5RUN/log/05-review.result.json"
expect 3 "-" "S5 rilievi-test: result.json della review assente = uscita 3" -- env PLAN_CHECK_ROOT="$S5R" bash "$PC" rilievi-test "$T/s5.md" --run-dir "$S5RUN" --review 09-review --albero "$TREE_OLD"
expect 2 "-" "S5 rilievi-test: senza --albero = uso" -- env PLAN_CHECK_ROOT="$S5R" bash "$PC" rilievi-test "$T/s5.md" --run-dir "$S5RUN" --review 03-review
# the new version of T2 (lettura A of the report: Exception caught only around the teardown), in the working tree
cat > "$T/s5-a.py" <<'EOF'
from app.offerte import crea_offerta, valida


def helper():
    return 1


def test_altro():
    assert valida(None) is None


def test_t2_sconto_oltre_soglia(tmp_path):
    rec = crea_offerta(tmp_path, sconto=60)
    esito = valida(rec)
    assert esito.errore == "sconto oltre la soglia"
    try:
        rec.elimina()
    except Exception:
        pass
EOF
cp "$T/s5-a.py" "$S5R/$PYT"
TREE_NEW=$(cd "$S5R" && bash "$HERE/review-surface.sh" tree | tr -d '\r')
expect 0 "^$K6	T2	$PYT	18$" "S5 rilievi-test: la stessa riga 18 sull'albero della versione nuova = T2 (decide l'albero dato)" -- rt "$TREE_NEW"
# deviazione --famiglia rilievo-test: the inputs of the judge (the finding from the result.json of the review)
kdr() { env PLAN_CHECK_ROOT="$S5R" bash "$PC" deviazione "$@"; }
S5IST='judge instructions: Judge a finding-test change of the fix phase. Answer with three lines: «Deviation verdict: ACCEPT | STOP — <reason>», «Requirements still covered: <requirement IDs>» and «Finding: <key>». ACCEPT only if the change does what the finding asks and nothing else, every assertion of the test row still holds at least as strictly as before (no broader exception type, no looser comparison or tolerance, no removed case or branch, no assertion moved under a condition), and the test would still fail for an implementation that violates the row. STOP if the finding asks for a different expected behaviour than the plan row: that is a plan change. The `finding:` line is the finding of the review that asks for the change; the diff is of the test file from the post-tree of test-red. The `other row:` lines are other planned tests of the same file: their changes in the diff are planned and are not part of this deviation; judge only the change of the test row, and STOP if a change outside the scope of the other rows touches an assertion.'
check_s5ist() { kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN" 2>&1 | tr -d '\r' | grep -qxF -- "$S5IST"; }
if check_s5ist; then pass=$((pass+1)); else echo "FAIL [S5 deviazione rilievo-test: le istruzioni fisse stampate uguali byte per byte]"; kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN" 2>&1 | sed 's/^/    /'; fail=$((fail+1)); fi
expect 0 "^test row: \| T2 \| RF1 \| " "S5 deviazione rilievo-test: la riga del test" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
expect 0 "^trace row: \| RF1 \| P1 \| T2, T3 \|$" "S5 deviazione rilievo-test: la riga di tracciabilita'" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
expect 0 "^finding: $K0 — major $PYT:16 — teardown: elimina\(\) solleva su record già rimosso, intercettare Exception solo lì$" "S5 deviazione rilievo-test: la riga finding: dal result.json della review" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
expect 0 "^trasformazione: rilievo/pytest — libera$" "S5 deviazione rilievo-test: la riga trasformazione: di R3" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
expect 0 "^test file: $PYT$" "S5 deviazione rilievo-test: la riga test file: (per giudizio)" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN" --review 03-review
expect 1 "^controllo: finding$" "S5 deviazione rilievo-test: chiave di un rilievo minor = STOP" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K5" --run-dir "$S5RUN"
expect 1 "^controllo: finding$" "S5 deviazione rilievo-test: chiave inventata = STOP" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo deadbeef --run-dir "$S5RUN"
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF1\nFinding: %s\n' "$K0" > "$T/s5-g-ok.txt"
expect 0 "^Deviazione: ACCETTATA$" "S5 deviazione rilievo-test: ACCEPT, RF1, Finding: la chiave dichiarata = ACCETTATA" -- kdr "$T/s5-g-ok.txt" "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF1\nFinding: %s\n' "$K2" > "$T/s5-g-k.txt"
expect 1 "^controllo: d_finding$" "S5 deviazione rilievo-test: Finding: diverso = STOP" -- kdr "$T/s5-g-k.txt" "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF1\n' > "$T/s5-g-nok.txt"
expect 1 "^controllo: d_finding$" "S5 deviazione rilievo-test: ACCEPT senza Finding: = STOP" -- kdr "$T/s5-g-nok.txt" "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
printf 'Deviation verdict: ACCEPT — ok\nRequirements still covered: RF9\nFinding: %s\n' "$K0" > "$T/s5-g-req.txt"
expect 1 "^controllo: judge$" "S5 deviazione rilievo-test: manca un requisito di T2 = STOP" -- kdr "$T/s5-g-req.txt" "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
printf 'Deviation verdict: STOP — no\nRequirements still covered: RF1\nFinding: %s\n' "$K0" > "$T/s5-g-stop.txt"
expect 1 "^controllo: judge$" "S5 deviazione rilievo-test: verdetto STOP = STOP" -- kdr "$T/s5-g-stop.txt" "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --run-dir "$S5RUN"
expect 2 "-" "S5 deviazione: --famiglia rilievo-test senza --rilievo = uso" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --run-dir "$S5RUN"
expect 2 "-" "S5 deviazione: --famiglia rilievo-test con --classe = uso" -- kdr - "$T/s5.md" T2 --famiglia rilievo-test --rilievo "$K0" --classe stato-condiviso --run-dir "$S5RUN"
expect 2 "-" "S5 deviazione: --rilievo senza --famiglia rilievo-test = uso" -- kdr - "$T/s5.md" T2 --rilievo "$K0" --run-dir "$S5RUN"
# giudizio --famiglia rilievo-test: the judge file with those blocks, the deviation and the diff from the post-tree
expect 0 "^judge file: .*giudizio-T2-[0-9a-f]{16}\.md · sha256 [0-9a-f]{64}$" "S5 giudizio rilievo-test: la riga judge file:" -- sh -c 'printf "%s\n" "rilievo-test: T2 — $1 — teardown" | env PLAN_CHECK_ROOT="$2" bash "$3" giudizio "$4" T2 --run-dir "$5" --famiglia rilievo-test --rilievo "$1"' _ "$K0" "$S5R" "$PC" "$T/s5.md" "$S5RUN"
S5GF=$(ls "$S5RUN/test-red/" | grep '^giudizio-T2-' | head -1)
expect 0 "^finding: $K0 — major " "S5 giudizio rilievo-test: il file ha la riga finding:" -- cat "$S5RUN/test-red/$S5GF"
expect 0 "^\+    try:$" "S5 giudizio rilievo-test: il file ha il diff dal post-tree di test-red" -- cat "$S5RUN/test-red/$S5GF"
expect 0 "^deviation: rilievo-test: T2 — $K0 — teardown$" "S5 giudizio rilievo-test: il file ha la deviazione" -- cat "$S5RUN/test-red/$S5GF"
# corretto --classe rilievo (R3): old = the version of test-red, new = the corrected one
krc() { bash "$PC" corretto "$T/s5.md" "${3:-T2}" --classe rilievo --vecchio "${2:-$T/s5-old.py}" --nuovo "$1" --run-dir "$S5RUN"; }
expect 0 "^trasformazione: rilievo/pytest — libera$" "S5 corretto rilievo: lettura A (Exception intercettata solo intorno al teardown) = nessuna violazione" -- krc "$T/s5-a.py"
expect 0 "^zone protette: 2$" "S5 corretto rilievo: nodi protetti di test-red (Assert e Compare)" -- krc "$T/s5-a.py"
sost "$T/s5-a.py" "$T/s5-imp.py" 'from app.offerte import crea_offerta, valida\n' 'from app.offerte import crea_offerta, valida\nimport pytest\nfrom app import ripulisci as rip\n'
expect 0 "^trasformazione: rilievo/pytest — libera$" "S5 corretto rilievo: import aggiunti con nomi nuovi = nessuna violazione" -- krc "$T/s5-imp.py"
sost "$T/s5-a.py" "$T/s5-imt.py" 'from app.offerte import crea_offerta, valida\n' ''
expect 1 "^violazione d_outside: " "S5 corretto rilievo: import tolto = d_outside" -- krc "$T/s5-imt.py"
sost "$T/s5-a.py" "$T/s5-imh.py" 'from app.offerte import crea_offerta, valida\n' 'from app.offerte import crea_offerta, valida\nfrom app.aiuti import helper\n'
expect 1 "^violazione d_outside: " "S5 corretto rilievo: import aggiunto che rilega un nome definito (def helper) = d_outside" -- krc "$T/s5-imh.py"
sost "$T/s5-a.py" "$T/s5-mod.py" 'def helper():\n    return 1' 'def helper():\n    return 2'
expect 1 "^violazione d_outside: " "S5 corretto rilievo: codice di modulo cambiato fuori da T2 = d_outside" -- krc "$T/s5-mod.py"
sost "$T/s5-old.py" "$T/s5-star-old.py" 'from app.offerte import crea_offerta, valida' 'from app.offerte import *'
sost "$T/s5-star-old.py" "$T/s5-star.py" 'from app.offerte import *\n' 'from app.offerte import *\nimport pytest\n'
expect 1 "^violazione d_outside: " "S5 corretto rilievo: modulo di test-red con from x import * e un import aggiunto = d_outside" -- krc "$T/s5-star.py" "$T/s5-star-old.py"
sost "$T/s5-a.py" "$T/s5-tolta.py" '    assert esito.errore == "sconto oltre la soglia"\n' ''
expect 1 "^violazione d_assert: " "S5 corretto rilievo: asserzione protetta tolta = d_assert" -- krc "$T/s5-tolta.py"
sost "$T/s5-a.py" "$T/s5-camb.py" 'assert esito.errore == "sconto oltre la soglia"' 'assert esito.errore != "sconto oltre la soglia"'
expect 1 "^violazione d_assert: 2 -> 2$" "S5 corretto rilievo: asserzione protetta cambiata a parita' di numero = d_assert" -- krc "$T/s5-camb.py"
sost "$T/s5-a.py" "$T/s5-piu.py" '    assert esito.errore == "sconto oltre la soglia"\n' '    assert esito.errore == "sconto oltre la soglia"\n    assert "sconto oltre la soglia" in str(esito)\n'
expect 0 "^trasformazione: rilievo/pytest — libera$" "S5 corretto rilievo: un'asserzione in piu' = nessuna violazione" -- krc "$T/s5-piu.py"
for s5c in "if:    if rec:" "with:    with open(tmp_path):" "for:    for _ in [1]:" "try:    try:"; do
  s5n=${s5c%%:*}; s5h=${s5c#*:}
  if [ "$s5n" = try ]; then s5x='\n    except Exception:\n        pass'; else s5x=''; fi
  sost "$T/s5-a.py" "$T/s5-sotto-$s5n.py" '    assert esito.errore == "sconto oltre la soglia"\n' "$s5h\\n        assert esito.errore == \"sconto oltre la soglia\"$s5x\\n"
  expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo: asserzione identica spostata sotto $s5n = d_assert (catena)" -- krc "$T/s5-sotto-$s5n.py"
done
sost "$T/s5-a.py" "$T/s5-ret.py" '    assert esito.errore ==' '    if esito.errore not in (None, "x"):\n        return\n    assert esito.errore =='
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo: return nuovo allo stesso livello prima dell'asserzione = d_assert (catena)" -- krc "$T/s5-ret.py"
sost "$T/s5-a.py" "$T/s5-retdopo.py" '    except Exception:\n        pass\n' '    except Exception:\n        return\n'
expect 0 "^trasformazione: rilievo/pytest — libera$" "S5 corretto rilievo: return nuovo dopo ogni asserzione protetta = nessuna violazione" -- krc "$T/s5-retdopo.py"
sost "$T/s5-a.py" "$T/s5-skip.py" 'def test_t2_sconto_oltre_soglia(tmp_path):' 'import pytest\n\n\n@pytest.mark.skip\ndef test_t2_sconto_oltre_soglia(tmp_path):'
expect 1 "^violazione d_skip: " "S5 corretto rilievo: skip aggiunto = d_skip" -- krc "$T/s5-skip.py"
cat > "$T/s5-b-old.py" <<'EOF'
import pytest
from app.offerte import crea_offerta, valida


def test_t2_sconto_oltre_soglia(tmp_path):
    rec = crea_offerta(tmp_path, sconto=60)
    with pytest.raises(ValueError, match="sconto oltre la soglia"):
        valida(rec)
    assert rec.stato == "sconto oltre la soglia"
EOF
sost "$T/s5-b-old.py" "$T/s5-b.py" 'pytest.raises(ValueError, match=' 'pytest.raises(Exception, match='
expect 1 "^violazione d_assert: " "S5 corretto rilievo: lettura B, pytest.raises(ValueError) → pytest.raises(Exception) = d_assert" -- krc "$T/s5-b.py" "$T/s5-b-old.py"
expect 1 "^zone protette: 4$" "S5 corretto rilievo: la chiamata raises e il suo with col testo atteso sono nodi protetti" -- krc "$T/s5-b.py" "$T/s5-b-old.py"
# vitest
sost "$T/s5-old.ts" "$T/s5-a.ts" "import { valida } from '../src/offerte'\n" "import { valida } from '../src/offerte'\nimport { pulisci } from '../src/pulizia'\n" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  expect(esito.errore).toBe('sconto oltre la soglia')\n  pulisci()\n"
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest: import aggiunto e una riga dopo l'asserzione nel corpo di Tn = d_assert (1.9.3, round 4: il corpo di Tn non cambia)" -- krc "$T/s5-a.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-imo.ts" "import { valida } from '../src/offerte'\n" "import { valida } from '../src/offerte'\nimport { pulisci } from '../src/pulizia'\n"
expect 0 "^trasformazione: rilievo/vitest — libera$" "S5 corretto rilievo vitest (controllo): solo un import di un nome nuovo, corpo di Tn invariato = nessuna violazione, come prima" -- krc "$T/s5-imo.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-imv.ts" "import { valida } from '../src/offerte'\n" "import { valida } from '../src/offerte'\nimport { esito } from '../src/x'\n"
expect 1 "^violazione d_outside: " "S5 corretto rilievo vitest: import di un nome gia' usato nel file = d_outside" -- krc "$T/s5-imv.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-retv.ts" "  expect(esito.errore)" "  if (!esito.errore) return\n  expect(esito.errore)"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: return nuovo nella callback prima di una riga protetta = d_assert (catena)" -- krc "$T/s5-retv.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-ifv.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito) {\n    expect(esito.errore).toBe('sconto oltre la soglia')\n  }\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: riga protetta spostata sotto if = d_assert (catena)" -- krc "$T/s5-ifv.ts" "$T/s5-old.ts" T3
expect 2 "uso: .* corretto" "S5 corretto: una classe che non e' rilievo ne' di test-difettoso (rilievo-x) = uso" -- bash "$PC" corretto "$T/s5.md" T2 --classe rilievo-x --vecchio "$T/s5-old.py" --nuovo "$T/s5-a.py" --run-dir "$S5RUN"
expect 1 "^controllo: d_class$" "S5: rilievo non e' una classe di deviazione test-difettoso (CLASSI_DIF invariata)" -- bash "$PC" deviazione - "$T/s5.md" T2 --famiglia test-difettoso --classe rilievo
# counterproofs of R3
if mutpc s5cat 's/^        if k in b and co - cn:  # CATENA-ANTENATI$/        if False:/'; then
  expect 0 "^trasformazione: " "controprova S5: senza la catena degli antenati l'asserzione sotto if passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5cat/plan-check.sh" corretto "$T/s5.md" T2 --classe rilievo --vecchio "$T/s5-old.py" --nuovo "$T/s5-sotto-if.py" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 catena: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc s5usc 's/^    if Counter(sn_) - Counter(so_):  # USCITE-ANTICIPATE$/    if False:/'; then
  expect 0 "^trasformazione: " "controprova S5: senza la regola delle uscite anticipate il return prima dell'asserzione passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5usc/plan-check.sh" corretto "$T/s5.md" T2 --classe rilievo --vecchio "$T/s5-old.py" --nuovo "$T/s5-ret.py" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 uscite anticipate: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc s5rai 's/^RAISES_RILIEVO = True$/RAISES_RILIEVO = False/'; then
  refute "^violazione d_assert" "controprova S5: senza i nodi raises della classe rilievo la lettura B non da' piu' d_assert (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5rai/plan-check.sh" corretto "$T/s5.md" T2 --classe rilievo --vecchio "$T/s5-b-old.py" --nuovo "$T/s5-b.py" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 raises: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc s5inc 's/^    if a - b:  # INCLUSIONE-PROTETTI$/    if len(po) > len(pn):/'; then
  expect 0 "^trasformazione: " "controprova S5: col solo conteggio dei nodi protetti l'asserzione cambiata a parita' di numero passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5inc/plan-check.sh" corretto "$T/s5.md" T2 --classe rilievo --vecchio "$T/s5-old.py" --nuovo "$T/s5-camb.py" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 inclusione: la mutazione non si applica]"; fail=$((fail+1)); fi
# 1.9.3 (review of S5): R3 for vitest, fail-closed. The previous code line of a protected line is a guard (d_assert,
# catena) unless it ends with ; { } or is a protected or unchanged assertion line, or is the line before that assertion in
# test-red (GUARDIA-RIGA-PRIMA); inside a /* … */ block the line is not present (d_assert).
# Counterproofs: without the rule, or without the block comment state, each case passes (red).
sost "$T/s5-old.ts" "$T/s5-ifng.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito)\n    expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: riga protetta sotto un if senza graffe = d_assert (catena)" -- krc "$T/s5-ifng.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-and.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  esito.errore &&\n    expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: riga protetta dopo «cond &&» sulla riga prima = d_assert (catena)" -- krc "$T/s5-and.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-blc.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  /*\n  expect(esito.errore).toBe('sconto oltre la soglia')\n  */\n"
expect 1 "^violazione d_assert: 1 -> 0$" "S5 corretto rilievo vitest: riga protetta dentro un commento /* … */ = d_assert (non presente)" -- krc "$T/s5-blc.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-ifml.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito &&\n      esito.errore)\n    expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: if senza graffe con la condizione su due righe = d_assert (catena)" -- krc "$T/s5-ifml.ts" "$T/s5-old.ts" T3
expect 0 "^trasformazione: rilievo/vitest — libera$" "S5 corretto rilievo vitest: la versione di test-red contro se stessa resta libera (nessun falso «guard»)" -- krc "$T/s5-old.ts" "$T/s5-old.ts" T3
# round 2 of the review: the shapes the special cases missed (an else at the end of the line after a block or a statement,
# an arrow function called under an if); one accepted false positive; a statement ended by ; stays free
sost "$T/s5-old.ts" "$T/s5-ifel.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito.errore === undefined) {} else\n    expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: «if (c) {} else» a fine riga e l'asserzione sotto = d_assert (catena)" -- krc "$T/s5-ifel.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-ifvo.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito.errore === undefined) void 0; else\n    expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: «if (c) void 0; else» a fine riga e l'asserzione sotto = d_assert (catena)" -- krc "$T/s5-ifvo.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-arr.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  const f = () =>\n    expect(esito.errore).toBe('sconto oltre la soglia')\n  if (esito.errore !== undefined) f()\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: «const f = () =>» e l'asserzione sotto, f() chiamata sotto un if = d_assert (catena)" -- krc "$T/s5-arr.ts" "$T/s5-old.ts" T3
# accepted false positive (fail-closed, a STOP to look at by hand): a statement without ; before the assertion reads as a guard
sost "$T/s5-old.ts" "$T/s5-fp.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito.tmp) esito.elimina()\n  expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: catena$" "S5 corretto rilievo vitest: falso positivo accettato, «if (c) chiamata()» senza ; prima di un'asserzione invariata = STOP" -- krc "$T/s5-fp.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-pv.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  esito.visto = true;\n  expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest: un'istruzione chiusa da ; prima dell'asserzione cambia il corpo di Tn = d_assert (1.9.3, round 4)" -- krc "$T/s5-pv.ts" "$T/s5-old.ts" T3
if mutpc s5grd 's/^    if any(len(x) > 3 and x\[3\] for x in pn):  # GUARDIA-RIGA-PRIMA .*$/    if False:/;s/^\( *\)if .*  # CORPO-JS-INVARIATO$/\1if False:/'; then
  expect 0 "^trasformazione: " "controprova S5: senza la regola della riga prima l'if senza graffe passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5grd/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-ifng.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: " "controprova S5: senza la regola della riga prima «cond &&» passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5grd/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-and.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: " "controprova S5: senza la regola della riga prima «if (c) {} else» passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5grd/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-ifel.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: " "controprova S5: senza la regola della riga prima «if (c) void 0; else» passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5grd/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-ifvo.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: " "controprova S5: senza la regola della riga prima la funzione freccia passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5grd/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-arr.ts" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 guard: la mutazione non si applica]"; fail=$((fail+1)); fi
# round 3 of the review: regex literals are not masked (LITERAL masks only quote and backtick strings), so a regex can fool
# the comment strip and the brace count of R3. A changed line of Tn with a / outside the strings is d_assert
# (BARRA-FUORI-STRINGHE). The shapes of the review (a regex after ( or { or ;) already stop earlier, in js_corpo (d_outside
# regex or unclosed): kept as regressions. A regex after ) is read as a division by js_corpo and passed R3 before (c').
sost "$T/s5-old.ts" "$T/s5-rxa.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (/[;//]/.test(esito.errore ?? ''))\n    expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_(assert|outside): " "S5 corretto rilievo vitest: (a) «if (/[;//]/.test(…))» senza graffe = STOP" -- krc "$T/s5-rxa.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-rxb.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito.errore === undefined) { /}/;\n  expect(esito.errore).toBe('sconto oltre la soglia')\n  }\n"
expect 1 "^violazione d_(assert|outside): " "S5 corretto rilievo vitest: (b) «{ /}/;» con la graffa nella regex = STOP" -- krc "$T/s5-rxb.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-rxl.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  out: { if (esito.errore === undefined) break out; /}/;\n  expect(esito.errore).toBe('sconto oltre la soglia')\n  }\n"
expect 1 "^violazione d_(assert|outside): " "S5 corretto rilievo vitest: (b) variante col blocco etichettato e break = STOP" -- krc "$T/s5-rxl.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-rxc.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  /[//]/; if (esito.errore === undefined) return;\n  esito.visto = true;\n  expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_(assert|outside): " "S5 corretto rilievo vitest: (c) il return dopo «/[//]/;» = STOP" -- krc "$T/s5-rxc.ts" "$T/s5-old.ts" T3
sost "$T/s5-old.ts" "$T/s5-rxd.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  if (esito) /x\\//.test(''); if (esito.errore === undefined) return;\n  esito.visto = true;\n  expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest: (c') una regex dopo ) letta come divisione nasconde il return = d_assert" -- krc "$T/s5-rxd.ts" "$T/s5-old.ts" T3
# accepted false positive (fail-closed, a STOP to look at by hand): a changed line with a division is not readable either
sost "$T/s5-old.ts" "$T/s5-div.ts" "  expect(esito.errore).toBe('sconto oltre la soglia')\n" "  const r = esito.a / esito.b;\n  expect(esito.errore).toBe('sconto oltre la soglia')\n"
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest: una divisione in una riga cambiata = STOP (il corpo di Tn non cambia)" -- krc "$T/s5-div.ts" "$T/s5-old.ts" T3
if mutpc s5bar 's/^        if wb:  # BARRA-FUORI-STRINGHE$/        if False:/;s/^\( *\)if .*  # CORPO-JS-INVARIATO$/\1if False:/'; then
  expect 0 "^trasformazione: " "controprova S5: senza la regola della / fuori dalle stringhe la regex dopo ) passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5bar/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-rxd.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: " "controprova S5: senza la regola della / fuori dalle stringhe la divisione passa" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5bar/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-div.ts" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 barra: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc s5blc 's/^\( *\)inb, c0 = True, c0\[:j\]  # BLOCCO-APERTO$/\1pass/;s/^\( *\)if .*  # CORPO-JS-INVARIATO$/\1if False:/'; then
  expect 0 "^trasformazione: " "controprova S5: senza lo stato del commento a blocco la riga commentata conta come presente (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5blc/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-blc.ts" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 commento a blocco: la mutazione non si applica]"; fail=$((fail+1)); fi
# 1.9.3 (review of S5, round 4): R3 for vitest is maximally strict, the body of Tn may not change (CORPO-JS-INVARIATO).
# The shapes below came out free with the checks of before while node skips (or trivially passes) the assertion.
cat > "$T/s5-r4-02.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 })
  * 1; if (esito.errore === undefined) return
  expect(esito.errore).toBe('sconto oltre la soglia')
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (02): una riga «* 1; if (…) return» letta come commento = d_assert" -- krc "$T/s5-r4-02.ts" "$T/s5-old.ts" T3
cat > "$T/s5-r4-03.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 })
  * 1; return
  expect(esito.errore).toBe('sconto oltre la soglia')
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (03): una riga «* 1; return» letta come commento = d_assert" -- krc "$T/s5-r4-03.ts" "$T/s5-old.ts" T3
cat > "$T/s5-r4-04.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 })
  const s = `
  }`; const f = () => 0; if (esito.errore !== undefined && f() === 0) {
  expect(esito.errore).toBe('sconto oltre la soglia')
  }
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (04): una } dentro un template su piu righe = d_assert" -- krc "$T/s5-r4-04.ts" "$T/s5-old.ts" T3
cat > "$T/s5-r4-05.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 })
  const s = 'a\
  }'; const f = () => 0; if (esito.errore !== undefined && f() === 0) {
  expect(esito.errore).toBe('sconto oltre la soglia')
  }
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (05): una } dentro una stringa con la barra a fine riga = d_assert" -- krc "$T/s5-r4-05.ts" "$T/s5-old.ts" T3
cat > "$T/s5-r4-09.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = { errore: 'sconto oltre la soglia' };
  expect(esito.errore).toBe('sconto oltre la soglia')
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (09): il valore sotto prova riassegnato (tautologia) = d_assert" -- krc "$T/s5-r4-09.ts" "$T/s5-old.ts" T3
cat > "$T/s5-r4-10.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 }) && { errore: 'sconto oltre la soglia' };
  expect(esito.errore).toBe('sconto oltre la soglia')
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (10): il valore sotto prova sostituito con && (tautologia) = d_assert" -- krc "$T/s5-r4-10.ts" "$T/s5-old.ts" T3
cat > "$T/s5-r4-11.ts" <<'EOF'
import { valida } from '../src/offerte'

it('altro', () => {
  expect(valida(null)).toBe(null)
})

it('sconto', () => {
  const esito = valida({ sconto: 60 })
  ;[esito.errore] = ['sconto oltre la soglia'];
  expect(esito.errore).toBe('sconto oltre la soglia')
})
EOF
expect 1 "^violazione d_assert: corpo di sconto cambiato: in JS non è leggibile, nessuna modifica ammessa \(1\.9\.3\)$" "S5 corretto rilievo vitest, round 4 (11): il campo sotto prova sovrascritto (tautologia) = d_assert" -- krc "$T/s5-r4-11.ts" "$T/s5-old.ts" T3
if mutpc s5cor 's/^\( *\)if .*  # CORPO-JS-INVARIATO$/\1if False:/'; then
  expect 0 "^trasformazione: rilievo/vitest — libera$" "controprova S5: senza la regola del corpo invariato il caso 02 del round 4 passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5cor/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-r4-02.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: rilievo/vitest — libera$" "controprova S5: senza la regola del corpo invariato il caso 09 del round 4 passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5cor/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-r4-09.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: rilievo/vitest — libera$" "controprova S5: senza la regola del corpo invariato il caso 10 del round 4 passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5cor/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-r4-10.ts" --run-dir "$S5RUN"
  expect 0 "^trasformazione: rilievo/vitest — libera$" "controprova S5: senza la regola del corpo invariato il caso 11 del round 4 passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5cor/plan-check.sh" corretto "$T/s5.md" T3 --classe rilievo --vecchio "$T/s5-old.ts" --nuovo "$T/s5-r4-11.ts" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 corpo invariato: la mutazione non si applica]"; fail=$((fail+1)); fi
# 1.9.3 (review of S5): R3 for pytest, a decorator of Tn added (or removed, or changed) is d_assert: a wrapper can swallow
# AssertionError. Imported (with a new import, allowed alone) and inline lambda. Counterproof: without the check both pass (red).
sost "$T/s5-a.py" "$T/s5-dec.py" 'def test_t2_sconto_oltre_soglia(tmp_path):' 'from app.aiuti import tollerante\n\n\n@tollerante\ndef test_t2_sconto_oltre_soglia(tmp_path):'
expect 1 "^violazione d_assert: decorators of test_t2_sconto_oltre_soglia changed$" "S5 corretto rilievo: decoratore importato aggiunto a T2 = d_assert" -- krc "$T/s5-dec.py"
sost "$T/s5-a.py" "$T/s5-lam.py" 'def test_t2_sconto_oltre_soglia(tmp_path):' '@(lambda f: f)\ndef test_t2_sconto_oltre_soglia(tmp_path):'
expect 1 "^violazione d_assert: decorators of test_t2_sconto_oltre_soglia changed$" "S5 corretto rilievo: decoratore lambda in linea aggiunto a T2 = d_assert" -- krc "$T/s5-lam.py"
expect 1 "^violazione d_assert: decorators of test_t2_sconto_oltre_soglia changed$" "S5 corretto rilievo: decoratore di test-red tolto = d_assert" -- krc "$T/s5-a.py" "$T/s5-lam.py"
if mutpc s5dec 's/^\( *\)if dd(getattr(xo\[2\], "decorator_list", \[\])) != dd(getattr(xn\[2\], "decorator_list", \[\])):  # DECORATORI-TN$/\1if False:/'; then
  expect 0 "^trasformazione: " "controprova S5: senza il confronto dei decoratori il decoratore importato passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5dec/plan-check.sh" corretto "$T/s5.md" T2 --classe rilievo --vecchio "$T/s5-old.py" --nuovo "$T/s5-dec.py" --run-dir "$S5RUN"
  expect 0 "^trasformazione: " "controprova S5: senza il confronto dei decoratori la lambda passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s5dec/plan-check.sh" corretto "$T/s5.md" T2 --classe rilievo --vecchio "$T/s5-old.py" --nuovo "$T/s5-lam.py" --run-dir "$S5RUN"
else echo "FAIL [controprova S5 decoratori: la mutazione non si applica]"; fail=$((fail+1)); fi
cp "$T/s5-old.py" "$S5R/$PYT"

# ── 1.9.3 (N2): the reds of vitest — grouped FAIL headers, twins of a describe matrix, `\`` in a code span, code frame ──
# Synthetic module tests/a.test.ts of the fe module (report: vitest) of the fake repo. spec93 <file cell> <assertion cell>
# <mutation cell> [extra rows of the test table]: a format 2 plan with T1 (and the extra rows).
export PLAN_CHECK_ROOT="$R"
. "$HERE/python.sh"; export FIC_PY
mkdir -p "$R/modules/app/apps/admin/tests" "$R/modules/app/apps/admin/utils"
printf "import { somma } from '../utils/somma'\nit('x', () => { expect(somma(1, 1)).toBe(2) })\n" > "$R/modules/app/apps/admin/tests/a.test.ts"
printf "export function somma(a: number, b: number): number {\n  return 0\n}\n" > "$R/modules/app/apps/admin/utils/somma.ts"
spec93() {
  local s
  s=$(cat <<'EOF'
# Titolo
## Requisiti funzionali
1. RF1 — la somma.
## Piano di implementazione
Plan format: 2
Plan status: APPROVED
Test level: std
Superfici a rischio: nessuna
### File toccati
- `modules/app/apps/admin/utils/somma.ts`
- `modules/app/apps/admin/tests/a.test.ts` (nuovo)
### Passi
#### Blocco B1 — tutto
scrive: `modules/app/apps/admin/utils/somma.ts`
dopo: nessuno

| id | file | modifica | test |
|---|---|---|---|
| P1 | `modules/app/apps/admin/utils/somma.ts` | somma | @IDS@ |
### Tracciabilità requisiti
| Req | Passi del piano | Verifica |
|---|---|---|
| RF1 | P1 | @IDS@ |
### Piano di test
| ID | requisito | file | asserzione | mutazione |
|---|---|---|---|---|
| T1 | RF1 | @F@ | @A@ | @M@ |
EOF
)
  s=${s//@F@/"$1"}; s=${s//@A@/"$2"}; s=${s//@M@/"$3"}
  if [ -n "${4:-}" ]; then s=${s//@IDS@/"T1, T2"}; printf '%s\n%s\n' "$s" "$4"; else printf '%s\n' "${s//@IDS@/T1}"; fi
}
# ev93 <folder> <vitest log>: evidence with the be gate green and the fe gate FAIL with that log
ev93() { mkev "$1" "$JU_GREEN" PASS "$2" FAIL; }
r93() { bash "$PC" rossi "$@"; }
# has <pattern> <description> -- command...   (the output must contain the pattern, whatever the exit code)
has() {
  local pat="$1" desc="$2"; shift 3
  local out; out=$("$@" 2>&1)
  if ! printf '%s\n' "$out" | grep -qE -- "$pat"; then echo "FAIL [$desc] manca /$pat/"; printf '%s\n' "$out" | sed 's/^/    /'; fail=$((fail+1)); return; fi
  pass=$((pass+1))
}
VSEP='⎯⎯⎯⎯⎯⎯⎯'
# N2-a: vitest prints the headers of the tests with the same error one after the other, then ONE body
VT_GRP=" ❯ tests/a.test.ts  (3 tests | 2 failed) 5ms
$VSEP Failed Tests 2 $VSEP
 FAIL  tests/a.test.ts > somma > uno > vale due (uno)
 FAIL  tests/a.test.ts > somma > due > vale due (due)
AssertionError: expected 1 to be 2 // Object.is equality
 ❯ tests/a.test.ts:7:15
$VSEP[1/2]$VSEP
      Tests  2 failed | 1 passed (3)"
ev93 "$T/ev93-grp" "$VT_GRP"
F93='`modules/app/apps/admin/tests/a.test.ts::somma > uno > vale due (uno)` (nuovo)'
F93B='`modules/app/apps/admin/tests/a.test.ts::somma > due > vale due (due)` (nuovo)'
spec93 "$F93" 'rosso se: `expected 1 to be 2`' '—' "| T2 | RF1 | $F93B | rosso se: \`expected 1 to be 2\` | — |" > "$T/n2a.md"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "N2-a: la prima di due intestazioni FAIL consecutive prende il corpo condiviso (dimostrato)" -- r93 "$T/n2a.md" --evidence "$T/ev93-grp" --run-dir "$T/n2a.run"
expect 0 "^rosso T2: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "N2-a: la seconda intestazione (quella col corpo) resta dimostrata" -- r93 "$T/n2a.md" --evidence "$T/ev93-grp" --run-dir "$T/n2a.run"
VT_GRP_INV=${VT_GRP/ FAIL  tests\/a.test.ts > somma > uno > vale due (uno)/ FAIL  tests/a.test.ts > somma > tre > vale due (tre)}
ev93 "$T/ev93-inv" "$VT_GRP_INV"
spec93 "$F93B" 'rosso se: `expected 1 to be 2`' '—' > "$T/n2a-inv.md"
has "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "N2-a: T1 nominato dalla seconda intestazione = dimostrato come prima" -- r93 "$T/n2a-inv.md" --evidence "$T/ev93-inv" --run-dir "$T/n2a.run"
VT_SEP=" ❯ tests/a.test.ts  (3 tests | 2 failed) 5ms
 FAIL  tests/a.test.ts > somma > uno > vale due (uno)
$VSEP[1/2]$VSEP
 FAIL  tests/a.test.ts > somma > due > vale due (due)
AssertionError: expected 1 to be 2 // Object.is equality
 ❯ tests/a.test.ts:7:15
$VSEP[2/2]$VSEP
      Tests  2 failed | 1 passed (3)"
ev93 "$T/ev93-sep" "$VT_SEP"
expect 1 "^rosso T1: rosso_diverso" "N2-a: un separatore chiude il gruppo (la prima intestazione resta senza corpo)" -- r93 "$T/n2a.md" --evidence "$T/ev93-sep" --run-dir "$T/n2a.run"
expect 1 "^rosso T2: dimostrato " "N2-a: dopo il separatore l'intestazione col corpo e' dimostrata" -- r93 "$T/n2a.md" --evidence "$T/ev93-sep" --run-dir "$T/n2a.run"
bash "$PC" esiti "$T/n2a.md" --evidence "$T/ev93-grp" --out "$T/n2a-es.json" >/dev/null 2>&1
expect 0 "^AssertionError: expected 1 to be 2 // Object.is equality$" "N2-a esiti (K1): la riga_errore della prima intestazione del gruppo e' il testo del corpo" -- "$FIC_PY" -c 'import json,sys; print(json.load(open(sys.argv[1],encoding="utf-8"))["test"]["T1"]["riga_errore"])' "$T/n2a-es.json"
if mutpc n2a 's/^                body = cur\["body"\]  # GRUPPO-VITEST$/                body = []/'; then
  expect 1 "^rosso T1: rosso_diverso" "controprova N2-a: senza la condivisione del corpo la prima intestazione torna rosso_diverso (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2a/plan-check.sh" rossi "$T/n2a.md" --evidence "$T/ev93-grp" --run-dir "$T/n2a.run"
else echo "FAIL [controprova N2-a: la mutazione non si applica]"; fail=$((fail+1)); fi

# N2-c: inside a span opened by ONE backtick, a backslash-escaped backtick is a literal backtick (names and paths only).
# toks seen through «plan-check.sh toccati» (the paths of ### File toccati as toks reads them)
tc93() { # <file> <lines added under ### File toccati>
  local f=$1; shift
  ADD=$(printf '%s\n' "$@") awk '{ print } /^### File toccati$/ { print ENVIRON["ADD"] }' <(spec93 "$F93" 'rosso se: `expected 1 to be 2`' '—') > "$f"
}
tc93 "$T/tc93.md" '- `modules/x/a \`b\` c.ts`' '- `` modules/x/d \`e.ts ``' '- `modules/x/C:\`' '- `modules/x/f\\` e `modules/x/g.ts`' '- `a.ts\` e `b.ts`'
expect 0 '^modules/x/a `b` c\.ts$' "N2-c toks: \`a \\\`b\\\` c\` = a \`b\` c" -- bash "$PC" toccati "$T/tc93.md"
expect 0 '^modules/x/d \\`e\.ts$' "N2-c toks: span a due backtick invariato (la barra resta)" -- bash "$PC" toccati "$T/tc93.md"
expect 0 '^modules/x/C:\\$' "N2-c toks: \`C:\\\` a fine cella resta C:\\ (lo span non si chiude con la regola nuova: lettura di oggi)" -- bash "$PC" toccati "$T/tc93.md"
expect 0 '^modules/x/f\\\\$' "N2-c toks: barra doppia (numero pari) = il backtick chiude come oggi" -- bash "$PC" toccati "$T/tc93.md"
expect 0 '^modules/x/g\.ts$' "N2-c toks: dopo la barra doppia lo span seguente si legge" -- bash "$PC" toccati "$T/tc93.md"
expect 0 '^a\.ts` e$' "N2-c toccati: \`a.ts\\\` e \`b.ts\` = quello che legge toks" -- bash "$PC" toccati "$T/tc93.md"
refute '^b\.ts$' "N2-c toccati: nessun b.ts (la regex del vecchio parser lo dava)" -- bash "$PC" toccati "$T/tc93.md"
expect 0 '^modules/app/apps/admin/tests/a\.test\.ts$' "N2-c toccati: i percorsi senza ::nome" -- bash "$PC" toccati "$T/tc93.md"
# the name of the test (file column) with `\``: the vitest name has the backticks
VT_ESC=" ❯ tests/a.test.ts  (1 test | 1 failed) 5ms
 FAIL  tests/a.test.ts > gruppo > rifiuta \`..\` nel percorso
AssertionError: expected 200 to be 404 // Object.is equality
 ❯ tests/a.test.ts:5:3
$VSEP[1/1]$VSEP
      Tests  1 failed (1)"
ev93 "$T/ev93-esc" "$VT_ESC"
spec93 '`modules/app/apps/admin/tests/a.test.ts::gruppo > rifiuta \`..\` nel percorso` (nuovo)' 'rosso se: `expected 200 to be 404`' '—' > "$T/n2c-nome.md"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:5 " "N2-c: nome con \\\`..\\\` nella colonna file = dimostrato (1.9.2: verde)" -- r93 "$T/n2c-nome.md" --evidence "$T/ev93-esc" --run-dir "$T/n2c.run"
expect 0 "^AVVISO: riga [0-9]+: un backtick preceduto dalla barra rovescia .*«[^»]*gruppo > rifiuta \`..\` nel percorso" "N2-c lint2: colonna file con \\\` = AVVISO code_escape con lo span letto" -- bash "$PC" lint2 "$T/n2c-nome.md"
refute "^VIOLAZIONE" "N2-c lint2: colonna file con \\\` = nessuna VIOLAZIONE" -- bash "$PC" lint2 "$T/n2c-nome.md"
if mutpc n2cesc 's/^        if s\[i\] == "`" and esc and j == i + 1:  # ESC-LETTERALE$/        if False:/'; then
  expect 1 "^rosso T1: verde " "controprova N2-c: con esc ignorato il nome torna verde (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2cesc/plan-check.sh" rossi "$T/n2c-nome.md" --evidence "$T/ev93-esc" --run-dir "$T/n2c.run"
else echo "FAIL [controprova N2-c esc: la mutazione non si applica]"; fail=$((fail+1)); fi
# Strings and data-test: the two readings differ = VIOLAZIONE str_escape
{ spec93 "$F93" 'rosso se: `expected 1 to be 2`' '—'; printf '%s\n' '### Stringhe e data-test' '| azione | tipo | valore |' '|---|---|---|' '| aggiunge | stringa | `Titolo \`x\` qui` |'; } > "$T/n2c-str.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: backtick preceduto dalla barra rovescia dentro uno span di codice di Stringhe e data-test" "N2-c lint2: \\\` in Stringhe e data-test = VIOLAZIONE str_escape" -- bash "$PC" lint2 "$T/n2c-str.md"
if mutpc n2cstr 's/^            if c\[2:3\] and codes(c\[2\], False) != codes(c\[2\]):  # STR-ESCAPE$/            if False:/'; then
  expect 0 "^lint2: OK" "controprova N2-c: senza il controllo str_escape la riga di Stringhe passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2cstr/plan-check.sh" lint2 "$T/n2c-str.md"
else echo "FAIL [controprova N2-c str_escape: la mutazione non si applica]"; fail=$((fail+1)); fi
# the same rule on the «verificato» cell (the waiver column): \` inside its code span = VIOLAZIONE str_escape (1.9.3, review)
{ spec93 "$F93" 'rosso se: `expected 1 to be 2`' '—'; printf '%s\n' '### Stringhe e data-test' '| azione | tipo | valore | verificato |' '|---|---|---|---|' '| toglie | stringa | `Scaduto` | `modules/app/apps/admin/tests/a\`b.test.ts` — riscritto dal flusso X |'; } > "$T/n2c-strv.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: backtick preceduto dalla barra rovescia dentro uno span di codice di Stringhe e data-test" "N2-c lint2: \\\` nella cella verificato = VIOLAZIONE str_escape" -- bash "$PC" lint2 "$T/n2c-strv.md"
if mutpc n2cstrv 's/^                    if codes(vs\[0\], False) != codes(vs\[0\]):  # STR-ESCAPE (verificato)$/                    if False:/'; then
  # a positive marker of a normal run too (1.9.3, review): a mutant that crashes prints no VIOLAZIONE either, so the
  # later check of the same row (the string still asserted elsewhere) must still answer
  expect 1 "^VIOLAZIONE: riga [0-9]+: stringa Scaduto tolto dal piano" "controprova N2-c verificato: il mutante finisce come un run normale (gli altri controlli della stessa riga, exit 1)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2cstrv/plan-check.sh" lint2 "$T/n2c-strv.md"
  refute "backtick preceduto dalla barra rovescia" "controprova N2-c: senza il controllo str_escape sulla cella verificato la riga passa senza la VIOLAZIONE (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2cstrv/plan-check.sh" lint2 "$T/n2c-strv.md"
else echo "FAIL [controprova N2-c str_escape verificato: la mutazione non si applica]"; fail=$((fail+1)); fi
# assertion and mutation cells: the two readings differ = VIOLAZIONE text_escape (the value used stays the old reading)
MUT93='`modules/app/apps/admin/utils/somma.ts` · `somma` · `return 0` → `return 1` · rosso se: `expected 1 to be 2`'
spec93 "$F93" 'rosso se: `x\` and `y`' '—' > "$T/n2c-as.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: backtick preceduto dalla barra rovescia dentro uno span di codice della cella asserzione o mutazione" "N2-c lint2: colonna asserzione con \`x\\\` and \`y\` = VIOLAZIONE text_escape" -- bash "$PC" lint2 "$T/n2c-as.md"
spec93 "$F93" 'rosso se: la somma' '`modules/app/apps/admin/utils/somma.ts` · `somma` · `return 0` → `return 1` · rosso se: `a \`b\` c`' > "$T/n2c-mr.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: backtick preceduto dalla barra rovescia" "N2-c lint2: \\\` nel rosso se della mutazione = VIOLAZIONE text_escape" -- bash "$PC" lint2 "$T/n2c-mr.md"
spec93 "$F93" 'rosso se: la somma' '`modules/app/apps/admin/utils/somma.ts` · `somma` · `\` → `/` · rosso se: `expected 1 to be 2`' > "$T/n2c-bs.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: backtick preceduto dalla barra rovescia" "N2-c lint2: mutazione \`\\\` → \`/\` = VIOLAZIONE text_escape (falso positivo voluto)" -- bash "$PC" lint2 "$T/n2c-bs.md"
spec93 "$F93" 'rosso se: la somma' '`modules/app/apps/admin/utils/somma.ts` · `somma` · `` \ `` → `/` · rosso se: `expected 1 to be 2`' > "$T/n2c-bs2.md"
refute "^VIOLAZIONE" "N2-c lint2: mutazione \`\` \\ \`\` → \`/\` (span doppio) = nessuna VIOLAZIONE" -- bash "$PC" lint2 "$T/n2c-bs2.md"
bash "$PC" gen "$T/n2c-bs2.md" --run-dir "$T/n2c-bs2.run" >/dev/null 2>&1
expect 0 '^\\ /$' "N2-c gen: lo span doppio dà cerca = \\ e sostituisci = /" -- "$FIC_PY" -c 'import json,sys; m=json.load(open(sys.argv[1],encoding="utf-8"))[0]["mutazione"]; print(m["cerca"], m["sostituisci"])' "$T/n2c-bs2.run/counterproof/mutations.json"
if mutpc n2ctxt 's/^            if codes(c\[3\], False) != codes(c\[3\]) or codes(c\[4\], False) != codes(c\[4\]):  # TEXT-ESCAPE$/            if False:/'; then
  refute "VIOLAZIONE: .*T1: backtick preceduto" "controprova N2-c: senza il controllo text_escape la colonna asserzione passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2ctxt/plan-check.sh" lint2 "$T/n2c-as.md"
else echo "FAIL [controprova N2-c text_escape: la mutazione non si applica]"; fail=$((fail+1)); fi
# plan-check.sh attesi <spec> <Tn>: testi_attesi, one per line, spaces compressed (run-phase.sh D3-TESTO reads it)
spec93 "$F93" 'rosso se: `expected 1 to be 2` o `uno   due`' '—' "| T2 | RF1 | $F93B | rosso se: la somma | $MUT93 |
| T3 | RF1 | $F93B | rosso se: \`a \\| b\` | — |" > "$T/n2c-att.md"
expect 0 '^expected 1 to be 2 uno due $' "N2-c attesi: i testi fra backtick dell'asserzione, spazi compressi" -- sh -c 'bash "$1" attesi "$2" T1 | tr "\n" " "' _ "$PC" "$T/n2c-att.md"
expect 0 '^expected 1 to be 2$' "N2-c attesi: senza testi nell'asserzione, il rosso se della mutazione" -- bash "$PC" attesi "$T/n2c-att.md" T2
expect 0 '^a \| b$' "N2-c attesi: \\| nella cella (cells) = una barra nel testo" -- bash "$PC" attesi "$T/n2c-att.md" T3
expect 1 "-" "N2-c attesi: Tn assente = uscita 1" -- bash "$PC" attesi "$T/n2c-att.md" T9
# code_paths (N2-c.5) through basis of a ring 2: the L6 cited paths (fences skipped, double-backtick spans read) and the
# "Interfaccia per:" line of ring 1 (a line the two readings read differently = STALE with iface_unreadable)
G3="$T/cat93"; mkdir -p "$G3/src" "$G3/x" "$G3/wf"
(cd "$G3" && git init -q . && git config user.email t@t && git config user.name t && git config core.autocrlf false \
  && printf 'x1\n' > src/x.py && printf 'a1\n' > x/a.ts && git add -A && git commit -qm init)
printf '*\n' > "$G3/wf/.gitignore"   # 1.9.3 (S4): the specs and run dirs outside the code (closed checks the code)
printf '%s\n' "# Madre" "Figlie: spec-n-1-a, spec-n-2-b" "## Requisiti funzionali" "### RF1 — uno" "### RF2 — due" > "$G3/wf/spec-n.md"
printf '%s\n' "# Figlia" "Dipende da: nessuno" 'Interfaccia per: `src/x.py` — api' "## Requisiti funzionali" "1. RF1 — testo" \
  "## Piano di implementazione" "Plan status: APPROVED" '1. Cambia `src/x.py`.' > "$G3/wf/spec-n-1-a.md"
printf '%s\n' "# Figlia" "Dipende da: spec-n-1-a" "Interfaccia per: nessuna" "## Requisiti funzionali" "1. RF2 — testo" \
  "## Piano di implementazione" "Plan status: APPROVED" "Superfici a rischio: nessuna" '1. Usa `` x/a.ts `` e `src/z.py`.' \
  '```js' 'const s = `${a}\`b` + `x/q.ts`' '```' > "$G3/wf/spec-n-2-b.md"
B3="$G3/wf/spec-n-2-b.md" R3="$G3/wf/spec-n-1-a.run"
apr93() { local c; c=$(env MAAT_ROOT="$PLUGIN_DIR" PLAN_CHECK_ROOT="$G3" ${2:+"FIC_DRIVER_PY=$DRV_REAL"} bash "${2:-$PC}" basis "$1" | sed -n 's/^Basis: //p'); sed -i "/^Approved basis:/d; s/^Superfici a rischio: .*/&\nApproved basis: $c/" "$1"; }
bs93() { env PLAN_CHECK_ROOT="$G3" bash "${2:-$PC}" basis "$1"; }
apr93 "$B3"   # ring 1 open: no interfaccia recorded
mkdir -p "$R3/log"
SN3="base $(git -C "$G3" rev-parse HEAD) · tree $(cd "$G3" && bash "$HERE/review-surface.sh" tree)"   # S4: a real snapshot
printf '%s\n' "## Review implementazione" "Review status: APPROVED" "Feature status: IMPLEMENTED" "Reviewed snapshot: $SN3" \
  "Finalize: IMPLEMENTED — snapshot $(printf '%s' "$SN3" | sha256sum | cut -c1-12) — firmato · $(date -u +%Y-%m-%dT%H:%M:%SZ)" "" "Scope:" "src/x.py" >> "$G3/wf/spec-n-1-a.md"
(cd "$G3" && git add -A && git write-tree) > "$R3/log/02-implement.post-tree"
printf 'src/x.py\n' > "$R3/touched.txt"
expect 0 "^Catena: anello 2/2 di spec-n · precedente spec-n-1-a \(chiuso\)$" "N2-c code_paths: la catena di prova ha l'anello 1 chiuso" -- bs93 "$B3"
expect 0 "^Status: FRESH$" "N2-c code_paths: piano di k con recinto (backtick e \\\` dentro) e span doppio = FRESH come la 1.9.2" -- bs93 "$B3"
printf 'x/a.ts\n' > "$R3/touched.txt"
expect 0 "^Status: STALE \(touched: x/a.ts\)$" "N2-c code_paths: lo span doppio \`\` x/a.ts \`\` e' letto (P contiene x/a.ts)" -- bs93 "$B3"
printf 'src/x.py\n' > "$R3/touched.txt"
if mutpc n2cdbl 's/^        if codes(l) != codes(l, False):  # CODE-PATHS-RIFIUTO$/        if "``" in l or codes(l) != codes(l, False):/'; then
  expect 0 "^Status: STALE \(touched\)$" "controprova N2-c: col rifiuto degli span a due backtick il piano con span doppio torna STALE (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" PLAN_CHECK_ROOT="$G3" FIC_DRIVER_PY="$DRV_REAL" bash "$T/pcm-n2cdbl/plan-check.sh" basis "$B3"
else echo "FAIL [controprova N2-c span doppio: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc n2crec "s/awk -F'\\\\t' '\$2 == \"plan\" \&\& \$3 == 0' | full_line | code_paths/awk -F'\\\\t' '\$2 == \"plan\"' | full_line | code_paths/"; then
  expect 0 "^Status: STALE \(touched\)$" "controprova N2-c: senza saltare i recinti la riga di template literal rende il piano STALE (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" PLAN_CHECK_ROOT="$G3" FIC_DRIVER_PY="$DRV_REAL" bash "$T/pcm-n2crec/plan-check.sh" basis "$B3"
else echo "FAIL [controprova N2-c recinti: la mutazione non si applica]"; fail=$((fail+1)); fi
apr93 "$B3"   # ring 1 closed: the interfaccia is recorded
expect 0 "^Basis: .* · interfaccia [0-9a-f]{12}$" "N2-c code_paths: riga Interfaccia per: normale = impronta come oggi" -- bs93 "$B3"
expect 0 "^Status: FRESH$" "N2-c code_paths: riapprovata con l'interfaccia = FRESH" -- bs93 "$B3"
sed -i 's/^Interfaccia per: .*/Interfaccia per: `a \\` b` e `x\/y.ts`/' "$G3/wf/spec-n-1-a.md"
if mutpc n2cifc 's/^        if codes(l) != codes(l, False):  # CODE-PATHS-RIFIUTO$/        if False:/'; then
  apr93 "$B3" "$T/pcm-n2cifc/plan-check.sh"   # approved as the mutant reads it: only the unreadable line differs
  expect 0 "^Status: STALE \(interfaccia: la riga \"Interfaccia per:\" non si legge" "N2-c code_paths: Interfaccia per: con \`a \\\` b\` = STALE iface_unreadable" -- bs93 "$B3"
  expect 0 "^Status: FRESH$" "controprova N2-c: senza l'exit 1 di code_paths la riga illeggibile da' FRESH (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" PLAN_CHECK_ROOT="$G3" FIC_DRIVER_PY="$DRV_REAL" bash "$T/pcm-n2cifc/plan-check.sh" basis "$B3"
else echo "FAIL [controprova N2-c interfaccia: la mutazione non si applica]"; fail=$((fail+1)); fi
grep -q '^Interfaccia per: `a \\` b` e `x/y.ts`$' "$G3/wf/spec-n-1-a.md" && pass=$((pass+1)) || { echo "FAIL [N2-c code_paths: la fixture non ha la riga illeggibile]"; fail=$((fail+1)); }

# N2-b: the twin of a proven Tn (a describe matrix: same code, same positions, red on the text of Tn) is not a conflict.
# vtb <header> <body lines…>: one FAIL block; vtl <n failed> <blocks…>: the log with the summary
vtb() { local h=$1; shift; printf ' FAIL  tests/a.test.ts > %s\n' "$h"; [ $# -eq 0 ] || printf '%s\n' "$@"; printf '%s[x/x]%s\n' "$VSEP" "$VSEP"; }
vth() { printf ' FAIL  tests/a.test.ts > %s
' "$1"; }   # a header of a group (no body, no separator)
vtl() { local n=$1; shift; printf ' ❯ tests/a.test.ts  (%s tests | %s failed) 5ms\n' "$((n + 1))" "$n"; printf '%s' "$@"; printf '      Tests  %s failed | 1 passed (%s)\n' "$n" "$((n + 1))"; }
AS2='AssertionError: expected 1 to be 2 // Object.is equality'
L7=' ❯ tests/a.test.ts:7:15'
spec93 "$F93" 'rosso se: `expected 1 to be 2`' '—' > "$T/n2b.md"
ev93 "$T/ev93-tw" "$VT_GRP"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "N2-b: T1 dimostrato sulla matrice uno/due" -- r93 "$T/n2b.md" --evidence "$T/ev93-tw" --run-dir "$T/n2b.run"
expect 0 "^gemello: tests/a.test.ts > somma > due > vale due \(due\) — gemello di T1 \(stesso codice: posizioni del rosso 7; rosso sul suo testo\): non è un conflitto$" "N2-b: il blocco della variante due e' un gemello di T1" -- r93 "$T/n2b.md" --evidence "$T/ev93-tw" --run-dir "$T/n2b.run"
refute "^conflitto:" "N2-b: il gemello non e' un conflitto" -- r93 "$T/n2b.md" --evidence "$T/ev93-tw" --run-dir "$T/n2b.run"
expect 0 '^\{"T1": \["tests/a.test.ts > somma > due > vale due \(due\)"\]\}$' "N2-b: rossi.json gemelli = {T1: [id]}" -- "$FIC_PY" -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1],encoding="utf-8"))["gemelli"]))' "$T/n2b.run/test-red/rossi.json"
# the cases that stay a conflict (exit 1, a «conflitto:» line)
n2bc() { # <case> <description> <plan> <log>
  ev93 "$T/ev93-c$1" "$4"
  expect 1 "^conflitto: tests/a.test.ts > " "N2-b resta conflitto ($1): $2" -- r93 "$3" --evidence "$T/ev93-c$1" --run-dir "$T/n2b.run"
  refute "^gemello:" "N2-b nessun gemello ($1): $2" -- r93 "$3" --evidence "$T/ev93-c$1" --run-dir "$T/n2b.run"
}
n2bc 1 "corpo proprio, stesso testo, posizione :9 invece di :7" "$T/n2b.md" "$(vtl 2 "$(vtb 'somma > uno > vale due (uno)' "$AS2" "$L7")
" "$(vtb 'somma > due > vale due (due)' "$AS2" ' ❯ tests/a.test.ts:9:15')
")"
n2bc 2 "stessa posizione, messaggio senza il testo di T1" "$T/n2b.md" "$(vtl 2 "$(vtb 'somma > uno > vale due (uno)' "$AS2" "$L7")
" "$(vtb 'somma > due > vale due (due)' 'TypeError: x is not a function' "$L7")
")"
spec93 '`modules/app/apps/admin/tests/a.test.ts::somma > uno > a > vale due (uno)` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/n2b-c3.md"
n2bc 3 "due describe con sostituzioni diverse (uno→due, a→b)" "$T/n2b-c3.md" "$(vtl 2 "$(vth 'somma > uno > a > vale due (uno)')
" "$(vtb 'somma > due > b > vale due (due)' "$AS2" "$L7")
")"
n2bc 4 "differenza solo nella foglia" "$T/n2b.md" "$(vtl 2 "$(vth 'somma > uno > vale due (uno)')
" "$(vtb 'somma > uno > vale tre (uno)' "$AS2" "$L7")
")"
n2bc 5 "helper: cornici [3, 10] e [3, 14]" "$T/n2b.md" "$(vtl 2 "$(vtb 'somma > uno > vale due (uno)' "$AS2" ' ❯ tests/a.test.ts:3:5' ' ❯ tests/a.test.ts:10:3')
" "$(vtb 'somma > due > vale due (due)' "$AS2" ' ❯ tests/a.test.ts:3:5' ' ❯ tests/a.test.ts:14:3')
")"
spec93 "$F93" 'rosso se: `expected 5 to be 6`' '—' > "$T/n2b-c6.md"
n2bc 6 "T1 rosso_diverso: il gemello non e' adottato" "$T/n2b-c6.md" "$VT_GRP"
spec93 '`modules/app/apps/admin/tests/a.test.ts::somma uno vale due (uno)` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/n2b-c7.md"
n2bc 7 "nome di T1 nella forma -t (senza « > »)" "$T/n2b-c7.md" "$VT_GRP"
spec93 "$F93" 'rosso se: `expected 1 to be 2`' '—' "| T2 | RF1 | \`modules/app/apps/admin/tests/a.test.ts::somma > tre > vale due (tre)\` (nuovo) | rosso se: \`expected 1 to be 2\` | — |" > "$T/n2b-c8.md"
n2bc 8 "due righe del piano che potrebbero adottare lo stesso blocco" "$T/n2b-c8.md" "$(vtl 3 "$(vth 'somma > uno > vale due (uno)')
" "$(vth 'somma > tre > vale due (tre)')
" "$(vtb 'somma > due > vale due (due)' "$AS2" "$L7")
")"
spec93 "$F93" 'rosso se: `expected 1 to be 2` o `toBe(2)`' '—' > "$T/n2b-c9.md"
n2bc 9 "corpo proprio TypeError, testo di T1 solo nella cornice di codice" "$T/n2b-c9.md" "$(vtl 2 "$(vtb 'somma > uno > vale due (uno)' "$AS2" "$L7" '      5|   it("vale due", () => {' '      7|   expect(f()).toBe(2)' '       |               ^')
" "$(vtb 'somma > due > vale due (due)' 'TypeError: f is not a function' "$L7" '      7|   expect(f()).toBe(2)' '       |               ^')
")"
# real vitest projects (|web| and |node|, the same segments): both target of T1 as before, no twin
VT_PRJ=$(printf '%s\n' ' ❯ |web| tests/a.test.ts  (1 test | 1 failed) 5ms' ' ❯ |node| tests/a.test.ts  (1 test | 1 failed) 5ms' \
  ' FAIL  |web| tests/a.test.ts > somma > uno > vale due (uno)' "$AS2" "$L7" "$VSEP[1/2]$VSEP" \
  ' FAIL  |node| tests/a.test.ts > somma > uno > vale due (uno)' "$AS2" "$L7" "$VSEP[2/2]$VSEP" '      Tests  2 failed (2)')
ev93 "$T/ev93-prj" "$VT_PRJ"
expect 0 "^rosso T1: dimostrato " "N2-b: progetti veri di vitest, entrambi i blocchi target di T1 come prima" -- r93 "$T/n2b.md" --evidence "$T/ev93-prj" --run-dir "$T/n2b.run"
refute "^gemello:" "N2-b: progetti veri di vitest, nessuna riga gemello" -- r93 "$T/n2b.md" --evidence "$T/ev93-prj" --run-dir "$T/n2b.run"
if mutpc n2b 's/^                if len(cand) == 1:  # GEMELLO-ADOTTATO$/                if False:/'; then
  expect 1 "^conflitto: tests/a.test.ts > somma > due > vale due \(due\) — " "controprova N2-b: senza l'adozione del gemello torna il conflitto (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2b/plan-check.sh" rossi "$T/n2b.md" --evidence "$T/ev93-tw" --run-dir "$T/n2b.run"
else echo "FAIL [controprova N2-b: la mutazione non si applica]"; fail=$((fail+1)); fi

# N2-d: the code frame vitest prints around the failure is not the text of the error (verdict, vitest only)
VT_FR=$(printf '%s\n' ' ❯ tests/a.test.ts  (1 test | 1 failed) 5ms' ' FAIL  tests/a.test.ts > somma > uno > vale due (uno)' \
  'TypeError: f is not a function' ' ❯ tests/a.test.ts:7:12' '      5|   it("vale due", () => {' '      7|   expect(f()).toBe(1)' \
  '       |            ^' "$VSEP[1/1]$VSEP" '      Tests  1 failed (1)')
ev93 "$T/ev93-fr" "$VT_FR"
spec93 "$F93" 'rosso se: `toBe(1)`' '—' > "$T/n2d-src.md"
expect 1 "^rosso T1: rosso_diverso modules/app/apps/admin/tests/a.test.ts:7 — rosso, ma il testo dichiarato compare solo nelle righe di sorgente che vitest stampa attorno al rosso \(toBe\(1\)\)" "N2-d: testo dichiarato solo nella cornice di codice = rosso_diverso red_frame_only (1.9.2: dimostrato)" -- r93 "$T/n2d-src.md" --evidence "$T/ev93-fr" --run-dir "$T/n2d.run"
spec93 "$F93" 'rosso se: `f is not a function`' '—' > "$T/n2d-err.md"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "N2-d: testo dell'errore = dimostrato, posizione dal corpo intero" -- r93 "$T/n2d-err.md" --evidence "$T/ev93-fr" --run-dir "$T/n2d.run"
VT_FR2=$(printf '%s\n' ' ❯ tests/a.test.ts  (1 test | 1 failed) 5ms' ' FAIL  tests/a.test.ts > somma > uno > vale due (uno)' \
  "$AS2" "$L7" '      7|   expect(somma(1, 1)).toBe(2)' '       |                       ^' "$VSEP[1/1]$VSEP" '      Tests  1 failed (1)')
ev93 "$T/ev93-fr2" "$VT_FR2"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "N2-d: AssertionError con la cornice, testo dell'errore = dimostrato (non regredisce)" -- r93 "$T/n2b.md" --evidence "$T/ev93-fr2" --run-dir "$T/n2d.run"
refute "toBe\(2\)" "N2-d: il messaggio della riga rosso non porta la cornice" -- r93 "$T/n2b.md" --evidence "$T/ev93-fr2" --run-dir "$T/n2d.run"
# a probe whose expected text is only in the frame: no limite_dimostrato
{ spec93 "$F93" 'rosso se: `f is not a function`' '—'; printf '%s\n' "- ⚠️ Rischio da verificare in test-red: f non regge — sonda: T1 — decisione: $KR — se vera: «TroppoProfondo»"; } > "$T/n2d-sonda.md"
VT_FR3=${VT_FR/expect(f()).toBe(1)/expect(f()).toBe(TroppoProfondo)}
ev93 "$T/ev93-fr3" "$VT_FR3"
regrip2 "$T/n2d-s.run" $KR
expect 0 "^rosso T1: dimostrato " "N2-d: sonda col testo atteso solo nella cornice = nessun limite_dimostrato" -- r93 "$T/n2d-sonda.md" --evidence "$T/ev93-fr3" --run-dir "$T/n2d-s.run"
# JUnit (pytest): the > and E lines are the text pytest prints for the assertion: untouched
JU_PYT='<testcase classname="tests.test_calc" name="test_somma"><failure message="assert 0 == 1">&gt;       assert f() == 1
E       assert 0 == 1
tests/test_calc.py:4: AssertionError</failure></testcase>'
mkev "$T/ev93-ju" "$JU_PYT" FAIL " ✓ tests/fmt.test.ts  (1 test) 3ms" PASS
spec93 '`modules/api/tests/test_calc.py::test_somma`' 'rosso se: `assert 0 == 1`' '—' > "$T/n2d-ju.md"
expect 0 "^rosso T1: dimostrato modules/api/tests/test_calc.py:4 " "N2-d: JUnit (pytest) con le righe > ed E = dimostrato come prima" -- r93 "$T/n2d-ju.md" --evidence "$T/ev93-ju" --run-dir "$T/n2d.run"
if mutpc n2d 's/^        msg = senza_cornice(raw) if cornice else nrm(raw)  # CORNICE-VT$/        msg = nrm(raw)/'; then
  expect 0 "^rosso T1: dimostrato " "controprova N2-d: con nrm del corpo intero il testo della cornice torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-n2d/plan-check.sh" rossi "$T/n2d-src.md" --evidence "$T/ev93-fr" --run-dir "$T/n2d.run"
else echo "FAIL [controprova N2-d: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.4 (A): a vitest name that no case of the log carries, next to similar reds of its file no T claims (the last
#    segment equal to the vitest leaf of the name, or «<leaf> (<something>)") = nome_non_attribuito, with the name to write ──
F94='`modules/app/apps/admin/tests/a.test.ts::vale due` (nuovo)'
spec93 "$F94" 'rosso se: `expected 1 to be 2`' '—' > "$T/a94.md"
ev93 "$T/ev94-ia" "$(vtl 1 "$(vtb 'somma > uno > vale due (x)' "$AS2" "$L7")
")"
expect 1 "^rosso T1: nome_non_attribuito — nessun caso del log è attribuito a «vale due» .*rossi nel suo file con nomi simili: tests/a.test.ts > somma > uno > vale due \(x\) — se il test è uno di questi, nominalo come lo stampa vitest: «modules/app/apps/admin/tests/a.test.ts::somma > uno > vale due \(x\)»" "1.9.4 A (ii-a): it.each (x non e' un describe), nome di sola foglia = nome_non_attribuito col nome da scrivere (1.9.3: verde)" -- r93 "$T/a94.md" --evidence "$T/ev94-ia" --run-dir "$T/a94.run"
expect 1 "^rossi: esito=STOP — T1: nessun caso del log è attribuito a «vale due»" "1.9.4 A (ii-a): il riassunto comincia col rimedio" -- r93 "$T/a94.md" --evidence "$T/ev94-ia" --run-dir "$T/a94.run"
refute "^conflitto:" "1.9.4 A (ii-a): il blocco preso in carico non e' un conflitto" -- r93 "$T/a94.md" --evidence "$T/ev94-ia" --run-dir "$T/a94.run"
expect 0 '^\{"T1": \["tests/a.test.ts > somma > uno > vale due \(x\)"\]\}$' "1.9.4 A (ii-a): rossi.json non_attribuiti = {T1: [cid]}" -- "$FIC_PY" -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1],encoding="utf-8"))["non_attribuiti"]))' "$T/a94.run/test-red/rossi.json"
# (ii-b) with B switched off: a copy of nomi_test.py without RELAZIONE-VARIANTE (NOMI_TEST_PY)
sed '/^    if varianti and segmenti is not None and _variante(P, C) is not None:   # RELAZIONE-VARIANTE$/,+1d' "$HERE/nomi_test.py" > "$T/nomi-senza-b.py"
NT_SENZA_B=$(cygpath -m "$T/nomi-senza-b.py" 2>/dev/null || printf '%s' "$T/nomi-senza-b.py")
cmp -s "$HERE/nomi_test.py" "$T/nomi-senza-b.py" && { echo "FAIL [1.9.4: la copia di nomi_test.py senza RELAZIONE-VARIANTE non e' cambiata]"; fail=$((fail+1)); }
expect 1 "^rosso T1: nome_non_attribuito — .*rossi nel suo file con nomi simili: tests/a.test.ts > somma > uno > vale due \(uno\); tests/a.test.ts > somma > due > vale due \(due\) — .*«modules/app/apps/admin/tests/a.test.ts::somma > uno > vale due \(uno\)»" "1.9.4 A (ii-b): matrice uno/due con intestazioni raggruppate, nome di sola foglia, B spento = nome_non_attribuito con due cid" -- env NOMI_TEST_PY="$NT_SENZA_B" bash "$PC" rossi "$T/a94.md" --evidence "$T/ev93-grp" --run-dir "$T/a94.run"
spec93 '`modules/app/apps/admin/tests/a.test.ts::somma > vale due` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/a94-c.md"
ev93 "$T/ev94-ic" "$(vtl 1 "$(vtb 'altro > vale due' "$AS2" "$L7")
")"
expect 1 "^rosso T1: nome_non_attribuito — .*«modules/app/apps/admin/tests/a.test.ts::altro > vale due»" "1.9.4 A (ii-c): la stessa foglia in un altro describe, senza la riga verde = nome_non_attribuito (la foglia vitest, non quella del file)" -- r93 "$T/a94-c.md" --evidence "$T/ev94-ic" --run-dir "$T/a94.run"
if mutpc fva 's/simile_vt(b\["segs"\]\[-1\], leaf_vt)\]  # SIMILE-FOGLIA-VT$/simile_vt(b["segs"][-1], leaf)]  # SIMILE-FOGLIA-VT/'; then
  expect 1 "^rosso T1: verde " "controprova 1.9.4 A (ii-c): con la foglia del file («somma > vale due») A non scatta (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-fva/plan-check.sh" rossi "$T/a94-c.md" --evidence "$T/ev94-ic" --run-dir "$T/a94.run"
else echo "FAIL [controprova 1.9.4 A foglia vitest: la mutazione non si applica]"; fail=$((fail+1)); fi
spec93 '`modules/app/apps/admin/tests/a.test.ts::pathname > vale due` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/a94-d.md"
ev93 "$T/ev94-id" "$(vtl 2 "$(vth 'pathname > uno > vale due (uno)')
" "$(vtb 'pathname > due > vale due (due)' "$AS2" "$L7")
")"
expect 1 "^rosso T1: nome_non_attribuito — .*«modules/app/apps/admin/tests/a.test.ts::pathname > uno > vale due \(uno\)»" "1.9.4 A (ii-d): describe esterno senza quello della variante, senza il record dell'intero file (1.9.5: B lo chiede) = nome_non_attribuito col nome da scrivere" -- r93 "$T/a94-d.md" --evidence "$T/ev94-id" --run-dir "$T/a94.run"
bash "$PC" esiti "$T/a94.md" --evidence "$T/ev94-ia" --out "$T/a94-es.json" > "$T/a94-es.out" 2>&1
expect 0 "^esito T1: nome_non_attribuito$" "1.9.4 A (iii): esiti = nome_non_attribuito, mai verde" -- cat "$T/a94-es.out"
expect 0 "^nome_non_attribuito \|\|$" "1.9.4 A (iii): esiti JSON esito nome_non_attribuito e riga_errore vuota" -- "$FIC_PY" -c 'import json,sys; t=json.load(open(sys.argv[1],encoding="utf-8"))["test"]["T1"]; print(t["esito"], "|%s|" % t["riga_errore"])' "$T/a94-es.json"
ev93 "$T/ev94-iva" "$(printf '%s\n' ' ✓ tests/a.test.ts  (1 test) 5ms' '      Tests  1 passed (1)')"
expect 1 "^rosso T1: verde " "1.9.4 A (iv-a): nessun blocco FAIL nel file = verde (STOP red_green), invariato" -- r93 "$T/a94.md" --evidence "$T/ev94-iva" --run-dir "$T/a94.run"
# the guards of the strictness of A: green with and without A, red with their mutant
ev93 "$T/ev94-ivb" "$(vtl 1 "$(vtb 'somma > vale tre' "$AS2" "$L7")
")"
expect 1 "^rosso T1: verde " "1.9.4 A (iv-b): un rosso estraneo nello stesso file = T1 verde" -- r93 "$T/a94.md" --evidence "$T/ev94-ivb" --run-dir "$T/a94.run"
expect 1 "^conflitto: tests/a.test.ts > somma > vale tre — " "1.9.4 A (iv-b): il rosso estraneo resta un conflitto" -- r93 "$T/a94.md" --evidence "$T/ev94-ivb" --run-dir "$T/a94.run"
if mutpc simt 's/^    return s == f or re.fullmatch(.*  # SIMILE$/    return True/'; then
  expect 1 "^rosso T1: nome_non_attribuito" "controprova 1.9.4 A (iv-b): con simile sempre vero il rosso estraneo diventa nome_non_attribuito (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-simt/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-ivb" --run-dir "$T/a94.run"
else echo "FAIL [controprova 1.9.4 A simile: la mutazione non si applica]"; fail=$((fail+1)); fi
ev93 "$T/ev94-ivc" "$(vtl 1 "$(vtb 'somma > vale due volte' "$AS2" "$L7")
")"
expect 1 "^rosso T1: verde " "1.9.4 A (iv-c): un prefisso con lo spazio (vale due volte) non e' simile = T1 verde (D1-bis)" -- r93 "$T/a94.md" --evidence "$T/ev94-ivc" --run-dir "$T/a94.run"
expect 1 "^conflitto: tests/a.test.ts > somma > vale due volte — " "1.9.4 A (iv-c): il prefisso resta un conflitto" -- r93 "$T/a94.md" --evidence "$T/ev94-ivc" --run-dir "$T/a94.run"
if mutpc simp 's/^    return s == f or re.fullmatch(.*  # SIMILE$/    return s == f or s.startswith(f + " ")/'; then
  expect 1 "^rosso T1: nome_non_attribuito" "controprova 1.9.4 A (iv-c): con la forma della proposta (prefisso + spazio) il prefisso diventa nome_non_attribuito (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-simp/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-ivc" --run-dir "$T/a94.run"
else echo "FAIL [controprova 1.9.4 A prefisso: la mutazione non si applica]"; fail=$((fail+1)); fi
spec93 "$F94" 'rosso se: `expected 1 to be 2`' '—' "| T2 | RF1 | \`modules/app/apps/admin/tests/a.test.ts::somma > vale due (x)\` (nuovo) | rosso se: \`expected 1 to be 2\` | — |" > "$T/a94-ivd.md"
ev93 "$T/ev94-ivd" "$(vtl 1 "$(vtb 'somma > vale due (x)' "$AS2" "$L7")
")"
expect 1 "^rosso T1: verde " "1.9.4 A (iv-d): il blocco simile reclamato da un T successivo = T1 resta verde" -- r93 "$T/a94-ivd.md" --evidence "$T/ev94-ivd" --run-dir "$T/a94.run"
expect 1 "^rosso T2: dimostrato " "1.9.4 A (iv-d): T2 dimostrato sul suo blocco" -- r93 "$T/a94-ivd.md" --evidence "$T/ev94-ivd" --run-dir "$T/a94.run"
if mutpc dt '/^        q = \[b for b in q if b\["own"\] is None\]  # DOPO-TUTTI$/d'; then
  expect 1 "^rosso T1: nome_non_attribuito" "controprova 1.9.4 A (iv-d): A valutato al momento di T1 (senza DOPO-TUTTI) prende il blocco di T2 (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-dt/plan-check.sh" rossi "$T/a94-ivd.md" --evidence "$T/ev94-ivd" --run-dir "$T/a94.run"
else echo "FAIL [controprova 1.9.4 A DOPO-TUTTI: la mutazione non si applica]"; fail=$((fail+1)); fi
spec93 '`modules/app/apps/admin/tests/a.test.ts::a > works` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/a94-ivf.md"
ev93 "$T/ev94-ivf" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 5ms' '   ✓ works 1ms' '   × works 2ms' \
  ' FAIL  tests/a.test.ts > b > works' "$AS2" "$L7" "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
expect 1 "^rosso T1: verde " "1.9.4 A (iv-f): T1 verde nell'albero del file (✓ works) accanto a un rosso estraneo b > works = resta verde" -- r93 "$T/a94-ivf.md" --evidence "$T/ev94-ivf" --run-dir "$T/a94.run"
expect 0 "^1$" "1.9.4 A (iv-f): il rosso estraneo b > works resta un conflitto (uno)" -- bash -c 'bash "$1" rossi "$2" --evidence "$3" --run-dir "$4" | grep -c "^conflitto: tests/a.test.ts > b > works — "' _ "$PC" "$T/a94-ivf.md" "$T/ev94-ivf" "$T/a94.run"
refute "nominalo" "1.9.4 A (iv-f): nessun rimedio verso il rosso estraneo" -- r93 "$T/a94-ivf.md" --evidence "$T/ev94-ivf" --run-dir "$T/a94.run"
expect 0 "^esito T1: verde$" "1.9.4 A (iv-f'): lo stesso log come ingresso di D3-A: esiti = verde" -- bash "$PC" esiti "$T/a94-ivf.md" --evidence "$T/ev94-ivf" --out "$T/a94-ivf.json"
if mutpc fvt 's/^                if q and not vis:  # VERDE-NELL-ALBERO$/                if q:/'; then
  expect 1 "^rosso T1: nome_non_attribuito" "controprova 1.9.4 A (iv-f): senza VERDE-NELL-ALBERO il T verde diventa nome_non_attribuito col rimedio sbagliato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-fvt/plan-check.sh" rossi "$T/a94-ivf.md" --evidence "$T/ev94-ivf" --run-dir "$T/a94.run"
  expect 0 "^esito T1: nome_non_attribuito$" "controprova 1.9.4 A (iv-f'): senza VERDE-NELL-ALBERO esiti da' nome_non_attribuito (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-fvt/plan-check.sh" esiti "$T/a94-ivf.md" --evidence "$T/ev94-ivf" --out "$T/a94-ivf.json"
else echo "FAIL [controprova 1.9.4 A VERDE-NELL-ALBERO: la mutazione non si applica]"; fail=$((fail+1)); fi
{ spec93 "$F94" 'rosso se: `expected 1 to be 2`' '—'; printf '%s\n' "- ⚠️ Rischio da verificare in test-red: la somma non regge — sonda: T1 — decisione: $KR — se vera: «TroppoProfondo»"; } > "$T/a94-sonda.md"
regrip2 "$T/a94-s.run" $KR
expect 1 "^rosso T1: nome_non_attribuito " "1.9.4 A (iv-e): riga con sonda valida e nome non attribuito = nome_non_attribuito (STOP), non sonda_smentita" -- r93 "$T/a94-sonda.md" --evidence "$T/ev94-ia" --run-dir "$T/a94-s.run"
if mutpc nna 's/^\( *\)if out\[tid\]\[0\] == "verde":  # NOME-NON-ATTRIBUITO.*$/\1if False:/'; then
  expect 1 "^rosso T1: verde " "controprova 1.9.4 A: senza NOME-NON-ATTRIBUITO (ii-a) torna verde (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-nna/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-ia" --run-dir "$T/a94.run"
  expect 1 "^conflitto: tests/a.test.ts > somma > uno > vale due \(x\) — " "controprova 1.9.4 A: senza NOME-NON-ATTRIBUITO il blocco torna un conflitto (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-nna/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-ia" --run-dir "$T/a94.run"
else echo "FAIL [controprova 1.9.4 A: la mutazione non si applica]"; fail=$((fail+1)); fi

# 1.9.4 (review 2): vti <dir> <test file under the module> <case>…: the record of a whole-file run of the counterproof
# (counterproof.sh --senza-mutazione, an «intero» entry) as rossi --intero reads it; <case> = «<segments joined by |>=
# <verde|rosso|saltato>», the segments as the JSON report of vitest gives them (ancestorTitles, a leading empty one, title)
vti() { local d=$1 f=$2; shift 2; mkdir -p "$d"; "$FIC_PY" - "$d/intero-${f//\//_}.json" "modules/app/apps/admin/$f" "$@" <<'PY'
import json, sys
casi = []
for a in sys.argv[3:]:
    s, e = a.rsplit("=", 1)
    seg = s.split("|")
    casi.append({"test_id": " ".join(seg).strip(), "nome": seg[-1], "esito": e, "segmenti": seg, "messaggio": ""})
json.dump({"id": "intero-1", "file": sys.argv[2], "intero": True, "test": {"percorso": sys.argv[2]}, "esito": "rosso",
           "controprova": "-", "senza_mutazione": True, "casi": casi, "casi_completo": True, "file_fallito": False},
          open(sys.argv[1], "w", encoding="utf-8"))
PY
}
# the matrix uno/due of the log VT_GRP, every variant red (and another green case of the file)
vti "$T/int-grp" tests/a.test.ts '|somma|uno|vale due (uno)=rosso' '|somma|due|vale due (due)=rosso' '|somma|altro=verde'
# 1.9.4 (review 3): each record agrees with the log it goes with (the number of tests of the file, its red cases)
vti "$T/int-calc" tests/a.test.ts '|somma|uno|calc|vale due (uno)=rosso' '|somma|due|calc|vale due (due)=verde'
vti "$T/int-dp" tests/a.test.ts '|uno|vale due (uno)=rosso' '|due|vale due (due)=verde'
vti "$T/int-x" tests/a.test.ts '|somma|vale due (somma)=rosso' '|x|vale due (x)=verde'
vti "$T/int-idv" tests/a.test.ts '|somma|uno|vale due (uno)=rosso' '|somma|due|vale due (due)=verde'

# ── 1.9.4 (B): the source title of an `it` run by a describe matrix (one describe per target, the title with the suffix
#    « (<target>)») is `uguale` to each printed variant «… > uno > vale due (uno)» ──────────────────────────────────────
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 B (i): nome di sola foglia, matrice uno/due con intestazioni raggruppate = dimostrato (1.9.3: verde + conflitti)" -- r93 "$T/a94.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b94.run"
expect 0 "^rossi: esito=OK" "1.9.4 B (i): esito OK" -- r93 "$T/a94.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b94.run"
refute "^(conflitto|gemello):" "1.9.4 B (i): nessun conflitto, nessun gemello (le varianti sono di T1)" -- r93 "$T/a94.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b94.run"
expect 1 "^rosso T1: nome_non_attribuito" "controprova 1.9.4 B: relazione senza RELAZIONE-VARIANTE (NOMI_TEST_PY) = (i) torna STOP (rosso)" -- env NOMI_TEST_PY="$NT_SENZA_B" bash "$PC" rossi "$T/a94.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b94.run"
# 1.9.5: the plan names the test with the describe of its source, «somma > vale due», and the variant describe sits
# between it and the title (describeMatrix("somma", …): «somma > uno > vale due (uno)»), the shape of N2-maat-7
spec93 '`modules/app/apps/admin/tests/a.test.ts::somma > vale due` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/b95.md"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.5 B: nome col describe del sorgente (somma > vale due), la variante dentro (somma > uno > vale due (uno)) = dimostrato (1.9.4: nome_non_attribuito)" -- r93 "$T/b95.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b95.run"
expect 0 "^rossi: esito=OK" "1.9.5 B: esito OK, nessun conflitto" -- r93 "$T/b95.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b95.run"
refute "^(conflitto|gemello):" "1.9.5 B: nessun conflitto, nessun gemello (le varianti sono di T1)" -- r93 "$T/b95.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b95.run"
expect 1 "^rosso T1: nome_non_attribuito " "1.9.5 B: lo stesso nome senza il record dell'intero file = resta nome_non_attribuito (fail-closed)" -- r93 "$T/b95.md" --evidence "$T/ev93-grp" --run-dir "$T/b95.run"
sed '/^    if k >= 1 and len(C) >= k + 2 and C\[len(C) - 2 - k:len(C) - 2\] == P\[:-1\] and C\[-2\] \\$/,+2d' "$HERE/nomi_test.py" > "$T/nomi-senza-interna.py"
NT_SENZA_I=$(cygpath -m "$T/nomi-senza-interna.py" 2>/dev/null || printf '%s' "$T/nomi-senza-interna.py")
cmp -s "$HERE/nomi_test.py" "$T/nomi-senza-interna.py" && { echo "FAIL [1.9.5: la copia di nomi_test.py senza VARIANTE-INTERNA non e' cambiata]"; fail=$((fail+1)); }
expect 1 "^rosso T1: nome_non_attribuito " "controprova 1.9.5 B: nomi_test senza VARIANTE-INTERNA (NOMI_TEST_PY) = somma > vale due torna nome_non_attribuito (rosso)" -- env NOMI_TEST_PY="$NT_SENZA_I" bash "$PC" rossi "$T/b95.md" --evidence "$T/ev93-grp" --intero "$T/int-grp" --run-dir "$T/b95.run"
VT_PRJ2=$(printf '%s\n' ' ❯ |web| tests/a.test.ts  (1 test | 1 failed) 5ms' ' ❯ |node| tests/a.test.ts  (1 test | 1 failed) 5ms' \
  ' FAIL  |web| tests/a.test.ts > somma > vale due' "$AS2" "$L7" "$VSEP[1/2]$VSEP" \
  ' FAIL  |node| tests/a.test.ts > somma > vale due' "$AS2" "$L7" "$VSEP[2/2]$VSEP" '      Tests  2 failed (2)')
ev93 "$T/ev94-prj" "$VT_PRJ2"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 B (i-e): progetti veri |web| e |node| con nome di sola foglia = due target come prima, dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-prj" --run-dir "$T/b94.run"
refute "^(conflitto|gemello):" "1.9.4 B (i-e): progetti veri, nessun conflitto ne' gemello" -- r93 "$T/a94.md" --evidence "$T/ev94-prj" --run-dir "$T/b94.run"

# ── 1.9.4 (B-severa): a name that claims the variants covers them all: each variant proven on its own (OGNI-VARIANTE),
#    a variant green on the base listed by the tree of the file = variante_verde (VARIANTE-VERDE) ─────────────────────
ev93 "$T/ev94-ib" "$(vtl 2 "$(vtb 'somma > uno > vale due (uno)' "$AS2" "$L7")
" "$(vtb 'somma > due > vale due (due)' 'TypeError: f is not a function' "$L7")
")"
expect 1 "^rosso T1: rosso_diverso modules/app/apps/admin/tests/a.test.ts:7 — variante tests/a.test.ts > somma > due > vale due \(due\): " "1.9.4 B-severa (i-b): la variante due rossa per un TypeError = rosso_diverso col motivo della variante" -- r93 "$T/a94.md" --evidence "$T/ev94-ib" --intero "$T/int-grp" --run-dir "$T/b94.run"
ev93 "$T/ev94-ic2" "$(vtl 2 "$(vtb 'somma > uno > vale due (uno)' "$AS2" "$L7")
" "$(vtb 'somma > due > vale due (due)' "$AS2")
")"
expect 1 "^rosso T1: rosso_senza_asserzione — variante tests/a.test.ts > somma > due > vale due \(due\): " "1.9.4 B-severa (i-c): la variante due senza la posizione nel file del test = rosso_senza_asserzione sulla variante" -- r93 "$T/a94.md" --evidence "$T/ev94-ic2" --intero "$T/int-grp" --run-dir "$T/b94.run"
ev93 "$T/ev94-idv" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 5ms' '   × vale due (uno) 2ms' '   ✓ vale due (due) 1ms' \
  ' FAIL  tests/a.test.ts > somma > uno > vale due (uno)' "$AS2" "$L7" "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
expect 1 "^rosso T1: variante_verde modules/app/apps/admin/tests/a.test.ts:7 — la variante (somma > due > )?vale due \(due\) è verde sulla base mentre tests/a.test.ts > somma > uno > vale due \(uno\) è rossa: .*«modules/app/apps/admin/tests/a.test.ts::somma > uno > vale due \(uno\)»" "1.9.4 B-severa (i-d): solo la variante uno rossa, ✓ vale due (due) nell'albero = variante_verde" -- r93 "$T/a94.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b94.run"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 B-severa (i-d): lo stesso log col nome intero della variante uno = dimostrato (N2-b invariato)" -- r93 "$T/n2b.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b94.run"
expect 1 "^rosso T1: variante_verde " "1.9.5 B-severa: somma > vale due (la variante dentro il describe del piano) con la variante due verde = variante_verde" -- r93 "$T/b95.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b95.run"
spec93 '`modules/app/apps/admin/tests/a.test.ts::calc > vale due` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/b94-f.md"
ev93 "$T/ev94-if" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 5ms' '   × vale due (uno) 2ms' '   ✓ vale due (due) 1ms' \
  ' FAIL  tests/a.test.ts > somma > uno > calc > vale due (uno)' "$AS2" "$L7" "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
expect 1 "^rosso T1: variante_verde " "1.9.4 B-severa (i-f): nome con describe (calc > vale due), ✓ vale due (due) = variante_verde (la foglia vitest)" -- r93 "$T/b94-f.md" --evidence "$T/ev94-if" --intero "$T/int-calc" --run-dir "$T/b94.run"
# 1.9.4 (review 3): the record agrees with the log, so the green variant is in it too and OGNI-VARIANTE-ROSSA (JSON)
# catches it as well: the mutants of the log check VARIANTE-VERDE also drop OGNI-VARIANTE-ROSSA, each guard on its own
if mutpc fgl '/# VARIANTE-VERDE$/s/re\.escape(leaf_vt)/re.escape(leaf)/; s/^\( *\)if e != "rosso":  # OGNI-VARIANTE-ROSSA$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 B-severa (i-f): VARIANTE-VERDE con la foglia del file («calc > vale due») = dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-fgl/plan-check.sh" rossi "$T/b94-f.md" --evidence "$T/ev94-if" --intero "$T/int-calc" --run-dir "$T/b94.run"
else echo "FAIL [controprova 1.9.4 B-severa foglia vitest: la mutazione non si applica]"; fail=$((fail+1)); fi
bash "$PC" esiti "$T/a94.md" --evidence "$T/ev94-ib" --out "$T/b94-ig.json" > /dev/null 2>&1
expect 0 "^nome_non_attribuito \|\|$" "1.9.4 B-severa (i-g), review 2: esiti non legge il JSON del file intero, le varianti non si reclamano (nome_non_attribuito, mai dimostrato)" -- "$FIC_PY" -c 'import json,sys; t=json.load(open(sys.argv[1],encoding="utf-8"))["test"]["T1"]; print(t["esito"], "|%s|" % t["riga_errore"])' "$T/b94-ig.json"
spec93 '`modules/app/apps/admin/tests/a.test.ts::uno > vale due` (nuovo)' 'rosso se: `expected 1 to be 2`' '—' > "$T/b94-h.md"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 B-severa (i-h): il nome sceglie la variante uno col suo describe, ✓ vale due (due) = dimostrato (NOME-SCEGLIE-VARIANTE)" -- r93 "$T/b94-h.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b94.run"
expect 1 "^rosso T1: variante_verde " "1.9.4 B-severa (i-f): col salto, calc non e' il describe della variante = resta variante_verde" -- r93 "$T/b94-f.md" --evidence "$T/ev94-if" --intero "$T/int-calc" --run-dir "$T/b94.run"
if mutpc salto 's/^\( *\)if out\[tid\]\[0\] == "dimostrato" and not sceglie:  # NOME-SCEGLIE-VARIANTE$/\1if out[tid][0] == "dimostrato":/'; then
  expect 1 "^rosso T1: variante_verde " "controprova 1.9.4 B-severa (i-h): senza il salto il nome che sceglie la variante diventa variante_verde (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-salto/plan-check.sh" rossi "$T/b94-h.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b94.run"
else echo "FAIL [controprova 1.9.4 B-severa salto: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc ogv 's/^\( *\)if any(nomi().variante(.*  # OGNI-VARIANTE$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 B-severa: senza OGNI-VARIANTE (i-b) torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ogv/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-ib" --intero "$T/int-grp" --run-dir "$T/b94.run"
else echo "FAIL [controprova 1.9.4 OGNI-VARIANTE: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc vv 's/^\( *\)if nomi().variante(T\["name"\], s) or .*  # VARIANTE-VERDE$/\1if False:/; s/^\( *\)if e != "rosso":  # OGNI-VARIANTE-ROSSA$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 B-severa: senza VARIANTE-VERDE (i-d) torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-vv/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b94.run"
else echo "FAIL [controprova 1.9.4 VARIANTE-VERDE: la mutazione non si applica]"; fail=$((fail+1)); fi
# the green variant printed with its describes («✓ somma > due > vale due (due)»): the multi-segment branch of VARIANTE-VERDE
ev93 "$T/ev94-vvm" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 5ms' '   ✓ somma > due > vale due (due) 1ms' \
  ' FAIL  tests/a.test.ts > somma > uno > vale due (uno)' "$AS2" "$L7" "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
expect 1 "^rosso T1: variante_verde modules/app/apps/admin/tests/a.test.ts:7 — la variante somma > due > vale due \(due\) è verde " "1.9.4 B-severa (review): ✓ somma > due > vale due (due) con i describe nell albero = variante_verde (ramo a piu segmenti)" -- r93 "$T/a94.md" --evidence "$T/ev94-vvm" --intero "$T/int-idv" --run-dir "$T/b94.run"
if mutpc vvm 's/^\( *\)if nomi().variante(T\["name"\], s) or (len(s) == 1/\1if (len(s) == 1/; s/^\( *\)if e != "rosso":  # OGNI-VARIANTE-ROSSA$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 B-severa (review): senza il ramo a piu segmenti di VARIANTE-VERDE la variante verde coi describe torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-vvm/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-vvm" --intero "$T/int-idv" --run-dir "$T/b94.run"
  expect 1 "^rosso T1: variante_verde " "controprova 1.9.4 B-severa (review): il mutante tiene il ramo di sola foglia ((i-d) resta variante_verde)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-vvm/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-idv" --intero "$T/int-idv" --run-dir "$T/b94.run"
else echo "FAIL [controprova 1.9.4 VARIANTE-VERDE a piu segmenti: la mutazione non si applica]"; fail=$((fail+1)); fi
# ── 1.9.4 (vi): the shape of a benchmark record, generic names: two test files of the plan, a describe matrix uno/due
#    with names of the leaf only and grouped headers (T1), a T in a file without a matrix (T2). Each T proven, no conflict ─
spec93 "$F94" 'rosso se: `expected 1 to be 2`' '—' "| T2 | RF1 | \`modules/app/apps/admin/tests/b.test.ts::somma > vale tre\` (nuovo) | rosso se: \`expected 1 to be 2\` | — |" |
  sed 's#^- `modules/app/apps/admin/tests/a.test.ts` (nuovo)$#&\n- `modules/app/apps/admin/tests/b.test.ts` (nuovo)#' > "$T/m94.md"
ev93 "$T/ev94-m" " ❯ tests/a.test.ts  (3 tests | 2 failed) 5ms
 ❯ tests/b.test.ts  (1 test | 1 failed) 3ms
$VSEP Failed Tests 3 $VSEP
 FAIL  tests/a.test.ts > somma > uno > vale due (uno)
 FAIL  tests/a.test.ts > somma > due > vale due (due)
$AS2
$L7
$VSEP[1/3]$VSEP
 FAIL  tests/b.test.ts > somma > vale tre
$AS2
 ❯ tests/b.test.ts:5:15
$VSEP[2/3]$VSEP
      Tests  3 failed | 1 passed (4)"
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 (vi) forma del record: T1 di sola foglia sulla matrice uno/due raggruppata = dimostrato" -- r93 "$T/m94.md" --evidence "$T/ev94-m" --intero "$T/int-grp" --run-dir "$T/m94.run"
expect 0 "^rosso T2: dimostrato modules/app/apps/admin/tests/b.test.ts:5 " "1.9.4 (vi) forma del record: T2 nel file senza matrice = dimostrato" -- r93 "$T/m94.md" --evidence "$T/ev94-m" --intero "$T/int-grp" --run-dir "$T/m94.run"
expect 0 "^rossi: esito=OK" "1.9.4 (vi) forma del record: esito OK" -- r93 "$T/m94.md" --evidence "$T/ev94-m" --intero "$T/int-grp" --run-dir "$T/m94.run"
refute "^(conflitto|gemello):" "1.9.4 (vi) forma del record: nessun conflitto, nessun gemello" -- r93 "$T/m94.md" --evidence "$T/ev94-m" --intero "$T/int-grp" --run-dir "$T/m94.run"

# ── 1.9.4 (review): B only on a describe matrix. A literal test of the plan name in the file (a FAIL block or a line of
#    the tree) or a single variant = no variant claimed: «vale due (somma)» under describe somma is another test ────────
ev93 "$T/ev94-lit" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 12ms' '   ❯ tests/a.test.ts > somma > vale due (somma)' \
  '     → expected 1 to be 2 // Object.is equality' ' FAIL  tests/a.test.ts > somma > vale due (somma)' "$AS2" ' ❯ tests/a.test.ts:1:113' \
  "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
for rv in a94 a94-c; do
  expect 1 "^rossi: esito=STOP" "1.9.4 review (MAJOR): «vale due» verde e «vale due (somma)» rosso sotto describe somma, piano $rv = STOP" -- r93 "$T/$rv.md" --evidence "$T/ev94-lit" --run-dir "$T/r94.run"
  refute "^rosso T1: dimostrato" "1.9.4 review (MAJOR): piano $rv, il test letterale «vale due (somma)» non e' una variante del nome (mai dimostrato)" -- r93 "$T/$rv.md" --evidence "$T/ev94-lit" --run-dir "$T/r94.run"
done
ev93 "$T/ev94-lit2" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 5ms' '   ✓ vale due 1ms' '   × vale due > vale due (vale due) 2ms' \
  ' FAIL  tests/a.test.ts > vale due > vale due (vale due)' "$AS2" "$L7" "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
expect 1 "^rosso T1: verde " "1.9.4 review (MAJOR): describe «vale due» con «vale due (vale due)» rosso e ✓ vale due nell'albero = verde (STOP)" -- r93 "$T/a94.md" --evidence "$T/ev94-lit2" --run-dir "$T/r94.run"
ev93 "$T/ev94-lit3" "$(printf '%s\n' ' ❯ tests/a.test.ts  (3 tests | 2 failed) 5ms' '   ✓ vale due 1ms' '   × vale due (uno) 2ms' '   × vale due (due) 2ms' \
  ' FAIL  tests/a.test.ts > somma > uno > vale due (uno)' ' FAIL  tests/a.test.ts > somma > due > vale due (due)' "$AS2" "$L7" "$VSEP[1/1]$VSEP" \
  '      Tests  2 failed | 1 passed (3)')"
expect 1 "^rosso T1: verde " "1.9.4 review (MAJOR): matrice uno/due e il test letterale ✓ vale due nell'albero = T1 giudicato sul letterale, verde (STOP)" -- r93 "$T/a94.md" --evidence "$T/ev94-lit3" --run-dir "$T/r94.run"
ev93 "$T/ev94-lit4" "$(printf '%s\n' ' ❯ tests/a.test.ts  (3 tests | 3 failed) 5ms' ' FAIL  tests/a.test.ts > somma > vale due' "$AS2" "$L7" "$VSEP[1/2]$VSEP" \
  ' FAIL  tests/a.test.ts > somma > uno > vale due (uno)' ' FAIL  tests/a.test.ts > somma > due > vale due (due)' 'TypeError: f is not a function' \
  "$L7" "$VSEP[2/2]$VSEP" '      Tests  3 failed (3)')"
expect 1 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 review (MAJOR): il test letterale rosso accanto alla matrice = T1 dimostrato sul letterale, le varianti non sono sue" -- r93 "$T/a94.md" --evidence "$T/ev94-lit4" --run-dir "$T/r94.run"
expect 1 "^conflitto: tests/a.test.ts > somma > uno > vale due \(uno\) — " "1.9.4 review (MAJOR): accanto al letterale la variante rossa e' un conflitto, non di T1" -- r93 "$T/a94.md" --evidence "$T/ev94-lit4" --run-dir "$T/r94.run"
if mutpc mvt 's/^\( *\)var = matrice_vt(.*$/\1var = True/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review: senza la guardia della matrice il test letterale «vale due (somma)» torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-mvt/plan-check.sh" rossi "$T/a94-c.md" --evidence "$T/ev94-lit" --intero "$T/int-x" --run-dir "$T/r94.run"
else echo "FAIL [controprova 1.9.4 review guardia: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc mvn 's/^    return len(vs) >= 2  # MATRICE-VT$/    return True/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review: senza le due varianti (MATRICE-VT) una sola variante torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-mvn/plan-check.sh" rossi "$T/a94-c.md" --evidence "$T/ev94-lit" --intero "$T/int-x" --run-dir "$T/r94.run"
else echo "FAIL [controprova 1.9.4 review MATRICE-VT: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc mla 's/^\( *\)if vs is None or any(len(x) == 1 and x\[0\] == leaf_vt for x in casi):  # LETTERALE-ALBERO$/\1if vs is None:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review: senza LETTERALE-ALBERO la matrice col letterale verde torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-mla/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-lit3" --intero "$T/int-grp" --run-dir "$T/r94.run"
else echo "FAIL [controprova 1.9.4 review LETTERALE-ALBERO: la mutazione non si applica]"; fail=$((fail+1)); fi
# the describe the plan names is the describe of the variant (C[:-1] == P[:-1]): no choice, the green variant counts
ev93 "$T/ev94-dp" "$(printf '%s\n' ' ❯ tests/a.test.ts  (2 tests | 1 failed) 5ms' '   × vale due (uno) 2ms' '   ✓ vale due (due) 1ms' \
  ' FAIL  tests/a.test.ts > uno > vale due (uno)' "$AS2" "$L7" "$VSEP[1/1]$VSEP" '      Tests  1 failed | 1 passed (2)')"
expect 1 "^rosso T1: variante_verde " "1.9.4 review (MAJOR): il piano «uno > vale due» nomina il describe della variante uno, ✓ vale due (due) = variante_verde" -- r93 "$T/b94-h.md" --evidence "$T/ev94-dp" --intero "$T/int-dp" --run-dir "$T/r94.run"
if mutpc mdp 's/^\( *\)and not any(b\["segs"\]\[:-1\] == pre for b in rb)   # DESCRIBE-DEL-PIANO.*$/\1and True/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review: senza DESCRIBE-DEL-PIANO il describe del piano diventa una scelta, dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-mdp/plan-check.sh" rossi "$T/b94-h.md" --evidence "$T/ev94-dp" --intero "$T/int-dp" --run-dir "$T/r94.run"
else echo "FAIL [controprova 1.9.4 review DESCRIBE-DEL-PIANO: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.4 (review 2): the text log of vitest (CI) never prints a green, skipped or todo case: a variant claim needs the
#    whole-file record of the counterproof (rossi --intero). The logs in the shape of real vitest 1.6.1 runs ───────────
VT_A1=$(printf '%s\n' ' ❯ tests/a.test.ts  (3 tests | 2 failed) 14ms' '   ❯ tests/a.test.ts > somma > a > vale due (a)' \
  '     → expected 1 to be 2 // Object.is equality' '   ❯ tests/a.test.ts > somma > b > vale due (b)' '     → expected 1 to be 2 // Object.is equality' \
  "$VSEP Failed Tests 2 $VSEP" ' FAIL  tests/a.test.ts > somma > a > vale due (a)' "$AS2" ' ❯ tests/a.test.ts:4:72' "$VSEP[1/2]$VSEP" \
  ' FAIL  tests/a.test.ts > somma > b > vale due (b)' "$AS2" ' ❯ tests/a.test.ts:5:72' "$VSEP[2/2]$VSEP" ' Test Files  1 failed (1)' \
  '      Tests  2 failed | 1 passed (3)')
ev93 "$T/ev94-a1" "$VT_A1"
expect 1 "^rossi: esito=STOP" "1.9.4 review 2: matrice a/b nel log senza il record del file intero = STOP (le varianti non si reclamano)" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run"
expect 0 '^\["modules/app/apps/admin/tests/a.test.ts"\]$' "1.9.4 review 2: rossi.json intero_richiesto elenca il file della matrice" -- "$FIC_PY" -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1],encoding="utf-8"))["intero_richiesto"]))' "$T/i94.run/test-red/rossi.json"
r93 "$T/a94.md" --evidence "$T/ev94-ivb" --run-dir "$T/i94b.run" > /dev/null 2>&1
expect 0 '^\[\]$' "1.9.4 review 2: nessuna matrice nel log = intero_richiesto vuoto" -- "$FIC_PY" -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1],encoding="utf-8"))["intero_richiesto"]))' "$T/i94b.run/test-red/rossi.json"
vti "$T/int-ab" tests/a.test.ts '|somma|a|vale due (a)=rosso' '|somma|b|vale due (b)=rosso' '|somma|altro=verde'
expect 0 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:4 " "1.9.4 review 2: la matrice a/b col record del file intero, ogni variante rossa = dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-ab"
# A1: the literal test «vale due» passed, skipped or todo in the JSON (never in the text log) = no claim, STOP
for lt in verde saltato; do
  vti "$T/int-a1-$lt" tests/a.test.ts "|somma|vale due=$lt" '|somma|a|vale due (a)=rosso' '|somma|b|vale due (b)=rosso'
  for rv in a94 a94-c; do
    expect 1 "^rossi: esito=STOP" "1.9.4 review 2 (A1): il test letterale «vale due» $lt nel JSON del file intero, piano $rv = STOP" -- r93 "$T/$rv.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-a1-$lt"
    refute "^rosso T1: dimostrato" "1.9.4 review 2 (A1): letterale $lt, piano $rv: mai dimostrato" -- r93 "$T/$rv.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-a1-$lt"
  done
done
if mutpc ilt 's/^\( *\)if any(nt.relazione(T\["name"\], .*  # LETTERALE-JSON$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 2: senza LETTERALE-JSON il letterale verde nascosto torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ilt/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-a1-verde"
else echo "FAIL [controprova 1.9.4 review 2 LETTERALE-JSON: la mutazione non si applica]"; fail=$((fail+1)); fi
# A8: a third variant (c) green or skipped in the JSON, never printed by the text log = variante_verde
for vc in verde saltato; do
  vti "$T/int-a8-$vc" tests/a.test.ts '|somma|a|vale due (a)=rosso' '|somma|b|vale due (b)=rosso' "|somma|c|vale due (c)=$vc"
done
expect 1 "^rosso T1: variante_verde modules/app/apps/admin/tests/a.test.ts:4 — la variante somma > c > vale due \(c\) è verde sulla base mentre tests/a.test.ts > somma > a > vale due \(a\) è rossa" "1.9.4 review 2 (A8): la variante c verde nel JSON (il log non la stampa) = variante_verde" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-a8-verde"
expect 1 "^rosso T1: variante_verde .*la variante somma > c > vale due \(c\) è saltata o todo nel lancio del file intero" "1.9.4 review 2 (A8): la variante c saltata o todo nel JSON = variante_verde" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-a8-saltato"
if mutpc ovr 's/^\( *\)if e != "rosso":  # OGNI-VARIANTE-ROSSA$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 2: senza OGNI-VARIANTE-ROSSA la variante c verde torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ovr/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-a8-verde"
else echo "FAIL [controprova 1.9.4 review 2 OGNI-VARIANTE-ROSSA: la mutazione non si applica]"; fail=$((fail+1)); fi
# a single variant in the JSON (the log shows two) = no claim; a record not complete or with an error of the file = no claim
# 1.9.4 (review 3): the same red cases as the log, one of them a title with « > » in one segment (not a variant)
vti "$T/int-uno" tests/a.test.ts '|somma|a|vale due (a)=rosso' '|somma|b > vale due (b)=rosso' '|somma|altro=verde'
expect 1 "^rossi: esito=STOP" "1.9.4 review 2: una sola variante nel JSON del file intero = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-uno"
if mutpc imj 's/^    if len({nt.variante(leaf_vt, x) for x in segs} - {None}) < 2:  # MATRICE-JSON$/    if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 2: senza MATRICE-JSON una sola variante nel JSON torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-imj/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-uno"
else echo "FAIL [controprova 1.9.4 review 2 MATRICE-JSON: la mutazione non si applica]"; fail=$((fail+1)); fi
for k in casi_completo file_fallito; do
  mkdir -p "$T/int-$k"
  "$FIC_PY" -c 'import json,sys; d=json.load(open(sys.argv[1],encoding="utf-8")); d[sys.argv[3]] = sys.argv[3] == "file_fallito"; json.dump(d, open(sys.argv[2],"w",encoding="utf-8"))' "$T/int-ab/intero-tests_a.test.ts.json" "$T/int-$k/intero-1.json" "$k"
  expect 1 "^rossi: esito=STOP" "1.9.4 review 2: record del file intero con $k sfavorevole = STOP (le varianti non si reclamano)" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-$k"
done
if mutpc ius 's/^    if rec.get("casi_completo") is not True or rec.get("file_fallito") is not False or /    if /'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 2: senza INTERO-USABILE il record incompleto torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ius/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-casi_completo"
else echo "FAIL [controprova 1.9.4 review 2 INTERO-USABILE: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc ich 's/^\( *\)_INTERO_VAR\[tid\] = intero_vt(T, leaf_vt, .*)$/\1_INTERO_VAR[tid] = []/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 2: senza il record (INTERO) la matrice del solo log torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ich/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run"
else echo "FAIL [controprova 1.9.4 review 2 INTERO: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.4 (review 3): the record and the log of the gates are two runs. R1: a case that exists only in the run of the
#    gates (a test that reads the environment): the log declares 3 tests, the record holds 2 = no claim, STOP. The red
#    cases of the log and of the record must be the same. R2: a title that holds « > » («a > vale due», one segment of
#    the JSON) is the literal test of «vale due» at the level of the string, as the text log would print it ───────────
vti "$T/int-r1" tests/a.test.ts '|somma|a|vale due (a)=rosso' '|somma|b|vale due (b)=rosso'
expect 1 "^rossi: esito=STOP" "1.9.4 review 3 (R1): il log dichiara 3 test, il record del file intero 2 = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r1"
refute "^rosso T1: dimostrato" "1.9.4 review 3 (R1): conteggio diverso, mai dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r1"
if mutpc ico 's/^\( *\)if conteggio_vt(raw, trel) != (len(casi), len(nr)):  # INTERO-CONTEGGIO$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 3: senza INTERO-CONTEGGIO il caso del solo lancio dei gate torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ico/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r1"
else echo "FAIL [controprova 1.9.4 review 3 INTERO-CONTEGGIO: la mutazione non si applica]"; fail=$((fail+1)); fi
vti "$T/int-r1r" tests/a.test.ts '|somma|a|vale due (a)=rosso' '|somma|c|vale due (c)=rosso' '|somma|altro=verde'
expect 1 "^rossi: esito=STOP" "1.9.4 review 3 (R1): un rosso del record che il log non ha (c invece di b) = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r1r"
if mutpc iro 's/^\( *\)if collections\.Counter(.*  # INTERO-ROSSI$/\1if False:/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 3: senza INTERO-ROSSI il rosso in piu del record torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-iro/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r1r"
else echo "FAIL [controprova 1.9.4 review 3 INTERO-ROSSI: la mutazione non si applica]"; fail=$((fail+1)); fi
vti "$T/int-r2" tests/a.test.ts '|somma|a > vale due=verde' '|somma|a|vale due (a)=rosso' '|somma|b|vale due (b)=rosso'
expect 1 "^rossi: esito=STOP" "1.9.4 review 3 (R2): il titolo «a > vale due» verde nel JSON e il letterale di «vale due» = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r2"
refute "^rosso T1: dimostrato" "1.9.4 review 3 (R2): «a > vale due» verde, mai dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r2"
if mutpc ils 's/ or nt\.letterale(T\["name"\], x) for x in segs):  # LETTERALE-JSON$/ for x in segs):  # LETTERALE-JSON/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 3: LETTERALE-JSON senza il confronto sulla stringa, «a > vale due» torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-ils/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-a1" --run-dir "$T/i94.run" --intero "$T/int-r2"
else echo "FAIL [controprova 1.9.4 review 3 LETTERALE-JSON stringa: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.4 (review 4): the per-file line gives the tests AND the failed; the red names count as a multiset; a second
#    per-file line of the same file that disagrees (printed by a test) = no count. The logs of real vitest 1.6.1 runs ──
# R4a: describe.each(['a','a','b']), one copy of «a» green in the gates (2 failed), all three red in the record
VT_DUP=$(printf '%s\n' ' ❯ tests/a.test.ts  (3 tests | 2 failed) 337ms' '   ❯ tests/a.test.ts > a > vale due (a)' \
  '     → expected 1 to be 2 // Object.is equality' '   ❯ tests/a.test.ts > b > vale due (b)' '     → expected 1 to be 2 // Object.is equality' \
  "$VSEP Failed Tests 2 $VSEP" ' FAIL  tests/a.test.ts > a > vale due (a)' ' FAIL  tests/a.test.ts > b > vale due (b)' "$AS2" ' ❯ tests/a.test.ts:4:72' \
  "$VSEP[1/1]$VSEP" ' Test Files  1 failed (1)' '      Tests  2 failed | 1 passed (3)')
ev93 "$T/ev94-dup" "$VT_DUP"
vti "$T/int-dup" tests/a.test.ts '|a|vale due (a)=rosso' '|a|vale due (a)=rosso' '|b|vale due (b)=rosso'
expect 1 "^rossi: esito=STOP" "1.9.4 review 4 (R4a): una copia di «a» verde nei gate, tre rossi nel record = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-dup" --run-dir "$T/i94.run" --intero "$T/int-dup"
refute "^rosso T1: dimostrato" "1.9.4 review 4 (R4a): mai dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-dup" --run-dir "$T/i94.run" --intero "$T/int-dup"
# each guard on its own: the failed of the line (the same red names, a line that says 1 failed) and the multiset (3
# failed both, the same set {a, b}, a twice in the log and b twice in the record)
ev93 "$T/ev94-dupf" "$(printf '%s\n' "$VT_DUP" | sed 's/(3 tests | 2 failed)/(3 tests | 1 failed)/')"
vti "$T/int-dupf" tests/a.test.ts '|a|vale due (a)=rosso' '|b|vale due (b)=rosso' '|altro=verde'
expect 1 "^rossi: esito=STOP" "1.9.4 review 4: la riga del file dichiara 1 fallito, il record 2 rossi = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-dupf" --run-dir "$T/i94.run" --intero "$T/int-dupf"
if mutpc icf 's/^    if conteggio_vt(raw, trel) != (len(casi), len(nr)):  # INTERO-CONTEGGIO$/    if (conteggio_vt(raw, trel) or (None,))[0] != len(casi):  # INTERO-CONTEGGIO/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 4: INTERO-CONTEGGIO senza i falliti della riga torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-icf/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-dupf" --run-dir "$T/i94.run" --intero "$T/int-dupf"
else echo "FAIL [controprova 1.9.4 review 4 INTERO-CONTEGGIO falliti: la mutazione non si applica]"; fail=$((fail+1)); fi
ev93 "$T/ev94-dupm" "$(printf '%s\n' ' ❯ tests/a.test.ts  (3 tests | 3 failed) 337ms' "$VSEP Failed Tests 3 $VSEP" ' FAIL  tests/a.test.ts > a > vale due (a)' \
  ' FAIL  tests/a.test.ts > a > vale due (a)' ' FAIL  tests/a.test.ts > b > vale due (b)' "$AS2" ' ❯ tests/a.test.ts:4:72' "$VSEP[1/1]$VSEP" '      Tests  3 failed (3)')"
vti "$T/int-dupm" tests/a.test.ts '|a|vale due (a)=rosso' '|b|vale due (b)=rosso' '|b|vale due (b)=rosso'
expect 1 "^rossi: esito=STOP" "1.9.4 review 4: stessi nomi rossi come insieme, non come multinsieme = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-dupm" --run-dir "$T/i94.run" --intero "$T/int-dupm"
if mutpc imu '/# INTERO-ROSSI$/s/collections\.Counter(/set(/g'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 4: INTERO-ROSSI come insieme torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-imu/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-dupm" --run-dir "$T/i94.run" --intero "$T/int-dupm"
else echo "FAIL [controprova 1.9.4 review 4 INTERO-ROSSI multinsieme: la mutazione non si applica]"; fail=$((fail+1)); fi
# R4b: a test prints « ✓ tests/a.test.ts  (3 tests) 1ms» after the real line (4 tests | 2 failed): two lines that
# disagree = no count. The record of the counterproof without the case of the gates only (3 cases)
VT_FAKE=$(printf '%s\n' ' ❯ tests/a.test.ts  (4 tests | 2 failed) 15ms' '   ❯ tests/a.test.ts > somma > a > vale due (a)' \
  '     → expected 1 to be 2 // Object.is equality' '   ❯ tests/a.test.ts > somma > b > vale due (b)' '     → expected 1 to be 2 // Object.is equality' \
  'stdout | tests/a.test.ts' ' ✓ tests/a.test.ts  (3 tests) 1ms' '' "$VSEP Failed Tests 2 $VSEP" ' FAIL  tests/a.test.ts > somma > a > vale due (a)' "$AS2" \
  ' ❯ tests/a.test.ts:3:72' "$VSEP[1/2]$VSEP" ' FAIL  tests/a.test.ts > somma > b > vale due (b)' "$AS2" ' ❯ tests/a.test.ts:4:72' "$VSEP[2/2]$VSEP" \
  ' Test Files  1 failed (1)' '      Tests  2 failed | 2 passed (4)')
ev93 "$T/ev94-fake" "$VT_FAKE"
expect 1 "^rossi: esito=STOP" "1.9.4 review 4 (R4b): una seconda riga del file stampata da un test, in disaccordo = STOP" -- r93 "$T/a94.md" --evidence "$T/ev94-fake" --run-dir "$T/i94.run" --intero "$T/int-ab"
refute "^rosso T1: dimostrato" "1.9.4 review 4 (R4b): mai dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-fake" --run-dir "$T/i94.run" --intero "$T/int-ab"
# the forged line first (it matches the record), the real one after: only the disagreement stops it
ev93 "$T/ev94-fake1" "$(printf '%s\n' ' ✓ tests/a.test.ts  (3 tests | 2 failed) 1ms' "$VT_FAKE")"
expect 1 "^rossi: esito=STOP" "1.9.4 review 4: la riga falsa prima di quella vera = STOP (disaccordo)" -- r93 "$T/a94.md" --evidence "$T/ev94-fake1" --run-dir "$T/i94.run" --intero "$T/int-ab"
if mutpc icu 's/^    if not seen or None in seen or len(set(seen)) > 1:  # CONTEGGIO-UNICO$/    if not seen or None in seen:  # CONTEGGIO-UNICO/'; then
  expect 0 "^rosso T1: dimostrato " "controprova 1.9.4 review 4: senza CONTEGGIO-UNICO la prima riga, falsa, torna dimostrato (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-icu/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-fake1" --run-dir "$T/i94.run" --intero "$T/int-ab"
else echo "FAIL [controprova 1.9.4 review 4 CONTEGGIO-UNICO: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.4 (D): the summary of a red no acceptance test claims, in a test file of the plan: «unattributed red», not
#    «conflict with the existing suite» (conflitti and conflitti_suite of rossi.json unchanged) ─────────────────────────
ev93 "$T/ev94-d" "$(vtl 2 "$(vtb 'somma > vale due' "$AS2" "$L7")
" "$(vtb 'somma > vale tre' "$AS2" "$L7")
")"
expect 1 "^rossi: esito=STOP — rosso non attribuito \(nessun test di accettazione lo reclama\): tests/a.test.ts > somma > vale tre — " "1.9.4 D: un rosso non reclamato nel file nuovo del piano accanto a T1 dimostrato = «rosso non attribuito» nel riassunto" -- r93 "$T/a94.md" --evidence "$T/ev94-d" --run-dir "$T/d94.run"
expect 1 "^rosso T1: dimostrato modules/app/apps/admin/tests/a.test.ts:7 " "1.9.4 D: T1 resta dimostrato" -- r93 "$T/a94.md" --evidence "$T/ev94-d" --run-dir "$T/d94.run"
expect 1 "^conflitto: tests/a.test.ts > somma > vale tre — " "1.9.4 D: la riga conflitto: resta" -- r93 "$T/a94.md" --evidence "$T/ev94-d" --run-dir "$T/d94.run"
expect 0 '^1 tests/a.test.ts > somma > vale tre$' "1.9.4 D: rossi.json conflitti_suite invariato (l identita del blocco)" -- "$FIC_PY" -c 'import json,sys; d=json.load(open(sys.argv[1],encoding="utf-8")); print(len(d["conflitti"]), " ".join(x["id"] for x in d["conflitti_suite"]))' "$T/d94.run/test-red/rossi.json"
ev93 "$T/ev94-d2" "$(vtl 2 "$(vtb 'somma > vale due' "$AS2" "$L7")
" "$(printf '%s\n' ' FAIL  tests/b.test.ts > altro > resta uno' "$AS2" ' ❯ tests/b.test.ts:4:15' "$VSEP[x/x]$VSEP")
")"
expect 1 "^rossi: esito=STOP — conflitto con la suite esistente: tests/b.test.ts > altro > resta uno — " "1.9.4 D: un rosso in un file esistente non del piano = «conflitto con la suite esistente» invariato" -- r93 "$T/a94.md" --evidence "$T/ev94-d2" --run-dir "$T/d94.run"
if mutpc sacc 's/^\( *\)acc = confl\[0\] in confl_acc  # SUITE-ACC$/\1acc = False  # SUITE-ACC/'; then
  expect 1 "^rossi: esito=STOP — conflitto con la suite esistente: tests/a.test.ts > somma > vale tre — " "controprova 1.9.4 D: senza SUITE-ACC il rosso nel file del piano torna «conflitto con la suite esistente» (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-sacc/plan-check.sh" rossi "$T/a94.md" --evidence "$T/ev94-d" --run-dir "$T/d94.run"
else echo "FAIL [controprova 1.9.4 D: la mutazione non si applica]"; fail=$((fail+1)); fi

# ── 1.9.3 (S2): lint2 refuses a vitest red if written as the source of the matcher ─────────────────────────────────
s2m93() { # <file> <red if of the mutation>: T1 with a vitest counterproof
  spec93 "$F93" 'rosso se: la somma' "\`modules/app/apps/admin/utils/somma.ts\` · \`somma\` · \`return 0\` → \`return 1\` · rosso se: \`$2\`" > "$1"
}
s2m93 "$T/s2-a.md" 'toBeDefined()'
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: il rosso se toBeDefined\(\) è il sorgente di un matcher di vitest: .*per esempio «expected undefined not to be undefined»" "S2: rosso se toBeDefined() = VIOLAZIONE matcher_src con il suggerimento" -- bash "$PC" lint2 "$T/s2-a.md"
s2m93 "$T/s2-b.md" 'toHaveBeenCalledTimes(1)'
expect 1 "^VIOLAZIONE: .*il rosso se toHaveBeenCalledTimes\(1\) è il sorgente .*«to be called 1 times»" "S2: rosso se toHaveBeenCalledTimes(1) = VIOLAZIONE" -- bash "$PC" lint2 "$T/s2-b.md"
s2m93 "$T/s2-c.md" ".not.toContain('X')"
expect 1 "^VIOLAZIONE: .*il rosso se \.not\.toContain\('X'\) è il sorgente .*«to include 'X' / to contain 'X'»" "S2: rosso se .not.toContain('X') = VIOLAZIONE" -- bash "$PC" lint2 "$T/s2-c.md"
s2m93 "$T/s2-d.md" 'expect(x).toBe(false)'
expect 1 "^VIOLAZIONE: .*il rosso se expect\(x\)\.toBe\(false\) è il sorgente .*«to be false»" "S2: rosso se expect(x).toBe(false) = VIOLAZIONE" -- bash "$PC" lint2 "$T/s2-d.md"
for x in 'expected undefined not to be undefined' 'to be called 1 times' 'x.toString is not a function' 'd.toISOString(…) returned'; do
  s2m93 "$T/s2-ok.md" "$x"
  expect 0 "^lint2: OK" "S2: rosso se «$x» = nessuna VIOLAZIONE (elenco chiuso dei prefissi)" -- bash "$PC" lint2 "$T/s2-ok.md"
done
spec93 '`modules/api/tests/test_calc.py::test_somma`' 'rosso se: la somma' '`modules/api/app/services/calc.py` · `somma` · `return 0` → `return 1` · rosso se: `assert x.toBe(1)`' > "$T/s2-py.md"
refute "matcher" "S2: runner pytest, rosso se «assert x.toBe(1)» = nessun controllo dei matcher" -- bash "$PC" lint2 "$T/s2-py.md"
s2m93 "$T/s2-h.md" 'expect(element).toBeInTheDocument()'
expect 0 "^AVVISO: riga [0-9]+: T1: expect\(element\)\.toBeInTheDocument\(\) è stampato solo dai matcher costruiti su matcherHint" "S2: forma matcherHint = AVVISO matcher_hint" -- bash "$PC" lint2 "$T/s2-h.md"
refute "^VIOLAZIONE" "S2: forma matcherHint = nessuna VIOLAZIONE" -- bash "$PC" lint2 "$T/s2-h.md"
s2m93 "$T/s2-hx.md" 'expect(x).toBeInTheDocument()'
expect 1 "^VIOLAZIONE: .*il rosso se expect\(x\)\.toBeInTheDocument\(\) è il sorgente .*copia un frammento della riga dell'errore" "S2: expect(x).toBeInTheDocument() = VIOLAZIONE matcher_src (suggerimento generico)" -- bash "$PC" lint2 "$T/s2-hx.md"
spec93 "$F93" 'rosso se: `toBe(2)` e `expect(x).toEqual([])`' '—' > "$T/s2-all.md"
expect 1 "^VIOLAZIONE: riga [0-9]+: T1: ogni testo dell'asserzione è sorgente di un matcher \(toBe\(2\) \| expect\(x\)\.toEqual\(\[\]\)\)" "S2: colonna asserzione tutta sorgente = VIOLAZIONE matcher_src_all" -- bash "$PC" lint2 "$T/s2-all.md"
spec93 "$F93" 'rosso se: `expected 1 to be 2` e `toBe(2)`' '—' > "$T/s2-mix.md"
expect 0 "^AVVISO: riga [0-9]+: T1: testi dell'asserzione che sono sorgente di un matcher \(toBe\(2\)\)" "S2: colonna asserzione mista = AVVISO matcher_src_assert" -- bash "$PC" lint2 "$T/s2-mix.md"
refute "^VIOLAZIONE" "S2: colonna asserzione mista = nessuna VIOLAZIONE" -- bash "$PC" lint2 "$T/s2-mix.md"
refute "matcher" "S2: nessun testo sorgente = nessuna riga" -- bash "$PC" lint2 "$T/n2b.md"
if mutpc s2src 's/^MATCHER_SRC = re.compile(.*$/MATCHER_SRC = re.compile(r"(?!)")/'; then
  expect 0 "^lint2: OK" "controprova S2: con MATCHER_SRC che non combacia mai toBeDefined() passa (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s2src/plan-check.sh" lint2 "$T/s2-a.md"
else echo "FAIL [controprova S2 MATCHER_SRC: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc s2all 's/^            if src and len(src) == len(T\["texts"\]):  # MATCHER-SRC-ALL$/            if False:/'; then
  expect 0 "^AVVISO: .*testi dell'asserzione che sono sorgente" "controprova S2: senza il ramo matcher_src_all la riga tutta sorgente passa col solo AVVISO (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s2all/plan-check.sh" lint2 "$T/s2-all.md"
else echo "FAIL [controprova S2 matcher_src_all: la mutazione non si applica]"; fail=$((fail+1)); fi
if mutpc s2hint 's/^MATCHER_HINT = re.compile(.*$/MATCHER_HINT = re.compile(r"")/'; then
  expect 0 "^AVVISO: .*expect\(x\)\.toBeInTheDocument\(\) è stampato solo" "controprova S2: con MATCHER_HINT che combacia sempre expect(x).toBeInTheDocument() passa con l'AVVISO (rosso)" -- env MAAT_ROOT="$PLUGIN_DIR" bash "$T/pcm-s2hint/plan-check.sh" lint2 "$T/s2-hx.md"
else echo "FAIL [controprova S2 MATCHER_HINT: la mutazione non si applica]"; fail=$((fail+1)); fi
# ── 1.9.3: dev (S8 point 1, read-only; S7 promotes only with it empty) ─────────────────────────────
printf '%s\n' "# D" "## Piano di implementazione" "Plan status: APPROVED" "- [e2e-locator: e2e-1-goals.spec.ts] titolo rosso se: x" \
  "### Piano di test" "| ID | file |" "|---|---|" "- [dev: T3] riga nel DB rosso se: manca" "- [su-dev: RF2] vista sul DEV" '```' \
  "- [dev: T9] dentro un recinto" '```' "- una riga che cita [dev: T4] non in testa" "### Changelog revisione piano" "- [dev: T5] nel changelog" > "$T/dev.md"
expect 0 "^dev: e2e:e2e-1-goals.spec.ts — - \[e2e-locator: e2e-1-goals.spec.ts\] titolo" "dev: la riga [e2e-locator: col token e2e:" -- bash "$PC" dev "$T/dev.md"
expect 0 "^dev: dev:T3 — - \[dev: T3\] riga nel DB" "dev: la voce [dev: T3] del piano di test col token dev:T3" -- bash "$PC" dev "$T/dev.md"
expect 0 "^dev: dev:RF2 — " "dev: [su-dev: RF2] (italiano) col token dev:RF2" -- bash "$PC" dev "$T/dev.md"
refute "T9|T4|T5" "dev: niente righe nei recinti, a meta riga o nel changelog" -- bash "$PC" dev "$T/dev.md"
expect 0 "^$" "dev: un piano senza voci DEV non stampa nulla" -- bash "$PC" dev "$T/f2.md"
expect 1 "nessuna sezione" "dev: spec senza piano = uscita 1" -- bash "$PC" dev "$T/noplan.md"

# ── 1.9.3 (S8): lint of the [dev: <ID>] items (at most 3, each with red if:, an <ID> of the spec or of the plan; outside
#    the cap like [e2e-locator:), the approval that freezes them, and closed --dev-pendente ──────────────────────────
sed 's/^1\. Il filtro `status` va applicato\.$/1. RF1 — il filtro `status` va applicato./' "$T/min.md" > "$T/dl0.md"
sed 's/^- caso 1:.*/&\n- [dev: RF1] la riga filtrata nel DB rosso se: la riga manca/' "$T/dl0.md" > "$T/dl.md"
expect 0 "lint: OK" "lint (S8): a min, 1 caso + 1 pavimento + 1 [dev: RF1] con rosso se: = pulito, fuori dal tetto" -- bash "$PC" lint "$T/dl.md"
expect 0 "^dev: dev:RF1 — " "dev (S8): la voce [dev: RF1] del piano di test" -- bash "$PC" dev "$T/dl.md"
sed 's/^- caso 1:.*/&\n- [su-dev: RF1] la riga filtrata nel DB red if: the row is missing/' "$T/dl0.md" > "$T/dl-it.md"
expect 0 "lint: OK" "lint (S8): [su-dev: RF1] (italiano) con red if: (inglese) = pulito" -- bash "$PC" lint "$T/dl-it.md"
sed 's/^- caso 1:.*/&\n- [dev: RF9] la riga filtrata nel DB rosso se: la riga manca/' "$T/dl0.md" > "$T/dl-id.md"
expect 1 "VIOLAZIONE: riga [0-9]+: \[dev: RF9\]: RF9 non e' ne' un requisito della spec ne' un test \(Tn\) del piano" "lint (S8): [dev: <ID>] con un ID inesistente = VIOLAZIONE" -- bash "$PC" lint "$T/dl-id.md"
sed 's/^- caso 1:.*/&\n- [dev: RF1] la riga filtrata nel DB/' "$T/dl0.md" > "$T/dl-red.md"
expect 1 "VIOLAZIONE: riga [0-9]+: \[dev: RF1\] senza «rosso se:»" "lint (S8): [dev: RF1] senza rosso se: = VIOLAZIONE" -- bash "$PC" lint "$T/dl-red.md"
sed 's/^- caso 1:.*/&\n- [dev: T7] il valore nel DB rosso se: manca\n| T7 | RF1 | `t.py::t` | rosso se: x | — |/' "$T/dl0.md" > "$T/dl-tn.md"
refute "VIOLAZIONE: .*T7" "lint (S8): [dev: T7] con T7 riga della tabella dei test = ID esistente" -- bash "$PC" lint "$T/dl-tn.md"
sed 's/^- caso 1:.*/&\n- [dev: RF1] a rosso se: x\n- [dev: RF1] b rosso se: y\n- [dev: RF1] c rosso se: z\n- [dev: RF1] d rosso se: w/' "$T/dl0.md" > "$T/dl4.md"
expect 1 "VIOLAZIONE: 4 voci \[dev: nel piano di test: al piu' 3" "lint (S8): 4 voci [dev: = VIOLAZIONE" -- bash "$PC" lint "$T/dl4.md"
expect 1 "VIOLAZIONE: 4 \[dev: items in the test plan: at most 3" "lint (S8): MAAT_LINGUA=en, la parola VIOLAZIONE resta" -- env MAAT_LINGUA=en bash "$PC" lint "$T/dl4.md"
cp "$T/dl.md" "$T/dl-ap.md"; approve "$T/dl-ap.md"
expect 0 "^Status: FRESH$" "basis (S8): piano con [dev: RF1] approvato = FRESH" -- bash "$PC" basis "$T/dl-ap.md"
sed -i 's/^- \[dev: RF1\].*/&\n- [dev: RF1] un altro controllo sul DEV rosso se: x/' "$T/dl-ap.md"
expect 0 "^Status: STALE \(plan\)$" "basis (S8): una riga [dev: aggiunta dopo l'approvazione = STALE" -- bash "$PC" basis "$T/dl-ap.md"
# closed --dev-pendente: a spec outside a chain, in its own repository (closed checks the code with driver.py codice)
G8="$T/devrepo"; mkdir -p "$G8/src" "$G8/wf"
(cd "$G8" && git init -q . && git config user.email t@t && git config user.name t && git config core.autocrlf false \
  && printf 'x1\n' > src/x.py && git add -A && git commit -qm init)
printf '*\n' > "$G8/wf/.gitignore"
D8="$G8/wf/spec-dv.md"
printf '%s\n' "# DV" "## Requisiti funzionali" "1. RF1 — x." "## Piano di implementazione" "Plan status: APPROVED" \
  "Superfici a rischio: nessuna" "### Piano di test" "- caso 1: \`t.py::t\` rosso se: x" "- [dev: RF1] la riga nel DB rosso se: manca" > "$D8"
approve "$D8"; printf 'x2\n' > "$G8/src/x.py"
rev8() { # $1 Feature status, $2 word of the Finalize: line — the review signed on the current working tree
  local sn c; sn="base $(git -C "$G8" rev-parse HEAD) · tree $(cd "$G8" && bash "$HERE/review-surface.sh" tree)"
  c=$(bash "$PC" basis "$D8" | sed -n 's/^Basis: //p' | grep -o 'spec [0-9a-f]\{12\} · plan [0-9a-f]\{12\}')
  sed -i '/^## Review implementazione$/,$d' "$D8"
  printf '%s\n' "## Review implementazione" "Review status: APPROVED" "Feature status: $1" "Reviewed snapshot: $sn" "Reviewed contract: $c" \
    "Finalize: $2 — snapshot $(printf '%s' "$sn" | sha256sum | cut -c1-12) — gate tests-be · dev: dev:RF1 · $(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    "" "Scope:" "src/x.py" >> "$D8"
}
rev8 DEV_PENDING DEV_PENDING
expect 1 "^Anello: APERTO — Feature status DEV_PENDING$" "closed (S8): anello DEV_PENDING fresco, senza opzione = aperto (exit 1)" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8"
expect 5 "^anello chiuso con DEV pendente \(DEV_PENDING: non IMPLEMENTED\)$" "closed --dev-pendente (S8): anello DEV_PENDING fresco = exit 5" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8" --dev-pendente
sed -i 's/^Finalize: DEV_PENDING — snapshot [0-9a-f]* — /Finalize: DEV_PENDING — snapshot 000000000000 — /' "$D8"
expect 1 "^Anello: APERTO — Finalize su un altro snapshot" "closed --dev-pendente (S8): firma DEV_PENDING su un altro snapshot = exit 1" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8" --dev-pendente
rev8 DEV_PENDING DEV_PENDING; sed -i 's/^- caso 1: .*/- caso 1: `t.py::t` rosso se: y/' "$D8"
expect 1 "^Anello: APERTO — contratto della review diverso dalla Basis attuale$" "closed --dev-pendente (S8): piano cambiato dopo la review = exit 1" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8" --dev-pendente
sed -i 's/^- caso 1: .*/- caso 1: `t.py::t` rosso se: x/' "$D8"; rev8 DEV_PENDING DEV_PENDING; printf 'x3\n' > "$G8/src/x.py"
expect 1 "^Anello: APERTO — codice dell'anello STALE dopo la firma" "closed --dev-pendente (S8): codice dell'anello cambiato = exit 1" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8" --dev-pendente
printf 'x2\n' > "$G8/src/x.py"; rev8 IMPLEMENTED IMPLEMENTED
expect 0 "^Anello: CHIUSO$" "closed --dev-pendente (S8): un anello IMPLEMENTED resta chiuso (exit 0)" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8" --dev-pendente
expect 2 "uso:" "closed (S8): opzione sconosciuta = uso" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8" --boh
# protocol counterproof: with a name that starts with IMPLEMENTED the prefix reader would call the ring closed
rev8 IMPLEMENTED_DEV_PENDING IMPLEMENTED_DEV_PENDING
expect 0 "^Anello: CHIUSO$" "controprova di protocollo (S8): col nome IMPLEMENTED_DEV_PENDING closed lo darebbe chiuso (per questo DEV_PENDING)" -- env PLAN_CHECK_ROOT="$G8" bash "$PC" closed "$D8"

# ── usage ────────────────────────────────────────────────────────────────────────────────────────
expect 2 "uso:" "argomenti sbagliati = uscita 2" -- bash "$PC" boh

echo "plan-check.test.sh: $pass passati, $fail falliti"
[ "$fail" -eq 0 ]

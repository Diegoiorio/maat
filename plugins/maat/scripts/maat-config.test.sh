#!/usr/bin/env bash
# maat-config.test.sh — schema, single reader (maat-config.py), bash interface (lib/maat-conf.sh) and profiles (pk03).
#   bash plugins/maat/scripts/maat-config.test.sh          (Git Bash or WSL)
#   MC=/path/variant.py bash .../maat-config.test.sh   # the suite against another reader
# The mutation counterproofs run inside the suite: the reader is copied to a temporary folder, a sed mutates it,
# and the case the mutation must break is rerun on the copy: it must turn red.
set -uo pipefail
export MAAT_LINGUA=it   # 1.4.0: the suite asserts the Italian text ("lingua": "it")
HERE=$(cd "$(dirname "$0")" && pwd)
PLUGIN=$(dirname "$HERE")
MC=${MC:-$HERE/maat-config.py}
. "$HERE/python.sh" || true
[ -n "${FIC_PY:-}" ] || { echo "maat-config.test.sh: nessun Python utilizzabile" >&2; exit 2; }
export PYTHONIOENCODING=utf-8 PYTHONDONTWRITEBYTECODE=1
unset MAAT_CONFIG FIC_GATES_VENV_PY PROJECT_ROOT MAAT_ROOT
pass=0 fail=0
T=$(mktemp -d) || exit 2
trap 'rm -rf "$T"' EXIT
T=$(cd "$T" && { pwd -W 2>/dev/null || pwd; })   # C:/… form on Windows: understood by both bash and Python
check() { if eval "$2"; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL: $1"; sed 's/^/    /' "$T/out" 2>/dev/null; fi; }
mc() { "$FIC_PY" "$MC" "$@"; }
SS=$PLUGIN/examples/nuxt-fastapi.maat.json
DO=$PLUGIN/examples/bash-node.maat.json

# --- 0. the validator covers every construct used by the schema -------------------------------------------------
"$FIC_PY" -c '
import json, sys
NOTI = {"$schema", "$id", "title", "description", "default", "type", "required", "enum", "properties", "items",
        "additionalProperties", "pattern"}
def giro(s, k):
    extra = set(s) - NOTI
    if extra: print("costrutto non supportato in %s: %s" % (k or "(radice)", sorted(extra))); sys.exit(1)
    for n, x in s.get("properties", {}).items(): giro(x, k + "." + n)
    if isinstance(s.get("items"), dict): giro(s["items"], k + "[]")
    if s.get("additionalProperties", False) is not False:
        print("additionalProperties diverso da false in %s: il validatore conosce solo false" % (k or "(radice)")); sys.exit(1)
giro(json.load(open(sys.argv[1], encoding="utf-8")), "")
' "$PLUGIN/schemas/maat-config.schema.json" > "$T/out" 2>&1
check "schema: solo costrutti che il validatore interno conosce" '[ $? = 0 ]'

# --- 1. valid examples ---------------------------------------------------------------------------------------------
mc valida "$SS" > "$T/out" 2>&1; check "esempio nuxt-fastapi valido" '[ $? = 0 ]'
mc valida "$DO" > "$T/out" 2>&1; check "esempio bash-node valido" '[ $? = 0 ]'

# --- 2. minimal maat.json (R2: "5 lines") and defaults ---------------------------------------------------------------
mkdir -p "$T/min/.claude"
cat > "$T/min/.claude/maat.json" <<'EOF'
{"versione_schema": 1,
 "moduli": [{"nome": "app", "radice": ".",
             "comandi": {"test": "npm test -- {test}"}}]}
EOF
MIN=$T/min/.claude/maat.json
mc valida "$MIN" > "$T/out" 2>&1; check "maat.json minimo valido" '[ $? = 0 ]'
check "  modulo alla radice senza copia: nessun avviso sulla copia alla radice" '! grep -q "copia con radice_pacchetti" "$T/out"'
# 1.8.0 (D1-bis): moduli[].separatori_test, optional list of strings (the levels of the test names, nomi_test.py)
echo '{"versione_schema": 1, "harness": ">=1.8", "moduli": [{"nome": "app", "radice": ".", "separatori_test": ["/", "::"]}]}' > "$T/sep.json"
mc valida "$T/sep.json" > "$T/out" 2>&1; check "separatori_test: lista di stringhe valida" '[ $? = 0 ]'
check "  leggi moduli.0.separatori_test" '[ "$(MAAT_CONFIG=$T/sep.json mc leggi moduli.0.separatori_test 2>/dev/null | tr -d "\r")" != "" ]'
echo '{"versione_schema": 1, "moduli": [{"nome": "app", "radice": ".", "separatori_test": "/"}]}' > "$T/sep-ko.json"
mc valida "$T/sep-ko.json" > "$T/out" 2>&1; rc=$?
check "separatori_test non lista -> exit 1 con la chiave" '[ $rc = 1 ] && grep -qF "moduli.0.separatori_test" "$T/out"'
# (final review 1.8.0) the documented list «among /, ::, [» is checked: any other separator is refused (enum)
caso_sep_enum() { printf '%s\n' '{"versione_schema": 1, "harness": ">=1.8", "moduli": [{"nome": "app", "radice": ".", "separatori_test": ["/", "."]}]}' > "$T/sep-enum.json"
  "$FIC_PY" "$1" valida "$T/sep-enum.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": moduli.0.separatori_test.1: " "$T/out" && grep -qF "fuori elenco" "$T/out"; }
check "separatori_test con un separatore fuori elenco (.) -> exit 1 con la chiave dell elemento" 'caso_sep_enum "$MC"'
# 1.8.0 (D4, B12): moduli[].simbolo_mancante, optional list of regexes (a missing symbol of this runner, nomi_test.py)
echo '{"versione_schema": 1, "harness": ">=1.8", "moduli": [{"nome": "app", "radice": ".", "simbolo_mancante": ["unresolved reference: \\w+"]}]}' > "$T/sm.json"
mc valida "$T/sm.json" > "$T/out" 2>&1; check "simbolo_mancante: lista di regex valida" '[ $? = 0 ]'
echo '{"versione_schema": 1, "moduli": [{"nome": "app", "radice": ".", "simbolo_mancante": "x"}]}' > "$T/sm-ko.json"
mc valida "$T/sm-ko.json" > "$T/out" 2>&1; rc=$?
check "simbolo_mancante non lista -> exit 1 con la chiave" '[ $rc = 1 ] && grep -qF "moduli.0.simbolo_mancante" "$T/out"'
# 1.8.0 (A4, DA3): copia at the root of the repository -> valid (exit 0) with a warning on stderr, before the cycle
cat > "$T/copia-radice.json" <<'EOF'
{"versione_schema": 1,
 "moduli": [{"nome": "app", "radice": ".", "comandi": {"test": "npm test -- {test}"}, "copia": {"test": "true {test}"}}]}
EOF
caso_copia_radice() { "$FIC_PY" "${1:-$MC}" valida "$T/copia-radice.json" > "$T/out" 2>"$T/err"; local rc=$?; cat "$T/err" >> "$T/out"
  [ $rc = 0 ] && grep -qF "maat-config: $T/copia-radice.json: moduli.0 (app): copia con radice_pacchetti alla radice del repository non e' supportata (1.8.0); per la controprova usa un modulo senza copia, o metti radice_pacchetti in una sottocartella" "$T/err"; }
check "copia alla radice -> valido con l avviso (stderr) e il rimedio" 'caso_copia_radice'
MAAT_LINGUA=en "$FIC_PY" "$MC" valida "$T/copia-radice.json" > "$T/out" 2>&1
check "  en: the warning in English" 'grep -qF "moduli.0 (app): copia with radice_pacchetti at the root of the repository is not supported (1.8.0)" "$T/out"'
leggi() { MAAT_CONFIG=$MIN mc leggi "$1" 2>"$T/out"; }
check "default moduli.0.regola_test = accanto" '[ "$(leggi moduli.0.regola_test)" = accanto ]'
check "default moduli.0.ambiente = nativo" '[ "$(leggi moduli.0.ambiente)" = nativo ]'
check "default moduli.0.radice_pacchetti = radice (.)" '[ "$(leggi moduli.0.radice_pacchetti)" = . ]'
# alignment note from pk04b: the checks run at every level
check "default gate.full = test controlli lint build" '[ "$(leggi gate.full)" = "test controlli lint build" ]'
check "default gate.min = test controlli" '[ "$(leggi gate.min)" = "test controlli" ]'
check "default cartelle.lavoro" '[ "$(leggi cartelle.lavoro)" = .claude/.ai-workflow ]'
check "default piattaforma.copia_wsl = auto" '[ "$(leggi piattaforma.copia_wsl)" = auto ]'
check "default lingua = en" '[ "$(unset MAAT_LINGUA; leggi lingua)" = en ]'
check "default moduli.0.report = nessuno" '[ "$(leggi moduli.0.report)" = nessuno ]'
MAAT_CONFIG=$MIN mc leggi guardia.produzione > "$T/out" 2>&1; rc=$?
check "leggi: chiave assente -> exit 3" '[ $rc = 3 ] && grep -q "chiave assente" "$T/out"'
check "leggi --default" '[ "$(MAAT_CONFIG=$MIN mc leggi guardia.produzione --default nessuna)" = nessuna ]'
# without MAAT_CONFIG: <PROJECT_ROOT>/.claude/maat.json
check "senza MAAT_CONFIG: <PROJECT_ROOT>/.claude/maat.json" '[ "$(PROJECT_ROOT=$T/min mc leggi moduli.0.nome 2>&1)" = app ]'
MAAT_CONFIG=$MIN mc modulo-di README.md > "$T/out" 2>&1; rc=$?
check "radice \".\": modulo-di README.md -> app radice" '[ $rc = 0 ] && [ "$(cat "$T/out")" = "app radice" ]'
MAAT_CONFIG=$T/nessuno.json mc valida > "$T/out" 2>&1; rc=$?
check "file mancante -> exit 4 e /maat:setup" '[ $rc = 4 ] && grep -q "progetto non configurato: lancia /maat:setup" "$T/out"'

# --- 3. invalid cases: exit 1 and the key in the message --------------------------------------------------------------
M='{"nome":"app","radice":".","comandi":{"test":"npm test -- {test}"}}'
ko() { # <description> <json> <expected key> [expected text]
  printf '%s\n' "$2" > "$T/ko.json"
  mc valida "$T/ko.json" > "$T/out" 2>&1; local rc=$?
  KO_CHIAVE=$3 KO_TESTO=${4:-}
  check "non valido: $1" '[ $rc = 1 ] && grep -qF -- ": $KO_CHIAVE: " "$T/out" && grep -qF -- "$KO_TESTO" "$T/out"'
}
caso_sconosciuta() { printf '%s\n' "{\"versione_schema\":1,\"moduli\":[$M],\"sconosciuta\":1}" > "$T/k1.json"
  "$FIC_PY" "$1" valida "$T/k1.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": sconosciuta: chiave sconosciuta" "$T/out"; }
check "non valido: chiave sconosciuta (additionalProperties)" 'caso_sconosciuta "$MC"'
ko "regola_test fuori elenco (enum)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","regola_test":"vicino"}]}' moduli.0.regola_test "fuori elenco"
ko "moduli mancante (required)" '{"versione_schema":1}' moduli "obbligatoria"
ko "moduli oggetto (type)" '{"versione_schema":1,"moduli":{}}' moduli "tipo array"
ko "controlli senza glob (items + required)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","controlli":[{"comando":"bash -n {file}"}]}]}' moduli.0.controlli.0.glob "obbligatoria"
ko "cartella fuori elenco (properties + enum)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","comandi":{"test":{"comando":"t {test}","cartella":"altrove"}}}]}' moduli.0.comandi.test.cartella "fuori elenco"
ko "harness senza >= (pattern)" "{\"versione_schema\":1,\"harness\":\"1.0\",\"moduli\":[$M]}" harness "non rispetta la forma"
caso_s1() { printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","regola_test":"specchio"}]}' > "$T/k8.json"
  "$FIC_PY" "$1" valida "$T/k8.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": moduli.0.specchio: " "$T/out" && grep -q "(S1)" "$T/out"; }
check "non valido: specchio mancante (S1)" 'caso_s1 "$MC"'
ko "comandi.test senza {test} (S2)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","comandi":{"test":"npm test"}}]}' moduli.0.comandi.test "(S2)"
ko "controlli senza {file} (S2)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","controlli":[{"glob":"*.sh","comando":"bash -n"}]}]}' moduli.0.controlli.0.comando "(S2)"
ko "versione_schema futura (S3)" "{\"versione_schema\":2,\"moduli\":[$M]}" versione_schema "versione futura: aggiorna il plugin"
ko "comando numero (type lista)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","comandi":{"test":5}}]}' moduli.0.comandi.test "tipo string o object"
ko "lingua fuori elenco" "{\"versione_schema\":1,\"lingua\":\"fr\",\"moduli\":[$M]}" lingua "fuori elenco"
ko "lint_base senza {base?} (S4)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","lint_base":true,"comandi":{"lint":"eslint {file}"}}]}' moduli.0.comandi.lint "(S4)"
ko "test-fast.sh senza copia (S5)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","comandi":{"test":"bash {maat}/scripts/test-fast.sh {test}"}}]}' moduli.0.copia.test "(S5)"
ko "copia che chiama test-fast.sh (S6)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","comandi":{"test":"bash {maat}/scripts/test-fast.sh {test}"},"copia":{"test":"bash {maat}/scripts/test-fast.sh {test}"}}]}' moduli.0.copia.test "(S6)"
ko "copia.lint senza {file} (S7)" '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","copia":{"lint":[{"comando":"npx eslint"}]}}]}' moduli.0.copia.lint.0 "(S7)"
caso_s8() { printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","regola_test":"nessuna","comandi":{"test":"t {test}"}}]}' > "$T/ks8.json"
  "$FIC_PY" "$1" valida "$T/ks8.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": moduli.0.comandi.test: regola nessuna ma comando di test dichiarato (S8)" "$T/out"; }
check "non valido: regola nessuna con comandi.test (S8)" 'caso_s8 "$MC"'

# --- 4. modulo-di ----------------------------------------------------------------------------------------------------
caso_pacchetti() { local o; o=$(MAAT_CONFIG=$SS "$FIC_PY" "$1" modulo-di modules/app/packages/ui/y.ts 2>&1) && [ "$o" = "fe pacchetti" ]; }
check "modulo-di admin/x.vue -> fe radice" '[ "$(MAAT_CONFIG=$SS mc modulo-di modules/app/apps/admin/x.vue)" = "fe radice" ]'
check "modulo-di packages/ui/y.ts -> fe pacchetti (APP di gates.sh:107)" 'caso_pacchetti "$MC"'
check "modulo-di api/app/routers/a.py -> be radice" '[ "$(MAAT_CONFIG=$SS mc modulo-di modules/api/app/routers/a.py)" = "be radice" ]'
MAAT_CONFIG=$SS mc modulo-di README.md > "$T/out" 2>&1; rc=$?
check "modulo-di README.md -> stdout vuoto, exit 2" '[ $rc = 2 ] && [ ! -s "$T/out" ]'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":"a"},{"nome":"ab","radice":"a/b"}]}' > "$T/annidate.json"
caso_annidate() { [ "$(MAAT_CONFIG=$T/annidate.json "$FIC_PY" "$1" modulo-di a/b/x 2>&1)" = "ab radice" ] &&
                  [ "$(MAAT_CONFIG=$T/annidate.json "$FIC_PY" "$1" modulo-di a/y 2>&1)" = "a radice" ]; }
check "radici annidate: a/b/x -> ab, a/y -> a (vince la più lunga)" 'caso_annidate "$MC"'

# --- 5. comando: the strings of gates.sh 137-146 and 216 ------------------------------------------------------------
# Declared normalizations: repo root -> <repo>; report path -> <report>; the mirror-copy script
# (in gates.sh:58,130 `$(sq "$VF")` = '<repo>/script/test/vitest-fast.sh', quoted; in the plugin {maat} quoted plus
# /scripts/test-fast.sh = '<plugin root>'/scripts/test-fast.sh) -> '<VF>'. The expectations below are the literal
# form gates.sh produces, with the line reference.
R=$T/ss MR=$T/maatroot
cmd() { MAAT_CONFIG=$SS PROJECT_ROOT=$R MAAT_ROOT=$MR "$FIC_PY" "${MCX:-$MC}" comando "$@" 2>&1 |
        sed -e "s#$R/ev/tests-be.junit.xml#<report>#g" -e "s#'$MR'/scripts/test-fast.sh#'<VF>'#g" -e "s#$R#<repo>#g"; }
riga() { printf '%s\n%s' "$1" "$2"; }
# gates.sh:216  (cd "$ROOT/$API" && "$VPY" -m pytest -q --junitxml="$WEV/tests-be.junit.xml" "${BE_SEL[@]}"), VPY from 128
# (From the reference project the example has python [.venv312/bin/python, .venv/bin/python]: neither exists -> the last)
E_BE="<repo>/modules/api/.venv/bin/python -m pytest -q --junitxml=<report> 'tests/test_a.py' 'tests/routers/test_a_b.py'"
check "tests-be = comando eseguito di gates.sh:216, da modules/api" \
  '[ "$(cmd be test --test modules/api/tests/test_a.py --test modules/api/tests/routers/test_a_b.py --report "$R/ev/tests-be.junit.xml")" = "$(riga modules/api "$E_BE")" ]'
# gates.sh:141  CMD[tests-fe]="bash $(sq "$VF")$(join_q "${FE_SEL[@]}")", FE_SEL relative to ADM (110)
E_FE="bash '<VF>' 'components/x.test.ts'"
check "tests-fe = gates.sh:141, dalla radice del modulo" \
  '[ "$(cmd fe test --test modules/app/apps/admin/components/x.test.ts)" = "$(riga modules/app/apps/admin "$E_FE")" ]'
# gates.sh:145  CMD[lint]="bash $(sq "$VF") --lint${base:+ --base $(sq "$base")}$(join_q "${APP[@]}")"
E_LINT_BASE="bash '<VF>' --lint --base 'b' 'modules/app/apps/admin/x.vue' 'modules/app/packages/ui/y.ts'"
E_LINT="bash '<VF>' --lint 'modules/app/apps/admin/x.vue'"
caso_lint_base() { [ "$(MCX=$1 cmd fe lint --base b --file modules/app/apps/admin/x.vue --file modules/app/packages/ui/y.ts)" = \
  "$(riga . "$E_LINT_BASE")" ]; }
check "lint con base = gates.sh:145, dal repo" 'caso_lint_base "$MC"'
caso_lint_senza() { local o; o=$(MCX=$1 cmd fe lint --file modules/app/apps/admin/x.vue)
  [ "$o" = "$(riga . "$E_LINT")" ] && ! printf '%s' "$o" | grep -q -- --base; }
check "lint senza base: nessun --base (gates.sh:145)" 'caso_lint_senza "$MC"'
# gates.sh:146  CMD[build]="cd $(sq "$WROOT/modules/app") && npm run build:admin"
check "build = gates.sh:146, da radice_pacchetti" '[ "$(cmd fe build)" = "$(riga modules/app "npm run build:admin")" ]'
E_SPAZIO="bash '<VF>' 'a b.test.ts' 'c.test.ts'"
check "{test} con uno spazio: argomenti separati e quotati" \
  '[ "$(cmd fe test --test "modules/app/apps/admin/a b.test.ts" --test modules/app/apps/admin/c.test.ts)" = "$(riga modules/app/apps/admin "$E_SPAZIO")" ]'
MSP="$T/con spazio"
check "{maat} con uno spazio resta un solo argomento quotato" \
  '[ "$(MAAT_CONFIG=$SS PROJECT_ROOT=$R MAAT_ROOT=$MSP mc comando fe test --test modules/app/apps/admin/x.test.ts | tail -1)" = "bash '"'"'$MSP'"'"'/scripts/test-fast.sh '"'"'x.test.ts'"'"'" ]'
cmd fe test --test modules/api/tests/test_a.py > "$T/out"; rc=${PIPESTATUS[0]}
check "file fuori dalla cartella del comando -> exit 64" '[ $rc = 64 ]'
MAAT_CONFIG=$SS PROJECT_ROOT=$R mc comando be lint > "$T/out" 2>&1; rc=$?
check "comando non dichiarato -> exit 2" '[ $rc = 2 ] && grep -q "non dichiarato" "$T/out"'
check "FIC_GATES_VENV_PY vince su moduli[].python" \
  '[ "$(FIC_GATES_VENV_PY=$T/py.exe cmd be test --test modules/api/tests/test_a.py --report "$R/ev/tests-be.junit.xml" | tail -1)" = "$T/py.exe -m pytest -q --junitxml=<report> '"'"'tests/test_a.py'"'"'" ]'
check "controprova vitest: {test} relativo alla radice, {nome} quotato" \
  '[ "$(cmd fe controprova --test modules/app/apps/admin/a.test.ts --nome "il caso" --report r.json | tail -1)" = "CI=true npx vitest run '"'"'a.test.ts'"'"' -t '"'"'il caso'"'"' --reporter=default --reporter=json --outputFile.json=r.json" ]'
check "elenco-moduli" '[ "$(MAAT_CONFIG=$SS mc elenco-moduli | tr "\n" " ")" = "fe be " ]'

# --- 6. nuxt-fastapi example: guardia equal to guard.py and run-phase.sh (lines copied over) -------------------------
"$FIC_PY" -c '
import json, re, sys
c = json.load(open(sys.argv[1], encoding="utf-8"))["guardia"]
# PROD_RE of guard.py before the split (5f0d933:80-86), deploy-production included: it stays in rilascio too (review pk05)
attesi = [r"prod\.example\.internal", r"(?<![0-9.])10\.20\.30\.40(?![0-9])",
          r"(?<![-a-z0-9])(app|api|auth)\.example\.com",
          r"(?<![-a-z0-9.@])((www|api|app|auth)\.)?example\.org(?![-a-z0-9])",
          "script/prod/", "deploy-production", r"docker-compose\.prod", "run-and-clean-prod"]
assert c["produzione"] == attesi, c["produzione"]
assert c["rilascio"] == ["script/deploy-production.sh"]
# guard.py:129-130 (WRAPPER_SCRIPTS) and 310-311 (dev-sql.sh --apply denied)
inv = [x if isinstance(x, str) else x["script"] for x in c["involucri"]]
assert inv == ["script/dev/dev-exec.sh", "script/dev/dev-sql.sh", "script/rsync-once.sh",
               "script/test/vitest-fast.sh", "script/test/counterproof.sh"], inv
assert c["involucri"][1]["opzioni_negate"] == ["--apply"]
# run-phase.sh:537-538: the rsyncs, which are not release scripts, and `bash script/prod` (pk05: the current DENY, nothing lost)
assert c["vietati_extra"] == ["bash script/rsync-once.sh", "bash script/rsync.sh", "script/rsync-once.sh", "bash script/prod"]
# every probe matches at least one produzione regex
for s in c["sonde"]:
    assert any(re.search(r, "curl -s https://%s/" % s, re.I) for r in c["produzione"]), s
' "$SS" > "$T/out" 2>&1
check "guardia dell'esempio = guard.py:81-86,129-130 e run-phase.sh:537-538; sonde coperte" '[ $? = 0 ]'
o=$(MAAT_CONFIG=$SS mc sonda-produzione); rc=$?
check "sonda-produzione con sonde -> curl sulla prima, exit 0" '[ $rc = 0 ] && [ "$o" = "curl -s https://prod.example.internal/" ]'
o=$(MAAT_CONFIG=$MIN mc sonda-produzione); rc=$?
check "sonda-produzione senza guardia -> ripiego del nucleo, exit 3" '[ $rc = 3 ] && [ "$o" = "git push --force origin x" ]'
printf '%s\n' "{\"versione_schema\":1,\"guardia\":{\"produzione\":[],\"sonde\":[\"x.y\"]},\"moduli\":[$M]}" > "$T/vuota.json"
o=$(MAAT_CONFIG=$T/vuota.json mc sonda-produzione); rc=$?
check "sonda-produzione con produzione vuota -> ripiego, exit 3" '[ $rc = 3 ] && [ "$o" = "git push --force origin x" ]'

# --- 7. profiles: componi --------------------------------------------------------------------------------------------
env -u MAAT_LINGUA "$FIC_PY" "$MC" componi nuxt-vitest fastapi-pytest --radice fe=modules/app/apps/admin --radice be=modules/api > "$T/comp.json" 2>"$T/out"
check "componi nuxt-vitest + fastapi-pytest esce 0" '[ $? = 0 ]'
mc valida "$T/comp.json" > "$T/out" 2>&1; check "  e il risultato è valido" '[ $? = 0 ]'
"$FIC_PY" -c '
import json, sys
def pulisci(c):
    # only the project-specific parts: project sections, language, build, python, radice_pacchetti
    for k in ("guardia", "lingua", "verifica_remota", "contesto", "piano", "da_non_toccare", "generati"):
        c.pop(k, None)
    for m in c["moduli"]:
        # where the interpreter runs (python and its ambiente) is a project choice: in the reference project the
        # example be module runs in WSL, the fastapi-pytest profile stays nativo
        if "{python}" in json.dumps(m):
            m.pop("ambiente", None)
        m.pop("python", None); m.pop("radice_pacchetti", None); m.get("comandi", {}).pop("build", None)
        # pk04b-2: the read-only counterproof folders (copia_anche) belong to the project, not the profile
        m.pop("copia_anche", None)
    return c
def dipendenze(a, b):
    # pk04b-2: the links and dependency files of the profile are a subset of those of the example (the project
    # adds the monorepo folders, the repo node_modules and .venv312); then they are removed
    for ma, mb in zip(a["moduli"], b["moduli"]):
        for k in ("collega_nel_worktree", "file_dipendenze"):
            pa, pb = ma.pop(k, []), mb.pop(k, [])
            if not pa or any(x not in pb for x in pa):
                print("%s del modulo %s: il profilo %s non sta nell esempio %s" % (k, ma["nome"], pa, pb)); sys.exit(1)
def pulisci_chiave(c):
    for m in c["moduli"]:
        # pk04b-1: the chiave entries from the former gates.sh lines (vitest, eslint, deps, node_modules, pip) belong
        # to the example; the nuxt-vitest profile brings only tsconfig
        k = [v for v in m.get("chiave", []) if v.get("etichetta") == "tsconfig"]
        if k:
            m["chiave"] = k
        else:
            m.pop("chiave", None)
    return c
a = json.load(open(sys.argv[1], encoding="utf-8")); b = json.load(open(sys.argv[2], encoding="utf-8"))
assert a["lingua"] == "en", a.get("lingua")   # componi (used by /maat:setup) writes the default language
assert a["moduli"][0]["comandi"]["build"]["comando"] == "npm run build"
assert b["moduli"][0]["comandi"]["build"]["comando"] == "npm run build:admin"
assert a["moduli"][0]["radice_pacchetti"] == "modules/app/apps/admin" and b["moduli"][0]["radice_pacchetti"] == "modules/app"
a, b = pulisci(a), pulisci(b)
dipendenze(a, b)
a, b = pulisci_chiave(a), pulisci_chiave(b)
if a != b:
    print(json.dumps(a, indent=1, sort_keys=True)); print("---"); print(json.dumps(b, indent=1, sort_keys=True)); sys.exit(1)
' "$T/comp.json" "$SS" > "$T/out" 2>&1
check "componi equivale a examples/nuxt-fastapi.maat.json, tolte solo le parti del progetto" '[ $? = 0 ]'
for p in nuxt-vitest fastapi-pytest node-semplice generico-senza-test; do
  mc componi "$p" --radice m=. > "$T/p.json" 2>"$T/out" && mc valida "$T/p.json" > "$T/out" 2>&1
  check "profilo $p: componi da solo dà un maat.json valido" '[ $? = 0 ]'
done
mc componi nuxt-vitest > "$T/out" 2>&1; check "componi senza --radice -> exit 64" '[ $? = 64 ]'

# pk06, note C: without WSL (or outside Windows) /maat:setup proposes ambiente nativo: componi --nativo
mkdir -p "$T/nat-vuoto" "$T/nat-lb/web"; : > "$T/nat-lb/web/lint-baseline.mjs"
caso_nativo() { # [reader]: nuxt-vitest + fastapi-pytest --nativo -> valid, nativo, no mirror copy, copia_wsl no, no test-fast.sh
  PROJECT_ROOT=$T/nat-vuoto "$FIC_PY" "${1:-$MC}" componi nuxt-vitest fastapi-pytest --radice fe=web --radice be=api --nativo > "$T/nat.json" 2>"$T/out" &&
    "$FIC_PY" "${1:-$MC}" valida "$T/nat.json" >> "$T/out" 2>&1 &&
    "$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8"))
assert c["piattaforma"]["copia_wsl"] == "no", c.get("piattaforma")
for m in c["moduli"]:
    assert m.get("ambiente", "nativo") == "nativo", m["nome"]
    assert "copia" not in m, m["nome"]
    assert "test-fast.sh" not in json.dumps(m.get("comandi", {})), m["comandi"]
fe = c["moduli"][0]
assert fe["comandi"]["test"] == {"comando": "CI=true npx vitest run {test}", "cartella": "radice"}, fe["comandi"]["test"]
assert fe["comandi"]["lint"] == {"comando": "CI=true npx eslint --quiet {file}", "cartella": "radice"}, fe["comandi"]["lint"]
assert fe["lint_base"] is False
' "$T/nat.json" >> "$T/out" 2>&1
}
check "componi --nativo: ambiente nativo, niente copia, copia_wsl no, comandi della copia eseguiti nel repo" 'caso_nativo'
caso_nativo_lb() { # [reader]: with web/lint-baseline.mjs in the project --nativo picks the alternative of its se_esiste
  PROJECT_ROOT=$T/nat-lb "$FIC_PY" "${1:-$MC}" componi nuxt-vitest --radice fe=web --nativo > "$T/nat-lb.json" 2>"$T/out" &&
    "$FIC_PY" "${1:-$MC}" valida "$T/nat-lb.json" >> "$T/out" 2>&1 &&
    "$FIC_PY" -c 'import json, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))["moduli"][0]
assert m["comandi"]["lint"] == {"comando": "CI=true npm run -s lint -- {file}", "cartella": "radice"}, m["comandi"]["lint"]
' "$T/nat-lb.json" >> "$T/out" 2>&1
}
check "componi --nativo con lint-baseline.mjs nella radice del modulo -> lint = l'alternativa del suo se_esiste" 'caso_nativo_lb'
mc componi nuxt-vitest --radice fe=web > "$T/wsl.json" 2>"$T/out"
check "componi senza --nativo: nuxt-vitest resta ambiente wsl con copia" \
  '"$FIC_PY" -c "import json,sys; m=json.load(open(sys.argv[1]))[\"moduli\"][0]; sys.exit(0 if m[\"ambiente\"] == \"wsl\" and \"copia\" in m else 1)" "$T/wsl.json"'

# node-semplice: tests only if there are *.test.js files (se_presente)
mkdir -p "$T/ns/.claude" "$T/ns/pkg"
mc componi node-semplice --radice n=pkg > "$T/ns/.claude/maat.json"
MAAT_CONFIG=$T/ns/.claude/maat.json PROJECT_ROOT=$T/ns mc comando n test --test pkg/a.test.js > "$T/out" 2>&1; rc=$?
check "node-semplice senza *.test.js: test NOT RUN (dichiarato), exit 3" '[ $rc = 3 ] && grep -q "NOT RUN (dichiarato)" "$T/out"'
mkdir -p "$T/ns/pkg/lib"; : > "$T/ns/pkg/lib/a.test.js"
o=$(MAAT_CONFIG=$T/ns/.claude/maat.json PROJECT_ROOT=$T/ns mc comando n test --test pkg/lib/a.test.js 2>&1); rc=$?
check "node-semplice con *.test.js: node --test" '[ $rc = 0 ] && [ "$o" = "$(riga pkg "node --test '"'"'lib/a.test.js'"'"'")" ]'
o=$(MAAT_CONFIG=$T/ns/.claude/maat.json PROJECT_ROOT=$T/ns mc comando n controlli --file pkg/x.js --file README.md 2>&1); rc=$?
check "node-semplice: controlli node --check sul solo .js del modulo" '[ $rc = 0 ] && [ "$o" = "$(riga pkg "node --check '"'"'x.js'"'"'")" ]'

# generico-senza-test: {python} falls back to python3 from PATH; without it, the JSON check is NOT RUN (declared)
mkdir -p "$T/gen/.claude" "$T/vuoto"
mc componi generico-senza-test --radice g=. > "$T/gen/.claude/maat.json"
gen() { (cd "$T/vuoto" && PATH=$T/vuoto MAAT_CONFIG=$T/gen/.claude/maat.json PROJECT_ROOT=$T/gen "$FIC_PY" "$MC" comando g controlli "$@"); }
gen --file a.sh --file b.sh --file d/c.json > "$T/o1" 2> "$T/e1"; rc=$?
cp "$T/e1" "$T/out"
check "generico senza python3 né shellcheck: bash -n per file, JSON e shellcheck dichiarati" \
  '[ $rc = 0 ] && [ "$(cat "$T/o1")" = "$(printf ".\nbash -n '"'"'a.sh'"'"'\n.\nbash -n '"'"'b.sh'"'"'")" ] && grep -q "{python} -m json.tool {file} — NOT RUN (dichiarato)" "$T/e1" && grep -q "shellcheck {file} — NOT RUN (dichiarato): shellcheck assente" "$T/e1"'
gen --file d/c.json > "$T/out" 2>&1; rc=$?
check "generico: solo un JSON e niente python -> exit 3 (tutto saltato)" '[ $rc = 3 ]'
o=$(FIC_GATES_VENV_PY=$T/py.exe gen --file d/c.json 2>/dev/null)
check "generico: con un interprete, json.tool su un file per invocazione" '[ "$o" = "$(riga . "$T/py.exe -m json.tool '"'"'d/c.json'"'"'")" ]'

# --- 1.4.0, English (MAAT_LINGUA=en): the reasons from the catalog; «SALTATA: », the «NOT RUN (declared): » prefix and
# «python not found» are what gates.sh reads (gates.sh:220/229/262)
IT_RX='dichiarato|non trovato|assente|risolvibile|atteso|trovato|fuori elenco|sconosciut|deve contenere|serve copia|uso:|valido|progetto'
MAAT_LINGUA=en gen --file a.sh --file d/c.json > "$T/o1" 2> "$T/out"; rc=$?
check "en: controlli saltati -> SALTATA, NOT RUN (declared), python not found, niente italiano" '[ $rc = 0 ] && grep -qxF "maat-config: SALTATA: {python} -m json.tool {file} — NOT RUN (declared): python not found: {python} cannot be resolved" "$T/out" && grep -qxF "maat-config: SALTATA: shellcheck {file} — NOT RUN (declared): shellcheck missing" "$T/out" && ! grep -qE "$IT_RX" "$T/out"'
MAAT_LINGUA=en MAAT_CONFIG=$MIN mc leggi guardia.produzione > "$T/out" 2>&1; rc=$?
check "en: leggi, chiave assente -> exit 3, key missing" '[ $rc = 3 ] && grep -qx "maat-config: key missing: guardia.produzione" "$T/out"'
MAAT_LINGUA=en mc leggi > "$T/out" 2>&1; rc=$?
check "en: uso sbagliato -> 64, usage in inglese" '[ $rc = 64 ] && grep -qx "maat-config: usage: leggi <dotted.key> \[--default x\] | leggi --tutto" "$T/out"'
MAAT_LINGUA=en MAAT_CONFIG=$T/non-esiste.json mc leggi lingua > "$T/out" 2>&1; rc=$?
check "en: progetto non configurato -> 4, in inglese" '[ $rc = 4 ] && grep -q "^maat-config: project not configured: run /maat:setup (.*non-esiste.json missing)$" "$T/out"'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","regola_test":"vicino","comandi":{"test":5}}],"strana":1}' > "$T/ko-en.json"
MAAT_LINGUA=en mc valida "$T/ko-en.json" > "$T/out" 2>&1; rc=$?
check "en: errori di struttura in inglese, chiavi e valori come sono" '[ $rc = 1 ] && grep -qF ": moduli.0.regola_test: value \"vicino\" not in the list (allowed: " "$T/out" && grep -qF ": moduli.0.comandi.test: expected type string or object, found integer" "$T/out" && grep -qF ": strana: unknown key" "$T/out" && ! grep -qE "$IT_RX" "$T/out"'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","comandi":{"test":"bash {maat}/scripts/test-fast.sh x","lint":"eslint"}}]}' > "$T/ko-en2.json"
MAAT_LINGUA=en mc valida "$T/ko-en2.json" > "$T/out" 2>&1; rc=$?
check "en: errori semantici in inglese (S2, S5), le graffe del segnaposto intatte" '[ $rc = 1 ] && grep -qF ": moduli.0.comandi.test: the test command must contain {test} (S2)" "$T/out" && grep -qF ": moduli.0.copia.test: comandi.test uses test-fast.sh: copia.test is needed" "$T/out" && ! grep -qE "$IT_RX" "$T/out"'
MAAT_LINGUA=en mc valida "$MIN" > "$T/out" 2>&1; rc=$?
check "en: valida -> «<file> valid»" '[ $rc = 0 ] && grep -qx "maat-config: .*maat.json valid" "$T/out"'
# language from maat.json (no MAAT_LINGUA): maat_msg resolves it through carica() of this same reader. A message built
# inside that resolution must not resolve it again (T of maat-config.py): an invalid maat.json that says "it" gives
# English (invalid = en) and returns, without recursion
mkdir -p "$T/li"
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1],encoding="utf-8")); c["lingua"]=sys.argv[3]; json.dump(c,open(sys.argv[2],"w",encoding="utf-8"))' "$MIN" "$T/li/it.json" it
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1],encoding="utf-8")); c["lingua"]=sys.argv[3]; json.dump(c,open(sys.argv[2],"w",encoding="utf-8"))' "$MIN" "$T/li/en.json" en
"$FIC_PY" -c 'import json,sys; c=json.load(open(sys.argv[1],encoding="utf-8")); c["lingua"]="it"; c["strana"]=1; json.dump(c,open(sys.argv[2],"w",encoding="utf-8"))' "$MIN" "$T/li/ko.json"
o1=$(env -u MAAT_LINGUA MAAT_CONFIG=$T/li/it.json "$FIC_PY" "$MC" leggi guardia.produzione 2>&1)
o2=$(env -u MAAT_LINGUA MAAT_CONFIG=$T/li/en.json "$FIC_PY" "$MC" leggi guardia.produzione 2>&1)
o3=$(env -u MAAT_LINGUA "$FIC_PY" "$MC" valida "$T/li/ko.json" 2>&1); rc=$?
check "lingua da maat.json: it -> italiano, en -> inglese; maat.json non valido -> inglese, exit 1, senza ricorsione" \
  '[ "$o1" = "maat-config: chiave assente: guardia.produzione" ] && [ "$o2" = "maat-config: key missing: guardia.produzione" ] && [ $rc = 1 ] && printf "%s\n" "$o3" | grep -q ": strana: unknown key$" && ! printf "%s\n" "$o3" | grep -qE "Recursion|Traceback"' "$o1 | $o2 | $o3"
# the same from a caller that imported maat_msg first and loads this reader by path (blocks-independent.py, the
# embedded Python of gates.sh): one maat_msg module, the guard holds
o=$(cd "$T" && env -u MAAT_LINGUA MAAT_CONFIG=$T/li/ko.json "$FIC_PY" -c '
import importlib.util, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import maat_msg
s = importlib.util.spec_from_file_location("mc", sys.argv[2]); mc = importlib.util.module_from_spec(s); s.loader.exec_module(mc)
try:
    mc.carica()
except mc.Uscita as u:
    print("uscita", u.codice, maat_msg.lingua())
' "$HERE" "$MC" 2>&1)
check "chiamante con maat_msg gia importato: maat.json non valido -> uscita 1, lingua en, nessuna ricorsione" '[ "$(printf "%s\n" "$o" | tail -1)" = "uscita 1 en" ] && ! printf "%s\n" "$o" | grep -q Recursion' "$o"
# pk09 (pilot on a second project): the python3-from-PATH fallback does not yield the Store stub. Under …/WindowsApps/ it is probed with
# arguments and a timeout: exits 9009 (the stub) -> discarded; answers -c "import sys" (Python Install Manager) -> kept.
WA="$T/wa/Microsoft/WindowsApps"; mkdir -p "$WA"; WAU=$(cd "$WA" && pwd)   # /… form for the bash PATH
stub_wa() { # $1 exit code of the stub when called with arguments
  rm -f "$WA"/python3*
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) printf '@exit /b %s\r\n' "$1" > "$WA/python3.bat" ;;
    *) printf '#!/bin/sh\nexit %s\n' "$1" > "$WA/python3"; chmod +x "$WA/python3" ;;
  esac
}
pyg() { (cd "$T/vuoto" && PATH=${PYG_PATH:-$WAU} MAAT_CONFIG=$T/gen/.claude/maat.json PROJECT_ROOT=$T/gen "$FIC_PY" "${MCX:-$MC}" python g); }
caso_stub() { stub_wa 9009; pyg > "$T/out" 2>&1; [ $? = 3 ] && ! grep -q WindowsApps "$T/out"; }
check "python dal PATH: stub sotto WindowsApps che esce 9009 -> scartato (exit 3)" 'caso_stub'
stub_wa 0; o=$(pyg 2> "$T/out"); rc=$?
check "python dal PATH: sotto WindowsApps ma risponde a -c \"import sys\" -> tenuto" '[ $rc = 0 ] && case "$o" in */WindowsApps/python3*) true ;; *) false ;; esac'
# the stub is the FIRST python3 on PATH, a real python3 comes after (outside WindowsApps: no probe) -> the second
AL="$T/wa/altro"; mkdir -p "$AL"; ALU=$(cd "$AL" && pwd)
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) printf '@exit /b 0\r\n' > "$AL/python3.bat" ;;
  *) printf '#!/bin/sh\nexit 0\n' > "$AL/python3"; chmod +x "$AL/python3" ;;
esac
caso_dopo() { local o rc; stub_wa 9009; o=$(PYG_PATH="$WAU:$ALU" pyg 2> "$T/out"); rc=$?
  [ $rc = 0 ] && case "$o" in */wa/altro/python3*) true ;; *) false ;; esac; }
check "python dal PATH: stub sotto WindowsApps per primo, python3 vero dopo -> preso il secondo" 'caso_dopo'

# --- 8. bash interface: lib/maat-conf.sh ------------------------------------------------------------------------------
cp "$MIN" "$T/conf.json"
(
  export MAAT_CONFIG=$T/conf.json
  . "$HERE/lib/maat-conf.sh"
  maat_conf_carica || exit 11
  mv "$T/conf.json" "$T/conf.via"                     # after loading, the file is not reread
  [ "$(maat_conf moduli.0.regola_test)" = accanto ] || exit 12
  [ "$(maat_conf gate.full)" = "test controlli lint build" ] || exit 13
  maat_conf guardia.sonde 2>/dev/null; [ $? = 3 ] || exit 14
  [ "$(maat_conf guardia.sonde --default x)" = x ] || exit 15
  mv "$T/conf.via" "$T/conf.json"
  [ "$(maat_modulo_di README.md)" = "app radice" ] || exit 16
  [ "$(PROJECT_ROOT=$T maat_comando app test --test x.test.ts)" = "$(printf '.\nnpm test -- %s' "'x.test.ts'")" ] || exit 17
) > "$T/out" 2>&1
check "maat-conf.sh: maat_conf con cache per processo, maat_modulo_di, maat_comando" '[ $? = 0 ]'

# --- 8b. copia (pk04b-1): the command test-fast.sh runs INSIDE the mirror copy -----------------------------------------
# Expected: vitest-fast.sh:219-234 and 293 from before pk04b-1 (cwd <copy>/apps/admin, CI=true, cache at the root of the
# copy, lint-baseline.mjs -> npm run -s lint; messages from the root of the file's package).
CP="$T/copia"; mkdir -p "$CP/apps/admin" "$CP/packages/ui"
cc() { MAAT_CONFIG=$SS "$FIC_PY" "${MCX:-$MC}" comando-copia fe "$@" --copia "$CP" 2>&1; }
check "copia-modulo: l'unico modulo con copia, una riga per campo" \
  '[ "$(MAAT_CONFIG=$SS mc copia-modulo | tr "\n" "|")" = "fe|modules/app/apps/admin|modules/app|true|npx nuxi prepare|" ]'
check "copia.test: dalla radice nella copia, {test} relativo alla radice" \
  '[ "$(cc test --test apps/admin/tests/a.test.ts)" = "$(riga "$CP/apps/admin" "CI=true npx vitest run '"'"'tests/a.test.ts'"'"'")" ]'
caso_alt() { [ "$(MCX=$1 cc lint --file apps/admin/u/x.ts)" = "$(riga "$CP/apps/admin" "CI=true npx eslint --quiet 'u/x.ts'")" ]; }
check "copia.lint senza lint-baseline.mjs: seconda alternativa (npx eslint --quiet)" 'caso_alt "$MC"'
check "copia.lint con --cache: {cache?--cache --cache-location } valorizzato" \
  '[ "$(cc lint --file apps/admin/u/x.ts --cache "$CP/.fic-eslintcache-apps-admin" | tail -1)" = "CI=true npx eslint --cache --cache-location '"'"'$CP/.fic-eslintcache-apps-admin'"'"' --quiet '"'"'u/x.ts'"'"'" ]'
: > "$CP/apps/admin/lint-baseline.mjs"
check "copia.lint con lint-baseline.mjs nella copia: prima alternativa (npm run -s lint)" \
  '[ "$(cc lint --file apps/admin/u/x.ts)" = "$(riga "$CP/apps/admin" "CI=true npm run -s lint -- '"'"'u/x.ts'"'"'")" ]'
rm "$CP/apps/admin/lint-baseline.mjs"
check "copia.lint_messaggi: dalla radice del pacchetto (--pacchetto), file relativi a quella" \
  '[ "$(cc lint_messaggi --pacchetto packages/ui --file packages/ui/i.ts)" = "$(riga "$CP/packages/ui" "CI=true npx eslint --format compact --quiet '"'"'i.ts'"'"'")" ]'
cc test --test packages/ui/x.test.ts > "$T/out"; rc=$?
check "copia: file fuori dalla cartella del comando -> exit 64" '[ $rc = 64 ]'
MAAT_CONFIG=$SS MAAT_MODULO=be mc copia-modulo > "$T/out" 2>&1; rc=$?
check "copia-modulo: MAAT_MODULO di un modulo senza copia -> exit 2" '[ $rc = 2 ] && grep -q "non dichiara copia" "$T/out"'
"$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8")); m = dict(c["moduli"][0]); m["nome"] = "fe2"; m["radice"] = "modules/app/packages/ui"
c["moduli"].append(m); json.dump(c, open(sys.argv[2], "w", encoding="utf-8"))' "$SS" "$T/due.json"
MAAT_CONFIG=$T/due.json mc copia-modulo > "$T/out" 2>&1; rc=$?
check "copia-modulo: due moduli con copia senza MAAT_MODULO -> exit 64" '[ $rc = 64 ] && grep -q "moduli con copia: imposta MAAT_MODULO" "$T/out"'
check "  con MAAT_MODULO=fe2 -> fe2" '[ "$(MAAT_CONFIG=$T/due.json MAAT_MODULO=fe2 mc copia-modulo | head -2 | tr "\n" "|")" = "fe2|modules/app/packages/ui|" ]'

# --- 8c. required gates, selected tests, chiave entries, python (pk04b-1: gates.sh and finalize.sh) -------------------
gr() { MAAT_CONFIG=${GRC:-$SS} "$FIC_PY" "${MCX:-$MC}" gate-richiesti "$@" 2>&1 | tr '\t' ' ' | paste -sd '|' -; }
caso_ordine() { [ "$(FIC_BUILD_CHIUSURA=0 MCX=$1 gr std)" = "tests-be be test|tests-fe fe test" ]; }
check "gate-richiesti std (nuxt-fastapi, build alla chiusura spento = 1.8): tests-be, tests-fe, per etichetta" 'caso_ordine "$MC"'
check "gate-richiesti full: + lint e build senza suffisso (un solo modulo li dichiara)" '[ "$(gr full)" = "tests-be be test|tests-fe fe test|lint fe lint|build fe build" ]'
check "gate-richiesti legacy = std" '[ "$(gr legacy)" = "$(gr std)" ]'
check "gate-richiesti con due moduli che dichiarano lint e build: lint-<modulo>, build-<modulo>" \
  '[ "$(GRC=$T/due.json gr full | tr "|" "\n" | grep -E "^(lint|build)" | paste -sd "|" -)" = "lint-fe fe lint|lint-fe2 fe2 lint|build-fe fe build|build-fe2 fe2 build" ]'
check "gate-richiesti bash-node min: controlli a ogni livello, tests solo dei moduli con comando di test" \
  '[ "$(GRC=$DO gr min)" = "tests-agenti agenti test|tests-claude claude test|tests-console console test|controlli-agenti agenti controlli|controlli-claude claude controlli|controlli-console console controlli|controlli-script script controlli" ]'
check "  un file sotto la radice di un modulo senza comando di test aggiunge tests-<modulo> (NOT RUN in gates.sh)" \
  'GRC=$DO gr min --file deploy.sh | tr "|" "\n" | grep -qx "tests-script script test"'
MAAT_CONFIG=$SS mc gate-richiesti boh > "$T/out" 2>&1; rc=$?
check "gate-richiesti: livello sconosciuto -> exit 64" '[ $rc = 64 ]'
TD=$T/td; ADMT=$TD/modules/app/apps/admin; APIT=$TD/modules/api
mkdir -p "$ADMT/utils" "$ADMT/components/x" "$ADMT/altrove/deep" "$ADMT/node_modules/p" "$APIT/app/routers" "$APIT/tests/routers"
: > "$ADMT/utils/g.ts"; : > "$ADMT/utils/g.test.ts"; : > "$ADMT/components/x/Solo.vue"; : > "$ADMT/components/x/Riga.vue"
: > "$ADMT/altrove/deep/Riga.test.ts"; : > "$ADMT/node_modules/p/Riga.test.ts"
: > "$APIT/app/routers/goals.py"; : > "$APIT/tests/routers/test_goals.py"; : > "$APIT/tests/test_goals_extra.py"; : > "$APIT/tests/test_d.py"
td() { MAAT_CONFIG=$SS PROJECT_ROOT=$TD mc test-di "$@" 2>&1 | paste -sd '|' -; }
check "test-di accanto: il test con lo stesso nome nella cartella del sorgente" '[ "$(td fe --file modules/app/apps/admin/utils/g.ts)" = modules/app/apps/admin/utils/g.test.ts ]'
check "test-di accanto: altrimenti ovunque sotto la radice, node_modules escluso" '[ "$(td fe --file modules/app/apps/admin/components/x/Riga.vue)" = modules/app/apps/admin/altrove/deep/Riga.test.ts ]'
check "test-di accanto: un .vue senza test -> nessuno" '[ -z "$(td fe --file modules/app/apps/admin/components/x/Solo.vue)" ]'
check "test-di specchio: app/**/{m}.py -> tests/**/test_{m}*.py, ordinati" '[ "$(td be --file modules/api/app/routers/goals.py)" = "modules/api/tests/routers/test_goals.py|modules/api/tests/test_goals_extra.py" ]'
check "test-di specchio: un test toccato e' selezionato se esiste" '[ "$(td be --file modules/api/tests/test_d.py --file modules/api/tests/test_sparito.py)" = modules/api/tests/test_d.py ]'
check "chiave: le voci dell'esempio (etichetta, tipo, cartella)" \
  '[ "$(MAAT_CONFIG=$SS PROJECT_ROOT=$TD mc chiave fe | cut -f1-3 | tr "\t" " " | paste -sd "|" -)" = "vitest comando modules/app|eslint comando modules/app|deps comando modules/app|node_modules file modules/app|tsconfig file modules/app/apps/admin" ]'
check "chiave: {python} espanso con la precedenza (FIC_GATES_VENV_PY)" \
  'MAAT_CONFIG=$SS PROJECT_ROOT=$TD FIC_GATES_VENV_PY=$T/py.exe mc chiave be | cut -f4 | grep -qF "$T/py.exe -m pip freeze"'
check "python: l'interprete del modulo che usa {python}" '[ "$(MAAT_CONFIG=$SS PROJECT_ROOT=$TD FIC_GATES_VENV_PY=$T/py.exe mc python be)" = "$T/py.exe" ]'
MAAT_CONFIG=$SS PROJECT_ROOT=$TD mc python fe > "$T/out" 2>&1; rc=$?
check "python: un modulo che non usa {python} -> exit 2" '[ $rc = 2 ]'
check "python lista: nessuna alternativa esiste -> l'ultimo percorso" '[ "$(MAAT_CONFIG=$SS PROJECT_ROOT=$TD mc python be)" = "$TD/modules/api/.venv/bin/python" ]'
mkdir -p "$APIT/.venv312/bin" "$APIT/.venv/bin"; : > "$APIT/.venv312/bin/python"; : > "$APIT/.venv/bin/python"
check "python lista: vince la prima alternativa che esiste" '[ "$(MAAT_CONFIG=$SS PROJECT_ROOT=$TD mc python be)" = "$TD/modules/api/.venv312/bin/python" ]'
rm -rf "$APIT/.venv312"
check "python lista: poi la successiva" '[ "$(MAAT_CONFIG=$SS PROJECT_ROOT=$TD mc python be)" = "$TD/modules/api/.venv/bin/python" ]'
rm -rf "$APIT/.venv"

# --- 8b. generati (from the reference project): generated files that implement/fix may regenerate -------------
GR='modules/api/docs/operation-log.md | modules/api | PYTHONPATH=. .venv/bin/python tests/test_operation_log_docs.py | modules/api/tests/test_operation_log_docs.py'
check "generati: la voce dell'esempio, con l'ambiente del modulo della cartella" '[ "$(MAAT_CONFIG=$SS mc generati 2>"$T/out")" = "$GR | wsl" ]'
TG=$T/gen; mkdir -p "$TG/modules/api/docs" "$TG/modules/api/tests"
: > "$TG/modules/api/docs/operation-log.md"
printf '%s\n' 'DOC = "docs/operation-log.md"' > "$TG/modules/api/tests/test_operation_log_docs.py"
check "generati --verifica: la voce dell'esempio e' eseguibile sul progetto" \
  'MAAT_CONFIG=$SS PROJECT_ROOT=$TG mc generati --verifica > "$T/out" 2>&1 && grep -qx "generati: 1 voci verificate" "$T/out"'
MAAT_CONFIG=$MIN mc generati > "$T/out" 2>&1; rc=$?
check "generati: nessuna voce -> nessuna riga, exit 0" '[ $rc = 0 ] && [ ! -s "$T/out" ]'
check "generati: cartella fuori da ogni modulo -> ambiente nativo" \
  '[ "$(MAAT_CONFIG=$SS mc generati | cut -d"|" -f5)" = " wsl" ] && printf "%s\n" "{\"versione_schema\":1,\"moduli\":[{\"nome\":\"a\",\"radice\":\"src\",\"ambiente\":\"wsl\"}],\"generati\":[{\"percorso\":\"d/x.md\",\"cartella\":\"d\",\"comando\":\"gen.sh\",\"test\":\"t/x.test\"}]}" > "$T/gn.json" && [ "$(MAAT_CONFIG=$T/gn.json mc generati)" = "d/x.md | d | gen.sh | t/x.test | nativo" ]'
# counterproofs on a broken entry: every --verifica check turns red
GJ='{"percorso":"modules/api/docs/operation-log.md","cartella":"modules/api","comando":"PYTHONPATH=. .venv/bin/python tests/test_operation_log_docs.py","test":"modules/api/tests/test_operation_log_docs.py"}'
gv() { # <description> <json entry> <expected text>
  printf '%s\n' "{\"versione_schema\":1,\"moduli\":[{\"nome\":\"be\",\"radice\":\"modules/api\",\"ambiente\":\"wsl\"}],\"generati\":[$2]}" > "$T/gv.json"
  MAAT_CONFIG=$T/gv.json PROJECT_ROOT=$TG mc generati --verifica > "$T/out" 2>&1; local rc=$?
  GV_TESTO=$3; check "generati --verifica: $1" '[ $rc = 1 ] && grep -qF -- "$GV_TESTO" "$T/out"'
}
gv "generato assente" "${GJ/operation-log.md\"/operation-log-NO.md\"}" "ERRORE: generati.0: generato assente: modules/api/docs/operation-log-NO.md"
gv "cartella assente" "${GJ/\"cartella\":\"modules\/api\"/\"cartella\":\"modules/apiNO\"}" "ERRORE: generati.0: cartella assente: modules/apiNO"
gv "script del comando assente" "${GJ/tests\/test_operation_log_docs.py\",\"test\"/tests/test_NO.py\",\"test\"}" "ERRORE: generati.0: script del comando assente: modules/api/tests/test_NO.py"
gv "test assente" "${GJ/\"test\":\"modules\/api\/tests\/test_operation_log_docs.py\"/\"test\":\"modules/api/tests/test_NO.py\"}" "ERRORE: generati.0: test assente: modules/api/tests/test_NO.py"
: > "$TG/modules/api/tests/conftest.py"
gv "il test non nomina il generato" "${GJ/\"test\":\"modules\/api\/tests\/test_operation_log_docs.py\"/\"test\":\"modules/api/tests/conftest.py\"}" "non nomina operation-log.md"
gv "comando senza script" "${GJ/PYTHONPATH=. .venv\/bin\/python tests\/test_operation_log_docs.py/make docs}" "il comando non nomina uno script"
ko "generati: voce a tre campi (required)" "{\"versione_schema\":1,\"moduli\":[$M],\"generati\":[{\"percorso\":\"a.md\",\"cartella\":\".\",\"comando\":\"g.sh\"}]}" generati.0.test "obbligatoria"
ko "generati: | in un campo (pattern)" "{\"versione_schema\":1,\"moduli\":[$M],\"generati\":[{\"percorso\":\"a|b.md\",\"cartella\":\".\",\"comando\":\"g.sh\",\"test\":\"t.py\"}]}" generati.0.percorso "non rispetta la forma"
caso_s9() { printf '%s\n' "{\"versione_schema\":1,\"moduli\":[$M],\"generati\":[{\"percorso\":\"tests/x_golden.json\",\"cartella\":\".\",\"comando\":\"g.sh\",\"test\":\"tests/test_x_golden.py\"}]}" > "$T/ks9.json"
  "$FIC_PY" "$1" valida "$T/ks9.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": generati.0.percorso: golden, snapshot e base del lint non sono generati da rigenerare (S9)" "$T/out"; }
check "non valido: un golden fra i generati (S9)" 'caso_s9 "$MC"'
ko "uno snapshot fra i generati (S9)" "{\"versione_schema\":1,\"moduli\":[$M],\"generati\":[{\"percorso\":\"a.md\",\"cartella\":\".\",\"comando\":\"g.sh\",\"test\":\"__snapshots__/a.snap\"}]}" generati.0.test "(S9)"
ko "la base del lint fra i generati (S9)" "{\"versione_schema\":1,\"moduli\":[$M],\"generati\":[{\"percorso\":\"web/eslint-baseline.tsv\",\"cartella\":\"web\",\"comando\":\"lint-baseline.mjs\",\"test\":\"t.py\"}]}" generati.0.percorso "(S9)"
# the workers that launch plan-implementer (implement, fix) pass it the list: without it, the fix stops on
# `file non nominato dal piano`
for w in implement fix; do
  check "workers/$w.md passa maat-config.py generati all'implementer" 'grep -q "maat-config.py\" generati" "$PLUGIN/skills/full-implementation-cycle/workers/$w.md"'
done

# --- 8d. pk04b-2: preparati => preparazione (S10); importable functions equal to the commands ---------------------------
caso_s10() { printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","preparati":[".nuxt/tsconfig.json"]}]}' > "$T/ks10.json"
  "$FIC_PY" "$1" valida "$T/ks10.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": moduli.0.preparati: preparati chiede preparazione, il comando che li scrive (S10)" "$T/out"; }
check "non valido: preparati senza preparazione (S10)" 'caso_s10 "$MC"'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","preparati":[".nuxt/tsconfig.json"],"preparazione":"npx nuxi prepare"}]}' > "$T/s10ok.json"
mc valida "$T/s10ok.json" > "$T/out" 2>&1; check "preparati con preparazione: valido" '[ $? = 0 ]'
# 1.7.0: piano.taglia (the size of the cycle) needs "harness": ">=1.7" or newer (S11), so an older Maat refuses the file
caso_s11() { printf '%s\n' '{"versione_schema":1,"harness":">=1.6","moduli":[{"nome":"a","radice":"."}],"piano":{"taglia":{"automatica":true}}}' > "$T/ks11.json"
  "$FIC_PY" "$1" valida "$T/ks11.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ': harness: piano.taglia richiede "harness": ">=1.7" o successiva' "$T/out"; }
check "non valido: piano.taglia con harness >=1.6 (S11)" 'caso_s11 "$MC"'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":"."}],"piano":{"taglia":{}}}' > "$T/s11no.json"
mc valida "$T/s11no.json" > "$T/out" 2>&1; check "non valido: piano.taglia senza harness (S11)" '[ $? = 1 ] && grep -qF ": harness: piano.taglia richiede" "$T/out"'
for h in '>=1.7' '>=2.0' '>=1.10'; do
  printf '{"versione_schema":1,"harness":"%s","moduli":[{"nome":"a","radice":"."}],"piano":{"taglia":{"automatica":false,"soglie":{"file_sorgente":4,"righe":300},"parole_sicurezza":["frob\\\\w*"]}}}\n' "$h" > "$T/s11ok.json"
  mc valida "$T/s11ok.json" > "$T/out" 2>&1; check "piano.taglia completa con harness $h: valido" '[ $? = 0 ]'
done
printf '%s\n' '{"versione_schema":1,"harness":">=1.7","moduli":[{"nome":"a","radice":"."}],"piano":{"taglia":{"soglie":{"file":3}}}}' > "$T/s11k.json"
mc valida "$T/s11k.json" > "$T/out" 2>&1; check "non valido: una soglia sconosciuta in piano.taglia.soglie" '[ $? = 1 ] && grep -qF "piano.taglia.soglie.file" "$T/out"'
printf '%s\n' '{"versione_schema":1,"harness":">=1.5","moduli":[{"nome":"a","radice":"."}],"piano":{"migrazioni":["/m/"]}}' > "$T/s11c.json"
mc valida "$T/s11c.json" > "$T/out" 2>&1; check "compatibilita: un maat.json senza piano.taglia resta valido (harness >=1.5)" '[ $? = 0 ]'
# 1.8.0 (B9): ciclo.riprese, an integer >= 0, needs "harness": ">=1.8" or newer (S12)
caso_s12() { printf '%s\n' '{"versione_schema":1,"harness":">=1.7","moduli":[{"nome":"a","radice":"."}],"ciclo":{"riprese":1}}' > "$T/ks12.json"
  "$FIC_PY" "$1" valida "$T/ks12.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ': harness: ciclo.riprese richiede "harness": ">=1.8" o successiva' "$T/out"; }
check "non valido: ciclo.riprese con harness >=1.7 (S12)" 'caso_s12 "$MC"'
caso_s12n() { printf '%s\n' '{"versione_schema":1,"harness":">=1.8","moduli":[{"nome":"a","radice":"."}],"ciclo":{"riprese":-1}}' > "$T/ks12n.json"
  "$FIC_PY" "$1" valida "$T/ks12n.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ': ciclo.riprese: ciclo.riprese vale -1: deve essere un intero >= 0' "$T/out"; }
check "non valido: ciclo.riprese negativo (S12)" 'caso_s12n "$MC"'
for r in 0 2 5; do
  printf '{"versione_schema":1,"harness":">=1.8","moduli":[{"nome":"a","radice":"."}],"ciclo":{"riprese":%s}}\n' "$r" > "$T/s12ok.json"
  mc valida "$T/s12ok.json" > "$T/out" 2>&1; check "ciclo.riprese $r con harness >=1.8: valido" '[ $? = 0 ]'
done
printf '%s\n' '{"versione_schema":1,"harness":">=1.8","moduli":[{"nome":"a","radice":"."}],"ciclo":{"riprese":"2"}}' > "$T/s12s.json"
mc valida "$T/s12s.json" > "$T/out" 2>&1; check "non valido: ciclo.riprese stringa" '[ $? = 1 ] && grep -qF "ciclo.riprese" "$T/out"'
printf '%s\n' '{"versione_schema":1,"harness":">=1.8","moduli":[{"nome":"a","radice":"."}],"ciclo":{"tentativi":2}}' > "$T/s12k.json"
mc valida "$T/s12k.json" > "$T/out" 2>&1; check "non valido: una chiave sconosciuta in ciclo" '[ $? = 1 ] && grep -qF "ciclo.tentativi" "$T/out"'
# 1.8.0 (B12-B13 review): the module keys of 1.8 (simbolo_mancante, separatori_test) need "harness": ">=1.8" too (S13)
caso_s13() { # <reader> <key> <value JSON>
  printf '{"versione_schema":1,"harness":">=1.7","moduli":[{"nome":"a","radice":".","%s":%s}]}\n' "$2" "$3" > "$T/ks13.json"
  "$FIC_PY" "$1" valida "$T/ks13.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ": moduli.0.$2: moduli[].$2 richiede \"harness\": \">=1.8\" o successiva" "$T/out"; }
check "non valido: moduli[].simbolo_mancante con harness >=1.7 (S13)" 'caso_s13 "$MC" simbolo_mancante "[\"x\"]"'
check "non valido: moduli[].separatori_test con harness >=1.7 (S13)" 'caso_s13 "$MC" separatori_test "[\"/\"]"'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":".","simbolo_mancante":["x"]}]}' > "$T/ks13n.json"
mc valida "$T/ks13n.json" > "$T/out" 2>&1; check "non valido: moduli[].simbolo_mancante senza harness (S13, fail-closed)" '[ $? = 1 ] && grep -qF "moduli.0.simbolo_mancante" "$T/out"'
MAAT_CONFIG=$T/s11c.json mc leggi ciclo.riprese > "$T/out" 2>&1; rcl=$?
check "compatibilita: senza ciclo nessun default scritto nella configurazione risolta (il default 2 e del driver)" '[ $rcl = 3 ]'

# --- 8e. 1.9.0 (K2): the switch ciclo.correzione_test / FIC_CORREZIONE_TEST (maat-config.py opzione) and S14 ------------
k2cfg() { # <file> <ciclo JSON | -> : a maat.json with "harness": ">=1.9" and that ciclo (- = no ciclo)
  if [ "$2" = - ]; then printf '%s\n' '{"versione_schema":1,"harness":">=1.9","moduli":[{"nome":"a","radice":"."}]}' > "$1"
  else printf '{"versione_schema":1,"harness":">=1.9","moduli":[{"nome":"a","radice":"."}],"ciclo":%s}\n' "$2" > "$1"; fi; }
k2cfg "$T/k2-senza.json" -; k2cfg "$T/k2-vero.json" '{"correzione_test":true}'; k2cfg "$T/k2-falso.json" '{"correzione_test":false}'
printf '{"versione_schema":1,' > "$T/k2-rotto.json"
op() { # <reader> <maat.json> <name…> -> «<rc>|<stdout>|<stderr>» (FIC_CORREZIONE_TEST from the caller's environment)
  local o e rc; o=$(MAAT_CONFIG=$2 "$FIC_PY" "$1" opzione "${@:3}" 2>"$T/op-err"); rc=$?
  e=$(tr -d '\r' < "$T/op-err" | paste -sd '~' -); printf '%s|%s|%s' "$rc" "$(printf '%s' "$o" | tr -d '\r')" "$e"; }
AVV_K2='AVVISO: maat-config-190.opzione_illeggibile'
caso_k2_vuota() { [ "$(FIC_CORREZIONE_TEST= op "$1" "$T/k2-vero.json" correzione_test)" = "0|0|AVVISO: FIC_CORREZIONE_TEST illeggibile (\"\"): spento, STOP come in 1.8" ]; }
unset FIC_CORREZIONE_TEST FIC_BUILD_CHIUSURA
check "opzione correzione_test: chiave assente -> 1" '[ "$(op "$MC" "$T/k2-senza.json" correzione_test)" = "0|1|" ]'
check "opzione correzione_test: chiave true -> 1" '[ "$(op "$MC" "$T/k2-vero.json" correzione_test)" = "0|1|" ]'
check "opzione correzione_test: chiave false -> 0" '[ "$(op "$MC" "$T/k2-falso.json" correzione_test)" = "0|0|" ]'
check "opzione correzione_test: progetto senza maat.json -> 1 (chiave assente)" '[ "$(op "$MC" "$T/non-esiste.json" correzione_test)" = "0|1|" ]'
check "opzione correzione_test: FIC_CORREZIONE_TEST=0 con la chiave true -> 0 (la variabile vince)" '[ "$(FIC_CORREZIONE_TEST=0 op "$MC" "$T/k2-vero.json" correzione_test)" = "0|0|" ]'
check "opzione correzione_test: FIC_CORREZIONE_TEST=1 con la chiave false -> 1" '[ "$(FIC_CORREZIONE_TEST=1 op "$MC" "$T/k2-falso.json" correzione_test)" = "0|1|" ]'
check "opzione correzione_test: FIC_CORREZIONE_TEST=x -> 0 e l AVVISO su stderr, exit 0" \
  '[ "$(FIC_CORREZIONE_TEST=x op "$MC" "$T/k2-vero.json" correzione_test)" = "0|0|AVVISO: FIC_CORREZIONE_TEST illeggibile (\"x\"): spento, STOP come in 1.8" ]'
check "opzione correzione_test: FIC_CORREZIONE_TEST= vuota -> 0 e l AVVISO (illeggibile, non assente)" 'caso_k2_vuota "$MC"'
check "opzione correzione_test: maat.json non valido -> 0 e l AVVISO" \
  '[ "$(op "$MC" "$T/k2-rotto.json" correzione_test)" = "0|0|AVVISO: ciclo.correzione_test illeggibile ($T/k2-rotto.json): spento, STOP come in 1.8" ]'
check "opzione correzione_test (en): l AVVISO in inglese" \
  '[ "$(MAAT_LINGUA=en FIC_CORREZIONE_TEST=x op "$MC" "$T/k2-vero.json" correzione_test)" = "0|0|AVVISO: FIC_CORREZIONE_TEST unreadable (\"x\"): switched off, STOP as in 1.8" ]'
caso_k2_uso() { local r; r=$(op "$1" "$T/k2-vero.json" pippo); [ "${r%%|*}" = 64 ] && printf '%s' "$r" | grep -qF "uso: opzione correzione_test|build_chiusura"; }
check "opzione pippo -> exit 64 con la riga d uso" 'caso_k2_uso "$MC"'
check "opzione senza nome -> exit 64 con la riga d uso" 'r=$(op "$MC" "$T/k2-vero.json"); [ "${r%%|*}" = 64 ] && printf "%s" "$r" | grep -qF "uso: opzione correzione_test|build_chiusura"'
check "opzione con un argomento in piu -> exit 64" 'r=$(op "$MC" "$T/k2-vero.json" correzione_test x); [ "${r%%|*}" = 64 ]'
caso_s14() { # <reader> <harness> <ciclo key> -> invalid with the S14 message
  printf '{"versione_schema":1,"harness":"%s","moduli":[{"nome":"a","radice":"."}],"ciclo":{"%s":true}}\n' "$2" "$3" > "$T/ks14.json"
  "$FIC_PY" "$1" valida "$T/ks14.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ': harness: ciclo.correzione_test o ciclo.build_chiusura richiede "harness": ">=1.9" o più nuovo' "$T/out"; }
check "non valido: ciclo.correzione_test con harness >=1.8 (S14)" 'caso_s14 "$MC" ">=1.8" correzione_test'
check "non valido: ciclo.build_chiusura con harness >=1.8 (S14)" 'caso_s14 "$MC" ">=1.8" build_chiusura'
printf '%s\n' '{"versione_schema":1,"moduli":[{"nome":"a","radice":"."}],"ciclo":{"correzione_test":false}}' > "$T/ks14n.json"
mc valida "$T/ks14n.json" > "$T/out" 2>&1; check "non valido: ciclo.correzione_test senza harness (S14 e S12, fail-closed)" '[ $? = 1 ] && grep -qF ">=1.9" "$T/out"'
for f in k2-vero k2-falso; do mc valida "$T/$f.json" > "$T/out" 2>&1; check "$f: ciclo.correzione_test con harness >=1.9 valido" '[ $? = 0 ]'; done
printf '%s\n' '{"versione_schema":1,"harness":">=1.10","moduli":[{"nome":"a","radice":"."}],"ciclo":{"build_chiusura":false,"correzione_test":true}}' > "$T/ks14x.json"
mc valida "$T/ks14x.json" > "$T/out" 2>&1; check "valido: le due chiavi con harness >=1.10 (più nuovo)" '[ $? = 0 ]'
caso_s14t() { printf '%s\n' '{"versione_schema":1,"harness":">=1.9","moduli":[{"nome":"a","radice":"."}],"ciclo":{"correzione_test":"si"}}' > "$T/ks14t.json"
  "$FIC_PY" "$1" valida "$T/ks14t.json" > "$T/out" 2>&1; [ $? = 1 ] && grep -qF ': ciclo.correzione_test: ciclo.correzione_test è un booleano (true/false): "si"' "$T/out"; }
check "non valido: ciclo.correzione_test non booleano (S14)" 'caso_s14t "$MC"'
check "  opzione correzione_test sul file con la chiave non booleana -> 0 e l AVVISO" \
  '[ "$(op "$MC" "$T/ks14t.json" correzione_test)" = "0|0|AVVISO: ciclo.correzione_test illeggibile ($T/ks14t.json): spento, STOP come in 1.8" ]'

# --- 8f. 1.9.0 (K8, S4): the build at closing — opzione build_chiusura and the build rows of gate-richiesti ----------------
k2cfg "$T/k8-vero.json" '{"build_chiusura":true}'; k2cfg "$T/k8-falso.json" '{"build_chiusura":false}'
check "opzione build_chiusura: chiave assente -> 1" '[ "$(op "$MC" "$T/k2-senza.json" build_chiusura)" = "0|1|" ]'
check "opzione build_chiusura: chiave false -> 0" '[ "$(op "$MC" "$T/k8-falso.json" build_chiusura)" = "0|0|" ]'
check "opzione build_chiusura: FIC_BUILD_CHIUSURA=0 con la chiave true -> 0" '[ "$(FIC_BUILD_CHIUSURA=0 op "$MC" "$T/k8-vero.json" build_chiusura)" = "0|0|" ]'
check "opzione build_chiusura: FIC_BUILD_CHIUSURA=1 con la chiave false -> 1" '[ "$(FIC_BUILD_CHIUSURA=1 op "$MC" "$T/k8-falso.json" build_chiusura)" = "0|1|" ]'
check "opzione build_chiusura: FIC_BUILD_CHIUSURA=x -> 1 e l AVVISO build_illeggibile" \
  '[ "$(FIC_BUILD_CHIUSURA=x op "$MC" "$T/k8-falso.json" build_chiusura)" = "0|1|AVVISO: FIC_BUILD_CHIUSURA illeggibile (\"x\"): acceso, il build è richiesto" ]'
caso_k8_vuota() { [ "$(FIC_BUILD_CHIUSURA= op "$1" "$T/k8-falso.json" build_chiusura)" = "0|0|" ]; }
check "opzione build_chiusura: FIC_BUILD_CHIUSURA= vuota con la chiave false -> 0 (vale assente), niente AVVISO" 'caso_k8_vuota "$MC"'
check "opzione build_chiusura: maat.json non valido -> 1 e l AVVISO" \
  '[ "$(op "$MC" "$T/k2-rotto.json" build_chiusura)" = "0|1|AVVISO: ciclo.build_chiusura illeggibile ($T/k2-rotto.json): acceso, il build è richiesto" ]'
check "opzione build_chiusura (en): l AVVISO in inglese" \
  '[ "$(MAAT_LINGUA=en FIC_BUILD_CHIUSURA=2 op "$MC" "$T/k8-vero.json" build_chiusura)" = "0|1|AVVISO: FIC_BUILD_CHIUSURA unreadable (\"2\"): switched on, the build is required" ]'
grb() { gr "$@" | tr '|' '\n' | grep -E '^build' | paste -sd '|' -; }   # only the build rows (stderr included)
SSA=modules/app/apps/admin/utils/x.ts SSP=modules/app/packages/ui/b.ts SSB=modules/api/app/a.py
caso_k8_pac() { [ "$(MCX=$1 grb std --file "$SSP")" = "build fe build" ]; }
check "gate-richiesti std: file toccato sotto la radice del modulo con comandi.build -> riga build" '[ "$(grb std --file "$SSA")" = "build fe build" ]'
check "gate-richiesti std: solo un file sotto radice_pacchetti (instradato pacchetti) -> riga build" 'caso_k8_pac "$MC"'
check "gate-richiesti std: modulo con build non toccato -> nessuna riga build" '[ -z "$(grb std --file "$SSB")" ]'
check "gate-richiesti std: file fuori da ogni modulo -> riga build" '[ "$(grb std --file README.md --file "$SSB")" = "build fe build" ]'
check "gate-richiesti std senza nessun --file -> build di ogni modulo che lo dichiara" '[ "$(grb std)" = "build fe build" ]'
check "gate-richiesti min con un file del modulo -> nessuna riga build" '[ -z "$(grb min --file "$SSA")" ]'
check "gate-richiesti legacy = std, con i file" '[ "$(gr legacy --file "$SSA")" = "$(gr std --file "$SSA")" ] && [ "$(grb legacy --file "$SSA")" = "build fe build" ]'
check "gate-richiesti full: la regola dei file toccati vale anche in full (modulo non toccato -> nessuna)" '[ -z "$(grb full --file "$SSB")" ]'
check "gate-richiesti full spento: le righe di oggi (build di ogni modulo che lo dichiara)" \
  '[ "$(FIC_BUILD_CHIUSURA=0 gr full --file "$SSB")" = "tests-be be test|tests-fe fe test|lint fe lint|build fe build" ]'
# the same project with the key in maat.json ("harness": ">=1.9")
"$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8")); c["harness"] = ">=1.9"
for v, f in ((False, sys.argv[2]), (True, sys.argv[3])):
    c["ciclo"] = {"build_chiusura": v}; json.dump(c, open(f, "w", encoding="utf-8"))' "$SS" "$T/k8-ss-falso.json" "$T/k8-ss-vero.json"
check "gate-richiesti std, chiave false -> nessuna riga build (1.8)" '[ -z "$(GRC=$T/k8-ss-falso.json grb std --file "$SSA")" ]'
check "gate-richiesti std, FIC_BUILD_CHIUSURA=0 con la chiave true -> nessuna" '[ -z "$(FIC_BUILD_CHIUSURA=0 GRC=$T/k8-ss-vero.json grb std --file "$SSA")" ]'
check "gate-richiesti std, FIC_BUILD_CHIUSURA=x -> riga build e AVVISO build_illeggibile su stderr, exit 0" \
  'o=$(FIC_BUILD_CHIUSURA=x MAAT_CONFIG=$T/k8-ss-falso.json "$FIC_PY" "$MC" gate-richiesti std --file "$SSA" 2>"$T/k8err"); [ $? = 0 ] && printf "%s\n" "$o" | tr -d "\r" | grep -qx "$(printf "build\tfe\tbuild")" && grep -qF "AVVISO: FIC_BUILD_CHIUSURA illeggibile (\"x\"): acceso" "$T/k8err"'
check "gate-richiesti std, FIC_BUILD_CHIUSURA= vuota con la chiave false -> nessuna riga, niente AVVISO" \
  '[ "$(FIC_BUILD_CHIUSURA= GRC=$T/k8-ss-falso.json gr std --file "$SSA")" = "tests-be be test|tests-fe fe test" ]'
# nested module B under the radice_pacchetti of the frontend A, two modules with comandi.build (labels build-<m>)
cat > "$T/k8-annidato.json" <<'EOF'
{"versione_schema": 1,
 "moduli": [{"nome": "fe", "radice": "app/fe", "radice_pacchetti": "app", "comandi": {"build": "npm run build"}},
            {"nome": "ui", "radice": "app/ui"},
            {"nome": "be", "radice": "api", "comandi": {"build": "make"}},
            {"nome": "doc", "radice": "doc"}]}
EOF
check "gate-richiesti std: modulo B annidato nei radice_pacchetti di A, file sotto B -> build di A (non instradato ad A)" \
  '[ "$(GRC=$T/k8-annidato.json grb std --file app/ui/x.ts)" = "build-fe fe build" ]'
check "gate-richiesti std: file fuori da ogni modulo -> build di ogni modulo che lo dichiara, etichette build-<m>" \
  '[ "$(GRC=$T/k8-annidato.json grb std --file package.json)" = "build-be be build|build-fe fe build" ]'
check "gate-richiesti std: file di un modulo senza build e fuori dai pacchetti -> nessuna; etichetta sul conteggio dei moduli che lo dichiarano" \
  '[ -z "$(GRC=$T/k8-annidato.json grb std --file doc/a.md)" ] && [ "$(GRC=$T/k8-annidato.json grb std --file api/m.go)" = "build-be be build" ]'
imp() { # <reader> -> the outputs of the imported functions (MAAT_CONFIG_PY like plan-check.sh), one per line
  MAAT_CONFIG=$SS PROJECT_ROOT=$TD "$FIC_PY" -c '
import importlib.util, sys
s = importlib.util.spec_from_file_location("maat_config", sys.argv[1]); mc = importlib.util.module_from_spec(s); s.loader.exec_module(mc)
cfg, _p = mc.carica(); r = mc.risolto(cfg)
for f in ("modules/app/apps/admin/x.ts", "modules/app/packages/ui/b.ts", "modules/api/app/a.py", "README.md"):
    print(mc.modulo_di(r, f))
for c, l in mc.comando(cfg, "fe", "test", test=["modules/app/apps/admin/tests/a.test.ts"], root=sys.argv[2]):
    print(c); print(l)
try:
    mc.comando(cfg, "be", "lint", root=sys.argv[2])
except mc.Uscita as u:
    print("uscita %d" % u.codice)
' "$1" "$TD" 2>&1 | tr -d '\r'; }
IMP=$(printf '%s\n' "('fe', 'radice')" "('fe', 'pacchetti')" "('be', 'radice')" None)
IMP=$IMP$'\n'$(MAAT_CONFIG=$SS PROJECT_ROOT=$TD MAAT_ROOT=$PLUGIN mc comando fe test --test modules/app/apps/admin/tests/a.test.ts)$'\n'"uscita 2"
check "importato: modulo_di e comando danno quello che danno modulo-di e comando (CLI)" '[ "$(MAAT_ROOT=$PLUGIN imp "$MC")" = "$IMP" ]'

# --- 9. mutation counterproofs (the mutation must turn the case red) ----------------------------------------------------
mutante() { # <name> <sed expression> -> path of the mutated reader; empty if the sed changes nothing
  local d="$T/mut/$1"
  mkdir -p "$d/scripts"; cp -r "$PLUGIN/schemas" "$PLUGIN/profiles" "$d/"
  sed -e "$2" "$MC" > "$d/scripts/maat-config.py"
  cmp -s "$MC" "$d/scripts/maat-config.py" || printf '%s' "$d/scripts/maat-config.py"
}
m=$(mutante copia-radice 's/^        if m.get("copia") and norm(m.get("radice_pacchetti", m.get("radice", ""))) == "":$/        if False:/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"   # the catalog next to the mutant: the same text
check "controprova (1.8.0, A4): senza l avviso della copia alla radice -> rosso" '[ -n "$m" ] && ! caso_copia_radice "$m"'
m=$(mutante ap 's/elif ap is False:/elif False:/')
check "controprova: senza additionalProperties false la chiave sconosciuta passa -> rosso" '[ -n "$m" ] && ! caso_sconosciuta "$m"'
m=$(mutante s1 's/if m.get("regola_test") == "specchio" and "specchio" not in m:/if False:/')
check "controprova: S1 disattivato -> rosso" '[ -n "$m" ] && ! caso_s1 "$m"'
m=$(mutante s8 's/if m.get("regola_test") == "nessuna" and "test" in m.get("comandi", {}):/if False:/')
check "controprova: S8 disattivato -> rosso" '[ -n "$m" ] && ! caso_s8 "$m"'
m=$(mutante s9 's/if NON_GENERATI.search(g.get(k, "")):/if False:/')
check "controprova: S9 disattivato -> un golden fra i generati passa, rosso" '[ -n "$m" ] && ! caso_s9 "$m"'
m=$(mutante s10 's/if m.get("preparati") and not m.get("preparazione"):/if False:/')
check "controprova: S10 disattivato -> preparati senza preparazione passa, rosso" '[ -n "$m" ] && ! caso_s10 "$m"'
m=$(mutante s11 's/if not m or (int(m.group(1)), int(m.group(2))) < (1, 7):  # HARNESS-PER-TAGLIA/if False:/')
check "controprova: S11 disattivato -> piano.taglia con harness >=1.6 passa, rosso" '[ -n "$m" ] && ! caso_s11 "$m"'
m=$(mutante s12 's/if not m or (int(m.group(1)), int(m.group(2))) < (1, 8):  # HARNESS-PER-CICLO/if False:/')
check "controprova: S12 disattivato -> ciclo con harness >=1.7 passa, rosso" '[ -n "$m" ] && ! caso_s12 "$m"'
m=$(mutante s14 's/if not m or (int(m.group(1)), int(m.group(2))) < (1, 9):  # HARNESS-PER-OPZIONI-190/if False:/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"
check "controprova (1.9.0): S14 disattivato -> ciclo.correzione_test con harness >=1.8 passa, rosso" '[ -n "$m" ] && ! caso_s14 "$m" ">=1.8" correzione_test'
m=$(mutante vuota 's/    if v is not None:   # VUOTA-ILLEGGIBILE/    if v:   #/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"
check "controprova (1.9.0): FIC_CORREZIONE_TEST vuota letta come assente -> 1 senza AVVISO, rosso" '[ -n "$m" ] && ! caso_k2_vuota "$m"'
m=$(mutante uso 's/if len(args) != 1 or args\[0\] not in OPZIONI_190:/if len(args) != 1:/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"
check "controprova (1.9.0): opzione che accetta ogni nome -> opzione pippo non esce 64, rosso" '[ -n "$m" ] && ! caso_k2_uso "$m"'
m=$(mutante k8-pac 's/ or sotto(f, norm(m\["radice_pacchetti"\])):   # BUILD-PACCHETTI-190/:/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"
check "controprova (1.9.0, K8): il build filtrato sulla sola radice -> il file di un pacchetto non fa il build, rosso" '[ -n "$m" ] && ! caso_k8_pac "$m"'
m=$(mutante k8-vuota 's/        if v == "":   # BUILD-VUOTA-ASSENTE/        if False:   #/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"
check "controprova (1.9.0, K8): FIC_BUILD_CHIUSURA vuota illeggibile -> 1 con AVVISO, rosso" '[ -n "$m" ] && ! caso_k8_vuota "$m"'
m=$(mutante s12n 's/and r < 0:  # RIPRESE-NON-NEGATIVE/and False:/')
check "controprova: S12 senza il controllo del segno -> ciclo.riprese -1 passa, rosso" '[ -n "$m" ] && ! caso_s12n "$m"'
m=$(mutante s13 's/if not m or (int(m.group(1)), int(m.group(2))) < (1, 8):  # HARNESS-PER-MODULI-180/if False:/')
[ -z "$m" ] || cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"   # the catalog next to the mutant: it runs for real
check "controprova: S13 disattivato -> simbolo_mancante con harness >=1.7 passa (valida esce 0), rosso" '[ -n "$m" ] && ! caso_s13 "$m" simbolo_mancante "[\"x\"]" && "$FIC_PY" "$m" valida "$T/ks13.json" >/dev/null 2>&1'
m=$(mutante sep-enum 's/^/x/'); [ -z "$m" ] || { "$FIC_PY" - "$(dirname "$(dirname "$m")")/schemas/maat-config.schema.json" <<'EOF'
import json, sys
p = sys.argv[1]; s = json.load(open(p, encoding="utf-8"))
del s["properties"]["moduli"]["items"]["properties"]["separatori_test"]["items"]["enum"]
json.dump(s, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
EOF
  cp "$MC" "$m"; cp -r "$HERE/maat_msg.py" "$HERE/lib" "$(dirname "$m")/"; }   # the reader unchanged, the schema without the enum
check "controprova: schema senza l enum di separatori_test -> il separatore . passa, rosso" '[ -n "$m" ] && ! caso_sep_enum "$m"'
m=$(mutante moddi 's/^    return instrada(r, percorso)$/    return None/')
check "controprova: modulo_di importato che non instrada -> diverso dalla CLI, rosso" '[ -n "$m" ] && [ "$(MAAT_ROOT=$PLUGIN imp "$m")" != "$IMP" ]'
m=$(mutante corta 's/key=lambda c: -c\[0\]/key=lambda c: c[0]/g')
check "controprova: radice più corta -> a/b/x dà a, rosso" '[ -n "$m" ] && ! caso_annidate "$m"'
m=$(mutante pacchetti 's/if pacchetti:/if False:/')
check "controprova: senza ripiego su radice_pacchetti -> exit 2, rosso" '[ -n "$m" ] && ! caso_pacchetti "$m"'
m=$(mutante base 's/if v is None or v == "" or v == \[\]:/if False:/')
VB="--base ''"
check "controprova: {base?--base } come segnaposto normale -> compare --base vuoto, rosso" \
  '[ -n "$m" ] && ! caso_lint_senza "$m" && MCX=$m cmd fe lint --file modules/app/apps/admin/x.vue | grep -qF -- "$VB"'

m=$(mutante ordine 's/        for riga in sorted(g):/        for riga in g:/')
check "controprova: gate-richiesti nell'ordine dei moduli -> tests-fe prima di tests-be, rosso" '[ -n "$m" ] && ! caso_ordine "$m"'
m=$(mutante alt 's/if a.get("se_esiste") and not os.path.exists(/if a.get("se_esiste") and os.path.exists(/')
check "controprova: se_esiste rovesciato -> senza lint-baseline.mjs vince npm run, rosso" '[ -n "$m" ] && ! caso_alt "$m"'
m=$(mutante nativo 's/^        nativo(out)$/        pass/')
check "controprova: componi --nativo senza la trasformazione -> resta wsl con copia, rosso" '[ -n "$m" ] && ! caso_nativo "$m"'
m=$(mutante nativo-amb 's/            m\["ambiente"\] = "nativo"/            pass/')
check "controprova: --nativo che lascia ambiente wsl -> rosso" '[ -n "$m" ] && ! caso_nativo "$m"'
m=$(mutante nativo-lb 's/scelta = next((a for a in alt if applicabile(a, m)), None)/scelta = next((a for a in alt if not a.get("se_esiste")), None)/')
check "controprova: --nativo che scarta ogni alternativa con se_esiste -> resta eslint, rosso" '[ -n "$m" ] && ! caso_nativo_lb "$m"'
m=$(mutante nativo-lb-sempre 's/        if not a.get("se_esiste"):$/        if True:/')
check "controprova: --nativo che non guarda se_esiste -> senza il file vince npm run, rosso" '[ -n "$m" ] && ! caso_nativo "$m"'
m=$(mutante wa 's/if i == 2 and not python_risponde(w):/if False:/')
check "controprova: senza la sonda sotto WindowsApps lo stub dello Store e' tenuto, rosso" '[ -n "$m" ] && ! MCX=$m caso_stub'
m=$(mutante wa-dopo 's/w = python_dal_path(v, w)   #/w = None   #/')
check "controprova: senza la ricerca negli altri elementi del PATH il python3 vero dopo lo stub non si trova, rosso" '[ -n "$m" ] && ! MCX=$m caso_dopo'

# 1.9.3 (S11): a copia_anche that contains radice_pacchetti -> exit 1 with the key; a folder outside the module is valid
anche_cfg() { "$FIC_PY" -c 'import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8")); c["moduli"][0]["copia_anche"] = json.loads(sys.argv[3])
json.dump(c, open(sys.argv[2], "w", encoding="utf-8"))' "$SS" "$1" "$2"; }
anche_cfg "$T/anche-ok.json" '["dati", "modules/app/packages/ui"]'
mc valida "$T/anche-ok.json" > "$T/out" 2>&1; check "copia_anche fuori dal modulo (o dentro) -> valido" '[ $? = 0 ]'
caso_anche() { anche_cfg "$T/anche-ko.json" "[\"$2\"]"; "$FIC_PY" "${1:-$MC}" valida "$T/anche-ko.json" > "$T/out" 2>&1; local rc=$?
  [ $rc = 1 ] && grep -qF "maat-config: $T/anche-ko.json: moduli.0.copia_anche: $2 contiene la radice_pacchetti del modulo (modules/app)" "$T/out"; }
check "copia_anche [\".\"] contiene radice_pacchetti -> exit 1 (maat-config-193.anche_contains)" 'caso_anche "" .'
check "copia_anche [\"modules\"] (genitore del modulo) -> exit 1" 'caso_anche "" modules'
m=$(mutante anche 's/            if sotto(pac, norm(a)):  # ANCHE-CONTIENE/            if False:/')
check "controprova: senza il controllo copia_anche [\".\"] passa valida, rosso" '[ -n "$m" ] && ! caso_anche "$m" .'
# 1.9.3 (review): a copia_anche that is not a path inside the repository (.., absolute, a drive letter) -> exit 1
caso_percorso() { anche_cfg "$T/anche-p.json" "[\"$2\"]"; "$FIC_PY" "${1:-$MC}" valida "$T/anche-p.json" > "$T/out" 2>&1; local rc=$?
  [ $rc = 1 ] && grep -qF "maat-config: $T/anche-p.json: moduli.0.copia_anche: $2 non e' un percorso dentro il repository" "$T/out"; }
for a in ../fuori /tmp/fuori C:/fuori dati/../../fuori; do
  check "copia_anche [\"$a\"] fuori dal repository -> exit 1 (maat-config-193.anche_path)" "caso_percorso '' '$a'"
done
m=$(mutante percorso 's/^\( *\)if not rel_ok(norm(a)):  # ANCHE-PERCORSO$/\1if False:/')
check "controprova: senza il controllo copia_anche [\"../fuori\"] passa valida, rosso" '[ -n "$m" ] && ! caso_percorso "$m" ../fuori'

echo "maat-config.test.sh: $pass ok, $fail falliti"
[ "$fail" = 0 ]

judge instructions: Judge a test deviation of test-red. Answer with two lines: «Deviation verdict: ACCEPT | STOP — <reason>» and «Requirements still covered: <requirement IDs>». ACCEPT only if the change touches data, fixtures, internal names or the organization of the tests, never an assertion, a requirement, a file or a test name, and the assertion still proves every requirement of the row. If the prompt has a `diff file:` line, read that file whole with Read before judging; it is the diff of the test file. The `other row:` lines are other planned tests of the same file: their changes in the diff are planned and are not part of this deviation; judge only the change of the test row, and STOP if a change outside the scope of the other rows touches an assertion.
test row: | T3 | FR9, FR11, AC1 | `pkg/yqlib/operator_if_then_else_test.go::TestIfThenElseKeywordCompatibilityScenarios` (new) | red if: the five words used as paths inside a conditional do not parse: `Error parsing expression` | — |
trace row: | FR9 | P1, P2 | T3 |
trace row: | FR11 | P6, P7 | T1, T2, T3 |
other row: | T1 | FR1, FR2, FR3, FR4, FR5, FR6, FR7, FR8, FR11, AC1 | `pkg/yqlib/operator_if_then_else_test.go::TestIfThenElseOperatorScenarios` (new) | red if: on the base no conditional parses: `Error parsing expression` | `pkg/yqlib/operator_if_then_else.go` · `ifThenElseOperator` · `isTruthyNode(conditionResult)` → `!isTruthyNode(conditionResult)` · red if: `desc: first truthy condition wins` |
test file: pkg/yqlib/operator_if_then_else_test.go
deviation: test-data: T1, T3 — both test functions parse each scenario's expression first through a local helper ifThenElseExpressionParses in operator_if_then_else_test.go, which reports `Error parsing expression <expr> of <description>: <err>` with t.Errorf and skips that scenario, otherwise calls testScenario as before — the shared helper reported the parse failure at operators_test.go:84, not a position in the test file, and operators_test.go is out of scope; names, assertions, requirements, scenarios and expected outputs unchanged
diff --git a/pkg/yqlib/operator_if_then_else_test.go b/pkg/yqlib/operator_if_then_else_test.go
new file mode 100644
index 0000000..ff3c7eb
--- /dev/null
+++ b/pkg/yqlib/operator_if_then_else_test.go
@@ -0,0 +1,708 @@
+package yqlib
+
+import "testing"
+
+const ifThenElseTruthinessDocument = `- null
+- Null
+- NULL
+- ~
+-
+- !!null ""
+- false
+- !!bool no
+- !!bool off
+- 0
+- 0.0
+- -1
+- ""
+- "false"
+- "null"
+- no
+- []
+- {}
+- true
+- !!bool yes
+- !!bool on
+`
+
+var ifThenElseOperatorScenarios = []expressionScenario{
+	// FR1 - the form
+	{
+		description: "first truthy condition wins",
+		expression:  `if true then "a" elif true then "b" else "c" end`,
+		expected: []string{
+			"D0, P[], (!!str)::a\n",
+		},
+	},
+	{
+		description: "elif taken when the if condition is false",
+		expression:  `if false then "a" elif true then "b" elif true then "c" else "d" end`,
+		expected: []string{
+			"D0, P[], (!!str)::b\n",
+		},
+	},
+	{
+		description: "if then else",
+		document:    `{a: 1}`,
+		expression:  `if .a then "yes" else "no" end`,
+		expected: []string{
+			"D0, P[], (!!str)::yes\n",
+		},
+	},
+	{
+		description: "if then end",
+		document:    `{a: 1}`,
+		expression:  `if .a then "yes" end`,
+		expected: []string{
+			"D0, P[], (!!str)::yes\n",
+		},
+	},
+	{
+		description: "else taken when no condition is truthy",
+		document:    `{a: false}`,
+		expression:  `if .a then "yes" elif .b then "maybe" else "no" end`,
+		expected: []string{
+			"D0, P[], (!!str)::no\n",
+		},
+	},
+	{
+		description: "newlines between the parts",
+		document:    `{a: 1}`,
+		expression:  "if .a\nthen\n  1\nelse\n  2\nend",
+		expected: []string{
+			"D0, P[], (!!int)::1\n",
+		},
+	},
+	{
+		description: "keywords right next to brackets",
+		document:    `{a: 1}`,
+		expression:  `if(.a)then(1)else(2)end`,
+		expected: []string{
+			"D0, P[], (!!int)::1\n",
+		},
+	},
+	{
+		description: "branch value returned as it is",
+		document:    `{b: [1, 2]}`,
+		expression:  `if true then .b else .c end`,
+		expected: []string{
+			"D0, P[b], (!!seq)::[1, 2]\n",
+		},
+	},
+	{
+		description: "pipes in the condition and the branch without parentheses",
+		document:    `{a: 1, b: 2}`,
+		expression:  `if .a | . == 1 then .b | . + 1 else 0 end`,
+		expected: []string{
+			"D0, P[b], (!!int)::3\n",
+		},
+	},
+	{
+		description: "union in a branch without parentheses",
+		document:    `{a: 1}`,
+		expression:  `if .a then 1, 2 else 3 end`,
+		expected: []string{
+			"D0, P[], (!!int)::1\n",
+			"D0, P[], (!!int)::2\n",
+		},
+	},
+	{
+		description: "assignment in a branch without parentheses",
+		document:    `{a: 1, b: 2}`,
+		expression:  `if .a then .b = 5 else . end`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1, b: 5}\n",
+		},
+	},
+	// FR2 - truthiness
+	{
+		description: "truthiness of each falsy and truthy form",
+		document:    ifThenElseTruthinessDocument,
+		expression:  `[.[] | if . then "t" else "f" end]`,
+		expected: []string{
+			"D0, P[], (!!seq)::- f\n- f\n- f\n- f\n- f\n- f\n- f\n- f\n- f\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n",
+		},
+	},
+	// FR3 - each input separately
+	{
+		description: "each input separately",
+		document:    `[{x: 1, y: 2}, {y: 3}]`,
+		expression:  `.[] | if .x then .x else .y end`,
+		expected: []string{
+			"D0, P[0 x], (!!int)::1\n",
+			"D0, P[1 y], (!!int)::3\n",
+		},
+	},
+	{
+		description: "union as input",
+		document:    `{a: 1, b: 2}`,
+		expression:  `(.a, .b) | if . > 1 then "big" else "small" end`,
+		expected: []string{
+			"D0, P[], (!!str)::small\n",
+			"D0, P[], (!!str)::big\n",
+		},
+	},
+	{
+		description: "update applies to each matched node",
+		document:    `[1, 2, 3]`,
+		expression:  `.[] |= if . > 1 then "big" else "small" end`,
+		expected: []string{
+			"D0, P[], (!!seq)::[small, big, big]\n",
+		},
+	},
+	{
+		description: "in map without else",
+		document:    `[1, 2, 3]`,
+		expression:  `map(if . > 1 then . * 10 end)`,
+		expected: []string{
+			"D0, P[], (!!seq)::[1, 20, 30]\n",
+		},
+	},
+	{
+		description: "each document is an input",
+		document:    `a: 1`,
+		document2:   `a: false`,
+		expression:  `if .a then "yes" else "no" end`,
+		expected: []string{
+			"D0, P[], (!!str)::yes\n",
+			"D0, P[], (!!str)::no\n",
+		},
+	},
+	{
+		description: "each document is an input, branches keep their document",
+		document:    `{a: 1, b: 2}`,
+		document2:   `{a: false, b: 3}`,
+		expression:  `if .a then .a else .b end`,
+		expected: []string{
+			"D0, P[a], (!!int)::1\n",
+			"D1, P[b], (!!int)::3\n",
+		},
+	},
+	// FR4 - a condition with several results
+	{
+		description: "condition with several results",
+		expression:  `if (true, false) then "yes" else "no" end`,
+		expected: []string{
+			"D0, P[], (!!str)::yes\n",
+			"D0, P[], (!!str)::no\n",
+		},
+	},
+	{
+		description: "input first, then condition result",
+		document:    `[1, 3]`,
+		expression:  `.[] | if (. > 1, . > 2) then "y" else "n" end`,
+		expected: []string{
+			"D0, P[], (!!str)::n\n",
+			"D0, P[], (!!str)::n\n",
+			"D0, P[], (!!str)::y\n",
+			"D0, P[], (!!str)::y\n",
+		},
+	},
+	{
+		description: "splat as condition",
+		document:    `[1, null, false, 0]`,
+		expression:  `if .[] then "t" else "f" end`,
+		expected: []string{
+			"D0, P[], (!!str)::t\n",
+			"D0, P[], (!!str)::f\n",
+			"D0, P[], (!!str)::f\n",
+			"D0, P[], (!!str)::t\n",
+		},
+	},
+	{
+		description: "several results without else",
+		document:    `5`,
+		expression:  `if (true, false) then "yes" end`,
+		expected: []string{
+			"D0, P[], (!!str)::yes\n",
+			"D0, P[], (!!int)::5\n",
+		},
+	},
+	// FR5 - a condition with no result is falsy
+	{
+		description: "missing key is falsy",
+		document:    `{a: 1}`,
+		expression:  `if .b then "has b" else "no b" end`,
+		expected: []string{
+			"D0, P[], (!!str)::no b\n",
+		},
+	},
+	{
+		description: "missing key without else gives the input",
+		document:    `{a: 1}`,
+		expression:  `if .b then "has b" end`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1}\n",
+		},
+	},
+	{
+		description: "missing nested key is falsy",
+		document:    `{a: {}}`,
+		expression:  `if .a.b.c then 1 else 2 end`,
+		expected: []string{
+			"D0, P[], (!!int)::2\n",
+		},
+	},
+	{
+		description: "missing key in elif is falsy",
+		document:    `{a: 1}`,
+		expression:  `if .x then 1 elif .y then 2 else 3 end`,
+		expected: []string{
+			"D0, P[], (!!int)::3\n",
+		},
+	},
+	{
+		description: "condition with no result on empty array",
+		document:    `[]`,
+		expression:  `if .[] then "t" else "f" end`,
+		expected: []string{
+			"D0, P[], (!!str)::f\n",
+		},
+	},
+	{
+		description: "condition with no result from select",
+		document:    `3`,
+		expression:  `if select(. > 5) then "big" else "small" end`,
+		expected: []string{
+			"D0, P[], (!!str)::small\n",
+		},
+	},
+	// FR6 - no else
+	{
+		description: "no else gives the input unchanged",
+		document:    `{a: false, b: 2}`,
+		expression:  `if .a then "yes" end`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: false, b: 2}\n",
+		},
+	},
+	{
+		description: "no else in an update keeps the value",
+		document:    `[1, 2, 3]`,
+		expression:  `.[] |= if . == 2 then "two" end`,
+		expected: []string{
+			"D0, P[], (!!seq)::[1, two, 3]\n",
+		},
+	},
+	{
+		description: "elif chain without else",
+		document:    `[1, 2, 3]`,
+		expression:  `.[] | if . == 1 then "one" elif . == 2 then "two" end`,
+		expected: []string{
+			"D0, P[], (!!str)::one\n",
+			"D0, P[], (!!str)::two\n",
+			"D0, P[2], (!!int)::3\n",
+		},
+	},
+	// FR7 - branches are ordinary expressions
+	{
+		description: "every result of the branch",
+		document:    `{a: 1, x: 2, y: 3, z: 4}`,
+		expression:  `if .a then .x, .y else .z end`,
+		expected: []string{
+			"D0, P[x], (!!int)::2\n",
+			"D0, P[y], (!!int)::3\n",
+		},
+	},
+	{
+		description: "conditional as the left side of an assignment, then branch",
+		document:    `{enabled: true, a: 1, b: 2}`,
+		expression:  `(if .enabled then .a else .b end) = 10`,
+		expected: []string{
+			"D0, P[], (!!map)::{enabled: true, a: 10, b: 2}\n",
+		},
+	},
+	{
+		description: "conditional as the left side of an assignment, else branch",
+		document:    `{enabled: false, a: 1, b: 2}`,
+		expression:  `(if .enabled then .a else .b end) = 10`,
+		expected: []string{
+			"D0, P[], (!!map)::{enabled: false, a: 1, b: 10}\n",
+		},
+	},
+	{
+		description: "conditional as the left side of an update",
+		document:    `{a: 1, b: 2, c: 3}`,
+		expression:  `(if .a then .b else .c end) |= . + 1`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1, b: 3, c: 3}\n",
+		},
+	},
+	{
+		description: "conditional as the argument of del",
+		document:    `{a: 1, b: 2, c: 3}`,
+		expression:  `del(if .a then .b else .c end)`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1, c: 3}\n",
+		},
+	},
+	{
+		description: "conditional results keep their paths",
+		document:    `{a: 1, x: {y: 2}}`,
+		expression:  `(if .a then .x.y else .z end) | path`,
+		expected: []string{
+			"D0, P[x y], (!!seq)::- x\n- y\n",
+		},
+	},
+	{
+		description: "condition never creates a key in an assignment",
+		document:    `{a: 1}`,
+		expression:  `(if .b then .x else .y end) = 1`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1, y: 1}\n",
+		},
+	},
+	{
+		description: "nested condition never creates a key in an assignment",
+		document:    `{a: 1}`,
+		expression:  `(if .c.d then .x else .y end) = 1`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1, y: 1}\n",
+		},
+	},
+	{
+		description: "conditional as the right side of an assignment",
+		document:    `{a: 1}`,
+		expression:  `.c = (if .b then "yes" else "no" end)`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: 1, c: no}\n",
+		},
+	},
+	{
+		description: "variables bound outside are visible",
+		document:    `{a: 5}`,
+		expression:  `.a as $x | if $x == 5 then "five" else "other" end`,
+		expected: []string{
+			"D0, P[], (!!str)::five\n",
+		},
+	},
+	{
+		description: "a branch binds its own variable",
+		document:    `{a: 5}`,
+		expression:  `if .a then .a as $v | $v + 1 else 0 end`,
+		expected: []string{
+			"D0, P[a], (!!int)::6\n",
+		},
+	},
+	// FR8 - a conditional is one term
+	{
+		description: "traversal right after end",
+		document:    `{a: 1, b: 7}`,
+		expression:  `if .a then . end.b`,
+		expected: []string{
+			"D0, P[b], (!!int)::7\n",
+		},
+	},
+	{
+		description: "index right after end",
+		document:    `{a: 1, b: [5, 6]}`,
+		expression:  `if .a then .b end[0]`,
+		expected: []string{
+			"D0, P[b 0], (!!int)::5\n",
+		},
+	},
+	{
+		description: "followed by as",
+		document:    `{a: 1, b: 2}`,
+		expression:  `if .a then .b end as $v | $v + 1`,
+		expected: []string{
+			"D0, P[b], (!!int)::3\n",
+		},
+	},
+	{
+		description: "followed by a pipe and another conditional",
+		document:    `{a: 1, b: 2}`,
+		expression:  `if .a then .b end | if . > 1 then "big" else "small" end`,
+		expected: []string{
+			"D0, P[], (!!str)::big\n",
+		},
+	},
+	{
+		description: "arithmetic after the conditional",
+		expression:  `if 1 then 2 else 3 end * 2`,
+		expected: []string{
+			"D0, P[], (!!int)::4\n",
+		},
+	},
+	{
+		description: "arithmetic before the conditional",
+		document:    `{a: 1}`,
+		expression:  `10 - if .a then 1 else 2 end`,
+		expected: []string{
+			"D0, P[], (!!int)::9\n",
+		},
+	},
+	{
+		description: "union after the conditional",
+		document:    `{a: 1}`,
+		expression:  `if .a then 1 end, 5`,
+		expected: []string{
+			"D0, P[], (!!int)::1\n",
+			"D0, P[], (!!int)::5\n",
+		},
+	},
+	{
+		description: "union before the conditional",
+		document:    `{a: 1}`,
+		expression:  `1, if .a then 2 end`,
+		expected: []string{
+			"D0, P[], (!!int)::1\n",
+			"D0, P[], (!!int)::2\n",
+		},
+	},
+	{
+		description: "inside a collection and an object",
+		document:    `{a: 1}`,
+		expression:  `[if .a then "x" else "y" end + "!", {"k": if .b then 1 else 2 end}]`,
+		expected: []string{
+			"D0, P[], (!!seq)::- x!\n- k: 2\n",
+		},
+	},
+	{
+		description: "as the argument of select",
+		document:    `[1, 2, 3]`,
+		expression:  `.[] | select(if . > 1 then true else false end)`,
+		expected: []string{
+			"D0, P[1], (!!int)::2\n",
+			"D0, P[2], (!!int)::3\n",
+		},
+	},
+	{
+		description: "as the argument of with",
+		document:    `{a: 3}`,
+		expression:  `with(.a; . = if . > 0 then "pos" else "neg" end)`,
+		expected: []string{
+			"D0, P[], (!!map)::{a: pos}\n",
+		},
+	},
+	{
+		description: "nested in a then",
+		document:    `{a: 1}`,
+		expression:  `if .a then if .b then 1 else 2 end else 3 end`,
+		expected: []string{
+			"D0, P[], (!!int)::2\n",
+		},
+	},
+	{
+		description: "nested in a condition without parentheses",
+		document:    `{a: 1, b: false, c: true}`,
+		expression:  `if if .a then .b else .c end then "y" else "n" end`,
+		expected: []string{
+			"D0, P[], (!!str)::n\n",
+		},
+	},
+	{
+		description: "nested in a condition with parentheses",
+		document:    `{a: false, b: false, c: true}`,
+		expression:  `if (if .a then .b else .c end) then "y" else "n" end`,
+		expected: []string{
+			"D0, P[], (!!str)::y\n",
+		},
+	},
+	{
+		description: "nested in an elif condition",
+		document:    `{a: 1}`,
+		expression:  `if .x then 1 elif if .a then true end then 2 else 3 end`,
+		expected: []string{
+			"D0, P[], (!!int)::2\n",
+		},
+	},
+	{
+		description: "nested in an else",
+		document:    `{a: 1}`,
+		expression:  `if .x then 1 elif .y then 2 else if .a then 3 else 4 end end`,
+		expected: []string{
+			"D0, P[], (!!int)::3\n",
+		},
+	},
+	{
+		description: "condition built with and and or",
+		document:    `{a: true, b: false}`,
+		expression:  `if .a and .b then 1 elif .a or .b then 2 else 3 end`,
+		expected: []string{
+			"D0, P[], (!!int)::2\n",
+		},
+	},
+	{
+		description: "condition built with alternative",
+		document:    `{a: 1}`,
+		expression:  `if .x // .a then "y" else "n" end`,
+		expected: []string{
+			"D0, P[], (!!str)::y\n",
+		},
+	},
+	{
+		description: "condition built with a comparison",
+		document:    `{a: 2}`,
+		expression:  `if .a >= 2 then "y" else "n" end`,
+		expected: []string{
+			"D0, P[], (!!str)::y\n",
+		},
+	},
+}
+
+func TestIfThenElseOperatorScenarios(t *testing.T) {
+	for _, tt := range ifThenElseOperatorScenarios {
+		if !ifThenElseExpressionParses(t, &tt) {
+			continue
+		}
+		testScenario(t, &tt)
+	}
+}
+
+var ifThenElseKeywordCompatibilityScenarios = []expressionScenario{
+	{
+		description: "path .if",
+		document:    `{if: 1, then: 2, elif: 3, else: 4, end: 5}`,
+		expression:  `.if`,
+		expected:    []string{"D0, P[if], (!!int)::1\n"},
+	},
+	{
+		description: "path .then",
+		document:    `{if: 1, then: 2, elif: 3, else: 4, end: 5}`,
+		expression:  `.then`,
+		expected:    []string{"D0, P[then], (!!int)::2\n"},
+	},
+	{
+		description: "path .elif",
+		document:    `{if: 1, then: 2, elif: 3, else: 4, end: 5}`,
+		expression:  `.elif`,
+		expected:    []string{"D0, P[elif], (!!int)::3\n"},
+	},
+	{
+		description: "path .else",
+		document:    `{if: 1, then: 2, elif: 3, else: 4, end: 5}`,
+		expression:  `.else`,
+		expected:    []string{"D0, P[else], (!!int)::4\n"},
+	},
+	{
+		description: "path .end",
+		document:    `{if: 1, then: 2, elif: 3, else: 4, end: 5}`,
+		expression:  `.end`,
+		expected:    []string{"D0, P[end], (!!int)::5\n"},
+	},
+	{
+		description: "path .if.then.else.end",
+		document:    `{if: {then: {else: {end: 5}}}}`,
+		expression:  `.if.then.else.end`,
+		expected:    []string{"D0, P[if then else end], (!!int)::5\n"},
+	},
+	{
+		description: "path .a.end",
+		document:    `{a: {end: 1}}`,
+		expression:  `.a.end`,
+		expected:    []string{"D0, P[a end], (!!int)::1\n"},
+	},
+	{
+		description: "quoted key path",
+		document:    `{if: 1}`,
+		expression:  `.["if"]`,
+		expected:    []string{"D0, P[if], (!!int)::1\n"},
+	},
+	{
+		description: "path .if with index",
+		document:    `{if: [7]}`,
+		expression:  `.if[0]`,
+		expected:    []string{"D0, P[if 0], (!!int)::7\n"},
+	},
+	{
+		description: "keys in an object construction",
+		document:    `{a: 1, b: 2}`,
+		expression:  `{"if": .a, "end": .b}`,
+		expected:    []string{"D0, P[], (!!map)::if: 1\nend: 2\n"},
+	},
+	{
+		description: "has then",
+		document:    `{then: 1}`,
+		expression:  `has("then")`,
+		expected:    []string{"D0, P[], (!!bool)::true\n"},
+	},
+	{
+		description: "assign to .then",
+		document:    `{then: 1}`,
+		expression:  `.then = 9`,
+		expected:    []string{"D0, P[], (!!map)::{then: 9}\n"},
+	},
+	{
+		description: "update .end",
+		document:    `{end: 1}`,
+		expression:  `.end |= . + 1`,
+		expected:    []string{"D0, P[], (!!map)::{end: 2}\n"},
+	},
+	{
+		description: "delete .else",
+		document:    `{else: 1, a: 2}`,
+		expression:  `del(.else)`,
+		expected:    []string{"D0, P[], (!!map)::{a: 2}\n"},
+	},
+	{
+		description: "keys",
+		document:    `{if: 1, end: 2}`,
+		expression:  `keys`,
+		expected:    []string{"D0, P[], (!!seq)::- if\n- end\n"},
+	},
+	{
+		description: "with_entries",
+		document:    `{if: 1, end: 2}`,
+		expression:  `with_entries(.value += 1)`,
+		expected:    []string{"D0, P[], (!!map)::if: 2\nend: 3\n"},
+	},
+	{
+		description: "variable $if",
+		expression:  `"x" as $if | $if`,
+		expected:    []string{"D0, P[], (!!str)::x\n"},
+	},
+	{
+		description: "variable $end",
+		expression:  `1 as $end | $end + 1`,
+		expected:    []string{"D0, P[], (!!int)::2\n"},
+	},
+	{
+		description: "keywords in a string",
+		expression:  `"if . then 1 end"`,
+		expected:    []string{"D0, P[], (!!str)::if . then 1 end\n"},
+	},
+	{
+		description: "keyword compared as a string",
+		document:    `[if, end]`,
+		expression:  `.[] | select(. == "end")`,
+		expected:    []string{"D0, P[1], (!!str)::end\n"},
+	},
+	{
+		description: "words that begin with the keywords",
+		document:    `{endpoint: 1, ifs: 2, elsewhere: 3, thenx: 4, elifs: 5}`,
+		expression:  `.endpoint, .ifs, .elsewhere, .thenx, .elifs`,
+		expected: []string{
+			"D0, P[endpoint], (!!int)::1\n",
+			"D0, P[ifs], (!!int)::2\n",
+			"D0, P[elsewhere], (!!int)::3\n",
+			"D0, P[thenx], (!!int)::4\n",
+			"D0, P[elifs], (!!int)::5\n",
+		},
+	},
+	{
+		description: "keyword paths inside a conditional",
+		document:    `{if: false, then: 1, elif: true, else: 2, end: 3}`,
+		expression:  `if .if then .then elif .elif then .else else .end end`,
+		expected:    []string{"D0, P[else], (!!int)::2\n"},
+	},
+}
+
+func TestIfThenElseKeywordCompatibilityScenarios(t *testing.T) {
+	for _, tt := range ifThenElseKeywordCompatibilityScenarios {
+		if !ifThenElseExpressionParses(t, &tt) {
+			continue
+		}
+		testScenario(t, &tt)
+	}
+}
+
+// ifThenElseExpressionParses reports a parse failure from this file, so the
+// failure points at the conditional scenarios rather than the shared helper.
+func ifThenElseExpressionParses(t *testing.T, s *expressionScenario) bool {
+	if _, err := getExpressionParser().ParseExpression(s.expression); err != nil {
+		t.Errorf("Error parsing expression %v of %v: %v", s.expression, s.description, err)
+		return false
+	}
+	return true
+}

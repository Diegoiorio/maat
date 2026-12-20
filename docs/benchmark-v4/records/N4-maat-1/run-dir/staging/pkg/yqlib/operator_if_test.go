package yqlib

import (
	"testing"
)

const ifFalsyDocument = `a: null
b: Null
c: NULL
d: ~
e:
f: !!null ""
g: false
h: !!bool no
i: !!bool off
`

const ifTruthyDocument = `a: 0
b: 0.0
c: -1
d: ""
e: "false"
f: "null"
g: no
h: []
i: {}
j: true
k: !!bool yes
l: !!bool on
`

var ifOperatorScenarios = []expressionScenario{
	{
		description: "if then else",
		document:    `{a: 1}`,
		expression:  `if .a then "yes" else "no" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
		},
	},
	// FR1 — the form
	{
		description: "first truthy condition wins",
		skipDoc:     true,
		expression:  `if true then "a" elif true then "b" else "c" end`,
		expected: []string{
			"D0, P[], (!!str)::a\n",
		},
	},
	{
		description: "first truthy elif wins",
		skipDoc:     true,
		expression:  `if false then "a" elif true then "b" elif true then "c" else "d" end`,
		expected: []string{
			"D0, P[], (!!str)::b\n",
		},
	},
	{
		description: "newlines between the parts",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  "if .a\nthen\n  \"yes\"\nelse\n  \"no\"\nend",
		expected: []string{
			"D0, P[], (!!str)::yes\n",
		},
	},
	{
		description: "keywords next to brackets",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `if(.a)then(1)else(2)end`,
		expected: []string{
			"D0, P[], (!!int)::1\n",
		},
	},
	{
		description: "branch value returned as it is",
		skipDoc:     true,
		document:    `{b: [1, 2]}`,
		expression:  `if true then .b else .c end`,
		expected: []string{
			"D0, P[b], (!!seq)::[1, 2]\n",
		},
	},
	{
		description: "if elif else",
		document:    `[1, 2, 3]`,
		expression:  `.[] | if . == 1 then "one" elif . == 2 then "two" else "many" end`,
		expected: []string{
			"D0, P[], (!!str)::one\n",
			"D0, P[], (!!str)::two\n",
			"D0, P[], (!!str)::many\n",
		},
	},
	{
		description: "pipes inside the parts",
		skipDoc:     true,
		document:    `{a: 1, b: 2}`,
		expression:  `if .a | . == 1 then .b | . + 1 else 0 end`,
		expected: []string{
			"D0, P[b], (!!int)::3\n",
		},
	},
	{
		description: "assignment inside a branch",
		skipDoc:     true,
		document:    `{a: 1, b: 2}`,
		expression:  `if .a then .b = 5 else . end`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, b: 5}\n",
		},
	},
	{
		description: "variable binding inside the condition",
		skipDoc:     true,
		document:    `{a: {b: 2}}`,
		expression:  `if .a as $x | $x.b == 2 then "two" else "other" end`,
		expected: []string{
			"D0, P[], (!!str)::two\n",
		},
	},
	// FR2 — truthiness
	{
		description: "falsy values",
		skipDoc:     true,
		document:    ifFalsyDocument,
		expression:  `[.[] | if . then "t" else "f" end]`,
		expected: []string{
			"D0, P[], (!!seq)::- f\n- f\n- f\n- f\n- f\n- f\n- f\n- f\n- f\n",
		},
	},
	{
		description: "truthy values",
		skipDoc:     true,
		document:    ifTruthyDocument,
		expression:  `[.[] | if . then "t" else "f" end]`,
		expected: []string{
			"D0, P[], (!!seq)::- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n- t\n",
		},
	},
	// FR3 — each input separately
	{
		description: "each input separately",
		skipDoc:     true,
		document:    `[{x: 1, y: 2}, {y: 3}]`,
		expression:  `.[] | if .x then .x else .y end`,
		expected: []string{
			"D0, P[0 x], (!!int)::1\n",
			"D0, P[1 y], (!!int)::3\n",
		},
	},
	{
		description: "union of inputs",
		skipDoc:     true,
		document:    `{a: 1, b: 2}`,
		expression:  `(.a, .b) | if . > 1 then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!str)::small\n",
			"D0, P[], (!!str)::big\n",
		},
	},
	{
		description: "Update with a conditional",
		document:    `[1, 2, 3]`,
		expression:  `.[] |= if . > 1 then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!seq)::[small, big, big]\n",
		},
	},
	{
		description: "conditional in map",
		skipDoc:     true,
		document:    `[1, 2, 3]`,
		expression:  `map(if . > 1 then . * 10 end)`,
		expected: []string{
			"D0, P[], (!!seq)::[1, 20, 30]\n",
		},
	},
	{
		description: "each document is an input",
		skipDoc:     true,
		document:    `a: 1`,
		document2:   `a: false`,
		expression:  `if .a then "yes" else "no" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
			"D0, P[], (!!str)::no\n",
		},
	},
	// FR4 — a condition with several results
	{
		description: "condition with several results",
		skipDoc:     true,
		expression:  `if (true, false) then "yes" else "no" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
			"D0, P[], (!!str)::no\n",
		},
	},
	{
		description: "input first, then condition result",
		skipDoc:     true,
		document:    `[1, 3]`,
		expression:  `.[] | if (. > 1, . > 2) then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::n\n",
			"D0, P[], (!!str)::n\n",
			"D0, P[], (!!str)::y\n",
			"D0, P[], (!!str)::y\n",
		},
	},
	{
		description: "splat as condition",
		skipDoc:     true,
		document:    `[1, null, false, 0]`,
		expression:  `if .[] then "t" else "f" end`,
		expected: []string{
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::t\n",
		},
	},
	{
		description: "several results without else",
		skipDoc:     true,
		document:    `5`,
		expression:  `if (true, false) then "yes" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
			"D0, P[], (!!int)::5\n",
		},
	},
	// FR5 — no result is null
	{
		description: "missing key is falsy",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `if .b then "has b" else "no b" end`,
		expected: []string{
			"D0, P[], (!!str)::no b\n",
		},
	},
	{
		description: "missing key without else",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `if .b then "has b" end`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1}\n",
		},
	},
	{
		description: "missing nested key",
		skipDoc:     true,
		document:    `{a: {}}`,
		expression:  `if .a.b.c then 1 else 2 end`,
		expected: []string{
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		description: "missing key in elif",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `if .x then 1 elif .y then 2 else 3 end`,
		expected: []string{
			"D0, P[], (!!int)::3\n",
		},
	},
	{
		description: "empty splat condition",
		skipDoc:     true,
		document:    `[]`,
		expression:  `if .[] then "t" else "f" end`,
		expected: []string{
			"D0, P[], (!!str)::f\n",
		},
	},
	{
		description: "select with no result as condition",
		skipDoc:     true,
		document:    `3`,
		expression:  `if select(. > 5) then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!str)::small\n",
		},
	},
	// FR6 — no else
	{
		description: "No else returns the input",
		document:    `{a: false, b: 2}`,
		expression:  `if .a then "yes" end`,
		expected: []string{
			"D0, P[], (!!map)::{a: false, b: 2}\n",
		},
	},
	{
		description: "update without else keeps the value",
		skipDoc:     true,
		document:    `[1, 2, 3]`,
		expression:  `.[] |= if . == 2 then "two" end`,
		expected: []string{
			"D0, P[], (!!seq)::[1, two, 3]\n",
		},
	},
	{
		description: "elif without else",
		skipDoc:     true,
		document:    `[1, 2, 3]`,
		expression:  `.[] | if . == 1 then "one" elif . == 2 then "two" end`,
		expected: []string{
			"D0, P[], (!!str)::one\n",
			"D0, P[], (!!str)::two\n",
			"D0, P[2], (!!int)::3\n",
		},
	},
	// FR7 — branches are ordinary expressions
	{
		description: "every result of the branch",
		skipDoc:     true,
		document:    `{a: 1, x: 1, y: 2, z: 3}`,
		expression:  `if .a then .x, .y else .z end`,
		expected: []string{
			"D0, P[x], (!!int)::1\n",
			"D0, P[y], (!!int)::2\n",
		},
	},
	{
		description: "Assign to a conditional path",
		document:    `{enabled: true, a: 1, b: 2}`,
		expression:  `(if .enabled then .a else .b end) = 10`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: true, a: 10, b: 2}\n",
		},
	},
	{
		description: "assign to a conditional path, else branch",
		skipDoc:     true,
		document:    `{enabled: false, a: 1, b: 2}`,
		expression:  `(if .enabled then .a else .b end) = 10`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: false, a: 1, b: 10}\n",
		},
	},
	{
		description: "update a conditional path",
		skipDoc:     true,
		document:    `{enabled: true, a: 1, b: 2}`,
		expression:  `(if .enabled then .a else .b end) |= . + 1`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: true, a: 2, b: 2}\n",
		},
	},
	{
		description: "delete a conditional path",
		skipDoc:     true,
		document:    `{enabled: true, a: 1, b: 2}`,
		expression:  `del(if .enabled then .a else .b end)`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: true, b: 2}\n",
		},
	},
	{
		description: "path of a conditional",
		skipDoc:     true,
		document:    `{a: 1, x: {y: 2}}`,
		expression:  `(if .a then .x.y else .z end) | path`,
		expected: []string{
			"D0, P[x y], (!!seq)::- x\n- y\n",
		},
	},
	{
		description: "condition adds no key in an assignment",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `(if .b then .x else .y end) = 1`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, y: 1}\n",
		},
	},
	{
		description: "nested condition adds no key in an assignment",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `(if .c.d then .x else .y end) = 1`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, y: 1}\n",
		},
	},
	{
		description: "conditional as the value of an assignment",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `.c = (if .b then "yes" else "no" end)`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, c: no}\n",
		},
	},
	{
		description: "outer variable visible inside",
		skipDoc:     true,
		document:    `{a: 5}`,
		expression:  `.a as $x | if $x == 5 then "five" else "other" end`,
		expected: []string{
			"D0, P[], (!!str)::five\n",
		},
	},
	{
		description: "branch binds its own variable",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `if .a then .a as $v | $v + 1 else 0 end`,
		expected: []string{
			"D0, P[a], (!!int)::2\n",
		},
	},
	// FR8 — a conditional is one term
	{
		description: "followed by a pipe",
		skipDoc:     true,
		document:    `{a: 1, b: 7}`,
		expression:  `if .a then . end | .b`,
		expected: []string{
			"D0, P[b], (!!int)::7\n",
		},
	},
	{
		description: "traversal right after end",
		skipDoc:     true,
		document:    `{a: 1, b: 7}`,
		expression:  `if .a then . end.b`,
		expected: []string{
			"D0, P[b], (!!int)::7\n",
		},
	},
	{
		description: "index right after end",
		skipDoc:     true,
		document:    `{a: 1, b: [3, 4]}`,
		expression:  `if .a then .b end[0]`,
		expected: []string{
			"D0, P[b 0], (!!int)::3\n",
		},
	},
	{
		description: "followed by as",
		skipDoc:     true,
		document:    `{a: 1, b: 2}`,
		expression:  `if .a then .b end as $v | $v + 1`,
		expected: []string{
			"D0, P[b], (!!int)::3\n",
		},
	},
	{
		description: "conditional after a conditional",
		skipDoc:     true,
		document:    `[1, 2]`,
		expression:  `.[] | if . == 1 then "one" else . end | if . == "one" then "1" else "other" end`,
		expected: []string{
			"D0, P[], (!!str)::1\n",
			"D0, P[], (!!str)::other\n",
		},
	},
	{
		description: "arithmetic after end",
		skipDoc:     true,
		expression:  `if 1 then 2 else 3 end * 2`,
		expected: []string{
			"D0, P[], (!!int)::4\n",
		},
	},
	{
		description: "arithmetic before if",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `10 - if .a then 1 else 2 end`,
		expected: []string{
			"D0, P[], (!!int)::9\n",
		},
	},
	{
		description: "union after end",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `if .a then 1 end, 5`,
		expected: []string{
			"D0, P[], (!!int)::1\n",
			"D0, P[], (!!int)::5\n",
		},
	},
	{
		description: "union before if",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `1, if .a then 2 end`,
		expected: []string{
			"D0, P[], (!!int)::1\n",
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		description: "inside a collection and an object",
		skipDoc:     true,
		document:    `{a: 1}`,
		expression:  `[if .a then "x" else "y" end + "!", {"k": if .b then 1 else 2 end}]`,
		expected: []string{
			"D0, P[], (!!seq)::- x!\n- k: 2\n",
		},
	},
	{
		description: "argument of select",
		skipDoc:     true,
		document:    `[1, 5]`,
		expression:  `.[] | select(if . > 2 then true else false end)`,
		expected: []string{
			"D0, P[1], (!!int)::5\n",
		},
	},
	{
		description: "argument of map",
		skipDoc:     true,
		document:    `[1, -2]`,
		expression:  `map(if . > 0 then "pos" else "neg" end)`,
		expected: []string{
			"D0, P[], (!!seq)::[pos, neg]\n",
		},
	},
	{
		description: "argument of with",
		skipDoc:     true,
		document:    `{a: 3}`,
		expression:  `with(.a; . = if . > 0 then "pos" else "neg" end)`,
		expected: []string{
			"D0, P[], (!!map)::{a: pos}\n",
		},
	},
	{
		description: "conditional as condition without parentheses",
		skipDoc:     true,
		document:    `{a: 1, b: 1}`,
		expression:  `if if .a then .b else false end then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::y\n",
		},
	},
	{
		description: "conditional as condition with parentheses",
		skipDoc:     true,
		document:    `{a: 1, b: false}`,
		expression:  `if (if .a then .b end) then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::n\n",
		},
	},
	{
		description: "Nested conditionals",
		document:    `{a: 1}`,
		expression:  `if .a then if .b then 1 else 2 end else 3 end`,
		expected: []string{
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		description: "conditional as elif condition",
		skipDoc:     true,
		document:    `{a: false, b: 1}`,
		expression:  `if .a then 1 elif if .b then true end then 2 else 3 end`,
		expected: []string{
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		description: "conditional in else",
		skipDoc:     true,
		document:    `{a: false}`,
		expression:  `if .a then 1 else if .b then 2 else 3 end end`,
		expected: []string{
			"D0, P[], (!!int)::3\n",
		},
	},
	{
		description: "condition with and",
		skipDoc:     true,
		document:    `{a: 1, b: 2}`,
		expression:  `if .a and .b then "both" else "not" end`,
		expected: []string{
			"D0, P[], (!!str)::both\n",
		},
	},
	{
		description: "condition with or",
		skipDoc:     true,
		document:    `{a: false, b: 2}`,
		expression:  `if .a or .b then "either" else "none" end`,
		expected: []string{
			"D0, P[], (!!str)::either\n",
		},
	},
	{
		description: "condition with alternative",
		skipDoc:     true,
		document:    `{a: null}`,
		expression:  `if .a // false then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::n\n",
		},
	},
	{
		description: "condition with comparison",
		skipDoc:     true,
		document:    `{a: 3}`,
		expression:  `if .a >= 3 then "ge" else "lt" end`,
		expected: []string{
			"D0, P[], (!!str)::ge\n",
		},
	},
}

func TestIfOperatorScenarios(t *testing.T) {
	for _, tt := range ifOperatorScenarios {
		testScenario(t, &tt)
	}
	documentOperatorScenarios(t, "if-then-else", ifOperatorScenarios)
}

var ifKeywordCompatibilityScenarios = []expressionScenario{
	{
		description: "keyword paths",
		document:    `{if: a, then: b, elif: c, else: d, end: e}`,
		expression:  `.if, .then, .elif, .else, .end`,
		expected: []string{
			"D0, P[if], (!!str)::a\n",
			"D0, P[then], (!!str)::b\n",
			"D0, P[elif], (!!str)::c\n",
			"D0, P[else], (!!str)::d\n",
			"D0, P[end], (!!str)::e\n",
		},
	},
	{
		description: "nested keyword path",
		document:    `{if: {then: {else: {end: 4}}}}`,
		expression:  `.if.then.else.end`,
		expected: []string{
			"D0, P[if then else end], (!!int)::4\n",
		},
	},
	{
		description: "keyword after a path",
		document:    `{a: {end: 5}}`,
		expression:  `.a.end`,
		expected: []string{
			"D0, P[a end], (!!int)::5\n",
		},
	},
	{
		description: "quoted keyword index",
		document:    `{if: x}`,
		expression:  `.["if"]`,
		expected: []string{
			"D0, P[if], (!!str)::x\n",
		},
	},
	{
		description: "keyword path with index",
		document:    `{if: [7, 8]}`,
		expression:  `.if[0]`,
		expected: []string{
			"D0, P[if 0], (!!int)::7\n",
		},
	},
	{
		description: "keywords as quoted object keys",
		document:    `{a: 1, b: 2}`,
		expression:  `{"if": .a, "end": .b}`,
		expected: []string{
			"D0, P[], (!!map)::if: 1\nend: 2\n",
		},
	},
	{
		description: "has keyword",
		document:    `{then: 1}`,
		expression:  `has("then")`,
		expected: []string{
			"D0, P[], (!!bool)::true\n",
		},
	},
	{
		description: "assign keyword path",
		document:    `{then: 1}`,
		expression:  `.then = 9`,
		expected: []string{
			"D0, P[], (!!map)::{then: 9}\n",
		},
	},
	{
		description: "update keyword path",
		document:    `{end: 1}`,
		expression:  `.end |= . + 1`,
		expected: []string{
			"D0, P[], (!!map)::{end: 2}\n",
		},
	},
	{
		description: "delete keyword path",
		document:    `{else: 1, a: 2}`,
		expression:  `del(.else)`,
		expected: []string{
			"D0, P[], (!!map)::{a: 2}\n",
		},
	},
	{
		description: "keys with keywords",
		document:    `{if: 1, end: 2}`,
		expression:  `keys`,
		expected: []string{
			"D0, P[], (!!seq)::- if\n- end\n",
		},
	},
	{
		description: "with_entries with keywords",
		document:    `{if: 1, end: 2}`,
		expression:  `with_entries(.value += 1)`,
		expected: []string{
			"D0, P[], (!!map)::if: 2\nend: 3\n",
		},
	},
	{
		description: "keyword variables",
		document:    `{a: 1, b: 2}`,
		expression:  `.a as $if | .b as $end | $if + $end`,
		expected: []string{
			"D0, P[a], (!!int)::3\n",
		},
	},
	{
		description: "keywords in a string",
		expression:  `"if . then 1 end"`,
		expected: []string{
			"D0, P[], (!!str)::if . then 1 end\n",
		},
	},
	{
		description: "keyword string comparison",
		document:    `[end, if, x]`,
		expression:  `.[] | select(. == "end")`,
		expected: []string{
			"D0, P[0], (!!str)::end\n",
		},
	},
	{
		description: "words beginning with keywords",
		document:    `{endpoint: 1, ifs: 2, elsewhere: 3, thenx: 4, elifs: 5}`,
		expression:  `.endpoint, .ifs, .elsewhere, .thenx, .elifs`,
		expected: []string{
			"D0, P[endpoint], (!!int)::1\n",
			"D0, P[ifs], (!!int)::2\n",
			"D0, P[elsewhere], (!!int)::3\n",
			"D0, P[thenx], (!!int)::4\n",
			"D0, P[elifs], (!!int)::5\n",
		},
	},
	{
		description: "keyword paths inside a conditional",
		document:    `{if: false, then: 1, elif: true, else: 2, end: 3}`,
		expression:  `if .if then .then elif .elif then .else else .end end`,
		expected: []string{
			"D0, P[else], (!!int)::2\n",
		},
	},
}

func TestIfKeywordCompatibilityScenarios(t *testing.T) {
	for _, tt := range ifKeywordCompatibilityScenarios {
		testScenario(t, &tt)
	}
}

package yqlib

import (
	"testing"
)

var conditionalFalsyDocument = `- null
- Null
- NULL
- ~
-
- !!null ""
- false
- !!bool no
- !!bool off
`

var conditionalTruthyDocument = `- 0
- 0.0
- -1
- ""
- "false"
- "null"
- no
- []
- {}
- true
- !!bool yes
- !!bool on
`

var conditionalOperatorScenarios = []expressionScenario{
	// FR1 — the form
	{
		skipDoc:     true,
		description: "FR1 first truthy condition wins",
		expression:  `if true then "a" elif true then "b" else "c" end`,
		expected: []string{
			"D0, P[], (!!str)::a\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 first truthy elif wins",
		expression:  `if false then "a" elif true then "b" elif true then "c" else "d" end`,
		expected: []string{
			"D0, P[], (!!str)::b\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 no elif, no else, truthy",
		document:    `{a: 1}`,
		expression:  `if .a then "yes" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 newlines between the parts",
		document:    `{a: 1}`,
		expression:  "if .a\nthen\n  \"yes\"\nelse\n  \"no\"\nend",
		expected: []string{
			"D0, P[], (!!str)::yes\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 keywords next to brackets",
		document:    `{a: 1}`,
		expression:  `if(.a)then(1)else(2)end`,
		expected: []string{
			"D0, P[], (!!int)::1\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 branch value returned as it is",
		document:    `{b: [1, 2]}`,
		expression:  `if true then .b else .c end`,
		expected: []string{
			"D0, P[b], (!!seq)::[1, 2]\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 parts with pipes and as without parentheses",
		document:    `{a: 1, b: 2}`,
		expression:  `if .a as $x | $x == 1 then .b | . + 1 else .a | . + 100 end`,
		expected: []string{
			"D0, P[b], (!!int)::3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR1 assignment in a branch",
		document:    `{a: 1}`,
		expression:  `if .a then .b = 2 else . end`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, b: 2}\n",
		},
	},
	// FR2 — truthiness
	{
		skipDoc:     true,
		description: "FR2 falsy values",
		document:    conditionalFalsyDocument,
		expression:  `.[] | if . then "t" else "f" end`,
		expected: []string{
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
			"D0, P[], (!!str)::f\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR2 truthy values",
		document:    conditionalTruthyDocument,
		expression:  `.[] | if . then "t" else "f" end`,
		expected: []string{
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
			"D0, P[], (!!str)::t\n",
		},
	},
	// FR3 — each input separately
	{
		skipDoc:     true,
		description: "FR3 each element of a splat",
		document:    `[{x: 1, y: 2}, {y: 3}]`,
		expression:  `.[] | if .x then .x else .y end`,
		expected: []string{
			"D0, P[0 x], (!!int)::1\n",
			"D0, P[1 y], (!!int)::3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR3 each result of a union",
		document:    `{a: 1, b: 2}`,
		expression:  `(.a, .b) | if . > 1 then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!str)::small\n",
			"D0, P[], (!!str)::big\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR3 update of each element",
		document:    `[1, 2, 3]`,
		expression:  `.[] |= if . > 1 then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!seq)::[small, big, big]\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR3 in map without else",
		document:    `[1, 2, 3]`,
		expression:  `map(if . > 1 then . * 10 end)`,
		expected: []string{
			"D0, P[], (!!seq)::[1, 20, 30]\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR3 each document",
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
		skipDoc:     true,
		description: "FR4 two condition results",
		expression:  `if (true, false) then "yes" else "no" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
			"D0, P[], (!!str)::no\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR4 input first, then result",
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
		skipDoc:     true,
		description: "FR4 splat as condition",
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
		skipDoc:     true,
		description: "FR4 falsy result without else gives the input",
		document:    `5`,
		expression:  `if (true, false) then "yes" end`,
		expected: []string{
			"D0, P[], (!!str)::yes\n",
			"D0, P[], (!!int)::5\n",
		},
	},
	// FR5 — a condition with no result is falsy
	{
		skipDoc:     true,
		description: "FR5 missing key",
		document:    `{a: 1}`,
		expression:  `if .b then "has b" else "no b" end`,
		expected: []string{
			"D0, P[], (!!str)::no b\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR5 missing key without else",
		document:    `{a: 1}`,
		expression:  `if .b then "has b" end`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR5 missing nested key",
		document:    `{a: {}}`,
		expression:  `if .a.b.c then 1 else 2 end`,
		expected: []string{
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR5 missing key in elif",
		document:    `{a: 1}`,
		expression:  `if .x then 1 elif .y then 2 else 3 end`,
		expected: []string{
			"D0, P[], (!!int)::3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR5 splat of an empty array",
		document:    `[]`,
		expression:  `if .[] then "t" else "f" end`,
		expected: []string{
			"D0, P[], (!!str)::f\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR5 select with no result",
		document:    `3`,
		expression:  `if select(. > 5) then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!str)::small\n",
		},
	},
	// FR6 — no else
	{
		skipDoc:     true,
		description: "FR6 falsy without else gives the input",
		document:    `{a: false, b: 2}`,
		expression:  `if .a then "yes" end`,
		expected: []string{
			"D0, P[], (!!map)::{a: false, b: 2}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR6 update without else keeps the value",
		document:    `[1, 2, 3]`,
		expression:  `.[] |= if . == 2 then "two" end`,
		expected: []string{
			"D0, P[], (!!seq)::[1, two, 3]\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR6 elif chain without else",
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
		skipDoc:     true,
		description: "FR7 every result of the branch",
		document:    `{a: 1, x: 10, y: 20, z: 30}`,
		expression:  `if .a then .x, .y else .z end`,
		expected: []string{
			"D0, P[x], (!!int)::10\n",
			"D0, P[y], (!!int)::20\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 conditional on the left of = (true)",
		document:    `{enabled: true, a: 1, b: 2}`,
		expression:  `(if .enabled then .a else .b end) = 10`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: true, a: 10, b: 2}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 conditional on the left of = (false)",
		document:    `{enabled: false, a: 1, b: 2}`,
		expression:  `(if .enabled then .a else .b end) = 10`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: false, a: 1, b: 10}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 conditional on the left of |=",
		document:    `{enabled: true, a: 1, b: 2}`,
		expression:  `(if .enabled then .a else .b end) |= . + 1`,
		expected: []string{
			"D0, P[], (!!map)::{enabled: true, a: 2, b: 2}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 conditional as argument of del",
		document:    `{a: 1, b: 2, c: 3}`,
		expression:  `del(if .a then .b else .c end)`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, c: 3}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 conditional as input of path",
		document:    `{a: 1, x: {y: 2}}`,
		expression:  `(if .a then .x.y else .z end) | path`,
		expected: []string{
			"D0, P[x y], (!!seq)::- x\n- y\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 the condition never creates keys",
		document:    `{a: 1}`,
		expression:  `(if .b then .x else .y end) = 1`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, y: 1}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 the nested condition never creates keys",
		document:    `{a: 1}`,
		expression:  `(if .c.d then .x else .y end) = 1`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, y: 1}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 conditional on the right of =",
		document:    `{a: 1}`,
		expression:  `.c = (if .b then "yes" else "no" end)`,
		expected: []string{
			"D0, P[], (!!map)::{a: 1, c: no}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 outer variable visible inside",
		document:    `{a: 5}`,
		expression:  `.a as $x | if $x == 5 then "five" else "other" end`,
		expected: []string{
			"D0, P[], (!!str)::five\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR7 branch binds its own variable",
		document:    `{a: 1}`,
		expression:  `if .a then .a as $v | $v + 1 else 0 end`,
		expected: []string{
			"D0, P[a], (!!int)::2\n",
		},
	},
	// FR8 — a conditional is one term
	{
		skipDoc:     true,
		description: "FR8 followed by a pipe",
		document:    `{a: 1, b: 7}`,
		expression:  `if .a then . end | .b`,
		expected: []string{
			"D0, P[b], (!!int)::7\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 traversal right after end",
		document:    `{a: 1, b: 7}`,
		expression:  `if .a then . end.b`,
		expected: []string{
			"D0, P[b], (!!int)::7\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 index right after end",
		document:    `{a: 1, b: [5, 6]}`,
		expression:  `if .a then .b end[0]`,
		expected: []string{
			"D0, P[b 0], (!!int)::5\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 followed by as",
		document:    `{a: 1, b: 2}`,
		expression:  `if .a then .b end as $v | $v + 1`,
		expected: []string{
			"D0, P[b], (!!int)::3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 another conditional after a pipe",
		document:    `{a: 1, b: 2}`,
		expression:  `if .a then .b end | if . > 1 then "big" else "small" end`,
		expected: []string{
			"D0, P[], (!!str)::big\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 arithmetic after",
		expression:  `if 1 then 2 else 3 end * 2`,
		expected: []string{
			"D0, P[], (!!int)::4\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 arithmetic before",
		document:    `{a: 1}`,
		expression:  `10 - if .a then 1 else 2 end`,
		expected: []string{
			"D0, P[], (!!int)::9\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 union after",
		document:    `{a: 1}`,
		expression:  `if .a then 1 end, 5`,
		expected: []string{
			"D0, P[], (!!int)::1\n",
			"D0, P[], (!!int)::5\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 union before",
		document:    `{a: 1}`,
		expression:  `1, if .a then 2 end`,
		expected: []string{
			"D0, P[], (!!int)::1\n",
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 inside a collection and an object",
		document:    `{a: 1}`,
		expression:  `[if .a then "x" else "y" end + "!", {"k": if .b then 1 else 2 end}]`,
		expected: []string{
			"D0, P[], (!!seq)::- x!\n- k: 2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 argument of select",
		document:    `[1, 2, 3]`,
		expression:  `.[] | select(if . > 1 then true else false end)`,
		expected: []string{
			"D0, P[1], (!!int)::2\n",
			"D0, P[2], (!!int)::3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 argument of with",
		document:    `{a: 1, b: -1}`,
		expression:  `with(.a; . = if . > 0 then "pos" else "neg" end)`,
		expected: []string{
			"D0, P[], (!!map)::{a: pos, b: -1}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 nested in a then",
		document:    `{a: 1}`,
		expression:  `if .a then if .b then 1 else 2 end else 3 end`,
		expected: []string{
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 nested in a condition without parentheses",
		document:    `{a: 1, b: false}`,
		expression:  `if if .a then .b end then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::n\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 nested in a condition with parentheses",
		document:    `{a: 1, b: 1}`,
		expression:  `if (if .a then .b end) then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::y\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 nested in an elif condition and in an else",
		document:    `{a: false, b: false}`,
		expression:  `if .x then 1 elif if .a then true else .b end then 2 else if .b then 3 else 4 end end`,
		expected: []string{
			"D0, P[], (!!int)::4\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 conditions with and, or",
		document:    `{a: true, b: false}`,
		expression:  `if .a and .b then 1 elif .a or .b then 2 else 3 end`,
		expected: []string{
			"D0, P[], (!!int)::2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 condition with alternative",
		document:    `{a: 1}`,
		expression:  `if .x // .a then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::y\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR8 condition with comparison",
		document:    `{a: 2}`,
		expression:  `if .a >= 2 then "y" else "n" end`,
		expected: []string{
			"D0, P[], (!!str)::y\n",
		},
	},
	// FR9 — the five words keep working
	{
		skipDoc:     true,
		description: "FR9 paths named after the keywords",
		document:    `{if: 1, then: 2, elif: 3, else: 4, end: 5}`,
		expression:  `.if, .then, .elif, .else, .end`,
		expected: []string{
			"D0, P[if], (!!int)::1\n",
			"D0, P[then], (!!int)::2\n",
			"D0, P[elif], (!!int)::3\n",
			"D0, P[else], (!!int)::4\n",
			"D0, P[end], (!!int)::5\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 nested keyword path",
		document:    `{if: {then: {else: {end: 1}}}}`,
		expression:  `.if.then.else.end`,
		expected: []string{
			"D0, P[if then else end], (!!int)::1\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 keyword path after a key",
		document:    `{a: {end: 2}}`,
		expression:  `.a.end`,
		expected: []string{
			"D0, P[a end], (!!int)::2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 quoted keyword index",
		document:    `{if: 1}`,
		expression:  `.["if"]`,
		expected: []string{
			"D0, P[if], (!!int)::1\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 keyword path with index",
		document:    `{if: [7]}`,
		expression:  `.if[0]`,
		expected: []string{
			"D0, P[if 0], (!!int)::7\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 keyword keys in an object",
		document:    `{a: 1, b: 2}`,
		expression:  `{"if": .a, "end": .b}`,
		expected: []string{
			"D0, P[], (!!map)::if: 1\nend: 2\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 has with a keyword",
		document:    `{then: 1}`,
		expression:  `has("then")`,
		expected: []string{
			"D0, P[], (!!bool)::true\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 assign a keyword key",
		document:    `{then: 1}`,
		expression:  `.then = 9`,
		expected: []string{
			"D0, P[], (!!map)::{then: 9}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 update a keyword key",
		document:    `{end: 1}`,
		expression:  `.end |= . + 1`,
		expected: []string{
			"D0, P[], (!!map)::{end: 2}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 delete a keyword key",
		document:    `{else: 1, a: 2}`,
		expression:  `del(.else)`,
		expected: []string{
			"D0, P[], (!!map)::{a: 2}\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 keys with keywords",
		document:    `{if: 1, end: 2}`,
		expression:  `keys`,
		expected: []string{
			"D0, P[], (!!seq)::- if\n- end\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 with_entries with keywords",
		document:    `{if: 1, end: 2}`,
		expression:  `with_entries(.value += 1)`,
		expected: []string{
			"D0, P[], (!!map)::if: 2\nend: 3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 variables named after keywords",
		expression:  `1 as $if | 2 as $end | $if + $end`,
		expected: []string{
			"D0, P[], (!!int)::3\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 string with keywords",
		expression:  `"if . then 1 end"`,
		expected: []string{
			"D0, P[], (!!str)::if . then 1 end\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 select on a keyword string",
		document:    `[if, end]`,
		expression:  `.[] | select(. == "end")`,
		expected: []string{
			"D0, P[1], (!!str)::end\n",
		},
	},
	{
		skipDoc:     true,
		description: "FR9 words that begin with a keyword",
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
		skipDoc:     true,
		description: "FR9 keyword paths inside a conditional",
		document:    `{if: false, then: 1, elif: true, else: 2, end: 3}`,
		expression:  `if .if then .then elif .elif then .else else .end end`,
		expected: []string{
			"D0, P[else], (!!int)::2\n",
		},
	},
}

func TestConditionalOperatorScenarios(t *testing.T) {
	for _, tt := range conditionalOperatorScenarios {
		testScenario(t, &tt)
	}
}

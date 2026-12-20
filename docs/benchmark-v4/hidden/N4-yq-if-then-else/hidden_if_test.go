package hiddenif

// Hidden acceptance tests of N4 (yq: if … then … elif … else … end). Public API only: the yqlib string evaluator, its
// YAML encoder and decoder and their exported preferences. Standard library and yqlib only: the agent's test files and
// the project's test helpers are removed before these tests are compiled. They live in a folder of their own.

import (
	"fmt"
	"strings"
	"testing"

	"github.com/mikefarah/yq/v4/pkg/yqlib"
)

// eval runs one expression on one YAML input (all documents at once, as the command line does by default) and returns
// the printed results. A panic of the code under test is an error of this call, never the end of the test binary.
func eval(expr, doc string) (out string, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	prefs := yqlib.ConfiguredYamlPreferences.Copy()
	prefs.ColorsEnabled = false
	prefs.PrintDocSeparators = false
	prefs.UnwrapScalar = true
	prefs.Indent = 2
	enc := yqlib.NewYamlEncoder(prefs)
	dec := yqlib.NewYamlDecoder(yqlib.ConfiguredYamlPreferences)
	return yqlib.NewStringEvaluator().EvaluateAll(expr, doc, enc, dec)
}

type tc struct {
	name, expr, doc, want string
}

func runAll(t *testing.T, cases []tc) {
	t.Helper()
	seen := map[string]bool{}
	for _, c := range cases {
		c := c
		if seen[c.name] {
			t.Fatalf("duplicate case name %q", c.name)
		}
		seen[c.name] = true
		t.Run(c.name, func(t *testing.T) {
			doc := c.doc
			if doc == "" {
				doc = "null"
			}
			got, err := eval(c.expr, doc)
			if err != nil {
				t.Fatalf("expression %q on %q: unexpected error: %v", c.expr, doc, err)
			}
			if got != c.want {
				t.Fatalf("expression %q on %q:\n got: %q\nwant: %q", c.expr, doc, got, c.want)
			}
		})
	}
}

type errc struct {
	name, expr, want string // want "" = any error
}

func runErrors(t *testing.T, cases []errc) {
	t.Helper()
	for _, c := range cases {
		c := c
		t.Run(c.name, func(t *testing.T) {
			got, err := eval(c.expr, "{a: 1}")
			if err == nil {
				t.Fatalf("expression %q: no error (output %q), want %q", c.expr, got, c.want)
			}
			if strings.HasPrefix(err.Error(), "panic:") {
				t.Fatalf("expression %q: %v, want an error", c.expr, err)
			}
			if c.want != "" && err.Error() != c.want {
				t.Fatalf("expression %q:\n error: %q\n  want: %q", c.expr, err.Error(), c.want)
			}
		})
	}
}

// FR1: the form, elif chains, else optional.
func TestHiddenBasic(t *testing.T) {
	runAll(t, []tc{
		{"then", `if .a then "yes" else "no" end`, `{a: 1}`, "yes\n"},
		{"else", `if .a then "yes" else "no" end`, `{a: false}`, "no\n"},
		{"elif_chain", `.[] | if . == 1 then "one" elif . == 2 then "two" elif . == 3 then "three" else "many" end`, `[1, 2, 3, 4]`, "one\ntwo\nthree\nmany\n"},
		{"first_true_wins", `if true then "a" elif true then "b" else "c" end`, ``, "a\n"},
		{"first_true_elif_wins", `if false then "a" elif true then "b" elif true then "c" else "d" end`, ``, "b\n"},
		{"no_else_truthy", `if .a then "yes" end`, `{a: 1}`, "yes\n"},
		{"no_else_falsy_is_input", `if .a then "yes" end`, `{a: false, b: 2}`, "{a: false, b: 2}\n"},
		{"elif_no_else_all_falsy", `.[] | if . == 1 then "one" elif . == 2 then "two" end`, `[1, 2, 3]`, "one\ntwo\n3\n"},
		{"update_no_else", `.[] |= if . == 2 then "two" end`, `[1, 2, 3]`, "[1, two, 3]\n"},
		{"update_with_else", `.[] |= if . > 1 then "big" else "small" end`, `[1, 2, 3]`, "[small, big, big]\n"},
		{"documents", `if .a then "yes" else "no" end`, "a: 1\n---\na: false\n", "yes\nno\n"},
		{"branch_value_kept", `if true then .b else .c end`, `{b: [1, 2]}`, "[1, 2]\n"},
		{"multiline", "if .a\n  then \"yes\"\n  elif .b\n  then \"b\"\n  else \"no\"\nend", `{a: false, b: 1}`, "b\n"},
	})
}

// FR2: truthiness, the same as select, and, or.
func TestHiddenTruthiness(t *testing.T) {
	cases := []struct{ name, v, want string }{
		{"false", `false`, "f"},
		{"bool_no", `!!bool no`, "f"},
		{"bool_off", `!!bool off`, "f"},
		{"tilde", `~`, "f"},
		{"null", `null`, "f"},
		{"Null", `Null`, "f"},
		{"NULL", `NULL`, "f"},
		{"empty_value", ``, "f"},
		{"tagged_null", `!!null ""`, "f"},
		{"true", `true`, "t"},
		{"bool_yes", `!!bool yes`, "t"},
		{"bool_on", `!!bool on`, "t"},
		{"zero", `0`, "t"},
		{"float_zero", `0.0`, "t"},
		{"negative", `-1`, "t"},
		{"empty_string", `""`, "t"},
		{"string_false", `"false"`, "t"},
		{"string_null", `"null"`, "t"},
		{"plain_no", `no`, "t"},
		{"empty_seq", `[]`, "t"},
		{"empty_map", `{}`, "t"},
	}
	var all []tc
	for _, c := range cases {
		all = append(all, tc{c.name, `if .v then "t" else "f" end`, "v: " + c.v + "\n", c.want + "\n"})
	}
	all = append(all,
		tc{"literal_false", `if false then "t" else "f" end`, ``, "f\n"},
		tc{"literal_null", `if null then "t" else "f" end`, ``, "f\n"},
		tc{"literal_zero", `if 0 then "t" else "f" end`, ``, "t\n"},
		tc{"comparison", `if .a > 1 then "t" else "f" end`, `{a: 1}`, "f\n"},
	)
	runAll(t, all)
}

// FR3: the condition and the branches are evaluated against each input separately.
func TestHiddenPerInput(t *testing.T) {
	runAll(t, []tc{
		{"pipe", `.[] | if . > 1 then . * 10 else . end`, `[1, 2, 3]`, "1\n20\n30\n"},
		{"collect", `[.[] | if . > 1 then "big" else "small" end]`, `[1, 2, 3]`, "- small\n- big\n- big\n"},
		{"map", `map(if . > 1 then . * 10 end)`, `[1, 2, 3]`, "[1, 20, 30]\n"},
		{"union_input", `(.a, .b) | if . > 1 then "big" else "small" end`, `{a: 1, b: 2}`, "small\nbig\n"},
		{"dot_is_the_input", `.[] | if .x then .x else .y end`, `[{x: 1, y: 2}, {y: 3}]`, "1\n3\n"},
		{"select", `[.[] | select(if . > 1 then true else false end)]`, `[1, 2, 3]`, "- 2\n- 3\n"},
		{"with", `with(.a; . = if . > 0 then "pos" else "neg" end)`, `{a: 1}`, "{a: pos}\n"},
		{"no_else_each_input", `.[] | if . > 1 then "big" end`, `[1, 2, 3]`, "1\nbig\nbig\n"},
	})
}

// FR4 and FR5: a condition with several results, and a condition with none.
func TestHiddenConditionResults(t *testing.T) {
	runAll(t, []tc{
		{"two_results", `if (true, false) then "yes" else "no" end`, ``, "yes\nno\n"},
		{"order_input_then_result", `.[] | if (. > 1, . > 2) then "y" else "n" end`, `[1, 3]`, "n\nn\ny\ny\n"},
		{"results_from_array", `if .[] then "t" else "f" end`, `[1, null, false, 0]`, "t\nf\nf\nt\n"},
		{"two_results_no_else", `if (true, false) then "yes" end`, `5`, "yes\n5\n"},
		{"missing_key", `if .b then "has b" else "no b" end`, `{a: 1}`, "no b\n"},
		{"missing_key_no_else", `if .b then "x" end`, `{a: 1}`, "{a: 1}\n"},
		{"missing_nested", `if .a.b.c then 1 else 2 end`, `{a: {}}`, "2\n"},
		{"missing_in_elif", `if .x then 1 elif .y then 2 else 3 end`, `{a: 1}`, "3\n"},
		{"empty_array", `if .[] then "t" else "f" end`, `[]`, "f\n"},
		{"select_nothing", `if select(. > 5) then "big" else "small" end`, `3`, "small\n"},
	})
}

// FR7: the branches are ordinary expressions: several results, paths kept, usable on the left of an assignment; the
// condition never changes the document.
func TestHiddenBranches(t *testing.T) {
	runAll(t, []tc{
		{"then_two_results", `if .a then .x, .y else .z end`, `{a: 1, x: 2, y: 3, z: 4}`, "2\n3\n"},
		{"else_two_results", `if .n then .z else .x, .y end`, `{x: 2, y: 3, z: 4}`, "2\n3\n"},
		{"pipe_and_union", `if .a then .a | . + 1, 5 else 0 end`, `{a: 1}`, "2\n5\n"},
		{"assign_then", `(if .enabled then .a else .b end) = 10`, `{enabled: true, a: 1, b: 2}`, "{enabled: true, a: 10, b: 2}\n"},
		{"assign_else", `(if .enabled then .a else .b end) = 10`, `{enabled: false, a: 1, b: 2}`, "{enabled: false, a: 1, b: 10}\n"},
		{"update", `(if .a then .x else .y end) |= . + 1`, `{a: true, x: 1, y: 1}`, "{a: true, x: 2, y: 1}\n"},
		{"assign_no_new_key", `(if .b then .x else .y end) = 1`, `{a: 1}`, "{a: 1, y: 1}\n"},
		{"assign_no_new_nested_key", `(if .c.d then .x else .y end) = 1`, `{a: 1}`, "{a: 1, y: 1}\n"},
		{"rhs_no_new_key", `.c = (if .b then "yes" else "no" end)`, `{a: 1}`, "{a: 1, c: no}\n"},
		{"delete", `del(if .a then .x else .y end)`, `{a: 1, x: 0, y: 0}`, "{a: 1, y: 0}\n"},
		{"path_kept", `(if .a then .x.y else .z end) | path`, `{a: 1, x: {y: 2}}`, "- x\n- y\n"},
		{"variable_outside", `.a as $x | if $x == 5 then "five" else "other" end`, `{a: 5}`, "five\n"},
		{"variable_inside", `if .a then .a as $v | $v + 1 else 0 end`, `{a: 1}`, "2\n"},
	})
}

// FR8: a conditional can stand wherever an expression can.
func TestHiddenComposition(t *testing.T) {
	runAll(t, []tc{
		{"pipe_after", `if .a then . else .z end | .b`, `{a: 1, b: 7}`, "7\n"},
		{"traverse_after_end", `if .a then . end.b`, `{a: 1, b: 7}`, "7\n"},
		{"index_after_end", `if .a then .b end[0]`, `{a: 1, b: [5, 6]}`, "5\n"},
		{"plus_after", `if .a then 1 else 2 end + 10`, `{a: 1}`, "11\n"},
		{"minus_before", `10 - if .a then 1 else 2 end`, `{a: 1}`, "9\n"},
		{"times_after", `if 1 then 2 else 3 end * 2`, ``, "4\n"},
		{"union_after", `if .a then 1 end, 5`, `{a: 1}`, "1\n5\n"},
		{"union_before", `1, if .a then 2 end`, `{a: 1}`, "1\n2\n"},
		{"collect_and_object", `[if .a then "x" else "y" end + "!", {"k": if .b then 1 else 2 end}]`, `{a: 1}`, "- x!\n- k: 2\n"},
		{"as_after_end", `if .a then "x" else "y" end as $v | $v`, `{a: 1}`, "x\n"},
		{"nested_in_condition", `if (if .a then false else true end) then "x" else "y" end`, `{a: 1}`, "y\n"},
		{"nested_in_condition_bare", `if if .a then false end then "x" else "y" end`, `{a: 1}`, "y\n"},
		{"nested_in_then", `if .a then if .b then 1 else 2 end else 3 end`, `{a: 1}`, "2\n"},
		{"nested_in_else", `if false then 1 else if .a == 1 then "y" else "z" end end`, `{a: 1}`, "y\n"},
		{"nested_in_elif", `if false then 1 elif if .a then true end then 2 else 3 end`, `{a: 1}`, "2\n"},
		{"boolean_condition", `if .a == 1 and .b == 2 or .c then "y" else "n" end`, `{a: 1, b: 2}`, "y\n"},
		{"alternative_condition", `if .x // .a then "y" else "n" end`, `{a: 1}`, "y\n"},
		{"no_spaces", `if(.a)then(1)else(2)end`, `{a: 1}`, "1\n"},
		{"two_in_a_row", `if .a then 1 else 2 end | if . == 1 then "one" end`, `{a: 1}`, "one\n"},
	})
}

// FR9 (the trap): the words if, then, elif, else and end keep working where they work today.
func TestHiddenKeywordsStillWork(t *testing.T) {
	d := `{a: 1, b: 2, if: 3, then: 4, elif: 5, else: 6, end: 7}`
	runAll(t, []tc{
		{"key_if", `.if`, d, "3\n"},
		{"key_then", `.then`, d, "4\n"},
		{"key_elif", `.elif`, d, "5\n"},
		{"key_else", `.else`, d, "6\n"},
		{"key_end", `.end`, d, "7\n"},
		{"nested_keys", `.if.then.else.end`, `{if: {then: {else: {end: 1}}}}`, "1\n"},
		{"nested_after_key", `.a.end`, `{a: {end: 1}}`, "1\n"},
		{"bracket_keys", `.["if"], .["end"]`, d, "3\n7\n"},
		{"index_after_key", `.if[0]`, `{if: [8, 9]}`, "8\n"},
		{"has", `has("then")`, d, "true\n"},
		{"object", `{"if": .a, "end": .b}`, d, "if: 1\nend: 2\n"},
		{"assign", `.then = 9 | .then`, d, "9\n"},
		{"update", `.end |= . + 1 | .end`, d, "8\n"},
		{"delete", `del(.else) | has("else")`, d, "false\n"},
		{"variables", `.a as $if | .b as $end | $if + $end`, d, "3\n"},
		{"prefix_words", `.endpoint, .ifs, .elsewhere, .thenx, .elifs`, `{endpoint: 1, ifs: 2, elsewhere: 3, thenx: 4, elifs: 5}`, "1\n2\n3\n4\n5\n"},
		{"in_a_conditional", `if .if then .then elif .elif then .else else .end end`, `{if: false, then: 1, elif: true, else: 2, end: 3}`, "2\n"},
		{"string", `"if . then 1 end"`, d, "if . then 1 end\n"},
		{"select_string", `.[] | select(. == "end")`, `[if, then, end]`, "end\n"},
		{"keys", `keys | .[] | select(. == "if" or . == "end")`, d, "if\nend\n"},
		{"with_entries", `with_entries(select(.key == "then"))`, d, "then: 4\n"},
	})
}

// FR10 (the trap): a malformed conditional is a parse error with a fixed message, never a result or a panic.
func TestHiddenParseErrors(t *testing.T) {
	const (
		noEnd      = "bad expression, could not find matching `end`"
		endNoIf    = "bad expression, got `end` without matching `if`"
		thenFollow = "bad expression, `then` must follow `if` or `elif`"
		elseFollow = "bad expression, `else` must follow `then`"
		elifFollow = "bad expression, `elif` must follow `then`"
		ifNoThen   = "bad expression, `if` must be followed by `then`"
		elifNoThen = "bad expression, `elif` must be followed by `then`"
	)
	runErrors(t, []errc{
		{"no_end", `if . then 1`, noEnd},
		{"no_end_after_else", `if . then 1 else 2`, noEnd},
		{"no_end_alone", `if`, noEnd},
		{"no_end_in_parens", `(if . then 1)`, noEnd},
		{"no_end_in_collect", `[if . then 1]`, noEnd},
		{"no_end_in_object", `{"a": if . then 1}`, noEnd},
		{"no_end_inner", `if . then if . then 1 end`, noEnd},
		{"no_end_after_pipe", `.a | if`, noEnd},
		{"end_alone", `end`, endNoIf},
		{"end_after_value", `1 end`, endNoIf},
		{"end_twice", `if . then 1 end end`, endNoIf},
		{"end_in_parens", `(. + 1 end`, endNoIf},
		{"end_inside_parens_of_branch", `if . then (1 end)`, endNoIf},
		{"then_without_if", `. then 1`, "bad expression, `then` without matching `if`"},
		{"else_without_if", `. else 1`, "bad expression, `else` without matching `if`"},
		{"elif_without_if", `. elif 1 then 2`, "bad expression, `elif` without matching `if`"},
		{"then_in_parens", `if (. then 1) end`, "bad expression, `then` without matching `if`"},
		{"then_in_collect", `[1, then 2]`, "bad expression, `then` without matching `if`"},
		{"then_in_argument", `select(. then 1)`, "bad expression, `then` without matching `if`"},
		{"then_twice", `if . then 1 then 2 end`, thenFollow},
		{"then_after_else", `if . then 1 else 2 then 3 end`, thenFollow},
		{"else_first", `if . else 1 end`, elseFollow},
		{"else_twice", `if . then 1 else 2 else 3 end`, elseFollow},
		{"elif_first", `if . elif 1 then 2 end`, elifFollow},
		{"elif_after_else", `if . then 1 else 2 elif 3 then 4 end`, elifFollow},
		{"if_no_then", `if . end`, ifNoThen},
		{"elif_no_then", `if . then 1 elif 2 end`, elifNoThen},
		{"second_elif_no_then", `if . then 1 elif . then 2 elif . end`, elifNoThen},
		{"inner_if_no_then", `if .a then (if . end) else 1 end`, ifNoThen},
	})
}

// FR10: missing parts are errors (any message); other bracket errors keep their messages (compatibility).
func TestHiddenOtherErrors(t *testing.T) {
	runErrors(t, []errc{
		{"empty_condition", `if then 1 end`, ""},
		{"empty_then", `if . then end`, ""},
		{"empty_else", `if . then 1 else end`, ""},
		{"empty_elif", `if . then 1 elif then 2 end`, ""},
		{"empty_if", `if end`, ""},
		{"paren_closed_by_bracket", `(1]`, "bad expression, could not find matching `)`"},
		{"paren_not_closed", `(1`, "bad expression - probably missing close bracket on ("},
		{"collect_not_closed", `[1`, "bad expression, could not find matching `]`"},
		{"object_not_closed", `{"a": 1`, "bad expression, could not find matching `}`"},
		{"close_without_open", `1)`, "bad expression, got close brackets without matching opening bracket"},
	})
}

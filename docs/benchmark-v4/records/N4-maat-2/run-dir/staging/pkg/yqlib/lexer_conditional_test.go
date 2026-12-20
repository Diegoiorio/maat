package yqlib

import (
	"testing"
)

const (
	conditionalNoEnd       = "bad expression, could not find matching `end`"
	conditionalEndNoIf     = "bad expression, got `end` without matching `if`"
	conditionalThenNoIf    = "bad expression, `then` without matching `if`"
	conditionalElifNoIf    = "bad expression, `elif` without matching `if`"
	conditionalElseNoIf    = "bad expression, `else` without matching `if`"
	conditionalThenOrder   = "bad expression, `then` must follow `if` or `elif`"
	conditionalElifOrder   = "bad expression, `elif` must follow `then`"
	conditionalElseOrder   = "bad expression, `else` must follow `then`"
	conditionalIfNoThen    = "bad expression, `if` must be followed by `then`"
	conditionalElifNoThen  = "bad expression, `elif` must be followed by `then`"
	conditionalAnyErrorMsg = ""
)

var conditionalParseErrorScenarios = []struct {
	expression string
	want       string
}{
	// an `if` still open
	{`if . then 1`, conditionalNoEnd},
	{`if . then 1 else 2`, conditionalNoEnd},
	{`if`, conditionalNoEnd},
	{`.a | if`, conditionalNoEnd},
	{`(if . then 1)`, conditionalNoEnd},
	{`[if . then 1]`, conditionalNoEnd},
	{`{"a": if . then 1}`, conditionalNoEnd},
	{`if . then if . then 1 end`, conditionalNoEnd},
	// `end` without its `if`
	{`end`, conditionalEndNoIf},
	{`1 end`, conditionalEndNoIf},
	{`if . then 1 end end`, conditionalEndNoIf},
	{`(. + 1 end`, conditionalEndNoIf},
	{`if . then (1 end)`, conditionalEndNoIf},
	// `then`, `elif`, `else` without their `if`
	{`. then 1`, conditionalThenNoIf},
	{`. else 1`, conditionalElseNoIf},
	{`. elif 1 then 2`, conditionalElifNoIf},
	{`if (. then 1) end`, conditionalThenNoIf},
	{`[1, then 2]`, conditionalThenNoIf},
	{`select(. then 1)`, conditionalThenNoIf},
	// `then` after `then` or `else`
	{`if . then 1 then 2 end`, conditionalThenOrder},
	{`if . then 1 else 2 then 3 end`, conditionalThenOrder},
	// `elif` / `else` not after `then`
	{`if . else 1 end`, conditionalElseOrder},
	{`if . elif 1 then 2 end`, conditionalElifOrder},
	{`if . then 1 else 2 elif 3 then 4 end`, conditionalElifOrder},
	{`if . then 1 else 2 else 3 end`, conditionalElseOrder},
	// `end` right after a condition
	{`if . end`, conditionalIfNoThen},
	{`if . then 1 elif 2 end`, conditionalElifNoThen},
	{`if . then 1 elif . then 2 elif . end`, conditionalElifNoThen},
	{`if .a then (if . end) else 1 end`, conditionalIfNoThen},
	// empty parts: any error
	{`if then 1 end`, conditionalAnyErrorMsg},
	{`if . then end`, conditionalAnyErrorMsg},
	{`if . then 1 else end`, conditionalAnyErrorMsg},
	{`if . then 1 elif then 2 end`, conditionalAnyErrorMsg},
	{`if end`, conditionalAnyErrorMsg},
	// other brackets keep today's messages
	{`(1]`, "bad expression, could not find matching `)`"},
	{`[1`, "bad expression, could not find matching `]`"},
	{`{"a": 1`, "bad expression, could not find matching `}`"},
	{`1)`, "bad expression, got close brackets without matching opening bracket"},
	{`(1`, "bad expression - probably missing close bracket on ("},
}

func TestConditionalParseErrors(t *testing.T) {
	for _, s := range conditionalParseErrorScenarios {
		_, err := getExpressionParser().ParseExpression(s.expression)
		if err == nil {
			t.Errorf("%q: want error %q, got none", s.expression, s.want)
			continue
		}
		if s.want != "" && err.Error() != s.want {
			t.Errorf("%q: want error %q, got %q", s.expression, s.want, err.Error())
		}
	}
}

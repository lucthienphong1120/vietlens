package bff

import (
	"strings"
	"testing"
)

// Mirrors services/py/analytics/src/horsemoon_analytics/jobs.py parse_params (A8).
func TestValidateBacktestParams(t *testing.T) {
	cases := []struct {
		name string
		body string
		bad  string // "" = valid; otherwise a substring the error must contain (the field name)
	}{
		// valid
		{"empty object uses defaults", `{}`, ""},
		{"full valid set", `{"start":"2017-01-01","nav":1000000000,"grid_top_k":[10],"grid_schedule":[[5,5],[10,20],[20,60]],"max_adv":0.2,"suitability_sessions":500,"max_factors":30}`, ""},
		{"nav as float", `{"nav":2.5e8}`, ""},
		{"default grid is exactly 32 configs", `{"grid_top_k":[20,30],"grid_schedule":[[10,10],[10,20],[20,20],[20,40]]}`, ""},
		{"top_k 10 with 4 pairs is 24 configs", `{"grid_top_k":[10],"grid_schedule":[[10,10],[10,20],[20,20],[20,40]]}`, ""},
		{"lower bounds", `{"grid_top_k":[1],"grid_schedule":[[5,1]],"max_adv":0.001,"suitability_sessions":20,"max_factors":1}`, ""},
		{"top_k upper bound 100", `{"grid_top_k":[100]}`, ""},
		// invalid
		{"unknown key owner_id", `{"owner_id":"u1"}`, "owner_id"},
		{"start before 2017", `{"start":"2016-12-31"}`, "start"},
		{"start not a string", `{"start":2017}`, "start"},
		{"start not a date", `{"start":"bad"}`, "start"},
		{"nav zero", `{"nav":0}`, "nav"},
		{"nav negative", `{"nav":-5}`, "nav"},
		{"nav string", `{"nav":"1"}`, "nav"},
		{"nav bool", `{"nav":true}`, "nav"},
		{"grid_top_k empty", `{"grid_top_k":[]}`, "grid_top_k"},
		{"grid_top_k zero", `{"grid_top_k":[0]}`, "grid_top_k"},
		{"grid_top_k 101", `{"grid_top_k":[101]}`, "grid_top_k"},
		{"grid_top_k float", `{"grid_top_k":[5.0]}`, "grid_top_k"},
		{"grid_top_k exponent", `{"grid_top_k":[1e1]}`, "grid_top_k"},
		{"grid_top_k not a list", `{"grid_top_k":10}`, "grid_top_k"},
		{"grid_schedule h 7", `{"grid_schedule":[[7,10]]}`, "grid_schedule"},
		{"grid_schedule single item pair", `{"grid_schedule":[[10]]}`, "grid_schedule"},
		{"grid_schedule triple", `{"grid_schedule":[[10,10,10]]}`, "grid_schedule"},
		{"grid_schedule R 61", `{"grid_schedule":[[10,61]]}`, "grid_schedule"},
		{"grid_schedule R 0", `{"grid_schedule":[[10,0]]}`, "grid_schedule"},
		{"grid_schedule empty", `{"grid_schedule":[]}`, "grid_schedule"},
		{"max_adv zero", `{"max_adv":0}`, "max_adv"},
		{"max_adv 0.25", `{"max_adv":0.25}`, "max_adv"},
		{"suitability_sessions 19", `{"suitability_sessions":19}`, "suitability_sessions"},
		{"suitability_sessions 501", `{"suitability_sessions":501}`, "suitability_sessions"},
		{"max_factors 31", `{"max_factors":31}`, "max_factors"},
		{"max_factors 0", `{"max_factors":0}`, "max_factors"},
		{"bool for an int", `{"max_factors":true}`, "max_factors"},
		{"top_k 10,20,30 with default schedule is 40 configs", `{"grid_top_k":[10,20,30]}`, "config"},
		{"array body", `[]`, "object"},
		{"null body", `null`, "object"},
		{"string body", `"x"`, "object"},
		{"invalid JSON", `{"nav":`, ""},
		{"empty body", ``, ""},
		{"trailing garbage", `{} {}`, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := validateBacktestParams([]byte(c.body))
			valid := !strings.Contains(c.name, "invalid JSON") && c.name != "empty body" && c.name != "trailing garbage" && c.bad == ""
			if valid {
				if err != nil {
					t.Fatalf("want valid, got %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("want an error for %s", c.body)
			}
			if c.bad != "" && !strings.Contains(err.Error(), c.bad) {
				t.Errorf("error %q should name %q", err, c.bad)
			}
		})
	}
}

package bff

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

type fakeVerdicts struct {
	*fakeFactors
	v   domain.VerdictPerformance
	err error
}

func (f fakeVerdicts) VerdictPerformance(context.Context) (domain.VerdictPerformance, error) {
	return f.v, f.err
}

// Numbers are public for every caller once the history is done or given up, never while it is filling;
// a missing or broken table leaves the rest of the page intact.
func TestPublicPerformanceVerdicts(t *testing.T) {
	const path = "/internal/v1/performance/public"
	perf := func(history string) domain.VerdictPerformance {
		return fxJSON[domain.VerdictPerformance](`{"history":"` + history + `","computedAt":"2027-01-03T06:00:00+07:00",
"targetFrom":"2023-01-03","filledTo":"2023-03-01","scoresFrom":"2025-11-20","scoresTo":"2026-12-31",
"rows":[{"verdict":"early","trades":321,"winRate":0.3579,"meanR":-0.1357,"meanSessions":8.5,"enough":false}]}`)
	}
	get := func(f fakeVerdicts) (map[string]any, map[string]any, string) {
		f.fakeFactors = newFakeFactors(t)
		h, s := fxSetup(t, f)
		rec, body := fxReq(t, h, s, http.MethodGet, path, "", entitlement.Free, "")
		if rec.Code != 200 {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		data := body["data"].(map[string]any)
		if len(data["backtests"].([]any)) == 0 {
			t.Error("the factor part must stay")
		}
		v, _ := data["verdicts"].(map[string]any)
		return v, body["meta"].(map[string]any), rec.Body.String()
	}

	for _, history := range []string{"complete", "stalled"} {
		v, _, raw := get(fakeVerdicts{v: perf(history)})
		if v["history"] != history || len(v["rows"].([]any)) != 1 || !strings.Contains(raw, "-0.1357") {
			t.Errorf("%s: a bad result is public too: %s", history, raw)
		}
	}
	v, _, raw := get(fakeVerdicts{v: perf("filling")})
	if rows, ok := v["rows"].([]any); !ok || len(rows) != 0 || v["filledTo"] != "2023-03-01" {
		t.Errorf("filling: %v", v)
	}
	for _, n := range []string{"321", "0.3579", "0.1357"} {
		if strings.Contains(raw, n) {
			t.Errorf("filling leaks %s: %s", n, raw)
		}
	}
	v, meta, raw := get(fakeVerdicts{err: store.ErrNotFound})
	if v != nil || strings.Contains(raw, "verdict_performance") {
		t.Errorf("nothing computed yet: %v %v", v, meta)
	}
	v, _, raw = get(fakeVerdicts{err: errors.New("relation does not exist")})
	if v != nil || !strings.Contains(raw, `"verdict_performance"`) || strings.Contains(raw, "relation") {
		t.Errorf("store error: %s", raw)
	}
}

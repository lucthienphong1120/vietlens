package realtime

import (
	"fmt"
	"slices"
	"testing"
	"time"
)

func syms(prefix string, n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("%s%03d", prefix, i)
	}
	return out
}

func TestPlanKeepsBaseThenDemand(t *testing.T) {
	base := []string{"ACB", "HPG", "VCB"}
	demand := []string{"SHS", "HPG", "FPT", "MWG"} // most recent first; HPG already in base
	ws, poll := Plan(base, demand, 5)
	if !slices.Equal(ws, []string{"ACB", "HPG", "VCB", "SHS", "FPT"}) {
		t.Errorf("ws = %v", ws)
	}
	if !slices.Equal(poll, []string{"MWG"}) {
		t.Errorf("poll = %v", poll)
	}
}

func TestPlanBaseNeverDropped(t *testing.T) {
	// Even if the cap is smaller than the base, base symbols stay realtime-first and the rest polls.
	ws, poll := Plan(syms("B", 10), []string{"X"}, 4)
	if len(ws) != 4 || len(poll) != 7 || ws[0] != "B000" || poll[len(poll)-1] != "X" {
		t.Errorf("ws=%v poll=%v", ws, poll)
	}
}

func TestCapacityAndAssign(t *testing.T) {
	// 200 streams per connection, 4 channels per symbol, 5 index streams on the first connection.
	if c := Capacity(200, 10, 4, 5); c != 48+9*50 {
		t.Fatalf("Capacity = %d", c)
	}
	groups := Assign(syms("S", 120), 200, 10, 4, 5)
	if len(groups) != 3 || len(groups[0]) != 48 || len(groups[1]) != 50 || len(groups[2]) != 22 {
		t.Fatalf("groups sizes %d %v", len(groups), lens(groups))
	}
	seen := map[string]bool{}
	for _, g := range groups {
		for _, s := range g {
			if seen[s] {
				t.Fatalf("%s assigned twice", s)
			}
			seen[s] = true
		}
	}
	if len(Assign(nil, 200, 10, 4, 5)) != 1 {
		t.Error("indices still need the first connection when no symbols are planned")
	}
}

func lens(g [][]string) []int {
	out := make([]int, len(g))
	for i := range g {
		out[i] = len(g[i])
	}
	return out
}

func vn(y int, m time.Month, d, h, min int) time.Time {
	return time.Date(y, m, d, h, min, 0, 0, VN)
}

func TestSessionAt(t *testing.T) {
	cases := []struct {
		t    time.Time
		want Session
	}{
		{vn(2026, 11, 9, 8, 59), SessionPre},
		{vn(2026, 11, 9, 9, 0), SessionMorning},
		{vn(2026, 11, 9, 11, 29), SessionMorning},
		{vn(2026, 11, 9, 11, 30), SessionLunch},
		{vn(2026, 11, 9, 13, 0), SessionAfternoon},
		{vn(2026, 11, 9, 14, 30), SessionATC},
		{vn(2026, 11, 9, 14, 45), SessionClosed},
	}
	for _, c := range cases {
		if got := SessionAt(c.t, true); got != c.want {
			t.Errorf("SessionAt(%s) = %s, want %s", c.t.Format("15:04"), got, c.want)
		}
	}
	if got := SessionAt(vn(2026, 11, 9, 10, 0), false); got != SessionClosed {
		t.Errorf("holiday 10:00 = %s", got)
	}
	// Same instant given in UTC.
	if got := SessionAt(time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC), true); got != SessionMorning {
		t.Errorf("UTC 03:00 = %s", got)
	}
}

func TestTradingDayAndRunWindow(t *testing.T) {
	sun := vn(2026, 11, 8, 10, 0)
	mon := vn(2026, 11, 9, 10, 0)
	if TradingDay(sun, nil) || !TradingDay(mon, nil) {
		t.Error("weekday fallback without a calendar")
	}
	cal := map[string]bool{"2026-11-09": false}
	if TradingDay(mon, cal) {
		t.Error("calendar holiday ignored")
	}
	if !InRunWindow(vn(2026, 11, 9, 8, 45), true) || InRunWindow(vn(2026, 11, 9, 8, 44), true) ||
		!InRunWindow(vn(2026, 11, 9, 15, 14), true) || InRunWindow(vn(2026, 11, 9, 15, 15), true) ||
		InRunWindow(mon, false) {
		t.Error("run window 08:45–15:15 on trading days")
	}
}

// Review R2: demand is filtered against listed symbols.
func TestListedOnly(t *testing.T) {
	listed := map[string]bool{"HPG": true, "FPT": true}
	if got := ListedOnly([]string{"ZZZ1", "HPG", "AAA0", "FPT"}, listed); !slices.Equal(got, []string{"HPG", "FPT"}) {
		t.Errorf("got %v", got)
	}
}

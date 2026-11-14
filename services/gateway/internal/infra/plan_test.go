package infra

import (
	"math"
	"strings"
	"testing"
	"time"
)

func step(p Plan, job string) PlanStep {
	for _, s := range p.Steps {
		if s.Job == job {
			return s
		}
	}
	return PlanStep{}
}

func TestBuildPlan(t *testing.T) {
	jobs := []JobRun{
		{Job: "symbols", Status: "ok", EverOK: true},
		{Job: "eod_bars", Status: "partial", EverOK: true, Error: "1 item(s) without rows: UTT"},
		{Job: "flows_daily", Status: "failed", EverOK: true, Error: "A32: HostBlocked: iq; AAA: HostBlocked: iq"},
		{Job: "trading_calendar", Status: "failed", Error: "all: ConnectTimeout: ; 0 rows from 1 item(s)"},
		{Job: "corporate_actions", Status: "running"},
	}

	t.Run("idle backfill: running row is interrupted", func(t *testing.T) {
		bf := Backfill{Steps: []Step{{Name: "corporate_actions", Done: 200, Total: 1517}}}
		p := buildPlan(jobs, bf)
		if s := step(p, "symbols"); s.State != "done" || s.Pct != 100 {
			t.Fatalf("symbols = %+v", s)
		}
		if s := step(p, "flows_daily"); s.State != "done" || !strings.Contains(s.Note, "lần cập nhật gần nhất lỗi") || strings.Contains(s.Note, "AAA") {
			t.Fatalf("flows_daily = %+v (done data, failed latest run, first error only)", s)
		}
		if s := step(p, "trading_calendar"); s.State != "failed" || !strings.Contains(s.Note, "ConnectTimeout") {
			t.Fatalf("trading_calendar = %+v", s)
		}
		if s := step(p, "corporate_actions"); s.State != "interrupted" {
			t.Fatalf("corporate_actions = %+v", s)
		}
		if s := step(p, "macro_scrape"); s.State != "pending" {
			t.Fatalf("macro_scrape = %+v", s)
		}
		// done: symbols, eod, flows = 300; interrupted corporate_actions 200/1517 ≈ 13.18
		want := (300 + 100*200.0/1517) / float64(len(LoadPlan))
		if math.Abs(p.Pct-want) > 1e-9 {
			t.Fatalf("pct = %v, want %v", p.Pct, want)
		}
	})

	t.Run("live backfill: running row shows progress", func(t *testing.T) {
		bf := Backfill{Active: true, Steps: []Step{{Name: "corporate_actions", Done: 500, Total: 1000}}}
		s := step(buildPlan(jobs, bf), "corporate_actions")
		if s.State != "running" || s.Pct != 50 || s.Note != "500/1000 mã" {
			t.Fatalf("corporate_actions = %+v", s)
		}
	})
}

func TestGroupLines(t *testing.T) {
	out := strings.Join([]string{
		`{"_SYSTEMD_UNIT":"hm-backfill.service","MESSAGE":"2026-11-13 15:14:35,862 WARNING corporate_actions CPH: ReadTimeout('')","__REALTIME_TIMESTAMP":"1794560075862000"}`,
		`{"_SYSTEMD_UNIT":"hm-backfill.service","MESSAGE":"2026-11-13 15:14:36,620 WARNING corporate_actions CPI: ReadTimeout('')","__REALTIME_TIMESTAMP":"1794560076620000"}`,
		`{"_SYSTEMD_UNIT":"hm-backfill.service","MESSAGE":"2026-11-13 15:30:00,000 WARNING flows_daily A32: HostBlocked('iq.vietcap.com.vn: 3 timeouts in a row')","__REALTIME_TIMESTAMP":"1794561000000000"}`,
		`{"_SYSTEMD_UNIT":"hm-backfill.service","MESSAGE":"2026-11-13 15:30:01,000 INFO HTTP Request: GET https://x \"HTTP/1.1 200 OK\"","__REALTIME_TIMESTAMP":"1794561001000000"}`,
		`{"_SYSTEMD_UNIT":"hm-gateway.service","MESSAGE":"{\"time\":\"t\",\"level\":\"INFO\",\"msg\":\"http\",\"status\":200}","__REALTIME_TIMESTAMP":"1794561002000000"}`,
		`{"_SYSTEMD_UNIT":"hm-ingest-rt.service","MESSAGE":"{\"time\":\"t\",\"level\":\"ERROR\",\"msg\":\"exit\",\"svc\":\"ingest-rt\",\"err\":\"mkt.symbols has no VN30 members\"}","__REALTIME_TIMESTAMP":"1794561003000000"}`,
		`{"_SYSTEMD_UNIT":"init.scope","UNIT":"hm-alerter.service","MESSAGE":"hm-alerter.service: Failed with result 'exit-code'.","__REALTIME_TIMESTAMP":"1794561004000000"}`,
		`not json`,
	}, "\n")
	gs := groupLines(out)
	byKey := map[string]ErrorGroup{}
	for _, g := range gs {
		byKey[g.Unit+"|"+g.Key] = g
	}
	if g := byKey["hm-backfill|corporate_actions: ReadTimeout"]; g.Count != 2 || g.Level != "warning" || !strings.Contains(g.Example, "CPI") {
		t.Fatalf("ReadTimeout group = %+v", g)
	}
	if g := byKey["hm-backfill|flows_daily: HostBlocked (iq.vietcap.com.vn)"]; g.Count != 1 {
		t.Fatalf("HostBlocked group missing: %+v", gs)
	}
	if g := byKey["hm-ingest-rt|exit: mkt.symbols has no VN# members"]; g.Level != "error" {
		t.Fatalf("Go error group missing: %+v", gs)
	}
	if g := byKey["hm-alerter|hm-alerter.service: Failed with result 'exit-code'."]; g.Level != "error" {
		t.Fatalf("systemd failure group missing: %+v", gs)
	}
	if len(gs) != 4 {
		t.Fatalf("got %d groups, want 4 (INFO and http lines dropped): %+v", len(gs), gs)
	}
	if gs[0].Level != "error" || gs[len(gs)-1].Level != "warning" {
		t.Fatalf("errors must sort before warnings: %+v", gs)
	}
}

func TestMarkLive(t *testing.T) {
	loc := time.Local
	now := time.Date(2026, 11, 13, 16, 40, 0, 0, loc)
	jobs := []JobRun{
		{Job: "flows_daily", Status: "running", StartedAt: now.Add(-10 * time.Minute)},
		{Job: "corporate_actions", Status: "running", StartedAt: now.Add(-3 * time.Hour)}, // killed run
		{Job: "news_crawl", Status: "running", StartedAt: now.Add(-1 * time.Minute)},
		{Job: "eod_bars", Status: "ok", StartedAt: now.Add(-1 * time.Hour)},
	}
	us := []Unit{
		{Name: "hm-flows-now", Active: "active", Cmd: "hm-ingest run flows_daily"},
		{Name: "hm-backfill", Active: "inactive", Cmd: "/bin/sh -c hm-ingest run all && hm-analytics backfill"},
	}
	recent := strings.Join([]string{
		"2026-11-13 16:35:00,000 INFO flows_daily: 300/1517 items, 70000 rows",
		"2026-11-13 16:39:30,000 INFO flows_daily: 400/1517 items, 90000 rows",
		"2026-11-13 16:39:50,000 WARNING news_crawl cafef: ReadTimeout('')",
		"2026-11-13 13:00:00,000 INFO corporate_actions: 200/1517 items, 4724 rows",
	}, "\n")
	markLive(jobs, us, recent, now)

	if j := jobs[0]; !j.Live || j.Unit != "hm-flows-now" || j.Progress == nil || j.Progress.Done != 400 {
		t.Fatalf("flows_daily = %+v (live via its unit, latest progress)", j)
	}
	if j := jobs[1]; j.Live || j.Progress != nil {
		t.Fatalf("corporate_actions = %+v: a killed run is not live", j)
	}
	if j := jobs[2]; !j.Live {
		t.Fatalf("news_crawl = %+v: logged 10 s ago, so live", j)
	}
	if jobs[3].Live {
		t.Fatal("an ok row is never live")
	}
}

func TestArgv(t *testing.T) {
	got := argv("{ path=/bin/sh ; argv[]=/bin/sh -c /opt/horsemoon/app/.venv/bin/hm-ingest run all ; ignore_errors=no ; start_time=[n/a] }")
	if got != "/bin/sh -c hm-ingest run all" {
		t.Fatalf("argv = %q", got)
	}
}

func TestSystemdLinesAreNotLogs(t *testing.T) {
	for _, l := range []string{
		`Started hm-factors-init.service - /bin/sh -c "/opt/horsemoon/app/.venv/bin/hm-analytics factors validate"`,
		"hm-flows-now.service: Consumed 41.602s CPU time, 69.0M memory peak.",
		"hm-flows-now.service: Main process exited, code=exited, status=1/FAILURE",
	} {
		if !systemdLine.MatchString(l) {
			t.Errorf("not dropped: %q", l)
		}
	}
	if systemdLine.MatchString("2026-11-13 17:17:29,685 INFO flows_daily: 100/1517 items, 300 rows") {
		t.Error("a job line was dropped")
	}
}

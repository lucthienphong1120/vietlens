package infra

import (
	"context"
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// LoadPlan is the initial data load in order: `hm-ingest run all` (registry.py "all"),
// then `hm-analytics backfill`. Job names match mkt.ingestion_runs.job.
var LoadPlan = []string{
	"symbols", "eod_bars", "trading_calendar", "flows_daily", "company", "financials",
	"corporate_actions", "news_crawl", "macro_scrape", "analytics_backfill",
}

// JobRun is the latest mkt.ingestion_runs row of a job, plus whether it ever completed.
type JobRun struct {
	Job        string    `json:"job"`
	Source     string    `json:"source"`
	Status     string    `json:"status"` // running | ok | partial | failed
	StartedAt  time.Time `json:"startedAt"`
	FinishedAt time.Time `json:"finishedAt,omitzero"`
	Rows       int64     `json:"rows"`
	Error      string    `json:"error"`
	EverOK     bool      `json:"everOk"` // some run ended ok or partial: the data is there
	LastOKAt   time.Time `json:"lastOkAt,omitzero"`
	Failed24h  int       `json:"failed24h"`
	Live       bool      `json:"live"`               // running right now (not a row left behind by a killed run)
	Unit       string    `json:"unit,omitempty"`     // the systemd unit running it, when known
	Progress   *Step     `json:"progress,omitempty"` // the latest "x/y items" log line of this run
}

// PlanStep is one step of LoadPlan as the page shows it.
type PlanStep struct {
	Job   string  `json:"job"`
	State string  `json:"state"` // done | running | failed | interrupted | pending
	Pct   float64 `json:"pct"`   // 0..100
	Note  string  `json:"note"`  // why failed/partial/interrupted, or "x/y items"
}

type Plan struct {
	Steps []PlanStep `json:"steps"`
	Pct   float64    `json:"pct"` // overall 0..100; a failed or pending step counts 0
}

// ErrorGroup is a recurring warning/error from the hm-* journals, grouped by what went wrong.
type ErrorGroup struct {
	Unit    string    `json:"unit"`
	Key     string    `json:"key"`   // "corporate_actions: ReadTimeout"
	Level   string    `json:"level"` // warning | error
	Count   int       `json:"count"`
	Last    time.Time `json:"last"`
	Example string    `json:"example"` // the latest full line, trimmed
}

func jobRuns(ctx context.Context, pool *pgxpool.Pool) []JobRun {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	rows, err := pool.Query(ctx, `
		SELECT DISTINCT ON (r.job) r.job, r.source, r.status, r.started_at,
		       coalesce(r.finished_at, 'epoch'::timestamptz), coalesce(r.rows, 0), coalesce(r.error, ''),
		       coalesce(s.last_ok, 'epoch'::timestamptz), coalesce(s.failed24h, 0)
		FROM mkt.ingestion_runs r
		LEFT JOIN (SELECT job,
		                  max(started_at) FILTER (WHERE status IN ('ok', 'partial')) AS last_ok,
		                  count(*) FILTER (WHERE status = 'failed' AND started_at > now() - interval '24 hours') AS failed24h
		           FROM mkt.ingestion_runs GROUP BY job) s ON s.job = r.job
		ORDER BY r.job, r.started_at DESC`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var res []JobRun
	for rows.Next() {
		var j JobRun
		var fin, lastOK time.Time
		if rows.Scan(&j.Job, &j.Source, &j.Status, &j.StartedAt, &fin, &j.Rows, &j.Error, &lastOK, &j.Failed24h) != nil {
			continue
		}
		if fin.Unix() > 0 {
			j.FinishedAt = fin
		}
		if lastOK.Unix() > 0 {
			j.EverOK, j.LastOKAt = true, lastOK
		}
		if len(j.Error) > 500 {
			j.Error = j.Error[:500]
		}
		res = append(res, j)
	}
	return res
}

// buildPlan places each LoadPlan step: done once any run completed; the running one gets its
// journal progress; a "running" row with no live backfill is interrupted (the process died).
func buildPlan(jobs []JobRun, bf Backfill) Plan {
	byJob := map[string]JobRun{}
	for _, j := range jobs {
		byJob[j.Job] = j
	}
	progress := map[string]Step{}
	for _, s := range bf.Steps {
		progress[s.Name] = s
	}
	var p Plan
	sum := 0.0
	for _, name := range LoadPlan {
		st := PlanStep{Job: name, State: "pending"}
		j, seen := byJob[name]
		switch {
		case seen && j.Status == "running" && (bf.Active || j.Live):
			st.State = "running"
			if s, ok := progress[name]; ok && s.Total > 0 {
				st.Pct = 100 * float64(s.Done) / float64(s.Total)
				st.Note = strconv.Itoa(s.Done) + "/" + strconv.Itoa(s.Total) + " mã"
			} else if j.Progress != nil && j.Progress.Total > 0 {
				st.Pct = 100 * float64(j.Progress.Done) / float64(j.Progress.Total)
				st.Note = strconv.Itoa(j.Progress.Done) + "/" + strconv.Itoa(j.Progress.Total) + " mã"
			}
		case seen && j.EverOK:
			st.State, st.Pct = "done", 100
			if j.Status == "failed" {
				st.Note = "lần cập nhật gần nhất lỗi: " + firstError(j.Error)
			} else if j.Status == "partial" {
				st.Note = firstError(j.Error)
			}
		case seen && j.Status == "running":
			st.State, st.Note = "interrupted", "tiến trình đã dừng giữa chừng, sẽ chạy lại"
			if s, ok := progress[name]; ok && s.Total > 0 {
				st.Pct = 100 * float64(s.Done) / float64(s.Total)
			}
		case seen && j.Status == "failed":
			st.State, st.Note = "failed", firstError(j.Error)
		}
		if st.State == "done" {
			sum += 100
		} else if st.State == "running" || st.State == "interrupted" {
			sum += st.Pct
		}
		p.Steps = append(p.Steps, st)
	}
	p.Pct = sum / float64(len(LoadPlan))
	return p
}

// firstError keeps the first "item: Class: message" of a joined error list.
func firstError(e string) string {
	if i := strings.Index(e, "; "); i > 0 {
		e = e[:i] + " …"
	}
	if len(e) > 160 {
		e = e[:160] + "…"
	}
	return e
}

var (
	// "2026-11-13 15:14:36,620 WARNING corporate_actions CPI: ReadTimeout('')"
	pyItemWarn = regexp.MustCompile(`^(\S+ \S+) (WARNING|ERROR) (\w+) (\S+): (\w+)\((.*)\)\s*$`)
	// "2026-11-13 15:14:36,620 ERROR something else"
	pyLine = regexp.MustCompile(`^(\S+ \S+) (WARNING|ERROR|CRITICAL) (.*)$`)
	// HostBlocked carries the host first: "iq.vietcap.com.vn: 3 timeouts in a row"
	hostRe   = regexp.MustCompile(`([a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,})`)
	digitsRe = regexp.MustCompile(`\d+`)
)

// errorGroups scans the hm-* journals since `since` for warnings and errors.
func errorGroups(ctx context.Context, since time.Duration, names []string) []ErrorGroup {
	args := []string{"--no-pager", "-o", "json", "--output-fields=_SYSTEMD_UNIT,UNIT,MESSAGE",
		"--since", "-" + strconv.Itoa(int(since.Seconds())) + "s"}
	for _, u := range names {
		if !strings.HasSuffix(u, ".timer") {
			args = append(args, "-u", u)
		}
	}
	return groupLines(run(ctx, "journalctl", args...))
}

// groupLines parses `journalctl -o json` (one object per line).
func groupLines(out string) []ErrorGroup {
	groups := map[string]*ErrorGroup{}
	for _, raw := range strings.Split(out, "\n") {
		var e struct {
			Unit string `json:"_SYSTEMD_UNIT"`
			Sysd string `json:"UNIT"`    // systemd's own lines about a unit (Failed with result …)
			Msg  any    `json:"MESSAGE"` // a string, or a byte array for non-UTF-8 lines
			TS   string `json:"__REALTIME_TIMESTAMP"`
		}
		if json.Unmarshal([]byte(raw), &e) != nil {
			continue
		}
		msg, ok := e.Msg.(string)
		if !ok {
			continue
		}
		level, key := classify(msg)
		if level == "" {
			continue
		}
		if e.Sysd != "" {
			e.Unit = e.Sysd
		}
		unit := strings.TrimSuffix(e.Unit, ".service")
		us, _ := strconv.ParseInt(e.TS, 10, 64)
		at := time.UnixMicro(us)
		g := groups[unit+"|"+key]
		if g == nil {
			g = &ErrorGroup{Unit: unit, Key: key, Level: level}
			groups[unit+"|"+key] = g
		}
		g.Count++
		if !at.Before(g.Last) {
			g.Last, g.Example = at, trim(msg, 300)
		}
		if level == "error" {
			g.Level = "error"
		}
	}
	res := make([]ErrorGroup, 0, len(groups))
	for _, g := range groups {
		res = append(res, *g)
	}
	sort.Slice(res, func(i, j int) bool {
		if res[i].Level != res[j].Level {
			return res[i].Level == "error"
		}
		return res[i].Last.After(res[j].Last)
	})
	if len(res) > 20 {
		res = res[:20]
	}
	return res
}

// classify returns ("", "") for a line that is not a problem.
func classify(msg string) (level, key string) {
	switch {
	case strings.HasPrefix(msg, "{"):
		p, ok := pretty(msg)
		if !ok {
			return "", ""
		}
		f := strings.Fields(p)
		if len(f) < 2 || (f[0] != "ERROR" && f[0] != "WARN") {
			return "", ""
		}
		lvl := "warning"
		if f[0] == "ERROR" {
			lvl = "error"
		}
		return lvl, f[1] + errSuffix(p)
	case pyItemWarn.MatchString(msg):
		m := pyItemWarn.FindStringSubmatch(msg)
		key := m[3] + ": " + m[5]
		if h := hostRe.FindString(m[6]); h != "" && m[5] == "HostBlocked" {
			key += " (" + h + ")"
		}
		return strings.ToLower(m[2]), key
	case pyLine.MatchString(msg):
		m := pyLine.FindStringSubmatch(msg)
		lvl := "warning"
		if m[2] != "WARNING" {
			lvl = "error"
		}
		return lvl, trim(digitsRe.ReplaceAllString(m[3], "#"), 90)
	case strings.Contains(msg, "Failed with result") || strings.Contains(msg, "Main process exited, code=exited, status=") && !strings.Contains(msg, "status=0/"):
		return "error", trim(digitsRe.ReplaceAllString(msg, "#"), 90)
	}
	return "", ""
}

func errSuffix(p string) string {
	if i := strings.Index(p, " err="); i >= 0 {
		return ": " + trim(digitsRe.ReplaceAllString(p[i+5:], "#"), 70)
	}
	return ""
}

func trim(s string, n int) string {
	if len(s) > n {
		return s[:n] + "…"
	}
	return s
}

// jobMention matches a job name at the start of a Python log message: "INFO flows_daily: …",
// "WARNING flows_daily A32: …".
var jobMention = regexp.MustCompile(`^\S+ \S+ (?:INFO|WARNING|ERROR) ([a-z0-9_]+)[: ]`)

// markLive sets Live, Unit and Progress on "running" rows. A row is live when an active
// unit's command names the job, an active `hm-ingest run all` unit is on it (the newest
// running row), or the job logged something in the last 3 minutes.
func markLive(jobs []JobRun, us []Unit, recent string, now time.Time) {
	lastSeen := map[string]time.Time{}
	progress := map[string]Step{}
	for _, l := range strings.Split(recent, "\n") {
		m := jobMention.FindStringSubmatch(l)
		if m == nil {
			continue
		}
		at, err := time.ParseInLocation("2006-01-02 15:04:05,000", l[:23], time.Local)
		if err != nil {
			continue
		}
		lastSeen[m[1]] = at
		if p := progressRe.FindStringSubmatch(l); p != nil {
			st := Step{Name: p[2], At: p[1]}
			st.Done, _ = strconv.Atoi(p[3])
			st.Total, _ = strconv.Atoi(p[4])
			st.Rows, _ = strconv.ParseInt(p[5], 10, 64)
			progress[p[2]] = st
		}
	}
	var allUnit string
	newest := -1
	for i, j := range jobs {
		if j.Status == "running" && (newest < 0 || j.StartedAt.After(jobs[newest].StartedAt)) {
			newest = i
		}
	}
	for _, u := range us {
		if u.Active == "active" && strings.Contains(u.Cmd, "hm-ingest run all") {
			allUnit = u.Name
		}
	}
	for i := range jobs {
		j := &jobs[i]
		if j.Status != "running" {
			continue
		}
		for _, u := range us {
			if u.Active == "active" && strings.Contains(u.Cmd, " "+j.Job) {
				j.Live, j.Unit = true, u.Name
			}
		}
		if !j.Live && allUnit != "" && i == newest {
			j.Live, j.Unit = true, allUnit
		}
		if t, ok := lastSeen[j.Job]; ok && now.Sub(t) < 3*time.Minute && !t.Before(j.StartedAt) {
			j.Live = true
		}
		if p, ok := progress[j.Job]; ok && j.Live {
			if at, err := time.ParseInLocation("2006-01-02 15:04:05,000", p.At, time.Local); err == nil && !at.Before(j.StartedAt) {
				j.Progress = &p
			}
		}
	}
}

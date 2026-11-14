// Package infra reports the state of the VPS deployment (infra/prod): systemd units,
// the initial backfill's progress, host load/memory/disk and table sizes. Read-only and
// best-effort: anything it cannot read (e.g. no systemd on a dev Mac) is left empty.
package infra

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Units are the systemd units infra/prod/setup.sh installs, plus the one-off backfill.
var Units = []string{
	"hm-gateway", "hm-ingest-rt", "hm-alerter", "hm-ingest-schedule",
	"hm-analytics-watch", "hm-analytics-worker", "hm-backfill", "hm-backfill.timer",
	"hm-analytics-backfill", "hm-factors-maintain", "hm-factors-maintain.timer",
}

// Tables whose (estimated) row counts show how far the data load has come.
var Tables = []string{
	"mkt.symbols", "mkt.ohlcv_daily", "mkt.ohlcv_1m", "mkt.trading_calendar", "mkt.flows_daily",
	"mkt.company_profile", "mkt.financial_statements", "mkt.corporate_actions", "mkt.news",
	"mkt.macro_series", "mkt.indicators_daily", "mkt.scores_daily", "mkt.signals",
}

type Unit struct {
	Name     string    `json:"name"`
	Active   string    `json:"active"` // active | inactive | failed | activating | ...
	Sub      string    `json:"sub"`    // running | dead | auto-restart | waiting | exited ...
	Result   string    `json:"result"`
	Since    time.Time `json:"since,omitzero"`
	Restarts int       `json:"restarts"`
	Memory   int64     `json:"memoryBytes"`
	NextRun  time.Time `json:"nextRun,omitzero"` // timers only
	LastLog  string    `json:"lastLog"`
	Cmd      string    `json:"cmd"`    // the command it runs (argv of ExecStart)
	OneOff   bool      `json:"oneOff"` // a systemd-run unit or a oneshot job, not a daemon
}

type Step struct {
	Name  string `json:"name"`
	Done  int    `json:"done"`
	Total int    `json:"total"`
	Rows  int64  `json:"rows"`
	At    string `json:"at"`
}

type Backfill struct {
	Active bool      `json:"active"`
	Result string    `json:"result"`
	Since  time.Time `json:"since,omitzero"`
	Steps  []Step    `json:"steps"`  // in the order they first appeared
	Recent []string  `json:"recent"` // last log lines without HTTP chatter
}

type Host struct {
	Load1      float64 `json:"load1"`
	Load5      float64 `json:"load5"`
	CPUs       int     `json:"cpus"`
	MemTotal   int64   `json:"memTotalBytes"`
	MemUsed    int64   `json:"memUsedBytes"`
	DiskTotal  int64   `json:"diskTotalBytes"`
	DiskUsed   int64   `json:"diskUsedBytes"`
	UptimeSecs int64   `json:"uptimeSecs"`
}

type Table struct {
	Name string `json:"name"`
	Rows int64  `json:"rows"` // -1 = table missing
}

type Status struct {
	Available bool         `json:"available"` // false when systemd is not there (dev machine)
	At        time.Time    `json:"at"`
	Units     []Unit       `json:"units"`
	Backfill  Backfill     `json:"backfill"`
	Host      Host         `json:"host"`
	Tables    []Table      `json:"tables"`
	Jobs      []JobRun     `json:"jobs"`   // latest mkt.ingestion_runs row per job
	Plan      Plan         `json:"plan"`   // the initial load, step by step, with an overall %
	Errors    []ErrorGroup `json:"errors"` // warnings/errors in the hm-* journals, last 2 h
}

// Collect gathers everything; pool may be nil.
func Collect(ctx context.Context, pool *pgxpool.Pool) Status {
	st := Status{At: time.Now()}
	var recent string
	if _, err := exec.LookPath("systemctl"); err == nil {
		st.Available = true
		names := allUnits(ctx)
		st.Units = units(ctx, names)
		st.Backfill = backfill(ctx, st.Units)
		st.Errors = errorGroups(ctx, 2*time.Hour, names)
		recent = journal(ctx, names, 2*time.Hour)
	}
	st.Host = host()
	if pool != nil {
		st.Tables = tables(ctx, pool)
		st.Jobs = jobRuns(ctx, pool)
	}
	markLive(st.Jobs, st.Units, recent, st.At)
	st.Plan = buildPlan(st.Jobs, st.Backfill)
	return st
}

// allUnits is Units plus every other hm-* unit systemd knows (e.g. a one-off `systemd-run --unit hm-flows-now`).
func allUnits(ctx context.Context) []string {
	seen := map[string]bool{}
	res := append([]string(nil), Units...)
	for _, u := range Units {
		seen[u] = true
	}
	var extra []string
	for _, line := range strings.Split(run(ctx, "systemctl", "list-units", "hm-*", "--all", "--plain", "--no-legend"), "\n") {
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		name := strings.TrimSuffix(f[0], ".service")
		if !seen[name] && (strings.HasSuffix(f[0], ".service") || strings.HasSuffix(f[0], ".timer")) {
			seen[name] = true
			extra = append(extra, name)
		}
	}
	sort.Strings(extra)
	return append(res, extra...)
}

// journal returns the -o short-iso log of the units since `since` (for progress and liveness).
func journal(ctx context.Context, names []string, since time.Duration) string {
	args := []string{"--no-pager", "-o", "cat", "--since", "-" + strconv.Itoa(int(since.Seconds())) + "s"}
	for _, u := range names {
		if !strings.HasSuffix(u, ".timer") {
			args = append(args, "-u", u)
		}
	}
	return run(ctx, "journalctl", args...)
}

func run(ctx context.Context, name string, args ...string) string {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, name, args...).Output()
	return string(out)
}

func units(ctx context.Context, names []string) []Unit {
	args := append([]string{"show", "--timestamp=unix",
		"-p", "Id,ActiveState,SubState,Result,ActiveEnterTimestamp,NRestarts,MemoryCurrent,NextElapseUSecRealtime,ExecStart,Type,FragmentPath"}, names...)
	out := run(ctx, "systemctl", args...)
	var res []Unit
	for _, block := range strings.Split(strings.TrimSpace(out), "\n\n") {
		kv := map[string]string{}
		for _, line := range strings.Split(block, "\n") {
			if k, v, ok := strings.Cut(line, "="); ok {
				kv[k] = v
			}
		}
		if kv["Id"] == "" {
			continue
		}
		u := Unit{
			Name:   strings.TrimSuffix(kv["Id"], ".service"),
			Active: kv["ActiveState"], Sub: kv["SubState"], Result: kv["Result"],
			Since:   unixTS(kv["ActiveEnterTimestamp"]),
			NextRun: unixTS(kv["NextElapseUSecRealtime"]),
		}
		u.Restarts, _ = strconv.Atoi(kv["NRestarts"])
		if m, err := strconv.ParseInt(kv["MemoryCurrent"], 10, 64); err == nil {
			u.Memory = m
		}
		if !strings.HasSuffix(kv["Id"], ".timer") {
			u.LastLog = lastLines(ctx, kv["Id"], 1, 40)
			u.Cmd = argv(kv["ExecStart"])
			u.OneOff = kv["Type"] == "oneshot" || strings.HasPrefix(kv["FragmentPath"], "/run/systemd/transient/")
		}
		res = append(res, u)
	}
	return res
}

// argv pulls "argv[]=a b c" out of systemctl's ExecStart={ path=… ; argv[]=… ; … } form.
func argv(exec string) string {
	_, rest, ok := strings.Cut(exec, "argv[]=")
	if !ok {
		return ""
	}
	cmd, _, _ := strings.Cut(rest, " ;")
	cmd = strings.ReplaceAll(cmd, "/opt/horsemoon/app/.venv/bin/", "")
	cmd = strings.ReplaceAll(cmd, "/opt/horsemoon/bin/", "")
	return trim(cmd, 200)
}

// unixTS parses systemd's "@1731470807" (--timestamp=unix) form.
func unixTS(v string) time.Time {
	if s, ok := strings.CutPrefix(v, "@"); ok {
		if n, err := strconv.ParseInt(s, 10, 64); err == nil && n > 0 {
			return time.Unix(n, 0)
		}
	}
	return time.Time{}
}

var httpChatter = regexp.MustCompile(`HTTP Request:`)

// systemdLine matches systemd's own lifecycle lines in a unit's journal ("Started hm-x.service - …",
// "hm-x.service: Consumed 3s CPU time …"): they say nothing about the work and are very long.
var systemdLine = regexp.MustCompile(`^(Started|Starting|Stopping|Stopped|Finished) \S+\.(service|timer)|^\S+\.(service|timer): `)

// lastLines returns up to n non-HTTP log lines from the last `scan` entries of a unit.
func lastLines(ctx context.Context, unit string, n, scan int) string {
	out := run(ctx, "journalctl", "-u", unit, "-n", strconv.Itoa(scan), "--no-pager", "-o", "cat")
	var keep []string
	for _, l := range strings.Split(out, "\n") {
		if l = strings.TrimSpace(l); l != "" && !httpChatter.MatchString(l) && !systemdLine.MatchString(l) {
			if p, ok := pretty(l); ok {
				keep = append(keep, p)
			}
		}
	}
	if len(keep) > n {
		keep = keep[len(keep)-n:]
	}
	s := strings.Join(keep, "\n")
	if len(s) > 400 {
		s = s[:400]
	}
	return s
}

// pretty turns a slog JSON line into "LEVEL msg key=value…"; per-request "http" lines are
// dropped (ok=false). Non-JSON lines pass through unchanged.
func pretty(l string) (string, bool) {
	if !strings.HasPrefix(l, "{") {
		return l, true
	}
	var m map[string]any
	if json.Unmarshal([]byte(l), &m) != nil {
		return l, true
	}
	if m["msg"] == "http" {
		return "", false
	}
	parts := []string{fmt.Sprint(m["level"]), fmt.Sprint(m["msg"])}
	keys := make([]string, 0, len(m))
	for k := range m {
		switch k {
		case "time", "level", "msg", "svc":
		default:
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	for _, k := range keys {
		parts = append(parts, fmt.Sprintf("%s=%v", k, m[k]))
	}
	return strings.Join(parts, " "), true
}

// "2026-11-13 10:58:27,262 INFO eod_bars: 500/1522 items, 1063828 rows"
var progressRe = regexp.MustCompile(`^(\S+ \S+) INFO (\w+): (\d+)/(\d+) items(?:, (\d+) rows)?`)

// "symbols: 1517 rows"
var doneRe = regexp.MustCompile(`^(\w+): (\d+) rows`)

func backfill(ctx context.Context, us []Unit) Backfill {
	var b Backfill
	for _, u := range us {
		if u.Name == "hm-backfill" {
			b.Active, b.Result, b.Since = u.Active == "active", u.Result, u.Since
		}
	}
	out := run(ctx, "journalctl", "-u", "hm-backfill", "--no-pager", "-o", "cat", "-n", "20000")
	idx := map[string]int{}
	var recent []string
	sc := bufio.NewScanner(strings.NewReader(out))
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		l := sc.Text()
		if httpChatter.MatchString(l) || strings.TrimSpace(l) == "" {
			continue
		}
		recent = append(recent, l)
		if m := progressRe.FindStringSubmatch(l); m != nil {
			s := Step{Name: m[2], At: m[1]}
			s.Done, _ = strconv.Atoi(m[3])
			s.Total, _ = strconv.Atoi(m[4])
			s.Rows, _ = strconv.ParseInt(m[5], 10, 64)
			upsert(&b.Steps, idx, s)
		} else if m := doneRe.FindStringSubmatch(l); m != nil {
			rows, _ := strconv.ParseInt(m[2], 10, 64)
			s := Step{Name: m[1], Rows: rows, Done: 1, Total: 1}
			if i, ok := idx[m[1]]; ok { // a finished per-item step keeps its counts
				s.Done, s.Total = b.Steps[i].Total, b.Steps[i].Total
			}
			upsert(&b.Steps, idx, s)
		}
	}
	if len(recent) > 8 {
		recent = recent[len(recent)-8:]
	}
	b.Recent = recent
	return b
}

func upsert(steps *[]Step, idx map[string]int, s Step) {
	if i, ok := idx[s.Name]; ok {
		if s.At == "" {
			s.At = (*steps)[i].At
		}
		(*steps)[i] = s
		return
	}
	idx[s.Name] = len(*steps)
	*steps = append(*steps, s)
}

func host() Host {
	var h Host
	h.CPUs = runtime.NumCPU()
	if b, err := os.ReadFile("/proc/loadavg"); err == nil {
		f := strings.Fields(string(b))
		if len(f) >= 2 {
			h.Load1, _ = strconv.ParseFloat(f[0], 64)
			h.Load5, _ = strconv.ParseFloat(f[1], 64)
		}
	}
	if b, err := os.ReadFile("/proc/meminfo"); err == nil {
		mem := map[string]int64{}
		for _, l := range strings.Split(string(b), "\n") {
			f := strings.Fields(l)
			if len(f) >= 2 {
				n, _ := strconv.ParseInt(f[1], 10, 64)
				mem[strings.TrimSuffix(f[0], ":")] = n * 1024
			}
		}
		h.MemTotal = mem["MemTotal"]
		h.MemUsed = mem["MemTotal"] - mem["MemAvailable"]
	}
	if b, err := os.ReadFile("/proc/uptime"); err == nil {
		if f := strings.Fields(string(b)); len(f) > 0 {
			v, _ := strconv.ParseFloat(f[0], 64)
			h.UptimeSecs = int64(v)
		}
	}
	var fs syscall.Statfs_t
	if syscall.Statfs("/", &fs) == nil {
		h.DiskTotal = int64(fs.Blocks) * int64(fs.Bsize)
		h.DiskUsed = h.DiskTotal - int64(fs.Bavail)*int64(fs.Bsize)
	}
	return h
}

// tables reads planner estimates (pg_class.reltuples, readable by any role; hypertables
// summed over their chunks), which is cheap at any size. -1 = the table does not exist.
func tables(ctx context.Context, pool *pgxpool.Pool) []Table {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	res := make([]Table, 0, len(Tables))
	for _, t := range Tables {
		row := Table{Name: t, Rows: -1}
		var n *float64
		err := pool.QueryRow(ctx, `
			SELECT CASE WHEN to_regclass($1) IS NULL THEN NULL ELSE
			  COALESCE((SELECT sum(greatest(c.reltuples, 0)) FROM pg_inherits i
			            JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = to_regclass($1)), 0)
			  + (SELECT greatest(reltuples, 0) FROM pg_class WHERE oid = to_regclass($1)) END`, t).Scan(&n)
		if err == nil && n != nil {
			row.Rows = int64(*n)
		}
		res = append(res, row)
	}
	return res
}

package analysis

import (
	"errors"
	"math"
	"net/url"
	"sort"
	"strconv"
	"strings"

	"github.com/horsemoon/gateway/internal/entitlement"
)

// PageSize is the desk/radar page (AnalysisPage.tsx PAGE_SIZE).
const PageSize = 50

// radarMinEarly is the radar's default Early threshold (docs/10, AnalysisPage DEFAULTS).
const radarMinEarly = 65

var (
	sorts    = map[string]bool{"conv": true, "early": true, "change": true, "symbol": true, "pivot": true, "volume": true, "rs": true}
	verdicts = map[string]bool{"early": true, "entry": true, "pullback": true, "watch": true, "out": true}
)

// Query is the desk/radar filter, from the page's URL search params.
type Query struct {
	Q, Sector, Stage, Verdict, Sort string
	MinEarly                        *int
	Page                            int
}

// ParseQuery validates the same bounds as deskSearchSchema on the web.
func ParseQuery(v url.Values) (Query, error) {
	q := Query{
		Q: strings.TrimSpace(v.Get("q")), Sector: strings.TrimSpace(v.Get("sector")),
		Stage: strings.TrimSpace(v.Get("stage")), Verdict: v.Get("verdict"), Sort: v.Get("sort"), Page: 1,
	}
	if len([]rune(q.Q)) > 60 || len([]rune(q.Sector)) > 60 || len([]rune(q.Stage)) > 40 {
		return q, errors.New("filter too long")
	}
	if q.Sort != "" && !sorts[q.Sort] {
		return q, errors.New("unknown sort")
	}
	if q.Verdict != "" && !verdicts[q.Verdict] {
		return q, errors.New("unknown verdict")
	}
	if s := v.Get("minEarly"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 0 || n > 100 {
			return q, errors.New("minEarly must be 0..100")
		}
		q.MinEarly = &n
	}
	if s := v.Get("page"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > 10000 {
			return q, errors.New("page must be 1..10000")
		}
		q.Page = n
	}
	return q, nil
}

// Sector is one entry of the desk's sector filter.
type Sector struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// DeskPage is one page of the desk or radar, already shaped for the tier.
type DeskPage struct {
	Items      []Row    `json:"items"`
	Teaser     []Teaser `json:"teaser"`
	LockedRest int      `json:"lockedRest"`
	Total      int      `json:"total"` // rows matching the filter
	Page       int      `json:"page"`
	Pages      int      `json:"pages"`
	PageSize   int      `json:"pageSize"`
	Universe   int      `json:"universe"`
	Remaining  int      `json:"remaining"` // Free views left today; -1 = unlimited
	Sectors    []Sector `json:"sectors"`
}

// inSector: the desk's own sector id or name, or an ICB code of any level (the
// sector waves page links Level 1 and 3 sectors, which no row carries as its id).
func (r Row) inSector(s string) bool {
	return r.SectorID == s || r.Sector == s || r.ICB[0] == s || r.ICB[1] == s || r.ICB[2] == s
}

func filter(rows []Row, q Query, minEarly int) []Row {
	text := Fold(q.Q)
	out := make([]Row, 0, len(rows))
	for _, r := range rows {
		if text != "" && !strings.Contains(Fold(r.Symbol+" "+r.Name), text) {
			continue
		}
		if q.Sector != "" && !r.inSector(q.Sector) {
			continue
		}
		if q.Verdict != "" && r.Verdict != q.Verdict {
			continue
		}
		if q.Stage != "" && r.Stage != q.Stage {
			continue
		}
		if r.Early < minEarly {
			continue
		}
		out = append(out, r)
	}
	return out
}

func sortRows(rows []Row, by string) {
	absPivot := func(r Row) float64 {
		if r.PivotDist == nil {
			return math.Inf(1)
		}
		return math.Abs(*r.PivotDist)
	}
	less := map[string]func(a, b Row) bool{
		"symbol": func(a, b Row) bool { return a.Symbol < b.Symbol },
		"change": func(a, b Row) bool { return a.Change > b.Change },
		"early":  func(a, b Row) bool { return a.Early > b.Early },
		"pivot":  func(a, b Row) bool { return absPivot(a) < absPivot(b) },
		"volume": func(a, b Row) bool { return a.VolX > b.VolX },
		"rs":     func(a, b Row) bool { return a.RS[0] > b.RS[0] },
		"conv":   func(a, b Row) bool { return a.Convergence > b.Convergence },
	}[by]
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if less(a, b) {
			return true
		}
		if less(b, a) {
			return false
		}
		return a.Symbol < b.Symbol // deterministic pages
	})
}

func sectorsOf(rows []Row) []Sector {
	seen := map[string]bool{}
	out := []Sector{}
	for _, r := range rows {
		if r.SectorID != "" && !seen[r.SectorID] {
			seen[r.SectorID] = true
			out = append(out, Sector{ID: r.SectorID, Name: r.Sector})
		}
	}
	sort.Slice(out, func(i, j int) bool { return Fold(out[i].Name) < Fold(out[j].Name) })
	return out
}

func matched(rows []Row, q Query, minEarly int, defSort string) []Row {
	out := filter(rows, q, minEarly)
	by := q.Sort
	if by == "" {
		by = defSort
	}
	sortRows(out, by)
	return out
}

func pageOf(n, page int) (start, end, p, pages int) {
	pages = max(1, (n+PageSize-1)/PageSize)
	p = min(max(page, 1), pages)
	start = (p - 1) * PageSize
	end = min(n, start+PageSize)
	return
}

// Desk shapes the analysis desk. Tiers without DeskAllSymbols see VN30 and the
// symbols in unlocked (at most DeskExtraPerDay, counted by web in
// app.usage_counters) in full; other rows are teasers while views remain, and
// only a count once the day's views are spent. Score-based filters and sorts
// apply to full rows only: teasers take the public filters (q, sector) in
// symbol order, so a filter can never reveal a locked row's scores.
func Desk(rows []Row, q Query, e entitlement.Entitlements, unlocked []string) DeskPage {
	minEarly := 0
	if q.MinEarly != nil {
		minEarly = *q.MinEarly
	}
	out := DeskPage{PageSize: PageSize, Universe: len(rows), Remaining: -1, Sectors: sectorsOf(rows), Teaser: []Teaser{}}

	var full, rest []Row
	if e.DeskAllSymbols {
		full = matched(rows, q, minEarly, "conv")
	} else {
		open := map[string]bool{}
		for _, s := range unlocked {
			if len(open) >= e.DeskExtraPerDay {
				break
			}
			open[s] = true
		}
		out.Remaining = max(0, e.DeskExtraPerDay-len(open))
		var mine, others []Row
		for _, r := range rows {
			if r.VN30 || open[r.Symbol] {
				mine = append(mine, r)
			} else {
				others = append(others, r)
			}
		}
		full = matched(mine, q, minEarly, "conv")
		rest = filter(others, Query{Q: q.Q, Sector: q.Sector}, 0)
		sortRows(rest, "symbol")
	}
	out.Total = len(full) + len(rest)
	if out.Remaining == 0 {
		out.LockedRest, rest = len(rest), nil
	}

	start, end, p, pages := pageOf(len(full)+len(rest), q.Page)
	out.Page, out.Pages = p, pages
	out.Items = append([]Row{}, full[min(start, len(full)):min(end, len(full))]...)
	for _, r := range rest[min(max(0, start-len(full)), len(rest)):max(0, min(end-len(full), len(rest)))] {
		out.Teaser = append(out.Teaser, r.teaser())
	}
	return out
}

// Radar shapes the early-entry radar: Early ≥ 65 by default, sorted by Early.
// Tiers with a RadarLimit get the default radar's top rows only — filters and
// sorts then apply inside those rows — and a count of the rest, so no filter
// reaches a row outside the top.
func Radar(rows []Row, q Query, e entitlement.Entitlements) DeskPage {
	minEarly := radarMinEarly
	if q.MinEarly != nil {
		minEarly = *q.MinEarly
	}
	out := DeskPage{PageSize: PageSize, Universe: len(rows), Remaining: -1, Sectors: sectorsOf(rows), Teaser: []Teaser{}}
	pool := rows
	if e.RadarLimit >= 0 {
		def := matched(rows, Query{}, radarMinEarly, "early")
		if len(def) > e.RadarLimit {
			out.LockedRest = len(def) - e.RadarLimit
			def = def[:e.RadarLimit]
		}
		pool = def
	}
	all := matched(pool, q, minEarly, "early")
	out.Total = len(all) + out.LockedRest
	start, end, p, pages := pageOf(len(all), q.Page)
	out.Page, out.Pages = p, pages
	out.Items = append([]Row{}, all[start:end]...)
	return out
}

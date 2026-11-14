package analysis

// Query parsing and the base pool of the three screens (docs/14 §0.2, plan Assumptions 11–12).

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

// ScrKind selects which screen-specific parameters ParseScrQuery reads.
type ScrKind string

const (
	ScrKindPerf   ScrKind = "perf"
	ScrKindAcc    ScrKind = "acc"
	ScrKindBounce ScrKind = "bounce"
)

// Liquidity floor (docs/14 §0.2); minValue is the caller's, in tỷ đồng.
const (
	scrMinActive20    = 18
	scrMinPrice       = 5000
	scrDefaultMinTyVN = 5
)

// ScrQuery is a parsed request; fields of other screens stay empty.
type ScrQuery struct {
	Scope, Sector string
	MinValue      int
	HideLocked    bool
	Period, By    string // perf
	Group, Sort   string // acc (group, sort) and bounce (sort)
}

var (
	scrScopes   = []string{"all", "vn30", "HOSE", "HNX", "UPCOM"}
	scrMinVals  = []string{"1", "5", "20", "50", "200"}
	scrPeriods  = []string{"d1", "w1", "m1", "m3", "ytd"}
	scrBys      = []string{"ret", "risk"}
	scrGroups   = []string{"pass", "near"}
	scrAccSorts = []string{"len", "top", "vol"}
	scrBncSorts = []string{"dip", "strength", "support"}
)

func oneOf(v url.Values, name, def string, allowed []string) (string, error) {
	s := v.Get(name)
	if s == "" {
		return def, nil
	}
	for _, a := range allowed {
		if s == a {
			return s, nil
		}
	}
	return "", errors.New(name + " must be one of " + strings.Join(allowed, "|"))
}

// ParseScrQuery validates the parameters of one screen; parameters of the others are ignored.
func ParseScrQuery(v url.Values, kind ScrKind) (ScrQuery, error) {
	var q ScrQuery
	var err error
	if q.Scope, err = oneOf(v, "scope", "all", scrScopes); err != nil {
		return q, err
	}
	if q.Sector = strings.TrimSpace(v.Get("sector")); len([]rune(q.Sector)) > 60 {
		return q, errors.New("sector too long")
	}
	mv, err := oneOf(v, "minValue", strconv.Itoa(scrDefaultMinTyVN), scrMinVals)
	if err != nil {
		return q, err
	}
	q.MinValue, _ = strconv.Atoi(mv)
	hl, err := oneOf(v, "hideLocked", "1", []string{"0", "1"})
	if err != nil {
		return q, err
	}
	q.HideLocked = hl == "1"
	switch kind {
	case ScrKindPerf:
		if q.Period, err = oneOf(v, "period", "d1", scrPeriods); err == nil {
			q.By, err = oneOf(v, "by", "ret", scrBys)
		}
	case ScrKindAcc:
		if q.Group, err = oneOf(v, "group", "pass", scrGroups); err == nil {
			q.Sort, err = oneOf(v, "sort", "len", scrAccSorts)
		}
	case ScrKindBounce:
		q.Sort, err = oneOf(v, "sort", "dip", scrBncSorts)
	}
	return q, err
}

// ScrPool is the tier's view of the universe after the liquidity floor and the filters.
type ScrPool struct {
	Views         []scrView // after floor, scope, sector, hideLocked; input order
	PreSector     []scrView // the same before the sector filter (sector tables)
	Thin          int       // visible, in-scope rows under the floor
	LockedRest    int       // Free: non-VN30 rows passing the default floor; Pro: 0
	Universe      int
	LockedSymbols []string // visible rows removed by hideLocked
	Intraday      bool     // any visible row carries today's quote (before the sector filter)
}

func scrFloor(in ScrInput, minValueTy int) bool {
	return in.Active20 >= scrMinActive20 && in.C >= scrMinPrice && in.Value20 >= float64(minValueTy)*1e9
}

func scrInScope(in ScrInput, scope string) bool {
	switch scope {
	case "all":
		return true
	case "vn30":
		return in.VN30
	}
	return in.Exchange == scope
}

// NewScrPool builds the pool the ranking functions read.
func NewScrPool(rows []ScrInput, q ScrQuery, ent entitlement.Entitlements, now time.Time) ScrPool {
	return scrPool(rows, q, ent, now)
}

// scrPool applies the floor, scope, hideLocked and sector filters. Free (no whole desk) sees
// VN30 only: every count here is over VN30 rows, so a filter can never reveal the rest; the
// hidden rest is one fixed number (Assumption 12).
func scrPool(rows []ScrInput, q ScrQuery, ent entitlement.Entitlements, now time.Time) ScrPool {
	p := ScrPool{Views: []scrView{}, PreSector: []scrView{}, LockedSymbols: []string{}, Universe: len(rows)}
	scope := q.Scope
	if !ent.DeskAllSymbols {
		scope = "vn30"
	}
	for _, in := range rows {
		if in.BandBreach {
			continue
		}
		if !ent.DeskAllSymbols && !in.VN30 {
			if scrFloor(in, scrDefaultMinTyVN) {
				p.LockedRest++
			}
			continue
		}
		if !scrInScope(in, scope) {
			continue
		}
		if !scrFloor(in, q.MinValue) {
			p.Thin++
			continue
		}
		v := scrLive(in, ent, now)
		if q.HideLocked && v.Locked {
			p.LockedSymbols = append(p.LockedSymbols, in.Symbol)
			continue
		}
		p.PreSector = append(p.PreSector, v)
		if q.Sector == "" || in.SectorID == q.Sector {
			p.Views = append(p.Views, v)
		}
	}
	// In a session, a row without today's quote has no "Hôm nay": its stored 1D is the
	// previous session's and must not rank next to live rows.
	p.Intraday = intraday(p.PreSector)
	if p.Intraday {
		for _, vs := range [][]scrView{p.PreSector, p.Views} {
			for i := range vs {
				if !vs[i].Live {
					vs[i].Ret.D1 = nil
				}
			}
		}
	}
	return p
}

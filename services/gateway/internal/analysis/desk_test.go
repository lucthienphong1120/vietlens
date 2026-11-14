package analysis

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"testing"

	"github.com/horsemoon/gateway/internal/entitlement"
)

func f64(v float64) *float64 { return &v }

// universe builds n rows; every third is VN30, convergence and early descend with i.
func universe(n int) []Row {
	rows := make([]Row, n)
	for i := range rows {
		rows[i] = Row{
			Symbol: fmt.Sprintf("S%03d", i), Name: fmt.Sprintf("Công ty %d", i), Exchange: "HOSE",
			Sector: "Thép", SectorID: "steel", Phase: "leading",
			Price: 10 + float64(i), Change: float64(i%7) - 3, Stage: "Gần pivot", Verdict: "early",
			Convergence: 99 - i%100, Early: 90 - i%60, VN30: i%3 == 0, VolX: 1 + float64(i%5)/10,
			PivotDist: f64(float64(i%9) - 4), Pivot: f64(12), RS: [2]float64{float64(50 + i%50), 100},
			Scores: []int{80, 70, 60, 50, 40, 30},
		}
	}
	rows[1].Sector, rows[1].SectorID = "Ngân hàng", "bank"
	return rows
}

func q(t *testing.T, raw string) Query {
	t.Helper()
	v, _ := url.ParseQuery(raw)
	qq, err := ParseQuery(v)
	if err != nil {
		t.Fatal(err)
	}
	return qq
}

func TestParseQueryRejectsBadValues(t *testing.T) {
	for _, raw := range []string{"sort=price", "verdict=buy", "minEarly=101", "minEarly=x", "page=0", "q=" + strings.Repeat("a", 61)} {
		v, _ := url.ParseQuery(raw)
		if _, err := ParseQuery(v); err == nil {
			t.Errorf("%q: want error", raw)
		}
	}
}

func TestDeskProSeesAllRowsPagedBy50(t *testing.T) {
	rows := universe(120)
	p := Desk(rows, q(t, "page=3"), entitlement.For(entitlement.Pro), nil)
	if p.Universe != 120 || p.Total != 120 || p.Pages != 3 || p.Page != 3 || p.PageSize != 50 {
		t.Fatalf("page meta: %+v", p)
	}
	if len(p.Items) != 20 || len(p.Teaser) != 0 || p.LockedRest != 0 {
		t.Fatalf("items %d teaser %d locked %d", len(p.Items), len(p.Teaser), p.LockedRest)
	}
	// default sort: convergence high → low
	all := Desk(rows, q(t, ""), entitlement.For(entitlement.Pro), nil).Items
	for i := 1; i < len(all); i++ {
		if all[i].Convergence > all[i-1].Convergence {
			t.Fatalf("not sorted by convergence at %d", i)
		}
	}
}

func TestDeskFiltersAndSorts(t *testing.T) {
	rows := universe(30)
	pro := entitlement.For(entitlement.Pro)
	if p := Desk(rows, q(t, "sector=bank"), pro, nil); p.Total != 1 || p.Items[0].Symbol != "S001" {
		t.Errorf("sector filter: %+v", p.Items)
	}
	// The sector waves page links ICB codes of any level (Level 1 for Free).
	rows[1].ICB = [3]string{"8000", "8300", "8350"}
	rows[2].ICB = [3]string{"8000", "8700", "8770"}
	if p := Desk(rows, q(t, "sector=8000"), pro, nil); p.Total != 2 {
		t.Errorf("ICB level 1 sector filter: %+v", p.Items)
	}
	if p := Desk(rows, q(t, "sector=8770"), pro, nil); p.Total != 1 || p.Items[0].Symbol != "S002" {
		t.Errorf("ICB level 3 sector filter: %+v", p.Items)
	}
	if p := Desk(rows, q(t, "q=cong+ty+2"), pro, nil); p.Total == 0 {
		t.Error("accent-insensitive name filter found nothing")
	}
	p := Desk(rows, q(t, "sort=symbol"), pro, nil)
	if p.Items[0].Symbol != "S000" || p.Items[1].Symbol != "S001" {
		t.Errorf("symbol sort: %s %s", p.Items[0].Symbol, p.Items[1].Symbol)
	}
	p = Desk(rows, q(t, "sort=pivot"), pro, nil)
	if d := *p.Items[0].PivotDist; d != 0 {
		t.Errorf("pivot sort first |dist| = %v", d)
	}
	if p := Desk(rows, q(t, "minEarly=80"), pro, nil); p.Total == 0 || p.Items[len(p.Items)-1].Early < 80 {
		t.Error("minEarly not applied")
	}
	if len(p.Sectors) != 2 {
		t.Errorf("sectors: %+v", p.Sectors)
	}
}

func TestFreeDeskNeverCarriesScoresForLockedRows(t *testing.T) {
	rows := universe(30) // 10 VN30
	free := entitlement.For(entitlement.Free)

	p := Desk(rows, q(t, ""), free, []string{"S001", "S002"})
	if len(p.Items) != 12 { // 10 VN30 + 2 unlocked
		t.Fatalf("full rows = %d, want 12", len(p.Items))
	}
	for _, r := range p.Items {
		if !r.VN30 && r.Symbol != "S001" && r.Symbol != "S002" {
			t.Errorf("%s shown in full", r.Symbol)
		}
	}
	if len(p.Teaser) != 18 || p.LockedRest != 0 || p.Remaining != 3 {
		t.Fatalf("teaser %d locked %d remaining %d", len(p.Teaser), p.LockedRest, p.Remaining)
	}
	b, _ := json.Marshal(p.Teaser[0])
	for _, leak := range []string{"convergence", "scores", "verdict", "early", "stage"} {
		if strings.Contains(string(b), leak) {
			t.Errorf("teaser row leaks %s: %s", leak, b)
		}
	}

	// quota used up: the rest is only a count
	used := []string{"S001", "S002", "S004", "S005", "S007"}
	p = Desk(rows, q(t, ""), free, used)
	if len(p.Items) != 15 || len(p.Teaser) != 0 || p.LockedRest != 15 || p.Remaining != 0 {
		t.Fatalf("exhausted: items %d teaser %d locked %d", len(p.Items), len(p.Teaser), p.LockedRest)
	}

	// a caller cannot unlock more than the daily allowance
	p = Desk(rows, q(t, ""), free, []string{"S001", "S002", "S004", "S005", "S007", "S008", "S010"})
	if len(p.Items) != 15 {
		t.Errorf("unlocked beyond quota: %d full rows", len(p.Items))
	}
}

func TestRadarFreeTop10RestLocked(t *testing.T) {
	rows := universe(60)
	free := Radar(rows, q(t, ""), entitlement.For(entitlement.Free))
	matching := 0
	for _, r := range rows {
		if r.Early >= 65 {
			matching++
		}
	}
	if len(free.Items) != 10 || free.LockedRest != matching-10 || free.Total != matching {
		t.Fatalf("free radar items %d locked %d total %d (matching %d)", len(free.Items), free.LockedRest, free.Total, matching)
	}
	for i := 1; i < len(free.Items); i++ {
		if free.Items[i].Early > free.Items[i-1].Early {
			t.Fatal("radar default sort is early desc")
		}
	}
	if p := Radar(rows, q(t, "page=2"), entitlement.For(entitlement.Free)); len(p.Items) != 10 || p.Page != 1 {
		t.Errorf("free radar paging must not reveal rows past the top 10: %d items page %d", len(p.Items), p.Page)
	}
	pro := Radar(rows, q(t, "minEarly=0"), entitlement.For(entitlement.Max))
	if pro.Total != 60 || pro.LockedRest != 0 {
		t.Errorf("max radar: %+v", pro.Total)
	}
}

// R1: Free cannot reach rows outside the default top 10 by filtering the radar.
func TestFreeRadarFiltersOnlyInsideDefaultTop10(t *testing.T) {
	rows := universe(60)
	free := entitlement.For(entitlement.Free)
	top := map[string]bool{}
	for _, r := range Radar(rows, q(t, ""), free).Items {
		top[r.Symbol] = true
	}
	outside := ""
	for _, r := range rows {
		if !top[r.Symbol] {
			outside = r.Symbol
			break
		}
	}
	for _, raw := range []string{"q=" + outside + "&minEarly=0", "minEarly=0&sort=symbol", "sector=bank&minEarly=0"} {
		for _, it := range Radar(rows, q(t, raw), free).Items {
			if !top[it.Symbol] {
				t.Errorf("%q: %s is outside the default top 10", raw, it.Symbol)
			}
		}
	}
	if p := Radar(rows, q(t, "q="+outside+"&minEarly=0"), free); len(p.Items) != 0 {
		t.Errorf("searching a non-top symbol returns nothing for Free, got %d", len(p.Items))
	}
}

// R2: score filters and sorts must not act as an oracle on Free teaser rows.
func TestFreeDeskTeasersIgnoreScoreFilters(t *testing.T) {
	rows := universe(30)
	free := entitlement.For(entitlement.Free)
	base := Desk(rows, q(t, ""), free, nil)
	for _, raw := range []string{"verdict=out", "minEarly=95", "sort=conv", "sort=early", "stage=Suy+yếu"} {
		p := Desk(rows, q(t, raw), free, nil)
		if len(p.Teaser) != len(base.Teaser) {
			t.Errorf("%q changed the teaser set: %d vs %d", raw, len(p.Teaser), len(base.Teaser))
		}
		for i := range p.Teaser {
			if p.Teaser[i].Symbol != base.Teaser[i].Symbol {
				t.Errorf("%q reordered teasers", raw)
				break
			}
		}
	}
	for i := 1; i < len(base.Teaser); i++ {
		if base.Teaser[i].Symbol < base.Teaser[i-1].Symbol {
			t.Fatal("teasers are in symbol order")
		}
	}
	// verdict=out matches no full row (all fixtures are early) → only teasers remain
	if p := Desk(rows, q(t, "verdict=out"), free, nil); len(p.Items) != 0 || p.Total != len(p.Teaser) {
		t.Errorf("verdict filter on full rows: items %d total %d teaser %d", len(p.Items), p.Total, len(p.Teaser))
	}
	// spent quota: lockedRest does not depend on score filters either
	used := []string{"S001", "S002", "S004", "S005", "S007"}
	a, b := Desk(rows, q(t, ""), free, used), Desk(rows, q(t, "minEarly=99"), free, used)
	if a.LockedRest != b.LockedRest {
		t.Errorf("lockedRest leaks minEarly: %d vs %d", a.LockedRest, b.LockedRest)
	}
}

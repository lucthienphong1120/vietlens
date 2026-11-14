package realtime

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/entitlement"
)

func boardRows(ts time.Time) []BoardRow {
	return []BoardRow{{
		Exchange: "HOSE",
		Quote: Quote{
			Symbol: "HPG", TS: ts, Ref: 21200, Ceil: 22650, Floor: 19750, Last: 21300, Open: 21200, High: 21350, Low: 21150,
			Vol: 5_000_000, Val: 106_000_000_000, LastVol: 100,
			Bid: []Level{{21250, 1000}}, Ask: []Level{{21300, 500}}, FBuy: 10, FSell: 20,
		},
	}}
}

func TestShapeBoardTiers(t *testing.T) {
	now := time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC) // 10:00 VN
	rows := boardRows(now.Add(-10 * time.Second))
	delayed := map[string]Delayed{"HPG": {TS: now.Add(-16 * time.Minute), C: 21250, H: 21300, L: 21150, V: 3_000_000}}

	maxRows := ShapeBoard(rows, delayed, entitlement.For(entitlement.Max), now)
	if len(maxRows[0].Bid) != 1 || maxRows[0].Price != 21300 || maxRows[0].FBuy != 10 {
		t.Errorf("max %+v", maxRows[0])
	}
	pro := ShapeBoard(rows, delayed, entitlement.For(entitlement.Pro), now)[0]
	if pro.Bid != nil || pro.Ask != nil || pro.Price != 21300 || pro.FBuy != 10 {
		t.Errorf("pro must lose only the book: %+v", pro)
	}
	free := ShapeBoard(rows, delayed, entitlement.For(entitlement.Free), now)[0]
	if free.Bid != nil || free.Price != 21250 || free.Vol != 3_000_000 || free.High != 21300 || free.Ref != 21200 ||
		free.Change != 50 || free.FBuy != 0 || free.LastVol != 0 || !free.TS.Equal(now.Add(-16*time.Minute)) {
		t.Errorf("free must see the 15-minute-old bar: %+v", free)
	}
	// The cached input rows are shared: shaping never mutates them.
	if rows[0].Bid == nil || rows[0].Last != 21300 {
		t.Error("ShapeBoard mutated its input")
	}

	// A snapshot older than the delay (e.g. after the close) is shown as is to Free, minus book and foreign.
	old := boardRows(now.Add(-2 * time.Hour))
	f := ShapeBoard(old, nil, entitlement.For(entitlement.Free), now)[0]
	if f.Price != 21300 || f.Bid != nil || f.FBuy != 0 {
		t.Errorf("free old snapshot %+v", f)
	}
	// No bar before the delay point yet (first 15 minutes): Free sees the reference only.
	f = ShapeBoard(rows, nil, entitlement.For(entitlement.Free), now)[0]
	if f.Price != 0 || f.Vol != 0 || f.Ref != 21200 {
		t.Errorf("free without delayed bar %+v", f)
	}
}

type fakeBoardStore struct {
	q     BoardQuery
	rows  []BoardRow
	idx   []IndexTick
	day   bool
	known bool
}

func (f *fakeBoardStore) Board(_ context.Context, q BoardQuery) ([]BoardRow, []IndexTick, error) {
	f.q = q
	return f.rows, f.idx, nil
}
func (f *fakeBoardStore) Delayed(context.Context, []string, time.Time) (map[string]Delayed, error) {
	return nil, nil
}
func (f *fakeBoardStore) TradingDay(context.Context, time.Time) (bool, bool, error) {
	return f.day, f.known, nil
}

func boardReq(t *testing.T, h http.Handler, tier entitlement.Tier, q string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/internal/v1/board"+q, nil)
	req = req.WithContext(auth.WithPrincipal(req.Context(), auth.Principal{Tier: tier}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec, body
}

func TestBoardHandler(t *testing.T) {
	now := time.Date(2026, 11, 8, 3, 0, 0, 0, time.UTC) // Sunday 10:00 VN
	st := &fakeBoardStore{rows: boardRows(now.Add(-48 * time.Hour)), idx: []IndexTick{{Code: "VNINDEX", Value: 1725.36}}}
	h := &BoardHandler{Store: st, Now: func() time.Time { return now }}

	for _, q := range []string{"", "?exchange=NYSE", "?basket=vn100", "?symbols=hpg;drop", "?symbols=" + longList(201)} {
		if rec, _ := boardReq(t, h, entitlement.Pro, q); rec.Code != http.StatusBadRequest {
			t.Errorf("%q: got %d, want 400", q, rec.Code)
		}
	}
	rec, body := boardReq(t, h, entitlement.Max, "?symbols=hpg,SHS")
	if rec.Code != 200 {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	if len(st.q.Symbols) != 2 || st.q.Symbols[0] != "HPG" {
		t.Errorf("symbols upper-cased: %+v", st.q)
	}
	data := body["data"].(map[string]any)
	row := data["rows"].([]any)[0].(map[string]any)
	if row["s"] != "HPG" || row["x"] != "HOSE" || row["bid"] == nil {
		t.Errorf("row %v", row)
	}
	if data["depth"] != true {
		t.Errorf("max board must say depth=true: %v", data["depth"])
	}
	if ix := data["indices"].([]any)[0].(map[string]any); ix["c"] != "VNINDEX" {
		t.Errorf("indices %v", data["indices"])
	}
	meta := body["meta"].(map[string]any)
	if meta["freshness"] != "closed" || meta["source"] != "dnse" {
		t.Errorf("weekend meta %v", meta)
	}
	_, body = boardReq(t, h, entitlement.Pro, "?exchange=hose")
	if pd := body["data"].(map[string]any); pd["rows"].([]any)[0].(map[string]any)["bid"] != nil || pd["depth"] != false {
		t.Error("pro board carries the book or says depth")
	}
	if st.q.Exchange != "HOSE" {
		t.Errorf("exchange %+v", st.q)
	}
}

func TestBoardFreshnessInSession(t *testing.T) {
	now := time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC) // Monday 10:00 VN
	st := &fakeBoardStore{rows: boardRows(now.Add(-5 * time.Second))}
	h := &BoardHandler{Store: st, Now: func() time.Time { return now }}
	_, body := boardReq(t, h, entitlement.Pro, "?basket=vn30")
	if f := body["meta"].(map[string]any)["freshness"]; f != "realtime" {
		t.Errorf("fresh snapshot in session: %v", f)
	}
	st.rows = boardRows(now.Add(-10 * time.Minute))
	_, body = boardReq(t, h, entitlement.Pro, "?basket=vn30")
	if f := body["meta"].(map[string]any)["freshness"]; f != "down" {
		t.Errorf("stale snapshot in session: %v", f)
	}
	_, body = boardReq(t, h, entitlement.Free, "?basket=vn30")
	if f := body["meta"].(map[string]any)["freshness"]; f != "delayed15" && f != "down" {
		t.Errorf("free in session: %v", f)
	}
}

func longList(n int) string {
	out := make([]byte, 0, n*4)
	for i := 0; i < n; i++ {
		if i > 0 {
			out = append(out, ',')
		}
		out = append(out, 'A', byte('A'+i%26), byte('A'+(i/26)%26))
	}
	return string(out)
}

// Review R3: Free must not get live indices from the board either.
func TestBoardFreeIndicesDelayed(t *testing.T) {
	now := time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC) // Monday 10:00 VN
	st := &fakeBoardStore{rows: boardRows(now.Add(-5 * time.Second)),
		idx: []IndexTick{{Code: "VNINDEX", Time: now.Add(-5 * time.Second), Value: 1725.36}}}
	h := &BoardHandler{Store: st, Now: func() time.Time { return now }}
	_, body := boardReq(t, h, entitlement.Free, "?basket=vn30")
	data, meta := body["data"].(map[string]any), body["meta"].(map[string]any)
	if ix := data["indices"].([]any); len(ix) != 0 {
		t.Errorf("free got live indices: %v", ix)
	}
	if !slices.Contains(meta["missing"].([]any), any("indices")) {
		t.Errorf("missing %v", meta["missing"])
	}
	_, body = boardReq(t, h, entitlement.Pro, "?basket=vn30")
	if ix := body["data"].(map[string]any)["indices"].([]any); len(ix) != 1 {
		t.Errorf("pro indices %v", ix)
	}
	// After the close (snapshot older than the delay) Free sees them.
	st.idx[0].Time = now.Add(-time.Hour)
	_, body = boardReq(t, h, entitlement.Free, "?basket=vn30")
	if ix := body["data"].(map[string]any)["indices"].([]any); len(ix) != 1 {
		t.Errorf("free old indices %v", ix)
	}
}

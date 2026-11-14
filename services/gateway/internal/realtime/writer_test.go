package realtime

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Integration test against a throw-away database (docs/13 §4.2: never the shared one).
//
//	HM_TEST_ADMIN_DATABASE_URL=$DATABASE_URL go test ./internal/realtime -run Writer
//
// It creates horsemoon_test_rt, applies 0001 + 0003 + 0007, and drops it afterwards.
func testDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	admin := os.Getenv("HM_TEST_ADMIN_DATABASE_URL")
	if admin == "" {
		t.Skip("HM_TEST_ADMIN_DATABASE_URL not set")
	}
	ctx := context.Background()
	const name = "horsemoon_test_rt"
	ac, err := pgx.Connect(ctx, admin)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = ac.Exec(ctx, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
	if _, err := ac.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	cfg, err := pgxpool.ParseConfig(admin)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.Database = name
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = ac.Exec(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
		ac.Close(context.Background())
	})
	for _, f := range []string{"0001_init.sql", "0003_mkt_mvp.sql", "0007_rt_last_volume.sql"} {
		b, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "db", "migrations", f))
		if err != nil {
			t.Fatal(err)
		}
		up, _, _ := strings.Cut(string(b), "-- +goose Down")
		if _, err := pool.Exec(ctx, up); err != nil {
			t.Fatalf("%s: %v", f, err)
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO mkt.symbols (symbol, name, exchange, is_vn30) VALUES
		('HPG','Hoà Phát','HOSE',true), ('SHS','Chứng khoán SHS','HNX',false)`); err != nil {
		t.Fatal(err)
	}
	return pool
}

type recPub struct {
	mu  sync.Mutex
	got map[string][]byte
}

func (p *recPub) Publish(_ context.Context, ch string, b []byte) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.got == nil {
		p.got = map[string][]byte{}
	}
	p.got[ch] = b
	return nil
}

func TestWriterFlushAndBoardStore(t *testing.T) {
	pool := testDB(t)
	ctx := context.Background()
	pub := &recPub{}
	w := &Writer{DB: pool, Pub: pub}

	s := NewState()
	s.Apply(SecDef{Symbol: "HPG", Ref: 21200, Ceil: 22650, Floor: 19750})
	s.Apply(Trade{Symbol: "HPG", Time: t0, Price: 21200, Qty: 4000, Open: 21150, High: 21400, Low: 21050, TotalVol: 22105200, TotalVal: 468685315000})
	s.Apply(Book{Symbol: "HPG", Time: t0, Bid: []Level{{21150, 1104000}, {21100, 929500}}, Ask: []Level{{21200, 12900}}})
	s.Apply(IndexTick{Code: "VNINDEX", Time: t0, Value: 1725.36, Change: -15.37, Pct: -0.88, TotalVol: 984184812, TotalVal: 18799442969401, Adv: 99, Dec: 206, Unch: 55})
	s.Apply(Bar{Symbol: "HPG", Start: t0.Truncate(time.Minute).Add(-20 * time.Minute), O: 21000, H: 21100, L: 20950, C: 21050, V: 500})
	s.Apply(Bar{Symbol: "HPG", Start: t0.Truncate(time.Minute), O: 21200, H: 21250, L: 21150, C: 21200, V: 139820})
	qs, ix, bars := s.Drain()
	if err := w.Flush(ctx, qs, ix, bars); err != nil {
		t.Fatal(err)
	}
	// Upsert twice: same rows, no duplicate-key error.
	if err := w.Flush(ctx, qs, ix, bars); err != nil {
		t.Fatal(err)
	}
	// Round 2 R8: a publish failure after a committed write is a PublishError, not a DB error.
	failing := &Writer{DB: pool, Pub: failPub{}}
	s.Apply(Trade{Symbol: "HPG", Time: t0.Add(time.Second), Price: 21200, Qty: 4000, TotalVol: 22105200, TotalVal: 468685315000})
	q2, _, _ := s.Drain()
	var pe *PublishError
	if err := failing.Flush(ctx, q2, nil, nil); !errors.As(err, &pe) {
		t.Errorf("publish failure: got %v, want *PublishError", err)
	}
	if err := w.Health(ctx, "ws", "up", t0); err != nil {
		t.Fatal(err)
	}

	var last, ref, totalV int64
	var bid, bidV []int64
	if err := pool.QueryRow(ctx, `SELECT last, ref, total_v, bid, bid_v FROM mkt.quotes_snapshot WHERE symbol='HPG'`).
		Scan(&last, &ref, &totalV, &bid, &bidV); err != nil {
		t.Fatal(err)
	}
	if last != 21200 || ref != 21200 || totalV != 22105200 || len(bid) != 2 || bidV[1] != 929500 {
		t.Errorf("snapshot last=%d ref=%d v=%d bid=%v bid_v=%v", last, ref, totalV, bid, bidV)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM mkt.ohlcv_1m WHERE symbol='HPG'`).Scan(&n)
	if n != 2 {
		t.Errorf("ohlcv_1m rows = %d", n)
	}
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM mkt.provider_health WHERE provider='dnse'`).Scan(&n)
	if n != 1 {
		t.Errorf("provider_health rows = %d", n)
	}
	if pub.got["quote:HPG"] == nil || pub.got["index:VNINDEX"] == nil {
		t.Errorf("published %v", keys(pub.got))
	}

	st := &PgBoardStore{DB: pool}
	rows, idx, err := st.Board(ctx, BoardQuery{Basket: "vn30"})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Symbol != "HPG" || rows[0].Exchange != "HOSE" || rows[0].Last != 21200 || rows[0].LastVol != 4000 || len(idx) != 1 {
		t.Errorf("board rows %+v idx %+v", rows, idx)
	}
	// Exchange query lists symbols without a snapshot too (ref 0 → the UI shows "—").
	rows, _, _ = st.Board(ctx, BoardQuery{Exchange: "HNX"})
	if len(rows) != 1 || rows[0].Symbol != "SHS" || rows[0].Last != 0 {
		t.Errorf("HNX rows %+v", rows)
	}
	// Free delay: the latest 1m bar at or before t0-15m.
	d, err := st.Delayed(ctx, []string{"HPG"}, t0.Add(-15*time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if got := d["HPG"]; got.C != 21050 || got.V != 500 {
		t.Errorf("delayed %+v", d)
	}
	day, known, err := st.TradingDay(ctx, t0)
	if err != nil || known || day {
		t.Errorf("empty calendar: day=%v known=%v err=%v", day, known, err)
	}
}

func keys(m map[string][]byte) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}

type failPub struct{}

func (failPub) Publish(context.Context, string, []byte) error { return errors.New("redis down") }

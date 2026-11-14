// Package store is the L4 source of truth (Postgres/Timescale via pgx + sqlc,
// schema in db/migrations). Until that lands, Memory serves the
// web snapshot so the BFF contract can be exercised end to end.
package store

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

var ErrNotFound = errors.New("store: not found")

// Store is what BFF handlers read. Analytics results are precomputed by
// py/analytics; the BFF never computes heavy indicators itself.
type Store interface {
	Stock(ctx context.Context, symbol string) (domain.StockView, domain.Meta, error)
	// Bars returns adjusted bars with t >= from, oldest first.
	Bars(ctx context.Context, symbol, tf string, from time.Time) (domain.BarsColumnar, domain.Meta, error)
}

//go:embed fixture.json
var fixtureJSON []byte

// Memory is an in-memory Store over an embedded copy of a few
// apps/web/src/data snapshot records (05/11/2026, market closed).
type Memory struct {
	meta   domain.Meta
	stocks map[string]domain.StockView
}

func NewMemory() (*Memory, error) {
	var f struct {
		AsOf   time.Time          `json:"asOf"`
		Source string             `json:"source"`
		Stocks []domain.StockView `json:"stocks"`
	}
	if err := json.Unmarshal(fixtureJSON, &f); err != nil {
		return nil, fmt.Errorf("store: decode fixture: %w", err)
	}
	m := &Memory{
		meta:   domain.Meta{Freshness: domain.FreshClosed, AsOf: f.AsOf, Source: f.Source, Missing: []string{}},
		stocks: make(map[string]domain.StockView, len(f.Stocks)),
	}
	for _, s := range f.Stocks {
		m.stocks[s.Symbol] = s
	}
	return m, nil
}

func (m *Memory) Stock(ctx context.Context, symbol string) (domain.StockView, domain.Meta, error) {
	if err := ctx.Err(); err != nil {
		return domain.StockView{}, domain.Meta{}, err
	}
	s, ok := m.stocks[symbol]
	if !ok {
		return domain.StockView{}, domain.Meta{}, ErrNotFound
	}
	return s, m.meta, nil
}

// Bars has no series in the fixture: known symbols get empty arrays.
func (m *Memory) Bars(ctx context.Context, symbol, tf string, _ time.Time) (domain.BarsColumnar, domain.Meta, error) {
	if err := ctx.Err(); err != nil {
		return domain.BarsColumnar{}, domain.Meta{}, err
	}
	if _, ok := m.stocks[symbol]; !ok {
		return domain.BarsColumnar{}, domain.Meta{}, ErrNotFound
	}
	return domain.BarsColumnar{
		Symbol: symbol, TF: tf,
		T: []string{}, O: []int64{}, H: []int64{}, L: []int64{}, C: []int64{}, V: []int64{},
	}, m.meta, nil
}

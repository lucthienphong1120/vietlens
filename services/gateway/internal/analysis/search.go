package analysis

import (
	"sort"
	"strings"
)

// Search ranks listed symbols for the ⌘K palette: exact symbol, then symbol
// prefix (A→Z), then accent-insensitive name match (A→Z). An empty query
// suggests VN30 symbols.
func Search(list []Symbol, q string, limit int) []Symbol {
	if limit < 0 {
		limit = 0
	}
	f := Fold(q)
	out := []Symbol{}
	if f == "" {
		for _, s := range list {
			if s.VN30 {
				out = append(out, s)
			}
		}
		sort.Slice(out, func(i, j int) bool { return out[i].Symbol < out[j].Symbol })
		return out[:min(limit, len(out))]
	}
	up := strings.ToUpper(strings.ReplaceAll(f, " ", ""))
	type hit struct {
		s    Symbol
		rank int
	}
	var hits []hit
	for _, s := range list {
		switch {
		case s.Symbol == up:
			hits = append(hits, hit{s, 0})
		case strings.HasPrefix(s.Symbol, up):
			hits = append(hits, hit{s, 1})
		case strings.Contains(Fold(s.Name), f):
			hits = append(hits, hit{s, 2})
		}
	}
	sort.Slice(hits, func(i, j int) bool {
		if hits[i].rank != hits[j].rank {
			return hits[i].rank < hits[j].rank
		}
		return hits[i].s.Symbol < hits[j].s.Symbol
	})
	for _, h := range hits[:min(limit, len(hits))] {
		out = append(out, h.s)
	}
	return out
}

package store

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

// Row shapes scanned from Postgres; prices are đồng, volume is shares.
type symbolRow struct {
	Symbol, Name, Exchange  string
	VN30                    bool
	Sector, SectorID, Phase string // phase is the sector_waves key
	Pivot                   *int64 // indicators_daily.pivot, đồng
}

type barRow struct {
	T          time.Time
	O, H, L, C int64
	V          int64
}

type scoreRow struct {
	Scores      [6]*int16 // NULL = analyst had no data
	Convergence int
	EarlyScore  int
	Verdict     string
	Stage       string
	Plan        []byte // JSONB [{label,value}]
	Rationale   []byte // JSONB, shape in db/migrations/0003_mkt_mvp.sql
	RS          [2]float64
	VolX        *float64
	PivotDist   *float64
}

// rationale is scores_daily.rationale (0003_mkt_mvp.sql).
type rationale struct {
	Lead     *domain.Lead       `json:"lead"`
	Guidance string             `json:"guidance"`
	Analysts []rationaleAnalyst `json:"analysts"`
	Details  []domain.Detail    `json:"details"`
}

// rationaleAnalyst reads score as nullable: B writes null when the analyst had no data.
type rationaleAnalyst struct {
	Key     string   `json:"key"`
	Title   string   `json:"title"`
	Role    string   `json:"role"`
	Score   *int     `json:"score"`
	Summary string   `json:"summary"`
	Points  []string `json:"points"`
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }

// round2p rounds a REAL read as float8 (-1.7999999523 → -1.8); nil stays nil.
func round2p(f *float64) *float64 {
	if f == nil {
		return nil
	}
	v := round2(*f)
	return &v
}

func formatVolume(v int64) string {
	switch {
	case v >= 1_000_000:
		return fmt.Sprintf("%.1fM", float64(v)/1e6)
	case v >= 1_000:
		return fmt.Sprintf("%.1fK", float64(v)/1e3)
	}
	return fmt.Sprintf("%d", v)
}

// buildStockView assembles the stock detail from bars and (optional) scores.
// Blocks the database cannot provide are listed in Meta.Missing.
func buildStockView(sym symbolRow, last, prev barRow, score *scoreRow) (domain.StockView, domain.Meta, error) {
	row := domain.StockRow{
		Symbol:   sym.Symbol,
		Name:     sym.Name,
		Exchange: domain.Exchange(sym.Exchange),
		Sector:   sym.Sector,
		SectorID: sym.SectorID,
		VN30:     sym.VN30,
		Price:    float64(last.C) / 1000,
		Scores:   make([]int, 6),
		RS:       []float64{},
		Volume:   formatVolume(last.V),
	}
	if ph := domain.SectorPhase(sym.Phase); ph.Valid() {
		row.Phase = ph.Label()
	}
	if sym.Pivot != nil {
		pv := float64(*sym.Pivot) / 1000
		row.PivotPrice = &pv
	}
	if prev.C != 0 {
		row.Change = round2(float64(last.C-prev.C) / float64(prev.C) * 100)
	}
	view := domain.StockView{
		StockRow: row,
		Lead:     domain.Lead{Points: []string{}},
		Analysts: []domain.AnalystView{},
		Details:  []domain.Detail{},
	}
	missing := []string{"lead", "analysts", "details"}

	if score == nil {
		missing = append(missing, "scores", "plan")
	} else {
		verdict, stage := domain.Verdict(score.Verdict), domain.Stage(score.Stage)
		if !verdict.Valid() {
			return view, domain.Meta{}, fmt.Errorf("unknown verdict %q", score.Verdict)
		}
		if !stage.Valid() {
			return view, domain.Meta{}, fmt.Errorf("unknown stage %q", score.Stage)
		}
		var plan []domain.PlanItem
		if len(score.Plan) > 0 {
			if err := json.Unmarshal(score.Plan, &plan); err != nil {
				return view, domain.Meta{}, fmt.Errorf("plan: %w", err)
			}
		}
		view.Scores, view.MissingScores = scoreList(score.Scores)
		view.RS = []float64{round2(score.RS[0]), round2(score.RS[1])}
		view.RelativeVolume, view.Pivot = round2p(score.VolX), round2p(score.PivotDist)
		if len(score.Rationale) > 0 && string(score.Rationale) != "null" {
			var ra rationale
			if err := json.Unmarshal(score.Rationale, &ra); err != nil {
				return view, domain.Meta{}, fmt.Errorf("rationale: %w", err)
			}
			missing = slices.DeleteFunc(missing, func(b string) bool {
				switch b {
				case "lead":
					return ra.Lead != nil && ra.Lead.Title != ""
				case "analysts":
					return len(ra.Analysts) > 0
				case "details":
					return len(ra.Details) > 0
				}
				return false
			})
			if ra.Lead != nil {
				view.Lead = *ra.Lead
				if view.Lead.Points == nil {
					view.Lead.Points = []string{}
				}
			}
			view.Guidance = ra.Guidance
			for _, a := range ra.Analysts {
				av := domain.AnalystView{Key: a.Key, Title: a.Title, Role: a.Role, Summary: a.Summary, Points: a.Points}
				if a.Score == nil {
					av.NoScore = true
				} else {
					av.Score = *a.Score
				}
				view.Analysts = append(view.Analysts, av)
			}
			if ra.Details != nil {
				view.Details = ra.Details
			}
		}
		view.Convergence, view.EarlyScore = score.Convergence, score.EarlyScore
		view.Verdict, view.Stage = verdict.Label(), stage.Label()
		switch { // no plan stored (empty or JSON null) keeps view.Plan null
		case plan != nil:
			view.Plan = domain.Open(plan)
		case stage.HasPlan(): // a gap; at the other stages having no plan is the answer
			missing = append(missing, "plan")
		}
	}

	meta := domain.Meta{Freshness: domain.FreshClosed, AsOf: last.T, Source: "db", Missing: missing}
	return view, meta, nil
}

// buildColumnar converts bars to parallel arrays; 1D uses trading dates, other
// timeframes RFC3339 UTC.
func buildColumnar(symbol, tf string, rows []barRow) domain.BarsColumnar {
	c := domain.BarsColumnar{
		Symbol: symbol, TF: tf,
		T: []string{}, O: []int64{}, H: []int64{}, L: []int64{}, C: []int64{}, V: []int64{},
	}
	for _, r := range rows {
		if tf == "1D" {
			c.T = append(c.T, r.T.Format("2006-01-02"))
		} else {
			c.T = append(c.T, r.T.UTC().Format(time.RFC3339))
		}
		c.O, c.H, c.L = append(c.O, r.O), append(c.H, r.H), append(c.L, r.L)
		c.C, c.V = append(c.C, r.C), append(c.V, r.V)
	}
	return c
}

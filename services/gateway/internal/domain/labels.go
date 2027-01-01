// Package domain holds the canonical model shared by every gateway package.
//
// Label enums mirror docs/10-analytics-methodology.md §1 and
// packages/contracts/canonical/labels.schema.json. Code always works with the
// key; only the UI-facing view models carry the Vietnamese label.
package domain

// Tone is the theme colour token a label is rendered with.
type Tone string

const (
	ToneLime  Tone = "lime"
	ToneMint  Tone = "mint"
	ToneGold  Tone = "gold"
	ToneSky   Tone = "sky"
	ToneCoral Tone = "coral"
	ToneMuted Tone = "muted"
)

type option[K ~string] struct {
	key   K
	label string
	tone  Tone
	rank  int
}

type enum[K ~string] []option[K]

func (e enum[K]) find(k K) (option[K], bool) {
	for _, o := range e {
		if o.key == k {
			return o, true
		}
	}
	return option[K]{}, false
}

func (e enum[K]) byLabel(label string) (K, bool) {
	for _, o := range e {
		if o.label == label {
			return o.key, true
		}
	}
	var zero K
	return zero, false
}

func (e enum[K]) keys() []K {
	out := make([]K, len(e))
	for i, o := range e {
		out[i] = o.key
	}
	return out
}

// SectorPhase is the RRG quadrant of a sector (doc 10 §1, §10).
type SectorPhase string

const (
	PhaseImproving SectorPhase = "improving"
	PhaseLeading   SectorPhase = "leading"
	PhaseWeakening SectorPhase = "weakening"
	PhaseLagging   SectorPhase = "lagging"
)

var sectorPhases = enum[SectorPhase]{
	{PhaseImproving, "Khởi sóng", ToneGold, 0},
	{PhaseLeading, "Sóng mạnh", ToneLime, 0},
	{PhaseWeakening, "Cuối sóng", ToneSky, 0},
	{PhaseLagging, "Ngoài sóng", ToneCoral, 0},
}

func SectorPhases() []SectorPhase   { return sectorPhases.keys() }
func (p SectorPhase) Valid() bool   { _, ok := sectorPhases.find(p); return ok }
func (p SectorPhase) Label() string { o, _ := sectorPhases.find(p); return o.label }
func (p SectorPhase) Tone() Tone    { o, _ := sectorPhases.find(p); return o.tone }

// SectorPhaseFromLabel maps a UI label (snapshot fixtures) back to its key.
func SectorPhaseFromLabel(label string) (SectorPhase, bool) { return sectorPhases.byLabel(label) }

// Verdict is the 5-level conclusion of the analysis desk (doc 10 §1, §6).
type Verdict string

const (
	VerdictEarly    Verdict = "early"
	VerdictEntry    Verdict = "entry"
	VerdictPullback Verdict = "pullback"
	VerdictWatch    Verdict = "watch"
	VerdictOut      Verdict = "out"
)

var verdicts = enum[Verdict]{
	{VerdictEarly, "Mua sớm", ToneLime, 5},
	{VerdictEntry, "Chờ điểm mua", ToneMint, 4},
	{VerdictPullback, "Chờ nhịp chỉnh", ToneGold, 3},
	{VerdictWatch, "Quan sát", ToneSky, 2},
	{VerdictOut, "Đứng ngoài", ToneCoral, 1},
}

func Verdicts() []Verdict                           { return verdicts.keys() }
func (v Verdict) Valid() bool                       { _, ok := verdicts.find(v); return ok }
func (v Verdict) Label() string                     { o, _ := verdicts.find(v); return o.label }
func (v Verdict) Tone() Tone                        { o, _ := verdicts.find(v); return o.tone }
func (v Verdict) Rank() int                         { o, _ := verdicts.find(v); return o.rank }
func VerdictFromLabel(label string) (Verdict, bool) { return verdicts.byLabel(label) }

// Stage is the 7-level price stage (doc 10 §1, §4.2).
type Stage string

const (
	StageBaseEarly Stage = "base_early"
	StageNearPivot Stage = "near_pivot"
	StageBreakout  Stage = "breakout"
	StageExtended  Stage = "extended"
	StageSideways  Stage = "sideways"
	StageWeakening Stage = "weakening"
	StageDowntrend Stage = "downtrend"
)

var stages = enum[Stage]{
	{StageBaseEarly, "Khởi sóng sớm", ToneGold, 0},
	{StageNearPivot, "Sát điểm mua", ToneMint, 0},
	{StageBreakout, "Vừa breakout", ToneLime, 0},
	{StageExtended, "Đã chạy xa", ToneSky, 0},
	{StageSideways, "Đi ngang", ToneMuted, 0},
	{StageWeakening, "Suy yếu", ToneCoral, 0},
	{StageDowntrend, "Xu hướng giảm", ToneCoral, 0},
}

func Stages() []Stage                           { return stages.keys() }
func (s Stage) Valid() bool                     { _, ok := stages.find(s); return ok }
func (s Stage) Label() string                   { o, _ := stages.find(s); return o.label }
func (s Stage) Tone() Tone                      { o, _ := stages.find(s); return o.tone }
func StageFromLabel(label string) (Stage, bool) { return stages.byLabel(label) }

// HasPlan reports whether the pipeline builds a trade plan at this stage (docs/10 §9).
func (s Stage) HasPlan() bool {
	switch s {
	case StageBaseEarly, StageNearPivot, StageBreakout, StageExtended:
		return true
	}
	return false
}

// Flag qualifies a stage (doc 10 §1).
type Flag string

const (
	FlagIlliquid            Flag = "illiquid"
	FlagRestricted          Flag = "restricted"
	FlagFailedBreakout      Flag = "failed_breakout"
	FlagUnconfirmedBreakout Flag = "unconfirmed_breakout"
	FlagShortHistory        Flag = "short_history"
	FlagPartialAnalysts     Flag = "partial_analysts"
)

// Regime is the market regime state machine output (doc 10 §1, §8).
type Regime string

const (
	RegimeConfirmedUptrend Regime = "confirmed_uptrend"
	RegimeUptrendPressure  Regime = "uptrend_pressure"
	RegimeCorrection       Regime = "correction"
	RegimeDowntrend        Regime = "downtrend"
)

var regimes = enum[Regime]{
	{RegimeConfirmedUptrend, "Uptrend xác nhận", "", 0},
	{RegimeUptrendPressure, "Uptrend chịu áp lực", "", 0},
	{RegimeCorrection, "Điều chỉnh", "", 0},
	{RegimeDowntrend, "Downtrend", "", 0},
}

func Regimes() []Regime                           { return regimes.keys() }
func (r Regime) Valid() bool                      { _, ok := regimes.find(r); return ok }
func (r Regime) Label() string                    { o, _ := regimes.find(r); return o.label }
func RegimeFromLabel(label string) (Regime, bool) { return regimes.byLabel(label) }

// Analyst is one of the six scoring roles (doc 10 §1, §5).
type Analyst string

const (
	AnalystTech  Analyst = "tech"
	AnalystFund  Analyst = "fund"
	AnalystFlow  Analyst = "flow"
	AnalystMacro Analyst = "macro"
	AnalystNews  Analyst = "news"
	AnalystRisk  Analyst = "risk"
)

var analysts = enum[Analyst]{
	{AnalystTech, "Kỹ thuật", "", 0},
	{AnalystFund, "Cơ bản & Định giá", "", 0},
	{AnalystFlow, "Dòng tiền", "", 0},
	{AnalystMacro, "Vĩ mô & Ngành", "", 0},
	{AnalystNews, "Tin tức", "", 0},
	{AnalystRisk, "Rủi ro", "", 0},
}

// Analysts returns the six roles in the order used by the `scores` array.
func Analysts() []Analyst       { return analysts.keys() }
func (a Analyst) Valid() bool   { _, ok := analysts.find(a); return ok }
func (a Analyst) Label() string { o, _ := analysts.find(a); return o.label }

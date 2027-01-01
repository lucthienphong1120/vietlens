// Package alerter evaluates user alert rules against market facts and delivers hits.
package alerter

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

// vn is Vietnam time; it has no DST so a fixed zone avoids needing tzdata.
var vn = time.FixedZone("Asia/Ho_Chi_Minh", 7*3600)

type Rule struct {
	ID, OwnerID, Kind, Target string
	Value                     *float64
	Channels                  []string
	Once, Fired               bool
	FiredAt                   *time.Time
	FiredData                 *time.Time // session of the data behind the last fire; nil when unknown
	CreatedAt                 time.Time
}

// Watchlist is the target of a verdict rule that covers every symbol its owner follows
// (WATCHLIST in apps/web/src/features/alerts/meta.ts). It sends one message per session.
const Watchlist = "WATCHLIST"

// A session is scored at about 17:00 and again at about 19:00, when proprietary flows are in, and
// the second run may change a conclusion. The watchlist message waits for it.
const digestHour, digestMinute = 19, 30

// maxListed keeps the watchlist message readable and inside the push and Telegram size limits.
const maxListed = 20

// VerdictChange is one symbol whose conclusion differs from its previous session.
type VerdictChange struct{ Symbol, From, To string }

type NewsItem struct {
	Title       string
	PublishedAt time.Time
	Impact      int
}

// Facts are the latest market numbers for one rule; nil/empty means "no data".
// Price is in nghìn đồng.
type Facts struct {
	Price, VolRatio, Convergence *float64
	DataDate                     time.Time       // session Price, VolRatio, Convergence or Verdict belongs to
	Verdict, PrevVerdict         string          // newest two sessions of mkt.scores_daily
	Changes                      []VerdictChange // watchlist rule: what changed on DataDate
	Phase, PrevPhase             string
	PhaseDate                    time.Time // date of the latest sector_waves row
	News                         []NewsItem
}

type Hit struct{ Title, Body string }

type Prefs struct{ QuietFrom, QuietTo string }

func num(v float64) string { return strconv.FormatFloat(v, 'f', 2, 64) }

// Usable reports whether the facts may fire the rule. Price, volume and score rules need data
// of the expected session or newer, and a repeating rule needs a newer session than the one it
// last fired on. A verdict change belongs to one session: it fires once even for a re-armed
// once-rule, and only when the rule existed before that session closed. Phase and news rules compare their own dates in Evaluate.
func Usable(r Rule, f Facts, expected time.Time) bool {
	if r.Kind == "phase" || r.Kind == "news" {
		return true
	}
	if f.DataDate.IsZero() || expected.IsZero() {
		return false
	}
	day := dayKey(f.DataDate, time.UTC)
	if day < dayKey(expected, time.UTC) {
		return false
	}
	if r.Kind == "verdict" {
		if day < firstSession(r.CreatedAt) {
			return false
		}
	} else if r.Once {
		return true
	}
	if r.FiredAt == nil {
		return true
	}
	if r.FiredData != nil {
		return day > dayKey(*r.FiredData, time.UTC)
	}
	return day > dayKey(*r.FiredAt, vn)
}

// closeHour: HOSE, HNX and UPCOM close at 15:00 Vietnam time.
const closeHour = 15

// firstSession is the earliest session (as a dayKey) that closes after t.
func firstSession(t time.Time) int {
	local := t.In(vn)
	if local.Hour() >= closeHour {
		local = local.AddDate(0, 0, 1)
	}
	return dayKey(local, vn)
}

// verdictVI are the labels of VERDICTS in apps/web/src/lib/domain.ts.
var verdictVI = map[string]string{
	"early": "Mua sớm", "entry": "Chờ điểm mua", "pullback": "Chờ nhịp chỉnh", "watch": "Quan sát", "out": "Đứng ngoài",
}

// session is the "which day is this number from" line of a message.
func session(f Facts) string {
	if f.DataDate.IsZero() {
		return ""
	}
	return " Dữ liệu phiên " + f.DataDate.Format("02/01/2006") + "."
}

// Evaluate reports whether the rule fires for the given facts.
func Evaluate(r Rule, f Facts, now time.Time) (Hit, bool) {
	switch r.Kind {
	case "above", "below":
		if r.Value == nil || f.Price == nil {
			return Hit{}, false
		}
		if r.Kind == "above" && *f.Price >= *r.Value {
			return Hit{r.Target + " vượt " + num(*r.Value),
				fmt.Sprintf("Giá %s ≥ ngưỡng %s (nghìn ₫).", num(*f.Price), num(*r.Value)) + session(f)}, true
		}
		if r.Kind == "below" && *f.Price <= *r.Value {
			return Hit{r.Target + " thủng " + num(*r.Value),
				fmt.Sprintf("Giá %s ≤ ngưỡng %s (nghìn ₫).", num(*f.Price), num(*r.Value)) + session(f)}, true
		}
	case "vol":
		if r.Value != nil && f.VolRatio != nil && *f.VolRatio >= *r.Value {
			return Hit{r.Target + " khối lượng đột biến",
				fmt.Sprintf("Khối lượng gấp %s lần TB20 (ngưỡng %s lần).", num(*f.VolRatio), num(*r.Value)) + session(f)}, true
		}
	case "score":
		if r.Value != nil && f.Convergence != nil && *f.Convergence >= *r.Value {
			return Hit{r.Target + " điểm hội tụ " + num(*f.Convergence),
				fmt.Sprintf("Điểm hội tụ %s ≥ ngưỡng %s.", num(*f.Convergence), num(*r.Value)) + session(f)}, true
		}
	case "phase":
		since := r.CreatedAt
		if r.FiredAt != nil && r.FiredAt.After(since) {
			since = *r.FiredAt
		}
		if f.Phase != "" && f.PrevPhase != "" && f.Phase != f.PrevPhase && dayKey(f.PhaseDate, time.UTC) > dayKey(since, vn) {
			return Hit{r.Target + " đổi pha",
				fmt.Sprintf("Ngành %s chuyển pha %s → %s.", r.Target, f.PrevPhase, f.Phase)}, true
		}
	case "verdict":
		if r.Target == Watchlist {
			return watchlistHit(f, now)
		}
		from, to := verdictVI[f.PrevVerdict], verdictVI[f.Verdict]
		if from == "" || to == "" || from == to {
			return Hit{}, false
		}
		body := fmt.Sprintf("Kết luận chuyển %s → %s.", from, to)
		if f.Convergence != nil {
			body += fmt.Sprintf(" Điểm hội tụ %s.", strconv.FormatFloat(*f.Convergence, 'f', 0, 64))
		}
		return Hit{r.Target + " đổi kết luận: " + to, body + session(f) + " Không phải khuyến nghị đầu tư."}, true
	case "news":
		since := r.CreatedAt
		if r.FiredAt != nil && r.FiredAt.After(since) {
			since = *r.FiredAt
		}
		for _, n := range f.News {
			if n.Impact >= 2 && n.PublishedAt.After(since) {
				return Hit{r.Target + " có tin mới", n.Title}, true
			}
		}
	}
	return Hit{}, false
}

// watchlistHit lists the symbols that changed on the session, improved ones first.
func watchlistHit(f Facts, now time.Time) (Hit, bool) {
	local := now.In(vn)
	if dayKey(f.DataDate, time.UTC) == dayKey(now, vn) && local.Hour()*60+local.Minute() < digestHour*60+digestMinute {
		return Hit{}, false
	}
	gain := func(c VerdictChange) int { return domain.Verdict(c.To).Rank() - domain.Verdict(c.From).Rank() }
	var list []VerdictChange
	for _, c := range f.Changes {
		if verdictVI[c.From] != "" && verdictVI[c.To] != "" && c.From != c.To {
			list = append(list, c)
		}
	}
	if len(list) == 0 {
		return Hit{}, false
	}
	slices.SortFunc(list, func(a, b VerdictChange) int {
		return cmp.Or(cmp.Compare(gain(b), gain(a)), cmp.Compare(a.Symbol, b.Symbol))
	})
	var lines []string
	for _, c := range list[:min(maxListed, len(list))] {
		lines = append(lines, fmt.Sprintf("%s: %s → %s", c.Symbol, verdictVI[c.From], verdictVI[c.To]))
	}
	if more := len(list) - maxListed; more > 0 {
		lines = append(lines, fmt.Sprintf("và %d mã khác", more))
	}
	// "; " keeps the lines apart where the page shows them as one paragraph.
	return Hit{fmt.Sprintf("Watchlist: %d mã đổi kết luận", len(list)),
		strings.Join(lines, ";\n") + ".\n" + strings.TrimSpace(session(f)) + " Không phải khuyến nghị đầu tư."}, true
}

// Due reports whether the rule may fire now: a once-rule fires a single time,
// a repeating rule at most once per Vietnam calendar day (a re-armed once-rule is due again).
func Due(r Rule, now time.Time) bool {
	if r.Once && r.Fired {
		return false
	}
	if !r.Once && r.FiredAt != nil && sameDay(*r.FiredAt, now) {
		return false
	}
	return true
}

// dayKey is the calendar date of t in loc as yyyymmdd, for comparing dates.
func dayKey(t time.Time, loc *time.Location) int {
	y, m, d := t.In(loc).Date()
	return y*10000 + int(m)*100 + d
}

func sameDay(a, b time.Time) bool {
	ay, am, ad := a.In(vn).Date()
	by, bm, bd := b.In(vn).Date()
	return ay == by && am == bm && ad == bd
}

func minutes(hhmm string) (int, bool) {
	h, m, ok := strings.Cut(hhmm, ":")
	hi, err1 := strconv.Atoi(h)
	mi, err2 := strconv.Atoi(m)
	if !ok || err1 != nil || err2 != nil {
		return 0, false
	}
	return hi*60 + mi, true
}

// InQuiet reports whether now falls in the user's quiet window [from, to), which may wrap midnight.
func InQuiet(p Prefs, now time.Time) bool {
	from, ok1 := minutes(p.QuietFrom)
	to, ok2 := minutes(p.QuietTo)
	if !ok1 || !ok2 || from == to {
		return false
	}
	t := now.In(vn)
	m := t.Hour()*60 + t.Minute()
	if from < to {
		return m >= from && m < to
	}
	return m >= from || m < to
}

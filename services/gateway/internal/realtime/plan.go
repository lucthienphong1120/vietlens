package realtime

import "time"

// Plan splits symbols between the stream (up to capacity) and REST polling:
// base symbols (VN30 and friends) first, then viewer demand, most recent first.
func Plan(base, demand []string, capacity int) (ws, poll []string) {
	seen := map[string]bool{}
	for _, list := range [][]string{base, demand} {
		for _, s := range list {
			if seen[s] {
				continue
			}
			seen[s] = true
			if len(ws) < capacity {
				ws = append(ws, s)
			} else {
				poll = append(poll, s)
			}
		}
	}
	return ws, poll
}

// ListedOnly keeps the symbols present in listed (mkt.symbols), in order; viewer
// demand is untrusted input and must not take stream slots or REST quota.
func ListedOnly(symbols []string, listed map[string]bool) []string {
	out := make([]string, 0, len(symbols))
	for _, s := range symbols {
		if listed[s] {
			out = append(out, s)
		}
	}
	return out
}

// perConnSymbols is how many symbols connection i can carry.
func perConnSymbols(i, perConn, channels, reservedFirst int) int {
	n := perConn
	if i == 0 {
		n -= reservedFirst
	}
	if n < 0 {
		n = 0
	}
	return n / channels
}

// Capacity is the number of symbols maxConns connections can stream.
func Capacity(perConn, maxConns, channels, reservedFirst int) int {
	total := 0
	for i := 0; i < maxConns; i++ {
		total += perConnSymbols(i, perConn, channels, reservedFirst)
	}
	return total
}

// Assign packs symbols into connections; the first one also carries the
// reservedFirst index streams, so it always exists.
func Assign(symbols []string, perConn, maxConns, channels, reservedFirst int) [][]string {
	groups := [][]string{{}}
	i := 0
	for _, s := range symbols {
		for len(groups[i]) >= perConnSymbols(i, perConn, channels, reservedFirst) {
			if i+1 >= maxConns {
				return groups // over capacity: Plan should have sent the rest to polling
			}
			i++
			groups = append(groups, []string{})
		}
		groups[i] = append(groups[i], s)
	}
	return groups
}

// Session is the trading phase in Vietnam time (HOSE schedule; HNX/UPCOM's
// 14:45–15:00 post-close session is covered by the run window).
type Session string

const (
	SessionPre       Session = "pre"
	SessionMorning   Session = "morning"
	SessionLunch     Session = "lunch"
	SessionAfternoon Session = "afternoon"
	SessionATC       Session = "atc"
	SessionClosed    Session = "closed"
)

// Live reports whether prices can move in this phase (lunch counts: the day is open).
func (s Session) Live() bool {
	switch s {
	case SessionMorning, SessionLunch, SessionAfternoon, SessionATC:
		return true
	}
	return false
}

func minuteOfDay(t time.Time) int {
	v := t.In(VN)
	return v.Hour()*60 + v.Minute()
}

// SessionAt is the phase at t on a day that is (or is not) a trading day.
func SessionAt(t time.Time, tradingDay bool) Session {
	if !tradingDay {
		return SessionClosed
	}
	switch m := minuteOfDay(t); {
	case m < 9*60:
		return SessionPre
	case m < 11*60+30:
		return SessionMorning
	case m < 13*60:
		return SessionLunch
	case m < 14*60+30:
		return SessionAfternoon
	case m < 14*60+45:
		return SessionATC
	}
	return SessionClosed
}

// TradingDay uses mkt.trading_calendar when it has the date, else Mon–Fri.
func TradingDay(t time.Time, cal map[string]bool) bool {
	v := t.In(VN)
	if d, ok := cal[v.Format(time.DateOnly)]; ok {
		return d
	}
	return v.Weekday() != time.Saturday && v.Weekday() != time.Sunday
}

// InRunWindow is when ingest-rt keeps streams open: 08:45–15:15 on trading days.
func InRunWindow(t time.Time, tradingDay bool) bool {
	m := minuteOfDay(t)
	return tradingDay && m >= 8*60+45 && m < 15*60+15
}

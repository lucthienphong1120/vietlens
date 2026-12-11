package analysis

import "testing"

func symbols() []Symbol {
	return []Symbol{
		{Symbol: "HPG", Name: "Công ty Cổ phần Tập đoàn Hòa Phát", Exchange: "HOSE", VN30: true},
		{Symbol: "HSG", Name: "Công ty Cổ phần Tập đoàn Hoa Sen", Exchange: "HOSE"},
		{Symbol: "HPX", Name: "Công ty Cổ phần Đầu tư Hải Phát", Exchange: "HOSE"},
		{Symbol: "PHR", Name: "Công ty Cổ phần Cao su Phước Hòa", Exchange: "HOSE"},
		{Symbol: "DPM", Name: "Tổng Công ty Phân bón và Hóa chất Dầu khí", Exchange: "HOSE"},
		{Symbol: "VNM", Name: "Công ty Cổ phần Sữa Việt Nam", Exchange: "HOSE", VN30: true},
	}
}

func syms(hits []Symbol) []string {
	out := make([]string, len(hits))
	for i, h := range hits {
		out[i] = h.Symbol
	}
	return out
}

func TestFoldRemovesVietnameseAccents(t *testing.T) {
	for in, want := range map[string]string{
		"Hòa Phát": "hoa phat", "ĐẦU TƯ": "dau tu", "  Sữa  Việt ": "sua viet", "Phước": "phuoc",
	} {
		if got := Fold(in); got != want {
			t.Errorf("Fold(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSearchAccentInsensitiveName(t *testing.T) {
	got := syms(Search(symbols(), "hoa phat", 8))
	if len(got) != 1 || got[0] != "HPG" {
		t.Errorf("hoa phat → %v", got)
	}
	if got := syms(Search(symbols(), "dầu khí", 8)); len(got) != 1 || got[0] != "DPM" {
		t.Errorf("dầu khí → %v", got)
	}
}

func TestSearchSymbolPrefixBeforeName(t *testing.T) {
	got := syms(Search(symbols(), "hp", 8))
	// HPG, HPX by symbol prefix (A→Z); nothing else contains "hp"
	if len(got) != 2 || got[0] != "HPG" || got[1] != "HPX" {
		t.Errorf("hp → %v", got)
	}
	got = syms(Search(symbols(), "ph", 8))
	// PHR by symbol first, then names containing "ph" ("Cổ phần" matches most names)
	if got[0] != "PHR" || len(got) < 4 {
		t.Errorf("ph → %v", got)
	}
	if got := syms(Search(symbols(), "hpg", 8)); got[0] != "HPG" {
		t.Errorf("exact symbol first: %v", got)
	}
}

func TestSearchLimitAndEmpty(t *testing.T) {
	if got := Search(symbols(), "cong ty", 2); len(got) != 2 {
		t.Errorf("limit: %d", len(got))
	}
	// empty query suggests VN30 symbols A→Z
	if got := syms(Search(symbols(), "", 5)); len(got) != 2 || got[0] != "HPG" || got[1] != "VNM" {
		t.Errorf("empty → %v", got)
	}
}

func TestSearchNegativeLimitReturnsNoResults(t *testing.T) {
	for _, query := range []string{"hp", ""} {
		if got := Search(symbols(), query, -1); len(got) != 0 {
			t.Errorf("Search(%q, -1) returned %d results", query, len(got))
		}
	}
}

package bff

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"time"
)

// Grid constants behind the 32-config cap. They mirror the defaults in
// services/py/analytics/.../pf_params.py:62-67 and jobs.py:91 (MAX_CONFIGS); the worker
// re-validates, so a drift shows up as a failed job rather than a bad run.
const (
	defaultTopK     = 2
	defaultSchedule = 4
	buffers         = 2
	excludeQ        = 2
	tiltF           = 2
	maxConfigs      = 32
)

var firstStart = time.Date(2017, 1, 1, 0, 0, 0, 0, time.UTC)

var paramKeys = map[string]bool{
	"start": true, "nav": true, "grid_top_k": true, "grid_schedule": true,
	"max_adv": true, "suitability_sessions": true, "max_factors": true,
}

// validateBacktestParams mirrors jobs.parse_params: a whitelisted object whose values are
// in range. Integers must be written as integers (5.0 is rejected), and a bool is never a number.
func validateBacktestParams(raw []byte) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return fmt.Errorf("params must be valid JSON: %w", err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return errors.New("params must be a single JSON value")
	}
	obj, ok := v.(map[string]any)
	if !ok {
		return errors.New("params must be an object")
	}
	for k := range obj {
		if !paramKeys[k] {
			return fmt.Errorf("unknown param %q", k)
		}
	}
	if s, ok := obj["start"]; ok {
		str, isStr := s.(string)
		if !isStr {
			return errors.New("start must be an ISO date string")
		}
		d, err := time.Parse("2006-01-02", str)
		if err != nil {
			return errors.New("start must be an ISO date string")
		}
		if d.Before(firstStart) {
			return errors.New("start must be on or after 2017-01-01")
		}
	}
	if x, ok := obj["nav"]; ok {
		if f, err := paramNum(x, "nav"); err != nil {
			return err
		} else if f <= 0 {
			return errors.New("nav must be positive")
		}
	}
	topK, schedule := defaultTopK, defaultSchedule
	if x, ok := obj["grid_top_k"]; ok {
		items, err := paramList(x, "grid_top_k")
		if err != nil {
			return err
		}
		for _, it := range items {
			if _, err := paramInt(it, "grid_top_k", 1, 100); err != nil {
				return err
			}
		}
		topK = len(items)
	}
	if x, ok := obj["grid_schedule"]; ok {
		items, err := paramList(x, "grid_schedule")
		if err != nil {
			return err
		}
		for _, it := range items {
			pair, ok := it.([]any)
			if !ok || len(pair) != 2 {
				return errors.New("grid_schedule items must be [h, R] pairs")
			}
			h, err := paramInt(pair[0], "grid_schedule h", 1, 20)
			if err != nil {
				return err
			}
			if h != 5 && h != 10 && h != 20 {
				return errors.New("grid_schedule h must be 5, 10 or 20")
			}
			if _, err := paramInt(pair[1], "grid_schedule R", 1, 60); err != nil {
				return err
			}
		}
		schedule = len(items)
	}
	if x, ok := obj["max_adv"]; ok {
		f, err := paramNum(x, "max_adv")
		if err != nil {
			return err
		}
		if !(f > 0 && f <= 0.2) {
			return errors.New("max_adv must be in (0, 0.2]")
		}
	}
	for _, f := range []struct {
		key    string
		lo, hi int64
	}{{"suitability_sessions", 20, 500}, {"max_factors", 1, 30}} {
		if x, ok := obj[f.key]; ok {
			if _, err := paramInt(x, f.key, f.lo, f.hi); err != nil {
				return err
			}
		}
	}
	if n := (topK*buffers + excludeQ + tiltF) * schedule; n > maxConfigs {
		return fmt.Errorf("the grid has %d configs; at most %d are allowed", n, maxConfigs)
	}
	return nil
}

func paramNum(x any, name string) (float64, error) {
	n, ok := x.(json.Number)
	if !ok {
		return 0, fmt.Errorf("%s must be a number", name)
	}
	f, err := n.Float64()
	if err != nil || math.IsInf(f, 0) || math.IsNaN(f) {
		return 0, fmt.Errorf("%s must be a finite number", name)
	}
	return f, nil
}

func paramInt(x any, name string, lo, hi int64) (int64, error) {
	n, ok := x.(json.Number)
	if !ok {
		return 0, fmt.Errorf("%s must be an integer", name)
	}
	i, err := n.Int64() // rejects 5.0 and 1e1
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer", name)
	}
	if i < lo || i > hi {
		return 0, fmt.Errorf("%s must be between %d and %d", name, lo, hi)
	}
	return i, nil
}

func paramList(x any, name string) ([]any, error) {
	l, ok := x.([]any)
	if !ok || len(l) == 0 {
		return nil, fmt.Errorf("%s must be a non-empty list", name)
	}
	return l, nil
}

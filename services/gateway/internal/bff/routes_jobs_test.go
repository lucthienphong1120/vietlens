package bff

// T13 — POST /internal/v1/jobs/backtest and GET /internal/v1/jobs/backtest/latest.
// Pinned (plan T8, T13, A7, A9, A10):
//
//	type JobStore interface {
//		EnqueueJob(ctx, owner string, params json.RawMessage) (domain.Job, error)
//		LatestJob(ctx, owner string) (*domain.Job, error) // nil, nil = no job yet
//	}
//	store.ErrJobActive (409 job_active), store.ErrUnknownOwner (401 unauthorized).
//
// domain.Job is built from a JSON literal (tags id, kind, status).

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

const jobPath = "/internal/v1/jobs/backtest"

type fakeJobs struct {
	*store.Memory
	mu          sync.Mutex
	enqueueErr  error
	latestErr   error
	enqueued    int
	owners      []string
	params      []string
	latestCalls int
	latestOwner []string
	jobs        map[string]*domain.Job // latest job per owner
	nextID      int
}

func (f *fakeJobs) EnqueueJob(_ context.Context, owner string, params json.RawMessage) (domain.Job, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.enqueued++
	f.owners = append(f.owners, owner)
	f.params = append(f.params, string(params))
	if f.enqueueErr != nil {
		return domain.Job{}, f.enqueueErr
	}
	f.nextID++
	j := fxJSON[domain.Job](`{"id":` + strconv.Itoa(40+f.nextID) + `,"kind":"custom_backtest","status":"queued"}`)
	return j, nil
}

func (f *fakeJobs) LatestJob(_ context.Context, owner string) (*domain.Job, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.latestCalls++
	f.latestOwner = append(f.latestOwner, owner)
	if f.latestErr != nil {
		return nil, f.latestErr
	}
	return f.jobs[owner], nil
}

func newFakeJobs(t *testing.T) *fakeJobs {
	t.Helper()
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	return &fakeJobs{Memory: mem, jobs: map[string]*domain.Job{}}
}

func errCode(body map[string]any) any { e, _ := body["error"].(map[string]any); return e["code"] }

func TestPostBacktestJobStatuses(t *testing.T) {
	big := `{"start":"2020-01-01"` + strings.Repeat(" ", 5*1024) + `}` // valid JSON, over 4 KiB
	cases := []struct {
		name      string
		user      string
		tier      entitlement.Tier
		body      string
		enqErr    error
		wantCode  int
		wantErr   string
		wantCalls int
	}{
		{"anonymous max (demo) is 401", "", entitlement.Max, `{}`, nil, 401, "unauthorized", 0},
		{"anonymous free is 401", "", entitlement.Free, `{}`, nil, 401, "unauthorized", 0},
		{"pro is 403", "u_1", entitlement.Pro, `{}`, nil, 403, "upgrade_required", 0},
		{"free is 403", "u_1", entitlement.Free, `{}`, nil, 403, "upgrade_required", 0},
		{"gating beats a bad body", "u_1", entitlement.Pro, `not json`, nil, 403, "upgrade_required", 0},
		{"body over 4 KiB is 413", "u_1", entitlement.Max, big, nil, 413, "body_too_large", 0},
		{"unknown key is 400", "u_1", entitlement.Max, `{"owner_id":"u_9"}`, nil, 400, "bad_params", 0},
		{"out of range is 400", "u_1", entitlement.Max, `{"max_factors":99}`, nil, 400, "bad_params", 0},
		{"invalid JSON is 400", "u_1", entitlement.Max, `{"nav":`, nil, 400, "bad_params", 0},
		{"non-object is 400", "u_1", entitlement.Max, `[]`, nil, 400, "bad_params", 0},
		{"active job is 409", "u_1", entitlement.Max, `{}`, store.ErrJobActive, 409, "job_active", 1},
		{"daily quota is 429", "u_1", entitlement.Max, `{}`, store.ErrJobQuota, 429, "job_quota", 1},
		{"unknown owner is 401", "u_1", entitlement.Max, `{}`, store.ErrUnknownOwner, 401, "unauthorized", 1},
		{"other store error is 503", "u_1", entitlement.Max, `{}`, errors.New("db down"), 503, "unavailable", 1},
		{"max accepted", "u_1", entitlement.Max, `{}`, nil, 202, "", 1},
		{"team accepted with params", "u_2", entitlement.Team, `{"start":"2020-01-01","nav":1000000,"grid_top_k":[10],"max_factors":8}`, nil, 202, "", 1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFakeJobs(t)
			f.enqueueErr = c.enqErr
			h, s := fxSetup(t, f)
			rec, body := fxReq(t, h, s, http.MethodPost, jobPath, c.user, c.tier, c.body)
			if rec.Code != c.wantCode {
				t.Fatalf("status %d, want %d: %s", rec.Code, c.wantCode, rec.Body)
			}
			if f.enqueued != c.wantCalls {
				t.Errorf("EnqueueJob calls = %d, want %d", f.enqueued, c.wantCalls)
			}
			if c.wantErr != "" && errCode(body) != c.wantErr {
				t.Errorf("error code %v, want %s (%s)", errCode(body), c.wantErr, rec.Body)
			}
			if strings.Contains(rec.Body.String(), "db down") {
				t.Errorf("the store's error text leaks: %s", rec.Body)
			}
			if c.wantCode == 503 && rec.Header().Get("Retry-After") == "" {
				t.Error("503 needs Retry-After")
			}
			if c.wantCode == 202 {
				d, _ := body["data"].(map[string]any)
				if d["status"] != "queued" || d["kind"] != "custom_backtest" || d["id"] != 41.0 {
					t.Errorf("202 data = %v, want the queued job 41", body["data"])
				}
				if _, ok := body["meta"].(map[string]any); !ok {
					t.Errorf("202 carries meta: %v", body)
				}
				if got := f.params[0]; got != c.body {
					t.Errorf("params stored = %q, want the request body verbatim %q", got, c.body)
				}
			}
		})
	}
}

func TestBacktestJobOwnerScoping(t *testing.T) {
	f := newFakeJobs(t)
	h, s := fxSetup(t, f)

	// Bodies cannot name the owner.
	if rec, body := fxReq(t, h, s, http.MethodPost, jobPath, "u_1", entitlement.Max, `{"owner_id":"u_2"}`); rec.Code != 400 || errCode(body) != "bad_params" {
		t.Errorf("body owner_id: %d %s, want 400 bad_params", rec.Code, rec.Body)
	}
	if f.enqueued != 0 {
		t.Fatalf("a body owner_id reached the store")
	}

	// The owner is the verified principal, whatever else the request says.
	req := func(user string) {
		t.Helper()
		if rec, _ := fxReq(t, h, s, http.MethodPost, jobPath, user, entitlement.Max, `{}`); rec.Code != 202 {
			t.Fatalf("%s: %d %s", user, rec.Code, rec.Body)
		}
	}
	req("u_1")
	req("u_2")
	if len(f.owners) != 2 || f.owners[0] != "u_1" || f.owners[1] != "u_2" {
		t.Errorf("owners = %v, want [u_1 u_2]", f.owners)
	}

	// A mismatching X-HM-User header is rejected by auth before the handler.
	hr := fxRaw(t, h, s, http.MethodPost, jobPath, "u_1", entitlement.Max, `{}`, map[string]string{"X-HM-User": "u_2"})
	if hr.Code != 401 || f.enqueued != 2 {
		t.Errorf("forged X-HM-User: %d (enqueued %d), want 401 and no enqueue", hr.Code, f.enqueued)
	}
}

func TestLatestBacktestJob(t *testing.T) {
	f := newFakeJobs(t)
	j1 := fxJSON[domain.Job](`{"id":7,"kind":"custom_backtest","status":"done"}`)
	j2 := fxJSON[domain.Job](`{"id":9,"kind":"custom_backtest","status":"running"}`)
	f.jobs["u_1"], f.jobs["u_2"] = &j1, &j2
	h, s := fxSetup(t, f)
	latest := func(user string, tier entitlement.Tier) (*httpRec, map[string]any) {
		rec, body := fxReq(t, h, s, http.MethodGet, jobPath+"/latest", user, tier, "")
		return &httpRec{rec.Code, rec.Header().Get("Cache-Control"), rec.Body.String()}, body
	}

	// Below custom: 200 Locked (upgrade max), the store is not called.
	for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro} {
		rec, body := latest("u_1", tier)
		d, _ := body["data"].(map[string]any)
		if rec.code != 200 || d["locked"] != true || d["upgrade"] != "max" {
			t.Errorf("%s: %d %s, want 200 {locked, upgrade:max}", tier, rec.code, rec.body)
		}
	}
	if f.latestCalls != 0 {
		t.Errorf("a locked read called the store %d times", f.latestCalls)
	}

	// custom tier without a user (demo cookie) is 401.
	if rec, body := latest("", entitlement.Max); rec.code != 401 || errCode(body) != "unauthorized" {
		t.Errorf("max without user: %d %s, want 401", rec.code, rec.body)
	}

	// Owner-scoped: each user sees their own job, never the other's.
	rec, body := latest("u_1", entitlement.Max)
	if d, _ := body["data"].(map[string]any); rec.code != 200 || d["id"] != 7.0 || strings.Contains(rec.body, `"id":9`) {
		t.Errorf("u_1: %d %s, want job 7 only", rec.code, rec.body)
	}
	rec, body = latest("u_2", entitlement.Team)
	if d, _ := body["data"].(map[string]any); rec.code != 200 || d["id"] != 9.0 {
		t.Errorf("u_2: %d %s, want job 9", rec.code, rec.body)
	}
	if got := strings.Join(f.latestOwner, ","); got != "u_1,u_2" {
		t.Errorf("owners looked up = %s", got)
	}
	if rec.cache != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", rec.cache)
	}

	// No job yet: 200 with data null, not 404.
	rec, body = latest("u_3", entitlement.Max)
	if v, present := body["data"]; rec.code != 200 || !present || v != nil {
		t.Errorf("no job: %d %s, want 200 with data null", rec.code, rec.body)
	}

	// Never cached: two identical GETs are two store calls.
	before := f.latestCalls
	latest("u_1", entitlement.Max)
	latest("u_1", entitlement.Max)
	if n := f.latestCalls - before; n != 2 {
		t.Errorf("two GETs made %d store calls, want 2", n)
	}

	// A job that changes between polls is seen at once.
	j3 := fxJSON[domain.Job](`{"id":7,"kind":"custom_backtest","status":"failed"}`)
	f.jobs["u_1"] = &j3
	if _, body := latest("u_1", entitlement.Max); data(t, body)["status"] != "failed" {
		t.Errorf("a stale job was served: %v", body)
	}

	// Store error: 503, no leak.
	f.latestErr = errors.New("db down")
	rec, _ = latest("u_1", entitlement.Max)
	if rec.code != 503 || strings.Contains(rec.body, "db down") {
		t.Errorf("store error: %d %s", rec.code, rec.body)
	}
}

func TestJobRoutes501WithoutStore(t *testing.T) {
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	h, s := fxSetup(t, mem)
	if rec, _ := fxReq(t, h, s, http.MethodPost, jobPath, "u_1", entitlement.Max, `{}`); rec.Code != http.StatusNotImplemented {
		t.Errorf("POST: %d, want 501", rec.Code)
	}
	if rec, _ := fxReq(t, h, s, http.MethodGet, jobPath+"/latest", "u_1", entitlement.Max, ""); rec.Code != http.StatusNotImplemented {
		t.Errorf("GET latest: %d, want 501", rec.Code)
	}
}

type httpRec struct {
	code  int
	cache string
	body  string
}

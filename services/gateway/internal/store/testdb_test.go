package store

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// tempDB creates a throw-away database hm_test_e_<rand> from db/migrations
// (goose Up part only), runs seed as the admin, and returns a URL for the store
// to connect with: the hm_gateway role when GATEWAY_DATABASE_URL is set (so the
// grants are exercised), the admin otherwise. The database is dropped on cleanup.
// Never touches the shared dev database's data (docs/13 §4.2).
func tempDB(t *testing.T, seed string) string {
	t.Helper()
	admin := os.Getenv("HM_TEST_ADMIN_URL")
	if admin == "" {
		admin = os.Getenv("DATABASE_URL")
	}
	if admin == "" {
		t.Skip("HM_TEST_ADMIN_URL / DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	b := make([]byte, 4)
	_, _ = rand.Read(b)
	name := "hm_test_e_" + hex.EncodeToString(b)
	withDB := func(raw, db string) string {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		u.Path = "/" + db
		return u.String()
	}

	root, err := pgx.Connect(ctx, withDB(admin, "postgres"))
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close(ctx)
	// Roles are cluster-wide: serialise migrations with the web test helper's lock.
	if _, err := root.Exec(ctx, `SELECT pg_advisory_lock(8675309)`); err != nil {
		t.Fatal(err)
	}
	defer root.Exec(context.Background(), `SELECT pg_advisory_unlock(8675309)`)
	if _, err := root.Exec(ctx, `CREATE DATABASE "`+name+`"`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		c, err := pgx.Connect(ctx, withDB(admin, "postgres"))
		if err != nil {
			t.Log("drop temp db:", err)
			return
		}
		defer c.Close(ctx)
		if _, err := c.Exec(ctx, `DROP DATABASE IF EXISTS "`+name+`" WITH (FORCE)`); err != nil {
			t.Log("drop temp db:", err)
		}
	})

	db, err := pgx.Connect(ctx, withDB(admin, name))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close(ctx)
	files, _ := filepath.Glob("../../../../db/migrations/*.sql")
	sort.Strings(files)
	if len(files) == 0 {
		t.Fatal("no migrations found")
	}
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		up, _, _ := strings.Cut(string(raw), "-- +goose Down")
		if _, err := db.Exec(ctx, up); err != nil {
			t.Fatalf("%s: %v", filepath.Base(f), err)
		}
	}
	if _, err := db.Exec(ctx, seed); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if gw := os.Getenv("GATEWAY_DATABASE_URL"); gw != "" {
		return withDB(gw, name)
	}
	return withDB(admin, name)
}

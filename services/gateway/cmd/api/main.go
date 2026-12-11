// Command api is the internal Data Gateway HTTP server (BFF routes and the WS hub).
// It is reachable only from apps/web on the private network.
//
//	HM_INTERNAL_SECRET=… HM_AUTH_JWKS_URL=… HM_AUTH_ISSUER=… go run ./cmd/api
//	go run ./cmd/api -mint pro:   # print an anonymous dev token for curl (a user needs a Better Auth token too)
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/bff"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/infra"
	"github.com/horsemoon/gateway/internal/realtime"
	"github.com/horsemoon/gateway/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil)).With("svc", "gateway-api")
	if err := run(log); err != nil {
		log.Error("exit", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	mint := flag.String("mint", "", "print an internal token for tier:user and exit (dev only)")
	flag.Parse()

	signer, err := auth.NewSigner([]byte(os.Getenv("HM_INTERNAL_SECRET")))
	if err != nil {
		return fmt.Errorf("HM_INTERNAL_SECRET: %w", err)
	}
	if *mint != "" {
		return mintToken(signer, *mint)
	}
	wsSigner, err := auth.NewSigner([]byte(os.Getenv("HM_WS_SECRET")))
	if err != nil {
		return fmt.Errorf("HM_WS_SECRET: %w", err)
	}

	jwksURL, issuer := os.Getenv("HM_AUTH_JWKS_URL"), os.Getenv("HM_AUTH_ISSUER")
	if jwksURL == "" || issuer == "" {
		return errors.New("HM_AUTH_JWKS_URL and HM_AUTH_ISSUER are required (dev: http://localhost:3000/api/auth/jwks and http://localhost:3000)")
	}
	users := auth.NewUserVerifier(auth.NewJWKS(jwksURL, nil).WithLogger(log), issuer)

	st, err := openStore(context.Background(), log)
	if err != nil {
		return err
	}
	if c, ok := st.(interface{ Close() }); ok {
		defer c.Close()
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	h := bff.New(st, log)
	h.StartJanitors(ctx)
	var pool *pgxpool.Pool
	if pg, ok := st.(*store.Postgres); ok {
		pool = pg.Pool()
	}
	h.SetInfra(func(ctx context.Context) any { return infra.Collect(ctx, pool) })
	if hub, board, closeRT := realtimeHandlers(ctx, st, wsSigner, log); hub != nil {
		defer closeRT()
		h.WithRealtime(hub, board)
	}
	handler := h.Routes(auth.Middleware(signer, users, log))

	addr := envOr("HM_GATEWAY_ADDR", "127.0.0.1:8081")
	srv := &http.Server{
		Addr:              addr,
		Handler:           recoverer(log, accessLog(log, handler)),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errc := make(chan error, 1)
	go func() {
		log.Info("listening", "addr", addr)
		errc <- srv.ListenAndServe()
	}()

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	log.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return err
	}
	if err := <-errc; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// realtimeHandlers builds the WS hub and the price board (workstream C) when
// REDIS_URL is set and the store is Postgres; otherwise /ws and /board answer 503.
func realtimeHandlers(ctx context.Context, st store.Store, signer *auth.Signer, log *slog.Logger) (http.Handler, http.Handler, func()) {
	url := os.Getenv("REDIS_URL")
	pg, ok := st.(*store.Postgres)
	if url == "" || !ok {
		log.Warn("realtime disabled: needs REDIS_URL and DATABASE_URL")
		return nil, nil, nil
	}
	broker, err := realtime.NewRedisBroker(url)
	if err != nil {
		log.Error("realtime disabled", "err", err)
		return nil, nil, nil
	}
	hub := realtime.NewHub(signer, broker, log)
	if as, ok := st.(store.AnalysisStore); ok {
		// Load the allow-list before /ws is mounted: the hub fails closed, so an
		// unloaded list would silently drop every subscription.
		if !loadListed(ctx, as, hub, log) {
			log.Error("realtime disabled: cannot load mkt.symbols")
			_ = broker.Close()
			return nil, nil, nil
		}
		go watchListed(ctx, as, hub, log)
	}
	go func() { _ = hub.Run(ctx) }()
	board := &realtime.BoardHandler{Store: &realtime.PgBoardStore{DB: pg.Pool()}, Log: log}
	return hub, board, func() { _ = broker.Close() }
}

// loadListed refreshes the hub's mkt.symbols allow-list; false leaves the
// previous list (or the fail-closed state) in place.
func loadListed(ctx context.Context, as store.AnalysisStore, hub *realtime.Hub, log *slog.Logger) bool {
	qctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	syms, err := as.Symbols(qctx)
	cancel()
	if err != nil {
		log.Warn("listed symbols", "err", err)
		return false
	}
	if len(syms) == 0 {
		log.Warn("listed symbols: empty mkt.symbols")
		return false
	}
	m := make(map[string]bool, len(syms))
	for _, s := range syms {
		m[s.Symbol] = true
	}
	hub.SetListedSymbols(m)
	return true
}

// watchListed keeps the hub's allow-list fresh so a client cannot add a fake
// symbol to the Redis demand set and take a stream slot from a real viewer.
func watchListed(ctx context.Context, as store.AnalysisStore, hub *realtime.Hub, log *slog.Logger) {
	t := time.NewTicker(5 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			loadListed(ctx, as, hub, log)
		}
	}
}

func openStore(ctx context.Context, log *slog.Logger) (store.Store, error) {
	if url := os.Getenv("DATABASE_URL"); url != "" {
		pg, err := store.NewPostgres(ctx, url)
		if err != nil {
			return nil, err
		}
		log.Info("store", "kind", "postgres")
		return pg, nil
	}
	mem, err := store.NewMemory()
	if err != nil {
		return nil, err
	}
	log.Warn("DATABASE_URL is empty: using the in-memory store", "kind", "memory")
	return mem, nil
}

func mintToken(s *auth.Signer, spec string) error {
	tierStr, user, _ := strings.Cut(spec, ":")
	tier, err := entitlement.ParseTier(tierStr)
	if err != nil {
		return err
	}
	tok, err := s.Sign(auth.Principal{User: user, Tier: tier}, time.Hour)
	if err != nil {
		return err
	}
	fmt.Println(tok)
	return nil
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController and the WS upgrade (Hijack) reach the real writer.
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func accessLog(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		log.InfoContext(r.Context(), "http", "method", r.Method, "path", r.URL.Path,
			"status", rec.status, "dur_ms", time.Since(start).Milliseconds())
	})
}

func recoverer(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				log.ErrorContext(r.Context(), "panic", "path", r.URL.Path, "panic", fmt.Sprint(v))
				http.Error(w, `{"error":{"code":"internal","message":"internal error"}}`, http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

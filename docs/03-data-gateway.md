# 03 · Data Aggregation Gateway — Thiết kế chi tiết

> Mục tiêu: **phần lõi của VietLens không bao giờ biết dữ liệu đến từ DNSE, SSI, VCI hay KBS.** Khi một nguồn free đổi API, chặn IP hoặc sập, chỉ một adapter bị ảnh hưởng và người dùng chỉ thấy nhãn "dữ liệu trễ".

```
 Request (BFF)                                                     Provider
     │                                                                 ▲
     ▼                                                                 │
┌─────────┐  miss  ┌─────────┐  miss  ┌───────────┐  miss  ┌──────────────────────────────────┐
│ L2 otter├───────►│ L3 Redis├───────►│ L4 Postgres├──────►│ Aggregator (fallback chain)       │
│ in-proc │◄───────┤ shared  │◄───────┤ (truth)    │◄──────┤  ┌──────────┐ ┌──────────┐        │
└─────────┘  fill  └─────────┘  fill  └───────────┘  fill  │  │Breaker+RL│ │Breaker+RL│  ...   │
   ▲ singleflight dedupe ở MỖI tầng                         │  │ Adapter A│ │ Adapter B│        │
   │                                                        │  └────┬─────┘ └────┬─────┘        │
   └── SWR: trả stale ngay, refresh nền                     │   ACL: raw → canonical → validate │
                                                            └──────────────────────────────────┘
```

---

## 1. Anti-Corruption Layer (ACL) + Adapter Pattern

### 1.1 Canonical Domain Model (định nghĩa 1 lần trong `packages/contracts`)

Quy ước canonical, mọi adapter **bắt buộc** chuẩn hóa về đây:

| Khía cạnh | Quy ước canonical | Ví dụ khác biệt giữa các nguồn |
|---|---|---|
| Giá | `decimal` theo **VND** (đồng), không phải nghìn đồng | Nguồn A trả `34.85`, nguồn B trả `34850` |
| Khối lượng | cổ phiếu (share), số nguyên | Có nguồn trả theo lô 100 |
| Thời gian | `time.Time` UTC; ngày giao dịch `date` theo Asia/Ho_Chi_Minh | epoch giây/ms; `{Seconds,Nanos}` (DNSE); `YYYY/MM/DD HH:mm:ss` (SSI V3); `dd/mm/yyyy` (SSI V2); `DD-MM-YYYY` (KBS) |
| Kiểu số | `decimal` / `int64` | SSI trả **mọi số dạng string** (`"28600"`); DNSE trả float theo nghìn đồng (`24.35`) |
| Bên chủ động | enum `BUY` / `SELL` / `UNKNOWN` | SSI V2 `BU`/`SD`; SSI V3 `B`/`S`; DNSE trường `side` |
| Mã | `UPPER`, không có hậu tố | `ssi`, `SSI.VN`, `HOSE:SSI` |
| Sàn | enum `HOSE`, `HNX`, `UPCOM` | `HSX`, `10`, `02` |
| Ngành | ICB code nội bộ | Mỗi nguồn dùng phân ngành riêng → bảng mapping |
| Giá điều chỉnh | Lưu **giá gốc + `adj_factor`**; tự tính giá điều chỉnh | Nguồn tự điều chỉnh, có nguồn không |
| BCTC | dạng dài `(item_code, value)` theo bộ mã nội bộ | Tên chỉ tiêu khác nhau, khác biệt ngân hàng/CTCK/bảo hiểm |

```go
// internal/domain/quote.go  (sinh từ contracts/canonical/quote.schema.json)
type Exchange string // "HOSE" | "HNX" | "UPCOM"

type Quote struct {
    Symbol     string
    Exchange   Exchange
    TS         time.Time        // UTC
    Last       decimal.Decimal  // VND
    Ref, Ceil, Floor decimal.Decimal
    Volume     int64            // shares, cumulative in session
    Bids, Asks []Level       // HOSE 3 mức, HNX/UPCOM 10 mức (DNSE/SSI)
    ForeignBuy, ForeignSell int64
    Meta       SourceMeta       // ⭐ luôn đi kèm
}

type SourceMeta struct {
    Provider  string    // "dnse" | "ssi" | "vci" | "kbs" | "vendor" | "cache" | "db"
    FetchedAt time.Time
    AsOf      time.Time // thời điểm dữ liệu có hiệu lực
    Stale     bool
    Degraded  bool      // đang dùng fallback
}
```

### 1.2 Port (interface) theo **năng lực**, không theo nhà cung cấp

> Đầy đủ các năng lực và nguồn nào cài năng lực nào: §1.5. Port còn thiếu: §1.6. Phía Python: §1.7.

```go
// internal/provider/ports.go
type QuoteProvider interface {
    Name() string
    Quotes(ctx context.Context, symbols []string) ([]domain.Quote, error)
}
type BarsProvider interface {
    Name() string
    DailyBars(ctx context.Context, symbol string, from, to time.Time) ([]domain.Bar, error)
}
type StreamProvider interface {
    Name() string
    Subscribe(ctx context.Context, symbols []string, out chan<- domain.Tick) error
}
type FinancialsProvider interface { /* ... */ }

// Capability registry: mỗi adapter chỉ khai báo những gì nó làm được
type Registry struct {
    Quotes  []QuoteProvider  // thứ tự = độ ưu tiên (có thể đổi động theo health)
    Bars    []BarsProvider
    Streams []StreamProvider
}
```

### 1.3 Adapter = Client (I/O) + Translator (ACL) + Validator

Tách 3 phần để **test translator bằng fixture offline**:

```go
// internal/provider/vci/adapter.go
type Adapter struct {
    http   *resty.Client      // base URL, headers, timeout riêng cho nguồn
    raw    RawSink            // ghi payload gốc vào MinIO (sampling trong phiên, 100% cho batch)
}

func (a *Adapter) Quotes(ctx context.Context, syms []string) ([]domain.Quote, error) {
    body, err := a.fetchQuotes(ctx, syms)          // 1) I/O thuần
    if err != nil { return nil, classify(err) }    //    phân loại lỗi: Retryable / RateLimited / Schema / Auth
    a.raw.Put(ctx, "vci/quotes", body)
    var dto []vciQuoteDTO                          // 2) DTO riêng của nguồn, KHÔNG lộ ra ngoài package
    if err := json.Unmarshal(body, &dto); err != nil {
        return nil, &SchemaError{Provider: "vci", Err: err} // schema drift → mở breaker nhanh
    }
    out := make([]domain.Quote, 0, len(dto))
    for _, d := range dto {
        q, err := translateQuote(d)                // 3) ACL: dịch đơn vị/enum/timezone
        if err != nil { metrics.TranslateErr("vci", err); continue }
        if err := validate.Quote(q); err != nil {  // 4) Invariant: ceil ≥ last ≥ floor, v ≥ 0, ts hợp lệ
            metrics.InvalidRow("vci", err); continue
        }
        out = append(out, q)
    }
    return out, nil
}

func translateQuote(d vciQuoteDTO) (domain.Quote, error) {
    px := func(v float64) decimal.Decimal { return decimal.NewFromFloat(v).Mul(thousand) } // nghìn đồng → đồng
    return domain.Quote{
        Symbol: strings.ToUpper(strings.TrimSpace(d.Sym)),
        Exchange: exchangeMap[d.Board],            // "HSX"→HOSE …; không có → lỗi
        TS: time.UnixMilli(d.Time).UTC(),
        Last: px(d.MatchPrice), Ref: px(d.RefPrice), Ceil: px(d.Ceiling), Floor: px(d.Floor),
        Volume: d.TotalVol,
        Meta: domain.SourceMeta{Provider: "vci", FetchedAt: time.Now()},
    }, nil
}
```

### 1.4 Quy tắc ACL

1. **DTO của nguồn không được rời package adapter.** Lint rule (go-arch-lint/depguard): `internal/bff`, `internal/aggregator` không import `internal/provider/*/dto`.
2. **Phân loại lỗi** chung: `ErrRetryable`, `ErrRateLimited{RetryAfter}`, `ErrSchema`, `ErrAuth`, `ErrBlocked`, `ErrQuotaExceeded`, `ErrNotFound`. Breaker & retry chỉ đọc loại lỗi, không đọc chi tiết.
3. **Contract test bằng golden fixture:** `testdata/vci/quotes_2026-11-05.json` → kết quả canonical mong đợi. Thêm **canary job** chạy mỗi 10 phút gọi thật 1 mã (VNM) và so schema. Khi phát hiện field lạ hoặc thiếu field, cảnh báo Slack/Telegram trước khi người dùng thấy.
4. **Đối soát chéo (reconciliation)** đêm: so `close` của 2 nguồn cho toàn bộ mã. Chênh > 0,5% thì ghi `data_quality_issues` và giữ giá trị của nguồn ưu tiên.
5. **Raw zone:** lưu payload gốc `s3://raw/{provider}/{dataset}/{yyyy}/{mm}/{dd}/…json.zst`. Sửa translator xong thì *replay* lại.
6. Python ingest dùng **cùng contract** (Pydantic sinh từ JSON Schema) và cùng quy tắc. Fixture test để chung ở `packages/contracts/fixtures/` cho cả Go lẫn Python.


### 1.5 Ma trận năng lực × nguồn và nơi chạy

> Thêm 07/11/2026. Trạng thái: **đề xuất**, theo dõi ở `12-architecture-exploration.md` Q14. Thứ tự nguồn là thứ tự ưu tiên mặc định; aggregator xếp lại theo health score (§4.3).

**Nguyên tắc chia Go/Python:** Go chỉ giữ adapter cho **realtime và quote theo yêu cầu** (cần độ trễ thấp, nằm trên đường request). Mọi việc **theo lô** (lịch sử, BCTC, tin, vĩ mô) là adapter Python. Nhờ vậy chỉ năng lực `Quotes` có adapter viết ở cả hai ngôn ngữ, không phải toàn bộ API của một nguồn.

| Năng lực (port) | Canonical | Chạy ở | DNSE | SSI V3 | VCI | KBS | Khác | Kiểu kết hợp |
|---|---|---|---|---|---|---|---|---|
| `StreamProvider` (tick, top price) | `Tick`, `Quote` | Go `ingest-rt` | **1** | 2 | — | — | — | Fallback |
| `QuoteProvider` (theo yêu cầu) | `Quote` | Go `api` | **1** (snapshot Redis, REST trades/latest) | 2 | 3 | 4 | DB close gần nhất | Fallback |
| `BarsProvider` 1D lịch sử | `OhlcvBar` | Python | — | **1** | 3 | 2 | — | Primary + đối soát đêm |
| `IntradayBarsProvider` 1m | `OhlcvBar` | Go `ingest-rt` tự gộp | **1** (gộp từ tick) | 2 (OHLC REST bù lỗ hổng) | — | — | — | Fallback |
| `SecurityListProvider` (mã, sàn, VN30, trạng thái) | `Symbol` | Python | 2 (secdef) | **1** | 3 | — | — | Primary + đối soát |
| `CorporateActionsProvider` | `CorporateAction` | Python | 2 | — | 3 | **1** | — | Primary + đối soát |
| `FinancialsProvider` (BCTC, chỉ số) | `FinancialItem` (dạng dài) | Python | — | — | 2 | **1** | — | Fallback |
| `CompanyProvider` (hồ sơ, cổ đông) | `Company`, `Holder` | Python | — | — | **1** | 2 | — | Fallback |
| `FlowsProvider` (khối ngoại, tự doanh) | `FlowDay` | Python | 3 | 2 | **1** | — | — | Fallback; chạy lại 18:00 |
| `NewsProvider` | `NewsItem` | Python | — | — | — | — | CafeF, Vietstock, CBTT | **Gộp** (union + dedupe URL/simhash), không fallback |
| `MacroProvider` | `MacroPoint` | Python | — | — | — | — | SBV, GSO | Mỗi chuỗi một nguồn |

Ghi chú:
- "Fallback" = dùng nguồn đầu tiên trả lời được. "Primary + đối soát" = luôn ghi từ nguồn 1, đêm so với nguồn khác và ghi `data_quality_issues` khi lệch (§1.4 mục 4). "Gộp" = lấy từ mọi nguồn rồi khử trùng.
- Thứ tự trên chỉ là mặc định cho dev nội bộ. Khi có data vendor trả phí, vendor thành nguồn 1 cho mọi năng lực nó có (`05-roadmap.md` Phase 5) và chỉ cần thêm một adapter.
- Chưa nguồn nào được kiểm thử thực tế (`08-api-providers.md` §5). Spike có thể đổi thứ tự hoặc loại nguồn.

### 1.6 Port còn thiếu và khai báo nguồn

Hiện `internal/provider/provider.go` mới có `QuoteProvider`, `BarsProvider`, `StreamProvider`. Cần thêm phía Go: `IntradayBarsProvider` (bù nến 1m). Các port batch còn lại khai báo ở Python (§1.7) vì Go không dùng.

Canonical còn thiếu trong `packages/contracts/canonical/`: `corporate-action`, `financial-item`, `company`, `holder`, `flow-day`, `macro-point`. Phải thêm trước khi viết adapter tương ứng, để Go, Python và web dùng chung.

Khai báo nguồn bằng cấu hình, không hard-code thứ tự trong code:

```yaml
# packages/contracts/providers.yaml  (đề xuất)
providers:
  dnse: { enabled: true,  egress: fixed-ip, rate: { from: auth_success.rate_limit },  secrets: [DNSE_API_KEY, DNSE_API_SECRET] }
  ssi:  { enabled: true,  egress: fixed-ip, rate: { from_header: X-RATELIMIT-* }, secrets: [SSI_API_KEY, SSI_API_SECRET] }   # V3
  vci:  { enabled: true,  egress: fixed-ip, rate: { rps: 1 } }
  kbs:  { enabled: true,  egress: fixed-ip, rate: { rps: 1 } }
capabilities:
  quotes:        [dnse, ssi, vci, kbs]
  bars_daily:    [ssi, kbs, vci]
  financials:    [kbs, vci]
  flows:         [vci, ssi, dnse]
  news:          { mode: union, sources: [cafef, vietstock, cbtt] }
```

Admin (F-99) ghi đè tạm thời (ép nguồn, tắt nguồn) qua NATS KV; file cấu hình là mặc định khi khởi động.

### 1.7 Adapter phía Python

Cùng mô hình với Go (§1.3): client → DTO → translator → validator, cùng phân loại lỗi, cùng golden fixture.

```
services/py/ingest/src/horsemoon_ingest/
├── providers/
│   ├── base.py          # Protocol theo năng lực + lỗi chung (RetryableError, RateLimitedError, SchemaError…)
│   ├── registry.py      # đọc providers.yaml → danh sách adapter theo năng lực
│   ├── chain.py         # fallback / primary+reconcile / union; breaker + aiolimiter + tenacity theo nguồn
│   ├── ssi/   { client.py, dto.py, translate.py }
│   ├── kbs/   { client.py, dto.py, translate.py }
│   ├── vci/   { client.py, dto.py, translate.py }
│   ├── news/  { cafef.py, vietstock.py, cbtt.py }
│   └── macro/ { sbv.py, gso.py }
├── jobs/                # chỉ gọi port, không biết tên nguồn
└── raw.py               # ghi payload gốc vào MinIO trước khi dịch
```

```python
# providers/base.py
class BarsProvider(Protocol):
    name: str
    async def daily_bars(self, symbol: str, start: date, end: date) -> list[OhlcvBar]: ...

class FinancialsProvider(Protocol):
    name: str
    async def financials(self, symbol: str, period: str) -> list[FinancialItem]: ...

# jobs/eod.py: job chỉ thấy port
@job("eod_bars", EOD, sources=("ssi", "kbs", "vci"))
async def eod_bars(ctx: JobContext) -> JobResult:
    chain = providers.chain("bars_daily")          # [ssi, kbs, vci] từ providers.yaml
    for batch in chunked(symbols, 100):
        bars = await chain.daily_bars(batch, ctx.window)   # raw → MinIO, dịch, validate bên trong adapter
        await store.upsert_ohlcv_daily(bars)                 # canonical OhlcvBar
```

Quy tắc riêng cho Python:
- `dto.py` không được import ngoài package nguồn đó (ruff `flake8-tidy-imports` banned-api, tương đương depguard bên Go).
- Model canonical lấy từ `horsemoon_common` (sẽ sinh từ JSON Schema, `12` Q10); adapter không tự định nghĩa model đầu ra.
- Không dùng vnstock (`08` §3). HTTP bằng `httpx`, giới hạn tốc độ bằng `aiolimiter`, retry bằng `tenacity` chỉ cho lỗi `Retryable`/`RateLimited`.
- Mỗi job ghi `ingestion_runs` (nguồn đã dùng, số dòng, lỗi) để admin thấy nguồn nào đang gánh.

### 1.8 Mapping và fixture dùng chung

Dữ liệu tham chiếu mà cả Go và Python cần để dịch, đặt một chỗ:

| Đường dẫn (đề xuất) | Nội dung |
|---|---|
| `packages/contracts/mappings/exchanges.yaml` | `HSX`/`10`/`HOSE` → `HOSE`, tương tự HNX, UPCOM |
| `packages/contracts/mappings/sectors/{provider}.yaml` | Phân ngành của từng nguồn → ICB nội bộ |
| `packages/contracts/mappings/financial-items/{provider}.yaml` | Tên/mã chỉ tiêu BCTC của nguồn → `item_code` nội bộ, tách ngân hàng / CTCK / bảo hiểm / doanh nghiệp thường |
| `packages/contracts/fixtures/{provider}/{dataset}/*.json` + `*.expected.json` | Payload thật (đã ẩn thông tin nhạy cảm) và kết quả canonical mong đợi; test của Go và Python cùng đọc |

`contracts:check` mở rộng để kiểm: mọi giá trị đích trong mapping tồn tại trong enum/bộ mã nội bộ; mọi `*.expected.json` hợp lệ theo schema canonical.

### 1.9 Thêm một nguồn mới: checklist

1. Spike 1–2 ngày theo `08` §5: còn sống, rate limit, điều khoản, IP.
2. Lưu vài payload thật vào `fixtures/{provider}/`, viết `*.expected.json`.
3. Viết DTO + translator + validator cho từng năng lực nguồn đó có; test bằng fixture, offline.
4. Bổ sung mapping (sàn, ngành, chỉ tiêu BCTC) nếu nguồn dùng mã riêng.
5. Khai báo trong `providers.yaml`, đặt ở cuối danh sách năng lực (nguồn mới chưa được tin).
6. Bật canary 10 phút và đối soát đêm; theo dõi 1–2 tuần trước khi nâng thứ tự.

---

## 2. Xử lý bất đồng bộ (Concurrency)

### 2.1 Mô hình trong Go

| Kỹ thuật | Dùng ở đâu | Thư viện |
|---|---|---|
| **Fan-out / fan-in có deadline** | BFF gọi 5–8 nguồn dữ liệu cho một màn hình | `errgroup.WithContext` + `context.WithTimeout` |
| **Bounded concurrency (bulkhead)** | Mỗi provider có semaphore riêng, nên nguồn chậm không chiếm hết goroutine | `semaphore.Weighted` / `errgroup.SetLimit` |
| **Rate limit theo nguồn** | Token bucket, đọc `Retry-After` để tự hạ tốc | `x/time/rate` (+ Redis GCRA khi chạy nhiều instance) |
| **Request coalescing** | 1.000 user cùng mở HPG thì chỉ có 1 call ra ngoài | `singleflight.Group` |
| **Batching (micro-batch)** | Gom các yêu cầu quote lẻ trong 20ms thành 1 call batch | Hàm batcher tự viết (channel + ticker) |
| **Hedged request** | Primary chưa trả lời sau p95 thì gọi thêm secondary, lấy kết quả về trước | Tự viết, chỉ áp dụng cho request idempotent |
| **Pipeline streaming** | Tick → normalize → coalesce → publish | Goroutine + channel có buffer, drop-oldest khi đầy |

```go
// internal/bff/stock_desk.go — 1 màn hình = 1 request, fan-out song song, partial-failure tolerant
func (h *Handler) StockDesk(ctx context.Context, sym string, ent Entitlements) (*DeskView, error) {
    ctx, cancel := context.WithTimeout(ctx, 800*time.Millisecond) // budget tổng
    defer cancel()

    var (
        v  DeskView
        g, gctx = errgroup.WithContext(ctx)
    )
    // Phần BẮT BUỘC: lỗi thì fail cả request
    g.Go(func() (err error) { v.Quote, err = h.agg.Quote(gctx, sym); return })
    g.Go(func() (err error) { v.Scores, err = h.store.LatestScores(gctx, sym); return })

    // Phần TÙY CHỌN: lỗi thì để trống + đánh dấu, không fail
    optional := func(name string, fn func(context.Context) error) {
        g.Go(func() error {
            c, cancel := context.WithTimeout(gctx, 400*time.Millisecond)
            defer cancel()
            if err := fn(c); err != nil { v.Missing = append(v.Missing, name); log.Warn(...) }
            return nil
        })
    }
    optional("bars",       func(c context.Context) (e error) { v.Bars, e = h.agg.Bars(c, sym, ent.ChartYears); return })
    optional("financials", func(c context.Context) (e error) { v.Fin, e = h.store.Financials(c, sym, ent.FinQuarters); return })
    optional("news",       func(c context.Context) (e error) { v.News, e = h.store.NewsFor(c, sym, 10); return })
    optional("flows",      func(c context.Context) (e error) { v.Flows, e = h.store.Flows(c, sym, 20); return })

    if err := g.Wait(); err != nil { return nil, err }
    return shape(v, ent), nil // cắt theo gói (xem §5)
}
```

```go
// Hedged request: gọi thêm nguồn phụ nếu nguồn chính chậm hơn ngưỡng
func Hedge[T any](ctx context.Context, delay time.Duration, primary, secondary func(context.Context) (T, error)) (T, error) {
    ctx, cancel := context.WithCancel(ctx); defer cancel()
    type r struct{ v T; err error }
    ch := make(chan r, 2)
    go func() { v, e := primary(ctx); ch <- r{v, e} }()
    timer := time.NewTimer(delay); defer timer.Stop()
    pending := 1
    for {
        select {
        case <-timer.C:
            go func() { v, e := secondary(ctx); ch <- r{v, e} }(); pending++
        case res := <-ch:
            if res.err == nil || pending == 1 { return res.v, res.err }
            pending--
        case <-ctx.Done():
            var zero T; return zero, ctx.Err()
        }
    }
}
```

### 2.2 Luồng realtime (ingest-rt)

```
DNSE V2 WS ─► reader goroutine ─► chan raw (buf 10k) ─► N normalizer workers (ACL)
                                                             │
                              ┌──────────────────────────────┴───────────────┐
                              ▼                                              ▼
                 per-symbol coalescer (latest-wins, 250ms)        1m bar aggregator (map[sym]*Bar)
                              │                                              │ flush mỗi phút
                    NATS ticks.{sym} + Redis HSET                    Timescale ohlcv_1m (COPY)
```
- **Kết nối DNSE V2** (`wss://ws-openapi.dnse.com.vn/v1/stream?encoding=msgpack`, chi tiết ở `08-api-providers.md` §1.4):
  - **Auth:** sau `welcome`, gửi `auth` trong vòng 30 giây. Chữ ký là `hex(HMAC_SHA256(secret, "{key}:{ts}:{nonce}"))`, nonce không được lặp lại trong 10 phút.
  - **Pool kết nối:** tối đa 10 kết nối mỗi user. Mỗi kết nối 100–200 stream; đọc con số thật từ `auth_success.rate_limit.subscriptions_max`, không hardcode. Chia 1.600 mã × (`tick.G1`, `top_price.G1`) theo con số đó. Nếu không đủ, chỉ subscribe realtime cho watchlist, rổ VN30/VN100 và mã đang có user xem. Phần còn lại polling REST `/price/{sym}/trades/latest`.
  - **Xoay kết nối:** server đóng kết nối sau 8 giờ (close 1008). Mở kết nối mới và subscribe trước khoảng 7h50, rồi mới đóng kết nối cũ (make-before-break) để không mất tick.
  - **Ping/pong:** server ping mỗi 3 phút, phải pong trong 60 giây. Client chủ động ping mỗi 25 giây.
  - **Close 1013** (client đọc chậm): tách bớt stream sang kết nối khác và tăng số normalizer.
- **Kết nối SSI V3** (`wss://stream.ssi.com.vn`): làm nguồn realtime thứ hai. Topic dạng `trade.vn30@tick`, `quote.*`, `trade.index.VNINDEX@1m`. Server ping mỗi 30 giây; reconnect phải subscribe lại.
- **Backpressure:** channel đầy thì đếm metric `dropped_ticks` và bỏ tick cũ (với snapshot giá, tick mới nhất mới quan trọng). Không bao giờ block reader.
- **Reconnect:** exponential backoff + jitter, resubscribe theo lô bằng `subscriptions_max`. Khi mất kết nối > 30s, chuyển sang **polling REST** từ adapter khác (fallback, xem §4).
- **Một leader:** chạy 2 replica `ingest-rt`, bầu leader qua Redis lock / NATS KV để tránh gửi tick trùng. Replica standby vẫn giữ kết nối nóng để failover < 5s.

### 2.3 Python batch (ingest)

```python
# services/py/ingest/jobs/eod_bars.py
sem = asyncio.Semaphore(8)                    # bulkhead
limiter = AsyncLimiter(max_rate=1, time_period=1)  # VCI/KBS: ≤1 req/s (không có SLA, có chặn IP). SSI: đọc X-RATELIMIT-* để chỉnh

async def fetch_one(client, sym):
    async with sem, limiter:
        return await with_retry(lambda: adapter.daily_bars(client, sym, since), retries=3)

async def run(symbols):
    async with httpx.AsyncClient(timeout=10, http2=True) as client:
        for chunk in batched(symbols, 100):   # chia đợt và checkpoint để chạy lại từ chỗ dừng
            results = await asyncio.gather(*(fetch_one(client, s) for s in chunk), return_exceptions=True)
            await upsert_canonical(results)    # COPY + ON CONFLICT
            await checkpoint(chunk)
```
- VietLens hiện không dùng Vnstock runtime; `vnstock-oapi` là phần mềm kết nối có license riêng, không phải provider và không cấp quyền dữ liệu nguồn. Các khẳng định cũ về PyPI quarantine/rủi ro supply-chain chưa được xác minh từ nguồn gốc hiện hành. VCI client tự viết đang dùng trong ingest; KBS mới là phương án khảo sát, chưa thấy adapter runtime. Kiểm tra điều khoản nguồn trước khi lưu hoặc phân phối dữ liệu; “clean-room” không tự cấp quyền.
- **VCI:** gửi `Referer`/`Origin: https://trading.vietcap.com.vn/`. Riêng BCTC cần lấy cookie từ `GET /priceboard` trước. Gặp 403 kèm trang HTML thì phân loại là `ErrBlocked` (xem §4.1).
- **SSI V3:** số liệu trả về dạng string, ngày `YYYY/MM/DD`. Mỗi request `corporateActions` chỉ lấy tối đa 5 ngày, nên phải chia nhỏ khoảng ngày.
- **Incremental:** chỉ lấy từ `max(d)` đã có −3 ngày (để tự sửa dữ liệu muộn). Full refresh chỉ chạy cuối tuần.
- **Rải tải:** chia 1.600 mã thành nhiều cửa sổ (02:00–04:30) và xoay vòng giữa các nguồn để không nguồn nào bị dồn tải.

---

## 3. Multi-tier Caching

### 3.1 Các tầng

| Tầng | Công nghệ | Phạm vi | Dữ liệu | TTL điển hình |
|---|---|---|---|---|
| **L0** Browser | TanStack Query + HTTP `Cache-Control`/`ETag` | 1 user | Mọi response BFF | `staleTime` theo loại |
| **L1** CDN Edge | Cloudflare | Toàn cầu, **chỉ public** | Trang SEO `/ma/*`, EOD JSON public, ảnh/OG | `s-maxage` đến lần ETL kế tiếp + `stale-while-revalidate` |
| **L2** In-process | `otter` (S3-FIFO) mỗi pod Go | 1 pod | Hot keys: quote VN30, scores của mã hot, entitlement | 1–5s (trong phiên), 10 phút (ngoài phiên) |
| **L3** Distributed | Redis | Mọi pod | Quote snapshot, kết quả aggregator, view BFF đã ghép | Theo phiên giao dịch |
| **L4** Source of truth | Postgres/Timescale + materialized views | | Mọi dữ liệu đã chuẩn hóa | Vĩnh viễn |
| **L5** Provider | Nguồn ngoài | | | Chỉ chạm khi L2–L4 đều không có/quá hạn |

### 3.2 TTL theo phiên giao dịch (session-aware)

Thị trường VN: Phiên sáng 09:00–11:30 · Nghỉ 11:30–13:00 · Phiên chiều 13:00–14:30 · ATC 14:30–14:45 · Thỏa thuận đến 15:00. Không giao dịch T7/CN/ngày lễ (bảng `trading_calendar`).

```go
func QuoteTTL(now time.Time, cal Calendar) time.Duration {
    switch cal.Phase(now) {
    case PhaseContinuous, PhaseATO, PhaseATC: return 2 * time.Second
    case PhaseLunch:                          return time.Until(cal.NextOpen(now)) // giá đứng yên
    case PhaseClosed:                         return min(time.Until(cal.NextPreOpen(now)), 12*time.Hour)
    }
    return 5 * time.Second
}
```
| Loại dữ liệu | Trong phiên | Ngoài phiên |
|---|---|---|
| Quote / bảng giá | 1–2s (L2), stream qua WS | Đến 08:45 phiên kế |
| Nến 1m | 60s | Đến phiên kế |
| Nến ngày, indicators, scores | Đến lần analytics kế tiếp (tag invalidate) | Như trên |
| BCTC, cổ đông | 24h | 24h |
| Tin tức list | 30s | 5 phút |
| Entitlement user | 60s + invalidate khi thanh toán | |

### 3.3 Các kỹ thuật bắt buộc

1. **Singleflight ở mỗi tầng miss**, tránh cache stampede khi 9:00 mở phiên.
2. **Stale-While-Revalidate:** mỗi entry có `soft_ttl` và `hard_ttl`. Quá soft thì trả stale (`meta.stale=true`) và refresh nền. Quá hard thì mới chờ đồng bộ.
3. **Stale-If-Error:** nguồn lỗi thì cho phép phục vụ dữ liệu cũ đến `hard_ttl × 10` (có nhãn).
4. **Probabilistic early expiration (XFetch)** cho key hot, tránh nhiều key hết hạn cùng lúc.
5. **Tag-based invalidation:** key có tag (`sym:HPG`, `scores:2026-11-07`). Khi `analytics.published`, BFF xóa theo tag ở Redis và broadcast `cache.evict` (pub/sub) để các pod xóa L2.
6. **Versioned keys:** `v3:desk:HPG:pro`. Đổi schema response thì tăng version, không cần flush.
7. **Cache theo shape của entitlement**, không theo user: key `desk:HPG:{tier}` chỉ có 4 biến thể, hit rate cao. Dữ liệu cá nhân (watchlist) không cache chung.
8. **Pre-warm** 08:30 và sau ETL: nạp VN30, top 200 thanh khoản, toàn bộ trang Radar/Sóng ngành.
9. **Nén** giá trị Redis > 1KB bằng zstd. Bars dùng định dạng cột (mảng t/o/h/l/c/v) để gọn.

```go
// internal/cache/tiered.go
func (c *Tiered[T]) Get(ctx context.Context, key string, load Loader[T], pol Policy) (T, Meta, error) {
    if v, m, ok := c.l2.Get(key); ok && !m.HardExpired() {
        if m.SoftExpired() { c.refreshAsync(key, load, pol) }  // SWR
        return v, m, nil
    }
    v, err, _ := c.sf.Do(key, func() (any, error) {             // singleflight
        if v, m, ok := c.l3.Get(ctx, key); ok && !m.HardExpired() {
            c.l2.Set(key, v, m); if m.SoftExpired() { c.refreshAsync(key, load, pol) }
            return entry[T]{v, m}, nil
        }
        val, meta, err := load(ctx)                              // → L4/L5 qua aggregator
        if err != nil {
            if old, m, ok := c.l3.GetAny(ctx, key); ok && m.Age() < pol.StaleIfError {
                m.Stale = true; return entry[T]{old, m}, nil       // stale-if-error
            }
            return nil, err
        }
        c.l3.Set(ctx, key, val, meta, pol); c.l2.Set(key, val, meta)
        return entry[T]{val, meta}, nil
    })
    ...
}
```

**Mục tiêu đo:** hit rate L2+L3 ≥ 95% trong phiên. Mỗi provider < 1 req/s trung bình cho dữ liệu on-demand.

---

## 4. Circuit Breaker & Fallback

### 4.1 Breaker cho mỗi (provider × endpoint)

```go
// internal/resilience/breaker.go
func NewBreaker(name string) *gobreaker.CircuitBreaker[[]byte] {
    return gobreaker.NewCircuitBreaker[[]byte](gobreaker.Settings{
        Name:        name,                 // "vci:quotes"
        MaxRequests: 3,                    // half-open: cho 3 request thăm dò
        Interval:    30 * time.Second,     // cửa sổ đếm
        Timeout:     20 * time.Second,     // open → half-open (tăng dần: 20s, 40s, 80s… tối đa 10 phút)
        ReadyToTrip: func(c gobreaker.Counts) bool {
            return c.Requests >= 20 && float64(c.TotalFailures)/float64(c.Requests) >= 0.5 ||
                   c.ConsecutiveFailures >= 5
        },
        IsSuccessful: func(err error) bool {
            // 404 NotFound là lỗi nghiệp vụ, không làm mở breaker; context.Canceled do client hủy cũng không tính
            return err == nil || errors.Is(err, ErrNotFound) || errors.Is(err, context.Canceled)
        },
        OnStateChange: func(n string, from, to gobreaker.State) {
            metrics.BreakerState(n, to); events.Publish("provider.health", n, to) // → Admin console + cảnh báo
        },
    })
}
```

**Luật mở nhanh (fast-trip) theo loại lỗi:**
| Lỗi | Hành động |
|---|---|
| `ErrSchema` (schema drift) | Mở ngay, Timeout dài (15 phút), cảnh báo dev: nguồn đã đổi API |
| `ErrAuth` (token hết hạn) | Mở, kích hoạt job làm mới token, thử lại |
| `429 / ErrRateLimited` | Mở theo `Retry-After` (hoặc `X-RateLimit-Reset` của DNSE/SSI), đồng thời giảm rate limiter 50% (AIMD) |
| `ErrQuotaExceeded` (DNSE 403 `OA-401`: hết quota ngày) | Mở đến 00:00 ICT, chuyển sang nguồn khác, cảnh báo ops |
| `ErrBlocked` (403 kèm HTML, Cloudflare 1015, captcha, WAF; thường gặp ở VCI/KBS) | Mở dài (30–60 phút), cảnh báo ops kiểm tra egress IP. **Không retry dồn dập** |
| `403` liên tiếp (nghi bị chặn IP) | Mở 30 phút, chuyển egress sang proxy/IP dự phòng (nếu có), cảnh báo |
| Timeout / 5xx | Đếm thông thường |

### 4.2 Chuỗi Fallback (degradation ladder)

```
Quote(symbol):
  1. L2/L3 cache còn soft-TTL                           → trả ngay
  2. Primary provider (stream snapshot của DNSE V2 trong Redis)
  3. Secondary: snapshot SSI V3 stream / DNSE REST `/price/{sym}/trades/latest`  [hedge sau p95 của primary]
  4. Tertiary: VCI/KBS REST (bảng giá polling)
  5. Stale cache trong cửa sổ stale-if-error            → meta.stale = true
  6. DB: quotes_snapshot / close gần nhất              → meta.degraded = true, as_of = …
  7. Lỗi có cấu trúc 503 + Retry-After (UI hiện "Nguồn dữ liệu đang bảo trì")
```

```go
// internal/aggregator/quote.go
func (a *Aggregator) Quotes(ctx context.Context, syms []string) ([]domain.Quote, error) {
    providers := a.health.Rank(a.reg.Quotes) // sắp lại theo điểm sức khỏe (p95, error-rate, breaker state)
    var errs []error
    for _, p := range providers {
        br := a.breakers.For(p.Name(), "quotes")
        if br.State() == gobreaker.StateOpen { continue }
        if err := a.limiter.For(p.Name()).Wait(ctx); err != nil { break }
        qs, err := execute(br, func() ([]domain.Quote, error) { return p.Quotes(ctx, syms) })
        if err == nil { return markSource(qs, p.Name(), p != providers[0]), nil }
        errs = append(errs, fmt.Errorf("%s: %w", p.Name(), err))
    }
    if qs, ok := a.store.LastKnownQuotes(ctx, syms); ok {
        return markDegraded(qs), nil
    }
    return nil, &AllProvidersDown{Errs: errs}
}
```

### 4.3 Health scoring & điều phối động

- Mỗi provider có **health score** = f(error-rate 5 phút, p95 latency, breaker state, tuổi dữ liệu). Aggregator xếp ưu tiên theo điểm này.
- Admin console (F-99) có thể **ép (pin) nguồn** hoặc **tắt nguồn** qua NATS KV, không cần redeploy.
- **Bulkhead:** pool kết nối HTTP, semaphore và goroutine budget tách theo provider. Một nguồn treo không kéo sập nguồn khác.
- **Timeout phân tầng:** client → BFF 1s · BFF → aggregator 800ms · aggregator → mỗi provider 300–500ms. Retry tối đa 1 lần cho lỗi retryable, có jitter, và phải còn budget.

### 4.4 UI khi degrade

Mọi response BFF có `meta`:
```json
{ "data": {...}, "meta": { "as_of": "2026-11-07T03:12:05Z", "stale": true, "degraded": false,
  "sources": ["vci"], "missing": ["news"] } }
```
Frontend hiển thị badge: `● Realtime` / `◐ Trễ 2 phút` / `○ Dữ liệu đóng cửa 06/11`. Khối nào nằm trong `missing` thì hiện skeleton kèm nút "Thử lại", không làm hỏng cả trang.

---

## 5. Backend-For-Frontend (BFF)

> **Triển khai theo UI hiện có:** các endpoint dưới đây là API **nội bộ** của Go (`/internal/v1/*`, không có tiền tố `/bff`). Browser không gọi trực tiếp: TanStack Start server functions (`createServerFn`) xác thực session, xác định tier, rồi gọi Go kèm header đã ký `X-HM-Tier`/`X-HM-User`. Shaping theo tier vẫn làm ở Go (§5.3) để cache theo `{tier}`. Phần `me/*`, billing và webhooks nằm ở TanStack Start (đã có code auth/workspace). Xem `06-upgrade-plan.md` §2–3.

### 5.1 Nguyên tắc

1. **1 màn hình ≈ 1 endpoint** (tối đa 2). Frontend không tự ghép từ 8 API nhỏ.
2. Response **đã được định hình cho UI**: số đã làm tròn, nhãn tiếng Việt, màu/tone (`up`/`down`), dữ liệu chart dạng cột.
3. **Entitlement shaping ở server:** dữ liệu khóa trả `{ "locked": true, "upgrade": "pro" }`, không kèm giá trị thật.
4. **SSR-friendly:** loader của TanStack Start gọi BFF qua mạng nội bộ (kèm cookie session). Browser gọi cùng endpoint qua `/api` (proxy cùng domain, tránh CORS).
5. **Contract-first:** `packages/contracts/bff.openapi.yaml` → sinh TS client. Đổi field nào thì CI báo ngay ở frontend.

### 5.2 Danh sách endpoint (v1)

> **Hiện trạng (07/11/2026):** bảng dưới là thiết kế ban đầu, đường dẫn thực tế là `/internal/v1/*` theo `packages/contracts/bff.openapi.yaml`. Gateway mới chạy `overview` và `stock/{symbol}` (trên snapshot nhúng), còn lại trả 501. Interface phía web (`MarketSource`) có thêm `quotes(symbols)` và `symbolSearch(q)`, còn thiếu `newsArticle`, `macro`, `screen`, `universe`; cần đồng bộ OpenAPI trước khi codegen (`11` §10, `12` Q4, Q10). Các endpoint `me/*` nằm ở TanStack Start; việc tách `alerts`/`notify`/`agents` khỏi workspace blob: `12` Q3.

| Endpoint | Màn hình | Ghép từ | Cache |
|---|---|---|---|
| `GET /bff/v1/overview` | Tổng quan | indices quotes, breadth, flows, sector heatmap, regime, brief | L3 2s trong phiên, theo tier |
| `GET /bff/v1/regime` | Chiến lược chỉ số | market_regime + lịch sử 60 phiên + playbook | đến lần analytics kế tiếp |
| `GET /bff/v1/sectors/waves?level=2&tail=4` | Sóng ngành | sector_waves (tail), score, top mã | như trên |
| `GET /bff/v1/desk?sector=&verdict=&stage=&minEarly=&sort=&cursor=` | Bàn phân tích | scores_daily + quotes | 15s |
| `GET /bff/v1/radar?preset=` | Radar | scores_daily.early_score + quotes realtime + sector phase | Max 60s / Pro 15 phút / Free EOD |
| `GET /bff/v1/stocks/{sym}` | Chi tiết mã | quote, bars, indicators, 6 analysts, plan, fin, flows, news | theo phần |
| `GET /bff/v1/stocks/{sym}/bars?tf=1D&from=` | Chart | ohlcv (điều chỉnh) | ETag |
| `GET /bff/v1/news?symbol=&impact=&cursor=` | Tin tức | news + tags | 30s |
| `GET/PUT /bff/v1/me/workspace` | Watchlist/Danh mục/Nhật ký | (revision-based, giữ cơ chế từ prototype) | không cache |
| `CRUD /bff/v1/me/alerts` | Cảnh báo | alert_rules | không cache |
| `GET /bff/v1/me/entitlements` | Toàn app | subscriptions → entitlements | 60s |
| `POST /bff/v1/billing/checkout` · `POST /webhooks/payos` | Thanh toán | | |
| `WS /bff/v1/stream` | Realtime | rooms: `quotes:{sym}`, `board:{watchlistId}`, `signals:me` | |

### 5.3 Ví dụ shaping theo gói

```go
func shape(v DeskView, ent Entitlements) DeskView {
    if !ent.TradePlanVisible {
        v.Plan = Locked("pro")                         // không gửi số liệu thật
    }
    if !ent.FullAnalystDetail {
        for i := range v.Analysts { v.Analysts[i].Points = nil; v.Analysts[i].Locked = true }
    }
    v.Bars = v.Bars.Since(time.Now().AddDate(-ent.ChartYears, 0, 0))
    if ent.QuoteDelay > 0 { v.Quote = v.Quote.Delayed(ent.QuoteDelay) } // Free: giá trễ 15 phút
    return v
}
```

### 5.4 WebSocket Hub

- Một kết nối mỗi tab. Client gửi `{op:"sub", rooms:[...]}`. Hub kiểm tra entitlement từng room (Free không sub được `quotes:*` realtime).
- Hub subscribe NATS theo nhu cầu: chỉ sub `ticks.HPG` khi có ít nhất một client trong room (reference counting).
- Coalesce tối đa 4 msg/s/room. Payload dạng delta và mảng ngắn (`["HPG",28450,1.25,1203400]`).
- Heartbeat 25s. Client reconnect có backoff, sau khi reconnect thì gọi `GET` snapshot để đồng bộ lại.
- Scale ngang: sticky không bắt buộc vì mỗi pod sub NATS độc lập.

---

## 6. Observability cho Gateway

| Metric | Cảnh báo khi |
|---|---|
| `provider_request_duration_seconds{provider,endpoint}` | p95 > 1s trong 5 phút |
| `provider_breaker_state` | open > 2 phút trong giờ giao dịch |
| `acl_translate_errors_total`, `acl_invalid_rows_total` | > 1% số dòng |
| `cache_hit_ratio{tier}` | < 90% trong phiên |
| `quote_staleness_seconds` (now − as_of) p99 | > 10s trong phiên |
| `ws_connections`, `ws_dropped_messages_total` | |
| `ingest_job_duration`, `ingest_rows`, job fail | ETL đêm chưa xong lúc 06:00 |
| `reconcile_mismatch_total` | > 5 mã/ngày |

Dashboard Grafana "Provider Health" + màn hình F-99 trong Admin (xem prototype tab **Gateway**).

---

## 7. Checklist triển khai Gateway (theo thứ tự)

1. [ ] `packages/contracts`: canonical schema `Symbol, Bar, Quote, Tick, Financial, CorpAction, News` + codegen Go/Py/TS
2. [ ] Adapter đầu tiên (nguồn EOD) + golden fixtures + validator
3. [ ] Tiered cache (L2 otter + L3 Redis) + singleflight + SWR + session-aware TTL + `trading_calendar`
4. [ ] Breaker + rate limiter + error classification + fallback về DB
5. [ ] Adapter thứ hai cho cùng capability → fallback chain thật + reconcile đêm
6. [ ] BFF endpoints `overview`, `stocks/{sym}`, `desk` + entitlement shaping
7. [ ] `ingest-rt` (DNSE V2 WS: HMAC auth, pool ≤ 10 kết nối, xoay 8 giờ make-before-break, ping/pong) → NATS → WS hub
8. [ ] Health scoring + admin pin/disable + dashboards
9. [ ] Canary schema-drift job + chaos test (tắt từng nguồn trong staging, kiểm tra UI degrade đúng)

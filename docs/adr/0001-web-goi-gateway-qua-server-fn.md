# 0001 · Web gọi Gateway qua server function, snapshot chỉ chạy ở server

- Trạng thái: **Chấp nhận** (08/11/2026)
- Ngày: 07/11/2026
- Liên quan: Q1 trong `docs/12-architecture-exploration.md`; `docs/11-web-as-built.md` §4.5, §5; K2, K5, K6, K11; ADR 0003

## Bối cảnh

- `apps/web` đọc dữ liệu thị trường qua interface `MarketSource` (`lib/market/source.ts`), hiện chỉ có `snapshotSource`.
- Route loader gọi `market.*` trực tiếp, không bọc `createServerFn`. Loader của TanStack Router chạy ở server khi SSR và **ở client khi điều hướng**, nên `snapshot.ts` và toàn bộ `src/data/*.json`, kể cả số của kế hoạch giao dịch, nằm trong bundle client. `CommandPalette` cũng gọi `market.symbolSearch` từ client.
- Tier đang là state phía client (công tắc demo). Trang cổ phiếu SSR bản Free rồi gói trả phí tải lại ở client (`useTierPage`).
- Đã chốt: TanStack Start là BFF-Edge public duy nhất, Go Gateway chỉ nội bộ (K2); token nội bộ `X-HM-Token` HS256 (K5); shaping theo tier ở Gateway (K6); web đọc dữ liệu qua TanStack Query (K11).
- Code tài khoản và workspace đã dùng đúng mẫu cần nhân rộng: `createServerFn(...).validator(zod).handler(async () => { const m = await import('./x.server'); ... })`, phần server được import động nên không vào bundle client.

## Phương án

1. **Mọi lời gọi `MarketSource` đi qua server function.** Server fn đọc session, xác định tier, gọi Gateway (hoặc snapshot) ở server.
   - Ưu: một chỗ áp quyền; số bị khóa không bao giờ tới client; dùng lại mẫu đã có; không cần CORS.
   - Nhược: thêm một hop (trình duyệt → web → Gateway) cho mỗi lần tải dữ liệu.
2. **Trình duyệt gọi thẳng Gateway** qua reverse proxy `/api`, token ngắn hạn do web cấp.
   - Ưu: bớt một hop.
   - Nhược: Gateway phải public, phải xử lý session/CORS/rate-limit theo user; trái K2.
3. **Giữ loader isomorphic, chỉ đổi `market` sang `gatewaySource`.**
   - Nhược: client không có secret để ký token và không vào được mạng nội bộ; không khả thi.

## Quyết định

Chọn **phương án 1**. Cụ thể:

**Cấu trúc file**

```
apps/web/src/lib/market/
├── source.ts          # interface MarketSource (giữ nguyên, thêm newsArticle, regime)
├── api.ts             # ⭐ server fn cho từng phương thức; file DUY NHẤT client được import để lấy dữ liệu
├── queries.ts         # queryOptions (TanStack Query) dùng api.ts làm queryFn
├── market.server.ts   # chọn source theo HM_MARKET_SOURCE; chỉ import động từ api.ts
├── snapshot.ts        # snapshotSource (chỉ chạy ở server)
├── gateway.ts         # gatewaySource: fetch /internal/v1/* (chỉ chạy ở server)
└── types.ts           # sẽ thay bằng type sinh từ contracts (ADR 0003)
apps/web/src/server/tier.server.ts   # currentTier(), mintGatewayToken()
```

**Server function** (theo mẫu `account.ts`):

```ts
// lib/market/api.ts
export const getStock = createServerFn({ method: 'GET' })
  .validator(z.object({ symbol: z.string().regex(/^[A-Z0-9]{3,10}$/) }))
  .handler(async ({ data }) => {
    const { market, ctx } = await import('./market.server')
    return market().stock(data.symbol, await ctx())   // ctx = { tier, user }
  })
```

```ts
// lib/market/queries.ts
export const stockQuery = (symbol: string) =>
  queryOptions({ queryKey: ['stock', symbol], queryFn: () => getStock({ data: { symbol } }), staleTime: … })

// routes/dashboard.co-phieu.$symbol.tsx
loader: ({ context: { queryClient }, params }) => queryClient.ensureQueryData(stockQuery(params.symbol.toUpperCase()))
```

**Chọn nguồn:** `HM_MARKET_SOURCE=snapshot` (mặc định ở dev và test) hoặc `gateway`. Đọc **ở server** trong `market.server.ts`. `HM_GATEWAY_URL` (mặc định `http://localhost:8081`), `HM_INTERNAL_SECRET` dùng chung với Gateway.

**Gọi Gateway** (`gateway.ts`):
- Mỗi request ký một `X-HM-Token` mới: `iss=hm-web`, `aud=hm-gateway`, `sub` = id user hoặc rỗng, `tier`, `iat`, `exp = iat + 60s`.
- Timeout 900 ms (`AbortSignal.timeout`) để còn ngân sách trong 1 giây client → BFF (`03` §4.3). Không retry ở web; Gateway tự lo fallback.
- Gateway trả `{data, meta}`. Lỗi mạng, 503 hoặc timeout: với endpoint của một khối thì trả `null` + `meta.missing`; với endpoint của cả trang thì ném lỗi để `errorComponent` hiện "Thử lại". 404 → `notFound()`.

**Tier:** `currentTier()` đọc session → bảng subscription (ADR 0002). Cho tới khi có subscription, mọi user là `free`. Công tắc demo (`FLAGS.demoTierSwitch`, chỉ dev/staging) chuyển sang ghi cookie `hm_demo_tier`; `currentTier()` chỉ đọc cookie này khi cờ bật. `useTierPage` bị xoá: loader đã trả đúng shape theo tier.

**Chặn snapshot khỏi client:**
- Chỉ `api.ts` và `queries.ts` được import từ component/route. `snapshot.ts`, `gateway.ts`, `market.server.ts`, `src/data/*.json` chỉ được import động trong handler.
- Dự án chưa có ESLint. Thêm bước kiểm tra sau build `scripts/check-client-bundle.mjs`: quét `.output/public/**/*.js` và fail nếu thấy chuỗi đánh dấu `__HM_SERVER_ONLY__` (export trong `snapshot.ts` và `gateway.ts`) hoặc một khóa đặc trưng của fixture (ví dụ `"zoneLo"`). Chạy trong `task test` và CI.
- Các chỗ đang dùng snapshot đồng bộ ở client (`Topbar` chuông tín hiệu, `hm-state` giá live, landing, palette) chuyển sang query tương ứng trong cùng PR với trang của chúng.

**Thứ tự chuyển:** trang cổ phiếu trước (lát cắt đầu tiên, `12` §4), rồi Tổng quan, Bàn phân tích/Radar, Sóng ngành, Tin tức. Mỗi trang chuyển xong phải giữ Playwright xanh ở cả `HM_MARKET_SOURCE=snapshot` và `gateway`.

## Hệ quả

- Trình duyệt không bao giờ nhận số của khối bị khóa, kể cả trong JS bundle. Đúng `01` §4.3.
- Thêm một hop nội bộ cho mỗi lần tải dữ liệu (dự kiến vài ms trong cùng mạng). Cache Gateway theo `{tier}` và cache L0 của TanStack Query bù lại.
- Điều hướng client giờ gọi server thay vì đọc fixture tại chỗ; ở chế độ `snapshot` vẫn chạy offline được vì server đọc fixture.
- Test unit đang import `snapshotRows`, `snapshotSectors` trực tiếp vẫn được phép (chạy trong Node).
- Phải đồng bộ `bff.openapi.yaml` với `MarketSource` trước khi viết `gateway.ts` (ADR 0003).
- Việc phải làm: `api.ts`, `queries.ts`, `market.server.ts`, `gateway.ts`, `tier.server.ts`, cài `@tanstack/react-query` + tích hợp SSR của TanStack Router, script kiểm bundle, cập nhật `docs/11` §4.

## Cần kiểm chứng khi làm

- Cách TanStack Start dedupe và huỷ server fn khi người dùng điều hướng nhanh.
- Độ trễ SSR thêm khi Gateway chạy cùng máy và khác máy.

## Ghi chú khi chấp nhận (08/11/2026)

- Đã làm: server fn `getStockPage`/`getBars` (`lib/market/api.ts`), `gatewayClient` có token nội bộ và timeout 900 ms, `HM_MARKET_SOURCE`, tier đọc từ cookie `hm_demo_tier` (chỉ khi bật công tắc demo, ngược lại `free`), kế hoạch chuyển sang `plans.server.ts`, `pnpm build` chạy `check:bundle` quét `dist/client`.
- Hoãn: `@tanstack/react-query` và `queries.ts` (loader gọi server fn trực tiếp, thử lại bằng `router.invalidate()`); tier từ bảng `subscriptions` (còn `TODO(R4)`).
- Hành vi chốt: Gateway lỗi thì trang vẫn dựng từ snapshot, khối `plan` và `bars` nằm trong `meta.missing`; mã chưa nạp trả 404.
- Phân loại lỗi (sau review):
  - Chỉ coi là "Gateway sập" khi gặp timeout, lỗi mạng hoặc 503. Trường hợp này ghi `console.warn` kèm mã cổ phiếu và nguyên nhân, rồi lùi về snapshot.
  - 400/401 (`GatewayRejected`), secret thiếu hoặc ngắn, và JSON hỏng: ghi `console.error` ở server rồi ném `Error('stock page unavailable')`. Không chuyển thông báo gốc đi tiếp, vì router đưa lỗi của loader vào HTML.
  - `bars` không bao giờ ném lỗi; lỗi khác 503/404/mạng chỉ ghi `warn`.
  - Gateway luôn báo thiếu `lead`/`analysts`/`details`, nhưng web lấy ba khối này từ snapshot nên bỏ chúng khỏi `missing`.
  - Mã sai định dạng (khác `^[A-Za-z0-9]{3,10}$`) trả 404 ngay ở loader.

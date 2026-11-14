# 0003 · Sinh type cho TS, Go, Python từ `packages/contracts`, nối trước `gatewaySource`

- Trạng thái: **Chấp nhận** (08/11/2026)
- Ngày: 07/11/2026
- Liên quan: Q10 trong `docs/12-architecture-exploration.md`; K4; `docs/02-architecture.md` §3; `packages/contracts/README.md`; ADR 0001, 0004

## Bối cảnh

- `packages/contracts` có 12 JSON Schema (draft 2020-12), `bff.openapi.yaml` (OpenAPI 3.1, 9 operation) và `entitlements.yaml`. `contracts:check` kiểm `$ref`, nhãn Go/Python và fixture web.
- Type đang **viết tay ở ba nơi**: `apps/web/src/lib/market/types.ts`, `services/gateway/internal/domain/*.go`, `services/py/common/src/horsemoon_common/models.py`. `task gen` mới là placeholder.
- Đã có lệch thật giữa ba bản, chưa bị phát hiện vì chưa có ai gọi ai:
  - Khối bị khóa: web dùng `{ locked: true, need }`, contracts và Go dùng `{ locked: true, upgrade }`.
  - Nến: web dùng mảng `Bar { d, y, m, o, h, l, c, v }`, contracts có `bars-columnar`.
  - `MarketSource` có `quotes`, `symbolSearch`; OpenAPI không có. OpenAPI có `regime`; `MarketSource` không có. Cả hai thiếu `newsArticle(slug)`.
- ADR 0001 sẽ khiến web gọi Gateway thật; từ lúc đó mọi lệch thành lỗi runtime.

## Phương án

1. **Nối codegen ngay, trước khi viết `gatewaySource`.**
   - Ưu: lệch lộ ra lúc build; type ba ngôn ngữ cùng một nguồn.
   - Nhược: tốn 1–2 ngày chọn công cụ và dọn lệch trước khi có tính năng mới.
2. **Viết tay tiếp, thêm contract test** (gọi Gateway thật trong test, so với schema).
   - Ưu: không phụ thuộc công cụ sinh code.
   - Nhược: lệch chỉ lộ khi test chạy; ba bản vẫn phải sửa tay mỗi lần đổi.
3. **Sinh một chiều từ Go** (Go struct → JSON Schema → TS/Python).
   - Nhược: đảo nguồn sự thật khỏi contracts, trái K4.

## Quyết định

Chọn **phương án 1**. JSON Schema và OpenAPI trong `packages/contracts` là nguồn sự thật duy nhất; code sinh ra được **commit** vào repo.

**Bước 0: dọn lệch trước khi sinh** (một PR):
- Khối bị khóa dùng `upgrade` theo contracts; web đổi `need` → `upgrade`.
- Trên dây (Gateway → web) nến dùng `bars-columnar`; `gateway.ts` (ADR 0001) đổi sang mảng `Bar` cho chart. `snapshotSource` trả cùng hình dạng để hai nguồn đổi chỗ được.
- OpenAPI thêm: `GET /internal/v1/quotes?symbols=`, `GET /internal/v1/symbols/search?q=&limit=`, `GET /internal/v1/news/{slug}`. `MarketSource` thêm `regime()` và `newsArticle(slug)`. Endpoint cho `universe`, `macro`, `screen` thêm khi chốt Q4.

**Công cụ và nơi đặt code sinh**

| Ngôn ngữ | Đầu vào | Công cụ | Đầu ra (commit) |
|---|---|---|---|
| TS | `canonical/*.schema.json` | `json-schema-to-typescript` | `packages/contracts/gen/ts/canonical.ts` |
| TS | `bff.openapi.yaml` | `openapi-typescript` (hỗ trợ 3.1) | `packages/contracts/gen/ts/gateway.ts` (`paths`), dùng với `openapi-fetch` trong `gateway.ts` |
| TS | `entitlements.yaml` | script nhỏ `scripts/gen-entitlements.mjs` | `packages/contracts/gen/ts/entitlements.ts` |
| Python | `canonical/*.schema.json` | `datamodel-code-generator` → pydantic v2 | `services/py/common/src/horsemoon_common/gen/` |
| Go | `canonical/*.schema.json`, `entitlements.yaml` | chọn sau spike (bên dưới) | `services/gateway/internal/domain/gen/` |

- Web dùng qua package: thêm `"@horsemoon/contracts": "workspace:*"` vào `apps/web`, `exports` có `./types` và `./entitlements`. `lib/market/types.ts` chỉ còn re-export và các type riêng của UI.
- `lib/domain.ts` giữ nhãn tiếng Việt, màu, thứ tự hiển thị; còn **khóa** enum (`PhaseKey`, `VerdictKey`, `Tier`…) lấy từ type sinh ra của `labels.schema.json`.
- Hạn mức gói đọc từ `entitlements.ts` sinh ra (sau khi chốt Q9), thay các hằng số rải trong UI.

**Go: spike nửa ngày để chọn công cụ**
- Ứng viên 1: `oapi-codegen` (`-generate types`). Rủi ro: hỗ trợ OpenAPI 3.1 và `$ref` sang file JSON Schema ngoài chưa đầy đủ. Nếu vướng thì bundle bằng `@redocly/cli bundle` và hạ về 3.0 chỉ cho bước sinh.
- Ứng viên 2: `go-jsonschema` sinh trực tiếp từ `canonical/`. Rủi ro: mức hỗ trợ draft 2020-12.
- Tiêu chí: sinh đúng `Envelope`/`Meta`, enum nhãn, kiểu số (đồng là `int64`), field tuỳ chọn là con trỏ; không cần sửa tay sau khi sinh.
- Nếu cả hai không đạt: giữ struct Go viết tay và thêm test round-trip (unmarshal fixture → marshal → validate bằng schema). Ghi kết quả vào ADR này trước khi chuyển "Chấp nhận".

**Đơn vị:** giữ hai tầng type đã có trong contracts. Canonical (`quote`, `ohlcv-bar`) theo đồng, số nguyên, dùng giữa ingest, DB, Gateway. View (`stock-row`, `stock-view`, `sector-wave`) theo đơn vị hiển thị và nhãn tiếng Việt, là thứ Gateway trả cho web. Không trộn hai tầng trong một schema.

**Lệnh và CI**
- `task gen` chạy toàn bộ bảng trên. `task test:contracts` = `contracts:check` + `task gen` + `git diff --exit-code` (fail nếu đổi contract mà chưa commit code sinh).
- Đổi contract theo thứ tự: sửa schema → `task gen` → sửa chỗ build lỗi ở cả ba ngôn ngữ → một PR.

## Hệ quả

- Lệch giữa web, Go, Python bị chặn lúc build thay vì lúc chạy.
- Thêm công cụ dev: Node (đã có), `datamodel-code-generator` (qua `uv`), công cụ Go chọn sau spike. Ghi vào README gốc.
- Ba file type viết tay thu nhỏ còn phần riêng của từng app.
- `contracts:check` giữ vai trò kiểm fixture và nhãn; mở rộng thêm cho `mappings/` và `fixtures/` của ADR 0004.
- Chặn: ADR 0001 bước viết `gateway.ts` chờ bước 0 và phần TS của ADR này. Phần Go có thể xong sau, miễn struct tay qua được test round-trip.

## Ghi chú khi chấp nhận (08/11/2026)

- Đã làm: `task gen` sinh `packages/contracts/gen/ts/gateway.ts` bằng openapi-typescript (`gen-ts.mjs --check` báo khi file cũ); web import `@horsemoon/contracts/gateway`; sửa lệch `need` thành `upgrade`; OpenAPI bars thêm 400/503 và `data` oneOf; `check.mjs` kiểm thêm fixture `fixtures/gateway/*.json`.
- Hoãn: Go giữ struct viết tay, được giữ khớp bằng test round-trip fixture (chưa spike công cụ Go); Python chưa sinh. `typescript@5` là devDependency của contracts vì openapi-typescript cần API trình biên dịch, web đang dùng typescript 7.

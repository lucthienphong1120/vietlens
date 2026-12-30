# 0002 · Một Postgres, hai schema `app` / `mkt`, một thư mục migration (goose)

- Trạng thái: **Chấp nhận** (08/11/2026)
- Ngày: 07/11/2026
- Liên quan: Q2 trong `docs/12-architecture-exploration.md`; K8; `docs/06-upgrade-plan.md` R4; `docs/02-architecture.md` §3, §6; ADR 0001
- Thay thế: phần "Migrations: Drizzle cho bảng phía người dùng" trong `06` R4 và chú thích đầu `services/gateway/migrations/0001_init.sql`, nếu được chấp nhận

## Bối cảnh

- Bảng thị trường đã có trong `services/gateway/migrations/0001_init.sql` (định dạng goose, chưa áp lên DB thật nào).
- Bảng người dùng đang ở SQLite của web (`apps/web/src/server/db.ts`): `users`, `sessions`, `workspaces`, `login_attempts`, tạo bằng `CREATE TABLE IF NOT EXISTS` khi khởi động.
- Kế hoạch cũ (`06` R4): web dùng Drizzle migration cho bảng người dùng, Go dùng goose cho bảng thị trường. Hai công cụ, hai thứ tự áp.
- Sẽ có bảng mà nhiều service cùng dùng: alerter (Go) đọc rule cảnh báo do web ghi; Agents worker (Python) đọc cấu hình agent do web ghi; notifier ghi lịch sử gửi mà web hiển thị (Q3, Q8).
- Python đã được quy định dùng SQLAlchemy Core theo schema có sẵn, không tự migrate (`02` §3).
- `drizzle-orm` từng khai báo trong dependency của web nhưng chưa import; đã gỡ ngày 07/11/2026 (`12` §3), sẽ thêm lại khi bắt đầu phần DB.

## Phương án

1. **Một DB, hai công cụ migration** (Drizzle cho người dùng, goose cho thị trường).
   - Ưu: mỗi đội tự chủ bảng của mình; đúng kế hoạch cũ.
   - Nhược: hai thứ tự áp, hai bảng phiên bản; bảng dùng chung (rule cảnh báo, outbox) không rõ ai migrate; CI phải chạy cả hai theo đúng thứ tự.
2. **Một DB, hai schema Postgres, một thư mục migration goose.** Web, Go, Python chỉ query.
   - Ưu: một nguồn sự thật, một thứ tự áp, phân quyền bằng role; bảng dùng chung không còn câu hỏi sở hữu.
   - Nhược: thay đổi bảng người dùng cũng phải viết SQL goose thay vì sinh từ Drizzle; web cần bước sinh type từ DB.
3. **Hai DB tách biệt** (người dùng / thị trường).
   - Ưu: cô lập tối đa.
   - Nhược: alerter và agents phải gọi chéo qua API hoặc đồng bộ dữ liệu; outbox không còn chung transaction; thêm vận hành.

## Quyết định

Chọn **phương án 2**.

**Vị trí và công cụ**
- Chuyển `services/gateway/migrations/` lên **`db/migrations/`** ở gốc repo, vì nó không còn là của riêng gateway. Định dạng goose (`-- +goose Up/Down`), vẫn chạy được bằng `psql` như `task db:migrate` hiện tại.
- K8 đổi thành: "Schema Postgres chỉ có một nguồn sự thật: `db/migrations`".
- Truy vấn:
  - Go: `pgx` v5 + `sqlc` sinh code từ `db/migrations` và file `.sql` truy vấn (`02` §8).
  - Web: `drizzle-orm` chỉ làm query builder có kiểu, schema TS sinh bằng `drizzle-kit pull` từ DB sau mỗi migration. **Không dùng `drizzle-kit migrate`/`push`.** Driver `postgres` (postgres.js).
  - Python: SQLAlchemy Core với `Table(..., autoload_with=engine)` hoặc model khai báo tay khớp migration; không Alembic.

**Hai schema**

| Schema | Bảng | Ghi bởi |
|---|---|---|
| `mkt` | `symbols`, `sectors`, `trading_calendar`, `ohlcv_daily`, `ohlcv_1m`, `quotes_snapshot`, `flows_daily`, `corporate_actions`, `financial_statements`, `ratios_quarterly`, `indicators_daily`, `scores_daily`, `sector_waves`, `market_regime`, `signals`, `news`, `news_symbols`, `macro_series`, `ingestion_runs`, `provider_health`, `data_quality_issues` | ingest-rt, py/ingest, py/analytics |
| `app` | `users`, `sessions`, `oauth_accounts`, `login_attempts`, `workspaces`, `subscriptions`, `payments`, `alert_rules`, `alert_deliveries`, `notify_channels`, `notify_prefs`, `agents`, `agent_runs`, `outbox` | web (trừ cột/bảng ghi rõ bên dưới) |

`outbox` nằm ở `app` vì phần lớn sự kiện cần thông báo bắt nguồn từ dữ liệu người dùng và phải ghi chung transaction với chúng. Bảng `outbox` hiện trong `0001_init.sql` chuyển sang `app`. Thiết kế chi tiết các bảng mới (`alert_rules`, `agents`…) để cho ADR của Q3.

**Role và quyền** (mỗi service một role, không dùng superuser ở runtime)

| Role | `mkt` | `app` |
|---|---|---|
| `hm_web` | SELECT (tra cứu mã, danh mục ngành khi validate) | ALL trên bảng của web |
| `hm_gateway` | SELECT | — |
| `hm_ingest_rt` | INSERT/UPDATE `ohlcv_1m`, `quotes_snapshot`, `signals`; SELECT phần còn lại | — |
| `hm_alerter` | SELECT | SELECT `alert_rules`, `notify_*`, `subscriptions`; INSERT `alert_deliveries`; UPDATE `alert_rules.fired*`; SELECT/UPDATE `outbox` |
| `hm_ingest` | ALL trên bảng dữ liệu nguồn | — |
| `hm_analytics` | SELECT nguồn; ALL `indicators_daily`, `scores_daily`, `sector_waves`, `market_regime` | — |
| `hm_agents` | SELECT | SELECT `agents`; INSERT `agent_runs`, `outbox` |
| `hm_migrator` | owner | owner |

Grant viết trong chính `db/migrations` để môi trường nào cũng giống nhau.

**Chuyển từ SQLite**
- `0002_app_schema.sql`: tạo `app.users`, `app.sessions`, `app.workspaces`, `app.login_attempts` cùng cột với SQLite (id → `BIGINT GENERATED ALWAYS AS IDENTITY`, `expires`/`updated_at` → `TIMESTAMPTZ`, `data` → `JSONB`).
- Script một lần `apps/web/scripts/migrate-sqlite-to-pg.mjs` chép dữ liệu, giữ nguyên `revision` và hash bcrypt.
- `server/db.ts` đổi sang Postgres sau cờ `HM_APP_DB=postgres`; giữ SQLite cho test e2e cho tới khi Playwright có Postgres tạm (testcontainers hoặc DB riêng mỗi lần chạy).

**Quy ước schema** (giữ từ `0001_init.sql`): giá theo đồng (`BIGINT`), khối lượng theo cổ phiếu, `ts` UTC, ngày giao dịch `d` theo Asia/Ho_Chi_Minh. Mọi bảng người dùng có `owner_id` thay vì `user_id` để sau này chứa được team (Q11).

## Hệ quả

- Một lệnh `task db:migrate` cho mọi thứ; CI áp migration lên DB trống rồi chạy `sqlc generate`, `drizzle-kit pull` và kiểm `git diff --exit-code`.
- Đổi bảng người dùng giờ là viết SQL, không còn "đổi schema TS rồi sinh migration". Đổi lại có một lịch sử migration duy nhất.
- Alerter, notifier, agents đọc thẳng bảng của web bằng role chỉ đọc; không cần API nội bộ chiều ngược lại.
- Sửa ngay khi chấp nhận: chuyển thư mục migration, sửa `Taskfile.yml` (`db:migrate`), chú thích đầu `0001_init.sql`, `06` R4, K8 trong `12`, `services/gateway/README.md`.
- Nếu sau này cần tách DB (tải lớn, tuân thủ), ranh giới `app`/`mkt` và role đã sẵn nên tách được mà không viết lại truy vấn.

## Ghi chú khi chấp nhận (08/11/2026)

- Đã làm: migration chuyển sang `db/migrations/0001_init.sql`, bảng thị trường trong schema `mkt`, `app.outbox` và `app.subscriptions`, role `hm_gateway` (chỉ `SELECT` trên `mkt`, không có gì trên `app`) và `hm_ingest` (ghi 12 bảng nguồn); `task db:migrate`, `db:seed`, `db:reset`.
- Hoãn: sqlc (Gateway dùng truy vấn pgx viết tay), role `hm_web`, `0002_app_schema` (bảng người dùng vẫn ở SQLite của web), CI kiểm `git diff --exit-code`.

## Ghi chú 08/11/2026 (auth)

Cập nhật 08/11/2026; trạng thái vẫn là Chấp nhận. Phần hoãn ở trên (`0002_app_schema`, role `hm_web`, bảng người dùng ở SQLite) đã làm khác với bản gốc:

- `0002_app_auth.sql` do Better Auth dùng qua driver `pg` (kysely `PostgresDialect`, `schemaName: 'app'`), **không** dùng postgres.js hay drizzle. `drizzle-orm` vẫn bị cấm bởi `hygiene.test.ts`.
- Id là text (Better Auth tự sinh) và `subscriptions.owner_id` đổi sang TEXT có khoá ngoại tới `app.users`.
- Cột snake_case, ánh xạ bằng cấu hình `modelName`/`fields` của Better Auth.
- Role `hm_web` đã tạo (NOLOGIN trong migration, mật khẩu đặt bởi `task db:seed`), có quyền trên `app`, **chưa** có quyền nào trên `mkt`.
- `app.login_attempts` bỏ: giới hạn tốc độ nằm trong bộ nhớ của Better Auth.
- Không có script chép SQLite sang Postgres vì chưa có người dùng thật.
- E2E và Vitest chạy trên một database Postgres tạm cho mỗi lần chạy (`apps/web/scripts/test-db.mjs`), cần Postgres và Mailpit.
- Plugin `admin()` thêm cột `role`, `banned`, `ban_reason`, `ban_expires` vào `app.users` và `impersonated_by` vào `app.sessions`.
- Plugin `dash()` của `@better-auth/infra` thêm vào, bật chỉ khi có `BETTER_AUTH_API_KEY`, **không đổi schema** (`activityTracking` tắt).
- `task db:migrate` chỉ áp phần Up của từng file (cắt từ `-- +goose Down`), vì `psql` chạy cả khối Down.

## Ghi chú 30/12/2026 (role ingest và analytics)

- Unit `infra/vps` và `infra/prod` chạy ingest bằng `hm_ingest`, analytics bằng `hm_analytics`, mỗi service một file env; role quản trị chỉ còn dùng cho migration. Máy cài trước đó chuyển theo `docs/18-vps-linux-setup.md`, mục "Chuyển máy đang chạy sang role riêng".
- Đối chiếu mọi câu SQL của ingest, analytics, gateway, alerter và ingest-rt với grant trong 0001–0024: không thiếu quyền nào, nên không có migration mới. `hm_analytics` có thêm SELECT/INSERT/UPDATE trên `app.jobs` (0016, 0023) so với bảng ở trên.
- `test_ingest_role.py` và `test_analytics_role.py` chạy đường ghi thật dưới hai role này trong CI. Bảng mới phải kèm `GRANT` trong migration của nó.

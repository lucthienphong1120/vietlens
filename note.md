# VietLens · Note công việc

Định dạng giống `note.md` của Credit-Management: `[x]` = xong; `[ ]` = chưa xong, có nhãn lý do khi cần (`[BACKLOG]` chưa bắt đầu, `[CẦN KIỂM]` phải đo trên máy thật).

---

## Bảo mật

- [x] **SEC-1211-F04-CSP-UNSAFE-EVAL** (11/12, MEDIUM): đã bỏ `unsafe-eval` khỏi CSP qua role `vietlens_nginx` trong commit `d8ac41e`. Bản build production đã kiểm tra: 78 tệp JS, không có `eval()`/`new Function()`. `unsafe-inline` vẫn còn có chủ đích cho đến khi triển khai nonce; việc đó vẫn thuộc hardening còn mở trong `docs/05-roadmap.md`.

- [x] **SEC-1211-REVIEW** (11/12, review bảo mật bề mặt công khai, black-box): báo cáo Home Repo `reports/pentest-bao-mat-2026-12-11.md`, phần hạ tầng `ansible-inet/docs/security-review-2026-12-11.md`. ĐẠT, đừng kiểm lại: TLS 1.0/1.1 bị từ chối (`no protocols available`), HSTS `max-age=31536000; includeSubDomains`, HTTP→HTTPS 301, CORS không phản chiếu origin (chặn cả `null`), `/api/health` chỉ trả `{"status":"ok"}`, `/dashboard` công khai chỉ là tin tức thị trường (không rò rỉ dữ liệu tài khoản), port `3001`/`8443` không vào được từ ngoài (firewall `INPUT DROP` + test curl từ node-02), Vaultwarden signup đã tắt.

- [x] **SEC-1212-OPS-READ-ACCESS** (11/12, DONE): user `claude` (OpenClaw) có ACL **chỉ đọc** `/home/sysadmin/vietlens` trên Node 3: `/home/sysadmin` chỉ `x` (đi qua, không liệt kê), cây mã nguồn `r-X` + default ACL cho file mới do `git pull`/build sinh; bỏ qua `node_modules`/`.venv`/cache/file env. Áp bằng ansible-inet `6bcae9d` (`ops_source_read_dirs`, `roles/ops_user/tasks/source_read.yml`); CI run 48746406831 node3 changed=2 failed=0, chạy lại check-only 48747048440 bước Grant skip (idempotent). Review white-box giờ làm được từ Node 2 qua SSH `claude`.

---

## Việc còn mở (từ `docs/05`, `docs/13`)

Không chép lại ở đây để tránh hai nguồn sự thật lệch nhau — xem `docs/05-roadmap.md` (Phase 2–5), `docs/13-mvp-plan.md` (§4 workstream, §5 định nghĩa hoàn thành) và mục 6 của `docs/00-README.md`.

## Việc riêng ghi ở đây (không thuộc `docs/05`)

- [x] **TAISAN-3112** (01/01/2027, Chung giao; Claude Code): trang Tổng tài sản `/dashboard/tai-san` (`docs/11` §2). Code + test xong, `0027` **đã áp** trên Node 3 18:12. Đã xem bằng số liệu giả ở bề ngang 390 và 1280: tổng bằng các dòng cộng lại, 7 dòng vừa một màn hình điện thoại. **Đã bật 01/01/2027 18:47** (Chung chạy `~/bat-tong-tai-san.sh`): trang 200, không thiếu tệp, log không lỗi, đọc dư nợ từ app thẻ trả 200. Quay lui: `dist.prev-20270101-0027`. Khảo sát: Home `reports/khao-sat-trang-tong-tai-san-2027-01-01.md`.

- [ ] **VL-TODAY-CHANGES** (01/01/2027, Chung giao; Claude Code; từ STOCKRADAR-0101-02): khung "Thay đổi hôm nay" ở Tổng quan, mã đổi kết luận so với phiên trước của chính nó và mã breakout ở phiên chấm điểm mới nhất; tốt lên → breakout → xấu đi, mã trong watchlist xếp trước, hiện 10 mã rồi "Xem tất cả". API: `changes` trong `/internal/v1/overview`. Code + test xong. **Còn: deploy Node 3** (gateway + web phải lên cùng lúc), không có migration.
- [x] **VL-ALERT-VERDICT** (01/01/2027, Chung giao; Claude Code): cảnh báo khi mã đổi kết luận (`kind = verdict`, migration `0026`), tạo ở trang Cảnh báo và hộp cảnh báo của trang mã. Code + test xong. **Đã deploy Node 3 01/01/2027 17:28** (`ed667b9`, `0026`): web và alerter chạy, log không lỗi, form trang mã đã xem trên web thật (chưa lưu luật nào, chưa có tin thật). Chữ trong ô ngưỡng bị cắt đã rút ngắn trong mã, lên web ở lần deploy sau. Quay lui: `apps/web/dist.prev-20270101-0026`, `bin/alerter.prev-20270101-0026`. Mục "Thay đổi hôm nay" chưa làm. Gốc: Home `reports/hoc-tu-web-stockradar-cho-vietlens-2027-01-01.md` mã STOCKRADAR-0101-02.
- [x] **VL-PLAN-EMPTY-MSG** (01/01/2027, Chung giao; Claude Code): trang mã báo "Chưa tải được kế hoạch giao dịch" cho mã vốn không có kế hoạch. Gốc: gateway (`store/rows.go`) đánh dấu `plan` thiếu mỗi khi NULL, kể cả giai đoạn Đi ngang, Suy yếu, Xu hướng giảm (docs/10 §9 không lập kế hoạch). Code + test xong: chỉ báo thiếu ở 4 giai đoạn có kế hoạch; gói Free không còn bị mời nâng Pro cho mã không có kế hoạch (`entitlement/shape.go`). **Đã deploy Node 3** 01/01/2027 17:51 (gateway + web, `6d60f15`, không migration); kiểm trang thật: HPG, VCB, FPT, SSI, HSG, MWG hiện "Chưa có kế hoạch", VNM vẫn hiện đủ kế hoạch. Bản quay lui: `bin/api.prev-20270101-plan`, `apps/web/dist.prev-20270101-plan`.
- [x] **VL-ALERT-STALE** (01/01/2027, Chung giao; Claude Code): cảnh báo không bắn trên dữ liệu cũ. Code + test xong: chặn dữ liệu cũ hơn phiên gần nhất, rule lặp không báo lại cùng một phiên, tin ghi ngày phiên; migration `0025`. **Đã deploy Node 3 01/01/2027 17:01**: `f7ae407`, `0025` đã áp, tiến trình chạy đúng binary mới (sha256 `e4646766`), log có `pass`, không lỗi; truy vấn đã thử trên DB thật. Lúc deploy DB chưa có luật cảnh báo nào nên chưa thấy một tin thật. Quay lui: `bin/alerter.prev-20270101`. Gốc: Home `reports/hoc-tu-web-stockradar-cho-vietlens-2027-01-01.md` mã STOCKRADAR-0101-01.

- [x] VNLOGOS-VL-1812 (18/12, Chung giao, **làm sau; vietlens đang tạm dùng cá nhân, không làm cho tới khi Chung mở lại**) [BACKLOG]: cân nhắc logo thật từ vnlogos (https://github.com/RinNguyens/vnlogos) cho mã cổ phiếu ngân hàng và công ty chứng khoán (vnlogos thêm nhóm Chứng khoán/Bảo hiểm ngày 17/12; không phủ hết công ty niêm yết, thiếu thì hiện chữ). Các logo hiện có trong `apps/web/src/components/logos/` là từ bản gốc Horsemoon, không phải vnlogos. Đọc mã gói trước khi cài, ghim phiên bản; logo không có giấy phép: dùng nguyên bản, cỡ vừa phải, không ngụ ý hợp tác. Ghi chú Home: `docs/logo-thuong-hieu.md`, mã việc chung `VNLOGOS-1812`. **30/12: code xong**, `c01bd21` (đã merge, CI xanh run 52677146431), **đã deploy 30/12 16:27** (run `52720784302`). 47 mã có logo (27 ngân hàng, 17 chứng khoán, 3 bảo hiểm), file gốc ghim commit vnlogos `371eb050`, tự host, có manifest sha256. PVI, BVH và mã không khớp rõ giữ chữ. Kiểm sau deploy: Tổng quan và Bộ lọc trả 200, HTML có logo từ `/assets/ticker-logos/`.

# VietLens · Note công việc

Định dạng giống `note.md` của Credit-Management: `[x]` = xong; `[ ]` = chưa xong, có nhãn lý do khi cần (`[BACKLOG]` chưa bắt đầu, `[CẦN KIỂM]` phải đo trên máy thật).

---

## Bảo mật

- [ ] **SEC-1211-F04-CSP-UNSAFE-EVAL** (OPENCLAW 11/12, chủ dự án yêu cầu mở task — MEDIUM):
  `vietlens.crfnetwork.com` trả CSP có `script-src 'self' 'unsafe-inline' 'unsafe-eval' https:`, tức `unsafe-inline` **và** `unsafe-eval` đều bật. CSP gần như vô hiệu trước XSS: nếu có một điểm chèn script thì attacker chạy được JS tuỳ ý, đọc được cookie phiên (Better Auth) và gọi API thay người dùng. Đối chiếu: `cards.crfnetwork.com` đã làm đúng — `script-src 'self' 'wasm-unsafe-eval'`, `object-src 'none'`, `frame-ancestors 'none'`.

  **Vị trí thật:** CSP đặt ở **`nginx.conf` của Node 1** (khối `http`, dòng ~154), **không phải trong app**. Sửa phải qua role `vietlens_nginx` của repo `ansible-inet` (push `main` = CI áp thật Node 3 → 2 → 1).

  **Vì sao chưa sửa ngay:** máy node-02 không đọc được source (`/home/sysadmin` là `drwxr-x---`), nên chưa xác định được bản build thật có cần `eval` không. TanStack Start / Vite đôi khi dùng `eval` để khởi động module — bỏ mù sẽ trắng trang. Luồng ghi nhận 08/12 về `grain.svg` cho thấy CSP này từng là ràng buộc thật (không cho `img-src data:`), nên phải sửa có đo.

  **Hướng làm (theo thứ tự):**
  1. Trên bản build production, tìm `eval(` trong bundle: `grep -c "eval(" apps/web/dist/**/*.js` (hoặc `.output/`). Nếu **0** → bỏ `unsafe-eval` được ngay.
  2. Bỏ `unsafe-inline` khó hơn: cần nonce cho thẻ `<script>` inline, hoặc hash SHA-256 cho từng khối. TanStack Start thường chèn script hydration inline → phải sinh nonce ở server (`server.mjs`) rồi truyền vào CSP header (nginx `add_header` không sinh nonce được; phải để Node gửi header, hoặc dùng `sub_filter` — cách sau dễ vỡ).
  3. Cách an toàn tối thiểu nếu chưa làm được nonce: **giữ `unsafe-inline` nhưng bỏ `unsafe-eval`**, đồng thời siết các directive khác đang thiếu: `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'` (hiện chỉ có `default-src`/`style-src`/`script-src`/`font-src`).
  4. Test: mở `/dashboard`, kiểm Console không có CSP violation, đăng nhập/đăng xuất chạy được, biểu đồ và bảng dữ liệu render đủ.

  **Kiểm chứng sau khi sửa:** `curl -sI https://vietlens.crfnetwork.com/ | grep -i content-security-policy` không còn `unsafe-eval`; DevTools Console trắng violation trên `/`, `/dashboard`, `/dashboard/stocks/*`.

- [x] **SEC-1211-REVIEW** (11/12, review bảo mật bề mặt công khai, black-box): báo cáo Home Repo `reports/pentest-bao-mat-2026-12-11.md`, phần hạ tầng `ansible-inet/docs/security-review-2026-12-11.md`. ĐẠT, đừng kiểm lại: TLS 1.0/1.1 bị từ chối (`no protocols available`), HSTS `max-age=31536000; includeSubDomains`, HTTP→HTTPS 301, CORS không phản chiếu origin (chặn cả `null`), `/api/health` chỉ trả `{"status":"ok"}`, `/dashboard` công khai chỉ là tin tức thị trường (không rò rỉ dữ liệu tài khoản), port `3001`/`8443` không vào được từ ngoài (firewall `INPUT DROP` + test curl từ node-02), Vaultwarden signup đã tắt.

- [ ] **SEC-1212-OPS-READ-ACCESS** [BACKLOG] (11/12): không review được white-box vì `/home/sysadmin` là `drwxr-x---` (chỉ `sysadmin`). Muốn agent đọc source trên Node 3 thì phải cấp quyền đọc (nhóm riêng + `chmod g+rX`) hoặc review trên laptop. **Chưa cần** — black-box đã đủ cho bề mặt hiện tại.

---

## Việc còn mở (từ `docs/05`, `docs/13`)

Không chép lại ở đây để tránh hai nguồn sự thật lệch nhau — xem `docs/05-roadmap.md` (Phase 2–5), `docs/13-mvp-plan.md` (§4 workstream, §5 định nghĩa hoàn thành) và mục 6 của `docs/00-README.md`.

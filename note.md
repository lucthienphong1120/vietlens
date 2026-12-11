# VietLens · Note công việc

Định dạng giống `note.md` của Credit-Management: `[x]` = xong; `[ ]` = chưa xong, có nhãn lý do khi cần (`[BACKLOG]` chưa bắt đầu, `[CẦN KIỂM]` phải đo trên máy thật).

---

## Bảo mật

- [x] **SEC-1211-F04-CSP-UNSAFE-EVAL** (11/12, MEDIUM): đã bỏ `unsafe-eval` khỏi CSP qua role `vietlens_nginx` trong commit `d8ac41e`. Bản build production đã kiểm tra: 78 tệp JS, không có `eval()`/`new Function()`. `unsafe-inline` vẫn còn có chủ đích cho đến khi triển khai nonce; việc đó vẫn thuộc hardening còn mở trong `docs/05-roadmap.md`.

- [x] **SEC-1211-REVIEW** (11/12, review bảo mật bề mặt công khai, black-box): báo cáo Home Repo `reports/pentest-bao-mat-2026-12-11.md`, phần hạ tầng `ansible-inet/docs/security-review-2026-12-11.md`. ĐẠT, đừng kiểm lại: TLS 1.0/1.1 bị từ chối (`no protocols available`), HSTS `max-age=31536000; includeSubDomains`, HTTP→HTTPS 301, CORS không phản chiếu origin (chặn cả `null`), `/api/health` chỉ trả `{"status":"ok"}`, `/dashboard` công khai chỉ là tin tức thị trường (không rò rỉ dữ liệu tài khoản), port `3001`/`8443` không vào được từ ngoài (firewall `INPUT DROP` + test curl từ node-02), Vaultwarden signup đã tắt.

- [ ] **SEC-1212-OPS-READ-ACCESS** [BACKLOG] (11/12): không review được white-box vì `/home/sysadmin` là `drwxr-x---` (chỉ `sysadmin`). Muốn agent đọc source trên Node 3 thì phải cấp quyền đọc (nhóm riêng + `chmod g+rX`) hoặc review trên laptop. **Chưa cần** — black-box đã đủ cho bề mặt hiện tại.

---

## Việc còn mở (từ `docs/05`, `docs/13`)

Không chép lại ở đây để tránh hai nguồn sự thật lệch nhau — xem `docs/05-roadmap.md` (Phase 2–5), `docs/13-mvp-plan.md` (§4 workstream, §5 định nghĩa hoàn thành) và mục 6 của `docs/00-README.md`.

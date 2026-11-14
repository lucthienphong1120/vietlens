# Architecture Decision Records

Mỗi quyết định kiến trúc là một file `NNNN-ten-ngan.md`, đánh số tăng dần. Không sửa nội dung một ADR đã **Chấp nhận**: viết ADR mới và ghi "Thay thế bởi NNNN" ở ADR cũ. Mẫu ADR: [`../12-architecture-exploration.md`](../12-architecture-exploration.md) §5.

Trạng thái: **Đề xuất** (đang thảo luận) · **Chấp nhận** (làm theo) · **Thay thế bởi NNNN** · **Bác bỏ**.

| ADR | Quyết định | Câu hỏi | Trạng thái |
|---|---|---|---|
| [0001](0001-web-goi-gateway-qua-server-fn.md) | Web gọi Gateway qua server function; snapshot và số bị khóa không bao giờ vào bundle client; tier đọc từ session | Q1 | Chấp nhận |
| [0002](0002-postgres-mot-db-hai-schema.md) | Một Postgres, hai schema `app` / `mkt`, một thư mục migration goose ở `db/migrations`; mỗi service một role | Q2 | Chấp nhận |
| [0003](0003-codegen-tu-contracts.md) | Sinh type TS/Go/Python từ `packages/contracts`, dọn lệch hiện có, nối trước `gatewaySource` | Q10 | Chấp nhận (chỉ phần TS; Go, Python hoãn) |
| [0004](0004-adapter-da-nguon.md) | Adapter realtime ở Go, theo lô ở Python; `providers.yaml`, mapping, fixture dùng chung; adapter đầu tiên là nến ngày (VCI trong lát cắt đầu, KBS sau) | Q14 | Chấp nhận (VCI đi trước KBS) |
| [0005](0005-rrg-theo-ma-tinh-dem-o-python.md) | RRG theo mã của Hiệu suất tính đêm ở Python, dùng lại toán RRG ngành so với VN-Index; Gateway chỉ đọc `mkt.stock_waves` | - | Chấp nhận |

Thứ tự phụ thuộc: 0002 và 0003 (bước 0 + phần TS) trước, rồi 0001, rồi 0004. Cả bốn cùng phục vụ lát cắt dọc đầu tiên (`12` §4).

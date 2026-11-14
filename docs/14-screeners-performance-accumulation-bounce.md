# 14 · Bộ lọc nhanh: Hiệu suất, Tích lũy, Hồi & Điều chỉnh

> Phiên bản: **v0.2** · 09/11/2026 · Trạng thái: **triển khai web + BE (09/11/2026)**: 3 màn đọc Gateway, chỉ số đo, **chưa nhãn, chưa điểm**. Prototype (`prototype/HorseMoon.jsx`) là bản mẫu giao diện. Ngưỡng là hằng số trong code (`services/py/analytics/.../screener.py`, `services/gateway/internal/analysis/screeners_*.go`), chưa có `model-params.yaml`; đổi ngưỡng Python thì tăng `SCREENER_VERSION` (hiện 1.0.0, `MODEL_VERSION` giữ 0.2.0).
> Quy ước, hàm `ramp`, đơn vị, cờ `illiquid` / `restricted` và cổng backtest lấy từ [10](10-analytics-methodology.md). Tên trong ‹…› là tên ngưỡng dự kiến cho `model-params.yaml` (chưa tạo, xem trạng thái ở trên).

Ba bảng:

1. **Hiệu suất** (Top Performance): mã tăng mạnh nhất theo kỳ 1D / 1T / 1Th / 3Th / YTD.
2. **Tích lũy** (Accumulation Phase): giá đi ngang trong hộp lâu, khối lượng cao hơn bình thường, phá vỡ hụt ở cả hai chiều.
3. **Hồi & Điều chỉnh** (Bounce & Dip): đo mức giảm từ đỉnh và hồi từ đáy theo nhiều kỳ, tách "mua khi điều chỉnh" khỏi "hồi kỹ thuật yếu" (dead cat bounce).

## 0. Dữ liệu: điều kiện để công thức đúng

### 0.1 Lỗi điều chỉnh giá trong ingest (P0, đã sửa 09/11/2026)

VCI trả giá đã điều chỉnh, ingest lưu với `adj_factor = 1`. `eod_bars` chỉ xin các phiên mới cộng `INCREMENTAL_LOOKBACK_DAYS = 3` phiên lùi lại rồi upsert (`services/py/ingest/src/horsemoon_ingest/schedule.py`). Khi mã có sự kiện quyền, VCI điều chỉnh lại **toàn bộ** lịch sử, còn DB chỉ ghi đè 3 phiên cuối. Chuỗi giá có một bước nhảy giả cách hiện tại ~3 phiên, làm sai 1T %, 1Th %, ATR, RSI, nền giá.

Đã sửa trong `eod_bars` (`jobs/eod.py`):
- Mỗi lần nạp, so giá đóng cửa của phiên chồng lấn cũ nhất giữa DB và VCI. Lệch > ‹`ingest.adj_mismatch`› 0,5% thì nạp lại toàn bộ lịch sử của mã đó.
- Nạp lại toàn bộ cả khi mã có sự kiện điều chỉnh giá (cổ tức tiền/cổ phiếu, thưởng, quyền mua) với `ngày phiên cuối đã lưu < ex_date ≤ hôm nay (giờ VN)`. Job chạy 02:00 cho phiên hôm trước nên so với phiên đã lưu, không so với ngày chạy; cách này bắt được cả GDKHQ thứ Hai và các lần chạy bị lỡ (cổ phiếu đã có phiên lưu; mã mới vẫn nạp đủ như cũ).
- Test: fixture một mã chia cổ tức 20%, kiểm chuỗi sau ingest liên tục (không có bước nhảy ≥ 15% mà không có sự kiện).

### 0.2 Quy ước

| Vấn đề | Quy ước |
|---|---|
| "24h" | Thị trường VN không giao dịch 24h. Dùng **1D = 1 phiên** |
| Kỳ | Theo **phiên**, không theo ngày lịch (tránh lệch dịp Tết): 1T = 5 · 1Th = 21 · 3Th = 63 · 6Th = 126 · 1N = 252 · YTD = so với đóng cửa phiên cuối năm trước |
| 1D % | So với **giá tham chiếu**, cho khớp bảng giá. UPCOM: tham chiếu là giá bình quân phiên trước, không phải giá đóng cửa. Cuối ngày, DB chưa lưu tham chiếu nên **ước**: `value / v` của phiên trước làm tròn 100đ nếu nằm trong [L, H] của phiên đó, ngược lại lấy giá đóng cửa ("Cách tính" ghi là ước). Trong phiên dùng `ref` của snapshot (chính xác) |
| Kỳ dài hơn | `r_n = C_t / C_{t−n} − 1`, cả hai giá cùng cơ sở điều chỉnh |
| Ngày GDKHQ, trong phiên | Lịch sử trong DB chưa điều chỉnh. HOSE/HNX: nhân tạm `f = ref_hôm_nay / C_{t−1}` (f > 1,0005 hoặc < 0,3 là lệch dữ liệu: bỏ % kỳ dài, "chờ điều chỉnh"). UPCOM: `ref` là giá bình quân nên không suy ra f; hôm nay có GDKHQ thì 1T/1Th/3Th/YTD để trống kèm "chờ điều chỉnh", 1D vẫn đúng. Hết tạm thời khi ingest cuối ngày chạy |
| Khối lượng | Chỉ **khớp lệnh**. Thỏa thuận làm phình KL và tạo "tích lũy" giả. Cần kiểm KL của VCI có gồm thỏa thuận không |
| Thanh khoản | Giữ mã khi GTGD TB20 ≥ ngưỡng chọn được **1 / 5 / 20 / 50 / 200 tỷ (mặc định 5, bằng `illiquid` của [10](10-analytics-methodology.md) §2)**, giá ≥ 5.000đ và ≥ ‹`scr.min_active`› 18/20 phiên có KL > 0. Gateway từ chối (400) ngưỡng ngoài danh sách. Dùng GTGD thay vì ngưỡng cổ phiếu vì giá các mã chênh nhau nhiều |
| Ngoại lệ | Mã mới niêm yết hoặc giao dịch trở lại có biên độ rộng: cờ `wide_band`. \|r_1D\| vượt biên độ sàn (HOSE 7%, HNX 10%, UPCOM 15%) mà không có `wide_band` thì loại và ghi log |
| Trần/sàn | Đếm số phiên chạm trần / sàn trong 5 phiên gần nhất (`ceil5` / `floor5`, badge "Trần ×n"), **không** đếm chuỗi liên tiếp. Khoá (lock) cuối ngày chỉ là xấp xỉ: `at_ceil ∧ H == L` (không có sổ lệnh lịch sử); `locked3` = có khoá trong 3 phiên gần nhất. Trong phiên, chỉ khi gói thấy snapshot trực tiếp: `last ≥ trần ∧ tổng dư bán = 0` (sàn tương tự); sổ lệnh rỗng thì không coi là khoá. Gói trễ 15 phút không đặt khoá trong phiên |
| Loại khỏi vũ trụ | ETF, chứng chỉ quỹ, chứng quyền, chỉ số, `restricted` |

## 1. Hiệu suất (Top Performance)

- **Xếp hạng:** `r_n` của kỳ đang chọn, giảm dần. Hoà: GTGD giảm dần, rồi mã.
- **Đủ dữ liệu:** mã chỉ có hạng ở kỳ n khi có ≥ n+1 phiên và ≥ 80% số phiên trong cửa sổ có giao dịch.
- **Cột phụ, hiệu suất theo rủi ro:** `r_n / (σ_ngày,63 × √n)`. Tách mã tăng đều khỏi mã chỉ có một phiên trần.
- **Khác panel "tăng đột biến" ở Tổng quan:** không bắt buộc `volX ≥ 1,3`. 
- **Trong phiên:** mốc `C_{t−5}`, `C_{t−21}`, … tính sẵn mỗi đêm; mỗi lần làm tươi (Gateway, cache 5 giây) chỉ `last / mốc − 1`. Có snapshot hôm nay nhưng gói chưa thấy giá khớp nào (realtime: `last = 0`; gói trễ: chưa có nến 1 phút cũ ≥ 15 phút, không xét giờ cập nhật của snapshot vì sổ lệnh cũng làm mới nó) thì giá = tham chiếu, 1D = 0%, giống bảng giá. Khi đã có phiên hôm nay, mã không có giá hôm nay để 1D trống (không lấy 1D của phiên trước xếp chung với mã có giá hôm nay); các kỳ dài hơn giữ số cuối ngày. Hiệu suất dùng bộ xếp hạng riêng (`screeners_rank.go`), không dùng lại `topMovers`.

Cột: `# | Mã | Sàn · Ngành | Giá | 1D | 1T | 1Th | 3Th | GTGD | KL/TB20 | Sparkline 1Th | Badge trần/sàn ×n`

## 2. Tích lũy (Accumulation Phase)

N = số phiên của hộp: N lớn nhất trong [‹`acc.n_min`› 20; ‹`acc.n_max`› 120] mà `width ≤ 12%` (không có thì hộp không đạt, các số đo tính trên 20 phiên). Mọi thành phần dưới đây tính trên đúng N phiên đó. `HH`, `LL` = đỉnh, đáy (high/low) của N phiên.

| Thành phần | Công thức | Điều kiện |
|---|---|---|
| Hộp giá | `width = (HH − LL) / LL` | ≤ ‹`acc.width_max`› 12% |
| Đi ngang | Efficiency Ratio `ER = \|C_t − C_{t−N}\| / Σ\|C_i − C_{i−1}\|` | ≤ ‹`acc.er_max`› 0,3 |
| KL tăng | `volBoost = SMA_N(V) / SMA60(V)` của 60 phiên **trước hộp** | ≥ ‹`acc.vol_min`› 1,5 |
| Phá vỡ hụt ↑ | Phiên có `H_i > max(H` 10 phiên trước`)` nhưng `C_i` đóng lại dưới mức đó | ≥ 1 |
| Phá vỡ hụt ↓ | Đối xứng, theo low | ≥ 1; tổng hai chiều ≥ ‹`acc.fails_min`› 3 |
| Hướng dòng tiền | `CMF_N = Σ[((C−L)−(H−C))/(H−L) · V] / ΣV`; `udv_N` = KL phiên tăng / KL phiên giảm | CMF > 0,05 ∧ udv > 1,2 → **Tích lũy**; CMF < −0,05 ∧ udv < 0,8 → **Phân phối**; còn lại **Trung tính**. Ba nhãn này **hoãn tới khi có backtest**; hiện chỉ hiện CMF và udv dạng số |
| Thời gian | N ở trên | "đã tích lũy X phiên" |

**Điểm 0–100 (chưa triển khai, hoãn tới khi có backtest; UI chỉ hiện số đo):**
```
30·ramp(volBoost, 1.2, 2.5) + 25·ramp(ER, 0.4, 0.1) + 20·ramp(CMF, 0, 0.2)
+ 15·ramp(số phá vỡ hụt, 1, 4) + 10·ramp(số phiên, 20, 60)
```

- **Bối cảnh:** `r_60` của 60 phiên trước hộp → badge "sau nhịp giảm" (r_60 < −10%) hoặc "tái tích lũy" (r_60 > +10%).
- **Thoát hộp:** đóng cửa > HH với KL ≥ 1,4× → nối sang tín hiệu `breakout` đã có ([10](10-analytics-methodology.md) §14 #12).
- `dryup` ([10](10-analytics-methodology.md) §3) đo hiện tượng ngược lại (KL cạn dần, nền VCP). Không gộp.

Cột: `Mã | Giá | 1D | 1T | 1Th | Hộp LL–HH (width %) | Vị trí trong hộp | KL hộp/trước (×) | CMF | Hụt ↑/↓ | Số phiên | Điểm`. Mở dòng: nến với hộp tô nền, dấu các lần phá vỡ hụt.

## 3. Hồi & Điều chỉnh (Bounce & Dip)

**Số đo theo kỳ n ∈ {5, 21, 63}:**
- `dip_n = C / HH_n − 1`: cách đỉnh n phiên.
- `bounce_n = C / LL_n − 1`: hồi từ đáy n phiên.
- `pos_n = (C − LL_n) / (HH_n − LL_n)`: vị trí trong biên độ.

**Hỗ trợ:** đáy swing (k = 3 phiên mỗi bên) trong 120 phiên, gom các đáy cách nhau ≤ 1 ATR14 thành vùng; độ mạnh = số lần chạm. MA50, MA200 là hỗ trợ động.

**Độ mạnh cú hồi:** `bounce_strength = (C − min L_5) / ATR14`, chỉ tính khi `min L_5` cách vùng hỗ trợ ≤ 0,5 ATR. Ngoài vùng hỗ trợ thì không có số (UI hiện "—"). Xác nhận khi `bounce_strength ≥ 1,5` ∧ `(C−L)/(H−L) ≥ 0,7` ∧ KL ≥ 1,2× TB20.

**Phân loại (P4, chưa triển khai: hoãn tới khi qua backtest; hiện chỉ có số đo, không nhãn)** (xu hướng dài hạn theo `downtrend` ở [10](10-analytics-methodology.md) §4.2):

| key | Nhãn | Điều kiện |
|---|---|---|
| `dip_buy` | Mua khi điều chỉnh | C > MA200 ∧ MA50 > MA200 ∧ `ma200_slope20 > 0` · `−25% ≤ dip_21 ≤ −8%` · cách hỗ trợ ≤ 1 ATR · RSI14 ≤ 40 và RSI_t > RSI_{t−1} · KL TB các phiên giảm trong nhịp < TB20 |
| `dead_cat` | Hồi kỹ thuật yếu | `downtrend` · `dip_63 ≤ −25%` · `5% ≤ bounce_21 ≤ 15%` · C < MA50 · KL TB phiên hồi < KL TB phiên giảm trước đó |
| `bounce` | Hồi mạnh | Cú hồi đã xác nhận, không thuộc hai nhãn trên |
| — | Không gắn nhãn | `floor_locked` trong 3 phiên gần nhất: giá khoá sàn không phải giá cân bằng, đáy và RSI bị méo |

Cột: `Mã | Giá | 1D | Giảm từ đỉnh 1T/1Th/3Th | Hồi từ đáy 1T/1Th/3Th | Vị trí 1Th | Hỗ trợ gần nhất | Độ mạnh hồi (ATR) | RSI14 | Nhãn`

**Lịch sử các lần giảm tương tự (số đo, không phải nhãn; tính ở web từ nến 1D của chính mã):**
- Độ sâu `D = C / HH_21 − 1` (HH_21 gồm cả phiên hôm nay), cùng công thức cho mọi phiên quá khứ.
- Lần tương tự: phiên t có `|dip_t − D| ≤ 3 điểm %`. Vào ở phiên đầu tiên; 20 phiên kế tiếp không mở lần mới (mỗi đợt giảm tính một lần).
- Chỉ tính khi đủ 20 phiên sau t: `r10 = C_{t+10}/C_t − 1`, `r20 = C_{t+20}/C_t − 1`, cùng một N. Cần ≥ 41 phiên.
- Bỏ lần nào có biến động đóng cửa một phiên > 15% trong [t−20, t+20] (nghi sai giá điều chỉnh; 15% là biên rộng nhất, UPCoM). Biến động 7–15% trên HOSE không bị bắt.
- Hiện N, trung bình, trung vị, % dương (> 0); N < 5 có ghi chú ít mẫu.
- KL hồi / KL giảm: đỉnh = cao nhất 21 phiên, đáy = thấp nhất từ đỉnh; TB KL (đỉnh..đáy) là KL giảm, TB KL sau đáy là KL hồi; chưa hồi (đáy là phiên cuối) thì "—".

## 4. UI/UX

### 4.1 Điều hướng

`Bộ lọc` là một menu có 4 mục con (route trong ngoặc):

| Mục | Route | Màn |
|---|---|---|
| Hiệu suất | `/dashboard/bo-loc/hieu-suat` | §4.2 |
| Tích lũy | `/dashboard/bo-loc/tich-luy` | §4.3 |
| Hồi & Điều chỉnh | `/dashboard/bo-loc/hoi-dieu-chinh` | §4.4 |
| Bộ lọc của bạn | `/dashboard/bo-loc/tu-tao` | Bộ lọc tự tạo đã có (tiêu chí, phễu, lưu bộ lọc) |

Mỗi màn mở đầu bằng một dải "định hướng" 3 ô: câu hỏi màn trả lời, nhịp cập nhật, hành động tiếp theo. Ba màn khác nhau về câu hỏi, nhịp và hành động:

| | Hiệu suất | Tích lũy | Hồi & Điều chỉnh |
|---|---|---|---|
| Câu hỏi | Mã và ngành nào đang tăng mạnh nhất, ở kỳ nào? | Mã nào đang được gom (hoặc xả) trước khi có xu hướng? | Nhịp giảm hoặc cú hồi hôm nay là cơ hội hay bẫy? |
| Tầm nhìn | Hôm nay → vài tháng (đã xảy ra) | Vài tuần tới (chuẩn bị) | Vài phiên tới (quyết định) |
| Nhịp | Trong phiên: giá cập nhật vài giây một lần, xếp lại mỗi 10 giây | Cuối phiên; trong phiên chỉ giá và vị trí trong hộp đổi | Cuối phiên; số đo trong phiên là "tạm" |
| Hành động | Mở mã, thêm watchlist | Đặt cảnh báo vượt (hoặc thủng) hộp | Đọc checklist, mở bàn phân tích để lập kế hoạch |
| Hình thái chính | Top 3 + bảng xếp hạng | Bản đồ + top 3 + bảng xếp hạng (cùng khung Hiệu suất) | Bản đồ + top 3 + bảng số đo |

Hiệu suất và Tích lũy dùng chung một khung (§4.2), chỉ khác nội dung (§4.3).

### 4.2 Hiệu suất: bảng xếp hạng

1. **Dải định hướng** 3 ô dưới tiêu đề: câu hỏi, nhịp cập nhật, hành động tiếp theo.
2. **Khung điều khiển 2 hàng:**
   - Hàng chính "Tăng mạnh nhất": Hôm nay · 1 tuần · 1 tháng · 3 tháng · Từ đầu năm. Bên phải là độ tươi dữ liệu và nút ↻ (thứ hạng tự xếp mỗi 10 giây).
   - Hàng "Phạm vi": Toàn thị trường · VN30 · HOSE · HNX · UPCOM (Free chỉ VN30, các mục khác khoá). Bộ lọc đang bật hiện thành chip có nút ×, kèm "Đặt lại".
   - Nút "Tuỳ chỉnh" mở popover: xếp theo mức tăng hay tăng ổn định, thanh khoản tối thiểu, ẩn mã khoá trần/sàn. Nút hiện số tuỳ chọn đang khác mặc định.
3. **Top 3:** thẻ lớn với % của kỳ, sparkline 1 tháng, giá, KL/TB20, GTGD, badge trần. Trên mobile là hàng thẻ vuốt ngang.
4. **Bảng xếp hạng** (hạng 4–20, có dòng tiêu đề cột): mỗi dòng có thanh ngang theo % của kỳ, ▲▼ là hạng nếu xếp lại ngay, nút watchlist. Chế độ xem thứ hai, "So sánh các kỳ", là ma trận màu 5 kỳ.
5. **Cột phải:** "Độ rộng" (% mã tăng, trung vị, số mã có phiên trần) và "Theo ngành" (bấm để lọc). Dưới khổ xl, hai panel này nằm dưới bảng.
6. Cuối bảng: chú thích dữ liệu và "Cách tính" thu gọn.
7. **RRG theo mã** (panel dưới bảng): các mã đang trên bảng (tối đa 20, cùng bộ lọc, Free chỉ VN30), mỗi mã một điểm RS-Ratio / RS-Momentum tuần so với VN-Index, đuôi 12 tuần, màu theo góc phần tư. Tiêu đề ghi "tuần đến dd/mm". Dữ liệu tuần, tính đêm, không poll; đổi bộ lọc thì tải lại. Mã chưa đủ 116 tuần giá không có điểm.

### 4.3 Tích lũy: cùng khung với Hiệu suất

| Phần | Hiệu suất | Tích lũy |
|---|---|---|
| Hàng chính | "Tăng mạnh nhất" + khoảng thời gian | "Đang xem" + nhóm: Đủ điều kiện hộp · Thiếu 1 điều kiện (kèm số mã) |
| Tuỳ chỉnh | Mức tăng / tăng ổn định | Xếp theo số phiên (mặc định) / sát đỉnh hộp / KL hộp/trước hộp |
| Bản đồ | (không có) | Ngay dưới khung điều khiển, trên top 3: trục x số phiên trong hộp, trục y KL hộp/trước hộp, ngưỡng 1,5×; bấm chấm để mở chi tiết mã. Mã không có KL hộp/trước hộp (< 60 phiên trước hộp) không có chấm |
| Top 3 | % của kỳ, sparkline | Số phiên trong hộp, nến 70 phiên có hộp, hai đầu hộp, KL, giá, nút chuông cảnh báo |
| Bảng xếp hạng | Thanh % của kỳ | Vị trí trong hộp (thanh + %), số phiên, KL hộp/trước hộp, CMF, nút chuông |
| Bấm vào mã | Mở bàn phân tích | Mở chi tiết ngay tại chỗ (dưới thẻ top 3 hoặc dưới dòng) |
| Cột phải | Độ rộng, Theo ngành | "Tổng quan" (số mã đủ điều kiện / thiếu 1, số mã sát đỉnh hộp, số phiên TB) và "Theo ngành" (bấm để lọc) |

Không có điểm, không có nhãn Tích lũy / Phân phối, không có thứ hạng đóng băng và ▲▼ (làm tươi mỗi 30 giây).

**Chi tiết một mã:**
- một câu tóm tắt chỉ có số, ví dụ "Đi ngang 80 phiên trong hộp 38,53–42,84 (11,2%). Khối lượng gấp 2,1× so với trước hộp";
- nến 120 phiên với hộp và dấu phá vỡ hụt;
- vị trí trong hộp và checklist 4 điều kiện kèm giá trị;
- hồ sơ khối lượng theo giá ở mép phải biểu đồ nến, chung trục giá, ghi là ước tính từ nến ngày: chỉ tính các phiên của hộp (từ ngày đầu hộp đến phiên cuối); 28 khoảng giá bằng nhau trên đúng miền giá của biểu đồ; KL mỗi phiên chia đều trên [thấp, cao] theo phần giao với từng khoảng (phiên thấp = cao thì cả KL vào khoảng chứa giá đóng cửa; phiên KL 0 bỏ qua); POC là khoảng có KL lớn nhất (trùng thì khoảng thấp hơn); vùng giá trị mở rộng từ POC từng khoảng một về phía khoảng kề lớn hơn (trùng thì lên trên) đến khi ≥ 70% tổng KL; "Đóng cửa ±x%" = đóng cửa ngày cuối / giá giữa khoảng POC − 1;
- các nhịp điều chỉnh dưới biểu đồ: đỉnh nền = đỉnh (H) cao nhất trong 60 phiên trước hộp, tính cả phiên đầu hộp (trùng thì phiên muộn hơn; ít hơn 60 phiên thì tính từ phiên đầu và ghi "Nền ngắn hơn 60 phiên"); zigzag theo H/L từ đỉnh đó, ngưỡng đảo chiều 3%; mỗi nhịp là đỉnh đã xác nhận → đáy kế tiếp, độ sâu = L/H − 1, KL TB = trung bình KL từ đỉnh đến đáy gồm cả hai đầu; nhịp giảm quá 3% nhưng chưa xác nhận đáy được liệt kê là "đang chạy"; "co hẹp liên tiếp" = số nhịp liên tiếp tính đến nhịp cuối, mỗi nhịp nông hơn nhịp liền trước; "nhỏ hơn nhịp trước x/y" = số cặp nhịp nông hơn / số nhịp. Chỉ là số đo, không có nhãn hay điểm (§6);
- ô kích hoạt hai chiều: "Vượt đỉnh >" (đỉnh hộp + 1 bước giá) và "Thủng đáy <" (đáy hộp), khoảng cách còn lại của từng mức, nút "Đặt cảnh báo" (mở hộp thoại điền sẵn mức) và "Bàn phân tích".

Mã nhóm "Thiếu 1 điều kiện" mang nhãn "Thiếu 1 điều kiện".

### 4.4 Hồi & Điều chỉnh: bảng số đo

1. **Bản đồ:** trục x = giảm từ đỉnh 1Th, trục y = hồi từ đáy 1Th, chấm rỗng = downtrend (C < MA200 ∧ MA50 < MA200). Không tô vùng.
2. **Khung điều khiển:** xếp theo giảm từ đỉnh (mặc định) / độ mạnh hồi / gần hỗ trợ.
3. **Top 3** thẻ số đo: giảm từ đỉnh 1Th, hồi từ đáy 1Th, hỗ trợ gần nhất (khoảng cách theo ATR), nến 60 phiên với 2 mức swing gần giá nhất, checklist số đo (độ mạnh hồi, vị trí đóng cửa trong nến, KL so với TB20), mở bàn phân tích.
4. **Bảng số đo** (top 50, hạng 4 trở đi): Giá, 1D, giảm từ đỉnh 1T/1Th/3Th, hồi từ đáy 1T/1Th/3Th, vị trí 1Th, hỗ trợ gần nhất (đáy ×lần chạm / MA50 / MA200 · khoảng cách ATR), độ mạnh hồi (ATR, "—" khi không gần hỗ trợ), RSI14. Cột phải: "Tổng quan", "Theo ngành". Mã bị ẩn vì khoá trần/sàn được liệt kê riêng.

Đã bỏ khỏi prototype: nhãn `dip_buy` / `dead_cat` / `bounce` và cột "Nhãn", ba cột Cơ hội · Theo dõi · Cẩn trọng, panel "Đọc nhanh", lời khuyên xử lý (mua sớm nhất T+1…), vùng tô "Vùng chỉnh" / "Vùng hồi kỹ thuật", điểm Tích lũy (`accScore`, thanh điểm, sắp xếp theo điểm), nhóm Đang tích lũy / Đang phân phối, và câu "dòng tiền đang vào/ra".

### 4.5 Quy ước chung

- **Thanh lọc chung:** sàn, ngành, VN30, GTGD tối thiểu, ẩn mã khoá trần/sàn.
- **Màu:** Giá và 1D theo màu bảng giá VN (trần, tăng, tham chiếu, giảm, sàn). Kỳ dài hơn chỉ xanh / đỏ.
- **Trong phiên:** ô nhấp nháy khi đổi, render ≤ 1 lần/giây. **Không xếp lại theo từng tick.**
- **Trạng thái phiên:** trước 9:15 hiện phiên trước kèm banner; ATO/ATC hiện giá dự kiến, đánh dấu "chưa khớp"; Free trễ 15 phút.
- **Minh bạch:** mục "Cách tính" ở cuối mỗi màn; nhãn là "Tín hiệu kỹ thuật" ([10](10-analytics-methodology.md) §1, pháp lý).
- **Gói Free:** chỉ mã VN30, phần còn lại khoá.
- **Mobile:** các cột xếp chồng; bảng cuộn ngang với cột mã cố định.
- **Rỗng:** nói lý do và cách nới bộ lọc.

## 5. Kiến trúc

- **Đêm:** `py/analytics` tính mốc `C_{t−n}`, `HH/LL`, hộp, vùng hỗ trợ, độ mạnh hồi, đếm trần/sàn → bảng `mkt.screener_daily` (`db/migrations/0011_screener_daily.sql`; cột có COMMENT ghi đơn vị; MA50/MA200/RSI14/ATR14 lấy từ `indicators_daily`, không lưu lại). Chạy sau `indicators_daily` trong DAG [10](10-analytics-methodology.md) §0, ghi `model_version = SCREENER_VERSION`.
- **RRG theo mã:** `py/analytics` ghi `mkt.stock_waves` (`0019_stock_waves.sql`) trong lần chạy hằng ngày, dùng lại toán RRG của ngành ([10](10-analytics-methodology.md) §10) cho từng mã so với VN-Index. Gateway chỉ đọc qua `GET /internal/v1/screeners/performance/rrg`, cache 5 phút. [ADR 0005](adr/0005-rrg-theo-ma-tinh-dem-o-python.md).
- **Trong phiên:** Gateway (`/internal/v1/screeners/{performance,accumulation,bounce}`) ghép mốc đêm qua với snapshot realtime, **cache 5 giây** cho mọi gói, xếp hạng theo từng request. Web poll 5 giây (Hiệu suất) / 30 giây (Tích lũy, Hồi & Điều chỉnh) cho gói có realtime, 60 giây cho gói trễ, chỉ khi phiên đang chạy; **không** cập nhật theo từng tick. Không cần Kafka hay Web Worker.
- **Cảnh báo:** `alerter` nghe thay đổi nhãn sau lần chốt cuối phiên (P5, chưa làm; nút chuông hiện mở hộp thoại cảnh báo điền sẵn mức).

## 6. Kiểm định

- Dùng cổng phát hành [10](10-analytics-methodology.md) §11 (≥ 200 tín hiệu, R TB ≥ 0,3 sau phí 0,4% khứ hồi, out-of-sample không âm), không dùng ngưỡng "win rate > 55%" đứng một mình.
- `dead_cat`: đo P(r_fwd20 < 0 | nhãn) so với tỷ lệ nền toàn thị trường cùng regime.
- Mua phiên T+1, bán sớm nhất chiều T+2.
- Golden test với số tính tay cho mỗi công thức; chạy trên DB dev và đối chiếu biên độ sàn trước khi xong.

## 7. Thứ tự làm

| Bước | Nội dung |
|---|---|
| P0 | Sửa lỗi điều chỉnh giá §0.1, test tình huống chia cổ tức (xong 09/11) |
| Prototype | Menu Bộ lọc với 3 màn trong `prototype/HorseMoon.jsx`, dữ liệu giả (xong) |
| P1 | Hiệu suất (xong 09/11: `screener_daily` + Gateway + web) |
| P2 | Cột số đo Hồi & Điều chỉnh, chưa gắn nhãn (xong 09/11) |
| P3 | Tích lũy: số đo hộp xong 09/11; điểm hoãn tới khi có backtest |
| P4 | Gắn nhãn (Phân loại §3, Tích lũy/Phân phối §2) sau khi qua backtest, chưa làm |
| P5 | Cảnh báo qua `alerter`, chưa làm |

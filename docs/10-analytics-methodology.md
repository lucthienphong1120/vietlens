# 10 · Analytics Methodology: nhãn chuẩn & công thức

> Phiên bản: **v0.2** · 07/11/2026 · Trạng thái: **Đề xuất để bắt đầu code**, đã kiểm chứng trên snapshot (§12). Giá trị chuẩn của mọi ngưỡng nằm trong `packages/contracts/model-params.yaml`; analytics đọc file qua `model_params.py`. Tên tham số ghi trong ngoặc `‹…›`.
> Phạm vi: `py/analytics` (`02-architecture.md` §7). BFF chỉ đọc kết quả, riêng convergence và verdict theo preset trọng số của user được tính lại on-the-fly (§6).
> Đổi tham số hoặc công thức thì phải tăng `model_version` và qua cổng kiểm định ở §11 trước khi phát hành.
> Nhật ký rà soát v0.1 → v0.2: §13.

## 0. Quy ước chung

**Hàm dốc.** Dùng xuyên suốt tài liệu:
`ramp(x, a, b) = clamp((x − a) / (b − a), 0, 1)`. Khi `a > b` là hàm giảm (ví dụ `ramp(sl_pct, 12%, 6%)` = 1 khi SL ≤ 6%, = 0 khi SL ≥ 12%).

**Đơn vị.**
- Giá lưu trong contract là **đồng, số nguyên** (`34850`). UI hiển thị nghìn đồng với 2 chữ số thập phân (`34.85`) như snapshot hiện tại.
- Tỷ lệ lưu dạng thập phân (`0.075`), UI hiển thị `%`. Giá trị giao dịch (GTGD) tính bằng đồng, hiển thị "tỷ".

**Bước giá** (dùng khi làm tròn pivot, vùng mua, SL, TP):

| Sàn | Giá < 10.000 | 10.000 – 49.950 | ≥ 50.000 |
|---|---|---|---|
| HOSE | 10đ | 50đ | 100đ |
| HNX, UPCOM | 100đ | 100đ | 100đ |

Quy tắc làm tròn: pivot và cận dưới vùng mua làm tròn **lên**; SL làm tròn **xuống**; TP làm tròn **xuống**.

**Quy ước dấu.** `pivot_dist = (close − pivot) / pivot`. **Dương = đã vượt pivot**, âm = còn dưới pivot. Khớp với trường `pivot` của snapshot và chữ trên UI ("Vượt đỉnh nền +5.0%"). Bản v0.1 dùng dấu ngược lại.

**Thứ tự tính mỗi đêm (DAG).** Bước sau chỉ đọc kết quả của bước trước:
```
1 indicators_daily → 2 bases (phát hiện/cập nhật nền) → 3 stage + flags → 4 sector_waves (tuần, hoặc dùng bản tuần gần nhất)
→ 5 market_regime → 6 trade_plan (tạm) → 7 analysts ×6 → 8 convergence + verdict → 9 early_score → 10 ghi scores_daily
```
Trade plan tạm (bước 6) cần có trước vì nhà phân tích Rủi ro dùng khoảng SL. Nó không phụ thuộc verdict.

## 1. Bộ nhãn chuẩn (enum dùng chung web, Go, Python)

Định nghĩa một lần trong `packages/contracts/domain.yaml`. UI chỉ hiển thị `label`, code luôn dùng `key`.

**Pha ngành (`sector_phase`)**

| key | label | Điều kiện RRG | Màu |
|---|---|---|---|
| `improving` | Khởi sóng | RS-Ratio < 100, RS-Mom ≥ 100 | gold |
| `leading` | Sóng mạnh | RS-Ratio ≥ 100, RS-Mom ≥ 100 | lime |
| `weakening` | Cuối sóng | RS-Ratio ≥ 100, RS-Mom < 100 | sky |
| `lagging` | Ngoài sóng | RS-Ratio < 100, RS-Mom < 100 | coral |

**Kết luận (`verdict`)**: 5 mức. `early` Mua sớm (lime, rank 5) · `entry` Chờ điểm mua (mint, 4) · `pullback` Chờ nhịp chỉnh (gold, 3) · `watch` Quan sát (sky, 2) · `out` Đứng ngoài (coral, 1).

> Pháp lý: nhãn "Mua sớm" có thể phải đổi thành "Tín hiệu kỹ thuật: Mua sớm" sau khi luật sư duyệt (`01` §8). Khi đó chỉ đổi `label`, giữ nguyên `key`.

**Giai đoạn giá (`stage`)**: `base_early` Khởi sóng sớm (gold) · `near_pivot` Sát điểm mua (mint) · `breakout` Vừa breakout (lime) · `extended` Đã chạy xa (sky) · `sideways` Đi ngang (muted) · `weakening` Suy yếu (coral) · `downtrend` Xu hướng giảm (coral).

**Cờ phụ (`flags[]`)** đi kèm stage: `illiquid`, `restricted`, `failed_breakout`, `unconfirmed_breakout`, `short_history`, `partial_analysts`.

**Chế độ thị trường (`regime`)**: `confirmed_uptrend` Uptrend xác nhận · `uptrend_pressure` Uptrend chịu áp lực · `correction` Điều chỉnh · `downtrend` Downtrend.

**Nhà phân tích (`analyst`)**: `tech` Kỹ thuật · `fund` Cơ bản & Định giá · `flow` Dòng tiền · `macro` Vĩ mô & Ngành · `news` Tin tức · `risk` Rủi ro. Tổng hợp bởi "Trưởng phân tích".

**Nhóm điểm nhà phân tích** (để viết "6 tích cực, 0 trung lập, 0 tiêu cực"): tích cực ≥ 60 · trung lập 45–59 · tiêu cực < 45.

## 2. Vũ trụ mã & dữ liệu đầu vào

- **Vũ trụ:** cổ phiếu HOSE/HNX/UPCOM có ≥ 60 phiên. Loại ETF, chứng chỉ quỹ, chứng quyền và mã đã hủy niêm yết (nhưng **giữ trong dữ liệu backtest**, §11).
- **Lịch sử ngắn:** < 200 phiên thì bỏ điều kiện MA200 và gắn `short_history`. < 252 phiên thì `rs_rating` tính trên các kỳ có sẵn, trọng số chuẩn hóa lại; < 126 phiên thì `rs_rating = null`.
- **Thanh khoản:** `illiquid` khi GTGD TB20 < ‹`liq.min_value`› **5 tỷ** hoặc giá < ‹`liq.min_price`› **5.000đ**. Mã `illiquid` vẫn được chấm điểm, nhưng không nhận `early` và không vào Radar.
- **Hạn chế:** `restricted` khi mã thuộc diện cảnh báo, kiểm soát, hạn chế giao dịch hoặc tạm ngừng giao dịch (nguồn: CBTT của Sở). Gắn cờ này thì verdict luôn là `out` (§6).
- **Giá điều chỉnh** theo sự kiện quyền được dùng cho chỉ báo, nền, RS và backtest. Khi có sự kiện quyền mới, pivot, vùng mua, SL và TP **tính lại** trên cơ sở giá mới (không giữ số cũ).
- **BCTC point-in-time:** dữ liệu tài chính gắn với **ngày công bố**, không phải ngày kết thúc quý. Nếu không làm vậy, backtest bị look-ahead bias.
- **Intraday:** chỉ cập nhật `price`, `pivot_dist`, `vol_ratio_eff`, `stage` (tạm) và `early_score` (tạm). `verdict` và `convergence` **đóng băng tới EOD** để tránh nhảy nhãn trong phiên. Cảnh báo (F-42) đọc các trường intraday.
- **Khối lượng intraday chuẩn hóa theo thời gian:** `vol_ratio_eff = vol_lũy_kế_t / (SMA20(KL) × profile(t))`, trong đó `profile(t)` là tỷ lệ KL lũy kế trung bình 20 phiên tại cùng thời điểm trong phiên. Nếu không chuẩn hóa, mọi mã đều có KL thấp lúc 9h30.

## 3. Chỉ báo nền (`indicators_daily`)

| Trường | Công thức |
|---|---|
| `ma20/50/200` | SMA giá đóng cửa (điều chỉnh) |
| `ma50_slope10`, `ma200_slope20` | MA hôm nay / MA n phiên trước − 1 |
| `rsi14`, `atr14` | Wilder 14 |
| `vol_ratio20` | KL phiên / SMA20(KL) của **20 phiên trước** (không gồm phiên hiện tại) |
| `dryup` | SMA10(KL) / SMA50(KL) |
| `udv50` | Σ KL phiên tăng / Σ KL phiên giảm, 50 phiên |
| `rs_line` | Close / VNINDEX, chuẩn hóa = 100 tại 252 phiên trước |
| `rs_rating` | Percentile 1–99 trên toàn vũ trụ của `0,4·r63 + 0,2·r126 + 0,2·r189 + 0,2·r252` (r = lợi suất n phiên) |
| `rs_mom` | Percentile 1–99 của `ln(rs_line_t / rs_line_{t−20})`: đo **tốc độ cải thiện** sức mạnh tương đối. Snapshot lưu cặp `rs: [rs_rating, rs_mom]` |
| `beta252` | Hồi quy lợi suất ngày của mã theo VNINDEX, 252 phiên |

## 4. Nền giá, pivot và giai đoạn

### 4.1 Phát hiện nền (lưu thành bản ghi `bases`)
Nền là **đối tượng có trạng thái**, không tính lại từ đầu mỗi ngày. Nhờ vậy sau khi giá đã vượt pivot vẫn biết pivot cũ và ngày breakout.

1. **Đỉnh nền `H`:** high cao nhất tại phiên `i` với `t−65 ≤ i ≤ t−15` ‹`base.max_len`, `base.min_len`›, thỏa điều kiện chưa có high nào sau `i` vượt `high[i]`.
2. `base_len = t − i`; `base_low` = low thấp nhất sau `i`; `base_depth = (H − base_low) / H`. Nền hợp lệ khi `base_depth ≤` ‹`base.max_depth`› **35%**. Tham số tùy chọn ‹`base.prior_advance_min`› (mặc định tắt) yêu cầu đã tăng ≥ X% trước khi tạo nền.
3. `tightness = (max high − min low) / max high` của 10 phiên gần nhất.
4. `pivot = H + 1 bước giá`.
5. **Vòng đời:**
   - `forming`: chưa vượt.
   - `broken_out`: close > pivot lần đầu. Ghi `breakout_date` và `bo_vol_ratio = vol_ratio20` của phiên đó.
   - `failed`: close < pivot × (1 − ‹`bo.fail_pct`› 2%) trong ≤ 10 phiên sau breakout.
   - `invalid`: close < `base_low`.
   - Nền `broken_out` hết hiệu lực khi một nền mới hình thành.

### 4.2 Giai đoạn
Xét theo thứ tự, dừng ở điều kiện đầu tiên thỏa. `s_bo` = số phiên kể từ `breakout_date`.

| # | stage (+ cờ) | Điều kiện |
|---|---|---|
| 1 | `downtrend` | close < MA200 **và** MA50 < MA200 |
| 2 | `weakening` / `sideways` + `failed_breakout` | Nền ở trạng thái `failed`. Nếu close < MA50 thì `weakening`, ngược lại `sideways`. Cờ giữ 10 phiên |
| 3 | `base_early` | Nền hợp lệ **và** `rs_rating < 50` **và** `rs_mom ≥ 75` **và** `−15% ≤ pivot_dist ≤ +5%`: mã yếu tương đối nhưng đang cải thiện nhanh, giá quanh pivot |
| 4 | `breakout` | `0 < pivot_dist ≤ 5%` **và** `s_bo ≤ 10` **và** `bo_vol_ratio ≥ 1,4` ‹`bo.vol_min`› |
| 5 | `near_pivot` + `unconfirmed_breakout` | `0 < pivot_dist ≤ 5%` **và** `bo_vol_ratio < 1,4` (vượt nhưng thiếu khối lượng xác nhận) |
| 6 | `extended` | close > pivot **và** (`pivot_dist > 5%` **hoặc** `s_bo > 10` **hoặc** close > MA50 × 1,25) |
| 7 | `weakening` | close < MA50 **và** `ma50_slope10 < 0` |
| 8 | `near_pivot` | Nền hợp lệ **và** `−5% ≤ pivot_dist ≤ 0` |
| 9 | `sideways` | Còn lại |

Bảng phủ hết mọi trường hợp: mọi giá trị của `pivot_dist` và `s_bo` đều rơi vào đúng một dòng.

## 5. Sáu nhà phân tích (điểm 0–100)

Điểm mỗi nhà phân tích = tổng điểm thành phần, cắt về [0; 100]. Mỗi thành phần sinh một mục `rationale { code, params, impact: '+'|'−'|'0' }` để UI dựng câu từ catalog `packages/contracts/rationale-codes.yaml`, ví dụ `vol_confirm {x: 1.81}` → "Khối lượng gấp 1,81 lần TB20, xác nhận lực cầu".

**Dữ liệu thiếu:** thành phần thiếu nhận 50% điểm tối đa và gắn `missing`. Nếu thiếu ≥ 50% tổng điểm tối đa, nhà phân tích đó trả `null`, bị loại khỏi convergence (trọng số chuẩn hóa lại) và mã gắn `partial_analysts`.

### 5.1 Kỹ thuật (`tech`)
| Thành phần | Tối đa | Công thức |
|---|---|---|
| Xu hướng | 25 | close > MA50 → 10 · MA50 > MA200 → 8 · `ma200_slope20 > 0` → 7 |
| RS | 25 | 25 · max( ramp(rs_rating, 50, 95), 0,8 · ramp(rs_mom, 50, 95) ) |
| Chất lượng nền | 20 | 10 · ramp(base_depth, 35%, 10%) + 10 · ramp(tightness, 15%, 6%). Không có nền hợp lệ → 0 |
| Vị trí so với pivot | 15 | 15 khi `−5% ≤ pivot_dist ≤ +5%`; dưới đó 15·ramp(pivot_dist, −15%, −5%); trên đó 15·ramp(pivot_dist, +10%, +5%) |
| Khối lượng | 15 | Dưới pivot: 15 · ramp(dryup, 1,0, 0,6). Trên pivot: 15 · ramp(bo_vol_ratio, 1,0, 2,0) |
| Phạt quá mua | −5 | rsi14 > 80 **và** pivot_dist > +3% |

### 5.2 Cơ bản & Định giá (`fund`)
| Thành phần | Tối đa | Công thức (doanh nghiệp phi tài chính) |
|---|---|---|
| Tăng trưởng | 30 | 15 · ramp(EPS quý gần nhất YoY, 0%, 40%) + 15 · ramp(EPS TTM YoY, 0%, 30%). Chuyển từ lỗ sang lãi → tối đa thành phần đó; lỗ cả hai kỳ → 0 |
| ROE | 20 | 20 · ramp(ROE_TTM − trung vị ngành, −5 điểm %, +5 điểm %) |
| Biên lợi nhuận | 15 | 15 · ramp(Δ biên gộp quý YoY, −2 điểm %, +2 điểm %) |
| Định giá | 25 | 12,5 · ramp(percentile P/E 5 năm của chính mã, 80, 20) + 12,5 · ramp(P/E ÷ trung vị ngành − 1, +20%, −20%). EPS ≤ 0 → dùng P/B thay P/E |
| Đòn bẩy | 10 | 10 · ramp(Nợ vay / VCSH, 2,0, 0,5) |

**Ngân hàng:** Biên lợi nhuận → 15·ramp(Δ NIM YoY, −0,2, +0,2 điểm %). Đòn bẩy → 5·ramp(NPL, 3%, 1%) + 5·ramp(CASA, 15%, 35%). Định giá dùng P/B.
**Công ty chứng khoán, bảo hiểm:** định giá dùng P/B; bỏ thành phần biên lợi nhuận, dồn 15 điểm sang ROE (ROE tối đa 35).

### 5.3 Dòng tiền (`flow`)
| Thành phần | Tối đa | Công thức |
|---|---|---|
| Khối ngoại | 30 | 30 · ramp(mua ròng NN 20 phiên / GTGD 20 phiên, −5%, +5%). Room ngoại còn < 2% → 15 (trung tính, vì NN không mua thêm được) |
| Tự doanh | 20 | 20 · ramp(mua ròng tự doanh 20 phiên / GTGD 20 phiên, −3%, +3%) |
| Up/down volume | 30 | 30 · ramp(udv50, 0,8, 1,5) |
| Tỷ trọng GTGD trong ngành | 20 | 20 · ramp(tỷ trọng TB5 / tỷ trọng TB20 − 1, −20%, +20%) |

Snapshot hiện viết lý do theo cửa sổ 5 và 20 phiên. Độ dài cửa sổ là tham số ‹`flow.window_*`›; câu chữ UI đọc theo tham số.

### 5.4 Vĩ mô & Ngành (`macro`)
| Thành phần | Tối đa | Công thức |
|---|---|---|
| Pha ngành (ICB cấp 2) | 40 | leading 40 · improving 30 · weakening 15 · lagging 0 |
| Điểm sóng ngành | 30 | 0,3 · sector_score (§10) |
| Độ nhạy vĩ mô | 30 | 15 + 15 · trung bình bảng `macro_sensitivity` (ngành × yếu tố, giá trị −1…+1, analyst cập nhật hằng tháng). Chưa có bảng → 15 |

### 5.5 Tin tức (`news`)
Mỗi tin `i` có sắc thái `sᵢ ∈ [−1; 1]`, mức tác động `mᵢ ∈ {1, 2, 3}`, `decayᵢ = 0,5^(tuổi_ngày / 7)`; chỉ xét tin ≤ 30 ngày.

| Thành phần | Tối đa | Công thức |
|---|---|---|
| Sắc thái tin | 60 | 30 + 30 · tanh( Σ sᵢ·mᵢ·decayᵢ / 3 ) |
| Sự kiện doanh nghiệp | 20 | 10 + 10 (cổ tức tiền ≥ 5% hoặc thưởng cổ phiếu trong 30 ngày tới) − 10 (phát hành giá thấp hơn thị giá, gây pha loãng) |
| Giao dịch nội bộ | 20 | 10 + 10 · clamp( giá trị nội bộ mua ròng 90 ngày / (0,5% vốn hóa), −1, 1 ) |

Không có tin và không có sự kiện → 30 + 10 + 10 = **50**.

### 5.6 Rủi ro (`risk`), điểm cao = rủi ro thấp
| Thành phần | Tối đa | Công thức |
|---|---|---|
| Khoảng dừng lỗ | 30 | 30 · ramp(sl_pct, 12%, 5%), `sl_pct = (E − SL) / E` từ plan tạm. Không có plan → dùng 2·ATR14/close |
| Biến động | 20 | 20 · ramp(ATR14 / close, 5%, 2%) |
| Beta | 15 | 15 · ramp(beta252, 1,6, 0,8) |
| Rủi ro sự kiện | 20 | 20 − 10 (KQKD trong 5 phiên tới) − 10 (pha loãng sắp tới). `restricted` → 0 |
| Thanh khoản | 15 | 15 · ramp(GTGD TB20, 5 tỷ, 50 tỷ) |

> Các khoảng `ramp` ở §5 là giá trị khởi đầu, **chưa hiệu chỉnh** theo điểm nhà phân tích trong snapshot (snapshot không có dữ liệu thô). Hiệu chỉnh ở spike dữ liệu thật: mục tiêu là phân phối điểm mỗi nhà phân tích trên toàn vũ trụ có trung vị khoảng 50 và P90 khoảng 80.

## 6. Hội tụ (convergence) & kết luận

- `convergence = round( Σ wᵢ·scoreᵢ / Σ wᵢ )`, bỏ qua nhà phân tích `null`. **Mọi ngưỡng dùng giá trị đã làm tròn**, để số trên UI và kết luận luôn khớp nhau.
- **Trọng số mặc định** ‹`weights.default`›: tech **0,25** · fund **0,15** · flow **0,20** · macro **0,15** · news **0,10** · risk **0,15**. Bộ này fit từ snapshot (sai lệch TB 0,2 điểm, khớp sau làm tròn 37/39 mã). v0.1 ghi fund 0,20 và risk 0,10.
- **Preset của user:** mỗi wᵢ ∈ [0; 0,5], Σ = 1. BFF tính lại convergence và verdict từ 6 điểm, stage, flags và R:R đã lưu. Radar và danh sách "Cơ hội hôm nay" luôn dùng trọng số mặc định (để cache dùng chung).
- `agreement` = số nhà phân tích ≥ 60. `dissent` = các nhà phân tích lệch |scoreᵢ − convergence| ≥ 25, để Trưởng phân tích chỉ ra bất đồng (snapshot: trường `lead.conflict`).

**Kết luận.** Xét theo thứ tự.

| # | verdict | Điều kiện |
|---|---|---|
| 1 | `out` | `restricted` **hoặc** convergence < 45 **hoặc** stage ∈ {`weakening`, `downtrend`} **hoặc** risk < 30 |
| 2 | `early` | convergence ≥ T(regime) **và** agreement ≥ 4 **và** R:R ≥ 2,0 **và** không `illiquid`/`failed_breakout` **và** một trong ba: stage = `breakout` · stage = `near_pivot` · stage = `base_early` với `pivot_dist ≥ −2%` và `vol_ratio20 ≥ 1,3` |
| 3 | `pullback` | convergence ≥ 60 **và** stage = `extended` |
| 4 | `entry` | convergence ≥ **55** **và** stage ∈ {`base_early`, `near_pivot`, `breakout`} |
| 5 | `watch` | Còn lại |

- **Ngưỡng `early` theo regime** ‹`verdict.early_min`›: confirmed 70 · pressure 72 · correction 75 · downtrend: **không cấp `early`**.
- **Chống nhảy nhãn** ‹`verdict.hysteresis`› = 3: mã đang `early` chỉ rớt khi convergence < T − 3, hoặc khi stage/flags không còn thỏa. Không áp hysteresis cho dòng 1 (`out`).

## 7. Early Score (Radar mua sớm, 0–100)

| Thành phần | Tối đa | Công thức |
|---|---|---|
| Vị trí so với pivot | 30 | 30 khi `−3% ≤ pivot_dist ≤ +5%`; dưới đó 30·ramp(pivot_dist, −12%, −3%); trên đó 30·ramp(pivot_dist, +10%, +5%) |
| Khối lượng | 20 | max( 12·ramp(dryup, 1,0, 0,6), 20·ramp(vol_ratio_eff, 1,0, 1,8) ) |
| RS | 20 | 20 · max( ramp(rs_rating, 60, 95), ramp(rs_mom, 60, 95) ) |
| Pha ngành | 15 | improving 15 · leading 12 · weakening 4 · lagging 0 |
| Độ siết nền | 10 | 10 · ramp(tightness, 15%, 6%) |
| Regime | 5 | confirmed 5 · pressure 3 · correction 1 · downtrend 0 |

Tổng tối đa đúng 100 (v0.1 có điểm cộng +5 làm tổng vượt 100, đã bỏ).
**Điều kiện vào Radar:** stage ∈ {`base_early`, `near_pivot`, `breakout`}, không `illiquid`, `restricted` hay `failed_breakout`. Các mã khác vẫn có `early_score` để hiển thị nhưng không được xếp hạng. Radar Free = top 10 lúc EOD.

## 8. Chế độ thị trường (Market Regime): máy trạng thái

Tính trên VNINDEX mỗi EOD. Regime là **máy trạng thái có trí nhớ**, không phải bảng tra không trạng thái. Bản v0.1 để hở các trường hợp không rơi vào trạng thái nào, ví dụ breadth 45–50%.

**Đại lượng**
- **Ngày phân phối (DD):** index giảm ≥ ‹`dd.min_drop`› 0,2% với GTGD lớn hơn phiên trước. Đếm trong 25 phiên; một DD hết hiệu lực khi index đóng cửa cao hơn mức của ngày đó ≥ 5%.
- **Nỗ lực hồi phục:** ngày 1 là phiên tăng đầu tiên sau một đáy đóng cửa mới. Đóng cửa thủng đáy đó thì đếm lại từ đầu.
- **Follow-through day (FTD):** từ ngày 4 của nỗ lực hồi phục, index tăng ≥ ‹`ftd.min_gain`› 1,2% với GTGD lớn hơn phiên trước. Giá trị 1,2% phải hiệu chỉnh bằng backtest (độ biến động ngày của VNINDEX khoảng 1,1–1,3%).
- **Breadth:** % mã thuộc vũ trụ (không gồm `illiquid`) có close > MA50.
- **Thủng MA50:** close < MA50 × 0,99 trong 2 phiên liên tiếp.

**Chuyển trạng thái** (xét theo thứ tự; giữ nguyên trạng thái cũ nếu không điều kiện nào thỏa)

| Từ | Sang | Điều kiện |
|---|---|---|
| bất kỳ | `downtrend` | close < MA200 **và** MA50 < MA200 **và** breadth < 30% |
| `confirmed`, `pressure` | `correction` | DD ≥ 6 **hoặc** thủng MA50 |
| `confirmed` | `pressure` | DD ∈ [4; 5] **hoặc** breadth < 45% |
| `pressure` | `confirmed` | DD ≤ 3 **và** breadth ≥ 50% **và** close > MA50 (khoảng 45–50% của breadth là vùng trễ) |
| `correction` | `confirmed` | Có FTD |
| `downtrend` | `pressure` | Có FTD (thoát downtrend phải qua trạng thái "chịu áp lực" trước) |
| `confirmed`, `pressure` sau FTD | `correction` | Close thủng đáy của nỗ lực hồi phục đã sinh ra FTD (FTD thất bại) |

**Tỷ trọng khuyến nghị**

| Trạng thái | Khoảng `[lo; hi]` | Hệ số rủi ro `regime_mult` (§9) |
|---|---|---|
| `confirmed_uptrend` | 80–100% | 1,0 |
| `uptrend_pressure` | 40–60% | 0,75 |
| `correction` | 10–30% | 0,5 |
| `downtrend` | 0–10% | 0 |

`exposure_pct = clamp( lo + (hi − lo)·ramp(breadth, 40%, 80%) − 5%·max(0, DD − 1), lo, hi )`, làm tròn tới 5%.
Ví dụ: prototype có breadth 62%, DD 2 → 80 + 20·0,55 − 5 = 86 → **85%** (prototype ghi 80%, chênh do làm tròn mock).
`rationale` lưu 3 lý do cho panel Regime: breadth · DD/25 · khối ngoại 5 phiên. Câu "dưới ngưỡng cảnh báo N" lấy N = 4 (ngưỡng vào `pressure`); prototype đang ghi 5.

## 9. Kế hoạch giao dịch (trade plan)

Chỉ sinh cho stage ∈ {`base_early`, `near_pivot`, `breakout`, `extended`}. Các stage khác trả `plan: null`; UI hiển thị "Chưa có kế hoạch: mã đang ở giai đoạn …". Snapshot hiện có plan cho cả mã Suy yếu/Xu hướng giảm, đây là chênh lệch cần sửa ở fixture và `StockDetail` (§12).

| Trường | Công thức |
|---|---|
| Vùng mua `[lo; hi]` | `breakout`: [pivot; pivot × 1,05] · `near_pivot`: [pivot; pivot × 1,03] · `base_early`: [pivot × 0,98; pivot × 1,03] · `extended`: [MA20 − 0,5·ATR14; MA20 + 0,5·ATR14] |
| Điểm kích hoạt `trig` | `near_pivot`, `base_early`: lo × 1,01 (mua khi vượt pivot) · còn lại: lo |
| Giá tham chiếu `E` | `clamp(close, trig, hi)`: giá thực tế có thể mua lúc này, hoặc mức kích hoạt nếu chưa tới |
| Dừng lỗ `SL` | `SL₀ = max(low thấp nhất 10 phiên − 1 bước giá, E − 1,5·ATR14)`; sau đó `SL = clamp(SL₀, E·(1 − max_pct), E·(1 − 3%))` ‹`sl.max_pct`, `sl.min_pct`›; `max_pct` = **10%** với `base_early` (nền của mã đang cải thiện thường rộng hơn), **8%** với các stage còn lại (khớp snapshot). Làm tròn xuống theo bước giá |
| `R` | E − SL |
| TP1 / TP2 | `E + k₁·R` / `E + k₂·R`. `k` theo stage: breakout, near_pivot 2,5 / 4,0 · base_early 3,0 / 4,5 · extended 1,5 / 3,0 (fit từ snapshot). Nếu kháng cự gần nhất (high 252 phiên > E) nằm trong (E + 1,5R; TP1) thì TP1 = kháng cự |
| R:R | (TP1 − E) / R, hiển thị `1 : 2,50` |
| % trên UI | **Mọi %** (SL, TP1, TP2) tính so với **E**. Snapshot đang tính SL so với E nhưng TP so với điểm giữa vùng mua, không nhất quán |
| Tỷ trọng gợi ý | `w = min( risk_pct × regime_mult / sl_pct, max_position_pct )`; mặc định `risk_pct` = 1% vốn, `max_position_pct` = 20%. Khớp snapshot: SSI 1% / 7,5% = 13% |
| Ràng buộc danh mục | Σ tỷ trọng các vị thế ≤ `exposure_pct` của regime. Ràng buộc này áp ở trang Chiến lược/Danh mục (cảnh báo khi vượt), **không** cắt tỷ trọng từng mã. v0.1 cắt theo `exposure/max_positions`, sẽ làm mọi mã về 10% |
| Số cổ phiếu | `floor( vốn × w / E / 100 ) × 100` (lô 100, E tính bằng đồng) |

Free nhận `trade_plan: { locked: true }`, không có số (`01` §4.3).

## 10. Sóng ngành (RRG)

- **Chỉ số ngành:** theo ICB cấp 1–3, trọng số vốn hóa free-float (nếu thiếu thì dùng GTGD TB20), tính lại trọng số mỗi phiên; chỉ lưu các mốc **tuần** (phiên cuối tuần). Trần 15% được áp khi khả thi; nếu nhóm đang có giá có ít mã đến mức `n × 15% ≤ 100%`, code chia đều nên tỷ trọng có thể vượt 15%. Ngành có < 5 mã thì gộp lên cấp cha.
- `RS_t = 100 · I_ngành / I_VNINDEX`.
- `x_t = 100 · RS_t / SMA10(RS)_t`; **RS-Ratio** = `100 + 10 · z₅₂(x_t)`, với z-score tính trên 52 tuần.
- **RS-Mom** = `100 + 10 · z₅₂( ROC₄(RS-Ratio) )`.
- **Pha:** theo góc phần tư (§1), với vùng trễ ±0,5 điểm quanh mốc 100: chỉ đổi pha khi vượt qua 100,5 hoặc xuống dưới 99,5.
- **RRG theo mã:** cùng công thức, thay chỉ số ngành bằng giá đóng cửa tuần của mã (`pipeline._stock_waves`, bảng `mkt.stock_waves`, 12 tuần gần nhất). RS-Mom là z-score của ROC của z-score nên cần ≥ 116 tuần giá; mã ngắn hơn không có dòng.
- **Đuôi:** lưu 12 tuần; Free không có đuôi, Pro xem 4 tuần, Max xem 12 tuần.
- **Điểm sóng ngành (0–100)** = `25·ramp(RS-Ratio, 90, 110) + 50·ramp(RS-Mom, 94, 106) + 15·breadth50_ngành + 10·ramp(tỷ trọng GTGD TB5 / TB20 − 1, −20%, +20%)`.
  Động lượng được trọng số cao nhất để ngành vừa *Khởi sóng* xếp trên ngành *Cuối sóng*, đúng định vị "thấy sóng trước đám đông". Hồi quy trên snapshot cho hệ số động lượng gấp ~4 lần RS. v0.1 không định nghĩa `norm()` và đặt RS nặng hơn động lượng (40/30), nên ngành Cuối sóng như Cảng biển bị chấm cao hơn snapshot.

## 11. Kiểm định & phát hành mô hình

- **Dữ liệu:** 2015 đến nay, **gồm cả mã đã hủy niêm yết** (tránh survivorship bias), BCTC point-in-time (§2).
- **Khớp lệnh mô phỏng:**
  - Tín hiệu EOD ngày T được mua ở phiên T+1, giá = max(open, trig) nếu high ≥ trig.
  - Bỏ lệnh nếu mở cửa ở giá trần mà không còn dư bán.
  - Bán sớm nhất phiên chiều T+2 (chu kỳ thanh toán).
  - SL/TP khớp ở giá chạm đầu tiên; nếu gap qua mức thì khớp ở giá open.
- **Chi phí:** phí mua 0,15% + phí bán 0,15% + thuế bán 0,1% = **0,4% khứ hồi**, cộng trượt giá 0,1% mỗi chiều. v0.1 ghi "0,25% hai chiều", thấp hơn thực tế.
- **Walk-forward:** tối ưu tham số trên cửa sổ trượt 5 năm, kiểm tra trên năm kế tiếp. Giữ riêng 2 năm gần nhất làm out-of-sample cuối cùng, không dùng để chỉnh tham số.
- **Danh mục nhân tố:** backtest danh mục theo nhân tố (không phải tín hiệu `early`) dùng fold 3 năm/1 năm tính bằng phiên, có embargo và hold-out 2 năm; xem §16.7 và lý do lệch khỏi dòng trên ở §16.9.
- **Báo cáo tín hiệu `early`:** số tín hiệu, win-rate, R trung bình, MDD, thời gian giữ, phân theo regime, pha ngành và stage.
- **Cổng phát hành** (thay quy tắc v0.1 vốn chỉ chặn khi kém hơn *cả hai* nửa dữ liệu). Phải đạt tất cả:
  1. ≥ 200 tín hiệu trong giai đoạn kiểm tra.
  2. R trung bình ≥ 0,3 sau chi phí.
  3. Không kém version cũ quá 0,05R ở **bất kỳ** nửa dữ liệu nào.
  4. Out-of-sample không âm.
- **Quy tắc `backtest.py` chốt thêm** (đặc tả trên chưa nói rõ; module thuần; runner trên DB là `backtest_runner.py`, lệnh `hm-analytics backtest --rule …`):
  - "T+1" là nến kế tiếp của chính mã đó. Không có nến ngày T hoặc không có nến sau đó thì bỏ lệnh.
  - Khoá trần: nến vào lệnh có open ≥ giá trần và high = low. Kiểm tra trước điều kiện chạm trig.
  - Chỉ xét thoát lệnh từ T+2. Một nến chạm cả SL và TP thì coi như chạm SL trước.
  - Không chạm SL/TP thì bán ở giá đóng cửa sau 20 phiên (tham số `max_hold`). Chốt toàn bộ ở TP1.
  - Hết dữ liệu giữa chừng thì đóng lệnh ở giá đóng cửa cuối cùng, vẫn tính vào thống kê.
  - `ret = exit·(1 − 0,1%)·(1 − 0,4%) / (entry·(1 + 0,1%)) − 1`; `R = ret / ((entry − SL) / entry)`. Lệnh thắng khi R > 0.
  - Đường vốn: chia đều cho các lệnh đang mở mỗi ngày, không có lệnh thì là tiền mặt (lợi suất 0). Không dùng tỷ trọng §9. Mã đang giữ mà không có nến trong ngày vẫn giữ tỷ trọng, lợi suất ngày đó là 0.
  - Runner: chỉ vào lệnh ở ngày quy tắc chuyển từ sai sang đúng so với phiên liền trước (không có dòng điểm phiên đó thì coi là sai); phiên đầu tiên được nạp không bao giờ là tín hiệu.
  - Runner: "T+1" theo lịch VNINDEX. Mã không có nến ở phiên kế tiếp thì bỏ lệnh (`no_next_session`); với lệnh mua khi giá vượt trig, nến đó có khối lượng 0 cũng bỏ (`no_volume`), còn lệnh chờ mua thì bỏ qua phiên không có khối lượng và chờ tiếp.
  - Runner: mặc định bỏ dòng điểm có cờ `illiquid` (`--include-illiquid` để giữ). Với plan kiểu breakout (lệnh mua khi giá vượt trig), phiên kế tiếp mở cửa cao hơn cận trên vùng mua thì bỏ lệnh (`above_zone`).
  - Runner: plan mua khi hồi về (stage `extended`) là lệnh chờ mua ở giá vào lệnh của plan (giá đóng cửa kẹp vào vùng mua; thường là cận trên vùng), treo tối đa 5 phiên từ T+1 (`--limit-days`). Phiên đầu tiên có khối lượng > 0 và giá thấp nhất ≤ giá chờ thì khớp ở min(open, giá chờ); hết hạn chưa khớp thì bỏ (`no_fill`); giá khớp ≤ SL thì bỏ (`below_stop`). R của lệnh chờ tính trên rủi ro dự kiến (giá chờ − SL) / giá chờ, không tính trên khoảng cách từ giá khớp tới SL.
  - Runner: mọi lệnh (kể cả lệnh mua khi giá vượt trig) đo R theo rủi ro dự kiến của plan, (giá vào lệnh của plan − SL) / giá vào lệnh của plan, vì tỷ trọng được tính từ plan. Lệnh khớp thấp hơn giá vào lệnh dự kiến rồi dính SL vì vậy lỗ ít hơn 1R.
  - Runner: báo cáo in bảng theo năm, theo stage, theo regime, và một dòng cổng phát hành lấy 2 năm điểm số gần nhất làm giai đoạn giữ riêng (chỉ khi dữ liệu dài hơn 2 năm). Đây là phép tách cố định, chưa phải walk-forward có tối ưu tham số. Không xét thoát lệnh trong phiên khớp, nên phiên vừa chạm giá chờ vừa thủng SL cho kết quả hơi lạc quan.
  - Runner: mỗi mã giữ tối đa một vị thế; tín hiệu rơi vào khoảng từ ngày tín hiệu của lệnh trước đến ngày thoát của nó bị bỏ (`in_position`).
  - Walk-forward trượt mỗi lần đúng bằng độ dài cửa sổ kiểm tra, nên các cửa sổ kiểm tra không chồng nhau.
  - `max_hold` < 1, sàn không thuộc HOSE/HNX/UPCOM hoặc khoá `params` lạ đều báo lỗi thay vì dùng mặc định.
  - Sharpe = trung bình / độ lệch chuẩn (ddof = 1) của lợi suất ngày × √252, lãi suất phi rủi ro 0. MDD đo từ vốn ban đầu 1.
  - Turnover = ½·Σ|Δ trọng số| mỗi ngày (kể cả tiền mặt, tính cả bước vào lệnh đầu và ra lệnh cuối), chia số ngày, nhân 252.
  - Cổng phát hành chia hai nửa tại điểm giữa ngày tín hiệu sớm nhất và muộn nhất. Nửa nào thiếu lệnh ở một bên thì bỏ qua; chưa có version cũ thì tiêu chí 3 đạt; out-of-sample không có lệnh thì trượt.
- **Thống kê công khai** (KPI "Chất lượng tín hiệu", `01` §7): hiệu quả của `early`, `entry`, `pullback` ở trang Hiệu suất tín hiệu, tính lại mỗi sáng Chủ nhật bằng runner trên với tham số mặc định (`verdict_perf.py`, bảng `mkt.verdict_performance`). Kết quả xấu cũng hiện.
  - `hm-analytics verdicts fill` (mỗi đêm): chấm tối đa 30 phiên cũ còn thiếu, từ phiên cũ nhất trở đi vì kết luận phụ thuộc phiên trước. Phạm vi từ 01/2023, sau 252 phiên VNINDEX đầu; 10 phiên mới nhất để job hằng ngày lo. RAM trống dưới 600 MB, hoặc RAM cộng swap dưới 1.600 MB, thì bỏ đêm đó.
  - Ba lần liền không tiến thêm phiên nào thì ngừng (`--force` để chạy lại). Khi đó, hoặc sau 14 ngày không có lần nào thành công, trạng thái là `stalled`: trang hiện số của đoạn điểm liền mạch gần nhất.
  - `hm-analytics verdicts publish` (mỗi tuần): chỉ tính trên đoạn điểm liền mạch tới phiên mới nhất. Đang nạp (`filling`) thì Gateway không gửi số ra ngoài. Đã từng đủ mà có lỗ hổng mới thì giữ kết quả cũ cho tới khi lấp xong.
  - Dưới 200 lệnh hoặc dưới 2 năm điểm thì gắn nhãn "chưa đủ dữ liệu để kết luận".
- **Golden test:** 39 mã trong `apps/web/src/data/stocks.json`, kiểm stage + verdict + convergence (±1 điểm) + plan (k, %SL, tỷ trọng). Có chênh lệch thì analyst phải xác nhận.

## 12. Đối chiếu với snapshot (`apps/web/src/data`, 05/11/2026)

| Hạng mục | v0.1 | v0.2 |
|---|---|---|
| Verdict (39 mã, dùng stage có sẵn) | Lệch **12/39**: 7 mã Khởi sóng sớm, MBB, NLG bị hạ thành `entry`; GMD thành `watch`; VHM, PDR, PLX thành `out` vì trọng số | **39/39** |
| Stage (21 mã có pivot) | Khởi sóng sớm định nghĩa "dưới pivot 5–15%", trái với snapshot (giá trên pivot 0,2–4,3%, RS 14–29, rs_mom 76–99) | **21/21** |
| Convergence | Sai lệch TB 1,1, tối đa 2,7 điểm | Sai lệch TB 0,2, tối đa 0,5; khớp sau làm tròn 37/39 |
| Tỷ trọng gợi ý | Cắt về 10% cho mọi mã | Khớp: 1% / sl_pct (SSI 13%, KBC 10%, VCI 15%) |
| Khoảng SL so với E | Không kẹp theo E | Khớp: 6,7–8,0% (breakout, near_pivot, extended), 7,8–10% (base_early) |
| TP | 2R / 3,5R | Khớp k theo stage |
| Điểm ngành | Sai lệch lớn với ngành Cuối sóng | Thứ tự khớp; mức điểm sẽ hiệu chỉnh khi có breadth/GTGD thật |

**Chênh lệch giữ lại có chủ đích** (cần sửa fixture/UI, không sửa công thức):
1. Snapshot có plan cho mã `sideways`/`weakening`/`downtrend` (v0.2: `plan: null`).
2. % TP trong snapshot tính so với điểm giữa vùng mua (v0.2: so với E).
3. E của `base_early` trong snapshot chưa tái tạo được chính xác (ví dụ HPG 26,94, công thức cho 27,35). Chấp nhận vì đây là dữ liệu mock.
4. Prototype ghi tỷ trọng 80% và "ngưỡng cảnh báo 5"; công thức cho 85% và ngưỡng 4.

## 13. Nhật ký rà soát v0.1 → v0.2

| # | Mức | Vấn đề ở v0.1 | Sửa ở v0.2 |
|---|---|---|---|
| 1 | Cao | Bảng stage hở: mã vượt pivot ≤ 5% ở phiên thứ 6–10, hoặc vượt mà KL < 1,4×, rơi xuống `sideways` | Cửa sổ breakout 10 phiên; thêm `unconfirmed_breakout`; chứng minh phủ kín (§4.2) |
| 2 | Cao | Breakout thất bại (đóng cửa quay lại dưới pivot) vẫn có thể thành `near_pivot` → `early` | Vòng đời nền + cờ `failed_breakout` (§4.1) |
| 3 | Cao | Định nghĩa `base_early` trái với dữ liệu, khiến 7/19 mã Mua sớm bị hạ nhãn | Định nghĩa lại theo rs_rating thấp + rs_mom cao + quanh pivot |
| 4 | Cao | Regime là bảng tra không trạng thái, hở khoảng breadth 45–50% và trường hợp chưa từng có FTD | Máy trạng thái có vùng trễ (§8) |
| 5 | Cao | Tỷ trọng bị cắt theo `exposure/max_positions` (10% cho mọi mã), không khớp snapshot | Regime giảm `risk_pct` và giới hạn tổng danh mục (§9) |
| 6 | Cao | Thiếu thứ tự tính: Rủi ro cần SL, nhưng plan lại đi sau verdict | DAG ở §0 |
| 7 | TB | Dấu `distance_to_pivot` ngược với snapshot và UI | `pivot_dist` dương = đã vượt (§0) |
| 8 | TB | SL "không sâu hơn 8% dưới cận dưới vùng mua" có thể thành 12–13% so với giá mua | Kẹp SL trong 3–8% so với E (10% cho `base_early`) |
| 9 | TB | E = cận trên vùng mua khiến plan bi quan với mã chưa tới pivot | E = clamp(close, trig, hi) |
| 10 | TB | Early Score tối đa 105 | Bỏ điểm cộng; tổng đúng 100 |
| 11 | TB | Early Score và Kỹ thuật cho 0 điểm RS với mã đang cải thiện (rs_rating thấp) | Thêm `rs_mom` vào thành phần RS |
| 12 | TB | KL intraday không chuẩn hóa theo thời điểm trong phiên | `vol_ratio_eff` (§2) |
| 13 | TB | Thành phần nhà phân tích chỉ mô tả bằng lời ("tuyến tính", "được điểm") | Công thức `ramp` đầy đủ (§5) |
| 14 | TB | Mã bị cảnh báo/kiểm soát chỉ bị trừ điểm | Cổng cứng `restricted` → `out` |
| 15 | TB | Backtest: chi phí thấp, không xử lý trần/sàn, survivorship bias, BCTC look-ahead, cổng phát hành quá lỏng | §11 |
| 16 | Thấp | Thiếu đơn vị giá, bước giá, quy tắc làm tròn | §0 |
| 17 | Thấp | Ngưỡng `entry` 60 làm GMD (59) thành `watch`; trọng số không khớp snapshot | Ngưỡng 55; trọng số fit (§6) |
| 18 | Thấp | Verdict có thể nhảy qua lại quanh ngưỡng mỗi ngày | Hysteresis 3 điểm, verdict đóng băng trong phiên |
| 19 | Thấp | Header tham chiếu "§9" cho backtest (thực ra là §11) | Đã sửa |

## 14. Ghi chú triển khai (WS-B, 08/11/2026)

Mã nguồn: `services/py/analytics` (`pipeline.py` chạy DAG §0, `db.py` đọc/ghi Postgres bằng role `hm_analytics`). Công thức giữ nguyên v0.2, `model_version = 0.2.0`. Các điểm doc chưa nói rõ được chốt như sau:

| # | Chủ đề | Cách làm |
|---|---|---|
| 1 | Trạng thái nền và regime | Không lưu trạng thái giữa các đêm. Mỗi lần chạy phát lại vòng đời nền (§4.1) từ 300 phiên trước cửa sổ và máy trạng thái regime (§8) trên toàn bộ lịch sử VNINDEX nạp được (từ 01/2019) |
| 2 | Thiếu dữ liệu | Theo §5: thành phần thiếu nhận 50% và ghi trong `rationale.analysts[].points` ("Chưa có dữ liệu: …"). Nhà phân tích thiếu ≥ 50% có `score = null` và mã gắn `partial_analysts`. Các nguồn chưa có ở MVP luôn tính là thiếu: biên lợi nhuận/NIM, NPL/CASA, giao dịch nội bộ, lịch công bố KQKD. Bảng `macro_sensitivity` chưa có nên thành phần độ nhạy vĩ mô = 15 (đúng §5.4). Cửa sổ dòng tiền 5/20 phiên chỉ được cộng khi đủ mọi ngày và mọi giá trị; thiếu một ngày hoặc có `NaN` thì thành phần đó được đánh dấu thiếu, không coi phần thiếu là 0 |
| 3 | Không có VNINDEX | `rs_mom`, `beta252`, regime, sóng ngành để trống; điểm `early` không được cấp (không biết T(regime)); tỷ trọng gợi ý trong `plan` hiện "—". Job ghi lỗi vào `ingestion_runs` và trả mã 1 |
| 4 | Tăng trưởng EPS | Ingest lưu EPS và `eps_yoy` dạng TTM, nên `eps_yoy` cho thành phần "EPS TTM YoY"; "EPS quý gần nhất YoY" tính là thiếu tới khi có chuỗi EPS quý. Lỗ → lãi xét trên EPS TTM cùng kỳ năm trước |
| 5 | BCTC point-in-time | Dùng `ratios_quarterly.published_at` (0005); không có thì lấy ngày cuối quý + 45 ngày. Trung vị ngành (ROE, P/E, P/B) lấy theo ICB cấp 2, cần ≥ 3 mã |
| 6 | Chỉ số ngành | ICB cấp 1–3, trọng số vốn hóa free-float (`shares_out × free_float × giá`), tính lại mỗi phiên trên các mã có giá. Khi thiếu `shares_out`/`free_float` thì dùng GTGD TB20 làm trọng số. Trần 15% chỉ khả thi nếu nhóm có ít nhất 7 mã đang được định giá; nếu không, `cap_weights` chia đều và tỷ trọng vượt trần. Ngành dưới 5 mã không có dòng riêng (ngành cha đã bao gồm). Cơ sở 100 tại phiên đầu tiên từ 01/2019 |
| 7 | Tuần RRG | Mốc tuần là phiên cuối mỗi tuần; tuần đang mở dùng ngày chạy và chỉ giữ một dòng (dòng của ngày chạy trước trong cùng tuần bị thay). Lưu 104 tuần gần nhất. Với công thức z-score §10, ngành tăng đều nhiều tuần sẽ có RS-Mom quay về dưới 100 trong khi RS-Ratio còn trên 100 (pha Cuối sóng); đây là hành vi của công thức, không phải lỗi |
| 8 | Breadth | Regime dùng % mã thanh khoản (không `illiquid`) trên MA50. `market_breadth.above_ma50` tính trên mọi mã có MA50. Trần/sàn theo biên độ HOSE 7%, HNX 10%, UPCOM 15% so với giá đóng cửa phiên trước, làm tròn theo bước giá |
| 8b | GTGD lịch sử | Ingest để trống `ohlcv_daily.value` của cổ phiếu khi số của VCI lệch đơn vị. Tỷ lệ nến có `value` khác NULL theo năm: 0% (2020–21), 6% (2022), 19% (2023), 42% (2024), 78% (2025), 83% (2026). Khi trống, GTGD = giá đóng cửa × khối lượng (cùng là số đã điều chỉnh) |
| 8c | Rủi ro sự kiện | Tách 10 (không công bố KQKD trong 5 phiên tới) + 10 (không pha loãng sắp tới). Chưa có lịch KQKD nên nửa đầu luôn tính là thiếu (5 điểm) |
| 9 | Vũ trụ | Mã 3 ký tự, không phải ETF/chứng chỉ quỹ, ≥ 60 phiên. `restricted` = `symbols.status ≠ 'listed'` cho tới khi có danh sách cảnh báo/kiểm soát của Sở. Job `symbols` đặt `status = 'delisted'` và `delisted_at` cho mã đã lưu mà VCI không còn trả (§15.1), nên các mã này cũng bị gắn `restricted` |
| 10 | Đơn vị đầu ra | `scores_daily.pivot_dist` theo % (2,74 = +2,74%), `rs_ratio`/`rs_momentum` của mã = cặp `[rs_rating, rs_mom]` (percentile 1–99), `market_regime.breadth` và `sector_waves.share` theo %. Ghi chú cột trong `0006_analytics.sql` |
| 11 | Rationale | Câu chữ sinh bằng quy tắc từ số liệu, không dùng LLM (`rationale.py`). Chỉ ghi cho ngày chạy; backfill không xóa rationale đã có của các ngày cũ |
| 12 | Tín hiệu | `mkt.signals` loại `breakout` (phiên đầu tiên đóng cửa trên pivot, `confirmed` khi KL ≥ 1,4×) và `verdict_change`; `payload.source = 'analytics'`. Chạy lại thì thay tín hiệu của chính job trong cửa sổ |

Chạy với `--symbols` chỉ ghi `indicators_daily`, `scores_daily` và tín hiệu của các mã đó; các bảng toàn thị trường (regime, breadth, brief, sóng ngành) và `screener_daily` chỉ ghi ở lần chạy đủ vũ trụ. Thiếu một phiên VNINDEX thì chỉ số được giữ giá phiên trước khi tính RRG.

Chạy: `task analytics:daily` (ngày mới nhất), `task analytics:daily -- --date 2026-11-06 --symbols HPG,FPT`, `task analytics:backfill` (260 phiên).

## 15. Thư viện nhân tố (factor library)

Ghi chú: Factor Lab (`/dashboard/factor-lab`) và `/dashboard/hieu-suat-tin-hieu` trên web hiển thị dữ liệu của §15–18 qua Gateway; xem `docs/11-web-as-built.md` §2.

Mã nguồn: `panel.py` (bảng point-in-time), `factor_dsl.py`, `factor_ops.py`, `factor_library.py`, `factor_eval.py`; bảng `mkt.factors`, `mkt.factor_metrics`, `mkt.factor_ic_daily` (`0013_factors.sql`). Phiên bản `FACTORS_VERSION = "1.1.0"` (`__init__.py`; 1.0.0 dùng ngưỡng của bài báo, 1.1.0 dùng ngưỡng hiệu chỉnh ở §15.3), tăng khi đổi toán tử, panel hoặc công thức chỉ số (§11). Phương pháp theo Algorithm 1 của AlphaCrafter (arXiv 2605.05580); công thức hạt giống lấy từ Qlib Alpha158 (MIT). Nhân tố **không bao giờ** đọc `scores_daily` hay `indicators_daily`.

### 15.1 Panel point-in-time (`panel.py`)

| Chủ đề | Quy tắc |
|---|---|
| Trường | `open high low close volume value vwap fnet pe pb roe roa eps_yoy rev_yoy debt_equity`. `value` = `ohlcv_daily.value`, hoặc close × volume khi NULL. `vwap` = (high + low + close) / 3 (giá điển hình), vì `value / volume` là số danh nghĩa còn giá là số đã điều chỉnh. `fnet` = `foreign_net_val` (đồng), thiếu ngày là NaN, không bao giờ là 0 |
| Ngày có hiệu lực của BCTC | `published_at` nếu khác NULL, không sớm hơn ngày cuối quý và năm > 1970; ngược lại ngày cuối quý + 45 ngày (Q1–Q3) hoặc + 90 ngày (Q4). Kỳ phải có dạng `YYYYQn`, sai dạng thì báo lỗi |
| Dòng nào tính tại ngày t | Dòng có kỳ cao nhất trong các dòng đã có hiệu lực. Trường NULL của dòng đó giữ NaN, không lùi về quý cũ. Giá trị được giữ tiếp (forward-fill) và **không có trần số ngày cũ**: doanh nghiệp ngừng công bố vẫn giữ tỷ số cuối |
| Có hiệu lực | Từ phiên đầu tiên **sau** ngày có hiệu lực (VCI không cho giờ công bố, công bố trong ngày có thể sau giờ đóng cửa) |
| Lưới ngày | Các phiên có ≥ `MIN_SESSION_BARS = 100` cổ phiếu có nến. VNINDEX không làm lịch (có 5 ngày giao dịch thật không có nến VNINDEX); `bench` là NaN ở các ngày đó. Nến thiếu là NaN, nến khối lượng 0 giữ nguyên; cửa sổ chứa ngày thiếu cho NaN |
| Vũ trụ tại t | Mã `eligible()` (§2), có nến với KL > 0, GTGD TB20 ≥ 5 tỷ (tính trên nến của chính mã, như `indicators.value20`) và giá đóng cửa ≥ 5.000đ. Không lọc theo `symbols.status`, nên mã đã hủy niêm yết vẫn có mặt ở các ngày còn giao dịch |

**Survivorship (còn lại).** Từ 11/2026 job `symbols` chuyển mã VCI không còn trả sang `status = 'delisted'` kèm `delisted_at` thay vì quên (chỉ ở lần chạy đủ vũ trụ, không phải `--symbols`/dry-run; mã xuất hiện lại về `listed`; dừng với lỗi nếu > 5% mã `listed` biến mất cùng lúc). Các mã VCI đã bỏ **trước** đó (FLC, ROS, AMD, GAB, HAI, KLF, …) không có trong DB, nên mẫu 2016–2026 vẫn lệch lên; mỗi báo cáo in cảnh báo này. Giá là giá đã điều chỉnh lùi theo lần tải gần nhất, nên mức giá, KL và `value20` trước ~08/2024 là xấp xỉ.

### 15.2 DSL nhân tố (`factor_dsl.py`, `factor_ops.py`)

- **Cú pháp** (chỉ ASCII): số, `$trường`, `tên(đối số)`, `+ - * / > <`, dấu `-` đơn ngôi, ngoặc. `×`, `÷`, `−` không được chấp nhận. Ưu tiên: `>` `<` thấp nhất, rồi `+ -`, rồi `* /`, rồi `-` đơn ngôi. `>` `<` cho 1.0/0.0, NaN nếu một vế NaN.
- **Giới hạn phân tích cú pháp:** biểu thức tối đa 4.000 ký tự; cây cú pháp (không tính ngoặc) tối đa 128 nút và sâu 32 tầng; số viết thẳng phải hữu hạn và chỉ gồm chữ số ASCII; dạng chuẩn `canonical()` của mọi cây được chấp nhận luôn phân tích lại được ra đúng cây đó.
- **Cửa sổ** là số nguyên viết thẳng trong biểu thức, 1 ≤ n ≤ 250 (`ts_std`, `ts_rank`, `ts_slope`, `ts_rsquare`, `ts_resi`, `ts_quantile`, `ts_corr`: n ≥ 2); `q` của `ts_quantile` thuộc (0, 1). `-` trước số hạng được gộp vào số, nên `ref($close, -1)` bị từ chối khi phân tích cú pháp ("window must be ≥ 1"): không biểu thức nào nhìn được tương lai.
- **Toán tử:** `ref delta ts_mean ts_sum ts_max ts_min ts_argmax ts_argmin ts_std` (ddof = 1) `ts_rank` (phần trăm hạng của giá trị cuối trong cửa sổ, ties lấy trung bình) `ts_quantile` (nội suy tuyến tính) `ts_slope ts_rsquare ts_resi` (OLS theo x = 1..n) `ts_corr log abs sign greater less`, và `rank` (hạng r/n theo mặt cắt trong vũ trụ, ties lấy trung bình), `zscore` (ddof = 0, trong vũ trụ). `ts_argmax`/`ts_argmin` đếm từ 1 tính từ phần tử cũ nhất.
- **Khởi động nghiêm ngặt:** NaN cho đến khi cửa sổ đầy, và NaN nếu bất kỳ đầu vào nào trong cửa sổ là NaN (Qlib dùng `min_periods=1`). `log` với giá trị ≤ 0, chia cho 0, phương sai 0 (corr, R², zscore) cho NaN (std của cửa sổ hằng là 0, không phải NaN); mọi ±inf thành NaN.
- **Hạt giống** (`SEEDS`, 170 nhân tố): 158 nhân tố Alpha158 (9 KBAR, 4 giá, 29 họ cuộn × cửa sổ 5/10/20/30/60), `FNET5/20/60` = `ts_sum($fnet, d) / ts_sum($value, d)`, `EP = 1/$pe`, `BP = 1/$pb`, `ROE`, `ROA`, `EPSG`, `REVG`, `LEV`, cùng hai nhân tố đối chứng `REV5` và `MOM60`.
- **NTED** (đa dạng): khoảng cách chỉnh sửa cây Zhang–Shasha, chi phí đơn vị, chia cho |T1| + |T2| nên thuộc [0, 1]; nhãn nút là tên toán tử, `$trường` hoặc số. Báo cáo in trung bình theo cặp.

### 15.3 Nhãn và chỉ số (`factor_eval.py`)

- **Nhãn** kỳ hạn h ∈ {5, 10, 20}: `close[t+1+h] / close[t+1] − 1`, tính từ giá đóng cửa t+1 (giá mua được đầu tiên). NaN nếu t+1 không có nến hoặc KL = 0, hoặc t+1+h không có nến / vượt panel.
- Mỗi ngày t: mặt cắt = ô trong vũ trụ có cả nhân tố và nhãn hữu hạn; chỉ tính ngày có n ≥ `MIN_CROSS_SECTION = 30`. IC_t = Pearson, RankIC_t = Spearman (ties trung bình).

| Chỉ số | Công thức |
|---|---|
| IC, RankIC | trung bình IC_t, RankIC_t trên các ngày được tính |
| ICIR, RankICIR | trung bình / độ lệch chuẩn (ddof = 1) của IC_t, RankIC_t; không quy năm |
| hit | tỷ lệ ngày được tính có RankIC_t > 0 |
| coverage | trung bình theo ngày của (ô vũ trụ có nhân tố hữu hạn) / (ô vũ trụ) |
| turnover | trung bình theo ngày của Σ\|q_t − q_{t−1}\| / N, q = hạng phân số r/n theo mặt cắt, N = số mã hữu hạn trong vũ trụ ở cả hai ngày |
| direction | +1 / −1 khi IC, RankIC, ICIR, RankICIR cùng dấu, ngược lại 0 (loại) |

**Ngưỡng (`Thresholds`) — bộ B, hiệu chỉnh trên dữ liệu VN 2017-01-01..2026-11-11** (`THRESHOLDS`, mặc định từ `FACTORS_VERSION 1.1.0`). Bộ của bài báo (h = 5, CSI 300 / S&P 500) vẫn giữ là `PAPER_THRESHOLDS`; `describe(th)` gọi tên bộ đang dùng trong báo cáo. Áp dụng cho giá trị tuyệt đối:

| Chỉ số | Bộ B (mặc định) | Bài báo |
|---|---|---|
| \|IC\| | > 0 (chỉ cần cùng dấu) | > 0,025 |
| \|RankIC\| | > 0,02 | > 0,025 |
| \|ICIR\| | > 0 (chỉ cần cùng dấu) | > 0,25 |
| \|RankICIR\| | > 0,15 | > 0,25 |
| \|hit − 0,5\| | > 0,05 | > 0,1 |
| coverage | ≥ 0,9 | ≥ 0,9 |
| turnover | ≤ 0,4 | ≤ 0,4 |

Cổng IC/ICIR đặt bằng 0 chứ không bỏ: `direction` vẫn đòi IC, ICIR, RankIC, RankICIR cùng dấu. Số nhân tố được nhận và cơ sở hiệu chỉnh ở §16.2. Chỉ số NaN thì loại. Ngưỡng turnover gần như **không có tác dụng**: với phân hạng ngẫu nhiên độc lập, kỳ vọng turnover ≈ 1/3 < 0,4; việc lọc do các ngưỡng còn lại đảm nhiệm.

### 15.4 Nhận, loại và bảo trì

- **Nhận** theo kỳ hạn chính h = 5; h = 10 và 20 chỉ được lưu để tham khảo. Nhân tố có IC âm nhất quán vẫn được nhận với `direction = −1`, biểu thức giữ nguyên. `factors validate` đặt nhận → `active`, loại → `candidate`, không đổi dòng `retired`. Mỗi lần chạy lưu một dòng `factor_metrics` cho mỗi (nhân tố, kỳ hạn, cửa sổ) và IC theo ngày; chạy lại cùng cửa sổ thì ghi đè.
- **Bảo trì** (`factors maintain`): với nhân tố `active` có `last_validated` NULL hoặc cách hôm nay ≥ `REVALIDATE_DAYS = 90` ngày, kiểm lại trên `MAINTAIN_SESSIONS = 504` phiên gần nhất (~2 năm), đọc biểu thức đã lưu (kể cả nguồn `llm`/`manual`). Loại → `status = 'retired'`, `retired_at = hôm nay`; nhận → cập nhật `last_validated`. Lịch sử chỉ số được giữ. Không có gì đến hạn thì in "nothing due" và thoát 0.
- **Lệnh:** `uv run hm-analytics factors validate [--start D] [--end D]` (mặc định từ 2017-01-01; `task analytics:factors:validate`) và `uv run hm-analytics factors maintain` (`task analytics:factors:maintain`). Chạy sau khi áp dụng migration 0013. Kết quả in thành báo cáo văn bản: số nhận/loại theo kỳ hạn, 10 nhân tố đầu theo |RankICIR|, IC theo nửa năm, đa dạng NTED, kích thước vũ trụ trung bình và cảnh báo survivorship.
- **Không đánh giá được ≠ bị loại:** nhân tố có ít hơn `MIN_EVAL_DAYS = 60` ngày đủ 30 cặp (giá trị nhân tố, lợi suất tương lai) ở h = 5 — toàn NaN, vũ trụ rỗng hoặc chỉ có dữ liệu vài phiên — là *not evaluable* (nhân tố hằng số có đủ cặp nhưng IC không xác định thì vẫn là bị loại): `validate` giữ nguyên `status` và `last_validated` của nó (dòng mới vẫn được thêm là `candidate`), `maintain` bỏ qua, ghi tên ("not evaluable: TÊN") và kết thúc `failed` (xem dòng "Bằng chứng tối thiểu"), báo cáo liệt kê riêng khỏi số "rejected". Nếu mọi nhân tố đều không đánh giá được, hoặc cửa sổ không có phiên nào, hoặc `--start` > `--end`, lần chạy thất bại (đã ghi `failed`, thoát khác 0, không ghi gì vào `mkt.factors*`). Dòng `maintain` có biểu thức không phân tích được bị ghi tên và bỏ qua; các nhân tố khác vẫn được kiểm lại, nhưng lần chạy kết thúc `failed` kèm tên các dòng đó. Cửa sổ dài hơn chuỗi cho NaN.
- **Bằng chứng tối thiểu:** một nhân tố chỉ có phán quyết khi có ít nhất `MIN_EVAL_DAYS = 60` ngày trong cửa sổ đủ 30 cặp ở h = 5 (ít hơn thì là *not evaluable*, kể cả nhân tố mạnh chỉ có dữ liệu vài phiên); `validate` trên cửa sổ ngắn hơn 60 phiên thất bại. `maintain` thất bại (ghi `failed`, thoát 1, không ghi gì vào `mkt.factors*`) khi không nhân tố đến hạn nào đánh giá được; với dòng có biểu thức không phân tích được, các nhân tố còn lại vẫn được kiểm và lưu nhưng lần chạy kết thúc `failed` với lỗi "unparseable: TÊN[, TÊN…]" và thoát 1. Nhân tố đến hạn mà không đánh giá được thì cũng vậy: lỗi "not evaluable: TÊN[, TÊN…]", thoát 1, các nhân tố đánh giá được vẫn được lưu như với *held*.
- **Thiếu dữ liệu ≠ bị loại (giữ lại vì coverage):** ở `maintain`, nhân tố chỉ trượt ngưỡng coverage (các ngưỡng tín hiệu ở h = 5 vẫn đạt nếu bỏ qua coverage) là *held*: không bị `retired`, không cập nhật `last_validated` (lần sau kiểm lại), vẫn lưu chỉ số và IC, ghi log "held: TÊN (coverage 0.89 < 0.9)" (coverage làm tròn xuống 3 chữ số, nên không bao giờ in 0.900 < 0.9), báo cáo liệt kê riêng ("held on coverage: … (kept active; a data gap, not a verdict)"), và lần chạy kết thúc `failed` với lỗi "coverage below threshold: TÊN[, TÊN…]" rồi thoát 1 (các lỗi "unparseable", "not evaluable", "coverage below threshold" nối bằng "; " theo thứ tự đó). *Held* cũng gồm nhân tố có turnover NaN do khoảng trống dữ liệu (không có hai phiên liên tiếp hợp lệ): turnover NaN được coi là chưa biết, không phải phán quyết. Nhân tố trượt cả coverage lẫn một ngưỡng tín hiệu vẫn bị loại. `validate` không đổi: nhân tố trượt coverage vẫn về `candidate` (đảo ngược được), và báo cáo ghi "failed on coverage only: … (set to candidate)" thay vì "kept active"; báo cáo của cả hai lệnh có dòng `Thresholds:` nêu bộ ngưỡng.
- **Lối thoát thủ công cho nhân tố bị giữ mãi:** nhân tố `active` bị *held* hoặc *not evaluable* ở mọi lần `maintain` làm job thất bại mỗi đêm (cố ý ồn ào, không tự đổi `status`). Cho tới khi dữ liệu của nó được nạp bù, hoặc `status` được đặt tay về `candidate` (`UPDATE mkt.factors SET status = 'candidate' WHERE name = '…'`), job vẫn thất bại; đặt `candidate` thì `maintain` thôi kiểm lại nó (chỉ kiểm nhân tố `active`).
- **Cửa sổ** `validate(start, end)`: nhãn gần `end` dùng giá tới end + h + 1 phiên; walk-forward phải cách ly (embargo) h + 1 phiên.

### 15.5 Khác với bài báo, và phần cố ý không làm

- **Khác với Algorithm 1:** kỳ hạn 5/10/20 tính từ giá đóng cửa t+1 (bài báo dùng 1 và 5); ngưỡng tuyệt đối kèm chiều `direction` được lưu (bài báo chỉ nhận chiều dương); turnover dùng hạng phân số r/n nên thuộc [0, 1] bất kể kích thước mặt cắt (bài báo chia thay đổi hạng thô cho N); khởi động nghiêm ngặt thay cho `min_periods=1` của Qlib. Ở code, coverage dùng ≥ và turnover dùng ≤ (bài báo dùng > và <).
- **Không có P/S và tỷ suất cổ tức:** không có lịch sử số cổ phiếu lưu hành (P/S sẽ dùng số cổ phiếu hiện tại, tức look-ahead), còn cổ tức tiền mặt là số danh nghĩa trong khi giá đã điều chỉnh lùi (sai đơn vị). Thiếu một nhân tố tốt hơn là có một nhân tố rò rỉ.
- **Chưa làm:** dựng lại các mã VCI đã bỏ (cần nguồn lịch sử thứ hai), sửa look-ahead về sự kiện quyền và độ trễ 45 ngày của `pipeline.py` (đổi `MODEL_VERSION`), API/UI. Lớp LLM tùy chọn, tắt mặc định, đã có ở §18. Sàng lọc nhân tố và backtest danh mục đã có ở §16.

## 16. Sàng lọc nhân tố và danh mục (screener, portfolio backtest)

Mã nguồn (`services/py/analytics/src/horsemoon_analytics`): `pf_params.py` (mọi hằng số trong `Params`/`PARAMS`, mỗi số ghi nguồn: PROVISIONAL = ta chọn, FROM docs/10 §11 = bài báo/§11), `pf_market.py`, `factor_select.py`, `factor_ensemble.py`, `pf_construct.py`, `pf_sim.py`, `pf_walkforward.py`, `pf_report.py`, `pf_runner.py` (toàn bộ SQL); bảng `0014_factor_portfolio.sql`. Chỉ numpy, **không LLM trong quy trình đóng băng này** (lớp LLM tùy chọn, tắt mặc định, nằm riêng ở §18 và không đổi quy trình). Nhân tố là các dòng `mkt.factors`: **screen** lấy `active` và `candidate` (không lấy `retired`), **backtest** lấy mọi dòng bất kể `status`, vì `maintain` loại nhân tố theo 504 phiên cuối (đúng khoảng hold-out), nên việc loại sau này không được làm nhân tố biến mất khỏi các fold lịch sử (nếu không là chọn theo hiệu năng tương lai); `config` của backtest lưu `factor_set` (quy tắc và số nhân tố), screen in quy tắc và số nhân tố. Biểu thức lưu không phân tích được thì bị bỏ qua và nêu tên (xem §16.8); không có nhân tố nào chạy được thì run thất bại, không rơi về 170 hạt giống. Panel nạp từ 2016-01-01. Kết quả backtest nằm trong `mkt.portfolio_backtests` và `mkt.portfolio_backtest_nav`; tài liệu này không chép số.

### 16.1 Thông tin thị trường (`pf_market.py`)

B_t = VNINDEX forward-fill từ giá trị hữu hạn cuối (NaN đầu chuỗi giữ NaN; 5 phiên thiếu thành ngày phẳng nên volatility ở đó hơi thấp). Mọi đại lượng nhân quả (chỉ dùng vị trí ≤ t).

| Đại lượng | Công thức | NaN khi |
|---|---|---|
| trend | 1 / (1 + e^−z), z = ln(B_t / B_{t−60}) / (0,2·√(60/252)); cách đọc của ta cho phương trình 22 của bài báo, σ năm = 0,2 | một đầu NaN (60 phiên đầu của chỉ số) |
| volatility | std (ddof = 1) của ln(B_s / B_{s−1}) trong 20 phiên × √252 | < 15 lợi suất hữu hạn |
| correlation | mã trong vũ trụ ngày t có đủ 20 lợi suất đơn (t−19..t) hữu hạn và std > 0, N mã; Z = lợi suất chuẩn hoá (ddof 0), C = ZZᵀ/20; correlation = (Σ\|C\| − N) / (N(N−1)), tức trung bình \|tương quan\| cặp, thuộc [0, 1] | N < 30 |
| breadth | tỷ lệ mã trong vũ trụ có `ts_mean(close, 50)` chặt hữu hạn và đóng cửa trên nó | không có mã nào |
| regime, exposure | `regime.run` (§8) trên B_t, GTGD VNINDEX forward-fill, SMA50, SMA200 trên lưới panel và breadth ở trên, chạy từ phiên đầu có B hữu hạn | trước đó: state None, exposure NaN |

Regime và exposure được tính lại từ panel, không đọc `mkt.market_regime` (chỉ từ 2020-01, không phủ cửa sổ huấn luyện 2017–2019); SMA50 trên lưới panel nên trạng thái có thể khác chút so với bảng đã lưu. Trend, volatility, correlation chỉ là thông tin (lưu và in); trong danh mục chỉ có exposure được dùng (§16.6).

### 16.2 Ngưỡng hiệu chỉnh

Bộ B ở §15.3 là mặc định; bộ bài báo giữ là `PAPER_THRESHOLDS`; `FACTORS_VERSION = "1.1.0"`. Số nhân tố được nhận trên 170 hạt giống, 2017-01-01..2026-11-11, bốn chỉ số cùng một dấu:

| Bộ | h = 5 | h = 10 | h = 20 |
|---|---|---|---|
| Bài báo | 1 | 6 | 10 |
| B (mặc định) | 32 | 60 | 70 |
| B, và RankIC / RankICIR vẫn đạt trong cả 2017–21 lẫn 2022–26 | 7 | 11 | 20 |

Cổng ràng buộc của bộ bài báo là \|RankICIR\| > 0,25 (nhận 1 / 8 / 17 nhân tố) và \|hit − 0,5\| > 0,1 (2 / 16 / 36); turnover không bao giờ ràng buộc (lớn nhất 0,33); coverage chỉ loại 7 nhân tố tỷ số. Cổng IC/ICIR bằng 0 vì lúc hiệu chỉnh chỉ đo chỉ số hạng, còn IC Pearson trên lợi suất VN bị chi phối bởi các mã chạm trần/sàn. Dấu ổn định (30 nhân tố mạnh nhất giữ dấu ở cả hai nửa) nhưng độ mạnh giảm: \|RankIC\| 2022–26 chỉ bằng ~55–65% của 2017–21 (họ CNT*, MAX*, RSV, IMIN giảm mạnh). Vì bộ B hiệu chỉnh trên toàn mẫu, backtest luôn chọn lại nhân tố trên từng cửa sổ huấn luyện (§16.3).

### 16.3 Chọn nhân tố theo thời điểm (`factor_select.py`)

- Mỗi nhân tố được đánh giá một lượt, chỉ giữ chuỗi theo ngày (IC, RankIC, n cho từng h; coverage; bước turnover t−1 → t) và hạng mặt cắt float32 tại mỗi phiên thứ 20; không giữ lưới giá trị. `window_metrics` gộp trên cửa sổ đúng như `validate`.
- **Độ trễ nhãn:** `rank_ic[d]` ở kỳ hạn h dùng giá tới vị trí pos(d)+1+h, nên quyết định ở đóng cửa t chỉ dùng dòng pos(d) ≤ pos(t) − 1 − h. Mọi nơi dùng dòng IC (chọn, mức phù hợp) tuân quy tắc này.
- Cửa sổ huấn luyện: lo = phiên đầu ≥ train_start; hi = vị trí phiên cuối ≤ train_end trừ (h + 1) (purge). hi < lo hoặc h ∉ {5, 10, 20} thì báo lỗi.

| Trạng thái trong [lo, hi] | Kết quả |
|---|---|
| < 60 ngày có n ≥ 30 (toàn NaN, vũ trụ rỗng, dữ liệu vài phiên) | *not evaluable*: vào `unevaluable`, không tính là bị loại |
| đủ ngày, `decide` (§15.3) trượt: coverage < 0,9, trộn dấu, chỉ số NaN, nhân tố hằng số | bị loại cho cửa sổ này (không đổi `status` đã lưu) |
| đủ ngày, `decide` đạt | ứng viên, kèm `direction` |
| không ứng viên nào | `picks` rỗng: các cấu hình ở h đó không được mô phỏng và không chọn được |

- **Khử trùng lặp:** xếp ứng viên theo \|RankICIR\| giảm, duyệt tham lam; ứng viên bị bỏ nếu trung bình, trên các phiên mẫu (mỗi 20 phiên) trong [lo, hi], của \|Spearman\| (Pearson trên hạng, ≥ 30 cặp mỗi phiên) với một nhân tố đã giữ ≥ 0,7. Tương quan không xác định (không phiên nào đủ 30 cặp) thì không coi là trùng. Dừng ở 10 nhân tố. `dropped` chỉ ghi các trùng lặp, không ghi phần bị cắt vì trần. Lý do: VSUMP/VSUMN/VSUMD và SUMP/SUMN/SUMD cùng cửa sổ là một thứ hạng đến dấu; 30 nhân tố đầu chỉ chứa ~5 "cược" độc lập (participation ratio 5,4 ở h = 5).

### 16.4 Mức phù hợp và trọng số (`factor_ensemble.py`)

| Đại lượng | Quy tắc |
|---|---|
| suit_t | trung bình các `rank_ic` hữu hạn ở dòng d với t − h − W ≤ pos(d) ≤ t − 1 − h; NaN khi < ⌈0,5·W⌉ dòng hữu hạn hoặc t − h ≤ 0 |
| W | mặc định **250 phiên** (`suitability_sessions`); bài báo dùng 10 (`paper_suitability_sessions`): cùng một hàm, nhưng backtest mặc định chỉ chạy 250 (§16.7) |
| trọng số thô | \|suit_t\| nếu suit hữu hạn, sign(suit_t) = `direction` lúc huấn luyện và \|suit_t\| ≥ 0,01; ngược lại **0** (mất dấu, dưới θ, hoặc chưa đủ dòng) |
| trọng số | thô / Σ thô theo ngày; nếu mọi trọng số thô bằng 0 thì mọi trọng số bằng 0 và ngày đó không chấm điểm (tiền mặt) |

Bằng chứng chọn 250 (30 nhân tố đầu, h = 5, đã tôn trọng độ trễ h + 1):

| Cửa sổ trailing | Tương quan trung bình từng nhân tố với 10 phiên kế | Tỷ lệ đúng dấu |
|---|---|---|
| 10 phiên | +0,02 | 0,556 |
| 60 | −0,03 | 0,606 |
| 120 | 0,00 | 0,632 |
| 250 | −0,03 | 0,633 |
| dấu lịch sử dài (expanding) | — | 0,652 |
| 10 phiên không trễ (kiểu bài báo) | +0,17 | 0,605 |

Tương quan từng nhân tố ≈ 0 ở mọi cửa sổ có trễ; +0,17 là do nhãn chồng nhau. Chỉ dấu mang thông tin, và dấu dài hạn tốt hơn mọi điểm ngắn hạn.

### 16.5 Điểm tổng hợp

- r_f = hạng mặt cắt (ties trung bình) trong vũ trụ ngày t chia n, trừ (n + 1) / (2n) (hạng đã căn tâm). Dùng hạng, không dùng z-score: RankIC là thứ đã chọn và đặt trọng số, và hạng chặn ngoại lai.
- score = Σ w_f·d_f·r_f / Σ w_f·[r_f hữu hạn] (d_f = `direction`). NaN khi trọng số được phủ < 0,5, khi mã ngoài vũ trụ, khi lựa chọn rỗng hoặc mọi trọng số bằng 0.

### 16.6 Mô phỏng danh mục (`pf_sim.py`)

| Chủ đề | Quy tắc |
|---|---|
| Thời điểm | quyết định ở đóng cửa t, khớp ở đóng cửa t+1 (cùng quy ước nhãn). Phiên quyết định: start, start + R, … ≤ end − 1. Cửa sổ bắt đầu toàn tiền mặt (mặc định NAV 10 tỷ, `--nav`), không thanh lý ở cuối cửa sổ |
| Đủ điều kiện | score hữu hạn, ADV hữu hạn (trung bình GTGD hữu hạn 20 phiên, cần ≥ 10) và `close_ff` hữu hạn > 0; n = số mã đủ điều kiện (score chỉ hữu hạn trong vũ trụ nên đủ điều kiện ⊆ vũ trụ). Xếp hạng r = 1..n giảm dần theo score, hoà: thứ tự mã (ordinal, không chia hạng trung bình) |
| Ngày không mã nào đủ điều kiện | n = 0 (thường do score toàn NaN): **không đặt lệnh, giữ nguyên sổ** khi đã có sổ; nếu sổ còn rỗng thì quyết định này không bị tiêu: nó giữ nguyên chờ xử lý và được thử lại ở mỗi phiên kế tiếp cho đến khi có một mã đủ điều kiện (khớp ở phiên sau đó, theo quy ước quyết định t / khớp t+1), rồi đồng hồ rebalance tính lại từ phiên đó (nếu không, cửa sổ không có điểm ở những phiên đầu nằm tiền mặt tới lần quyết định kế R phiên sau trong khi equal weight đã đầu tư); lệnh bán còn lại của lần quyết định trước tiếp tục thử lại. Áp dụng cho mọi cách dựng, kể cả `topk`. Khác với task 2: ở đó ngày như vậy bán hết về tiền mặt, tức một cược định thời điểm mà điểm số không đưa ra |
| Tỷ trọng | β = max_gross = 1 khi không dùng regime; với regime β = min(max_gross, exposure / 100) (exposure NaN → β = 0, mọi mục tiêu bằng 0 nên bán hết). Trọng số từng mã theo cách dựng ở bảng dưới, rồi cắt ở trần mỗi mã |
| Mục tiêu | floor(w·NAV_t / close_ff_t / 100)·100 cổ (lô 100). Phần mua bị chặn ở floor(0,05·ADV / giá / 100)·100 (`max_adv`) |
| Trần/sàn | suy từ giá đã điều chỉnh: prev = đóng cửa hữu hạn gần nhất trước t; trần = round_down_tick(prev·(1 + biên)), sàn = round_up_tick(prev·(1 − biên)), biên theo sàn hiện tại (§14 #8). Chạm trần khi c ≥ trần − 0,001·prev, chạm sàn khi c ≤ sàn + 0,001·prev. Sàn lạ thì lỗi; runner loại các mã đó khỏi vũ trụ và in số mã |
| Lệnh bán | phần vượt mục tiêu, chạy trước, **thử lại mỗi phiên** đến khi xong hoặc bị lần cân bằng sau thay. Bị chặn khi không có nến/KL 0 (`sell_no_bar`), đóng cửa ở sàn (`sell_floor`), hoặc chỉ còn lô trong khoá (`sell_locked`) |
| Khoá T+2 | lô mua ở vị trí j bán sớm nhất ở j + 2 (§11); lô theo dõi theo từng lần mua, bán FIFO |
| Lệnh mua | chỉ ở phiên khớp, **huỷ khi bị chặn**, không đuổi giá: không nến/KL 0 (`buy_no_bar`), đóng cửa ở trần (`buy_ceiling`), hết tiền hoặc dưới 1 lô (`buy_cash`). Tiền bán dùng được cho lệnh mua cùng phiên |
| Ngân sách mua | min(tiền mặt, β·NAV − giá trị đang giữ): tiền không âm. Giữa hai lần cân bằng tỷ trọng có thể trôi quá β do giá hoặc lệnh bán bị chặn; ngân sách không trừ phí nên với max_gross < 1 có thể vượt ~0,25% |
| Chi phí | mua trả p·(1 + 0,15% + 0,1%); bán nhận p·(1 − 0,15% − 0,1% − 0,1%): phí mua 0,15%, phí bán 0,15%, thuế 0,1%, trượt giá 0,1% mỗi chiều (§11). Tiền mặt lãi 0 |
| Định giá | đóng cửa forward-fill; mã giữ mà không còn nến ở lại giá cuối và được đếm là *stuck* |
| Đối chứng | equal-weight = `exclude_bottom` với q = 0 (mọi mã vũ trụ đủ điều kiện), max_weight = 1, max_gross = 1, cùng chi phí/khoá/trần sàn; rebalance mỗi `ew_rebalance` = 20 phiên; quy tắc exposure theo biến thể (không regime hoặc cùng β theo regime, §16.7). VNINDEX: NAV từ giá trị hữu hạn đầu tiên của cửa sổ |

**Ba cách dựng sổ và rank buffer** (`pf_construct.py`, `target_weights`; chỉ đọc cột t của score, ADV, giá và số cổ phiếu đang giữ lúc đóng cửa t, nên không nhìn trước; khớp vẫn ở t+1). Phần tính theo tỷ lệ dùng `round(x·n, 9)` trước khi floor/ceil (0,3·10 ra 3, không ra 4):

| Cách dựng | Số mã trong sổ m (n ≥ 1) | Tỷ trọng trong sổ | Trần mỗi mã mặc định |
|---|---|---|---|
| `topk` (k ≥ 1) | min(k, n) | β / m mỗi mã | 1/k |
| `exclude_bottom` (0 ≤ q < 1) | n − ⌊q·n⌋: bỏ q phần dưới, giữ phần còn lại | β / m mỗi mã | `broad_max_weight` = 0,05 |
| `tilt` (0 < f ≤ 1, 0 ≤ λ < 2) | ⌈f·n⌉, ít nhất 1, nhiều nhất n | vị trí p = 1..m theo score **trong sổ** (không xếp hạng toàn vũ trụ, vì hạng căn tâm của sổ top-f đều dương nên độ nghiêng gần như mất); u = (m − p)/(m − 1) − ½ (u = 0 khi m = 1); w = β·(1 + λ·u)/m. λ = 1 (`tilt_lambda`) thì mã tốt nhất nặng gấp 3 mã kém nhất; λ < 2 giữ mọi trọng số dương | `broad_max_weight` = 0,05 |

- **Trần:** w = min(w, trần). Phần bị trần cắt **ở lại tiền mặt**, không phân bổ lại (cùng nguyên tắc: ít hơn K mã thì không dồn vào các mã còn lại). Ví dụ n nhỏ khiến β/m vượt trần thì sổ chỉ đầu tư m·trần. Tham số sai (phương pháp lạ, k < 1, q ∉ [0, 1), f ∉ (0, 1], λ ∉ [0, 2), buffer < 1) thì `ValueError`.
- **Mã không đủ điều kiện** (score NaN, ra khỏi vũ trụ, ADV NaN, giá không hợp lệ) không bao giờ vào sổ, kể cả đang giữ: mục tiêu bằng 0 và bán qua cơ chế thử lại ở trên.
- **Rank buffer** b ≥ 1 (b = 1: không có buffer). Giới hạn L = min(n, ⌊b·m⌋). Giữ lại = các mã **đang giữ thực tế** (số cổ phiếu > 0 lúc đóng cửa quyết định, kể cả mã có lệnh bán trước đó bị chặn; không đọc tập mục tiêu lần trước, nên mã có lệnh mua bị chặn là chưa giữ và phải vào lại qua ngưỡng m) đủ điều kiện và có hạng r ≤ L. Nếu số giữ lại > m thì giữ m mã hạng cao nhất. m − |giữ lại| chỗ còn lại cho các mã đủ điều kiện hạng cao nhất chưa giữ lại; mã mới vì vậy luôn có r ≤ m. Mã đang giữ có r > L có mục tiêu 0 (bị bán). Sổ rồi được xếp lại theo hạng để tính trọng số (với `tilt`, vị trí là vị trí trong sổ cuối). Lưới (§16.7) chỉ dùng buffer cho `topk`, hàm hỗ trợ cho cả ba cách.
- **Thứ tự mua** = sổ theo score giảm dần (hết tiền thì mã kém nhất bị bỏ trước).

Runner chạy `check_invariants` trên mọi kết quả (cổ phiếu không âm và theo lô, tiền khớp với lệnh, NAV = tiền + cổ phiếu × close_ff, không bán trong khoá, không mua ở trần, không khớp ngày không nến, tổng tỷ trọng sau lệnh mua ≤ max_gross); vi phạm thì run thất bại trước khi ghi. Chỉ số (n = số lợi suất ngày):

| Chỉ số | Công thức | NaN khi |
|---|---|---|
| total / annual | nav_cuối / nav_đầu − 1; (nav_cuối / nav_đầu)^(252/n) − 1 | annual: n < 60 |
| volatility, Sharpe | std (ddof 1)·√252; trung bình(r − rf_d) / std(r)·√252, rf = 0 | n < 2; Sharpe còn NaN khi std ≤ 1e-12 (đường toàn tiền mặt) |
| MDD | min(nav / cummax − 1) | — |
| turnover, cost drag | Σ_s ((mua + bán) / 2) / NAV_{s−1}·252/n; Σ_s chi phí_s / NAV_{s−1}·252/n | n = 0 (một phiên) hoặc có NAV_{s−1} ≤ 0 |
| avg names, avg gross | trung bình số mã giữ; giá trị giữ / NAV | — |
| hit rate | tỷ lệ kỳ cân bằng (phiên khớp → phiên khớp kế) có lợi suất > VNINDEX, trên các kỳ có VNINDEX hữu hạn | không có kỳ nào |
| tỷ lệ thông tin (information ratio, IR), tracking error (TE), excess return | a_s = nav_s/nav_{s−1} − ew_s/ew_{s−1} trên đường equal-weight cùng cửa sổ và cùng biến thể; IR = trung bình(a)/std(a, ddof 1)·√252; TE = std(a, ddof 1)·√252; excess = trung bình(a)·252 (tử số của IR, nên IR = excess / TE) | cả ba NaN khi không có đường equal-weight (`ew_nav` rỗng), dưới 2 lợi suất, hoặc một trong hai đường có giá trị không hữu hạn hoặc ≤ 0; IR còn NaN khi std(a) ≤ 1e-12 (hai sổ giống hệt; TE và excess vẫn hữu hạn, bằng 0); hai đường khác độ dài thì `ValueError` |

### 16.7 Walk-forward và chọn tham số (`pf_walkforward.py`)

- **Đơn vị là phiên:** huấn luyện 756, kiểm tra 252, bước 252, hold-out 504 (hai năm cuối), bắt đầu từ phiên đầu ≥ `--start` (mặc định 2017-01-01). Cửa sổ kiểm tra cuối được giữ nếu ≥ 120 phiên (dừng trước hold-out), ngắn hơn thì bỏ. Thiếu 756 + 120 + 504 phiên thì lỗi "need N sessions, have M".
- **Embargo = purge:** h + 1 phiên cuối của huấn luyện không góp dòng IC (§16.3), kiểm tra bắt đầu ngay phiên sau huấn luyện: cùng tập thông tin với khoảng cách h + 1 phiên mà không mất ngày kiểm tra.
- **Lưới 32 cấu hình** = 8 cách dựng × 4 lịch (h, R). Cách dựng: `topk` k ∈ {20, 30} × buffer b ∈ {1, 2} (4), `exclude_bottom` q ∈ {0,2; 0,4} (2), `tilt` f ∈ {0,3; 0,5} với λ = 1 (2). Lịch (h, R) ∈ {(10, 10), (10, 20), (20, 20), (20, 40)}, tức R ∈ {h, 2h}: R < h trả phí giao dịch trước khi dự báo h phiên kịp diễn ra, R > 2h thì điểm số đã cũ; h = 5 bị bỏ vì mọi R ≥ 10 đều dài hơn dự báo 5 phiên (screen vẫn dùng h ∈ {5, 10, 20}). Các số này là PROVISIONAL (`pf_params.py`). Mỗi fold: chọn nhân tố cho từng h của lịch (10, 20) trên cửa sổ huấn luyện, chấm điểm, mô phỏng 32 cấu hình trên chính cửa sổ đó; cấu hình có h không có nhân tố nào được chọn thì không mô phỏng và không chọn được.
- **Đối chứng của việc chọn là một sổ equal-weight** cho mỗi (cửa sổ, biến thể), rebalance mỗi `ew_rebalance` = 20 phiên (không theo R của cấu hình), cùng chi phí, lô và quy tắc exposure của biến thể. Một sổ EW là thứ người ta thực sự giữ, nên phí rebalance thêm của cấu hình bị tính vào bất lợi của nó, và mọi đường OOS so được với một đường EW.
- **Chọn theo IR huấn luyện** (§16.6) của từng cấu hình so với sổ EW đó. Chọn được khi IR hữu hạn và > `min_train_ir` = 0 (IR đúng bằng 0 và NaN không bao giờ được chọn). Lấy IR cao nhất; hoà thì R lớn hơn (turnover thấp hơn), rồi thứ tự của `Config` (cách dựng theo method, k, q, f, lam, buffer; rồi R, h), nên kết quả không phụ thuộc thứ tự duyệt.
- **Không cấu hình nào chọn được thì fold giữ chính sổ equal-weight** trong cửa sổ kiểm tra (kết quả kiểm tra *là* mô phỏng EW kiểm tra), không giữ tiền mặt. Lý do: với một tín hiệu chọn mã, vị thế trung lập là EW; tiền mặt là cược định thời điểm mà điểm số không đưa ra, và quy tắc IR sẽ thưởng cược đó ở cửa sổ huấn luyện đang giảm (quy tắc Sharpe/MDD của task 2 đã ép tiền mặt 2 trên 6 cửa sổ). Lý do được ghi thành bốn dạng để tách bằng chứng âm khỏi không có bằng chứng: `chosen: train IR x`; `equal weight: best train IR x <= 0`; `equal weight: train IR n/a for every config (no tracking error or no benchmark)`; `equal weight: no horizon has picks`. Không nhân tố nào đánh giá được ở bất kỳ h nào thì fold là "not evaluable" (run thất bại, §16.8).
- **Hai biến thể exposure** (`VARIANTS`): `use_regime = False` (chính: đầu tư đủ, phép thử chọn mã) và `use_regime = True` (β theo regime, đòn bẩy giảm sụt giảm). Biến thể là một lần chạy, không phải chiều của lưới; mỗi biến thể có lựa chọn riêng và sổ EW riêng cùng quy tắc exposure, vì sổ co theo regime so với EW đầu tư đủ chủ yếu đo định thời điểm thị trường chứ không đo chọn mã. Cửa sổ phù hợp mặc định chỉ **250** phiên; cửa sổ 10 phiên của bài báo không còn được chạy mặc định (không có cờ CLI; chỉ chạy được bằng `dataclasses.replace(p, suitability_sessions=10)`).
- **Họ (families):** mỗi họ `topk`, `exclude_bottom`, `tilt` có một đường OOS riêng, lấy ở mỗi fold cấu hình có IR huấn luyện hữu hạn cao nhất trong họ **không có cổng IR > 0** (cho thấy họ sẽ làm gì; quy trình chính vẫn giữ cổng). Họ không có IR hữu hạn nào ở fold đó thì hiện sổ EW của fold, gắn nhãn `n/a (equal weight)`. Đây là so sánh, không phải lựa chọn.
- **Hold-out mặc định tắt**, chỉ chạy với `--holdout` (§16.8). Khi chạy, fold cuối dùng đúng quy trình (chọn nhân tố, lưới 32, chọn theo IR, hai biến thể, họ) trên 756 phiên ngay trước nó và kiểm tra trên 504 phiên cuối; không bao giờ dùng để chọn gì. Khi không chạy, fold hold-out không được mô phỏng và không có dòng `holdout`.
- **Kỷ luật hold-out:** hold-out đã bị nhìn một lần ở task 2, với cách dựng cũ (top-K, quy tắc Sharpe/MDD). Task này chạy nó **một lần**, với quy trình đóng băng là "toàn bộ lưới, chọn theo fold" (người dùng chọn trước khi chạy, không thu hẹp về một họ sau khi đọc so sánh OOS của các fold chỉnh), báo kết quả như nó ra; không chạy lại, không đổi tham số sau đó. Trước khi nạp dữ liệu, `--holdout` bị từ chối (run ghi thất bại, thoát 1, không tính, không ghi) nếu đã có dòng `holdout` cùng `method_version`; lỗi nêu các id; chỉ `--repeat-holdout` ("lần nhìn thứ hai; được ghi lại") mới cho chạy, và khi đó mọi dòng của lần chạy lưu `config.repeat_holdout = true`. Nếu lần `--holdout` đã lưu dòng nhưng run ghi thất bại (ví dụ biểu thức không phân tích được), lỗi thêm `hold-out rows stored (ids …): this was the look`: không chạy lại vì lỗi đó. Mọi dòng lưu `config.panel_end` (phiên cuối của panel, ISO); các fold và hold-out phụ thuộc vào nó nên lần chạy hold-out phải truyền `--end` bằng đúng `panel_end` của các dòng walk-forward đã đóng băng. `--dry-run --holdout` bị từ chối vì xem thử không lưu vẫn là một lần nhìn.
- **Chuỗi OOS.** Kết quả OOS là các cửa sổ kiểm tra của các fold chỉnh được nối theo lợi suất ngày. **Mỗi fold khởi động lại bằng tiền mặt** (đúng quy trình), nhưng việc khởi động lại không miễn phí: tại mỗi ranh giới giữa hai cửa sổ nối, NAV cuối của cửa sổ trước bị trừ phí bán (`sell_fee + sell_tax + slippage`) × giá trị cổ phiếu còn giữ ở phiên cuối của nó (NAV − tiền mặt); khoản này cũng cộng vào `costs` và `traded` của chuỗi nối; cửa sổ cuối không bị thanh lý. Phiên đầu của mỗi cửa sổ sau không mang lợi suất thị trường (sổ đang là tiền mặt, vào lệnh ở lần khớp kế tiếp). **VNINDEX OOS** dựng thẳng từ chỉ số đã điền tiến (một lần trên cả chuỗi, rồi cắt) trên toàn khoảng nối, từ phiên kiểm tra đầu của fold đầu đến phiên kiểm tra cuối của fold cuối, quy về `nav0`, không khởi động lại, nên tổng lợi suất bằng chỉ số cuối/chỉ số đầu − 1. Chỉ số OOS của danh mục và equal-weight tính bằng cùng hàm `pf_sim.metrics` trên chuỗi nối (đủ các khoá: sharpe, annual_return, total_return, volatility, max_drawdown, turnover, cost_drag, avg_gross, avg_names, hit_rate, sessions, cộng information_ratio, tracking_error, excess_return so với chuỗi EW nối của cùng biến thể) và lưu đủ trong `metrics.portfolio`, `metrics.equal_weight` của dòng `walk_forward`; `metrics.families` có chỉ số của chuỗi nối từng họ so với cùng chuỗi EW đó. W = 250 cố định trước và không đổi theo kết quả.
- **Báo cáo** (`pf_report.py`): mỗi biến thể một khối. Từng fold: cửa sổ, nhân tố được chọn và bị bỏ vì trùng, `choice: <cấu hình> (<lý do>)` hoặc `choice: equal weight (<lý do>)`, dòng huấn luyện (IR, TE, excess, avg gross) cạnh dòng EW huấn luyện (có avg gross), `families on train` (cấu hình tốt nhất và IR huấn luyện của mỗi họ), dòng kiểm tra của danh mục, EW và VNINDEX. Rồi khối OOS (và hold-out nếu có): dòng quy trình, một dòng mỗi họ, EW, VNINDEX. Mọi dòng danh mục in IR, TE, excess, Sharpe, lợi suất, MDD, turnover (lần/năm), cost drag (%/năm), avg gross (%) và số mã trung bình; EW in ít nhất turnover và avg gross. Tiếp theo là "Variants side by side" (IR, tổng lợi suất, MDD OOS của từng biến thể), 3 kỳ tốt nhất/tệ nhất kèm danh mục (biến thể chính), số lệnh bị chặn theo lý do, số mã *stuck*, và `CAVEATS` (§16.10). Không chạy hold-out thì báo cáo in "Hold-out: not run (pass --holdout once, after the method is frozen)". Số không xác định in "n/a".

### 16.8 Lưu trữ, lệnh và quy tắc thất bại

| Bảng (`0014`) | Khoá | Nội dung |
|---|---|---|
| `mkt.market_info_daily` | d | trend, volatility, correlation, breadth, `regime_state`, `exposure_pct`, `factors_version` |
| `mkt.factor_ensemble_daily` | (d, horizon, factor) | `weight` (cả 0), `direction`, `suitability`, `rank_icir`, `train_start`, `train_end` |
| `mkt.portfolio_backtests` | id | `run_id`, `kind` (`walk_forward` / `holdout`), `suitability_sessions`, `window_start/end`, `config` (JSON: `method_version`, `panel_end`, `repeat_holdout` (chỉ khi lần nhìn lặp), `use_regime`, tham số, tên bộ ngưỡng, `grid` (nhãn 32 cấu hình), từng fold với `choice`, `reason`, `families`, `picks`, nhân tố, `unparseable`), `metrics` (JSON: portfolio, vnindex, equal_weight, families, blocked, stuck; portfolio và families có IR, TE, excess) |
| `mkt.portfolio_backtest_nav` | (backtest_id, d) | `nav`, `bench_nav`, `ew_nav`, `gross`, `n_names` |

Không lưu điểm theo mã (screen chỉ in top 20). Ô không tính được là NULL, không bao giờ 0. Screen ghi bằng **xoá rồi upsert** trong cùng giao dịch: trước khi upsert, xoá `factor_ensemble_daily` của (d, horizon) cho mọi horizon lần chạy này đã đánh giá, kể cả horizon không có nhân tố nào, nên chạy lại cùng ngày chỉ để lại đúng các thành viên mới (không còn thành viên cũ, trọng số một (d, h) không vượt 1); mỗi lần backtest thật thêm **2** dòng `portfolio_backtests` (`walk_forward` × biến thể `use_regime` false/true), **4** dòng với `--holdout` (thêm `holdout` × 2 biến thể), cùng các dòng NAV; `suitability_sessions` luôn 250. Dòng chỉ thêm, không thay, nên dòng của lần chạy trước còn nguyên.

**Phân biệt dòng cũ và mới:** dòng mới có `config.method_version` = 2 (`pf_runner.METHOD_VERSION`); dòng của task 2 (top-K, khả thi Sharpe/MDD, bốn dòng mỗi lần chạy với W ∈ {250, 10}) không có khoá này, tức phương pháp 1. Người đọc lọc `config->>'method_version' = '2'` (NULL hoặc khác là cũ) rồi chọn biến thể bằng `config->>'use_regime'`. Dòng cũ không bị xoá hay đánh dấu.

- `uv run hm-analytics factors screen [--date D] [--horizon 5|10|20]` (`task analytics:factors:screen`): chọn nhân tố trên 756 phiên kết thúc ở D (có purge h + 1) cho từng h (hoặc chỉ h được chỉ định), W = 250; lưu 1 dòng thông tin thị trường và các thành viên của ensemble (trọng số 0 vẫn lưu); in thị trường, ensemble và top 20 mã.
- `uv run hm-analytics factors backtest [--start D] [--end D] [--nav VND] [--dry-run] [--holdout [--repeat-holdout]]` (`task analytics:factors:backtest`). `--dry-run` mở kết nối chỉ đọc, không ghi run, in báo cáo và "would write: N backtest rows, M NAV rows"; chạy nó trước. Chạy thật ghi trong một giao dịch, báo cáo dựng trước khi commit. `--holdout` (mặc định tắt) chạy thêm hold-out 2 năm, **một lần, sau khi quy trình đã đóng băng** (§16.7); kèm `--dry-run` thì CLI báo lỗi argparse (thoát 2), còn gọi `run_backtest(dry_run=True, holdout=True)` trực tiếp thì in lý do, trả 1 và không mở run hay ghi gì.
- Áp dụng migration 0014 (`task db:migrate`) trước lần chạy đầu. Tham số đi qua `--`, ví dụ `task analytics:factors:screen -- --horizon 5`.

Thất bại là `failed` trong `mkt.ingestion_runs` (job `factors_screen`, `factors_backtest`), thoát 1, không ghi gì, ngoại lệ ghi `failed` rồi ném lại:

| Lệnh | Điều kiện |
|---|---|
| screen | `--date` không phải phiên; panel rỗng hoặc không có VNINDEX; < 60 phiên tới D; không nhân tố nào đánh giá được trong cửa sổ huấn luyện |
| screen, một h không có nhân tố | thông tin thị trường và các h khác vẫn được ghi, các dòng cũ của h đó bị xoá, run `failed` nêu h đó, thoát 1. Lời văn tách hai trường hợp: "h=H: not evaluable (no factor has 60 sessions of evidence)" khi không nhân tố nào đánh giá được, "h=H: none accepted (N evaluable)" khi có đánh giá nhưng không nhân tố nào đạt ngưỡng |
| screen và backtest, biểu thức lưu không phân tích được | bỏ qua các dòng đó, vẫn chạy và lưu kết quả trên phần còn lại, run kết thúc `failed` với lỗi `unparseable: TÊN[, TÊN…]`, thoát 1 (như `factors maintain`); `--dry-run` in cùng dòng và trả 1 |
| screen và backtest, tập nhân tố rỗng | không có dòng nào (hoặc không dòng nào phân tích được) trong tập của lệnh: run `failed` nêu nguyên nhân, thoát 1, không ghi gì, không rơi về thư viện hạt giống |
| screen, mọi thành viên w = 0 | hợp lệ: ghi trọng số 0, in "every member is suspended: hold cash", thoát 0 |
| backtest | không đủ phiên; một fold *not evaluable*; vi phạm bất biến mô phỏng (`run_fold` chạy `check_invariants` trên mọi mô phỏng: 32 cấu hình huấn luyện, equal-weight huấn luyện, các cửa sổ kiểm tra và mô phỏng của từng họ, ở cả hai biến thể, vì lỗi chỉ ở mô phỏng huấn luyện cũng lái lựa chọn); không có phiên từ `--start`; `--nav` không hữu hạn hoặc ≤ 0 (argparse từ chối, thoát 2; gọi `run_backtest(nav=…)` trực tiếp thì thất bại, không ghi gì) |
| backtest, mọi fold giữ sổ equal-weight (không cấu hình nào có IR huấn luyện > 0) | hợp lệ: ghi, lý do từng fold nằm trong báo cáo và `config`, thoát 0 |

### 16.9 Khác với bài báo (AlphaCrafter) và với §11

- **Không LLM trong quy trình đóng băng:** mọi bước của §16 là quy tắc và công thức ở trên. Lớp LLM tùy chọn (§18) tắt mặc định, chỉ đề xuất hoặc ghi lại, không là bước nào của quy trình này.
- **Mức phù hợp:** trailing 250 phiên có trễ h + 1, thay cho 10 phiên (bằng chứng ở §16.4).
- **Regime chỉ đặt tỷ trọng tổng (exposure), không chọn nhân tố theo regime.** Mức IC khác nhiều (2020+, 30 nhân tố đầu, RankIC h = 5: uptrend xác nhận +0,030, uptrend chịu áp lực +0,034, điều chỉnh +0,024, downtrend −0,000), nhưng thứ hạng nhân tố chỉ đổi ở downtrend (17/30 đảo dấu) và đó là học từ khoảng 3 giai đoạn (2020, 2022, vài tuần 2023/2026), nên chọn theo regime sẽ quá khớp.
- **Trùng lặp bằng tương quan hạng** (≥ 0,7, §16.3) thay cho độ tương tự ngữ nghĩa < 0,8: bắt được các cặp VSUM*/SUM* mà khoảng cách cây bỏ sót.
- **Chiến lược cố định + lưới** (long-only, ba cách dựng `topk` / `exclude_bottom` / `tilt` với rank buffer tuỳ chọn, 32 cấu hình chọn theo fold) thay cho mã chiến lược do LLM sinh và thử 3 cấu hình.
- **Chọn theo IR so với equal-weight** (IR huấn luyện > 0, nếu không thì giữ chính sổ equal-weight), thay cho MDD > −8% của bài báo (không đạt được với long-only khi chỉ số từng sụt 45%) và cũng thay cho điều kiện Sharpe/MDD của task 2 (ép tiền mặt và không đo phần vượt equal-weight); không có điều kiện AR > 8%.
- **Chỉ long**, đòn bẩy ≤ 1, không bán khống.
- **Khác §11:** fold 3 năm huấn luyện / 1 năm kiểm tra tính bằng phiên (756/252) thay cho 5 năm/1 năm, vì 5/1 từ 2017 chỉ cho 2 fold còn 3/1 cho khoảng 5 fold chỉnh được cộng hold-out (số chính xác theo dữ liệu); có embargo và fold cuối không đủ năm. §11 vẫn là quy tắc của backtest từng lệnh (`backtest.py`).

### 16.10 Hạn chế

- **Survivorship:** mã VCI đã bỏ vắng mặt, và không mã thanh khoản nào kết thúc chuỗi khi còn thanh khoản, nên họ nhân tố động lượng/đuổi trần (CNT*, MAX*) lệch lên, nhất là 2017–21. Hold-out là con số đáng tin hơn cả.
- **Trần/sàn là suy luận** từ giá đã điều chỉnh lùi với sàn giao dịch hiện tại và biên cố định, chỉ xấp xỉ trước ~08/2024. Trần chiếm 1,1–3,6% và sàn 0,8–6,0% số mã-ngày thanh khoản; trần lặp lại hôm sau 17%, sàn 25%.
- **Ngưỡng hiệu chỉnh trên toàn mẫu** 2017–2026: cửa sổ huấn luyện đã "thấy" tương lai ở mức ngưỡng; hold-out sạch ở chỗ không dùng để chọn nhân tố hay tham số, nhưng mức ngưỡng cũng hiệu chỉnh trên cả giai đoạn đó.
- **2020 mỏng** (HOSE trung vị ~71 mã thanh khoản), fold kiểm tra đầu nhiễu; K lớn hơn số mã đủ điều kiện thì tỷ trọng vẫn bị chặn bởi max_weight, và với sổ rộng (`exclude_bottom`, `tilt`) trần 0,05 mỗi mã để phần dư ở lại tiền mặt khi vũ trụ nhỏ (avg gross trong báo cáo cho thấy).
- **Sức chứa:** ở ≤ 5% GTGD 20 phiên, sổ 20 mã chọn theo nhân tố chứa ~5–10 tỷ VND (thanh khoản trung vị ~25–35 tỷ). NAV 100 triệu không chứa K = 20 theo lô (16% vị thế < 1 lô).
- **Còn lại:** VNINDEX là chỉ số giá; lãi suất phi rủi ro 0; ~91–95% cổ tức tiền mặt đã nằm trong giá điều chỉnh (cổ tức mới nhất chưa tới khi tải lại); ít giai đoạn regime nên tác động của exposure chỉ mang tính chỉ báo.
- **Kiểm định nhiều lần (multiple testing):** 32 cấu hình × 2 biến thể × mỗi fold, và ba họ cạnh nhau; họ tốt nhất ở OOS tự nó là một lần chọn. Giảm nhẹ chứ không loại bỏ: chọn theo fold chỉ trên dữ liệu huấn luyện, dòng họ chỉ để so sánh, OOS nối, và hold-out chỉ nhìn một lần. Họ nào được chọn sau khi đọc dòng OOS thì là chọn trên kết quả của các fold chỉnh.
- **IR huấn luyện là trong mẫu:** đo trên cửa sổ đã dùng để chọn nhân tố nên bị thổi phồng và cổng IR > 0 hiếm khi chặn; chỉ các dòng OOS là bằng chứng.
- **Trần rộng và tiền mặt:** `broad_max_weight` có thể để sổ ở cửa sổ mỏng nằm một phần trong tiền mặt; so IR với equal weight đầu tư đủ đã gồm chênh lệch đó (xem avg gross trên dòng huấn luyện).
- **Hold-out chỉ nhìn một lần (single look):** đã thấy một lần ở task 2 với top-K; task này chạy một lần với quy trình đóng băng (§16.7), không có lần nhìn thứ hai và không chỉnh gì sau đó (caveat này chỉ in khi hold-out đã chạy).
- **`exclude_bottom` và survivorship:** cách dựng này loại đúng các mã động lượng/đuổi trần mà survivorship làm lệch lên, nên backtest của nó thiên về thận trọng.
- **Cửa sổ nối:** phiên đầu của mỗi cửa sổ sau không mang lợi suất thị trường trong khi đường VNINDEX OOS không khởi động lại, nên danh mục và equal-weight đọc thấp hơn VNINDEX đúng phần biến động của các phiên đó.

## 17. Chu trình nhân tố, sổ giấy và hàng đợi việc (factor cycle, paper book, job queue)

Mã nguồn: `factor_cycle.py` (điều phối), `paper.py` (sổ giấy, luật phản hồi), `jobs.py` (hàng đợi), `pf_runner.frozen_books` / `screen_in`, `factors_runner.due`; bảng `mkt.factor_cycles`, `mkt.paper_book_daily`, cột `mkt.factors.review_requested_at` (`0015_factor_cycle.sql`) và `app.jobs` (`0016_jobs.sql`). Không LLM trong chu trình đóng băng (khi lớp §18 được bật thì có thêm một chặng `llm` chạy sau Trader, chỉ ghi lại), không thêm tham số nghiên cứu: chu trình **chạy lại** quy trình đã đóng băng ở §16 trên các phiên mới, không chọn lại gì.

### 17.1 Chu trình mỗi phiên (`factors cycle`)

Mỗi phiên mới có đúng một chu trình gồm ba bước theo thứ tự **Miner → Screener → Trader**:

| Bước | Việc | Job trong `mkt.ingestion_runs` |
|---|---|---|
| Miner | `factors maintain`: kiểm định lại nhân tố `active` đến hạn, loại cái không đạt (§15) | `factors_maintain` |
| Screener | `factors screen`: thông tin thị trường và ensemble tại phiên (§16.5) | `factors_screen` |
| Trader | phát lại sổ giấy tới phiên, ghi phản hồi và bản ghi chu trình (§17.2, §17.3) | `factors_trade` |

Chu trình tự có một dòng `factors_cycle`. `watch` gọi `factor_cycle.tick` sau bước daily: phiên mới nhất chưa có chu trình (hoặc chưa xong và còn lượt thử) thì chạy. Chạy tay: `hm-analytics factors cycle [--date D]` (`task analytics:factors:cycle`).

- **Khoá:** `pg_try_advisory_lock` trên kết nối riêng (autocommit); tiến trình khác đang giữ khoá thì bỏ qua, thoát 0. Khoá mất cùng kết nối nên tiến trình chết không để lại khoá.
- **Một chu trình mỗi phiên:** khoá chính `mkt.factor_cycles(d)`. Bước đã `ok` hoặc đã `failed` (cuối cùng) trong `stages` không chạy lại ở lượt sau. Chu trình `ok`, hoặc đã dùng `MAX_ATTEMPTS = 3` lượt, thì không chạy nữa.
- **Chờ phiên tải xong:** `tick` và `factors cycle` không kèm `--date` chỉ chọn phiên mới nhất khi bước daily đã ghi nó (`mkt.market_regime` có `d` đó) và không có job nạp (`eod_*`, `INPUT_JOBS`) nào đang `running` dưới `STALE_AFTER`; nếu không thì chờ (thoát 0), để không chạy trên phiên mới tải nửa chừng rồi ghi dòng sổ giấy chỉ-thêm sai. `--date` trùng đúng phiên mới nhất cũng chờ như vậy (ngày quá khứ thì không bị chặn); `tick` ghi lý do chờ một lần cho mỗi (ngày, lý do), và bản ghi Trader ghi chú các phiên bị bỏ qua sau chu trình gần nhất (`no cycle for: …`).
- **Quy tắc `--date`:** mặc định là phiên mới nhất. Ngày sau phiên mới nhất, ngày không có dòng `ohlcv_daily`, hoặc sớm hơn chu trình mới nhất đã có (sổ giấy chỉ đi tới) đều bị từ chối (thoát 1) **trước** khi lưu dòng chu trình hay chạy bước nào; lần từ chối được ghi thành một dòng `factors_cycle` `failed` kèm lý do trong `ingestion_runs`.
- **Hai kiểu thất bại:** bước **ném ngoại lệ** (sự cố, ví dụ mất kết nối) dừng lượt, dòng chu trình thành `failed`, và `watch` thử lại ở nhịp sau cho tới `MAX_ATTEMPTS`; bước **trả 1** là thất bại đã ghi sổ và là cuối cùng (không thử lại), các bước sau vẫn chạy. Ngoại lệ: Trader chờ Screener khi Screener ném ngoại lệ còn lượt thử (dừng lượt trước Trader, nên không có sổ giấy trên ensemble cũ). Chu trình kết thúc `failed` với `error = "failed stages: …"` nếu có bước trả 1.
- **Dòng `running` bị bỏ lại:** dòng `ingestion_runs` của các job trên còn `running` quá 6 giờ được ghi `failed` ("stale: process ended") trước khi chu trình thật sự chạy. Dòng chu trình `running` của tiến trình đã chết đã tính một lượt (`attempts`).
- Chu trình không chạy backtest nặng (§17.4).

### 17.2 Sổ giấy (`paper.py`)

Sổ giấy là sổ **đóng băng** chạy tiếp về phía trước, không phải một chiến lược mới.

- **Nguồn:** `frozen_books` lấy, cho mỗi biến thể (`use_regime` false/true), dòng `walk_forward` **mới nhất** có `ingestion_runs.status = 'ok'` và `method_version = 2`, rồi đọc `config.folds[-1]`: lựa chọn (cấu hình cách dựng, nhịp cân bằng, h) và các nhân tố được chọn (`picks`). Dòng cũ hơn không đọc (dòng phương pháp 2 đời đầu chưa có `panel_end`). Người chốt dùng **tổ hợp đóng băng** ("Tổ hợp đóng băng") là sổ để theo dõi.
- **Phát lại, không mô phỏng thứ hai:** điểm là `factor_ensemble.scores` trên các nhân tố đã chọn, giao dịch là `pf_sim.simulate` (cùng lô, T+2, trần/sàn suy luận, phí, giới hạn) từ ngày đầu của sổ tới phiên D, kèm kiểm tra bất biến. Nhân tố chọn mà không còn trong thư viện bị bỏ và ghi vào `notes` ("skipped factors"). Fold không có lựa chọn thì sổ là equal-weight.
- **Chỉ phiên sau `panel_end`:** `panel_end` đóng băng là ngày cuối dữ liệu mà lần chạy nặng (và hold-out) đã nhìn. Chu trình từ chối ngày D ≤ `panel_end` của bất kỳ sổ nào. Ngày đầu của sổ giấy vì vậy là phiên **sau** `panel_end`, không bao giờ trên dữ liệu đã thấy.
- **`PARAMS` phải bằng nhau:** `params` lưu trong dòng đóng băng so với `PARAMS` hiện tại (sau khi chuẩn hoá tuple/list); khác thì Trader thất bại (cuối cùng), không phát lại bằng tham số khác.
- **Chỉ thêm dòng:** `paper_book_daily(backtest_id, d)` chỉ ghi các phiên sau ngày cuối đã lưu; dòng cũ không bị sửa. Mỗi lần phát lại so NAV của ngày cuối đã lưu với NAV tính lại; lệch quá 1e-6 tương đối thì ghi `replay_drift book <id>: stored …, replay …` vào `notes` (dữ liệu hoặc thư viện đã đổi sau lần ghi). `holdings` là số cổ phiếu cuối phiên, `orders` là các lệnh khớp trong phiên, `targets` chỉ có ở phiên cuối (kế hoạch cho phiên sau).
- **So sánh:** mỗi dòng mang `nav` của sổ, `ew_nav` (equal-weight, cùng biến thể exposure) và `bench_nav` (VNINDEX quy về NAV đầu); `result` của bản ghi chu trình gồm lợi suất sổ, equal-weight và VNINDEX từ ngày đầu của sổ. Vài phiên đầu không nói gì về chất lượng; chỉ là nhật ký.
- Sổ mà không `pick` đóng băng nào dùng được (thiếu hoặc không phân tích được) thì Trader trả 1 thay vì để sổ im lặng giữ 100% tiền mặt; `pick` bị bỏ qua được ghi vào `notes`.
- Gặp lỗi (không phiên trong panel, vi phạm bất biến, không có dòng mới) thì Trader trả 1 trước khi ghi bất cứ thứ gì; ghi sổ, cờ và bản ghi chu trình nằm trong một giao dịch.

### 17.3 Phản hồi và bản ghi chu trình

**Luật phản hồi** (`paper.feedback`): với mỗi thành viên (ensemble của Screener lưu đúng ở phiên D hợp với `picks` đóng băng, theo từng h; h nào chưa có ensemble ngày D thì chỉ dùng `picks` và `notes` ghi lại, không lấy ensemble cũ hơn) tính `realized` = mức phù hợp (RankIC trailing, **có trễ h + 1** như §16.4, nên chỉ dùng lợi suất đã biết tại D) trên `FEEDBACK_SESSIONS = 60` phiên, nhân với hướng. Nhân tố bị **đánh dấu** (`flagged`) khi `realized < 0` **và** chưa được kiểm định lại trong 60 phiên gần nhất (hạ nhiệt, cooldown: vừa kiểm định xong thì chưa đánh giá lại). **60 là tạm thời (PROVISIONAL)**, chưa hiệu chỉnh.

Nhân tố bị đánh dấu nhận `mkt.factors.review_requested_at = D`. `factors maintain` (`due`) chọn lại nhân tố khi **chỉ nhân tố `active`** có cờ đó và `last_validated` là NULL hoặc không muộn hơn cờ, ngoài quy tắc 90 ngày (§15). Nhân tố đã `retired` không được xem lại. Kiểm định lại xong thì `last_validated` vượt cờ và cờ hết tác dụng; Miner của chu trình kế tiếp là bước xử lý cờ.

**Bản ghi chu trình** (`mkt.factor_cycles`, vừa là bộ nhớ vừa là nhật ký kiểm toán): `stages` (trạng thái, `run_id` từng bước), `regime_state` và `exposure_pct` của phiên, `ensemble` (horizon, `frozen_picks`), `choice` (backtest id, biến thể, cấu hình), `book` (`targets`, `holdings` cuối phiên), `result`, `feedback`, và các trường để tái lập: `model_version`, `factors_version`, `method_version`, `fingerprint` (`panel_end`, `sha` băm tên, biểu thức, trạng thái của mọi nhân tố, `n`), `notes`, `attempts`, `error`, `started_at`, `finished_at`. Khi `sha` khác chu trình trước, `notes` có `library_changed` (thư viện đổi giữa hai phiên, đọc cùng `replay_drift`). Các trường JSON của sổ nằm theo id backtest. Ô không tính được là NULL.

### 17.4 Backtest nặng vẫn là bước thủ công

`factors backtest` (§16) **không** chạy trong chu trình. Chạy tay theo tháng và sau mỗi lần thư viện đổi (`library_changed`, nhân tố bị loại hàng loạt, `FACTORS_VERSION` tăng); dòng mới là sổ đóng băng mới và sổ giấy theo nó từ `panel_end` mới. Hold-out vẫn chỉ nhìn một lần (§16.7) và chu trình không bao giờ chạm tới nó.

### 17.5 Hàng đợi việc người dùng (`jobs.py`, `app.jobs`)

Gateway (hoặc `hm-analytics jobs enqueue --owner USER_ID --params '{…}'`, `task analytics:jobs:enqueue`) chèn một dòng; `hm-analytics worker [--once]` (`task analytics:worker`, nằm trong `dev:pipeline`) nhận việc và chạy.

- **Nhận việc:** một câu `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)` lấy việc `queued` cũ nhất, hoặc việc `running` hết hạn thuê, còn `attempts < max_attempts` (mặc định 2). **Thuê 30 phút** (`lease_until`); lease được commit trước khi chạy lâu. Việc hết thuê mà hết lượt thì `sweep` ghi `failed` ("lease expired"). Ghi kết quả có điều kiện `status = 'running' AND attempts = <lượt đã nhận>`: nếu việc đã bị nhận lại hoặc quét thì kết quả bị bỏ (log "lease lost").
- **Mỗi chủ một việc đang hoạt động:** chỉ mục duy nhất từng phần theo `owner_id` với `status IN ('queued','running')`; enqueue thứ hai báo "owner already has an active job". Không ai được quyền `DELETE`; việc chỉ mất khi chủ bị xoá (`ON DELETE CASCADE`). Gateway chỉ được `INSERT (owner_id, kind, params)` (không đặt được `status`, `result`, `max_attempts`); `max_attempts` bị chặn 1–5.
- **Danh sách trắng `custom_backtest`:** `start` (≥ 2017-01-01), `nav` (> 0), `grid_top_k`, `grid_schedule` (cặp [h, R], h ∈ {5, 10, 20}), `max_adv` (0 < · ≤ 0,2), `suitability_sessions` (20–500), `max_factors` (1–30). Khoá lạ, bool, NaN/inf, kiểu sai bị từ chối ngay khi enqueue; lưới không quá 32 cấu hình. Mọi tham số khác giữ như `PARAMS`.
- **Kết thúc cố định, không hold-out:** cuối cửa sổ luôn là `panel_end` đóng băng (người dùng không chọn), nên việc tùy biến không nhìn dữ liệu sau điểm đó; `holdout` **không bao giờ** chạy.
- **Chỉ đọc:** việc chạy trên kết nối `read_only` riêng, không ghi bảng nghiên cứu (`portfolio_backtests`, `paper_book_daily`…). Kết quả `{"report": …, "rows": […]}` (JSON an toàn: ngày ISO, NaN thành null) nằm ở `app.jobs.result`; lỗi nằm ở `error`: chỉ lỗi kiểm tham số (`ValueError`, `_Fail`) giữ nguyên nội dung (cắt 2000 ký tự); lỗi khác chỉ ghi "internal error (<kiểu lỗi>)", nội dung đầy đủ đi vào stderr. Kết quả được ghi trên một kết nối mới sau lần chạy dài. `worker` bắt mọi ngoại lệ mỗi vòng, ghi stderr, ngủ rồi poll tiếp (như `watch`).

### 17.6 Chu trình đầu tiên (12/11/2026)

Chu trình trực tiếp đầu tiên trên DB dev, phiên 2026-11-12, đã chạy Miner (không có gì đến hạn) và Screener (ghi 31 dòng ensemble), rồi Trader **từ chối giao dịch**: "2026-11-12 is not after the frozen panel_end 2026-11-12". Đó là kết quả đúng: lần backtest đóng băng đã dùng dữ liệu tới đúng phiên này và chưa có phiên nào sau `panel_end`, nên chu trình ghi `failed` (lỗi cuối cùng, không thử lại). Sổ giấy bắt đầu ở phiên kế tiếp. Chưa có sổ giấy thật nào trên dữ liệu thật; luồng này mới được kiểm trên dữ liệu tổng hợp (test e2e). Chạy chu trình dùng tới khoảng 1,8 GB RAM đỉnh và khoảng 4,5 phút cho Screener.

## 18. Lớp LLM (tắt mặc định)

Lớp tùy chọn cho các bước theo lô của đường ống nhân tố. **Tắt mặc định** và chưa dùng: người dùng yêu cầu làm sẵn để đó. Quy trình đóng băng ở §16–17 vẫn là "không LLM"; lớp này không là bước nào của nó và không đổi kết quả của nó.

Mã nguồn (`services/py/analytics/src/horsemoon_analytics`): `llm_client.py` (công tắc, adapter, `call`), `llm_miner.py`, `llm_screener.py`, `llm_trader.py`, `llm_checks.py`; chặng `llm` trong `factor_cycle.py` và lệnh `hm-analytics llm`; bảng `mkt.llm_calls` (`0017_llm_calls.sql`).

### 18.1 Công tắc, phạm vi, mô hình

- **Công tắc:** chỉ bật khi biến môi trường `HM_LLM_ENABLED` đúng bằng `"1"` (mọi giá trị khác, kể cả `true`, là tắt). Khi tắt, `call` và `make_client` ném `Disabled`, thư viện `anthropic` không được nạp (nạp lười trong `AnthropicClient`), chu trình dùng nguyên `STAGES`.
- **Chỉ theo lô, nội bộ:** chạy trong `services/py/analytics`, không có người dùng cuối, không có endpoint. **D3** (docs/13 "Không gọi LLM") giữ nguyên cho Hỏi AI và Agents trên web; docs/02 §229 đã cho phép LLM theo lô và cấm gọi khi người dùng yêu cầu.
- **Khóa API:** `ANTHROPIC_API_KEY` chỉ nằm trong `infra/.env` (mẫu trống ở `infra/.env.example`). SDK tự đọc; mã chỉ kiểm tra không rỗng, không truyền, ghi log hay lưu khóa. Cài đặt là extra tùy chọn `llm` (`anthropic>=2.8`).
- **Mô hình:** `MODEL = "claude-sonnet-5-5"` (người dùng chọn Claude Sonnet 5.5) qua `Client` Protocol nên đổi được. Gọi bằng API beta `BETA = "server-side-fallback-2026-07-01"` với `fallbacks="default"`: máy chủ tự thử mô hình dự phòng khi từ chối thuộc nhóm có thể thử lại; `mkt.llm_calls.served_model` ghi mô hình thực sự trả lời. Không phải mọi từ chối đều được thử lại, và dự phòng không có trên Bedrock/Vertex/Foundry. Đầu ra theo JSON schema (`output_config.format`), `stop_reason == "refusal"` được đọc trước nội dung và ghi là `refused`; hết `max_tokens` hoặc JSON hỏng ghi là `invalid`.

### 18.2 Ngân sách, cache, sổ cái

- **Ngân sách hệ thống** theo vai trò và theo ngày (múi giờ Asia/Ho_Chi_Minh), tính bằng token (vào + ra + cache): `ROLES` = miner 300.000 (`max_tokens` 16.000, effort medium), screener 100.000 (8.000, low), trader 50.000 (8.000, low). **PROVISIONAL**, ta chọn, chưa hiệu chỉnh bằng chi phí thật. Trước mỗi lần gọi thật, nếu đã dùng + ước lượng đầu vào (độ dài system + user chia 3) + `max_tokens` của vai trò vượt ngân sách thì ném `BudgetExceeded`. Giới hạn theo gói người dùng (Free/Pro/Max) để dành cho task sau.
- **Sổ cái `mkt.llm_calls`** (bảng riêng): mỗi lần gọi một dòng (vai trò, mô hình yêu cầu và mô hình trả lời, `prompt_hash`, trạng thái, token, `request`, `response`, `outcome`, lỗi), commit ngay để rollback của bên gọi không xóa chi phí. Không lưu khóa.
- **Cache** theo `prompt_hash` = sha256 của mô hình, vai trò, system, user, schema, `max_tokens`, effort: một dòng `ok` cùng hash thì trả lại (phản hồi sai hình dạng bị bên gọi từ chối được lưu `invalid` nên không bao giờ được phát lại), không gọi và không tính ngân sách. Kiểm tra độ ổn định bỏ cache có chủ đích.
- Thứ tự trong `call`: công tắc, cache, ngân sách, mô hình, một dòng sổ cái.

### 18.3 Các vai trò

- **Miner** (`llm_miner`): chỉ nhận **ngữ pháp** (cú pháp, trường, toán tử, giới hạn từ `factor_dsl`), ngày, và danh sách biểu thức chuẩn tắc đã lưu; không có số đo hay trạng thái nhân tố. Đề xuất tối đa `MAX_PROPOSALS = 5` biểu thức mỗi lần. Mỗi biểu thức phải qua `factor_dsl.parse` (danh sách trắng toán tử, giới hạn cửa sổ, nút, độ sâu), trùng chuẩn tắc với biểu thức đã lưu bị loại. **Tên do mã sinh** (`LLM_` + 10 ký tự băm chuẩn tắc), không bao giờ lấy tên từ mô hình, nên không ghi đè nhân tố khác. Kiểm định (`validate_all`) chạy trên bảng giá **kết thúc ngày trước phiên hold-out đầu tiên**, bắt đầu từ `MINE_START = 2017-01-01`; chưa có hold-out được ghi thì từ chối khai thác. Lưu bằng `store_factors(..., "llm")` với `source = 'llm'`. `factors maintain` kiểm lại nhân tố này như mọi nhân tố khác (loại theo 504 phiên cuối). Hold-out không bị dùng để chọn nhân tố LLM.
- **Screener** (`llm_screener`): chẩn đoán chế độ thị trường từ **bốn số đo** của `market_info_daily` (xu hướng, biến động, tương quan, độ rộng; không đưa trạng thái đo được hay tỷ trọng vào), kèm điểm **liên quan** từ 0 đến 1 cho từng nhân tố trong ensemble. Mọi thứ chỉ **ghi lại** vào `outcome`; điểm liên quan **không bao giờ đổi trọng số** hay ensemble của §16. Thêm **độ tương tự ngữ nghĩa** giữa các cặp nhân tố (tối đa 8 nhân tố), đặt cạnh `1 - NTED` (§15) và Spearman giữa hai điểm (NaN dưới 3 cặp).
- **Trader** (`llm_trader`): chỉ **gợi ý** cấu hình backtest trong danh sách trắng của `jobs.parse_params` (khóa `grid_top_k`, `grid_schedule`, `max_adv`, `suitability_sessions`, `max_factors`, cùng lý do), kiểm bằng chính hàm đó và lưu `{valid, params | error, reason}` vào dòng sổ cái. **Không bao giờ thay lựa chọn đóng băng**: không đổi `PARAMS`, không xếp việc, không chạm sổ giấy (`_check_frozen` vẫn từ chối lệch tham số).

### 18.4 Kiểm tra độ ổn định và nhất quán chế độ

- **Độ ổn định** (`llm_checks.stability`): lặp lại `diagnose` hoặc `propose` n lần (2 đến 10) với cache bị bỏ qua; báo tỷ lệ nhãn trùng nhau và phương sai độ tin cậy (diagnose) hoặc Jaccard trung bình giữa các tập biểu thức (propose), cùng `n_ok` và `n_failed`. Lần lặp lỗi được đếm, không ném. `propose` không kiểm định hay lưu gì.
- **Nhất quán chế độ** (`coherence_rate`): tỷ lệ nhãn của LLM trùng `regime_state` đo được trong N ngày gần nhất, trên các dòng screener `ok` có phán quyết (các lần lặp của kiểm tra độ ổn định được đánh dấu `stability` và không tính). Vì lời nhắc không chứa trạng thái đo được nên phép so là mù. Đây là số đo chất lượng của LLM, không phải điều kiện của quy trình.

### 18.5 Chặng chu trình và lệnh

Khi bật, `active_stages()` thêm chặng `llm` sau Trader (`LLM_JOB = "factors_llm"` ghi vào `mkt.ingestion_runs`): chạy `diagnose` rồi `propose`, mỗi bước tự bắt lỗi, và **luôn trả 0**, nên chặng này không làm chu trình thất bại hay tốn lần thử. Khi tắt, chu trình giống hệt trước. Lệnh `hm-analytics llm` (`status`, `propose`, `diagnose`, `suggest`, `stability`, `similarity`): `status` chạy được khi tắt, không in khóa, và in token đã dùng/ngân sách hôm nay theo vai trò cùng tỷ lệ nhất quán chế độ 60 ngày khi `ANALYTICS_DATABASE_URL` đặt và nối được (không thì in `db: unreachable`, vẫn mã 0); các lệnh còn lại thoát với mã 1 khi tắt, trước khi nối DB, và cũng thoát 1 khi kết quả có `status` khác `ok`. Chặng `llm` ghi lỗi của bước (ngoại lệ hoặc `status` khác `ok`) vào lần chạy `factors_llm` với `rows` = số nhân tố lưu + 1 cho chẩn đoán `ok`.

### 18.6 Bật sau này và giới hạn

1. `uv sync --package horsemoon-analytics --extra llm`; đặt `HM_LLM_ENABLED=1` và `ANTHROPIC_API_KEY` trong `infra/.env`; áp migration 0017.
2. `hm-analytics llm status`, rồi thử tay một `llm diagnose` và theo dõi chi phí trong `mkt.llm_calls` trước khi để chu trình tự gọi.

Giới hạn:
- **Pháp lý:** không có chữ do LLM sinh ra nào tới người dùng cuối (không hiển thị, không gửi). Muốn có phải qua luật sư rà soát và ngân sách token theo gói (docs/12) trước.
- **Ngân sách và cache là PROVISIONAL**; hiệu chỉnh khi có chi phí thật.
- **Đa kiểm định:** mỗi biểu thức LLM thêm vào là thêm một lần chọn trên cùng dữ liệu trước hold-out (§16.9); hold-out đã được nhìn một lần và không dùng lại.
- **Mô hình không tất định:** cache cho cùng lời nhắc cùng đáp án; độ ổn định đo ở §18.4, nên không coi một câu trả lời là bằng chứng.
- **Chưa có số đo thực:** chưa có lần gọi thật nào; tài liệu này không chép số.

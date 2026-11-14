/** EN strings for opportunities. Keyed by the Vietnamese source text. */
export const opportunities: Record<string, string> = {
  // quick screens: shared parts (QuickParts, quick.ts)
  'Trả lời câu hỏi': 'Question it answers',
  'Nhịp cập nhật': 'Update rhythm',
  'Hành động tiếp theo': 'Next step',
  'Cách tính': 'How it is calculated',
  đạt: 'met',
  'chưa đạt': 'not met',
  'Giá điều chỉnh theo sự kiện quyền · kỳ tính theo phiên · đã loại {n} mã thanh khoản thấp (GTGD TB20 dưới ngưỡng hoặc < 18/20 phiên có giao dịch).':
    'Prices adjusted for corporate actions · periods counted in sessions · {n} illiquid stocks excluded (Avg20 traded value below the floor, or trades in fewer than 18 of 20 sessions).',
  trần: 'at the ceiling',
  sàn: 'at the floor',
  'trong 5 phiên gần nhất': 'in the last 5 sessions',
  Mở: 'Open',
  'Tạm: tính theo phiên đóng cửa gần nhất, cập nhật sau khi đóng cửa':
    'Provisional: based on the last close, updated after the close',
  'Tạm: khối lượng mới tích luỹ đến lúc này': 'Provisional: volume so far today',
  tạm: 'prov.',
  'Thứ hạng nếu xếp lại ngay': 'Rank if re-sorted now',
  'Còn {n} mã ngoài VN30. Gói Pro {action} toàn bộ {total} mã.':
    '{n} more non-VN30 stocks. Pro {action} all {total} stocks.',
  quét: 'scans',
  'quét tích lũy trên': 'scans for accumulation across',
  'xếp hạng': 'ranks',
  'Số đo ngày {d}, chưa cập nhật phiên mới nhất.':
    'Measurements as of {d}, not yet updated for the latest session.',
  'Gói Pro xếp hạng toàn thị trường': 'Pro ranks the whole market',
  'Bỏ lọc ngành': 'Clear sector filter',
  'Đặt lại': 'Reset',
  'Tuỳ chỉnh': 'Options',
  'Tuỳ chỉnh xếp hạng': 'Ranking options',
  'Thanh khoản tối thiểu': 'Minimum liquidity',
  'GTGD tối thiểu': 'Minimum traded value',
  'GTGD TB 20 phiên ≥': '20-session avg traded value ≥',
  'Ẩn mã đang khoá trần/sàn': 'Hide stocks locked at the ceiling/floor',
  'Giá khoá trần/sàn chưa phải giá cân bằng.':
    'A price locked at the ceiling/floor is not a clearing price yet.',
  'Toàn thị trường': 'Whole market',
  '1 tuần': '1 week',
  '1 tháng': '1 month',
  '3 tháng': '3 months',
  'Từ đầu năm': 'Year to date',
  '1T': '1W',
  '1Th': '1M',
  '3Th': '3M',
  'Xếp theo': 'Sort by',
  HẠNG: 'RANK',
  'TỔNG QUAN': 'OVERVIEW',
  'THEO NGÀNH': 'BY SECTOR',
  'BẢN ĐỒ': 'MAP',
  'Bảng xếp hạng': 'Ranking',
  'Chưa tải được bảng xếp hạng': "Couldn't load the ranking",
  'Chưa tải được nến': "Couldn't load candles",
  'Chưa có nến cho mã này': 'No candles for this ticker yet',
  'Chưa có mã nào để xem lịch sử': 'No ticker to show history for',
  'Cả {n} mã đã nằm ở nhóm dẫn đầu phía trên.':
    'All {n} stocks are already in the top group above.',
  'Không mã nào trong bộ lọc': 'No stocks in this screen',
  'Nới ngưỡng GTGD hoặc bỏ lọc sàn/ngành.':
    'Lower the traded value floor or clear the exchange/sector filter.',

  // Tích lũy (AccPage, AccBoard)
  '07 / BỘ LỌC · TÍCH LŨY': '07 / SCREENER · ACCUMULATION',
  'Ai đang gom hàng trong im lặng.': 'Who is quietly accumulating.',
  'Mã đi ngang trong hộp hẹp nhiều tuần với khối lượng cao bất thường. Danh sách để theo dõi và đặt cảnh báo, chưa phải tín hiệu mua.':
    'Stocks moving sideways in a narrow box for weeks on unusually high volume. A list to watch and set alerts on, not a buy signal.',
  'Mã nào đang đi ngang trong hộp hẹp với khối lượng cao bất thường?':
    'Which stocks are moving sideways in a narrow box on unusually high volume?',
  'Cuối phiên: hộp và số đo chốt lúc 15:00, trong phiên chỉ giá và vị trí đổi':
    'End of day: the box and measurements are fixed at 15:00; during the session only price and position move',
  'Đặt cảnh báo khi giá vượt đỉnh hộp': 'Set an alert for a break above the box top',
  'Đang xem': 'Showing',
  Nhóm: 'Group',
  'Đủ điều kiện hộp': 'All box checks met',
  'Thiếu 1 điều kiện': 'One check short',
  'Đủ điều kiện': 'All checks met',
  'đủ điều kiện hộp': 'meeting all box checks',
  'thiếu 1 điều kiện': 'one check short',
  'đủ điều kiện': 'all checks met',
  'thiếu 1': 'one short',
  'Xếp lại theo số phiên': 'Sort by sessions again',
  'Số phiên': 'Sessions',
  'Sát đỉnh hộp': 'Near box top',
  'SÁT ĐỈNH HỘP': 'NEAR BOX TOP',
  'KL hộp/trước hộp': 'Vol box/pre-box',
  'KL hộp / trước hộp': 'Vol box / pre-box',
  'Sát đỉnh hộp = giá đang ở gần đỉnh nhất, gần điểm kích hoạt nhất.':
    'Near box top = price closest to the top, so closest to the trigger.',
  'Hộp càng dài, khối lượng càng lớn càng đáng chú ý':
    'The longer the box and the heavier the volume, the more it deserves a look',
  'Bấm một chấm để xem chi tiết': 'Click a dot for details',
  'Bản đồ tích lũy: số phiên trong hộp và khối lượng so với trước hộp':
    'Accumulation map: sessions in the box and volume versus before the box',
  'Số phiên trong hộp →': 'Sessions in the box →',
  'Ngưỡng 1,5×': '1.5× threshold',
  'PHIÊN TRONG HỘP': 'SESSIONS IN THE BOX',
  'Vượt đỉnh': 'Break above',
  'Thủng đáy': 'Break below',
  'Đóng chi tiết': 'Close details',
  'Vị trí trong hộp': 'Position in the box',
  'Biểu đồ {s} với hộp {n} phiên': '{s} chart with its {n}-session box',
  'Đặt cảnh báo vượt hộp cho': 'Set a box breakout alert for',
  'Đặt cảnh báo khi vượt hộp': 'Set an alert for a box breakout',
  'hộp {n} phiên': '{n}-session box',
  'phá vỡ hụt': 'failed breaks',
  'Trước hộp': 'Before the box',
  'Hồ sơ KL (ước tính từ nến ngày)': 'Volume profile (estimated from daily bars)',
  'Đóng cửa': 'Close',
  'Các nhịp điều chỉnh từ đỉnh nền {d} {p}': 'Pullbacks from the base high {d} {p}',
  'Nền ngắn hơn 60 phiên': 'Base shorter than 60 sessions',
  'KL TB': 'Avg vol',
  'đang chạy': 'in progress',
  'Co hẹp liên tiếp': 'Successive contractions',
  'nhỏ hơn nhịp trước': 'smaller than the previous leg',
  'ngưỡng đảo chiều 3%': 'reversal threshold 3%',
  Đáy: 'Low',
  Đỉnh: 'High',
  'Khối lượng ≥ 1,4× TB20.': 'Volume ≥ 1.4× Avg20.',
  'Còn cách': 'Distance',
  'Khối lượng trong hộp / 60 phiên trước hộp': 'Volume in the box / the 60 sessions before it',
  'Không có mã nào trong nhóm này': 'No stocks in this group',
  'Chọn nhóm khác, phạm vi rộng hơn, hoặc bấm Đặt lại.':
    'Pick another group, a wider scope, or press Reset.',
  'Hộp và số đo tính trên dữ liệu cuối phiên; trong phiên chỉ giá và vị trí trong hộp thay đổi.':
    'The box and measurements use end-of-day data; during the session only price and position in the box change.',
  'Hộp giá': 'Price box',
  'N lớn nhất trong [20; 120] sao cho (HH_N − LL_N) / LL_N ≤ 12%':
    'Largest N in [20; 120] with (HH_N − LL_N) / LL_N ≤ 12%',
  'ER = |C_t − C_(t−N)| / Σ|C_i − C_(i−1)| ≤ 0,30':
    'ER = |C_t − C_(t−N)| / Σ|C_i − C_(i−1)| ≤ 0.30',
  'SMA_N(V) / SMA60(V) của 60 phiên trước hộp ≥ 1,5. KL có thể gồm thoả thuận (chưa tách được)':
    'SMA_N(V) / SMA60(V) of the 60 sessions before the box ≥ 1.5. Volume may include put-through trades (not separated yet)',
  'Phá vỡ hụt ↑': 'Failed break ↑',
  'H_i > max(H 10 phiên trước) nhưng C_i đóng dưới mức đó (↓ đối xứng)':
    'H_i > max(H of the prior 10 sessions) but C_i closes below it (↓ is the mirror case)',
  'Hướng dòng tiền': 'Money flow direction',
  'CMF = Σ[((C−L)−(H−C))/(H−L)·V] / ΣV · udv = KL phiên tăng / KL phiên giảm':
    'CMF = Σ[((C−L)−(H−C))/(H−L)·V] / ΣV · udv = up-session volume / down-session volume',
  'Kích hoạt = đóng cửa trên đỉnh hộp + 1 bước giá với KL ≥ 1,4× TB20, nối sang tín hiệu breakout.':
    'Trigger = a close above the box top + 1 tick on volume ≥ 1.4× Avg20, handing over to the breakout signal.',
  'Số phiên trung bình': 'Average sessions',
  'Ngành có nhiều mã': 'Sectors with the most stocks',
  'Chưa có mã nào.': 'No stocks yet.',
  'Bấm một ngành để lọc.': 'Click a sector to filter.',
  'Khối lượng chưa so được: chưa đủ 60 phiên trước hộp':
    'Volume not comparable yet: fewer than 60 sessions before the box',
  'Khối lượng gấp {x}× so với trước hộp': 'Volume {x}× the pre-box level',
  'Đi ngang {n} phiên trong hộp {lo}–{hi} (rộng {w}%). {vol}, CMF {cmf}.':
    'Sideways for {n} sessions in a {lo}–{hi} box ({w}% wide). {vol}, CMF {cmf}.',
  'Hộp ≥ 20 phiên, rộng ≤ 12%': 'Box ≥ 20 sessions, ≤ 12% wide',
  'Đi ngang (ER ≤ 0,30)': 'Sideways (ER ≤ 0.30)',
  'Khối lượng ≥ 1,5× trước hộp': 'Volume ≥ 1.5× pre-box',
  'Phá vỡ hụt cả hai chiều': 'Failed breaks both ways',

  // Hồi & Điều chỉnh (BouncePage, BounceBoard)
  '07 / BỘ LỌC · HỒI & ĐIỀU CHỈNH': '07 / SCREENER · PULLBACK & REBOUND',
  'Giảm bao nhiêu, hồi bao nhiêu.': 'How far down, how far back.',
  'Đo mức giảm từ đỉnh, mức hồi từ đáy và khoảng cách tới hỗ trợ theo nhiều kỳ. Chỉ hiện số đo; nhãn chỉ có sau khi qua kiểm định.':
    'Measures the drop from the high, the rebound from the low and the distance to support over several periods. Measurements only; labels come after validation.',
  'Nhịp giảm hoặc cú hồi hôm nay sâu tới đâu, đang ở đâu so với hỗ trợ?':
    "How deep is today's pullback or rebound, and where does it sit against support?",
  'Cuối phiên; trong phiên chỉ giá đổi, số đo là tạm':
    'End of day; during the session only price moves and measurements are provisional',
  'Đọc số đo, mở bàn phân tích để lập kế hoạch':
    'Read the measurements, then open the analysis desk to plan',
  'Giảm và hồi': 'Pullback and rebound',
  'Giảm từ đỉnh 1Th': 'Drop from 1M high',
  'Độ mạnh hồi': 'Rebound strength',
  'Gần hỗ trợ': 'Near support',
  'Từ đỉnh 1Th': 'From 1M high',
  'Hồi từ đáy 1Th': 'Rebound from 1M low',
  'Mức hỗ trợ': 'Support',
  'Mức giảm từ đỉnh': 'Drop from high',
  'Mức hồi từ đáy': 'Rebound from low',
  'Biểu đồ {s} 60 phiên với hỗ trợ': '{s} 60-session chart with support levels',
  'Chưa tải được bảng số đo': "Couldn't load the measurements",
  'Giảm bao nhiêu từ đỉnh, đã hồi bao nhiêu từ đáy':
    'How far off the high, how far back from the low',
  'Rỗng = dưới MA200 và MA50 < MA200': 'Hollow = below MA200 and MA50 < MA200',
  'Bản đồ: giảm từ đỉnh 1 tháng và hồi từ đáy 1 tháng':
    'Map: drop from the 1-month high and rebound from the 1-month low',
  'Bảng số đo': 'Measurements',
  'LỊCH SỬ': 'HISTORY',
  'Các lần giảm sâu tương tự trước đây': 'Past pullbacks of a similar depth',
  'Đang giảm': 'Now',
  'lần có đủ 20 phiên sau đó': 'episodes with a full 20 sessions after',
  'Ít mẫu (N < 5), số đo không đáng tin': 'Few samples (N < 5), the figures are not reliable',
  'Sau 10 phiên': 'After 10 sessions',
  'Sau 20 phiên': 'After 20 sessions',
  TB: 'Avg',
  '% dương': '% positive',
  'Phân bố': 'Distribution',
  'KL hồi / KL giảm': 'Rebound vol / decline vol',
  'Số đo quá khứ của chính mã này, không phải khuyến nghị. Lần giảm tương tự: độ sâu 21 phiên lệch ≤ 3 điểm %, mỗi đợt tính một lần, bỏ đợt có biến động giá một phiên > 15%.':
    'Past measurements of this stock only, not a recommendation. Similar pullback: 21-session depth within 3 points, one episode per dip, episodes with a one-day price move above 15% are dropped.',
  'Đã bỏ {n} đợt nghi sai giá điều chỉnh.':
    'Dropped {n} episodes with suspected bad adjusted prices.',
  'Vị trí 1Th': '1M position',
  'Hồi (ATR)': 'Rebound (ATR)',
  'Chưa xếp hạng vì có phiên khoá trần/sàn trong 3 phiên gần nhất':
    'Not ranked: locked at the ceiling/floor within the last 3 sessions',
  'Giảm từ đỉnh / hồi từ đáy': 'Drop from high / rebound from low',
  'dip_n = C / HH_n − 1 · bounce_n = C / LL_n − 1, n = 5 · 21 · 63 phiên':
    'dip_n = C / HH_n − 1 · bounce_n = C / LL_n − 1, n = 5 · 21 · 63 sessions',
  'Đáy swing (3 phiên mỗi bên) trong 120 phiên, gom các đáy cách nhau ≤ 1 ATR14; cùng MA50, MA200':
    'Swing lows (3 sessions each side) over 120 sessions, merging lows within 1 ATR14 of each other; plus MA50 and MA200',
  '(C − đáy 5 phiên) / ATR14, chỉ tính khi đáy cách hỗ trợ ≤ 0,5 ATR · vị trí đóng cửa trong biên độ phiên · KL so với TB20':
    "(C − 5-session low) / ATR14, only when that low is within 0.5 ATR of support · close position in the session's range · volume vs Avg20",
  Nhãn: 'Labels',
  'Chỉ công bố sau kiểm định (docs/14 §6)': 'Published only after validation (docs/14 §6)',
  'Số đo của cả bộ lọc': 'Measurements for the whole screen',
  'Số mã trong bộ lọc': 'Stocks in the screen',
  'Trung vị giảm từ đỉnh 1Th': 'Median drop from 1M high',
  'Giảm từ đỉnh ≥ 8%': 'Drop from high ≥ 8%',
  'Cách hỗ trợ ≤ 1 ATR': 'Within 1 ATR of support',
  'Dưới MA200': 'Below MA200',
  'Ngành nào giảm sâu nhất': 'Which sectors fell the most',
  'Bấm một ngành để lọc bảng. Số bên phải là mức giảm từ đỉnh 1Th trung bình.':
    'Click a sector to filter the table. The number on the right is the average drop from the 1M high.',
  'Đáy 5 phiên chạm hỗ trợ': '5-session low touched support',
  'Bật ≥ 1,5 ATR': 'Bounced ≥ 1.5 ATR',
  'Đóng cửa gần đỉnh phiên': "Closed near the session's high",
  'KL ≥ 1,2× TB20': 'Vol ≥ 1.2× Avg20',

  // Hiệu suất (PerfPage, PerfBoard)
  '07 / BỘ LỌC · HIỆU SUẤT': '07 / SCREENER · PERFORMANCE',
  'Ai đang dẫn đầu.': 'Who is leading.',
  'Mã tăng mạnh nhất theo khoảng thời gian bạn chọn, cập nhật theo giá trong phiên.':
    'The biggest gainers over the period you pick, updated with intraday prices.',
  'Mã và ngành nào đang tăng mạnh nhất, ở kỳ nào?':
    'Which stocks and sectors are gaining the most, and over which period?',
  'Trong phiên: giá cập nhật vài giây một lần, xếp lại mỗi 10 giây':
    'Intraday: prices update every few seconds, re-sorted every 10 seconds',
  'Mở mã dẫn đầu, thêm vào watchlist': 'Open the leaders, add them to your watchlist',
  'Khoảng thời gian': 'Period',
  'Xếp theo: tăng ổn định': 'Sort by: steady gain',
  'Xếp lại theo mức tăng': 'Sort by gain again',
  'Thứ hạng tự xếp lại mỗi 10 giây. Bấm để xếp ngay.':
    'Ranks re-sort every 10 seconds. Click to re-sort now.',
  'Xếp lại thứ hạng ngay': 'Re-sort ranks now',
  'Mức tăng': 'Gain',
  'Tăng ổn định': 'Steady gain',
  'Tăng ổn định = mức tăng chia cho độ dao động hằng ngày. Đẩy mã tăng đều lên trên mã chỉ có một phiên trần.':
    'Steady gain = gain divided by daily volatility. It puts steady gainers ahead of stocks with a single ceiling session.',
  'Tăng đều qua các kỳ hay chỉ một lúc': 'Steady across periods, or a one-off',
  'Xếp hạng': 'Ranking',
  'So sánh các kỳ': 'Compare periods',
  'Khối lượng hôm nay / trung bình 20 phiên': "Today's volume / 20-session average",
  'KL/TB20': 'Vol/Avg20',
  'Số kỳ có lợi suất dương': 'Number of periods with a positive return',
  'Kỳ tăng': 'Up periods',
  'trên 5 kỳ tăng': 'of 5 periods up',
  'Thứ hạng tự xếp lại mỗi 10 giây; ▲▼ là hạng nếu xếp lại ngay.':
    'Ranks re-sort every 10 seconds; ▲▼ show the rank if re-sorted now.',
  'Giá / giá tham chiếu − 1. UPCOM: tham chiếu ước tính từ giá bình quân phiên trước':
    "Price / reference price − 1. UPCOM: reference estimated from the prior session's average price",
  '1 tuần · 1 tháng · 3 tháng': '1 week · 1 month · 3 months',
  'r_n = C_t / C_(t−n) − 1, n = 5 · 21 · 63 phiên, giá điều chỉnh':
    'r_n = C_t / C_(t−n) − 1, n = 5 · 21 · 63 sessions, adjusted prices',
  'C_t / giá đóng cửa phiên cuối năm trước − 1': "C_t / the prior year's last close − 1",
  'r_n / (σ_ngày,63 × √n): tách mã tăng đều khỏi mã chỉ có một phiên trần':
    'r_n / (σ_daily,63 × √n): separates steady gainers from stocks with a single ceiling session',
  'Trung bình lợi suất các mã trong bộ lọc, cùng kỳ':
    'Average return of the stocks in the screen, same period',
  'Đủ dữ liệu': 'Enough data',
  '≥ n+1 phiên và ≥ 18/20 phiên gần nhất có giao dịch. Hoà: GTGD TB20, rồi mã':
    '≥ n+1 sessions and trades in ≥ 18 of the last 20 sessions. Ties: Avg20 traded value, then ticker',
  'Trong phiên chỉ giá thay đổi: các mốc C_(t−n) được tính sẵn mỗi đêm. KL có thể gồm thoả thuận.':
    'During the session only prices change: the C_(t−n) anchors are precomputed nightly. Volume may include put-through trades.',
  'ĐỘ RỘNG': 'BREADTH',
  'mã tăng': 'of stocks up',
  'Trung vị': 'Median',
  'Có phiên trần (5 phiên)': 'Hit the ceiling (5 sessions)',
  'Sức mạnh lan rộng: đa số mã cùng tăng.': 'Broad strength: most stocks are rising together.',
  'Thị trường phân hoá: chỉ một nhóm nhỏ dẫn đầu.':
    'A split market: only a small group is leading.',
  'Tăng giảm đan xen.': 'A mix of gainers and losers.',
  'Ngành nào kéo bảng xếp hạng': 'Which sectors drive the ranking',
  'Bấm một ngành để lọc bảng xếp hạng.': 'Click a sector to filter the ranking.',

  // custom screener, analysis desk, stock page, journal
  'Dòng tiền khối ngoại theo ngành thuộc gói Max': 'Sector foreign flow is a Max feature',
  'Chưa chạy được bộ lọc': "Couldn't run the screen",
  'SSI, hoa sen…': 'SSI, hoa sen…',
  'Chưa đủ dữ liệu': 'Not enough data',
  'Điểm và nhận định của sáu nhà phân tích mở lại vào ngày mai, hoặc ngay với gói Pro.':
    "The six analysts' scores and views unlock again tomorrow, or right away with Pro.",
  'Chưa tải được báo cáo tài chính': "Couldn't load the financial statements",
  'Thành lập': 'Founded',
  'nhân sự': 'employees',
  'Chưa có báo cáo tài chính cho mã này': 'No financial statements for this stock yet',
  'Chưa tải được nhóm cùng ngành': "Couldn't load sector peers",
  'Còn {n} mã cùng ngành ngoài VN30. Gói Pro mở toàn bộ nhóm ngành.':
    '{n} more non-VN30 sector peers. Pro unlocks the whole sector group.',
  'chưa có dữ liệu pha ngành.': 'no sector phase data yet.',
  // Performance: weekly RRG per ticker
  'Biểu đồ xoay vòng cổ phiếu (RRG)': 'Stock rotation chart (RRG)',
  'Màu = hồi từ đáy': 'Colour = rebound from low',
  tăng: 'up',
  giảm: 'down',
  'Xoay vòng theo mã (RRG tuần, so với VN-Index)': 'Rotation by ticker (weekly RRG, vs VN-Index)',
  'Chưa tải được biểu đồ RRG': 'Could not load the RRG chart',
  'Chưa có dữ liệu RRG cho các mã này': 'No RRG data for these tickers yet',
  'tuần đến': 'week to',
  // Screener quick backtest
  'BACKTEST NHANH': 'QUICK BACKTEST',
  'Nếu giữ đúng bộ lọc này mỗi tuần': 'Holding exactly this screen every week',
  'Đang chạy backtest…': 'Running the backtest…',
  'Chưa chạy được backtest': "Couldn't run the backtest",
  'Chưa có lịch sử để chạy backtest': 'No history to backtest yet',
  'Cần ít nhất một tuần đã chấm điểm.': 'At least one scored week is needed.',
  'Rổ theo bộ lọc': 'Screen basket',
  'Từ {from} đến {to}, chỉ số hoá 100: {name} {nav}, {benchName} {bench}.':
    'From {from} to {to}, indexed to 100: {name} {nav}, {benchName} {bench}.',
  'Số mã giữ mỗi tuần': 'Names held each week',
  'Số mã giữ mỗi tuần: từ {min} đến {max}': 'Names held each week: {min} to {max}',
  'Kết quả backtest nhanh': 'Quick backtest results',
  'Thước đo': 'Measure',
  'Chưa áp dụng: {list}': 'Not applied: {list}',
  '{n} lượt mã đạt bộ lọc nhưng không có giá mua nên bị bỏ qua.':
    '{n} name-weeks passed the screen but had no buying price and were skipped.',
  'Tổng lợi suất': 'Total return',
  'Lợi suất năm (CAGR)': 'Annual return (CAGR)',
  'Sụt giảm tối đa': 'Max drawdown',
  'Tuần có lãi': 'Positive weeks',
  '{n} tuần · đã trừ phí 0,4% khứ hồi + 0,1% trượt · không phải khuyến nghị':
    '{n} weeks · net of 0.4% round-trip fees + 0.1% slippage · not a recommendation',
  'Chưa gồm mã đã huỷ niêm yết trước 11/2026.': 'Excludes stocks delisted before 11/2026.',
}

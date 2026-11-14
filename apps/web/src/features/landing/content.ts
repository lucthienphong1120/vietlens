/** Static landing copy (prototype §8.1). Numbers live in loader data, not here. */
import { Clock, Target, Zap, type LucideIcon } from 'lucide-react'

export const LANDING_LINKS: [id: string, label: string][] = [
  ['method', 'Phương pháp'],
  ['features', 'Tính năng'],
  ['faq', 'Hỏi đáp'],
]
/** Header links for the page at hand: the no-data page has no method or features section. */
export const navLinks = (sections: boolean) =>
  sections ? LANDING_LINKS : LANDING_LINKS.filter(([id]) => id !== 'method' && id !== 'features')

export const FAQS: [q: string, a: string][] = [
  [
    'Horsemoon có đặt lệnh hay giữ tiền của tôi không?',
    'Không. Horsemoon là công cụ phân tích: không kết nối tài khoản chứng khoán, không đặt lệnh, không giữ tiền. Bạn tự quyết định và tự đặt lệnh ở công ty chứng khoán của mình.',
  ],
  [
    'Điểm hội tụ và kết luận được tính như thế nào?',
    'Sáu nhà phân tích (Kỹ thuật, Cơ bản & Định giá, Dòng tiền, Vĩ mô & Ngành, Tin tức, Rủi ro) chấm điểm độc lập từ 0 đến 100. Trưởng phân tích cân trọng số, đo mức đồng thuận và chỉ ra bất đồng trước khi đưa ra một trong năm kết luận.',
  ],
  [
    'Dữ liệu lấy từ đâu và cập nhật bao lâu một lần?',
    // TODO(docs/05-roadmap.md Phase 0): chưa có hợp đồng data vendor. Sửa câu này (nêu
    // tên nguồn) khi có kết quả xin phép DNSE/SSI hoặc ký vendor. Không được ghi là lấy
    // trực tiếp từ sàn.
    'Horsemoon tổng hợp giá, khối lượng của cổ phiếu niêm yết trên HOSE, HNX, UPCOM và báo cáo tài chính theo công bố thông tin của doanh nghiệp. Mỗi khối ghi rõ nguồn và nhãn độ tươi (Realtime, Trễ, Dữ liệu đóng cửa) để bạn biết mình đang nhìn số liệu của lúc nào.',
  ],
  [
    'Horsemoon có miễn phí không?',
    'Có. Horsemoon là mã nguồn mở và miễn phí: mọi tính năng mở cho mọi tài khoản.',
  ],
]

export interface Persona {
  tag: string
  /** The persona's figure, shown large, and the words that complete it. */
  stat: string
  unit: string
  title: string
  text: string
  icon: LucideIcon
}
export const PERSONAS: Persona[] = [
  {
    tag: 'NGƯỜI MỚI',
    stat: '15',
    unit: 'phút sau giờ làm',
    title: 'Cần một phương pháp để khỏi phải đoán.',
    text: 'Mở Tổng quan, đọc chế độ thị trường và Market Brief, rồi xem 5 cơ hội có kế hoạch. Bạn không phải ngồi nhìn bảng giá cả ngày.',
    icon: Clock,
  },
  {
    tag: 'SWING TRADER',
    stat: '30–100',
    unit: 'mã theo dõi',
    title: 'Theo dõi nhiều mã mà không rối.',
    text: 'Bàn phân tích lọc theo giai đoạn và điểm Early. Cảnh báo sẽ nhắc khi một mã vượt pivot hoặc một ngành đổi pha.',
    icon: Target,
  },
  {
    tag: 'BÁN CHUYÊN',
    stat: '60',
    unit: 'giây cho mỗi lần Radar cập nhật',
    title: 'Cần dữ liệu nhanh và có thể kiểm tra lại.',
    text: 'Radar cập nhật mỗi 60 giây, RRG có đuôi 12 tuần, backtest chạy theo tham số bạn đặt, và Webhook để nối vào quy trình riêng.',
    icon: Zap,
  },
]

export type ChainTarget = 'sectors' | 'desk' | 'stock'
export type StoryId = 'sectors' | 'leader' | 'entry' | 'plan'
/** One chapter of the method story: number, name, promise, explanation, app page it opens. */
export interface StoryStep {
  id: StoryId
  n: string
  k: string
  t: string
  d: string
  page: ChainTarget
}
export const STORY: StoryStep[] = [
  {
    id: 'sectors',
    n: '01',
    k: 'Sóng ngành',
    t: 'Biết dòng tiền đang đi đâu',
    d: 'Bản đồ RRG xếp mỗi ngành vào một trong bốn pha. Ngành vừa sang Khởi sóng hoặc đang Sóng mạnh là nơi nên tìm cổ phiếu, còn ngành Ngoài sóng thì tránh.',
    page: 'sectors',
  },
  {
    id: 'leader',
    n: '02',
    k: 'Cổ phiếu dẫn dắt',
    t: 'Chọn mã mạnh nhất trong ngành mạnh',
    d: 'Sáu nhà phân tích chấm điểm, trưởng phân tích đưa ra một kết luận kèm lý do.',
    page: 'desk',
  },
  {
    id: 'entry',
    n: '03',
    k: 'Điểm mua',
    t: 'Mua ở chỗ rủi ro thấp nhất',
    d: 'Chờ giá vượt pivot với khối lượng xác nhận, rồi mua trong một vùng giá cụ thể. Bạn không phải đuổi theo giá.',
    page: 'stock',
  },
  {
    id: 'plan',
    n: '04',
    k: 'Kỷ luật',
    t: 'Biết trước khi nào mình sai',
    d: 'Trước khi mua, bạn đã có mức dừng lỗ, hai mục tiêu, tỷ lệ R:R và tỷ trọng gợi ý theo chế độ thị trường.',
    page: 'stock',
  },
]

/** @deprecated The retired 30-second film still reads the chain under its old name. */
export type ChainStep = StoryStep
/** @deprecated Use `STORY`. */
export const CHAIN = STORY

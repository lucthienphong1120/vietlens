---
name: Horsemoon
description: Terminal phân tích chứng khoán Việt Nam theo phương pháp, trình bày như một tờ báo có biên tập, dựng trên shadcn/ui.
colors:
  background: "#ffffff"
  sidebar: "#fafafa"
  panel: "#ffffff"
  panel-2: "#f5f5f5"
  accent: "#f5f5f5"
  foreground: "#0a0a0a"
  muted-foreground: "#737373"
  subtle: "#737373"
  line: "#e5e5e5"
  input: "#e5e5e5"
  lime: "#447108"
  lime-soft: "#557318"
  lime-fill: "#171717"
  lime-fill-hover: "#262626"
  ink: "#fafafa"
  coral: "#c23d1d"
  gold: "#8f6200"
  mint: "#0f7556"
  sky: "#3b50bf"
  series-1: "#5f8a12"
  series-2: "#2a78d6"
  series-3: "#b07a00"
  series-4: "#d55181"
typography:
  display:
    fontFamily: "JetBrains Mono Variable, ui-monospace, monospace"
    fontSize: "56px"
    fontWeight: 500
    lineHeight: 0.98
    letterSpacing: "-0.04em"
  title:
    fontFamily: "JetBrains Mono Variable, ui-monospace, monospace"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.04em"
  body:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  body-dense:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  data:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  label:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "0.12em"
  control:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 500
    letterSpacing: "0.02em"
rounded:
  none: "0px"
spacing:
  gap: "12px"
  panel: "16px"
  panel-md: "20px"
  page-x: "16px"
  page-x-md: "24px"
  page-x-xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.lime-fill}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    height: "36px"
    padding: "0 12px"
  button-primary-hover:
    backgroundColor: "{colors.lime-fill-hover}"
  button-secondary:
    textColor: "{colors.foreground}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    height: "36px"
    padding: "0 12px"
  button-ghost:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    height: "36px"
    padding: "0 12px"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.none}"
    padding: "{spacing.panel-md}"
  input:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-dense}"
    rounded: "{rounded.none}"
    height: "36px"
    padding: "0 12px"
  pill:
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "5px 8px"
  segmented-active:
    backgroundColor: "{colors.lime-fill}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    height: "32px"
---

# Design System: Horsemoon

## Overview

**Creative North Star: "Terminal biên tập"**

Horsemoon có mật độ thông tin của một terminal tài chính nhưng được dàn trang như một tờ báo có biên tập. Mỗi trang mở bằng một tiêu đề lớn nói thẳng việc cần làm, sau đó là các khối dữ liệu xếp trên lưới 12 cột, ngăn nhau bằng đường kẻ 1px. Toàn bộ chữ là mono: Geist Mono cho chữ đọc, số và nhãn, JetBrains Mono cho tiêu đề. Số liệu luôn căn theo cột.

Hệ thống dựng trên shadcn/ui (style `base-luma`, Base UI, preset `b3DqK6jsIK`): bề mặt, chữ và viền lấy thang xám trung tính của preset; nút chính là đen trên trắng. Theme chuẩn là theme sáng nền trắng; theme tối (nền gần đen) là biến thể đầy đủ, dùng chung tên token. Màu chỉ xuất hiện khi mang nghĩa: lime cho tăng và điểm nhấn, coral, gold, mint, sky cho trạng thái. Mọi góc đều vuông. Trang không trang trí; thứ duy nhất được phép nổi lên là một khối "panel-glow" cho nội dung quan trọng nhất của trang.

Tài liệu này mô tả ứng dụng (dashboard). Landing page dùng chung token màu và hai font này, nhưng là bề mặt thuyết phục nên được phép biểu cảm hơn: chữ hiển thị lớn hơn và chặt hơn, cảnh 3D, chuyển động theo cuộn. Các quy tắc về mật độ và thang chữ bên dưới không áp cho landing.

**Key Characteristics:**

- Nền trắng, đường kẻ 1px, góc vuông tuyệt đối.
- Bề mặt xám trung tính; lime là màu nhấn duy nhất; coral, gold, mint, sky chỉ mang nghĩa trạng thái.
- Số luôn mono, tabular, căn phải trong bảng.
- Hai font mono: JetBrains Mono cho tiêu đề, Geist Mono cho mọi thứ còn lại.
- Một khối panel-glow duy nhất cho mỗi trang.

## Colors

Bảng màu là thang xám trung tính của preset shadcn, với lime làm giọng nhấn duy nhất và bốn màu trạng thái đã chỉnh để đạt tương phản AA trên nền trắng.

### Primary

- **Lime mực** (`lime`): màu nhấn cho chữ, nét biểu đồ, liên kết, vòng focus, mục đang chọn, và nghĩa "tăng / tích cực".
- **Nền nút chính** (`lime-fill`, hover `lime-fill-hover`; trùng với `--primary` của shadcn): nền đặc cho nút chính, mục đang chọn của segmented, huy hiệu. Gần đen ở theme sáng, xám sáng ở theme tối. Chữ đặt trên nó luôn là `ink` (`--primary-foreground`). Tên token còn chữ "lime" vì lý do lịch sử.
- **Lime dịu** (`lime-soft`): nhãn in hoa (eyebrow).

### Secondary

- **Coral** (`coral`): giảm, tiêu cực, lỗi, dừng lỗ.
- **Gold** (`gold`): chờ, tham chiếu, dữ liệu trễ.
- **Mint** (`mint`): chờ điểm mua, R:R.
- **Sky** (`sky`): trung tính, MA50.

### Tertiary

- **Series 1–4** (`series-1` … `series-4`): bốn màu định danh cho biểu đồ so sánh nhiều mã. Cố ý không trùng lime hay coral để định danh không bị đọc thành tăng/giảm.

### Neutral

- **Giấy** (`background`, `panel`): nền trang và nền khối, cùng là trắng.
- **Giấy xám** (`sidebar`): sidebar và topbar.
- **Ô phụ** (`panel-2`): ô con bên trong khối, track của thanh điểm.
- **Mục chọn** (`accent`): hover và mục đang chọn trong danh sách.
- **Mực** (`foreground`): chữ chính.
- **Mực nhạt** (`muted-foreground`): chữ phụ, mô tả.
- **Mực mờ** (`subtle`): nhãn trục, đầu bảng, metadata.
- **Đường kẻ** (`line`) và **viền ô nhập** (`input`): cùng một xám nhạt, trùng `--border` và `--input` của shadcn.
- **Ink** (`ink`): chữ trên nền nút chính.

### Theme tối

Cùng tên token, giá trị khác: nền `#0a0a0a`, sidebar và panel `#171717`, panel-2 và accent `#262626`, chữ `#fafafa`, chữ phụ và mờ `#a1a1a1`, đường kẻ `#ffffff1a`, nền nút chính `#e5e5e5`. Các màu nhấn sáng lên: lime `#d4f45a`, lime-soft `#a9c454`, coral `#ff7355`, gold `#f6c76d`, mint `#8fe8bd`, sky `#b9c9ff`. Nguồn chuẩn: `src/styles/hm.css` (sáng) và `:root` trong `src/theme.css` cùng `hm.css` (tối). Biến shadcn (`--primary`, `--secondary`, `--muted`, `--border`, `--ring`…) được khai báo cùng chỗ; `styles.css` chỉ chứa phần ánh xạ sang Tailwind.

### Named Rules

**The One Accent Rule.** Lime là màu nhấn duy nhất. Coral, gold, mint, sky không bao giờ dùng để trang trí; chúng chỉ xuất hiện khi mang đúng nghĩa trạng thái của mình.

**The Sign Rule.** Tăng và giảm luôn có dấu `+` hoặc `−` đi kèm màu. Màu không bao giờ mang nghĩa một mình.

**The Token Rule.** Component đọc màu qua biến CSS, không ghi hex. Canvas và biểu đồ đọc qua `usePalette()`.

## Typography

**Display Font:** JetBrains Mono Variable (với ui-monospace, monospace)
**Body Font:** Geist Mono Variable (với ui-monospace, monospace)
**Label/Mono Font:** Geist Mono Variable

**Character:** Mono toàn bộ, đúng chất terminal. JetBrains Mono đậm nét cho tiêu đề, Geist Mono gọn và đều cho chữ đọc và số. Cả hai đều có bộ chữ tiếng Việt; font được nạp qua `@fontsource-variable` và preload bản latin + vietnamese.

### Hierarchy

- **Display** (500, 34px → 44px → 56px theo bề rộng, line-height 0.98, tracking -0.04em): tiêu đề trang, tối đa khoảng 18 ký tự mỗi dòng, tự cân dòng.
- **Title** (500, 18px → 20px, tracking -0.04em): tiêu đề khối.
- **Body** (400, 14px, line-height 1.5): chữ đọc mặc định; mô tả trang 14–15px, tối đa 64ch.
- **Body dense** (400, 13px): ô bảng, chữ trong khối.
- **Data** (mono, tabular-nums, tracking -0.01em): mọi con số, ở bất kỳ cỡ nào.
- **Label** (mono 500, 11px, in hoa, tracking 0.12em; đầu bảng 0.08em): eyebrow, đầu bảng, metadata, pill.
- **Control** (mono 500, 12px, tracking 0.02em; nhỏ 11px): nút và điều khiển.

### Named Rules

**The Micro Floor Rule.** 11px (`text-micro`) là cỡ nhỏ nhất. Không có chữ chức năng nào nhỏ hơn.

**The Whole Step Rule.** Thang chữ trong app là 11 / 12 / 13 / 14px rồi nhảy lên cỡ tiêu đề. Không dùng cỡ lẻ nửa pixel.

**The Tracking Floor Rule.** Tracking âm không chặt hơn -0.04em, để dấu tiếng Việt không dính nhau. Nhãn in hoa chỉ có hai mức: 0.12em và 0.08em.

**The Plain Label Rule.** Nhãn chỉ ghi tên, không đánh số thứ tự kiểu "01 /". Một nhãn chỉ lặp lại tiêu đề ngay bên dưới thì bỏ.

## Layout

Khung ứng dụng gồm sidebar cố định 232px bên trái (ẩn dưới 768px, thay bằng thanh tab đáy) và topbar dính trên cùng. Nội dung nằm trong một cột tối đa 1520px, lề ngang 16px → 24px → 32px.

Nội dung trang xếp trên lưới 12 cột với khoảng cách 12px giữa các khối. Khối có padding 16px, lên 20px từ 768px. Trang mở bằng tiêu đề trang, cách khối đầu tiên 24–32px. Mật độ cao là chủ ý: nhiều khối nhỏ ngăn bằng đường kẻ, không phải ít khối lớn nhiều khoảng trắng.

Bảng rộng cuộn ngang trong khung riêng của nó; trang không bao giờ cuộn ngang.

## Elevation & Depth

Hệ thống gần như phẳng. Ở theme tối, chiều sâu đến từ ba bậc nền (background → panel → panel-2). Ở theme sáng, nền và khối cùng là trắng, nên khối tách khỏi nền bằng đường kẻ 1px cộng một bóng đổ rất nhẹ.

### Shadow Vocabulary

- **Khối trên giấy** (`box-shadow: 0 1px 2px rgba(10,10,10,.04), 0 12px 28px -20px rgba(10,10,10,.14)`): mọi khối ở theme sáng. Theme tối không dùng.
- **Panel-glow** (`box-shadow: 0 0 0 1px rgba(lime,.03), 0 18px 48px -28px rgba(lime,.3)` cùng nền gradient 135° và viền lime 28%): khối quan trọng nhất của trang.

### Named Rules

**The One Glow Rule.** Mỗi trang có tối đa một khối panel-glow.

**The Offset Rule.** Bóng đổ luôn có độ lệch và độ nhòe. Không dùng quầng sáng toả đều quanh khối.

## Shapes

Mọi góc đều vuông: bán kính 0 được ép trên toàn bộ ứng dụng. Ngoại lệ duy nhất là chấm trạng thái hình tròn. Hình khối được tạo bằng đường kẻ 1px màu `line`; viền đứt chỉ dùng cho ô trống.

## Components

### Buttons

Dứt khoát, phẳng, chữ mono. `Button` trong `components/ui.tsx` bọc nút shadcn (`components/ui/button.tsx`). Class `.btn` cũ trong `hm.css` vẫn còn cho markup chưa chuyển và được giữ cùng kích thước với nút shadcn.

- **Shape:** góc vuông, cao 36px (nhỏ 32px), padding ngang 12px, chữ 14px đậm 500.
- **Primary:** nền nút chính (gần đen ở theme sáng), chữ ink.
- **Secondary:** viền 1px `border`, nền `background`; hover nền `muted`.
- **Ghost:** không viền; hover nền `muted`.
- **Hover / Focus:** chuyển màu 0.15s. Focus là viền ngoài 2px lime, lệch 3px. Disabled mờ 45%.

### Chips

- **Pill:** chữ mono 11px, góc vuông, viền 1px ở 42% màu trạng thái, nền 8% màu trạng thái, chữ đúng màu trạng thái. Bản đặc dùng nền màu và chữ `on-fill`.
- **Dùng cho:** kết luận (Mua sớm … Đứng ngoài), pha ngành (có ô vuông màu phía trước), giai đoạn.

### Cards / Containers

- **Corner Style:** vuông.
- **Background:** `panel`; ô con dùng `panel-2`.
- **Shadow Strategy:** xem Elevation & Depth.
- **Border:** 1px `line`.
- **Internal Padding:** 16px, 20px từ 768px.
- **Header:** nhãn mono in hoa (tuỳ chọn), tiêu đề khối, và vùng bên phải cho độ tươi dữ liệu hoặc hành động.

### Inputs / Fields

- **Style:** cao 36px, nền xám nhạt (`input` 50%), không viền lúc nghỉ, chữ 14px, góc vuông.
- **Focus:** viền `ring` cùng vòng 3px `ring` 30%.
- **Placeholder:** màu `muted-foreground`.

### Navigation

- **Sidebar:** nền `sidebar`, nhóm mục có nhãn in hoa; mục đang chọn có nền xám `sidebar-accent` và vạch lime bên trái.
- **Topbar:** nền `sidebar` trong 88% có làm mờ nền phía sau; chứa đường dẫn, ô tìm kiếm, độ tươi dữ liệu.
- **Mobile:** thanh tab đáy năm mục.

### Segmented

Nhóm lựa chọn liền nhau trong một khung viền; mục đang chọn có nền nút chính, chữ ink; mục bị khoá theo gói hiện biểu tượng khoá và mờ 60%.

### Bảng

Đầu bảng mono 11px in hoa màu `subtle`; ô 13px, padding 11px 12px, ngăn bằng đường kẻ dưới; cột số căn phải; hàng hover phủ lime 3.5%.

### Trạng thái dữ liệu

Mỗi khối tự xử lý trạng thái của mình: khung xương khi đang tải, "Chưa tải được dữ liệu · Thử lại" khi lỗi, hình nét kèm hành động khi trống, lớp mờ kèm nút "Nâng cấp" khi bị khoá theo gói. Độ tươi dữ liệu ("Trễ 15 phút") hiện ở góc phải đầu khối.

## Do's and Don'ts

### Do:

- **Do** đọc mọi màu qua biến CSS; cả hai theme phải đúng mà không cần sửa component.
- **Do** đặt mọi con số ở font mono với `tabular-nums`, căn phải trong bảng.
- **Do** kèm dấu `+` / `−` cho mọi giá trị tăng giảm.
- **Do** giữ góc vuông và đường kẻ 1px cho mọi khối mới.
- **Do** dùng tên mục theo sidebar cho nhãn trang (Sóng ngành, Bàn phân tích, Radar mua sớm…).
- **Do** để mỗi khối tự báo lỗi, trống, khoá của riêng nó.

### Don't:

- **Don't** bo góc bất cứ thứ gì ngoài chấm trạng thái.
- **Don't** dùng cỡ chữ dưới 11px hoặc cỡ lẻ nửa pixel trong app.
- **Don't** dùng coral, gold, mint, sky để trang trí.
- **Don't** đặt hơn một khối panel-glow trên một trang.
- **Don't** đánh số thứ tự cho nhãn, hoặc để nhãn tiếng Anh trong giao diện tiếng Việt.
- **Don't** dùng quầng sáng toả đều hay chữ gradient.
- **Don't** áp quy tắc mật độ và thang chữ của app lên landing page.

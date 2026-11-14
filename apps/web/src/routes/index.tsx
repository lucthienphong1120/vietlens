import { createFileRoute } from '@tanstack/react-router'
import { LandingPage, LandingStatic } from '../features/landing/LandingPage'
import { loadLanding } from '../features/landing/data'

export const Route = createFileRoute('/')({
  loader: () => loadLanding(),
  head: () => ({
    meta: [
      { title: 'Horsemoon · Đọc thị trường trước khi nó chạy' },
      {
        name: 'description',
        content:
          'Phân tích cổ phiếu Việt Nam theo chuỗi sóng ngành, cổ phiếu dẫn dắt, điểm mua và kỷ luật. Sáu nhà phân tích chấm điểm, trưởng phân tích đưa ra một kết luận kèm lý do. Bắt đầu miễn phí.',
      },
      { property: 'og:title', content: 'Horsemoon · Đọc thị trường trước khi nó chạy' },
      { property: 'og:type', content: 'website' },
    ],
  }),
  component: Landing,
})

function Landing() {
  const data = Route.useLoaderData()
  return data ? <LandingPage data={data} /> : <LandingStatic />
}

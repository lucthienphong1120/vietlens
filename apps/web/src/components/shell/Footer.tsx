import { Skeleton, SkeletonBlock } from '../ui'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'

/** Dashboard footer: disclaimer on every dashboard screen (09 §5) + data clock. */
export function Footer() {
  const { clock } = useHm()
  const t = useT()
  return (
    <footer className="f-mono bd-t mt-10 flex flex-col justify-between gap-2 pb-2 pt-4 text-micro c-subtle sm:flex-row sm:items-center">
      <span>
        {t(
          'Không phải khuyến nghị đầu tư. Horsemoon là công cụ phân tích: không đặt lệnh, không giữ tiền của bạn.',
        )}
      </span>
      <span className="num shrink-0">
        {t('Dữ liệu cập nhật lúc')} {clock}
      </span>
    </footer>
  )
}

/** Full-page loading skeleton (workspace not ready yet). */
export function PageSkeleton() {
  const t = useT()
  return (
    <div aria-busy="true" role="status" aria-label={t('Đang tải không gian đầu tư')}>
      <Skeleton h={10} w={160} />
      <Skeleton h={44} w="min(560px,90%)" className="mt-4" />
      <Skeleton h={12} w="min(640px,95%)" className="mt-4" />
      <div className="mt-8 grid grid-cols-12 gap-3">
        {[3, 3, 3, 3, 5, 7, 7, 5].map((c, i) => (
          <div
            key={i}
            className={[
              'hm-panel col-span-12 p-5 sm:col-span-6',
              c === 3 ? 'lg:col-span-3' : c === 5 ? 'lg:col-span-5' : 'lg:col-span-7',
            ].join(' ')}
          >
            <SkeletonBlock lines={i < 4 ? 3 : 5} />
          </div>
        ))}
      </div>
    </div>
  )
}

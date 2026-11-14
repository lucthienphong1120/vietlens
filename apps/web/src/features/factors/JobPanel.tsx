/**
 * Custom backtest for Max: a form for the four parameters (empty = Gateway default), the
 * latest job's status and report, and a refresh button (no polling). Everyone below Max,
 * guests included, gets the Locked block. Data: submitBacktest / getLatestJob.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Button,
  EmptyState,
  ErrorMessage,
  ErrorState,
  Field,
  Input,
  Locked,
  Panel,
  Pill,
} from '../../components/ui'
import { message } from '../../lib/AppProvider'
import { useT } from '../../lib/i18n'
import {
  parseJobDraft,
  type JobDraft,
  type JobField,
  type JobV,
} from '../../lib/market/factor-view'
import { getLatestJob, submitBacktest } from '../../lib/market/factors'
import { isLocked, type LockedBlock, type View } from '../../lib/market/types'

type Latest = JobV | null | LockedBlock
const STATUS_COLOR: Record<JobV['status'], string> = {
  queued: 'var(--gold)',
  running: 'var(--s2)',
  ok: 'var(--lime)',
  failed: 'var(--coral)',
}
const EMPTY: JobDraft = { start: '', max_factors: '', suitability_sessions: '', max_adv: '' }
const when = (iso: string | null) => (iso ? iso.slice(0, 16).replace('T', ' ') : '—')

export function JobPanel({ job }: { job: View<Latest> }) {
  const t = useT()
  const [latest, setLatest] = useState<Latest>(job.data)
  const [down, setDown] = useState(job.meta.freshness === 'down')
  const seq = useRef(0)
  const [d, setD] = useState<JobDraft>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // a retry or invalidate gives new loader data; an outage keeps the last known job
  useEffect(() => {
    seq.current++
    setBusy(false)
    setDown(job.meta.freshness === 'down')
    if (job.meta.freshness !== 'down') setLatest(job.data)
  }, [job])

  if (isLocked(latest))
    return (
      <Panel
        className="col-span-12"
        eyebrow={t('Backtest tùy chỉnh')}
        title={t('Chạy backtest riêng')}
      >
        <Locked
          plan="max"
          benefit={t(
            'Gói Max chạy backtest nhân tố với tham số của riêng bạn và xem kết quả tại đây.',
          )}
          rows={1}
          minH={140}
        />
      </Panel>
    )

  const fieldLabel = (f: JobField) =>
    ({
      start: t('Bắt đầu: tham số không hợp lệ.'),
      max_factors: t('Số nhân tố tối đa: tham số không hợp lệ.'),
      suitability_sessions: t('Số phiên đánh giá: tham số không hợp lệ.'),
      max_adv: t('Tỷ lệ ADV tối đa: tham số không hợp lệ.'),
    })[f]
  const run = async (e: FormEvent) => {
    e.preventDefault()
    const parsed = parseJobDraft(d)
    if (!parsed.ok) return setErr(fieldLabel(parsed.field))
    const id = ++seq.current
    setBusy(true)
    setErr('')
    try {
      const j = await submitBacktest({ data: parsed.params })
      if (id !== seq.current) return
      setLatest(j)
      setDown(false)
    } catch (x) {
      if (id === seq.current) setErr(message(x))
    } finally {
      if (id === seq.current) setBusy(false)
    }
  }
  const refresh = async () => {
    const id = ++seq.current
    setBusy(true)
    setErr('')
    try {
      const r = await getLatestJob()
      if (id !== seq.current) return
      const isDown = r.meta.freshness === 'down'
      setDown(isDown)
      if (!isDown) setLatest(r.data)
    } catch (x) {
      if (id === seq.current) setErr(message(x))
    } finally {
      if (id === seq.current) setBusy(false)
    }
  }
  const set = (k: keyof JobDraft) => (e: { target: { value: string } }) =>
    setD((x) => ({ ...x, [k]: e.target.value }))

  return (
    <Panel
      className="col-span-12"
      eyebrow={t('Backtest tùy chỉnh')}
      title={t('Chạy backtest riêng')}
      right={
        <Button secondary small disabled={busy} onClick={() => void refresh()}>
          {t('Làm mới')}
        </Button>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={(e) => void run(e)} className="space-y-3">
          <p className="text-[13px] c-muted">
            {t(
              'Để trống ô nào thì dùng mặc định của hệ thống. Lưới tham số khác luôn dùng mặc định.',
            )}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Bắt đầu')} hint={t('Từ 2017-01-01')}>
              <Input placeholder="2017-01-01" value={d.start} onChange={set('start')} />
            </Field>
            <Field label={t('Số nhân tố tối đa')} hint={t('1 đến 30')}>
              <Input inputMode="numeric" value={d.max_factors} onChange={set('max_factors')} />
            </Field>
            <Field label={t('Số phiên đánh giá')} hint={t('20 đến 500')}>
              <Input
                inputMode="numeric"
                value={d.suitability_sessions}
                onChange={set('suitability_sessions')}
              />
            </Field>
            <Field label={t('Tỷ lệ ADV tối đa (%)')} hint={t('Trên 0 đến 20')}>
              <Input inputMode="decimal" value={d.max_adv} onChange={set('max_adv')} />
            </Field>
          </div>
          <ErrorMessage message={err} />
          <Button type="submit" disabled={busy}>
            {busy ? t('Đang gửi…') : t('Chạy backtest')}
          </Button>
        </form>
        <div className="min-w-0" aria-live="polite">
          {down && <ErrorState text={t('Chưa tải được backtest gần nhất')} lines={1} />}
          {latest ? (
            <div className="space-y-2 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="f-mono">#{latest.id}</span>
                <Pill color={STATUS_COLOR[latest.status]}>
                  {
                    {
                      queued: t('Đang chờ'),
                      running: t('Đang chạy'),
                      ok: t('Hoàn tất'),
                      failed: t('Thất bại'),
                    }[latest.status]
                  }
                </Pill>
              </div>
              <dl className="f-mono grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-micro c-muted">
                <dt>{t('Tạo lúc')}</dt>
                <dd className="num">{when(latest.createdAt)}</dd>
                <dt>{t('Bắt đầu lúc')}</dt>
                <dd className="num">{when(latest.startedAt)}</dd>
                <dt>{t('Xong lúc')}</dt>
                <dd className="num">{when(latest.finishedAt)}</dd>
                <dt>{t('Tham số')}</dt>
                <dd className="break-all">{JSON.stringify(latest.params)}</dd>
              </dl>
              {latest.error && <ErrorMessage message={latest.error} />}
              {latest.report && (
                <pre className="f-mono max-h-[320px] overflow-auto border border-border p-3 text-micro">
                  {latest.report}
                </pre>
              )}
            </div>
          ) : down ? null : (
            <EmptyState
              title={t('Chưa có backtest nào')}
              desc={t('Gửi tham số bên cạnh để chạy backtest đầu tiên.')}
              kind="bars"
            />
          )}
        </div>
      </div>
    </Panel>
  )
}

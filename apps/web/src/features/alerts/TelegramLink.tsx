/**
 * Cài đặt → Thông báo: link the account to the VietLens Telegram bot. The server issues a
 * one-time code inside a t.me deep link; cmd/alerter verifies it when the user presses Start
 * in Telegram, so this panel polls until the channel shows up as verified.
 */
import { useEffect, useRef, useState } from 'react'
import { Button, Pill } from '../../components/ui'
import { TelegramLogo } from '../../components/logos/telegram'
import { message, useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import { getNotifySettings, linkTelegram, unlinkTelegram } from './api'

type State = { bot: string | null; verified: boolean; pending: boolean } | null

const POLL_MS = 3000
const POLL_FOR_MS = 5 * 60 * 1000

export function TelegramLink({ allowed }: { allowed: boolean }) {
  const app = useApp()
  const t = useI18n().t
  const { upgrade } = useHm()
  const [state, setState] = useState<State>(null)
  const [waiting, setWaiting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const until = useRef(0)

  async function refresh() {
    const n = await getNotifySettings()
    if (!n) return setState(null)
    const tg = n.linked.find((l) => l.channel === 'Telegram')
    setState({ bot: n.telegramBot, verified: !!tg?.verified, pending: !!tg && !tg.verified })
    return !!tg?.verified
  }

  useEffect(() => {
    if (!app.profile) return setState(null)
    refresh().catch((e) => setError(message(e)))
  }, [app.profile])

  useEffect(() => {
    if (!waiting) return
    const id = setInterval(() => {
      if (Date.now() > until.current) return setWaiting(false)
      refresh()
        .then((ok) => {
          if (ok) {
            setWaiting(false)
            app.notify(t('Đã kết nối Telegram.'))
          }
        })
        .catch(() => {})
    }, POLL_MS)
    return () => clearInterval(id)
  }, [waiting])

  async function connect() {
    setBusy(true)
    setError('')
    // Open the tab synchronously so popup blockers allow it, then point it at the deep link.
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    try {
      const { url } = await linkTelegram()
      if (tab) tab.location.href = url
      else window.location.href = url
      until.current = Date.now() + POLL_FOR_MS
      setWaiting(true)
    } catch (e) {
      tab?.close()
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  async function disconnect() {
    setBusy(true)
    setError('')
    try {
      await unlinkTelegram()
      setWaiting(false)
      await refresh()
      app.notify(t('Đã ngắt kết nối Telegram.'))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  if (!app.profile || !state) return null

  let status: React.ReactNode
  let action: React.ReactNode = null
  if (!state.bot) {
    status = t('Máy chủ chưa cấu hình bot Telegram (TELEGRAM_BOT_USERNAME).')
  } else if (!allowed) {
    status = t('Cần gói Pro để nhận cảnh báo qua Telegram.')
    action = (
      <Button small secondary onClick={() => upgrade('pro')}>
        {t('Nâng cấp Pro')}
      </Button>
    )
  } else if (state.verified) {
    status = (
      <>
        <Pill size="sm" color="var(--lime)">
          {t('ĐÃ KẾT NỐI')}
        </Pill>{' '}
        @{state.bot}
      </>
    )
    action = (
      <span className="flex gap-2">
        <Button small ghost disabled={busy} onClick={() => void connect()}>
          {t('Kết nối chat khác')}
        </Button>
        <Button small ghost disabled={busy} onClick={() => void disconnect()}>
          {t('Ngắt kết nối')}
        </Button>
      </span>
    )
  } else {
    status = waiting
      ? t('Đang chờ bạn bấm Start trong Telegram…')
      : state.pending
        ? t('Mã kết nối chưa được dùng. Bấm lại để lấy mã mới (hiệu lực 30 phút).')
        : t('Nhận cảnh báo qua bot @{bot}.').replace('{bot}', state.bot)
    action = (
      <Button small disabled={busy} onClick={() => void connect()}>
        {t('Kết nối Telegram')}
      </Button>
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 md:px-5">
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        <TelegramLogo title="" className="text-[18px]" />
        <span className="font-medium">Telegram</span>
        <span className="c-muted">{status}</span>
        {error && <span className="text-destructive">{error}</span>}
      </div>
      {action}
    </div>
  )
}

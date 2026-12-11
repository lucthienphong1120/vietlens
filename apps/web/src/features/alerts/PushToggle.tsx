import { useEffect, useState } from 'react'
import { BellRing } from 'lucide-react'
import { Button, Pill } from '../../components/ui'
import { message, useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import {
  deletePushSubscription,
  getPushConfig,
  getPushTestStatus,
  savePushSubscription,
  sendTestPush,
} from './push-api'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function keyBytes(base64: string) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replaceAll('-', '+')
    .replaceAll('_', '/')
  const raw = atob(padded)
  return Uint8Array.from([...raw].map((c) => B64.indexOf(c)))
}

export function PushToggle({ allowed }: { allowed: boolean }) {
  const app = useApp()
  const { t } = useI18n()
  const { upgrade } = useHm()
  const [publicKey, setPublicKey] = useState('')
  const [supported, setSupported] = useState(true)
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    if (!app.profile) return
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setSupported(false)
      return
    }
    void getPushConfig()
      .then((c) => setPublicKey(c.publicKey))
      .catch((e) => setError(message(e)))
    void navigator.serviceWorker
      .register('/sw.js')
      .then((r) => r.pushManager.getSubscription())
      .then((s) => setSubscribed(!!s))
      .catch((e) => setError(message(e)))
  }, [app.profile])

  async function enable() {
    setBusy(true)
    setError('')
    try {
      if (!publicKey) throw new Error(t('Máy chủ chưa cấu hình VAPID_PUBLIC_KEY.'))
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') throw new Error(t('Trình duyệt chưa cho phép thông báo.'))
      const reg = await navigator.serviceWorker.register('/sw.js')
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      })
      const json = sub.toJSON()
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth)
        throw new Error(t('Không đọc được subscription.'))
      await savePushSubscription({
        data: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
      })
      setSubscribed(true)
      app.notify(t('Đã bật thông báo đẩy.'))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  async function disable() {
    setBusy(true)
    setError('')
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js')
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await deletePushSubscription({ data: { endpoint: sub.endpoint } })
        await sub.unsubscribe()
      }
      setSubscribed(false)
      app.notify(t('Đã tắt thông báo đẩy.'))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    setBusy(true)
    setError('')
    try {
      await sendTestPush()
      setTesting(true)
      await new Promise((r) => setTimeout(r, 4000))
      const s = await getPushTestStatus()
      if (s.status === 'sent') app.notify(t('Đã gửi thông báo thử.'))
      else if (s.status === 'failed') throw new Error(s.error || t('Gửi thông báo thử thất bại.'))
      else app.notify(t('Đã xếp hàng; worker sẽ gửi khi tới lượt.'))
    } catch (e) {
      setError(message(e))
    } finally {
      setTesting(false)
      setBusy(false)
    }
  }

  if (!app.profile || !supported) return null

  let status = subscribed
    ? t('Đã bật trên trình duyệt này.')
    : t('Nhận cảnh báo trên trình duyệt này.')
  let action = (
    <Button small disabled={busy || !publicKey} onClick={() => void enable()}>
      {t('Bật thông báo đẩy')}
    </Button>
  )
  if (subscribed)
    action = (
      <span className="flex gap-2">
        <Button small ghost disabled={busy || testing} onClick={() => void test()}>
          {testing ? t('Đang gửi…') : t('Gửi thử')}
        </Button>
        <Button small ghost disabled={busy} onClick={() => void disable()}>
          {t('Tắt')}
        </Button>
      </span>
    )
  if (!allowed) {
    status = t('Cần gói Pro để nhận thông báo đẩy.')
    action = (
      <Button small secondary onClick={() => upgrade('pro')}>
        {t('Nâng cấp Pro')}
      </Button>
    )
  }
  if (!publicKey) status = t('Máy chủ chưa cấu hình VAPID_PUBLIC_KEY.')

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 md:px-5">
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        <BellRing size={16} aria-hidden />
        <span className="font-medium">Push</span>
        <span className="c-muted">{status}</span>
        {subscribed && (
          <Pill size="sm" color="var(--lime)">
            {t('ĐÃ BẬT')}
          </Pill>
        )}
        {error && <span className="text-destructive">{error}</span>}
      </div>
      {action}
    </div>
  )
}

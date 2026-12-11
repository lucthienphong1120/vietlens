/**
 * Cài đặt: profile, password, sign-out and theme (existing) plus the prototype's
 * notification matrix, session management, data export and account
 * deletion (§7.8.9). Two-factor auth and billing are not built yet and say so.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { Download, Lock, ShieldCheck, Trash2 } from 'lucide-react'
import { useApp, message } from '../../lib/AppProvider'
import { authCall, authClient } from '../../lib/auth-client'
import {
  PageTitle,
  Panel,
  Field,
  Input,
  Select,
  Button,
  Dialog,
  ErrorMessage,
  Pill,
  Segmented,
  Switch,
} from '../../components/ui'
import { TIERS } from '../../lib/domain'
import { FLAGS, useHm } from '../../lib/hm-state'
import type { ThemePref } from '../../lib/theme'
import { useI18n, type Lang } from '../../lib/i18n'
import { CHANNELS, NOTIFY_EVENTS, type Channel, type NotifyEvent } from '../../lib/workspace'
import { exportAppData, getNotifySettings, saveNotifySettings } from '../alerts/api'
import { CH_TIER, type NotifySettings } from '../alerts/meta'
import { TelegramLink } from '../alerts/TelegramLink'
import { PushToggle } from '../alerts/PushToggle'

const EVENT_LABEL: Record<NotifyEvent, string> = {
  brief: 'Bản tin sáng 08:15',
  alert: 'Cảnh báo bạn đã đặt',
  agent: 'Kết quả agent',
  phase: 'Ngành chuyển pha',
  regime: 'Chế độ thị trường thay đổi',
  journal: 'Luận điểm chạm điều kiện sai',
}
const DEFAULT_QUIET = { from: '22:00', to: '07:00' }

function downloadJson(name: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function SettingsPage() {
  const app = useApp()
  const hm = useHm()
  const i18n = useI18n()
  const t = i18n.t
  const [settings, setSettings] = useState(app.data.settings),
    [error, setError] = useState(''),
    [passwordBusy, setPasswordBusy] = useState(false),
    // null: guest or not loaded yet
    [notify, setNotify] = useState<NotifySettings | null>(null),
    [eventsDirty, setEventsDirty] = useState(false),
    [sessions, setSessions] = useState<number | null>(null),
    // null: the account list failed to load, so neither password UI is safe to show
    [hasPassword, setHasPassword] = useState<boolean | null>(true),
    [sessionBusy, setSessionBusy] = useState(false),
    [deleteOpen, setDeleteOpen] = useState(false),
    [deletePassword, setDeletePassword] = useState(''),
    [deleteError, setDeleteError] = useState(''),
    [deleteBusy, setDeleteBusy] = useState(false)
  useEffect(() => {
    setSettings(app.data.settings)
  }, [app.data.settings])
  useEffect(() => {
    if (!app.profile) return setNotify(null)
    getNotifySettings()
      .then((n) => n && setNotify({ quietFrom: n.quietFrom, quietTo: n.quietTo, routes: n.routes }))
      .catch((e) => setError(message(e)))
  }, [app.profile])
  useEffect(() => {
    if (!app.profile) return
    authCall(authClient.listSessions())
      .then((list) => setSessions(list.length))
      .catch((e) => {
        console.error('listSessions failed', e)
        setSessions(null)
        setError(message(e))
      })
    authCall(authClient.listAccounts())
      .then((list) => setHasPassword(list.some((a) => a.providerId === 'credential')))
      .catch((e) => {
        console.error('listAccounts failed', e)
        setHasPassword(null)
        setError(message(e))
      })
  }, [app.profile])
  const tier = hm.tier
  const allowed = TIERS[tier].channels
  const routes = notify?.routes ?? {}
  const edit = (patch: Partial<NotifySettings>) => {
    setNotify((n) => n && { ...n, ...patch })
    setEventsDirty(true)
  }
  const toggleEvent = (e: NotifyEvent, c: Channel) => {
    const cur = routes[e] ?? []
    edit({ routes: { ...routes, [e]: cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c] } })
  }
  const quietOn = !!notify?.quietFrom && !!notify?.quietTo
  async function saveEvents() {
    if (!notify) return
    try {
      await saveNotifySettings({ data: notify })
      setEventsDirty(false)
      setError('')
      app.notify(t('Đã lưu cài đặt thông báo.'))
    } catch (e) {
      setError(message(e))
    }
  }
  async function signOutOthers() {
    setSessionBusy(true)
    try {
      const n = Math.max((sessions ?? 1) - 1, 0)
      await authCall(authClient.revokeOtherSessions())
      setSessions(1)
      setError('')
      app.notify(
        n
          ? t('Đã đăng xuất {n} phiên khác.').replace('{n}', String(n))
          : t('Không có phiên nào khác.'),
      )
    } catch (e) {
      setError(message(e))
    } finally {
      setSessionBusy(false)
    }
  }
  async function exportData() {
    try {
      const server = app.profile ? await exportAppData() : null
      downloadJson(`horsemoon-du-lieu-${new Date().toISOString().slice(0, 10)}.json`, {
        exportedAt: new Date().toISOString(),
        account: app.profile,
        workspace: app.data,
        ...server,
      })
      app.notify(t('Đã tạo tệp xuất dữ liệu.'))
    } catch (e) {
      setError(message(e))
    }
  }
  async function confirmDelete(e: FormEvent) {
    e.preventDefault()
    setDeleteBusy(true)
    try {
      await authCall(authClient.deleteUser(hasPassword ? { password: deletePassword } : {}))
      window.location.assign('/')
    } catch (err) {
      setDeleteError(message(err))
      setDeleteBusy(false)
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      await app.save((w) => ({ ...w, settings }))
      setError('')
      app.notify(t('Đã lưu hồ sơ.'))
    } catch (e) {
      setError(message(e))
    }
  }
  async function password(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget,
      values = new FormData(form)
    if (values.get('next') !== values.get('confirm')) {
      setError(t('Mật khẩu xác nhận không khớp.'))
      return
    }
    setPasswordBusy(true)
    try {
      await authCall(
        authClient.changePassword({
          currentPassword: String(values.get('current')),
          newPassword: String(values.get('next')),
          revokeOtherSessions: true,
        }),
      )
      form.reset()
      setError('')
      app.notify(t('Đã đổi mật khẩu và đăng xuất các phiên khác.'))
    } catch (e) {
      setError(message(e))
    } finally {
      setPasswordBusy(false)
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="Tài khoản"
        title={t('Cài đặt tài khoản.')}
        description={t('Hồ sơ đầu tư giúp bạn lập kế hoạch sát với số vốn và phong cách của mình.')}
      />
      <ErrorMessage message={error} />
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <Panel title={t('Thông tin của bạn')} eyebrow={t('Hồ sơ')}>
          <form onSubmit={submit} className="space-y-5">
            <Field label={t('Tên hiển thị')}>
              <Input
                required
                maxLength={80}
                placeholder={t('Tên bạn muốn hiển thị')}
                value={settings.name}
                onChange={(e) => setSettings({ ...settings, name: e.target.value })}
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                disabled
                value={app.profile?.email || ''}
                placeholder={t('Chế độ demo')}
              />
            </Field>
            <Field label={t('Phong cách đầu tư')}>
              <Select
                value={settings.style}
                onChange={(e) =>
                  setSettings({ ...settings, style: e.target.value as typeof settings.style })
                }
              >
                <option value="short">{t('Lướt sóng ngắn hạn')}</option>
                <option value="medium">{t('Đầu tư trung hạn')}</option>
                <option value="long">{t('Tích sản dài hạn')}</option>
              </Select>
            </Field>
            <Field label={t('Vốn đầu tư dự kiến (đồng)')}>
              <Input
                type="number"
                required
                min="0"
                max="1000000000000000"
                placeholder={t('Ví dụ: 100000000')}
                value={settings.capital}
                onChange={(e) => setSettings({ ...settings, capital: Number(e.target.value) })}
              />
            </Field>
            <Button type="submit" disabled={app.busy}>
              {t('Lưu hồ sơ')}
            </Button>
          </form>
        </Panel>
        <Panel title={t('Mật khẩu')} eyebrow={t('Bảo mật')}>
          {app.profile && hasPassword === null ? null : app.profile && hasPassword === false ? (
            <p className="text-sm text-muted-foreground">
              {t('Tài khoản này đăng nhập bằng Google nên không có mật khẩu.')}
            </p>
          ) : app.profile ? (
            hasPassword && (
              <form onSubmit={password} className="space-y-4">
                <Field label={t('Mật khẩu hiện tại')}>
                  <Input
                    type="password"
                    name="current"
                    placeholder={t('Nhập mật khẩu hiện tại')}
                    required
                    autoComplete="current-password"
                    maxLength={72}
                  />
                </Field>
                <Field label={t('Mật khẩu mới')}>
                  <Input
                    type="password"
                    name="next"
                    placeholder={t('Tối thiểu 8 ký tự')}
                    required
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                  />
                </Field>
                <Field label={t('Xác nhận mật khẩu mới')}>
                  <Input
                    type="password"
                    name="confirm"
                    placeholder={t('Nhập lại mật khẩu mới')}
                    required
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                  />
                </Field>
                <Button type="submit" disabled={passwordBusy}>
                  {passwordBusy ? t('Đang cập nhật…') : t('Đổi mật khẩu')}
                </Button>
              </form>
            )
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('Tài khoản demo không có mật khẩu.')}{' '}
              <Link to="/sign-up" className="text-lime">
                {t('Tạo tài khoản riêng')}
              </Link>{' '}
              {t('để lưu dữ liệu theo tài khoản.')}
            </p>
          )}
        </Panel>
        <Panel title={t('Phiên đăng nhập')} eyebrow={t('Tài khoản')}>
          {app.profile ? (
            <>
              <p className="mb-5 text-sm text-muted-foreground">
                {t('Đăng xuất khỏi trình duyệt này. Dữ liệu đã lưu được giữ trong tài khoản.')}
              </p>
              <Button secondary onClick={() => app.logout().catch((e) => setError(message(e)))}>
                {t('Đăng xuất')}
              </Button>
            </>
          ) : (
            <Link to="/sign-in" className="text-lime">
              {t('Đăng nhập tài khoản →')}
            </Link>
          )}
        </Panel>
        <Panel
          title={t('Gửi gì, qua kênh nào')}
          eyebrow={t('Thông báo')}
          className="xl:col-span-2"
          noPad
        >
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Sự kiện')}</th>
                  {CHANNELS.map((c) => (
                    <th key={c} className="!text-center">
                      {c}
                      {!allowed.includes(c) && (
                        <Lock size={9} className="ml-1 inline" aria-label={t('Bị khoá')} />
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {NOTIFY_EVENTS.map((ev) => (
                  <tr key={ev}>
                    <td className="text-[13px]">{t(EVENT_LABEL[ev])}</td>
                    {CHANNELS.map((c) => {
                      const ok = allowed.includes(c)
                      return (
                        <td key={c} className="!text-center">
                          <input
                            type="checkbox"
                            disabled={!ok || !notify}
                            checked={ok && (routes[ev] ?? []).includes(c)}
                            onChange={() => toggleEvent(ev, c)}
                            aria-label={`${t(EVENT_LABEL[ev])} ${t('qua')} ${c}`}
                            title={ok ? undefined : `${t('Cần gói')} ${TIERS[CH_TIER[c]].name}`}
                          />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {notify ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 md:px-5">
              <Switch
                on={quietOn}
                onChange={(on) =>
                  edit(
                    on
                      ? { quietFrom: DEFAULT_QUIET.from, quietTo: DEFAULT_QUIET.to }
                      : { quietFrom: null, quietTo: null },
                  )
                }
                label={t('Giờ yên lặng')}
              />
              <span className="text-[13px]">{t('Giờ yên lặng')}</span>
              {quietOn && (
                <>
                  <Input
                    type="time"
                    className="!w-28"
                    aria-label={t('Giờ bắt đầu')}
                    value={notify.quietFrom ?? ''}
                    onChange={(e) => edit({ quietFrom: e.target.value })}
                  />
                  <span className="c-subtle">–</span>
                  <Input
                    type="time"
                    className="!w-28"
                    aria-label={t('Giờ kết thúc')}
                    value={notify.quietTo ?? ''}
                    onChange={(e) => edit({ quietTo: e.target.value })}
                  />
                </>
              )}
            </div>
          ) : (
            <p className="border-t border-line px-4 py-3 text-[12px] c-muted md:px-5">
              {t('Đăng nhập để lưu cài đặt thông báo.')}{' '}
              <Link to="/sign-in" className="c-lime">
                {t('Đăng nhập')}
              </Link>
            </p>
          )}
          <TelegramLink allowed={allowed.includes('Telegram')} />
          <PushToggle allowed={allowed.includes('Push')} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 md:px-5">
            <p className="text-[12px] c-muted">
              {tier !== 'max' && t('Kênh có khoá cần gói cao hơn.')}{' '}
              {t("Zalo/Webhook: chưa gửi trong MVP (ghi nhận 'bỏ qua').")}
            </p>
            <Button
              small
              disabled={app.busy || !eventsDirty || !notify}
              onClick={() => void saveEvents()}
            >
              {t('Lưu thông báo')}
            </Button>
          </div>
        </Panel>
        <Panel title={t('Bảo mật & dữ liệu')} eyebrow={t('Tài khoản')}>
          <ul className="space-y-4 text-sm">
            <li className="flex items-start justify-between gap-3">
              <div>
                <div>{t('Xác thực hai lớp')}</div>
                <div className="text-xs text-subtle">
                  {t('Mã từ ứng dụng xác thực khi đăng nhập thiết bị mới.')}
                </div>
              </div>
              <Pill size="sm">{t('CHƯA HỖ TRỢ')}</Pill>
            </li>
            <li className="flex items-start justify-between gap-3">
              <div>
                <div>{t('Phiên đăng nhập')}</div>
                <div className="text-xs text-subtle">
                  {app.profile
                    ? sessions == null
                      ? t('Đang kiểm tra…')
                      : t('{n} phiên đang hoạt động, gồm trình duyệt này.').replace(
                          '{n}',
                          String(sessions),
                        )
                    : t('Cần tài khoản để quản lý phiên đăng nhập.')}
                </div>
              </div>
              {app.profile && (
                <Button
                  small
                  secondary
                  disabled={sessionBusy || sessions == null || sessions <= 1}
                  onClick={() => void signOutOthers()}
                >
                  <ShieldCheck size={12} aria-hidden /> {t('Đăng xuất các thiết bị khác')}
                </Button>
              )}
            </li>
            <li className="flex items-start justify-between gap-3">
              <div>
                <div>{t('Xuất dữ liệu')}</div>
                <div className="text-xs text-subtle">
                  {t('Tệp JSON gồm watchlist, giao dịch, nhật ký, cảnh báo, bộ lọc và agent.')}
                </div>
              </div>
              <Button small secondary onClick={() => void exportData()}>
                <Download size={12} aria-hidden /> {t('Xuất dữ liệu')}
              </Button>
            </li>
            <li className="flex items-start justify-between gap-3">
              <div>
                <div>{t('Xoá tài khoản')}</div>
                <div className="text-xs text-subtle">
                  {app.profile
                    ? t('Xoá vĩnh viễn tài khoản và toàn bộ dữ liệu. Không thể hoàn tác.')
                    : t('Chế độ demo lưu trên trình duyệt này; không có tài khoản để xoá.')}
                </div>
              </div>
              {app.profile && (
                <Button
                  small
                  secondary
                  className="c-coral"
                  onClick={() => {
                    setDeletePassword('')
                    setDeleteError('')
                    setDeleteOpen(true)
                  }}
                >
                  <Trash2 size={12} aria-hidden /> {t('Xoá tài khoản')}
                </Button>
              )}
            </li>
          </ul>
        </Panel>
        {FLAGS.lightTheme && (
          <Panel title={t('Giao diện')} eyebrow={t('Hiển thị')}>
            <p className="mb-5 text-sm text-muted-foreground">
              {t('Chọn nền tối, sáng hoặc theo hệ thống. Lựa chọn được nhớ trên trình duyệt này.')}
            </p>
            <Segmented<ThemePref>
              label={t('Giao diện')}
              value={hm.themePref}
              onChange={hm.setTheme}
              options={[
                { v: 'dark', l: t('Tối') },
                { v: 'light', l: t('Sáng') },
                { v: 'system', l: t('Hệ thống') },
              ]}
            />
          </Panel>
        )}
        <Panel title={t('Ngôn ngữ')} eyebrow={t('Hiển thị')}>
          <p className="mb-5 text-sm text-muted-foreground">{t('Chọn ngôn ngữ hiển thị.')}</p>
          <Segmented<Lang>
            label={t('Ngôn ngữ')}
            value={i18n.lang}
            onChange={i18n.setLang}
            options={[
              { v: 'vi', l: 'Tiếng Việt' },
              { v: 'en', l: 'English' },
            ]}
          />
        </Panel>
      </div>
      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        eyebrow={t('Xoá tài khoản')}
        title={t('Xoá vĩnh viễn tài khoản?')}
      >
        <form onSubmit={confirmDelete} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {t('Toàn bộ watchlist, giao dịch, nhật ký, cảnh báo, bộ lọc và agent của')}{' '}
            <span className="c-fg">{app.profile?.email}</span>{' '}
            {t('sẽ bị xoá và không thể khôi phục. Bạn có thể xuất dữ liệu trước khi xoá.')}
          </p>
          {hasPassword && (
            <Field label={t('Nhập mật khẩu để xác nhận')}>
              <Input
                type="password"
                required
                maxLength={72}
                autoComplete="current-password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
              />
            </Field>
          )}
          <ErrorMessage message={deleteError} />
          <div className="flex justify-end gap-2">
            <Button ghost onClick={() => setDeleteOpen(false)}>
              {t('Huỷ')}
            </Button>
            <Button
              type="submit"
              secondary
              className="c-coral"
              disabled={deleteBusy || hasPassword === null || (hasPassword && !deletePassword)}
            >
              {deleteBusy ? t('Đang xoá…') : t('Xoá vĩnh viễn')}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  )
}

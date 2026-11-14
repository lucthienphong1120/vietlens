/** Quản trị: list, search, ban, unban, delete and inspect sessions of users (admins only). */
import { useState, type FormEvent } from 'react'
import { Link, getRouteApi, useRouter } from '@tanstack/react-router'
import { useApp, message } from '../../lib/AppProvider'
import { authCall, authClient } from '../../lib/auth-client'
import { useI18n } from '../../lib/i18n'
import { Button, ErrorMessage, Field, Input, PageTitle, Panel, Pill } from '../../components/ui'

const route = getRouteApi('/dashboard/admin')
type Session = {
  id: string
  createdAt: Date
  ipAddress?: string | null
  userAgent?: string | null
  expiresAt: Date
}

const when = (d: Date | string) => new Date(d).toLocaleString('vi-VN')

export function AdminPage() {
  const app = useApp()
  const router = useRouter()
  const t = useI18n().t
  const data = route.useLoaderData()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const [q, setQ] = useState(search.q ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState('')
  const [sessions, setSessions] = useState<Record<string, Session[]>>({})

  async function act(id: string, done: string, run: () => Promise<unknown>) {
    setBusy(id)
    try {
      await run()
      setError('')
      setConfirm('')
      await router.invalidate()
      app.notify(t(done))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy('')
    }
  }
  const loadSessions = async (userId: string) => {
    setBusy(userId)
    try {
      const res = await authCall(authClient.admin.listUserSessions({ userId }))
      setSessions({ ...sessions, [userId]: res.sessions as Session[] })
      setError('')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy('')
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void navigate({ search: { q: q.trim() || undefined, page: 1 } })
  }
  const pageLink = (page: number) => ({ q: search.q, page })

  return (
    <>
      <PageTitle
        eyebrow="Quản trị"
        title={t('Quản trị người dùng')}
        description={t('Tìm, khoá, mở khoá và xoá tài khoản. Chỉ quản trị viên thấy trang này.')}
      />
      <ErrorMessage message={error} />
      <Panel title={`${data.total} ${t('người dùng')}`} eyebrow={t('Tài khoản')}>
        <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
          <Field label={t('Tìm theo email')}>
            <Input value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
          </Field>
          <Button type="submit">{t('Tìm')}</Button>
        </form>
        {data.users.length === 0 ? (
          <p className="text-sm c-muted">{t('Không có người dùng phù hợp.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="f-mono text-[12px] uppercase tracking-[0.08em] c-subtle">
                <tr>
                  {[
                    'Email',
                    'Tên',
                    'Xác minh',
                    'Vai trò',
                    'Trạng thái',
                    'Ngày tạo',
                    'Thao tác',
                  ].map((h) => (
                    <th key={h} className="px-2 py-2 font-normal">
                      {t(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => {
                  // Server protects listed admins from ban/remove only; unban stays possible.
                  const self = u.email === app.profile?.email
                  const off = self || u.protected || busy === u.id
                  const unbanOff = self || busy === u.id
                  const list = sessions[u.id]
                  return (
                    <tr key={u.id} className="border-t border-line align-top">
                      <td className="px-2 py-2">{u.email}</td>
                      <td className="px-2 py-2">{u.name}</td>
                      <td className="px-2 py-2">{u.emailVerified ? t('Đã') : t('Chưa')}</td>
                      <td className="px-2 py-2">
                        {u.role === 'admin' ? t('Quản trị viên') : t('Người dùng')}
                      </td>
                      <td className="px-2 py-2">
                        <Pill size="sm" color={u.banned ? 'var(--coral)' : 'var(--lime)'}>
                          {u.banned ? t('Đã khoá') : t('Hoạt động')}
                        </Pill>
                      </td>
                      <td className="px-2 py-2">
                        {new Date(u.createdAt).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap gap-2">
                          {u.banned ? (
                            <Button
                              small
                              secondary
                              disabled={unbanOff}
                              onClick={() =>
                                act(u.id, 'Đã mở khoá tài khoản.', () =>
                                  authCall(authClient.admin.unbanUser({ userId: u.id })),
                                )
                              }
                            >
                              {t('Mở khoá')}
                            </Button>
                          ) : (
                            <Button
                              small
                              secondary
                              disabled={off}
                              onClick={() =>
                                act(u.id, 'Đã khoá tài khoản.', () =>
                                  authCall(authClient.admin.banUser({ userId: u.id })),
                                )
                              }
                            >
                              {t('Khoá')}
                            </Button>
                          )}
                          {confirm === u.id ? (
                            <Button
                              small
                              disabled={off}
                              onClick={() =>
                                act(u.id, 'Đã xoá tài khoản.', () =>
                                  authCall(authClient.admin.removeUser({ userId: u.id })),
                                )
                              }
                            >
                              {t('Xác nhận xoá')}
                            </Button>
                          ) : (
                            <Button small ghost disabled={off} onClick={() => setConfirm(u.id)}>
                              {t('Xoá')}
                            </Button>
                          )}
                          <Button
                            small
                            ghost
                            disabled={busy === u.id}
                            onClick={() => loadSessions(u.id)}
                          >
                            {t('Xem phiên')}
                          </Button>
                        </div>
                        {list && (
                          <ul className="mt-2 space-y-1 text-[12px] c-muted">
                            {list.length === 0 && <li>{t('Không có phiên nào.')}</li>}
                            {list.map((s) => (
                              <li key={s.id}>
                                {t('Tạo lúc')} {when(s.createdAt)} · IP {s.ipAddress || '—'} ·{' '}
                                {t('Thiết bị')} {s.userAgent || '—'} · {t('Hết hạn')}{' '}
                                {when(s.expiresAt)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <nav className="mt-4 flex items-center gap-3 text-[13px]" aria-label={t('Phân trang')}>
          {data.page > 1 && (
            <Link to="/dashboard/admin" search={pageLink(data.page - 1)}>
              {t('Trước')}
            </Link>
          )}
          <span className="c-subtle">
            {t('Trang')} {data.page} / {Math.max(data.pages, 1)}
          </span>
          {data.page < data.pages && (
            <Link to="/dashboard/admin" search={pageLink(data.page + 1)}>
              {t('Sau')}
            </Link>
          )}
        </nav>
      </Panel>
    </>
  )
}

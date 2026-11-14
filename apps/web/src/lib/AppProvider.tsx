import type React from 'react'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { demoWorkspace, workspaceSchema, type Workspace } from './workspace'
import { loadWorkspace, saveWorkspace } from './workspace-api'
import { authCall, authClient } from './auth-client'
import { ZodError } from 'zod'
interface AppState {
  data: Workspace
  profile: { name: string; email: string; isAdmin?: boolean } | null
  ready: boolean
  busy: boolean
  error: string
  notice: string
  save: (update: (current: Workspace) => Workspace) => Promise<void>
  notify: (message: string) => void
  logout: () => Promise<void>
  reload: () => Promise<void>
}
// Kept on globalThis so a dev hot-reload of this module reuses the same context object;
// otherwise the provider already mounted (old module) and consumers (new module) disagree
// and the page throws "… is required" until a full reload.
const ctxStore = globalThis as { __hm_ctx_app?: React.Context<AppState | null> }
const Context = (ctxStore.__hm_ctx_app ??= createContext<AppState | null>(null))
const storageKey = 'horsemoon:workspace:v2'
export function AppProvider({
  children,
  initial,
}: {
  children: ReactNode
  initial: Awaited<ReturnType<typeof loadWorkspace>>
}) {
  const [data, setData] = useState<Workspace>(() => initial?.data || demoWorkspace()),
    [profile, setProfile] = useState<AppState['profile']>(initial?.profile || null),
    [ready, setReady] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const current = useRef(data),
    revision = useRef(initial?.revision || 0),
    saving = useRef(false)
  const apply = (next: Workspace) => {
    current.current = next
    setData(next)
  }
  async function reload() {
    setReady(false)
    setError('')
    try {
      const result = await loadWorkspace()
      setProfile(result?.profile || null)
      revision.current = result?.revision || 0
      if (result) apply(result.data)
      else {
        let next = demoWorkspace()
        const saved = localStorage.getItem(storageKey)
        if (saved) {
          const parsed = workspaceSchema.safeParse(JSON.parse(saved))
          if (!parsed.success)
            throw new Error('Dữ liệu demo không hợp lệ. Bản lưu được giữ nguyên để bạn khôi phục.')
          next = parsed.data
        }
        apply(next)
      }
      setReady(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không tải được dữ liệu.')
    }
  }
  useEffect(() => {
    if (initial) return
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved) apply(workspaceSchema.parse(JSON.parse(saved)))
    } catch {
      setReady(false)
      setError('Không đọc được bản lưu demo. Dữ liệu cũ được giữ nguyên.')
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === storageKey && !profile && !saving.current && e.newValue) {
        try {
          apply(workspaceSchema.parse(JSON.parse(e.newValue)))
        } catch {
          setError('Không đọc được dữ liệu từ phiên khác.')
        }
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [profile])
  async function save(update: (current: Workspace) => Workspace) {
    if (!ready || saving.current) throw new Error('Vui lòng chờ dữ liệu được lưu.')
    const next = workspaceSchema.parse(update(current.current))
    saving.current = true
    setBusy(true)
    try {
      if (profile) {
        revision.current = await saveWorkspace({ data: { data: next, revision: revision.current } })
        setProfile({ ...profile, name: next.settings.name })
      } else localStorage.setItem(storageKey, JSON.stringify(next))
      apply(next)
      setError('')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  async function logout() {
    await authCall(authClient.signOut())
    window.location.assign('/')
  }
  return (
    <Context.Provider
      value={{ data, profile, ready, busy, error, notice, save, notify: setNotice, logout, reload }}
    >
      {children}
      {notice && (
        <div
          role="status"
          className="fixed bottom-[96px] right-4 left-4 z-[100] max-w-sm border border-lime/40 bg-panel p-4 text-sm text-foreground sm:left-auto md:bottom-5 md:right-5"
        >
          {notice}
        </div>
      )}
    </Context.Provider>
  )
}
export function useApp() {
  const value = useContext(Context)
  if (!value) throw new Error('AppProvider is required')
  return value
}
export function message(error: unknown) {
  if (error instanceof ZodError) return error.issues.map((issue) => issue.message).join(' ')
  return error instanceof Error ? error.message : 'Không thể lưu thay đổi. Vui lòng thử lại.'
}

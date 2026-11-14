import { isAdmin } from './admins'
import { sessionUser } from './session.server'
import { currentTier, mintGatewayToken } from './tier.server'

export type InfraUnit = {
  name: string
  active: string
  sub: string
  result: string
  since?: string
  restarts: number
  memoryBytes: number
  nextRun?: string
  lastLog: string
  cmd: string
  oneOff: boolean
}
export type InfraStep = { name: string; done: number; total: number; rows: number; at: string }
export type InfraStatus = {
  available: boolean
  at: string
  units: InfraUnit[] | null
  backfill: {
    active: boolean
    result: string
    since?: string
    steps: InfraStep[] | null
    recent: string[] | null
  }
  host: {
    load1: number
    load5: number
    cpus: number
    memTotalBytes: number
    memUsedBytes: number
    diskTotalBytes: number
    diskUsedBytes: number
    uptimeSecs: number
  }
  tables: { name: string; rows: number }[] | null
  jobs: InfraJob[] | null
  plan: { steps: InfraPlanStep[] | null; pct: number }
  errors: InfraErrorGroup[] | null
}
export type InfraJob = {
  job: string
  source: string
  status: 'running' | 'ok' | 'partial' | 'failed' | string
  startedAt: string
  finishedAt?: string
  rows: number
  error: string
  everOk: boolean
  lastOkAt?: string
  failed24h: number
  live: boolean
  unit?: string
  progress?: InfraStep
}
export type InfraPlanStep = {
  job: string
  state: 'done' | 'running' | 'failed' | 'interrupted' | 'pending' | string
  pct: number
  note: string
}
export type InfraErrorGroup = {
  unit: string
  key: string
  level: 'warning' | 'error' | string
  count: number
  last: string
  example: string
}

export type InfraResult =
  { ok: true; status: InfraStatus; gateway: string } | { ok: false; error: string; gateway: string }

/** Admins only: null for anyone else. The Gateway also refuses non-Max tokens. */
export async function infraStatus(): Promise<InfraResult | null> {
  const me = await sessionUser()
  if (!me || !isAdmin(me)) return null
  const base = process.env.HM_GATEWAY_URL ?? ''
  const gateway = base.replace(/^https?:\/\//, '')
  try {
    const ctx = await currentTier()
    const res = await fetch(`${base}/internal/v1/admin/infra`, {
      headers: {
        'X-HM-Token': mintGatewayToken(ctx, Date.now(), 60),
        ...(ctx.userJwt && { 'X-HM-User-Token': ctx.userJwt }),
      },
      signal: AbortSignal.timeout(5000), // journal + systemctl reads take longer than a market read
    })
    if (!res.ok) return { ok: false, error: `Gateway trả về ${res.status}`, gateway }
    return { ok: true, status: (await res.json()) as InfraStatus, gateway }
  } catch (e) {
    console.error('infra status', e)
    return { ok: false, error: 'Không kết nối được Gateway', gateway }
  }
}

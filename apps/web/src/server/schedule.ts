/**
 * Agent schedules (app.agents.schedule): 'weekdays@HH:MM' | 'daily@HH:MM' | 'on:news' | 'on:financials'.
 * Times are Asia/Ho_Chi_Minh (UTC+7, no DST).
 */
const VN_OFFSET_MS = 7 * 3600_000
export const SCHEDULE_RE = /^(?:(weekdays|daily)@([01]\d|2[0-3]):([0-5]\d)|on:(news|financials))$/

/** Next run strictly after `from`, or null for event-driven schedules. Throws on a bad string. */
export function nextRun(schedule: string, from: Date): Date | null {
  const m = SCHEDULE_RE.exec(schedule)
  if (!m) throw new Error(`Lịch chạy không hợp lệ: ${schedule}`)
  if (m[4]) return null
  const weekdays = m[1] === 'weekdays'
  const local = new Date(from.getTime() + VN_OFFSET_MS)
  for (let i = 0; i < 8; i++) {
    const day = new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i, +m[2], +m[3]),
    )
    const wd = day.getUTCDay()
    const at = new Date(day.getTime() - VN_OFFSET_MS)
    if (at.getTime() > from.getTime() && (!weekdays || (wd !== 0 && wd !== 6))) return at
  }
  return null
}

/** Maps the free-text "when" of workspace agents saved before app.agents existed. */
export function legacySchedule(when: string): string {
  const n = when
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
  const time = /(\d{1,2}):(\d{2})/.exec(n)
  const hhmm = time ? `${time[1].padStart(2, '0')}:${time[2]}` : '08:15'
  if (/bctc|bao cao|financial/.test(n)) return 'on:financials'
  if (/\btin\b|news/.test(n)) return 'on:news'
  if (/t2|thu 2|weekday|mon/.test(n)) return `weekdays@${hhmm}`
  return `daily@${time ? hhmm : '15:30'}`
}

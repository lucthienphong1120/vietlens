/** Number/text formatting shared by the design system (ported from prototype §2). */
export const MINUS = '−'

export const fmtP = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2))
export const fmtPct = (v: number, d = 2) =>
  (v > 0 ? '+' : v < 0 ? MINUS : '±') + Math.abs(v).toFixed(d) + '%'
export const fmtInt = (v: number) =>
  (v < 0 ? MINUS : '') +
  Math.round(Math.abs(v))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
export const fmtSigned = (v: number, unit = '') =>
  (v > 0 ? '+' : v < 0 ? MINUS : '±') + fmtInt(Math.abs(v)) + unit
export const fmtVND = (v: number) => fmtInt(v) + ' ₫'
export const fmtIdx = (v: number) =>
  v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtVol = (v: number) => (v >= 1e6 ? (v / 1e6).toFixed(1) + ' tr' : fmtInt(v))

export const toneColor = (v: number) =>
  v > 0 ? 'var(--lime)' : v < 0 ? 'var(--coral)' : 'var(--gold)'
export const scoreColor = (v: number) =>
  v >= 70 ? 'var(--lime)' : v >= 45 ? 'var(--gold)' : 'var(--coral)'

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const cx = (...a: (string | false | null | undefined | 0)[]) => a.filter(Boolean).join(' ')
/** Translucent version of a colour (works with CSS variables). */
export const mix = (c: string, p: number) => `color-mix(in srgb, ${c} ${p}%, transparent)`
export const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)

export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()

/** Deterministic PRNG (mulberry32) — fixtures and synthetic series only. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** dd/mm for a Date in Vietnam time. */
export function ddmm(date: Date) {
  const vn = new Date(date.getTime() + (date.getTimezoneOffset() + 420) * 60000)
  return `${String(vn.getDate()).padStart(2, '0')}/${String(vn.getMonth() + 1).padStart(2, '0')}`
}

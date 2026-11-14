import { useEffect, useState } from 'react'
import type { ThemeToken } from './domain'

export type ThemeName = 'dark' | 'light'
export type ThemePref = ThemeName | 'system'
export type Palette = Record<ThemeToken, string>

const TOKENS: ThemeToken[] = [
  'background',
  'sidebar',
  'panel',
  'panel-2',
  'accent',
  'foreground',
  'muted-foreground',
  'subtle',
  'line',
  'lime',
  'lime-soft',
  'coral',
  'gold',
  'mint',
  'sky',
]

/** Dark palette used during SSR and as the initial client value. Mirrors :root in theme.css. */
export const DARK_PALETTE: Palette = {
  background: '#0a0a0a',
  sidebar: '#171717',
  panel: '#171717',
  'panel-2': '#262626',
  accent: '#262626',
  foreground: '#fafafa',
  'muted-foreground': '#a1a1a1',
  subtle: '#a1a1a1',
  line: '#ffffff1a',
  lime: '#d4f45a',
  'lime-soft': '#a9c454',
  coral: '#ff7355',
  gold: '#f6c76d',
  mint: '#8fe8bd',
  sky: '#b9c9ff',
}

/** Fixed brand colours (logo, coral CTA): identical in both themes. */
export const BRAND = { lime: '#d4f45a', ink: '#07110d', coral: '#ff7355', paper: '#eff5e9' }

export function readPalette(el: Element = document.documentElement): Palette {
  const cs = getComputedStyle(el)
  const out = { ...DARK_PALETTE }
  for (const t of TOKENS) {
    const v = cs.getPropertyValue(`--${t}`).trim()
    if (v) out[t] = v
  }
  return out
}

/**
 * Concrete colours for canvas / WebGL code that cannot use CSS variables.
 * Re-reads whenever `data-theme` on <html> changes.
 */
export function usePalette(): Palette {
  const [palette, setPalette] = useState<Palette>(DARK_PALETTE)
  useEffect(() => {
    const root = document.documentElement
    const update = () => setPalette(readPalette(root))
    update()
    const mo = new MutationObserver(update)
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  return palette
}

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

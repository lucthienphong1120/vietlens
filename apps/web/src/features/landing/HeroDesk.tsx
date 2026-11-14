/**
 * Hero visual loader. SSR and first paint render a same-size shell (no layout shift, no
 * three.js on the critical path). After hydration and an idle slot, the 3D desk chunk is
 * imported. Without WebGL the 2D HeroCard is shown instead.
 */
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { DESK_HEIGHT, DeskFrame, HeroCard } from './HeroCard'
import type { LandingData } from './data'

const TraderDesk3D = lazy(() => import('./desk3d/TraderDesk3D'))

/** Chunk load / scene errors fall back to the 2D card instead of breaking the page. */
class DeskBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function hasWebGL() {
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2') || c.getContext('webgl')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  } catch {
    return false
  }
}

function DeskShell({ data }: { data: LandingData }) {
  return (
    <DeskFrame asOf={data.asOf} label="BÀN LÀM VIỆC">
      <div className={`${DESK_HEIGHT} relative`} aria-hidden>
        <div className="sk absolute inset-0 opacity-60" />
      </div>
    </DeskFrame>
  )
}

export function HeroDesk({ data }: { data: LandingData }) {
  const [mode, setMode] = useState<'shell' | '3d' | 'card'>('shell')
  useEffect(() => {
    if (!hasWebGL()) {
      setMode('card')
      return
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => setMode('3d'), { timeout: 1500 })
      return () => w.cancelIdleCallback?.(id)
    }
    const id = window.setTimeout(() => setMode('3d'), 300)
    return () => window.clearTimeout(id)
  }, [])
  if (mode === 'card') return <HeroCard data={data} />
  if (mode === 'shell') return <DeskShell data={data} />
  return (
    <DeskBoundary fallback={<HeroCard data={data} />}>
      <Suspense fallback={<DeskShell data={data} />}>
        <TraderDesk3D data={data} />
      </Suspense>
    </DeskBoundary>
  )
}

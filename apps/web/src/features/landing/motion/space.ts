/** Tiny 3D helpers for the landing's canvases: +x right, +y down, +z toward the viewer. */

export type V3 = readonly [number, number, number]

/** Turn around the vertical axis. A negative angle swings +x toward the viewer. */
export function rotY(p: V3, a: number): V3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
}

/** Turn around the horizontal axis. A positive angle swings +y toward the viewer. */
export function rotX(p: V3, a: number): V3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]
}

/**
 * Perspective for a camera on the +z axis at distance `cam` (same unit as the point), looking at
 * the origin. `s` is the size factor: 1 on the z = 0 plane, larger when nearer.
 */
export function project(p: V3, cam = 3.4): { x: number; y: number; s: number } {
  const s = cam / Math.max(cam - p[2], 1e-3)
  return { x: p[0] * s, y: p[1] * s, s }
}

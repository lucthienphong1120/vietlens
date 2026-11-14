/**
 * Hero 3D: the Horsemoon analyst (vinyl-toy horse in a cream suit) at a desk with three
 * monitors and a MacBook (prototype §8.3b buildDeskScene, plain three.js).
 *
 * - Screens are CanvasTextures painted by ./painters with the live theme palette.
 * - Studio/prop colours are fixed scene materials (not theme tokens); brand accents use BRAND.
 * - reduced motion: no animation loop. One static frame is rendered on demand
 *   (resize, fonts ready, theme change, beat change).
 * - WebGL context loss stops the loop and reports through `onLost` (caller shows the 2D card).
 * - `dispose()` releases every geometry / material / texture, the renderer and listeners.
 */
import * as THREE from 'three'
import { BRAND } from '../../../lib/theme'
import { paintChart, paintDesk, paintMac, paintRRG, type PaintEnv, type Painter } from './painters'

export const BEAT_LEN = 2.8
export const BEAT_COUNT = 4

interface Screen {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  tex: THREE.CanvasTexture
  mat: THREE.MeshBasicMaterial
  painter: Painter
  f: number
  last: number
  light: THREE.PointLight
  world: THREE.Vector3
}

export interface DeskSceneApi {
  setBeat: (i: number) => void
  /** Repaint screens + render once (theme change, reduced-motion frames). */
  invalidate: () => void
  dispose: () => void
}

type Vec3 = [number, number, number]

export function buildDeskScene(
  container: HTMLElement,
  opts: {
    getEnv: () => PaintEnv
    onBeat: (i: number) => void
    onLost: () => void
    reduced: boolean
  },
): DeskSceneApi {
  const { getEnv, onBeat, onLost, reduced } = opts
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const canvasEl = renderer.domElement
  canvasEl.style.display = 'block'
  canvasEl.style.width = '100%'
  canvasEl.style.height = '100%'
  canvasEl.setAttribute('aria-hidden', 'true')
  container.appendChild(canvasEl)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#eef1ea')
  scene.fog = new THREE.Fog('#eef1ea', 6, 14)
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 40)
  const camBase = new THREE.Vector3(1.3, 1.78, 2.95)
  const camTarget = new THREE.Vector3(0.06, 0.98, -0.1)

  const disposables: { dispose: () => void }[] = []
  const track = <T extends { dispose: () => void }>(o: T): T => {
    disposables.push(o)
    return o
  }
  const std = (c: string, r = 0.85, m = 0.05) =>
    track(new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }))
  const basic = (c: string) => track(new THREE.MeshBasicMaterial({ color: c }))
  const box = (w: number, h: number, d: number, mat: THREE.Material) =>
    new THREE.Mesh(track(new THREE.BoxGeometry(w, h, d)), mat)
  const UP = new THREE.Vector3(0, 1, 0)
  const limb = (a: Vec3, b: Vec3, r: number, mat: THREE.Material) => {
    const A = new THREE.Vector3(...a)
    const B = new THREE.Vector3(...b)
    const d = B.clone().sub(A)
    const m = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(r, Math.max(0.001, d.length()), 6, 12)),
      mat,
    )
    m.position.copy(A).add(B).multiplyScalar(0.5)
    m.quaternion.setFromUnitVectors(UP, d.normalize())
    return m
  }
  const sph = (r: number, mat: THREE.Material, segs = 32) =>
    new THREE.Mesh(track(new THREE.SphereGeometry(r, segs, Math.round(segs * 0.75))), mat)

  /* ---- room: bright daylight studio ---- */
  const floor = new THREE.Mesh(track(new THREE.PlaneGeometry(16, 16)), std('#d9c7a6', 0.75, 0))
  floor.rotation.x = -Math.PI / 2
  floor.userData.receiveOnly = true
  scene.add(floor)
  const plankMat = basic('#cbb894')
  for (let i = -16; i <= 16; i++) {
    const plank = box(0.004, 0.001, 16, plankMat)
    plank.position.set(i * 0.24, 0.0015, 0)
    plank.userData.noShadow = true
    scene.add(plank)
  }
  const rug = new THREE.Mesh(track(new THREE.PlaneGeometry(2.6, 2.0)), std('#c9d4c2', 1, 0))
  rug.rotation.x = -Math.PI / 2
  rug.position.set(0, 0.004, 0.75)
  rug.userData.receiveOnly = true
  scene.add(rug)
  const wall = new THREE.Mesh(track(new THREE.PlaneGeometry(16, 6)), std('#f1f3ec', 0.95, 0))
  wall.position.set(0, 3, -1.6)
  wall.userData.receiveOnly = true
  scene.add(wall)
  const sideWall = new THREE.Mesh(track(new THREE.PlaneGeometry(10, 6)), std('#e9ede4', 0.95, 0))
  sideWall.rotation.y = -Math.PI / 2
  sideWall.position.set(2.6, 3, 2)
  sideWall.userData.receiveOnly = true
  scene.add(sideWall)
  // window with light + slim blinds
  const sky = box(1.7, 1.45, 0.01, basic('#f7fbf4'))
  sky.position.set(-1.35, 1.95, -1.59)
  sky.userData.noShadow = true
  scene.add(sky)
  const frameMat = std('#ffffff', 0.4, 0)
  for (const [x, y, w, hh] of [
    [-1.35, 2.69, 1.78, 0.04],
    [-1.35, 1.21, 1.78, 0.04],
  ]) {
    const f = box(w, hh, 0.05, frameMat)
    f.position.set(x, y, -1.57)
    scene.add(f)
  }
  for (const x of [-2.22, -1.35, -0.48]) {
    const f = box(0.04, 1.5, 0.05, frameMat)
    f.position.set(x, 1.95, -1.57)
    scene.add(f)
  }
  const slatMat = track(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.6,
      transparent: true,
      opacity: 0.55,
    }),
  )
  for (let i = 0; i < 9; i++) {
    const slat = box(1.7, 0.012, 0.03, slatMat)
    slat.position.set(-1.35, 2.62 - i * 0.075, -1.55)
    slat.userData.noShadow = true
    scene.add(slat)
  }
  // floating shelf with books + small framed print
  const shelf = box(0.9, 0.03, 0.22, std('#c8a97e', 0.55, 0))
  shelf.position.set(1.45, 1.78, -1.48)
  scene.add(shelf)
  const books: [string, number, number][] = [
    ['#a9c454', 0.05, 0.26],
    ['#1d2635', 0.06, 0.3],
    ['#e7e1d3', 0.045, 0.24],
    ['#ff7355', 0.05, 0.28],
    ['#8fe8bd', 0.04, 0.22],
  ]
  books.forEach(([c, w, hh], i) => {
    const b = box(w, hh, 0.17, std(c, 0.8, 0))
    b.position.set(1.12 + i * 0.065, 1.795 + hh / 2, -1.48)
    if (i === 4) b.rotation.z = -0.25
    scene.add(b)
  })
  const vase = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.05, 0.04, 0.14, 18)),
    std('#f7f5ef', 0.4, 0),
  )
  vase.position.set(1.7, 1.865, -1.48)
  scene.add(vase)
  const print = box(0.46, 0.6, 0.02, std('#ffffff', 0.5, 0))
  print.position.set(1.45, 2.45, -1.58)
  scene.add(print)
  const printArt = box(0.38, 0.5, 0.005, basic(BRAND.ink))
  printArt.position.set(1.45, 2.45, -1.567)
  scene.add(printArt)
  const printMoon = new THREE.Mesh(track(new THREE.CircleGeometry(0.08, 32)), basic(BRAND.lime))
  printMoon.position.set(1.5, 2.55, -1.563)
  scene.add(printMoon)

  /* ---- desk: light oak top, black steel frame ---- */
  const desk = box(2.6, 0.045, 0.9, std('#c9a87b', 0.55, 0))
  desk.position.set(0, 0.737, 0.0)
  scene.add(desk)
  const steel = std('#26292a', 0.45, 0.6)
  for (const x of [-1.2, 1.2]) {
    const legF = box(0.05, 0.715, 0.05, steel)
    legF.position.set(x, 0.357, 0.38)
    scene.add(legF)
    const legB = box(0.05, 0.715, 0.05, steel)
    legB.position.set(x, 0.357, -0.38)
    scene.add(legB)
    const foot = box(0.05, 0.03, 0.82, steel)
    foot.position.set(x, 0.015, 0)
    scene.add(foot)
  }
  const deskMatPad = box(0.9, 0.004, 0.36, std('#2b3330', 0.95, 0))
  deskMatPad.position.set(0.05, 0.761, 0.27)
  scene.add(deskMatPad)

  /* ---- monitors ---- */
  const screens: Screen[] = []
  const maxAniso = renderer.capabilities.getMaxAnisotropy()
  const makeScreen = (cw: number, ch: number, painter: Painter) => {
    const canvas = document.createElement('canvas')
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas unavailable')
    const tex = track(new THREE.CanvasTexture(canvas))
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = maxAniso
    const mat = track(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }))
    return { canvas, ctx, tex, mat, painter, f: 0, last: -1 }
  }
  const bezelMat = std('#141718', 0.4, 0.3)
  const standMat = std('#b9bec0', 0.3, 0.85)
  const monitor = (
    w: number,
    h: number,
    pos: Vec3,
    rotY: number,
    scr: ReturnType<typeof makeScreen>,
  ) => {
    const g = new THREE.Group()
    g.add(box(w + 0.03, h + 0.03, 0.03, bezelMat))
    const panel = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), scr.mat)
    panel.position.z = 0.0155
    g.add(panel)
    const neckH = pos[1] - 0.76
    const neck = box(0.05, neckH, 0.03, standMat)
    neck.position.set(0, -neckH / 2, -0.04)
    g.add(neck)
    const base = box(0.26, 0.012, 0.16, standMat)
    base.position.set(0, -neckH + 0.006, -0.02)
    g.add(base)
    g.position.set(...pos)
    g.rotation.y = rotY
    scene.add(g)
    const light = new THREE.PointLight('#cfe9c8', 0.6, 2.4, 2)
    const fwd = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY)).multiplyScalar(0.35)
    light.position.set(pos[0] + fwd.x, pos[1], pos[2] + fwd.z)
    scene.add(light)
    screens.push({ ...scr, light, world: new THREE.Vector3(...pos) })
  }
  monitor(0.78, 0.44, [-0.98, 1.14, -0.06], 0.52, makeScreen(640, 360, paintRRG))
  monitor(1.02, 0.574, [0, 1.2, -0.24], 0, makeScreen(896, 504, paintChart))
  monitor(0.78, 0.44, [0.98, 1.14, -0.06], -0.52, makeScreen(640, 360, paintDesk))

  /* ---- MacBook ---- */
  const mac = new THREE.Group()
  const alu = std('#c9ccd1', 0.3, 0.85)
  mac.add(box(0.34, 0.012, 0.23, alu))
  const kb = box(0.28, 0.002, 0.1, std('#2a2d30', 0.6, 0.2))
  kb.position.set(0, 0.007, 0.02)
  mac.add(kb)
  const hinge = new THREE.Group()
  hinge.position.set(0, 0.006, -0.115)
  hinge.rotation.x = -0.32
  const lid = box(0.34, 0.225, 0.008, alu)
  lid.position.set(0, 0.1125, 0)
  hinge.add(lid)
  const macScr = makeScreen(576, 360, paintMac)
  const macPanel = new THREE.Mesh(track(new THREE.PlaneGeometry(0.31, 0.194)), macScr.mat)
  macPanel.position.set(0, 0.1125, 0.0045)
  hinge.add(macPanel)
  mac.add(hinge)
  mac.position.set(0.66, 0.766, 0.1)
  mac.rotation.y = -0.42
  scene.add(mac)
  const macLight = new THREE.PointLight('#cfe9c8', 0.3, 1.2, 2)
  macLight.position.set(0.55, 0.95, 0.25)
  scene.add(macLight)
  screens.push({ ...macScr, light: macLight, world: new THREE.Vector3(0.62, 0.88, 0.02) })

  /* ---- desk props: keyboard, mouse, mug, notebook, plant, lamp ---- */
  const keyboard = box(0.42, 0.016, 0.13, std('#e9ebe6', 0.5, 0.1))
  keyboard.position.set(-0.06, 0.771, 0.27)
  scene.add(keyboard)
  const keys = box(0.39, 0.004, 0.105, std('#d6d9d3', 0.6, 0))
  keys.position.set(-0.06, 0.781, 0.27)
  scene.add(keys)
  const mouse = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.035, 18, 12)),
    std('#eceee9', 0.4, 0.1),
  )
  mouse.scale.set(0.9, 0.45, 1.5)
  mouse.position.set(0.3, 0.775, 0.3)
  scene.add(mouse)
  const mugMat = std('#ffffff', 0.35, 0)
  const mug = new THREE.Mesh(track(new THREE.CylinderGeometry(0.042, 0.038, 0.1, 24)), mugMat)
  mug.position.set(-0.62, 0.81, 0.22)
  scene.add(mug)
  const mugBand = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.0425, 0.0425, 0.02, 24)),
    std(BRAND.lime, 0.5, 0),
  )
  mugBand.position.set(-0.62, 0.83, 0.22)
  scene.add(mugBand)
  const handle = new THREE.Mesh(track(new THREE.TorusGeometry(0.025, 0.007, 8, 16)), mugMat)
  handle.position.set(-0.665, 0.81, 0.22)
  handle.rotation.y = Math.PI / 2
  scene.add(handle)
  const notebook = box(0.2, 0.014, 0.27, std('#1d2635', 0.8, 0))
  notebook.position.set(-0.86, 0.766, 0.2)
  notebook.rotation.y = 0.25
  scene.add(notebook)
  const pen = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.004, 0.004, 0.14, 8)),
    std('#c9a35a', 0.3, 0.8),
  )
  pen.rotation.set(Math.PI / 2, 0, 0.6)
  pen.position.set(-0.8, 0.776, 0.2)
  scene.add(pen)
  const pot = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.065, 0.05, 0.12, 20)),
    std('#c97b5a', 0.8, 0),
  )
  pot.position.set(-1.12, 0.82, -0.05)
  scene.add(pot)
  const leafMat = std('#5f8f4e', 0.6, 0)
  const leafGeo = track(new THREE.SphereGeometry(0.045, 12, 8))
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    const leaf = new THREE.Mesh(leafGeo, leafMat)
    leaf.scale.set(0.45, 1.6, 0.18)
    const r = 0.04 + (i % 3) * 0.015
    leaf.position.set(-1.12 + Math.cos(a) * r, 0.95 + (i % 3) * 0.03, -0.05 + Math.sin(a) * r)
    leaf.rotation.set(Math.sin(a) * 0.5, -a, -Math.cos(a) * 0.5)
    scene.add(leaf)
  }
  const lampMat = std('#26292a', 0.4, 0.6)
  scene.add(limb([1.12, 0.76, -0.25], [1.0, 1.25, -0.1], 0.012, lampMat))
  const lampBase = new THREE.Mesh(track(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 24)), lampMat)
  lampBase.position.set(1.12, 0.77, -0.25)
  scene.add(lampBase)
  const lampHead = new THREE.Mesh(track(new THREE.ConeGeometry(0.07, 0.1, 24, 1, true)), lampMat)
  lampHead.position.set(0.94, 1.22, -0.04)
  lampHead.rotation.z = 0.9
  scene.add(lampHead)
  const lampLight = new THREE.PointLight('#fff1d6', 0.6, 1.6, 2)
  lampLight.position.set(0.9, 1.12, 0.0)
  scene.add(lampLight)

  /* ---- chair: black mesh task chair ---- */
  const chairMat = std('#2b2f2e', 0.85, 0.05)
  const seat = box(0.5, 0.07, 0.46, chairMat)
  seat.position.set(0, 0.47, 0.8)
  scene.add(seat)
  const back = box(
    0.44,
    0.4,
    0.04,
    track(
      new THREE.MeshStandardMaterial({
        color: '#2b2f2e',
        roughness: 0.9,
        transparent: true,
        opacity: 0.88,
      }),
    ),
  )
  back.position.set(0, 0.74, 1.05)
  back.rotation.x = -0.12
  scene.add(back)
  const chairSpine = box(0.05, 0.3, 0.03, std('#26292a', 0.4, 0.6))
  chairSpine.position.set(0, 0.56, 1.06)
  scene.add(chairSpine)
  const post = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 16)),
    std('#9aa09c', 0.3, 0.9),
  )
  post.position.set(0, 0.26, 0.8)
  scene.add(post)
  const wheelGeo = track(new THREE.SphereGeometry(0.022, 10, 8))
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    scene.add(
      limb([0, 0.07, 0.8], [Math.cos(a) * 0.3, 0.04, 0.8 + Math.sin(a) * 0.3], 0.018, lampMat),
    )
    const wheel = new THREE.Mesh(wheelGeo, lampMat)
    wheel.position.set(Math.cos(a) * 0.3, 0.022, 0.8 + Math.sin(a) * 0.3)
    scene.add(wheel)
  }

  /* ---- character: vinyl-toy horse analyst in a cream suit (seen from behind) ---- */
  const vinyl = (c: string, r = 0.42) =>
    track(
      new THREE.MeshPhysicalMaterial({
        color: c,
        roughness: r,
        metalness: 0,
        clearcoat: 0.45,
        clearcoatRoughness: 0.35,
      }),
    )
  const fabric = (c: string, sheen = '#ffffff') =>
    track(
      new THREE.MeshPhysicalMaterial({
        color: c,
        roughness: 0.82,
        metalness: 0,
        sheen: 0.5,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color(sheen),
      }),
    )
  const coat = vinyl('#232c29', 0.38)
  const muzzleMat = vinyl('#2f3a36', 0.35)
  const maneMat = vinyl(BRAND.lime, 0.5)
  const hoofMat = vinyl('#121615', 0.3)
  const earInnerMat = vinyl('#a9c454', 0.5)
  const suit = fabric('#e6dfcf')
  const suitDark = fabric('#d4ccb9')
  const shirt = std('#ffffff', 0.55, 0)
  shirt.side = THREE.DoubleSide
  const eyeMat = track(
    new THREE.MeshPhysicalMaterial({
      color: '#0a0c0b',
      roughness: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
    }),
  )
  const glint = basic('#ffffff')
  const body = new THREE.Group()
  scene.add(body)
  // legs: cream trousers ending in hooves
  for (const sd of [-1, 1]) {
    scene.add(limb([sd * 0.1, 0.56, 0.8], [sd * 0.12, 0.55, 0.38], 0.068, suit))
    scene.add(limb([sd * 0.12, 0.53, 0.38], [sd * 0.13, 0.13, 0.4], 0.056, suit))
    const hoof = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.072, 0.1, 28)), hoofMat)
    hoof.position.set(sd * 0.13, 0.05, 0.39)
    scene.add(hoof)
  }
  // tail: lime, flowing out between seat and chair back
  const tailPts: Vec3[] = [
    [0, 0.6, 0.98],
    [0.02, 0.56, 1.1],
    [0.06, 0.46, 1.18],
    [0.09, 0.34, 1.2],
    [0.1, 0.24, 1.17],
  ]
  tailPts.forEach((p, i) => {
    const s = sph(0.07 - i * 0.008, maneMat, 24)
    s.scale.set(0.9, 1.25, 0.9)
    s.position.set(...p)
    scene.add(s)
  })
  const torsoPivot = new THREE.Group()
  torsoPivot.position.set(0, 0.56, 0.78)
  body.add(torsoPivot)
  // rounded jacket body (lathe): chubby toy proportions
  const prof = (
    [
      [0.0, 0.0],
      [0.14, 0.0],
      [0.152, 0.05],
      [0.145, 0.16],
      [0.152, 0.27],
      [0.16, 0.36],
      [0.152, 0.43],
      [0.115, 0.48],
      [0.065, 0.5],
      [0.0, 0.505],
    ] as [number, number][]
  ).map(([r, y]) => new THREE.Vector2(r, y))
  const torso = new THREE.Mesh(track(new THREE.LatheGeometry(prof, 48)), suit)
  torso.scale.set(1.24, 1, 0.86)
  torso.rotation.x = -0.08
  torsoPivot.add(torso)
  const seam = box(0.004, 0.38, 0.004, suitDark)
  seam.position.set(0, 0.22, 0.132)
  seam.rotation.x = -0.08
  torsoPivot.add(seam)
  for (const sd of [-1, 1]) {
    const pad = sph(0.07, suit, 32)
    pad.scale.set(1.05, 0.8, 1)
    pad.position.set(sd * 0.17, 0.42, -0.01)
    torsoPivot.add(pad)
  }
  // shirt collar + lapel collar
  const shirtCollar = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.075, 0.085, 0.05, 32, 1, true)),
    shirt,
  )
  shirtCollar.position.set(0, 0.52, -0.03)
  torsoPivot.add(shirtCollar)
  const jacketCollar = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.095, 0.022, 12, 32, Math.PI * 1.2)),
    suitDark,
  )
  jacketCollar.position.set(0, 0.5, -0.03)
  jacketCollar.rotation.set(Math.PI / 2 + 0.2, 0, Math.PI * 0.9 + Math.PI)
  torsoPivot.add(jacketCollar)
  // arms: sleeves, cuffs, hoof-hands (one on keyboard, one on mouse)
  const L = (p: Vec3): Vec3 => [p[0], p[1] - 0.56, p[2] - 0.78]
  const lerp = (a: Vec3, b: Vec3, k: number): Vec3 => [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ]
  const arms: [Vec3, Vec3, Vec3][] = [
    [
      [-0.205, 0.98, 0.77],
      [-0.27, 0.85, 0.53],
      [-0.13, 0.8, 0.31],
    ],
    [
      [0.205, 0.98, 0.77],
      [0.3, 0.85, 0.55],
      [0.3, 0.805, 0.32],
    ],
  ]
  for (const [sh, el, ha] of arms) {
    torsoPivot.add(limb(L(sh), L(el), 0.054, suit))
    const wrist = lerp(ha, el, 0.24)
    const cuff = lerp(ha, el, 0.13)
    torsoPivot.add(limb(L(el), L(wrist), 0.047, suit))
    torsoPivot.add(limb(L(wrist), L(cuff), 0.04, shirt))
    const hand = sph(0.05, coat, 28)
    hand.scale.set(1, 0.72, 1.15)
    hand.position.set(...L(lerp(ha, el, 0.05)))
    torsoPivot.add(hand)
    const hoofTip = sph(0.042, hoofMat, 24)
    hoofTip.scale.set(1.05, 0.6, 0.9)
    hoofTip.position.set(...L([ha[0], ha[1] - 0.006, ha[2] - 0.035]))
    torsoPivot.add(hoofTip)
  }
  // long horse neck + neck mane
  torsoPivot.add(limb([0, 0.48, -0.02], [0, 0.66, -0.08], 0.075, coat))
  for (let i = 0; i < 4; i++) {
    const tuft = sph(0.05, maneMat, 28)
    tuft.scale.set(0.55, 1.35, 0.5)
    tuft.position.set(0.035, 0.5 + i * 0.045, 0.05 - i * 0.03)
    tuft.rotation.set(0.55 - i * 0.1, 0, -0.55)
    torsoPivot.add(tuft)
  }
  // head
  const headPivot = new THREE.Group()
  headPivot.position.set(0, 0.67, -0.08)
  headPivot.scale.setScalar(1.22)
  torsoPivot.add(headPivot)
  const cranium = sph(0.135, coat, 48)
  cranium.scale.set(0.95, 1, 1.08)
  cranium.position.set(0, 0.12, 0.0)
  headPivot.add(cranium)
  for (const sd of [-1, 1]) {
    const c = sph(0.07, coat, 32)
    c.position.set(sd * 0.06, 0.07, -0.06)
    headPivot.add(c)
  }
  const muzzle = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.085, 0.13, 12, 32)), coat)
  muzzle.rotation.x = Math.PI / 2 + 0.28
  muzzle.scale.set(1.0, 1, 0.92)
  muzzle.position.set(0, 0.06, -0.15)
  headPivot.add(muzzle)
  const snout = sph(0.088, muzzleMat, 40)
  snout.scale.set(1.08, 0.88, 1)
  snout.position.set(0, 0.015, -0.245)
  headPivot.add(snout)
  for (const sd of [-1, 1]) {
    const nostril = sph(0.014, hoofMat, 16)
    nostril.scale.set(1, 1.4, 0.6)
    nostril.position.set(sd * 0.036, 0.035, -0.325)
    headPivot.add(nostril)
    // glossy eyes on the sides
    const eye = sph(0.026, eyeMat, 24)
    eye.position.set(sd * 0.11, 0.15, -0.075)
    headPivot.add(eye)
    const gl = sph(0.007, glint, 10)
    gl.position.set(sd * 0.125, 0.16, -0.088)
    headPivot.add(gl)
    // ears with lime-soft inner
    const ear = new THREE.Group()
    ear.position.set(sd * 0.07, 0.235, 0.01)
    ear.rotation.set(-0.12, 0, -sd * 0.28)
    const outer = sph(0.05, coat, 28)
    outer.scale.set(0.62, 1.55, 0.42)
    outer.position.y = 0.06
    ear.add(outer)
    const inner = sph(0.036, earInnerMat, 24)
    inner.scale.set(0.5, 1.35, 0.25)
    inner.position.set(0, 0.06, -0.012)
    ear.add(inner)
    headPivot.add(ear)
  }
  // mane: flame-like lime crest from forelock over the crown down the back of the head
  const crest: [number, number, number, number, number][] = [
    [0, 0.26, -0.07, -0.5, 0.075],
    [0, 0.275, -0.01, -0.15, 0.085],
    [0, 0.265, 0.05, 0.25, 0.085],
    [0, 0.23, 0.1, 0.6, 0.08],
    [0, 0.18, 0.135, 0.95, 0.075],
    [0, 0.12, 0.15, 1.2, 0.068],
    [0, 0.06, 0.15, 1.4, 0.06],
  ]
  crest.forEach(([x, y, z, rx, r], i) => {
    const tuft = sph(r * 0.75, maneMat, 28)
    tuft.scale.set(0.62, 1.5, 0.55)
    tuft.position.set(x + 0.03 + (i % 2) * 0.012, y + 0.005, z)
    tuft.rotation.set(rx, 0, -0.5 - (i % 2) * 0.12)
    headPivot.add(tuft)
  })
  const forelock = sph(0.045, maneMat, 24)
  forelock.scale.set(0.7, 1.3, 0.5)
  forelock.position.set(-0.02, 0.25, -0.1)
  forelock.rotation.set(-0.7, 0, 0.35)
  headPivot.add(forelock)
  // smart watch on the left cuff
  const watch = limb(
    L([-0.17, 0.815, 0.37]),
    L([-0.185, 0.818, 0.39]),
    0.05,
    vinyl(BRAND.lime, 0.4),
  )
  watch.scale.set(1, 0.35, 1)
  torsoPivot.add(watch)

  /* ---- lights: soft daylight from the window + warm bounce ---- */
  scene.add(new THREE.HemisphereLight('#ffffff', '#d9c7a6', 1.15))
  const sun = new THREE.DirectionalLight('#fff3df', 2.4)
  sun.position.set(-2.6, 3.8, -0.6)
  sun.target.position.set(0, 0.8, 0.4)
  scene.add(sun.target)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.left = -2.2
  sun.shadow.camera.right = 2.2
  sun.shadow.camera.top = 2.2
  sun.shadow.camera.bottom = -1.2
  sun.shadow.camera.near = 0.5
  sun.shadow.camera.far = 9
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.02
  sun.shadow.radius = 5
  scene.add(sun)
  const fill = new THREE.DirectionalLight('#eef4ff', 0.7)
  fill.position.set(2.4, 2.6, 3.4)
  scene.add(fill)
  const rim = new THREE.DirectionalLight('#f4ffd0', 0.6)
  rim.position.set(-1.0, 2.2, -2.4)
  scene.add(rim)
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.noShadow) return
    o.receiveShadow = true
    o.castShadow =
      !o.userData.receiveOnly &&
      !Array.isArray(o.material) &&
      !(o.material instanceof THREE.MeshBasicMaterial)
  })

  // head look targets (world)
  const headWorld = new THREE.Vector3(0, 1.38, 0.68)
  const looks = screens.map((s) => {
    const d = s.world.clone().sub(headWorld)
    return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) }
  })

  /* ---- state ---- */
  let lost = false
  let disposed = false
  let raf = 0
  const resize = () => {
    const r = container.getBoundingClientRect()
    const w = Math.max(1, r.width)
    const h = Math.max(1, r.height)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = camera.aspect < 1.05 ? 38 : 34
    camera.updateProjectionMatrix()
    if (reduced) invalidate()
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
  ro?.observe(container)

  let visible = true
  const io =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.05 })
      : null
  io?.observe(container)
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  const onMove = (e: PointerEvent) => {
    const r = container.getBoundingClientRect()
    pointer.tx = ((e.clientX - r.left) / r.width) * 2 - 1
    pointer.ty = ((e.clientY - r.top) / r.height) * 2 - 1
  }
  const onLeave = () => {
    pointer.tx = 0
    pointer.ty = 0
  }
  if (!reduced) {
    container.addEventListener('pointermove', onMove)
    container.addEventListener('pointerleave', onLeave)
  }
  const onContextLost = (e: Event) => {
    e.preventDefault()
    lost = true
    cancelAnimationFrame(raf)
    onLost()
  }
  canvasEl.addEventListener('webglcontextlost', onContextLost)

  let loopT = 0
  let beat = -1
  let yaw = 0
  let pitch = 0
  let last = performance.now()
  let fontsReady = false
  void document.fonts?.ready?.then(() => {
    fontsReady = true
    if (reduced) invalidate()
  })
  const v = new THREE.Vector3()

  const paintAll = (t: number) => {
    const env = getEnv()
    for (const s of screens) {
      s.painter(s.ctx, s.canvas.width, s.canvas.height, t, s.f, env)
      s.tex.needsUpdate = true
    }
  }
  const placeCamera = (t: number) => {
    const sway = reduced ? 0 : Math.sin(t * 0.25) * 0.08
    const par = reduced ? 0 : 1
    v.copy(camBase).multiplyScalar(camera.aspect < 1.05 ? 1.04 : 1)
    camera.position.set(v.x + sway + pointer.x * 0.28 * par, v.y - pointer.y * 0.14 * par, v.z)
    camera.lookAt(camTarget)
  }
  const setScreenLight = (s: Screen, i: number) => {
    s.mat.color.setScalar(0.62 + 0.38 * s.f)
    s.light.intensity = (i === 3 ? 0.08 : 0.12) + s.f * (i === 3 ? 0.35 : 0.6)
  }

  /** Static frame for reduced motion: head and screens snap to the current beat. */
  const renderStatic = () => {
    raf = 0
    if (lost || disposed) return
    const bi = Math.max(0, beat)
    yaw = looks[bi].yaw
    pitch = looks[bi].pitch
    headPivot.rotation.set(pitch * 0.85, yaw * 0.82, 0, 'YXZ')
    torsoPivot.rotation.y = yaw * 0.16
    screens.forEach((s, i) => {
      s.f = i === bi ? 1 : 0
      setScreenLight(s, i)
    })
    paintAll(0)
    placeCamera(0)
    renderer.render(scene, camera)
  }
  function invalidate() {
    if (lost || disposed) return
    if (reduced) {
      if (!raf) raf = requestAnimationFrame(renderStatic)
    } else {
      for (const s of screens) s.last = -1
    }
  }

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    if (!visible || document.hidden) return
    loopT += dt
    const t = now / 1000
    const bi = Math.floor(loopT / BEAT_LEN) % BEAT_COUNT
    if (bi !== beat) {
      beat = bi
      onBeat(bi)
    }
    const look = looks[bi]
    const k = 1 - Math.exp(-dt * 4.2)
    yaw += (look.yaw - yaw) * k
    pitch += (look.pitch - pitch) * k
    headPivot.rotation.set(
      pitch * 0.85 + Math.sin(t * 1.7) * 0.015,
      yaw * 0.82,
      Math.sin(t * 0.9) * 0.02,
      'YXZ',
    )
    torsoPivot.rotation.y = yaw * 0.16
    torso.scale.y = 1 + Math.sin(t * 1.7) * 0.012
    const env = getEnv()
    screens.forEach((s, i) => {
      const target = i === bi ? 1 : 0
      s.f += (target - s.f) * (1 - Math.exp(-dt * 3.2))
      setScreenLight(s, i)
      const rate = i === bi ? 1 / 24 : 1 / 4
      if (t - s.last > rate || !fontsReady) {
        s.last = t
        s.painter(s.ctx, s.canvas.width, s.canvas.height, t, s.f, env)
        s.tex.needsUpdate = true
      }
    })
    pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-dt * 2.5))
    pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-dt * 2.5))
    placeCamera(t)
    renderer.render(scene, camera)
  }

  resize()
  if (reduced) {
    beat = 0
    onBeat(0)
    invalidate()
  } else {
    raf = requestAnimationFrame(frame)
  }

  return {
    setBeat: (i) => {
      if (reduced) {
        beat = i
        onBeat(i)
        invalidate()
      } else loopT = i * BEAT_LEN + 0.02
    },
    invalidate,
    dispose: () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro?.disconnect()
      io?.disconnect()
      container.removeEventListener('pointermove', onMove)
      container.removeEventListener('pointerleave', onLeave)
      canvasEl.removeEventListener('webglcontextlost', onContextLost)
      for (const d of disposables) d.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvasEl.remove()
    },
  }
}

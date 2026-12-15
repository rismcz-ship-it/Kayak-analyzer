// Verify the coefficient fix against INDEPENDENT ground truth.
// The truth side slices the mesh itself; nothing here calls the app's
// section-area, waterline-length, or waterline-beam code.

import * as fs from 'node:fs'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { autoOrientToZUp, centerToOrigin, computeBounds } from '../src/lib/geometry.js'
import { solveTrim } from '../src/lib/hydrostatics.js'

const buffer = fs.readFileSync(new URL('./test-kayak.stl', import.meta.url))
const geometry = new STLLoader().parse(buffer.buffer as ArrayBuffer)
const positions = geometry.getAttribute('position').array as Float32Array
autoOrientToZUp(positions)
centerToOrigin(positions)
const b = computeBounds(positions)

/**
 * The same independent section-area walk as before, but one pass over the
 * triangles instead of one full scan per station (400 stations x 40k triangles,
 * allocating three vertex arrays per triangle per station). Each triangle only
 * crosses the stations inside its own X range; the crossing points are pushed
 * to those stations in the identical edge order, and each station then computes
 * the identical centroid-angle sort and shoelace area. Returns the largest
 * station's { area, beam, depth } in station order (strict `>` keeps the first).
 */
function maxSubArea(
  p: Float32Array,
  minX: number,
  sizeX: number,
  N: number,
  h: number,
): { area: number; beam: number; depth: number } {
  const stations = N + 1
  const xs = new Float64Array(stations)
  for (let i = 0; i < stations; i++) xs[i] = minX + (sizeX * i) / N
  const ys: number[][] = Array.from({ length: stations }, () => [])
  const zs: number[][] = Array.from({ length: stations }, () => [])

  const firstGE = (v: number): number => {
    let lo = 0
    let hi = stations
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (xs[mid] < v) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const firstGT = (v: number): number => {
    let lo = 0
    let hi = stations
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (xs[mid] <= v) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i]
    const ay = p[i + 1]
    const az = p[i + 2]
    const bx = p[i + 3]
    const by = p[i + 4]
    const bz = p[i + 5]
    const cx = p[i + 6]
    const cy = p[i + 7]
    const cz = p[i + 8]
    const tmin = Math.min(ax, bx, cx)
    const tmax = Math.max(ax, bx, cx)
    const lo = firstGE(tmin)
    const hi = firstGT(tmax) - 1
    if (lo > hi) continue
    for (let k = lo; k <= hi; k++) {
      const xCut = xs[k]
      const sy = ys[k]
      const sz = zs[k]
      // Edge a->b
      const fab = ax - xCut
      const fbb = bx - xCut
      if (fab <= 0 !== fbb <= 0) {
        const tt = fab / (fab - fbb)
        const z = az + tt * (bz - az)
        if (z <= h) {
          sy.push(ay + tt * (by - ay))
          sz.push(z)
        }
      }
      // Edge b->c
      const fbc = bx - xCut
      const fcc = cx - xCut
      if (fbc <= 0 !== fcc <= 0) {
        const tt = fbc / (fbc - fcc)
        const z = bz + tt * (cz - bz)
        if (z <= h) {
          sy.push(by + tt * (cy - by))
          sz.push(z)
        }
      }
      // Edge c->a
      const fca = cx - xCut
      const faa = ax - xCut
      if (fca <= 0 !== faa <= 0) {
        const tt = fca / (fca - faa)
        const z = cz + tt * (az - cz)
        if (z <= h) {
          sy.push(cy + tt * (ay - cy))
          sz.push(z)
        }
      }
    }
  }

  let best = { area: 0, beam: 0, depth: 0 }
  for (let k = 0; k < stations; k++) {
    const sy = ys[k]
    const sz = zs[k]
    const n = sy.length
    if (n < 3) continue
    let sumY = 0
    let sumZ = 0
    for (let j = 0; j < n; j++) {
      sumY += sy[j]
      sumZ += sz[j]
    }
    const my = sumY / n
    const mz = sumZ / n
    const angles = new Float64Array(n)
    const order: number[] = new Array(n)
    for (let j = 0; j < n; j++) {
      angles[j] = Math.atan2(sz[j] - mz, sy[j] - my)
      order[j] = j
    }
    order.sort((p1, q) => angles[p1] - angles[q])
    let a2 = 0
    for (let j = 0; j < n; j++) {
      const p1 = order[j]
      const q = order[(j + 1) % n]
      a2 += sy[p1] * sz[q] - sy[q] * sz[p1]
    }
    const area = Math.abs(a2 / 2)
    if (area <= best.area) continue
    let minY = Infinity
    let maxY = -Infinity
    let minZ = Infinity
    for (let j = 0; j < n; j++) {
      if (sy[j] < minY) minY = sy[j]
      if (sy[j] > maxY) maxY = sy[j]
      if (sz[j] < minZ) minZ = sz[j]
    }
    best = { area, beam: maxY - minY, depth: h - minZ }
  }
  return best
}

function wlExtent(p: Float32Array, h: number) {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const edge = (xa: number, ya: number, za: number, xb: number, yb: number, zb: number): void => {
    const fa = za - h
    const fb = zb - h
    if (fa <= 0 === fb <= 0) return
    const tt = fa / (fa - fb)
    const x = xa + tt * (xb - xa)
    const y = ya + tt * (yb - ya)
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i]
    const ay = p[i + 1]
    const az = p[i + 2]
    const bx = p[i + 3]
    const by = p[i + 4]
    const bz = p[i + 5]
    const cx = p[i + 6]
    const cy = p[i + 7]
    const cz = p[i + 8]
    edge(ax, ay, az, bx, by, bz)
    edge(bx, by, bz, cx, cy, cz)
    edge(cx, cy, cz, ax, ay, az)
  }
  return { LWL: maxX - minX, BWL: maxY - minY }
}

const N = 400 // app uses 50; sampling-density difference is expected
let fails = 0
const check = (label: string, ok: boolean, detail: string) => {
  if (!ok) fails++
  console.log(`  ${label.padEnd(4)} ${detail}  ${ok ? 'ok' : '<<< MISMATCH'}`)
}

for (const kg of [55, 65, 75]) {
  const t = solveTrim(positions, kg)
  const wl = t.waterlineZ
  const draft = wl - b.min.z
  const V = t.displacedVolumeMm3

  const {
    area: truthAm,
    beam: truthBeam,
    depth: truthDepth,
  } = maxSubArea(positions, b.min.x, b.size.x, N, wl)
  const { LWL, BWL } = wlExtent(positions, wl)
  const CbT = V / (LWL * BWL * draft)
  const CpT = V / (truthAm * LWL)
  const CmT = truthAm / (truthBeam * truthDepth)

  console.log(
    `\n===== ${kg} kg =====  draft ${draft.toFixed(1)} mm | LWL ${LWL.toFixed(1)} | BWL ${BWL.toFixed(1)}`,
  )
  check('Cb', Math.abs(t.Cb - CbT) <= 0.03, `app ${t.Cb.toFixed(4)}  truth ${CbT.toFixed(4)}`)
  check('Cp', Math.abs(t.Cp - CpT) <= 0.06, `app ${t.Cp.toFixed(4)}  truth ${CpT.toFixed(4)}`)
  check('Cm', Math.abs(t.Cm - CmT) <= 0.12, `app ${t.Cm.toFixed(4)}  truth ${CmT.toFixed(4)}`)
  check('Cm<=1', t.Cm > 0 && t.Cm <= 1, `app ${t.Cm.toFixed(4)}`)
  check('Cb range', t.Cb > 0 && t.Cb <= 1, `app ${t.Cb.toFixed(4)}`)
  console.log(
    `  disp ${t.displacementKg.toFixed(2)} kg | trim ${t.trimDeg} deg | KB/BM/KM/GM ${t.KB}/${t.BM}/${t.KM}/${t.GM}`,
  )
}

console.log(fails === 0 ? '\nALL CHECKS PASS' : `\n${fails} CHECK(S) FAILED`)
process.exit(fails === 0 ? 0 : 1)

// Turns the pixels of a picture into a solid: extrusions, heightmaps, lithophanes and cookie cutters.
// Plain data: the unit tests run this file in Node.
import earcut from 'earcut'
import type { Color, Part } from './model.ts'
import type { Options } from './types.ts'

export type Pixels = { width: number; height: number; data: Uint8ClampedArray }

/** The longest side, in pixels, that each level of detail keeps. */
export const DETAIL: Record<string, number> = { low: 200, '': 400, high: 1000 }
const MM: Record<string, number> = { '': 1, cm: 10, in: 25.4 }

type Grid = { w: number; h: number; wrap: boolean }
type Point = [number, number]

// ---------- marching squares ----------

/**
 * Walks every cell between four samples and reports the part of it where `field` reaches `iso`: a polygon of vertex ids,
 * and the pieces of outline that cross it. Shared edges get the same id from both sides, so the result has no gaps.
 */
function march(
  { w, h, wrap }: Grid, field: (i: number) => number, iso: number,
  cell: (polygon: number[], segments: [number, number][]) => void,
  vertex: (id: number, x: number, y: number, sample: number) => void,
) {
  const made = new Set<number>()
  const inside = (c: number, r: number) => r >= 0 && r < h && c >= 0 && c < w && field(r * w + c) >= iso
  // Below zero means there is no sample: the outline then runs halfway to it.
  const value = (c: number, r: number) => (r >= 0 && r < h && c >= 0 && c < w ? field(r * w + c) : -1)
  const column = (c: number) => (wrap ? (c + w) % w : c)
  const sample = (c: number, r: number, id: number) => {
    if (!made.has(id)) made.add(id), vertex(id, c, r, r * w + column(c))
    return id
  }
  // Where the outline crosses the edge between two samples.
  const crossing = (a: Point, b: Point, horizontal: boolean) => {
    const [c, r] = [Math.min(a[0], b[0]), Math.min(a[1], b[1])]
    const id = (((r + 1) * (w + 2) + column(c) + 1) * 3 + (horizontal ? 1 : 2))
    if (!made.has(id)) {
      made.add(id)
      const [va, vb] = [value(column(a[0]), a[1]), value(column(b[0]), b[1])]
      const t = va < 0 || vb < 0 ? 0.5 : Math.min(0.99, Math.max(0.01, (iso - va) / (vb - va)))
      const within = va >= iso ? a : b
      vertex(id, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, within[1] * w + column(within[0]))
    }
    return id
  }
  for (let r = -1; r < h; r++)
    for (let c = wrap ? 0 : -1; c < w; c++) {
      const corners: Point[] = [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]]
      const within = corners.map(([x, y]) => inside(column(x), y))
      if (!within.some(Boolean)) continue
      const polygon: number[] = []
      const leaving: number[] = []
      const entering: number[] = []
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4
        const [x, y] = corners[k]
        if (within[k]) polygon.push(sample(x, y, (((y + 1) * (w + 2) + column(x) + 1) * 3)))
        if (within[k] !== within[next]) {
          const id = crossing(corners[k], corners[next], k % 2 === 0)
          polygon.push(id)
          ;(within[k] ? leaving : entering).push(id)
        }
      }
      // The outline runs from where the walk around the cell leaves the shape to where it enters again.
      const segments = leaving.map((from): [number, number] => {
        const at = polygon.indexOf(from)
        for (let k = 1; k < polygon.length; k++) {
          const to = polygon[(at + k) % polygon.length]
          if (entering.includes(to)) return [from, to]
        }
        return [from, from]
      })
      cell(polygon, segments)
    }
}

// ---------- surfaces ----------

type Map3 = (x: number, y: number, z: number) => [number, number, number]

/** A closed solid between two surfaces over the samples that `mask` keeps. */
function surface(
  grid: Grid, mask: (i: number) => number, top: (i: number) => number, bottom: (i: number) => number,
  map: Map3, size: Point, name: string, paint?: { color?: Color; colors?: Uint8ClampedArray },
): Part {
  const part: Part = { name, positions: [], triangles: [], color: paint?.color, colors: paint?.colors && [] }
  const tops = new Map<number, number>()
  const vertex = (id: number, x: number, y: number, i: number) => {
    tops.set(id, part.positions.length / 3)
    // Image rows run downwards, the model's Y runs up.
    const [px, py] = [(x + 0.5) * size[0], (grid.h - 0.5 - y) * size[1]]
    part.positions.push(...map(px, py, top(i)), ...map(px, py, bottom(i)))
    if (part.colors) for (let n = 0; n < 2; n++) part.colors.push(paint!.colors![i * 4], paint!.colors![i * 4 + 1], paint!.colors![i * 4 + 2])
  }
  march(grid, mask, 0.5, (polygon, segments) => {
    const v = polygon.map((id) => tops.get(id)!)
    for (let k = 2; k < v.length; k++) {
      part.triangles.push(v[0], v[k], v[k - 1])
      part.triangles.push(v[0] + 1, v[k - 1] + 1, v[k] + 1)
    }
    for (const [from, to] of segments) {
      const [a, b] = [tops.get(from)!, tops.get(to)!]
      part.triangles.push(a, b, b + 1, a, b + 1, a + 1)
    }
  }, vertex)
  return part
}

// ---------- outlines ----------

const area = (loop: Point[]) =>
  loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * y, 0) / 2

const within = ([x, y]: Point, loop: Point[]) => {
  let inside = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++)
    if (loop[i][1] > y !== loop[j][1] > y && x < ((loop[j][0] - loop[i][0]) * (y - loop[i][1])) / (loop[j][1] - loop[i][1]) + loop[i][0])
      inside = !inside
  return inside
}

/** Douglas-Peucker: drops the points that stray less than `tolerance` from the line between their neighbours. */
function simplify(loop: Point[], tolerance: number): Point[] {
  if (loop.length < 4) return loop
  // A closed loop has no ends, so split it at its two most distant points.
  let far = 0
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
  for (let i = 1; i < loop.length; i++) if (distance(loop[0], loop[i]) > distance(loop[0], loop[far])) far = i
  const points = [...loop, loop[0]]
  const keep = new Set([0, far])
  const stack: Point[] = [[0, far], [far, loop.length]]
  while (stack.length) {
    const [from, to] = stack.pop()!
    const [a, b] = [points[from], points[to]]
    const length = distance(a, b) || 1
    let worst = 0
    let at = 0
    for (let i = from + 1; i < to; i++) {
      const off = Math.abs((b[0] - a[0]) * (a[1] - points[i][1]) - (a[0] - points[i][0]) * (b[1] - a[1])) / length
      if (off > worst) (worst = off), (at = i)
    }
    if (worst > tolerance) keep.add(at), stack.push([from, at], [at, to])
  }
  return [...keep].sort((a, b) => a - b).map((i) => loop[i])
}

/** Drops points in the middle of a straight line. The triangulation skips them, which would leave gaps to the walls. */
function corners(loop: Point[]): Point[] {
  const kept: Point[] = []
  const straight = (a: Point, b: Point, c: Point) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) < 1e-9
  for (const p of loop) {
    while (kept.length > 1 && straight(kept.at(-2)!, kept.at(-1)!, p)) kept.pop()
    kept.push(p)
  }
  while (kept.length > 2 && straight(kept.at(-2)!, kept.at(-1)!, kept[0])) kept.pop()
  while (kept.length > 2 && straight(kept.at(-1)!, kept[0], kept[1])) kept.shift()
  return kept
}

type Trace = { tolerance: number; snap: number; minArea: number }

/** The outlines of the region where `field` reaches `iso`, as outer loops with their holes, in pixels with Y up. */
function outlines(grid: Grid, field: (i: number) => number, iso: number, { minArea }: Trace) {
  const points = new Map<number, Point>()
  const next = new Map<number, number>()
  march(grid, field, iso, (_, segments) => segments.forEach(([a, b]) => next.set(a, b)),
    (id, x, y) => points.set(id, [x + 0.5, grid.h - 0.5 - y]))
  const loops: Point[][] = []
  for (const start of next.keys()) {
    let at: number | undefined = start
    const loop: Point[] = []
    while (at !== undefined && next.has(at)) {
      loop.push(points.get(at)!)
      const to: number = next.get(at)!
      next.delete(at)
      at = to
    }
    // Reversed, so that outer loops run counter-clockwise and holes clockwise.
    loop.reverse()
    const clean = corners(loop)
    if (clean.length >= 3 && Math.abs(area(clean)) >= Math.max(minArea, 1e-6)) loops.push(clean)
  }
  const outer = loops.filter((l) => area(l) > 0).map((loop) => ({ loop, size: area(loop), holes: [] as Point[][] }))
    .sort((a, b) => a.size - b.size)
  // A hole belongs to the smallest outline around it.
  for (const hole of loops.filter((l) => area(l) < 0)) outer.find((o) => within(hole[0], o.loop))?.holes.push(hole)
  return outer
}

/** Fills the space between the rings. Null when they cross or touch so that the result would not close. */
function triangulate(rings: Point[][]): number[] | null {
  const flat: number[] = []
  const starts: number[] = []
  const edges = new Set<string>()
  let wanted = 0
  for (const ring of rings) {
    const start = flat.length / 2
    if (start) starts.push(start)
    ring.forEach(([x, y], i) => (flat.push(x, y), edges.add(`${start + i},${start + ((i + 1) % ring.length)}`)))
    wanted += area(ring)
  }
  // Points of different rings in one straight line can make the triangulation skip a vertex, leaving a gap. Nudging
  // them apart by far less than a printer can resolve keeps them apart. Only the triangulation sees the nudge.
  const nudged = flat.map((v, i) => v + ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 1e-6)
  const caps = earcut(nudged, starts)
  const open = new Set<string>()
  let covered = 0
  for (let t = 0; t < caps.length; t += 3) {
    const [a, b, c] = [caps[t], caps[t + 1], caps[t + 2]]
    // Judged on the nudged points: a sliver has no direction of its own.
    const turn = (nudged[b * 2] - nudged[a * 2]) * (nudged[c * 2 + 1] - nudged[a * 2 + 1]) - (nudged[c * 2] - nudged[a * 2]) * (nudged[b * 2 + 1] - nudged[a * 2 + 1])
    if (turn < 0) (caps[t + 1] = c), (caps[t + 2] = b)
    covered += Math.abs(turn) / 2
    for (let k = 0; k < 3; k++) {
      const [from, to] = [caps[t + k], caps[t + ((k + 1) % 3)]]
      if (!open.delete(`${to},${from}`)) {
        if (open.has(`${from},${to}`)) return null
        open.add(`${from},${to}`)
      }
    }
  }
  // What is left unpaired has to be the rings themselves.
  const closed = open.size === edges.size && [...edges].every((e) => open.has(e))
  return closed && Math.abs(covered - wanted) <= 0.01 + wanted * 0.001 ? caps : null
}

/** Straight walls between two heights, over outlines given in pixels. */
function prisms(shapes: ReturnType<typeof outlines>, z0: number, z1: number, size: Point, name: string, { tolerance, snap }: Trace, part?: Part): Part {
  part ??= { name, positions: [], triangles: [] }
  const smoothed = (ring: Point[]) => {
    let clean = simplify(ring, tolerance)
    if (snap > 0) clean = clean.filter((p, i) => !i || Math.hypot(p[0] - clean[i - 1][0], p[1] - clean[i - 1][1]) > snap)
    clean = corners(clean)
    return clean.length >= 3 && area(clean) * area(ring) > 0 ? clean : ring
  }
  for (const { loop, holes } of shapes) {
    let rings = [loop, ...holes].map(smoothed)
    let caps = triangulate(rings)
    // Simplifying can make rings cross: this shape then keeps every point.
    if (!caps) caps = triangulate((rings = [loop, ...holes]))
    if (!caps) continue
    const points = rings.flat()
    const base = part.positions.length / 3
    const count = points.length
    for (const z of [z1, z0]) for (const [x, y] of points) part.positions.push(x * size[0], y * size[1], z)
    for (let t = 0; t < caps.length; t += 3) {
      const [a, b, c] = [base + caps[t], base + caps[t + 1], base + caps[t + 2]]
      part.triangles.push(a, b, c, count + a, count + c, count + b)
    }
    let start = 0
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const [a, b] = [base + start + i, base + start + ((i + 1) % ring.length)]
        part.triangles.push(a, a + count, b + count, a, b + count, b)
      }
      start += ring.length
    }
  }
  return part
}

// ---------- pixels ----------

/** Squared distance to the nearest sample where `seed` holds, exactly, after Felzenszwalb and Huttenlocher. */
function distances(w: number, h: number, seed: (i: number) => boolean): Float64Array {
  const far = 1e12
  const grid = Float64Array.from({ length: w * h }, (_, i) => (seed(i) ? 0 : far))
  const n = Math.max(w, h)
  const [f, d, v, z] = [new Float64Array(n), new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)]
  const line = (start: number, step: number, length: number) => {
    for (let q = 0; q < length; q++) f[q] = grid[start + q * step]
    let k = 0
    v[0] = 0, z[0] = -far, z[1] = far
    for (let q = 1; q < length; q++) {
      let s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k])
      while (k && s <= z[k]) k--, (s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]))
      v[++k] = q, z[k] = s, z[k + 1] = far
    }
    k = 0
    for (let q = 0; q < length; q++) {
      while (z[k + 1] < q) k++
      d[q] = (q - v[k]) ** 2 + f[v[k]]
    }
    for (let q = 0; q < length; q++) grid[start + q * step] = d[q]
  }
  for (let x = 0; x < w; x++) line(x, w, h)
  for (let y = 0; y < h; y++) line(y * w, 1, w)
  return grid
}

/** Marks everything connected to the border through samples that `open` allows. */
function flood(w: number, h: number, open: (i: number) => boolean): Uint8Array {
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  const visit = (i: number) => {
    if (!seen[i] && open(i)) (seen[i] = 1), stack.push(i)
  }
  for (let x = 0; x < w; x++) visit(x), visit((h - 1) * w + x)
  for (let y = 0; y < h; y++) visit(y * w), visit(y * w + w - 1)
  while (stack.length) {
    const i = stack.pop()!
    if (i % w) visit(i - 1)
    if (i % w < w - 1) visit(i + 1)
    if (i >= w) visit(i - w)
    if (i < w * (h - 1)) visit(i + w)
  }
  return seen
}

const GRAY: Record<string, (r: number, g: number, b: number, a: number) => number> = {
  '': (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b,
  average: (r, g, b) => (r + g + b) / 3,
  lightness: (r, g, b) => (Math.max(r, g, b) + Math.min(r, g, b)) / 2,
  red: (r) => r,
  green: (_, g) => g,
  blue: (_, __, b) => b,
  alpha: (_, __, ___, a) => a,
}

const CURVES: Record<string, (v: number) => number> = {
  '': (v) => v,
  'ease-in': (v) => v * v,
  'ease-out': (v) => Math.sqrt(v),
  's-curve': (v) => v * v * (3 - 2 * v),
}

/** A custom map such as "0:0, 128:20, 255:100": brightness (0 to 255, or a percentage) to height in percent. */
export function depthMap(text = ''): ((v: number) => number) | undefined {
  if (!text.trim()) return
  const points = text.split(/[,;]+/).filter((p) => p.trim()).map((pair): Point => {
    const match = pair.match(/^\s*(\d+(?:\.\d+)?)\s*(%?)\s*[:=]\s*(\d+(?:\.\d+)?)\s*%?\s*$/)
    const at = match ? Number(match[1]) / (match[2] ? 100 : 255) : NaN
    const to = match ? Number(match[3]) / 100 : NaN
    if (!(at <= 1 && to <= 1)) throw new Error('The depth map should look like 0:0, 128:40, 255:100')
    return [at, to]
  }).sort((a, b) => a[0] - b[0])
  return (v) => {
    const next = points.findIndex(([at]) => at >= v)
    if (next === 0) return points[0][1]
    if (next < 0) return points.at(-1)![1]
    const [[a, from], [b, to]] = [points[next - 1], points[next]]
    return from + ((v - a) / (b - a || 1)) * (to - from)
  }
}

/** The values most pixels have, at most 16, at least `merge` apart. */
function levels(values: number[], merge: number): number[] {
  const bins = new Array<number>(256).fill(0)
  for (const v of values) bins[Math.round(v * 255)]++
  const chosen: number[] = []
  // Edges blend neighbouring colours into rare values, which should not become steps of their own.
  const rare = values.length * 0.005
  for (const bin of bins.map((_, i) => i).sort((a, b) => bins[b] - bins[a])) {
    if (!bins[bin] || (chosen.length && bins[bin] < rare) || chosen.length === 16) break
    if (chosen.every((c) => Math.abs(c - bin) > merge * 2.55)) chosen.push(bin)
  }
  return chosen.map((c) => c / 255).sort((a, b) => a - b)
}

const nearest = (v: number, steps: number[]) => steps.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best), steps[0])

/** Settings arrive as text. Anything that is not a number in range becomes the default. */
const number = (value: string | undefined, fallback: number, min = 0, max = 10_000) => {
  const n = value?.trim() ? Number(value) : NaN
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

// ---------- the model ----------

/**
 * Builds the model. `image` is already scaled to the wanted detail; `overlay`, the same size, colours it instead.
 * Lengths in the options are in the chosen unit; the model is in millimetres.
 */
export function relief(image: Pixels, options: Options, overlay?: Pixels): Part[] {
  const type = options.shapeType || ''
  const litho = type === 'lithophane'
  const cutter = type === 'cutter'
  const unit = MM[options.units ?? ''] ?? 1
  const length = (value: string | undefined, fallbackMm: number, min = 0) =>
    number(value, fallbackMm / unit, min / unit, 2000 / unit) * unit

  const { width: iw, height: ih } = image
  const widthMm = options.modelWidth ? length(options.modelWidth, 100, 1) : options.modelHeight ? (length(options.modelHeight, 100, 1) * iw) / ih : 100
  const heightMm = options.modelHeight ? length(options.modelHeight, 100, 1) : (widthMm * ih) / iw
  const size: Point = [widthMm / iw, heightMm / ih]
  const perMm = 1 / Math.sqrt(size[0] * size[1])

  const depth = length(options.depth, litho ? 3 : cutter ? 12 : 10, 0.1)
  const minimum = litho ? Math.min(depth, length(options.minThickness, 0.8, 0.1)) : 0
  const base = cutter ? 0 : litho ? 0 : length(options.base, type === 'heightmap' ? 1 : 0)
  const outlineBase = !litho && options.baseType === 'outline'
  const margin = outlineBase ? length(options.baseMargin, 0) : 0
  const wall = length(options.wall, 0.8, 0.2)
  const rim = Math.max(wall, 3)

  // Room around the picture for what reaches beyond it: a base margin, or the walls of a cookie cutter.
  const pad = Math.ceil((cutter ? rim : margin) * perMm) + (cutter || margin ? 2 : 0)
  const [w, h] = [iw + 2 * pad, ih + 2 * pad]
  if (w * h > 6_000_000) throw new Error('This margin is too wide for this size. Lower it, or the detail.')
  const count = w * h

  const value = new Float32Array(count)
  const mask = new Uint8Array(count)
  const colors = new Uint8ClampedArray(count * 4)
  const rgb = new Uint8ClampedArray(count * 4)
  const source = image.data
  // The colour to treat as background: the chosen one, or the one most corners have.
  const corners = [0, iw - 1, (ih - 1) * iw, ih * iw - 1].map((i) => Array.from(source.subarray(i * 4, i * 4 + 3)))
  const picked = options.background === 'custom'
    ? [1, 3, 5].map((at) => parseInt((options.backgroundColor || '#ffffff').slice(at, at + 2), 16))
    : [...corners].sort((a, b) => corners.filter((c) => c.join() === b.join()).length - corners.filter((c) => c.join() === a.join()).length)[0]
  const tolerance = number(options.tolerance, 10, 0, 100) * 2.55
  const background = options.removeBackground
    ? flood(iw, ih, (i) => source[i * 4 + 3] < 128 || Math.max(...picked.map((c, k) => Math.abs(source[i * 4 + k] - c))) <= tolerance)
    : undefined

  const gray = GRAY[options.colorMode ?? ''] ?? GRAY['']
  let transparent = false
  for (let y = 0; y < ih; y++)
    for (let x = 0; x < iw; x++) {
      const from = (y * iw + (options.mirror ? iw - 1 - x : x)) * 4
      const i = (y + pad) * w + x + pad
      let [r, g, b, a] = source.subarray(from, from + 4)
      let keep = !background?.[from / 4]
      if (a < 128 && options.colorMode !== 'alpha') {
        transparent = true
        const fill = options.transparency === 'white' ? 255 : 0
        if (options.transparency) (r = g = b = fill), (a = 255)
        else keep = false
      }
      mask[i] = keep ? 1 : 0
      value[i] = gray(r, g, b, a) / 255
      rgb.set([r, g, b, 255], i * 4)
      colors.set(overlay ? overlay.data.subarray(from, from + 3) : [r, g, b], i * 4)
    }

  const custom = depthMap(options.depthMap)
  const curve = custom ?? CURVES[options.curve ?? ''] ?? CURVES['']
  // How far each pixel rises, from 0 to 1. White is tall, except in a lithophane, where thick is dark.
  const rise = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    let v = value[i]
    if (!!options.invert !== litho) v = 1 - v
    rise[i] = options.sameHeight && !litho ? 1 : Math.min(1, Math.max(0, curve(v)))
  }
  const passes = Math.round(number(options.smoothing, 0, 0, 20))
  for (let pass = 0; pass < passes; pass++) {
    const before = rise.slice()
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (!mask[i]) continue
        let sum = 0
        let n = 0
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const j = i + dy * w + dx
            if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || !mask[j]) continue
            sum += before[j]
            n++
          }
        rise[i] = sum / n
      }
  }

  const flat: Grid = { w, h, wrap: false }
  const trace: Trace = {
    tolerance: number(options.simplify, 0.6, 0, 20),
    snap: number(options.snap, 0, 0, 20),
    minArea: number(options.minArea, 4, 0, 1e6),
  }
  const shift: Point = [-pad * size[0], -pad * size[1]]
  const placed = (parts: Part[]) => {
    for (const part of parts)
      for (let i = 0; i < part.positions.length; i += 3) (part.positions[i] += shift[0]), (part.positions[i + 1] += shift[1])
    const solid = parts.filter((p) => p.triangles.length)
    if (!solid.length) throw new Error('Nothing in this picture is left to turn into a model')
    // A sphere is built around its middle: stand it on the floor.
    if (litho && options.shape === 'sphere') {
      let floor = Infinity
      for (const { positions } of solid) for (let i = 2; i < positions.length; i += 3) floor = Math.min(floor, positions[i])
      for (const { positions } of solid) for (let i = 2; i < positions.length; i += 3) positions[i] -= floor
    }
    return solid
  }

  if (cutter) {
    // The shape to cut: what is left after removing the background, or else the dark parts, with holes filled.
    const subject = (i: number) => !!mask[i] && (!!background || transparent || rise[i] < 0.5)
    const outside = flood(w, h, (i) => !subject(i))
    const d = distances(w, h, (i) => !outside[i])
    const ring = (mm: number) => (i: number) => {
      const out = Math.sqrt(d[i])
      return out ? Math.min(1, Math.max(0, 0.5 + Math.min(out - 0.5, mm * perMm + 0.5 - out))) : 0
    }
    const lip = Math.min(2, depth / 2)
    const part = prisms(outlines(flat, ring(rim), 0.5, trace), 0, lip, size, 'cutter', trace)
    return placed([prisms(outlines(flat, ring(wall), 0.5, trace), lip, depth, size, 'cutter', trace, part)])
  }

  // Where the base plate lies: under the whole picture, or under the shape and its margin.
  let plate: (i: number) => number
  if (outlineBase) {
    // The model's shape: everything that rises, with the holes it encloses filled.
    const outside = flood(w, h, (i) => !mask[i] || rise[i] < 0.03)
    if (margin) {
      const d = distances(w, h, (i) => !outside[i])
      plate = (i) => (Math.sqrt(d[i]) <= margin * perMm ? 1 : 0)
    } else plate = (i) => (outside[i] ? 0 : 1)
  } else plate = (i) => {
    const [x, y] = [i % w, Math.floor(i / w)]
    return x >= pad && x < w - pad && y >= pad && y < h - pad ? 1 : 0
  }

  const loop = () => {
    // A ring above the topmost point of the model, overlapping it so they print as one.
    let top = -1
    const found: number[] = []
    for (let y = 0; y < h && top < 0; y++)
      for (let x = 0; x < w; x++) if (base ? plate(y * w + x) : mask[y * w + x] && rise[y * w + x]) (top = y), found.push(x)
    if (top < 0) return []
    // The middle one of the topmost pixels, not their average, which could lie between two peaks.
    const centre = found[found.length >> 1] + 0.5
    const outer = 4 * perMm
    const circle = (r: number, direction: number): Point[] =>
      Array.from({ length: 48 }, (_, i) => {
        const a = (direction * i * Math.PI) / 24
        return [centre + r * Math.cos(a), h - top + outer / 2 + 0.25 * perMm + r * Math.sin(a)]
      })
    const shape = [{ loop: circle(outer, 1), size: 0, holes: [circle(outer / 2, -1)] }]
    return [prisms(shape, 0, base || Math.min(depth, 2), size, 'loop', { tolerance: 0, snap: 0, minArea: 0 })]
  }
  const ring = options.loop && !litho ? loop() : []

  const edges = options.edges ?? ''
  const extrude = !type
  const merge = number(options.mergeColors, 10, 0, 100)
  // An extrusion is flat steps: snap every pixel to one of them.
  let steps: number[] = []
  if (extrude) {
    const used: number[] = []
    for (let i = 0; i < count; i++) if (mask[i]) used.push(rise[i])
    if (!used.length) throw new Error('Nothing in this picture is left to turn into a model')
    steps = levels(used, merge)
  }

  if (extrude && !edges && !options.keepColors) {
    const parts: Part[] = []
    let from = base
    let previous = 0
    if (base) parts.push(prisms(outlines(flat, plate, 0.5, trace), 0, base, size, 'base', trace))
    for (const step of steps) {
      const to = base + step * depth
      if (to - from > 0.001) {
        const reaches = (i: number) => (mask[i] ? rise[i] : -1)
        parts.push(prisms(outlines(flat, reaches, (previous + step) / 2, trace), from, to, size, `level-${parts.length + 1}`, trace))
        from = to
        previous = step
      }
    }
    return placed([...parts, ...ring])
  }

  const height = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (!mask[i]) continue
    const v = extrude ? nearest(rise[i], steps) : rise[i]
    height[i] = litho ? minimum + v * (depth - minimum) : v * depth
  }
  if (edges && !litho) {
    const radius = length(options.edgeSize, 1)
    const d = distances(w, h, (i) => !mask[i] || !height[i] || (!pad && (i < w || i >= count - w || !(i % w) || i % w === w - 1)))
    for (let i = 0; i < count; i++) {
      const inside = Math.max(0, Math.sqrt(d[i]) - 0.5) / perMm
      if (inside >= radius || !height[i]) continue
      const cut = edges === 'chamfer' ? radius - inside : radius - Math.sqrt(radius ** 2 - (radius - inside) ** 2)
      height[i] = Math.max(Math.min(height[i], 0.05), height[i] - cut)
    }
  }

  const shape = litho ? (options.shape ?? '') : ''
  const wraps = shape === 'cylinder' || shape === 'sphere'
  const grid: Grid = { w, h, wrap: wraps }
  const bend = (shape === 'arc' ? (number(options.angle, 90, 5, 350) * Math.PI) / 180 : 2 * Math.PI)
  const radius = widthMm / bend
  // Flat stays as it is. The others wrap the picture's width around a circle, thickness pointing outwards.
  const map: Map3 = !shape
    ? (x, y, z) => [x, y, z]
    : (x, y, z) => {
        const turn = shape === 'arc' ? (x / widthMm - 0.5) * bend : (x / widthMm) * bend
        const tilt = shape === 'sphere' ? (y / heightMm - 0.5) * Math.min((160 * Math.PI) / 180, heightMm / radius) : 0
        const r = radius + z
        // An arc is moved back to the origin it curves around.
        const back = shape === 'arc' ? radius : 0
        return [r * Math.cos(tilt) * Math.sin(turn), back - r * Math.cos(tilt) * Math.cos(turn), shape === 'sphere' ? r * Math.sin(tilt) : y]
      }

  if (litho && options.colorLayers) {
    // A white sheet, then cyan, magenta and yellow as thick as each pixel needs, then white for the light and shade.
    const layer = length(options.layerHeight, 0.1, 0.02)
    const most = length(options.layerMax, 0.5, 0.02)
    const sheet = length(options.base, 0.4, 0.1)
    const under = new Float32Array(count).fill(sheet)
    const parts = [surface(grid, (i) => mask[i], (i) => under[i], () => 0, map, size, 'white-base', { color: [255, 255, 255] })]
    const inks: [string, number, Color][] = [['cyan', 0, [0, 174, 239]], ['magenta', 1, [236, 0, 140]], ['yellow', 2, [255, 242, 0]]]
    for (const [name, channel, color] of inks) {
      const thickness = new Float32Array(count)
      for (let i = 0; i < count; i++)
        if (mask[i]) thickness[i] = Math.round(((1 - rgb[i * 4 + channel] / 255) * most) / layer) * layer
      const below = under.slice()
      for (let i = 0; i < count; i++) under[i] += thickness[i]
      parts.push(surface(grid, (i) => (thickness[i] ? 1 : 0), (i) => under[i], (i) => below[i], map, size, name, { color }))
    }
    parts.push(surface(grid, (i) => mask[i], (i) => under[i] + height[i], (i) => under[i], map, size, 'white', { color: [255, 255, 255] }))
    return placed(parts)
  }

  const solid = (i: number) => (litho ? mask[i] : base ? plate(i) : height[i] > 0.001 ? 1 : 0)
  const part = surface(grid, solid, (i) => base + height[i], () => 0, map, size, 'model', options.keepColors ? { colors } : undefined)
  return placed([part, ...ring])
}

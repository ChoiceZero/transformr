// 3D models: reading and writing STL, OBJ, PLY, OFF, 3MF and GLB.
// Plain data: the unit tests run this file in Node.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

export type Color = [number, number, number]
/** One named body: xyz per vertex, three vertex numbers per triangle, and rgb (0 to 255) per vertex or for the whole part. */
export type Part = { name: string; positions: number[]; triangles: number[]; colors?: number[]; color?: Color }
export type ModelOptions = { stlFormat?: string; normals?: string }

export const MODELS = ['stl', 'obj', '3mf', 'ply', 'glb', 'off']

const UNREADABLE = 'This 3D model could not be read'
const fail = (): never => {
  throw new Error(UNREADABLE)
}

const colorAt = (part: Part, v: number): Color =>
  part.colors ? [part.colors[v * 3], part.colors[v * 3 + 1], part.colors[v * 3 + 2]] : (part.color ?? [200, 200, 200])
const colored = (parts: Part[]) => parts.some((p) => p.colors || p.color)

/** Unit normal of triangle `t`, or zeros when it has no area. */
export function faceNormal({ positions: p, triangles }: Part, t: number): Color {
  const [a, b, c] = [triangles[t * 3] * 3, triangles[t * 3 + 1] * 3, triangles[t * 3 + 2] * 3]
  const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
  const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
  const n: Color = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const length = Math.hypot(...n) || 1
  return [n[0] / length, n[1] / length, n[2] / length]
}

/** Per-vertex normals, weighted by triangle area. */
function vertexNormals(part: Part): number[] {
  const { positions: p, triangles } = part
  const sum: number[] = new Array(p.length).fill(0)
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t] * 3, triangles[t + 1] * 3, triangles[t + 2] * 3]
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
    const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    for (const at of [a, b, c]) for (let k = 0; k < 3; k++) sum[at + k] += n[k]
  }
  for (let i = 0; i < sum.length; i += 3) {
    const length = Math.hypot(sum[i], sum[i + 1], sum[i + 2]) || 1
    for (let k = 0; k < 3; k++) sum[i + k] /= length
  }
  return sum
}

/** The part with its normals: smooth ones per vertex, or flat ones, which need three vertices of its own per triangle. */
function withNormals(part: Part, kind?: string): { part: Part; normals?: number[] } {
  if (kind === 'vertex') return { part, normals: vertexNormals(part) }
  if (kind !== 'face') return { part }
  const flat: Part = { name: part.name, color: part.color, positions: [], triangles: [], colors: part.colors && [] }
  const normals: number[] = []
  for (let t = 0; t < part.triangles.length / 3; t++) {
    const n = faceNormal(part, t)
    for (let k = 0; k < 3; k++) {
      const v = part.triangles[t * 3 + k]
      flat.triangles.push(flat.positions.length / 3)
      flat.positions.push(part.positions[v * 3], part.positions[v * 3 + 1], part.positions[v * 3 + 2])
      flat.colors?.push(...colorAt(part, v))
      normals.push(...n)
    }
  }
  return { part: flat, normals }
}

// ---------- writing ----------

export function writeModel(to: string, parts: Part[], options: ModelOptions = {}): Uint8Array<ArrayBuffer> {
  if (!parts.some((p) => p.triangles.length)) throw new Error('This model has no surfaces')
  const write = { stl, obj, ply, off, '3mf': threemf, glb }[to]
  return write!(parts, options) as Uint8Array<ArrayBuffer>
}

/** Joins many short lines without holding them all as separate strings at once. */
function text() {
  const chunks: Uint8Array[] = []
  let lines = ''
  return {
    add(line: string) {
      lines += line + '\n'
      if (lines.length > 1 << 20) chunks.push(strToU8(lines)), (lines = '')
    },
    bytes() {
      chunks.push(strToU8(lines))
      const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
      let at = 0
      for (const chunk of chunks) all.set(chunk, at), (at += chunk.length)
      return all
    },
  }
}

const round = (n: number) => +n.toFixed(5)

function stl(parts: Part[], { stlFormat, normals }: ModelOptions) {
  const flat = (part: Part, t: number): Color => (normals === 'none' ? [0, 0, 0] : faceNormal(part, t))
  if (stlFormat === 'ascii') {
    const out = text()
    out.add('solid transformr')
    for (const part of parts)
      for (let t = 0; t < part.triangles.length / 3; t++) {
        out.add(` facet normal ${flat(part, t).map(round).join(' ')}\n  outer loop`)
        for (let k = 0; k < 3; k++) {
          const v = part.triangles[t * 3 + k] * 3
          out.add(`   vertex ${part.positions.slice(v, v + 3).map(round).join(' ')}`)
        }
        out.add('  endloop\n endfacet')
      }
    out.add('endsolid transformr')
    return out.bytes()
  }
  const count = parts.reduce((n, p) => n + p.triangles.length / 3, 0)
  const data = new Uint8Array(84 + count * 50)
  const view = new DataView(data.buffer)
  data.set(strToU8('Transformr binary STL'))
  view.setUint32(80, count, true)
  let at = 84
  for (const part of parts)
    for (let t = 0; t < part.triangles.length / 3; t++) {
      const n = flat(part, t)
      for (let k = 0; k < 3; k++) view.setFloat32(at + k * 4, n[k], true)
      for (let corner = 0; corner < 3; corner++)
        for (let k = 0; k < 3; k++)
          view.setFloat32(at + 12 + corner * 12 + k * 4, part.positions[part.triangles[t * 3 + corner] * 3 + k], true)
      // The VisCAM and SolidView extension: a 15-bit colour per triangle.
      if (stlFormat === 'color') {
        const [r, g, b] = colorAt(part, part.triangles[t * 3])
        view.setUint16(at + 48, 0x8000 | ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3), true)
      }
      at += 50
    }
  return data
}

function obj(parts: Part[], options: ModelOptions) {
  const out = text()
  out.add('# Transformr')
  let vertices = 1
  let normalCount = 1
  const color = colored(parts)
  for (const source of parts) {
    const { part, normals } = withNormals(source, options.normals)
    out.add(`o ${part.name}`)
    for (let v = 0; v < part.positions.length / 3; v++) {
      const xyz = part.positions.slice(v * 3, v * 3 + 3).map(round).join(' ')
      // Vertex colours after the position: not in the original format, but what most programs read.
      out.add(color ? `v ${xyz} ${colorAt(part, v).map((c) => round(c / 255)).join(' ')}` : `v ${xyz}`)
    }
    for (let n = 0; n < (normals?.length ?? 0); n += 3) out.add(`vn ${normals!.slice(n, n + 3).map(round).join(' ')}`)
    for (let t = 0; t < part.triangles.length; t += 3)
      out.add(`f ${part.triangles.slice(t, t + 3).map((v) => (normals ? `${v + vertices}//${v + normalCount}` : v + vertices)).join(' ')}`)
    vertices += part.positions.length / 3
    normalCount += (normals?.length ?? 0) / 3
  }
  return out.bytes()
}

/** All parts as one vertex list. */
function merged(parts: Part[], options: ModelOptions) {
  const positions: number[] = []
  const triangles: number[] = []
  const colors: number[] = []
  const normals: number[] = []
  for (const source of parts) {
    const { part, normals: own } = withNormals(source, options.normals)
    const start = positions.length / 3
    for (let i = 0; i < part.positions.length; i++) positions.push(part.positions[i])
    for (let i = 0; i < part.triangles.length; i++) triangles.push(part.triangles[i] + start)
    for (let v = 0; v < part.positions.length / 3; v++) colors.push(...colorAt(part, v))
    if (own) for (let i = 0; i < own.length; i++) normals.push(own[i])
  }
  return { positions, triangles, colors, normals }
}

function ply(parts: Part[], options: ModelOptions) {
  const { positions, triangles, colors, normals } = merged(parts, options)
  const vertices = positions.length / 3
  const color = colored(parts)
  const header = strToU8(
    ['ply', 'format binary_little_endian 1.0', 'comment Transformr', `element vertex ${vertices}`,
      'property float x', 'property float y', 'property float z',
      ...(normals.length ? ['property float nx', 'property float ny', 'property float nz'] : []),
      ...(color ? ['property uchar red', 'property uchar green', 'property uchar blue'] : []),
      `element face ${triangles.length / 3}`, 'property list uchar int vertex_indices', 'end_header', ''].join('\n'),
  )
  const stride = 12 + (normals.length ? 12 : 0) + (color ? 3 : 0)
  const data = new Uint8Array(header.length + vertices * stride + (triangles.length / 3) * 13)
  const view = new DataView(data.buffer)
  data.set(header)
  let at = header.length
  for (let v = 0; v < vertices; v++) {
    for (let k = 0; k < 3; k++, at += 4) view.setFloat32(at, positions[v * 3 + k], true)
    if (normals.length) for (let k = 0; k < 3; k++, at += 4) view.setFloat32(at, normals[v * 3 + k], true)
    if (color) for (let k = 0; k < 3; k++, at++) data[at] = colors[v * 3 + k]
  }
  for (let t = 0; t < triangles.length; t += 3) {
    data[at++] = 3
    for (let k = 0; k < 3; k++, at += 4) view.setInt32(at, triangles[t + k], true)
  }
  return data
}

function off(parts: Part[]) {
  const { positions, triangles, colors } = merged(parts, {})
  const color = colored(parts)
  const out = text()
  out.add(`${color ? 'COFF' : 'OFF'}\n${positions.length / 3} ${triangles.length / 3} 0`)
  for (let v = 0; v < positions.length / 3; v++) {
    const xyz = positions.slice(v * 3, v * 3 + 3).map(round).join(' ')
    out.add(color ? `${xyz} ${colors.slice(v * 3, v * 3 + 3).join(' ')} 255` : xyz)
  }
  for (let t = 0; t < triangles.length; t += 3) out.add(`3 ${triangles[t]} ${triangles[t + 1]} ${triangles[t + 2]}`)
  return out.bytes()
}

const hex = (c: Color) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`

function threemf(parts: Part[]) {
  const color = colored(parts)
  const palette = new Map<string, number>()
  const index = (c: Color) => {
    const key = hex(c)
    if (!palette.has(key)) palette.set(key, palette.size)
    return palette.get(key)!
  }
  const objects = text()
  parts.forEach((part, i) => {
    objects.add(`<object id="${i + 2}" type="model" name="${part.name.replace(/[<>&"]/g, '')}"><mesh><vertices>`)
    for (let v = 0; v < part.positions.length; v += 3)
      objects.add(`<vertex x="${round(part.positions[v])}" y="${round(part.positions[v + 1])}" z="${round(part.positions[v + 2])}"/>`)
    objects.add('</vertices><triangles>')
    for (let t = 0; t < part.triangles.length; t += 3) {
      const [a, b, c] = part.triangles.slice(t, t + 3)
      const paint = color ? ` pid="1" p1="${index(colorAt(part, a))}" p2="${index(colorAt(part, b))}" p3="${index(colorAt(part, c))}"` : ''
      objects.add(`<triangle v1="${a}" v2="${b}" v3="${c}"${paint}/>`)
    }
    objects.add('</triangles></mesh></object>')
  })
  // Several bodies become components of one object, so a slicer keeps them where they belong.
  const whole = parts.length > 1 ? parts.length + 2 : 2
  if (parts.length > 1)
    objects.add(`<object id="${whole}" type="model"><components>${parts.map((_, i) => `<component objectid="${i + 2}"/>`).join('')}</components></object>`)
  const colors = color ? `<m:colorgroup id="1">${[...palette.keys()].map((c) => `<m:color color="${c}"/>`).join('')}</m:colorgroup>` : ''
  const head = strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"><resources>${colors}`)
  const body = objects.bytes()
  const tail = strToU8(`</resources><build><item objectid="${whole}"/></build></model>`)
  const model = new Uint8Array(head.length + body.length + tail.length)
  model.set(head), model.set(body, head.length), model.set(tail, head.length + body.length)
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': model,
  })
}

// glTF colours are linear, everything else here is sRGB.
const linear = (c: number) => Math.round(255 * (c <= 10.31 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4))
const srgb = (c: number) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055))

// glTF is in metres with Y up. Models here are in millimetres with Z up.
function glb(parts: Part[], options: ModelOptions) {
  const buffers: Uint8Array[] = []
  const bufferViews: object[] = []
  const accessors: object[] = []
  let length = 0
  const accessor = (data: Float32Array | Uint32Array | Uint8Array, type: string, count: number, extra: object = {}) => {
    const bytes = new Uint8Array(data.buffer)
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length })
    buffers.push(bytes)
    length += bytes.length
    const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint32Array ? 5125 : 5121
    accessors.push({ bufferView: bufferViews.length - 1, componentType, count, type, ...extra })
    return accessors.length - 1
  }
  const color = colored(parts)
  const meshes = parts.map((source) => {
    const { part, normals } = withNormals(source, options.normals)
    const vertices = part.positions.length / 3
    const turn = (from: number[], scale: number) => {
      const out = new Float32Array(from.length)
      for (let i = 0; i < from.length; i += 3) out.set([from[i] * scale, from[i + 2] * scale, -from[i + 1] * scale], i)
      return out
    }
    const positions = turn(part.positions, 0.001)
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < positions.length; i++)
      (min[i % 3] = Math.min(min[i % 3], positions[i])), (max[i % 3] = Math.max(max[i % 3], positions[i]))
    const attributes: Record<string, number> = { POSITION: accessor(positions, 'VEC3', vertices, { min, max }) }
    if (normals) attributes.NORMAL = accessor(turn(normals, 1), 'VEC3', vertices)
    if (color) {
      const rgba = new Uint8Array(vertices * 4)
      for (let v = 0; v < vertices; v++) rgba.set([...colorAt(part, v).map(linear), 255], v * 4)
      attributes.COLOR_0 = accessor(rgba, 'VEC4', vertices, { normalized: true })
    }
    return { name: part.name, primitives: [{ attributes, indices: accessor(Uint32Array.from(part.triangles), 'SCALAR', part.triangles.length), material: 0 }] }
  })
  let json = JSON.stringify({
    asset: { version: '2.0', generator: 'Transformr' },
    scene: 0,
    scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes: parts.map((p, i) => ({ mesh: i, name: p.name })),
    meshes,
    materials: [{ pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.8 } }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  })
  json += ' '.repeat((4 - (strToU8(json).length % 4)) % 4)
  const header = strToU8(json)
  const data = new Uint8Array(12 + 8 + header.length + 8 + length)
  const view = new DataView(data.buffer)
  view.setUint32(0, 0x46546c67, true), view.setUint32(4, 2, true), view.setUint32(8, data.length, true)
  view.setUint32(12, header.length, true), view.setUint32(16, 0x4e4f534a, true), data.set(header, 20)
  view.setUint32(20 + header.length, length, true), view.setUint32(24 + header.length, 0x004e4942, true)
  let at = 28 + header.length
  for (const bytes of buffers) data.set(bytes, at), (at += bytes.length)
  return data
}

// ---------- reading ----------

/** Colours are written from 0 to 1 or from 0 to 255, and the files do not say which. */
const bytes = (colors: number[]) => (colors.some((c) => c > 1) ? colors : colors.map((c) => c * 255))

/** A mirrored body has its triangles walked backwards, which turns it inside out. `m` is its 3x3 matrix. */
const upright = (triangles: number[], m: number[]) =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0
    ? triangles.map((_, i) => triangles[i - (i % 3) + [0, 2, 1][i % 3]])
    : triangles

/** Files are untrusted: a triangle that points outside its vertices, or a number that is none, ends the reading. */
function checked(parts: Part[]): Part[] {
  const solid = parts.filter((p) => p.triangles.length)
  const level = (c: number) => Math.min(255, Math.max(0, Math.round(c))) || 0
  for (const part of solid) {
    const { positions, triangles, colors, color } = part
    const count = positions.length / 3
    if (!triangles.every((v) => Number.isInteger(v) && v >= 0 && v < count) || !positions.every(Number.isFinite)) fail()
    // Colours for only some of the vertices would end up on the wrong ones.
    part.colors = colors?.length === positions.length ? colors.map(level) : undefined
    part.color = color?.map(level) as Color | undefined
  }
  return solid.length ? solid : fail()
}

export function readModel(from: string, data: Uint8Array): Part[] {
  const read = { stl: readStl, obj: readObj, ply: readPly, off: readOff, '3mf': read3mf, glb: readGlb }[from]
  try {
    return checked(read!(data))
  } catch {
    return fail()
  }
}

/** STL repeats every corner: join the equal ones, so the result is one connected surface. */
function welder(name: string) {
  const part: Part = { name, positions: [], triangles: [] }
  const seen = new Map<string, number>()
  return {
    part,
    corner(x: number, y: number, z: number, color?: Color) {
      const key = `${x},${y},${z}${color ? `,${color}` : ''}`
      let v = seen.get(key)
      if (v === undefined) {
        v = part.positions.length / 3
        seen.set(key, v)
        part.positions.push(x, y, z)
        if (color) (part.colors ??= []).push(...color)
      }
      part.triangles.push(v)
    },
  }
}

function readStl(data: Uint8Array): Part[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const mesh = welder('model')
  // A binary file says how many triangles it has, and is exactly that long. Its header may start with "solid" too.
  if (data.length >= 84 && data.length === 84 + view.getUint32(80, true) * 50) {
    let hasColor = false
    for (let at = 84; at < data.length; at += 50) if (view.getUint16(at + 48, true) & 0x8000) hasColor = true
    for (let at = 84; at < data.length; at += 50) {
      const paint = view.getUint16(at + 48, true)
      const five = (shift: number) => Math.round((((paint >> shift) & 31) * 255) / 31)
      const color: Color | undefined = !hasColor ? undefined : paint & 0x8000 ? [five(10), five(5), five(0)] : [200, 200, 200]
      for (let c = 0; c < 3; c++) {
        const p = at + 12 + c * 12
        mesh.corner(view.getFloat32(p, true), view.getFloat32(p + 4, true), view.getFloat32(p + 8, true), color)
      }
    }
  } else {
    const corners = [...strFromU8(data).matchAll(/^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)/gim)]
    if (corners.length % 3) fail()
    for (const [, x, y, z] of corners) mesh.corner(Number(x), Number(y), Number(z))
  }
  return [mesh.part]
}

/** A polygon as a fan of triangles. */
const fan = (triangles: number[], corners: number[]) => {
  for (let i = 2; i < corners.length; i++) triangles.push(corners[0], corners[i - 1], corners[i])
}

function readObj(data: Uint8Array): Part[] {
  const positions: number[] = []
  const colors: number[] = []
  const groups: { name: string; faces: number[] }[] = [{ name: 'model', faces: [] }]
  for (const line of strFromU8(data).split('\n')) {
    const [key, ...rest] = line.trim().split(/\s+/)
    if (key === 'v') {
      positions.push(Number(rest[0]), Number(rest[1]), Number(rest[2]))
      if (rest.length >= 6) colors.push(...rest.slice(3, 6).map(Number))
    } else if (key === 'o' || key === 'g') groups.push({ name: rest.join(' ') || 'model', faces: [] })
    else if (key === 'f') {
      // A negative number counts back from the vertices read so far.
      fan(groups.at(-1)!.faces, rest.map((c) => {
        const n = parseInt(c, 10)
        return n < 0 ? positions.length / 3 + n : n - 1
      }))
    }
  }
  const color = colors.length === positions.length ? bytes(colors) : undefined
  return groups.filter((g) => g.faces.length).map(({ name, faces }) => {
    const part: Part = { name, positions: [], triangles: [], colors: color ? [] : undefined }
    const seen = new Map<number, number>()
    for (const v of faces) {
      if (!(v >= 0 && v < positions.length / 3)) fail()
      let own = seen.get(v)
      if (own === undefined) {
        seen.set(v, (own = part.positions.length / 3))
        part.positions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
        part.colors?.push(color![v * 3], color![v * 3 + 1], color![v * 3 + 2])
      }
      part.triangles.push(own)
    }
    return part
  })
}

const PLY_TYPES: Record<string, [size: number, get: string]> = {
  char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'],
  short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
  int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'],
  float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64'],
}

function readPly(data: Uint8Array): Part[] {
  const start = strFromU8(data.subarray(0, 65536), true)
  const end = start.match(/end_header\r?\n/) ?? fail()
  const header = start.slice(0, end.index).split(/\r?\n/).map((l) => l.trim().split(/\s+/))
  if (header[0][0] !== 'ply') fail()
  const format = header.find((l) => l[0] === 'format')![1]
  const elements: { name: string; count: number; properties: string[][] }[] = []
  for (const line of header) {
    if (line[0] === 'element') elements.push({ name: line[1], count: Number(line[2]), properties: [] })
    else if (line[0] === 'property') elements.at(-1)!.properties.push(line.slice(1))
  }
  let at = end.index! + end[0].length
  const words = format === 'ascii' ? strFromU8(data.subarray(at), true).split(/\s+/).filter(Boolean) : []
  let word = 0
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const little = format === 'binary_little_endian'
  const next = (type: string): number => {
    if (format === 'ascii') return word < words.length ? Number(words[word++]) : fail()
    const [size, get] = PLY_TYPES[type] ?? fail()
    const value = (view as unknown as Record<string, (at: number, little: boolean) => number>)[get].call(view, at, little)
    at += size
    return value
  }
  const part: Part = { name: 'model', positions: [], triangles: [] }
  for (const { name, count, properties } of elements) {
    // Every entry takes at least a byte, so a larger count is a lie that would only waste time.
    if (!(count >= 0 && count <= data.length) || !properties.length) fail()
    for (let i = 0; i < count; i++) {
      const values: Record<string, number> = {}
      for (const property of properties) {
        if (property[0] === 'list') {
          const length = next(property[1])
          if (!(length <= data.length)) fail()
          const list = Array.from({ length }, () => next(property[2]))
          if (name === 'face' && property[3].startsWith('vertex_ind')) fan(part.triangles, list)
        } else values[property[1]] = next(property[0])
      }
      if (name !== 'vertex') continue
      part.positions.push(values.x, values.y, values.z)
      if (values.red !== undefined) (part.colors ??= []).push(values.red, values.green, values.blue)
    }
    if (part.colors && properties.some(([type, key]) => key === 'red' && /float|double/.test(type))) part.colors = bytes(part.colors)
  }
  return [part]
}

function readOff(data: Uint8Array): Part[] {
  const lines = strFromU8(data).split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
  const magic = lines[0]?.match(/^(C?)OFF\b(.*)/) ?? fail()
  let row = 1
  const [vertices, faces] = (magic[2].trim() || lines[row++]).split(/\s+/).map(Number)
  const part: Part = { name: 'model', positions: [], triangles: [] }
  if (!(vertices >= 0 && faces >= 0 && vertices + faces <= lines.length)) fail()
  for (let v = 0; v < vertices; v++) {
    const n = lines[row++].split(/\s+/).map(Number)
    part.positions.push(n[0], n[1], n[2])
    if (magic[1]) (part.colors ??= []).push(...n.slice(3, 6))
  }
  if (part.colors) part.colors = bytes(part.colors)
  for (let f = 0; f < faces; f++) {
    const [count, ...rest] = lines[row++].split(/\s+/).map(Number)
    fan(part.triangles, rest.slice(0, count))
  }
  return [part]
}

const attributes = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]))
const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }
// 3MF transforms: three columns for the axes and one for the move, row by row.
type Matrix = number[]
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
const compose = (inner: Matrix, outer: Matrix): Matrix =>
  Array.from({ length: 12 }, (_, i) => {
    const [row, col] = [Math.floor(i / 3), i % 3]
    return inner[row * 3] * outer[col] + inner[row * 3 + 1] * outer[3 + col] + inner[row * 3 + 2] * outer[6 + col] + (row === 3 ? outer[9 + col] : 0)
  })

/** Gives each corner its colour. A vertex shared by two colours is split in two. */
function paint(part: Part, corners: (Color | undefined)[]) {
  const source = part.positions
  const seen = new Map<string, number>()
  const positions: number[] = []
  const colors: number[] = []
  part.triangles = part.triangles.map((v, i) => {
    const color = corners[i] ?? [200, 200, 200]
    const key = `${v},${color}`
    let own = seen.get(key)
    if (own === undefined) {
      seen.set(key, (own = positions.length / 3))
      if (!(v >= 0 && v * 3 < source.length)) fail()
      positions.push(source[v * 3], source[v * 3 + 1], source[v * 3 + 2])
      colors.push(...color)
    }
    return own
  })
  part.positions = positions
  part.colors = colors
}

function read3mf(data: Uint8Array): Part[] {
  const files = unzipSync(data, { filter: (f) => f.name.endsWith('.model') })
  type Body = { part?: Part; components: { key: string; matrix: Matrix }[] }
  const objects = new Map<string, Body>()
  const items: { key: string; matrix: Matrix }[] = []
  let scale = 1
  const matrix = (text?: string) => (text ? text.trim().split(/\s+/).map(Number) : IDENTITY)
  const path = (p: string) => p.replace(/^\//, '')
  // The root model first: it names the unit and the build.
  const names = Object.keys(files).sort((a, b) => Number(b.toLowerCase() === '3d/3dmodel.model') - Number(a.toLowerCase() === '3d/3dmodel.model'))
  for (const [index, file] of names.entries()) {
    const xml = strFromU8(files[file])
    if (!index) scale = UNITS[attributes(xml.match(/<model\b[^>]*>/)?.[0] ?? '').unit ?? 'millimeter'] ?? 1
    // Colours live in groups that triangles point into.
    const groups = new Map<string, Color[]>()
    for (const [, head, body] of xml.matchAll(/<(?:\w+:)?(?:colorgroup|basematerials)\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?(?:colorgroup|basematerials)>/g))
      groups.set(attributes(head).id, [...body.matchAll(/(?:display)?color\s*=\s*"#([0-9a-fA-F]{6})/g)]
        .map((m) => [0, 2, 4].map((at) => parseInt(m[1].slice(at, at + 2), 16)) as Color))
    for (const [, head, body] of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
      const { id, name, pid, pindex } = attributes(head)
      const object: Body = { components: [] }
      const part: Part = { name: name || 'model', positions: [], triangles: [] }
      for (const [tag] of body.matchAll(/<vertex\b[^>]*>/g)) {
        const a = attributes(tag)
        part.positions.push(Number(a.x), Number(a.y), Number(a.z))
      }
      const corners: (Color | undefined)[] = []
      for (const [tag] of body.matchAll(/<triangle\b[^>]*>/g)) {
        const a = attributes(tag)
        part.triangles.push(Number(a.v1), Number(a.v2), Number(a.v3))
        const group = groups.get(a.pid ?? pid)
        const first = a.p1 ?? pindex
        for (const p of [first, a.p2 ?? first, a.p3 ?? first]) corners.push(group?.[Number(p)])
      }
      if (corners.some(Boolean)) paint(part, corners)
      for (const [tag] of body.matchAll(/<component\b[^>]*>/g)) {
        const a = attributes(tag)
        object.components.push({ key: `${path(a['p:path'] ?? file)}#${a.objectid}`, matrix: matrix(a.transform) })
      }
      if (part.triangles.length) object.part = part
      objects.set(`${file}#${id}`, object)
    }
    if (!index)
      for (const [tag] of xml.matchAll(/<item\b[^>]*>/g)) {
        const a = attributes(tag)
        items.push({ key: `${path(a['p:path'] ?? file)}#${a.objectid}`, matrix: matrix(a.transform) })
      }
  }
  const parts: Part[] = []
  let size = 0
  const place = (key: string, at: Matrix, depth: number) => {
    const object = objects.get(key)
    if (!object) return
    // Components can multiply each other without end.
    if (depth > 16 || parts.length > 10_000 || size > 30_000_000) fail()
    if (object.part) {
      const source = object.part.positions
      size += source.length
      const positions: number[] = new Array(source.length)
      for (let i = 0; i < source.length; i += 3)
        for (let k = 0; k < 3; k++)
          positions[i + k] = (source[i] * at[k] + source[i + 1] * at[3 + k] + source[i + 2] * at[6 + k] + at[9 + k]) * scale
      parts.push({ ...object.part, positions, triangles: upright(object.part.triangles, at) })
    }
    for (const component of object.components) place(component.key, compose(component.matrix, at), depth + 1)
  }
  for (const item of items) place(item.key, item.matrix, 0)
  return parts
}

type Gltf = {
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; mode?: number; material?: number }[] }[]
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[]
  accessors: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[]
  bufferViews: { buffer?: number; byteOffset?: number; byteStride?: number }[]
}

// glTF matrices are 4x4, column by column.
const multiply = (a: number[], b: number[]) =>
  Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0))

function nodeMatrix({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }: NonNullable<Gltf['nodes']>[number]) {
  return matrix ?? [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ]
}

function readGlb(data: Uint8Array): Part[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67) fail()
  const length = view.getUint32(12, true)
  const gltf = JSON.parse(strFromU8(data.subarray(20, 20 + length))) as Gltf
  const bin = 28 + length
  const read = (index: number, color = false): { values: number[]; width: number } => {
    const a = gltf.accessors[index]
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] ?? fail()
    const [size, get, max] = ({ 5120: [1, 'getInt8', 127], 5122: [2, 'getInt16', 32767], 5121: [1, 'getUint8', 255], 5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 1], 5126: [4, 'getFloat32', 1] } as const)[a.componentType as 5121] ?? fail()
    const from = gltf.bufferViews[a.bufferView!]
    const stride = from.byteStride ?? size * width
    // Other buffers are separate files, or hold compressed data.
    if (from.buffer || !(a.count <= data.length)) fail()
    const values: number[] = []
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < width; k++) values.push((view[get] as (at: number, little: boolean) => number).call(view, bin + (from.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * stride + k * size, true))
    return { values: max > 1 && (a.normalized || color) ? values.map((v) => v / max) : values, width }
  }
  const parts: Part[] = []
  let visited = 0
  const visit = (index: number, parent: number[], depth: number) => {
    const node = gltf.nodes![index]
    if (depth > 64 || ++visited > 10_000) fail()
    const at = multiply(parent, nodeMatrix(node))
    const mesh = node.mesh === undefined ? undefined : gltf.meshes[node.mesh]
    for (const primitive of mesh?.primitives ?? []) {
      const mode = primitive.mode ?? 4
      // Points and lines have no surface.
      if (mode < 4) continue
      const source = read(primitive.attributes.POSITION).values
      const part: Part = { name: mesh!.name || 'model', positions: [], triangles: [] }
      for (let i = 0; i < source.length; i += 3) {
        const [x, y, z] = [0, 1, 2].map((k) => (source[i] * at[k] + source[i + 1] * at[4 + k] + source[i + 2] * at[8 + k] + at[12 + k]) * 1000)
        part.positions.push(x, -z, y)
      }
      let corners = primitive.indices === undefined ? source.flatMap((_, i) => (i % 3 ? [] : [i / 3])) : read(primitive.indices).values
      // Strips: every corner makes a triangle with the two before it, and every other one runs backwards.
      if (mode === 5) corners = corners.flatMap((v, i, all) => (i < 2 ? [] : i % 2 ? [all[i - 1], all[i - 2], v] : [all[i - 2], all[i - 1], v]))
      if (mode === 6) fan(part.triangles, corners)
      else part.triangles = corners
      part.triangles = upright(part.triangles, [at[0], at[1], at[2], at[4], at[5], at[6], at[8], at[9], at[10]])
      if (primitive.attributes.COLOR_0 !== undefined) {
        const { values, width } = read(primitive.attributes.COLOR_0, true)
        part.colors = []
        for (let i = 0; i < values.length; i += width) part.colors.push(srgb(values[i]), srgb(values[i + 1]), srgb(values[i + 2]))
      } else {
        const factor = gltf.materials?.[primitive.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor
        if (factor) part.color = [srgb(factor[0]), srgb(factor[1]), srgb(factor[2])]
      }
      parts.push(part)
    }
    for (const child of node.children ?? []) visit(child, at, depth + 1)
  }
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? gltf.nodes?.map((_, i) => i) ?? []
  for (const root of roots) visit(root, identity, 0)
  return parts
}

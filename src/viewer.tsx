// A small 3D preview: drag or use the arrow keys to turn the model, scroll or use + and - to zoom.
import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from './i18n'
import { faceNormal, readModel, type Part } from './model'
import { Sheet } from './sheet'

export type Model = { name: string; format: string; data: Blob }

const VERTEX = `attribute vec3 position; attribute vec3 normal; attribute vec3 color;
uniform mat3 turn; uniform vec2 scale; varying vec3 shade;
void main() {
  vec3 p = turn * position;
  // Lit from the front, a little from above and the left. Both sides, so open meshes do not turn black.
  shade = color * (0.3 + 0.7 * abs(dot(turn * normal, normalize(vec3(-0.3, 0.5, 1.0)))));
  gl_Position = vec4(p.xy * scale, -p.z * 0.5, 1.0);
}`
const FRAGMENT = `precision mediump float; varying vec3 shade; void main() { gl_FragColor = vec4(shade, 1.0); }`

/** Position, normal and colour of every corner, with the model centred and as large as a unit sphere. */
function corners(parts: Part[]) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const { positions } of parts)
    for (let i = 0; i < positions.length; i++)
      (min[i % 3] = Math.min(min[i % 3], positions[i])), (max[i % 3] = Math.max(max[i % 3], positions[i]))
  const centre = min.map((v, i) => (v + max[i]) / 2)
  const size = Math.hypot(...max.map((v, i) => v - min[i])) / 2 || 1
  const data = new Float32Array(parts.reduce((n, p) => n + p.triangles.length, 0) * 9)
  let at = 0
  for (const part of parts)
    for (let c = 0; c < part.triangles.length; c++) {
      const v = part.triangles[c]
      const normal = faceNormal(part, Math.floor(c / 3))
      for (let k = 0; k < 3; k++) {
        data[at + k] = (part.positions[v * 3 + k] - centre[k]) / size
        data[at + 3 + k] = normal[k]
        data[at + 6 + k] = (part.colors?.[v * 3 + k] ?? part.color?.[k] ?? [120, 160, 230][k]) / 255
      }
      at += 9
    }
  return { data, triangles: at / 27, size: max.map((v, i) => +(v - min[i]).toFixed(2)) }
}

function draw(canvas: HTMLCanvasElement, data: Float32Array) {
  const gl = canvas.getContext('webgl', { antialias: true })
  if (!gl) throw new Error(t('This browser cannot show 3D previews'))
  const program = gl.createProgram()!
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
  ;['position', 'normal', 'color'].forEach((name, i) => {
    const at = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 36, i * 12)
  })
  gl.enable(gl.DEPTH_TEST)
  const turn = gl.getUniformLocation(program, 'turn')
  const scale = gl.getUniformLocation(program, 'scale')
  // Seen from the front and above: model Z is up.
  let [yaw, pitch, zoom] = [-0.5, 0.9, 1]
  const render = () => {
    const ratio = devicePixelRatio
    canvas.width = canvas.clientWidth * ratio
    canvas.height = canvas.clientHeight * ratio
    gl.viewport(0, 0, canvas.width, canvas.height)
    const [a, b] = [Math.cos(yaw), Math.sin(yaw)]
    const [c, d] = [Math.cos(pitch), Math.sin(pitch)]
    // Around the model's Z axis first, then tipped towards the viewer. Columns of the matrix.
    gl.uniformMatrix3fv(turn, false, [a, b * c, -b * d, -b, a * c, -a * d, 0, d, c])
    const side = Math.min(canvas.width, canvas.height) * 0.95 * zoom
    gl.uniform2f(scale, side / canvas.width, side / canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 9)
  }
  const move = (x: number, y: number) => {
    yaw += x
    pitch = Math.min(Math.PI, Math.max(0, pitch - y))
    render()
  }
  const magnify = (by: number) => {
    zoom = Math.min(20, Math.max(0.2, zoom * by))
    render()
  }
  canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId)
  canvas.onpointermove = (e) => e.buttons && move(e.movementX / 120, e.movementY / 120)
  canvas.onwheel = (e) => (e.preventDefault(), magnify(Math.exp(-e.deltaY / 500)))
  canvas.onkeydown = (e) => {
    const action = ({
      ArrowLeft: () => move(-0.2, 0), ArrowRight: () => move(0.2, 0), ArrowUp: () => move(0, -0.2), ArrowDown: () => move(0, 0.2),
      '+': () => magnify(1.25), '=': () => magnify(1.25), '-': () => magnify(0.8),
    } as Record<string, () => void>)[e.key]
    if (action) e.preventDefault(), action()
  }
  const watch = new ResizeObserver(render)
  watch.observe(canvas)
  return () => (watch.disconnect(), gl.getExtension('WEBGL_lose_context')?.loseContext())
}

export function Viewer({ model, onClose }: { model: Model; onClose(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [info, setInfo] = useState(t('Loading the preview'))
  useEffect(() => {
    let close: (() => void) | undefined
    let closed = false
    // shortcut: reading happens on the page itself, so a huge model stalls it for a moment. Move it to a worker if that bites.
    model.data.arrayBuffer().then((buffer) => {
      if (closed) return
      const { data, triangles, size } = corners(readModel(model.format, new Uint8Array(buffer)))
      const counted = t('{count} triangles, {size}', { count: triangles.toLocaleString(), size: size.join(' × ') })
      setInfo(counted)
      // Without a graphics card there may be no WebGL: say so, and still tell what the model holds.
      try {
        close = draw(canvas.current!, data)
      } catch (e) {
        setInfo(`${counted}. ${(e as Error).message}`)
      }
    }).catch((e: Error) => setInfo(t(e.message)))
    return () => {
      closed = true
      close?.()
    }
  }, [model])

  return (
    <Sheet title={model.name} onClose={onClose}>
      <canvas ref={canvas} class="viewer" tabIndex={0} aria-label={t('3D preview. Arrow keys turn it, plus and minus zoom.')} />
      <p class="license" role="status">{info}</p>
    </Sheet>
  )
}

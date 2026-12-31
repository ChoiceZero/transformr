import { t } from './i18n.ts'
/** Flattens SVG shapes into DXF polylines. The browser does the curve maths. */
export function svgToDxf(source: string): string {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement as Element
  if (!(svg instanceof SVGSVGElement)) throw new Error(t('This SVG could not be read'))
  // The drawing has to be in the page to be measured, so drop everything that could run or load, and all that is not SVG.
  for (const el of svg.querySelectorAll('*'))
    if (!(el instanceof SVGElement) || el.matches('script,foreignObject,image,style,animate,set,animateTransform,animateMotion')) el.remove()
  for (const el of [svg, ...svg.querySelectorAll('*')])
    for (const { name, value } of [...el.attributes])
      if (/^on|^style$/i.test(name) || (/href$/i.test(name) && !value.startsWith('#'))) el.removeAttribute(name)
  // In the corner of the window, so screen positions are drawing positions.
  svg.setAttribute('style', 'position:fixed;left:0;top:0;visibility:hidden')
  const box = svg.viewBox.baseVal
  if (box?.width) svg.setAttribute('width', String(box.width)), svg.setAttribute('height', String(box.height))
  const host = document.body.appendChild(document.importNode(svg, true))
  try {
    expandUses(host)
    const height = host.viewBox.baseVal?.height || host.height.baseVal.value
    const lines = ['0', 'SECTION', '2', 'ENTITIES']
    for (const shape of host.querySelectorAll<SVGGeometryElement>('path,rect,circle,ellipse,line,polyline,polygon')) {
      if (shape.closest('defs,clipPath,mask,symbol,pattern,marker')) continue
      const matrix = shape.getScreenCTM()
      if (!matrix) continue
      for (const outline of shape.localName === 'path' ? subpaths(shape) : [shape]) {
        const length = outline.getTotalLength()
        if (!length) continue
        const count = Math.min(4000, Math.max(24, Math.ceil(length)))
        lines.push('0', 'POLYLINE', '8', '0', '66', '1', '70', '0')
        for (let i = 0; i <= count; i++) {
          const p = outline.getPointAtLength((length * i) / count).matrixTransform(matrix)
          lines.push('0', 'VERTEX', '8', '0', '10', p.x.toFixed(4), '20', (height - p.y).toFixed(4), '30', '0')
        }
        lines.push('0', 'SEQEND')
      }
    }
    if (lines.length === 4) throw new Error(t('This SVG has no outlines to export'))
    return [...lines, '0', 'ENDSEC', '0', 'EOF', ''].join('\n')
  } finally {
    host.remove()
  }
}

/** Replaces every <use> with a copy of what it points to, because shapes inside a <use> cannot be measured. */
function expandUses(host: SVGSVGElement) {
  const create = (name: string) => document.createElementNS('http://www.w3.org/2000/svg', name)
  for (let count = 0, use: SVGUseElement | null; (use = host.querySelector('use')); count++) {
    // References can multiply without end, or point at each other.
    if (count === 5000 || host.querySelectorAll('*').length > 100_000) throw new Error(t('This SVG repeats too many shapes'))
    const target = host.querySelector(`[id="${CSS.escape(use.href.baseVal.slice(1))}"]`)
    const group = create('g')
    group.id = use.id
    group.setAttribute('transform', `${use.getAttribute('transform') ?? ''} translate(${use.x.baseVal.value} ${use.y.baseVal.value})`)
    if (target && !target.contains(use)) {
      let copy = target.cloneNode(true) as Element
      if (/^(symbol|svg)$/.test(copy.localName)) {
        const view = create('svg')
        for (const { name, value } of copy.attributes) if (name !== 'id') view.setAttribute(name, value)
        for (const name of ['width', 'height']) if (use.hasAttribute(name)) view.setAttribute(name, use.getAttribute(name)!)
        view.append(...copy.childNodes)
        copy = view
      }
      copy.removeAttribute('id')
      group.append(copy)
    }
    use.replaceWith(group)
  }
}

/** One path per subpath, so separate strokes stay separate. */
function subpaths(shape: SVGGeometryElement): SVGGeometryElement[] {
  const paths: SVGGeometryElement[] = []
  let [x, y] = [0, 0]
  for (const part of (shape.getAttribute('d') ?? '').split(/(?=[Mm])/)) {
    const move = part.match(/^([Mm])[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)[\s,]*/i)
    if (!move) continue
    const relative = move[1] === 'm'
    x = Number(move[2]) + (relative ? x : 0)
    y = Number(move[3]) + (relative ? y : 0)
    const rest = part.slice(move[0].length)
    const path = shape.cloneNode() as SVGGeometryElement
    // Numbers right after a move are lines.
    path.setAttribute('d', `M${x} ${y}${/^[a-z]/i.test(rest) ? '' : relative ? 'l' : 'L'}${rest}`)
    paths.push(path)
    const length = path.getTotalLength()
    // A relative move starts from where the last subpath ended.
    if (length) ({ x, y } = path.getPointAtLength(length))
  }
  return paths
}

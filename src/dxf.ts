/** Flattens SVG shapes into DXF polylines. The browser does the curve maths. */
export function svgToDxf(source: string): string {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement as unknown as SVGSVGElement
  if (svg.localName !== 'svg') throw new Error('This SVG could not be read')
  // The drawing has to be in the page to be measured, so drop everything that could run or load.
  for (const el of svg.querySelectorAll('script,foreignObject,image,style,animate,set,animateTransform,animateMotion')) el.remove()
  for (const el of [svg, ...svg.querySelectorAll('*')])
    for (const { name } of [...el.attributes]) if (/^on|href$|^style$/i.test(name)) el.removeAttribute(name)
  svg.setAttribute('style', 'position:absolute;visibility:hidden')
  const box = svg.viewBox.baseVal
  if (box?.width) svg.setAttribute('width', String(box.width)), svg.setAttribute('height', String(box.height))
  const host = document.body.appendChild(document.importNode(svg, true))
  try {
    const height = host.viewBox.baseVal?.height || host.height.baseVal.value
    const lines = ['0', 'SECTION', '2', 'ENTITIES']
    for (const shape of host.querySelectorAll<SVGGeometryElement>('path,rect,circle,ellipse,line,polyline,polygon')) {
      if (shape.closest('defs,clipPath,mask,symbol,pattern,marker')) continue
      const length = shape.getTotalLength()
      const matrix = shape.getCTM()
      if (!length || !matrix) continue
      const step = length / Math.min(4000, Math.max(24, Math.ceil(length)))
      let line: DOMPoint[] = []
      const flush = () => {
        if (line.length > 1) {
          lines.push('0', 'POLYLINE', '8', '0', '66', '1', '70', '0')
          for (const p of line)
            lines.push('0', 'VERTEX', '8', '0', '10', p.x.toFixed(4), '20', (height - p.y).toFixed(4), '30', '0')
          lines.push('0', 'SEQEND')
        }
        line = []
      }
      let last: DOMPoint | undefined
      for (let i = 0; i * step <= length + step / 2; i++) {
        const point = shape.getPointAtLength(Math.min(i * step, length))
        // Points one step apart along a line cannot be further away than that: a gap starts a new subpath.
        if (last && Math.hypot(point.x - last.x, point.y - last.y) > step * 1.01) flush()
        last = point
        line.push(point.matrixTransform(matrix))
      }
      flush()
    }
    if (lines.length === 4) throw new Error('This SVG has no outlines to export')
    return [...lines, '0', 'ENDSEC', '0', 'EOF', ''].join('\n')
  } finally {
    host.remove()
  }
}

import { LANGUAGES } from './convert'
import { LOSSY } from './ffmpeg-args'
import { canOcr, CATEGORIES, route } from './formats'
import { t } from './i18n'
import { MODELS } from './model'
import type { Options } from './types'

type Field =
  | { key: keyof Options; label: string; type: 'select'; choices: [value: string, label: string][] }
  | { key: keyof Options; label: string; type: 'text' | 'number' | 'password'; placeholder: string; decimal?: boolean }
  | { key: keyof Options; label: string; type: 'toggle' | 'color' | 'file' }

const same = (...values: string[]) => values.map((v) => [v, v] as [string, string])
const select = (key: keyof Options, label: string, first: string, ...choices: [string, string][]): Field =>
  ({ key, label, type: 'select', choices: [['', first], ...choices] })
const time = (key: 'start' | 'end', label: string, placeholder: string): Field => ({ key, label, type: 'text', placeholder })

const ROTATE = select('rotate', 'Rotate', 'None', ['90', '90° right'], ['180', '180°'], ['270', '90° left'])
const FLIP = select('flip', 'Flip', 'None', ['horizontal', 'Horizontal'], ['vertical', 'Vertical'])

// These encoders reject every other rate.
const RATES: Record<string, string[]> = {
  opus: ['48000', '16000'], ac3: ['48000', '44100'], ra: ['48000', '44100'],
}

const toggle = (key: keyof Options, label: string): Field => ({ key, label, type: 'toggle' })
const decimal = (key: keyof Options, label: string, placeholder: string): Field =>
  ({ key, label, type: 'number', placeholder, decimal: true })

/** Settings for turning a picture into a 3D model. */
function reliefFields(options: Options): Field[] {
  const { shapeType = '', edges, keepColors } = options
  const litho = shapeType === 'lithophane'
  const cutter = shapeType === 'cutter'
  const extrude = !shapeType
  const colorLayers = litho && !!options.colorLayers
  // Outlines are only traced for straight extrusions and cookie cutters.
  const traced = cutter || (extrude && !edges && !keepColors)
  // Defaults are set in millimetres: show them in the chosen unit.
  const mm = (value: number) => String(+(value / { '': 1, cm: 10, in: 25.4 }[options.units ?? '']).toFixed(3))
  return [
    select('shapeType', 'Model type', 'Extrude', ['heightmap', 'Heightmap'], ['lithophane', 'Lithophane'], ['cutter', 'Cookie cutter']),
    select('detail', 'Detail', 'Medium', ['low', 'Low'], ['high', 'High']),
    select('units', 'Units', 'Millimeters', ['cm', 'Centimeters'], ['in', 'Inches']),
    decimal('modelWidth', 'Model width', mm(100)),
    decimal('modelHeight', 'Model height', 'Automatic'),
    decimal('depth', litho ? 'Maximum thickness' : 'Depth', mm(litho ? 3 : cutter ? 12 : 10)),
    ...(litho ? [
      select('shape', 'Shape', 'Flat', ['arc', 'Arc'], ['cylinder', 'Cylinder'], ['sphere', 'Sphere']),
      ...(options.shape === 'arc' ? [decimal('angle', 'Arc angle', '90')] : []),
      decimal('minThickness', 'Minimum thickness', mm(0.8)),
      toggle('colorLayers', 'Color layers (CMY)'),
      ...(colorLayers
        ? [decimal('layerHeight', 'Layer height', mm(0.1)), decimal('layerMax', 'Maximum color thickness', mm(0.5)), decimal('base', 'Base thickness', mm(0.4))]
        : []),
    ] : []),
    ...(cutter ? [decimal('wall', 'Wall thickness', mm(0.8))] : []),
    ...(!litho && !cutter ? [
      decimal('base', 'Base thickness', shapeType === 'heightmap' ? mm(1) : '0'),
      select('baseType', 'Base shape', 'Rectangle', ['outline', 'Outline']),
      ...(options.baseType ? [decimal('baseMargin', 'Base margin', '0')] : []),
      toggle('loop', 'Keyring loop'),
      select('edges', 'Edges', 'Flat', ['fillet', 'Fillet'], ['chamfer', 'Chamfer']),
      ...(edges ? [decimal('edgeSize', 'Edge size', mm(1))] : []),
    ] : []),
    toggle('removeBackground', 'Remove background'),
    ...(options.removeBackground ? [
      select('background', 'Background color', 'Automatic', ['custom', 'Custom']),
      ...(options.background ? [{ key: 'backgroundColor', label: 'Color', type: 'color' } as Field] : []),
      decimal('tolerance', 'Tolerance', '10'),
    ] : []),
    select('transparency', 'Transparent areas', 'Leave out', ['black', 'Black'], ['white', 'White']),
    select('colorMode', 'Grayscale from', 'Luminance', ['average', 'Average'], ['lightness', 'Lightness'],
      ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['alpha', 'Transparency']),
    toggle('invert', 'Invert'),
    toggle('mirror', 'Mirror'),
    ...(!cutter ? [
      select('curve', 'Depth curve', 'Linear', ['ease-in', 'Ease in'], ['ease-out', 'Ease out'], ['s-curve', 'S-curve']),
      { key: 'depthMap', label: 'Depth map', type: 'text', placeholder: '0:0, 255:100' } as Field,
      decimal('smoothing', 'Smoothing', '0'),
    ] : []),
    ...(extrude ? [toggle('sameHeight', 'Same height'), decimal('mergeColors', 'Merge similar colors', '10')] : []),
    ...(traced ? [decimal('simplify', 'Outline simplification', '0.6'), decimal('snap', 'Snap points', '0'), decimal('minArea', 'Remove small parts', '4')] : []),
    ...(!cutter && !colorLayers ? [toggle('keepColors', 'Keep colors')] : []),
    ...(keepColors && !cutter && !colorLayers ? [{ key: 'overlay', label: 'Color overlay', type: 'file' } as Field] : []),
  ]
}

/** The settings that make a difference for this conversion. */
export function fieldsFor(from: string, to: string, options: Options): Field[] {
  const engines = new Set(route(from, to, options.ocr)?.map((s) => s.engine))
  const fields: Field[] = []
  if (engines.has('ffmpeg')) {
    const audio = CATEGORIES.Audio.includes(to)
    if (!audio) {
      if (!['gif', 'apng'].includes(to))
        fields.push(
          select('quality', 'Quality', 'Automatic', ['high', 'High'], ['medium', 'Medium'], ['low', 'Low, small file']),
        )
      if (['mp4', 'mkv', 'mov', 'm4v'].includes(to)) fields.push(select('codec', 'Codec', 'Automatic', ['h264', 'H.264'], ['mpeg4', 'MPEG-4']))
      if (to === 'webm') fields.push(select('codec', 'Codec', 'VP8, faster', ['vp9', 'VP9, smaller']))
      fields.push(
        select('resolution', 'Resolution', 'Original', ...['2160', '1440', '1080', '720', '480', '360', '240'].map((v) => [v, `${v}p`] as [string, string])),
        select('aspect', 'Aspect ratio', 'Original', ...same('16:9', '4:3', '1:1', '9:16', '21:9')),
        select('fps', 'Frame rate', 'Original', ...same('60', '30', '25', '24', '15', '10')),
        ROTATE, FLIP,
      )
    } else {
      if (LOSSY.includes(to)) fields.push(
        select('bitrate', 'Bitrate', 'Automatic', ...['320', '256', '192', '128', '96', '64'].map((v) => [v, `${v} kbps`] as [string, string])),
      )
      // Asterisk's SLN is always 8 kHz mono.
      if (to !== 'sln') fields.push(
        select('sampleRate', 'Sample rate', 'Original', ...same(...(RATES[to] ?? ['48000', '44100', '22050', '16000']))),
        select('channels', 'Channels', 'Original', ['1', 'Mono'], ['2', 'Stereo']),
      )
    }
    fields.push(time('start', 'Start at', '0:00'), time('end', 'End at', '1:30'))
    if (!audio && !['gif', 'apng'].includes(to)) fields.push({ key: 'mute', label: 'Remove sound', type: 'toggle' })
  }
  if (engines.has('mupdf')) {
    fields.push({ key: 'pages', label: 'Pages', type: 'text', placeholder: 'All, or 1-3, 7' })
    if (engines.has('ocr') || !['html', 'txt', 'svg', 'pdf'].includes(to))
      fields.push(select('dpi', 'Resolution', '150 DPI', ['72', '72 DPI'], ['300', '300 DPI'], ['600', '600 DPI']))
  }
  if (engines.has('relief')) fields.push(...reliefFields(options))
  if (to === 'stl') fields.push(
    select('stlFormat', 'STL format', 'Binary', ['ascii', 'Text (ASCII)'], ['color', 'Binary with colors']),
    select('normals', 'Normals', 'Per face', ['none', 'None']),
  )
  else if (['obj', 'ply', 'glb'].includes(to))
    fields.push(select('normals', 'Normals', 'None', ['face', 'Per face'], ['vertex', 'Smooth']))
  // A picture on its way to a model keeps its own size: the model has a width and height of its own.
  if ((engines.has('magick') || engines.has('svg')) && !MODELS.includes(to)) {
    fields.push(
      { key: 'width', label: 'Width', type: 'number', placeholder: 'Automatic' },
      { key: 'height', label: 'Height', type: 'number', placeholder: 'Automatic' },
    )
    if (engines.has('magick')) {
      if (['jpg', 'jfif', 'webp', 'avif', 'jxl', 'jp2', 'pdf'].includes(to))
        fields.push(select('imageQuality', 'Quality', 'Automatic', ['95', 'High'], ['80', 'Medium'], ['50', 'Low, small file']))
      fields.push(ROTATE, FLIP,
        { key: 'grayscale', label: 'Grayscale', type: 'toggle' },
        { key: 'strip', label: 'Remove metadata', type: 'toggle' })
    }
  }
  if (canOcr(from, to)) fields.push({ key: 'ocr', label: 'Read text from images', type: 'toggle' })
  if (engines.has('ocr')) fields.push(select('language', 'Text language', 'English', ...Object.entries(LANGUAGES).slice(1)))
  if (engines.has('sevenzip') || (engines.has('mupdf') && from === 'pdf') || engines.has('office'))
    fields.push({ key: 'password', label: 'File password', type: 'password', placeholder: 'If it has one' })
  return fields
}

/** The chosen settings that still apply after the output format changed. */
export function keepValid(from: string, to: string, options: Options): Options {
  const valid = fieldsFor(from, to, options).filter((field) =>
    options[field.key] && (field.type !== 'select' || field.choices.some(([value]) => value === options[field.key])))
  return Object.fromEntries(valid.map(({ key }) => [key, options[key]]))
}

export function OptionsPanel({ id, from, to, options, onChange }: {
  id: number; from: string; to: string; options: Options; onChange: (options: Options) => void
}) {
  return (
    <div class="options">
      {fieldsFor(from, to, options).map((field) => {
        const name = `${id}-${field.key}`
        const set = (value: string | boolean | Blob | undefined) => onChange({ ...options, [field.key]: value || undefined })
        const value = (options[field.key] as string) ?? ''
        if (field.type === 'toggle')
          return (
            <label class="toggle" key={field.key}>
              <input type="checkbox" checked={!!options[field.key]} onChange={(e) => set(e.currentTarget.checked)} />
              {t(field.label)}
            </label>
          )
        return (
          <div class="field" key={field.key}>
            <label for={name}>{t(field.label)}</label>
            {field.type === 'select' ? (
              <select id={name} value={value} onChange={(e) => set(e.currentTarget.value)}>
                {field.choices.map(([v, label]) => <option key={v} value={v}>{t(label)}</option>)}
              </select>
            ) : field.type === 'color' ? (
              <input id={name} type="color" value={value || '#ffffff'} onInput={(e) => set(e.currentTarget.value)} />
            ) : field.type === 'file' ? (
              <>
                <input id={name} type="file" accept="image/*" onChange={(e) => set(e.currentTarget.files?.[0])} />
                {options.overlay && <small>{(options.overlay as File).name}</small>}
              </>
            ) : (
              <input id={name} {...({ type: field.type, ...('decimal' in field && field.decimal ? { min: 0, step: 'any' } : { min: 1, max: 20000 }) } as object)}
                value={value} placeholder={'placeholder' in field ? t(field.placeholder) : ''} autocomplete="off" onInput={(e) => set(e.currentTarget.value)} />
            )}
          </div>
        )
      })}
    </div>
  )
}

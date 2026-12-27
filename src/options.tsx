import { LANGUAGES } from './convert'
import { LOSSY } from './ffmpeg-args'
import { canOcr, CATEGORIES, route } from './formats'
import { t } from './i18n'
import type { Options } from './types'

type Field =
  | { key: keyof Options; label: string; type: 'select'; choices: [value: string, label: string][] }
  | { key: keyof Options; label: string; type: 'text' | 'number' | 'password'; placeholder: string }
  | { key: keyof Options; label: string; type: 'toggle' }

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
  if (engines.has('magick') || engines.has('svg')) {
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
  const valid = fieldsFor(from, to, options).filter(({ key, ...field }) =>
    options[key] && (field.type !== 'select' || field.choices.some(([value]) => value === options[key])))
  return Object.fromEntries(valid.map(({ key }) => [key, options[key]]))
}

export function OptionsPanel({ id, from, to, options, onChange }: {
  id: number; from: string; to: string; options: Options; onChange: (options: Options) => void
}) {
  return (
    <div class="options">
      {fieldsFor(from, to, options).map((field) => {
        const name = `${id}-${field.key}`
        const set = (value: string | boolean) => onChange({ ...options, [field.key]: value || undefined })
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
            ) : (
              <input id={name} {...({ type: field.type, min: 1, max: 20000 } as object)} value={value} placeholder={t(field.placeholder)}
                autocomplete="off" onInput={(e) => set(e.currentTarget.value)} />
            )}
          </div>
        )
      })}
    </div>
  )
}

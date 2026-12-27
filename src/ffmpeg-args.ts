import type { Options } from './types'

const AUDIO: Record<string, string> = {
  mp3: '-c:a libmp3lame', wav: '-c:a pcm_s16le', flac: '-c:a flac', ogg: '-c:a libvorbis', oga: '-c:a libvorbis -f ogg',
  opus: '-c:a libopus', aac: '-c:a aac -f adts', m4a: '-c:a aac -f ipod', m4r: '-c:a aac -f ipod', aiff: '-c:a pcm_s16be',
  wma: '-c:a wmav2 -f asf', ac3: '-c:a ac3', mp2: '-c:a mp2', au: '-c:a pcm_s16be -f au', snd: '-c:a pcm_s16be -f au',
  caf: '-c:a pcm_s16le', voc: '-c:a pcm_s16le', w64: '-c:a pcm_s16le', wv: '-c:a wavpack', tta: '-c:a tta',
  dts: '-c:a dca -strict -2', ra: '-c:a ac3 -f rm', sln: '-ar 8000 -ac 1 -f s16le', ircam: '-c:a pcm_s16le -f ircam',
}
// Formats whose encoders accept a bitrate.
export const LOSSY = ['mp3', 'ogg', 'oga', 'opus', 'aac', 'm4a', 'm4r', 'wma', 'ac3', 'mp2', 'ra']

const H264 = ['mp4', 'mov', 'mkv', 'm4v', 'f4v', 'flv', 'ts', 'mts', 'm2ts', '3gp', '3g2']
const FORMAT: Record<string, string> = {
  m4v: 'mp4', f4v: 'mp4', mts: 'mpegts', m2ts: 'mpegts', ts: 'mpegts', divx: 'avi', xvid: 'avi', wmv: 'asf', vob: 'vob',
  m2v: 'mpeg2video', mjpeg: 'mjpeg', mkv: 'matroska', mpg: 'mpeg', mpeg: 'mpeg', ogv: 'ogg', h264: 'h264',
}

function videoCodec(to: string, options: Options): string {
  const quality = options.quality ?? 'medium'
  const crf = { high: 18, medium: 23, low: 30 }[quality]
  const q = { high: 2, medium: 5, low: 10 }[quality]
  const codec = options.codec || (H264.includes(to) || to === 'h264' ? 'h264' : to === 'webm' ? 'vp8' : '')
  if (codec === 'h264') return `-c:v libx264 -preset veryfast -crf ${crf} -pix_fmt yuv420p`
  if (codec === 'vp9') return `-c:v libvpx-vp9 -crf ${crf + 8} -b:v 0 -deadline realtime -cpu-used 6 -row-mt 1 -pix_fmt yuv420p`
  if (codec === 'vp8') return `-c:v libvpx -crf ${crf - 12} -b:v ${{ high: 6, medium: 2, low: 1 }[quality]}M -deadline realtime -cpu-used 5 -pix_fmt yuv420p`
  if (to === 'apng') return '-c:v apng -plays 0 -f apng'
  if (codec === 'mpeg4') return `-c:v mpeg4 -q:v ${q}`
  switch (to) {
    case 'ogv': return `-c:v libtheora -q:v ${{ high: 9, medium: 7, low: 4 }[quality]}`
    case 'wmv': case 'asf': return `-c:v wmv2 -q:v ${q}`
    case 'mpg': case 'mpeg': case 'vob': case 'm2v': case 'mxf': case 'wtv':
      return `-c:v mpeg2video -q:v ${q} -pix_fmt yuv420p`
    case 'mjpeg': return `-c:v mjpeg -q:v ${q} -pix_fmt yuvj420p`
    case 'swf': return `-c:v flv -q:v ${q}`
    case 'rm': return `-c:v rv20 -q:v ${q}`
    case 'xvid': return `-c:v mpeg4 -vtag XVID -q:v ${q}`
    case 'divx': return `-c:v mpeg4 -vtag DIVX -q:v ${q}`
    default: return `-c:v mpeg4 -q:v ${q}`
  }
}

function videoAudio(to: string): string {
  if (['mjpeg', 'm2v', 'h264', 'gif', 'apng'].includes(to)) return '-an'
  if (['webm'].includes(to)) return '-c:a libopus'
  if (to === 'ogv') return '-c:a libvorbis'
  if (['wmv', 'asf'].includes(to)) return '-c:a wmav2'
  if (['mpg', 'mpeg', 'wtv'].includes(to)) return '-c:a mp2'
  if (['vob', 'rm'].includes(to)) return '-c:a ac3'
  if (to === 'mxf') return '-c:a pcm_s16le -ar 48000'
  if (['avi', 'divx', 'xvid', 'swf', 'flv'].includes(to)) return '-c:a libmp3lame -ar 44100'
  return '-c:a aac'
}

function filters(to: string, options: Options): string[] {
  const chain: string[] = []
  if (options.rotate) chain.push({ 90: 'transpose=1', 180: 'hflip,vflip', 270: 'transpose=2' }[options.rotate])
  if (options.flip) chain.push(options.flip === 'horizontal' ? 'hflip' : 'vflip')
  if (options.resolution) chain.push(`scale=-2:${options.resolution}`)
  if (options.aspect) {
    // Letterbox instead of stretching, so nothing is distorted or cropped.
    const ratio = options.aspect.replace(':', '/')
    chain.push(`pad='max(iw,ih*${ratio})':'max(ih,iw/(${ratio}))':(ow-iw)/2:(oh-ih)/2`, 'setsar=1')
  }
  if (options.fps) chain.push(`fps=${options.fps}`)
  if (to === 'gif') {
    if (!options.fps) chain.push('fps=12')
    if (!options.resolution) chain.push(`scale='min(640,iw)':-1:flags=lanczos`)
    chain.push('split[a][b];[a]palettegen[p];[b][p]paletteuse')
  } else {
    if (to === 'rm') chain.push('scale=trunc(iw/16)*16:trunc(ih/16)*16')
    // Most video encoders reject odd dimensions.
    else chain.push('scale=trunc(iw/2)*2:trunc(ih/2)*2')
  }
  return chain
}

/** FFmpeg arguments between the input and the output file. `codecs` are the source's stream codecs. */
export function ffmpegArgs(to: string, options: Options, codecs: string[] = []): string[] {
  const args: string[] = []
  if (options.start) args.push('-ss', options.start)
  if (options.end) args.push('-to', options.end)

  if (AUDIO[to]) {
    args.push('-map', '0:a:0', ...AUDIO[to].split(' '))
    if (options.bitrate && LOSSY.includes(to)) args.push('-b:a', `${options.bitrate}k`)
    if (options.sampleRate && to !== 'sln') args.push('-ar', options.sampleRate)
    if (options.channels && to !== 'sln') args.push('-ac', options.channels)
    return args
  }

  const edited = ['quality', 'codec', 'resolution', 'aspect', 'fps', 'rotate', 'flip', 'mute', 'start', 'end', 'bitrate']
    .some((key) => options[key as keyof Options])
  // Same codecs, new container: copy the streams. Instant, and nothing is lost.
  if (!edited && ['mp4', 'mov', 'mkv', 'm4v'].includes(to) && codecs.length && codecs.every((c) => ['h264', 'aac', 'mp3'].includes(c)))
    return ['-c', 'copy', '-movflags', '+faststart', '-f', FORMAT[to] ?? to]

  args.push('-map', '0:v:0', '-map', '0:a:0?', '-sn', '-filter_complex_threads', '1', '-vf', filters(to, options).join(','))
  if (to !== 'gif') args.push(...videoCodec(to, options).split(' '))
  const audio = options.mute ? '-an' : videoAudio(to)
  args.push(...audio.split(' '))
  if (options.bitrate && audio !== '-an' && to !== 'mxf') args.push('-b:a', `${options.bitrate}k`)
  // These containers only allow a few frame rates.
  if (!options.fps && ['mpg', 'mpeg', 'vob', 'm2v', 'mxf', 'wtv'].includes(to)) args.push('-r', '25')
  if (['mp4', 'mov', 'm4v'].includes(to)) args.push('-movflags', '+faststart')
  if (FORMAT[to]) args.push('-f', FORMAT[to])
  return args
}

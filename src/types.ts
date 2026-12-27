export type Doc = { name: string; data: Blob }

export type Options = {
  // Video and audio
  quality?: 'high' | 'medium' | 'low'
  codec?: string
  resolution?: string
  aspect?: string
  fps?: string
  start?: string
  end?: string
  mute?: boolean
  bitrate?: string
  sampleRate?: string
  channels?: string
  // Video and images
  rotate?: '90' | '180' | '270'
  flip?: 'horizontal' | 'vertical'
  // Images
  imageQuality?: string
  width?: string
  height?: string
  grayscale?: boolean
  strip?: boolean
  // Documents
  dpi?: string
  pages?: string
  password?: string
  ocr?: boolean
  language?: string
}

export type WorkerJob = { id: number; engine: string; from: string; to: string; docs: Doc[]; options: Options; locale: string }
export type WorkerReply =
  | { id: number; type: 'progress'; message: string; ratio?: number }
  | { id: number; type: 'done'; docs: Doc[] }
  | { id: number; type: 'error'; message: string }

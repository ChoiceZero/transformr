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
  // 3D models
  shapeType?: 'heightmap' | 'lithophane' | 'cutter'
  units?: 'cm' | 'in'
  modelWidth?: string
  modelHeight?: string
  depth?: string
  detail?: 'low' | 'high'
  base?: string
  baseType?: 'outline'
  baseMargin?: string
  loop?: boolean
  wall?: string
  shape?: 'arc' | 'cylinder' | 'sphere'
  angle?: string
  minThickness?: string
  colorLayers?: boolean
  layerHeight?: string
  layerMax?: string
  mirror?: boolean
  invert?: boolean
  sameHeight?: boolean
  curve?: 'ease-in' | 'ease-out' | 's-curve'
  depthMap?: string
  colorMode?: string
  transparency?: 'black' | 'white'
  removeBackground?: boolean
  background?: 'custom'
  backgroundColor?: string
  tolerance?: string
  smoothing?: string
  mergeColors?: string
  minArea?: string
  snap?: string
  simplify?: string
  edges?: 'fillet' | 'chamfer'
  edgeSize?: string
  keepColors?: boolean
  overlay?: Blob
  stlFormat?: 'ascii' | 'color'
  normals?: 'none' | 'face' | 'vertex'
}

export type WorkerJob = { id: number; engine: string; from: string; to: string; docs: Doc[]; options: Options; locale: string }
export type WorkerReply =
  | { id: number; type: 'progress'; message: string; ratio?: number }
  | { id: number; type: 'done'; docs: Doc[] }
  | { id: number; type: 'error'; message: string }

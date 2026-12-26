declare module 'imagetracerjs' {
  const tracer: { imagedataToSVG(image: ImageData, options: Record<string, unknown>): string }
  export default tracer
}
declare module 'foliate-js/mobi.js' {
  export class MOBI {
    constructor(options: { unzlib(data: Uint8Array): Uint8Array })
    open(file: File): Promise<{ metadata?: { title?: string }; sections: { load(): Promise<string> }[] }>
  }
}

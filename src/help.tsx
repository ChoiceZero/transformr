import { t } from './i18n'
import { Sheet } from './sheet'

const QUESTIONS = [
  ['How do I convert a file?', 'Add files by dropping, pasting or browsing. Choose a format for each one, then press the arrow. Download each result, or all of them as a ZIP.'],
  ['Where do the options come from?', 'The sliders button on a file shows the settings that matter for that conversion: quality, size, pages, password and so on.'],
  ['How do I get text out of a scan or a photo?', 'Convert a picture to TXT. For a scanned PDF, turn on “Read text from images” under Options and pick the language of the text.'],
  ['How do I make a 3D model from a picture?', 'Add a picture and choose STL, 3MF, OBJ, PLY, GLB or OFF. Under Options, pick an extrusion, heightmap, lithophane or cookie cutter and set its size. The eye button shows the result in 3D.'],
  ['Why is a large file slow or failing?', 'Files have to fit in browser memory, which phones limit much more than computers. Video is encoded without hardware acceleration, so long clips take a while.'],
  ['Does it work offline?', 'Yes. Install it from the browser menu, or use the desktop app. In a browser, each engine works offline once it has been used.'],
  ['An engine would not load. What now?', 'Check your connection and press Try again. The site may also have used up its monthly traffic: the desktop app and your own copy do not depend on it.'],
]

export function Help({ onClose }: { onClose(): void }) {
  return (
    <Sheet title={t('Help')} onClose={onClose}>
      {QUESTIONS.map(([question, answer]) => (
        <section key={question}>
          <h3>{t(question)}</h3>
          <p>{t(answer)}</p>
        </section>
      ))}
    </Sheet>
  )
}

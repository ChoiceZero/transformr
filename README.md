<img src="assets/icon.svg" width="64" height="64" alt="">

# Transformr

Convert files on your own machine. Nothing is uploaded: the conversion engines run inside the page as WebAssembly,
and the page's security policy stops it from contacting any other server.

![Five files being converted](docs/converting-dark.png)

It reads 288 formats and writes 163, across images, video, audio, documents, spreadsheets, presentations, ebooks,
vector art, archives, fonts and 3D models. It also reads text from pictures and scanned PDFs, in English, Spanish, French,
German, Italian and Portuguese. The interface comes in the same six languages.

[Open it](https://choicezero.github.io/transformr/) · [Website](https://choicezero.github.io/transformr/about/) ·
[Releases](https://github.com/ChoiceZero/transformr/releases) · [Privacy](PRIVACY.md) · [Changelog](CHANGELOG.md)

| Choose a format | Set options | On a phone |
| --- | --- | --- |
| ![Format picker](docs/formats-light.png) | ![Video options](docs/options-light.png) | <img src="docs/mobile-files.png" width="220" alt="Mobile layout"> |

## Use it

**In a browser.** Host it yourself, as below. Install it from the browser menu to get an app on Android, iOS,
ChromeOS or any desktop. After the first visit it opens offline, and each engine works offline once it has been used.

**On Windows, macOS or Linux.** Download an installer from Releases. It contains every engine, so it never needs a
connection.

| System | File |
| --- | --- |
| Windows x64, ARM64 | `transformr-…-win-x64.exe`, `…-win-arm64.exe` |
| macOS Apple silicon, Intel | `…-mac-arm64.dmg`, `…-mac-x64.dmg` |
| Linux x64, ARM64 | `.AppImage` or `.deb` |

The builds are not signed yet, so Windows and macOS ask for confirmation the first time. On macOS, open the app once,
then allow it under **System Settings > Privacy & Security**. On Windows, choose **More info > Run anyway**. See
[docs/signing.md](docs/signing.md) for signing and for checking where a download was built.

## 3D models

Convert a picture to STL, 3MF, OBJ, PLY, GLB or OFF, and set how under **Options**:

- **Model types.** Extrusion, heightmap, lithophane (flat, arc, cylinder or sphere, in grayscale or with cyan, magenta
  and yellow layers) and cookie cutter.
- **Size.** Width, height and depth in millimeters, centimeters or inches, three levels of detail, base thickness and
  shape, keyring loop, filleted or chamfered edges.
- **Picture.** Background removal, invert, mirror, depth curves and depth maps, smoothing, merging of similar colors,
  outline simplification and removal of small parts.
- **Output.** Binary, text or colored STL, vertex or face normals, and colors from the picture or a second image.

The same six 3D formats convert into each other, and the eye button on a row shows a model in 3D. The options follow
those of [imagetostl.com](https://imagetostl.com), but everything runs on your machine.

## Host it

```sh
docker compose up --build -d
```

Then open <http://localhost:8080>. Release images are at `ghcr.io/choicezero/transformr`.

The container only serves static files. To use another web server, run `npm ci --ignore-scripts && npm run build` and
serve `dist/`. Two things matter:

- **HTTPS.** Browsers only allow LibreOffice's threads on `https://` or `localhost`. Put a TLS proxy in front when
  other machines use it.
- **Headers.** Send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Also send
  the `Content-Security-Policy` from `deploy/nginx.conf`, which stops the engines from reaching other servers. If your
  host cannot, a service worker adds all three after the first load.

### GitHub Pages

In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**. Every push to `main` then builds,
tests and deploys the site, with all formats. To deploy without a push, run the **Pages** workflow from the **Actions** tab.
A fork works the same way, once its `repository` in `package.json` points to its own source.

GitHub allows about 100 GB of traffic a month. A visitor downloads each engine only when a conversion first needs it, and
the largest, LibreOffice, is 77 MB there. When an engine cannot be downloaded, the app offers to try again and links to
the desktop app and to hosting your own copy. If GitHub takes the whole site down, only visitors who already have it
cached see this.

### File sizes

Allow for large files: the LibreOffice engine is 247 MB, or about 80 MB compressed. Browsers download an engine only
when a conversion needs it, and keep it afterwards.

## Develop

Requires Node.js 24.

```sh
npm ci
npm run dev          # development server
npm run build        # type-check and build into dist/
npm run build:pages  # the same, for GitHub Pages
npm test             # routing, arguments and parsing
npm run test:e2e     # real conversions through the built app, in Chrome
npm run desktop      # the desktop app, from dist/
npm run package      # installers for this platform, into release/
```

`src/formats.ts` says which engine converts what. When no engine does it alone, it finds the shortest chain: Word to
JPG goes through PDF, and a photo to Word goes through text recognition.

| Engine | Converts | Licence |
| --- | --- | --- |
| [FFmpeg](https://github.com/ffmpegwasm/ffmpeg.wasm) | Video and audio | GPL-2.0-or-later |
| [ImageMagick](https://github.com/dlemstra/magick-wasm) | Images, camera RAW | Apache-2.0 |
| [LibreOffice](https://github.com/matbeedotcom/libreoffice-document-converter) | Office files, drawings | MPL-2.0 |
| [MuPDF](https://mupdf.com) | PDF, comics, ebooks | AGPL-3.0-or-later |
| [Pandoc](https://github.com/pandoc/pandoc-wasm) | Markup, EPUB, Word | GPL-2.0-or-later |
| [Tesseract](https://github.com/naptha/tesseract.js) | Text recognition | Apache-2.0 |
| [7-Zip](https://github.com/use-strict/7z-wasm) | Archives | LGPL, unRAR restriction |
| [foliate-js](https://github.com/johnfactotum/foliate-js) | Kindle books | MIT |
| [fonteditor-core](https://github.com/kekee000/fonteditor-core), [opentype.js](https://github.com/opentypejs/opentype.js) | Fonts | MIT |
| [ImageTracer](https://github.com/jankovican/imagetracerjs) | Pictures to outlines | Unlicense |
| [earcut](https://github.com/mapbox/earcut) | 3D models, with code in this repository | ISC |

## Licence

Transformr is free software under the [GNU General Public License](LICENSE), version 3 or later.

A built copy also contains the engines above. MuPDF is under the AGPL, so whoever offers a copy to others, on a website
or as an installer, must give them the complete source code. **About** in the app links to it and shows the licence
texts of every package in the build. If you change the app, point `repository` in `package.json` to your own source.

The build collects those texts. `licenses/` holds the ones the engines' packages leave out, with links to the exact
source of each engine. Updating an engine that has a file there stops the build until that file is updated too.

7-Zip's RAR code may not be used to develop a RAR (WinRAR) compatible archiver.

## Limits

- Files have to fit in browser memory. WebAssembly caps each engine at 2 to 4 GB, and phones allow far less.
- Video is encoded without hardware acceleration, so long clips are slow. MP4, MOV and MKV files that already hold
  H.264 and AAC are repackaged at once instead.
- PDF to Word rebuilds paragraphs, headings and pictures, not the exact page layout.
- A spreadsheet saved as CSV contains the first sheet only.
- EPS and PostScript output is a picture, not outlines.
- 3D models keep their surfaces and colors, not textures or animation. CAD formats such as STEP are not supported.

## Release

Run **Actions > Release > Run workflow**. It tests, picks the next version from the git tags (the first is `v0.1.0`),
builds the installers and the server image, and publishes them with notes listing the merged pull requests. **bump**
raises the minor or major number instead of the patch. **Prerelease** does the same for a `-beta.N` version, which does
not move the image's `latest` tag. The version in `package.json` is only for local builds.

## Support

[GitHub Sponsors](https://github.com/sponsors/ChoiceZero) · [Buy Me a Coffee](https://buymeacoffee.com/choicezero)

Developed with ❤️ (love) in the Basque Country, Spain, by [ChoiceZero](https://github.com/ChoiceZero).

The interface follows [T3 Code](https://t3.codes).

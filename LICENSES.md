# Licences

Pick Docs is built only from open-source parts with permissive licences.
**No AGPL or GPL code is used.** MuPDF and Ghostscript (both AGPL) were
deliberately left out; qpdf, pdf.js and pdf-lib cover the same ground.

Everything below runs in your browser unless it is marked *build only*.
PDF to Word writes its .docx files itself (with fflate) and reads PDFs with
pdf.js. Word to PDF lays the document out with docx-preview and writes the
PDF with pdf-lib, using the fonts below. Watermarks use pdf-lib and fontkit.

Hide text in a photo uses no library: its encryption is the browser's own
Web Crypto (AES-GCM and PBKDF2), and its PNG is written by the jSquash
PNG codec listed below. Split PDF, PDF to images, Images to PDF and Page
numbers & watermark reuse qpdf, pdf.js, pdf-lib, exifr and fflate. No new
dependency was added for them.
Licence texts ship with each package in `node_modules`, and the font licences
are served next to the fonts in `/vendor/fonts/*-LICENSE.txt`.

## What runs in the browser

| Part | Used for | Licence |
| --- | --- | --- |
| [pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist` 6.5) | Showing PDF pages, fonts, thumbnails | Apache-2.0 |
| ↳ PDFium JBIG2 decoder (WebAssembly in pdf.js) | Black-and-white scanned images | BSD-3-Clause |
| ↳ OpenJPEG (WebAssembly in pdf.js) | JPEG 2000 images | BSD-2-Clause |
| ↳ qcms (WebAssembly in pdf.js) | Colour profiles | MIT |
| ↳ QuickJS (WebAssembly in pdf.js) | Sandboxed form scripts | MIT |
| ↳ Adobe CMaps (data in pdf.js) | Asian-language text | BSD-3-Clause |
| [qpdf](https://github.com/qpdf/qpdf) 12 compiled to WebAssembly | Merging, decrypting, repacking, object streams | Apache-2.0 |
| ↳ [@neslinesli93/qpdf-wasm](https://github.com/neslinesli93/qpdf-wasm) wrapper | Loading qpdf | ISC |
| ↳ zlib (inside qpdf) | Compression | Zlib |
| ↳ libjpeg-turbo 2.1 (inside qpdf) | JPEG handling | IJG / BSD-3-Clause / Zlib |
| [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17 | PDF object model for edits and form filling | MIT |
| ↳ @pdf-lib/standard-fonts, @pdf-lib/upng, pako | Font metrics, PNG, deflate | MIT, MIT, MIT AND Zlib |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) | Checking which characters a font contains; shaping Tamil and Hindi text | MIT |
| [regenerator-runtime](https://github.com/facebook/regenerator) | Needed by fontkit's Indian-script shaper | MIT |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) 0.4 | Word to PDF: laying out .docx files | Apache-2.0 |
| ↳ [JSZip](https://github.com/Stuk/jszip) 3.10 | Reading .docx files | dual MIT or GPL-3.0; **used under MIT** |
| ↳ lie, immediate, setimmediate, readable-stream, isarray, core-util-is, process-nextick-args, safe-buffer, string_decoder, util-deprecate | JSZip's helpers | MIT |
| ↳ inherits | JSZip's helpers | ISC |
| [jSquash](https://github.com/jamsinclair/jSquash) (`@jsquash/jpeg`, `webp`, `png`, `oxipng`, `resize`) | Image encoding and resizing | Apache-2.0 |
| ↳ mozjpeg (libjpeg-turbo based) | JPEG encoder | IJG / BSD-3-Clause / Zlib |
| ↳ libwebp | WebP encoder | BSD-3-Clause |
| ↳ Rust `png` crate | PNG encoder | MIT / Apache-2.0 |
| ↳ oxipng | Lossless PNG optimiser | MIT |
| ↳ Rust `resize` crate | Lanczos resizing | MIT |
| [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) | Picking the fastest WebP build | Apache-2.0 |
| [exifr](https://github.com/MikeKovarik/exifr) | Reading EXIF, IPTC, XMP and ICC | MIT |
| [piexifjs](https://github.com/hMatoba/piexifjs) | Writing JPEG EXIF | MIT |
| [fflate](https://github.com/101arrowz/fflate) | ZIP downloads (Compress image, Split PDF, PDF to images, Watermark photos) and writing .docx files (PDF to Word) | MIT |
| [dnd-kit](https://github.com/clauderic/dnd-kit) | Drag to reorder files and pages | MIT |
| [React](https://github.com/facebook/react) 19, react-dom, scheduler | Interface | MIT |
| [Next.js](https://github.com/vercel/next.js) 16 runtime, @swc/helpers, styled-jsx | App framework | MIT, Apache-2.0, MIT |

### Interface fonts

Downloaded by Next.js at build time and served from the Pick Docs site itself,
so no font request goes to Google when you use the app.

| Font | Used for | Licence |
| --- | --- | --- |
| [Fraunces](https://github.com/undercasetype/Fraunces) | Headings | SIL Open Font License 1.1 |
| [Geist and Geist Mono](https://github.com/vercel/geist-font) | Body text | SIL Open Font License 1.1 |

### Fonts bundled with Pick Docs

Used as a stand-in for a character a PDF's own font doesn't have (Edit PDF),
for watermark text, and to lay out Word files in Word to PDF. Packaged by [@expo-google-fonts](https://github.com/expo/google-fonts) (MIT).

| Font | Similar to | Licence |
| --- | --- | --- |
| Arimo | Arial, Helvetica | SIL Open Font License 1.1 |
| Tinos | Times New Roman | SIL Open Font License 1.1 |
| Noto Sans Tamil | Tamil text in watermarks and Word to PDF | SIL Open Font License 1.1 |
| Noto Sans Devanagari | Hindi and other Devanagari text | SIL Open Font License 1.1 |
| Cousine | Courier New | SIL Open Font License 1.1 |
| Carlito | Calibri | SIL Open Font License 1.1 |
| Caladea | Cambria | SIL Open Font License 1.1 |
| Gelasio | Georgia | SIL Open Font License 1.1 |

Arimo, Tinos and Cousine are the same designs as Liberation Sans, Serif and Mono.

## Build only (never sent to the browser)

| Part | Used for | Licence |
| --- | --- | --- |
| TypeScript, ESLint, eslint-config-next | Checking code | Apache-2.0, MIT, MIT |
| Tailwind CSS | Generating the stylesheet | MIT |
| esbuild | Bundling the workers | MIT |
| Vitest | Tests | MIT |
| @napi-rs/canvas | Rendering pages and images in tests | MIT |
| sharp and libvips | Installed by Next.js for server image resizing. Pick Docs turns that off (`images.unoptimized`) and is a static site, so it never runs or ships | Apache-2.0; libvips is LGPL-3.0, build machine only |
| caniuse-lite, baseline-browser-mapping | Browser support data for the build | CC-BY-4.0, Apache-2.0 |

## Pick Docs itself

The Pick Docs source code in this repository is © its author. No licence has
been chosen yet, so all rights are reserved until one is added.

# Pick Docs

**Edit, merge and shrink your documents. Privately.**

Pick Docs is a free web app for editing and optimising PDFs and images. It works in desktop and mobile browsers and can be installed as an app (PWA). All processing happens in your browser: files are never uploaded, and there is no analytics, no sign-in and no account. After the first visit it also works offline.

Live: https://pickdocs.vercel.app

## Tools

| Tool | What it does |
| --- | --- |
| Edit PDF | Click text to change it in place with the original font, size and colour; add text, images, shapes, highlights and a signature; fill forms; undo/redo; compare with the original. Only what you change is rewritten (see [FIDELITY.md](FIDELITY.md)). |
| Merge PDFs | Combine files, reorder files and pages, rotate or delete pages. Fonts, links and form fields are kept. |
| Compress PDF | Light, Balanced, Strong or custom; best-effort target size. Recompresses photos and repacks the file. Never turns text into images. |
| PDF to Word | Rebuilds paragraphs from each page's text, with font, size, bold, italic and colour, and keeps pictures at their place on the page. Or "Exact look", with every page as a picture. The .docx is written by Pick Docs itself. |
| Word to PDF | Lays out a .docx with docx-preview and fonts that have the same widths as Calibri, Cambria, Arial, Times New Roman and Courier New, then copies each word, picture, border and shading into a PDF with real, selectable text. |
| Watermark PDF | Text or a logo, once in one of nine places or repeated across the page, with size, angle, opacity and colour, on top of or behind the page. Any language: Tamil, Hindi and ₹ use bundled Noto and Liberation-style fonts. Written as an incremental update. |
| Split PDF | Pick pages, type ranges, every page or every N pages. Pages are copied exactly with qpdf; several files come in a ZIP. |
| PDF to images | Each page as JPEG or PNG at 72, 150 or 300 dpi, drawn by pdf.js; ZIP for several pages. |
| Images to PDF | Photos and scans in the order you drag them; A4, Letter or each picture's own size; margins; wide pictures on sideways pages. JPEG and PNG are embedded untouched. |
| Page numbers | Numbers in six positions and three styles, start number, skip the first page. Added as an incremental update on top of the page. |
| Enhance image | Auto-enhance, brightness, contrast, saturation, warmth, sharpness, noise reduction, 2× upscale, and a document mode that straightens and cleans a photographed page. |
| Compress image | JPEG (mozjpeg), WebP and PNG (oxipng), quality or target size, resize, batch with ZIP download. |
| Hide text in a photo | Hides a message in the lowest bit of each colour value of a picture (steganography), optionally locked with a password (AES-GCM, key from PBKDF2-SHA-256). Saved as PNG, because JPEG or WebP compression would destroy it. Reveal reads it back. |
| Watermark photos | Text or a logo on one photo or a batch, once or repeated, with a live preview. Keeps each photo's format; camera and location details are not copied. |
| Image details | EXIF, IPTC, XMP and colour profile; clear GPS warning; edit dates and author; remove location or all metadata; rename and resize. Also PDF title, author, subject and keywords. |

## How it works

- Next.js (App Router, static export) + TypeScript + Tailwind CSS. No backend, no database, no paid APIs.
- Heavy work runs in Web Workers (`src/workers`, bundled with esbuild into `public/workers`) so the page stays responsive.
- PDF: pdf.js renders pages; pdf-lib plus a custom content-stream editor writes incremental updates; qpdf (WebAssembly) merges, decrypts and repacks.
- Images: jSquash (Squoosh codecs compiled to WebAssembly) encodes and resizes; exifr and piexifjs read and write metadata.
- A service worker (`scripts/sw-template.js`, written to `out/sw.js` after the build) keeps the app's own files for offline use. It never sees your files.
- Processing logic lives in `src/core` and is tested in Node with Vitest (`tests/`).
- Every dependency and its licence is listed in [LICENSES.md](LICENSES.md). No AGPL or GPL code is used.

## Develop

```bash
npm install
npm run dev      # copies WASM/pdf.js assets into public/vendor and builds workers first
npm test         # Vitest: fidelity, merge, compress, image and codec tests
npm run build    # static export into out/, then writes out/sw.js
```

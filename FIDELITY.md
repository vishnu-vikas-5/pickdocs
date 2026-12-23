# Edit PDF fidelity

Pick Docs promises that when you edit something in a PDF, nothing else changes. This file explains how the editor keeps that promise, how it is tested, the latest results, and what it cannot do yet.

## How edits are written

1. **The original file is kept byte for byte.** Every save is an *incremental update*: the original bytes stay exactly as they were, and only the objects that changed are appended after them with a new cross-reference section that points back (`/Prev`) to the original one. Files that use cross-reference streams get an update written as a cross-reference stream.
2. **Only the edited text operators change.** The page's content stream is parsed into operators with their exact byte ranges. A text edit replaces only the `Tj`/`TJ`/`'`/`"` operator that showed the text you clicked. Characters you kept stay as the same glyph codes with the same kerning; only the characters you typed are new.
3. **Nothing moves after the edit.** If more text follows on the same line, the editor restores the text position after the edited operator (`Tm` plus a kerning offset), so the following text is drawn exactly where it was, even if your edit is longer or shorter.
4. **Same font, size, colour and spacing.** The replacement operator runs in the same graphics state, so it inherits the original font, size, colour, character and word spacing, horizontal scale and rise. Untouched text is never re-encoded.
5. **No rasterising.** Pages are never turned into images and untouched pages, objects, bookmarks, links, form fields and metadata are never rewritten.

### Missing characters

PDFs usually embed subset fonts that only contain the characters they use. Before applying an edit, every typed character is checked against the embedded font (its encoding, its ToUnicode map, and for TrueType fonts the glyph outlines themselves). If any are missing, nothing is changed and the editor shows which characters are missing, with three choices:

- use a close open-source match (Arimo, Tinos, Cousine, Carlito, Caladea or Gelasio, which have the same character widths as Arial/Helvetica, Times New Roman, Courier New, Calibri, Cambria and Georgia) **for the new characters only**, with a preview;
- embed the full font, from a font file you choose or (in browsers that allow it) the font installed on your device;
- cancel the edit.

There is never a silent substitution.

## Tests

`npm test` runs the fidelity suite in `tests/fidelity.test.ts`. For each sample it edits one word, then:

- checks the output starts with the original file, byte for byte;
- checks that the only existing objects written again are the edited page's content stream (or page object), and that all other pages and objects are untouched;
- renders the original and the edited file with the same renderer (pdf.js in Node with `@napi-rs/canvas`, at 2×) and compares every pixel: everything outside the edited text's bounding box (plus a 2 px anti-aliasing margin) must be identical, untouched pages must be identical, and the edit itself must be visible;
- runs `qpdf --check` on the result.

It also checks that characters missing from a subset font produce a warning and leave the file unchanged, that a user-approved replacement font is used only for the new characters, that added text/shapes/highlights/images change pixels only inside their own boxes, and that filling a form field rewrites only that field.

### Latest results (23 Dec 2026, all 61 tests passing)

| Sample | Existing objects rewritten | Pixels changed outside the edit | Other pages | qpdf |
| --- | --- | --- | --- | --- |
| Text document, standard font (one word) | 1 (page content stream) | 0 | identical | ok |
| Kerned `TJ` followed by more runs on the same line (longer word) | 1 | 0 (following runs did not move) | identical | ok |
| Delete a line of text | 1 | 0 | identical | ok |
| Edits on two pages | 2 | 0 on both pages | – | ok |
| Custom font (embedded TrueType subset, `ABCDEF+` name) | 1 | 0 | identical | ok |
| PDF with images (caption word) | 1 | 0 | – | ok |
| Form (label word; fields and values kept) | 1 | 0 | – | ok |
| Object streams + cross-reference stream file | 1 | 0 | identical | ok |
| Missing glyphs (ö, ₹) in a subset font | none – warning shown, file unchanged | – | – | – |
| Missing glyph filled with Arimo after the user chose it | 2 (content stream, font dictionary) | 0 | identical | ok |
| Added text, rectangle, highlight and image | page content array only | 0 outside the new items | identical | – |
| Form fill (one text field) | the field/widget only | – | – | – |

## Other tools

The same rule, never change what you didn't ask to change, applies elsewhere:

- **Merge PDFs** (`tests/merge.test.ts`): reordering, rotation, deletion, form fields, internal links, byte-identical page content and password-protected input.
- **Compress PDF** (`tests/compress.test.ts`): every text run keeps the same text, font, size and colour after compression (checked by reading the content streams before and after, at every preset and with a target size), text is never turned into images, only 8-bit RGB/grey photos are recompressed, and a result is never larger than the input.
- **PDF document properties** (`tests/pdfinfo.test.ts`): changes are written as an incremental update with the original bytes kept as a prefix. "Remove all properties" rewrites the file with qpdf so no earlier revision keeps the old values; the test checks the old title is gone from the bytes.
- **Split PDF** (`tests/pdftools.test.ts`): ranges are parsed strictly, and each part is written with qpdf, so pages are copied as they are.
- **Page numbers & watermark** (`tests/pdftools.test.ts`): written as an incremental update; the test checks the original bytes are an exact prefix of the result, that every page is numbered where it is seen (on pages turned 0, 90, 180 and 270 degrees), and that a watermark is drawn. Text the built-in Helvetica can't show (for example Tamil or ₹) is refused with a message instead of being dropped.
- **Watermark PDF** (`tests/watermark.test.ts`, `tests/fonts.test.ts`): the original bytes stay an exact prefix; centred, tiled (on turned pages too), chosen pages only, logo in a corner, and behind the content; ₹, Tamil and Hindi are drawn with bundled fonts and characters no bundled font has are refused instead of dropped; every bundled font and style is rendered and checked for ink.
- **PDF to Word** (`tests/pdfToWord.test.ts`): wrapped lines come back as one paragraph, the heading keeps its size and bold, the picture keeps its exact place, a landscape page keeps its size, and the file opens in LibreOffice with the text intact.
- **Word to PDF** has no automated test, because it needs a real browser to lay the document out. It was checked by hand in Chrome with a sample that has headings, bold, italic, underline, colour, bullets and numbers, a shaded table, a picture, ₹, Tamil, Hindi, a header and footer and three pages.
- **Hide text in a photo** (`tests/stego.test.ts`): round trip with and without a password, wrong password refused, capacity limit enforced, damage detected by a checksum or the AES-GCM tag. Each colour value changes by at most 1, transparent pixels are left alone.
- **Images** (`tests/image.test.ts`, `tests/codecs.test.ts`): EXIF edits and GPS/XMP removal leave the compressed image data untouched; privacy clean keeps the rotation (and, by design, the colour profile); mozjpeg, WebP, oxipng and the Lanczos resizer are run in Node, including the target-size search.

## Known limitations

### Conversions

- **PDF to Word** rebuilds text, fonts, sizes, colours and pictures. Tables come through as text separated by tabs, lines and shapes drawn in the PDF are left out, two-column pages can mix their columns, and scanned pages come through as pictures (no OCR yet). "Exact look" keeps everything, as pictures.
- **Word to PDF** uses open fonts with the same widths as Calibri, Cambria, Arial, Times New Roman and Courier New; other fonts are replaced by the closest of these. Page breaks follow the ones Word saved in the file, and long sections without saved breaks are split between lines. Charts, SmartArt, text boxes and equations may be missing or simplified, and page-number fields show what Word last saved. Only .docx is read, not the older .doc.

### Edit PDF

- **Text inside form XObjects** (reusable graphics) is shown but not edited in place, because the same XObject can appear on several pages.
- **Type 3 fonts, vertical writing and predefined CJK CMaps** other than Identity-H/V are not edited in place; the editor says why when you click such text.
- **No reflow.** Editing changes one text run; the paragraph does not reflow, and a much longer edit can overlap the following text on that line (which stays exactly where it was).
- **New characters have no kerning pairs** of their own; kept characters keep their original kerning.
- **Glyph checks for CFF and Type 1 subsets** use the characters the document already shows with that font (the precise outline check is done for TrueType fonts). A Type 1/CFF subset that contains an unused glyph will report it as missing rather than risk a blank character.
- **Password-protected PDFs** are decrypted in the browser after you type the password; the edited copy is not password-protected, and the byte-for-byte guarantee applies to the decrypted file.
- **Highlights** are drawn on top of the page with transparency (no blend mode), so they tint the text slightly.
- **Signatures** are images of your signature, not cryptographic digital signatures.
- **Existing images** cannot be moved yet; images you add can be moved and resized.
- **Scanned pages** are detected and labelled. OCR (Tesseract.js) to make them searchable is not built yet; it is planned as a separate, clearly marked optional step.
- The test samples are generated in this repository. Real-world PDFs from other producers vary; when the editor cannot edit something reliably it says so instead of guessing.

# Pick Docs

**Edit, merge and shrink your documents. Privately.**

Pick Docs is a free web app for editing and optimizing PDFs and images. It works on desktop and mobile browsers. All processing happens in your browser: files are never uploaded to a server, and there is no analytics, no sign-in and no account.

## Tools

| Tool | Status |
| --- | --- |
| Edit PDF | Stage 2 |
| Merge PDFs | Available |
| Compress PDF | Stage 3 |
| Enhance image | Stage 4 |
| Compress image | Stage 4 |
| Image details | Stage 4 |

## How it works

- Next.js (App Router, static export) + TypeScript + Tailwind CSS.
- Heavy work runs in Web Workers (`src/workers`, bundled with esbuild into `public/workers`) so the page stays responsive.
- PDF rendering uses pdf.js. Merging uses qpdf compiled to WebAssembly, which copies page objects as they are, so fonts, images, links and form fields are preserved and nothing is re-rendered.
- Pure processing logic lives in `src/core` and is tested in Node with Vitest (`tests/`).

## Develop

```bash
npm install
npm run dev      # copies WASM/pdf.js assets into public/vendor and builds workers first
npm test         # Vitest
npm run build    # static export into out/
```

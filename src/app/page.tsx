import Link from "next/link";
import { IconCompress, IconEdit, IconImageSmall, IconInfo, IconMerge, IconSparkle } from "@/components/icons";
import { PrivacyNote } from "@/components/ui";
import { TOOLS, type ToolId } from "@/lib/tools";

// Edit PDF gets its own row; the PDF tools share the next, the image tools the last.
const SPAN: Record<ToolId, string> = {
  "edit-pdf": "sm:col-span-2 lg:col-span-6",
  "merge-pdf": "lg:col-span-3",
  "compress-pdf": "lg:col-span-3",
  "enhance-image": "lg:col-span-2",
  "compress-image": "lg:col-span-2",
  "image-details": "sm:col-span-2 lg:col-span-2",
};

const ICONS: Record<ToolId, typeof IconEdit> = {
  "edit-pdf": IconEdit,
  "merge-pdf": IconMerge,
  "compress-pdf": IconCompress,
  "enhance-image": IconSparkle,
  "compress-image": IconImageSmall,
  "image-details": IconInfo,
};

export default function Home() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
      <section className="max-w-3xl">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Edit, merge and shrink your documents. Privately.</h1>
        <p className="mt-4 text-lg text-muted">
          Pick Docs is a free PDF and image toolkit that does all of its work inside your browser, on your phone or computer.
        </p>
        <PrivacyNote className="mt-5" />
      </section>

      <section aria-labelledby="tools-heading" className="mt-10">
        <h2 id="tools-heading" className="sr-only">
          Tools
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {TOOLS.map((tool) => {
            const Icon = ICONS[tool.id];
            const primary = tool.id === "edit-pdf";
            return (
              <li key={tool.id} className={SPAN[tool.id]}>
                <Link
                  href={tool.href}
                  className={`group flex h-full flex-col rounded-2xl border bg-surface p-5 transition-colors hover:border-accent ${
                    primary ? "border-accent/50 sm:p-7" : "border-line"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Icon />
                    </span>
                    <span className="text-xs font-medium uppercase tracking-wide text-muted">
                      {primary ? "Start here" : tool.kind === "pdf" ? "PDF" : "Image"}
                    </span>
                  </div>
                  <h3 className={`mt-4 font-semibold group-hover:text-accent ${primary ? "text-2xl" : "text-lg"}`}>{tool.title}</h3>
                  <p className={`mt-1 text-muted ${primary ? "text-base" : "text-sm"}`}>{tool.blurb}</p>
                  {primary && <p className="mt-3 text-sm text-muted">Click any word to change it. Everything you didn&apos;t touch stays exactly as it was.</p>}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="privacy-heading" className="mt-16 grid gap-6 md:grid-cols-3">
        <h2 id="privacy-heading" className="text-2xl font-semibold tracking-tight md:col-span-3">
          How your files stay private
        </h2>
        {POINTS.map((p) => (
          <div key={p.title} className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">{p.title}</h3>
            <p className="mt-2 text-sm text-muted">{p.text}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="know-heading" className="mt-16 max-w-3xl">
        <h2 id="know-heading" className="text-2xl font-semibold tracking-tight">
          Good to know
        </h2>
        <dl className="mt-4 space-y-4">
          {FAQ.map((f) => (
            <div key={f.q}>
              <dt className="font-medium">{f.q}</dt>
              <dd className="mt-1 text-sm text-muted">{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

const POINTS = [
  { title: "Nothing is uploaded", text: "Files are opened straight from your device and processed in your browser with WebAssembly. There is no server that receives them." },
  { title: "No account, no tracking", text: "There is no sign-in and no analytics. Pick Docs doesn't log what you open or what you change." },
  { title: "Works offline", text: "After your first visit the app is kept on your device, so it keeps working without a connection. You can also install it as an app." },
];

const FAQ = [
  { q: "Does editing a PDF change anything else?", a: "No. Pick Docs changes only the text you edit and keeps every other part of the file byte-for-byte the same. Pixel-by-pixel tests on sample files check this." },
  { q: "What if a font doesn't have a letter I type?", a: "Many PDFs include only the letters they use. Pick Docs tells you which ones are missing and lets you choose a similar open-source font, or cancel. It never swaps fonts without asking." },
  { q: "Can it edit scanned pages?", a: "Scanned pages are pictures of text, so there is no text to change. Pick Docs tells you when a page is scanned. You can still add text, images, shapes and signatures on top." },
  { q: "How small can Compress PDF make a file?", a: "It shrinks photos and repacks the file but never turns text into pictures, so text-only PDFs may shrink only a little. It tells you when that happens." },
  { q: "Is it really free?", a: "Yes. There are no paid features, and every library it uses is open source. See the licences page for the full list." },
];

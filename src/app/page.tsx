import Link from "next/link";
import type React from "react";
import { IconCompress, IconEdit, IconHide, IconImageSmall, IconImagesToPdf, IconInfo, IconLock, IconMerge, IconPdfToImages, IconSparkle, IconSplit, IconStamp, IconToPdf, IconToWord, IconWatermark, IconWatermarkPhoto } from "@/components/icons";
import { Reveal } from "@/components/Reveal";
import { TOOLS, type ToolId } from "@/lib/tools";

const ICONS: Record<ToolId, typeof IconEdit> = {
  "edit-pdf": IconEdit,
  "merge-pdf": IconMerge,
  "compress-pdf": IconCompress,
  "enhance-image": IconSparkle,
  "compress-image": IconImageSmall,
  "image-details": IconInfo,
  "split-pdf": IconSplit,
  "pdf-to-images": IconPdfToImages,
  "images-to-pdf": IconImagesToPdf,
  "stamp-pdf": IconStamp,
  "hide-text": IconHide,
  "pdf-to-word": IconToWord,
  "word-to-pdf": IconToPdf,
  "watermark-pdf": IconWatermark,
  "watermark-image": IconWatermarkPhoto,
};

export default function Home() {
  const edit = TOOLS.find((t) => t.id === "edit-pdf")!;
  const pdf = TOOLS.filter((t) => t.kind === "pdf" && t.id !== "edit-pdf");
  const images = TOOLS.filter((t) => t.kind === "image");

  return (
    <div className="relative">
      <div aria-hidden className="hero-glow pointer-events-none absolute inset-x-0 top-0 h-[36rem]" />
      <div className="relative mx-auto w-full max-w-6xl px-4 pt-12 sm:px-6 sm:pt-20">
        <section className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <p style={{ animationDelay: "60ms" }} className="rise inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3 py-1 text-sm text-muted shadow-soft">
              <IconLock width={14} height={14} className="text-accent" />
              Your files never leave your device.
            </p>
            <h1 className="word-rise font-display mt-6 text-5xl leading-[1.04] font-medium sm:text-6xl">
              {"Edit, merge and shrink your documents.".split(" ").map((w, i) => (
                <span key={i} style={{ "--i": i } as React.CSSProperties}>
                  {w}&nbsp;
                </span>
              ))}
              <span style={{ "--i": 7 } as React.CSSProperties}>
                <em className="font-normal text-accent italic">Privately.</em>
              </span>
            </h1>
            <p style={{ animationDelay: "300ms" }} className="rise mt-6 max-w-xl text-lg leading-relaxed text-muted">
              A free PDF and image toolkit that does all of its work right here in your browser, on your phone or your computer. No uploads, no sign-up, nothing to install.
            </p>
            <div style={{ animationDelay: "440ms" }} className="rise mt-8 flex flex-wrap items-center gap-3">
              <Link href="/edit-pdf" className="inline-flex min-h-12 items-center gap-2 rounded-full bg-ink px-6 text-base font-medium text-bg shadow-lift transition-transform hover:-translate-y-0.5">
                Edit a PDF
                <span aria-hidden>→</span>
              </Link>
              <a href="#tools" className="inline-flex min-h-12 items-center rounded-full px-5 text-base font-medium text-ink hover:bg-surface-2">
                See all fifteen tools
              </a>
            </div>
          </div>
          <HeroIllustration />
        </section>

        <section id="tools" aria-labelledby="tools-heading" className="mt-24 scroll-mt-24">
          <Reveal className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="tools-heading" className="font-display text-3xl font-medium sm:text-4xl">
              Everything you need, nothing you don&apos;t
            </h2>
            <p className="text-sm text-muted">All free. All on your device.</p>
          </Reveal>

          <Reveal delay={120}>
          <Link
            href={edit.href}
            className="group mt-8 grid gap-6 overflow-hidden rounded-3xl border border-line bg-surface p-6 shadow-soft transition-all hover:-translate-y-0.5 hover:shadow-lift sm:grid-cols-[1fr_auto] sm:items-center sm:p-8"
          >
            <div>
              <div className="flex items-center gap-3">
                <ToolIcon id="edit-pdf" tone="accent" big />
                <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent">Start here</span>
              </div>
              <h3 className="font-display mt-5 text-3xl font-medium">{edit.title}</h3>
              <p className="mt-2 max-w-xl text-muted">{edit.blurb}</p>
              <p className="mt-4 max-w-xl text-sm text-ink/80">Click any word to change it in its own font. Everything you didn&apos;t touch stays exactly as it was, down to the last byte.</p>
            </div>
            <span className="inline-flex h-12 w-12 items-center justify-center self-end rounded-full border border-line text-xl transition-colors group-hover:border-accent group-hover:bg-accent group-hover:text-white sm:self-center" aria-hidden>
              →
            </span>
          </Link>
          </Reveal>

          <ToolGroup title="PDF" tone="accent" tools={pdf} cols="sm:grid-cols-2 lg:grid-cols-3" />
          <ToolGroup title="Images" tone="warm" tools={images} cols="sm:grid-cols-2 lg:grid-cols-3" />
        </section>

        <Reveal as="section" aria-labelledby="privacy-heading" className="mt-24 overflow-hidden rounded-3xl bg-ink px-6 py-12 text-bg sm:px-12">
          <h2 id="privacy-heading" className="font-display max-w-2xl text-3xl font-medium sm:text-4xl">
            How your files stay private
          </h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {POINTS.map((p, i) => (
              <Reveal as="li" key={p.title} delay={200 + i * 150}>
                <span className="font-display text-4xl text-bg/40 italic">0{i + 1}</span>
                <h3 className="mt-2 text-lg font-semibold">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-bg/70">{p.text}</p>
              </Reveal>
            ))}
          </ol>
        </Reveal>

        <section aria-labelledby="know-heading" className="mx-auto mt-24 max-w-3xl">
          <Reveal>
            <h2 id="know-heading" className="font-display text-3xl font-medium sm:text-4xl">
              Good to know
            </h2>
          </Reveal>
          <div className="mt-6 divide-y divide-line border-y border-line">
            {FAQ.map((f, i) => (
              <Reveal key={f.q} delay={i * 80}>
              <details className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                  {f.q}
                  <span aria-hidden className="text-xl text-muted transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-2 pr-8 text-sm leading-relaxed text-muted">{f.a}</p>
              </details>
              </Reveal>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function ToolIcon({ id, tone, big = false }: { id: ToolId; tone: "accent" | "warm"; big?: boolean }) {
  const Icon = ICONS[id];
  return (
    <span
      className={`flex items-center justify-center rounded-2xl transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6 ${big ? "h-12 w-12" : "h-11 w-11"} ${tone === "accent" ? "bg-accent-soft text-accent" : "bg-warm-soft text-warm"}`}
    >
      <Icon />
    </span>
  );
}

function ToolGroup({ title, tone, tools, cols }: { title: string; tone: "accent" | "warm"; tools: typeof TOOLS; cols: string }) {
  return (
    <div className="mt-10">
      <h3 className="mb-3 text-xs font-semibold tracking-[0.18em] text-muted uppercase">{title}</h3>
      <ul className={`grid gap-4 ${cols}`}>
        {tools.map((tool, i) => (
          <Reveal as="li" key={tool.id} delay={i * 90}>
            <Link
              href={tool.href}
              className="sheen press group flex h-full flex-col rounded-3xl border border-line bg-surface p-6 shadow-soft transition-all duration-300 hover:-translate-y-1 hover:shadow-lift"
            >
              <div className="flex items-start justify-between">
                <ToolIcon id={tool.id} tone={tone} />
                <span aria-hidden className="text-lg text-muted opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100">
                  →
                </span>
              </div>
              <h4 className="font-display mt-5 text-xl font-medium">{tool.title}</h4>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{tool.blurb}</p>
            </Link>
          </Reveal>
        ))}
      </ul>
    </div>
  );
}

/** A small drawing of the editor: one word being changed, the rest untouched. */
function HeroIllustration() {
  return (
    <div aria-hidden style={{ animationDelay: "380ms" }} className="rise relative mx-auto w-full max-w-md lg:max-w-none">
      <div className="absolute -top-4 -right-2 h-full w-[88%] rotate-3 rounded-2xl border border-line bg-surface-2" />
      <div className="relative rounded-2xl border border-line bg-[#fffdf8] p-8 text-[#2a2520] shadow-lift sm:p-10 dark:bg-[#f3efe6]">
        <div className="flex items-center justify-between text-[11px] tracking-wider text-[#8a8174] uppercase">
          <span>Invoice No. 1042</span>
          <span>23 Dec 2026</span>
        </div>
        <p className="font-display mt-6 text-2xl">Hello Priya,</p>
        <div className="mt-4 space-y-2.5 text-[15px] leading-relaxed">
          <p>
            Thanks for the order. The total for this month is{" "}
            <span className="relative inline-grid rounded-sm bg-[#cfe8df] px-0.5 outline outline-2 outline-[#0d6b5f]">
              <span className="swap-out col-start-1 row-start-1">₹ 10,200</span>
              <span className="swap-in col-start-1 row-start-1">₹ 12,400</span>
              <span className="caret absolute -right-0.5 top-0.5 bottom-0.5 w-px bg-[#0d6b5f]" />
            </span>
            , due by the end of January.
          </p>
          <div className="h-2.5 w-[92%] rounded-full bg-[#ebe5da]" />
          <div className="h-2.5 w-[78%] rounded-full bg-[#ebe5da]" />
          <div className="h-2.5 w-[85%] rounded-full bg-[#ebe5da]" />
        </div>
        <div className="mt-8 flex items-end justify-between">
          <div className="space-y-2">
            <div className="h-2.5 w-24 rounded-full bg-[#ebe5da]" />
            <div className="h-2.5 w-16 rounded-full bg-[#ebe5da]" />
          </div>
          <svg width="96" height="40" viewBox="0 0 96 40" fill="none" stroke="#2a2520" strokeWidth="1.6" strokeLinecap="round">
            <path d="M4 28c6-14 10-20 12-16s-4 18 0 18 8-22 12-20-2 16 2 16 6-10 10-10 4 8 8 8 10-6 16-8 12-2 16-2" />
          </svg>
        </div>
      </div>
      <div style={{ animationDelay: "1100ms" }} className="pop absolute -bottom-6 -left-4 sm:-left-8">
      <div className="float rounded-2xl border border-line bg-surface px-4 py-3 text-sm shadow-lift">
        <p className="text-xs text-muted">Font kept</p>
        <p className="font-medium">Helvetica · 12 pt · black</p>
      </div>
      </div>
      <div style={{ animationDelay: "1500ms" }} className="pop absolute -top-5 left-6 sm:left-10">
        <div className="float rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-bg shadow-lift [animation-delay:-3s]">0 pixels changed elsewhere</div>
      </div>
    </div>
  );
}

const POINTS = [
  { title: "Nothing is uploaded", text: "Files are opened straight from your device and processed in your browser with WebAssembly. There's no server that receives them." },
  { title: "No account, no tracking", text: "There's no sign-in and no analytics. Pick Docs doesn't log what you open or what you change." },
  { title: "Works offline", text: "After your first visit the app is kept on your device, so it keeps working without a connection. You can also install it as an app." },
];

const FAQ = [
  { q: "Does editing a PDF change anything else?", a: "No. Pick Docs changes only the text you edit and keeps every other part of the file byte-for-byte the same. Pixel-by-pixel tests on sample files check this." },
  { q: "What if a font doesn't have a letter I type?", a: "Many PDFs include only the letters they use. Pick Docs tells you which ones are missing and lets you choose a similar open-source font, or cancel. It never swaps fonts without asking." },
  { q: "Can it edit scanned pages?", a: "Scanned pages are pictures of text, so there is no text to change. Pick Docs tells you when a page is scanned. You can still add text, images, shapes and signatures on top." },
  { q: "How small can Compress PDF make a file?", a: "It shrinks photos and repacks the file but never turns text into pictures, so text-only PDFs may shrink only a little. It tells you when that happens." },
  { q: "Is it really free?", a: "Yes. There are no paid features, and every library it uses is open source. See the licences page for the full list." },
];

import Link from "next/link";
import { IconCompress, IconEdit, IconImageSmall, IconInfo, IconMerge, IconSparkle } from "@/components/icons";
import { PrivacyNote } from "@/components/ui";
import { TOOLS, type ToolId } from "@/lib/tools";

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
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TOOLS.map((tool) => {
            const Icon = ICONS[tool.id];
            const primary = tool.id === "edit-pdf";
            return (
              <li key={tool.id}>
                <Link
                  href={tool.href}
                  className={`group flex h-full flex-col rounded-2xl border bg-surface p-5 transition-colors hover:border-accent ${
                    primary ? "border-accent/50" : "border-line"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Icon />
                    </span>
                    <span className="text-xs font-medium uppercase tracking-wide text-muted">
                      {tool.ready ? (tool.kind === "pdf" ? "PDF" : "Image") : "Coming soon"}
                    </span>
                  </div>
                  <h3 className="mt-4 text-lg font-semibold group-hover:text-accent">{tool.title}</h3>
                  <p className="mt-1 text-sm text-muted">{tool.blurb}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

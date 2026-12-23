import Link from "next/link";
import type { ReactNode } from "react";
import { PrivacyNote } from "./ui";

export function ToolPage({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative">
    <div aria-hidden className="hero-glow pointer-events-none absolute inset-x-0 top-0 h-72 opacity-70" />
    <div className="relative mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <nav aria-label="Breadcrumb" className="rise mb-4 text-sm text-muted">
        <Link href="/" className="hover:text-ink hover:underline">
          ← All tools
        </Link>
        <span aria-hidden className="mx-1.5 text-line">/</span>
        <span className="text-ink">{title}</span>
      </nav>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="word-rise font-display text-4xl font-medium sm:text-5xl">
            {title.split(" ").map((w, i) => (
              <span key={i} style={{ "--i": i } as React.CSSProperties}>
                {w}
                {i < title.split(" ").length - 1 ? "\u00a0" : ""}
              </span>
            ))}
          </h1>
          <p style={{ animationDelay: "180ms" }} className="rise mt-3 max-w-2xl text-lg leading-relaxed text-muted">{description}</p>
          <PrivacyNote className="rise mt-4 [animation-delay:280ms]" />
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
      <div style={{ animationDelay: "360ms" }} className="rise tool-area">
        {children}
      </div>
    </div>
    </div>
  );
}

export function ComingSoon({ stage }: { stage: string }) {
  return (
    <div className="rounded-3xl border border-line bg-surface shadow-soft p-8 text-center">
      <p className="text-lg font-semibold">This tool is on its way.</p>
      <p className="mt-2 text-muted">It arrives in {stage}. Edit, merge and compress PDFs work today.</p>
      <Link href="/merge-pdf" className="mt-4 inline-block text-accent underline">
        Open Merge PDFs
      </Link>
    </div>
  );
}

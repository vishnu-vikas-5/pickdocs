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
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted">
        <Link href="/" className="hover:text-ink hover:underline">
          All tools
        </Link>
        <span aria-hidden> / </span>
        <span className="text-ink">{title}</span>
      </nav>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
          <p className="mt-1 max-w-2xl text-muted">{description}</p>
          <PrivacyNote className="mt-3" />
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function ComingSoon({ stage }: { stage: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-8 text-center">
      <p className="text-lg font-semibold">This tool is on its way.</p>
      <p className="mt-2 text-muted">It arrives in {stage}. Edit, merge and compress PDFs work today.</p>
      <Link href="/merge-pdf" className="mt-4 inline-block text-accent underline">
        Open Merge PDFs
      </Link>
    </div>
  );
}

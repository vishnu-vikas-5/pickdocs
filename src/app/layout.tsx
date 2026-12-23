import type { Metadata, Viewport } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { PageLoader } from "@/components/PageLoader";
import { InstallButton } from "@/components/Pwa";
import { ThemeToggle, themeInitScript } from "@/components/ThemeToggle";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// Fraunces (SIL OFL) for headings; downloaded at build time and served from this site.
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], axes: ["SOFT", "opsz"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: { default: "Pick Docs: edit, merge and shrink your documents", template: "%s · Pick Docs" },
  description: "Edit, merge and shrink your documents. Privately. A free PDF and image toolkit that runs entirely in your browser.",
  applicationName: "Pick Docs",
  icons: {
    icon: [{ url: "/favicon.ico" }, { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" }],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "Pick Docs", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f3ee" },
    { media: "(prefers-color-scheme: dark)", color: "#12110f" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">
        <PageLoader />
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2">
          Skip to content
        </a>
        <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/80 backdrop-blur-md">
          <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link href="/" className="group flex items-center gap-2.5">
              <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-accent-strong text-white shadow-soft transition-transform group-hover:-rotate-6 dark:text-[#06211e]">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
                  <path d="M14 3v6h6" />
                  <path d="m9 15 2 2 4-4" />
                </svg>
              </span>
              <span className="font-display text-xl font-semibold">Pick Docs</span>
            </Link>
            <div className="flex items-center gap-2">
              <InstallButton />
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main id="main" className="flex-1">
          {children}
        </main>
        <footer className="mt-16 border-t border-line/70">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-end justify-between gap-4 px-4 py-10 text-sm text-muted sm:px-6">
            <div>
              <p className="font-display text-lg text-ink">Your documents, kept yours.</p>
              <p className="mt-1">Pick Docs runs in your browser. No uploads, no accounts, no tracking.</p>
            </div>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <span>Free to use. Works offline once loaded.</span>
              <a className="hover:text-ink hover:underline" href="https://github.com/vishnu-vikas-5/pickdocs/blob/main/LICENSES.md">
                Open-source licences
              </a>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}

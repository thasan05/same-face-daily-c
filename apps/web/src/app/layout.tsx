import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource/big-shoulders-display/300";
import "@fontsource/big-shoulders-display/600";
import "./globals.css";

import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ??
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000"),
  ),
  title: {
    default: "SAME.FACE.DAILY",
    template: "%s | SAME.FACE.DAILY",
  },
  description:
    "One photograph of the same face, every day since 1 January 2026. A permanent archive of a daily self-portrait project.",
  openGraph: { siteName: "SAME.FACE.DAILY", type: "website" },
};

export const viewport: Viewport = {
  themeColor: "#0d1322",
  colorScheme: "dark",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}

import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { appearanceScript } from "@/lib/moku/appearance";
import "@/styles/globals.css";
import "@/styles/shell.css";
import "@/styles/journal.css";
import "@/styles/community.css";
import "@/styles/workspace.css";

const fraunces = localFont({
  src: [
    { path: "./fonts/fraunces.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/fraunces-italic.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-editorial",
  display: "swap",
  fallback: ["Georgia"],
});

const dmSans = localFont({
  src: "./fonts/dm-sans.woff2",
  weight: "100 1000",
  variable: "--font-interface",
  display: "swap",
  fallback: ["Arial"],
});

export const metadata: Metadata = {
  title: { default: "Moku — Study in sync", template: "%s · Moku" },
  description: "Start a focus block, see who else is studying, and share your progress together.",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${fraunces.variable} ${dmSans.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: appearanceScript }} /></head>
      <body>{children}</body>
    </html>
  );
}

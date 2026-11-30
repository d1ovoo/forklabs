import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Martian_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
/** Brand wordmark only. */
const martianMono = Martian_Mono({ variable: "--font-martian-mono", subsets: ["latin"], weight: "500" });

export const metadata: Metadata = {
  title: { default: "forklabs: GitHub projects worth your time", template: "%s · forklabs" },
  description:
    "Recommends GitHub repos you'd actually use, and open issues you could realistically get merged, in languages you write yourself.",
};

export const viewport: Viewport = { themeColor: "#0c0c0d" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${martianMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}

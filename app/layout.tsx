import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { AstryxTheme } from "@/components/AstryxTheme";
import { SAVE_TIME_ZONE } from "@/lib/time-zone";

const geist = Geist({ subsets: ["latin", "latin-ext"], variable: "--font-geist" });

export const metadata: Metadata = {
  title: "sinc",
  description: "Keep a playlist in sync on Spotify and Apple Music.",
};

export const viewport: Viewport = { themeColor: "#ffffff", colorScheme: "light" };

/** Each page picks its frame: the (app) folder's layout, or SignedOutFrame and ConnectFrame. */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={geist.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SAVE_TIME_ZONE }} />
      </head>
      <body className="antialiased">
        <AstryxTheme>{children}</AstryxTheme>
      </body>
    </html>
  );
}

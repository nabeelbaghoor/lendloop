import type { ReactNode } from "react";
import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ConvexClientProvider } from "@/components/providers";
import { SetupNotice } from "@/components/setup-notice";
import { SiteHeader } from "@/components/site-header";
import { missingPublicConfig } from "@/lib/config";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "LendLoop",
  description: "Borrow what you need. Lend what you don't.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const missing = missingPublicConfig();
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-stone-50 text-stone-900">
        {missing.length > 0 ? (
          <SetupNotice missing={missing} />
        ) : (
          <ClerkProvider>
            <ConvexClientProvider>
              <SiteHeader />
              <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
              <footer className="border-t border-stone-200 py-6 text-center text-xs text-stone-500">
                LendLoop: a neighborhood tool-lending board.
              </footer>
            </ConvexClientProvider>
          </ClerkProvider>
        )}
      </body>
    </html>
  );
}

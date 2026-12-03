import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "@/components/Providers";
import InstallPrompt from "@/components/InstallPrompt";
import CookiePrivacyBanner from "@/components/CookiePrivacyBanner";
import { APP_URL } from "@/lib/config";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: "ChainBudget — Blockchain Budget Management",
  description:
    "A blockchain-based budget management system for transparent organizational fund monitoring.",
  keywords: ["blockchain", "budget", "transparency", "organization", "audit"],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "ChainBudget — Blockchain Budget Management",
    description:
      "A blockchain-based budget management system for transparent organizational fund monitoring.",
    url: APP_URL,
    siteName: "ChainBudget",
    type: "website",
    images: [{ url: "/3D-Chainbudget.png", alt: "ChainBudget" }],
  },
  manifest: "/manifest.json",
  icons: {
    icon: "/2D-Chainbudget.png",
    shortcut: "/2D-Chainbudget.png",
    apple: "/2D-Chainbudget.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "ChainBudget",
  },
};

export const viewport = {
  themeColor: "#6B55D9",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // L-16: Reading `x-nonce` opts into dynamic per-request rendering so Next.js
  // attaches the middleware CSP nonce to all framework & hydration <script> tags.
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;

  return (
    <html
      lang="en"
      className={inter.variable}
      data-scroll-behavior="smooth"
      data-theme="dark"
      data-csp-nonce={nonce ? "active" : undefined}
    >
      <body className="bg-[var(--color-bg)] text-[var(--color-text)] antialiased">
        <Providers>
          {children}
          <InstallPrompt />
          <CookiePrivacyBanner />
        </Providers>
      </body>
    </html>
  );
}

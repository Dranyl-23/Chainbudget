import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, DM_Sans, JetBrains_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "@/components/Providers";
import InstallPrompt from "@/components/InstallPrompt";
import CookiePrivacyBanner from "@/components/CookiePrivacyBanner";
import { APP_URL } from "@/lib/config";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-display",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: "ChainBudget — Transparent Blockchain Budget Management",
  description:
    "Multi-signature blockchain treasury and transparent fund disbursement built for institutions, student organizations, LGUs, and cooperatives.",
  keywords: ["blockchain", "budget", "transparency", "organization", "audit", "polygon", "multi-sig"],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "ChainBudget — Transparent Blockchain Budget Management",
    description:
      "Multi-signature blockchain treasury and transparent fund disbursement built for institutions, student organizations, LGUs, and cooperatives.",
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

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0c" },
  ],
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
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
      className={`${plusJakartaSans.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
      data-scroll-behavior="smooth"
      data-theme="light"
      data-csp-nonce={nonce ? "active" : undefined}
      suppressHydrationWarning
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

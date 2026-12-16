"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { ShieldCheck, Globe, Code2, Mail } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { OvertakeButton, OvertakeLink } from "@/components/ui/OvertakePrimitives";
import { GsapMagnetic } from "@/components/ui/GsapMotion";
import { gsap, registerGsap } from "@/lib/gsap";

interface PublicFooterProps {
  showHeroCta?: boolean;
}

export default function PublicFooter({ showHeroCta = true }: PublicFooterProps) {
  const { isConnected, login, isLoading } = useAuth();
  const footerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    registerGsap();
    const footer = footerRef.current;
    if (!footer) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const ctaEls = footer.querySelectorAll("[data-footer-cta]");
      if (ctaEls.length > 0) {
        gsap.from(ctaEls, {
          opacity: 0,
          y: 26,
          duration: 0.68,
          stagger: 0.1,
          ease: "power3.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: footer,
            start: "top 86%",
            once: true,
          },
        });
      }

      const watermark = footer.querySelector("[data-footer-watermark]");
      if (watermark) {
        gsap.fromTo(
          watermark,
          { yPercent: 14 },
          {
            yPercent: -10,
            ease: "none",
            scrollTrigger: {
              trigger: footer,
              start: "top bottom",
              end: "bottom bottom",
              scrub: 0.6,
            },
          }
        );
      }
    }, footer);

    return () => mm.revert();
  }, []);

  return (
    <footer ref={footerRef} className="px-3 sm:px-5 lg:px-6 pb-4 pt-10 max-w-[1920px] mx-auto w-full">
      <div className="relative overflow-hidden rounded-[30px] bg-[#122020] text-white border border-white/10 ot-grid-lines-dark">
        {/* Giant Overtake-style CTA header */}
        {showHeroCta && (
          <div className="relative px-6 sm:px-10 lg:px-14 pt-14 sm:pt-20 pb-12 sm:pb-16 text-center border-b border-white/10">
            <h2 data-footer-cta className="font-display text-4xl sm:text-6xl lg:text-[72px] font-semibold tracking-[-0.03em] leading-[1.05] text-white max-w-4xl mx-auto">
              Ready to make every peso verifiable?
            </h2>
            <p data-footer-cta className="mt-4 text-sm sm:text-base text-white/65 max-w-xl mx-auto">
              Launch multi-signature approvals, transparent public ledgers, and on-chain escrow in minutes.
            </p>
            <div data-footer-cta className="mt-8 flex items-center justify-center">
              <GsapMagnetic>
                <div className="-rotate-2 hover:rotate-0 transition-transform duration-200">
                  {isConnected ? (
                    <OvertakeLink href="/dashboard" variant="lime" size="lg">
                      Open your workspace
                    </OvertakeLink>
                  ) : (
                    <OvertakeButton
                      onClick={login}
                      disabled={isLoading}
                      variant="lime"
                      size="lg"
                    >
                      {isLoading ? "Connecting..." : "Launch ChainBudget"}
                    </OvertakeButton>
                  )}
                </div>
              </GsapMagnetic>
            </div>
          </div>
        )}

        {/* 4-Column Mid Footer */}
        <div className="px-6 sm:px-10 lg:px-14 py-12 lg:py-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Col 1: Brand & Links */}
          <div className="space-y-4">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-white/10 border border-white/15 flex items-center justify-center p-1.5">
                <Image
                  src="/3D-Chainbudget.png"
                  alt="ChainBudget"
                  width={24}
                  height={24}
                  className="w-6 h-6 object-contain"
                />
              </div>
              <span className="font-display text-lg font-bold tracking-[-0.02em] text-white">
                ChainBudget
              </span>
            </Link>
            <p className="text-sm text-white/65 leading-relaxed">
              Non-custodial institutional treasury &amp; public budget transparency anchored on Polygon.
            </p>
            <div className="flex items-center gap-2 pt-1">
              <a
                href="https://github.com/Dranyl-23/Chainbudget"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="ChainBudget GitHub repository"
                className="w-10 h-10 rounded-xl bg-white/5 hover:bg-[#9efc65] hover:text-[#0b0b0c] border border-white/10 inline-flex items-center justify-center text-white/80 transition-colors"
              >
                <Code2 className="w-4 h-4" aria-hidden="true" />
              </a>
              <a
                href="mailto:support@chainbudget.org"
                aria-label="Email ChainBudget support"
                className="w-10 h-10 rounded-xl bg-white/5 hover:bg-[#9efc65] hover:text-[#0b0b0c] border border-white/10 inline-flex items-center justify-center text-white/80 transition-colors"
              >
                <Mail className="w-4 h-4" aria-hidden="true" />
              </a>
              <Link
                href="/explorer"
                aria-label="Public Transparency Explorer"
                className="w-10 h-10 rounded-xl bg-white/5 hover:bg-[#9efc65] hover:text-[#0b0b0c] border border-white/10 inline-flex items-center justify-center text-white/80 transition-colors"
              >
                <Globe className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          {/* Col 2: Platform */}
          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-4">Platform</h3>
            <ul className="space-y-2.5 text-sm text-white/65">
              <li>
                <Link href="/" className="hover:text-[#9efc65] transition-colors">
                  Home
                </Link>
              </li>
              <li>
                <Link href="/explorer" className="hover:text-[#9efc65] transition-colors">
                  Public Explorer
                </Link>
              </li>
              <li>
                <Link href="/verify" className="hover:text-[#9efc65] transition-colors">
                  Verify Receipt / Hash
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="hover:text-[#9efc65] transition-colors">
                  Workspace Dashboard
                </Link>
              </li>
            </ul>
          </div>

          {/* Col 3: Support & Legal */}
          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-4">Support</h3>
            <ul className="space-y-2.5 text-sm text-white/65">
              <li>
                <Link href="/tutorials" className="hover:text-[#9efc65] transition-colors">
                  Tutorials &amp; Video Guide
                </Link>
              </li>
              <li>
                <Link href="/help" className="hover:text-[#9efc65] transition-colors">
                  Help &amp; FAQs
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="hover:text-[#9efc65] transition-colors">
                  Data Privacy (RA 10173)
                </Link>
              </li>
            </ul>
          </div>

          {/* Col 4: Compliance & Institution */}
          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-4">Governance</h3>
            <p className="text-sm text-white/65 leading-relaxed mb-3">
              Built for student councils, cooperatives, LGUs, and NGOs. Cor Jesu College Capstone Project.
            </p>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-mono text-[#9efc65]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#9efc65]" aria-hidden="true" />
              Polygon Amoy · Chain 80002
            </div>
          </div>
        </div>

        {/* Oversized Subtle Watermark Wordmark (Overtake signature) */}
        <div
          aria-hidden="true"
          className="px-4 sm:px-10 select-none pointer-events-none overflow-hidden"
        >
          <p
            data-footer-watermark
            className="font-display font-bold tracking-[-0.04em] leading-[0.88] text-[13.5vw] sm:text-[12vw] xl:text-[210px] text-[#1e2b2b] text-center whitespace-nowrap will-change-transform"
          >
            ChainBudget
          </p>
        </div>

        {/* Bottom Copyright & Trust Badges */}
        <div className="px-6 sm:px-10 lg:px-14 py-6 border-t border-white/10 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-xs text-white/55 text-center md:text-left">
            © {new Date().getFullYear()} ChainBudget · Aligned with RA 10173 (Data Privacy Act) &amp; RA 10175 (Cybercrime Prevention)
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {["Polygon Amoy", "EIP-712 Multi-Sig", "Non-Custodial", "RA 10173"].map((badge) => (
              <span
                key={badge}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-[#0b0b0c] text-[11px] font-semibold"
              >
                <ShieldCheck className="w-3 h-3 text-[#122020]" aria-hidden="true" />
                {badge}
              </span>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}

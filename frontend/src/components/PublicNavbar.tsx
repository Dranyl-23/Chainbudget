"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  Menu,
  X,
  BookOpen,
  LifeBuoy,
  ShieldCheck,
  Search,
  Globe,
  ArrowUpRight,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { OvertakeButton, OvertakeLink, ThemeToggle, WaveText } from "@/components/ui/OvertakePrimitives";
import { gsap, registerGsap } from "@/lib/gsap";

const RESOURCE_ITEMS = [
  {
    href: "/tutorials",
    title: "Step-by-step tutorials",
    desc: "Wallet setup, org onboarding & video guide",
    icon: BookOpen,
  },
  {
    href: "/help",
    title: "Help & FAQs",
    desc: "Answers on multi-sig, DAO & troubleshooting",
    icon: LifeBuoy,
  },
  {
    href: "/privacy",
    title: "Data privacy (RA 10173)",
    desc: "Non-custodial architecture & DPA rights",
    icon: ShieldCheck,
  },
];

export default function PublicNavbar() {
  const pathname = usePathname();
  const { isConnected, login, isLoading } = useAuth();
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const resourcesMenuRef = useRef<HTMLDivElement>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!resourcesOpen) return;
    registerGsap();
    const menu = resourcesMenuRef.current;
    if (!menu) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        menu,
        { opacity: 0, y: -8, scale: 0.96 },
        { opacity: 1, y: 0, scale: 1, duration: 0.24, ease: "power3.out", clearProps: "transform,opacity" }
      );
      gsap.fromTo(
        menu.querySelectorAll("[data-nav-popover-item]"),
        { opacity: 0, y: 8 },
        { opacity: 1, y: 0, duration: 0.26, stagger: 0.045, ease: "power2.out", clearProps: "transform,opacity" }
      );
    });

    return () => mm.revert();
  }, [resourcesOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    registerGsap();
    const drawer = mobileDrawerRef.current;
    if (!drawer) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        drawer,
        { opacity: 0, y: -12 },
        { opacity: 1, y: 0, duration: 0.26, ease: "power3.out", clearProps: "transform,opacity" }
      );
      gsap.fromTo(
        drawer.querySelectorAll("[data-mobile-nav-item]"),
        { opacity: 0, x: -10 },
        { opacity: 1, x: 0, duration: 0.25, stagger: 0.035, ease: "power2.out", clearProps: "transform,opacity" }
      );
    });

    return () => mm.revert();
  }, [mobileMenuOpen]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setResourcesOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setResourcesOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, []);

  const navLinkClass = (href: string) => {
    const active = pathname === href || (href !== "/" && pathname?.startsWith(href));
    return `group inline-flex items-center px-3.5 py-2 rounded-full text-sm font-medium transition-colors ${
      active
        ? "bg-[var(--color-surface)] text-[var(--color-text)] font-semibold"
        : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]/70"
    }`;
  };

  return (
    <header className="sticky top-0 z-50 w-full bg-[var(--color-bg)]/90 backdrop-blur-md border-b border-[var(--color-border)]">
      <nav
        aria-label="Primary navigation"
        className="w-full max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-7 h-[76px] flex items-center justify-between md:grid md:grid-cols-[1fr_auto_1fr] gap-4"
      >
        {/* Left: Brand Mark */}
        <Link href="/" className="flex items-center gap-2.5 shrink-0 justify-self-start group">
          <div className="w-9 h-9 rounded-full bg-[#122020] flex items-center justify-center p-1.5 border border-white/10 shadow-xs">
            <Image
              src="/3D-Chainbudget.png"
              alt="ChainBudget logo"
              width={26}
              height={26}
              className="w-6 h-6 object-contain"
              priority
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-display text-lg font-bold tracking-[-0.03em] text-[var(--color-text)]">
              ChainBudget
            </span>
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[#9efc65] text-[#0b0b0c] hidden sm:inline-block">
              Amoy
            </span>
          </div>
        </Link>

        {/* Center: Desktop Nav Links + Overtake Dark Popover */}
        <div className="hidden md:flex items-center gap-1 justify-self-center">
          <Link href="/" className={navLinkClass("/")}>
            <WaveText>Home</WaveText>
          </Link>
          <Link href="/explorer" className={navLinkClass("/explorer")}>
            <WaveText>Explorer</WaveText>
          </Link>
          <Link href="/verify" className={navLinkClass("/verify")}>
            <WaveText>Verify</WaveText>
          </Link>

          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setResourcesOpen((prev) => !prev)}
              aria-expanded={resourcesOpen}
              aria-haspopup="menu"
              className={`group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-sm font-medium transition-colors cursor-pointer ${
                resourcesOpen || ["/tutorials", "/help", "/privacy"].includes(pathname || "")
                  ? "bg-[var(--color-surface)] text-[var(--color-text)] font-semibold"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]/70"
              }`}
            >
              <WaveText>Resources</WaveText>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  resourcesOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {resourcesOpen && (
              <div
                ref={resourcesMenuRef}
                role="menu"
                className="absolute left-1/2 -translate-x-1/2 mt-3 w-80 rounded-[22px] bg-[#122020] text-white border border-white/10 p-2.5 shadow-2xl"
              >
                {RESOURCE_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      data-nav-popover-item
                      href={item.href}
                      role="menuitem"
                      onClick={() => setResourcesOpen(false)}
                      className="flex items-start gap-3 p-2.5 rounded-2xl hover:bg-white/8 transition-colors group"
                    >
                      <div className="w-10 h-10 rounded-xl bg-white text-[#0b0b0c] flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white flex items-center justify-between gap-1">
                          <span>{item.title}</span>
                          <ArrowUpRight
                            className="w-3.5 h-3.5 text-[#9efc65] opacity-0 group-hover:opacity-100 transition-opacity"
                            aria-hidden="true"
                          />
                        </div>
                        <p className="text-xs text-white/60 leading-snug mt-0.5">{item.desc}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Theme Toggle + Overtake Primary Pill CTA + Mobile Hamburger */}
        <div className="flex items-center gap-2 justify-self-end">
          <ThemeToggle />

          {isConnected ? (
            <OvertakeLink href="/dashboard" size="sm" variant="primary">
              Dashboard
            </OvertakeLink>
          ) : (
            <OvertakeButton
              onClick={login}
              disabled={isLoading}
              size="sm"
              variant="primary"
            >
              {isLoading ? "Signing in..." : "Sign in"}
            </OvertakeButton>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileMenuOpen}
            className="md:hidden w-10 h-10 rounded-full inline-flex items-center justify-center border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? (
              <X className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Menu className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </nav>

      {/* Mobile Top-Down Drawer (Overtake mobile pattern) */}
      {mobileMenuOpen && (
        <>
          <div
            className="fixed inset-0 top-[76px] bg-black/45 backdrop-blur-sm z-40 md:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={mobileDrawerRef}
            className="md:hidden absolute top-[76px] left-0 right-0 z-50 bg-[var(--color-bg)] border-b border-[var(--color-border)] rounded-b-[28px] p-5 shadow-2xl"
          >
            <div className="flex flex-col gap-1.5">
              {[
                { href: "/", label: "Home", icon: Globe },
                { href: "/explorer", label: "Public Explorer", icon: Globe },
                { href: "/verify", label: "Verify Transaction", icon: Search },
                { href: "/tutorials", label: "Tutorials & Guides", icon: BookOpen },
                { href: "/help", label: "Help & FAQs", icon: LifeBuoy },
                { href: "/privacy", label: "Data Privacy (RA 10173)", icon: ShieldCheck },
              ].map((link) => {
                const active = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    data-mobile-nav-item
                    href={link.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between px-4 py-3 rounded-2xl text-base font-medium transition-colors ${
                      active
                        ? "bg-[var(--color-surface)] text-[var(--color-text)] font-semibold"
                        : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)]"
                    }`}
                  >
                    <span>{link.label}</span>
                    <ArrowUpRight className="w-4 h-4 opacity-50" aria-hidden="true" />
                  </Link>
                );
              })}
            </div>
          </div>
        </>
      )}
    </header>
  );
}

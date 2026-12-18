"use client";

import { useAuth } from "@/context/AuthContext";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ShieldCheck,
  Wallet,
  Lock,
  Vote,
  Sparkles,
  Check,
  X,
  ArrowUpRight,
  Search,
  Layers,
  Smartphone,
  ChevronRight,
  FileCheck2,
} from "lucide-react";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { EyebrowPill, OvertakeButton, OvertakeLink } from "@/components/ui/OvertakePrimitives";
import {
  GsapScrollProgress,
  GsapCountUp,
  GsapMagnetic,
  GsapInteractiveCard,
} from "@/components/ui/GsapMotion";
import { gsap, registerGsap } from "@/lib/gsap";

const SECTORS = [
  "Student Organizations",
  "Barangay LGUs",
  "Cooperatives",
  "NGOs & Foundations",
  "Homeowners Associations",
  "Churches & Ministries",
  "Sports Clubs",
  "Micro-Enterprises",
  "Community Fundraising",
  "Household Estates",
];

const TICKER_ITEMS = [
  "EIP-712 Multi-Sig",
  "Soulbound Member ID",
  "Gasless Relayer",
  "24h Safe Veto Delay",
  "Escrow Timeout Refund",
  "Gemini AI OCR",
  "Public Explorer",
  "RA 10173 Compliant",
];

const PILLARS = [
  {
    num: "01",
    title: "Multi-sig treasury",
    tag: "ChainBudgetTreasury.sol",
    metric: "2-of-N",
    metricLabel: "Required executive signatures",
    summary:
      "Every high-value disbursement is signed off-chain with EIP-712 typed data and verified on-chain by our smart contract vault before a single peso leaves.",
    points: [
      "Per-transaction threshold snapshot prevents retroactive rule tampering",
      "Gasless backend relayer executes verified bundles so officers never need POL",
      "Strict separation between Multisig Safe owner and automated relayer role",
    ],
    href: "/explorer",
    cta: "Inspect public vaults",
  },
  {
    num: "02",
    title: "Two-party smart escrow",
    tag: "ChainBudget.sol",
    metric: "30 days",
    metricLabel: "Configurable refund safety timeout",
    summary:
      "Lock milestone payments inside segregated vault balances. Releases require both organizational approval and cryptographic payee confirmation — never unilateral overrides.",
    points: [
      "Total locked escrow accounting prevents double-allocating vault reserves",
      "Automatic timeout refund protects organizations if vendors go silent",
      "Already-funded escrow withdrawals remain accessible even during pauses",
    ],
    href: "/verify",
    cta: "Verify an escrow hash",
  },
  {
    num: "03",
    title: "Constrained DAO governance",
    tag: "ChainBudgetDAO.sol",
    metric: "24 hours",
    metricLabel: "Post-vote Safe veto timelock",
    summary:
      "Soulbound token holders propose and vote on budget allocations with quorum locked at proposal creation, allow-listed execution targets, and a 24-hour Safe veto window.",
    points: [
      "Quorum snapshotted per proposal blocks late sybil member injection",
      "Per-proposal value caps & allow-listed target contracts constrain execution",
      "Real-time WebSocket vote tally updates across web and mobile apps",
    ],
    href: "/tutorials",
    cta: "Read governance guide",
  },
  {
    num: "04",
    title: "Gemini AI financial audits",
    tag: "Multi-Provider AI",
    metric: "1–10",
    metricLabel: "Automated proposal risk scoring",
    summary:
      "Scan physical receipts with OCR to auto-extract merchant, date, and totals, evaluate DAO proposal risk against treasury runway, and forecast category utilization.",
    points: [
      "Instant OCR extraction for physical invoices and liquidation receipts",
      "Treasury impact scoring flags oversized requests before voting opens",
      "Deterministic analytics fallback guarantees 100% uptime",
    ],
    href: "/help",
    cta: "Explore AI capabilities",
  },
];

const WORKFLOW_STEPS = [
  {
    num: "01",
    title: "Verify your organization",
    desc: "Submit legal or campus credentials into our encrypted AES-256-GCM document vault. Approved organizations receive an on-chain OrgRegistry attestation.",
    pill: "Encrypted KYC vault",
  },
  {
    num: "02",
    title: "Collect EIP-712 signatures",
    desc: "Officers submit expense requests with receipts, review AI risk scores, and sign approvals via MetaMask on desktop or biometric hardware keystore on mobile.",
    pill: "Non-custodial signing",
  },
  {
    num: "03",
    title: "Publish immutable proof",
    desc: "Approved disbursements settle on Polygon Amoy with a public transaction hash anyone can inspect in the Transparency Explorer or Verify portal.",
    pill: "100% auditable",
  },
];

const HISTOGRAM_BARS = [
  { h: "42%", pink: false },
  { h: "56%", pink: false },
  { h: "48%", pink: false },
  { h: "68%", pink: false },
  { h: "96%", pink: true },
  { h: "88%", pink: true },
  { h: "62%", pink: false },
  { h: "52%", pink: false },
  { h: "44%", pink: false },
];

export default function LandingPage() {
  const {
    isConnected,
    isAsgardeoAuthenticated,
    login,
    register,
    linkMetaMask,
    isLoading,
    error,
    user,
  } = useAuth();
  const router = useRouter();
  const [activePillar, setActivePillar] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);
  const pillarPanelRef = useRef<HTMLDivElement>(null);
  const stepPanelRef = useRef<HTMLDivElement>(null);
  const isFirstPillar = useRef(true);
  const isFirstStep = useRef(true);

  useEffect(() => {
    if (isConnected && user) {
      const params =
        typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
      const rawRedirect = params?.get("redirect") || "";
      const isSafeRelativeRedirect =
        rawRedirect.startsWith("/") &&
        !rawRedirect.startsWith("//") &&
        !rawRedirect.includes("\\") &&
        !/[\u0000-\u001F\u007F]/.test(rawRedirect);
      router.push(isSafeRelativeRedirect ? rawRedirect : "/dashboard");
    }
  }, [isConnected, user, router]);

  // Warm the dashboard route (JS chunks + RSC payload) as soon as we know sign-in is in
  // progress or complete, so navigation after the OAuth redirect doesn't start from zero.
  useEffect(() => {
    const hasAuthCode =
      typeof window !== "undefined" && new URLSearchParams(window.location.search).has("code");
    if (hasAuthCode || isAsgardeoAuthenticated || isConnected) {
      router.prefetch("/dashboard");
    }
  }, [isAsgardeoAuthenticated, isConnected, router]);

  // Master GSAP Hero + ScrollTrigger choreography
  useEffect(() => {
    registerGsap();
    const root = pageRef.current;
    if (!root) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      // 1. Hero Entrance Timeline
      const heroTl = gsap.timeline({ defaults: { ease: "power3.out" } });
      heroTl
        .from(root.querySelectorAll("[data-hero-eyebrow]"), {
          opacity: 0,
          y: 16,
          duration: 0.5,
          clearProps: "transform,opacity",
        })
        .from(
          root.querySelectorAll("[data-hero-title]"),
          {
            opacity: 0,
            y: 28,
            duration: 0.72,
            clearProps: "transform,opacity",
          },
          "-=0.32"
        )
        .from(
          root.querySelectorAll("[data-hero-pill]"),
          {
            opacity: 0,
            scale: 0.72,
            duration: 0.55,
            ease: "back.out(1.7)",
            clearProps: "transform,opacity",
          },
          "-=0.45"
        )
        .from(
          root.querySelectorAll("[data-hero-sub]"),
          {
            opacity: 0,
            y: 18,
            duration: 0.55,
            clearProps: "transform,opacity",
          },
          "-=0.35"
        )
        .from(
          root.querySelectorAll("[data-hero-cta]"),
          {
            opacity: 0,
            y: 16,
            duration: 0.5,
            clearProps: "transform,opacity",
          },
          "-=0.32"
        )
        .from(
          root.querySelectorAll("[data-hero-bento]"),
          {
            opacity: 0,
            y: 30,
            scale: 0.97,
            duration: 0.65,
            stagger: 0.1,
            clearProps: "transform,opacity",
          },
          "-=0.25"
        );

      // Ambient chevron wave inside the ₱ >>> pill
      const chevrons = root.querySelectorAll("[data-hero-chevron]");
      if (chevrons.length > 0) {
        gsap.to(chevrons, {
          x: 3,
          opacity: 1,
          duration: 0.65,
          stagger: { each: 0.15, repeat: -1, yoyo: true },
          ease: "sine.inOut",
        });
      }

      // 2. Editorial Point of View Reveal
      const editorialSection = root.querySelector("[data-editorial-section]");
      if (editorialSection) {
        gsap.from(editorialSection.querySelectorAll("[data-editorial-reveal]"), {
          opacity: 0,
          y: 26,
          duration: 0.68,
          stagger: 0.12,
          ease: "power3.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: editorialSection,
            start: "top 84%",
            once: true,
          },
        });
      }

      // 3. 4-Pillar Dark Showcase Entrance
      const pillarSection = root.querySelector("[data-pillar-section]");
      if (pillarSection) {
        gsap.from(pillarSection.querySelectorAll("[data-pillar-tab]"), {
          opacity: 0,
          x: -20,
          duration: 0.55,
          stagger: 0.08,
          ease: "power3.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: pillarSection,
            start: "top 80%",
            once: true,
          },
        });
      }

      // 4. Asymmetric Metrics Bento + Animated 9-Bar Histogram
      const metricsSection = root.querySelector("[data-metrics-section]");
      if (metricsSection) {
        gsap.from(metricsSection.querySelectorAll("[data-metrics-card]"), {
          opacity: 0,
          y: 28,
          scale: 0.97,
          duration: 0.65,
          stagger: 0.1,
          ease: "power3.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: metricsSection,
            start: "top 82%",
            once: true,
          },
        });

        const bars = metricsSection.querySelectorAll("[data-histogram-bar]");
        if (bars.length > 0) {
          gsap.from(bars, {
            scaleY: 0,
            transformOrigin: "bottom center",
            duration: 0.65,
            stagger: { each: 0.055, from: "start" },
            ease: "back.out(1.4)",
            clearProps: "transform",
            scrollTrigger: {
              trigger: metricsSection,
              start: "top 78%",
              once: true,
            },
          });
        }
      }

      // 5. KPI Trio + 3-Step Process Reveal
      const processSection = root.querySelector("[data-process-section]");
      if (processSection) {
        gsap.from(processSection.querySelectorAll("[data-kpi-stat]"), {
          opacity: 0,
          y: 22,
          scale: 0.96,
          duration: 0.55,
          stagger: 0.1,
          ease: "power3.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: processSection,
            start: "top 84%",
            once: true,
          },
        });

        gsap.from(processSection.querySelectorAll("[data-process-card]"), {
          opacity: 0,
          y: 26,
          duration: 0.65,
          stagger: 0.12,
          ease: "power3.out",
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: processSection.querySelector("[data-process-grid]") || processSection,
            start: "top 84%",
            once: true,
          },
        });
      }

      // 6. Comparison Block (Left vs Right + Spring VS Badge)
      const compareSection = root.querySelector("[data-compare-section]");
      if (compareSection) {
        const compareTl = gsap.timeline({
          scrollTrigger: {
            trigger: compareSection,
            start: "top 80%",
            once: true,
          },
        });

        compareTl
          .from(compareSection.querySelectorAll("[data-compare-left]"), {
            opacity: 0,
            x: -26,
            duration: 0.65,
            ease: "power3.out",
            clearProps: "transform,opacity",
          })
          .from(
            compareSection.querySelectorAll("[data-compare-right]"),
            {
              opacity: 0,
              x: 26,
              duration: 0.65,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            "<"
          )
          .from(
            compareSection.querySelectorAll("[data-compare-vs]"),
            {
              opacity: 0,
              scale: 0.35,
              rotation: -20,
              duration: 0.6,
              ease: "back.out(1.8)",
              clearProps: "transform,opacity",
            },
            "-=0.4"
          )
          .from(
            compareSection.querySelectorAll("[data-compare-callout]"),
            {
              opacity: 0,
              y: 20,
              duration: 0.55,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            "-=0.25"
          );
      }
    }, root);

    return () => mm.revert();
  }, []);

  // Interactive Pillar Tab Switch Transition
  useEffect(() => {
    if (isFirstPillar.current) {
      isFirstPillar.current = false;
      return;
    }
    registerGsap();
    const panel = pillarPanelRef.current;
    if (!panel) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        panel.querySelectorAll("[data-pillar-animate]"),
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.38,
          stagger: 0.045,
          ease: "power3.out",
          clearProps: "transform,opacity",
        }
      );
    });

    return () => mm.revert();
  }, [activePillar]);

  // Interactive Workflow Step Switch Transition
  useEffect(() => {
    if (isFirstStep.current) {
      isFirstStep.current = false;
      return;
    }
    registerGsap();
    const panel = stepPanelRef.current;
    if (!panel) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        panel,
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.36,
          ease: "power3.out",
          clearProps: "transform,opacity",
        }
      );
    });

    return () => mm.revert();
  }, [activeStep]);

  const currentPillar = PILLARS[activePillar];
  const currentStep = WORKFLOW_STEPS[activeStep];

  return (
    <div ref={pageRef} className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)] overflow-x-clip">
      <GsapScrollProgress />
      <PublicNavbar />

      <main className="flex-1">
        {/* ── 1. HERO SECTION (Overtake Soft Rounded Container + Grid Lines) ── */}
        <section className="px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 max-w-[1920px] mx-auto">
          <div className="ot-section-shell ot-grid-lines relative overflow-hidden px-5 sm:px-8 lg:px-10 pt-10 sm:pt-14 lg:pt-16 pb-6 sm:pb-8 lg:pb-10">
            {/* Centered Eyebrow + Display Headline */}
            <div className="max-w-5xl mx-auto text-center">
              <div data-hero-eyebrow className="inline-block">
                <EyebrowPill variant="surface">Institutional Web3 Treasury</EyebrowPill>
              </div>

              <h1 data-hero-title className="mt-6 font-display text-[38px] sm:text-[58px] lg:text-[76px] xl:text-[84px] font-semibold tracking-[-0.035em] leading-[1.05] text-[var(--color-text)]">
                Transparent budgets{" "}
                <span data-hero-pill className="inline-flex items-center gap-1.5 align-middle mx-1 px-3.5 sm:px-4 py-1 sm:py-1.5 rounded-full bg-[#0b0b0c] text-[#9efc65] text-2xl sm:text-4xl lg:text-[46px] font-mono font-semibold shadow-sm border border-white/10">
                  <span>₱</span>
                  <ChevronRight data-hero-chevron className="w-5 h-5 sm:w-7 sm:h-7 -mx-1.5 opacity-45" aria-hidden="true" />
                  <ChevronRight data-hero-chevron className="w-5 h-5 sm:w-7 sm:h-7 -mx-1.5 opacity-70" aria-hidden="true" />
                  <ChevronRight data-hero-chevron className="w-5 h-5 sm:w-7 sm:h-7 -ml-1.5 opacity-95" aria-hidden="true" />
                </span>
                <br className="hidden sm:inline" /> anchored on Polygon.
              </h1>

              {/* Subheadline with Overtake inline colored keyword chips */}
              <p data-hero-sub className="mt-6 text-base sm:text-lg lg:text-[19px] text-[var(--color-text-muted)] max-w-3xl mx-auto leading-[1.65]">
                Replace opaque spreadsheets with{" "}
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-[#ffbcfc] text-[#0b0b0c] font-semibold text-sm sm:text-base mx-0.5">
                  multi-sig
                </span>{" "}
                approvals,{" "}
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-[#fde589] text-[#0b0b0c] font-semibold text-sm sm:text-base mx-0.5">
                  non-custodial
                </span>{" "}
                wallets, and{" "}
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c] font-semibold text-sm sm:text-base mx-0.5">
                  publicly verifiable
                </span>{" "}
                ledgers for organizations.
              </p>

              {error && (
                <div
                  role="alert"
                  className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-500/12 border border-rose-500/25"
                >
                  {error}
                </div>
              )}

              {/* Primary + Secondary Overtake Pill CTAs */}
              <div data-hero-cta className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
                {!isLoading && isAsgardeoAuthenticated && user && !isConnected ? (
                  <GsapMagnetic>
                    <OvertakeButton
                      onClick={linkMetaMask}
                      disabled={isLoading}
                      variant="primary"
                      size="lg"
                      icon={<Wallet className="w-4 h-4" />}
                    >
                      {isLoading ? "Linking wallet..." : "Link MetaMask wallet"}
                    </OvertakeButton>
                  </GsapMagnetic>
                ) : (
                  <>
                    <GsapMagnetic>
                      <OvertakeButton
                        onClick={login}
                        disabled={isLoading}
                        variant="primary"
                        size="lg"
                      >
                        {isLoading ? "Authenticating..." : "Get started free"}
                      </OvertakeButton>
                    </GsapMagnetic>

                    <OvertakeLink href="/explorer" variant="outline" size="lg" showArrow={false}>
                      Explore public ledgers
                    </OvertakeLink>
                  </>
                )}
              </div>

              <div data-hero-cta className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-[var(--color-text-muted)]">
                <button
                  type="button"
                  onClick={register}
                  disabled={isLoading}
                  className="hover:text-[var(--color-text)] underline underline-offset-4 transition-colors cursor-pointer"
                >
                  Register new account
                </button>
                <span aria-hidden="true">·</span>
                <Link
                  href="/verify"
                  className="inline-flex items-center gap-1 hover:text-[var(--color-text)] underline underline-offset-4 transition-colors"
                >
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  Verify a receipt or tx hash
                </Link>
              </div>
            </div>

            {/* 3-Card Hero Bento Grid (Exact Overtake composition) */}
            <div className="mt-12 lg:mt-14 grid grid-cols-1 md:grid-cols-3 gap-4 lg:gap-5">
              {/* Bento 1: Brand + Live Vault Preview Card */}
              <div data-hero-bento>
                <GsapInteractiveCard className="h-full">
                  <div className="ot-card p-6 lg:p-8 flex flex-col justify-between min-h-[250px] lg:min-h-[275px] h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-surface)] text-xs font-medium text-[var(--color-text)]">
                    <span className="w-2 h-2 rounded-full bg-[#15803d] dark:bg-[#9efc65]" aria-hidden="true" />
                    Polygon Amoy Live
                  </span>
                  <span className="text-xs font-mono text-[var(--color-text-muted)]">Chain 80002</span>
                </div>

                <div className="my-5 flex items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl bg-[#122020] flex items-center justify-center p-2.5 shrink-0 shadow-sm">
                    <Image
                      src="/3D-Chainbudget.png"
                      alt="ChainBudget Vault"
                      width={48}
                      height={48}
                      className="w-11 h-11 object-contain"
                    />
                  </div>
                  <div>
                    <p className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)] leading-snug">
                      Non-custodial multi-sig vaults
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)] mt-1">
                      Keys never leave your MetaMask or biometric mobile keystore.
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--color-border)] flex items-center justify-between text-xs">
                  <span className="text-[var(--color-text-muted)]">Gasless relayer</span>
                  <span className="font-mono font-semibold text-[var(--color-text)]">EIP-712 verified</span>
                </div>
                  </div>
                </GsapInteractiveCard>
              </div>

              {/* Bento 2: Signature Overtake Dark Forest Dot-Matrix Metric Card */}
              <div data-hero-bento>
                <GsapInteractiveCard className="h-full">
                  <div className="ot-anchor-dark ot-dot-matrix p-6 lg:p-8 flex flex-col justify-between min-h-[250px] lg:min-h-[275px] h-full">
                    <div className="flex items-center justify-between">
                      <span className="px-3 py-1 rounded-full bg-white/10 border border-white/10 text-xs font-medium text-white/85">
                        Audit coverage
                      </span>
                      <ShieldCheck className="w-5 h-5 text-[#9efc65]" aria-hidden="true" />
                    </div>

                    <div className="my-4">
                      <p className="font-display text-5xl sm:text-6xl font-semibold tracking-[-0.03em] text-[#9efc65] tabular-nums">
                        <GsapCountUp to={100} duration={1.35} immediate suffix="%" />
                      </p>
                      <p className="text-sm font-medium text-white mt-1.5">
                        Cryptographically verifiable ledger
                      </p>
                    </div>

                    <p className="text-xs text-white/65 leading-relaxed">
                      Every approved expense, DAO decision, and organization attestation anchors permanently on-chain.
                    </p>
                  </div>
                </GsapInteractiveCard>
              </div>

              {/* Bento 3: Clarity & RBAC Cluster Card */}
              <div data-hero-bento>
                <GsapInteractiveCard className="h-full">
                  <div className="ot-card p-6 lg:p-8 flex flex-col justify-between min-h-[250px] lg:min-h-[275px] h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-3 py-1 rounded-full bg-[#ffbcfc] text-[#0b0b0c] text-xs font-semibold">
                    Zero single-key risk
                  </span>
                  <Lock className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" />
                </div>

                <div className="my-4">
                  <p className="font-display text-xl font-semibold tracking-[-0.02em] text-[var(--color-text)] leading-snug">
                    Built for clarity across every committee tier.
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)] mt-1.5 leading-relaxed">
                    Four-level Soulbound RBAC separates requesters, finance officers, executive approvers, and public auditors.
                  </p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[var(--color-border)]">
                  <div className="flex -space-x-2" aria-label="Role hierarchy levels 1 to 4">
                    {[
                      { label: "L1", bg: "bg-[#0b0b0c] text-[#9efc65]" },
                      { label: "L2", bg: "bg-[#122020] text-white" },
                      { label: "L3", bg: "bg-[#fde589] text-[#0b0b0c]" },
                      { label: "L4", bg: "bg-[#ffbcfc] text-[#0b0b0c]" },
                    ].map((r) => (
                      <span
                        key={r.label}
                        className={`w-8 h-8 rounded-full ${r.bg} border-2 border-[var(--color-surface-card)] inline-flex items-center justify-center text-[10px] font-mono font-bold`}
                      >
                        {r.label}
                      </span>
                    ))}
                  </div>
                  <span className="text-xs font-medium text-[var(--color-text-muted)]">
                    4 RBAC tiers
                  </span>
                </div>
                  </div>
                </GsapInteractiveCard>
              </div>
            </div>
          </div>
        </section>

        {/* ── 2. TRUSTED SECTORS MARQUEE BAR ── */}
        <section className="py-12 sm:py-16 w-full max-w-[1920px] mx-auto px-3 sm:px-5 lg:px-6">
          <p className="text-center text-xs sm:text-sm font-medium text-[var(--color-text-muted)] mb-6">
            Designed for 10 institutional &amp; community governance categories across the Philippines
          </p>
          <div className="relative overflow-hidden">
            <div
              className="pointer-events-none absolute left-0 top-0 bottom-0 w-16 sm:w-24 z-10"
              style={{
                background: "linear-gradient(90deg, var(--color-bg) 0%, transparent 100%)",
              }}
            />
            <div
              className="pointer-events-none absolute right-0 top-0 bottom-0 w-16 sm:w-24 z-10"
              style={{
                background: "linear-gradient(270deg, var(--color-bg) 0%, transparent 100%)",
              }}
            />
            <div className="flex w-max items-center gap-3 animate-ot-marquee-slow">
              {[...SECTORS, ...SECTORS].map((sector, idx) => (
                <span
                  key={`${sector}-${idx}`}
                  className="px-4 py-2 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-xs sm:text-sm font-display font-medium text-[var(--color-text-muted)] whitespace-nowrap"
                >
                  {sector}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ── 3. EDITORIAL POINT OF VIEW (Overtake Editorial Typography Statement) ── */}
        <section data-editorial-section className="py-14 sm:py-20 px-4 sm:px-8 max-w-6xl mx-auto text-center">
          <div data-editorial-reveal className="inline-block">
            <EyebrowPill variant="surface">Our point of view</EyebrowPill>
          </div>
          <h2 data-editorial-reveal className="mt-7 font-display text-3xl sm:text-5xl lg:text-[56px] font-medium tracking-[-0.03em] leading-[1.12] text-[var(--color-text)]">
            Every disbursement should carry mathematical proof —{" "}
            <span className="text-[var(--color-text-muted)]/60">
              not an editable spreadsheet, not a buried receipt photo, and never one person holding the keys.
            </span>
          </h2>
          <p data-editorial-reveal className="mt-6 text-sm sm:text-base text-[var(--color-text-muted)] max-w-2xl mx-auto leading-relaxed">
            ChainBudget combines enterprise SSO with non-custodial cryptographic signatures so student councils, LGUs, and cooperatives gain institutional auditability without blockchain friction.
          </p>
        </section>

        {/* ── 4. 4-PILLAR INTERACTIVE DARK SHOWCASE (Overtake `#0b0b0c` Section) ── */}
        <section data-pillar-section className="px-3 sm:px-5 lg:px-6 py-6 max-w-[1920px] mx-auto">
          <div className="ot-obsidian-section ot-grid-lines-dark px-5 sm:px-10 lg:px-14 xl:px-16 py-14 sm:py-20">
            <div className="text-center max-w-3xl mx-auto mb-12">
              <EyebrowPill variant="dark">System architecture</EyebrowPill>
              <h2 className="mt-5 font-display text-3xl sm:text-5xl font-medium tracking-[-0.025em] leading-[1.1] text-white">
                Where every peso gets verified.
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch max-w-[1600px] mx-auto">
              {/* Left: 01–04 Interactive Numbered Tabs */}
              <div className="lg:col-span-5 flex flex-col gap-2.5" role="tablist" aria-label="Platform architecture pillars">
                {PILLARS.map((pillar, idx) => {
                  const isActive = idx === activePillar;
                  return (
                    <button
                      key={pillar.num}
                      data-pillar-tab
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActivePillar(idx)}
                      className={`w-full text-left px-5 py-4 rounded-[20px] border transition-all cursor-pointer flex items-center justify-between gap-4 ${
                        isActive
                          ? "bg-[#171718] border-white/15 text-white shadow-lg"
                          : "bg-transparent border-white/6 text-white/60 hover:bg-white/5 hover:text-white"
                      }`}
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <span
                          className={`font-mono text-sm font-semibold shrink-0 ${
                            isActive ? "text-[#9efc65]" : "text-white/35"
                          }`}
                        >
                          {pillar.num}
                        </span>
                        <span className="font-display text-lg sm:text-xl font-medium tracking-[-0.02em] truncate">
                          {pillar.title}
                        </span>
                      </div>
                      <ArrowUpRight
                        className={`w-4 h-4 shrink-0 transition-transform ${
                          isActive ? "text-[#9efc65] translate-x-0.5 -translate-y-0.5" : "text-white/25"
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>

              {/* Right: Active Pillar Showcase Card */}
              <div
                ref={pillarPanelRef}
                role="tabpanel"
                className="lg:col-span-7 rounded-[24px] bg-[#122020] border border-white/10 p-6 sm:p-8 flex flex-col justify-between gap-6"
              >
                <div>
                  <div data-pillar-animate className="flex flex-wrap items-center justify-between gap-3 mb-5">
                    <span className="px-3 py-1 rounded-full bg-white/10 border border-white/10 font-mono text-xs text-[#9efc65]">
                      {currentPillar.tag}
                    </span>
                    <div className="text-right">
                      <span className="font-display text-3xl sm:text-4xl font-semibold text-[#9efc65] tabular-nums">
                        {currentPillar.metric}
                      </span>
                      <p className="text-[11px] text-white/60">{currentPillar.metricLabel}</p>
                    </div>
                  </div>

                  <h3 data-pillar-animate className="font-display text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-white mb-3">
                    {currentPillar.title}
                  </h3>
                  <p data-pillar-animate className="text-sm sm:text-base text-white/75 leading-relaxed mb-6">
                    {currentPillar.summary}
                  </p>

                  <ul className="space-y-2.5">
                    {currentPillar.points.map((pt) => (
                      <li key={pt} data-pillar-animate className="flex items-start gap-2.5 text-sm text-white/85">
                        <span className="w-5 h-5 rounded-full bg-[#9efc65] text-[#0b0b0c] inline-flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                        </span>
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-4 flex-wrap">
                  <OvertakeLink href={currentPillar.href} variant="light" size="sm">
                    {currentPillar.cta}
                  </OvertakeLink>
                  <span className="text-xs font-mono text-white/45">
                    Pillar {currentPillar.num} / 04
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 5. SIGNATURE CANDY-PINK CAPABILITY TICKER (`#ffbcfc`) ── */}
        <section className="px-3 sm:px-5 lg:px-6 py-4 max-w-[1920px] mx-auto" aria-label="Core capabilities">
          <div className="overflow-hidden rounded-full bg-[#ffbcfc] text-[#0b0b0c] py-3.5 border border-[#0b0b0c]/10">
            <div className="flex w-max items-center gap-6 animate-ot-marquee">
              {[...TICKER_ITEMS, ...TICKER_ITEMS].map((item, idx) => (
                <div key={`${item}-${idx}`} className="inline-flex items-center gap-6">
                  <span className="font-display text-sm sm:text-base font-semibold tracking-[-0.01em] whitespace-nowrap">
                    {item}
                  </span>
                  <span
                    className="w-6 h-6 rounded-full bg-white text-[#0b0b0c] inline-flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <Sparkles className="w-3 h-3" />
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── 6. ASYMMETRIC METRICS BENTO (Exact Overtake Yellow + Gray Histogram + Dark 100% Card) ── */}
        <section data-metrics-section className="py-14 sm:py-20 px-3 sm:px-5 lg:px-6 max-w-[1920px] mx-auto">
          <div className="text-center mb-12">
            <EyebrowPill variant="surface">Transparency you can point at</EyebrowPill>
            <h2 className="mt-5 font-display text-3xl sm:text-5xl font-medium tracking-[-0.025em] leading-[1.1] text-[var(--color-text)]">
              Proof that stands up to any audit.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-5">
            {/* Top-Left: Warm Butter Yellow Card (#fde589) */}
            <div data-metrics-card className="rounded-[26px] bg-[#fde589] text-[#0b0b0c] p-7 sm:p-8 flex flex-col justify-between min-h-[270px] border border-[#0b0b0c]/10">
              <div className="flex items-center justify-between">
                <span className="px-3.5 py-1 rounded-full bg-[#0b0b0c] text-white text-xs font-semibold">
                  Settlement finality
                </span>
                <Layers className="w-5 h-5 text-[#0b0b0c]/70" aria-hidden="true" />
              </div>

              <div className="mt-8">
                <p className="font-display text-5xl sm:text-6xl font-semibold tracking-[-0.03em] tabular-nums">
                  &lt; 2s
                </p>
                <p className="mt-2.5 text-sm text-[#0b0b0c]/80 max-w-sm leading-relaxed">
                  Polygon block finality locks approved transactions into an immutable ledger almost instantly — zero paper delays.
                </p>
              </div>
            </div>

            {/* Top-Right: Cool Gray Card with 9-Bar Pink-Highlighted Pill Histogram */}
            <div data-metrics-card className="rounded-[26px] bg-[var(--color-surface)] border border-[var(--color-border)] p-7 sm:p-8 flex flex-col justify-between min-h-[270px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-display font-semibold text-[var(--color-text)]">
                  Approval consensus
                </span>
                <span className="px-3 py-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] text-xs font-medium text-[var(--color-text-muted)]">
                  Maker-checker
                </span>
              </div>

              <div className="my-5 text-center">
                <p className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] text-[var(--color-text)] tabular-nums">
                  2-of-N
                </p>
                <p className="text-xs text-[var(--color-text-muted)] mt-1">
                  Independent cryptographic signers per high-value release
                </p>
              </div>

              {/* Overtake 9-bar pill histogram with 2 candy-pink peaks */}
              <div className="h-20 flex items-end justify-between gap-2 pt-2" aria-hidden="true">
                {HISTOGRAM_BARS.map((bar, i) => (
                  <div
                    key={i}
                    data-histogram-bar
                    style={{ height: bar.h }}
                    className={`flex-1 rounded-xl transition-colors ${
                      bar.pink
                        ? "bg-[#ffbcfc] shadow-xs"
                        : "bg-black/12 dark:bg-white/14"
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Bottom Full-Width: Deep Forest-Slate Anchor Card (#122020) */}
            <div data-metrics-card className="md:col-span-2 rounded-[26px] bg-[#122020] text-white border border-white/10 p-7 sm:p-10 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
              {/* Left Pill-Framed Visual Badge */}
              <div className="md:col-span-5 flex items-center justify-center">
                <div className="w-full max-w-[300px] aspect-[16/10] rounded-full bg-[#1e2b2b] border border-white/12 flex flex-col items-center justify-center p-6 text-center relative overflow-hidden">
                  <div className="flex items-center gap-4 mb-2.5">
                    <Image
                      src="/3D-Chainbudget.png"
                      alt="ChainBudget"
                      width={44}
                      height={44}
                      className="w-11 h-11 object-contain"
                    />
                    <span className="text-white/30 font-mono text-sm">×</span>
                    <Image
                      src="/Matic-logo.png"
                      alt="Polygon"
                      width={38}
                      height={38}
                      className="w-9 h-9 object-contain"
                    />
                  </div>
                  <span className="font-display text-sm font-semibold text-white tracking-[-0.01em]">
                    Verified Public Explorer
                  </span>
                  <span className="text-[11px] font-mono text-[#9efc65] mt-0.5">
                    Polygon Amoy + EIP-712
                  </span>
                </div>
              </div>

              {/* Right Big Lime Stat + White Pill CTA */}
              <div className="md:col-span-7 flex flex-col items-start">
                <p className="text-sm text-white/70 font-medium">
                  On-chain receipt &amp; attestation traceability
                </p>
                <p className="font-display text-6xl sm:text-7xl font-semibold tracking-[-0.03em] text-[#9efc65] tabular-nums mt-1">
                  <GsapCountUp to={100} duration={1.3} suffix="%" />
                </p>
                <p className="text-sm text-white/65 max-w-md mt-2 leading-relaxed">
                  Students, members, donors, and external auditors can independently inspect public vaults and verify receipts without logging in.
                </p>
                <div className="mt-6">
                  <OvertakeLink href="/explorer" variant="light" size="md">
                    Open public explorer
                  </OvertakeLink>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 7. KPI TRIO + 3-STEP INTERACTIVE PROCESS ── */}
        <section data-process-section className="py-12 sm:py-16 px-3 sm:px-5 lg:px-6 max-w-[1920px] mx-auto">
          <div className="text-center mb-10">
            <EyebrowPill variant="surface">The numbers behind the trust</EyebrowPill>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 text-center mb-14">
            <div data-kpi-stat className="p-4">
              <p className="font-display text-5xl sm:text-7xl font-semibold tracking-[-0.035em] text-[var(--color-text)] tabular-nums">
                <GsapCountUp
                  to={4}
                  duration={1.1}
                  suffix={<span className="text-[#c94fc4] dark:text-[#ffbcfc]">×</span>}
                />
              </p>
              <p className="text-sm text-[var(--color-text-muted)] mt-2">
                Soulbound RBAC governance tiers
              </p>
            </div>
            <div data-kpi-stat className="p-4">
              <p className="font-display text-5xl sm:text-7xl font-semibold tracking-[-0.035em] text-[var(--color-text)] tabular-nums">
                0<span className="text-[#c94fc4] dark:text-[#ffbcfc]">%</span>
              </p>
              <p className="text-sm text-[var(--color-text-muted)] mt-2">
                Private keys stored on servers
              </p>
            </div>
            <div data-kpi-stat className="p-4">
              <p className="font-display text-5xl sm:text-7xl font-semibold tracking-[-0.035em] text-[var(--color-text)] tabular-nums">
                <GsapCountUp
                  to={24}
                  duration={1.25}
                  suffix={<span className="text-[#c94fc4] dark:text-[#ffbcfc]">h</span>}
                />
              </p>
              <p className="text-sm text-[var(--color-text-muted)] mt-2">
                DAO Safe veto delay window
              </p>
            </div>
          </div>

          {/* 2-Column Process Split */}
          <div data-process-grid className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left: Desktop + Mobile Parity Highlight */}
            <div data-process-card className="lg:col-span-5 rounded-[26px] bg-[var(--color-surface)] border border-[var(--color-border)] p-7 sm:p-8 flex flex-col justify-between gap-6">
              <div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] text-xs font-medium text-[var(--color-text)]">
                  <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                  Web + Mobile unified
                </span>
                <h3 className="mt-5 font-display text-3xl sm:text-4xl font-medium tracking-[-0.025em] text-[var(--color-text)] leading-[1.12]">
                  How trust compounds.
                </h3>
                <p className="mt-3 text-sm text-[var(--color-text-muted)] leading-relaxed">
                  Approve disbursements from the web workspace with MetaMask or sign on the go using our React Native app&apos;s hardware-backed biometric keystore.
                </p>
              </div>

              <div className="rounded-2xl bg-[#122020] text-white p-5 border border-white/10 flex items-center justify-between gap-4">
                <div>
                  <p className="font-display text-2xl font-semibold text-[#9efc65]">3 simple steps</p>
                  <p className="text-xs text-white/65 mt-0.5">
                    From org verification to on-chain settlement
                  </p>
                </div>
                <FileCheck2 className="w-8 h-8 text-[#9efc65] shrink-0" aria-hidden="true" />
              </div>
            </div>

            {/* Right: Interactive 01 / 02 / 03 Step Selector */}
            <div data-process-card className="lg:col-span-7 rounded-[26px] bg-[var(--color-surface-card)] border border-[var(--color-border)] p-7 sm:p-8 flex flex-col justify-between gap-6">
              <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Onboarding workflow steps">
                {WORKFLOW_STEPS.map((s, idx) => {
                  const active = idx === activeStep;
                  return (
                    <button
                      key={s.num}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveStep(idx)}
                      className={`px-4 py-2 rounded-full text-xs font-mono font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-[#0b0b0c] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c]"
                          : "bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                      }`}
                    >
                      Step {s.num}
                    </button>
                  );
                })}
              </div>

              <div ref={stepPanelRef} role="tabpanel" className="my-2">
                <span className="inline-block px-3 py-1 rounded-full bg-[#fde589] text-[#0b0b0c] text-xs font-semibold mb-4">
                  {currentStep.pill}
                </span>
                <div className="flex items-baseline gap-3">
                  <span className="font-mono text-2xl font-semibold text-[var(--color-text-muted)]">
                    {currentStep.num}
                  </span>
                  <h4 className="font-display text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-[var(--color-text)]">
                    {currentStep.title}
                  </h4>
                </div>
                <p className="mt-3 text-sm sm:text-base text-[var(--color-text-muted)] leading-relaxed max-w-xl">
                  {currentStep.desc}
                </p>
              </div>

              <div className="pt-4 border-t border-[var(--color-border)] flex items-center justify-between flex-wrap gap-3">
                <OvertakeLink href="/tutorials" variant="outline" size="sm" showArrow={false}>
                  View step-by-step tutorials
                </OvertakeLink>
                <Link
                  href="/verify"
                  className="text-xs font-semibold text-[var(--color-text)] hover:underline underline-offset-4 inline-flex items-center gap-1"
                >
                  Try receipt verification <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── 8. COMPARISON BLOCK (Overtake "Same budget. Different math." with Dark vs Lime Cards + VS Badge) ── */}
        <section data-compare-section className="px-3 sm:px-5 lg:px-6 py-6 max-w-[1920px] mx-auto">
          <div className="ot-obsidian-section px-5 sm:px-10 lg:px-14 xl:px-16 py-14 sm:py-20">
            <div className="text-center max-w-2xl mx-auto mb-12">
              <EyebrowPill variant="dark">Why switch</EyebrowPill>
              <h2 className="mt-5 font-display text-3xl sm:text-5xl font-medium tracking-[-0.025em] leading-[1.1] text-white">
                Same budget. Different accountability.
              </h2>
            </div>

            <div className="relative grid grid-cols-1 lg:grid-cols-2 gap-5 lg:gap-6 items-stretch max-w-[1440px] mx-auto">
              {/* Left: Typical Manual Process */}
              <div data-compare-left className="rounded-[24px] bg-[#171718] border border-white/10 p-7 sm:p-8">
                <div className="flex items-center justify-between pb-5 mb-5 border-b border-white/10">
                  <h3 className="font-display text-xl sm:text-2xl font-medium text-white/85">
                    Manual spreadsheets &amp; chats
                  </h3>
                  <span className="text-xs font-mono text-white/40">Legacy</span>
                </div>
                <ul className="space-y-4">
                  {[
                    "Single treasurer controls the entire fund with zero consensus checks",
                    "Receipts scattered across messaging apps and lost before semester audit",
                    "Members cannot verify balances until end-of-term PDF summaries",
                    "Past entries can be silently edited without a tamper-evident trail",
                    "No cryptographic proof of who approved or received funds",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm text-white/60">
                      <span className="w-5 h-5 rounded-full bg-white/8 text-white/45 inline-flex items-center justify-center shrink-0 mt-0.5">
                        <X className="w-3 h-3" aria-hidden="true" />
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Centered VS Badge */}
              <div
                data-compare-vs
                aria-hidden="true"
                className="hidden lg:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-12 h-12 rounded-full bg-white text-[#0b0b0c] font-display font-bold text-sm items-center justify-center shadow-xl border-4 border-[#0b0b0c]"
              >
                VS
              </div>

              {/* Right: Overtake Electric-Lime ChainBudget Card */}
              <div data-compare-right className="rounded-[24px] bg-[#9efc65] text-[#0b0b0c] p-7 sm:p-8 shadow-xl">
                <div className="flex items-center justify-between pb-5 mb-5 border-b border-[#0b0b0c]/15">
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0b0b0c]">
                    ChainBudget
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#0b0b0c] text-[#9efc65] text-xs font-mono font-semibold">
                    Verified
                  </span>
                </div>
                <ul className="space-y-4">
                  {[
                    "2-of-N EIP-712 multi-sig threshold enforced directly by smart contracts",
                    "Gemini AI OCR receipt scanning paired with cryptographic document hashes",
                    "Real-time Public Transparency Explorer open to members and stakeholders",
                    "Immutable Polygon Amoy ledger with permanent AuditLog history",
                    "Non-custodial hardware & MetaMask signing with gasless execution",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm font-medium text-[#0b0b0c]">
                      <span className="w-5 h-5 rounded-full bg-[#0b0b0c] text-[#9efc65] inline-flex items-center justify-center shrink-0 mt-0.5">
                        <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Bottom Compliance Callout Card (mirrors Overtake Founder Quote card) */}
            <div data-compare-callout className="mt-6 max-w-3xl mx-auto rounded-[22px] bg-[#171718] border border-white/10 p-6 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-[#122020] border border-white/10 flex items-center justify-center shrink-0">
                  <Vote className="w-5 h-5 text-[#9efc65]" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-display text-base font-medium text-white">
                    Aligned with RA 10173 &amp; RA 10175 governance standards
                  </p>
                  <p className="text-xs text-white/60 mt-0.5">
                    Encrypted KYC vault, zero server-held keys, and public verifiable ledgers.
                  </p>
                </div>
              </div>
              <OvertakeLink href="/privacy" variant="outline-dark" size="sm" showArrow={false}>
                Read privacy notice
              </OvertakeLink>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter showHeroCta />
    </div>
  );
}

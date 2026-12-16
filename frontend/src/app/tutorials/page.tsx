"use client";

import { useState, type ReactNode } from "react";
import { useAuth } from "@/context/AuthContext";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { EyebrowPill, OvertakeButton, OvertakeLink } from "@/components/ui/OvertakePrimitives";
import { GsapScrollProgress, GsapReveal, GsapStaggerGroup } from "@/components/ui/GsapMotion";
import {
  Video,
  Building2,
  Users,
  LogIn,
  ExternalLink,
  Sparkles,
  ChevronDown,
  Globe,
} from "lucide-react";

interface TutorialStep {
  title: string;
  desc: string;
  link?: {
    label: string;
    href: string;
  };
}

interface TutorialItem {
  id: string;
  number: string;
  icon: ReactNode;
  accentBg: string;
  badge: string;
  title: string;
  subtitle: string;
  steps: TutorialStep[];
}

const TUTORIALS: TutorialItem[] = [
  {
    id: "register-login",
    number: "01",
    icon: <LogIn className="w-5 h-5 text-[#0b0b0c]" aria-hidden="true" />,
    accentBg: "bg-[#9efc65]",
    badge: "Step 01",
    title: "How to register & sign in",
    subtitle: "Google Sign-In + MetaMask wallet setup on Polygon Amoy",
    steps: [
      {
        title: "Create a Google Account",
        desc: "Make sure you have a Google account ready (Gmail). This will be used to log in to ChainBudget.",
      },
      {
        title: "Install MetaMask",
        desc: "Download and install the MetaMask browser extension from metamask.io. Create a new wallet and securely save your seed phrase. Never share your seed phrase with anyone!",
        link: { label: "Get MetaMask", href: "https://metamask.io/download/" },
      },
      {
        title: "Add Polygon Amoy Network",
        desc: "In MetaMask, go to Settings > Networks > Add Network. Add the Polygon Amoy Testnet (Chain ID: 80002). You can also use chainlist.org to add it automatically.",
        link: { label: "Use Chainlist", href: "https://chainlist.org/?search=amoy" },
      },
      {
        title: "Sign in with Google",
        desc: "Click 'Get Started' on the ChainBudget homepage, then click 'Sign in with Google'. Use your Google account credentials to log in.",
      },
      {
        title: "Connect Your MetaMask Wallet",
        desc: "After logging in, you will be directed to a wallet connection screen. Click 'Connect MetaMask', approve the connection request, and sign the verification message. Your account is now fully set up!",
      },
      {
        title: "Wait for Organization Invite",
        desc: "After connecting your wallet, share your wallet address with your Organization Admin. Once they add you to the organization, refresh the page and you will have access to the dashboard.",
      },
    ],
  },
  {
    id: "create-org",
    number: "02",
    icon: <Building2 className="w-5 h-5 text-[#0b0b0c]" aria-hidden="true" />,
    accentBg: "bg-[#fde589]",
    badge: "Step 02",
    title: "How to create an organization",
    subtitle: "Set up your organization and become a Level 1 Admin",
    steps: [
      {
        title: "Login & Connect Wallet",
        desc: "Make sure you are logged in with your Google account and your MetaMask wallet is connected (see Step 01 above).",
      },
      {
        title: "Click 'Create Organization'",
        desc: "After logging in for the first time, you will see the Welcome screen. Click the 'Create Organization' card on the left side.",
      },
      {
        title: "Fill in Organization Details",
        desc: "Enter your organization name, type (e.g., Student Org, University Department), and a short description. These details will be visible to the public in the Explorer.",
      },
      {
        title: "Submit & Confirm",
        desc: "Click 'Create Organization'. You will automatically become the Level 1 Executive Admin of your organization with full control over budget management.",
      },
      {
        title: "Set Up Your Treasury",
        desc: "Go to the Treasury tab in your dashboard to fund your organization's smart contract wallet and start managing budgets on-chain.",
      },
    ],
  },
  {
    id: "add-members",
    number: "03",
    icon: <Users className="w-5 h-5 text-[#0b0b0c]" aria-hidden="true" />,
    accentBg: "bg-[#ffbcfc]",
    badge: "Step 03",
    title: "How to add team members",
    subtitle: "Invite officers, assign SBT levels, and manage access",
    steps: [
      {
        title: "Ask Members to Sign Up First",
        desc: "Before adding a member, they must first sign up to ChainBudget using their Google account and connect their MetaMask wallet. They can share their wallet address with you from the 'I Was Invited' screen.",
      },
      {
        title: "Go to Team Management",
        desc: "In your dashboard sidebar, click on 'Team' to open the Team Management page. You must be a Level 1 Admin to add members.",
      },
      {
        title: "Click 'Add Member'",
        desc: "Click the 'Add Member' button on the top right of the Team Management page to open the Add Member modal.",
      },
      {
        title: "Paste Their Wallet Address",
        desc: "Paste the member's MetaMask wallet address (starting with 0x...) in the Wallet Address field. If they have already signed up, their Name and Email will be auto-filled automatically!",
      },
      {
        title: "Assign Access Level & Position",
        desc: "Choose the member's access level: Level 1 (Executive Approver), Level 2 (Finance Officer), Level 3 (Member/Contributor), or Level 4 (Public Viewer). Enter their position or title (e.g., Treasurer, Secretary).",
      },
      {
        title: "Confirm & Save Member",
        desc: "Click the 'Add Member' button in the modal to confirm. The member will now appear in your team list. Ask them to refresh their dashboard — they will now have access to your organization!",
      },
    ],
  },
];

function TutorialSection({ tutorial }: { tutorial: TutorialItem }) {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <article id={tutorial.id} className="ot-card overflow-hidden">
      {/* Tutorial Header */}
      <div className="px-5 sm:px-7 py-5 border-b border-[var(--color-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[var(--color-surface)]/45">
        <div className="flex items-start sm:items-center gap-4 min-w-0">
          <div
            className={`w-12 h-12 rounded-2xl ${tutorial.accentBg} flex items-center justify-center shrink-0 shadow-xs`}
          >
            {tutorial.icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#122020] text-[#9efc65]">
                {tutorial.badge}
              </span>
              <span className="text-xs font-mono text-[var(--color-text-muted)]">
                {tutorial.steps.length} steps
              </span>
            </div>
            <h3 className="font-display text-lg sm:text-xl font-semibold tracking-[-0.02em] text-[var(--color-text)]">
              {tutorial.title}
            </h3>
            <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-0.5">
              {tutorial.subtitle}
            </p>
          </div>
        </div>

        <span
          aria-hidden="true"
          className="hidden sm:inline-block font-display text-4xl font-bold tracking-[-0.04em] text-[var(--color-text)]/15 select-none shrink-0"
        >
          {tutorial.number}
        </span>
      </div>

      {/* Steps (Collapsible on mobile, always visible on sm+) */}
      <div className={`px-5 sm:px-7 py-6 space-y-5 ${isExpanded ? "block" : "hidden sm:block"}`}>
        {tutorial.steps.map((step, stepIdx) => (
          <div key={`${tutorial.id}-step-${stepIdx}`} className="flex gap-4">
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <div className="w-7 h-7 rounded-full bg-[#122020] text-[#9efc65] flex items-center justify-center text-xs font-mono font-bold shrink-0">
                {stepIdx + 1}
              </div>
              {stepIdx < tutorial.steps.length - 1 && (
                <div className="w-px flex-1 min-h-4 bg-[var(--color-border-strong)]" />
              )}
            </div>
            <div className="pb-2 flex-1 min-w-0">
              <h4 className="font-display font-semibold text-sm sm:text-base text-[var(--color-text)] mb-1">
                {step.title}
              </h4>
              <p className="text-sm text-[var(--color-text-muted)] leading-relaxed">
                {step.desc}
              </p>
              {step.link && (
                <a
                  href={step.link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 mt-2.5 px-3.5 py-1.5 rounded-full bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] text-xs font-semibold text-[var(--color-text)] transition-colors"
                >
                  <span>{step.link.label}</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Mobile Expand / Collapse Button */}
      <div className="sm:hidden border-t border-[var(--color-border)] bg-[var(--color-surface)]/50">
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((prev) => !prev)}
          className="w-full py-3.5 px-5 flex items-center justify-center gap-2 text-xs font-semibold text-[var(--color-text)] cursor-pointer"
        >
          <span>{isExpanded ? "Show fewer steps" : `View all ${tutorial.steps.length} steps`}</span>
          <ChevronDown
            className={`w-4 h-4 transition-transform duration-200 ${
              isExpanded ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>
      </div>
    </article>
  );
}

export default function TutorialsPage() {
  const { isConnected } = useAuth();

  const launchWalkthroughTour = () => {
    try {
      localStorage.removeItem("cb_tour_completed");
    } catch {
      // Ignore restricted storage environments
    }
    window.location.href = "/dashboard";
  };

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col">
      <GsapScrollProgress />
      <PublicNavbar />

      <main className="flex-1 w-full">
        {/* ── Hero Section Shell ── */}
        <section className="px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 max-w-[1920px] mx-auto">
          <GsapReveal immediate y={20}>
            <div className="ot-section-shell ot-grid-lines px-5 sm:px-10 py-10 sm:py-14 text-center">
            <EyebrowPill variant="surface">User guide &amp; tutorials</EyebrowPill>

            <h1 className="font-display text-3xl sm:text-5xl lg:text-[54px] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--color-text)] mt-5 max-w-3xl mx-auto">
              Getting started with ChainBudget
            </h1>

            <p className="text-sm sm:text-base text-[var(--color-text-muted)] max-w-xl mx-auto mt-3.5 leading-relaxed">
              Step-by-step guides and video walkthroughs to set up your wallet, create your organization, and onboard your team on Polygon Amoy.
            </p>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <OvertakeButton
                onClick={launchWalkthroughTour}
                variant="primary"
                size="md"
                icon={<Sparkles className="w-4 h-4" />}
              >
                Launch interactive dashboard tour
              </OvertakeButton>

              <OvertakeLink href="/help" variant="outline" size="md">
                Browse FAQs
              </OvertakeLink>
            </div>

            {/* Jump Pills */}
            <div className="flex flex-wrap items-center justify-center gap-2 mt-7 pt-6 border-t border-[var(--color-border)]">
              {TUTORIALS.map((t) => (
                <a
                  key={t.id}
                  href={`#${t.id}`}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-xs font-semibold text-[var(--color-text)] transition-colors"
                >
                  <span className={`w-2 h-2 rounded-full ${t.accentBg}`} aria-hidden="true" />
                  <span>
                    {t.number}. {t.title}
                  </span>
                </a>
              ))}
            </div>
            </div>
          </GsapReveal>
        </section>

        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-8 space-y-10">
          {/* ── Video Tutorial Frame ── */}
          <GsapReveal>
            <section aria-label="Video walkthrough">
            <div className="rounded-[24px] overflow-hidden border border-[var(--color-border)] bg-[#122020] shadow-sm">
              <div className="px-5 sm:px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-sm sm:text-base font-semibold text-white">
                      Video walkthrough
                    </h2>
                    <p className="text-xs text-white/60">
                      Complete end-to-end ChainBudget setup guide
                    </p>
                  </div>
                </div>
                <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-[#9efc65] text-[11px] font-mono font-semibold">
                  HD · Polygon Amoy
                </span>
              </div>
              <div className="aspect-video bg-[#0b0b0c]">
                <iframe
                  className="w-full h-full"
                  src="https://www.youtube.com/embed/dS-3-ZqTkdA"
                  title="ChainBudget Video Tutorial Walkthrough"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            </div>
          </section>
          </GsapReveal>

          {/* ── Step-by-Step Guides ── */}
          <section className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                Step-by-step guides
              </h2>
              <span className="text-xs font-mono text-[var(--color-text-muted)]">
                3 modules
              </span>
            </div>

            <GsapStaggerGroup stagger={0.09} className="space-y-5">
              {TUTORIALS.map((tutorial) => (
                <div key={tutorial.id} data-gsap-item>
                  <TutorialSection tutorial={tutorial} />
                </div>
              ))}
            </GsapStaggerGroup>
          </section>

          {/* ── Bottom Ready CTA Card ── */}
          <section className="ot-anchor-dark ot-dot-matrix p-7 sm:p-10 text-center">
            <EyebrowPill variant="lime">Polygon Amoy ready</EyebrowPill>
            <h3 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-white mt-4">
              Ready to get started?
            </h3>
            <p className="text-sm text-white/70 mt-2 mb-6 max-w-md mx-auto leading-relaxed">
              Create your organization and start managing your budget transparently on Polygon Amoy.
            </p>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <OvertakeLink
                href={isConnected ? "/dashboard" : "/"}
                variant="lime"
                size="md"
              >
                {isConnected ? "Open dashboard" : "Get started"}
              </OvertakeLink>
              <OvertakeLink
                href="/explorer"
                variant="outline-dark"
                size="md"
                icon={<Globe className="w-4 h-4" />}
              >
                Explore public ledger
              </OvertakeLink>
            </div>
          </section>
        </div>
      </main>

      <PublicFooter showHeroCta={false} />
    </div>
  );
}

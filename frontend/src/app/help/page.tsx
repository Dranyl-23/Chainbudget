"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { EyebrowPill, OvertakeLink } from "@/components/ui/OvertakePrimitives";
import { GsapScrollProgress, GsapReveal, GsapStaggerGroup } from "@/components/ui/GsapMotion";
import {
  HelpCircle,
  Search,
  ShieldCheck,
  Wallet,
  ArrowLeftRight,
  ClipboardCheck,
  Vote,
  Sparkles,
  AlertTriangle,
  Mail,
  ChevronDown,
  BookOpen,
  Lock,
  Code2,
  X,
  ArrowUpRight,
} from "lucide-react";

interface FaqItem {
  category:
    | "auth"
    | "wallet"
    | "transactions"
    | "approvals"
    | "dao"
    | "ai"
    | "security"
    | "troubleshooting";
  question: string;
  answer: string;
}

const FAQS: FaqItem[] = [
  // ── 1. Account & Auth ──
  {
    category: "auth",
    question: "How do I create and authenticate an account on ChainBudget Web?",
    answer:
      "ChainBudget supports enterprise Single Sign-On (SSO) via Asgardeo (OpenID Connect / Google OAuth) as well as direct non-custodial Web3 wallet authentication. When logging in with a Web3 wallet (MetaMask or WalletConnect), the backend issues a 5-minute cryptographic challenge nonce that you sign client-side with zero gas fees.",
  },
  {
    category: "auth",
    question: "Do I need a password to access my account?",
    answer:
      "No traditional passwords are stored on ChainBudget. Authentication is verified either via Asgardeo OAuth tokens or through asymmetric public-key cryptography (secp256k1) where your private key creates mathematical signature proofs.",
  },

  // ── 2. Wallet & Web3 ──
  {
    category: "wallet",
    question: "Which blockchain network does ChainBudget use?",
    answer:
      "ChainBudget is deployed on the Polygon Amoy Testnet (Chain ID: 80002 / 0x13882) and is compatible with Polygon PoS Mainnet. Polygon delivers sub-second finality and predictable, ultra-low transaction costs.",
  },
  {
    category: "wallet",
    question: "What is a Soulbound Member ID (SBT)?",
    answer:
      "A Soulbound Token (SBT) is an ERC-721 non-transferable NFT minted on Polygon that proves your role level (Level 1 Executive, Level 2 Finance, Level 3 Member) within an organization. Because SBTs cannot be transferred between wallets, they prevent credential theft.",
  },
  {
    category: "wallet",
    question: "Who pays the gas fees for blockchain transactions?",
    answer:
      "ChainBudget incorporates a gasless backend relayer. When authorized approvers execute multi-signature disbursements, our relayer submits the transaction on-chain and covers the network gas fees, providing a seamless Web2 experience with Web3 trust.",
  },

  // ── 3. Transactions ──
  {
    category: "transactions",
    question: "How do I submit an expense or fund request?",
    answer:
      "From your dashboard, navigate to 'Transactions' → 'New Request'. Enter the amount, select the budget category, provide a description, and upload proof-of-expense (receipt image or invoice PDF). The transaction is routed to your organization approvers based on your role and value thresholds.",
  },
  {
    category: "transactions",
    question: "What is the Public Transparency Ledger?",
    answer:
      "Organizations designated as 'Public' have their financial transactions, budget allocations, and on-chain verification proofs published to the ChainBudget Public Explorer. Anyone can independently verify the cryptographic hash of each disbursement.",
  },

  // ── 4. Approval Workflows ──
  {
    category: "approvals",
    question: "How does the Multi-Signature (Multi-Sig) approval workflow operate?",
    answer:
      "Transactions exceeding your organization's high-value threshold (e.g. ₱10,000) require multiple independent cryptographic signatures from Level 1 Executive Approvers and Level 2 Finance Officers. Funds cannot leave the treasury until the quorum threshold is mathematically met.",
  },
  {
    category: "approvals",
    question: "What is Smart Contract Escrow Release?",
    answer:
      "For milestone-based disbursements, funds are locked in an on-chain escrow smart contract. Once proof-of-work or physical receipts are attached and approved by designated officers, the smart contract automatically releases the escrowed funds directly to the recipient's wallet.",
  },

  // ── 5. DAO Governance & Voting ──
  {
    category: "dao",
    question: "How do DAO proposals and on-chain voting work?",
    answer:
      "Members with active SBT credentials can create governance proposals under 'DAO Governance'. Members cast 'Yes' or 'No' votes using their wallet signatures. Once the voting period ends and quorum is achieved, approved proposals can be executed directly.",
  },

  // ── 6. AI Risk Analysis ──
  {
    category: "ai",
    question: "How does Gemini AI Risk Analysis work?",
    answer:
      "ChainBudget integrates Google Gemini AI to analyze DAO governance proposals and OCR-scan uploaded receipt photos. The AI evaluates proposal feasibility, detects budget anomalies, assigns a 1–10 Risk Score, and extracts vendor and itemized line items from physical receipts.",
  },

  // ── 7. Security & Protection ──
  {
    category: "security",
    question: "How is ChainBudget protected against cyber threats (RA 10175)?",
    answer:
      "ChainBudget employs defense-in-depth: stateless HMAC-SHA256 CSRF protection, strict IP-based rate limiting, MongoDB injection sanitization, EIP-712 non-repudiation signatures, AES-256 database encryption, and immutable audit logs.",
  },
  {
    category: "security",
    question: "Are private keys ever stored on the server?",
    answer:
      "No. On Web, keys remain in your browser extension (MetaMask) or secure session storage. The server only receives signature verification proofs. Plaintext seed phrases are NEVER transmitted.",
  },

  // ── 8. Troubleshooting & Errors ──
  {
    category: "troubleshooting",
    question: "Error: 'CSRF token missing or expired' — How to fix?",
    answer:
      "CSRF tokens rotate hourly for security. If your session is idle, refresh the webpage or reopen the browser tab to generate a fresh cryptographic CSRF token automatically.",
  },
  {
    category: "troubleshooting",
    question: "Error: 'Nonce expired' during Web3 wallet login — How to fix?",
    answer:
      "Authentication nonces expire after 5 minutes to prevent replay attacks. Click 'Login / Connect Wallet' again to request a fresh challenge nonce, then sign the prompt in MetaMask promptly.",
  },
  {
    category: "troubleshooting",
    question: "Error: 'Wrong Network' in MetaMask — How to fix?",
    answer:
      "Switch your wallet network to Polygon Amoy Testnet (Chain ID: 80002 / RPC: https://rpc-amoy.polygon.technology). ChainBudget will prompt MetaMask to automatically add and switch to Amoy.",
  },
];

const CATEGORIES = [
  { id: "all", label: "All questions", icon: HelpCircle },
  { id: "auth", label: "Account & auth", icon: Lock },
  { id: "wallet", label: "Wallet & Web3", icon: Wallet },
  { id: "transactions", label: "Transactions", icon: ArrowLeftRight },
  { id: "approvals", label: "Approvals", icon: ClipboardCheck },
  { id: "dao", label: "DAO governance", icon: Vote },
  { id: "ai", label: "AI analysis", icon: Sparkles },
  { id: "security", label: "Security & RA 10175", icon: ShieldCheck },
  { id: "troubleshooting", label: "Troubleshooting", icon: AlertTriangle },
] as const;

const CATEGORY_LABELS: Record<FaqItem["category"], string> = {
  auth: "Account & auth",
  wallet: "Wallet & Web3",
  transactions: "Transactions",
  approvals: "Approvals",
  dao: "DAO governance",
  ai: "AI analysis",
  security: "Security & RA 10175",
  troubleshooting: "Troubleshooting",
};

export default function HelpFaqPage() {
  const { isConnected } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const filteredFaqs = FAQS.filter((faq) => {
    const matchesCategory = selectedCategory === "all" || faq.category === selectedCategory;
    const matchesSearch =
      searchQuery.trim() === "" ||
      faq.question.toLowerCase().includes(searchQuery.toLowerCase()) ||
      faq.answer.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col">
      <GsapScrollProgress />
      <PublicNavbar />

      <main className="flex-1 w-full">
        {/* ── Hero Section Shell ── */}
        <section className="px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 max-w-[1920px] mx-auto">
          <GsapReveal immediate y={20}>
            <div className="ot-section-shell ot-grid-lines px-5 sm:px-10 py-10 sm:py-14 text-center">
            <EyebrowPill variant="surface">Help &amp; knowledge base</EyebrowPill>

            <h1 className="font-display text-3xl sm:text-5xl lg:text-[54px] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--color-text)] mt-5 max-w-3xl mx-auto">
              How can we help you?
            </h1>

            <p className="text-sm sm:text-base text-[var(--color-text-muted)] max-w-xl mx-auto mt-3.5 leading-relaxed">
              Answers on Web3 identity, multi-signature approvals, DAO governance, AI receipt verification, and troubleshooting.
            </p>

            {/* Pure-white Overtake Pill Search Bar */}
            <div className="relative max-w-2xl mx-auto mt-7">
              <Search
                className="w-4 h-4 text-[var(--color-text-muted)] absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label="Search help articles and FAQs"
                placeholder="Search questions, keywords, or errors (e.g. 'CSRF', 'Multi-sig', 'Amoy')..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setOpenIndex(null);
                }}
                className="ot-pill-input pl-12 pr-12 py-3.5 text-sm shadow-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search query"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Quick Links Row */}
            <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
              <Link
                href="/tutorials"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-xs font-medium text-[var(--color-text)] transition-colors"
              >
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Step-by-step tutorials &amp; video</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
              </Link>
              <Link
                href="/privacy"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-xs font-medium text-[var(--color-text)] transition-colors"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Data Privacy Notice (RA 10173)</span>
              </Link>
              {isConnected && (
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#9efc65] text-[#0b0b0c] text-xs font-semibold hover:bg-[#b1ff80] transition-colors"
                >
                  <span>Return to dashboard</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>

            {/* Category Filter Pills */}
            <div
              role="group"
              aria-label="Filter FAQs by category"
              className="flex flex-wrap items-center justify-center gap-2 mt-7 pt-6 border-t border-[var(--color-border)]"
            >
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const isSelected = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedCategory(cat.id);
                      setOpenIndex(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer border ${
                      isSelected
                        ? "bg-[#0b0b0c] text-white border-[#0b0b0c] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65]"
                        : "bg-[var(--color-surface-card)] text-[var(--color-text-muted)] border-[var(--color-border)] hover:text-[var(--color-text)] hover:border-[var(--color-border-strong)]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>
            </div>
          </GsapReveal>
        </section>

        {/* ── FAQ Accordion List ── */}
        <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-8">
          <div className="flex items-center justify-between gap-3 mb-5">
            <h2 className="font-display text-lg sm:text-xl font-semibold tracking-[-0.02em] text-[var(--color-text)]">
              Frequently asked questions
            </h2>
            <span className="text-xs font-mono font-medium px-3 py-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-muted)]">
              {filteredFaqs.length} {filteredFaqs.length === 1 ? "result" : "results"}
            </span>
          </div>

          <GsapStaggerGroup
            immediate
            stagger={0.035}
            y={14}
            triggerKey={selectedCategory}
            className="space-y-3"
          >
            {filteredFaqs.length === 0 ? (
              <div className="ot-card p-10 text-center">
                <div className="w-12 h-12 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center mx-auto mb-3">
                  <HelpCircle
                    className="w-6 h-6 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                </div>
                <h3 className="font-display text-base font-semibold text-[var(--color-text)] mb-1">
                  No matching questions found
                </h3>
                <p className="text-sm text-[var(--color-text-muted)] mb-5">
                  Try searching for a different keyword or browse all topics.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedCategory("all");
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0b0b0c] text-white dark:bg-[#9efc65] dark:text-[#0b0b0c] text-xs font-semibold cursor-pointer"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              filteredFaqs.map((faq, idx) => {
                const isOpen = openIndex === idx;
                const panelId = `faq-panel-${idx}`;
                const buttonId = `faq-button-${idx}`;
                return (
                  <div
                    key={faq.question}
                    data-gsap-item
                    className={`ot-card overflow-hidden ${
                      isOpen ? "border-[var(--color-border-strong)] shadow-xs" : ""
                    }`}
                  >
                    <button
                      id={buttonId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenIndex(isOpen ? null : idx)}
                      className="w-full text-left px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 cursor-pointer group"
                    >
                      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                        <span className="font-mono text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-muted)] shrink-0">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <div className="min-w-0">
                          <span className="block font-display text-sm sm:text-base font-semibold tracking-[-0.01em] text-[var(--color-text)] group-hover:opacity-85 transition-opacity">
                            {faq.question}
                          </span>
                          <span className="inline-block mt-1 text-[11px] font-medium text-[var(--color-text-muted)]">
                            {CATEGORY_LABELS[faq.category]}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 border transition-colors ${
                          isOpen
                            ? "bg-[#9efc65] text-[#0b0b0c] border-[#9efc65]"
                            : "bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]"
                        }`}
                        aria-hidden="true"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ${
                            isOpen ? "rotate-180" : ""
                          }`}
                        />
                      </span>
                    </button>

                    {isOpen && (
                      <div
                        id={panelId}
                        role="region"
                        aria-labelledby={buttonId}
                        className="px-5 sm:px-6 pb-5 pt-3 text-sm text-[var(--color-text-muted)] leading-relaxed border-t border-[var(--color-border)] bg-[var(--color-surface)]/40"
                      >
                        {faq.answer}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </GsapStaggerGroup>

          {/* ── Support Channels Dark Forest Anchor Card ── */}
          <GsapReveal className="mt-10">
            <div className="ot-anchor-dark ot-dot-matrix p-6 sm:p-8">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
              <div className="max-w-lg">
                <EyebrowPill variant="lime">Direct support</EyebrowPill>
                <h3 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-white mt-3">
                  Still need help?
                </h3>
                <p className="text-sm text-white/70 mt-1.5 leading-relaxed">
                  Our support team and open-source developer community are available to assist with onboarding, smart contract integrations, or technical anomalies.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto shrink-0">
                <OvertakeLink
                  href="mailto:support@chainbudget.org"
                  variant="lime"
                  size="md"
                  icon={<Mail className="w-4 h-4" />}
                >
                  Email support
                </OvertakeLink>
                <OvertakeLink
                  href="https://github.com/Dranyl-23/Chainbudget"
                  external
                  variant="outline-dark"
                  size="md"
                  icon={<Code2 className="w-4 h-4" />}
                >
                  GitHub project
                </OvertakeLink>
              </div>
            </div>
            </div>
          </GsapReveal>
        </section>
      </main>

      <PublicFooter showHeroCta={false} />
    </div>
  );
}

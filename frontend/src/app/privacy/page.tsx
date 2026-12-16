"use client";

import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { EyebrowPill, OvertakeLink } from "@/components/ui/OvertakePrimitives";
import { GsapScrollProgress, GsapReveal } from "@/components/ui/GsapMotion";
import {
  ShieldCheck,
  FileText,
  UserCheck,
  Server,
  Mail,
  CheckCircle2,
  Scale,
  HelpCircle,
  ArrowUpRight,
} from "lucide-react";

const DATA_SUBJECT_RIGHTS = [
  {
    title: "Right to be Informed",
    desc: "To be notified of the nature, purpose, and extent of data processing.",
  },
  {
    title: "Right to Access",
    desc: "To obtain a copy of your personal data held in our systems upon reasonable demand.",
  },
  {
    title: "Right to Object",
    desc: "To withhold consent or object to automated processing and profiling.",
  },
  {
    title: "Right to Erasure / Blocking",
    desc: "To request deletion or anonymization of your account profile.",
  },
  {
    title: "Right to Rectification",
    desc: "To dispute and correct inaccurate or outdated personal information.",
  },
  {
    title: "Right to Data Portability",
    desc: "To receive your personal data in an electronic, structured JSON format.",
  },
  {
    title: "Right to Damages",
    desc: "To be indemnified for damages suffered due to inaccurate or unlawful data processing.",
  },
  {
    title: "Transmissibility of Rights",
    desc: "Rights may be invoked by lawful heirs or assignees pursuant to Section 17.",
  },
];

export default function PrivacyPolicyPage() {
  const { isConnected } = useAuth();

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col">
      <GsapScrollProgress />
      <PublicNavbar />

      <main className="flex-1 w-full">
        {/* ── Hero Section Shell ── */}
        <section className="px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 max-w-[1920px] mx-auto">
          <GsapReveal immediate y={20}>
            <div className="ot-section-shell ot-grid-lines px-5 sm:px-10 py-10 sm:py-14 text-center">
            <EyebrowPill variant="surface">RA 10173 &amp; RA 10175 compliance</EyebrowPill>

            <h1 className="font-display text-3xl sm:text-5xl lg:text-[54px] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--color-text)] mt-5 max-w-3xl mx-auto">
              Data privacy &amp; security center
            </h1>

            <p className="text-sm sm:text-base text-[var(--color-text-muted)] max-w-xl mx-auto mt-3.5 leading-relaxed">
              Privacy Notice and Information Security Safeguards governing the processing of personal data on the ChainBudget decentralized platform.
            </p>

            <div className="mt-5 inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] text-xs font-mono text-[var(--color-text-muted)]">
              <Scale className="w-3.5 h-3.5 text-[var(--color-text)]" aria-hidden="true" />
              <span>Effective Date: August 21, 2026 · Version: 2.0 (DPA Compliant)</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 mt-6">
              <Link
                href="/help"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-xs font-medium text-[var(--color-text)] transition-colors"
              >
                <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Help &amp; FAQs</span>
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
            </div>
          </GsapReveal>
        </section>

        {/* ── Main Content Container ── */}
        <GsapReveal y={18} className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-8 space-y-6">
          {/* Executive Principle Banner (Dark Forest Anchor) */}
          <div className="ot-anchor-dark ot-dot-matrix p-6 sm:p-8">
            <div className="flex items-start gap-4">
              <div className="w-11 h-11 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <div className="inline-flex items-center gap-2 text-[11px] font-mono font-semibold uppercase tracking-wider text-[#9efc65] mb-1.5">
                  Core security guarantee
                </div>
                <h2 className="font-display text-lg sm:text-xl font-semibold tracking-[-0.02em] text-white mb-2">
                  Non-custodial zero-knowledge guarantee
                </h2>
                <p className="text-sm text-white/75 leading-relaxed">
                  ChainBudget operates under the foundational principles of{" "}
                  <strong className="text-white">
                    Transparency, Legitimate Purpose, and Proportionality (RA 10173 Section 11)
                  </strong>
                  . We adhere to a non-custodial model:{" "}
                  <strong className="text-[#9efc65]">
                    your private keys, seed phrases, and passwords are never collected, transmitted, or stored on our servers
                  </strong>
                  .
                </p>
              </div>
            </div>
          </div>

          {/* Section 1: Personal Information Collected */}
          <section className="ot-card p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                  1. Personal information we collect
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-muted)]">01</span>
            </div>
            <p className="text-sm text-[var(--color-text-muted)] leading-relaxed mb-5">
              We collect only the minimum personal data strictly necessary to fulfill organizational budget governance and decentralized authorization:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Identity &amp; Account Profile
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  Display name, email address (for organization invites), and profile avatar provided during SSO or wallet registration.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Public Cryptographic Identifiers
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  secp256k1 public key and public wallet address (0x...). Plaintext private keys and mnemonic phrases are NEVER collected.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Transaction Documentation
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  Itemized expense descriptions, invoice totals, budget categories, and uploaded physical receipt photographs for verification.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Audit &amp; Device Telemetry
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  Client IP addresses for rate-limiting, browser metadata, and immutable timestamped audit logs.
                </p>
              </div>
            </div>
          </section>

          {/* Section 2: Purpose and Legal Basis */}
          <section className="ot-card p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                  2. Purpose and legal basis for processing
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-muted)]">02</span>
            </div>
            <p className="text-sm text-[var(--color-text-muted)] leading-relaxed mb-4">
              Pursuant to Section 11 &amp; Section 12 of RA 10173, personal data is processed under the legal bases of{" "}
              <strong className="text-[var(--color-text)]">contractual necessity</strong> and{" "}
              <strong className="text-[var(--color-text)]">explicit data subject consent</strong> for:
            </p>
            <ul className="space-y-3 text-sm text-[var(--color-text-muted)]">
              <li className="flex items-start gap-3">
                <CheckCircle2
                  className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  <strong className="text-[var(--color-text)]">Multi-Signature Verification:</strong>{" "}
                  Validating EIP-712 digital signatures before authorizing on-chain treasury disbursements.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <CheckCircle2
                  className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  <strong className="text-[var(--color-text)]">AI Receipt Analysis:</strong>{" "}
                  Automated data extraction from receipt photos using Google Gemini AI to detect anomalies and match budget allocations.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <CheckCircle2
                  className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  <strong className="text-[var(--color-text)]">Audit Trail Compliance:</strong>{" "}
                  Maintaining tamper-evident records of DAO votes and organizational budget approvals.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <CheckCircle2
                  className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  <strong className="text-[var(--color-text)]">Security &amp; Anti-Abuse:</strong>{" "}
                  Enforcing rate-limiting and lockout protection against unauthorized intrusions (RA 10175).
                </span>
              </li>
            </ul>
          </section>

          {/* Section 3: Data Storage, Retention & Security */}
          <section className="ot-card p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#ffbcfc] text-[#0b0b0c] flex items-center justify-center shrink-0">
                  <Server className="w-4 h-4" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                  3. Data storage, retention &amp; security safeguards
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-muted)]">03</span>
            </div>
            <div className="space-y-4 text-sm text-[var(--color-text-muted)]">
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Storage Architecture
                </h3>
                <p className="leading-relaxed">
                  Database storage utilizes MongoDB with encryption at rest. Network transit is strictly enforced over TLS 1.3 with automated HTTPS redirects.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Data Retention Schedule
                </h3>
                <p className="leading-relaxed">
                  User profile metadata is retained for the active lifecycle of the account. Financial transactions, approval logs, and audit records are retained for a statutory period of{" "}
                  <strong className="text-[var(--color-text)]">five (5) years</strong> to comply with Philippine financial accounting and auditing standards.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                <h3 className="font-display font-semibold text-sm text-[var(--color-text)] mb-1">
                  Cybercrime Defenses (RA 10175)
                </h3>
                <p className="leading-relaxed">
                  Technical defenses include stateless HMAC-SHA256 CSRF protection, per-IP rate-limiters on authentication routes, MongoDB injection parameter sanitizers, and role-based access control (RBAC Levels 0–4).
                </p>
              </div>
            </div>
          </section>

          {/* Section 4: Data Subject Rights (RA 10173 Sec 16) */}
          <section className="ot-card p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0">
                  <Scale className="w-4 h-4" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                  4. Rights of data subjects (RA 10173 Section 16)
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-muted)]">04</span>
            </div>
            <p className="text-sm text-[var(--color-text-muted)] leading-relaxed mb-5">
              Under Section 16 of the Data Privacy Act of 2012, all registered users and data subjects enjoy the following statutory rights:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {DATA_SUBJECT_RIGHTS.map((r) => (
                <div
                  key={r.title}
                  className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-start gap-3"
                >
                  <span
                    className="w-2 h-2 rounded-full bg-[#122020] dark:bg-[#9efc65] mt-1.5 shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <h3 className="font-display font-semibold text-sm text-[var(--color-text)]">
                      {r.title}
                    </h3>
                    <p className="text-xs text-[var(--color-text-muted)] leading-relaxed mt-0.5">
                      {r.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 5: Data Correction, Erasure & DPO Contact */}
          <section className="ot-card p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                  5. Exercising your rights &amp; DPO contact
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-muted)]">05</span>
            </div>
            <p className="text-sm text-[var(--color-text-muted)] leading-relaxed mb-5">
              To exercise your data subject rights (access, rectification, erasure, data portability) or report suspected vulnerabilities, contact our Data Protection Officer:
            </p>

            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5 p-5 sm:p-6 rounded-[22px] bg-[#122020] text-white border border-white/10">
              <div>
                <div className="font-display text-base font-semibold text-white">
                  Data Protection Office (DPO)
                </div>
                <div className="text-xs text-white/65 mt-0.5">
                  Republic Act No. 10173 Compliance Desk
                </div>
                <div className="text-xs font-mono text-[#9efc65] mt-2">
                  dpo@chainbudget.ph · privacy@chainbudget.org
                </div>
              </div>
              <OvertakeLink
                href="mailto:dpo@chainbudget.ph?subject=Data%20Privacy%20Inquiry%20(RA%2010173)"
                variant="lime"
                size="md"
              >
                Contact DPO desk
              </OvertakeLink>
            </div>
          </section>
        </GsapReveal>
      </main>

      <PublicFooter showHeroCta={false} />
    </div>
  );
}

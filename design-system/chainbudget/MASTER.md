# ChainBudget Design System — Master Specification (Overtake Theme)

> **Primary Design Reference:** [Overtake](https://overtake-wbs.framer.website/)
> **Platforms:** Next.js 16 Web App (`frontend/`) + React Native / Expo Mobile App (`mobile/`)
> **Mode Strategy:** Light-first editorial canvas with high-contrast dark anchor blocks (`#0b0b0c`, `#122020`) + full Light / Dark mode toggle across both platforms.

---

## 1. Visual Identity & Aesthetic Pillars

1. **Crisp Editorial Canvas + Soft Rounded Shells:** Pure white `#ffffff` page backdrop with cool-gray `#f0f0f0` / `#f5f5f5` rounded section containers (`24px–30px` outer radius, `20px` inner cards) and subtle `1px` architectural vertical grid hairlines.
2. **Dark Anchor Blocks (Invariant Across Themes):** Hero dark stat cards, interactive showcase sections (`01–04` discipline split), comparison blocks, and the primary footer use deep obsidian (`#0b0b0c` / `#171718`) and deep forest-slate (`#122020` / `#1e2b2b`) so the brand maintains dramatic visual rhythm in both Light and Dark modes.
3. **Full Overtake High-Energy Accents:**
   - **Electric Lime `#9efc65`:** Primary hero metric callouts on dark cards, verified/passed status highlights, active rings, glowing primary CTA pills.
   - **Candy Pink `#ffbcfc`:** Capability ticker bar, inline hero highlight chips, KPI suffix accents (`+`, `%`), histogram highlights.
   - **Butter Yellow `#fde589` / Gold `#f8c74a`:** Featured stat bento card, pending/highlight accents, ratings.
4. **Pill-First Controls & Sentence Case:** `rounded-full` (`9999px`) pill buttons with trailing embedded circular `↗` icon badges, `• Label •` centered eyebrow pills, pure-white pill inputs inside `#f0f0f0` form shells, and strictly sentence-case headings with tight display tracking (`-0.02em` to `-0.03em`).

---

## 2. Three-Layer Token Architecture

### Layer 1: Primitives

| Token | Value | Role |
|---|---|---|
| `white` | `#ffffff` | Primary light canvas, card fill, inverse text |
| `gray-100` | `#f5f5f5` | Secondary soft card surface |
| `gray-200` | `#f0f0f0` | Primary section container / bento surface |
| `gray-300` | `#dddddd` | Hairline borders on light |
| `ink-subtle` | `#6a6e6e` | Secondary captions on `#ffffff` |
| `ink-muted` | `#525656` | Body copy on `#ffffff` and `#f0f0f0` (WCAG AA ≥ 6.2:1) |
| `obsidian` | `#0b0b0c` | Primary dark ink, dark sections, primary button fill (light mode) |
| `obsidian-elevated` | `#171718` | Elevated dark card / dark tabs / modal cards |
| `forest` | `#122020` | Deep teal-forest anchor bento card, footer, dropdowns |
| `forest-muted` | `#1e2b2b` | Subtle borders & giant watermark logotype on forest surfaces |
| `lime` | `#9efc65` | Electric lime accent |
| `lime-deep` | `#15803d` | Accessible green text on light surfaces (WCAG AA ≥ 5.1:1) |
| `pink` | `#ffbcfc` | Candy pink ticker, highlight chip, chart peak |
| `yellow` | `#fde589` | Warm butter yellow metric card |
| `gold` | `#f8c74a` | Warm amber/star accent |
| `danger-light` | `#dc2626` | Error / rejected text on light |
| `danger-dark` | `#f87171` | Error / rejected text on dark |

### Layer 2: Semantic Tokens (Light Default vs. Dark Mode)

| Semantic Token | Light Mode (Default) | Dark Mode |
|---|---|---|
| `--color-bg` | `#ffffff` | `#0b0b0c` |
| `--color-surface` | `#f0f0f0` | `#141516` |
| `--color-surface-card` | `#ffffff` | `#171718` |
| `--color-surface-soft` | `#f5f5f5` | `#1c1e1f` |
| `--color-surface-hover` | `#e5e5e5` | `#232527` |
| `--color-surface-anchor` | `#122020` | `#122020` |
| `--color-surface-obsidian` | `#0b0b0c` | `#070708` |
| `--color-border` | `rgba(11, 11, 12, 0.10)` | `rgba(255, 255, 255, 0.10)` |
| `--color-border-strong` | `rgba(11, 11, 12, 0.18)` | `rgba(255, 255, 255, 0.20)` |
| `--color-text` | `#0b0b0c` | `#ffffff` |
| `--color-text-muted` | `#525656` | `#b7bcbc` |
| `--color-text-subtle` | `#6a6e6e` | `#8b8f8f` |
| `--color-primary` | `#0b0b0c` | `#9efc65` |
| `--color-primary-fg` | `#ffffff` | `#0b0b0c` |

---

## 3. Typography Scale

- **Display / Headings / KPIs (`--font-display`):** `Plus Jakarta Sans` (500, 600, 700) — self-hosted via `next/font/google`, zero external font CSP exposure.
- **Body / UI (`--font-sans`):** `DM Sans` (400, 500, 600, 700).
- **Mono / Hashes / Amounts (`--font-mono`):** `JetBrains Mono` (400, 500, 600) with `tabular-nums`.

| Role | Desktop | Mobile | Weight | Line Height | Tracking |
|---|---|---|---|---|---|
| Hero H1 | `72px` (`4.5rem`) | `42px` (`2.625rem`) | `600` | `1.08` | `-0.03em` |
| Mega KPI | `76px` (`4.75rem`) | `36px` (`2.25rem`) | `600` | `1.05` | `-0.03em` |
| Section H2 | `48px` (`3rem`) | `30px` (`1.875rem`) | `500` | `1.10` | `-0.025em` |
| Card H3 | `32px` (`2rem`) | `22px` (`1.375rem`) | `500` | `1.15` | `-0.02em` |
| Body Large | `18px` | `16px` | `400` | `1.50` | `0em` |
| Body UI | `14px` | `14px` | `400–500` | `1.50` | `0em` |

---

## 4. Component Specifications

- **Overtake Pill Button (`OvertakeButton`):**
  - `primary`: `#0b0b0c` bg / `#ffffff` text (Light) or `#9efc65` bg / `#0b0b0c` text (Dark), `rounded-full`, trailing circular badge (`32px–36px`) housing `ArrowUpRight` (`↗`).
  - `lime`: `#9efc65` bg / `#0b0b0c` text with soft `#9efc6580` ambient glow + dark circular `↗` badge.
  - `light`: `#ffffff` bg / `#0b0b0c` text (for dark anchor cards) + dark circular `↗` badge.
  - `outline`: Transparent bg, `1px solid var(--color-border-strong)`, `rounded-full`.
- **Eyebrow Pill (`EyebrowPill`):** Centered `rounded-full` badge (`• Label •`) with subtle surface fill and `1px` border.
- **Radii Rhythm:** Outer section shells `rounded-[28px]`, bento/feature cards `rounded-[22px]`, inner micro-cards `rounded-2xl`, buttons/pills/inputs `rounded-full`.
- **Accessibility & Motion:** `focus-visible` 2px outline (`outline-offset: 2px`), WCAG AA ≥ 4.5:1 contrast in both Light and Dark themes, `prefers-reduced-motion` pauses marquees and animations, minimum `44px` touch targets on mobile.

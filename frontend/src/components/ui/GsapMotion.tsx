"use client";

import React, { useEffect, useRef } from "react";
import { gsap, ScrollTrigger, registerGsap } from "@/lib/gsap";

/* ── Top Electric-Lime Scroll Progress Bar (Zero React Re-renders) ────────── */
export function GsapScrollProgress() {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsap();
    const bar = barRef.current;
    if (!bar) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.set(bar, { scaleX: 0, transformOrigin: "left center" });
      gsap.to(bar, {
        scaleX: 1,
        ease: "none",
        scrollTrigger: {
          trigger: document.documentElement,
          start: "top top",
          end: "bottom bottom",
          scrub: 0.15,
        },
      });
    });

    return () => mm.revert();
  }, []);

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-[70] h-[2.5px] pointer-events-none bg-transparent"
    >
      <div
        ref={barRef}
        className="h-full w-full bg-[#9efc65] origin-left scale-x-0 shadow-[0_0_12px_rgba(158,252,101,0.75)]"
      />
    </div>
  );
}

/* ── Scroll-Triggered Reveal Container ────────────────────────────────────── */
export interface GsapRevealProps {
  children: React.ReactNode;
  className?: string;
  y?: number;
  x?: number;
  scale?: number;
  duration?: number;
  delay?: number;
  immediate?: boolean;
}

export function GsapReveal({
  children,
  className = "",
  y = 22,
  x = 0,
  scale = 1,
  duration = 0.65,
  delay = 0,
  immediate = false,
}: GsapRevealProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsap();
    const el = ref.current;
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const fromVars: gsap.TweenVars = {
        opacity: 0,
        y,
        x,
        scale,
        duration,
        delay,
        ease: "power3.out",
        clearProps: "transform,opacity",
      };

      if (!immediate) {
        fromVars.scrollTrigger = {
          trigger: el,
          start: "top 88%",
          once: true,
        };
      }

      gsap.from(el, fromVars);
    });

    return () => mm.revert();
  }, [y, x, scale, duration, delay, immediate]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/* ── Staggered Grid / List Reveal (`[data-gsap-item]` children) ───────────── */
export interface GsapStaggerGroupProps {
  children: React.ReactNode;
  className?: string;
  stagger?: number;
  y?: number;
  duration?: number;
  immediate?: boolean;
  /** Re-run stagger when dynamic list length changes */
  triggerKey?: string | number;
}

export function GsapStaggerGroup({
  children,
  className = "",
  stagger = 0.07,
  y = 22,
  duration = 0.55,
  immediate = false,
  triggerKey,
}: GsapStaggerGroupProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsap();
    const container = containerRef.current;
    if (!container) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const items = container.querySelectorAll<HTMLElement>("[data-gsap-item]");
      if (items.length === 0) return;

      const tweenVars: gsap.TweenVars = {
        opacity: 0,
        y,
        scale: 0.97,
        duration,
        stagger: { each: stagger, from: "start" },
        ease: "power3.out",
        clearProps: "transform,opacity",
      };

      if (!immediate) {
        tweenVars.scrollTrigger = {
          trigger: container,
          start: "top 86%",
          once: true,
        };
      }

      gsap.from(items, tweenVars);
    });

    return () => mm.revert();
  }, [stagger, y, duration, immediate, triggerKey]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}

/* ── Animated Scroll-Triggered KPI Counter ────────────────────────────────── */
export interface GsapCountUpProps {
  to: number;
  from?: number;
  duration?: number;
  prefix?: string;
  suffix?: React.ReactNode;
  decimals?: number;
  immediate?: boolean;
  className?: string;
}

export function GsapCountUp({
  to,
  from = 0,
  duration = 1.25,
  prefix = "",
  suffix,
  decimals = 0,
  immediate = false,
  className = "",
}: GsapCountUpProps) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const numRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    registerGsap();
    const wrap = wrapRef.current;
    const numEl = numRef.current;
    if (!wrap || !numEl) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const counter = { value: from };
      const updateText = () => {
        numEl.textContent =
          decimals > 0
            ? counter.value.toFixed(decimals)
            : Math.round(counter.value).toLocaleString();
      };

      const tweenVars: gsap.TweenVars = {
        value: to,
        duration,
        ease: "power3.out",
        onUpdate: updateText,
      };

      if (!immediate) {
        tweenVars.scrollTrigger = {
          trigger: wrap,
          start: "top 88%",
          once: true,
        };
      }

      updateText();
      gsap.to(counter, tweenVars);
    });

    return () => mm.revert();
  }, [to, from, duration, decimals, immediate]);

  const initialDisplay = decimals > 0 ? to.toFixed(decimals) : to.toLocaleString();

  return (
    <span ref={wrapRef} className={`tabular-nums inline-flex items-baseline ${className}`}>
      {prefix}
      <span ref={numRef}>{initialDisplay}</span>
      {suffix}
    </span>
  );
}

/* ── Magnetic Pointer-Pull Wrapper (Focal CTAs only) ──────────────────────── */
export interface GsapMagneticProps {
  children: React.ReactNode;
  strength?: number;
  className?: string;
}

export function GsapMagnetic({
  children,
  strength = 0.22,
  className = "",
}: GsapMagneticProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsap();
    const el = ref.current;
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference) and (pointer: fine)", () => {
      const xTo = gsap.quickTo(el, "x", { duration: 0.45, ease: "power3.out" });
      const yTo = gsap.quickTo(el, "y", { duration: 0.45, ease: "power3.out" });

      const onPointerMove = (e: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        const dx = (e.clientX - (rect.left + rect.width / 2)) * strength;
        const dy = (e.clientY - (rect.top + rect.height / 2)) * strength;
        xTo(Math.max(-14, Math.min(14, dx)));
        yTo(Math.max(-10, Math.min(10, dy)));
      };

      const onPointerLeave = () => {
        gsap.to(el, {
          x: 0,
          y: 0,
          duration: 0.55,
          ease: "elastic.out(1, 0.45)",
        });
      };

      el.addEventListener("pointermove", onPointerMove);
      el.addEventListener("pointerleave", onPointerLeave);

      return () => {
        el.removeEventListener("pointermove", onPointerMove);
        el.removeEventListener("pointerleave", onPointerLeave);
        gsap.set(el, { x: 0, y: 0 });
      };
    });

    return () => mm.revert();
  }, [strength]);

  return (
    <div ref={ref} className={`inline-flex will-change-transform ${className}`}>
      {children}
    </div>
  );
}

/* ── Interactive Bento Card (Subtle GPU Lift + Micro Tilt) ────────────────── */
export interface GsapInteractiveCardProps {
  children: React.ReactNode;
  className?: string;
  tilt?: number;
}

export function GsapInteractiveCard({
  children,
  className = "",
  tilt = 3.5,
}: GsapInteractiveCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsap();
    const el = ref.current;
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference) and (pointer: fine)", () => {
      gsap.set(el, { transformPerspective: 900 });
      const rotXTo = gsap.quickTo(el, "rotationX", { duration: 0.35, ease: "power2.out" });
      const rotYTo = gsap.quickTo(el, "rotationY", { duration: 0.35, ease: "power2.out" });
      const yTo = gsap.quickTo(el, "y", { duration: 0.3, ease: "power2.out" });

      const onPointerMove = (e: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width - 0.5;
        const py = (e.clientY - rect.top) / rect.height - 0.5;
        rotXTo(-py * tilt * 2);
        rotYTo(px * tilt * 2);
        yTo(-4);
      };

      const onPointerLeave = () => {
        gsap.to(el, {
          rotationX: 0,
          rotationY: 0,
          y: 0,
          duration: 0.45,
          ease: "power2.out",
        });
      };

      el.addEventListener("pointermove", onPointerMove);
      el.addEventListener("pointerleave", onPointerLeave);

      return () => {
        el.removeEventListener("pointermove", onPointerMove);
        el.removeEventListener("pointerleave", onPointerLeave);
        gsap.set(el, { rotationX: 0, rotationY: 0, y: 0 });
      };
    });

    return () => mm.revert();
  }, [tilt]);

  return (
    <div ref={ref} className={`will-change-transform ${className}`}>
      {children}
    </div>
  );
}

/* ── Route-Transition Content Entrance (Dashboard & Workspace Pages) ──────── */
export function GsapPageEntrance({
  routeKey,
  children,
  className = "",
}: {
  routeKey: string;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsap();
    const el = ref.current;
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        el,
        { opacity: 0, y: 10 },
        {
          opacity: 1,
          y: 0,
          duration: 0.36,
          ease: "power2.out",
          clearProps: "transform,opacity",
        }
      );
    });

    return () => mm.revert();
  }, [routeKey]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/* ── Refresh ScrollTrigger utility hook after async data loads ────────────── */
export function useRefreshScrollTrigger(dep: unknown) {
  useEffect(() => {
    registerGsap();
    const id = requestAnimationFrame(() => {
      ScrollTrigger.refresh();
    });
    return () => cancelAnimationFrame(id);
  }, [dep]);
}

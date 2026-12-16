"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { flushSync } from "react-dom";
import { gsap } from "@/lib/gsap";

export type ThemeMode = "light" | "dark";

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

type ThemeTriggerInput =
  | ThemeTransitionOrigin
  | React.MouseEvent<HTMLElement>
  | MouseEvent
  | undefined;

const THEME_STORAGE_KEY = "chainbudget_theme_mode";

interface ThemeContextValue {
  theme: ThemeMode;
  isDark: boolean;
  setTheme: (mode: ThemeMode, origin?: ThemeTriggerInput) => void;
  toggleTheme: (origin?: ThemeTriggerInput) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function resolveTransitionOrigin(origin?: ThemeTriggerInput): ThemeTransitionOrigin | null {
  if (typeof window === "undefined") return null;

  if (origin && "currentTarget" in origin && origin.currentTarget instanceof HTMLElement) {
    const rect = origin.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    }
  }

  if (origin && "clientX" in origin && typeof origin.clientX === "number" && typeof origin.clientY === "number") {
    if (origin.clientX > 0 || origin.clientY > 0) {
      return { x: origin.clientX, y: origin.clientY };
    }
  }

  if (origin && "x" in origin && "y" in origin && typeof origin.x === "number" && typeof origin.y === "number") {
    return { x: origin.x, y: origin.y };
  }

  return {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Light-first default matching the Overtake reference canvas
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const activeTransitionRef = useRef<ViewTransition | null>(null);

  const applyThemeToDom = useCallback((mode: ThemeMode) => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", mode);
    document.documentElement.style.colorScheme = mode;
  }, []);

  const commitTheme = useCallback(
    (mode: ThemeMode) => {
      setThemeState(mode);
      applyThemeToDom(mode);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, mode);
      } catch {
        // Ignore storage write errors
      }
    },
    [applyThemeToDom]
  );

  useEffect(() => {
    let resolved: ThemeMode = "light";
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") {
        resolved = saved;
      }
    } catch {
      // Ignore storage access errors in restricted browsers
    }

    const syncTimer = window.setTimeout(() => {
      setThemeState(resolved);
      applyThemeToDom(resolved);
    }, 0);

    return () => window.clearTimeout(syncTimer);
  }, [applyThemeToDom]);

  const setTheme = useCallback(
    (mode: ThemeMode, origin?: ThemeTriggerInput) => {
      if (typeof window === "undefined" || typeof document === "undefined") {
        commitTheme(mode);
        return;
      }

      if (mode === theme) return;

      const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const point = resolveTransitionOrigin(origin);

      if (prefersReducedMotion || !point) {
        commitTheme(mode);
        return;
      }

      const { x, y } = point;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      // Primary path: Native View Transitions API (crisp, zero-flicker circular reveal)
      if (typeof document.startViewTransition === "function") {
        try {
          activeTransitionRef.current?.skipTransition();
        } catch {
          // Ignore already-finished transitions
        }

        const root = document.documentElement;
        root.setAttribute("data-theme-transitioning", "true");

        const transition = document.startViewTransition(() => {
          flushSync(() => {
            commitTheme(mode);
          });
        });

        activeTransitionRef.current = transition;

        transition.ready
          .then(() => {
            root.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${endRadius}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 1200,
                easing: "cubic-bezier(0.65, 0, 0.35, 1)",
                pseudoElement: "::view-transition-new(root)",
              }
            );
          })
          .catch(() => {
            // Transition skipped or interrupted — theme is already committed
          });

        transition.finished
          .catch(() => {
            // Ignore aborted transition rejection
          })
          .finally(() => {
            if (activeTransitionRef.current === transition) {
              activeTransitionRef.current = null;
              root.removeAttribute("data-theme-transitioning");
            }
          });

        return;
      }

      // Fallback path for browsers without View Transitions API: GSAP expanding circle ripple
      const overlay = document.createElement("div");
      const diameter = Math.ceil(endRadius * 2);
      overlay.setAttribute("aria-hidden", "true");
      Object.assign(overlay.style, {
        position: "fixed",
        left: `${x - endRadius}px`,
        top: `${y - endRadius}px`,
        width: `${diameter}px`,
        height: `${diameter}px`,
        borderRadius: "9999px",
        pointerEvents: "none",
        zIndex: "99999",
        backgroundColor: mode === "dark" ? "#0b0b0c" : "#ffffff",
        transform: "scale(0)",
        willChange: "transform, opacity",
      });
      document.body.appendChild(overlay);

      gsap
        .timeline({
          onComplete: () => {
            overlay.remove();
          },
        })
        .to(overlay, {
          scale: 1,
          duration: 0.85,
          ease: "power2.inOut",
          onComplete: () => {
            commitTheme(mode);
          },
        })
        .to(overlay, {
          opacity: 0,
          duration: 0.35,
          ease: "power2.out",
        });
    },
    [theme, commitTheme]
  );

  const toggleTheme = useCallback(
    (origin?: ThemeTriggerInput) => {
      setTheme(theme === "dark" ? "light" : "dark", origin);
    },
    [theme, setTheme]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isDark: theme === "dark",
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}

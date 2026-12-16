"use client";

import dynamic from "next/dynamic";
import { Toaster } from "react-hot-toast";
import { ThemeProvider } from "@/context/ThemeContext";

// Dynamically import the AsgardeoWrapper with SSR disabled
const AuthProvider = dynamic(() => import("@/context/AsgardeoWrapper"), {
  ssr: false,
});

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>{children}</AuthProvider>
      <Toaster
        position="top-center"
        toastOptions={{
          className: "text-xs font-semibold",
          duration: 3500,
          style: {
            background: "#122020",
            color: "#FFFFFF",
            border: "1px solid rgba(255, 255, 255, 0.12)",
            boxShadow: "0 14px 36px rgba(11, 11, 12, 0.28)",
            borderRadius: "9999px",
            padding: "10px 18px",
          },
          success: {
            iconTheme: {
              primary: "#9efc65",
              secondary: "#0b0b0c",
            },
            style: {
              border: "1px solid rgba(158, 252, 101, 0.35)",
            },
          },
          error: {
            iconTheme: {
              primary: "#f87171",
              secondary: "#0b0b0c",
            },
            style: {
              border: "1px solid rgba(248, 113, 113, 0.35)",
            },
          },
        }}
      />
    </ThemeProvider>
  );
}

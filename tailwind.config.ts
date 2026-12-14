import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        gelato: "0 1px 2px rgba(92, 24, 42, 0.04), 0 8px 24px -6px rgba(176, 52, 82, 0.08)",
        "gelato-lg": "0 2px 4px rgba(92, 24, 42, 0.04), 0 18px 42px -12px rgba(217, 56, 85, 0.14)",
        "berry-cta": "inset 0 1px 0 rgba(255, 255, 255, 0.30), 0 6px 18px -4px rgba(217, 56, 85, 0.42)",
        "pill-active": "inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 4px 12px -2px rgba(217, 56, 85, 0.22)",
      },
      keyframes: {
        shimmer: {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(200%)" },
        },
        "soft-pulse": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.45", transform: "scale(0.88)" },
        },
      },
      animation: {
        shimmer: "shimmer 1.8s cubic-bezier(0.4, 0, 0.2, 1) infinite",
        "soft-pulse": "soft-pulse 2.2s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;

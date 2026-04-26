import type { Config } from "tailwindcss"

const config: Config = {
  // Enable class-based dark mode so .dark on <html> controls it
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // All colors use CSS variables — single source of truth in globals.css.
      // The `/ <alpha-value>` pattern enables bg-term-yellow/10 opacity modifiers.
      colors: {
        term: {
          bg:      "hsl(var(--term-bg)      / <alpha-value>)",
          surface: "hsl(var(--term-surface) / <alpha-value>)",
          s2:      "hsl(var(--term-s2)      / <alpha-value>)",
          s3:      "hsl(var(--term-s3)      / <alpha-value>)",
          border:  "hsl(var(--term-border)  / <alpha-value>)",
          b2:      "hsl(var(--term-b2)      / <alpha-value>)",
          text:    "hsl(var(--term-text)    / <alpha-value>)",
          muted:   "hsl(var(--term-muted)   / <alpha-value>)",
          dim:     "hsl(var(--term-dim)     / <alpha-value>)",
          yellow:  "hsl(var(--term-yellow)  / <alpha-value>)",
          green:   "hsl(var(--term-green)   / <alpha-value>)",
          red:     "hsl(var(--term-red)     / <alpha-value>)",
          amber:   "hsl(var(--term-amber)   / <alpha-value>)",
          blue:    "hsl(var(--term-blue)    / <alpha-value>)",
          purple:  "hsl(280 65% 60%         / <alpha-value>)",
        },
      },
      fontFamily: {
        mono: ["JetBrains Mono", "ui-monospace", "Cascadia Code", "Source Code Pro", "Menlo", "Consolas", "monospace"],
        sans: ["JetBrains Mono", "ui-monospace", "Cascadia Code", "Source Code Pro", "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
}
export default config

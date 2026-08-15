/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0b1220",
        surface: "#121b2e",
        "surface-raised": "#17233a",
        border: "#223050",
        ink: "#e8ecf3",
        "ink-muted": "#8b94a7",
        signal: "#4fe3a1",
        "signal-dim": "#2c8a63",
        warn: "#f5a623",
        danger: "#ef5b6f",
      },
      fontFamily: {
        display: ["Space Grotesk", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

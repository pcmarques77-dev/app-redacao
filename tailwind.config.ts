import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      maxWidth: {
        page: "1920px",
      },
      colors: {
        viva: {
          green: "#005f6b",
          "green-hover": "#004952",
          "green-tint": "#f2f8f8",
          yellow: "#E6FF2A",
          rule: "#e5e5e5",
          subnav: "#ededed",
        },
      },
      fontFamily: {
        sans: ["var(--font-roboto)", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        serif: ["var(--font-roboto-serif)", "Georgia", "Times New Roman", "serif"],
      },
    },
  },
  plugins: [],
};

export default config;

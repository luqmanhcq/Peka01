/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        primary: "#30AFFF",
        "primary/5": "rgba(48, 175, 255, 0.05)",
        "primary/10": "rgba(48, 175, 255, 0.10)",
        "primary/20": "rgba(48, 175, 255, 0.20)",
        "primary/80": "rgba(48, 175, 255, 0.80)",
      }
    },
  },
  plugins: [],
}

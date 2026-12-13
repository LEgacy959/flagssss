/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Channels live in src/index.css (:root = variant 1 values) so UI variants can re-theme them.
        ink: { 950: 'rgb(var(--ink-950) / <alpha-value>)', 900: 'rgb(var(--ink-900) / <alpha-value>)', 800: 'rgb(var(--ink-800) / <alpha-value>)', 700: 'rgb(var(--ink-700) / <alpha-value>)', 600: 'rgb(var(--ink-600) / <alpha-value>)' },
        // Duel overview accents; every UI variant sets its own palette in src/index.css.
        duel: { 100: 'rgb(var(--duel-100) / <alpha-value>)', 200: 'rgb(var(--duel-200) / <alpha-value>)', 300: 'rgb(var(--duel-300) / <alpha-value>)', 400: 'rgb(var(--duel-400) / <alpha-value>)', 500: 'rgb(var(--duel-500) / <alpha-value>)', 600: 'rgb(var(--duel-600) / <alpha-value>)' },
        duelalt: { 100: 'rgb(var(--duelalt-100) / <alpha-value>)', 200: 'rgb(var(--duelalt-200) / <alpha-value>)', 300: 'rgb(var(--duelalt-300) / <alpha-value>)', 400: 'rgb(var(--duelalt-400) / <alpha-value>)', 500: 'rgb(var(--duelalt-500) / <alpha-value>)', 600: 'rgb(var(--duelalt-600) / <alpha-value>)' },
        duelend: 'rgb(var(--duel-end) / <alpha-value>)',
        neon: { violet: 'rgb(var(--neon-violet) / <alpha-value>)', blue: 'rgb(var(--neon-blue) / <alpha-value>)', cyan: 'rgb(var(--neon-cyan) / <alpha-value>)', pink: 'rgb(var(--neon-pink) / <alpha-value>)' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
        display: ['Space Grotesk', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 12px 30px -14px rgba(129,140,248,.4)',
        cyan: '0 12px 30px -14px rgba(103,201,218,.35)',
      },
      keyframes: {
        shake: {
          '0%,100%': { transform: 'translateX(0)' },
          '20%,60%': { transform: 'translateX(-10px)' },
          '40%,80%': { transform: 'translateX(10px)' },
        },
        float: {
          '0%,100%': { transform: 'translateY(0) rotate(var(--r,0deg))' },
          '50%': { transform: 'translateY(-18px) rotate(var(--r,0deg))' },
        },
      },
      animation: {
        shake: 'shake .45s ease-in-out',
        float: 'float 7s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#080c14', 900: '#0d1320', 800: '#131b2a', 700: '#1b2637', 600: '#28364b' },
        neon: { violet: '#a5b4fc', blue: '#93b4ee', cyan: '#8bd3df', pink: '#e5a7c7' },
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

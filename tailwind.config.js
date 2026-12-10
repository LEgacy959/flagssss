/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#07070b', 900: '#0b0b12', 800: '#12121c', 700: '#1a1a27', 600: '#252536' },
        neon: { violet: '#8b5cf6', blue: '#3b82f6', cyan: '#22d3ee', pink: '#ec4899' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
        display: ['Space Grotesk', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 40px -8px rgba(139,92,246,.55)',
        cyan: '0 0 40px -8px rgba(34,211,238,.45)',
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

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// UI variant switcher: only in preview deployments (never production) or when explicitly requested.
const uiVariantPreview =
  process.env.VERCEL_ENV === 'preview' || process.env.CONTEXT === 'deploy-preview' || process.env.FLAGMANIA_UI_VARIANTS === '1';

export default defineConfig({
  plugins: [react()],
  define: {
    __FLAGMANIA_UI_PREVIEW__: JSON.stringify(uiVariantPreview),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          motion: ['framer-motion'],
        },
      },
    },
  },
});

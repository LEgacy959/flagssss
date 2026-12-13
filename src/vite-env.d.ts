/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Set by vite.config.ts: true only for preview builds (Vercel/Netlify previews or FLAGMANIA_UI_VARIANTS=1). */
declare const __FLAGMANIA_UI_PREVIEW__: boolean | undefined;

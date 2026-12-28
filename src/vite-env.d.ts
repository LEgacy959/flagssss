/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Browser key for Geo Challenge (Maps JavaScript API). Public by design: restrict it by HTTP referrer and API in Google Cloud. */
  readonly VITE_GOOGLE_MAPS_API_KEY?: string;
  /** Optional map ID for Advanced Markers on the Geo Challenge maps; defaults to Google's DEMO_MAP_ID. */
  readonly VITE_GOOGLE_MAPS_MAP_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

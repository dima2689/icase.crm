/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_SUPABASE_PROXY_TARGET?: string;
  readonly VITE_BASE_PATH?: string;
  readonly VITE_GLITCHTIP_DSN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  ICASE_CONFIG?: {
    supabaseUrl?: string;
    supabaseKey?: string;
    allowSignup?: boolean;
    emailRecovery?: boolean;
    version?: string;
    glitchtipDsn?: string;
  };
}

// Images importées par Vite : leur adresse publiée.
declare module '*.webp' {
  const src: string;
  export default src;
}
declare module '*.png' {
  const src: string;
  export default src;
}

// Variables de build Vite (VITE_*), lues par import.meta.env.
interface ImportMetaEnv {
  readonly VITE_BILLING?: string;
  readonly VITE_LIVE?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_STRIPE_PUBLISHABLE_KEY?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
  /** Import groupé de Vite (fichiers qui correspondent au motif), résolu au build. */
  glob<T = unknown>(pattern: string, options?: { eager?: boolean; query?: string; import?: string }): Record<string, T>;
}
declare module '*.avif' {
  const src: string;
  export default src;
}
declare module '*.jpg' {
  const src: string;
  export default src;
}

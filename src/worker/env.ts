export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  GEMINI_MODEL: string;
  INVITE_CODE?: string;
  ADMIN_CODE?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GEMINI_API_KEY?: string;
}
export type AppEnv = { Bindings: Env };

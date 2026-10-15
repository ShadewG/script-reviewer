export const PORTAL_BASE_URL =
  (process.env.NEXT_PUBLIC_PORTAL_URL || process.env.PORTAL_BASE_URL || "https://portal.insanity.team").replace(/\/$/, "");

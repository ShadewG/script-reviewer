/**
 * Has Portal ended this sign-in ("Sign out everywhere" or "Remove from the team")? R-7884, 19 Dec 2026.
 * Portal answers on this server only. An answer is kept 30 s. If Portal cannot be reached, the last answer counts for up to
 * 10 minutes (not with `live`, used when a link is exchanged for a new sign-in); with none, this throws and the caller says "try again" (never lets an unchecked sign-in through).
 */
const BASE = (process.env.PORTAL_INTERNAL_URL || "http://127.0.0.1:3002").replace(/\/$/, "");
const FRESH_MS = 30_000;
const GRACE_MS = 10 * 60_000;
const seen = new Map<string, { ended: boolean; at: number }>();

export async function signInEnded(portalUserId: string, iat: number | undefined, opts: { live?: boolean } = {}): Promise<boolean> {
  const now = Date.now();
  if (typeof iat !== "number" || !Number.isFinite(iat)) return true;
  const key = `${portalUserId}:${Math.floor(iat)}`;
  const hit = seen.get(key);
  if (!opts.live && hit && now - hit.at < FRESH_MS) return hit.ended;
  try {
    const url = `${BASE}/api/access/ended?user=${encodeURIComponent(portalUserId)}&iat=${Math.floor(iat)}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    const body = res.ok ? ((await res.json()) as { ended?: unknown }) : null;
    if (typeof body?.ended !== "boolean") throw new Error(`Portal answered ${res.status}`);
    if (seen.size > 2000) seen.clear();
    seen.set(key, { ended: body.ended, at: now });
    return body.ended;
  } catch (err) {
    if (!opts.live && hit && now - hit.at < GRACE_MS) return hit.ended;
    throw err;
  }
}

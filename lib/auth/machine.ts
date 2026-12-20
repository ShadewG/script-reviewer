import { createHash, timingSafeEqual } from "node:crypto";

/** A call from a service on this machine with its own token. Next fills in x-forwarded-for itself, and Caddy always writes the
 *  visitor's address there, so anything but this machine's own address came from outside. Short or missing token = off. */
export function fromMachine(req: Request, token: string | undefined): boolean {
  const want = token ?? "", got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const sum = (s: string) => createHash("sha256").update(s).digest();
  const local = (req.headers.get("x-forwarded-for") ?? "").split(",").every((a) => /^(|127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(a.trim()));
  return local && want.length >= 20 && timingSafeEqual(sum(got), sum(want));
}

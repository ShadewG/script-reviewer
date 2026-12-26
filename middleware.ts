import { NextRequest, NextResponse } from "next/server";
import {
  buildPortalRedirectUrl,
  PORTAL_SESSION_COOKIE,
  readPortalSession,
} from "@/lib/auth/portal";
import { signInEnded } from "@/lib/auth/ended";

const PUBLIC_PATHS = new Set(["/auth/portal", "/favicon.ico", "/api/desk-list", "/api/runs", "/api/runs/older"]);

function isPublicPath(pathname: string) {
  if (PUBLIC_PATHS.has(pathname)) return true;
  if (/^\/api\/runs\/[a-z0-9]{10,40}(\/(dismiss|recheck|line|ask))?$/.test(pathname)) return true; // own token, this machine only (lib/runs.ts)
  if (pathname.startsWith("/_next/")) return true;
  if (pathname.startsWith("/generated/")) return true;
  return false;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const session = await readPortalSession(req.cookies.get(PORTAL_SESSION_COOKIE)?.value);
  if (session) {
    try {
      if (!(await signInEnded(session.portalUserId, session.iat))) return NextResponse.next();
    } catch {
      return new NextResponse("Your sign-in could not be checked just now. Try again in a minute.", {
        status: 503,
        headers: { "Retry-After": "30", "Cache-Control": "no-store" },
      });
    }
  }

  const redirectUrl = buildPortalRedirectUrl(req);

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      {
        error: "Authentication required",
        redirectTo: redirectUrl.toString(),
      },
      { status: 401 }
    );
  }

  return NextResponse.redirect(redirectUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};

import { clearSessionCookie, revokeSessionByToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { jsonOk } from "@/lib/http";

export async function POST(req: Request) {
  const cookieHeader = req.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const rawToken = decodeURIComponent(part.slice(idx + 1).trim());
      if (rawToken) await revokeSessionByToken(rawToken);
    }
  }
  const res = jsonOk({ ok: true });
  clearSessionCookie(res);
  return res;
}

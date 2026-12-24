import { eq } from "drizzle-orm";
import { LoginSchema, verifyPassword } from "@relaymesh/shared";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { attachSessionCookie, createSession } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const body = LoginSchema.parse(await parseJsonBody(req));
    const db = getDb();
    const email = body.email.toLowerCase().trim();

    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new HttpError(401, "Invalid email or password.", "INVALID_CREDENTIALS");
    }

    const session = await createSession(user.id, req.headers.get("user-agent"));
    const res = jsonOk({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        handle: user.handle,
        avatarColor: user.avatarColor,
      },
    });
    attachSessionCookie(res, session.rawToken, session.expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

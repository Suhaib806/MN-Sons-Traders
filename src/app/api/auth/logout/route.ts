import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { deleteSession, getCurrentUser, SESSION_COOKIE_NAME, writeAuditLog } from "@/lib/auth";

export async function POST() {
  try {
    const user = await getCurrentUser();
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      await deleteSession(token);
    }
    if (user) {
      await writeAuditLog({
        userId: user.id,
        username: user.username,
        action: "LOGOUT",
        entityType: "user",
        entityId: user.id,
      });
    }
  } catch {
    // always clear cookie even if DB unavailable
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}

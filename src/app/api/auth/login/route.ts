import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateCredentials, createSession, SESSION_COOKIE_NAME, writeAuditLog } from "@/lib/auth";

const loginSchema = z.object({
  username: z.string().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
    }

    const user = await authenticateCredentials(parsed.data.username, parsed.data.password);
    if (!user) {
      return NextResponse.json({ error: "Invalid username or password." }, { status: 401 });
    }

    const { token, expiresAt } = await createSession(user.id);
    await writeAuditLog({
      userId: user.id,
      username: user.username,
      action: "LOGIN",
      entityType: "user",
      entityId: user.id,
      details: { role: user.role },
    });

    const isHttps =
      req.url.startsWith("https://") ||
      req.headers.get("x-forwarded-proto") === "https";

    const res = NextResponse.json({ user });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      expires: expiresAt,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Login failed" },
      { status: 500 }
    );
  }
}

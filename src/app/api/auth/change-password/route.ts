import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, updateUserPassword, writeAuditLog } from "@/lib/auth";
import { getDb, verifyPasswordSync } from "@/lib/db";

const schema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(6, "New password must be at least 6 characters"),
});

export async function POST(req: Request) {
  const auth = await requireAuth();
  if (auth.error) return auth.error;

  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
  }

  const db = await getDb();
  const row = await db.get<{ password_hash: string }>(
    "SELECT password_hash FROM users WHERE id = ?",
    [auth.user.id]
  );
  if (!row || !verifyPasswordSync(parsed.data.currentPassword, row.password_hash)) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
  }

  await updateUserPassword(auth.user.id, parsed.data.newPassword);
  await writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "CHANGE_PASSWORD",
    entityType: "user",
    entityId: auth.user.id,
  });

  return NextResponse.json({ ok: true, message: "Password updated successfully." });
}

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

  const db = getDb();
  const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(auth.user.id) as {
    password_hash: string;
  };
  if (!verifyPasswordSync(parsed.data.currentPassword, row.password_hash)) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
  }

  updateUserPassword(auth.user.id, parsed.data.newPassword);
  writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "CHANGE_PASSWORD",
    entityType: "user",
    entityId: auth.user.id,
  });

  return NextResponse.json({ ok: true, message: "Password updated successfully." });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb, hashPasswordSync } from "@/lib/db";
import { timestampPKT } from "@/lib/pkt";

const createUserSchema = z.object({
  username: z.string().min(3, "Username must be at least 3 characters").max(40),
  email: z.string().email("Valid email required"),
  full_name: z.string().min(2, "Full name is required"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  role: z.enum(["admin", "staff"]).default("staff"),
  permissions: z.array(z.string()).default([]),
});

export async function GET() {
  const auth = await requireAuth("settings");
  if (auth.error) return auth.error;

  const db = await getDb();
  const users = await db.query(
    "SELECT id, username, email, full_name, role, permissions, is_active, created_at FROM users ORDER BY id ASC"
  );
  return NextResponse.json({ users });
}

export async function POST(req: Request) {
  const auth = await requireAuth("settings");
  if (auth.error) return auth.error;
  if (auth.user.role !== "admin") {
    return NextResponse.json({ error: "Only admin can create user accounts." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
    }
    const d = parsed.data;
    const db = await getDb();
    const now = timestampPKT();
    const hash = hashPasswordSync(d.password);
    const newId = await db.insert(
      `INSERT INTO users (username, email, full_name, password_hash, role, permissions, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [d.username.trim(), d.email.trim(), d.full_name.trim(), hash, d.role, JSON.stringify(d.permissions), now, now]
    );

    await writeAuditLog({
      userId: auth.user.id,
      username: auth.user.username,
      action: "CREATE_USER",
      entityType: "user",
      entityId: newId,
      details: { username: d.username, role: d.role },
    });

    return NextResponse.json({ id: newId, ok: true }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create user";
    return NextResponse.json(
      { error: /unique|duplicate/i.test(msg) ? "Username or email already exists." : msg },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  const auth = await requireAuth("settings");
  if (auth.error) return auth.error;
  if (auth.user.role !== "admin") {
    return NextResponse.json({ error: "Only admin can modify user accounts." }, { status: 403 });
  }

  const body = await req.json();
  const id = Number(body.id);
  if (!id) return NextResponse.json({ error: "User ID required" }, { status: 400 });
  if (id === auth.user.id && body.is_active === false) {
    return NextResponse.json({ error: "You cannot deactivate your own admin account." }, { status: 400 });
  }

  const db = await getDb();
  const now = timestampPKT();
  if (typeof body.is_active === "boolean") {
    await db.run("UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?", [
      body.is_active ? 1 : 0,
      now,
      id,
    ]);
  }
  if (Array.isArray(body.permissions)) {
    await db.run("UPDATE users SET permissions = ?, updated_at = ? WHERE id = ?", [
      JSON.stringify(body.permissions),
      now,
      id,
    ]);
  }
  if (body.role === "admin" || body.role === "staff") {
    await db.run("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [body.role, now, id]);
  }

  await writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "UPDATE_USER",
    entityType: "user",
    entityId: id,
    details: { role: body.role, is_active: body.is_active },
  });

  return NextResponse.json({ ok: true });
}

import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb, hashPasswordSync, verifyPasswordSync } from "./db";
import { timestampPKT } from "./pkt";

export const SESSION_COOKIE_NAME = "egg_erp_session";
const SESSION_DAYS = 7;

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: "admin" | "staff";
  permissions: string[];
  is_active: number;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: number): Promise<{ token: string; expiresAt: Date }> {
  const db = await getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const now = timestampPKT();

  await db.run("DELETE FROM sessions WHERE expires_at < ?", [new Date().toISOString()]);

  await db.run(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?)`,
    [tokenHash, userId, expiresAt.toISOString(), now]
  );

  return { token, expiresAt };
}

export async function deleteSession(token: string): Promise<void> {
  const db = await getDb();
  await db.run("DELETE FROM sessions WHERE token_hash = ?", [hashToken(token)]);
}

export async function authenticateCredentials(
  usernameOrEmail: string,
  password: string
): Promise<AuthUser | null> {
  const db = await getDb();
  const row = await db.get<{
    id: number;
    username: string;
    email: string;
    full_name: string;
    password_hash: string;
    role: "admin" | "staff";
    permissions: string;
    is_active: number;
  }>(
    `SELECT id, username, email, full_name, password_hash, role, permissions, is_active
     FROM users
     WHERE (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?))
     LIMIT 1`,
    [usernameOrEmail.trim(), usernameOrEmail.trim()]
  );

  if (!row || !row.is_active) return null;
  if (!verifyPasswordSync(password, row.password_hash)) return null;

  let perms: string[] = [];
  try {
    perms = JSON.parse(row.permissions || "[]");
  } catch {
    perms = [];
  }

  return {
    id: row.id,
    username: row.username,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    permissions: perms,
    is_active: row.is_active,
  };
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const db = await getDb();
  const tokenHash = hashToken(token);
  const row = await db.get<{
    id: number;
    username: string;
    email: string;
    full_name: string;
    role: "admin" | "staff";
    permissions: string;
    is_active: number;
    expires_at: string;
  }>(
    `SELECT u.id, u.username, u.email, u.full_name, u.role, u.permissions, u.is_active, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
     LIMIT 1`,
    [tokenHash]
  );

  if (!row || !row.is_active) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
    return null;
  }

  let perms: string[] = [];
  try {
    perms = JSON.parse(row.permissions || "[]");
  } catch {
    perms = [];
  }

  return {
    id: row.id,
    username: row.username,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    permissions: perms,
    is_active: row.is_active,
  };
}

export function hasPermission(user: AuthUser, moduleKey?: string): boolean {
  if (user.role === "admin") return true;
  if (!moduleKey) return true;
  return user.permissions.includes(moduleKey);
}

export async function requireAuth(
  moduleKey?: string
): Promise<{ user: AuthUser; error?: never } | { user?: never; error: NextResponse }> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return {
        error: NextResponse.json({ error: "Unauthorized. Please sign in." }, { status: 401 }),
      };
    }
    if (moduleKey && !hasPermission(user, moduleKey)) {
      return {
        error: NextResponse.json(
          { error: `Access denied. You do not have permission for '${moduleKey}'.` },
          { status: 403 }
        ),
      };
    }
    return { user };
  } catch (err) {
    return {
      error: NextResponse.json(
        { error: err instanceof Error ? err.message : "Database connection error" },
        { status: 500 }
      ),
    };
  }
}

export async function writeAuditLog(params: {
  userId?: number | null;
  username?: string;
  action: string;
  entityType: string;
  entityId?: number | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  const db = await getDb();
  await db.run(
    `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      params.userId ?? null,
      params.username ?? "system",
      params.action,
      params.entityType,
      params.entityId ?? null,
      JSON.stringify(params.details ?? {}),
      timestampPKT(),
    ]
  );
}

export async function updateUserPassword(userId: number, newPassword: string): Promise<void> {
  const db = await getDb();
  const hash = hashPasswordSync(newPassword);
  await db.run("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", [
    hash,
    timestampPKT(),
    userId,
  ]);
}

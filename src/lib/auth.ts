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

export function createSession(userId: number): { token: string; expiresAt: Date } {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const now = timestampPKT();

  // Clean up expired sessions occasionally
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt.toISOString(), now);

  return { token, expiresAt };
}

export function deleteSession(token: string): void {
  const db = getDb();
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

export function authenticateCredentials(usernameOrEmail: string, password: string): AuthUser | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT id, username, email, full_name, password_hash, role, permissions, is_active
    FROM users
    WHERE (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?))
    LIMIT 1
  `).get(usernameOrEmail.trim(), usernameOrEmail.trim()) as {
    id: number;
    username: string;
    email: string;
    full_name: string;
    password_hash: string;
    role: "admin" | "staff";
    permissions: string;
    is_active: number;
  } | undefined;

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

  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT u.id, u.username, u.email, u.full_name, u.role, u.permissions, u.is_active, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
    LIMIT 1
  `).get(tokenHash) as {
    id: number;
    username: string;
    email: string;
    full_name: string;
    role: "admin" | "staff";
    permissions: string;
    is_active: number;
    expires_at: string;
  } | undefined;

  if (!row || !row.is_active) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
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
}

export function writeAuditLog(params: {
  userId?: number | null;
  username?: string;
  action: string;
  entityType: string;
  entityId?: number | null;
  details?: Record<string, unknown>;
}): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.userId ?? null,
    params.username ?? "system",
    params.action,
    params.entityType,
    params.entityId ?? null,
    JSON.stringify(params.details ?? {}),
    timestampPKT()
  );
}

export function updateUserPassword(userId: number, newPassword: string): void {
  const db = getDb();
  const hash = hashPasswordSync(newPassword);
  db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(
    hash,
    timestampPKT(),
    userId
  );
}

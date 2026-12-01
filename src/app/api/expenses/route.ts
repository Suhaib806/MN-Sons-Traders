import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { roundMoney } from "@/lib/money";
import { todayPKT, timestampPKT } from "@/lib/pkt";

const expenseSchema = z.object({
  expense_date: z.string().optional(),
  category: z.string().min(1, "Expense category is required"),
  description: z.string().min(2, "Description is required"),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  payment_method: z.string().default("Cash"),
  notes: z.string().optional().default(""),
});

export async function GET(req: Request) {
  const auth = await requireAuth("expenses");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const category = searchParams.get("category") || "";
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";

  const db = getDb();
  const where: string[] = ["status = 'active'"];
  const params: (string | number)[] = [];

  if (category) {
    where.push("category = ?");
    params.push(category);
  }
  if (start && end) {
    where.push("expense_date BETWEEN ? AND ?");
    params.push(start, end);
  }
  const whereSql = `WHERE ${where.join(" AND ")}`;

  const expenses = db
    .prepare(`SELECT * FROM expenses ${whereSql} ORDER BY expense_date DESC, id DESC LIMIT 300`)
    .all(...params);

  const byCategory = db
    .prepare(
      `SELECT category, COUNT(*) AS count, ROUND(COALESCE(SUM(amount), 0), 2) AS total
       FROM expenses ${whereSql}
       GROUP BY category ORDER BY total DESC`
    )
    .all(...params);

  const today = todayPKT();
  const monthStart = `${today.slice(0, 7)}-01`;
  const summary = db
    .prepare(
      `SELECT
        ROUND(COALESCE((SELECT SUM(amount) FROM expenses WHERE status = 'active' AND expense_date = ?), 0), 2) AS today_total,
        ROUND(COALESCE((SELECT SUM(amount) FROM expenses WHERE status = 'active' AND expense_date BETWEEN ? AND ?), 0), 2) AS month_total,
        ROUND(COALESCE((SELECT SUM(amount) FROM expenses ${whereSql}), 0), 2) AS filtered_total`
    )
    .get(today, monthStart, today, ...params);

  return NextResponse.json({ expenses, byCategory, summary });
}

export async function POST(req: Request) {
  const auth = await requireAuth("expenses");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = expenseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid expense" }, { status: 400 });
    }
    const d = parsed.data;
    const db = getDb();
    const res = db
      .prepare(
        `INSERT INTO expenses (expense_date, category, description, amount, payment_method, notes, status, is_demo, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`
      )
      .run(
        d.expense_date || todayPKT(),
        d.category,
        d.description.trim(),
        roundMoney(d.amount),
        d.payment_method,
        d.notes.trim(),
        auth.user.id,
        timestampPKT()
      );
    const id = Number(res.lastInsertRowid);
    writeAuditLog({
      userId: auth.user.id,
      username: auth.user.username,
      action: "CREATE_EXPENSE",
      entityType: "expense",
      entityId: id,
      details: { category: d.category, amount: d.amount },
    });
    return NextResponse.json({ id, ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save expense" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: Request) {
  const auth = await requireAuth("expenses");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const id = Number(searchParams.get("id") || 0);
  if (!id) return NextResponse.json({ error: "Expense ID required" }, { status: 400 });

  const db = getDb();
  db.prepare("UPDATE expenses SET status = 'cancelled' WHERE id = ?").run(id);
  writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "CANCEL_EXPENSE",
    entityType: "expense",
    entityId: id,
  });
  return NextResponse.json({ ok: true });
}

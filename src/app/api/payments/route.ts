import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { recordPayment } from "@/lib/accounting";
import { todayPKT } from "@/lib/pkt";

const createPaymentSchema = z.object({
  party_type: z.enum(["customer", "supplier"]),
  customer_id: z.coerce.number().int().positive().nullable().optional(),
  supplier_id: z.coerce.number().int().positive().nullable().optional(),
  payment_date: z.string().optional(),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  payment_method: z.string().min(1).default("Cash"),
  reference_number: z.string().optional().default(""),
  notes: z.string().optional().default(""),
});

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const partyType = searchParams.get("party_type") === "supplier" ? "supplier" : "customer";
  const auth = await requireAuth(partyType === "customer" ? "customer_payments" : "supplier_payments");
  if (auth.error) return auth.error;

  const search = (searchParams.get("search") || "").trim();
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";
  const method = searchParams.get("method") || "";
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const limit = Math.min(100, Math.max(10, Number(searchParams.get("limit") || 25)));
  const offset = (page - 1) * limit;

  const db = getDb();
  const where: string[] = ["p.party_type = ?"];
  const params: (string | number)[] = [partyType];

  if (search) {
    if (partyType === "customer") {
      where.push("(p.receipt_number LIKE ? OR c.shop_name LIKE ? OR p.reference_number LIKE ?)");
    } else {
      where.push("(p.receipt_number LIKE ? OR s.name LIKE ? OR p.reference_number LIKE ?)");
    }
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  if (method) {
    where.push("p.payment_method = ?");
    params.push(method);
  }
  if (start && end) {
    where.push("p.payment_date BETWEEN ? AND ?");
    params.push(start, end);
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS c,
              COALESCE(SUM(CASE WHEN p.status = 'active' THEN p.amount ELSE 0 END), 0) AS total_amount
       FROM payments p
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       ${whereSql}`
    )
    .get(...params) as { c: number; total_amount: number };

  const today = todayPKT();
  const todayAgg = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total,
              COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN amount ELSE 0 END), 0) AS cash_total
       FROM payments
       WHERE party_type = ? AND status = 'active' AND payment_date = ?`
    )
    .get(partyType, today) as { total: number; cash_total: number };

  const payments = db
    .prepare(
      `SELECT p.*,
              c.shop_name AS customer_name, c.phone AS customer_phone,
              s.name AS supplier_name, s.business_name AS supplier_business, s.phone AS supplier_phone
       FROM payments p
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       ${whereSql}
       ORDER BY p.payment_date DESC, p.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  return NextResponse.json({
    payments,
    summary: {
      filteredTotal: totalRow.total_amount,
      todayTotal: todayAgg.total,
      todayCash: todayAgg.cash_total,
    },
    total: totalRow.c,
    page,
    totalPages: Math.max(1, Math.ceil(totalRow.c / limit)),
  });
}

export async function POST(req: Request) {
  const body = await req.json();
  const partyType = body?.party_type === "supplier" ? "supplier" : "customer";
  const auth = await requireAuth(partyType === "customer" ? "customer_payments" : "supplier_payments");
  if (auth.error) return auth.error;

  try {
    const parsed = createPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid payment data" }, { status: 400 });
    }
    const result = recordPayment(parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to record payment" },
      { status: 400 }
    );
  }
}

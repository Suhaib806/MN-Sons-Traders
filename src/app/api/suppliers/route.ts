import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createSupplier } from "@/lib/accounting";
import { roundMoney } from "@/lib/money";

const createSupplierSchema = z.object({
  name: z.string().min(2, "Supplier name is required"),
  business_name: z.string().optional().default(""),
  phone: z.string().optional().default(""),
  address: z.string().optional().default(""),
  city: z.string().optional().default(""),
  opening_balance: z.coerce.number().default(0),
  notes: z.string().optional().default(""),
});

export async function GET(req: Request) {
  const auth = await requireAuth("suppliers");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get("search") || "").trim();
  const status = searchParams.get("status") || "active";
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const limit = Math.min(200, Math.max(10, Number(searchParams.get("limit") || 25)));
  const offset = (page - 1) * limit;

  const db = await getDb();
  const whereClauses: string[] = [];
  const params: (string | number)[] = [];

  if (status === "active") whereClauses.push("s.is_active = 1");
  else if (status === "inactive") whereClauses.push("s.is_active = 0");

  if (search) {
    whereClauses.push(
      "(LOWER(s.name) LIKE LOWER(?) OR LOWER(s.business_name) LIKE LOWER(?) OR LOWER(s.phone) LIKE LOWER(?) OR LOWER(s.city) LIKE LOWER(?))"
    );
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";

  const rawRows = await db.query<Record<string, unknown>>(
    `SELECT s.*,
            COALESCE((SELECT SUM(credit) - SUM(debit) FROM supplier_ledger WHERE supplier_id = s.id), 0) AS balance,
            COALESCE((SELECT SUM(final_amount) FROM purchases WHERE supplier_id = s.id AND status = 'active'), 0) AS total_purchases,
            COALESCE((SELECT SUM(amount) FROM payments WHERE supplier_id = s.id AND party_type = 'supplier' AND status = 'active'), 0) AS total_payments
     FROM suppliers s
     ${whereSql}
     ORDER BY s.name ASC`,
    params
  );

  const rows = rawRows.map((r) => ({
    ...r,
    balance: roundMoney(Number(r.balance || 0)),
    total_purchases: roundMoney(Number(r.total_purchases || 0)),
    total_payments: roundMoney(Number(r.total_payments || 0)),
  }));

  const total = rows.length;
  return NextResponse.json({
    suppliers: rows.slice(offset, offset + limit),
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}

export async function POST(req: Request) {
  const auth = await requireAuth("suppliers");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = createSupplierSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid supplier data" }, { status: 400 });
    }
    const id = await createSupplier(parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json({ id, ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create supplier" },
      { status: 400 }
    );
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createCustomer } from "@/lib/accounting";
import { daysBetweenPKT, todayPKT } from "@/lib/pkt";
import { roundMoney } from "@/lib/money";

const createCustomerSchema = z.object({
  shop_name: z.string().min(2, "Shop name is required"),
  owner_name: z.string().optional().default(""),
  phone: z.string().optional().default(""),
  address: z.string().optional().default(""),
  area: z.string().optional().default(""),
  city: z.string().optional().default(""),
  opening_balance: z.coerce.number().default(0),
  credit_limit: z.coerce.number().min(0).default(0),
  notes: z.string().optional().default(""),
});

export async function GET(req: Request) {
  const auth = await requireAuth("customers");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get("search") || "").trim();
  const status = searchParams.get("status") || "active";
  const overdueOnly = searchParams.get("overdue") === "1";
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const limit = Math.min(200, Math.max(10, Number(searchParams.get("limit") || 25)));
  const offset = (page - 1) * limit;

  const db = await getDb();
  const whereClauses: string[] = [];
  const params: (string | number)[] = [];

  if (status === "active") whereClauses.push("c.is_active = 1");
  else if (status === "inactive") whereClauses.push("c.is_active = 0");

  if (search) {
    whereClauses.push(
      "(LOWER(c.shop_name) LIKE LOWER(?) OR LOWER(c.owner_name) LIKE LOWER(?) OR LOWER(c.phone) LIKE LOWER(?) OR LOWER(c.area) LIKE LOWER(?) OR LOWER(c.city) LIKE LOWER(?))"
    );
    const q = `%${search}%`;
    params.push(q, q, q, q, q);
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";

  const rows = await db.query<Record<string, unknown>>(
    `SELECT c.*,
            COALESCE((SELECT SUM(debit) - SUM(credit) FROM customer_ledger WHERE customer_id = c.id), 0) AS balance,
            COALESCE((SELECT SUM(grand_total) FROM sales WHERE customer_id = c.id AND status = 'active'), 0) AS total_sales,
            COALESCE((SELECT SUM(amount) FROM payments WHERE customer_id = c.id AND party_type = 'customer' AND status = 'active'), 0) AS total_payments,
            (SELECT MAX(payment_date) FROM payments WHERE customer_id = c.id AND party_type = 'customer' AND status = 'active') AS last_payment_date,
            (SELECT MAX(sale_date) FROM sales WHERE customer_id = c.id AND status = 'active') AS last_sale_date
     FROM customers c
     ${whereSql}
     ORDER BY c.shop_name ASC`,
    params
  );

  const today = todayPKT();
  const enriched = rows.map((r) => {
    const bal = roundMoney(Number(r.balance || 0));
    const creditLimit = Number(r.credit_limit || 0);
    const lastPay = r.last_payment_date as string | null;
    const lastSale = r.last_sale_date as string | null;
    const refDate = lastPay || lastSale || String(r.created_at).slice(0, 10);
    const daysSince = daysBetweenPKT(refDate, today);
    const isOverdue = bal > 0 && ((creditLimit > 0 && bal > creditLimit) || daysSince >= 15);
    return {
      ...r,
      balance: bal,
      total_sales: roundMoney(Number(r.total_sales || 0)),
      total_payments: roundMoney(Number(r.total_payments || 0)),
      days_outstanding: bal > 0 ? Math.max(0, daysSince) : 0,
      is_overdue: isOverdue,
    };
  });

  const filtered = overdueOnly ? enriched.filter((r) => r.is_overdue) : enriched;
  const total = filtered.length;
  const paginated = filtered.slice(offset, offset + limit);

  return NextResponse.json({
    customers: paginated,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}

export async function POST(req: Request) {
  const auth = await requireAuth("customers");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = createCustomerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid shop details" }, { status: 400 });
    }
    const id = await createCustomer(parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json({ id, ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create shop" },
      { status: 400 }
    );
  }
}

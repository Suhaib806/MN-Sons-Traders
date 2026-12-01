import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getCustomerBalance } from "@/lib/accounting";
import { timestampPKT } from "@/lib/pkt";

const updateSchema = z.object({
  shop_name: z.string().min(2).optional(),
  owner_name: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  area: z.string().optional(),
  city: z.string().optional(),
  credit_limit: z.coerce.number().min(0).optional(),
  notes: z.string().optional(),
  is_active: z.boolean().optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("customers");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const customerId = Number(id);
  if (!customerId) return NextResponse.json({ error: "Invalid shop ID" }, { status: 400 });

  const { searchParams } = new URL(req.url);
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";

  const db = getDb();
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(customerId);
  if (!customer) return NextResponse.json({ error: "Shop not found" }, { status: 404 });

  const balance = getCustomerBalance(customerId, db);

  const ledgerParams: (string | number)[] = [customerId];
  let ledgerFilter = "";
  if (start && end) {
    ledgerFilter = "AND entry_date BETWEEN ? AND ?";
    ledgerParams.push(start, end);
  }

  const ledger = db
    .prepare(
      `SELECT * FROM customer_ledger
       WHERE customer_id = ? ${ledgerFilter}
       ORDER BY entry_date ASC, id ASC`
    )
    .all(...ledgerParams);

  const sales = db
    .prepare(
      `SELECT * FROM sales
       WHERE customer_id = ?
       ORDER BY sale_date DESC, id DESC LIMIT 100`
    )
    .all(customerId);

  const payments = db
    .prepare(
      `SELECT * FROM payments
       WHERE customer_id = ? AND party_type = 'customer'
       ORDER BY payment_date DESC, id DESC LIMIT 100`
    )
    .all(customerId);

  const summary = db
    .prepare(
      `SELECT
        ROUND(COALESCE((SELECT SUM(debit) FROM customer_ledger WHERE customer_id = ? AND transaction_type = 'opening_balance'), 0), 2) AS opening_debit,
        ROUND(COALESCE((SELECT SUM(grand_total) FROM sales WHERE customer_id = ? AND status = 'active'), 0), 2) AS total_sales,
        ROUND(COALESCE((SELECT SUM(amount) FROM payments WHERE customer_id = ? AND party_type = 'customer' AND status = 'active'), 0), 2) AS total_payments,
        ROUND(COALESCE((SELECT SUM(refund_amount) FROM returns WHERE customer_id = ? AND return_type = 'customer_return' AND status = 'active'), 0), 2) AS total_returns,
        (SELECT MAX(payment_date) FROM payments WHERE customer_id = ? AND party_type = 'customer' AND status = 'active') AS last_payment_date`
    )
    .get(customerId, customerId, customerId, customerId, customerId);

  return NextResponse.json({
    customer,
    balance,
    summary,
    ledger,
    sales,
    payments,
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("customers");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const customerId = Number(id);
  const body = await req.json();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid data" }, { status: 400 });
  }

  const db = getDb();
  const existing = db.prepare("SELECT * FROM customers WHERE id = ?").get(customerId) as
    | {
        shop_name: string;
        owner_name: string;
        phone: string;
        address: string;
        area: string;
        city: string;
        credit_limit: number;
        notes: string;
        is_active: number;
      }
    | undefined;
  if (!existing) return NextResponse.json({ error: "Shop not found" }, { status: 404 });

  const d = parsed.data;
  db.prepare(`
    UPDATE customers SET
      shop_name = ?, owner_name = ?, phone = ?, address = ?, area = ?, city = ?,
      credit_limit = ?, notes = ?, is_active = ?, updated_at = ?
    WHERE id = ?
  `).run(
    d.shop_name?.trim() ?? existing.shop_name,
    d.owner_name?.trim() ?? existing.owner_name,
    d.phone?.trim() ?? existing.phone,
    d.address?.trim() ?? existing.address,
    d.area?.trim() ?? existing.area,
    d.city?.trim() ?? existing.city,
    d.credit_limit ?? existing.credit_limit,
    d.notes?.trim() ?? existing.notes,
    typeof d.is_active === "boolean" ? (d.is_active ? 1 : 0) : existing.is_active,
    timestampPKT(),
    customerId
  );

  writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "UPDATE_CUSTOMER",
    entityType: "customer",
    entityId: customerId,
    details: d as Record<string, unknown>,
  });

  return NextResponse.json({ ok: true });
}

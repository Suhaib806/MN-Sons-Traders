import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getCustomerBalance } from "@/lib/accounting";
import { timestampPKT } from "@/lib/pkt";
import { roundMoney } from "@/lib/money";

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

  const db = await getDb();
  const customer = await db.get("SELECT * FROM customers WHERE id = ?", [customerId]);
  if (!customer) return NextResponse.json({ error: "Shop not found" }, { status: 404 });

  const balance = await getCustomerBalance(customerId, db);

  const ledgerParams: (string | number)[] = [customerId];
  let ledgerFilter = "";
  if (start && end) {
    ledgerFilter = "AND entry_date BETWEEN ? AND ?";
    ledgerParams.push(start, end);
  }

  const ledger = await db.query(
    `SELECT * FROM customer_ledger
     WHERE customer_id = ? ${ledgerFilter}
     ORDER BY entry_date ASC, id ASC`,
    ledgerParams
  );

  const sales = await db.query(
    `SELECT * FROM sales
     WHERE customer_id = ?
     ORDER BY sale_date DESC, id DESC LIMIT 100`,
    [customerId]
  );

  const payments = await db.query(
    `SELECT * FROM payments
     WHERE customer_id = ? AND party_type = 'customer'
     ORDER BY payment_date DESC, id DESC LIMIT 100`,
    [customerId]
  );

  const rawSummary = await db.get<{
    opening_debit: number;
    total_sales: number;
    total_payments: number;
    total_returns: number;
    last_payment_date: string | null;
  }>(
    `SELECT
      COALESCE((SELECT SUM(debit) FROM customer_ledger WHERE customer_id = ? AND transaction_type = 'opening_balance'), 0) AS opening_debit,
      COALESCE((SELECT SUM(grand_total) FROM sales WHERE customer_id = ? AND status = 'active'), 0) AS total_sales,
      COALESCE((SELECT SUM(amount) FROM payments WHERE customer_id = ? AND party_type = 'customer' AND status = 'active'), 0) AS total_payments,
      COALESCE((SELECT SUM(refund_amount) FROM returns WHERE customer_id = ? AND return_type = 'customer_return' AND status = 'active'), 0) AS total_returns,
      (SELECT MAX(payment_date) FROM payments WHERE customer_id = ? AND party_type = 'customer' AND status = 'active') AS last_payment_date`,
    [customerId, customerId, customerId, customerId, customerId]
  );

  const summary = {
    opening_debit: roundMoney(Number(rawSummary?.opening_debit || 0)),
    total_sales: roundMoney(Number(rawSummary?.total_sales || 0)),
    total_payments: roundMoney(Number(rawSummary?.total_payments || 0)),
    total_returns: roundMoney(Number(rawSummary?.total_returns || 0)),
    last_payment_date: rawSummary?.last_payment_date ?? null,
  };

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

  const db = await getDb();
  const existing = await db.get<{
    shop_name: string;
    owner_name: string;
    phone: string;
    address: string;
    area: string;
    city: string;
    credit_limit: number;
    notes: string;
    is_active: number;
  }>("SELECT * FROM customers WHERE id = ?", [customerId]);
  if (!existing) return NextResponse.json({ error: "Shop not found" }, { status: 404 });

  const d = parsed.data;
  await db.run(
    `UPDATE customers SET
      shop_name = ?, owner_name = ?, phone = ?, address = ?, area = ?, city = ?,
      credit_limit = ?, notes = ?, is_active = ?, updated_at = ?
    WHERE id = ?`,
    [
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
      customerId,
    ]
  );

  await writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "UPDATE_CUSTOMER",
    entityType: "customer",
    entityId: customerId,
    details: d as Record<string, unknown>,
  });

  return NextResponse.json({ ok: true });
}

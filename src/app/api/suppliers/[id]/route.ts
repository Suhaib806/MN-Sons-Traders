import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getSupplierBalance } from "@/lib/accounting";
import { timestampPKT } from "@/lib/pkt";

const updateSchema = z.object({
  name: z.string().min(2).optional(),
  business_name: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  notes: z.string().optional(),
  is_active: z.boolean().optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("suppliers");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const supplierId = Number(id);
  const { searchParams } = new URL(req.url);
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";

  const db = await getDb();
  const supplier = await db.get("SELECT * FROM suppliers WHERE id = ?", [supplierId]);
  if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });

  const balance = await getSupplierBalance(supplierId, db);

  const ledgerParams: (string | number)[] = [supplierId];
  let ledgerFilter = "";
  if (start && end) {
    ledgerFilter = "AND entry_date BETWEEN ? AND ?";
    ledgerParams.push(start, end);
  }

  const ledger = await db.query(
    `SELECT * FROM supplier_ledger
     WHERE supplier_id = ? ${ledgerFilter}
     ORDER BY entry_date ASC, id ASC`,
    ledgerParams
  );

  const purchases = await db.query(
    "SELECT * FROM purchases WHERE supplier_id = ? ORDER BY purchase_date DESC, id DESC LIMIT 100",
    [supplierId]
  );

  const payments = await db.query(
    "SELECT * FROM payments WHERE supplier_id = ? AND party_type = 'supplier' ORDER BY payment_date DESC, id DESC LIMIT 100",
    [supplierId]
  );

  return NextResponse.json({
    supplier,
    balance,
    ledger,
    purchases,
    payments,
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("suppliers");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const supplierId = Number(id);
  const body = await req.json();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
  }

  const db = await getDb();
  const existing = await db.get<{
    name: string;
    business_name: string;
    phone: string;
    address: string;
    city: string;
    notes: string;
    is_active: number;
  }>("SELECT * FROM suppliers WHERE id = ?", [supplierId]);
  if (!existing) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });

  const d = parsed.data;
  await db.run(
    `UPDATE suppliers SET
      name = ?, business_name = ?, phone = ?, address = ?, city = ?, notes = ?, is_active = ?, updated_at = ?
    WHERE id = ?`,
    [
      d.name?.trim() ?? existing.name,
      d.business_name?.trim() ?? existing.business_name,
      d.phone?.trim() ?? existing.phone,
      d.address?.trim() ?? existing.address,
      d.city?.trim() ?? existing.city,
      d.notes?.trim() ?? existing.notes,
      typeof d.is_active === "boolean" ? (d.is_active ? 1 : 0) : existing.is_active,
      timestampPKT(),
      supplierId,
    ]
  );

  await writeAuditLog({
    userId: auth.user.id,
    username: auth.user.username,
    action: "UPDATE_SUPPLIER",
    entityType: "supplier",
    entityId: supplierId,
    details: d as Record<string, unknown>,
  });

  return NextResponse.json({ ok: true });
}

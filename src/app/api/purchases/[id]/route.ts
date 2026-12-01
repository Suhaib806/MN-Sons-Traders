import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { cancelPurchase } from "@/lib/accounting";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("purchases");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const purchaseId = Number(id);
  const db = getDb();
  const purchase = db
    .prepare(
      `SELECT p.*, s.name AS supplier_name, s.business_name, s.phone AS supplier_phone
       FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.id = ?`
    )
    .get(purchaseId);
  if (!purchase) return NextResponse.json({ error: "Purchase not found" }, { status: 404 });

  const items = db
    .prepare(
      `SELECT pi.*, c.name AS category_name
       FROM purchase_items pi JOIN egg_categories c ON c.id = pi.category_id
       WHERE pi.purchase_id = ?`
    )
    .all(purchaseId);

  return NextResponse.json({ purchase, items });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("purchases");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const reason = String(body.reason || "Cancelled by user").trim();
    const res = cancelPurchase(Number(id), reason, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to cancel purchase" },
      { status: 400 }
    );
  }
}

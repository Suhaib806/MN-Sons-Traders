import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { cancelSale, editSale, getSettings } from "@/lib/accounting";

const editSaleSchema = z.object({
  sale_date: z.string().optional(),
  customer_id: z.coerce.number().int().positive(),
  items: z
    .array(
      z.object({
        category_id: z.coerce.number().int().positive(),
        quantity: z.coerce.number().positive(),
        unit: z.enum(["carton", "tray", "dozen", "piece"]),
        rate_per_unit: z.coerce.number().min(0),
      })
    )
    .min(1),
  discount: z.coerce.number().min(0).default(0),
  amount_received: z.coerce.number().min(0).default(0),
  payment_method: z.string().default("Cash"),
  notes: z.string().optional().default(""),
  override_stock: z.boolean().optional().default(false),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("sales");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const saleId = Number(id);
  const db = getDb();

  const sale = db
    .prepare(
      `SELECT s.*, c.shop_name, c.owner_name, c.phone AS customer_phone, c.address AS customer_address, c.area AS customer_area, c.city AS customer_city
       FROM sales s
       JOIN customers c ON c.id = s.customer_id
       WHERE s.id = ?`
    )
    .get(saleId);
  if (!sale) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });

  const items = db
    .prepare(
      `SELECT si.*, ec.name AS category_name, ec.urdu_name
       FROM sale_items si
       JOIN egg_categories ec ON ec.id = si.category_id
       WHERE si.sale_id = ?
       ORDER BY si.id ASC`
    )
    .all(saleId);

  const settings = getSettings(db);

  return NextResponse.json({ sale, items, settings });
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("sales");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = editSaleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid invoice update" }, { status: 400 });
    }
    const result = editSale(Number(id), parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update invoice" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("sales");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const reason = String(body.reason || "Cancelled by user").trim();
    const res = cancelSale(Number(id), reason, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to cancel invoice" },
      { status: 400 }
    );
  }
}

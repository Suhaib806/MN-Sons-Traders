import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createReturnOrDamage } from "@/lib/accounting";

const returnSchema = z.object({
  return_type: z.enum(["customer_return", "supplier_return", "damaged", "expired"]),
  return_date: z.string().optional(),
  customer_id: z.coerce.number().int().positive().nullable().optional(),
  supplier_id: z.coerce.number().int().positive().nullable().optional(),
  original_sale_id: z.coerce.number().int().positive().nullable().optional(),
  original_purchase_id: z.coerce.number().int().positive().nullable().optional(),
  category_id: z.coerce.number().int().positive("Select an egg category"),
  quantity: z.coerce.number().positive("Quantity must be greater than zero"),
  unit: z.enum(["carton", "tray", "dozen", "piece"]),
  is_saleable: z.boolean().optional().default(false),
  refund_amount: z.coerce.number().min(0).default(0),
  reason: z.string().min(2, "Reason is required"),
  notes: z.string().optional().default(""),
});

export async function GET(req: Request) {
  const auth = await requireAuth("returns");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") || "";
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";

  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (type) {
    where.push("r.return_type = ?");
    params.push(type);
  }
  if (start && end) {
    where.push("r.return_date BETWEEN ? AND ?");
    params.push(start, end);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const records = db
    .prepare(
      `SELECT r.*,
              ec.name AS category_name,
              c.shop_name AS customer_name,
              sup.name AS supplier_name,
              s.invoice_number AS sale_invoice_number
       FROM returns r
       JOIN egg_categories ec ON ec.id = r.category_id
       LEFT JOIN customers c ON c.id = r.customer_id
       LEFT JOIN suppliers sup ON sup.id = r.supplier_id
       LEFT JOIN sales s ON s.id = r.original_sale_id
       ${whereSql}
       ORDER BY r.return_date DESC, r.id DESC
       LIMIT 200`
    )
    .all(...params);

  const summary = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN return_type = 'customer_return' AND status = 'active' THEN total_eggs ELSE 0 END), 0) AS customer_return_eggs,
        COALESCE(SUM(CASE WHEN return_type = 'customer_return' AND status = 'active' THEN refund_amount ELSE 0 END), 0) AS customer_refunds,
        COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') AND status = 'active' THEN total_eggs ELSE 0 END), 0) AS damaged_eggs,
        COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') AND status = 'active' THEN total_cost ELSE 0 END), 0) AS damaged_cost
       FROM returns r ${whereSql}`
    )
    .get(...params);

  return NextResponse.json({ records, summary });
}

export async function POST(req: Request) {
  const auth = await requireAuth("returns");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = returnSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid return data" }, { status: 400 });
    }
    const result = createReturnOrDamage(parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to record return/damage" },
      { status: 400 }
    );
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createPurchase } from "@/lib/accounting";

const purchaseItemSchema = z.object({
  category_id: z.coerce.number().int().positive(),
  cartons: z.coerce.number().int().min(0).default(0),
  trays: z.coerce.number().int().min(0).default(0),
  dozens: z.coerce.number().int().min(0).default(0),
  pieces: z.coerce.number().int().min(0).default(0),
  rate_unit: z.enum(["carton", "tray", "dozen", "piece"]).default("tray"),
  purchase_rate: z.coerce.number().min(0),
});

const createPurchaseSchema = z.object({
  purchase_date: z.string().optional(),
  supplier_id: z.coerce.number().int().positive("Select a supplier"),
  items: z.array(purchaseItemSchema).min(1, "Add at least one egg item"),
  discount: z.coerce.number().min(0).default(0),
  additional_expenses: z.coerce.number().min(0).default(0),
  amount_paid: z.coerce.number().min(0).default(0),
  payment_method: z.string().default("Cash"),
  notes: z.string().optional().default(""),
});

export async function GET(req: Request) {
  const auth = await requireAuth("purchases");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get("search") || "").trim();
  const supplierId = Number(searchParams.get("supplier_id") || 0);
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const limit = Math.min(100, Math.max(10, Number(searchParams.get("limit") || 25)));
  const offset = (page - 1) * limit;

  const db = await getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (search) {
    where.push(
      "(LOWER(p.invoice_number) LIKE LOWER(?) OR LOWER(s.name) LIKE LOWER(?) OR LOWER(s.business_name) LIKE LOWER(?))"
    );
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  if (supplierId > 0) {
    where.push("p.supplier_id = ?");
    params.push(supplierId);
  }
  if (start && end) {
    where.push("p.purchase_date BETWEEN ? AND ?");
    params.push(start, end);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = await db.get<{ c: number }>(
    `SELECT COUNT(*) AS c FROM purchases p JOIN suppliers s ON s.id = p.supplier_id ${whereSql}`,
    params
  );
  const total = Number(totalRow?.c || 0);

  const purchases = await db.query<Record<string, unknown>>(
    `SELECT p.*, s.name AS supplier_name, s.business_name AS supplier_business
     FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id
     ${whereSql}
     ORDER BY p.purchase_date DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const enriched = [];
  for (const p of purchases) {
    const items = await db.query(
      `SELECT pi.*, c.name AS category_name
       FROM purchase_items pi JOIN egg_categories c ON c.id = pi.category_id
       WHERE pi.purchase_id = ?`,
      [Number(p.id)]
    );
    enriched.push({ ...p, items });
  }

  return NextResponse.json({
    purchases: enriched,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}

export async function POST(req: Request) {
  const auth = await requireAuth("purchases");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = createPurchaseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid purchase data" }, { status: 400 });
    }
    const result = await createPurchase(parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save purchase" },
      { status: 400 }
    );
  }
}

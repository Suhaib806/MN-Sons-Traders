import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createSale } from "@/lib/accounting";

const saleItemSchema = z.object({
  category_id: z.coerce.number().int().positive(),
  quantity: z.coerce.number().positive(),
  unit: z.enum(["carton", "tray", "dozen", "piece"]),
  rate_per_unit: z.coerce.number().min(0),
});

const createSaleSchema = z.object({
  sale_date: z.string().optional(),
  customer_id: z.coerce.number().int().positive("Select a shop/customer"),
  items: z.array(saleItemSchema).min(1, "Add at least one egg item"),
  discount: z.coerce.number().min(0).default(0),
  amount_received: z.coerce.number().min(0).default(0),
  payment_method: z.string().default("Cash"),
  notes: z.string().optional().default(""),
  override_stock: z.boolean().optional().default(false),
});

export async function GET(req: Request) {
  const auth = await requireAuth("sales");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get("search") || "").trim();
  const customerId = Number(searchParams.get("customer_id") || 0);
  const paymentStatus = searchParams.get("payment_status") || "";
  const status = searchParams.get("status") || "all";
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
      "(LOWER(s.invoice_number) LIKE LOWER(?) OR LOWER(c.shop_name) LIKE LOWER(?) OR LOWER(c.phone) LIKE LOWER(?))"
    );
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  if (customerId > 0) {
    where.push("s.customer_id = ?");
    params.push(customerId);
  }
  if (paymentStatus) {
    where.push("s.payment_status = ?");
    params.push(paymentStatus);
  }
  if (status === "active" || status === "cancelled") {
    where.push("s.status = ?");
    params.push(status);
  }
  if (start && end) {
    where.push("s.sale_date BETWEEN ? AND ?");
    params.push(start, end);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const agg = (await db.get<{
    c: number;
    total_sales: number;
    total_received: number;
    total_eggs: number;
  }>(
    `SELECT COUNT(*) AS c,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.grand_total ELSE 0 END), 0) AS total_sales,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.amount_received ELSE 0 END), 0) AS total_received,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.total_eggs ELSE 0 END), 0) AS total_eggs
     FROM sales s JOIN customers c ON c.id = s.customer_id ${whereSql}`,
    params
  )) || { c: 0, total_sales: 0, total_received: 0, total_eggs: 0 };

  const sales = await db.query(
    `SELECT s.*, c.shop_name, c.phone AS customer_phone, c.area AS customer_area
     FROM sales s
     JOIN customers c ON c.id = s.customer_id
     ${whereSql}
     ORDER BY s.sale_date DESC, s.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const totalCount = Number(agg.c || 0);

  return NextResponse.json({
    sales,
    summary: {
      totalInvoices: totalCount,
      totalSales: Number(agg.total_sales || 0),
      totalReceived: Number(agg.total_received || 0),
      totalEggs: Number(agg.total_eggs || 0),
    },
    total: totalCount,
    page,
    totalPages: Math.max(1, Math.ceil(totalCount / limit)),
  });
}

export async function POST(req: Request) {
  const auth = await requireAuth("sales");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = createSaleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid invoice data" }, { status: 400 });
    }
    const result = await createSale(parsed.data, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save invoice" },
      { status: 400 }
    );
  }
}

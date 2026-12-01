import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createStockAdjustment } from "@/lib/accounting";

const adjustSchema = z.object({
  category_id: z.coerce.number().int().positive("Select an egg category"),
  adjustment_date: z.string().optional(),
  adjustment_type: z.enum(["opening", "add", "subtract", "damage"]),
  cartons: z.coerce.number().int().min(0).default(0),
  trays: z.coerce.number().int().min(0).default(0),
  dozens: z.coerce.number().int().min(0).default(0),
  pieces: z.coerce.number().int().min(0).default(0),
  cost_per_tray: z.coerce.number().min(0).optional(),
  reason: z.string().min(2, "Reason is required"),
  notes: z.string().optional().default(""),
});

export async function GET() {
  const auth = await requireAuth("stock_adjustments");
  if (auth.error) return auth.error;

  const db = getDb();
  const adjustments = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.tray_eggs, c.carton_trays
       FROM stock_adjustments a
       JOIN egg_categories c ON c.id = a.category_id
       ORDER BY a.id DESC LIMIT 200`
    )
    .all();

  return NextResponse.json({ adjustments });
}

export async function POST(req: Request) {
  const auth = await requireAuth("stock_adjustments");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = adjustSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid adjustment" }, { status: 400 });
    }
    const result = createStockAdjustment(parsed.data, {
      id: auth.user.id,
      username: auth.user.username,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Stock adjustment failed" },
      { status: 400 }
    );
  }
}

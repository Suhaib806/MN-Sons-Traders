import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb, withTransaction } from "@/lib/db";
import { breakdownEggs } from "@/lib/units";
import { roundMoney, roundRate } from "@/lib/money";
import { timestampPKT } from "@/lib/pkt";

const categorySchema = z.object({
  id: z.number().optional(),
  name: z.string().min(2, "Category name is required"),
  urdu_name: z.string().optional().default(""),
  description: z.string().optional().default(""),
  tray_eggs: z.coerce.number().int().min(1).default(30),
  carton_trays: z.coerce.number().int().min(1).default(12),
  default_purchase_rate_tray: z.coerce.number().min(0).default(0),
  default_selling_rate_tray: z.coerce.number().min(0).default(0),
  low_stock_threshold_eggs: z.coerce.number().int().min(0).default(360),
  is_active: z.boolean().optional().default(true),
});

export async function GET(req: Request) {
  const auth = await requireAuth("inventory");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const categoryId = Number(searchParams.get("category_id") || 0);
  const movementType = searchParams.get("type") || "";
  const limit = Math.min(200, Number(searchParams.get("limit") || 100));

  const db = await getDb();
  const categories = await db.query<{
    id: number;
    name: string;
    urdu_name: string;
    description: string;
    tray_eggs: number;
    carton_trays: number;
    default_purchase_rate_tray: number;
    default_selling_rate_tray: number;
    low_stock_threshold_eggs: number;
    current_stock_eggs: number;
    avg_cost_per_egg: number;
    is_active: number;
  }>("SELECT * FROM egg_categories ORDER BY sort_order ASC, id ASC");

  const enrichedCategories = categories.map((c) => {
    const stockEggs = Number(c.current_stock_eggs);
    const trayEggs = Number(c.tray_eggs);
    const cartonTrays = Number(c.carton_trays);
    const bd = breakdownEggs(stockEggs, { trayEggs, cartonTrays });
    const valuation = roundMoney(Math.max(0, stockEggs) * Number(c.avg_cost_per_egg));
    const isLow = Number(c.is_active) === 1 && stockEggs <= Number(c.low_stock_threshold_eggs);
    return {
      ...c,
      current_stock_eggs: stockEggs,
      eggs_per_carton: trayEggs * cartonTrays,
      breakdown: bd,
      valuation,
      is_low_stock: isLow,
    };
  });

  const where: string[] = [];
  const params: (string | number)[] = [];
  if (categoryId > 0) {
    where.push("m.category_id = ?");
    params.push(categoryId);
  }
  if (movementType) {
    where.push("m.movement_type = ?");
    params.push(movementType);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const movements = await db.query(
    `SELECT m.*, c.name AS category_name, c.tray_eggs, c.carton_trays
     FROM stock_movements m
     JOIN egg_categories c ON c.id = m.category_id
     ${whereSql}
     ORDER BY m.id DESC
     LIMIT ?`,
    [...params, limit]
  );

  const totalEggs = enrichedCategories.reduce((s, c) => s + (c.is_active ? c.current_stock_eggs : 0), 0);
  const totalValuation = roundMoney(
    enrichedCategories.reduce((s, c) => s + (c.is_active ? c.valuation : 0), 0)
  );

  return NextResponse.json({
    categories: enrichedCategories,
    movements,
    summary: {
      totalEggs,
      totalValuation,
      lowStockCount: enrichedCategories.filter((c) => c.is_low_stock).length,
    },
  });
}

export async function POST(req: Request) {
  const auth = await requireAuth("inventory");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = categorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid category" }, { status: 400 });
    }
    const d = parsed.data;
    const now = timestampPKT();

    const id = await withTransaction(async (db) => {
      const avgEgg = roundRate(d.default_purchase_rate_tray / d.tray_eggs);
      const catId = await db.insert(
        `INSERT INTO egg_categories (
          name, urdu_name, description, tray_eggs, carton_trays,
          default_purchase_rate_tray, default_selling_rate_tray,
          low_stock_threshold_eggs, current_stock_eggs, avg_cost_per_egg,
          is_active, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 10, ?, ?)`,
        [
          d.name.trim(),
          d.urdu_name.trim(),
          d.description.trim(),
          d.tray_eggs,
          d.carton_trays,
          d.default_purchase_rate_tray,
          d.default_selling_rate_tray,
          d.low_stock_threshold_eggs,
          avgEgg,
          d.is_active ? 1 : 0,
          now,
          now,
        ]
      );

      const units: Array<{ u: "carton" | "tray" | "dozen" | "piece"; eggs: number; label: string }> = [
        { u: "carton", eggs: d.tray_eggs * d.carton_trays, label: "Carton" },
        { u: "tray", eggs: d.tray_eggs, label: "Tray" },
        { u: "dozen", eggs: 12, label: "Dozen" },
        { u: "piece", eggs: 1, label: "Piece" },
      ];
      for (const u of units) {
        await db.run(
          `INSERT INTO products (category_id, name, unit_type, eggs_per_unit, purchase_rate, selling_rate, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [
            catId,
            `${d.name.trim()} (${u.label})`,
            u.u,
            u.eggs,
            roundMoney((d.default_purchase_rate_tray / d.tray_eggs) * u.eggs),
            roundMoney((d.default_selling_rate_tray / d.tray_eggs) * u.eggs),
            now,
            now,
          ]
        );
      }

      await writeAuditLog({
        userId: auth.user.id,
        username: auth.user.username,
        action: "CREATE_CATEGORY",
        entityType: "egg_category",
        entityId: catId,
        details: { name: d.name },
      });

      return catId;
    });

    return NextResponse.json({ id, ok: true }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create category";
    return NextResponse.json(
      { error: /unique|duplicate/i.test(msg) ? "Category name already exists." : msg },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  const auth = await requireAuth("inventory");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = categorySchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return NextResponse.json({ error: "Valid category ID and details are required." }, { status: 400 });
    }
    const d = parsed.data;
    const now = timestampPKT();

    await withTransaction(async (db) => {
      await db.run(
        `UPDATE egg_categories SET
          name = ?, urdu_name = ?, description = ?, tray_eggs = ?, carton_trays = ?,
          default_purchase_rate_tray = ?, default_selling_rate_tray = ?,
          low_stock_threshold_eggs = ?, is_active = ?, updated_at = ?
        WHERE id = ?`,
        [
          d.name.trim(),
          d.urdu_name.trim(),
          d.description.trim(),
          d.tray_eggs,
          d.carton_trays,
          d.default_purchase_rate_tray,
          d.default_selling_rate_tray,
          d.low_stock_threshold_eggs,
          d.is_active ? 1 : 0,
          now,
          d.id!,
        ]
      );

      const units: Array<{ u: "carton" | "tray" | "dozen" | "piece"; eggs: number; label: string }> = [
        { u: "carton", eggs: d.tray_eggs * d.carton_trays, label: "Carton" },
        { u: "tray", eggs: d.tray_eggs, label: "Tray" },
        { u: "dozen", eggs: 12, label: "Dozen" },
        { u: "piece", eggs: 1, label: "Piece" },
      ];
      for (const u of units) {
        await db.run(
          `UPDATE products SET name = ?, eggs_per_unit = ?, purchase_rate = ?, selling_rate = ?, updated_at = ?
           WHERE category_id = ? AND unit_type = ?`,
          [
            `${d.name.trim()} (${u.label})`,
            u.eggs,
            roundMoney((d.default_purchase_rate_tray / d.tray_eggs) * u.eggs),
            roundMoney((d.default_selling_rate_tray / d.tray_eggs) * u.eggs),
            now,
            d.id!,
            u.u,
          ]
        );
      }

      await writeAuditLog({
        userId: auth.user.id,
        username: auth.user.username,
        action: "UPDATE_CATEGORY",
        entityType: "egg_category",
        entityId: d.id,
        details: { name: d.name, tray_eggs: d.tray_eggs, carton_trays: d.carton_trays },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update category" },
      { status: 400 }
    );
  }
}

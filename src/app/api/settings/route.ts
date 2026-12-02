import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, writeAuditLog } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getSettings, hasDemoData } from "@/lib/accounting";
import { timestampPKT } from "@/lib/pkt";

const settingsSchema = z.object({
  business_name: z.string().min(2),
  business_logo: z.string().optional().default(""),
  business_address: z.string().optional().default(""),
  phone: z.string().optional().default(""),
  currency: z.string().default("PKR"),
  invoice_prefix: z.string().min(1).max(10).default("INV"),
  purchase_prefix: z.string().min(1).max(10).default("PUR"),
  next_invoice_number: z.coerce.number().int().min(1),
  next_purchase_number: z.coerce.number().int().min(1),
  default_tray_eggs: z.coerce.number().int().min(1).default(30),
  default_carton_trays: z.coerce.number().int().min(1).default(12),
  low_stock_threshold_eggs: z.coerce.number().int().min(0).default(360),
  allow_negative_stock_override: z.boolean().default(false),
  payment_methods: z.array(z.string().min(1)).min(1),
  expense_categories: z.array(z.string().min(1)).min(1),
  date_format: z.string().default("DD-MM-YYYY"),
  language: z.enum(["en", "ur"]).default("en"),
  receipt_footer: z.string().default("Thank you for your business!"),
});

export async function GET() {
  const auth = await requireAuth("settings");
  if (auth.error) return auth.error;

  const db = await getDb();
  const settings = await getSettings(db);
  const auditLogs = await db.query("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100");

  return NextResponse.json({
    settings,
    auditLogs,
    hasDemoData: await hasDemoData(),
  });
}

export async function PUT(req: Request) {
  const auth = await requireAuth("settings");
  if (auth.error) return auth.error;
  if (auth.user.role !== "admin") {
    return NextResponse.json({ error: "Only Admin can modify business settings." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid settings" }, { status: 400 });
    }
    const d = parsed.data;
    const db = await getDb();
    await db.run(
      `UPDATE business_settings SET
        business_name = ?, business_logo = ?, business_address = ?, phone = ?,
        currency = ?, invoice_prefix = ?, purchase_prefix = ?,
        next_invoice_number = ?, next_purchase_number = ?,
        default_tray_eggs = ?, default_carton_trays = ?, low_stock_threshold_eggs = ?,
        allow_negative_stock_override = ?, payment_methods = ?, expense_categories = ?,
        date_format = ?, language = ?, receipt_footer = ?, updated_at = ?
      WHERE id = 1`,
      [
        d.business_name.trim(),
        d.business_logo,
        d.business_address.trim(),
        d.phone.trim(),
        d.currency,
        d.invoice_prefix.trim().toUpperCase(),
        d.purchase_prefix.trim().toUpperCase(),
        d.next_invoice_number,
        d.next_purchase_number,
        d.default_tray_eggs,
        d.default_carton_trays,
        d.low_stock_threshold_eggs,
        d.allow_negative_stock_override ? 1 : 0,
        JSON.stringify(d.payment_methods),
        JSON.stringify(d.expense_categories),
        d.date_format,
        d.language,
        d.receipt_footer.trim(),
        timestampPKT(),
      ]
    );

    await writeAuditLog({
      userId: auth.user.id,
      username: auth.user.username,
      action: "UPDATE_SETTINGS",
      entityType: "business_settings",
      entityId: 1,
      details: { business_name: d.business_name, default_carton_trays: d.default_carton_trays },
    });

    return NextResponse.json({ ok: true, settings: await getSettings(db) });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings" },
      { status: 400 }
    );
  }
}

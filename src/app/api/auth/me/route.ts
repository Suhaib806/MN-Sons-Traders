import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSettings, hasDemoData } from "@/lib/accounting";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ user: null }, { status: 401 });
    }
    const db = await getDb();
    const settings = await getSettings(db);
    return NextResponse.json({
      user,
      settings,
      hasDemoData: await hasDemoData(),
      dbDialect: db.dialect,
    });
  } catch (err) {
    return NextResponse.json(
      { user: null, error: err instanceof Error ? err.message : "Server error" },
      { status: 500 }
    );
  }
}

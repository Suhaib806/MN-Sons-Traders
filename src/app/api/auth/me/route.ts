import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSettings, hasDemoData } from "@/lib/accounting";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ user: null }, { status: 401 });
    }
    const settings = await getSettings();
    return NextResponse.json({
      user,
      settings,
      hasDemoData: await hasDemoData(),
    });
  } catch (err) {
    return NextResponse.json(
      { user: null, error: err instanceof Error ? err.message : "Server error" },
      { status: 500 }
    );
  }
}

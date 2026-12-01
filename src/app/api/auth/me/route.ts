import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSettings, hasDemoData } from "@/lib/accounting";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  const settings = getSettings();
  return NextResponse.json({
    user,
    settings,
    hasDemoData: hasDemoData(),
  });
}

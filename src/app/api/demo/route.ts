import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { clearDemoData, hasDemoData, seedDemoData } from "@/lib/accounting";

export async function GET() {
  const auth = await requireAuth();
  if (auth.error) return auth.error;
  return NextResponse.json({ hasDemoData: await hasDemoData() });
}

export async function POST(req: Request) {
  const auth = await requireAuth("settings");
  if (auth.error) return auth.error;
  if (auth.user.role !== "admin") {
    return NextResponse.json({ error: "Only Admin can manage sample demo data." }, { status: 403 });
  }

  const body = await req.json();
  const actor = { id: auth.user.id, username: auth.user.username };

  if (body.action === "seed") {
    const res = await seedDemoData(actor);
    return NextResponse.json(res);
  }
  if (body.action === "clear") {
    const res = await clearDemoData(actor);
    return NextResponse.json(res);
  }

  return NextResponse.json({ error: "Invalid action. Use 'seed' or 'clear'." }, { status: 400 });
}

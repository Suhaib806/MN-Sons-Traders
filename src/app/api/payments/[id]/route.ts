import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { cancelPayment } from "@/lib/accounting";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("customer_payments");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const reason = String(body.reason || "Cancelled by user").trim();
    const res = await cancelPayment(Number(id), reason, { id: auth.user.id, username: auth.user.username });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to cancel payment" },
      { status: 400 }
    );
  }
}

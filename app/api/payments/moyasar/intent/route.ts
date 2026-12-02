import { NextResponse } from "next/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { createClient } from "@/lib/supabase/server";
import { MoyasarError, cardPaymentsOpenFor, createPaymentIntent, isPaymentId, requestDescription, toHalalas } from "@/lib/payments/moyasar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "cache-control": "no-store" };
const refuse = (status: number, message: string) => NextResponse.json({ ok: false, message }, { status, headers });

function siteUrl(request: Request) {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim();
  return (configured || new URL(request.url).origin).replace(/\/+$/, "");
}

// The owner pressed «ادفع». The server fixes the amount and the request the payment is for, and hands the form a
// single-use secret that can complete this one payment and nothing else.
export async function POST(request: Request) {
  try {
    const cafe = await requireOwnerCafeContext().catch(() => null);
    if (!cafe || cafe.role !== "owner") return refuse(403, "الدفع بالبطاقة متاح من حساب المالك");
    if (!cardPaymentsOpenFor(cafe.id)) return refuse(503, "الدفع بالبطاقة غير متاح حاليًا استخدم التحويل البنكي");
    const body = (await request.json().catch(() => ({}))) as { requestId?: unknown };
    const requestId = typeof body.requestId === "string" ? body.requestId.toLowerCase() : "";
    if (!isPaymentId(requestId)) return refuse(400, "طلب غير صالح");

    const supabase = await createClient();
    const { data: row, error } = await supabase.from("subscription_payment_requests")
      .select("id,amount_sar,status").eq("id", requestId).eq("cafe_id", cafe.id).maybeSingle();
    if (error) throw error;
    if (!row || row.status !== "awaiting_receipt") return refuse(409, "الطلب لم يعد بانتظار الدفع حدّث الصفحة");
    const amountHalalas = toHalalas(Number(row.amount_sar));
    if (!Number.isInteger(amountHalalas) || amountHalalas < 100) return refuse(400, "مبلغ الطلب لا يحتاج دفعًا بالبطاقة");

    const intent = await createPaymentIntent({
      amountHalalas,
      description: requestDescription(requestId),
      callbackUrl: `${siteUrl(request)}/api/payments/moyasar/return?request=${requestId}`,
    });
    return NextResponse.json({ ok: true, intentId: intent.id, clientSecret: intent.client_secret, amountHalalas }, { headers });
  } catch (error) {
    console.error("[moyasar:intent]", error instanceof MoyasarError ? `${error.status} ${error.type}` : error instanceof Error ? error.message : "error");
    return refuse(502, "تعذر تجهيز الدفع بالبطاقة حاول مجددًا");
  }
}

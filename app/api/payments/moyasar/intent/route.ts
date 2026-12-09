import { NextResponse } from "next/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { createClient } from "@/lib/supabase/server";
import { maySubscribeAndPay } from "@/lib/platform/maintenance-payers";
import { MoyasarError, cardPaymentsOpenFor, checkoutDescription, createPaymentIntent, isPaymentId, requestDescription, toHalalas } from "@/lib/payments/moyasar";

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
    if (!cafe || !maySubscribeAndPay(cafe.id, cafe.role)) return refuse(403, "الدفع بالبطاقة متاح من حساب المالك");
    if (!cardPaymentsOpenFor(cafe.id)) return refuse(503, "الدفع بالبطاقة غير متاح حاليًا تواصل معنا عبر واتساب");
    const body = (await request.json().catch(() => ({}))) as { requestId?: unknown; checkoutGroup?: unknown };
    const supabase = await createClient();

    // Several plans paid together: one payment for the sum of the group's requests, as the server stored them
    if (body.checkoutGroup !== undefined) {
      const group = typeof body.checkoutGroup === "string" ? body.checkoutGroup.toLowerCase() : "";
      if (!isPaymentId(group)) return refuse(400, "طلب غير صالح");
      const { data: rows, error: groupError } = await supabase.from("subscription_payment_requests")
        .select("id,amount_sar,status").eq("checkout_group", group).eq("cafe_id", cafe.id).order("created_at").order("id");
      if (groupError) throw groupError;
      if (!rows?.length || rows.some(item => item.status !== "awaiting_receipt")) return refuse(409, "الطلب لم يعد بانتظار الدفع حدّث الصفحة");
      const groupHalalas = rows.reduce((sum, item) => sum + toHalalas(Number(item.amount_sar)), 0);
      if (!Number.isInteger(groupHalalas) || groupHalalas < 100) return refuse(400, "مبلغ الطلب لا يحتاج دفعًا بالبطاقة");
      const groupIntent = await createPaymentIntent({
        amountHalalas: groupHalalas,
        description: checkoutDescription(group),
        callbackUrl: `${siteUrl(request)}/api/payments/moyasar/return?checkout=${group}`,
      });
      return NextResponse.json({ ok: true, intentId: groupIntent.id, clientSecret: groupIntent.client_secret, amountHalalas: groupHalalas }, { headers });
    }

    const requestId = typeof body.requestId === "string" ? body.requestId.toLowerCase() : "";
    if (!isPaymentId(requestId)) return refuse(400, "طلب غير صالح");

    const { data: row, error } = await supabase.from("subscription_payment_requests")
      .select("id,amount_sar,status,checkout_group").eq("id", requestId).eq("cafe_id", cafe.id).maybeSingle();
    if (error) throw error;
    if (!row || row.status !== "awaiting_receipt") return refuse(409, "الطلب لم يعد بانتظار الدفع حدّث الصفحة");
    // A plan of a group is paid with its group, never alone
    if (row.checkout_group) return refuse(409, "هذا الطلب جزء من طلب يضم أكثر من باقة حدّث الصفحة");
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

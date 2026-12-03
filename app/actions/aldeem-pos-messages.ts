"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { brandAllowsNewWork } from "@/lib/data/account-cancellation";
import { getBrandWhatsAppDashboard } from "@/lib/data/brand-whatsapp";
import { marketingConnectionCredentials, readMarketingConnection } from "@/lib/data/marketing";
import type { ProviderOutcome } from "@/lib/erp/settings-providers";
import { sendSavedSystemTemplate } from "@/lib/erp/settings-delivery";
import { smsProviderLabels } from "@/lib/erp/settings";
import { normalizeTemplatePhone } from "@/lib/erp/template-delivery-policy";
import { actionResult } from "@/lib/platform/action-result";
import { createAdminClient } from "@/lib/supabase/admin";
import { ALDEEM_MESSAGING_CAFE_ID } from "@/lib/whatsapp/brand-connection-types";
import { getGreenApiMarketingAccount, GreenApiProviderError, sendGreenApiMarketingMessage } from "@/lib/whatsapp/green-api-marketing";
// This older checkout has no notification-sender module. Keep the platform notification number out of private POS dispatch.
const NOTIFICATION_SENDER_PHONE = "966558891694";

const schema = z.object({
  channel: z.enum(["sms", "whatsapp"]), customerId: z.uuid(), requestId: z.uuid(), body: z.string().trim().min(1).max(1600),
}).strict();

async function owner() {
  const { cafe, client } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.id !== ALDEEM_MESSAGING_CAFE_ID || cafe.slug !== "khayal-aldeem" || cafe.role !== "owner")
    throw new Error("رسائل نقاط البيع متاحة لمالك الديم فقط");
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error("سجّل الدخول بحساب المالك");
  return { cafeId: cafe.id, actor: data.user.id, db: createAdminClient(), client };
}
type Owner = Awaited<ReturnType<typeof owner>>;

async function readSms({ db, cafeId }: Owner) {
  const { data, error } = await db.rpc("erp_system_delivery_connection", { p_cafe: cafeId, p_channel: "sms" });
  if (error) throw new Error("تعذر تحميل إعداد الرسائل النصية");
  if (!data?.enabled || data.channel !== "sms" || data.provider === "whatsapp") return null;
  return { id: String(data.id), name: smsProviderLabels[data.provider as keyof typeof smsProviderLabels] ?? String(data.provider), verification: String(data.verification) };
}

export async function readAldeemMessageSettings() {
  return actionResult(async () => {
    const context = await owner();
    const [sms, whatsapp] = await Promise.all([readSms(context), getBrandWhatsAppDashboard()]);
    return { sms, whatsapp };
  }, "تعذر تحميل إعدادات الرسائل");
}

async function prepareDelivery(context: Owner, channel: "sms" | "whatsapp", phone: string, body: string, id: string): Promise<() => Promise<ProviderOutcome>> {
  if (channel === "sms") {
    const provider = await readSms(context);
    if (provider?.verification !== "verified") throw new Error("فعّل اتصال الرسائل النصية الخاص بالديم وتحقق منه أولًا");
    return async () => await sendSavedSystemTemplate({ cafeId: context.cafeId, id, channel, recipient: phone, subject: "", html: "", text: body, cc: [], bcc: [] }) ?? { status: "blocked" };
  }

  const row = await readMarketingConnection(context);
  if (row?.status !== "connected" || !row.transactional_requested_at || !row.verified_phone || row.verified_phone === NOTIFICATION_SENDER_PHONE || row.requested_phone !== row.verified_phone)
    throw new Error("اربط رقم واتساب الديم وتحقق منه قبل الإرسال");
  const credentials = marketingConnectionCredentials(row);
  if ((await getGreenApiMarketingAccount(credentials)).phone !== row.verified_phone)
    throw new Error("لم يتطابق رقم واتساب المتصل مع رقم الديم المسجّل");
  return async () => {
    if (!await brandAllowsNewWork(context.cafeId)) return { status: "blocked" };
    const current = await readMarketingConnection(context);
    if (current?.generation !== row.generation || current.status !== "connected" || !current.transactional_requested_at || current.verified_phone !== row.verified_phone || current.instance_id !== row.instance_id)
      return { status: "blocked" };
    try {
      const result = await sendGreenApiMarketingMessage(credentials, { phone: phone.slice(1), message: body });
      return { status: "sent", providerId: result.providerMessageId };
    } catch (error) {
      return { status: error instanceof GreenApiProviderError && !error.uncertain ? "failed" : "unknown" };
    }
  };
}

export async function sendAldeemPosMessage(input: unknown) {
  return actionResult(async () => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new Error("اختر العميل والقناة واكتب رسالة لا تتجاوز ١٦٠٠ حرف");
    const { channel, customerId, requestId, body } = parsed.data;
    const context = await owner();
    const { db, client, cafeId, actor } = context;
    const fingerprint = createHash("sha256").update(JSON.stringify([channel, customerId, body])).digest("hex");
    const readAttempt = async () => {
      const { data, error } = await db.from("aldeem_pos_message_attempts").select("actor_id,fingerprint,state")
        .eq("cafe_id", cafeId).eq("request_id", requestId).maybeSingle();
      if (error) throw new Error("تعذر قراءة سجل الإرسال");
      if (data && (data.actor_id !== actor || data.fingerprint !== fingerprint)) throw new Error("تغيرت بيانات طلب الإرسال");
      return data?.state as ProviderOutcome["status"] | "submitting" | undefined;
    };
    const previous = await readAttempt();
    if (previous) return { state: previous };
    const { data: parties, error } = await client.rpc("aldeem_customer_lookup", { p_cafe_id: cafeId, p_query: "", p_ids: [customerId] });
    const party = parties?.[0];
    const phone = party?.phone && normalizeTemplatePhone(party.phone);
    if (error || !phone || party.id !== customerId || !party.active || party.kind !== "customer") throw new Error("اختر عميلًا نشطًا له رقم جوال صحيح");
    const deliver = await prepareDelivery(context, channel, phone, body, requestId);
    const claim = await db.from("aldeem_pos_message_attempts").insert({ cafe_id: cafeId, actor_id: actor, request_id: requestId, customer_id: customerId, channel, fingerprint });
    if (claim.error?.code === "23505") return { state: await readAttempt() ?? "submitting" };
    if (claim.error) throw new Error("تعذر تسجيل طلب الإرسال");
    let result: ProviderOutcome;
    try { result = await deliver(); } catch { result = { status: "unknown" }; }
    const saved = await db.from("aldeem_pos_message_attempts").update({ state: result.status }).eq("cafe_id", cafeId).eq("request_id", requestId).eq("state", "submitting");
    return { state: saved.error ? "unknown" as const : result.status };
  }, "تعذر تأكيد إرسال الرسالة");
}

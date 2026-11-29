"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { createAdminClient } from "@/lib/supabase/admin";
import { approveDraft, rejectDraft } from "@/lib/whatsapp/agent/drafts";
import { randomBytes } from "node:crypto";
import { hashTeamToken } from "@/lib/data/team-follow-up";

const editsSchema = z.object({
  brandName: z.string().trim().min(2).max(120),
  brandNameEn: z.string().trim().max(120),
  category: z.string().trim().max(40),
});

export async function approveAgentDraftAction(id: string, edits: z.input<typeof editsSchema>) {
  const admin = await requirePlatformAdmin();
  const draftId = z.string().uuid().parse(id);
  const parsed = editsSchema.safeParse(edits);
  if (!parsed.success) return { ok: false as const, message: "راجع اسم البراند والتصنيف" };
  const result = await approveDraft(draftId, admin.id, "admin", parsed.data);
  revalidatePath("/admin/brand-monitoring");
  if (result === "approved") return { ok: true as const, message: "تمت الموافقة، الحساب بينشأ خلال دقيقة ويوصل العميل بيانات الدخول وتصميم الباركود" };
  return { ok: false as const, message: result === "no_category" ? "اختر التصنيف أول" : "الطلب ما عاد مفتوح" };
}

export async function rejectAgentDraftAction(id: string) {
  const admin = await requirePlatformAdmin();
  const done = await rejectDraft(z.string().uuid().parse(id), admin.id);
  revalidatePath("/admin/brand-monitoring");
  return done ? { ok: true as const, message: "رفضت الطلب" } : { ok: false as const, message: "الطلب ما عاد مفتوح" };
}

export async function setAgentOutreachAction(enabled: boolean) {
  await requirePlatformAdmin();
  const { error } = await createAdminClient().from("whatsapp_agent_settings").update({ outreach_enabled: enabled === true, updated_at: new Date().toISOString() }).eq("id", true);
  revalidatePath("/admin/brand-monitoring");
  return error ? { ok: false as const, message: "تعذر حفظ الإعداد" } : { ok: true as const, message: enabled ? "شغلت المتابعة التلقائية لكل العلامات" : "أوقفت المتابعة التلقائية لكل العلامات، والعلامات اللي شغلتها بعينها تبقى شغالة" };
}

/** One brand: on for it alone while the switch for all is off, or kept out while the switch for all is on. */
export async function setBrandOutreachAction(cafeId: string, enabled: boolean) {
  await requirePlatformAdmin();
  const id = z.string().uuid().safeParse(cafeId);
  if (!id.success) return { ok: false as const, message: "تعذر حفظ الإعداد", follow: null };
  const db = createAdminClient();
  const [settings, current] = await Promise.all([
    db.from("whatsapp_agent_settings").select("outreach_enabled").eq("id", true).maybeSingle(),
    db.from("whatsapp_agent_outreach").select("opted_out").eq("cafe_id", id.data).maybeSingle(),
  ]);
  if (settings.error || current.error) return { ok: false as const, message: "تعذر حفظ الإعداد", follow: null };
  if (current.data?.opted_out) return { ok: false as const, message: "صاحب العلامة طلب ما نراسله", follow: null };
  const forAll = settings.data?.outreach_enabled === true;
  // What the switch for all already gives is not repeated on the brand.
  const follow = enabled === true ? (forAll ? null : true) : (forAll ? false : null);
  const { error } = await db.from("whatsapp_agent_outreach").upsert({ cafe_id: id.data, follow, updated_at: new Date().toISOString() }, { onConflict: "cafe_id" });
  revalidatePath("/admin/brand-monitoring");
  if (error) return { ok: false as const, message: "تعذر حفظ الإعداد", follow: null };
  return { ok: true as const, follow, message: enabled ? "شغلت المتابعة التلقائية لهذي العلامة" : "أوقفت المتابعة التلقائية لهذي العلامة" };
}

const SAVE_FAILED = "تعذر حفظ الإعداد";

/** The balance cannot be read from Anthropic with an ordinary key: the administrator enters what was loaded and when. */
export async function saveAgentCreditAction(input: { amountUsd: number | null; fromDate: string | null }) {
  await requirePlatformAdmin();
  const parsed = z.object({
    amountUsd: z.number().min(0).max(1_000_000).nullable(),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  }).safeParse(input);
  if (!parsed.success || (parsed.data.amountUsd !== null) !== (parsed.data.fromDate !== null)) return { ok: false as const, message: "اكتب المبلغ وتاريخ الشحن معاً" };
  // The day starts at midnight in Riyadh
  const from = parsed.data.fromDate ? new Date(`${parsed.data.fromDate}T00:00:00+03:00`) : null;
  if (from && (Number.isNaN(from.getTime()) || from.getTime() > Date.now() + 24 * 3_600_000)) return { ok: false as const, message: "تاريخ الشحن غير صحيح" };
  const { error } = await createAdminClient().from("whatsapp_agent_settings")
    .update({ credit_usd: parsed.data.amountUsd, credit_from: from?.toISOString() ?? null, updated_at: new Date().toISOString() }).eq("id", true);
  revalidatePath("/admin/brand-monitoring");
  return error ? { ok: false as const, message: SAVE_FAILED } : { ok: true as const, message: parsed.data.amountUsd === null ? "حذفت الرصيد المسجل" : "حفظت الرصيد" };
}

/** A new link replaces the one before it at once. Only its hash is kept, so the link is shown this one time. */
export async function createTeamLinkAction() {
  await requirePlatformAdmin();
  const token = randomBytes(32).toString("base64url");
  const { error } = await createAdminClient().from("whatsapp_agent_settings")
    .update({ team_link_hash: hashTeamToken(token), team_link_created_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", true);
  revalidatePath("/admin/brand-monitoring");
  if (error) return { ok: false as const, message: SAVE_FAILED, url: "" };
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "https://barndaksa.com").replace(/\/$/, "");
  return { ok: true as const, message: "رابط جديد جاهز انسخه الآن لأنه ما يظهر مرة ثانية", url: `${origin}/team/follow-up/${token}` };
}

export async function closeTeamLinkAction() {
  await requirePlatformAdmin();
  const { error } = await createAdminClient().from("whatsapp_agent_settings").update({ team_link_hash: null, team_link_created_at: null, updated_at: new Date().toISOString() }).eq("id", true);
  revalidatePath("/admin/brand-monitoring");
  return error ? { ok: false as const, message: SAVE_FAILED } : { ok: true as const, message: "أغلقت الرابط وما عاد يفتح لأحد" };
}

export async function saveTeamMembersAction(names: string[]) {
  await requirePlatformAdmin();
  const parsed = z.array(z.string().trim().min(2).max(60)).max(40).safeParse(names);
  if (!parsed.success) return { ok: false as const, message: "اكتب أسماء من حرفين إلى ستين حرفاً" };
  const members = [...new Set(parsed.data.map(name => name.replace(/\s+/g, " ")))];
  const { error } = await createAdminClient().from("whatsapp_agent_settings").update({ team_members: members, updated_at: new Date().toISOString() }).eq("id", true);
  revalidatePath("/admin/brand-monitoring");
  return error ? { ok: false as const, message: SAVE_FAILED } : { ok: true as const, message: "حفظت أسماء الفريق" };
}

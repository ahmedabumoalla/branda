import "server-only";
import { FAROUJ_CAFE_ID, faroujCustomerPhone } from "@/lib/loyalty/customer-phone";
import { canonicalBrandMobile } from "@/lib/auth/brand-phone";
import { brandAllowsNewWork } from '@/lib/data/account-cancellation';
import { createAdminClient } from "@/lib/supabase/admin";
import { createLoyaltySessionToken, loyaltyIdentityHash } from "@/lib/auth/loyalty-session-token";
import { FAWASEL_CAFE_ID } from "@/lib/whatsapp/brand-connection-types";
import { fawaselRewardNotice, dispatchScheduledCardLink, serviceRatingQuestion } from "@/lib/whatsapp/scheduled-card-link";
import { getGoogleWalletSaveState } from "@/lib/wallet/google";

type CardLinkJob = { id: string; claimToken: string; cafeId: string; profileId: string; cardId: string; brandSlug: string; brandName: string; phone: string; cardCreated: boolean; googleIssued: boolean; fawaselReward?: boolean; rewardEarned?: boolean; rewardName?: string | null };

export function stampCardLinkMessage(job: Pick<CardLinkJob, "cafeId" | "profileId" | "brandSlug" | "brandName" | "phone" | "cardCreated">, options: { rating?: boolean; cardId?: string } = {}) {
  const validPhone = job.cafeId === FAROUJ_CAFE_ID ? faroujCustomerPhone(job.phone)?.phone === job.phone : canonicalBrandMobile.test(job.phone);
  if (!/^[a-z0-9-]{1,80}$/.test(job.brandSlug) || !validPhone) throw new Error("invalid_card_link_job");
  const token = createLoyaltySessionToken({ slug: job.brandSlug, cafeId: job.cafeId, profileId: job.profileId, phoneHash: loyaltyIdentityHash(job.phone) });
  const link = `https://barndaksa.com/loyalty/${job.brandSlug}/access?token=${encodeURIComponent(token)}${options.cardId ? "&card=" + encodeURIComponent(options.cardId) : ""}`;
  const name = job.brandName.replace(/[\r\n\u0000-\u001f]/g, " ").trim().slice(0, 180);
  if (options.rating) return [ `يا هلا فيك في ${name}`, job.cardCreated ? "بطاقة الولاء جاهزة باسمك" : "تم تحديث رصيدك في بطاقة الولاء", "افتح الرابط لعرض بطاقتك وتحميلها إلى المحفظة", link, serviceRatingQuestion ].join("\n\n");
  return [ `يا هلا فيك في ${name}`, job.cardCreated ? "بطاقة الولاء جاهزة وسجّلنا فيها أول ختم لك" : "تم تسجيل ختمك في بطاقة الولاء", "افتح الرابط لعرض بطاقتك وتحميلها إلى المحفظة", link, "في زيارتك القادمة اعرض بطاقتك للكاشير لتسجيل ختمك" ].join("\n\n");
}
export function rewardNoticeMessage(job: CardLinkJob) {
  if (!/^[a-z0-9-]{1,80}$/.test(job.brandSlug) || !canonicalBrandMobile.test(job.phone)) throw new Error("invalid_card_link_job");
  const token = createLoyaltySessionToken({ slug: job.brandSlug, cafeId: job.cafeId, profileId: job.profileId, phoneHash: loyaltyIdentityHash(job.phone) });
  const link = `https://barndaksa.com/loyalty/${job.brandSlug}/access?token=${encodeURIComponent(token)}&card=${encodeURIComponent(job.cardId)}`;
  const clean = (value: unknown, max: number) => String(value ?? "").replace(/[\r\n\u0000-\u001f]/g, " ").trim().slice(0, max);
  const name = clean(job.brandName, 180), reward = clean(job.rewardName, 120);
  return [ `مبروك، استحقيت مكافأة من ${name}`, reward ? `مكافأتك: ${reward}` : "مكافأتك جاهزة في بطاقة الولاء", "حمّل بطاقتك من الرابط واعرضها للكاشير عند الاستلام", link, serviceRatingQuestion ].join("\n\n");
}
export async function dispatchStampCardLinks(limit = 2) {
  const result = { processed: 0, queued: 0, rejected: 0, unknown: 0, skipped: 0, deferred: 0, limited: 0 };
  if (process.env.BRANDA_PLATFORM_CARD_LINKS !== "on") return result;
  const admin = createAdminClient();
  for (let index = 0; index < Math.min(5, Math.max(1, limit)); index++) {
    const { data, error } = await admin.rpc("claim_stamp_card_link_v5");
    if (error) throw new Error("stamp_card_link_claim_unavailable");
    if (!data) break;
    const job = data as CardLinkJob;
    const finish = async (status: "queued" | "rejected" | "unknown" | "skipped" | "deferred", providerMessageId?: string) => {
      const { data: saved, error: saveError } = await admin.rpc("finish_stamp_card_link_v2", { p_id: job.id, p_token: job.claimToken, p_status: status, p_provider_message_id: providerMessageId ?? null });
      if (saveError || !saved) throw new Error("stamp_card_link_result_unavailable");
      result.processed++;
      result[status]++;
    };
    if (!await brandAllowsNewWork(job.cafeId)) { await finish("skipped"); continue; }
    const fawasel = job.cafeId === FAWASEL_CAFE_ID;
    if (fawasel && (!job.fawaselReward || process.env.BRANDA_REWARD_NOTICES !== "on")) { await finish("skipped"); continue; }
    if (job.googleIssued) {
      let saved: boolean;
      try { saved = await getGoogleWalletSaveState({ cafeId: job.cafeId, cardId: job.cardId }); }
      catch { await finish("deferred"); continue; }
      if (saved) { await finish("skipped"); continue; }
    }
    const source = fawasel ? (job.googleIssued ? "fawasel_reward_google_checked" : "fawasel_reward") : "stamp";
    const message = fawasel ? fawaselRewardNotice : job.rewardEarned && process.env.BRANDA_REWARD_NOTICES === "on"
      ? rewardNoticeMessage(job) : stampCardLinkMessage(job, { rating: true, cardId: job.cardId });
    const outcome = await dispatchScheduledCardLink(admin, source, job.id, job.claimToken, { phone: job.phone, message }, job.cafeId);
    // The brand's daily limit: the permit closed the job as limited and spent no send slot, so the next job is tried
    if (outcome.limited) { result.processed++; result.limited++; continue; }
    await finish(outcome.status, outcome.providerMessageId);
    if (outcome.status !== "skipped") break;
  }
  return result;
}

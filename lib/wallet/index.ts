import "server-only";
import { brandAllowsNewWork } from '@/lib/data/account-cancellation';
import { createAdminClient } from "@/lib/supabase/admin";
import { getWalletReadiness } from "./config";
import { issueApplePass as generateApplePass, pushAppleDevice } from "./apple";
import { issueGoogleSaveUrl as generateGoogleSaveUrl, updateGooglePass, notifyGoogleBrand, notifyGoogleCard } from "./google";
import type { WalletMember, WalletDeliveryResult } from "./types";
import { withPrivateNotice } from "./private-pass";
import { walletInLanguage } from "./language";
import { isReadingLanguage, type ReadingLanguage } from "@/lib/i18n/reading-languages";
import { appleUpdateTag } from "./update-tags";
import { getCafeFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";

export { getWalletReadiness } from "./config";
export { walletBrandLogo } from "./apple";
export type { WalletMember, WalletDeliveryResult } from "./types";

async function trackIssuedPass(member: WalletMember, provider: "apple" | "google") {
  const pass = {
    card_id: member.card.id, cafe_id: member.card.cafeId, provider,
    ...(member.language ? { display_language: member.norwegian ? member.reading ?? "nb" : member.language, updated_at: new Date().toISOString() } : {}),
  };
  const { error } = await createAdminClient().from("wallet_passes")
    .upsert(pass, { onConflict: "card_id,provider", ignoreDuplicates: !member.language });
  if (error) throw new Error("wallet_tracking_unavailable");
  const { error: downloadError } = await createAdminClient().rpc("record_wallet_download", { p_card_id: member.card.id, p_provider: provider });
  if (downloadError) throw new Error("wallet_tracking_unavailable");
}

export async function issueApplePass(member: WalletMember) {
  if (!await brandAllowsNewWork(member.card.cafeId)) throw new Error('BRAND_ARCHIVED');
  const pass = await generateApplePass(await withPrivateNotice(member));
  await trackIssuedPass(member, "apple");
  return pass;
}

export async function issueGoogleSaveUrl(member: WalletMember) {
  if (!await brandAllowsNewWork(member.card.cafeId)) throw new Error('BRAND_ARCHIVED');
  const url = await generateGoogleSaveUrl(member);
  await trackIssuedPass(member, "google");
  return url;
}

function skipped(): WalletDeliveryResult {
  return { apple: { status: "skipped", count: 0 }, google: { status: "skipped", count: 0 } };
}

function providerFailed(error: unknown): WalletDeliveryResult["google"] {
  return { status: "failed", count: 0, ...(error instanceof Error && /_429$/.test(error.message) ? { retryAfterSeconds: 86400 } : {}) };
}

async function recordPromotionRecipients(jobId: string, cafeId: string, provider: "apple" | "google", cardIds: string[]) {
  const ids = [...new Set(cardIds)];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const { error } = await createAdminClient().rpc("record_wallet_promotion_recipients", {
      p_job: jobId, p_cafe: cafeId, p_provider: provider, p_cards: ids.slice(offset, offset + 500),
    });
    if (error) throw new Error("wallet_promotion_tracking_unavailable");
  }
}

async function pushRegistrations(cafeId: string, cardId?: string, promotionJobId?: string) {
  const db = createAdminClient();
  const registered = new Set<string>();
  const cardsByToken = new Map<string, Set<string>>();
  for (let offset = 0; ; offset += 500) {
    let query = db.from("wallet_apple_registrations").select("push_token,card_id").eq("cafe_id", cafeId)
      .order("device_library_id").order("card_id").range(offset, offset + 499);
    if (cardId) query = query.eq("card_id", cardId);
    const { data, error } = await query;
    if (error) throw new Error("wallet_registration_unavailable");
    for (const row of data ?? []) {
      const token = String(row.push_token);
      registered.add(token);
      if (row.card_id) {
        const cards = cardsByToken.get(token) ?? new Set<string>();
        cards.add(String(row.card_id));
        cardsByToken.set(token, cards);
      }
    }
    if (!data || data.length < 500) break;
  }
  const tokens = [...registered];
  let count = 0;
  let failed = false;
  // Bound connection concurrency without discarding registered devices.
  for (let offset = 0; offset < tokens.length; offset += 8) {
    const batch = await Promise.allSettled(tokens.slice(offset, offset + 8).map(async (token) => {
      try {
        await pushAppleDevice(token);
        if (promotionJobId) await recordPromotionRecipients(promotionJobId, cafeId, "apple", [...(cardsByToken.get(token) ?? [])]);
        return true;
      } catch (error) {
        if (error instanceof Error && error.message === "apple_push_410") {
          const { error: deleteError } = await db.from("wallet_apple_registrations").delete().eq("cafe_id", cafeId).eq("push_token", token);
          if (deleteError) throw new Error("wallet_registration_unavailable");
          return false;
        }
        throw error;
      }
    }));
    for (const item of batch) { if (item.status === "fulfilled") { if (item.value) count++; } else failed = true; }
  }
  return { status: failed ? "failed" as const : count ? "accepted" as const : "skipped" as const, count, registeredCount: tokens.length };
}

async function syncMember(member: WalletMember, previous?: WalletDeliveryResult, silent = false): Promise<WalletDeliveryResult> {
  if (!await brandAllowsNewWork(member.card.cafeId)) return skipped();
  const result = skipped();
  const readiness = getWalletReadiness();
  const { data: passes, error } = await createAdminClient().from("wallet_passes").select("provider,display_language,updated_at,apple_last_served_update").eq("card_id", member.card.id).eq("cafe_id", member.card.cafeId);
  if (error) throw new Error("wallet_tracking_unavailable");
  const hasGoogle = passes?.some(pass => pass.provider === "google") && member.program.googleWalletEnabled;
  const hasApple = passes?.some(pass => pass.provider === "apple") && member.program.appleWalletEnabled;
  if (hasGoogle && !readiness.google) result.google.pending = true;
  if (hasApple && !readiness.apple) result.apple.pending = true;
  // New scans can coalesce into an existing pending sync job. Provider success
  // from an older attempt is not evidence that Google has the current balance.
  if (readiness.google && hasGoogle) {
    try { await updateGooglePass(await walletInLanguage(member, passes?.find(pass => pass.provider === "google")?.display_language, true), !silent && previous?.google?.status !== "accepted"); result.google = { status: "accepted", count: 1 }; } catch (error) { result.google = providerFailed(error); }
  }
  const applePass = passes?.find(pass => pass.provider === "apple");
  if (readiness.apple && hasApple) {
    try {
      const pushed = await pushRegistrations(member.card.cafeId, member.card.id);
      result.apple = { status: pushed.status, count: pushed.count };
      if (pushed.status === "accepted") {
        let confirmedRequest = false;
        // Never let a previous device's request suppress the first actual push.
        // Registration changes invalidate the served watermark in the database;
        // reread after pushing to also catch replacements during this attempt.
        if (previous?.apple?.awaitingDevice && pushed.registeredCount === 1) {
          const { data: current, error: currentError } = await createAdminClient().from("wallet_passes").select("updated_at,apple_last_served_update")
            .eq("card_id", member.card.id).eq("cafe_id", member.card.cafeId).eq("provider", "apple").maybeSingle();
          if (currentError) throw new Error("wallet_tracking_unavailable");
          confirmedRequest = Boolean(current?.apple_last_served_update && applePass?.updated_at === current.updated_at
            && BigInt(appleUpdateTag(current.apple_last_served_update)) >= BigInt(appleUpdateTag(current.updated_at)));
        }
        if (!confirmedRequest) result.apple = { ...result.apple, pending: true, awaitingDevice: true };
      }
    } catch { result.apple.status = "failed"; }
  }
  return result;
}

async function finishJob(id: string, result: WalletDeliveryResult, attempts = 1) {
  const statuses = [result.apple.status, result.google.status];
  const incomplete = statuses.includes("failed") || result.apple.pending || result.google.pending;
  const exhausted = attempts >= 5 && (statuses.includes("failed") || result.apple.awaitingDevice);
  const status = incomplete ? exhausted ? "failed" : "pending" : "sent";
  const delay = Math.max(result.apple.retryAfterSeconds ?? 0, result.google.retryAfterSeconds ?? 0, Math.min(60 * 2 ** Math.min(attempts, 6), 3600));
  const db = createAdminClient();
  const update = { status, delivery_state: result, attempts, claimed_at: null, last_error: statuses.includes("failed") ? "provider_request_failed" : exhausted ? "apple_update_not_confirmed" : null, updated_at: new Date().toISOString(), available_at: new Date(Date.now() + delay * 1000).toISOString() };
  const { error } = await db.from("wallet_notification_jobs").update(update).eq("id", id);
  if (error?.code === "23505" && status === "pending") {
    // A new scan can queue the same card while this worker holds the older job.
    const { data: oldJob, error: oldError } = await db.from("wallet_notification_jobs").select("kind,card_id,cafe_id").eq("id", id).maybeSingle();
    if (oldError || oldJob?.kind !== "sync") throw new Error("wallet_job_unavailable");
    const { data: replacement, error: replacementError } = await db.from("wallet_notification_jobs").select("id").eq("kind", "sync").eq("card_id", oldJob.card_id).eq("cafe_id", oldJob.cafe_id).eq("status", "pending").neq("id", id).limit(1).maybeSingle();
    if (replacementError || !replacement) throw new Error("wallet_job_unavailable");
    const { error: supersededError } = await db.from("wallet_notification_jobs").update({ ...update, status: "sent", last_error: "superseded_by_newer_sync" }).eq("id", id);
    if (supersededError) throw new Error("wallet_job_unavailable");
    return;
  }
  if (error) throw new Error("wallet_job_unavailable");
}

export async function syncWalletCardByCode(code: string) {
  const { loadWalletMemberByCode } = await import("@/lib/data/loyalty-experience");
  const member = await loadWalletMemberByCode(code);
  if (!member) return skipped();
  const result = await syncMember(member);
  // The atomic database update already enqueued the durable sync; settle only jobs older than this completed snapshot.
  const statuses = [result.apple.status, result.google.status];
  if (!statuses.includes("failed") && !result.apple.pending && !result.google.pending && statuses.includes("accepted")) {
    const { error } = await createAdminClient().from("wallet_notification_jobs").update({ status: "sent", delivery_state: result, updated_at: new Date().toISOString() }).eq("kind", "sync").eq("card_id", member.card.id).eq("cafe_id", member.card.cafeId).eq("status", "pending").lte("created_at", member.card.updatedAt);
    if (error) throw new Error("wallet_job_unavailable");
  }
  return result;
}

type PrivateNoticeJob = {
  id: string; cafe_id: string; card_id: string; private_customer_id: string;
  title: string; body: string; attempts: number; delivery_state?: unknown;
};

async function deliverPrivateNotice(job: PrivateNoticeJob) {
  if (!job.card_id || !job.private_customer_id) throw new Error("wallet_private_target_missing");
  const result = skipped();
  const db = createAdminClient();
  const { data: target, error } = await db.from("loyalty_cards")
    .select("card_code,customer_profiles!loyalty_cards_customer_same_cafe!inner(status,blocked_at)")
    .eq("id", job.card_id).eq("cafe_id", job.cafe_id).eq("customer_profile_id", job.private_customer_id)
    .eq("status", "active").eq("customer_profiles.status", "active").is("customer_profiles.blocked_at", null).maybeSingle();
  if (error) throw new Error("wallet_private_target_unavailable");
  if (!target || !await brandAllowsNewWork(job.cafe_id)) return result;
  const { loadWalletMemberByCode } = await import("@/lib/data/loyalty-experience");
  const member = await loadWalletMemberByCode(target.card_code);
  if (!member || member.card.id !== job.card_id || member.card.cafeId !== job.cafe_id) return result;
  const { data: passes, error: passError } = await db.from("wallet_passes").select("provider")
    .eq("card_id", job.card_id).eq("cafe_id", job.cafe_id);
  if (passError) throw new Error("wallet_tracking_unavailable");
  const previous = job.delivery_state as Partial<WalletDeliveryResult> | undefined;
  if (previous?.google?.status === "accepted") result.google = previous.google;
  else if (member.program.googleWalletEnabled && passes?.some(pass => pass.provider === "google")) {
    try {
      await notifyGoogleCard(member, job.title, job.body, job.id);
      result.google = { status: "accepted", count: 1 };
    } catch (error) { result.google = providerFailed(error); }
  }
  if (previous?.apple?.status === "accepted") result.apple = previous.apple;
  else if (member.program.appleWalletEnabled && passes?.some(pass => pass.provider === "apple")) {
    try {
      const pushed = await pushRegistrations(job.cafe_id, job.card_id);
      result.apple = { status: pushed.status, count: pushed.count };
    } catch (error) { result.apple = providerFailed(error); }
  }
  return result;
}

export async function dispatchPrivateNotice(cafeId: string, cardId: string, jobId: string) {
  const { data: job, error } = await createAdminClient().from("wallet_notification_jobs")
    .update({ status: "processing", attempts: 1, claimed_at: new Date().toISOString() })
    .eq("id", jobId).eq("cafe_id", cafeId).eq("card_id", cardId).eq("kind", "private_message")
    .eq("status", "pending").eq("attempts", 0).select().maybeSingle();
  if (error) throw new Error("wallet_job_unavailable");
  if (job) await finishJob(job.id, await deliverPrivateNotice(job), job.attempts);
}

async function deliverBrandMessage(cafeId: string, title: string, body: string, messageId: string, previous?: WalletDeliveryResult) {
  const result = skipped();
  if (!await brandAllowsNewWork(cafeId)) return result;
  if (!featureCodesAllow(await getCafeFeatureCodes(cafeId), "loyalty")) return result;
  const readiness = getWalletReadiness();
  const passes: { provider: string; card_id: string; display_language: string }[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await createAdminClient().from("wallet_passes").select("provider,card_id,display_language").eq("cafe_id", cafeId)
      .order("card_id").order("provider").range(offset, offset + 499);
    if (error) throw new Error("wallet_tracking_unavailable");
    passes.push(...(data ?? []));
    if (!data || data.length < 500) break;
  }
  const { data: program, error: programError } = await createAdminClient().from("cafe_loyalty_programs").select("enabled,apple_wallet_enabled,google_wallet_enabled").eq("cafe_id", cafeId).maybeSingle();
  if (programError) throw new Error("wallet_program_unavailable");
  if (!program?.enabled) return result;
  const googleCount = program.google_wallet_enabled ? passes?.filter(pass => pass.provider === "google").length ?? 0 : 0;
  const appleCount = program.apple_wallet_enabled ? passes?.filter(pass => pass.provider === "apple").length ?? 0 : 0;
  if (googleCount && !readiness.google) result.google.pending = true;
  if (appleCount && !readiness.apple) result.apple.pending = true;
  if (previous?.google?.status === "accepted") result.google = previous.google;
  else if (readiness.google && googleCount) {
    try {
      const classes = new Map<string, { branchId?: string; language: boolean | ReadingLanguage }>();
      const languages = new Map(passes.filter(pass => pass.provider === "google").map(pass => [pass.card_id, pass.display_language]));
      const ids = passes.filter(pass => pass.provider === "google").map(pass => pass.card_id);
      for (let offset = 0; offset < ids.length; offset += 100) {
        const { data: cards, error } = await createAdminClient().from("loyalty_cards").select("id,loyalty_branch_id").eq("cafe_id", cafeId).in("id", ids.slice(offset, offset + 100));
        if (error || cards?.length !== ids.slice(offset, offset + 100).length) throw new Error("wallet_branch_tracking_unavailable");
        for (const card of cards ?? []) {
          const saved = languages.get(card.id);
          const language = isReadingLanguage(saved) ? saved : saved === "en";
          classes.set(`${card.loyalty_branch_id ?? ""}:${language}`, { branchId: card.loyalty_branch_id || undefined, language });
        }
      }
      for (const { branchId, language } of classes.values()) await notifyGoogleBrand(cafeId, title, body, messageId, branchId, language);
      await recordPromotionRecipients(messageId, cafeId, "google", passes.filter(pass => pass.provider === "google").map(pass => pass.card_id));
      result.google = { status: "accepted", count: classes.size };
    } catch (error) { result.google = providerFailed(error); }
  }
  if (previous?.apple?.status === "accepted") result.apple = previous.apple;
  else if (readiness.apple && appleCount) {
    try { const pushed = await pushRegistrations(cafeId, undefined, messageId); result.apple = { status: pushed.status, count: pushed.count }; } catch { result.apple.status = "failed"; }
  }
  return result;
}

// Only an authenticated internal scheduler or owner-authorized server action may call this server-only worker.
export async function retryWalletNotificationJobs(limit = 10, cardIds?: string[]) {
  if (!Number.isFinite(limit)) throw new Error("wallet_invalid_queue_limit");
  const batchSize = Math.min(cardIds ? 5 : 25, Math.max(1, Math.floor(limit)));
  if (cardIds && (cardIds.length > 100 || cardIds.some(id => !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)))) throw new Error("wallet_invalid_card_scope");
  const scopedIds = cardIds ? [...new Set(cardIds.map(id => id.toLowerCase()))] : undefined;
  if (scopedIds?.length === 0) return { processed: 0 };
  const db = createAdminClient();
  const { data: jobs, error } = scopedIds
    ? await db.rpc("claim_wallet_notification_jobs_for_cards", { p_card_ids: scopedIds, p_limit: batchSize })
    : await db.rpc("claim_wallet_notification_jobs", { p_limit: batchSize });
  if (error) throw new Error("wallet_queue_unavailable");
  if (scopedIds && (jobs ?? []).some((job: { kind: string; card_id: string | null }) => job.kind !== "sync" || !job.card_id || !scopedIds.includes(job.card_id))) throw new Error("wallet_queue_scope_mismatch");
  const { loadWalletMemberByCode } = await import("@/lib/data/loyalty-experience");
  let processed = 0;
  async function processJob(job: NonNullable<typeof jobs>[number]) {
    if (!await brandAllowsNewWork(job.cafe_id)) {
      const stopped = await db.from('wallet_notification_jobs').update({status:'failed',claimed_at:null,last_error:'brand_archived_before_dispatch',updated_at:new Date().toISOString()}).eq('id',job.id).eq('cafe_id',job.cafe_id).eq('status','processing');
      if(stopped.error)throw new Error('wallet_archive_outcome_unavailable');
      processed++;return;
    }
    let result = skipped();
    const state = job.delivery_state && typeof job.delivery_state === "object" ? job.delivery_state as WalletDeliveryResult : undefined;
    try {
      if (job.kind === "message") result = await deliverBrandMessage(job.cafe_id, job.title ?? "", job.body ?? "", job.id, state);
      else if (job.kind === "private_message") result = await deliverPrivateNotice(job);
      else if (job.kind === "sync" && job.card_id) {
        const { data: card, error: cardError } = await db.from("loyalty_cards").select("card_code").eq("id", job.card_id).eq("cafe_id", job.cafe_id).maybeSingle();
        if (cardError) throw new Error("wallet_card_unavailable");
        const member = card ? await loadWalletMemberByCode(card.card_code) : null;
        if (member && (member.card.id !== job.card_id || member.card.cafeId !== job.cafe_id)) throw new Error("wallet_card_scope_mismatch");
        // A stamp/reward change coalesced after a nearby refresh keeps its usual notification.
        if (member) result = await syncMember(member, state, job.nearby_refresh === true && BigInt(appleUpdateTag(member.card.updatedAt)) <= BigInt(appleUpdateTag(job.created_at)));
      }
    } catch { result = { apple: { status: "failed", count: 0 }, google: { status: "failed", count: 0 } }; }
    await finishJob(job.id, result, Number(job.attempts));
    processed++;
  }
  // Bound provider concurrency so one slow pass cannot hold every claimed job.
  // Settle each group before propagating persistence failures; claims retain
  // their existing lease/retry semantics and provider results are not erased.
  for (let offset = 0; offset < (jobs?.length ?? 0); offset += 4) {
    const outcomes = await Promise.allSettled((jobs ?? []).slice(offset, offset + 4).map(processJob));
    const failed = outcomes.find(outcome => outcome.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  return { processed };
}

// Caller enforces owner tenant; the RPC atomically persists, deduplicates and rate-limits the announcement.
export async function notifyBrandWalletMembers(cafeId: string, _cafeSlug: string, title: string, body: string) {
  if (!title.trim() || title.length > 80 || !body.trim() || body.length > 240) throw new Error("wallet_invalid_message");
  const { data, error } = await createAdminClient().rpc("enqueue_rast_wallet_announcement", { p_cafe_id: cafeId, p_title: title.trim(), p_body: body.trim() });
  if (error) {
    if (error.message?.includes("Announcement daily limit reached")) throw new Error("يمكن إرسال ثلاثة إعلانات خلال ٢٤ ساعة حاول لاحقًا");
    throw new Error("wallet_job_unavailable");
  }
  const job = (Array.isArray(data) ? data[0] : data) as { id?: string; created?: boolean; delivery_state?: Partial<WalletDeliveryResult> } | null;
  if (!job?.id || typeof job.created !== "boolean") throw new Error("wallet_job_unavailable");
  if (!job.created) {
    const prior = skipped();
    for (const provider of ["apple", "google"] as const) {
      const state = job.delivery_state?.[provider];
      if (state && ["accepted", "skipped", "failed"].includes(state.status)) prior[provider] = state;
      else prior[provider].pending = true;
    }
    return prior;
  }
  const id = job.id;
  let result: WalletDeliveryResult;
  try { result = await deliverBrandMessage(cafeId, title, body, id); }
  catch (error) { result = { apple: providerFailed(error), google: providerFailed(error) }; }
  await finishJob(id, result);
  return result;
}

import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { prepareLoyaltyLogo } from "@/lib/cafe/prepare-loyalty-logo";
import { AVAILABLE_BUSINESS_CATEGORY_IDS, BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { BRAND_COUNTRIES, isBrandPhoneCountry, normalizeBrandPhone, type BrandPhoneCountry } from "@/lib/auth/brand-phone";
import { createBrandAccountAs, sendBrandOwnerWelcomeAs } from "@/lib/data/admin-brand-onboarding";
import { ensureBrandNearbyLocation } from "@/lib/whatsapp/agent/owner-setup";
import { BRANDA_TEAM_CHAT_ID, ownerWelcomeCanSend } from "@/lib/whatsapp/green-api";
import { tellNewAccount } from "@/lib/whatsapp/agent/new-account-notice";
import { OWNER_GUIDES_LINK } from "@/lib/whatsapp/owner-guide";
import { accountPhone, countriesDiffer, customerOrigin, hasArabicDialect, isServedCountry, regionName } from "@/lib/whatsapp/agent/dialect";
import { setupOffer, tellActivatedOwner } from "@/lib/whatsapp/agent/signups";
import { EXPLAIN_ONLY } from "@/lib/whatsapp/agent/explain-only-text";
import { structuredCall, type AgentDecision } from "@/lib/whatsapp/agent/brain";
import { downloadPrimaryMedia, sendFileFromPrimary, sendFromPrimary, sendUploadFromPrimary } from "@/lib/whatsapp/agent/primary";
import { renderLoyaltyPrintSheet } from "@/lib/whatsapp/agent/print-design";

const BUCKET = "cafe-logos";
type Palette = { primary: string; secondary: string; text: string };
export type DraftRow = {
  id: string; chat_id: string; status: string; brand_name: string; brand_name_en: string | null; category: string | null;
  category_hint: string | null; phone: string; phone_country: string | null; owner_name: string | null; location: string | null;
  /** ISO alpha-2 country of the shop's location as the agent judged it; null when no location or not sure. */
  location_country?: string | null;
  logo_source_url: string | null; logo_path: string | null; palette: Palette | null; notice_provider_id: string | null;
  cafe_id: string | null; error: string | null; created_at: string; expires_at: string;
};

const categoryLabel = (id: string | null) => BUSINESS_CATEGORIES.find(category => category.id === id)?.label ?? null;
const isCategory = (value: unknown): value is typeof AVAILABLE_BUSINESS_CATEGORY_IDS[number] =>
  typeof value === "string" && (AVAILABLE_BUSINESS_CATEGORY_IDS as readonly string[]).includes(value);

/**
 * A new activity the team asked for by name (user's word of 2026-11-30): the request carries the category
 * "other" with the name in `category_hint`, as an owner's own «غير ذلك» does. The administrator's account
 * preparation only opens the listed categories, so the account is opened under a plain one and renamed at once;
 * every category but cafes starts on the platform's default plan, so the plan is the same.
 */
const CUSTOM_CATEGORY_BASE = "car_washes" as const;
export const customCategoryOf = (draft: Pick<DraftRow, "category" | "category_hint">) =>
  draft.category === "other" ? (draft.category_hint ?? "").replace(/\s+/gu, " ").trim().slice(0, 80) : "";
/** The category a request can be opened with: a listed one, or a new activity that has its name. */
export const draftHasCategory = (draft: Pick<DraftRow, "category" | "category_hint">) => isCategory(draft.category) || Boolean(customCategoryOf(draft));
export const draftCategoryLabel = (draft: Pick<DraftRow, "category" | "category_hint">) =>
  customCategoryOf(draft) ? `${customCategoryOf(draft)} (تصنيف خاص جديد)` : categoryLabel(draft.category);

let teamCache: { chats: Set<string>; at: number } | null = null;

/**
 * Chats of Branda's own people: active platform administrators, by the phone on their profile.
 * They prepare accounts for brands, so their own number is never a brand's number.
 */
export async function isTeamMemberChat(chatId: string) {
  if (chatId === BRANDA_TEAM_CHAT_ID) return false;
  if (!teamCache || Date.now() - teamCache.at > 60_000) {
    const { data } = await createAdminClient().from("profiles").select("phone").eq("role", "platform_admin").eq("status", "active");
    const chats = new Set<string>();
    for (const row of data ?? []) {
      const phone = accountPhone(String(row.phone ?? ""));
      if (phone) chats.add(`${phone}@c.us`);
    }
    teamCache = { chats, at: Date.now() };
  }
  return teamCache.chats.has(chatId);
}

/** The platform administrator who answers from the team phone; drafts approved on WhatsApp are recorded under them. */
export async function teamAdminId() {
  const team = BRANDA_TEAM_CHAT_ID.replace(/@c\.us$/, "");
  const { data } = await createAdminClient().from("profiles").select("id,phone").eq("role", "platform_admin").eq("status", "active");
  const match = (data ?? []).find(row => String(row.phone ?? "").replace(/\D/g, "").endsWith(team.slice(-9)));
  return match ? String(match.id) : null;
}

function draftCaption(draft: DraftRow, intro = "طلب حساب جديد من الوكيل 🎉") {
  // The account's number is the draft's own: a team member's chat carries a brand's number.
  const origin = customerOrigin(`${draft.phone}@c.us`);
  const label = draftCategoryLabel(draft);
  return [
    intro,
    `اسم البراند: ${draft.brand_name}`,
    draft.brand_name_en ? `بالإنجليزي: ${draft.brand_name_en}` : "",
    label ? `التصنيف: ${label}` : `نشاط جديد مو مسجل عندنا${draft.category_hint ? `: ${draft.category_hint}` : ""}`,
    `الرقم: +${draft.phone}`,
    `دولة الرقم: ${origin.countryName}`,
    `دولة اللوكيشن: ${regionName(draft.location_country) ?? "ما تحددت"}`,
    countriesDiffer(origin.country, draft.location_country) ? "⚠️ الرقم من دولة واللوكيشن من دولة ثانية، راجع قبل الموافقة" : "",
    draft.owner_name ? `صاحب الحساب: ${draft.owner_name}` : "",
    `اللوكيشن: ${draft.location || "ما أرسله"}`,
    draft.logo_path ? "اللوقو: نظفته وجهزته وهو بالصورة" : draft.logo_source_url ? "اللوقو: ما قدرت أنظفه آلياً، يحتاج تجهيز يدوي" : "اللوقو: ما أرسله",
    "",
    label ? "رد «موافق» وأنشئ الحساب وأرسل له بيانات الدخول وتصميم الباركود، أو «رفض»، أو اكتب التعديل مثل: غيّر التصنيف لمطاعم" : draft.category_hint ? "تبغى أنشئ له حساب؟ رد «موافق» وأنشئه بتصنيف جديد باسم نشاطه وأرسل له بيانات الدخول وتصميم الباركود، أو اكتب أقرب تصنيف له، أو «رفض»" : "حدد التصنيف أول، وبعدها رد «موافق»",
    "وتقدر توافق من لوحة الإدارة في «مراقبة العلامات»",
  ].filter((line, index, lines) => line !== "" || lines[index - 1] !== "").join("\n");
}

async function signedLogoUrl(path: string) {
  const { data } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

/** Sends (or re-sends after an edit) the draft to the team phone and remembers which message it was. */
async function announceDraft(draft: DraftRow, intro?: string) {
  const caption = draftCaption(draft, intro);
  const logoUrl = draft.logo_path ? await signedLogoUrl(draft.logo_path) : draft.logo_source_url;
  let sent = logoUrl ? await sendFileFromPrimary(BRANDA_TEAM_CHAT_ID, logoUrl, "logo.png", caption).catch(() => null) : null;
  if (!sent) sent = await sendFromPrimary(BRANDA_TEAM_CHAT_ID, caption);
  if (sent && sent !== "unknown") {
    await createAdminClient().from("whatsapp_agent_drafts").update({ notice_provider_id: sent, updated_at: new Date().toISOString() }).eq("id", draft.id);
  }
}

/** The morning message re-sends every request still waiting, each as its own message the team can quote */
export async function announcePendingDrafts() {
  const { data, error } = await createAdminClient().from("whatsapp_agent_drafts").select("*").eq("status", "pending").order("created_at", { ascending: true }).limit(20);
  if (error) throw new Error("AGENT_DRAFTS_UNREADABLE");
  for (const draft of (data ?? []) as DraftRow[]) await announceDraft(draft, "طلب حساب ينتظر موافقتك ⏳");
  return (data ?? []).length;
}

/** Requests waiting for the team, for the reports */
export async function pendingDraftCount() {
  const { count, error } = await createAdminClient().from("whatsapp_agent_drafts").select("id", { count: "exact", head: true }).eq("status", "pending");
  if (error) throw new Error("AGENT_DRAFTS_UNREADABLE");
  return count ?? 0;
}

/** Turns a customer's free month request into a draft. Nothing is created until an administrator approves. */
export async function createDraftFromLead(chatId: string, decision: AgentDecision, customerName: string | null, brandPhone: string | null = null) {
  const db = createAdminClient();
  // A team member prepares accounts for brands: the account goes on the brand's number, never on theirs.
  const origin = customerOrigin(brandPhone ? `${brandPhone}@c.us` : chatId);
  const stated = decision.location_country.trim().toUpperCase();
  const locationCountry = /^[A-Z]{2}$/.test(stated) ? stated : null;
  // The number and the shop's location must both be in served countries.
  if (!origin.servable || !isServedCountry(locationCountry)) return "not_served";
  const { data: open } = await db.from("whatsapp_agent_drafts").select("*").eq("chat_id", chatId).in("status", ["pending", "approved", "creating"]).maybeSingle();
  // A request that still waits for the team takes a newer logo the customer sent, and the team sees it again.
  if (open) return (open as DraftRow).status === "pending" && await refreshDraftLogo(open as DraftRow).catch(() => false) ? "logo_updated" : "already_open";
  // A hidden number (@lid) has no phone: it is a new customer unless the team already created an account from this chat
  const { data: owned } = origin.phone
    ? await db.from("cafe_settings").select("cafe_id").eq("owner_phone", origin.phone).limit(1)
    : await db.from("whatsapp_agent_drafts").select("cafe_id").eq("chat_id", chatId).eq("status", "created").not("cafe_id", "is", null).limit(1);
  if (owned?.length) return "existing_account";

  const id = randomUUID();
  const { data: images } = await db.from("whatsapp_agent_messages").select("media_url,media_mime")
    .eq("chat_id", chatId).eq("role", "customer").in("kind", ["image", "document"]).not("media_url", "is", null)
    .order("created_at", { ascending: false }).limit(5);
  const source = (images ?? []).find(row => /^image\//.test(row.media_mime ?? ""))?.media_url ?? null;
  let logoPath: string | null = null;
  let palette: Palette | null = null;
  if (source) {
    try {
      const prepared = await prepareLoyaltyLogo(await downloadPrimaryMedia(source, 10 * 1024 * 1024));
      const bytes = Buffer.from(prepared.dataUrl.replace(/^data:image\/webp;base64,/, ""), "base64");
      const path = `agent-drafts/${id}.webp`;
      const upload = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/webp", upsert: false });
      if (!upload.error) { logoPath = path; palette = prepared.palette; }
    } catch { /* A complex logo stays with its original photo for manual preparation */ }
  }
  const brandName = decision.brand_name.trim().slice(0, 120);
  if (brandName.length < 2) return "no_name";
  const row = {
    id, chat_id: chatId, brand_name: brandName, brand_name_en: decision.brand_name_en.trim().slice(0, 120) || null,
    category: isCategory(decision.category) ? decision.category : null, category_hint: decision.category_hint.trim().slice(0, 200) || null,
    phone: origin.phone, phone_country: origin.phone ? draftPhoneCountry(origin.phone, origin.country, locationCountry) : null,
    // A team member's WhatsApp name is not the owner's.
    owner_name: (decision.owner_name.trim() || (brandPhone ? "" : customerName) || "").slice(0, 120) || null,
    location: decision.location.trim().slice(0, 1000) || null, logo_source_url: source, logo_path: logoPath, palette,
  };
  let inserted = await db.from("whatsapp_agent_drafts").insert({ ...row, location_country: locationCountry }).select("*").single();
  // The request is never lost to release order: before migration 20261129170000 the draft is saved without the column.
  if (inserted.error && /location_country/.test(inserted.error.message ?? "")) inserted = await db.from("whatsapp_agent_drafts").insert(row).select("*").single();
  if (inserted.error || !inserted.data) return "save_failed";
  await announceDraft(inserted.data as DraftRow);
  return "draft";
}

/** The newest photo the customer sent after the request was made becomes the request's logo. False when there is none. */
async function refreshDraftLogo(draft: DraftRow): Promise<boolean> {
  const db = createAdminClient();
  const { data: images } = await db.from("whatsapp_agent_messages").select("media_url,media_mime,created_at")
    .eq("chat_id", draft.chat_id).eq("role", "customer").in("kind", ["image", "document"]).not("media_url", "is", null)
    .gt("created_at", draft.created_at).order("created_at", { ascending: false }).limit(5);
  const source = (images ?? []).find(row => /^image\//.test(row.media_mime ?? ""))?.media_url ?? null;
  if (!source || source === draft.logo_source_url) return false;
  let logoPath: string | null = null;
  let palette: Palette | null = null;
  try {
    const prepared = await prepareLoyaltyLogo(await downloadPrimaryMedia(source, 10 * 1024 * 1024));
    const path = `agent-drafts/${draft.id}-${Date.now()}.webp`;
    const upload = await db.storage.from(BUCKET).upload(path, Buffer.from(prepared.dataUrl.replace(/^data:image\/webp;base64,/, ""), "base64"), { contentType: "image/webp", upsert: false });
    if (!upload.error) { logoPath = path; palette = prepared.palette; }
  } catch { /* A complex logo stays with its original photo for manual preparation */ }
  const updated = await db.from("whatsapp_agent_drafts").update({ logo_source_url: source, logo_path: logoPath, palette, updated_at: new Date().toISOString() })
    .eq("id", draft.id).eq("status", "pending").select("*").single();
  if (!updated.data) return false;
  await announceDraft(updated.data as DraftRow, "العميل أرسل لوقو جديد للطلب 🖼️");
  return true;
}

/**
 * The team says the prepared logo came out wrong (cut badly, a part missing, colours changed): the request goes
 * back to the photo exactly as the customer sent it, without the automatic clean-up, and the colours it had are
 * kept. False when the request has no photo to go back to.
 */
async function restoreOriginalLogo(draft: DraftRow): Promise<DraftRow | null> {
  if (!draft.logo_source_url) return null;
  const db = createAdminClient();
  const bytes = await sharp(await downloadPrimaryMedia(draft.logo_source_url, 10 * 1024 * 1024), { pages: 1 }).rotate()
    .resize(640, 640, { fit: "inside", withoutEnlargement: true }).webp({ quality: 92 }).toBuffer();
  const path = `agent-drafts/${draft.id}-original-${Date.now()}.webp`;
  const upload = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/webp", upsert: false });
  if (upload.error) return null;
  const palette = draft.palette ?? { primary: "#1f2937", secondary: "#1f2937", text: "#ffffff" };
  const updated = await db.from("whatsapp_agent_drafts").update({ logo_path: path, palette, updated_at: new Date().toISOString() }).eq("id", draft.id).eq("status", "pending").select("*").single();
  return (updated.data as DraftRow | null) ?? null;
}

const Edit = z.object({
  action: z.enum(["approve", "reject", "edit", "ask_customer", "original_logo", "unclear"]),
  brand_name: z.string(),
  brand_name_en: z.string(),
  category: z.enum([...AVAILABLE_BUSINESS_CATEGORY_IDS, "other", "none"]),
  /** With "other": the new activity's name. */
  custom_category: z.string(),
  customer_message: z.string(),
});

/** True while a customer's escalation of the last six hours has no team answer yet. */
async function hasOpenCustomerNotice() {
  const db = createAdminClient();
  const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
  const { data: notices } = await db.from("whatsapp_agent_messages").select("chat_id,created_at").eq("role", "notice").in("kind", ["escalate", "failure"]).gte("created_at", since).order("created_at", { ascending: false }).limit(20);
  for (const notice of notices ?? []) {
    const { count } = await db.from("whatsapp_agent_messages").select("id", { count: "exact", head: true }).eq("chat_id", notice.chat_id).eq("role", "team").gt("created_at", notice.created_at);
    if (!count) return true;
  }
  return false;
}

/**
 * A team message about a draft: approve, reject or edit. Returns true when the message was about
 * a draft, so the caller does not relay it to a customer.
 */
export async function handleTeamDraftMessage(text: string, quoted: string | null): Promise<boolean> {
  const db = createAdminClient();
  let draft: DraftRow | null = null;
  if (quoted) {
    const { data } = await db.from("whatsapp_agent_drafts").select("*").eq("notice_provider_id", quoted).maybeSingle();
    draft = data as DraftRow | null;
    // What the team quoted is not an account request: a customer's notice is an answer for that customer, and
    // anything else is the team talking to the agent. Its words never fall on the only open request.
    if (!draft) return false;
  }
  if (!draft) {
    const { data } = await db.from("whatsapp_agent_drafts").select("*").eq("status", "pending").order("created_at", { ascending: false }).limit(3);
    const pending = (data ?? []) as DraftRow[];
    // Without a quote only an unmistakable command counts, so an answer meant for a customer is never swallowed.
    const command = text.trim();
    const looksLikeDraftCommand = /^(موافق|اوافق|أوافق|اعتمد|اعتماد|رفض|ارفض)(\s|$)/.test(command)
      || (/^(غير|غيّر|عدل|عدّل|خل|خلي|التصنيف|الاسم|سمه|سمّه)(\s|$)/.test(command) && /(التصنيف|الاسم|سمه|سمّه|بالانجليزي|بالإنجليزي)/.test(command))
      // The request's logo: send it back to the customer, or put the original photo back
      || (/^(ارجع|رجع|رجّع|اطلب|عدل|عدّل|غير|غيّر|خل|خله)(\s|$)/.test(command) && /(لوقو|لوجو|اللوغو|لوغو|شعار)/.test(command));
    if (!looksLikeDraftCommand || !pending.length) return false;
    if (pending.length > 1) {
      await sendFromPrimary(BRANDA_TEAM_CHAT_ID, "عندك أكثر من طلب حساب مفتوح، رد باقتباس الطلب اللي تقصده");
      return true;
    }
    // The same words could be an answer to a waiting customer: an account is never created on a guess.
    if (await hasOpenCustomerNotice()) {
      await sendFromPrimary(BRANDA_TEAM_CHAT_ID, "عندك طلب حساب واستفسار عميل مفتوحين بنفس الوقت، رد باقتباس الرسالة اللي تقصدها");
      return true;
    }
    draft = pending[0];
  }
  if (draft.status !== "pending") {
    await sendFromPrimary(BRANDA_TEAM_CHAT_ID, draft.status === "created" ? "هذا الحساب انشأ من قبل ✅" : "هذا الطلب ما عاد مفتوح");
    return true;
  }

  const quick = text.trim();
  let decision: z.infer<typeof Edit> | null = null;
  if (/^(موافق|اوافق|أوافق|اعتمد|اعتماد|تمام موافق)\s*$/.test(quick)) decision = { action: "approve", brand_name: "", brand_name_en: "", category: "none", custom_category: "", customer_message: "" };
  else if (/^(رفض|ارفض)\s*$/.test(quick)) decision = { action: "reject", brand_name: "", brand_name_en: "", category: "none", custom_category: "", customer_message: "" };
  else {
    decision = await structuredCall(Edit,
      `أنت تفسر رد مدير منصة برندة على طلب إنشاء حساب. التصنيفات المتاحة: ${BUSINESS_CATEGORIES.filter(category => isCategory(category.id)).map(category => `${category.id} = ${category.label}`).join("، ")}.
approve إذا وافق، reject إذا رفض، edit إذا طلب تعديل الاسم أو الاسم الإنجليزي أو التصنيف، unclear إذا ما فهمت.
ask_customer إذا طلب الرجوع للعميل قبل الموافقة، مثل «ارجع للعميل واطلب لوقو أوضح» أو لوقو بجودة أعلى أو بخلفية شفافة أو أي شي ناقص يطلبه من العميل: اكتب في customer_message رسالة واتساب قصيرة ولطيفة للعميل بصيغة فريق برندة توضح المطلوب منه بالضبط وليش، بلهجة بيضاء مفهومة وبدون نقطة في آخرها. الطلب يبقى مفتوح.
original_logo إذا قال إن اللوقو بعد التجهيز فيه مشكلة ويطلب منك أنت تعديله، مثل «عدل اللوقو» أو إنه مو مفرّغ صح أو انقص منه جزء أو ألوانه تغيرت أو خلفيته راحت: النظام يرجّع اللوقو لصورته الأصلية كما أرسلها العميل. وإذا قال صراحة ارجع للعميل فاختر ask_customer.
املأ brand_name وbrand_name_en بالقيم الجديدة فقط عند تعديلها وإلا اتركها فاضية، وcategory بالتصنيف الجديد أو none.
إذا طلب إضافة تصنيف جديد، أو كتب نشاط مو موجود في التصنيفات المتاحة: اختر edit مع category بقيمة other، واكتب اسم النشاط في custom_category كما كتبه بالضبط. وإذا ما كتب اسم، مثل «أضفه» أو «فعله»، اكتب فيه نشاط العميل المذكور في الطلب. وفي غير ذلك اترك custom_category فاضي.
عند الرفض مع سبب، اكتب في customer_message رسالة واتساب قصيرة ولطيفة للعميل باللهجة السعودية بصيغة فريق برندة توضح المطلوب منه أو تعتذر، بدون نقطة في آخرها. وإلا اتركها فاضية`,
      `الطلب: ${draftCaption(draft)}\n\nرد المدير: ${quick}`).catch(() => null);
  }
  if (!decision || decision.action === "unclear") {
    await sendFromPrimary(BRANDA_TEAM_CHAT_ID, "ما فهمت الرد على الطلب، اكتب «موافق» أو «رفض» أو التعديل مثل: غيّر التصنيف لمطاعم\nولو اللوقو ما عجبك اكتب «ارجع للعميل واطلب لوقو أوضح» أو «عدل اللوقو»");
    return true;
  }
  // User's word of 2026-12-02: the team sends a request back to its customer, here for a clearer logo, and the
  // agent says what it did. The request stays open and takes the new logo when the customer sends it.
  if (decision.action === "ask_customer") {
    const note = decision.customer_message.trim() || "ممكن ترسل لنا لوقو المحل بصورة أوضح وبجودة أعلى؟ عشان يطلع على بطاقتك بأفضل شكل";
    const sent = await sendFromPrimary(draft.chat_id, note);
    if (!sent) {
      await sendFromPrimary(BRANDA_TEAM_CHAT_ID, `ما قدرت أوصل للعميل الحين، جرب مرة ثانية. طلب «${draft.brand_name}» باقي مفتوح`);
      return true;
    }
    await db.from("whatsapp_agent_messages").insert({ chat_id: draft.chat_id, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "text", body: note });
    // The agent takes the customer's answer itself: a pause left in that chat would hide it.
    await db.from("whatsapp_agent_chats").update({ paused_until: null, updated_at: new Date().toISOString() }).eq("chat_id", draft.chat_id);
    await sendFromPrimary(BRANDA_TEAM_CHAT_ID, `رجعت لصاحب «${draft.brand_name}» وكتبت له:\n«${note}»\nأول ما يرسل اللوقو الجديد أحدث الطلب وأرسله لك من جديد`);
    return true;
  }
  if (decision.action === "original_logo") {
    const restored = await restoreOriginalLogo(draft).catch(() => null);
    if (!restored) {
      await sendFromPrimary(BRANDA_TEAM_CHAT_ID, draft.logo_source_url ? "ما قدرت أرجّع اللوقو لصورته الأصلية. اكتب «ارجع للعميل واطلب لوقو أوضح» وأطلبه منه" : "هذا الطلب ما معه صورة لوقو أرجع لها. اكتب «ارجع للعميل واطلب اللوقو» وأطلبه منه");
      return true;
    }
    await announceDraft(restored, "رجّعت اللوقو لصورته الأصلية بدون تفريغ ✏️\nلو باقي ما يعجبك اكتب «ارجع للعميل واطلب لوقو أوضح»");
    return true;
  }
  if (decision.action === "edit" || (decision.action === "approve" && (decision.brand_name || decision.category !== "none"))) {
    const patch: Record<string, string> = { updated_at: new Date().toISOString() };
    if (decision.brand_name.trim().length >= 2) patch.brand_name = decision.brand_name.trim().slice(0, 120);
    if (decision.brand_name_en.trim()) patch.brand_name_en = decision.brand_name_en.trim().slice(0, 120);
    if (isCategory(decision.category)) patch.category = decision.category;
    if (decision.category === "other") {
      const name = (decision.custom_category.trim() || draft.category_hint || "").replace(/\s+/gu, " ").trim().slice(0, 80);
      if (name) { patch.category = "other"; patch.category_hint = name; }
    }
    const updated = await db.from("whatsapp_agent_drafts").update(patch).eq("id", draft.id).eq("status", "pending").select("*").single();
    if (updated.data) draft = updated.data as DraftRow;
    if (decision.action === "edit") {
      await announceDraft(draft, "عدلت الطلب ✏️");
      return true;
    }
  }
  if (decision.action === "reject") {
    await db.from("whatsapp_agent_drafts").update({ status: "rejected", decided_by: await teamAdminId(), decided_via: "whatsapp", decided_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", draft.id).eq("status", "pending");
    const note = decision.customer_message.trim();
    if (note) {
      const sent = await sendFromPrimary(draft.chat_id, note);
      if (sent) await db.from("whatsapp_agent_messages").insert({ chat_id: draft.chat_id, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "text", body: note });
    }
    await sendFromPrimary(BRANDA_TEAM_CHAT_ID, note ? "رفضت الطلب وأرسلت للعميل رسالة بالسبب" : "رفضت الطلب");
    return true;
  }
  // The team's yes on an activity that is new to us opens the account under that activity's own name.
  draft = await nameNewActivity(draft);
  const result = await approveDraft(draft.id, await teamAdminId(), "whatsapp");
  if (result !== "approved") await sendFromPrimary(BRANDA_TEAM_CHAT_ID, result === "no_category" ? "حدد التصنيف أول، مثل: التصنيف مطاعم" : result === "no_admin" ? "ما لقيت حساب مدير مرتبط برقمك، وافق من لوحة الإدارة" : "تعذر اعتماد الطلب");
  else await sendFromPrimary(BRANDA_TEAM_CHAT_ID, "تم ✅ جاري إنشاء الحساب وإرسال بيانات الدخول، وبيوصلك تأكيد");
  return true;
}

/**
 * User's word of 2026-12-02: a customer whose activity is not in our list is never told so; the request comes to
 * the team with the activity in the customer's words and the team decides. A yes then needs no category first:
 * the activity's own name becomes the account's category, the way «أضفه تصنيف جديد» does.
 */
export async function nameNewActivity(draft: DraftRow): Promise<DraftRow> {
  if (draftHasCategory(draft) || !(draft.category_hint ?? "").trim()) return draft;
  const named = await createAdminClient().from("whatsapp_agent_drafts").update({ category: "other", updated_at: new Date().toISOString() })
    .eq("id", draft.id).eq("status", "pending").select("*").single();
  return (named.data as DraftRow | null) ?? draft;
}

export async function approveDraft(id: string, adminId: string | null, via: "whatsapp" | "admin", edits?: { brandName?: string; brandNameEn?: string; category?: string }) {
  if (!adminId) return "no_admin";
  const db = createAdminClient();
  const { data } = await db.from("whatsapp_agent_drafts").select("*").eq("id", id).maybeSingle();
  const draft = data as DraftRow | null;
  if (!draft || draft.status !== "pending") return "not_pending";
  const category = edits?.category && isCategory(edits.category) ? edits.category : draft.category;
  if (!isCategory(category) && !customCategoryOf({ category, category_hint: draft.category_hint })) return "no_category";
  const patch = {
    status: "approved", category, decided_by: adminId, decided_via: via, decided_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    ...(edits?.brandName && edits.brandName.trim().length >= 2 ? { brand_name: edits.brandName.trim().slice(0, 120) } : {}),
    ...(edits?.brandNameEn !== undefined ? { brand_name_en: edits.brandNameEn.trim().slice(0, 120) || null } : {}),
  };
  const updated = await db.from("whatsapp_agent_drafts").update(patch).eq("id", id).eq("status", "pending").select("id");
  return updated.data?.length ? "approved" : "not_pending";
}

export async function rejectDraft(id: string, adminId: string) {
  const updated = await createAdminClient().from("whatsapp_agent_drafts")
    .update({ status: "rejected", decided_by: adminId, decided_via: "admin", decided_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id).eq("status", "pending").select("id");
  return Boolean(updated.data?.length);
}

/** User's word of 2026-12-05: a request waits for the team's answer, however long it takes. Kept for an explicit call only */
export async function expireDrafts() {
  await createAdminClient().from("whatsapp_agent_drafts").update({ status: "expired", updated_at: new Date().toISOString() })
    .eq("status", "pending").lt("expires_at", new Date().toISOString());
}

async function failDraft(draft: DraftRow, message: string) {
  await createAdminClient().from("whatsapp_agent_drafts").update({ status: "failed", error: message.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", draft.id);
  await sendFromPrimary(BRANDA_TEAM_CHAT_ID, `تعذر إنشاء حساب ${draft.brand_name}\nالسبب: ${message}`).catch(() => null);
}

/**
 * Creates the accounts administrators approved: the same creation and owner login as the admin
 * panel, then the logo, the printable loyalty sheet to the customer and a confirmation to the team.
 */
/**
 * The account country for the owner's number: the one recorded, else the shop's location, else the first country the
 * number fits. A calling code can serve two regions (+47 is Norway and Svalbard), and guessing then fell back to Saudi
 * Arabia and refused a valid Norwegian number (brjoos, 2026-12-06).
 */
function draftPhoneCountry(phone: string, ...preferred: (string | null | undefined)[]): BrandPhoneCountry | null {
  const fits = (code: string | null | undefined): code is BrandPhoneCountry => !!code && isBrandPhoneCountry(code) && normalizeBrandPhone(`+${phone}`, code) !== null;
  const recorded = preferred.find(fits);
  if (recorded) return recorded;
  return BRAND_COUNTRIES.find(country => phone.startsWith(country.callingCode) && fits(country.code))?.code ?? null;
}

const WELCOME_REFUSED = "رفض مزوّد الواتساب الرسالة لم تتغير الباقة ويمكنك المحاولة مجددًا";

/** Found on 2026-12-06: nine owners never got their login message because the provider refused it while the primary
 * sat under WhatsApp's temporary limit. One such account a run gets it again, only after a definite refusal (an
 * uncertain send is never repeated), within three days of its request, at most every 20 minutes, and only when the
 * primary or verified notifications number can submit it now. The team hears when the provider accepts it */
export async function retryRefusedWelcomes() {
  const db = createAdminClient();
  const { data } = await db.from("whatsapp_agent_drafts").select("id,cafe_id,decided_by,brand_name,phone")
    .eq("status", "created").eq("error", WELCOME_REFUSED)
    .gt("created_at", new Date(Date.now() - 3 * 86_400_000).toISOString())
    .lt("updated_at", new Date(Date.now() - 20 * 60_000).toISOString())
    .order("updated_at", { ascending: true }).limit(1);
  const row = data?.[0] as { id: string; cafe_id: string | null; decided_by: string | null; brand_name: string; phone: string } | undefined;
  if (!row?.cafe_id || !row.decided_by) return "none";
  if (!await ownerWelcomeCanSend(row.phone)) {
    await db.from("whatsapp_agent_drafts").update({ updated_at: new Date().toISOString() }).eq("id", row.id);
    return "waiting";
  }
  let error: string | null = null;
  try { await sendBrandOwnerWelcomeAs(row.decided_by, row.cafe_id); }
  catch (failure) { error = failure instanceof Error ? failure.message : "تعذر إرسال بيانات الدخول"; }
  await db.from("whatsapp_agent_drafts").update({ error: error?.slice(0, 500) ?? null, updated_at: new Date().toISOString() }).eq("id", row.id);
  if (error) return "failed";
  await sendFromPrimary(BRANDA_TEAM_CHAT_ID, `وصلت بيانات الدخول لصاحب ${row.brand_name} ✅ بعد ما تعذرت وقت إنشاء الحساب`).catch(() => null);
  return "sent";
}

export async function processApprovedDrafts(limit = 1) {
  const db = createAdminClient();
  // A run that was cut off mid-creation is never repeated on its own: the team decides after a look.
  const { data: stuck } = await db.from("whatsapp_agent_drafts").select("*").eq("status", "creating").lt("updated_at", new Date(Date.now() - 12 * 60_000).toISOString()).limit(5);
  for (const row of (stuck ?? []) as DraftRow[]) await failDraft(row, "انقطع إنشاء الحساب قبل ما يكتمل، راجع العلامة في لوحة الإدارة قبل أي محاولة ثانية");
  const { data } = await db.from("whatsapp_agent_drafts").select("*").eq("status", "approved").order("decided_at", { ascending: true }).limit(limit);
  const results: string[] = [];
  for (const row of (data ?? []) as (DraftRow & { decided_by: string | null })[]) {
    const claimed = await db.from("whatsapp_agent_drafts").update({ status: "creating", updated_at: new Date().toISOString() }).eq("id", row.id).eq("status", "approved").select("id");
    const customCategory = customCategoryOf(row);
    const openingCategory = isCategory(row.category) ? row.category : customCategory ? CUSTOM_CATEGORY_BASE : null;
    if (!claimed.data?.length || !row.decided_by || !openingCategory) continue;
    let cafeId: string;
    try {
      cafeId = await createBrandAccountAs(row.decided_by, {
        requestId: row.id, brandName: row.brand_name, brandNameEn: row.brand_name_en ?? "", slug: "",
        category: openingCategory, ownerName: row.owner_name && row.owner_name.length >= 2 ? row.owner_name : row.brand_name,
        phone: `+${row.phone}`, email: "", password: String(randomInt(10_000_000, 100_000_000)),
        ...(() => { const phoneCountry = draftPhoneCountry(row.phone, row.phone_country, row.location_country); return phoneCountry ? { phoneCountry } : {}; })(),
      });
    } catch (error) {
      await failDraft(row, error instanceof Error ? error.message : "خطأ غير معروف");
      results.push("failed");
      continue;
    }
    await db.from("whatsapp_agent_drafts").update({ cafe_id: cafeId, updated_at: new Date().toISOString() }).eq("id", row.id);
    // The new activity becomes the account's own category, the same way an owner's «غير ذلك» is stored.
    const renamed = customCategory
      ? await db.from("cafes").update({ business_category: "other", business_category_custom_name: customCategory }).eq("id", cafeId).select("id")
      : null;
    const categoryKept = !customCategory || Boolean(renamed && !renamed.error && renamed.data?.length);

    let logoBytes: Uint8Array | null = null;
    if (row.logo_path && row.palette) {
      const target = `${cafeId}/logo/${randomUUID()}.webp`;
      const copied = await db.storage.from(BUCKET).copy(row.logo_path, target);
      if (!copied.error) {
        await db.rpc("agent_apply_brand_logo", { p_cafe: cafeId, p_path: target, p_palette: row.palette });
        const file = await db.storage.from(BUCKET).download(target);
        if (file.data) logoBytes = new Uint8Array(await file.data.arrayBuffer());
      }
    }

    // «رابط قوقل ماب للفرع» on the rewards page: filled from the location the owner sent, when it can be read.
    await ensureBrandNearbyLocation({ id: cafeId, name: row.brand_name, slug: "", category: openingCategory }, row.phone).catch(() => false);

    let welcome = "sent";
    try { await sendBrandOwnerWelcomeAs(row.decided_by, cafeId); }
    catch (error) { welcome = error instanceof Error ? error.message : "تعذر إرسال بيانات الدخول"; }

    const { data: cafe } = await db.from("cafes").select("slug,name").eq("id", cafeId).maybeSingle();
    let sheet = "sent";
    if (cafe?.slug) {
      try {
        const design = await renderLoyaltyPrintSheet({ brandName: String(cafe.name ?? row.brand_name), logo: logoBytes, palette: row.palette, enrollUrl: `https://barndaksa.com/loyalty/${encodeURIComponent(String(cafe.slug))}?source=qr` });
        // User's word of 2026-12-06: an owner outside the Arab world is not written to in Arabic
        const intro = hasArabicDialect(customerOrigin(row.chat_id).country)
          ? (welcome === "sent" ? "تم تفعيل حسابك في برندة 🎉 وصلتك بيانات الدخول في رسالة مستقلة\n" : "تم تجهيز حسابك في برندة 🎉 بيانات الدخول بتوصلك من الفريق قريب\n")
            + "وهذا تصميم باركود الولاء بهوية محلك، جاهز للطباعة. حطه عند الموظف وعملاءك يمسحونه ويضيفون بطاقتهم لمحفظة جوالهم\n"
            + `شرح حسابك في ثلاثة مقاطع قصيرة: ${OWNER_GUIDES_LINK}`
          : (welcome === "sent" ? "Your Branda account is active 🎉 Your login details came in a separate message\n" : "Your Branda account is ready 🎉 Our team will send your login details shortly\n")
            + "Here is your loyalty QR code in your brand's style, ready to print. Place it at the counter so customers can scan it and add their card to their phone's wallet\n"
            + `Your account explained in three short videos: ${OWNER_GUIDES_LINK}`;
        const sentText = await sendFromPrimary(row.chat_id, intro);
        if (sentText) await db.from("whatsapp_agent_messages").insert({ chat_id: row.chat_id, provider_id: sentText === "unknown" ? null : sentText, role: "agent", kind: "text", body: intro });
        await sendUploadFromPrimary(row.chat_id, design.png, "branda-loyalty-qr.png", "image/png");
        await sendUploadFromPrimary(row.chat_id, design.pdf, "branda-loyalty-qr-print.pdf", "application/pdf");
      } catch { sheet = "failed"; }
    }
    // User's word of 2026-11-30: the owner is asked whether to set the account up together, and the agent
    // starts only on a yes. A team member who prepared the account keeps the three short questions, and
    // the owner is asked in their own chat.
    const requesterOrigin = customerOrigin(row.chat_id);
    const ownerAsked = (accountPhone(requesterOrigin.phone) ?? requesterOrigin.phone) === row.phone;
    const setupAsk = ownerAsked || EXPLAIN_ONLY
      ? setupOffer(hasArabicDialect(requesterOrigin.country))
      : "باقي نجهز بطاقة الولاء معك، جاوبنا باختصار:\n1) كم ختم يجمع العميل عشان ياخذ المكافأة؟ المعتاد 7\n2) إيش المكافأة؟\n3) عندك أكثر من فرع؟ أرسل لوكيشن كل فرع";
    const askSent = await sendFromPrimary(row.chat_id, setupAsk).catch(() => null);
    if (askSent) await db.from("whatsapp_agent_messages").insert({ chat_id: row.chat_id, provider_id: askSent === "unknown" ? null : askSent, role: "agent", kind: "text", body: setupAsk });
    const ownerTold = ownerAsked ? Boolean(askSent) : await tellActivatedOwner(row.phone, welcome === "sent" ? "sent" : "coming").catch(() => false);
    await db.from("whatsapp_agent_drafts").update({ status: "created", error: welcome === "sent" ? null : welcome.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", row.id);
    await sendFromPrimary(BRANDA_TEAM_CHAT_ID, [
      `انشأ حساب ${row.brand_name} ✅`,
      welcome === "sent" ? "بيانات الدخول وصلت له" : `بيانات الدخول ما انرسلت: ${welcome}`,
      sheet === "sent" ? "وأرسلت له تصميم باركود الولاء جاهز للطباعة" : "تصميم الباركود ما انرسل، تابعه من لوحة الإدارة",
      ownerTold ? "وسألت صاحبه إذا يحتاج نضبط الحساب معه" : "وما قدرت أسأل صاحبه إذا يحتاج نضبط الحساب معه",
      customCategory ? (categoryKept ? `وتصنيفه الخاص «${customCategory}» انحفظ` : `بس تصنيفه الخاص «${customCategory}» ما انحفظ، قل لي أضبطه`) : "",
    ].filter(Boolean).join("\n")).catch(() => null);
    await tellNewAccount(row.brand_name, row.phone, "وكيل واتساب");
    results.push("created");
  }
  return results;
}

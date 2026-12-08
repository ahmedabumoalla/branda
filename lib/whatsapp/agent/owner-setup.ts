import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { isShopCategory } from "@/lib/commerce/business-category";
import { getCafeFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { defaultLoyaltyExperience } from "@/lib/loyalty/experience-types";
import { readPointsProgram } from "@/lib/loyalty/points-program";
import { canChooseCutleryStamp } from "@/lib/loyalty/stamp-style";
import { MAX_NEARBY_PERIODS, nearbyScheduleSchema, type NearbyPeriod } from "@/lib/loyalty/nearby-schedule";
import { prepareLoyaltyLogo } from "@/lib/cafe/prepare-loyalty-logo";
import { BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { customerOrigin, hasArabicDialect, isServedCountry } from "@/lib/whatsapp/agent/dialect";
import { findMapLink, resolveMapLink } from "@/lib/whatsapp/agent/maps";
import { downloadPrimaryMedia, sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { renderLoyaltyPrintSheet } from "@/lib/whatsapp/agent/print-design";
import { activateSignup, pendingSignups } from "@/lib/whatsapp/agent/signups";
import type { AgentSetup } from "@/lib/whatsapp/agent/brain";
import { accountToolsLines, applyAccountTools, wantsAccountTools } from "@/lib/whatsapp/agent/account-tools";

/**
 * What the WhatsApp agent sets up for an owner in their own account. Every write goes through the
 * service-role wrappers of migration 20261129180000, which run the owner's own save functions only
 * when the phone is that owner's sign-in phone. Nothing here trusts the model for who owns what.
 */

export type OwnedBrand = { id: string; name: string; slug: string; category: string };
export type SetupOutcome = {
  results: { ok: boolean; line: string }[]; files: { bytes: Uint8Array; name: string; mime: string; caption: string }[];
  /** The account was activated in this request: its owner is then asked whether to set it up together. */
  activated?: boolean;
};

type Result = SetupOutcome["results"][number];
type MenuItem = { category: string; name: string; price: number; description: string };
type Row = Record<string, unknown>;
type Db = ReturnType<typeof createAdminClient>;

const ok = (line: string): Result => ({ ok: true, line });
const fail = (line: string): Result => ({ ok: false, line });
const text = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : String(value));
const HEX = /^#[0-9a-fA-F]{6}$/;
const NOT_OWNER = "ما قدرنا نتحقق إن هذا الرقم هو رقم دخول صاحب الحساب";
const NEARBY_PLACED = "ضبطنا موقع القرب للبطاقة على موقع الفرع";
/** The stamp shapes an owner may choose, by the same rule as the rewards page of the dashboard. */
const STAMP_SHAPES: Record<string, string> = { ceramic: "كوب سيراميك", paper: "كوب ورقي", meal: "طبق وجبة ساخنة", cutlery: "شوكة وسكين", star: "نجمة", check: "علامة صح داخل دائرة", brand: "شعار العلامة", scissors: "مقص الحلاقة", comb: "مشط العناية", phone: "جوال", sim: "شريحة اتصال", headphones: "سماعات" };
function allowedStampShapes(category: string): string[] {
  const own = category === "hair_salons" ? ["scissors", "comb"] : category === "retail_stores" ? ["phone", "sim", "headphones"] : ["ceramic", "paper", "meal"];
  return [...own, ...(canChooseCutleryStamp(category) ? ["cutlery"] : []), "star", "check", "brand"];
}

/**
 * Brands whose owner signs in with this phone. An empty list on any doubt.
 * User's word of 2026-12-05: a chat that hides its number (@lid) has no phone, so it owns only the accounts the
 * team created from this very chat. An empty phone never matches the brands that have no phone on file.
 */
export async function ownedBrands(phone: string, chatId?: string): Promise<OwnedBrand[]> {
  if (!phone.replace(/\D/g, "")) return chatId ? brandsCreatedForChat(chatId) : [];
  try {
    const { data, error } = await createAdminClient().rpc("agent_owned_brands", { p_phone: phone });
    if (error || !Array.isArray(data)) return [];
    return (data as Row[]).filter(row => row && typeof row.id === "string").map(row => ({
      id: text(row.id), name: text(row.name), slug: text(row.slug), category: text(row.category),
    }));
  } catch {
    return [];
  }
}

/** The accounts the team created from a request in this chat, the only link a hidden-number chat has to a brand */
export async function brandsCreatedForChat(chatId: string): Promise<OwnedBrand[]> {
  try {
    const db = createAdminClient();
    const { data: drafts, error } = await db.from("whatsapp_agent_drafts").select("cafe_id").eq("chat_id", chatId).eq("status", "created").not("cafe_id", "is", null).limit(5);
    const ids = (drafts ?? []).map(row => String(row.cafe_id));
    if (error || !ids.length) return [];
    const { data: cafes } = await db.from("cafes").select("id,name,slug,business_category").in("id", ids).is("deleted_at", null);
    return (cafes ?? []).map(row => ({ id: text(row.id), name: text(row.name), slug: text(row.slug), category: text(row.business_category) }));
  } catch {
    return [];
  }
}

async function brandFeatures(cafeId: string) {
  const features = await getCafeFeatureCodes(cafeId).catch(() => [] as string[]);
  return {
    loyalty: featureCodesAllow(features, "loyalty"),
    menu: featureCodesAllow(features, "menu"),
    finance: features.map(String).includes("finance"),
  };
}

function nearbyDefault(category: string) {
  return category === "hair_salons" ? "قريب منّا؟ حان وقت العناية بإطلالتك يسعدنا نشوفك"
    : isShopCategory(category) ? "قريب منّا؟ مر علينا وشوف جديدنا يسعدنا نشوفك" : defaultLoyaltyExperience.nearbyMessage;
}

function hasCoordinates(row: Row) {
  return row.lat != null && row.lng != null && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lng));
}

/** The owner's current settings, so the agent answers from facts and never asks again for what is set. */
export async function ownerSetupContext(brands: OwnedBrand[], chatId: string): Promise<string> {
  if (!brands.length) return "";
  const db = createAdminClient();
  const { data: draft } = await db.from("whatsapp_agent_menu_drafts").select("cafe_id,items").eq("chat_id", chatId).maybeSingle();
  const sections = await Promise.all(brands.slice(0, 3).map(async brand => {
    const [features, program, experience, logo, branches, schedule, offer, products] = await Promise.all([
      brandFeatures(brand.id),
      db.from("cafe_loyalty_programs").select("enabled,purchases_required,reward_name,reward_product_id,terms,card_design,apple_wallet_enabled,google_wallet_enabled,points_mode,points_rate_sar,points_rate_quantity,points_milestones,points_credit,stamp_milestone_at,stamp_milestone_percent").eq("cafe_id", brand.id).maybeSingle(),
      db.from("cafe_loyalty_experience").select("reward_validity_days,stamp_interval_minutes,reward_kind,reward_discount_percent,nearby_message").eq("cafe_id", brand.id).maybeSingle(),
      db.from("cafe_settings").select("logo_storage_path,logo_url").eq("cafe_id", brand.id).maybeSingle(),
      db.from("branches").select("name,lat,lng,welcome_message,active").eq("cafe_id", brand.id).is("deleted_at", null).order("sort_order", { ascending: true }).limit(12),
      db.from("loyalty_nearby_schedules").select("enabled,periods").eq("cafe_id", brand.id).maybeSingle(),
      db.from("cafe_wallet_front_offers").select("offer").eq("cafe_id", brand.id).maybeSingle(),
      db.from("menu_products").select("id", { count: "exact", head: true }).eq("cafe_id", brand.id).is("deleted_at", null),
    ]);
    const lines = [
      `العلامة: ${brand.name}`,
      `الخدمات في حسابه: ${[features.loyalty ? "الولاء" : "", features.menu ? "المنيو" : ""].filter(Boolean).join(" و") || "لا الولاء ولا المنيو"}`,
      `لوقو العلامة: ${(logo.data as Row | null)?.logo_storage_path || (logo.data as Row | null)?.logo_url ? "محفوظ في الحساب" : "ما انحفظ للحين"}`,
      ...await accountToolsLines(brand).catch(() => [] as string[]),
    ];
    if (features.loyalty) {
      // Everything the «إدارة المكافآت» page holds for this brand, in the same words as the features list.
      const p = program.data as Row | null;
      const x = experience.data as Row | null;
      const points = p ? readPointsProgram(p) : null;
      lines.push(!p ? "برنامج الولاء: غير مهيأ في الحساب" : `برنامج الولاء: ${p.enabled ? "مفعّل والتسجيل مفتوح" : "غير مفعّل"} · نظام البطاقة: ${points?.mode === "points" ? "نقاط" : "أختام"}`);
      if (p && points?.mode === "points") {
        lines.push(`تسعيرة النقاط: كل ${points.rateSar} بعملة الحساب تعطي ${points.rateQuantity} نقطة`);
        lines.push(points.credit
          ? `استبدال النقاط: خصم من الفاتورة · قيمة النقطة عند الصرف ${points.credit.valueSar} بعملة الحساب · من ${points.credit.minPoints} إلى ${points.credit.maxPoints} نقطة في عملية الصرف`
          : `استبدال النقاط: مكافآت محددة · ${points.milestones.map(tier => `${tier.points} نقطة = ${tier.reward}`).join("، ") || "ما أضاف مراحل"}`);
        lines.push(`إعدادات الأختام المحفوظة، ترجع كما هي لو رجعت البطاقة لنظام الأختام: ${Number(p.purchases_required)} ختم للمكافأة · اسم المكافأة: ${text(p.reward_name)}`);
      }
      if (p && points?.mode !== "points") {
        const kind = text(x?.reward_kind) || "custom";
        const product = kind === "product" && p.reward_product_id
          ? text(((await db.from("menu_products").select("name").eq("id", text(p.reward_product_id)).maybeSingle()).data as Row | null)?.name) : "";
        lines.push(`عدد الأختام للمكافأة: ${Number(p.purchases_required)} · اسم المكافأة: ${text(p.reward_name)} · نوع المكافأة: ${kind === "discount" ? `خصم بنسبة ${Number(x?.reward_discount_percent ?? 0)}٪` : kind === "product" ? `منتج من القائمة${product ? ` (${product})` : ""}` : "مكافأة خاصة"} · صلاحية المكافأة بالأيام: ${Number(x?.reward_validity_days ?? defaultLoyaltyExperience.rewardValidityDays)}`);
        lines.push(`خصم أثناء جمع الأختام: ${typeof p.stamp_milestone_at === "number" && typeof p.stamp_milestone_percent === "number" ? `خصم ${p.stamp_milestone_percent}٪ عند الختم ${p.stamp_milestone_at}` : "غير مفعّل"}`);
        const design = p.card_design && typeof p.card_design === "object" ? p.card_design as Row : {};
        const shape = text(design.stampStyle) || (brand.category === "hair_salons" ? "scissors" : "ceramic");
        lines.push(`شكل الختم الحالي: ${STAMP_SHAPES[shape] ?? shape} · الأشكال المتاحة لهذا الحساب: ${allowedStampShapes(brand.category).map(key => STAMP_SHAPES[key]).join("، ")}`);
      }
      if (p) {
        const terms = text(p.terms).replace(/\s+/gu, " ").trim();
        lines.push(`تفاصيل وشروط المكافأة: ${terms ? terms.slice(0, 300) : "ما كتب شروط"}`);
        lines.push(`المحافظ: أبل ${p.apple_wallet_enabled === true ? "متاحة لعملائه" : "موقفة"} · قوقل ${p.google_wallet_enabled === true ? "متاحة لعملائه" : "موقفة"}`);
        lines.push(`رسالة القرب المعتادة: ${text(x?.nearby_message).replace(/\s+/gu, " ").trim() || nearbyDefault(brand.category)}`);
      }
      const interval = Number((experience.data as Row | null)?.stamp_interval_minutes ?? 0);
      lines.push(`المدة بين الختم والختم لنفس البطاقة: ${interval > 0 ? `${interval} دقيقة` : "المعتاد في المنصة (30 ثانية)"}`);
      const list = (branches.data ?? []) as Row[];
      lines.push(list.length
        ? "الفروع: " + list.map(row => `${text(row.name)} (${hasCoordinates(row) ? "له لوكيشن" : "بدون لوكيشن"}، ${text(row.welcome_message).trim() ? "له رسالة قرب" : "بدون رسالة قرب"}${row.active === false ? "، غير نشط" : ""})`).join("، ")
        : "الفروع: ما أضاف فروع");
      const s = schedule.data as Row | null;
      const periods = Array.isArray(s?.periods) ? (s!.periods as Row[]) : [];
      lines.push(periods.length
        ? `تحديد فترات رسالة القرب: ${s?.enabled ? "مفعّل" : "موقف"} · ` + periods.map(period => `${text(period.start)}–${text(period.end)}: ${text(period.message)}`).join(" | ")
        : "تحديد فترات رسالة القرب: ما ضبط فترات");
      const front = text((offer.data as Row | null)?.offer).trim();
      lines.push(`العرض على وجه البطاقة: ${front || "ما فيه عرض"}`);
    }
    if (features.menu) lines.push(`أصناف المنيو الحالية: ${products.count ?? 0}`);
    if (draft && text((draft as Row).cafe_id) === brand.id && Array.isArray((draft as Row).items)) {
      const items = (draft as Row).items as Row[];
      const listing = items.map(item => `${text(item.category) || "المنيو"} | ${text(item.name)} | ${Number(item.price)}`).join("\n").slice(0, 6000);
      lines.push(`مسودة منيو بانتظار تأكيده فيها ${items.length} صنف (القسم | الاسم | السعر):\n${listing}`);
    }
    return lines.join("\n");
  }));
  return ["إعدادات حساب العميل الحالية (هو صاحب الحساب وتقدر تضبطها له مباشرة)", ...sections].join("\n\n");
}

/** A calm line for the owner. Nothing technical ever reaches the chat. */
function rpcFailure(error: { message?: string; code?: string } | null, fallback: string): Result {
  const message = text(error?.message);
  if (message.includes("AGENT_NOT_OWNER")) return fail(NOT_OWNER);
  if (message.includes("AGENT_MENU_MANAGED_ELSEWHERE")) return fail("منيو هذا الحساب يُدار من نظام ثاني، الفريق بيساعدك فيه");
  if (message.includes("AGENT_MENU_UNAVAILABLE")) return fail("المنيو غير مفعّل في باقة حسابك حالياً، الفريق بيساعدك فيه");
  if (error?.code === "40001" || /changed/i.test(message)) return fail("تغيّرت البيانات أثناء الحفظ، أرسل طلبك مرة ثانية");
  return fail(fallback);
}

function pickBrand(brands: OwnedBrand[], wanted: string): OwnedBrand | null {
  if (brands.length === 1) return brands[0];
  const needle = wanted.trim().toLowerCase();
  if (!needle) return null;
  const matches = brands.filter(brand => {
    const name = brand.name.trim().toLowerCase();
    return Boolean(name) && (name.includes(needle) || needle.includes(name));
  });
  return matches.length === 1 ? matches[0] : null;
}

async function applyLoyalty(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  const stamps = setup.stamps_required;
  const reward = setup.reward_name.trim();
  const validity = setup.reward_validity_days;
  if (stamps > 0 && (!Number.isInteger(stamps) || stamps > 100)) return [fail("عدد الأختام لازم يكون رقم من 1 إلى 100")];
  if (reward && (reward.length < 2 || reward.length > 80)) return [fail("اسم المكافأة لازم يكون من حرفين إلى 80 حرف")];
  if (validity > 0 && (!Number.isInteger(validity) || validity > 365)) return [fail("صلاحية المكافأة لازم تكون من يوم إلى 365 يوم")];
  const discount = setup.reward_discount_percent;
  if (discount !== 0 && (!Number.isInteger(discount) || discount < 1 || discount > 100)) return [fail("نسبة الخصم لازم تكون رقم من 1 إلى 100")];
  const terms = setup.reward_terms.replace(/[ \t]+/gu, " ").trim();
  if ([...terms].length > 500) return [fail("تفاصيل وشروط المكافأة حدها 500 حرف، اختصرها")];
  const shape = setup.stamp_shape === "unchanged" ? "" : setup.stamp_shape;
  // The shape asked for is set exactly, or refused with what is available: never replaced by another
  if (shape && !allowedStampShapes(brand.category).includes(shape)) return [fail(`شكل ${STAMP_SHAPES[shape] ?? shape} غير متاح لهذا الحساب، المتاح: ${allowedStampShapes(brand.category).map(key => STAMP_SHAPES[key]).join("، ")}`)];

  const [program, experience] = await Promise.all([
    db.from("cafe_loyalty_programs").select("*").eq("cafe_id", brand.id).maybeSingle(),
    db.from("cafe_loyalty_experience").select("reward_validity_days,reward_kind,reward_discount_percent,nearby_message,branch_latitude,branch_longitude").eq("cafe_id", brand.id).maybeSingle(),
  ]);
  if (program.error || experience.error) return [fail("ما قدرنا نقرأ إعدادات الولاء الحالية، بنراجعها مع الفريق")];
  const p = program.data as Row | null;
  if (!p) return [fail("برنامج الولاء غير مهيأ في الحساب، بنراجعه مع الفريق")];
  const x = experience.data as Row | null;
  // On a points card the stamps and their reward are not what the customer collects: nothing here is changed quietly.
  if (p.points_mode === "points" && (stamps > 0 || reward || discount > 0 || shape)) return [fail("حسابك على نظام النقاط، وإعدادات الأختام ومكافأتها ما تنطبق عليه إلا إذا رجعت البطاقة لنظام الأختام")];
  // The final reward always comes after the discount's stamp, as on the rewards page.
  if (stamps > 0 && typeof p.stamp_milestone_at === "number" && stamps <= p.stamp_milestone_at) return [fail(`عندك خصم عند الختم ${p.stamp_milestone_at}، وعدد الأختام للمكافأة لازم يكون أكبر منه. غيّر ختم الخصم أو وقفه أول`)];
  // A percentage discount needs a name on the card: the one the owner gave, else a plain one.
  const rewardName = reward || (discount > 0 ? `خصم ${discount}٪` : "");

  const wasEnabled = p.enabled === true;
  const p_program = {
    enabled: wasEnabled || setup.enable_loyalty,
    cardTitle: text(p.card_title),
    cardSubtitle: text(p.card_subtitle),
    purchasesRequired: stamps > 0 ? stamps : Number(p.purchases_required),
    rewardProductId: rewardName ? null : (p.reward_product_id == null ? null : text(p.reward_product_id)),
    rewardName: rewardName || text(p.reward_name),
    stampLabel: text(p.stamp_label),
    terms: terms || text(p.terms),
    cardBackground: text(p.card_background),
    cardForeground: text(p.card_foreground),
    cardAccent: text(p.card_accent),
    appleWalletEnabled: p.apple_wallet_enabled === true,
    googleWalletEnabled: p.google_wallet_enabled === true,
    // Sent only when the shape changes: without this key the saved card design is kept as it is
    ...(shape ? { cardDesign: { ...(p.card_design && typeof p.card_design === "object" && !Array.isArray(p.card_design) ? p.card_design as Row : {}), stampStyle: shape } } : {}),
  };
  if (shape === "brand") {
    const logo = (await db.from("cafe_settings").select("logo_storage_path,logo_url").eq("cafe_id", brand.id).maybeSingle()).data as Row | null;
    if (!logo?.logo_storage_path && !logo?.logo_url) return [fail("شكل شعار العلامة يحتاج شعار محفوظ في الحساب، أرسل لنا الشعار أول")];
  }
  const currentKind = text(x?.reward_kind) || "custom";
  const p_experience = {
    rewardValidityDays: validity > 0 ? validity : Number(x?.reward_validity_days ?? defaultLoyaltyExperience.rewardValidityDays),
    // A discount the owner asked for makes the reward a discount; a new name alone makes it a reward of the owner's own.
    rewardKind: discount > 0 ? "discount" : reward ? "custom" : currentKind,
    rewardDiscountPercent: discount > 0 ? discount : reward || x?.reward_discount_percent == null ? null : Number(x.reward_discount_percent),
    nearbyMessage: text(x?.nearby_message).trim() || nearbyDefault(brand.category),
    latitude: x?.branch_latitude == null ? null : Number(x.branch_latitude),
    longitude: x?.branch_longitude == null ? null : Number(x.branch_longitude),
  };

  const saved = await db.rpc("agent_owner_set_loyalty", { p_cafe: brand.id, p_phone: phone, p_program, p_experience });
  if (saved.error) return [rpcFailure(saved.error, "ما قدرنا نحفظ إعدادات الولاء، بنراجعها مع الفريق")];
  const done: Result[] = [];
  if (stamps > 0) done.push(ok(`ضبطنا عدد الأختام للمكافأة على ${stamps}`));
  if (discount > 0) done.push(ok(`ضبطنا المكافأة خصم بنسبة ${discount}٪ على الفاتورة باسم: ${rewardName}`));
  else if (reward) done.push(ok(`ضبطنا المكافأة: ${reward}`));
  if (terms) done.push(ok("حفظنا تفاصيل وشروط المكافأة"));
  if (validity > 0) done.push(ok(`ضبطنا صلاحية المكافأة على ${validity} يوم`));
  if (shape) done.push(ok(`ضبطنا شكل الختم على ${STAMP_SHAPES[shape]}`));
  if (setup.enable_loyalty) done.push(ok(wasEnabled ? "برنامج الولاء مفعّل والتسجيل مفتوح" : "فعّلنا برنامج الولاء وفتحنا التسجيل"));
  return done;
}

/**
 * The brand's own proximity place: the «رابط قوقل ماب للفرع» field of the rewards page. A branch
 * carries its own place too, but an owner looks for it in that field, so the agent keeps it filled.
 * With `onlyIfEmpty` a place the owner already chose is never replaced.
 */
export async function setBrandNearbyLocation(brand: OwnedBrand, phone: string, coordinates: { lat: number; lng: number }, onlyIfEmpty = true): Promise<boolean> {
  const db = createAdminClient();
  const [program, experience] = await Promise.all([
    db.from("cafe_loyalty_programs").select("*").eq("cafe_id", brand.id).maybeSingle(),
    db.from("cafe_loyalty_experience").select("reward_validity_days,reward_kind,reward_discount_percent,nearby_message,branch_latitude,branch_longitude").eq("cafe_id", brand.id).maybeSingle(),
  ]);
  const p = program.data as Row | null;
  if (program.error || experience.error || !p) return false;
  const x = experience.data as Row | null;
  if (onlyIfEmpty && x?.branch_latitude != null && x?.branch_longitude != null) return false;
  const saved = await db.rpc("agent_owner_set_loyalty", {
    p_cafe: brand.id, p_phone: phone,
    p_program: {
      enabled: p.enabled === true, cardTitle: text(p.card_title), cardSubtitle: text(p.card_subtitle), purchasesRequired: Number(p.purchases_required),
      rewardProductId: p.reward_product_id == null ? null : text(p.reward_product_id), rewardName: text(p.reward_name), stampLabel: text(p.stamp_label),
      terms: text(p.terms), cardBackground: text(p.card_background), cardForeground: text(p.card_foreground), cardAccent: text(p.card_accent),
      appleWalletEnabled: p.apple_wallet_enabled === true, googleWalletEnabled: p.google_wallet_enabled === true,
    },
    p_experience: {
      rewardValidityDays: Number(x?.reward_validity_days ?? defaultLoyaltyExperience.rewardValidityDays), rewardKind: text(x?.reward_kind) || "custom",
      rewardDiscountPercent: x?.reward_discount_percent == null ? null : Number(x.reward_discount_percent),
      nearbyMessage: text(x?.nearby_message).trim() || nearbyDefault(brand.category), latitude: coordinates.lat, longitude: coordinates.lng,
    },
  });
  return !saved.error;
}

/** «رابط قوقل ماب للفرع» on the rewards page must never stay empty after the agent sets an account up:
 * it is taken from the first branch that has a place, else from the location the owner sent when the account was opened. */
export async function ensureBrandNearbyLocation(brand: OwnedBrand, phone: string): Promise<boolean> {
  const db = createAdminClient();
  const experience = await db.from("cafe_loyalty_experience").select("branch_latitude,branch_longitude").eq("cafe_id", brand.id).maybeSingle();
  const x = experience.data as Row | null;
  if (experience.error || (x?.branch_latitude != null && x?.branch_longitude != null)) return false;
  const branches = await db.from("branches").select("name,lat,lng").eq("cafe_id", brand.id).is("deleted_at", null).order("name", { ascending: true }).limit(50);
  const placed = ((branches.data ?? []) as Row[]).find(hasCoordinates);
  let coordinates = placed ? { lat: Number(placed.lat), lng: Number(placed.lng) } : null;
  if (!coordinates) {
    const draft = await db.from("whatsapp_agent_drafts").select("location").eq("cafe_id", brand.id).not("location", "is", null).limit(1).maybeSingle();
    const location = text((draft.data as Row | null)?.location).trim();
    coordinates = location ? await coordinatesOf(location) : null;
  }
  return coordinates ? setBrandNearbyLocation(brand, phone, coordinates) : false;
}

function plainCoordinates(value: string): { lat: number; lng: number } | null {
  const match = value.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,،]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const lat = Number(match[1]), lng = Number(match[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : null;
}

export async function coordinatesOf(location: string): Promise<{ lat: number; lng: number } | null> {
  const plain = plainCoordinates(location);
  if (plain) return plain;
  const link = findMapLink(location);
  if (!link) return null;
  const resolved = await resolveMapLink(link).catch(() => null);
  return resolved && resolved.lat !== null && resolved.lng !== null ? { lat: resolved.lat, lng: resolved.lng } : null;
}

async function applyBranches(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  const [existing, program] = await Promise.all([
    db.from("branches").select("id,name,address,lat,lng,welcome_message,active,loyalty_enabled,loyalty_logo,loyalty_banner,loyalty_background,loyalty_foreground,loyalty_accent,updated_at")
      .eq("cafe_id", brand.id).is("deleted_at", null),
    db.from("cafe_loyalty_programs").select("card_background,card_foreground,card_accent").eq("cafe_id", brand.id).maybeSingle(),
  ]);
  if (existing.error) return [fail("ما قدرنا نقرأ فروع الحساب، بنراجعها مع الفريق")];
  const rows = (existing.data ?? []) as Row[];
  const colours = program.data as Row | null;
  const colour = (value: unknown, fallback: string) => (HEX.test(text(value)) ? text(value) : fallback);
  const brandBackground = colour(colours?.card_background, "#171717");
  const brandForeground = colour(colours?.card_foreground, "#ffffff");
  const brandAccent = colour(colours?.card_accent, "#ff7900");

  const results: Result[] = [];
  let firstPlace: { lat: number; lng: number } | null = null;
  const handled = new Set<string>();
  for (const item of setup.branches.slice(0, 20)) {
    const name = item.name.trim() || (setup.branches.length === 1 ? "الفرع الرئيسي" : "");
    if (!name || name.length > 120) { results.push(fail("فيه فرع ما عرفنا اسمه، أرسل اسم كل فرع مع موقعه")); continue; }
    // The same branch named twice in one request is saved once.
    if (handled.has(name.toLowerCase())) continue;
    handled.add(name.toLowerCase());
    const address = item.address.trim();
    const nearby = item.nearby_message.trim();
    if (address.length > 300) { results.push(fail(`عنوان فرع ${name} طويل، اختصره`)); continue; }
    if (nearby.length > 240) { results.push(fail(`رسالة القرب لفرع ${name} طويلة، الحد 240 حرف`)); continue; }
    const current = rows.find(row => text(row.name).trim().toLowerCase() === name.toLowerCase()) ?? null;
    const location = item.location.trim();
    let coordinates = location ? await coordinatesOf(location) : null;
    // A branch that already has its place keeps it when the owner only changes its message.
    if (!coordinates && !location && current && hasCoordinates(current)) coordinates = { lat: Number(current.lat), lng: Number(current.lng) };
    if (!coordinates) { results.push(fail(`ما قدرنا نقرأ موقع فرع ${name} من الرابط، أرسله كمشاركة موقع من الواتساب`)); continue; }

    const p_input = current ? {
      id: text(current.id), expectedUpdatedAt: current.updated_at ?? null, name,
      address: address || text(current.address), latitude: coordinates.lat, longitude: coordinates.lng,
      nearbyMessage: nearby || text(current.welcome_message), active: current.active !== false, enabled: current.loyalty_enabled === true,
      logo: current.loyalty_logo ?? null, banner: current.loyalty_banner ?? null,
      background: colour(current.loyalty_background, brandBackground), foreground: colour(current.loyalty_foreground, brandForeground), accent: colour(current.loyalty_accent, brandAccent),
    } : {
      id: randomUUID(), expectedUpdatedAt: null, name, address, latitude: coordinates.lat, longitude: coordinates.lng,
      nearbyMessage: nearby, active: true, enabled: false, logo: null, banner: null,
      background: brandBackground, foreground: brandForeground, accent: brandAccent,
    };
    const saved = await db.rpc("agent_owner_save_branch", { p_cafe: brand.id, p_phone: phone, p_input });
    if (saved.error) { results.push(rpcFailure(saved.error, `ما قدرنا نحفظ فرع ${name}، بنراجعه مع الفريق`)); continue; }
    results.push(ok(`${current ? "حدّثنا" : "أضفنا"} فرع ${name} بموقعه${p_input.nearbyMessage ? " ورسالة القرب" : ""}`));
    firstPlace ??= coordinates;
  }
  // The rewards page shows the brand's own proximity place: fill it from the first branch when it is empty.
  if (firstPlace && await setBrandNearbyLocation(brand, phone, firstPlace).catch(() => false)) results.push(ok(NEARBY_PLACED));
  return results;
}

function clock(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours === 24 && minutes === 0) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

async function applyPeriods(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  const current = await db.from("loyalty_nearby_schedules").select("enabled,periods,revision").eq("cafe_id", brand.id).maybeSingle();
  if (current.error) return [fail("ما قدرنا نقرأ فترات رسالة القرب، بنراجعها مع الفريق")];
  const row = current.data as Row | null;
  const revision = Number(row?.revision ?? 0) || 0;

  if (setup.nearby_periods_mode === "off") {
    if (!row || row.enabled !== true) return [ok("تحديد فترات رسالة القرب موقف من الأساس")];
    const saved = await db.rpc("agent_owner_save_nearby_schedule", { p_cafe: brand.id, p_phone: phone, p_enabled: false, p_periods: Array.isArray(row.periods) ? row.periods : [], p_revision: revision });
    return [saved.error ? rpcFailure(saved.error, "ما قدرنا نوقف فترات رسالة القرب، بنراجعها مع الفريق") : ok("وقفنا تحديد فترات رسالة القرب")];
  }

  if (!setup.nearby_periods.length) return [fail("أرسل لنا الفترات: من الساعة كم إلى كم ورسالة كل فترة")];
  if (setup.nearby_periods.length > MAX_NEARBY_PERIODS) return [fail(`الحد ${MAX_NEARBY_PERIODS} فترة في اليوم`)];
  const periods: NearbyPeriod[] = [];
  for (const period of setup.nearby_periods) {
    const start = clock(period.start), end = clock(period.end);
    if (!start || !end) return [fail("وقت الفترة غير واضح، اكتبه بالساعة مثل 06:00 إلى 12:00")];
    periods.push({ id: randomUUID(), start, end, message: period.message.trim() });
  }
  const checked = nearbyScheduleSchema.safeParse({ enabled: true, revision, periods });
  if (!checked.success) return [fail(checked.error.issues[0]?.message || "الفترات غير صحيحة، راجع الأوقات والرسائل")];
  const saved = await db.rpc("agent_owner_save_nearby_schedule", { p_cafe: brand.id, p_phone: phone, p_enabled: true, p_periods: checked.data.periods, p_revision: revision });
  if (saved.error) return [rpcFailure(saved.error, "ما قدرنا نحفظ فترات رسالة القرب، بنراجعها مع الفريق")];
  return [ok(`ضبطنا ${periods.length} ${periods.length === 1 ? "فترة" : "فترات"} لرسالة القرب بتوقيت السعودية`)];
}

const POINTS_FAILED = "ما قدرنا نحفظ نظام بطاقة الولاء، بنراجعه مع الفريق";
const CYCLE_FAILED = "ما قدرنا نحفظ الخصم أثناء جمع الأختام، بنراجعه مع الفريق";
const LOYALTY_DENIED = "خدمة الولاء غير متاحة لحسابك حالياً، الفريق بيساعدك فيها";

/** An amount of money as the points settings accept it: 0.01 to 1,000,000 with two decimals at most. */
const isPointsMoney = (value: number) => Number.isFinite(value) && value >= 0.01 && value <= 1_000_000 && Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
const isWholeBetween = (value: number, max: number) => Number.isInteger(value) && value >= 1 && value <= max;
const plainAmount = (value: number) => String(Math.round(value * 100) / 100);

function wantsCardSystem(setup: AgentSetup) {
  return setup.card_system !== "unchanged" || setup.points_rate_amount !== 0 || setup.points_rate_points !== 0 || setup.points_redemption !== "unchanged"
    || setup.points_stages.length > 0 || setup.points_credit_value !== 0 || setup.points_credit_min !== 0 || setup.points_credit_max !== 0;
}

/** The pages that show the card's system read it again after a change, as after a save from the dashboard. */
function refreshLoyaltyPages() {
  try { revalidatePath("/dashboard/loyalty"); revalidatePath("/loyalty/[slug]", "page"); revalidatePath("/cashier"); } catch { /* The pages read the program live; the cache is only a shortcut */ }
}

function loyaltySaveFailure(error: { message?: string; code?: string } | null, fallback: string): Result {
  const message = text(error?.message);
  if (message.includes("AGENT_NOT_OWNER")) return fail(NOT_OWNER);
  // The dashboard changed the same settings between the read and the save: nothing was overwritten.
  if (error?.code === "PT409" || error?.code === "40001" || /changed|reload/i.test(message)) return fail("تغيّرت إعدادات البطاقة من لوحة التحكم أثناء الحفظ، أرسل طلبك مرة ثانية");
  if (error?.code === "42501") return fail(LOYALTY_DENIED);
  return fail(fallback);
}

/**
 * «نظام بطاقة الولاء» of the rewards page: stamps or points, the points rate and how points are redeemed.
 * The same rules as the dashboard's own save (app/actions/coffee-points-program.ts), through the owner's own
 * function. The program read here travels with the request, so a change made meanwhile is refused, never overwritten.
 * A move from stamps to points needs its rate and its way of redemption in the same request: nothing is taken
 * from defaults the owner never stated.
 */
async function applyCardSystem(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  const current = await db.from("cafe_loyalty_programs").select("points_mode,points_rate_sar,points_rate_quantity,points_milestones,points_credit").eq("cafe_id", brand.id).maybeSingle();
  if (current.error) return [fail("ما قدرنا نقرأ نظام البطاقة الحالي، بنراجعه مع الفريق")];
  const row = current.data as Row | null;
  if (!row) return [fail("برنامج الولاء غير مهيأ في الحساب، بنراجعه مع الفريق")];
  const wasPoints = row.points_mode === "points";
  const savedCredit = row.points_credit && typeof row.points_credit === "object" && !Array.isArray(row.points_credit) ? row.points_credit as Row : null;
  // Exactly what the owner's save compares with: the saved program, with its credit only when it has one.
  const p_expected = { mode: row.points_mode, rateSar: Number(row.points_rate_sar), rateQuantity: Number(row.points_rate_quantity), milestones: row.points_milestones, ...(savedCredit ? { credit: savedCredit } : {}) };
  const save = (mode: "stamps" | "points", rate: number, quantity: number, milestones: unknown, credit: unknown) => db.rpc("agent_owner_save_points_program", {
    p_cafe: brand.id, p_phone: phone, p_mode: mode, p_rate_sar: rate, p_rate_quantity: quantity, p_milestones: milestones, p_credit: credit, p_expected,
  });

  const givesCredit = setup.points_credit_value !== 0 || setup.points_credit_min !== 0 || setup.points_credit_max !== 0;
  const givesPoints = setup.points_rate_amount !== 0 || setup.points_rate_points !== 0 || setup.points_redemption !== "unchanged" || setup.points_stages.length > 0 || givesCredit;
  if (setup.card_system === "stamps") {
    if (givesPoints) return [fail("وصلنا طلب الرجوع لنظام الأختام ومعه إعدادات نقاط. وضح لنا أي نظام تبي للبطاقة")];
    if (!wasPoints) return [ok("بطاقة الولاء على نظام الأختام من قبل")];
    // Only the system changes: the points settings stay saved as they are, as the dashboard keeps them.
    const back = await save("stamps", Number(row.points_rate_sar), Number(row.points_rate_quantity), row.points_milestones, savedCredit);
    if (back.error) return [loyaltySaveFailure(back.error, POINTS_FAILED)];
    refreshLoyaltyPages();
    return [ok("رجعنا بطاقة الولاء لنظام الأختام")];
  }
  if (setup.card_system === "unchanged" && !wasPoints) return [fail("حسابك على نظام الأختام. عشان نضبط النقاط لازم تتحول البطاقة لنظام النقاط، أكد لنا التحويل")];

  const rateAmount = setup.points_rate_amount, ratePoints = setup.points_rate_points;
  if (rateAmount !== 0 && !isPointsMoney(rateAmount)) return [fail("مبلغ تسعيرة النقاط لازم يكون من 0.01 إلى 1,000,000 وبكسرين عشريين بالكثير")];
  if (ratePoints !== 0 && !isWholeBetween(ratePoints, 1_000_000)) return [fail("عدد النقاط في التسعيرة لازم يكون رقم صحيح من 1 إلى 1,000,000")];
  const redemption = setup.points_redemption !== "unchanged" ? setup.points_redemption : setup.points_stages.length ? "stages" : givesCredit ? "invoice_credit" : "unchanged";
  if (!wasPoints) {
    if (rateAmount === 0 || ratePoints === 0) return [fail("عشان نحول البطاقة لنظام النقاط نحتاج تسعيرة النقاط: كل كم من المبلغ يعطي كم نقطة")];
    if (redemption === "unchanged") return [fail("عشان نحول البطاقة لنظام النقاط نحتاج طريقة استبدال النقاط: مكافآت محددة كل وحدة بنقاطها، أو خصم من الفاتورة")];
  }
  const rate = rateAmount !== 0 ? Math.round(rateAmount * 100) / 100 : Number(row.points_rate_sar);
  const quantity = ratePoints !== 0 ? ratePoints : Number(row.points_rate_quantity);

  let milestones: unknown = row.points_milestones;
  let credit: Row | null = savedCredit;
  let stages: { points: number; reward: string }[] = [];
  if (redemption === "stages") {
    if (!setup.points_stages.length) return [fail("أرسل لنا المكافآت المحددة: كل مكافأة بكم نقطة")];
    if (setup.points_stages.length > 20) return [fail("مراحل المكافآت حدها 20 مرحلة")];
    for (const stage of setup.points_stages) {
      const reward = stage.reward.replace(/\s+/gu, " ").trim();
      if (!isWholeBetween(stage.points, 1_000_000_000) || !reward || reward.length > 100) return [fail("كل مرحلة تحتاج عدد نقاط صحيح واسم مكافأة حتى 100 حرف، راجعها وأرسلها من جديد")];
      stages.push({ points: stage.points, reward });
    }
    stages = stages.sort((a, b) => a.points - b.points);
    if (stages.some((stage, index) => index > 0 && stage.points <= stages[index - 1].points)) return [fail("كل مرحلة من مراحل المكافآت لازم يكون لها عدد نقاط مختلف، من الأقل للأعلى")];
    milestones = stages;
    credit = null;
  } else if (redemption === "invoice_credit") {
    const value = setup.points_credit_value !== 0 ? setup.points_credit_value : Number(savedCredit?.valueSar ?? 0);
    const least = setup.points_credit_min !== 0 ? setup.points_credit_min : Number(savedCredit?.minPoints ?? 0);
    const most = setup.points_credit_max !== 0 ? setup.points_credit_max : Number(savedCredit?.maxPoints ?? 0);
    if (!value || !least || !most) return [fail("خصم الفاتورة يحتاج ثلاث أرقام: قيمة النقطة عند الصرف، وأقل عدد نقاط في عملية الصرف، وأعلى عدد")];
    if (!isPointsMoney(value)) return [fail("قيمة النقطة عند الصرف لازم تكون من 0.01 إلى 1,000,000 وبكسرين عشريين بالكثير")];
    if (!isWholeBetween(least, 1_000_000_000) || !isWholeBetween(most, 1_000_000_000) || most < least) return [fail("أقل وأعلى عدد نقاط في عملية الصرف لازم تكون أرقام صحيحة، والأعلى ما يكون أقل من الأقل")];
    credit = { valueSar: Math.round(value * 100) / 100, minPoints: least, maxPoints: most };
  }
  // The dashboard's own rule: a points card redeems through at least one stage or through invoice credit.
  if (!credit && !(Array.isArray(milestones) && milestones.length)) return [fail("نظام النقاط يحتاج طريقة استبدال: مكافأة محددة وحدة على الأقل، أو خصم من الفاتورة")];

  const saved = await save("points", rate, quantity, milestones, credit);
  if (saved.error) return [loyaltySaveFailure(saved.error, POINTS_FAILED)];
  refreshLoyaltyPages();
  const done: Result[] = [];
  if (!wasPoints) done.push(ok("حولنا بطاقة الولاء لنظام النقاط"));
  if (!wasPoints || rateAmount !== 0 || ratePoints !== 0) done.push(ok(`ضبطنا تسعيرة النقاط: كل ${plainAmount(rate)} بعملة حسابك تعطي ${quantity} نقطة`));
  if (redemption === "stages") done.push(ok(`ضبطنا مكافآت النقاط: ${stages.map(stage => `${stage.points} نقطة = ${stage.reward}`).join("، ")}`));
  if (redemption === "invoice_credit" && credit) done.push(ok(`ضبطنا استبدال النقاط خصم من الفاتورة: قيمة النقطة عند الصرف ${plainAmount(Number(credit.valueSar))} بعملة حسابك، ومن ${Number(credit.minPoints)} إلى ${Number(credit.maxPoints)} نقطة في عملية الصرف`));
  if (!done.length) done.push(ok("إعدادات النقاط مثل ما هي من قبل"));
  return done;
}

/**
 * «خصم أثناء جمع الأختام» of the rewards page, by the same rules as app/actions/stamp-milestone.ts: stamps only,
 * a stamp before the final reward and a percentage from 1 to 100. `upcomingStamps` is a lower stamp count the
 * same request is about to save, so the discount's stamp is checked against the count the card ends up with.
 */
async function applyCycleDiscount(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup, upcomingStamps = 0): Promise<Result[]> {
  const current = await db.from("cafe_loyalty_programs").select("points_mode,purchases_required,stamp_milestone_at,stamp_milestone_percent").eq("cafe_id", brand.id).maybeSingle();
  if (current.error) return [fail("ما قدرنا نقرأ إعدادات الخصم الحالية، بنراجعها مع الفريق")];
  const row = current.data as Row | null;
  if (!row) return [fail("برنامج الولاء غير مهيأ في الحساب، بنراجعه مع الفريق")];
  const active = typeof row.stamp_milestone_at === "number" && typeof row.stamp_milestone_percent === "number";
  if (setup.cycle_discount_mode === "off") {
    if (!active) return [ok("الخصم أثناء جمع الأختام موقف من الأساس")];
    const stopped = await db.rpc("agent_owner_set_stamp_milestone", { p_cafe: brand.id, p_phone: phone, p_stamp: null, p_percent: null });
    if (stopped.error) return [loyaltySaveFailure(stopped.error, CYCLE_FAILED)];
    refreshLoyaltyPages();
    return [ok("وقفنا الخصم أثناء جمع الأختام")];
  }
  if (row.points_mode !== "stamps") return [fail("الخصم أثناء جمع الأختام يشتغل مع نظام الأختام بس، وحسابك على نظام النقاط")];
  const required = Math.min(Number(row.purchases_required), upcomingStamps > 0 ? upcomingStamps : Number(row.purchases_required));
  if (!(required >= 2)) return [fail("الخصم أثناء جمع الأختام يحتاج بطاقة من ختمين أو أكثر")];
  const stamp = setup.cycle_discount_stamp !== 0 ? setup.cycle_discount_stamp : active ? Number(row.stamp_milestone_at) : 0;
  const percent = setup.cycle_discount_percent !== 0 ? setup.cycle_discount_percent : active ? Number(row.stamp_milestone_percent) : 0;
  if (!stamp || !percent) return [fail("الخصم أثناء جمع الأختام يحتاج رقمين: رقم الختم اللي يعطي الخصم، ونسبة الخصم")];
  if (!Number.isInteger(stamp) || stamp < 1 || stamp > required - 1) return [fail(`رقم ختم الخصم لازم يكون من 1 إلى ${required - 1} لأن المكافأة النهائية عند الختم ${required}`)];
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) return [fail("نسبة الخصم لازم تكون رقم من 1 إلى 100")];
  const saved = await db.rpc("agent_owner_set_stamp_milestone", { p_cafe: brand.id, p_phone: phone, p_stamp: stamp, p_percent: percent });
  if (saved.error) return [loyaltySaveFailure(saved.error, CYCLE_FAILED)];
  refreshLoyaltyPages();
  return [ok(`ضبطنا خصم ${percent}٪ عند الختم ${stamp}، ياخذه العميل مرة وحدة في كل دورة أختام`)];
}

const INTERVAL_FAILED = "ما قدرنا نحفظ المدة بين الأختام، بنراجعها مع الفريق";
const DAYS_FAILED = "ما قدرنا نحفظ أيام الختم، بنراجعها مع الفريق";
const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

/** «أيام الختم»: the weekdays on which a stamp is added. all, or every day chosen, allows every day again. */
async function applyStampDays(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  const days = setup.stamp_days_mode === "all" ? [] : [...new Set(setup.stamp_days)].sort((a, b) => a - b);
  if (setup.stamp_days_mode === "set" && (!days.length || days.some(day => !Number.isInteger(day) || day < 0 || day > 6))) return [fail("حدد لي الأيام اللي تبي الختم فيها من الأحد إلى السبت")];
  const saved = await db.rpc("agent_owner_set_stamp_days", { p_cafe: brand.id, p_phone: phone, p_days: days });
  if (saved.error) return [rpcFailure(saved.error, DAYS_FAILED)];
  const kept = ((saved.data as { days?: number[] | null } | null)?.days) ?? null;
  return [ok(kept ? `ضبطنا الختم يكون بس أيام ${kept.map(day => DAY_NAMES[day]).join(" و")}، وباقي الأيام يرفض الكاشير الختم` : "رجعنا الختم متاح كل أيام الأسبوع")];
}

/** Minutes a card waits between two stamps. -1 returns to the platform's default. */
async function applyStampInterval(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  const minutes = setup.stamp_interval_minutes;
  const reset = minutes < 0;
  if (!reset && (!Number.isInteger(minutes) || minutes > 1440)) return [fail("المدة بين الأختام لازم تكون بالدقائق من 1 إلى 1440 يعني يوم كامل")];
  const saved = await db.rpc("agent_owner_set_stamp_interval", { p_cafe: brand.id, p_phone: phone, p_minutes: reset ? null : minutes });
  if (saved.error) {
    if (text(saved.error.message).includes("AGENT_INTERVAL_FIXED")) return [fail("المدة بين الأختام في حسابك مضبوطة من الفريق، بنراجعها معك")];
    return [rpcFailure(saved.error, INTERVAL_FAILED)];
  }
  return [ok(reset ? "رجعنا المدة بين الأختام للمعتاد" : `ضبطنا المدة بين الختم والختم لنفس البطاقة على ${minutes} دقيقة`)];
}

async function applyFrontOffer(db: Db, brand: OwnedBrand, phone: string, setup: AgentSetup): Promise<Result[]> {
  if (setup.front_offer_mode === "remove") {
    const removed = await db.rpc("agent_owner_save_front_offer", { p_cafe: brand.id, p_phone: phone, p_offer: "" });
    return [removed.error ? rpcFailure(removed.error, "ما قدرنا نشيل العرض من وجه البطاقة، بنراجعه مع الفريق") : ok("شلنا العرض من وجه البطاقة")];
  }
  const offer = setup.front_offer.replace(/\s+/gu, " ").trim();
  const length = [...offer].length;
  if (!length) return [fail("اكتب نص العرض اللي يطلع على وجه البطاقة")];
  if (length > 48) return [fail(`نص العرض على وجه البطاقة حده 48 حرف، والنص اللي وصلنا ${length} حرف`)];
  const saved = await db.rpc("agent_owner_save_front_offer", { p_cafe: brand.id, p_phone: phone, p_offer: offer });
  return [saved.error ? rpcFailure(saved.error, "ما قدرنا نحفظ العرض على وجه البطاقة، بنراجعه مع الفريق") : ok(`حطينا العرض على وجه البطاقة: ${offer}`)];
}

/** Clean items, or the reason the whole list is refused: a misread price is never dropped quietly. */
function cleanMenu(items: unknown): { items: MenuItem[] } | { error: string } {
  if (!Array.isArray(items) || !items.length) return { error: "ما وصلنا أصناف في المنيو، أرسله من جديد" };
  const seen = new Set<string>();
  const cleaned: MenuItem[] = [];
  for (const raw of items as Row[]) {
    const name = text(raw?.name).trim();
    const category = text(raw?.category).trim();
    const description = text(raw?.description).trim();
    const price = Number(raw?.price);
    if (!name || name.length > 160 || category.length > 80 || description.length > 600 || typeof raw?.price !== "number" || !Number.isFinite(price) || price < 0 || price > 1_000_000) {
      return { error: `في المنيو صنف ناقص الاسم أو السعر${name ? ` (${name.slice(0, 40)})` : ""}، راجعه وأرسله من جديد` };
    }
    const key = `${category.toLowerCase()}|${name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push({ category, name, price: Math.round(price * 100) / 100, description });
  }
  if (cleaned.length > 200) return { error: "المنيو أكثر من 200 صنف، أرسله على دفعات" };
  return { items: cleaned };
}

async function brandIdentity(db: Db, brand: OwnedBrand) {
  const [settings, identity] = await Promise.all([
    db.from("cafe_settings").select("logo_storage_path").eq("cafe_id", brand.id).maybeSingle(),
    db.from("cafe_custom_identity").select("palette").eq("cafe_id", brand.id).maybeSingle(),
  ]);
  let logo: Uint8Array | null = null;
  const path = text((settings.data as Row | null)?.logo_storage_path);
  if (path) {
    const file = await db.storage.from("cafe-logos").download(path);
    if (file.data) logo = new Uint8Array(await file.data.arrayBuffer());
  }
  const raw = (identity.data as Row | null)?.palette as Row | null | undefined;
  const palette = raw && HEX.test(text(raw.primary)) && HEX.test(text(raw.secondary)) && HEX.test(text(raw.text))
    ? { primary: text(raw.primary), secondary: text(raw.secondary), text: text(raw.text) } : null;
  return { logo, palette };
}

async function applyMenu(db: Db, chatId: string, brand: OwnedBrand, phone: string, setup: AgentSetup, files: SetupOutcome["files"]): Promise<Result[]> {
  if (setup.menu_mode === "draft") {
    const cleaned = cleanMenu(setup.menu_items);
    if ("error" in cleaned) return [fail(cleaned.error)];
    const stored = await db.from("whatsapp_agent_menu_drafts").upsert({ chat_id: chatId, cafe_id: brand.id, items: cleaned.items, updated_at: new Date().toISOString() }, { onConflict: "chat_id" });
    if (stored.error) return [fail("ما قدرنا نحفظ مسودة المنيو، أرسله مرة ثانية")];
    return [ok(`جهزنا مسودة المنيو فيها ${cleaned.items.length} صنف بانتظار تأكيدك`)];
  }

  let items: MenuItem[];
  if (setup.menu_items.length) {
    const cleaned = cleanMenu(setup.menu_items);
    if ("error" in cleaned) return [fail(cleaned.error)];
    items = cleaned.items;
  } else {
    const draft = await db.from("whatsapp_agent_menu_drafts").select("cafe_id,items").eq("chat_id", chatId).maybeSingle();
    const row = draft.data as Row | null;
    if (draft.error || !row || text(row.cafe_id) !== brand.id) return [fail("ما عندنا مسودة منيو محفوظة لحسابك، أرسل المنيو من جديد")];
    const cleaned = cleanMenu(row.items);
    if ("error" in cleaned) return [fail(cleaned.error)];
    items = cleaned.items;
  }

  const saved = await db.rpc("agent_owner_add_menu_items", { p_cafe: brand.id, p_phone: phone, p_items: items });
  if (saved.error) return [rpcFailure(saved.error, "ما قدرنا نضيف أصناف المنيو، بنراجعها مع الفريق")];
  await db.from("whatsapp_agent_menu_drafts").delete().eq("chat_id", chatId);
  const counts = (saved.data ?? {}) as Row;
  const added = Number(counts.added ?? 0), skipped = Number(counts.skipped ?? 0), categories = Number(counts.categories ?? 0);
  const line = added
    ? `أضفنا ${added} صنف ${categories ? `في ${categories} قسم جديد ` : ""}للمنيو${skipped ? ` وتركنا ${skipped} صنف موجود من قبل` : ""}`
    : "كل الأصناف موجودة من قبل في المنيو";

  try { revalidatePath(`/menu/${brand.slug}`); } catch { /* The page reads the menu live; the cache is only a shortcut */ }
  // A sheet that fails never undoes a menu that was saved.
  try {
    const identity = await brandIdentity(db, brand);
    const sheet = await renderLoyaltyPrintSheet({
      brandName: brand.name, logo: identity.logo, palette: identity.palette,
      enrollUrl: `https://barndaksa.com/menu/${encodeURIComponent(brand.slug)}`,
      texts: { headline: "المنيو صار في جوالك", scan: "امسح الباركود وتصفح المنيو", promise: "كل جديدنا يوصلك أول بأول", footer: "المنيو الإلكتروني من برندة" },
    });
    files.push({ bytes: new Uint8Array(sheet.png), name: "branda-menu-qr.png", mime: "image/png", caption: "" });
    files.push({ bytes: new Uint8Array(sheet.pdf), name: "branda-menu-qr-print.pdf", mime: "application/pdf", caption: "" });
  } catch { /* The owner still has the menu link */ }
  return [ok(line)];
}

const LOGO_FAILED = "ما قدرنا نحفظ اللوقو، بنراجعه مع الفريق";

/** The printable loyalty sheet in the brand's look, as two files for the chat. A sheet that fails is simply not sent. */
async function pushLoyaltySheet(db: Db, brand: OwnedBrand, phone: string, files: SetupOutcome["files"]) {
  if (!brand.slug || files.some(file => file.name === "branda-loyalty-qr.png")) return;
  try {
    const identity = await brandIdentity(db, brand);
    const sheet = await renderLoyaltyPrintSheet({ brandName: brand.name, logo: identity.logo, palette: identity.palette, enrollUrl: `https://barndaksa.com/loyalty/${encodeURIComponent(brand.slug)}?source=qr` });
    const caption = hasArabicDialect(customerOrigin(`${phone}@c.us`).country)
      ? "تصميم باركود الولاء بهوية محلك، جاهز للطباعة. حطه عند الموظف وعملاءك يمسحونه ويضيفون بطاقتهم لمحفظة جوالهم"
      : "Your loyalty QR design in your brand's look, ready to print. Place it at the cashier so your customers scan it and add their card to their phone wallet";
    files.push({ bytes: new Uint8Array(sheet.png), name: "branda-loyalty-qr.png", mime: "image/png", caption });
    files.push({ bytes: new Uint8Array(sheet.pdf), name: "branda-loyalty-qr-print.pdf", mime: "application/pdf", caption: "" });
  } catch { /* The owner still has the sheet in «دليل نظام الولاء» */ }
}

/**
 * Saves the logo the owner sent in the chat, prepared the same way as an upload in the brand's settings.
 * An account that is already active gets its printable loyalty sheet again, now with the logo; an account
 * that still waits gets it when it is activated.
 */
async function applyLogo(db: Db, chatId: string, brand: OwnedBrand, position: number, phone: string, sheetFiles: SetupOutcome["files"] | null): Promise<Result[]> {
  const { data: sent } = await db.from("whatsapp_agent_messages").select("media_url,media_mime")
    .eq("chat_id", chatId).eq("role", "customer").in("kind", ["image", "document"]).not("media_url", "is", null)
    .order("created_at", { ascending: false }).limit(20);
  const images = ((sent ?? []) as Row[]).filter(row => text(row.media_mime).startsWith("image/"));
  const source = text(images[Math.max(1, Math.trunc(position)) - 1]?.media_url);
  if (!source) return [fail("ما وصلتنا صورة اللوقو، أرسلها كصورة")];
  let prepared: Awaited<ReturnType<typeof prepareLoyaltyLogo>>;
  try { prepared = await prepareLoyaltyLogo(await downloadPrimaryMedia(source, 10 * 1024 * 1024)); }
  catch { return [fail("ما قدرنا نجهز اللوقو من الصورة آلياً، الفريق بيجهزه لك")]; }
  const marker = "base64,";
  const bytes = Buffer.from(prepared.dataUrl.slice(prepared.dataUrl.indexOf(marker) + marker.length), "base64");
  const path = `${brand.id}/logo/${randomUUID()}.webp`;
  const upload = await db.storage.from("cafe-logos").upload(path, bytes, { contentType: "image/webp", upsert: false });
  if (upload.error) return [fail(LOGO_FAILED)];
  const saved = await db.rpc("agent_apply_brand_logo", { p_cafe: brand.id, p_path: path, p_palette: prepared.palette });
  if (saved.error) return [fail(LOGO_FAILED)];
  try { revalidatePath(`/menu/${brand.slug}`); } catch { /* The pages read the identity live; the cache is only a shortcut */ }
  if (sheetFiles) {
    const waiting = await pendingSignups(phone);
    if (waiting && !waiting.some(row => row.cafeId === brand.id)) await pushLoyaltySheet(db, brand, phone, sheetFiles);
  }
  return [ok("حفظنا لوقو العلامة في الحساب")];
}

const ACTIVATION_FAILED = "ما قدرنا نفعّل الحساب الحين، فريق برندة بيفعّله لك";
const ACTIVATED = "فعّلنا الحساب وصار صاحبه يقدر يدخله";
/** The owner asked for activation: user's word of 2026-12-01, only the team activates a self-registered account. */
export const ACTIVATION_ASKED = "طلب تفعيل الحساب وصل لفريق برندة وبيتفعل قريب";

/**
 * Activates the owner's self-registered account. The account must still be waiting, the team must not
 * have held it, and the number and the shop's location must both be in served countries. Then the team
 * is told and the owner gets the printable loyalty sheet.
 */
async function applyActivation(db: Db, brand: OwnedBrand, phone: string, loyalty: boolean, locationCountry: string, files: SetupOutcome["files"]): Promise<Result[]> {
  const pending = await pendingSignups(phone);
  if (!pending) return [fail(ACTIVATION_FAILED)];
  const signup = pending.find(row => row.cafeId === brand.id);
  if (!signup) return [ok("الحساب مفعّل وصاحبه يقدر يدخله")];
  if (signup.hold) return [fail("تفعيل هذا الحساب عند فريق برندة وبيتواصلون معك")];
  const origin = customerOrigin(`${phone}@c.us`);
  if (!origin.servable || !isServedCountry(locationCountry)) return [fail("تفعيل الحساب يحتاج مراجعة فريق برندة وبيتواصلون معك")];
  const result = await activateSignup(brand.id, phone);
  if (result === "not_owner") return [fail(NOT_OWNER)];
  if (result === "active" || result === "existing") return [ok("الحساب مفعّل وصاحبه يقدر يدخله")];
  if (result !== "activated") return [fail(ACTIVATION_FAILED)];

  const [settings, experience, branches] = await Promise.all([
    db.from("cafe_settings").select("logo_storage_path,logo_url").eq("cafe_id", brand.id).maybeSingle(),
    db.from("cafe_loyalty_experience").select("branch_latitude,branch_longitude").eq("cafe_id", brand.id).maybeSingle(),
    db.from("branches").select("lat,lng").eq("cafe_id", brand.id).is("deleted_at", null).limit(20),
  ]);
  const logo = settings.data as Row | null;
  const place = experience.data as Row | null;
  const placed = (place?.branch_latitude != null && place?.branch_longitude != null) || ((branches.data ?? []) as Row[]).some(hasCoordinates);
  await sendFromPrimary(BRANDA_TEAM_CHAT_ID, [
    `✅ الوكيل فعّل حساب «${brand.name}» بعد التواصل مع صاحبه`,
    `الجوال: +${phone}`,
    `اللوقو: ${logo?.logo_storage_path || logo?.logo_url ? "محفوظ في الحساب" : "ما أرسله"}`,
    `لوكيشن المحل: ${placed ? "مضبوط في الحساب" : "ما أرسله"}`,
  ].join("\n")).catch(() => null);

  // A sheet that fails never undoes an activation.
  if (loyalty) await pushLoyaltySheet(db, brand, phone, files);
  return [ok(ACTIVATED)];
}

/**
 * Applies what the owner asked for. Each part stands alone: one failing never stops the others,
 * and every line is written for the owner to read. `locationCountry` is the country the agent read
 * from the shop's location, checked before an account is activated. `byTeam` is true when a member of Branda's
 * team asked, working on the brand's number: only then is a waiting account activated here.
 */
export async function applyOwnerSetup(chatId: string, phone: string, brands: OwnedBrand[], setup: AgentSetup, locationCountry = "", byTeam = false): Promise<SetupOutcome> {
  const outcome: SetupOutcome = { results: [], files: [] };
  if (!brands.length) { outcome.results.push(fail(NOT_OWNER)); return outcome; }
  const brand = pickBrand(brands, setup.brand);
  if (!brand) { outcome.results.push(fail("حدد لنا أي علامة تقصد")); return outcome; }

  const db = createAdminClient();
  const features = await brandFeatures(brand.id);
  const part = async (work: () => Promise<Result[]>, fallback: string) => {
    try { outcome.results.push(...await work()); } catch { outcome.results.push(fail(fallback)); }
  };
  const loyaltyOff = fail("خدمة الولاء غير مفعّلة في باقة حسابك حالياً، الفريق بيساعدك فيها");

  const wantsLoyalty = setup.stamps_required > 0 || Boolean(setup.reward_name.trim()) || setup.reward_validity_days > 0 || setup.enable_loyalty || setup.stamp_shape !== "unchanged"
    || setup.reward_discount_percent !== 0 || Boolean(setup.reward_terms.trim());
  const wantsBranches = setup.branches.length > 0;
  const wantsPeriods = setup.nearby_periods_mode !== "unchanged";
  const wantsOffer = setup.front_offer_mode !== "unchanged";
  const wantsInterval = setup.stamp_interval_minutes !== 0;
  const wantsDays = setup.stamp_days_mode !== "unchanged";
  const wantsCard = wantsCardSystem(setup);
  const wantsCycle = setup.cycle_discount_mode !== "unchanged";
  // First, so the card, the stamp shape and the printable sheet all carry the logo.
  if (setup.logo_image > 0) await part(() => applyLogo(db, chatId, brand, setup.logo_image, phone, features.loyalty && !setup.activate_account ? outcome.files : null), LOGO_FAILED);
  if ((wantsLoyalty || wantsBranches || wantsPeriods || wantsOffer || wantsInterval || wantsDays || wantsCard || wantsCycle) && !features.loyalty) {
    outcome.results.push(loyaltyOff);
  } else {
    // The card's system first: stamp settings and the discount are then checked against the system it ends up on.
    if (wantsCard) await part(() => applyCardSystem(db, brand, phone, setup), POINTS_FAILED);
    // The final reward stays after the discount's stamp at every step: a discount that is turned off, or a
    // stamp count that goes down, moves the discount before the stamps; otherwise the stamps go first.
    let cycleFirst = false;
    if (wantsCycle && wantsLoyalty && setup.stamps_required > 0) {
      const now = await db.from("cafe_loyalty_programs").select("purchases_required").eq("cafe_id", brand.id).maybeSingle();
      cycleFirst = setup.cycle_discount_mode === "off" || setup.stamps_required < Number((now.data as Row | null)?.purchases_required ?? 0);
    }
    if (wantsCycle && cycleFirst) await part(() => applyCycleDiscount(db, brand, phone, setup, setup.stamps_required), CYCLE_FAILED);
    if (wantsLoyalty) await part(() => applyLoyalty(db, brand, phone, setup), "ما قدرنا نحفظ إعدادات الولاء، بنراجعها مع الفريق");
    if (wantsCycle && !cycleFirst) await part(() => applyCycleDiscount(db, brand, phone, setup), CYCLE_FAILED);
    if (wantsBranches) await part(() => applyBranches(db, brand, phone, setup), "ما قدرنا نحفظ الفروع، بنراجعها مع الفريق");
    if (wantsPeriods) await part(() => applyPeriods(db, brand, phone, setup), "ما قدرنا نحفظ فترات رسالة القرب، بنراجعها مع الفريق");
    if (wantsInterval) await part(() => applyStampInterval(db, brand, phone, setup), INTERVAL_FAILED);
    if (wantsDays) await part(() => applyStampDays(db, brand, phone, setup), DAYS_FAILED);
    if (wantsOffer) await part(() => applyFrontOffer(db, brand, phone, setup), "ما قدرنا نحفظ العرض على وجه البطاقة، بنراجعه مع الفريق");
    // Whatever was set, the card's proximity place is filled when a branch or the opening location gives one.
    const placedBefore = outcome.results.some(result => result.line === NEARBY_PLACED);
    if (!placedBefore && features.loyalty && await ensureBrandNearbyLocation(brand, phone).catch(() => false)) outcome.results.push(ok(NEARBY_PLACED));
  }

  if (setup.menu_mode !== "none") {
    if (!features.menu) outcome.results.push(fail("المنيو غير مفعّل في باقة حسابك حالياً، الفريق بيساعدك فيه"));
    else if (features.finance || brand.slug === "khayal-aldeem" || brand.category === "butcher_shops") outcome.results.push(fail("منيو هذا الحساب يحتاج تجهيز خاص، الفريق بيساعدك فيه"));
    else await part(() => applyMenu(db, chatId, brand, phone, setup, outcome.files), "ما قدرنا نحفظ المنيو، بنراجعه مع الفريق");
  }

  if (wantsAccountTools(setup)) await part(() => applyAccountTools(brand, setup), "ما قدرنا نكمل الطلب الحين");

  // Last, so the owner signs in to an account that is already set up.
  // `byTeam`: a team member works on the brand's number and their word activates. An owner's own request waits for the team.
  if (setup.activate_account && byTeam) await part(() => applyActivation(db, brand, phone, features.loyalty, locationCountry, outcome.files), ACTIVATION_FAILED);
  else if (setup.activate_account) outcome.results.push(ok(ACTIVATION_ASKED));
  outcome.activated = outcome.results.some(result => result.ok && result.line === ACTIVATED);

  if (!outcome.results.length) outcome.results.push(fail("ما وصلنا شي واضح نضبطه، وضح لنا المطلوب"));
  return outcome;
}

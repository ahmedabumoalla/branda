import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requestBrandPasswordDelivery } from "@/lib/data/brand-password-delivery";
import { sendBrandOwnerWelcomeAs } from "@/lib/data/admin-brand-onboarding";
import { teamAdminId } from "@/lib/whatsapp/agent/drafts";
import type { AgentSetup } from "@/lib/whatsapp/agent/brain";

/**
 * User's word of 2026-12-08 («الوكيل ... انت تقدر تسويه نفذه وخل الوكيل يكمل، لا يحول لي استفسار الا الاشياء اللي انت
 * وهو ما قدرتوا تحلوها»), built into the agent's own answer by his choice so no second model call is paid: card colours,
 * the first language, a branch added by mistake, a new owner password and a service switch. Each runs only from
 * `applyOwnerSetup`, after the sign-in phone was verified as the brand's owner, and uses the same writes as the dashboard.
 */

type Brand = { id: string; name: string; slug: string; category: string };
type Result = { ok: boolean; line: string };
const ok = (line: string): Result => ({ ok: true, line });
const fail = (line: string): Result => ({ ok: false, line });
const HEX = /^#[0-9a-fA-F]{6}$/;
export const ACCOUNT_LANGUAGES: Record<string, string> = { ar: "العربية", en: "الإنجليزية", nb: "النرويجية", nl: "الهولندية" };

/** The plain-text fields of the agent's setup, read leniently: the schema had to stay small (provider grammar limit) */
type Wanted = { colors: string[] | null; language: string | null; branch: string; login: boolean; service: "menu_on" | "menu_off" | "loyalty_on" | null };
function readWanted(setup: AgentSetup): Wanted {
  const colors = setup.card_colors.match(/#[0-9a-fA-F]{6}/g);
  const language = setup.language.trim().toLowerCase().match(/^(ar|en|nb|nl)$/)?.[1] ?? null;
  const action = setup.account_action.toLowerCase();
  const service = action.match(/menu_off|menu_on|loyalty_on/)?.[0] as Wanted["service"] | undefined;
  return { colors: colors && colors.length >= 3 ? colors.slice(0, 3) : null, language, branch: setup.remove_branch.trim(), login: /login/.test(action), service: service ?? null };
}

export function wantsAccountTools(setup: AgentSetup) {
  const wanted = readWanted(setup);
  return Boolean(wanted.colors || wanted.language || wanted.branch || wanted.login || wanted.service || /#[0-9a-f]{6}/i.test(setup.card_colors));
}

function refreshBrand(slug: string) {
  try {
    revalidatePath("/dashboard", "layout");
    revalidatePath(`/loyalty/${slug}`);
    revalidatePath(`/menu/${slug}`);
    revalidatePath(`/c/${slug}`, "layout");
  } catch { /* outside a request the pages refresh on their own */ }
}

async function freeMonth(brandId: string) {
  const { data } = await createAdminClient().from("subscriptions").select("status").eq("cafe_id", brandId).in("status", ["active", "trialing"]);
  const statuses = (data ?? []).map(row => String(row.status));
  return { trial: statuses.length > 0 && statuses.every(status => status === "trialing"), any: statuses.length > 0 };
}

/** Lines for the agent's account section: what these tools change, as it is now */
export async function accountToolsLines(brand: Brand): Promise<string[]> {
  const db = createAdminClient();
  const [identity, cafe, plan] = await Promise.all([
    db.from("cafe_custom_identity").select("palette").eq("cafe_id", brand.id).maybeSingle(),
    db.from("cafes").select("default_language").eq("id", brand.id).maybeSingle(),
    freeMonth(brand.id),
  ]);
  const palette = (identity.data?.palette ?? {}) as Record<string, unknown>;
  const language = String(cafe.data?.default_language ?? "ar");
  return [
    `ألوان البطاقة الحالية: الخلفية ${String(palette.primary ?? "الافتراضي")} · اللون الثاني ${String(palette.secondary ?? "الافتراضي")} · الكتابة ${String(palette.text ?? "الافتراضي")}`,
    `لغة الحساب الأولى: ${ACCOUNT_LANGUAGES[language] ?? language}`,
    `الحساب في الشهر المجاني: ${plan.trial ? "نعم" : plan.any ? "لا، اشتراكه مدفوع" : "لا، ما له اشتراك ساري"}`,
  ];
}

async function setCardColors(brand: Brand, picked: string[] | null): Promise<Result> {
  const colors = { primary: picked?.[0] ?? "", secondary: picked?.[1] ?? "", text: picked?.[2] ?? "" };
  if (!HEX.test(colors.primary) || !HEX.test(colors.secondary) || !HEX.test(colors.text)) return fail("ما قدرنا نحدد ألوان البطاقة بدقة، وضح لنا الألوان");
  const db = createAdminClient();
  const current = await db.from("cafe_custom_identity").select("palette").eq("cafe_id", brand.id).maybeSingle();
  if (current.error) return fail("ما قدرنا نحفظ ألوان البطاقة");
  // The card and the wallet read these three keys; a trigger on this table queues the wallet update of every card
  const saved = current.data
    ? await db.from("cafe_custom_identity").update({ palette: { ...((current.data.palette ?? {}) as Record<string, unknown>), ...colors, autoLogo: false } }).eq("cafe_id", brand.id)
    : await db.from("cafe_custom_identity").insert({ cafe_id: brand.id, palette: { ...colors, autoLogo: false } });
  if (saved.error) return fail("ما قدرنا نحفظ ألوان البطاقة");
  refreshBrand(brand.slug);
  return ok("غيرنا ألوان بطاقة الولاء، وتتحدث في بطاقات عملائك خلال دقائق");
}

async function setLanguage(brand: Brand, language: string): Promise<Result> {
  if (!ACCOUNT_LANGUAGES[language]) return fail("هذي اللغة مو متاحة الحين");
  const saved = await createAdminClient().from("cafes").update({ default_language: language }).eq("id", brand.id).is("deleted_at", null);
  if (saved.error) return fail("ما قدرنا نغير لغة الحساب");
  refreshBrand(brand.slug);
  return ok(`صارت لغة الحساب الأولى ${ACCOUNT_LANGUAGES[language]}`);
}

async function removeBranch(brand: Brand, wanted: string): Promise<Result> {
  const db = createAdminClient();
  const { data, error } = await db.from("branches").select("id,name,active").eq("cafe_id", brand.id).is("deleted_at", null).limit(50);
  if (error) return fail("ما قدرنا نحذف الفرع");
  const rows = data ?? [];
  const name = wanted.trim();
  const target = rows.find(row => String(row.name).trim() === name) ?? null;
  if (!target) return fail(`ما لقينا فرع باسم «${name}»`);
  if (!rows.some(row => row.id !== target.id && row.active !== false)) return fail("ما نقدر نحذف آخر فرع نشط في الحساب");
  // The dashboard's own soft delete; the branch trigger refreshes the wallet locations
  const saved = await db.from("branches").update({ deleted_at: new Date().toISOString(), active: false }).eq("id", target.id).eq("cafe_id", brand.id);
  if (saved.error) return fail("ما قدرنا نحذف الفرع");
  refreshBrand(brand.slug);
  return ok(`حذفنا فرع «${target.name}»`);
}

async function resendLogin(brand: Brand): Promise<Result> {
  const actor = await teamAdminId().catch(() => null);
  if (!actor) return fail("ما قدرنا نرسل بيانات الدخول من هنا");
  try {
    await requestBrandPasswordDelivery(brand.id, randomUUID(), actor);
    return ok("أرسلنا لك كلمة مرور جديدة على واتساب رقم دخولك، توصلك خلال دقائق");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // The first login message never left: send that one instead of a new password
    if (message.includes("بيانات الدخول الأولى")) {
      try {
        await sendBrandOwnerWelcomeAs(actor, brand.id, true);
        return ok("أرسلنا لك بيانات الدخول على واتساب رقم دخولك");
      } catch { return fail("ما قدرنا نرسل بيانات الدخول الحين"); }
    }
    if (message.includes("قيد التنفيذ")) return ok("كلمة المرور الجديدة في الطريق لك على واتساب رقم دخولك");
    return fail("ما قدرنا نرسل بيانات الدخول الحين");
  }
}

async function setService(brand: Brand, service: NonNullable<Wanted["service"]>): Promise<Result> {
  const feature = service === "loyalty_on" ? "loyalty" : "menu";
  const enabled = service !== "menu_off";
  // A new service outside the free month is a subscription matter: the team decides
  if (enabled && !(await freeMonth(brand.id)).trial) return fail("تشغيل خدمة جديدة يحتاج اشتراك، الفريق بيتواصل معك فيه");
  const actor = await teamAdminId().catch(() => null);
  const saved = await createAdminClient().from("brand_feature_overrides").upsert({ cafe_id: brand.id, feature_id: feature, enabled, updated_by: actor }, { onConflict: "cafe_id,feature_id" });
  if (saved.error) return fail("ما قدرنا نغير خدمات الحساب");
  refreshBrand(brand.slug);
  const label = feature === "loyalty" ? "بطاقة الولاء" : brand.category === "hair_salons" ? "صفحة الصالون" : "المنيو";
  return ok(enabled ? `شغلنا خدمة ${label} في حسابك` : `أوقفنا خدمة ${label} من حسابك`);
}

export async function applyAccountTools(brand: Brand, setup: AgentSetup): Promise<Result[]> {
  const results: Result[] = [];
  const run = async (work: () => Promise<Result>, fallback: string) => {
    try { results.push(await work()); } catch { results.push(fail(fallback)); }
  };
  const wanted = readWanted(setup);
  if (wanted.colors || /#[0-9a-f]{6}/i.test(setup.card_colors)) await run(() => setCardColors(brand, wanted.colors), "ما قدرنا نحفظ ألوان البطاقة");
  if (wanted.language) await run(() => setLanguage(brand, wanted.language!), "ما قدرنا نغير لغة الحساب");
  if (wanted.branch) await run(() => removeBranch(brand, wanted.branch), "ما قدرنا نحذف الفرع");
  if (wanted.service) await run(() => setService(brand, wanted.service!), "ما قدرنا نغير خدمات الحساب");
  if (wanted.login) await run(() => resendLogin(brand), "ما قدرنا نرسل بيانات الدخول الحين");
  return results;
}

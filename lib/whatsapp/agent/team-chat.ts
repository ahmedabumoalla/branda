import "server-only";
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { AVAILABLE_BUSINESS_CATEGORY_IDS, BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { accountPhone } from "@/lib/whatsapp/agent/dialect";
import { structuredCall } from "@/lib/whatsapp/agent/brain";
import { primaryChatHistory, primaryMessageText, sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { ownedBrands } from "@/lib/whatsapp/agent/owner-setup";
import { activityLabel, pendingSignups, steerSignup, type PendingSignup } from "@/lib/whatsapp/agent/signups";
import { approveDraft, draftCategoryLabel, draftHasCategory, nameNewActivity, rejectDraft, teamAdminId, type DraftRow } from "@/lib/whatsapp/agent/drafts";

/**
 * The team talks to the agent in its own chat. User's word of 2026-11-30: «خله يتكلم معي عادي على رقمي»,
 * after an instruction written under an agent's note got no answer. Whatever the team writes that is not an
 * answer to a quoted customer notice, a quoted registration notice or an account request is read here: the
 * agent always answers, carries out what it can (an account's activity, a waiting account, an account
 * request) and says plainly what it cannot. A message meant for a customer is still relayed, by the caller.
 */

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : String(value));
const clip = (value: string, limit: number) => (value.length > limit ? `${value.slice(0, limit)}…` : value);
const LISTED = BUSINESS_CATEGORIES.filter(category => (AVAILABLE_BUSINESS_CATEGORY_IDS as readonly string[]).includes(category.id));
const TEAM_PHONE = BRANDA_TEAM_CHAT_ID.replace(/@c\.us$/, "");

const Decision = z.object({
  reply: z.string(),
  action: z.enum(["none", "lookup", "set_category", "activate", "hold", "contact", "note", "approve_request", "reject_request", "relay"]),
  /** The account's sign-in phone, digits with the country code, copied from the data or the quoted message. */
  phone: z.string(),
  /** The brand's name when the phone carries more than one brand. */
  brand: z.string(),
  /** A brand's name to search for when its phone is not in the data. */
  lookup: z.string(),
  category: z.enum([...AVAILABLE_BUSINESS_CATEGORY_IDS, "other", "none"]),
  /** With "other": the new activity's name in the manager's own words. */
  custom_category: z.string(),
  note: z.string(),
});
type TeamDecision = z.infer<typeof Decision>;

const INSTRUCTIONS = `أنت مساعد فريق برندة، وتكلم الآن مدير منصة برندة في محادثة الفريق على واتساب. هو صاحب القرار، وأنت تنفذ له وتجاوبه مثل زميل يعتمد عليه

# أسلوبك
- رد عليه دائماً وباختصار: سطر إلى ثلاثة، بلهجة سعودية بيضاء، بدون رسميات ولا مقدمات، وبدون نقطة في آخر الجملة، ولا تستخدم كلمة «وش»
- جاوب من «بيانات المحادثة» اللي توصلك مع رسالته فقط. اللي مو مذكور فيها قل إنك ما تشوفه عندك، ولا تخمن ولا تخترع
- رسالته قد تكون رد على رسالة اقتبسها: اقرأ «الرسالة المقتبسة» وافهم منها أي حساب يقصد. وإذا ما اقتبس شي فكلامه يكمل آخر ما دار في المحادثة
- اللي يطلبه وتقدر تنفذه: نفذه مباشرة بدون ما تطلب منه تأكيد. اسأله سؤال واحد قصير فقط إذا ناقصك شي ما تقدر تنفذ بدونه، مثل أي حساب يقصد
- اللي يطلبه وما تقدر تنفذه من هنا: قل له بوضوح إنه مو متاح لك من المحادثة، واذكر أقرب شي تقدر تسويه أو إنه يتسوى من لوحة الإدارة. لا تقول إنك نفذت شي ما اخترت له إجراء

# الإجراءات (action)
اختر إجراء واحد في كل رد. النظام هو اللي ينفذ ويكتب له النتيجة، فمع أي إجراء غير none اترك reply فاضي
- none: كلام أو سؤال ما يحتاج تنفيذ. اكتب جوابك في reply
- lookup: يقصد حساب باسمه وما تلقى رقمه في البيانات. اكتب اسم العلامة في lookup، والنظام يبحث ويرجع لك النتيجة
- set_category: يحدد تصنيف نشاط حساب أو طلب حساب، أو يطلب تفعيل أو إضافة تصنيف جديد له. اكتب رقم الحساب في phone
  - إذا التصنيف اللي قاله واحد من «التصنيفات المتاحة» اختره في category
  - إذا كتب نشاط مو موجود في القائمة فهذا تصنيف جديد: اختر other واكتب اسم النشاط في custom_category كما كتبه هو بالضبط. لا تحوله لأقرب تصنيف من عندك
  - إذا قال «فعّله» أو «أضفه» أو «سوّه» بدون ما يسمي التصنيف، والنشاط مذكور في الرسالة المقتبسة أو في بيانات الحساب: اختر other واكتب ذاك النشاط في custom_category باختصار، حتى 80 حرف
- activate: يطلب تفعيل حساب ينتظر التفعيل الآن، أو يوافق عليه. موافقته مثل «موافق» أو «تمام» على تنبيه «تسجيل ذاتي جديد ينتظر تفعيل الحساب» أو «حساب ينتظر التفعيل» معناها فعّل ذاك الحساب. phone رقم الحساب من التنبيه
- hold: يطلب عدم مراسلة حساب ينتظر التفعيل وعدم تفعيله. phone رقم الحساب
- contact: يطلب صراحة التواصل مع صاحب حساب ينتظر التفعيل وتجهيز حسابه، مثل «تواصل معه» أو «كلمه». الموافقة وحدها مو طلب تواصل. phone رقم الحساب، وأي تعليمات إضافية في note
- note: تعليمات يبغاك تمشي عليها مع صاحب حساب ينتظر التفعيل، بدون ما تراسله الحين. phone رقم الحساب، والتعليمات في note بصياغة قصيرة كما قالها
- approve_request أو reject_request: يوافق على «طلب حساب» مفتوح أو يرفضه. phone رقم الطلب
- إذا كتب «موافق» وما اقتبس شي فهو يقصد آخر شي ينتظر قراره في المحادثة: تنبيه تسجيل جديد اختر له activate برقمه، وطلب حساب اختر له approve_request. وإذا فيه أكثر من واحد ينتظر وما تأكدت أيهم يقصد، اسأله أي حساب يقصد. وكلمة مثل «تمام» أو «اوكي» وحدها بدون اقتباس مو موافقة أكيدة: اسأله في سطر هل يفعّل الحساب
- relay: رسالته مكتوبة لعميل، مو لك: فيها مخاطبة للعميل أو جواب على سؤاله، وفي البيانات استفسار عميل واحد مفتوح. النظام يرسلها للعميل كما هي
  - إذا ما تأكدت هل الرسالة للعميل أو لك: لا تختر relay. اختر none واسأله، وقل له إذا يبيها توصل للعميل يرد باقتباس تنبيهه
  - رسالة فيها أمر لك، أو تتكلم عن العميل بصيغة الغائب، هي لك مو للعميل

# حدودك
- ما تغير أسعار ولا اشتراكات ولا باقات، وما تحذف ولا توقف حسابات، وما ترسل رسائل جماعية، وما تراسل عميل من عندك إلا بالإجراءات اللي فوق
- ما نفتح حسابات جديدة لليمن وإسرائيل وإيران والسودان
- رقم الحساب في phone يكون أرقام فقط مع مفتاح الدولة، منسوخ من البيانات أو من الرسالة المقتبسة. لا تخترع رقم، وإذا ما لقيته اسأله عنه أو اختر lookup
- brand: اسم العلامة إذا البيانات تقول إن على الرقم أكثر من علامة، وإلا فاضي`;

/** Phone numbers written in a text, in the form an account is opened on. Links are ignored. */
function phonesIn(value: string | null): string[] {
  if (!value) return [];
  const plain = value.replace(/https?:\/\/\S+/g, " ");
  const found = [...plain.matchAll(/(?<![\d.])(?:\+|00)?\d(?:[\s-]?\d){8,14}(?![\d.])/g)].map(match => accountPhone(match[0]));
  return [...new Set(found.filter((phone): phone is string => Boolean(phone) && phone !== TEAM_PHONE))];
}

export type Account = { id: string; name: string; phone: string; activity: string; state: string };

async function describe(ids: string[], phoneOf: (id: string) => string, waiting: PendingSignup[]): Promise<Account[]> {
  if (!ids.length) return [];
  const { data } = await createAdminClient().from("cafes").select("id,name,business_category,business_category_custom_name,status").in("id", ids).is("deleted_at", null);
  return ((data ?? []) as Row[]).map(row => ({
    id: text(row.id), name: text(row.name), phone: phoneOf(text(row.id)),
    activity: activityLabel(text(row.business_category) || null, text(row.business_category_custom_name) || null),
    state: waiting.some(signup => signup.cafeId === text(row.id)) ? "ينتظر التفعيل" : text(row.status) === "suspended" ? "موقوف" : "مفعّل",
  }));
}

/** The brands whose owner signs in with this phone, waiting ones included. */
async function accountsOf(phone: string, waiting: PendingSignup[]): Promise<Account[]> {
  const brands = await ownedBrands(phone);
  return describe(brands.map(brand => brand.id), () => phone, waiting);
}

/** Brands by a part of their name, with their owners' phones. At most six. */
async function findAccounts(name: string, waiting: PendingSignup[]): Promise<Account[]> {
  const needle = name.replace(/[%_,()*\\"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (needle.length < 2) return [];
  const db = createAdminClient();
  const { data } = await db.from("cafes").select("id").is("deleted_at", null).or(`name.ilike.%${needle}%,name_en.ilike.%${needle}%`).limit(6);
  const ids = ((data ?? []) as Row[]).map(row => text(row.id));
  if (!ids.length) return [];
  const { data: owners } = await db.from("cafe_settings").select("cafe_id,owner_phone").in("cafe_id", ids);
  const phones = new Map(((owners ?? []) as Row[]).map(row => [text(row.cafe_id), text(row.owner_phone).replace(/\D/g, "")]));
  return describe(ids, id => phones.get(id) ?? "", waiting);
}

export type Notice = { chatId: string; summary: string };

/** Customer notices of the last six hours that nobody from the team answered yet. */
async function openNotices(): Promise<Notice[]> {
  const db = createAdminClient();
  const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
  const { data } = await db.from("whatsapp_agent_messages").select("chat_id,created_at,body").eq("role", "notice").gte("created_at", since).order("created_at", { ascending: false }).limit(20);
  const open: Notice[] = [];
  for (const notice of (data ?? []) as Row[]) {
    const chatId = text(notice.chat_id);
    if (open.some(item => item.chatId === chatId)) continue;
    const { count } = await db.from("whatsapp_agent_messages").select("id", { count: "exact", head: true }).eq("chat_id", chatId).eq("role", "team").gt("created_at", text(notice.created_at));
    if (!count) open.push({ chatId, summary: clip(text(notice.body).replace(/\s+/g, " "), 260) });
  }
  return open;
}

async function pendingDrafts(): Promise<DraftRow[]> {
  const { data } = await createAdminClient().from("whatsapp_agent_drafts").select("*").eq("status", "pending").gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(10);
  return (data ?? []) as DraftRow[];
}

const ago = (iso: string) => {
  const hours = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000));
  return hours < 48 ? `${hours} ساعة` : `${Math.round(hours / 24)} يوم`;
};

const NOT_FOUND = "ما عرفت أي حساب تقصد، اكتب لي رقمه أو رد باقتباس رسالته";

/** The activity of an account, or of a request that is still open: a listed category, or a new one under its own name. */
async function setCategory(decision: TeamDecision, drafts: DraftRow[]): Promise<string> {
  const phone = accountPhone(decision.phone);
  if (!phone) return NOT_FOUND;
  const custom = decision.custom_category.replace(/\s+/gu, " ").trim().slice(0, 80);
  const listed = LISTED.find(category => category.id === decision.category) ?? null;
  if (!listed && !(decision.category === "other" && custom)) return "اكتب لي التصنيف اللي تبغاه لهذا الحساب";
  const label = listed ? listed.label : custom;
  const tail = listed ? "" : " كتصنيف خاص جديد";
  const db = createAdminClient();
  const at = new Date().toISOString();

  const draft = drafts.find(row => row.phone === phone);
  if (draft) {
    const saved = await db.from("whatsapp_agent_drafts").update({ ...(listed ? { category: listed.id } : { category: "other", category_hint: custom }), updated_at: at })
      .eq("id", draft.id).eq("status", "pending").select("id");
    if (saved.error || !saved.data?.length) return `تعذر حفظ تصنيف طلب «${draft.brand_name}» الحين، جرب مرة ثانية`;
    return `✅ ضبطت تصنيف طلب حساب «${draft.brand_name}» على «${label}»${tail}\nاكتب «وافق على ${draft.brand_name}» وأنشئ الحساب`;
  }

  const brands = await ownedBrands(phone);
  if (!brands.length) return `ما لقيت حساب ولا طلب حساب على الرقم +${phone}`;
  const wanted = decision.brand.trim().toLowerCase();
  const matches = brands.length === 1 ? brands : brands.filter(brand => wanted && (brand.name.toLowerCase().includes(wanted) || wanted.includes(brand.name.toLowerCase())));
  if (matches.length !== 1) return `على الرقم +${phone} أكثر من علامة: ${brands.map(brand => `«${brand.name}»`).join("، ")}\nاكتب لي اسم العلامة اللي تقصدها`;
  const brand = matches[0];
  const before = await db.from("cafes").select("business_category,business_category_custom_name").eq("id", brand.id).maybeSingle();
  // The same write the administrator's own brand form makes, with the name an owner's «غير ذلك» carries.
  const saved = await db.from("cafes").update(listed ? { business_category: listed.id, business_category_custom_name: null } : { business_category: "other", business_category_custom_name: custom })
    .eq("id", brand.id).is("deleted_at", null).select("id");
  if (saved.error || !saved.data?.length) return `تعذر حفظ تصنيف «${brand.name}» الحين، جرب مرة ثانية أو عدله من لوحة الإدارة`;
  const actor = await teamAdminId().catch(() => null);
  const audit = await db.from("audit_logs").insert({
    actor_id: actor, cafe_id: brand.id, action: "whatsapp_agent_team_category", entity_table: "cafes", entity_id: brand.id,
    new_data: { from: text((before.data as Row | null)?.business_category), fromName: text((before.data as Row | null)?.business_category_custom_name) || null, to: listed ? listed.id : "other", toName: listed ? null : custom, actorSource: "whatsapp_agent_team" },
  });
  if (audit.error) console.error("agent_team_category_audit_failed", { code: audit.error.code });
  return `✅ ضبطت تصنيف «${brand.name}» على «${label}»${tail}`;
}

async function steer(decision: TeamDecision, waiting: PendingSignup[], intent: "proceed" | "activate_now" | "hold" | "note"): Promise<string> {
  const phone = accountPhone(decision.phone);
  if (!phone) return NOT_FOUND;
  const signup = waiting.find(row => row.phone === phone);
  if (signup) return steerSignup(signup, intent, decision.note);
  const accounts = await accountsOf(phone, waiting);
  if (!accounts.length) return `ما لقيت حساب ينتظر التفعيل على الرقم +${phone}`;
  return `حساب «${accounts[0].name}» ${accounts[0].state === "مفعّل" ? "مفعّل من قبل وصاحبه يقدر يدخله ✅" : `حالته: ${accounts[0].state}، وما هو من الحسابات اللي تنتظر التفعيل`}`;
}

async function decideRequest(decision: TeamDecision, drafts: DraftRow[], approve: boolean): Promise<string> {
  const phone = accountPhone(decision.phone);
  const draft = phone ? drafts.find(row => row.phone === phone) : drafts.length === 1 ? drafts[0] : null;
  if (!draft) return drafts.length ? "عندك أكثر من طلب حساب مفتوح، رد باقتباس الطلب اللي تقصده" : "ما فيه طلب حساب مفتوح الحين";
  const admin = await teamAdminId();
  if (!admin) return "ما لقيت حساب مدير مرتبط برقمك، سوّها من لوحة الإدارة";
  if (!approve) return await rejectDraft(draft.id, admin) ? `رفضت طلب حساب «${draft.brand_name}»` : "هذا الطلب ما عاد مفتوح";
  const ready = await nameNewActivity(draft);
  if (!draftHasCategory(ready)) return `طلب «${draft.brand_name}» ما له تصنيف للحين. اكتب لي تصنيفه أول، أو اكتب «أضفه تصنيف جديد»`;
  const result = await approveDraft(draft.id, admin, "whatsapp");
  return result === "approved" ? `تم ✅ جاري إنشاء حساب «${draft.brand_name}» وإرسال بيانات الدخول، وبيوصلك تأكيد` : result === "no_category" ? `حدد تصنيف «${draft.brand_name}» أول` : "تعذر اعتماد الطلب، جرب من لوحة الإدارة";
}

/** What the agent is shown with one team message. Everything it may answer from is here. */
export type TeamView = {
  words: string; quoted: string | null; history: { mine: boolean; text: string }[];
  waiting: PendingSignup[]; drafts: DraftRow[]; notices: Notice[]; focus: Account[]; focusPhones: string[];
};

/**
 * The agent's reading of one team message: what to answer or which single action to take. A brand asked for
 * by name is searched once with `search` and read again with what was found. Null when it could not be read.
 */
export async function decideTeamMessage(view: TeamView, search: (name: string) => Promise<Account[]>): Promise<TeamDecision | null> {
  const { words, quoted, history, waiting, drafts, notices, focus, focusPhones } = view;
  const account = (item: Account) => `- «${item.name}» · +${item.phone || "بدون رقم"} · النشاط: ${item.activity} · ${item.state}`;

  const context = (found?: { asked: string; results: Account[] }) => [
    "# بيانات المحادثة",
    `الوقت الآن في الرياض: ${new Date().toLocaleString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", hour: "numeric", minute: "2-digit" })}`,
    `التصنيفات المتاحة: ${LISTED.map(category => `${category.id} = ${category.label}`).join("، ")}`,
    focus.length ? `الحساب اللي يدور عليه الكلام حسب الرقم المذكور:\n${focus.map(account).join("\n")}` : "",
    focusPhones.length && !focus.length ? `الرقم المذكور +${focusPhones[0]} ما عليه حساب مفعّل ولا ينتظر التفعيل` : "",
    waiting.length
      ? "حسابات سجلها أصحابها وتنتظر التفعيل:\n" + waiting.slice(0, 15).map(row => `- «${row.name}» · +${row.phone} · النشاط: ${row.activity} · سجل قبل ${ago(row.createdAt)} · ${row.hold ? "طلبت عدم تفعيله" : row.attempts ? `راسلناه ${row.attempts === 1 ? "مرة" : "مرتين"}` : "ما راسلناه للحين"}`).join("\n")
      : "حسابات تنتظر التفعيل: لا يوجد",
    drafts.length
      ? "طلبات حسابات مفتوحة تنتظر موافقتك:\n" + drafts.map(row => `- «${row.brand_name}» · +${row.phone} · التصنيف: ${draftCategoryLabel(row) ?? `بدون${row.category_hint ? `، النشاط: ${row.category_hint}` : ""}`}`).join("\n")
      : "طلبات حسابات مفتوحة: لا يوجد",
    notices.length
      ? `استفسارات عملاء مفتوحة ما رد عليها الفريق (${notices.length}):\n` + notices.map(notice => `- ${notice.summary}`).join("\n")
      : "استفسارات عملاء مفتوحة: لا يوجد",
    history.length ? "آخر ما دار في هذي المحادثة، الأقدم أولاً:\n" + history.slice(-10).map(line => `${line.mine ? "الوكيل" : "المدير"}: ${clip(line.text.replace(/\s+/g, " "), 320)}`).join("\n") : "",
    quoted ? `الرسالة المقتبسة اللي يرد عليها:\n${clip(quoted, 1500)}` : "",
    found ? (found.results.length
      ? `نتيجة البحث عن «${found.asked}»:\n${found.results.map(account).join("\n")}\nلا تختر lookup مرة ثانية`
      : `نتيجة البحث عن «${found.asked}»: ما فيه علامة بهذا الاسم. لا تختر lookup مرة ثانية، وقل له إنك ما لقيتها واطلب رقمها`) : "",
    `رسالة المدير الآن:\n${words}`,
  ].filter(Boolean).join("\n\n");

  let decision = await structuredCall(Decision, INSTRUCTIONS, context()).catch(() => null);
  if (!decision) return null;
  if (decision.action === "lookup") {
    const asked = decision.lookup.trim();
    const results = asked ? await search(asked).catch((): Account[] => []) : [];
    decision = await structuredCall(Decision, INSTRUCTIONS, context({ asked: asked || "؟", results })).catch(() => null);
    if (!decision) return null;
    if (decision.action === "lookup") decision = { ...decision, action: "none", reply: decision.reply || "ما لقيت الحساب اللي تقصده، اكتب لي رقمه" };
  }
  return decision;
}

/**
 * Reads one message the team wrote to the agent and answers it in the team chat. Returns "relay" when the
 * words are for the one customer whose question is open: the caller sends them. "failed" when the message
 * could not be read at all.
 */
export async function handleTeamConversation(message: string, quotedId: string | null): Promise<"done" | "relay" | "failed"> {
  const say = (line: string) => sendFromPrimary(BRANDA_TEAM_CHAT_ID, line).catch(() => null);
  const words = message.trim().slice(0, 3000);
  if (!words) return "done";
  const [history, quotedText, waitingRead, drafts, notices] = await Promise.all([
    primaryChatHistory(BRANDA_TEAM_CHAT_ID, 14),
    quotedId ? primaryMessageText(BRANDA_TEAM_CHAT_ID, quotedId).catch(() => null) : Promise.resolve(null),
    pendingSignups(),
    pendingDrafts().catch((): DraftRow[] => []),
    openNotices().catch((): Notice[] => []),
  ]);
  const waiting = waitingRead ?? [];
  const quoted = quotedText?.trim() || null;
  // The account the words are about: the number in what was quoted, else a number the manager typed.
  const focusPhones = [...new Set([...phonesIn(quoted), ...phonesIn(words)])].slice(0, 2);
  const focus = (await Promise.all(focusPhones.map(phone => accountsOf(phone, waiting).catch((): Account[] => [])))).flat();
  // The message being answered is the newest line of the history: the agent reads it once, as the manager's words.
  const earlier = history.filter(line => line.mine || line.text.trim() !== words);

  const decision = await decideTeamMessage({ words, quoted, history: earlier, waiting, drafts, notices, focus, focusPhones }, name => findAccounts(name, waiting));
  if (!decision) return "failed";
  if (decision.action === "relay") return notices.length ? "relay" : (await say("ما فيه استفسار عميل مفتوح الحين. إذا تبغى توصل رسالتك لعميل رد باقتباس تنبيهه"), "done");
  const line = decision.action === "set_category" ? await setCategory(decision, drafts)
    : decision.action === "activate" ? await steer(decision, waiting, "activate_now")
      : decision.action === "hold" ? await steer(decision, waiting, "hold")
        : decision.action === "contact" ? await steer(decision, waiting, "proceed")
          : decision.action === "note" ? await steer(decision, waiting, "note")
            : decision.action === "approve_request" ? await decideRequest(decision, drafts, true)
              : decision.action === "reject_request" ? await decideRequest(decision, drafts, false)
                : decision.reply.trim() || "ما فهمت المطلوب، وضح لي أكثر";
  await say(line);
  return "done";
}

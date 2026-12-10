/**
 * User's word of 2026-12-09 («خل الوكيل اول ما يبدا يرد على العملاء يوضح انه رد آلي … لا ينشئ حسابات ولا يرد الا في
 * شرح الية عمل النظام سواءا ولاء او نقاط او كوبونات مسبقة الدفع فقط … اي عميل يحتاج تعديل او اي شي يرسل لي على رقمي
 * بس»). The agent only explains how Branda works. It opens no account, changes no account and takes no action. Its
 * first answer in every chat says it is an automatic reply and how to reach the team. A customer who asks for the team,
 * or for anything that needs doing, is handed to the user's own number («فلان يبغى يتواصل معكم») and the agent stays
 * silent in that chat until the user writes «كمل مع الرقم …» or «كمل مع العميل …» in the team chat, or ends his
 * quoted answer with «كمل». It then goes on explaining the system only.
 *
 * User's word of 2026-12-10 («رد الوكيل رجعه لاسلوب الرد السابق وانشاء الحسابات السابق»): the rule is off and the
 * agent answers and opens accounts as it did before 2026-12-09. The rule stays here so it can be switched on again
 */
export const EXPLAIN_ONLY = false;

/** Hand-offs from this moment (the release of the rule) are held until the user's word; older ones keep their one-hour rule */
export const HOLD_UNTIL_WORD_FROM = "2026-12-09T16:40:00Z";

/** Appended to the agent's instructions: above every section before it that says otherwise. */
export const EXPLAIN_ONLY_RULES = `

# قاعدة عليا من صاحب المنصة (9 ديسمبر 2026) تلغي كل ما يخالفها في هذه التعليمات
- شغلك الوحيد الحين شرح طريقة عمل نظام برندة: بطاقة الولاء بالأختام، ونظام النقاط، والكوبونات المسبقة الدفع، وكيف يستخدمها صاحب المحل وموظفه وعملاؤه. وتقدر تذكر الأسعار المذكورة فوق إذا سأل عنها
- لا تفتح حسابات أبداً: لا تطلب اسم البراند ولا اللوقو ولا اللوكيشن لفتح حساب، ولا تختر lead أبداً، ولا تعد بتفعيل أي حساب
- لا تعدل أي حساب ولا تفعّله ولا تضبط إعداداته: لا تختر setup أبداً، واترك كل حقول setup على القيم اللي تعني بدون تغيير، واترك renewal على none دائماً
- أي عميل يطلب يتواصل مع الفريق، أو يبغى حساب جديد أو الشهر المجاني، أو تعديل في حسابه، أو تجديد أو إلغاء أو استرجاع، أو عنده مشكلة تحتاج إجراء من أي نوع: قل له بجملة قصيرة إن طلبه وصل لفريق برندة وبيتواصلون معه، واختر escalate، واكتب في team_note طلبه بالتفصيل مع اسم محله إذا ذكره
- كل الأقسام فوق اللي تطلب منك تفتح حساب أو تضبط حساب أو تفعّله أو تجدد اشتراك أو تتابع صاحب حساب أو تعرض عليه نضبط حسابه معه: موقوفة، وبدلها تشرح له النظام، وإذا طلب إجراء حوّله للفريق بـ escalate
- إذا وعدنا العميل قبل في المحادثة بفتح حساب أو بضبط شي: لا تكمل فيه، وقل له إن الفريق بيتواصل معه
- النظام يضيف في أول رد لك في كل محادثة تنبيه إنه رد آلي وطريقة التواصل مع الفريق، فلا تكتب هذا التنبيه أنت
- إذا كتب العميل إنه يبغى يكلم الفريق أو موظف أو شخص: اختر escalate فوراً بدون أسئلة`;

const DISCLOSURE_AR = "🤖 هذا رد آلي من برندة يشرح لك طريقة عمل النظام\nوإذا تحتاج تتواصل مع الفريق اكتب «أبغى أتواصل مع الفريق» ويوصلهم طلبك";
const DISCLOSURE_EN = "🤖 This is an automated reply from Branda that explains how the system works\nIf you need our team, write «I want to talk to the team» and they will be notified";
const DISCLOSURE_KEYS = ["رد آلي من برندة", "automated reply from Branda"];
const ARABIC = /\p{Script=Arabic}/u;

/** The chat already got the automatic-reply notice from the agent */
export function disclosedIn(rows: { role: string; body: string | null }[]) {
  return rows.some(row => row.role === "agent" && DISCLOSURE_KEYS.some(key => (row.body ?? "").includes(key)));
}

/** The first answer of a chat carries the notice, in Arabic unless the answer itself is not in Arabic. A customer already handed to the team is not told how to reach it */
export function withDisclosure(reply: string, disclosed: boolean, handedOver = false) {
  if (disclosed || !reply.trim()) return reply;
  const notice = ARABIC.test(reply) ? DISCLOSURE_AR : DISCLOSURE_EN;
  return `${handedOver ? notice.split("\n")[0] : notice}\n\n${reply}`;
}

/** What the customer hears when the model chose an action the agent no longer takes */
export function handedOverReply(reply: string) {
  return ARABIC.test(reply) || !reply.trim()
    ? "وصل طلبك لفريق برندة وبيتواصلون معك قريب"
    : "Your request has reached the Branda team and they will contact you soon";
}

/** The context line once the user let the agent go on with a customer it had handed over */
export const RELEASED_CONTEXT = "صاحب المنصة رجعك تكمل مع هذا العميل بعد ما حوّلناه للفريق: كمل معه شرح طريقة عمل النظام فقط بدون أي إجراء، ولا تحوّل نفس الطلب للفريق مرة ثانية إلا إذا طلب شي جديد يحتاج إجراء أو طلب يكلم الفريق";

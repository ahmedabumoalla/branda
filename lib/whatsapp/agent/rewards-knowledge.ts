import catalog from "@/lib/loyalty/rewards-management-catalog.json";

/**
 * What the agent knows about the loyalty card's features, read from the one list that is tied to the
 * «إدارة المكافآت» page by scripts/check-agent-rewards-knowledge.cjs. User's word of 2026-11-30: the agent
 * knows every setting of that page, and a feature added to the page or removed from it reaches the agent.
 * Nothing about a feature is written anywhere else in the agent's instructions.
 */

type Feature = { key: string; title: string; where: string; about: string; limits?: string; availability?: string; agent: string; how?: string };

function agentLine(feature: Feature): string {
  if (feature.agent === "sets") return `تضبطها أنت لصاحب الحساب${feature.how ? `: ${feature.how}` : ""}`;
  if (feature.agent === "team") return "عند فريق برندة فقط: إذا طلبها صاحب حساب اختر escalate واكتب طلبه في team_note";
  return `يضبطها صاحب الحساب من الصفحة${feature.how ? `: ${feature.how}` : ""}`;
}

export function rewardsKnowledge(): string {
  const features = catalog.features as Feature[];
  return [
    `# مزايا بطاقة الولاء من صفحة «${catalog.page.title}»`,
    `هذي كل مزايا بطاقة الولاء الموجودة الآن في المنصة، كما هي في صفحة «${catalog.page.title}» في لوحة تحكم صاحب المحل (${catalog.page.sidebar}). هي مرجعك الوحيد لأي سؤال عن مزايا البطاقة، من عميل مهتم أو من صاحب حساب:`,
    "- لا تقول عن ميزة مذكورة هنا إنها مو موجودة، ولا تذكر ميزة مو مذكورة هنا. البطاقة مو أختام بس: فيها نظام نقاط وخصومات وعروض ورسائل",
    "- مع عميل مهتم: اذكر الميزة اللي تجاوب سؤاله بس، بسطر أو سطرين، ولا تسرد المزايا كلها",
    "- مع صاحب حساب: الميزة المكتوب عليها «تضبطها أنت» نفذها له بـ setup",
    `- الميزة المكتوب عليها «يضبطها صاحب الحساب من الصفحة»: اشرح له خطواتها بأسماء الأقسام والحقول والأزرار المكتوبة هنا، خطوة أو خطوتين في الرسالة. وإذا طلب نضبطها عنه، أو أعطاك تفاصيلها وهو يجهز حسابه معك: قل له إن الفريق بيضبطها له، واختر escalate واكتب في team_note المطلوب بأرقامه كاملة`,
    `- إعدادات قسم «إعدادات البرنامج» ما تتطبق إلا بعد زر «${catalog.page.save}»، وباقي الأقسام لكل واحد زر الحفظ حقه`,
    "",
    ...features.map((feature, index) => [
      `${index + 1}. «${feature.title}» · ${feature.where}`,
      feature.about,
      feature.limits ? `الحدود: ${feature.limits}` : "",
      feature.availability ?? "",
      agentLine(feature),
    ].filter(Boolean).join("\n")),
  ].join("\n");
}

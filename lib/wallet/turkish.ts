// Native pass wording also appears in notifications and generated artwork,
// where there is no page or browser translator.
const labels: Readonly<Record<string, string>> = {
  "Loyalty card": "Sadakat kartı", "Stamps": "Damgalar", "Rewards": "Ödüller",
  "Points": "Puanlar", "Points balance": "Puan bakiyesi", "Balance value": "Bakiye değeri",
  "Earning points": "Puan kazanma", "Ready to redeem": "Kullanıma hazır",
  "Redemption cost": "Gereken puan", "Next reward": "Sonraki ödül", "Points to go": "Kalan puan",
  "Reward milestones": "Ödül hedefleri", "Points reward milestones": "Puanla kazanılan ödüller",
  "Available reward vouchers": "Kullanılabilir ödül kuponları", "Invoice discount": "Fatura indirimi",
  "Available rewards": "Kullanılabilir ödüller", "Stamps to reward": "Ödüle kalan damga",
  "Your reward": "Ödülünüz", "Terms": "Koşullar", "Reward validity": "Ödülün geçerlilik süresi",
  "Current offer": "Güncel teklif", "Cycle discount": "Dönem indirimi", "Ready to use": "Kullanıma hazır",
  "Used this cycle": "Bu dönemde kullanıldı", "Expired": "Süresi doldu", "Cancelled": "İptal edildi",
  "Coupons": "Kuponlar", "Coupons left": "Kalan kuponlar", "Valid until": "Son geçerlilik tarihi",
  "Your package and orders": "Paketiniz ve siparişleriniz", "Your order": "Siparişiniz",
  "Your points balance is now %@": "Güncel puan bakiyeniz %@",
  "Your stamp balance is now %@": "Güncel damga bakiyeniz %@",
  "Available rewards: %@": "Kullanılabilir ödülleriniz: %@", "Coupons left: %@": "Kalan kuponlarınız: %@",
};

const rules: [RegExp, string][] = [
    [/^(\d+) days from issue$/, "Düzenlendiği tarihten itibaren $1 gün"],
    [/^(\d+) points to go$/, "$1 puan kaldı"], [/^(\d+) points$/, "$1 puan"],
    [/^(\d+) of (\d+)$/, "$2 kupondan $1 tanesi"],
    [/^Earn (\d+) points for every (.+)$/, "Her $2 harcamada $1 puan kazanın"],
    [/^Your order «(.+)» is accepted ✅ · (.+)$/, "«$1» siparişiniz kabul edildi ✅ · $2"],
    [/^Sorry, we couldn't prepare «(.+)» this time · (.+)$/, "«$1» siparişinizi bu sefer hazırlayamadık · $2"],
];

export function turkishWalletText(value: string): string | null {
  if (Object.hasOwn(labels, value)) return labels[value];
  if (/^https?:\/\//i.test(value)) return null;
  for (const [pattern, result] of rules) if (pattern.test(value)) return value.replace(pattern, result);
  // Reward paths and coupon links contain independently meaningful lines.
  for (const separator of ["\n", " · ", " — "]) {
    if (!value.includes(separator)) continue;
    const localized = value.split(separator).map(part => turkishWalletText(part) ?? part).join(separator);
    if (localized !== value) return localized;
  }
  return null;
}

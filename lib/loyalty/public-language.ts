import type { LoyaltyLanguage } from "./customer-language";

export type PublicLoyaltyLanguage = LoyaltyLanguage | "tr";

/** Only a Turkish brand offers Turkish. Explicit English and Arabic always win. */
export function publicLoyaltyLanguage(requested: unknown, brandLanguage: string): PublicLoyaltyLanguage {
  if (requested === "en" || requested === "ar") return requested;
  if (brandLanguage === "tr") return "tr";
  return brandLanguage === "ar" ? "ar" : "en";
}

export function loyaltyQrPath(slug: string, language?: unknown, branch?: string) {
  const options = new URLSearchParams();
  if (language === "tr" || language === "en" || language === "ar") options.set("lang", language);
  if (branch && /^[a-f0-9-]{36}$/i.test(branch)) options.set("branch", branch);
  return `/loyalty/${encodeURIComponent(slug)}/qr${options.size ? "?" + options : ""}`;
}

export function publicLoyaltyMenuHref(slug: string, first: PublicLoyaltyLanguage, language: PublicLoyaltyLanguage, branch?: string | null) {
  const options = new URLSearchParams();
  if (first === "tr") options.set("lang", language);
  if (first === "tr" && branch) options.set("branch", branch);
  return `/menu/${encodeURIComponent(slug)}${options.size ? "?" + options : ""}`;
}

const turkish: Record<string, string> = {
  "Loyalty card and rewards": "Sadakat kartı ve ödüller",
  "Join the loyalty program": "Sadakat programına katılın",
  "loyalty program": "sadakat programı",
  "Coming soon to": "Çok yakında",
  "Stay tuned": "Takipte kalın",
  "Enrollment is currently closed. You can still browse the menu": "Kayıtlar şu anda kapalı. Menüyü inceleyebilirsiniz",
  "Browse the menu": "Menüyü incele",
  "Every visit counts": "Her ziyaret değerli",
  "Welcome back": "Tekrar hoş geldiniz",
  "Welcome": "Hoş geldiniz",
  "We couldn’t load your card. Refresh the page or contact the brand": "Kartınız yüklenemedi. Sayfayı yenileyin veya işletmeyle iletişime geçin",
  "Opening your card": "Kartınız açılıyor",
  "Refresh page": "Sayfayı yenile",
  "Welcome to our loyalty program": "Sadakat programımıza hoş geldiniz",
  "Earn a reward with your visits": "Ziyaretlerinizle ödül kazanın",
  "Earn points and use them to pay for purchases": "Puan kazanın ve alışverişlerinizde kullanın",
  "Earn points on purchases and track your next reward": "Alışverişlerinizden puan kazanın ve sıradaki ödülünüzü takip edin",
  "Collect stamps on qualifying visits and follow your progress toward a reward": "Koşulları karşılayan her ziyaretinizde damga toplayın ve ödülünüze ne kadar kaldığını takip edin",
  "Your loyalty card is ready": "Sadakat kartınız hazır",
  "View my card": "Kartımı görüntüle",
  "Join": "Katıl",
  "Your name": "Adınız",
  "Mobile number": "Cep telefonu numarası",
  "Date of birth": "Doğum tarihi",
  "Already have a card? Use your registered name and mobile number": "Zaten kartınız var mı? Kayıtlı adınızı ve cep telefonu numaranızı girin",
  "Open my card": "Kartımı aç",
  "Preview your card and reward": "Kartınızı ve ödülünüzü önizleyin",
  "Use the same card on every visit": "Her ziyaretinizde aynı kartı kullanın",
  "Enter a name between 2 and 120 characters": "2 ile 120 karakter arasında bir ad girin",
  "Enter a valid mobile number with its country code": "Ülke koduyla birlikte geçerli bir cep telefonu numarası girin",
  "Enter a valid date of birth": "Geçerli bir doğum tarihi girin",
  "Unable to open your card. Check your connection and try again": "Kartınız açılamadı. Bağlantınızı kontrol edip yeniden deneyin",
  "Menu": "Menü",
  "Store": "Mağaza",
  "Loyalty card": "Sadakat kartı",
  "Card preview": "Kart önizlemesi",
  "Your loyalty card": "Sadakat kartınız",
  "Every visit brings you closer to your reward": "Her ziyaret sizi ödülünüze yaklaştırır",
  "Visits": "Ziyaretler",
  "Reward for a full card": "Kart tamamlandığında kazanacağınız ödül",
  "Show this code to collect stamps": "Damga toplamak için bu kodu gösterin",
  "Collect your stamp": "Damganızı alın",
  "Show this code to the cashier": "Bu kodu kasiyere gösterin",
  "Discount": "İndirim",
  "Use your points for an invoice discount": "Puanlarınızı fatura indirimi için kullanın",
  "Your reward is ready to redeem": "Ödülünüz kullanıma hazır",
  "Add your loyalty card": "Sadakat kartınızı cüzdanınıza ekleyin",
  "Save your card to your mobile wallet and show it to the cashier": "Kartınızı telefonunuzun cüzdanına kaydedin ve kasiyere gösterin",
  "Currently unavailable": "Şu anda kullanılamıyor",
  "You can use the code on this page if your wallet is unavailable": "Cüzdanınız kullanılamıyorsa bu sayfadaki kodu kullanabilirsiniz",
  "Refreshing balance": "Bakiye yenileniyor",
  "Refresh balance": "Bakiyeyi yenile",
  "Program details": "Program ayrıntıları",
  "Your code to earn and redeem points at the checkout": "Kasada puan kazanmak ve kullanmak için kodunuz",
  "Show your card at the checkout": "Kartınızı kasada gösterin",
  "Earn points on your purchase or spend them on a reward": "Alışverişinizden puan kazanın veya puanlarınızı ödül için kullanın",
  "Your rewards": "Ödülleriniz",
  "available": "kullanılabilir",
  "Your first reward starts with your first visit": "İlk ödülünüz ilk ziyaretinizle başlar",
  "Collect stamps each time you visit": "Her ziyaretinizde damga toplayın",
  "Reward redemption code": "Ödül kullanım kodu",
  "Show this code to the cashier to redeem your reward once": "Ödülünüzü bir kez kullanmak için bu kodu kasiyere gösterin",
  "No expiry date": "Son kullanma tarihi yok",
  "Ask the cashier about expiry": "Son kullanma tarihini kasiyere sorun",
  "Opening wallet": "Cüzdan açılıyor",
  "Try again": "Tekrar dene",
  "Add to": "Cüzdana ekle",
  "Points balance and rewards": "Puan bakiyesi ve ödüller",
  "Points balance": "Puan bakiyesi",
  "Balance value": "Bakiyenin değeri",
  "points": "puan",
  "Rewards": "Ödüller",
  "Ready to redeem": "Kullanıma hazır",
  "Upcoming": "Sıradaki",
  "Invoice discount": "Fatura indirimi",
  "Loyalty and rewards": "Sadakat ve ödüller",
  "Earn rewards with us": "Bizimle ödül kazanın",
  "Get closer to your reward": "Ödülünüze yaklaşın",
  "Earn points on purchases and redeem them for rewards": "Alışverişlerinizden puan kazanın ve ödüller için kullanın",
  "Redeem points for": "Puanlarınızı kullanın",
  "Your next reward": "Sıradaki ödülünüz",
  "Scan to get started": "Başlamak için kodu okutun",
  "Sign up or open your existing card": "Kaydolun veya mevcut kartınızı açın",
  "Open loyalty card": "Sadakat kartını aç",
  "On your phone? Tap the button to open your card": "Telefonunuzdan mı bakıyorsunuz? Kartınızı açmak için düğmeye dokunun",
  "Use your name and mobile number to open your card": "Kartınızı açmak için adınızı ve cep telefonu numaranızı girin",
  "Reward terms": "Ödül koşulları",
  "Powered by Branda": "Branda altyapısıyla",
  "Enter your name and mobile number": "Adınızı ve cep telefonu numaranızı girin",
  "The loyalty program is currently unavailable": "Sadakat programı şu anda kullanılamıyor",
  "Enter a valid mobile number for this country": "Bu ülke için geçerli bir cep telefonu numarası girin",
  "Too many attempts. Please wait a moment and try again": "Çok fazla deneme yaptınız. Biraz bekleyip yeniden deneyin",
  "Check your registered name and mobile number or contact the brand": "Kayıtlı adınızı ve cep telefonu numaranızı kontrol edin veya işletmeyle iletişime geçin",
  "We couldn’t complete your registration. Please try again later": "Kaydınız tamamlanamadı. Lütfen daha sonra tekrar deneyin",
};

export function publicLoyaltyLabel(language: PublicLoyaltyLanguage, english: string) {
  return language === "tr" && Object.hasOwn(turkish, english) ? turkish[english] : english;
}

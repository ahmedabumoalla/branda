import type { SignatureBrand } from "./signature-brands";
import { HEKAYA_LOGO } from "./hekaya";

export const hekayaSignature: SignatureBrand = {
  key: "hekaya", name: "حكاية قهوة", arabic: "حكاية قهوة", logo: HEKAYA_LOGO,
  hero: "hekaya-hero", headline: "حكاية", emphasis: "أنت راويها", note: "قهوة وحلى",
  signature: "حكاية قهوة", catalog: "القهوة والحلى", loyalty: "بطاقة حكاية",
  cssVariables: { "--brand": "#801538", "--tone": "#48202c", "--accent": "#f2d5bc", "--surface": "#fff8f1", "--text": "#371720", "--muted": "#71535b", "--edge": "#e6d4ca", "--white": "#fff9f1" },
};

export const baytSignature: SignatureBrand = {
  key: "bayt", name: "بيت الدمشقي", arabic: "بيت الدمشقي", logo: "/bayt-dimashqi/logo-clear-v1.webp",
  hero: "bayt-hero", headline: "مشاوي", emphasis: "على الفحم", note: "من المطبخ الدمشقي",
  signature: "بيت الدمشقي", catalog: "من المطبخ الدمشقي", loyalty: "بطاقة البيت الدمشقي",
  cssVariables: { "--brand": "#573421", "--tone": "#30241b", "--accent": "#ebc48a", "--surface": "#fbf6ed", "--text": "#30231d", "--muted": "#6f5a4b", "--edge": "#e5d8c5", "--white": "#fffaf0" },
};

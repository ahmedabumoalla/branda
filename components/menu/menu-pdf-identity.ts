import { signatureAsset, type SignatureBrand } from "@/lib/menu/signature-brands";
import { menuLoadingBrand } from "@/lib/menu/loading-brands";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { AWJ_ASSETS, AWJ_SLUG } from "@/lib/menu/awj";
import { AWLAD_SLUG } from "@/lib/menu/awlad-al-izz";
import { LOCO_SLUG } from "@/lib/menu/loco-brand";
import { WAHED_MASOUB_SLUG, WAHED_MASOUB_COLOR, WAHED_MASOUB_LOGO } from "@/lib/menu/wahed-masoub";
import { TEA_BAKERY_SLUG, TEA_BAKERY_LOGO } from "@/lib/menu/tea-bakery";
import { ALDEEM_SLUG } from "@/lib/platform/aldeem";
import { FAWASEL_SLUG } from "@/lib/commerce/fawasel-profile";
import { VELVET_SLUG } from "@/lib/commerce/velvet-profile";
import { MERAM_SLUG } from "@/lib/commerce/meram-profile";

type PrintColors = { accent: string; paper: string; logo?: string };
const specialty: Record<string, PrintColors | undefined> = {
  [AWJ_SLUG]: { accent: "#b81d2c", paper: "#faf7f1" },
  [AWLAD_SLUG]: { accent: "#1609b8", paper: "#ffffff" },
  [WAHED_MASOUB_SLUG]: { accent: WAHED_MASOUB_COLOR, paper: "#103e3d", logo: WAHED_MASOUB_LOGO },
  [LOCO_SLUG]: { accent: "#ee2330", paper: "#fffdf7", logo: "/loco/logo.svg" },
  [TEA_BAKERY_SLUG]: { accent: "#692b32", paper: "#f9f1e4", logo: TEA_BAKERY_LOGO },
  [FAWASEL_SLUG]: { accent: "#ff8500", paper: "#fffaf4", logo: "/fawasel/brand-reference.jpeg" },
  [ALDEEM_SLUG]: { accent: "#6b347e", paper: "#fff9fc", logo: "/aldeem/logo.webp" },
  [VELVET_SLUG]: { accent: "#171413", paper: "#faf6f1", logo: "/velvet-box/logo.jpeg" },
  [MERAM_SLUG]: { accent: "#521b25", paper: "#fffcfa", logo: "/meram/wordmark.webp" },
  "brand-871ec6e243c0": { accent: "#24452f", paper: "#fafbf6", logo: "/together/logo.webp" },
};

async function signatureColors(brand: SignatureBrand): Promise<PrintColors> {
  if (brand.cssVariables?.["--brand"] && brand.cssVariables["--surface"]) {
    return { accent: brand.cssVariables["--brand"], paper: brand.cssVariables["--surface"] };
  }
  // Resolve the same scoped theme as the public menu, without mounting or tracking a visitor page.
  const { default: styles } = await import("./signature-menu.module.css");
  const sample = document.createElement("span");
  sample.style.display = "none";
  sample.className = styles.menu;
  sample.dataset.signature = brand.key;
  if (brand.variant) sample.dataset.signatureVariant = brand.variant;
  document.body.append(sample);
  try {
    const css = getComputedStyle(sample);
    return { accent: css.getPropertyValue("--brand").trim(), paper: css.getPropertyValue("--surface").trim() };
  } finally { sample.remove(); }
}

export async function menuPdfIdentity(menu: StandaloneMenu, brand: SignatureBrand | null) {
  const known = menuLoadingBrand(menu.slug);
  const special = specialty[menu.slug];
  const palette = menu.appearance?.palette;
  const theme = special || (brand && await signatureColors(brand));
  const savedLogo = menu.logoUrl?.includes("/brand/barndaksa-logo-") ? null : menu.logoUrl;
  return {
    logo: (brand?.variant === "hospital" && signatureAsset(brand.logo)) || savedLogo || special?.logo || (brand?.logo && signatureAsset(brand.logo)) || known?.logo,
    hero: menu.slug === AWJ_SLUG ? AWJ_ASSETS + "/hero.webp" : !special && brand?.hero ? (brand.key === "default" ? brand.hero : signatureAsset(brand.hero)) : menu.appearance?.heroUrl,
    accent: theme?.accent || palette?.primary || known?.accent || "#354438",
    paper: theme?.paper || palette?.background || known?.background || "#f7f4ee",
  };
}

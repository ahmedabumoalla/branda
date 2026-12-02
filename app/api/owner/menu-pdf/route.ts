import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { assertOwnerServiceEnabled } from "@/lib/data/owner-service-access";
import { getOwnerMenuBranches } from "@/lib/data/menu-branches";
import { getStandaloneMenu } from "@/lib/data/standalone-menu";
import { awjPreview } from "@/lib/data/awj-preview";
import { withAwladCatalogPreview } from "@/lib/data/awlad-preview";
import { HEKAYA_ID } from "@/lib/menu/hekaya";
import { hekayaMenuForDisplay } from "@/lib/data/hekaya-menu";
import { BAYT_ID, baytMenuForDisplay } from "@/lib/data/bayt-dimashqi-menu";
import { baytSignature, hekayaSignature } from "@/lib/menu/printed-signatures";
import { isAwladAlIzz, awladSectionMenu } from "@/lib/menu/awlad-al-izz";
import { signatureBrand } from "@/lib/menu/signature-brands";
import { defaultSignatureBrand } from "@/lib/menu/default-signature";
import { AWJ_ID } from "@/lib/menu/awj";
import { TEA_BAKERY_SLUG, TEA_BAKERY_LOGO } from "@/lib/menu/tea-bakery";
import { teaBakeryProductMedia } from "@/lib/menu/tea-bakery-products";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const denied = (status: number) => new Response(null, { status, headers });

export async function GET(request: Request) {
  const cafe = await requireOwnerCafeContext("menu").catch(() => null);
  if (!cafe) return denied(401);
  const query = new URL(request.url).searchParams;
  if (query.get("brand") !== cafe.slug) return denied(403);
  try { await assertOwnerServiceEnabled("menu"); } catch { return denied(403); }

  const branchId = query.get("branch");
  let branchSlug: string | undefined;
  if (branchId && branchId !== "main") {
    const { branches } = await getOwnerMenuBranches();
    const branch = branches.find(b => b.id === branchId && b.active);
    if (!branch || (!branch.slug && !branch.brandMenuRoot)) return denied(404);
    branchSlug = branch.slug || undefined;
  }
  let menu = await getStandaloneMenu(cafe.slug, false, branchSlug);
  if (!menu || menu.cafeId !== cafe.id) return denied(404);
  let brand = signatureBrand(menu.slug, menu.branch?.slug) || defaultSignatureBrand(menu);
  if (cafe.id === HEKAYA_ID || cafe.id === BAYT_ID) {
    const hekaya = cafe.id === HEKAYA_ID;
    brand = hekaya ? hekayaSignature : baytSignature;
    menu = { ...await (hekaya ? hekayaMenuForDisplay(menu) : baytMenuForDisplay(menu)), logoUrl: brand.logo };
  } else if (cafe.id === AWJ_ID) {
    menu = awjPreview(menu);
  } else if (isAwladAlIzz(cafe.id)) {
    menu = withAwladCatalogPreview(menu).menu;
    const section = query.get("section");
    if (section === "salon" || section === "laser" || section === "cafe") menu = awladSectionMenu(menu, section);
  } else if (menu.slug === TEA_BAKERY_SLUG) {
    menu = { ...menu, logoUrl: TEA_BAKERY_LOGO, products: menu.products.map(teaBakeryProductMedia) };
  }
  return Response.json({ menu, brand }, { headers });
}

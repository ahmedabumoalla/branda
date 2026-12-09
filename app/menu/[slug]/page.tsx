import type { Metadata, Viewport } from "next";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { LorcaPortfolio } from "@/components/lorca/portfolio";
import { isLorcaPortfolio, LORCA_CAFE_ID, lorcaPortfolioUrl } from "@/lib/lorca/profile";
import { getStandaloneMenu } from "@/lib/data/standalone-menu";
import { getPublicLoyaltyProgramBySlug } from "@/lib/data/loyalty-cards";
import { BistroMenu } from "@/components/menu/bistro-menu";
import { FrenchCornerMenu } from "@/components/menu/french-corner-menu";
import { LocoMenu } from "@/components/menu/loco-menu";
import { isLocoMenu } from "@/lib/menu/loco-brand";
import { PublicPageAnalytics } from "@/components/analytics/public-page-analytics";
import { MenuAutoRefresh } from "@/components/menu/menu-auto-refresh";
import { isPublicHomeMenuSlug } from "@/lib/data/public-home-catalog";
import { isMeramStore } from "@/lib/commerce/meram-profile";
import { VelvetStore } from "@/components/store/velvet-store";
import { isVelvetStore } from "@/lib/commerce/velvet-profile";
import { MeramStore } from "@/components/store/meram-store";
import { TogetherStore } from "@/components/store/together-store";
import { getGiftStoreSettings } from "@/lib/data/gift-orders";
import { getBrandDisplayLanguageBySlug } from "@/lib/data/brand-language";
import { loyaltyQrPath, publicLoyaltyLanguage } from "@/lib/loyalty/public-language";
import { getPublicLoyaltyLanding } from "@/lib/data/loyalty-landing";
import { signatureBrand } from "@/lib/menu/signature-brands";
import { SignatureMenu } from "@/components/menu/signature-menu";
import { defaultSignatureBrand } from "@/lib/menu/default-signature";
import { TeaBakeryMenu } from "@/components/menu/tea-bakery-menu";
import { JamilaMenu, JAMILA_SLUG } from "@/components/menu/jamila-menu";
import { FawaselStore } from "@/components/store/fawasel-store";
import { isFawaselStore } from "@/lib/commerce/fawasel-profile";
import { AldeemStore } from "@/components/store/aldeem-store";
import { isAldeemStore } from "@/lib/commerce/aldeem-profile";
import { isHospitalStore, MIND_HOSPITAL_SLUG } from "@/lib/commerce/hospital-profile";
import { WahedMasoubMenu } from "@/components/menu/wahed-masoub-menu";
import { WAHED_MASOUB_SLUG, WAHED_MASOUB_COLOR } from "@/lib/menu/wahed-masoub";
import { HospitalMenu } from "@/components/menu/hospital-menu";
import { getMenuDiscount } from "@/lib/data/menu-discount";
import { AwladAlIzz } from "@/components/menu/awlad-al-izz";
import { withAwladCatalogPreview } from "@/lib/data/awlad-preview";
import { AWLAD_SLUG, AWLAD_BLUE, isAwladAlIzz } from "@/lib/menu/awlad-al-izz";

import { AWJ_ID, AWJ_SLUG } from "@/lib/menu/awj";
import { AwjMenu } from "@/components/menu/awj-menu";
import { hekayaSignature, baytSignature } from "@/lib/menu/printed-signatures";
import { hekayaMenuForDisplay } from "@/lib/data/hekaya-menu";
import { HEKAYA_ID, HEKAYA_LOGO, HEKAYA_SLUG } from "@/lib/menu/hekaya";
import { hekayaMenuNotes } from "@/lib/menu/hekaya-catalog";
import { BAYT_ID, BAYT_SLUG, baytMenuForDisplay } from "@/lib/data/bayt-dimashqi-menu";
import { awjPreview } from "@/lib/data/awj-preview";
import { cookies } from "next/headers";
import { bilingualMenu } from "@/lib/coupons/config";
import { englishMenu } from "@/lib/menu/english-menu";
import { interfaceLanguageChoice, interfaceLanguageCookie } from "@/lib/i18n/interface-language";
import { InterfaceLanguageArea } from "@/components/i18n/interface-language";
import { MenuLanguageSwitch } from "@/components/menu/menu-language-refresh";

export const dynamic = "force-dynamic";
// Share the preview publication check between metadata and page rendering in one request.
const isPublicShowcase = cache(isPublicHomeMenuSlug);

type Props = { params: Promise<{ slug: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

export async function generateViewport({ params }: Props): Promise<Viewport> {
  const { slug } = await params;
  if (isLorcaPortfolio(slug)) return { themeColor: "#f2eee6", width: "device-width", initialScale: 1 };
  if (slug === "brand-6621f752c38c") return { themeColor: "#874f48", width: "device-width", initialScale: 1 };
  if (slug === "brand-18f326017591") return { themeColor: "#33251d", width: "device-width", initialScale: 1 };
  if (slug === "brand-58afc6014928") return { themeColor: "#101014", width: "device-width", initialScale: 1 };
  if (slug === "brand-a8d0bcc4c29a") return { themeColor: "#fdd703", width: "device-width", initialScale: 1 };
  if (slug === "brand-c2ff1a434dc9") return { themeColor: "#201512", width: "device-width", initialScale: 1 };
  if (slug === HEKAYA_SLUG) return { themeColor: "#fff2e5", width: "device-width", initialScale: 1 };
  if (slug === BAYT_SLUG) return { themeColor: "#fff6e7", width: "device-width", initialScale: 1 };
  if (slug === "brand-10620d3a586c") return { themeColor: "#0b1c35", width: "device-width", initialScale: 1 };
  if (isVelvetStore(slug)) return { themeColor: "#171413", width: "device-width", initialScale: 1 };
  if (slug === AWJ_SLUG) return { themeColor: "#faf7f1", width: "device-width", initialScale: 1 };
  if (slug === AWLAD_SLUG) return { themeColor: AWLAD_BLUE, width: "device-width", initialScale: 1 };
  return { themeColor: isMeramStore(slug) ? "#e2dcd7" : slug === WAHED_MASOUB_SLUG ? WAHED_MASOUB_COLOR : isAldeemStore(slug) ? "#6b347e" : isFawaselStore(slug) ? "#ff8500" : slug === JAMILA_SLUG ? "#5c5c5c" : "#102019", width: "device-width", initialScale: 1 };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const query = await searchParams;
  const showcase = query?.showcase === "1";
  const branch = typeof query?.branch === "string" ? query.branch : undefined;
  if (slug === "brand-8ad185ee82e3" && branch === "hospital") return { title: "MND | MND Café & Bakery", alternates: { canonical: `/menu/${MIND_HOSPITAL_SLUG}` } };
  if (showcase && !await isPublicShowcase(slug)) return { title: "المنيو غير متاح", robots: { index: false, follow: false } };
  const loyaltyBrand = await getPublicLoyaltyLanding(slug);
  if (loyaltyBrand) {
    const name = loyaltyBrand.identity.name;
    const first = await getBrandDisplayLanguageBySlug(slug);
    const language = first === "tr" ? publicLoyaltyLanguage(query?.lang, first) : "ar";
    return { title: `${name} | ${language === "tr" ? "Sadakat ve ödüller" : language === "en" ? "Loyalty and rewards" : "الولاء والمكافآت"}`,
      description: language === "tr" ? `${name} sadakat programına katılın ve damga toplayın` : language === "en" ? `Join the ${name} loyalty program and collect stamps` : `انضم إلى برنامج ولاء ${name} واجمع أختامك`,
      alternates: { canonical: `/loyalty/${loyaltyBrand.identity.slug}/qr` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  }
  const menu = await getStandaloneMenu(slug, showcase, branch);
  if (!menu) return { title: "المنيو غير متاح", robots: { index: false, follow: false } };
  if (isLorcaPortfolio(menu.slug) && menu.cafeId === LORCA_CAFE_ID) return {
    title: "لوركا | معرض الأعمال والتشطيبات الديكورية",
    description: "أعمال لوركا في العين وخدمات المايكروسمنت والتشطيبات الديكورية وطلبات الحجز والاستشارة",
    icons: { icon: "/lorca/logo.webp" },
    alternates: { canonical: lorcaPortfolioUrl({ branch: menu.branch?.slug }) },
    ...(showcase ? { robots: { index: false, follow: false } } : {}),
  };
  if ((menu.slug === HEKAYA_SLUG && menu.cafeId === HEKAYA_ID) || (menu.slug === BAYT_SLUG && menu.cafeId === BAYT_ID)) {
    const logo = menu.slug === HEKAYA_SLUG ? HEKAYA_LOGO : "/bayt-dimashqi/logo-clear-v1.webp";
    const title = `منيو ${menu.name}${menu.branch ? ` | ${menu.branch.name}` : ""}`;
    return { title, icons: { icon: logo }, openGraph: { title, images: [logo] },
      alternates: { canonical: `/menu/${menu.slug}${branch ? `?branch=${encodeURIComponent(branch)}` : ""}` },
      ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  }
  if (menu.cafeId === AWJ_ID) return { title: "AWJ CAFE | منيو أوج", description: "قهوة أوج والموهيتو والآيس كريم والحلويات", alternates: { canonical: `/menu/${menu.slug}` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  if (isAwladAlIzz(menu.cafeId)) return { title: `${menu.name} | المشروبات والمنيو`, description: "في ضيافة أولاد العز القهوة والمشروبات والمعجنات", alternates: { canonical: `/menu/${menu.slug}` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  if (isVelvetStore(menu.slug)) return { title: "فيلفت بوكس | ورد وهدايا", description: "اختر باقتك من فيلفت بوكس وأضف كلماتك وحدد موقع التسليم", alternates: { canonical: `/menu/${menu.slug}` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  if (isMeramStore(menu.slug)) return { title: "ميرام | ورود وهدايا", description: "اختر هديتك من ميرام وأضف كلمات الإهداء وحدد موقع التسليم", alternates: { canonical: `/menu/${menu.slug}` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  if (isAldeemStore(menu.slug)) return { title: "خيال الديم | حلا يكمّل حلو أيامك", description: "اكتشف تشكيلة سلسلة خيال الديم للحلويات من الكيك والتشيز والحلا واختَر ما يناسب لحظتك", alternates: { canonical: `/menu/${menu.slug}` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  if (isFawaselStore(menu.slug)) return { title: "فواصل | ستايلك كل يوم", description: "تسوّق أزياء وأحذية وإكسسوارات فواصل واختر تفاصيل إطلالتك وانضم إلى نادي فواصل", alternates: { canonical: `/menu/${menu.slug}` }, ...(showcase ? { robots: { index: false, follow: false } } : {}) };
  if (menu.slug === JAMILA_SLUG && menu.products.length === 0) return {
    title: `${menu.name} | قهوة ومخبوزات`, description: "أهلًا بك في جميلة قهوة ومخبوزات ولحظات جميلة قائمتنا قريبًا",
    ...(showcase ? { robots: { index: false, follow: false }, alternates: { canonical: `/menu/${slug}` } } : {}),
  };
  return {
    ...((menu.slug === "brand-10620d3a586c" || menu.slug === "brand-58afc6014928" || menu.slug === "brand-18f326017591") && menu.logoUrl ? { icons: { icon: menu.logoUrl } } : {}),
    title: `${menu.name}${menu.branch ? ` | ${menu.branch.name}` : ""} | ${menu.businessCategory === "pharmacies" ? "المتجر الإلكتروني" : menu.businessCategory === "gifts_flowers" ? "المنتجات والخدمات" : menu.businessCategory === "butcher_shops" ? "المنتجات" : "المنيو"}`,
    description: menu.businessCategory === "pharmacies" ? `تسوّق من متجر ${menu.name} الإلكتروني واطلب منتجاتك` : menu.businessCategory === "gifts_flowers" ? `اكتشف منتجات وخدمات ${menu.name} واختر هديتك بتفاصيلها` : menu.businessCategory === "butcher_shops" ? `اكتشف منتجات ${menu.name} والأصناف والأسعار والتفاصيل` : `اكتشف منيو ${menu.name} الأصناف والأسعار والمكونات والتفاصيل`,
    ...(showcase ? { robots: { index: false, follow: false }, alternates: { canonical: `/menu/${slug}` } } : {}),
  };
}

export default async function StandaloneMenuPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const showcase = query?.showcase === "1";
  const branch = typeof query?.branch === "string" ? query.branch : undefined;
  if (slug === "brand-8ad185ee82e3" && branch === "hospital") redirect(`/menu/${MIND_HOSPITAL_SLUG}${showcase ? "?showcase=1" : ""}`);
  if (showcase && !await isPublicShowcase(slug)) notFound();
  const loyaltyBrand = await getPublicLoyaltyLanding(slug);
  if (loyaltyBrand) redirect(loyaltyQrPath(loyaltyBrand.identity.slug, query?.lang, branch));
  const loaded = await getStandaloneMenu(slug, showcase, branch);
  if (!loaded) notFound();
  // Mr. Fish reads its menu in Arabic and English (user's word of 2026-12-06): the visitor's choice, Arabic first
  const bilingual = !showcase && bilingualMenu(loaded.cafeId);
  const choice = bilingual ? interfaceLanguageChoice((await cookies()).get(interfaceLanguageCookie)?.value) : null;
  const menu = bilingual && choice === "en" ? await englishMenu(loaded) : loaded;
  if (isLorcaPortfolio(menu.slug) && menu.cafeId === LORCA_CAFE_ID) {
    const initialKind = query?.request === "consultation" ? "consultation" : "booking";
    const selectedServiceId = typeof query?.service === "string" ? query.service : undefined;
    const portfolio = <LorcaPortfolio menu={menu} initialKind={initialKind} selectedServiceId={selectedServiceId} />;
    if (showcase) return <div inert>{portfolio}</div>;
    return <><PublicPageAnalytics slug={menu.slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{portfolio}</>;
  }
  const hekaya = menu.slug === HEKAYA_SLUG && menu.cafeId === HEKAYA_ID;
  if (hekaya || (menu.slug === BAYT_SLUG && menu.cafeId === BAYT_ID)) {
    const [catalog, program] = await Promise.all([
      hekaya ? hekayaMenuForDisplay(menu) : baytMenuForDisplay(menu),
      menu.loyaltyEnabled ? getPublicLoyaltyProgramBySlug(menu.slug) : null,
    ]);
    const key = menu.branch?.id ?? menu.slug;
    const brand = hekaya ? hekayaSignature : baytSignature;
    const content = <SignatureMenu key={key} menu={{ ...catalog, logoUrl: brand.logo }} brand={brand}
      loyalty={program?.enabled ? { purchasesRequired: program.purchasesRequired, rewardName: program.rewardName } : null}
      printedContacts={hekaya && !menu.branch ? hekayaMenuNotes : undefined} />;
    if (showcase) return <div inert>{content}</div>;
    return <><PublicPageAnalytics slug={menu.slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{content}</>;
  }
  if (menu.cafeId === AWJ_ID) {
    const catalog = awjPreview(menu);
    const program = menu.loyaltyEnabled ? await getPublicLoyaltyProgramBySlug(menu.slug) : null;
    const content = <AwjMenu menu={catalog} loyalty={Boolean(program?.enabled)} />;
    if (showcase) return <div inert>{content}</div>;
    return <>{catalog === menu && <><PublicPageAnalytics slug={menu.slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} /></>}{content}</>;
  }
  if (isAwladAlIzz(menu.cafeId)) {
    const catalog = withAwladCatalogPreview(menu);
    const program = menu.loyaltyEnabled ? await getPublicLoyaltyProgramBySlug(menu.slug) : null;
    const content = <AwladAlIzz menu={catalog.menu} showLoyalty={Boolean(program?.enabled)} />;
    return showcase ? <div inert>{content}</div> : <>{!catalog.preview && <PublicPageAnalytics slug={menu.slug} kind="menu_view" />}{content}</>;
  }
  if (isHospitalStore(menu.slug)) {
    const [program, discount] = await Promise.all([
      menu.loyaltyEnabled ? getPublicLoyaltyProgramBySlug(menu.slug).catch(() => null) : null,
      menu.cafeId ? getMenuDiscount(menu.cafeId).catch(() => null) : null,
    ]);
    const loyalty = program?.enabled ? { purchasesRequired: program.purchasesRequired, rewardName: program.rewardName } : null;
    const hospital = <HospitalMenu menu={menu} loyalty={loyalty} discount={discount} />;
    return showcase ? <div inert>{hospital}</div> : <><PublicPageAnalytics slug={menu.slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{hospital}</>;
  }
  if (menu.businessCategory === "hair_salons") redirect(`/salon/${menu.slug}`);
  const fawasel = isFawaselStore(menu.slug);
  const aldeem = isAldeemStore(menu.slug);
  const meram = isMeramStore(menu.slug);
  const velvet = isVelvetStore(menu.slug);
  const giftStore = velvet || meram || menu.businessCategory === "gifts_flowers" || fawasel || aldeem;
  const teaBakery = menu.slug === "brand-9010051467ed";
  const jamila = menu.slug === JAMILA_SLUG && menu.products.length === 0;
  const signature = signatureBrand(menu.slug, menu.branch?.slug) || defaultSignatureBrand(menu);
  const program = (menu.slug === WAHED_MASOUB_SLUG || jamila || teaBakery || giftStore || signature || menu.slug === "brand-10620d3a586c" || isLocoMenu(menu.slug)) && menu.loyaltyEnabled
    ? await getPublicLoyaltyProgramBySlug(menu.slug).catch(() => null) : null;
  const loyalty = program?.enabled ? { purchasesRequired: program.purchasesRequired, rewardName: program.rewardName } : null;
  // Gallery frames are genuine public menus, without visitor/customer tracking or interactions.
  const storeSettings = giftStore ? await getGiftStoreSettings(menu.slug).catch(() => null) : null;
  if (meram || velvet) {
    const trackingToken = typeof query?.order === "string" && /^[a-zA-Z0-9_-]{32,150}$/.test(query.order) ? query.order : "";
    const FlowerStore = velvet ? VelvetStore : MeramStore;
    const storefront = <FlowerStore menu={menu} settings={storeSettings} loyaltyEnabled={Boolean(program?.enabled)} initialTracking={trackingToken} />;
    if (showcase) return <div inert>{storefront}</div>;
    return <><PublicPageAnalytics slug={slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{storefront}</>;
  }
  if (aldeem) {
    const storefront = <AldeemStore menu={menu} settings={storeSettings} loyalty={loyalty} />;
    if (showcase) return <div inert>{storefront}</div>;
    return <><PublicPageAnalytics slug={slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{storefront}</>;
  }
  if (fawasel) {
    const storefront = <FawaselStore menu={menu} settings={storeSettings} loyalty={loyalty} />;
    if (showcase) return <div inert>{storefront}</div>;
    return <><PublicPageAnalytics slug={slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{storefront}</>;
  }
  const presentation = menu.slug === WAHED_MASOUB_SLUG ? <WahedMasoubMenu key={`${menu.slug}:${menu.branch?.id ?? "primary"}`} menu={menu} loyalty={loyalty} /> : jamila ? <JamilaMenu menu={menu} loyalty={loyalty} /> : teaBakery ? <TeaBakeryMenu key={`${menu.slug}:${menu.branch?.id ?? "primary"}`} menu={menu} loyalty={loyalty} /> : signature ? <SignatureMenu key={`${menu.slug}:${menu.branch?.id ?? "primary"}`} menu={menu} brand={signature} loyalty={loyalty} /> : giftStore && menu.slug === "brand-871ec6e243c0" ? <TogetherStore menu={menu} loyalty={loyalty} settings={storeSettings} /> : isLocoMenu(menu.slug) ? <LocoMenu menu={menu} loyalty={loyalty} /> : menu.slug === "brand-10620d3a586c" ? <FrenchCornerMenu menu={menu} loyalty={loyalty} /> : <BistroMenu menu={menu} />;
  if (showcase) return <div inert>{presentation}</div>;
  if (bilingual) return <><PublicPageAnalytics slug={slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} /><InterfaceLanguageArea initialChoice={choice === "en" ? "en" : choice === "ar" ? "ar" : null}>{presentation}<MenuLanguageSwitch rendered={choice === "en" ? "en" : "ar"} /></InterfaceLanguageArea></>;
  return <><PublicPageAnalytics slug={slug} kind="menu_view" /><MenuAutoRefresh slug={menu.slug} />{presentation}</>;
}

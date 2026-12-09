import { notFound } from "next/navigation";
import { getBrandDisplayLanguageBySlug } from "@/lib/data/brand-language";
import { LoyaltyQrLanding } from "@/components/loyalty/loyalty-qr-landing";
import { getBranchLoyaltyBrand } from "@/lib/data/loyalty-experience";
import { publicLoyaltyLanguage, publicLoyaltyLabel } from "@/lib/loyalty/public-language";
import { NorwegianLayer } from "@/components/i18n/norwegian-layer";
import { englishLoyaltyCopy, localizePublicProgram, publicProgramCopy } from "@/lib/loyalty/localize-public-copy";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ lang?: string | string[]; branch?: string | string[] }> };

export async function generateMetadata({ params, searchParams }: Props) {
  const language = publicLoyaltyLanguage((await searchParams).lang, await getBrandDisplayLanguageBySlug((await params).slug));
  return { title: language !== "ar" ? publicLoyaltyLabel(language, "Join the loyalty program") : "انضم إلى الولاء والمكافآت", robots: { index: false, follow: false } };
}

export default async function LoyaltyQrPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const first = await getBrandDisplayLanguageBySlug(slug);
  const query = await searchParams;
  if (query.branch !== undefined && (typeof query.branch !== "string" || !/^[a-f0-9-]{36}$/i.test(query.branch))) notFound();
  const language = publicLoyaltyLanguage(query.lang, first);
  const brand = await getBranchLoyaltyBrand(slug, query.branch);
  if (!brand?.program.enabled) notFound();
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "https://barndaksa.com").replace(/\/$/, "");
  const options = new URLSearchParams({ source: "qr" });
  if (first === "tr" || language !== publicLoyaltyLanguage(undefined, first)) options.set("lang", language);
  if (query.branch) options.set("branch", query.branch);
  const signupUrl = `${origin}/loyalty/${encodeURIComponent(slug)}?${options}`;
  const name = brand.identity.nameEn?.trim() || brand.identity.name;
  const translate = language !== "ar" ? await englishLoyaltyCopy([name, ...publicProgramCopy(brand.program)], language) : null;
  const identity = translate ? { ...brand.identity, name: translate(name) } : brand.identity;
  const program = translate ? localizePublicProgram(brand.program, translate) : brand.program;
  const landing = <LoyaltyQrLanding language={language} identity={identity} program={program} signupUrl={signupUrl} />;
  return first === "tr" ? <NorwegianLayer language="tr" active={false}>{landing}</NorwegianLayer> : landing;
}

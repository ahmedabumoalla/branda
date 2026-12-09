import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LorcaWorkDetail } from "@/components/lorca/portfolio";
import { getStandaloneMenu } from "@/lib/data/standalone-menu";
import { isLorcaPortfolio, LORCA_CAFE_ID, lorcaPortfolioUrl } from "@/lib/lorca/profile";
import { lorcaWorks } from "@/lib/lorca/works";

type Props = {
  params: Promise<{ slug: string; work: string }>;
  searchParams: Promise<{ branch?: string | string[] }>;
};

async function loadWork({ params, searchParams }: Props) {
  const { slug, work: key } = await params;
  if (!isLorcaPortfolio(slug)) notFound();
  const work = lorcaWorks.find(entry => entry.slug === key);
  if (!work) notFound();
  const { branch } = await searchParams;
  if (Array.isArray(branch)) notFound();
  const menu = await getStandaloneMenu(slug, false, branch);
  if (!menu || menu.cafeId !== LORCA_CAFE_ID) notFound();
  return { menu, work };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { menu, work } = await loadWork(props);
  return {
    title: `${work.title} | لوركا`,
    description: work.description,
    icons: { icon: "/lorca/logo.webp" },
    alternates: { canonical: lorcaPortfolioUrl({ work: work.slug, branch: menu.branch?.slug }) },
    openGraph: { images: [{ url: work.image, alt: work.alt }] },
  };
}

export default async function PortfolioWorkPage(props: Props) {
  const { menu, work } = await loadWork(props);
  return <LorcaWorkDetail work={work} menu={menu} />;
}

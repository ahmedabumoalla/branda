import Image from "next/image";
import { ArrowDownLeft, Share2 } from "lucide-react";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { MenuServices } from "./menu-services";
import s from "./triple-c-menu.module.css";

const art = "/brand-assets/triple-c";

const categoryPhotos = new Map<string, [string, number, number]>([
  ["القهوة الساخنة", ["hot", 1250, 233]],
  ["القهوة الباردة", ["cold", 1250, 232]],
  ["الشاي", ["tea", 1250, 233]],
  ["المشروبات", ["soda", 1250, 232]],
  ["البيتزا", ["pizza", 900, 560]],
  ["الفطائر", ["pastry", 950, 444]],
  ["الحلا", ["dessert", 900, 560]],
]);

export function TripleCCategoryPhoto({ name }: { name: string }) {
  const photo = categoryPhotos.get(name.trim());
  if (!photo) return null;
  const [file, width, height] = photo;
  return <Image src={`${art}/${file}.webp`} className={s.categoryPhoto}
    width={width} height={height} alt="" unoptimized loading="lazy" />;
}

type CoverProps = {
  menu: StandaloneMenu;
  loyalty: boolean;
};

export function TripleCCover({ menu, loyalty }: CoverProps) {
  return <section id="signature-top" className={s.cover} aria-label="منيو تريبل سي">
    <picture className={s.coverPhoto}>
      <source media="(orientation: portrait)" srcSet={`${art}/entrance-tall.webp`} />
      <Image src={`${art}/entrance-wide.webp`} alt="" width={1600} height={900} unoptimized loading="eager" fetchPriority="high" />
    </picture>
    <h1 className={s.coverIdentity} aria-label="تريبل سي">
      <Image src={`${art}/logo.webp`} alt="" width={606} height={402} unoptimized loading="eager" />
      <span dir="ltr" lang="en" aria-hidden="true">TRIPLE C</span>
    </h1>
    <div className={s.intro}>
      {menu.branch && <p>{menu.branch.name}</p>}
      <div className={s.coverActions}>
        <a href="#signature-catalog">تصفّح الأصناف <ArrowDownLeft size={18} aria-hidden="true" /></a>
        {loyalty && <a href="#signature-loyalty">بطاقة الولاء <ArrowDownLeft size={18} aria-hidden="true" /></a>}
      </div>
    </div>
  </section>;
}

export function TripleCMenuTools({ menu, share }: { menu: StandaloneMenu; share: () => void }) {
  return <nav className={s.tools} aria-label="خدمات المنيو">
    <button type="button" onClick={share} aria-label="مشاركة المنيو"><Share2 aria-hidden="true" /></button>
    <MenuServices menu={menu} compact />
  </nav>;
}

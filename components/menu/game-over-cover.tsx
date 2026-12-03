import Image from "next/image";
import { ArrowDownLeft, Share2 } from "lucide-react";
import { BrandLoyaltyEntry } from "./brand-loyalty-entry";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { MenuServices } from "./menu-services";
import s from "./game-over-cover.module.css";

const art = "/menu-art/game-over";

export function GameOverCover({ menu, loyalty, share }: { menu: StandaloneMenu; loyalty: boolean; share: () => void }) {
  const hasProducts = menu.products.length > 0;
  return <>
    <header id="signature-top" className={s.bar}>
      <span className={s.wordmark} dir="ltr" lang="en">GAME OVER</span>
      <nav aria-label="خدمات المنيو" className={s.tools}>
        <MenuServices menu={menu} compact />
        <button className={s.share} type="button" onClick={share} aria-label="مشاركة المنيو"><Share2 size={19} aria-hidden="true" /></button>
      </nav>
    </header>
    <section className={s.hero} aria-labelledby="game-over-title">
      <picture className={s.heroImage}>
        <source media="(max-width:620px)" srcSet={`${art}/hero-mobile.webp`} />
        <Image src={`${art}/hero.webp`} alt="" width={1440} height={960} unoptimized loading="eager" fetchPriority="high" />
      </picture>
      <div className={s.heroCopy}>
        <Image className={s.crest} src={`${art}/logo.webp`} alt={menu.name} width={320} height={320} unoptimized loading="eager" />
        <h1 id="game-over-title">منيو قيم أوفر</h1>
        {menu.branch && <p>{menu.branch.name}</p>}
        <div className={s.actions}>
          {hasProducts && <a href="#signature-catalog">تصفّح الأصناف <ArrowDownLeft aria-hidden="true" /></a>}
          {loyalty && <a href="#game-over-loyalty">بطاقة الولاء <ArrowDownLeft aria-hidden="true" /></a>}
        </div>
      </div>
    </section>
  </>;
}

export function GameOverLoyalty({ slug }: { slug: string }) {
  return <BrandLoyaltyEntry
    id="game-over-loyalty"
    slug={slug}
    name="قيم أوفر"
    logoUrl={`${art}/logo.webp`}
    logoEmphasis
    palette={{
      background: "#28282e", foreground: "#fff", muted: "#ead7af",
      cardBackground: "#151519", cardForeground: "#fff", cardBack: "#bc151c",
      actionBackground: "#e8c685", actionForeground: "#22190e",
    }}
  />;
}

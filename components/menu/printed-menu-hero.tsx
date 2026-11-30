import Image from "next/image";
import Link from "next/link";
import { ArrowDownLeft, Search, Share2, WalletCards } from "lucide-react";
import { trackBrandEngagement } from "@/lib/analytics/public-tracking";
import { signatureAsset, type SignatureBrand } from "@/lib/menu/signature-brands";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { MenuServices } from "./menu-services";
import s from "./printed-menu-hero.module.css";

type Props = {
  menu: StandaloneMenu;
  brand: SignatureBrand;
  loyalty: boolean;
  search: () => void;
  share: () => void;
};

export function PrintedMenuHero({ menu, brand, loyalty, search, share }: Props) {
  const fullCover = brand.key === "bayt";
  const logo = <Image src={brand.logo} width={240} height={220} alt={brand.arabic} unoptimized loading="eager" />;
  return <section className={s.cover} data-brand={brand.key} id="signature-top" aria-labelledby="signature-title">
    <div className={s.identity}>
      <div className={s.utilities}>
        <MenuServices menu={menu} compact />
        <button type="button" onClick={search} aria-label="ابحث في المنيو"><Search /></button>
      </div>
      {!fullCover && <div className={s.mark}>{logo}</div>}
      <button className={s.share} type="button" onClick={share} aria-label="شارك المنيو"><Share2 /></button>
    </div>
    <div className={s.scene}>
      <picture>
        <source media="(max-width: 700px)" srcSet={signatureAsset(brand.hero, true)} />
        <img src={signatureAsset(brand.hero)} width={1480} height={900} fetchPriority="high" loading="eager"
          alt={brand.key === "hekaya" ? "لاتيه وكريب بالشوكولاتة" : "مشاوي شامية على الفحم"} />
      </picture>
      {fullCover && <h1 className={s.centerMark} id="signature-title">{logo}</h1>}
      <div className={s.copy}>
        {!fullCover && <h1 id="signature-title">{brand.headline} <em>{brand.emphasis}</em></h1>}
        <div className={s.actions}>
          <a href="#signature-catalog">تصفح المنيو<ArrowDownLeft aria-hidden="true" /></a>
          {!fullCover && loyalty && <Link href={`/loyalty/${encodeURIComponent(menu.slug)}?source=menu`} onClick={() => trackBrandEngagement(menu.slug, "menu_loyalty_click")}><WalletCards aria-hidden="true" />بطاقة الولاء</Link>}
        </div>
      </div>
    </div>
  </section>;
}

import Image from "next/image";
import { Search, Share2 } from "lucide-react";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { MenuServices } from "./menu-services";
import s from "./pastola-cover.module.css";

/** FineDine and the owner's catalogue both use Arabic | English dish names. */
export function PastolaName({ name }: { name: string }) {
  const [arabic, ...english] = name.split("|").map(part => part.trim());
  return <><span dir="auto">{arabic}</span>{english.length > 0 && <small lang="en" dir="ltr" className={s.english}>{english.join(" | ")}</small>}</>;
}

type Props = {
  menu: StandaloneMenu;
  search: () => void;
  share: () => void;
  select: (id: string) => void;
};

export function PastolaCover({ menu, search, share, select }: Props) {
  const pizza = menu.products.find(product => product.available && /burrata pizza|بيتزا البوراتا/i.test(product.name) && product.images[0]?.url);
  const photo = pizza?.images[0]?.url;
  const src = !photo || photo.includes("da18034e-9458-48ca-bddb-edac0152ac77") ? "/menu-art/pastola/burrata.webp" : photo;
  return <section id="signature-top" aria-labelledby="pastola-title" className={s.cover}>
    <Image unoptimized priority fill sizes="100vw" src={src} className={s.photo} alt={pizza?.name.split("|")[0].trim() || "بيتزا البوراتا من باستولا"} />
    {pizza && <button type="button" className={s.dish} onClick={() => select(pizza.id)} aria-label={`تفاصيل ${pizza.name}`} />}
    <div className={s.top}>
      <h1 id="pastola-title" className={s.identity}>
        <Image unoptimized src="/menu-art/pastola/logo-ink.webp" alt={menu.branch ? `منيو باستولا · ${menu.branch.name}` : "منيو باستولا"} width={970} height={307} />
      </h1>
      <nav aria-label="خدمات منيو باستولا" className={s.tools}>
        <MenuServices menu={menu} compact />
        <button type="button" onClick={search} aria-label="البحث في المنيو"><Search aria-hidden="true" /></button>
        <button type="button" onClick={share} aria-label="مشاركة المنيو"><Share2 aria-hidden="true" /></button>
      </nav>
    </div>
  </section>;
}

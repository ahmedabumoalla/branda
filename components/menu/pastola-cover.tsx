import Image from "next/image";
import { Search, Share2 } from "lucide-react";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { MenuServices } from "./menu-services";
import base from "./bistro-menu.module.css";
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
};

export function PastolaCover({ menu, search, share }: Props) {
  return <section id="signature-top" aria-labelledby="pastola-title" className={s.cover}>
    <Image unoptimized priority fill sizes="100vw" src="/menu-art/pastola/dining-room.jpg" className={s.photo} alt="جلسات مطعم باستولا الإيطالي" />
    <div className={s.top}>
      <h1 id="pastola-title" className={base.screenReaderOnly}>
        {menu.branch ? `منيو باستولا · ${menu.branch.name}` : "منيو باستولا"}
      </h1>
      <nav aria-label="خدمات منيو باستولا" className={s.tools}>
        <MenuServices menu={menu} compact />
        <button type="button" onClick={search} aria-label="البحث في المنيو"><Search aria-hidden="true" /></button>
        <button type="button" onClick={share} aria-label="مشاركة المنيو"><Share2 aria-hidden="true" /></button>
      </nav>
    </div>
  </section>;
}

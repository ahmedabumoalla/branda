"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import type { SignatureBrand } from "@/lib/menu/signature-brands";
import type { AwladSection } from "@/lib/menu/awlad-al-izz-catalog";
import { isCommerceBusinessCategory } from "@/lib/commerce/business-category";
import styles from "./menu-pdf-download.module.css";

type Props = { cafeSlug: string; branchId?: string | null; section?: AwladSection };

export function MenuPdfDownload({ cafeSlug, branchId, section }: Props) {
  const busy = useRef(false);
  const [progress, setProgress] = useState("");
  const [notice, setNotice] = useState("");

  async function download() {
    if (busy.current) return;
    busy.current = true;
    setProgress("جارٍ تجهيز المنيو");
    setNotice("");
    try {
      const query = new URLSearchParams({ brand: cafeSlug });
      if (branchId) query.set("branch", branchId);
      if (section) query.set("section", section);
      const response = await fetch("/api/owner/menu-pdf?" + query, { cache: "no-store" });
      if (!response.ok) {
        setNotice(response.status === 404 ? "لا يوجد منيو منشور لهذا الاختيار" : "تعذّر تحميل المنيو من حساب العلامة");
        return;
      }
      const { menu, brand }: { menu: StandaloneMenu; brand: SignatureBrand | null } = await response.json();
      if (!menu.products.some(p => p.available || isCommerceBusinessCategory(menu.businessCategory))) {
        setNotice("أضف أصنافًا متاحة إلى المنيو أولًا");
        return;
      }
      const [{ downloadMenuPdf }, { menuPdfIdentity }] = await Promise.all([
        import("@/lib/export/menu-pdf"), import("./menu-pdf-identity"),
      ]);
      const missing = await downloadMenuPdf(menu, await menuPdfIdentity(menu, brand), setProgress);
      setNotice(missing ? `تم تجهيز الملف وتعذّر تضمين صور ${missing} من الأصناف` : "ملف المنيو جاهز");
    } catch {
      setNotice("تعذّر تجهيز الملف، أعد المحاولة");
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  return <div className={styles.action} dir="rtl">
    <button type="button" onClick={download} disabled={Boolean(progress)}>
      <Download size={18} aria-hidden="true" />{progress || "تحميل المنيو PDF"}
    </button>
    <span role="status">{notice}</span>
  </div>;
}

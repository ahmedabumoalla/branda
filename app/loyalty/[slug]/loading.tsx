"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { publicLoyaltyLanguage } from "@/lib/loyalty/public-language";
import s from "@/components/menu/loyalty-navigation.module.css";

function LoadingMessage() {
  const requested = useSearchParams().get("lang");
  if (requested !== "ar" && requested !== "en" && requested !== "tr") return null;
  const language = publicLoyaltyLanguage(requested, requested);
  const en = language !== "ar";
  return <div lang={language} dir={en ? "ltr" : "rtl"}>
    <p>{language === "tr" ? "Sadakat kartınız açılıyor" : en ? "Opening your loyalty card" : "جار فتح بطاقتك"}</p>
    <small>{language === "tr" ? "Kartınız birazdan hazır olacak" : en ? "Your card will be ready in a moment" : "لحظات وتكون بطاقتك بين يديك"}</small>
  </div>;
}

export default function Loading() {
  return <main className={s.loading} role="status" aria-busy="true" aria-live="polite">
    <LoaderCircle className={s.spinner} aria-hidden="true" />
    <Suspense fallback={null}><LoadingMessage /></Suspense>
  </main>;
}

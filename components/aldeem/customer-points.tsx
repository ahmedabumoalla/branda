"use client";

import { useAldeemAutoLoad } from "./use-auto-load";
import { useRef, useState } from "react";
import { getPoints } from "@/app/actions/erp-points";
import type { PointsSnapshot } from "@/lib/erp/points";
import { PointsWorkspace, type PointView } from "./points";
import { Action, aldeem as s } from "./aldeem-ui";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { usePageCan } from "./people/page-capability";
import { AldeemSkeleton } from "./skeleton";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";

export function AldeemCustomerPoints() {
  // Adjusting points follows the «إضافة» tick on this page; the database checks the same tick
  const pointsPage = usePageCan("customer-points");
  const view: PointView = "ledger";
  const [snapshot, setSnapshot] = useState<PointsSnapshot | null>(() => peekAldeem<PointsSnapshot>("points:all"));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  async function load(fresh = false) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    if (fresh) invalidateAldeem("points:all");
    try { const result = await cachedAldeem("points:all", () => getPoints({}, "khayal-aldeem")); if (result.ok) setSnapshot(result.data); else setError(result.message); }
    catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { busy.current = false; setPending(false); }
  }
  // The balances open with the page; coming back shows the copy read a moment ago
  useAldeemAutoLoad(() => load());
  return <section className={s.page} dir="rtl"><div className={s.toolbar}><Link className={s.button} href="/aldeem/account" target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />صفحة العميل</Link><Action onClick={() => void load(true)} disabled={pending} help="يعرض أرصدة النقاط وحركات الاكتساب والاستبدال الفعلية">{pending ? "جار التحديث" : error ? "إعادة المحاولة" : "تحديث"}</Action></div>{error && <p role="alert" className={s.error}>{error}</p>}{!snapshot && !error && <AldeemSkeleton label="جار تحميل أرصدة النقاط" rows={6} />}{snapshot ? <PointsWorkspace initialView={view} key={JSON.stringify(snapshot)} initialSnapshot={{ ...snapshot, canManage: pointsPage.owner ? snapshot.canManage : pointsPage.can("create") }} /> : error && <div className={s.panel}><div className={s.empty}><strong>نقاط العملاء والاكتساب والاستبدال</strong><span>تعذر تحميل الأرصدة يمكنك إعادة المحاولة</span></div></div>}</section>;
}

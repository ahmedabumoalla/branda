"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, CalendarClock, Coins, Gift, LogOut, Percent, Receipt, RotateCcw, ScrollText, Sparkles, Wallet } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import {
  readAldeemCustomerInvoiceAction, readAldeemCustomerInvoicesAction, readAldeemCustomerLedgerAction, signOutAldeemCustomerAction,
} from "@/app/actions/aldeem-customer-portal";
import { POINTS_KIND_LABEL, type AldeemCustomerInvoice, type AldeemCustomerInvoices, type AldeemCustomerLedger, type AldeemCustomerPortal } from "@/lib/aldeem/customer-portal";
import s from "./customer-portal.module.css";

const num = (value: number | null | undefined, digits = 0) => (value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 3) });
const money = (value: number | null | undefined) => `${num(value, 2)} ر.س`;
const when = (value: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
const whenTime = (value: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value));
type Tab = "ledger" | "invoices" | "rules";

/** The customer's own page: wallet first, then the ledger, invoices and the earning rules. Each tab reads once when first opened */
export function AldeemCustomerAccount({ portal }: { portal: AldeemCustomerPortal }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("ledger");
  const [ledger, setLedger] = useState<AldeemCustomerLedger | null>(null);
  const [invoices, setInvoices] = useState<AldeemCustomerInvoices | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const points = portal.points;

  useEffect(() => {
    let live = true;
    if (tab === "ledger" && !ledger) readAldeemCustomerLedgerAction(0).then(result => { if (live) { if (result.ok) setLedger(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    if (tab === "invoices" && !invoices) readAldeemCustomerInvoicesAction(0).then(result => { if (live) { if (result.ok) setInvoices(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [tab, ledger, invoices]);

  async function more() {
    setBusy(true);
    try {
      if (tab === "ledger" && ledger) {
        const result = await readAldeemCustomerLedgerAction(ledger.rows.length);
        if (result.ok) setLedger({ total: result.data.total, rows: [...ledger.rows, ...result.data.rows] }); else setError(result.message);
      } else if (tab === "invoices" && invoices) {
        const result = await readAldeemCustomerInvoicesAction(invoices.rows.length);
        if (result.ok) setInvoices({ total: result.data.total, rows: [...invoices.rows, ...result.data.rows] }); else setError(result.message);
      }
    } catch { setError("تعذر الاتصال"); }
    finally { setBusy(false); }
  }
  async function signOut() {
    await signOutAldeemCustomerAction().catch(() => undefined);
    router.replace("/aldeem/account/login"); router.refresh();
  }

  return <main className={s.page} dir="rtl">
    <header className={s.top}>
      <div className={s.bar}>
        <div className={s.logo}><Image src="/aldeem/logo.webp" alt={portal.brand} width={389} height={73} priority /></div>
        <button type="button" className={s.signOut} onClick={() => void signOut()}><LogOut size={16} aria-hidden="true" />تسجيل الخروج</button>
      </div>
      <div className={s.greeting}>
        <small>صفحة عملاء الديم</small>
        <h1>{portal.name ? `أهلًا ${portal.name}` : "أهلًا بك"}</h1>
        <p dir="ltr" style={{ textAlign: "right" }}>{portal.phone}</p>
      </div>
    </header>

    <div className={s.body}>
      <section className={s.wallet} aria-label="رصيد النقاط">
        <div className={s.balance}>
          <small>رصيد نقاطك</small>
          <strong>{num(points.balance)}</strong>
          <span>{points.enabled ? `تعادل ${money(points.value)} عند الشراء` : "برنامج النقاط متوقف حاليًا"}</span>
          {points.nextExpiry && <span className={s.expiry}><CalendarClock size={15} aria-hidden="true" />{num(points.nextExpiry.points)} نقطة تنتهي في {when(points.nextExpiry.at)}</span>}
        </div>
        <div className={s.figures}>
          <div className={s.figure}><small>نقاط اكتسبتها</small><strong>{num(points.earned)}</strong></div>
          <div className={s.figure}><small>نقاط استبدلتها</small><strong>{num(points.redeemed)}</strong></div>
          <div className={s.figure}><small>فواتيرك</small><strong>{num(portal.invoices.count)}</strong></div>
          <div className={s.figure}><small>إجمالي مشترياتك</small><strong>{money(portal.invoices.spent)}</strong></div>
        </div>
      </section>

      <nav className={s.tabs} role="tablist" aria-label="أقسام صفحتك">
        <button type="button" role="tab" aria-selected={tab === "ledger"} onClick={() => setTab("ledger")}><ScrollText size={16} aria-hidden="true" />حركة النقاط</button>
        <button type="button" role="tab" aria-selected={tab === "invoices"} onClick={() => setTab("invoices")}><Receipt size={16} aria-hidden="true" />فواتيري</button>
        <button type="button" role="tab" aria-selected={tab === "rules"} onClick={() => setTab("rules")}><Sparkles size={16} aria-hidden="true" />كيف أكسب وأستبدل</button>
      </nav>
      {error && <p className={s.error} role="alert">{error}</p>}

      {tab === "ledger" && (!ledger ? <div className={s.skeleton} role="status" aria-label="جار تحميل حركة النقاط" />
        : ledger.rows.length ? <section className={s.panel} aria-label="حركة النقاط">
          {ledger.rows.map(row => <div key={row.id} className={s.row}>
            <span className={s.badge} data-tone={row.kind} aria-hidden="true">{row.kind === "earn" ? <ArrowDownLeft size={19} /> : row.kind === "redeem" ? <ArrowUpRight size={19} /> : <RotateCcw size={19} />}</span>
            <span className={s.rowText}><strong>{POINTS_KIND_LABEL[row.kind]}{row.number ? ` · فاتورة ${row.number}` : ""}</strong>
              <small>{[row.branch ?? "بدون فرع", whenTime(row.at), row.kind === "redeem" && row.amount ? `خصم ${money(row.amount)}` : null, row.expiresAt && row.points > 0 ? `تنتهي ${when(row.expiresAt)}` : null].filter(Boolean).join(" · ")}</small></span>
            <span className={s.amount} data-sign={row.points >= 0 ? "plus" : "minus"}>{row.points >= 0 ? "+" : "−"}{num(Math.abs(row.points))}</span>
          </div>)}
          {ledger.rows.length < ledger.total && <div className={s.more}><button type="button" disabled={busy} onClick={() => void more()}>{busy ? "جار التحميل" : "عرض المزيد"}</button></div>}
        </section>
        : <div className={`${s.panel} ${s.empty}`}><Coins size={30} aria-hidden="true" /><strong>لا توجد حركة نقاط بعد</strong><span>تظهر هنا النقاط التي تكسبها مع كل فاتورة</span></div>)}

      {tab === "invoices" && (!invoices ? <div className={s.skeleton} role="status" aria-label="جار تحميل الفواتير" />
        : invoices.rows.length ? <section className={s.panel} aria-label="فواتيري">
          {invoices.rows.map(row => <button key={row.id} type="button" className={`${s.row} ${s.rowButton}`} onClick={() => setOpenId(row.id)}>
            <span className={s.badge} data-tone={row.kind === "refund" ? "refund" : "earn"} aria-hidden="true">{row.kind === "refund" ? <RotateCcw size={19} /> : <Receipt size={19} />}</span>
            <span className={s.rowText}><strong>{row.kind === "refund" ? "فاتورة مرتجع" : "فاتورة ضريبية مبسطة"} {row.number}</strong><small>{[row.branch ?? "", whenTime(row.at), `الضريبة ${money(row.tax)}`].filter(Boolean).join(" · ")}</small></span>
            <span className={s.amount} data-sign={row.kind === "refund" ? "minus" : undefined}>{money(row.total)}</span>
          </button>)}
          {invoices.rows.length < invoices.total && <div className={s.more}><button type="button" disabled={busy} onClick={() => void more()}>{busy ? "جار التحميل" : "عرض المزيد"}</button></div>}
        </section>
        : <div className={`${s.panel} ${s.empty}`}><Receipt size={30} aria-hidden="true" /><strong>لا توجد فواتير مرتبطة برقمك</strong><span>اطلب من الكاشير تسجيل رقم جوالك على الفاتورة</span></div>)}

      {tab === "rules" && <section className={s.panel} aria-label="قواعد النقاط"><div className={s.rules}>
        <article className={s.rule}><Gift size={22} aria-hidden="true" /><strong>تكسب مع كل شراء</strong><p>{num(portal.rules.earnPerRiyal, 0)} نقطة لكل ريال{portal.rules.minInvoice ? ` للفواتير من ${money(portal.rules.minInvoice)}` : ""}</p></article>
        <article className={s.rule}><Wallet size={22} aria-hidden="true" /><strong>قيمة النقطة</strong><p>كل نقطة تساوي {num(portal.rules.pointValue, 2)} ريال عند الدفع بها في أي فرع</p></article>
        <article className={s.rule}><Percent size={22} aria-hidden="true" /><strong>الاستبدال</strong><p>من {num(portal.rules.minRedeemPoints)} نقطة، وحتى {num(portal.rules.maxRedeemPercent)}٪ من قيمة الفاتورة</p></article>
        <article className={s.rule}><CalendarClock size={22} aria-hidden="true" /><strong>الصلاحية</strong><p>{portal.rules.expiryDays ? `تنتهي النقاط بعد ${num(portal.rules.expiryDays)} يومًا من اكتسابها` : "لا تنتهي النقاط"}</p></article>
      </div></section>}
    </div>
    {openId && <InvoiceWindow id={openId} onClose={() => setOpenId(null)} />}
  </main>;
}

function InvoiceWindow({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<AldeemCustomerInvoice | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    readAldeemCustomerInvoiceAction(id).then(result => { if (live) { if (result.ok) setData(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [id]);
  return <AldeemDialog open title={data ? `${data.kind === "refund" ? "فاتورة مرتجع" : "فاتورة ضريبية مبسطة"} ${data.number}` : "الفاتورة"} subtitle={data ? whenTime(data.at) : undefined}
    icon={<Receipt size={20} />} size="lg" onClose={onClose}>
    {!data ? error ? <p className={s.error} role="alert">{error}</p> : <div className={s.skeleton} role="status" aria-label="جار فتح الفاتورة" />
      : <div className={s.invoice}>
        <div className={s.invoiceHead}>
          <div><small>البائع</small><strong>{data.seller.name}</strong></div>
          <div><small>الفرع</small><strong>{data.seller.branch ?? "—"}</strong></div>
          <div><small>الرقم الضريبي</small><strong dir="ltr">{data.seller.taxNumber ?? "—"}</strong></div>
          <div><small>نسبة الضريبة</small><strong>{num(data.vatRate)}٪ {data.taxInclusive ? "شاملة" : "مضافة"}</strong></div>
        </div>
        <div className={s.linesWrap}><table className={s.lines}>
          <thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>قبل الضريبة</th><th>الضريبة</th></tr></thead>
          <tbody>{data.lines.map((line, index) => <tr key={index}><td>{line.name}</td><td>{num(line.quantity)} {line.unit ?? ""}</td><td>{num(line.price, 2)}</td><td>{num(line.net, 2)}</td><td>{num(line.tax, 2)}</td></tr>)}</tbody>
        </table></div>
        <div className={s.totals}>
          <div><span>المجموع</span><span>{money(data.subtotal)}</span></div>
          {data.discount > 0 && <div><span>الخصم</span><span>{money(data.discount)}</span></div>}
          <div><span>ضريبة القيمة المضافة</span><span>{money(data.tax)}</span></div>
          <div><span>الإجمالي</span><span>{money(data.total)}</span></div>
        </div>
        {data.points.length > 0 && <p className={s.expiry}><Coins size={15} aria-hidden="true" />{data.points.map(p => `${POINTS_KIND_LABEL[p.kind]} ${num(Math.abs(p.points))} نقطة`).join(" · ")}</p>}
      </div>}
  </AldeemDialog>;
}

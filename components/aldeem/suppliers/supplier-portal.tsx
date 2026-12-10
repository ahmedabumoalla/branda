"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ClipboardList, FileText, HandCoins, LogOut, Package, Percent, ReceiptText, RotateCcw, ScrollText } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { readAldeemSupplierInvoiceAction, readAldeemSupplierOrderAction, readAldeemSupplierStatementAction, signOutAldeemSupplierAction } from "@/app/actions/aldeem-supplier-portal";
import { DISCOUNT_SCOPE } from "@/lib/aldeem/suppliers";
import {
  ALDEEM_SUPPLIER_LOGIN, SUPPLIER_ORDER_STATUS, SUPPLIER_PAYMENT_KIND,
  type SupplierPortal, type SupplierPortalDocument, type SupplierPortalOrderDetail, type SupplierPortalStatementLine,
} from "@/lib/aldeem/supplier-portal";
import c from "@/components/aldeem/customer/customer-portal.module.css";
import f from "@/components/aldeem/families/families.module.css";
import s from "./supplier-portal.module.css";

type Tab = "orders" | "invoices" | "returns" | "payments" | "statement" | "products";
const money = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (value: number) => value.toLocaleString("ar-SA", { maximumFractionDigits: 3 });
const count = (value: number) => value.toLocaleString("ar-SA");
const day = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric" }).format(new Date(value.length === 10 ? `${value}T12:00:00+03:00` : value)) : "—";

/** The supplier's own page: purchase orders issued to it, its invoices and returns, payments, balance, statement, products and agreed discounts */
export function AldeemSupplierPortal({ portal }: { portal: SupplierPortal }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("orders");
  const [leaving, setLeaving] = useState(false);
  const [opened, setOpened] = useState<{ kind: "invoice" | "order"; id: string } | null>(null);
  const invoiced = portal.invoices.reduce((sum, row) => sum + row.total, 0);
  const paid = portal.payments.reduce((sum, row) => sum + row.total, 0);
  const returned = portal.returns.reduce((sum, row) => sum + row.total, 0);
  const openOrders = portal.orders.filter(row => row.status === "approved").length;

  async function signOut() {
    setLeaving(true);
    await signOutAldeemSupplierAction().catch(() => undefined);
    router.replace(ALDEEM_SUPPLIER_LOGIN); router.refresh();
  }
  const tabs: [Tab, string, typeof FileText][] = [["orders", "أوامر الشراء", ClipboardList], ["invoices", "الفواتير", ReceiptText], ["returns", "المرتجعات", RotateCcw],
    ["payments", "الدفعات", HandCoins], ["statement", "كشف الحساب", ScrollText], ["products", "الأصناف والخصومات", Package]];

  return <main className={c.page} dir="rtl">
    <header className={c.top}>
      <div className={c.bar}>
        <div className={c.logo}><Image src="/aldeem/logo.webp" alt={portal.brand.name} width={389} height={73} priority /></div>
        <button type="button" className={c.signOut} disabled={leaving} onClick={() => void signOut()}><LogOut size={16} aria-hidden="true" />{leaving ? "جار الخروج" : "تسجيل الخروج"}</button>
      </div>
      <div className={c.greeting}>
        <small>بوابة موردي الديم</small>
        <h1 className={s.name}>{portal.supplier.name}</h1>
        <p>{[portal.supplier.taxNumber ? `الرقم الضريبي ${portal.supplier.taxNumber}` : "", portal.supplier.commercialRegistration ? `السجل التجاري ${portal.supplier.commercialRegistration}` : ""].filter(Boolean).join(" · ") || portal.brand.name}</p>
      </div>
    </header>

    <div className={c.body}>
      <section className={c.wallet} aria-label="رصيدك لدى الديم">
        <div className={c.balance}>
          <small>{portal.balance >= 0 ? "المستحق لك لدى الديم" : "رصيد لصالح الديم"}</small>
          <strong>{money(Math.abs(portal.balance))}</strong>
          <span>ريال سعودي من دفاتر الديم</span>
        </div>
        <div className={c.figures}>
          <div className={c.figure}><small>إجمالي الفواتير</small><strong>{money(invoiced)}</strong></div>
          <div className={c.figure}><small>المسدد لك</small><strong>{money(paid)}</strong></div>
          <div className={c.figure}><small>المرتجعات</small><strong>{money(returned)}</strong></div>
          <div className={c.figure}><small>أوامر بانتظار التوريد</small><strong>{count(openOrders)}</strong></div>
        </div>
      </section>

      <nav className={`${c.tabs} ${s.tabs}`} role="tablist" aria-label="أقسام صفحتك">{tabs.map(([value, label, Icon]) =>
        <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}><Icon size={16} aria-hidden="true" />{label}</button>)}</nav>

      {tab === "orders" && (portal.orders.length ? <section className={c.panel} aria-label="أوامر الشراء">{portal.orders.map(order => <button key={order.id} type="button" className={`${c.row} ${c.rowButton}`} onClick={() => setOpened({ kind: "order", id: order.id })}>
        <span className={c.badge} aria-hidden="true"><ClipboardList size={19} /></span>
        <span className={c.rowText}><strong>أمر شراء {order.number}</strong><small>{day(order.date)}{order.dueDate ? ` · التوريد قبل ${day(order.dueDate)}` : ""} · {count(order.lines)} صنف · <span className={f.state} data-tone={SUPPLIER_ORDER_STATUS[order.status].tone}>{SUPPLIER_ORDER_STATUS[order.status].label}</span></small></span>
        <span className={s.end}><span className={c.amount}>{money(order.total)}</span><ChevronLeft size={16} aria-hidden="true" /></span>
      </button>)}</section> : <Empty icon={ClipboardList} title="لا توجد أوامر شراء صادرة لك" text="يظهر هنا كل أمر شراء تعتمده الديم باسمك" />)}

      {tab === "invoices" && (portal.invoices.length ? <section className={c.panel} aria-label="الفواتير">{portal.invoices.map(row => <button key={row.id} type="button" className={`${c.row} ${c.rowButton}`} onClick={() => setOpened({ kind: "invoice", id: row.id })}>
        <span className={c.badge} aria-hidden="true"><ReceiptText size={19} /></span>
        <span className={c.rowText}><strong>فاتورة مشتريات {row.number}</strong><small>{day(row.at)} · الضريبة {money(row.tax)} · المسدد {money(row.paid)} · المتبقي {money(Math.max(0, row.total - row.paid))}</small></span>
        <span className={s.end}><span className={c.amount}>{money(row.total)}</span><ChevronLeft size={16} aria-hidden="true" /></span>
      </button>)}</section> : <Empty icon={ReceiptText} title="لا توجد فواتير بعد" text="تظهر هنا فواتير المشتريات المسجلة باسمك في الديم" />)}

      {tab === "returns" && (portal.returns.length ? <section className={c.panel} aria-label="المرتجعات">{portal.returns.map(row => <button key={row.id} type="button" className={`${c.row} ${c.rowButton}`} onClick={() => setOpened({ kind: "invoice", id: row.id })}>
        <span className={c.badge} data-tone="refund" aria-hidden="true"><RotateCcw size={19} /></span>
        <span className={c.rowText}><strong>مرتجع مشتريات {row.number}</strong><small>{day(row.at)}{row.invoice ? ` · من الفاتورة ${row.invoice}` : ""} · الضريبة {money(row.tax)}</small></span>
        <span className={s.end}><span className={c.amount} data-sign="minus">{money(row.total)}</span><ChevronLeft size={16} aria-hidden="true" /></span>
      </button>)}</section> : <Empty icon={RotateCcw} title="لا توجد مرتجعات" text="يظهر هنا ما تعيده الديم إليك من فواتيرك" />)}

      {tab === "payments" && (portal.payments.length ? <section className={c.panel} aria-label="الدفعات">{portal.payments.map(row => <div key={row.id} className={c.row}>
        <span className={c.badge} data-tone="earn" aria-hidden="true"><HandCoins size={19} /></span>
        <span className={c.rowText}><strong>{row.kind === "journal" ? "دفعة مسددة لك" : SUPPLIER_PAYMENT_KIND[row.kind] ?? "دفعة"} {row.number}</strong><small>{day(row.at)}</small></span>
        <span className={c.amount} data-sign="plus">{money(row.total)}</span>
      </div>)}</section> : <Empty icon={HandCoins} title="لا توجد دفعات مسددة بعد" text="تظهر هنا كل دفعة تسددها الديم لك" />)}

      {tab === "statement" && <Statement />}

      {tab === "products" && <div className={s.stack}>
        {portal.items.length ? <section className={c.panel} aria-label="أصنافك لدى الديم"><header className={s.panelHead}><h2>أصنافك لدى الديم</h2><span>{count(portal.items.length)} صنف</span></header>
          <div className={s.tableWrap}><table className={f.lines}><thead><tr><th>الصنف</th><th>رمزك للصنف</th><th>الوحدة</th><th>آخر سعر شراء</th></tr></thead>
            <tbody>{portal.items.map((item, index) => <tr key={index}><td><strong>{item.name}</strong>{item.sku && <div className={f.muted}>{item.sku}</div>}</td><td dir="ltr" className={s.start}>{item.supplierSku || "—"}</td><td>{item.unit}</td><td className={f.money}>{item.lastPrice === null ? "—" : money(item.lastPrice)}</td></tr>)}</tbody></table></div></section>
          : <Empty icon={Package} title="لا توجد أصناف مسجلة لك" text="يربط فريق المشتريات أصنافك بملفك قبل أول طلب" />}
        {portal.discounts.length ? <section className={c.panel} aria-label="الخصومات المتفق عليها"><header className={s.panelHead}><h2>الخصومات المتفق عليها</h2><span>{count(portal.discounts.length)} خصم</span></header>
          <div className={s.tableWrap}><table className={f.lines}><thead><tr><th>الخصم</th><th>يشمل</th><th>القيمة</th><th>المدة</th><th>الحالة</th></tr></thead>
            <tbody>{portal.discounts.map(row => <tr key={row.number}><td><strong>{row.name}</strong><div className={f.muted}>{row.kind === "branch_supplier" ? `خصم فرع ${row.branch ?? ""}` : "خصم على مشترياتنا منك"}</div></td>
              <td>{DISCOUNT_SCOPE[row.scope]}{row.scope === "items" ? ` (${count(row.items)})` : row.scopeValue ? ` ${row.scopeValue}` : ""}</td>
              <td className={f.money}>{row.mode === "percent" ? `${qty(row.value)}٪` : `${money(row.value)} ر.س`}</td>
              <td className={f.muted}>{row.startsOn || row.endsOn ? `${day(row.startsOn)} إلى ${day(row.endsOn)}` : "مفتوح"}</td>
              <td><span className={f.state} data-tone={row.live ? "green" : "gold"}>{row.live ? "ساري" : "يبدأ لاحقًا"}</span></td></tr>)}</tbody></table></div></section>
          : <Empty icon={Percent} title="لا توجد خصومات متفق عليها" text="تظهر هنا الخصومات المعتمدة على مشتريات الديم منك" />}
      </div>}
    </div>
    {opened?.kind === "invoice" && <InvoiceWindow id={opened.id} onClose={() => setOpened(null)} />}
    {opened?.kind === "order" && <OrderWindow id={opened.id} onClose={() => setOpened(null)} />}
  </main>;
}

function Empty({ icon: Icon, title, text }: { icon: typeof FileText; title: string; text: string }) {
  return <div className={`${c.panel} ${c.empty}`}><Icon size={30} aria-hidden="true" /><strong>{title}</strong><span>{text}</span></div>;
}

/** The statement loads when its tab opens, so the page itself opens with the summary only */
function Statement() {
  const [lines, setLines] = useState<SupplierPortalStatementLine[] | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    readAldeemSupplierStatementAction().then(result => { if (live) { if (result.ok) { setLines(result.data); setError(""); } else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال حاول مجددًا"); });
    return () => { live = false; };
  }, [version]);
  if (error) return <div className={`${c.error} ${s.retry}`} role="alert"><span>{error}</span><button type="button" className={f.ghost} onClick={() => { setError(""); setVersion(value => value + 1); }}>إعادة المحاولة</button></div>;
  if (!lines) return <div className={c.skeleton} role="status" aria-label="جار تحميل كشف الحساب" />;
  if (!lines.length) return <Empty icon={ScrollText} title="لا توجد حركات بعد" text="يظهر هنا كل فاتورة ومرتجع وسداد بترتيبه" />;
  return <section className={c.panel} aria-label="كشف الحساب"><div className={s.tableWrap}><table className={f.lines}>
    <thead><tr><th>التاريخ</th><th>البيان</th><th>لك</th><th>عليك أو مسدد</th><th>الرصيد لك</th></tr></thead>
    <tbody>{lines.map(row => <tr key={row.id}><td className={f.muted}>{day(row.at)}</td><td>{row.kind ? `${SUPPLIER_PAYMENT_KIND[row.kind] ?? "مستند"}${row.number ? ` ${row.number}` : ""}` : "رصيد افتتاحي أو قيد"}</td>
      <td className={f.money}>{row.credit ? money(row.credit) : "—"}</td><td className={f.money}>{row.debit ? money(row.debit) : "—"}</td>
      <td className={`${f.money} ${f.owed}`}>{money(row.balance)}</td></tr>)}</tbody></table></div></section>;
}

function InvoiceWindow({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<SupplierPortalDocument | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    readAldeemSupplierInvoiceAction(id).then(result => { if (live) { if (result.ok) setData(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال حاول مجددًا"); });
    return () => { live = false; };
  }, [id]);
  return <AldeemDialog open title={data ? `${data.kind === "refund" ? "مرتجع مشتريات" : "فاتورة مشتريات"} ${data.number}` : "المستند"} subtitle={data ? day(data.at) : undefined}
    icon={<ReceiptText size={20} />} size="lg" onClose={onClose}>
    {!data ? error ? <p className={c.error} role="alert">{error}</p> : <div className={c.skeleton} role="status" aria-label="جار فتح المستند" />
      : <div className={c.invoice}>
        <div className={c.linesWrap}><table className={c.lines}><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الصافي</th><th>الضريبة</th></tr></thead>
          <tbody>{data.lines.map((line, index) => <tr key={index}><td>{line.name}</td><td>{qty(line.quantity)} {line.unit ?? ""}</td><td>{money(line.price)}</td><td>{money(line.net)}</td><td>{money(line.tax)}</td></tr>)}</tbody></table></div>
        <div className={c.totals}>
          <div><span>قبل الضريبة</span><span>{money(data.subtotal)}</span></div>
          {data.discount > 0 && <div><span>الخصم</span><span>{money(data.discount)}</span></div>}
          <div><span>الضريبة</span><span>{money(data.tax)}</span></div>
          {data.kind === "purchase" && <div><span>المسدد</span><span>{money(data.paid)}</span></div>}
          <div><span>الإجمالي</span><span>{money(data.total)} ر.س</span></div>
        </div>
      </div>}
  </AldeemDialog>;
}

function OrderWindow({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<SupplierPortalOrderDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    readAldeemSupplierOrderAction(id).then(result => { if (live) { if (result.ok) setData(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال حاول مجددًا"); });
    return () => { live = false; };
  }, [id]);
  return <AldeemDialog open title={data ? `أمر شراء ${data.number}` : "أمر الشراء"} subtitle={data ? `${day(data.date)} · ${SUPPLIER_ORDER_STATUS[data.status].label}` : undefined}
    icon={<ClipboardList size={20} />} size="lg" onClose={onClose}>
    {!data ? error ? <p className={c.error} role="alert">{error}</p> : <div className={c.skeleton} role="status" aria-label="جار فتح أمر الشراء" />
      : <div className={c.invoice}>
        <div className={c.invoiceHead}>
          <div><small>تاريخ الأمر</small><strong>{day(data.date)}</strong></div>
          <div><small>التوريد قبل</small><strong>{day(data.dueDate)}</strong></div>
          <div><small>الحالة</small><strong>{SUPPLIER_ORDER_STATUS[data.status].label}</strong></div>
        </div>
        <div className={c.linesWrap}><table className={c.lines}><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الخصم</th><th>الضريبة</th><th>الإجمالي</th></tr></thead>
          <tbody>{data.lines.map((line, index) => <tr key={index}><td>{line.name}</td><td>{qty(line.quantity)} {line.unit}</td><td>{money(line.price)}</td>
            <td>{line.discount ? line.discountType === "percent" ? `${qty(line.discount)}٪` : money(line.discount) : "—"}</td><td>{qty(line.taxRate)}٪</td><td>{money(line.total)}</td></tr>)}</tbody></table></div>
        <div className={c.totals}><div><span>إجمالي الأمر</span><span>{money(data.total)} ر.س</span></div></div>
        {data.terms && <p className={s.terms}><strong>الشروط</strong>{data.terms}</p>}
      </div>}
  </AldeemDialog>;
}

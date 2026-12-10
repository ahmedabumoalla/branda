"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Barcode, ImageOff, ImagePlus, Printer, RefreshCw, Search } from "lucide-react";
import { readAldeemDesignProductsAction, setAldeemProductImageAction, type AldeemDesignProduct, type AldeemDesignProducts } from "@/app/actions/aldeem-design";
import { cashPrice, labelPrices, labelSvg, printLabels } from "./cashier-print";
import { useAldeemInventoryPreferences } from "./use-inventory-preferences";
import { usePageCan } from "./people/page-capability";
import { AldeemReportExport } from "./report-export";
import { AldeemSkeleton } from "./skeleton";
import s from "./aldeem-ui.module.css";
import d from "./design-studio.module.css";

/** The products of «التصميم والطباعة», searched on the server sixty at a time */
function useDesignProducts() {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<AldeemDesignProducts | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const serial = useRef(0);
  function load(q = query, from = 0) {
    const request = ++serial.current;
    setError("");
    start(async () => {
      try {
        const result = await readAldeemDesignProductsAction(q, from);
        if (request !== serial.current) return;
        if (result.ok) { setData(result.data); setOffset(from); } else setError(result.message);
      } catch { if (request === serial.current) setError("تعذر تحميل المنتجات حاول مجددًا"); }
    });
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load("", 0); }, []);
  return { query, setQuery, offset, data, setData, error, pending, load };
}

function Pager({ total, offset, pending, onPage }: { total: number; offset: number; pending: boolean; onPage: (from: number) => void }) {
  if (total <= 60) return null;
  return <div className={d.pager}>
    <button type="button" className={s.button} disabled={pending || offset === 0} onClick={() => onPage(Math.max(0, offset - 60))}>السابق</button>
    <span>{(offset + 1).toLocaleString("ar-SA")} إلى {Math.min(total, offset + 60).toLocaleString("ar-SA")} من {total.toLocaleString("ar-SA")}</span>
    <button type="button" className={s.button} disabled={pending || offset + 60 >= total} onClick={() => onPage(offset + 60)}>التالي</button>
  </div>;
}

function SearchBar({ value, onChange, onSearch, pending }: { value: string; onChange: (value: string) => void; onSearch: () => void; pending: boolean }) {
  return <form className={d.searchBar} role="search" onSubmit={event => { event.preventDefault(); onSearch(); }}>
    <label className={d.searchField}><Search size={16} aria-hidden="true" /><input value={value} maxLength={120} onChange={event => onChange(event.target.value)} placeholder="ابحث باسم المنتج أو رقمه أو الباركود" aria-label="بحث المنتجات" /></label>
    <button type="submit" className={`${s.button} ${s.primary}`} disabled={pending}>{pending ? "جار البحث" : "بحث"}</button>
  </form>;
}

/** «صور المنتجات»: each product with its photo; with the update tick the photo is replaced or removed */
export function AldeemProductImages() {
  const { can } = usePageCan("design-product-images");
  const list = useDesignProducts();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const canUpdate = !!list.data?.canUpdate && can("update");
  async function change(product: AldeemDesignProduct, file: File | null) {
    setBusy(product.id); setMessage(null);
    const form = new FormData();
    form.set("item", product.id); form.set("revision", String(product.revision));
    if (file) form.set("file", file); else form.set("remove", "1");
    try {
      const result = await setAldeemProductImageAction(form);
      if (!result.ok) { setMessage({ tone: "bad", text: result.message }); return; }
      list.setData(current => current && { ...current, rows: current.rows.map(row => row.id === product.id ? { ...row, revision: result.data.revision, imagePath: result.data.imagePath, imageUrl: result.data.imageUrl } : row) });
      setMessage({ tone: "good", text: file ? `حُفظت صورة ${product.name}` : `أزيلت صورة ${product.name}` });
    } catch { setMessage({ tone: "bad", text: "تعذر الاتصال حاول مجددًا" }); }
    finally { setBusy(""); }
  }
  const rows = list.data?.rows ?? [];
  return <section className={s.page} dir="rtl">
    <header className={s.hero}>
      <div><span className={s.eyebrow}>التصميم والطباعة</span><h1>صور المنتجات</h1><p>صورة كل منتج كما تظهر في نقطة البيع والكتالوج وبطاقة الصنف تُرفع هنا بصيغة PNG أو JPEG أو WebP</p></div>
      <div className={s.heroActions}>
        <AldeemReportExport disabled={!rows.length} build={() => ({ title: "صور المنتجات", filters: [list.query.trim() ? `البحث: ${list.query.trim()}` : null],
          columns: ["رقم المنتج", "المنتج", "الباركود", "الوحدة", { label: "سعر البيع", kind: "money" }, "الصورة"],
          rows: rows.map(row => [row.sku, row.name, row.barcode || null, row.unit, row.price, row.imagePath ? "مرفوعة" : "بدون صورة"]) })} />
        <button type="button" className={`${s.button} ${s.primary}`} disabled={list.pending} onClick={() => list.load(list.query, list.offset)}><RefreshCw size={15} aria-hidden="true" />تحديث</button>
      </div>
    </header>
    <div className={s.body}>
      <div className={s.stats}>
        <article className={s.stat}><span>المنتجات</span><strong>{(list.data?.total ?? 0).toLocaleString("ar-SA")}</strong><small>حسب البحث الحالي</small></article>
        <article className={s.stat} data-tone="good"><span>بصورة</span><strong>{rows.filter(row => row.imagePath).length.toLocaleString("ar-SA")}</strong><small>في هذه الصفحة</small></article>
        <article className={s.stat} data-tone={rows.some(row => !row.imagePath) ? "due" : undefined}><span>بدون صورة</span><strong>{rows.filter(row => !row.imagePath).length.toLocaleString("ar-SA")}</strong><small>في هذه الصفحة</small></article>
      </div>
      <SearchBar value={list.query} onChange={list.setQuery} onSearch={() => list.load(list.query, 0)} pending={list.pending} />
      {message && <p className={s.notice} data-tone={message.tone} role={message.tone === "bad" ? "alert" : "status"}>{message.text}</p>}
      {list.error && <p className={s.notice} data-tone="bad" role="alert">{list.error}</p>}
      {!list.data && !list.error ? <AldeemSkeleton label="جار تحميل المنتجات" rows={6} /> : rows.length ? <div className={d.gallery}>
        {rows.map(row => <article key={row.id} className={d.tile} aria-busy={busy === row.id || undefined}>
          <div className={d.photo}>{row.imageUrl ? <img src={row.imageUrl} alt={`صورة ${row.name}`} loading="lazy" /> : <span><ImageOff size={28} aria-hidden="true" />بدون صورة</span>}</div>
          <div className={d.tileText}><strong>{row.name}</strong><small><bdi>{row.sku}</bdi>{row.barcode && <> · <bdi>{row.barcode}</bdi></>}</small></div>
          {canUpdate && <div className={d.tileActions}>
            <label className={`${s.button} ${s.small} ${d.upload}`} aria-disabled={busy === row.id || undefined}>
              <ImagePlus size={14} aria-hidden="true" />{row.imagePath ? "تغيير الصورة" : "رفع صورة"}
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={!!busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void change(row, file); }} />
            </label>
            {row.imagePath && <button type="button" className={`${s.button} ${s.small} ${s.danger}`} disabled={!!busy} onClick={() => { if (window.confirm(`إزالة صورة ${row.name}؟`)) void change(row, null); }}>إزالة</button>}
          </div>}
        </article>)}
      </div> : <div className={`${s.panel} ${s.empty}`}><strong>لا توجد منتجات مطابقة</strong><span>غيّر عبارة البحث لعرض المنتجات</span></div>}
      {list.data && <Pager total={list.data.total} offset={list.offset} pending={list.pending} onPage={from => list.load(list.query, from)} />}
    </div>
  </section>;
}

/** «ملصقات الباركود»: chooses products, the label size and the count, previews the barcode and prints the labels */
export function AldeemLabelPrinting() {
  const list = useDesignProducts();
  const preferences = useAldeemInventoryPreferences();
  const [selected, setSelected] = useState<AldeemDesignProduct | null>(null);
  const [size, setSize] = useState<"50x30" | "60x40">("50x30");
  const [copies, setCopies] = useState("1");
  const [svg, setSvg] = useState<{ code: string; svg: string; error: string } | null>(null);
  const [printing, setPrinting] = useState(false);
  const [message, setMessage] = useState("");
  const code = selected?.barcode ?? "";
  useEffect(() => {
    if (!code) return;
    let active = true;
    labelSvg({ barcode: code }, preferences?.barcodeFormat).then(value => { if (active) setSvg({ code, svg: value, error: "" }); })
      .catch(() => { if (active) setSvg({ code, svg: "", error: "تعذر ترميز الباركود المحفوظ لهذا المنتج" }); });
    return () => { active = false; };
  }, [code, preferences?.barcodeFormat]);
  const price = selected ? labelPrices(selected.price, selected.tax, list.data?.inclusive ?? true) : null;
  const count = Number(copies);
  const ready = !!selected && !!code && svg?.code === code && !!svg.svg && Number.isInteger(count) && count >= 1 && count <= 100;
  async function print() {
    if (!selected || !price || !svg?.svg) return;
    setPrinting(true); setMessage("");
    try { await printLabels({ id: selected.id, sku: selected.sku, barcode: selected.barcode, name: selected.name, unit: selected.unit, price: selected.price }, price.gross, count, size, svg.svg); setMessage(`أُرسل ${count.toLocaleString("ar-SA")} ملصق إلى الطباعة`); }
    catch (error) { setMessage(error instanceof Error ? error.message : "تعذر الطباعة"); }
    finally { setPrinting(false); }
  }
  const rows = list.data?.rows ?? [];
  return <section className={s.page} dir="rtl">
    <header className={s.hero}>
      <div><span className={s.eyebrow}>التصميم والطباعة</span><h1>ملصقات الباركود</h1><p>اختر المنتج ومقاس الملصق وعدده ثم اطبع ملصقات تحمل الاسم والسعر شامل الضريبة والباركود المحفوظ للمنتج</p></div>
      <div className={s.heroActions}>
        <AldeemReportExport print={false} disabled={!rows.length} build={() => ({ title: "باركود المنتجات وأسعار الملصقات", filters: [list.query.trim() ? `البحث: ${list.query.trim()}` : null],
          columns: ["رقم المنتج", "المنتج", "الباركود", "الوحدة", { label: "السعر قبل الضريبة", kind: "money" }, { label: "السعر شامل الضريبة", kind: "money" }],
          rows: rows.map(row => { const p = labelPrices(row.price, row.tax, list.data?.inclusive ?? true); return [row.sku, row.name, row.barcode || null, row.unit, p.net, p.gross]; }) })} />
        <button type="button" className={`${s.button} ${s.primary}`} disabled={!ready || printing} onClick={() => void print()}><Printer size={15} aria-hidden="true" />{printing ? "جار التجهيز" : "طباعة الملصقات"}</button>
      </div>
    </header>
    <div className={`${s.body} ${d.labelLayout}`}>
      <section className={s.panel}>
        <div className={s.panelHead}><div><h2>المنتجات</h2><p>اختر المنتج الذي تطبع ملصقاته</p></div></div>
        <div className={s.panelBody}>
          <SearchBar value={list.query} onChange={list.setQuery} onSearch={() => list.load(list.query, 0)} pending={list.pending} />
          {list.error && <p className={s.notice} data-tone="bad" role="alert">{list.error}</p>}
          {!list.data && !list.error ? <AldeemSkeleton label="جار تحميل المنتجات" rows={5} /> : rows.length ? <div className={d.choices} role="listbox" aria-label="المنتجات">
            {rows.map(row => <button type="button" role="option" aria-selected={selected?.id === row.id} key={row.id} className={d.choice} onClick={() => { setSelected(row); setMessage(""); }}>
              <span className={d.choiceIcon} aria-hidden="true"><Barcode size={18} /></span>
              <span><strong>{row.name}</strong><small><bdi>{row.barcode || "لا يوجد باركود"}</bdi> · {row.unit}</small></span>
              <b>{cashPrice(labelPrices(row.price, row.tax, list.data?.inclusive ?? true).gross)} ر.س</b>
            </button>)}
          </div> : <div className={s.empty}><strong>لا توجد منتجات مطابقة</strong></div>}
          {list.data && <Pager total={list.data.total} offset={list.offset} pending={list.pending} onPage={from => list.load(list.query, from)} />}
        </div>
      </section>
      <section className={s.panel}>
        <div className={s.panelHead}><div><h2>الملصق</h2><p>معاينة الملصق قبل الطباعة</p></div></div>
        <div className={s.panelBody}>
          {selected ? <div className={d.preview} data-size={size}>
            <strong>{selected.name}</strong>
            <span>{selected.unit} · {price ? cashPrice(price.gross) : ""} ر.س</span>
            {svg?.code === code && svg.svg && <img alt={`باركود ${selected.name}`} src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.svg)} />}
            <bdi>{selected.barcode || "لا يوجد باركود محفوظ لهذا المنتج"}</bdi>
          </div> : <div className={s.empty}><Barcode size={28} aria-hidden="true" /><strong>اختر منتجًا لمعاينة ملصقه</strong></div>}
          {selected && price && <p className={d.prices}>قبل الضريبة {cashPrice(price.net)} ر.س · شامل الضريبة {cashPrice(price.gross)} ر.س</p>}
          {svg?.code === code && svg.error && <p className={s.notice} data-tone="bad" role="alert">{svg.error}</p>}
          <div className={s.grid}>
            <label className={s.field}><span>عدد الملصقات</span><input type="number" min={1} max={100} value={copies} onChange={event => setCopies(event.target.value)} /></label>
            <label className={s.field}><span>مقاس الملصق</span><select value={size} onChange={event => setSize(event.target.value as typeof size)}><option value="50x30">50 × 30 مم</option><option value="60x40">60 × 40 مم</option></select></label>
          </div>
          {message && <p className={s.notice} data-tone="good" role="status">{message}</p>}
          <button type="button" className={`${s.button} ${s.primary} ${d.printWide}`} disabled={!ready || printing} onClick={() => void print()}><Printer size={15} aria-hidden="true" />{printing ? "جار التجهيز" : "طباعة الملصقات"}</button>
        </div>
      </section>
    </div>
  </section>;
}

"use client";

import { useMemo, useState, useTransition } from "react";
import { Archive, CheckCircle2, Layers, Pencil, Plus, Search, X } from "lucide-react";
import { archiveCouponPackageAction, readCouponAdminAction, saveCouponPackageAction } from "@/app/actions/coupons";
import { useBrandCurrency } from "@/components/currency/brand-currency";
import type { CouponAdmin, CouponPackage, CouponPackageInput } from "@/lib/coupons/types";

/** «الباقات والاشتراكات»: the brand builds prepaid meal packages from its menu (user's word of 2026-12-06) */
type Draft = { id?: string; name: string; price: string; coupons: string; validityDays: string; dailyLimit: string; terms: string; maxItems: number; items: Record<string, number> };
const empty: Draft = { name: "", price: "", coupons: "10", validityDays: "30", dailyLimit: "", terms: "", maxItems: 1, items: {} };
const statusLabel = { draft: "مسودة", active: "مؤكدة", archived: "موقوفة" } as const;

export function CouponPackagesPage({ initial }: { initial: CouponAdmin }) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  const currency = useBrandCurrency();
  const money = (value: number) => `${value.toLocaleString("ar-SA-u-nu-latn", { maximumFractionDigits: 2 })} ${currency.currencyLabel}`;
  const products = useMemo(() => data.products.filter(product => product.name.toLowerCase().includes(query.trim().toLowerCase())), [data.products, query]);

  function refresh() {
    start(async () => { const result = await readCouponAdminAction(); if (result.ok) setData(result.data); });
  }
  function edit(pack?: CouponPackage) {
    setError(""); setNotice(""); setQuery("");
    setDraft(pack ? {
      id: pack.id, name: pack.name, price: String(pack.price), coupons: String(pack.coupons), validityDays: String(pack.validityDays),
      dailyLimit: pack.dailyLimit ? String(pack.dailyLimit) : "", terms: pack.terms, maxItems: pack.maxItems ?? 1, items: Object.fromEntries(pack.items.map(item => [item.productId, item.cost])),
    } : { ...empty, items: {} });
  }
  function save(status: "draft" | "active") {
    if (!draft) return;
    const input: CouponPackageInput = {
      id: draft.id, name: draft.name, price: Number(draft.price || 0), coupons: Number(draft.coupons), validityDays: Number(draft.validityDays),
      dailyLimit: draft.dailyLimit ? Number(draft.dailyLimit) : null, terms: draft.terms, status, maxItems: draft.maxItems,
      items: Object.entries(draft.items).map(([productId, cost]) => ({ productId, cost })),
    };
    setError("");
    start(async () => {
      const result = await saveCouponPackageAction(input);
      if (!result.ok) { setError(result.message); return; }
      setDraft(null);
      setNotice(status === "active" ? "تم تأكيد الباقة وصارت متاحة للإصدار من قسم الكوبونات" : "حُفظت الباقة كمسودة");
      refresh();
    });
  }
  function archive(pack: CouponPackage) {
    if (!window.confirm(`إيقاف «${pack.name}»؟ لن تُصدر بعد الآن والباقات المصدرة تبقى صالحة لأصحابها`)) return;
    start(async () => {
      const result = await archiveCouponPackageAction(pack.id);
      if (!result.ok) setError(result.message); else { setNotice("أوقفت الباقة"); refresh(); }
    });
  }

  return <div dir="rtl" className="mx-auto w-full max-w-6xl px-4 py-6 text-[#311912] sm:px-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-sm font-bold text-[#9B6B3D]">الكوبونات المدفوعة مسبقًا</p>
        <h1 className="mt-1 text-3xl font-black">الباقات والاشتراكات</h1>
        <p className="mt-2 max-w-2xl text-sm leading-7 text-[#806A5E]">جهّز باقات من منتجاتك أو خدماتك بعدد كوبونات وصلاحية محددة ثم أكدها لتصدرها لعملائك من قسم الكوبونات</p>
      </div>
      <button type="button" onClick={() => edit()} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#3A2117] px-5 font-black text-white focus-visible:outline-2 focus-visible:outline-offset-2"><Plus size={18} aria-hidden="true" />باقة جديدة</button>
    </header>

    {notice && <p role="status" className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">{notice}</p>}
    {error && !draft && <p role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{error}</p>}
    {!data.products.length && <p className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">أضف منتجاتك أو خدماتك أولًا من «المنتجات» لتختار منها محتوى الباقات</p>}

    <section aria-label="الباقات" className="mt-6 grid gap-4 md:grid-cols-2">
      {data.packages.map(pack => <article key={pack.id} className={`rounded-3xl border bg-white p-5 shadow-sm ${pack.status === "archived" ? "border-[#EFE8DF] opacity-60" : "border-[#E8DED5]"}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className={`inline-flex rounded-full px-3 py-1 text-xs font-black ${pack.status === "active" ? "bg-emerald-50 text-emerald-700" : pack.status === "draft" ? "bg-amber-50 text-amber-800" : "bg-stone-100 text-stone-600"}`}>{statusLabel[pack.status]}</span>
            <h2 className="mt-2 break-words text-xl font-black">{pack.name}</h2>
          </div>
          <Layers className="h-6 w-6 shrink-0 text-[#9B6B3D]" aria-hidden="true" />
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-[#FCF8F3] p-3"><dt className="text-xs text-[#806A5E]">السعر</dt><dd className="mt-1 font-black">{money(pack.price)}</dd></div>
          <div className="rounded-2xl bg-[#FCF8F3] p-3"><dt className="text-xs text-[#806A5E]">الكوبونات</dt><dd className="mt-1 font-black">{pack.coupons}</dd></div>
          <div className="rounded-2xl bg-[#FCF8F3] p-3"><dt className="text-xs text-[#806A5E]">الصلاحية</dt><dd className="mt-1 font-black">{`${pack.validityDays} يوم`}</dd></div>
        </dl>
        <p className="mt-4 text-xs font-bold text-[#806A5E]">المشمول في الباقة</p>
        <ul className="mt-2 flex flex-wrap gap-2">{pack.items.map(item => <li key={item.productId} className="rounded-full border border-[#E8DED5] px-3 py-1 text-xs font-bold">{item.name}{item.cost > 1 ? ` · ${item.cost} كوبون` : ""}</li>)}</ul>
        <p className="mt-4 text-xs text-[#806A5E]"><span>{`مصدرة لعملاء: ${pack.sold}`}</span>{pack.dailyLimit ? <span>{` · حد يومي ${pack.dailyLimit}`}</span> : null}<span>{pack.maxItems > 1 ? ` · حتى ${pack.maxItems} أصناف في الكوبون الواحد` : " · صنف واحد لكل كوبون"}</span></p>
        {pack.status !== "archived" && <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => edit(pack)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#E8DED5] px-4 text-sm font-bold"><Pencil size={16} aria-hidden="true" />تعديل</button>
          <button type="button" onClick={() => archive(pack)} disabled={pending} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#E8DED5] px-4 text-sm font-bold text-[#8A3B2B]"><Archive size={16} aria-hidden="true" />إيقاف</button>
        </div>}
      </article>)}
      {!data.packages.length && <p className="rounded-3xl border border-dashed border-[#E8DED5] bg-white p-8 text-center text-sm text-[#806A5E] md:col-span-2">لا توجد باقات بعد ابدأ بـ «باقة جديدة»</p>}
    </section>

    {draft && <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="package-editor-title">
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-[#EFE8DF] px-5 py-4">
          <h2 id="package-editor-title" className="text-xl font-black">{draft.id ? "تعديل الباقة" : "باقة جديدة"}</h2>
          <button type="button" aria-label="إغلاق" onClick={() => setDraft(null)} className="rounded-xl bg-[#F8F4EF] p-2"><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 text-sm font-black sm:col-span-2">اسم الباقة<input value={draft.name} maxLength={80} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="مثل باقة الغداء الأسبوعية" className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
            <label className="grid gap-2 text-sm font-black">{`السعر (${currency.currencyLabel})`}<input inputMode="decimal" dir="ltr" value={draft.price} onChange={event => setDraft({ ...draft, price: event.target.value.replace(/[^\d.]/g, "") })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
            <label className="grid gap-2 text-sm font-black">عدد الكوبونات<input inputMode="numeric" dir="ltr" value={draft.coupons} onChange={event => setDraft({ ...draft, coupons: event.target.value.replace(/\D/g, "") })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
            <label className="grid gap-2 text-sm font-black">الصلاحية بالأيام<input inputMode="numeric" dir="ltr" value={draft.validityDays} onChange={event => setDraft({ ...draft, validityDays: event.target.value.replace(/\D/g, "") })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
            <label className="grid gap-2 text-sm font-black">حد يومي <span className="font-normal text-[#806A5E]">اختياري</span><input inputMode="numeric" dir="ltr" value={draft.dailyLimit} placeholder="بدون حد" onChange={event => setDraft({ ...draft, dailyLimit: event.target.value.replace(/\D/g, "") })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
            <div className="rounded-2xl border border-[#E8DED5] p-4 sm:col-span-2">
              <label className="flex cursor-pointer items-start justify-between gap-4">
                <span className="min-w-0"><span className="block text-sm font-black">أكثر من صنف في الكوبون الواحد</span>
                  <span className="mt-1 block text-xs leading-6 text-[#806A5E]">{draft.maxItems > 1 ? "العميل يختار أكثر من صنف ويُخصم كوبون واحد أو كوبونات أغلى صنف اخترته" : "مقفل: كل كوبون يغطي صنفًا واحدًا"}</span></span>
                <input type="checkbox" role="switch" checked={draft.maxItems > 1} onChange={event => setDraft({ ...draft, maxItems: event.target.checked ? 2 : 1 })} className="mt-1 h-6 w-6 shrink-0 accent-[#3A2117]" />
              </label>
              {draft.maxItems > 1 && <label className="mt-3 flex items-center gap-3 text-sm font-bold">أقصى عدد أصناف في الكوبون
                <select value={draft.maxItems} onChange={event => setDraft({ ...draft, maxItems: Number(event.target.value) })} className="min-h-11 rounded-xl border border-[#E8DED5] px-3">{[2, 3, 4, 5, 6, 7, 8, 9, 10].map(count => <option key={count} value={count}>{count}</option>)}</select></label>}
            </div>
            <label className="grid gap-2 text-sm font-black sm:col-span-2">الشروط <span className="font-normal text-[#806A5E]">اختياري</span><textarea rows={2} maxLength={1000} value={draft.terms} onChange={event => setDraft({ ...draft, terms: event.target.value })} className="rounded-2xl border border-[#E8DED5] px-4 py-3 font-normal" /></label>
          </div>
          <fieldset className="mt-6">
            <legend className="text-sm font-black">المنتجات المشمولة في الباقة</legend>
            <p className="mt-1 text-xs text-[#806A5E]">اختر المنتجات وحدد كم كوبون يخصم كل منتج والافتراضي كوبون واحد</p>
            <label className="mt-3 flex min-h-11 items-center gap-2 rounded-2xl border border-[#E8DED5] px-3"><Search size={16} aria-hidden="true" className="text-[#806A5E]" /><span className="sr-only">ابحث في المنيو</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث في المنيو" className="min-h-10 w-full bg-transparent outline-none" /></label>
            <ul className="mt-3 grid max-h-80 gap-2 overflow-y-auto">
              {products.map(product => { const chosen = product.id in draft.items; return <li key={product.id} className={`flex items-center gap-3 rounded-2xl border p-3 ${chosen ? "border-[#3A2117] bg-[#FCF8F3]" : "border-[#EFE8DF]"}`}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <input type="checkbox" checked={chosen} onChange={() => { const items = { ...draft.items }; if (chosen) delete items[product.id]; else items[product.id] = 1; setDraft({ ...draft, items }); }} className="h-5 w-5 accent-[#3A2117]" />
                  {product.image ? <img src={product.image} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" /> : <span className="h-11 w-11 shrink-0 rounded-xl bg-[#F8F4EF]" aria-hidden="true" />}
                  <span className="min-w-0 truncate font-bold">{product.name}</span>
                </label>
                {chosen && <label className="flex items-center gap-2 text-xs font-bold">كوبون<select value={draft.items[product.id]} onChange={event => setDraft({ ...draft, items: { ...draft.items, [product.id]: Number(event.target.value) } })} className="min-h-10 rounded-xl border border-[#E8DED5] px-2">{[1, 2, 3, 4, 5].map(cost => <option key={cost} value={cost}>{cost}</option>)}</select></label>}
              </li>; })}
              {!products.length && <li className="rounded-2xl bg-[#FCF8F3] p-4 text-center text-sm text-[#806A5E]">لا توجد منتجات مطابقة</li>}
            </ul>
          </fieldset>
          {error && <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{error}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#EFE8DF] px-5 py-4">
          <button type="button" disabled={pending} onClick={() => save("draft")} className="min-h-12 rounded-2xl border border-[#E8DED5] px-5 font-black">حفظ كمسودة</button>
          <button type="button" disabled={pending} onClick={() => save("active")} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#3A2117] px-5 font-black text-white"><CheckCircle2 size={18} aria-hidden="true" />{pending ? "جار الحفظ" : "تأكيد الباقة"}</button>
        </div>
      </div>
    </div>}
  </div>;
}

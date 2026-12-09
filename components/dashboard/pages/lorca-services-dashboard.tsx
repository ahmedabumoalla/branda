"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpLeft, CalendarDays, Pencil, Plus } from "lucide-react";
import { deleteMenuProductAction, saveMenuProductAction } from "@/app/actions/menu";
import { Modal } from "@/components/dashboard/ui/modal";
import { DashboardPageShell } from "@/components/ui/design-system";
import { lorcaPortfolioUrl, LORCA_SLUG } from "@/lib/lorca/profile";
import { notifyMenuChanged } from "@/lib/menu/menu-change";
import type { MenuProduct } from "@/lib/mock/menu";
import type { MenuCategoryRecord } from "@/lib/mock/menu-categories";

type Props = {
  products: MenuProduct[];
  categories: MenuCategoryRecord[];
  branchId?: string | null;
  branchSlug?: string;
  branches: { id: string; name: string }[];
  canViewRequests: boolean;
  inherited: boolean;
};

const actionClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-800 hover:border-stone-500 disabled:opacity-50";
const fieldClass = "mt-2 block min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-stone-900";
const primaryClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#43372B] px-5 text-sm font-bold text-white hover:bg-[#33291E] disabled:opacity-60";

export function LorcaServicesDashboard({ products, categories, branchId, branchSlug, branches, canViewRequests, inherited }: Props) {
  const [services, setServices] = useState(products);
  const [editing, setEditing] = useState<MenuProduct | null>(null);
  const [removing, setRemoving] = useState<MenuProduct | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);

  function open(service?: MenuProduct) {
    setError("");
    setEditing(service ?? {
      id: crypto.randomUUID(), name: "", description: "", category: categories[0]?.name ?? "", categoryId: categories[0]?.id,
      imageVariant: "tea", price: 0, loyaltyPoints: 0, catalogKind: "service", ingredients: [], available: true, availableForPickup: false, branchId,
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || lock.current) return;
    const values = new FormData(event.currentTarget);
    const name = String(values.get("name") ?? "").trim();
    if (!name) { setError("اكتب اسم الخدمة"); return; }
    const category = categories.find(item => item.id === values.get("category"));
    const service: MenuProduct = { ...editing, name, description: String(values.get("description") ?? "").trim(),
      categoryId: category?.id, category: category?.name ?? "", catalogKind: "service", available: values.get("visible") === "on", branchId };
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const id = await saveMenuProductAction(service);
      const saved = { ...service, id };
      setServices(rows => rows.some(row => row.id === id) ? rows.map(row => row.id === id ? saved : row) : [...rows, saved]);
      setEditing(null);
      setMessage("تم حفظ الخدمة");
      notifyMenuChanged(LORCA_SLUG);
    } catch {
      setError("تعذر حفظ الخدمة حاول مرة أخرى");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  async function remove() {
    if (!removing || lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await deleteMenuProductAction(removing.id);
      setServices(rows => rows.filter(row => row.id !== removing.id));
      setRemoving(null);
      setMessage("تم حذف الخدمة");
      notifyMenuChanged(LORCA_SLUG);
    } catch {
      setError("تعذر حذف الخدمة حاول مرة أخرى");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  const existing = services.some(service => service.id === editing?.id);
  return <div dir="rtl">
    <DashboardPageShell title="الموقع والخدمات" action={<div className="flex flex-wrap gap-2">
      <a className={actionClass} href={lorcaPortfolioUrl({ branch: branchSlug })} target="_blank" rel="noopener noreferrer"><ArrowUpLeft size={17} aria-hidden="true" />فتح موقع لوركا</a>
      {canViewRequests && <Link className={actionClass} href="/dashboard/lorca-requests"><CalendarDays size={17} aria-hidden="true" />طلبات الحجز والاستشارة</Link>}
    </div>}>
      {branches.length > 1 && <nav aria-label="فروع الموقع" className="mb-4 flex flex-wrap gap-2">{branches.map(branch => <Link key={branch.id} className={actionClass}
        href={"/dashboard/menu?branch=" + encodeURIComponent(branch.id)} aria-current={branch.id === (branchId ?? "main") ? "page" : undefined}>{branch.name}</Link>)}</nav>}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-7" aria-labelledby="lorca-services-title">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-stone-900" id="lorca-services-title">خدمات الموقع</h2>
          {inherited ? <Link className={actionClass} href="/dashboard/menu?branch=main">تعديل خدمات الموقع الأساسي</Link>
            : <button className={primaryClass} onClick={() => open()}><Plus size={17} aria-hidden="true" />إضافة خدمة</button>}
        </div>
        <p role="status" className="text-sm text-stone-700">{message}</p>
        {services.length === 0 && <p className="py-5 text-stone-600">أضف أول خدمة لعرضها في الموقع</p>}
        <ul className="divide-y divide-stone-200">{services.map(service => <li key={service.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="min-w-0 flex-1"><h3 className="break-words font-bold text-stone-900">{service.name}</h3>
            {service.description && <p className="mt-1 whitespace-pre-line break-words text-sm text-stone-600">{service.description}</p>}
            <p className="mt-1 text-xs text-stone-600">{service.available && (!service.categoryId || categories.some(item => item.id === service.categoryId && item.visible)) ? "تظهر في الموقع" : "مخفية من الموقع"}</p>
          </div>{!inherited && <button className={actionClass} aria-label={"تعديل " + service.name} onClick={() => open(service)}><Pencil size={15} aria-hidden="true" />تعديل</button>}
        </li>)}</ul>
      </section>
      {editing && <Modal open title={existing ? "تعديل الخدمة" : "إضافة خدمة"} onClose={() => { if (!lock.current) setEditing(null); }}
        panelClassName="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <form onSubmit={save} className="grid gap-4">
          <label className="font-semibold">اسم الخدمة<input className={fieldClass} name="name" defaultValue={editing.name} maxLength={160} required /></label>
          <label className="font-semibold">وصف الخدمة<textarea className={fieldClass} rows={4} name="description" defaultValue={editing.description} maxLength={4000} /></label>
          {categories.length > 0 && <label className="font-semibold">قسم الموقع<select className={fieldClass} name="category" defaultValue={editing.categoryId ?? ""}>
            <option value="">بدون قسم</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="visible" defaultChecked={editing.available} />إظهار الخدمة في الموقع</label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex flex-wrap justify-between gap-2"><button type="submit" disabled={pending} className={primaryClass}>{pending ? "جارٍ الحفظ" : "حفظ الخدمة"}</button>
            {existing && <button type="button" disabled={pending} className={actionClass} onClick={() => { setRemoving(editing); setEditing(null); setError(""); }}>حذف الخدمة</button>}
          </div>
        </form>
      </Modal>}
      {removing && <Modal open title="حذف الخدمة" onClose={() => { if (!lock.current) setRemoving(null); }}
        panelClassName="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <p className="mb-5">هل تريد حذف خدمة «{removing.name}» من الموقع؟</p>
        {error && <p role="alert" className="mb-3 text-red-700">{error}</p>}
        <div className="flex gap-2"><button type="button" className={primaryClass} disabled={pending} onClick={remove}>تأكيد الحذف</button>
          <button type="button" className={actionClass} disabled={pending} onClick={() => setRemoving(null)}>إلغاء</button></div>
      </Modal>}
    </DashboardPageShell>
  </div>;
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const pageSize = 30;
const dubaiTime = new Intl.DateTimeFormat("ar-AE", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });
const dubaiDate = new Intl.DateTimeFormat("ar-AE", { dateStyle: "long", timeZone: "Asia/Dubai" });

export default async function LorcaRequestInbox({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const cafe = await requireOwnerCafeContext();
  if (cafe.id !== "7a12eec6-97e0-42fa-9d84-ecad1fdd38c6" || cafe.slug !== "brand-4e6abe01b815"
      || !["owner", "manager", "platform_admin"].includes(cafe.role)) notFound();
  const wanted = Number((await searchParams).page ?? 1);
  const page = Number.isSafeInteger(wanted) && wanted >= 1 && wanted <= 100000 ? wanted : 1;
  const db = await createClient();
  const { data, error, count } = await db.from("lorca_project_requests")
    .select("id,kind,customer_name,phone,preferred_date,notes,created_at", { count: "exact" })
    .eq("cafe_id", cafe.id).order("created_at", { ascending: false }).order("id")
    .range((page - 1) * pageSize, page * pageSize - 1);
  const pages = Math.max(1, Math.ceil((count ?? 0) / pageSize));
  return <section dir="rtl" className="mx-auto w-full max-w-4xl px-4 py-7">
    <h1 className="text-2xl font-bold">طلبات الحجز والاستشارة</h1>
    {error ? <p role="alert" className="mt-5">تعذر تحميل الطلبات حدّث الصفحة للمحاولة مجددًا</p>
      : !data?.length ? <p className="mt-5">{page === 1 ? "لم تصل طلبات بعد" : "لا توجد طلبات في هذه الصفحة"}</p>
      : <ul className="mt-5 grid gap-3">{data.map(item => <li key={item.id} className="rounded-xl border border-stone-300 bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-bold">{item.kind === "booking" ? "طلب حجز" : "طلب استشارة"}</h2>
          <time className="text-sm text-stone-600" dateTime={item.created_at}>{dubaiTime.format(new Date(item.created_at))}</time>
        </div>
        <p className="mt-2 break-words font-semibold">{item.customer_name}</p>
        <a className="inline-flex min-h-11 items-center underline" dir="ltr" href={`tel:${item.phone}`}>{item.phone}</a>
        {item.preferred_date && <p>التاريخ المفضل {dubaiDate.format(new Date(item.preferred_date + "T12:00:00Z"))}</p>}
        {item.notes && <p className="mt-2 whitespace-pre-wrap break-words text-stone-700">{item.notes}</p>}
      </li>)}</ul>}
    {!error && (page > 1 || page < pages) && <nav aria-label="صفحات الطلبات" className="mt-4 flex gap-5">
      {page > 1 && <Link className="inline-flex min-h-11 items-center underline" href={`/dashboard/lorca-requests?page=${Math.min(page - 1, pages)}`}>الصفحة السابقة</Link>}
      {page < pages && <Link className="inline-flex min-h-11 items-center underline" href={`/dashboard/lorca-requests?page=${page + 1}`}>الصفحة التالية</Link>}
    </nav>}
  </section>;
}

import { CalendarX2, LogOut } from "lucide-react";

/** Staff of a brand whose Branda subscription ended (user's word of 2026-12-08). Customers never see this wording */
export function StaffSubscriptionEnded() {
  return (
    <main dir="rtl" lang="ar" className="flex min-h-dvh items-center justify-center bg-[#111310] px-6 py-12 text-center text-[#F3EEE3]">
      <section aria-labelledby="staff-subscription-ended" className="flex w-full max-w-md flex-col items-center">
        <p className="mb-10 text-lg font-bold tracking-wide text-[#CFAB76]">برندة</p>
        <div aria-hidden="true" className="mb-7 flex size-20 items-center justify-center rounded-3xl border border-[#CFAB76]/30 bg-[#CFAB76]/5">
          <CalendarX2 size={32} strokeWidth={1.5} className="text-[#CFAB76]" />
        </div>
        <h1 id="staff-subscription-ended" className="text-balance text-2xl font-bold leading-relaxed sm:text-3xl">اشتراك المحل في برندة منتهي</h1>
        <p className="mt-4 text-base leading-8 text-[#F3EEE3]/75">تواصل مع صاحب المحل لتجديد الاشتراك وترجع الخدمة مباشرة بعد التجديد</p>
        <a href="/cashier/session/clear" className="mt-9 inline-flex min-h-12 max-w-full items-center justify-center gap-3 rounded-xl border border-[#CFAB76]/40 px-6 py-3 font-bold text-[#CFAB76] transition-colors hover:bg-[#CFAB76]/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#CFAB76] motion-reduce:transition-none">
          <LogOut size={18} aria-hidden="true" />
          تسجيل الخروج
        </a>
      </section>
    </main>
  );
}

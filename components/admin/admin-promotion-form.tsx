"use client";

import { useState } from "react";
import { promotePlatformAdminAction } from "@/app/actions/promote-platform-admin";
import { AdminInput, BentoCard, GoldButton } from "@/components/ui/design-system";

export function AdminPromotionForm() {
  const [email, setEmail] = useState("");
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) {
      setEmail(email.trim().toLowerCase());
      setMessage("");
      setReview(true);
      return;
    }
    setPending(true);
    try {
      setMessage(await promotePlatformAdminAction(email));
    } catch {
      setMessage("تعذر إتمام الطلب تحقق من اتصالك وجلسة مدير المنصة");
    } finally {
      setPending(false);
      setReview(false);
    }
  }

  return (
    <BentoCard variant="dark" span="2">
      <h3 className="mb-3 text-lg font-black">ترقية حساب إلى مدير المنصة</h3>
      <form onSubmit={submit} className="grid max-w-xl gap-3">
        <label>
          <span className="text-sm font-bold">البريد المؤكد لحساب العميل</span>
          <AdminInput type="email" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false}
            required maxLength={254} readOnly={review} className="mt-2" value={email}
            onChange={event => { setEmail(event.target.value); setMessage(""); }} />
        </label>
        {review && <p role="status">سيحصل الحساب <bdi>{email}</bdi> على صلاحية إدارة جميع العلامات والحسابات في المنصة</p>}
        <div className="flex flex-wrap gap-3">
          <GoldButton type="submit" disabled={pending}>
            {pending ? "جارٍ تنفيذ الترقية" : review ? "تأكيد منح صلاحية مدير المنصة" : "ترقية إلى مدير المنصة"}
          </GoldButton>
          {review && <button type="button" disabled={pending} onClick={() => setReview(false)}>رجوع</button>}
        </div>
        <p role="status" aria-live="polite">{message}</p>
      </form>
    </BentoCard>
  );
}

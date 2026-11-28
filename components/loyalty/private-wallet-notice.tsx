"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { sendPrivateWalletNotice } from "@/app/actions/private-wallet-notice";
import styles from "./customer-directory.module.css";

export function PrivateWalletNotice({ customerId, cardId, name }: { customerId: string; cardId: string; name: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const request = useRef<{ id: string; title: string; body: string } | null>(null);
  const lock = useRef(false);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !title.trim() || !body.trim()) return;
    lock.current = true;
    setBusy(true); setFeedback(null);
    try {
      if (!request.current || request.current.title !== title || request.current.body !== body)
        request.current = { id: crypto.randomUUID(), title, body };
      const response = await sendPrivateWalletNotice({ customerId, cardId, requestId: request.current.id, title, body });
      setFeedback(response);
      if (response.ok) { request.current = null; setOpen(false); setTitle(""); setBody(""); }
    } catch { setFeedback({ ok: false, message: "تعذر تأكيد الإرسال أعد المحاولة" }); }
    finally { lock.current = false; setBusy(false); }
  }

  return <section className={styles.cardSuspension}>
    <button type="button" aria-expanded={open} aria-controls={id} disabled={busy}
      onClick={() => { setOpen(!open); setFeedback(null); }}>إرسال إشعار خاص</button>
    {open && <form id={id} className={styles.privateNotice} onSubmit={send}>
      <p>المستلم <strong>{name}</strong> على بطاقة المحفظة المحددة</p>
      <label>عنوان الإشعار<input value={title} onChange={e => setTitle(e.target.value)} maxLength={80} required disabled={busy} /></label>
      <label>نص الإشعار<textarea value={body} onChange={e => setBody(e.target.value)} maxLength={240} rows={3} required disabled={busy} /></label>
      <button type="submit" disabled={busy || !title.trim() || !body.trim()}>{busy ? "جار الإرسال" : "إرسال لهذا العميل"}</button>
    </form>}
    {feedback && <p role={feedback.ok ? "status" : "alert"}>{feedback.message}</p>}
  </section>;
}

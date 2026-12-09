"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, MessageCircle, Send } from "lucide-react";
import { readAldeemMessageSettings, sendAldeemPosMessage } from "@/app/actions/aldeem-pos-messages";
import { searchAldeemInvoiceCustomers } from "@/app/actions/aldeem-invoice-lookups";
import { BrandPhonePage } from "@/components/dashboard/pages/brand-phone-page";
import type { BrandWhatsAppDashboard } from "@/lib/whatsapp/brand-connection-types";
import { normalizeLoyaltyDigits as normalizeInputDigits } from "@/lib/loyalty/read-identifier";
import { SettingHelp } from "./counter-help";
import s from "./counter-definitions.module.css";
import css from "./aldeem-message-settings.module.css";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { writeAldeemLocation } from "@/lib/aldeem/location";

type Customer = { id: string; name: string; phone: string };
type Props = { demo: boolean; customers?: Customer[]; onExit?: () => void };
type Settings = { sms: { id: string; name: string; verification: string } | null; whatsapp: BrandWhatsAppDashboard };
type DemoSettings = { sms: string; phone: string };
const demoKey = "aldeem.pos.demo.message-settings.v1";
const outcomes = {
  sent: "قبل المزود طلب الإرسال", submitting: "طلب الإرسال مسجّل ونتيجته لم تتأكد بعد",
  unknown: "لم يتأكد قبول الرسالة تحقق من سجل المزود قبل طلب نسخة أخرى",
  blocked: "الإرسال متوقف راجع إعداد القناة", failed: "رفض المزود طلب إرسال الرسالة",
};
function field(label: string, explanation: string, id: string, control: ReactNode) {
  return <div className={s.field}><SettingHelp label={label} explanation={explanation}><label htmlFor={id}>{label}</label></SettingHelp>{control}</div>;
}

export function AldeemMessageSettings(props: Props) {
  return <MessageWorkspace key={String(props.demo)} {...props} />;
}
function MessageWorkspace({ demo, customers = [], onExit }: Props) {
  const { can, owner } = usePageCan("pos-main-settings");
  const canEdit = can("update");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [demoSettings, setDemoSettings] = useState<DemoSettings>({ sms: "", phone: "" });
  const [sender, setSender] = useState(""), [phone, setPhone] = useState(""), [pairing, setPairing] = useState(false);
  const [channel, setChannel] = useState<"sms" | "whatsapp">("whatsapp"), [customerId, setCustomerId] = useState(""), [body, setBody] = useState("");
  const [query, setQuery] = useState(""), [matches, setMatches] = useState<Customer[]>([]);
  const [completedSearch, setCompletedSearch] = useState("");
  const [error, setError] = useState(""), [directoryError, setDirectoryError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false), [reload, setReload] = useState(1), [showPairing, setShowPairing] = useState(false);
  const lock = useRef(false), request = useRef({ key: "", id: "" });

  useEffect(() => {
    let active = true;
    if (demo) {
      try {
        const saved = JSON.parse(localStorage.getItem(demoKey) ?? "{}");
        const stored = { sms: typeof saved?.sms === "string" ? saved.sms : "", phone: typeof saved?.phone === "string" ? saved.phone : "" };
        setDemoSettings(stored); setSender(stored.sms); setPhone(stored.phone);
      } catch { setError("تعذرت قراءة إعدادات العرض على الجهاز"); }
    } else if (reload && owner) {
      void readAldeemMessageSettings().then(result => {
        if (active) { if (result.ok) { setSettings(result.data); setError(""); } else setError(result.message); }
      }).catch(() => { if (active) setError("تعذرت قراءة إعدادات الرسائل"); });
    }
    return () => { active = false; };
  }, [demo, reload, owner]);

  useEffect(() => {
    // An empty search shows nothing: the list and its error are hidden while rendering, not reset here
    if (demo || !query.trim()) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void searchAldeemInvoiceCustomers(query).then(result => {
        if (!active) return;
        if (result.ok) {
          setMatches(result.data.filter(row => row.active && row.phone).map(row => ({ id: row.id, name: row.name, phone: row.phone! })));
          setCompletedSearch(query); setDirectoryError("");
        } else { setMatches([]); setDirectoryError(result.message); }
      }).catch(() => { if (active) { setMatches([]); setDirectoryError("تعذر تحميل عملاء نقاط البيع"); } });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [demo, query]);

  function saveDemo(next: DemoSettings, message: string) {
    try {
      localStorage.setItem(demoKey, JSON.stringify(next)); setDemoSettings(next); setError(""); setNotice(message); return true;
    } catch { setError("تعذر حفظ إعدادات العرض على هذا الجهاز"); return false; }
  }
  const choices = demo ? customers.filter(row => row.phone && (row.name.includes(query.trim()) || row.phone.includes(normalizeInputDigits(query.trim())))) : query.trim() ? matches : [];
  const recipient = choices.find(row => row.id === customerId);
  const wa = settings?.whatsapp;
  const waReady = demo ? !!demoSettings.phone : !!wa?.transactionalEnabled && wa.connection?.status === "connected" && !!wa.connection.verifiedPhone && wa.connection.verifiedPhone === wa.connection.phone;
  const smsReady = demo ? !!demoSettings.sms : settings?.sms?.verification === "verified";
  const canSend = (channel === "sms" ? smsReady : waReady) && !!recipient && !!body.trim();
  async function send(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !canSend || !recipient) return;
    setNotice(""); setError("");
    if (demo) {
      setNotice(`حُوكِي إرسال الرسالة إلى ${recipient.name} على ${recipient.phone} عبر ${channel === "sms" ? "SMS" : "واتساب"} ضمن العرض التجريبي`);
      setBody(""); return;
    }
    const key = JSON.stringify([channel, recipient.id, body.trim()]);
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
    lock.current = true; setBusy(true);
    try {
      const result = await sendAldeemPosMessage({ channel, customerId: recipient.id, body: body.trim(), requestId: request.current.id });
      if (!result.ok) setError(result.message);
      else {
        setNotice(outcomes[result.data.state]);
        if (result.data.state === "sent") setBody("");
        if (["sent", "failed", "blocked"].includes(result.data.state)) request.current = { key: "", id: "" };
      }
    } catch { setError("تعذر تأكيد نتيجة الإرسال أعد التحقق بنفس الرسالة"); }
    finally { lock.current = false; setBusy(false); }
  }
  // The account's WhatsApp number and SMS provider are the owner's: the server refuses an employee, so the page says so instead of failing
  if (!demo && !owner) return <section className={s.page} dir="rtl">
    <header className={s.header}><h1>رسائل SMS وواتساب</h1>{onExit && <button type="button" onClick={onExit}><ArrowRight size={16} />إعدادات نقاط البيع</button>}</header>
    <p className={s.hint}>ربط رقم واتساب الديم ومزود الرسائل النصية والإرسال لعملاء نقاط البيع يتولاه مالك الحساب</p>
  </section>;
  return <section className={s.page} dir="rtl">
    <header className={s.header}><h1>رسائل SMS وواتساب</h1>{onExit && <button type="button" onClick={onExit}><ArrowRight size={16} />إعدادات نقاط البيع</button>}</header>
    <p className={s.toolbar}>{demo ? "عرض تجريبي محلي للربط والإرسال" : "تُرسل الرسائل من رقم واتساب الديم أو من مزود الرسائل النصية المرتبط بحساب الديم"}</p>
    <div className={s.form}>
      <fieldset><legend>رقم واتساب الديم</legend>
        {demo ? <><div className={s.grid}>{field("رقم واتساب", "أدخل رقمًا سعوديًا لتجربة خطوات الربط بهذا الجهاز", "aldeem-wa", <input id="aldeem-wa" type="tel" dir="ltr" value={phone} disabled={!!demoSettings.phone || pairing} onChange={e => setPhone(e.target.value)} />)}</div>
          <div className={css.tools}>{demoSettings.phone ? <><span>مرتبط في العرض التجريبي</span><button type="button" onClick={() => { if (saveDemo({ ...demoSettings, phone: "" }, "فُصل الرقم التجريبي")) setPairing(false); }}>فصل الرقم التجريبي</button></> : pairing ? <><span>بانتظار محاكاة مسح رمز الربط</span><button type="button" onClick={() => { if (saveDemo({ ...demoSettings, phone: phone.trim() }, "ارتبط الرقم في العرض التجريبي")) setPairing(false); }}>محاكاة مسح رمز الربط</button><button type="button" onClick={() => setPairing(false)}>إلغاء</button></> : <button type="button" onClick={() => {
            if (!/^(?:05|(?:\+?966|00966)5)\d{8}$/.test(normalizeInputDigits(phone).replace(/[\s()-]/g, ""))) { setError("أدخل رقم جوال سعوديًا صحيحًا"); return; }
            setError(""); setPairing(true);
          }}>ربط رقم تجريبي</button>}</div></> : <><div className={css.tools}><span>{!settings ? "" : waReady ? `متصل · +${wa?.connection?.verifiedPhone}` : "رقم واتساب غير جاهز للإرسال"}</span><button type="button" onClick={() => { setReload(n => n + 1); setShowPairing(!showPairing); }}>{showPairing ? "إنهاء إدارة الربط وتحديث الحالة" : "إدارة ربط رقم واتساب"}</button></div>{showPairing && wa && <BrandPhonePage initialDashboard={wa ?? null} />}</>}
      </fieldset>
      <fieldset><legend>مزود الرسائل النصية</legend>{demo ? <><div className={s.grid}>{field("اسم المرسل التجريبي", "الاسم الذي يظهر عند تجربة قناة الرسائل النصية على هذا الجهاز", "aldeem-sender", <input id="aldeem-sender" maxLength={50} value={sender} onChange={e => setSender(e.target.value)} />)}</div><div className={css.tools}><button type="button" disabled={!sender.trim()} onClick={() => saveDemo({ ...demoSettings, sms: sender.trim() }, "حُفظ مرسل الرسائل النصية التجريبي")}>حفظ المرسل التجريبي</button></div></> :
        <div className={css.tools}><span>{!settings ? "" : smsReady ? `متصل · ${settings?.sms?.name}` : "لا يوجد اتصال نصي مفعّل ومتحقق منه"}</span>{owner && <button type="button" className={css.link} onClick={() => {
          // Opens the provider settings inside «إعدادات الحساب»: a plain link would leave the Aldeem workspace and come back to the overview
          writeAldeemLocation("section", "account-settings");
          writeAldeemLocation("route", "/dashboard/system/settings/sms");
        }}>إعداد مزود الرسائل النصية</button>}</div>}</fieldset>
      {!demo && <div><button type="button" onClick={() => setReload(n => n + 1)}>{settings || error ? "تحديث حالة القنوات" : "جار قراءة حالة القنوات"}</button></div>}
      <form className={s.form} onSubmit={send}><fieldset disabled={busy}><legend>رسالة إلى عميل</legend><div className={s.grid}>
        {field("قناة الإرسال", "اختر واتساب لإرسال الرسالة من رقم الديم أو SMS لإرسالها عبر مزود الرسائل النصية", "aldeem-msg-channel", <select id="aldeem-msg-channel" onFocus={() => { if (!demo && !settings) setReload(n => n || 1); }} value={channel} onChange={e => setChannel(e.target.value === "sms" ? "sms" : "whatsapp")}><option value="whatsapp">واتساب</option><option value="sms">SMS</option></select>)}
        {field("البحث عن عميل", "ابحث بالاسم أو رقم الجوال في عملاء نقاط البيع المسجلين", "aldeem-msg-search", <input id="aldeem-msg-search" type="search" maxLength={100} value={query} onChange={e => { setQuery(e.target.value); setCustomerId(""); setMatches([]); setDirectoryError(""); if (!demo && !settings && e.target.value.trim()) setReload(n => n || 1); }} />)}
        {field("العميل", "تُرسل الرسالة إلى رقم الجوال المسجل في ملف العميل المختار", "aldeem-msg-customer", <select id="aldeem-msg-customer" value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">اختر العميل</option>{choices.map(row => <option key={row.id} value={row.id}>{row.name} · {row.phone}</option>)}</select>)}
      </div>{directoryError && !!query.trim() && <p role="alert" className={s.alert}>{directoryError}</p>}{!directoryError && !!query.trim() && (demo || completedSearch === query) && !choices.length && <p role="status">لم يُعثر على عميل مطابق</p>}
      <div className={css.compose}>{field("نص الرسالة", "اكتب المحتوى الذي سيستلمه العميل عبر القناة المختارة", "aldeem-msg-body", <textarea id="aldeem-msg-body" maxLength={1600} rows={4} required value={body} onChange={e => setBody(e.target.value)} />)}</div>
      <div className={css.tools}><button type="submit" className={s.primary} disabled={!canSend || busy || (!demo && !canEdit)}>{demo ? <MessageCircle size={16}/> : <Send size={16}/>}{demo ? "محاكاة إرسال الرسالة" : busy ? "جارٍ إرسال الرسالة" : "إرسال الرسالة"}</button><span>{!demo && !settings ? "" : channel === "sms" && !smsReady ? "أكمل إعداد الرسائل النصية للإرسال" : channel === "whatsapp" && !waReady ? "اربط رقم واتساب للإرسال" : ""}</span></div>
      </fieldset></form>
    </div>
    {error && <p role="alert" className={s.alert}>{error}</p>}{notice && <p role="status" className={s.notice}>{notice}</p>}
  </section>;
}

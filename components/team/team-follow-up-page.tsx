"use client";

import { useMemo, useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import { Bot, CalendarClock, Check, ChevronDown, MessageCircle, Phone, RefreshCw, Search, UserRound } from "lucide-react";
import { loadTeamFollowUpAction, recordTeamContactAction } from "@/app/actions/team-follow-up";
import type { TeamBrand, TeamFollowUpData } from "@/lib/data/team-follow-up";
import type { TeamContact } from "@/lib/data/agent-report";
import { CONTACT_CHANNELS, CONTACT_RESULTS, contactChannelLabel, contactResultLabel } from "@/lib/team/follow-up-options";
import s from "./team-follow-up-page.module.css";

type View = "idle" | "contacted" | "agent" | "appointments";
const MEMBER_KEY = "branda-team-member";

// The member's name lives on their own device only. It is read as an outside store, so the first paint on the
// device already knows it; the server never does (null).
let rememberedMember = "";
function readMember() {
  try { return (localStorage.getItem(MEMBER_KEY) ?? rememberedMember).trim().slice(0, 60); } catch { return rememberedMember; }
}
function subscribeMember(listener: () => void) {
  window.addEventListener(MEMBER_KEY, listener); window.addEventListener("storage", listener);
  return () => { window.removeEventListener(MEMBER_KEY, listener); window.removeEventListener("storage", listener); };
}
function rememberMember(name: string) {
  rememberedMember = name;
  try { if (name) localStorage.setItem(MEMBER_KEY, name); else localStorage.removeItem(MEMBER_KEY); } catch { /* kept for this visit */ }
  window.dispatchEvent(new Event(MEMBER_KEY));
}

function ago(value: string | null) {
  if (!value) return "";
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60_000));
  if (minutes < 1) return "الآن";
  if (minutes < 60) return `قبل ${minutes} دقيقة`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `قبل ${hours} ساعة`;
  return `قبل ${Math.round(hours / 24)} يوم`;
}
function at(value: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
}

function AgentLine({ brand }: { brand: TeamBrand }) {
  const a = brand.agent;
  const text = a.optedOut ? "صاحبها طلب من الوكيل ما يراسله"
    : a.attempts > 0 ? `الوكيل أرسل ${a.attempts} ${a.attempts === 1 ? "رسالة" : "رسائل"} آخرها ${ago(a.lastSentAt)} · ${a.replied ? "ورد عليه صاحبها" : "وما رد صاحبها"}`
    : a.holdUntil ? `متابعة الوكيل مؤجلة لين ${at(a.holdUntil)}`
    : a.switchedOn ? "متابعة الوكيل مفعّلة وما أرسل لها للحين" : "الوكيل ما يتابعها";
  return <p className={`${s.agentLine} ${a.attempts > 0 || a.switchedOn ? s.agentOn : ""}`}><Bot aria-hidden="true" />{text}</p>;
}

function ContactList({ contacts }: { contacts: TeamContact[] }) {
  const [open, setOpen] = useState(false);
  if (!contacts.length) return null;
  const shown = open ? contacts : contacts.slice(0, 2);
  return <div className={s.history}>
    <ul>{shown.map(item => <li key={item.id}>
      <div><strong>{item.memberName}</strong><span>{contactChannelLabel(item.channel)} · {ago(item.createdAt)}</span></div>
      <p className={s.result}>{contactResultLabel(item.result)}</p>
      {item.note ? <p>{item.note}</p> : null}
      {item.appointmentAt ? <p className={s.appointment}><CalendarClock aria-hidden="true" />موعد {at(item.appointmentAt)}</p> : null}
    </li>)}</ul>
    {contacts.length > 2 ? <button type="button" className={s.more} onClick={() => setOpen(value => !value)}><ChevronDown aria-hidden="true" data-open={open} />{open ? "إخفاء" : `كل التواصل السابق (${contacts.length})`}</button> : null}
  </div>;
}

function ContactForm({ brand, member, token, onSaved, onCancel }: { brand: TeamBrand; member: string; token: string; onSaved: (contact: TeamContact) => void; onCancel: () => void }) {
  const [channel, setChannel] = useState<string>("call");
  const [result, setResult] = useState<string>("");
  const [note, setNote] = useState("");
  const [appointment, setAppointment] = useState("");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!result) { setMessage("اختر نتيجة التواصل"); return; }
    // The device's own clock decides the moment; it is stored as one exact instant
    const when = appointment ? new Date(appointment) : null;
    if (when && Number.isNaN(when.getTime())) { setMessage("راجع تاريخ الموعد ووقته"); return; }
    start(async () => {
      const saved = await recordTeamContactAction(token, { cafeId: brand.id, memberName: member, channel, result, note, appointmentAt: when ? when.toISOString() : null });
      if (saved.ok) onSaved(saved.contact); else setMessage(saved.message);
    });
  }
  return <form className={s.form} onSubmit={submit} aria-busy={pending}>
    <fieldset disabled={pending}>
      <legend>طريقة التواصل</legend>
      <div className={s.options}>{CONTACT_CHANNELS.map(([id, label]) => <label key={id} className={channel === id ? s.picked : ""}><input type="radio" name={`channel-${brand.id}`} checked={channel === id} onChange={() => setChannel(id)} />{label}</label>)}</div>
    </fieldset>
    <fieldset disabled={pending}>
      <legend>النتيجة</legend>
      <div className={s.options}>{CONTACT_RESULTS.map(([id, label]) => <label key={id} className={result === id ? s.picked : ""}><input type="radio" name={`result-${brand.id}`} checked={result === id} onChange={() => { setResult(id); setMessage(""); }} />{label}</label>)}</div>
    </fieldset>
    <label className={s.field}><span>ملاحظة لباقي الفريق</span><textarea rows={3} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} placeholder="إيش قال صاحب العلامة وإيش يحتاج" disabled={pending} /></label>
    <label className={s.field}><span>موعد قادم إن وجد</span><input type="datetime-local" value={appointment} onChange={event => setAppointment(event.target.value)} disabled={pending} /><small>يوصل الإدارة تذكير على الواتساب قبل الموعد بساعتين</small></label>
    {message ? <p className={s.error} role="alert">{message}</p> : null}
    <div className={s.formActions}><button type="submit" className={s.primary} disabled={pending}><Check aria-hidden="true" />{pending ? "جاري الحفظ" : "حفظ التواصل"}</button><button type="button" className={s.plain} onClick={onCancel} disabled={pending}>إلغاء</button></div>
  </form>;
}

function BrandCard({ brand, member, token, clock, onSaved }: { brand: TeamBrand; member: string; token: string; clock: number; onSaved: (contact: TeamContact) => void }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const latest = brand.contacts[0];
  const recent = latest && clock - Date.parse(latest.createdAt) < 48 * 3_600_000;
  return <article className={s.card}>
    <header>
      <div><h2>{brand.name}</h2><p>{brand.category}{brand.country ? ` · ${brand.country}` : ""}{brand.ownerName ? ` · ${brand.ownerName}` : ""}</p></div>
      <span className={`${s.state} ${brand.health === "idle" ? s.stateIdle : ""}`}>{brand.health === "idle" && brand.idleDays !== null ? `خاملة من ${brand.idleDays} يوم` : brand.label}</span>
    </header>
    {brand.reasons.length ? <ul className={s.reasons}>{brand.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul> : null}
    {recent ? <p className={s.warning}>تواصل معها {latest.memberName} {ago(latest.createdAt)} والنتيجة: {contactResultLabel(latest.result)}</p> : null}
    <AgentLine brand={brand} />
    <ContactList contacts={brand.contacts} />
    {saved && !open ? <p className={s.done} role="status"><Check aria-hidden="true" />تم حفظ تواصلك</p> : null}
    <div className={s.actions}>
      {brand.ownerPhone ? <a className={s.call} href={`tel:+${brand.ownerPhone}`}><Phone aria-hidden="true" />اتصال</a> : null}
      {brand.ownerPhone ? <a className={s.whatsapp} href={`https://wa.me/${brand.ownerPhone}`} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden="true" />واتساب</a> : null}
      {!open ? <button type="button" className={s.primary} onClick={() => { setOpen(true); setSaved(false); }}>سجّل تواصل</button> : null}
    </div>
    {brand.ownerPhone ? <p className={s.number}><bdi dir="ltr">+{brand.ownerPhone}</bdi></p> : <p className={s.number}>ما فيه رقم مسجل لصاحب العلامة</p>}
    {open ? <ContactForm brand={brand} member={member} token={token} onCancel={() => setOpen(false)} onSaved={contact => { onSaved(contact); setOpen(false); setSaved(true); }} /> : null}
  </article>;
}

export function TeamFollowUpPage({ token, initial }: { token: string; initial: TeamFollowUpData }) {
  const [data, setData] = useState(initial);
  const member = useSyncExternalStore(subscribeMember, readMember, () => null);
  const [typed, setTyped] = useState("");
  const [view, setView] = useState<View>("idle");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshing, refresh] = useTransition();

  function choose(name: string) {
    const clean = name.replace(/\s+/g, " ").trim().slice(0, 60);
    if (clean.length >= 2) rememberMember(clean);
  }
  function reload() {
    refresh(async () => {
      const fresh = await loadTeamFollowUpAction(token);
      if (fresh) { setData(fresh); setNotice(""); } else setNotice("الرابط ما عاد يعمل اطلب الرابط الجديد من الإدارة");
    });
  }
  function added(contact: TeamContact) {
    setData(current => ({
      ...current,
      brands: current.brands.map(brand => brand.id === contact.cafeId ? { ...brand, contacts: [contact, ...brand.contacts] } : brand),
      appointments: contact.appointmentAt ? [...current.appointments, contact].sort((a, b) => Date.parse(a.appointmentAt!) - Date.parse(b.appointmentAt!)) : current.appointments,
    }));
  }

  const counts = useMemo(() => ({
    idle: data.brands.filter(brand => brand.health === "idle" && !brand.contacts.length).length,
    contacted: data.brands.filter(brand => brand.contacts.length).length,
    agent: data.brands.filter(brand => brand.agent.attempts > 0 || brand.agent.switchedOn).length,
    appointments: data.appointments.length,
  }), [data]);
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.brands.filter(brand => (view === "idle" ? brand.health === "idle" && !brand.contacts.length : view === "contacted" ? brand.contacts.length > 0 : brand.agent.attempts > 0 || brand.agent.switchedOn)
      && (!needle || brand.name.toLowerCase().includes(needle) || brand.ownerName.toLowerCase().includes(needle) || brand.ownerPhone.includes(needle)));
  }, [data, view, query]);

  if (member === null) return <main className={s.page} dir="rtl" aria-busy="true" />;
  if (!member) return <main className={s.page} dir="rtl">
    <section className={s.welcome}>
      <span className={s.brandMark}>برندة</span>
      <h1>متابعة العلامات</h1>
      <p>اختر اسمك عشان يظهر لباقي الفريق مين تواصل مع كل علامة</p>
      {data.members.length ? <div className={s.names}>{data.members.map(name => <button type="button" key={name} onClick={() => choose(name)}><UserRound aria-hidden="true" />{name}</button>)}</div> : null}
      <form onSubmit={event => { event.preventDefault(); choose(typed); }}>
        <label className={s.field}><span>{data.members.length ? "اسمك مو في القائمة؟ اكتبه" : "اكتب اسمك"}</span><input value={typed} onChange={event => setTyped(event.target.value)} maxLength={60} autoComplete="name" /></label>
        <button type="submit" className={s.primary} disabled={typed.trim().length < 2}>دخول</button>
      </form>
    </section>
  </main>;

  const tabs: [View, string, number][] = [["idle", "تنتظر تواصل", counts.idle], ["contacted", "تواصلنا معها", counts.contacted], ["agent", "يتابعها الوكيل", counts.agent], ["appointments", "المواعيد", counts.appointments]];
  return <main className={s.page} dir="rtl">
    <header className={s.top}>
      <div><span className={s.brandMark}>برندة</span><h1>متابعة العلامات</h1></div>
      <div className={s.me}><button type="button" className={s.plain} onClick={() => { rememberMember(""); setTyped(""); }}><UserRound aria-hidden="true" />{member}</button><button type="button" className={s.plain} onClick={reload} disabled={refreshing} aria-label="تحديث القائمة"><RefreshCw aria-hidden="true" data-spin={refreshing} /></button></div>
    </header>
    {notice ? <p className={s.error} role="alert">{notice}</p> : null}
    <nav className={s.tabs} aria-label="أقسام المتابعة">{tabs.map(([id, label, count]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>{label}<b>{count}</b></button>)}</nav>

    {view === "appointments" ? <section className={s.list}>
      {data.appointments.length ? data.appointments.map(item => <article className={s.card} key={item.id}>
        <header><div><h2>{item.brandName}</h2><p>{item.memberName} · {contactResultLabel(item.result)}</p></div><span className={s.state}><CalendarClock aria-hidden="true" />{at(item.appointmentAt)}</span></header>
        {item.note ? <p className={s.noteText}>{item.note}</p> : null}
      </article>) : <p className={s.empty}>ما فيه مواعيد قادمة</p>}
    </section> : <>
      <label className={s.search}><Search aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث باسم العلامة أو صاحبها أو الجوال" aria-label="بحث" /></label>
      <section className={s.list}>
        {list.map(brand => <BrandCard key={brand.id} brand={brand} member={member} token={token} clock={Date.parse(data.generatedAt)} onSaved={added} />)}
        {!list.length ? <p className={s.empty}>{view === "idle" ? "ما فيه علامات خاملة تنتظر تواصل" : view === "contacted" ? "ما سجل أحد تواصلاً للحين" : "الوكيل ما يتابع أي علامة للحين"}</p> : null}
      </section>
    </>}
  </main>;
}

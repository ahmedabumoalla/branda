"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { Bot, CalendarClock, Check, ChevronDown, ChevronLeft, CircleDashed, Flag, LogOut, MessageCircle, NotebookPen, Phone, RefreshCw, Search, UserRound, X } from "lucide-react";
import { loadTeamFollowUpAction, loginTeamMemberAction, logoutTeamMemberAction, recordTeamContactAction } from "@/app/actions/team-follow-up";
import type { TeamBrand, TeamFollowUpData } from "@/lib/data/team-follow-up";
import type { TeamContact } from "@/lib/data/agent-report";
import { normalizeInputDigits } from "@/lib/auth/input-digits";
import { CONTACT_CHANNELS, CONTACT_RESULTS, contactChannelLabel, contactResultLabel } from "@/lib/team/follow-up-options";
import s from "./team-follow-up-page.module.css";

type View = "priority" | "contacted" | "agent" | "appointments";

const arabic = "ar-SA-u-ca-gregory-nu-latn";
const number = new Intl.NumberFormat(arabic);
const date = new Intl.DateTimeFormat(arabic, { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric" });
const dateTime = new Intl.DateTimeFormat(arabic, { timeZone: "Asia/Riyadh", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
function formatDate(value: string | null, format = date) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? format.format(time) : "غير متاح";
}
function phoneDigits(raw: string) {
  const digits = normalizeInputDigits(raw).trim().replace(/[\s()-]/g, "").replace(/^(\+|00)/, "");
  return /^[1-9]\d{6,14}$/.test(digits) ? digits : null;
}

export function TeamFollowUpLogin({ token }: { token: string }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const values = new FormData(event.currentTarget);
    setError("");
    start(async () => {
      try {
        const result = await loginTeamMemberAction(token, String(values.get("name") ?? "").trim(), normalizeInputDigits(String(values.get("phone") ?? "")).trim());
        if (result.ok) window.location.reload();
        else setError(result.message);
      } catch { setError("تعذر الاتصال حاول مجددًا"); }
    });
  }
  return <main className={s.page} dir="rtl" lang="ar">
    <section className={s.welcome}>
      <span className={s.brandMark}>برندة</span>
      <h1>دخول فريق المتابعة</h1>
      <p>أدخل اسمك ورقم جوالك المسجلين لدى الإدارة</p>
      <form onSubmit={submit} aria-busy={pending}>
        <label className={s.field}><span>اسم عضو الفريق</span><input name="name" required autoComplete="name" maxLength={60} disabled={pending} /></label>
        <label className={s.field}><span>رقم الجوال</span><input name="phone" required type="tel" inputMode="tel" dir="ltr" autoComplete="tel" maxLength={32} disabled={pending} /></label>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <button className={s.primary} type="submit" disabled={pending}>{pending ? "جارٍ التحقق" : "دخول"}</button>
      </form>
    </section>
  </main>;
}

function AgentLine({ brand }: { brand: TeamBrand }) {
  const a = brand.agent;
  const summary = a.optedOut ? "طلب المالك إيقاف رسائل الوكيل"
    : a.attempts > 0 ? "رسائل الوكيل " + number.format(a.attempts) + " · " + (a.replied ? "رد المالك" : "لم يصل رد") + (a.lastSentAt ? " · " + formatDate(a.lastSentAt) : "")
    : a.holdUntil ? "متابعة الوكيل مؤجلة حتى " + formatDate(a.holdUntil, dateTime)
    : a.switchedOn ? "متابعة الوكيل مفعّلة ولم يرسل بعد" : "متابعة الوكيل متوقفة";
  return <p className={s.agentLine}><Bot aria-hidden="true" />{summary}</p>;
}

function ContactList({ contacts }: { contacts: TeamContact[] }) {
  if (!contacts.length) return null;
  return <details className={s.history}>
    <summary>سجل التواصل ({number.format(contacts.length)})<ChevronDown aria-hidden="true" /></summary>
    <ul>{contacts.map(item => <li key={item.id}>
      <div><strong>{item.memberName}</strong><span>{formatDate(item.createdAt, dateTime)}</span></div>
      <p className={s.result}>{contactChannelLabel(item.channel)} · {contactResultLabel(item.result)}</p>
      {item.note && <p>{item.note}</p>}
      {item.appointmentAt && <p className={s.appointment}><CalendarClock aria-hidden="true" />{formatDate(item.appointmentAt, dateTime)}</p>}
    </li>)}</ul>
  </details>;
}

function useTeamDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    const el = dialog.current;
    el?.showModal();
    return () => {
      el?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return dialog;
}

function ContactDialog({ brand, token, onSaved, onCancel }: { brand: TeamBrand; token: string; onSaved: (contact: TeamContact) => void; onCancel: () => void }) {
  const dialog = useTeamDialog();
  const titleId = useId();
  const [channel, setChannel] = useState<string>("call");
  const [result, setResult] = useState("");
  const [note, setNote] = useState("");
  const [appointment, setAppointment] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!result) { setError("اختر نتيجة التواصل"); return; }
    const instant = appointment ? new Date(appointment + ":00+03:00") : null;
    if (instant && (!Number.isFinite(instant.getTime()) || instant.getTime() <= Date.now())) { setError("اختر موعدًا قادمًا بتوقيت الرياض"); return; }
    setError("");
    start(async () => {
      try {
        const saved = await recordTeamContactAction(token, { cafeId: brand.id, channel, result, note, appointmentAt: instant?.toISOString() ?? null });
        if (saved.ok) onSaved(saved.contact);
        else setError(saved.message);
      } catch { setError("تعذر حفظ التواصل تحقق من اتصالك"); }
    });
  }

  return <dialog ref={dialog} aria-labelledby={titleId} className={s.dialog} onCancel={event => { event.preventDefault(); if (!pending) onCancel(); }}>
    <header className={s.dialogHead}><div><h2 id={titleId}>تسجيل تواصل</h2><p>{brand.name}</p></div><button className={s.iconButton} type="button" aria-label="إغلاق" onClick={onCancel} disabled={pending}><X aria-hidden="true" /></button></header>
    <form className={s.form} onSubmit={submit} aria-busy={pending}>
      <fieldset disabled={pending}><legend>طريقة التواصل</legend><div className={s.options}>{CONTACT_CHANNELS.map(([id, label]) => <label key={id} className={channel === id ? s.picked : undefined}>
        <input type="radio" name="channel" checked={channel === id} onChange={() => setChannel(id)} />{label}</label>)}</div></fieldset>
      <label className={s.field}><span>نتيجة التواصل</span><select value={result} onChange={event => setResult(event.target.value)} required disabled={pending}>
        <option value="">اختر النتيجة</option>{CONTACT_RESULTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label className={s.field}><span>ملاحظة للفريق</span><textarea rows={3} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} disabled={pending} /></label>
      <label className={s.field}><span>الموعد القادم إن وجد</span><input dir="ltr" type="datetime-local" value={appointment} onChange={event => setAppointment(event.target.value)} disabled={pending} /><small>بتوقيت الرياض</small></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.formActions}><button type="submit" className={s.primary} disabled={pending}><Check aria-hidden="true" />{pending ? "جارٍ الحفظ" : "حفظ التواصل"}</button><button type="button" className={s.plain} onClick={onCancel} disabled={pending}>إلغاء</button></div>
    </form>
  </dialog>;
}

function ContactStatus({ brand }: { brand: TeamBrand }) {
  if (brand.contacts.length) return <span className={s.contactStatus} data-contact="team"><Check aria-hidden="true" />تواصل الفريق</span>;
  if (brand.agent.attempts > 0) return <span className={s.contactStatus} data-contact="agent"><Bot aria-hidden="true" />تواصل الوكيل فقط</span>;
  return <span className={s.contactStatus}><CircleDashed aria-hidden="true" />لم يُسجّل تواصل</span>;
}

function Priority({ brand }: { brand: TeamBrand }) {
  return <span className={s.priorityTag} data-level={brand.priorityLabel}><Flag aria-hidden="true" />أولوية {brand.priorityLabel}</span>;
}

function BrandRow({ brand, onOpen }: { brand: TeamBrand; onOpen: () => void }) {
  return <button type="button" className={s.brandRow} aria-haspopup="dialog" onClick={onOpen}>
    <span className={s.rowText}><strong><bdi>{brand.name}</bdi></strong>
      <span className={s.rowMeta}><Priority brand={brand} /><ContactStatus brand={brand} /></span>
    </span>
    <ChevronLeft className={s.rowArrow} aria-hidden="true" />
  </button>;
}

function BrandDetails({ brand, onNote, onClose, saved }: { brand: TeamBrand; onNote: () => void; onClose: () => void; saved: string }) {
  const dialog = useTeamDialog();
  const title = useId();
  const phone = phoneDigits(brand.ownerPhone);
  const latest = brand.contacts[0];
  const days = brand.trialDaysRemaining;
  const expiring = days !== null && days > 0 && days <= 7 && (brand.cards ?? 0) > 0;
  return <dialog ref={dialog} aria-labelledby={title} className={`${s.dialog} ${s.detailDialog}`} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className={s.detailHead}><h2 id={title}><bdi>{brand.name}</bdi></h2><button type="button" className={s.iconButton} onClick={onClose} aria-label="إغلاق تفاصيل العلامة"><X aria-hidden="true" /></button></header>
    <div className={s.detailBody}>
    <section className={s.detailSection}><h3>أولوية المتابعة</h3>
    <div className={s.rowMeta}><Priority brand={brand} /><span className={s.state}>{brand.label}</span></div>
    {brand.priorityReason && <p className={s.reasonText}>{brand.priorityReason}</p>}
    <dl className={s.metrics}>
      <div><dt>بطاقات الولاء</dt><dd>{brand.cards === null ? "غير متاح" : number.format(brand.cards)}</dd></div>
      <div data-expiring={expiring || undefined}><dt>المتبقي من التجربة</dt><dd>{days === null ? "لا توجد تجربة حالية" : days === 0 ? "انتهت" : number.format(days) + " يوم"}</dd></div>
    </dl>
    </section>
    <section className={s.detailSection}><h3>بيانات الحساب</h3>
    <dl className={s.facts}>
      <div><dt>اسم المالك</dt><dd>{brand.ownerName || "غير متاح"}</dd></div><div><dt>الدولة</dt><dd>{brand.country || "غير متاح"}</dd></div>
      <div><dt>نوع النشاط</dt><dd>{brand.category}</dd></div><div><dt>عمر الحساب</dt><dd>{brand.ageDays === null ? "غير متاح" : number.format(brand.ageDays) + " يوم"}</dd></div>
      <div><dt>تاريخ الإنشاء</dt><dd>{formatDate(brand.createdAt)}</dd></div><div><dt>تاريخ التفعيل</dt><dd>{formatDate(brand.activatedAt)}</dd></div>
      <div><dt>آخر نشاط</dt><dd>{formatDate(brand.lastActivityAt, dateTime)}</dd></div>
    </dl>
    {brand.reasons.length > 0 && <ul className={s.reasons}>{brand.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    </section>
    <section className={s.detailSection}><h3>متابعة التواصل</h3>
    <ContactStatus brand={brand} />
    {latest && <p className={s.warning}>آخر تواصل للفريق · {latest.memberName} · {formatDate(latest.createdAt, dateTime)} · {contactResultLabel(latest.result)}</p>}
    <AgentLine brand={brand} />
    <ContactList contacts={brand.contacts} />
    {saved && <p role="status" className={s.done}><Check aria-hidden="true" />{saved}</p>}
    </section></div>
    <footer className={s.detailFooter}><p className={s.number}>رقم المالك · {phone ? <bdi dir="ltr">+{phone}</bdi> : "غير متاح"}</p><div className={s.actions}>
      {phone && <><a className={s.call} href={"tel:+" + phone} aria-label={"اتصال بصاحب " + brand.name}><Phone aria-hidden="true" />اتصال</a>
        <a className={s.whatsapp} href={"https://wa.me/" + phone} target="_blank" rel="noopener noreferrer" aria-label={"مراسلة " + brand.name + " على واتساب"}><MessageCircle aria-hidden="true" />واتساب</a></>}
      <button type="button" className={s.primary} aria-haspopup="dialog" onClick={onNote}><NotebookPen aria-hidden="true" />تسجيل تواصل</button>
    </div></footer>
  </dialog>;
}

export function TeamFollowUpPage({ token, initial }: { token: string; initial: TeamFollowUpData }) {
  const [data, setData] = useState(initial);
  const [view, setView] = useState<View>("priority");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(20);
  const [editing, setEditing] = useState<TeamBrand | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = data.brands.find(brand => brand.id === selectedId);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [refreshing, refresh] = useTransition();
  const [loggingOut, logout] = useTransition();
  const [blocked, setBlocked] = useState(false);
  const refreshId = useRef(0);
  const reload = useCallback(() => {
    const id = ++refreshId.current;
    setError("");
    refresh(async () => {
      try {
        const fresh = await loadTeamFollowUpAction(token);
        if (id !== refreshId.current) return;
        if (fresh) {
          setData(fresh);
          setSelectedId(current => fresh.brands.some(brand => brand.id === current) ? current : null);
          setBlocked(false);
          setEditing(current => current ? fresh.brands.find(brand => brand.id === current.id) ?? null : null);
          setSaved("");
        } else {
          setBlocked(true);
          setSelectedId(null);
          setEditing(null);
          setSaved("");
          window.location.reload();
        }
      } catch {
        if (id !== refreshId.current) return;
        setBlocked(true);
        setSelectedId(null);
        setEditing(null);
        setSaved("");
        setError("تعذر التحقق من صلاحية القائمة تحقق من اتصالك");
      }
    });
  }, [refresh, token]);
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") reload(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) { setBlocked(true); reload(); } };
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onShow);
    return () => { window.removeEventListener("focus", onFocus); window.removeEventListener("pageshow", onShow); };
  }, [reload]);
  function exit() {
    setError("");
    logout(async () => {
      try { await logoutTeamMemberAction(token); window.location.reload(); }
      catch { setError("تعذر تسجيل الخروج حاول مجددًا"); }
    });
  }
  function added(contact: TeamContact) {
    setData(current => ({
      ...current,
      brands: current.brands.map(brand => brand.id === contact.cafeId ? { ...brand, contacts: [contact, ...brand.contacts.filter(item => item.id !== contact.id)] } : brand),
      appointments: contact.appointmentAt ? [...current.appointments.filter(item => item.id !== contact.id), contact].sort((a, b) => Date.parse(a.appointmentAt!) - Date.parse(b.appointmentAt!)) : current.appointments,
    }));
    setEditing(null);
    setSaved("تم حفظ التواصل مع " + contact.brandName);
  }
  const lists = useMemo(() => ({
    priority: data.brands,
    contacted: data.brands.filter(brand => brand.contacts.length > 0),
    agent: data.brands.filter(brand => brand.agent.attempts > 0 || brand.agent.switchedOn),
  }), [data.brands]);
  const tabs: [View, string, number][] = [["priority", "أولوية التواصل", lists.priority.length], ["contacted", "تواصلنا معها", lists.contacted.length], ["agent", "يتابعها الوكيل", lists.agent.length], ["appointments", "المواعيد", data.appointments.length]];
  const needle = normalizeInputDigits(query).trim().toLowerCase();
  const matches = (value: string) => normalizeInputDigits(value).toLowerCase().includes(needle);
  const list = view === "appointments" ? [] : lists[view].filter(brand => matches(brand.name) || matches(brand.ownerName) || matches(brand.ownerPhone));
  const appointments = view === "appointments" ? data.appointments.filter(item => matches(item.brandName) || matches(item.memberName)) : [];
  const noResults = needle ? "لا توجد نتائج مطابقة للبحث" : view === "appointments" ? "لا توجد مواعيد قادمة" : "لا توجد علامات في هذه القائمة";

  if (blocked) return <main className={s.page} dir="rtl" lang="ar"><section className={s.welcome}>
    <h1>متابعة العلامات</h1>
    <p role={error ? "alert" : "status"}>{error || "جارٍ التحقق من صلاحية القائمة"}</p>
    <button type="button" className={s.primary} onClick={reload} disabled={refreshing}>إعادة التحقق</button>
  </section></main>;
  return <main className={s.page} dir="rtl" lang="ar">
    <header className={s.top}><div><span className={s.brandMark}>برندة</span><h1>متابعة العلامات</h1></div>
      <div className={s.me}><span><UserRound aria-hidden="true" />{data.memberName}</span><button type="button" className={s.plain} onClick={exit} disabled={loggingOut}>{loggingOut ? "جارٍ الخروج" : "خروج"}<LogOut aria-hidden="true" /></button></div>
    </header>
    {error && <p className={s.error} role="alert">{error}</p>}
    <nav className={s.tabs} aria-label="أقسام المتابعة">{tabs.map(([id, label, count]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => { setView(id); setQuery(""); setVisibleCount(20); setSaved(""); }}>{label}<b>{number.format(count)}</b></button>)}</nav>
    <div className={s.tools}>
      <label className={s.search}><Search aria-hidden="true" /><input type="search" value={query} onChange={event => { setQuery(event.target.value); setVisibleCount(20); }} placeholder={view === "appointments" ? "ابحث باسم العلامة أو عضو الفريق" : "ابحث باسم العلامة أو المالك أو الجوال"} aria-label="بحث" /></label>
      <button type="button" className={s.iconButton} onClick={reload} disabled={refreshing || editing !== null} aria-label="تحديث القائمة"><RefreshCw aria-hidden="true" data-spin={refreshing} /></button>
    </div>
    {saved && !selected && <p role="status" className={s.done}><Check aria-hidden="true" />{saved}</p>}
    <section className={s.list} aria-label={tabs.find(([id]) => id === view)?.[1]} aria-busy={refreshing}>
      {view === "appointments" ? appointments.map(item => <article className={s.card} key={item.id}>
        <header><div><h2>{item.brandName}</h2><p>{item.memberName} · {contactResultLabel(item.result)}</p></div></header>
        <p className={s.appointment}><CalendarClock aria-hidden="true" />{formatDate(item.appointmentAt, dateTime)} بتوقيت الرياض</p>
        {item.note && <p className={s.noteText}>{item.note}</p>}
      </article>) : list.slice(0, visibleCount).map(brand => <BrandRow key={brand.id} brand={brand} onOpen={() => { setSelectedId(brand.id); setSaved(""); }} />)}
      {!list.length && !appointments.length && <p className={s.empty}>{noResults}</p>}
    </section>
    {list.length > visibleCount && <button type="button" className={s.plain} onClick={() => setVisibleCount(count => count + 20)}>عرض المزيد من العلامات</button>}
    {selected && <BrandDetails brand={selected} onClose={() => setSelectedId(null)} onNote={() => { setEditing(selected); setSaved(""); }} saved={saved} />}
    {editing && <ContactDialog brand={editing} token={token} onCancel={() => setEditing(null)} onSaved={added} />}
  </main>;
}

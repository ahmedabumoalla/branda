"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { Activity, BadgeCheck, CalendarClock, Coins, Copy, Gauge, Link2, MessageCircle, PhoneCall, Send, Sparkles, Store, UserPlus, Users, Wallet, X } from "lucide-react";
import type { MonitoredBrand } from "@/lib/data/admin-brand-monitor";
import type { AgentReport, TeamContact, TeamSettings } from "@/lib/data/agent-report";
import { createTeamLinkAction, saveAgentCreditAction, saveTeamHiddenBrandsAction, saveTeamMembersAction } from "@/app/actions/admin-agent-drafts";
import { contactChannelLabel, contactResultLabel } from "@/lib/team/follow-up-options";
import s from "./admin-agent-report.module.css";

type Team = { settings: TeamSettings; contacts: TeamContact[]; appointments: TeamContact[] };
const SAR_PER_USD = 3.75;
const number = (value: number, digits = 0) => value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const usd = (value: number) => `$${number(value, value > 0 && value < 1 ? 3 : 2)}`;
const sar = (value: number) => `≈ ${number(value * SAR_PER_USD, 2)} ريال`;
// Never over less than one day: a few hours of traffic is not stretched into a daily rate
const perDay = (count: number, days: number) => number(count / Math.max(1, days), 1);
function when(value: string | null, withTime = true) {
  if (!value) return "—";
  return new Date(value).toLocaleString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "long", ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}) });
}

function Figure({ icon: Icon, label, value, hint }: { icon: typeof Activity; label: string; value: string; hint?: string }) {
  return <div className={s.figure}><span className={s.figureIcon}><Icon aria-hidden="true" /></span><span className={s.figureLabel}>{label}</span><strong>{value}</strong>{hint ? <small>{hint}</small> : null}</div>;
}

function Credit({ report }: { report: AgentReport }) {
  const [amount, setAmount] = useState(report.credit.creditUsd === null ? "" : String(report.credit.creditUsd));
  const [date, setDate] = useState(report.credit.creditFrom ? new Date(Date.parse(report.credit.creditFrom) + 3 * 3_600_000).toISOString().slice(0, 10) : "");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const week = report.spend.week, today = report.spend.today;
  const fullDay = week.daysRecorded >= 1;
  const daily = fullDay ? week.costUsd / week.daysRecorded : 0;
  const credit = report.credit.creditUsd, remaining = credit === null ? null : credit - report.credit.usedUsd;
  const daysLeft = remaining !== null && remaining > 0 && daily > 0 ? Math.floor(remaining / daily) : null;
  function save(event: FormEvent) {
    event.preventDefault();
    const value = amount.trim() === "" ? null : Number(amount);
    if (value !== null && !Number.isFinite(value)) { setNote("اكتب المبلغ بالأرقام"); return; }
    start(async () => setNote((await saveAgentCreditAction({ amountUsd: value, fromDate: value === null ? null : date || null })).message));
  }
  return <section className={s.block} aria-labelledby="agent-credit">
    <h3 id="agent-credit"><Wallet aria-hidden="true" />رصيد الوكيل واستهلاكه</h3>
    <div className={s.figures}>
      <Figure icon={Coins} label="استهلاك اليوم" value={usd(today.costUsd)} hint={`${sar(today.costUsd)} · ${number(today.calls)} طلب`} />
      <Figure icon={Gauge} label="متوسط اليوم" value={fullDay ? usd(daily) : "—"} hint={fullDay ? `${sar(daily)} · من آخر ${number(week.daysRecorded, 1)} يوم مسجل` : "يظهر بعد أول يوم كامل من التسجيل"} />
      <Figure icon={Activity} label="آخر 30 يوم" value={usd(report.spend.month.costUsd)} hint={`${sar(report.spend.month.costUsd)} · ${number(report.spend.month.calls)} طلب`} />
      <Figure icon={Wallet} label="المستهلك من الرصيد" value={credit === null ? "—" : usd(report.credit.usedUsd)} hint={credit === null ? "سجل الرصيد تحت" : `منذ ${when(report.credit.creditFrom, false)}`} />
      <Figure icon={Sparkles} label="الرصيد المتبقي" value={remaining === null ? "—" : usd(Math.max(0, remaining))} hint={remaining === null ? "يظهر بعد تسجيل الرصيد" : daysLeft === null ? sar(Math.max(0, remaining)) : `${sar(Math.max(0, remaining))} · يكفي تقريباً ${number(daysLeft)} يوم`} />
    </div>
    <form className={s.creditForm} onSubmit={save}>
      <label><span>الرصيد اللي شحنته بالدولار</span><input dir="ltr" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="50" /></label>
      <label><span>تاريخ الشحن</span><input dir="ltr" type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
      <button type="submit" disabled={pending}>{pending ? "جاري الحفظ" : "حفظ الرصيد"}</button>
    </form>
    {note ? <p className={s.note} role="status">{note}</p> : null}
    <ul className={s.fine}>
      <li>كل الأرقام محسوبة من سجل المنصة لطلبات الوكيل، لأن أنثروبيك ما تعطي قراءة مباشرة للرصيد من مفتاح الربط. الرقم الأدق دائماً في حسابك عندهم</li>
      {report.firstUsageAt ? <li>تسجيل الاستهلاك بدأ {when(report.firstUsageAt)} وما قبله غير مسجل</li> : <li>ما فيه استهلاك مسجل للحين. التسجيل يبدأ من أول رد للوكيل بعد هذا التحديث، وما قبله غير مسجل</li>}
      {report.spend.month.callsWithoutPrice > 0 ? <li>{number(report.spend.month.callsWithoutPrice)} طلب رد عليه نموذج بدون سعر مسجل عندنا، فمحسوب في العدد وغير محسوب في التكلفة</li> : null}
      <li>تفريغ الرسائل الصوتية يتم عند مزود ثاني وتكلفته غير داخلة هنا</li>
    </ul>
  </section>;
}

function Traffic({ report }: { report: AgentReport }) {
  const rows = [["اليوم", report.traffic.today], ["آخر 7 أيام", report.traffic.week], ["آخر 30 يوم", report.traffic.month]] as const;
  return <section className={s.block} aria-labelledby="agent-traffic">
    <h3 id="agent-traffic"><MessageCircle aria-hidden="true" />الرسائل والمحادثات</h3>
    <div className={s.tableScroll} tabIndex={0} role="region" aria-label="الرسائل والمحادثات"><table className={s.table}>
      <thead><tr><th scope="col">الفترة</th><th scope="col">رسائل العملاء</th><th scope="col">ردود الوكيل</th><th scope="col">معدل الرسائل في اليوم</th><th scope="col">محادثات</th><th scope="col">محادثات في اليوم</th><th scope="col">تحويل للفريق</th><th scope="col">رسائل الفريق</th></tr></thead>
      <tbody>{rows.map(([label, row]) => <tr key={label}>
        <th scope="row">{label}</th><td>{number(row.incoming)}</td><td>{number(row.replies)}</td>
        <td>{label === "اليوم" ? <span className={s.soFar}>{number(row.incoming + row.replies)} حتى الآن</span> : <b>{perDay(row.incoming + row.replies, row.daysLive)}</b>}</td><td>{number(row.conversations)}</td><td>{label === "اليوم" ? "—" : perDay(row.conversations, row.daysLive)}</td>
        <td>{number(row.escalations)}</td><td>{number(row.teamMessages)}</td>
      </tr>)}</tbody>
    </table></div>
    <p className={s.dim}>المعدل يقسم على الأيام اللي اشتغل فيها الوكيل فعلاً داخل الفترة{report.firstMessageAt ? `، وأول رسالة مسجلة كانت ${when(report.firstMessageAt)}` : ""}</p>
  </section>;
}

function Accounts({ report }: { report: AgentReport }) {
  const d = report.drafts;
  return <section className={s.block} aria-labelledby="agent-accounts">
    <h3 id="agent-accounts"><UserPlus aria-hidden="true" />الحسابات اللي جهزها الوكيل</h3>
    <div className={s.figures}>
      <Figure icon={BadgeCheck} label="حسابات انشأها" value={number(d.created)} hint={`${number(d.createdThisWeek)} هذا الأسبوع`} />
      <Figure icon={CalendarClock} label="تنتظر موافقتك أو الإنشاء" value={number(d.waiting)} />
      <Figure icon={X} label="رفضتها" value={number(d.rejected)} />
      <Figure icon={Activity} label="تعذر إنشاؤها" value={number(d.failed)} />
      <Figure icon={CalendarClock} label="انتهت مهلتها" value={number(d.expired)} hint={`من ${number(d.total)} طلب`} />
    </div>
  </section>;
}

function FollowUps({ report, brands }: { report: AgentReport; brands: MonitoredBrand[] }) {
  const byId = new Map(brands.map(brand => [brand.id, brand]));
  const f = report.followUp;
  // The report's own moment is the clock for "still held"
  const reportTime = Date.parse(report.generatedAt);
  return <section className={s.block} aria-labelledby="agent-follow">
    <h3 id="agent-follow"><Send aria-hidden="true" />متابعة العلامات الخاملة</h3>
    <div className={s.figures}>
      <Figure icon={Users} label="علامات تواصل معها الوكيل" value={number(f.brands)} hint={`${number(f.messages)} رسالة متابعة`} />
      <Figure icon={MessageCircle} label="ردوا عليه" value={number(f.replied)} />
      <Figure icon={Sparkles} label="رجعت تشتغل بعد المتابعة" value={number(f.becameActive)} />
      <Figure icon={X} label="طلبوا ما نراسلهم" value={number(f.optedOut)} />
    </div>
    <p className={s.dim}>«رجعت تشتغل» معناها أن العلامة سجلت ختماً أو صرف مكافأة أو بطاقة ولاء جديدة أو طلباً بعد أول رسالة متابعة من الوكيل. وجودها بعد الرسالة ما يثبت أن الرسالة هي السبب</p>
    {report.followed.length ? <ul className={s.followed}>{report.followed.map(item => {
      const brand = byId.get(item.cafeId);
      return <li key={item.cafeId}>
        <div><strong>{brand?.name ?? "علامة محذوفة"}</strong><span className={s.dim}>أول متابعة {when(item.firstFollowUpAt ?? item.lastSentAt)} · {number(item.attempts)} {item.attempts === 1 ? "رسالة" : "رسائل"}</span></div>
        <div className={s.tags}>
          <span className={item.repliedAt ? s.good : s.quiet}>{item.repliedAt ? `رد ${when(item.repliedAt)}` : "ما رد"}</span>
          <span className={item.activeAt ? s.good : s.quiet}>{item.activeAt ? `نشاط بعد المتابعة ${when(item.activeAt, false)}` : "بدون نشاط بعد المتابعة"}</span>
          {item.optedOut ? <span className={s.bad}>طلب ما نراسله</span> : null}
          {item.holdUntil && Date.parse(item.holdUntil) > reportTime ? <span className={s.quiet}>مؤجلة لين {when(item.holdUntil, false)}</span> : null}
          <span className={s.now}>الآن: {brand?.label ?? "غير معروف"}</span>
        </div>
      </li>;
    })}</ul> : <p className={s.empty}>الوكيل ما أرسل أي متابعة للحين. أول ما يراسل علامة خاملة يظهر تقريرها هنا</p>}
  </section>;
}

function TeamLinkControls({ settings, notify }: { settings: TeamSettings; notify: (message: string) => void }) {
  const [link, setLink] = useState(settings.linkUrl);
  const [createdAt, setCreatedAt] = useState(settings.linkCreatedAt);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const field = useRef<HTMLInputElement>(null);

  function generate() {
    start(async () => {
      try {
        const result = await createTeamLinkAction(createdAt);
        notify(result.message);
        if (result.ok) {
          setLink(result.url);
          setCreatedAt(result.createdAt);
          setConfirming(false);
        }
      } catch { notify("تعذر الاتصال حاول مجددًا"); }
    });
  }
  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      notify("تم نسخ رابط الفريق");
    } catch {
      field.current?.focus();
      field.current?.select();
      notify("تم تحديد الرابط للنسخ اليدوي");
    }
  }
  return <div className={s.card}>
    <h4><Link2 aria-hidden="true" />رابط صفحة المتابعة</h4>
    {link ? <div className={s.linkBox}>
      <input ref={field} readOnly dir="ltr" value={link} aria-label="رابط الفريق الحالي" onFocus={event => event.target.select()} />
      <button type="button" className={s.ghost} onClick={() => void copy()}><Copy aria-hidden="true" />نسخ الرابط</button>
    </div> : createdAt ? <p className={s.dim}>الرابط السابق صالح وسيظهر هنا للنسخ بعد دخول عضو مسجّل من خلاله يمكنك أيضًا استبداله الآن</p>
    : <p className={s.dim}>أنشئ رابطًا وشاركه مع الأعضاء المسجلين أدناه</p>}
    {confirming ? <div>
      <p className={s.dim}>سيتوقف الرابط الحالي عند الاستبدال وسيحتاج الفريق إلى الرابط الجديد</p>
      <div className={s.row}>
        <button type="button" disabled={pending} onClick={generate}>تأكيد استبدال الرابط</button>
        <button type="button" disabled={pending} className={s.ghost} onClick={() => setConfirming(false)}>تراجع</button>
      </div>
    </div> : <div className={s.row}><button type="button" disabled={pending} className={createdAt ? s.ghost : undefined}
      onClick={() => createdAt ? setConfirming(true) : generate()}>{createdAt ? "استبدال الرابط" : "إنشاء رابط الفريق"}</button></div>}
  </div>;
}

function TeamRoster({ members, notify }: { members: TeamSettings["members"]; notify: (message: string) => void }) {
  const nextKey = useRef(members.length);
  const [rows, setRows] = useState(() => members.map((member, key) => ({ ...member, key })));
  const [pending, start] = useTransition();
  const values = rows.map(({ name, phone }) => ({ name: name.trim(), phone: phone.trim() }));
  const dirty = JSON.stringify(values) !== JSON.stringify(members);
  function edit(key: number, field: "name" | "phone", value: string) {
    setRows(current => current.map(row => row.key === key ? { ...row, [field]: value } : row));
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (pending || !dirty) return;
    start(async () => {
      try { notify((await saveTeamMembersAction(values, members)).message); }
      catch { notify("تعذر الاتصال حاول مجددًا"); }
    });
  }
  return <form className={s.card} onSubmit={save}>
    <h4><Users aria-hidden="true" />أعضاء الفريق</h4>
    <p className={s.dim}>يدخل كل عضو باسمه ورقم جواله المسجّلين هنا</p>
    <fieldset disabled={pending} className={s.roster}>
      <legend className="sr-only">قائمة أعضاء الفريق</legend>
      {rows.map(({ key, name, phone }) => <div className={s.memberEdit} key={key}>
        <label>اسم العضو<input value={name} required minLength={2} maxLength={60} autoComplete="off" onChange={event => edit(key, "name", event.target.value)} /></label>
        <label>رقم الجوال<input value={phone} type="tel" dir="ltr" maxLength={32} autoComplete="off"
          required={!members.some(old => old.name === name && !old.phone)}
          onChange={event => edit(key, "phone", event.target.value)} /></label>
        <button type="button" className={s.ghost} aria-label={`إزالة ${name || "العضو"} من القائمة`} onClick={() => setRows(current => current.filter(row => row.key !== key))}><X aria-hidden="true" /></button>
      </div>)}
      {rows.some(row => !row.phone && members.some(old => old.name === row.name && !old.phone)) ? <p className={s.dim}>أضف رقم الجوال للأسماء المحفوظة سابقًا لتمكين أصحابها من الدخول</p> : null}
      <div className={s.row}>
        <button type="button" className={s.ghost} disabled={rows.length >= 40} onClick={() => {
          const key = nextKey.current++;
          setRows(current => [...current, { key, name: "", phone: "" }]);
        }}><UserPlus aria-hidden="true" />إضافة عضو</button>
        <button type="submit" disabled={!dirty}>حفظ الأعضاء</button>
      </div>
    </fieldset>
  </form>;
}

function TeamVisibility({ brands, hiddenIds, notify }: { brands: MonitoredBrand[]; hiddenIds: string[]; notify: (message: string) => void }) {
  const [selected, setSelected] = useState(() => new Set(hiddenIds));
  const [query, setQuery] = useState("");
  const [onlyHidden, setOnlyHidden] = useState(false);
  const [limit, setLimit] = useState(20);
  const [pending, start] = useTransition();
  const term = query.trim().toLocaleLowerCase();
  const matches = brands.filter(brand => (!onlyHidden || selected.has(brand.id))
    && [brand.name, brand.slug].some(value => value?.toLocaleLowerCase().includes(term)));
  const dirty = selected.size !== hiddenIds.length || hiddenIds.some(id => !selected.has(id));
  function toggle(id: string) {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return <div className={s.card}>
    <h4><Store aria-hidden="true" />العلامات المخفية عن الفريق</h4>
    <p className={s.dim}>حدّد العلامة لإخفائها من صفحة الفريق أو أزل التحديد لإظهارها</p>
    <label className={s.field}>البحث عن علامة<input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(20); }} /></label>
    <label className={s.check}><input type="checkbox" checked={onlyHidden} onChange={event => { setOnlyHidden(event.target.checked); setLimit(20); }} />عرض المحددة فقط ({selected.size})</label>
    <div className={s.brandChoices}>
      {matches.slice(0, limit).map(brand => <label key={brand.id} className={s.check}><input type="checkbox"
        checked={selected.has(brand.id)} disabled={pending} onChange={() => toggle(brand.id)} />
        <span>{brand.name} <bdi className={s.dim}>{brand.slug}</bdi></span></label>)}
      {!matches.length ? <p className={s.dim}>لا توجد علامات مطابقة</p> : null}
      {matches.length > limit ? <button className={s.ghost} type="button" onClick={() => setLimit(limit + 20)}>عرض المزيد</button> : null}
    </div>
    <div className={s.row}><button type="button" disabled={pending || !dirty} onClick={() => start(async () => {
      try { notify((await saveTeamHiddenBrandsAction([...selected], hiddenIds)).message); }
      catch { notify("تعذر الاتصال حاول مجددًا"); }
    })}>حفظ ظهور العلامات</button></div>
  </div>;
}

function TeamPanel({ team, brands }: { team: Team; brands: MonitoredBrand[] }) {
  const [note, setNote] = useState("");
  return <section className={s.block} aria-labelledby="agent-team">
    <h3 id="agent-team"><PhoneCall aria-hidden="true" />فريق التواصل</h3>
    <div className={s.teamGrid}>
      <TeamLinkControls key={team.settings.linkCreatedAt} settings={team.settings} notify={setNote} />
      <TeamRoster key={JSON.stringify(team.settings.members)} members={team.settings.members} notify={setNote} />
      <TeamVisibility key={team.settings.hiddenCafeIds.join(",")} brands={brands} hiddenIds={team.settings.hiddenCafeIds} notify={setNote} />
    </div>
    {note ? <p className={s.note} role="status">{note}</p> : null}

    <h4 className={s.subhead}><CalendarClock aria-hidden="true" />المواعيد القادمة {team.appointments.length ? <b>{team.appointments.length}</b> : null}</h4>
    {team.appointments.length ? <ul className={s.contacts}>{team.appointments.map(item => <li key={item.id}>
      <div><strong>{item.brandName}</strong><span className={s.dim}>{item.memberName} · {contactResultLabel(item.result)}</span></div>
      <div className={s.tags}><span className={s.now}>{when(item.appointmentAt)}</span><span className={item.reminderSentAt ? s.good : s.quiet}>{item.reminderSentAt ? "وصلك التذكير" : "التذكير قبلها بساعتين"}</span></div>
      {item.note ? <p>{item.note}</p> : null}
    </li>)}</ul> : <p className={s.empty}>ما فيه مواعيد قادمة. أي موعد يحدده عضو من صفحة المتابعة يظهر هنا ويوصلك تذكيره على الواتساب قبله بساعتين</p>}

    <h4 className={s.subhead}><PhoneCall aria-hidden="true" />آخر تواصل الفريق</h4>
    {team.contacts.length ? <ul className={s.contacts}>{team.contacts.map(item => <li key={item.id}>
      <div><strong>{item.brandName}</strong><span className={s.dim}>{item.memberName} · {contactChannelLabel(item.channel)} · {when(item.createdAt)}</span></div>
      <div className={s.tags}><span className={s.now}>{contactResultLabel(item.result)}</span>{item.appointmentAt ? <span className={s.quiet}>موعد {when(item.appointmentAt)}</span> : null}</div>
      {item.note ? <p>{item.note}</p> : null}
    </li>)}</ul> : <p className={s.empty}>ما سجل الفريق أي تواصل للحين</p>}
  </section>;
}

export function AdminAgentReport({ report, team, brands }: { report: AgentReport | null; team: Team | null; brands: MonitoredBrand[] }) {
  return <div className={s.report}>
    {report ? <>
      <Credit report={report} />
      <Traffic report={report} />
      <Accounts report={report} />
      <FollowUps report={report} brands={brands} />
    </> : <p className={s.empty}>تعذر تحميل تقرير الوكيل</p>}
    {team ? <TeamPanel team={team} brands={brands} /> : <p className={s.empty}>تعذر تحميل إعدادات فريق التواصل حدّث الصفحة للمحاولة مجددًا</p>}
  </div>;
}

"use client";

import { useMemo, useState, useTransition } from "react";
import { Activity, AlarmClock, BadgeCheck, Bot, CircleSlash, Clock3, Flame, Hourglass, MailWarning, MessageCircle, Radar, Search, Send, Sparkles, Store, X } from "lucide-react";
import type { AgentDraftView, AgentSummary, MonitoredBrand } from "@/lib/data/admin-brand-monitor";
import type { BrandHealth } from "@/lib/admin/brand-health";
import { AVAILABLE_BUSINESS_CATEGORY_IDS, BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { approveAgentDraftAction, rejectAgentDraftAction, setAgentOutreachAction, setBrandOutreachAction } from "@/app/actions/admin-agent-drafts";
import s from "./admin-brand-monitoring-page.module.css";
import { AdminAgentReport } from "./admin-agent-report";
import type { AgentReport, TeamContact, TeamSettings } from "@/lib/data/agent-report";

type Filter = "all" | BrandHealth | "expiring";

const HEALTH: Record<BrandHealth, { label: string; tone: string }> = {
  active: { label: "نشطة اليوم", tone: s.toneActive },
  warm: { label: "نشاط خلال ٣ أيام", tone: s.toneWarm },
  new: { label: "جديدة", tone: s.toneNew },
  idle: { label: "خاملة +٧٢ ساعة", tone: s.toneIdle },
  undelivered: { label: "رسالة الدخول ما وصلت", tone: s.toneAlert },
  pending: { label: "بانتظار التفعيل", tone: s.tonePending },
  expired: { label: "الاشتراك منتهي", tone: s.toneMuted },
  stopped: { label: "موقوفة", tone: s.toneMuted },
};
const ORDER: BrandHealth[] = ["active", "warm", "new", "idle", "undelivered", "pending", "expired", "stopped"];
const categoryLabel = (id: string | null) => BUSINESS_CATEGORIES.find(category => category.id === id)?.label ?? "بدون تصنيف";

function relative(value: string | null) {
  if (!value) return "أبداً";
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60_000);
  if (minutes < 1) return "الحين";
  if (minutes < 60) return `قبل ${minutes} دقيقة`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `قبل ${hours} ساعة`;
  const days = Math.round(hours / 24);
  return days < 30 ? `قبل ${days} يوم` : `قبل ${Math.round(days / 30)} شهر`;
}

function Kpi({ icon: Icon, label, value, active, onClick, tone }: { icon: typeof Activity; label: string; value: number; active: boolean; onClick: () => void; tone: string }) {
  return (
    <button type="button" onClick={onClick} className={`${s.kpi} ${tone} ${active ? s.kpiActive : ""}`} aria-pressed={active}>
      <span className={s.kpiIcon}><Icon aria-hidden="true" /></span>
      <strong>{value}</strong>
      <span>{label}</span>
    </button>
  );
}

function DraftCard({ draft }: { draft: AgentDraftView }) {
  const [name, setName] = useState(draft.brandName);
  const [nameEn, setNameEn] = useState(draft.brandNameEn);
  const [category, setCategory] = useState(draft.category);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const open = draft.status === "pending";
  const statusLabel: Record<string, string> = { pending: "بانتظار موافقتك", approved: "معتمد، بينشأ خلال دقيقة", creating: "جاري الإنشاء", created: "انشأ الحساب ✅", rejected: "مرفوض", failed: "تعذر الإنشاء", expired: "انتهت مهلته" };
  return (
    <article className={`${s.draft} ${open ? s.draftOpen : ""}`}>
      <div className={s.draftLogo}>{draft.logoUrl ? <img src={draft.logoUrl} alt={`شعار ${draft.brandName}`} /> : <Store aria-hidden="true" />}</div>
      <div className={s.draftBody}>
        <div className={s.draftHead}>
          <span className={s.draftStatus}>{statusLabel[draft.status] ?? draft.status}</span>
          <bdi className={s.dim}>+{draft.phone}</bdi>
        </div>
        {open ? (
          <div className={s.draftFields}>
            <label><span>اسم البراند</span><input value={name} onChange={event => setName(event.target.value)} /></label>
            <label><span>بالإنجليزي</span><input dir="ltr" value={nameEn} onChange={event => setNameEn(event.target.value)} /></label>
            <label><span>التصنيف</span>
              <select value={category} onChange={event => setCategory(event.target.value)}>
                <option value="">اختر التصنيف</option>
                {AVAILABLE_BUSINESS_CATEGORY_IDS.map(id => <option key={id} value={id}>{categoryLabel(id)}</option>)}
              </select>
            </label>
          </div>
        ) : <h3>{draft.brandName}{draft.brandNameEn ? <bdi className={s.dim}> · {draft.brandNameEn}</bdi> : null}</h3>}
        <p className={s.dim}>
          {!draft.category && draft.categoryHint ? <>النشاط: {draft.categoryHint} · ما له تصنيف مناسب · </> : null}
          {draft.location ? <>اللوكيشن: <bdi>{draft.location.slice(0, 80)}</bdi></> : "بدون لوكيشن"}
          {draft.logoNeedsWork ? " · اللوقو يحتاج تجهيز يدوي" : ""}
        </p>
        <p className={draft.countryMismatch ? s.errorText : s.dim}>
          دولة الرقم {draft.phoneCountry} · دولة اللوكيشن {draft.locationCountry || "ما تحددت"}
          {draft.countryMismatch ? " · الرقم من دولة واللوكيشن من دولة ثانية، راجع قبل الموافقة" : ""}
        </p>
        {draft.error ? <p className={s.errorText}>{draft.error}</p> : null}
        {open ? (
          <div className={s.draftActions}>
            <button type="button" className={s.approve} disabled={pending || !category || name.trim().length < 2}
              onClick={() => start(async () => setMessage((await approveAgentDraftAction(draft.id, { brandName: name, brandNameEn: nameEn, category })).message))}>
              <BadgeCheck aria-hidden="true" />{pending ? "جاري الاعتماد" : "موافق وأنشئ الحساب"}
            </button>
            <button type="button" className={s.reject} disabled={pending} onClick={() => start(async () => setMessage((await rejectAgentDraftAction(draft.id)).message))}>
              <X aria-hidden="true" />رفض
            </button>
          </div>
        ) : null}
        {message ? <p className={s.note} role="status">{message}</p> : null}
      </div>
    </article>
  );
}

export function AdminBrandMonitoringPage({ brands, drafts, summary, generatedAt, report = null, team = null }: {
  brands: MonitoredBrand[]; drafts: AgentDraftView[]; summary: AgentSummary; generatedAt: string;
  report?: AgentReport | null; team?: { settings: TeamSettings; contacts: TeamContact[]; appointments: TeamContact[] } | null;
}) {
  const [tab, setTab] = useState<"brands" | "agent">("brands");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [showTests, setShowTests] = useState(false);
  const [outreach, setOutreach] = useState(summary.outreachEnabled);
  const [outreachNote, setOutreachNote] = useState("");
  const [pending, start] = useTransition();
  // The team’s choice per brand: null follows the switch for all, true is on for it alone, false keeps it out.
  const [follows, setFollows] = useState<Record<string, boolean | null>>(() => Object.fromEntries(brands.map(brand => [brand.id, brand.outreachFollow])));
  const [followNote, setFollowNote] = useState<{ id: string; message: string } | null>(null);
  const [savingFollow, setSavingFollow] = useState<string | null>(null);
  const followed = (id: string) => follows[id] === true || (outreach && follows[id] !== false);
  const toggleFollow = (id: string, next: boolean) => {
    const before = follows[id] ?? null;
    setFollows(current => ({ ...current, [id]: next ? (outreach ? null : true) : (outreach ? false : null) }));
    setSavingFollow(id);
    start(async () => {
      const result = await setBrandOutreachAction(id, next);
      setFollows(current => ({ ...current, [id]: result.ok ? result.follow : before }));
      setFollowNote({ id, message: result.message });
      setSavingFollow(null);
    });
  };

  const visible = useMemo(() => brands.filter(brand => showTests || !brand.test), [brands, showTests]);
  const counts = useMemo(() => {
    const result = Object.fromEntries(ORDER.map(key => [key, 0])) as Record<BrandHealth, number>;
    for (const brand of visible) result[brand.health]++;
    return { ...result, expiring: visible.filter(brand => brand.expiringDays !== null).length };
  }, [visible]);
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return visible.filter(brand => (filter === "all" || (filter === "expiring" ? brand.expiringDays !== null
      : filter === "expired" ? brand.health === "expired" || brand.health === "stopped" : brand.health === filter))
      && (!needle || brand.name.toLowerCase().includes(needle) || brand.slug.includes(needle) || (brand.ownerPhone ?? "").includes(needle)))
      .sort((a, b) => ORDER.indexOf(a.health) - ORDER.indexOf(b.health) || (Date.parse(b.lastActivity ?? "0") - Date.parse(a.lastActivity ?? "0")));
  }, [visible, filter, query]);
  const openDrafts = drafts.filter(draft => ["pending", "approved", "creating"].includes(draft.status));
  const recentDrafts = drafts.filter(draft => !["pending", "approved", "creating"].includes(draft.status)).slice(0, 6);
  const total = visible.length || 1;
  const canFollow = (brand: MonitoredBrand) => Boolean(brand.ownerPhone) && !brand.test && !brand.outreachOptedOut;
  const followedCount = visible.filter(brand => canFollow(brand) && followed(brand.id)).length;

  return (
    <div className={s.page} dir="rtl">
      <header className={s.hero}>
        <div>
          <span className={s.eyebrow}><Radar aria-hidden="true" />مركز القيادة</span>
          <h1>مراقبة العلامات</h1>
          <p>كل علامة في برندة: مين شغال اليوم، مين واقف وليش، مين ما وصلته رسالة الدخول، ومين اشتراكه قرب يخلص</p>
        </div>
        <div className={s.heroMeta}>
          <span><Clock3 aria-hidden="true" />آخر تحديث {new Date(generatedAt).toLocaleTimeString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", hour: "numeric", minute: "2-digit" })}</span>
          <label className={s.toggleSmall}><input type="checkbox" checked={showTests} onChange={event => setShowTests(event.target.checked)} />إظهار علامات التجربة</label>
        </div>
      </header>

      <div className={s.tabs} role="tablist" aria-label="أقسام المراقبة">
        <button type="button" role="tab" aria-selected={tab === "brands"} className={tab === "brands" ? s.tabActive : ""} onClick={() => setTab("brands")}><Store aria-hidden="true" />العلامات</button>
        <button type="button" role="tab" aria-selected={tab === "agent"} className={tab === "agent" ? s.tabActive : ""} onClick={() => setTab("agent")}><Bot aria-hidden="true" />تقرير الوكيل والمتابعة{team?.appointments.length ? <b>{team.appointments.length}</b> : null}</button>
      </div>

      {tab === "agent" ? <AdminAgentReport report={report} team={team} brands={brands} /> : <>
      <section className={s.pulse} aria-label="توزيع حالة العلامات">
        {ORDER.filter(key => counts[key] > 0).map(key => (
          <span key={key} className={`${s.pulseSegment} ${HEALTH[key].tone}`} style={{ flexGrow: counts[key] / total }} title={`${HEALTH[key].label}: ${counts[key]}`} />
        ))}
      </section>

      <section className={s.kpis}>
        <Kpi icon={Store} label="كل العلامات" value={visible.length} active={filter === "all"} onClick={() => setFilter("all")} tone={s.toneGold} />
        <Kpi icon={Flame} label="نشطة اليوم" value={counts.active} active={filter === "active"} onClick={() => setFilter("active")} tone={s.toneActive} />
        <Kpi icon={Activity} label="نشاط خلال ٣ أيام" value={counts.warm} active={filter === "warm"} onClick={() => setFilter("warm")} tone={s.toneWarm} />
        <Kpi icon={Hourglass} label="خاملة +٧٢ ساعة" value={counts.idle} active={filter === "idle"} onClick={() => setFilter("idle")} tone={s.toneIdle} />
        <Kpi icon={Sparkles} label="جديدة" value={counts.new} active={filter === "new"} onClick={() => setFilter("new")} tone={s.toneNew} />
        <Kpi icon={MailWarning} label="رسالة الدخول ما وصلت" value={counts.undelivered} active={filter === "undelivered"} onClick={() => setFilter("undelivered")} tone={s.toneAlert} />
        <Kpi icon={Clock3} label="بانتظار التفعيل" value={counts.pending} active={filter === "pending"} onClick={() => setFilter("pending")} tone={s.tonePending} />
        <Kpi icon={AlarmClock} label="ينتهي خلال ٧ أيام" value={counts.expiring} active={filter === "expiring"} onClick={() => setFilter("expiring")} tone={s.toneWarm} />
        <Kpi icon={CircleSlash} label="منتهية أو موقوفة" value={counts.expired + counts.stopped} active={filter === "expired"} onClick={() => setFilter("expired")} tone={s.toneMuted} />
      </section>

      <section className={s.agent}>
        <div className={s.agentHead}>
          <h2><Bot aria-hidden="true" />وكيل الواتساب</h2>
          <div className={s.agentStats}>
            <span><MessageCircle aria-hidden="true" />{summary.chatsToday} محادثة اليوم</span>
            <span><Send aria-hidden="true" />{summary.repliesToday} رد</span>
            <span><MailWarning aria-hidden="true" />{summary.escalationsToday} تحويل لك</span>
            <span><Hourglass aria-hidden="true" />{summary.outreachWeek} متابعة هالأسبوع</span>
          </div>
          <label className={s.switch}>
            <input type="checkbox" checked={outreach} disabled={pending} onChange={event => {
              const next = event.target.checked;
              setOutreach(next);
              start(async () => { const result = await setAgentOutreachAction(next); setOutreachNote(result.message); if (!result.ok) setOutreach(!next); });
            }} />
            <span className={s.switchTrack}><span /></span>
            متابعة تلقائية لكل العلامات
          </label>
        </div>
        {outreachNote ? <p className={s.note} role="status">{outreachNote}</p> : null}
        <p className={s.dim}>شغلها للكل من هنا، أو لعلامة بعينها من زر «متابعة تلقائية» في صفها · مفعّلة الآن على <b>{followedCount}</b> علامة</p>
        <p className={s.dim}>الوكيل يراسل العلامة فقط إذا خملت أكثر من ٧٢ ساعة: رسالة وحدة في النهار بتوقيت الرياض، وتذكير واحد بعد أسبوع إذا ما رد، ولا يرجع لمن قال لا</p>

        <h3 className={s.subhead}>طلبات الحسابات الجديدة {openDrafts.length ? <b>{openDrafts.length}</b> : null}</h3>
        {openDrafts.length ? <div className={s.drafts}>{openDrafts.map(draft => <DraftCard key={draft.id} draft={draft} />)}</div>
          : <p className={s.empty}>ما فيه طلبات تنتظرك. أول ما يرسل عميل اسم البراند واللوقو واللوكيشن يوصلك الطلب هنا وعلى الواتساب</p>}
        {recentDrafts.length ? <details className={s.recent}><summary>آخر الطلبات</summary><div className={s.drafts}>{recentDrafts.map(draft => <DraftCard key={draft.id} draft={draft} />)}</div></details> : null}
      </section>

      <section className={s.toolbar}>
        <label className={s.search}><Search aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو الرابط أو الجوال" /></label>
        <span className={s.dim}>{list.length} علامة</span>
      </section>

      <section className={s.list}>
        {list.map(brand => (
          <article key={brand.id} className={s.row}>
            <div className={s.identity}>
              <span className={`${s.dot} ${HEALTH[brand.health].tone}`} aria-hidden="true" />
              <div>
                <h3>{brand.name}{brand.test ? <span className={s.testTag}>تجربة</span> : null}</h3>
                <p className={s.dim}><bdi>{brand.slug}</bdi> · {categoryLabel(brand.category)}{brand.country ? ` · ${brand.country}` : ""}</p>
              </div>
            </div>
            <div className={s.state}>
              <span className={`${s.badge} ${HEALTH[brand.health].tone}`}>{brand.label}</span>
              {brand.expiringDays !== null ? <span className={`${s.badge} ${s.toneWarm}`}>ينتهي خلال {brand.expiringDays} يوم</span> : null}
              {brand.reasons.slice(0, 3).map(reason => <span key={reason} className={s.reason}>{reason}</span>)}
            </div>
            <dl className={s.metrics}>
              <div><dt>أختام اليوم</dt><dd>{brand.stamps24}</dd></div>
              <div><dt>بطاقات</dt><dd>{brand.cards}</dd></div>
              <div><dt>آخر نشاط</dt><dd>{relative(brand.lastUsage)}</dd></div>
              <div><dt>دخول المالك</dt><dd>{relative(brand.ownerLastLogin)}</dd></div>
            </dl>
            <div className={s.actions}>
              {canFollow(brand) ? (
                <label className={s.followSwitch} title="الوكيل يراسلها إذا خملت أكثر من ٧٢ ساعة">
                  <input type="checkbox" checked={followed(brand.id)} disabled={savingFollow === brand.id} onChange={event => toggleFollow(brand.id, event.target.checked)} />
                  <span className={s.switchTrack}><span /></span>
                  متابعة تلقائية
                </label>
              ) : null}
              {followNote?.id === brand.id ? <span className={s.note} role="status">{followNote.message}</span> : null}
              {brand.outreachOptedOut ? <span className={s.dim}>طلب ما نراسله</span>
                : brand.outreachHold && Date.parse(brand.outreachHold) > Date.now() ? <span className={s.dim}>المتابعة مؤجلة لين {new Date(brand.outreachHold).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "long" })}</span>
                : brand.outreachAttempts ? <span className={s.dim}>تابعه الوكيل {relative(brand.outreachLast)}</span> : null}
              {brand.ownerPhone ? <a className={s.wa} href={`https://wa.me/${brand.ownerPhone}`} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden="true" />واتساب</a> : null}
            </div>
          </article>
        ))}
        {!list.length ? <p className={s.empty}>ما فيه علامات بهالفلتر</p> : null}
      </section>
      </>}
    </div>
  );
}

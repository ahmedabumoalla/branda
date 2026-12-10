'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Check, Plus, RefreshCw, Trash2, Warehouse, XCircle} from 'lucide-react';
import {loadDisposalsAction, loadDisposalsPageAction, loadMovementOptions, loadPackDirectory, savePackAction} from '@/app/actions/aldeem-packaging';
import type {Choice, EntryOption, PackDisposal, PackSite} from '@/lib/aldeem/packaging';
import {AldeemDialog} from '@/components/aldeem/people/dialog';
import {usePageCan} from '@/components/aldeem/people/page-capability';
import {usePreviewWarehouseRights} from '@/components/aldeem/people/preview-warehouse-rights';
import {AldeemSkeleton} from '@/components/aldeem/skeleton';
import type {createDirectoryReader} from './packaging-workspace';
import {useAldeemInventoryPreferences} from './use-inventory-preferences';
import {AldeemReportExport} from './report-export';
import {collectPages} from '@/lib/export/aldeem-report';
import s from './packaging.module.css';
import t from '@/components/erp/hr/employee-register.module.css';
import x from './transfers/transfers.module.css';

const SECTION = 'inventory-disposal-orders';
const STATUS: Record<PackDisposal['status'], {label: string; tone: string}> = {
  draft: {label: 'بانتظار الاعتماد', tone: 'gold'}, posted: {label: 'معتمد ومرحّل', tone: 'green'}, cancelled: {label: 'مرفوض', tone: 'red'},
};
const qty = (value: number) => value.toLocaleString('ar-SA', {maximumFractionDigits: 3});
const money = (value: number) => value.toLocaleString('ar-SA', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Riyadh'}).format(new Date());
const can = (site: PackSite | undefined, right: 'issue' | 'approve') => !!site && (site.rights.includes('owner') || site.rights.includes(right));

/** «أوامر الإتلاف»: a disposal is a draft issue with its reason in a warehouse, posted from stock only when another person approves it.
 *  The list reads only the fields shown, newest first, at most 200 orders of the chosen warehouse. The database enforces the
 *  warehouse right (issue to create, approve to decide) and the page tick (create, approve) */
export function AldeemDisposalOrders({directory}: {directory?: ReturnType<typeof createDirectoryReader>}) {
  const page = usePageCan(SECTION);
  const asEmployee = usePreviewWarehouseRights();
  const [rawSites, setSites] = useState<PackSite[] | null>(null);
  const [siteId, setSiteId] = useState('');
  const [loaded, setLoaded] = useState<{site: string; rows: PackDisposal[]} | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<PackDisposal | null>(null);
  const [reload, setReload] = useState(0);
  const retry = useRef<{body: string; id: string} | null>(null);

  useEffect(() => {
    let live = true;
    (directory ? directory.read() : loadPackDirectory()).then(result => {
      if (!live) return;
      if (result.ok) setSites(result.data); else { setSites([]); setError(result.message); }
    }, () => { if (live) { setSites([]); setError('تعذر الاتصال بدليل المستودعات'); } });
    return () => { live = false; };
  }, [directory]);
  const sites = rawSites && asEmployee ? asEmployee(rawSites) : rawSites;
  const site = sites?.find(row => row.id === siteId) ?? sites?.[0];

  const siteKey = site?.id;
  useEffect(() => {
    if (!siteKey) return;
    let live = true;
    loadDisposalsAction(siteKey).then(result => {
      if (!live) return;
      if (result.ok) setLoaded({site: siteKey, rows: result.data}); else { setLoaded({site: siteKey, rows: []}); setError(result.message); }
    }, () => { if (live) { setLoaded({site: siteKey, rows: []}); setError('تعذر تحميل أوامر الإتلاف'); } });
    return () => { live = false; };
  }, [siteKey, reload]);
  // A list read for another warehouse is never shown under this one; after a save the list refreshes in place
  const rows = loaded && loaded.site === siteKey ? loaded.rows : null;

  const save = useCallback(async (action: 'disposal' | 'approve_disposal' | 'reject_disposal', payload: Record<string, unknown>) => {
    setBusy(true); setError(''); setNotice('');
    const body = JSON.stringify([action, payload]);
    if (retry.current?.body !== body) retry.current = {body, id: crypto.randomUUID()};
    try {
      const result = await savePackAction(retry.current.id, action, payload);
      if (!result.ok) { setError(result.message); return false; }
      retry.current = null;
      setNotice(action === 'disposal' ? 'سُجل أمر الإتلاف وينتظر اعتماد موظف آخر' : action === 'approve_disposal' ? 'اعتُمد الإتلاف وخرجت الكمية من المستودع' : 'رُفض أمر الإتلاف ولم يتغير الرصيد');
      setReload(value => value + 1);
      return true;
    } catch { setError('تعذر الاتصال حاول مجددًا'); return false; }
    finally { setBusy(false); }
  }, []);

  const canCreate = page.can('create') && can(site, 'issue');
  const canDecide = page.can('approve') && can(site, 'approve');
  const ownerSite = !!site?.rights.includes('owner');

  return <section dir="rtl" className={s.page} aria-label="أوامر الإتلاف">
    <div className={s.hero}>
      <div className={s.titleGroup}><span className={s.heroIcon}><Trash2/></span><div><h2>أوامر الإتلاف</h2><p>سجّل الكمية التالفة وسببها ويعتمدها موظف آخر قبل خروجها من المستودع</p></div></div>
      <div className={s.heroActions}>
        {sites && sites.length > 1 && <label className={s.heroSelect}>المستودع<select disabled={busy} value={site?.id ?? ''} onChange={event => { setSiteId(event.target.value); setNotice(''); setError(''); }}>
          {sites.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
        {canCreate && <button type="button" disabled={busy || !site} onClick={() => { setCreating(true); setNotice(''); setError(''); }}><Plus/>إضافة أمر إتلاف</button>}
        <button type="button" disabled={busy || !site} onClick={() => setReload(value => value + 1)}><RefreshCw/>تحديث</button>
      </div>
    </div>
    {error && <p role="alert" className={s.error}>{error}</p>}
    {notice && <p role="status" className={s.notice}>{notice}</p>}
    {!sites ? <AldeemSkeleton label="جار قراءة المستودعات" rows={3}/>
      : !site ? <div className={s.empty}><span><Warehouse/></span><h3>لا توجد مستودعات مسندة لك</h3><p>تظهر هنا مستودعات الإتلاف التي أُعطيت لك صلاحية عليها</p></div>
      : !rows ? <AldeemSkeleton label="جار تحميل أوامر الإتلاف" rows={4}/>
      : rows.length ? <section className={t.records}>
        <header className={t.caption}><h2>أوامر الإتلاف في {site.name}</h2><span aria-label="عدد الأوامر">{rows.length.toLocaleString('ar-SA')}</span>
          <AldeemReportExport end build={async () => {
            // Every order of the warehouse, 200 at a time through the paged reader; until it exists in the database the newest 200 stay
            let older = true;
            const all = await collectPages<PackDisposal>(async from => {
              if (!from) return {rows, more: rows.length >= 200};
              const result = await loadDisposalsPageAction(site.id, from);
              if (!result.ok) { older = false; return {rows: [], more: false}; }
              return {rows: result.data, more: result.data.length >= 200};
            });
            return {title: `أوامر الإتلاف ${site.name}`, filters: [`المستودع: ${site.name}`],
            notes: [!older ? 'يعرض الملف أحدث 200 أمر فقط' : all.capped ? `يعرض الملف أحدث ${all.rows.length} أمر` : null],
            columns: ['الرقم', {label: 'التاريخ', kind: 'date'}, 'الصنف', {label: 'الكمية', kind: 'quantity'}, 'الوحدة', {label: 'القيمة', kind: 'money', total: true}, 'السبب', 'سبب الرفض', 'سجله', 'اعتمده أو رفضه', 'الحالة'],
            rows: all.rows.map(row => [`#${row.number}`, row.date, row.item, Number(row.quantity), row.unit, Number(row.value), row.reason, row.rejectReason, row.createdBy, row.decidedBy, STATUS[row.status].label])};}}/></header>
        <div className={t.tableWrap}><table className={`${t.registerTable} ${x.disposalTable}`}>
          <thead><tr><th>الرقم</th><th>التاريخ</th><th>الصنف</th><th>الكمية</th><th>القيمة</th><th>السبب</th><th>سجله</th><th>الحالة</th><th>إجراء</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}>
            <td>#{row.number}</td>
            <td>{row.date}</td>
            <td>{row.item}</td>
            <td>{qty(row.quantity)} {row.unit}</td>
            <td>{money(row.value)} ر.س</td>
            <td>{row.reason}{row.rejectReason && <><br/><small>سبب الرفض: {row.rejectReason}</small></>}</td>
            <td>{row.createdBy}{row.decidedBy && <><br/><small>{row.status === 'posted' ? 'اعتمده' : 'رفضه'} {row.decidedBy}</small></>}</td>
            <td><span className={x.state} data-tone={STATUS[row.status].tone}>{STATUS[row.status].label}</span></td>
            <td>{row.status === 'draft' && canDecide ? <span className={s.countActions}>
              {(!row.mine || ownerSite) && <button type="button" className={s.main} disabled={busy} onClick={() => void save('approve_disposal', {warehouse: site.id, document: row.id})}><Check/>اعتماد</button>}
              <button type="button" className={s.danger} disabled={busy} onClick={() => setRejecting(row)}><XCircle/>رفض</button>
            </span> : row.status === 'draft' && row.mine ? <small>بانتظار موظف آخر</small> : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        {rows.length >= 200 && <p className={s.muted}>تُعرض أحدث 200 أمر في هذا المستودع</p>}
      </section>
      : <div className={s.empty}><span><Trash2/></span><h3>لا توجد أوامر إتلاف في {site.name}</h3><p>{canCreate ? 'أضف أول أمر من زر إضافة أمر إتلاف' : 'تظهر هنا أوامر الإتلاف المسجلة في هذا المستودع'}</p></div>}
    {creating && site && <DisposalForm site={site} busy={busy} onClose={() => setCreating(false)} save={async payload => { if (await save('disposal', payload)) setCreating(false); }}/>}
    {rejecting && site && <RejectDialog row={rejecting} busy={busy} onClose={() => setRejecting(null)}
      reject={async reason => { if (await save('reject_disposal', {warehouse: site.id, document: rejecting.id, reason})) setRejecting(null); }}/>}
  </section>;
}

function DisposalForm({site, busy, onClose, save}: {site: PackSite; busy: boolean; onClose: () => void; save: (payload: Record<string, unknown>) => Promise<void>}) {
  const [items, setItems] = useState<Choice[] | null>(null);
  const [accounts, setAccounts] = useState<Choice[] | null>(null);
  const [item, setItem] = useState('');
  const [detail, setDetail] = useState<EntryOption | null>(null);
  const [quantity, setQuantity] = useState('');
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const [account, setAccount] = useState('');
  const [message, setMessage] = useState('');
  // «حساب تسوية المخزون الافتراضي» of the inventory settings stands in when no expense account is chosen
  const preferences = useAldeemInventoryPreferences();
  const defaultAccount = preferences?.defaultAdjustmentAccount?.kind === 'expense' ? preferences.defaultAdjustmentAccount : undefined;
  useEffect(() => {
    let live = true;
    Promise.all([loadMovementOptions(site.id, 'issue', 'items'), loadMovementOptions(site.id, 'issue', 'accounts')]).then(([listed, ledger]) => {
      if (!live) return;
      if (listed.ok) setItems(listed.data); else { setItems([]); setMessage(listed.message); }
      if (ledger.ok) setAccounts(ledger.data); else { setAccounts([]); setMessage(ledger.message); }
    }, () => { if (live) setMessage('تعذر تحميل الأصناف والحسابات'); });
    return () => { live = false; };
  }, [site.id]);
  useEffect(() => {
    if (!item) return;
    let live = true;
    loadMovementOptions(site.id, 'issue', 'item', item).then(result => {
      if (live) { if (result.ok) setDetail(result.data[0] ?? null); else setMessage(result.message); }
    }, () => { if (live) setMessage('تعذر قراءة رصيد الصنف'); });
    return () => { live = false; };
  }, [site.id, item]);
  const shown = detail?.id === item ? detail : null;
  const amount = Number(quantity);
  const available = shown?.quantity ?? 0;
  const unit = shown?.unit ?? '';
  const valid = !!item && !!shown && amount > 0 && amount <= available && Math.round(amount * 1000) === amount * 1000 && reason.trim().length >= 5 && (!!account || !!defaultAccount) && !!date;
  return <AldeemDialog open title="أمر إتلاف جديد" subtitle={site.name} icon={<Trash2 size={20}/>} size="lg" onClose={() => { if (!busy) onClose(); }}
    footer={<div className={x.footer}>
      <button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={busy || !valid} onClick={() => void save({warehouse: site.id, item, quantity: amount, date, reason: reason.trim(), account})}><Check size={17} aria-hidden="true"/>{busy ? 'جار الحفظ' : 'إرسال للاعتماد'}</button>
    </div>}>
    <div className={s.form}>
      <label className={s.field}><span>الصنف</span><select required value={item} onChange={event => { setItem(event.target.value); setDetail(null); setQuantity(''); }}>
        <option value="">{items ? 'اختر الصنف' : 'جار تحميل الأصناف'}</option>{(items ?? []).map(row => <option key={row.id} value={row.id}>{row.code ? row.code + ' · ' : ''}{row.name}</option>)}</select>
        {items && !items.length && <small>لا توجد أصناف مرتبطة بهذا المستودع</small>}</label>
      <label className={s.field}><span>{'الكمية' + (unit ? ' ب' + unit : '')}</span><input type="number" inputMode="decimal" min={0.001} step={0.001} max={available || undefined} required value={quantity} onChange={event => setQuantity(event.target.value)}/>
        {shown && <small>الرصيد الحالي {qty(available)} {unit}</small>}</label>
      <label className={s.field}><span>تاريخ الإتلاف</span><input type="date" required max={today()} value={date} onChange={event => setDate(event.target.value)}/></label>
      <label className={s.field}><span>حساب مصروف الإتلاف</span><select required={!defaultAccount} value={account} onChange={event => setAccount(event.target.value)}>
        <option value="">{defaultAccount ? `الحساب الافتراضي · ${defaultAccount.code ? defaultAccount.code + ' · ' : ''}${defaultAccount.name}` : accounts ? 'اختر من شجرة الحسابات' : 'جار تحميل الحسابات'}</option>{(accounts ?? []).filter(row => row.id !== defaultAccount?.id).map(row => <option key={row.id} value={row.id}>{row.code ? row.code + ' · ' : ''}{row.name}</option>)}</select></label>
      <label className={x.reason}>سبب الإتلاف<textarea required minLength={5} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} placeholder="مثل انتهاء الصلاحية أو تلف أثناء النقل"/></label>
      {amount > available && shown && <p className={s.error} role="status">الكمية أكبر من الرصيد الحالي</p>}
      {reason.trim().length > 0 && reason.trim().length < 5 && <p className={s.muted}>اكتب السبب بخمسة أحرف على الأقل</p>}
      {message && <p className={s.error} role="alert">{message}</p>}
    </div>
  </AldeemDialog>;
}

function RejectDialog({row, busy, onClose, reject}: {row: PackDisposal; busy: boolean; onClose: () => void; reject: (reason: string) => Promise<void>}) {
  const [reason, setReason] = useState('');
  return <AldeemDialog open title={`رفض أمر الإتلاف #${row.number}`} subtitle={`${row.item} · ${qty(row.quantity)} ${row.unit}`} icon={<XCircle size={20}/>} onClose={() => { if (!busy) onClose(); }}
    footer={<div className={x.footer}>
      <button type="button" disabled={busy} onClick={onClose}>رجوع</button>
      <button type="button" data-tone="danger" disabled={busy || reason.trim().length < 3} onClick={() => void reject(reason.trim())}>{busy ? 'جار الحفظ' : 'تأكيد الرفض'}</button>
    </div>}>
    <label className={x.reason}>سبب الرفض<textarea maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="مثل الكمية صالحة للبيع"/></label>
  </AldeemDialog>;
}

'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookOpenText, ChevronDown, ChevronLeft, FileText, Folder, FolderOpen, RefreshCw, Search } from 'lucide-react';
import { readAldeemAccountLedgerAction, readAldeemChartTreeAction } from '@/app/actions/aldeem-chart';
import { AldeemDialog } from '@/components/aldeem/people/dialog';
import { normalizeAccountQuery } from '@/lib/aldeem/account-tree';
import { ACCOUNT_KIND_LABELS, DOCUMENT_KIND_LABELS, type AccountLedger, type LiveAccount } from '@/lib/aldeem/chart-live';
import s from './account-tree.module.css';
import { AldeemSkeleton } from '@/components/aldeem/skeleton';

const money = (value: number) => value.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (value: string) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
const signed = (value: number) => value === 0 ? '0.00' : `${money(Math.abs(value))} ${value > 0 ? 'مدين' : 'دائن'}`;

// The tree is read once per visit to the dashboard and kept: returning to the page shows it at once, «تحديث» reads it again
let treeRequest: Promise<LiveAccount[]> | null = null;
function loadTree(force = false) {
  if (force || !treeRequest) {
    treeRequest = readAldeemChartTreeAction().then(result => {
      if (!result.ok) throw new Error(result.message);
      return result.data;
    });
    treeRequest.catch(() => { treeRequest = null; });
  }
  return treeRequest;
}

/** «شجرة الحسابات» from the real accounts: lean rows (code, name, kind, balance), one account's ledger loads when it opens */
export function LiveAccountTree() {
  const [accounts, setAccounts] = useState<LiveAccount[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [ledgerOf, setLedgerOf] = useState<LiveAccount | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    loadTree(version > 0).then(data => { if (live) { setAccounts(data); setError(''); } }, reason => {
      if (live) setError(reason instanceof Error && /[؀-ۿ]/.test(reason.message) ? reason.message : 'تعذر تحميل شجرة الحسابات');
    });
    return () => { live = false; };
  }, [version]);

  const { children, byId, roots } = useMemo(() => {
    const byId = new Map((accounts ?? []).map(row => [row.id, row]));
    const children = new Map<string, LiveAccount[]>();
    const roots: LiveAccount[] = [];
    for (const row of accounts ?? []) {
      if (row.parent && byId.has(row.parent)) children.set(row.parent, [...(children.get(row.parent) ?? []), row]);
      else roots.push(row);
    }
    return { children, byId, roots };
  }, [accounts]);
  // A heading's balance is the sum of everything under it
  const totals = useMemo(() => {
    const memo = new Map<string, number>();
    const total = (row: LiveAccount): number => {
      if (memo.has(row.id)) return memo.get(row.id)!;
      const value = row.balance + (children.get(row.id) ?? []).reduce((sum, child) => sum + total(child), 0);
      memo.set(row.id, value);
      return value;
    };
    (accounts ?? []).forEach(total);
    return memo;
  }, [accounts, children]);
  const path = (row: LiveAccount) => {
    const names: string[] = [];
    let parent = row.parent ? byId.get(row.parent) : undefined;
    while (parent) { names.unshift(parent.name); parent = parent.parent ? byId.get(parent.parent) : undefined; }
    return names.join(' / ');
  };
  const term = normalizeAccountQuery(query);
  const results = term ? (accounts ?? []).filter(row => row.code.includes(term) || normalizeAccountQuery(row.name).includes(term)).slice(0, 80) : [];

  function toggle(row: LiveAccount) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
      return next;
    });
  }

  function renderRow(row: LiveAccount, result = false): ReactNode {
    const kids = children.get(row.id) ?? [];
    const open = !result && expanded.has(row.id);
    const Icon = row.group ? open ? FolderOpen : Folder : FileText;
    const content = <>
      <Icon size={18} aria-hidden="true" />
      <span className={s.label}>{row.name}{result && <small>{path(row)}</small>}</span>
      {!row.group && <span className={s.kindChip}>{ACCOUNT_KIND_LABELS[row.kind] ?? row.kind}</span>}
      {(totals.get(row.id) ?? 0) !== 0 && <span className={s.balance}>{signed(totals.get(row.id) ?? 0)}</span>}
      <bdi dir="ltr" className={s.code}>{row.code}</bdi>
      {row.group && kids.length > 0 && !result && (open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />)}
    </>;
    return <li key={row.id}>
      {row.group && !result ? <button className={s.row} type="button" aria-expanded={open} onClick={() => toggle(row)}>{content}</button>
        : <button className={s.row} type="button" onClick={() => row.group ? (setQuery(''), setExpanded(new Set([...(expanded), row.id, ...ancestors(row)]))) : setLedgerOf(row)}
          aria-label={row.group ? `فتح ${row.name}` : `حركات ${row.name}`}>{content}</button>}
      {open && kids.length > 0 && <ul className={s.branch}>{kids.map(child => renderRow(child))}</ul>}
    </li>;
  }
  function ancestors(row: LiveAccount) {
    const ids: string[] = [];
    let parent = row.parent ? byId.get(row.parent) : undefined;
    while (parent) { ids.push(parent.id); parent = parent.parent ? byId.get(parent.parent) : undefined; }
    return ids;
  }

  return <section dir="rtl" aria-label="تصفح شجرة الحسابات" className={s.tree}>
    <div className={s.toolbar}>
      <label className={s.search}><Search size={18} aria-hidden="true" />
        <input type="search" aria-label="ابحث برقم الحساب أو اسمه" placeholder="ابحث برقم الحساب أو اسمه" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <button type="button" className={s.refresh} onClick={() => setVersion(value => value + 1)}><RefreshCw size={16} aria-hidden="true" />تحديث</button>
    </div>
    {accounts && <p className={s.summary}>{accounts.length.toLocaleString('ar-SA')} حسابًا منها {accounts.filter(row => !row.group).length.toLocaleString('ar-SA')} حسابًا فرعيًا تقبل القيود · اضغط على أي حساب فرعي لعرض حركاته وقيوده</p>}
    {error && <p className={s.status} role="alert">{error} <button type="button" onClick={() => setVersion(value => value + 1)}>إعادة المحاولة</button></p>}
    {!accounts && !error && <AldeemSkeleton label="جار عرض الحسابات" rows={8} />}
    {accounts && (term ? results.length ? <ul className={s.list}>{results.map(row => renderRow(row, true))}</ul> : <p className={s.status} role="status">لا توجد حسابات تطابق البحث</p>
      : <ul className={s.list}>{roots.map(row => renderRow(row))}</ul>)}
    {ledgerOf && <AccountLedgerDialog account={ledgerOf} onClose={() => setLedgerOf(null)} />}
  </section>;
}

function AccountLedgerDialog({ account, onClose }: { account: LiveAccount; onClose: () => void }) {
  const [ledger, setLedger] = useState<AccountLedger | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    readAldeemAccountLedgerAction(account.id).then(result => {
      if (!live) return;
      if (result.ok) setLedger(result.data); else setError(result.message);
    }, () => { if (live) setError('تعذر الاتصال'); });
    return () => { live = false; };
  }, [account.id]);
  const debit = ledger?.lines.reduce((sum, line) => sum + Number(line.debit), 0) ?? 0;
  const credit = ledger?.lines.reduce((sum, line) => sum + Number(line.credit), 0) ?? 0;
  return <AldeemDialog open title={`${account.code} · ${account.name}`} subtitle={ACCOUNT_KIND_LABELS[account.kind] ?? account.kind} icon={<BookOpenText size={20} />} size="xl" onClose={onClose}>
    {error ? <p className={s.status} role="alert">{error}</p>
      : !ledger ? <AldeemSkeleton label="جار تحميل حركات الحساب" rows={5} />
      : !ledger.lines.length ? <p className={s.status} role="status">لا توجد قيود على هذا الحساب بعد</p>
      : <div className={s.ledger}>
        <dl className={s.ledgerStats}>
          <div><dt>الرصيد</dt><dd>{signed(account.balance)}</dd></div>
          <div><dt>مدين المعروض</dt><dd>{money(debit)}</dd></div>
          <div><dt>دائن المعروض</dt><dd>{money(credit)}</dd></div>
          <div><dt>عدد القيود</dt><dd>{ledger.total.toLocaleString('ar-SA')}{ledger.total > ledger.lines.length ? ` · آخر ${ledger.lines.length.toLocaleString('ar-SA')}` : ''}</dd></div>
        </dl>
        <div className={s.ledgerWrap}><table className={s.ledgerTable}>
          <thead><tr><th>التاريخ</th><th>المستند</th><th>البيان</th><th>الطرف</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
          <tbody>{ledger.lines.map(line => <tr key={line.id}>
            <td>{when(line.at)}</td>
            <td>{line.kind ? DOCUMENT_KIND_LABELS[line.kind] ?? line.kind : 'قيد'}{line.number ? <bdi dir="ltr" className={s.code}> #{line.number}</bdi> : null}</td>
            <td>{line.note || '—'}</td>
            <td>{line.party ?? '—'}</td>
            <td className={s.amount}>{Number(line.debit) ? money(Number(line.debit)) : ''}</td>
            <td className={s.amount}>{Number(line.credit) ? money(Number(line.credit)) : ''}</td>
            <td className={s.amount}>{signed(Number(line.balance))}</td>
          </tr>)}</tbody>
        </table></div>
      </div>}
  </AldeemDialog>;
}

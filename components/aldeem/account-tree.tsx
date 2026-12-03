'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, FileText, Folder, FolderOpen, Search } from 'lucide-react';
import { readAldeemChartNames } from '@/app/actions/aldeem-chart';
import { chartOutline, indexChart, normalizeAccountQuery, type ChartGroups, type ChartRow } from '@/lib/aldeem/account-tree';
import { LiveAccountTree } from './live-account-tree';
import s from './account-tree.module.css';

/** The real chart for the account; the static transcription stays only for the demo */
export function AldeemAccountTree({ demo = false }: { demo?: boolean }) {
  return demo ? <StaticAccountTree demo /> : <LiveAccountTree />;
}

function StaticAccountTree({ demo = false }: { demo?: boolean }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [details, setDetails] = useState<ChartGroups | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const hasNames = Object.keys(names).length > 0;
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const latestIntent = useRef(0);
  const detailsRequest = useRef<Promise<ChartGroups> | null>(null);
  const namesRequest = useRef<Promise<void> | null>(null);
  const groups = useMemo(() => ({ ...chartOutline, ...details }), [details]);
  const rows = useMemo(() => indexChart(groups, names, demo), [groups, names, demo]);
  const search = normalizeAccountQuery(query);
  const results = search ? [...rows.values()].filter(row =>
    row.code.includes(search) || (row.name && normalizeAccountQuery(row.name).includes(search))) : [];
  const retry = useRef<() => void>(() => {});

  function getDetails() {
    if (!detailsRequest.current) {
      detailsRequest.current = import('@/lib/aldeem/chart-details.json').then(module => {
        const data: ChartGroups = module.default;
        setDetails(data);
        return data;
      }).catch(reason => { detailsRequest.current = null; throw reason; });
    }
    return detailsRequest.current;
  }

  function getNames() {
    if (!namesRequest.current) {
      namesRequest.current = readAldeemChartNames().then(result => {
        if (!result.ok) throw new Error(result.message);
        setNames(result.data);
      }).catch(reason => { namesRequest.current = null; throw reason; });
    }
    return namesRequest.current;
  }

  async function reveal(code?: string, term = '') {
    const intent = ++latestIntent.current;
    setError('');
    const needsNames = (catalog: ChartGroups) => !demo && (code
      ? Object.values(catalog[code] ?? {}).includes(null)
      : !/^\d+$/.test(term) || Object.values(catalog).some(group =>
        Object.entries(group).some(([key, label]) => label === null && key.includes(term))));
    if (details && (hasNames || !needsNames(details))) return;
    setPending(n => n + 1);
    try {
      const catalog = details ?? await getDetails();
      if (needsNames(catalog)) await getNames();
    } catch (reason) {
      if (intent === latestIntent.current) {
        retry.current = () => { void reveal(code, term); };
        setError(reason instanceof Error && /[\u0600-\u06ff]/.test(reason.message) ? reason.message : 'تعذر عرض الحسابات');
      }
    } finally {
      setPending(n => n - 1);
    }
  }

  function toggle(row: ChartRow) {
    const opening = !expanded.has(row.code) || !!search;
    setError('');
    setExpanded(previous => {
      const next = new Set(previous);
      if (opening) {
        row.ancestors.forEach(key => next.add(key));
        next.add(row.code);
      } else next.delete(row.code);
      return next;
    });
    if (search) setQuery('');
    if (opening && !chartOutline[row.code]) void reveal(row.code);
  }

  function renderRow(row: ChartRow, result = false): ReactNode {
    const open = !result && expanded.has(row.code);
    const privateBranch = open && Object.values(groups[row.code] ?? {}).includes(null);
    const missingNames = privateBranch && !demo && !hasNames;
    const Icon = row.children ? open ? FolderOpen : Folder : FileText;
    const content = <>
      <Icon size={18} aria-hidden="true" />
      <span className={s.label}>{row.name || 'حساب فرعي'}{result && row.path && <small>{row.path}</small>}</span>
      <bdi dir="ltr" className={s.code}>{row.code}</bdi>
      {row.children && (open ? <ChevronDown size={16} /> : <ChevronLeft size={16} />)}
    </>;
    return <li key={row.code}>
      {row.children ? <button className={s.row} type="button" aria-expanded={open} onClick={() => toggle(row)}>{content}</button>
        : <div className={s.row}>{content}</div>}
      {privateBranch && demo && <p className={s.status}>تظهر الأسماء المسجلة عند إيقاف العرض التجريبي</p>}
      {missingNames && !pending && !error && <button type="button" onClick={() => void reveal(row.code)}>عرض الأسماء</button>}
      {open && !missingNames && groups[row.code] && <ul className={s.branch}>
        {Object.keys(groups[row.code]).map(key => renderRow(rows.get(key)!))}
      </ul>}
    </li>;
  }

  return <section dir="rtl" aria-label="تصفح شجرة الحسابات" className={s.tree}>
    <label className={s.search}><Search size={18} aria-hidden="true" />
      <input type="search" aria-label="ابحث برقم الحساب أو اسمه" placeholder="ابحث برقم الحساب أو اسمه" value={query} onChange={event => {
        const value = event.target.value;
        setQuery(value);
        const term = normalizeAccountQuery(value);
        if (term) void reveal(undefined, term);
        else { latestIntent.current++; setError(''); }
      }} />
    </label>
    {pending > 0 && <span className={s.status} role="status">جار عرض تفاصيل الحسابات</span>}
    {error && <p className={s.status} role="alert">{error} <button type="button" onClick={() => retry.current()}>إعادة المحاولة</button></p>}
    {search ? <>{results.length > 0 ? <ul className={s.list}>{results.map(row => renderRow(row, true))}</ul>
      : !pending && !error && <p className={s.status} role="status">لا توجد حسابات تطابق البحث</p>}</>
      : <ul className={s.list}>{Object.keys(chartOutline['']).map(key => renderRow(rows.get(key)!))}</ul>}
  </section>;
}

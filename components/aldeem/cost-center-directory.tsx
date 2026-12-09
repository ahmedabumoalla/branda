'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { normalizeAccountQuery } from '@/lib/aldeem/account-tree';
import styles from './account-tree.module.css';
import workspace from './operational-workspace.module.css';
import { AldeemReportExport } from './report-export';

export function CostCenterDirectory({ centers }: { centers: Readonly<Record<string, string | null>> }) {
  const [query, setQuery] = useState('');
  const term = normalizeAccountQuery(query);
  const visible = Object.entries(centers).filter(([code, name]) =>
    code.includes(term) || normalizeAccountQuery(name ?? '').includes(term));
  return <section className={styles.tree} aria-label="دليل مراكز التكلفة">
    <label className={styles.search}><Search size={18} aria-hidden="true" />
      <input type="search" aria-label="ابحث برمز المركز أو اسمه" placeholder="ابحث برمز المركز أو اسمه"
        value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <AldeemReportExport disabled={!visible.length} build={() => ({ title: 'دليل مراكز التكلفة', filters: [query.trim() ? `البحث: ${query.trim()}` : null],
      columns: ['رمز المركز', 'اسم المركز'], rows: visible.map(([code, name]) => [code, name ?? 'بدون اسم']) })} />
    {visible.length ? <div className={workspace.table}><table aria-label="مراكز التكلفة">
      <thead><tr><th scope="col">رمز المركز</th><th scope="col">اسم المركز</th></tr></thead>
      <tbody>{visible.map(([code, name]) => <tr key={code}>
        <td><bdi className={styles.code} dir="ltr">{code}</bdi></td><td>{name ?? 'بدون اسم'}</td>
      </tr>)}</tbody>
    </table></div> : <p className={styles.status} role="status">لا توجد مراكز تكلفة تطابق البحث</p>}
  </section>;
}

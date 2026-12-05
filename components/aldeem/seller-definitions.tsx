"use client";

import { useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { readAldeemSellerEmployees } from "@/app/actions/aldeem-seller-directory";
import DemoSellerDefinitions, { SellerPermissions, type DemoSellerEmployee } from "./demo/seller-definitions";
import { TaxAdminSettings } from "./tax-counter-workspace";
import s from "./counter-definitions.module.css";
import { AldeemSkeleton } from '@/components/aldeem/skeleton';

type Props = { demoEmployees?: DemoSellerEmployee[]; onExit: () => void; onOpenBindings: () => void };

function AccountSellerDefinitions({ onExit, onOpenBindings }: Pick<Props, "onExit" | "onOpenBindings">) {
  const [employees, setEmployees] = useState<DemoSellerEmployee[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [taxOpen, setTaxOpen] = useState(false);
  const directory = useRef<HTMLDetailsElement>(null);
  const reading = useRef(false);
  const employee = employees.find(row => row.id === employeeId);

  async function loadNextPage() {
    if (reading.current) return;
    reading.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await readAldeemSellerEmployees(page + 1);
      if (!result.ok) throw new Error(result.message);
      const { employees: rows, total } = result.data;
      setEmployees(previous => [...new Map([...previous, ...rows].map(row => [row.id, row])).values()]);
      setTotal(total);
      setPage(page + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل سجل الموظفين");
    } finally {
      reading.current = false;
      setBusy(false);
    }
  }

  return <section dir="rtl" className={s.page} aria-labelledby="seller-title">
    <header className={s.header}><div><span>إعدادات نقاط البيع الرئيسية</span><h1 id="seller-title">تعريف البائعين</h1></div>
      <button type="button" onClick={onExit}><ChevronRight size={16} />رجوع للإعدادات</button>
    </header>
    <details className={s.employeePicker} ref={directory} onToggle={event => { if (event.currentTarget.open && !page) void loadNextPage(); }}>
      <summary>{employee ? employee.name + " · " + employee.code : "اختيار البائع من الموظفين"}</summary>
      {busy && <AldeemSkeleton label="جار تحميل الموظفين" rows={4} />}
      {error && <p role="alert" className={s.alert}>{error} <button type="button" onClick={() => void loadNextPage()}>إعادة المحاولة</button></p>}
      {page > 0 && !total && <p className={s.hint}>لا يوجد موظفون نشطون في سجل الديم أضفهم من سجل الموظفين</p>}
      {employees.length > 0 && <label className={s.field}>الموظف
        <select value={employeeId} onChange={event => {
          setEmployeeId(event.target.value);
          if (directory.current) directory.current.open = false;
        }}>
          <option value="">اختر موظفًا</option>
          {employees.map(row => <option key={row.id} value={row.id}>{row.name} · {row.code}</option>)}
        </select>
      </label>}
      {!busy && !error && employees.length < total && <button type="button" onClick={() => void loadNextPage()}>عرض المزيد من الموظفين</button>}
    </details>
    <div className={s.toolbar}>
      <a href="/dashboard?aldeem.section=pos-setting-counter-sellers" onClick={event => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          onOpenBindings();
        }
      }}>ربط الكاونترات بالبائعين</a>
      <button type="button" aria-expanded={taxOpen} onClick={() => setTaxOpen(open => !open)}>صلاحيات التصحيح الضريبي</button>
    </div>
    {taxOpen && <TaxAdminSettings permissions />}
    <SellerPermissions key={employee?.id ?? "none"} employee={employee} account />
  </section>;
}

export default function SellerDefinitions({ demoEmployees, onExit, onOpenBindings }: Props) {
  return demoEmployees
    ? <DemoSellerDefinitions employees={demoEmployees} onExit={onExit} />
    : <AccountSellerDefinitions onExit={onExit} onOpenBindings={onOpenBindings} />;
}

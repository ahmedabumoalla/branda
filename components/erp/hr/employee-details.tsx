import { ArrowRight, BellRing } from 'lucide-react';
import Link from '@/components/erp/navigation';
import { hrIdExpiry, hrIdTypes, hrName, type HrEmployee, type HrSnapshot } from '@/lib/erp/hr';
import s from '../erp.module.css';
import styles from './employee-profile.module.css';

const regionNames = new Intl.DisplayNames(['ar'], { type: 'region' });
const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const count = (value: number) => value.toLocaleString('ar-SA');

export function EmployeeIdentity({employee, onBack, backLabel: label}:{employee:HrEmployee; onBack?: () => void; backLabel?: string}) {
  const backLabel = <><ArrowRight size={17} aria-hidden="true"/>{label ?? 'رجوع إلى سجل الموظفين'}</>;
  return <header className={styles.identity}>
    <span className={styles.initial} aria-hidden="true">{employee.firstName.slice(0, 1)}</span>
    <div><span className={styles.label}>ملف الموظف</span><h1>{hrName(employee)}</h1></div>
    <div className={styles.meta}><bdi>{employee.code}</bdi><span>{employee.active ? 'نشط' : 'غير نشط'}</span></div>
    {onBack
      ? <button type="button" className={styles.back} onClick={onBack}>{backLabel}</button>
      : <Link className={styles.back} href="/dashboard/system/employees">{backLabel}</Link>}
  </header>;
}

export function EmployeeDetails({ employee, data, slug, today }: { employee: HrEmployee; data: HrSnapshot; slug: string; today?: string }) {
  const details = {
    'النوع': employee.userId ? 'مستخدم' : 'موظف دون دخول',
    'البريد الإلكتروني': employee.email,
    'الجوال': employee.mobile,
    [slug === 'khayal-aldeem' ? 'تاريخ المباشرة' : 'الالتحاق']: employee.joinDate,
    'تاريخ الميلاد': employee.birthDate,
    'الفرع': data.branches.find(branch => branch.id === employee.branchId)?.name,
    'القسم': data.organization.find(unit => unit.id === employee.departmentId)?.name,
    'المسمى الوظيفي': data.organization.find(unit => unit.id === employee.designationId)?.name,
    'المدير المباشر': data.managers.find(manager => manager.id === employee.managerId)?.name,
    'ملاحظات': employee.note,
  };
  if (slug === 'khayal-aldeem') {
    const paper = hrIdTypes[employee.idType as keyof typeof hrIdTypes];
    const expiry = hrIdExpiry(employee, today ?? riyadhToday());
    const department = data.organization.find(unit => unit.id === employee.departmentId)?.name;
    const manager = data.managers.find(row => row.id === employee.managerId)?.name;
    const work = {
      'القسم': department,
      'المسمى الوظيفي': data.organization.find(unit => unit.id === employee.designationId)?.name,
      'نوع الوظيفة': data.organization.find(unit => unit.id === employee.typeId)?.name,
      'المستوى الوظيفي': data.organization.find(unit => unit.id === employee.levelId)?.name,
      'الفرع': data.branches.find(branch => branch.id === employee.branchId)?.name,
      'المدير المباشر': manager,
      'اعتماد طلباته': manager ? `يعتمدها ${manager}` : department ? `هو المعتمد النهائي لطلبات موظفي ${department}` : 'هو المعتمد النهائي لطلباته',
      'تاريخ المباشرة': employee.joinDate,
    };
    const personal = {
      'النوع': employee.userId ? 'مستخدم' : 'موظف دون دخول',
      'الجنسية': employee.country ? regionNames.of(employee.country) : '',
      'نوع الإثبات': paper,
      [paper ? `رقم ${paper}` : 'رقم الإثبات']: employee.officialId,
      [paper ? `انتهاء ${paper}` : 'تاريخ الانتهاء']: employee.idExpiry,
      'مصدر الإقامة': employee.idType === 'iqama' ? employee.idIssuePlace : '',
      'المهنة في الإقامة': employee.idType === 'iqama' ? employee.idProfession : '',
      'تاريخ الميلاد': employee.birthDate,
      'الجوال': employee.mobile,
      'البريد الإلكتروني': employee.email,
      'ملاحظات': employee.note,
    };
    const rows = (values: Record<string, string | null | undefined>) => Object.entries(values).filter(([,value]) => value?.trim()).map(([label,value]) =>
      <div key={label}><dt>{label}</dt><dd dir="auto">{value}</dd></div>);
    return <>
      {expiry && expiry.state !== 'valid' && <p className={styles.paperAlert} role="status"><BellRing size={17} aria-hidden="true"/>
        {expiry.state === 'expired' ? `انتهت ${paper ?? 'وثيقة الإثبات'} منذ ${count(-expiry.days)} يوم` : expiry.days === 0 ? `تنتهي ${paper ?? 'وثيقة الإثبات'} اليوم` : `تنتهي ${paper ?? 'وثيقة الإثبات'} بعد ${count(expiry.days)} يوم`}</p>}
      <section className={styles.card} aria-label="البيانات الوظيفية">
        <h2>البيانات الوظيفية</h2>
        <dl>{rows(work)}</dl>
      </section>
      <section className={styles.card} aria-label="البيانات الشخصية">
        <h2>البيانات الشخصية والإثبات</h2>
        <dl>{rows(personal)}</dl>
      </section>
    </>;
  }
  return (
    <section className={`${s.panel} ${s.body}`}>
      <div className={s.inline}>
        <span className={s.avatar}>{employee.firstName.slice(0, 1)}</span>
        <div>
          <h2>{hrName(employee)}</h2>
          <span className={s.badge}>{employee.active ? 'نشط' : 'غير نشط'}</span>{' '}
          <span>{employee.code}</span>
        </div>
      </div>
      <dl className={s.details}>
        {Object.entries(details).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}
      </dl>
    </section>
  );
}

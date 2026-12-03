"use client";

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, BadgeCheck, BriefcaseBusiness, ContactRound, IdCard, KeyRound, Save, UserRound } from 'lucide-react';
import Link from '@/components/erp/navigation';
import styles from './employee-entry.module.css';

const sections = [
  { id: 'basic', label: 'البيانات الأساسية', icon: UserRound },
  { id: 'work', label: 'معلومات العمل', icon: BriefcaseBusiness },
  { id: 'personal', label: 'البيانات الشخصية', icon: IdCard },
  { id: 'contact', label: 'التواصل والعناوين', icon: ContactRound },
  { id: 'account', label: 'حساب الدخول', icon: KeyRound },
] as const;
type Section = typeof sections[number]['id'];

export function EmployeeEntryLayout({ editing, busy, error, fields, onSave }: {
  editing: boolean; busy: boolean; error: string;
  fields: Record<Section, ReactNode>; onSave: () => void;
}) {
  const [active, setActive] = useState<Section>('basic');
  const [lastUnlocked, setLastUnlocked] = useState(0);
  const index = sections.findIndex(section => section.id === active);
  const next = editing ? undefined : sections[index + 1];
  const prefix = useId();
  function showStep(section: Section) {
    flushSync(() => setActive(section));
    document.getElementById(prefix + section + '-label')?.focus();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const scope = next ? event.currentTarget.querySelector('[data-entry-section]:not([hidden])') : event.currentTarget;
    const invalid = scope?.querySelector<HTMLInputElement>('input:invalid, select:invalid, textarea:invalid');
    if (invalid) {
      const section = invalid.closest<HTMLElement>('[data-entry-section]')?.dataset.entrySection;
      const target = sections.find(item => item.id === section);
      if (target) flushSync(() => setActive(target.id));
      const details = invalid.closest('details');
      if (details) details.open = true;
      invalid.focus();
      invalid.reportValidity();
      return;
    }
    if (next) {
      setLastUnlocked(current => Math.max(current, index + 1));
      showStep(next.id);
    } else {
      onSave();
    }
  }
  return <form className={styles.editor} dir="rtl" data-aldeem-employee-editor="" noValidate onSubmit={submit}>
    <header className={styles.title}><span aria-hidden="true"><BadgeCheck size={24}/></span><h1>{editing ? 'تعديل الموظف' : 'إضافة موظف'}</h1></header>
    <div className={styles.sheet}>
      <label className={styles.sectionPicker}>
        <span>قسم النموذج</span>
        <select value={active} disabled={busy} onChange={event => {
          const selected = sections.findIndex(item => item.id === event.target.value);
          if (selected >= 0 && (editing || selected <= lastUnlocked)) setActive(sections[selected].id);
        }}>
          {sections.map(({id, label}, step) => <option value={id} key={id} disabled={!editing && step > lastUnlocked}>{label}</option>)}
        </select>
      </label>
      <nav className={styles.sections} aria-label="أقسام نموذج الموظف">
        {sections.map(({id, label, icon: Icon}, step) => <button key={id} type="button" disabled={busy || (!editing && step > lastUnlocked)}
          aria-current={id === active ? 'step' : undefined} aria-controls={prefix + id}
          onClick={() => setActive(id)}><Icon size={18} aria-hidden="true"/>{label}</button>)}
      </nav>
      <div className={styles.content}>
        {sections.map(({id, label}) => <section key={id} hidden={id !== active} id={prefix + id}
          data-entry-section={id} aria-labelledby={prefix + id + '-label'}>
          <h2 tabIndex={-1} id={prefix + id + '-label'}>{label}</h2>
          <fieldset className={styles.fields} disabled={busy} aria-label={label}>{fields[id]}</fieldset>
        </section>)}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </div>
      <footer className={styles.footer}>
        <button className={styles.save} disabled={busy} type="submit">
          {next ? <>التالي <ArrowLeft size={17} aria-hidden="true"/></> : <><Save size={17} aria-hidden="true"/>{busy ? 'جار الحفظ' : 'حفظ الموظف'}</>}
        </button>
        {!editing && index > 0 && <button className={styles.cancel} type="button" disabled={busy} onClick={() => showStep(sections[index - 1].id)}>السابق</button>}
        <Link className={styles.cancel} href="/dashboard/system/employees">إلغاء</Link>
      </footer>
    </div>
  </form>;
}

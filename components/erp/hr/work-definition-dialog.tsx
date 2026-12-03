"use client";
import { useRef, useState, type FormEvent } from 'react';
import { Modal } from '@/components/dashboard/ui/modal';
import { actBranches } from '@/app/actions/erp-branches';
import { writeErpOrganization } from '@/app/actions/erp-organization';
import { branchEditorValue } from '@/lib/erp/branches';
import { organizationSingular, type OrganizationKind } from '@/lib/erp/organization';
import s from '../erp.module.css';

export const definitionLabels = {
  department: 'إضافة قسم جديد',
  designation: 'إضافة مسمى وظيفي جديد',
  type: 'إضافة نوع وظيفة جديد',
  level: 'إضافة مستوى وظيفي جديد',
  branch: 'إنشاء فرع جديد',
} satisfies Record<OrganizationKind | 'branch', string>;
export type DefinitionKind = keyof typeof definitionLabels;
export type WorkDefinition = { id: string; name: string; kind: DefinitionKind; parent_id: string | null };

export function WorkDefinitionDialog({ kind, departmentId, slug, onClose, onSaved }: {
  kind: DefinitionKind; departmentId: string | null; slug: string;
  onClose: () => void; onSaved: (definition: WorkDefinition) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const attempt = useRef<{ name: string; requestId: string; branchId: string } | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (lock.current || !trimmed) return;
    lock.current = true;
    setSaving(true);
    setError('');
    const parentId = kind === 'designation' ? departmentId : null;
    if (attempt.current?.name !== trimmed) {
      attempt.current = { name: trimmed, requestId: crypto.randomUUID(), branchId: crypto.randomUUID() };
    }
    const { requestId, branchId } = attempt.current;
    try {
      const result = kind === 'branch'
        ? await actBranches(slug, {action:'save', payload:{...branchEditorValue(), id:branchId, name:trimmed}}, requestId)
        : await writeErpOrganization({action:'save', data:{kind, name:trimmed, parentId}}, requestId, slug);
      if (!result.ok) throw new Error(result.message);
      if (typeof result.data?.id !== 'string') throw new Error('تعذر تأكيد الحفظ حاول مجددًا');
      onSaved({id:result.data.id, kind, name:trimmed, parent_id:parentId});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر الحفظ حاول مجددًا');
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return <Modal open title={definitionLabels[kind]} panelClassName={s.dialog} onClose={() => { if (!lock.current) onClose(); }}>
    <form className={s.workspace} onSubmit={submit}>
      <label className={s.field}>
        <span>{kind === 'branch' ? 'اسم الفرع' : organizationSingular[kind]}</span>
        <input required maxLength={kind === 'branch' ? 160 : 150} value={name} disabled={saving} onChange={event => setName(event.target.value)}/>
      </label>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.inline}>
        <button className={s.primary} disabled={saving || !name.trim()}>{saving ? 'جار الحفظ' : 'حفظ واختيار'}</button>
        <button type="button" className={s.button} disabled={saving} onClick={onClose}>إلغاء</button>
      </div>
    </form>
  </Modal>;
}

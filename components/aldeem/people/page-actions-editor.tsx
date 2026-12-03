"use client";

import { Check, Lock, Plus } from "lucide-react";
import { ALDEEM_OWNER_ONLY_SECTIONS, ALDEEM_SIDEBAR_CATALOG, ALDEEM_STAFF_READY_SECTIONS } from "@/lib/aldeem/sidebar-catalog";
import { PAGE_ACTION_LABELS, actionsOf, type PageAction, type PageActions } from "@/lib/aldeem/page-permissions";
import { useCapability } from "./page-capability";
import p from "./people.module.css";
import styles from "@/components/erp/hr/employee-register.module.css";

const count = (value: number) => value.toLocaleString("ar-SA");
const grantable = ALDEEM_SIDEBAR_CATALOG.flatMap(group => group.children.map(child => child.id)).filter(id => !ALDEEM_OWNER_ONLY_SECTIONS.has(id));

/** Every Aldeem page with its buttons. `locked` are the buttons that come from a job role (shown on, not removable here);
 *  a delegate (not the owner) can only switch buttons they hold themselves; `capped` marks buttons the level role blocks */
export function PageActionsEditor({ value, onChange, locked = {}, capped, levelRole, disabled = false, lockedLabel = "من الدور" }: {
  value: PageActions; onChange: (next: PageActions) => void; locked?: PageActions; capped?: Set<string>; levelRole?: string | null; disabled?: boolean; lockedLabel?: string;
}) {
  const { actions: mine } = useCapability();
  const holds = (id: string, action: PageAction) => !mine || (mine[id] ?? []).includes(action);
  const fromRole = (id: string, action: PageAction) => (locked[id] ?? []).includes(action);
  const has = (id: string, action: PageAction) => fromRole(id, action) || (value[id] ?? []).includes(action);
  const pageOn = (id: string) => has(id, "view");

  const setPages = (ids: string[], on: boolean) => {
    const next = { ...value };
    for (const id of ids) {
      if (!holds(id, "view")) continue;
      if (on) next[id] = next[id] ?? ["view"]; else delete next[id];
    }
    onChange(next);
  };
  const toggle = (id: string, action: PageAction) => {
    if (!holds(id, action) || fromRole(id, action)) return;
    const list = value[id] ?? (fromRole(id, "view") ? ["view"] : []);
    const next = list.includes(action) ? list.filter(item => item !== action) : [...list, action];
    const withView = next.length && !next.includes("view") ? ["view" as PageAction, ...next] : next;
    const copy = { ...value };
    const ordered = actionsOf(id).filter(item => withView.includes(item));
    if (ordered.length) copy[id] = ordered; else delete copy[id];
    onChange(copy);
  };

  const chips = (id: string) => {
    const offered = actionsOf(id).filter(action => action !== "view");
    if (!pageOn(id) || !offered.length) return null;
    return <div className={styles.actionChips} role="group" aria-label="الأزرار المسموحة في الصفحة">{offered.map(action => {
      const on = has(id, action), role = fromRole(id, action), cap = capped?.has(`${id}:${action}`) ?? false, mineToo = holds(id, action);
      return <button key={action} type="button" className={styles.actionChip} aria-pressed={on} data-capped={cap && on} data-locked={role}
        disabled={disabled || role || !mineToo}
        title={role ? lockedLabel : !mineToo ? "لا تملك هذا الزر فلا يمكنك منحه" : cap ? `دور المستوى ${levelRole ?? ""} لا يسمح بها` : undefined}
        onClick={() => toggle(id, action)}>
        {role ? <Lock size={11} aria-hidden="true" /> : on ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}{PAGE_ACTION_LABELS[action]}</button>;
    })}</div>;
  };
  const pageRow = (id: string, title: string) => {
    const owner = ALDEEM_OWNER_ONLY_SECTIONS.has(id), role = fromRole(id, "view");
    return <div key={id} className={styles.accessPage} data-on={pageOn(id)}>
      <label><input type="checkbox" checked={pageOn(id)} disabled={owner || disabled || role || !holds(id, "view")} onChange={event => setPages([id], event.target.checked)} />{title}
        {owner ? <em className={styles.soon}>للمالك فقط</em> : role ? <em className={styles.soon} data-tone="role">{lockedLabel}</em> : !ALDEEM_STAFF_READY_SECTIONS.has(id) && <em className={styles.soon}>من لوحة المالك حاليًا</em>}</label>
      {chips(id)}
    </div>;
  };

  const pages = grantable.filter(pageOn).length;
  const buttons = grantable.reduce((sum, id) => sum + actionsOf(id).filter(action => action !== "view" && has(id, action)).length, 0);
  const allFull = grantable.every(id => actionsOf(id).every(action => has(id, action) || !holds(id, action)));
  function fillAll() {
    if (allFull) { onChange({}); return; }
    const next: PageActions = {};
    for (const id of grantable) {
      const list = actionsOf(id).filter(action => holds(id, action));
      if (list.includes("view")) next[id] = list;
    }
    onChange(next);
  }

  return <>
    <div className={styles.accessGroups}>{ALDEEM_SIDEBAR_CATALOG.map(group => {
      const ids = group.children.map(child => child.id).filter(id => !ALDEEM_OWNER_ONLY_SECTIONS.has(id));
      const all = ids.length > 0 && ids.every(pageOn), some = ids.some(pageOn);
      return <fieldset key={group.id} className={styles.accessGroup} data-on={some}>
        <legend><label><input type="checkbox" checked={all} disabled={!ids.length || disabled} ref={input => { if (input) input.indeterminate = some && !all; }} onChange={event => setPages(ids, event.target.checked)} />{group.title}</label></legend>
        {group.children.length > 1 ? <div>{group.children.map(child => pageRow(child.id, child.title))}</div> : chips(group.children[0].id)}
      </fieldset>;
    })}</div>
    <div className={p.formActions}>
      <button type="button" className={p.secondary} disabled={disabled} onClick={() => setPages(grantable, pages === 0)}>{pages === 0 ? "عرض كل الصفحات" : "إلغاء كل الصفحات الإضافية"}</button>
      <button type="button" className={p.secondary} disabled={disabled} onClick={fillAll}>{allFull ? "سحب الصلاحيات الإضافية" : "كل الأزرار المتاحة"}</button>
      <span className={styles.counter}>{count(pages)} صفحة · {count(buttons)} زر مسموح</span>
    </div>
    {capped && grantable.some(id => actionsOf(id).some(action => capped.has(`${id}:${action}`) && has(id, action))) &&
      <p className={styles.accessNote}>بعض الأزرار المحددة يمنعها دور المستوى الوظيفي {levelRole ?? ""} وتظهر بإطار متقطع</p>}
  </>;
}

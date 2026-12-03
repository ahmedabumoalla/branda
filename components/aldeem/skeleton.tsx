import s from "./skeleton.module.css";

/** The Aldeem loading placeholder: a soft shimmering block in place of the content, announced to screen readers */
export function AldeemSkeleton({ label, height = 160, rows = 0 }: { label: string; height?: number; rows?: number }) {
  if (rows > 0) return <div className={s.rows} role="status" aria-label={label} aria-busy="true">
    {Array.from({ length: rows }, (_, index) => <span key={index} className={s.row} />)}
  </div>;
  return <div className={s.block} style={{ height }} role="status" aria-label={label} aria-busy="true" />;
}

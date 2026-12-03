"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { lockPageScroll } from "@/lib/ui/page-scroll-lock";
import d from "./dialog.module.css";

type Props = {
  open: boolean;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Sticky actions at the bottom of the window */
  footer?: ReactNode;
  size?: "md" | "lg" | "xl" | "full";
  /** Edge to edge content (the cashier): no body padding */
  bare?: boolean;
  /** Kept for drop-in use where the shared modal was used before; the size prop decides the width */
  panelClassName?: string;
};

/** The Aldeem window: a solid white panel with a clear header, a scrolling body and sticky actions */
export function AldeemDialog({ open, title, subtitle, icon, onClose, children, footer, size = "md", bare = false }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockPageScroll();
    const first = panel.current?.querySelector<HTMLElement>("[autofocus], input:not([type=hidden]):not(:disabled), select, textarea");
    (first ?? panel.current)?.focus({ preventScroll: true });
    return () => { unlock(); if (trigger?.isConnected) trigger.focus({ preventScroll: true }); };
  }, [open]);
  if (!open || typeof document === "undefined") return null;

  return createPortal(<div className={d.backdrop} dir="rtl" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={panel} className={d.panel} data-size={size} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      onKeyDown={event => {
        if (event.key === "Escape") { event.stopPropagation(); onClose(); return; }
        if (event.key !== "Tab") return;
        const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') ?? []).filter(item => item.getClientRects().length);
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}>
      <header className={d.header}>
        {icon && <span className={d.icon} aria-hidden="true">{icon}</span>}
        <div className={d.titles}><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button type="button" className={d.close} onClick={onClose} aria-label="إغلاق"><X size={20} aria-hidden="true" /></button>
      </header>
      <div className={bare ? `${d.body} ${d.bare}` : d.body}>{children}</div>
      {footer && <footer className={d.footer}>{footer}</footer>}
    </div>
  </div>, document.body);
}

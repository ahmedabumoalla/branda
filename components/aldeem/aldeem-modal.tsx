"use client";

import type { ReactNode } from "react";
import { AldeemDialog } from "./people/dialog";

/** Drop-in for the platform Modal on Aldeem screens: same props, the Aldeem window design (plum header, solid panel, sticky
 *  actions). The screen's own panel class still styles the fields inside: it wraps the content without drawing a box of its
 *  own (display: contents), so its label, input and button rules keep applying. Windows without a panel class were full
 *  editors, so they open at the widest size. The empty first child absorbs the old header rules of those classes
 *  (`> div:first-child`, `> :first-child`, `> div:nth-child(2)`), which were written for the retired window frame */
export function Modal({ open, title, onClose, children, footer, panelClassName, size, bare }: {
  open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; panelClassName?: string;
  size?: "md" | "lg" | "xl" | "full"; bare?: boolean;
  dir?: "rtl" | "ltr"; lang?: string; closeLabel?: string;
}) {
  return <AldeemDialog open={open} title={title} onClose={onClose} footer={footer} size={size ?? (panelClassName ? "lg" : "xl")} bare={bare}>
    {panelClassName ? <div className={panelClassName} style={{ display: "contents" }}><span hidden /><section style={{ display: "contents" }}>{children}</section></div> : children}
  </AldeemDialog>;
}

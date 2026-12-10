"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** Chrome with an Arabic interface draws the hint of an empty date field with its letters reversed
 * («قنس/رهش/موي») and no page style changes that text. On Aldeem screens an empty date field shows
 * nothing until it is focused or filled, so the reversed hint never appears. Marking is by value only,
 * so typing, picking and clearing all keep working as before */
const DATE_FIELDS = 'input[type="date"],input[type="datetime-local"],input[type="month"]';
const RULE = `${DATE_FIELDS.split(",").map(s => `${s}[data-empty]:not(:focus)::-webkit-datetime-edit`).join(",")}{color:transparent}`;

function mark(root: ParentNode = document) {
  root.querySelectorAll<HTMLInputElement>(DATE_FIELDS).forEach(field => field.toggleAttribute("data-empty", !field.value));
}

export function AldeemDateFieldFix({ always = false }: { always?: boolean }) {
  const pathname = usePathname() ?? "";
  const active = always || pathname.startsWith("/finance/khayal-aldeem") || pathname.startsWith("/aldeem/");
  useEffect(() => {
    if (!active) return;
    const style = document.createElement("style");
    style.dataset.aldeemDateFix = "";
    style.textContent = RULE;
    document.head.appendChild(style);
    const onEdit = (event: Event) => {
      const field = event.target;
      if (field instanceof HTMLInputElement && field.matches(DATE_FIELDS)) field.toggleAttribute("data-empty", !field.value);
    };
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("focusout", onEdit, true);
    mark();
    // A form reset or a value set by the page fires no event, so the marks are refreshed often and cheaply
    const timer = window.setInterval(mark, 400);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("focusout", onEdit, true);
      style.remove();
      document.querySelectorAll(DATE_FIELDS).forEach(field => field.removeAttribute("data-empty"));
    };
  }, [active]);
  return null;
}

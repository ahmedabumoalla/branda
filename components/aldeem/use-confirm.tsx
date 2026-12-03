"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { AldeemDialog } from "./people/dialog";
import s from "./use-confirm.module.css";

/** An Aldeem confirmation window instead of the browser's confirm(): `await ask(text)` resolves true or false.
 *  Render the returned element once in the component */
export function useAldeemConfirm(): [(message: string, action?: string) => Promise<boolean>, ReactNode] {
  const [state, setState] = useState<{ message: string; action: string } | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const ask = useCallback((message: string, action = "تأكيد") => new Promise<boolean>(resolve => {
    resolver.current?.(false);
    resolver.current = resolve;
    setState({ message, action });
  }), []);
  const close = (value: boolean) => { resolver.current?.(value); resolver.current = null; setState(null); };
  const element = state && <AldeemDialog open title="تأكيد الإجراء" onClose={() => close(false)}
    footer={<div className={s.actions}><button type="button" className={s.secondary} onClick={() => close(false)}>تراجع</button>
      <button type="button" className={s.primary} onClick={() => close(true)} autoFocus>{state.action}</button></div>}>
    <p className={s.message}>{state.message}</p>
  </AldeemDialog>;
  return [ask, element];
}

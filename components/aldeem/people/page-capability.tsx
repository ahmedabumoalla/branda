"use client";

import { createContext, useContext, useMemo } from "react";
import { pageCan, type PageAction, type PageActions } from "@/lib/aldeem/page-permissions";

// previewId: the employee the owner is viewing as in «الدخول بالنيابة» (null otherwise)
type Capability = { actions: PageActions | null; owner: boolean; previewId?: string | null };
const Context = createContext<Capability>({ actions: null, owner: true, previewId: null });

/** Set by the Aldeem dashboard: null actions for the owner, the employee's ticks for an employee or the owner's preview of one */
export const AldeemCapabilityProvider = Context.Provider;

/** What the current viewer may do on a page. The database enforces the same ticks; this only hides what would be refused */
export function usePageCan(section: string) {
  const { actions, owner } = useContext(Context);
  return useMemo(() => ({
    can: (action: PageAction) => pageCan(actions, section, action),
    owner,
    limited: !!actions,
  }), [actions, owner, section]);
}

/** The viewer's own ticks (null for the owner): a delegate can hand out only what is here */
export function useCapability() {
  return useContext(Context);
}

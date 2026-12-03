"use client";

import { useEffect, useMemo, useState } from "react";
import { readAldeemWarehouseAccessAction } from "@/app/actions/aldeem-people";
import { cachedAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import type { AldeemWarehouseAccess } from "@/lib/aldeem/people";
import type { PackSite } from "@/lib/aldeem/packaging";
import { useCapability } from "./page-capability";

/** During «الدخول بالنيابة» returns a mapper that keeps only the warehouses the previewed employee may see, with their rights
 *  instead of the owner's. Outside a preview returns null (the database already answers with the viewer's own rights) */
export function usePreviewWarehouseRights() {
  const { previewId } = useCapability();
  const [matrix, setMatrix] = useState<AldeemWarehouseAccess | null>(() => previewId ? peekAldeem<AldeemWarehouseAccess>("people:warehouse-access") : null);
  useEffect(() => {
    if (!previewId) return;
    let live = true;
    cachedAldeem("people:warehouse-access", readAldeemWarehouseAccessAction).then(result => { if (live && result.ok) setMatrix(result.data); }, () => undefined);
    return () => { live = false; };
  }, [previewId]);
  return useMemo(() => {
    if (!previewId) return null;
    return (sites: PackSite[]): PackSite[] => !matrix ? [] : sites
      .map(site => ({ ...site, rights: (matrix.access.find(row => row.employeeId === previewId && row.warehouseId === site.id)?.rights ?? []) as PackSite["rights"] }))
      .filter(site => site.rights.includes("view"));
  }, [previewId, matrix]);
}

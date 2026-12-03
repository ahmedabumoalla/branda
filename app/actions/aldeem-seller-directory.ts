"use server";

import { readHr } from "@/lib/data/erp-hr";
import { hrName } from "@/lib/erp/hr";
import { actionResult } from "@/lib/platform/action-result";

export async function readAldeemSellerEmployees(page: number) {
  return actionResult(async () => {
    const { snapshot, slug } = await readHr({ page, status: "active" }, "khayal-aldeem");
    if (slug !== "khayal-aldeem") throw new Error("حساب الديم غير متاح");
    const branches = new Map(snapshot.branches.map(branch => [branch.id, branch.name]));
    return {
      total: snapshot.total,
      employees: snapshot.employees.map(employee => ({
        id: employee.id,
        name: hrName(employee),
        code: employee.code,
        branch: branches.get(employee.branchId ?? "") ?? "",
        phone: employee.mobile || employee.phone,
      })),
    };
  }, "تعذر تحميل سجل الموظفين");
}

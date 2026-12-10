// «بياناتي»: what the employee's own page reads (public.aldeem_employee_self_file)
export type AldeemSelfDay = { date: string; slot: number; status: string; checkIn: string | null; checkOut: string | null; worked: number; scheduled: number; late: number; early: number; overtime: number; leave: number; shift: string | null };
export type AldeemSelfRequest = { id: string; revision: number; type: "leave" | "half_leave" | "delay" | "early"; leaveType: string | null; from: string; to: string; days: number; minutes: number; status: string; note: string; createdAt: string; levels: number; level: number; decisions: { decision: string; note: string; at: string }[] };
export type AldeemSelfPayslip = { id: string; code: string; name: string; status: string; from: string; to: string; postingDate: string; currency: string; amount: number; paid: number; basic: number | null; gross: number | null; deductions: number | null; net: number | null; loanDeduction?: number | null; commission?: number | null; lines: { name: string; kind: "earning" | "deduction"; amount: number }[] };
/** Every amount between the gross and the net: the salary lines, approved commissions and the loan installment taken from the payslip */
export function payslipView(slip: AldeemSelfPayslip) {
  const commission = Number(slip.commission) || 0, loan = Number(slip.loanDeduction) || 0;
  const lines = [...slip.lines, ...(commission ? [{ name: "العمولات", kind: "earning" as const, amount: commission }] : []), ...(loan ? [{ name: "قسط السلفة", kind: "deduction" as const, amount: loan }] : [])];
  return { lines, gross: Number(slip.gross ?? slip.amount) + commission, deductions: Number(slip.deductions ?? 0) + loan, net: Number(slip.net ?? slip.amount) };
}
export type AldeemSelfLoan = { id: string; code: string; status: string; date: string; currency: string; amount: number; installment: number | null; remaining: number; nextDue: string | null; revision?: number; note?: string; self?: boolean; decisionNote?: string | null };
export const SELF_LOAN_STATUS: Record<string, string> = { draft: "بانتظار الموارد البشرية", rejected: "مرفوضة", cancelled: "مسحوبة", approved: "معتمدة", active: "قائمة", paid: "مسددة", closed: "مسددة" };
export type AldeemSelfFile = {
  today: string; month: string;
  profile: { id: string; code: string; name: string; department: string | null; designation: string | null; type: string | null; level: string | null; branch: string | null; manager: string | null; joinDate: string | null; mobile: string | null; email: string | null; idType: string | null; idExpiry: string | null; iban: string | null; shift: string | null };
  attendance: AldeemSelfDay[];
  logs: { at: string; direction: "in" | "out"; source: string }[];
  leaveTypes: { id: string; name: string; balance: { available: number; annual: number; fiscalStart: string } }[];
  requests: AldeemSelfRequest[];
  payslips: AldeemSelfPayslip[];
  loans: AldeemSelfLoan[];
  toApprove: AldeemSelfApproval[];
};
export type AldeemSelfApproval = { id: string; revision: number; employee: string; code: string; type: AldeemSelfRequest["type"]; leaveType: string | null; from: string; to: string; days: number; minutes: number; note: string; level: number; levels: number; createdAt: string };

export const SELF_REQUEST_TYPES: Record<AldeemSelfRequest["type"], string> = { leave: "إجازة", half_leave: "نصف يوم إجازة", delay: "إذن تأخير", early: "إذن انصراف مبكر" };
export const SELF_REQUEST_STATUS: Record<string, string> = { draft: "مسودة", pending: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", cancelled: "مسحوب" };
export const SELF_DAY_STATUS: Record<string, string> = { present: "حاضر", absent: "غائب", partial: "توقيع غير مكتمل", leave: "إجازة", holiday: "عطلة" };
export const SELF_PAYSLIP_STATUS: Record<string, string> = { approved: "معتمدة", paid: "مدفوعة", closed: "مغلقة" };

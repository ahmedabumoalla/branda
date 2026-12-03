import { z } from "zod";
import { readEmployeePageAccess, readJobRoles } from "@/lib/data/aldeem-people";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The permissions window's read as a plain GET: server actions from one page wait in a single queue, so a read placed
 *  behind another page's slow action made the window hang. The database still decides who may read what */
export async function GET(request: Request) {
  const started = performance.now();
  const parsed = z.uuid().safeParse(new URL(request.url).searchParams.get("employee"));
  if (!parsed.success) return Response.json({ ok: false, message: "طلب غير صالح" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  try {
    const [access, roles] = await Promise.all([readEmployeePageAccess(parsed.data), readJobRoles().catch(() => null)]);
    return Response.json({ ok: true, data: { access, roles: roles?.roles ?? null } }, {
      headers: { "Cache-Control": "no-store", "Server-Timing": `total;dur=${Math.round(performance.now() - started)}` },
    });
  } catch (cause) {
    const message = cause instanceof Error && /[؀-ۿ]/.test(cause.message) ? cause.message : "تعذر تحميل صلاحيات الموظف";
    return Response.json({ ok: false, message }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
}

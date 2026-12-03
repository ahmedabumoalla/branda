import { readAldeemEmployeePage } from '@/lib/data/aldeem-employee-page';
import { actionResult } from '@/lib/platform/action-result';

export async function POST(request: Request) {
  const result = await actionResult(async () => readAldeemEmployeePage(await request.json()), 'تعذر تحميل ملفات الموظفين');
  return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
}
